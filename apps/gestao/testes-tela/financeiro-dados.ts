/**
 * Dados fictícios dos testes de tela do financeiro (E21 parte 1, decisão 0044), feitos pelo caminho de verdade (o domínio,
 * como o caixa faria): um caixa que recebe em dinheiro, crédito Visa e na conta de dois funcionários, com uma quitação, e
 * fecha certo (conferido pelo sistema); outro que fecha com falta (espera o gerente); um dos funcionários desligado com
 * saldo. Depois, a volta do worker lança no financeiro (sem digitação). E um pagamento do totem pelo provedor (sem caixa; E30 PR
 * 10), gravado direto no banco de teste com os gatilhos desligados (o caminho do totem está nos testes do domínio), que a
 * volta do worker lança como o "dia do totem" de hoje. Escreve o resultado em JSON na saída.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/financeiro-dados.ts
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  criarTerminal,
  DINHEIRO,
  cpfFicticio, criarUsuario,
  desligarUsuario,
  entrar,
  enviarRodada,
  fecharCaixa,
  lancarFechamentosConferidos,
  lancarPagamentosSemCaixa,
  lancarItem,
  quitarContaDoFuncionario,
  receberPagamento,
  recontarEnvelope,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  SENHA_DE_TESTE,
} from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const s = randomUUID().slice(0, 5);
let n = 0;
const ch = () => `tela-fin-${s}-${++n}`;
const ator = async (login: string) => (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;

try {
  // Quem chama abre a loja antes (abrirLojaParaOTeste) e devolve o horário depois (voltarHorarioDaLoja).
  const gerente = await ator("gerente");
  const atendente = await ator("atendente");
  const cat = (await salvarCategoria(db, gerente, { nome: `Fin tela ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fin ${s}`, area: "cozinha" })).id;
  const pedido = async (preco: number, retirada = false) => {
    const { pedidoId } = await abrirPedido(db, atendente, retirada ? { tipo: "retirada", nome: "Cliente" } : { tipo: "balcao" });
    const p = await salvarProduto(db, gerente, { nome: `Fin tela ${s} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    return pedidoId;
  };
  const caixaNovo = async (nome: string) => {
    const login = `fin.tela.cx.${s}.${++n}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const caixa = await ator(login);
    const terminal = `Caixa fin ${s} ${n}`;
    const t = (await criarTerminal(db, gerente, { nome: terminal })).id;
    const sessaoId = (await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() })).sessao!.id;
    return { caixa, sessaoId, terminal };
  };
  /** Decisão 0069: a conferência do fechamento espera a recontagem dos envelopes (o gerente reconta sem diferença). */
  const recontar = async (sessaoId: number) => {
    const envs = (await sql<{ id: number; valor: number }>`SELECT id, valor_centavos AS valor FROM caixa_envelope WHERE sessao_id = ${sessaoId}`.execute(db)).rows;
    for (const e of envs) {
      const contado: Record<string, number> = {};
      let resto = e.valor;
      for (const v of [...DINHEIRO].sort((a, b) => b - a)) {
        const q = Math.floor(resto / v);
        if (q > 0) {
          contado[String(v)] = q;
          resto -= q * v;
        }
      }
      await recontarEnvelope(db, gerente, { envelopeId: e.id, encontrado: true, contado });
    }
  };
  const fernanda = { nome: `Fernanda fin ${s}`, login: `fin.tela.fer.${s}` };
  const gustavo = { nome: `Gustavo fin ${s}`, login: `fin.tela.gus.${s}` };
  const fernandaId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), ...fernanda, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  const gustavoId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), ...gustavo, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;

  // Caixa 1: recebe e fecha certo (conferido pelo sistema).
  const um = await caixaNovo(`Operadora fin ${s}`);
  await receberPagamento(db, um.caixa, { pedidoId: await pedido(3250), forma: "dinheiro", valorCentavos: 3250, recebidoCentavos: 5000, chave: ch() });
  await receberPagamento(db, um.caixa, { pedidoId: await pedido(4500, true), forma: "credito", valorCentavos: 4500, bandeira: "Visa", comprovante: "7788", chave: ch() });
  await receberPagamento(db, um.caixa, { pedidoId: await pedido(1800), forma: "conta_funcionario", valorCentavos: 1800, funcionario: { login: fernanda.login, senha: SENHA_DE_TESTE }, chave: ch() });
  await receberPagamento(db, um.caixa, { pedidoId: await pedido(1200), forma: "conta_funcionario", valorCentavos: 1200, funcionario: { login: gustavo.login, senha: SENHA_DE_TESTE }, chave: ch() });
  await quitarContaDoFuncionario(db, um.caixa, { funcionarioId: fernandaId, forma: "pix", valorCentavos: 500, chave: ch() });
  // Esperado: 100,00 + 32,50 = 132,50 (contado igual).
  await fecharCaixa(db, um.caixa, { contado: { "10000": 1, "2000": 1, "1000": 1, "200": 1, "50": 1 }, deixado: {}, envelope: `FT${Date.now().toString(36)}${n}`.slice(-20), chave: ch() });
  await recontar(um.sessaoId);

  // Caixa 2: falta R$ 20,00, espera o gerente (não entra no financeiro).
  const dois = await caixaNovo(`Operador fin ${s}`);
  await receberPagamento(db, dois.caixa, { pedidoId: await pedido(2000), forma: "debito", valorCentavos: 2000, bandeira: "Elo", comprovante: "9900", chave: ch() });
  await fecharCaixa(db, dois.caixa, { contado: { "5000": 1, "1000": 3 }, deixado: {}, envelope: `FU${Date.now().toString(36)}${n}`.slice(-20), chave: ch() });
  await recontar(dois.sessaoId);

  await desligarUsuario(db, gerente, gustavoId);
  // A volta do worker (nos testes de tela não há worker rodando).
  await lancarFechamentosConferidos(db);

  // Sem caixa (E30 PR 10): um cartão presencial do totem, pago pelo provedor há um minuto (só no banco de teste, com os gatilhos
  // desligados). A volta do worker com o relógio na madrugada de amanhã lança o dia de hoje do totem.
  const unidade = gerente.unidadeId!;
  const totemCentavos = 4290;
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidade}, 'retirada', 'loja', ${gerente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    const o = (
      await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
        VALUES (${p}, ${`tela-fin-totem-${s}`}, 'retirada', ${totemCentavos}, 0, 0, ${totemCentavos}, 'totem', 1) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lp = (
      await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
        VALUES (${o}, 'cartao_presencial', 'simulador', ${totemCentavos}, 'pago', ${`TELAFIN${o}${s}`.replace(/[^A-Za-z0-9]/g, "")}, ${`TELAFINP${o}${s}`.replace(/[^A-Za-z0-9]/g, "")}, ${totemCentavos},
          now() - interval '1 minute', now() - interval '1 minute', 'pago') RETURNING id`.execute(trx)
    ).rows[0]!.id;
    await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em)
      VALUES (${p}, NULL, 'credito', ${totemCentavos}, ${`loja-pagamento-tela-${lp}`}, NULL, ${lp}, now() - interval '1 minute')`.execute(trx);
  });
  const amanha = (await sql<{ t: Date }>`SELECT (((now() AT TIME ZONE u.fuso_horario)::date + 1)::timestamp + interval '10 minutes') AT TIME ZONE u.fuso_horario AS t FROM unidade u WHERE u.id = ${unidade}`.execute(db)).rows[0]!.t;
  await lancarPagamentosSemCaixa(db, { agora: amanha });

  console.log(
    JSON.stringify({
      sessaoId: um.sessaoId,
      terminal: um.terminal,
      paraConferir: dois.sessaoId,
      terminalParaConferir: dois.terminal,
      // Faturamento 107,50 (32,50 + 45,00 + 18,00 + 12,00); recebido 82,50 (sem os 30,00 da conta, com os 5,00 pagos).
      faturamentoCentavos: 10750,
      recebidoCentavos: 8250,
      fernanda: { id: fernandaId, nome: fernanda.nome, saldoCentavos: 1300 },
      gustavo: { id: gustavoId, nome: gustavo.nome, saldoCentavos: 1200 },
      totemCentavos,
    }),
  );
} finally {
  await db.destroy();
}
