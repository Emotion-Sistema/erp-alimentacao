import { mkdirSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Fotos dos produtos no cardápio da loja online (ideia 27 do cliente, 23/12/2026; decisão 0051 H13 revista), no tamanho de
 * celular (390). Antes: o cardápio como sempre foi, sem foto. Depois de a gerência pôr a foto do X-Bacon (pela API da
 * gestão, o mesmo caminho da tela de produtos): o X-Bacon com a foto pequena e o selo "Imagem ilustrativa"; o Refrigerante
 * lata, sem foto, exatamente como antes (mesma altura, sem imagem nem espaço vazio). No fim, a foto é tirada e some da
 * loja. As fotos da tela ficam em CAPTURAS_LOJA_FOTOS (padrão test-results/loja-fotos). A imagem é gerada aqui (nunca foto
 * de verdade).
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 390, height: 844 } });

const PASTA = process.env.CAPTURAS_LOJA_FOTOS ?? "test-results/loja-fotos";
const COM_FOTO = "X-Bacon";
const SEM_FOTO = "Refrigerante lata";

/** PNG de 600 x 600 desenhado aqui: um "prato" claro com um círculo escuro no meio, sobre um fundo alaranjado. */
function png(): Buffer {
  const L = 600;
  const bloco = (tipo: string, dados: Buffer) => {
    const t = Buffer.from(tipo, "ascii");
    const tam = Buffer.alloc(4);
    tam.writeUInt32BE(dados.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
    return Buffer.concat([tam, t, dados, crc]);
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(L, 0);
  cab.writeUInt32BE(L, 4);
  cab[8] = 8;
  cab[9] = 2;
  const linhas: Buffer[] = [];
  for (let y = 0; y < L; y++) {
    const linha = Buffer.alloc(1 + L * 3);
    for (let x = 0; x < L; x++) {
      const d = Math.hypot(x - L / 2, y - L / 2);
      const cor: [number, number, number] = d < 140 ? [110, 52, 24] : d < 230 ? [245, 232, 210] : [230 - y / 8, 130 - x / 12, 40];
      linha.set(cor.map((c) => Math.max(0, Math.round(c))), 1 + x * 3);
    }
    linhas.push(linha);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco("IHDR", cab), bloco("IDAT", deflateSync(Buffer.concat(linhas))), bloco("IEND", Buffer.alloc(0))]);
}

const idDe = (nome: string) => Number(consultar(`SELECT id FROM produto WHERE nome = '${nome}' AND ativo`));
const fotosAtivas = () => consultar(`SELECT count(*) FROM produto_foto f JOIN produto p ON p.id = f.produto_id WHERE f.ativa AND p.nome IN ('${COM_FOTO}', '${SEM_FOTO}')`);
const linha = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });
const encerrarPausasDoDelivery = () =>
  sql(`UPDATE pausa_venda SET encerrada_em = now(), encerrada_por = (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE encerrada_em IS NULL AND canal = 'delivery'`);

async function abrirCardapio(page: Page) {
  await page.goto(URL_LOJA + "/cardapio");
  await expect(page.getByRole("heading", { level: 1, name: "Cardápio" })).toBeVisible();
  await expect(linha(page, COM_FOTO)).toBeVisible();
  await expect(linha(page, SEM_FOTO)).toBeVisible();
}

/** Foto da tela do celular, com o X-Bacon à vista (o Refrigerante lata logo abaixo, na mesma lista). */
async function fotografar(page: Page, nome: string) {
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: `${PASTA}/${nome}.png` });
}

test.beforeAll(() => {
  abrirLojaParaOTeste();
  encerrarPausasDoDelivery();
});
test.afterAll(() => {
  // Se o teste parou no meio, a foto não fica para os outros testes (nada se apaga: só fica inativa, como o "Tirar foto").
  sql(`UPDATE produto_foto SET ativa = false, atualizado_em = now() WHERE ativa AND produto_id IN (SELECT id FROM produto WHERE nome = '${COM_FOTO}')`);
  voltarHorarioDaLoja();
});

test("cardápio da loja no celular: o produto com foto mostra a foto pequena com o selo; o sem foto fica como era", async ({ page }) => {
  expect(fotosAtivas()).toBe("0");
  const bacon = idDe(COM_FOTO);
  const refri = idDe(SEM_FOTO);

  // Antes: nenhum dos dois tem foto. Nada de imagem, de selo ou de espaço reservado.
  await abrirCardapio(page);
  for (const nome of [COM_FOTO, SEM_FOTO]) {
    await expect(linha(page, nome).locator("img")).toHaveCount(0);
    await expect(linha(page, nome).getByTestId("foto-do-produto")).toHaveCount(0);
    await expect(linha(page, nome)).not.toContainText("Imagem ilustrativa");
  }
  const alturaAntes = (await linha(page, SEM_FOTO).boundingBox())!.height;
  const textoAntes = (await linha(page, SEM_FOTO).boundingBox())!;
  await linha(page, COM_FOTO).scrollIntoViewIfNeeded();
  await fotografar(page, "celular-antes-sem-foto");

  // A gerência põe a foto do X-Bacon (o servidor refaz a imagem em WebP).
  await entrar(page, "gerente");
  const envio = await page.request.post("/api/cadastros/produtos/foto", { data: { produtoId: bacon, arquivo: png().toString("base64") } });
  expect(envio.status()).toBe(201);

  // Depois: o X-Bacon com a foto (96 x 96, só carrega perto de aparecer, com o nome como texto alternativo) e o selo.
  await abrirCardapio(page);
  const foto = linha(page, COM_FOTO).getByRole("img", { name: COM_FOTO });
  await expect(foto).toHaveAttribute("width", "96");
  await expect(foto).toHaveAttribute("height", "96");
  await expect(foto).toHaveAttribute("loading", "lazy");
  await expect(foto).toHaveAttribute("src", new RegExp(`^/api/loja/foto/${bacon}\\?v=[0-9a-f]{16}$`));
  await linha(page, COM_FOTO).scrollIntoViewIfNeeded();
  await expect.poll(() => foto.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  const caixa = (await foto.boundingBox())!;
  expect([Math.round(caixa.width), Math.round(caixa.height)]).toEqual([96, 96]);
  await expect(linha(page, COM_FOTO).getByText("Imagem ilustrativa", { exact: true })).toBeVisible();
  // O selo cabe inteiro dentro da foto.
  const selo = (await linha(page, COM_FOTO).getByText("Imagem ilustrativa", { exact: true }).boundingBox())!;
  expect(selo.x + selo.width).toBeLessThanOrEqual(caixa.x + caixa.width + 0.5);
  // O nome, o preço e o botão continuam na linha.
  await expect(linha(page, COM_FOTO)).toContainText("R$ 32,90");
  await expect(linha(page, COM_FOTO).getByRole("button", { name: `Adicionar ${COM_FOTO}` })).toBeVisible();

  // O Refrigerante lata, sem foto: exatamente como antes (sem imagem, sem selo, mesma altura e mesmo lugar do texto).
  await expect(linha(page, SEM_FOTO).locator("img")).toHaveCount(0);
  await expect(linha(page, SEM_FOTO).getByTestId("foto-do-produto")).toHaveCount(0);
  await expect(linha(page, SEM_FOTO)).not.toContainText("Imagem ilustrativa");
  const depois = (await linha(page, SEM_FOTO).boundingBox())!;
  expect(depois.height).toBe(alturaAntes);
  expect([depois.x, depois.width]).toEqual([textoAntes.x, textoAntes.width]);
  await semEstouroDeLargura(page);
  await fotografar(page, "celular-depois-com-foto");

  // A rota da foto: o WebP do X-Bacon; o Refrigerante (sem foto) responde 404.
  const src = (await foto.getAttribute("src"))!;
  const r = await page.request.get(URL_LOJA + src);
  expect(r.status()).toBe(200);
  expect(r.headers()["content-type"]).toBe("image/webp");
  expect((await page.request.get(`${URL_LOJA}/api/loja/foto/${refri}`)).status()).toBe(404);

  // No escuro do aparelho, o selo segue o tema (sem cor fixa).
  await page.emulateMedia({ colorScheme: "dark" });
  await linha(page, COM_FOTO).scrollIntoViewIfNeeded();
  await fotografar(page, "celular-depois-com-foto-escuro");
  await page.emulateMedia({ colorScheme: "light" });

  // A gerência tira a foto: some da loja, e o endereço antigo responde 404.
  const tirar = await page.request.post("/api/cadastros/produtos/foto/tirar", { data: { produtoId: bacon } });
  expect(tirar.status()).toBe(200);
  await abrirCardapio(page);
  await expect(linha(page, COM_FOTO).locator("img")).toHaveCount(0);
  await expect(linha(page, COM_FOTO).getByTestId("foto-do-produto")).toHaveCount(0);
  expect((await page.request.get(URL_LOJA + src)).status()).toBe(404);
});
