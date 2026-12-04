const formato = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "medium",
  timeZone: "America/Sao_Paulo",
});

/** Data e hora no fuso de São Paulo (ou no fuso dado, o da unidade), no formato brasileiro. */
export function formatarDataHora(valor: string | Date, fuso?: string): string {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "";
  return fuso ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: fuso }).format(d) : formato.format(d);
}
