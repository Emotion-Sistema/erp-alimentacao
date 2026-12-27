/**
 * As rotas do totem (PR T2a; skill pagina-publica), contra o PostgreSQL de verdade e no papel de verdade do totem
 * (`erp_totem`). Cobre: o pareamento pela rota (o cookie `__Host-erp_totem`, HttpOnly, Secure, SameSite=Strict; sem IP,
 * recusado), TODA rota recusando sem cookie, com token inventado, com o totem revogado e de outra unidade, a origem do POST,
 * o corpo grande, o caminho inteiro (cardápio, revisar, pagar com o QR, situação, cancelar), o limite por aparelho e o erro
 * sem detalhe interno. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  conectarContaAoTotem,
  CONTA_SAIU_DO_TOTEM,
  contaDaSessao,
  NADA_PARA_CONFIRMAR,
  enviadorSimulado,
  entrarComCodigo,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  VERSAO_DO_ACEITE,
  registrarEntrada,
  revogarTotem,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  zerarRecusasDoTotem,
  type Ator,
} from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, dadosPessoaisNaResposta, nomesDoCadastro, nomesELoginsDaEquipe, prepararDados, procurarNaResposta, telefoneDeTeste, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import * as api from "../servidor/rotas";

let db: Banco;
let totemDb: Banco;
let gerente: Ator;
let prato: number;
const BASE = "http://totem.local";
const sufixo = randomUUID().slice(0, 6);
let ips = 0;
const ambiente = { ...process.env };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  totemDb = await bancoDoTotem(db);
  api.usarBanco(() => totemDb);
  api.usarPix((b) => new ProvedorPixSimulado(b));
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Rotas do totem ${sufixo}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa rotas totem ${sufixo}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne rotas totem ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: `Prato rotas totem ${sufixo}`, categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 2900, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  process.env.CONFIAR_PROXY = "1";
});
afterEach(() => {
  delete process.env.ERP_TOTEM_UNIDADE;
});
afterAll(async () => {
  // O teto de códigos por pessoa por hora (H37) é do teste do pareamento (totens.teste.ts): os códigos deste arquivo não contam.
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  process.env = ambiente;
  await totemDb.destroy();
  await db.destroy();
});

type Opcoes = { metodo?: "GET" | "POST"; corpo?: unknown; token?: string | null; origem?: string | null; ip?: string };
function req(caminho: string, o: Opcoes = {}): Request {
  const h: Record<string, string> = { host: "totem.local", "x-forwarded-for": o.ip ?? `10.88.0.${(ips++ % 250) + 1}` };
  if (o.token) h.cookie = `__Host-erp_totem=${o.token}`;
  if (o.metodo === "POST" && o.origem !== null) h.origin = o.origem ?? BASE;
  if (o.corpo !== undefined) h["content-type"] = "application/json";
  return new Request(`${BASE}/api/totem/${caminho}`, { method: o.metodo ?? "GET", headers: h, body: o.corpo === undefined ? undefined : typeof o.corpo === "string" ? o.corpo : JSON.stringify(o.corpo) });
}
const dados = async (r: Response) => (await r.json()) as Record<string, unknown>;

/** Cadastra pela gestão e pareia PELA ROTA: devolve o token tirado do cookie da resposta. */
async function parearPelaRota(): Promise<{ token: string; id: number; unidadeId: number }> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem rotas ${sufixo} ${ips}` });
  const r = await api.parear(req("parear", { metodo: "POST", corpo: { codigo: c.codigo } }));
  expect(r.status).toBe(200);
  const cookie = r.headers.get("set-cookie")!;
  expect(cookie).toMatch(/^__Host-erp_totem=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=\d+$/);
  const corpo = await dados(r);
  // Só o id e o nome: nada do token na resposta.
  expect(Object.keys(corpo).sort()).toEqual(["id", "nome"]);
  return { token: /^__Host-erp_totem=([^;]+)/.exec(cookie)![1]!, id: corpo.id as number, unidadeId: gerente.unidadeId! };
}

const pedido = (quantidade = 1) => ({ modo: "aqui", itens: [{ produtoId: prato, quantidade }] });

/** Todas as rotas do aparelho, cada uma com uma chamada válida (o que muda é só o cookie). */
const TODAS = (token: string | null) => [
  () => api.cardapio(req("cardapio", { token })),
  () => api.revisar(req("revisar", { metodo: "POST", corpo: pedido(), token })),
  () => api.pagar(req("pagar", { metodo: "POST", corpo: { ...pedido(), chave: `totem-${randomUUID()}`, totalVistoCentavos: 2500 }, token })),
  () => api.pagamento(req("pagamento/1", { token }), "1"),
  () => api.cancelar(req("pagamento/1/cancelar", { metodo: "POST", corpo: {}, token }), "1"),
  () => api.procurar(req("pagamento/procurar", { metodo: "POST", corpo: { chave: `totem-${randomUUID()}` }, token })),
  // A conta do app (PR T3b; ligadas na parte 2a).
  () => api.contaQr(req("conta/qr", { metodo: "POST", corpo: {}, token })),
  () => api.conta(req("conta", { token })),
  () => api.contaConfirmar(req("conta/confirmar", { metodo: "POST", corpo: {}, token })),
  () => api.contaSair(req("conta/sair", { metodo: "POST", corpo: { motivo: "sair" }, token })),
  // O desconto e a troca (PR T3b parte 2b): pedir a confirmação no celular e a situação dela.
  () => api.contaConfirmacao(req("conta/confirmacao", { metodo: "POST", corpo: pedido(), token })),
  () => api.contaConfirmacaoSituacao(req("conta/confirmacao/1", { token }), "1"),
];

describe("pareamento pela rota (T1a)", () => {
  it("sem IP (fora do proxy), sem origem ou com código errado: recusado, sem cookie", async () => {
    await zerarJanelaDoTotem(db);
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
    const c = await cadastrarTotem(db, gerente, { nome: `Totem sem ip ${sufixo}` });
    process.env.CONFIAR_PROXY = "0";
    try {
      const r = await api.parear(req("parear", { metodo: "POST", corpo: { codigo: c.codigo } }));
      expect(r.status).toBe(403);
      expect(r.headers.get("set-cookie")).toBeNull();
    } finally {
      process.env.CONFIAR_PROXY = "1";
    }
    expect((await api.parear(req("parear", { metodo: "POST", corpo: { codigo: c.codigo }, origem: null }))).status).toBe(403);
    expect((await api.parear(req("parear", { metodo: "POST", corpo: { codigo: c.codigo }, origem: "https://outro.site" }))).status).toBe(403);
    const errado = await api.parear(req("parear", { metodo: "POST", corpo: { codigo: "ABCDEFGHJK" } }));
    expect(errado.status).toBe(403);
    expect(errado.headers.get("set-cookie")).toBeNull();
  });
});

/** Defeito 16 da faxina: com IPv6, uma pessoa trocava de endereço a cada tentativa e chegava sozinha ao teto de todos. */
describe("o endereço que conta no limite do pareamento", () => {
  const tentar = (ip: string) => api.parear(req("parear", { metodo: "POST", corpo: { codigo: "ABCDEFGHJK" }, ip }));

  it("IPv6 conta pela faixa /64: a 11ª tentativa da mesma faixa é bloqueada, outra faixa segue", async () => {
    await zerarJanelaDoTotem(db);
    api.usarBanco(() => totemDb);
    const status: number[] = [];
    for (let i = 1; i <= 11; i++) status.push((await tentar(`2001:db8:7:1:${i.toString(16)}::9`)).status);
    expect(status).toEqual([...Array(10).fill(403), 429]);
    expect((await tentar("2001:db8:7:2::9")).status).toBe(403);
    await zerarJanelaDoTotem(db);
  });

  it("IPv4 escrito como IPv6 conta um por um (nunca todos na mesma faixa)", async () => {
    await zerarJanelaDoTotem(db);
    api.usarBanco(() => totemDb);
    for (let i = 1; i <= 12; i++) expect((await tentar(`::ffff:198.51.100.${i}`)).status).toBe(403);
    await zerarJanelaDoTotem(db);
  });
});

describe("toda rota começa por exigirTotem", () => {
  it("sem cookie e com token inventado: 401 em todas, e a recusa fica na auditoria", async () => {
    const antes = Number((await sql<{ n: string }>`SELECT count(*) AS n FROM auditoria WHERE acao = 'totem.acesso'`.execute(db)).rows[0]!.n);
    for (const token of [null, "token-inventado-que-nao-e-de-ninguem"])
      for (const chamar of TODAS(token)) {
        const r = await chamar();
        expect(r.status).toBe(401);
        expect(await dados(r)).toEqual({ erro: "nao_autenticado", mensagem: "Este aparelho não está pareado como totem." });
      }
    const depois = Number((await sql<{ n: string }>`SELECT count(*) AS n FROM auditoria WHERE acao = 'totem.acesso'`.execute(db)).rows[0]!.n);
    expect(depois - antes).toBe(TODAS(null).length * 2);
  });

  it("totem revogado: 401 em todas; de outra unidade: 403 em todas", async () => {
    const t = await parearPelaRota();
    expect((await api.cardapio(req("cardapio", { token: t.token }))).status).toBe(200);
    process.env.ERP_TOTEM_UNIDADE = String(t.unidadeId + 100_000);
    for (const chamar of TODAS(t.token)) expect((await chamar()).status).toBe(403);
    delete process.env.ERP_TOTEM_UNIDADE;
    await revogarTotem(db, gerente, t.id);
    for (const chamar of TODAS(t.token)) expect((await chamar()).status).toBe(401);
  });
});

/**
 * Defeito 1 da faxina: a auditoria não se apaga (RC-17), e quem não é totem gravava uma linha por pedido, sem limite.
 */
describe("quem não é totem não enche a auditoria", () => {
  const linhas = async (motivo: string) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'totem.acesso' AND detalhes->>'motivo' = ${motivo}`.execute(db)).rows[0]!.n;
  beforeEach(() => {
    zerarRecusasDoTotem();
    api.usarBanco(() => totemDb);
  });
  afterEach(zerarRecusasDoTotem);

  it("sem cookie, do mesmo IP: passou do limite, 429 sem tocar no banco; na auditoria ficam só as 20 primeiras", async () => {
    const antes = await linhas("sem_token");
    const status: number[] = [];
    for (let i = 0; i < api.LIMITES.semTotem.porChave + 40; i++) status.push((await api.cardapio(req("cardapio", { ip: "10.89.0.1" }))).status);
    expect(status.filter((s) => s === 401)).toHaveLength(api.LIMITES.semTotem.porChave);
    expect(status.filter((s) => s === 429)).toHaveLength(40);
    expect((await linhas("sem_token")) - antes).toBe(20);
  });

  it("de muitos IPs, em qualquer rota, e com token inventado: 20 de cada motivo, nunca zero", async () => {
    const antes = [await linhas("sem_token"), await linhas("token_invalido")];
    for (let i = 0; i < 12; i++) for (const token of [null, `inventado-${i}`]) for (const chamar of TODAS(token)) expect((await chamar()).status).toBe(401);
    expect([(await linhas("sem_token")) - antes[0]!, (await linhas("token_invalido")) - antes[1]!]).toEqual([20, 20]);
  });

  it("na janela seguinte (10 minutos depois) a recusa volta a ser registrada", async () => {
    const antes = await linhas("token_invalido");
    const agora = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: agora });
    try {
      for (let i = 0; i < 25; i++) await api.cardapio(req("cardapio", { token: `velho-${i}` }));
      expect((await linhas("token_invalido")) - antes).toBe(20);
      vi.setSystemTime(agora + 9 * 60_000);
      await api.cardapio(req("cardapio", { token: "velho" }));
      expect((await linhas("token_invalido")) - antes).toBe(20);
      vi.setSystemTime(agora + 10 * 60_000);
      await api.cardapio(req("cardapio", { token: "velho" }));
      expect((await linhas("token_invalido")) - antes).toBe(21);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a enxurrada sem cookie não trava o totem de verdade que sai pelo mesmo IP", async () => {
    const t = await parearPelaRota();
    for (let i = 0; i < api.LIMITES.semTotem.porChave + 5; i++) await api.cardapio(req("cardapio", { ip: "10.89.0.2" }));
    expect((await api.cardapio(req("cardapio", { ip: "10.89.0.2" }))).status).toBe(429);
    expect((await api.cardapio(req("cardapio", { ip: "10.89.0.2", token: t.token }))).status).toBe(200);
  });
});

/**
 * O detector de dado pessoal no cardápio do totem. A vitrine (PR 638) traz a `versao` de cada foto: os 16 primeiros caracteres
 * hexadecimais do sha256 da foto (`left(f.sha256, 16)`, migração 0096). Cada caractere é um algarismo com chance de 10/16, e a
 * chance de os 16 terem exatamente 11 algarismos seguidos (o que o detector lê como CPF) é de cerca de 0,75% por foto; com
 * várias fotos no cardápio, o teste caía por acaso (CI do PR 656). A mesma regra da loja (fotos-api.teste.ts, CI do PR 465):
 * "versao" é hash; o resto do detector continua valendo.
 */
const semDadoPessoalNoCardapio = (card: unknown, iguais: readonly (string | number)[]) => dadosPessoaisNaResposta(card, { iguais, chavesDeHash: ["versao"] });

describe("o detector de dado pessoal no cardápio do totem", () => {
  it("a versão da foto da vitrine com 11 algarismos seguidos não é CPF; CPF de verdade, na mesma chave ou em outra, continua achado", () => {
    const cardapio = (versao: string) => ({ itens: [{ id: 1, nome: "Pão de queijo" }], vitrine: { fotos: [{ produtoId: 1, versao }] } });
    const hashComOnzeAlgarismos = "0a12345678901bcd";
    // Como era (sem dizer que "versao" é hash): vermelho por acaso, a falha do CI do PR 656.
    expect(dadosPessoaisNaResposta(cardapio(hashComOnzeAlgarismos), { iguais: [] })).toEqual(["$.vitrine.fotos[0].versao: valor com cara de CPF"]);
    expect(semDadoPessoalNoCardapio(cardapio(hashComOnzeAlgarismos), [])).toEqual([]);
    for (const vazado of ["12345678901", "123.456.789-01", "x@exemplo.com.br"]) expect(semDadoPessoalNoCardapio(cardapio(vazado), []), vazado).not.toEqual([]);
    expect(semDadoPessoalNoCardapio({ ...cardapio("0123456789abcdef"), nome: hashComOnzeAlgarismos }, [])).toEqual(["$.nome: valor com cara de CPF"]);
  });
});

describe("o caminho inteiro pelas rotas", () => {
  it("cardápio, revisar, pagar (com o QR do Pix), situação, cancelar; sem origem e corpo grande recusados", async () => {
    const t = await parearPelaRota();
    const card = await dados(await api.cardapio(req("cardapio", { token: t.token })));
    const item = (card.itens as { id: number; precoCentavos: number }[]).find((i) => i.id === prato);
    // A hora do servidor vai junto (o relógio do aparelho pode estar errado).
    expect(Math.abs(Date.parse(card.agora as string) - Date.now())).toBeLessThan(60_000);
    // O preço da loja, não o do delivery.
    expect(item?.precoCentavos).toBe(2500);
    // Nada interno (chave por chave e texto por texto, fora os nomes do cadastro) nem nome ou login de ninguém da equipe
    // (todas as pessoas do banco de teste; um nome que também é de produto ou categoria não dá para distinguir e fica de fora).
    const cadastro = await nomesDoCadastro(db);
    expect(procurarNaResposta(card, /custo|estoque|login|senha/i, { textos: true, nomesDoCadastro: cadastro })).toEqual([]);
    expect(semDadoPessoalNoCardapio(card, (await nomesELoginsDaEquipe(db)).filter((t) => !cadastro.has(t)))).toEqual([]);
    const rev = await dados(await api.revisar(req("revisar", { metodo: "POST", corpo: pedido(2), token: t.token })));
    expect(rev).toMatchObject({ totalCentavos: 5000, podePagar: true });
    // Sem origem, de outra origem e com corpo grande: recusados antes de gravar.
    const corpoPagar = { ...pedido(2), chave: `totem-${randomUUID()}`, totalVistoCentavos: 5000 };
    expect((await api.pagar(req("pagar", { metodo: "POST", corpo: corpoPagar, token: t.token, origem: null }))).status).toBe(403);
    expect((await api.pagar(req("pagar", { metodo: "POST", corpo: corpoPagar, token: t.token, origem: "https://outro.site" }))).status).toBe(403);
    expect((await api.pagar(req("pagar", { metodo: "POST", corpo: JSON.stringify({ ...corpoPagar, observacao: "x".repeat(20_000) }), token: t.token }))).status).toBe(400);
    expect((await api.pagar(req("pagar", { metodo: "POST", corpo: "{quebrado", token: t.token }))).status).toBe(400);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${corpoPagar.chave})`.execute(db)).rows[0]!.n).toBe(0);
    const r = await api.pagar(req("pagar", { metodo: "POST", corpo: corpoPagar, token: t.token }));
    expect(r.status).toBe(200);
    const cob = await dados(r);
    expect(cob).toMatchObject({ valorCentavos: 5000, qrImagem: expect.stringMatching(/^data:image\/png;base64,/) });
    const id = String(cob.cobrancaId);
    expect(await dados(await api.pagamento(req(`pagamento/${id}`, { token: t.token }), id))).toMatchObject({ estado: "aguardando" });
    expect(await dados(await api.cancelar(req(`pagamento/${id}/cancelar`, { metodo: "POST", corpo: {}, token: t.token }), id))).toEqual({ estado: "cancelado" });
    // Id que não é número: recusado com a frase de sempre (nada interno).
    const ruim = await api.pagamento(req("pagamento/abc", { token: t.token }), "abc");
    expect(ruim.status).toBe(400);
    expect(await dados(ruim)).toEqual({ erro: "dados_invalidos", mensagem: "Pedido não encontrado neste totem." });
  });

  it("B3 (Portão 3, parte A): nome para chamar ou observação com caractere invisível ou de direção é recusado (400); emoji e acento passam", async () => {
    const t = await parearPelaRota();
    const revisar = (corpo: unknown) => api.revisar(req("revisar", { metodo: "POST", corpo, token: t.token }));
    for (const corpo of [
      { ...pedido(), nome: "Ana \u202Eodigep\u202C" },
      { ...pedido(), nome: "Bia\u3164" },
      { modo: "aqui", itens: [{ produtoId: prato, quantidade: 1, observacao: "sem\u200Bcebola" }] },
    ]) {
      const r = await revisar(corpo);
      expect(r.status, JSON.stringify(corpo)).toBe(400);
      expect((await dados(r)).mensagem).toMatch(/caractere inválido/);
    }
    const ok = await revisar({ modo: "aqui", itens: [{ produtoId: prato, quantidade: 1, observacao: "Sem cebola ❤️‍🔥" }], nome: "José 👨‍👩‍👧" });
    expect(ok.status).toBe(200);
  });

  it("a cobrança pela chave: só a deste totem; chave de outro, inventada ou malfeita não diz nada", async () => {
    const t = await parearPelaRota();
    const outro = await parearPelaRota();
    const chave = `totem-${randomUUID()}`;
    const cob = await dados(await api.pagar(req("pagar", { metodo: "POST", corpo: { ...pedido(), chave, totalVistoCentavos: 2500 }, token: t.token })));
    const procurar = async (corpo: unknown, token: string, origem?: string) => {
      const r = await api.procurar(req("pagamento/procurar", { metodo: "POST", corpo, token, origem }));
      return [r.status, await dados(r)];
    };
    expect(await procurar({ chave }, t.token)).toEqual([200, { cobrancaId: cob.cobrancaId, forma: "pix", modo: "aqui", venceEm: cob.venceEm }]);
    const nada = { cobrancaId: null, forma: null, modo: null, venceEm: null };
    expect(await procurar({ chave }, outro.token)).toEqual([200, nada]);
    expect(await procurar({ chave: `totem-${randomUUID()}` }, t.token)).toEqual([200, nada]);
    for (const ruim of [{}, { chave: "curta" }, { chave: 1 }, { chave, mais: 1 }]) expect((await procurar(ruim, t.token))[0]).toBe(400);
    expect((await procurar({ chave }, t.token, "https://outro.site"))[0]).toBe(403);
    // Só lê: a cobrança continua como estava.
    const id = String(cob.cobrancaId);
    expect(await dados(await api.pagamento(req(`pagamento/${id}`, { token: t.token }), id))).toMatchObject({ estado: "aguardando" });
    // O QR só vem quando pedido.
    expect(await dados(await api.pagamento(req(`pagamento/${id}`, { token: t.token }), id))).not.toHaveProperty("qrImagem");
    expect(await dados(await api.pagamento(req(`pagamento/${id}?qr=1`, { token: t.token }), id))).toMatchObject({ estado: "aguardando", qrImagem: cob.qrImagem });
    await api.cancelar(req(`pagamento/${id}/cancelar`, { metodo: "POST", corpo: {}, token: t.token }), id);
    expect(await dados(await api.pagamento(req(`pagamento/${id}?qr=1`, { token: t.token }), id))).toEqual({ estado: "cancelado", agora: expect.any(String) });
  });

  it("limite por aparelho (a situação do Pix: 60 por minuto); outro totem segue", async () => {
    api.usarBanco(() => totemDb);
    const t = await parearPelaRota();
    const outro = await parearPelaRota();
    let ultimo = 0;
    for (let i = 0; i < api.LIMITES.pagamento.porChave + 1; i++) ultimo = (await api.pagamento(req("pagamento/999999", { token: t.token }), "999999")).status;
    expect(ultimo).toBe(429);
    expect((await api.pagamento(req("pagamento/999999", { token: outro.token }), "999999")).status).toBe(404);
  });

  it("sem banco configurado: fora do ar (409), sem detalhe interno", async () => {
    api.usarBanco(() => null);
    try {
      const r = await api.cardapio(req("cardapio", { token: "x" }));
      expect(r.status).toBe(409);
      expect(await dados(r)).toEqual({ erro: "conflito", mensagem: "O totem está fora do ar agora. Peça no caixa, por favor." });
    } finally {
      api.usarBanco(() => totemDb);
    }
  });
});

describe("a conta do app pelas rotas (PR T3b; ligadas na parte 2a)", () => {
  it("QR (endereço da loja com o código depois do \"#\" e a imagem), situação, \"Sou eu\", revisar com a conta, pagar com a conta e sair", async () => {
    const loja = await bancoDaLoja(db);
    try {
      await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_conta:%'`.execute(db);
      const t = await parearPelaRota();
      const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${t.id}`.execute(db)).rows[0]!.ref;
      const q = await dados(await api.contaQr(req("conta/qr", { metodo: "POST", corpo: {}, token: t.token })));
      // Sem ENDERECO_DA_LOJA: o do totem com "loja." no lugar de "totem." (homologação). O código só depois do "#" (H70).
      expect(q.endereco).toMatch(/^https:\/\/loja\.local\/totem#[A-Za-z0-9_-]{43}$/);
      expect(q).toMatchObject({ codigoId: expect.stringMatching(/^[0-9]+$/), qrImagem: expect.stringMatching(/^data:image\/png;base64,/) });
      expect(Object.keys(q).sort()).toEqual(["agora", "codigoId", "endereco", "expiraEm", "qrImagem"]);
      expect(await dados(await api.conta(req(`conta?codigo=${q.codigoId as string}`, { token: t.token })))).toMatchObject({ estado: "aguardando" });
      // O celular (a loja) conecta; o totem pergunta "Você é ...?" e a pessoa confirma.
      const email = `rotas.totem.${sufixo}.${ips}@exemplo.com`;
      const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
      const e = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Bia Rotas ${sufixo}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
      if (!e.entrou) throw new Error("não entrou");
      expect((await contaDaSessao(loja, e.segredo))!.contaId).toBeGreaterThan(0);
      await conectarContaAoTotem(loja, e.segredo, { codigo: (q.endereco as string).split("#")[1], totemRef: ref }, { ip: "203.0.113.9" });
      expect(await dados(await api.conta(req("conta", { token: t.token })))).toEqual({ estado: "confirmar", primeiroNome: "Bia" });
      expect(await dados(await api.contaConfirmar(req("conta/confirmar", { metodo: "POST", corpo: {}, token: t.token })))).toEqual({ estado: "conectado", conta: { primeiroNome: "Bia", pontos: null } });
      // Sem Clube: a conta entra no pedido, sem pontos.
      expect(await dados(await api.revisar(req("revisar", { metodo: "POST", corpo: pedido(), token: t.token })))).toMatchObject({ conta: { pontos: 0 } });
      // PR T3b parte 2b: sem desconto nem prêmio, nada para confirmar no celular (409); a confirmação que não é deste totem: não
      // existe; número inválido: 400; sem origem: 403.
      const c1 = await api.contaConfirmacao(req("conta/confirmacao", { metodo: "POST", corpo: pedido(), token: t.token }));
      expect(c1.status).toBe(409);
      expect(await dados(c1)).toEqual({ erro: "conflito", mensagem: NADA_PARA_CONFIRMAR });
      expect(await dados(await api.contaConfirmacaoSituacao(req("conta/confirmacao/999999", { token: t.token }), "999999"))).toEqual({ estado: "nao_existe" });
      expect((await api.contaConfirmacaoSituacao(req("conta/confirmacao/abc", { token: t.token }), "abc")).status).toBe(400);
      expect((await api.contaConfirmacao(req("conta/confirmacao", { metodo: "POST", corpo: pedido(), token: t.token, origem: null }))).status).toBe(403);
      const pago = await api.pagar(req("pagar", { metodo: "POST", corpo: { ...pedido(), chave: `totem-${randomUUID()}`, totalVistoCentavos: 2500, comConta: true }, token: t.token }));
      expect(pago.status).toBe(200);
      const cob = await dados(pago);
      // Sem a imagem do QR: ela é base64 de um Pix sorteado e às vezes tem "bIA" ou "CoNTa" por acaso (a regra é sem maiúsculas).
      const { qrImagem: _qr, ...semImagem } = cob;
      void _qr;
      expect(JSON.stringify(semImagem)).not.toMatch(/conta|Bia/i);
      await api.cancelar(req(`pagamento/${String(cob.cobrancaId)}/cancelar`, { metodo: "POST", corpo: {}, token: t.token }), String(cob.cobrancaId));
      expect(await dados(await api.contaSair(req("conta/sair", { metodo: "POST", corpo: { motivo: "sair" }, token: t.token })))).toEqual({ desconectou: true });
      // Depois de sair: a tela que ainda acha que tem conta é recusada com a frase certa (409).
      const r = await api.pagar(req("pagar", { metodo: "POST", corpo: { ...pedido(), chave: `totem-${randomUUID()}`, totalVistoCentavos: 2500, comConta: true }, token: t.token }));
      expect(r.status).toBe(409);
      expect(await dados(r)).toEqual({ erro: "conflito", mensagem: CONTA_SAIU_DO_TOTEM });
      // Motivo desconhecido e sem origem: recusados.
      expect((await api.contaSair(req("conta/sair", { metodo: "POST", corpo: { motivo: "qualquer" }, token: t.token }))).status).toBe(400);
      expect((await api.contaQr(req("conta/qr", { metodo: "POST", corpo: {}, token: t.token, origem: null }))).status).toBe(403);
    } finally {
      await loja.destroy();
    }
  });

  it("o endereço da loja: ENDERECO_DA_LOJA vale; sem ele e fora de totem.<domínio>, \"Tenho o app\" fica indisponível", () => {
    const r = new Request("http://10.0.0.5:3003/api/totem/conta/qr", { headers: { host: "10.0.0.5:3003" } });
    expect(api.enderecoDaLojaParaOTotem(r, { ENDERECO_DA_LOJA: "https://loja.exemplo.com.br/qualquer" })).toBe("https://loja.exemplo.com.br");
    expect(() => api.enderecoDaLojaParaOTotem(r, {})).toThrow(/não está disponível/);
    expect(api.enderecoDaLojaParaOTotem(new Request("https://totem.exemplo.com.br/x", { headers: { host: "totem.exemplo.com.br" } }), {})).toBe("https://loja.exemplo.com.br");
  });

  it("B5 (revisão do PR 538): na produção ENDERECO_DA_LOJA é obrigatória e o QR nunca usa o Host; valor inválido também derruba", async () => {
    const doTotem = new Request("https://totem.exemplo.com.br/x", { headers: { host: "totem.exemplo.com.br" } });
    expect(() => api.enderecoDaLojaParaOTotem(doTotem, { ERP_AMBIENTE: "producao" })).toThrow(/obrigatória na produção/);
    expect(() => api.enderecoDaLojaDoServidor({ ERP_AMBIENTE: "producao" })).toThrow(/obrigatória na produção/);
    expect(() => api.enderecoDaLojaDoServidor({ ERP_AMBIENTE: "producao", ENDERECO_DA_LOJA: "http://loja.exemplo.com.br" })).toThrow(/inválida/);
    expect(() => api.enderecoDaLojaDoServidor({ ENDERECO_DA_LOJA: "não é endereço" })).toThrow(/inválida/);
    expect(api.enderecoDaLojaDoServidor({ ERP_AMBIENTE: "producao", ENDERECO_DA_LOJA: "https://loja.exemplo.com.br/x" })).toBe("https://loja.exemplo.com.br");
    expect(api.enderecoDaLojaParaOTotem(doTotem, { ERP_AMBIENTE: "producao", ENDERECO_DA_LOJA: "https://loja.outra.com.br" })).toBe("https://loja.outra.com.br");
    // A partida de verdade: na produção sem ela, o servidor do totem não sobe.
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const antes = { ...process.env };
    try {
      // A montagem real (sem ela, na produção o servidor nem chega a conferir o endereço: revisão do PR 639, L3).
      Object.assign(process.env, { NEXT_RUNTIME: "nodejs", ERP_AMBIENTE: "producao", ERP_TOTEM_UNIDADE: "1", NEXT_PUBLIC_TOTEM_FONTE: "servidor" });
      delete process.env.ENDERECO_DA_LOJA;
      delete process.env.DATABASE_URL_TOTEM;
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/o servidor não sobe.*ENDERECO_DA_LOJA/);
    } finally {
      process.env = antes;
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});

describe("a unidade do servidor do totem (ERP_TOTEM_UNIDADE; revisão do PR T2a, BAIXO 6)", () => {
  it("valor inválido derruba o servidor (nenhuma rota responde); na produção, sem ela, também; fora da produção, sem ela, vale a do totem", async () => {
    expect(api.unidadeDoServidor({})).toBeUndefined();
    expect(api.unidadeDoServidor({ ERP_TOTEM_UNIDADE: "7" })).toBe(7);
    for (const ruim of ["abc", "0", "-1", "1.5", " 1", "99999999999"]) expect(() => api.unidadeDoServidor({ ERP_TOTEM_UNIDADE: ruim }), ruim).toThrow(/ERP_TOTEM_UNIDADE inválida/);
    expect(() => api.unidadeDoServidor({ ERP_AMBIENTE: "producao" })).toThrow(/obrigatória na produção/);
    expect(api.unidadeDoServidor({ ERP_AMBIENTE: "producao", ERP_TOTEM_UNIDADE: "1" })).toBe(1);
    // Pelas rotas: com o valor inválido, o totem pareado não é atendido (erro interno, sem detalhe), em todas.
    const t = await parearPelaRota();
    process.env.ERP_TOTEM_UNIDADE = "nao-e-numero";
    for (const chamar of TODAS(t.token)) {
      const r = await chamar();
      expect(r.status).toBe(500);
      expect(await dados(r)).toEqual({ erro: "interno", mensagem: "Algo deu errado. Chame o atendente, por favor." });
    }
    process.env.ERP_TOTEM_UNIDADE = "";
    process.env.ERP_AMBIENTE = "producao";
    try {
      expect((await api.cardapio(req("cardapio", { token: t.token }))).status).toBe(500);
    } finally {
      delete process.env.ERP_AMBIENTE;
    }
  });
});


describe("a unidade do servidor do totem na partida (3ª revisão do PR T2a, BAIXO 7)", () => {
  it("a unidade de ERP_TOTEM_UNIDADE tem de existir no banco; se não existe, o servidor não sobe (com a frase do que fazer)", async () => {
    const unidade = (await parearPelaRota()).unidadeId;
    expect(await api.conferirUnidadeAoLigar(totemDb, { ERP_TOTEM_UNIDADE: String(unidade) })).toBe(unidade);
    expect(await api.conferirUnidadeAoLigar(totemDb, {})).toBeUndefined();
    await expect(api.conferirUnidadeAoLigar(totemDb, { ERP_TOTEM_UNIDADE: String(unidade + 100_000) })).rejects.toThrow(/essa unidade não existe no banco/);
    await expect(api.conferirUnidadeAoLigar(totemDb, { ERP_AMBIENTE: "producao" })).rejects.toThrow(/obrigatória na produção/);
    await expect(api.conferirUnidadeAoLigar(totemDb, { ERP_TOTEM_UNIDADE: "abc" })).rejects.toThrow(/ERP_TOTEM_UNIDADE inválida/);
  });

  it("a partida de verdade (instrumentation.ts): a unidade que não existe derruba o processo; a que existe, não", async () => {
    const { register } = await import("../instrumentation");
    const u = new URL(urlDoBancoDeTeste());
    u.searchParams.set("options", "-c role=erp_totem");
    const unidade = (await sql<{ id: number }>`SELECT min(id)::int AS id FROM unidade`.execute(db)).rows[0]!.id;
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const antes = { ...process.env };
    try {
      Object.assign(process.env, { NEXT_RUNTIME: "nodejs", DATABASE_URL_TOTEM: u.href, ERP_TOTEM_UNIDADE: String(unidade + 100_000) });
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/o servidor não sobe.*não existe no banco/);
      process.env.ERP_TOTEM_UNIDADE = String(unidade);
      await register();
      expect(saidas).toEqual([1]);
    } finally {
      process.env = antes;
      sair.mockRestore();
      erros.mockRestore();
      const g = globalThis as unknown as { __erpBancoDoTotem?: Banco };
      await g.__erpBancoDoTotem?.destroy();
      delete g.__erpBancoDoTotem;
    }
  });
});

describe("o Pagar com a trava do estoque presa além da espera máxima (plano G3, PR 5)", () => {
  it("409 só com o erro e a frase \"Toque em Pagar de novo\", nada gravado; a mesma chave depois cobra", async () => {
    const t = await parearPelaRota();
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "300");
    const item = (
      await sql<{ id: number }>`SELECT e.id FROM estoque_item e JOIN ingrediente i ON i.id = e.ingrediente_id WHERE i.nome = ${`Carne rotas totem ${sufixo}`}`.execute(db)
    ).rows[0]!.id;
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const presa = new Promise<void>((ok) => (pronto = ok));
    const trava = db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM estoque_item WHERE id = ${item} FOR UPDATE`.execute(trx);
      pronto();
      await solto;
    });
    await presa;
    const chave = `totem-${randomUUID()}`;
    const corpoPagar = { ...pedido(), chave, totalVistoCentavos: 2500 };
    const cobrancas = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pagamento`.execute(db)).rows[0]!.n;
    const antes = await cobrancas();
    try {
      const r = await api.pagar(req("pagar", { metodo: "POST", corpo: corpoPagar, token: t.token }));
      expect(r.status).toBe(409);
      expect(await dados(r)).toEqual({ erro: "conflito", mensagem: "Muitos pedidos ao mesmo tempo com este item. Toque em Pagar de novo." });
      expect(await cobrancas()).toBe(antes);
    } finally {
      soltar();
      await trava;
      vi.unstubAllEnvs();
    }
    const ok = await api.pagar(req("pagar", { metodo: "POST", corpo: corpoPagar, token: t.token }));
    expect(ok.status).toBe(200);
    expect(await cobrancas()).toBe(antes + 1);
  });
});

describe("ERP_ESPERA_ESTOQUE_MS ao ligar (instrumentation.ts do totem; plano G3, PR 5)", () => {
  it("valor errado: o totem não sobe, dizendo o que pôr", async () => {
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const antes = { ...process.env };
    try {
      Object.assign(process.env, { NEXT_RUNTIME: "nodejs", ERP_ESPERA_ESTOQUE_MS: "abc" });
      delete process.env.ERP_AMBIENTE;
      delete process.env.DATABASE_URL_TOTEM;
      delete process.env.ERP_TOTEM_UNIDADE;
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/totem: o servidor não sobe\. ERP_ESPERA_ESTOQUE_MS inválida .*de 100 a 10000/);
    } finally {
      process.env = antes;
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});

describe("a conferência da partida só no Node (instrumentation-node.ts; o Edge não a lê)", () => {
  it("no Edge, com a mesma configuração errada, register não confere nem chama process.exit; no Node, não sobe", async () => {
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      vi.stubEnv("NEXT_RUNTIME", "edge");
      vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "abc");
      vi.stubEnv("ERP_AMBIENTE", "producao");
      vi.stubEnv("DATABASE_URL_TOTEM", undefined);
      await register();
      expect(saidas).toEqual([]);
      expect(erros).not.toHaveBeenCalled();
      // A mesma configuração no Node: falha fechada, como sempre.
      vi.stubEnv("NEXT_RUNTIME", "nodejs");
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/totem: o servidor não sobe\. /);
    } finally {
      vi.unstubAllEnvs();
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});

describe("a montagem ao ligar (instrumentation-node.ts; revisão do PR 639, L3)", () => {
  /**
   * Só a conferência da montagem: o resto da partida recebe o que pede (sem banco: nem DATABASE_URL_TOTEM nem DATABASE_URL, que o
   * CI define; a unidade e o endereço da loja válidos; a espera do estoque no padrão). E confere a MENSAGEM, não só a saída: uma
   * outra conferência que falhasse não passa por esta.
   */
  const montagemRecusada = /totem: o servidor não sobe\. ERP_AMBIENTE=\w+ com o totem montado com a fonte de EXEMPLO/;
  it("na homologação e na produção, com a montagem de exemplo, o totem não sobe; com a real, a conferência segue", async () => {
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mensagens = () => erros.mock.calls.map((c) => String(c[0]));
    try {
      vi.stubEnv("NEXT_RUNTIME", "nodejs");
      vi.stubEnv("DATABASE_URL_TOTEM", "");
      vi.stubEnv("DATABASE_URL", "");
      vi.stubEnv("ERP_TOTEM_UNIDADE", "1");
      vi.stubEnv("ENDERECO_DA_LOJA", "https://loja.exemplo.com.br");
      vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "");
      for (const ambiente of ["homologacao", "producao"]) {
        saidas.length = 0;
        erros.mockClear();
        vi.stubEnv("ERP_AMBIENTE", ambiente);
        vi.stubEnv("NEXT_PUBLIC_TOTEM_FONTE", "");
        await register();
        expect(saidas, ambiente).toEqual([1]);
        expect(mensagens().at(-1), ambiente).toMatch(new RegExp(`ERP_AMBIENTE=${ambiente} com o totem montado com a fonte de EXEMPLO`));
        // A montagem real: a conferência da montagem passa, e o resto da partida (com o que pede) também.
        saidas.length = 0;
        erros.mockClear();
        vi.stubEnv("NEXT_PUBLIC_TOTEM_FONTE", "servidor");
        await register();
        expect(mensagens().filter((m) => montagemRecusada.test(m)), ambiente).toEqual([]);
        expect(saidas, `${ambiente}: ${mensagens().join(" | ")}`).toEqual([]);
      }
      // Fora da homologação e da produção (desenvolvimento, testes de tela), a de exemplo sobe.
      erros.mockClear();
      vi.stubEnv("ERP_AMBIENTE", "desenvolvimento");
      vi.stubEnv("NEXT_PUBLIC_TOTEM_FONTE", "");
      await register();
      expect(saidas, mensagens().join(" | ")).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});

describe("a chave do Acompanhe ao ligar (instrumentation-node.ts; decisão 0076, adendo do totem, H6)", () => {
  /**
   * Só a conferência da chave: o resto da partida recebe o que pede, como no teste da montagem (sem banco: nem DATABASE_URL_TOTEM
   * nem DATABASE_URL, que o CI define; a unidade e o endereço da loja válidos; a espera do estoque no padrão; a montagem real). E
   * confere a MENSAGEM: outra conferência que falhasse não passa por esta.
   */
  it("torta: não sobe, e a mensagem não mostra a chave; faltando (fora dos testes): sobe com o erro registrado; certa: sobe calada", async () => {
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mensagens = () => erros.mock.calls.map((c) => String(c[0]));
    const TORTA = "chave-torta-de-teste-do-totem";
    try {
      vi.stubEnv("NEXT_RUNTIME", "nodejs");
      vi.stubEnv("DATABASE_URL_TOTEM", "");
      vi.stubEnv("DATABASE_URL", "");
      vi.stubEnv("ERP_TOTEM_UNIDADE", "1");
      vi.stubEnv("ENDERECO_DA_LOJA", "https://loja.exemplo.com.br");
      vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "");
      vi.stubEnv("NEXT_PUBLIC_TOTEM_FONTE", "servidor");
      vi.stubEnv("ERP_AMBIENTE", "homologacao");
      // Torta (não tem 32 bytes em base64): não sobe, e nunca o valor na mensagem.
      vi.stubEnv("ERP_CHAVE_ACOMPANHE", TORTA);
      await register();
      expect(saidas).toEqual([1]);
      expect(mensagens()).toHaveLength(1);
      expect(mensagens()[0]).toMatch(/totem: o servidor não sobe\. ERP_CHAVE_ACOMPANHE precisa ter 32 bytes em base64/);
      expect(mensagens()[0]).not.toContain(TORTA);
      // Faltando, fora dos testes e do desenvolvimento: sobe (o compose é quem barra), com o erro claro no registro.
      saidas.length = 0;
      erros.mockClear();
      vi.stubEnv("ERP_CHAVE_ACOMPANHE", "");
      await register();
      expect(saidas).toEqual([]);
      expect(mensagens()).toHaveLength(1);
      expect(mensagens()[0]).toMatch(/totem: ERP_CHAVE_ACOMPANHE vazia: este servidor não dá o link do Acompanhe/);
      // Certa: sobe sem nada no registro.
      erros.mockClear();
      vi.stubEnv("ERP_CHAVE_ACOMPANHE", Buffer.alloc(32, 7).toString("base64"));
      await register();
      expect(saidas).toEqual([]);
      expect(mensagens()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});
