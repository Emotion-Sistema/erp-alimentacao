/**
 * Disponibilidade para venda (E12; RC-09 seções 2 e 2a; decisão 0033). Contra PostgreSQL real. Só
 * dados fictícios. Critério da etapa: ingrediente zera e os produtos somem; entrada os devolve.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  bloquear,
  calcularDisponibilidade,
  conferirEstoque,
  criarUsuario,
  definirMargemOnline,
  enviarRodada,
  ErroDeRegra,
  lancarItem,
  listarAcabados,
  marcarAcabou,
  marcarVoltou,
  produzirPreparo,
  registrarEntrada,
  reservarRodada,
  salvarCategoria,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  type Ator,
  type DisponibilidadeDoProduto,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cozinheira: Ator;
let unidadeId: number;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cozinheira = await atorDoCargo(db, "cozinheira");
  unidadeId = atendente.unidadeId!;
  cat = (await salvarCategoria(db, gerente, { nome: `Disponível ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa D ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

const ingrediente = async (base: string, unidadeBase: "g" | "un" = "g") => (await salvarIngrediente(db, gerente, { nome: nome(base), unidadeBase, area: "cozinha" })).id;
const entrada = (ingredienteId: number, quantidade: string, local: "em_uso" | "guardado" = "em_uso") =>
  registrarEntrada(db, gerente, { itens: [{ ingredienteId, quantidade, local, valorCentavos: 1000 }] });
const produto = async (extra: Record<string, unknown> = {}) =>
  salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 10, ...extra });
const ficha = (alvo: Record<string, unknown>, itens: Record<string, unknown>[]) => salvarFicha(db, gerente, { ...alvo, receita: { rende: "1", itens } });
const disp = async (id: number, canal: "loja" | "delivery" = "loja"): Promise<DisponibilidadeDoProduto> =>
  (await calcularDisponibilidade(db, { unidadeId, canal, produtoIds: [id] })).get(id)!;
const itemDe = async (ingredienteId: number) => (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${ingredienteId}`.execute(db)).rows[0]!.id;

describe("disponibilidade calculada do estoque (RC-09 seção 2)", () => {
  it("porções = livre ÷ ficha; zera e some (esgotado), entrada devolve; selo de últimas unidades", async () => {
    const carne = await ingrediente("Carne");
    const prato = await produto();
    await ficha({ tipo: "produto", produtoId: prato.id }, [{ ingredienteId: carne, quantidade: "100" }]);
    expect(await disp(prato.id)).toMatchObject({ situacao: "esgotado", porcoes: 0 });
    await entrada(carne, "1050");
    expect(await disp(prato.id)).toMatchObject({ situacao: "disponivel", porcoes: 10 });
    // Vende 8: sobram 250 g = 2 porções (últimas unidades).
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato.id, quantidade: 8 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect(await disp(prato.id)).toMatchObject({ situacao: "ultimas", porcoes: 2 });
    // Bloqueado não conta.
    await bloquear(db, gerente, { ingredienteId: carne, quantidade: "200", area: "cozinha", local: "em_uso", motivo: "quarentena" });
    expect(await disp(prato.id)).toMatchObject({ situacao: "esgotado", porcoes: 0 });
    // Entrada devolve (no guardado também conta).
    await entrada(carne, "500", "guardado");
    expect(await disp(prato.id)).toMatchObject({ situacao: "disponivel", porcoes: 5 });
  });

  it("ingrediente compartilhado: o mesmo pão limita os dois pratos; reserva de outro pedido também", async () => {
    const pao = await ingrediente("Pão", "un");
    await entrada(pao, "4");
    const a = await produto();
    const b = await produto();
    await ficha({ tipo: "produto", produtoId: a.id }, [{ ingredienteId: pao, quantidade: "1" }]);
    await ficha({ tipo: "produto", produtoId: b.id }, [{ ingredienteId: pao, quantidade: "2" }]);
    expect((await disp(a.id)).porcoes).toBe(4);
    expect((await disp(b.id)).porcoes).toBe(2);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 3 });
    await reservarRodada(db, atendente, { pedidoId, rodadaId });
    expect((await disp(a.id)).porcoes).toBe(1);
    expect(await disp(b.id)).toMatchObject({ situacao: "esgotado", porcoes: 0 });
  });

  it("sem ficha completa não limita; preparo conta o que está pronto, não a matéria-prima", async () => {
    const semFicha = await produto();
    expect(await disp(semFicha.id)).toMatchObject({ situacao: "disponivel", porcoes: null });
    const tomate = await ingrediente("Tomate");
    await entrada(tomate, "5000");
    const molho = await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Molho"), unidadeRendimento: "g", receita: { rende: "1000", itens: [{ ingredienteId: tomate, quantidade: "1200" }] } });
    const massa = await produto();
    await ficha({ tipo: "produto", produtoId: massa.id }, [{ preparoId: molho.resumo.id, quantidade: "150" }]);
    // Muito tomate cru, nenhum molho pronto: esgotado (o sistema não vende o que não está pronto).
    expect(await disp(massa.id)).toMatchObject({ situacao: "esgotado", porcoes: 0 });
    await produzirPreparo(db, gerente, { preparoId: molho.resumo.id, previsto: "1000", rendimento: "1000" });
    expect((await disp(massa.id)).porcoes).toBe(6);
  });

  it("tamanho com ficha própria, adicional esgotado e grupo obrigatório", async () => {
    const queijo = await ingrediente("Queijo");
    const bacon = await ingrediente("Bacon");
    await entrada(queijo, "100");
    const g = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Extras"), maximo: 2, itens: [{ nome: "Bacon extra", precoCentavos: 300 }] });
    await ficha({ tipo: "adicional", adicionalId: g.itens[0]!.id }, [{ ingredienteId: bacon, quantidade: "20" }]);
    const p = await produto({ tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }], gruposAdicionais: [g.id] });
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: queijo, quantidade: "20" }]);
    await ficha({ tipo: "tamanho", tamanhoId: p.tamanhos[1]!.id }, [{ ingredienteId: queijo, quantidade: "200" }]);
    const d = await disp(p.id);
    // P: 100/20 = 5; G: 100/200 = 0 (esgotado). O produto vale pelo melhor tamanho.
    expect(d).toMatchObject({ situacao: "disponivel", porcoes: 5, tamanhosEsgotados: [p.tamanhos[1]!.id], adicionaisEsgotados: [g.itens[0]!.id] });
    // Grupo obrigatório sem nenhuma opção com estoque: o produto esgota.
    const obrig = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Ponto"), minimo: 1, maximo: 1, itens: [{ nome: "Com bacon", precoCentavos: 0 }] });
    await ficha({ tipo: "adicional", adicionalId: obrig.itens[0]!.id }, [{ ingredienteId: bacon, quantidade: "20" }]);
    const q = await produto({ gruposAdicionais: [obrig.id] });
    await ficha({ tipo: "produto", produtoId: q.id }, [{ ingredienteId: queijo, quantidade: "20" }]);
    expect(await disp(q.id)).toMatchObject({ situacao: "esgotado", porcoes: 0 });
    await entrada(bacon, "60");
    expect(await disp(q.id)).toMatchObject({ situacao: "ultimas", porcoes: 3 });
  });

  it("combo: cada parte precisa de uma opção com estoque (vale a melhor opção)", async () => {
    const pao = await ingrediente("Pão", "un");
    const suco = await ingrediente("Laranja");
    await entrada(pao, "10");
    const lanche = await produto();
    const bebida1 = await produto();
    const bebida2 = await produto();
    await ficha({ tipo: "produto", produtoId: lanche.id }, [{ ingredienteId: pao, quantidade: "1" }]);
    await ficha({ tipo: "produto", produtoId: bebida1.id }, [{ ingredienteId: suco, quantidade: "300" }]);
    await ficha({ tipo: "produto", produtoId: bebida2.id }, [{ ingredienteId: suco, quantidade: "500" }]);
    const combo = await salvarProduto(db, gerente, {
      nome: nome("Combo"),
      categoriaId: cat,
      precoCentavos: 3000,
      combo: {
        partes: [
          { nome: "Lanche", opcoes: [{ produtoId: lanche.id, acrescimoCentavos: 0 }] },
          { nome: "Bebida", opcoes: [{ produtoId: bebida1.id, acrescimoCentavos: 0 }, { produtoId: bebida2.id, acrescimoCentavos: 0 }] },
        ],
      },
    });
    expect(await disp(combo.id)).toMatchObject({ situacao: "esgotado", porcoes: 0 });
    await entrada(suco, "1000");
    // Pão 10; suco: 1000/300 = 3 (melhor opção) -> 3.
    expect(await disp(combo.id)).toMatchObject({ situacao: "ultimas", porcoes: 3 });
    // A opção marcada como "acabou" sai; a outra segura o combo.
    await marcarAcabou(db, cozinheira, { produtoId: bebida1.id });
    expect((await disp(combo.id)).porcoes).toBe(2);
    await marcarVoltou(db, cozinheira, { produtoId: bebida1.id });
  });

  it("delivery segura a margem do item; a loja não; a reserva do delivery também respeita", async () => {
    const carne = await ingrediente("Carne");
    await entrada(carne, "1000");
    const p = await produto();
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: carne, quantidade: "100" }]);
    expect((await disp(p.id, "delivery")).porcoes).toBe(10);
    expect((await erroDe(definirMargemOnline(db, atendente, { ingredienteId: carne, quantidade: "300" }))).codigo).toBe("sem_permissao");
    await definirMargemOnline(db, gerente, { ingredienteId: carne, quantidade: "300" });
    expect((await disp(p.id, "delivery")).porcoes).toBe(7);
    expect((await disp(p.id, "loja")).porcoes).toBe(10);
    // A última vale; o histórico fica.
    await definirMargemOnline(db, gerente, { ingredienteId: carne, quantidade: "0" });
    expect((await disp(p.id, "delivery")).porcoes).toBe(10);
    const h = await sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_margem_online WHERE item_id = ${await itemDe(carne)}`.execute(db);
    expect(h.rows[0]!.n).toBe("2");
    expect((await erroDe(definirMargemOnline(db, gerente, { ingredienteId: carne, quantidade: "-1" }))).codigo).toBe("dados_invalidos");
  });
});

describe("botão \"acabou\" (RC-09)", () => {
  it("a cozinheira marca: sai de todos os canais, o lançamento recusa, o envio recusa, a área recebe aviso de contagem; voltou devolve", async () => {
    const carne = await ingrediente("Carne");
    await entrada(carne, "1000");
    const p = await produto();
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: carne, quantidade: "100" }]);
    // Item lançado antes do "acabou".
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    expect((await erroDe(marcarAcabou(db, atendente, { produtoId: p.id }))).codigo).toBe("sem_permissao");
    const a = await marcarAcabou(db, cozinheira, { produtoId: p.id, motivo: "Carne estragou" });
    expect(a.repetido).toBe(false);
    expect(await marcarAcabou(db, cozinheira, { produtoId: p.id })).toEqual({ acabouId: a.acabouId, repetido: true });
    for (const canal of ["loja", "delivery"] as const) expect((await disp(p.id, canal)).situacao).toBe("acabou");
    const e1 = await erroDe(lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 }));
    expect(e1.message).toMatch(/acabou/);
    const e2 = await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId }));
    expect(e2.message).toMatch(/acabou.*Tire o item da rodada/);
    const av = await sql<{ texto: string; para: string[] }>`SELECT texto, para_cargos AS para FROM aviso WHERE tipo = 'estoque.contar_acabou' AND (dados->>'acabouId')::int = ${a.acabouId}`.execute(db);
    expect(av.rows).toHaveLength(1);
    expect(av.rows[0]!.para).toEqual(["cozinheira"]);
    expect(av.rows[0]!.texto).toMatch(/Conte: Carne/);
    expect((await listarAcabados(db, cozinheira)).map((x) => x.produtoId)).toContain(p.id);
    // Voltou: o estoque decide de novo; o item lançado antes agora vai.
    expect(await marcarVoltou(db, cozinheira, { produtoId: p.id })).toEqual({ acabouId: a.acabouId });
    expect(await marcarVoltou(db, cozinheira, { produtoId: p.id })).toEqual({ acabouId: null });
    expect((await disp(p.id)).situacao).toBe("disponivel");
    expect(itemId).toBeGreaterThan(0);
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    // Histórico imutável e um "acabou" aberto por vez no banco.
    await expect(sql`DELETE FROM produto_acabou WHERE id = ${a.acabouId}`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE produto_acabou_fim SET por = por WHERE acabou_id = ${a.acabouId}`.execute(db)).rejects.toThrow();
    await marcarAcabou(db, cozinheira, { produtoId: p.id });
    await expect(sql`INSERT INTO produto_acabou (unidade_id, produto_id, por) VALUES (${unidadeId}, ${p.id}, ${cozinheira.usuarioId})`.execute(db)).rejects.toThrow();
    expect((await erroDe(marcarVoltou(db, gerente, { produtoId: p.id }))).codigo).toBe("sem_permissao");
    await marcarVoltou(db, cozinheira, { produtoId: p.id });
  });

  it("dois toques ao mesmo tempo viram um só", async () => {
    const p = await produto();
    const r = await Promise.all([1, 2, 3].map(() => marcarAcabou(db, cozinheira, { produtoId: p.id })));
    expect(r.filter((x) => !x.repetido)).toHaveLength(1);
    expect(new Set(r.map((x) => x.acabouId)).size).toBe(1);
    await marcarVoltou(db, cozinheira, { produtoId: p.id });
  });
});

describe("horário de venda no servidor (RC-09 2a)", () => {
  it("fora do horário o lançamento é recusado e o cardápio mostra quando volta", async () => {
    const p = await produto();
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    try {
      // Hoje fechado (dia da semana da loja).
      await sql`UPDATE horario_unidade SET aberta = false, abre = NULL, ultimo_pedido = NULL, fecha = NULL
        WHERE unidade_id = ${unidadeId} AND dia = extract(isodow FROM (now() AT TIME ZONE (SELECT fuso_horario FROM unidade WHERE id = ${unidadeId})))::smallint`.execute(db);
      const e = await erroDe(lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 }));
      expect(e.codigo).toBe("conflito");
      expect(e.message).toMatch(/fora do horário de venda/);
      expect(await disp(p.id)).toMatchObject({ situacao: "fora_do_horario", horario: { motivo: "unidade_fechada" } });
    } finally {
      await abrirSempre(db);
    }
    await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  });
});

describe("venda liberada sem saldo pede contagem (RC-09)", () => {
  it("o supervisor libera e quem cuida da área recebe o aviso para contar", async () => {
    const carne = await ingrediente("Carne");
    await entrada(carne, "50");
    const p = await produto();
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: carne, quantidade: "100" }]);
    await criarUsuario(db, gerente, { nome: `Sup D ${sufixo}`, login: `disp.sup.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: `disp.sup.${sufixo}`, senha: SENHA_DE_TESTE } });
    const av = await sql<{ texto: string; para: string[] }>`SELECT texto, para_cargos AS para FROM aviso WHERE tipo = 'estoque.contar_venda_sem_saldo' AND (dados->>'rodadaId')::int = ${rodadaId}`.execute(db);
    expect(av.rows).toHaveLength(1);
    expect(av.rows[0]!.para).toEqual(["cozinheira"]);
    expect(av.rows[0]!.texto).toMatch(/Conte: Carne/);
  });
});
