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
 * - Faxina, defeito 3: a lista curta dos CARRINHOS QUE VIRARAM PEDIDO, fora do carrinho, para a página do pedido apagar só o
 *   carrinho que virou aquele pedido (`carrinhoDoPedidoSai`). Sai com a conta.
 * - E28 parte 3 (decisão 0071): a ligação dos avisos no celular com o link do pedido (`avisos.ts`) segue a mesma regra.
 */
import { PREFIXO_DA_CHAVE_DO_CARRINHO, type PedidoDeNovo } from "@erp/dominio/loja-acompanhar";
import { esquecerAvisosDaConta, marcarGeracaoDosAvisos } from "./avisos";

const CHAVE = "emotion-loja-pedidos-v1";
/** O carrinho deste aparelho (o cardápio também lê e grava por este nome): itens, endereço, nome, telefone e a chave do carrinho. */
export const CARRINHO = "emotion-loja-carrinho-v1";
/** Os carrinhos que viraram pedido neste aparelho (sem itens, nome, telefone nem endereço). */
const GERADOS = "emotion-loja-carrinhos-gerados-v1";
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
    apagar(GERADOS);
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

/**
 * O carrinho guardado mudou em outra aba (ou esta voltou da memória do navegador, que não recebe avisos): chama `aoMudar` com
 * `saiu` quando não há mais carrinho. A aba de antes da saída da conta não ouve (ela recarrega, `vigiarAparelho`).
 */
export function vigiarCarrinho(aoMudar: (saiu: boolean) => void): () => void {
  const avisar = () => {
    if (!abaDesatualizada()) aoMudar(lerTexto(CARRINHO) === null);
  };
  const aoGuardar = (e: StorageEvent) => {
    if (e.key === CARRINHO || e.key === null) avisar();
  };
  const aoVoltar = (e: PageTransitionEvent) => {
    if (e.persisted) avisar();
  };
  window.addEventListener("storage", aoGuardar);
  window.addEventListener("pageshow", aoVoltar);
  return () => {
    window.removeEventListener("storage", aoGuardar);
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

/**
 * Um carrinho que foi ao "Pagar". O carrinho é reconhecido por `montagem` (o número dele, sorteado; muda ao começar outro: "Pedir
 * de novo", esvaziar, apagar) e pelo resumo dos itens; o pedido, pelo link que o "Pagar" devolveu ou, por outro link dele,
 * pelo resumo da chave (o servidor diz qual é o dele, `carrinhoDoPedido`). Só números e resumos, nenhum dado pessoal; some com 7 dias.
 */
type CarrinhoGerado = {
  montagem: string;
  itens: string;
  /** Resumo do que o cliente vê na página do pedido (quantidade e nome de cada item), para saber qual tentativa virou pedido. */
  produtos: string;
  /** Resumo curto da chave usada (a chave em si é a senha do pedido e não fica aqui). */
  chave: string;
  /** O resumo da chave, como o servidor o guarda. Nulo: navegador sem o SHA-256 (página sem HTTPS). */
  pedido: string | null;
  /** O link do pedido. Nulo: a resposta do "Pagar" não chegou (o pedido pode existir ou não). */
  link: string | null;
  em: string;
};
/** O carrinho que vai ao "Pagar": `itens` como foram à revisão. */
export type CarrinhoNoPagar = { chave: string; montagem: string; itens: string; linhas: ItemVisto[] };
type ItemVisto = { nome: string; quantidade: number };
const resumoDosProdutos = (l: ItemVisto[]) => resumoCurto(JSON.stringify(l.map((x) => `${x.quantidade} ${x.nome}`).sort()));

/** Resumo curto de um texto (cyrb53, 53 bits): só para comparar igualdade, nunca segredo. */
function resumoCurto(t: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** O resumo da chave como o servidor o guarda (`resumoDaChaveDoCarrinho`). */
async function resumoDaChave(chave: string): Promise<string | null> {
  try {
    const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(PREFIXO_DA_CHAVE_DO_CARRINHO + chave)));
    return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch {
    return null;
  }
}

function gerados(): CarrinhoGerado[] {
  try {
    const l = JSON.parse(lerTexto(GERADOS) ?? "[]") as CarrinhoGerado[];
    const limite = Date.now() - DIAS * 24 * 60 * 60 * 1000;
    return Array.isArray(l) ? l.filter((x) => !!x && typeof x.montagem === "string" && typeof x.itens === "string" && Date.parse(x.em) > limite) : [];
  } catch {
    return [];
  }
}
const regravarGerados = (l: CarrinhoGerado[]) => escrever(GERADOS, JSON.stringify(l.slice(0, NO_MAXIMO)));

/**
 * Antes de mandar o "Pagar": anota a tentativa, para o caso de a resposta se perder. Tentativas com a mesma chave e itens
 * diferentes ficam as duas (não se sabe qual chegou ao servidor; `carrinhoDoPedidoSai` descobre). Devolve o desfecho, a chamar
 * quando a resposta chega: o link (esta virou pedido) ou "recusado" (esta, não).
 */
export async function anotarNoPagar(c: CarrinhoNoPagar): Promise<(r: { link: string } | "recusado") => void> {
  const novo: CarrinhoGerado = {
    montagem: c.montagem,
    itens: resumoCurto(c.itens),
    produtos: resumoDosProdutos(c.linhas),
    chave: resumoCurto(c.chave),
    pedido: await resumoDaChave(c.chave),
    link: null,
    em: new Date().toISOString(),
  };
  const esta = (x: CarrinhoGerado) => x.chave === novo.chave && x.itens === novo.itens;
  const jaHavia = gerados().some(esta);
  if (!jaHavia && podeGravar()) regravarGerados([novo, ...gerados()]);
  return (r) => {
    if (!podeGravar()) return;
    if (r !== "recusado") regravarGerados([{ ...novo, link: r.link }, ...gerados().filter((x) => x.chave !== novo.chave)]);
    // Uma tentativa igual, de antes, ficou sem resposta: essa ainda pode ter virado pedido.
    else if (!jaHavia) regravarGerados(gerados().filter((x) => !esta(x)));
  };
}

/** O carrinho que virou pedido com esta chave (outra aba pode ainda estar com ela). */
const daChave = (chave: string) => gerados().find((x) => x.link !== null && x.chave === resumoCurto(chave));
/** Esta chave virou um pedido com estes mesmos itens. */
export const chaveDoPedidoComEstesItens = (chave: string, itens: string) => daChave(chave)?.itens === resumoCurto(itens);
/**
 * No toque em Pagar: esta chave já virou um pedido e os itens agora são outros, então o servidor recusaria ("já virou um pedido
 * com outros dados") e este precisa de outra. Com os MESMOS itens a chave fica, e o servidor decide: tudo igual devolve o mesmo
 * pedido, sem repetir; outra forma de pagar ou outro endereço, recusa.
 */
export function precisaDeOutraChave(chave: string, itens: string): boolean {
  const g = daChave(chave);
  return g !== undefined && g.itens !== resumoCurto(itens);
}

/** Os dois são o mesmo carrinho, com os mesmos itens. */
export const mesmoCarrinho = <L extends LinhaDoCarrinho>(a: { montagem: string; linhas: L[] }, b: { montagem: string; linhas: L[] }) =>
  a.montagem === b.montagem && JSON.stringify(itensParaEnviar(a.linhas)) === JSON.stringify(itensParaEnviar(b.linhas));

/**
 * O pedido deste link está confirmado: o carrinho guardado sai do aparelho se, e só se, é o que virou este pedido (a mesma
 * montagem com os mesmos itens; mudar e voltar ao que era conta como igual). O carrinho novo de quem só voltou para ver um pedido
 * antigo fica. Este link não está na lista (o de "Seus pedidos", ou a resposta do "Pagar" que se perdeu): `qualDeles` pergunta ao
 * servidor qual dos carrinhos anotados virou este pedido (nulo: nenhum; indefinido: não deu para saber). Devolve se ficou
 * resolvido (falso: tentar de novo daqui a pouco). `itens`: os do pedido, como a página mostra.
 */
export async function carrinhoDoPedidoSai(link: string, itens: ItemVisto[], qualDeles: (resumos: string[]) => Promise<string | null | undefined>): Promise<boolean> {
  let g = gerados().find((x) => x.link === link);
  if (!g) {
    const resumos = [...new Set(gerados().flatMap((x) => (x.pedido === null ? [] : [x.pedido])))];
    const qual = resumos.length ? await qualDeles(resumos) : null;
    if (qual === undefined) return false;
    let deles = qual === null ? [] : gerados().filter((x) => x.pedido === qual);
    // Mais de uma tentativa sem resposta com a mesma chave: a que virou pedido é a que tem os produtos dele. Na dúvida, o carrinho fica.
    if (deles.length > 1) deles = deles.filter((x) => x.produtos === resumoDosProdutos(itens));
    g = deles.length === 1 ? deles[0] : undefined;
    // A resposta do "Pagar" tinha se perdido: agora se sabe que a chave virou pedido.
    if (g?.link === null && podeGravar()) regravarGerados([{ ...g, link }, ...gerados().filter((x) => x.pedido !== qual)]);
  }
  try {
    const c = JSON.parse(lerTexto(CARRINHO) ?? "null") as { montagem?: unknown; linhas?: LinhaDoCarrinho[]; pagoCom?: unknown } | null;
    if (!c || !Array.isArray(c.linhas)) return true;
    const noCarrinho = JSON.stringify(itensParaEnviar(c.linhas));
    // Sem `montagem`: gravado pela versão anterior da loja, que só sabia que os itens já tinham ido ao "Pagar" (um desses,
    // mexido já nesta versão, ganha `montagem` e fica no aparelho: só na semana da troca de versão).
    const eOCarrinho = typeof c.montagem === "string" ? g !== undefined && c.montagem === g.montagem && resumoCurto(noCarrinho) === g.itens : c.pagoCom === noCarrinho;
    if (eOCarrinho && podeGravar()) apagar(CARRINHO);
  } catch {
    /* carrinho fora do formato: o cardápio descarta ao abrir */
  }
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
  apagar(GERADOS);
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
