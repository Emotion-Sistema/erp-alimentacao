/**
 * Calculadoras da cozinha (E32 PR 2, decisão 0083) contra PostgreSQL real: a escala lê a versão atual da ficha (com os
 * preparos abertos), o rendimento lê o custo de referência só para quem tem custos.ver, e nada é gravado. Exemplos à mão.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  calcularRendimentoNaCalculadora,
  escalarReceitaNaCalculadora,
  opcoesDaEscala,
  salvarCustoDeReferencia,
  salvarFicha,
  salvarIngrediente,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let cozinheira: Ator;
let supervisor: Ator;
let atendente: Ator;
let financeiro: Ator;
const sufixo = randomUUID().slice(0, 8).replace(/[0-9a-f]/g, (c) => "abcdefghijklmnop"[parseInt(c, 16)]!);
const nome = (base: string) => `${base} ${sufixo}`;
let farinha: number;
let ovo: number;
let leite: number;
let massa: number;
let bolo: number;
let parado: number;

const ultimaRecusa = async (usuarioId: number) =>
  db.selectFrom("auditoria").selectAll().where("usuario_id", "=", usuarioId).where("resultado", "=", "recusado").orderBy("id", "desc").executeTakeFirstOrThrow();
const ingrediente = async (base: string, unidadeBase: "g" | "ml" | "un", custo?: [number, string]) => {
  const id = (await salvarIngrediente(db, gerente, { nome: nome(base), unidadeBase, area: "cozinha" })).id;
  if (custo) await salvarCustoDeReferencia(db, gerente, { ingredienteId: id, custoCentavos: custo[0], quantidade: custo[1] });
  return id;
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  supervisor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
  financeiro = await atorDoCargo(db, "financeiro");
  farinha = await ingrediente("Farinha", "g", [500, "1000"]); // R$ 5,00 o kg
  ovo = await ingrediente("Ovo", "un", [60, "1"]);
  leite = await ingrediente("Leite", "ml", [600, "1000"]);
  // Massa (preparo em g): 600 g de farinha e 4 ovos rendem 1.000 g.
  massa = (await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Massa"), unidadeRendimento: "g", receita: { rende: "1000", itens: [{ ingredienteId: farinha, quantidade: "600" }, { ingredienteId: ovo, quantidade: "4" }] } })).resumo.id;
  // Bolo (preparo em un): 500 g de massa e 300 ml de leite rendem 10 bolos.
  bolo = (
    await salvarFicha(db, gerente, {
      tipo: "preparo",
      nome: nome("Bolo"),
      unidadeRendimento: "un",
      receita: { rende: "10", itens: [{ preparoId: massa, quantidade: "500" }, { ingredienteId: leite, quantidade: "300", medidaCaseira: "1 xícara e meia" }] },
    })
  ).resumo.id;
  parado = (await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Parado"), unidadeRendimento: "g", receita: { rende: "100", itens: [{ ingredienteId: farinha, quantidade: "100" }] } })).resumo.id;
  await salvarFicha(db, gerente, { id: parado, ativo: false });
});
afterAll(() => db.destroy());

describe("escala de receita", () => {
  it("as opções: só fichas ativas com receita, sem custo", async () => {
    const o = await opcoesDaEscala(db, cozinheira);
    const b = o.fichas.find((f) => f.id === bolo)!;
    expect(b).toEqual({ id: bolo, tipo: "preparo", nome: nome("Bolo"), unidadeRendimento: "un", rende: "10" });
    expect(o.fichas.some((f) => f.id === parado)).toBe(false);
    expect(JSON.stringify(o)).not.toMatch(/custo|centavos/i);
  });

  it("25 bolos (a ficha rende 10): × 2,5; os itens e os crus com a massa aberta, conferidos à mão; sem R$", async () => {
    const r = await escalarReceitaNaCalculadora(db, cozinheira, { fichaId: bolo, quantidade: "25" });
    // À mão: 25 ÷ 10 = 2,5. Itens: massa 500 g × 2,5 = 1.250 g; leite 300 ml × 2,5 = 750 ml.
    // Crus: a massa abre em 0,6 g de farinha e 0,004 ovo por grama; 1.250 g de massa = 750 g de farinha e 5 ovos.
    expect(r).toMatchObject({ calculadora: "escala_de_receita", valor: "× 2,5", simulacao: false });
    expect(r.grupos![0]!.linhas.map((l) => [l.nome, l.valor])).toEqual([
      [nome("Massa"), "1,25 kg"],
      [nome("Leite"), "750 ml"],
    ]);
    expect(
      r.grupos![1]!.linhas.map((l) => [l.nome, l.valor]).sort(([a], [b]) => a!.localeCompare(b!)),
    ).toEqual([
      [nome("Farinha"), "750 g"],
      [nome("Leite"), "750 ml"],
      [nome("Ovo"), "5 un"],
    ]);
    expect(r.fontes[0]).toMatchObject({ nome: `Ficha técnica "${nome("Bolo")}", versão 1`, origem: "Fichas técnicas" });
    expect(r.fontes[0]!.quando).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(JSON.stringify(r)).not.toMatch(/R\$|centavos|custo/i);
  });

  it("simulação do rendimento: e se a massa rendesse 1.200 g? 2.400 g dão × 2 e os crus mudam junto", async () => {
    const r = await escalarReceitaNaCalculadora(db, supervisor, { fichaId: massa, quantidade: "2400", rendeSimulado: "1200" });
    // À mão: 2.400 ÷ 1.200 = 2; farinha 600 × 2 = 1.200 g; ovos 4 × 2 = 8.
    expect(r).toMatchObject({ valor: "× 2", simulacao: true });
    expect(r.grupos![0]!.linhas.map((l) => l.valor)).toEqual(["1,2 kg", "8 un"]);
    expect(r.grupos![1]!.linhas.map((l) => l.valor).sort()).toEqual(["1,2 kg", "8 un"]);
  });

  it("recusa: ficha desativada, ficha que não existe, quantidade com ponto de milhar; sem a ação, recusa na auditoria", async () => {
    expect((await erroDe(escalarReceitaNaCalculadora(db, cozinheira, { fichaId: parado, quantidade: "10" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(escalarReceitaNaCalculadora(db, cozinheira, { fichaId: 2_000_000_000, quantidade: "10" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(escalarReceitaNaCalculadora(db, cozinheira, { fichaId: bolo, quantidade: "1.500" }))).message).toContain("sem ponto de milhar");
    expect((await erroDe(escalarReceitaNaCalculadora(db, atendente, { fichaId: bolo, quantidade: "10" }))).codigo).toBe("sem_permissao");
    expect(await ultimaRecusa(atendente.usuarioId)).toMatchObject({ acao: "cadastros.ver", alvo_tipo: "calculadora", alvo_id: "escala_de_receita" });
    expect((await erroDe(opcoesDaEscala(db, atendente))).codigo).toBe("sem_permissao");
  });
});

describe("rendimento (fator de correção e de cocção)", () => {
  const medidas = { bruto: { quantidade: "1", unidade: "kg" }, limpo: { quantidade: "800", unidade: "g" } };

  it("com custos.ver: o custo de referência do cadastro; R$ 5,00 o kg comprado vira R$ 6,25 o kg limpo", async () => {
    const r = await calcularRendimentoNaCalculadora(db, gerente, { ingredienteId: farinha, ...medidas });
    // À mão: 1.000 ÷ 800 = 1,25; R$ 5,00 × 1,25 = R$ 6,25.
    expect(r.valor).toBe("Fator de correção 1,25");
    expect(r.grupos!.find((x) => x.titulo.startsWith("Custo"))!.linhas.map((l) => [l.nome, l.valor])).toEqual([
      ["Comprado (bruto), por kg", "R$ 5,00"],
      ["Limpo, por kg", "R$ 6,25"],
    ]);
    expect(r.fontes.map((f) => f.origem)).toContain("Cadastro de ingredientes");
    expect((await calcularRendimentoNaCalculadora(db, financeiro, { ingredienteId: farinha, ...medidas })).grupos!.some((x) => x.titulo.startsWith("Custo"))).toBe(true);
  });

  it("sem custos.ver (cozinheira, supervisor): os fatores sim, R$ nenhum; custo digitado recusado na auditoria", async () => {
    for (const quem of [cozinheira, supervisor]) {
      const r = await calcularRendimentoNaCalculadora(db, quem, { ingredienteId: farinha, ...medidas, cru: { quantidade: "800", unidade: "g" }, pronto: { quantidade: "2", unidade: "kg" } });
      expect(r.valor).toBe("Fator de correção 1,25 · Fator de cocção 0,4");
      expect(JSON.stringify(r)).not.toMatch(/R\$|custo de referência/i);
      expect((await erroDe(calcularRendimentoNaCalculadora(db, quem, { ...medidas, custoSimulado: "10,00" }))).codigo).toBe("sem_permissao");
      expect(await ultimaRecusa(quem.usuarioId)).toMatchObject({ acao: "custos.ver", alvo_tipo: "calculadora", alvo_id: "rendimento" });
    }
  });

  it("custo digitado (simulação) sem mudar o cadastro: R$ 8,00 o kg dá R$ 10,00 o kg limpo", async () => {
    const antes = await db.selectFrom("ingrediente").select(["custo_ref_centavos", "custo_ref_quantidade", "atualizado_em"]).where("id", "=", farinha).executeTakeFirstOrThrow();
    const auditoriaAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE resultado = 'permitido'`.execute(db)).rows[0]!.n;
    const r = await calcularRendimentoNaCalculadora(db, gerente, { ingredienteId: farinha, ...medidas, custoSimulado: "8,00" });
    expect(r.simulacao).toBe(true);
    expect(r.grupos!.find((x) => x.titulo.startsWith("Custo"))!.linhas.map((l) => l.valor)).toEqual(["R$ 8,00", "R$ 10,00"]);
    const depois = await db.selectFrom("ingrediente").select(["custo_ref_centavos", "custo_ref_quantidade", "atualizado_em"]).where("id", "=", farinha).executeTakeFirstOrThrow();
    expect(depois).toEqual(antes);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE resultado = 'permitido'`.execute(db)).rows[0]!.n).toBe(auditoriaAntes);
  });

  it("custo digitado sem ingrediente: a medida é a do primeiro peso preenchido (cru 10 un, pronto 8 un → R$ por un) (PR 718, L2)", async () => {
    const r = await calcularRendimentoNaCalculadora(db, gerente, { cru: { quantidade: "10", unidade: "un" }, pronto: { quantidade: "8", unidade: "un" }, custoSimulado: "2,00" });
    // À mão: fator de cocção 10 ÷ 8 = 1,25; R$ 2,00 por un × 1,25 = R$ 2,50 por un pronto.
    expect(r.grupos!.find((x) => x.titulo.startsWith("Custo"))!.linhas.map((l) => [l.nome, l.valor])).toEqual([
      ["Comprado (bruto), por un", "R$ 2,00"],
      ["Pronto, por un", "R$ 2,50"],
    ]);
  });

  it("recusas: medida diferente do ingrediente, ingrediente que não existe, custo torto, peso com ponto de milhar", async () => {
    const casos: [unknown, string][] = [
      [{ ingredienteId: leite, ...medidas }, "conta em volume"],
      [{ ingredienteId: 2_000_000_000, ...medidas }, "não encontrado"],
      [{ ...medidas, custoSimulado: "dez reais" }, "reais"],
      [{ bruto: { quantidade: "1.500", unidade: "g" }, limpo: { quantidade: "800", unidade: "g" } }, "sem ponto de milhar"],
    ];
    for (const [d, msg] of casos) expect((await erroDe(calcularRendimentoNaCalculadora(db, gerente, d))).message, msg).toContain(msg);
    expect((await erroDe(calcularRendimentoNaCalculadora(db, atendente, medidas))).codigo).toBe("sem_permissao");
  });
});
