import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, semEstouroDeLargura, sql } from "./ajudas";
import { BANCO_DO_TOTEM } from "./playwright.config";
import { lerDados } from "./rodar-dados";

/**
 * Configurações, Totens, "Maquininhas dos totens" (decisão 0066, Totem T5-2b, H291 a H295; skill tela-da-gestao): o sócio liga
 * a maquininha (o número do terminal no Mercado Pago Point) a um totem pareado pela gaveta; o número fora do formato é recusado
 * com o porquê; trocar desliga a anterior; desligar pergunta antes; o histórico mostra quem ligou, quem desligou e quando; o
 * gerente (não sócio) não chega à seção e a API recusa (H292). Fotos nos 3 tamanhos, no claro e no escuro. Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });

const PASTA = join(import.meta.dirname, "..", "test-results", "telas-totens-maquininha");
const s = Math.random().toString(36).slice(2, 6).toUpperCase();
const bloco = (page: Page) => page.getByTestId("bloco-maquininhas");

async function foto(page: Page, nome: string) {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`) });
}

/** Cadastra e pareia um totem pela gaveta e pelo aparelho (papel erp_totem), como o teste dos totens. */
async function totemPareado(page: Page, nome: string): Promise<number> {
  await page.getByTestId("parear-totem").click();
  const gaveta = page.getByTestId("gaveta-totem");
  await gaveta.getByTestId("nome-do-totem").fill(nome);
  await gaveta.getByTestId("gerar-codigo-do-totem").click();
  const codigo = (await gaveta.getByTestId("codigo-do-totem-texto").textContent())!.trim();
  await gaveta.getByRole("button", { name: "Pronto" }).click();
  const t: { id: number } = lerDados("totens-dados.ts", ["parear", codigo], { DATABASE_URL: BANCO_DO_TOTEM });
  await page.reload();
  return t.id;
}

test("sócio: liga a maquininha pelo número do Mercado Pago, troca, desliga com confirmação e vê o histórico", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens");
  await expect(bloco(page).getByRole("heading", { name: "Maquininhas dos totens" })).toBeVisible();
  const id = await totemPareado(page, `Totem da maquininha ${s}`);
  const item = page.getByTestId(`maquininha-${id}`);
  await expect(item).toContainText("Sem maquininha");
  await expect(item).toContainText("Este totem aceita só Pix.");

  // Número fora do formato: o aviso com o exemplo, nada gravado.
  await item.getByTestId(`ligar-maquininha-${id}`).click();
  const gaveta = page.getByTestId("gaveta-maquininha");
  await janelaEmGaveta(page, gaveta);
  await expect(gaveta.getByTestId("salvar-maquininha")).toHaveClass(/erp-botao--primario/);
  await gaveta.getByTestId("numero-da-maquininha").fill("POINT-123");
  await gaveta.getByTestId("salvar-maquininha").click();
  await expect(gaveta.getByRole("alert")).toContainText("NEWLAND_N950__N950NCB123456789");
  await foto(page, "computador-gaveta-erro-claro");
  expect(consultar(`SELECT count(*) FROM totem_terminal WHERE totem_id = ${id}`)).toBe("0");
  // Em minúsculas, com espaço: vira o formato guardado.
  const primeira = `NEWLAND_N950__N950NCB${s}1`;
  await gaveta.getByTestId("numero-da-maquininha").fill(` ${primeira.toLowerCase()} `);
  await gaveta.getByTestId("salvar-maquininha").click();
  // Revisar antes de ligar (o número que vai valer); Voltar não grava nada.
  await expect(gaveta.getByTestId("revisar-maquininha")).toContainText(`Ligar a maquininha ${primeira} ao Totem da maquininha ${s}`);
  await expect(gaveta.getByTestId("confirmar-maquininha")).toHaveClass(/erp-botao--primario/);
  await foto(page, "computador-gaveta-revisar-claro");
  await gaveta.getByTestId("voltar-maquininha").click();
  await expect(gaveta.getByTestId("revisar-maquininha")).toHaveCount(0);
  expect(consultar(`SELECT count(*) FROM totem_terminal WHERE totem_id = ${id}`)).toBe("0");
  await gaveta.getByTestId("salvar-maquininha").click();
  await gaveta.getByTestId("confirmar-maquininha").click();
  await expect(gaveta).toHaveCount(0);
  await expect(bloco(page)).toContainText(`A maquininha ${primeira} foi ligada a Totem da maquininha ${s}.`);
  await expect(item).toContainText("Maquininha ligada");
  await expect(page.getByTestId(`maquininha-agora-${id}`)).toContainText(primeira);
  await expect(page.getByTestId(`maquininha-agora-${id}`)).toContainText("ligada por");

  // Trocar: a anterior é desligada (o histórico guarda as duas).
  const segunda = `PAX_A910__SN${s}2`;
  await item.getByTestId(`ligar-maquininha-${id}`).click();
  await expect(gaveta).toContainText(`Hoje: ${primeira}`);
  await gaveta.getByTestId("numero-da-maquininha").fill(segunda);
  await gaveta.getByTestId("salvar-maquininha").click();
  await expect(gaveta.getByTestId("revisar-maquininha")).toContainText(`A maquininha de agora (${primeira}) será desligada deste totem.`);
  await gaveta.getByTestId("confirmar-maquininha").click();
  await expect(page.getByTestId(`maquininha-agora-${id}`)).toContainText(segunda);
  const historico = page.getByTestId(`historico-maquininha-${id}`);
  await historico.locator("summary").click();
  await expect(historico).toContainText("Histórico da maquininha (2)");
  await expect(historico).toContainText(`${primeira}: ligada por`);
  await expect(historico).toContainText("desligada por");
  await foto(page, "computador-historico-claro");

  // Desligar pergunta antes; Cancelar não muda nada; confirmar desliga.
  await item.getByTestId(`desligar-maquininha-${id}`).click();
  await expect(item).toContainText("O totem passa a aceitar só Pix");
  await expect(item).toContainText("pagamento aberto agora");
  await item.getByRole("button", { name: "Cancelar" }).click();
  await expect(item).toContainText("Maquininha ligada");
  await item.getByTestId(`desligar-maquininha-${id}`).click();
  await item.getByTestId("confirmar-desligar-maquininha").click();
  await expect(bloco(page)).toContainText(`A maquininha de Totem da maquininha ${s} foi desligada.`);
  await expect(item).toContainText("Sem maquininha");
  expect(consultar(`SELECT count(*) FROM totem_terminal WHERE totem_id = ${id} AND desligado_em IS NOT NULL AND desligado_por IS NOT NULL`)).toBe("2");
  await semEstouroDeLargura(page);

  // A maquininha ligada a outro totem não liga neste (uma por vez).
  const outro = await totemPareado(page, `Totem do lado ${s}`);
  await page.getByTestId(`ligar-maquininha-${outro}`).click();
  await gaveta.getByTestId("numero-da-maquininha").fill(segunda);
  await gaveta.getByTestId("salvar-maquininha").click();
  await gaveta.getByTestId("confirmar-maquininha").click();
  await expect(page.getByTestId(`maquininha-agora-${outro}`)).toContainText(segunda);
  await page.getByTestId(`ligar-maquininha-${id}`).click();
  await gaveta.getByTestId("numero-da-maquininha").fill(segunda);
  await gaveta.getByTestId("salvar-maquininha").click();
  await gaveta.getByTestId("confirmar-maquininha").click();
  await expect(gaveta.getByRole("alert")).toContainText("já está ligada a outro totem");
  await page.keyboard.press("Escape");
});

test("a ligação de outro provedor aparece marcada só quando o servidor tem provedor; sem provedor, só o aviso do cartão desligado", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens");
  const id = await totemPareado(page, `Totem de outro provedor ${s}`);
  // Uma ligação feita com outra adquirente (gravada direto: o servidor de teste só tem o simulador).
  const terminal = `PAX_A910__OUTRO${s}`;
  sql(`INSERT INTO totem_terminal (totem_id, provedor, terminal, ligado_por) SELECT ${id}, 'outra_adquirente', '${terminal}', id FROM usuario WHERE login = 'gerente.geral'`);
  await page.reload();
  await expect(page.getByTestId(`maquininha-agora-${id}`)).toContainText("De outro provedor (outra_adquirente).");
  const historico = page.getByTestId(`historico-maquininha-${id}`);
  await historico.locator("summary").click();
  await expect(historico).toContainText(`${terminal} (De outro provedor (outra_adquirente).)`);
  // O servidor sem provedor (a resposta da leitura trocada só neste teste): nenhuma ligação marcada, só o aviso.
  await page.route("**/api/totens/maquininhas", async (rota) => {
    const r = await rota.fetch();
    await rota.fulfill({ response: r, json: { ...(await r.json()), cartaoLigado: false, provedor: null } });
  });
  await page.reload();
  await expect(page.getByTestId("cartao-desligado")).toBeVisible();
  await expect(page.getByTestId(`maquininha-agora-${id}`)).toContainText(terminal);
  await expect(bloco(page)).not.toContainText("De outro provedor");
  await page.unroute("**/api/totens/maquininhas");
  sql(`UPDATE totem_terminal SET desligado_por = ligado_por WHERE totem_id = ${id} AND desligado_em IS NULL`);
});

test("gerente (não sócio): a API das maquininhas recusa (a mesma ação dos totens, H292)", async ({ page }) => {
  await entrar(page, "gerente");
  expect((await page.request.get("/api/totens/maquininhas")).status()).toBe(403);
  expect((await page.request.post("/api/totens/1/maquininha", { data: { terminal: "NEWLAND_N950__N950NCB123456789" } })).status()).toBe(403);
  expect((await page.request.post("/api/totens/1/maquininha/desligar", { data: {} })).status()).toBe(403);
});

test("fotos: celular, tablet e computador, no claro e no escuro (a gaveta vira folha de baixo no celular)", async ({ page }) => {
  await entrar(page, "dono", true);
  try {
    for (const tema of ["claro", "escuro"] as const) {
      sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'dono'`);
      for (const tam of [
        { nome: "celular", width: 390, height: 844 },
        { nome: "tablet", width: 1280, height: 800 },
        { nome: "computador", width: 1440, height: 900 },
      ]) {
        await page.setViewportSize({ width: tam.width, height: tam.height });
        await page.goto("/configuracoes?secao=totens");
        await expect(page.getByTestId("lista-de-maquininhas")).toBeVisible();
        await bloco(page).scrollIntoViewIfNeeded();
        await semEstouroDeLargura(page);
        await foto(page, `${tam.nome}-maquininhas-${tema}`);
        await page.getByRole("button", { name: /Ligar maquininha|Trocar maquininha/ }).first().click();
        const gaveta = page.getByTestId("gaveta-maquininha");
        await janelaEmGaveta(page, gaveta);
        await semEstouroDeLargura(page);
        await foto(page, `${tam.nome}-gaveta-${tema}`);
        await page.keyboard.press("Escape");
        await expect(gaveta).toHaveCount(0);
      }
    }
  } finally {
    sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'dono'`);
  }
});
