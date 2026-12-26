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
import { cardapioDaUnidade } from "./cardapio";
import { vendavel, type SituacaoDoProduto } from "./cardapio-comum";
import { reais } from "./caixa-comum";
import { calcularDisponibilidade } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import { estimarRodadaNoCenario, faixaEHorario, lerCenario, preverNoCenario, unidadesDasPartes } from "./estimativa";
import { publicoDasFichasDosProdutos } from "./fichas";
import { textoDaSituacao, type MotivoFechado } from "./horarios-comum";
import { previsaoParaOCliente } from "./loja-acompanhar-comum";
import { alergenicosNoCardapio, FORA_DO_CARDAPIO } from "./loja-online";
import { CONFIG_PADRAO_DA_LOJA_ONLINE, LINHAS_NO_CARRINHO, type ItemRevisado } from "./loja-online-comum";
import { esquemaItem, textoOpcional } from "./loja-online-esquemas";
import { atorDoTotemTecnico, encerrarSemPagamento, FOLGA_DA_RESERVA_MINUTOS, resumoDaChaveDoCarrinho } from "./loja-pagamento";
import { PIX_NAO_GERADO } from "./loja-pagamento-comum";
import { inserirItem, reservarRodadaNaTrx, travarPedido } from "./pedidos";
import { textoDaSenha } from "./pedidos-comum";
import { detalheDoPreco } from "./pedidos-consulta";
import { comLimite, ESPERA_DO_PROVEDOR_MS } from "./pix";
import { codigoDoErro, conferirCobrancaCriada, type ProvedorPix } from "./pix-provedor";
import { calcularPrecoDoItem } from "./preco-do-item";
import { entradasDaContaNoTotem, pontosNoTotem, type EntradasDaContaNoTotem } from "./totem-conta";
import type { EscolhaDoItem } from "./produtos-comum";
import {
  ABERTOS_POR_TOTEM,
  COBRANCA_NAO_ENCONTRADA,
  CONTA_ENTROU_NO_TOTEM,
  CONTA_MUDOU_NO_TOTEM,
  CONTA_SAIU_DO_TOTEM,
  PEDIDOS_POR_HORA_POR_TOTEM,
  PIX_DO_TOTEM_INDISPONIVEL,
  PIX_DO_TOTEM_MINUTOS,
  PIX_JA_PAGO,
  SEM_ESTOQUE_NO_TOTEM,
  TOTEM_COM_PIX_ABERTO,
  TOTEM_FECHADO,
  TOTEM_NO_LIMITE,
  type CardapioDoTotemNoServidor,
  type CobrancaDoTotem,
  type ModoNoTotem,
  type PrevisaoNoTotem,
  type RevisaoNoTotem,
  type SituacaoNoTotem,
} from "./totem-pedido-comum";
import type { TotemDoAparelho } from "./totens-comum";
import { validar } from "./validar";

/**
 * O totem conferido por `exigirTotem`, com o resumo do token do cookie: as leituras da cobrança vão ao banco com ele (revisão
 * do PR T2a, MÉDIO 5), e o banco só devolve a cobrança do totem desse token.
 */
export type TotemNoServidor = TotemDoAparelho & { tokenResumo: string };

export * from "./totem-pedido-comum";

const PRECO_MUDOU_AGORA = "O preço mudou agora. Confira o pedido e toque em Pagar de novo.";
const NAO_VENDE_NO_TOTEM = "Este produto não está à venda no totem. Peça no caixa.";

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
};
const esquemaRevisar = z.object(esquemaPedido, { error: "Pedido em formato inválido." }).strict();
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
    },
    { error: "Pedido em formato inválido." },
  )
  .strict();
const idDaCobranca = z.number({ error: COBRANCA_NAO_ENCONTRADA }).int(COBRANCA_NAO_ENCONTRADA).positive(COBRANCA_NAO_ENCONTRADA).max(2_147_483_647, COBRANCA_NAO_ENCONTRADA);

// ---------------------------------------------------------------- leitura comum

async function fusoDa(db: Banco, unidadeId: number): Promise<string> {
  return (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]?.fuso ?? "America/Sao_Paulo";
}
const horaLocal = (d: Date, fuso: string) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: fuso }).format(d);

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
 * O cardápio do totem: o da loja (preço, horário, disponibilidade e escolhas do canal loja; RC-09), só com o que está
 * marcado "vende no totem", e os alérgenos da ficha (H34). Nada de custo, estoque em número ou nome de funcionário.
 */
export async function cardapioDoTotem(db: Banco, totem: TotemDoAparelho, opcoes: { pix: ProvedorPix | null }): Promise<CardapioDoTotemNoServidor> {
  const [loja, todos] = await Promise.all([lojaAgora(db, totem.unidadeId), cardapioDaUnidade(db, totem.unidadeId, "loja")]);
  const marcados = await vendemNoTotem(db, todos.map((i) => i.id));
  const itens = todos.filter((i) => marcados.has(i.id));
  const fichas = await publicoDasFichasDosProdutos(db, itens.map((i) => i.id));
  const nomes = (await sql<{ codigo: string; nome: string }>`SELECT codigo, nome FROM alergenico ORDER BY ordem, codigo`.execute(db)).rows;
  return {
    nomesDosAlergenicos: Object.fromEntries(nomes.map((x) => [x.codigo, x.nome])),
    loja: { ...loja, pagamento: opcoes.pix !== null },
    itens: itens.map((i) => ({
      id: i.id,
      nome: i.nome,
      categoria: i.categoria,
      precoCentavos: i.precoCentavos,
      situacao: i.situacao,
      voltaAs: i.voltaAs,
      escolhas: i.escolhas,
      alergenicos: alergenicosNoCardapio(fichas.get(i.id)),
    })),
  };
}

// ---------------------------------------------------------------- revisar

function problemaDaSituacao(s: SituacaoDoProduto, voltaAs: string | null): string {
  if (s === "fora_do_horario") return voltaAs ? `Fora do horário agora. Volta às ${voltaAs}.` : "Fora do horário agora.";
  return "Acabou por hoje.";
}

type ItemDoPedido = z.output<typeof esquemaItemDoTotem>;

/**
 * Revisa o pedido do totem: tudo calculado aqui (preço da LOJA, H1; disponibilidade da loja, RC-09; só "vende no totem",
 * H7), nada confiado à tela. Não grava nada. A quantidade exata contra o estoque é conferida no "Pagar", pela reserva.
 */
async function revisar(
  db: Banco,
  totem: TotemDoAparelho,
  modo: ModoNoTotem,
  pedido: ItemDoPedido[],
  pix: ProvedorPix | null,
  conta: EntradasDaContaNoTotem | null,
): Promise<RevisaoNoTotem> {
  const unidadeId = totem.unidadeId;
  const impedimentos: string[] = [];
  const [loja, config] = await Promise.all([lojaAgora(db, unidadeId), tetosDaLoja(db, unidadeId)]);
  if (!loja.aberta) impedimentos.push(`${TOTEM_FECHADO} (${loja.texto.toLocaleLowerCase("pt-BR")})`);
  const ids = [...new Set(pedido.map((i) => i.produtoId))];
  const doCardapio = (
    await sql<{ id: number; nome: string; vende: boolean }>`
      SELECT p.id, p.nome, p.vende_no_totem AS vende FROM produto p JOIN categoria c ON c.id = p.categoria_id
      WHERE p.id = ANY(${ids}::int[]) AND p.ativo AND c.ativo`.execute(db)
  ).rows;
  const noCardapio = new Map(doCardapio.map((x) => [x.id, x]));
  const precos = await Promise.all(
    pedido.map(async (i) => {
      const p = noCardapio.get(i.produtoId);
      if (!p) return { ok: false as const, motivo: FORA_DO_CARDAPIO };
      if (!p.vende) return { ok: false as const, motivo: NAO_VENDE_NO_TOTEM };
      try {
        return { ok: true as const, preco: await calcularPrecoDoItem(db, i.produtoId, "loja", (i.escolha ?? {}) as EscolhaDoItem) };
      } catch (e) {
        if (!(e instanceof ErroDeRegra)) throw e;
        return { ok: false as const, motivo: e.message };
      }
    }),
  );
  const partes = [...new Set(precos.flatMap((p) => (p.ok ? p.preco.combo.map((c) => c.produtoId) : [])))];
  const disp = await calcularDisponibilidade(db, { unidadeId, canal: "loja", produtoIds: [...new Set([...noCardapio.keys(), ...partes])] });
  const fuso = await fusoDa(db, unidadeId);
  const voltaAs = (produtoId: number) => {
    const a = disp.get(produtoId)?.horario?.abreAs;
    return a ? horaLocal(new Date(a), fuso) : null;
  };
  const itens: ItemRevisado[] = pedido.map((i, indice) => {
    const p = precos[indice]!;
    const nome = noCardapio.get(i.produtoId)?.nome ?? "Produto fora do cardápio";
    const base = { indice, produtoId: i.produtoId, nome, quantidade: i.quantidade, observacao: i.observacao ?? null };
    if (!p.ok) return { ...base, detalhe: [], unitarioCentavos: null, totalCentavos: 0, problema: p.motivo };
    const dd = disp.get(i.produtoId);
    let problema: string | null = null;
    if (dd && !vendavel(dd.situacao)) problema = problemaDaSituacao(dd.situacao, voltaAs(i.produtoId));
    else if (dd && p.preco.tamanho && dd.tamanhosEsgotados.includes(p.preco.tamanho.id)) problema = `O tamanho ${p.preco.tamanho.nome} acabou por hoje.`;
    else if (dd && p.preco.adicionais.some((a) => dd.adicionaisEsgotados.includes(a.id)))
      problema = `Acabou: ${p.preco.adicionais.filter((a) => dd.adicionaisEsgotados.includes(a.id)).map((a) => a.nome).join(", ")}.`;
    else {
      const parte = p.preco.combo.find((c) => {
        const x = disp.get(c.produtoId);
        return !x || !vendavel(x.situacao) || (c.tamanhoId !== null && x.tamanhosEsgotados.includes(c.tamanhoId));
      });
      if (parte) problema = `${parte.parte}: ${parte.produto} acabou. Escolha outra opção.`;
    }
    return {
      ...base,
      detalhe: detalheDoPreco(p.preco),
      unitarioCentavos: problema ? null : p.preco.unitarioCentavos,
      totalCentavos: problema ? 0 : p.preco.unitarioCentavos * i.quantidade,
      problema,
    };
  });
  if (itens.some((i) => i.problema)) impedimentos.push("Tire do pedido o que não está disponível (ou troque a escolha).");
  // O mesmo teto de unidades do pedido online (Configurações, Loja online; H40): um pedido grande vai ao caixa.
  const unidades = pedido.reduce((t, i) => t + i.quantidade, 0);
  if (unidades > config.unidadesPorPedido) impedimentos.push(`No máximo ${config.unidadesPorPedido} unidades por pedido no totem. Para um pedido maior, peça no caixa.`);
  if (!pix) impedimentos.push(PIX_DO_TOTEM_INDISPONIVEL);
  const totalCentavos = itens.reduce((t, i) => t + i.totalCentavos, 0);
  // Previsão pela fila real (E16): comer aqui ou levar, os dois retiram no balcão.
  let previsao: PrevisaoNoTotem | null = null;
  const paraEstimar = pedido.flatMap((i, n) => {
    const p = precos[n]!;
    if (!p.ok || itens[n]!.problema) return [];
    return p.preco.combo.length ? p.preco.combo.map((c) => ({ produtoId: c.produtoId, quantidade: i.quantidade })) : [{ produtoId: i.produtoId, quantidade: i.quantidade }];
  });
  if (paraEstimar.length) {
    const [cenario, us] = await Promise.all([lerCenario(db, unidadeId), unidadesDasPartes(db, unidadeId, paraEstimar)]);
    const f = faixaEHorario(cenario.agora, preverNoCenario(cenario, us, modo === "levar").prontoS);
    previsao = { texto: f.texto, previstoPara: f.previstoPara };
  }
  // A conta conectada e confirmada (PR T3b parte 2a): só os pontos que o pedido dá (o desconto entra na parte 2b).
  const daConta = conta ? { pontos: pontosNoTotem(conta, totalCentavos)?.pontos ?? 0 } : null;
  return { modo, itens, totalCentavos, unidades, previsao, impedimentos, podePagar: impedimentos.length === 0 && totalCentavos > 0, conta: daConta };
}

/**
 * "Revisar" (tela Seu pedido): o servidor confere e devolve linhas, total, previsão, se pode pagar e, com a conta do app
 * conectada e confirmada, os pontos que o pedido dá (sem travar nada: o "Pagar" confere de novo, sob as travas).
 */
export async function revisarNoTotem(db: Banco, totem: TotemNoServidor, dados: unknown, opcoes: { pix: ProvedorPix | null }): Promise<RevisaoNoTotem> {
  const d = validar(esquemaRevisar, dados);
  return revisar(db, totem, d.modo, d.itens, opcoes.pix, await entradasDaContaNoTotem(db, totem.tokenResumo, { travar: false }));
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
    if (comConta && /só entra no pedido do totem/.test(m)) throw new ErroDeRegra("conflito", CONTA_SAIU_DO_TOTEM);
    if (comConta && /Pontos do Clube que não conferem/.test(m)) throw new ErroDeRegra("conflito", CONTA_MUDOU_NO_TOTEM);
    throw e;
  }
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
  const d = validar(esquemaPagar, dados);
  const chaveNoBanco = resumoDaChaveDoCarrinho(d.chave);
  if (!pix) throw new ErroDeRegra("conflito", PIX_DO_TOTEM_INDISPONIVEL);
  const ator = await atorDoTotemTecnico(db, totem.unidadeId);
  type Criado = { repetido: number } | { pagamentoId: number; pedidoId: number; valorCentavos: number };
  const criado = await db.transaction().execute(async (trx): Promise<Criado> => {
    // 1. A chave do carrinho: a mesma chave, no mesmo totem, devolve a mesma cobrança. No banco fica só o RESUMO da chave
    // (Portão 3, M5, migração 0132), como no pedido online; a trava também é pelo resumo (a mesma do "Pagar" da loja).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${chaveNoBanco}`}))`.execute(trx);
    // Pela função do banco: o papel do totem não lê as chaves dos pedidos (as do online são o segredo do carrinho do cliente).
    // A função compara com loja_pedido.chave: recebe o resumo pronto.
    const ja = (await sql<{ totem_id: number | null; pagamento: number | null }>`SELECT totem_id, pagamento FROM totem_chave_usada(${chaveNoBanco})`.execute(trx)).rows[0];
    if (ja) {
      if (ja.totem_id !== totem.id || ja.pagamento === null) throw new ErroDeRegra("conflito", "Este pedido já foi feito. Recomece o pedido.");
      return { repetido: ja.pagamento };
    }
    // 2. Os limites do APARELHO (H40), sob a trava do totem: dois "Pagar" do mesmo totem passam um de cada vez.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`totem_pedido:${totem.id}`}))`.execute(trx);
    // Na hora: os que esperam o Pix e os pagos; cancelado, vencido e o Pix que não foi gerado não contam (revisão do PR T2a, L2).
    const conta = (await sql<{ abertos: number; na_hora: number }>`SELECT abertos, na_hora FROM totem_pedidos_na_hora(${totem.id})`.execute(trx)).rows[0]!;
    if (conta.abertos >= ABERTOS_POR_TOTEM) throw new ErroDeRegra("conflito", TOTEM_COM_PIX_ABERTO);
    if (conta.na_hora >= PEDIDOS_POR_HORA_POR_TOTEM) throw new ErroDeRegra("bloqueado", TOTEM_NO_LIMITE);
    // 2b. A conta do app (PR T3b parte 2a), na ordem das travas do plano: a da conta (a mesma da 0124: conectar e "Desconectar"
    // no celular esperam este "Pagar"), a linha do totem FOR SHARE (o totem não desconecta, não troca de conta e não é revogado
    // até o fim) e as regras do Clube (compartilhada); depois, a conexão relida. Tudo isso ANTES do pedido e do estoque. A tela
    // e o servidor têm de concordar sobre haver conta (H102).
    const daConta = d.comConta ? await entradasDaContaNoTotem(trx, totem.tokenResumo, { travar: true }) : null;
    if (d.comConta && !daConta) throw new ErroDeRegra("conflito", CONTA_SAIU_DO_TOTEM);
    if (!d.comConta && (await entradasDaContaNoTotem(trx, totem.tokenResumo, { travar: false }))) throw new ErroDeRegra("conflito", CONTA_ENTROU_NO_TOTEM);
    // 3. Tudo de novo, dentro da transação e sem a memória da revisão.
    const rev = await revisar(trx, totem, d.modo, d.itens, pix, daConta);
    if (!rev.podePagar) throw new ErroDeRegra("conflito", rev.impedimentos[0] ?? "O pedido não pode ser pago agora.");
    if (rev.totalCentavos !== d.totalVistoCentavos)
      throw new ErroDeRegra("conflito", `O total mudou para ${reais(rev.totalCentavos)}. Confira o pedido e toque em Pagar de novo.`);
    const config = await tetosDaLoja(trx, totem.unidadeId);
    // 4. O pedido (canal loja; comer aqui = balcão, levar = retirada; H3, H38), aberto pelo autor técnico do totem (H39).
    const pedidoId = (
      await sql<{ id: number }>`
        INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por)
        VALUES (${totem.unidadeId}, ${d.modo === "aqui" ? "balcao" : "retirada"}, 'loja', ${d.nome ?? null}, ${ator.usuarioId}) RETURNING id`.execute(trx)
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
    // 5. A reserva da rodada inteira: o Pix de 15 minutos mais a folga, com os tetos da loja online (H40).
    const reserva = await reservarRodadaNaTrx(trx, ator, p, rodadaId, PIX_DO_TOTEM_MINUTOS + FOLGA_DA_RESERVA_MINUTOS, {
      porcentoDoLivre: config.porcentoDoLivre,
      porcentoGeralDoLivre: config.porcentoGeralDoLivre,
    });
    if ("faltam" in reserva) throw new ErroDeRegra("conflito", SEM_ESTOQUE_NO_TOTEM);
    // 6. O pedido do totem (o banco confere o totem, o pedido, os itens e o preço da loja) e a cobrança em "criando". Com a conta:
    // só o número da conexão (o banco confere que ela vale e grava a conta dela) e os pontos, calculados aqui e conferidos pelo
    // banco com a mesma conta (exatos; zero para quem está em serviço). Ganhos só no Pago com a cozinha (0094), uma vez.
    const pontos = daConta ? pontosNoTotem(daConta, rev.totalCentavos) : null;
    const lojaPedidoId = (
      await comAContaTraduzida(sql<{ id: number }>`
        INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id,
          totem_conexao_id, clube_pontos, clube_pontos_versao_id)
        VALUES (${pedidoId}, ${chaveNoBanco}, 'retirada', ${rev.totalCentavos}, 0, 0, ${rev.totalCentavos}, 'totem', ${totem.id},
          ${daConta?.conexaoId ?? null}::bigint, ${pontos?.pontos ?? 0}, ${pontos?.versaoId ?? null}::int) RETURNING id`.execute(trx), daConta !== null)
    ).rows[0]!.id;
    const pagamentoId = (
      await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${lojaPedidoId}, 'pix', ${pix.nome}, ${rev.totalCentavos}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    return { pagamentoId, pedidoId, valorCentavos: rev.totalCentavos };
  });

  if ("repetido" in criado) {
    // O toque duplo chega enquanto o primeiro ainda espera o provedor gerar o Pix: espera o mesmo tempo que o primeiro.
    const limite = Date.now() + (opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS) + 1000;
    let c = await cobrancaDoTotem(db, totem, criado.repetido);
    while (c?.estado === "criando" && Date.now() < limite) {
      await new Promise((ok) => setTimeout(ok, 100));
      c = await cobrancaDoTotem(db, totem, criado.repetido);
    }
    if (!c || c.estado !== "aguardando") throw new ErroDeRegra("conflito", "Este pedido já foi feito. Recomece o pedido.");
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

/** A situação do pagamento (a tela pergunta a cada poucos segundos). Só lê: a tela nunca confirma nada. */
export async function situacaoNoTotem(db: Banco, totem: TotemNoServidor, cobrancaId: unknown): Promise<SituacaoNoTotem> {
  const id = validar(idDaCobranca, cobrancaId);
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
      return c.motivo === "cobranca_encerrada" ? { estado: "cancelado" } : { estado: "vencido" };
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
  if (!c) throw new ErroDeRegra("nao_encontrado", COBRANCA_NAO_ENCONTRADA);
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
  await encerrarSemPagamento(db, id, "falhou", "cobranca_encerrada", totem.id);
  const depois = await situacaoNoTotem(db, totem, id);
  if (depois.estado === "pago") throw new ErroDeRegra("conflito", PIX_JA_PAGO);
  return depois;
}
