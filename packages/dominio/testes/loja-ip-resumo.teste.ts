/**
 * O resumo do IP do "Pagar" da loja online com sal (decisão 0053, pendência B4 da revisão do PR 493): HMAC com a chave própria
 * da loja (ERP_CHAVE_IP_LOJA, fora do banco). Sem banco. Só chaves sorteadas aqui (fictícias) e IPs de documentação
 * (203.0.113.0/24 e 2001:db8::/32).
 * O que o "Pagar" grava no banco (o resumo com a chave, nunca o sem sal) está em loja-pagamento.teste.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { chaveDoIpDaLoja, conferirChaveDoIpDaLoja, resumoDoIpDaLoja, resumoDoIpParaOPedido } from "../src/index";

const chave = () => randomBytes(32).toString("base64");
const IP = "203.0.113.45";
/** O resumo de antes (sem sal): o que não pode mais sair. */
const semSal = (ip: string) => createHash("sha256").update(`ip:${ip}`, "utf8").digest("hex").slice(0, 32);

describe("o resumo do IP da loja tem sal (decisão 0053, B4)", () => {
  it("o mesmo IP com a mesma chave dá o mesmo resumo; com outra chave, outro; nunca o sem sal; o formato do banco", () => {
    const a = chave();
    const b = chave();
    const ka = chaveDoIpDaLoja({ ERP_CHAVE_IP_LOJA: a, ERP_AMBIENTE: "producao" })!;
    const ka2 = chaveDoIpDaLoja({ ERP_CHAVE_IP_LOJA: ` ${a} `, NODE_ENV: "production" })!;
    const kb = chaveDoIpDaLoja({ ERP_CHAVE_IP_LOJA: b, ERP_AMBIENTE: "producao" })!;
    expect(resumoDoIpDaLoja(IP, ka)).toBe(resumoDoIpDaLoja(IP, ka2));
    expect(resumoDoIpDaLoja(IP, ka)).not.toBe(resumoDoIpDaLoja(IP, kb));
    expect(resumoDoIpDaLoja("203.0.113.46", ka)).not.toBe(resumoDoIpDaLoja(IP, ka));
    for (const ip of [IP, "2001:db8::1"]) {
      expect(resumoDoIpDaLoja(ip, ka)).toMatch(/^[0-9a-f]{32}$/);
      expect(resumoDoIpDaLoja(ip, ka)).not.toBe(semSal(ip));
    }
    // A chave do cofre nunca resume direto: a chave do uso é tirada dela.
    expect(ka.equals(Buffer.from(a, "base64"))).toBe(false);
    // O que o "Pagar" grava, com a chave certa.
    expect(resumoDoIpParaOPedido(IP, { ERP_CHAVE_IP_LOJA: a, ERP_AMBIENTE: "producao" })).toBe(resumoDoIpDaLoja(IP, ka));
    expect(resumoDoIpParaOPedido(null, { ERP_CHAVE_IP_LOJA: a })).toBeNull();
  });

  it("sem a chave: nos testes e no desenvolvimento, a de mentira; fora deles, nenhum resumo (nunca o sem sal)", () => {
    const deTeste = chaveDoIpDaLoja({ NODE_ENV: "test" })!;
    expect(deTeste).not.toBeNull();
    expect(chaveDoIpDaLoja({ ERP_AMBIENTE: "desenvolvimento" })!.equals(deTeste)).toBe(true);
    expect(resumoDoIpDaLoja(IP, deTeste)).not.toBe(semSal(IP));
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      for (const env of [{ ERP_AMBIENTE: "producao" }, { NODE_ENV: "production" }, { NODE_ENV: "production", ERP_AMBIENTE: "homologacao" }, { ERP_AMBIENTE: "treino" }, { NODE_ENV: "test", ERP_AMBIENTE: "treino" }]) {
        expect(chaveDoIpDaLoja(env)).toBeNull();
        expect(resumoDoIpParaOPedido(IP, env)).toBeNull();
      }
      // Chave torta: nenhum resumo, nem a de mentira nos testes.
      expect(resumoDoIpParaOPedido(IP, { NODE_ENV: "test", ERP_CHAVE_IP_LOJA: "curta" })).toBeNull();
      // O registro diz por quê, uma vez por processo, sem valor de chave nenhum.
      const ditas = erros.mock.calls.map((c) => String(c[0])).filter((m) => m.includes("ERP_CHAVE_IP_LOJA"));
      expect(ditas.length).toBeLessThanOrEqual(1);
    } finally {
      erros.mockRestore();
    }
  });

  it("na partida: chave torta não sobe em ambiente nenhum; sem chave na produção não sobe; nos outros, só avisa", () => {
    const certa = chave();
    expect(conferirChaveDoIpDaLoja({ ERP_CHAVE_IP_LOJA: certa, ERP_AMBIENTE: "producao" })).toBeNull();
    expect(conferirChaveDoIpDaLoja({ NODE_ENV: "test" })).toBeNull();
    // Sem a chave na produção: erro claro, com o nome da variável (a loja não sobe).
    expect(() => conferirChaveDoIpDaLoja({ ERP_AMBIENTE: "producao", NODE_ENV: "production" })).toThrow(/ERP_CHAVE_IP_LOJA vazia: na produção a loja não sobe/);
    // Torta (não tem 32 bytes em base64), em qualquer ambiente; a mensagem nunca mostra o valor.
    const torta = randomBytes(20).toString("base64");
    for (const env of [{ ERP_AMBIENTE: "producao" }, { NODE_ENV: "production", ERP_AMBIENTE: "homologacao" }, { NODE_ENV: "test" }]) {
      let msg = "";
      try {
        conferirChaveDoIpDaLoja({ ...env, ERP_CHAVE_IP_LOJA: torta });
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg).toMatch(/ERP_CHAVE_IP_LOJA precisa ter 32 bytes em base64/);
      expect(msg).not.toContain(torta);
    }
    // Sem a chave na homologação e no treino: sobe, e a mensagem vai ao registro.
    expect(conferirChaveDoIpDaLoja({ NODE_ENV: "production", ERP_AMBIENTE: "homologacao" })).toMatch(/teto de pedidos por IP fica desligado/);
    expect(conferirChaveDoIpDaLoja({ NODE_ENV: "production", ERP_AMBIENTE: "treino" })).toMatch(/ERP_CHAVE_IP_LOJA vazia/);
  });
});
