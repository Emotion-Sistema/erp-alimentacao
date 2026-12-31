/**
 * Os pagamentos sem caixa no financeiro (E30 PR 10, a T6a da decisão 0066; decisão 0079, adendo do PR 10; H17 do plano;
 * migração 0224). O worker chama de 5 em 5 minutos (e ao subir):
 * - **O dia sem caixa:** o que a loja online e o totem receberam pelo provedor (o Pix, o cartão online, o cartão presencial do
 *   totem e o convênio online na fatura da empresa), sem passar por nenhum caixa, e as devoluções desses pagamentos, entram no
 *   Faturamento por loja, dia da loja (no fuso dela) e canal (online ou totem): a origem `sem_caixa_dia` do `fin_lancamento`.
 *   O dia entra depois que termina (com 10 minutos de folga para o que estava sendo gravado na virada).
 * - **Uma vez só, com a chave no próprio fato:** cada pagamento e cada devolução entra uma vez (a chave primária de
 *   `fin_lancamento_sem_caixa` é o fato), ligado ao lançamento que o levou, sob a trava do dia e do canal (a mesma de
 *   `lancarOrigemNa`): dois workers ao mesmo tempo lançam uma vez. O que aparecer depois de o dia ter sido lançado (o pagamento
 *   gravado na virada, a devolução confirmada depois) entra numa versão nova só com ele (compensação), nunca relançando o dia
 *   inteiro. O banco confere que as linhas batem com os fatos (a soma do lançado = a soma dos pagamentos e devoluções).
 * - **A devolução** entra no dia em que o provedor confirma (ou em que a gerência a resolveu à mão); a da fatura do convênio,
 *   no dia do estorno (H17).
 * - **O que falha** (o mesmo cuidado das contas automáticas, revisões dos PRs 768, 771 e 774): o erro passageiro não conta; as
 *   tentativas esperam 30 minutos e 2 horas; uma falha contada por volta; na 3ª, um aviso. Não há lançamento à mão no
 *   Faturamento, então o dia NUNCA sai da fila: o worker continua tentando de 2 em 2 horas, e os avisos dizem "não lance nada à
 *   mão" e saem sozinhos quando o dia entra. O dia com algo pendente há mais de 24 horas depois do fim avisa que o sistema
 *   continua tentando.
 */
import { sql, type Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { falhaPassageira, textoDaConta } from "./financeiro-compras";
import { DO_CANAL_SEM_CAIXA, type CanalSemCaixa } from "./financeiro-comum";
import { ItensComErro } from "./itens-com-erro";

export const DIAS_SEM_CAIXA_POR_VOLTA = 100;
export const TENTATIVAS_SEM_CAIXA = 3;
export const ESPERA_DEPOIS_DA_FALHA_SEM_CAIXA_MINUTOS = [30, 120] as const;
export const HORAS_PARA_AVISAR_SEM_CAIXA = 24;
/** O dia entra no financeiro tantos minutos depois de terminar (no fuso da loja): o que estava sendo gravado na virada entra junto. */
export const MINUTOS_DEPOIS_DO_FIM_DO_DIA = 10;
export const TIPO_DO_AVISO_SEM_CAIXA = { falhou: "fin.sem_caixa.falhou", demorando: "fin.sem_caixa.demorando" } as const;
/** Quem recebe: quem vê o Faturamento (os sócios, o administrador, o financeiro e o programador; os mesmos das contas automáticas). */
export const CARGOS_DO_AVISO_SEM_CAIXA = ["dono", "gerente_geral", "administrador", "financeiro", "programador"] as const;
export const MOTIVO_DA_COMPENSACAO_SEM_CAIXA = "Pagamento ou devolução que entrou depois do lançamento do dia: entra só o que faltava.";

/** Um dia sem caixa: a loja, o dia da loja e o canal. */
export type DiaSemCaixa = { unidadeId: number; dia: string; canal: CanalSemCaixa };
/** A chave do lançamento ("1-2026-12-30-totem"), a mesma do banco (`fin_sem_caixa_origem`). */
export const origemDoDiaSemCaixa = (d: DiaSemCaixa) => `${d.unidadeId}-${d.dia}-${d.canal}`;
/** O número do dia nas tentativas e nos avisos, o mesmo do banco (`fin_sem_caixa_alvo`). */
export const alvoDoDiaSemCaixa = (d: DiaSemCaixa) =>
  BigInt(d.unidadeId) * 1_000_000_000n + BigInt(Math.round((Date.parse(`${d.dia}T00:00:00Z`) - Date.parse("2020-01-01T00:00:00Z")) / 86_400_000)) * 10n + (d.canal === "online" ? 1n : 2n);
const travaDoDia = (d: DiaSemCaixa) => `fin_lancamento:sem_caixa_dia:${origemDoDiaSemCaixa(d)}`;

/** O fato que ainda não entrou: os que ainda não têm ligação. Pedaço de SQL sobre a vista com o apelido `f`. */
const naoEntrou = sql`NOT EXISTS (SELECT 1 FROM fin_lancamento_sem_caixa k WHERE k.tipo = f.tipo AND k.pagamento_id = f.pagamento_id)`;

/** O dia pronto para tentar: sem falha, ou a espera depois da última já passou (30 minutos depois da 1ª, 2 horas depois das outras). */
const falhasDo = (alvo: unknown, agora: unknown) => sql<{ n: number; pronto: boolean }>`LATERAL (
  SELECT count(*)::int AS n,
    count(*) = 0 OR max(t.em) <= ${agora}::timestamptz - make_interval(mins => CASE count(*) WHEN 1 THEN ${ESPERA_DEPOIS_DA_FALHA_SEM_CAIXA_MINUTOS[0]}::int ELSE ${ESPERA_DEPOIS_DA_FALHA_SEM_CAIXA_MINUTOS[1]}::int END) AS pronto
  FROM fin_automatico_tentativa t WHERE t.origem = 'sem_caixa_dia' AND t.alvo = ${alvo})`;

type Fato = { tipo: "pagamento" | "devolucao"; pagamento_id: number; tipo_da_linha: "venda" | "estorno_venda"; forma: string; canal: string; valor_centavos: string };
type Pendente = { unidade_id: number; dia: string; canal: CanalSemCaixa; n: number; ids: string };

/** "a loja online de 29/12/2026" / "o totem de 29/12/2026". */
const doDia = (d: DiaSemCaixa) => `${DO_CANAL_SEM_CAIXA[d.canal]} de ${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}/${d.dia.slice(0, 4)}`;

/** O que ainda falta entrar de um dia (dentro da trava dele): quantos fatos e quanto. */
async function faltaDoDia(trx: Banco, d: DiaSemCaixa): Promise<{ n: number; valor: number }> {
  const r = (
    await sql<{ n: number; valor: string }>`
      SELECT count(*)::int AS n, coalesce(sum(f.valor_centavos), 0)::text AS valor FROM fin_sem_caixa_fato f
      WHERE f.unidade_id = ${d.unidadeId} AND f.dia = ${d.dia}::date AND f.canal_do_dia = ${d.canal} AND ${naoEntrou}`.execute(trx)
  ).rows[0]!;
  return { n: r.n, valor: Number(r.valor) };
}

const avisar = (trx: Banco, d: DiaSemCaixa, tipo: keyof typeof TIPO_DO_AVISO_SEM_CAIXA, texto: string, falta: { n: number; valor: number }) =>
  criarAlerta(trx, {
    unidadeId: d.unidadeId,
    paraCargos: CARGOS_DO_AVISO_SEM_CAIXA,
    tipo: TIPO_DO_AVISO_SEM_CAIXA[tipo],
    prioridade: "urgente",
    texto: textoDaConta(texto, 480),
    dados: { dia: d.dia, canal: d.canal, origem: origemDoDiaSemCaixa(d), quantidade: falta.n, valorCentavos: falta.valor },
  });

const quantos = (falta: { n: number; valor: number }) => `${falta.n === 1 ? "1 pagamento ou devolução" : `${falta.n} pagamentos e devoluções`}, ${reais(falta.valor)}`;

/**
 * Lança os fatos de um dia que ainda não entraram (dentro da trava do dia): a versão 1 na primeira vez, a seguinte (só com o
 * que faltava) depois. Devolve a versão gravada, ou null se nada faltava (outro worker chegou antes).
 */
async function lancarDia(trx: Banco, d: DiaSemCaixa, ids: number[]): Promise<number | null> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${travaDoDia(d)}))`.execute(trx);
  const fatos = (
    await sql<Fato & { unidade_id: number; dia: string; canal_do_dia: string }>`
      SELECT f.tipo, f.pagamento_id, f.tipo_da_linha, f.forma, f.canal, f.valor_centavos::text AS valor_centavos, f.unidade_id,
        to_char(f.dia, 'YYYY-MM-DD') AS dia, f.canal_do_dia
      FROM fin_sem_caixa_fato f WHERE f.pagamento_id = ANY(${ids}::int[]) AND ${naoEntrou}
      ORDER BY f.tipo, f.pagamento_id`.execute(trx)
  ).rows.filter((f) => f.unidade_id === d.unidadeId && f.dia === d.dia && f.canal_do_dia === d.canal);
  if (fatos.length === 0) return null;
  const origem = origemDoDiaSemCaixa(d);
  const ultima = (await sql<{ v: number | null }>`SELECT max(versao) AS v FROM fin_lancamento WHERE origem_tipo = 'sem_caixa_dia' AND origem_id = ${origem}`.execute(trx)).rows[0]!.v ?? 0;
  const versao = ultima + 1;
  const lancamento = (
    await sql<{ id: string }>`
      INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza, evento_id, motivo)
      VALUES (${d.unidadeId}, 'sem_caixa_dia', ${origem}, ${versao}, ${versao === 1 ? "original" : "compensacao"}, NULL, ${versao === 1 ? null : MOTIVO_DA_COMPENSACAO_SEM_CAIXA})
      RETURNING id::text AS id`.execute(trx)
  ).rows[0]!.id;
  // As linhas: por tipo, forma e canal, a quantidade e a soma (centavos inteiros; a devolução, negativa).
  const linhas = new Map<string, { tipo: string; forma: string; canal: string; quantidade: number; valor: number }>();
  for (const f of fatos) {
    const k = `${f.tipo_da_linha}|${f.forma}|${f.canal}`;
    const a = linhas.get(k) ?? { tipo: f.tipo_da_linha, forma: f.forma, canal: f.canal, quantidade: 0, valor: 0 };
    linhas.set(k, { ...a, quantidade: a.quantidade + 1, valor: a.valor + Number(f.valor_centavos) });
  }
  for (const l of linhas.values())
    await sql`INSERT INTO fin_lancamento_linha (lancamento_id, competencia, tipo, forma, bandeira, canal, quantidade, valor_centavos)
      VALUES (${lancamento}::bigint, ${d.dia}::date, ${l.tipo}, ${l.forma}, NULL, ${l.canal}, ${l.quantidade}, ${l.valor})`.execute(trx);
  await sql`INSERT INTO fin_lancamento_sem_caixa (tipo, pagamento_id, lancamento_id, forma, canal, valor_centavos)
    SELECT x.tipo, x.pagamento_id, ${lancamento}::bigint, x.forma, x.canal, x.valor_centavos
    FROM jsonb_to_recordset(${JSON.stringify(fatos.map((f) => ({ tipo: f.tipo, pagamento_id: f.pagamento_id, forma: f.forma, canal: f.canal, valor_centavos: Number(f.valor_centavos) })))}::jsonb)
      AS x(tipo text, pagamento_id integer, forma text, canal text, valor_centavos bigint)`.execute(trx);
  return versao;
}

/**
 * A falha (fora da transação que falhou): registra a tentativa e, na 3ª, avisa uma vez. Não registra: o dia já entrou (outro
 * worker), nem a falha que outro worker já contou nesta volta (a espera).
 */
export async function registrarFalhaSemCaixa(db: Banco, d: DiaSemCaixa, erro: unknown, agora: unknown = sql`clock_timestamp()`): Promise<void> {
  const texto = textoDaConta(erro instanceof Error ? erro.message : String(erro), 400) || "Erro sem mensagem.";
  const alvo = alvoDoDiaSemCaixa(d).toString();
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${travaDoDia(d)}))`.execute(trx);
    const falta = await faltaDoDia(trx, d);
    if (falta.n === 0) return;
    const antes = (await sql<{ n: number; pronto: boolean }>`SELECT falhas.n, falhas.pronto FROM ${falhasDo(sql`${alvo}::bigint`, agora)} falhas`.execute(trx)).rows[0]!;
    if (!antes.pronto) return;
    await sql`INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES ('sem_caixa_dia', ${alvo}::bigint, ${texto})`.execute(trx);
    if (antes.n + 1 < TENTATIVAS_SEM_CAIXA) return;
    if ((await sql`SELECT 1 FROM fin_automatico_aviso WHERE origem = 'sem_caixa_dia' AND alvo = ${alvo}::bigint AND tipo = 'falha'`.execute(trx)).rows.length) return;
    // O aviso diz só o que fazer; o erro técnico fica na tentativa. Não há lançamento à mão no Faturamento: o dia continua na fila.
    const avisoId = await avisar(
      trx,
      d,
      "falhou",
      `Os pagamentos ${doDia(d)} não entraram no Faturamento (${TENTATIVAS_SEM_CAIXA} tentativas com erro; ${quantos(falta)}). O sistema continua tentando a cada 2 horas e lança o dia uma vez só: não lance nada à mão. Avise o programador.`,
      falta,
    );
    await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('sem_caixa_dia', ${alvo}::bigint, 'falha', ${avisoId}::bigint)`.execute(trx);
  });
}

/** O dia com algo pendente há mais de 24 horas depois do fim (ou do começo do financeiro): avisa uma vez que o sistema continua tentando. */
async function avisarDiasDemorando(db: Banco, agora: unknown): Promise<number> {
  const demorando = (
    await sql<{ unidade_id: number; dia: string; canal: CanalSemCaixa }>`
      SELECT f.unidade_id, to_char(f.dia, 'YYYY-MM-DD') AS dia, f.canal_do_dia AS canal
      FROM fin_sem_caixa_fato f JOIN unidade u ON u.id = f.unidade_id CROSS JOIN fin_sem_caixa_inicio i
      WHERE ${naoEntrou}
        AND greatest(((f.dia + 1)::timestamp AT TIME ZONE u.fuso_horario), i.desde) <= ${agora}::timestamptz - make_interval(hours => ${HORAS_PARA_AVISAR_SEM_CAIXA}::int)
        AND NOT EXISTS (SELECT 1 FROM fin_automatico_aviso a WHERE a.origem = 'sem_caixa_dia' AND a.alvo = fin_sem_caixa_alvo(f.unidade_id, f.dia, f.canal_do_dia))
      GROUP BY 1, 2, 3 ORDER BY 2, 1, 3 LIMIT ${DIAS_SEM_CAIXA_POR_VOLTA}`.execute(db)
  ).rows;
  let avisados = 0;
  for (const x of demorando) {
    const d: DiaSemCaixa = { unidadeId: x.unidade_id, dia: x.dia, canal: x.canal };
    const alvo = alvoDoDiaSemCaixa(d).toString();
    avisados += await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${travaDoDia(d)}))`.execute(trx);
      if ((await sql`SELECT 1 FROM fin_automatico_aviso WHERE origem = 'sem_caixa_dia' AND alvo = ${alvo}::bigint`.execute(trx)).rows.length) return 0;
      const falta = await faltaDoDia(trx, d);
      if (falta.n === 0) return 0;
      const avisoId = await avisar(
        trx,
        d,
        "demorando",
        `Os pagamentos ${doDia(d)} ainda não entraram no Faturamento (${quantos(falta)}). O sistema continua tentando e lança o dia uma vez só: não lance nada à mão. Se precisar do número agora, avise o programador.`,
        falta,
      );
      await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('sem_caixa_dia', ${alvo}::bigint, 'demora', ${avisoId}::bigint)`.execute(trx);
      return 1;
    });
  }
  return avisados;
}

/** Uma volta. `agora` (só para os testes): o instante da volta, para o fim do dia, as esperas e as 24 horas. */
export async function lancarPagamentosSemCaixa(
  db: Banco,
  opcoes: { agora?: Date } = {},
): Promise<{ lancados: number; compensacoes: number; falhas: number; passageiras: number; atrasados: number }> {
  const feitos = { lancados: 0, compensacoes: 0, falhas: 0, passageiras: 0, atrasados: 0 };
  const erros = new ItensComErro();
  const agora = sql`coalesce(${opcoes.agora ? opcoes.agora.toISOString() : null}::timestamptz, clock_timestamp())`;
  // Os dias que já terminaram (com a folga) e têm algo que não entrou, os de menos falhas e mais antigos primeiro.
  const pendentes = (
    await sql<Pendente>`
      WITH p AS (
        SELECT f.unidade_id, f.dia, f.canal_do_dia AS canal, string_agg(f.pagamento_id::text, ',') AS ids
        FROM fin_sem_caixa_fato f JOIN unidade u ON u.id = f.unidade_id
        WHERE ${naoEntrou} AND f.dia < ((${agora}::timestamptz - make_interval(mins => ${MINUTOS_DEPOIS_DO_FIM_DO_DIA}::int)) AT TIME ZONE u.fuso_horario)::date
        GROUP BY 1, 2, 3)
      SELECT p.unidade_id, to_char(p.dia, 'YYYY-MM-DD') AS dia, p.canal, falhas.n, p.ids
      FROM p CROSS JOIN ${falhasDo(sql`fin_sem_caixa_alvo(p.unidade_id, p.dia, p.canal)`, agora)} falhas
      WHERE falhas.pronto
      ORDER BY falhas.n, p.dia, p.unidade_id, p.canal LIMIT ${DIAS_SEM_CAIXA_POR_VOLTA}`.execute(db)
  ).rows;
  for (const p of pendentes) {
    const d: DiaSemCaixa = { unidadeId: p.unidade_id, dia: p.dia, canal: p.canal };
    try {
      const versao = await db.transaction().execute((trx) => lancarDia(trx, d, [...new Set(p.ids.split(",").map(Number))]));
      if (versao === 1) feitos.lancados++;
      else if (versao !== null) feitos.compensacoes++;
    } catch (erro) {
      if (falhaPassageira(erro)) {
        feitos.passageiras++;
        continue;
      }
      feitos.falhas++;
      await erros.tentar(`dia sem caixa ${origemDoDiaSemCaixa(d)}`, () => registrarFalhaSemCaixa(db, d, erro, agora));
    }
  }
  await erros.tentar("dias sem caixa demorando", async () => {
    feitos.atrasados = await avisarDiasDemorando(db, agora);
  });
  erros.conferir();
  return feitos;
}
