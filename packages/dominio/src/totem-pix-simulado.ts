/**
 * "Simular pagamento (teste)" do Pix do totem, na gestão (revisão do PR 639, M1; decisão 0066, H310 a H314). Na homologação o
 * Pix do totem é do provedor de SIMULAÇÃO, e não havia como pagá-lo: o "Simular pagamento" da loja acha o pedido pelo link de
 * acompanhamento (que o totem não tem) e o da gestão (`simularPagamentoPix`) só trata a cobrança do caixa.
 *
 * Como o da loja (`simularPagamentoOnline`): o banco simulado recebe o pagamento e a gestão PEDE a conferência ao worker, que
 * consulta o banco simulado pelo caminho de verdade (o mesmo de um aviso perdido) e libera o pedido. A gestão não assina, não
 * trata aviso e não confirma nada; a tela do totem também não (ela só vê a situação mudar).
 *
 * Travas:
 *   - só quem gerencia os totens (`totens.gerenciar`, H35), entrando com o seu usuário, e só os Pix dos totens da SUA unidade;
 *   - só com o provedor de simulação ligado E num ambiente que declara o simulador (homologação, treino, desenvolvimento e os
 *     testes; `ambientePermiteSimulador`): NUNCA com `ERP_AMBIENTE=producao`, mesmo que alguém ligasse o simulador lá;
 *   - no banco: só existe pagamento simulado de cobrança criada pelo simulador (`pix_simulador_cobranca`); a cobrança de um banco
 *     de verdade não está lá, e o banco simulado recusa;
 *   - só a cobrança Pix do totem ainda esperando o pagamento e dentro do prazo (nunca a do cartão, nem a do caixa ou da loja
 *     online, nem o Pix já vencido);
 *   - cada toque fica na auditoria, antes do pagamento simulado, com quem, quando, a cobrança e o pedido (RC-17).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { esperarAConferencia, FOLGA_DA_CONFERENCIA_MS, pedirConferencia, type ConferenciaPedida } from "./loja-pagamento";
import { ambientePermiteSimulador, ESPERA_DO_PROVEDOR_MS, type Ambiente, type ProvedorPix } from "./pix-provedor";
import { ProvedorPixSimulado } from "./pix-simulador";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";
import type { PixDosTotensParaSimular, SimulacaoDoPixDoTotem } from "./totem-pix-simulado-comum";

export type * from "./totem-pix-simulado-comum";

const ACAO = "totens.gerenciar";
/** No máximo estes Pix na lista (os mais novos primeiro): um totem tem no máximo 2 esperando (H40). */
const MAXIMO_NA_LISTA = 20;
const SO_NA_HOMOLOGACAO = "A simulação de pagamento só existe nos ambientes de teste (homologação e treino), com o Pix de simulação.";
const NAO_ACHADA = "Pix do totem não encontrado (ou já não espera pagamento).";

export type AmbienteDaSimulacaoDoTotem = Ambiente;

/**
 * A simulação vale aqui? Só com o provedor de simulação E num ambiente que declara o simulador (`ambientePermiteSimulador`, a
 * mesma regra do provedor: homologação, treino, desenvolvimento e os testes automáticos; nunca a produção, nem ambiente sem nome).
 */
export function simulacaoDoPixDoTotemLigada(pix: ProvedorPix | null, env: AmbienteDaSimulacaoDoTotem = process.env as AmbienteDaSimulacaoDoTotem): pix is ProvedorPixSimulado {
  return ambientePermiteSimulador(env) && pix instanceof ProvedorPixSimulado && pix.simulacao === true;
}

async function gestorDoTotem(db: Banco, ator: Ator | null): Promise<Ator & { unidadeId: number }> {
  const a = await exigir(db, ator, ACAO, { tipo: "totem" });
  if (!a.sessaoId || a.estacaoId !== null) throw new ErroDeRegra("sem_permissao", "Cuide dos totens entrando com o seu usuário, no seu aparelho (não no tablet da cozinha).");
  if (a.unidadeId === null) throw new ErroDeRegra("dados_invalidos", "Seu usuário não tem unidade.");
  return a as Ator & { unidadeId: number };
}

type Linha = { id: number; pedido_id: number; totem: string; valor: number; criado_em: Date; expira_em: Date | null; txid: string };
/** Os Pix dos totens da unidade, deste provedor, esperando o pagamento (`id`: só esta cobrança). */
async function pixEsperando(db: Banco, unidadeId: number, provedor: string, id: number | null): Promise<Linha[]> {
  return (
    await sql<Linha>`
      SELECT lp.id, o.pedido_id, t.nome AS totem, lp.valor_centavos AS valor, lp.criado_em, lp.expira_em, lp.txid
      FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id JOIN totem t ON t.id = o.totem_id
      WHERE o.ponto_de_venda = 'totem' AND p.unidade_id = ${unidadeId} AND lp.forma = 'pix' AND lp.estado = 'aguardando'
        AND lp.provedor = ${provedor} AND lp.txid IS NOT NULL AND lp.expira_em > now() ${id === null ? sql`` : sql`AND lp.id = ${id}`}
      ORDER BY lp.id DESC LIMIT ${MAXIMO_NA_LISTA}`.execute(db)
  ).rows;
}

/** A lista para a gestão: os Pix dos totens esperando o pagamento (só com a simulação ligada). */
export async function pixDosTotensParaSimular(
  db: Banco,
  ator: Ator | null,
  pix: ProvedorPix | null,
  env: AmbienteDaSimulacaoDoTotem = process.env as AmbienteDaSimulacaoDoTotem,
): Promise<PixDosTotensParaSimular> {
  const a = await gestorDoTotem(db, ator);
  if (!simulacaoDoPixDoTotemLigada(pix, env)) return { simulacao: false, cobrancas: [] };
  const linhas = await pixEsperando(db, a.unidadeId, pix.nome, null);
  return {
    simulacao: true,
    cobrancas: linhas.map((l) => ({ cobrancaId: l.id, totemNome: l.totem, valorCentavos: l.valor, criadaEm: new Date(l.criado_em).toISOString(), venceEm: l.expira_em ? new Date(l.expira_em).toISOString() : null })),
  };
}

const esquema = z.object({ cobrancaId: z.number({ error: NAO_ACHADA }).int(NAO_ACHADA).min(1, NAO_ACHADA).max(2_147_483_647, NAO_ACHADA) }, { error: NAO_ACHADA }).strict();

/**
 * Paga o Pix do totem no banco SIMULADO e pede a conferência ao worker. Quem confirma é a consulta do worker (o caminho de
 * verdade); a resposta diz a situação depois da espera (paga, ou ainda "aguardando" se o worker não respondeu a tempo).
 * `opcoes.conferencia`: só nos testes, faz o papel do worker.
 */
export async function simularPagamentoPixDoTotem(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
  pix: ProvedorPix | null,
  env: AmbienteDaSimulacaoDoTotem = process.env as AmbienteDaSimulacaoDoTotem,
  opcoes: { conferencia?: ConferenciaPedida; esperaMs?: number } = {},
): Promise<SimulacaoDoPixDoTotem> {
  const a = await gestorDoTotem(db, ator);
  if (!simulacaoDoPixDoTotemLigada(pix, env)) throw new ErroDeRegra("nao_encontrado", SO_NA_HOMOLOGACAO);
  const { cobrancaId } = validar(esquema, dados);
  const c = (await pixEsperando(db, a.unidadeId, pix.nome, cobrancaId))[0];
  if (!c) throw new ErroDeRegra("nao_encontrado", NAO_ACHADA);
  // A auditoria ANTES do pagamento simulado (revisão do PR 662, L2): cada toque fica registrado, mesmo se o banco de teste recusar
  // ou a página cair no meio. Sem conseguir gravar, nada é pago.
  const registro = { usuarioId: a.usuarioId, acao: ACAO, alvoTipo: "pedido", alvoId: c.pedido_id, ip: a.ip } as const;
  const detalhes = { operacao: "simular_pix_do_totem", cobrancaId: c.id, valorCentavos: c.valor };
  await auditar(db, { ...registro, resultado: "permitido", detalhes });
  try {
    await pix.pagarNoBanco(c.txid);
  } catch (e) {
    const mensagem = e instanceof Error ? e.message : "O banco simulado recusou.";
    // O banco simulado recusou (revisão do PR 662, N3): um segundo registro, com o resultado "falhou" e o motivo; o primeiro
    // (o toque) fica como estava (nada se apaga, RC-17).
    await auditar(db, { ...registro, resultado: "falhou", detalhes: { ...detalhes, motivo: "recusado_pelo_simulador", mensagem: mensagem.slice(0, 200) } });
    throw new ErroDeRegra("conflito", mensagem);
  }
  // Quem confirma é o worker (a consulta ao banco simulado): a gestão pede e espera a resposta.
  await pedirConferencia(db, c.id);
  if (opcoes.conferencia) await opcoes.conferencia(c.id, ESPERA_DO_PROVEDOR_MS);
  else await esperarAConferencia(db, c.id, opcoes.esperaMs ?? ESPERA_DO_PROVEDOR_MS + FOLGA_DA_CONFERENCIA_MS);
  const estado = (await sql<{ estado: string }>`SELECT estado FROM loja_pagamento WHERE id = ${c.id}`.execute(db)).rows[0]!.estado;
  return { cobrancaId: c.id, estado };
}
