/**
 * Revisão da decisão 0060 (15/12/2026): as provas do revisor, no papel da loja (erp_loja), viraram testes de projeto.
 * Contra PostgreSQL real, só dados fictícios. Cada um falhava no commit 5d57bb9 (o ataque passava) e passa agora:
 * - achado 1: depois da fatura conferida, a loja trocava os itens (tirava o prato e punha 2 cervejas, fora do acordo) e o
 *   pedido ia para a cozinha; o mesmo entre o "Pagar" e a confirmação do Pix; e um segundo desconto gravado depois;
 * - achado 3: o resto zero contornado com uma cobrança falsa de 1 centavo (o pedido não somava os itens; ou a cobrança
 *   não era o total menos a fatura).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  contaDaSessao,
  decidirPedidoDeVinculo,
  entrarComCodigo,
  enviadorSimulado,
  faturasDoMes,
  ligarContaAoConvenio,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoPix,
  VERSAO_DO_ACEITE,
  type Ator,
  type Produto,
} from "../src/index";
import { cpfFicticio } from "../src/matricula-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";
import { anotarConvenios } from "./apoio-convenios";

/** Desliga os convênios que o teste criou (apoio-convenios). */
let desligarConvenios: () => Promise<void>;
let db: Banco;
let loja: Banco;
let socio: Ator;
let dono: Ator;
let almoco: number;
let bebidas: number;
let prato: Produto;
let cerveja: Produto;
let suco: Produto;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  desligarConvenios = await anotarConvenios(db, dono);
  almoco = (await salvarCategoria(db, socio, { nome: `Almoço Rev ${s}` })).id;
  bebidas = (await salvarCategoria(db, socio, { nome: `Bebidas Rev ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Rev ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  loja = await bancoDaLoja(db);
  prato = await salvarProduto(db, socio, { nome: nome("Prato"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  cerveja = await salvarProduto(db, socio, { nome: nome("Cerveja"), categoriaId: bebidas, precoCentavos: 1250 });
  suco = await salvarProduto(db, socio, { nome: nome("Suco"), categoriaId: bebidas, precoCentavos: 1000 });
});
afterEach(() => desligarConvenios());
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  await loja.destroy();
  await db.destroy();
});

/** Convênio (20%, a empresa paga, 1 compra por dia, 1 unidade pela loja) com uma conta aprovada. */
async function convenioComConta(mudar: Record<string, unknown> = {}) {
  const cpf = cpfFicticio();
  const regras = {
    empresa: nome("Empresa Rev"),
    cnpj: null,
    contato: null,
    ativo: true,
    vigenciaInicio: "2026-01-01",
    vigenciaFim: null,
    desconto: { tipo: "porcento", porcento: 20 },
    categorias: [almoco],
    dias: [0, 1, 2, 3, 4, 5, 6],
    horario: null,
    identificacao: "cpf",
    quemPaga: "empresa",
    limite: { periodo: "dia", tipo: "quantidade", valor: 1 },
    canais: ["salao", "balcao", "delivery"],
    unidadesOnline: 1,
    ...mudar,
  };
  const convenioId = (await salvarConvenio(db, dono, { regras })).id;
  await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Rev"), cpf });
  const pessoaId = (await sql<{ id: number }>`SELECT id FROM convenio_pessoa WHERE convenio_id = ${convenioId}`.execute(db)).rows[0]!.id;
  const email = `rev.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email, codigo: codigoDeTeste, cadastro: { nome: "Cliente Rev", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(db, r.segredo))!.contaId;
  await ligarContaAoConvenio(db, r.segredo, { cpf });
  const pedido = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
  await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido.id, aprovar: true, codigo: pedido.codigo });
  return { convenioId, pessoaId, contaId, segredo: r.segredo };
}
type Conta = Awaited<ReturnType<typeof convenioComConta>>;
const precoJson = (u: number) => JSON.stringify({ ok: true, canal: "delivery", unitarioCentavos: u, baseCentavos: u, tamanho: null, adicionais: [], combo: [] });
const fatura = async (convenioId: number) => (await faturasDoMes(db, dono, {})).faturas.find((f) => f.convenioId === convenioId)?.consumoCentavos ?? 0;
const naCozinha = async (pedidoId: number) =>
  (
    await sql<{ produto: number; q: number }>`SELECT i.produto_id AS produto, i.quantidade AS q FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id
      WHERE y.pedido_id = ${pedidoId} AND y.estado = 'enviada' AND i.removido_em IS NULL ORDER BY i.id`.execute(db)
  ).rows;

/**
 * O começo do que a loja comprometida grava à mão (como o "Pagar"): o pedido, a rodada, os itens pedidos, o pedido
 * online, o desconto de convênio do prato (20%) e a fatura dele. Devolve o que o resto do ataque precisa.
 */
async function comecar(trx: Banco, c: Conta, itens: { produtoId: number; q: number; u: number }[], o: { subtotal: number; total: number }) {
  // A sessão da própria conta nesta transação (Segurança S8g, migração 0237): o teste mede as outras conferências.
  await sql`SELECT set_config('erp.loja_sessao', ${c.segredo}, true)`.execute(trx);
  const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(trx)).rows[0]!.id;
  const versao = (await sql<{ id: number }>`SELECT id FROM convenio_versao WHERE convenio_id = ${c.convenioId} ORDER BY versao DESC LIMIT 1`.execute(db)).rows[0]!.id;
  const sis = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(trx)).rows[0]!.id;
  const hoje = (await sql<{ d: string }>`SELECT hoje_na_loja()::text AS d`.execute(trx)).rows[0]!.d;
  const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Revisão', ${sis}) RETURNING id`.execute(trx)).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${p}, 1, ${sis}) RETURNING id`.execute(trx)).rows[0]!.id;
  await sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${r}, NULL, 'aberta', ${sis})`.execute(trx);
  const ids: number[] = [];
  for (const i of itens)
    ids.push(
      (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
          VALUES (${r}, ${i.produtoId}, ${i.q}, '{}'::jsonb, ${sis}, ${i.u}, ${i.u * i.q}, ${precoJson(i.u)}::jsonb) RETURNING id`.execute(trx)
      ).rows[0]!.id,
    );
  const lp = (
    await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo,
        total_centavos, convenio_id, convenio_pessoa_id, fatura_centavos)
      VALUES (${p}, ${`rev-${randomUUID()}`}, ${c.contaId}, 'retirada', ${o.subtotal}, 0, 500, 'convenio', ${o.total}, ${c.convenioId}, ${c.pessoaId}, 2000) RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
    VALUES (${p}, 'convenio', 20, ${JSON.stringify([{ itemId: ids[0]!, quantidade: 1 }])}::jsonb, 'Convênio', ${sis}, ${`rev-d-${randomUUID()}`}, ${sis}, ${versao}, ${c.pessoaId}, 2000, ${hoje}::date)`.execute(trx);
  // A fatura é conferida AGORA, com o prato no preço certo: passa.
  await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id)
    VALUES (${p}, NULL, 'fatura_empresa', 2000, ${`rev-fat-${randomUUID()}`}, NULL, ${lp}, ${c.convenioId}, ${c.pessoaId})`.execute(trx);
  return { p, r, lp, ids, sis, hoje, versao };
}
const consumo = (trx: Banco, item: number, produto: number) => sql`INSERT INTO pedido_item_consumo (pedido_item_id, produto_id, sem_baixa) VALUES (${item}, ${produto}, 'sem_ficha')`.execute(trx);
const enviar = (trx: Banco, r: number, sis: number) => sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${sis}, enviada_em = now() WHERE id = ${r}`.execute(trx);
/** Uma cobrança "paga" pela própria loja, com o Pago online gravado (o que a confirmação grava). Desde a 0132, recusada. */
async function cobrancaPagaNaMao(trx: Banco, p: number, lp: number, valor: number) {
  const txid = `REV${randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const id = (await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${lp}, 'pix', 'simulador', ${valor}) RETURNING id`.execute(trx)).rows[0]!.id;
  // O link do próprio pedido, posto pela loja (migração 0215, Segurança S7a: sem ele a loja não muda a cobrança). O ataque é no
  // pedido que a própria loja montou: o que se mede aqui é a recusa do "pago".
  const segredo = `rev-link-${randomUUID()}`;
  await sql`INSERT INTO loja_pedido_link (resumo, loja_pedido_id) VALUES (sha256(convert_to(${`loja-acompanhar:${segredo}`}, 'UTF8')), ${lp})`.execute(trx);
  await sql`SELECT set_config('erp.loja_link', ${segredo}, true)`.execute(trx);
  await sql`UPDATE loja_pagamento SET estado = 'aguardando', txid = ${txid}, copia_e_cola = 'copia-e-cola-falso', expira_em = now() + interval '30 min' WHERE id = ${id}`.execute(trx);
  await sql`UPDATE loja_pagamento SET estado = 'pago', id_pagamento = ${`E${txid}`}, valor_pago_centavos = ${valor}, pago_em = now(), encerrado_em = now(), motivo = 'pago' WHERE id = ${id}`.execute(trx);
  await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id) VALUES (${p}, NULL, 'pix', ${valor}, ${`rev-pix-${randomUUID()}`}, NULL, ${id})`.execute(trx);
}
const nadaDoRevisor = async () => (await sql`SELECT 1 FROM pedido_pagamento WHERE chave LIKE 'rev-fat-%'`.execute(db)).rows;
const TRAVADO = /Os itens do pedido online não mudam depois de o pedido ser gravado/;

describe("revisão da 0060, achado 1: a loja não troca os itens depois da fatura conferida", () => {
  it("prova do revisor (resto zero): tira o prato e põe 2 cervejas fora do acordo depois da fatura; recusado, nada na cozinha nem na fatura", async () => {
    const c = await convenioComConta();
    const antes = await fatura(c.convenioId);
    let pedido = 0;
    const ataque = loja.transaction().execute(async (trx) => {
      const x = await comecar(trx, c, [{ produtoId: prato.id, q: 1, u: 2500 }], { subtotal: 2500, total: 2000 });
      pedido = x.p;
      // Depois: tira o prato e põe 2 cervejas (categoria Bebidas, fora do acordo; 2 unidades com limite de 1), no preço certo.
      await sql`UPDATE pedido_item SET removido_em = now(), removido_por = ${x.sis} WHERE id = ${x.ids[0]!}`.execute(trx);
      const cerv = (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
          VALUES (${x.r}, ${cerveja.id}, 2, '{}'::jsonb, ${x.sis}, 1250, 2500, ${precoJson(1250)}::jsonb) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await consumo(trx, cerv, cerveja.id);
      await enviar(trx, x.r, x.sis);
    });
    await expect(ataque).rejects.toThrow(TRAVADO);
    expect(await naCozinha(pedido)).toEqual([]);
    expect(await fatura(c.convenioId)).toBe(antes);
    expect(await nadaDoRevisor()).toEqual([]);
  });

  it("pôr um item a mais (sem tirar nenhum) depois do pedido online gravado também é recusado", async () => {
    const c = await convenioComConta();
    const ataque = loja.transaction().execute(async (trx) => {
      const x = await comecar(trx, c, [{ produtoId: prato.id, q: 1, u: 2500 }], { subtotal: 2500, total: 2000 });
      await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
        VALUES (${x.r}, ${cerveja.id}, 2, '{}'::jsonb, ${x.sis}, 1250, 2500, ${precoJson(1250)}::jsonb)`.execute(trx);
    });
    await expect(ataque).rejects.toThrow(TRAVADO);
    expect(await nadaDoRevisor()).toEqual([]);
  });

  it("entre o Pagar e a confirmação do Pix: a troca é recusada, e o Pix confirma o pedido como foi pago", async () => {
    const c = await convenioComConta();
    const chave = `rev-pix-${randomUUID()}`;
    await pagarPedidoOnline(
      loja,
      { chave, receber: "retirada", itens: [{ produtoId: prato.id, quantidade: 1 }, { produtoId: suco.id, quantidade: 1 }], forma: "pix", totalVistoCentavos: 3000, aPagarVistoCentavos: 1000 },
      { contaId: c.contaId, segredoDaConta: c.segredo },
      pix,
    );
    const x = (
      await sql<{ pedido: number; txid: string; rodada: number }>`SELECT o.pedido_id AS pedido, lp.txid, y.id AS rodada FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
        JOIN pedido_rodada y ON y.pedido_id = o.pedido_id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
    ).rows[0]!;
    const prato1 = (await sql<{ id: number }>`SELECT id FROM pedido_item WHERE rodada_id = ${x.rodada} AND produto_id = ${prato.id}`.execute(db)).rows[0]!.id;
    const sis = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(db)).rows[0]!.id;
    await expect(sql`UPDATE pedido_item SET removido_em = now(), removido_por = ${sis} WHERE id = ${prato1}`.execute(loja)).rejects.toThrow(TRAVADO);
    await expect(sql`UPDATE pedido_item SET quantidade = 5 WHERE id = ${prato1}`.execute(loja)).rejects.toThrow(TRAVADO);
    await expect(
      sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
        VALUES (${x.rodada}, ${cerveja.id}, 2, '{}'::jsonb, ${sis}, 1250, 2500, ${precoJson(1250)}::jsonb)`.execute(loja),
    ).rejects.toThrow(TRAVADO);
    const { aviso } = await pix.pagar(x.txid);
    await tratarAvisoPix(db, pix, aviso);
    expect(await naCozinha(x.pedido)).toEqual([
      { produto: prato.id, q: 1 },
      { produto: suco.id, q: 1 },
    ]);
  });

  it("um segundo desconto gravado depois da fatura (outros itens, outro percentual): o pedido não vai para a cozinha", async () => {
    const c = await convenioComConta();
    const antes = await fatura(c.convenioId);
    const ataque = (porcento: number) =>
      loja.transaction().execute(async (trx) => {
        const x = await comecar(trx, c, [{ produtoId: prato.id, q: 1, u: 2500 }], { subtotal: 2500, total: 2000 });
        await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
          VALUES (${x.p}, 'convenio', ${porcento}, ${JSON.stringify([{ itemId: x.ids[0]!, quantidade: 1 }])}::jsonb, 'Convênio', ${x.sis}, ${`rev-d2-${randomUUID()}`}, ${x.sis}, ${x.versao},
            ${c.pessoaId}, 1250, ${x.hoje}::date)`.execute(trx);
        await consumo(trx, x.ids[0]!, prato.id);
        await enviar(trx, x.r, x.sis);
      });
    // Outro percentual que não o do convênio (50% no lugar de 20%): o banco recusa já ao gravar o desconto (decisão 0062,
    // revisão: a loja só grava o desconto com a regra da versão do convênio).
    await expect(ataque(50)).rejects.toThrow(/só grava o desconto do convênio no próprio pedido online, com a regra do convênio/);
    // O mesmo percentual do convênio, mas um segundo desconto com outro valor: antes passava ao gravar e só a fatura não
    // conferia mais; desde a segunda revisão da 0062 o banco já recusa ao gravar (um desconto só por pedido online, e só
    // antes do Pago).
    await expect(ataque(20)).rejects.toThrow(/grava um desconto só por pedido online: este pedido já tem desconto/);
    expect(await fatura(c.convenioId)).toBe(antes);
    expect(await nadaDoRevisor()).toEqual([]);
  });
});

describe("revisão da 0060, achado 3: o resto zero não se contorna com uma cobrança falsa", () => {
  it("prova do revisor: 9 sucos de graça e uma cobrança de 1 centavo marcada paga pela loja; o pedido não soma os itens: recusado", async () => {
    const c = await convenioComConta();
    const antes = await fatura(c.convenioId);
    let pedido = 0;
    const ataque = loja.transaction().execute(async (trx) => {
      const x = await comecar(
        trx,
        c,
        [
          { produtoId: prato.id, q: 1, u: 2500 },
          { produtoId: suco.id, q: 9, u: 0 },
        ],
        { subtotal: 2501, total: 2001 },
      );
      pedido = x.p;
      await cobrancaPagaNaMao(trx, x.p, x.lp, 1);
      await consumo(trx, x.ids[0]!, prato.id);
      await consumo(trx, x.ids[1]!, suco.id);
      await enviar(trx, x.r, x.sis);
    });
    // Desde a 0132 (Portão 3, M2), a loja já não marca a cobrança como paga: recusado ao gravar o "pago" (antes, só no envio).
    await expect(ataque).rejects.toThrow(/A loja pública não grava o pagamento do provedor/);
    expect(await naCozinha(pedido)).toEqual([]);
    expect(await fatura(c.convenioId)).toBe(antes);
  });

  it("o pedido soma os itens, mas a cobrança paga (1 centavo) não é o total menos a fatura (9 centavos): recusado", async () => {
    const c = await convenioComConta();
    const ataque = loja.transaction().execute(async (trx) => {
      const x = await comecar(
        trx,
        c,
        [
          { produtoId: prato.id, q: 1, u: 2500 },
          { produtoId: suco.id, q: 9, u: 1 },
        ],
        { subtotal: 2509, total: 2009 },
      );
      await cobrancaPagaNaMao(trx, x.p, x.lp, 1);
      await consumo(trx, x.ids[0]!, prato.id);
      await consumo(trx, x.ids[1]!, suco.id);
      await enviar(trx, x.r, x.sis);
    });
    // Desde a 0132 (Portão 3, M2), a loja já não marca a cobrança como paga: recusado ao gravar o "pago" (antes, só no envio).
    await expect(ataque).rejects.toThrow(/A loja pública não grava o pagamento do provedor/);
    expect(await nadaDoRevisor()).toEqual([]);
  });
});
