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
    expect(l.tamanho).toBeLessThanOrEqual(100);
  });

  it("custo constante por pedido (B6): cheio, não percorre o mapa inteiro a cada pedido", () => {
    // Conta quantas entradas o limite olha: com 50 mil endereços e o mapa cheio, cada pedido olha poucas (antes: todas).
    const l = new LimitePorMinuto(5, 50_000);
    const mapa = (l as unknown as { janelas: Map<string, unknown> }).janelas;
    let olhadas = 0;
    const iterar = mapa[Symbol.iterator].bind(mapa);
    const entradas = mapa.entries.bind(mapa);
    const chaves = mapa.keys.bind(mapa);
    const contar = <T>(it: IterableIterator<T>): IterableIterator<T> => ({
      next: () => {
        olhadas++;
        return it.next();
      },
      [Symbol.iterator]() {
        return this;
      },
    }) as IterableIterator<T>;
    mapa[Symbol.iterator] = () => contar(iterar());
    mapa.entries = () => contar(entradas());
    mapa.keys = () => contar(chaves());
    const t = 1_000_000;
    for (let i = 0; i < 50_000; i++) l.permitir(`ip-${i}`, t + Math.floor(i / 1000));
    olhadas = 0;
    // 20 mil endereços novos com o mapa cheio, ainda dentro da janela de todos.
    for (let i = 0; i < 20_000; i++) l.permitir(`novo-${i}`, t + 100);
    expect(l.tamanho).toBe(50_000);
    expect(olhadas / 20_000).toBeLessThanOrEqual(3);
    // Um minuto depois, as vencidas saem aos poucos (cada uma uma vez só).
    olhadas = 0;
    for (let i = 0; i < 1000; i++) l.permitir(`depois-${i}`, t + 60_100 + i);
    expect(olhadas).toBeLessThan(80_000);
    expect(l.tamanho).toBeLessThan(50_000);
  });

  it("janela que venceu recomeça no fim da fila: quem volta depois de 1 minuto não sai antes de quem chegou há pouco", () => {
    const l = new LimitePorMinuto(1, 2);
    expect(l.permitir("a", 0)).toBe(true);
    expect(l.permitir("b", 30_000)).toBe(true);
    // "a" venceu (60 s) e volta: janela nova, no fim. Cheio com "c": sai "b" (a mais antiga), não "a".
    expect(l.permitir("a", 60_000)).toBe(true);
    expect(l.permitir("c", 60_001)).toBe(true);
    expect(l.permitir("a", 60_002)).toBe(false);
  });

  it("o endereço vem do primeiro X-Forwarded-For, só com CONFIAR_PROXY=1 (o Caddy põe o de verdade)", () => {
    expect(enderecoDe(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }), true)).toBe("203.0.113.9");
    expect(enderecoDe(new Headers(), true)).toBe("local");
    // Sem a trava (fora do proxy nosso), o cabeçalho é ignorado: quem pede não escolhe o próprio endereço.
    expect(enderecoDe(new Headers({ "x-forwarded-for": "203.0.113.9" }), false)).toBe("local");
    expect(enderecoDe(new Headers({ "x-real-ip": "203.0.113.9" }), true)).toBe("local");
    const antes = process.env.CONFIAR_PROXY;
    try {
      delete process.env.CONFIAR_PROXY;
      expect(enderecoDe(new Headers({ "x-forwarded-for": "203.0.113.9" }))).toBe("local");
      process.env.CONFIAR_PROXY = "1";
      expect(enderecoDe(new Headers({ "x-forwarded-for": "203.0.113.9" }))).toBe("203.0.113.9");
    } finally {
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });
});

describe("endereço IPv6 conta pelo bloco /64", () => {
  it("dois endereços do mesmo /64 viram a mesma chave", () => {
    const h = (ip: string) => new Headers({ "x-forwarded-for": ip });
    expect(enderecoDe(h("2804:14c:1:2:aaaa::1"), true)).toBe(enderecoDe(h("2804:14c:1:2:bbbb:cccc:dddd:eeee"), true));
    expect(enderecoDe(h("2804:14c::1"), true)).toBe("2804:14c:0:0::/64");
    expect(enderecoDe(h("200.1.2.3"), true)).toBe("200.1.2.3");
  });
  it("IPv4 escrito como IPv6 conta como o IPv4 dele: um visitante não gasta o limite dos outros (faxina, defeito 16)", () => {
    const h = (ip: string) => enderecoDe(new Headers({ "x-forwarded-for": ip }), true);
    expect(h("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(h("::FFFF:203.0.113.9, 10.0.0.1")).toBe("203.0.113.9");
    expect(h("0:0:0:0:0:ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(h("::ffff:203.0.113.9")).not.toBe(h("::ffff:198.51.100.7"));
    // O resto continua igual: sem o cabeçalho, "local"; IPv6 pelo bloco /64.
    expect(h("")).toBe("local");
    expect(h("2804:14c:1:2::7")).toBe("2804:14c:1:2::/64");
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
