/**
 * Histórico de pedidos (E15 parte 2; RC-17; decisão 0042, "Telas faltantes"): o que a página (servidor) e a lista (navegador)
 * usam juntas. Os filtros são os de antes e continuam no endereço (dá para guardar ou mandar o link); o domínio valida tudo
 * de novo. Nada aqui tem regra.
 */
import type { Situacao } from "@erp/interface";
import type { LinhaDoTempo, ResultadoDaBusca, SituacaoDoHistorico } from "@erp/dominio/pedidos";

/** Os filtros do endereço, os mesmos de antes (`situacao` é a aba). */
export const FILTROS_DO_HISTORICO = ["numero", "mesa", "atendente", "cozinha", "de", "ate", "horaDe", "horaAte", "cliente", "produto", "canal", "situacao", "valorDe", "valorAte"] as const;
/** Os que a gaveta "Mais filtros" escreve (os outros são as abas e os chips Canal, Atendente e Cozinha). */
export const FILTROS_DA_GAVETA = ["de", "ate", "numero", "cliente", "mesa", "produto", "horaDe", "horaAte", "valorDe", "valorAte"] as const;
export type FiltroDaGaveta = (typeof FILTROS_DA_GAVETA)[number];

/**
 * A lista lida no servidor. `completo`: a busca coube em até 200 pedidos (4 páginas do domínio), então a lista tem todos os
 * pedidos do período e dos filtros, de todas as situações: a tela conta e filtra cada aba e mostra 50 por página. Sem isso,
 * a lista é a da aba e da página pedidas, como antes (50, com `temMais`). `pagina` é a página do endereço (0 = a primeira) e
 * `hoje`, o dia de hoje no fuso da loja (AAAA-MM-DD).
 */
export type ListaLida = ResultadoDaBusca & { completo: boolean; pagina: number; hoje: string };

/** O pedido aberto na gaveta (`?pedido=`): a linha do tempo, a mensagem do domínio (ex.: "Pedido não encontrado.") ou a falha. */
export type PedidoLido = { id: string; linha: LinhaDoTempo | null; erro: string; falhou: boolean };

/** A cor da situação (sempre com a palavra): as mesmas cores dos selos de antes. */
export const SITUACAO_DO_PEDIDO: Readonly<Record<SituacaoDoHistorico, Situacao>> = {
  aberto: "info",
  entregue: "ok",
  fechado: "inativo",
  cancelado: "urgente",
};

const partes = (iso: string, fuso: string): Record<string, string> | null => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const opcoes = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" } as const;
  let f: Intl.DateTimeFormat;
  try {
    f = new Intl.DateTimeFormat("en-GB", { ...opcoes, timeZone: fuso });
  } catch {
    // Fuso que o navegador não conhece: mostra no de São Paulo (o da loja) em vez de quebrar a tela.
    f = new Intl.DateTimeFormat("en-GB", { ...opcoes, timeZone: "America/Sao_Paulo" });
  }
  return Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
};

/**
 * "07/12/2026, 21:21" (ou com os segundos) no fuso da loja. Montado à mão, peça por peça, para o texto do servidor e o do
 * navegador serem iguais (o formato pronto do Intl muda de uma versão para outra).
 */
export function quando(iso: string, fuso: string, segundos = false): string {
  const p = partes(iso, fuso);
  return p ? `${p.day}/${p.month}/${p.year}, ${p.hour}:${p.minute}${segundos ? `:${p.second}` : ""}` : "";
}

/** "21:21:19" no fuso da loja. */
export function hora(iso: string, fuso: string): string {
  const p = partes(iso, fuso);
  return p ? `${p.hour}:${p.minute}:${p.second}` : "";
}

/** "2026-12-07" vira "07/12/2026". */
export const dataBr = (d: string) => d.split("-").reverse().join("/");
