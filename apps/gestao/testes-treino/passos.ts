/**
 * O intérprete dos roteiros de treino (E24, decisão 0050): faz na tela cada passo escrito em
 * packages/dominio/src/treino-roteiros.ts, do jeito que a pessoa leria. Um nome de botão, campo ou tela que mudou faz o
 * teste falhar com o passo e o texto do documento, para o roteiro nunca ficar desatualizado.
 */
import { execFileSync } from "node:child_process";
import { expect, type Locator, type Page } from "@playwright/test";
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

/**
 * O nome procurado como palavra(s) inteira(s) dentro de um nome maior (sem diferença de maiúscula): "Recontar o envelope"
 * acha "Recontar o envelope TR12", mas "Saí" não acha "Aceitar a saída". Com o pedaço de palavra, logo depois de
 * "Aceitar a saída" (antes de o "Saí" aparecer, quando a tela relê a saída) o passo "Saí" tocava de novo em "Aceitar a
 * saída" e o "Saí" nunca era tocado (CI do PR 567, 26/12/2026: motoboy-saida sem "Boa entrega!").
 */
function nomeComPalavrasInteiras(nome: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapar(nome)}(?![\\p{L}\\p{N}])`, "iu");
}

/** Botão, link ou aba com esse nome: primeiro o nome exato; se não houver, o nome que o contém em palavras inteiras. */
async function alvoTocavel(onde: () => Promise<Locator>, nome: string): Promise<Locator> {
  const papeis = ["button", "link", "tab"] as const;
  return achar(async () => {
    const base = await onde();
    for (const procurado of [nome, nomeComPalavrasInteiras(nome)]) {
      const opcoes = { name: procurado, exact: true };
      let l = base.getByRole(papeis[0], opcoes);
      for (const p of papeis.slice(1)) l = l.or(base.getByRole(p, opcoes));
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
 * O que a tela de cada aparelho ainda está ENVIANDO (fetch com POST, PUT, PATCH ou DELETE sem resposta).
 * O `abrir` carrega a tela do zero (page.goto) e isso cancela o envio que ainda não terminou. A pessoa troca de tela pelo
 * menu (navegação dentro do app, que não cancela nada) e depois de ver a gaveta fechar. Sem esperar, o "Gravar a
 * recontagem" seguido de "abrir Fechamentos do caixa" às vezes era cortado no meio (CI de 26/12/2026: "aborted" no
 * servidor, envelope sem recontagem e o fechamento sem a diferença).
 * A conta é feita DENTRO da página (o fetch embrulhado), não pelos eventos de rede do Playwright: um envio que estava no
 * ar quando a página trocou nunca recebe "terminou" nem "falhou" dele e ficava pendente para sempre (o "abrir" seguinte
 * esperava 10 s e reprovava, ex.: o POST /api/eu/menu, que segue sozinho depois da troca por ser keepalive). Cada página
 * nova começa do zero: o que era da anterior ou já foi cortado ou segue sozinho.
 */
const vigiadas = new WeakSet<Page>();
function contarEnviosNaPagina() {
  const w = window as unknown as { __enviosDoTreino?: Set<string> };
  if (w.__enviosDoTreino) return;
  const pendentes = new Set<string>();
  w.__enviosDoTreino = pendentes;
  const original = window.fetch.bind(window);
  window.fetch = (entrada: RequestInfo | URL, opcoes?: RequestInit) => {
    const metodo = (opcoes?.method ?? (entrada instanceof Request ? entrada.method : "GET")).toUpperCase();
    if (["GET", "HEAD", "OPTIONS"].includes(metodo)) return original(entrada, opcoes);
    const url = entrada instanceof Request ? entrada.url : String(entrada);
    const id = `${metodo} ${new URL(url, location.href).pathname} #${Math.random().toString(36).slice(2)}`;
    pendentes.add(id);
    const resposta = original(entrada, opcoes);
    resposta.then(
      () => pendentes.delete(id),
      () => pendentes.delete(id),
    );
    return resposta;
  };
}
async function vigiarEnvios(page: Page) {
  if (vigiadas.has(page)) return;
  vigiadas.add(page);
  await page.addInitScript(contarEnviosNaPagina);
  // A página que já está aberta (o login veio antes do primeiro passo); se ela estiver trocando agora, a nova já nasce
  // com a conta (addInitScript).
  await page.evaluate(contarEnviosNaPagina).catch(() => {});
}

/** Antes de carregar outra tela: espera terminar o que a tela atual ainda envia (até 10 s, como em `achar`). */
async function esperarEnvios(page: Page) {
  await vigiarEnvios(page);
  let ultimos: string[] = [];
  await achar(async () => {
    const agora = await page
      .evaluate(() => [...((window as unknown as { __enviosDoTreino?: Set<string> }).__enviosDoTreino ?? [])])
      .catch(() => null);
    if (agora === null) return null; // a página está trocando: pergunta de novo
    ultimos = agora;
    return agora.length === 0 ? true : null;
  }, "o fim do que a tela ainda envia antes de trocar de tela").catch((e: Error) => {
    throw new Error(`${e.message}: ${ultimos.map((x) => x.replace(/ #\w+$/, "")).join(", ")}`);
  });
}

/** Executa UM passo. `fazer` usa o executor do id (sem executor: o teste reprova). */
export async function executarPasso(page: Page, passo: Passo, executores: Record<string, Executor>) {
  await vigiarEnvios(page);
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
        .filter({ has: page.getByRole("button", { name: nomeComPalavrasInteiras(passo.tocar) }) })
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
