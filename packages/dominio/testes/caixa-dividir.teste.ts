/**
 * Dividir a conta (E17 parte 3; RC-20 §5b; decisão 0038). A conta exata (milhares de combinações
 * aleatórias: a soma das partes é o item e a soma das contas é o total), os exemplos do requisito e,
 * contra PostgreSQL real: dividir por item (iguais, porcentagem, valor), a conta em partes iguais, pagar a
 * parte de cada um, parte paga não diminui, trava do banco e dois aparelhos ao mesmo tempo.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  aplicarDesconto,
  entrarNaMesa,
  gerarQrDaMesa,
  verMesaPublica,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  calcularConta,
  cancelarItemEnviado,
  criarTerminal,
  cpfFicticio, criarUsuario,
  dividirConta,
  enviarRodada,
  lancarItem,
  partesPorPagador,
  receberPagamento,
  repartir,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  type Ator,
  type LinhaDaConta,
  type RegraDeDivisao,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

describe("a conta exata (sem banco)", () => {
  it("exemplos do requisito: R$ 29,99 por 2 e R$ 10,00 por 3", () => {
    expect(repartir(2999, [1, 1])).toEqual([1500, 1499]);
    expect(repartir(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(repartir(1000, [5000, 3000, 2000])).toEqual([500, 300, 200]);
    expect(repartir(1, [0, 1])).toEqual([0, 1]);
  });

  it("10 mil combinações aleatórias: a soma das partes é sempre o total, nenhuma negativa", () => {
    let semente = 12345;
    const aleatorio = (n: number) => {
      semente = (semente * 1103515245 + 12345) % 2 ** 31;
      return semente % n;
    };
    for (let k = 0; k < 10000; k++) {
      const total = aleatorio(10_000_000);
      const pesos: number[] = Array.from({ length: 1 + aleatorio(12) }, (): number => (aleatorio(5) === 0 ? 0 : 1 + aleatorio(10000)));
      if (!pesos.some((p) => p > 0)) pesos[0] = 1;
      const partes = repartir(total, pesos);
      expect(partes.reduce((a, b) => a + b, 0)).toBe(total);
      expect(partes.every((p, i) => p >= 0 && (pesos[i] === 0 ? p === 0 : true))).toBe(true);
    }
  });

  it("2 mil contas aleatórias divididas: a soma das contas de todos é o total da mesa", () => {
    let semente = 777;
    const aleatorio = (n: number) => {
      semente = (semente * 1103515245 + 12345) % 2 ** 31;
      return semente % n;
    };
    const pessoas = ["Ana", "Beto", "Caio", "Duda", "Eva"];
    for (let k = 0; k < 2000; k++) {
      const linhas: LinhaDaConta[] = Array.from({ length: 1 + aleatorio(8) }, (_, i) => {
        const q = 1 + aleatorio(4);
        const u = 1 + aleatorio(9000);
        return { itemId: i + 1, produto: `P${i}`, quantidade: q, unitarioCentavos: u, totalCentavos: u * q, cliente: aleatorio(3) === 0 ? null : pessoas[aleatorio(5)]! };
      });
      const itens = linhas.reduce((t, l) => t + l.totalCentavos, 0);
      const regras: RegraDeDivisao[] = [];
      for (const l of linhas) {
        const tipo = aleatorio(4);
        if (tipo === 0) continue;
        const quem = pessoas.slice(0, 1 + aleatorio(5));
        if (tipo === 1) regras.push({ itemId: l.itemId, modo: "iguais", pagadores: quem, pesos: null });
        else if (tipo === 2) {
          const pesos = repartir(10000, quem.map(() => 1 + aleatorio(9)));
          regras.push({ itemId: l.itemId, modo: "porcento", pagadores: quem, pesos });
        } else regras.push({ itemId: l.itemId, modo: "valor", pagadores: quem, pesos: repartir(l.totalCentavos, quem.map(() => 1 + aleatorio(9))) });
      }
      if (aleatorio(3) === 0) regras.push({ itemId: null, modo: "iguais", pagadores: pessoas.slice(0, 1 + aleatorio(5)), pesos: null });
      const desconto = aleatorio(2) ? aleatorio(itens + 1) : 0;
      const servico = Math.floor(((itens - desconto) * aleatorio(21) + 50) / 100);
      const r = partesPorPagador(linhas, regras.length ? regras : null, desconto, servico, []);
      expect(r.pagadores.reduce((t, p) => t + p.totalCentavos, 0)).toBe(itens - desconto + servico);
      expect(r.pagadores.reduce((t, p) => t + p.itensCentavos, 0)).toBe(itens);
      expect(r.pagadores.every((p) => p.totalCentavos >= 0 && p.descontoCentavos >= 0 && p.servicoCentavos >= 0)).toBe(true);
    }
  });
});

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-dividir-${sufixo}-${++n}`;

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Pedido de balcão enviado; cada item com quem pediu ("cliente"). */
async function pedidoEnviado(itens: { preco: number; quantidade?: number; cliente?: string }[], servico = 0) {
  // Serviço só nasce na mesa; para o teste, o pedido é gravado com a taxa direto.
  const pedidoId = servico
    ? (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por, servico_porcento) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}, ${servico}) RETURNING id`.execute(db)).rows[0]!.id
    : (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  let rodadaId = 0;
  const itemIds: number[] = [];
  for (const it of itens) {
    const p = await salvarProduto(db, gerente, { nome: `Div ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: it.preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: it.quantidade ?? 1, ...(it.cliente ? { cliente: it.cliente } : {}) });
    rodadaId = r.rodadaId;
    itemIds.push(r.itemId);
  }
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, itemIds };
}
const partes = async (pedidoId: number) => Object.fromEntries((await calcularConta(db, pedidoId)).pagadores.map((p) => [p.pagador, p.totalCentavos]));

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Dividir ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa div ${sufixo}`, area: "cozinha" })).id;
  const login = `div.cx.${sufixo}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa div ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Div ${sufixo}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
});
afterAll(async () => {
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-div-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await db.destroy();
});

describe("dividir a conta (banco real)", () => {
  it("sem divisão: cada um paga o seu; o que não tem dono é da Mesa", async () => {
    const { pedidoId } = await pedidoEnviado([{ preco: 2000, cliente: "Ana" }, { preco: 1500, cliente: "Beto" }, { preco: 999 }]);
    expect(await partes(pedidoId)).toEqual({ Ana: 2000, Beto: 1500, Mesa: 999 });
  });

  it("a porção no meio, cada um o seu lanche; e o resto da conta em partes iguais", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 2000, cliente: "Ana" }, { preco: 1500, cliente: "Beto" }, { preco: 2999 }]);
    let c = await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[2]!, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
    expect(Object.fromEntries(c.pagadores.map((p) => [p.pagador, p.totalCentavos]))).toEqual({ Ana: 3500, Beto: 2999 });
    // Conta inteira em 3 partes iguais (6.499 = 2.167 + 2.166 + 2.166).
    c = await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Beto", "Caio"], pesos: null }], chave: ch() });
    expect(c.pagadores.map((p) => p.totalCentavos)).toEqual([2167, 2166, 2166]);
    expect(c.pagadores.reduce((t, p) => t + p.totalCentavos, 0)).toBe(c.totalCentavos);
  });

  it("porcentagem e valor; o que não fecha é recusado (também pelo banco)", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 9000 }]);
    let c = await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "porcento", pagadores: ["Ana", "Beto", "Caio"], pesos: [5000, 3000, 2000] }], chave: ch() });
    expect(c.pagadores.map((p) => p.totalCentavos)).toEqual([4500, 2700, 1800]);
    c = await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "valor", pagadores: ["Ana", "Beto"], pesos: [6000, 3000] }], chave: ch() });
    expect(c.pagadores.map((p) => [p.pagador, p.totalCentavos])).toEqual([["Ana", 6000], ["Beto", 3000]]);
    expect((await erroDe(dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "valor", pagadores: ["Ana", "Beto"], pesos: [6000, 2999] }], chave: ch() }))).message).toMatch(/somam diferente/);
    expect((await erroDe(dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "porcento", pagadores: ["Ana", "Beto"], pesos: [5000, 4999] }], chave: ch() }))).message).toMatch(/somar 100%/);
    expect((await erroDe(dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "iguais", pagadores: ["Ana", "ana"], pesos: null }], chave: ch() }))).message).toMatch(/duas vezes/);
    // Por fora, o banco também não grava o que não fecha.
    const div = (await sql<{ id: number }>`INSERT INTO pedido_divisao (pedido_id, chave, por) VALUES (${pedidoId}, ${ch()}, ${caixa.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO pedido_divisao_regra (divisao_id, pedido_item_id, modo, pagadores, pesos) VALUES (${div}, ${itemIds[0]!}, 'valor', ${["A", "B"]}::text[], ${[1, 1]}::int[])`.execute(db)).rejects.toThrow(/não fecha/);
    await expect(sql`INSERT INTO pedido_divisao_regra (divisao_id, pedido_item_id, modo, pagadores, pesos) VALUES (${div}, ${itemIds[0]!}, 'porcento', ${["A", "B"]}::text[], ${[1, 1]}::int[])`.execute(db)).rejects.toThrow(/100%/);
  });

  it("cada um paga a sua parte; a parte paga não diminui; a conta quita com todos", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 2999 }]);
    await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1501, pagador: "Ana", chave: ch() }))).message).toMatch(/maior do que falta para Ana \(R\$ 15,00\)/);
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 100, pagador: "Zé", chave: ch() }))).message).toMatch(/não está na divisão/);
    let c = await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1500, pagador: "Ana", chave: ch() });
    expect(c.pagadores.find((p) => p.pagador === "Ana")).toMatchObject({ pagoCentavos: 1500, saldoCentavos: 0 });
    // Ana já pagou: a nova divisão não pode deixar a parte dela menor do que R$ 15,00.
    expect((await erroDe(dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "iguais", pagadores: ["Ana", "Beto", "Caio"], pesos: null }], chave: ch() }))).message).toMatch(/Ana já pagou R\$ 15,00/);
    c = await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 1499, recebidoCentavos: 2000, pagador: "Beto", chave: ch() });
    expect(c).toMatchObject({ quitada: true, saldoCentavos: 0 });
    expect((await erroDe(dividirConta(db, caixa, { pedidoId, regras: [], chave: ch() }))).message).toMatch(/já foi paga/);
  });

  it("item cancelado depois da divisão por valor: vale em partes iguais e pede para dividir de novo", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 1000, quantidade: 2 }]);
    await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "valor", pagadores: ["Ana", "Beto"], pesos: [1500, 500] }], chave: ch() });
    await cancelarItemEnviado(db, gerente, { pedidoId, pedidoItemId: itemIds[0]!, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Desistiu", chave: ch() });
    const c = await calcularConta(db, pedidoId);
    expect(c.divisaoParaRevisar).toBe(true);
    expect(c.pagadores.map((p) => p.totalCentavos)).toEqual([500, 500]);
  });

  it("dois aparelhos dividindo e o caixa recebendo ao mesmo tempo: sem parte perdida, sem cobrança dupla", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 3000, cliente: "Ana" }, { preco: 3001 }]);
    await Promise.allSettled([
      dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[1]!, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() }),
      dividirConta(db, caixa, { pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Beto", "Caio"], pesos: null }], chave: ch() }),
      receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1000, pagador: "Ana", chave: ch() }),
    ]);
    const c = await calcularConta(db, pedidoId);
    expect(c.pagadores.reduce((t, p) => t + p.totalCentavos, 0)).toBe(c.totalCentavos);
    expect(c.pagadores.reduce((t, p) => t + p.pagoCentavos, 0) + c.pagoSemDonoCentavos).toBe(c.pagoCentavos);
    expect(c.pagamentos.filter((p) => !p.estorno).length).toBeLessThanOrEqual(1);
    expect(c.pagadores.every((p) => p.saldoCentavos >= 0)).toBe(true);
  });

  it("toque duplo grava uma divisão; quem não lança pedido nem opera o caixa não divide", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 1000 }]);
    const d = { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() };
    await Promise.all([dividirConta(db, caixa, d), dividirConta(db, caixa, d)]);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_divisao WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe("1");
    const cozinheira = await atorDoCargo(db, "cozinheira");
    expect((await erroDe(dividirConta(db, cozinheira, { ...d, chave: ch() }))).codigo).toBe("sem_permissao");
    // O atendente ainda não divide (a resposta traz os pagamentos do caixa; decisão 0038).
    expect((await erroDe(dividirConta(db, atendente, { ...d, chave: ch() }))).codigo).toBe("sem_permissao");
    await expect(sql`DELETE FROM pedido_divisao_regra`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE pedido_divisao SET em = now()`.execute(db)).rejects.toThrow();
  });

  it("parte paga não diminui também ao cancelar item ou dar desconto depois", async () => {
    const sup = `div.sup.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup div ${sufixo}`, login: sup, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const cancelar = (pedidoId: number, itemId: number) =>
      cancelarItemEnviado(db, gerente, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Desistiu", chave: ch() });
    // Por valor: Ana R$ 20, Beto R$ 10; Ana paga; cancelar 1 unidade deixaria Ana com R$ 10.
    const a = await pedidoEnviado([{ preco: 1000, quantidade: 3 }]);
    await dividirConta(db, caixa, { pedidoId: a.pedidoId, regras: [{ itemId: a.itemIds[0]!, modo: "valor", pagadores: ["Ana", "Beto"], pesos: [2000, 1000] }], chave: ch() });
    await receberPagamento(db, caixa, { pedidoId: a.pedidoId, forma: "pix", valorCentavos: 2000, pagador: "Ana", chave: ch() });
    expect((await erroDe(cancelar(a.pedidoId, a.itemIds[0]!))).message).toMatch(/Ana já pagou R\$ 20,00/);
    // Sem divisão: Ana paga o item dela; cancelar o item dela é recusado (o dinheiro não vira do Beto).
    const b = await pedidoEnviado([{ preco: 3000, cliente: "Ana" }, { preco: 4000, cliente: "Beto" }]);
    await receberPagamento(db, caixa, { pedidoId: b.pedidoId, forma: "pix", valorCentavos: 3000, pagador: "Ana", chave: ch() });
    expect((await erroDe(cancelar(b.pedidoId, b.itemIds[0]!))).message).toMatch(/Ana já pagou/);
    // Desconto que deixaria Ana abaixo do que pagou: recusado.
    expect(
      (await erroDe(aplicarDesconto(db, caixa, { pedidoId: b.pedidoId, tipo: "porcento", porcento: 50, motivo: "Casa", autorizacao: { login: sup, senha: SENHA_DE_TESTE }, chave: ch() }))).message,
    ).toMatch(/Ana já pagou/);
    expect((await calcularConta(db, b.pedidoId)).pagadores.every((p) => p.saldoCentavos >= 0)).toBe(true);
  });

  it("conta dividida pede de quem é o pagamento; nomes iguais sem diferença de maiúsculas; Mesa é reservado", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 1000, cliente: "ana" }, { preco: 1000 }]);
    await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[1]!, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
    expect(await partes(pedidoId)).toEqual({ Ana: 1500, Beto: 500 });
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 100, chave: ch() }))).message).toMatch(/diga de quem/);
    const c = await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1500, pagador: "ANA", chave: ch() });
    expect(c.pagadores.find((p) => p.pagador === "Ana")!.saldoCentavos).toBe(0);
    expect((await erroDe(dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[1]!, modo: "iguais", pagadores: ["Mesa", "Beto"], pesos: null }], chave: ch() }))).message).toMatch(/reservado/);
  });

  it("pagamento da Ana ao mesmo tempo que uma divisão que reduz a parte dela: nunca fica parte menor que o pago", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([{ preco: 3000 }]);
    await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
    await Promise.allSettled([
      receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1500, pagador: "Ana", chave: ch() }),
      dividirConta(db, caixa, { pedidoId, regras: [{ itemId: itemIds[0]!, modo: "valor", pagadores: ["Ana", "Beto"], pesos: [500, 2500] }], chave: ch() }),
    ]);
    const c = await calcularConta(db, pedidoId);
    expect(c.pagadores.every((p) => p.saldoCentavos >= 0)).toBe(true);
  });

  it("o celular mostra a parte da pessoa na divisão", async () => {
    const supervisor = await atorDoCargo(db, "supervisor");
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
      SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = 'm6' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
    const codigo = (await gerarQrDaMesa(db, supervisor, { mesa: "m6" })).codigo;
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m6" });
    const { segredo } = await entrarNaMesa(db, codigo, { nome: "Ana" });
    const p = await salvarProduto(db, gerente, { nome: `Mesa div ${sufixo}`, categoriaId: cat, precoCentavos: 2999, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const antes = await verMesaPublica(db, codigo, segredo);
    expect(antes.meuTotalCentavos).toBe(0);
    await dividirConta(db, caixa, { pedidoId, regras: [{ itemId, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
    const c = await calcularConta(db, pedidoId);
    expect((await verMesaPublica(db, codigo, segredo)).meuTotalCentavos).toBe(c.pagadores.find((x) => x.pagador === "Ana")!.totalCentavos);
  });

  it("com serviço, mexer no pedido dos outros não muda nem 1 centavo a parte de quem já pagou", async () => {
    // Revisão (2ª rodada): serviço de 15%; a Ana paga a parte dela e o Beto pede mais.
    const a = await pedidoEnviado([{ preco: 2705, cliente: "Ana" }, { preco: 1105, cliente: "Beto" }], 15);
    const parteAna = (await calcularConta(db, a.pedidoId)).pagadores.find((p) => p.pagador === "Ana")!.totalCentavos;
    await receberPagamento(db, caixa, { pedidoId: a.pedidoId, forma: "pix", valorCentavos: parteAna, pagador: "Ana", chave: ch() });
    const p = await salvarProduto(db, gerente, { nome: `Mais ${sufixo}`, categoriaId: cat, precoCentavos: 2801, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: a.pedidoId, produtoId: p.id, quantidade: 1, cliente: "Beto" });
    await enviarRodada(db, atendente, { pedidoId: a.pedidoId, rodadaId });
    let c = await calcularConta(db, a.pedidoId);
    expect(c.pagadores.find((x) => x.pagador === "Ana")).toMatchObject({ totalCentavos: parteAna, saldoCentavos: 0 });
    const beto = c.pagadores.find((x) => x.pagador === "Beto")!;
    expect(beto.saldoCentavos).toBe(c.saldoCentavos);
    c = await receberPagamento(db, caixa, { pedidoId: a.pedidoId, forma: "pix", valorCentavos: beto.saldoCentavos, pagador: "Beto", chave: ch() });
    expect(c.quitada).toBe(true);
    // Serviço de 10%; a Ana paga; cancelar uma unidade do Beto passa e a parte da Ana fica igual.
    const b = await pedidoEnviado([{ preco: 4657, cliente: "Ana" }, { preco: 177, quantidade: 4, cliente: "Beto" }], 10);
    const parte = (await calcularConta(db, b.pedidoId)).pagadores.find((x) => x.pagador === "Ana")!.totalCentavos;
    await receberPagamento(db, caixa, { pedidoId: b.pedidoId, forma: "pix", valorCentavos: parte, pagador: "Ana", chave: ch() });
    await cancelarItemEnviado(db, gerente, { pedidoId: b.pedidoId, pedidoItemId: b.itemIds[1]!, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Desistiu", chave: ch() });
    c = await calcularConta(db, b.pedidoId);
    expect(c.pagadores.find((x) => x.pagador === "Ana")).toMatchObject({ totalCentavos: parte, saldoCentavos: 0 });
    expect(c.pagadores.reduce((t, x) => t + x.totalCentavos, 0)).toBe(c.totalCentavos);
  });

  it("quando os outros já pagaram parte, o centavo vai para quem ainda deve", async () => {
    // Revisão (3ª rodada): Ana paga tudo; Beto paga R$ 1,00 e depois pede mais.
    const a = await pedidoEnviado([{ preco: 2705, cliente: "Ana" }, { preco: 1105, cliente: "Beto" }], 15);
    const parteAna = (await calcularConta(db, a.pedidoId)).pagadores.find((p) => p.pagador === "Ana")!.totalCentavos;
    await receberPagamento(db, caixa, { pedidoId: a.pedidoId, forma: "pix", valorCentavos: parteAna, pagador: "Ana", chave: ch() });
    await receberPagamento(db, caixa, { pedidoId: a.pedidoId, forma: "pix", valorCentavos: 100, pagador: "Beto", chave: ch() });
    const p = await salvarProduto(db, gerente, { nome: `Mais2 ${sufixo}`, categoriaId: cat, precoCentavos: 2801, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: a.pedidoId, produtoId: p.id, quantidade: 1, cliente: "Beto" });
    await enviarRodada(db, atendente, { pedidoId: a.pedidoId, rodadaId });
    const c = await calcularConta(db, a.pedidoId);
    expect(c.pagadores.find((x) => x.pagador === "Ana")).toMatchObject({ totalCentavos: parteAna, saldoCentavos: 0 });
    expect(c.pagadores.find((x) => x.pagador === "Beto")!.saldoCentavos).toBe(c.saldoCentavos);
    expect(c.pagadores.reduce((t, x) => t + x.totalCentavos, 0)).toBe(c.totalCentavos);
  });
});
