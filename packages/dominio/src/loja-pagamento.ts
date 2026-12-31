/**
 * Pagamento online da loja (E27 parte 1, decisão 0057; RC-08 critérios 1 a 5; RC-01).
 *
 * - "Pagar": UMA transação confere tudo de novo, sem a memória da revisão (loja aberta, horário, área, mínimo, limite por
 *   faixa, preço, desconto e o estoque exato pela reserva da rodada inteira). Ela grava o pedido aguardando pagamento,
 *   a reserva de estoque com prazo e a cobrança em "criando". Depois o provedor gera o Pix, fora da transação.
 *   A chave do carrinho é a idempotência: clique duplo, recarregar e repetir (com o MESMO corpo) devolvem o mesmo pedido.
 *   No banco fica só o resumo da chave e o resumo do corpo (Portão 3, M5): corpo diferente com a mesma chave recebe 409,
 *   sem nenhum dado do pedido.
 * - Confirmação: SÓ um aviso autêntico do provedor (a rota da gestão) ou a conferência do worker, que consulta o provedor,
 *   libera o pedido. Numa transação: a reserva vira consumo (uma baixa), os tickets e a outbox (o envio da rodada), o Pago
 *   sem caixa e o "quitada" (que pede a nota fiscal). O aviso repetido não faz nada. A tela do cliente só lê.
 *   A loja pública NUNCA confirma (Portão 3, M2; o banco recusa o "pago" gravado pelo papel dela, migração 0132): no cartão
 *   logo depois de cobrar e no "Simular pagamento" ela só PEDE a conferência ao worker e espera a resposta dele.
 * - Pagou e não dá para fazer (faltou insumo, a loja fechou, valor diferente, pagou depois de vencer): nada vai para a
 *   cozinha, o pagamento fica "estorno_pendente" e um alerta avisa quem cuida do caixa. A devolução pela porta é da
 *   parte 2.
 * - Expirou sem pagar (o worker confere no provedor antes): a reserva é solta e o pedido cancelado. O carrinho continua
 *   no aparelho.
 * - Autor dos registros: o usuário técnico "Loja online (sistema)" (desligado e sem senha: nunca entra).
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { marcarPagoVistoNoTotem, MINUTOS_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA } from "./totem-pago-sem-confirmacao";
import { PARA_A_GERENCIA } from "./caixa-cego";
import { reais } from "./caixa-comum";
import { calcularConta, travarMesDoConvenio } from "./caixa-conta";
import { ErroDeRegra } from "./erros";
import { transacaoNaFilaDoEnvio } from "./fila-do-envio";
import { esperaDoEstoqueEstourou, esperaDoEstoqueMs, traduzirEsperaDoEstoque } from "./estoque-espera";
import {
  configDaLojaOnline,
  esquemaRevisar,
  NA_ENTREGA_ABERTO,
  NA_ENTREGA_DESLIGADO,
  NA_ENTREGA_HISTORICO,
  NA_ENTREGA_INDISPONIVEL,
  NA_ENTREGA_SUSPENSA,
  revisarComConvenio,
  type MotivoInternoDoNaEntrega,
} from "./loja-online";
import { FORMAS_NA_ENTREGA, trocoDe, TROCO_MAXIMO_CENTAVOS, type PagarNaEntregaDoPedido } from "./entregas-na-entrega-comum";
import { sessaoTerminouNoMeio, travarConveniosDaConta } from "./cliente-conta";
import { gravarItensDePremio, premioNaEntregaRecusado, PREMIOS_SO_NA_LOJA, TROCA_MUDOU_AGORA, trocaRecusada } from "./clube-premios";
import { PRESENTE_MUDOU_AGORA, PRESENTE_SO_NA_LOJA, presenteNaEntregaRecusado, presenteRecusado } from "./clube-presentes";
import { textoDosPontos } from "./clube-pontos-comum";
import { resumoDoIpParaOPedido } from "./loja-ip-resumo";
import { resumoDoTelefoneNaEntrega } from "./loja-na-entrega-telefone";
import {
  acompanhamentoDoPedido,
  CARRINHO_JA_VIROU_PEDIDO,
  FORMATO_DO_SEGREDO,
  MOTIVO_CARRINHO_ENCERRADO,
  linkVale,
  LINKS_POR_PEDIDO,
  primeiroNome,
  resumoDoSegredo,
  segredoNovo,
  situacaoDoPedidoOnline,
  type FornecedorDeCenario,
} from "./loja-acompanhar";
import {
  CARTAO_NAO_CONFIRMADO,
  NUMERO_DE_CARTAO_RECUSADO,
  PIX_NAO_GERADO,
  SEM_ESTOQUE_PARA_O_CARRINHO,
  textoDoPagarNaEntrega,
  textoDoPedidoOnline,
  type PedidoOnlinePublico,
  type RespostaDoPagar,
} from "./loja-pagamento-comum";
import { pareceNumeroDeCartao, type ProvedorCartao } from "./cartao-provedor";
import { sorteioDoSimulador } from "./simulador-devolucao";
import { enviarRodadaNaTrx, inserirItem, reservarRodadaNaTrx, travarPedido } from "./pedidos";
import { textoDaSenha } from "./pedidos-comum";
import { tratarPagamentoPix } from "./pix";
import { codigoDoErro, comLimite, conferirCobrancaCriada, ESPERA_DO_PROVEDOR_MS, pagamentoValido, PROVEDORES_PIX_CONHECIDOS, validadeDoPixEmMinutos, type PagamentoDoProvedor, type ProvedorDePagamento, type ProvedorPix } from "./pix-provedor";
import { ProvedorPixSimulado } from "./pix-simulador";
import { calcularPrecoDoItem } from "./preco-do-item";
import type { EscolhaDoItem } from "./produtos-comum";
import type { Ator } from "./sessao";
import type { LOGINS_TECNICOS } from "./usuarios-tecnicos";
import { validar } from "./validar";

export * from "./loja-pagamento-comum";

/**
 * Cartão incerto (o provedor não confirmou nem negou a cobrança): por quanto tempo o worker continua consultando antes de
 * desistir e avisar a gerência para conferir no painel do provedor (hipótese H10 da decisão 0058).
 */
export const PRAZO_DA_DUVIDA_MINUTOS = 60;
/** Folga da reserva além da validade do Pix: o tempo para a confirmação do banco chegar (hipótese H3). */
export const FOLGA_DA_RESERVA_MINUTOS = 5;
/** "Gerando" há mais que isto: o servidor caiu entre a transação e o provedor (o worker encerra como "falhou"). */
export const GERANDO_NO_MAXIMO_SEGUNDOS = 120;
/**
 * Conferência do worker (aviso perdido e vencimento). As encerradas sem pagamento (vencidas, ou canceladas no totem) têm a
 * mesma janela do Pix do caixa (decisão 0043, hipótese 11): 30 minutos, cada uma no máximo a cada 60 s. Aqui a janela conta da
 * validade ou do encerramento, o que vier por último (o worker pode ter ficado parado e encerrado bem depois da validade).
 * As vagas delas são só delas (5 por volta): não tiram a vez das abertas nem ficam sem vez quando há muitas abertas.
 */
export const CONFERENCIA_ONLINE = {
  porVolta: 20,
  intervaloSegundos: 30,
  esperaInicialSegundos: 20,
  margemDeExpiracaoSegundos: 60,
  encerradasMinutos: 30,
  encerradasPorVolta: 5,
  encerradasIntervaloSegundos: 60,
  /**
   * Uma contagem de erro do provedor por consulta de verdade (revisão do PR 719, N4): dois workers que consultam a mesma cobrança
   * na mesma volta contam uma vez só. Uma segunda contagem da mesma cobrança dentro deste tempo é ignorada (a conferência
   * normal pergunta a cada 30 s).
   */
  contagemMinimaSegundos: 20,
} as const;
export const LOGIN_DO_SISTEMA_DA_LOJA: (typeof LOGINS_TECNICOS)[number] = "sistema.loja_online";

/*
 * O link de acompanhamento: cada "Pagar" do carrinho SORTEIA um segredo (no banco, só o resumo; a chave do carrinho em
 * texto não revela o link). Teto de links por pedido (o "Pagar" repetido não enche a tabela). O segredo, o resumo, o teto
 * e a validade do link ficam em loja-acompanhar.ts (E28, decisão 0068).
 */
const PRECO_MUDOU_AGORA = "O preço mudou agora. Confira o pedido e toque em Pagar de novo.";
/** O banco recusou o preço que o código calculou com o cardápio parado (código e banco divergem): nada gravado nem cobrado. */
export const PRECO_NAO_CONFERIU = "Não conseguimos conferir o preço deste pedido agora. Nada foi cobrado e a loja foi avisada. Tente de novo mais tarde.";

/** O cardápio mudou desde o cálculo do "Pagar"? (Um item que o código agora recusa também conta como mudado.) */
async function cardapioMudou(db: Banco, precos: { produtoId: number; escolha: EscolhaDoItem; unitarioCentavos: number }[]): Promise<boolean> {
  for (const p of precos) {
    try {
      if ((await calcularPrecoDoItem(db, p.produtoId, "delivery", p.escolha)).unitarioCentavos !== p.unitarioCentavos) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Código e banco divergem no preço (revisão da 0060, achado 5): um erro no registro (sem dado pessoal: só os produtos e os
 * preços do código) e um alerta para a gerência, para a divergência não se esconder atrás de "o preço mudou".
 */
/** O texto do alerta (o gatilho da loja, migração 0198, confere este mesmo texto; o teste compara). */
export const textoDoPrecoDivergente = (produtoIds: number[]) =>
  `A loja online recusou um pedido porque o preço calculado pelo sistema não conferiu com o banco (produtos ${[...new Set(produtoIds)].join(", ")}). Nada foi cobrado. Avise o suporte do sistema.`;

async function avisarPrecoDivergente(db: Banco, unidadeId: number, precos: { produtoId: number; unitarioCentavos: number }[]): Promise<void> {
  const itens = precos.map((p) => ({ produtoId: p.produtoId, unitarioCentavos: p.unitarioCentavos }));
  console.error(JSON.stringify({ nivel: "erro", mensagem: "o banco recusou o preço do cardápio calculado pelo código (pedido online)", itens }));
  try {
    await criarAlerta(db, {
      unidadeId,
      paraCargos: PARA_A_GERENCIA,
      tipo: "loja_online.preco_divergente",
      texto: textoDoPrecoDivergente(itens.map((i) => i.produtoId)),
      dados: { itens },
    });
  } catch (x) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao gravar o alerta de preço divergente", erro: (x as { code?: string }).code ?? "desconhecido" }));
  }
}
/**
 * A conferência da ficha técnica (migração 0211, Segurança S5) recusou a reserva ou a baixa que o código calculou: o banco faz
 * a mesma conta da ficha, com a ficha do fim da transação. O normal é a ficha ter mudado no meio do "Pagar" (S5-H1): o "Pagar"
 * tenta mais uma vez sozinho, numa transação nova (revisão do PR 764, L2). Recusado de novo: nada gravado nem cobrado, o cliente
 * recebe esta frase (409, nunca 500) e a gerência um alerta (sem dado do cliente: só os produtos).
 */
export const CARDAPIO_MUDOU_AGORA = "O cardápio mudou agora. Confira e toque em Pagar de novo.";
/** A recusa da conferência da ficha (0211 e 0213): "reserva", "baixa" ou "consumo" (o detalhamento), ou nulo se não for ela. */
export function fichaNaoConferiu(e: unknown): "reserva" | "baixa" | "consumo" | null {
  if (!e || typeof e !== "object" || (e as { code?: unknown }).code !== "42501") return null;
  const m = String((e as { message?: unknown }).message);
  if (/^(A loja pública|O totem) só reserva o que a ficha técnica do pedido pede\.$/.test(m)) return "reserva";
  if (/^A loja pública só grava o consumo que a ficha técnica do pedido pede\.$/.test(m)) return "consumo";
  if (/^A loja pública só manda para a cozinha com a baixa que a ficha técnica do pedido pede\.$/.test(m)) return "baixa";
  return null;
}
/** O texto do alerta (o gatilho da loja, migração 0211, confere este mesmo texto; o teste compara). */
export const textoDaFichaDivergente = (produtoIds: number[]) =>
  `A loja online recusou um pedido duas vezes seguidas porque a reserva ou a baixa do estoque calculada pelo sistema não conferiu com a ficha técnica no banco (produtos ${produtoIds.join(", ")}). Nada foi cobrado. Confira se a ficha mudou nesse instante; se não, avise o suporte do sistema.`;

async function avisarFichaDivergente(db: Banco, unidadeId: number, produtoIds: number[], motivo: "reserva" | "baixa" | "consumo"): Promise<void> {
  const produtos = [...new Set(produtoIds)];
  console.error(JSON.stringify({ nivel: "erro", mensagem: "a conferência da ficha recusou o pedido online duas vezes seguidas", motivo, produtos }));
  if (!produtos.length) return;
  try {
    await criarAlerta(db, { unidadeId, paraCargos: PARA_A_GERENCIA, tipo: "loja_online.ficha_divergente", texto: textoDaFichaDivergente(produtos), dados: { produtos } });
  } catch (x) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao gravar o alerta da ficha divergente", erro: (x as { code?: string }).code ?? "desconhecido" }));
  }
}
/**
 * O total mudou entre a revisão (dentro do "Pagar") e a gravação do pedido online: o banco recusou o desconto de
 * funcionário (migração 0080, decisão 0062), porque o percentual da casa mudou nesse meio tempo ou a chave da pessoa não
 * vale mais. Nada foi gravado nem cobrado.
 */
export const TOTAL_MUDOU_AGORA = "O total mudou agora. Confira o pedido e toque em Pagar de novo.";
/**
 * A recusa do banco ao desconto da conta do pedido online: o de funcionário (gatilho loja_pedido_desconto_funcionario,
 * migração 0080) e o do Clube (loja_pedido_desconto_clube, migração 0090: a pessoa saiu do Clube ou a regra mudou entre a
 * revisão e a gravação), e os pontos do Clube que não conferem (loja_pedido_pontos_clube, migração 0094: o mesmo motivo).
 */
export const descontoDeFuncionarioRecusado = (e: unknown): boolean =>
  !!e &&
  typeof e === "object" &&
  (e as { code?: unknown }).code === "23514" &&
  /^(Desconto (de funcionário (sem a chave|acima do percentual)|do Clube )|Pontos do Clube que não conferem )/.test(String((e as { message?: unknown }).message));
/** O motivo exato de uma recusa do banco que tem a resposta genérica (só pelo telefone; revisão do PR 569, L1), ou nulo. */
export function naEntregaRecusadoPeloTelefone(e: unknown): MotivoInternoDoNaEntrega | null {
  if (!e || typeof e !== "object" || (e as { code?: unknown }).code !== "23514") return null;
  const m = String((e as { message?: unknown }).message);
  if (/loja_pedido_na_entrega_suspensa_telefone/.test(m)) return "suspensa_pelo_telefone";
  if (/loja_pedido_na_entrega_aberto_telefone/.test(m)) return "aberto_pelo_telefone";
  if (/loja_pedido_na_entrega_resumo/.test(m)) return "sem_chave_das_entregas";
  return null;
}
/**
 * A recusa por um motivo do pagar na entrega que dá a resposta genérica (NA_ENTREGA_INDISPONIVEL), com o motivo exato só para
 * a auditoria interna (a resposta pública leva só a mensagem e o código, nunca `interno`).
 */
class RecusaDoNaEntrega extends ErroDeRegra {
  constructor(readonly interno: MotivoInternoDoNaEntrega) {
    super("conflito", NA_ENTREGA_INDISPONIVEL);
  }
}
/** A recusa do banco ao pagar na entrega (migração 0110): a frase para o cliente, ou nulo se não for essa recusa. */
export function naEntregaRecusadoPeloBanco(e: unknown): string | null {
  if (!e || typeof e !== "object" || (e as { code?: unknown }).code !== "23514") return null;
  const m = String((e as { message?: unknown }).message);
  // Só pelo telefone: a resposta genérica, antes das outras (os códigos começam igual; revisão do PR 569, L1).
  if (naEntregaRecusadoPeloTelefone(e)) return NA_ENTREGA_INDISPONIVEL;
  if (/loja_pedido_na_entrega_aberto/.test(m)) return NA_ENTREGA_ABERTO;
  if (/loja_pedido_na_entrega_historico/.test(m)) return NA_ENTREGA_HISTORICO;
  if (/loja_pedido_na_entrega_suspensa/.test(m)) return NA_ENTREGA_SUSPENSA;
  if (/loja_pedido_na_entrega_|Pedido para pagar na entrega/.test(m)) return NA_ENTREGA_DESLIGADO;
  return null;
}
/** A recusa do banco quando o preço gravado no item não é o do cardápio do delivery (migração 0078, decisão 0060). */
export const precoForaDoCardapio = (e: unknown): boolean =>
  !!e && typeof e === "object" && (e as { code?: unknown }).code === "23514" && /não é o do cardápio do delivery/.test(String((e as { message?: unknown }).message));
const iguais = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

// ---------------------------------------------------------------- a chave do carrinho (Portão 3, M5; migração 0132)

/**
 * O resumo da chave do carrinho, o único gravado em loja_pedido.chave (o banco calcula o mesmo em loja_chave_resumo): quem lê
 * o banco ou um backup não tira dele a chave que está no aparelho. SHA-256 em base64url (43 letras).
 */
export const resumoDaChaveDoCarrinho = (chave: string) => createHash("sha256").update(`loja_pedido_chave:${chave}`, "utf8").digest("base64url");

/** O valor com as chaves dos objetos em ordem (o mesmo corpo escrito em outra ordem dá o mesmo resumo). */
function emOrdem(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(emOrdem);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, emOrdem((v as Record<string, unknown>)[k])]));
  return v;
}

/**
 * O resumo do corpo do "Pagar" (já validado): tudo o que define o pedido, mais a conta logada (do cookie, no servidor), sem
 * a chave, o token do cartão e o código de teste (o mesmo pedido tentado de novo pode vir com outro token). Com a chave em
 * texto no resumo: sem ela, o resumo não serve para adivinhar o nome, o telefone ou o endereço.
 */
export function resumoDoCorpoDoPagar(chave: string, contaId: number | null, corpo: Record<string, unknown>): string {
  const { chave: _chave, cartaoToken: _token, codigoDeTeste: _codigo, ...resto } = corpo;
  void _chave;
  void _token;
  void _codigo;
  return createHash("sha256").update(`loja_pedido_corpo:${chave}:${contaId ?? "convidado"}:${JSON.stringify(emOrdem(resto))}`, "utf8").digest("base64url");
}

/** A mesma chave com outro corpo (ou um pedido de antes da 0132, sem o resumo do corpo): 409 sem nenhum dado do pedido. */
export const PAGAR_REPETIDO_DIFERENTE =
  "Este carrinho já virou um pedido com outros dados. Abra o link do pedido que apareceu na tela, ou apague o carrinho deste aparelho para montar outro.";
/**
 * Links novos pelo "Pagar" repetido do mesmo carrinho: no máximo 5 a cada 10 minutos (o toque duplo, recarregar e a
 * internet que caiu cabem com folga), além do teto de 20 por pedido (LINKS_POR_PEDIDO).
 */
export const LINKS_DO_PAGAR_REPETIDO = { porJanela: 5, janelaMinutos: 10 } as const;
const PEDIDO_JA_FEITO = "Este pedido já foi feito. Abra o link do pedido que apareceu na tela.";

// ---------------------------------------------------------------- o ator técnico

/** O ator do sistema da loja online, montado só aqui no servidor (nunca vem de uma sessão). */
export async function atorDaLojaOnline(db: Banco, unidadeId: number): Promise<Ator & { unidadeId: number }> {
  // Pela função do banco (a loja pública não lê o login da equipe; segunda revisão da 0059).
  const u = (await sql<{ id: number; nome: string }>`SELECT id, nome FROM loja_autor_tecnico()`.execute(db)).rows[0];
  if (!u) throw new Error("Usuário técnico da loja online não encontrado (migração 0074).");
  return { ...atorTecnicoBase(u, LOGIN_DO_SISTEMA_DA_LOJA), unidadeId };
}

/** O ponto de venda do pedido do motor "pagar antes do preparo" (decisão 0066): o online (delivery) ou o totem (loja). */
export type PontoDeVenda = "online" | "totem";
export const LOGIN_DO_SISTEMA_DO_TOTEM: (typeof LOGINS_TECNICOS)[number] = "sistema.totem";

/**
 * O ator do sistema do totem (H39): o autor técnico `sistema.totem` (migração 0118), pela função do banco (o papel do totem
 * não lê o cadastro da equipe). Montado só aqui no servidor.
 */
export async function atorDoTotemTecnico(db: Banco, unidadeId: number): Promise<Ator & { unidadeId: number }> {
  const u = (await sql<{ id: number; nome: string }>`SELECT id, nome FROM totem_autor_tecnico()`.execute(db)).rows[0];
  if (!u) throw new Error("Usuário técnico do totem não encontrado (migração 0118).");
  return { ...atorTecnicoBase(u, LOGIN_DO_SISTEMA_DO_TOTEM), unidadeId };
}

/** Os campos de todo autor técnico, num lugar só (campo novo na sessão entra aqui). */
function atorTecnicoBase(u: { id: number; nome: string }, login: (typeof LOGINS_TECNICOS)[number]): Ator {
  return {
    usuarioId: u.id,
    nome: u.nome,
    login,
    cargos: ["atendente"],
    cargoAtivo: "atendente",
    unidadeId: null,
    sessaoId: null,
    estacaoId: null,
    segundoFator: "nao_exige",
    segundoFatorConfigurado: false,
    codigoConfirmado: false,
    ip: null,
  };
}

/** O autor técnico de cada ponto de venda: o da loja online no pedido online, o do totem no pedido do totem. */
export const atorDoMotor = (db: Banco, ponto: PontoDeVenda, unidadeId: number) => (ponto === "totem" ? atorDoTotemTecnico(db, unidadeId) : atorDaLojaOnline(db, unidadeId));

async function unidadeDaLoja(db: Banco): Promise<number> {
  const u = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "A loja online ainda não está pronta.");
  return u.id;
}

/**
 * A conta da sessão é membro ativo do Clube com alergia registrada. Pela função do banco que recebe o segredo da sessão
 * (Portão 3, M1): a loja não lê as alergias (dado de saúde) de nenhuma conta; a gestão também não.
 */
async function contaComAlergia(trx: Banco, segredoDaConta: string | null): Promise<boolean> {
  const x = (await sql<{ x: boolean | null }>`SELECT loja_clube_tem_alergia(${segredoDaConta}::text) AS x`.execute(trx)).rows[0]!.x;
  // Nulo: a sessão acabou no meio do "Pagar" (revisão do PR 470, BAIXO 2). Recusa (a transação inteira volta: nem pedido, nem
  // cobrança), em vez de seguir sem o alerta de alergia da cozinha.
  if (x === null) throw new ErroDeRegra("nao_autenticado", SESSAO_TERMINOU);
  return x;
}
/** A sessão da conta acabou no meio do "Pagar" (saiu em outro aparelho, venceu, apagou a conta). */
export const SESSAO_TERMINOU = "Sua sessão terminou. Entre na sua conta de novo e toque em Pagar.";

// ---------------------------------------------------------------- "Pagar"

const esquemaPagar = z
  .object(
    {
      ...esquemaRevisar.shape,
      // A chave do carrinho é o segredo do pedido no aparelho: no "Pagar", pelo menos 20 caracteres sorteados.
      chave: z.string({ error: "Chave inválida." }).regex(/^[A-Za-z0-9_-]{20,100}$/, "Chave inválida."),
      forma: z.enum(["pix", "cartao", "na_entrega"], { error: "Forma de pagamento inválida." }),
      /**
       * Pagar na entrega (E29 parte 5, decisão 0073): a forma que o cliente vai usar na porta e, no dinheiro, a nota dele
       * ("troco para quanto"). Nada é cobrado agora; o caixa marca Pago depois da entrega.
       */
      naEntrega: z
        .object(
          {
            forma: z.enum(FORMAS_NA_ENTREGA, { error: "Escolha como vai pagar na entrega." }),
            trocoParaCentavos: z.number({ error: "Troco inválido." }).int("Troco inválido.").min(1, "Troco inválido.").max(200_000, "Troco inválido.").optional(),
          },
          { error: "Pagar na entrega em formato inválido." },
        )
        .strict()
        .optional(),
      // Cartão (E27 parte 2, decisão 0058): SÓ o token do provedor (o número do cartão vai do aparelho direto ao provedor).
      cartaoToken: z.string({ error: "Cartão inválido." }).min(8, "Cartão inválido.").max(200, "Cartão inválido.").regex(/^[A-Za-z0-9_. -]+$/, "Cartão inválido.").optional(),
      // Homologação: o cartão de teste pede o código de teste do servidor (como o "Simular pagamento" do Pix).
      codigoDeTeste: z.string().max(200).optional(),
      /** O total que a tela mostrou: nunca é usado para cobrar; diferente do calculado, recusa sem cobrar. */
      totalVistoCentavos: z.number({ error: "Total inválido." }).int("Total inválido.").min(0, "Total inválido.").max(100_000_000, "Total inválido."),
      /**
       * Convênio em que a empresa paga (E27 parte 3, decisão 0059): o que a tela mostrou que o cliente paga online. Com a
       * parte da empresa, é obrigatório e tem de bater com o calculado (senão recusa sem cobrar).
       */
      aPagarVistoCentavos: z.number({ error: "Total inválido." }).int("Total inválido.").min(0, "Total inválido.").max(100_000_000, "Total inválido.").optional(),
      /**
       * Troca por prêmios do Clube (parte 4 da 0072): os pontos que a tela mostrou que a troca pede. Com prêmio, obrigatório
       * e tem de bater com o calculado agora ("preço do dia"; senão recusa sem cobrar nem tirar pontos).
       */
      pontosVistos: z.number({ error: "Pontos inválidos." }).int("Pontos inválidos.").min(0, "Pontos inválidos.").max(10_000_000, "Pontos inválidos.").optional(),
      /**
       * D7 (migração 0156): "Mostrar meu primeiro nome na TV da loja", só na retirada (a entrega não passa pela TV). Sem o
       * campo: só a senha na TV.
       */
      nomeNaTv: z.boolean({ error: "Pedido em formato inválido." }).optional(),
    },
    { error: "Pedido em formato inválido." },
  )
  .strict()
  .refine((d) => (d.forma === "cartao") === (d.cartaoToken !== undefined), { error: "Forma de pagamento inválida." })
  .refine((d) => (d.forma === "na_entrega") === (d.naEntrega !== undefined), { error: "Forma de pagamento inválida." })
  .refine((d) => d.naEntrega?.trocoParaCentavos === undefined || d.naEntrega.forma === "dinheiro", { error: "Troco só no dinheiro." })
  .refine((d) => !d.premios?.length || d.pontosVistos !== undefined, { error: "Pontos inválidos." });

type LinhaDoPagamento = {
  id: number;
  loja_pedido_id: number;
  pedido_id: number;
  unidade_id: number;
  estado: "criando" | "aguardando" | "pago" | "expirado" | "falhou" | "incerto" | "estorno_pendente" | "estornado";
  /** "cartao_presencial": a maquininha do totem (Totem T5-2a, migração 0161; o motor dela é o totem-cartao.ts). */
  forma: "pix" | "cartao" | "cartao_presencial";
  motivo: string | null;
  valor_centavos: number;
  provedor: string;
  txid: string | null;
  expira_em: Date | null;
  id_pagamento: string | null;
  criado_em: Date;
  /** A parte da empresa na fatura (convênio; decisão 0059). */
  fatura_centavos: number;
  /** O canal do pedido (delivery no online, loja no totem) e o ponto de venda (decisão 0066). */
  canal: "loja" | "delivery";
  ponto: PontoDeVenda;
};

/**
 * "Pagar" (público). `pix` e `cartao`: os provedores do ambiente (nulo: aquela forma não está disponível). `contaId`: a
 * conta do aparelho (nula: convidado, que manda nome e telefone).
 * Cartão (E27 parte 2, decisão 0058): só o TOKEN do provedor chega aqui (um número de cartão é recusado sem ser gravado);
 * a referência da cobrança é nossa e fica gravada antes de falar com o provedor; a aprovação só vale pela consulta ao
 * provedor (logo depois de cobrar) ou pelo aviso assinado.
 */
export async function pagarPedidoOnline(
  db: Banco,
  dados: unknown,
  opcoes: {
    contaId: number | null;
    /** O cookie da sessão da conta (o mesmo de onde veio `contaId`): os dados pessoais da conta (nome, telefone, alergia) só vêm por ele (Portão 3, M1). */
    segredoDaConta?: string | null;
    ip?: string | null;
    esperaDoProvedorMs?: number;
    env?: AmbienteDoSimulador;
    /** Só nos testes e no treino: faz o papel do worker na conferência pedida pelo cartão (ConferenciaPedida). */
    conferencia?: ConferenciaPedida;
    /**
     * A fila própria do envio da loja (plano G3, PR 2): só a transação do "Pagar" (pedido, reserva e cobrança em
     * "criando") passa por ela. Sem conexão livre em 5 s: "Muitos pedidos ao mesmo tempo. Toque em Pagar de novo.", sem
     * nada gravado. O que vem depois (o provedor, a cobrança em "aguardando", soltar a reserva se falhar, ler o pedido)
     * fica em `db`, a fila geral, que espera o quanto for preciso: nunca fica pela metade por falta de conexão.
     */
    filaDoEnvio?: Banco;
  },
  pix: ProvedorPix | null,
  cartao: ProvedorCartao | null = null,
): Promise<RespostaDoPagar> {
  // Um número de cartão no lugar do token: recusado antes de tudo, sem gravar nem escrever em log.
  if (dados && typeof dados === "object" && typeof (dados as { cartaoToken?: unknown }).cartaoToken === "string" && pareceNumeroDeCartao((dados as { cartaoToken: string }).cartaoToken))
    throw new ErroDeRegra("dados_invalidos", NUMERO_DE_CARTAO_RECUSADO);
  const d = validar(esquemaPagar, dados);
  // Pagar na entrega (E29 parte 5): nenhum provedor (nada é cobrado online).
  const naEntrega = d.forma === "na_entrega" ? d.naEntrega! : null;
  const provedor: ProvedorPix | ProvedorCartao | null = d.forma === "pix" ? pix : d.forma === "cartao" ? cartao : null;
  if (!provedor && !naEntrega)
    throw new ErroDeRegra("conflito", d.forma === "pix" ? "O pagamento online não está disponível agora." : "O pagamento com cartão não está disponível agora. Pague com Pix.");
  if (d.forma === "cartao") {
    if (!cartao!.tokenValido(d.cartaoToken!)) throw new ErroDeRegra("dados_invalidos", "Cartão inválido. Atualize a página e tente de novo.");
    // Homologação: o cartão de teste só com o código de teste do servidor (quem testa pega com quem cuida do servidor).
    if (cartao!.simulacao) conferirCodigoDeTeste(d.codigoDeTeste ?? null, opcoes.env);
  }
  const acompanhar = segredoNovo();
  const { forma, totalVistoCentavos, aPagarVistoCentavos, pontosVistos, cartaoToken: _token, codigoDeTeste: _codigo, naEntrega: _naEntrega, nomeNaTv: _nomeNaTv, ...paraRevisar } = d;
  void _token;
  void _codigo;
  void _naEntrega;
  void _nomeNaTv;
  const simulacao = provedor?.simulacao ?? false;
  const unidadeId = await unidadeDaLoja(db);
  const ator = await atorDaLojaOnline(db, unidadeId);
  const validadeMin = validadeDoPixEmMinutos();

  // O preço que o código calculou para cada item no "Pagar" (para saber, se o banco recusar o preço, se o cardápio mudou).
  const precosDoCodigo: { produtoId: number; escolha: EscolhaDoItem; unitarioCentavos: number }[] = [];
  // No banco, só os resumos da chave e do corpo (Portão 3, M5).
  const chaveNoBanco = resumoDaChaveDoCarrinho(d.chave);
  const corpoResumo = resumoDoCorpoDoPagar(d.chave, opcoes.contaId, d);
  // A espera máxima pela trava do estoque na reserva (plano G3, PR 5; decisão 0027): lida antes de abrir a transação.
  const esperaMaximaMs = esperaDoEstoqueMs();
  // Os produtos do carrinho (só os números), para o alerta da ficha divergente.
  const produtosDoCarrinho = d.itens.map((i) => i.produtoId);
  const umaTentativa = () => transacaoNaFilaDoEnvio(opcoes.filaDoEnvio ?? db, "pagar", async (trx) => {
    // Cada tentativa recomeça a lista (a segunda, depois da recusa da conferência da ficha, não soma com a primeira).
    precosDoCodigo.length = 0;
    // 1. A chave do carrinho: a mesma chave com o MESMO corpo devolve o mesmo pedido (nada novo gravado além do link).
    // A trava é pelo RESUMO da chave, a mesma do link novo da conta, do carrinho do Clube e do totem (revisão do PR 468): o
    // "Pagar" e o "Acompanhar" da conta ao mesmo tempo nunca passam juntos do teto de links.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${chaveNoBanco}`}))`.execute(trx);
    const ja = (await sql<{ id: number; links: number; recentes: number; vale: boolean; corpo: string | null; ponto: PontoDeVenda }>`
      SELECT o.id, (SELECT count(*)::int FROM loja_pedido_link l WHERE l.loja_pedido_id = o.id) AS links,
        (SELECT count(*)::int FROM loja_pedido_link l WHERE l.loja_pedido_id = o.id
           AND l.criado_em > clock_timestamp() - make_interval(mins => ${LINKS_DO_PAGAR_REPETIDO.janelaMinutos})) AS recentes,
        ${linkVale()} AS vale, o.corpo_resumo AS corpo, o.ponto_de_venda AS ponto
      FROM loja_pedido o WHERE o.chave = ${chaveNoBanco}`.execute(trx)).rows[0];
    // A chave de um pedido do totem (revisão do PR T2a, M1): nada de link para ele; a loja troca a chave, como no carrinho
    // encerrado. Antes da conferência do corpo (o pedido do totem não tem o resumo do corpo).
    if (ja && ja.ponto !== "online") throw new ErroDeRegra("conflito", CARRINHO_JA_VIROU_PEDIDO, { motivo: MOTIVO_CARRINHO_ENCERRADO });
    if (ja) {
      // O link desse pedido já não vale (revisão do PR 344, M1): nada de link novo que não abre; a loja troca a chave (sem
      // nenhum dado do pedido: vale para qualquer corpo).
      if (!ja.vale) throw new ErroDeRegra("conflito", CARRINHO_JA_VIROU_PEDIDO, { motivo: MOTIVO_CARRINHO_ENCERRADO });
      // Só a chave não basta (Portão 3, M5): outro corpo (outro nome, outra entrega, outro total), outra conta ou um pedido de
      // antes da 0132 recebe 409 sem nenhum dado do pedido e sem link novo.
      if (ja.corpo === null || !iguais(ja.corpo, corpoResumo)) throw new ErroDeRegra("conflito", PAGAR_REPETIDO_DIFERENTE);
      if (ja.links >= LINKS_POR_PEDIDO || ja.recentes >= LINKS_DO_PAGAR_REPETIDO.porJanela) throw new ErroDeRegra("conflito", PEDIDO_JA_FEITO);
      // A chave do carrinho nesta transação: só com ela a loja cria o link de um pedido que já existia (migração 0215).
      await sql`SELECT set_config('erp.loja_chave', ${d.chave}, true)`.execute(trx);
      await sql`INSERT INTO loja_pedido_link (resumo, loja_pedido_id) VALUES (${resumoDoSegredo(acompanhar)}, ${ja.id})`.execute(trx);
      return null;
    }
    // 1b. Pagar na entrega: a trava da configuração (compartilhada; o sócio que liga ou desliga a pega exclusiva). Assim o
    // pedido e a mudança da chave passam um de cada vez, e o pedido grava a versão que o permitiu.
    if (naEntrega) await sql`SELECT pg_advisory_xact_lock_shared(hashtext(${`loja_online_config:${unidadeId}`}))`.execute(trx);
    // 2. O limite por faixa conta sob a trava da unidade (dois "Pagar" juntos não passam do limite). Sem limite, sem trava.
    const { config, id: configId } = await configDaLojaOnline(trx, unidadeId);
    if (config.limitePorFaixa !== null) await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_online_faixa:${unidadeId}`}))`.execute(trx);
    // 2b. Os convênios aprovados da conta (decisão 0059): a trava da pessoa (a mesma do caixa) antes de ler o limite. Dois
    // "Pagar" da mesma pessoa, ou um "Pagar" e o caixa, nunca passam juntos do limite.
    if (opcoes.contaId) await travarConveniosDaConta(trx, opcoes.contaId);
    // 2c. As regras do Clube (decisão 0072): a trava compartilhada que a gestão pega exclusiva ao salvar. Uma troca de regra
    // espera este "Pagar" terminar, ou este "Pagar" espera a troca e já revisa com a versão nova.
    if (opcoes.contaId) await sql`SELECT pg_advisory_xact_lock_shared(hashtext('clube_regras'))`.execute(trx);
    // 3. Tudo de novo, dentro da transação e sem a memória da revisão (o limite do convênio também, sob a trava).
    const { revisao: rev, naEntregaInterno, convenio, clube, pontos, troca, presente } = await revisarComConvenio(trx, paraRevisar, {
      contaId: opcoes.contaId,
      segredoDaConta: opcoes.segredoDaConta ?? null,
      pagamentoNoAmbiente: true,
      simulacao,
    });
    if (naEntrega) {
      // Pagar na entrega: pronto (nada impede) e dentro das regras contra pedido falso (H62), conferidas de novo aqui, sob as
      // travas; o banco confere tudo outra vez ao gravar.
      if (!rev.pronto) throw new ErroDeRegra("conflito", rev.impedimentos[0] ?? "O pedido não pode ser feito agora.");
      if (!rev.naEntrega?.pode && naEntregaInterno && rev.naEntrega?.motivo === NA_ENTREGA_INDISPONIVEL) throw new RecusaDoNaEntrega(naEntregaInterno);
      if (!rev.naEntrega?.pode) throw new ErroDeRegra("conflito", rev.naEntrega?.motivo ?? NA_ENTREGA_DESLIGADO);
    } else if (!rev.podePagar) throw new ErroDeRegra("conflito", rev.impedimentos[0] ?? rev.avisoPagamento ?? "O pedido não pode ser pago agora.");
    if (rev.totalCentavos !== totalVistoCentavos)
      throw new ErroDeRegra("conflito", `O total mudou para ${reais(rev.totalCentavos)}. Confira o pedido e toque em Pagar de novo.`);
    // A parte da empresa: o que o cliente paga online tem de ser o que ele viu.
    if ((rev.faturaEmpresaCentavos > 0 || aPagarVistoCentavos !== undefined) && aPagarVistoCentavos !== rev.aPagarCentavos)
      throw new ErroDeRegra(
        "conflito",
        rev.faturaEmpresaCentavos > 0
          ? `O que você paga mudou para ${reais(rev.aPagarCentavos)} (a empresa paga ${reais(rev.faturaEmpresaCentavos)} na fatura). Confira o pedido e toque em Pagar de novo.`
          : `O que você paga mudou para ${reais(rev.aPagarCentavos)}. Confira o pedido e toque em Pagar de novo.`,
      );
    // A troca por prêmios: os pontos que a pessoa viu são os da versão que vale agora ("preço do dia").
    if ((troca.pontos > 0 || pontosVistos !== undefined) && pontosVistos !== troca.pontos)
      throw new ErroDeRegra("conflito", `A troca agora pede ${textoDosPontos(troca.pontos)}. Confira o pedido e toque em Pagar de novo.`);
    // 4. Quem pediu (os únicos dados pessoais): a conta, ou o convidado.
    const contato = opcoes.contaId
      ? (
          await sql<{ nome: string; telefone: string }>`
            SELECT nome, telefone FROM loja_conta_dados(${opcoes.segredoDaConta ?? null}::text) WHERE conta_id = ${opcoes.contaId}`.execute(trx)
        ).rows[0]
      : d.cliente;
    // Com conta e sem o contato: a sessão acabou antes do "Pagar" (revisão do PR 470, BAIXO 2: a mesma resposta da alergia).
    if (!contato && opcoes.contaId) throw new ErroDeRegra("nao_autenticado", SESSAO_TERMINOU);
    if (!contato) throw new ErroDeRegra("conflito", "Informe seu nome e telefone (ou entre na sua conta).");
    // 4b. Pedidos esperando o pagamento por cliente (telefone, conta e IP; decisão 0057): ninguém segura o estoque com
    // muitos pedidos sem pagar. Travas em ordem (depois da chave e da faixa): dois "Pagar" do mesmo cliente não passam.
    // O resumo do IP com a chave própria da loja, fora do banco (decisão 0053, B4): nunca o resumo sem sal.
    const ipResumo = resumoDoIpParaOPedido(opcoes.ip);
    const doCliente = [`tel:${contato.telefone}`, ...(opcoes.contaId ? [`conta:${opcoes.contaId}`] : []), ...(ipResumo ? [`ip:${ipResumo}`] : [])].sort();
    for (const k of doCliente) await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_cliente:${k}`}))`.execute(trx);
    const abertos = (
      await sql<{ tel: number; conta: number; ip: number }>`
        SELECT count(*) FILTER (WHERE k.telefone = ${contato.telefone})::int AS tel,
          count(*) FILTER (WHERE ${opcoes.contaId}::int IS NOT NULL AND o.conta_id = ${opcoes.contaId}::int)::int AS conta,
          count(*) FILTER (WHERE ${ipResumo}::text IS NOT NULL AND o.ip_resumo = ${ipResumo}::text)::int AS ip
        FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
        WHERE lp.estado IN ('criando', 'aguardando')`.execute(trx)
    ).rows[0]!;
    if (Math.max(abertos.tel, abertos.conta, abertos.ip) >= config.abertosPorCliente)
      throw new ErroDeRegra("conflito", `Você já tem pedido esperando o pagamento. Pague o pedido (pelo link dele) ou espere ele vencer, em até ${validadeMin} minutos.`);
    // 5. O pedido (canal delivery), os itens pelo caminho do atendente, com o preço do "Pagar" gravado.
    const pedidoId = (
      await sql<{ id: number }>`
        INSERT INTO pedido (unidade_id, tipo, canal, nome, nome_na_tv, aberto_por)
        VALUES (${unidadeId}, 'retirada', 'delivery', ${contato.nome.slice(0, 40).trim()}, ${d.nomeNaTv === true && rev.receber === "retirada"}, ${ator.usuarioId})
        RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const p = await travarPedido(trx, ator, pedidoId);
    let rodadaId = 0;
    const itemIds: number[] = [];
    for (const [n, i] of d.itens.entries()) {
      const r = await inserirItem(trx, unidadeId, p, { pedidoId, produtoId: i.produtoId, quantidade: i.quantidade, escolha: i.escolha, observacao: i.observacao ?? undefined }, { usuarioId: ator.usuarioId });
      rodadaId = r.rodadaId;
      itemIds[n] = r.itemId;
      const visto = rev.itens[n]!;
      if (visto.unitarioCentavos === null) throw new ErroDeRegra("conflito", visto.problema ?? "Um item não está disponível.");
      // O preço que o cliente viu e vai pagar fica gravado no item (o envio não o troca; decisão 0057).
      const preco = await calcularPrecoDoItem(trx, i.produtoId, "delivery", (i.escolha ?? {}) as EscolhaDoItem);
      if (preco.unitarioCentavos !== visto.unitarioCentavos) throw new ErroDeRegra("conflito", PRECO_MUDOU_AGORA);
      precosDoCodigo.push({ produtoId: i.produtoId, escolha: (i.escolha ?? {}) as EscolhaDoItem, unitarioCentavos: preco.unitarioCentavos });
      await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos * i.quantidade},
        preco = ${JSON.stringify(preco)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
    }
    // 5b. Os prêmios do Clube (parte 4 da 0072): cada um, 1 item comum do produto (na mesma rodada: a mesma reserva e a
    // mesma baixa da ficha técnica na liberação, RC-01), no preço do cardápio, com a linha da troca (versão e pontos).
    await gravarItensDePremio(trx, pedidoId, troca.linhas, async (produtoId) => {
      const r = await inserirItem(trx, unidadeId, p, { pedidoId, produtoId, quantidade: 1, escolha: {} }, { usuarioId: ator.usuarioId });
      rodadaId = r.rodadaId;
      return { itemId: r.itemId };
    });
    // 6. A reserva da rodada inteira (adicionais e ingredientes divididos entre produtos somados; margem do delivery).
    const reserva = await reservarRodadaNaTrx(trx, ator, p, rodadaId, validadeMin + FOLGA_DA_RESERVA_MINUTOS, {
      porcentoDoLivre: config.porcentoDoLivre,
      porcentoGeralDoLivre: config.porcentoGeralDoLivre,
      esperaMaximaMs,
    });
    if ("faltam" in reserva) throw new ErroDeRegra("conflito", SEM_ESTOQUE_PARA_O_CARRINHO);
    // ORDEM DAS TRAVAS (a única de todos os caminhos; revisão do PR 752, B1): a cobrança, o pedido, o estoque (a reserva,
    // acima), a fatura do convênio e, por último, a conta do Clube. O pedido online gravado abaixo trava a conta quando tem
    // troca de pontos (o gatilho que tira os pontos), e a quitação do resto zero também (as boas-vindas): a fatura da empresa
    // é travada ANTES, aqui (a mesma trava do caixa e do fechamento do mês; o mês de agora nunca está fechado).
    if (rev.faturaEmpresaCentavos > 0) await travarMesDoConvenio(trx, convenio!.convenioId);
    // O pedido da conta só em nome do cliente da sessão desta transação (Segurança S8g, migração 0237): os pontos, a troca e o
    // presente do Clube são da conta da linha.
    if (opcoes.contaId) await sql`SELECT set_config('erp.loja_sessao', ${opcoes.segredoDaConta ?? ""}, true)`.execute(trx);
    // 7. O pedido online, o contato e a cobrança em "criando". Os pontos do Clube são os da revisão também no pagar na entrega
    // (entram no Pago do caixa; migração 0190, H71 da decisão 0073).
    const lojaPedidoId = (
      await sql<{ id: number }>`
        INSERT INTO loja_pedido (pedido_id, chave, ip_resumo, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos,
          desconto_centavos, desconto_tipo, total_centavos, convenio_id, convenio_pessoa_id, fatura_centavos, clube_versao_id,
          clube_pontos, clube_pontos_versao_id, resgate_pontos, resgate_centavos, clube_presente_id, corpo_resumo)
        VALUES (${pedidoId}, ${chaveNoBanco}, ${ipResumo}, ${opcoes.contaId}, ${rev.receber}, ${rev.receber === "entrega" ? rev.bairro!.id : null},
          ${rev.subtotalCentavos}, ${rev.taxaEntregaCentavos}, ${rev.descontoCentavos}, ${rev.desconto?.tipo ?? null}, ${rev.totalCentavos},
          ${convenio?.convenioId ?? null}, ${convenio?.pessoaId ?? null}, ${rev.faturaEmpresaCentavos},
          ${rev.desconto?.tipo === "clube" ? (clube?.versaoId ?? null) : null},
          ${pontos?.pontos ?? 0}, ${pontos?.versaoId ?? null}, ${troca.pontos}, ${troca.centavos},
          ${rev.desconto?.tipo === "presente" ? (presente?.presenteId ?? null) : null}, ${corpoResumo})
        RETURNING id`.execute(trx)
        // A sessão terminou no meio do "Pagar" (outra aba saiu): a mesma resposta da sessão terminada (S8g, 0237).
        .catch((e: unknown) => {
          if (sessaoTerminouNoMeio(e)) throw new ErroDeRegra("nao_autenticado", SESSAO_TERMINOU);
          throw e;
        })
    ).rows[0]!.id;
    await sql`INSERT INTO loja_pedido_link (resumo, loja_pedido_id) VALUES (${resumoDoSegredo(acompanhar)}, ${lojaPedidoId})`.execute(trx);
    // 7a. Para quem é cada item (Clube, parte 5 da 0072, H32 e H34): só quando a conta é membro ativo com alergia registrada.
    // Sem a escolha, o titular (na dúvida, a cozinha é avisada). Gravada com a hora do banco, antes de a rodada ir para a
    // cozinha; depois não muda. Nada da outra pessoa: só "outra". Depois do loja_pedido: o banco só aceita da loja a escolha
    // dos itens de um pedido da loja online (revisão do PR 419, 3ª rodada).
    // Toda conta passa pela conferência (com ou sem Clube): a sessão tem de valer até aqui.
    if (opcoes.contaId && (await contaComAlergia(trx, opcoes.segredoDaConta ?? null)))
      for (const [n, i] of d.itens.entries())
        await sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (${itemIds[n]!}, ${i.para ?? "titular"})`.execute(trx);
    await sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone, endereco)
      VALUES (${lojaPedidoId}, ${contato.nome}, ${contato.telefone}, ${rev.endereco ? JSON.stringify(rev.endereco) : null}::jsonb)`.execute(trx);
    // 7b. O convênio (decisão 0059): o mesmo desconto de convênio do caixa (a versão, a pessoa, os itens dela e o valor que
    // conta no limite), e a parte da empresa como Pago na fatura do mês, sem caixa, já no "Pagar". Se o pedido não for
    // feito (venceu, falhou, ficou para devolver ou a gerência cancelou), a fatura é desfeita por estorno.
    if (convenio) {
      const r = convenio.regras.desconto;
      await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, valor_centavos, itens, motivo, autorizado_por, chave, por,
          convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
        VALUES (${pedidoId}, 'convenio', ${r.tipo === "porcento" ? r.porcento : null}, ${r.tipo === "valor" ? r.valorCentavos : null},
          ${JSON.stringify(convenio.unidades.map((u) => ({ itemId: itemIds[u.indice]!, quantidade: u.quantidade })))}::jsonb, 'Convênio de empresa (loja online)',
          ${ator.usuarioId}, ${`loja-convenio-${lojaPedidoId}`}, ${ator.usuarioId}, ${convenio.versaoId}, ${convenio.pessoaId}, ${convenio.noConvenioCentavos}, ${convenio.dia}::date)`.execute(trx);
    }
    if (rev.faturaEmpresaCentavos > 0) {
      // A trava da fatura do convênio já foi tomada antes do pedido online (a ordem das travas, acima): o lançamento e o
      // fechamento do mês nunca se cruzam.
      await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id)
        VALUES (${pedidoId}, NULL, 'fatura_empresa', ${rev.faturaEmpresaCentavos}, ${`loja-fatura-${lojaPedidoId}`}, NULL, ${lojaPedidoId},
          ${convenio!.convenioId}, ${convenio!.pessoaId})`.execute(trx);
    }
    // 7b2. Pagar na entrega (E29 parte 5, decisão 0073): o pedido vai para a cozinha AGORA, sem nada cobrado: a reserva vira
    // consumo (uma baixa, RC-01), os tickets e a outbox, como no convênio pago pela empresa (o desconto de convênio, se houver, já foi gravado acima). NÃO marca Pago (só o caixa marca,
    // depois da entrega). O banco confere a chave ligada (a versão que vale), a conta, o valor, o máximo, o histórico e o
    // pedido em aberto, e só deixa a rodada ir para a cozinha sem cobrança e sem Pago.
    if (naEntrega) {
      if (rev.totalCentavos > config.naEntregaMaximoCentavos || rev.faturaEmpresaCentavos > 0 || troca.pontos > 0 || configId === null)
        throw new ErroDeRegra("conflito", NA_ENTREGA_DESLIGADO);
      const troco = naEntrega.trocoParaCentavos ?? null;
      if (troco !== null && troco <= rev.totalCentavos) throw new ErroDeRegra("dados_invalidos", `O troco é para um valor maior que o total (${reais(rev.totalCentavos)}). Sem troco, deixe em branco.`);
      if (troco !== null && troco - rev.totalCentavos > TROCO_MAXIMO_CENTAVOS)
        throw new ErroDeRegra("dados_invalidos", `O motoboy leva no máximo ${reais(TROCO_MAXIMO_CENTAVOS)} de troco. Escolha uma nota menor ou pague com Pix ou cartão.`);
      // O resumo do telefone (decisão do responsável, opção B, 26/12/2026; migração 0143): a suspensão pelo telefone compara o
      // resumo, e continua valendo depois que a conta for apagada. Sem a chave das entregas, não há pagar na entrega.
      const resumo = resumoDoTelefoneNaEntrega(contato.telefone);
      if (!resumo) throw new RecusaDoNaEntrega("sem_chave_das_entregas");
      await sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${lojaPedidoId}, ${resumo})`.execute(trx);
      await sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, troco_para_centavos, config_id)
        VALUES (${lojaPedidoId}, ${naEntrega.forma}, ${rev.totalCentavos}, ${troco}, ${configId}::bigint)`.execute(trx);
      await enviarRodadaNaTrx(trx, ator, { pedidoId, rodadaId }, null);
      const conta = await calcularConta(trx, pedidoId);
      if (conta.totalCentavos !== rev.totalCentavos || conta.pagoCentavos !== 0)
        throw new ErroDeRegra("conflito", "O pedido mudou agora. Confira o pedido e toque em Pedir de novo.");
      await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('loja_online.na_entrega', 'loja_pedido', ${String(lojaPedidoId)},
        ${JSON.stringify({ pedidoId, forma: naEntrega.forma, valorCentavos: rev.totalCentavos })}::jsonb)`.execute(trx);
      return { semCobranca: true as const };
    }
    // 7c. Nada a pagar online (a empresa paga tudo, decisão 0059): o pedido é confirmado AQUI, sem provedor, porque não
    // entra dinheiro online. Na mesma transação já conferimos a conta logada, o vínculo aprovado, a regra e o limite do
    // convênio (sob a trava da pessoa) e a reserva: a reserva vira consumo (uma baixa), os tickets e a outbox; o Pago é a
    // fatura da empresa e a conta fica quitada. O banco só deixa a rodada ir para a cozinha com a fatura do valor inteiro.
    if (rev.aPagarCentavos === 0) {
      await enviarRodadaNaTrx(trx, ator, { pedidoId, rodadaId }, null);
      const conta = await calcularConta(trx, pedidoId);
      if (conta.totalCentavos !== rev.totalCentavos || conta.pagoCentavos !== rev.totalCentavos)
        throw new ErroDeRegra("conflito", "O pedido mudou agora. Confira o pedido e toque em Pagar de novo.");
      // A conta paga pela função estreita do banco (migração 0175): a loja não insere a conta paga direto; o banco confere o
      // pedido online pago inteiro na fatura da empresa, já enviado, e grava com o total do pedido e o sistema da loja.
      await sql`SELECT loja_conta_quitada_na_fatura(${pedidoId})`.execute(trx);
      await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('loja_online.na_fatura', 'loja_pedido', ${String(lojaPedidoId)},
        ${JSON.stringify({ pedidoId, faturaCentavos: rev.faturaEmpresaCentavos })}::jsonb)`.execute(trx);
      return { semCobranca: true as const };
    }
    // Cartão: a referência e a validade são NOSSAS e ficam gravadas agora (a consulta acha a cobrança mesmo se a resposta se
    // perder, e o aviso que chegar antes da resposta do "cobrar" já tem a validade para conferir; revisão da parte 2).
    if (!provedor) throw new Error("Cobrança online sem provedor (o pagar na entrega termina antes).");
    const referencia = forma === "cartao" ? `CARTAO${sorteioDoSimulador(24)}` : null;
    const pagamentoId = (
      await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, txid, expira_em)
        VALUES (${lojaPedidoId}, ${forma}, ${provedor.nome}, ${rev.aPagarCentavos}, ${referencia},
          ${forma === "cartao" ? sql`clock_timestamp() + make_interval(mins => ${validadeMin})` : null}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    return { pagamentoId, pedidoId, valorCentavos: rev.aPagarCentavos, referencia };
  });
  // A conferência da ficha recusou (a ficha mudou no meio, S5-H1): mais UMA tentativa, numa transação nova (a primeira voltou
  // inteira: nada gravado nem cobrado). Qualquer outro erro segue como sempre.
  const criado = await umaTentativa().catch((e: unknown) => (fichaNaoConferiu(e) ? umaTentativa() : Promise.reject(e))).catch(async (e: unknown) => {
    // Recusada duas vezes pela conferência da ficha: a gerência é avisada e o cliente confere e tenta de novo.
    const ficha = fichaNaoConferiu(e);
    if (ficha) {
      await avisarFichaDivergente(db, unidadeId, produtosDoCarrinho, ficha);
      throw new ErroDeRegra("conflito", CARDAPIO_MUDOU_AGORA);
    }
    // A trava do estoque passou da espera máxima (55P03, plano G3, PR 5): a transação inteira voltou (nenhum pedido,
    // reserva, cobrança nem ponto). Só aqui, fora da transação, vira "Toque em Pagar de novo".
    if (esperaDoEstoqueEstourou(e)) throw traduzirEsperaDoEstoque(e, "pagar");
    // O pagar na entrega recusado com a resposta genérica (revisão do PR 569, L1): o motivo exato fica na auditoria interna
    // (fora da transação, que já voltou); a pessoa recebe só a mensagem genérica. Nunca o telefone nem o resumo.
    const interno = e instanceof RecusaDoNaEntrega ? e.interno : naEntregaRecusadoPeloTelefone(e);
    if (interno) {
      try {
        await auditar(db, {
          usuarioId: ator.usuarioId,
          acao: "loja_online.na_entrega_recusado",
          resultado: "recusado",
          alvoTipo: "cliente_conta",
          alvoId: opcoes.contaId ?? undefined,
          detalhes: { motivo: interno },
        });
      } catch {
        console.error(JSON.stringify({ nivel: "erro", mensagem: "pagar na entrega: a auditoria da recusa não foi gravada" }));
      }
      throw new ErroDeRegra("conflito", NA_ENTREGA_INDISPONIVEL);
    }
    // O banco recusou o desconto de funcionário (o percentual ou a chave mudou depois da revisão): o total mudou.
    if (descontoDeFuncionarioRecusado(e)) throw new ErroDeRegra("conflito", TOTAL_MUDOU_AGORA);
    // O banco recusou a troca por prêmio (outro pedido gastou os pontos, um lote venceu, ou o prêmio mudou no meio): nada
    // foi gravado, cobrado nem tirado do saldo.
    if (trocaRecusada(e)) throw new ErroDeRegra("conflito", TROCA_MUDOU_AGORA);
    // O banco recusou a troca num pedido de entrega (0098; o servidor já recusa antes, na revisão): troca só na loja.
    if (premioNaEntregaRecusado(e)) throw new ErroDeRegra("conflito", PREMIOS_SO_NA_LOJA);
    // O banco recusou o pagar na entrega (a chave desligou agora, outro pedido em aberto ao mesmo tempo, o máximo mudou):
    // nada foi gravado.
    const naEntregaRecusado = naEntregaRecusadoPeloBanco(e);
    if (naEntregaRecusado) throw new ErroDeRegra("conflito", naEntregaRecusado);
    // O banco recusou o presente de desconto do Clube (usado agora em outro pedido, venceu ou foi encerrado no meio; parte
    // 6a da 0072): nada foi gravado nem cobrado.
    if (presenteRecusado(e)) throw new ErroDeRegra("conflito", PRESENTE_MUDOU_AGORA);
    if (presenteNaEntregaRecusado(e)) throw new ErroDeRegra("conflito", PRESENTE_SO_NA_LOJA);
    // O banco confere o preço do cardápio na fatura da empresa e no resto zero (decisão 0060). O preço já foi conferido
    // acima nesta transação; o normal é o cardápio ter mudado entre as duas leituras: nada foi gravado nem cobrado.
    if (!precoForaDoCardapio(e)) throw e;
    if (await cardapioMudou(db, precosDoCodigo)) throw new ErroDeRegra("conflito", PRECO_MUDOU_AGORA);
    // O cardápio é o mesmo e o banco recusou o preço que o código calculou: o código e o banco divergem (revisão da 0060).
    await avisarPrecoDivergente(db, unidadeId, precosDoCodigo);
    throw new ErroDeRegra("conflito", PRECO_NAO_CONFERIU);
  });

  // 8. Fora da transação: o provedor gera a cobrança. Falhou: nada foi cobrado, a reserva é solta e o pedido cancelado.
  if (criado && "semCobranca" in criado) {
    // Nada foi cobrado online (a empresa paga tudo na fatura, ou o cliente paga na entrega): o pedido já está na cozinha.
  } else if (criado && forma === "cartao")
    await cobrarNoCartao(db, cartao!, { ...criado, referencia: criado.referencia! }, d.cartaoToken!, validadeMin, opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS, acompanhar, opcoes.conferencia);
  else if (criado && pix) {
    try {
      const c = await comLimite(
        pix.criarCobranca({ valorCentavos: criado.valorCentavos, validadeSegundos: validadeMin * 60, descricao: `Pedido online ${criado.pedidoId}` }),
        opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS,
      );
      conferirCobrancaCriada(c);
      await db.transaction().execute(async (trx) => {
        await comOLinkDoCliente(trx, acompanhar);
        await sql`UPDATE loja_pagamento SET estado = 'aguardando', txid = ${c.txid}, copia_e_cola = ${c.copiaECola}, expira_em = ${c.expiraEm}
          WHERE id = ${criado.pagamentoId} AND estado = 'criando'`.execute(trx);
      });
    } catch {
      await encerrarSemPagamento(db, criado.pagamentoId, "falhou", undefined, undefined, undefined, acompanhar);
      throw new ErroDeRegra("conflito", PIX_NAO_GERADO);
    }
  }
  // Pedido NOVO (gravado agora, por este "Pagar"): a resposta sai sempre, mesmo que o link tenha deixado de valer neste
  // instante (ex.: a conta apagada ao mesmo tempo). Nunca o "carrinho encerrado" aqui: a loja trocaria a chave com a
  // cobrança já criada e o cliente poderia pagar duas vezes (2ª rodada da revisão do PR 344, item 5).
  const novo = criado !== null;
  // O endereço completo de um pedido da conta só vai para a conta dona (quem pagou logado nela).
  const pedido = await verPedidoOnline(db, acompanhar, { simulacao, recemGravado: novo, contaId: opcoes.contaId });
  if (!pedido && novo) throw new Error("Pedido online sumiu depois de gravado.");
  // Chave repetida: o link venceu entre a conferência (na trava) e esta leitura. A mesma resposta do carrinho encerrado.
  if (!pedido) throw new ErroDeRegra("conflito", CARRINHO_JA_VIROU_PEDIDO, { motivo: MOTIVO_CARRINHO_ENCERRADO });
  // `logado`: este "Pagar" veio com a conta logada; se o pedido é de uma conta, diz `pedido.logado`.
  return { acompanhar, pedido, logado: opcoes.contaId !== null };
}

/**
 * Quem faz o papel do worker quando a loja pede a conferência (o cartão logo depois de cobrar, o "Simular pagamento"): nos
 * testes e no treino, a conferência direta (conferirPagamentoPedido) pela conexão do WORKER; na loja de verdade, ninguém
 * (a loja espera o worker responder, esperarAConferencia). A loja nunca confere sozinha (Portão 3, M2).
 */
export type ConferenciaPedida = (pagamentoId: number, esperaDoProvedorMs: number) => Promise<unknown>;
/** Folga além da espera do provedor para o worker pegar a conferência pedida (ele olha a cada segundo). */
export const FOLGA_DA_CONFERENCIA_MS = 3_000;
/** A conferência pedida pela loja vale por este tempo; depois, fica para a conferência normal do worker (a cada 30 s). */
export const CONFERENCIA_PEDIDA_VALE_MINUTOS = 10;

/**
 * O link do cliente nesta transação (migração 0215, Segurança S7a): a loja só muda a cobrança (o estado, o motivo, o fim, o txid,
 * o copia e cola e a validade) do pedido cujo segredo do link ela tem. O banco confere o resumo contra os links daquele pedido; o
 * valor vale só até o fim da transação. O worker e o totem gravam em outro papel e não precisam dele.
 */
export async function comOLinkDoCliente(trx: Banco, link: string | undefined): Promise<void> {
  if (link) await sql`SELECT set_config('erp.loja_link', ${link}, true)`.execute(trx);
}

/**
 * A loja pede ao worker que consulte o provedor AGORA (Portão 3, M2): a loja só marca o pedido; quem consulta e confirma é
 * o worker. Só da cobrança ainda aberta.
 */
export async function pedirConferencia(db: Banco, pagamentoId: number): Promise<void> {
  await sql`UPDATE loja_pagamento SET conferir_pedido_em = clock_timestamp() WHERE id = ${pagamentoId} AND estado IN ('criando', 'aguardando')`.execute(db);
}

/**
 * Espera o worker responder a conferência pedida (ele limpa o pedido ao responder) ou a cobrança sair de "criando" e
 * "aguardando" (o aviso assinado pode chegar antes), até `ms`. Só lê.
 */
export async function esperarAConferencia(db: Banco, pagamentoId: number, ms: number, passoMs = 150): Promise<void> {
  const fim = Date.now() + ms;
  for (;;) {
    const r = (await sql<{ estado: string; pedida: boolean }>`
      SELECT estado, conferir_pedido_em IS NOT NULL AS pedida FROM loja_pagamento WHERE id = ${pagamentoId}`.execute(db)).rows[0];
    if (!r || !r.pedida || (r.estado !== "criando" && r.estado !== "aguardando") || Date.now() >= fim) return;
    await new Promise((ok) => setTimeout(ok, passoMs));
  }
}

/**
 * Cartão, fora da transação do "Pagar": cobra o token com a nossa referência e PEDE ao worker a consulta ao provedor
 * (servidor a servidor): só a consulta do worker (ou o aviso assinado, na gestão) confirma; a loja não confirma nada
 * (Portão 3, M2). Recusado pela operadora na hora: nada cobrado, a reserva é solta. Sem resposta ao cobrar e o worker não
 * achou a cobrança no provedor (referência ainda desconhecida, consulta sem resposta, ou o worker não respondeu a tempo): o
 * pagamento fica INCERTO (revisão da parte 2): o pedido não é feito e o cliente lê "Não conseguimos confirmar o pagamento.
 * Se for cobrado, o valor volta automaticamente"; o worker continua consultando e, cobrado, devolve. Nunca "nada foi
 * cobrado" sem o provedor dizer.
 */
async function cobrarNoCartao(
  db: Banco,
  cartao: ProvedorCartao,
  criado: { pagamentoId: number; pedidoId: number; valorCentavos: number; referencia: string },
  token: string,
  validadeMin: number,
  espera: number,
  /** O segredo do link deste "Pagar" (migração 0215): só com ele a loja muda a cobrança. */
  link: string,
  conferencia?: ConferenciaPedida,
): Promise<void> {
  let resposta: "processando" | "recusada" | "sem_resposta";
  try {
    const c = await comLimite(
      cartao.cobrarCartao({ referencia: criado.referencia, token, valorCentavos: criado.valorCentavos, validadeSegundos: validadeMin * 60, descricao: `Pedido online ${criado.pedidoId}` }),
      espera,
    );
    resposta = c.situacao === "recusada" ? "recusada" : "processando";
  } catch (e) {
    // Só o código do erro no log (nunca a mensagem crua do provedor, que poderia trazer token ou dado do cartão).
    console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao cobrar o cartão", provedor: cartao.nome, erro: codigoDoErro(e) }));
    resposta = "sem_resposta";
  }
  if (resposta === "recusada") {
    await encerrarSemPagamento(db, criado.pagamentoId, "falhou", "cartao_recusado", undefined, undefined, link);
    return;
  }
  // A operadora recebeu: espera a confirmação (o aviso pode até já ter chegado e liberado o pedido).
  if (resposta === "processando")
    await db.transaction().execute(async (trx) => {
      await comOLinkDoCliente(trx, link);
      await sql`UPDATE loja_pagamento SET estado = 'aguardando' WHERE id = ${criado.pagamentoId} AND estado = 'criando'`.execute(trx);
    });
  // A consulta ao provedor é do worker: a loja pede e espera a resposta (o provedor tem `espera` para responder a ele).
  await pedirConferencia(db, criado.pagamentoId);
  if (conferencia) await conferencia(criado.pagamentoId, espera);
  else await esperarAConferencia(db, criado.pagamentoId, espera + FOLGA_DA_CONFERENCIA_MS);
  // Sem resposta ao cobrar e o provedor (pelo worker) não confirmou, não recusou e nem disse que conhece a cobrança (ela
  // continua em "criando"): incerto. Só quando o encerramento de fato mudou o estado: o aviso assinado pode ter chegado no
  // meio e pago o pedido (então a tela mostra o pedido como está). A tela fica no carrinho com a frase certa (o mesmo
  // carrinho leva ao mesmo pedido).
  if (resposta === "sem_resposta") {
    const estado = (await sql<{ estado: string }>`SELECT estado FROM loja_pagamento WHERE id = ${criado.pagamentoId}`.execute(db)).rows[0]?.estado;
    if (estado === "criando" && (await encerrarSemPagamento(db, criado.pagamentoId, "incerto", "sem_confirmacao", undefined, undefined, link)))
      throw new ErroDeRegra("conflito", CARTAO_NAO_CONFIRMADO);
  }
}

/**
 * Consulta UMA cobrança online no provedor dela e trata o que achou (o "Pagar" do cartão e a conferência do worker):
 * paga: o mesmo caminho do aviso (libera para a cozinha, ou fica a devolver se já estava vencida ou incerta); recusada:
 * nada cobrado (o provedor disse), encerra. "Gerando" (a resposta do cartão se perdeu) que o provedor conhece passa a
 * "aguardando" antes (a validade é a nossa, gravada no "Pagar").
 */
/**
 * O que a consulta achou. `invalida`: o provedor disse "paga" com dados que o sistema não aceita (revisão do PR 719, L3): não
 * confirma nada e não encerra nada (pode estar pago), e conta como erro do provedor. `sem_resposta`: o provedor não respondeu.
 * `desconhecida` sem txid é a cobrança que ainda nem foi gerada (não houve pergunta).
 */
type ResultadoDaConsulta = "paga" | "invalida" | "recusada" | "ativa" | "expirada" | "desconhecida" | "sem_resposta";

async function conferirUmPagamentoOnline(db: Banco, pagamentoId: number, provedor: ProvedorDePagamento, espera: number): Promise<ResultadoDaConsulta> {
  const lp = (await sql<{ txid: string | null; estado: string; forma: string }>`SELECT txid, estado, forma FROM loja_pagamento WHERE id = ${pagamentoId}`.execute(db)).rows[0];
  // Consultado (ou tentado): vai para o fim da fila, com ou sem resposta (revisão das filas, PR 461). Antes só a resposta
  // marcava a hora; o pagamento cujo provedor não respondia ficava com a hora velha, era o primeiro de toda volta e, com
  // `porVolta` deles assim, os outros nunca eram conferidos (o Pix pago com o aviso perdido não ia para a cozinha).
  // Sem esperar trava (decisão 0066, H270 a H274): com a cobrança presa numa confirmação em andamento (que a trava inteira), a
  // marca fica para a próxima volta e a consulta segue; se o provedor disser "paga", o fato fica gravado logo abaixo, e a equipe
  // é avisada se a confirmação continuar presa. A hora da PERGUNTA é guardada antes da consulta, com ou sem a marca.
  const pergunta = (
    await sql<{ em: string }>`WITH agora AS (SELECT clock_timestamp() AS em),
      marca AS (UPDATE loja_pagamento SET conferida_em = (SELECT em FROM agora)
        WHERE id = ${pagamentoId} AND id IN (SELECT x.id FROM loja_pagamento x WHERE x.id = ${pagamentoId} FOR NO KEY UPDATE SKIP LOCKED) RETURNING id)
      SELECT (SELECT em FROM agora)::text AS em`.execute(db)
  ).rows[0]!;
  if (!lp?.txid) return "desconhecida";
  let s;
  try {
    s = await comLimite(provedor.consultarCobranca(lp.txid), espera);
  } catch {
    return "sem_resposta";
  }
  // O provedor respondeu sem pagamento: vale a hora da PERGUNTA (depois da validade, a resposta quer dizer "não foi pago").
  if (s?.situacao !== "paga")
    await sql`UPDATE loja_pagamento SET respondida_em = greatest(respondida_em, ${pergunta.em}::timestamptz) WHERE id = ${pagamentoId}`.execute(db);
  if (!s) return "desconhecida";
  // O Pix do totem que o provedor diz pago: o fato fica gravado ANTES de tentar confirmar, numa instrução curta e sem travar a
  // cobrança (decisão 0066, H270 a H274). Se a confirmação abaixo ficar presa numa trava ou der erro, a vigia avisa a equipe.
  if (s.situacao === "paga") await marcarPagoVistoNoTotem(db, provedor.nome, lp.txid, "conferencia", (s as { pagamento?: { pagoEm?: unknown } }).pagamento?.pagoEm);
  if (s.situacao === "recusada") {
    if (lp.estado === "incerto") await encerrarIncerto(db, pagamentoId, false);
    else await encerrarSemPagamento(db, pagamentoId, "falhou", "cartao_recusado");
    return "recusada";
  }
  if (lp.estado === "criando" && lp.forma === "cartao" && (s.situacao === "paga" || s.situacao === "ativa"))
    await sql`UPDATE loja_pagamento SET estado = 'aguardando' WHERE id = ${pagamentoId} AND estado = 'criando'`.execute(db);
  if (s.situacao === "paga") {
    // "Paga" com dados que o sistema não aceita: nada é confirmado nem encerrado (pode estar pago; o fato do totem já ficou
    // gravado acima), e quem chama conta o erro do provedor. Antes era um erro lançado, que não se distinguia de um erro nosso.
    const pg = (s as { pagamento?: PagamentoDoProvedor }).pagamento;
    if (!pg || typeof pg !== "object" || !pagamentoValido(pg)) return "invalida";
    await tratarPagamentoPix(db, provedor.nome, pg, "conferencia");
    return "paga";
  }
  return s.situacao === "ativa" ? "ativa" : "expirada";
}

/**
 * Cartão incerto encerrado: o provedor disse que não cobrou (`porPrazo` falso), ou o prazo de conferência acabou sem
 * resposta (`porPrazo` verdadeiro: alerta para a gerência conferir no painel do provedor). Só se ainda estiver incerto.
 */
async function encerrarIncerto(db: Banco, pagamentoId: number, porPrazo: boolean): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const lp = (
      await sql<{ pedido_id: number; unidade_id: number; valor: number; provedor: string }>`
        SELECT o.pedido_id, p.unidade_id, lp.valor_centavos AS valor, lp.provedor FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
        JOIN pedido p ON p.id = o.pedido_id WHERE lp.id = ${pagamentoId} AND lp.estado = 'incerto' FOR UPDATE OF lp`.execute(trx)
    ).rows[0];
    if (!lp) return false;
    // A operadora recusou: fica gravado como recusa (o cliente lê "cartão recusado, nada foi cobrado"); o prazo acabou sem
    // resposta: continua "sem confirmação".
    await sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = ${porPrazo ? "sem_confirmacao" : "cartao_recusado"} WHERE id = ${pagamentoId}`.execute(trx);
    if (porPrazo)
      await criarAlerta(trx, {
        unidadeId: lp.unidade_id,
        paraCargos: PARA_A_GERENCIA,
        tipo: "loja_online.cartao_sem_confirmacao",
        texto: `O cartão de ${reais(lp.valor)} do pedido online ${lp.pedido_id} ficou sem confirmação da operadora por ${PRAZO_DA_DUVIDA_MINUTOS} minutos. O pedido não foi feito. Confira no painel do provedor: se foi cobrado, devolva por lá.`,
        dados: { lojaPagamentoId: pagamentoId, pedidoId: lp.pedido_id, valorCentavos: lp.valor },
      });
    return true;
  });
}

/**
 * A janela do Pix encerrado acabou sem o provedor dizer, depois da validade, que ele não foi pago (faxina, defeito 8): a gerência
 * é avisada para conferir no banco. Uma vez por cobrança, mesmo com dois workers (a linha é marcada na mesma transação do
 * alerta). Se já foi achado pago, ou se o provedor respondeu, não faz nada.
 */
async function avisarPixNaoConferido(db: Banco, pagamentoId: number): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const lp = (
      await sql<{ pedido_id: number; unidade_id: number; valor: number; ponto: PontoDeVenda }>`
        UPDATE loja_pagamento lp SET sem_resposta_em = clock_timestamp() FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id
        WHERE lp.id = ${pagamentoId} AND o.id = lp.loja_pedido_id AND lp.estado IN ('expirado', 'falhou') AND lp.sem_resposta_em IS NULL
          AND (lp.respondida_em IS NULL OR lp.respondida_em < lp.expira_em)
        RETURNING o.pedido_id, p.unidade_id, lp.valor_centavos AS valor, o.ponto_de_venda AS ponto`.execute(trx)
    ).rows[0];
    if (!lp) return;
    await criarAlerta(trx, {
      unidadeId: lp.unidade_id,
      paraCargos: PARA_A_GERENCIA,
      tipo: "loja_online.pix_sem_confirmacao",
      texto: `Pix não conferido: confira no banco. O banco não respondeu se o Pix de ${reais(lp.valor)} do pedido ${lp.ponto === "totem" ? "do totem" : "online"} ${lp.pedido_id} foi pago, e o pedido não foi feito. Se foi pago, devolva pelo banco; antes, veja em Devoluções online se o sistema já devolveu.`,
      dados: { lojaPagamentoId: pagamentoId, pedidoId: lp.pedido_id, valorCentavos: lp.valor },
    });
  });
}

/**
 * Quantas respostas inválidas SEGUIDAS do provedor a conferência do worker aceita num mesmo pagamento em aberto antes de
 * desistir (revisão das filas, PR 461, pendência 3; revisão do PR 719, L3 e B2). Com a volta a cada 30 s, uns 5 minutos. Conta só
 * o "paga" com dados que o sistema não aceita. Uma resposta válida (mesmo "ainda não pago") zera a conta. Sem resposta não soma
 * nem zera (segue o caminho de sempre). Erro nosso (banco, código) não conta: vai só ao registro.
 */
export const ERROS_ATE_DESISTIR = 10;

/**
 * Conta um erro do provedor no pagamento e, no limite, desiste dele (`desistirDaConferencia`). Uma soma atômica no banco: dois
 * workers ao mesmo tempo não perdem a conta e só um desiste.
 */
async function contarErroDoProvedor(db: Banco, pagamentoId: number, limite: number, contagemMinimaSegundos: number): Promise<"contou" | "desistiu" | "incerto"> {
  // Uma contagem por consulta de verdade (revisão do PR 719, N4): a mesma cobrança contada há menos de `contagemMinimaSegundos`
  // (outro worker, na mesma volta) não soma de novo; aí nada volta e nada mais se decide.
  const t = (
    await sql<{ seguidos: number; desistiu: boolean }>`
      INSERT INTO loja_pagamento_erro (loja_pagamento_id) VALUES (${pagamentoId})
      ON CONFLICT (loja_pagamento_id) DO UPDATE SET seguidos = loja_pagamento_erro.seguidos + 1, total = loja_pagamento_erro.total + 1,
        ultima_em = greatest(loja_pagamento_erro.ultima_em, clock_timestamp())
        WHERE loja_pagamento_erro.ultima_em <= clock_timestamp() - make_interval(secs => ${contagemMinimaSegundos})
      RETURNING seguidos, desistiu_em IS NOT NULL AS desistiu`.execute(db)
  ).rows[0];
  if (!t || t.seguidos < limite || t.desistiu) return "contou";
  return desistirDaConferencia(db, pagamentoId);
}

/** O provedor respondeu direito (mesmo "ainda não pago"): os erros seguidos voltam a zero (o total fica, como histórico). */
const zerarErrosDoProvedor = (db: Banco, pagamentoId: number) =>
  sql`UPDATE loja_pagamento_erro SET seguidos = 0 WHERE loja_pagamento_id = ${pagamentoId} AND seguidos > 0 AND desistiu_em IS NULL`.execute(db);

/**
 * A conferência desistiu do pagamento (o erro do provedor se repetiu até o limite). Numa transação, uma vez só (a marca da
 * desistência é gravada junto, com a cobrança travada); se, no meio, ele foi confirmado, venceu ou foi encerrado, não faz nada.
 * Só da LOJA ONLINE (revisão do PR 719, B1): o Pix do totem fica em "aguardando" de propósito (decisão 0066, H270: o totem
 * espera na tela do Pix para não cobrar duas vezes, e o aviso ao salão diz "não cobre de novo"); ele nem chega aqui.
 * - Pix: encerrado SEM pagamento confirmado ("falhou", motivo "sem_confirmacao": o cliente lê "Não conseguimos confirmar o
 *   pagamento e o pedido não foi feito"), a reserva solta, o pedido cancelado (nada vai para a cozinha nem baixa estoque) e um
 *   alerta para a gerência conferir no banco. A janela das encerradas continua (30 minutos depois da validade): se o banco disser
 *   "paga" com dados certos, ou o aviso assinado chegar, o dinheiro vai para a devolução sozinho. A marca do alerta do Pix
 *   (`sem_resposta_em`) é gravada junto: o "Pix não conferido" não sai de novo, e a anonimização (0177) segura o contato.
 * - Cartão (revisão do PR 719, L1): vai para "incerto", o caminho de sempre do cartão sem confirmação: o pedido não é feito, a
 *   reserva é solta e ele continua consultado até o prazo da dúvida (PRAZO_DA_DUVIDA_MINUTOS); cobrado, vai para a devolução
 *   sozinho; acabou o prazo, o alerta do cartão sem confirmação.
 */
async function desistirDaConferencia(db: Banco, pagamentoId: number): Promise<"contou" | "desistiu" | "incerto"> {
  return db.transaction().execute(async (trx) => {
    const lp = (
      await sql<{ estado: string; forma: string; pedido_id: number; unidade_id: number; valor: number; ponto: PontoDeVenda }>`
        SELECT lp.estado, lp.forma, o.pedido_id, p.unidade_id, lp.valor_centavos AS valor, o.ponto_de_venda AS ponto
        FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
        WHERE lp.id = ${pagamentoId} AND lp.estado IN ('criando', 'aguardando') AND lp.forma IN ('pix', 'cartao') AND o.ponto_de_venda = 'online'
        FOR UPDATE OF lp`.execute(trx)
    ).rows[0];
    if (!lp) return "contou";
    const marca = (
      await sql<{ seguidos: number }>`UPDATE loja_pagamento_erro SET desistiu_em = clock_timestamp()
        WHERE loja_pagamento_id = ${pagamentoId} AND desistiu_em IS NULL RETURNING seguidos`.execute(trx)
    ).rows[0];
    if (!marca) return "contou";
    const ator = await atorDoMotor(trx, lp.ponto, lp.unidade_id);
    // A fatura antes da conta (a troca desfeita pelo gatilho da cobrança trava a conta; revisão do PR 752, B1).
    await travarFaturaDoPedidoOnline(trx, lp.pedido_id);
    if (lp.forma === "cartao") {
      await sql`UPDATE loja_pagamento SET estado = 'incerto', motivo = 'sem_confirmacao', encerrado_em = clock_timestamp() WHERE id = ${pagamentoId}`.execute(trx);
      await soltarEEncerrarPedido(trx, lp.pedido_id, ator.usuarioId, lp.ponto);
      return "incerto";
    }
    await sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = 'sem_confirmacao', encerrado_em = clock_timestamp(), sem_resposta_em = clock_timestamp()
      WHERE id = ${pagamentoId}`.execute(trx);
    await soltarEEncerrarPedido(trx, lp.pedido_id, ator.usuarioId, lp.ponto);
    await criarAlerta(trx, {
      unidadeId: lp.unidade_id,
      paraCargos: PARA_A_GERENCIA,
      tipo: "loja_online.pagamento_sem_conferir",
      texto: `Pagamento não conferido: confira no banco. O banco disse ${marca.seguidos} vezes seguidas que o Pix de ${reais(lp.valor)} do pedido online ${lp.pedido_id} foi pago, mas com dados que o sistema não aceita, e o sistema parou de tentar. O pedido não foi feito e nada foi para a cozinha. Se foi pago, devolva pelo banco; antes, veja em Devoluções online se o sistema já devolveu.`,
      dados: { lojaPagamentoId: pagamentoId, pedidoId: lp.pedido_id, valorCentavos: lp.valor, seguidos: marca.seguidos },
    });
    return "desistiu";
  });
}

/** Homologação: o cartão de teste e o "Simular pagamento" pedem o código de teste do servidor; sem código, ninguém. */
function conferirCodigoDeTeste(codigo: unknown, env: AmbienteDoSimulador = process.env as AmbienteDoSimulador) {
  if (!simulacaoPedeCodigo(env)) return;
  const certo = env.ERP_PIX_SIMULADOR_CODIGO ?? "";
  if (certo.length < 12 || typeof codigo !== "string" || codigo.length > 200 || !iguais(codigo, certo)) throw new ErroDeRegra("sem_permissao", "Código de teste da homologação errado.");
}

/** Os motivos de um encerramento sem pagamento. */
export type MotivoDoEncerramento = "falhou" | "expirado" | "cartao_recusado" | "sem_confirmacao" | "cobranca_encerrada";

/**
 * Encerra sem pagamento (o provedor não gerou, ou venceu sem pagar): a cobrança, a reserva e o pedido, numa transação.
 * Só se ainda estiver aberta (repetir não faz nada).
 */
export async function encerrarSemPagamento(
  db: Banco,
  pagamentoId: number,
  estado: "falhou" | "expirado" | "incerto",
  /** `cobranca_encerrada`: o cliente cancelou no totem antes de pagar (decisão 0066, H42). */
  motivo: MotivoDoEncerramento = estado === "incerto" ? "sem_confirmacao" : estado,
  /** Só a cobrança deste totem (o cancelamento pelo próprio aparelho). */
  doTotem?: number,
  /**
   * O motivo decidido DENTRO da transação, com a cobrança já travada (revisão do PR 753, L2: o cancelar do totem lê o pago visto
   * aqui, e um fato gravado no meio do caminho também é visto). Sem ele, vale `motivo`.
   */
  decidirMotivo?: (trx: Banco) => Promise<MotivoDoEncerramento>,
  /** O segredo do link do cliente, quando quem encerra é a loja (migração 0215): sem ele, o banco recusa a loja. */
  linkDoCliente?: string,
): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    await comOLinkDoCliente(trx, linkDoCliente);
    const lp = (
      await sql<{ pedido_id: number; unidade_id: number; ponto: PontoDeVenda }>`
        SELECT o.pedido_id, p.unidade_id, o.ponto_de_venda AS ponto FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
        WHERE lp.id = ${pagamentoId} AND lp.estado IN ('criando', 'aguardando') AND (${doTotem ?? null}::int IS NULL OR o.totem_id = ${doTotem ?? null}::int)
        FOR UPDATE OF lp`.execute(trx)
    ).rows[0];
    if (!lp) return false;
    const ator = await atorDoMotor(trx, lp.ponto, lp.unidade_id);
    // O motivo decidido com a cobrança já travada (o pago visto do cancelar do totem; revisão do PR 753, L2): só uma leitura, sem
    // trava nova, então a ordem das travas do PR 752 (a cobrança, o pedido, o estoque, a fatura e a conta) não muda.
    const motivoFinal = decidirMotivo ? await decidirMotivo(trx) : motivo;
    // A fatura antes da conta (a troca desfeita pelo gatilho da cobrança trava a conta; revisão do PR 752, B1).
    if (lp.ponto === "online") await travarFaturaDoPedidoOnline(trx, lp.pedido_id);
    await sql`UPDATE loja_pagamento SET estado = ${estado}, motivo = ${motivoFinal}, encerrado_em = clock_timestamp() WHERE id = ${pagamentoId}`.execute(trx);
    await soltarEEncerrarPedido(trx, lp.pedido_id, ator.usuarioId, lp.ponto);
    return true;
  });
}

/**
 * Solta a reserva ativa e cancela o pedido online que não foi para a cozinha (nada foi baixado). Com o convênio (decisão
 * 0059), a parte da empresa sai da fatura por estorno (movimento compensatório; nada se apaga) e o limite da pessoa volta
 * (o pedido cancelado não conta).
 */
async function soltarEEncerrarPedido(trx: Banco, pedidoId: number, por: number, ponto: PontoDeVenda) {
  await sql`SELECT id FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(trx);
  await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
    SELECT r.id, 'solta', ${por}::int FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id
    WHERE d.pedido_id = ${pedidoId} AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(trx);
  const enviada = (await sql`SELECT 1 FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`.execute(trx)).rows.length > 0;
  if (enviada) return;
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${por}) ON CONFLICT (pedido_id) DO NOTHING`.execute(trx);
  // O pedido do totem não tem fatura de empresa (o banco recusa; H45) e o papel do totem não lê os pagamentos.
  if (ponto === "online") await desfazerFaturaDoPedidoOnline(trx, pedidoId, por, FATURA_DESFEITA);
}

/** O motivo gravado no estorno da fatura quando o pedido online não foi feito (venceu, falhou ou ficou para devolver). */
export const FATURA_DESFEITA = "Pedido online não foi feito: a parte da empresa sai da fatura.";

/**
 * Trava a fatura do convênio do pedido online (a mesma trava consultiva de `travarMesDoConvenio`, sem conferir o mês: quem
 * desfaz a fatura depois confere), se o pedido tem a parte da empresa na fatura. Para os caminhos que mexem na conta do Clube
 * e depois na fatura travarem a fatura ANTES (a ordem única de todos os caminhos: a cobrança, o pedido, o estoque, a fatura do
 * convênio e, por último, a conta do Clube; revisão do PR 752, B1).
 */
export async function travarFaturaDoPedidoOnline(trx: Banco, pedidoId: number): Promise<void> {
  const conv = (
    await sql<{ convenio_id: number }>`
      SELECT p.convenio_id FROM pedido_pagamento p JOIN loja_pedido o ON o.id = p.loja_pedido_id
      WHERE o.pedido_id = ${pedidoId} AND p.convenio_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)
      ORDER BY p.convenio_id LIMIT 1`.execute(trx)
  ).rows[0];
  if (conv) await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_fatura:${conv.convenio_id}`}))`.execute(trx);
}

/**
 * A parte da empresa do pedido online sai da fatura do mês: um estorno sem caixa do Pago "fatura da empresa" (o banco só
 * aceita com o pedido cancelado, pelo autor técnico da loja ou por quem cancelou). Já estornado: nada muda. Pelo mês do
 * estorno (hipótese H8 da 0047): o pedido de um mês já fechado vira crédito no mês de agora.
 */
export async function desfazerFaturaDoPedidoOnline(trx: Banco, pedidoId: number, por: number, motivo: string): Promise<boolean> {
  const conv = (
    await sql<{ convenio_id: number }>`
      SELECT p.convenio_id FROM pedido_pagamento p JOIN loja_pedido o ON o.id = p.loja_pedido_id
      WHERE o.pedido_id = ${pedidoId} AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)`.execute(trx)
  ).rows[0];
  if (!conv) return false;
  // A mesma trava da fatura do caixa e do fechamento: o estorno entra no mês de agora (aberto), como no caixa (H8 da 0047).
  await travarMesDoConvenio(trx, conv.convenio_id);
  const r = await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
    SELECT p.id, NULL, ${motivo}, ${por}::int, ${por}::int FROM pedido_pagamento p JOIN loja_pedido o ON o.id = p.loja_pedido_id
    WHERE o.pedido_id = ${pedidoId} AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)`.execute(trx);
  return Number(r.numAffectedRows ?? 0) > 0;
}

// ---------------------------------------------------------------- acompanhamento (público, pelo segredo)

/**
 * O pedido online pelo segredo do link (sem o segredo certo, nada; link vencido ou da conta apagada responde igual ao
 * inexistente). Só leitura: a tela nunca libera o pedido. Depois de confirmado (pago ou na fatura), vem também o
 * acompanhamento (E28, decisão 0068): etapas, itens, fila e previsão.
 * `agora`: só nos testes (a validade do link). `cenario`: a fila da unidade guardada por alguns segundos (a loja).
 * `recemGravado`: só o próprio "Pagar", para o pedido que ele acabou de gravar (a resposta sai mesmo que o link tenha
 * deixado de valer no mesmo instante). Nunca vem da rota do link.
 * `contaId`: a conta logada de QUEM LÊ (a sessão do aparelho, pelo cookie; nulo: ninguém logado). Pedido feito COM conta:
 * rua, número e complemento só saem para a própria conta dona do pedido; para quem tem só o link (outro aparelho, outra
 * conta, ou o mesmo celular depois do "Sair", pelo "Voltar" ou pelo histórico), só o bairro. Pedido de convidado: o
 * endereço sai para quem tem o link, como antes (resposta do responsável em 18/12/2026, decisão 0068).
 */
export async function verPedidoOnline(
  db: Banco,
  segredo: unknown,
  opcoes: { simulacao?: boolean; env?: AmbienteDoSimulador; agora?: Date; cenario?: FornecedorDeCenario; recemGravado?: boolean; contaId?: number | null } = {},
): Promise<PedidoOnlinePublico | null> {
  const simulacao = opcoes.simulacao === true;
  if (typeof segredo !== "string" || !FORMATO_DO_SEGREDO.test(segredo)) return null;
  const o = (
    await sql<{
      id: number;
      pedido_id: number;
      unidade_id: number;
      nome: string | null;
      receber: "entrega" | "retirada";
      subtotal: number;
      taxa: number;
      desconto: number;
      total: number;
      fatura: number;
      estado: LinhaDoPagamento["estado"] | null;
      forma: "pix" | "cartao" | null;
      motivo: string | null;
      copia: string | null;
      expira_em: Date | null;
      fim: "fechado" | "cancelado" | null;
      bairro: string | null;
      minutos_entrega: number | null;
      endereco: { rua?: unknown; numero?: unknown; complemento?: unknown } | null;
      conta: boolean;
      conta_id: number | null;
      resgate_pontos: number;
      resgate_centavos: number;
      ne_forma: PagarNaEntregaDoPedido["forma"] | null;
      ne_valor: number | null;
      ne_troco_para: number | null;
      ne_pago: boolean;
    }>`
      SELECT o.id, o.pedido_id, p.unidade_id, p.nome, o.receber, o.subtotal_centavos AS subtotal, o.taxa_entrega_centavos AS taxa,
        ne.forma AS ne_forma, ne.valor_centavos AS ne_valor, ne.troco_para_centavos AS ne_troco_para,
        (ne.loja_pedido_id IS NOT NULL AND EXISTS (SELECT 1 FROM pedido_conta_evento ce WHERE ce.pedido_id = o.pedido_id AND ce.tipo = 'quitada')) AS ne_pago,
        o.desconto_centavos AS desconto, o.total_centavos AS total, o.fatura_centavos AS fatura, lp.estado, lp.forma, lp.motivo,
        lp.copia_e_cola AS copia, lp.expira_em, f.situacao AS fim, b.nome AS bairro, b.minutos_entrega,
        CASE WHEN o.receber = 'entrega' THEN k.endereco END AS endereco, o.conta_id IS NOT NULL AS conta,
        o.conta_id, o.resgate_pontos, o.resgate_centavos
      FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
      LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
      LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      LEFT JOIN loja_pedido_na_entrega ne ON ne.loja_pedido_id = o.id
      LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id
      -- O bairro como estava no "Pagar" (o nome e o tempo de entrega que o cliente viu).
      LEFT JOIN LATERAL (SELECT v.nome, v.minutos_entrega FROM loja_online_bairro_versao v
                         WHERE v.bairro_id = o.bairro_id AND v.em <= o.criado_em ORDER BY v.id DESC LIMIT 1) b ON o.receber = 'entrega'
      WHERE l.resumo = ${resumoDoSegredo(segredo)} AND ${opcoes.recemGravado === true ? sql`true` : linkVale(opcoes.agora ?? null)}`.execute(db)
  ).rows[0];
  if (!o) return null;
  const itens = (
    await sql<{ nome: string; quantidade: number; total: number; premio: boolean }>`
      SELECT pr.nome, i.quantidade, coalesce(i.total_centavos, 0) AS total,
        EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id) AS premio
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      JOIN produto pr ON pr.id = i.produto_id WHERE r.pedido_id = ${o.pedido_id} AND i.removido_em IS NULL ORDER BY i.id`.execute(db)
  ).rows;
  const situacao = situacaoDoPedidoOnline(o.estado, o.motivo, o.fim === "cancelado");
  // Rua, número e complemento: no pedido de convidado, para quem tem o link; no pedido da conta, só para a conta dona
  // (decisão 0068, resposta de 18/12/2026). Os outros veem o bairro.
  const mostraEndereco = o.conta_id === null || (typeof opcoes.contaId === "number" && opcoes.contaId === o.conta_id);
  // A senha do dia (migração 0147, H130 a H137): só o pedido para retirar, já pago pelo provedor ou liberado na fatura da
  // empresa do convênio (H133); antes disso, ele não tem senha e nem pergunta. A loja não lê a tabela das senhas: só a deste
  // link, pela função estreita.
  const numeroDaSenha =
    (situacao === "pago" || situacao === "na_fatura") && o.receber === "retirada"
      ? (await sql<{ n: number | null }>`SELECT loja_senha_do_pedido(${resumoDoSegredo(segredo)}) AS n`.execute(db)).rows[0]!.n
      : null;
  // O acompanhamento só depois de confirmado: antes disso o pedido não está na cozinha (decisão 0057).
  let acompanhamento: PedidoOnlinePublico["acompanhamento"] = null;
  if (situacao === "pago" || situacao === "na_fatura") {
    const prazoExtraMin =
      (await sql<{ m: number }>`SELECT prazo_extra_min AS m FROM loja_online_config WHERE unidade_id = ${o.unidade_id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]?.m ?? 0;
    acompanhamento = await acompanhamentoDoPedido(
      db,
      { pedidoId: o.pedido_id, unidadeId: o.unidade_id, receber: o.receber, fechado: o.fim === "fechado", minutosDeEntrega: o.minutos_entrega ?? 0, prazoExtraMin },
      opcoes.cenario,
    );
  }
  return {
    situacao,
    nome: primeiroNome(o.nome),
    bairro: o.receber === "entrega" ? o.bairro : null,
    // Só os três campos (nada de referência, CEP ou o id do bairro que o jsonb também guarda).
    endereco:
      mostraEndereco && o.receber === "entrega" && o.endereco && typeof o.endereco.rua === "string" && typeof o.endereco.numero === "string"
        ? { rua: o.endereco.rua, numero: o.endereco.numero, complemento: typeof o.endereco.complemento === "string" && o.endereco.complemento ? o.endereco.complemento : null }
        : null,
    acompanhamento,
    senha: numeroDaSenha === null ? null : textoDaSenha(numeroDaSenha),
    logado: o.conta,
    forma: o.forma,
    naEntrega:
      o.ne_forma !== null && o.ne_valor !== null
        ? { forma: o.ne_forma, valorCentavos: o.ne_valor, trocoParaCentavos: o.ne_troco_para, trocoCentavos: trocoDe(o.ne_valor, o.ne_troco_para), pago: o.ne_pago }
        : null,
    texto:
      o.ne_forma !== null && o.ne_valor !== null
        ? textoDoPagarNaEntrega(situacao, { forma: o.ne_forma, valorCentavos: o.ne_valor, trocoParaCentavos: o.ne_troco_para, trocoCentavos: trocoDe(o.ne_valor, o.ne_troco_para) }, o.ne_pago)
        : textoDoPedidoOnline(situacao, o.forma),
    receber: o.receber,
    itens: itens.map((i) => ({ nome: i.nome, quantidade: i.quantidade, totalCentavos: i.total, premio: i.premio })),
    subtotalCentavos: o.subtotal,
    resgatePontos: o.resgate_pontos,
    resgateCentavos: o.resgate_centavos,
    taxaEntregaCentavos: o.taxa,
    descontoCentavos: o.desconto,
    totalCentavos: o.total,
    faturaEmpresaCentavos: o.fatura,
    aPagarCentavos: o.total - o.fatura,
    pix: o.estado === "aguardando" && o.copia && o.expira_em ? { copiaECola: o.copia, expiraEm: new Date(o.expira_em).toISOString() } : null,
    simulacao,
    // O "Simular pagamento" é do Pix (no cartão, o cartão de teste já é escolhido no "Pagar").
    simulacaoPedeCodigo: simulacao && o.forma === "pix" && simulacaoPedeCodigo(opcoes.env),
  };
}

// ---------------------------------------------------------------- confirmação do provedor (dentro da transação do Pix)

/** O desfecho de um pagamento online (o mesmo vocabulário do registro de avisos do Pix). */
export type DesfechoOnline = "pago" | "sem_estoque" | "loja_fechada" | "valor_diferente" | "cobranca_expirada" | "conta_ja_paga" | "conta_mudou";

const MOTIVO_DO_DESFECHO: Record<Exclude<DesfechoOnline, "pago">, string> = {
  sem_estoque: "sem_estoque",
  loja_fechada: "loja_fechada",
  valor_diferente: "valor_diferente",
  cobranca_expirada: "pago_depois_de_vencer",
  conta_ja_paga: "cobranca_ja_paga",
  conta_mudou: "conta_mudou",
};

/** A cobrança online deste txid (nula: não é da loja online). */
export async function pagamentoOnlineDoTxid(trx: Banco, provedor: string, txid: string): Promise<number | null> {
  return (await sql<{ id: number }>`SELECT id FROM loja_pagamento WHERE txid = ${txid} AND provedor = ${provedor}`.execute(trx)).rows[0]?.id ?? null;
}

/**
 * Trata o pagamento de uma cobrança online, DENTRO da transação do aviso (já travada pelo identificador do pagamento, e
 * já conferido que ele não foi tratado). Libera o pedido para a cozinha ou o deixa para devolver (com alerta).
 * Devolve o desfecho e o alerta (para o registro do aviso).
 */
export async function tratarPagamentoOnlineNaTrx(trx: Banco, pagamentoId: number, pg: PagamentoDoProvedor): Promise<{ desfecho: DesfechoOnline; alertaId: string | null }> {
  // Ordem das travas: a cobrança online, depois o pedido (e, no envio, a rodada e os itens do estoque).
  const lp = (
    await sql<LinhaDoPagamento>`
      SELECT lp.id, lp.loja_pedido_id, o.pedido_id, p.unidade_id, lp.estado, lp.forma, lp.motivo, lp.valor_centavos, lp.provedor, lp.txid, lp.expira_em, lp.id_pagamento, lp.criado_em,
        o.fatura_centavos, p.canal, o.ponto_de_venda AS ponto
      FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
      WHERE lp.id = ${pagamentoId} FOR UPDATE OF lp`.execute(trx)
  ).rows[0]!;
  const ator = await atorDoMotor(trx, lp.ponto, lp.unidade_id);
  // Cartão: o aviso (ou a consulta) chegou antes da resposta do "cobrar" (revisão da parte 2). A validade é a nossa,
  // gravada no "Pagar": passa a "aguardando" aqui, com a cobrança travada, e confirma como sempre.
  if (lp.estado === "criando" && (lp.forma === "cartao" || lp.forma === "cartao_presencial") && lp.expira_em) {
    await sql`UPDATE loja_pagamento SET estado = 'aguardando' WHERE id = ${lp.id} AND estado = 'criando'`.execute(trx);
    lp.estado = "aguardando";
  }
  let desfecho: DesfechoOnline;
  let noPrazo = false;
  // O cartão incerto que o prazo de conferência encerrou (falhou sem confirmação) e que a operadora cobrou depois; ou o Pix online
  // de que a conferência desistiu (o mesmo "falhou sem confirmação"; desistirDaConferencia) e que o banco confirmou depois.
  // E o Pix do totem que o banco disse pago (totem_pago_visto) e que só confirma DEPOIS do prazo (revisão do PR 744, L3): mesmo
  // ainda "aguardando" (a conferência não encerrou a tempo, ou é a primeira consulta dela), não vai para a cozinha: devolução.
  const foraDoPrazoDoPagoVisto =
    lp.estado === "aguardando" &&
    lp.ponto === "totem" &&
    ((await sql<{ acabou: boolean }>`SELECT visto_em < now() - make_interval(mins => ${PRAZO_DO_PAGO_VISTO_MINUTOS}) AS acabou FROM totem_pago_visto WHERE loja_pagamento_id = ${lp.id}`.execute(trx)).rows[0]?.acabou ?? false);
  const aposConferencia = (lp.estado === "falhou" && lp.motivo === "sem_confirmacao") || foraDoPrazoDoPagoVisto;
  // Cancelado no totem e pago dentro da validade (o banco ainda não tinha confirmado, ou o QR foi pago depois): não venceu.
  const cancelada = lp.motivo === "cobranca_encerrada" && !!lp.expira_em && pg.pagoEm.getTime() <= lp.expira_em.getTime();
  if (lp.estado === "pago" || lp.estado === "estorno_pendente" || lp.estado === "estornado") desfecho = "conta_ja_paga";
  else if (foraDoPrazoDoPagoVisto || lp.estado !== "aguardando" || !lp.expira_em || pg.pagoEm.getTime() > lp.expira_em.getTime()) {
    desfecho = "cobranca_expirada";
    // Pago no prazo, mas a confirmação chegou depois de o sistema encerrar por vencimento: o motivo certo no alerta.
    // O cartão incerto cobrado depois: o pedido já não foi feito (o cliente foi avisado); o dinheiro volta.
    if ((lp.estado === "expirado" || lp.estado === "incerto") && lp.expira_em && pg.pagoEm.getTime() <= lp.expira_em.getTime()) noPrazo = true;
  }
  else if (pg.valorCentavos !== lp.valor_centavos) desfecho = "valor_diferente";
  else {
    // O horário do canal do pedido: o do delivery no online, o da loja no totem (H2).
    const aberta = (await sql<{ aberta: boolean }>`SELECT s.aberta FROM situacao_de_venda(${lp.unidade_id}, ${lp.canal}, NULL, now()) s`.execute(trx)).rows[0]!.aberta;
    if (!aberta) desfecho = "loja_fechada";
    else {
      // O envio da rodada (a reserva vira consumo: uma baixa, os tickets e a outbox). Falhou por regra (faltou insumo, um
      // produto acabou ou saiu do horário): volta ao ponto de retorno e nada da baixa fica.
      const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${lp.pedido_id} ORDER BY numero LIMIT 1`.execute(trx)).rows[0]!;
      await sql`SAVEPOINT envio_online`.execute(trx);
      try {
        await enviarRodadaNaTrx(trx, ator, { pedidoId: lp.pedido_id, rodadaId: rodada.id }, null);
        // A conta do pedido liberado tem de ser exatamente o valor cobrado e pago (mais a parte da empresa na fatura, com o
        // convênio; decisão 0059): senão, nada vai para a cozinha.
        const conta = await calcularConta(trx, lp.pedido_id);
        if (conta.totalCentavos !== lp.valor_centavos + lp.fatura_centavos || lp.valor_centavos !== pg.valorCentavos) {
          await sql`ROLLBACK TO SAVEPOINT envio_online`.execute(trx);
          desfecho = "conta_mudou";
        } else {
          await sql`RELEASE SAVEPOINT envio_online`.execute(trx);
          desfecho = "pago";
        }
      } catch (e) {
        if (!(e instanceof ErroDeRegra)) throw e;
        await sql`ROLLBACK TO SAVEPOINT envio_online`.execute(trx);
        desfecho = "sem_estoque";
      }
    }
  }

  if (desfecho === "pago") {
    // O Pago sem caixa (o gatilho confere a cobrança paga e o valor) e o "quitada", que pede a nota fiscal (0048).
    await sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = ${pg.idPagamento}, valor_pago_centavos = ${pg.valorCentavos},
      pago_em = ${pg.pagoEm}, encerrado_em = clock_timestamp() WHERE id = ${lp.id}`.execute(trx);
    // O cartão online entra como crédito (hipótese H3 da 0058), sem bandeira nem comprovante: a maquininha é o provedor. O
    // cartão presencial do totem também (H246: a porta não diz se foi crédito, débito ou vale).
    await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id)
      VALUES (${lp.pedido_id}, NULL, ${lp.forma === "pix" ? "pix" : "credito"}, ${pg.valorCentavos}, ${`loja-pagamento-${lp.id}`}, NULL, ${lp.id})`.execute(trx);
    const conta = await calcularConta(trx, lp.pedido_id);
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por, loja_pagamento_id) VALUES (${lp.pedido_id}, 'quitada', ${conta.totalCentavos}, NULL, ${lp.id})`.execute(trx);
    await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('loja_online.pago', 'loja_pagamento', ${String(lp.id)},
      ${JSON.stringify({ pedidoId: lp.pedido_id, valorCentavos: pg.valorCentavos, provedor: lp.provedor })}::jsonb)`.execute(trx);
    return { desfecho, alertaId: null };
  }

  // Pagou e não dá para fazer: o dinheiro precisa voltar. O banco cria a devolução, e o worker devolve pela porta do
  // provedor (parte 2, decisão 0058). Um segundo pagamento da mesma cobrança não mexe no primeiro.
  if (desfecho !== "conta_ja_paga") {
    // A fatura antes da conta (a troca desfeita pelo gatilho da cobrança trava a conta; revisão do PR 752, B1).
    if (lp.ponto === "online") await travarFaturaDoPedidoOnline(trx, lp.pedido_id);
    await sql`UPDATE loja_pagamento SET estado = 'estorno_pendente',
      motivo = ${aposConferencia ? "cobrado_apos_conferencia" : noPrazo ? "confirmado_apos_encerrar" : cancelada ? "cobranca_encerrada" : MOTIVO_DO_DESFECHO[desfecho]}, id_pagamento = ${pg.idPagamento},
      valor_pago_centavos = ${pg.valorCentavos}, pago_em = ${pg.pagoEm}, encerrado_em = coalesce(encerrado_em, clock_timestamp()) WHERE id = ${lp.id}`.execute(trx);
    await soltarEEncerrarPedido(trx, lp.pedido_id, ator.usuarioId, lp.ponto);
  }
  const alertaId = await criarAlerta(trx, {
    unidadeId: lp.unidade_id,
    paraCargos: PARA_A_GERENCIA,
    tipo: "loja_online.a_devolver",
    // Pela forma e pelo canal (revisão do PR 719, L2): o Pix online desistido pela conferência também chega aqui.
    texto: aposConferencia
      ? `${lp.forma === "pix" ? "Pix" : "Cartão"} de ${reais(pg.valorCentavos)} do pedido ${lp.ponto === "totem" ? "do totem" : "online"} ${lp.pedido_id} ${lp.forma === "pix" ? "pago, mas a confirmação do banco só chegou depois que o sistema desistiu de conferir" : "cobrado depois do prazo de conferência"} (o pedido não foi feito). O valor será devolvido sozinho pelo provedor (acompanhe em Devoluções online).`
      : textoDoAlerta(desfecho, lp.pedido_id, pg.valorCentavos, lp.valor_centavos, noPrazo, lp.forma, lp.estado === "incerto", lp.ponto, cancelada),
    dados: { resultado: desfecho, lojaPagamentoId: lp.id, pedidoId: lp.pedido_id, idPagamento: pg.idPagamento, valorCentavos: pg.valorCentavos },
  });
  return { desfecho, alertaId };
}

function textoDoAlerta(
  d: Exclude<DesfechoOnline, "pago">,
  pedidoId: number,
  pago: number,
  cobrado: number,
  noPrazo = false,
  forma: "pix" | "cartao" | "cartao_presencial" = "pix",
  incerto = false,
  ponto: PontoDeVenda = "online",
  cancelada = false,
): string {
  const base = `${forma === "pix" ? "Pix" : "Cartão"} de ${reais(pago)} recebido no pedido ${ponto === "totem" ? "do totem" : "online"} ${pedidoId}`;
  const devolver = "O pedido não foi para a cozinha. O valor volta sozinho ao cliente pelo provedor (acompanhe em Devoluções online).";
  switch (d) {
    case "sem_estoque":
      return `${base}, mas faltou insumo para fazer o pedido. ${devolver}`;
    case "loja_fechada":
      return `${base}, mas a ${ponto === "totem" ? "loja" : "loja online"} fechou ou pausou antes de o banco confirmar. ${devolver}`;
    case "valor_diferente":
      return `${base}, mas a cobrança era de ${reais(cobrado)}. ${devolver}`;
    case "cobranca_expirada":
      if (incerto) return `${base}, mas a operadora só confirmou depois que o sistema não conseguiu confirmar o pagamento (o cliente foi avisado). ${devolver}`;
      if (cancelada) return `${base}, que tinha sido cancelado no totem antes de o banco confirmar o pagamento. ${devolver}`;
      return noPrazo
        ? `${base}, pago dentro do prazo, mas a confirmação do banco chegou depois que o sistema deu a cobrança como vencida. ${devolver}`
        : `${base} depois que a cobrança venceu. ${devolver}`;
    case "conta_mudou":
      return `${base}, mas a conta do pedido não bateu com o valor pago na hora de liberar. ${devolver}`;
    case "conta_ja_paga":
      return `${base}, mas essa cobrança já tinha sido paga. Não foi cobrado duas vezes no pedido: devolva este segundo pagamento pelo provedor, à mão.`;
  }
}

// ---------------------------------------------------------------- conferência (worker)

/**
 * Um pagamento por vez, cada um com o seu tratamento de erro (revisão das filas, PR 461): o erro de um (ex.: o provedor
 * devolveu um pagamento com dados inválidos) conta como falha, vai para o registro (só o número do pagamento e a mensagem)
 * e a volta segue. Antes o erro derrubava a volta inteira: os pagamentos depois dele, e o cartão inteiro (que vem depois
 * do Pix), ficavam sem conferência enquanto ele estivesse na volta. O pagamento com erro já foi para o fim da fila (a hora
 * da conferência é marcada antes da consulta).
 */
async function umDeCadaVez(pagamentoId: number, r: { falhas: number }, fazer: () => Promise<void>): Promise<void> {
  try {
    await fazer();
  } catch (erro) {
    r.falhas++;
    console.error(JSON.stringify({ nivel: "erro", mensagem: "falha na conferência de um pagamento online", lojaPagamentoId: pagamentoId, erro: mensagemDoErro(erro) }));
  }
}
const mensagemDoErro = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro)).slice(0, 300);
/** Um pagamento por vez (`umDeCadaVez`); com o worker encerrando (`parar`), os que faltam nem começam: vão na próxima volta. */
const umDeCadaVezAteParar = (r: { falhas: number }, parar: (() => boolean) | undefined) => async (pagamentoId: number, fazer: () => Promise<void>) => {
  if (!parar?.()) await umDeCadaVez(pagamentoId, r, fazer);
};

/**
 * Conferência do worker (a cada 30 s): o Pix "gerando" há tempo demais vira "falhou"; o que está aguardando é consultado
 * no provedor (aviso perdido ou vencido). Pago no provedor: trata como confirmação (o mesmo caminho do aviso). Sem resposta
 * do provedor e dentro da validade: tenta na próxima volta. Pix vencido sem o provedor dizer que foi pago (mesmo sem
 * resposta dele): encerra e solta a reserva.
 * Pix ENCERRADO sem pagamento (vencido, ou cancelado no totem): continua consultado por 30 minutos depois da validade ou do
 * encerramento, por último na volta (faxina, defeito 8). O cliente pode ter pago no prazo com o aviso perdido e o provedor fora
 * do ar, e o QR cancelado continua pagável. Achado pago: vai para a devolução, uma vez; o pedido nunca reabre nem baixa estoque.
 * A janela acabou e o provedor nunca respondeu depois da validade: pergunta uma última vez e, sem resposta, avisa a gerência.
 * Cartão (revisão da parte 2): nunca vira falha sem o provedor dizer. Preso em "gerando", ou vencido sem a operadora dizer
 * que pagou ou recusou: fica INCERTO (o pedido não é feito) e continua consultado até o prazo; cobrado, vai para a
 * devolução; recusado, falha; o prazo acabou sem resposta: falha, com alerta para a gerência conferir no painel.
 */
export async function conferirPagamentosOnline(
  db: Banco,
  pix: ProvedorPix | null,
  opcoes: {
    esperaDoProvedorMs?: number;
    conferencia?: Partial<Record<keyof typeof CONFERENCIA_ONLINE, number>>;
    gerandoNoMaximoSegundos?: number;
    /** O provedor de cartão do ambiente (E27 parte 2, decisão 0058). */
    cartao?: ProvedorCartao | null;
    /** Por quanto tempo o cartão incerto continua consultado (padrão: PRAZO_DA_DUVIDA_MINUTOS). */
    prazoDaDuvidaMinutos?: number;
    /** O worker está encerrando: para entre um pagamento e outro. */
    parar?: () => boolean;
    /** Quantos erros SEGUIDOS do provedor num mesmo pagamento em aberto até desistir dele (padrão: ERROS_ATE_DESISTIR). */
    errosAteDesistir?: number;
    /** Quanto tempo o Pix do totem que o banco disse pago fica aguardando a confirmação (padrão: PRAZO_DO_PAGO_VISTO_MINUTOS). */
    prazoDoPagoVistoMinutos?: number;
    /** Com o Pix desligado, de quantas em quantas horas o alerta à gerência se repete (padrão: PIX_DESLIGADO_REPETE_HORAS). */
    pixDesligadoRepeteHoras?: number;
    /** Os nomes de provedor de Pix que o sistema conhece (padrão: PROVEDORES_PIX_CONHECIDOS; os testes dão os seus). */
    provedoresPixConhecidos?: readonly string[];
  } = {},
): Promise<{ pagos: number; expirados: number; falhas: number; semResposta: number; incertos: number; desistidos: number; deOutroProvedor: number; semConfirmacao: number }> {
  // `deOutroProvedor`: os Pix de provedor que não está ligado neste worker encerrados (vencidos) nesta volta (contados à parte).
  // `semConfirmacao`: os Pix do totem que o banco disse pagos e que não confirmaram no prazo (encerrados sem confirmação).
  const r = { pagos: 0, expirados: 0, falhas: 0, semResposta: 0, incertos: 0, desistidos: 0, deOutroProvedor: 0, semConfirmacao: 0 };
  const prazoDoPagoVisto_ = opcoes.prazoDoPagoVistoMinutos ?? PRAZO_DO_PAGO_VISTO_MINUTOS;
  const C = { ...CONFERENCIA_ONLINE, ...opcoes.conferencia };
  const espera = opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS;
  const cartao = opcoes.cartao ?? null;
  const cada = umDeCadaVezAteParar(r, opcoes.parar);
  const limite = opcoes.errosAteDesistir ?? ERROS_ATE_DESISTIR;
  // Os pagamentos em aberto contam os erros SEGUIDOS do provedor (revisão das filas, PR 461, pendência 3; revisão do PR 719, L3):
  // antes, o pagamento em que o provedor dizia "paga" com dados inválidos dava erro em toda volta, para sempre, sem ninguém
  // saber. "Paga" inválida ou sem resposta: conta; no limite, a conferência desiste (desistirDaConferencia). Resposta válida,
  // mesmo "ainda não pago": zera. Erro nosso (banco, código): não conta, vai ao registro (umDeCadaVez). Contam o "gerando" do
  // cartão e o "aguardando"; o cartão incerto tem o prazo dele, e as encerradas, a janela delas.
  const anotar = async (pagamentoId: number, s: ResultadoDaConsulta): Promise<boolean> => {
    // Sem resposta (revisão do PR 719, B2): não soma nem zera. Segue o caminho de sempre (o Pix vencido encerra e solta a
    // reserva; o cartão vai para "incerto"). Contar o "sem resposta" cancelava, num banco fora do ar por 5 minutos (ou com a
    // credencial vencida), todos os Pix online em aberto, inclusive o de quem pagaria logo depois.
    if (s === "sem_resposta") return false;
    if (s === "invalida") {
      avisarInvalida(r, pagamentoId);
      const d = await contarErroDoProvedor(db, pagamentoId, limite, C.contagemMinimaSegundos);
      if (d === "desistiu") r.desistidos++;
      else if (d === "incerto") r.incertos++;
      return d !== "contou";
    }
    await zerarErrosDoProvedor(db, pagamentoId);
    return false;
  };
  // As encerradas desta volta são escolhidas ANTES das abertas e consultadas por último: a que vencer nesta volta (já
  // consultada nela) só volta a ser perguntada na próxima. Só Pix: o cartão tem o caminho do "incerto", mais abaixo.
  const encerradas = pix
    ? (
        await sql<{ id: number; acabou: boolean }>`
          SELECT id, greatest(expira_em, encerrado_em) < now() - make_interval(mins => ${C.encerradasMinutos}) AS acabou FROM loja_pagamento
          WHERE estado IN ('expirado', 'falhou') AND forma = 'pix' AND txid IS NOT NULL AND provedor = ${pix.nome}
            AND (greatest(expira_em, encerrado_em) >= now() - make_interval(mins => ${C.encerradasMinutos})
              OR (sem_resposta_em IS NULL AND (respondida_em IS NULL OR respondida_em < expira_em)))
            AND coalesce(conferida_em, encerrado_em) <= now() - make_interval(secs => ${C.encerradasIntervaloSegundos})
          ORDER BY coalesce(conferida_em, encerrado_em), id LIMIT ${C.encerradasPorVolta}`.execute(db)
      ).rows
    : [];
  // O cartão presencial do totem tem a conferência dele (totem-cartao.ts, conferirCartoesDoTotem): fica de fora daqui.
  // Cartão preso em "gerando" sem o provedor dele ligado neste worker: fica de fora da busca (revisão das filas, PR 461).
  // Antes ele entrava, não mudava nada e, por ser o mais antigo, voltava primeiro em toda volta: com `porVolta` deles, o Pix
  // preso em "gerando" nunca era encerrado e a reserva do estoque nunca era solta.
  // Pela hora da última conferência, como as outras filas (revisão do PR 461, BAIXO 2): antes, pela ordem do número, o preso
  // que dava erro em toda volta voltava sempre na frente e, com `porVolta` deles, os mais novos não tinham vez.
  const presos = (
    await sql<{ id: number; forma: string; provedor: string }>`SELECT id, forma, provedor FROM loja_pagamento WHERE estado = 'criando'
      AND criado_em < now() - make_interval(secs => ${opcoes.gerandoNoMaximoSegundos ?? GERANDO_NO_MAXIMO_SEGUNDOS})
      AND (forma = 'pix' OR (forma = 'cartao' AND provedor = ${cartao?.nome ?? null}))
      ORDER BY coalesce(conferida_em, criado_em), id LIMIT ${C.porVolta}`.execute(db)
  ).rows;
  for (const x of presos)
    await cada(x.id, async () => {
      // Cartão preso em "gerando": a cobrança pode ter passado. Pergunta pela nossa referência. Sem confirmação nem recusa:
      // incerto (o pedido não é feito; o dinheiro continua vigiado).
      if (x.forma === "cartao") {
        // Defesa em dobro (revisão do PR 461, BAIXO 1): o filtro acima já tira o cartão sem o provedor dele; se o filtro
        // mudar, o cartão continua pulado aqui, nunca vira "falhou" sem a operadora dizer.
        if (!cartao || cartao.nome !== x.provedor) {
          r.semResposta++;
          return;
        }
        const s = await conferirUmPagamentoOnline(db, x.id, cartao, espera);
        if (await anotar(x.id, s)) return;
        if (s === "paga") r.pagos++;
        else if (s === "recusada") r.falhas++;
        // "Paga" inválida: a operadora conhece a cobrança (já foi para "aguardando"); nada se encerra.
        else if (s !== "ativa" && s !== "invalida" && (await encerrarSemPagamento(db, x.id, "incerto"))) r.incertos++;
        return;
      }
      // O Pix preso: a hora da tentativa vai antes (o cartão a marca na consulta): se o encerramento der erro, ele vai para o
      // fim da fila dos presos. Sem esperar trava: com a linha presa, a marca fica para a próxima volta.
      await marcarTentativa(db, x.id);
      if (await encerrarSemPagamento(db, x.id, "falhou")) r.falhas++;
    });
  for (const prov of [pix, cartao]) {
    if (!prov) continue;
    const lista = (
      await sql<{ id: number; vencida: boolean; forma: string }>`
        SELECT id, forma, expira_em < now() - make_interval(secs => ${C.margemDeExpiracaoSegundos}) AS vencida FROM loja_pagamento
        WHERE estado = 'aguardando' AND provedor = ${prov.nome} AND forma <> 'cartao_presencial' AND criado_em < now() - make_interval(secs => ${C.esperaInicialSegundos})
          AND (conferida_em IS NULL OR conferida_em < now() - make_interval(secs => ${C.intervaloSegundos}))
        ORDER BY coalesce(conferida_em, criado_em) LIMIT ${C.porVolta}`.execute(db)
    ).rows;
    for (const x of lista)
      await cada(x.id, async () => {
        const s = await conferirUmPagamentoOnline(db, x.id, prov, espera);
        if (await anotar(x.id, s)) return;
        // O fato "o banco disse pago" do Pix do totem, lido na hora (nulo: não disse; verdadeiro: o prazo depois dele acabou).
        const visto = s !== "paga" && s !== "recusada" && x.forma === "pix" ? await lerPrazoDoPagoVisto(db, x.id, prazoDoPagoVisto_) : null;
        if (s === "paga") r.pagos++;
        else if (s === "recusada") r.falhas++;
        // O Pix do totem que o banco JÁ disse pago (totem_pago_visto, mesmo com dados inválidos), sem confirmar: fica aguardando
        // só até PRAZO_DO_PAGO_VISTO_MINUTOS depois do fato, como na H270 (o totem espera na tela do Pix e o salão é avisado);
        // nunca encerra como vencido ("nada foi cobrado", "Gerar novo Pix"). Passado o prazo (revisão do PR 744), encerra SEM
        // confirmação: o pedido é cancelado (nada na cozinha, nenhuma baixa, a reserva solta), o totem fica livre e mostra "Não
        // conseguimos confirmar o pagamento", e o pagamento que confirmar depois vai para a devolução sozinho.
        else if (visto !== null) {
          if (visto) {
            if (await encerrarSemPagamento(db, x.id, "falhou", "sem_confirmacao")) r.semConfirmacao++;
          } else if (s === "sem_resposta") r.semResposta++;
        }
        // "Paga" inválida: nunca encerra às cegas, nem vencida (pode estar pago); o limite de erros cuida dela.
        else if (s === "invalida") return;
        else if (!x.vencida) {
          if (s === "sem_resposta") r.semResposta++;
        }
        // Venceu (com a margem) e o provedor não diz que foi paga. Pix: encerra (se o pagamento chegar depois, vira
        // devolução). Cartão: incerto, até o provedor dizer (nunca "nada cobrado" sem ele).
        else if (x.forma === "cartao") {
          if (await encerrarSemPagamento(db, x.id, "incerto")) r.incertos++;
        } else if (await encerrarSemPagamento(db, x.id, "expirado")) r.expirados++;
      });
  }
  // O cartão incerto: consulta de tempos em tempos até o prazo; acabou o prazo sem confirmação (sem resposta, ou "paga" com
  // dados inválidos), falha com alerta. Cobrado com dados certos: vai para a devolução sozinho.
  if (cartao) {
    const prazo = opcoes.prazoDaDuvidaMinutos ?? PRAZO_DA_DUVIDA_MINUTOS;
    const incertos = (
      await sql<{ id: number; acabou: boolean }>`
        SELECT id, encerrado_em < now() - make_interval(mins => ${prazo}) AS acabou FROM loja_pagamento
        WHERE estado = 'incerto' AND provedor = ${cartao.nome} AND forma = 'cartao'
          AND (conferida_em IS NULL OR conferida_em < now() - make_interval(secs => ${C.intervaloSegundos}))
        ORDER BY coalesce(conferida_em, encerrado_em) LIMIT ${C.porVolta}`.execute(db)
    ).rows;
    for (const x of incertos)
      await cada(x.id, async () => {
        const s = await conferirUmPagamentoOnline(db, x.id, cartao, espera);
        if (s === "invalida") avisarInvalida(r, x.id);
        if (s === "paga") r.pagos++;
        else if (s === "recusada") r.falhas++;
        else if (x.acabou && (await encerrarIncerto(db, x.id, true))) r.falhas++;
        else if (s === "sem_resposta") r.semResposta++;
      });
  }
  if (pix)
    for (const x of encerradas)
      await cada(x.id, async () => {
        try {
          const s = await conferirUmPagamentoOnline(db, x.id, pix, espera);
          if (s === "paga") r.pagos++;
          else if (s === "sem_resposta") r.semResposta++;
          else if (s === "invalida") avisarInvalida(r, x.id);
        } finally {
          // Também quando a resposta veio com erro (ex.: um pagamento com dados inválidos): alguém tem de olhar no banco.
          if (x.acabou) await avisarPixNaoConferido(db, x.id);
        }
      });
  await conferirPixDeOutroProvedor(db, pix, opcoes.provedoresPixConhecidos ?? PROVEDORES_PIX_CONHECIDOS, C, r, cada, opcoes.pixDesligadoRepeteHoras ?? PIX_DESLIGADO_REPETE_HORAS, prazoDoPagoVisto_);
  return r;
}

/**
 * Quanto tempo depois de o banco dizer que o Pix do totem foi pago (sem confirmar) ele ainda fica aguardando (revisão do PR 744):
 * o mesmo prazo do aviso à gerência. Hipótese reversível.
 */
export const PRAZO_DO_PAGO_VISTO_MINUTOS = MINUTOS_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA;

/**
 * O banco já disse que o Pix do totem foi pago (o fato da H270), lido na hora: nulo se não disse; verdadeiro se o prazo depois do
 * fato já acabou; falso se ainda está no prazo.
 */
const lerPrazoDoPagoVisto = async (db: Banco, pagamentoId: number, minutos: number) =>
  (await sql<{ acabou: boolean }>`SELECT visto_em < now() - make_interval(mins => ${minutos}) AS acabou FROM totem_pago_visto WHERE loja_pagamento_id = ${pagamentoId}`.execute(db)).rows[0]?.acabou ?? null;

/** O provedor disse "paga" com dados que o sistema não aceita: vai ao registro (só o número do pagamento) e conta como falha. */
function avisarInvalida(r: { falhas: number }, pagamentoId: number) {
  r.falhas++;
  console.error(JSON.stringify({ nivel: "erro", mensagem: "o provedor disse 'paga' com dados que o sistema não aceita", lojaPagamentoId: pagamentoId }));
}

/** Enquanto o Pix desligado deixar Pix sem conferência, o alerta à gerência se repete no máximo uma vez a cada tantas horas (R1). */
export const PIX_DESLIGADO_REPETE_HORAS = 24;

/** Quando o "Pix desligado" foi ao registro neste processo (no máximo uma vez por hora; revisão do PR 719, N2). */
let pixDesligadoRegistradoEm = 0;
export const REGISTRO_DO_PIX_DESLIGADO_MS = 60 * 60 * 1000;
/** Só para os testes: o próximo "Pix desligado" vai ao registro de novo. */
export function esquecerRegistroDoPixDesligado(): void {
  pixDesligadoRegistradoEm = 0;
}

/**
 * O Pix está desligado neste worker (sem configuração, ou um nome que o sistema não conhece em ERP_PIX_PROVEDOR) e há Pix online
 * antigos (vencidos, ainda aguardando ou encerrados sem a resposta de "não pago") que ninguém confere (revisão do PR 719, N2):
 * - o registro diz quantos, no máximo uma vez por hora por processo (antes, a cada 30 s, sem fim);
 * - a gerência de cada loja recebe UM alerta por episódio ("Pix online sem conferência"): sai de novo se a loja ainda não tem um
 *   alerta desses criado depois da criação do mais antigo dos Pix que estão sem conferência agora (um episódio novo), e também
 *   uma vez por dia enquanto a situação durar (revisão do PR 719, R1: um Pix que nunca se resolve não deixa o alerta mudo para
 *   sempre). Sem dado do cliente.
 * Nada é encerrado nem marcado.
 */
async function avisarPixDesligado(db: Banco, C: Record<keyof typeof CONFERENCIA_ONLINE, number>, repeteHoras = PIX_DESLIGADO_REPETE_HORAS): Promise<void> {
  const porLoja = (
    await sql<{ unidade_id: number; n: number; desde: Date }>`
      SELECT p.unidade_id, count(*)::int AS n, min(lp.criado_em) AS desde
      FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
      WHERE lp.forma = 'pix' AND lp.txid IS NOT NULL AND lp.expira_em < now() - make_interval(secs => ${C.margemDeExpiracaoSegundos})
        AND (lp.estado = 'aguardando'
          OR (lp.estado IN ('expirado', 'falhou') AND lp.sem_resposta_em IS NULL AND (lp.respondida_em IS NULL OR lp.respondida_em < lp.expira_em)))
      GROUP BY p.unidade_id`.execute(db)
  ).rows;
  if (!porLoja.length) return;
  if (Date.now() - pixDesligadoRegistradoEm >= REGISTRO_DO_PIX_DESLIGADO_MS) {
    pixDesligadoRegistradoEm = Date.now();
    console.error(
      JSON.stringify({
        nivel: "erro",
        mensagem: "Pix desligado neste worker (sem configuração ou provedor desconhecido em ERP_PIX_PROVEDOR): estes Pix online ficam sem conferência; nada foi encerrado",
        pix: porLoja.reduce((t, l) => t + l.n, 0),
      }),
    );
  }
  for (const l of porLoja)
    await db.transaction().execute(async (trx) => {
      // Uma vez por loja, mesmo com dois workers: a trava da loja nesta transação.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_online.pix_desligado:${l.unidade_id}`}))`.execute(trx);
      const ja = (
        await sql`SELECT 1 FROM aviso WHERE unidade_id = ${l.unidade_id} AND tipo = 'loja_online.pix_desligado'
          AND criado_em >= greatest(${l.desde}::timestamptz, now() - make_interval(hours => ${repeteHoras})) LIMIT 1`.execute(trx)
      ).rows.length;
      if (ja) return;
      await criarAlerta(trx, {
        unidadeId: l.unidade_id,
        paraCargos: PARA_A_GERENCIA,
        tipo: "loja_online.pix_desligado",
        texto: `Pix online sem conferência: o Pix integrado está desligado no sistema (sem configuração, ou com um provedor que o sistema não conhece). ${l.n === 1 ? "1 Pix online vencido fica" : `${l.n} Pix online vencidos ficam`} sem conferência: o sistema não sabe se foram pagos. Avise o programador para conferir a configuração do Pix (ERP_PIX_PROVEDOR) e confira no banco.`,
        dados: { pix: l.n },
      });
    });
}

/**
 * O Pix de um provedor CONHECIDO que não é o ligado neste worker (trocado; G2, acréscimo do coordenador): ninguém mais pergunta
 * por ele. Antes, o vencido ficava "aguardando" para sempre (com a reserva) e o encerrado sem resposta nunca tinha o alerta: o
 * contato do cliente ficava preso para sempre (a anonimização da 0177 espera o `sem_resposta_em`). Agora segue a mesma regra do
 * Pix sem resposta do provedor ligado: vencido (com a margem), encerra e solta a reserva; encerrado e sem a resposta de "não
 * pago", alerta uma vez ("Pix não conferido: confira no banco"), que marca o `sem_resposta_em` (a partir dele, os 30 dias da
 * 0177). Sem consulta, não espera a janela dos 30 minutos. Se o aviso assinado de um pagamento chegar depois, vai para a
 * devolução, como sempre. Um por vez; a hora da tentativa vai antes (o que der erro vai para o fim).
 * - O Pix do totem que o provedor já disse pago (totem_pago_visto) fica como está (decisão 0066, H270; revisão do PR 719, B1).
 * - Sem o Pix ligado neste worker (sem configuração, ou um nome que o sistema não conhece, como um erro de digitação em
 *   ERP_PIX_PROVEDOR): NADA é tratado como "de outro provedor" (revisão do PR 719, L4). O registro diz quantos Pix ficam sem
 *   conferência, sem dado do cliente.
 */
async function conferirPixDeOutroProvedor(
  db: Banco,
  pix: ProvedorPix | null,
  conhecidos: readonly string[],
  C: Record<keyof typeof CONFERENCIA_ONLINE, number>,
  r: { deOutroProvedor: number },
  cada: (pagamentoId: number, fazer: () => Promise<void>) => Promise<void>,
  repeteHoras: number,
  prazoDoPagoVisto: number,
): Promise<void> {
  if (!pix) {
    await avisarPixDesligado(db, C, repeteHoras);
    return;
  }
  const outros = conhecidos.filter((n) => n !== pix.nome);
  if (!outros.length) return;
  const lista = [
    ...(
      await sql<{ id: number }>`SELECT lp.id FROM loja_pagamento lp WHERE lp.estado = 'aguardando' AND lp.forma = 'pix' AND lp.provedor = ANY(${outros}::text[])
        AND lp.expira_em < now() - make_interval(secs => ${C.margemDeExpiracaoSegundos})
        -- O Pix do totem que o banco disse pago: só depois do prazo (revisão do PR 744, L4), como o do provedor ligado.
        AND NOT EXISTS (SELECT 1 FROM totem_pago_visto v WHERE v.loja_pagamento_id = lp.id AND v.visto_em >= now() - make_interval(mins => ${prazoDoPagoVisto}))
        ORDER BY coalesce(lp.conferida_em, lp.criado_em), lp.id LIMIT ${C.porVolta}`.execute(db)
    ).rows,
    ...(
      await sql<{ id: number }>`SELECT id FROM loja_pagamento WHERE estado IN ('expirado', 'falhou') AND forma = 'pix' AND txid IS NOT NULL
        AND sem_resposta_em IS NULL AND (respondida_em IS NULL OR respondida_em < expira_em) AND provedor = ANY(${outros}::text[])
        ORDER BY coalesce(conferida_em, encerrado_em), id LIMIT ${C.porVolta}`.execute(db)
    ).rows,
  ];
  for (const x of lista)
    await cada(x.id, async () => {
      await marcarTentativa(db, x.id);
      // Os três casos do pago visto, lidos agora (revisão do PR 753, L1): sem ele, encerra como vencido; passado o prazo, SEM
      // confirmação (nunca "vencido", "nada foi cobrado"), como o do provedor ligado; ainda no prazo (o fato chegou depois da busca),
      // não mexe: fica aguardando, como na H270.
      const visto = await lerPrazoDoPagoVisto(db, x.id, prazoDoPagoVisto);
      if (visto === false) return;
      if (await (visto === true ? encerrarSemPagamento(db, x.id, "falhou", "sem_confirmacao") : encerrarSemPagamento(db, x.id, "expirado"))) r.deOutroProvedor++;
      await avisarPixNaoConferido(db, x.id);
    });
}

/** A hora da tentativa, sem esperar trava (com a linha presa, fica para a próxima volta): o que der erro vai para o fim da fila. */
const marcarTentativa = (db: Banco, pagamentoId: number) =>
  sql`UPDATE loja_pagamento SET conferida_em = clock_timestamp()
    WHERE id IN (SELECT y.id FROM loja_pagamento y WHERE y.id = ${pagamentoId} FOR NO KEY UPDATE SKIP LOCKED)`.execute(db);

/**
 * UMA conferência pedida pela loja (Portão 3, M2): consulta o provedor da cobrança e trata o que achou pelo mesmo caminho
 * da conferência normal (pago: libera para a cozinha; recusado: encerra). Depois, responde à loja (limpa o pedido de
 * conferência, só o que já estava pedido antes da consulta). Do worker; nos testes e no treino, a ConferenciaPedida.
 * Nulo: a cobrança não existe, não está aberta, ou o provedor dela não está ligado aqui (o pedido é limpo do mesmo jeito).
 */
export async function conferirPagamentoPedido(
  db: Banco,
  pagamentoId: number,
  provedores: { pix?: ProvedorDePagamento | null; cartao?: ProvedorDePagamento | null },
  espera = ESPERA_DO_PROVEDOR_MS,
): Promise<Awaited<ReturnType<typeof conferirUmPagamentoOnline>> | null> {
  const lp = (
    // A hora do pedido em texto (com os microssegundos): a resposta limpa só o pedido que já existia antes da consulta.
    await sql<{ provedor: string; aberta: boolean; pedido: string | null }>`
      SELECT provedor, estado IN ('criando', 'aguardando') AS aberta, conferir_pedido_em::text AS pedido FROM loja_pagamento WHERE id = ${pagamentoId}`.execute(db)
  ).rows[0];
  if (!lp) return null;
  const responder = () =>
    sql`UPDATE loja_pagamento SET conferir_pedido_em = NULL WHERE id = ${pagamentoId} AND conferir_pedido_em <= ${lp.pedido}::timestamptz`.execute(db);
  if (!lp.aberta) {
    await responder();
    return null;
  }
  const prov = [provedores.pix, provedores.cartao].find((x) => x && x.nome === lp.provedor) ?? null;
  // O provedor dela não está ligado aqui: responde mesmo assim (a loja para de esperar e a tela continua perguntando; a
  // conferência normal fica com quem tem o provedor). Nunca fica pedida, nem trava a fila das pedidas (revisão do PR 468).
  if (!prov) {
    await responder();
    return null;
  }
  try {
    return await conferirUmPagamentoOnline(db, pagamentoId, prov, espera);
  } finally {
    await responder();
  }
}

/**
 * As conferências pedidas pela loja (Portão 3, M2), a cada segundo no worker: o cartão logo depois de cobrar e o "Simular
 * pagamento" da homologação. Cada uma consultada uma vez por pedido (a mesma cobrança, no máximo a cada 2 s); o pedido
 * velho (mais de 10 minutos) ou de cobrança já encerrada só é limpo. O resto fica para a conferência normal (a cada 30 s).
 * Só as cobranças dos provedores ligados neste worker entram na lista (revisão do PR 468, MÉDIO): as de um provedor que ele
 * não tem são limpas na hora (a loja para de esperar), sem consultar e sem tomar o lugar das outras na volta.
 * `provedoresSemLigar`: os nomes desses provedores nesta volta (o worker registra um aviso uma vez por nome).
 */
export async function conferirPagamentosPedidos(
  db: Banco,
  pix: ProvedorPix | null,
  opcoes: { cartao?: ProvedorCartao | null; esperaDoProvedorMs?: number; porVolta?: number; parar?: () => boolean } = {},
): Promise<{ conferidas: number; pagas: number; falhas: number; semProvedor: number; provedoresSemLigar: string[] }> {
  const nomes = [pix?.nome, opcoes.cartao?.nome].filter((n): n is string => typeof n === "string");
  await sql`UPDATE loja_pagamento SET conferir_pedido_em = NULL WHERE conferir_pedido_em IS NOT NULL
    AND (estado NOT IN ('criando', 'aguardando') OR conferir_pedido_em < now() - make_interval(mins => ${CONFERENCIA_PEDIDA_VALE_MINUTOS}))`.execute(db);
  const semLigar = (
    await sql<{ provedor: string }>`UPDATE loja_pagamento SET conferir_pedido_em = NULL WHERE conferir_pedido_em IS NOT NULL
      AND provedor <> ALL(${nomes}::text[]) RETURNING provedor`.execute(db)
  ).rows;
  const r = { conferidas: 0, pagas: 0, falhas: 0, semProvedor: semLigar.length, provedoresSemLigar: [...new Set(semLigar.map((x) => x.provedor))].sort() };
  if (!nomes.length) return r;
  const lista = (
    await sql<{ id: number }>`SELECT id FROM loja_pagamento WHERE conferir_pedido_em IS NOT NULL AND provedor = ANY(${nomes}::text[])
      AND (conferida_em IS NULL OR conferida_em < now() - interval '2 seconds') ORDER BY conferir_pedido_em LIMIT ${opcoes.porVolta ?? CONFERENCIA_ONLINE.porVolta}`.execute(db)
  ).rows;
  // O erro de uma não derruba a volta, como na conferência normal (faxina, defeito 16): antes as pedidas depois dela
  // esperavam a volta seguinte, com o cliente olhando a tela.
  const cada = umDeCadaVezAteParar(r, opcoes.parar);
  for (const x of lista)
    await cada(x.id, async () => {
      const s = await conferirPagamentoPedido(db, x.id, { pix, cartao: opcoes.cartao ?? null }, opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS);
      if (s === null) r.semProvedor++;
      else {
        r.conferidas++;
        if (s === "paga") r.pagas++;
        else if (s === "invalida") avisarInvalida(r, x.id);
      }
    });
  return r;
}

// ---------------------------------------------------------------- simulador (homologação e treino)

/**
 * "Simular pagamento (teste)" do link de acompanhamento: só com o provedor de SIMULAÇÃO (que nunca liga em produção). O
 * banco simulado recebe o pagamento e a loja PEDE a conferência ao worker, que consulta o banco simulado pelo caminho de
 * verdade (o mesmo de um aviso perdido) e libera o pedido. A loja não assina nem trata aviso, e a tela não libera nada
 * (Portão 3, M2).
 */
export type AmbienteDoSimulador = Partial<Record<"ERP_AMBIENTE" | "ERP_PIX_SIMULADOR_CODIGO", string>>;

/** Na homologação (aberta na internet), "Simular pagamento" pede o código de teste; no treino e no desenvolvimento, não. */
export function simulacaoPedeCodigo(env: AmbienteDoSimulador = process.env as AmbienteDoSimulador): boolean {
  return env.ERP_AMBIENTE === "homologacao";
}

export async function simularPagamentoOnline(
  db: Banco,
  segredo: unknown,
  pix: ProvedorPix | null,
  codigo: unknown = null,
  env: AmbienteDoSimulador = process.env as AmbienteDoSimulador,
  /** A conta logada de quem simula (o endereço do pedido da conta só vai para ela; decisão 0068, 18/12/2026). */
  contaId: number | null = null,
  /** Só nos testes e no treino: faz o papel do worker (ConferenciaPedida). Sem ela, a loja espera o worker responder. */
  opcoes: { conferencia?: ConferenciaPedida; esperaMs?: number } = {},
): Promise<PedidoOnlinePublico> {
  if (!(pix instanceof ProvedorPixSimulado) || !pix.simulacao) throw new ErroDeRegra("nao_encontrado", "Não encontrado.");
  if (typeof segredo !== "string" || !FORMATO_DO_SEGREDO.test(segredo)) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  // Homologação: só quem tem o código de teste (do cofre) simula; sem código configurado, ninguém.
  conferirCodigoDeTeste(codigo, env);
  const lp = (
    await sql<{ id: number; txid: string | null; estado: string }>`
      SELECT lp.id, lp.txid, lp.estado FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE l.resumo = ${resumoDoSegredo(segredo)} AND ${linkVale()}`.execute(db)
  ).rows[0];
  if (!lp) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  if (lp.estado !== "aguardando" || !lp.txid) throw new ErroDeRegra("conflito", "Este pedido não está aguardando pagamento.");
  try {
    await pix.pagarNoBanco(lp.txid);
  } catch (e) {
    throw new ErroDeRegra("conflito", e instanceof Error ? e.message : "O banco simulado recusou.");
  }
  // Quem confirma é o worker (a consulta ao banco simulado): a loja pede e espera a resposta (a tela continua perguntando).
  await pedirConferencia(db, lp.id);
  if (opcoes.conferencia) await opcoes.conferencia(lp.id, ESPERA_DO_PROVEDOR_MS);
  else await esperarAConferencia(db, lp.id, opcoes.esperaMs ?? ESPERA_DO_PROVEDOR_MS + FOLGA_DA_CONFERENCIA_MS);
  return (await verPedidoOnline(db, segredo, { simulacao: true, env, contaId }))!;
}
