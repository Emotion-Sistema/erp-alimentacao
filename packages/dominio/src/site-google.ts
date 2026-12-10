/**
 * Lembrete "atualize também no Google" (S4, E25.5, decisão 0054). O Perfil da Empresa no Google é cuidado à mão pelo
 * responsável (não há ligação automática: não prometemos integração que não exercitamos, RC-07 S4). Quando muda o
 * horário da loja, uma data especial (feriado) ou o nome, o endereço e os contatos publicados no site, o sino de quem
 * cuida do site (sócios e administrador) recebe o lembrete com o texto pronto para copiar.
 */
import type { Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import { CARGOS, pode, type Cargo } from "./permissoes";

const NOMES_DOS_DIAS = ["", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

/** Quem recebe o lembrete: quem publica o site (é quem cuida da presença da casa na internet). */
const QUEM_CUIDA_DO_GOOGLE: readonly Cargo[] = CARGOS.filter((c) => pode(c, "site.publicar"));

/** "Seg fechado; Ter 10:00 às 23:30; ..." (dia 1 = segunda, como no cadastro). */
export function textoDaSemana(dias: readonly { dia: number; aberta: boolean; abre: string | null; fecha: string | null }[]): string {
  return [...dias]
    .sort((a, b) => a.dia - b.dia)
    .map((d) => `${NOMES_DOS_DIAS[d.dia] ?? d.dia} ${d.aberta && d.abre && d.fecha ? `${d.abre.slice(0, 5)} às ${d.fecha.slice(0, 5)}` : "fechado"}`)
    .join("; ");
}

/** "2026-12-25" vira "25/12/2026". */
export const dataBrasileira = (d: string) => d.split("-").reverse().join("/");

/** Grava o lembrete no sino (na mesma transação da mudança). `dados`: de onde veio (ex.: a publicação do site). */
export async function lembrarDoGoogle(db: Banco, unidadeId: number, oQueMudou: string, dados?: Record<string, unknown>): Promise<void> {
  await criarAlerta(db, {
    ...(dados ? { dados } : {}),
    unidadeId,
    paraCargos: QUEM_CUIDA_DO_GOOGLE,
    tipo: "site.google",
    texto: `Atualize também o Perfil da Empresa no Google. ${oQueMudou}`,
    prioridade: "normal",
  });
}
