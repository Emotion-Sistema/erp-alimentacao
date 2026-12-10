/**
 * Visitas do site (E25.7, decisão 0056, migração 0075). Contra PostgreSQL real, só contagens fictícias: permissão cargo
 * por cargo, o período (7, 30 ou 90 dias), as somas por página, origem, toque e dia, e os pedidos de orçamento do
 * período. Nenhum dado de pessoa.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { CARGOS, ErroDeRegra, pode, verMedicaoDoSite, type Ator } from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let hoje: string;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente");
  hoje = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE u.fuso_horario)::date, 'YYYY-MM-DD') AS d FROM site_unidade u`.execute(db)).rows[0]!.d;
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Soma direto na tabela (como o site soma pela função), num dia relativo a hoje. */
const somar = (diasAtras: number, tipo: "visita" | "clique", caminho: string, origem: string, alvo: string, n: number) =>
  sql`INSERT INTO site_medicao_dia (dia, tipo, caminho, origem, alvo, quantidade) VALUES (${hoje}::date - ${diasAtras}::int, ${tipo}, ${caminho}, ${origem}, ${alvo}, ${n})
      ON CONFLICT (dia, tipo, caminho, origem, alvo) DO UPDATE SET quantidade = site_medicao_dia.quantidade + excluded.quantidade`.execute(db);

describe("visitas do site (site.editar)", () => {
  it("cargo por cargo: só quem edita o site vê; período fora de 7, 30 ou 90 é recusado", async () => {
    for (const c of CARGOS) {
      const ator = await atorDoCargo(db, c);
      if (pode(c, "site.editar")) expect((await verMedicaoDoSite(db, ator, { dias: 7 })).dias, c).toBe(7);
      else expect((await erroDe(verMedicaoDoSite(db, ator, { dias: 7 }))).codigo, c).toBe("sem_permissao");
    }
    expect((await erroDe(verMedicaoDoSite(db, gerente, { dias: 15 }))).codigo).toBe("dados_invalidos");
    expect((await verMedicaoDoSite(db, gerente, {})).dias).toBe(30);
  });

  it("soma por página, origem, toque e dia, só dentro do período; conta os pedidos de orçamento do período", async () => {
    const antes7 = await verMedicaoDoSite(db, gerente, { dias: 7 });
    const antes30 = await verMedicaoDoSite(db, gerente, { dias: 30 });
    await somar(0, "visita", "/agenda", "busca", "", 5);
    await somar(1, "visita", "/agenda", "instagram", "", 2);
    await somar(20, "visita", "/agenda", "direto", "", 7); // fora dos 7 dias, dentro dos 30
    await somar(0, "clique", "/visite", "", "whatsapp", 3);
    const d7 = await verMedicaoDoSite(db, gerente, { dias: 7 });
    expect(d7.de <= d7.ate && d7.ate === hoje).toBe(true);
    expect(d7.porDia).toHaveLength(7);
    expect(d7.visitas - antes7.visitas).toBe(7);
    const agenda = (m: typeof d7) => m.paginas.find((p) => p.caminho === "/agenda")?.visitas ?? 0;
    expect(agenda(d7) - agenda(antes7)).toBe(7);
    const origem = (m: typeof d7, o: string) => m.origens.find((x) => x.origem === o)?.visitas ?? 0;
    expect(origem(d7, "busca") - origem(antes7, "busca")).toBe(5);
    expect(d7.origens.find((x) => x.origem === "busca")!.nome).toBe("Busca (Google e outros)");
    const zap = (m: typeof d7) => m.cliques.find((x) => x.alvo === "whatsapp")?.cliques ?? 0;
    expect(zap(d7) - zap(antes7)).toBe(3);
    expect(d7.porDia.at(-1)!.dia).toBe(hoje);
    const d30 = await verMedicaoDoSite(db, gerente, { dias: 30 });
    expect(agenda(d30) - agenda(antes30)).toBe(14);
    // Nada de dado de pessoa: só contagens e nomes de categoria.
    expect(JSON.stringify(d30)).not.toMatch(/"(id|ip|usuario|email|telefone|nome_do_cliente)"\s*:/);
    expect(d30.orcamentos.total).toBe(d30.orcamentos.porServico.reduce((s, x) => s + x.pedidos, 0));
  });
});
