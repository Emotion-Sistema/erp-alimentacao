/**
 * O link de acompanhamento pela API da loja (E28 parte 1, decisão 0068; RC-08 critério 6). Contra PostgreSQL real, só
 * dados fictícios, com a loja no papel restrito dela (`erp_loja`). Cobre: a mesma resposta para todo "não achei" (código
 * errado, fora do formato, inventado e da conta apagada), sem cache e fora da busca; o limite por CÓDIGO e por IP; o
 * código nunca gravado no banco (nem na tabela de limites); e o "Acompanhar" da conta (só a própria conta, com Origin).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { CARRINHO_JA_VIROU_PEDIDO, PAGAR_REPETIDO_DIFERENTE, enviadorSimulado, resumoDaChaveDoCarrinho, resumoDoSegredo, salvarBairroDaLojaOnline, ProvedorCartaoSimulado, ProvedorPixSimulado, salvarCategoria, salvarConfigDaLojaOnline, salvarFicha, salvarIngrediente, salvarProduto, salvarTipoDeProducao, registrarEntrada, VERSAO_DO_ACEITE, type Ator } from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, conferenciaDoWorker, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import { ErroDeRegra } from "@erp/dominio";
import * as conta from "../src/servidor/conta";
import { respostaDeErro } from "../src/servidor/http";
import * as api from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
/** O worker (papel erp_worker): quem confirma a conferência pedida pelo cartão e pelo "Simular pagamento" (Portão 3, M2). */
let workerDb: Banco;
let gerente: Ator;
let produtoId: number;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const ipNovo = () => `10.28.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  workerDb = await bancoDoPapel(db, "erp_worker");
  api.usarConferencia(() => conferenciaDoWorker(workerDb, { pix: new ProvedorPixSimulado(workerDb), cartao: new ProvedorCartaoSimulado(workerDb) }));
  api.usarPix(() => new ProvedorPixSimulado(lojaDb));
  conta.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Acompanhar API ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa acompanhar API ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne acompanhar API ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato acompanhar API ${s}`, categoriaId: cat, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  api.usarConferencia(null);
  await workerDb.destroy();
  await lojaDb.destroy();
  await db.destroy();
});

function req(caminho: string, opcoes: { metodo?: string; corpo?: unknown; cookie?: string; origem?: string | null; ip?: string } = {}) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.origem !== null && metodo !== "GET") headers.origin = opcoes.origem ?? BASE;
  if (opcoes.corpo !== undefined) headers["content-type"] = "application/json";
  return new Request(`${BASE}${caminho}`, { method: metodo, headers, body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo) });
}
const ver = (segredo: string, ip?: string) => api.verPedido(req(`/api/loja/pedido/${segredo}`, { metodo: "GET", ip }), segredo);
const agir = (acao: string, opcoes: Parameters<typeof req>[1] = {}) => conta.agirNaConta(req(`/api/loja/conta/${acao}`, opcoes), { params: Promise.resolve({ acao }) });
/** Liga o atrás-do-proxy (o IP do cabeçalho vale) só durante `fn`. */
async function atrasDoProxy<T>(fn: () => Promise<T>): Promise<T> {
  const antes = process.env.CONFIAR_PROXY;
  process.env.CONFIAR_PROXY = "1";
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.CONFIAR_PROXY;
    else process.env.CONFIAR_PROXY = antes;
  }
}
/** Com os limites do link trocados só durante `fn`. */
async function comLimites<T>(l: Partial<(typeof api.LIMITES)["pedido"]>, fn: () => Promise<T>, rota: "pedido" | "carrinhoDoPedido" = "pedido"): Promise<T> {
  const original = { ...api.LIMITES[rota] };
  Object.assign(api.LIMITES[rota], l);
  try {
    return await fn();
  } finally {
    Object.assign(api.LIMITES[rota], original);
  }
}

/** O "Pagar" pela API (com a chave do carrinho dada, para repetir). */
/** Um telefone por carrinho: o "Pagar" repetido da mesma chave manda o MESMO corpo (Portão 3, M5). */
const telefones = new Map<string, string>();
const pedirPelaApi = (chave: string, cookie?: string) => {
  if (!telefones.has(chave)) telefones.set(chave, telefone());
  const corpo = { chave, receber: "retirada", itens: [{ produtoId, quantidade: 1 }], cliente: { nome: "Elisa Teste", telefone: telefones.get(chave)! }, forma: "pix", totalVistoCentavos: 3000 };
  return atrasDoProxy(() => api.pedir(new Request(`${BASE}/api/loja/pedir`, { method: "POST", headers: { host: "localhost:3001", origin: BASE, "content-type": "application/json", "x-forwarded-for": ipNovo(), ...(cookie ? { cookie } : {}) }, body: JSON.stringify(corpo) })));
};
/** Paga pela API e o banco simulado confirma: o segredo do link. */
async function pedidoPago(cookie?: string, chave = `acomp-api-${randomUUID()}`): Promise<string> {
  const r = await pedirPelaApi(chave, cookie);
  expect(r.status).toBe(200);
  const { acompanhar } = (await r.json()) as { acompanhar: string };
  const sim = await api.simularPagamento(req(`/api/loja/pedido/${acompanhar}/simular`, { corpo: {} }), acompanhar);
  expect((await sim.json()).situacao).toBe("pago");
  return acompanhar;
}
async function entrarPelaApi(): Promise<string> {
  const email = `acomp.api.${s}.${randomUUID().slice(0, 4)}@exemplo.com`;
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Fábio Conta", telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}

describe("o link de acompanhamento pela API (E28, decisão 0068)", () => {
  it("o link certo: sem cache, fora da busca, com as etapas; todo 'não achei' tem a MESMA resposta (não revela se o pedido existe)", async () => {
    const segredo = await pedidoPago();
    const r = await ver(segredo);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    const j = await r.json();
    expect(j).toMatchObject({ situacao: "pago", nome: "Elisa", bairro: null, acompanhamento: { etapa: "recebido" } });
    // A conta apagada: o link do pedido dela deixa de valer.
    const cookie = await entrarPelaApi();
    const daConta = await pedidoPago(cookie);
    expect((await ver(daConta)).status).toBe(200);
    expect((await agir("apagar", { corpo: { confirmar: true }, cookie })).status).toBe(200);
    const respostas: { status: number; corpo: string }[] = [];
    for (const errado of [randomBytes(32).toString("base64url"), segredo.slice(0, -2) + "zz", "curto", "x".repeat(200), "%00", daConta]) {
      const e = await ver(errado);
      respostas.push({ status: e.status, corpo: await e.text() });
    }
    expect(new Set(respostas.map((x) => JSON.stringify(x))).size).toBe(1);
    expect(respostas[0]).toEqual({ status: 404, corpo: JSON.stringify({ erro: "nao_encontrado", mensagem: api.PEDIDO_NAO_ENCONTRADO }) });
  });

  it("limite por CÓDIGO: o mesmo link passa do teto e recebe 429 (mesmo de IPs diferentes); outro link continua; o código não vai para o banco", async () => {
    // Cada rajada numa janela só do limite (minuto fixo, pelo relógio do banco), com pedidos novos: atravessando a
    // virada, a contagem recomeçava e o 429 esperado virava 200.
    const usados: string[] = [];
    await naMesmaJanela(db, ["minuto"], async () => {
      const a = await pedidoPago();
      const b = await pedidoPago();
      usados.push(a, b);
      await atrasDoProxy(() =>
        comLimites({ link: 3 }, async () => {
          const s1: number[] = [];
          // Cada leitura de um IP diferente: só o limite por código segura.
          for (let i = 0; i < 4; i++) s1.push((await ver(a, ipNovo())).status);
          expect(s1).toEqual([200, 200, 200, 429]);
          expect(await (await ver(a, ipNovo())).json()).toEqual({ erro: "bloqueado", mensagem: expect.stringContaining("Espere um minuto") });
          expect((await ver(b, ipNovo())).status).toBe(200);
        }),
      );
    });
    // Sem o IP (fora do proxy) o limite por código vale do mesmo jeito.
    await naMesmaJanela(db, ["minuto"], async () => {
      const c = await pedidoPago();
      usados.push(c);
      await comLimites({ link: 2 }, async () => {
        expect([(await ver(c)).status, (await ver(c)).status, (await ver(c)).status]).toEqual([200, 200, 429]);
      });
    });
    // Na tabela dos limites, só um resumo (nunca o código).
    for (const segredo of usados) expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_publico WHERE chave LIKE ${`%${segredo}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("limite por IP: quem tenta adivinhar códigos (todos errados) para no teto do IP; outro IP continua", async () => {
    const certo = await pedidoPago();
    await naMesmaJanela(db, ["minuto"], () => atrasDoProxy(() =>
      comLimites({ ip: 3 }, async () => {
        const ip = ipNovo();
        const s1: number[] = [];
        for (let i = 0; i < 5; i++) s1.push((await ver(randomBytes(32).toString("base64url"), ip)).status);
        expect(s1).toEqual([404, 404, 404, 429, 429]);
        // Barrado, nem o código certo passa por este IP neste minuto; de outro IP, sim.
        expect((await ver(certo, ip)).status).toBe(429);
        expect((await ver(certo, ipNovo())).status).toBe(200);
      }),
    ));
  });

  it("'Pagar' repetido depois que o link do pedido deixou de valer (conta apagada): 409 com a frase do carrinho que já virou pedido, sem link novo", async () => {
    const cookie = await entrarPelaApi();
    const chave = `acomp-api-repetido-${randomUUID()}`;
    await pedidoPago(cookie, chave);
    expect((await agir("apagar", { corpo: { confirmar: true }, cookie })).status).toBe(200);
    const links = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n;
    const antes = await links();
    const r = await pedirPelaApi(chave);
    expect(r.status).toBe(409);
    // A loja reconhece pelo motivo (lista fechada), nunca pelo texto.
    expect(await r.json()).toEqual({ erro: "conflito", mensagem: CARRINHO_JA_VIROU_PEDIDO, motivo: "carrinho_encerrado" });
    expect(await links()).toBe(antes);
  });

  it("conta: 'Acompanhar' dá um link novo só para pedido da própria conta; sem Origin, 403; outra conta, 404; sem conta, 401", async () => {
    const eu = await entrarPelaApi();
    const outra = await entrarPelaApi();
    await pedidoPago(eu);
    const minha = (await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie: eu }))).json()).conta;
    expect(minha.pedidos).toHaveLength(1);
    expect(Object.keys(minha.pedidos[0]).sort()).toEqual(["em", "receber", "ref", "texto", "totalCentavos"]);
    const ref = minha.pedidos[0].ref as number;
    expect((await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie: outra }))).json()).conta.pedidos).toEqual([]);
    expect((await agir("acompanhar", { corpo: { ref }, cookie: eu, origem: null })).status).toBe(403);
    expect((await agir("acompanhar", { corpo: { ref }, cookie: eu, origem: "https://outro-site.example" })).status).toBe(403);
    expect((await agir("acompanhar", { corpo: { ref }, cookie: outra })).status).toBe(404);
    expect((await agir("acompanhar", { corpo: { ref } })).status).toBe(401);
    const r = await agir("acompanhar", { corpo: { ref }, cookie: eu });
    expect(r.status).toBe(200);
    const { acompanhar } = (await r.json()) as { acompanhar: string };
    expect((await (await ver(acompanhar)).json()).acompanhamento.etapa).toBe("recebido");
  });
});

describe("o endereço do pedido da conta só para a conta dona (decisão 0068, resposta de 18/12/2026)", () => {
  it("pedido de entrega feito COM conta: sem cookie, com o cookie de outra conta ou depois do 'Sair': só o bairro; com o cookie da dona: rua e número; convidado: o endereço para quem tem o link", async () => {
    const bairro = `Bairro API endereço ${s}`;
    const bairroId = (await salvarBairroDaLojaOnline(db, gerente, { nome: bairro, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === bairro)!.id;
    const endereco = { rua: "Rua Escondida da Conta", numero: "4040", complemento: "Bloco Z" };
    const entregaPelaApi = async (cookie?: string) => {
      const corpo = { chave: `acomp-api-end-${randomUUID()}`, receber: "entrega", bairroId, endereco, itens: [{ produtoId, quantidade: 1 }], cliente: { nome: "Elisa Teste", telefone: telefone() }, forma: "pix", totalVistoCentavos: 3500 };
      const r = await atrasDoProxy(() =>
        api.pedir(new Request(`${BASE}/api/loja/pedir`, { method: "POST", headers: { host: "localhost:3001", origin: BASE, "content-type": "application/json", "x-forwarded-for": ipNovo(), ...(cookie ? { cookie } : {}) }, body: JSON.stringify(corpo) })),
      );
      expect(r.status).toBe(200);
      return (await r.json()) as { acompanhar: string; pedido: { endereco: unknown } };
    };
    const comCookie = (segredo: string, cookie?: string) => api.verPedido(req(`/api/loja/pedido/${segredo}`, { metodo: "GET", cookie }), segredo);
    const dona = await entrarPelaApi();
    const outra = await entrarPelaApi();
    const pedido = await entregaPelaApi(dona);
    // A resposta do "Pagar" (com o cookie da dona) já leva o endereço.
    expect(pedido.pedido.endereco).toEqual(endereco);
    const daDona = await (await comCookie(pedido.acompanhar, dona)).json();
    expect(daDona).toMatchObject({ endereco, bairro, logado: true });
    for (const cookie of [undefined, outra, "erp_cliente=" + "x".repeat(43)]) {
      const r = await comCookie(pedido.acompanhar, cookie);
      expect(r.status).toBe(200);
      const texto = await r.text();
      expect(JSON.parse(texto)).toMatchObject({ endereco: null, bairro, logado: true });
      for (const proibido of [endereco.rua, endereco.numero, endereco.complemento]) expect(texto, proibido).not.toContain(proibido);
    }
    // A dona sai deste aparelho: o mesmo cookie (o "Voltar" ou o histórico do navegador) não mostra mais a rua.
    expect((await agir("sair", { corpo: {}, cookie: dona })).status).toBe(200);
    expect(await (await comCookie(pedido.acompanhar, dona)).json()).toMatchObject({ endereco: null, bairro });
    // O "Simular pagamento" também segue a regra (sem a conta dona: o bairro).
    const outroPedido = await entregaPelaApi(outra);
    const sim = await api.simularPagamento(req(`/api/loja/pedido/${outroPedido.acompanhar}/simular`, { corpo: {}, cookie: outra }), outroPedido.acompanhar);
    expect(await sim.json()).toMatchObject({ situacao: "pago", endereco });
    const outroPedido2 = await entregaPelaApi(outra);
    const sim2 = await api.simularPagamento(req(`/api/loja/pedido/${outroPedido2.acompanhar}/simular`, { corpo: {} }), outroPedido2.acompanhar);
    expect(await sim2.json()).toMatchObject({ situacao: "pago", endereco: null, bairro });
    // Pedido de convidado: o endereço para quem tem o link, com ou sem conta.
    const convidado = await entregaPelaApi();
    for (const cookie of [undefined, outra]) expect(await (await comCookie(convidado.acompanhar, cookie)).json()).toMatchObject({ endereco, logado: false });
    // Nenhum Pix fica aberto (a conferência do worker em outro arquivo trata 20 por volta, do mais antigo).
    for (const x of [pedido, convidado]) expect((await (await api.simularPagamento(req(`/api/loja/pedido/${x.acompanhar}/simular`, { corpo: {} }), x.acompanhar)).json()).situacao).toBe("pago");
  });
});

describe("a senha do dia no Acompanhe (decisão 0066, H130 a H137; migração 0142)", () => {
  it("retirada: sem senha antes de pagar; depois do pagamento confirmado (pelo worker), a senha do banco; entrega: nunca", async () => {
    // Retirada: o "Pagar" pela API e o "Simular pagamento", que pede a conferência ao worker (a loja não confirma).
    const r = await pedirPelaApi(`acomp-api-senha-${randomUUID()}`);
    expect(r.status).toBe(200);
    const { acompanhar, pedido } = (await r.json()) as { acompanhar: string; pedido: { senha: string | null; situacao: string } };
    expect(pedido).toMatchObject({ situacao: "aguardando_pagamento", senha: null });
    expect(await (await ver(acompanhar)).json()).toMatchObject({ situacao: "aguardando_pagamento", senha: null });
    const sim = await api.simularPagamento(req(`/api/loja/pedido/${acompanhar}/simular`, { corpo: {} }), acompanhar);
    const pago = (await sim.json()) as { situacao: string; senha: string | null };
    expect(pago.situacao).toBe("pago");
    const doBanco = (
      await sql<{ numero: number }>`SELECT s.numero FROM pedido_senha s JOIN loja_pedido o ON o.pedido_id = s.pedido_id JOIN loja_pedido_link l ON l.loja_pedido_id = o.id
        WHERE l.resumo = ${resumoDoSegredo(acompanhar)}`.execute(db)
    ).rows;
    expect(doBanco).toHaveLength(1);
    const texto = doBanco[0]!.numero < 1000 ? String(doBanco[0]!.numero).padStart(3, "0") : String(doBanco[0]!.numero);
    expect(pago.senha).toBe(texto);
    expect(await (await ver(acompanhar)).json()).toMatchObject({ situacao: "pago", senha: texto, receber: "retirada" });
    // Entrega: paga e na cozinha, sem senha (o delivery não entra na TV nem é chamado por senha).
    const bairro = `Bairro API senha ${s}`;
    const bairroId = (await salvarBairroDaLojaOnline(db, gerente, { nome: bairro, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === bairro)!.id;
    const corpo = { chave: `acomp-api-senha-e-${randomUUID()}`, receber: "entrega", bairroId, endereco: { rua: "Rua da Senha", numero: "7" }, itens: [{ produtoId, quantidade: 1 }], cliente: { nome: "Elisa Teste", telefone: telefone() }, forma: "pix", totalVistoCentavos: 3500 };
    const e = await atrasDoProxy(() =>
      api.pedir(new Request(`${BASE}/api/loja/pedir`, { method: "POST", headers: { host: "localhost:3001", origin: BASE, "content-type": "application/json", "x-forwarded-for": ipNovo() }, body: JSON.stringify(corpo) })),
    );
    expect(e.status).toBe(200);
    const entrega = ((await e.json()) as { acompanhar: string }).acompanhar;
    expect((await (await api.simularPagamento(req(`/api/loja/pedido/${entrega}/simular`, { corpo: {} }), entrega)).json()).situacao).toBe("pago");
    expect(await (await ver(entrega)).json()).toMatchObject({ situacao: "pago", senha: null, receber: "entrega" });
  });
});

describe("a borda da loja só deixa sair o motivo da lista fechada (3ª rodada da revisão do PR 344, item 1)", () => {
  const corpo = async (e: ErroDeRegra) => {
    const r = respostaDeErro(e);
    return { status: r.status, corpo: await r.json() };
  };
  it("motivo fora da lista e outro campo junto: nenhum dos dois sai; só o erro e a mensagem", async () => {
    expect(await corpo(new ErroDeRegra("conflito", "Não deu.", { motivo: "outro_motivo", cpf: "123.456.789-00", contaId: 7 }))).toEqual({
      status: 409,
      corpo: { erro: "conflito", mensagem: "Não deu." },
    });
    // Dados sem motivo nenhum também não saem.
    expect(await corpo(new ErroDeRegra("dados_invalidos", "Formato.", { pessoa: { id: 3, nome: "Fulano" } }))).toEqual({
      status: 400,
      corpo: { erro: "dados_invalidos", mensagem: "Formato." },
    });
  });
  it("o motivo da lista sai, e só ele (o resto dos dados fica)", async () => {
    expect(await corpo(new ErroDeRegra("conflito", "Este carrinho já virou um pedido.", { motivo: "carrinho_encerrado", pedidoId: 42 }))).toEqual({
      status: 409,
      corpo: { erro: "conflito", mensagem: "Este carrinho já virou um pedido.", motivo: "carrinho_encerrado" },
    });
  });
});

describe("o 'Pagar' e o link dizem se o pedido é de uma conta (3ª rodada do PR 344, item 3; PR 353, item 5a)", () => {
  it("convidado: nada de conta; com o cookie (mesmo com nome e telefone de convidado na tela): o pedido é da conta e o Pagar veio com ela; repetir SEM o cookie não diz que veio com ela", async () => {
    const chave = `acomp-api-logado-${randomUUID()}`;
    const convidado = await (await pedirPelaApi(`acomp-api-conv-${randomUUID()}`)).json();
    expect([convidado.logado, convidado.pedido.logado]).toEqual([false, false]);
    const cookie = await entrarPelaApi();
    const daConta = await (await pedirPelaApi(chave, cookie)).json();
    expect([daConta.logado, daConta.pedido.logado]).toEqual([true, true]);
    // Repetir a mesma chave e o mesmo corpo COM o cookie: o mesmo pedido da conta.
    const repetido = await (await pedirPelaApi(chave, cookie)).json();
    expect([repetido.logado, repetido.pedido.logado]).toEqual([true, true]);
    // Sem o cookie (outro aparelho com a chave, ou depois do "Sair"), a mesma chave e o mesmo corpo não bastam (Portão 3, M5):
    // 409 sem nenhum dado do pedido (nem o link, nem o nome, nem que é de uma conta).
    const semCookie = await pedirPelaApi(chave);
    expect(semCookie.status).toBe(409);
    expect(await semCookie.json()).toEqual({ erro: "conflito", mensagem: PAGAR_REPETIDO_DIFERENTE });
    // O link (sem cookie) também diz: o pedido é de uma conta.
    expect((await (await ver(daConta.acompanhar)).json()).logado).toBe(true);
    expect((await (await ver(convidado.acompanhar)).json()).logado).toBe(false);
  });

  it("'este pedido é o do meu carrinho?': só responde a quem já tem o resumo da chave, por qualquer link; nada a quem só tem o link", async () => {
    const pagar = async () => {
      const cookie = await entrarPelaApi();
      const chave = `acomp-api-carrinho-${randomUUID()}`;
      return { cookie, segredo: await pedidoPago(cookie, chave), resumo: resumoDaChaveDoCarrinho(chave) };
    };
    const a = await pagar();
    const b = await pagar();
    const perguntar = (segredo: string, corpo: unknown, origem = BASE) => api.carrinhoDoPedido(req(`/api/loja/pedido/${segredo}/carrinho`, { corpo, origem }), segredo);
    expect(await (await perguntar(a.segredo, { carrinhos: [b.resumo, a.resumo] })).json()).toEqual({ carrinho: a.resumo });
    // De outro carrinho: não, sem dizer qual é.
    expect(await (await perguntar(a.segredo, { carrinhos: [b.resumo] })).json()).toEqual({ carrinho: null });
    // O outro link do mesmo pedido (o de "Seus pedidos") responde igual.
    const ref = (await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie: a.cookie }))).json()).conta.pedidos[0].ref as number;
    const novo = (await (await agir("acompanhar", { corpo: { ref }, cookie: a.cookie })).json()).acompanhar as string;
    expect(novo).not.toBe(a.segredo);
    expect(await (await perguntar(novo, { carrinhos: [a.resumo] })).json()).toEqual({ carrinho: a.resumo });
    // Link que não existe: 404. Corpo fora do formato (a chave em vez do resumo, vazio, resumos demais): 400. Outra origem: 403.
    expect((await perguntar("x".repeat(43), { carrinhos: [a.resumo] })).status).toBe(404);
    for (const corpo of [{}, { carrinhos: [] }, { carrinhos: ["c-chave-do-carrinho"] }, { carrinhos: Array(11).fill(a.resumo) }, { carrinhos: [a.resumo], outro: 1 }])
      expect((await perguntar(a.segredo, corpo)).status, JSON.stringify(corpo)).toBe(400);
    expect((await perguntar(a.segredo, { carrinhos: [a.resumo] }, "https://outro.exemplo")).status).toBe(403);
  });

  it("a pergunta do carrinho tem limite por minuto: por link (de qualquer IP) e por IP; os outros seguem", async () => {
    const a = await pedidoPago();
    const b = await pedidoPago();
    const corpo = { carrinhos: [resumoDaChaveDoCarrinho("chave-de-outro-carrinho-qualquer")] };
    const perguntar = async (segredo: string, ip: string) => (await api.carrinhoDoPedido(req(`/api/loja/pedido/${segredo}/carrinho`, { corpo, ip }), segredo)).status;
    const varias = async (n: number, f: () => Promise<number>) => {
      const st: number[] = [];
      for (let i = 0; i < n; i++) st.push(await f());
      return st;
    };
    await naMesmaJanela(db, ["minuto"], () => atrasDoProxy(() =>
      comLimites({ ip: 1000, link: 3 }, async () => {
        expect(await varias(4, () => perguntar(a, ipNovo()))).toEqual([200, 200, 200, 429]);
        expect(await perguntar(b, ipNovo())).toBe(200);
      }, "carrinhoDoPedido"),
    ));
    const c = await pedidoPago();
    await naMesmaJanela(db, ["minuto"], () => atrasDoProxy(() =>
      comLimites({ ip: 3, link: 1000 }, async () => {
        const ip = ipNovo();
        expect(await varias(4, () => perguntar(c, ip))).toEqual([200, 200, 200, 429]);
        expect(await perguntar(c, ipNovo())).toBe(200);
      }, "carrinhoDoPedido"),
    ));
  });
});
