import { expect, test, type Page } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * Som da TV (ideia 28, PR 5b): um "plim" quando senhas passam para "Pronto"; várias juntas, um som só. O botão "Ligar som"
 * aparece até o primeiro toque e some depois; o aparelho guarda que o som foi ligado.
 *
 * O navegador do teste não tem alto-falante: o `AudioContext` é trocado por um espião, que conta cada som mandado ao
 * alto-falante (cada "plim" liga UMA saída ao destino) e imita a regra do navegador: só libera o som depois de um toque de
 * verdade na página (evento `pointerdown` confiável), salvo quando o teste diz que o aparelho deixa tocar sem toque.
 * (Não usa `navigator.userActivation`: neste Chromium ele às vezes já vem "tocado" numa página nova, sem clique.)
 */
test.use({ viewport: { width: 1920, height: 1080 } });

const CHAVE = "erp-tv-som";

async function espiarSom(page: Page, opcoes: { somGuardado?: boolean; deixaSemToque?: boolean } = {}) {
  await page.addInitScript(
    ({ somGuardado, deixaSemToque, chave }) => {
      if (somGuardado) window.localStorage.setItem(chave, "ligado");
      const registro = { contextos: 0, sons: 0 };
      let tocou = false;
      document.addEventListener(
        "pointerdown",
        (e) => {
          if (e.isTrusted) tocou = true;
        },
        true,
      );
      (window as unknown as { __som: typeof registro }).__som = registro;
      class Parametro {
        value = 0;
        setValueAtTime() {
          return this;
        }
        exponentialRampToValueAtTime() {
          return this;
        }
        linearRampToValueAtTime() {
          return this;
        }
      }
      class No {
        connect(destino: unknown) {
          if (destino && (destino as { alto?: boolean }).alto) registro.sons++;
          return destino;
        }
        disconnect() {}
      }
      class Ganho extends No {
        gain = new Parametro();
      }
      class Oscilador extends No {
        type = "sine";
        frequency = new Parametro();
        start() {}
        stop() {}
      }
      class ContextoEspiao extends EventTarget {
        state: "suspended" | "running" | "closed" = "suspended";
        currentTime = 0;
        destination = { alto: true };
        constructor() {
          super();
          registro.contextos++;
        }
        createGain() {
          return new Ganho();
        }
        createOscillator() {
          return new Oscilador();
        }
        resume() {
          const pode = deixaSemToque || tocou;
          if (pode && this.state === "suspended") {
            this.state = "running";
            this.dispatchEvent(new Event("statechange"));
          }
          return Promise.resolve();
        }
        close() {
          this.state = "closed";
          return Promise.resolve();
        }
      }
      (window as unknown as { AudioContext: unknown }).AudioContext = ContextoEspiao;
    },
    { somGuardado: !!opcoes.somGuardado, deixaSemToque: !!opcoes.deixaSemToque, chave: CHAVE },
  );
}

const sons = (page: Page) => page.evaluate(() => (window as unknown as { __som: { sons: number } }).__som.sons);
const botao = (page: Page) => page.getByRole("button", { name: "Ligar som" });
const pronto = (page: Page) => page.getByRole("region", { name: "Pronto", exact: true });

async function abrirPainel(page: Page) {
  await page.clock.install({ time: new Date(QUANDO.noite) });
  await page.goto("/painel");
  await expect(pronto(page).locator('[data-senha="046"]')).toBeVisible();
}

/** Avança o relógio até a leitura em que as senhas aparecem no Pronto; o som daquela leitura já foi pedido. */
async function ateFicaremProntas(page: Page, ms: number, senhas: string[]) {
  await page.clock.fastForward(ms);
  for (const s of senhas) await expect(pronto(page).locator(`[data-senha="${s}"]`)).toBeVisible();
}

test("o botão \"Ligar som\" aparece até o primeiro toque, some depois e o aparelho guarda", async ({ page }) => {
  await espiarSom(page);
  await abrirPainel(page);
  await expect(botao(page)).toBeVisible();
  // Discreto: pequeno, no topo, sem cobrir as senhas.
  const caixa = (await botao(page).boundingBox())!;
  expect(caixa.height).toBeLessThan(60);
  expect(caixa.y + caixa.height).toBeLessThan((await page.locator(".painel-colunas").boundingBox())!.y);
  // Sem o toque, a senha fica pronta e nenhum som sai (o navegador não deixaria).
  await ateFicaremProntas(page, 11_000, ["047"]);
  expect(await sons(page)).toBe(0);

  await botao(page).click();
  await expect(botao(page)).toHaveCount(0);
  // Um "plim" de confirmação, para quem tocou saber que o som ligou.
  await expect.poll(() => sons(page)).toBe(1);
  expect(await page.evaluate((c) => window.localStorage.getItem(c), CHAVE)).toBe("ligado");
});

test("som: uma senha pronta, um \"plim\"; três prontas juntas, um \"plim\" só; senha que sai não toca", async ({ page }) => {
  await espiarSom(page);
  await abrirPainel(page);
  // Ao ligar a TV, nada toca (as que já estavam prontas não são novidade).
  await botao(page).click();
  await expect.poll(() => sons(page)).toBe(1);

  // 10 s: só a 047 fica pronta.
  await ateFicaremProntas(page, 11_000, ["047"]);
  expect(await sons(page)).toBe(2);
  // Leituras sem novidade não tocam de novo.
  await page.clock.fastForward(3_000);
  await page.clock.fastForward(3_000);
  await expect(pronto(page).locator('[data-senha="047"]')).toBeVisible();
  expect(await sons(page)).toBe(2);

  // 50 s: a 048 (app). Até 118 s, a 046 e a 045 SAEM do Pronto: sair não toca.
  await ateFicaremProntas(page, 41_000, ["048"]);
  expect(await sons(page)).toBe(3);
  await page.clock.fastForward(61_000);
  await expect(pronto(page).locator('[data-senha="045"]')).toHaveCount(0);
  expect(await sons(page)).toBe(3);

  // 120 s: a 049, a 051 e a 052 (balcão) ficam prontas na MESMA leitura: um som só.
  await ateFicaremProntas(page, 3_000, ["049", "051", "052"]);
  expect(await sons(page)).toBe(4);
  await page.clock.fastForward(3_000);
  await expect(pronto(page).locator('[data-senha="052"]')).toBeVisible();
  expect(await sons(page)).toBe(4);
});

test("som já ligado no aparelho e o navegador deixa tocar sem toque: nada de botão, e o \"plim\" sai", async ({ page }) => {
  await espiarSom(page, { somGuardado: true, deixaSemToque: true });
  await abrirPainel(page);
  await expect(botao(page)).toHaveCount(0);
  await ateFicaremProntas(page, 11_000, ["047"]);
  expect(await sons(page)).toBe(1);
});

test("som já ligado, mas a TV reiniciou e o navegador exige um novo toque: o botão volta", async ({ page }) => {
  await espiarSom(page, { somGuardado: true });
  await abrirPainel(page);
  await expect(botao(page)).toBeVisible();
  await ateFicaremProntas(page, 11_000, ["047"]);
  expect(await sons(page)).toBe(0);
  await botao(page).click();
  await expect(botao(page)).toHaveCount(0);
  await expect.poll(() => sons(page)).toBe(1);
});
