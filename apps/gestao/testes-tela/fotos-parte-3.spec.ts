import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, sql } from "./ajudas";
import { BANCO } from "./playwright.config";

/**
 * Fotos de antes e depois da parte 3 do layout novo (decisão 0042): a central de alertas e a busca geral.
 * Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-3.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro. Na main (antes), "busca" é a tela
 * que o botão Buscar abria (o Histórico de pedidos); na parte 3, a busca aberta com Ctrl+K.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

/** O movimento fictício (fechamento com diferença, envelope, caixa aberto) e alguns alertas a mais. */
function alertasDeExemplo() {
  execFileSync("pnpm", ["exec", "tsx", "packages/dominio/src/semente-cli.ts"], { cwd: join(import.meta.dirname, "..", "..", ".."), env: { ...process.env, DATABASE_URL: BANCO }, stdio: "pipe" });
  const para = `ARRAY['dono','gerente_geral','gerente','administrador']::text[]`;
  sql(`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados, criado_em)
    SELECT en.unidade_id, ${para}, 'caixa.sangria_alem',
      'Sangria (envelope ' || en.numero || ') maior do que o dinheiro esperado na gaveta. Reconte o envelope no Cofre.',
      'urgente', 'alerta', now() + interval '7 days', jsonb_build_object('sessaoId', en.sessao_id, 'envelope', en.numero), now() - interval '20 minutes'
    FROM caixa_envelope en ORDER BY en.id DESC LIMIT 1`);
  sql(`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados, criado_em)
    SELECT id, ${para}, 'caixa.tolerancia', 'Teste gerente mudou a tolerância do fechamento do caixa de R$ 5,00 para R$ 10,00.',
      'normal', 'alerta', now() + interval '7 days', '{}'::jsonb, now() - interval '40 minutes' FROM unidade ORDER BY id LIMIT 1`);
  sql(`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados, criado_em)
    SELECT id, ${para}, 'caixa.resumo_do_dia', 'Resumo do caixa de ontem: recebido R$ 1.250,00; 2 fechamento(s).',
      'informativo', 'alerta', now() + interval '7 days', '{}'::jsonb, now() - interval '1 day' FROM unidade ORDER BY id LIMIT 1`);
}

async function abrirBusca(page: Page) {
  const botao = page.getByTestId("abrir-busca");
  if ((await botao.count()) === 0) {
    // Antes da parte 3: Buscar levava ao Histórico de pedidos.
    await page.goto("/historico");
    return;
  }
  await page.keyboard.press("Control+k");
  const caixa = page.getByRole("combobox", { name: "Busca geral" });
  await expect(caixa).toBeFocused();
  await caixa.fill("sal");
  await expect(page.getByTestId("busca-resultado").first()).toBeVisible();
}

test("central de alertas e busca: sócio investidor", async ({ page }) => {
  alertasDeExemplo();
  await entrar(page, "dono", true);
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'dono'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      await page.goto("/avisos");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(pasta, `alertas-${tema}.png`) });
      await page.goto("/");
      await expect(page.getByTestId("cargo-ativo")).toBeVisible();
      await page.waitForLoadState("networkidle");
      await abrirBusca(page);
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(pasta, `busca-${tema}.png`) });
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'dono'`);
});
