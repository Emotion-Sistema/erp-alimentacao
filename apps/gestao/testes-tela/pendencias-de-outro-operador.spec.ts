import { expect, test, type Page } from "@playwright/test";
import { abrirConta, entrar, loginDoCargo } from "./ajudas";
import { lerDados } from "./rodar-dados";

// As pendências de envio de outro operador (L3 da revisão do PR 818; `financeiro/contas-a-pagar/pendencias-das-contas.ts`, o
// cofre comum das telas do financeiro e do Movimento dos sócios): o que um operador deixou guardado na aba (o envio que pode ter
// entrado) sai quando outro operador entra na mesma aba; o do próprio operador continua guardado, também depois de recarregar a
// página. Os envios aqui nunca chegam ao servidor (a rede cai antes): nada é gravado no banco. Só dados fictícios.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Dados = { banco: string; usuarios: Record<"financeiro" | "gerente.geral" | "dono", number> };
let d: Dados;
test.beforeAll(() => {
  d = lerDados<Dados>("pendencias-dados.ts");
});

const PREFIXO = "erp-contas-a-pagar:";
/** As pendências guardadas na aba, por operador (o número logo depois do prefixo). */
const guardadas = (page: Page) =>
  page.evaluate((prefixo) => Object.keys(sessionStorage).filter((k) => k.startsWith(prefixo)), PREFIXO);
const doOperador = (chaves: string[], id: number) => chaves.filter((k) => k.startsWith(`${PREFIXO}${id}:`));
/** A rede cai antes do envio chegar ao servidor: nada é gravado, e a pendência fica (sem resposta). */
const semRede = (page: Page, caminho: string) =>
  page.route(`**${caminho}`, (r) => (r.request().method() === "POST" && new URL(r.request().url()).pathname === caminho ? r.abort("internetdisconnected") : r.fallback()));
async function sair(page: Page) {
  await abrirConta(page);
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page).toHaveURL(/\/entrar$/);
}

test("a pendência do próprio operador continua depois de recarregar; a de quem saiu some quando outro entra na mesma aba", async ({ page }) => {
  // 1. O financeiro lança uma conta a pagar sem rede: a pendência fica guardada na aba, e continua depois de recarregar.
  await entrar(page, loginDoCargo("financeiro"));
  await page.goto("/financeiro/contas-a-pagar");
  await page.getByTestId("lancar-conta").click();
  const form = page.getByTestId("janela-lancar-conta");
  await form.getByTestId("campo-descricao").fill("Conta fictícia sem rede");
  const energia = await form.getByTestId("campo-categoria").locator("option", { hasText: "Energia" }).first().getAttribute("value");
  await form.getByTestId("campo-categoria").selectOption(energia!);
  await form.getByLabel("Valor da parcela 1").fill("12,34");
  await semRede(page, "/api/financeiro/contas-a-pagar");
  await form.getByTestId("salvar-conta").click();
  await expect(form.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  expect(doOperador(await guardadas(page), d.usuarios.financeiro)).toHaveLength(1);
  await page.unroute("**/api/financeiro/contas-a-pagar");
  await page.reload();
  await expect(page.getByTestId("conferir-lancamento")).toBeVisible();
  expect(doOperador(await guardadas(page), d.usuarios.financeiro)).toHaveLength(1);

  // 2. O financeiro sai (a pendência continua na aba até alguém entrar) e o sócio gerente entra na mesma aba: a do financeiro some.
  await sair(page);
  expect(doOperador(await guardadas(page), d.usuarios.financeiro)).toHaveLength(1);
  await entrar(page, loginDoCargo("gerente_geral"), true);
  await expect.poll(async () => doOperador(await guardadas(page), d.usuarios.financeiro)).toHaveLength(0);

  // 3. O sócio lança um aporte sem rede: a pendência dele fica guardada.
  await page.goto("/financeiro/socios");
  await page.getByTestId("lancar-movimento").click();
  const mov = page.getByTestId("janela-lancar-movimento");
  await mov.getByTestId("campo-tipo").selectOption("aporte");
  await mov.getByTestId("campo-socio").selectOption({ index: 1 });
  await mov.getByTestId("campo-conta").selectOption({ label: `${d.banco} (Conta no banco)` });
  await mov.getByTestId("campo-valor").fill("45,67");
  await mov.getByTestId("campo-descricao").fill("Aporte fictício sem rede");
  await semRede(page, "/api/financeiro/socios");
  await mov.getByTestId("salvar-movimento").click();
  await expect(mov.getByText("Sem conexão com o servidor.", { exact: false })).toBeVisible();
  expect(doOperador(await guardadas(page), d.usuarios["gerente.geral"])).toHaveLength(1);
  await page.unroute("**/api/financeiro/socios");

  // 4. O sócio sai e o financeiro entra na mesma aba: ao entrar, nada do sócio fica guardado (antes de abrir qualquer tela do
  // financeiro), e a tela das contas a pagar não mostra pendência nenhuma.
  await page.goto("/");
  await sair(page);
  expect(doOperador(await guardadas(page), d.usuarios["gerente.geral"])).toHaveLength(1);
  await entrar(page, loginDoCargo("financeiro"));
  await expect.poll(async () => await guardadas(page)).toEqual([]);
  await page.goto("/financeiro/contas-a-pagar");
  await expect(page.getByTestId("lancar-conta")).toBeVisible();
  await expect(page.getByTestId("conferir-lancamento")).toHaveCount(0);
});
