/**
 * A compra recebida vira conta a pagar (E30 PR 6; critério 1 do RC-15; H11 e H12; decisão 0079, adendo do PR 6). O worker
 * chama de 5 em 5 minutos (e ao subir):
 * - **A conta da compra:** a entrada de mercadoria (E09) com fornecedor, dada desde que o financeiro começou
 *   (`fin_compra_inicio`) e não desfeita, com algum custo informado, gera UMA conta a pagar (origem "compra"): a entrada é a
 *   chave (UNIQUE na ligação, a chave da versão e uma trava por entrada: dois workers ao mesmo tempo dão uma conta só). A conta
 *   nasce "a aprovar", com uma parcela:
 *   - o valor é o dinheiro informado (`estoque_entrada_item_informado`, ou o da correção de custo mais nova do item); com linhas
 *     sem custo, a conta nasce com a soma do que foi informado e o financeiro é avisado ("valor incompleto"; D41);
 *   - o vencimento é o que quem deu a entrada informou ou, sem ele, 30 dias depois da entrada (D37);
 *   - a competência é o mês da nota (se for de 2020 em diante e até 10 anos à frente) ou o da entrada;
 *   - a categoria é "Comida e ingredientes" (D38); o fornecedor, se ainda ativo; "quem lançou" é quem deu a entrada (H12).
 * - **Os acertos (um por movimento, `fin_conta_pagar_compra_acerto`):**
 *   - entrada desfeita: a conta sem pagamento em vigor é cancelada (o motivo diz que a entrada foi desfeita; quem desfez é o
 *     autor); a conta com pagamento gera aviso ao financeiro (o acerto com o fornecedor é feito à mão; H11);
 *   - custo corrigido: com outro valor, a conta que está como nasceu (só versões da compra, uma parcela, sem pagamento) ganha a
 *     versão nova (volta a "a aprovar"; o autor da correção é o da versão e não a aprova, D14); a que alguém mudou à mão ou que
 *     já tem pagamento gera aviso ao financeiro (D39).
 * - **A entrada que não vira conta** (revisão do PR 768, B1): cada falha fica registrada (`fin_compra_tentativa`) e a entrada vai
 *   para o fim da fila; depois de 3, sai da fila e o financeiro é avisado uma vez (lança a conta à mão). Uma falha nunca segura
 *   as outras. Os textos que vêm do estoque (o motivo de desfazer, o nome do fornecedor) têm as quebras de linha e as tabulações
 *   trocadas por espaço e são cortados por caractere inteiro (L6).
 * Tudo com a auditoria da conta lançada à mão (alvo `fin_conta_pagar`; L5).
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { ItensComErro } from "./itens-com-erro";

/** Quantas entradas (e acertos) por volta: o resto fica para a volta seguinte. */
export const COMPRAS_POR_VOLTA = 200;
/** Depois de quantas falhas a entrada sai da fila (e o financeiro é avisado). */
export const TENTATIVAS_DA_COMPRA = 3;
/** Sem "Vence em", a conta vence tantos dias depois da entrada (D37, decisão do coordenador; a confirmar com o responsável). */
export const DIAS_PARA_VENCER_SEM_DATA = 30;
export const TIPO_DO_AVISO_DA_COMPRA = {
  desfeita: "fin.conta_pagar.compra_desfeita",
  corrigida: "fin.conta_pagar.compra_corrigida",
  incompleta: "fin.conta_pagar.compra_incompleta",
  falhou: "fin.conta_pagar.compra_falhou",
} as const;
/**
 * Quem recebe os avisos da compra (D45): os sócios, o administrador, o financeiro e o programador, os mesmos do aviso de
 * vencimento (D33, revisão do PR 765).
 */
export const CARGOS_DO_AVISO_DA_COMPRA = ["dono", "gerente_geral", "administrador", "financeiro", "programador"] as const;
/** A categoria da conta da compra (D38): o financeiro muda na conta, se for outra. */
export const CATEGORIA_DA_COMPRA = "custo.comida";
const ALVO = "fin_conta_pagar";

const chaveDaCompra = (movimentoId: string) => `compra-entrada-${movimentoId.padStart(14, "0")}`;
const chaveDoCusto = (movimentoId: string) => `compra-custo-${movimentoId.padStart(14, "0")}`;

/** Texto que vem do estoque, pronto para a conta: sem quebra de linha nem tabulação, cortado por caractere inteiro (L6). */
export function textoDaConta(texto: string, maximo: number): string {
  // eslint-disable-next-line no-control-regex
  const limpo = texto.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(limpo).slice(0, maximo).join("").trim();
}

/**
 * O valor da compra agora e quantas linhas sem custo ainda faltam: por item da entrada, o valor da correção de custo mais nova
 * (o valor certo daquela linha do item) ou, sem correção, o informado na entrada (só as linhas com custo).
 */
const compraSql = (entrada: unknown) => sql<string>`(
  SELECT json_build_object(
    'valor', coalesce(sum(coalesce(cor.valor, ii.valor_centavos)), 0)::text,
    'linhas', coalesce(sum(ii.linhas), 0),
    'sem_custo', coalesce(sum(CASE WHEN cor.valor IS NULL THEN ii.linhas_sem_custo ELSE 0 END), 0))::text
  FROM estoque_entrada_item_informado ii
  LEFT JOIN LATERAL (
    SELECT ci.valor_informado AS valor FROM estoque_movimento_item ci JOIN estoque_movimento cm ON cm.id = ci.movimento_id
    WHERE cm.tipo = 'custo' AND cm.corrige_custo_de = ii.movimento_id AND ci.item_id = ii.item_id ORDER BY ci.movimento_id DESC LIMIT 1) cor ON true
  WHERE ii.movimento_id = ${entrada}::bigint)`;
type Compra = { valor: string; linhas: number; sem_custo: number };
const lerCompra = (texto: string): Compra => JSON.parse(texto) as Compra;

export async function valorDaCompra(db: Banco, movimentoId: string): Promise<number> {
  return Number(lerCompra((await sql<{ c: string }>`SELECT ${compraSql(movimentoId)} AS c`.execute(db)).rows[0]!.c).valor);
}

type Entrada = { id: string; autor_id: number; fornecedor_id: number | null; fornecedor: string | null; nota_numero: string | null; competencia: string; vencimento: string; compra: string; unidade_id: number };

const avisar = (trx: Banco, unidadeId: number, tipo: keyof typeof TIPO_DO_AVISO_DA_COMPRA, texto: string, dados: Record<string, unknown>) =>
  criarAlerta(trx, { unidadeId, paraCargos: CARGOS_DO_AVISO_DA_COMPRA, tipo: TIPO_DO_AVISO_DA_COMPRA[tipo], prioridade: "urgente", texto, dados });

/** A conta de uma entrada (dentro da trava da entrada). Devolve se criou. */
async function criarContaDaCompra(trx: Banco, movimentoId: string): Promise<boolean> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${movimentoId}`}))`.execute(trx);
  const e = (
    await sql<Entrada>`
      SELECT m.id::text AS id, m.autor_id, CASE WHEN f.ativo THEN f.id END AS fornecedor_id, f.nome AS fornecedor, m.nota_numero, u.id AS unidade_id,
        to_char(CASE
          WHEN m.nota_data >= date '2020-01-01' AND m.nota_data <= ((m.criado_em AT TIME ZONE u.fuso_horario)::date + interval '10 years')
          THEN date_trunc('month', m.nota_data) ELSE date_trunc('month', (m.criado_em AT TIME ZONE u.fuso_horario)::date) END, 'YYYY-MM-DD') AS competencia,
        to_char(coalesce(v.vence_em, (m.criado_em AT TIME ZONE u.fuso_horario)::date + ${DIAS_PARA_VENCER_SEM_DATA}::int), 'YYYY-MM-DD') AS vencimento,
        ${compraSql(movimentoId)} AS compra
      FROM estoque_movimento m
      JOIN fornecedor f ON f.id = m.fornecedor_id
      CROSS JOIN LATERAL (SELECT id, fuso_horario FROM unidade ORDER BY id LIMIT 1) u
      LEFT JOIN estoque_entrada_vencimento v ON v.movimento_id = m.id
      WHERE m.id = ${movimentoId}::bigint AND m.tipo = 'entrada'
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)`.execute(trx)
  ).rows[0];
  if (!e) return false;
  const compra = lerCompra(e.compra);
  const valor = Number(compra.valor);
  // Já tem conta (outro worker chegou antes), foi desfeita, ou nenhum custo informado: nada a fazer agora.
  if (valor < 1) return false;
  const categoria = (
    await sql<{ id: number }>`
      SELECT c.id FROM fin_categoria c WHERE c.tipo = 'custo' AND c.ativa AND c.pai_id IS NOT NULL
      ORDER BY (c.chave = ${CATEGORIA_DA_COMPRA}) DESC, c.ordem, c.id LIMIT 1`.execute(trx)
  ).rows[0];
  if (!categoria) throw new Error("Nenhuma categoria de custo ativa para a conta da compra.");
  const descricao = textoDaConta(`Compra de ${e.fornecedor ?? "fornecedor"}${e.nota_numero ? `, nota ${e.nota_numero}` : ""}`, 200);
  const contaId = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (${e.unidade_id}, 'compra', ${e.autor_id}) RETURNING id`.execute(trx)).rows[0]!.id;
  const versaoId = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${contaId}, 1, ${e.fornecedor_id}, ${categoria.id}, ${descricao}, ${e.competencia}::date, ${valor}, 1, NULL, ${chaveDaCompra(movimentoId)}, ${e.autor_id})
      RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versaoId}::bigint, 1, ${e.vencimento}::date, ${valor}, NULL)`.execute(trx);
  await sql`INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id) VALUES (${contaId}, ${movimentoId}::bigint)`.execute(trx);
  // A auditoria da conta lançada à mão (L5): quem "lançou" é quem deu a entrada; a origem diz que foi a compra recebida.
  await auditar(trx, {
    usuarioId: e.autor_id,
    acao: "custos.ver",
    resultado: "permitido",
    alvoTipo: ALVO,
    alvoId: contaId,
    detalhes: {
      operacao: "lancar_conta_a_pagar",
      origem: "compra",
      entradaId: movimentoId,
      versao: 1,
      fornecedorId: e.fornecedor_id,
      categoriaId: categoria.id,
      descricao,
      competencia: e.competencia.slice(0, 7),
      valorCentavos: valor,
      parcelas: [{ vencimento: e.vencimento, valorCentavos: valor, boleto: false }],
    },
  });
  // Valor só de parte das linhas (L1): a conta nasce com o informado e o financeiro confere o resto.
  if (compra.sem_custo > 0)
    await avisar(
      trx,
      e.unidade_id,
      "incompleta",
      `A compra "${descricao}" virou conta a pagar com o valor incompleto: ${compra.sem_custo} de ${compra.linhas} linhas sem custo. A conta está com ${reais(valor)}: confira a nota e corrija o custo da entrada (ou mude a conta).`,
      { contaId, entradaId: movimentoId, linhasSemCusto: compra.sem_custo, linhas: compra.linhas, valorCentavos: valor },
    );
  return true;
}

type Acerto = { conta_id: number; entrada: string; movimento: string; tipo: "estorno" | "custo"; autor_id: number; motivo: string | null };

/** Um acerto (dentro da trava da conta). Devolve o que foi feito. */
async function acertarConta(trx: Banco, a: Acerto): Promise<"cancelada" | "versao" | "avisada" | "nada" | null> {
  await sql`SELECT id FROM fin_conta_pagar WHERE id = ${a.conta_id} FOR UPDATE`.execute(trx);
  if ((await sql`SELECT 1 FROM fin_conta_pagar_compra_acerto WHERE movimento_id = ${a.movimento}::bigint`.execute(trx)).rows.length) return null;
  const c = (
    await sql<{ cancelada: boolean; pago: boolean; versao: number; valor: string; so_da_compra: boolean; parcelas: number; vencimento: string; descricao: string;
      fornecedor_id: number | null; categoria_id: number; competencia: string; unidade_id: number }>`
      SELECT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id) AS cancelada,
        EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.conta_id = c.id AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)) AS pago,
        v.versao, v.valor_centavos::text AS valor, v.parcelas, v.descricao, v.fornecedor_id, v.categoria_id,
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
  if (c.cancelada) return marcar("nada");
  if (a.tipo === "estorno") {
    if (c.pago)
      return marcar(
        "avisada",
        await avisar(
          trx,
          c.unidade_id,
          "desfeita",
          `A entrada de mercadoria da conta "${c.descricao}" foi desfeita, mas a conta já tem pagamento registrado. Acerte com o fornecedor e, se for o caso, estorne o pagamento e cancele a conta.`,
          { contaId: a.conta_id, entradaId: a.entrada },
        ),
      );
    const motivo = textoDaConta(`Entrada de mercadoria desfeita${a.motivo ? `: ${a.motivo}` : "."}`, 300);
    await sql`INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES (${a.conta_id}, ${motivo}, ${a.autor_id})`.execute(trx);
    await auditar(trx, {
      usuarioId: a.autor_id,
      acao: "estoque.desfazer",
      resultado: "permitido",
      alvoTipo: ALVO,
      alvoId: a.conta_id,
      detalhes: { operacao: "cancelar_conta_a_pagar", origem: "compra", entradaId: a.entrada, movimentoId: a.movimento, versao: c.versao, motivo, valorCentavos: Number(c.valor) },
    });
    return marcar("cancelada");
  }
  const novo = Number(lerCompra((await sql<{ c: string }>`SELECT ${compraSql(a.entrada)} AS c`.execute(trx)).rows[0]!.c).valor);
  if (novo === Number(c.valor)) return marcar("nada");
  if (c.pago || !c.so_da_compra || c.parcelas !== 1 || novo < 1)
    return marcar(
      "avisada",
      await avisar(
        trx,
        c.unidade_id,
        "corrigida",
        `O custo da entrada de mercadoria da conta "${c.descricao}" foi corrigido: a compra agora é ${reais(novo)} e a conta está com ${reais(Number(c.valor))}. Confira a conta${c.pago ? " (ela já tem pagamento)" : ""}.`,
        { contaId: a.conta_id, entradaId: a.entrada, valorDaCompraCentavos: novo, valorDaContaCentavos: Number(c.valor) },
      ),
    );
  const motivo = `Custo da entrada de mercadoria corrigido: de ${reais(Number(c.valor))} para ${reais(novo)}.`;
  const versaoId = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${a.conta_id}, ${c.versao + 1}, ${c.fornecedor_id}, ${c.categoria_id}, ${c.descricao}, ${c.competencia}::date, ${novo}, 1, ${motivo}, ${chaveDoCusto(a.movimento)}, ${a.autor_id})
      RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versaoId}::bigint, 1, ${c.vencimento}::date, ${novo}, NULL)`.execute(trx);
  await auditar(trx, {
    usuarioId: a.autor_id,
    acao: "custos.ver",
    resultado: "permitido",
    alvoTipo: ALVO,
    alvoId: a.conta_id,
    detalhes: {
      operacao: "mudar_conta_a_pagar",
      origem: "compra",
      entradaId: a.entrada,
      movimentoId: a.movimento,
      versao: c.versao + 1,
      motivo,
      antes: { valorCentavos: Number(c.valor) },
      depois: { valorCentavos: novo, parcelas: [{ vencimento: c.vencimento, valorCentavos: novo, boleto: false }] },
    },
  });
  return marcar("versao");
}

/** A falha de uma entrada (fora da transação que falhou): registra; na 3ª, avisa o financeiro uma vez e a entrada sai da fila. */
async function registrarFalha(db: Banco, movimentoId: string, erro: unknown): Promise<void> {
  const texto = textoDaConta(erro instanceof Error ? erro.message : String(erro), 400) || "Erro sem mensagem.";
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${movimentoId}`}))`.execute(trx);
    await sql`INSERT INTO fin_compra_tentativa (movimento_id, erro) VALUES (${movimentoId}::bigint, ${texto})`.execute(trx);
    const n = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_compra_tentativa WHERE movimento_id = ${movimentoId}::bigint`.execute(trx)).rows[0]!.n;
    if (n < TENTATIVAS_DA_COMPRA) return;
    if ((await sql`SELECT 1 FROM fin_compra_falha_aviso WHERE movimento_id = ${movimentoId}::bigint`.execute(trx)).rows.length) return;
    const e = (
      await sql<{ unidade_id: number; fornecedor: string | null; nota_numero: string | null }>`
        SELECT (SELECT id FROM unidade ORDER BY id LIMIT 1) AS unidade_id, f.nome AS fornecedor, m.nota_numero
        FROM estoque_movimento m LEFT JOIN fornecedor f ON f.id = m.fornecedor_id WHERE m.id = ${movimentoId}::bigint`.execute(trx)
    ).rows[0]!;
    const qual = textoDaConta(`${e.fornecedor ?? "fornecedor"}${e.nota_numero ? `, nota ${e.nota_numero}` : ""}`, 120);
    const avisoId = await avisar(
      trx,
      e.unidade_id,
      "falhou",
      `A compra de ${qual} (entrada de mercadoria nº ${movimentoId}) não virou conta a pagar: ${texto} Lance a conta à mão em Contas a pagar.`,
      { entradaId: movimentoId, erro: texto },
    );
    await sql`INSERT INTO fin_compra_falha_aviso (movimento_id, aviso_id) VALUES (${movimentoId}::bigint, ${avisoId}::bigint)`.execute(trx);
  });
}

export async function lancarComprasRecebidas(db: Banco): Promise<{ criadas: number; canceladas: number; versoes: number; avisos: number; falhas: number }> {
  const feitos = { criadas: 0, canceladas: 0, versoes: 0, avisos: 0, falhas: 0 };
  const erros = new ItensComErro();
  // A fila: as entradas sem falha primeiro, depois as que falharam menos (a que falhou vai para o fim); 3 falhas, fora (B1).
  const novas = (
    await sql<{ id: string }>`
      SELECT m.id::text AS id FROM estoque_movimento m CROSS JOIN fin_compra_inicio i
      CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM fin_compra_tentativa t WHERE t.movimento_id = m.id) falhas
      WHERE m.tipo = 'entrada' AND m.fornecedor_id IS NOT NULL AND m.criado_em >= i.desde AND falhas.n < ${TENTATIVAS_DA_COMPRA}
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
        AND EXISTS (SELECT 1 FROM estoque_entrada_item_informado ii WHERE ii.movimento_id = m.id)
      ORDER BY falhas.n, m.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  for (const n of novas)
    try {
      if (await db.transaction().execute((trx) => criarContaDaCompra(trx, n.id))) feitos.criadas++;
    } catch (erro) {
      feitos.falhas++;
      await erros.tentar(`falha da entrada ${n.id}`, () => registrarFalha(db, n.id, erro));
    }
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
