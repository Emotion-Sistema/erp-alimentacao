/**
 * Conta e recebimento (E17 parte 2; RC-13 §2 e §3; decisão 0038).
 *
 * - A conta é calculada sempre pelo servidor, em centavos: itens enviados (menos os cancelados) com o
 *   preço gravado no envio, menos o desconto (um por conta: porcentagem, valor ou cortesia de itens),
 *   mais a taxa de serviço do pedido sobre o que sobra.
 * - Só o caixa recebe, com o caixa aberto (trava no banco também). Dinheiro com troco, Pix, débito,
 *   crédito e vales (maquininha avulsa: bandeira e número do comprovante). Pagamento misto: vários
 *   pagamentos até quitar; nunca mais do que falta.
 * - Pago = o pagamento que quita a conta grava "quitada" (o estorno, com autorização, grava
 *   "reaberta"). Conta paga não muda: lançar, enviar, cancelar e os celulares da mesa param.
 * - O pedido só fecha (pedido_fim) com Pago e Entregue, tentando depois de cada pagamento e de cada
 *   Entregue. Fechado libera a mesa.
 * - Desconto, cortesia e estorno pedem a senha do supervisor ou do gerente (outra pessoa), com motivo.
 * - Toque duplo e reenvio não duplicam (chave); tudo registrado com autor e horário (RC-17).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { autorizacaoDoCaixa, conferirQuemAutoriza, dinheiroEsperado, sessaoAbertaDe } from "./caixa";
import { consumirAutorizacao } from "./caixa-autorizacao";
import { vigiarDescontoOuEstorno } from "./caixa-vigia";
import { cargosVigentes, conferirLoginESenha } from "./sessao";
import { CARGOS_DA_CONTA_COM_CODIGO, ehContadorExterno, exigeSegundoFator, QUEM_DIGITA_O_CODIGO_NA_CONTA, QUEM_DIGITA_O_CODIGO_NO_DESCONTO, QUEM_NAO_USA_A_CONTA } from "./permissoes";
import { saldoDoFuncionario } from "./caixa-funcionario";
import { CONTADOR_NAO_E_FUNCIONARIO, temDescontoDeFuncionario } from "./funcionario-desconto";
import { conferirCodigoDoAutenticador } from "./segundo-fator";
import {
  clubeDaMesaEhMaior,
  descontoNosItens,
  DESCONTO_FUNCIONARIO_PADRAO,
  FORMAS_DA_MAQUININHA,
  MOTIVO_DO_CLUBE_NA_MESA,
  FORMAS_DE_PAGAMENTO,
  PAGADOR_DA_MESA,
  parteEmCentavos,
  reais,
  pagouAMais,
  partesPorPagador,
  type RegraDeDivisao,
  type ContaNoCaixa,
  type ContaNoPainel,
  type DescontoDaConta,
  type DescontoNosItens,
  type FormaDePagamento,
  type LinhaDaConta,
  type PagamentoDaConta,
  type ParteDoDescontoNaNota,
} from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { PREMIO_NA_COMANDA, premiosValendoNaComanda } from "./clube-comanda";
import { AUTOR_DA_FATURA_ONLINE, AUTOR_DO_PAGAMENTO_ONLINE, AUTOR_DO_PROVEDOR_PIX } from "./pix-comum";
import { descontoDoConvenio } from "./convenios-comum";
import { notaDoPedidoNoCaixa } from "./fiscal-caixa";
import { contaQuitada, recusarPedidoOnline } from "./pedidos";
import { nomesDasMesas, rotuloDoPedido } from "./producao-telas";
import { entregasDoPedido, entregasDosPedidos, type EntregaDaRodada } from "./retiradas";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
const MAX_CENTAVOS = 100_000_000;

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}
const chave = z
  .string({ error: "Chave inválida." })
  .min(8, "Chave inválida.")
  .max(100, "Chave inválida.")
  .regex(/^[\x20-\x7e]+$/, "Chave inválida.");
const id = (rotulo: string) => z.number({ error: `${rotulo} inválido.` }).int(`${rotulo} inválido.`).positive(`${rotulo} inválido.`).max(MAIOR_ID, `${rotulo} inválido.`);
const centavos = (rotulo: string) =>
  z.number({ error: `${rotulo} inválido.` }).int(`${rotulo} inválido.`).min(1, `Informe ${rotulo.toLowerCase()}.`).max(MAX_CENTAVOS, `${rotulo} grande demais.`);
const motivo = z
  .string({ error: "Motivo inválido." })
  .transform((s) => s.trim())
  .pipe(z.string().min(3, "Motivo: escreva pelo menos 3 letras.").max(200, "Motivo: no máximo 200 letras."))
  .refine((v) => !/\p{Cc}/u.test(v), "Motivo com caractere inválido.");
/** Desconto e estorno: senha de quem está ao lado ou autorização pelo celular do gerente (E18 parte 3). */
const autorizacaoOuCelular = autorizacaoDoCaixa;

async function daUnidade(db: Banco, ator: Ator | null, acao: "caixa.operar" | "pagamento.marcar_pago" | "pedidos.lancar") {
  const quem = await exigir(db, ator, acao, { tipo: "pedido" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** Trava o pedido da unidade (mesma ordem de sempre: pedido primeiro). */
export async function travar(trx: Banco, unidadeId: number, pedidoId: number) {
  const p = (
    await sql<{ id: number; unidade_id: number; canal: string; tipo: "mesa" | "balcao" | "retirada"; mesa: string | null; nome: string | null }>`
      SELECT id, unidade_id, canal, tipo, mesa, nome FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx)
  ).rows[0];
  if (!p || p.unidade_id !== unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  // Pedido da loja online: o caixa só acompanha (o pagamento e o estorno são pelo provedor; decisão 0057).
  await recusarPedidoOnline(trx, p.id);
  return p;
}

/**
 * O operador fechou o caixa entre a conferência do caixa aberto e a gravação (o gatilho do recebimento e do estorno recusa
 * com P0001): vira recusa de regra, com o porquê, em vez do erro 500. Nada foi gravado (a transação foi desfeita).
 */
function caixaFechadoNoMeio(e: unknown, para: "receber" | "estornar"): unknown {
  const x = e as { code?: string; message?: string } | null;
  if (x?.code === "P0001" && x.message === "Este caixa já foi fechado.")
    return new ErroDeRegra("conflito", `Este caixa foi fechado agora. Abra o caixa de novo para ${para}.`);
  return e;
}

// ---------------------------------------------------------------- a conta

/**
 * A conta do pedido, calculada agora pelo servidor (sem trava; com trava quando dentro da transação). `comNota`: junta a
 * situação da nota fiscal (só a tela da conta pede; o vigia, o painel e as regras não fazem essa consulta a mais).
 * Lê o pedido aqui, consulta por consulta; a regra da conta (Clube, prêmio, desconto, taxa, total, pago, divisão) é a de
 * `montarConta`, a mesma do painel do caixa em lote (`calcularContas`, G4 do teste de carga).
 */
export async function calcularConta(
  db: Banco,
  pedidoId: number,
  /**
   * `semPessoaDoConvenio`: sem o nome da pessoa do convênio (a mesa pelo QR, no papel restrito da loja, não lê a lista do
   * convênio; decisão 0059).
   */
  opcoes: { comNota?: boolean; semPessoaDoConvenio?: boolean } = {},
): Promise<ContaNoCaixa> {
  const { conta } = await contaEProdutos(db, pedidoId, opcoes);
  return opcoes.comNota ? { ...conta, notaFiscal: await notaDoPedidoNoCaixa(db, pedidoId) } : conta;
}

/**
 * A conta (a de `calcularConta`) e o produto de cada linha, lidos juntos: a nota fiscal usa as próprias linhas da conta e nunca
 * desencontra dela. O número do produto vem à parte de propósito: a conta vai inteira para a tela do caixa e não ganha campo.
 */
export async function contaEProdutos(
  db: Banco,
  pedidoId: number,
  opcoes: { semPessoaDoConvenio?: boolean } = {},
): Promise<{ conta: ContaNoCaixa; produtoDoItem: Map<number, number> }> {
  const p = (
    await sql<PedidoDaConta>`
      SELECT p.id, p.unidade_id, p.tipo, p.mesa, p.nome, p.servico_porcento,
        EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AS fechado
      FROM pedido p WHERE p.id = ${pedidoId}`.execute(db)
  ).rows[0];
  if (!p) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const lidas = (
    await sql<LinhaLida>`SELECT ${COLUNAS_DAS_LINHAS} FROM ${ORIGEM_DAS_LINHAS} WHERE r.pedido_id = ${pedidoId} AND ${LINHA_VALE} ORDER BY r.numero, i.id`.execute(db)
  ).rows;
  const online = (
    await sql<OnlineDaConta>`
      SELECT desconto_centavos AS desconto, desconto_tipo AS tipo, taxa_entrega_centavos AS entrega, resgate_centavos AS resgate FROM loja_pedido WHERE pedido_id = ${pedidoId}`.execute(db)
  ).rows[0];
  // O Clube na comanda e na mesa e o desconto do caixa: só fora do pedido online (que traz os seus, gravados no "Pagar").
  const descontoGravado = online ? undefined : await descontoGravadoDoPedido(db, pedidoId);
  const conta = montarConta({
    pedido: p,
    linhas: lidas.map(linhaDaConta),
    online,
    premios: online ? [] : await premiosDoPedido(db, pedidoId),
    clubeDaMesa: online ? [] : await clubeDaMesaDoPedido(db, pedidoId),
    descontoGravado,
    pessoaDoConvenio: descontoGravado?.tipo === "convenio" && opcoes.semPessoaDoConvenio !== true ? await pessoaDoConvenio(db, descontoGravado) : null,
    pagamentos: await pagamentosDoPedido(db, pedidoId),
    naoEnviados: Number(
      (
        await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
          WHERE r.pedido_id = ${pedidoId} AND r.estado <> 'enviada' AND i.removido_em IS NULL`.execute(db)
      ).rows[0]!.n,
    ),
    contaPedidaEm: (await sql<{ em: Date }>`SELECT em FROM pedido_conta_pedida WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]?.em ?? null,
    divisao: await divisaoGravada(db, pedidoId),
    mesas: await nomesDasMesas(db, p.unidade_id),
    quitada: await contaQuitada(db, pedidoId),
    entregue: await tudoEntregue(db, pedidoId),
  });
  return { conta, produtoDoItem: new Map(lidas.map((l) => [l.id, l.produto_id])) };
}

type PedidoDaConta = { id: number; unidade_id: number; tipo: "mesa" | "balcao" | "retirada"; mesa: string | null; nome: string | null; servico_porcento: number; fechado: boolean };
type LinhaLida = { id: number; produto_id: number; produto: string; qtd: number; unitario: number; cliente: string | null; categoria: number | null };
type OnlineDaConta = { desconto: number; tipo: string | null; entrega: number; resgate: number };
/** O último desconto gravado no pedido (pedido_desconto), com quem autorizou e a versão do convênio. */
type DescontoGravado = {
  tipo: string;
  porcento: number | null;
  valor: number | null;
  itens: { itemId: number; quantidade: number }[] | null;
  motivo: string;
  autorizou: string;
  convenio_id: number | null;
  versao: number | null;
  empresa: string | null;
  quem_paga: "pessoa" | "empresa" | null;
  pessoa_id: number | null;
  em: Date;
};
type ClubeDaMesaNoItem = { item: number; centavos: number };

/** Tudo o que a conta lê do banco. A conta sai disto pela regra única (`montarConta`), lido um a um ou em lote. */
type LidoDaConta = {
  pedido: PedidoDaConta;
  /** Linhas recém-lidas: `montarConta` marca nelas o prêmio e o desconto do Clube. */
  linhas: LinhaDaConta[];
  online: OnlineDaConta | undefined;
  /** Os itens dos prêmios do Clube trocados na comanda que valem (sem os desfeitos). */
  premios: number[];
  /** O desconto do Clube pelo app na mesa, item por item, calculado pelo banco (clube_mesa_descontos). */
  clubeDaMesa: ClubeDaMesaNoItem[];
  descontoGravado: DescontoGravado | undefined;
  pessoaDoConvenio: string | null;
  pagamentos: PagamentoDaConta[];
  naoEnviados: number;
  contaPedidaEm: Date | null;
  divisao: RegraDeDivisao[] | null;
  mesas: Map<string, string>;
  quitada: boolean;
  entregue: boolean;
};

/**
 * As linhas da conta: os itens enviados (rodada enviada, com o preço gravado no envio), menos o que foi cancelado depois.
 * O mesmo SELECT para um pedido e para vários (só o filtro dos pedidos muda). Os cancelamentos são somados item por item
 * (LATERAL, pelo índice), nunca a tabela inteira da história da loja.
 */
const COLUNAS_DAS_LINHAS = sql`i.id, i.produto_id, pr.nome AS produto, (i.quantidade - coalesce(c.q, 0))::int AS qtd, i.unitario_centavos AS unitario, i.cliente, pr.categoria_id AS categoria`;
const ORIGEM_DAS_LINHAS = sql`pedido_item i
  JOIN pedido_rodada r ON r.id = i.rodada_id AND r.estado = 'enviada'
  JOIN produto pr ON pr.id = i.produto_id
  LEFT JOIN LATERAL (SELECT sum(x.quantidade) AS q FROM pedido_item_cancelamento x WHERE x.pedido_item_id = i.id) c ON true`;
const LINHA_VALE = sql`i.unitario_centavos IS NOT NULL AND i.quantidade - coalesce(c.q, 0) > 0`;

/** A linha como a conta mostra (o número do produto fica de fora: `contaEProdutos`). */
const linhaDaConta = (l: LinhaLida): LinhaDaConta => ({
  itemId: l.id,
  produto: l.produto,
  quantidade: l.qtd,
  unitarioCentavos: l.unitario,
  totalCentavos: l.unitario * l.qtd,
  cliente: l.cliente,
  categoriaId: l.categoria,
});

/**
 * A regra da conta, num lugar só (a conta de um pedido e o painel do caixa em lote usam esta): em centavos, os itens
 * enviados, menos o desconto, mais a taxa de serviço sobre o que sobra e a taxa de entrega do pedido online; o que foi pago
 * (sem os estornados) e quem paga quanto.
 */
function montarConta(l: LidoDaConta): ContaNoCaixa {
  const { pedido: p, linhas, online, pagamentos } = l;
  const itensCentavos = linhas.reduce((t, x) => t + x.totalCentavos, 0);
  // Pedido online (E27, decisão 0057): o desconto e a taxa de entrega são os gravados no "Pagar" (os do valor pago). Antes
  // da liberação (nada enviado), a conta é zero.
  // A troca por prêmio do Clube (parte 4 da 0072): o prêmio é item da conta, no preço do cardápio, e os pontos o cobrem
  // inteiro; na conta (e na nota, como os outros descontos da loja online, H19) entra como desconto junto do outro.
  const motivoOnline = (o: OnlineDaConta) =>
    [
      ...(o.desconto > 0 ? [o.tipo === "convenio" ? "Convênio de empresa (loja online)" : o.tipo === "clube" ? "Clube E-MOTION (loja online)" : o.tipo === "presente" ? "Presente do Clube E-MOTION (loja online)" : "Desconto de funcionário (loja online)"] : []),
      ...(o.resgate > 0 ? ["Prêmio do Clube E-MOTION (pontos)"] : []),
    ].join(" e ");
  // A troca de pontos na comanda (Clube, parte 5b da 0072): o prêmio é item da conta, no preço do cardápio do envio, e os
  // pontos o cobrem inteiro; na conta (e na nota, como na loja online, H19) entra como desconto. Não soma com outro desconto
  // (H100: o banco recusa um e outro).
  const premioCentavos = online ? 0 : marcarPremios(linhas, l.premios);
  // O desconto do Clube pelo app na mesa (parte 5e da 0072): item por item, só nos itens de cada membro, calculado pelo banco
  // (clube_mesa_descontos, a regra única) e só quando o caixa não lançou outro desconto (H173: o do caixa só entra se for
  // maior, e então substitui). Soma com o prêmio, como na loja online. Na divisão, cada linha vai já com o desconto dela (RC-20 §5b).
  const clubeDaMesaCentavos = online ? 0 : marcarClubeDaMesa(linhas, l.clubeDaMesa);
  // M1 da revisão do PR 408: a linha do prêmio fica marcada; na divisão ela e o desconto dela saem da partilha.
  const desconto: DescontoDaConta | null = online
    ? itensCentavos > 0 && online.desconto + online.resgate > 0
      ? { tipo: "valor", centavos: online.desconto + online.resgate, motivo: motivoOnline(online), autorizadoPor: "Loja online (sistema)" }
      : null
    : premioCentavos + clubeDaMesaCentavos > 0
      ? {
          tipo: "valor",
          centavos: premioCentavos + clubeDaMesaCentavos,
          motivo: [...(clubeDaMesaCentavos > 0 ? [MOTIVO_DO_CLUBE_NA_MESA] : []), ...(premioCentavos > 0 ? ["Prêmio do Clube E-MOTION (pontos)"] : [])].join(" e "),
          autorizadoPor: "Clube E-MOTION",
        }
      : descontoDoGravado(l.descontoGravado, l.pessoaDoConvenio, linhas, itensCentavos);
  const entregaCentavos = online && itensCentavos > 0 ? online.entrega : 0;
  const base = itensCentavos - (desconto?.centavos ?? 0);
  const servicoCentavos = parteEmCentavos(base, p.servico_porcento);
  const totalCentavos = base + servicoCentavos + entregaCentavos;
  const pagoCentavos = pagamentos.filter((x) => !x.estorno).reduce((t, x) => t + x.valorCentavos, 0);
  if (desconto?.tipo === "convenio") {
    // O que ainda pode ir para a fatura da empresa: os itens do convênio com o desconto, menos o que já foi na fatura.
    const naFatura = pagamentos.filter((x) => !x.estorno && x.forma === "fatura_empresa").reduce((t, x) => t + x.valorCentavos, 0);
    desconto.convenio.faturaDisponivelCentavos =
      desconto.convenio.quemPaga === "empresa" ? Math.max(0, Math.min(desconto.convenio.elegivelCentavos - desconto.centavos - naFatura, totalCentavos - pagoCentavos)) : 0;
  }
  const porPagador = partesPorPagador(linhas, l.divisao, desconto?.centavos ?? 0, servicoCentavos, pagamentos);
  return {
    pedidoId: p.id,
    rotulo: rotuloDoPedido({ tipo_pedido: p.tipo, mesa: p.mesa, nome: p.nome, pedido_id: p.id }, l.mesas),
    linhas,
    itensCentavos,
    desconto,
    clubeDaMesaCentavos,
    servicoPorcento: p.servico_porcento,
    servicoCentavos,
    entregaCentavos,
    totalCentavos,
    pagoCentavos,
    saldoCentavos: totalCentavos - pagoCentavos,
    pagamentos,
    quitada: l.quitada,
    entregue: l.entregue,
    naoEnviados: l.naoEnviados,
    fechado: p.fechado,
    contaPedidaEm: l.contaPedidaEm?.toISOString() ?? null,
    pagadores: porPagador.pagadores,
    divisao: l.divisao,
    pagoSemDonoCentavos: porPagador.semDono,
    divisaoParaRevisar: porPagador.revisar,
  };
}

async function divisaoGravada(db: Banco, pedidoId: number): Promise<RegraDeDivisao[] | null> {
  const d = (await sql<{ id: number }>`SELECT id FROM pedido_divisao WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0];
  if (!d) return null;
  const r = await sql<{ item: number | null; modo: RegraDeDivisao["modo"]; pagadores: string[]; pesos: number[] | null }>`
    SELECT pedido_item_id AS item, modo, pagadores, pesos FROM pedido_divisao_regra WHERE divisao_id = ${d.id} ORDER BY id`.execute(db);
  return r.rows.map((x) => ({ itemId: x.item, modo: x.modo, pagadores: x.pagadores, pesos: x.pesos }));
}


/** Os itens dos prêmios do Clube trocados na comanda que valem (sem os desfeitos). */
async function premiosDoPedido(db: Banco, pedidoId: number): Promise<number[]> {
  return (
    await sql<{ id: number }>`SELECT ri.pedido_item_id AS id FROM clube_resgate_item ri WHERE ri.pedido_id = ${pedidoId}
      AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.pedido_item_id = ri.pedido_item_id AND m.tipo = 'resgate_desfeito')`.execute(db)
  ).rows.map((x) => x.id);
}

/** O valor dos prêmios do Clube trocados na comanda que estão na conta (o item enviado, menos o que foi cancelado); marca cada linha. */
function marcarPremios(linhas: LinhaDaConta[], itens: readonly number[]): number {
  for (const l of linhas) if (itens.includes(l.itemId)) l.premioDoClube = true;
  return linhas.filter((l) => l.premioDoClube).reduce((t, l) => t + l.totalCentavos, 0);
}

async function clubeDaMesaDoPedido(db: Banco, pedidoId: number): Promise<ClubeDaMesaNoItem[]> {
  return (await sql<ClubeDaMesaNoItem>`SELECT pedido_item_id AS item, desconto_centavos AS centavos FROM clube_mesa_descontos(${pedidoId})`.execute(db)).rows;
}

/** O desconto do Clube pelo app na mesa nas linhas da conta (parte 5e da 0072): o do banco, item por item; marca cada linha. */
function marcarClubeDaMesa(linhas: LinhaDaConta[], rows: readonly ClubeDaMesaNoItem[]): number {
  if (!rows.length) return 0;
  const porItem = new Map(rows.map((x) => [x.item, x.centavos]));
  let total = 0;
  for (const l of linhas) {
    const c = porItem.get(l.itemId);
    if (!c || l.premioDoClube) continue;
    l.clubeDescontoCentavos = Math.min(c, l.totalCentavos);
    total += l.clubeDescontoCentavos;
  }
  return total;
}

// ---------------------------------------------------------------- o desconto da conta item por item (nota fiscal)

/**
 * O desconto da conta item por item, para a nota fiscal (resposta do contador ao responsável, 25/12/2026: "O desconto do
 * Clube e o prêmio trocado por pontos aparecem na nota fiscal como desconto no item? Sim!"; decisão 0048, H10). Cada desconto
 * vai no item a que pertence; o da conta inteira é repartido entre os itens (`descontoNosItens`, em centavos inteiros):
 * - comanda e mesa: o prêmio do Clube trocado por pontos, na linha do prêmio (o valor dela inteiro); o desconto do Clube pelo
 *   app na mesa, nas linhas do membro (o de cada linha, calculado pelo banco); a cortesia, nos itens da cortesia; o convênio,
 *   nos itens do convênio; o desconto do caixa (porcentagem ou valor) e o de funcionário, na conta inteira;
 * - loja online: o prêmio, na linha do prêmio; o presente do Clube, no item em que o banco o pôs (clube_presente_item_do_pedido,
 *   migração 0117); o desconto do Clube, nos itens das categorias da versão gravada no pedido (sem eles, na conta inteira); o
 *   convênio, nos itens do convênio; o de funcionário, na conta inteira (o que passar dos produtos, porque ele vale também
 *   sobre a entrega, fica fora dos itens).
 * A soma é sempre o desconto da conta (senão, erro: nunca uma nota com valores que não fecham).
 */
export async function descontoDaContaNosItens(db: Banco, pedidoId: number, conta: ContaNoCaixa): Promise<DescontoNosItens> {
  const total = conta.desconto?.centavos ?? 0;
  const partes = total > 0 ? await partesDoDescontoNaNota(db, pedidoId, conta) : [];
  const soma = partes.reduce((t, p) => t + p.centavos, 0);
  // Nunca uma nota com valores que não fecham: o worker registra a falha (e alerta depois de 5) e o "Emitir de novo" responde
  // com a mensagem, sem erro do sistema.
  if (soma !== total)
    throw new ErroDeRegra("conflito", `O desconto da conta do pedido ${pedidoId} (${reais(total)}) não fecha com o desconto dos itens (${reais(soma)}): a nota não foi montada. Confira os descontos da conta.`);
  return descontoNosItens(conta.linhas, partes);
}

/** As partes do desconto da conta, cada uma com os itens a que pertence (nulo: a conta inteira). */
async function partesDoDescontoNaNota(db: Banco, pedidoId: number, conta: ContaNoCaixa): Promise<ParteDoDescontoNaNota[]> {
  const linhaInteira = (l: LinhaDaConta) => ({ itemId: l.itemId, baseCentavos: l.totalCentavos });
  const online = (
    await sql<{ id: number; desconto: number; tipo: string | null; resgate: number }>`
      SELECT id, desconto_centavos AS desconto, desconto_tipo AS tipo, resgate_centavos AS resgate
      FROM loja_pedido WHERE pedido_id = ${pedidoId}`.execute(db)
  ).rows[0];
  if (online) {
    // O prêmio da loja online: a linha do item do prêmio (clube_resgate_item), como na comanda.
    const premios = new Set(
      (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows.map((x) => x.id),
    );
    const pagas = conta.linhas.filter((l) => !premios.has(l.itemId));
    const partes: ParteDoDescontoNaNota[] = [];
    if (online.resgate > 0) partes.push({ centavos: online.resgate, itens: conta.linhas.filter((l) => premios.has(l.itemId)).map(linhaInteira) });
    if (online.desconto > 0) {
      let itens: ParteDoDescontoNaNota["itens"];
      if (online.tipo === "presente") {
        itens = (await sql<{ item: number }>`SELECT pedido_item_id AS item FROM clube_presente_item_do_pedido(${pedidoId})`.execute(db)).rows.flatMap((x) => {
          const l = conta.linhas.find((y) => y.itemId === x.item);
          return l ? [linhaInteira(l)] : [];
        });
      } else if (online.tipo === "clube") {
        // Os itens que entraram no desconto, gravados pelo banco no "Pagar" (migração 0117): nunca a categoria de agora do
        // produto (trocar a categoria depois mudaria o item na nota emitida de novo). Pedido de antes da 0117, sem o registro:
        // os itens pagos, sem olhar a categoria (determinístico: a mesma nota sempre).
        const doClube = new Set(
          (await sql<{ item: number }>`SELECT pedido_item_id AS item FROM loja_pedido_clube_item WHERE loja_pedido_id = ${online.id}`.execute(db)).rows.map((x) => x.item),
        );
        itens = (doClube.size > 0 ? pagas.filter((l) => doClube.has(l.itemId)) : pagas).map(linhaInteira);
      } else if (online.tipo === "convenio") itens = await itensDoConvenioNaNota(db, pedidoId, conta.linhas);
      else itens = pagas.map(linhaInteira);
      partes.push({ centavos: online.desconto, itens });
    }
    return partes;
  }
  // Comanda e mesa: o Clube (prêmio e desconto pelo app na mesa) não soma com outro desconto (H100 e H173).
  // Vale o valor, não a marca: um prêmio de preço zero não é desconto (e não tira o desconto do caixa da nota).
  const premio = conta.linhas.filter((l) => l.premioDoClube && l.totalCentavos > 0);
  const clube = conta.linhas.filter((l) => !l.premioDoClube && (l.clubeDescontoCentavos ?? 0) > 0);
  if (premio.length > 0 || clube.length > 0)
    return [
      ...(premio.length ? [{ centavos: premio.reduce((t, l) => t + l.totalCentavos, 0), itens: premio.map(linhaInteira) }] : []),
      ...(clube.length ? [{ centavos: clube.reduce((t, l) => t + l.clubeDescontoCentavos!, 0), itens: clube.map((l) => ({ itemId: l.itemId, baseCentavos: l.clubeDescontoCentavos! })) }] : []),
    ];
  const d = conta.desconto!;
  if (d.tipo === "cortesia")
    return [
      {
        centavos: d.centavos,
        itens: d.itens.flatMap((x) => {
          const l = conta.linhas.find((y) => y.itemId === x.itemId);
          return l ? [{ itemId: l.itemId, baseCentavos: l.unitarioCentavos * Math.min(x.quantidade, l.quantidade) }] : [];
        }),
      },
    ];
  if (d.tipo === "convenio") return [{ centavos: d.centavos, itens: await itensDoConvenioNaNota(db, pedidoId, conta.linhas) }];
  return [{ centavos: d.centavos, itens: null }];
}

/** Os itens do convênio (os que valiam quando ele entrou; decisão 0047), com o valor de cada um que conta no desconto. */
async function itensDoConvenioNaNota(db: Banco, pedidoId: number, linhas: LinhaDaConta[]): Promise<ParteDoDescontoNaNota["itens"]> {
  const d = (
    await sql<{ itens: { itemId: number; quantidade: number }[] | null }>`
      SELECT itens FROM pedido_desconto WHERE pedido_id = ${pedidoId} AND tipo = 'convenio' ORDER BY id DESC LIMIT 1`.execute(db)
  ).rows[0];
  return (d?.itens ?? []).flatMap((x) => {
    const l = linhas.find((y) => y.itemId === x.itemId);
    return l ? [{ itemId: l.itemId, baseCentavos: l.unitarioCentavos * Math.min(x.quantidade, l.quantidade) }] : [];
  });
}

/** O SELECT do desconto gravado (o mesmo para um pedido e, com DISTINCT ON, para vários). */
const COLUNAS_DO_DESCONTO = sql`d.tipo, d.porcento, d.valor_centavos AS valor, d.itens, d.motivo, u.nome AS autorizou,
  cv.convenio_id, cv.versao, cv.empresa, cv.quem_paga, d.convenio_pessoa_id AS pessoa_id, d.em`;
const ORIGEM_DO_DESCONTO = sql`pedido_desconto d JOIN usuario u ON u.id = d.autorizado_por LEFT JOIN convenio_versao cv ON cv.id = d.convenio_versao_id`;

async function descontoGravadoDoPedido(db: Banco, pedidoId: number): Promise<DescontoGravado | undefined> {
  return (await sql<DescontoGravado>`SELECT ${COLUNAS_DO_DESCONTO} FROM ${ORIGEM_DO_DESCONTO} WHERE d.pedido_id = ${pedidoId} ORDER BY d.id DESC LIMIT 1`.execute(db)).rows[0];
}

/** O nome da pessoa do convênio quando ele entrou na conta (numa consulta à parte: a mesa, no papel da loja, não lê a lista). */
async function pessoaDoConvenio(db: Banco, d: DescontoGravado): Promise<string | null> {
  return (
    (await sql<{ nome: string }>`SELECT pv.nome FROM convenio_pessoa_versao pv WHERE pv.pessoa_id = ${d.pessoa_id} AND pv.em <= ${d.em} ORDER BY pv.id DESC LIMIT 1`.execute(db)).rows[0]
      ?.nome ?? null
  );
}

/** O desconto do caixa (ou de funcionário, ou o convênio) gravado, sobre a conta de agora; "nenhum" ou nada: sem desconto. */
function descontoDoGravado(d: DescontoGravado | undefined, pessoa: string | null, linhas: LinhaDaConta[], itens: number): DescontoDaConta | null {
  if (!d || d.tipo === "nenhum") return null;
  if (d.tipo === "convenio") {
    // Convênio (decisão 0047): só sobre os itens que valiam quando entrou (item cancelado depois deixa de contar).
    let elegivel = 0;
    for (const x of d.itens ?? []) {
      const l = linhas.find((y) => y.itemId === x.itemId);
      if (l) elegivel += l.unitarioCentavos * Math.min(x.quantidade, l.quantidade);
    }
    const regra = d.porcento !== null ? { tipo: "porcento" as const, porcento: d.porcento } : { tipo: "valor" as const, valorCentavos: d.valor! };
    return {
      tipo: "convenio",
      porcento: d.porcento,
      valorFixoCentavos: d.valor,
      centavos: Math.min(itens, descontoDoConvenio(elegivel, regra)),
      motivo: d.motivo,
      autorizadoPor: d.autorizou,
      convenio: {
        id: d.convenio_id!,
        versao: d.versao!,
        empresa: d.empresa!,
        pessoa: pessoa ?? "",
        pessoaId: d.pessoa_id!,
        quemPaga: d.quem_paga!,
        elegivelCentavos: elegivel,
        faturaDisponivelCentavos: 0,
      },
    };
  }
  return montarDesconto(d.tipo as "porcento" | "valor" | "cortesia" | "funcionario", { porcento: d.porcento, valor: d.valor, itens: d.itens }, linhas, itens, d.motivo, d.autorizou);
}

/** O valor do desconto sobre a conta de agora (nunca mais do que os itens). */
function montarDesconto(
  tipo: "porcento" | "valor" | "cortesia" | "funcionario",
  v: { porcento: number | null; valor: number | null; itens: { itemId: number; quantidade: number }[] | null },
  linhas: LinhaDaConta[],
  itens: number,
  motivoTexto: string,
  autorizadoPor: string,
): DescontoDaConta {
  if (tipo === "porcento" || tipo === "funcionario") return { tipo, porcento: v.porcento!, centavos: Math.min(itens, parteEmCentavos(itens, v.porcento!)), motivo: motivoTexto, autorizadoPor };
  if (tipo === "valor") return { tipo, centavos: Math.min(itens, v.valor!), motivo: motivoTexto, autorizadoPor };
  // Cortesia: só o que ainda está na conta (item cancelado depois deixa de contar).
  let c = 0;
  for (const x of v.itens ?? []) {
    const l = linhas.find((y) => y.itemId === x.itemId);
    if (l) c += l.unitarioCentavos * Math.min(x.quantidade, l.quantidade);
  }
  return { tipo, itens: v.itens ?? [], centavos: Math.min(itens, c), motivo: motivoTexto, autorizadoPor };
}

type PagamentoLido = {
  id: number;
  forma: FormaDePagamento;
  bandeira: string | null;
  comprovante: string | null;
  valor: number;
  recebido: number | null;
  por: string;
  em: Date;
  e_motivo: string | null;
  e_autorizou: string | null;
  e_por: string | null;
  e_em: Date | null;
  pagador: string | null;
  pix_cobranca_id: number | null;
  loja_pagamento_id: number | null;
};
/** Os pagamentos da conta, com o estorno de cada um (o mesmo SELECT para um pedido e para vários). */
const COLUNAS_DOS_PAGAMENTOS = sql`p.id, p.forma, p.pix_cobranca_id, p.loja_pagamento_id, p.bandeira, p.comprovante, p.valor_centavos AS valor, p.recebido_centavos AS recebido,
  coalesce(u.nome, CASE WHEN p.loja_pagamento_id IS NOT NULL THEN ${AUTOR_DO_PAGAMENTO_ONLINE}
    WHEN p.loja_pedido_id IS NOT NULL THEN ${AUTOR_DA_FATURA_ONLINE} ELSE ${AUTOR_DO_PROVEDOR_PIX} END) AS por, p.em, p.pagador,
  e.motivo AS e_motivo, ua.nome AS e_autorizou, ue.nome AS e_por, e.em AS e_em`;
// Sem pessoa: o Pago veio do provedor Pix (decisão 0043), da loja online (0057) ou é a fatura da empresa lançada pela loja
// online (0059).
const ORIGEM_DOS_PAGAMENTOS = sql`pedido_pagamento p LEFT JOIN usuario u ON u.id = p.por
  LEFT JOIN pedido_pagamento_estorno e ON e.pagamento_id = p.id
  LEFT JOIN usuario ua ON ua.id = e.autorizado_por
  LEFT JOIN usuario ue ON ue.id = e.por`;

const pagamentoDaConta = (x: PagamentoLido): PagamentoDaConta => ({
  id: x.id,
  forma: x.forma,
  bandeira: x.bandeira,
  comprovante: x.comprovante,
  valorCentavos: x.valor,
  trocoCentavos: x.recebido === null ? 0 : x.recebido - x.valor,
  por: x.por,
  em: x.em.toISOString(),
  estorno: x.e_em ? { motivo: x.e_motivo!, autorizadoPor: x.e_autorizou!, por: x.e_por!, em: x.e_em.toISOString() } : null,
  pagador: x.pagador,
  ...(x.pix_cobranca_id === null && x.loja_pagamento_id === null ? {} : { doBanco: true }),
});

async function pagamentosDoPedido(db: Banco, pedidoId: number): Promise<PagamentoDaConta[]> {
  return (await sql<PagamentoLido>`SELECT ${COLUNAS_DOS_PAGAMENTOS} FROM ${ORIGEM_DOS_PAGAMENTOS} WHERE p.pedido_id = ${pedidoId} ORDER BY p.id`.execute(db)).rows.map(pagamentoDaConta);
}

/** Toda parte enviada que ainda tem item valendo já foi entregue (marcada ou pelas retiradas). */
async function tudoEntregue(db: Banco, pedidoId: number): Promise<boolean> {
  // Pedido de entrega da loja online (E29, decisão 0073, H3): o Entregue é o do motoboy, na porta do cliente. O Entregue do
  // atendente nesse pedido quer dizer "levei ao caixa" e não fecha nada.
  const entrega = (
    await sql<EntregaOnline>`
      SELECT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = ${pedidoId} AND o.receber = 'entrega') AS entrega,
        EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'entregue' WHERE e.pedido_id = ${pedidoId}) AS entregue`.execute(db)
  ).rows[0]!;
  if (entrega.entrega) return entrega.entregue;
  const comItem = (await sql<{ id: number }>`SELECT DISTINCT r.id FROM ${RODADAS_COM_ITEM} WHERE r.pedido_id = ${pedidoId} AND ${RODADA_COM_ITEM}`.execute(db)).rows.map((x) => x.id);
  return entregueDe(entrega, comItem, comItem.length === 0 ? new Map() : await entregasDoPedido(db, pedidoId));
}

type EntregaOnline = { entrega: boolean; entregue: boolean };
/** As rodadas enviadas que ainda têm item valendo (o mesmo para um pedido e para vários). */
const RODADAS_COM_ITEM = sql`pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id`;
const RODADA_COM_ITEM = sql`r.estado = 'enviada' AND i.unitario_centavos IS NOT NULL
  AND i.quantidade > coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)`;

/** A regra do Entregue: o pedido de entrega, pelo motoboy; os outros, toda rodada com item valendo entregue (nenhuma: sim). */
function entregueDe(entrega: EntregaOnline, comItem: readonly number[], entregas: ReadonlyMap<number, EntregaDaRodada>): boolean {
  if (entrega.entrega) return entrega.entregue;
  if (comItem.length === 0) return true;
  return comItem.every((r) => entregas.get(r)?.entregue === true);
}

/** A conta para o caixa (tela Receber). */
export async function verConta(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(z.object({ pedidoId: id("Pedido") }).strict(), dados);
  const p = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${d.pedidoId}`.execute(db)).rows[0];
  if (!p || p.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  return calcularConta(db, d.pedidoId, { comNota: true });
}

/**
 * As contas de vários pedidos de uma vez (o painel do caixa; G4 do teste de carga de 25/12/2026): as mesmas de
 * `calcularConta`, campo a campo e centavo a centavo (a mesma regra, `montarConta`, e os mesmos SELECTs, só que para a lista),
 * em umas 16 consultas, quantos forem os pedidos. Sem a nota fiscal e sempre com o nome da pessoa do convênio (o caixa, na
 * gestão). Pedido que não existe fica fora do resultado. O teste caixa-painel-lote confere contra `calcularConta`.
 */
export async function calcularContas(db: Banco, pedidoIds: readonly number[]): Promise<Map<number, ContaNoCaixa>> {
  if (pedidoIds.length === 0) return new Map();
  return numaFotoSo(db, async (foto) => (await contasEmLote(foto, pedidoIds)).contas);
}

/**
 * Lê tudo numa foto só do banco (REPEATABLE READ, só leitura): as ~16 consultas do lote veem o mesmo momento, e um
 * pagamento gravado no meio não aparece numa consulta e falta na outra. Dentro de uma transação de quem chama, usa a dela.
 */
function numaFotoSo<T>(db: Banco, fn: (foto: Banco) => Promise<T>): Promise<T> {
  if (db.isTransaction) return fn(db);
  return db.transaction().setIsolationLevel("repeatable read").setAccessMode("read only").execute(fn);
}

/** Agrupa as linhas lidas pelo pedido, na ordem em que vieram. */
function porPedido<T extends { pedido: number }>(rows: readonly T[]): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const r of rows) {
    const l = m.get(r.pedido);
    if (l) l.push(r);
    else m.set(r.pedido, [r]);
  }
  return m;
}

async function contasEmLote(db: Banco, pedidoIds: readonly number[]): Promise<{ contas: Map<number, ContaNoCaixa>; entregas: Map<number, Map<number, EntregaDaRodada>> }> {
  const ids = [...new Set(pedidoIds)];
  if (ids.length === 0) return { contas: new Map(), entregas: new Map() };
  const lista = sql`ANY(${ids}::int[])`;
  const pedidos = (
    await sql<PedidoDaConta>`
      SELECT p.id, p.unidade_id, p.tipo, p.mesa, p.nome, p.servico_porcento,
        EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AS fechado
      FROM pedido p WHERE p.id = ${lista}`.execute(db)
  ).rows;
  const linhas = porPedido(
    (await sql<LinhaLida & { pedido: number }>`SELECT r.pedido_id AS pedido, ${COLUNAS_DAS_LINHAS} FROM ${ORIGEM_DAS_LINHAS}
      WHERE r.pedido_id = ${lista} AND ${LINHA_VALE} ORDER BY r.pedido_id, r.numero, i.id`.execute(db)).rows,
  );
  const online = new Map(
    (
      await sql<OnlineDaConta & { pedido: number }>`
        SELECT pedido_id AS pedido, desconto_centavos AS desconto, desconto_tipo AS tipo, taxa_entrega_centavos AS entrega, resgate_centavos AS resgate
        FROM loja_pedido WHERE pedido_id = ${lista}`.execute(db)
    ).rows.map((o) => [o.pedido, o]),
  );
  // O Clube e o desconto do caixa: só os pedidos que não são online (como em calcularConta).
  const daLoja = ids.filter((x) => !online.has(x));
  const premios = porPedido(
    daLoja.length === 0
      ? []
      : (
          await sql<{ pedido: number; id: number }>`SELECT ri.pedido_id AS pedido, ri.pedido_item_id AS id FROM clube_resgate_item ri WHERE ri.pedido_id = ANY(${daLoja}::int[])
            AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.pedido_item_id = ri.pedido_item_id AND m.tipo = 'resgate_desfeito')`.execute(db)
        ).rows,
  );
  // A regra do Clube na mesa é a do banco (clube_mesa_descontos), pedido por pedido, numa consulta só.
  const clubeDaMesa = porPedido(
    daLoja.length === 0
      ? []
      : (
          await sql<ClubeDaMesaNoItem & { pedido: number }>`SELECT x.id AS pedido, d.pedido_item_id AS item, d.desconto_centavos AS centavos
            FROM unnest(${daLoja}::int[]) AS x(id) CROSS JOIN LATERAL clube_mesa_descontos(x.id) d`.execute(db)
        ).rows,
  );
  const descontos = new Map(
    (daLoja.length === 0
      ? []
      : (
          await sql<DescontoGravado & { pedido: number }>`SELECT DISTINCT ON (d.pedido_id) d.pedido_id AS pedido, ${COLUNAS_DO_DESCONTO} FROM ${ORIGEM_DO_DESCONTO}
            WHERE d.pedido_id = ANY(${daLoja}::int[]) ORDER BY d.pedido_id, d.id DESC`.execute(db)
        ).rows
    ).map((d) => [d.pedido, d]),
  );
  // O nome da pessoa de cada convênio, com a mesma comparação de horário de pessoaDoConvenio (o horário do desconto vai
  // como parâmetro, igual ao de um pedido só).
  const convenios = [...descontos.values()].filter((d) => d.tipo === "convenio");
  const pessoas = new Map<number, string | null>();
  if (convenios.length > 0) {
    const r = await sql<{ ordem: string; nome: string | null }>`
      SELECT x.ordem::text AS ordem,
        (SELECT pv.nome FROM convenio_pessoa_versao pv WHERE pv.pessoa_id = x.pessoa AND pv.em <= x.em ORDER BY pv.id DESC LIMIT 1) AS nome
      FROM unnest(${convenios.map((d) => d.pessoa_id)}::int[], ${convenios.map((d) => d.em)}::timestamptz[]) WITH ORDINALITY AS x(pessoa, em, ordem)`.execute(db);
    for (const x of r.rows) pessoas.set(convenios[Number(x.ordem) - 1]!.pedido, x.nome);
  }
  const pagamentos = porPedido(
    (await sql<PagamentoLido & { pedido: number }>`SELECT p.pedido_id AS pedido, ${COLUNAS_DOS_PAGAMENTOS} FROM ${ORIGEM_DOS_PAGAMENTOS}
      WHERE p.pedido_id = ${lista} ORDER BY p.pedido_id, p.id`.execute(db)).rows,
  );
  const naoEnviados = new Map(
    (
      await sql<{ pedido: number; n: string }>`SELECT r.pedido_id AS pedido, count(*)::text AS n FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
        WHERE r.pedido_id = ${lista} AND r.estado <> 'enviada' AND i.removido_em IS NULL GROUP BY r.pedido_id`.execute(db)
    ).rows.map((x) => [x.pedido, Number(x.n)]),
  );
  const pedidas = new Map(
    (await sql<{ pedido: number; em: Date }>`SELECT DISTINCT ON (pedido_id) pedido_id AS pedido, em FROM pedido_conta_pedida WHERE pedido_id = ${lista} ORDER BY pedido_id, id DESC`.execute(db)).rows.map(
      (x) => [x.pedido, x.em],
    ),
  );
  const divisoes = (await sql<{ pedido: number; id: number }>`SELECT DISTINCT ON (pedido_id) pedido_id AS pedido, id FROM pedido_divisao WHERE pedido_id = ${lista} ORDER BY pedido_id, id DESC`.execute(db)).rows;
  const regras = new Map<number, RegraDeDivisao[]>(divisoes.map((d) => [d.pedido, []]));
  if (divisoes.length > 0) {
    const pedidoDaDivisao = new Map(divisoes.map((d) => [d.id, d.pedido]));
    const r = await sql<{ divisao: number; item: number | null; modo: RegraDeDivisao["modo"]; pagadores: string[]; pesos: number[] | null }>`
      SELECT divisao_id AS divisao, pedido_item_id AS item, modo, pagadores, pesos FROM pedido_divisao_regra WHERE divisao_id = ANY(${divisoes.map((d) => d.id)}::int[]) ORDER BY id`.execute(db);
    for (const x of r.rows) regras.get(pedidoDaDivisao.get(x.divisao)!)!.push({ itemId: x.item, modo: x.modo, pagadores: x.pagadores, pesos: x.pesos });
  }
  const mesas = new Map<number, Map<string, string>>();
  for (const u of new Set(pedidos.map((p) => p.unidade_id))) mesas.set(u, await nomesDasMesas(db, u));
  const quitadas = new Set(
    (
      await sql<{ pedido: number; tipo: string }>`SELECT DISTINCT ON (pedido_id) pedido_id AS pedido, tipo FROM pedido_conta_evento WHERE pedido_id = ${lista} ORDER BY pedido_id, id DESC`.execute(db)
    ).rows
      .filter((x) => x.tipo === "quitada")
      .map((x) => x.pedido),
  );
  const entregaOnline = new Map(
    (
      await sql<EntregaOnline & { pedido: number }>`
        SELECT x.id AS pedido, EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = x.id AND o.receber = 'entrega') AS entrega,
          EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento ev ON ev.entrega_id = e.id AND ev.tipo = 'entregue' WHERE e.pedido_id = x.id) AS entregue
        FROM unnest(${ids}::int[]) AS x(id)`.execute(db)
    ).rows.map((x) => [x.pedido, x]),
  );
  const comItem = porPedido((await sql<{ pedido: number; id: number }>`SELECT DISTINCT r.pedido_id AS pedido, r.id FROM ${RODADAS_COM_ITEM} WHERE r.pedido_id = ${lista} AND ${RODADA_COM_ITEM}`.execute(db)).rows);
  const entregas = await entregasDosPedidos(db, ids);
  const contas = new Map<number, ContaNoCaixa>();
  for (const p of pedidos) {
    const sem = new Map<number, EntregaDaRodada>();
    contas.set(
      p.id,
      montarConta({
        pedido: p,
        linhas: (linhas.get(p.id) ?? []).map(linhaDaConta),
        online: online.get(p.id),
        premios: (premios.get(p.id) ?? []).map((x) => x.id),
        clubeDaMesa: clubeDaMesa.get(p.id) ?? [],
        descontoGravado: descontos.get(p.id),
        pessoaDoConvenio: pessoas.get(p.id) ?? null,
        pagamentos: (pagamentos.get(p.id) ?? []).map(pagamentoDaConta),
        naoEnviados: naoEnviados.get(p.id) ?? 0,
        contaPedidaEm: pedidas.get(p.id) ?? null,
        divisao: regras.get(p.id) ?? null,
        mesas: mesas.get(p.unidade_id)!,
        quitada: quitadas.has(p.id),
        entregue: entregueDe(entregaOnline.get(p.id)!, (comItem.get(p.id) ?? []).map((x) => x.id), entregas.get(p.id) ?? sem),
      }),
    );
  }
  return { contas, entregas };
}

/**
 * Painel de contas do caixa (RC-13 §2): pedidos abertos da loja com a situação. Os que esperam
 * pagamento há mais tempo vêm primeiro; depois os em atendimento.
 * As contas vêm todas de uma vez (`contasEmLote`, G4): umas 16 consultas, com 1 ou com 300 contas abertas, numa foto só do
 * banco (REPEATABLE READ, só leitura).
 */
export async function painelDeContas(db: Banco, ator: Ator | null): Promise<ContaNoPainel[]> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  // Os pedidos abertos e as contas deles na mesma foto do banco; o fechamento (abaixo) fica fora, na transação dele.
  const { abertos, lote } = await numaFotoSo(db, async (foto) => {
    const abertos = (
      await sql<{ id: number; tipo: "mesa" | "balcao" | "retirada"; aberto_em: Date }>`
        SELECT p.id, p.tipo, p.aberto_em FROM pedido p
        WHERE p.unidade_id = ${quem.unidadeId} AND p.canal = 'loja'
          AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
          AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.estado = 'enviada')
          -- O pedido do totem (canal loja, decisão 0066) é pago antes, pelo provedor: o caixa não o recebe, como o online.
          AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id)
        ORDER BY p.id LIMIT 300`.execute(foto)
    ).rows;
    return {
      abertos,
      lote: await contasEmLote(
        foto,
        abertos.map((a) => a.id),
      ),
    };
  });
  const saida: ContaNoPainel[] = [];
  for (const a of abertos) {
    let c = lote.contas.get(a.id);
    if (!c) continue;
    let entregueEm = c.entregue ? ultimaDasEntregas(lote.entregas.get(a.id)) : null;
    if (c.quitada && c.entregue) {
      // Pago e entregue que ficou aberto (queda entre gravar e fechar): fecha agora.
      if (await tentarFecharPedido(db, a.id, quem.usuarioId, "pagamento.marcar_pago")) continue;
      // Não fechou (mudou entre a leitura e o fechamento): a conta e a entrega lidas de novo, como antes.
      c = await calcularConta(db, a.id);
      entregueEm = c.entregue ? await ultimaEntrega(db, a.id) : null;
    }
    const situacao = c.quitada ? "pago_aguardando_entrega" : c.contaPedidaEm ? "conta_pedida" : c.entregue ? "aguardando_pagamento" : "em_atendimento";
    const desde = situacao === "conta_pedida" ? c.contaPedidaEm : situacao === "aguardando_pagamento" ? entregueEm : null;
    saida.push({ pedidoId: a.id, rotulo: c.rotulo, tipo: a.tipo, situacao, totalCentavos: c.totalCentavos, saldoCentavos: c.saldoCentavos, abertoEm: a.aberto_em.toISOString(), esperandoDesde: desde });
  }
  const peso = { conta_pedida: 0, aguardando_pagamento: 0, em_atendimento: 1, pago_aguardando_entrega: 2 } as const;
  return saida.sort(
    (x, y) => peso[x.situacao] - peso[y.situacao] || (x.esperandoDesde ?? x.abertoEm).localeCompare(y.esperandoDesde ?? y.abertoEm) || x.pedidoId - y.pedidoId,
  );
}

export async function ultimaEntrega(db: Banco, pedidoId: number): Promise<string | null> {
  return ultimaDasEntregas(await entregasDoPedido(db, pedidoId));
}

/** A hora da última rodada entregue (nula: nenhuma). */
function ultimaDasEntregas(entregas: ReadonlyMap<number, EntregaDaRodada> | undefined): string | null {
  let ultima: string | null = null;
  for (const e of entregas?.values() ?? []) if (e.entregueEm && (!ultima || e.entregueEm > ultima)) ultima = e.entregueEm;
  return ultima;
}

/** Alguma parte do pedido já foi enviada à cozinha (mesmo que tudo tenha sido cancelado depois). */
async function houveEnvio(db: Banco, pedidoId: number): Promise<boolean> {
  return (await sql`SELECT 1 FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' LIMIT 1`.execute(db)).rows.length > 0;
}

// ---------------------------------------------------------------- pedir a conta

/** "Pedir a conta" no aparelho do atendente: a mesa aparece destacada no caixa. Repetir não duplica. */
export async function pedirConta(db: Banco, ator: Ator | null, dados: unknown): Promise<{ pedidoId: number }> {
  const quem = await daUnidade(db, ator, "pedidos.lancar");
  const d = validar(z.object({ pedidoId: id("Pedido") }).strict(), dados);
  await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery é pago online.");
    if ((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${d.pedidoId}`.execute(trx)).rows.length) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (await contaQuitada(trx, d.pedidoId)) return;
    // Já pedida e nada foi enviado depois: não grava de novo.
    const ja = await sql`SELECT 1 FROM pedido_conta_pedida c WHERE c.pedido_id = ${d.pedidoId}
      AND NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = c.pedido_id AND r.enviada_em > c.em)`.execute(trx);
    if (ja.rows.length) return;
    await sql`INSERT INTO pedido_conta_pedida (pedido_id, por) VALUES (${d.pedidoId}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "pedidos.lancar", resultado: "permitido", alvoTipo: "pedido", alvoId: d.pedidoId, detalhes: { operacao: "pedir_conta" }, ip: quem.ip });
  });
  return { pedidoId: d.pedidoId };
}

// ---------------------------------------------------------------- receber

const esquemaReceber = z
  .object({
    pedidoId: id("Pedido"),
    forma: z.enum(FORMAS_DE_PAGAMENTO, { error: "Escolha a forma de pagamento." }),
    valorCentavos: centavos("Valor"),
    recebidoCentavos: centavos("Valor recebido").optional(),
    bandeira: z
      .string()
      .transform((s) => s.trim())
      .pipe(z.string().min(2, "Escolha a bandeira.").max(30, "Bandeira inválida."))
      .refine((v) => !/\p{Cc}/u.test(v), "Bandeira inválida.")
      .optional(),
    comprovante: z
      .string()
      .transform((s) => s.trim())
      .pipe(z.string().regex(/^[0-9A-Za-z-]{4,40}$/, "Número do comprovante: de 4 a 40 letras ou números."))
      .optional(),
    // O financeiro digita também o código do celular (decisão 0041, item 9).
    funcionario: z
      .object({ login: z.string(), senha: z.string(), codigo: z.string().max(20, "Código do autenticador inválido.").optional() }, { error: "Identificação do funcionário inválida." })
      .strict()
      .optional(),
    pagador: z
      .string()
      .transform((v) => v.trim())
      .pipe(z.string().min(1).max(40, "Nome de quem paga: no máximo 40 letras."))
      .refine((v) => !/\p{Cc}/u.test(v), "Nome de quem paga inválido.")
      .optional(),
    chave,
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.forma === "dinheiro" && d.recebidoCentavos === undefined) ctx.addIssue({ code: "custom", message: "Informe quanto o cliente deu." });
    if (d.forma !== "dinheiro" && d.recebidoCentavos !== undefined) ctx.addIssue({ code: "custom", message: "Troco só no dinheiro." });
    if (d.recebidoCentavos !== undefined && d.recebidoCentavos < d.valorCentavos) ctx.addIssue({ code: "custom", message: "O cliente deu menos do que o valor a pagar." });
    const maquininha = FORMAS_DA_MAQUININHA.includes(d.forma);
    if (maquininha && (!d.bandeira || !d.comprovante)) ctx.addIssue({ code: "custom", message: "Cartão e vale: escolha a bandeira e digite o número do comprovante." });
    if (!maquininha && d.bandeira !== undefined) ctx.addIssue({ code: "custom", message: "Bandeira só para cartão e vale." });
    if (d.forma === "dinheiro" && d.comprovante !== undefined) ctx.addIssue({ code: "custom", message: "Dinheiro não tem comprovante." });
    if ((d.forma === "conta_funcionario") !== (d.funcionario !== undefined))
      ctx.addIssue({ code: "custom", message: "Conta do funcionário: o próprio funcionário digita o usuário e a senha dele." });
  });

/** A sessão aberta do caixa na unidade (não se recebe sem caixa aberto). */
export async function sessaoDoCaixa(db: Banco, quem: Ator & { unidadeId: number }): Promise<number> {
  const s = await sessaoAbertaDe(db, quem.usuarioId);
  if (!s || s.unidade_id !== quem.unidadeId) throw new ErroDeRegra("conflito", "Abra o caixa antes de receber (Início do turno).");
  return s.id;
}

/**
 * Recebe um pagamento (pode ser parte da conta: pagamento misto). O que quita a conta marca Pago.
 * Nunca mais do que falta; para quitar, nada pode estar marcado sem ir para a cozinha.
 * O pedido é travado ANTES de gravar e o Pago e o fechamento (Pago e Entregue) vão na MESMA transação: o estorno, o
 * cancelamento de item e o Entregue, que travam o pedido antes, nunca entram entre os dois (nunca "pago, entregue e aberto").
 */
export async function receberPagamento(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  const quem = await daUnidade(db, ator, "pagamento.marcar_pago");
  const d = validar(esquemaReceber, dados);
  const repetido = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_pagamento WHERE chave = ${d.chave}`.execute(db)).rows[0];
  if (repetido) {
    if (repetido.por !== quem.usuarioId || repetido.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
    // O primeiro envio pode ter gravado e caído antes de tentar fechar o pedido: tenta de novo.
    await tentarFecharPedido(db, d.pedidoId, quem.usuarioId, "pagamento.marcar_pago");
    return calcularConta(db, d.pedidoId);
  }
  const sessaoId = await sessaoDoCaixa(db, quem);
  const funcionario = d.funcionario
    ? await identificarFuncionario(db, quem, { login: d.funcionario.login, senha: d.funcionario.senha }, { operacao: "conta_funcionario", pedidoId: d.pedidoId }, { codigo: d.funcionario.codigo })
    : null;
  await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    const junto = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_pagamento WHERE chave = ${d.chave}`.execute(trx)).rows[0];
    if (junto) {
      if (junto.por !== quem.usuarioId || junto.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
      // O mesmo toque ao mesmo tempo: o primeiro já gravou (e fechou, se era o caso). Um dado antigo, aberto, fecha agora.
      await fecharPedidoNaTransacao(trx, d.pedidoId, quem.usuarioId, "pagamento.marcar_pago");
      return;
    }
    // Fatura da empresa (convênio, decisão 0047): só com o convênio pago pela empresa na conta, até o que cabe na fatura.
    const convenio = d.forma === "fatura_empresa" ? await conferirFaturaDaEmpresa(trx, d.pedidoId, d.valorCentavos) : null;
    const g = await gravarPagamentoNaConta(trx, {
      pedidoId: d.pedidoId,
      canal: p.canal,
      sessaoId,
      convenio,
      forma: d.forma,
      valorCentavos: d.valorCentavos,
      recebidoCentavos: d.recebidoCentavos ?? null,
      bandeira: d.bandeira ?? null,
      comprovante: d.comprovante ?? null,
      funcionarioId: funcionario?.id ?? null,
      pagador: d.pagador ?? null,
      chave: d.chave,
      autor: { pessoa: quem.usuarioId, ip: quem.ip },
    });
    // Pago e Entregue: o pedido fecha NA MESMA transação do Pago (o mesmo do Entregue, do Pix e do pagar na entrega).
    if (g.quitou) await fecharPedidoNaTransacao(trx, d.pedidoId, quem.usuarioId, "pagamento.marcar_pago");
  }).catch((e: unknown) => {
    throw caixaFechadoNoMeio(e, "receber");
  });
  return calcularConta(db, d.pedidoId);
}

/**
 * O Pago, num lugar só (o caixa e o provedor Pix usam o MESMO caminho; decisão 0043). Chamar dentro da
 * transação, com o pedido já travado. Confere a conta agora (fechada, paga, nada enviado, mais do que falta,
 * a parte de cada um na conta dividida), grava o pagamento, "quitada" se zerou e a auditoria. Toda recusa é
 * ErroDeRegra ANTES de gravar qualquer coisa (a transação continua usável).
 * - Caixa: autor = a pessoa; para quitar, nada pode estar marcado sem ir para a cozinha (recusa).
 * - Provedor: sem pessoa (a cobrança no lugar). O dinheiro já entrou: com item marcado sem enviar, o pagamento
 *   fica gravado e a conta não é dada como paga (o caixa envia ou tira e marca Pago da conta zerada).
 */
export async function gravarPagamentoNaConta(
  trx: Banco,
  x: {
    pedidoId: number;
    canal: string;
    sessaoId: number;
    forma: FormaDePagamento;
    valorCentavos: number;
    recebidoCentavos: number | null;
    bandeira: string | null;
    comprovante: string | null;
    funcionarioId: number | null;
    pagador: string | null;
    chave: string;
    autor: { pessoa: number; ip: string | null } | { pixCobrancaId: number };
    /** Só na forma "fatura da empresa" (convênio): de que convênio e de quem. */
    convenio?: { convenioId: number; pessoaId: number } | null;
  },
): Promise<{ pagamentoId: number; quitou: boolean }> {
  const pessoa = "pessoa" in x.autor ? x.autor.pessoa : null;
  const pixCobrancaId = "pixCobrancaId" in x.autor ? x.autor.pixCobrancaId : null;
  if (x.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery é pago online: o caixa só acompanha.");
  const c = await calcularConta(trx, x.pedidoId);
  if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
  if (c.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga.");
  if (c.linhas.length === 0)
    throw new ErroDeRegra("conflito", (await houveEnvio(trx, x.pedidoId)) ? "Tudo deste pedido foi cancelado: use Marcar Pago (conta zerada)." : "Nada deste pedido foi para a cozinha ainda: não há o que cobrar.");
  if (x.valorCentavos > c.saldoCentavos) throw new ErroDeRegra("conflito", `O valor é maior do que falta pagar (${reais(c.saldoCentavos)}).`);
  if (c.divisao && x.pagador === null) throw new ErroDeRegra("dados_invalidos", "A conta está dividida: diga de quem é este pagamento.");
  let pagador: string | null = null;
  if (x.pagador !== null) {
    const parte = c.pagadores.find((y) => y.pagador.toLowerCase() === x.pagador!.toLowerCase());
    if (!parte) throw new ErroDeRegra("dados_invalidos", `${x.pagador} não está na divisão desta conta.`);
    if (x.valorCentavos > parte.saldoCentavos) throw new ErroDeRegra("conflito", `O valor é maior do que falta para ${x.pagador} (${reais(parte.saldoCentavos)}).`);
    pagador = parte.pagador;
  }
  const zera = x.valorCentavos === c.saldoCentavos;
  if (zera && c.naoEnviados > 0 && pessoa !== null)
    throw new ErroDeRegra("conflito", `Há ${c.naoEnviados} ${c.naoEnviados === 1 ? "item marcado que não foi" : "itens marcados que não foram"} para a cozinha: envie ou tire antes de fechar a conta.`);
  const quita = zera && c.naoEnviados === 0;
  const pg = await sql<{ id: number }>`
    INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, bandeira, comprovante, valor_centavos, recebido_centavos, funcionario_id, pagador, chave, por, pix_cobranca_id,
      convenio_id, convenio_pessoa_id)
    VALUES (${x.pedidoId}, ${x.sessaoId}, ${x.forma}, ${x.bandeira}, ${x.comprovante}, ${x.valorCentavos}, ${x.recebidoCentavos}, ${x.funcionarioId}, ${pagador}, ${x.chave}, ${pessoa}, ${pixCobrancaId},
      ${x.convenio?.convenioId ?? null}, ${x.convenio?.pessoaId ?? null})
    RETURNING id`.execute(trx);
  if (quita)
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por, pix_cobranca_id) VALUES (${x.pedidoId}, 'quitada', ${c.totalCentavos}, ${pessoa}, ${pixCobrancaId})`.execute(trx);
  await auditar(trx, {
    usuarioId: pessoa,
    acao: "pagamento.marcar_pago",
    resultado: "permitido",
    alvoTipo: "pedido",
    alvoId: x.pedidoId,
    detalhes: {
      operacao: pixCobrancaId === null ? "receber" : "receber_pix_do_provedor",
      pagamentoId: pg.rows[0]!.id,
      forma: x.forma,
      valorCentavos: x.valorCentavos,
      recebidoCentavos: x.recebidoCentavos,
      quitou: quita,
      sessaoId: x.sessaoId,
      ...(pixCobrancaId === null ? {} : { pixCobrancaId, itensSemEnviar: zera && !quita ? c.naoEnviados : 0 }),
    },
    ip: "pessoa" in x.autor ? x.autor.ip : null,
  });
  return { pagamentoId: pg.rows[0]!.id, quitou: quita };
}

/** Conta de valor zero (tudo cortesia): o caixa marca Pago sem receber. */
export async function quitarSemValor(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  const quem = await daUnidade(db, ator, "pagamento.marcar_pago");
  const d = validar(z.object({ pedidoId: id("Pedido") }).strict(), dados);
  await sessaoDoCaixa(db, quem);
  await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery é pago online: o caixa só acompanha.");
    const c = await calcularConta(trx, d.pedidoId);
    if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    // Repetido: nada novo; um dado antigo (quitada, entregue e aberto) fecha agora.
    if (c.quitada) {
      await fecharPedidoNaTransacao(trx, d.pedidoId, quem.usuarioId, "pagamento.marcar_pago");
      return;
    }
    if (!(await houveEnvio(trx, d.pedidoId))) throw new ErroDeRegra("conflito", "Nada deste pedido foi para a cozinha ainda: não há o que fechar.");
    if (c.saldoCentavos !== 0) throw new ErroDeRegra("conflito", `Ainda falta pagar ${reais(c.saldoCentavos)}.`);
    if (c.naoEnviados > 0) throw new ErroDeRegra("conflito", "Há itens marcados que não foram para a cozinha: envie ou tire antes de fechar a conta.");
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${d.pedidoId}, 'quitada', ${c.totalCentavos}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "pagamento.marcar_pago", resultado: "permitido", alvoTipo: "pedido", alvoId: d.pedidoId, detalhes: { operacao: "quitar_sem_valor" }, ip: quem.ip });
    // Pago e Entregue: fecha NA MESMA transação do Pago.
    await fecharPedidoNaTransacao(trx, d.pedidoId, quem.usuarioId, "pagamento.marcar_pago");
  });
  return calcularConta(db, d.pedidoId);
}

// ---------------------------------------------------------------- estorno

const esquemaEstorno = z.object({ pagamentoId: id("Pagamento"), motivo, autorizacao: autorizacaoOuCelular }).strict();

/**
 * Estorna um pagamento (o registro fica): motivo e senha do supervisor ou gerente. Se a conta estava
 * paga, volta a ficar em aberto. Dinheiro estornado sai da gaveta de quem estorna. Pedido já fechado
 * não estorna por aqui (reabrir a conta: E18).
 */
export async function estornarPagamento(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  const quem = await daUnidade(db, ator, "pagamento.marcar_pago");
  const d = validar(esquemaEstorno, dados);
  const pg = (
    await sql<{ pedido_id: number; unidade_id: number; online: boolean }>`
      SELECT p.pedido_id, x.unidade_id, (p.loja_pagamento_id IS NOT NULL OR x.canal = 'delivery') AS online
      FROM pedido_pagamento p JOIN pedido x ON x.id = p.pedido_id WHERE p.id = ${d.pagamentoId}`.execute(db)
  ).rows[0];
  if (!pg || pg.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pagamento não encontrado.");
  // Pagamento online (E27, decisão 0057): o dinheiro voltaria pelo caixa sem voltar no provedor. A devolução pela porta
  // do provedor é da parte 2.
  if (pg.online) throw new ErroDeRegra("conflito", "Pagamento online: a devolução é pelo provedor de pagamento, não pelo caixa.");
  if ((await sql`SELECT 1 FROM pedido_pagamento_estorno WHERE pagamento_id = ${d.pagamentoId}`.execute(db)).rows.length) return calcularConta(db, pg.pedido_id);
  const sessaoId = await sessaoDoCaixa(db, quem);
  const autorizou = await conferirQuemAutoriza(db, quem, d.autorizacao, { operacao: "estorno", pagamentoId: d.pagamentoId }, { tipo: "pedido", id: pg.pedido_id });
  await db.transaction().execute(async (trx) => {
    await travar(trx, quem.unidadeId, pg.pedido_id);
    if ((await sql`SELECT 1 FROM pedido_pagamento_estorno WHERE pagamento_id = ${d.pagamentoId}`.execute(trx)).rows.length) return;
    if ((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${pg.pedido_id}`.execute(trx)).rows.length)
      throw new ErroDeRegra("conflito", "Este pedido já foi fechado: o estorno depois de fechado é pela reabertura da conta (E18).");
    const v = (
      await sql<{ valor: number; forma: string; funcionario_id: number | null; convenio_id: number | null }>`
        SELECT valor_centavos AS valor, forma, funcionario_id, convenio_id FROM pedido_pagamento WHERE id = ${d.pagamentoId}`.execute(trx)
    ).rows[0]!;
    // Fatura da empresa: uma coisa por vez no convênio; mês com fatura fechada não recebe estorno (o banco também recusa).
    if (v.convenio_id !== null) await travarMesDoConvenio(trx, v.convenio_id);
    // Conta do funcionário: o estorno tira do saldo dele; não pode ficar negativo (ele já quitou). Mesma
    // trava das quitações (uma coisa por vez na conta dele).
    if (v.funcionario_id !== null) {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`conta_funcionario:${v.funcionario_id}`}))`.execute(trx);
      if ((await saldoDoFuncionario(trx, v.funcionario_id)) - v.valor < 0)
        throw new ErroDeRegra("conflito", "O funcionário já pagou essa compra da conta dele: estorne a quitação antes (E18).");
    }
    // Dinheiro devolvido sai da gaveta de quem estorna: precisa haver (trava a sessão como a sangria).
    if (v.forma === "dinheiro") {
      await sql`SELECT 1 FROM caixa_sessao WHERE id = ${sessaoId} FOR UPDATE`.execute(trx);
      if (v.valor > (await dinheiroEsperado(trx, sessaoId)))
        throw new ErroDeRegra("conflito", "Não há dinheiro suficiente na sua gaveta para devolver. Faça um suprimento antes.");
    }
    await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
      VALUES (${d.pagamentoId}, ${sessaoId}, ${d.motivo}, ${autorizou.id}, ${quem.usuarioId})`.execute(trx);
    await consumirAutorizacao(trx, autorizou.autorizacaoId, { tipo: "pedido_pagamento_estorno", id: d.pagamentoId });
    if (await contaQuitada(trx, pg.pedido_id))
      await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por)
        VALUES (${pg.pedido_id}, 'reaberta', (SELECT total_centavos FROM pedido_conta_evento WHERE pedido_id = ${pg.pedido_id} ORDER BY id DESC LIMIT 1), ${quem.usuarioId})`.execute(trx);
    await vigiarDescontoOuEstorno(trx, quem.unidadeId, quem.usuarioId, { pagamentoId: d.pagamentoId });
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pagamento.marcar_pago",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: pg.pedido_id,
      detalhes: { operacao: "estorno", pagamentoId: d.pagamentoId, forma: v.forma, valorCentavos: v.valor, motivo: d.motivo, autorizadoPor: autorizou.id, autorizacaoId: autorizou.autorizacaoId ?? null, sessaoId },
      ip: quem.ip,
    });
  }).catch((e: unknown) => {
    throw caixaFechadoNoMeio(e, "estornar");
  });
  return calcularConta(db, pg.pedido_id);
}

// ---------------------------------------------------------------- desconto e cortesia

const esquemaDesconto = z
  .object({
    pedidoId: id("Pedido"),
    tipo: z.enum(["nenhum", "porcento", "valor", "cortesia"], { error: "Escolha o tipo de desconto." }),
    porcento: z.number({ error: "Porcentagem inválida." }).int("Porcentagem inteira, de 1 a 100.").min(1, "Porcentagem de 1 a 100.").max(100, "Porcentagem de 1 a 100.").optional(),
    valorCentavos: centavos("Valor do desconto").optional(),
    itens: z
      .array(z.object({ itemId: id("Item"), quantidade: z.number().int().min(1).max(99) }).strict(), { error: "Itens inválidos." })
      .min(1, "Escolha os itens da cortesia.")
      .max(200)
      .optional(),
    motivo,
    autorizacao: autorizacaoOuCelular,
    chave,
  })
  .strict()
  .superRefine((d, ctx) => {
    const tem = { porcento: d.porcento !== undefined, valor: d.valorCentavos !== undefined, cortesia: d.itens !== undefined };
    const certo =
      (d.tipo === "nenhum" && !tem.porcento && !tem.valor && !tem.cortesia) ||
      (d.tipo === "porcento" && tem.porcento && !tem.valor && !tem.cortesia) ||
      (d.tipo === "valor" && !tem.porcento && tem.valor && !tem.cortesia) ||
      (d.tipo === "cortesia" && !tem.porcento && !tem.valor && tem.cortesia);
    if (!certo) ctx.addIssue({ code: "custom", message: "Desconto incompleto: diga a porcentagem, o valor ou os itens da cortesia." });
    if (d.itens && new Set(d.itens.map((i) => i.itemId)).size !== d.itens.length) ctx.addIssue({ code: "custom", message: "Item repetido na cortesia." });
  });

/**
 * Desconto ou cortesia na conta (um por conta: o novo substitui o anterior; "nenhum" tira). Motivo e
 * senha do supervisor ou gerente. Conta paga não muda; o novo total não pode ficar abaixo do já pago.
 */
export async function aplicarDesconto(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(esquemaDesconto, dados);
  const repetido = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_desconto WHERE chave = ${d.chave}`.execute(db)).rows[0];
  if (repetido) {
    if (repetido.por !== quem.usuarioId || repetido.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
    return calcularConta(db, d.pedidoId);
  }
  const p0 = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${d.pedidoId}`.execute(db)).rows[0];
  if (!p0 || p0.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const autorizou = await conferirQuemAutoriza(db, quem, d.autorizacao, { operacao: `desconto_${d.tipo}`, pedidoId: d.pedidoId, porcento: d.porcento, valorCentavos: d.valorCentavos, itens: d.itens }, { tipo: "pedido", id: d.pedidoId });
  await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    const junto = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_desconto WHERE chave = ${d.chave}`.execute(trx)).rows[0];
    if (junto) {
      if (junto.por !== quem.usuarioId || junto.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
      return;
    }
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery: desconto é pelo próprio pedido online.");
    const c = await calcularConta(trx, d.pedidoId);
    if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (c.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga: para dar desconto, estorne o pagamento antes.");
    if (c.linhas.length === 0) throw new ErroDeRegra("conflito", "Nada deste pedido foi para a cozinha ainda.");
    // Prêmio do Clube na comanda (parte 5b da 0072, H100): outro desconto não entra junto (o banco também recusa).
    if (d.tipo !== "nenhum" && (await premiosValendoNaComanda(trx, d.pedidoId)) > 0) throw new ErroDeRegra("conflito", PREMIO_NA_COMANDA);
    semPagamentoNaFatura(c);
    if (d.itens)
      for (const x of d.itens) {
        const l = c.linhas.find((y) => y.itemId === x.itemId);
        if (!l) throw new ErroDeRegra("dados_invalidos", "Item da cortesia não está nesta conta.");
        if (x.quantidade > l.quantidade) throw new ErroDeRegra("dados_invalidos", `Cortesia maior do que a quantidade de ${l.produto}.`);
      }
    if (d.tipo === "valor" && d.valorCentavos! > c.itensCentavos) throw new ErroDeRegra("dados_invalidos", "O desconto é maior do que a conta.");
    const novo = d.tipo === "nenhum" ? 0 : montarDesconto(d.tipo, { porcento: d.porcento ?? null, valor: d.valorCentavos ?? null, itens: d.itens ?? null }, c.linhas, c.itensCentavos, d.motivo, autorizou.nome).centavos;
    // Desconto de funcionário e de convênio não acumulam e vale o maior: um desconto comum menor não os substitui (para
    // tirar, "Tirar o desconto" com motivo).
    if ((c.desconto?.tipo === "funcionario" || c.desconto?.tipo === "convenio") && d.tipo !== "nenhum" && novo < c.desconto.centavos)
      throw new ErroDeRegra("conflito", `O desconto ${c.desconto.tipo === "funcionario" ? "de funcionário" : "do convênio"} (${reais(c.desconto.centavos)}) é maior: vale o maior, fica o atual.`);
    // O desconto do Clube pelo app na mesa (parte 5e da 0072, H173): não soma; o do caixa só entra se for maior (no
    // empate, recusa) e então substitui o do Clube na conta inteira; "Tirar o desconto" devolve o do Clube.
    if ((c.clubeDaMesaCentavos ?? 0) > 0 && d.tipo !== "nenhum" && novo <= c.clubeDaMesaCentavos!)
      throw new ErroDeRegra("conflito", clubeDaMesaEhMaior(c.clubeDaMesaCentavos!));
    const base = c.itensCentavos - novo;
    const novoTotal = base + parteEmCentavos(base, c.servicoPorcento);
    if (novoTotal < c.pagoCentavos) throw new ErroDeRegra("conflito", `Já foram pagos ${reais(c.pagoCentavos)}: o total não pode ficar abaixo disso. Estorne um pagamento antes.`);
    const desc = await sql<{ id: number }>`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, valor_centavos, itens, motivo, autorizado_por, chave, por)
      VALUES (${d.pedidoId}, ${d.tipo}, ${d.porcento ?? null}, ${d.valorCentavos ?? null}, ${d.itens ? JSON.stringify(d.itens) : null}::jsonb,
        ${d.motivo}, ${autorizou.id}, ${d.chave}, ${quem.usuarioId}) RETURNING id`.execute(trx);
    await consumirAutorizacao(trx, autorizou.autorizacaoId, { tipo: "pedido_desconto", id: desc.rows[0]!.id });
    // Conta dividida: o desconto não pode deixar quem já pagou com parte menor do que pagou.
    const aMais = pagouAMais((await calcularConta(trx, d.pedidoId)).pagadores);
    if (aMais) throw new ErroDeRegra("conflito", `${aMais.pagador} já pagou ${reais(aMais.pagoCentavos)}: com este desconto a parte dele ficaria menor. Estorne antes.`);
    await vigiarDescontoOuEstorno(trx, quem.unidadeId, quem.usuarioId);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.operar",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: d.pedidoId,
      detalhes: { operacao: "desconto", tipo: d.tipo, porcento: d.porcento ?? null, valorCentavos: d.valorCentavos ?? null, itens: d.itens ?? null, descontoCentavos: novo, motivo: d.motivo, autorizadoPor: autorizou.id, autorizacaoId: autorizou.autorizacaoId ?? null },
      ip: quem.ip,
    });
  });
  return calcularConta(db, d.pedidoId);
}

// ---------------------------------------------------------------- convênio (E21 parte 4; decisão 0047)

/** Com pagamento na fatura da empresa, o desconto da conta não muda (estorne o pagamento na fatura antes). */
export function semPagamentoNaFatura(c: ContaNoCaixa): void {
  if (c.pagamentos.some((p) => p.forma === "fatura_empresa" && !p.estorno))
    throw new ErroDeRegra("conflito", "Já há pagamento na fatura da empresa: para mudar o desconto, estorne esse pagamento antes.");
}

/**
 * O que já foi para a fatura da empresa cabe na compra da pessoa do convênio (os itens marcados, com a quantidade de
 * agora, menos o desconto)? Ponto único, chamado por todo caminho que tira item ou quantidade de uma conta que pode ter
 * pagamento na fatura (hoje: o cancelamento de item enviado, total ou parcial; o desconto e a divisão já são recusados
 * com pagamento na fatura e com convênio). Recusa antes de gravar: `depoisDe` completa a frase ("cancelar este item").
 */
export function conferirFaturaDaConta(c: ContaNoCaixa, depoisDe: string): void {
  const naFatura = c.pagamentos.filter((p) => p.forma === "fatura_empresa" && !p.estorno).reduce((t, p) => t + p.valorCentavos, 0);
  if (naFatura === 0) return;
  const compra = c.desconto?.tipo === "convenio" ? c.desconto.convenio.elegivelCentavos - c.desconto.centavos : 0;
  if (naFatura > compra)
    throw new ErroDeRegra(
      "conflito",
      `Já foram ${reais(naFatura)} para a fatura da empresa e a compra no convênio ficaria em ${reais(Math.max(0, compra))}: estorne o pagamento na fatura da empresa antes de ${depoisDe}.`,
    );
}

/**
 * Uma coisa por vez na fatura do convênio (trava consultiva) e o mês de agora precisa estar aberto: a fatura fechada
 * não recebe mais nada (o banco também recusa). Chamar dentro da transação.
 */
export async function travarMesDoConvenio(trx: Banco, convenioId: number): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_fatura:${convenioId}`}))`.execute(trx);
  const fechada = await sql`
    SELECT 1 FROM convenio_fatura f JOIN convenio c ON c.id = f.convenio_id JOIN unidade u ON u.id = c.unidade_id
    WHERE f.convenio_id = ${convenioId} AND f.mes = to_char(clock_timestamp() AT TIME ZONE u.fuso_horario, 'YYYY-MM')`.execute(trx);
  if (fechada.rows.length) throw new ErroDeRegra("conflito", "A fatura deste mês da empresa já foi fechada.");
}

/** Confere o pagamento na fatura da empresa (com o pedido travado) e devolve de que convênio e de quem. */
async function conferirFaturaDaEmpresa(trx: Banco, pedidoId: number, valorCentavos: number): Promise<{ convenioId: number; pessoaId: number }> {
  const c = await calcularConta(trx, pedidoId);
  if (c.desconto?.tipo !== "convenio") throw new ErroDeRegra("conflito", "Fatura da empresa só com o convênio da empresa aplicado nesta conta.");
  if (c.divisao) throw new ErroDeRegra("conflito", "A conta está dividida: a fatura da empresa paga só a compra da pessoa do convênio.");
  const cv = c.desconto.convenio;
  if (cv.quemPaga !== "empresa") throw new ErroDeRegra("conflito", `No convênio de ${cv.empresa}, a pessoa paga na hora (com o desconto).`);
  if (valorCentavos > cv.faturaDisponivelCentavos)
    throw new ErroDeRegra(
      "conflito",
      cv.faturaDisponivelCentavos === 0
        ? "Nada mais desta conta vai para a fatura da empresa: o resto a pessoa paga na hora."
        : `Na fatura da empresa cabem só ${reais(cv.faturaDisponivelCentavos)} (os itens do convênio com o desconto). O resto a pessoa paga na hora.`,
    );
  await travarMesDoConvenio(trx, cv.id);
  return { convenioId: cv.id, pessoaId: cv.pessoaId };
}

// ---------------------------------------------------------------- funcionário (parte 4; RC-13 §3a)

/** A mensagem do caixa para quem está com a chave "Desconto de funcionário" em "não" (decisão 0062). */
export const FUNCIONARIO_SEM_DESCONTO = (nome: string) =>
  `${nome} está sem o desconto de funcionário: a gerência escolhe quem tem (no cadastro de funcionários).`;

/**
 * O próprio funcionário se identifica com o usuário e a senha dele (o mesmo login do sistema; mesmo
 * controle de tentativas). Precisa estar ativo, com cargo vigente na empresa, e não ser o operador do
 * caixa (ninguém aplica na própria compra: outro caixa lança).
 * Desconto de funcionário (decisão 0062): quem decide é a chave "Desconto de funcionário" do cadastro, para todos os
 * cargos (a regra única do banco). Quem tem segundo fator digita também o código do aplicativo autenticador: a senha
 * sozinha não basta (decisão 0041, item 6).
 * Conta de funcionário: o financeiro usa com a senha e o código (decisão 0041, item 9); sócios, administrador e
 * programador continuam sem ela.
 * O contador (mesmo com outro cargo junto, de dado antigo) não tem nem um nem outro: é de empresa terceirizada (item 9).
 */
export async function identificarFuncionario(
  db: Banco,
  quem: Ator & { unidadeId: number },
  dados: unknown,
  contexto: Record<string, unknown>,
  opcoes: { desconto?: { codigo: string | undefined }; codigo?: string | undefined } = {},
): Promise<{ id: number; nome: string }> {
  let u: { id: number; nome: string };
  try {
    u = await conferirLoginESenha(db, dados, { ip: quem.ip }, "caixa.autorizar", { pedidoPor: quem.usuarioId, ...contexto }, { tipo: "usuario", id: quem.usuarioId });
  } catch (e) {
    if (e instanceof ErroDeRegra && e.codigo === "nao_autenticado") throw new ErroDeRegra("sem_permissao", "Usuário ou senha do funcionário incorretos.");
    throw e;
  }
  if (u.id === quem.usuarioId) throw new ErroDeRegra("sem_permissao", "Ninguém aplica na própria compra: chame outro caixa para lançar.");
  const cargos = await cargosVigentes(db, u.id);
  if (cargos.length === 0) throw new ErroDeRegra("sem_permissao", "Funcionário sem cargo ativo: o desconto e a conta não valem.");
  const cods = cargos.map((c) => c.cargo);
  if (ehContadorExterno(cods)) {
    await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.operar", resultado: "recusado", alvoTipo: "usuario", alvoId: u.id, detalhes: { ...contexto, motivo: "contador_externo" }, ip: quem.ip });
    throw new ErroDeRegra("sem_permissao", CONTADOR_NAO_E_FUNCIONARIO(u.nome));
  }
  if (opcoes.desconto) {
    if (!(await temDescontoDeFuncionario(db, u.id))) {
      await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.operar", resultado: "recusado", alvoTipo: "usuario", alvoId: u.id, detalhes: { ...contexto, motivo: "sem_desconto" }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", FUNCIONARIO_SEM_DESCONTO(u.nome));
    }
    if (exigeSegundoFator(cargos.map((c) => c.cargo)))
      await conferirCodigoDoAutenticador(db, u.id, opcoes.desconto.codigo, { contexto, ip: quem.ip, pedidoPor: quem.usuarioId, quem: QUEM_DIGITA_O_CODIGO_NO_DESCONTO });
    return u;
  }
  // Na conta de funcionário, quem entra com o código do celular: o financeiro usa com a senha e o código (decisão 0041,
  // item 9: "Ok quanto a 6 números do celular além da senha"); os outros cargos com segundo fator (sócios, administrador,
  // programador) continuam sem a conta, mesmo se tiverem também o de financeiro.
  if (exigeSegundoFator(cods)) {
    if (cods.some((c) => exigeSegundoFator([c]) && !(CARGOS_DA_CONTA_COM_CODIGO as readonly string[]).includes(c)))
      throw new ErroDeRegra("sem_permissao", `Quem entra com o código do celular como ${QUEM_NAO_USA_A_CONTA} ainda não usa a conta de funcionário.`);
    await conferirCodigoDoAutenticador(db, u.id, opcoes.codigo, { contexto, ip: quem.ip, pedidoPor: quem.usuarioId, quem: QUEM_DIGITA_O_CODIGO_NA_CONTA });
  }
  return u;
}

export async function porcentoDoFuncionario(db: Banco): Promise<number> {
  const r = await sql<{ porcento: number }>`SELECT porcento FROM funcionario_desconto_config ORDER BY id DESC LIMIT 1`.execute(db);
  return r.rows[0]?.porcento ?? DESCONTO_FUNCIONARIO_PADRAO;
}

/** O funcionário se identifica com o usuário e a senha; sócios e administrador, também com o código do autenticador. */
const identificacaoDoFuncionario = z
  .object({ login: z.string(), senha: z.string(), codigo: z.string().max(20, "Código do autenticador inválido.").optional() }, { error: "Identificação do funcionário inválida." })
  .strict();
const esquemaDescontoFuncionario = z.object({ pedidoId: id("Pedido"), identificacao: identificacaoDoFuncionario, chave }).strict();

/**
 * Desconto de funcionário (15%, regra real da casa): o funcionário se identifica e o servidor calcula.
 * Não acumula: vale o maior. Se a conta já tem desconto maior, fica o que está; se menor, o de funcionário
 * entra no lugar. Grava o percentual aplicado, quem é o funcionário e quem lançou.
 */
export async function aplicarDescontoFuncionario(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(esquemaDescontoFuncionario, dados);
  const repetido = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_desconto WHERE chave = ${d.chave}`.execute(db)).rows[0];
  if (repetido) {
    if (repetido.por !== quem.usuarioId || repetido.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
    return calcularConta(db, d.pedidoId);
  }
  const p0 = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM pedido WHERE id = ${d.pedidoId}`.execute(db)).rows[0];
  if (!p0 || p0.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const { codigo, ...loginESenha } = d.identificacao;
  const f = await identificarFuncionario(db, quem, loginESenha, { operacao: "desconto_funcionario", pedidoId: d.pedidoId }, { desconto: { codigo } });
  const porcento = await porcentoDoFuncionario(db);
  await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    const junto = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_desconto WHERE chave = ${d.chave}`.execute(trx)).rows[0];
    if (junto) {
      if (junto.por !== quem.usuarioId || junto.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
      return;
    }
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery: desconto é pelo próprio pedido online.");
    // Decisão 0062: a chave conferida de novo, travada para leitura até o fim desta transação (desligar ao mesmo tempo
    // espera; este desconto usa o valor lido aqui).
    if (!(await temDescontoDeFuncionario(trx, f.id, { travar: true }))) throw new ErroDeRegra("sem_permissao", FUNCIONARIO_SEM_DESCONTO(f.nome));
    const c = await calcularConta(trx, d.pedidoId);
    if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (c.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga: para dar desconto, estorne o pagamento antes.");
    if (c.linhas.length === 0) throw new ErroDeRegra("conflito", "Nada deste pedido foi para a cozinha ainda.");
    // Prêmio do Clube na comanda (parte 5b da 0072, H100): o desconto de funcionário não entra junto (o banco também recusa).
    if ((await premiosValendoNaComanda(trx, d.pedidoId)) > 0) throw new ErroDeRegra("conflito", PREMIO_NA_COMANDA);
    semPagamentoNaFatura(c);
    const valor = Math.min(c.itensCentavos, parteEmCentavos(c.itensCentavos, porcento));
    // Não acumula: vale o maior (o pedido guarda qual venceu e por quê).
    if (c.desconto && c.desconto.centavos >= valor)
      throw new ErroDeRegra("conflito", `O desconto que já está na conta (${reais(c.desconto.centavos)}) é maior ou igual ao de funcionário (${reais(valor)}): vale o maior, fica o atual.`);
    const base = c.itensCentavos - valor;
    if (base + parteEmCentavos(base, c.servicoPorcento) < c.pagoCentavos)
      throw new ErroDeRegra("conflito", `Já foram pagos ${reais(c.pagoCentavos)}: o total não pode ficar abaixo disso. Estorne um pagamento antes.`);
    const motivo = c.desconto ? `Funcionário ${f.nome}, ${porcento}% (maior que o desconto anterior de ${reais(c.desconto.centavos)})` : `Funcionário ${f.nome}, ${porcento}%`;
    await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, funcionario_id, chave, por)
      VALUES (${d.pedidoId}, 'funcionario', ${porcento}, ${motivo.slice(0, 200)}, ${f.id}, ${f.id}, ${d.chave}, ${quem.usuarioId})`.execute(trx);
    const aMais = pagouAMais((await calcularConta(trx, d.pedidoId)).pagadores);
    if (aMais) throw new ErroDeRegra("conflito", `${aMais.pagador} já pagou ${reais(aMais.pagoCentavos)}: com este desconto a parte dele ficaria menor. Estorne antes.`);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.operar",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: d.pedidoId,
      detalhes: { operacao: "desconto_funcionario", funcionarioId: f.id, porcento, descontoCentavos: valor, anteriorCentavos: c.desconto?.centavos ?? 0 },
      ip: quem.ip,
    });
  });
  return calcularConta(db, d.pedidoId);
}

// ---------------------------------------------------------------- dividir a conta

const nomeDoPagador = z
  .string({ error: "Nome de quem paga inválido." })
  .transform((v) => v.trim())
  .pipe(z.string().min(1, "Diga quem paga.").max(40, "Nome de quem paga: no máximo 40 letras."))
  .refine((v) => !/\p{Cc}/u.test(v), "Nome de quem paga inválido.");
const esquemaDividir = z
  .object({
    pedidoId: id("Pedido"),
    regras: z
      .array(
        z
          .object({
            itemId: id("Item").nullable(),
            modo: z.enum(["iguais", "porcento", "valor"], { error: "Escolha como dividir." }),
            pagadores: z.array(nomeDoPagador).min(1, "Escolha quem paga.").max(30, "No máximo 30 pessoas."),
            pesos: z.array(z.number().int().min(0).max(MAX_CENTAVOS)).max(30).nullable(),
          })
          .strict(),
        { error: "Divisão inválida." },
      )
      .max(300, "Divisão grande demais."),
    chave,
  })
  .strict()
  .superRefine((d, ctx) => {
    for (const r of d.regras) {
      if (new Set(r.pagadores.map((x) => x.toLowerCase())).size !== r.pagadores.length) ctx.addIssue({ code: "custom", message: "A mesma pessoa aparece duas vezes na divisão." });
      if ((r.modo === "iguais") !== (r.pesos === null) || (r.pesos && r.pesos.length !== r.pagadores.length))
        ctx.addIssue({ code: "custom", message: "Divisão incompleta: diga a parte de cada um." });
      if (r.modo === "porcento" && r.pesos && r.pesos.reduce((a, b) => a + b, 0) !== 10000) ctx.addIssue({ code: "custom", message: "As porcentagens precisam somar 100%." });
      if (r.itemId === null && r.modo !== "iguais") ctx.addIssue({ code: "custom", message: "A conta inteira só se divide em partes iguais." });
    }
    const itens = d.regras.map((r) => r.itemId ?? 0);
    if (new Set(itens).size !== itens.length) ctx.addIssue({ code: "custom", message: "Um item aparece duas vezes na divisão." });
  });

/**
 * Divide a conta (RC-20 §5b): cada item entre quem o caixa ou o atendente escolher (iguais, porcentagem
 * ou valor) e, se quiser, o resto da conta em partes iguais. A nova divisão substitui a anterior, mas
 * quem já pagou não pode ficar devendo menos do que pagou (parte paga não muda para menos). Conta paga
 * não se divide mais. Dividir não cobra nada: só diz quanto cada um paga.
 */
export async function dividirConta(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  // Só o caixa por enquanto (a conta volta inteira, com os pagamentos); o atendente divide quando tiver
  // a tela dele, com uma resposta só de "quem paga quanto" (decisão 0038).
  const acao = "caixa.operar" as const;
  const quem = await daUnidade(db, ator, acao);
  const d = validar(esquemaDividir, dados);
  const repetido = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_divisao WHERE chave = ${d.chave}`.execute(db)).rows[0];
  if (repetido) {
    if (repetido.por !== quem.usuarioId || repetido.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
    return calcularConta(db, d.pedidoId);
  }
  await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    const junto = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_divisao WHERE chave = ${d.chave}`.execute(trx)).rows[0];
    if (junto) {
      if (junto.por !== quem.usuarioId || junto.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
      return;
    }
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery não se divide aqui.");
    if (d.regras.some((r) => r.pagadores.some((q) => q.toLowerCase() === PAGADOR_DA_MESA.toLowerCase())))
      throw new ErroDeRegra("dados_invalidos", `"${PAGADOR_DA_MESA}" é reservado para o que não tem dono: use outro nome.`);
    const c = await calcularConta(trx, d.pedidoId);
    if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (c.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga.");
    // Convênio (decisão 0047): vale para a compra de uma pessoa; a conta com convênio não se divide.
    if (c.desconto?.tipo === "convenio") throw new ErroDeRegra("conflito", "Esta conta tem convênio de empresa: tire o convênio antes de dividir a conta.");
    for (const r of d.regras) {
      if (r.itemId === null) continue;
      const l = c.linhas.find((x) => x.itemId === r.itemId);
      if (!l) throw new ErroDeRegra("dados_invalidos", "Item da divisão não está nesta conta.");
      if (r.modo === "valor" && r.pesos!.reduce((a, b) => a + b, 0) !== l.totalCentavos)
        throw new ErroDeRegra("dados_invalidos", `As partes de ${l.produto} somam diferente de ${reais(l.totalCentavos)}.`);
    }
    // Parte paga não muda para menos: quem já pagou continua devendo pelo menos o que pagou.
    const nova = partesPorPagador(c.linhas, d.regras, c.desconto?.centavos ?? 0, c.servicoCentavos, c.pagamentos);
    const aMais = pagouAMais(nova.pagadores);
    if (aMais) throw new ErroDeRegra("conflito", `${aMais.pagador} já pagou ${reais(aMais.pagoCentavos)}: a parte dele não pode ficar menor do que isso.`);
    const div = await sql<{ id: number }>`INSERT INTO pedido_divisao (pedido_id, chave, por) VALUES (${d.pedidoId}, ${d.chave}, ${quem.usuarioId}) RETURNING id`.execute(trx);
    for (const r of d.regras)
      await sql`INSERT INTO pedido_divisao_regra (divisao_id, pedido_item_id, modo, pagadores, pesos)
        VALUES (${div.rows[0]!.id}, ${r.itemId}, ${r.modo}, ${r.pagadores}::text[], ${r.pesos}::int[])`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao,
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: d.pedidoId,
      detalhes: { operacao: "dividir_conta", divisaoId: div.rows[0]!.id, regras: d.regras, antes: c.pagadores.map((x) => [x.pagador, x.totalCentavos]), depois: nova.pagadores.map((x) => [x.pagador, x.totalCentavos]) },
      ip: quem.ip,
    });
  });
  return calcularConta(db, d.pedidoId);
}

// ---------------------------------------------------------------- fechar o pedido

/**
 * Fecha o pedido quando tem as duas coisas: Pago e Entregue (regra da casa). Em transação própria, só para refazer o
 * fechamento que um dado antigo deixou para trás (o reenvio do mesmo toque, o aviso repetido do Pix, o painel do caixa):
 * o Pago e o Entregue fecham dentro da própria transação, com `fecharPedidoNaTransacao`. Repetir não faz nada.
 */
export async function tentarFecharPedido(
  db: Banco,
  pedidoId: number,
  /** Quem completou; `{ pixCobrancaId }` quando foi o Pago do provedor Pix (sem pessoa; decisão 0043). */
  por: number | { pixCobrancaId: number },
  acao: "pagamento.marcar_pago" | "pedidos.marcar_entregue",
): Promise<boolean> {
  return db.transaction().execute((trx) => fecharPedidoNaTransacao(trx, pedidoId, por, acao));
}

/**
 * O mesmo, dentro da transação do Pago ou do Entregue, com o pedido JÁ travado (a ordem única: pedido, saída, entrega,
 * prestação/conta). Qualquer que seja a ordem, o último a gravar fecha, e ninguém vê "pago, entregue e aberto".
 */
export async function fecharPedidoNaTransacao(
  trx: Banco,
  pedidoId: number,
  por: number | { pixCobrancaId: number },
  acao: "pagamento.marcar_pago" | "pedidos.marcar_entregue",
): Promise<boolean> {
  const porId = typeof por === "number" ? por : null;
  const pixCobrancaId = typeof por === "number" ? null : por.pixCobrancaId;
  await sql`SELECT 1 FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx);
  if ((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(trx)).rows.length) return false;
  if (!(await contaQuitada(trx, pedidoId))) return false;
  if (!(await tudoEntregue(trx, pedidoId))) return false;
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, pix_cobranca_id) VALUES (${pedidoId}, 'fechado', ${porId}, ${pixCobrancaId})`.execute(trx);
  await auditar(trx, {
    usuarioId: porId,
    acao,
    resultado: "permitido",
    alvoTipo: "pedido",
    alvoId: pedidoId,
    detalhes: { operacao: "pedido_fechado", depoisDe: acao === "pagamento.marcar_pago" ? "pago" : "entregue", ...(pixCobrancaId === null ? {} : { pixCobrancaId }) },
  });
  return true;
}
