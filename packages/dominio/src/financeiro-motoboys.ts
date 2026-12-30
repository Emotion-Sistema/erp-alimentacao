/**
 * A prestação de contas do motoboy vira conta a pagar (E30 PR 8; decisão 0073, H35; decisão 0079, adendo do PR 8; migração
 * 0219). O worker chama de 5 em 5 minutos (e ao subir):
 * - **A conta da prestação:** a prestação fechada no caixa desde o começo do financeiro (`fin_motoboy_inicio`), sem nenhuma
 *   entrega "a definir" e com o devido acima de zero (o valor pela regra, as diárias e as diferenças do financeiro), gera UMA
 *   conta a pagar ao motoboy (origem "motoboy"): a prestação é a chave (UNIQUE na ligação, a chave da versão e uma trava por
 *   prestação). A conta nasce "a aprovar", com uma parcela: vence 7 dias depois do fechamento (D53), competência no mês do
 *   fechamento, categoria "Motoboys" (D3), sem fornecedor (o motoboy é da equipe); "quem lançou" é quem fechou a prestação.
 *   A prestação "a definir" nunca tem valor (a diferença é recusada nela) e não vira conta (D54).
 * - **A diferença registrada depois** (um acerto por diferença): a conta que está como nasceu (só versões do sistema, uma
 *   parcela, sem pagamento) ganha a versão nova com o devido de agora (volta a "a aprovar"), ou é cancelada se o devido zerou;
 *   a que alguém mudou ou que já tem pagamento gera um aviso para conferir.
 * - **O que falha:** o mesmo cuidado da compra recebida (revisões dos PRs 768 e 771): o erro passageiro não conta; as tentativas
 *   esperam 30 minutos e 2 horas; no máximo uma falha contada por volta; depois de 3, sai da fila com um aviso (e nunca nasce
 *   depois dele, conferido dentro da trava); a prestação com valor que passa de 24 horas sem conta avisa que o sistema continua
 *   tentando (não lance à mão), e o aviso sai sozinho quando a conta nasce.
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { falhaPassageira, textoDaConta } from "./financeiro-compras";
import { ItensComErro } from "./itens-com-erro";

export const PRESTACOES_POR_VOLTA = 200;
export const TENTATIVAS_DO_MOTOBOY = 3;
export const ESPERA_DEPOIS_DA_FALHA_DO_MOTOBOY_MINUTOS = [30, 120] as const;
export const HORAS_PARA_AVISAR_O_MOTOBOY = 24;
/** A conta do motoboy vence tantos dias depois do fechamento da prestação (D53; a confirmar com o responsável). */
export const DIAS_PARA_PAGAR_O_MOTOBOY = 7;
export const CATEGORIA_DO_MOTOBOY = "taxas.motoboys";
export const TIPO_DO_AVISO_DO_MOTOBOY = {
  falhou: "fin.conta_pagar.motoboy_falhou",
  demorando: "fin.conta_pagar.motoboy_demorando",
  diferenca: "fin.conta_pagar.motoboy_diferenca",
  diferencaFalhou: "fin.conta_pagar.motoboy_diferenca_falhou",
} as const;
/** Quem recebe: os mesmos dos avisos das contas a pagar (D33 e D45). */
export const CARGOS_DO_AVISO_DO_MOTOBOY = ["dono", "gerente_geral", "administrador", "financeiro", "programador"] as const;
const ALVO = "fin_conta_pagar";

const chaveDaConta = (prestacaoId: number, geracao: number) => `motoboy-prestacao-${String(prestacaoId).padStart(12, "0")}${geracao > 1 ? `-g${geracao}` : ""}`;
const chaveDoAcerto = (ajusteId: number) => `motoboy-diferenca-${String(ajusteId).padStart(12, "0")}`;

/** O devido da prestação agora (centavos) e se tem entrega "a definir" (sem valor). */
const devidoSql = (prestacao: unknown) => sql<string>`(
  SELECT json_build_object(
    'devido', ((SELECT coalesce(sum(i.valor_centavos), 0) FROM entrega_prestacao_item i WHERE i.prestacao_id = ${prestacao})
      + (SELECT coalesce(sum(d.valor_centavos), 0) FROM entrega_prestacao_diaria d WHERE d.prestacao_id = ${prestacao})
      + (SELECT coalesce(sum(a.diferenca_centavos), 0) FROM entrega_prestacao_ajuste a WHERE a.prestacao_id = ${prestacao}))::text,
    'a_definir', EXISTS (SELECT 1 FROM entrega_prestacao_item i WHERE i.prestacao_id = ${prestacao} AND (i.valor_centavos IS NULL OR i.regra_versao_id IS NULL)))::text)`;
type Devido = { devido: string; a_definir: boolean };
const lerDevido = (t: string) => JSON.parse(t) as Devido;
/** A prestação pronta para virar conta: com valor e sem "a definir". */
const comValor = (prestacao: unknown) => sql<boolean>`(SELECT (x->>'devido')::bigint > 0 AND NOT (x->>'a_definir')::boolean FROM (SELECT ${devidoSql(prestacao)}::json AS x) q)`;

/**
 * A prestação sem conta em aberto (revisão do PR 774, B1): nenhuma conta ainda, ou a última cancelada PELO PRÓPRIO SISTEMA (o
 * devido zerou). A cancelada por uma pessoa nunca ganha outra conta sozinha (um aviso pede a conferência).
 */
const semContaAberta = (prestacao: unknown) => sql<boolean>`NOT EXISTS (
  SELECT 1 FROM fin_conta_pagar_motoboy l WHERE l.prestacao_id = ${prestacao}
    AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy_acerto k WHERE k.conta_id = l.conta_id AND k.acao = 'cancelada'))`;

/** O alvo pronto para tentar: menos de 3 falhas e, depois de uma falha, a espera já passou. */
const falhasDo = (origem: string, alvo: unknown, agora: unknown) => sql<{ n: number; pronto: boolean }>`LATERAL (
  SELECT count(*)::int AS n,
    count(*) < ${TENTATIVAS_DO_MOTOBOY}
      AND (count(*) = 0 OR max(t.em) <= ${agora}::timestamptz - make_interval(mins => CASE count(*) WHEN 1 THEN ${ESPERA_DEPOIS_DA_FALHA_DO_MOTOBOY_MINUTOS[0]}::int ELSE ${ESPERA_DEPOIS_DA_FALHA_DO_MOTOBOY_MINUTOS[1]}::int END)) AS pronto
  FROM fin_automatico_tentativa t WHERE t.origem = ${origem} AND t.alvo = ${alvo})`;

const avisar = (trx: Banco, unidadeId: number, tipo: keyof typeof TIPO_DO_AVISO_DO_MOTOBOY, texto: string, dados: Record<string, unknown>) =>
  criarAlerta(trx, { unidadeId, paraCargos: CARGOS_DO_AVISO_DO_MOTOBOY, tipo: TIPO_DO_AVISO_DO_MOTOBOY[tipo], prioridade: "urgente", texto, dados });

type Prestacao = { id: number; unidade_id: number; motoboy: string; fechada_por: number; dia: string; competencia: string; vencimento: string; devido: string };

/** "nº 12 do motoboy Fulano de 30/12/2026" (para os avisos). */
const daPrestacao = (p: { id: number; motoboy: string; dia: string }) => `nº ${p.id} do motoboy ${textoDaConta(p.motoboy, 80)} de ${p.dia}`;

async function lerPrestacao(trx: Banco, prestacaoId: number): Promise<Prestacao | null> {
  return (
    (
      await sql<Prestacao>`
        SELECT p.id, p.unidade_id, m.nome AS motoboy, p.fechada_por,
          to_char((p.fechada_em AT TIME ZONE u.fuso_horario)::date, 'DD/MM/YYYY') AS dia,
          to_char(date_trunc('month', (p.fechada_em AT TIME ZONE u.fuso_horario)::date), 'YYYY-MM-DD') AS competencia,
          to_char((p.fechada_em AT TIME ZONE u.fuso_horario)::date + ${DIAS_PARA_PAGAR_O_MOTOBOY}::int, 'YYYY-MM-DD') AS vencimento,
          ${devidoSql(sql`p.id`)} AS devido
        FROM entrega_prestacao p JOIN usuario m ON m.id = p.motoboy_id JOIN unidade u ON u.id = p.unidade_id
        WHERE p.id = ${prestacaoId}`.execute(trx)
    ).rows[0] ?? null
  );
}

/** A conta de uma prestação (dentro da trava da prestação). Devolve se criou. */
async function criarContaDoMotoboy(trx: Banco, prestacaoId: number): Promise<boolean> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_motoboy:${prestacaoId}`}))`.execute(trx);
  // Já tem conta em aberto (outro worker), a última foi cancelada por uma pessoa, ou já saiu da fila com o aviso das 3 falhas
  // (lance à mão): nada a fazer, nunca depois dele.
  const resolvida = await sql`
    SELECT 1 WHERE NOT ${semContaAberta(prestacaoId)}
      OR EXISTS (SELECT 1 FROM fin_automatico_aviso f WHERE f.origem = 'motoboy_conta' AND f.alvo = ${prestacaoId} AND f.tipo = 'falha')`.execute(trx);
  if (resolvida.rows.length) return false;
  const geracao = (await sql<{ g: number }>`SELECT coalesce(max(geracao), 0)::int + 1 AS g FROM fin_conta_pagar_motoboy WHERE prestacao_id = ${prestacaoId}`.execute(trx)).rows[0]!.g;
  const p = await lerPrestacao(trx, prestacaoId);
  if (!p) return false;
  const d = lerDevido(p.devido);
  const valor = Number(d.devido);
  if (d.a_definir || valor < 1) return false;
  const categoria = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = ${CATEGORIA_DO_MOTOBOY} AND ativa AND pai_id IS NOT NULL`.execute(trx)).rows[0];
  if (!categoria) throw new Error("A categoria Motoboys não está ativa no plano de contas.");
  const descricao = textoDaConta(`Motoboy ${p.motoboy}: prestação nº ${p.id} de ${p.dia}`, 200);
  const contaId = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (${p.unidade_id}, 'motoboy', ${p.fechada_por}) RETURNING id`.execute(trx)).rows[0]!.id;
  const versaoId = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${contaId}, 1, NULL, ${categoria.id}, ${descricao}, ${p.competencia}::date, ${valor}, 1, NULL, ${chaveDaConta(p.id, geracao)}, ${p.fechada_por})
      RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versaoId}::bigint, 1, ${p.vencimento}::date, ${valor}, NULL)`.execute(trx);
  await sql`INSERT INTO fin_conta_pagar_motoboy (conta_id, prestacao_id, geracao) VALUES (${contaId}, ${p.id}, ${geracao})`.execute(trx);
  await auditar(trx, {
    usuarioId: p.fechada_por,
    acao: "motoboys.organizar",
    resultado: "permitido",
    alvoTipo: ALVO,
    alvoId: contaId,
    detalhes: {
      operacao: "lancar_conta_a_pagar",
      origem: "motoboy",
      prestacaoId: p.id,
      geracao,
      versao: 1,
      categoriaId: categoria.id,
      descricao,
      competencia: p.competencia.slice(0, 7),
      valorCentavos: valor,
      parcelas: [{ vencimento: p.vencimento, valorCentavos: valor, boleto: false }],
    },
  });
  return true;
}

type Acerto = { ajuste_id: number; conta_id: number; prestacao_id: number; por: number };

/** Um acerto (dentro da trava da conta). Devolve o que foi feito, ou null se já foi feito (ou saiu da fila). */
async function acertarConta(trx: Banco, a: Acerto): Promise<"versao" | "cancelada" | "avisada" | "nada" | null> {
  await sql`SELECT id FROM fin_conta_pagar WHERE id = ${a.conta_id} FOR UPDATE`.execute(trx);
  const feito = await sql`
    SELECT 1 WHERE EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy_acerto WHERE ajuste_id = ${a.ajuste_id})
      OR EXISTS (SELECT 1 FROM fin_automatico_aviso f WHERE f.origem = 'motoboy_ajuste' AND f.alvo = ${a.ajuste_id} AND f.tipo = 'falha')`.execute(trx);
  if (feito.rows.length) return null;
  const c = (
    await sql<{ cancelada: boolean; cancelada_pelo_sistema: boolean; cancelou: string | null; pelo_socio: string | null; pago: boolean; versao: number; valor: string; so_do_sistema: boolean; parcelas: number; vencimento: string; descricao: string;
      categoria_id: number; competencia: string; unidade_id: number }>`
      SELECT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id) AS cancelada,
        EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy_acerto k WHERE k.conta_id = c.id AND k.acao = 'cancelada') AS cancelada_pelo_sistema,
        (SELECT u.nome FROM fin_conta_pagar_cancelamento x JOIN usuario u ON u.id = x.por WHERE x.conta_id = c.id) AS cancelou,
        (SELECT s.nome FROM fin_socio_movimento m JOIN usuario s ON s.id = m.socio_id WHERE m.conta_pagar_id = c.id
           AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id) ORDER BY m.id LIMIT 1) AS pelo_socio,
        EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.conta_id = c.id AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)) AS pago,
        v.versao, v.valor_centavos::text AS valor, v.parcelas, v.descricao, v.categoria_id, to_char(v.competencia, 'YYYY-MM-DD') AS competencia, c.unidade_id,
        NOT EXISTS (SELECT 1 FROM fin_conta_pagar_versao o WHERE o.conta_id = c.id AND o.chave NOT LIKE 'motoboy-%') AS so_do_sistema,
        (SELECT to_char(p.vencimento, 'YYYY-MM-DD') FROM fin_conta_pagar_parcela p WHERE p.versao_id = v.id ORDER BY p.numero LIMIT 1) AS vencimento
      FROM fin_conta_pagar c JOIN LATERAL (SELECT * FROM fin_conta_pagar_versao v WHERE v.conta_id = c.id ORDER BY v.versao DESC LIMIT 1) v ON true
      WHERE c.id = ${a.conta_id}`.execute(trx)
  ).rows[0]!;
  const marcar = async (acao: "versao" | "cancelada" | "avisada" | "nada", avisoId: string | null = null) => {
    await sql`INSERT INTO fin_conta_pagar_motoboy_acerto (ajuste_id, conta_id, acao, aviso_id) VALUES (${a.ajuste_id}, ${a.conta_id}, ${acao}, ${avisoId}::bigint)`.execute(trx);
    return acao;
  };
  const novo = Number(lerDevido((await sql<{ d: string }>`SELECT ${devidoSql(a.prestacao_id)} AS d`.execute(trx)).rows[0]!.d).devido);
  if (c.cancelada) {
    // Cancelada pelo próprio sistema (o devido zerou): a fila cria a conta da geração seguinte se o devido voltou acima de zero
    // (B1). Cancelada por uma pessoa: o sistema não cria outra; com devido acima de zero, avisa (nunca em silêncio).
    if (c.cancelada_pelo_sistema || novo < 1) return marcar("nada");
    const p = (await lerPrestacao(trx, a.prestacao_id))!;
    return marcar(
      "avisada",
      await avisar(
        trx,
        c.unidade_id,
        "diferenca",
        `A conta da prestação nº ${p.id} de ${textoDaConta(p.motoboy, 80)} foi cancelada por ${textoDaConta(c.cancelou ?? "alguém", 80)}, mas agora o devido é ${reais(novo)}. Confira se já foi pago por fora. Se não foi, lance uma conta à mão uma vez. O sistema não vai criar outra.`,
        { contaId: a.conta_id, prestacaoId: a.prestacao_id, ajusteId: a.ajuste_id, devidoCentavos: novo },
      ),
    );
  }
  const antes = Number(c.valor);
  if (novo === antes) return marcar("nada");
  // Paga pelo sócio (aporte em vigor; revisão do PR 775, B1): conta como pagamento, não cancela nem muda, só avisa.
  if (c.pelo_socio) {
    const p = (await lerPrestacao(trx, a.prestacao_id))!;
    return marcar(
      "avisada",
      await avisar(
        trx,
        c.unidade_id,
        "diferenca",
        `A prestação ${daPrestacao(p)} recebeu uma diferença: o devido agora é ${reais(novo)} e a conta a pagar está com ${reais(antes)}. Esta conta foi paga pelo sócio ${textoDaConta(c.pelo_socio, 80)}. Estorne o aporte em Movimento dos sócios e depois acerte esta mesma conta. Não lance outra.`,
        { contaId: a.conta_id, prestacaoId: a.prestacao_id, ajusteId: a.ajuste_id, devidoCentavos: novo, valorDaContaCentavos: antes },
      ),
    );
  }
  if (c.pago || !c.so_do_sistema || c.parcelas !== 1) {
    const p = (await lerPrestacao(trx, a.prestacao_id))!;
    return marcar(
      "avisada",
      await avisar(
        trx,
        c.unidade_id,
        "diferenca",
        novo < 1
          ? `A prestação ${daPrestacao(p)} recebeu uma diferença e o devido zerou (a conta a pagar está com ${reais(antes)}). Cancele esta conta em Contas a pagar${
              c.pago ? ", estornando o pagamento antes" : ""
            }. Não lance outra.`
          : `A prestação ${daPrestacao(p)} recebeu uma diferença: o devido agora é ${reais(novo)} e a conta a pagar está com ${reais(antes)}. ${
              c.pago ? "Estorne o pagamento em Contas a pagar, depois acerte o valor desta mesma conta. Não lance outra." : "Confira e acerte o valor desta mesma conta. Não lance outra."
            }`,
        { contaId: a.conta_id, prestacaoId: a.prestacao_id, ajusteId: a.ajuste_id, devidoCentavos: novo, valorDaContaCentavos: antes },
      ),
    );
  }
  if (novo < 1) {
    const motivo = `A diferença registrada na prestação zerou o devido (era ${reais(antes)}).`;
    await sql`INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES (${a.conta_id}, ${motivo}, ${a.por})`.execute(trx);
    await auditar(trx, {
      usuarioId: a.por,
      acao: "financeiro.gerenciar",
      resultado: "permitido",
      alvoTipo: ALVO,
      alvoId: a.conta_id,
      detalhes: { operacao: "cancelar_conta_a_pagar", origem: "motoboy", prestacaoId: a.prestacao_id, ajusteId: a.ajuste_id, versao: c.versao, motivo, valorCentavos: antes },
    });
    return marcar("cancelada");
  }
  const motivo = `Diferença registrada na prestação: de ${reais(antes)} para ${reais(novo)}.`;
  const versaoId = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${a.conta_id}, ${c.versao + 1}, NULL, ${c.categoria_id}, ${c.descricao}, ${c.competencia}::date, ${novo}, 1, ${motivo}, ${chaveDoAcerto(a.ajuste_id)}, ${a.por})
      RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versaoId}::bigint, 1, ${c.vencimento}::date, ${novo}, NULL)`.execute(trx);
  await auditar(trx, {
    usuarioId: a.por,
    acao: "financeiro.gerenciar",
    resultado: "permitido",
    alvoTipo: ALVO,
    alvoId: a.conta_id,
    detalhes: {
      operacao: "mudar_conta_a_pagar",
      origem: "motoboy",
      prestacaoId: a.prestacao_id,
      ajusteId: a.ajuste_id,
      versao: c.versao + 1,
      motivo,
      antes: { valorCentavos: antes },
      depois: { valorCentavos: novo, parcelas: [{ vencimento: c.vencimento, valorCentavos: novo, boleto: false }] },
    },
  });
  return marcar("versao");
}

export type FalhaDoMotoboy = { origem: "motoboy_conta"; prestacaoId: number } | { origem: "motoboy_ajuste"; prestacaoId: number; ajusteId: number; contaId: number };

/**
 * A falha (fora da transação que falhou): registra a tentativa e, na 3ª, avisa uma vez (sai da fila). Não registra: a conta
 * já existe ou o acerto já entrou (outro worker), nem a falha que outro worker já contou nesta volta.
 */
export async function registrarFalhaDoMotoboy(db: Banco, f: FalhaDoMotoboy, erro: unknown, agora: unknown = sql`clock_timestamp()`): Promise<void> {
  const texto = textoDaConta(erro instanceof Error ? erro.message : String(erro), 400) || "Erro sem mensagem.";
  const alvo = f.origem === "motoboy_conta" ? f.prestacaoId : f.ajusteId;
  await db.transaction().execute(async (trx) => {
    if (f.origem === "motoboy_conta") {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_motoboy:${f.prestacaoId}`}))`.execute(trx);
      if ((await sql`SELECT 1 WHERE NOT ${semContaAberta(f.prestacaoId)}`.execute(trx)).rows.length) return;
    } else {
      await sql`SELECT id FROM fin_conta_pagar WHERE id = ${f.contaId} FOR UPDATE`.execute(trx);
      if ((await sql`SELECT 1 FROM fin_conta_pagar_motoboy_acerto WHERE ajuste_id = ${f.ajusteId}`.execute(trx)).rows.length) return;
    }
    const antes = (await sql<{ n: number; pronto: boolean }>`SELECT falhas.n, falhas.pronto FROM ${falhasDo(f.origem, alvo, agora)} falhas`.execute(trx)).rows[0]!;
    if (!antes.pronto) return;
    await sql`INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES (${f.origem}, ${alvo}, ${texto})`.execute(trx);
    if (antes.n + 1 < TENTATIVAS_DO_MOTOBOY) return;
    if ((await sql`SELECT 1 FROM fin_automatico_aviso WHERE origem = ${f.origem} AND alvo = ${alvo} AND tipo = 'falha'`.execute(trx)).rows.length) return;
    const p = (await lerPrestacao(trx, f.prestacaoId))!;
    // O aviso diz só o que fazer; o erro técnico fica na tentativa. Depois dele, o sistema não lança mais (conferido na trava).
    const avisoId = await avisar(
      trx,
      p.unidade_id,
      f.origem === "motoboy_conta" ? "falhou" : "diferencaFalhou",
      f.origem === "motoboy_conta"
        ? `A prestação ${daPrestacao(p)} não virou conta a pagar (devido ${reais(Number(lerDevido(p.devido).devido))}). Lance à mão em Contas a pagar.`
        : `A diferença registrada na prestação ${daPrestacao(p)} não chegou à conta a pagar. Acerte o valor desta mesma conta à mão em Contas a pagar.`,
      f.origem === "motoboy_conta" ? { prestacaoId: f.prestacaoId } : { prestacaoId: f.prestacaoId, ajusteId: f.ajusteId, contaId: f.contaId },
    );
    await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES (${f.origem}, ${alvo}, 'falha', ${avisoId}::bigint)`.execute(trx);
  });
}

/**
 * O instante em que a prestação passou a ter valor: o fechamento, se o valor pela regra já era acima de zero; senão, a primeira
 * diferença que deixou o devido acima de zero.
 */
const comValorDesde = (prestacao: unknown) => sql<Date | null>`(
  SELECT CASE WHEN base.v > 0 THEN base.fechada_em ELSE (
    SELECT min(x.em) FROM (SELECT a.em, base.v + sum(a.diferenca_centavos) OVER (ORDER BY a.id) AS acc FROM entrega_prestacao_ajuste a WHERE a.prestacao_id = ${prestacao}) x
    WHERE x.acc > 0) END
  FROM (SELECT px.fechada_em,
          (SELECT coalesce(sum(i.valor_centavos), 0) FROM entrega_prestacao_item i WHERE i.prestacao_id = px.id)
          + (SELECT coalesce(sum(d.valor_centavos), 0) FROM entrega_prestacao_diaria d WHERE d.prestacao_id = px.id) AS v
        FROM entrega_prestacao px WHERE px.id = ${prestacao}) base)`;

/** A prestação com valor há mais de 24 horas sem conta: avisa uma vez que o sistema continua tentando (não lance à mão). */
async function avisarPrestacoesDemorando(db: Banco, agora: unknown): Promise<number> {
  const demorando = (
    await sql<{ id: number }>`
      SELECT p.id FROM entrega_prestacao p CROSS JOIN fin_motoboy_inicio i
      WHERE p.fechada_em >= i.desde
        AND ${semContaAberta(sql`p.id`)}
        AND NOT EXISTS (SELECT 1 FROM fin_automatico_aviso f WHERE f.origem = 'motoboy_conta' AND f.alvo = p.id)
        AND ${comValor(sql`p.id`)}
        AND ${comValorDesde(sql`p.id`)} <= ${agora}::timestamptz - make_interval(hours => ${HORAS_PARA_AVISAR_O_MOTOBOY}::int)
      ORDER BY p.id LIMIT ${PRESTACOES_POR_VOLTA}`.execute(db)
  ).rows;
  let avisadas = 0;
  for (const x of demorando)
    avisadas += await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_motoboy:${x.id}`}))`.execute(trx);
      const ainda = await sql`
        SELECT 1 WHERE ${semContaAberta(x.id)}
          AND NOT EXISTS (SELECT 1 FROM fin_automatico_aviso f WHERE f.origem = 'motoboy_conta' AND f.alvo = ${x.id})`.execute(trx);
      if (!ainda.rows.length) return 0;
      const p = (await lerPrestacao(trx, x.id))!;
      const avisoId = await avisar(
        trx,
        p.unidade_id,
        "demorando",
        `A prestação ${daPrestacao(p)} ainda não virou conta a pagar. O sistema continua tentando: não lance à mão. Se o pagamento for urgente, avise o programador.`,
        { prestacaoId: x.id },
      );
      await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('motoboy_conta', ${x.id}, 'demora', ${avisoId}::bigint)`.execute(trx);
      return 1;
    });
  return avisadas;
}

/** Uma volta. `agora` (só para os testes): o instante da volta, para as esperas e as 24 horas. */
export async function lancarPrestacoesDosMotoboys(
  db: Banco,
  opcoes: { agora?: Date } = {},
): Promise<{ criadas: number; versoes: number; canceladas: number; avisos: number; falhas: number; passageiras: number; atrasadas: number }> {
  const feitos = { criadas: 0, versoes: 0, canceladas: 0, avisos: 0, falhas: 0, passageiras: 0, atrasadas: 0 };
  const erros = new ItensComErro();
  const agora = sql`coalesce(${opcoes.agora ? opcoes.agora.toISOString() : null}::timestamptz, clock_timestamp())`;
  const falhou = async (f: FalhaDoMotoboy, erro: unknown) => {
    if (falhaPassageira(erro)) {
      feitos.passageiras++;
      return;
    }
    feitos.falhas++;
    await erros.tentar(`falha ${f.origem}`, () => registrarFalhaDoMotoboy(db, f, erro, agora));
  };
  const novas = (
    await sql<{ id: number }>`
      SELECT p.id FROM entrega_prestacao p CROSS JOIN fin_motoboy_inicio i
      CROSS JOIN ${falhasDo("motoboy_conta", sql`p.id`, agora)} falhas
      WHERE p.fechada_em >= i.desde AND falhas.pronto
        AND ${semContaAberta(sql`p.id`)}
        AND NOT EXISTS (SELECT 1 FROM fin_automatico_aviso f WHERE f.origem = 'motoboy_conta' AND f.alvo = p.id AND f.tipo = 'falha')
        AND ${comValor(sql`p.id`)}
      ORDER BY falhas.n, p.id LIMIT ${PRESTACOES_POR_VOLTA}`.execute(db)
  ).rows;
  for (const n of novas)
    try {
      if (await db.transaction().execute((trx) => criarContaDoMotoboy(trx, n.id))) feitos.criadas++;
    } catch (erro) {
      await falhou({ origem: "motoboy_conta", prestacaoId: n.id }, erro);
    }
  const acertos = (
    await sql<Acerto>`
      SELECT a.id AS ajuste_id, l.conta_id, l.prestacao_id, a.por
      FROM entrega_prestacao_ajuste a
      JOIN LATERAL (SELECT * FROM fin_conta_pagar_motoboy l WHERE l.prestacao_id = a.prestacao_id ORDER BY l.geracao DESC LIMIT 1) l ON true
      CROSS JOIN ${falhasDo("motoboy_ajuste", sql`a.id`, agora)} falhas
      WHERE falhas.pronto AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy_acerto k WHERE k.ajuste_id = a.id)
      ORDER BY falhas.n, a.id LIMIT ${PRESTACOES_POR_VOLTA}`.execute(db)
  ).rows;
  for (const a of acertos)
    try {
      const feito = await db.transaction().execute((trx) => acertarConta(trx, a));
      if (feito === "versao") feitos.versoes++;
      else if (feito === "cancelada") feitos.canceladas++;
      else if (feito === "avisada") feitos.avisos++;
    } catch (erro) {
      await falhou({ origem: "motoboy_ajuste", prestacaoId: a.prestacao_id, ajusteId: a.ajuste_id, contaId: a.conta_id }, erro);
    }
  // A diferença que chega depois do aviso das 3 falhas (L2): um aviso novo, com o devido atualizado, por diferença.
  await erros.tentar("diferenças depois das 3 falhas", async () => {
    const depois = (
      await sql<{ id: number; prestacao_id: number }>`
        SELECT a.id, a.prestacao_id FROM entrega_prestacao_ajuste a
        JOIN fin_automatico_aviso f ON f.origem = 'motoboy_conta' AND f.alvo = a.prestacao_id AND f.tipo = 'falha'
        WHERE a.em > f.em AND ${semContaAberta(sql`a.prestacao_id`)}
          AND NOT EXISTS (SELECT 1 FROM fin_automatico_aviso d WHERE d.origem = 'motoboy_ajuste' AND d.alvo = a.id AND d.tipo = 'diferenca')
        ORDER BY a.id LIMIT ${PRESTACOES_POR_VOLTA}`.execute(db)
    ).rows;
    for (const x of depois)
      await db.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_motoboy:${x.prestacao_id}`}))`.execute(trx);
        if ((await sql`SELECT 1 FROM fin_automatico_aviso WHERE origem = 'motoboy_ajuste' AND alvo = ${x.id} AND tipo = 'diferenca'`.execute(trx)).rows.length) return;
        const p = (await lerPrestacao(trx, x.prestacao_id))!;
        const avisoId = await avisar(
          trx,
          p.unidade_id,
          "diferenca",
          `A prestação ${daPrestacao(p)}, que não virou conta a pagar, recebeu uma diferença: o devido agora é ${reais(Number(lerDevido(p.devido).devido))}. Se já lançou à mão, acerte o valor dessa conta; se ainda não lançou, lance uma vez com este valor.`,
          { prestacaoId: x.prestacao_id, ajusteId: x.id },
        );
        await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('motoboy_ajuste', ${x.id}, 'diferenca', ${avisoId}::bigint)`.execute(trx);
        feitos.avisos++;
      });
  });
  await erros.tentar("prestações demorando", async () => {
    feitos.atrasadas = await avisarPrestacoesDemorando(db, agora);
  });
  erros.conferir();
  return feitos;
}
