import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

/**
 * Testes de tela do totem (decisão 0066). O totem ainda não fala com o banco (fonte fictícia): estes testes não precisam
 * do PostgreSQL. Porta: PORTA_TELA + 3 (gestão, loja e site usam PORTA_TELA, +1 e +2), padrão 3103.
 *   pnpm teste:totem
 *   FOTOS_TOTEM=<pasta> pnpm teste:totem fotos.spec.ts   (fotos 1080 x 1920 para comparar com o protótipo)
 */
const NAVEGADOR = process.env.CHROMIUM_PATH || (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const PORTA = Number(process.env.PORTA_TELA ?? 3100) + 3;
export const URL_TOTEM = `http://localhost:${PORTA}`;

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  use: {
    baseURL: URL_TOTEM,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    // Tela do totem: em pé, 1080 x 1920.
    viewport: { width: 1080, height: 1920 },
    trace: "off",
    screenshot: "only-on-failure",
    // O Chromium inteiro (como os outros testes de tela): `channel` no CI; o da sessão na nuvem pelo caminho.
    ...(NAVEGADOR ? {} : { channel: "chromium" }),
    launchOptions: { executablePath: NAVEGADOR, args: ["--no-sandbox"] },
  },
  webServer: {
    command: `pnpm --filter @erp/totem build && pnpm --filter @erp/totem exec next start -p ${PORTA}`,
    cwd: "../../..",
    url: `${URL_TOTEM}/`,
    timeout: 300_000,
    reuseExistingServer: !!process.env.REUSAR_SERVIDOR,
    stdout: "ignore",
  },
});
