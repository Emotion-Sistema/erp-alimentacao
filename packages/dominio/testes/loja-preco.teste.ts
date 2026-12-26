/**
 * O preço do cardápio conferido no banco na fatura da empresa e no resto zero (decisão 0060; terceira revisão da 0059;
 * migração 0078). Contra PostgreSQL real, a loja no papel restrito dela (erp_loja), só dados fictícios, provedor de
 * SIMULAÇÃO. Cobre:
 * - a função do banco e o código dizem o mesmo preço, escolha por escolha (tamanho, adicionais, combo, e as escolhas que o
 *   código recusa);
 * - a prova do revisor (prato de R$ 25,00 gravado a R$ 50.000,00, limite de 1 compra por dia) recusada;
 * - o preço certo com tamanho, adicionais e combo passa (o "Pagar" de verdade, resto zero); um centavo acima, não;
 * - o preço mudado no cardápio depois do carrinho: o "Pagar" pede para conferir, o pedido grava o preço novo (a versão no
 *   item), a fatura sai dele, o preço antigo é recusado, e mudar de novo depois não mexe no pedido feito;
 * - o resto zero (sem provedor) com o preço inflado, com um item fora do convênio de graça, ou com o total menor que os
 *   itens: recusado, nada vai para a cozinha.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  calcularPrecoDoItem,
  conferirEstoque,
  contaDaSessao,
  decidirPedidoDeVinculo,
  entrarComCodigo,
  enviadorSimulado,
  ErroDeRegra,
  faturasDoMes,
  ligarContaAoConvenio,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  precoForaDoCardapio,
  PRECO_NAO_CONFERIU,
  ProvedorPixSimulado,
  revisarPedidoOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarConvenio,
  salvarGrupoDeAdicionais,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoPix,
  VERSAO_DO_ACEITE,
  type Ator,
  type EscolhaDoItem,
  type Produto,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";
import { anotarConvenios } from "./apoio-convenios";

/** Desliga os convênios que o teste criou (apoio-convenios). */
let desligarConvenios: () => Promise<void>;
let db: Banco;
/** A loja pública no papel restrito dela (erp_loja): o "Pagar" e as provas do revisor rodam com o que ela pode fazer. */
let loja: Banco;
let socio: Ator;
let dono: Ator;
let almoco: number;
let bebidas: number;
let chapa: number;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;
function cpfSorteado(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (new Set(d).size === 1) d[0] = (d[0]! + 1) % 10;
  for (const tamanho of [9, 10]) {
    const soma = d.slice(0, tamanho).reduce((t, x, i) => t + x * (tamanho + 1 - i), 0);
    const resto = (soma * 10) % 11;
    d.push(resto === 10 ? 0 : resto);
  }
  return d.join("");
}

/** O cardápio dos testes: prato e suco simples, lanche com tamanho e adicionais, refri com tamanho, e um combo. */
let prato: Produto;
let suco: Produto;
let lanche: Produto;
let refri: Produto;
let combo: Produto;
let extras: Awaited<ReturnType<typeof salvarGrupoDeAdicionais>>;
let ponto: Awaited<ReturnType<typeof salvarGrupoDeAdicionais>>;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  desligarConvenios = await anotarConvenios(db, dono);
  almoco = (await salvarCategoria(db, socio, { nome: `Almoço Preço ${s}` })).id;
  bebidas = (await salvarCategoria(db, socio, { nome: `Bebidas Preço ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Preço ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  loja = await bancoDaLoja(db);
  prato = await salvarProduto(db, socio, { nome: nome("Prato"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  suco = await salvarProduto(db, socio, { nome: nome("Suco"), categoriaId: bebidas, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 });
  extras = await salvarGrupoDeAdicionais(db, socio, {
    nome: nome("Extras"),
    maximo: 3,
    itens: [
      { nome: "Bacon", precoCentavos: 300, precoDeliveryCentavos: 400, maximoPorItem: 2 },
      { nome: "Queijo", precoCentavos: 200, maximoPorItem: 1 },
    ],
  });
  ponto = await salvarGrupoDeAdicionais(db, socio, { nome: nome("Ponto"), minimo: 1, maximo: 1, itens: [{ nome: "Mal passado", precoCentavos: 0 }, { nome: "Bem passado", precoCentavos: 0 }] });
  // Lanche: 1500 na loja, 1800 no delivery; G soma 500 (700 no delivery); Bacon 400 no delivery; um ponto obrigatório.
  lanche = await salvarProduto(db, socio, {
    nome: nome("Lanche"),
    categoriaId: almoco,
    precoCentavos: 1500,
    precoDeliveryCentavos: 1800,
    tipoProducaoId: chapa,
    tempoPreparoMin: 8,
    tamanhos: [
      { nome: "P", acrescimoCentavos: 0 },
      { nome: "G", acrescimoCentavos: 500, acrescimoDeliveryCentavos: 700 },
    ],
    gruposAdicionais: [extras.id, ponto.id],
  });
  refri = await salvarProduto(db, socio, { nome: nome("Refri"), categoriaId: bebidas, precoCentavos: 600, tamanhos: [{ nome: "Lata", acrescimoCentavos: 0 }, { nome: "600 ml", acrescimoCentavos: 300, acrescimoDeliveryCentavos: 400 }] });
  // Combo: 3500 no delivery; lanche G (+300 no delivery) ou P; refri lata ou suco (+400 no delivery).
  combo = await salvarProduto(db, socio, {
    nome: nome("Combo"),
    categoriaId: almoco,
    precoCentavos: 3200,
    precoDeliveryCentavos: 3500,
    combo: {
      partes: [
        {
          nome: "Lanche",
          opcoes: [
            { produtoId: lanche.id, tamanhoId: lanche.tamanhos[1]!.id, acrescimoCentavos: 200, acrescimoDeliveryCentavos: 300 },
            { produtoId: lanche.id, tamanhoId: lanche.tamanhos[0]!.id, acrescimoCentavos: 0 },
          ],
        },
        {
          nome: "Bebida",
          opcoes: [
            { produtoId: refri.id, tamanhoId: refri.tamanhos[0]!.id, acrescimoCentavos: 0 },
            { produtoId: suco.id, acrescimoCentavos: 300, acrescimoDeliveryCentavos: 400 },
          ],
        },
      ],
    },
  });
});
afterEach(async () => {
  await desligarConvenios();
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // Os outros arquivos contam com o pagamento online desligado.
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  await loja.destroy();
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
/** O erro cru do banco (para conferir a mensagem e o código). */
async function falhaDe(p: Promise<unknown>): Promise<Error & { code?: string }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { code?: string };
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Um convênio (20%, a empresa paga, delivery) com uma conta da loja ligada a ele e APROVADA. */
async function convenioComConta(mudar: Record<string, unknown> = {}) {
  const cpf = cpfSorteado();
  const regras = {
    empresa: nome("Empresa Preço"),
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
    limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 },
    canais: ["salao", "balcao", "delivery"],
    unidadesOnline: 5,
    ...mudar,
  };
  const convenioId = (await salvarConvenio(db, dono, { regras })).id;
  await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Preço"), cpf });
  const pessoaId = (await sql<{ id: number }>`SELECT id FROM convenio_pessoa WHERE convenio_id = ${convenioId}`.execute(db)).rows[0]!.id;
  const email = `preco.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email, codigo: codigoDeTeste, cadastro: { nome: "Cliente Preço", telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(db, r.segredo))!.contaId;
  await ligarContaAoConvenio(db, r.segredo, { cpf });
  const pedido = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
  await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido.id, aprovar: true, codigo: pedido.codigo });
  return { convenioId, pessoaId, contaId, segredo: r.segredo };
}
type Conta = Awaited<ReturnType<typeof convenioComConta>>;

class Desfeito extends Error {}
type ItemForjado = { produtoId: number; escolha?: EscolhaDoItem; quantidade: number; unitario: number; noConvenio: number; preco?: Record<string, unknown> };
/**
 * A versão do preço como o "Pagar" grava (o resultado de precoDoItem), com o preço da unidade que o forjador quiser. Escolha
 * que o código recusa: uma versão simples (o banco recusa pelo preço de qualquer jeito).
 */
async function versaoDoPreco(produtoId: number, escolha: EscolhaDoItem, unitario: number): Promise<Record<string, unknown>> {
  try {
    return { ...(await calcularPrecoDoItem(db, produtoId, "delivery", escolha)), unitarioCentavos: unitario };
  } catch {
    return { ok: true, canal: "delivery", unitarioCentavos: unitario, baseCentavos: unitario, tamanho: null, adicionais: [], combo: [] };
  }
}
/**
 * O papel da loja (comprometido) grava TUDO à mão, como o "Pagar" grava: o pedido, a rodada, os itens com o preço que
 * quiser (e a versão do preço dizendo o mesmo), o pedido online, o desconto de convênio da pessoa (20% dos itens dela) e
 * a fatura. `enviar`: e manda a rodada para a cozinha (resto zero). `desfazer`: tudo foi aceito e a transação é desfeita
 * de propósito (a prova de que só o preço faz a diferença).
 */
async function forjar(c: Conta, itens: ItemForjado[], o: { subtotal?: number; enviar?: boolean; desfazer?: boolean; semFatura?: boolean } = {}) {
  const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
  const versao = (await sql<{ id: number }>`SELECT id FROM convenio_versao WHERE convenio_id = ${c.convenioId} ORDER BY versao DESC LIMIT 1`.execute(db)).rows[0]!.id;
  return loja.transaction().execute(async (trx) => {
    const sistema = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(trx)).rows[0]!.id;
    const hoje = (await sql<{ d: string }>`SELECT hoje_na_loja()::text AS d`.execute(trx)).rows[0]!.d;
    const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Forjado', ${sistema}) RETURNING id`.execute(trx)).rows[0]!.id;
    const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${p}, 1, ${sistema}) RETURNING id`.execute(trx)).rows[0]!.id;
    await sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${r}, NULL, 'aberta', ${sistema})`.execute(trx);
    const doConvenio: { itemId: number; quantidade: number }[] = [];
    let elegivel = 0;
    let soma = 0;
    for (const i of itens) {
      const preco = i.preco ?? (await versaoDoPreco(i.produtoId, i.escolha ?? {}, i.unitario));
      const id = (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
          VALUES (${r}, ${i.produtoId}, ${i.quantidade}, ${JSON.stringify(i.escolha ?? {})}::jsonb, ${sistema}, ${i.unitario}, ${i.unitario * i.quantidade},
            ${JSON.stringify(preco)}::jsonb)
          RETURNING id`.execute(trx)
      ).rows[0]!.id;
      soma += i.unitario * i.quantidade;
      if (i.noConvenio > 0) {
        doConvenio.push({ itemId: id, quantidade: i.noConvenio });
        elegivel += i.unitario * i.noConvenio;
      }
    }
    const desconto = Math.min(elegivel, Math.floor((elegivel * 20 + 50) / 100));
    const subtotal = o.subtotal ?? soma;
    const total = subtotal - desconto;
    const fatura = elegivel - desconto;
    const lp = (
      await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo,
          total_centavos, convenio_id, convenio_pessoa_id, fatura_centavos)
        VALUES (${p}, ${`forjado-${randomUUID()}`}, ${c.contaId}, 'retirada', ${subtotal}, 0, ${desconto}, 'convenio', ${total}, ${c.convenioId}, ${c.pessoaId}, ${fatura})
        RETURNING id`.execute(trx)
    ).rows[0]!.id;
    await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
      VALUES (${p}, 'convenio', 20, ${JSON.stringify(doConvenio)}::jsonb, 'Convênio de empresa (loja online)', ${sistema}, ${`forjado-d-${randomUUID()}`}, ${sistema},
        ${versao}, ${c.pessoaId}, ${fatura}, ${hoje}::date)`.execute(trx);
    await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id)
      VALUES (${p}, NULL, 'fatura_empresa', ${fatura}, ${`forjado-fat-${randomUUID()}`}, NULL, ${lp}, ${c.convenioId}, ${c.pessoaId})`.execute(trx);
    if (o.enviar) await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${sistema}, enviada_em = now() WHERE id = ${r}`.execute(trx);
    if (o.desfazer) throw new Desfeito();
    return { pedidoId: p, fatura };
  });
}
async function faturaDaEmpresa(convenioId: number) {
  return (await faturasDoMes(db, dono, {})).faturas.find((f) => f.convenioId === convenioId)?.consumoCentavos ?? 0;
}
const nadaForjadoNaFatura = async () => (await sql`SELECT 1 FROM pedido_pagamento WHERE chave LIKE 'forjado-fat-%'`.execute(db)).rows;
const PRECO_RECUSADO = /O preço de um item do convênio não é o do cardápio do delivery: a fatura da empresa não foi lançada/;

/** O preço de uma unidade pelo código (null: o código recusa a escolha) e pela função do banco. */
async function doCodigo(produtoId: number, escolha: unknown): Promise<number | null> {
  try {
    return (await calcularPrecoDoItem(db, produtoId, "delivery", escolha as EscolhaDoItem)).unitarioCentavos;
  } catch (e) {
    if (e instanceof ErroDeRegra) return null;
    throw e;
  }
}
async function doBanco(produtoId: number, escolha: unknown): Promise<number | null> {
  const v = (await sql<{ v: string | null }>`SELECT loja_preco_do_item(${produtoId}, ${JSON.stringify(escolha)}::jsonb)::text AS v`.execute(db)).rows[0]!.v;
  return v === null ? null : Number(v);
}

describe("o preço do item: a função do banco e o código dizem o mesmo (decisão 0060)", () => {
  it("escolha por escolha: tamanho, adicionais, combo, e as escolhas que o código recusa", async () => {
    const [P, G] = lanche.tamanhos;
    const [bacon, queijo] = extras.itens;
    const [mal, bem] = ponto.itens;
    const [parteLanche, parteBebida] = combo.combo!.partes;
    const lancheG = parteLanche!.opcoes[0]!;
    const lancheP = parteLanche!.opcoes[1]!;
    const lata = parteBebida!.opcoes[0]!;
    const comSuco = parteBebida!.opcoes[1]!;
    // Um produto fora de venda, um adicional desligado e um tamanho desligado (o resto do cardápio fica como está).
    const parado = await salvarProduto(db, socio, { nome: nome("Parado"), categoriaId: almoco, precoCentavos: 900 });
    await salvarProduto(db, socio, { id: parado.id, ativo: false });
    const outro = await salvarGrupoDeAdicionais(db, socio, { nome: nome("Outro grupo"), maximo: 2, itens: [{ nome: "Ovo", precoCentavos: 150 }, { nome: "Sumiu", precoCentavos: 150 }] });
    await salvarGrupoDeAdicionais(db, socio, { id: outro.id, itens: [{ id: outro.itens[0]!.id, nome: "Ovo", precoCentavos: 150 }] });
    const comOutro = await salvarProduto(db, socio, {
      nome: nome("Com outro"),
      categoriaId: almoco,
      precoCentavos: 1000,
      tamanhos: [{ nome: "Único", acrescimoCentavos: 100 }, { nome: "Saiu", acrescimoCentavos: 900 }],
      gruposAdicionais: [outro.id],
    });
    await salvarProduto(db, socio, { id: comOutro.id, tamanhos: [{ id: comOutro.tamanhos[0]!.id, nome: "Único", acrescimoCentavos: 100 }] });
    const casos: [number, unknown, number | null][] = [
      // Válidas (o preço no delivery).
      [prato.id, {}, 2500],
      [suco.id, { adicionais: [], combo: [] }, 1000],
      [lanche.id, { tamanhoId: P!.id, adicionais: [{ id: mal!.id, quantidade: 1 }] }, 1800],
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: bacon!.id, quantidade: 2 }, { id: bem!.id, quantidade: 1 }] }, 3300],
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: bacon!.id, quantidade: 2 }, { id: queijo!.id, quantidade: 1 }, { id: bem!.id, quantidade: 1 }] }, 3500],
      [refri.id, { tamanhoId: refri.tamanhos[1]!.id }, 1000],
      [combo.id, { combo: [{ parteId: parteLanche!.id, opcaoId: lancheG.id }, { parteId: parteBebida!.id, opcaoId: comSuco.id }] }, 4200],
      [combo.id, { combo: [{ parteId: parteBebida!.id, opcaoId: lata.id }, { parteId: parteLanche!.id, opcaoId: lancheP.id }] }, 3500],
      [comOutro.id, { tamanhoId: comOutro.tamanhos[0]!.id, adicionais: [{ id: outro.itens[0]!.id, quantidade: 1 }] }, 1250],
      // Recusadas pelo código: nenhum preço.
      [lanche.id, { adicionais: [{ id: mal!.id, quantidade: 1 }] }, null], // sem tamanho
      [lanche.id, { tamanhoId: null, adicionais: [{ id: mal!.id, quantidade: 1 }] }, null],
      [lanche.id, { tamanhoId: refri.tamanhos[1]!.id, adicionais: [{ id: mal!.id, quantidade: 1 }] }, null], // tamanho de outro produto
      [lanche.id, { tamanhoId: String(G!.id), adicionais: [{ id: mal!.id, quantidade: 1 }] }, null],
      [prato.id, { tamanhoId: G!.id }, null], // produto sem tamanho
      [comOutro.id, { tamanhoId: comOutro.tamanhos[1]!.id }, null], // tamanho desligado
      [lanche.id, { tamanhoId: G!.id }, null], // o ponto é obrigatório (mínimo 1)
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: mal!.id, quantidade: 1 }, { id: bem!.id, quantidade: 1 }] }, null], // máximo do grupo
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: bacon!.id, quantidade: 3 }, { id: bem!.id, quantidade: 1 }] }, null], // máximo por item
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: bacon!.id, quantidade: 2 }, { id: queijo!.id, quantidade: 1 }, { id: bem!.id, quantidade: 1 }, { id: bacon!.id, quantidade: 1 }] }, null],
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: bacon!.id, quantidade: 0 }, { id: bem!.id, quantidade: 1 }] }, null],
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: bacon!.id, quantidade: 1.5 }, { id: bem!.id, quantidade: 1 }] }, null],
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: String(bacon!.id), quantidade: 1 }, { id: bem!.id, quantidade: 1 }] }, null],
      [lanche.id, { tamanhoId: G!.id, adicionais: [{ id: outro.itens[0]!.id, quantidade: 1 }, { id: bem!.id, quantidade: 1 }] }, null], // grupo não ligado
      [comOutro.id, { tamanhoId: comOutro.tamanhos[0]!.id, adicionais: [{ id: outro.itens[1]!.id, quantidade: 1 }] }, null], // adicional desligado
      [lanche.id, { tamanhoId: G!.id, adicionais: { id: bem!.id, quantidade: 1 } }, null],
      [lanche.id, { tamanhoId: G!.id, adicionais: [null] }, null],
      [prato.id, { combo: [{ parteId: parteLanche!.id, opcaoId: lancheG.id }] }, null], // produto comum com combo
      [prato.id, { combo: "x" }, null],
      [combo.id, { combo: [{ parteId: parteLanche!.id, opcaoId: lancheG.id }] }, null], // falta a bebida
      [combo.id, { combo: [{ parteId: parteLanche!.id, opcaoId: lata.id }, { parteId: parteBebida!.id, opcaoId: comSuco.id }] }, null], // opção de outra parte
      [combo.id, { combo: [{ parteId: parteLanche!.id, opcaoId: lancheG.id }, { parteId: parteLanche!.id, opcaoId: lancheP.id }, { parteId: parteBebida!.id, opcaoId: lata.id }] }, null],
      [combo.id, { combo: [{ parteId: parteLanche!.id, opcaoId: lancheG.id }, { parteId: parteBebida!.id, opcaoId: lata.id }, { parteId: 2_147_483_000, opcaoId: 1 }] }, null],
      [combo.id, { combo: [{ parteId: String(parteLanche!.id), opcaoId: lancheG.id }, { parteId: parteBebida!.id, opcaoId: lata.id }] }, null],
      [combo.id, { tamanhoId: G!.id, combo: [{ parteId: parteLanche!.id, opcaoId: lancheG.id }, { parteId: parteBebida!.id, opcaoId: lata.id }] }, null],
      [parado.id, {}, null], // fora de venda
      [2_147_483_000, {}, null], // não existe
    ];
    for (const [produtoId, escolha, esperado] of casos) {
      const codigo = await doCodigo(produtoId, escolha);
      const banco = await doBanco(produtoId, escolha);
      expect({ produtoId, escolha, codigo, banco }).toEqual({ produtoId, escolha, codigo: esperado, banco: esperado });
    }
    // A opção do combo cujo produto saiu de venda some do combo para os dois.
    await salvarProduto(db, socio, { id: suco.id, ativo: false });
    try {
      const comSucoParado = { combo: [{ parteId: parteLanche!.id, opcaoId: lancheG.id }, { parteId: parteBebida!.id, opcaoId: comSuco.id }] };
      expect([await doCodigo(combo.id, comSucoParado), await doBanco(combo.id, comSucoParado)]).toEqual([null, null]);
    } finally {
      await salvarProduto(db, socio, { id: suco.id, ativo: true });
    }
  });
});

describe("revisão da 0060 (achado 2): cada condição do preço no banco presa por um caso", () => {
  it("grupo e ligação desligados, parte e opção do combo desligadas, opção que é combo ou o próprio combo, tamanho da opção desligado, acréscimo sem valor no delivery", async () => {
    const um = async (b: string, preco: number) =>
      salvarGrupoDeAdicionais(db, socio, { nome: nome(b), minimo: 0, maximo: 1, itens: [{ nome: `Item ${b}`, precoCentavos: preco }] });
    const obrigatorio = async (b: string) => salvarGrupoDeAdicionais(db, socio, { nome: nome(b), minimo: 1, maximo: 1, itens: [{ nome: `Item ${b}`, precoCentavos: 50 }] });
    // Grupos: um desligado e um obrigatório desligado; um com a ligação desligada e um obrigatório com a ligação desligada.
    const gOff = await um("Grupo desligado", 300);
    const gObrigOff = await obrigatorio("Obrigatório desligado");
    const gLig = await um("Ligação desligada", 400);
    const gObrigLig = await obrigatorio("Obrigatório sem ligação");
    const pa = await salvarProduto(db, socio, { nome: nome("Com grupos"), categoriaId: almoco, precoCentavos: 1000, gruposAdicionais: [gOff.id, gObrigOff.id, gLig.id, gObrigLig.id] });
    await sql`UPDATE grupo_adicional SET ativo = false WHERE id IN (${gOff.id}, ${gObrigOff.id})`.execute(db);
    await sql`UPDATE produto_grupo_adicional SET ativo = false WHERE produto_id = ${pa.id} AND grupo_id IN (${gLig.id}, ${gObrigLig.id})`.execute(db);
    // Combo: a parte 1 (ativa) e a parte 2 (desligada depois); opções com produtos simples, uma desligada, uma com o
    // tamanho desligado, uma cujo produto só tem tamanho desligado, e (direto no banco) uma que é combo e uma que é o
    // próprio combo.
    const s1 = await salvarProduto(db, socio, { nome: nome("Simples 1"), categoriaId: almoco, precoCentavos: 500 });
    const s2 = await salvarProduto(db, socio, { nome: nome("Simples 2"), categoriaId: almoco, precoCentavos: 500 });
    const t = await salvarProduto(db, socio, { nome: nome("Com tamanho"), categoriaId: almoco, precoCentavos: 500, tamanhos: [{ nome: "Pequeno", acrescimoCentavos: 0 }, { nome: "Grande", acrescimoCentavos: 200 }] });
    const u = await salvarProduto(db, socio, { nome: nome("Tamanho sumiu"), categoriaId: almoco, precoCentavos: 500 });
    const outroCombo = await salvarProduto(db, socio, {
      nome: nome("Outro combo"),
      categoriaId: almoco,
      precoCentavos: 900,
      combo: { partes: [{ nome: "Única", opcoes: [{ produtoId: s1.id, acrescimoCentavos: 0 }] }] },
    });
    const cb = await salvarProduto(db, socio, {
      nome: nome("Combo condições"),
      categoriaId: almoco,
      precoCentavos: 2000,
      precoDeliveryCentavos: 2200,
      combo: {
        partes: [
          {
            nome: "Principal",
            opcoes: [
              // Acréscimo sem valor próprio no delivery: vale o da loja (250).
              { produtoId: s1.id, acrescimoCentavos: 250 },
              { produtoId: s2.id, acrescimoCentavos: 0 },
              { produtoId: t.id, tamanhoId: t.tamanhos[1]!.id, acrescimoCentavos: 0 },
              { produtoId: u.id, acrescimoCentavos: 100, acrescimoDeliveryCentavos: 150 },
            ],
          },
          { nome: "Extra", opcoes: [{ produtoId: s1.id, acrescimoCentavos: 0 }] },
        ],
      },
    });
    const [principal, extra] = cb.combo!.partes;
    const [oS1, oS2, oT, oU] = principal!.opcoes;
    const oExtra = extra!.opcoes[0]!;
    await sql`UPDATE combo_parte SET ativo = false WHERE id = ${extra!.id}`.execute(db);
    await sql`UPDATE combo_opcao SET ativo = false WHERE id = ${oS2!.id}`.execute(db);
    await sql`UPDATE produto_tamanho SET ativo = false WHERE id = ${t.tamanhos[1]!.id}`.execute(db);
    await sql`INSERT INTO produto_tamanho (produto_id, nome, acrescimo_centavos, ativo) VALUES (${u.id}, 'Desligado', 0, false)`.execute(db);
    const opcaoDireta = async (produtoId: number) =>
      (await sql<{ id: number }>`INSERT INTO combo_opcao (parte_id, produto_id, acrescimo_centavos, ordem) VALUES (${principal!.id}, ${produtoId}, 0, 90) RETURNING id`.execute(db)).rows[0]!.id;
    const oCombo = await opcaoDireta(outroCombo.id);
    const oProprio = await opcaoDireta(cb.id);
    const casos: [string, number, unknown, number | null][] = [
      ["sem escolher nos grupos desligados (o mínimo deles não conta)", pa.id, {}, 1000],
      ["adicional de grupo desligado", pa.id, { adicionais: [{ id: gOff.itens[0]!.id, quantidade: 1 }] }, null],
      ["adicional de grupo com a ligação desligada", pa.id, { adicionais: [{ id: gLig.itens[0]!.id, quantidade: 1 }] }, null],
      ["opção com acréscimo sem valor no delivery (vale o da loja)", cb.id, { combo: [{ parteId: principal!.id, opcaoId: oS1!.id }] }, 2450],
      ["opção cujo produto só tem tamanho desligado", cb.id, { combo: [{ parteId: principal!.id, opcaoId: oU!.id }] }, 2350],
      ["parte desligada escolhida no lugar da ativa", cb.id, { combo: [{ parteId: extra!.id, opcaoId: oExtra.id }] }, null],
      ["parte desligada escolhida junto", cb.id, { combo: [{ parteId: principal!.id, opcaoId: oS1!.id }, { parteId: extra!.id, opcaoId: oExtra.id }] }, null],
      ["opção desligada", cb.id, { combo: [{ parteId: principal!.id, opcaoId: oS2!.id }] }, null],
      ["opção com o tamanho desligado", cb.id, { combo: [{ parteId: principal!.id, opcaoId: oT!.id }] }, null],
      ["opção que é outro combo", cb.id, { combo: [{ parteId: principal!.id, opcaoId: oCombo }] }, null],
      ["opção que é o próprio combo", cb.id, { combo: [{ parteId: principal!.id, opcaoId: oProprio }] }, null],
    ];
    for (const [caso, produtoId, escolha, esperado] of casos) {
      const codigo = await doCodigo(produtoId, escolha);
      const banco = await doBanco(produtoId, escolha);
      expect({ caso, codigo, banco }).toEqual({ caso, codigo: esperado, banco: esperado });
    }
  });
});

describe("revisão da 0060 (achado 4): a versão do preço gravada no item confere parte por parte", () => {
  it("o preço da unidade certo, mas a versão com outro preço base, outro tamanho, outro adicional ou outro acréscimo do combo: recusado", async () => {
    const c = await convenioComConta({ unidadesOnline: 2 });
    const [P, G] = lanche.tamanhos;
    const [parteLanche, parteBebida] = combo.combo!.partes;
    const escolhaLanche = { tamanhoId: G!.id, adicionais: [{ id: extras.itens[0]!.id, quantidade: 2 }, { id: ponto.itens[1]!.id, quantidade: 1 }] };
    const escolhaCombo = { combo: [{ parteId: parteLanche!.id, opcaoId: parteLanche!.opcoes[0]!.id }, { parteId: parteBebida!.id, opcaoId: parteBebida!.opcoes[1]!.id }] };
    const certoL = await calcularPrecoDoItem(db, lanche.id, "delivery", escolhaLanche);
    const certoC = await calcularPrecoDoItem(db, combo.id, "delivery", escolhaCombo);
    const item = (produtoId: number, escolha: EscolhaDoItem, preco: Record<string, unknown>) => ({ produtoId, escolha, quantidade: 1, unitario: Number(preco.unitarioCentavos), noConvenio: 1, preco });
    // Controle: a versão certa é aceita.
    await expect(forjar(c, [item(lanche.id, escolhaLanche, certoL), item(combo.id, escolhaCombo, certoC)], { desfazer: true })).rejects.toBeInstanceOf(Desfeito);
    const versoes: Record<string, unknown>[] = [
      { ...certoL, baseCentavos: 3300 },
      { ...certoL, tamanho: { ...certoL.tamanho!, id: P!.id } },
      { ...certoL, tamanho: null },
      { ...certoL, canal: "loja" },
      { ...certoL, adicionais: certoL.adicionais.map((a, k) => (k === 0 ? { ...a, quantidade: 1 } : a)) },
      { ...certoL, adicionais: certoL.adicionais.map((a, k) => (k === 0 ? { ...a, unitarioCentavos: 1, totalCentavos: 2 } : a)) },
      { ...certoL, adicionais: certoL.adicionais.slice(1) },
    ];
    for (const v of versoes) await expect(forjar(c, [item(lanche.id, escolhaLanche, v)])).rejects.toThrow(PRECO_RECUSADO);
    await expect(forjar(c, [item(combo.id, escolhaCombo, { ...certoC, combo: certoC.combo.map((x, k) => (k === 1 ? { ...x, acrescimoCentavos: 0 } : x)) })])).rejects.toThrow(PRECO_RECUSADO);
    await expect(forjar(c, [item(combo.id, escolhaCombo, { ...certoC, combo: certoC.combo.slice(0, 1) })])).rejects.toThrow(PRECO_RECUSADO);
    expect(await nadaForjadoNaFatura()).toEqual([]);
  });
});

describe("revisão da 0060 (achado 5): o banco recusa o preço com o cardápio parado (código e banco divergem)", () => {
  it("o cliente lê que nada foi cobrado, a gerência recebe um alerta e o registro tem o erro (sem dado pessoal)", async () => {
    const c = await convenioComConta({ unidadesOnline: 1 });
    const original = (await sql<{ def: string }>`SELECT pg_get_functiondef('loja_preco_do_item(integer, jsonb)'::regprocedure) AS def`.execute(db)).rows[0]!.def;
    // O que foi escrito no registro de erros fica guardado aqui (a imitação do console.error não imprime nada).
    const chamadas: string[] = [];
    const erros = vi.spyOn(console, "error").mockImplementation((x: unknown) => {
      chamadas.push(String(x));
    });
    const chave = `diverge-${randomUUID()}`;
    try {
      // Um banco que diverge do código (simulado: a função do preço passa a dizer 1 centavo a mais).
      await sql.raw(original.replace(/^\s*RETURN preco \+ n\.soma::bigint;/m, "  RETURN preco + n.soma::bigint + 1;").replace(/^(\s*)RETURN preco;/m, "$1RETURN preco + 1;")).execute(db);
      expect(await doBanco(prato.id, {})).toBe(2501);
      const e = await erroDe(
        pagarPedidoOnline(loja, { chave, receber: "retirada", itens: [{ produtoId: prato.id, quantidade: 1 }], forma: "pix", totalVistoCentavos: 2000, aPagarVistoCentavos: 0 }, { contaId: c.contaId, segredoDaConta: c.segredo }, pix),
      );
      expect(e.message).toBe(PRECO_NAO_CONFERIU);
    } finally {
      await sql.raw(original).execute(db);
      erros.mockRestore();
    }
    expect(await doBanco(prato.id, {})).toBe(2500);
    expect((await sql`SELECT 1 FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows).toEqual([]);
    const registro = chamadas.find((x) => x.includes("o banco recusou o preço do cardápio"));
    expect(registro).toBeDefined();
    expect(JSON.parse(registro!)).toEqual({ nivel: "erro", mensagem: expect.any(String), itens: [{ produtoId: prato.id, unitarioCentavos: 2500 }] });
    const alertas = (await sql<{ texto: string; dados: unknown }>`SELECT texto, dados FROM aviso WHERE tipo = 'loja_online.preco_divergente' AND dados -> 'itens' @> ${JSON.stringify([{ produtoId: prato.id }])}::jsonb`.execute(db)).rows;
    expect(alertas).toHaveLength(1);
    expect(alertas[0]!.texto).toMatch(/Nada foi cobrado/);
    // Os números dos produtos ficam no texto ("produtos 329"): sem eles, nada da pessoa (nome, e-mail, telefone que começa com
    // 329). Antes, o número do produto 329 caía por acaso no "329" do telefone (falha intermitente achada no PR do guardar).
    expect(alertas[0]!.texto).toContain(`produtos ${prato.id}`);
    expect(alertas[0]!.texto.replace(/\(produtos [0-9, ]+\)/, "")).not.toMatch(/Cliente|@|329/);
  });
});

describe("a fatura da empresa só com o preço do cardápio (terceira revisão; decisão 0060)", () => {
  it("a prova do revisor: prato de R$ 25,00 gravado a R$ 50.000,00 (limite de 1 compra por dia), no papel da loja: recusado, nada na fatura", async () => {
    const c = await convenioComConta({ limite: { periodo: "dia", tipo: "quantidade", valor: 1 }, unidadesOnline: 1 });
    const antes = await faturaDaEmpresa(c.convenioId);
    // O controle: o mesmo pedido forjado com o preço certo seria aceito (só o preço faz a diferença).
    await expect(forjar(c, [{ produtoId: prato.id, quantidade: 1, unitario: 2500, noConvenio: 1 }], { desfazer: true })).rejects.toBeInstanceOf(Desfeito);
    // R$ 50.000,00 no item: antes, R$ 40.000,00 iam para a fatura da empresa.
    const e = await falhaDe(forjar(c, [{ produtoId: prato.id, quantidade: 1, unitario: 5_000_000, noConvenio: 1 }]));
    expect(e.message).toMatch(PRECO_RECUSADO);
    expect(precoForaDoCardapio(e)).toBe(true);
    expect(await nadaForjadoNaFatura()).toEqual([]);
    expect(await faturaDaEmpresa(c.convenioId)).toBe(antes);
    // Um centavo acima, ou abaixo, também não (o preço é o exato, não um teto).
    await expect(forjar(c, [{ produtoId: prato.id, quantidade: 1, unitario: 2501, noConvenio: 1 }])).rejects.toThrow(PRECO_RECUSADO);
    await expect(forjar(c, [{ produtoId: prato.id, quantidade: 1, unitario: 2499, noConvenio: 1 }])).rejects.toThrow(PRECO_RECUSADO);
    expect(await nadaForjadoNaFatura()).toEqual([]);
  });

  it("o preço certo com tamanho, adicionais e combo passa (o Pagar de verdade, resto zero, uma ida para a cozinha); um centavo acima, não", async () => {
    const c = await convenioComConta({ unidadesOnline: 2 });
    const [, G] = lanche.tamanhos;
    const [parteLanche, parteBebida] = combo.combo!.partes;
    const escolhaLanche = { tamanhoId: G!.id, adicionais: [{ id: extras.itens[0]!.id, quantidade: 2 }, { id: ponto.itens[1]!.id, quantidade: 1 }] };
    const escolhaCombo = { combo: [{ parteId: parteLanche!.id, opcaoId: parteLanche!.opcoes[0]!.id }, { parteId: parteBebida!.id, opcaoId: parteBebida!.opcoes[1]!.id }] };
    const itens = [
      { produtoId: lanche.id, quantidade: 1, escolha: escolhaLanche },
      { produtoId: combo.id, quantidade: 1, escolha: escolhaCombo },
    ];
    // Lanche G + 2 bacon no delivery: 1800 + 700 + 800 = 3300. Combo: 3500 + 300 (lanche G) + 400 (suco) = 4200.
    // 20% de 7500 = 1500: a empresa paga 6000, o cliente nada (resto zero).
    const rev = await revisarPedidoOnline(db, { chave: `rev-${randomUUID()}`, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(rev).toMatchObject({ subtotalCentavos: 7500, descontoCentavos: 1500, totalCentavos: 6000, faturaEmpresaCentavos: 6000, aPagarCentavos: 0 });
    const antes = await faturaDaEmpresa(c.convenioId);
    const chave = `preco-${randomUUID()}`;
    const semUso = { ...pix, nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("não devia cobrar")) } as unknown as ProvedorPixSimulado;
    const r = await pagarPedidoOnline(loja, { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: 6000, aPagarVistoCentavos: 0 }, { contaId: c.contaId, segredoDaConta: c.segredo }, semUso);
    expect(r.pedido).toMatchObject({ situacao: "na_fatura", totalCentavos: 6000, faturaEmpresaCentavos: 6000, aPagarCentavos: 0 });
    const pedidoId = (await sql<{ id: number }>`SELECT pedido_id AS id FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.id;
    const gravados = (
      await sql<{ unitario: number; total: number; versao: number; canal: string }>`
        SELECT i.unitario_centavos AS unitario, i.total_centavos AS total, (i.preco ->> 'unitarioCentavos')::int AS versao, i.preco ->> 'canal' AS canal
        FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id WHERE y.pedido_id = ${pedidoId} AND y.estado = 'enviada' ORDER BY i.id`.execute(db)
    ).rows;
    expect(gravados).toEqual([
      { unitario: 3300, total: 3300, versao: 3300, canal: "delivery" },
      { unitario: 4200, total: 4200, versao: 4200, canal: "delivery" },
    ]);
    expect(await faturaDaEmpresa(c.convenioId)).toBe(antes + 6000);
    // As mesmas escolhas gravadas à mão pelo papel da loja: com o preço exato, aceitas; um centavo acima, recusadas.
    const certo = [
      { produtoId: lanche.id, quantidade: 1, escolha: escolhaLanche, unitario: 3300, noConvenio: 1 },
      { produtoId: combo.id, quantidade: 1, escolha: escolhaCombo, unitario: 4200, noConvenio: 1 },
    ];
    await expect(forjar(c, certo, { desfazer: true })).rejects.toBeInstanceOf(Desfeito);
    await expect(forjar(c, [certo[0]!, { ...certo[1]!, unitario: 4201 }])).rejects.toThrow(PRECO_RECUSADO);
    await expect(forjar(c, [{ ...certo[0]!, unitario: 3301 }, certo[1]!])).rejects.toThrow(PRECO_RECUSADO);
    // Escolha que o código recusaria (3 bacons, acima do máximo por item) não tem preço nenhum.
    const tresBacons = { tamanhoId: G!.id, adicionais: [{ id: extras.itens[0]!.id, quantidade: 3 }, { id: ponto.itens[1]!.id, quantidade: 1 }] };
    await expect(forjar(c, [{ produtoId: lanche.id, quantidade: 1, escolha: tresBacons, unitario: 3700, noConvenio: 1 }])).rejects.toThrow(PRECO_RECUSADO);
    expect(await nadaForjadoNaFatura()).toEqual([]);
  });

  it("o preço mudou no cardápio depois do carrinho: o Pagar pede para conferir, o pedido grava o preço novo (versão no item) e mudar de novo não mexe nele", async () => {
    const meuPrato = await salvarProduto(db, socio, { nome: nome("Prato do dia"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    const c = await convenioComConta();
    const itens = [
      { produtoId: meuPrato.id, quantidade: 1 },
      { produtoId: suco.id, quantidade: 1 },
    ];
    // O carrinho visto: prato 25,00 (20%: a empresa paga 20,00) + suco 10,00 pago online.
    const visto = await revisarPedidoOnline(db, { chave: `rev-${randomUUID()}`, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(visto).toMatchObject({ totalCentavos: 3000, faturaEmpresaCentavos: 2000, aPagarCentavos: 1000 });
    // A gestão muda o preço do prato no delivery para 30,00.
    await salvarProduto(db, socio, { id: meuPrato.id, precoDeliveryCentavos: 3000 });
    const antes = await faturaDaEmpresa(c.convenioId);
    const velho = { chave: `preco-${randomUUID()}`, receber: "retirada", itens, forma: "pix", totalVistoCentavos: 3000, aPagarVistoCentavos: 1000 };
    expect((await erroDe(pagarPedidoOnline(loja, velho, { contaId: c.contaId, segredoDaConta: c.segredo }, pix))).message).toMatch(/O total mudou para R\$ 34,00/);
    expect((await sql`SELECT 1 FROM loja_pedido WHERE chave = loja_chave_resumo(${velho.chave})`.execute(db)).rows).toEqual([]);
    expect(await faturaDaEmpresa(c.convenioId)).toBe(antes);
    // Conferido: 30,00 - 20% = 24,00 na fatura; o cliente paga o suco.
    const novo = { ...velho, chave: `preco-${randomUUID()}`, totalVistoCentavos: 3400, aPagarVistoCentavos: 1000 };
    await pagarPedidoOnline(loja, novo, { contaId: c.contaId, segredoDaConta: c.segredo }, pix);
    const x = (await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${novo.chave})`.execute(db)).rows[0]!;
    const precoDoPrato = async () =>
      (
        await sql<{ unitario: number; versao: number; base: number }>`
          SELECT i.unitario_centavos AS unitario, (i.preco ->> 'unitarioCentavos')::int AS versao, (i.preco ->> 'baseCentavos')::int AS base
          FROM pedido_item i JOIN pedido_rodada y ON y.id = i.rodada_id WHERE y.pedido_id = ${x.pedido} AND i.produto_id = ${meuPrato.id}`.execute(db)
      ).rows[0];
    expect(await precoDoPrato()).toEqual({ unitario: 3000, versao: 3000, base: 3000 });
    expect(await faturaDaEmpresa(c.convenioId)).toBe(antes + 2400);
    // O preço antigo (o do carrinho velho), gravado à mão pelo papel da loja: recusado (não é mais o do cardápio).
    await expect(forjar(c, [{ produtoId: meuPrato.id, quantidade: 1, unitario: 2500, noConvenio: 1 }])).rejects.toThrow(PRECO_RECUSADO);
    await expect(forjar(c, [{ produtoId: meuPrato.id, quantidade: 1, unitario: 3000, noConvenio: 1 }], { desfazer: true })).rejects.toBeInstanceOf(Desfeito);
    // O cardápio muda de novo DEPOIS do pedido feito: o pedido segue com o preço aplicado (30,00), o Pix confirma, a rodada
    // vai para a cozinha (com cobrança online quem confere o valor é o provedor) e a fatura fica como foi lançada.
    await salvarProduto(db, socio, { id: meuPrato.id, precoDeliveryCentavos: 2800 });
    const { aviso } = await pix.pagar(x.txid);
    await tratarAvisoPix(db, pix, aviso);
    const depois = (
      await sql<{ enviada: boolean; pagos: string; conta: string }>`SELECT
        EXISTS (SELECT 1 FROM pedido_rodada WHERE pedido_id = ${x.pedido} AND estado = 'enviada') AS enviada,
        (SELECT string_agg(forma || ':' || valor_centavos, ',' ORDER BY forma) FROM pedido_pagamento WHERE pedido_id = ${x.pedido}) AS pagos,
        (SELECT tipo || ':' || total_centavos FROM pedido_conta_evento WHERE pedido_id = ${x.pedido} ORDER BY id DESC LIMIT 1) AS conta`.execute(db)
    ).rows[0];
    expect(depois).toEqual({ enviada: true, pagos: "fatura_empresa:2400,pix:1000", conta: "quitada:3400" });
    expect(await precoDoPrato()).toEqual({ unitario: 3000, versao: 3000, base: 3000 });
    expect(await faturaDaEmpresa(c.convenioId)).toBe(antes + 2400);
    expect(await nadaForjadoNaFatura()).toEqual([]);
  });
});

describe("o resto zero (sem provedor) só com o preço do cardápio (decisão 0060)", () => {
  const naCozinha = async () =>
    (await sql`SELECT 1 FROM pedido_rodada y JOIN loja_pedido o ON o.pedido_id = y.pedido_id WHERE o.chave LIKE 'forjado-%' AND y.estado = 'enviada'`.execute(db)).rows;

  it("com o preço inflado: recusado já no lançamento da fatura, nada vai para a cozinha", async () => {
    const c = await convenioComConta({ unidadesOnline: 1 });
    const antes = await faturaDaEmpresa(c.convenioId);
    // Resto zero: o carrinho é só o prato, a empresa paga tudo; inflado para R$ 50.000,00.
    const e = await falhaDe(forjar(c, [{ produtoId: prato.id, quantidade: 1, unitario: 5_000_000, noConvenio: 1 }], { enviar: true }));
    expect(e.message).toMatch(PRECO_RECUSADO);
    expect(await naCozinha()).toEqual([]);
    expect(await nadaForjadoNaFatura()).toEqual([]);
    expect(await faturaDaEmpresa(c.convenioId)).toBe(antes);
  });

  it("um item fora do convênio de graça, ou o total menor que os itens: a fatura confere, mas o pedido não vai para a cozinha", async () => {
    const c = await convenioComConta({ unidadesOnline: 1 });
    // O prato no preço certo (a empresa paga 20,00) e um suco de 10,00 gravado a zero: o pedido "fecha" em 20,00, sem
    // nada a cobrar online, e o suco iria de graça para a cozinha.
    const e = await falhaDe(
      forjar(c, [
        { produtoId: prato.id, quantidade: 1, unitario: 2500, noConvenio: 1 },
        { produtoId: suco.id, quantidade: 1, unitario: 0, noConvenio: 0 },
      ], { enviar: true }),
    );
    expect(e.message).toMatch(/O preço de um item não é o do cardápio do delivery: o pedido sem cobrança online não vai para a cozinha/);
    expect(precoForaDoCardapio(e)).toBe(true);
    // O suco no preço certo, mas o pedido online declara só o prato (subtotal 25,00): os 10,00 do suco sumiriam da conta.
    await expect(
      forjar(c, [
        { produtoId: prato.id, quantidade: 1, unitario: 2500, noConvenio: 1 },
        { produtoId: suco.id, quantidade: 1, unitario: 1000, noConvenio: 0 },
      ], { enviar: true, subtotal: 2500 }),
    ).rejects.toThrow(/O total do pedido online não é a soma dos itens: o pedido não vai para a cozinha/);
    expect(await naCozinha()).toEqual([]);
    expect(await nadaForjadoNaFatura()).toEqual([]);
  });

  it("o Pagar de verdade traduz a recusa do banco para o cliente (nada gravado, nada cobrado)", async () => {
    // A recusa do banco (código 23514 e a frase do preço) vira a frase de sempre; outro erro segue como está.
    expect(precoForaDoCardapio({ code: "23514", message: "O preço de um item do convênio não é o do cardápio do delivery: a fatura da empresa não foi lançada." })).toBe(true);
    expect(precoForaDoCardapio({ code: "23514", message: "Outra regra." })).toBe(false);
    expect(precoForaDoCardapio({ code: "P0001", message: "não é o do cardápio do delivery" })).toBe(false);
    expect(precoForaDoCardapio(null)).toBe(false);
  });
});
