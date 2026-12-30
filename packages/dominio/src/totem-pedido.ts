/**
 * O pedido do totem de autoatendimento: pagar antes do preparo (decisão 0066, itens 2, 3 e 5; PR T2a; hipóteses H38 a H46).
 *
 * O totem é um ponto de venda do canal `loja` (preço, horário e pausa da loja, H1/H2) que usa o MESMO motor do pedido online,
 * generalizado por `loja_pedido.ponto_de_venda = 'totem'` (migração 0120), sem copiar tabela nem regra:
 *   - "Pagar" (uma transação): a chave do carrinho (toque duplo devolve a mesma cobrança), os limites do APARELHO (H40: pedidos
 *     esperando o Pix e pedidos por hora, sob a trava do totem; todos os totens saem pelo mesmo IP), tudo recalculado no
 *     servidor (só produto "vende no totem" e à venda na loja, preço da loja), o total que a tela mostrou conferido, o pedido
 *     (comer aqui = balcão, levar = retirada), os itens pelo caminho do atendente com o preço gravado, a reserva da rodada
 *     inteira com os tetos da loja online e a cobrança em "criando". Depois, fora da transação, o provedor gera o Pix de 15
 *     minutos (H36/H41).
 *   - Confirmação: SÓ o aviso autenticado do provedor (rota de aviso da gestão) ou a conferência do worker. É o mesmo
 *     `tratarPagamentoOnlineNaTrx` do online: a reserva vira consumo (uma baixa), tickets, outbox, o Pago sem caixa e o
 *     "quitada". Pago e não dá para fazer (faltou estoque, a loja fechou): nada vai para a cozinha e o valor inteiro volta
 *     sozinho (devolução automática). Sem liberação sem saldo (decisão 0066, item 3; o banco também recusa).
 *   - Vencido sem pagar: o worker encerra (a reserva é solta, nada é cobrado). Cancelar no totem: pergunta ao provedor antes
 *     (H42); pago, não cancela.
 * Toda função recebe o totem JÁ conferido por `exigirTotem` (a rota começa por ele) e só enxerga os pedidos daquele totem.
 * Roda com o papel do totem (`erp_totem`), que só tem o que estes caminhos usam (papeis-regras.ts).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { esperaDoEstoqueMs, traduzirEsperaDoEstoque } from "./estoque-espera";
import { cardapioDaUnidade } from "./cardapio";
import { reais } from "./caixa-comum";
import { precoDoCartao, vendavel, type ItemDoCardapio } from "./cardapio-comum";
import { conferirItensDoCarrinho, horaLocal } from "./carrinho-itens";
import { calcularDisponibilidade, premiosAlemDaRegraDas3 } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import { estimarRodadaNoCenario, faixaEHorario, lerCenario, preverNoCenario, unidadesDasPartes } from "./estimativa";
import { publicoDasFichasDosProdutos } from "./fichas";
import { textoDaSituacao, type MotivoFechado } from "./horarios-comum";
import { previsaoParaOCliente } from "./loja-acompanhar-comum";
import { alergenicosNoCardapio } from "./loja-online";
import { CONFIG_PADRAO_DA_LOJA_ONLINE, LINHAS_NO_CARRINHO } from "./loja-online-comum";
import { esquemaItem, textoOpcional } from "./loja-online-esquemas";
import { atorDoTotemTecnico, CARDAPIO_MUDOU_AGORA, encerrarSemPagamento, fichaNaoConferiu, FOLGA_DA_RESERVA_MINUTOS, resumoDaChaveDoCarrinho } from "./loja-pagamento";
import { PIX_NAO_GERADO } from "./loja-pagamento-comum";
import { inserirItem, reservarRodadaNaTrx, travarPedido } from "./pedidos";
import { textoDaSenha } from "./pedidos-comum";
import { codigoDoErro, comLimite, conferirCobrancaCriada, ESPERA_DO_PROVEDOR_MS, type ProvedorPix } from "./pix-provedor";
import { calcularPrecoDoItem } from "./preco-do-item";
import { PREMIO_ACABOU, PREMIO_FORA_DO_CARDAPIO, premioSemSaldo, trocaRecusada } from "./clube-premios";
import { escolherDescontoDaConta } from "./desconto-da-conta";
import { entradasDaContaNoTotem, pontosNoTotem, semImpasse, type EntradasDaContaNoTotem } from "./totem-conta";
import type { EscolhaDoItem } from "./produtos-comum";
import {
  ABERTOS_POR_TOTEM,
  COBRANCA_NAO_ENCONTRADA,
  CONTA_ENTROU_NO_TOTEM,
  CONTA_MUDOU_NO_TOTEM,
  CONTA_SAIU_DO_TOTEM,
  CONFIRMACAO_JA_USADA,
  CONFIRMACAO_NAO_VALE,
  CONFIRME_A_TROCA_NO_CELULAR,
  DESCONTO_NAO_VALE_NO_TOTEM,
  NADA_PARA_CONFIRMAR,
  PEDIDOS_POR_HORA_POR_TOTEM,
  PONTOS_NAO_DAO_NO_TOTEM,
  PREMIO_MUDOU_NO_TOTEM,
  PREMIOS_POR_PEDIDO_NO_TOTEM,
  TROCA_SEM_CONTA_NO_TOTEM,
  PIX_DO_TOTEM_INDISPONIVEL,
  PIX_DO_TOTEM_MINUTOS,
  PIX_JA_PAGO,
  SEM_ESTOQUE_NO_TOTEM,
  TOTEM_COM_PIX_ABERTO,
  TOTEM_FECHADO,
  TOTEM_NO_LIMITE,
  type CardapioDoTotemNoServidor,
  type CobrancaDoTotem,
  type ConfirmacaoPedidaNoTotem,
  type ContaNoPedidoDoTotem,
  type DescontoNoTotem,
  type EstadoDaConfirmacaoNoTotem,
  type ModoNoTotem,
  type PremioNoTotem,
  type SituacaoDaConfirmacaoNoTotem,
  type PrevisaoNoTotem,
  type RevisaoNoTotem,
  type SituacaoNoTotem,
} from "./totem-pedido-comum";
import type { TotemDoAparelho } from "./totens-comum";
import { vitrineDoTotem } from "./totem-vitrine";
import { validar } from "./validar";

/**
 * O totem conferido por `exigirTotem`, com o resumo do token do cookie: as leituras da cobrança vão ao banco com ele (revisão
 * do PR T2a, MÉDIO 5), e o banco só devolve a cobrança do totem desse token.
 */
export type TotemNoServidor = TotemDoAparelho & { tokenResumo: string };

export * from "./totem-pedido-comum";

const PRECO_MUDOU_AGORA = "O preço mudou agora. Confira o pedido e toque em Pagar de novo.";

/** Um pagamento no cartão deste totem ainda na maquininha (H298): nada de Pix nem de outra cobrança até ele terminar. */
export const CARTAO_EM_ANDAMENTO_NO_TOTEM = "Há um pagamento no cartão em andamento neste totem: termine na maquininha ou chame o atendente.";

/** Um Pix deste totem ainda aberto: o cartão não sai antes de ele acabar (revisão do PR 660, L4; a tela cancela o Pix antes). */
export const PIX_ABERTO_NO_TOTEM = "Há um Pix aberto neste totem. Termine ou cancele o Pix antes de pagar no cartão.";
/**
 * A mesma chave do carrinho com outro total (revisão do PR 660, B3): a cobrança de antes NÃO volta como se valesse (ela cobraria um
 * valor que a pessoa não viu). A tela cancela a de antes, pela rota da forma dela, e paga o total novo com outra chave.
 */
export const CHAVE_COM_OUTRO_TOTAL = "O total mudou desde o primeiro toque em Pagar. Confira o pedido e toque em Pagar de novo.";

/** Este totem tem uma cobrança desta forma ainda aberta (criando ou aguardando)? `forma`: a de loja_pagamento. */
async function cobrancaAbertaNoTotem(db: Banco, totemId: number, forma: "pix" | "cartao_presencial"): Promise<{ cobrancaId: number } | null> {
  const r = (
    await sql<{ id: number }>`SELECT lp.id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
      WHERE o.totem_id = ${totemId} AND o.ponto_de_venda = 'totem' AND lp.forma = ${forma} AND lp.estado IN ('criando', 'aguardando')
      ORDER BY lp.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  return r ? { cobrancaId: r.id } : null;
}

/** Este totem tem uma cobrança do cartão presencial esperando na maquininha (criando ou aguardando)? */
export const cartaoEmAndamentoNoTotem = (db: Banco, totemId: number) => cobrancaAbertaNoTotem(db, totemId, "cartao_presencial");

// ---------------------------------------------------------------- formatos

/** O item do totem: o mesmo do carrinho online (sem "para quem": a conta do app entra na T3b). */
const esquemaItemDoTotem = esquemaItem.omit({ para: true });

const esquemaPedido = {
  modo: z.enum(["aqui", "levar"], { error: "Escolha comer aqui ou levar." }),
  itens: z
    .array(esquemaItemDoTotem, { error: "Itens em formato inválido." })
    .min(1, "O pedido está vazio.")
    .max(LINHAS_NO_CARRINHO, `No máximo ${LINHAS_NO_CARRINHO} itens no pedido.`),
  /** H4: o nome para chamar, opcional. */
  nome: textoOpcional("Nome para chamar", 40),
  /** D7 (migração 0156): "Mostrar meu primeiro nome na TV". Sem o campo (ou sem o nome): só a senha na TV. */
  nomeNaTv: z.boolean({ error: "Pedido em formato inválido." }).optional(),
};
/**
 * PR T3b parte 2b: os prêmios do Clube que a pessoa escolheu (só o id; 1 unidade de cada, no máximo 3; o preço e os pontos são
 * do servidor) e o número da confirmação no celular, quando há.
 */
const esquemaPremios = z
  .array(z.object({ premioId: z.number({ error: "Prêmio inválido." }).int("Prêmio inválido.").positive("Prêmio inválido.").max(2_147_483_647, "Prêmio inválido.") }, { error: "Prêmio inválido." }).strict(), {
    error: "Prêmios em formato inválido.",
  })
  .max(PREMIOS_POR_PEDIDO_NO_TOTEM, `No máximo ${PREMIOS_POR_PEDIDO_NO_TOTEM} prêmios por pedido.`);
const esquemaAutorizacao = z.string({ error: CONFIRMACAO_NAO_VALE }).regex(/^[1-9][0-9]{0,17}$/, CONFIRMACAO_NAO_VALE);
const esquemaBeneficios = { premios: esquemaPremios.optional(), autorizacaoId: esquemaAutorizacao.optional() };
const esquemaRevisar = z.object({ ...esquemaPedido, ...esquemaBeneficios }, { error: "Pedido em formato inválido." }).strict();
const esquemaPedirConfirmacao = z.object({ ...esquemaPedido, premios: esquemaPremios.optional() }, { error: "Pedido em formato inválido." }).strict();
const esquemaPagar = z
  .object(
    {
      ...esquemaPedido,
      // A chave do carrinho sorteada no totem: a idempotência do "Pagar" (toque duplo, tela recarregada).
      chave: z.string({ error: "Chave inválida." }).regex(/^[A-Za-z0-9_-]{20,100}$/, "Chave inválida."),
      /** O total que a tela mostrou: nunca é usado para cobrar; diferente do calculado, recusa sem cobrar. */
      totalVistoCentavos: z.number({ error: "Total inválido." }).int("Total inválido.").min(1, "Total inválido.").max(100_000_000, "Total inválido."),
      /**
       * A tela mostrava a conta do app conectada (PR T3b parte 2a, H102)? Tem de bater com o servidor: a pessoa nunca paga com
       * uma conta diferente da que viu (nem sem a que viu). Sem o campo: sem conta.
       */
      comConta: z.boolean({ error: "Pedido em formato inválido." }).optional(),
      ...esquemaBeneficios,
    },
    { error: "Pedido em formato inválido." },
  )
  .strict();
const idDaCobranca = z.number({ error: COBRANCA_NAO_ENCONTRADA }).int(COBRANCA_NAO_ENCONTRADA).positive(COBRANCA_NAO_ENCONTRADA).max(2_147_483_647, COBRANCA_NAO_ENCONTRADA);

// ---------------------------------------------------------------- leitura comum

async function fusoDa(db: Banco, unidadeId: number): Promise<string> {
  return (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]?.fuso ?? "America/Sao_Paulo";
}

/** A loja agora pelo horário e pela pausa da LOJA (H2): a mesma função do banco que decide a venda. */
async function lojaAgora(db: Banco, unidadeId: number): Promise<{ aberta: boolean; texto: string }> {
  const s = (
    await sql<{ aberta: boolean; motivo: MotivoFechado | null; abre_as: Date | null }>`
      SELECT s.aberta, s.motivo, s.abre_as FROM situacao_de_venda(${unidadeId}, 'loja', NULL, now()) s`.execute(db)
  ).rows[0]!;
  const abreAs = s.abre_as ? horaLocal(new Date(s.abre_as), await fusoDa(db, unidadeId)) : null;
  return { aberta: s.aberta, texto: textoDaSituacao({ aberta: s.aberta, motivo: s.motivo, abreAs }, "loja") };
}

/**
 * Os tetos que o totem segue (H40): os da loja online (Configurações, Loja online), sem ler quem mudou (o papel do totem não
 * lê o cadastro da equipe).
 */
async function tetosDaLoja(db: Banco, unidadeId: number): Promise<{ unidadesPorPedido: number; porcentoDoLivre: number; porcentoGeralDoLivre: number }> {
  const c = (
    await sql<{ u: number; p: number; g: number }>`
      SELECT unidades_por_pedido AS u, porcento_do_livre AS p, porcento_geral_do_livre AS g FROM loja_online_config
      WHERE unidade_id = ${unidadeId} ORDER BY id DESC LIMIT 1`.execute(db)
  ).rows[0];
  const d = CONFIG_PADRAO_DA_LOJA_ONLINE;
  return c ? { unidadesPorPedido: c.u, porcentoDoLivre: c.p, porcentoGeralDoLivre: c.g } : { unidadesPorPedido: d.unidadesPorPedido, porcentoDoLivre: d.porcentoDoLivre, porcentoGeralDoLivre: d.porcentoGeralDoLivre };
}

/** Os produtos ativos marcados "vende no totem" (H7). */
async function vendemNoTotem(db: Banco, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  return new Set((await sql<{ id: number }>`SELECT id FROM produto WHERE id = ANY(${ids}::int[]) AND vende_no_totem`.execute(db)).rows.map((x) => x.id));
}

// ---------------------------------------------------------------- cardápio

/**
 * A regra ÚNICA do que o totem mostra (revisão do PR 646, L2): o cardápio da loja na unidade (preço, horário, disponibilidade e
 * escolhas do canal loja; RC-09), só com o que está marcado "vende no totem". Usada pelo cardápio do totem e pelo "Combina com"
 * (totem-combina.ts): uma mudança na regra vale nos dois. `publico` (padrão: sim): a conta pública (app e totem) com a regra das
 * 3 (PR 622; decisão 0066, adendo de 26/12/2026): o produto de categoria marcada some com N porções ou menos, e o "Combina com"
 * também não sugere o que ela tirou.
 */
export async function itensDoTotem(db: Banco, unidadeId: number, opcoes: { publico?: boolean } = { publico: true }): Promise<ItemDoCardapio[]> {
  // A tela do totem marca cada adicional uma vez (revisão do PR 758).
  const todos = await cardapioDaUnidade(db, unidadeId, "loja", { publico: opcoes.publico !== false, cadaAdicionalUmaVez: true });
  const marcados = await vendemNoTotem(db, todos.map((i) => i.id));
  return todos.filter((i) => marcados.has(i.id));
}

/**
 * O cardápio do totem: o da loja (preço, horário, disponibilidade e escolhas do canal loja; RC-09), só com o que está
 * marcado "vende no totem", e os alérgenos da ficha (H34). Nada de custo, estoque em número ou nome de funcionário.
 */
export async function cardapioDoTotem(db: Banco, totem: TotemDoAparelho, opcoes: { pix: ProvedorPix | null; cartao?: boolean }): Promise<CardapioDoTotemNoServidor> {
  const [loja, itens] = await Promise.all([lojaAgora(db, totem.unidadeId), itensDoTotem(db, totem.unidadeId)]);
  const fichas = await publicoDasFichasDosProdutos(db, itens.map((i) => i.id));
  const nomes = (await sql<{ codigo: string; nome: string }>`SELECT codigo, nome FROM alergenico ORDER BY ordem, codigo`.execute(db)).rows;
  const doCardapio = itens.map((i) => ({
    id: i.id,
    nome: i.nome,
    categoria: i.categoria,
    precoCentavos: i.precoCentavos,
    situacao: i.situacao,
    voltaAs: i.voltaAs,
    escolhas: i.escolhas,
    alergenicos: alergenicosNoCardapio(fichas.get(i.id)),
    // O preço do cartão, calculado aqui (a tela do totem não importa o domínio).
    cartao: precoDoCartao(i),
  }));
  return {
    nomesDosAlergenicos: Object.fromEntries(nomes.map((x) => [x.codigo, x.nome])),
    // O cartão aparece só com a maquininha ligada a este totem e o provedor configurado no servidor (H86, H299).
    loja: { ...loja, pagamento: opcoes.pix !== null, cartao: opcoes.cartao === true },
    itens: doCardapio,
    // As fotos, a cozinha cheia e os atalhos do almoço (PR A3, H210 a H219).
    vitrine: await vitrineDoTotem(db, totem.unidadeId, doCardapio),
  };
}

// ---------------------------------------------------------------- revisar

type ItemDoPedido = z.output<typeof esquemaItemDoTotem>;

/** Um prêmio que a conta conectada pode trocar no totem, com a versão e o produto (só no servidor). */
type PremioDaContaNoTotem = PremioNoTotem & { versaoId: number; produtoId: number };

/**
 * Os prêmios que a conta conectada e confirmada pode trocar agora, pela função estreita do banco (totem_conta_premios: só para
 * membro ativo fora do serviço, com o Clube ligado; o totem não lê o Clube) e os pontos para trocar (os mesmos que a situação
 * mostra, H76). Cada prêmio é o produto no cardápio do TOTEM: ativo, "vende no totem", 1 unidade sem escolha (combo e produto
 * que pede escolha não servem de prêmio, como no online), no preço da loja (H1), e se está à venda agora (RC-09).
 */
async function premiosDaContaNoTotem(db: Banco, tokenResumo: string, unidadeId: number): Promise<{ saldo: number | null; premios: Map<number, PremioDaContaNoTotem> }> {
  const r = (
    await sql<{ premio_id: number; versao_id: number; nome: string; pontos: number; produto_id: number; saldo: number }>`
      SELECT premio_id, versao_id, nome, pontos, produto_id, saldo FROM totem_conta_premios(${tokenResumo})`.execute(db)
  ).rows;
  const premios = new Map<number, PremioDaContaNoTotem>();
  if (!r.length) return { saldo: null, premios };
  const ids = [...new Set(r.map((x) => x.produto_id))];
  const noTotem = new Set(
    (await sql<{ id: number }>`SELECT p.id FROM produto p JOIN categoria c ON c.id = p.categoria_id WHERE p.id = ANY(${ids}::int[]) AND p.ativo AND c.ativo AND p.vende_no_totem`.execute(db)).rows.map((x) => x.id),
  );
  const disp = noTotem.size ? await calcularDisponibilidade(db, { unidadeId, canal: "loja", produtoIds: [...noTotem], publico: true, cadaAdicionalUmaVez: true }) : new Map();
  for (const x of r) {
    if (!noTotem.has(x.produto_id)) continue;
    let valor: number | null = null;
    try {
      const preco = await calcularPrecoDoItem(db, x.produto_id, "loja", {});
      valor = preco.combo.length || preco.adicionais.length || preco.tamanho || preco.unitarioCentavos <= 0 ? null : preco.unitarioCentavos;
    } catch (e) {
      if (!(e instanceof ErroDeRegra)) throw e;
    }
    if (valor === null) continue;
    const d = disp.get(x.produto_id);
    const acabou = !!d && !vendavel(d.situacao);
    premios.set(x.premio_id, {
      premioId: x.premio_id,
      versaoId: x.versao_id,
      produtoId: x.produto_id,
      nome: x.nome,
      pontos: x.pontos,
      valorCentavos: valor,
      disponivel: !acabou,
      motivo: acabou ? PREMIO_ACABOU : null,
    });
  }
  return { saldo: r[0]!.saldo, premios };
}

/** A confirmação do celular como o banco a guarda (os valores que o próprio totem pediu) e o estado dela agora. */
type ConfirmacaoNoBanco = {
  estado: EstadoDaConfirmacaoNoTotem;
  desconto_tipo: string | null;
  desconto_centavos: number | null;
  subtotal_centavos: number | null;
  premios: number[] | null;
  resgate_pontos: number | null;
};
async function confirmacaoNoBanco(db: Banco, tokenResumo: string, autorizacaoId: string): Promise<ConfirmacaoNoBanco> {
  return (
    await sql<ConfirmacaoNoBanco>`SELECT estado, desconto_tipo, desconto_centavos, subtotal_centavos, premios, resgate_pontos
      FROM totem_conta_autorizacao_situacao(${tokenResumo}, ${autorizacaoId}::bigint)`.execute(db)
  ).rows[0]!;
}

/** O que o pedido usa com a confirmação do celular: o desconto (com a versão do Clube) e os prêmios (versão, produto e valor). */
type BeneficiosParaGravar = {
  desconto: (DescontoNoTotem & { clubeVersaoId: number | null }) | null;
  premios: PremioDaContaNoTotem[];
  resgatePontos: number;
  resgateCentavos: number;
};

/** As versões dos prêmios em ordem (como o banco guarda na autorização e compara no pedido). */
const versoesDosPremios = (premios: readonly { versaoId: number }[]) => premios.map((p) => p.versaoId).sort((a, b) => a - b);

/** H118: a tela do totem é pública; o desconto de funcionário aparece como "da sua conta" (o celular mostra o tipo). */
const textoDoDescontoNoTotem = (tipo: "funcionario" | "clube", texto: string) => (tipo === "funcionario" ? "Desconto da sua conta do app" : texto);

/**
 * Revisa o pedido do totem: tudo calculado aqui (preço da LOJA, H1; disponibilidade da loja, RC-09; só "vende no totem",
 * H7), nada confiado à tela. Não grava nada. A quantidade exata contra o estoque é conferida no "Pagar", pela reserva.
 * Com a conta do app conectada e confirmada (PR T3b partes 2a e 2b): os pontos, o desconto que ela tem direito (o maior entre
 * funcionário e Clube, pela regra única; em serviço, sem o Clube) e os prêmios escolhidos. O desconto e os prêmios só entram no
 * total com a confirmação no celular que bate com este pedido (`autorizacaoId`).
 */
async function revisar(
  db: Banco,
  totem: TotemNoServidor,
  modo: ModoNoTotem,
  pedido: ItemDoPedido[],
  /** A forma de pagar do "Pagar" (o Pix, ou a maquininha do totem-cartao.ts): nula, o pedido não pode ser pago aqui. */
  pix: { nome: string } | null,
  conta: EntradasDaContaNoTotem | null,
  extra: { premios: readonly { premioId: number }[]; autorizacaoId: string | null } = { premios: [], autorizacaoId: null },
): Promise<RevisaoNoTotem & { gravar: BeneficiosParaGravar | null; escolhidos: PremioDaContaNoTotem[] }> {
  const unidadeId = totem.unidadeId;
  const impedimentos: string[] = [];
  const [loja, config, fuso] = await Promise.all([lojaAgora(db, unidadeId), tetosDaLoja(db, unidadeId), fusoDa(db, unidadeId)]);
  if (!loja.aberta) impedimentos.push(`${TOTEM_FECHADO} (${loja.texto.toLocaleLowerCase("pt-BR")})`);
  const { itens, categoriaDe, paraEstimar } = await conferirItensDoCarrinho(db, { ponto: "totem", unidadeId, fuso }, pedido);
  if (itens.some((i) => i.problema)) impedimentos.push("Tire do pedido o que não está disponível (ou troque a escolha).");
  // O mesmo teto de unidades do pedido online (Configurações, Loja online; H40): um pedido grande vai ao caixa. Os prêmios contam.
  const unidades = pedido.reduce((t, i) => t + i.quantidade, 0) + extra.premios.length;
  if (unidades > config.unidadesPorPedido) impedimentos.push(`No máximo ${config.unidadesPorPedido} unidades por pedido no totem. Para um pedido maior, peça no caixa.`);
  if (!pix) impedimentos.push(PIX_DO_TOTEM_INDISPONIVEL);
  const subtotalCentavos = itens.reduce((t, i) => t + i.totalCentavos, 0);

  // A conta conectada e confirmada (PR T3b partes 2a e 2b).
  let daConta: ContaNoPedidoDoTotem | null = null;
  let gravar: BeneficiosParaGravar | null = null;
  let descontoCentavos = 0;
  const premiosDoPedido: PremioDaContaNoTotem[] = [];
  if (conta) {
    // O desconto: a regra única (a mesma do online), sobre os itens pagos que deram preço; convênio e presente nunca no totem
    // (H13, H116); em serviço, sem o Clube (decisão do responsável, 25/12, item 2). Os avisos da escolha não vão para a tela
    // pública do totem (H109).
    const pagos = pedido.flatMap((i, n) => {
      const it = itens[n]!;
      return it.unitarioCentavos === null ? [] : [{ categoriaId: categoriaDe.get(i.produtoId) ?? null, quantidade: i.quantidade, unitarioCentavos: it.unitarioCentavos }];
    });
    const escolha = escolherDescontoDaConta(conta, { itens: pagos, subtotalCentavos, taxaCentavos: 0 }, { clube: !conta.emServico }).desconto;
    const desconto =
      escolha && (escolha.tipo === "funcionario" || escolha.tipo === "clube") && escolha.centavos > 0 && escolha.centavos < subtotalCentavos
        ? { tipo: escolha.tipo, texto: textoDoDescontoNoTotem(escolha.tipo, escolha.texto), centavos: escolha.centavos, clubeVersaoId: escolha.clube?.versaoId ?? null }
        : null;
    // Os prêmios: só os que a conta pode trocar agora, no cardápio do totem.
    const lista = await premiosDaContaNoTotem(db, totem.tokenResumo, unidadeId);
    const premios: PremioNoTotem[] = [];
    /** A posição de cada prêmio do pedido na lista da tela. */
    const naTela: number[] = [];
    let problemaNosPremios = false;
    for (const pedidoDoPremio of extra.premios) {
      const x = lista.premios.get(pedidoDoPremio.premioId);
      if (!x) {
        problemaNosPremios = true;
        premios.push({ premioId: pedidoDoPremio.premioId, nome: "Prêmio", pontos: 0, valorCentavos: 0, disponivel: false, motivo: PREMIO_FORA_DO_CARDAPIO });
        continue;
      }
      if (!x.disponivel) problemaNosPremios = true;
      naTela.push(premios.length);
      premios.push({ premioId: x.premioId, nome: x.nome, pontos: x.pontos, valorCentavos: x.valorCentavos, disponivel: x.disponivel, motivo: x.motivo });
      premiosDoPedido.push(x);
    }
    // A regra das 3 conta o prêmio junto com os itens do mesmo produto (L4): o que passa do que sobra para o totem não está disponível.
    for (const k of await premiosAlemDaRegraDas3(db, { unidadeId, canal: "loja", itens: pedido, premios: premiosDoPedido })) {
      problemaNosPremios = true;
      premios[naTela[k]!] = { ...premios[naTela[k]!]!, disponivel: false, motivo: PREMIO_ACABOU };
    }
    const resgatePontos = premiosDoPedido.reduce((t, p) => t + p.pontos, 0);
    if (problemaNosPremios) impedimentos.push("Tire do pedido o prêmio que não está disponível.");
    else if (lista.saldo !== null && resgatePontos > lista.saldo) impedimentos.push(premioSemSaldo(lista.saldo, resgatePontos));
    const temBeneficio = !!desconto || premiosDoPedido.length > 0;
    // A confirmação do celular só vale se bate com o pedido de agora (o tipo e o valor do desconto, o subtotal, os prêmios).
    let autorizada = false;
    if (extra.autorizacaoId && temBeneficio && !problemaNosPremios) {
      const a = await confirmacaoNoBanco(db, totem.tokenResumo, extra.autorizacaoId);
      autorizada =
        a.estado === "autorizada" &&
        a.desconto_tipo === (desconto?.tipo ?? null) &&
        a.desconto_centavos === (desconto?.centavos ?? 0) &&
        a.subtotal_centavos === subtotalCentavos &&
        a.resgate_pontos === resgatePontos &&
        JSON.stringify(a.premios ?? []) === JSON.stringify(versoesDosPremios(premiosDoPedido));
    }
    if (premiosDoPedido.length && !autorizada && !problemaNosPremios) impedimentos.push(CONFIRME_A_TROCA_NO_CELULAR);
    if (autorizada) {
      descontoCentavos = desconto?.centavos ?? 0;
      gravar = { desconto, premios: premiosDoPedido, resgatePontos, resgateCentavos: premiosDoPedido.reduce((t, p) => t + p.valorCentavos, 0) };
    }
    daConta = {
      pontos: pontosNoTotem(conta, subtotalCentavos - descontoCentavos)?.pontos ?? 0,
      saldo: lista.saldo,
      desconto: desconto ? { tipo: desconto.tipo, texto: desconto.texto, centavos: desconto.centavos } : null,
      premios,
      disponiveis: [...lista.premios.values()]
        .sort((a, b) => a.pontos - b.pontos || a.nome.localeCompare(b.nome, "pt-BR") || a.premioId - b.premioId)
        .map(({ versaoId: _v, produtoId: _p, ...x }) => x),
      resgatePontos,
      autorizada,
      precisaConfirmar: temBeneficio && !autorizada,
    };
  } else if (extra.premios.length) impedimentos.push(TROCA_SEM_CONTA_NO_TOTEM);
  const totalCentavos = subtotalCentavos - descontoCentavos;

  // Previsão pela fila real (E16): comer aqui ou levar, os dois retiram no balcão. Os prêmios também vão para a cozinha.
  let previsao: PrevisaoNoTotem | null = null;
  const estimar = [...paraEstimar, ...premiosDoPedido.map((p) => ({ produtoId: p.produtoId, quantidade: 1 }))];
  if (estimar.length) {
    const [cenario, us] = await Promise.all([lerCenario(db, unidadeId), unidadesDasPartes(db, unidadeId, estimar)]);
    const f = faixaEHorario(cenario.agora, preverNoCenario(cenario, us, modo === "levar").prontoS);
    previsao = { texto: f.texto, previstoPara: f.previstoPara };
  }
  return {
    modo,
    itens,
    subtotalCentavos,
    descontoCentavos,
    totalCentavos,
    unidades,
    previsao,
    impedimentos,
    podePagar: impedimentos.length === 0 && totalCentavos > 0,
    conta: daConta,
    gravar,
    escolhidos: premiosDoPedido,
  };
}

/** A revisão como a tela recebe (sem o que só o servidor usa para gravar). */
const semGravar = ({ gravar: _g, escolhidos: _e, ...r }: RevisaoNoTotem & { gravar: unknown; escolhidos: unknown }): RevisaoNoTotem => r;

/**
 * "Revisar" (tela Seu pedido): o servidor confere e devolve linhas, total, previsão, se pode pagar e, com a conta do app
 * conectada e confirmada, os pontos, o desconto, os prêmios e se a confirmação no celular vale (sem travar nada: o "Pagar"
 * confere de novo, sob as travas).
 */
export async function revisarNoTotem(db: Banco, totem: TotemNoServidor, dados: unknown, opcoes: { pix: ProvedorPix | null }): Promise<RevisaoNoTotem> {
  const d = validar(esquemaRevisar, dados);
  const conta = await entradasDaContaNoTotem(db, totem.tokenResumo, { travar: false });
  return semGravar(await revisar(db, totem, d.modo, d.itens, opcoes.pix, conta, { premios: d.premios ?? [], autorizacaoId: d.autorizacaoId ?? null }));
}

// ---------------------------------------------------------------- a confirmação no celular (PR T3b parte 2b, migração 0151)

/**
 * "Confirmar no celular": o totem pede a confirmação do desconto e dos prêmios deste pedido (recalculados aqui, sem a memória da
 * tela). O banco confere o que a conta tem direito agora, sorteia os 2 dígitos e encerra a pedida anterior desta conexão; a tela
 * mostra os 2 dígitos e a pessoa os digita no celular DA PRÓPRIA CONTA (H113). Vale 10 minutos, uma vez, para esta conexão e
 * estes valores (nunca para um totem: nota B2 da revisão do PR 538).
 */
export async function pedirConfirmacaoNoTotem(db: Banco, totem: TotemNoServidor, dados: unknown, opcoes: { pix: ProvedorPix | null }): Promise<ConfirmacaoPedidaNoTotem> {
  const d = validar(esquemaPedirConfirmacao, dados);
  const conta = await entradasDaContaNoTotem(db, totem.tokenResumo, { travar: false });
  if (!conta) throw new ErroDeRegra("conflito", CONTA_SAIU_DO_TOTEM);
  const rev = await revisar(db, totem, d.modo, d.itens, opcoes.pix, conta, { premios: d.premios ?? [], autorizacaoId: null });
  const c = rev.conta!;
  // Só o que impede a confirmação: o pedido em si (itens, loja, Pix) e os prêmios. "Confirme no celular" é o que se vai fazer.
  const impedimento = rev.impedimentos.find((i) => i !== CONFIRME_A_TROCA_NO_CELULAR);
  if (impedimento) throw new ErroDeRegra("conflito", impedimento);
  if (!c.desconto && !rev.escolhidos.length) throw new ErroDeRegra("conflito", NADA_PARA_CONFIRMAR);
  const r = await semImpasse(
    async () =>
      (
        await sql<{ resultado: "ok" | "sem_conta" | "nao_vale" | "sem_pontos" | "sem_premio"; autorizacao_id: string | null; digitos: string | null; expira_em: Date | null }>`
          SELECT resultado, autorizacao_id, digitos, expira_em FROM totem_conta_pedir_confirmacao(${totem.tokenResumo}, ${c.desconto?.tipo ?? null}::text,
            ${c.desconto?.centavos ?? 0}::int, ${rev.subtotalCentavos}::int, ${versoesDosPremios(rev.escolhidos)}::int[])`.execute(db)
      ).rows[0]!,
  );
  if (r.resultado === "sem_conta") throw new ErroDeRegra("conflito", CONTA_SAIU_DO_TOTEM);
  if (r.resultado === "nao_vale") throw new ErroDeRegra("conflito", DESCONTO_NAO_VALE_NO_TOTEM);
  if (r.resultado === "sem_pontos") throw new ErroDeRegra("conflito", PONTOS_NAO_DAO_NO_TOTEM);
  if (r.resultado !== "ok") throw new ErroDeRegra("conflito", PREMIO_MUDOU_NO_TOTEM);
  return {
    autorizacaoId: String(r.autorizacao_id),
    digitos: r.digitos!,
    venceEm: new Date(r.expira_em!).toISOString(),
    descontoCentavos: c.desconto?.centavos ?? 0,
    resgatePontos: c.resgatePontos,
    totalCentavos: rev.subtotalCentavos - (c.desconto?.centavos ?? 0),
  };
}

/** A situação da confirmação que este totem pediu (a tela pergunta a cada poucos segundos enquanto mostra os 2 dígitos). */
export async function situacaoDaConfirmacaoNoTotem(db: Banco, totem: TotemNoServidor, autorizacaoId: unknown): Promise<SituacaoDaConfirmacaoNoTotem> {
  const id = validar(esquemaAutorizacao, autorizacaoId);
  return { estado: (await confirmacaoNoBanco(db, totem.tokenResumo, id)).estado };
}

// ---------------------------------------------------------------- pagar

/**
 * A cobrança deste totem (nula: não existe ou é de outro totem; responde igual). Pela função do banco (o papel do totem não lê
 * as cobranças nem os pedidos dos outros: nem o "copia e cola", nem a chave, nem o nome).
 */
async function cobrancaDoTotem(db: Banco, totem: TotemNoServidor, cobrancaId: number) {
  return (
    await sql<{
      id: number;
      pedido_id: number;
      estado: string;
      motivo: string | null;
      valor_centavos: number;
      copia_e_cola: string | null;
      expira_em: Date | null;
      pago_em: Date | null;
      txid: string | null;
      fim: string | null;
    }>`SELECT id, pedido_id, estado, motivo, valor_centavos, copia_e_cola, expira_em, pago_em, txid, fim FROM totem_cobranca(${totem.tokenResumo}, ${cobrancaId})`.execute(db)
  ).rows[0];
}

const paraTela = (c: { id: number; pedido_id: number; valor_centavos: number; copia_e_cola: string | null; expira_em: Date | null }): CobrancaDoTotem => {
  if (!c.copia_e_cola || !c.expira_em) throw new ErroDeRegra("conflito", PIX_NAO_GERADO);
  return { cobrancaId: c.id, pedidoId: c.pedido_id, valorCentavos: c.valor_centavos, copiaECola: c.copia_e_cola, venceEm: new Date(c.expira_em).toISOString() };
};

/**
 * Revisão do PR 538, B4: entre as travas e o INSERT a sessão da conta pode acabar (a pessoa saiu da conta no celular, a sessão
 * venceu) ou a pessoa pode entrar no turno (os pontos que o código calculou deixam de ser os do banco). O banco recusa o pedido
 * (gatilhos da 0141); aqui a recusa vira a frase do que fazer, sem nada cobrado (a transação volta inteira).
 */
async function comAContaTraduzida<T>(gravar: Promise<T>, comConta: boolean): Promise<T> {
  try {
    return await gravar;
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    const x = e as { code?: string; hint?: string; constraint?: string };
    if (comConta && /só entra no pedido do totem/.test(m)) throw new ErroDeRegra("conflito", CONTA_SAIU_DO_TOTEM);
    if (comConta && /Pontos do Clube que não conferem/.test(m)) throw new ErroDeRegra("conflito", CONTA_MUDOU_NO_TOTEM);
    // PR T3b parte 2b (migração 0151): a confirmação do celular que não vale (outra conexão, vencida, encerrada, outro valor), já
    // usada (o índice único), a pessoa que entrou no turno (sem Clube nem troca), o desconto que deixou de valer e a troca que o
    // saldo ou o prêmio não cobrem mais. Tudo volta: nada é cobrado.
    if (comConta && x.hint === "totem_sem_autorizacao") throw new ErroDeRegra("conflito", CONFIRMACAO_NAO_VALE);
    if (comConta && x.code === "23505" && x.constraint === "loja_pedido_autorizacao_uso") throw new ErroDeRegra("conflito", CONFIRMACAO_JA_USADA);
    if (comConta && x.hint === "totem_em_servico") throw new ErroDeRegra("conflito", CONTA_MUDOU_NO_TOTEM);
    if (comConta && /^Desconto (do Clube|de funcionário)/.test(m)) throw new ErroDeRegra("conflito", DESCONTO_NAO_VALE_NO_TOTEM);
    if (comConta && /^Troca de pontos do Clube que não confere/.test(m)) throw new ErroDeRegra("conflito", PONTOS_NAO_DAO_NO_TOTEM);
    if (comConta && trocaRecusada(e)) throw new ErroDeRegra("conflito", PREMIO_MUDOU_NO_TOTEM);
    throw e;
  }
}

/**
 * A outra forma de pagar do "Pagar" do totem (Totem T5-2a): a maquininha ao lado do totem (totem-cartao.ts). O "Pagar" é o
 * mesmo (a chave, os limites, a revisão, o pedido, os itens e a reserva, numa transação); muda a cobrança gravada e o que se
 * faz com o provedor depois.
 */
export interface CartaoNoPagarDoTotem<T> {
  /** O provedor (nome curto do sistema). */
  readonly nome: string;
  /** Quanto dura a reserva do estoque (o prazo da cobrança mais a folga). */
  readonly reservaMinutos: number;
  /** O texto do limite de pedidos esperando o pagamento por totem (H40), sem falar em Pix. */
  readonly comPagamentoAberto: string;
  /** Grava a cobrança em "criando", na transação do "Pagar", e devolve o número dela. */
  gravar(trx: Banco, c: { lojaPedidoId: number; pedidoId: number; valorCentavos: number }): Promise<number>;
  /** A mesma chave de novo (toque duplo, tela recarregada): a cobrança que já existe. */
  repetido(db: Banco, pagamentoId: number): Promise<T>;
  /** Depois da transação: manda a cobrança ao provedor. */
  depois(db: Banco, c: { pagamentoId: number; pedidoId: number; valorCentavos: number }): Promise<T>;
}

/**
 * "Pagar com Pix" no totem. Uma transação grava o pedido aguardando o pagamento, a reserva de estoque e a cobrança em
 * "criando"; depois o provedor gera o Pix de 15 minutos. A mesma chave devolve a mesma cobrança (nada novo gravado).
 */
export async function pagarNoTotem(
  db: Banco,
  totem: TotemNoServidor,
  dados: unknown,
  pix: ProvedorPix | null,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<CobrancaDoTotem> {
  return pagarNoTotemPelo<CobrancaDoTotem>(db, totem, dados, pix, null, opcoes);
}

/** O "Pagar" do totem com o Pix (`pix`) ou com a maquininha (`cartao`, Totem T5-2a: só pelo pagarComCartaoNoTotem). */
export async function pagarNoTotemPelo<T>(
  db: Banco,
  totem: TotemNoServidor,
  dados: unknown,
  pix: ProvedorPix | null,
  cartao: CartaoNoPagarDoTotem<T> | null,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<CobrancaDoTotem | T> {
  const d = validar(esquemaPagar, dados);
  const chaveNoBanco = resumoDaChaveDoCarrinho(d.chave);
  if (!pix && !cartao) throw new ErroDeRegra("conflito", PIX_DO_TOTEM_INDISPONIVEL);
  const ator = await atorDoTotemTecnico(db, totem.unidadeId);
  // A espera máxima pela trava do estoque na reserva (plano G3, PR 5; decisão 0027): lida antes de abrir a transação.
  const esperaMaximaMs = esperaDoEstoqueMs();
  type Criado = { repetido: number } | { pagamentoId: number; pedidoId: number; valorCentavos: number };
  const umaTentativa = () => db.transaction().execute(async (trx): Promise<Criado> => {
    // 1. A chave do carrinho: a mesma chave, no mesmo totem, devolve a mesma cobrança. No banco fica só o RESUMO da chave
    // (Portão 3, M5, migração 0132), como no pedido online; a trava também é pelo resumo (a mesma do "Pagar" da loja).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${chaveNoBanco}`}))`.execute(trx);
    // Pela função do banco: o papel do totem não lê as chaves dos pedidos (as do online são o segredo do carrinho do cliente).
    // A função compara com loja_pedido.chave: recebe o resumo pronto.
    const ja = (await sql<{ totem_id: number | null; pagamento: number | null }>`SELECT totem_id, pagamento FROM totem_chave_usada(${chaveNoBanco})`.execute(trx)).rows[0];
    if (ja) {
      if (ja.totem_id !== totem.id || ja.pagamento === null) throw new ErroDeRegra("conflito", "Este pedido já foi feito. Recomece o pedido.");
      // O valor gravado tem de ser o total que a pessoa viu agora (B3 da revisão do PR 660; Pix e cartão): senão, a de antes não volta.
      const gravado = (await sql<{ valor_centavos: number }>`SELECT valor_centavos FROM totem_cobranca(${totem.tokenResumo}, ${ja.pagamento})`.execute(trx)).rows[0];
      if (!gravado || gravado.valor_centavos !== d.totalVistoCentavos) throw new ErroDeRegra("conflito", CHAVE_COM_OUTRO_TOTAL);
      return { repetido: ja.pagamento };
    }
    // 2. Os limites do APARELHO (H40), sob a trava do totem: dois "Pagar" do mesmo totem passam um de cada vez.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`totem_pedido:${totem.id}`}))`.execute(trx);
    // Na hora: os que esperam o Pix e os pagos; cancelado, vencido e o Pix que não foi gerado não contam (revisão do PR T2a, L2).
    const conta = (await sql<{ abertos: number; na_hora: number }>`SELECT abertos, na_hora FROM totem_pedidos_na_hora(${totem.id})`.execute(trx)).rows[0]!;
    if (conta.abertos >= ABERTOS_POR_TOTEM) throw new ErroDeRegra("conflito", cartao?.comPagamentoAberto ?? TOTEM_COM_PIX_ABERTO);
    if (conta.na_hora >= PEDIDOS_POR_HORA_POR_TOTEM) throw new ErroDeRegra("bloqueado", TOTEM_NO_LIMITE);
    // Um pagamento no cartão deste totem ainda na maquininha (Totem T5-2c, H298): o Pix não sai enquanto ele não terminar (o
    // cliente pode estar pagando nela). O cartão novo passa pela regra da maquininha (H83, H243), que cancela ou espera a anterior.
    if (!cartao && (await cartaoEmAndamentoNoTotem(trx, totem.id))) throw new ErroDeRegra("conflito", CARTAO_EM_ANDAMENTO_NO_TOTEM);
    // E o contrário (L4): com um Pix aberto neste totem, o cartão não sai (quem está ali pode estar pagando o QR).
    if (cartao && (await cobrancaAbertaNoTotem(trx, totem.id, "pix"))) throw new ErroDeRegra("conflito", PIX_ABERTO_NO_TOTEM);
    // 2b. A conta do app (PR T3b parte 2a), na ordem das travas do plano: a da conta (a mesma da 0124: conectar e "Desconectar"
    // no celular esperam este "Pagar"), a linha do totem FOR SHARE (o totem não desconecta, não troca de conta e não é revogado
    // até o fim) e as regras do Clube (compartilhada); depois, a conexão relida. Tudo isso ANTES do pedido e do estoque. A tela
    // e o servidor têm de concordar sobre haver conta (H102).
    const daConta = d.comConta ? await entradasDaContaNoTotem(trx, totem.tokenResumo, { travar: true }) : null;
    if (d.comConta && !daConta) throw new ErroDeRegra("conflito", CONTA_SAIU_DO_TOTEM);
    if (!d.comConta && (await entradasDaContaNoTotem(trx, totem.tokenResumo, { travar: false }))) throw new ErroDeRegra("conflito", CONTA_ENTROU_NO_TOTEM);
    // 3. Tudo de novo, dentro da transação e sem a memória da revisão. Com a confirmação do celular (PR T3b parte 2b): ela tem de
    // bater com o pedido de agora (senão, nada é gravado e a tela pede a confirmação de novo).
    const rev = await revisar(trx, totem, d.modo, d.itens, cartao ?? pix, daConta, { premios: d.premios ?? [], autorizacaoId: d.autorizacaoId ?? null });
    if (d.autorizacaoId && daConta && !rev.conta?.autorizada) {
      const a = await confirmacaoNoBanco(trx, totem.tokenResumo, d.autorizacaoId);
      throw new ErroDeRegra("conflito", a.estado === "usada" ? CONFIRMACAO_JA_USADA : CONFIRMACAO_NAO_VALE);
    }
    if (!rev.podePagar) throw new ErroDeRegra("conflito", rev.impedimentos[0] ?? "O pedido não pode ser pago agora.");
    if (rev.totalCentavos !== d.totalVistoCentavos)
      throw new ErroDeRegra("conflito", `O total mudou para ${reais(rev.totalCentavos)}. Confira o pedido e toque em Pagar de novo.`);
    const config = await tetosDaLoja(trx, totem.unidadeId);
    // 4. O pedido (canal loja; comer aqui = balcão, levar = retirada; H3, H38), aberto pelo autor técnico do totem (H39).
    const pedidoId = (
      await sql<{ id: number }>`
        INSERT INTO pedido (unidade_id, tipo, canal, nome, nome_na_tv, aberto_por)
        VALUES (${totem.unidadeId}, ${d.modo === "aqui" ? "balcao" : "retirada"}, 'loja', ${d.nome ?? null}, ${d.nomeNaTv === true && !!d.nome}, ${ator.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const p = await travarPedido(trx, ator, pedidoId);
    let rodadaId = 0;
    for (const [n, i] of d.itens.entries()) {
      const r = await inserirItem(trx, totem.unidadeId, p, { pedidoId, produtoId: i.produtoId, quantidade: i.quantidade, escolha: i.escolha, observacao: i.observacao ?? undefined }, { usuarioId: ator.usuarioId });
      rodadaId = r.rodadaId;
      const visto = rev.itens[n]!;
      // O preço da LOJA (H1) que o cliente viu e vai pagar fica gravado no item (o envio não o troca; decisão 0057).
      const preco = await calcularPrecoDoItem(trx, i.produtoId, "loja", (i.escolha ?? {}) as EscolhaDoItem);
      if (preco.unitarioCentavos !== visto.unitarioCentavos) throw new ErroDeRegra("conflito", PRECO_MUDOU_AGORA);
      await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos * i.quantidade},
        preco = ${JSON.stringify(preco)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
    }
    // 4b. Os prêmios trocados por pontos (PR T3b parte 2b; só com a confirmação do celular): o item do produto (1 unidade, sem
    // escolha) no preço da loja e a linha da troca, que o banco confere (clube_resgate_item_confere, 0151). Os pontos saem UMA
    // vez, no INSERT do pedido do totem (loja_pedido_resgata_pontos), e voltam se o Pix vencer, falhar ou for cancelado.
    const beneficios = rev.gravar;
    for (const premio of beneficios?.premios ?? []) {
      const r = await inserirItem(trx, totem.unidadeId, p, { pedidoId, produtoId: premio.produtoId, quantidade: 1 }, { usuarioId: ator.usuarioId });
      rodadaId = r.rodadaId;
      const preco = await calcularPrecoDoItem(trx, premio.produtoId, "loja", {});
      if (preco.unitarioCentavos !== premio.valorCentavos) throw new ErroDeRegra("conflito", PRECO_MUDOU_AGORA);
      await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos}, preco = ${JSON.stringify(preco)}::jsonb
        WHERE id = ${r.itemId}`.execute(trx);
      await comAContaTraduzida(
        sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
          VALUES (${r.itemId}, ${pedidoId}, ${premio.premioId}, ${premio.versaoId}, ${premio.pontos}, ${premio.valorCentavos})`.execute(trx),
        true,
      );
    }
    // 5. A reserva da rodada inteira: o Pix de 15 minutos mais a folga, com os tetos da loja online (H40).
    const reserva = await reservarRodadaNaTrx(trx, ator, p, rodadaId, cartao?.reservaMinutos ?? PIX_DO_TOTEM_MINUTOS + FOLGA_DA_RESERVA_MINUTOS, {
      porcentoDoLivre: config.porcentoDoLivre,
      porcentoGeralDoLivre: config.porcentoGeralDoLivre,
      esperaMaximaMs,
    });
    if ("faltam" in reserva) throw new ErroDeRegra("conflito", SEM_ESTOQUE_NO_TOTEM);
    // 6. O pedido do totem (o banco confere o totem, o pedido, os itens e o preço da loja) e a cobrança em "criando". Com a conta:
    // só o número da conexão (o banco confere que ela vale e grava a conta dela) e os pontos, calculados aqui e conferidos pelo
    // banco com a mesma conta (exatos; zero para quem está em serviço). Ganhos só no Pago com a cozinha (0094), uma vez.
    // Com a confirmação do celular: o desconto (tipo, valor e a versão do Clube), a troca (pontos e valor) e o número da
    // autorização; o banco confere tudo contra a autorização (a mesma conexão, autorizada, no prazo, uma vez, os mesmos valores).
    const pontos = daConta ? pontosNoTotem(daConta, rev.totalCentavos) : null;
    const desconto = beneficios?.desconto ?? null;
    const lojaPedidoId = (
      await comAContaTraduzida(sql<{ id: number }>`
        INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id,
          totem_conexao_id, clube_pontos, clube_pontos_versao_id, desconto_tipo, clube_versao_id, resgate_pontos, resgate_centavos, totem_autorizacao_id)
        VALUES (${pedidoId}, ${chaveNoBanco}, 'retirada', ${rev.subtotalCentavos}, 0, ${rev.descontoCentavos}, ${rev.totalCentavos}, 'totem', ${totem.id},
          ${daConta?.conexaoId ?? null}::bigint, ${pontos?.pontos ?? 0}, ${pontos?.versaoId ?? null}::int,
          ${desconto?.tipo ?? null}::text, ${desconto?.tipo === "clube" ? desconto.clubeVersaoId : null}::int,
          ${beneficios?.resgatePontos ?? 0}, ${beneficios?.resgateCentavos ?? 0}, ${beneficios ? d.autorizacaoId! : null}::bigint) RETURNING id`.execute(trx), daConta !== null)
    ).rows[0]!.id;
    const pagamentoId = cartao
      ? await cartao.gravar(trx, { lojaPedidoId, pedidoId, valorCentavos: rev.totalCentavos })
      : (
          await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${lojaPedidoId}, 'pix', ${pix!.nome}, ${rev.totalCentavos}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
    return { pagamentoId, pedidoId, valorCentavos: rev.totalCentavos };
  });
  // A conferência da ficha recusou a reserva (0213, Segurança S6; a ficha mudou no meio, S5-H1): mais UMA tentativa, numa
  // transação nova (a primeira voltou inteira). Recusada de novo: nada gravado nem cobrado; o cliente confere e toca de novo e a
  // gerência é avisada (revisão do PR 769, L2).
  const criado = await umaTentativa()
    .catch((e: unknown) => (fichaNaoConferiu(e) ? umaTentativa() : Promise.reject(e)))
    .catch(async (e: unknown) => {
      const ficha = fichaNaoConferiu(e);
      if (ficha) {
        const produtos = [...new Set(d.itens.map((i) => i.produtoId))];
        console.error(JSON.stringify({ nivel: "erro", mensagem: "a conferência da ficha recusou o pedido do totem duas vezes seguidas", motivo: ficha, produtos }));
        // A gerência é avisada pela função estreita do banco (0213; um aviso por hora por unidade, só os produtos).
        await sql`SELECT totem_ficha_divergente_avisar(${totem.tokenResumo}, ${produtos}::int[])`.execute(db).catch((x: unknown) => {
          console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao gravar o alerta da ficha divergente do totem", erro: (x as { code?: string }).code ?? "desconhecido" }));
        });
        throw new ErroDeRegra("conflito", CARDAPIO_MUDOU_AGORA);
      }
      // A trava do estoque passou da espera máxima (55P03, plano G3, PR 5): a transação inteira voltou (nenhum pedido, reserva,
      // cobrança, ponto do Clube nem confirmação do celular gasta). Só aqui, fora da transação, vira "Toque em Pagar de novo".
      throw traduzirEsperaDoEstoque(e, "totem");
    });

  if (cartao) return "repetido" in criado ? cartao.repetido(db, criado.repetido) : cartao.depois(db, criado);
  if (!pix) throw new ErroDeRegra("conflito", PIX_DO_TOTEM_INDISPONIVEL);
  if ("repetido" in criado) {
    // O toque duplo chega enquanto o primeiro ainda espera o provedor gerar o Pix: espera o mesmo tempo que o primeiro.
    const limite = Date.now() + (opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS) + 1000;
    let c = await cobrancaDoTotem(db, totem, criado.repetido);
    while (c?.estado === "criando" && Date.now() < limite) {
      await new Promise((ok) => setTimeout(ok, 100));
      c = await cobrancaDoTotem(db, totem, criado.repetido);
    }
    // A mesma chave numa cobrança que não é de Pix (o cartão da maquininha): o pedido já existe com outra forma (L1, PR 633).
    if (!c || c.estado !== "aguardando" || !c.copia_e_cola) throw new ErroDeRegra("conflito", "Este pedido já foi feito. Recomece o pedido.");
    return paraTela(c);
  }
  // 7. Fora da transação: o provedor gera o Pix. Falhou: nada foi cobrado, a reserva é solta e o pedido cancelado.
  try {
    const c = await comLimite(
      pix.criarCobranca({ valorCentavos: criado.valorCentavos, validadeSegundos: PIX_DO_TOTEM_MINUTOS * 60, descricao: `Pedido do totem ${criado.pedidoId}` }),
      opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS,
    );
    conferirCobrancaCriada(c);
    await sql`UPDATE loja_pagamento SET estado = 'aguardando', txid = ${c.txid}, copia_e_cola = ${c.copiaECola}, expira_em = ${c.expiraEm}
      WHERE id = ${criado.pagamentoId} AND estado = 'criando'`.execute(db);
  } catch {
    await encerrarSemPagamento(db, criado.pagamentoId, "falhou");
    throw new ErroDeRegra("conflito", PIX_NAO_GERADO);
  }
  const c = await cobrancaDoTotem(db, totem, criado.pagamentoId);
  if (!c) throw new Error("Cobrança do totem sumiu depois de gravada.");
  return paraTela(c);
}

// ---------------------------------------------------------------- situação e cancelar

/** A previsão do pedido pago, pela fila real (a rodada mais demorada), sem ler os textos dos outros pedidos. */
async function previsaoDoPedido(db: Banco, totem: TotemDoAparelho, pedidoId: number): Promise<PrevisaoNoTotem | null> {
  const rodadas = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`.execute(db)).rows.map((r) => r.id);
  if (!rodadas.length) return null;
  const c = await lerCenario(db, totem.unidadeId);
  let pior: number | null = null;
  for (const r of rodadas) {
    const e = estimarRodadaNoCenario(c, r, true);
    if (e && !e.pronta && (pior === null || e.prontoS > pior)) pior = e.prontoS;
  }
  return pior === null ? null : previsaoParaOCliente(c.agora.getTime(), pior);
}

/** A forma da cobrança deste totem (nula: não existe). O papel do totem lê a coluna; quem a chama já conferiu o totem. */
async function formaDaCobranca(db: Banco, cobrancaId: number): Promise<string | null> {
  return (await sql<{ forma: string }>`SELECT forma FROM loja_pagamento WHERE id = ${cobrancaId}`.execute(db)).rows[0]?.forma ?? null;
}

/**
 * A situação do pagamento do Pix (a tela pergunta a cada poucos segundos). Só lê: a tela nunca confirma nada. Só a cobrança do
 * Pix (revisão do PR 645, L2): a do cartão tem a rota dela (situacaoDoCartaoNoTotem), e a resposta de uma pela outra levaria a
 * tela a tratar a maquininha como Pix.
 */
export async function situacaoNoTotem(db: Banco, totem: TotemNoServidor, cobrancaId: unknown): Promise<SituacaoNoTotem> {
  const id = validar(idDaCobranca, cobrancaId);
  if ((await formaDaCobranca(db, id)) !== "pix") throw new ErroDeRegra("nao_encontrado", COBRANCA_NAO_ENCONTRADA);
  return situacaoDaCobrancaNoTotem(db, totem, id);
}

/**
 * A situação de uma cobrança deste totem, de qualquer forma (o Pix acima; o cartão em totem-cartao.ts, para a senha e a
 * devolução). Não existe ou é de outro totem: "não encontrada".
 */
export async function situacaoDaCobrancaNoTotem(db: Banco, totem: TotemNoServidor, id: number): Promise<SituacaoNoTotem> {
  const c = await cobrancaDoTotem(db, totem, id);
  if (!c) throw new ErroDeRegra("nao_encontrado", COBRANCA_NAO_ENCONTRADA);
  switch (c.estado) {
    case "criando":
    case "aguardando":
      return { estado: "aguardando", valorCentavos: c.valor_centavos, copiaECola: c.copia_e_cola, venceEm: c.expira_em ? new Date(c.expira_em).toISOString() : null };
    case "pago": {
      // A senha do dia (T2b, migração 0123): o banco a deu na confirmação, na mesma transação da liberação. O totem lê só a
      // do próprio pedido, pelo token do aparelho e pela cobrança (como totem_cobranca).
      // Sem senha (pago antes da 0123, ou passado o teto do dia, H62): o número do pedido no lugar.
      const numero = (await sql<{ n: number | null }>`SELECT totem_senha_do_pedido(${totem.tokenResumo}, ${c.id}) AS n`.execute(db)).rows[0]!.n;
      return { estado: "pago", pedidoId: c.pedido_id, senha: numero === null ? String(c.pedido_id) : textoDaSenha(numero), pagoEm: new Date(c.pago_em!).toISOString(), previsao: c.fim ? null : await previsaoDoPedido(db, totem, c.pedido_id) };
    }
    case "estorno_pendente":
    case "estornado":
      return { estado: "devolvido", pedidoId: c.pedido_id };
    default:
      // O Pix que o banco disse pago e que não confirmou no prazo (revisão do PR 744): separado, nunca "vencido".
      return c.motivo === "cobranca_encerrada" ? { estado: "cancelado" } : c.motivo === "sem_confirmacao" ? { estado: "sem_confirmacao" } : { estado: "vencido" };
  }
}

/**
 * Cancelar no totem (Recomeçar, Cancelar, inatividade; H42). Antes, pergunta ao provedor: já pago, NÃO cancela (o pedido vai
 * para a cozinha pelo aviso ou pela conferência do worker). Não pago (ou o provedor não respondeu): encerra a cobrança, solta
 * a reserva e cancela o pedido. Se o Pix chegar mesmo assim, o motor devolve o valor inteiro sozinho. Repetir não faz nada.
 */
export async function cancelarNoTotem(
  db: Banco,
  totem: TotemNoServidor,
  cobrancaId: unknown,
  pix: ProvedorPix | null,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<SituacaoNoTotem> {
  const id = validar(idDaCobranca, cobrancaId);
  const c = await cobrancaDoTotem(db, totem, id);
  // Só a cobrança do Pix (revisão do PR 645, L2): a do cartão é cancelada pela maquininha (cancelarCartaoNoTotem), nunca aqui.
  if (!c || (await formaDaCobranca(db, id)) !== "pix") throw new ErroDeRegra("nao_encontrado", COBRANCA_NAO_ENCONTRADA);
  if ((c.estado === "aguardando" || c.estado === "criando") && c.txid && pix) {
    let paga = false;
    try {
      paga = (await comLimite(pix.consultarCobranca(c.txid), opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS))?.situacao === "paga";
    } catch (e) {
      // Sem resposta: cancela (se tiver sido pago, a devolução automática cuida). Só o código do erro no registro.
      console.error(JSON.stringify({ nivel: "aviso", mensagem: "totem: o provedor não respondeu ao cancelar; cancelado assim mesmo", provedor: pix.nome, erro: codigoDoErro(e) }));
    }
    if (paga) throw new ErroDeRegra("conflito", PIX_JA_PAGO);
  }
  // O banco já disse que este Pix foi pago (o fato da H270), sem confirmar (revisão do PR 744, L1): o cancelar encerra "sem
  // confirmação" (o totem mostra "Não conseguimos confirmar o pagamento"; se confirmar depois, vai para a devolução), nunca
  // "cancelado" ("nada foi cobrado"). O papel do totem pergunta pela função estreita (só sim ou não; migração 0207), DENTRO da
  // transação que encerra, com a cobrança travada (revisão do PR 753, L2): o fato gravado no meio do caminho também é visto.
  await encerrarSemPagamento(db, id, "falhou", "cobranca_encerrada", totem.id, async (trx) =>
    (await sql<{ v: boolean }>`SELECT totem_cobranca_pago_visto(${totem.tokenResumo}, ${id}) AS v`.execute(trx)).rows[0]!.v ? "sem_confirmacao" : "cobranca_encerrada",
  );
  const depois = await situacaoDaCobrancaNoTotem(db, totem, id);
  if (depois.estado === "pago") throw new ErroDeRegra("conflito", PIX_JA_PAGO);
  return depois;
}
