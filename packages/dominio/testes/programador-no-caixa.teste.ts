/**
 * O programador no caixa (decisão 0011; responsável, 19/12/2026: "Programador pode fazer tudo!!!", respondendo se o
 * programador marca Pago e opera o caixa e a cozinha). Contra PostgreSQL real:
 * - quem abre o caixa é o operador daquele caixa: o programador abre, recebe e marca Pago; o pagamento, a sessão e a
 *   auditoria ficam em nome dele; o toque duplo não paga duas vezes; o sócio investidor continua sem marcar Pago;
 * - RC-01: receber não gera baixa de estoque nem ticket novo (a baixa foi uma vez só, no envio);
 * - fechamento às cegas (decisão 0039): o fechamento dele não devolve o esperado; ele não confere o próprio fechamento nem
 *   faz a contagem surpresa do próprio caixa (como qualquer operador); outra pessoa da gerência confere;
 * - a cozinha: ele entra no tablet com o código (CARGOS_DA_ESTACAO); não conta na capacidade da estimativa (revisão do
 *   PR 366: ele entra para testar ou dar suporte).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS_DA_ESTACAO,
  ErroDeRegra,
  abrirCaixa,
  abrirPedido,
  calcularConta,
  conferirFechamento,
  criarTerminal,
  enviarRodada,
  fecharCaixa,
  iniciarContagemSurpresa,
  lancarItem,
  receberPagamento,
  relatorioDoFechamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let prog: Ator;
let dono: Ator;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-prog-caixa-${sufixo}-${++n}`;

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function pedidoEnviado(preco: number) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const p = await salvarProduto(db, gerente, { nome: `Prod prog ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId: r.rodadaId });
  return pedidoId;
}
const contar = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; movimentos: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
             (SELECT count(*)::int FROM estoque_movimento) AS movimentos`.execute(db)
  ).rows[0]!;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  prog = await atorDoCargo(db, "programador");
  dono = await atorDoCargo(db, "dono");
  cat = (await salvarCategoria(db, gerente, { nome: `Prog caixa ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa prog ${sufixo}`, area: "cozinha" })).id;
});
afterAll(async () => {
  // Um caixa do programador que tenha ficado aberto (teste que falhou no meio) é fechado para não atrapalhar os outros.
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-prog-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${prog.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${prog.usuarioId}`.execute(db);
  await db.destroy();
});

describe("o programador no caixa (19/12/2026)", () => {
  it("abre o caixa (é o operador), recebe e marca Pago; tudo em nome dele; sem pagar duas vezes; sem baixa nem ticket novo (RC-01); o sócio investidor continua sem marcar Pago", async () => {
    const terminalId = (await criarTerminal(db, gerente, { nome: `Prog ${sufixo}` })).id;
    const s = await abrirCaixa(db, prog, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, prog)).checklist, chave: ch() });
    const sessaoId = s.sessao!.id;
    expect((await sql<{ operador_id: number }>`SELECT operador_id FROM caixa_sessao WHERE id = ${sessaoId}`.execute(db)).rows[0]!.operador_id).toBe(prog.usuarioId);

    const pedidoId = await pedidoEnviado(1800);
    const antes = await contar(pedidoId);
    expect(antes.tickets).toBe(1);
    // O sócio investidor não marca Pago pelo cargo (nem os sócios: só o caixa e o programador).
    expect((await erroDe(receberPagamento(db, dono, { pedidoId, forma: "pix", valorCentavos: 1800, chave: ch() }))).codigo).toBe("sem_permissao");
    const chave = ch();
    const c = await receberPagamento(db, prog, { pedidoId, forma: "pix", valorCentavos: 1800, chave });
    expect(c).toMatchObject({ quitada: true, saldoCentavos: 0 });
    // Toque duplo (a mesma chave): a mesma resposta, um pagamento só.
    await receberPagamento(db, prog, { pedidoId, forma: "pix", valorCentavos: 1800, chave });
    const pagamentos = (await sql<{ por: number; sessao_id: number; valor_centavos: number }>`SELECT por, sessao_id, valor_centavos FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows;
    expect(pagamentos).toEqual([{ por: prog.usuarioId, sessao_id: sessaoId, valor_centavos: 1800 }]);
    expect((await calcularConta(db, pedidoId)).quitada).toBe(true);
    // Só a auditoria DESTE pedido: a mesma ação também registra outros alvos (ver a conta de um funcionário grava
    // alvo_tipo 'funcionario_conta' com o id da pessoa, que pode ter o mesmo número do pedido; falhou no CI do PR 410).
    const aud = (await sql<{ usuario_id: number }>`SELECT usuario_id FROM auditoria WHERE acao = 'pagamento.marcar_pago' AND resultado = 'permitido'
      AND alvo_tipo = 'pedido' AND alvo_id = ${String(pedidoId)}`.execute(db)).rows;
    expect(aud.length).toBeGreaterThan(0);
    expect(aud.every((a) => a.usuario_id === prog.usuarioId)).toBe(true);
    // RC-01: o Pago não baixa estoque nem cria ticket.
    expect(await contar(pedidoId)).toEqual(antes);
  });

  it("fecha às cegas; não confere o próprio fechamento nem conta o próprio caixa de surpresa; outra pessoa da gerência confere", async () => {
    const sessaoId = (await situacaoDoCaixa(db, prog)).sessao!.id;
    // A contagem surpresa do próprio caixa: nunca o operador.
    expect((await erroDe(iniciarContagemSurpresa(db, prog, { sessaoId }))).codigo).toBe("sem_permissao");
    // Faltam R$ 50,00 (o fundo era R$ 100,00): acima da tolerância, espera a conferência.
    const fim = await fecharCaixa(db, prog, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() });
    // Às cegas: a resposta não diz quanto deveria haver nem a diferença.
    expect(Object.keys(fim).sort()).toEqual(["pixCancelados", "sessaoId"]);
    expect((await relatorioDoFechamento(db, prog, { sessaoId })).podeConferir).toBe(false);
    const recusa = await erroDe(conferirFechamento(db, prog, { sessaoId, justificativa: "Conferi eu mesmo." }));
    expect(recusa.codigo).toBe("sem_permissao");
    const naAuditoria = (
      await sql<{ detalhes: { motivo: string } }>`SELECT detalhes FROM auditoria WHERE acao = 'caixa.conferir' AND resultado = 'recusado' AND usuario_id = ${prog.usuarioId} AND alvo_id = ${String(sessaoId)}`.execute(db)
    ).rows.map((x) => x.detalhes.motivo);
    expect(naAuditoria).toEqual(["proprio_fechamento"]);
    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).podeConferir).toBe(true);
    const conferido = await conferirFechamento(db, gerente, { sessaoId, justificativa: "Faltou o troco do teste." });
    expect(conferido.situacao).toBe("conferido_pelo_gerente");
  });

  it("a cozinha: o programador entra no tablet com o código (é da estação)", () => {
    expect(CARGOS_DA_ESTACAO).toContain("programador");
  });
});
