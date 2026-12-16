/**
 * Equipe no site (E25.6, decisão 0055), contra PostgreSQL real com o papel erp_site, como em produção: Quem somos mostra
 * só quem tem a autorização de imagem valendo, com o que a pessoa autorizou (nome de exibição, função e foto); a foto
 * sai com cache de no máximo 1 hora; desligou ou retirou, o cartão e a foto saem na hora. Só pessoas fictícias.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { cpfFicticio, criarUsuario, desligarUsuario, registrarAutorizacaoDaEquipe, retirarAutorizacaoDaEquipe, verEquipeDoSite, type Ator } from "@erp/dominio";
import { atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { URL_MORTA, prepararSite } from "./apoio-site";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));

let db: Banco;
let urlDoSite: string;
let adm: Ator;
let socio: Ator;
const marca = randomUUID().slice(0, 6).replace(/[0-9]/g, (c) => "abcdefghij"[Number(c)]!);

async function fecharConexoes() {
  const p = (globalThis as { __vitrine?: { pools: Record<"dados" | "fotos" | "previa", { end: () => Promise<void> }> | null } }).__vitrine?.pools;
  if (p) await Promise.all([p.dados.end(), p.fotos.end(), p.previa.end()].map((x) => x.catch(() => undefined)));
}
async function carregar() {
  await fecharConexoes();
  vi.resetModules();
  delete (globalThis as { __vitrine?: unknown }).__vitrine;
  delete (globalThis as { __conteudoDoSite?: unknown }).__conteudoDoSite;
  const quemSomos = (await import("../app/quem-somos/page")).default;
  const foto = (await import("../app/equipe-foto/[codigo]/route")).GET;
  const conteudo = await import("../app/_partes/conteudo-do-site");
  return {
    quemSomos: async () => renderToStaticMarkup(await quemSomos()),
    foto: (codigo: string, cabecalhos: Record<string, string> = {}) => foto(new Request(`http://site.teste/equipe-foto/${codigo}`, { headers: cabecalhos }), { params: Promise.resolve({ codigo }) }),
    lerConteudoDoSite: conteudo.lerConteudoDoSite,
  };
}

/** Uma pessoa fictícia com autorização registrada; devolve o id e o código da foto. */
/** Fotos fictícias: as que vieram com o site (uma diferente por pessoa; nada de rosto real). */
const fotoDaCasa = (arquivo: string) => readFileSync(join(import.meta.dirname, "..", "public", "fotos", `${arquivo}.webp`)).toString("base64");

async function pessoaNoSite(nomeExibicao: string, funcao: string, arquivo: string): Promise<{ id: number; codigo: string }> {
  const unidadeId = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
  const login = `site.equipe.${marca}.${nomeExibicao.toLowerCase().replace(/[^a-z]/g, "")}`;
  const { id } = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa Ficticia ${nomeExibicao} Sobrenome`, login, senha: "uma-senha-longa-de-teste", cargo: "atendente", unidadeId });
  const foto = fotoDaCasa(arquivo);
  const hoje = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE u.fuso_horario)::date, 'YYYY-MM-DD') AS d FROM site_unidade u`.execute(db)).rows[0]!.d;
  const modeloVersao = (await verEquipeDoSite(db, socio)).modelo.versao;
  await registrarAutorizacaoDaEquipe(db, socio, { usuarioId: id, nomeExibicao, funcao, assinadaEm: hoje, confirmo: true, modeloVersao, foto });
  const codigo = (await sql<{ codigo: string }>`SELECT f.codigo FROM equipe_autorizacao a JOIN equipe_foto f ON f.id = a.foto_id WHERE a.usuario_id = ${id} ORDER BY a.id DESC LIMIT 1`.execute(db)).rows[0]!.codigo;
  return { id, codigo };
}

beforeAll(async () => {
  ({ db, urlDoSite } = await prepararSite());
  adm = await atorDoCargo(db, "administrador");
  socio = await atorDoCargo(db, "dono");
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
  process.env.DATABASE_URL_SITE = urlDoSite;
});
afterAll(async () => {
  await fecharConexoes();
  await db.destroy();
});

describe("Nossa equipe em Quem somos", () => {
  it("mostra só o que a pessoa autorizou; a foto sai com cache de 1 hora; desligou, cartão e foto saem na hora", async () => {
    const ana = await pessoaNoSite(`Ana${marca}`, "Cozinheira", "cappuccino");
    let s = await carregar();
    const html = await s.quemSomos();
    expect(html).toContain('data-testid="nossa-equipe"');
    expect(html).toContain(`Ana${marca}`);
    expect(html).toContain("Cozinheira");
    expect(html).toContain(`/equipe-foto/${ana.codigo}`);
    // Nada do cadastro: nome completo, sobrenome, login (o cargo do sistema não está em nenhum campo do site; a função é a
    // que a pessoa autorizou, e outras pessoas fictícias podem ter "Atendente").
    expect(html).not.toMatch(new RegExp(`Pessoa Ficticia|Sobrenome|site\\.equipe\\.${marca}`, "i"));
    const lido = (await s.lerConteudoDoSite())!;
    expect(JSON.stringify(lido.equipe)).not.toMatch(/"(id|[a-z_]*_id|usuario|login|cargo|por|em)"\s*:/);
    const r = await s.foto(ana.codigo);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/webp");
    expect(r.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await s.foto(ana.codigo, { "if-none-match": `"${ana.codigo}"` })).status).toBe(304);

    await desligarUsuario(db, adm, ana.id);
    s = await carregar();
    expect(await s.quemSomos()).not.toContain(`Ana${marca}`);
    expect((await s.foto(ana.codigo)).status).toBe(404);
    // Nem com o ETag antigo (a conferência é feita antes do 304).
    expect((await s.foto(ana.codigo, { "if-none-match": `"${ana.codigo}"` })).status).toBe(404);
  });

  it("retirou a autorização: some do site e a foto deixa de sair no pedido seguinte (sem memória no site)", async () => {
    const bia = await pessoaNoSite(`Bia${marca}`, "Barista", "cafe-2");
    const s = await carregar();
    expect((await s.foto(bia.codigo)).status).toBe(200);
    await retirarAutorizacaoDaEquipe(db, socio, { usuarioId: bia.id, motivo: "pessoa" });
    // O mesmo site carregado (sem recarregar os módulos): a foto já não sai.
    expect((await s.foto(bia.codigo)).status).toBe(404);
    expect(await (await carregar()).quemSomos()).not.toContain(`Bia${marca}`);
  });

  it("endereço estranho não chega ao banco (404); banco fora: 503 sem guardar", async () => {
    let s = await carregar();
    for (const c of ["..", "0".repeat(19), "0".repeat(21), "G".repeat(20), "a/b"]) expect((await s.foto(c)).status, c).toBe(404);
    process.env.DATABASE_URL_SITE = URL_MORTA;
    try {
      s = await carregar();
      const r = await s.foto("0".repeat(20));
      expect(r.status).toBe(503);
      expect(r.headers.get("cache-control")).toBe("no-store");
    } finally {
      process.env.DATABASE_URL_SITE = urlDoSite;
    }
  });
});
