/**
 * Loja online, parte 1 (E26, decisão 0051; RC-08). Contra PostgreSQL real, só dados fictícios.
 * Critério da etapa: "Preço e taxa calculados no servidor". E mais: valor adulterado do navegador recusado, item
 * esgotado não entra, loja fechada ou pausada, endereço fora da área, limite por faixa, nenhum pedido online chega à
 * cozinha nem baixa estoque, permissões da configuração e histórico só de inserção (RC-17).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cardapioOnline,
  configDaLojaOnline,
  conferirEstoque,
  contasDoPedidoOnline,
  marcarAcabou,
  pausarVenda,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  verLojaOnline,
  type Ator,
  type RevisaoDoPedidoOnline,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, comBancoSoDoTeste, longeDaViradaDaFaixa, prepararDados } from "./apoio";
import { comboComOLanche, produtoComDoisMolhos } from "./caso-dois-molhos";

let db: Banco;
let gerente: Ator;
let gerenteNaoSocio: Ator;
let cozinheira: Ator;
let unidadeId: number;
let cat: number;
let chapa: number;
let prato: { id: number };
let lanche: { id: number; tamanhos: { id: number }[] };
let extras: { id: number; itens: { id: number }[] };
let centro: number;
let distante: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `t-${randomUUID()}`;

/** As regras padrão desta suíte (sem mínimo, sem frete grátis, sem limite). */
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  gerenteNaoSocio = await atorDoCargo(db, "gerente");
  cozinheira = await atorDoCargo(db, "cozinheira");
  unidadeId = gerente.unidadeId!;
  cat = (await salvarCategoria(db, gerente, { nome: `Loja online ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa LO ${sufixo}`, area: "cozinha" })).id;
  // Preço da loja 2000; no delivery, 2400.
  prato = await salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: 2000, precoDeliveryCentavos: 2400, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  extras = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Extras"), maximo: 2, itens: [{ nome: "Bacon", precoCentavos: 300, precoDeliveryCentavos: 400, maximoPorItem: 2 }] });
  lanche = await salvarProduto(db, gerente, {
    nome: nome("Lanche"),
    categoriaId: cat,
    precoCentavos: 1500,
    tipoProducaoId: chapa,
    tempoPreparoMin: 8,
    tamanhos: [
      { nome: "P", acrescimoCentavos: 0 },
      { nome: "G", acrescimoCentavos: 500, acrescimoDeliveryCentavos: 700 },
    ],
    gruposAdicionais: [extras.id],
  });
  centro = (await salvarBairroDaLojaOnline(db, gerente, { nome: `Centro ${sufixo}`, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((b) => b.nome === `Centro ${sufixo}`)!.id;
  distante = (await salvarBairroDaLojaOnline(db, gerente, { nome: `Distante ${sufixo}`, taxaCentavos: 1200, minutosEntrega: 40 })).bairros.find((b) => b.nome === `Distante ${sufixo}`)!.id;
  await salvarConfigDaLojaOnline(db, gerente, REGRAS);
});
afterEach(async () => {
  // Cada teste deixa a loja aberta e com as regras padrão desta suíte.
  await abrirSempre(db);
  await salvarConfigDaLojaOnline(db, gerente, REGRAS);
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

const ENDERECO = { rua: "Rua das Flores", numero: "120", complemento: "apto 2" };
/** Quem pede sem conta (identificação leve, decisão 0053): nome e telefone. */
const CLIENTE = { nome: "Cliente de Teste", telefone: "32999990000" };
const revisar = (extra: Record<string, unknown> = {}) =>
  revisarPedidoOnline(db, { chave: chave(), receber: "entrega", bairroId: centro, endereco: ENDERECO, cliente: CLIENTE, itens: [{ produtoId: prato.id, quantidade: 2 }], ...extra });

describe("preço e taxa calculados no servidor (critério da E26)", () => {
  it("usa o preço do delivery, com tamanho e adicional do delivery; soma a taxa do bairro", async () => {
    const r = await revisar({
      itens: [
        { produtoId: prato.id, quantidade: 2 },
        { produtoId: lanche.id, quantidade: 1, escolha: { tamanhoId: lanche.tamanhos[1]!.id, adicionais: [{ id: extras.itens[0]!.id, quantidade: 2 }] }, observacao: "  sem   cebola " },
      ],
    });
    expect(r.impedimentos).toEqual([]);
    expect(r.pronto).toBe(true);
    // Prato: 2 x 2400. Lanche G no delivery: 1500 + 700 + 2 x 400 = 3000.
    expect(r.itens.map((i) => [i.unitarioCentavos, i.totalCentavos, i.problema])).toEqual([
      [2400, 4800, null],
      [3000, 3000, null],
    ]);
    expect(r.itens[1]!.detalhe).toEqual(["G", "+ 2x Bacon"]);
    expect(r.itens[1]!.observacao).toBe("sem cebola");
    expect(r).toMatchObject({ subtotalCentavos: 7800, taxaEntregaCentavos: 500, freteGratis: false, descontoCentavos: 0, totalCentavos: 8300, bairro: { id: centro } });
    // Sem pagamento nesta etapa.
    expect(r.podePagar).toBe(false);
    expect(r.avisoPagamento).toMatch(/em breve/);
  });

  it("retirada não cobra taxa (o bairro que vier é ignorado); frete grátis a partir do valor", async () => {
    const retirada = await revisar({ receber: "retirada" });
    expect(retirada).toMatchObject({ subtotalCentavos: 4800, taxaEntregaCentavos: 0, totalCentavos: 4800, bairro: null, endereco: null });
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, freteGratisAcimaCentavos: 4800 });
    expect(await revisar()).toMatchObject({ taxaEntregaCentavos: 0, freteGratis: true, totalCentavos: 4800 });
    expect(await revisar({ itens: [{ produtoId: prato.id, quantidade: 1 }] })).toMatchObject({ taxaEntregaCentavos: 500, freteGratis: false, totalCentavos: 2900 });
  });

  it("valor adulterado vindo do navegador é recusado (preço, total, taxa ou desconto no corpo)", async () => {
    const base = { chave: chave(), receber: "entrega", bairroId: centro, endereco: ENDERECO, cliente: CLIENTE };
    for (const adulterado of [
      { ...base, itens: [{ produtoId: prato.id, quantidade: 1, precoCentavos: 1 }] },
      { ...base, itens: [{ produtoId: prato.id, quantidade: 1, unitarioCentavos: 1 }] },
      { ...base, itens: [{ produtoId: prato.id, quantidade: 1 }], totalCentavos: 1 },
      { ...base, itens: [{ produtoId: prato.id, quantidade: 1 }], taxaEntregaCentavos: 0 },
      { ...base, itens: [{ produtoId: prato.id, quantidade: 1 }], descontoCentavos: 2000 },
      { ...base, itens: [{ produtoId: prato.id, quantidade: 1 }], endereco: { ...ENDERECO, taxaCentavos: 0 } },
      { ...base, itens: [{ produtoId: lanche.id, quantidade: 1, escolha: { tamanhoId: lanche.tamanhos[0]!.id, adicionais: [{ id: extras.itens[0]!.id, quantidade: 1, precoCentavos: 0 }] } }] },
    ]) {
      const e = await erroDe(revisarPedidoOnline(db, adulterado));
      expect(e.codigo, JSON.stringify(adulterado)).toBe("dados_invalidos");
    }
  });

  it("formato e limites conferidos no servidor: quantidade, carrinho vazio ou grande, chave, endereço", async () => {
    const casos: [Record<string, unknown>, RegExp][] = [
      [{ itens: [] }, /vazio/],
      [{ itens: Array.from({ length: 31 }, () => ({ produtoId: prato.id, quantidade: 1 })) }, /No máximo 30/],
      [{ itens: [{ produtoId: prato.id, quantidade: 0 }] }, /Quantidade de 1 a 20/],
      [{ itens: [{ produtoId: prato.id, quantidade: 21 }] }, /Quantidade de 1 a 20/],
      [{ itens: [{ produtoId: prato.id, quantidade: 1.5 }] }, /inteira/],
      [{ chave: "curta" }, /Chave/],
      [{ receber: "drone" }, /entrega ou retirada/],
      [{ endereco: { ...ENDERECO, rua: "R" } }, /Rua/],
      [{ endereco: { ...ENDERECO, numero: "12<script>" } }, /Número/],
      [{ endereco: { ...ENDERECO, cep: "123" } }, /CEP/],
      [{ endereco: { ...ENDERECO, referencia: "a\u0000b" } }, /caractere inválido/],
      [{ itens: [{ produtoId: prato.id, quantidade: 1, observacao: "x".repeat(141) }] }, /Observação/],
    ];
    for (const [extra, mensagem] of casos) {
      const e = await erroDe(revisar(extra));
      expect(e.codigo, JSON.stringify(extra).slice(0, 80)).toBe("dados_invalidos");
      expect(e.message).toMatch(mensagem);
    }
    // CEP é guardado no formato certo.
    expect((await revisar({ endereco: { ...ENDERECO, cep: "36010000" } })).endereco).toMatchObject({ cep: "36010-000", bairroId: centro });
  });

  it("escolha inválida não entra no total: o item volta com o problema (tamanho obrigatório, adicional de outro produto)", async () => {
    const r = await revisar({
      itens: [
        { produtoId: prato.id, quantidade: 1 },
        { produtoId: lanche.id, quantidade: 1 },
        { produtoId: prato.id, quantidade: 1, escolha: { adicionais: [{ id: extras.itens[0]!.id, quantidade: 1 }] } },
        { produtoId: 2_000_000_000, quantidade: 1 },
      ],
    });
    expect(r.itens.map((i) => i.problema)).toEqual([null, expect.stringMatching(/escolha o tamanho/), expect.stringMatching(/adicional não disponível/), "Este produto não está mais no cardápio."]);
    expect(r.itens[3]!.nome).toBe("Produto fora do cardápio");
    expect(r.subtotalCentavos).toBe(2400);
    expect(r.pronto).toBe(false);
    expect(r.impedimentos).toContain("Tire do carrinho o que não está disponível (ou troque a escolha).");
  });

  it("conta pura: frete grátis só na entrega, desconto nunca passa do total, centavos inteiros", () => {
    expect(contasDoPedidoOnline({ subtotalCentavos: 1000, receber: "entrega", taxaDoBairroCentavos: 500, freteGratisAcimaCentavos: 1000, pedidoMinimoCentavos: 0 })).toMatchObject({ taxaEntregaCentavos: 0, freteGratis: true, totalCentavos: 1000 });
    expect(contasDoPedidoOnline({ subtotalCentavos: 999, receber: "entrega", taxaDoBairroCentavos: 500, freteGratisAcimaCentavos: 1000, pedidoMinimoCentavos: 1500 })).toMatchObject({ taxaEntregaCentavos: 500, totalCentavos: 1499, faltaParaMinimoCentavos: 501 });
    expect(contasDoPedidoOnline({ subtotalCentavos: 1000, receber: "retirada", taxaDoBairroCentavos: 500, freteGratisAcimaCentavos: null, pedidoMinimoCentavos: 0, descontoCentavos: 5000 })).toMatchObject({ descontoCentavos: 1000, totalCentavos: 0 });
    expect(() => contasDoPedidoOnline({ subtotalCentavos: 10.5, receber: "retirada", taxaDoBairroCentavos: null, freteGratisAcimaCentavos: null, pedidoMinimoCentavos: 0 })).toThrow(/centavos inteiros/);
  });
});

describe("disponibilidade, área, horário e limite", () => {
  it("item esgotado (sem estoque) e item com 'acabou' não entram", async () => {
    const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
    const comFicha = await salvarProduto(db, gerente, { nome: nome("Bife"), categoriaId: cat, precoCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 12 });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: comFicha.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
    const r1 = await revisar({ itens: [{ produtoId: comFicha.id, quantidade: 1 }] });
    expect(r1.itens[0]).toMatchObject({ problema: "Acabou por hoje.", unitarioCentavos: null, totalCentavos: 0 });
    expect(r1.pronto).toBe(false);
    // O cardápio mostra como esgotado (sem o número de porções).
    const item = (await cardapioOnline(db)).itens.find((i) => i.id === comFicha.id)!;
    expect(item.situacao).toBe("esgotado");
    // A foto entrou em 23/12/2026 (ideia 27; H13 da 0051 revista): só a que o site pode mostrar, aqui nenhuma.
    // Os alergênicos entraram em 24/12/2026 (Clube, parte 5 da 0072, H11): só os códigos da ficha e se está conferida.
    expect(Object.keys(item).sort()).toEqual(["alergenicos", "categoria", "escolhas", "foto", "id", "nome", "precoCentavos", "situacao", "voltaAs"]);
    expect(item.foto).toBeNull();
    expect(item.alergenicos).toEqual({ conferido: false, contem: [], tracos: [], opcionais: [] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "300", local: "em_uso", valorCentavos: 1000 }] });
    expect((await revisar({ itens: [{ produtoId: comFicha.id, quantidade: 3 }] })).itens[0]!.problema).toBeNull();
    // "Acabou" da produção tira de todos os canais na hora.
    await marcarAcabou(db, cozinheira, { produtoId: comFicha.id });
    expect((await revisar({ itens: [{ produtoId: comFicha.id, quantidade: 1 }] })).itens[0]!.problema).toBe("Acabou por hoje.");
  });

  it("a revisão não conta o estoque: 1 a mais e 100 a mais respondem igual (H9; o número de porções não vaza)", async () => {
    const queijo = (await salvarIngrediente(db, gerente, { nome: nome("Queijo"), unidadeBase: "g", area: "cozinha" })).id;
    const p = await salvarProduto(db, gerente, { nome: nome("Queijo quente"), categoriaId: cat, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 5 });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: queijo, quantidade: "100" }] } });
    // 3 porções à venda.
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: queijo, quantidade: "300", local: "em_uso", valorCentavos: 1000 }] });
    const linhas = (total: number) => Array.from({ length: Math.ceil(total / 20) }, (_, k) => ({ produtoId: p.id, quantidade: Math.min(20, total - k * 20) }));
    const forma = (r: RevisaoDoPedidoOnline) => ({ problemas: [...new Set(r.itens.map((i) => i.problema))], impedimentos: r.impedimentos, pronto: r.pronto });
    const certo = forma(await revisar({ itens: linhas(3) }));
    const umAMais = forma(await revisar({ itens: linhas(4) }));
    const cemAMais = forma(await revisar({ itens: linhas(103) }));
    expect(umAMais).toEqual(certo);
    expect(cemAMais).toEqual(certo);
    expect(certo).toEqual({ problemas: [null], impedimentos: [], pronto: true });
  });

  it("produto desativado, de categoria desativada ou inexistente: a mesma frase, sem o nome; varrer ids não mostra o cadastro", async () => {
    const escondida = (await salvarCategoria(db, gerente, { nome: nome("Escondida") })).id;
    const daEscondida = await salvarProduto(db, gerente, { nome: nome("Interno da categoria"), categoriaId: escondida, precoCentavos: 1234, tipoProducaoId: chapa, tempoPreparoMin: 5 });
    await sql`UPDATE categoria SET ativo = false WHERE id = ${escondida}`.execute(db);
    const desativado = await salvarProduto(db, gerente, { nome: nome("Segredo desativado"), categoriaId: cat, precoCentavos: 999, tipoProducaoId: chapa, tempoPreparoMin: 5 });
    await sql`UPDATE produto SET ativo = false WHERE id = ${desativado.id}`.execute(db);
    const r = await revisar({ itens: [{ produtoId: daEscondida.id, quantidade: 1 }, { produtoId: desativado.id, quantidade: 1 }, { produtoId: 2_000_000_000, quantidade: 1 }] });
    for (const i of r.itens) expect(i).toMatchObject({ nome: "Produto fora do cardápio", problema: "Este produto não está mais no cardápio.", unitarioCentavos: null, totalCentavos: 0, detalhe: [] });
    expect(JSON.stringify(r)).not.toMatch(/Interno da categoria|Segredo desativado/);
    // Varredura: só voltam nomes de produtos que estão no cardápio online.
    const noCardapio = new Set((await cardapioOnline(db)).itens.map((i) => i.nome));
    const maior = (await sql<{ m: number }>`SELECT max(id)::int AS m FROM produto`.execute(db)).rows[0]!.m;
    for (let de = 1; de <= maior; de += 30) {
      const v = await revisar({ itens: Array.from({ length: Math.min(30, maior - de + 1) }, (_, k) => ({ produtoId: de + k, quantidade: 1 })) });
      for (const i of v.itens) if (i.nome !== "Produto fora do cardápio") expect(noCardapio.has(i.nome), i.nome).toBe(true);
    }
  });

  it("endereço fora da área: bairro desativado, de mentira ou sem bairro; sem rua e número", async () => {
    await salvarBairroDaLojaOnline(db, gerente, { id: distante, nome: `Distante ${sufixo}`, taxaCentavos: 1200, minutosEntrega: 40, ativo: false });
    try {
      for (const bairroId of [distante, 2_000_000_000]) {
        const r = await revisar({ bairroId });
        expect(r.pronto).toBe(false);
        expect(r.impedimentos).toContain("Ainda não entregamos neste endereço: o bairro está fora da nossa área de entrega.");
        expect(r).toMatchObject({ bairro: null, endereco: null, taxaEntregaCentavos: 0 });
      }
      // O bairro desativado sai da lista do cardápio.
      expect((await cardapioOnline(db)).bairros.map((b) => b.id)).not.toContain(distante);
      expect((await revisar({ bairroId: undefined })).impedimentos).toContain("Escolha o seu bairro.");
      expect((await revisar({ endereco: undefined })).impedimentos).toContain("Informe a rua e o número para a entrega.");
    } finally {
      await salvarBairroDaLojaOnline(db, gerente, { id: distante, nome: `Distante ${sufixo}`, taxaCentavos: 1200, minutosEntrega: 40, ativo: true });
    }
  });

  it("loja pausada, fechada no delivery ou sem a forma de receber: não fecha o pedido", async () => {
    await pausarVenda(db, gerente, { canal: "delivery", minutos: 30, motivo: "Chuva forte" });
    const pausada = await revisar();
    expect(pausada.pronto).toBe(false);
    expect(pausada.impedimentos[0]).toMatch(/^A loja online não está recebendo pedidos agora \(pausado/);
    expect((await cardapioOnline(db)).loja).toMatchObject({ aberta: false, texto: expect.stringMatching(/^Pausado/) });
    // A pausa do delivery não fecha o balcão: só a loja online.
    await abrirSempre(db);
    await sql`UPDATE horario_venda SET modo = 'fechado' WHERE canal = 'delivery' AND categoria_id IS NULL AND unidade_id = ${unidadeId}`.execute(db);
    const naoAbre = await sql<{ n: number }>`SELECT count(*)::int AS n FROM horario_venda WHERE canal = 'delivery' AND categoria_id IS NULL AND unidade_id = ${unidadeId}`.execute(db);
    if (naoAbre.rows[0]!.n === 0)
      await sql`INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo) SELECT ${unidadeId}, 'delivery', NULL, d, 'fechado' FROM generate_series(1, 7) d`.execute(db);
    const fechada = await revisar();
    expect(fechada.impedimentos[0]).toMatch(/^A loja online não está recebendo pedidos agora \(sem delivery hoje\)/);
    await abrirSempre(db);
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, aceitaEntrega: false });
    expect((await revisar()).impedimentos).toContain("A loja não está fazendo entregas agora. Escolha retirar na loja.");
    expect((await cardapioOnline(db)).bairros).toEqual([]);
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, aceitaRetirada: false });
    expect((await revisar({ receber: "retirada" })).impedimentos).toContain("A retirada na loja não está disponível agora. Escolha a entrega.");
  });

  it("pedido mínimo e limite de pedidos por faixa (cozinha cheia)", async () => {
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pedidoMinimoCentavos: 5000 });
    expect((await revisar()).impedimentos).toContain("O pedido mínimo é R$ 50,00 em produtos. Faltam R$ 2,00.");
    // O limite por faixa, num banco só deste teste: a faixa conta TODOS os pedidos do delivery da loja na faixa de agora, e
    // no banco de teste compartilhado os outros arquivos (em ordem sorteada) deixam ali quantos quiserem. Antes, com pedidos
    // de outros na faixa, a conferência "cancelado não conta" era pulada. Aqui a faixa começa vazia e tudo é conferido.
    await comBancoSoDoTeste(db, "cheia", async (bd) => {
      const ger = await atorDoCargo(bd, "gerente_geral");
      const u = ger.unidadeId!;
      const categoria = (await salvarCategoria(bd, ger, { nome: `Cheia ${sufixo}` })).id;
      const tipo = (await salvarTipoDeProducao(bd, ger, { nome: `Chapa cheia ${sufixo}`, area: "cozinha" })).id;
      const p = (await salvarProduto(bd, ger, { nome: nome("Prato"), categoriaId: categoria, precoCentavos: 2000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
      await salvarConfigDaLojaOnline(bd, ger, { ...REGRAS, limitePorFaixa: 2, faixaMinutos: 15 });
      const revisarAqui = () => revisarPedidoOnline(bd, { chave: chave(), receber: "retirada", cliente: CLIENTE, itens: [{ produtoId: p, quantidade: 1 }] });
      const cheia = (r: RevisaoDoPedidoOnline) => r.impedimentos.find((x) => x.startsWith("A cozinha está cheia agora."));
      const contar = async () => (await verLojaOnline(bd, ger)).pedidosNaFaixa;
      // Perto da virada da faixa (a contagem recomeça), espera a faixa nova: daqui até o fim leva poucos segundos.
      await longeDaViradaDaFaixa(bd, u, 15);
      expect(await contar()).toBe(0);
      expect(cheia(await revisarAqui())).toBeUndefined();
      // Dois pedidos do delivery nesta faixa (abertos agora, como o atendente faria; na E27, o pedido online pago).
      const novos: number[] = [];
      for (let i = 0; i < 2; i++)
        novos.push((await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${u}, 'retirada', 'delivery', ${ger.usuarioId}) RETURNING id`.execute(bd)).rows[0]!.id);
      expect(await contar()).toBe(2);
      expect(cheia(await revisarAqui())).toMatch(/Tente de novo a partir das \d\d:\d\d\.$/);
      expect((await cardapioOnline(bd)).loja.cheia).toBe(true);
      // Pedido cancelado não conta.
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${novos[0]!}, 'cancelado', ${ger.usuarioId})`.execute(bd);
      expect(await contar()).toBe(1);
      expect(cheia(await revisarAqui())).toBeUndefined();
      expect((await cardapioOnline(bd)).loja.cheia).toBe(false);
    });
    // O banco novo (uns 2 s) e, perto da virada da faixa, a espera da faixa nova (até 16 s).
  }, 60_000);

  it("estimativa pela fila: a entrega soma o tempo do bairro e o prazo a mais", async () => {
    const retirada = await revisar({ receber: "retirada" });
    const entrega = await revisar();
    const longe = await revisar({ bairroId: distante });
    const fim = (r: RevisaoDoPedidoOnline) => new Date(r.estimativa!.previstoPara).getTime();
    expect(retirada.estimativa?.texto).toMatch(/min$/);
    expect(fim(entrega) - fim(retirada)).toBeGreaterThanOrEqual(10 * 60_000);
    expect(fim(longe) - fim(entrega)).toBeGreaterThanOrEqual(20 * 60_000);
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, prazoExtraMin: 60 });
    expect(fim(await revisar({ receber: "retirada" })) - fim(retirada)).toBeGreaterThanOrEqual(55 * 60_000);
  });
});

describe("com o pagamento online desligado, nada chega à cozinha nem baixa estoque", () => {
  it("revisar e pagar não gravam pedido, rodada, ticket, reserva, movimento de estoque nem outbox; pagar é recusado", async () => {
    const contar = async () =>
      (
        await sql<Record<string, number>>`SELECT
          (SELECT count(*)::int FROM pedido) AS pedido,
          (SELECT count(*)::int FROM pedido_rodada) AS rodada,
          (SELECT count(*)::int FROM pedido_item) AS item,
          (SELECT count(*)::int FROM producao_ticket) AS ticket,
          (SELECT count(*)::int FROM estoque_movimento) AS movimento,
          (SELECT count(*)::int FROM estoque_reserva) AS reserva,
          (SELECT count(*)::int FROM outbox_evento) AS outbox`.execute(db)
      ).rows[0];
    const antes = await contar();
    const corpo = { chave: chave(), receber: "entrega", bairroId: centro, endereco: ENDERECO, cliente: CLIENTE, itens: [{ produtoId: prato.id, quantidade: 2 }] };
    expect((await revisarPedidoOnline(db, corpo)).pronto).toBe(true);
    // Sem provedor no ambiente, ou com o provedor mas a casa sem "Aceitar pagamento online": recusa sem gravar nada.
    const pagar = { ...corpo, chave: `${chave()}-pagar`, forma: "pix", totalVistoCentavos: 1 };
    const pix = new ProvedorPixSimulado(db);
    for (let i = 0; i < 3; i++) {
      expect((await erroDe(pagarPedidoOnline(db, pagar, { contaId: null }, null))).message).toMatch(/não está disponível/);
      const e = await erroDe(pagarPedidoOnline(db, pagar, { contaId: null }, pix));
      expect(e.codigo).toBe("conflito");
      expect(e.message).toMatch(/Pagamento online em breve/);
    }
    // Formato ruim no "pagar" também é recusado antes de tudo.
    expect((await erroDe(pagarPedidoOnline(db, { ...pagar, totalCentavos: 1 }, { contaId: null }, pix))).codigo).toBe("dados_invalidos");
    expect(await contar()).toEqual(antes);
  });

  it("pagar na entrega nasce desligado e o banco só deixa um sócio ligar (E29 parte 5, H60); o pagamento online começa desligado (a casa liga, E27)", async () => {
    expect((await configDaLojaOnline(db, unidadeId)).config).toMatchObject({ pagamentoOnline: false, pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 });
    // O gerente (não sócio) não liga nem pelo banco; o resto (o pagar na entrega pela tela dos sócios) está em entregas-na-entrega.teste.ts.
    await expect(
      sql`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, faixa_minutos, prazo_extra_min, por, pagar_na_entrega)
          VALUES (${unidadeId}, true, true, 0, 30, 0, ${gerenteNaoSocio.usuarioId}, true)`.execute(db),
    ).rejects.toThrow(/loja_online_config_na_entrega_socio/);
    expect((await configDaLojaOnline(db, unidadeId)).config).toMatchObject({ pagamentoOnline: false, pagarNaEntrega: false });
  });
});

describe("configuração na gestão (delivery.configurar)", () => {
  it("só sócios, administrador e gerente veem e mudam; recusa fica na auditoria", async () => {
    expect((await verLojaOnline(db, gerenteNaoSocio)).bairros.length).toBeGreaterThanOrEqual(2);
    for (const cargo of ["supervisor", "atendente", "caixa", "cozinheira", "financeiro", "motoboy", "contador"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await erroDe(verLojaOnline(db, a))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(salvarConfigDaLojaOnline(db, a, REGRAS))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(salvarBairroDaLojaOnline(db, a, { nome: "Qualquer", taxaCentavos: 1, minutosEntrega: 1 }))).codigo, cargo).toBe("sem_permissao");
    }
    expect((await erroDe(verLojaOnline(db, null))).codigo).toBe("nao_autenticado");
    const recusas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'delivery.configurar' AND resultado = 'recusado'`.execute(db);
    expect(recusas.rows[0]!.n).toBeGreaterThanOrEqual(21);
  });

  it("regras: cada mudança é uma linha nova com autor e hora; igual não grava; o banco não deixa apagar nem mudar", async () => {
    const linhas = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_online_config`.execute(db)).rows[0]!.n;
    const antes = await linhas();
    await salvarConfigDaLojaOnline(db, gerenteNaoSocio, REGRAS);
    expect(await linhas()).toBe(antes);
    const v = await salvarConfigDaLojaOnline(db, gerenteNaoSocio, { ...REGRAS, pedidoMinimoCentavos: 3000, freteGratisAcimaCentavos: 9000 });
    expect(await linhas()).toBe(antes + 1);
    expect(v.config).toMatchObject({ pedidoMinimoCentavos: 3000, freteGratisAcimaCentavos: 9000 });
    expect(v.ultimaMudanca?.por).toBe(gerenteNaoSocio.nome);
    const aud = await sql<{ detalhes: { antes: { pedidoMinimoCentavos: number }; depois: { pedidoMinimoCentavos: number } } }>`
      SELECT detalhes FROM auditoria WHERE acao = 'delivery.configurar' AND alvo_tipo = 'loja_online_config' AND resultado = 'permitido' ORDER BY id DESC LIMIT 1`.execute(db);
    expect(aud.rows[0]!.detalhes).toMatchObject({ antes: { pedidoMinimoCentavos: 0 }, depois: { pedidoMinimoCentavos: 3000 } });
    await expect(sql`UPDATE loja_online_config SET pedido_minimo_centavos = 0`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM loja_online_bairro_versao`.execute(db)).rejects.toThrow();
    // Regras inválidas.
    for (const [extra, msg] of [
      [{ aceitaEntrega: false, aceitaRetirada: false }, /use a pausa/],
      [{ faixaMinutos: 20 }, /15, 30 ou 60/],
      [{ pedidoMinimoCentavos: 10.5 }, /centavos inteiros/],
      [{ limitePorFaixa: 0 }, /1 a 500/],
      [{ prazoExtraMin: 181 }, /0 a 180/],
      // Pagar na entrega não muda por aqui (só os sócios, pela rota própria: E29 parte 5, H60).
      [{ pagarNaEntrega: true }, /formato|Unrecognized|inválid/i],
      [{ pagamentoOnline: "sim" }, /pagamento online/],
    ] as const) {
      const e = await erroDe(salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, ...extra }));
      expect(e.codigo).toBe("dados_invalidos");
      expect(e.message).toMatch(msg);
    }
  });

  it("bairros: nome repetido (sem acento) recusado; desativar é versão nova; outra unidade não existe", async () => {
    const e = await erroDe(salvarBairroDaLojaOnline(db, gerente, { nome: `  centro ${sufixo.toUpperCase()} `, taxaCentavos: 100, minutosEntrega: 5 }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toBe(`Já existe o bairro Centro ${sufixo} na área de entrega.`);
    const novo = await salvarBairroDaLojaOnline(db, gerente, { nome: `São   Pedro ${sufixo}`, taxaCentavos: 800, minutosEntrega: 25 });
    const b = novo.bairros.find((x) => x.nome === `São Pedro ${sufixo}`)!;
    expect(b).toMatchObject({ taxaCentavos: 800, minutosEntrega: 25, ativo: true, ultima: { por: gerente.nome } });
    const versoes = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_online_bairro_versao WHERE bairro_id = ${b.id}`.execute(db)).rows[0]!.n;
    await salvarBairroDaLojaOnline(db, gerente, { id: b.id, nome: b.nome, taxaCentavos: 800, minutosEntrega: 25 });
    expect(await versoes()).toBe(1);
    await salvarBairroDaLojaOnline(db, gerente, { id: b.id, nome: b.nome, taxaCentavos: 800, minutosEntrega: 25, ativo: false });
    expect(await versoes()).toBe(2);
    expect((await revisar({ bairroId: b.id })).impedimentos).toContain("Ainda não entregamos neste endereço: o bairro está fora da nossa área de entrega.");
    // Desativado, o nome fica livre para outro bairro.
    await salvarBairroDaLojaOnline(db, gerente, { nome: `Sao Pedro ${sufixo}`, taxaCentavos: 900, minutosEntrega: 25 });
    expect((await erroDe(salvarBairroDaLojaOnline(db, gerente, { id: 2_000_000_000, nome: "X y", taxaCentavos: 1, minutosEntrega: 1 }))).codigo).toBe("nao_encontrado");
    for (const [extra, msg] of [
      [{ taxaCentavos: 50_001 }, /Taxa de entrega/],
      [{ taxaCentavos: -1 }, /Taxa de entrega/],
      [{ minutosEntrega: 181 }, /0 a 180/],
      [{ nome: "A" }, /pelo menos 2/],
    ] as const) {
      const x = await erroDe(salvarBairroDaLojaOnline(db, gerente, { nome: nome("Bairro"), taxaCentavos: 100, minutosEntrega: 5, ...extra }));
      expect(x.codigo).toBe("dados_invalidos");
      expect(x.message).toMatch(msg);
    }
  });
});

describe("o que o público recebe", () => {
  it("cardápio: preço do delivery e nada interno (custo, estoque, ficha, tempo de preparo, funcionário)", async () => {
    const c = await cardapioOnline(db);
    const p = c.itens.find((i) => i.id === prato.id)!;
    expect(p).toMatchObject({ precoCentavos: 2400, situacao: "disponivel" });
    const l = c.itens.find((i) => i.id === lanche.id)!;
    expect(l.escolhas?.tamanhos.map((t) => t.acrescimoCentavos)).toEqual([0, 700]);
    expect(l.escolhas?.grupos[0]?.itens[0]?.precoCentavos).toBe(400);
    expect(c.bairros.find((b) => b.id === centro)).toEqual({ id: centro, nome: `Centro ${sufixo}`, taxaCentavos: 500, minutosEntrega: 15 });
    // Pelas CHAVES do JSON (o banco de teste é dividido com outros arquivos: um nome de produto ou categoria pode ter
    // "ficha" ou "últimas" e não é dado interno). Nome de funcionário: em lugar nenhum do texto.
    const chaves = new Set<string>();
    const juntar = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(juntar);
      else if (x && typeof x === "object")
        for (const [k, y] of Object.entries(x)) {
          chaves.add(k);
          juntar(y);
        }
    };
    juntar(c);
    // A foto (ideia 27; H13 da 0051 revista) só com a versão e o tamanho: nunca o id dela, quem enviou ou o resumo inteiro.
    for (const k of chaves) expect(k).not.toMatch(/custo|porcoes|estoque|ficha|tempoPreparo|fotoId|enviad|sha256|^por$|ultima|^ativo$|margem|usuario|unidade/i);
    for (const i of c.itens) if (i.foto) expect(Object.keys(i.foto).sort()).toEqual(["altura", "largura", "versao"]);
    expect(JSON.stringify(c)).not.toContain(gerente.nome);
    expect(c.loja).toMatchObject({ aberta: true, pagamentoOnline: false });
    // A revisão também não leva nome de quem configurou.
    expect(JSON.stringify(await revisar())).not.toContain(gerente.nome);
  });
});

describe("o caso 1 da revisão do PR 758 na loja online (cada adicional uma vez)", () => {
  it("mínimo 2 e só o Molho A ('até 2 vezes') à venda: a loja online não monta, o produto está esgotado", async () => {
    const p = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10, precoDeliveryCentavos: 2900 });
    expect((await cardapioOnline(db)).itens.find((i) => i.id === p.id)?.situacao).toBe("esgotado");
  });
});

describe("2ª revisão do PR 758: o lanche dos 2 molhos dentro de um combo, na loja online", () => {
  it("o combo e a opção à venda no cardápio, e a revisão do Pagar aceita", async () => {
    const lanche = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10, precoDeliveryCentavos: 2900 });
    const combo = await comboComOLanche(db, gerente, lanche.id, { categoriaId: cat, precoDeliveryCentavos: 3500 });
    const item = (await cardapioOnline(db)).itens.find((i) => i.id === combo.id)!;
    expect(item.situacao).toBe("disponivel");
    expect(item.escolhas?.combo?.[0]?.opcoes[0]?.vendavel).toBe(true);
    const r = await revisar({ itens: [{ produtoId: combo.id, quantidade: 1, escolha: combo.escolha }] });
    expect(r.itens[0]?.problema).toBeNull();
  });
});
