/**
 * O intérprete dos roteiros de treino (E24, decisão 0050): faz na tela cada passo escrito em
 * packages/dominio/src/treino-roteiros.ts, do jeito que a pessoa leria. Um nome de botão, campo ou tela que mudou faz o
 * teste falhar com o passo e o texto do documento, para o roteiro nunca ficar desatualizado.
 */
import { execFileSync } from "node:child_process";
import { expect, type Locator, type Page, type Request } from "@playwright/test";
import { Secret, TOTP } from "otpauth";
import { textoDoPasso, type Passo, type Tarefa } from "../../../packages/dominio/src/treino-roteiros";
import { BANCO_TREINO } from "./playwright.config";

export const SENHA_TREINO = "treino1234";

/** Só no teste: um valor lido do banco do treino de teste. */
export function consultarTreino(comando: string): string {
  return execFileSync("psql", [BANCO_TREINO, "-v", "ON_ERROR_STOP=1", "-At", "-c", comando], { stdio: "pipe" }).toString().trim().split("\n")[0] ?? "";
}

/** Entra como a pessoa fictícia (sem o segundo fator: quem tem, faz pela tarefa "entrar" do roteiro). */
export async function entrarNoTreino(page: Page, login: string) {
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill(login);
  await page.getByLabel("Senha").fill(SENHA_TREINO);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((u) => u.pathname !== "/entrar");
}

/** Passa pelo segundo fator como a pessoa faria (lê o segredo do QR Code da primeira vez). */
export async function codigoDoAutenticador(page: Page) {
  const segredo = (await page.getByTestId("segredo-2fa").textContent())!.trim();
  await page.getByLabel("Código do aplicativo autenticador").fill(TOTP.generate({ secret: Secret.fromBase32(segredo) }));
}

/** Onde a pessoa está mexendo: a janela aberta (por cima de tudo) ou o conteúdo da tela (o menu fica de fora). */
async function escopo(page: Page): Promise<Locator> {
  const janelas = page.locator('dialog[open], [role="dialog"]').filter({ visible: true });
  if ((await janelas.count()) > 0) return janelas.last();
  return page.locator("main").first();
}

const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Procura por até 10 s (a tela pode estar chegando, como para a pessoa). */
async function achar<T>(procurar: () => Promise<T | null>, oQue: string): Promise<T> {
  const limite = Date.now() + 10_000;
  for (;;) {
    const achado = await procurar();
    if (achado !== null) return achado;
    if (Date.now() > limite) throw new Error(`não achei na tela ${oQue}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Botão, link ou aba com esse nome: primeiro o nome exato; se não houver, o nome que contém o texto. */
async function alvoTocavel(onde: () => Promise<Locator>, nome: string): Promise<Locator> {
  const papeis = ["button", "link", "tab"] as const;
  return achar(async () => {
    const base = await onde();
    for (const exato of [true, false]) {
      let l = base.getByRole(papeis[0], { name: nome, exact: exato });
      for (const p of papeis.slice(1)) l = l.or(base.getByRole(p, { name: nome, exact: exato }));
      const visiveis = l.filter({ visible: true });
      if ((await visiveis.count()) > 0) return visiveis.first();
    }
    return null;
  }, `um botão, link ou aba "${nome}"`);
}

/** O primeiro que existir e estiver à vista, esperando a tela chegar. */
async function primeiroVisivel(candidatos: () => Promise<Locator[]>, oQue: string): Promise<Locator> {
  return achar(async () => {
    for (const l of await candidatos()) {
      const v = l.filter({ visible: true });
      if ((await v.count()) > 0) return v.first();
    }
    return null;
  }, oQue);
}

export type Executor = (page: Page) => Promise<void>;

/**
 * O que cada aparelho ainda está ENVIANDO (POST, PUT, PATCH, DELETE), da primeira vez que um passo roda nele.
 * O `abrir` carrega a tela do zero (page.goto) e isso cancela o envio que ainda não terminou. A pessoa troca de tela pelo
 * menu (navegação dentro do app, que não cancela nada) e depois de ver a gaveta fechar. Sem esperar, o "Gravar a
 * recontagem" seguido de "abrir Fechamentos do caixa" às vezes era cortado no meio (CI de 26/12/2026: "aborted" no
 * servidor, envelope sem recontagem e o fechamento sem a diferença).
 */
const enviando = new WeakMap<Page, Set<Request>>();
function vigiarEnvios(page: Page): Set<Request> {
  let pendentes = enviando.get(page);
  if (!pendentes) {
    const s = new Set<Request>();
    pendentes = s;
    enviando.set(page, s);
    page.on("request", (r) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(r.method())) s.add(r);
    });
    page.on("requestfinished", (r) => s.delete(r));
    page.on("requestfailed", (r) => s.delete(r));
  }
  return pendentes;
}

/** Antes de carregar outra tela: espera terminar o que a tela atual ainda envia (até 10 s, como em `achar`). */
async function esperarEnvios(page: Page) {
  const pendentes = vigiarEnvios(page);
  // Uma ida e volta à página: os avisos de requisição que ela já começou chegam antes desta resposta.
  await page.evaluate(() => 0);
  await achar(async () => (pendentes.size === 0 ? true : null), `o fim do envio de ${[...pendentes].map((r) => `${r.method()} ${new URL(r.url()).pathname}`).join(", ")} antes de trocar de tela`);
}

/** Executa UM passo. `fazer` usa o executor do id (sem executor: o teste reprova). */
export async function executarPasso(page: Page, passo: Passo, executores: Record<string, Executor>) {
  vigiarEnvios(page);
  const onde = () => escopo(page);
  if ("abrir" in passo) {
    await esperarEnvios(page);
    await page.goto(passo.caminho);
    await expect(page.getByRole("heading", { level: 1, name: passo.abrir, exact: true })).toBeVisible();
    return;
  }
  if ("tocar" in passo) {
    const base = async () => {
      const o = await onde();
      if (!passo.linha) return o;
      return o
        .locator('tr, li, article, [role="row"], [role="listitem"]')
        .filter({ hasText: passo.linha })
        .filter({ has: page.getByRole("button", { name: new RegExp(escapar(passo.tocar)) }) })
        .last();
    };
    await (await alvoTocavel(base, passo.tocar)).click();
    return;
  }
  if ("escrever" in passo) {
    const campo = await primeiroVisivel(async () => {
      const o = await onde();
      return [o.getByLabel(passo.em, { exact: true }), o.getByRole("searchbox", { name: passo.em, exact: true })];
    }, `o campo "${passo.em}"`);
    await campo.fill(passo.escrever);
    return;
  }
  if ("marcar" in passo) {
    const caixa = await primeiroVisivel(async () => [(await onde()).getByLabel(passo.marcar, { exact: true })], `a caixinha "${passo.marcar}"`);
    await caixa.check();
    return;
  }
  if ("escolher" in passo) {
    const alvo = await primeiroVisivel(async () => {
      const o = await onde();
      const grupo = o.getByRole("group", { name: passo.em, exact: true }).or(o.getByRole("radiogroup", { name: passo.em, exact: true }));
      return [
        o.getByRole("combobox", { name: passo.em, exact: true }),
        grupo.getByRole("radio", { name: passo.escolher, exact: true }),
        grupo.getByRole("checkbox", { name: passo.escolher, exact: true }),
        grupo.getByRole("button", { name: passo.escolher, exact: true }),
      ];
    }, `a opção "${passo.escolher}" em "${passo.em}"`);
    if ((await alvo.getAttribute("role")) === "combobox" || (await alvo.evaluate((e) => e.tagName)) === "SELECT") await alvo.selectOption({ label: passo.escolher });
    else await alvo.click();
    return;
  }
  if ("ver" in passo) {
    await expect(page.getByText(passo.ver).filter({ visible: true }).first()).toBeVisible();
    return;
  }
  if ("fazer" in passo) {
    const executor = executores[passo.id];
    if (!executor) throw new Error(`o passo "${passo.fazer}" (id ${passo.id}) não tem executor no teste`);
    await executor(page);
    return;
  }
  // dica: só texto, nada a fazer na tela.
}

/** Executa a tarefa inteira e confere o "como saber que deu certo". O erro diz o passo e o texto do documento. */
export async function executarTarefa(page: Page, tarefa: Tarefa, executores: Record<string, Executor>) {
  for (const [i, passo] of tarefa.passos.entries()) {
    try {
      await executarPasso(page, passo, executores);
    } catch (e) {
      throw new Error(`Roteiro "${tarefa.titulo}" (${tarefa.codigo}), passo ${i + 1}: "${textoDoPasso(passo)}" não bate com a tela.\n${(e as Error).message}`, { cause: e });
    }
  }
  try {
    for (const t of tarefa.deuCerto.ver) await expect(page.getByText(t).filter({ visible: true }).first()).toBeVisible();
    for (const t of tarefa.deuCerto.sumir ?? []) await expect(page.getByText(t, { exact: true }).filter({ visible: true })).toHaveCount(0);
  } catch (e) {
    throw new Error(`Roteiro "${tarefa.titulo}" (${tarefa.codigo}): o "como saber que deu certo" não aparece na tela: ${tarefa.deuCerto.texto}\n${(e as Error).message}`, { cause: e });
  }
}
