import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { lerDados } from "./rodar-dados";

/**
 * Configurações, Totens e TVs, tela "TVs de produtos (pendrive)" (E34; decisão 0080; skill tela-da-gestao): o
 * sócio escolhe três produtos fictícios (com fotos desenhadas no teste), põe a ordem, faz o vídeo NESTE navegador e baixa o
 * MP4. O arquivo é conferido de verdade: H.264, 1920 x 1080, 30 quadros por segundo, a duração (3 x 6 s) e nenhuma trilha de
 * som, pelo ffprobe quando a máquina tem e, sempre, pelas caixas do próprio MP4. Depois, o passo a passo do pendrive. O navegador
 * sem o codificador de vídeo mostra o aviso do Chrome; quem não cuida das TVs (o gerente, não sócio) não vê a tela; os 3
 * tamanhos sem estourar. Uma cópia do vídeo fica em PENDRIVE_EXEMPLO (padrão test-results/pendrive-exemplo.mp4). Só dados
 * fictícios.
 */
test.describe.configure({ mode: "serial" });

const s = Math.random().toString(36).slice(2, 7).replace(/[^a-z0-9]/g, "x");
const EXEMPLO = process.env.PENDRIVE_EXEMPLO ?? "test-results/pendrive-exemplo.mp4";
type Feito = { id: number; nome: string; precoCentavos: number };
let feitos: Feito[] = [];

const bloco = (page: Page) => page.getByTestId("bloco-tvs-pendrive");

/** As caixas de cima do MP4 e as de dentro do moov que o teste confere (leitor à parte, escrito aqui). */
function caixasDoMp4(b: Buffer) {
  const lista = (de: number, ate: number) => {
    const l: { tipo: string; corpo: number; fim: number }[] = [];
    for (let p = de; p < ate; p += b.readUInt32BE(p)) l.push({ tipo: b.toString("latin1", p + 4, p + 8), corpo: p + 8, fim: p + b.readUInt32BE(p) });
    return l;
  };
  const topo = lista(0, b.length);
  const moov = topo.find((c) => c.tipo === "moov")!;
  const dentro = lista(moov.corpo, moov.fim);
  const trilhas = dentro.filter((c) => c.tipo === "trak");
  const mvhd = dentro.find((c) => c.tipo === "mvhd")!;
  return { topo: topo.map((c) => c.tipo), trilhas: trilhas.length, duracaoMs: b.readUInt32BE(mvhd.corpo + 16), temSom: b.includes(Buffer.from("soun")) };
}

// "À venda agora" depende do horário da loja: este arquivo abre a loja o dia todo enquanto roda e devolve o horário no fim. Sem
// isso, rodado cedo (antes da abertura) e sem um arquivo antes que deixasse a loja aberta, a lista vinha vazia (CI do PR 748: o
// arquivo passou a abrir o seu pedaço da rodada, às 7h).
test.beforeAll(() => {
  abrirLojaParaOTeste();
  feitos = lerDados<Feito[]>("pendrive-dados.ts", ["tres", s]);
});
test.afterAll(() => {
  voltarHorarioDaLoja();
});

test("sócio: escolhe três produtos e a ordem, faz o vídeo no navegador e baixa um MP4 H.264 sem som", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens&tela=tvs-pendrive");
  await expect(bloco(page).getByRole("heading", { name: "Vídeo para o pendrive" })).toBeVisible();
  await expect(page.getByTestId("pendrive-produtos")).toBeVisible();
  // Os três à venda aparecem com o preço da loja (nunca o do delivery, que é R$ 5,00 a mais).
  for (const f of feitos) await expect(page.getByTestId(`pendrive-produto-${f.id}`)).toContainText(`R$ ${(f.precoCentavos / 100).toFixed(2).replace(".", ",")}`);

  // Só os três, nesta ordem: o suco primeiro (sobe uma vez).
  await page.getByTestId("desmarcar-todos").click();
  await expect(page.getByTestId("pendrive-resumo")).toContainText("0 de");
  for (const f of feitos) await page.getByTestId(`pendrive-produto-${f.id}`).getByRole("checkbox").check();
  await page.getByRole("button", { name: `Subir ${feitos[1]!.nome}` }).click();
  const linhas = page.getByTestId("pendrive-produtos").locator("li");
  await expect(linhas.nth(0)).toContainText(`1. ${feitos[1]!.nome}`);
  await expect(linhas.nth(1)).toContainText(`2. ${feitos[0]!.nome}`);
  await expect(linhas.nth(2)).toContainText(`3. ${feitos[2]!.nome}`);
  await expect(page.getByTestId("pendrive-resumo")).toContainText("3 de");
  await expect(page.getByTestId("pendrive-resumo")).toContainText("18 s no total");
  await expect(page.getByTestId("segundos-por-produto")).toHaveValue("6");
  await expect(page.getByTestId("posicao-deitada")).toBeChecked();
  await expect(page.getByTestId("com-nome-e-preco")).toBeChecked();
  await semEstouroDeLargura(page);

  const baixou = page.waitForEvent("download", { timeout: 200_000 });
  await page.getByTestId("fazer-video").click();
  await expect(page.getByTestId("pendrive-andamento")).toBeVisible();
  const download = await baixou;
  expect(download.suggestedFilename()).toMatch(/^produtos-deitado-\d{4}-\d{2}-\d{2}\.mp4$/);
  const caminho = join("test-results", `pendrive-${s}.mp4`);
  await download.saveAs(caminho);
  mkdirSync(dirname(EXEMPLO), { recursive: true });
  copyFileSync(caminho, EXEMPLO);
  await expect(page.getByTestId("pendrive-pronto")).toContainText("Vídeo pronto: 3 produtos, 18 s");
  const passos = page.getByTestId("pendrive-passos");
  await expect(passos).toContainText("FAT32 ou exFAT");
  await expect(passos).toContainText("ligue a repetição");
  await expect(passos).toContainText("Na primeira vez, confira na TV");

  // O arquivo: as caixas do MP4 (sempre) e o ffprobe (se a máquina tiver).
  const mp4 = readFileSync(caminho);
  const c = caixasDoMp4(mp4);
  expect(c.topo).toEqual(["ftyp", "moov", "mdat"]);
  expect(c.trilhas).toBe(1);
  expect(c.temSom).toBe(false);
  expect(c.duracaoMs).toBe(18_000);
  let ffprobe: string | null = null;
  try {
    ffprobe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames,pix_fmt,color_range,color_space:format=duration", "-of", "json", caminho], { encoding: "utf8" });
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") throw e;
  }
  if (ffprobe) {
    const info = JSON.parse(ffprobe) as { streams: Record<string, string | number>[]; format: { duration: string } };
    expect(info.streams).toHaveLength(1);
    // Faixa limitada (tv), BT.709: o padrão do vídeo para TV (revisão do PR 708, L5).
    expect(info.streams[0]).toMatchObject({ codec_type: "video", codec_name: "h264", width: 1920, height: 1080, r_frame_rate: "30/1", nb_frames: "540", pix_fmt: "yuv420p", color_range: "tv", color_space: "bt709" });
    expect(Number(info.format.duration)).toBeCloseTo(18, 1);
    // E ele toca do começo ao fim sem erro (decodifica todos os quadros).
    execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", caminho, "-f", "null", "-"], { stdio: "pipe" });
  }
});

test("a lista mudou depois que a tela abriu: ao tocar Fazer o vídeo, avisa o que mudou e mostra a lista nova (revisão do PR 708, L1)", async ({ page }) => {
  test.setTimeout(240_000);
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens&tela=tvs-pendrive");
  await page.getByTestId("desmarcar-todos").click();
  await page.getByTestId(`pendrive-produto-${feitos[0]!.id}`).getByRole("checkbox").check();
  await page.getByTestId("segundos-por-produto").fill("3");
  // O preço muda no cadastro com a tela aberta (direto no banco de tela; só dado fictício).
  sql(`UPDATE produto SET preco_centavos = 3490 WHERE id = ${feitos[0]!.id}`);
  let baixou = false;
  page.on("download", () => (baixou = true));
  await page.getByTestId("fazer-video").click();
  await expect(page.getByTestId("pendrive-mudou")).toContainText(`O preço de ${feitos[0]!.nome} mudou: de R$ 32,90 para R$ 34,90.`);
  await expect(page.getByTestId(`pendrive-produto-${feitos[0]!.id}`)).toContainText("R$ 34,90");
  expect(baixou).toBe(false);
  // Conferido, toca de novo: agora faz o vídeo (com o preço novo).
  const download = page.waitForEvent("download", { timeout: 200_000 });
  await page.getByTestId("fazer-video").click();
  await download;
  await expect(page.getByTestId("pendrive-mudou")).toHaveCount(0);
  await expect(page.getByTestId("pendrive-pronto")).toContainText("Vídeo pronto: 1 produto, 3 s");
});

test("navegador sem o codificador de vídeo: o aviso do Chrome, e o botão desligado", async ({ page }) => {
  await page.addInitScript(() => {
    // Simula o navegador sem WebCodecs.
    Object.defineProperty(window, "VideoEncoder", { value: undefined, configurable: true });
  });
  await entrar(page, "gerente.geral", true);
  await page.goto("/configuracoes?secao=totens&tela=tvs-pendrive");
  await expect(page.getByTestId("sem-codificador")).toContainText("Use o Google Chrome atualizado, no computador.");
  await expect(page.getByTestId("fazer-video")).toBeDisabled();
});

test("o gerente (não sócio) não vê a tela e a API recusa", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=totens&tela=tvs-pendrive");
  await expect(page.getByTestId("bloco-tvs-pendrive")).toHaveCount(0);
  const r = await page.request.get("/api/tvs/pendrive");
  expect(r.status()).toBe(403);
  const f = await page.request.get(`/api/tvs/pendrive/foto/1`);
  expect(f.status()).toBe(403);
});

for (const [largura, altura] of [
  [390, 844],
  [820, 1180],
  [1440, 900],
] as const) {
  test(`sem estourar a largura em ${largura}`, async ({ page }) => {
    await page.setViewportSize({ width: largura, height: altura });
    await entrar(page, "gerente.geral", true);
    await page.goto("/configuracoes?secao=totens&tela=tvs-pendrive");
    await expect(page.getByTestId("pendrive-produtos")).toBeVisible();
    await semEstouroDeLargura(page);
  });
}
