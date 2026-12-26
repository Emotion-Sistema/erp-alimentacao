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

  it("só senha, primeiro nome, hora do pronto e modo: nenhum outro dado", async () => {
    const f = criarFontePainelFicticia({ agora: relogio().agora, online: () => true, cheio: true });
    const fila = await f.filaDoPainel(1);
    expect(fila.preparando.length).toBeGreaterThan(12);
    for (const s of [...fila.preparando, ...fila.prontos]) {
      expect(Object.keys(s).sort()).toEqual(["mesa", "modo", "origem", "primeiroNome", "prontoEm", "senha"]);
      expect(["totem", "app", "balcao"]).toContain(s.origem);
      expect(["aqui", "levar"]).toContain(s.modo);
      // Mesa só no Comer aqui.
      if (s.modo === "levar") expect(s.mesa).toBeNull();
      if (s.primeiroNome) expect(s.primeiroNome).not.toMatch(/\s/);
    }
  });

  it("mistura os dois modos (H3): Comer aqui e Levar, no roteiro e no painel cheio", async () => {
    const r = relogio();
    const f = criarFontePainelFicticia({ agora: r.agora, online: () => true });
    r.andar(60);
    const fila = await f.filaDoPainel(1);
    const modo = Object.fromEntries([...fila.preparando, ...fila.prontos].map((s) => [s.senha, s.modo]));
    expect(modo).toEqual({ "045": "aqui", "047": "aqui", "048": "levar", "049": "aqui", "050": "levar", "051": "aqui", "052": "levar" });
    const mesa = Object.fromEntries([...fila.preparando, ...fila.prontos].map((s) => [s.senha, s.mesa]));
    expect(mesa).toEqual({ "045": 7, "047": 3, "048": null, "049": 10, "050": null, "051": null, "052": null });
    const cheio = await criarFontePainelFicticia({ agora: relogio().agora, online: () => true, cheio: true }).filaDoPainel(1);
    expect(new Set(cheio.prontos.map((s) => s.modo))).toEqual(new Set(["aqui", "levar"]));
    // H97: a bancada aparece no painel cheio.
    expect(cheio.prontos.some((s) => s.mesa === "bancada")).toBe(true);
  });

  it("H96: pedidos do app (048 e 050) misturados com os do totem, nas duas colunas", async () => {
    const r = relogio();
    const f = criarFontePainelFicticia({ agora: r.agora, online: () => true });
    r.andar(60);
    const fila = await f.filaDoPainel(1);
    const origem = Object.fromEntries([...fila.preparando, ...fila.prontos].map((s) => [s.senha, s.origem]));
    expect(origem).toEqual({ "045": "totem", "047": "totem", "048": "app", "049": "totem", "050": "app", "051": "balcao", "052": "balcao" });
    expect(fila.prontos.some((s) => s.origem === "app")).toBe(true);
    expect(fila.preparando.some((s) => s.origem === "app")).toBe(true);
    const cheio = await criarFontePainelFicticia({ agora: relogio().agora, online: () => true, cheio: true }).filaDoPainel(1);
    expect(cheio.prontos.some((s) => s.origem === "app")).toBe(true);
    expect(cheio.preparando.some((s) => s.origem === "app")).toBe(true);
  });

  it("balcão (ideia 28): a 051 e a 052 entram aos 30 s e ficam prontas JUNTAS com a 049 aos 120 s", async () => {
    const r = relogio();
    const f = criarFontePainelFicticia({ agora: r.agora, online: () => true });
    r.andar(30);
    const antes = await f.filaDoPainel(1);
    expect(senhas(antes.preparando)).toEqual(["048", "049", "050", "051", "052"]);
    r.andar(89);
    expect(senhas((await f.filaDoPainel(1)).prontos)).not.toContain("049");
    r.andar(1);
    const juntas = await f.filaDoPainel(1);
    expect(senhas(juntas.prontos).slice(0, 3)).toEqual(["049", "051", "052"]);
    expect(juntas.prontos.filter((s) => s.origem === "balcao").map((s) => s.modo)).toEqual(["aqui", "levar"]);
    // No painel cheio e no `?senhas=N` também há pedidos do balcão, nas duas colunas.
    const cheio = await criarFontePainelFicticia({ agora: relogio().agora, online: () => true, cheio: true }).filaDoPainel(1);
    expect(cheio.prontos.some((s) => s.origem === "balcao")).toBe(true);
    expect(cheio.preparando.some((s) => s.origem === "balcao")).toBe(true);
    const muitas = await criarFontePainelFicticia({ agora: relogio().agora, online: () => true, quantidade: 20 }).filaDoPainel(1);
    expect(muitas.prontos.some((s) => s.origem === "balcao")).toBe(true);
    expect(muitas.preparando.some((s) => s.origem === "balcao")).toBe(true);
  });

  it("?senhas=N: N prontas e N em preparo, todas dentro do tempo do Pronto", async () => {
    for (const n of [1, 6, 20, 40, 80]) {
      const fila = await criarFontePainelFicticia({ agora: relogio().agora, online: () => true, quantidade: n }).filaDoPainel(1);
      expect(fila.prontos).toHaveLength(n);
      expect(fila.preparando).toHaveLength(n);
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
    expect(opcoesDoPainelPeloEndereco("?simular=semrede,cheio&etapa=pronto&modo=levar&mesa=12&senhas=40")).toEqual({
      semRede: true,
      cheio: true,
      etapa: "pronto",
      modo: "levar",
      mesa: 12,
      quantidade: 40,
    });
    expect(opcoesDoPainelPeloEndereco("?etapa=qualquer&modo=balcao&mesa=abc&senhas=0")).toEqual({ semRede: false, cheio: false, etapa: null, modo: null, mesa: null, quantidade: null });
    expect(opcoesDoPainelPeloEndereco("?senhas=201").quantidade).toBeNull();
    expect(opcoesDoPainelPeloEndereco("?mesa=nenhuma").mesa).toBe("nenhuma");
    expect(opcoesDoPainelPeloEndereco("?mesa=bancada").mesa).toBe("bancada");
    expect(opcoesDoPainelPeloEndereco("?mesa=0").mesa).toBeNull();
    expect(opcoesDoPainelPeloEndereco("?mesa=1000").mesa).toBeNull();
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
    expect(Object.keys(a).sort()).toEqual(["encontrado", "etapa", "lidoEm", "mesa", "modo", "previsao", "retirado", "senha"]);
  });

  it("o modo e a mesa saem do código (o de exemplo é Comer aqui, mesa 5); ?modo= e ?mesa= fixam", async () => {
    const f = criarFontePainelFicticia({ online: () => true });
    expect(await f.acompanharPedido(CODIGO)).toMatchObject({ modo: "aqui", mesa: 5 });
    expect(await f.acompanharPedido(CODIGO)).toMatchObject({ modo: "aqui", mesa: 5 });
    expect(await criarFontePainelFicticia({ online: () => true, modo: "levar", mesa: 12 }).acompanharPedido(CODIGO)).toMatchObject({ modo: "levar", mesa: null });
    expect(await criarFontePainelFicticia({ online: () => true, mesa: 12 }).acompanharPedido(CODIGO)).toMatchObject({ modo: "aqui", mesa: 12 });
    expect(await criarFontePainelFicticia({ online: () => true, mesa: "nenhuma" }).acompanharPedido(CODIGO)).toMatchObject({ modo: "aqui", mesa: null });
    expect(await criarFontePainelFicticia({ online: () => true, mesa: "bancada" }).acompanharPedido(CODIGO)).toMatchObject({ modo: "aqui", mesa: "bancada" });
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
