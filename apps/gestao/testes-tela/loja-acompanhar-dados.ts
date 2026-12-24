/**
 * Dados do teste de tela do acompanhamento do pedido online (E28 parte 1, decisão 0068), pelo caminho de verdade (o
 * domínio, como a cozinha e o atendente fariam; o worker não roda nos testes de tela). Modos:
 *   cozinha <pedidoId> <fila|preparo|pronto>   um tablet (estação nova, a cozinheira entra com o código) toca todos os
 *                                              itens do pedido; no Pronto, se a unidade tiver Elevador, o Elevador envia;
 *   peguei <pedidoId>                          abre a retirada (o que o worker faz) e o atendente toca Peguei;
 *   entregar <pedidoId>                        o atendente toca Entregue (na retirada, Pago e Entregue: o pedido fecha; na
 *                                              entrega, é o "Levei ao caixa" da E29: não fecha);
 *   sair <pedidoId>                            entrega (E29, decisão 0073): o caixa monta a saída para o motoboy, que
 *                                              aceita e toca Saí;
 *   motoboy-entregue <pedidoId>                o motoboy toca Entregue (Pago e Entregue: o pedido fecha).
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/loja-acompanhar-dados.ts cozinha 12 preparo
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import {
  abrirRetiradas,
  aceitarSaida,
  cadastrarEstacao,
  chaveDaEntrega,
  CODIGO_DE_TESTE,
  codigoDaEntrega,
  entrar,
  entregarRetirada,
  escolherTelaDaEstacao,
  enviarPeloElevador,
  montarSaida,
  passoNaEntrega,
  pegarRetirada,
  revogarEstacao,
  sairComASaida,
  SENHA_DE_TESTE,
  tocarItens,
  type Ator,
} from "@erp/dominio";
import { entrarNaEstacao } from "../../../packages/dominio/src/estacao";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const [modo, pedido, para] = process.argv.slice(2);
const pedidoId = Number(pedido);
const quem = async (login: string): Promise<Ator> => ({ ...(await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" });
const idDe = async (login: string) => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = ${login}`.execute(db)).rows[0]!.id;

async function tablet(gerente: Ator, tela: "tudo" | "elevador") {
  const e = await cadastrarEstacao(db, gerente, { nome: `Tablet acompanhar ${tela} ${randomUUID().slice(0, 5)}` });
  if (tela === "elevador") await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "elevador", tipos: [] });
  await entrarNaEstacao(db, e.token, { usuarioId: await idDe("cozinheira"), codigo: CODIGO_DE_TESTE });
  return e;
}

try {
  if (!Number.isInteger(pedidoId) || pedidoId <= 0) throw new Error("pedido inválido");
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
  if (modo === "cozinha") {
    if (para !== "fila" && para !== "preparo" && para !== "pronto") throw new Error("uso: cozinha <pedidoId> <fila|preparo|pronto>");
    const gerente = await quem("gerente.geral");
    const e = await tablet(gerente, "tudo");
    try {
      await tocarItens(db, e.token, { ticketItemIds: itens, para });
      // Com Elevador na unidade, a cozinha só conta como pronta quando o Elevador envia (retiradas.ts).
      const temElevador = (await sql`SELECT 1 FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
        WHERE e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)).rows.length > 0;
      if (para === "pronto" && temElevador) {
        const elevador = await tablet(gerente, "elevador");
        try {
          await enviarPeloElevador(db, elevador.token, { pedidoId });
        } finally {
          await revogarEstacao(db, gerente, elevador.id);
        }
      }
    } finally {
      await revogarEstacao(db, gerente, e.id);
    }
    console.log(JSON.stringify({ tocados: itens.length, para }));
  } else if (modo === "peguei" || modo === "entregar") {
    const atendente = await quem("atendente");
    await abrirRetiradas(db, { pedidoIds: [pedidoId] });
    const r = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0];
    if (!r) throw new Error("A retirada não abriu (a produção não terminou?).");
    await pegarRetirada(db, atendente, { retiradaId: r.id });
    if (modo === "entregar") await entregarRetirada(db, atendente, { retiradaId: r.id });
    console.log(JSON.stringify({ retirada: r.id, modo }));
  } else if (modo === "sair") {
    const motoboy = await quem("motoboy");
    const { saidaId } = await montarSaida(db, await quem("caixa"), { motoboyId: motoboy.usuarioId, pedidoIds: [pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId });
    await sairComASaida(db, motoboy, { saidaId });
    console.log(JSON.stringify({ saidaId }));
  } else if (modo === "motoboy-entregue") {
    const motoboy = await quem("motoboy");
    const e = (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0];
    if (!e) throw new Error("O pedido não saiu com o motoboy.");
    // O código certo (E29 parte 2), como a página do pedido calcula (o sal e a chave de mentira dos testes de tela).
    const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${e.id}`.execute(db)).rows[0]!.sal;
    const codigo = codigoDaEntrega(chaveDaEntrega()!, e.id, sal);
    console.log(JSON.stringify(await passoNaEntrega(db, motoboy, { entregaId: e.id, passo: "entregue", codigo, chave: randomUUID() })));
  } else throw new Error("uso: cozinha <pedidoId> <fila|preparo|pronto> | peguei <pedidoId> | entregar <pedidoId> | sair <pedidoId> | motoboy-entregue <pedidoId>");
} finally {
  await db.destroy();
}
