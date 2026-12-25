import { describe, expect, it } from "vitest";
import { MINUTOS_NO_PRONTO } from "../fonte/painel";
import { criarFontePainelFicticia, opcoesDoPainelPeloEndereco } from "../fonte/painel-ficticio";
import { primeiroNomeParaMostrar } from "../app/senha-pronta";

/** Relógio de mentira, avançado pelo teste. */
function relogio(inicio = Date.parse("2026-12-21T19:30:00-03:00")) {
  let t = inicio;
  return { agora: () => t, andar: (s: number) => (t += s * 1000) };
}
const senhas = (l: { senha: string }[]) => l.map((s) => s.senha);
const CODIGO = "exemplo-7Qm2xV9cLp4RtZ8a";

describe("painel de retirada (fonte fictícia)", () => {
  it("ao abrir: prontas da mais nova para a mais antiga, preparando na ordem de entrada", async () => {
    const r = relogio();
    const f = criarFontePainelFicticia({ agora: r.agora, online: () => true });
    expect(f.ficticia).toBe(true);
    const fila = await f.filaDoPainel(1);
    expect(senhas(fila.prontos)).toEqual(["046", "045"]);
    expect(senhas(fila.preparando)).toEqual(["047", "048", "049"]);
    expect(fila.preparando.every((s) => s.prontoEm === null)).toBe(true);
    expect(fila.prontos.every((s) => s.prontoEm !== null)).toBe(true);
  });

  it("a senha passa de Preparando para Pronto e entra no alto da coluna", async () => {
    const r = relogio();
    const f = criarFontePainelFicticia({ agora: r.agora, online: () => true });
    r.andar(10);
    const fila = await f.filaDoPainel(1);
    expect(senhas(fila.prontos)[0]).toBe("047");
    expect(senhas(fila.preparando)).not.toContain("047");
    expect(fila.prontos[0]!.primeiroNome).toBe("Ana");
  });

  it("sai do Pronto quando retiram ou depois do tempo, e não antes", async () => {
    const r = relogio();
    const f = criarFontePainelFicticia({ agora: r.agora, online: () => true });
    r.andar(39);
    expect(senhas((await f.filaDoPainel(1)).prontos)).toContain("046");
    r.andar(1); // 40 s: a 046 foi retirada
    expect(senhas((await f.filaDoPainel(1)).prontos)).not.toContain("046");
    // A 045 ficou pronta 200 s antes de abrir: sai aos MINUTOS_NO_PRONTO.
    r.andar(MINUTOS_NO_PRONTO * 60 - 200 - 40 - 1);
    expect(senhas((await f.filaDoPainel(1)).prontos)).toContain("045");
    r.andar(1);
    expect(senhas((await f.filaDoPainel(1)).prontos)).not.toContain("045");
  });

  it("só senha, primeiro nome e hora do pronto: nenhum outro dado", async () => {
    const f = criarFontePainelFicticia({ agora: relogio().agora, online: () => true, cheio: true });
    const fila = await f.filaDoPainel(1);
    expect(fila.preparando.length).toBeGreaterThan(12);
    for (const s of [...fila.preparando, ...fila.prontos]) {
      expect(Object.keys(s).sort()).toEqual(["primeiroNome", "prontoEm", "senha"]);
      if (s.primeiroNome) expect(s.primeiroNome).not.toMatch(/\s/);
    }
  });

  it("sem conexão a fonte falha (a TV mostra o aviso)", async () => {
    await expect(criarFontePainelFicticia({ semRede: true }).filaDoPainel(1)).rejects.toThrow();
    let online = false;
    const f = criarFontePainelFicticia({ online: () => online });
    await expect(f.filaDoPainel(1)).rejects.toThrow();
    online = true;
    await expect(f.filaDoPainel(1)).resolves.toBeTruthy();
  });

  it("lê as opções de revisão do endereço", () => {
    expect(opcoesDoPainelPeloEndereco("?simular=semrede,cheio&etapa=pronto")).toEqual({ semRede: true, cheio: true, etapa: "pronto" });
    expect(opcoesDoPainelPeloEndereco("?etapa=qualquer")).toEqual({ semRede: false, cheio: false, etapa: null });
  });
});

describe("acompanhe pelo celular (fonte fictícia)", () => {
  it("código fora do formato não é encontrado", async () => {
    const f = criarFontePainelFicticia({ online: () => true });
    expect(await f.acompanharPedido("abc")).toEqual({ encontrado: false });
    expect(await f.acompanharPedido("../../etc/passwd-aaaaaaaaaaaaa")).toEqual({ encontrado: false });
  });

  it("anda sozinho: Recebido, Preparando, Pronto e retirado; a previsão some quando fica pronto", async () => {
    const r = relogio();
    const f = criarFontePainelFicticia({ agora: r.agora, online: () => true });
    const a = await f.acompanharPedido(CODIGO);
    expect(a).toMatchObject({ encontrado: true, etapa: "recebido", retirado: false, previsao: { faixa: "15 a 20 min" } });
    r.andar(10);
    expect(await f.acompanharPedido(CODIGO)).toMatchObject({ etapa: "preparando", retirado: false });
    r.andar(30);
    expect(await f.acompanharPedido(CODIGO)).toMatchObject({ etapa: "pronto", retirado: false, previsao: null });
    r.andar(140);
    expect(await f.acompanharPedido(CODIGO)).toMatchObject({ etapa: "pronto", retirado: true });
  });

  it("a mesma senha para o mesmo código, e nenhum dado pessoal", async () => {
    const f = criarFontePainelFicticia({ online: () => true });
    const a = await f.acompanharPedido(CODIGO);
    const b = await criarFontePainelFicticia({ online: () => true }).acompanharPedido(CODIGO);
    expect(a.encontrado && b.encontrado && a.senha === b.senha).toBe(true);
    expect(Object.keys(a).sort()).toEqual(["encontrado", "etapa", "lidoEm", "previsao", "retirado", "senha"]);
  });

  it("etapa parada para revisar a tela", async () => {
    const f = criarFontePainelFicticia({ online: () => true, etapa: "preparando" });
    expect(await f.acompanharPedido(CODIGO)).toMatchObject({ etapa: "preparando" });
  });
});

describe("primeiro nome na tela (H4/H15)", () => {
  it("mostra só a primeira palavra e corta nome longo", () => {
    expect(primeiroNomeParaMostrar("Ana Maria Souza")).toBe("Ana");
    expect(primeiroNomeParaMostrar("  Bruno ")).toBe("Bruno");
    expect(primeiroNomeParaMostrar("")).toBeNull();
    expect(primeiroNomeParaMostrar(null)).toBeNull();
    expect(primeiroNomeParaMostrar("Maximilianoooo")).toBe("Maximiliano…");
  });
});
