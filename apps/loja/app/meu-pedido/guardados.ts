/**
 * O que a loja guarda NESTE aparelho (E28 parte 1, decisão 0068): os links dos pedidos online, o carrinho (no cardápio) e
 * a "geração da sessão do aparelho". Só no navegador; sem memória (aba anônima), nada fica.
 *
 * - Links: o servidor não guarda o segredo puro do link, então "Meu pedido" acha aqui os pedidos deste aparelho. Lista
 *   curta (10); o que passou de 7 dias some sozinho.
 * - Geração (revisão do PR 353): um contador que aumenta sempre que a conta sai do aparelho ("Sair", "Sair de todos",
 *   "Apagar", sessão terminada por fora). Cada aba lê a geração ao abrir; toda gravação (carrinho, link, marca da conta)
 *   confere antes: se mudou, a aba é de antes da saída, não grava e recarrega. As outras abas recarregam na hora (evento
 *   `storage`), e a página que volta da memória do navegador pelo "Voltar" também (`pageshow`).
 * - Conferir e gravar não é um passo só entre abas (2ª rodada do PR 353, item 2): por isso a geração vai GRAVADA junto
 *   com o carrinho, com cada link da conta e com a marca da conta, e na leitura o que for de geração antiga é descartado.
 *   Os links de pedido de convidado não levam geração: continuam depois da saída da conta.
 * - E28 parte 2 (decisão 0070): o ÚLTIMO ENDEREÇO do convidado (a conta guarda o dela no servidor) e a passagem do "Pedir
 *   de novo" para o cardápio seguem a MESMA geração: gravados com ela, descartados se ela mudou, e saem com a conta.
 * - E28 parte 3 (decisão 0071): a ligação dos avisos no celular com o link do pedido (`avisos.ts`) segue a mesma regra.
 */
import type { PedidoDeNovo } from "@erp/dominio/loja-acompanhar";
import { esquecerAvisosDaConta, marcarGeracaoDosAvisos } from "./avisos";

const CHAVE = "emotion-loja-pedidos-v1";
/** O carrinho deste aparelho (o cardápio também lê e grava por este nome): itens, endereço, nome, telefone e a chave do carrinho. */
export const CARRINHO = "emotion-loja-carrinho-v1";
/** Marca "uma conta esteve logada neste aparelho": só com ela a saída por fora limpa o carrinho (o do convidado fica). */
const CONTA_NO_APARELHO = "emotion-loja-conta-no-aparelho-v1";
/** A geração da sessão do aparelho. */
const GERACAO = "emotion-loja-geracao-v1";
/** O último endereço de entrega do convidado (E28 parte 2): só neste aparelho, com a geração. */
const ENDERECO = "emotion-loja-endereco-v1";
/** "Pedir de novo": os itens conferidos pelo servidor, da página que tocou até o cardápio (só nesta aba, uma vez). */
const PEDIR_DE_NOVO = "emotion-loja-pedir-de-novo-v1";
const NO_MAXIMO = 10;
const DIAS = 7;

/**
 * `ref`: veio da lista da conta; `daConta`: o pedido é de uma conta. Os dois saem do aparelho quando a conta sai, e levam
 * a geração em que foram gravados (`g`).
 */
export type PedidoGuardado = { segredo: string; em: string; ref?: number; daConta?: true; g?: string };

function lerTexto(chave: string): string | null {
  try {
    return localStorage.getItem(chave);
  } catch {
    return null;
  }
}
function escrever(chave: string, valor: string) {
  try {
    localStorage.setItem(chave, valor);
  } catch {
    /* sem memória: nada guardado */
  }
}
function apagar(chave: string) {
  try {
    localStorage.removeItem(chave);
  } catch {
    /* sem memória: nada guardado */
  }
}

// ---------------------------------------------------------------- geração da sessão do aparelho

const lerGeracao = () => lerTexto(GERACAO) ?? "0";
/** A geração guardada agora (para quem grava ou lê algo com geração: o carrinho, os links da conta). */
export const geracaoAtual = lerGeracao;
/** A geração que esta aba leu ao abrir (a primeira leitura no navegador; a saída feita por ESTA aba a atualiza). */
let daAba: string | null = null;
export function geracaoDaAba(): string {
  daAba ??= lerGeracao();
  return daAba;
}
/** A conta saiu do aparelho (em outra aba, ou antes do "Voltar") depois que esta aba abriu. */
export const abaDesatualizada = () => lerGeracao() !== geracaoDaAba();
function novaGeracao() {
  const n = String((Number(lerGeracao()) || 0) + 1);
  escrever(GERACAO, n);
  if (lerGeracao() !== n) {
    // A geração não subiu (a gravação falhou e a remoção, não): ninguém saberia que a conta saiu. Pelo lado seguro, o
    // carrinho e TODOS os links saem (2ª rodada do PR 353, item 3).
    apagar(CARRINHO);
    apagar(CHAVE);
    apagar(CONTA_NO_APARELHO);
    apagar(ENDERECO);
    // E28 parte 3 (decisão 0071): as ligações dos avisos no celular também, todas.
    esquecerAvisosDaConta({ tudo: true });
  }
  daAba = lerGeracao();
  // O service worker dos avisos também fica sabendo (revisão do PR 363, item 5).
  marcarGeracaoDosAvisos(daAba);
}
/**
 * Uma recarga por página. O "Sair" sobe a geração 2 ou 3 vezes seguidas (antes e depois do servidor, e ao reler a conta):
 * cada evento `storage` chamava de novo o reload, que cancelava o anterior, e o Chromium às vezes derrubava a aba
 * (testado: 3 reloads seguidos, 11 quedas em 150; 1 reload, nenhuma). A página nova lê a geração de agora.
 */
let recarregando = false;
function recarregar() {
  if (recarregando) return;
  recarregando = true;
  window.location.reload();
}
/**
 * Antes de gravar qualquer coisa do aparelho: aba de antes da saída da conta não grava (a memória dela tem o carrinho e
 * os links de quem saiu) e recarrega, para começar do que está guardado agora.
 */
export function podeGravar(): boolean {
  if (!abaDesatualizada()) return true;
  recarregar();
  return false;
}

/**
 * Liga a vigia da aba (uma vez por página, ao abrir): fixa a geração lida agora e recarrega a aba quando a conta sai em
 * outra aba (`storage`) ou quando a página volta da memória do navegador depois da saída (`pageshow`). Devolve o desligar.
 */
export function vigiarAparelho(): () => void {
  geracaoDaAba();
  const aoMudar = (e: StorageEvent) => {
    if ((e.key === GERACAO || e.key === null) && abaDesatualizada()) recarregar();
  };
  const aoVoltar = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    // Voltou da memória do navegador: uma recarga pedida antes (e que não aconteceu) não vale mais.
    recarregando = false;
    if (abaDesatualizada()) recarregar();
  };
  window.addEventListener("storage", aoMudar);
  window.addEventListener("pageshow", aoVoltar);
  return () => {
    window.removeEventListener("storage", aoMudar);
    window.removeEventListener("pageshow", aoVoltar);
  };
}

// ---------------------------------------------------------------- links

function ler(): PedidoGuardado[] {
  try {
    const bruto = JSON.parse(lerTexto(CHAVE) ?? "[]") as unknown;
    if (!Array.isArray(bruto)) return [];
    const limite = Date.now() - DIAS * 24 * 60 * 60 * 1000;
    const agora = lerGeracao();
    return bruto.filter(
      (x): x is PedidoGuardado =>
        !!x &&
        typeof x === "object" &&
        typeof x.segredo === "string" &&
        /^[A-Za-z0-9_-]{43}$/.test(x.segredo) &&
        typeof x.em === "string" &&
        Date.parse(x.em) > limite &&
        // Link da conta gravado numa geração antiga (uma aba de antes da saída gravou junto com ela): descartado.
        (x.ref === undefined && !x.daConta ? true : (x.g ?? "0") === agora),
    );
  } catch {
    return [];
  }
}
/** Tirar da lista vale sempre (também numa aba de antes da saída); acrescentar ou marcar, só com `podeGravar`. */
const regravar = (lista: PedidoGuardado[]) => escrever(CHAVE, JSON.stringify(lista.slice(0, NO_MAXIMO)));

export const pedidosGuardados = ler;

/**
 * Guarda (ou marca) o link deste pedido; o mais novo fica primeiro. `ref`: o pedido da lista da conta (para não pedir
 * outro link); `daConta`: o pedido é de uma conta (quem diz é o servidor).
 */
export function guardarPedido(segredo: string, o: { ref?: number; daConta?: boolean } = {}) {
  if (!podeGravar()) return;
  const lista = ler();
  const daConta = o.ref !== undefined || o.daConta === true;
  const marcas = { ...(o.ref !== undefined ? { ref: o.ref } : {}), ...(o.daConta ? { daConta: true as const } : {}), ...(daConta ? { g: geracaoDaAba() } : {}) };
  const ja = lista.find((x) => x.segredo === segredo);
  if (ja) {
    if (Object.entries(marcas).some(([k, v]) => ja[k as keyof PedidoGuardado] !== v)) regravar(lista.map((x) => (x.segredo === segredo ? { ...x, ...marcas } : x)));
    return;
  }
  regravar([{ segredo, em: new Date().toISOString(), ...marcas }, ...lista]);
}

/** Este link está guardado neste aparelho? */
export const pedidoGuardado = (segredo: string) => ler().some((x) => x.segredo === segredo);

/**
 * Os links que vieram da conta ou são de uma conta saem (os pedidos de convidado feitos aqui ficam). Os avisos no celular
 * dos pedidos da conta também (a ligação com o link e os que estão na bandeja; E28 parte 3, decisão 0071).
 */
export function esquecerPedidosDaConta() {
  regravar(ler().filter((x) => x.ref === undefined && !x.daConta));
  esquecerAvisosDaConta();
}

/** O link não vale mais (venceu, ou a conta foi apagada): sai da lista. */
export function esquecerPedido(segredo: string) {
  regravar(ler().filter((x) => x.segredo !== segredo));
}

// ---------------------------------------------------------------- o carrinho que virou pedido

type LinhaDoCarrinho = { produtoId: number; quantidade: number; escolha?: unknown; observacao?: string };
/** Os itens do carrinho como vão ao servidor (na revisão, no "Pagar" e na comparação com o que já foi pago). */
export const itensParaEnviar = <L extends LinhaDoCarrinho>(linhas: L[]) =>
  linhas.map((l) => ({ produtoId: l.produtoId, quantidade: l.quantidade, ...(l.escolha ? { escolha: l.escolha as L["escolha"] } : {}), ...(l.observacao ? { observacao: l.observacao } : {}) }));

/** O pedido em que o carrinho virou ao "Pagar": o link dele e os itens que foram. */
export type PedidoGerado = { link: string; itens: string };

/**
 * O link do pedido em que o carrinho guardado se transformou, se os itens são os do "Pagar" (mudar e voltar ao que era conta
 * como igual). Nulo: o carrinho é outro (montado ou mudado depois) e nenhum pedido o apaga. Vazio: virou pedido numa versão
 * anterior da loja, que só guardava os itens (`pagoCom`).
 */
function linkDoCarrinho(): string | null {
  try {
    const c = JSON.parse(lerTexto(CARRINHO) ?? "null") as { linhas?: LinhaDoCarrinho[]; pagoCom?: unknown; gerado?: Partial<PedidoGerado> | null } | null;
    if (!c || !Array.isArray(c.linhas)) return null;
    const { link, itens } = c.gerado ?? { link: "", itens: typeof c.pagoCom === "string" ? c.pagoCom : undefined };
    return typeof link === "string" && itens === JSON.stringify(itensParaEnviar(c.linhas)) ? link : null;
  } catch {
    return null;
  }
}

/**
 * O pedido deste link está confirmado: se o carrinho guardado é o que virou ESTE pedido, ele sai do aparelho; o carrinho novo
 * de quem só voltou para ver um pedido antigo fica. O mesmo pedido pode ter outro link (o de "Seus pedidos", da conta): então
 * quem diz se o carrinho já foi pago é o pedido dele (`confirmado`; nulo: não deu para saber). Devolve se ficou resolvido
 * (falso: tentar de novo daqui a pouco).
 */
export async function apagarCarrinhoPago(segredo: string, confirmado: (segredo: string) => Promise<boolean | null>): Promise<boolean> {
  const link = linkDoCarrinho();
  if (link === null) return true;
  if (link !== "" && link !== segredo) {
    const pago = await confirmado(link);
    if (!pago) return pago === false;
  }
  // Enquanto o servidor respondia, a pessoa pode ter mudado o carrinho em outra aba, ou a conta ter saído do aparelho.
  if (linkDoCarrinho() === link && podeGravar()) apagar(CARRINHO);
  return true;
}

// ---------------------------------------------------------------- a conta no aparelho

/** O aparelho viu a conta logada (cardápio, Meu pedido, Sua conta) ou o "Pagar" veio com ela. */
export function marcarContaNoAparelho() {
  if (podeGravar()) escrever(CONTA_NO_APARELHO, `g:${geracaoDaAba()}`);
}

/** Uma conta esteve neste aparelho (e ainda não saiu por aqui). A marca vale só na geração em que foi posta. */
export function haviaContaNoAparelho(): boolean {
  const v = lerTexto(CONTA_NO_APARELHO);
  const agora = lerGeracao();
  // "1": a marca de antes da geração (só valia na geração 0).
  return v === `g:${agora}` || (v === "1" && agora === "0");
}

/**
 * A conta sai deste aparelho ("Sair", "Sair de todos", "Apagar"): os links dela e o CARRINHO INTEIRO (itens, endereço,
 * nome, telefone e a chave, que funciona como senha do pedido) saem, e a geração aumenta (as outras abas recarregam e as
 * de antes não gravam mais). O próximo carrinho nasce vazio, com chave nova.
 */
export function limparDadosDaConta() {
  esquecerPedidosDaConta();
  apagar(CARRINHO);
  apagar(CONTA_NO_APARELHO);
  // O último endereço guardado no aparelho e um "Pedir de novo" a caminho também saem (E28 parte 2, decisão 0070).
  apagar(ENDERECO);
  apagarDaAba(PEDIR_DE_NOVO);
  novaGeracao();
}

/**
 * O aparelho viu que NÃO há conta logada (a sessão terminou por fora: "Sair de todos" em outro aparelho, venceu). Os links
 * da conta sempre saem; o carrinho (e a geração) só se uma conta esteve aqui: o de quem sempre pediu como convidado fica.
 * Devolve se o carrinho foi limpo (a tela aberta troca o dela por um vazio).
 */
export function contaSaiuDoAparelho(): boolean {
  const havia = haviaContaNoAparelho();
  if (havia) limparDadosDaConta();
  else esquecerPedidosDaConta();
  return havia;
}

// ---------------------------------------------------------------- último endereço do convidado (E28 parte 2, decisão 0070)

/** O endereço como o carrinho usa (o servidor confere de novo a cada revisão). */
export type EnderecoGuardado = { bairroId: number; rua: string; numero: string; complemento: string; referencia: string; cep: string };
/**
 * Por quanto tempo o endereço do convidado fica no aparelho sem um pedido novo (H6 da decisão 0070, resposta do responsável
 * em 18/12/2026): 30 dias. O aparelho pode ser emprestado ou de mais de uma pessoa; por isso também o endereço nunca
 * preenche sozinho: a tela oferece "Usar o último endereço (bairro Y)" e só mostra a rua depois do toque (H5).
 */
const ENDERECO_DIAS = 30;

/**
 * Guarda o endereço da última entrega do CONVIDADO (com a conta logada, quem guarda é a conta, no servidor). Com a geração
 * desta aba: se a conta saiu em outra aba, nada é gravado e a aba recarrega.
 */
export function guardarEnderecoDoConvidado(e: EnderecoGuardado) {
  if (!podeGravar()) return;
  escrever(ENDERECO, JSON.stringify({ ...e, em: new Date().toISOString(), g: geracaoDaAba() }));
}

/** O último endereço do convidado neste aparelho (nulo: nenhum, de outra geração, vencido ou fora do formato). */
export function enderecoDoConvidado(): EnderecoGuardado | null {
  try {
    const b = JSON.parse(lerTexto(ENDERECO) ?? "null") as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return null;
    // De uma geração antiga (gravado junto com a saída de uma conta): descartado.
    if (b.g !== lerGeracao()) return null;
    if (typeof b.em !== "string" || !(Date.parse(b.em) > Date.now() - ENDERECO_DIAS * 24 * 60 * 60 * 1000)) return null;
    const t = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    if (!Number.isSafeInteger(b.bairroId) || !t(b.rua, 120) || !t(b.numero, 10)) return null;
    return { bairroId: b.bairroId as number, rua: t(b.rua, 120), numero: t(b.numero, 10), complemento: t(b.complemento, 60), referencia: t(b.referencia, 120), cep: t(b.cep, 9) };
  } catch {
    return null;
  }
}

/** "Esquecer o endereço" (o botão de apagar o carrinho e o endereço deste aparelho). Vale sempre. */
export const esquecerEnderecoDoConvidado = () => apagar(ENDERECO);

// ---------------------------------------------------------------- "Pedir de novo" a caminho do cardápio

function apagarDaAba(chave: string) {
  try {
    sessionStorage.removeItem(chave);
  } catch {
    /* sem memória: nada guardado */
  }
}

/**
 * Leva para o cardápio o que o servidor devolveu no "Pedir de novo" (só nesta aba, com a geração). Devolve se deu para
 * levar (aba de antes da saída da conta: não leva e recarrega).
 */
export function levarParaPedirDeNovo(p: PedidoDeNovo): boolean {
  if (!podeGravar()) return false;
  try {
    sessionStorage.setItem(PEDIR_DE_NOVO, JSON.stringify({ p, g: geracaoDaAba(), em: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

/** O cardápio pega (uma vez só) o "Pedir de novo" que chegou. De outra geração ou de mais de 10 minutos: nada. */
export function pegarPedidoDeNovo(): PedidoDeNovo | null {
  try {
    const b = JSON.parse(sessionStorage.getItem(PEDIR_DE_NOVO) ?? "null") as { p?: PedidoDeNovo; g?: unknown; em?: unknown } | null;
    apagarDaAba(PEDIR_DE_NOVO);
    if (!b || b.g !== lerGeracao() || typeof b.em !== "number" || Date.now() - b.em > 10 * 60_000) return null;
    const p = b.p;
    if (!p || (p.receber !== "entrega" && p.receber !== "retirada") || !Array.isArray(p.itens)) return null;
    return p;
  } catch {
    return null;
  }
}
