import { expect, test } from "@playwright/test";
import { ServidorImitado } from "./servidor-imitado";

/**
 * A batida do totem pela tela (decisão 0066, PR T1b; revisão do PR 440, B2): com a fonte REAL, o app chama
 * `POST /api/totem/batimento` ao abrir e a cada 30 s, com o corpo pequeno. (A rota e o banco: rotas-batimento.teste.ts.)
 */
test("com a fonte real, a batida sai ao abrir e a cada 30 s", async ({ page }) => {
  const s = new ServidorImitado(page);
  await s.abrir();
  await expect.poll(() => s.batidas.length).toBe(1);
  await s.passar(29_000);
  expect(s.batidas.length).toBe(1);
  await s.passar(1_500);
  await expect.poll(() => s.batidas.length).toBe(2);
  await s.passar(60_000);
  await expect.poll(() => s.batidas.length).toBe(4);
  expect(s.batidas.every((b) => JSON.stringify(b.corpo) === "{}")).toBe(true);
  // A batida não entra nos outros pedidos.
  expect(s.pedidos.some((p) => p.rota === "batimento")).toBe(false);
});
