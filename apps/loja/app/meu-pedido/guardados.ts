/**
 * Os links dos pedidos online guardados NESTE aparelho (E28 parte 1, decisão 0068). Só no navegador: o servidor não
 * guarda o segredo puro do link, então quem abre "Meu pedido" acha aqui os pedidos que fez neste aparelho. Lista curta
 * (10), e o que passou de 7 dias some sozinho (o link já não vale). Sem memória (aba anônima): lista vazia.
 */
const CHAVE = "emotion-loja-pedidos-v1";
const NO_MAXIMO = 10;
const DIAS = 7;

export type PedidoGuardado = { segredo: string; em: string; ref?: number };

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

/** Guarda (ou mantém) o link deste pedido; o mais novo fica primeiro. `ref`: o pedido da conta (para não pedir outro link). */
export function guardarPedido(segredo: string, ref?: number) {
  const lista = ler();
  const ja = lista.find((x) => x.segredo === segredo);
  if (ja) {
    if (ref !== undefined && ja.ref !== ref) gravar(lista.map((x) => (x.segredo === segredo ? { ...x, ref } : x)));
    return;
  }
  gravar([{ segredo, em: new Date().toISOString(), ...(ref !== undefined ? { ref } : {}) }, ...lista]);
}

/** O link não vale mais (venceu, ou a conta foi apagada): sai da lista. */
export function esquecerPedido(segredo: string) {
  gravar(ler().filter((x) => x.segredo !== segredo));
}
