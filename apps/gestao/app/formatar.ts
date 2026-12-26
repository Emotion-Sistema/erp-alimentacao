import { reais } from "@erp/dominio/caixa";

/**
 * Data, hora e valor de campo num lugar só (faxina, item 23). Sempre no fuso da loja (São Paulo), nunca no do aparelho:
 * um tablet com o fuso errado mostra a hora certa, igual em todas as telas.
 */
export const FUSO_DA_LOJA = "America/Sao_Paulo";

const formato = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: FUSO_DA_LOJA,
});

/** Data e hora no fuso de São Paulo (ou no fuso dado, o da unidade), no formato brasileiro. */
export function formatarDataHora(valor: string | Date, fuso?: string): string {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "";
  return fuso ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: fuso }).format(d) : formato.format(d);
}

/** "14:05", na hora da loja. */
export const horaNaLoja = (valor: string | Date) => new Date(valor).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: FUSO_DA_LOJA });

/** "26/12, 14:05", na hora da loja. */
export const diaEHoraNaLoja = (valor: string | Date) =>
  new Date(valor).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: FUSO_DA_LOJA });

/** Hoje na loja, "2026-12-26" (o formato dos campos de data). */
export const hojeNaLoja = (): string => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: FUSO_DA_LOJA }).format(new Date());

/** O mês de agora na loja, "2026-12". */
export const mesNaLoja = (): string => hojeNaLoja().slice(0, 7);

/** 1250 vira "12,50": o valor em reais para pôr num campo (sem o "R$"). */
export const reaisNoCampo = (centavos: number) => reais(centavos).replace("R$ ", "");
