/**
 * O que o site recebe do banco (E25.2, RC-07 critério 3), contra PostgreSQL real e com o papel
 * erp_site, como em produção: nada de custo, saldo, quantidade, id interno, funcionário ou cliente;
 * preço só com a chave da página ligada. Só dados fictícios (semente).
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ligarPapelDoSite, sql, type Banco } from "@erp/banco";
import { atualizarVitrine, mudarPrecoNoSite, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";

let db: Banco;
let gerente: Ator;
let ler: () => Promise<unknown>;

/** Campos e palavras que nunca podem chegar ao site. */
const PROIBIDO = /"(id|[a-z_]*_id|[a-z]*Id|custo[a-zA-Z_]*|saldo|quantidade|porcoes|usuario|funcionario|cliente|login|senha|email|telefone|cpf|por)"\s*:/;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  await atualizarVitrine(db);
  const url = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
  process.env.DATABASE_URL_SITE = await ligarPapelDoSite(url, randomBytes(18).toString("hex"));
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
  const m = await import("../app/_partes/vitrine");
  ler = async () => {
    const v = await m.lerVitrine();
    // Os Maps de preço viram objetos para conferir o texto inteiro.
    return v && { ...v, precos: Object.fromEntries(Object.entries(v.precos).map(([k, mapa]) => [k, Object.fromEntries(mapa)])) };
  };
});
afterAll(async () => {
  for (const pagina of ["inicio", "cardapio", "produto"]) await mudarPrecoNoSite(db, gerente, { pagina, ligado: false });
  await db.destroy();
});

describe("o que o site recebe", () => {
  it("lê como erp_site e não recebe nenhum campo proibido", async () => {
    const quem = (await sql<{ u: string }>`SELECT current_user AS u`.execute(db)).rows[0]!.u;
    expect(quem).not.toBe("erp_site");
    const v = (await ler()) as { produtos: unknown[]; categorias: unknown[] };
    expect(v).toBeTruthy();
    expect(v.produtos.length).toBeGreaterThan(0);
    expect(v.categorias.length).toBeGreaterThan(0);
    expect(JSON.stringify(v)).not.toMatch(PROIBIDO);
  });

  it("preço só aparece com a chave da página ligada", async () => {
    for (const pagina of ["inicio", "cardapio", "produto"]) await mudarPrecoNoSite(db, gerente, { pagina, ligado: false });
    let v = (await ler()) as { precos: Record<string, Record<string, unknown>> };
    expect(Object.values(v.precos).every((m) => Object.keys(m).length === 0)).toBe(true);
    await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: true });
    v = (await ler()) as { precos: Record<string, Record<string, unknown>> };
    expect(Object.keys(v.precos.produto!).length).toBeGreaterThan(0);
    expect(Object.keys(v.precos.cardapio!)).toEqual([]);
    expect(Object.keys(v.precos.inicio!)).toEqual([]);
    expect(JSON.stringify(v)).not.toMatch(PROIBIDO);
  });
});
