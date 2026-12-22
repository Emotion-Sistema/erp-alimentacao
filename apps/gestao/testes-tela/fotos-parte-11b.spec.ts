import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, sql } from "./ajudas";

/**
 * Fotos de antes e depois da parte 11b do layout novo (decisão 0042): Alterações de pedidos, Auditoria, Clube (as abas Desconto,
 * Pontos e prêmios, Campanhas), Comunicados, Empresas e Minha conta. Só roda quando pedido:
 *   FOTOS_LAYOUT=<pasta> pnpm teste:tela fotos-parte-11b.spec.ts
 * Computador (1440), tablet (1280) e celular (390), no claro e no escuro, com o sócio gerente. As mesmas fotos nas duas versões: a
 * tela e, quando dá, um item aberto (antes, a janela ou o detalhe da tela; agora, a gaveta). As telas Contas, Pacote contábil
 * e Compras de materiais continuam "em construção" (sem dado nem rota): não mudaram e não entram nas fotos.
 */
const PASTA = process.env.FOTOS_LAYOUT;
test.skip(!PASTA, "só com FOTOS_LAYOUT=<pasta>");
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "computador", width: 1440, height: 900 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "celular", width: 390, height: 844 },
] as const;

const EMPRESA = "Empresa Foto Exemplo";
const PREMIO = "Café da foto";
const RECADO = "Reunião rápida às 14h, antes da troca de turno. Presença de todos.";

type Tela = { id: string; caminho: string; aba?: string; abrir?: RegExp[] };
const TELAS: Tela[] = [
  { id: "alteracoes", caminho: "/alteracoes" },
  { id: "auditoria", caminho: "/auditoria", abrir: [/^Ver o registro de /] },
  { id: "comunicados", caminho: "/comunicados", abrir: [/^Ver o comunicado de /, /^Ver quem leu$/] },
  { id: "empresas", caminho: "/empresas", abrir: [new RegExp(`^Ver o pedido de ${EMPRESA}$`)] },
  { id: "clube-desconto", caminho: "/clube" },
  { id: "clube-pontos", caminho: "/clube", aba: "Pontos e prêmios", abrir: [new RegExp(`^Editar ${PREMIO}$`)] },
  { id: "clube-campanhas", caminho: "/clube", aba: "Campanhas" },
  { id: "minha-conta", caminho: "/minha-conta" },
];

async function foto(page: Page, pasta: string, nome: string, inteira = true) {
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(pasta, `${nome}.png`), fullPage: inteira });
}

test("parte 11b: as telas e um item aberto", async ({ page }) => {
  test.setTimeout(600_000);
  // Dados fictícios: um pedido de orçamento do site, um comunicado e um prêmio do Clube.
  if (consultar(`SELECT count(*) FROM empresa_orcamento WHERE empresa = '${EMPRESA}'`) === "0")
    sql(`SELECT registrar_orcamento(gen_random_uuid(), 'coffee_break', 'Completo', current_date + 12, '09:00', 25, 'na_empresa',
      'Sem lactose para 2 pessoas.', '${EMPRESA}', '11222333000181', 'Pessoa de Teste', 'teste@exemplo.com.br', '32988880000',
      (SELECT texto FROM empresa_consentimento ORDER BY id DESC LIMIT 1), 2)`);
  // O sócio gerente: desde a parte 2 da decisão 0072, só os sócios (e o programador) mudam o Clube (o prêmio e a gaveta).
  await entrar(page, "gerente.geral", true);
  await page.request.post("/api/comunicados", { data: { texto: RECADO, cargos: ["caixa", "atendente"], prioridade: "urgente" } });
  await page.request.post("/api/clube/premios", { data: { nome: PREMIO, pontos: 120, descricao: "Um café expresso por conta da casa.", produtoId: null } });
  for (const tema of ["claro", "escuro"] as const) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
    for (const t of TAMANHOS) {
      await page.setViewportSize({ width: t.width, height: t.height });
      const pasta = join(PASTA!, t.nome);
      mkdirSync(pasta, { recursive: true });
      for (const tela of TELAS) {
        await page.goto(tela.caminho);
        await expect(page.getByTestId("cargo-ativo")).toBeVisible();
        await page.waitForLoadState("networkidle");
        if (tela.aba) {
          await page.getByRole("tab", { name: tela.aba }).click();
          await page.waitForLoadState("networkidle");
        }
        await foto(page, pasta, `${tela.id}-${tema}`);
        for (const nome of tela.abrir ?? []) {
          const alvo = page.getByRole("button", { name: nome }).or(page.getByText(nome)).first();
          if ((await alvo.count()) === 0) continue;
          await alvo.click();
          await page.waitForTimeout(500);
          const aberta = (await page.locator("dialog[open]").count()) > 0;
          await foto(page, pasta, `${tela.id}-aberto-${tema}`, !aberta);
          if (aberta) await page.keyboard.press("Escape");
          break;
        }
      }
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
});
