/**
 * Os links dos pedidos online guardados NESTE aparelho (E28 parte 1, decisão 0068). Só no navegador: o servidor não
 * guarda o segredo puro do link, então quem abre "Meu pedido" acha aqui os pedidos que fez neste aparelho. Lista curta
 * (10), e o que passou de 7 dias some sozinho (o link já não vale). Sem memória (aba anônima): lista vazia.
 */
const CHAVE = "emotion-loja-pedidos-v1";
/** O carrinho deste aparelho (o mesmo nome que a loja usa): itens, endereço, nome, telefone e a chave do carrinho. */
const CARRINHO = "emotion-loja-carrinho-v1";
/** Marca "uma conta esteve logada neste aparelho": só com ela a saída por fora limpa o carrinho (o do convidado fica). */
const CONTA_NO_APARELHO = "emotion-loja-conta-no-aparelho-v1";
const NO_MAXIMO = 10;
const DIAS = 7;

/** `ref`: veio da lista da conta; `daConta`: pago com a conta logada. Os dois saem do aparelho quando a conta sai. */
export type PedidoGuardado = { segredo: string; em: string; ref?: number; daConta?: true };

function ler(): PedidoGuardado[] {
  try {
    const bruto = JSON.parse(localStorage.getItem(CHAVE) ?? "[]") as unknown;
    if (!Array.isArray(bruto)) return [];
    const limite = Date.now() - DIAS * 24 * 60 * 60 * 1000;
    return bruto.filter(
      (x): x is PedidoGuardado =>
        !!x && typeof x === "object" && typeof x.segredo === "string" && /^[A-Za-z0-9_-]{43}$/.test(x.segredo) && typeof x.em === "string" && Date.parse(x.em) > limite,
    );
  } catch {
    return [];
  }
}

function gravar(lista: PedidoGuardado[]) {
  try {
    localStorage.setItem(CHAVE, JSON.stringify(lista.slice(0, NO_MAXIMO)));
  } catch {
    /* sem memória: nada guardado */
  }
}

export const pedidosGuardados = ler;

/**
 * Guarda (ou mantém) o link deste pedido; o mais novo fica primeiro. `ref`: o pedido da lista da conta (para não pedir
 * outro link); `daConta`: pago com a conta logada neste aparelho.
 */
export function guardarPedido(segredo: string, o: { ref?: number; daConta?: boolean } = {}) {
  const lista = ler();
  const marcas = { ...(o.ref !== undefined ? { ref: o.ref } : {}), ...(o.daConta ? { daConta: true as const } : {}) };
  const ja = lista.find((x) => x.segredo === segredo);
  if (ja) {
    if (Object.entries(marcas).some(([k, v]) => ja[k as keyof PedidoGuardado] !== v)) gravar(lista.map((x) => (x.segredo === segredo ? { ...x, ...marcas } : x)));
    return;
  }
  gravar([{ segredo, em: new Date().toISOString(), ...marcas }, ...lista]);
}

/**
 * A conta saiu deste aparelho (Sair, Sair de todos, Apagar): os links que vieram dela ou foram pagos com ela saem também
 * (revisão do PR 344, M2). Os pedidos de convidado feitos aqui ficam.
 */
export function esquecerPedidosDaConta() {
  gravar(ler().filter((x) => x.ref === undefined && !x.daConta));
}

/** O link não vale mais (venceu, ou a conta foi apagada): sai da lista. */
export function esquecerPedido(segredo: string) {
  gravar(ler().filter((x) => x.segredo !== segredo));
}

function apagar(chave: string) {
  try {
    localStorage.removeItem(chave);
  } catch {
    /* sem memória: nada guardado */
  }
}

/** O aparelho viu a conta logada (cardápio, Meu pedido, Sua conta). */
export function marcarContaNoAparelho() {
  try {
    localStorage.setItem(CONTA_NO_APARELHO, "1");
  } catch {
    /* sem memória: nada guardado */
  }
}

/**
 * A conta sai deste aparelho ("Sair", "Sair de todos", "Apagar"): os links dela e o CARRINHO INTEIRO (itens, endereço,
 * nome, telefone e a chave, que funciona como senha do pedido) saem (3ª rodada da revisão do PR 344, item 4; decisão
 * 0068). O próximo carrinho nasce vazio, com chave nova.
 */
export function limparDadosDaConta() {
  esquecerPedidosDaConta();
  apagar(CARRINHO);
  apagar(CONTA_NO_APARELHO);
}

/**
 * O aparelho viu que NÃO há conta logada (a sessão terminou por fora: "Sair de todos" em outro aparelho, venceu). Os links
 * da conta sempre saem; o carrinho só se uma conta esteve aqui (o de quem sempre pediu como convidado fica). Devolve se
 * o carrinho foi limpo (a tela aberta troca o dela por um vazio).
 */
export function contaSaiuDoAparelho(): boolean {
  let havia = false;
  try {
    havia = localStorage.getItem(CONTA_NO_APARELHO) === "1";
  } catch {
    /* sem memória: nada guardado */
  }
  if (havia) limparDadosDaConta();
  else esquecerPedidosDaConta();
  return havia;
}
