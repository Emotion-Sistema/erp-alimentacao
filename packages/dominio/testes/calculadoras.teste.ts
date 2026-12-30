/**
 * Calculadoras (E32, decisão 0083), contra PostgreSQL real: o servidor confere quem vê cada calculadora (H1) em cada
 * chamada, a recusa vai para a auditoria, e o conversor usa as conversões do cadastro (só as ativas), marca a simulação e
 * não grava nada. Exemplos do conversor feitos à mão (critério do RC-16).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  calculadoraPorId,
  calculadorasDoCargo,
  converterNaCalculadora,
  exigirCalculadora,
  exigirCalculadoraDoCatalogo,
  IDS_DAS_CALCULADORAS,
  opcoesDoConversor,
  podeVerCalculadora,
  salvarConversao,
  salvarIngrediente,
  verCalculadorasDoCargo,
  veValoresDaCalculadora,
  type Ator,
  type Cargo,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
const atores = new Map<Cargo, Ator>();
const sufixo = randomUUID().slice(0, 6);
const n = (nome: string) => `${nome} ${sufixo}`;
let leite: number;
let caixaDoLeite: number;
let caixaVelha: number;
let farinha: number;
let sacoDaFarinha: number;
let desativado: number;

const quem = (c: Cargo) => atores.get(c)!;
const ultimaRecusa = async (usuarioId: number) =>
  db.selectFrom("auditoria").selectAll().where("usuario_id", "=", usuarioId).where("resultado", "=", "recusado").orderBy("id", "desc").executeTakeFirstOrThrow();

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  for (const c of CARGOS) atores.set(c, await atorDoCargo(db, c));
  const gerente = quem("gerente_geral");
  leite = (await salvarIngrediente(db, gerente, { nome: n("Leite integral"), unidadeExibicao: "l", area: "cozinha" })).id;
  // Caixa com 12 caixinhas de 1 L = 12.000 ml.
  caixaDoLeite = (await salvarConversao(db, gerente, leite, { nome: "caixa", quantidadeBase: "12000" })).id;
  caixaVelha = (await salvarConversao(db, gerente, leite, { nome: "fardo antigo", quantidadeBase: "6000" })).id;
  await salvarConversao(db, gerente, leite, { id: caixaVelha, nome: "fardo antigo", quantidadeBase: "6000", ativo: false });
  farinha = (await salvarIngrediente(db, gerente, { nome: n("Farinha de trigo"), unidadeExibicao: "kg", area: "cozinha" })).id;
  sacoDaFarinha = (await salvarConversao(db, gerente, farinha, { nome: "saco 25 kg", quantidadeBase: "25000" })).id;
  desativado = (await salvarIngrediente(db, gerente, { nome: n("Ingrediente parado"), unidadeExibicao: "un", area: "cozinha" })).id;
  await salvarIngrediente(db, gerente, { id: desativado, nome: n("Ingrediente parado"), area: "cozinha", ativo: false });
});
afterAll(() => db.destroy());

describe("quem vê cada calculadora, conferido no servidor (H1)", () => {
  it("cada cargo x cada calculadora: o servidor abre ou recusa como a regra; a recusa vai para a auditoria", async () => {
    for (const c of CARGOS) {
      for (const id of IDS_DAS_CALCULADORAS) {
        if (podeVerCalculadora(c, id)) {
          const r = await exigirCalculadora(db, quem(c), id);
          expect(r.comValores, `${c} ${id}`).toBe(veValoresDaCalculadora(c, id));
        } else {
          const e = await erroDe(exigirCalculadora(db, quem(c), id));
          expect(e.codigo, `${c} ${id}`).toBe("sem_permissao");
          const linha = await ultimaRecusa(quem(c).usuarioId);
          expect(linha).toMatchObject({ alvo_tipo: "calculadora", alvo_id: id });
        }
      }
    }
  });

  it("o gerente (não sócio) é recusado no preço e no CMV %, pela ação de negócio; o financeiro abre", async () => {
    for (const id of ["preco_de_venda", "cmv_percentual", "ponto_de_equilibrio", "mao_de_obra", "custo_da_entrega"] as const) {
      expect((await erroDe(exigirCalculadora(db, quem("gerente"), id))).codigo).toBe("sem_permissao");
      expect((await ultimaRecusa(quem("gerente").usuarioId)).acao).toBe("calculadoras.negocio");
      expect((await exigirCalculadora(db, quem("financeiro"), id)).comValores).toBe(true);
    }
  });

  it("calculadoras por área (porArea): o servidor devolve só as áreas da pessoa; as outras, nenhuma área (decisão 0083, item 2)", async () => {
    const TODAS = ["cozinha", "bebidas_salao", "cafeteria", "sorvete"];
    // Quem lê os custos de todas as áreas (custos.ver_estoque) recebe todas; o supervisor, as do salão; a cozinheira, a cozinha.
    const ESPERADAS: Partial<Record<Cargo, string[]>> = {
      dono: TODAS, administrador: TODAS, gerente_geral: TODAS, gerente: TODAS, financeiro: TODAS, programador: TODAS,
      supervisor: ["bebidas_salao", "cafeteria", "sorvete"], cozinheira: ["cozinha"],
    };
    let porArea = 0;
    for (const c of CARGOS)
      for (const id of IDS_DAS_CALCULADORAS) {
        if (!podeVerCalculadora(c, id)) continue;
        const r = await exigirCalculadora(db, quem(c), id);
        if (calculadoraPorId(id)!.quemVe.porArea) {
          porArea++;
          expect(r.areas, `${c} ${id}`).toEqual(ESPERADAS[c]);
        } else expect(r.areas, `${c} ${id}`).toBeNull();
      }
    expect(porArea).toBeGreaterThan(0);
  });

  it("desperdício: o supervisor e a cozinheira abrem sem R$; o financeiro (sem área, só leitura) abre com R$", async () => {
    expect((await exigirCalculadora(db, quem("supervisor"), "desperdicio")).comValores).toBe(false);
    expect((await exigirCalculadora(db, quem("cozinheira"), "desperdicio")).comValores).toBe(false);
    expect((await exigirCalculadora(db, quem("financeiro"), "desperdicio")).comValores).toBe(true);
    expect((await exigirCalculadora(db, quem("gerente"), "desperdicio")).comValores).toBe(true);
  });

  it("calculadora por área sem área nenhuma: recusa com a calculadora como alvo na auditoria (revisão do PR 702, N3)", async () => {
    // Nenhum cargo de hoje chega aqui (quem abre as calculadoras por área cuida de uma área ou lê todas). Uma calculadora de
    // teste, aberta pelo atendente (pedidos.lancar), sem área do estoque e sem custos.ver_estoque:
    const e = await erroDe(exigirCalculadoraDoCatalogo(db, quem("atendente"), { id: "mercadoria", quemVe: { umaDe: ["pedidos.lancar"], porArea: true } }));
    expect(e.codigo).toBe("sem_permissao");
    expect(await ultimaRecusa(quem("atendente").usuarioId)).toMatchObject({ acao: "estoque.cozinha", alvo_tipo: "calculadora", alvo_id: "mercadoria" });
    // Sem porArea, a mesma calculadora de teste abre, sem áreas.
    expect((await exigirCalculadoraDoCatalogo(db, quem("atendente"), { id: "mercadoria", quemVe: { umaDe: ["pedidos.lancar"] } })).areas).toBeNull();
  });

  it("sem sessão: entre com seu usuário", async () => {
    expect((await erroDe(exigirCalculadora(db, null, "conversor"))).codigo).toBe("nao_autenticado");
    expect((await erroDe(verCalculadorasDoCargo(db, null))).codigo).toBe("nao_autenticado");
  });

  it("a lista da tela: a mesma regra; quem não vê nenhuma é recusado", async () => {
    for (const c of CARGOS) {
      const esperado = calculadorasDoCargo(c);
      if (esperado.length > 0) {
        const r = await verCalculadorasDoCargo(db, quem(c));
        expect(r.calculadoras.map((x) => [x.id, x.comValores]), c).toEqual(esperado.map((x) => [x.id, x.comValores]));
        expect(r.total).toBe(16);
        expect(JSON.stringify(r)).not.toContain("quemVe");
      } else {
        expect((await erroDe(verCalculadorasDoCargo(db, quem(c)))).codigo, c).toBe("sem_permissao");
      }
    }
  });
});

describe("conversor de unidades e embalagens", () => {
  it("as opções: só ingredientes e embalagens ATIVOS, sem custo nem fornecedor", async () => {
    const o = await opcoesDoConversor(db, quem("cozinheira"));
    expect(o.unidades.map((u) => u.codigo)).toEqual(["kg", "g", "l", "ml", "un", "dz"]);
    const l = o.ingredientes.find((i) => i.id === leite)!;
    expect(l).toMatchObject({ nome: n("Leite integral"), base: "ml" });
    expect(l.embalagens.map((e) => [e.codigo, e.nome, e.quantidadeBase])).toEqual([[`emb:${caixaDoLeite}`, "caixa", "12000"]]);
    expect(o.ingredientes.some((i) => i.id === desativado)).toBe(false);
    expect(Object.keys(l).sort()).toEqual(["base", "embalagens", "id", "nome"]);
    // Sem custo nem fornecedor nos CAMPOS: o nome é texto livre do cadastro e, no banco dos testes, outro arquivo pode ter um
    // ingrediente ativo com "custos" no nome (respostas-1512-api.teste.ts cria "Leite custos ..."). Os nomes saem da procura.
    for (const i of o.ingredientes) {
      expect(Object.keys(i).sort(), i.nome).toEqual(["base", "embalagens", "id", "nome"]);
      for (const e of i.embalagens) expect(Object.keys(e).sort(), e.nome).toEqual(["atualizadoEm", "codigo", "nome", "quantidadeBase"]);
    }
    expect(JSON.stringify(o, (chave, valor: unknown) => (chave === "nome" ? "" : valor))).not.toMatch(/custo|centavos|fornecedor/i);
  });

  it("2 caixas de leite (12 L cada) = 24 L, com a conta e a fonte do cadastro; não é simulação", async () => {
    const r = await converterNaCalculadora(db, quem("cozinheira"), { ingredienteId: leite, quantidade: "2", de: `emb:${caixaDoLeite}`, para: "l" });
    // À mão: 2 × 12.000 ml = 24.000 ml; 24.000 ÷ 1.000 = 24 L.
    expect(r).toMatchObject({ calculadora: "conversor", valor: "24 L", simulacao: false, numerosTrocados: [], periodo: null });
    expect(r.frase).toBe(`2 caixa de ${n("Leite integral")} = 24 L`);
    expect(r.conta.map((p) => p.valor)).toEqual(["1 caixa = 12.000 ml", "1 L = 1.000 ml", "24.000 ml", "24 L"]);
    expect(r.fontes.map((f) => f.origem)).toEqual(["Cadastro de ingredientes", "Lista pronta do estoque"]);
    expect(r.fontes[0]!.quando).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Date.parse(r.calculadoEm)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("sem ingrediente, só as unidades padrão: 2,5 kg = 2.500 g; 1 un = cerca de 0,0833 dz (com aviso)", async () => {
    const r = await converterNaCalculadora(db, quem("supervisor"), { quantidade: "2,5", de: "kg", para: "g" });
    expect(r.valor).toBe("2.500 g");
    expect(r.fontes).toEqual([{ nome: expect.stringContaining("Unidades padrão"), origem: "Lista pronta do estoque", quando: null }]);
    const d = await converterNaCalculadora(db, quem("supervisor"), { quantidade: "1", de: "un", para: "dz" });
    expect(d.valor).toBe("cerca de 0,0833 dz");
    expect(d.avisos.join(" ")).toContain("arredondado");
  });

  it("resultado menor que a última casa: \"menos de 0,0001 kg\", nunca \"cerca de 0\"; o aviso não diz que algo fica guardado", async () => {
    const r = await converterNaCalculadora(db, quem("cozinheira"), { quantidade: "0,0001", de: "g", para: "kg" });
    expect(r.valor).toBe("menos de 0,0001 kg");
    expect(r.avisos.join(" ")).toContain("unidade menor");
    const d = await converterNaCalculadora(db, quem("cozinheira"), { quantidade: "1", de: "un", para: "dz" });
    expect(d.avisos.join(" ")).not.toMatch(/guardad/);
  });

  it("\"0.250\" kg é 0,25 kg (250 g), não 250 kg; \"1.500\" é recusado com a mensagem das importações", async () => {
    expect((await converterNaCalculadora(db, quem("cozinheira"), { quantidade: "0.250", de: "kg", para: "g" })).valor).toBe("250 g");
    const e = await erroDe(converterNaCalculadora(db, quem("cozinheira"), { quantidade: "1.500", de: "kg", para: "g" }));
    expect(e.message).toContain("sem ponto de milhar");
    const s = await erroDe(
      converterNaCalculadora(db, quem("cozinheira"), { quantidade: "1", de: "simulada", para: "un", simulada: { nome: "caixa", quantidade: "1.500", unidade: "un" } }),
    );
    expect(s.message).toContain("sem ponto de milhar");
  });

  it("passo intermediário menor que a última casa também sai \"menos de 0,0001\", nunca \"cerca de 0\" (revisão do PR 702, N4)", async () => {
    // 1 pitada = 0,0001 g (simulada); 0,0001 pitada = 0,00000001 g: o passo em gramas e o resultado são "menos de".
    const r = await converterNaCalculadora(db, quem("cozinheira"), {
      quantidade: "0,0001",
      de: "simulada",
      para: "g",
      simulada: { nome: "pitada", quantidade: "0,0001", unidade: "g" },
    });
    const textos = [r.valor, ...r.conta.map((p) => `${p.texto} ${p.valor}`)].join(" | ");
    expect(textos).not.toMatch(/cerca de 0 /);
    expect(r.conta.map((p) => p.valor)).toContain("menos de 0,0001 g");
    expect(r.valor).toBe("menos de 0,0001 g");
  });

  it("10 kg de farinha = 0,4 saco de 25 kg", async () => {
    const r = await converterNaCalculadora(db, quem("gerente"), { ingredienteId: farinha, quantidade: "10", de: "kg", para: `emb:${sacoDaFarinha}` });
    // À mão: 10 × 1.000 = 10.000 g; 10.000 ÷ 25.000 = 0,4.
    expect(r.valor).toBe("0,4 saco 25 kg");
  });

  it("embalagem simulada (1 caixa grande = 10 L): 3 dão 30.000 ml, marcado SIMULAÇÃO, sem mudar o cadastro", async () => {
    const antes = await sql<{ n: number }>`SELECT count(*)::int AS n FROM ingrediente_conversao`.execute(db);
    const r = await converterNaCalculadora(db, quem("cozinheira"), {
      ingredienteId: leite,
      quantidade: "3",
      de: "simulada",
      para: "ml",
      simulada: { nome: "caixa grande", quantidade: "10", unidade: "l" },
    });
    expect(r).toMatchObject({ valor: "30.000 ml", simulacao: true });
    expect(r.numerosTrocados).toEqual(['Embalagem "caixa grande": 1 caixa grande = 10.000 ml']);
    expect(r.conta.find((p) => p.simulado)?.valor).toBe("1 caixa grande = 10.000 ml");
    expect(r.fontes.map((f) => f.origem)).toContain("Digitada por você (simulação)");
    const depois = await sql<{ n: number }>`SELECT count(*)::int AS n FROM ingrediente_conversao`.execute(db);
    expect(depois.rows[0]!.n).toBe(antes.rows[0]!.n);
  });

  it("recusa: embalagem de outro ingrediente, embalagem desativada, embalagem sem ingrediente, medida errada, ingrediente parado", async () => {
    const c = quem("cozinheira");
    const casos: [unknown, string][] = [
      [{ ingredienteId: farinha, quantidade: "1", de: `emb:${caixaDoLeite}`, para: "g" }, "não é de"],
      [{ ingredienteId: leite, quantidade: "1", de: `emb:${caixaVelha}`, para: "ml" }, "desativada"],
      [{ quantidade: "1", de: `emb:${caixaDoLeite}`, para: "ml" }, "Escolha o ingrediente"],
      [{ ingredienteId: leite, quantidade: "1", de: "kg", para: "ml" }, "conta em ml"],
      [{ quantidade: "1", de: "kg", para: "l" }, "medidas diferentes"],
      [{ ingredienteId: desativado, quantidade: "1", de: "un", para: "dz" }, "não encontrado"],
      [{ ingredienteId: leite, quantidade: "1", de: "simulada", para: "ml" }, "embalagem simulada"],
      [{ ingredienteId: leite, quantidade: "1", de: "simulada", para: "ml", simulada: { nome: "pote", quantidade: "1", unidade: "kg" } }, "mesma medida"],
      [{ quantidade: "0", de: "kg", para: "g" }, "maior que zero"],
      [{ quantidade: "1", de: "arroba", para: "g" }, "Escolha a unidade da lista"],
    ];
    for (const [dados, msg] of casos) {
      const e = await erroDe(converterNaCalculadora(db, c, dados));
      expect(e.codigo === "dados_invalidos" || e.codigo === "nao_encontrado", JSON.stringify(dados)).toBe(true);
      expect(e.message, JSON.stringify(dados)).toContain(msg);
    }
  });

  it("quem não tem a ação da tela é recusado antes de qualquer conta, com a auditoria", async () => {
    for (const c of ["atendente", "caixa", "motoboy", "auxiliar_cozinha", "contador"] as const) {
      expect((await erroDe(converterNaCalculadora(db, quem(c), { quantidade: "1", de: "kg", para: "g" }))).codigo, c).toBe("sem_permissao");
      expect(await ultimaRecusa(quem(c).usuarioId)).toMatchObject({ acao: "cadastros.ver", alvo_tipo: "calculadora", alvo_id: "conversor" });
      expect((await erroDe(opcoesDoConversor(db, quem(c)))).codigo, c).toBe("sem_permissao");
    }
  });
});
