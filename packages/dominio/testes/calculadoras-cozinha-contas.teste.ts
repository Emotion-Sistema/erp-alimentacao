/**
 * Calculadoras da cozinha (E32 PR 2, decisão 0083), as contas sem banco, conferidas contra exemplos feitos à mão (critério
 * do RC-16): escala de receita e rendimento (fator de correção e de cocção, com o custo real).
 */
import { describe, expect, it } from "vitest";
import { baseDoCustoDoRendimento, calcularRendimento, escalarReceita, Fracao, lerQuantidade, porcento, type FichaParaEscala, type ItemDaFicha } from "../src/index";
import { erroDe } from "./ajudas";

const q = (t: string) => lerQuantidade(t);
const item = (ordem: number, nome: string, unidade: "g" | "ml" | "un", quantidade: string | null, extra: Partial<ItemDaFicha> = {}): ItemDaFicha => ({
  ordem,
  ingredienteId: ordem,
  preparoId: null,
  nome,
  unidade,
  quantidade,
  opcional: false,
  medidaCaseira: null,
  observacao: null,
  ...extra,
});
const bolo = (extra: Partial<FichaParaEscala> = {}): FichaParaEscala => ({
  nome: "Bolo de cenoura",
  tipo: "produto",
  unidadeRendimento: null,
  versao: {
    numero: 3,
    rende: "10",
    criadaEm: "2026-12-20T12:00:00.000Z",
    itens: [item(1, "Farinha de trigo", "g", "500"), item(2, "Ovo", "un", "4"), item(3, "Leite", "ml", "300", { medidaCaseira: "1 xícara e meia" })],
  },
  completa: true,
  // Por porção (rende 10): 50 g de farinha, 0,4 ovo, 30 ml de leite.
  consumo: [
    { nome: "Farinha de trigo", exata: "50/1", unidade: "g" },
    { nome: "Ovo", exata: "2/5", unidade: "un" },
    { nome: "Leite", exata: "30/1", unidade: "ml" },
  ],
  ...extra,
});
const linhas = (r: ReturnType<typeof escalarReceita>, i: number) => r.grupos![i]!.linhas.map((l) => [l.nome, l.valor]);

describe("escala de receita (exemplos à mão)", () => {
  it("bolo que rende 10, para 25 porções: × 2,5; 1,25 kg de farinha, 10 ovos, 750 ml de leite", () => {
    const r = escalarReceita(bolo(), q("25"), null, new Date("2026-12-29T12:00:00Z"));
    // À mão: 25 ÷ 10 = 2,5; 500 g × 2,5 = 1.250 g; 4 × 2,5 = 10; 300 ml × 2,5 = 750 ml.
    expect(r).toMatchObject({ calculadora: "escala_de_receita", valor: "× 2,5", simulacao: false, periodo: null });
    expect(r.conta.map((p) => p.valor)).toEqual(["10 porções", "25 porções", "× 2,5"]);
    expect(linhas(r, 0)).toEqual([
      ["Farinha de trigo", "1,25 kg"],
      ["Ovo", "10 un"],
      ["Leite", "750 ml"],
    ]);
    expect(r.grupos![0]!.linhas[2]!.detalhe).toContain("medida caseira da receita de 1x: 1 xícara e meia");
    expect(linhas(r, 1)).toEqual([
      ["Farinha de trigo", "1,25 kg"],
      ["Ovo", "10 un"],
      ["Leite", "750 ml"],
    ]);
    expect(r.fontes[0]).toEqual({ nome: 'Ficha técnica "Bolo de cenoura", versão 3', origem: "Fichas técnicas", quando: "2026-12-20T12:00:00.000Z" });
    expect(r.avisos.join(" ")).toContain("medida caseira");
  });

  it("preparo em gramas: molho que rende 1.000 g, para 2.500 g; os crus abertos (0,3 g de tomate por g = 750 g)", () => {
    const molho: FichaParaEscala = {
      nome: "Molho da casa",
      tipo: "preparo",
      unidadeRendimento: "g",
      versao: { numero: 1, rende: "1000", criadaEm: "2026-12-01T10:00:00.000Z", itens: [item(1, "Tomate", "g", "300"), item(2, "Cebola", "g", "100")] },
      completa: true,
      consumo: [
        { nome: "Tomate", exata: "3/10", unidade: "g" },
        { nome: "Cebola", exata: "1/10", unidade: "g" },
      ],
    };
    const r = escalarReceita(molho, q("2500"), null);
    expect(r.valor).toBe("× 2,5");
    expect(r.conta[0]!.valor).toBe("1.000 g");
    expect(linhas(r, 0)).toEqual([
      ["Tomate", "750 g"],
      ["Cebola", "250 g"],
    ]);
    expect(linhas(r, 1)).toEqual([
      ["Tomate", "750 g"],
      ["Cebola", "250 g"],
    ]);
  });

  it("simulação: e se a mesma receita rendesse 12? Para 24, × 2 (os crus também); marcado como simulação", () => {
    const r = escalarReceita(bolo(), q("24"), q("12"));
    // À mão: 24 ÷ 12 = 2; farinha 500 × 2 = 1.000 g; crus: 50 g/porção × 24 × (10 ÷ 12) = 1.000 g.
    expect(r).toMatchObject({ valor: "× 2", simulacao: true });
    expect(r.numerosTrocados).toEqual(["Rendimento: 12 porções (na ficha: 10 porções)"]);
    expect(r.conta[0]).toMatchObject({ simulado: true, valor: "12 porções" });
    expect(linhas(r, 0)[0]).toEqual(["Farinha de trigo", "1 kg"]);
    expect(linhas(r, 1)[0]).toEqual(["Farinha de trigo", "1 kg"]);
  });

  it("fator que não fecha: 10 de uma receita que rende 3 é cerca de × 3,3333 (a conta continua exata por baixo)", () => {
    const r = escalarReceita(bolo({ versao: { ...bolo().versao, rende: "3", itens: [item(1, "Ovo", "un", "3")] } }), q("10"), null);
    expect(r.valor).toBe("× cerca de 3,3333");
    // 3 ovos × 10/3 = 10 ovos exatos, sem 9,9999.
    expect(linhas(r, 0)).toEqual([["Ovo", "10 un"]]);
  });

  it("ficha com pendência: item sem quantidade fica fora, os crus não aparecem, e os avisos dizem por quê", () => {
    const r = escalarReceita(bolo({ completa: false, consumo: [], versao: { ...bolo().versao, itens: [item(1, "Farinha de trigo", "g", "500"), item(2, "Sal", "g", null)] } }), q("20"), null);
    expect(linhas(r, 0)).toEqual([
      ["Farinha de trigo", "1 kg"],
      ["Sal", "sem quantidade na ficha"],
    ]);
    expect(r.grupos).toHaveLength(1);
    expect(r.avisos.join(" ")).toMatch(/pendências.*1 item está sem quantidade/s);
  });

  it("o aviso da ficha com pendência diz qual falta (revisão do PR 718, L6)", () => {
    const pendencias = ["Item sem quantidade: Sal", "Preparo em ciclo: Molho", "Ingrediente desativado: Cebola", "Pendência anotada: conferir"];
    const r = escalarReceita(bolo({ completa: false, consumo: [], pendencias }), q("10"), null);
    const aviso = r.avisos.find((a) => a.startsWith("A ficha tem pendências"))!;
    expect(aviso).toContain("(Item sem quantidade: Sal; Preparo em ciclo: Molho; Ingrediente desativado: Cebola; e mais 1)");
  });

  it("ficha sem rendimento: recusa e pede o rendimento para simular", async () => {
    const e = await erroDe(Promise.resolve().then(() => escalarReceita(bolo({ versao: { ...bolo().versao, rende: null } }), q("10"), null)));
    expect(e.message).toContain("não diz quanto rende");
    expect(escalarReceita(bolo({ versao: { ...bolo().versao, rende: null }, completa: false, consumo: [] }), q("10"), q("5")).valor).toBe("× 2");
  });
});

const kg = (t: string) => ({ quantidade: q(t), unidade: "kg" });
const g = (t: string) => ({ quantidade: q(t), unidade: "g" });
const grupo = (r: ReturnType<typeof calcularRendimento>, titulo: string) => r.grupos!.find((x) => x.titulo.startsWith(titulo))!.linhas.map((l) => [l.nome, l.valor]);
const vazio = { ingrediente: null, bruto: null, limpo: null, cru: null, pronto: null, comValores: true, custo: null };

describe("rendimento (exemplos à mão)", () => {
  it("cenoura: 1 kg bruto, 800 g limpo → fator de correção 1,25, aproveitamento 80%, perda 20% (200 g)", () => {
    const r = calcularRendimento({ ...vazio, bruto: kg("1"), limpo: g("800") });
    // À mão: 1.000 ÷ 800 = 1,25; 800 ÷ 1.000 = 80%.
    expect(r.valor).toBe("Fator de correção 1,25");
    expect(grupo(r, "Limpeza")).toEqual([
      ["Peso bruto (como chega)", "1 kg"],
      ["Peso limpo (pronto para usar)", "800 g"],
      ["Fator de correção", "1,25"],
      ["Aproveitamento", "80%"],
      ["Perda na limpeza", "20%"],
    ]);
    expect(r.grupos![0]!.linhas[4]!.detalhe).toBe("200 g");
    expect(r.simulacao).toBe(false);
  });

  it("arroz: 500 g cru, 1,25 kg pronto → fator de cocção 0,4, rende 250%", () => {
    const r = calcularRendimento({ ...vazio, cru: g("500"), pronto: kg("1,25") });
    expect(r.valor).toBe("Fator de cocção 0,4");
    expect(grupo(r, "Cozimento")).toEqual([
      ["Peso cru", "500 g"],
      ["Peso pronto", "1,25 kg"],
      ["Fator de cocção", "0,4"],
      ["Rende pronto", "250%"],
    ]);
  });

  it("custo real: R$ 10,00 o kg comprado; limpo R$ 12,50; pronto R$ 5,00 (10 × 1,25 × 0,4)", () => {
    const r = calcularRendimento({
      ...vazio,
      ingrediente: { nome: "Batata", base: "g" },
      bruto: kg("1"),
      limpo: g("800"),
      cru: g("800"),
      pronto: kg("2"),
      custo: { porBase: new Fracao(1000n, 1000n), origem: "cadastro", quando: "2026-12-10T12:00:00.000Z" },
    });
    expect(r.valor).toBe("Fator de correção 1,25 · Fator de cocção 0,4");
    expect(grupo(r, "Custo real")).toEqual([
      ["Comprado (bruto), por kg", "R$ 10,00"],
      ["Limpo, por kg", "R$ 12,50"],
      ["Pronto, por kg", "R$ 5,00"],
    ]);
    expect(r.fontes.map((f) => f.origem)).toEqual(["Digitados por você (o que a cozinha pesou)", "Cadastro de ingredientes"]);
    expect(r.simulacao).toBe(false);
  });

  it("custo digitado é simulação; arredonda só no fim, meio para cima (R$ 3,33 × 1,5 = R$ 4,995 → R$ 5,00)", () => {
    const r = calcularRendimento({ ...vazio, bruto: kg("1,5"), limpo: kg("1"), custo: { porBase: new Fracao(333n, 1000n), origem: "simulacao", quando: null } });
    expect(grupo(r, "Custo real")).toEqual([
      ["Comprado (bruto), por kg", "R$ 3,33"],
      ["Limpo, por kg", "R$ 5,00"],
    ]);
    expect(r.simulacao).toBe(true);
    expect(r.numerosTrocados).toEqual(["Custo: R$ 3,33 por kg"]);
  });

  it("sem custos.ver: nenhum R$ aparece, mesmo se o custo chegasse", () => {
    const r = calcularRendimento({ ...vazio, comValores: false, bruto: kg("1"), limpo: g("800"), custo: { porBase: Fracao.UM, origem: "cadastro", quando: null } });
    expect(JSON.stringify(r)).not.toContain("R$");
    expect(r.grupos!.map((x) => x.titulo)).toEqual(["Limpeza (fator de correção)"]);
  });

  it("só com os pesos digitados o selo diz \"Pesos que você digitou\", não \"Números do sistema\" (PR 718, L1)", () => {
    expect(calcularRendimento({ ...vazio, bruto: kg("1"), limpo: g("800") }).entradaDigitada).toBe("Pesos que você digitou");
  });

  it("porcentagem minúscula: \"menos de 0,01%\", nunca \"cerca de 0%\" (PR 718, L4)", () => {
    expect(porcento(new Fracao(1n, 100_000n))).toBe("menos de 0,01%");
    expect(porcento(new Fracao(1n, 3n))).toBe("cerca de 33,33%");
    expect(porcento(Fracao.ZERO)).toBe("0%");
    const r = calcularRendimento({ ...vazio, bruto: kg("10000"), limpo: g("0,0001") });
    expect(grupo(r, "Limpeza")[3]).toEqual(["Aproveitamento", "menos de 0,01%"]);
  });

  it("custo irreal (acima do maior número exato) é recusado com frase simples, nunca \"R$ 9.9.999...e+22\" (PR 718, L3)", async () => {
    const e = await erroDe(
      Promise.resolve().then(() => calcularRendimento({ ...vazio, bruto: kg("10000000"), limpo: g("0,0001"), custo: { porBase: new Fracao(10n ** 12n), origem: "simulacao", quando: null } })),
    );
    expect(e.codigo).toBe("dados_invalidos");
    expect(e.message).toContain("grandes demais");
  });

  it("a medida do custo: a do ingrediente; sem ele, a do primeiro peso preenchido (cru 10 un → por un) (PR 718, L2)", () => {
    const p = (quantidade: string, unidade: string) => ({ quantidade, unidade });
    expect(baseDoCustoDoRendimento(null, [p("", "kg"), p("", "g"), p("10", "un"), p("8", "un")])).toBe("un");
    expect(baseDoCustoDoRendimento(null, [null, null, p("2", "l"), null])).toBe("ml");
    expect(baseDoCustoDoRendimento("ml", [p("1", "kg"), null, null, null])).toBe("ml");
    expect(baseDoCustoDoRendimento(null, [null, null, null, null])).toBe("g");
  });

  it("recusas: nada informado, par incompleto, limpo maior que bruto, medidas misturadas, medida diferente do ingrediente", async () => {
    const casos: [Parameters<typeof calcularRendimento>[0], string][] = [
      [vazio, "Informe o peso bruto e o limpo"],
      [{ ...vazio, bruto: kg("1") }, "peso bruto e o peso limpo"],
      [{ ...vazio, pronto: kg("1") }, "peso cru e o peso pronto"],
      [{ ...vazio, bruto: g("500"), limpo: g("600") }, "não pode ser maior que o bruto"],
      [{ ...vazio, bruto: kg("1"), limpo: { quantidade: q("1"), unidade: "l" } }, "mesma medida"],
      [{ ...vazio, ingrediente: { nome: "Leite", base: "ml" }, bruto: kg("1"), limpo: kg("1") }, "conta em volume"],
    ];
    for (const [e, msg] of casos) {
      const erro = await erroDe(Promise.resolve().then(() => calcularRendimento(e)));
      expect(erro.codigo, msg).toBe("dados_invalidos");
      expect(erro.message, msg).toContain(msg);
    }
  });
});
