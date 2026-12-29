/**
 * API pública da loja online, parte 1 (E26, decisão 0051; RC-08; skill pagina-publica). Contra PostgreSQL real, só
 * dados fictícios: origem do POST, corpo grande e JSON quebrado, valor adulterado recusado, limite de requisições (por
 * carrinho, por IP e o teto geral), erro sem detalhe interno, nada interno na resposta e "pagar" recusado sem gravar.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { ProvedorCartaoSimulado, ProvedorPixSimulado, provedorCartaoDoAmbiente, provedorPixDoAmbiente, salvarBairroDaLojaOnline, salvarCategoria, salvarConfigDaLojaOnline, salvarProduto, salvarTipoDeProducao, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, conferenciaDoWorker, dadosPessoaisNaResposta, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as api from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
/** O worker (papel erp_worker): quem confirma a conferência pedida pelo cartão e pelo "Simular pagamento" (Portão 3, M2). */
let workerDb: Banco;
let gerente: Ator;
let produtoId: number;
let bairroId: number;
const BASE = "http://localhost:3001";
const sufixo = randomUUID().slice(0, 6);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // A loja roda no papel restrito dela (erp_loja, decisão 0059), com as permissões da implantação.
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  workerDb = await bancoDoPapel(db, "erp_worker");
  api.usarConferencia(() => conferenciaDoWorker(workerDb, { pix: new ProvedorPixSimulado(workerDb), cartao: new ProvedorCartaoSimulado(workerDb) }));
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `API da loja ${sufixo}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa API loja ${sufixo}`, area: "cozinha" })).id;
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato da API da loja ${sufixo}`, categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 2800, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro API ${sufixo}`, taxaCentavos: 650, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === `Bairro API ${sufixo}`)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 });
});
afterAll(async () => {
  api.usarConferencia(null);
  await workerDb.destroy();
  await lojaDb.destroy();
  await db.destroy();
});

function chamar(rota: (req: Request) => Promise<Response>, caminho: string, opcoes: { metodo?: string; corpo?: string; origem?: string | null; ip?: string; site?: string } = {}) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.origem !== null && metodo !== "GET") headers.origin = opcoes.origem ?? BASE;
  if (opcoes.site) headers["sec-fetch-site"] = opcoes.site;
  if (opcoes.corpo !== undefined) headers["content-type"] = "application/json";
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
  return rota(new Request(`${BASE}${caminho}`, { method: metodo, headers, body: opcoes.corpo }));
}
const pedido = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ chave: `api-${randomUUID()}`, receber: "entrega", bairroId, endereco: { rua: "Rua A", numero: "1" }, cliente: { nome: "Cliente API", telefone: "32999990000" }, itens: [{ produtoId, quantidade: 2 }], ...extra });

/** Todas as chaves de um JSON, em qualquer nível. */
function chavesDe(x: unknown, saida = new Set<string>()): Set<string> {
  if (Array.isArray(x)) x.forEach((y) => chavesDe(y, saida));
  else if (x && typeof x === "object")
    for (const [k, y] of Object.entries(x)) {
      saida.add(k);
      chavesDe(y, saida);
    }
  return saida;
}

describe("pagamento online pela API (E27, decisão 0057)", () => {
  const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
  beforeAll(() => salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true }));
  afterAll(() => salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false }));

  it("pagar: o pedido e o Pix, sem nada interno; repetir devolve o mesmo; o link só lê; o simulador paga pelo caminho de verdade", async () => {
    const corpo = pedido({ forma: "pix", totalVistoCentavos: 6250 });
    const r = await chamar(api.pedir, "/api/loja/pedir", { corpo });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const j = await r.json();
    expect(j.pedido).toMatchObject({ situacao: "aguardando_pagamento", totalCentavos: 6250, taxaEntregaCentavos: 650, simulacao: true });
    // O endereço da entrega (rua, número, complemento) aparece desde a resposta à H3 da decisão 0068 (17/12/2026): é o do
    // próprio pedido. O telefone, nunca.
    for (const k of chavesDe(j)) expect(k).not.toMatch(/^id$|pedidoId|txid|usuario|login|^por$|custo|estoque|reserva|conta|telefone|chave|referencia|cep|bairroId/i);
    expect(j.pedido.endereco).toEqual({ rua: "Rua A", numero: "1", complemento: null });
    // Repetir (clique duplo, recarregar): o mesmo pedido, com um link novo sorteado (a chave não revela o link).
    const de2 = await (await chamar(api.pedir, "/api/loja/pedir", { corpo })).json();
    expect(de2.acompanhar).not.toBe(j.acompanhar);
    expect(de2.pedido).toEqual(j.pedido);
    // O link: só leitura, sem o segredo certo nada.
    const ver = (segredo: string) => api.verPedido(new Request(`${BASE}/api/loja/pedido/${segredo}`, { headers: { host: "localhost:3001" } }), segredo);
    expect((await (await ver(j.acompanhar)).json()).situacao).toBe("aguardando_pagamento");
    expect((await ver("x".repeat(43))).status).toBe(404);
    expect((await ver("curto")).status).toBe(404);
    // Simular sem o Origin: 403. Com ele: o banco simulado paga, o aviso assinado libera.
    const simular = (origem?: string | null) =>
      api.simularPagamento(new Request(`${BASE}/api/loja/pedido/${j.acompanhar}/simular`, { method: "POST", headers: { host: "localhost:3001", ...(origem === null ? {} : { origin: origem ?? BASE }) } }), j.acompanhar);
    expect((await simular(null)).status).toBe(403);
    expect((await simular("https://outro-site.example")).status).toBe(403);
    expect((await (await simular()).json()).situacao).toBe("pago");
    expect((await (await ver(j.acompanhar)).json()).situacao).toBe("pago");
    expect((await simular()).status).toBe(409);
  });

  it("sem o simulador (produção sem provedor): o pagamento fica indisponível e simular não existe", async () => {
    api.usarPix(() => null);
    try {
      const c = await (await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET" })).json();
      expect(c.loja).toMatchObject({ pagamentoOnline: false, avisoPagamento: expect.stringContaining("Pagamento online em breve") });
      const r = await chamar(api.pedir, "/api/loja/pedir", { corpo: pedido({ forma: "pix", totalVistoCentavos: 6250 }) });
      expect(r.status).toBe(409);
      expect((await api.simularPagamento(new Request(`${BASE}/x`, { method: "POST", headers: { host: "localhost:3001", origin: BASE } }), "y".repeat(43))).status).toBe(404);
    } finally {
      api.usarPix((banco) => provedorPixDoAmbiente(banco).provedor);
    }
  });

  it("em produção, sem o IP de quem pede (CONFIAR_PROXY faltando), o Pagar fica indisponível e nada é gravado", async () => {
    const antes = { NODE_ENV: process.env.NODE_ENV, CONFIAR_PROXY: process.env.CONFIAR_PROXY };
    const erros: string[] = [];
    const original = console.error;
    console.error = (m: unknown) => void erros.push(String(m));
    Object.assign(process.env, { NODE_ENV: "production" });
    delete process.env.CONFIAR_PROXY;
    try {
      const corpo = pedido({ forma: "pix", totalVistoCentavos: 6250 });
      const r = await chamar(api.pedir, "/api/loja/pedir", { corpo, ip: "203.0.113.5" });
      expect(r.status).toBe(409);
      expect(await r.json()).toEqual({ erro: "conflito", mensagem: "O pagamento online não está disponível agora." });
      const chave = (JSON.parse(corpo) as { chave: string }).chave;
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n).toBe(0);
      // O log diz o motivo, sem dado pessoal (nem nome, nem telefone, nem IP).
      expect(erros.join("\n")).toMatch(/sem o IP de quem pede/);
      expect(erros.join("\n")).not.toMatch(/Cliente API|32999990000|203\.0\.113/);
    } finally {
      console.error = original;
      Object.assign(process.env, { NODE_ENV: antes.NODE_ENV });
      if (antes.CONFIAR_PROXY === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes.CONFIAR_PROXY;
    }
  });

  it("cartão (E27 parte 2): o cardápio oferece Pix e cartão; o token aprovado libera pela consulta; número de cartão é recusado (400) sem gravar nem ir ao log", async () => {
    const c = await (await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET" })).json();
    expect(c.loja).toMatchObject({ pagamentoOnline: true, formas: ["pix", "cartao"], cartaoPedeCodigo: false });
    const token = `SIMTOKA${"x".repeat(24)}`;
    const r = await chamar(api.pedir, "/api/loja/pedir", { corpo: pedido({ forma: "cartao", cartaoToken: token, totalVistoCentavos: 6250 }) });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.pedido).toMatchObject({ situacao: "pago", forma: "cartao", pix: null });
    // O endereço da entrega aparece desde a resposta à H3 da decisão 0068 (17/12/2026); o telefone, nunca.
    for (const k of chavesDe(j)) expect(k).not.toMatch(/^id$|pedidoId|txid|usuario|login|^por$|custo|estoque|reserva|conta|telefone|chave|token|referencia|cep|bairroId/i);
    expect(JSON.stringify(j)).not.toContain(token);
    // O número do cartão no lugar do token: 400, nada gravado e nada no log.
    const erros: string[] = [];
    const original = console.error;
    console.error = (m: unknown) => void erros.push(String(m));
    try {
      const corpo = pedido({ forma: "cartao", cartaoToken: "4111 1111 1111 1111", totalVistoCentavos: 6250 });
      const x = await chamar(api.pedir, "/api/loja/pedir", { corpo });
      expect(x.status).toBe(400);
      expect((await x.json()).mensagem).toMatch(/número do cartão nunca vem/);
      const chave = (JSON.parse(corpo) as { chave: string }).chave;
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n).toBe(0);
      expect(erros.join("\n")).not.toMatch(/4111/);
    } finally {
      console.error = original;
    }
    // Sem provedor de cartão no ambiente: o cardápio oferece só o Pix e o cartão é recusado (409).
    api.usarCartao(() => null);
    try {
      expect((await (await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET" })).json()).loja.formas).toEqual(["pix"]);
      expect((await chamar(api.pedir, "/api/loja/pedir", { corpo: pedido({ forma: "cartao", cartaoToken: token, totalVistoCentavos: 6250 }) })).status).toBe(409);
    } finally {
      api.usarCartao((banco) => provedorCartaoDoAmbiente(banco).provedor);
    }
  });

  it("valor adulterado: o total visto diferente é recusado (409) e nada é cobrado", async () => {
    const r = await chamar(api.pedir, "/api/loja/pedir", { corpo: pedido({ forma: "pix", totalVistoCentavos: 1 }) });
    expect(r.status).toBe(409);
    expect((await r.json()).mensagem).toBe("O total mudou para R$ 62,50. Confira o pedido e toque em Pagar de novo.");
  });
});

describe("API pública da loja online", () => {
  it("cardápio: sem cache, fora da busca, preço do delivery e nada interno", async () => {
    const r = await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET" });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    const texto = await r.text();
    const c = JSON.parse(texto);
    expect(c.itens.find((i: { id: number }) => i.id === produtoId)).toMatchObject({ precoCentavos: 2800 });
    expect(c.bairros.find((b: { id: number }) => b.id === bairroId)).toEqual({ id: bairroId, nome: `Bairro API ${sufixo}`, taxaCentavos: 650, minutosEntrega: 20 });
    for (const k of chavesDe(c)) expect(k).not.toMatch(/custo|estoque|saldo|porcoes|usuario|login|^por$|ultima|ficha|margem|tempoPreparo|unidade|^ip$/i);
    // Nome ou login de funcionário: valor por valor, não texto na resposta inteira (o cardápio traz nomes de outros arquivos).
    // A versão da foto (de produtos com foto de outros arquivos) é um pedaço do sha256: às vezes tem 11 dígitos seguidos.
    expect(dadosPessoaisNaResposta(c, { iguais: [gerente.nome, gerente.login], chavesDeHash: ["versao"] })).toEqual([]);
  });

  it("revisar: o servidor faz a conta (preço do delivery x 2 + taxa do bairro)", async () => {
    const r = await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido() });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const v = await r.json();
    expect(v).toMatchObject({ subtotalCentavos: 5600, taxaEntregaCentavos: 650, totalCentavos: 6250, podePagar: false, pronto: true });
    for (const k of chavesDe(v)) expect(k).not.toMatch(/custo|estoque|porcoes|usuario|login|^por$|unidade/i);
  });

  it("B3 (Portão 3, parte A): nome, endereço ou observação com caractere invisível ou de direção é recusado (400); emoji e acento passam", async () => {
    const ruins = [
      pedido({ cliente: { nome: "Ana \u202Eodigep\u202C \u200Bx", telefone: "32999990000" } }),
      pedido({ endereco: { rua: "Rua \u2066A\u2069", numero: "1" } }),
      pedido({ itens: [{ produtoId, quantidade: 2, observacao: "sem\u200Bcebola" }] }),
      pedido({ itens: [{ produtoId, quantidade: 2, observacao: "\uFEFFok\u00ADx" }] }),
    ];
    for (const corpo of ruins) {
      const r = await chamar(api.revisar, "/api/loja/revisar", { corpo });
      expect(r.status, corpo).toBe(400);
      expect((await r.json()).mensagem).toMatch(/caractere inválido/);
    }
    const bom = pedido({
      cliente: { nome: "José Conceição 👨‍👩‍👧", telefone: "32999990000" },
      endereco: { rua: "Rua São João", numero: "1", referencia: "Perto da 🏴󠁧󠁢󠁥󠁮󠁧󠁿 bandeira" },
      itens: [{ produtoId, quantidade: 2, observacao: "Sem cebola ❤️‍🔥 e\u0301" }],
    });
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: bom })).status).toBe(200);
  });

  it("valor adulterado no corpo é recusado (400), sem detalhe interno", async () => {
    for (const corpo of [pedido({ totalCentavos: 1 }), pedido({ itens: [{ produtoId, quantidade: 1, precoCentavos: 1 }] }), pedido({ taxaEntregaCentavos: 0 })]) {
      const r = await chamar(api.revisar, "/api/loja/revisar", { corpo });
      expect(r.status).toBe(400);
      const j = (await r.json()) as Record<string, unknown>;
      expect(Object.keys(j).sort()).toEqual(["erro", "mensagem"]);
      expect(j.erro).toBe("dados_invalidos");
    }
  });

  it("POST de outra origem, corpo grande e JSON quebrado são recusados antes de qualquer regra", async () => {
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido(), origem: "https://outro-site.example" })).status).toBe(403);
    expect((await chamar(api.pedir, "/api/loja/pedir", { corpo: pedido(), origem: "https://outro-site.example" })).status).toBe(403);
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: JSON.stringify({ x: "y".repeat(17 * 1024) }) })).status).toBe(400);
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: "{" })).status).toBe(400);
  });

  it("G4, item 18: o revisar também recusa o POST sem Origin e sem Sec-Fetch-Site, e o Sec-Fetch-Site de fora; o navegador da loja passa", async () => {
    const sem = await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido(), origem: null });
    expect(sem.status).toBe(403);
    expect(await sem.json()).toEqual({ erro: "sem_permissao", mensagem: "Requisição sem origem recusada." });
    for (const site of ["cross-site", "same-site", "none"]) {
      expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido(), origem: null, site })).status, site).toBe(403);
      expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido(), site })).status, `${site} com Origin`).toBe(403);
    }
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido() })).status).toBe(200);
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido(), site: "same-origin" })).status).toBe(200);
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido(), origem: null, site: "same-origin" })).status).toBe(200);
  });

  it("pagar com o pagamento online desligado na loja: recusado (409) com o aviso, cinco vezes seguidas, e nada é gravado", async () => {
    const contar = async () =>
      (await sql<{ n: string }>`SELECT (SELECT count(*) FROM pedido) + (SELECT count(*) FROM producao_ticket) + (SELECT count(*) FROM estoque_movimento) + (SELECT count(*) FROM outbox_evento) AS n`.execute(db)).rows[0]!.n;
    const antes = await contar();
    const corpo = pedido({ forma: "pix", totalVistoCentavos: 6250 });
    for (let i = 0; i < 5; i++) {
      const r = await chamar(api.pedir, "/api/loja/pedir", { corpo });
      expect(r.status).toBe(409);
      expect(await r.json()).toEqual({ erro: "conflito", mensagem: expect.stringContaining("Pagamento online em breve") });
    }
    expect(await contar()).toBe(antes);
  });

  it("limite por carrinho: passou de 40 revisões no minuto, 429", async () => {
    // Numa janela só do limite (minuto fixo, pelo relógio do banco), com um carrinho novo a cada tentativa.
    const [status, depois] = await naMesmaJanela(db, ["minuto"], async () => {
      const corpo = pedido();
      const st: number[] = [];
      for (let i = 0; i < api.LIMITES.revisar.carrinho + 1; i++) st.push((await chamar(api.revisar, "/api/loja/revisar", { corpo })).status);
      return [st, await (await chamar(api.revisar, "/api/loja/revisar", { corpo })).json()] as const;
    });
    expect(status.slice(0, -1).every((s) => s === 200)).toBe(true);
    expect(status.at(-1)).toBe(429);
    expect(depois).toEqual({ erro: "bloqueado", mensagem: expect.stringContaining("Espere um minuto") });
  });

  it("limite por IP (atrás do nosso proxy) e o teto geral de cada rota", async () => {
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const original = { ...api.LIMITES.cardapio };
    try {
      // Numa janela só do limite (minuto fixo, pelo relógio do banco), com IPs novos a cada tentativa.
      const [s, outroIp, geral] = await naMesmaJanela(db, ["minuto"], async () => {
        const ip = `10.26.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
        Object.assign(api.LIMITES.cardapio, original, { ip: 3 });
        const st: number[] = [];
        for (let i = 0; i < 4; i++) st.push((await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET", ip })).status);
        // Outro IP continua entrando.
        const outro = (await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET", ip: `10.99.${Math.floor(Math.random() * 250)}.1` })).status;
        // Teto geral: vale mesmo sem IP (todos juntos).
        api.LIMITES.cardapio.ip = original.ip;
        api.LIMITES.cardapio.todos = 1;
        return [st, outro, (await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET" })).status] as const;
      });
      expect(s).toEqual([200, 200, 200, 429]);
      expect(outroIp).toBe(200);
      expect(geral).toBe(429);
    } finally {
      Object.assign(api.LIMITES.cardapio, original);
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });

  it("IPv6 conta pela faixa /64: trocar o fim do endereço não escapa do limite", async () => {
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const original = api.LIMITES.cardapio.ip;
    try {
      api.LIMITES.cardapio.ip = 2;
      // Numa janela só do limite (minuto fixo, pelo relógio do banco), com uma faixa nova a cada tentativa.
      const [s, outraFaixa] = await naMesmaJanela(db, ["minuto"], async () => {
        const faixa = `2001:db8:${Math.floor(Math.random() * 60000).toString(16)}:26`;
        const st: number[] = [];
        for (const fim of ["::1", ":ffff::9", "::abcd"]) st.push((await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET", ip: `${faixa}${fim}` })).status);
        // Outra faixa /64 continua entrando.
        return [st, (await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET", ip: `${faixa.slice(0, -2)}27::1` })).status] as const;
      });
      expect(s).toEqual([200, 200, 429]);
      expect(outraFaixa).toBe(200);
    } finally {
      api.LIMITES.cardapio.ip = original;
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });

  it("pagar e revisar sem o cabeçalho Origin (e sem Sec-Fetch-Site) são recusados (403; o revisar desde o G4, item 18)", async () => {
    expect((await chamar(api.pedir, "/api/loja/pedir", { corpo: pedido(), origem: null })).status).toBe(403);
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: pedido(), origem: null })).status).toBe(403);
  });

  it("o mesmo carrinho com outra chave: a mesma conta, devolvida com a chave de quem pediu", async () => {
    const corpo = (chave: string) => JSON.stringify({ chave, receber: "retirada", itens: [{ produtoId, quantidade: 3 }] });
    const a = await (await chamar(api.revisar, "/api/loja/revisar", { corpo: corpo("cache-a-12345678") })).json();
    const b = await (await chamar(api.revisar, "/api/loja/revisar", { corpo: corpo("cache-b-12345678") })).json();
    expect(a.chave).toBe("cache-a-12345678");
    expect(b.chave).toBe("cache-b-12345678");
    expect({ ...b, chave: null }).toEqual({ ...a, chave: null });
    expect(b.totalCentavos).toBe(8400);
    // Chave inválida nunca vem da memória: o formato é conferido de novo.
    expect((await chamar(api.revisar, "/api/loja/revisar", { corpo: corpo("x") })).status).toBe(400);
  });

  it("o limite geral é contado por último: um IP sozinho não esgota o limite de todos", async () => {
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const original = { ...api.LIMITES.cardapio };
    try {
      api.LIMITES.cardapio.ip = 3;
      // A conta do fusível e a rajada na MESMA janela do minuto (pelo relógio do banco), com IPs novos a cada tentativa.
      const [s1, outroIp] = await naMesmaJanela(db, ["minuto"], async () => {
        const rodada = Math.floor(Math.random() * 200) + 20;
        // O fusível geral, contando o que já houve neste minuto, com folga só para 5 a mais.
        const geral = Number((await sql<{ c: number }>`SELECT coalesce(max(contagem), 0)::int AS c FROM limite_publico WHERE chave = 'loja:cardapio:todos' AND janela = date_trunc('minute', now())`.execute(db)).rows[0]!.c);
        api.LIMITES.cardapio.todos = geral + 5;
        const st: number[] = [];
        for (let i = 0; i < 10; i++) st.push((await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET", ip: `10.${rodada}.1.1` })).status);
        // O IP barrado não gastou o geral: outro IP ainda entra.
        return [st, (await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET", ip: `10.${rodada}.2.2` })).status] as const;
      });
      expect(s1).toEqual([200, 200, 200, 429, 429, 429, 429, 429, 429, 429]);
      expect(outroIp).toBe(200);
    } finally {
      Object.assign(api.LIMITES.cardapio, original);
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });

  it("erro inesperado: 500 com mensagem simples, sem o detalhe técnico", async () => {
    api.usarBanco(() => {
      throw new Error("senha do banco: segredo-interno");
    });
    const erro = console.error;
    console.error = () => undefined;
    try {
      const r = await chamar(api.verCardapio, "/api/loja/cardapio", { metodo: "GET" });
      expect(r.status).toBe(500);
      const texto = await r.text();
      expect(texto).not.toContain("segredo");
      expect(JSON.parse(texto)).toEqual({ erro: "interno", mensagem: "Algo deu errado. Tente de novo daqui a pouco." });
    } finally {
      console.error = erro;
      api.usarBanco(() => lojaDb);
    }
  });
});
