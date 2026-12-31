/**
 * A compra recebida vira conta a pagar (E30 PR 6; critério 1 do RC-15; H11 e H12; decisão 0079, adendo do PR 6). O worker
 * chama de 5 em 5 minutos (e ao subir):
 * - **A conta da compra:** a entrada de mercadoria (E09) com fornecedor, dada desde que o financeiro começou
 *   (`fin_compra_inicio`) e não desfeita, com algum custo informado, gera UMA conta a pagar (origem "compra"): a entrada é a
 *   chave (UNIQUE na ligação, a chave da versão e uma trava por entrada: dois workers ao mesmo tempo dão uma conta só). A conta
 *   nasce "a aprovar", com uma parcela:
 *   - o valor é o dinheiro informado (`estoque_entrada_item_informado`, ou o da correção de custo mais nova do item); com linhas
 *     sem custo, a conta nasce com a soma do que foi informado e o financeiro é avisado ("valor incompleto"; D41);
 *   - o vencimento é o que quem deu a entrada informou ("Vence em", vale acima de tudo) ou, sem ele, o prazo de pagamento
 *     combinado com o fornecedor (o campo do cadastro dele, migração 0231) depois da entrada; o fornecedor sem prazo cadastrado
 *     continua com 30 dias, e a conta nasce com um aviso ao financeiro para conferir o vencimento (D37, atualizada pela
 *     resposta do responsável de 31/12/2026: "É possível isso ser manual? Daí combina direto com cada fornecedor.");
 *   - a competência é o mês da nota (se for de 2020 em diante e até 10 anos à frente) ou o da entrada;
 *   - a categoria é "Comida e ingredientes" (D38); o fornecedor, se ainda ativo; "quem lançou" é quem deu a entrada (H12).
 * - **Os acertos (um por movimento, `fin_conta_pagar_compra_acerto`):**
 *   - entrada desfeita: a conta sem pagamento em vigor é cancelada (o motivo diz que a entrada foi desfeita; quem desfez é o
 *     autor); a conta com pagamento gera aviso ao financeiro (o acerto com o fornecedor é feito à mão; H11);
 *   - custo corrigido: com outro valor, a conta que está como nasceu (só versões da compra, uma parcela, sem pagamento) ganha a
 *     versão nova (volta a "a aprovar"; o autor da correção é o da versão e não a aprova, D14); a que alguém mudou à mão ou que
 *     já tem pagamento gera aviso ao financeiro (D39).
 * - **A fila** (2ª rodada da revisão do PR 768, B1): só a entrada com algum dinheiro informado (na entrada ou numa correção de
 *   custo) entra; a compra só com custo estimado não ocupa lugar (a que receber custo depois entra).
 * - **A compra sem valor** (D41, atualizada pela resposta do responsável de 31/12/2026: "Pode gerar aviso."): a entrada com
 *   fornecedor e sem nenhum custo informado continua sem virar conta, e gera UM aviso por entrada ao financeiro e ao gerente,
 *   que consegue informar o custo (marca `fin_compra_sem_valor_aviso`, migração 0231; revisão do PR 789, L1 e L5), que sai
 *   sozinho quando o custo é informado e a conta nasce. O texto pede o custo na entrada e diz para NÃO lançar à mão (a conta
 *   entraria em dobro quando o custo chegasse). O custo informado como R$ 0,00 (bonificação, brinde) não avisa nem vira conta
 *   (L4).
 * - **A entrada (ou o acerto) que falha** (revisão do PR 768, B1; 2ª rodada, L1 a L4): cada falha fica registrada
 *   (`fin_compra_tentativa`, com o erro técnico) e vai para o fim da fila; a 2ª tentativa só 30 minutos depois da 1ª falha e a
 *   3ª só 2 horas depois da 2ª; no máximo uma falha contada por volta. Depois de 3, sai da fila e o financeiro é avisado uma vez
 *   (lança ou acerta à mão; o aviso não traz o erro técnico). O erro passageiro (deadlock, serialização, trava ocupada ou
 *   lock_timeout, conexão) não conta: a próxima volta tenta de novo. Antes de contar, confere se a conta já existe, se a entrada
 *   foi desfeita ou se o acerto já entrou (outro worker): aí não conta nem avisa. Uma falha nunca segura as outras. Os textos que
 *   vêm do estoque (o motivo de desfazer, o nome do fornecedor) têm as quebras de linha e as tabulações trocadas por espaço e
 *   são cortados por caractere inteiro (L6).
 * Tudo com a auditoria da conta lançada à mão (alvo `fin_conta_pagar`; L5).
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { ItensComErro } from "./itens-com-erro";
import { exigir, type Ator } from "./sessao";

/** Quantas entradas (e acertos) por volta: o resto fica para a volta seguinte. */
export const COMPRAS_POR_VOLTA = 200;
/** Depois de quantas falhas a entrada (ou o acerto) sai da fila (e o financeiro é avisado). */
export const TENTATIVAS_DA_COMPRA = 3;
/**
 * A compra com valor que passa deste tempo (desde que passou a ter valor) sem virar conta avisa o financeiro, seja qual for o
 * erro (mesmo o passageiro que não para), uma vez por entrada; ela continua na fila (revisão do PR 771, B1).
 */
export const HORAS_PARA_AVISAR_A_COMPRA = 24;
/** Quanto esperar antes de tentar de novo, depois da 1ª e da 2ª falha (2ª rodada da revisão do PR 768, L1). */
export const ESPERA_DEPOIS_DA_FALHA_MINUTOS = [30, 120] as const;
/**
 * Sem "Vence em" e sem prazo de pagamento cadastrado no fornecedor, a conta vence tantos dias depois da entrada, e o financeiro é
 * avisado para conferir (D37, atualizada em 31/12/2026).
 */
export const DIAS_PARA_VENCER_SEM_DATA = 30;
export const TIPO_DO_AVISO_DA_COMPRA = {
  desfeita: "fin.conta_pagar.compra_desfeita",
  corrigida: "fin.conta_pagar.compra_corrigida",
  incompleta: "fin.conta_pagar.compra_incompleta",
  falhou: "fin.conta_pagar.compra_falhou",
  demorando: "fin.conta_pagar.compra_demorando",
  sem_prazo: "fin.conta_pagar.compra_sem_prazo",
  sem_valor: "fin.conta_pagar.compra_sem_valor",
  pago_nao_registrado: "fin.conta_pagar.compra_pago_nao_registrado",
  aporte_na_entrada: "fin.socio.aporte_na_entrada",
  pago_desfeita: "fin.conta_pagar.compra_pago_desfeita",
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
 * O aviso das rotinas automáticas (motoboy e compra) quando a conta paga pelo sócio (aporte em vigor) recebe um acerto
 * (revisão do PR 775): nunca "lance outra"; quem estorna o aporte é um sócio (a tela é do PR 9b). Quando a conta deixou de
 * ser devida (o devido zerado, a compra desfeita), depois do estorno a conta se cancela; senão, se acerta.
 */
export function textoDoPagoPeloSocio(socio: string, cancelar: boolean): string {
  return `Esta conta foi paga pelo sócio ${textoDaConta(socio, 80)}. Peça a um sócio para estornar o aporte e depois ${cancelar ? "cancele" : "acerte"} esta mesma conta. Não lance outra.`;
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

/**
 * O erro passageiro (2ª rodada da revisão do PR 768, L1): deadlock (40P01), serialização (40001), trava ocupada ou
 * lock_timeout (55P03), o banco parando (57P01 a 57P03) e a conexão (classe 08, ou a conexão caída do lado do Node). Não conta
 * como tentativa: a próxima volta tenta de novo.
 */
export function falhaPassageira(erro: unknown): boolean {
  const e = (erro ?? {}) as { code?: unknown; message?: unknown };
  const codigo = typeof e.code === "string" ? e.code : "";
  if (["40P01", "40001", "55P03", "57P01", "57P02", "57P03"].includes(codigo) || /^08[0-9A-Z]{3}$/.test(codigo)) return true;
  if (["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH"].includes(codigo)) return true;
  const mensagem = typeof e.message === "string" ? e.message : "";
  return /Connection terminated|timeout exceeded when trying to connect|connection timeout/i.test(mensagem);
}

/**
 * O movimento (a entrada, ou o que a desfez ou corrigiu) pronto para tentar: menos de 3 falhas e, depois de uma falha, a espera
 * já passou (30 minutos depois da 1ª, 2 horas depois da 2ª). `agora` é o instante da volta.
 */
const falhasDo = (movimento: unknown, agora: unknown) => sql<{ n: number; pronto: boolean }>`LATERAL (
  SELECT count(*)::int AS n,
    count(*) < ${TENTATIVAS_DA_COMPRA}
      AND (count(*) = 0 OR max(t.em) <= ${agora}::timestamptz - make_interval(mins => CASE count(*) WHEN 1 THEN ${ESPERA_DEPOIS_DA_FALHA_MINUTOS[0]}::int ELSE ${ESPERA_DEPOIS_DA_FALHA_MINUTOS[1]}::int END)) AS pronto
  FROM fin_compra_tentativa t WHERE t.movimento_id = ${movimento})`;

type Entrada = {
  id: string;
  autor_id: number;
  fornecedor_id: number | null;
  fornecedor: string | null;
  nota_numero: string | null;
  competencia: string;
  vencimento: string;
  /**
   * De onde veio o vencimento: o "Vence em" da entrada, o prazo do fornecedor, os 30 dias (sem prazo cadastrado) ou o dia da
   * entrada (a compra já paga, E30 PR 6b).
   */
  vencimento_de: "entrada" | "fornecedor" | "padrao" | "pago";
  /** Como a compra foi paga, se a entrada disse "já pago" (E30 PR 6b). */
  pago_forma: FormaDoPagoNaEntrada | null;
  pago_conta: string | null;
  pago_socio: string | null;
  pago_por: string | null;
  prazo_dias: number | null;
  /** O dia da entrada, no fuso da loja (DD/MM/AAAA). */
  dia: string;
  compra: string;
  unidade_id: number;
};

/**
 * O texto do aviso "confira o vencimento" (fornecedor sem prazo cadastrado; revisão do PR 789, L3): cita a conta (o número que a
 * lista mostra) e a compra; não manda lançar nada (a conta já existe).
 */
export const textoDaCompraSemPrazo = (contaId: number, fornecedor: string, dia: string) =>
  `Confira o vencimento da conta nº ${contaId} (compra de ${textoDaConta(fornecedor, 120)} em ${dia}): o fornecedor não tem prazo cadastrado. Mude o vencimento desta conta, se precisar, e cadastre o prazo no fornecedor para as próximas.`;
/**
 * O texto do aviso da compra sem valor (revisão do PR 789, L1): pede o custo NA ENTRADA e diz para não lançar à mão (a conta
 * entraria em dobro quando o custo chegasse). Sem valor nenhum: o gerente também recebe.
 */
export const textoDaCompraSemValor = (fornecedor: string, dia: string) =>
  `A compra de ${textoDaConta(fornecedor, 120)} em ${dia} entrou sem valor e não virou conta a pagar. Peça ao gerente ou ao administrador para informar o custo na entrada. Não lance a conta à mão: ela nasce sozinha quando o custo for informado.`;
/**
 * Quem recebe o aviso da compra sem valor (revisão do PR 789, L5): os do D45 e o gerente da loja, que dá a entrada e consegue
 * informar o custo (ele não vê o financeiro: o botão do aviso leva às compras do estoque).
 */
export const CARGOS_DO_AVISO_SEM_VALOR = [...CARGOS_DO_AVISO_DA_COMPRA, "gerente"] as const;

const avisar = (
  trx: Banco,
  unidadeId: number,
  tipo: keyof typeof TIPO_DO_AVISO_DA_COMPRA,
  texto: string,
  dados: Record<string, unknown>,
  prioridade: "urgente" | "normal" = "urgente",
  paraCargos: readonly (typeof CARGOS_DO_AVISO_SEM_VALOR)[number][] = CARGOS_DO_AVISO_DA_COMPRA,
) => criarAlerta(trx, { unidadeId, paraCargos, tipo: TIPO_DO_AVISO_DA_COMPRA[tipo], prioridade, texto, dados });

/** Como a compra foi paga, quando a entrada diz "já pago" (E30 PR 6b, migração 0243). */
export type FormaDoPagoNaEntrada = "conta" | "cartao" | "socio";
/** "no débito ou Pix da conta Itaú", "no cartão Unicred", "pelo sócio Fulano". */
export const comoFoiPago = (forma: FormaDoPagoNaEntrada, conta: string | null, socio: string | null) =>
  forma === "socio" ? `pelo sócio ${textoDaConta(socio ?? "", 80)}` : forma === "cartao" ? `no cartão ${textoDaConta(conta ?? "", 60)}` : `no débito ou Pix da conta ${textoDaConta(conta ?? "", 60)}`;
/** Quem recebe o aviso do aporte informado na entrada: só quem vê o movimento dos sócios (R6). */
export const CARGOS_DO_AVISO_DO_SOCIO = ["dono", "gerente_geral", "programador"] as const;
/**
 * O aviso do "já pago" que não pôde ser registrado (a conta, o cartão ou o sócio mudaram entre a entrada e a conta): a conta já
 * existe e está a aprovar; o texto pede o registro NESTA conta, como foi feito, e diz para não pagar o fornecedor de novo nem
 * lançar outra conta (nenhum texto leva a pagar em dobro).
 */
export const textoDoPagoNaoRegistrado = (contaId: number, fornecedor: string, dia: string, como: string, motivo: string) =>
  `A compra de ${textoDaConta(fornecedor, 120)} em ${dia} foi informada na entrada como já paga ${como}, mas o pagamento não pôde ser registrado (${motivo}). A conta nº ${contaId} está a aprovar: registre nela o pagamento como foi feito. Não pague o fornecedor de novo e não lance outra conta.`;

/** O "já pago" da entrada `m`, para os textos dos avisos (a forma, a conta ou o cartão e o sócio). */
type PagoDaEntrada = { pago_forma: FormaDoPagoNaEntrada | null; pago_conta: string | null; pago_socio: string | null };
const PAGO_DA_ENTRADA = sql`(SELECT p.forma FROM estoque_entrada_pago p WHERE p.movimento_id = m.id) AS pago_forma,
  (SELECT c.nome FROM estoque_entrada_pago p JOIN fin_conta c ON c.id = p.conta_financeira_id WHERE p.movimento_id = m.id) AS pago_conta,
  (SELECT s.nome FROM estoque_entrada_pago p JOIN usuario s ON s.id = p.socio_id WHERE p.movimento_id = m.id) AS pago_socio`;

/** O pagamento informado na entrada, junto da conta que acabou de nascer (dentro da trava da entrada). */
async function pagarNaEntrada(trx: Banco, contaId: number, movimentoId: string, valor: number, e: Entrada, descricao: string): Promise<void> {
  const r = (await sql<{ r: string | null }>`SELECT fin_compra_pagar_na_entrada(${contaId}) AS r`.execute(trx)).rows[0]!.r;
  const como = comoFoiPago(e.pago_forma!, e.pago_conta, e.pago_socio);
  if (r === "pago" || r === "socio") {
    // A auditoria do pagamento registrado à mão (alvo `fin_conta_pagar_baixa`), com quem informou na entrada; o aporte, no alvo do
    // movimento dos sócios (só quem tem financeiro.socios vê os detalhes).
    const baixa = (await sql<{ id: string }>`SELECT id::text FROM fin_conta_pagar_baixa WHERE conta_id = ${contaId} ORDER BY id LIMIT 1`.execute(trx)).rows[0]!.id;
    const aporte = r === "socio" ? (await sql<{ id: number }>`SELECT id FROM fin_socio_movimento WHERE conta_pagar_id = ${contaId} ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]!.id : null;
    await auditar(trx, {
      usuarioId: e.autor_id,
      acao: "custos.ver",
      resultado: "permitido",
      alvoTipo: "fin_conta_pagar_baixa",
      alvoId: baixa,
      detalhes: { operacao: "pagar_conta_a_pagar", origem: "pago_na_entrada", contaId, entradaId: movimentoId, forma: e.pago_forma, principalCentavos: valor, totalCentavos: valor, aporteId: aporte },
    });
    if (aporte !== null) {
      await auditar(trx, {
        usuarioId: e.autor_id,
        acao: "financeiro.socios",
        resultado: "permitido",
        alvoTipo: "fin_socio_movimento",
        alvoId: aporte,
        detalhes: { operacao: "lancar_movimento_do_socio", origem: "pago_na_entrada", tipo: "aporte", valorCentavos: valor, contaPagarId: contaId, entradaId: movimentoId },
      });
      // Os sócios ficam sabendo (só eles veem o movimento dos sócios): se não foi assim, um sócio estorna o aporte.
      await criarAlerta(trx, {
        unidadeId: e.unidade_id,
        paraCargos: CARGOS_DO_AVISO_DO_SOCIO,
        tipo: TIPO_DO_AVISO_DA_COMPRA.aporte_na_entrada,
        prioridade: "normal",
        texto: `${textoDaConta(e.pago_por ?? "Quem deu a entrada", 80)} informou na entrada de mercadoria nº ${movimentoId} que a compra "${descricao}" (${reais(valor)}) foi paga pelo sócio ${textoDaConta(e.pago_socio ?? "", 80)}. O aporte entrou no Movimento dos sócios e a conta nº ${contaId} está paga. Se não foi assim, estorne o aporte em Movimento dos sócios.`,
        dados: { contaId, entradaId: movimentoId, movimentoId: aporte },
      });
    }
    return;
  }
  if (r === null) return;
  await avisar(trx, e.unidade_id, "pago_nao_registrado", textoDoPagoNaoRegistrado(contaId, e.fornecedor ?? "fornecedor", e.dia, como, r), { contaId, entradaId: movimentoId });
}

/** A conta de uma entrada (dentro da trava da entrada). Devolve se criou. */
async function criarContaDaCompra(trx: Banco, movimentoId: string): Promise<boolean> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${movimentoId}`}))`.execute(trx);
  const e = (
    await sql<Entrada>`
      SELECT m.id::text AS id, m.autor_id, CASE WHEN f.ativo THEN f.id END AS fornecedor_id, f.nome AS fornecedor, m.nota_numero, u.id AS unidade_id,
        to_char(CASE
          WHEN m.nota_data >= date '2020-01-01' AND m.nota_data <= ((m.criado_em AT TIME ZONE u.fuso_horario)::date + interval '10 years')
          THEN date_trunc('month', m.nota_data) ELSE date_trunc('month', (m.criado_em AT TIME ZONE u.fuso_horario)::date) END, 'YYYY-MM-DD') AS competencia,
        -- A compra já paga (E30 PR 6b) vence no dia da entrada (foi paga nele). Senão, o "Vence em" da entrada vale acima de tudo;
        -- depois, o prazo combinado com o fornecedor; sem ele, 30 dias (D37).
        to_char(CASE WHEN pg.movimento_id IS NOT NULL THEN (m.criado_em AT TIME ZONE u.fuso_horario)::date
          ELSE coalesce(v.vence_em, (m.criado_em AT TIME ZONE u.fuso_horario)::date + coalesce(f.prazo_pagamento_dias, ${DIAS_PARA_VENCER_SEM_DATA}::int)) END, 'YYYY-MM-DD') AS vencimento,
        CASE WHEN pg.movimento_id IS NOT NULL THEN 'pago' WHEN v.vence_em IS NOT NULL THEN 'entrada' WHEN f.prazo_pagamento_dias IS NOT NULL THEN 'fornecedor' ELSE 'padrao' END AS vencimento_de,
        pg.forma AS pago_forma, pc.nome AS pago_conta, ps.nome AS pago_socio, pp.nome AS pago_por,
        f.prazo_pagamento_dias AS prazo_dias, to_char((m.criado_em AT TIME ZONE u.fuso_horario)::date, 'DD/MM/YYYY') AS dia,
        ${compraSql(movimentoId)} AS compra
      FROM estoque_movimento m
      JOIN fornecedor f ON f.id = m.fornecedor_id
      CROSS JOIN LATERAL (SELECT id, fuso_horario FROM unidade ORDER BY id LIMIT 1) u
      LEFT JOIN estoque_entrada_vencimento v ON v.movimento_id = m.id
      LEFT JOIN estoque_entrada_pago pg ON pg.movimento_id = m.id
      LEFT JOIN fin_conta pc ON pc.id = pg.conta_financeira_id
      LEFT JOIN usuario ps ON ps.id = pg.socio_id
      LEFT JOIN usuario pp ON pp.id = pg.por
      WHERE m.id = ${movimentoId}::bigint AND m.tipo = 'entrada'
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
        -- Já saiu da fila com o aviso das 3 falhas (lance à mão): nunca cria a conta depois dele, nem com outro worker que a
        -- tinha na lista (revisão do PR 771, 2ª rodada, L2).
        AND NOT EXISTS (SELECT 1 FROM fin_compra_falha_aviso f WHERE f.movimento_id = m.id)`.execute(trx)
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
      vencimentoDe: e.vencimento_de,
      prazoDoFornecedorDias: e.prazo_dias,
    },
  });
  // A compra já paga na entrada (E30 PR 6b): o pagamento entra AQUI, na mesma transação em que a conta nasce (a conta nasce
  // paga; ninguém a vê em aberto). Pela função do banco, que só aceita exatamente o que a entrada informou.
  if (e.pago_forma) await pagarNaEntrada(trx, contaId, movimentoId, valor, e, descricao);
  // Sem "Vence em" e sem prazo cadastrado no fornecedor (D37): a conta nasce com os 30 dias e o financeiro confere o vencimento.
  if (e.vencimento_de === "padrao") {
    const avisoId = await avisar(trx, e.unidade_id, "sem_prazo", textoDaCompraSemPrazo(contaId, e.fornecedor ?? "fornecedor", e.dia), {
      contaId,
      entradaId: movimentoId,
      vencimento: e.vencimento,
    }, "normal");
    await sql`INSERT INTO fin_compra_sem_prazo_aviso (conta_id, aviso_id) VALUES (${contaId}, ${avisoId}::bigint)`.execute(trx);
  }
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
    await sql<{ cancelada: boolean; pelo_socio: string | null; pago: boolean; versao: number; valor: string; so_da_compra: boolean; parcelas: number; vencimento: string; descricao: string;
      fornecedor_id: number | null; categoria_id: number; competencia: string; unidade_id: number }>`
      SELECT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id) AS cancelada,
        (SELECT s.nome FROM fin_socio_movimento m JOIN usuario s ON s.id = m.socio_id WHERE m.conta_pagar_id = c.id
           AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id) ORDER BY m.id LIMIT 1) AS pelo_socio,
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
  // Paga pelo sócio (aporte em vigor; revisão do PR 775, B1): conta como pagamento: não cancela nem muda, só avisa.
  if (c.pelo_socio) {
    const novoValor = a.tipo === "custo" ? Number(lerCompra((await sql<{ c: string }>`SELECT ${compraSql(a.entrada)} AS c`.execute(trx)).rows[0]!.c).valor) : null;
    if (novoValor !== null && novoValor === Number(c.valor)) return marcar("nada");
    return marcar(
      "avisada",
      await avisar(
        trx,
        c.unidade_id,
        a.tipo === "estorno" ? "desfeita" : "corrigida",
        `${a.tipo === "estorno" ? `A entrada de mercadoria da conta "${c.descricao}" foi desfeita.` : `O custo da entrada de mercadoria da conta "${c.descricao}" foi corrigido: a compra agora é ${reais(novoValor!)}.`} ${textoDoPagoPeloSocio(c.pelo_socio, a.tipo === "estorno" || novoValor === 0)}`,
        { contaId: a.conta_id, entradaId: a.entrada },
      ),
    );
  }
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

/** O que falhou: a conta da entrada, ou o acerto (a entrada desfeita ou o custo corrigido) da conta de uma entrada. */
export type FalhaDaCompra = { tipo: "conta"; entrada: string } | { tipo: "estorno" | "custo"; entrada: string; movimento: string; contaId: number };

/**
 * A falha (fora da transação que falhou; 2ª rodada da revisão do PR 768, L1 a L4): registra a tentativa e, na 3ª, avisa o
 * financeiro uma vez (o movimento sai da fila). Não registra: a conta já existe, a entrada foi desfeita ou o acerto já entrou
 * (outro worker chegou antes, L2), nem a falha que outro worker já contou nesta volta (a última dentro da espera, L1).
 */
export async function registrarFalhaDaCompra(db: Banco, f: FalhaDaCompra, erro: unknown, agora: unknown = sql`clock_timestamp()`): Promise<void> {
  const texto = textoDaConta(erro instanceof Error ? erro.message : String(erro), 400) || "Erro sem mensagem.";
  const movimento = f.tipo === "conta" ? f.entrada : f.movimento;
  await db.transaction().execute(async (trx) => {
    if (f.tipo === "conta") {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${f.entrada}`}))`.execute(trx);
      const resolvida = await sql`
        SELECT 1 WHERE EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = ${f.entrada}::bigint)
          OR EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = ${f.entrada}::bigint)`.execute(trx);
      if (resolvida.rows.length) return;
    } else {
      await sql`SELECT id FROM fin_conta_pagar WHERE id = ${f.contaId} FOR UPDATE`.execute(trx);
      if ((await sql`SELECT 1 FROM fin_conta_pagar_compra_acerto WHERE movimento_id = ${f.movimento}::bigint`.execute(trx)).rows.length) return;
    }
    const antes = (await sql<{ n: number; pronto: boolean }>`SELECT falhas.n, falhas.pronto FROM ${falhasDo(sql`${movimento}::bigint`, agora)} falhas`.execute(trx)).rows[0]!;
    if (!antes.pronto) return;
    await sql`INSERT INTO fin_compra_tentativa (movimento_id, erro) VALUES (${movimento}::bigint, ${texto})`.execute(trx);
    if (antes.n + 1 < TENTATIVAS_DA_COMPRA) return;
    if ((await sql`SELECT 1 FROM fin_compra_falha_aviso WHERE movimento_id = ${movimento}::bigint`.execute(trx)).rows.length) return;
    const e = (
      await sql<{ unidade_id: number; fornecedor: string | null; dia: string } & PagoDaEntrada>`
        SELECT u.id AS unidade_id, fo.nome AS fornecedor, to_char((m.criado_em AT TIME ZONE u.fuso_horario)::date, 'DD/MM/YYYY') AS dia, ${PAGO_DA_ENTRADA}
        FROM estoque_movimento m CROSS JOIN LATERAL (SELECT id, fuso_horario FROM unidade ORDER BY id LIMIT 1) u
        LEFT JOIN fornecedor fo ON fo.id = m.fornecedor_id WHERE m.id = ${f.entrada}::bigint`.execute(trx)
    ).rows[0]!;
    // O aviso diz só o que fazer (L3); o erro técnico fica na tentativa. A compra já paga na entrada (E30 PR 6b): a conta lançada à
    // mão recebe o registro do pagamento que já foi feito; ninguém paga o fornecedor de novo.
    const de = `${textoDaConta(e.fornecedor ?? "fornecedor", 120)} em ${e.dia}`;
    const avisoId = await avisar(
      trx,
      e.unidade_id,
      "falhou",
      f.tipo === "conta"
        ? e.pago_forma
          ? `A compra de ${de} não virou conta a pagar. Ela foi informada na entrada como já paga ${comoFoiPago(e.pago_forma, e.pago_conta, e.pago_socio)}: lance a conta à mão em Contas a pagar e registre nela esse pagamento${e.pago_forma === "socio" ? " (um sócio lança o aporte que pagou a conta)" : ""}. Não pague o fornecedor de novo.`
          : `A compra de ${de} não virou conta a pagar. Lance à mão em Contas a pagar.`
        : f.tipo === "estorno"
          ? `A compra de ${de} foi desfeita, mas a conta a pagar dela não foi cancelada. Acerte à mão em Contas a pagar.`
          : `O custo da compra de ${de} foi corrigido, mas a conta a pagar dela não mudou. Acerte à mão em Contas a pagar.`,
      f.tipo === "conta" ? { entradaId: f.entrada } : { entradaId: f.entrada, movimentoId: f.movimento, contaId: f.contaId },
    );
    await sql`INSERT INTO fin_compra_falha_aviso (movimento_id, aviso_id) VALUES (${movimento}::bigint, ${avisoId}::bigint)`.execute(trx);
  });
}

/**
 * O instante em que a entrada passou a ter valor (revisão do PR 771, B1): a própria entrada, se trouxe algum custo informado;
 * senão, a primeira correção de custo com valor. As 24 horas do aviso contam daí (a entrada antiga que recebe custo hoje não
 * avisa na hora).
 */
const comValorDesde = (entrada: unknown) => sql<Date | null>`least(
  (SELECT x.criado_em FROM estoque_movimento x WHERE x.id = ${entrada}
     AND EXISTS (SELECT 1 FROM estoque_entrada_item_informado ii WHERE ii.movimento_id = x.id AND ii.valor_centavos > 0)),
  (SELECT min(cm.criado_em) FROM estoque_movimento cm JOIN estoque_movimento_item ci ON ci.movimento_id = cm.id
   WHERE cm.tipo = 'custo' AND cm.corrige_custo_de = ${entrada} AND ci.valor_informado > 0))`;

/**
 * A compra com valor há mais de 24 horas (desde que passou a ter valor) e ainda sem conta (nem desfeita, nem já avisada) avisa
 * o financeiro uma vez, seja qual for o erro (revisão do PR 771, B1). A compra CONTINUA NA FILA: o aviso diz para não lançar à
 * mão (senão a conta entraria em dobro) e sai sozinho quando a conta nasce (`fin_compra_demora_resolvida_em`, 0214). O aviso
 * das 3 falhas (que tira a compra da fila e pede o lançamento à mão) continua separado. Devolve quantas avisou.
 */
async function avisarComprasDemorando(db: Banco, agora: unknown): Promise<number> {
  const demorando = (
    await sql<{ id: string }>`
      SELECT m.id::text AS id FROM estoque_movimento m CROSS JOIN fin_compra_inicio i
      WHERE m.tipo = 'entrada' AND m.fornecedor_id IS NOT NULL AND m.criado_em >= i.desde
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
        AND NOT EXISTS (SELECT 1 FROM fin_compra_demora_aviso f WHERE f.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM fin_compra_falha_aviso f WHERE f.movimento_id = m.id)
        AND ${comValorDesde(sql`m.id`)} <= ${agora}::timestamptz - make_interval(hours => ${HORAS_PARA_AVISAR_A_COMPRA}::int)
      ORDER BY m.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  let avisadas = 0;
  for (const a of demorando)
    avisadas += await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${a.id}`}))`.execute(trx);
      const ainda = await sql`
        SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = ${a.id}::bigint)
          AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = ${a.id}::bigint)
          AND NOT EXISTS (SELECT 1 FROM fin_compra_demora_aviso f WHERE f.movimento_id = ${a.id}::bigint)`.execute(trx);
      if (!ainda.rows.length) return 0;
      const e = (
        await sql<{ unidade_id: number; fornecedor: string | null; dia: string } & PagoDaEntrada>`
          SELECT u.id AS unidade_id, fo.nome AS fornecedor, to_char((m.criado_em AT TIME ZONE u.fuso_horario)::date, 'DD/MM/YYYY') AS dia, ${PAGO_DA_ENTRADA}
          FROM estoque_movimento m CROSS JOIN LATERAL (SELECT id, fuso_horario FROM unidade ORDER BY id LIMIT 1) u
          LEFT JOIN fornecedor fo ON fo.id = m.fornecedor_id WHERE m.id = ${a.id}::bigint`.execute(trx)
      ).rows[0]!;
      const avisoId = await avisar(
        trx,
        e.unidade_id,
        "demorando",
        // A compra já paga na entrada (E30 PR 6b): nada de "pagamento urgente"; ela já foi paga.
        e.pago_forma
          ? `A compra de ${textoDaConta(e.fornecedor ?? "fornecedor", 120)} em ${e.dia} ainda não virou conta a pagar. Ela já foi paga ${comoFoiPago(e.pago_forma, e.pago_conta, e.pago_socio)} (informado na entrada): não pague o fornecedor de novo. O sistema continua tentando: não lance à mão.`
          : `A compra de ${textoDaConta(e.fornecedor ?? "fornecedor", 120)} em ${e.dia} ainda não virou conta a pagar. O sistema continua tentando: não lance à mão. Se o pagamento for urgente, avise o programador.`,
        { entradaId: a.id },
      );
      await sql`INSERT INTO fin_compra_demora_aviso (movimento_id, aviso_id) VALUES (${a.id}::bigint, ${avisoId}::bigint)`.execute(trx);
      return 1;
    });
  return avisadas;
}

/**
 * A compra com fornecedor e SEM nenhum custo informado (só o estimado; D41 atualizada em 31/12/2026): não vira conta, e o
 * financeiro recebe UM aviso por entrada (sob a trava da entrada; a marca `fin_compra_sem_valor_aviso` é gravada na mesma
 * transação). Só as entradas dadas desde que o financeiro começou (`fin_compra_inicio`), não desfeitas e sem conta. O aviso sai
 * sozinho quando o custo é informado e a conta nasce (`fin_compra_sem_valor_resolvido_em`, 0231). Devolve quantas avisou.
 */
/**
 * Nenhum custo informado na entrada: valor zero e TODAS as linhas sem custo (nem na entrada nem numa correção de custo). O custo
 * informado como R$ 0,00 (bonificação, brinde; revisão do PR 789, L4) não entra: não avisa e não vira conta.
 */
const nenhumCustoInformado = (entrada: unknown) => sql<boolean>`(SELECT (c->>'valor')::bigint = 0 AND (c->>'sem_custo')::int = (c->>'linhas')::int
  FROM (SELECT (${compraSql(entrada)})::json AS c) x)`;

async function avisarComprasSemValor(db: Banco): Promise<number> {
  const semValor = (
    await sql<{ id: string }>`
      SELECT m.id::text AS id FROM estoque_movimento m CROSS JOIN fin_compra_inicio i
      WHERE m.tipo = 'entrada' AND m.fornecedor_id IS NOT NULL AND m.criado_em >= i.desde
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
        AND NOT EXISTS (SELECT 1 FROM fin_compra_sem_valor_aviso f WHERE f.movimento_id = m.id)
        AND ${nenhumCustoInformado(sql`m.id`)}
      ORDER BY m.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  let avisadas = 0;
  for (const a of semValor)
    avisadas += await db.transaction().execute(async (trx) => {
      // A mesma trava da entrada que a conta usa: o custo informado ao mesmo tempo dá a conta OU o aviso (e o aviso sai sozinho).
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${a.id}`}))`.execute(trx);
      const e = (
        await sql<{ unidade_id: number; fornecedor: string | null; dia: string }>`
          SELECT u.id AS unidade_id, fo.nome AS fornecedor, to_char((m.criado_em AT TIME ZONE u.fuso_horario)::date, 'DD/MM/YYYY') AS dia
          FROM estoque_movimento m CROSS JOIN LATERAL (SELECT id, fuso_horario FROM unidade ORDER BY id LIMIT 1) u
          LEFT JOIN fornecedor fo ON fo.id = m.fornecedor_id
          WHERE m.id = ${a.id}::bigint
            AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
            AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
            AND NOT EXISTS (SELECT 1 FROM fin_compra_sem_valor_aviso f WHERE f.movimento_id = m.id)
            AND ${nenhumCustoInformado(sql`m.id`)}`.execute(trx)
      ).rows[0];
      if (!e) return 0;
      const avisoId = await avisar(trx, e.unidade_id, "sem_valor", textoDaCompraSemValor(e.fornecedor ?? "fornecedor", e.dia), { entradaId: a.id }, "normal", CARGOS_DO_AVISO_SEM_VALOR);
      await sql`INSERT INTO fin_compra_sem_valor_aviso (movimento_id, aviso_id) VALUES (${a.id}::bigint, ${avisoId}::bigint)`.execute(trx);
      return 1;
    });
  return avisadas;
}

/**
 * A entrada com "já pago" desfeita (ou com o custo corrigido para zero; 2ª rodada, L1) antes de a conta da compra nascer (revisão
 * do PR 813): não há conta para acertar, e o dinheiro
 * pode ter saído. O financeiro é avisado UMA vez por entrada (a marca `fin_compra_pago_desfeita_aviso`, sob a trava da entrada).
 * Devolve quantas avisou.
 */
export const textoDaEntradaPagaDesfeita = (movimentoId: string, como: string, custoZerado = false) =>
  `A entrada nº ${movimentoId} ${custoZerado ? "teve o custo corrigido para zero" : "foi desfeita"}; ela tinha pagamento informado (${como}). Confira se o dinheiro saiu.`;
async function avisarPagasDesfeitas(db: Banco): Promise<number> {
  const lista = (
    await sql<{ id: string }>`
      SELECT m.id::text AS id FROM estoque_movimento m JOIN estoque_entrada_pago p ON p.movimento_id = m.id CROSS JOIN fin_compra_inicio i
      WHERE m.tipo = 'entrada' AND m.criado_em >= i.desde
        -- Desfeita, ou com o custo corrigido para zero (a conta não nasce; revisão do PR 813, 2ª rodada, L1).
        AND (EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
          OR (fin_compra_valor_da_entrada(m.id) = 0 AND EXISTS (SELECT 1 FROM estoque_movimento cm WHERE cm.tipo = 'custo' AND cm.corrige_custo_de = m.id)))
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM fin_compra_pago_desfeita_aviso a WHERE a.movimento_id = m.id)
      ORDER BY m.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  let n = 0;
  for (const a of lista)
    n += await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${a.id}`}))`.execute(trx);
      const e = (
        await sql<{ unidade_id: number; desfeita: boolean } & PagoDaEntrada>`
          SELECT u.id AS unidade_id, EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id) AS desfeita, ${PAGO_DA_ENTRADA}
          FROM estoque_movimento m CROSS JOIN LATERAL (SELECT id FROM unidade ORDER BY id LIMIT 1) u
          WHERE m.id = ${a.id}::bigint
            AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
            AND NOT EXISTS (SELECT 1 FROM fin_compra_pago_desfeita_aviso x WHERE x.movimento_id = m.id)
            AND (EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id) OR fin_compra_valor_da_entrada(m.id) = 0)`.execute(trx)
      ).rows[0];
      if (!e?.pago_forma) return 0;
      const avisoId = await avisar(trx, e.unidade_id, "pago_desfeita", textoDaEntradaPagaDesfeita(a.id, comoFoiPago(e.pago_forma, e.pago_conta, e.pago_socio), !e.desfeita), { entradaId: a.id });
      await sql`INSERT INTO fin_compra_pago_desfeita_aviso (movimento_id, aviso_id) VALUES (${a.id}::bigint, ${avisoId}::bigint)`.execute(trx);
      return 1;
    });
  return n;
}

/**
 * Uma volta. `agora` (só para os testes) é o instante da volta para a espera entre as tentativas; sem ele, o relógio do banco.
 */
export async function lancarComprasRecebidas(
  db: Banco,
  opcoes: { agora?: Date } = {},
): Promise<{ criadas: number; canceladas: number; versoes: number; avisos: number; falhas: number; passageiras: number; atrasadas: number; semValor: number; pagasDesfeitas: number }> {
  const feitos = { criadas: 0, canceladas: 0, versoes: 0, avisos: 0, falhas: 0, passageiras: 0, atrasadas: 0, semValor: 0, pagasDesfeitas: 0 };
  const erros = new ItensComErro();
  const agora = sql`coalesce(${opcoes.agora ? opcoes.agora.toISOString() : null}::timestamptz, clock_timestamp())`;
  /** A falha passageira não conta (L1); a outra é registrada. */
  const falhou = async (f: FalhaDaCompra, erro: unknown) => {
    if (falhaPassageira(erro)) {
      feitos.passageiras++;
      return;
    }
    feitos.falhas++;
    await erros.tentar(`falha do movimento ${f.tipo === "conta" ? f.entrada : f.movimento}`, () => registrarFalhaDaCompra(db, f, erro, agora));
  };
  // A fila: só a entrada com dinheiro informado (na entrada ou numa correção de custo; 2ª rodada, B1), pronta para tentar; as
  // sem falha primeiro, depois as que falharam menos (a que falhou vai para o fim).
  const novas = (
    await sql<{ id: string }>`
      SELECT m.id::text AS id FROM estoque_movimento m CROSS JOIN fin_compra_inicio i
      CROSS JOIN ${falhasDo(sql`m.id`, agora)} falhas
      WHERE m.tipo = 'entrada' AND m.fornecedor_id IS NOT NULL AND m.criado_em >= i.desde AND falhas.pronto
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra c WHERE c.movimento_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = m.id)
        AND ((${compraSql(sql`m.id`)})::json->>'valor')::bigint > 0
      ORDER BY falhas.n, m.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  for (const n of novas)
    try {
      if (await db.transaction().execute((trx) => criarContaDaCompra(trx, n.id))) feitos.criadas++;
    } catch (erro) {
      await falhou({ tipo: "conta", entrada: n.id }, erro);
    }
  // Os acertos com a mesma proteção (L4): tentativas, espera e aviso.
  const acertos = (
    await sql<Acerto>`
      SELECT c.conta_id, c.movimento_id::text AS entrada, x.id::text AS movimento, x.tipo, x.autor_id, coalesce(x.observacao, x.motivo) AS motivo
      FROM fin_conta_pagar_compra c
      JOIN estoque_movimento x ON (x.tipo = 'estorno' AND x.estorno_de = c.movimento_id) OR (x.tipo = 'custo' AND x.corrige_custo_de = c.movimento_id)
      CROSS JOIN ${falhasDo(sql`x.id`, agora)} falhas
      WHERE falhas.pronto AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_compra_acerto a WHERE a.movimento_id = x.id)
      ORDER BY falhas.n, x.id LIMIT ${COMPRAS_POR_VOLTA}`.execute(db)
  ).rows;
  for (const a of acertos)
    try {
      const feito = await db.transaction().execute((trx) => acertarConta(trx, a));
      if (feito === "cancelada") feitos.canceladas++;
      else if (feito === "versao") feitos.versoes++;
      else if (feito === "avisada") feitos.avisos++;
    } catch (erro) {
      await falhou({ tipo: a.tipo, entrada: a.entrada, movimento: a.movimento, contaId: a.conta_id }, erro);
    }
  // A compra com valor há mais de 24 horas sem conta: o financeiro é avisado, seja qual for o erro, e ela continua na fila (B1).
  await erros.tentar("compras atrasadas", async () => {
    feitos.atrasadas = await avisarComprasDemorando(db, agora);
  });
  // A compra com fornecedor e sem nenhum custo: um aviso por entrada (D41 atualizada).
  await erros.tentar("compras sem valor", async () => {
    feitos.semValor = await avisarComprasSemValor(db);
  });
  // A entrada com "já pago" desfeita antes de a conta nascer: o financeiro confere se o dinheiro saiu (revisão do PR 813).
  await erros.tentar("compras pagas desfeitas", async () => {
    feitos.pagasDesfeitas = await avisarPagasDesfeitas(db);
  });
  erros.conferir();
  return feitos;
}

/**
 * As escolhas do "já pago" na entrada de mercadoria (E30 PR 6b, H12): as contas do banco ativas (débito ou Pix), os cartões de
 * crédito da empresa ativos com os dias da fatura cadastrados, e os sócios da loja. Só o número e o nome: quem dá a entrada (o
 * gerente, que não vê o financeiro) não vê saldo, conta a pagar nem fatura. Com `custos.ver` (o "já pago" pede o valor das
 * linhas). A loja é a do estoque (a primeira unidade, D44), a mesma que o banco confere.
 */
export async function opcoesDoJaPago(db: Banco, ator: Ator | null): Promise<OpcoesDoJaPago> {
  await exigir(db, ator, "custos.ver", { tipo: "estoque_entrada" });
  const contas = (
    await sql<{ id: number; nome: string; tipo: "banco" | "cartao_credito" }>`
      SELECT c.id, c.nome, c.tipo FROM fin_conta c WHERE c.unidade_id = (SELECT id FROM unidade ORDER BY id LIMIT 1) AND c.ativa
        AND (c.tipo = 'banco' OR (c.tipo = 'cartao_credito' AND c.dia_fechamento IS NOT NULL AND c.dia_vencimento IS NOT NULL))
      ORDER BY c.nome, c.id`.execute(db)
  ).rows;
  const socios = (
    await sql<{ id: number; nome: string }>`
      SELECT DISTINCT u.id, u.nome FROM usuario_perfil up JOIN usuario u ON u.id = up.usuario_id
      WHERE up.unidade_id = (SELECT id FROM unidade ORDER BY id LIMIT 1) AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral')
      ORDER BY u.nome, u.id`.execute(db)
  ).rows;
  return {
    contas: contas.filter((c) => c.tipo === "banco").map(({ id, nome }) => ({ id, nome })),
    cartoes: contas.filter((c) => c.tipo === "cartao_credito").map(({ id, nome }) => ({ id, nome })),
    socios,
  };
}
export type OpcoesDoJaPago = { contas: { id: number; nome: string }[]; cartoes: { id: number; nome: string }[]; socios: { id: number; nome: string }[] };
