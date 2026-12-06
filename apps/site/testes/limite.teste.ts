/** Limite de pedidos por endereço no site (janela de 1 minuto em memória). */
import { describe, expect, it } from "vitest";
import { LimitePorMinuto, enderecoDe } from "../app/_partes/limite";

describe("limite por minuto", () => {
  it("deixa passar até o limite, recusa depois e libera na janela seguinte", () => {
    const l = new LimitePorMinuto(3);
    const t = 1_000_000;
    expect([1, 2, 3].map(() => l.permitir("a", t))).toEqual([true, true, true]);
    expect(l.permitir("a", t + 10)).toBe(false);
    expect(l.permitir("b", t + 10)).toBe(true); // outro endereço tem a própria conta
    expect(l.permitir("a", t + 60_000)).toBe(true);
  });

  it("não cresce sem fim com muitos endereços", () => {
    const l = new LimitePorMinuto(1, 100);
    for (let i = 0; i < 1000; i++) expect(l.permitir(`ip-${i}`, 5)).toBe(true);
    expect((l as unknown as { janelas: Map<string, unknown> }).janelas.size).toBeLessThanOrEqual(101);
  });

  it("o endereço vem do primeiro X-Forwarded-For (o Caddy põe o de verdade)", () => {
    expect(enderecoDe(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(enderecoDe(new Headers())).toBe("local");
  });
});

describe("endereço IPv6 conta pelo bloco /64", () => {
  it("dois endereços do mesmo /64 viram a mesma chave", () => {
    const h = (ip: string) => new Headers({ "x-forwarded-for": ip });
    expect(enderecoDe(h("2804:14c:1:2:aaaa::1"))).toBe(enderecoDe(h("2804:14c:1:2:bbbb:cccc:dddd:eeee")));
    expect(enderecoDe(h("2804:14c::1"))).toBe("2804:14c:0:0::/64");
    expect(enderecoDe(h("200.1.2.3"))).toBe("200.1.2.3");
  });
  it("cheio: tira os mais antigos sem zerar quem está no limite", () => {
    const l = new LimitePorMinuto(1, 2);
    expect(l.permitir("a", 0)).toBe(true);
    expect(l.permitir("a", 1)).toBe(false);
    l.permitir("b", 2);
    l.permitir("c", 3);
    l.permitir("d", 4);
    expect(l.permitir("d", 5)).toBe(false);
  });
});
