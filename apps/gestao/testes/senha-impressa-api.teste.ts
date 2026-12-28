/**
 * A rota do papel da senha (plano da senha para todos, PR 9; decisão 0077), contra PostgreSQL real, só dados fictícios:
 *  - vinda de outro site (`sec-fetch-site: cross-site`): 403 e nenhuma linha da auditoria (a rota grava a auditoria e o sal);
 *  - do próprio aplicativo: a senha e o QR, que leva a `<loja>/acompanhe/<segredo>` (o link de `linkDoAcompanhe`), sem o
 *    segredo em texto na resposta.
 */
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { abrirPedido, enviarRodada, lancarItem, linkDoAcompanhe, salvarCategoria, salvarProduto, salvarTipoDeProducao, semear, senhaDoPedido } from "@erp/dominio";
import { abrirSempre, atorDoCargo } from "../../../packages/dominio/testes/apoio";
import * as r from "../src/servidor/rotas";
import { entrarPelaApi, req } from "./ajudas-da-api";

const S = randomUUID().slice(0, 6);
let db: Banco;
let pedidoId = 0;
let cookie = "";

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
  await abrirSempre(db);
  const gerente = await atorDoCargo(db, "gerente_geral");
  const atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, gerente, { nome: `Categoria papel api ${S}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa papel api ${S}`, area: "cozinha" })).id;
  const produtoId = (await salvarProduto(db, gerente, { nome: `Café papel api ${S}`, categoriaId: cat, precoCentavos: 800, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Papel Api" })).pedidoId;
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  cookie = (await entrarPelaApi(db, "atendente")).cookie;
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT ${pedidoId}, 'cancelado', id FROM usuario WHERE login = 'gerente' ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await db.destroy();
});

const impressoes = async () =>
  Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'pedido.senha_impressa' AND alvo_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n);

describe("GET /api/pedidos/senha", () => {
  it("vinda de outro site: 403, sem a senha e nenhuma linha da auditoria", async () => {
    const pedido = req(`/api/pedidos/senha?id=${pedidoId}`, "GET", cookie);
    pedido.headers.set("sec-fetch-site", "cross-site");
    const resposta = await r.verSenhaParaImprimir(pedido);
    expect(resposta.status).toBe(403);
    expect(await resposta.text()).not.toContain((await senhaDoPedido(db, pedidoId))!.texto);
    expect(await impressoes()).toBe(0);
  });

  it("do próprio aplicativo: a senha e o QR do link da loja (<loja>/acompanhe/<segredo>), sem o segredo em texto", async () => {
    const resposta = await r.verSenhaParaImprimir(req(`/api/pedidos/senha?id=${pedidoId}`, "GET", cookie));
    expect(resposta.status).toBe(200);
    const texto = await resposta.text();
    const corpo = JSON.parse(texto) as { senha: string; tipo: string; qrSvg: string };
    expect(corpo.senha).toBe((await senhaDoPedido(db, pedidoId))!.texto);
    expect(corpo.tipo).toBe("balcao");
    const segredo = (await linkDoAcompanhe(db, pedidoId))!;
    expect(texto).not.toContain(segredo);
    // O endereço da gestão de teste é gestao.teste: a loja é loja.teste (a mesma regra do QR da mesa).
    const esperado = await QRCode.toString(`http://loja.teste/acompanhe/${segredo}`, { type: "svg", margin: 0, width: 240, errorCorrectionLevel: "M" });
    expect(corpo.qrSvg).toBe(esperado);
    expect(await impressoes()).toBe(1);
  });
});
