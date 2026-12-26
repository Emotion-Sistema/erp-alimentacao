/**
 * O ajudante `pedidoPagoDeTeste` (apoio.ts) não suja o caixa de ninguém. Ele grava direto no banco, sem os gatilhos e sem as
 * chaves estrangeiras; antes, o pagamento ia para a sessão de caixa de id 1 mesmo quando ela ainda não existia, e o primeiro
 * caixa aberto depois nascia com esse id e "herdava" os Pix de R$ 10,00 (CI do PR 567: caixa-fechamento.teste.ts com 12 Pix a
 * mais no relatório do fechamento, conforme a ordem sorteada dos arquivos). Num banco só deste teste, que começa sem caixa.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { abrirCaixa, criarTerminal, relatorioDoFechamento, situacaoDoCaixa } from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste, pedidoPagoDeTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(async () => {
  await db.destroy();
});

it("os pedidos pagos de teste ficam numa sessão de caixa própria, que existe e está fechada; o caixa aberto depois começa sem nenhum pagamento", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "pedidopago", async (b) => {
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_sessao`.execute(b)).rows[0]!.n).toBe(0);
    const conta = async () => (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(b)).rows[0]!.id;
    const [paga, devolvida] = [await conta(), await conta()];
    await pedidoPagoDeTeste(b, paga);
    await pedidoPagoDeTeste(b, paga);
    await pedidoPagoDeTeste(b, devolvida, { devolvido: true });

    // O ajudante continua fazendo o que os testes do aniversário pedem.
    const temPedidoPago = async (c: number) => (await sql<{ ok: boolean }>`SELECT clube_conta_tem_pedido_pago(${c}) AS ok`.execute(b)).rows[0]!.ok;
    expect(await temPedidoPago(paga)).toBe(true);
    expect(await temPedidoPago(devolvida)).toBe(false);

    // Nenhum pagamento nem estorno aponta para uma sessão que não existe.
    const soltos = await sql<{ n: number }>`SELECT
        (SELECT count(*)::int FROM pedido_pagamento p WHERE p.sessao_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM caixa_sessao s WHERE s.id = p.sessao_id))
      + (SELECT count(*)::int FROM pedido_pagamento_estorno e WHERE e.sessao_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM caixa_sessao s WHERE s.id = e.sessao_id)) AS n`.execute(b);
    expect(soltos.rows[0]!.n).toBe(0);
    // Os três numa sessão só, fechada, de terminal desativado, e no passado (fora do "hoje").
    const sessoes = (
      await sql<{ id: number; fechada: boolean; hoje: boolean; terminal_ativo: boolean; pagamentos: number }>`
        SELECT s.id, s.fechada_em IS NOT NULL AS fechada, s.aberta_em > now() - interval '1 day' AS hoje,
          coalesce((SELECT e.ativo FROM caixa_terminal_estado e WHERE e.terminal_id = s.terminal_id ORDER BY e.id DESC LIMIT 1), true) AS terminal_ativo,
          (SELECT count(*)::int FROM pedido_pagamento p WHERE p.sessao_id = s.id) AS pagamentos
        FROM caixa_sessao s ORDER BY s.id`.execute(b)
    ).rows;
    expect(sessoes).toEqual([{ id: expect.any(Number), fechada: true, hoje: false, terminal_ativo: false, pagamentos: 3 }]);

    // O primeiro caixa de verdade aberto depois: nada do ajudante no relatório dele, e o terminal do ajudante não é oferecido.
    const [gerente, caixa] = [await atorDoCargo(b, "gerente"), await atorDoCargo(b, "caixa")];
    const situacao = await situacaoDoCaixa(b, caixa);
    expect(situacao.terminais.map((t) => t.nome)).not.toContain("Pedidos pagos (teste)");
    const terminalId = (await criarTerminal(b, gerente, { nome: "Caixa do teste" })).id;
    const aberta = await abrirCaixa(b, caixa, { terminalId, fundo: { "5000": 2 }, checklist: situacao.checklist, chave: "teste-pedido-pago-abrir" });
    const sessaoId = aberta.sessao!.id;
    expect(sessaoId).not.toBe(sessoes[0]!.id);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE sessao_id = ${sessaoId}`.execute(b)).rows[0]!.n).toBe(0);
    // Mais pedidos pagos de teste com o caixa aberto: continuam fora dele.
    await pedidoPagoDeTeste(b, paga);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE sessao_id = ${sessaoId}`.execute(b)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE sessao_id = ${sessoes[0]!.id}`.execute(b)).rows[0]!.n).toBe(4);
    // E a sessão do ajudante não aparece na lista de fechamentos (sem fechamento nem apuração).
    await expect(relatorioDoFechamento(b, gerente, { sessaoId: sessoes[0]!.id })).rejects.toThrow("Fechamento não encontrado.");
  }));
