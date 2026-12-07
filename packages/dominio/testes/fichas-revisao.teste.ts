/**
 * Revisar a ficha antes de salvar (decisão 0042, parte 5). Contra PostgreSQL real, com receitas inventadas.
 * - `diferencaDaFicha`: só o que mudou, por parte ("Queijo: 120 g, era 100 g"); nada mudou = nada a gravar.
 * - `previaDaFicha`: a mesma conta da gravação, SEM gravar (nenhuma versão nova, nenhuma auditoria), custo
 *   só para quem tem `custos.ver`, e o mesmo custo que a ficha passa a ter depois de salva.
 * - Visões da lista de fichas (`fichaNaVisao`, `contarVisoesDeFichas`) sobre o painel de verdade.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  contarVisoesDeFichas,
  diferencaDaFicha,
  ErroDeRegra,
  fichaNaVisao,
  nomeDaVisaoDeFichas,
  painelDeFichas,
  previaDaFicha,
  respostaDaPrevia,
  salvarCategoria,
  salvarCustoDeReferencia,
  salvarFicha,
  salvarIngrediente,
  salvarLimiteDeCusto,
  salvarProduto,
  verFicha,
  verVersaoDaFicha,
  visoesDeFichas,
  type Ator,
  type ReceitaParaComparar,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let cozinheira: Ator;
let atendente: Ator;
let financeiro: Ator;
let cat: number;
const sufixo = randomUUID().slice(0, 8).replace(/[0-9a-f]/g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]!);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${String.fromCharCode(97 + (n++ % 26))}${Math.floor(n / 26)}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  atendente = await atorDoCargo(db, "atendente");
  financeiro = await atorDoCargo(db, "financeiro");
  cat = (await salvarCategoria(db, gerente, { nome: `Revisão ${sufixo}` })).id;
});
afterAll(async () => {
  await salvarLimiteDeCusto(db, gerente, { limiteCustoPb: 3500 });
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function ingrediente(base: string, unidadeBase: "g" | "ml" | "un", custo?: [number, string]): Promise<{ id: number; nome: string }> {
  const n = nome(base);
  const g = await salvarIngrediente(db, gerente, { nome: n, unidadeBase, area: "cozinha" });
  if (custo) await salvarCustoDeReferencia(db, gerente, { ingredienteId: g.id, custoCentavos: custo[0], quantidade: custo[1] });
  return { id: g.id, nome: n };
}
const produto = async (preco = 2000) => salvarProduto(db, gerente, { nome: nome("Lanche"), categoriaId: cat, precoCentavos: preco });

type Item = { ingredienteId?: number; preparoId?: number; quantidade: string | null; opcional?: boolean; medidaCaseira?: string };
const receita = (itens: Item[], rende: string | null = "1", extra: Record<string, unknown> = {}) => ({ rende, itens, ...extra });

const contar = async (tabela: "ficha_versao" | "auditoria", fichaId: number) =>
  tabela === "ficha_versao"
    ? Number((await sql<{ n: string }>`SELECT count(*) AS n FROM ficha_versao WHERE ficha_id = ${fichaId}`.execute(db)).rows[0]!.n)
    : Number((await sql<{ n: string }>`SELECT count(*) AS n FROM auditoria WHERE alvo_tipo = 'ficha' AND alvo_id = ${String(fichaId)}`.execute(db)).rows[0]!.n);

/** Lanche com pão (R$ 1,20 a unidade) e queijo (R$ 50,00 o kg), preço R$ 20,00. */
async function cenarioLanche() {
  const pao = await ingrediente("Pão", "un", [1200, "10"]);
  const queijo = await ingrediente("Queijo", "g", [5000, "1000"]);
  const p = await produto(2000);
  const ficha = await salvarFicha(db, gerente, {
    tipo: "produto",
    produtoId: p.id,
    receita: receita(
      [
        { ingredienteId: pao.id, quantidade: "1" },
        { ingredienteId: queijo.id, quantidade: "100", medidaCaseira: "3 fatias" },
      ],
      "1",
      { tempoMin: 10, etapas: [{ texto: "Montar", minutos: 3 }], pendencias: ["Conferir o peso do queijo"] },
    ),
  });
  return { pao, queijo, p, ficha };
}

describe("diferença entre a versão gravada e a editada (sem banco)", () => {
  const base: ReceitaParaComparar = {
    rende: "1",
    porcaoQuantidade: null,
    porcaoUnidade: null,
    tempoMin: 10,
    validadeDias: null,
    etapas: [{ texto: "Grelhar", minutos: 5 }],
    equipamentos: ["Chapa"],
    observacoes: null,
    itens: [
      { ordem: 1, ingredienteId: 1, preparoId: null, nome: "Pão", unidade: "un", quantidade: "1", opcional: false, medidaCaseira: null, observacao: null },
      { ordem: 2, ingredienteId: 2, preparoId: null, nome: "Hambúrguer", unidade: "g", quantidade: "100", opcional: false, medidaCaseira: null, observacao: null },
      { ordem: 3, ingredienteId: 3, preparoId: null, nome: "Alface", unidade: "g", quantidade: "15", opcional: false, medidaCaseira: null, observacao: null },
      { ordem: 4, ingredienteId: null, preparoId: 9, nome: "Molho da casa", unidade: "ml", quantidade: "20.5", opcional: false, medidaCaseira: "1 colher", observacao: null },
    ],
    pendencias: ["Pesar o molho"],
  };

  it("igual (mesmo com zeros diferentes no decimal): nada mudou", () => {
    const igual = { ...base, itens: base.itens.map((i) => (i.quantidade === "20.5" ? { ...i, quantidade: "20.500" } : i)) };
    const d = diferencaDaFicha(base, igual, { rendeEm: null });
    expect(d).toEqual({ nadaMudou: true, partes: [], itensSemMudanca: ["Pão: 1 un", "Hambúrguer: 100 g", "Alface: 15 g", "Molho da casa: 20,5 ml"] });
  });

  it("só o que mudou, por parte, com o valor de antes", () => {
    const editada: ReceitaParaComparar = {
      ...base,
      rende: "2",
      porcaoQuantidade: "150",
      porcaoUnidade: "g",
      tempoMin: 12,
      validadeDias: 1,
      etapas: [{ texto: "Grelhar", minutos: 6 }, { texto: "Montar", minutos: null }],
      equipamentos: ["Chapa", "Faca"],
      observacoes: "Servir quente",
      itens: [
        base.itens[1]!.ingredienteId === 2 ? { ...base.itens[1]!, ordem: 1, quantidade: "120" } : base.itens[1]!,
        { ...base.itens[0]!, ordem: 2 },
        { ...base.itens[3]!, opcional: true, medidaCaseira: null },
        { ordem: 4, ingredienteId: 5, preparoId: null, nome: "Bacon", unidade: "g", quantidade: "30", opcional: false, medidaCaseira: null, observacao: null },
      ],
      pendencias: ["Trocar o pão"],
    };
    const d = diferencaDaFicha(base, editada, { rendeEm: null });
    expect(d.nadaMudou).toBe(false);
    expect(d.partes.map((p) => p.parte)).toEqual(["itens", "rendimento", "preparo", "pendencias", "observacoes"]);
    const de = (parte: string) => d.partes.find((p) => p.parte === parte)!.linhas;
    expect(de("itens")).toEqual([
      { tipo: "mudou", texto: "Hambúrguer: 120 g, era 100 g" },
      { tipo: "mudou", texto: "Molho da casa: passou a ser opcional" },
      { tipo: "mudou", texto: 'Molho da casa: sem medida caseira, era "1 colher"' },
      { tipo: "entrou", texto: "Bacon: 30 g" },
      { tipo: "saiu", texto: "Alface: 15 g" },
      { tipo: "mudou", texto: "A ordem dos itens mudou" },
    ]);
    // O pão não mudou (só a posição): fica no recolhido "sem mudança".
    expect(d.itensSemMudanca).toEqual(["Pão: 1 un"]);
    expect(de("rendimento")).toEqual([
      { tipo: "mudou", texto: "Rende: 2 porções, era 1 porção" },
      { tipo: "mudou", texto: "Porção: 150 g, era sem valor" },
      { tipo: "mudou", texto: "Tempo de preparo: 12 min, era 10 min" },
      { tipo: "mudou", texto: "Validade: 1 dia, era sem valor" },
    ]);
    expect(de("preparo")).toEqual([
      { tipo: "mudou", texto: "Etapa 1: 6 min, era 5 min" },
      { tipo: "entrou", texto: "Etapa 2: Montar" },
      { tipo: "entrou", texto: "Equipamento: Faca" },
    ]);
    expect(de("pendencias")).toEqual([
      { tipo: "entrou", texto: "Pendência anotada: Trocar o pão" },
      { tipo: "saiu", texto: "Pendência resolvida: Pesar o molho" },
    ]);
    expect(de("observacoes")).toEqual([{ tipo: "entrou", texto: "Servir quente" }]);
  });

  it("preparo: nome e rendimento na unidade dele; quantidade apagada vira 'sem quantidade'", () => {
    const editada = { ...base, rende: "1500", itens: base.itens.map((i) => (i.ingredienteId === 3 ? { ...i, quantidade: null } : i)) };
    const d = diferencaDaFicha({ ...base, rende: "1000" }, editada, { rendeEm: "g", nome: { antes: "Molho", depois: "Molho especial" } });
    expect(d.partes.find((p) => p.parte === "itens")!.linhas).toEqual([{ tipo: "mudou", texto: "Alface: sem quantidade, era 15 g" }]);
    expect(d.partes.find((p) => p.parte === "rendimento")!.linhas).toEqual([
      { tipo: "mudou", texto: "Nome: Molho especial, era Molho" },
      { tipo: "mudou", texto: "Rende: 1500 g, era 1000 g" },
    ]);
  });

  it("mesma quantidade com outra unidade é mudança; só a ordem das pendências também", () => {
    const comDuas = { ...base, pendencias: ["Pesar o molho", "Trocar o pão"] };
    const editada: ReceitaParaComparar = {
      ...comDuas,
      itens: base.itens.map((i) => (i.ingredienteId === 3 ? { ...i, unidade: "ml" as const } : i)),
      pendencias: ["Trocar o pão", "Pesar o molho"],
    };
    const d = diferencaDaFicha(comDuas, editada, { rendeEm: null });
    expect(d.partes).toEqual([
      { parte: "itens", linhas: [{ tipo: "mudou", texto: "Alface: 15 ml, era 15 g" }] },
      { parte: "pendencias", linhas: [{ tipo: "mudou", texto: "A ordem das pendências mudou" }] },
    ]);
    expect(d.itensSemMudanca).not.toContain("Alface: 15 g");
    // Sem quantidade nos dois lados, a unidade não diz nada: não é mudança.
    const semQtd = { ...base, itens: base.itens.map((i) => (i.ingredienteId === 3 ? { ...i, quantidade: null } : i)) };
    const semQtdMl = { ...semQtd, itens: semQtd.itens.map((i) => (i.ingredienteId === 3 ? { ...i, unidade: "ml" as const } : i)) };
    expect(diferencaDaFicha(semQtd, semQtdMl, { rendeEm: null }).nadaMudou).toBe(true);
    // Porção com a mesma quantidade e outra unidade.
    const porcao = diferencaDaFicha({ ...base, porcaoQuantidade: "200", porcaoUnidade: "g" }, { ...base, porcaoQuantidade: "200", porcaoUnidade: "ml" }, { rendeEm: null });
    expect(porcao.partes).toEqual([{ parte: "rendimento", linhas: [{ tipo: "mudou", texto: "Porção: 200 ml, era 200 g" }] }]);
  });

  it("ficha sem receita ainda: tudo entra", () => {
    const d = diferencaDaFicha(null, base, { rendeEm: null });
    expect(d.nadaMudou).toBe(false);
    expect(d.partes.find((p) => p.parte === "itens")!.linhas.every((l) => l.tipo === "entrou")).toBe(true);
    expect(d.itensSemMudanca).toEqual([]);
  });
});

describe("prévia da ficha (PostgreSQL real)", () => {
  it("mostra o custo novo e só o que mudou, sem gravar nada", async () => {
    const { pao, queijo, ficha } = await cenarioLanche();
    const id = ficha.resumo.id;
    const versoes = await contar("ficha_versao", id);
    const auditorias = await contar("auditoria", id);
    const editada = receita(
      [
        { ingredienteId: pao.id, quantidade: "1" },
        { ingredienteId: queijo.id, quantidade: "120", medidaCaseira: "3 fatias" },
      ],
      "1",
      { tempoMin: 10, etapas: [{ texto: "Montar", minutos: 3 }], pendencias: ["Conferir o peso do queijo"] },
    );
    const p = await previaDaFicha(db, gerente, { id, receita: editada });
    expect(p.versaoAtual).toBe(1);
    expect(p.diferenca.nadaMudou).toBe(false);
    expect(p.diferenca.partes).toEqual([{ parte: "itens", linhas: [{ tipo: "mudou", texto: `${queijo.nome}: 120 g, era 100 g` }] }]);
    expect(p.diferenca.itensSemMudanca).toEqual([`${pao.nome}: 1 un`]);
    // Conta à mão: pão R$ 1,20 + queijo 100 g x R$ 50/kg = R$ 5,00 -> R$ 6,20; com 120 g, R$ 6,00 -> R$ 7,20.
    expect(p.custo!.antes).toMatchObject({ custoCentavos: 620, custoParcial: false, custoPbLoja: 3100, receitaCentavos: 620 });
    expect(p.custo!.depois).toMatchObject({ custoCentavos: 720, custoParcial: false, custoPbLoja: 3600, receitaCentavos: 720, porMilCentavos: null });
    expect(p.custo!.custoDosItens).toEqual([120, 600]);
    expect(p).toMatchObject({ precoLojaCentavos: 2000, precoDeliveryCentavos: 2000, completa: false });
    expect(p.pendencias.map((x) => x.tipo)).toEqual(["anotada"]);
    // Nada gravado: nem versão nova, nem auditoria; a ficha continua na versão 1 com 100 g.
    expect(await contar("ficha_versao", id)).toBe(versoes);
    expect(await contar("auditoria", id)).toBe(auditorias);
    const ainda = await verFicha(db, gerente, id);
    expect(ainda.resumo.versao).toBe(1);
    expect(ainda.versao!.itens[1]!.quantidade).toBe("100");

    // Gravar (a rota de sempre) dá exatamente o custo que a prévia mostrou; a versão 1 continua igual.
    const salva = await salvarFicha(db, gerente, { id, versaoBase: 1, receita: { ...editada, motivo: "Mais queijo" } });
    expect(salva.resumo).toMatchObject({ versao: 2, custoCentavos: p.custo!.depois.custoCentavos, custoPbLoja: p.custo!.depois.custoPbLoja });
    expect(salva.custoDosItens).toEqual(p.custo!.custoDosItens);
    const v1 = await verVersaoDaFicha(db, gerente, ainda.versao!.id);
    expect(v1.itens[1]!.quantidade).toBe("100");
  });

  it("a mesma receita (ou só o motivo diferente): nada mudou", async () => {
    const { pao, queijo, ficha } = await cenarioLanche();
    const mesma = receita(
      [
        { ingredienteId: pao.id, quantidade: "1.000" },
        { ingredienteId: queijo.id, quantidade: "100", medidaCaseira: "3 fatias" },
      ],
      "1",
      { tempoMin: 10, etapas: [{ texto: "Montar", minutos: 3 }], pendencias: ["Conferir o peso do queijo"], motivo: "Nada de novo" },
    );
    const p = await previaDaFicha(db, gerente, { id: ficha.resumo.id, receita: mesma });
    expect(p.diferenca).toMatchObject({ nadaMudou: true, partes: [] });
    expect(p.custo!.antes!.custoCentavos).toBe(p.custo!.depois.custoCentavos);
  });

  it("preparo dentro: custo da linha exato, item novo, e o preparo em g mostra o custo de 1 kg", async () => {
    const baconCru = await ingrediente("Bacon cru", "g", [4590, "1000"]);
    const ovo = await ingrediente("Ovo", "un", [90, "1"]);
    const semPreco = await ingrediente("Cebola", "g");
    const bacon = await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Bacon fatiado"), unidadeRendimento: "g", receita: receita([{ ingredienteId: baconCru.id, quantidade: "291" }], "138") });
    // Bacon: 291 g x R$ 45,90/kg = R$ 13,3569 por 138 g; 1 kg = R$ 96,79.
    const pb = await previaDaFicha(db, gerente, { id: bacon.resumo.id, receita: receita([{ ingredienteId: baconCru.id, quantidade: "291" }], "138") });
    expect(pb.custo!.depois.porMilCentavos).toBe(9679);
    expect(pb).toMatchObject({ precoLojaCentavos: null, precoDeliveryCentavos: null });
    const p = await produto(3000);
    const ficha = await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: receita([{ preparoId: bacon.resumo.id, quantidade: "28" }]) });
    const prev = await previaDaFicha(db, gerente, {
      id: ficha.resumo.id,
      receita: receita([
        { preparoId: bacon.resumo.id, quantidade: "28" },
        { ingredienteId: ovo.id, quantidade: "1", opcional: true },
        { ingredienteId: semPreco.id, quantidade: "10" },
      ]),
    });
    // 28 g de bacon = 28 x 13,3569 / 138 = R$ 2,71; ovo R$ 0,90; cebola sem preço (custo parcial).
    expect(prev.custo!.custoDosItens).toEqual([271, 90, null]);
    expect(prev.custo!.depois).toMatchObject({ custoCentavos: 361, custoParcial: true });
    expect(prev.custo!.semCusto).toEqual([{ ingredienteId: semPreco.id, nome: semPreco.nome }]);
    expect(prev.diferenca.partes[0]!.linhas).toEqual([
      { tipo: "entrou", texto: `${ovo.nome}: 1 un, opcional` },
      { tipo: "entrou", texto: `${semPreco.nome}: 10 g` },
    ]);
    // Salva e confere: o custo gravado é o da prévia.
    const salva = await salvarFicha(db, gerente, { id: ficha.resumo.id, versaoBase: 1, receita: receita([{ preparoId: bacon.resumo.id, quantidade: "28" }, { ingredienteId: ovo.id, quantidade: "1", opcional: true }, { ingredienteId: semPreco.id, quantidade: "10" }]) });
    expect(salva.resumo.custoCentavos).toBe(361);
    expect(salva.custoDosItens).toEqual([271, 90, null]);
  });

  it("permissão: só quem edita fichas vê a prévia (cozinheira, atendente, financeiro e sem sessão recusados); o gerente recebe custo e limite", async () => {
    const { pao, ficha } = await cenarioLanche();
    const r = { id: ficha.resumo.id, receita: receita([{ ingredienteId: pao.id, quantidade: "2" }]) };
    for (const a of [cozinheira, atendente, financeiro]) expect((await erroDe(previaDaFicha(db, a, r))).codigo).toBe("sem_permissao");
    expect((await erroDe(previaDaFicha(db, null, r))).codigo).toBe("nao_autenticado");
    // Quem edita fichas hoje (sócios, administrador e gerente) também vê custo; a prévia só manda custo com custos.ver.
    const p = await previaDaFicha(db, gerente, r);
    expect(p.custo).not.toBeNull();
    expect(p.limiteCustoPb).toBe(3500);
  });

  it("resposta da prévia: com custos.ver vêm o custo e o limite; sem, os dois nulos e nem são calculados", async () => {
    const base = {
      fichaId: 1,
      versaoAtual: 1,
      diferenca: { nadaMudou: true, partes: [], itensSemMudanca: [] },
      completa: true,
      pendencias: [],
      precoLojaCentavos: 2000,
      precoDeliveryCentavos: 2200,
    };
    const custo = {
      antes: null,
      depois: { custoCentavos: 500, custoParcial: false, custoPbLoja: 2500, custoPbDelivery: 2273, receitaCentavos: 500, porMilCentavos: null },
      custoDosItens: [500],
      semCusto: [],
    };
    const chamadas: string[] = [];
    const calcular = () => (chamadas.push("custo"), custo);
    const limite = async () => (chamadas.push("limite"), 3500);
    const sem = await respostaDaPrevia(base, false, calcular, limite);
    expect(sem).toEqual({ ...base, limiteCustoPb: null, custo: null });
    expect(chamadas).toEqual([]);
    const com = await respostaDaPrevia(base, true, calcular, limite);
    expect(com).toEqual({ ...base, limiteCustoPb: 3500, custo });
    expect(chamadas.sort()).toEqual(["custo", "limite"]);
  });

  it("recusa o que a gravação recusaria", async () => {
    const { pao, ficha } = await cenarioLanche();
    const id = ficha.resumo.id;
    expect((await erroDe(previaDaFicha(db, gerente, { id: 999_999_999, receita: receita([]) }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(previaDaFicha(db, gerente, { id, receita: receita([{ ingredienteId: 999_999_999, quantidade: "1" }]) }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(previaDaFicha(db, gerente, { id, receita: receita([{ ingredienteId: pao.id, quantidade: "1" }, { ingredienteId: pao.id, quantidade: "2" }]) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(previaDaFicha(db, gerente, { id, receita: receita([{ ingredienteId: pao.id, quantidade: "-1" }]) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(previaDaFicha(db, gerente, { receita: receita([]) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(previaDaFicha(db, gerente, { id }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(previaDaFicha(db, gerente, { id, ativo: false, receita: receita([]) }))).codigo).toBe("dados_invalidos");
    const prep = await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Massa"), unidadeRendimento: "g", receita: receita([{ ingredienteId: pao.id, quantidade: "1" }], "100") });
    expect((await erroDe(previaDaFicha(db, gerente, { id: prep.resumo.id, receita: receita([{ preparoId: prep.resumo.id, quantidade: "1" }], "100") }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(previaDaFicha(db, gerente, { id, receita: receita([{ preparoId: id, quantidade: "1" }]) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(previaDaFicha(db, gerente, { id, nome: "Outro nome", receita: receita([]) }))).codigo).toBe("dados_invalidos");
  });
});

describe("visões da lista de fichas (PostgreSQL real)", () => {
  it("incompletas e sem custo, acima do limite, fora de uso; sem custos.ver, nada de custo", async () => {
    const caro = await ingrediente("Picanha", "g", [12000, "1000"]); // R$ 120,00 o kg
    const semPreco = await ingrediente("Tempero", "g");
    const fCaro = await salvarFicha(db, gerente, { tipo: "produto", produtoId: (await produto(2000)).id, receita: receita([{ ingredienteId: caro.id, quantidade: "100" }]) }); // R$ 12,00 = 60%
    const fBarato = await salvarFicha(db, gerente, { tipo: "produto", produtoId: (await produto(2000)).id, receita: receita([{ ingredienteId: caro.id, quantidade: "10" }]) }); // 6%
    const fSemCusto = await salvarFicha(db, gerente, { tipo: "produto", produtoId: (await produto(2000)).id, receita: receita([{ ingredienteId: semPreco.id, quantidade: "5" }]) });
    const fIncompleta = await salvarFicha(db, gerente, { tipo: "produto", produtoId: (await produto(2000)).id, receita: receita([{ ingredienteId: caro.id, quantidade: null }]) });
    const fDesligada = await salvarFicha(db, gerente, { tipo: "produto", produtoId: (await produto(2000)).id, receita: receita([{ ingredienteId: caro.id, quantidade: "200" }]) });
    await salvarFicha(db, gerente, { id: fDesligada.resumo.id, ativo: false });
    await salvarLimiteDeCusto(db, gerente, { limiteCustoPb: 3500 });
    const minhas = new Set([fCaro, fBarato, fSemCusto, fIncompleta, fDesligada].map((f) => f.resumo.id));
    const nomeDe = new Map([fCaro, fBarato, fSemCusto, fIncompleta, fDesligada].map((f) => [f.resumo.id, f.resumo.nome]));

    const painel = await painelDeFichas(db, gerente);
    const deste = painel.fichas.filter((f) => minhas.has(f.id));
    const em = (v: Parameters<typeof fichaNaVisao>[1]) =>
      deste.filter((f) => fichaNaVisao(f, v, painel.limiteCustoPb, true)).map((f) => nomeDe.get(f.id)).sort();
    expect(visoesDeFichas(true)).toEqual(["todas", "pendentes", "acima_do_limite", "alergenicos", "fora_de_uso"]);
    expect(nomeDaVisaoDeFichas("pendentes", true)).toBe("Sem custo ou incompletas");
    expect(em("todas")).toHaveLength(5);
    expect(em("pendentes")).toEqual([fSemCusto.resumo.nome, fIncompleta.resumo.nome].sort());
    // A desligada passaria do limite, mas está fora de uso: só aparece em "Desativadas".
    expect(em("acima_do_limite")).toEqual([fCaro.resumo.nome]);
    expect(em("fora_de_uso")).toEqual([fDesligada.resumo.nome]);
    const contagem = contarVisoesDeFichas(deste, painel.limiteCustoPb, true);
    expect(contagem).toMatchObject({ todas: 5, pendentes: 2, acima_do_limite: 1, fora_de_uso: 1 });

    // A cozinheira não vê custo: o servidor manda nulo e a visão de custo nem existe.
    const daCozinha = await painelDeFichas(db, cozinheira);
    const dela = daCozinha.fichas.filter((f) => minhas.has(f.id));
    expect(dela.every((f) => f.custoCentavos === null && f.custoPbLoja === null)).toBe(true);
    expect(visoesDeFichas(false)).toEqual(["todas", "pendentes", "alergenicos", "fora_de_uso"]);
    expect(nomeDaVisaoDeFichas("pendentes", false)).toBe("Incompletas");
    const c = contarVisoesDeFichas(dela, daCozinha.limiteCustoPb, false);
    expect(c.acima_do_limite).toBeUndefined();
    // Sem custo, "pendentes" é só a incompleta (a sem preço está completa).
    expect(c.pendentes).toBe(1);
    expect(dela.filter((f) => fichaNaVisao(f, "acima_do_limite", daCozinha.limiteCustoPb, false))).toEqual([]);
  });
});
