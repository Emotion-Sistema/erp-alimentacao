import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * A vitrine com a fonte REAL (`?fonte=servidor`; PR A3), na tela do totem (1080 x 1920, em pé): o descanso e o cardápio com a
 * foto que vem da rota do totem (`/api/totem/foto/<id>?v=<versão>`), a faixa da cozinha cheia com "Demora mais agora" no prato
 * de preparo longo e o atalho do almoço. As respostas do servidor são imitadas aqui (as regras de verdade estão nos testes com
 * o PostgreSQL: rotas-vitrine.teste.ts e totem-vitrine.teste.ts). Com FOTOS_TOTEM=<pasta>, guarda as fotos das telas.
 */
const VERSAO = "0123456789abcdef";
const WEBP = readFileSync(join(import.meta.dirname, "..", "public", "fotos", "strogonoff.webp"));
const PASTA = process.env.FOTOS_TOTEM;

const alergenicos = { conferido: true, contem: [] as string[], tracos: [] as string[], opcionais: [] as string[] };
const almoco = { id: 4, nome: "Prato do dia", ordem: 1 };
const lanches = { id: 5, nome: "Lanches", ordem: 2 };
const item = (id: number, nome: string, categoria: typeof almoco) => ({ id, nome, categoria, precoCentavos: 3290, situacao: "disponivel", voltaAs: null, escolhas: null, alergenicos });

async function abrirComVitrine(page: Page, { cozinhaCheia }: { cozinhaCheia: boolean }) {
  const fotosPedidas: string[] = [];
  await page.route("**/api/totem/**", async (r: Route) => {
    const u = new URL(r.request().url());
    const rota = u.pathname.replace("/api/totem/", "");
    if (rota === "cardapio")
      return r.fulfill({
        json: {
          agora: new Date(QUANDO.almoco).toISOString(),
          loja: { aberta: true, texto: "Aberta", pagamento: true },
          itens: [item(10, "Strogonoff de frango", almoco), item(11, "Cheddar", lanches)],
          nomesDosAlergenicos: {},
          vitrine: {
            cozinhaCheia,
            demoraMais: cozinhaCheia ? [10] : [],
            fotos: [{ produtoId: 10, versao: VERSAO }],
            atalhos: [{ titulo: "Strogonoff de frango", subtitulo: "Prato do dia", produtoId: 10 }],
            descanso: [10],
          },
        },
      });
    if (rota.startsWith("foto/")) {
      fotosPedidas.push(`${u.pathname}${u.search}`);
      return r.fulfill({ status: 200, body: WEBP, headers: { "content-type": "image/webp", "cache-control": "private, max-age=31536000, immutable" } });
    }
    return r.fulfill({ status: 404, json: { erro: "nao_encontrado", mensagem: "Não encontrado." } });
  });
  await page.clock.install({ time: new Date(QUANDO.almoco) });
  await page.goto("/?fonte=servidor");
  return fotosPedidas;
}

async function guardar(page: Page, nome: string) {
  if (!PASTA) return;
  mkdirSync(PASTA, { recursive: true });
  await page.clock.runFor(1_500);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(PASTA, `${nome}.png`) });
}

/** A foto carregou de verdade (o navegador decodificou o WebP), com o endereço da rota do totem. */
async function fotoCarregada(page: Page, seletor: string) {
  const img = page.locator(`${seletor} img[src="/api/totem/foto/10?v=${VERSAO}"]`).first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
}

test("descanso e cardápio com a foto da rota do totem, a cozinha cheia e o atalho do almoço (1080 x 1920)", async ({ page }) => {
  expect(page.viewportSize()).toEqual({ width: 1080, height: 1920 });
  const fotos = await abrirComVitrine(page, { cozinhaCheia: true });
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  await expect(page.getByText("Almoço – Conheça nossos pratos do dia")).toBeVisible();
  await fotoCarregada(page, ".totem");
  await guardar(page, "a3-01-descanso-com-foto");

  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
  // A faixa da cozinha cheia e o selo no prato de preparo longo (só nele).
  // Antes de revisar um pedido a fonte real ainda não tem a previsão: a frase sai sem o número (nunca "levando " vazio).
  await expect(page.getByRole("status").filter({ hasText: "Cozinha cheia agora: os pedidos estão levando mais tempo" })).toBeVisible();
  await expect(page.locator(".atalho").getByText("Demora mais agora")).toBeVisible();
  // O atalho do almoço, com a foto e o nome da categoria embaixo.
  const atalho = page.locator(".atalho");
  await expect(atalho.getByText("Hora do almoço")).toBeVisible();
  await expect(atalho.getByText("Strogonoff de frango")).toBeVisible();
  await expect(atalho.getByText("Prato do dia")).toBeVisible();
  await fotoCarregada(page, ".atalho");
  // O cartão do produto: a foto da rota; o produto sem foto fica com o símbolo da casa.
  await fotoCarregada(page, ".produto");
  const semFoto = page.locator(".produto").filter({ hasText: "Cheddar" });
  await expect(semFoto.locator(".sem-foto")).toBeVisible();
  await expect(semFoto.getByText("Demora mais agora")).toHaveCount(0);
  await guardar(page, "a3-02-cardapio-almoco-cozinha-cheia");
  // Só o endereço com a versão (o que o aparelho guarda para sempre).
  expect(fotos.length).toBeGreaterThan(0);
  expect(new Set(fotos)).toEqual(new Set([`/api/totem/foto/10?v=${VERSAO}`]));
});

test("cozinha livre: sem a faixa e sem o selo; o atalho continua", async ({ page }) => {
  await abrirComVitrine(page, { cozinhaCheia: false });
  await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
  await page.getByRole("button", { name: /^Comer aqui/ }).click();
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
  await expect(page.locator(".atalho").getByText("Strogonoff de frango")).toBeVisible();
  await expect(page.getByText("Cozinha cheia agora")).toHaveCount(0);
  await expect(page.getByText("Demora mais agora")).toHaveCount(0);
});
