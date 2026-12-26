/** A ajuda `erroDe`, usada em perto de 90 arquivos: se ela afrouxar, todos eles param de provar que o sistema recusa. */
import { expect, it } from "vitest";
import { ErroDeRegra } from "../src/index";
import { erroDe } from "./ajudas";

it("erroDe: devolve o erro de regra; a ação aceita e o erro que não é de regra derrubam o teste", async () => {
  const regra = new ErroDeRegra("conflito", "não pode");
  expect(await erroDe(Promise.reject(regra))).toBe(regra);
  await expect(erroDe(Promise.resolve(regra))).rejects.toThrow("a ação foi aceita");
  const doBanco = Object.assign(new Error("duplicate key"), { code: "23505" });
  await expect(erroDe(Promise.reject(doBanco))).rejects.toBe(doBanco);
});
