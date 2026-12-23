/**
 * A memória de fotos do site e da loja online (MemoriaDeFotos; E25.2 e ideia 27, revisão do PR 394): conta pura, sem banco.
 */
import { describe, expect, it } from "vitest";
import { MemoriaDeFotos } from "../src/memoria-de-fotos";

const foto = (bytes: number, marca = 1) => Buffer.alloc(bytes, marca);

describe("memória de fotos", () => {
  it("guarda pela chave e devolve o mesmo arquivo; chave desconhecida, nada", () => {
    const m = new MemoriaDeFotos(100);
    m.guardar("1:a", foto(10, 7));
    expect(m.pegar("1:a")?.equals(foto(10, 7))).toBe(true);
    expect(m.pegar("1:b")).toBeUndefined();
    expect(m.pegar("2:a")).toBeUndefined();
  });

  it("passou do teto: sai a usada há mais tempo (pegar conta como uso)", () => {
    const m = new MemoriaDeFotos(30);
    m.guardar("a", foto(10));
    m.guardar("b", foto(10));
    m.guardar("c", foto(10));
    m.pegar("a"); // "a" foi usada agora: a mais antiga passa a ser "b"
    m.guardar("d", foto(10));
    expect(m.pegar("b")).toBeUndefined();
    expect(["a", "c", "d"].every((k) => m.pegar(k))).toBe(true);
    expect(m.bytesGuardados).toBe(30);
    expect(m.quantas).toBe(3);
  });

  it("a mesma chave guardada duas vezes (dois pedidos juntos) soma uma vez só; maior que o teto não entra", () => {
    const m = new MemoriaDeFotos(50);
    m.guardar("a", foto(20));
    m.guardar("a", foto(20));
    expect(m.bytesGuardados).toBe(20);
    expect(m.quantas).toBe(1);
    m.guardar("grande", foto(51));
    expect(m.pegar("grande")).toBeUndefined();
    expect(m.bytesGuardados).toBe(20);
    m.limpar();
    expect([m.quantas, m.bytesGuardados]).toEqual([0, 0]);
  });
});
