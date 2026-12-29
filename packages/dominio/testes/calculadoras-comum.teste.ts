/**
 * Calculadoras (E32, decisão 0083), parte sem banco: quem vê cada calculadora (H1, tabela escrita à parte de propósito,
 * como a da matriz), o formato comum do resultado e o conversor, conferido contra exemplos feitos à mão (critério do RC-16).
 */
import { describe, expect, it } from "vitest";
import {
  ACAO_DA_TELA_DE_CALCULADORAS,
  CALCULADORAS,
  CARGOS,
  converterQuantidade,
  calculadorasDoCargo,
  calculadorasParaATela,
  Fracao,
  IDS_DAS_CALCULADORAS,
  lerQuantidade,
  MENSAGEM_DO_PONTO_DE_MILHAR,
  montarResultado,
  pode,
  podeVerCalculadora,
  textoDaFracao,
  UNIDADES_PADRAO_DO_CONVERSOR,
  veValoresDaCalculadora,
  type Cargo,
  type IdDaCalculadora,
  type UnidadeDoConversor,
} from "../src/index";
import { erroDe } from "./ajudas";

const TODAS: IdDaCalculadora[] = [...IDS_DAS_CALCULADORAS];
/** H1 (decisão 0083): o gerente (não sócio) vê o que usa só os custos da área, nada que revele o faturamento. */
const DO_GERENTE: IdDaCalculadora[] = ["conversor", "escala_de_receita", "rendimento", "custo_do_prato", "desperdicio", "cmv_real", "cmv_teorico_x_real", "mercadoria"];
/** H1: supervisor e cozinha veem rendimento, escala, conversor e o desperdício da própria área (sem R$). */
const DA_COZINHA: IdDaCalculadora[] = ["conversor", "escala_de_receita", "rendimento", "desperdicio"];

const ESPERADO: Record<Cargo, IdDaCalculadora[]> = {
  dono: TODAS,
  administrador: TODAS,
  gerente_geral: TODAS,
  financeiro: TODAS,
  programador: TODAS,
  gerente: DO_GERENTE,
  supervisor: DA_COZINHA,
  cozinheira: DA_COZINHA,
  // Hipótese da 0083: o auxiliar de cozinha não vê ficha técnica nem cadastro hoje; sem calculadora até o responsável dizer.
  auxiliar_cozinha: [],
  atendente: [],
  caixa: [],
  motoboy: [],
  contador: [],
};

/** Quem vê valores em R$ nas calculadoras que escondem valores (rendimento, desperdício, mercadoria). */
const SEM_VALORES: Partial<Record<Cargo, IdDaCalculadora[]>> = { supervisor: ["rendimento", "desperdicio"], cozinheira: ["rendimento", "desperdicio"] };

const u = (codigo: string): UnidadeDoConversor => UNIDADES_PADRAO_DO_CONVERSOR.find((x) => x.codigo === codigo)!;
const emb = (nome: string, base: "g" | "ml" | "un", quantidadeBase: string): UnidadeDoConversor => ({ codigo: "emb:1", nome, base, quantidadeBase, origem: "cadastro" });
const q = (t: string) => lerQuantidade(t);

describe("catálogo das calculadoras (RC-16)", () => {
  it("as 16 do RC-16, cada uma uma vez, com grupo, pergunta e conta", () => {
    expect(CALCULADORAS).toHaveLength(16);
    expect(new Set(CALCULADORAS.map((c) => c.id)).size).toBe(16);
    for (const c of CALCULADORAS) {
      expect(c.pergunta.length, c.id).toBeGreaterThan(10);
      expect(c.conta.length, c.id).toBeGreaterThan(10);
      expect(c.quemVe.umaDe.length, c.id).toBeGreaterThan(0);
    }
  });

  it("prontas até o PR 2: o conversor, a escala de receita e o rendimento (as outras aparecem como em construção)", () => {
    expect(CALCULADORAS.filter((c) => c.pronta).map((c) => c.id)).toEqual(["conversor", "escala_de_receita", "rendimento"]);
  });

  it("respostas de 29/12/2026: CMV real só com contagem, teórico sempre; desperdício sem meta; preço nunca muda sozinho", () => {
    const conta = (id: IdDaCalculadora) => CALCULADORAS.find((c) => c.id === id)!.conta;
    expect(conta("cmv_real")).toContain("contagem");
    expect(conta("cmv_teorico_x_real")).toContain("aparece sempre");
    expect(conta("desperdicio")).toContain("sem meta fixa");
    expect(conta("preco_de_venda")).toContain("nunca muda o preço sozinha");
  });
});

describe("quem vê cada calculadora (H1 da decisão 0083)", () => {
  it.each(CARGOS)("%s vê exatamente as calculadoras esperadas", (cargo) => {
    expect(calculadorasDoCargo(cargo).map((c) => c.id).sort()).toEqual([...ESPERADO[cargo]].sort());
    for (const id of IDS_DAS_CALCULADORAS) expect(podeVerCalculadora(cargo, id), `${cargo} ${id}`).toBe(ESPERADO[cargo].includes(id));
  });

  it.each(CARGOS)("%s: valores em R$ só com custos.ver (nas que escondem)", (cargo) => {
    for (const id of ESPERADO[cargo]) expect(veValoresDaCalculadora(cargo, id), `${cargo} ${id}`).toBe(!(SEM_VALORES[cargo] ?? []).includes(id));
    // Quem não abre a calculadora também não vê valor dela.
    for (const id of IDS_DAS_CALCULADORAS.filter((i) => !ESPERADO[cargo].includes(i))) expect(veValoresDaCalculadora(cargo, id), `${cargo} ${id}`).toBe(false);
  });

  it("nada do que usa o faturamento vai ao gerente (não sócio), ao supervisor nem à cozinha", () => {
    const deNegocio = CALCULADORAS.filter((c) => c.quemVe.umaDe.includes("calculadoras.negocio")).map((c) => c.id);
    expect(deNegocio.sort()).toEqual(["cmv_percentual", "custo_da_entrega", "mao_de_obra", "margem_de_contribuicao", "ponto_de_equilibrio", "preco_de_venda", "preco_por_canal", "promocao_e_combo"]);
    for (const c of ["gerente", "supervisor", "cozinheira", "caixa"] as const) for (const id of deNegocio) expect(podeVerCalculadora(c, id), `${c} ${id}`).toBe(false);
  });

  it("quem vê alguma calculadora tem a ação da tela; quem tem a ação da tela vê ao menos o conversor", () => {
    expect(ACAO_DA_TELA_DE_CALCULADORAS).toBe("cadastros.ver");
    for (const c of CARGOS) {
      if (calculadorasDoCargo(c).length > 0) expect(pode(c, ACAO_DA_TELA_DE_CALCULADORAS), c).toBe(true);
      if (pode(c, ACAO_DA_TELA_DE_CALCULADORAS)) expect(podeVerCalculadora(c, "conversor"), c).toBe(true);
    }
  });

  it("as calculadoras com conta por área (decisão 0083, item 2): custo do prato, desperdício, CMV e mercadoria", () => {
    expect(CALCULADORAS.filter((c) => c.quemVe.porArea).map((c) => c.id).sort()).toEqual(["cmv_real", "cmv_teorico_x_real", "custo_do_prato", "desperdicio", "mercadoria"]);
  });

  it("a tela e a API recebem as calculadoras sem a regra interna (nomes das ações)", () => {
    for (const c of CARGOS) {
      const tela = calculadorasParaATela(c);
      expect(tela.map((x) => x.id)).toEqual(calculadorasDoCargo(c).map((x) => x.id));
      for (const x of tela) expect(Object.keys(x)).not.toContain("quemVe");
      expect(JSON.stringify(tela)).not.toMatch(/\b(custos|cadastros|calculadoras|estoque|compras)\.[a-z_]+/);
    }
  });

  it("sem cargo ativo, nenhuma", () => {
    expect(calculadorasDoCargo(null)).toEqual([]);
    expect(podeVerCalculadora(undefined, "conversor")).toBe(false);
  });
});

describe("formato comum do resultado", () => {
  const base = { calculadora: "conversor" as const, valor: "1", frase: "1", fontes: [], periodo: null, avisos: [] };
  it("sem número trocado não é simulação; com número trocado é", () => {
    expect(montarResultado({ ...base, conta: [], numerosTrocados: [] }).simulacao).toBe(false);
    const r = montarResultado({ ...base, conta: [{ texto: "x", valor: "1", simulado: true }], numerosTrocados: ["caixa = 10 un"], calculadoEm: new Date("2026-12-29T12:00:00Z") });
    expect(r.simulacao).toBe(true);
    expect(r.calculadoEm).toBe("2026-12-29T12:00:00.000Z");
  });
  it("passo simulado sem dizer o número trocado é erro de programa (nunca passa sem a marca)", () => {
    expect(() => montarResultado({ ...base, conta: [{ texto: "x", valor: "1", simulado: true }], numerosTrocados: [] })).toThrow();
  });
});

describe("conversor de unidades e embalagens (exemplos feitos à mão)", () => {
  it("2,5 kg = 2.500 g; 2.500 g = 2,5 kg", () => {
    // À mão: 2,5 × 1.000 = 2.500.
    expect(converterQuantidade(q("2,5"), u("kg"), u("g"))).toMatchObject({ texto: "2.500", aproximado: false });
    expect(converterQuantidade(q("2500"), u("g"), u("kg")).texto).toBe("2,5");
  });
  it("750 ml = 0,75 L; 1,25 L = 1.250 ml", () => {
    expect(converterQuantidade(q("750"), u("ml"), u("l")).texto).toBe("0,75");
    expect(converterQuantidade(q("1,25"), u("l"), u("ml")).texto).toBe("1.250");
  });
  it("2 caixas de 12 un = 24 un = 2 dz; 30 un = 2,5 dz", () => {
    const caixa = emb("caixa", "un", "12");
    // À mão: 2 × 12 = 24 un; 24 ÷ 12 = 2 dz.
    expect(converterQuantidade(q("2"), caixa, u("un")).texto).toBe("24");
    expect(converterQuantidade(q("2"), caixa, u("dz")).texto).toBe("2");
    expect(converterQuantidade(q("30"), u("un"), u("dz")).texto).toBe("2,5");
  });
  it("saco de 25 kg: 3 sacos = 75 kg; 10 kg = 0,4 saco", () => {
    const saco = emb("saco 25 kg", "g", "25000");
    // À mão: 3 × 25.000 g = 75.000 g = 75 kg; 10.000 ÷ 25.000 = 0,4.
    expect(converterQuantidade(q("3"), saco, u("kg")).texto).toBe("75");
    expect(converterQuantidade(q("10"), u("kg"), saco).texto).toBe("0,4");
  });
  it("conta que não fecha em 4 casas sai arredondada e marcada (1 un = 0,0833 dz), sem perder a conta exata", () => {
    const r = converterQuantidade(q("1"), u("un"), u("dz"));
    expect(r).toMatchObject({ texto: "0,0833", aproximado: true });
    // A fração exata continua 1/12: volta a 1 un sem erro de arredondamento.
    expect(r.exato.vezes(new Fracao(12n)).n).toBe(1n);
    expect(converterQuantidade(q("2"), emb("caixa", "un", "3"), emb("pacote", "un", "9")).texto).toBe("0,6667");
  });
  it("recusa medidas diferentes (quilo em litro: o conversor nunca chuta densidade)", async () => {
    const e = await erroDe(Promise.resolve().then(() => converterQuantidade(q("1"), u("kg"), u("l"))));
    expect(e.codigo).toBe("dados_invalidos");
    expect(e.message).toContain("medidas diferentes");
  });
  it("a quantidade: vírgula decimal; ponto com zero à esquerda é decimal; ponto de milhar recusado (revisão do PR 702)", async () => {
    const valor = (t: string) => textoDaFracao(q(t)).texto;
    expect(valor("0.5")).toBe("0,5");
    expect(valor("0.500")).toBe("0,5");
    expect(valor("0.250")).toBe("0,25");
    expect(valor("00.500")).toBe("0,5");
    expect(valor("0,500")).toBe("0,5");
    expect(valor("1,5")).toBe("1,5");
    expect(valor("1500")).toBe("1.500");
    // Revisão do PR 702 (N1): só três dígitos depois do ponto podem ser milhar; um, dois ou quatro são decimais.
    for (const t of ["1.5", "1.50", "1.5000"]) expect(valor(t), t).toBe("1,5");
    for (const milhar of ["1.500", "12.250", "2.500", "1.000.000", "1.500,5", "0.500,5"]) {
      const e = await erroDe(Promise.resolve().then(() => lerQuantidade(milhar)));
      expect(e.codigo, milhar).toBe("dados_invalidos");
      expect(e.message, milhar).toBe(MENSAGEM_DO_PONTO_DE_MILHAR);
    }
    for (const ruim of ["0", "-1", "abc", "1,23456", "", "1e3", "99999999999"]) {
      const e = await erroDe(Promise.resolve().then(() => lerQuantidade(ruim)));
      expect(e.codigo, ruim).toBe("dados_invalidos");
    }
  });
});
