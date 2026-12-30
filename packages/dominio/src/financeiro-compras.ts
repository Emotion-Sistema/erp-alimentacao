/**
 * A compra recebida vira conta a pagar (E30 PR 6; critério 1 do RC-15; H11 e H12; decisão 0079, adendo do PR 6). O worker
 * chama de 5 em 5 minutos (e ao subir):
 * - **A conta da compra:** a entrada de mercadoria (E09) com fornecedor, dada desde que o financeiro começou
 *   (`fin_compra_inicio`) e não desfeita, com algum custo informado, gera UMA conta a pagar (origem "compra"): a entrada é a
 *   chave (UNIQUE na ligação, a chave da versão e uma trava por entrada: dois workers ao mesmo tempo dão uma conta só). A conta
 *   nasce "a aprovar", com uma parcela: o valor é o que foi pago pelos itens (o informado, ou o da correção de custo mais nova;
 *   o custo estimado não é dinheiro que saiu e não entra); o vencimento é o que quem deu a entrada informou ou, sem ele, o dia
 *   da entrada (para o financeiro completar, D37); a competência é o mês da nota (ou da entrada); a categoria é "Comida e
 *   ingredientes" (D38); o fornecedor, se ainda ativo. Quem "lançou" é quem deu a entrada (o gerente não vê o financeiro: H12).
 * - **Os acertos (um por movimento, `fin_conta_pagar_compra_acerto`):**
 *   - entrada desfeita: a conta sem pagamento em vigor é cancelada (o motivo diz que a entrada foi desfeita; quem desfez é o
 *     autor); a conta com pagamento gera aviso ao financeiro (o acerto com o fornecedor é feito à mão; H11);
 *   - custo corrigido: com outro valor, a conta que está como nasceu (só versões da compra, uma parcela, sem pagamento) ganha a
 *     versão nova (volta a "a aprovar"); a que alguém mudou à mão ou que já tem pagamento gera aviso ao financeiro (D39).
 * O erro de uma entrada não segura as outras: sobe no fim (o registro mostra a primeira).
 */
import { sql, type Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { ItensComErro } from "./itens-com-erro";

/** Quantas entradas (e acertos) por volta: o resto fica para a volta seguinte. */
export const COMPRAS_POR_VOLTA = 200;
export const TIPO_DO_AVISO_DA_COMPRA = { desfeita: "fin.conta_pagar.compra_desfeita", corrigida: "fin.conta_pagar.compra_corrigida" } as const;
/**
 * Quem recebe o aviso da compra desfeita ou corrigida (D45): os sócios, o administrador, o financeiro e o programador, os
 * mesmos do aviso de vencimento (D33, revisão do PR 765).
 */
export const CARGOS_DO_AVISO_DA_COMPRA = ["dono", "gerente_geral", "administrador", "financeiro", "programador"] as const;
/** A categoria da conta da compra (D38): o financeiro muda na conta, se for outra. */
export const CATEGORIA_DA_COMPRA = "custo.comida";

const chaveDaCompra = (movimentoId: string) => `compra-entrada-${movimentoId.padStart(14, "0")}`;
const chaveDoCusto = (movimentoId: string) => `compra-custo-${movimentoId.padStart(14, "0")}`;

/**
 * O valor da compra agora: por item da entrada, o valor da correção de custo mais nova (o valor certo daquela linha) ou,
 * sem correção, o valor informado na entrada (o custo estimado não conta: não é dinheiro que saiu).
 */
const valorDaCompraSql = (entrada: unknown) => sql<string>`(
  SELECT coalesce(sum(coalesce(
    (SELECT ci.valor_informado FROM estoque_movimento_item ci JOIN estoque_movimento cm ON cm.id = ci.movimento_id
     WHERE cm.tipo = 'custo' AND cm.corrige_custo_de = mi.movimento_id AND ci.item_id = mi.item_id ORDER BY ci.movimento_id DESC LIMIT 1),
    CASE WHEN mi.custo_estimado THEN 0 ELSE mi.valor_centavos END)), 0)::text
  FROM estoque_movimento_item mi WHERE mi.movimento_id = ${entrada}::bigint)`;

export async function valorDaCompra(db: Banco, movimentoId: string): Promise<number> {
  return Number((await sql<{ v: string }>`SELECT ${valorDaCompraSql(movimentoId)} AS v`.execute(db)).rows[0]!.v);
}

type Entrada = { id: string; autor_id: number; fornecedor_id: number | null; fornecedor: string | null; nota_numero: string | null; competencia: string; vencimento: string; valor: string };

/** A conta de uma entrada (dentro da trava da entrada). Devolve se criou. */
async function criarContaDaCompra(trx: Banco, movimentoId: string): Promise<boolean> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${movimentoId}`}))`.execute(trx);
  const e = (
    await sql<Entrada>`
      SELECT m.id::text AS id, m.autor_id, CASE WHEN f.ativo THEN f.id END AS fornecedor_id, f.nome AS fornecedor, m.nota_numero,
        to_char(date_trunc('month', coalesce(m.nota_data, (m.criado_em AT TIME ZONE u.fuso_horario)::date)), 'YYYY-MM-DD') AS competencia,
        to_char(coalesce(v.vence_em, (m.criado_em AT TIME ZONE u.fuso_horario)::date), 'YYYY-MM-DD') AS vencimento,
        ${valorDaCompraSql(movimentoId)} AS valor
      FROM estoque_movimento m
      JOIN fornecedor f ON f.id = m.fornecedor_id
      CROSS JOIN LATERAL (SELECT id, fuso_horario FROM unidade ORDER BY id LIMIT 1) u
      LEFT JOIN estoque_entrada_vencimento v ON v.movimento_id = m.id
      WHERE m.id = ${movimentoId}::bigint AND m.tipo = 'entrada'
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)`.execute(trx)
  ).rows[0];
  // Já tem conta (outro worker chegou antes), foi desfeita, ou nenhum custo informado: nada a fazer agora.
  if (!e || Number(e.valor) < 1) return false;
  const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(trx)).rows[0]!.id;
  const categoria = (
    await sql<{ id: number }>`
      SELECT c.id FROM fin_categoria c WHERE c.tipo = 'custo' AND c.ativa AND c.pai_id IS NOT NULL
      ORDER BY (c.chave = ${CATEGORIA_DA_COMPRA}) DESC, c.ordem, c.id LIMIT 1`.execute(trx)
  ).rows[0];
  if (!categoria) throw new Error("Nenhuma categoria de custo ativa para a conta da compra.");
  const descricao = `Compra de ${e.fornecedor ?? "fornecedor"}${e.nota_numero ? `, nota ${e.nota_numero}` : ""}`.slice(0, 200);
  const contaId = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (${unidade}, 'compra', ${e.autor_id}) RETURNING id`.execute(trx)).rows[0]!.id;
  const versaoId = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${contaId}, 1, ${e.fornecedor_id}, ${categoria.id}, ${descricao}, ${e.competencia}::date, ${Number(e.valor)}, 1, NULL, ${chaveDaCompra(movimentoId)}, ${e.autor_id})
      RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versaoId}::bigint, 1, ${e.vencimento}::date, ${Number(e.valor)}, NULL)`.execute(trx);
  await sql`INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id) VALUES (${contaId}, ${movimentoId}::bigint)`.execute(trx);
  return true;
}

type Acerto = { conta_id: number; entrada: string; movimento: string; tipo: "estorno" | "custo"; autor_id: number; motivo: string | null };

/** Um acerto (dentro da trava da conta). Devolve o que foi feito. */
async function acertarConta(trx: Banco, a: Acerto): Promise<"cancelada" | "versao" | "avisada" | "nada" | null> {
  await sql`SELECT id FROM fin_conta_pagar WHERE id = ${a.conta_id} FOR UPDATE`.execute(trx);
  if ((await sql`SELECT 1 FROM fin_conta_pagar_compra_acerto WHERE movimento_id = ${a.movimento}::bigint`.execute(trx)).rows.length) return null;
  const c = (
    await sql<{ cancelada: boolean; pago: boolean; versao: number; versao_id: string; valor: string; so_da_compra: boolean; parcelas: number; vencimento: string; descricao: string;
      fornecedor_id: number | null; categoria_id: number; competencia: string; unidade_id: number }>`
      SELECT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id) AS cancelada,
        EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.conta_id = c.id AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)) AS pago,
        v.versao, v.id::text AS versao_id, v.valor_centavos::text AS valor, v.parcelas, v.descricao, v.fornecedor_id, v.categoria_id,
        to_char(v.competencia, 'YYYY-MM-DD') AS competencia, c.unidade_id,
        NOT EXISTS (SELECT 1 FROM fin_conta_pagar_versao o WHERE o.conta_id = c.id AND o.chave NOT LIKE 'compra-%') AS so_da_compra,
        (SELECT to_char(p.vencimento, 'YYYY-MM-DD') FROM fin_conta_pagar_parcela p WHERE p.versao_id = v.id ORDER BY p.numero LIMIT 1) AS vencimento
      FROM fin_conta_pagar c
      JOIN LATERAL (SELECT * FROM fin_conta_pagar_versao v WHERE v.conta_id = c.id ORDER BY v.versao DESC LIMIT 1) v ON true
      WHERE c.id = ${a.conta_id}`.execute(trx)
  ).rows[0]!;
  const marcar = async (acao: "cancelada" | "versao" | "avisada" | "nada", avisoId: string | null = null) => {
    await sql`INSERT INTO fin_conta_pagar_compra_acerto (conta_id, movimento_id, acao, aviso_id) VALUES (${a.conta_id}, ${a.movimento}::bigint, ${acao}, ${avisoId}::bigint)`.execute(trx);
    return acao;
  };
  const avisar = async (tipo: keyof typeof TIPO_DO_AVISO_DA_COMPRA, texto: string, dados: Record<string, unknown>) =>
    marcar(
      "avisada",
      await criarAlerta(trx, { unidadeId: c.unidade_id, paraCargos: CARGOS_DO_AVISO_DA_COMPRA, tipo: TIPO_DO_AVISO_DA_COMPRA[tipo], prioridade: "urgente", texto, dados: { contaId: a.conta_id, ...dados } }),
    );
  if (c.cancelada) return marcar("nada");
  if (a.tipo === "estorno") {
    if (c.pago)
      return avisar(
        "desfeita",
        `A entrada de mercadoria da conta "${c.descricao}" foi desfeita, mas a conta já tem pagamento registrado. Acerte com o fornecedor e, se for o caso, estorne o pagamento e cancele a conta.`,
        { entradaId: a.entrada },
      );
    const motivo = `Entrada de mercadoria desfeita${a.motivo ? `: ${a.motivo}` : "."}`.slice(0, 300);
    await sql`INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES (${a.conta_id}, ${motivo}, ${a.autor_id})`.execute(trx);
    return marcar("cancelada");
  }
  const novo = Number((await sql<{ v: string }>`SELECT ${valorDaCompraSql(a.entrada)} AS v`.execute(trx)).rows[0]!.v);
  if (novo === Number(c.valor)) return marcar("nada");
  if (c.pago || !c.so_da_compra || c.parcelas !== 1 || novo < 1)
    return avisar(
      "corrigida",
      `O custo da entrada de mercadoria da conta "${c.descricao}" foi corrigido: a compra agora é ${reais(novo)} e a conta está com ${reais(Number(c.valor))}. Confira a conta${c.pago ? " (ela já tem pagamento)" : ""}.`,
      { entradaId: a.entrada, valorDaCompraCentavos: novo, valorDaContaCentavos: Number(c.valor) },
    );
  const versaoId = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${a.conta_id}, ${c.versao + 1}, ${c.fornecedor_id}, ${c.categoria_id}, ${c.descricao}, ${c.competencia}::date, ${novo}, 1,
        ${`Custo da entrada de mercadoria corrigido: de ${reais(Number(c.valor))} para ${reais(novo)}.`}, ${chaveDoCusto(a.movimento)}, ${a.autor_id})
      RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versaoId}::bigint, 1, ${c.vencimento}::date, ${novo}, NULL)`.execute(trx);
  return marcar("versao");
}

export async function lancarComprasRecebidas(db: Banco): Promise<{ criadas: number; canceladas: number; versoes: number; avisos: number }> {
  const feitos = { criadas: 0, canceladas: 0, versoes: 0, avisos: 0 };
  const erros = new ItensComErro();
  const novas = (
    await sql<{ id: string }>`
      SELECT m.id::text AS id FROM estoque_movimento m CROSS JOIN fin_compra_inicio i
      WHERE m.tipo = 'entrada' AND m.fornecedor_id IS NOT NULL AND m.criado_em >= i.desde
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
        AND ${valorDaCompraSql(sql`m.id`)}::bigint > 0
      ORDER BY m.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  for (const n of novas)
    await erros.tentar(`entrada ${n.id}`, async () => {
      if (await db.transaction().execute((trx) => criarContaDaCompra(trx, n.id))) feitos.criadas++;
    });
  const acertos = (
    await sql<Acerto>`
      SELECT c.conta_id, c.movimento_id::text AS entrada, x.id::text AS movimento, x.tipo, x.autor_id, coalesce(x.observacao, x.motivo) AS motivo
      FROM fin_conta_pagar_compra c
      JOIN estoque_movimento x ON (x.tipo = 'estorno' AND x.estorno_de = c.movimento_id) OR (x.tipo = 'custo' AND x.corrige_custo_de = c.movimento_id)
      WHERE NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra_acerto a WHERE a.movimento_id = x.id)
      ORDER BY x.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  for (const a of acertos)
    await erros.tentar(`acerto ${a.movimento}`, async () => {
      const feito = await db.transaction().execute((trx) => acertarConta(trx, a));
      if (feito === "cancelada") feitos.canceladas++;
      else if (feito === "versao") feitos.versoes++;
      else if (feito === "avisada") feitos.avisos++;
    });
  erros.conferir();
  return feitos;
}
