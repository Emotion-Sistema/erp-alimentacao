import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";
import { senhaLocalDaLoja } from "../../../packages/banco/src/papel-do-site";

/** O Chromium da sessão na nuvem (ou o de CHROMIUM_PATH); sem ele, o que o Playwright instala. */
const NAVEGADOR = process.env.CHROMIUM_PATH || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);

/**
 * Conferência automática do TREINO (E24, decisão 0050): `pnpm teste:treino`. Sobe a gestão e a loja como o servidor de
 * treino (ERP_AMBIENTE=treino, banco de treino zerado pelo próprio `scripts/treino.ts zerar`) e:
 *   - executa cada roteiro de docs/treinamento NA TELA, passo a passo, do jeito que está escrito (roteiros.spec.ts);
 *   - confere a faixa AMBIENTE DE TREINO em todas as telas, Pix e nota só no simulador (faixa.spec.ts).
 * Fica separada da suíte de telas (testes-tela), que roda como a homologação, sem faixa.
 * Portas: PORTA_TREINO (gestão; a loja é +1), padrão 3200, para rodar ao lado das outras.
 */
const PORTA = Number(process.env.PORTA_TREINO ?? 3200);
const PORTA_LOJA = PORTA + 1;
/** O papel do worker na conferência pedida pela loja (Portão 3, M2; testes-tela/conferente.ts). */
const PORTA_CONFERENTE = PORTA + 5;
export const URL_LOJA_TREINO = `http://localhost:${PORTA_LOJA}`;
// Banco do treino dos testes: precisa ter "treino" no nome (a trava) e terminar em _teste (é apagado a cada execução).
export const BANCO_TREINO = process.env.DATABASE_URL_TREINO_TELA ?? "postgres://erp:erp@localhost:5432/erp_treino_teste";
if (!/\/[a-z0-9_]*treino_teste$/.test(BANCO_TREINO)) throw new Error("DATABASE_URL_TREINO_TELA precisa apontar para um banco terminado em treino_teste");

// Como o servidor de treino: nada de ERP_PIX_PROVEDOR nem ERP_FISCAL_PROVEDOR (no treino, o simulador é o padrão).
const AMBIENTE = {
  DATABASE_URL: BANCO_TREINO,
  ERP_AMBIENTE: "treino",
  ERP_CHAVE_SEGREDOS: Buffer.alloc(32, 9).toString("base64") /* chave de mentira, só para teste */,
  ERP_PIX_SIMULADOR_SEGREDO: "segredo-de-mentira-do-simulador-so-para-o-treino-de-teste",
  // Clube E-MOTION do treino (decisão 0072): a chave própria do Clube, de mentira, só para teste.
  ERP_CHAVE_CLUBE: Buffer.alloc(32, 6).toString("base64"),
  // Entregas do treino (E29 parte 2, decisão 0073): a chave própria do código da entrega, de mentira, só para teste.
  ERP_CHAVE_ENTREGA: Buffer.alloc(32, 5).toString("base64"),
  // Como o servidor de treino (atrás do Caddy): o IP vem do cabeçalho; o teste que paga manda um IP fictício.
  CONFIAR_PROXY: "1",
};

// A loja do treino com o papel restrito da loja pública (E27 parte 3, decisão 0059), como no servidor: o login e as
// permissões vão para o banco de treino logo depois de zerado (no comando da gestão, abaixo).
process.env.ERP_SENHA_LOJA ||= senhaLocalDaLoja();
const BANCO_DA_LOJA_TREINO = (() => {
  const u = new URL(BANCO_TREINO);
  u.username = "erp_loja";
  u.password = process.env.ERP_SENHA_LOJA!;
  return u.href;
})();

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  timeout: 120_000,
  expect: { timeout: 10_000 },
  // Um banco só: um teste de cada vez, na ordem (os roteiros de um cargo usam o que outro deixou, como na loja).
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORTA}`,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    trace: "off",
    screenshot: "only-on-failure",
    // O Chromium INTEIRO, em todo lugar (22/12/2026): sem `channel`, o Playwright roda os testes sem janela no "headless
    // shell", em que a permissão de notificações não vale (Notification.permission diz "denied" mesmo dada e o service
    // worker não consegue mostrar o aviso). Era só no CI (a sessão na nuvem usa o Chromium inteiro pelo caminho abaixo):
    // os testes dos avisos no celular nunca passavam lá. Na sessão, CHROMIUM_PATH=/opt/pw-browsers/chromium_headless_shell
    // reproduz o CI antigo.
    ...(NAVEGADOR ? {} : { channel: "chromium" }),
    launchOptions: {
      // Na sessão na nuvem usa o Chromium já instalado; no CI, o que o Playwright instala (o inteiro, pelo `channel`).
      executablePath: NAVEGADOR,
      args: ["--no-sandbox"],
    },
  },
  webServer: [
    {
      command:
        "pnpm exec tsx scripts/treino.ts zerar && pnpm -s --filter @erp/banco papel-da-loja && pnpm --filter @erp/gestao build && pnpm --filter @erp/gestao exec next start -p " +
        PORTA,
      cwd: "../../..",
      // O link do "Acompanhe" do treino (decisão 0076): a chave própria, de mentira, só na gestão (quem dá o link; a loja não).
      env: { ...AMBIENTE, DATABASE_URL_TREINO: BANCO_TREINO, ERP_SENHA_LOJA: process.env.ERP_SENHA_LOJA!, ERP_CHAVE_ACOMPANHE: Buffer.alloc(32, 4).toString("base64") },
      url: `http://localhost:${PORTA}/api/saude`,
      timeout: 300_000,
      reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
      stdout: "ignore",
    },
    {
      // A loja só liga depois da gestão responder: o banco de treino já zerado (com a marca) e o login do erp_loja já
      // com a senha (papel-da-loja, no comando da gestão). Antes, as duas subiam em paralelo e a loja dependia de o
      // zerar terminar antes do build dela. (A falha "has no password assigned" no registro do banco é a conferência do
      // papel-da-loja, que tenta entrar antes de pôr a senha num banco novo; não é a loja.)
      command:
        `pnpm --filter @erp/loja build && node -e 'const u=process.argv[1];(async()=>{for(let i=0;i<600;i++){try{if((await fetch(u)).ok)process.exit(0)}catch{}await new Promise(r=>setTimeout(r,1000))}process.exit(1)})()' http://localhost:${PORTA}/api/saude` +
        ` && pnpm --filter @erp/loja exec next start -p ${PORTA_LOJA}`,
      cwd: "../../..",
      env: { ...AMBIENTE, DATABASE_URL: BANCO_DA_LOJA_TREINO },
      url: `${URL_LOJA_TREINO}/`,
      timeout: 300_000,
      reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
      stdout: "ignore",
    },
    {
      // A conferência PEDIDA pela loja (Portão 3, M2): o "Simular pagamento" do treino é confirmado pelo worker (no servidor
      // de treino, o worker-treino). Aqui, só esta parte do worker, no papel erp_worker, depois da gestão responder.
      command:
        `node -e 'const u=process.argv[1];(async()=>{for(let i=0;i<900;i++){try{if((await fetch(u)).ok)process.exit(0)}catch{}await new Promise(r=>setTimeout(r,1000))}process.exit(1)})()' http://localhost:${PORTA}/api/saude` +
        " && pnpm exec tsx apps/gestao/testes-tela/conferente.ts",
      cwd: "../../..",
      env: { DATABASE_URL: BANCO_TREINO, ERP_AMBIENTE: "treino", PORTA_DO_CONFERENTE: String(PORTA_CONFERENTE) },
      url: `http://127.0.0.1:${PORTA_CONFERENTE}/`,
      timeout: 900_000,
      reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
      stdout: "ignore",
    },
  ],
});
