/**
 * Disponibilidade para venda (E12; RC-09 seções 2 e 2a; decisão 0033). Contra PostgreSQL real. Só
 * dados fictícios. Critério da etapa: ingrediente zera e os produtos somem; entrada os devolve.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  porcoesDoGrupo,
  cardapioParaLancar,
  abrirPedido,
  bloquear,
  calcularDisponibilidade,
  conferirEstoque,
  cpfFicticio, criarUsuario,
  definirMargemOnline,
  enviarRodada,
  lancarItem,
  listarAcabados,
  marcarAcabou,
  marcarVoltou,
  painelDeVenda,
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
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";
import { comboComOLanche, produtoComDoisMolhos } from "./caso-dois-molhos";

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

  /**
   * Os dois casos da revisão do PR 758, por canal: o balcão (e o pendrive) repete o adicional até as "vezes por item"; a loja online,
   * o delivery, a mesa e o totem marcam cada adicional uma vez (`cadaAdicionalUmaVez`).
   */
  const grupoDoisMolhos = async (vezesDoA: number) => {
    const molhoA = await ingrediente("Molho A");
    const molhoB = await ingrediente("Molho B");
    const g = await salvarGrupoDeAdicionais(db, gerente, {
      nome: nome("Dois molhos"),
      minimo: 2,
      maximo: 2,
      itens: [
        { nome: "Molho A", precoCentavos: 200, maximoPorItem: vezesDoA },
        { nome: "Molho B", precoCentavos: 300 },
      ],
    });
    await ficha({ tipo: "adicional", adicionalId: g.itens[0]!.id }, [{ ingredienteId: molhoA, quantidade: "10" }]);
    await ficha({ tipo: "adicional", adicionalId: g.itens[1]!.id }, [{ ingredienteId: molhoB, quantidade: "10" }]);
    const queijo = await ingrediente("Queijo");
    await entrada(queijo, "1000");
    const p = await produto({ gruposAdicionais: [g.id] });
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: queijo, quantidade: "20" }]);
    return { p, g, molhoA, molhoB };
  };
  const nosCanais = async (id: number) => ({
    balcao: await disp(id),
    delivery: (await calcularDisponibilidade(db, { unidadeId, canal: "delivery", produtoIds: [id], publico: true, cadaAdicionalUmaVez: true })).get(id)!,
    totem: (await calcularDisponibilidade(db, { unidadeId, canal: "loja", produtoIds: [id], publico: true, cadaAdicionalUmaVez: true })).get(id)!,
    mesa: (await calcularDisponibilidade(db, { unidadeId, canal: "loja", produtoIds: [id], cadaAdicionalUmaVez: true })).get(id)!,
  });

  it("caso 1: mínimo 2, só o Molho A ('até 2 vezes') à venda: o balcão vende 2x o A; as telas do público não montam (esgotado)", async () => {
    const { p, g, molhoA } = await grupoDoisMolhos(2);
    await entrada(molhoA, "100");
    const c = await nosCanais(p.id);
    // Balcão: 2x o A por porção (100 g / 20 g = 5 porções).
    expect(c.balcao).toMatchObject({ situacao: "disponivel", porcoes: 5, adicionaisEsgotados: [g.itens[1]!.id] });
    for (const canal of ["delivery", "totem", "mesa"] as const) expect(c[canal], canal).toMatchObject({ situacao: "esgotado", porcoes: 0 });
  });

  it("caso 2: mínimo 2, Molho A com 10 porções e Molho B com 3: nas telas do público valem as 3 do B (últimas); no balcão, o A repetido também", async () => {
    const { p, molhoA, molhoB } = await grupoDoisMolhos(2);
    await entrada(molhoA, "100");
    await entrada(molhoB, "30");
    const c = await nosCanais(p.id);
    // Cada um uma vez: a 2ª melhor opção, o B (3 porções), e o selo de últimas unidades.
    for (const canal of ["delivery", "totem", "mesa"] as const) expect(c[canal], canal).toMatchObject({ situacao: "ultimas", porcoes: 3 });
    // Balcão: as vezes são A (10), A de novo (5) e B (3): a 2ª melhor, 5 porções (2x o A).
    expect(c.balcao).toMatchObject({ situacao: "disponivel", porcoes: 5 });
    // Com o A só uma vez também no balcão, valem as 3 do B.
    const umaVezSo = await grupoDoisMolhos(1);
    await entrada(umaVezSo.molhoA, "100");
    await entrada(umaVezSo.molhoB, "30");
    expect(await disp(umaVezSo.p.id)).toMatchObject({ situacao: "ultimas", porcoes: 3 });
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
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup D ${sufixo}`, login: `disp.sup.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: `disp.sup.${sufixo}`, senha: SENHA_DE_TESTE } });
    const av = await sql<{ texto: string; para: string[] }>`SELECT texto, para_cargos AS para FROM aviso WHERE tipo = 'estoque.contar_venda_sem_saldo' AND (dados->>'rodadaId')::int = ${rodadaId}`.execute(db);
    expect(av.rows).toHaveLength(1);
    expect(av.rows[0]!.para).toEqual(["cozinheira"]);
    expect(av.rows[0]!.texto).toMatch(/Conte: Carne/);
  });
});

describe("revisão da E12: brechas fechadas", () => {
  const pedidoDelivery = async () =>
    (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidadeId}, 'retirada', 'delivery', ${atendente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
  const supervisor = async () => {
    const login = `disp.sup2.${sufixo}`;
    const ja = await sql`SELECT 1 FROM usuario WHERE login = ${login}`.execute(db);
    if (!ja.rows.length) await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup D2 ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    return { login, senha: SENHA_DE_TESTE };
  };

  it("margem do delivery vale na reserva e no envio sem reserva; a loja não respeita a margem", async () => {
    const carne = await ingrediente("Carne");
    await entrada(carne, "1000");
    const p = await produto();
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: carne, quantidade: "100" }]);
    await definirMargemOnline(db, gerente, { ingredienteId: carne, quantidade: "300" });
    // Delivery quer 8, a margem deixa 7: a reserva recusa e o envio direto também.
    const a = await pedidoDelivery();
    const ra = await lancarItem(db, atendente, { pedidoId: a, produtoId: p.id, quantidade: 8 });
    expect((await erroDe(reservarRodada(db, atendente, { pedidoId: a, rodadaId: ra.rodadaId }))).codigo).toBe("conflito");
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId: a, rodadaId: ra.rodadaId }))).message).toMatch(/sem saldo/i);
    // 7 cabem: reserva e envia (a reserva vira a baixa).
    const b = await pedidoDelivery();
    const rb = await lancarItem(db, atendente, { pedidoId: b, produtoId: p.id, quantidade: 7 });
    await reservarRodada(db, atendente, { pedidoId: b, rodadaId: rb.rodadaId });
    await enviarRodada(db, atendente, { pedidoId: b, rodadaId: rb.rodadaId });
    // Sobram 300 g, que são a margem: a loja vende; o delivery não.
    expect((await disp(p.id, "delivery")).situacao).toBe("esgotado");
    expect((await disp(p.id, "loja")).porcoes).toBe(3);
    const c = await pedidoDelivery();
    const rc = await lancarItem(db, atendente, { pedidoId: c, produtoId: p.id, quantidade: 1 });
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId: c, rodadaId: rc.rodadaId }))).message).toMatch(/sem saldo/i);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const rl = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 3 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId: rl.rodadaId });
  });

  it("combo marcado como acabou: o lançado antes não vai (nem com liberação) e não reserva; opção que acabou não lança", async () => {
    const pao = await ingrediente("Pão", "un");
    await entrada(pao, "20");
    const lanche = await produto();
    const b1 = await produto();
    const b2 = await produto();
    for (const x of [lanche, b1, b2]) await ficha({ tipo: "produto", produtoId: x.id }, [{ ingredienteId: pao, quantidade: "1" }]);
    const combo = await salvarProduto(db, gerente, {
      nome: nome("Combo"),
      categoriaId: cat,
      precoCentavos: 3000,
      combo: {
        partes: [
          { nome: "Lanche", opcoes: [{ produtoId: lanche.id, acrescimoCentavos: 0 }] },
          { nome: "Bebida", opcoes: [{ produtoId: b1.id, acrescimoCentavos: 0 }, { produtoId: b2.id, acrescimoCentavos: 0 }] },
        ],
      },
    });
    const pt = combo.combo!.partes;
    const escolha = (k: number) => ({ combo: [{ parteId: pt[0]!.id, opcaoId: pt[0]!.opcoes[0]!.id }, { parteId: pt[1]!.id, opcaoId: pt[1]!.opcoes[k]!.id }] });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: combo.id, quantidade: 1, escolha: escolha(0) });
    await marcarAcabou(db, cozinheira, { produtoId: combo.id });
    expect((await disp(combo.id)).situacao).toBe("acabou");
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: await supervisor() }))).message).toMatch(/acabou/);
    expect((await erroDe(reservarRodada(db, atendente, { pedidoId, rodadaId }))).message).toMatch(/acabou/);
    await marcarVoltou(db, cozinheira, { produtoId: combo.id });
    // A opção 1 da bebida acabou: com ela não lança; com a opção 2, sim.
    await marcarAcabou(db, cozinheira, { produtoId: b1.id });
    const outro = await abrirPedido(db, atendente, { tipo: "balcao" });
    expect((await erroDe(lancarItem(db, atendente, { pedidoId: outro.pedidoId, produtoId: combo.id, quantidade: 1, escolha: escolha(0) }))).message).toMatch(/acabou/);
    await lancarItem(db, atendente, { pedidoId: outro.pedidoId, produtoId: combo.id, quantidade: 1, escolha: escolha(1) });
    // O item lançado antes com a opção que acabou também não vai.
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId }))).message).toMatch(/acabou/);
    await marcarVoltou(db, cozinheira, { produtoId: b1.id });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
  });

  it("produto comum que acabou não vai nem com a liberação do supervisor", async () => {
    const carne = await ingrediente("Carne");
    const p = await produto();
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: carne, quantidade: "100" }]);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await marcarAcabou(db, cozinheira, { produtoId: p.id });
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: await supervisor() }))).message).toMatch(/acabou/);
    await marcarVoltou(db, cozinheira, { produtoId: p.id });
  });

  it("combo: valem os adicionais obrigatórios do próprio combo, não os das opções", async () => {
    const pao = await ingrediente("Pão", "un");
    const molho = await ingrediente("Molho");
    await entrada(pao, "10");
    // Opção com grupo obrigatório sem estoque: no combo esse grupo não é cobrado nem baixado.
    const gOp = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Ponto op"), minimo: 1, maximo: 1, itens: [{ nome: "Molho da opção", precoCentavos: 0 }] });
    await ficha({ tipo: "adicional", adicionalId: gOp.itens[0]!.id }, [{ ingredienteId: molho, quantidade: "50" }]);
    const lanche = await produto({ gruposAdicionais: [gOp.id] });
    await ficha({ tipo: "produto", produtoId: lanche.id }, [{ ingredienteId: pao, quantidade: "1" }]);
    expect((await disp(lanche.id)).situacao).toBe("esgotado");
    const gCombo = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Molho do combo"), minimo: 1, maximo: 1, itens: [{ nome: "Molho extra", precoCentavos: 0 }] });
    await ficha({ tipo: "adicional", adicionalId: gCombo.itens[0]!.id }, [{ ingredienteId: molho, quantidade: "100" }]);
    const combo = await salvarProduto(db, gerente, {
      nome: nome("Combo"),
      categoriaId: cat,
      precoCentavos: 3000,
      gruposAdicionais: [gCombo.id],
      combo: { partes: [{ nome: "Lanche", opcoes: [{ produtoId: lanche.id, acrescimoCentavos: 0 }] }] },
    });
    // O grupo do combo (molho) está sem estoque: esgotado.
    expect((await disp(combo.id)).situacao).toBe("esgotado");
    await entrada(molho, "200");
    // Pão 10; molho do combo 200/100 = 2.
    expect(await disp(combo.id)).toMatchObject({ situacao: "ultimas", porcoes: 2 });
  });

  it("horário da categoria por canal: fechada na loja hoje, aberta no delivery", async () => {
    const outra = (await salvarCategoria(db, gerente, { nome: `Fechada ${sufixo}` })).id;
    const p = await produto({ categoriaId: outra });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const antes = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    try {
      await sql`INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo)
        VALUES (${unidadeId}, 'loja', ${outra}, extract(isodow FROM (now() AT TIME ZONE (SELECT fuso_horario FROM unidade WHERE id = ${unidadeId})))::smallint, 'fechado')
        ON CONFLICT ON CONSTRAINT horario_venda_unico DO UPDATE SET modo = 'fechado', inicio = NULL, fim = NULL`.execute(db);
      expect((await disp(p.id, "loja")).situacao).toBe("fora_do_horario");
      expect((await disp(p.id, "delivery")).situacao).toBe("disponivel");
      expect((await erroDe(lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 }))).message).toMatch(/fora do horário/);
      expect((await erroDe(reservarRodada(db, atendente, { pedidoId, rodadaId: antes.rodadaId }))).message).toMatch(/fora do horário/);
      // O item lançado antes do horário acabar segue para a produção (decisão 0033, item 8).
      await enviarRodada(db, atendente, { pedidoId, rodadaId: antes.rodadaId });
    } finally {
      await abrirSempre(db);
    }
  });

  it("lote vencido não conta como livre para venda", async () => {
    const creme = await ingrediente("Creme", "un");
    const p = await produto();
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: creme, quantidade: "1" }]);
    const u = await db.selectFrom("unidade").select(["id", "fuso_horario"]).where("id", "=", unidadeId).executeTakeFirstOrThrow();
    try {
      await db.updateTable("unidade").set({ fuso_horario: "Etc/GMT+12" }).where("id", "=", u.id).execute();
      const hoje = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
      await registrarEntrada(db, gerente, { itens: [{ ingredienteId: creme, quantidade: "5", local: "em_uso", valorCentavos: 100, validade: hoje }] });
      expect((await disp(p.id)).porcoes).toBe(5);
      await db.updateTable("unidade").set({ fuso_horario: "Etc/GMT-14" }).where("id", "=", u.id).execute();
      expect(await disp(p.id)).toMatchObject({ situacao: "esgotado", porcoes: 0 });
    } finally {
      await db.updateTable("unidade").set({ fuso_horario: u.fuso_horario }).where("id", "=", u.id).execute();
    }
  });

  it("painel da produção: quem conta às cegas não vê o número de porções", async () => {
    const carne = await ingrediente("Carne");
    await entrada(carne, "500");
    const p = await produto();
    await ficha({ tipo: "produto", produtoId: p.id }, [{ ingredienteId: carne, quantidade: "100" }]);
    expect((await painelDeVenda(db, gerente)).find((x) => x.produtoId === p.id)).toMatchObject({ situacao: "disponivel", porcoes: 5 });
    expect((await painelDeVenda(db, cozinheira)).find((x) => x.produtoId === p.id)).toMatchObject({ situacao: "disponivel", porcoes: null });
    expect((await erroDe(painelDeVenda(db, atendente))).codigo).toBe("sem_permissao");
  });

  it("combo fica fora do horário quando uma parte inteira está fora (com a hora em que volta)", async () => {
    const outra = (await salvarCategoria(db, gerente, { nome: `Bebidas fora ${sufixo}` })).id;
    const lanche = await produto();
    const bebida = await produto({ categoriaId: outra });
    const combo = await salvarProduto(db, gerente, {
      nome: nome("Combo"),
      categoriaId: cat,
      precoCentavos: 3000,
      combo: { partes: [{ nome: "Lanche", opcoes: [{ produtoId: lanche.id, acrescimoCentavos: 0 }] }, { nome: "Bebida", opcoes: [{ produtoId: bebida.id, acrescimoCentavos: 0 }] }] },
    });
    expect((await disp(combo.id)).situacao).toBe("disponivel");
    try {
      await sql`INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo)
        VALUES (${unidadeId}, 'loja', ${outra}, extract(isodow FROM (now() AT TIME ZONE (SELECT fuso_horario FROM unidade WHERE id = ${unidadeId})))::smallint, 'fechado')
        ON CONFLICT ON CONSTRAINT horario_venda_unico DO UPDATE SET modo = 'fechado', inicio = NULL, fim = NULL`.execute(db);
      expect(await disp(combo.id)).toMatchObject({ situacao: "fora_do_horario", horario: { motivo: expect.any(String) } });
    } finally {
      await abrirSempre(db);
    }
  });
});

describe("o caso 1 da revisão do PR 758 no balcão (o cardápio do Novo pedido)", () => {
  it("o atendente repete o Molho A: o produto está à venda no cardápio do balcão", async () => {
    const p = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    expect((await cardapioParaLancar(db, atendente)).find((i) => i.id === p.id)?.situacao).toBe("disponivel");
  });
  it("porcoesDoGrupo: a N-ésima melhor vez (com mínimo 1, a melhor; sem vezes que bastem, 0; nulo, sem limite)", () => {
    expect(porcoesDoGrupo([{ porcoes: 10, vezes: 1 }, { porcoes: 3, vezes: 1 }], 1)).toBe(10);
    expect(porcoesDoGrupo([{ porcoes: 10, vezes: 1 }, { porcoes: 3, vezes: 1 }], 2)).toBe(3);
    expect(porcoesDoGrupo([{ porcoes: 10, vezes: 2 }, { porcoes: 3, vezes: 1 }], 2)).toBe(5);
    expect(porcoesDoGrupo([{ porcoes: 10, vezes: 2 }, { porcoes: 0, vezes: 1 }], 2)).toBe(5);
    expect(porcoesDoGrupo([{ porcoes: 10, vezes: 1 }, { porcoes: 0, vezes: 1 }], 2)).toBe(0);
    expect(porcoesDoGrupo([{ porcoes: 1, vezes: 2 }], 2)).toBe(0);
    expect(porcoesDoGrupo([{ porcoes: null, vezes: 1 }, { porcoes: 4, vezes: 1 }], 2)).toBe(4);
    expect(porcoesDoGrupo([{ porcoes: null, vezes: 2 }], 2)).toBeNull();
  });
});

describe("2ª revisão do PR 758: o lanche dos 2 molhos dentro de um combo", () => {
  it("os grupos do lanche não valem no combo: a opção e o combo à venda no balcão e nas telas do público", async () => {
    const lanche = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    const combo = await comboComOLanche(db, gerente, lanche.id, { categoriaId: cat });
    for (const umaVez of [false, true]) {
      const d = await calcularDisponibilidade(db, { unidadeId, canal: "loja", produtoIds: [lanche.id, combo.id], cadaAdicionalUmaVez: umaVez });
      // Sozinho, o lanche só fecha no balcão (2x o A); como opção do combo, os molhos não são perguntados.
      expect(d.get(lanche.id)).toMatchObject({ situacao: umaVez ? "esgotado" : "disponivel", situacaoNoCombo: "disponivel" });
      expect(d.get(combo.id)?.situacao).toBe("disponivel");
    }
    const noBalcao = (await cardapioParaLancar(db, atendente)).find((i) => i.id === combo.id)!;
    expect(noBalcao.escolhas?.combo?.[0]?.opcoes[0]?.vendavel).toBe(true);
  });
});
