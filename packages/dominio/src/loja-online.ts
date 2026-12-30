/**
 * Loja online, parte 1 (E26, decisão 0051; RC-08): o cardápio do delivery, a revisão do pedido com tudo recalculado
 * no servidor e as regras da loja na gestão.
 *
 * - O cardápio é o mesmo cadastro do atendente, com o PREÇO e a DISPONIBILIDADE do canal delivery (que desconta a
 *   margem de segurança dos itens críticos, RC-09). Nunca custo, estoque em número nem nome de funcionário.
 * - A revisão recebe só o que o cliente escolheu (produto, tamanho, adicionais, combo, quantidade, observação, forma de
 *   receber e endereço) e faz TODA a conta aqui: preço, adicionais, taxa do bairro, frete grátis, mínimo, horário,
 *   pausa, limite por faixa e previsão pela fila real (E16). Preço vindo do navegador é recusado (formato estrito).
 * - Nenhuma função daqui grava pedido, ticket, reserva ou estoque: quem grava é o "Pagar" (loja-pagamento.ts, E27), e o
 *   pedido pago online só vai para a cozinha depois da confirmação autenticada do provedor (RC-01).
 * - A gestão (`delivery.configurar`) muda as regras e a área (bairros). Nada se apaga (RC-17): cada mudança é uma linha
 *   nova, com quem e quando, e vai para a auditoria. A pausa e os horários do delivery são os de sempre (decisão 0016).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { cardapioDaUnidade } from "./cardapio";
import { conferirItensDoCarrinho, horaLocal } from "./carrinho-itens";
import { pontosDoClubeNoPedido } from "./clube-pontos";
import { esquemaPremiosDoCarrinho, premiosDoPedido, type PremioParaGravar } from "./clube-premios";
import { esquemaPresenteDoCarrinho, presenteNoPedido } from "./clube-presentes";
import { ErroDeRegra } from "./erros";
import { faixaEHorario, lerCenario, preverNoCenario, unidadesDasPartes } from "./estimativa";
import { publicoDasFichasDosProdutos } from "./fichas";
import { fotosDoCardapioOnline } from "./fotos";
import { textoDaSituacao, type MotivoFechado } from "./horarios-comum";
import {
  AVISO_DO_PAGAMENTO,
  CONFIG_PADRAO_DA_LOJA_ONLINE,
  contasDoPedidoOnline,
  FAIXAS_DE_MINUTOS,
  FORMAS_DE_RECEBER,
  LINHAS_NO_CARRINHO,
  nomeDoBairroComparavel,
  type BairroAtendido,
  type BairroNaGestao,
  type AlergenicosNoCardapio,
  type CardapioOnline,
  type ConfigDaLojaOnline,
  type EnderecoDeEntrega,
  type FaixaDeMinutos,
  type LojaAgora,
  type LojaOnlineNaGestao,
  type RevisaoDoPedidoOnline,
} from "./loja-online-comum";
import { esquemaCliente, esquemaEndereco, esquemaItem, id, texto } from "./loja-online-esquemas";
import { resumoDoTelefoneNaEntrega } from "./loja-na-entrega-telefone";
import { pode } from "./permissoes";
import { contasDeClientes, descontoDaConta, type ConvenioNaCompra } from "./cliente-conta";
import { textoDosCentavos } from "./produtos-comum";
import { NA_ENTREGA_LIMITES } from "./entregas-na-entrega-comum";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./loja-online-comum";
export { FORA_DO_CARDAPIO } from "./carrinho-itens";

/** A chave da casa desligada (ou a loja sem entrega): o cliente não paga na entrega. */
export const NA_ENTREGA_DESLIGADO = "A loja não está aceitando pagar na entrega agora. Pague com Pix ou cartão.";
/** A conta ainda não tem o pedido concluído que a loja pede (revisão do PR 414, BAIXO 7: concluído, pago e entregue, de qualquer forma). */
export const NA_ENTREGA_HISTORICO = "Pagar na entrega fica disponível depois do seu primeiro pedido concluído (pago e entregue).";
/** A própria conta suspensa (H74): um pedido anterior dela para pagar na entrega não foi entregue ou foi cancelado. */
export const NA_ENTREGA_SUSPENSA = "Pagar na entrega está suspenso para esta conta: um pedido anterior não foi entregue ou foi cancelado. Pague com Pix ou cartão, ou fale com a loja.";
/**
 * A resposta genérica (revisão do PR 569, L1): a mesma para "a loja está sem a chave das entregas", "o telefone desta conta
 * está suspenso" e "há um pedido para pagar na entrega em aberto com este telefone". Pelo telefone, o problema ou o pedido
 * pode ser de OUTRA pessoa: a resposta não conta que aquele número tem um calote nem um pedido. O motivo exato fica só na
 * auditoria interna (no "Pagar").
 */
/** Um pedido da própria conta para pagar na entrega ainda em aberto. */
export const NA_ENTREGA_ABERTO = "Você já tem um pedido para pagar na entrega a caminho. Assim que ele for entregue e pago, pode fazer outro.";
export const NA_ENTREGA_INDISPONIVEL = "Pagar na entrega não está disponível para esta conta agora. Pague com Pix ou cartão, ou fale com a loja.";
/** O motivo exato da resposta genérica, só para a auditoria interna (nunca na resposta pública). */
export type MotivoInternoDoNaEntrega = "sem_chave_das_entregas" | "suspensa_pelo_telefone" | "aberto_pelo_telefone";

/** Bairros por unidade (teto de proteção; a casa atende uma cidade). */
export const BAIRROS_POR_UNIDADE = 300;

// ---------------------------------------------------------------- leitura comum

type Unidade = { id: number; fuso: string };

/** A unidade da loja online: a mesma do site (a primeira; a casa tem uma loja só, hipótese da 0051). */
async function unidadeDaLojaOnline(db: Banco): Promise<Unidade> {
  const u = (await sql<{ id: number; fuso: string }>`SELECT id, fuso_horario AS fuso FROM site_unidade`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "A loja online ainda não está pronta.");
  return u;
}

async function unidadeDoAtor(db: Banco, quem: Ator): Promise<Unidade> {
  if (!quem.unidadeId) throw new ErroDeRegra("dados_invalidos", "Seu cargo ativo não tem unidade.");
  const u = (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM unidade WHERE id = ${quem.unidadeId}`.execute(db)).rows[0];
  return { id: quem.unidadeId, fuso: u?.fuso ?? "America/Sao_Paulo" };
}

type LinhaDaConfig = {
  aceita_entrega: boolean;
  aceita_retirada: boolean;
  pedido_minimo_centavos: number;
  frete_gratis_acima_centavos: number | null;
  pagamento_online: boolean;
  abertos_por_cliente: number;
  unidades_por_pedido: number;
  porcento_do_livre: number;
  porcento_geral_do_livre: number;
  pagar_na_entrega: boolean;
  na_entrega_maximo_centavos: number;
  na_entrega_pedidos_antes: number;
  limite_por_faixa: number | null;
  faixa_minutos: number;
  prazo_extra_min: number;
  por: string;
  em: Date;
};

/**
 * As regras que valem (a última linha da unidade) ou o padrão, e quem mudou por último. `id`: a linha que vale (o pedido para
 * pagar na entrega grava a versão que o permitiu; nula: o padrão, sem linha).
 */
export async function configDaLojaOnline(db: Banco, unidadeId: number): Promise<{ config: ConfigDaLojaOnline; ultima: { por: string; em: string } | null; id: string | null }> {
  const c = (
    await sql<LinhaDaConfig & { id: string }>`
      SELECT c.id::text AS id, c.aceita_entrega, c.aceita_retirada, c.pedido_minimo_centavos, c.frete_gratis_acima_centavos, c.limite_por_faixa,
        c.faixa_minutos, c.prazo_extra_min, c.pagamento_online, c.abertos_por_cliente, c.unidades_por_pedido, c.porcento_do_livre, c.porcento_geral_do_livre,
        c.pagar_na_entrega, c.na_entrega_maximo_centavos, c.na_entrega_pedidos_antes, u.nome AS por, c.em
      FROM loja_online_config c JOIN usuario u ON u.id = c.por
      WHERE c.unidade_id = ${unidadeId} ORDER BY c.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  if (!c) return { config: { ...CONFIG_PADRAO_DA_LOJA_ONLINE }, ultima: null, id: null };
  return {
    config: {
      aceitaEntrega: c.aceita_entrega,
      aceitaRetirada: c.aceita_retirada,
      pedidoMinimoCentavos: c.pedido_minimo_centavos,
      freteGratisAcimaCentavos: c.frete_gratis_acima_centavos,
      limitePorFaixa: c.limite_por_faixa,
      faixaMinutos: c.faixa_minutos as FaixaDeMinutos,
      prazoExtraMin: c.prazo_extra_min,
      pagamentoOnline: c.pagamento_online,
      abertosPorCliente: c.abertos_por_cliente,
      unidadesPorPedido: c.unidades_por_pedido,
      porcentoDoLivre: c.porcento_do_livre,
      porcentoGeralDoLivre: c.porcento_geral_do_livre,
      pagarNaEntrega: c.pagar_na_entrega,
      naEntregaMaximoCentavos: c.na_entrega_maximo_centavos,
      naEntregaPedidosAntes: c.na_entrega_pedidos_antes,
    },
    ultima: { por: c.por, em: new Date(c.em).toISOString() },
    id: c.id,
  };
}

/** Todos os bairros da unidade, com a versão que vale (ativos primeiro, por nome). */
async function bairrosDaUnidade(db: Banco, unidadeId: number): Promise<BairroNaGestao[]> {
  const r = await sql<{ id: number; nome: string; taxa_centavos: number; minutos_entrega: number; ativo: boolean; por: string; em: Date }>`
    SELECT DISTINCT ON (b.id) b.id, v.nome, v.taxa_centavos, v.minutos_entrega, v.ativo, u.nome AS por, v.em
    FROM loja_online_bairro b
    JOIN loja_online_bairro_versao v ON v.bairro_id = b.id
    JOIN usuario u ON u.id = v.por
    WHERE b.unidade_id = ${unidadeId}
    ORDER BY b.id, v.id DESC`.execute(db);
  return r.rows
    .map((x) => ({
      id: x.id,
      nome: x.nome,
      taxaCentavos: x.taxa_centavos,
      minutosEntrega: x.minutos_entrega,
      ativo: x.ativo,
      ultima: { por: x.por, em: new Date(x.em).toISOString() },
    }))
    .sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.nome.localeCompare(b.nome, "pt-BR"));
}

const publico = (b: BairroNaGestao): BairroAtendido => ({ id: b.id, nome: b.nome, taxaCentavos: b.taxaCentavos, minutosEntrega: b.minutosEntrega });

/** O delivery agora (horário do canal, da loja e pausa): a mesma função do banco que decide a venda (decisão 0016). */
async function situacaoDoDelivery(db: Banco, u: Unidade): Promise<{ aberta: boolean; texto: string }> {
  const s = (
    await sql<{ aberta: boolean; motivo: MotivoFechado | null; abre_as: Date | null }>`
      SELECT s.aberta, s.motivo, s.abre_as FROM situacao_de_venda(${u.id}, 'delivery', NULL, now()) s`.execute(db)
  ).rows[0]!;
  const abreAs = s.abre_as ? new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: u.fuso }).format(new Date(s.abre_as)) : null;
  return { aberta: s.aberta, texto: textoDaSituacao({ aberta: s.aberta, motivo: s.motivo, abreAs }, "delivery") };
}

/**
 * Pedidos do delivery na faixa de horário de agora (os não cancelados), do atendente e da loja online: o que conta
 * para o limite.
 */
export async function pedidosNaFaixa(db: Banco, unidadeId: number, faixaMinutos: FaixaDeMinutos): Promise<{ pedidos: number; comecou: Date; acaba: Date }> {
  const r = (
    await sql<{ pedidos: number; comecou: Date; acaba: Date }>`
      WITH f AS (SELECT date_bin(make_interval(mins => ${faixaMinutos}), now(), timestamptz '2000-01-01 00:00:00+00') AS comecou)
      SELECT f.comecou, f.comecou + make_interval(mins => ${faixaMinutos}) AS acaba,
        (SELECT count(*)::int FROM pedido p
          WHERE p.unidade_id = ${unidadeId} AND p.canal = 'delivery' AND p.aberto_em >= f.comecou
            AND NOT EXISTS (SELECT 1 FROM pedido_fim x WHERE x.pedido_id = p.id AND x.situacao = 'cancelado')
            -- Pedido da loja online (E27): conta o pago e o que espera o pagamento dentro da validade (este já tem teto por
            -- cliente). O "Pagar" conta sob a trava da faixa: dois juntos não passam do limite. Vencido, falhou ou a devolver
            -- não conta.
            -- Sem cobrança online (o convênio cobre tudo, decisão 0059): conta enquanto não for cancelado.
            AND (NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id)
              OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id))
              OR EXISTS (SELECT 1 FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.pedido_id = p.id
                AND (lp.estado = 'pago' OR (lp.estado IN ('criando', 'aguardando') AND coalesce(lp.expira_em > now(), true)))))) AS pedidos
      FROM f`.execute(db)
  ).rows[0]!;
  return { pedidos: r.pedidos, comecou: new Date(r.comecou), acaba: new Date(r.acaba) };
}

/**
 * A cozinha está cheia agora: a faixa de horário de agora já tem o limite de pedidos do delivery (Configurações, Loja online).
 * Sem limite, nunca. Conta só os pedidos do delivery (`pedidosNaFaixa`). É a conta do aviso do cardápio da loja online (`cheia`)
 * e da faixa "cozinha cheia" do totem (totem-vitrine.ts, H210); a revisão da loja online confere a faixa à parte (e recusa).
 */
export async function cozinhaCheiaAgora(db: Banco, unidadeId: number, config: Pick<ConfigDaLojaOnline, "limitePorFaixa" | "faixaMinutos">): Promise<boolean> {
  if (config.limitePorFaixa === null) return false;
  return (await pedidosNaFaixa(db, unidadeId, config.faixaMinutos)).pedidos >= config.limitePorFaixa;
}

// ---------------------------------------------------------------- público: cardápio

/**
 * O cardápio da loja online (público, sem login): a loja agora, os produtos com o preço e a situação do delivery e os
 * bairros atendidos com a taxa. Os ids de produto, tamanho, adicional e combo são as referências do pedido (como na
 * página da mesa, decisão 0034); nada mais interno.
 */
export async function cardapioOnline(db: Banco, opcoes: PagamentoNoAmbiente = {}): Promise<CardapioOnline> {
  const u = await unidadeDaLojaOnline(db);
  const [{ config }, situacao, bairros, itens] = await Promise.all([
    configDaLojaOnline(db, u.id),
    situacaoDoDelivery(db, u),
    bairrosDaUnidade(db, u.id),
    cardapioDaUnidade(db, u.id, "delivery", { publico: true, cadaAdicionalUmaVez: true }),
  ]);
  const cheia = await cozinhaCheiaAgora(db, u.id, config);
  // A foto que o site também pode mostrar (a mesma regra, pela visão loja_foto da migração 0096).
  const fotos = await fotosDoCardapioOnline(db, itens.map((i) => i.id));
  // Os alergênicos pela ficha (Clube, parte 5 da 0072, H11), a mesma regra do site: só os códigos e se está conferido.
  const fichas = await publicoDasFichasDosProdutos(db, itens.map((i) => i.id));
  const loja: LojaAgora = {
    aberta: situacao.aberta,
    texto: situacao.texto,
    aceitaEntrega: config.aceitaEntrega,
    aceitaRetirada: config.aceitaRetirada,
    pedidoMinimoCentavos: config.pedidoMinimoCentavos,
    freteGratisAcimaCentavos: config.freteGratisAcimaCentavos,
    cheia,
    pagamentoOnline: pagamentoLigado(config, opcoes),
    avisoPagamento: pagamentoLigado(config, opcoes) ? null : AVISO_DO_PAGAMENTO,
    simulacao: pagamentoLigado(config, opcoes) && opcoes.simulacao === true,
    formas: pagamentoLigado(config, opcoes) ? (opcoes.formas ?? ["pix"]) : [],
    cartaoPedeCodigo: pagamentoLigado(config, opcoes) && opcoes.cartaoPedeCodigo === true,
    pagarNaEntrega: config.pagarNaEntrega && config.aceitaEntrega ? { maximoCentavos: config.naEntregaMaximoCentavos, pedidosAntes: config.naEntregaPedidosAntes } : null,
  };
  return {
    loja,
    // Só o que o cliente precisa: a versão e o tamanho da foto (nunca o id dela) e nada do tempo de preparo do cadastro.
    itens: itens.map((i) => ({
      id: i.id,
      nome: i.nome,
      categoria: i.categoria,
      precoCentavos: i.precoCentavos,
      foto: fotos.get(i.id) ?? null,
      alergenicos: alergenicosNoCardapio(fichas.get(i.id)),
      situacao: i.situacao,
      voltaAs: i.voltaAs,
      escolhas: i.escolhas,
    })),
    bairros: config.aceitaEntrega ? bairros.filter((b) => b.ativo).map(publico) : [],
  };
}

/** Só os códigos e se a ficha está conferida (sem ficha: em conferência, nunca "não contém"). */
export function alergenicosNoCardapio(f: { situacao: string; codigos: { contem: string[]; tracos: string[]; opcionais: string[] } } | undefined): AlergenicosNoCardapio {
  if (!f) return { conferido: false, contem: [], tracos: [], opcionais: [] };
  return { conferido: f.situacao === "conferido", contem: [...f.codigos.contem], tracos: [...f.codigos.tracos], opcionais: [...new Set(f.codigos.opcionais)] };
}

// ---------------------------------------------------------------- público: revisar o pedido

/**
 * O que o servidor sabe do pagamento no ambiente (o provedor de pagamento existe e liga aqui; nunca o que a tela diz).
 * Sem isto (ou com `pagamentoNoAmbiente` falso), o pagamento online fica desligado mesmo com a chave da casa ligada.
 */
export type PagamentoNoAmbiente = { pagamentoNoAmbiente?: boolean; simulacao?: boolean; formas?: ("pix" | "cartao")[]; cartaoPedeCodigo?: boolean };
const pagamentoLigado = (config: ConfigDaLojaOnline, o: PagamentoNoAmbiente) => config.pagamentoOnline && o.pagamentoNoAmbiente === true;

export const esquemaRevisar = z
  .object(
    {
      chave: z.string({ error: "Chave inválida." }).regex(/^[A-Za-z0-9_-]{8,100}$/, "Chave inválida."),
      receber: z.enum(FORMAS_DE_RECEBER, { error: "Escolha entrega ou retirada." }),
      itens: z.array(esquemaItem, { error: "Itens em formato inválido." }).min(1, "O carrinho está vazio.").max(LINHAS_NO_CARRINHO, `No máximo ${LINHAS_NO_CARRINHO} itens no carrinho.`),
      bairroId: id("Bairro não encontrado.").optional(),
      endereco: esquemaEndereco.optional(),
      cliente: esquemaCliente.optional(),
      /** Prêmios do Clube trocados por pontos (parte 4 da 0072): só o id de cada um; 1 unidade cada. */
      premios: esquemaPremiosDoCarrinho.optional(),
      /** O presente de desconto do Clube (parte 6a da 0072): só o id; um por pedido; o desconto é do servidor. */
      presente: esquemaPresenteDoCarrinho.optional(),
    },
    { error: "Pedido em formato inválido." },
  )
  .strict();

/**
 * Revisa o carrinho: tudo calculado aqui, nada confiado ao navegador. Devolve o que pode entrar, o total e o que
 * impede fechar o pedido agora. Não grava nada.
 */
export async function revisarPedidoOnline(db: Banco, dados: unknown, opcoes: { contaId?: number | null; segredoDaConta?: string | null } & PagamentoNoAmbiente = {}): Promise<RevisaoDoPedidoOnline> {
  return (await revisarComConvenio(db, dados, opcoes)).revisao;
}

/**
 * A revisão e, para o "Pagar" (dentro da transação, sob as travas), o convênio que valeu nesta compra: o acordo, a pessoa,
 * a versão e os itens (E27 parte 3, decisão 0059). O convênio nunca vai na resposta pública (só o texto e os valores).
 */
export async function revisarComConvenio(
  db: Banco,
  dados: unknown,
  opcoes: { contaId?: number | null; segredoDaConta?: string | null } & PagamentoNoAmbiente = {},
): Promise<{
  revisao: RevisaoDoPedidoOnline;
  /** O motivo exato da resposta genérica do pagar na entrega (só para a auditoria interna do "Pagar"; nunca na resposta). */
  naEntregaInterno: MotivoInternoDoNaEntrega | null;
  convenio: ConvenioNaCompra | null;
  clube: { versaoId: number } | null;
  /** Os pontos do Clube que o pedido vai dar e a versão das regras (para o "Pagar" gravar); nulo sem pontos. */
  pontos: { pontos: number; versaoId: number } | null;
  /** A troca por prêmios (parte 4 da 0072): os prêmios com a versão e o produto, para o "Pagar" gravar. */
  troca: { linhas: PremioParaGravar[]; pontos: number; centavos: number };
  /** O presente de desconto do Clube que venceu o "vale o maior" (parte 6a da 0072), para o "Pagar" gravar; nulo sem ele. */
  presente: { presenteId: number } | null;
}> {
  const d = validar(esquemaRevisar, dados);
  const contaId = opcoes.contaId ?? null;
  const u = await unidadeDaLojaOnline(db);
  const [{ config }, situacao, bairros] = await Promise.all([configDaLojaOnline(db, u.id), situacaoDoDelivery(db, u), bairrosDaUnidade(db, u.id)]);
  const impedimentos: string[] = [];
  if (!situacao.aberta) impedimentos.push(`A loja online não está recebendo pedidos agora (${situacao.texto.toLocaleLowerCase("pt-BR")}).`);
  const entrega = d.receber === "entrega";
  if (entrega && !config.aceitaEntrega) impedimentos.push("A loja não está fazendo entregas agora. Escolha retirar na loja.");
  if (!entrega && !config.aceitaRetirada) impedimentos.push("A retirada na loja não está disponível agora. Escolha a entrega.");

  // Bairro e endereço (só na entrega; na retirada, o que vier é ignorado).
  let bairro: BairroNaGestao | null = null;
  let endereco: EnderecoDeEntrega | null = null;
  if (entrega && config.aceitaEntrega) {
    if (d.bairroId === undefined) impedimentos.push("Escolha o seu bairro.");
    else {
      bairro = bairros.find((b) => b.id === d.bairroId && b.ativo) ?? null;
      if (!bairro) impedimentos.push("Ainda não entregamos neste endereço: o bairro está fora da nossa área de entrega.");
    }
    if (!d.endereco) impedimentos.push("Informe a rua e o número para a entrega.");
    else if (bairro) endereco = { bairroId: bairro.id, ...d.endereco };
  }

  // Itens: preço do canal delivery e situação de venda (com a margem de segurança), um por um; a mesma conferência do totem.
  const { itens, categoriaDe, paraEstimar } = await conferirItensDoCarrinho(db, { ponto: "online", unidadeId: u.id, fuso: u.fuso }, d.itens);
  if (itens.some((i) => i.problema)) impedimentos.push("Tire do carrinho o que não está disponível (ou troque a escolha).");
  // A troca por prêmios do Clube (parte 4 da 0072): cada prêmio pela versão que vale agora, o preço do produto no cardápio
  // do delivery e o saldo da conta. O prêmio é um item a mais, coberto inteiro pelos pontos: fora do subtotal (o "vale o
  // maior", o mínimo, o frete grátis e os pontos ganhos contam só os itens pagos).
  const troca = await premiosDoPedido(db, contaId, d.premios ?? [], u.id, d.receber, d.itens);
  impedimentos.push(...troca.impedimentos);
  // Teto de unidades por pedido online (E27, decisão 0057): um pedido grande liga para a loja. O prêmio conta (vai para a
  // cozinha como os outros).
  const unidades = d.itens.reduce((t, i) => t + i.quantidade, 0) + troca.linhas.length;
  if (pagamentoLigado(config, opcoes) && unidades > config.unidadesPorPedido)
    impedimentos.push(`No máximo ${config.unidadesPorPedido} unidades por pedido online. Para um pedido maior, fale com a loja.`);

  const subtotal = itens.reduce((t, i) => t + i.totalCentavos, 0);
  const regras = {
    subtotalCentavos: subtotal,
    receber: d.receber,
    taxaDoBairroCentavos: bairro?.taxaCentavos ?? null,
    freteGratisAcimaCentavos: config.freteGratisAcimaCentavos,
    pedidoMinimoCentavos: config.pedidoMinimoCentavos,
  };
  const semDesconto = contasDoPedidoOnline(regras);
  const pagos = itens
    .filter((i) => !i.problema && i.unitarioCentavos !== null)
    .map((i) => ({ indice: i.indice, produtoId: i.produtoId, categoriaId: categoriaDe.get(i.produtoId)!, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos! }));
  // O presente de desconto do Clube escolhido no carrinho (parte 6a da 0072): só membro, só na retirada, que vale e não foi
  // usado; o desconto sobre a unidade de maior preço em que ele vale (só os itens pagos: o prêmio não entra).
  const presente = await presenteNoPedido(db, contaId, d.presente?.presenteId, d.receber, pagos);
  impedimentos.push(...presente.impedimentos);
  // Desconto da conta logada (funcionário ou convênio; vale o maior), sobre o que de fato entra no pedido. O convênio
  // confere o limite da pessoa e diz a parte da empresa (E27 parte 3, decisão 0059).
  const daConta = contaId
    ? await descontoDaConta(
        db,
        u.id,
        contaId,
        {
          itens: pagos.map((i) => ({ indice: i.indice, categoriaId: i.categoriaId, quantidade: i.quantidade, unitarioCentavos: i.unitarioCentavos })),
          subtotalCentavos: subtotal,
          taxaCentavos: semDesconto.taxaEntregaCentavos,
        },
        { convenio: true, presente: presente.candidato },
      )
    : { desconto: null, avisos: [] };
  const contas = contasDoPedidoOnline({ ...regras, descontoCentavos: daConta.desconto?.centavos ?? 0 });
  const convenio = daConta.desconto?.convenio && contas.descontoCentavos === daConta.desconto.centavos ? daConta.desconto.convenio : null;
  const faturaEmpresaCentavos = convenio ? Math.min(convenio.faturaCentavos, contas.totalCentavos) : 0;
  // Quem pede: a conta logada ou o convidado com nome e telefone (o servidor não guarda nada disso nesta etapa).
  const identificacao = contaId ? "conta" : d.cliente ? "convidado" : null;
  if (!identificacao) impedimentos.push("Informe seu nome e telefone (ou entre na sua conta).");
  // Pedido online de total zero (o desconto cobre tudo): não dá para pagar nem lançar (revisão da 0059).
  if (contas.totalCentavos <= 0 && subtotal > 0 && !itens.some((i) => i.problema))
    impedimentos.push("O desconto cobre o pedido inteiro, e um pedido online precisa de algum valor. Acrescente um item ou fale com a loja.");
  if (contas.faltaParaMinimoCentavos > 0)
    impedimentos.push(`O pedido mínimo é ${textoDosCentavos(config.pedidoMinimoCentavos)} em produtos. Faltam ${textoDosCentavos(contas.faltaParaMinimoCentavos)}.`);

  // Limite de pedidos por faixa de horário (a cozinha não afoga).
  if (config.limitePorFaixa !== null) {
    const f = await pedidosNaFaixa(db, u.id, config.faixaMinutos);
    if (f.pedidos >= config.limitePorFaixa) impedimentos.push(`A cozinha está cheia agora. Tente de novo a partir das ${horaLocal(f.acaba, u.fuso)}.`);
  }

  // Previsão pela fila real (E16): o pedido online vai embalado; mais o prazo a mais e o tempo de entrega do bairro.
  let estimativa: RevisaoDoPedidoOnline["estimativa"] = null;
  for (const l of troca.linhas) if (!l.problema) paraEstimar.push({ produtoId: l.produtoId, quantidade: 1 });
  if (paraEstimar.length) {
    const [cenario, unidades] = await Promise.all([lerCenario(db, u.id), unidadesDasPartes(db, u.id, paraEstimar)]);
    const e = preverNoCenario(cenario, unidades, true);
    const segundos = e.prontoS + config.prazoExtraMin * 60 + (entrega && bairro ? bairro.minutosEntrega * 60 : 0);
    const f = faixaEHorario(cenario.agora, segundos);
    estimativa = { texto: f.texto, previstoPara: f.previstoPara };
  }

  // Pagar na entrega (E29 parte 5, decisão 0073): só na entrega e com a chave da casa ligada; as regras contra pedido falso
  // (H62) só depois que o pedido estiver pronto (o que impede fechar aparece antes).
  let naEntrega: RevisaoDoPedidoOnline["naEntrega"] = null;
  let naEntregaInterno: MotivoInternoDoNaEntrega | null = null;
  if (entrega && config.pagarNaEntrega && config.aceitaEntrega) {
    const porQue = impedimentos.length
      ? { motivo: null, interno: null }
      : await porQueSemPagarNaEntrega(db, {
          config,
          contaId,
          segredoDaConta: opcoes.segredoDaConta ?? null,
          totalCentavos: contas.totalCentavos,
          faturaCentavos: faturaEmpresaCentavos,
          resgatePontos: troca.pontos,
          unidades,
        });
    naEntrega = { pode: impedimentos.length === 0 && porQue.motivo === null, motivo: porQue.motivo };
    naEntregaInterno = porQue.interno;
  }

  // Os pontos do Clube (parte 3 da 0072): do que a pessoa paga online em produtos, pela versão que vale agora.
  const aPagarCentavos = contas.totalCentavos - faturaEmpresaCentavos;
  const pontos = contaId ? await pontosDoClubeNoPedido(db, contaId, { aPagarCentavos, taxaEntregaCentavos: contas.taxaEntregaCentavos }) : null;
  const revisao: RevisaoDoPedidoOnline = {
    chave: d.chave,
    receber: d.receber,
    itens,
    subtotalCentavos: subtotal,
    ...contas,
    faturaEmpresaCentavos,
    aPagarCentavos,
    pontosDoClube: pontos?.pontos ?? null,
    premios: troca.linhas.map((l) => ({ premioId: l.premioId, nome: l.nome, pontos: l.pontos, valorCentavos: l.valorCentavos, problema: l.problema })),
    resgatePontos: troca.pontos,
    resgateCentavos: troca.centavos,
    saldoDePontos: troca.saldo,
    desconto: daConta.desconto && contas.descontoCentavos > 0 ? { tipo: daConta.desconto.tipo, texto: daConta.desconto.texto } : null,
    avisos: [...daConta.avisos, ...presente.avisos],
    identificacao,
    bairro: bairro ? { id: bairro.id, nome: bairro.nome } : null,
    endereco,
    estimativa,
    impedimentos,
    pronto: impedimentos.length === 0,
    podePagar: impedimentos.length === 0 && pagamentoLigado(config, opcoes),
    avisoPagamento: pagamentoLigado(config, opcoes) ? null : AVISO_DO_PAGAMENTO,
    naEntrega,
  };
  // O desconto do Clube que venceu (decisão 0072): a versão das regras vai gravada no pedido.
  const clube = daConta.desconto?.clube && contas.descontoCentavos > 0 ? daConta.desconto.clube : null;
  const presenteQueVale = daConta.desconto?.presente && contas.descontoCentavos === daConta.desconto.centavos ? daConta.desconto.presente : null;
  return { revisao, naEntregaInterno, convenio, clube, pontos: pontos && pontos.pontos > 0 ? pontos : null, troca, presente: presenteQueVale };
}

// ---------------------------------------------------------------- gestão

/** A tela Loja online (Configurações): regras, área, situação, pausas e quantos pedidos na faixa. */
export async function verLojaOnline(db: Banco, ator: Ator | null): Promise<LojaOnlineNaGestao> {
  const quem = await exigir(db, ator, "delivery.configurar", { tipo: "loja_online" });
  return lojaOnlineNaGestao(db, quem);
}

async function lojaOnlineNaGestao(db: Banco, quem: Ator): Promise<LojaOnlineNaGestao> {
  const u = await unidadeDoAtor(db, quem);
  const [{ config, ultima }, bairros, agora, pausas] = await Promise.all([
    configDaLojaOnline(db, u.id),
    bairrosDaUnidade(db, u.id),
    situacaoDoDelivery(db, u),
    sql<{ id: number; inicio: Date; ate: Date | null; motivo: string; por: string }>`
      SELECT p.id, p.inicio, p.ate, p.motivo, us.nome AS por
      FROM pausa_venda p JOIN usuario us ON us.id = p.criada_por
      WHERE p.unidade_id = ${u.id} AND p.encerrada_em IS NULL AND p.canal = 'delivery' AND p.categoria_id IS NULL
        AND (p.ate IS NULL OR p.ate > now())
      ORDER BY p.id`.execute(db),
  ]);
  const faixa = await pedidosNaFaixa(db, u.id, config.faixaMinutos);
  return {
    config,
    ultimaMudanca: ultima,
    bairros,
    agora,
    pausas: pausas.rows.map((p) => ({ id: p.id, inicio: new Date(p.inicio).toISOString(), ate: p.ate ? new Date(p.ate).toISOString() : null, motivo: p.motivo, por: p.por })),
    pedidosNaFaixa: faixa.pedidos,
    faixaComecou: faixa.comecou.toISOString(),
    podePausar: pode(quem.cargoAtivo, "horarios.gerenciar"),
    contasDeClientes: await contasDeClientes(db),
    podeMudarPagarNaEntrega: pode(quem.cargoAtivo, "delivery.pagar_na_entrega"),
  };
}

const centavos = (rotulo: string, min: number, max: number) =>
  z
    .number({ error: `${rotulo}: valor inválido.` })
    .int(`${rotulo}: valor em centavos inteiros.`)
    .min(min, `${rotulo}: de ${textoDosCentavos(min)} a ${textoDosCentavos(max)}.`)
    .max(max, `${rotulo}: de ${textoDosCentavos(min)} a ${textoDosCentavos(max)}.`);

const esquemaConfig = z
  .object(
    {
      aceitaEntrega: z.boolean({ error: "Diga se a loja faz entrega." }),
      aceitaRetirada: z.boolean({ error: "Diga se a loja aceita retirada." }),
      pedidoMinimoCentavos: centavos("Pedido mínimo", 0, 1_000_000),
      freteGratisAcimaCentavos: centavos("Frete grátis", 1, 1_000_000).nullable(),
      limitePorFaixa: z.number({ error: "Limite inválido." }).int("Limite: número inteiro.").min(1, "Limite de 1 a 500 pedidos.").max(500, "Limite de 1 a 500 pedidos.").nullable(),
      faixaMinutos: z.literal(FAIXAS_DE_MINUTOS, { error: "Faixa de 15, 30 ou 60 minutos." }),
      prazoExtraMin: z.number({ error: "Prazo inválido." }).int("Prazo: minutos inteiros.").min(0, "Prazo a mais de 0 a 180 minutos.").max(180, "Prazo a mais de 0 a 180 minutos."),
      /** "Aceitar pagamento online" (E27, decisão 0057). Sem o campo, fica como estava. */
      pagamentoOnline: z.boolean({ error: "Diga se a loja aceita pagamento online." }).optional(),
      abertosPorCliente: z.number({ error: "Pedidos aguardando: número inválido." }).int("Pedidos aguardando: número inteiro.").min(1, "Pedidos aguardando por cliente: de 1 a 10.").max(10, "Pedidos aguardando por cliente: de 1 a 10.").optional(),
      unidadesPorPedido: z.number({ error: "Unidades por pedido: número inválido." }).int("Unidades por pedido: número inteiro.").min(1, "Unidades por pedido: de 1 a 200.").max(200, "Unidades por pedido: de 1 a 200.").optional(),
      porcentoDoLivre: z.number({ error: "Parte do estoque: número inválido." }).int("Parte do estoque: número inteiro.").min(1, "Parte do estoque livre: de 1% a 100%.").max(100, "Parte do estoque livre: de 1% a 100%.").optional(),
      /** Teto geral de todos os pedidos online juntos (E27 parte 3, decisão 0059). Sem o campo, fica como estava. */
      porcentoGeralDoLivre: z
        .number({ error: "Parte do estoque livre de todos os pedidos: número inválido." })
        .int("Parte do estoque livre de todos os pedidos: número inteiro.")
        .min(1, "Parte do estoque livre para todos os pedidos online: de 1% a 100%.")
        .max(100, "Parte do estoque livre para todos os pedidos online: de 1% a 100%.")
        .optional(),
    },
    { error: "Regras em formato inválido." },
  )
  .strict()
  .refine((c) => c.aceitaEntrega || c.aceitaRetirada, "Escolha entrega, retirada ou as duas. Para parar de vender por um tempo, use a pausa.");

/** Muda as regras da loja online: uma linha nova (nada se apaga), na auditoria com antes e depois. Igual: não grava. */
export async function salvarConfigDaLojaOnline(db: Banco, ator: Ator | null, dados: unknown): Promise<LojaOnlineNaGestao> {
  const quem = await exigir(db, ator, "delivery.configurar", { tipo: "loja_online_config" });
  const d = validar(esquemaConfig, dados);
  const u = await unidadeDoAtor(db, quem);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_online_config:${u.id}`}))`.execute(trx);
    const { config: antes } = await configDaLojaOnline(trx, u.id);
    const depois: ConfigDaLojaOnline = {
      ...d,
      pagamentoOnline: d.pagamentoOnline ?? antes.pagamentoOnline,
      abertosPorCliente: d.abertosPorCliente ?? antes.abertosPorCliente,
      unidadesPorPedido: d.unidadesPorPedido ?? antes.unidadesPorPedido,
      porcentoDoLivre: d.porcentoDoLivre ?? antes.porcentoDoLivre,
      porcentoGeralDoLivre: d.porcentoGeralDoLivre ?? antes.porcentoGeralDoLivre,
      // O pagar na entrega fica como estava: só os sócios mudam, pela rota própria (salvarPagarNaEntrega; decisão 0073, H60).
      pagarNaEntrega: antes.pagarNaEntrega,
      naEntregaMaximoCentavos: antes.naEntregaMaximoCentavos,
      naEntregaPedidosAntes: antes.naEntregaPedidosAntes,
    };
    if (JSON.stringify(antes) === JSON.stringify({ ...antes, ...depois })) return;
    const r = await gravarConfig(trx, u.id, depois, quem.usuarioId);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "delivery.configurar",
      resultado: "permitido",
      alvoTipo: "loja_online_config",
      alvoId: r.rows[0]!.id,
      detalhes: { antes, depois },
      ip: quem.ip,
    });
  });
  return lojaOnlineNaGestao(db, quem);
}

/** Uma linha nova da configuração (nada se apaga nem muda; vale a última). */
async function gravarConfig(trx: Banco, unidadeId: number, c: ConfigDaLojaOnline, por: number) {
  return sql<{ id: string }>`
    INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos,
      limite_por_faixa, faixa_minutos, prazo_extra_min, pagamento_online, abertos_por_cliente, unidades_por_pedido, porcento_do_livre,
      porcento_geral_do_livre, pagar_na_entrega, na_entrega_maximo_centavos, na_entrega_pedidos_antes, por)
    VALUES (${unidadeId}, ${c.aceitaEntrega}, ${c.aceitaRetirada}, ${c.pedidoMinimoCentavos}, ${c.freteGratisAcimaCentavos}, ${c.limitePorFaixa},
      ${c.faixaMinutos}, ${c.prazoExtraMin}, ${c.pagamentoOnline}, ${c.abertosPorCliente}, ${c.unidadesPorPedido}, ${c.porcentoDoLivre},
      ${c.porcentoGeralDoLivre}, ${c.pagarNaEntrega}, ${c.naEntregaMaximoCentavos}, ${c.naEntregaPedidosAntes}, ${por})
    RETURNING id`.execute(trx);
}

const esquemaPagarNaEntrega = z
  .object(
    {
      pagarNaEntrega: z.boolean({ error: "Diga se a loja aceita pagar na entrega." }),
      naEntregaMaximoCentavos: centavos("Valor máximo do pedido para pagar na entrega", NA_ENTREGA_LIMITES.maximoMin, NA_ENTREGA_LIMITES.maximoMax),
      naEntregaPedidosAntes: z
        .number({ error: "Pedidos concluídos antes: número inválido." })
        .int("Pedidos concluídos antes: número inteiro.")
        .min(0, `Pedidos concluídos antes: de 0 a ${NA_ENTREGA_LIMITES.pedidosAntesMax}.`)
        .max(NA_ENTREGA_LIMITES.pedidosAntesMax, `Pedidos concluídos antes: de 0 a ${NA_ENTREGA_LIMITES.pedidosAntesMax}.`),
    },
    { error: "Regras em formato inválido." },
  )
  .strict();

/**
 * Pagar na entrega (E29 parte 5, decisão 0073, H60 e H62): a chave geral e os limites contra pedido falso. Só os sócios e o
 * programador (`delivery.pagar_na_entrega`); o banco confere de novo o cargo de quem grava. Uma linha nova da configuração (as
 * outras regras ficam como estavam), na auditoria com antes e depois. Igual: não grava.
 */
export async function salvarPagarNaEntrega(db: Banco, ator: Ator | null, dados: unknown): Promise<LojaOnlineNaGestao> {
  const quem = await exigir(db, ator, "delivery.pagar_na_entrega", { tipo: "loja_online_config" });
  const d = validar(esquemaPagarNaEntrega, dados);
  const u = await unidadeDoAtor(db, quem);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_online_config:${u.id}`}))`.execute(trx);
    const { config: antes } = await configDaLojaOnline(trx, u.id);
    const depois: ConfigDaLojaOnline = { ...antes, ...d };
    if (antes.pagarNaEntrega === d.pagarNaEntrega && antes.naEntregaMaximoCentavos === d.naEntregaMaximoCentavos && antes.naEntregaPedidosAntes === d.naEntregaPedidosAntes) return;
    const r = await gravarConfig(trx, u.id, depois, quem.usuarioId);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "delivery.pagar_na_entrega",
      resultado: "permitido",
      alvoTipo: "loja_online_config",
      alvoId: r.rows[0]!.id,
      detalhes: {
        antes: { pagarNaEntrega: antes.pagarNaEntrega, naEntregaMaximoCentavos: antes.naEntregaMaximoCentavos, naEntregaPedidosAntes: antes.naEntregaPedidosAntes },
        depois: d,
      },
      ip: quem.ip,
    });
  });
  return lojaOnlineNaGestao(db, quem);
}

/** Por que a conta não pode pagar na entrega este pedido (nulo: pode). As regras contra pedido falso (H62 da 0073). */
export async function motivoSemPagarNaEntrega(
  db: Banco,
  x: Parameters<typeof porQueSemPagarNaEntrega>[1],
): Promise<string | null> {
  return (await porQueSemPagarNaEntrega(db, x)).motivo;
}

/**
 * O mesmo de `motivoSemPagarNaEntrega`, com o motivo exato quando a resposta é a genérica (NA_ENTREGA_INDISPONIVEL): só
 * para a auditoria interna do "Pagar".
 */
export async function porQueSemPagarNaEntrega(
  db: Banco,
  x: {
    config: ConfigDaLojaOnline;
    contaId: number | null;
    /** O segredo da sessão do aparelho: o telefone da conta para o resumo (migração 0143). Sem ele, a suspensão só pela conta. */
    segredoDaConta?: string | null;
    totalCentavos: number;
    faturaCentavos: number;
    resgatePontos: number;
    unidades: number;
  },
): Promise<{ motivo: string | null; interno: MotivoInternoDoNaEntrega | null }> {
  const so = (motivo: string | null) => ({ motivo, interno: null });
  const generica = (interno: MotivoInternoDoNaEntrega) => ({ motivo: NA_ENTREGA_INDISPONIVEL, interno });
  if (!x.config.pagarNaEntrega || !x.config.aceitaEntrega) return so(NA_ENTREGA_DESLIGADO);
  if (!x.contaId) return so("Para pagar na entrega, entre na sua conta.");
  if (x.faturaCentavos > 0) return so("No convênio, a empresa paga na fatura: pague a sua parte com Pix ou cartão.");
  if (x.resgatePontos > 0) return so("Com troca por prêmio do Clube, pague com Pix ou cartão.");
  if (x.unidades > x.config.unidadesPorPedido) return so(`No máximo ${x.config.unidadesPorPedido} unidades por pedido online. Para um pedido maior, fale com a loja.`);
  if (x.totalCentavos > x.config.naEntregaMaximoCentavos)
    return so(`Pagar na entrega vale para pedidos de até ${textoDosCentavos(x.config.naEntregaMaximoCentavos)}. Pague com Pix ou cartão.`);
  // O resumo do telefone da conta (decisão do responsável, opção B, 26/12/2026; migração 0143): o telefone só pela sessão do
  // aparelho (Portão 3, M1), e só o resumo vai ao banco. Sem a chave das entregas, não há pagar na entrega.
  const telefone = x.segredoDaConta
    ? (await sql<{ telefone: string }>`SELECT telefone FROM loja_conta_dados(${x.segredoDaConta}::text) WHERE conta_id = ${x.contaId}`.execute(db)).rows[0]?.telefone
    : undefined;
  const resumo = telefone ? resumoDoTelefoneNaEntrega(telefone) : null;
  if (telefone && !resumo) return generica("sem_chave_das_entregas");
  const r = (
    await sql<{ feitos: number; aberto: boolean; suspensa: boolean; aberto_telefone: boolean; suspensa_telefone: boolean }>`
      SELECT (SELECT count(*)::int FROM loja_pedido o JOIN pedido_fim f ON f.pedido_id = o.pedido_id AND f.situacao = 'fechado' WHERE o.conta_id = ${x.contaId}) AS feitos,
        -- O pedido aberto e a suspensão (pela conta e pelo resumo do telefone dela) vêm da função do banco, só como sim ou não: a
        -- loja não lê o telefone de outras contas nem os pedidos delas (Portão 3, M1).
        e.aberto, e.suspensa, e.aberto_telefone, e.suspensa_telefone FROM loja_na_entrega_da_conta(${x.contaId}, ${resumo}::bytea) e`.execute(db)
  ).rows[0]!;
  // Um pedido para pagar na entrega não entregue ou cancelado suspende a conta e o telefone até um sócio liberar (revisão do PR
  // 414, M2, H74). Pela própria conta, o motivo (é dela).
  if (r.suspensa) return so(NA_ENTREGA_SUSPENSA);
  if (r.feitos < x.config.naEntregaPedidosAntes)
    return so(
      x.config.naEntregaPedidosAntes === 1
        ? NA_ENTREGA_HISTORICO
        : `Pagar na entrega fica disponível depois de ${x.config.naEntregaPedidosAntes} pedidos concluídos (pagos e entregues).`,
    );
  if (r.aberto) return so(NA_ENTREGA_ABERTO);
  // Só pelo telefone (revisão do PR 569, L1): o problema ou o pedido pode ser de outra pessoa. A resposta genérica.
  if (r.suspensa_telefone) return generica("suspensa_pelo_telefone");
  if (r.aberto_telefone) return generica("aberto_pelo_telefone");
  return so(null);
}

const esquemaBairro = z
  .object(
    {
      id: id("Bairro não encontrado.").optional(),
      nome: texto("Nome do bairro", 2, 60),
      taxaCentavos: centavos("Taxa de entrega", 0, 50_000),
      minutosEntrega: z.number({ error: "Tempo de entrega inválido." }).int("Tempo de entrega: minutos inteiros.").min(0, "Tempo de entrega de 0 a 180 minutos.").max(180, "Tempo de entrega de 0 a 180 minutos."),
      ativo: z.boolean({ error: "Diga se o bairro está ativo." }).optional().default(true),
    },
    { error: "Bairro em formato inválido." },
  )
  .strict();

/**
 * Cria (sem id) ou muda (com id) um bairro da área de entrega: sempre uma versão nova (desativar também), com quem e
 * quando, na auditoria. Dois bairros ativos com o mesmo nome (sem acento e sem maiúscula) não podem.
 */
export async function salvarBairroDaLojaOnline(db: Banco, ator: Ator | null, dados: unknown): Promise<LojaOnlineNaGestao> {
  const quem = await exigir(db, ator, "delivery.configurar", { tipo: "loja_online_bairro" });
  const d = validar(esquemaBairro, dados);
  const u = await unidadeDoAtor(db, quem);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_online_bairro:${u.id}`}))`.execute(trx);
    const todos = await bairrosDaUnidade(trx, u.id);
    const atual = d.id === undefined ? null : (todos.find((b) => b.id === d.id) ?? null);
    // Bairro de outra unidade responde igual a "não existe".
    if (d.id !== undefined && !atual) throw new ErroDeRegra("nao_encontrado", "Bairro não encontrado.");
    if (!atual && todos.length >= BAIRROS_POR_UNIDADE) throw new ErroDeRegra("conflito", `No máximo ${BAIRROS_POR_UNIDADE} bairros. Desative os que não atende mais.`);
    if (d.ativo) {
      const igual = todos.find((b) => b.ativo && b.id !== atual?.id && nomeDoBairroComparavel(b.nome) === nomeDoBairroComparavel(d.nome));
      if (igual) throw new ErroDeRegra("conflito", `Já existe o bairro ${igual.nome} na área de entrega.`);
    }
    if (atual && atual.nome === d.nome && atual.taxaCentavos === d.taxaCentavos && atual.minutosEntrega === d.minutosEntrega && atual.ativo === d.ativo) return;
    const bairroId =
      atual?.id ??
      (await sql<{ id: number }>`INSERT INTO loja_online_bairro (unidade_id, criado_por) VALUES (${u.id}, ${quem.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    const v = await sql<{ id: string }>`
      INSERT INTO loja_online_bairro_versao (bairro_id, nome, taxa_centavos, minutos_entrega, ativo, por)
      VALUES (${bairroId}, ${d.nome}, ${d.taxaCentavos}, ${d.minutosEntrega}, ${d.ativo}, ${quem.usuarioId}) RETURNING id`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "delivery.configurar",
      resultado: "permitido",
      alvoTipo: "loja_online_bairro",
      alvoId: bairroId,
      detalhes: {
        versao: v.rows[0]!.id,
        antes: atual ? { nome: atual.nome, taxaCentavos: atual.taxaCentavos, minutosEntrega: atual.minutosEntrega, ativo: atual.ativo } : null,
        depois: { nome: d.nome, taxaCentavos: d.taxaCentavos, minutosEntrega: d.minutosEntrega, ativo: d.ativo },
      },
      ip: quem.ip,
    });
  });
  return lojaOnlineNaGestao(db, quem);
}
