/**
 * A vitrine do totem com dados reais (PR A3, decisão 0066, H210 a H219), contra o PostgreSQL de verdade e no papel de verdade do
 * totem (`erp_totem`): as regras puras dos atalhos do almoço e das fotos do descanso; o papel lê a foto só pela visão estreita
 * (`loja_foto`), nunca a tabela inteira; foto inativa, tirada, de outro produto ou de produto que não vende no totem fica fora;
 * a cozinha cheia do totem é IGUAL à da loja online no mesmo estado; e o cardápio do totem leva tudo isso. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  atalhosDoAlmoco,
  cadastrarTotem,
  cardapioDoTotem,
  cardapioOnline,
  ehCategoriaDoAlmoco,
  fotoDoCardapioOnline,
  fotosDoDescanso,
  fotosDoTotem,
  hashToken,
  parearTotem,
  pausarVenda,
  ProvedorPixSimulado,
  revisarNoTotem,
  pagarNoTotem,
  cancelarNoTotem,
  registrarEntrada,
  removerFotoDoProduto,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarFotoDoProduto,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
  type ItemDoCardapioDoTotem,
  type TotemNoServidor,
} from "../src/index";
import { permissoesDoTotem } from "../../banco/src/papeis-regras";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, bancoDoTotem, longeDaViradaDaFaixa, prepararDados } from "./apoio";

const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const negado = /permission denied|permissão negada/;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 15, prazoExtraMin: 0 };

/** PNG de uma cor só, montado à mão (nunca foto de verdade); o servidor refaz em WebP. */
function png(largura: number, altura: number, cor: [number, number, number]): Buffer {
  const bloco = (tipo: string, dados: Buffer) => {
    const t = Buffer.from(tipo, "ascii");
    const tam = Buffer.alloc(4);
    tam.writeUInt32BE(dados.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
    return Buffer.concat([tam, t, dados, crc]);
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(largura, 0);
  cab.writeUInt32BE(altura, 4);
  cab[8] = 8;
  cab[9] = 2;
  const linha = Buffer.alloc(1 + largura * 3);
  for (let x = 0; x < largura; x++) linha.set(cor, 1 + x * 3);
  const bruto = Buffer.concat(Array.from({ length: altura }, () => linha));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco("IHDR", cab), bloco("IDAT", deflateSync(bruto)), bloco("IEND", Buffer.alloc(0))]);
}

const item = (id: number, categoria: { id: number; nome: string; ordem: number }, situacao: ItemDoCardapioDoTotem["situacao"] = "disponivel") => ({
  id,
  nome: `Produto ${id}`,
  categoria,
  situacao,
});

describe("as regras puras da vitrine (H213, H214)", () => {
  it("a categoria do almoço: 'prato do dia' ou 'almoço', sem ligar para acento e caixa", () => {
    for (const sim of ["Almoço", "ALMOCO", "Almoço executivo", "Prato do dia", "PRATOS DO DIA", "Nosso prato do dia", "Almoços"]) expect(ehCategoriaDoAlmoco(sim), sim).toBe(true);
    for (const nao of ["Cafeteria", "Sobremesas", "Pratos", "Almocinho", "Pratodo dia", "Porções do dia", ""]) expect(ehCategoriaDoAlmoco(nao), nao).toBe(false);
  });

  it("os atalhos só aparecem com produto À VENDA numa categoria do almoço; no máximo 2, na ordem do cardápio", () => {
    const almoco = { id: 7, nome: "Prato do dia", ordem: 5 };
    const cafe = { id: 3, nome: "Cafeteria", ordem: 1 };
    // Sem categoria do almoço: nenhum atalho.
    expect(atalhosDoAlmoco([item(1, cafe), item(2, cafe)])).toEqual([]);
    // Com a categoria, mas nada à venda agora (fora do horário, esgotado, acabou): nenhum atalho.
    expect(atalhosDoAlmoco([item(1, cafe), item(5, almoco, "fora_do_horario"), item(6, almoco, "esgotado"), item(8, almoco, "acabou")])).toEqual([]);
    // À venda (as últimas unidades também): no máximo 2, na ordem; o nome do produto em cima e o da categoria embaixo.
    const executivo = { id: 9, nome: "Almoço executivo", ordem: 2 };
    expect(atalhosDoAlmoco([item(1, cafe), item(5, almoco, "ultimas"), item(6, almoco), item(10, executivo), item(11, executivo, "esgotado")])).toEqual([
      { titulo: "Produto 10", subtitulo: "Almoço executivo", produtoId: 10 },
      { titulo: "Produto 5", subtitulo: "Prato do dia", produtoId: 5 },
    ]);
  });

  it("o descanso: os produtos à venda com foto, na ordem do cardápio, no máximo 8; sem foto, nenhum", () => {
    const a = { id: 1, nome: "A", ordem: 2 };
    const b = { id: 2, nome: "B", ordem: 1 };
    const itens = [item(1, a), item(2, a, "esgotado"), item(3, b), ...Array.from({ length: 10 }, (_, i) => item(100 + i, a))];
    expect(fotosDoDescanso(itens, new Set())).toEqual([]);
    expect(fotosDoDescanso(itens, new Set([1, 2, 3]))).toEqual([3, 1]);
    expect(fotosDoDescanso(itens, new Set(itens.map((x) => x.id)))).toEqual([3, 1, 100, 101, 102, 103, 104, 105]);
  });
});

let db: Banco;
let totemDb: Banco;
let gerente: Ator;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  totemDb = await bancoDoTotem(db);
  gerente = await atorDoCargo(db, "gerente_geral");
});
afterAll(async () => {
  await totemDb.destroy();
  await db.destroy();
});

describe("o papel do totem (erp_totem) e as fotos (H215)", () => {
  it("lê a foto só pela visão estreita loja_foto; da tabela produto_foto, só id, produto e ativa; nada muda", async () => {
    await expect(sql`SELECT produto_id, versao, largura, altura, conteudo FROM loja_foto LIMIT 1`.execute(totemDb)).resolves.toBeDefined();
    for (const coluna of ["conteudo", "sha256", "enviada_por", "criado_em", "largura"])
      await expect(sql.raw(`SELECT ${coluna} FROM produto_foto LIMIT 1`).execute(totemDb), coluna).rejects.toThrow(negado);
    await expect(sql`SELECT id, produto_id, ativa FROM produto_foto LIMIT 1`.execute(totemDb)).resolves.toBeDefined();
    // A visão do site (com o endereço do produto) e a lista dos produtos do site, não.
    await expect(sql`SELECT 1 FROM vitrine_foto LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT 1 FROM site_produto_publico LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`UPDATE produto_foto SET ativa = false WHERE id = 0`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, enviada_por) VALUES (1, '\\x00', 1, 1, ${"0".repeat(64)}, 1)`.execute(totemDb)).rejects.toThrow(negado);
  });

  it("só a foto ativa do próprio produto, e só de produto que vende no totem; tirada ou trocada sai", async () => {
    const cat = (await salvarCategoria(db, gerente, { nome: nome("Fotos do totem") })).id;
    const produto = async (extra: Record<string, unknown> = {}) => (await salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: 2000, ...extra })).id;
    const [comFoto, outro, foraDoTotem, tirada, trocada] = [await produto(), await produto(), await produto({ vendeNoTotem: false }), await produto(), await produto()];
    const enviar = (produtoId: number, cor: [number, number, number]) => salvarFotoDoProduto(db, gerente, { produtoId, arquivo: png(400, 300, cor).toString("base64") });
    await enviar(comFoto, [200, 10, 10]);
    await enviar(outro, [10, 200, 10]);
    await enviar(foraDoTotem, [10, 10, 200]);
    await enviar(tirada, [90, 90, 90]);
    await removerFotoDoProduto(db, gerente, { produtoId: tirada });
    await enviar(trocada, [1, 2, 3]);
    await enviar(trocada, [4, 5, 6]);
    const versao = async (id: number) =>
      (await sql<{ v: string }>`SELECT left(sha256, 16) AS v FROM produto_foto WHERE produto_id = ${id} AND ativa`.execute(db)).rows[0]?.v;

    const fotos = await fotosDoTotem(totemDb);
    expect(fotos.get(comFoto)?.versao).toBe(await versao(comFoto));
    expect(fotos.get(outro)?.versao).toBe(await versao(outro));
    expect(fotos.get(comFoto)?.versao).not.toBe(fotos.get(outro)?.versao);
    expect(fotos.has(foraDoTotem)).toBe(false);
    expect(fotos.has(tirada)).toBe(false);
    // Trocada: só a versão nova (a antiga, inativa, nunca).
    const antiga = (await sql<{ v: string }>`SELECT left(sha256, 16) AS v FROM produto_foto WHERE produto_id = ${trocada} AND NOT ativa`.execute(db)).rows[0]!.v;
    expect(fotos.get(trocada)?.versao).toBe(await versao(trocada));
    expect(fotos.get(trocada)?.versao).not.toBe(antiga);
    // O arquivo pelo papel do totem: o do próprio produto, WebP.
    const arquivo = await fotoDoCardapioOnline(totemDb, comFoto);
    const noBanco = (await sql<{ conteudo: Buffer }>`SELECT conteudo FROM produto_foto WHERE produto_id = ${comFoto} AND ativa`.execute(db)).rows[0]!.conteudo;
    expect(Buffer.compare(arquivo!.conteudo, noBanco)).toBe(0);
    expect(arquivo!.conteudo.subarray(8, 12).toString("ascii")).toBe("WEBP");
    // Produto desativado: sai também.
    await sql`UPDATE produto SET ativo = false WHERE id = ${outro}`.execute(db);
    expect((await fotosDoTotem(totemDb)).has(outro)).toBe(false);
  });
});

describe("o cardápio do totem com a vitrine, num banco só deste teste", () => {
  let iso: { isolado: Banco; url: string; fechar: () => Promise<void> };
  let isoTotemDb: Banco;
  let ger: Ator;
  let totem: TotemNoServidor;

  beforeAll(async () => {
    iso = await abrirBancoSoDoTeste(db, "vitrine");
    // O papel do totem também neste banco (as permissões são por banco).
    await sql.raw(permissoesDoTotem()).execute(iso.isolado);
    const u = new URL(iso.url);
    u.searchParams.set("options", "-c role=erp_totem -c plan_cache_mode=force_generic_plan");
    isoTotemDb = criarBanco(u.href, 5);
    ger = await atorDoCargo(iso.isolado, "gerente_geral");
    const c = await cadastrarTotem(iso.isolado, ger, { nome: nome("Totem vitrine") });
    const r = await parearTotem(isoTotemDb, { codigo: c.codigo }, { ip: "10.66.0.1" });
    totem = { ...r.totem, tokenResumo: hashToken(r.token) };
    // A categoria "Almoço" da semente sai: aqui, só a deste teste é do almoço.
    await sql`UPDATE categoria SET ativo = false WHERE nome = 'Almoço'`.execute(iso.isolado);
    expect(urlDoBancoDeTeste()).toMatch(/_teste(\?|$)/);
  }, 60_000);
  afterAll(async () => {
    await isoTotemDb.destroy();
    await iso.fechar();
  });

  it("H210: a cozinha cheia do totem é IGUAL à da loja online no mesmo estado; H212: o selo só com a cozinha cheia", async () => {
    const u = ger.unidadeId!;
    const tipo = (await salvarTipoDeProducao(iso.isolado, ger, { nome: nome("Chapa"), area: "cozinha" })).id;
    const cat = (await salvarCategoria(iso.isolado, ger, { nome: nome("Cheia") })).id;
    const longo = (await salvarProduto(iso.isolado, ger, { nome: nome("Longo"), categoriaId: cat, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 15 })).id;
    const curto = (await salvarProduto(iso.isolado, ger, { nome: nome("Curto"), categoriaId: cat, precoCentavos: 1000, tipoProducaoId: tipo, tempoPreparoMin: 14 })).id;
    const noTotem = async () => (await cardapioDoTotem(isoTotemDb, totem, { pix: null })).vitrine;
    const naLoja = async () => (await cardapioOnline(iso.isolado)).loja.cheia;

    // Sem limite por faixa: nunca cheia, nas duas.
    await salvarConfigDaLojaOnline(iso.isolado, ger, { ...REGRAS });
    expect(await naLoja()).toBe(false);
    expect((await noTotem()).cozinhaCheia).toBe(false);

    await salvarConfigDaLojaOnline(iso.isolado, ger, { ...REGRAS, limitePorFaixa: 2, faixaMinutos: 15 });
    await longeDaViradaDaFaixa(iso.isolado, u, 15);
    const pedidos: number[] = [];
    const novoPedido = async () =>
      pedidos.push((await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${u}, 'retirada', 'delivery', ${ger.usuarioId}) RETURNING id`.execute(iso.isolado)).rows[0]!.id);
    for (const esperado of [false, false, true]) {
      const [loja, v] = [await naLoja(), await noTotem()];
      expect(loja).toBe(esperado);
      expect(v.cozinhaCheia).toBe(loja);
      if (esperado) {
        expect(v.demoraMais).toContain(longo);
        expect(v.demoraMais).not.toContain(curto);
      } else expect(v.demoraMais).toEqual([]);
      await novoPedido();
    }
    // Cancelado não conta, nas duas (3 pedidos, 1 cancelado: 2, ainda cheia; 2 cancelados: 1, livre).
    for (const [cancelar, esperado] of [[0, true], [1, false]] as const) {
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidos[cancelar]!}, 'cancelado', ${ger.usuarioId})`.execute(iso.isolado);
      const [loja, v] = [await naLoja(), await noTotem()];
      expect(loja).toBe(esperado);
      expect(v.cozinhaCheia).toBe(loja);
    }
    // O pedido do totem (canal loja) não conta para a faixa do delivery, como na loja: as duas continuam iguais.
    await salvarConfigDaLojaOnline(iso.isolado, ger, { ...REGRAS });
  }, 60_000);

  it("H210 (revisão, L4): com a cozinha cheia, o totem continua no ar, e revisar e pagar pelo papel do totem não são recusados", async () => {
    const u = ger.unidadeId!;
    const tipo = (await salvarTipoDeProducao(iso.isolado, ger, { nome: nome("Grelha"), area: "cozinha" })).id;
    const cat = (await salvarCategoria(iso.isolado, ger, { nome: nome("Cheia vende") })).id;
    const carne = (await salvarIngrediente(iso.isolado, ger, { nome: nome("Carne cheia"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(iso.isolado, ger, { itens: [{ ingredienteId: carne, quantidade: "100", local: "em_uso", valorCentavos: 1000 }] });
    const prato = (await salvarProduto(iso.isolado, ger, { nome: nome("Burger cheio"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 20 })).id;
    await salvarFicha(iso.isolado, ger, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
    // A cozinha cheia: limite 1 e um pedido do delivery na faixa.
    await salvarConfigDaLojaOnline(iso.isolado, ger, { ...REGRAS, limitePorFaixa: 1, faixaMinutos: 15, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    await longeDaViradaDaFaixa(iso.isolado, u, 15);
    await sql`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${u}, 'retirada', 'delivery', ${ger.usuarioId})`.execute(iso.isolado);
    expect(await cardapioOnline(iso.isolado).then((c) => c.loja.cheia)).toBe(true);
    const pix = new ProvedorPixSimulado(isoTotemDb);
    const c = await cardapioDoTotem(isoTotemDb, totem, { pix });
    expect(c.vitrine.cozinhaCheia).toBe(true);
    expect(c.vitrine.demoraMais).toContain(prato);
    // No ar: a loja aberta e o Pix ligado (a cozinha cheia só avisa).
    expect(c.loja).toMatchObject({ aberta: true, pagamento: true });
    expect(c.itens.find((i) => i.id === prato)?.situacao).toBe("disponivel");
    const pedido = { modo: "aqui", itens: [{ produtoId: prato, quantidade: 1 }] };
    const r = await revisarNoTotem(isoTotemDb, totem, pedido, { pix });
    expect(r.impedimentos).toEqual([]);
    expect(r.podePagar).toBe(true);
    const cobranca = await pagarNoTotem(isoTotemDb, totem, { ...pedido, chave: `totem-${randomUUID()}`, totalVistoCentavos: r.totalCentavos }, pix);
    expect(cobranca.valorCentavos).toBe(2500);
    await cancelarNoTotem(isoTotemDb, totem, cobranca.cobrancaId, pix);
    await salvarConfigDaLojaOnline(iso.isolado, ger, { ...REGRAS });
  }, 60_000);

  it("H213 e H214: as fotos, os atalhos do almoço e o descanso vêm no cardápio do totem; sem nada à venda, sem atalho", async () => {
    const tipo = (await salvarTipoDeProducao(iso.isolado, ger, { nome: nome("Fogão"), area: "cozinha" })).id;
    const almoco = (await salvarCategoria(iso.isolado, ger, { nome: nome("Prato do dia") })).id;
    const carne = (await salvarIngrediente(iso.isolado, ger, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(iso.isolado, ger, { itens: [{ ingredienteId: carne, quantidade: "100", local: "em_uso", valorCentavos: 1000 }] });
    const prato = (await salvarProduto(iso.isolado, ger, { nome: nome("Strogonoff"), categoriaId: almoco, precoCentavos: 3290, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
    await salvarFicha(iso.isolado, ger, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
    // Outro prato do dia, esgotado (o ingrediente dele não tem estoque): nunca vira atalho.
    const semEstoque = (await salvarIngrediente(iso.isolado, ger, { nome: nome("Peixe"), unidadeBase: "g", area: "cozinha" })).id;
    const esgotado = (await salvarProduto(iso.isolado, ger, { nome: nome("Peixe do dia"), categoriaId: almoco, precoCentavos: 3990, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
    await salvarFicha(iso.isolado, ger, { tipo: "produto", produtoId: esgotado, receita: { rende: "1", itens: [{ ingredienteId: semEstoque, quantidade: "1" }] } });
    await salvarFotoDoProduto(iso.isolado, ger, { produtoId: prato, arquivo: png(400, 300, [150, 80, 20]).toString("base64") });
    const versao = (await sql<{ v: string }>`SELECT left(sha256, 16) AS v FROM produto_foto WHERE produto_id = ${prato} AND ativa`.execute(iso.isolado)).rows[0]!.v;

    const c = await cardapioDoTotem(isoTotemDb, totem, { pix: null });
    expect(c.itens.find((i) => i.id === prato)?.situacao).toBe("disponivel");
    expect(vendavelNoCardapio(c.itens, esgotado)).toBe(false);
    expect(c.vitrine.fotos).toContainEqual({ produtoId: prato, versao });
    // Só versões: nada do id da foto, de quem enviou ou do tempo de preparo.
    expect(Object.keys(c.vitrine).sort()).toEqual(["atalhos", "cozinhaCheia", "demoraMais", "descanso", "fotos"]);
    expect(c.vitrine.fotos.every((f) => Object.keys(f).sort().join() === "produtoId,versao")).toBe(true);
    expect(c.vitrine.atalhos).toEqual([{ titulo: c.itens.find((i) => i.id === prato)!.nome, subtitulo: c.itens.find((i) => i.id === prato)!.categoria.nome, produtoId: prato }]);
    expect(c.vitrine.atalhos).toEqual(atalhosDoAlmoco(c.itens));
    expect(c.vitrine.descanso).toContain(prato);
    expect(c.vitrine.descanso).toEqual(fotosDoDescanso(c.itens, new Set(c.vitrine.fotos.map((f) => f.produtoId))));

    // A venda da categoria do almoço pausada na loja (fora do turno, para o cardápio): sem atalho e fora do descanso.
    await pausarVenda(iso.isolado, ger, { canal: "loja", categoriaId: almoco, minutos: 30, motivo: "Teste da vitrine" });
    const depois = await cardapioDoTotem(isoTotemDb, totem, { pix: null });
    expect(vendavelNoCardapio(depois.itens, prato)).toBe(false);
    expect(depois.vitrine.atalhos).toEqual([]);
    expect(depois.vitrine.descanso).not.toContain(prato);
    // A foto continua no cardápio (o cartão do esgotado mostra a foto com o selo).
    expect(depois.vitrine.fotos).toContainEqual({ produtoId: prato, versao });
  }, 60_000);
});

const vendavelNoCardapio = (itens: ItemDoCardapioDoTotem[], id: number) => ["disponivel", "ultimas"].includes(itens.find((i) => i.id === id)?.situacao ?? "");
