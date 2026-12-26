/**
 * Fotografia da lista de pedidos abertos por pessoa com MAIS de 300 comandas abertas (faxina, item 3). O limite de 300
 * vale depois do filtro da pessoa: quem só lança continua vendo o pedido dela mesmo com 300 outros abertos antes dele.
 * Num banco só deste teste (a lista é do banco inteiro). Contra PostgreSQL real, só dados fictícios.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { abrirPedido, lancarItem, listarPedidosAbertos, mesasOcupadas, salvarCategoria, salvarProduto, tirarItem, type Ator } from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste } from "./apoio";

const LIMITE = 300;
let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(async () => {
  await db.destroy();
});

const balcao = async (b: Banco, quem: Ator, nome: string) => (await abrirPedido(b, quem, { tipo: "balcao", nome })).pedidoId;
const ids = async (b: Banco, quem: Ator) => (await listarPedidosAbertos(b, quem)).map((p) => p.id);

it("com mais de 300 abertos, cada um recebe os seus 300 mais antigos, na ordem de abertura", { timeout: 90_000 }, async () => {
  await comBancoSoDoTeste(db, "abertos", async (b) => {
    const gerente = await atorDoCargo(b, "gerente_geral");
    const supervisor = await atorDoCargo(b, "supervisor");
    const atendente = await atorDoCargo(b, "atendente");
    const categoria = (await salvarCategoria(b, gerente, { nome: "Abertos" })).id;
    const produtoId = (await salvarProduto(b, gerente, { nome: "Produto dos abertos", categoriaId: categoria, precoCentavos: 700 })).id;

    // Um pedido do atendente já encerrado: não aparece para ninguém.
    const encerrado = await balcao(b, atendente, "Encerrado");
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${encerrado}, 'cancelado', ${atendente.usuarioId})`.execute(b);

    const doSupervisor: number[] = [];
    for (let i = 0; i < LIMITE + 10; i++) doSupervisor.push(await balcao(b, supervisor, `Outro ${i}`));
    // O atendente não abriu estes três: num lançou item, noutro lançou e tirou, e no terceiro só o supervisor lançou.
    const ajudou = await balcao(b, supervisor, "Ajudou");
    await lancarItem(b, atendente, { pedidoId: ajudou, produtoId, quantidade: 2 });
    const lancouETirou = await balcao(b, supervisor, "Lançou e tirou");
    const { itemId } = await lancarItem(b, atendente, { pedidoId: lancouETirou, produtoId, quantidade: 1 });
    await tirarItem(b, atendente, { pedidoId: lancouETirou, itemId });
    const soDoSupervisor = await balcao(b, supervisor, "Só do supervisor");
    await lancarItem(b, supervisor, { pedidoId: soDoSupervisor, produtoId, quantidade: 1 });
    const mesa = (await abrirPedido(b, atendente, { tipo: "mesa", mesa: "m1" })).pedidoId;
    const doAtendente = await balcao(b, atendente, "Meu");

    expect(await ids(b, atendente)).toEqual([ajudou, lancouETirou, mesa, doAtendente]);
    expect((await listarPedidosAbertos(b, atendente)).map((p) => [p.nome, p.enviados, p.esperando, p.enviadoCentavos])).toEqual([
      ["Ajudou", 0, 2, 0],
      ["Lançou e tirou", 0, 0, 0],
      [null, 0, 0, 0],
      ["Meu", 0, 0, 0],
    ]);
    // Quem vê todos recebe os 300 mais antigos; o mapa das mesas não perde a mesa que ficou depois deles.
    expect(await ids(b, supervisor)).toEqual(doSupervisor.slice(0, LIMITE));
    expect((await mesasOcupadas(b, atendente)).map((m) => [m.codigo, m.pedidoId])).toEqual([["m1", mesa]]);

    // Com mais de 300 dele, o corte também é nos 300 mais antigos dele.
    const seus = [ajudou, lancouETirou, mesa, doAtendente];
    for (let i = 0; i < LIMITE; i++) seus.push(await balcao(b, atendente, `Meu ${i}`));
    expect(await ids(b, atendente)).toEqual(seus.slice(0, LIMITE));
  });
});
