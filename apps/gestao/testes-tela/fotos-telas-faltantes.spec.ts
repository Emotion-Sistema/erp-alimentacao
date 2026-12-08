import { mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, sql, voltarHorarioDaLoja } from "./ajudas";
import { BANCO } from "./playwright.config";

/**
 * Fotos de antes e depois das telas que faltavam no layout novo (decisão 0042, "Telas faltantes"): Histórico de pedidos,
 * o pedido aberto (linha do tempo), Autorizações e o Resumo da Gestão (/gestao). Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-telas-faltantes.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o gerente. As mesmas fotos nas duas versões:
 * antes, a página do pedido e o formulário de filtros aberto; depois, a gaveta do pedido e a gaveta dos filtros. A aba
 * "Respondidos" de Autorizações só existe depois (antes, a seção ficava embaixo da lista).
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

const MARCA = `fotos-tf-${Date.now()}`;

async function foto(page: Page, pasta: string, nome: string, inteira = true) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira });
}

/** Movimento fictício (pedidos de hoje e das semanas antes) e os pedidos de autorização do caixa. */
async function dadosDeExemplo(page: Page) {
  execFileSync("pnpm", ["exec", "tsx", "packages/dominio/src/semente-cli.ts"], { cwd: join(import.meta.dirname, "..", "..", ".."), env: { ...process.env, DATABASE_URL: BANCO }, stdio: "pipe" });
  abrirLojaParaOTeste();
  const contexto = await page.context().browser()!.newContext();
  const caixa = await contexto.newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
    const r = await caixa.request.post("/api/caixa/abrir", { data: { terminalId: livre, fundo: { "5000": 2 }, checklist: sit.checklist, justificativa: "Fotos", chave: `${MARCA}-abrir` } });
    expect(r.ok(), await r.text()).toBe(true);
  }
  const pedidos = [
    { operacao: "sangria", valorCentavos: 20000 },
    { operacao: "suprimento", valorCentavos: 5000 },
    { operacao: "sangria", valorCentavos: 3500 },
    { operacao: "suprimento", valorCentavos: 2000 },
    { operacao: "sangria", valorCentavos: 8000 },
  ];
  for (const [i, c] of pedidos.entries()) {
    const r = await caixa.request.post("/api/caixa/autorizacoes", { data: { contexto: c, chave: `${MARCA}-${i}` } });
    expect(r.ok(), await r.text()).toBe(true);
  }
  await contexto.close();
  // Um aprovado e um recusado pelo gerente, pela rota de sempre; os outros três esperam (vencem em 10 minutos, mais do que
  // as fotos levam). O pedido de autorização não muda nem se apaga (RC-17): não dá para fazer um vencido de propósito.
  const id = (i: number) => Number(consultar(`SELECT id FROM caixa_autorizacao_pedido WHERE chave = '${MARCA}-${i}'`));
  for (const [i, aprovado] of [[3, true], [4, false]] as const) {
    const r = await page.request.post("/api/caixa/autorizacoes/responder", { data: { id: id(i), aprovado } });
    expect(r.ok(), await r.text()).toBe(true);
  }
}

test("telas faltantes: Histórico, pedido aberto, Autorizações e Resumo da Gestão", async ({ page }) => {
  test.setTimeout(900_000);
  await entrar(page, "gerente");
  await dadosDeExemplo(page);
  const pedido = consultar(`SELECT max(id) FROM pedido`);
  const telas: { id: string; caminho: string; abrir?: string; aba?: string }[] = [
    { id: "historico", caminho: "/historico" },
    { id: "historico-pedido", caminho: `/historico/${pedido}` },
    { id: "historico-filtros", caminho: "/historico", abrir: "Mais filtros" },
    { id: "autorizacoes", caminho: "/autorizacoes" },
    { id: "autorizacoes-respondidos", caminho: "/autorizacoes", aba: "Respondidos" },
    { id: "gestao", caminho: "/gestao" },
  ];
  try {
    for (const tema of ["claro", "escuro"] as const) {
      sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
      for (const t of TAMANHOS) {
        await page.setViewportSize({ width: t.width, height: t.height });
        const pasta = join(PASTA!, t.nome);
        mkdirSync(pasta, { recursive: true });
        for (const tela of telas) {
          await page.goto(tela.caminho);
          await expect(page.getByTestId("cargo-ativo")).toBeVisible();
          await page.waitForLoadState("networkidle");
          if (tela.aba) {
            const aba = page.getByRole("tab", { name: new RegExp(`^${tela.aba}`) });
            if ((await aba.count()) === 0) continue;
            await aba.click();
            await page.waitForLoadState("networkidle");
          }
          if (tela.abrir) {
            // Depois: o botão abre a gaveta; antes: "Mais filtros" abria embaixo do formulário.
            const alvo = page.getByRole("button", { name: tela.abrir, exact: true }).or(page.locator("summary", { hasText: tela.abrir })).first();
            await alvo.click();
            await page.waitForTimeout(500);
          }
          const aberta = (await page.locator("dialog[open]").count()) > 0;
          await foto(page, pasta, `${tela.id}-${tema}`, !aberta);
          if (aberta) await page.keyboard.press("Escape");
        }
      }
    }
  } finally {
    sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
    sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      SELECT id, 0, '{}', 0, '{}', '${MARCA}-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
    sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
    voltarHorarioDaLoja();
  }
});
