/**
 * Os avisos no celular NESTE aparelho (E28 parte 3, decisão 0071). O servidor não guarda o segredo do link do pedido, então
 * o aparelho guarda a ligação "inscrição (ref) -> link do pedido", para o toque no aviso abrir o pedido. Fica no cache dos
 * avisos do navegador (o service worker lê de lá; o localStorage ele não alcança).
 *
 * Segue a geração do aparelho (PR 353): a ligação de um pedido da CONTA leva a geração e sai com a conta ("Sair", "Sair
 * de todos", "Apagar a conta", sessão terminada por fora), junto com os avisos da conta que ainda estão na bandeja. A de
 * pedido de convidado fica (como o link dele em "Meu pedido").
 *
 * Revisão do PR 363, item 5: a cada saída da conta, a página também grava a geração NOVA no cache dos avisos
 * (`CAMINHO_DA_GERACAO`): o service worker não lê o localStorage, e só mostra o aviso de um pedido da conta se a ligação
 * dele ainda está aqui e é desta geração (um aviso atrasado depois do "Sair" aparece sem nome nem etapa).
 */
import { CACHE_DOS_AVISOS, CAMINHO_DA_GERACAO, caminhoDoAviso } from "@erp/dominio/loja-avisos";

/** `usada`: o aviso da senha deste link já saiu (ou não sai mais); a ligação fica só para o toque no aviso abrir o Acompanhe. */
type Ligacao = { url: string; daConta: boolean; g: string | null; em: string; usada?: boolean };

const VELHA_MS = 8 * 24 * 60 * 60 * 1000;
const temCache = () => typeof caches !== "undefined";
const abrir = () => caches.open(CACHE_DOS_AVISOS);
const urlDoPedido = (segredo: string) => `/pedido/${segredo}`;

async function ligacoes(): Promise<{ chave: Request; ref: string; l: Ligacao }[]> {
  if (!temCache()) return [];
  try {
    const c = await abrir();
    const saida: { chave: Request; ref: string; l: Ligacao }[] = [];
    for (const chave of await c.keys()) {
      if (new URL(chave.url).pathname === CAMINHO_DA_GERACAO) continue;
      const r = await c.match(chave);
      const l = (await r?.json().catch(() => null)) as Ligacao | null;
      const ref = new URL(chave.url).pathname.split("/").pop() ?? "";
      if (l && typeof l.url === "string") saida.push({ chave, ref, l });
    }
    return saida;
  } catch {
    return [];
  }
}

/** Guarda a ligação deste pedido com a inscrição (`g`: a geração da aba, no pedido da conta). */
export async function guardarLigacaoDoAviso(ref: string, segredo: string, o: { daConta: boolean; g: string }): Promise<void> {
  if (!temCache()) return;
  try {
    const l: Ligacao = { url: urlDoPedido(segredo), daConta: o.daConta, g: o.daConta ? o.g : null, em: new Date().toISOString() };
    const c = await abrir();
    // As de mais de 8 dias saem (o link vale no máximo 7 dias depois do "Pagar"; decisão 0068).
    for (const x of await ligacoes()) if (!(Date.parse(x.l.em) > Date.now() - VELHA_MS)) await c.delete(x.chave);
    await c.put(caminhoDoAviso(ref), new Response(JSON.stringify(l), { headers: { "content-type": "application/json" } }));
  } catch {
    /* sem cache: o toque no aviso abre "Meu pedido" */
  }
}

/** A inscrição deste aparelho para este pedido (nula: os avisos não estão ligados aqui). A da conta, só na mesma geração. */
export async function ligacaoDoAviso(segredo: string, geracao: string): Promise<string | null> {
  const url = urlDoPedido(segredo);
  const achada = (await ligacoes()).find((x) => x.l.url === url && (!x.l.daConta || x.l.g === geracao));
  return achada?.ref ?? null;
}

/** Os avisos deste pedido foram desligados neste aparelho: a ligação sai. */
export async function esquecerLigacaoDoAviso(segredo: string): Promise<void> {
  const url = urlDoPedido(segredo);
  try {
    const c = temCache() ? await abrir() : null;
    for (const x of await ligacoes()) if (x.l.url === url) await c?.delete(x.chave);
  } catch {
    /* nada guardado */
  }
}

/** A geração do aparelho subiu (a conta saiu): o service worker passa a recusar as ligações da conta de antes. */
export function marcarGeracaoDosAvisos(g: string): void {
  if (!temCache()) return;
  void (async () => {
    try {
      await (await abrir()).put(CAMINHO_DA_GERACAO, new Response(JSON.stringify({ g }), { headers: { "content-type": "application/json" } }));
    } catch {
      /* sem cache: nenhuma ligação guardada, nenhum aviso da conta com nome */
    }
  })();
}

/**
 * A conta saiu do aparelho: as ligações dos pedidos da conta saem, e os avisos dela que ainda estão na bandeja também
 * (o servidor já parou de mandar). `tudo`: a geração não subiu (a gravação falhou); pelo lado seguro, sai tudo. Não espera:
 * quem chama segue na hora.
 */
export function esquecerAvisosDaConta({ tudo = false }: { tudo?: boolean } = {}): void {
  void (async () => {
    try {
      if (temCache()) {
        const c = await abrir();
        for (const x of await ligacoes()) if (tudo || x.l.daConta) await c.delete(x.chave);
      }
      const reg = typeof navigator !== "undefined" && "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
      for (const n of (await reg?.getNotifications()) ?? []) if (tudo || (n.data as { conta?: unknown } | null)?.conta === true) n.close();
    } catch {
      /* sem cache nem service worker: nada guardado */
    }
  })();
}

// ---------------------------------------------------------------- o aviso da senha pelo Acompanhe (plano da senha, PR 10)
// A mesma ligação "inscrição -> link", com o link do Acompanhe sem conta (nunca da conta: não sai com ela). O toque no aviso
// abre o Acompanhe. As de mais de 8 dias saem na próxima gravação (o link do Acompanhe vale no máximo até a meia-noite).
const urlDoAcompanhe = (segredo: string) => `/acompanhe/${segredo}`;

export async function guardarLigacaoDaSenha(ref: string, segredo: string): Promise<void> {
  if (!temCache()) return;
  try {
    const l: Ligacao = { url: urlDoAcompanhe(segredo), daConta: false, g: null, em: new Date().toISOString() };
    const c = await abrir();
    for (const x of await ligacoes()) if (!(Date.parse(x.l.em) > Date.now() - VELHA_MS)) await c.delete(x.chave);
    await c.put(caminhoDoAviso(ref), new Response(JSON.stringify(l), { headers: { "content-type": "application/json" } }));
  } catch {
    /* sem cache: o toque no aviso abre "Meu pedido" */
  }
}

/** O aviso da senha está ligado neste aparelho para este link? (a ligação guardada e ainda não usada) */
export async function ligacaoDaSenha(segredo: string): Promise<string | null> {
  const url = urlDoAcompanhe(segredo);
  return (await ligacoes()).find((x) => x.l.url === url && !x.l.usada)?.ref ?? null;
}

/**
 * O pedido passou da espera (pronto, entregue, cancelado): o aviso da senha é um só (H21), então a ligação deste link fica
 * marcada como usada. Ela continua guardada para o toque no aviso (que pode chegar segundos depois) abrir o Acompanhe, mas a
 * página não diz mais "Aviso ligado" numa rodada nova (revisão do PR 684, L2).
 */
export async function marcarLigacaoDaSenhaUsada(segredo: string): Promise<void> {
  const url = urlDoAcompanhe(segredo);
  try {
    const c = temCache() ? await abrir() : null;
    for (const x of await ligacoes())
      if (x.l.url === url && !x.l.usada) await c?.put(x.chave, new Response(JSON.stringify({ ...x.l, usada: true }), { headers: { "content-type": "application/json" } }));
  } catch {
    /* sem cache: nada guardado */
  }
}

export async function esquecerLigacaoDaSenha(segredo: string): Promise<void> {
  const url = urlDoAcompanhe(segredo);
  try {
    const c = temCache() ? await abrir() : null;
    for (const x of await ligacoes()) if (x.l.url === url) await c?.delete(x.chave);
  } catch {
    /* nada guardado */
  }
}
