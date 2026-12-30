/**
 * O movimento dos sócios: aporte, retirada e pró-labore (E30 PR 9; decisão 0079, H19 ajustada pelas respostas R6 e R9, e H26;
 * migração 0220).
 *
 * - Cada movimento leva o nome do sócio (o sócio investidor ou o sócio gerente da loja), o tipo, o valor em centavos, o dia
 *   (hoje ou antes, no dia da loja), uma descrição e a conta do financeiro por onde o dinheiro entrou (aporte) ou saiu
 *   (retirada e pró-labore). O aporte que pagou uma conta a pagar direto (a compra paga com o dinheiro do sócio investidor,
 *   resposta R9) leva a conta a pagar e pode não ter conta do financeiro.
 * - Aporte e retirada ficam fora do resultado (só no fluxo de caixa); o pró-labore, em linha própria abaixo do resultado da
 *   operação (H19). O fluxo e o resultado (PRs 17 e 18) leem daqui.
 * - Só os sócios veem e lançam (resposta R6; P2 pela recomendação) e, como toda ação, o programador: `financeiro.socios`.
 *   O administrador e o financeiro, que têm `financeiro.ver`, não veem; a auditoria (alvo `fin_socio_movimento`, ação
 *   `financeiro.socios`) só mostra os detalhes a quem tem a ação.
 * - Nada muda nem se apaga (RC-17): desfazer é um estorno, com motivo, uma vez só. Cada envio da tela leva uma chave: o mesmo
 *   envio de novo devolve o que já foi gravado; com outros dados, 409 `ja_gravado`.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { CODIGO_JA_GRAVADO, LIMITES_DA_CONTA_A_PAGAR as L } from "./financeiro-contas-a-pagar-comum";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
const ALVO = "fin_socio_movimento";
export const TIPOS_DE_MOVIMENTO_DO_SOCIO = ["aporte", "retirada", "pro_labore"] as const;
export type TipoDeMovimentoDoSocio = (typeof TIPOS_DE_MOVIMENTO_DO_SOCIO)[number];
export const NOME_DO_MOVIMENTO_DO_SOCIO: Readonly<Record<TipoDeMovimentoDoSocio, string>> = { aporte: "Aporte", retirada: "Retirada", pro_labore: "Pró-labore" };
/** Quantos movimentos a lista mostra (os totais somam todos do período). */
export const MOVIMENTOS_POR_LISTA = 500;

export type MovimentoDoSocio = {
  id: number;
  socioId: number;
  socio: string;
  tipo: TipoDeMovimentoDoSocio;
  valorCentavos: number;
  dia: string;
  contaFinanceiraId: number | null;
  contaFinanceira: string | null;
  contaPagarId: number | null;
  descricao: string;
  por: string;
  em: string;
  estorno: { motivo: string; por: string; em: string } | null;
};
export type TotaisDoSocio = { socioId: number; socio: string; aporteCentavos: number; retiradaCentavos: number; proLaboreCentavos: number };
export type MovimentoDosSocios = { de: string; ate: string; movimentos: MovimentoDoSocio[]; totais: TotaisDoSocio[]; socios: { id: number; nome: string }[]; cortada: boolean };

const bemFormado = (v: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v);
const texto = (oQue: string, min: number, max: number) =>
  z
    .string({ error: `${oQue} inválido.` })
    .trim()
    .min(min, `${oQue}: pelo menos ${min} letras.`)
    .max(max, `${oQue}: no máximo ${max} letras.`)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), `${oQue} com caractere inválido.`)
    .refine(bemFormado, `${oQue} com caractere quebrado. Apague e digite de novo.`);
const id = (oQue: string) => z.number({ error: `${oQue} inválido.` }).int(`${oQue} inválido.`).min(1, `${oQue} inválido.`).max(MAIOR_ID, `${oQue} inválido.`);
const dataValida = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const data = (oQue: string) => z.string({ error: `${oQue} inválido.` }).regex(/^\d{4}-\d{2}-\d{2}$/, `${oQue} inválido.`).refine(dataValida, `${oQue} inválido.`);

const esquemaLancar = z
  .object({
    chave: z.string({ error: "Envio sem chave: recarregue a tela." }).regex(/^[0-9A-Za-z_-]{16,80}$/, "Envio sem chave: recarregue a tela."),
    socioId: id("Sócio"),
    tipo: z.enum(TIPOS_DE_MOVIMENTO_DO_SOCIO, { error: "Escolha o tipo: aporte, retirada ou pró-labore." }),
    valorCentavos: z.number({ error: "Valor inválido." }).int("Valor em centavos, sem vírgula.").min(1, "O valor é de pelo menos R$ 0,01.").max(L.valorMaximoCentavos, "Valor grande demais."),
    dia: data("Dia"),
    contaFinanceiraId: id("Conta").nullable().optional(),
    contaPagarId: id("Conta a pagar").nullable().optional(),
    descricao: texto("Descrição", L.descricaoMinima, L.descricaoMaxima),
  })
  .strict();
const esquemaEstornar = z.object({ id: id("Movimento"), motivo: texto("Motivo", L.motivoMinimo, L.motivoMaximo) }).strict();
const esquemaPeriodo = z.object({ de: data("Início").optional(), ate: data("Fim").optional() }).strict();

async function daUnidade(db: Banco, ator: Ator | null, alvoId?: number) {
  const quem = await exigir(db, ator, "financeiro.socios", { tipo: ALVO, ...(alvoId ? { id: alvoId } : {}) });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

function traduzir(e: unknown): never {
  const erro = e as { code?: string; message?: string; constraint?: string };
  if (e instanceof ErroDeRegra) throw e;
  if (erro.code === "23505") throw new ErroDeRegra("conflito", "Este envio já foi usado em outro lançamento. Tente de novo.", { codigo: "chave_outra" });
  if (erro.code === "23514" && erro.message && !erro.constraint) throw new ErroDeRegra("dados_invalidos", erro.message);
  if (erro.code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum valor está fora do permitido. Confira os campos.");
  if (erro.code === "23503") throw new ErroDeRegra("dados_invalidos", "Sócio, conta ou conta a pagar não encontrados.");
  throw e;
}

type Linha = {
  id: number;
  socio_id: number;
  socio: string;
  tipo: TipoDeMovimentoDoSocio;
  valor: string;
  dia: string;
  conta_financeira_id: number | null;
  conta_financeira: string | null;
  conta_pagar_id: number | null;
  descricao: string;
  por: string;
  em: string;
  estorno_motivo: string | null;
  estorno_por: string | null;
  estorno_em: string | null;
};
const LER = sql`
  SELECT m.id, m.socio_id, s.nome AS socio, m.tipo, m.valor_centavos::text AS valor, to_char(m.dia, 'YYYY-MM-DD') AS dia,
    m.conta_financeira_id, c.nome AS conta_financeira, m.conta_pagar_id, m.descricao, u.nome AS por,
    to_char(m.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em,
    x.motivo AS estorno_motivo, ux.nome AS estorno_por, to_char(x.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS estorno_em
  FROM fin_socio_movimento m JOIN usuario s ON s.id = m.socio_id JOIN usuario u ON u.id = m.por
  LEFT JOIN fin_conta c ON c.id = m.conta_financeira_id
  LEFT JOIN fin_socio_movimento_estorno x ON x.movimento_id = m.id LEFT JOIN usuario ux ON ux.id = x.por`;
const doBanco = (l: Linha): MovimentoDoSocio => ({
  id: l.id,
  socioId: l.socio_id,
  socio: l.socio,
  tipo: l.tipo,
  valorCentavos: Number(l.valor),
  dia: l.dia,
  contaFinanceiraId: l.conta_financeira_id,
  contaFinanceira: l.conta_financeira,
  contaPagarId: l.conta_pagar_id,
  descricao: l.descricao,
  por: l.por,
  em: l.em,
  estorno: l.estorno_motivo ? { motivo: l.estorno_motivo, por: l.estorno_por!, em: l.estorno_em! } : null,
});
async function umMovimento(db: Banco, unidadeId: number, movimentoId: number): Promise<MovimentoDoSocio> {
  const l = (await sql<Linha>`SELECT * FROM (${LER}) q WHERE q.id = ${movimentoId} AND EXISTS (SELECT 1 FROM fin_socio_movimento m WHERE m.id = q.id AND m.unidade_id = ${unidadeId})`.execute(db)).rows[0];
  if (!l) throw new ErroDeRegra("nao_encontrado", "Movimento não encontrado.");
  return doBanco(l);
}

/**
 * Lança um movimento de sócio. O mesmo envio (a chave) de novo devolve o já lançado; com outros dados, 409 `ja_gravado`.
 * Retirada e pró-labore saem de uma conta do financeiro; o aporte entra numa conta do financeiro ou pagou uma conta a pagar.
 */
export async function lancarMovimentoDoSocio(db: Banco, ator: Ator | null, dados: unknown): Promise<MovimentoDoSocio> {
  const quem = await daUnidade(db, ator);
  const d = validar(esquemaLancar, dados);
  const conta = d.contaFinanceiraId ?? null;
  const contaPagar = d.contaPagarId ?? null;
  if (d.tipo !== "aporte" && contaPagar !== null) throw new ErroDeRegra("dados_invalidos", "Só o aporte pode ter pago uma conta a pagar.");
  if (conta !== null && contaPagar !== null)
    throw new ErroDeRegra("dados_invalidos", "Escolha um caminho só: a conta em que o dinheiro entrou OU a conta a pagar que o sócio pagou (não os dois).");
  if (conta === null && contaPagar === null)
    throw new ErroDeRegra("dados_invalidos", d.tipo === "aporte" ? "Escolha a conta em que o dinheiro entrou (ou a conta a pagar que o sócio pagou)." : "Escolha a conta de onde o dinheiro saiu.");
  let movimentoId: number;
  try {
    movimentoId = await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_socio_envio:${d.chave}`}))`.execute(trx);
      const ja = (
        await sql<{ id: number; unidade_id: number; socio_id: number; tipo: string; valor: string; dia: string; conta: number | null; pagar: number | null; descricao: string }>`
          SELECT id, unidade_id, socio_id, tipo, valor_centavos::text AS valor, to_char(dia, 'YYYY-MM-DD') AS dia, conta_financeira_id AS conta, conta_pagar_id AS pagar, descricao
          FROM fin_socio_movimento WHERE chave = ${d.chave}`.execute(trx)
      ).rows[0];
      if (ja) {
        if (ja.unidade_id !== quem.unidadeId) throw new ErroDeRegra("conflito", "Este envio já foi usado em outro lançamento. Tente de novo.", { codigo: "chave_outra" });
        const igual = ja.socio_id === d.socioId && ja.tipo === d.tipo && Number(ja.valor) === d.valorCentavos && ja.dia === d.dia && ja.conta === conta && ja.pagar === contaPagar && ja.descricao === d.descricao;
        if (!igual) throw new ErroDeRegra("conflito", "Este lançamento já foi gravado com outros dados. Abra a lista de novo.", { codigo: CODIGO_JA_GRAVADO });
        return ja.id;
      }
      const novo = (
        await sql<{ id: number }>`
          INSERT INTO fin_socio_movimento (unidade_id, socio_id, tipo, valor_centavos, dia, conta_financeira_id, conta_pagar_id, descricao, chave, por)
          VALUES (${quem.unidadeId}, ${d.socioId}, ${d.tipo}, ${d.valorCentavos}, ${d.dia}::date, ${conta}, ${contaPagar}, ${d.descricao}, ${d.chave}, ${quem.usuarioId})
          RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.socios",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: novo,
        detalhes: { operacao: "lancar_movimento_do_socio", socioId: d.socioId, tipo: d.tipo, valorCentavos: d.valorCentavos, dia: d.dia, contaFinanceiraId: conta, contaPagarId: contaPagar },
        ip: quem.ip,
      });
      return novo;
    });
  } catch (e) {
    traduzir(e);
  }
  return umMovimento(db, quem.unidadeId, movimentoId);
}

/** Desfaz um movimento: um estorno, com motivo, uma vez só. Já estornado: devolve como está. */
export async function estornarMovimentoDoSocio(db: Banco, ator: Ator | null, dados: unknown): Promise<MovimentoDoSocio> {
  const quem = await daUnidade(db, ator);
  const d = validar(esquemaEstornar, dados);
  try {
    await db.transaction().execute(async (trx) => {
      const m = (await sql<{ id: number; valor: string }>`SELECT id, valor_centavos::text AS valor FROM fin_socio_movimento WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
      if (!m) throw new ErroDeRegra("nao_encontrado", "Movimento não encontrado.");
      const r = await sql`INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES (${d.id}, ${d.motivo}, ${quem.usuarioId}) ON CONFLICT (movimento_id) DO NOTHING`.execute(trx);
      if (!r.numAffectedRows) return;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.socios",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: d.id,
        detalhes: { operacao: "estornar_movimento_do_socio", motivo: d.motivo, valorCentavos: Number(m.valor) },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return umMovimento(db, quem.unidadeId, d.id);
}

/**
 * O movimento dos sócios no período (padrão: o mês de hoje até hoje, no dia da loja): os movimentos (os mais novos primeiro,
 * até 500, com o aviso de corte), os totais por sócio e tipo (sem os estornados, somados no banco, de TODOS os do período) e
 * os sócios da loja (para o formulário).
 */
export async function verMovimentoDosSocios(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<MovimentoDosSocios> {
  const quem = await daUnidade(db, ator);
  const d = validar(esquemaPeriodo, dados ?? {});
  const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${quem.unidadeId}`.execute(db)).rows[0]!.d;
  const de = d.de ?? `${hoje.slice(0, 7)}-01`;
  const ate = d.ate ?? hoje;
  if (de > ate) throw new ErroDeRegra("dados_invalidos", "O início do período vem antes do fim.");
  const linhas = (
    await sql<Linha>`
      SELECT q.* FROM (${LER}) q JOIN fin_socio_movimento m ON m.id = q.id
      WHERE m.unidade_id = ${quem.unidadeId} AND m.dia BETWEEN ${de}::date AND ${ate}::date
      ORDER BY m.dia DESC, m.id DESC LIMIT ${MOVIMENTOS_POR_LISTA + 1}`.execute(db)
  ).rows;
  const totais = (
    await sql<{ socio_id: number; socio: string; aporte: string; retirada: string; pro_labore: string }>`
      SELECT m.socio_id, s.nome AS socio,
        coalesce(sum(m.valor_centavos) FILTER (WHERE m.tipo = 'aporte'), 0)::text AS aporte,
        coalesce(sum(m.valor_centavos) FILTER (WHERE m.tipo = 'retirada'), 0)::text AS retirada,
        coalesce(sum(m.valor_centavos) FILTER (WHERE m.tipo = 'pro_labore'), 0)::text AS pro_labore
      FROM fin_socio_movimento m JOIN usuario s ON s.id = m.socio_id
      WHERE m.unidade_id = ${quem.unidadeId} AND m.dia BETWEEN ${de}::date AND ${ate}::date
        AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno x WHERE x.movimento_id = m.id)
      GROUP BY m.socio_id, s.nome ORDER BY s.nome, m.socio_id`.execute(db)
  ).rows;
  const socios = (
    await sql<{ id: number; nome: string }>`
      SELECT DISTINCT u.id, u.nome FROM usuario_perfil up JOIN usuario u ON u.id = up.usuario_id
      WHERE up.unidade_id = ${quem.unidadeId} AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral') ORDER BY u.nome, u.id`.execute(db)
  ).rows;
  return {
    de,
    ate,
    movimentos: linhas.slice(0, MOVIMENTOS_POR_LISTA).map(doBanco),
    totais: totais.map((t) => ({ socioId: t.socio_id, socio: t.socio, aporteCentavos: Number(t.aporte), retiradaCentavos: Number(t.retirada), proLaboreCentavos: Number(t.pro_labore) })),
    socios,
    cortada: linhas.length > MOVIMENTOS_POR_LISTA,
  };
}
