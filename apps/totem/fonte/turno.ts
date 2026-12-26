/**
 * O turno do dia e o título do descanso (os mesmos textos do site, apps/site/app/conteudo.ts), para a fonte de exemplo e para
 * a real: a real não depende do arquivo de exemplo, que um dia pode sair.
 */
import type { Turno } from "./tipos";

/** Turno pelo relógio: manhã antes das 11h, almoço até 14h30, tarde até 18h, noite depois (como o protótipo). */
export function turnoDoRelogio(d: Date): Turno {
  const m = d.getHours() * 60 + d.getMinutes();
  return m < 660 ? "manha" : m < 870 ? "almoco" : m < 1080 ? "tarde" : "noite";
}

export const TITULO_DO_TURNO: Record<Turno, string> = {
  manha: "Manhã – Conheça nossos cafés e salgados",
  almoco: "Almoço – Conheça nossos pratos do dia",
  tarde: "Tarde – Conheça nossos cafés e doces",
  noite: "Noite – Conheça nossos hambúrgueres e porções",
};
