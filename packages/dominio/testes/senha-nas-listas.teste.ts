/**
 * A senha do balcão nas listas da gestão (plano da senha para todos, PR 2), contra PostgreSQL real, num banco só deste teste
 * (as listas são da unidade inteira), só dados fictícios:
 *  - "Meus pedidos" (listarPedidosAbertos), o painel de contas do caixa (painelDeContas) e a comanda (verPedido) trazem a
 *    senha do dia do balcão e da retirada depois do 1º envio, a mesma do pedido_senha; a mesa e o balcão ainda sem envio, nula;
 *  - a senha vem na mesma consulta da lista: o número de consultas não cresce com mais pedidos com senha;
 *  - ler as listas não dá, não muda e não grava senha (o contador do dia fica igual).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  criarTerminal,
  enviarRodada,
  lancarItem,
  listarPedidosAbertos,
  painelDeContas,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  situacaoDoCaixa,
  verPedido,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste, contadorDeConsultas } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

it("Meus pedidos, o painel do caixa e a comanda mostram a senha do balcão, numa consulta só", { timeout: 90_000 }, () =>
  comBancoSoDoTeste(db, "senhalistas", async (b) => {
    const [gerente, atendente, supervisor, caixa] = [
      await atorDoCargo(b, "gerente_geral"),
      await atorDoCargo(b, "atendente"),
      await atorDoCargo(b, "supervisor"),
      await atorDoCargo(b, "caixa"),
    ];
    const categoriaId = (await salvarCategoria(b, gerente, { nome: "Senha nas listas" })).id;
    const tipoProducaoId = (await salvarTipoDeProducao(b, gerente, { nome: "Chapa das listas", area: "cozinha" })).id;
    const produtoId = (await salvarProduto(b, gerente, { nome: "Lanche das listas", categoriaId, precoCentavos: 1250, tipoProducaoId, tempoPreparoMin: 5 })).id;
    const terminalId = (await criarTerminal(b, gerente, { nome: "Caixa das listas" })).id;
    await abrirCaixa(b, caixa, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(b, caixa)).checklist, chave: `senha-listas-${randomUUID()}` });

    const enviado = async (quem: Ator, dados: Parameters<typeof abrirPedido>[2]) => {
      const { pedidoId } = await abrirPedido(b, quem, dados);
      const { rodadaId } = await lancarItem(b, quem, { pedidoId, produtoId, quantidade: 1 });
      await enviarRodada(b, quem, { pedidoId, rodadaId });
      return pedidoId;
    };
    const balcao = await enviado(atendente, { tipo: "balcao", nome: "Cliente Fictício" });
    const retirada = await enviado(atendente, { tipo: "retirada", nome: "Retira Fictício" });
    const mesa = await enviado(atendente, { tipo: "mesa", mesa: "m1" });
    const semEnvio = (await abrirPedido(b, atendente, { tipo: "balcao" })).pedidoId;
    await lancarItem(b, atendente, { pedidoId: semEnvio, produtoId, quantidade: 1 });

    const doBanco = async (id: number) => (await senhaDoPedido(b, id))?.texto ?? null;
    const senhaBalcao = await doBanco(balcao);
    const senhaRetirada = await doBanco(retirada);
    expect(senhaBalcao).toMatch(/^\d{3,}$/);
    expect(senhaRetirada).toMatch(/^\d{3,}$/);
    expect(senhaRetirada).not.toBe(senhaBalcao);
    expect([await doBanco(mesa), await doBanco(semEnvio)]).toEqual([null, null]);
    const contadorAntes = (await sql<{ c: string }>`SELECT coalesce(sum(ultima), 0)::text AS c FROM pedido_senha_dia`.execute(b)).rows[0]!.c;

    const esperado = new Map<number, string | null>([
      [balcao, senhaBalcao],
      [retirada, senhaRetirada],
      [mesa, null],
      [semEnvio, null],
    ]);

    // Meus pedidos: quem lança (os seus) e quem vê todos (o supervisor).
    for (const quem of [atendente, supervisor]) {
      const lista = await listarPedidosAbertos(b, quem);
      for (const [id, senha] of esperado) expect(lista.find((p) => p.id === id)?.senha, `pedido ${id}`).toBe(senha);
    }
    // O painel do caixa: só o que já foi para a cozinha (o sem envio nem aparece).
    const painel = await painelDeContas(b, caixa);
    for (const [id, senha] of esperado) {
      if (id === semEnvio) expect(painel.some((c) => c.pedidoId === id)).toBe(false);
      else expect(painel.find((c) => c.pedidoId === id)?.senha, `conta ${id}`).toBe(senha);
    }
    // A comanda do Novo pedido.
    for (const [id, senha] of esperado) expect((await verPedido(b, atendente, id)).senha, `comanda ${id}`).toBe(senha);

    // Mais pedidos com senha: o número de consultas das duas listas fica o mesmo (a senha vem na consulta da lista).
    const c = contadorDeConsultas(b);
    const antes = { lista: (await listarPedidosAbertos(c.banco, supervisor)).length, consultas: c.total() };
    c.zerar();
    await painelDeContas(c.banco, caixa);
    const consultasDoPainel = c.total();
    const novos: number[] = [];
    for (let i = 0; i < 6; i++) novos.push(await enviado(atendente, i % 2 ? { tipo: "retirada", nome: `Retira ${i}` } : { tipo: "balcao" }));
    c.zerar();
    const lista2 = await listarPedidosAbertos(c.banco, supervisor);
    expect(lista2.length).toBe(antes.lista + 6);
    expect(c.total()).toBe(antes.consultas);
    c.zerar();
    const painel2 = await painelDeContas(c.banco, caixa);
    expect(c.total()).toBe(consultasDoPainel);
    for (const id of novos) {
      const senha = await doBanco(id);
      expect(senha).not.toBeNull();
      expect(lista2.find((p) => p.id === id)?.senha).toBe(senha);
      expect(painel2.find((x) => x.pedidoId === id)?.senha).toBe(senha);
    }

    // Ler não dá senha nem mexe no contador: depois das leituras, só os 6 envios novos contaram.
    const contadorDepois = (await sql<{ c: string }>`SELECT coalesce(sum(ultima), 0)::text AS c FROM pedido_senha_dia`.execute(b)).rows[0]!.c;
    expect(Number(contadorDepois) - Number(contadorAntes)).toBe(6);
    expect([await doBanco(mesa), await doBanco(semEnvio)]).toEqual([null, null]);
  }),
);
