/**
 * API pública da comanda pela mesa (E13 parte 3; RC-20; skill pagina-publica). Contra PostgreSQL real,
 * só dados fictícios: origem do POST, cookie do celular (HttpOnly), limite de requisições, corpo grande,
 * erro sem detalhe interno e nada de dado interno na resposta (nome de funcionário, custo, estoque).
 */
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@erp/banco";
import { type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  calcularConta,
  cardapioDaUnidade,
  celularEstaNaMesa,
  criarTerminal,
  criarUsuario,
  cuidarDoCelular,
  desistirDoPedido,
  dividirConta,
  enviarRodada,
  entrarNaMesa as entrarNaMesaPeloDominio,
  ENTRADAS_POR_MINUTO_NA_COMANDA,
  lancarItem,
  retratoDaComanda,
  receberPagamento,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  verPedido,
  chaveDoLimite,
  contaDaSessao,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  gerarQrDaMesa,
  marcarAcabou,
  marcarVoltou,
  pedirCodigoDeEntrada,
  salvarRegrasDoClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "@erp/dominio";
import {
  atorDoCargo,
  bancoDaLoja,
  bancoDeTeste,
  complementoDeTeste,
  dadosPessoaisNaResposta,
  prepararDados,
  telefoneDeTeste,
} from "../../../packages/dominio/testes/apoio";
import * as api from "../src/servidor/mesa";

let db: Banco;
let lojaDb: Banco;
let atendente: Ator;
let supervisor: Ator;
let cozinheira: Ator;
let gerente: Ator;
/** A loja (unidade) só deste arquivo: as mesas dele não são as de outros arquivos (revisão do PR 464, N1). */
let unidadeId: number;
let produtoId: number;
const BASE = "http://localhost:3001";

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // A mesa roda no papel restrito da loja (erp_loja, decisão 0059), com as permissões da implantação.
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  // Uma loja só deste arquivo, aberta o dia todo, com os mesmos funcionários fictícios trabalhando nela. Antes as mesas
  // eram as da loja de teste, que outros arquivos também usam: o mesa-qr.teste.ts deixava a comanda da m6 com 30
  // celulares (o máximo) e, conforme a ordem dos arquivos, o entrar daqui recebia 409 (revisão do PR 464, N1).
  unidadeId = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, 'Loja da API da mesa' FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
    SELECT ${unidadeId}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
    ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${unidadeId}, 'Dia todo', '00:00', '24:00')`.execute(db);
  atendente = { ...(await atorDoCargo(db, "atendente")), unidadeId };
  supervisor = { ...(await atorDoCargo(db, "supervisor")), unidadeId };
  cozinheira = { ...(await atorDoCargo(db, "cozinheira")), unidadeId };
  const cat = (await salvarCategoria(db, gerente, { nome: "API da mesa" })).id;
  const chapa = (
    await salvarTipoDeProducao(db, gerente, {
      nome: "Chapa API da mesa",
      area: "cozinha",
    })
  ).id;
  produtoId = (
    await salvarProduto(db, gerente, {
      nome: "Prato da API da mesa",
      categoriaId: cat,
      precoCentavos: 2500,
      tipoProducaoId: chapa,
      tempoPreparoMin: 10,
    })
  ).id;
});
afterAll(async () => {
  await lojaDb.destroy();
  await db.destroy();
});

type Rota = (
  req: Request,
  ctx: { params: Promise<{ codigo: string }> },
) => Promise<Response>;
function chamar(
  rota: Rota,
  codigo: string,
  opcoes: {
    metodo?: string;
    corpo?: string;
    cookie?: string;
    origem?: string | null;
    caminho?: string;
    /** O IP do cliente (como o nosso proxy manda); só conta com CONFIAR_PROXY=1. */
    ip?: string;
    /** O `Sec-Fetch-Site` que o navegador põe sozinho (G4, item 18). */
    site?: string;
  } = {},
) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
  if (opcoes.site) headers["sec-fetch-site"] = opcoes.site;
  if (opcoes.origem !== null && metodo !== "GET")
    headers.origin = opcoes.origem ?? BASE;
  if (opcoes.corpo !== undefined) headers["content-type"] = "application/json";
  const req = new Request(`${BASE}/api/mesa/${codigo}${opcoes.caminho ?? ""}`, {
    method: metodo,
    headers,
    body: opcoes.corpo,
  });
  return rota(req, { params: Promise.resolve({ codigo }) });
}
const codigoQualquer = () => randomBytes(24).toString("base64url");
/**
 * Um QR que vale, numa loja nova só dele, sem comanda aberta (G4, item 17): o código que não vale agora conta só no contador
 * do QR inválido, então os testes dos limites dos grupos usam códigos de verdade. Cada um tem o próprio contador da mesa.
 */
async function qrNumaLojaNova(): Promise<{ codigo: string; unidadeId: number }> {
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja de um QR da API da mesa ${randomBytes(6).toString("hex")}`} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  return { codigo: (await gerarQrDaMesa(db, { ...supervisor, unidadeId: u }, { mesa: "m1" })).codigo, unidadeId: u };
}
const qrDeVerdade = async () => (await qrNumaLojaNova()).codigo;

describe("API pública da mesa", () => {
  it("entrar grava o cookie HttpOnly; a resposta não traz dado interno", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m11" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m11" });
    const r = await chamar(api.entrar, codigo, {
      corpo: JSON.stringify({ nome: "Bia" }),
    });
    expect(r.status).toBe(200);
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    const valor = cookie.split(";")[0]!;
    expect(await r.json()).toEqual({ numero: expect.any(Number) });

    const l = await chamar(api.lancar, codigo, {
      cookie: valor,
      corpo: JSON.stringify({ chave: "api-mesa-1", produtoId, quantidade: 2 }),
    });
    expect(l.status).toBe(200);
    const v = await chamar(api.verMesa, codigo, {
      metodo: "GET",
      cookie: valor,
    });
    expect(v.status).toBe(200);
    expect(v.headers.get("cache-control")).toBe("no-store");
    const texto = await v.text();
    const corpo = JSON.parse(texto);
    expect(corpo.eu.rotulo).toBe("Bia");
    expect(corpo.naComanda[0]).toMatchObject({ quantidade: 2, meu: true });
    expect(corpo.meuTotalCentavos).toBe(5000);
    // Nada de funcionário (nome ou login), custo, estoque, ids internos de usuário ou do pedido. Valor por valor, não texto
    // na resposta inteira: o cardápio traz nomes criados por outros arquivos de teste (no PR 426, "Entregue atendente").
    expect(dadosPessoaisNaResposta(corpo, { iguais: [atendente.nome, atendente.login] })).toEqual([]);
    // Fora do cardápio e do Clube (os catálogos com nomes de outros arquivos), nem dentro de outro texto.
    expect(dadosPessoaisNaResposta({ ...corpo, cardapio: [], clube: null }, { contem: [atendente.nome] })).toEqual([]);
    const chaves = new Set<string>();
    const juntar = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(juntar);
      else if (x && typeof x === "object")
        for (const [k, y] of Object.entries(x)) {
          chaves.add(k);
          juntar(y);
        }
    };
    juntar(corpo);
    for (const k of chaves)
      expect(k).not.toMatch(
        /custo|estoque|saldo|usuario|login|pedidoId|lancadoPor|segredo|^ip$|sessaoId|unidade/i,
      );
  });

  it("sem o cookie não marca; cookie de outra mesa também não", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m4" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m4" });
    const sem = await chamar(api.lancar, codigo, {
      corpo: JSON.stringify({ chave: "api-mesa-2", produtoId, quantidade: 1 }),
    });
    expect(sem.status).toBe(401);
    const falso = await chamar(api.lancar, codigo, {
      cookie: `erp_mesa=${codigoQualquer()}`,
      corpo: JSON.stringify({ chave: "api-mesa-3", produtoId, quantidade: 1 }),
    });
    expect([401, 404]).toContain(falso.status);
    const corpo = (await falso.json()) as Record<string, unknown>;
    expect(Object.keys(corpo).sort()).toEqual(["erro", "mensagem"]);
  });

  it("G4, item 18: POST sem Origin e sem Sec-Fetch-Site é recusado em toda rota da mesa; Sec-Fetch-Site de fora também; o do navegador da loja passa", async () => {
    // Uma loja só deste teste (os chamados daqui não entram na conta dos avisos dos outros testes).
    const { codigo, unidadeId: u } = await qrNumaLojaNova();
    await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00')`.execute(db);
    await abrirPedido(db, { ...atendente, unidadeId: u }, { tipo: "mesa", mesa: "m1" });
    // Sem IP conhecido (aqui não há o nosso proxy), a mesa conta todos: se a origem não barrasse, o contador da mesa subiria.
    const chaves = Object.keys(api.LIMITES_DA_MESA).map((g) => chaveDoLimite(`mesa:${g}:mesa`, codigo));
    const linhas = async () => (await sql<{ n: number }>`SELECT coalesce(sum(contagem), 0)::int AS n FROM limite_publico WHERE chave = ANY(${chaves})`.execute(db)).rows[0]!.n;
    const rotas = { entrar: api.entrar, lancar: api.lancar, mudar: api.mudar, tirar: api.tirar, encerrei: api.encerrei, chamar: api.chamar, clubeLigar: api.clubeLigar, clubeTrocar: api.clubeTrocar, clubeParaOutra: api.clubeParaOutra, clubePresente: api.clubePresente };
    const antes = await linhas();
    for (const [nome, rota] of Object.entries(rotas)) {
      // Sem Origin e sem Sec-Fetch-Site (não é navegador atual, ou alguém tirou os dois): 403 antes do limite e da regra.
      const sem = await chamar(rota, codigo, { origem: null, corpo: JSON.stringify({ nome: "Lu", motivo: "conta" }) });
      expect(sem.status, nome).toBe(403);
      expect(await sem.json(), nome).toEqual({ erro: "sem_permissao", mensagem: "Requisição sem origem recusada." });
      // Sec-Fetch-Site de fora (outro site, outro subdomínio, "none"): 403 com ou sem Origin.
      for (const site of ["cross-site", "same-site", "none"]) {
        expect((await chamar(rota, codigo, { origem: null, site, corpo: "{}" })).status, `${nome} ${site}`).toBe(403);
        expect((await chamar(rota, codigo, { site, corpo: "{}" })).status, `${nome} ${site} com Origin`).toBe(403);
      }
    }
    expect(await linhas()).toBe(antes);
    // O navegador da loja: Origin da loja (com ou sem Sec-Fetch-Site "same-origin"), ou só o "same-origin".
    for (const o of [{}, { site: "same-origin" }, { origem: null, site: "same-origin" }]) {
      const r = await chamar(api.entrar, codigo, { ...o, corpo: JSON.stringify({ nome: `Lu ${randomBytes(3).toString("hex")}` }) });
      expect(r.status, JSON.stringify(o)).toBe(200);
      expect((await chamar(api.chamar, codigo, { ...o, cookie: r.headers.get("set-cookie")!.split(";")[0]!, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    }
    // A leitura (GET) não pede origem.
    expect((await chamar(api.verMesa, codigo, { metodo: "GET" })).status).toBe(200);
  });

  it("POST de outra origem é recusado antes de qualquer regra", async () => {
    const r = await chamar(api.chamar, codigoQualquer(), {
      corpo: JSON.stringify({ motivo: "conta" }),
      origem: "https://outro-site.example",
    });
    expect(r.status).toBe(403);
  });

  it("chamar o atendente (com e sem ter entrado) e encerrar, no papel restrito da loja: o aviso chega à equipe", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m10" });
    // Sem ter entrado (foto do QR): um aviso por mesa e motivo a cada 5 minutos.
    for (let i = 0; i < 2; i++) expect((await chamar(api.chamar, codigo, { corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    const semEntrar = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'mesa' = 'm10' AND unidade_id = ${unidadeId}`.execute(db);
    expect(semEntrar.rows[0]!.n).toBe(1);
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m10" });
    const e = await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome: "Caio" }) });
    const cookie = e.headers.get("set-cookie")!.split(";")[0]!;
    expect((await chamar(api.chamar, codigo, { cookie, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    expect((await chamar(api.lancar, codigo, { cookie, corpo: JSON.stringify({ chave: "api-mesa-chamar-1", produtoId, quantidade: 1 }) })).status).toBe(200);
    const fim = await chamar(api.encerrei, codigo, { cookie, corpo: "{}" });
    expect(fim.status, await fim.clone().text()).toBe(200);
    const depois = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'mesa' = 'm10' AND unidade_id = ${unidadeId}`.execute(db);
    expect(depois.rows[0]!.n).toBe(2);
  });

  it("o Clube na mesa (parte 5e da 0072): ligar pede a origem, o cookie do celular e o da conta; a resposta só tem o próprio celular", async () => {
    const gerente = await atorDoCargo(db, "gerente_geral");
    const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
    const regras = { ligado: true, descontoPb: 1000, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
    await salvarRegrasDoClube(db, gerente, regras);
    try {
      // Uma conta fictícia do Clube, pela loja.
      const email = `mesa.api.${randomBytes(4).toString("hex")}@exemplo.com`;
      // Os dados pessoais plantados (únicos): nenhum pode chegar ao celular da mesa.
      const plantados = { cpf: cpfFicticio(), telefone: telefoneDeTeste(), complemento: complementoDeTeste() };
      const { codigoDeTeste } = await pedirCodigoDeEntrada(lojaDb, { email }, enviadorSimulado);
      const r0 = await entrarComCodigo(lojaDb, { email, codigo: codigoDeTeste, cadastro: { nome: "Lia Mesa API", telefone: plantados.telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
      if (!r0.entrou) throw new Error("não entrou");
      await entrarNoClube(
        lojaDb,
        r0.segredo,
        { cpf: plantados.cpf, nascimento: "1991-05-20", cep: "36010-010", endereco: { rua: "Rua A", numero: "1", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG", complemento: plantados.complemento }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
        { ip: "198.51.100.77" },
      );
      const contaId = (await contaDaSessao(lojaDb, r0.segredo))!.contaId;
      const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m9" });
      await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m9" });
      const e = await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome: "Lia" }) });
      const mesa = e.headers.get("set-cookie")!.split(";")[0]!;
      const conta = `erp_cliente=${r0.segredo}`;
      // Outra origem: recusado antes de qualquer regra. Sem a conta: 401 com a frase. Com as duas: ligado.
      expect((await chamar(api.clubeLigar, codigo, { cookie: `${mesa}; ${conta}`, corpo: "{}", origem: "https://outro-site.example" })).status).toBe(403);
      const sem = await chamar(api.clubeLigar, codigo, { cookie: mesa, corpo: "{}" });
      expect(sem.status).toBe(401);
      expect(await sem.json()).toEqual({ erro: "nao_autenticado", mensagem: expect.stringContaining("Entre na sua conta") });
      const r = await chamar(api.clubeLigar, codigo, { cookie: `${mesa}; ${conta}`, corpo: "{}" });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ligado: true, ganhaPontos: null });
      // O que o celular vê: só o próprio Clube; nada da conta (nem o número), e-mail, CPF ou dado interno.
      const v = await chamar(api.verMesa, codigo, { metodo: "GET", cookie: `${mesa}; ${conta}` });
      const visto = await v.json();
      expect(visto.clube).toMatchObject({ situacao: "ligado", nome: "Lia", percentual: "10%" });
      // Chave por chave e valor por valor, não texto na resposta inteira: o cardápio e os prêmios trazem nomes de outros
      // arquivos de teste com sufixos aleatórios, que às vezes formam "cpf" (1ª rodada do CI do PR 440).
      expect(dadosPessoaisNaResposta(visto, { contem: [email, plantados.cpf, plantados.telefone, plantados.complemento, "1991-05-20"], iguais: [contaId] })).toEqual([]);
      // A troca e o "para outra pessoa" também pedem a origem; corpo errado: 400 sem detalhe.
      expect((await chamar(api.clubeTrocar, codigo, { cookie: `${mesa}; ${conta}`, corpo: "{}", origem: "https://outro-site.example" })).status).toBe(403);
      const ruim = await chamar(api.clubeParaOutra, codigo, { cookie: `${mesa}; ${conta}`, corpo: JSON.stringify({ itemId: 1, mais: 1 }) });
      expect(ruim.status).toBe(400);
      expect(Object.keys((await ruim.json()) as Record<string, unknown>).sort()).toEqual(["erro", "mensagem"]);
    } finally {
      await salvarRegrasDoClube(db, gerente, { ...regras, ligado: false, pontosPorReal: 0 });
    }
  });

  it("código inválido: 404 com a mensagem para o cliente, sem detalhe", async () => {
    const r = await chamar(api.verMesa, "nao-e-um-codigo", { metodo: "GET" });
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({
      erro: "nao_encontrado",
      mensagem: expect.stringContaining("QR Code"),
    });
  });

  it("B1 (Portão 3, parte A): código fora do formato responde 404 sem gravar nenhuma linha no contador do limite", async () => {
    const linhasDaMesa = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_publico WHERE chave LIKE 'mesa:%'`.execute(db)).rows[0]!.n;
    const antes = await linhasDaMesa();
    const invalidos = ["nao-e-um-codigo", "x".repeat(33), "a".repeat(31), `${"a".repeat(31)}!`, "../../etc/passwd".padEnd(32, "a"), `${"a".repeat(31)}‮`];
    for (const codigo of invalidos)
      for (const [rota, metodo] of [[api.verMesa, "GET"], [api.entrar, "POST"], [api.chamar, "POST"], [api.lancar, "POST"]] as const) {
        const r = await chamar(rota, codigo, { metodo, corpo: metodo === "POST" ? JSON.stringify({ motivo: "conta" }) : undefined });
        expect(r.status, `${metodo} ${codigo}`).toBe(404);
        expect((await r.json()).mensagem).toMatch(/QR Code/);
      }
    expect(await linhasDaMesa()).toBe(antes);
  });

  it("B3 (Portão 3, parte A): nome ou observação com caractere invisível ou de direção é recusado; emoji e acento passam", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m2" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m2" });
    const sessoes = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_sessao s JOIN mesa_qr q ON q.id = s.mesa_qr_id WHERE q.unidade_id = ${unidadeId} AND q.mesa = 'm2'`.execute(db)).rows[0]!.n;
    const antes = await sessoes();
    for (const nome of ["Ana ‮odigep‬", "Bia​", "Caio⁦x⁩", "‏dani"]) {
      const r = await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome }) });
      expect(r.status, JSON.stringify(nome)).toBe(400);
      expect((await r.json()).mensagem).toBe("Nome com caractere inválido.");
    }
    expect(await sessoes()).toBe(antes);
    // Os nomes da conta do caixa ("Mesa", "Cliente N"): recusados no servidor, com a frase e sem gravar (revisão do PR 683).
    for (const nome of ["Mesa", "mêsa", "Cliente 2"]) {
      const r = await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome }) });
      expect(r.status, nome).toBe(400);
      expect((await r.json()).mensagem).toBe("Este nome é usado pela conta da mesa. Escolha outro nome.");
    }
    expect(await sessoes()).toBe(antes);
    const ok = await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome: "José 👨‍👩‍👧 🏳️‍🌈" }) });
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get("set-cookie")!.split(";")[0]!;
    const comInvisivel = await chamar(api.lancar, codigo, { cookie, corpo: JSON.stringify({ chave: "api-mesa-b3-1", produtoId, quantidade: 1, observacao: "sem​cebola" }) });
    expect(comInvisivel.status).toBe(400);
    const l = await chamar(api.lancar, codigo, { cookie, corpo: JSON.stringify({ chave: "api-mesa-b3-2", produtoId, quantidade: 1, observacao: "Sem cebola, pão de açúcar 🧀" }) });
    expect(l.status).toBe(200);
    const { itemId } = await l.json();
    const mudar = await chamar(api.mudar, codigo, { cookie, corpo: JSON.stringify({ itemId, observacao: "inverte ‮assim" }) });
    expect(mudar.status).toBe(400);
    expect((await mudar.json()).mensagem).toBe("Observação com caractere inválido.");
    const gravado = await sql<{ observacao: string; nome: string }>`SELECT i.observacao, s.nome FROM pedido_item i JOIN mesa_sessao s ON s.id = i.sessao_id WHERE i.id = ${itemId}`.execute(db);
    expect(gravado.rows[0]).toEqual({ observacao: "Sem cebola, pão de açúcar 🧀", nome: "José 👨‍👩‍👧 🏳️‍🌈" });
  });

  it("B4 (Portão 3, parte A): o cardápio da mesa só tem os campos que a loja online mostra (sem tempo de preparo nem foto do cadastro)", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m1" });
    const v = await chamar(api.verMesa, codigo, { metodo: "GET" });
    expect(v.status).toBe(200);
    const corpo = (await v.json()) as { cardapio: Record<string, unknown>[] };
    expect(corpo.cardapio.find((i) => i.id === produtoId)).toMatchObject({ precoCentavos: 2500, situacao: "disponivel" });
    for (const i of corpo.cardapio) expect(Object.keys(i).sort()).toEqual(["categoria", "escolhas", "id", "nome", "precoCentavos", "situacao", "voltaAs"]);
    expect(JSON.stringify(corpo)).not.toMatch(/tempoPreparo|fotoId/);
  });

  it("corpo grande demais e JSON quebrado são recusados", async () => {
    const codigo = await qrDeVerdade();
    const grande = await chamar(api.chamar, codigo, {
      corpo: JSON.stringify({ motivo: "x".repeat(9000) }),
    });
    expect(grande.status).toBe(400);
    const quebrado = await chamar(api.chamar, codigo, { corpo: "{" });
    expect(quebrado.status).toBe(400);
  });

  it("limite de requisições por mesa: passou do máximo, 429", async () => {
    // Sem IP conhecido (aqui não há o nosso proxy), a mesa conta todos os pedidos. O relógio do limite fica fixo num minuto
    // só deste teste: antes, se as chamadas atravessassem a virada do minuto, a contagem recomeçava (falhou assim na suíte
    // de 16/12/2026).
    api.usarRelogioDoLimite(() => new Date(Date.UTC(2098, 0, 1, 0, 0, 30)));
    try {
      const maximo = api.LIMITES_DA_MESA.chamar.mesa;
      const codigo = await qrDeVerdade();
      const st: number[] = [];
      for (let i = 0; i <= maximo; i++) st.push((await chamar(api.chamar, codigo, { corpo: JSON.stringify({ motivo: "conta" }) })).status);
      expect(st.slice(0, maximo).every((x) => x === 200)).toBe(true);
      expect(st[maximo]).toBe(429);
    } finally {
      api.usarRelogioDoLimite(() => undefined);
    }
  });
});

/**
 * Portão 3, gargalo G1 (decisão 0034): cada grupo de rota (ler, entrar, marcar, chamar) tem o próprio contador. Antes, a
 * leitura a cada 2 s somava no mesmo contador do chamar e do entrar: em ~20 s o celular não chamava mais o atendente e,
 * depois de 1 minuto de leitura, a próxima pessoa não entrava na mesa (42 de 88 entradas com 429 na carga 1x).
 *
 * Cada teste conta numa janela de minuto só dele, com o relógio do limite fixo (`usarRelogioDoLimite`), num minuto do
 * futuro: o resultado não depende do segundo do minuto em que o teste começa (revisão do PR 464, M1).
 */
describe("limite da mesa por grupo de rota (G1)", () => {
  const L = api.LIMITES_DA_MESA;
  const proxyAntes = process.env.CONFIAR_PROXY;
  // Um minuto diferente do futuro para cada teste; o mesmo `agora` vale para o contador gravado direto no banco.
  let minutoDoTeste = 0;
  let janela = new Date(0);
  let codigoDaMesa = "";
  beforeAll(async () => {
    // O IP só conta atrás do nosso proxy (x-forwarded-for).
    process.env.CONFIAR_PROXY = "1";
    api.usarRelogioDoLimite(() => janela);
  });
  beforeEach(async () => {
    janela = new Date(Date.UTC(2099, 0, 1, 0, ++minutoDoTeste, 30));
    // Uma mesa com comanda aberta para os testes que precisam de celulares com sessão, numa loja só deste teste: o banco conta
    // as entradas da comanda no minuto do relógio DE VERDADE (Segurança S8f, migração 0228: 12 por minuto), e os testes deste
    // bloco rodam todos no mesmo minuto (o relógio falso do limite só vale para o código).
    codigoDaMesa = await mesaSoDesteTeste(`G1 ${minutoDoTeste}`);
  });
  afterAll(() => {
    api.usarRelogioDoLimite(() => undefined);
    if (proxyAntes === undefined) delete process.env.CONFIAR_PROXY;
    else process.env.CONFIAR_PROXY = proxyAntes;
  });
  async function mesaSoDesteTeste(nome: string) {
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja ${nome} da API da mesa`} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00')`.execute(db);
    const { codigo } = await gerarQrDaMesa(db, { ...supervisor, unidadeId: u }, { mesa: "m1" });
    await abrirPedido(db, { ...atendente, unidadeId: u }, { tipo: "mesa", mesa: "m1" });
    return codigo;
  }
  const cookieDe = (r: Response) => {
    expect(r.status, "entrar").toBe(200);
    return r.headers.get("set-cookie")!.split(";")[0]!;
  };
  const cookieFalso = () => `erp_mesa=${randomBytes(24).toString("base64url")}`;
  // Um IP de documentação diferente em cada uso (198.51.100.0/24).
  let ultimoIp = 0;
  const novoIp = () => `198.51.100.${++ultimoIp}`;
  const entrarNaMesa = async (codigo: string, nome: string, ip?: string) => cookieDe(await chamar(api.entrar, codigo, { ip: ip ?? novoIp(), corpo: JSON.stringify({ nome }) }));
  async function vezes(n: number, fazer: (i: number) => Promise<Response>) {
    const st: number[] = [];
    for (let i = 0; i < n; i++) st.push((await fazer(i)).status);
    return st;
  }
  /** Começa o contador do minuto do teste em `contagem` (para os máximos de milhares, sem milhares de chamadas). */
  const contadorEm = (chave: string, contagem: number) =>
    sql`INSERT INTO limite_publico (chave, janela, contagem) VALUES (${chave}, date_trunc('minute', ${janela}::timestamptz), ${contagem})`.execute(db);
  const contagemDe = async (chave: string) =>
    (await sql<{ contagem: number }>`SELECT contagem FROM limite_publico WHERE chave = ${chave} AND janela = date_trunc('minute', ${janela}::timestamptz)`.execute(db)).rows[0]?.contagem ?? 0;

  it("ler a cada 2 s por 2 minutos, em 2 celulares no mesmo Wi-Fi, não impede chamar, marcar nem a próxima pessoa entrar", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m7" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m7" });
    const wifi = novoIp();
    const ana = await entrarNaMesa(codigo, "Ana", wifi);
    const beto = await entrarNaMesa(codigo, "Beto", wifi);
    // 2 minutos de leitura a cada 2 s = 60 leituras por celular, de propósito todas na MESMA janela de minuto do limite
    // (na vida real são 30 por janela: aqui é o dobro).
    const leituras = await vezes(120, (i) => chamar(api.verMesa, codigo, { metodo: "GET", ip: wifi, cookie: i % 2 ? beto : ana }));
    expect(leituras.every((s) => s === 200)).toBe(true);
    expect((await chamar(api.chamar, codigo, { ip: wifi, cookie: ana, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    expect((await chamar(api.lancar, codigo, { ip: wifi, cookie: ana, corpo: JSON.stringify({ chave: `g1-ler-${randomBytes(6).toString("hex")}`, produtoId, quantidade: 1 }) })).status).toBe(200);
    expect((await chamar(api.entrar, codigo, { ip: wifi, corpo: JSON.stringify({ nome: "Caio" }) })).status).toBe(200);
    expect((await chamar(api.verMesa, codigo, { metodo: "GET", ip: wifi, cookie: ana })).status).toBe(200);
  });

  it("a rajada em cada grupo continua recebendo 429, e um grupo barrado não barra os outros", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m8" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m8" });
    const cel = cookieDe(await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome: "Dani" }) }));
    // ler: o celular passa de 90 por minuto (a página em 3 abas, cada uma a cada 2 s).
    const ler = await vezes(L.ler.celular, () => chamar(api.verMesa, codigo, { metodo: "GET", cookie: cel }));
    expect(ler.every((s) => s === 200)).toBe(true);
    expect((await chamar(api.verMesa, codigo, { metodo: "GET", cookie: cel })).status).toBe(429);
    // O mesmo celular, barrado no ler, ainda marca e chama.
    expect((await chamar(api.lancar, codigo, { cookie: cel, corpo: JSON.stringify({ chave: `g1-raj-${randomBytes(6).toString("hex")}`, produtoId, quantidade: 1 }) })).status).toBe(200);
    expect((await chamar(api.chamar, codigo, { cookie: cel, corpo: JSON.stringify({ motivo: "outro" }) })).status).toBe(200);
    // chamar: o celular passa de 10 (o 1º já foi acima).
    const chamarCel = await vezes(L.chamar.celular, () => chamar(api.chamar, codigo, { cookie: cel, corpo: JSON.stringify({ motivo: "outro" }) }));
    expect(chamarCel.slice(0, -1).every((s) => s === 200)).toBe(true);
    expect(chamarCel.at(-1)).toBe(429);
    // marcar: o celular passa de 60 (o 1º já foi acima). Corpo inválido (400) também conta: o limite vem antes da regra.
    const marcarCel = await vezes(L.marcar.celular, () => chamar(api.lancar, codigo, { cookie: cel, corpo: "{}" }));
    expect(marcarCel.slice(0, -1).every((s) => s === 400)).toBe(true);
    expect(marcarCel.at(-1)).toBe(429);
  });

  it("entrar: barrado por IP, por celular e por mesa (no entrar a mesa conta todos, e o IP tem limite menor que a mesa)", async () => {
    expect(L.entrar.ip).toBeLessThan(L.entrar.mesa);
    const ipDoEntrar = novoIp();
    const cel = cookieFalso();
    const entrar = (codigo: string, o: { ip?: string; cookie?: string }) => chamar(api.entrar, codigo, { ...o, corpo: JSON.stringify({ nome: "Eva" }) });
    // Mesa que ainda não foi aberta: 409 até passar do limite (o limite vem antes da regra). Uma mesa para cada contador:
    // abaixo do máximo da mesa, o IP e o celular barram primeiro; um IP novo em cada um, para contar só a mesa.
    const [mesaDoIp, mesaDoCel, mesaDoEntrar] = [await qrDeVerdade(), await qrDeVerdade(), await qrDeVerdade()];
    const entrarIp = await vezes(L.entrar.ip + 1, () => entrar(mesaDoIp, { ip: ipDoEntrar }));
    const entrarCel = await vezes(L.entrar.celular + 1, () => entrar(mesaDoCel, { cookie: cel, ip: novoIp() }));
    const entrarMesa = await vezes(L.entrar.mesa + 1, () => entrar(mesaDoEntrar, { ip: novoIp() }));
    for (const [nome, st] of Object.entries({ entrarIp, entrarCel, entrarMesa })) {
      expect(st.slice(0, -1).every((x) => x === 409), nome).toBe(true);
      expect(st.at(-1), nome).toBe(429);
    }
    // O IP barrado no entrar ainda lê e chama.
    expect((await chamar(api.verMesa, mesaDoIp, { metodo: "GET", ip: ipDoEntrar })).status).toBe(200);
    expect((await chamar(api.chamar, mesaDoIp, { ip: ipDoEntrar, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
  });

  it("chamar: barrado por IP e, entre os celulares da mesa, pelo contador da mesa", async () => {
    const ipDoChamar = novoIp();
    const mesaDoChamar = await qrDeVerdade();
    const chamarIp = await vezes(L.chamar.ip + 1, () => chamar(api.chamar, mesaDoChamar, { ip: ipDoChamar, corpo: JSON.stringify({ motivo: "conta" }) }));
    expect(chamarIp.slice(0, -1).every((x) => x === 200)).toBe(true);
    expect(chamarIp.at(-1)).toBe(429);
    // Celulares da mesa, cada um do seu IP, cada um até o próprio máximo: juntos chegam ao máximo da mesa, e o chamado
    // seguinte, de outro celular, é barrado.
    const celulares = L.chamar.mesa / L.chamar.celular;
    expect(Number.isInteger(celulares)).toBe(true);
    for (let i = 0; i < celulares; i++) {
      const cel = await entrarNaMesa(codigoDaMesa, `Gil ${i + 1}`);
      const st = await vezes(L.chamar.celular, () => chamar(api.chamar, codigoDaMesa, { ip: novoIp(), cookie: cel, corpo: JSON.stringify({ motivo: "conta" }) }));
      expect(st.every((x) => x === 200)).toBe(true);
    }
    const ultimo = await entrarNaMesa(codigoDaMesa, "Iara");
    expect((await chamar(api.chamar, codigoDaMesa, { ip: novoIp(), cookie: ultimo, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(429);
  });

  it("em todo grupo o limite da mesa fica acima do do IP: um IP sozinho, por mais vezes que entre, não fecha a mesa (B4)", async () => {
    for (const [grupo, l] of Object.entries(L)) expect(l.ip, grupo).toBeLessThan(l.mesa);
    // A prova no chamar: o mesmo IP entra várias vezes e chama com cada celular até o IP ser barrado.
    const atacante = novoIp();
    const vezesQueEntra = Math.ceil(L.chamar.ip / L.chamar.celular) + 1;
    const st: number[] = [];
    for (let i = 0; i < vezesQueEntra; i++) {
      const cel = await entrarNaMesa(codigoDaMesa, `Rui ${i + 1}`, atacante);
      st.push(...(await vezes(L.chamar.celular, () => chamar(api.chamar, codigoDaMesa, { ip: atacante, cookie: cel, corpo: JSON.stringify({ motivo: "conta" }) }))));
    }
    expect(st.slice(0, L.chamar.ip).every((x) => x === 200)).toBe(true);
    expect(st.slice(L.chamar.ip).every((x) => x === 429)).toBe(true);
    expect(await contagemDe(chaveDoLimite("mesa:chamar:mesa", codigoDaMesa))).toBe(L.chamar.ip);
    // O cliente da mesa, de outro IP, ainda chama.
    const cliente = await entrarNaMesa(codigoDaMesa, "Sara");
    expect((await chamar(api.chamar, codigoDaMesa, { ip: novoIp(), cookie: cliente, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
  });

  it("celular tirado da mesa e comanda paga não contam mais na mesa (B6)", async () => {
    const outraMesa = await gerarQrDaMesa(db, supervisor, { mesa: "m5" });
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m5" });
    const tirado = await entrarNaMesaPeloDominio(db, outraMesa.codigo, { nome: "Tito" });
    const pagante = await entrarNaMesaPeloDominio(db, outraMesa.codigo, { nome: "Pia" });
    for (const c of [tirado, pagante]) expect(await celularEstaNaMesa(lojaDb, outraMesa.codigo, c.segredo)).toBe(true);
    // Código ou segredo inválido, ou o celular de uma mesa no código de outra: não está na mesa.
    for (const [codigo, segredo] of [
      [codigoQualquer(), tirado.segredo],
      [outraMesa.codigo, randomBytes(24).toString("base64url")],
      [outraMesa.codigo, null],
      ["abc", tirado.segredo],
      [codigoDaMesa, tirado.segredo],
    ] as const)
      expect(await celularEstaNaMesa(lojaDb, codigo, segredo)).toBe(false);

    // Tirado pelo atendente ("Tirar da mesa"): não está mais, e o chamado dele não conta na mesa.
    const sessaoTirado = (await verPedido(db, atendente, pedidoId)).clientes.find((c) => c.rotulo === "Tito")!.sessaoId;
    await cuidarDoCelular(db, atendente, "removida", { pedidoId, sessaoId: sessaoTirado });
    expect(await celularEstaNaMesa(lojaDb, outraMesa.codigo, tirado.segredo)).toBe(false);
    expect(await celularEstaNaMesa(lojaDb, outraMesa.codigo, pagante.segredo)).toBe(true);
    const cookieTirado = `erp_mesa=${tirado.segredo}`;
    expect((await chamar(api.chamar, outraMesa.codigo, { ip: novoIp(), cookie: cookieTirado, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    expect(await contagemDe(chaveDoLimite("mesa:chamar:mesa", outraMesa.codigo))).toBe(0);

    // Comanda paga pelo caixa (RC-21): o celular sai da mesa.
    const login = `mesa.api.cx.${randomBytes(4).toString("hex")}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa API da mesa ${login}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const caixa = { ...(await atorDoCargo(db, "caixa", login)), unidadeId };
    const terminalId = (await criarTerminal(db, { ...gerente, unidadeId }, { nome: `Mesa ${login.slice(-8)}` })).id;
    await abrirCaixa(db, caixa, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: randomBytes(8).toString("hex") });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const conta = await calcularConta(db, pedidoId);
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: conta.saldoCentavos, chave: randomBytes(8).toString("hex") });
    expect(await celularEstaNaMesa(lojaDb, outraMesa.codigo, pagante.segredo)).toBe(false);
    expect((await chamar(api.verMesa, outraMesa.codigo, { metodo: "GET", ip: novoIp(), cookie: `erp_mesa=${pagante.segredo}` })).status).toBe(200);
    expect(await contagemDe(chaveDoLimite("mesa:ler:mesa", outraMesa.codigo))).toBe(0);
  });

  it("o celular barrado no próprio limite não gasta o contador da mesa inteira (do mais particular ao mais geral)", async () => {
    const abusado = await entrarNaMesa(codigoDaMesa, "Juca");
    const outro = await entrarNaMesa(codigoDaMesa, "Lia");
    // Um celular da mesa insiste no chamar: passa dos 10 dele e continua tocando até o dobro do limite da mesa.
    const doAbusado = await vezes(2 * L.chamar.mesa, () => chamar(api.chamar, codigoDaMesa, { ip: novoIp(), cookie: abusado, corpo: JSON.stringify({ motivo: "conta" }) }));
    expect(doAbusado.slice(0, L.chamar.celular).every((x) => x === 200)).toBe(true);
    expect(doAbusado.slice(L.chamar.celular).every((x) => x === 429)).toBe(true);
    // Outro celular da mesma mesa ainda chama (a mesa contou só os 10 que passaram).
    expect((await chamar(api.chamar, codigoDaMesa, { ip: novoIp(), cookie: outro, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
  });

  it("ler: barrado por IP (a rede inteira) e, entre os celulares da mesa, pelo contador da mesa", async () => {
    // Os máximos do ler são milhares por minuto: o contador do minuto começa a 2 do máximo, gravado direto no banco com a
    // chave do grupo, e as 3 leituras seguintes passam, passam e dão 429. Com um contador só para todas as rotas (o
    // defeito do G1), a chave do ler não seria a que conta, e nada daria 429.
    const rede = novoIp();
    const cel = await entrarNaMesa(codigoDaMesa, "Mel");
    await contadorEm(chaveDoLimite("mesa:ler:ip", rede), L.ler.ip - 2);
    await contadorEm(chaveDoLimite("mesa:ler:mesa", codigoDaMesa), L.ler.mesa - 2);
    const deFora = await qrDeVerdade();
    expect(await vezes(3, () => chamar(api.verMesa, deFora, { metodo: "GET", ip: rede }))).toEqual([200, 200, 429]);
    expect(await vezes(3, () => chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: novoIp(), cookie: cel }))).toEqual([200, 200, 429]);
    // O IP barrado no ler ainda chama (o chamar tem o próprio contador).
    expect((await chamar(api.chamar, deFora, { ip: rede, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
  });

  it("quem não está na mesa (sem cookie, cookie inventado ou de outra mesa) não esgota o contador da mesa: o cliente dela ainda lê e chama (M2)", async () => {
    const cliente = await entrarNaMesa(codigoDaMesa, "Nina");
    const atacante = novoIp();
    const outraMesa = await gerarQrDaMesa(db, supervisor, { mesa: "m1" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m1" });
    const deOutraMesa = await entrarNaMesa(outraMesa.codigo, "Otto");
    // chamar: o atacante gasta o limite dele por IP inteiro (20 = o máximo da mesa), sem cookie, com cookies inventados e
    // com o cookie de um celular de outra mesa.
    const cookies = [undefined, cookieFalso, () => deOutraMesa] as const;
    const rajadaChamar = await vezes(L.chamar.ip, (i) => {
      const c = cookies[i % 3];
      return chamar(api.chamar, codigoDaMesa, { ip: atacante, cookie: typeof c === "function" ? c() : c, corpo: JSON.stringify({ motivo: "conta" }) });
    });
    expect(rajadaChamar.every((x) => x === 200)).toBe(true);
    expect(await contagemDe(chaveDoLimite("mesa:chamar:mesa", codigoDaMesa))).toBe(0);
    expect((await chamar(api.chamar, codigoDaMesa, { ip: novoIp(), cookie: cliente, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    // ler: o contador da mesa começa a 1 do máximo; 50 leituras de fora não contam, e a do cliente ainda passa (a 1800ª).
    await contadorEm(chaveDoLimite("mesa:ler:mesa", codigoDaMesa), L.ler.mesa - 1);
    const rajadaLer = await vezes(50, (i) => chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: atacante, cookie: i % 2 ? cookieFalso() : undefined }));
    expect(rajadaLer.every((x) => x === 200)).toBe(true);
    expect((await chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: novoIp(), cookie: cliente })).status).toBe(200);
    expect(await contagemDe(chaveDoLimite("mesa:ler:mesa", codigoDaMesa))).toBe(L.ler.mesa);
  });

  it("B1 (Portão 3, parte A, revisão do PR 486): o fusível geral (mesa:<grupo>:todos) barra quem não está na mesa, mas o cliente sentado segue lendo e chamando", async () => {
    for (const [grupo, l] of Object.entries(L)) expect(l.todos, grupo).toBeGreaterThan(l.mesa);
    const cel = await entrarNaMesa(codigoDaMesa, "Quim");
    await contadorEm("mesa:ler:todos", L.ler.todos);
    await contadorEm("mesa:chamar:todos", L.chamar.todos);
    // O cliente da mesa: 200 no ler e no chamar, com os dois fusíveis esgotados (M2).
    expect((await chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: novoIp(), cookie: cel })).status).toBe(200);
    expect((await chamar(api.chamar, codigoDaMesa, { ip: novoIp(), cookie: cel, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    // Quem não está na mesa (sem cookie, cookie inventado, a mesa de outra loja): 429.
    expect((await chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: novoIp() })).status).toBe(429);
    expect((await chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: novoIp(), cookie: cookieFalso() })).status).toBe(429);
    expect((await chamar(api.chamar, await qrDeVerdade(), { ip: novoIp(), corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(429);
    // O código que não vale tem o contador dele (G4, item 17): 404, e não gasta nem esbarra no fusível do grupo.
    expect((await chamar(api.chamar, codigoQualquer(), { ip: novoIp(), corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(404);
    // Contado por último: quem foi barrado antes (no IP) não gasta o fusível.
    const rede = novoIp();
    await contadorEm(chaveDoLimite("mesa:marcar:ip", rede), L.marcar.ip);
    expect((await chamar(api.lancar, codigoDaMesa, { ip: rede, corpo: "{}" })).status).toBe(429);
    expect(await contagemDe("mesa:marcar:todos")).toBe(0);
  });

  it("B1 (revisão do PR 486, baixo): sem sessão valendo, o IP é contado antes do celular: o IP barrado não grava a linha do celular inventado", async () => {
    const rede = novoIp();
    await contadorEm(chaveDoLimite("mesa:ler:ip", rede), L.ler.ip);
    const cookie = cookieFalso();
    const segredo = cookie.split("=")[1]!;
    // Uma mesa que existe: 429 no IP. Um código no formato certo que não existe: 404 pelo contador do QR inválido (G4).
    expect((await chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: rede, cookie })).status).toBe(429);
    expect((await chamar(api.verMesa, codigoQualquer(), { metodo: "GET", ip: rede, cookie })).status).toBe(404);
    expect(await contagemDe(chaveDoLimite("mesa:ler:cel", segredo))).toBe(0);
    // O celular de verdade, com sessão, continua contando o celular antes do IP: barrado no próprio limite, não gasta o IP.
    const cel = await entrarNaMesa(codigoDaMesa, "Rita");
    const wifi = novoIp();
    await contadorEm(chaveDoLimite("mesa:ler:cel", cel.split("=")[1]!), L.ler.celular);
    expect((await chamar(api.verMesa, codigoDaMesa, { metodo: "GET", ip: wifi, cookie: cel })).status).toBe(429);
    expect(await contagemDe(chaveDoLimite("mesa:ler:ip", wifi))).toBe(0);
  });

  it("B2 (Portão 3, parte A): a comanda aceita no máximo ENTRADAS_POR_MINUTO_NA_COMANDA entradas por minuto, de redes diferentes; no minuto seguinte entra", { timeout: 90_000 }, async () => {
    // A comanda deste teste (a do beforeEach, numa loja só dele), sem as entradas dos outros testes.
    const codigo = codigoDaMesa;
    const entrar = (i: number) => chamar(api.entrar, codigo, { ip: novoIp(), corpo: JSON.stringify({ nome: `Entra ${i}` }) });
    const st = await vezes(ENTRADAS_POR_MINUTO_NA_COMANDA + 1, entrar);
    expect(st.slice(0, -1).every((x) => x === 200)).toBe(true);
    expect(st.at(-1)).toBe(429);
    // O minuto seguinte (um ano à frente: não cruza com o minuto de outro teste). O banco conta pelo relógio de verdade (S8f,
    // 0228): espera o minuto do relógio do banco virar depois da 12ª entrada.
    janela = new Date(janela.getTime() + 365 * 24 * 60 * 60 * 1000);
    const minutoDaUltima = (await sql<{ m: Date }>`SELECT date_trunc('minute', max(criada_em)) AS m FROM mesa_sessao`.execute(db)).rows[0]!.m;
    while ((await sql<{ virou: boolean }>`SELECT date_trunc('minute', now()) > ${minutoDaUltima}::timestamptz AS virou`.execute(db)).rows[0]!.virou !== true)
      await new Promise((r) => setTimeout(r, 1000));
    expect((await entrar(99)).status).toBe(200);
  });

  it("sem IP conhecido (fora do nosso proxy) o pedido sem sessão conta na mesa, como antes: nunca fica sem limite", async () => {
    process.env.CONFIAR_PROXY = "0";
    try {
      const mesa = await qrDeVerdade();
      const st = await vezes(L.chamar.mesa + 1, () => chamar(api.chamar, mesa, { ip: novoIp(), corpo: JSON.stringify({ motivo: "conta" }) }));
      expect(st.slice(0, -1).every((x) => x === 200)).toBe(true);
      expect(st.at(-1)).toBe(429);
    } finally {
      process.env.CONFIAR_PROXY = "1";
    }
  });

  it("G4, item 17: o QR que não vale (inventado ou trocado) conta num contador só dele: quem insiste nele não gasta o entrar do salão", async () => {
    // Uma comanda aberta numa loja só deste teste, e um QR velho (a mesa ganhou um QR novo depois).
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, 'Loja G4 da API da mesa' FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00')`.execute(db);
    const velho = (await gerarQrDaMesa(db, { ...supervisor, unidadeId: u }, { mesa: "m1" })).codigo;
    const { codigo } = await gerarQrDaMesa(db, { ...supervisor, unidadeId: u }, { mesa: "m1" });
    await abrirPedido(db, { ...atendente, unidadeId: u }, { tipo: "mesa", mesa: "m1" });
    const wifi = novoIp();
    // Bem mais que o entrar do IP (20), em todas as rotas, com o QR velho e com códigos inventados: 404, com a frase.
    const rotas = [[api.entrar, "POST"], [api.verMesa, "GET"], [api.chamar, "POST"], [api.lancar, "POST"]] as const;
    const st: number[] = [];
    for (let i = 0; i < 3 * L.entrar.ip; i++) {
      const [rota, metodo] = rotas[i % rotas.length]!;
      const r = await chamar(rota, i % 2 ? velho : codigoQualquer(), { metodo, ip: wifi, cookie: i % 3 ? cookieFalso() : undefined, corpo: metodo === "POST" ? JSON.stringify({ nome: "Gabi", motivo: "conta" }) : undefined });
      st.push(r.status);
      expect((await r.json()).mensagem).toBe("Este QR Code não vale mais. Peça ao atendente.");
    }
    expect(st.every((x) => x === 404)).toBe(true);
    // Contou só no contador do QR inválido: nada no entrar, no ler, no chamar nem no marcar do IP, nem na mesa.
    expect(await contagemDe(chaveDoLimite("mesa:invalido:ip", wifi))).toBe(3 * L.entrar.ip);
    for (const grupo of Object.keys(L)) expect(await contagemDe(chaveDoLimite(`mesa:${grupo}:ip`, wifi)), grupo).toBe(0);
    expect(await contagemDe(chaveDoLimite("mesa:entrar:mesa", velho))).toBe(0);
    // O salão, no mesmo Wi-Fi, ainda entra na mesa de verdade.
    const cel = await entrarNaMesa(codigo, "Hugo", wifi);
    expect((await chamar(api.verMesa, codigo, { metodo: "GET", ip: wifi, cookie: cel })).status).toBe(200);
    // O contador do QR inválido tem limite: passou, 429 só para o código que não vale; o código certo do mesmo IP passa.
    const rede = novoIp();
    await contadorEm(chaveDoLimite("mesa:invalido:ip", rede), api.LIMITES_DO_QR_INVALIDO.ip - 1);
    expect(await vezes(2, () => chamar(api.verMesa, velho, { metodo: "GET", ip: rede }))).toEqual([404, 429]);
    expect((await chamar(api.entrar, codigo, { ip: rede, corpo: JSON.stringify({ nome: "Iris" }) })).status).toBe(200);
    // E o fusível geral dele (todos os IPs): esgotado, o código que não vale recebe 429 de qualquer rede; a mesa de verdade, não.
    await sql`UPDATE limite_publico SET contagem = ${api.LIMITES_DO_QR_INVALIDO.todos} WHERE chave = 'mesa:invalido:todos' AND janela = date_trunc('minute', ${janela}::timestamptz)`.execute(db);
    expect((await chamar(api.chamar, codigoQualquer(), { ip: novoIp(), corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(429);
    expect((await chamar(api.chamar, codigo, { ip: novoIp(), corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    expect((await chamar(api.entrar, codigo, { ip: novoIp(), corpo: JSON.stringify({ nome: "Jade" }) })).status).toBe(200);
  });

  it("G4, item 20: pela API, trocar o motivo do chamado logo depois não gera aviso novo; o motivo novo aparece na comanda", async () => {
    const { codigo, unidadeId: unidade } = await qrNumaLojaNova();
    await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${unidade}, 'Dia todo', '00:00', '24:00')`.execute(db);
    const { pedidoId } = await abrirPedido(db, { ...atendente, unidadeId: unidade }, { tipo: "mesa", mesa: "m1" });
    const cel = await entrarNaMesa(codigo, "Kiko");
    for (const motivo of ["conta", "ajustar", "outro"]) expect((await chamar(api.chamar, codigo, { ip: novoIp(), cookie: cel, corpo: JSON.stringify({ motivo }) })).status).toBe(200);
    const avisos = await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'mesa.chamado' AND unidade_id = ${unidade} AND dados ? 'sessaoId'`.execute(db);
    expect(avisos.rows.map((a) => a.texto)).toEqual([expect.stringMatching(/\(pedir a conta\)/)]);
    expect((await verPedido(db, { ...atendente, unidadeId: unidade }, pedidoId)).clientes[0]!.chamou).toBe("outro");
  });

  it("regra 7 do responsável (migração 0199): a página do celular mostra o estado do chamado, só com a situação e a hora (nada interno)", async () => {
    const { codigo, unidadeId: unidade } = await qrNumaLojaNova();
    await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${unidade}, 'Dia todo', '00:00', '24:00')`.execute(db);
    await abrirPedido(db, { ...atendente, unidadeId: unidade }, { tipo: "mesa", mesa: "m1" });
    const cel = await entrarNaMesa(codigo, "Lara");
    const ler = async () => ((await (await chamar(api.verMesa, codigo, { metodo: "GET", ip: novoIp(), cookie: cel })).json()) as { eu: { chamado: unknown } }).eu.chamado;
    expect(await ler()).toBeNull();
    expect((await chamar(api.chamar, codigo, { ip: novoIp(), cookie: cel, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    const c = (await ler()) as Record<string, unknown>;
    expect(Object.keys(c).sort()).toEqual(["as", "motivos", "situacao"]);
    expect(c).toEqual({ situacao: "enviado", as: expect.stringMatching(/^\d\d:\d\d$/), motivos: ["conta"] });
    // A leitura leve (a cada 2 s) também traz o estado, lido na hora (fora do retrato guardado da comanda).
    const leve = (await (await chamar(api.verMesa, codigo, { metodo: "GET", ip: novoIp(), cookie: cel, caminho: "?cardapio=0" })).json()) as { eu: { chamado: unknown } };
    expect(leve.eu.chamado).toEqual(c);
  });
});

/**
 * Portão 3, gargalo G2 (decisão 0034): o cardápio da unidade fica alguns segundos na memória do servidor da loja (o mesmo
 * LOJA_CACHE_SEGUNDOS da loja online). Só a leitura usa: lançar confere a venda no banco, na transação.
 */
describe("cardápio da mesa na memória (G2)", () => {
  const cacheAntes = process.env.LOJA_CACHE_SEGUNDOS;
  let calculos = 0;
  beforeAll(() => {
    process.env.LOJA_CACHE_SEGUNDOS = "5";
    api.usarCalculoDoCardapio((d, unidadeId) => {
      calculos++;
      return cardapioDaUnidade(d, unidadeId);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(() => {
    if (cacheAntes === undefined) delete process.env.LOJA_CACHE_SEGUNDOS;
    else process.env.LOJA_CACHE_SEGUNDOS = cacheAntes;
    api.usarCalculoDoCardapio((d, unidadeId) => cardapioDaUnidade(d, unidadeId));
  });
  const situacaoDe = async (codigo: string, cookie: string) => {
    const v = await chamar(api.verMesa, codigo, { metodo: "GET", cookie });
    expect(v.status).toBe(200);
    return ((await v.json()) as { cardapio: { id: number; situacao: string }[] }).cardapio.find((i) => i.id === produtoId)!.situacao;
  };

  it("leituras seguidas (de celulares e mesas diferentes da unidade) fazem 1 cálculo; passado o prazo, recalcula", async () => {
    const a = await gerarQrDaMesa(db, supervisor, { mesa: "m2" });
    const b = await gerarQrDaMesa(db, supervisor, { mesa: "m5" });
    api.usarCalculoDoCardapio((d, unidadeId) => {
      calculos++;
      return cardapioDaUnidade(d, unidadeId);
    });
    calculos = 0;
    const agora = Date.now();
    const relogio = vi.spyOn(Date, "now").mockReturnValue(agora);
    // Leituras juntas (uma mesa cheia abrindo a página ao mesmo tempo): o mesmo cálculo para todas.
    const juntas = await Promise.all([a.codigo, a.codigo, b.codigo, b.codigo].map((c) => chamar(api.verMesa, c, { metodo: "GET" })));
    expect(juntas.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await chamar(api.verMesa, a.codigo, { metodo: "GET" })).status).toBe(200);
    expect(calculos).toBe(1);
    relogio.mockReturnValue(agora + 4999);
    expect((await chamar(api.verMesa, b.codigo, { metodo: "GET" })).status).toBe(200);
    expect(calculos).toBe(1);
    relogio.mockReturnValue(agora + 5000);
    expect((await chamar(api.verMesa, a.codigo, { metodo: "GET" })).status).toBe(200);
    expect(calculos).toBe(2);
    // Sem memória (LOJA_CACHE_SEGUNDOS=0, os testes de tela): cada leitura calcula.
    process.env.LOJA_CACHE_SEGUNDOS = "0";
    try {
      await chamar(api.verMesa, a.codigo, { metodo: "GET" });
      await chamar(api.verMesa, a.codigo, { metodo: "GET" });
      expect(calculos).toBe(4);
    } finally {
      process.env.LOJA_CACHE_SEGUNDOS = "5";
    }
  });

  it("cálculo que falhou não fica guardado: a próxima leitura calcula de novo", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m2" });
    let falhar = true;
    calculos = 0;
    api.usarCalculoDoCardapio((d, unidadeId) => {
      calculos++;
      if (falhar) return Promise.reject(new Error("banco parado (teste)"));
      return cardapioDaUnidade(d, unidadeId);
    });
    const erro = await chamar(api.verMesa, codigo, { metodo: "GET" });
    expect(erro.status).toBe(500);
    expect(await erro.text()).not.toMatch(/banco parado/);
    falhar = false;
    expect((await chamar(api.verMesa, codigo, { metodo: "GET" })).status).toBe(200);
    expect(calculos).toBe(2);
  });

  it("cada unidade tem o próprio cardápio guardado: a mesa de outra loja não vê o da primeira (M3)", async () => {
    calculos = 0;
    api.usarCalculoDoCardapio((d, unidadeId) => {
      calculos++;
      return cardapioDaUnidade(d, unidadeId);
    });
    // Uma 2ª loja só deste teste, aberta o dia todo (sem isso, depois das 23h o produto viria "fora do horário").
    const u2 = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, 'Loja 2 da API da mesa' FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
      SELECT ${u2}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
      ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
    const daLoja1 = await gerarQrDaMesa(db, supervisor, { mesa: "m4" });
    const daLoja2 = await gerarQrDaMesa(db, { ...supervisor, unidadeId: u2 }, { mesa: "m4" });
    const situacao = async (codigo: string) => {
      const v = await chamar(api.verMesa, codigo, { metodo: "GET" });
      expect(v.status).toBe(200);
      return ((await v.json()) as { cardapio: { id: number; situacao: string }[] }).cardapio.find((i) => i.id === produtoId)?.situacao;
    };
    // O prato acabou só na loja 1 (o "acabou" é da unidade de quem marca).
    await marcarAcabou(db, cozinheira, { produtoId, motivo: "Teste de outra unidade" });
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    try {
      expect(await situacao(daLoja1.codigo)).toBe("acabou");
      expect(await situacao(daLoja2.codigo)).toBe("disponivel");
      // Com o cardápio das duas guardado, cada mesa continua vendo o da própria loja.
      expect(await situacao(daLoja1.codigo)).toBe("acabou");
      expect(await situacao(daLoja2.codigo)).toBe("disponivel");
      expect(calculos).toBe(2);
    } finally {
      await marcarVoltou(db, cozinheira, { produtoId });
    }
  });

  it("item que acabou: a leitura pode mostrar o cardápio antigo até o prazo, mas lançar pelo celular é recusado na hora", async () => {
    api.usarCalculoDoCardapio((d, unidadeId) => cardapioDaUnidade(d, unidadeId));
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m3" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m3" });
    const cookie = (await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome: "Fabi" }) })).headers.get("set-cookie")!.split(";")[0]!;
    const agora = Date.now();
    const relogio = vi.spyOn(Date, "now").mockReturnValue(agora);
    try {
      expect(await situacaoDe(codigo, cookie)).toBe("disponivel");
      await marcarAcabou(db, cozinheira, { produtoId, motivo: "Teste do cardápio na memória" });
      // Dentro do prazo a página ainda mostra o guardado (o limite aceito: até LOJA_CACHE_SEGUNDOS)...
      relogio.mockReturnValue(agora + 4000);
      expect(await situacaoDe(codigo, cookie)).toBe("disponivel");
      // ...mas o servidor confere a venda no lançamento: recusado, e nada entra na comanda.
      const l = await chamar(api.lancar, codigo, { cookie, corpo: JSON.stringify({ chave: "g2-acabou-1", produtoId, quantidade: 1 }) });
      expect(l.status).toBe(409);
      expect(((await l.json()) as { mensagem: string }).mensagem).toMatch(/acabou/i);
      const itens = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item WHERE chave = 'g2-acabou-1'`.execute(db);
      expect(itens.rows[0]!.n).toBe(0);
      // Passado o prazo, a página mostra o "acabou".
      relogio.mockReturnValue(agora + 5000);
      expect(await situacaoDe(codigo, cookie)).toBe("acabou");
    } finally {
      await marcarVoltou(db, cozinheira, { produtoId });
    }
  });
});

/**
 * Portão 3, G2 no 5x (medido em 28/12/2026): a leitura leve (`?cardapio=0`, a cada 2 s) sem o cardápio, e a comanda montada
 * guardada por até 2 s, uma por comanda, para todos os celulares dela. O toque do celular esquece a comanda da mesa.
 */
describe("leitura leve e comanda na memória (G2 no 5x)", () => {
  const cacheAntes = process.env.LOJA_CACHE_SEGUNDOS;
  let montagens: number[] = [];
  let u: number;
  const da = (x: Ator) => ({ ...x, unidadeId: u });
  let ultimoIp = 0;
  const novoIp = () => `198.18.20.${++ultimoIp}`;
  beforeAll(async () => {
    process.env.LOJA_CACHE_SEGUNDOS = "5";
    // Uma loja só deste bloco, aberta o dia todo: mesas livres, sem as comandas dos outros testes.
    u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, 'Loja G2 da API da mesa' FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
      SELECT ${u}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
      ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
    await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00')`.execute(db);
  });
  beforeEach(() => {
    montagens = [];
    api.usarMontagemDaComanda((d, pedidoId) => {
      montagens.push(pedidoId);
      return retratoDaComanda(d, pedidoId);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(() => {
    if (cacheAntes === undefined) delete process.env.LOJA_CACHE_SEGUNDOS;
    else process.env.LOJA_CACHE_SEGUNDOS = cacheAntes;
    api.usarMontagemDaComanda((d, pedidoId) => retratoDaComanda(d, pedidoId));
  });

  /** Mesa da loja do bloco com comanda aberta e `n` celulares dentro (o cookie de cada um). */
  async function mesaCom(mesa: string, n: number) {
    const { codigo } = await gerarQrDaMesa(db, da(supervisor), { mesa });
    const { pedidoId } = await abrirPedido(db, da(atendente), { tipo: "mesa", mesa });
    const cookies: string[] = [];
    for (let i = 0; i < n; i++) cookies.push((await chamar(api.entrar, codigo, { ip: novoIp(), corpo: JSON.stringify({ nome: `G2 ${i}` }) })).headers.get("set-cookie")!.split(";")[0]!);
    return { codigo, pedidoId, cookies };
  }
  const ler = async (codigo: string, cookie?: string, leve = true) => {
    const r = await chamar(api.verMesa, codigo, { metodo: "GET", cookie, ip: novoIp(), caminho: leve ? "?cardapio=0" : "" });
    expect(r.status).toBe(200);
    return (await r.json()) as Record<string, unknown> & { naComanda: { nome: string; meu: boolean }[]; cardapio?: unknown[] };
  };

  it("a leitura leve tem tudo da leitura inteira menos o cardápio, e nada de dado interno; sem o parâmetro, a resposta de sempre", async () => {
    const { codigo, cookies } = await mesaCom("m1", 1);
    await chamar(api.lancar, codigo, { cookie: cookies[0], ip: novoIp(), corpo: JSON.stringify({ chave: "g2-leve-1", produtoId, quantidade: 1 }) });
    const leve = await ler(codigo, cookies[0]);
    const inteira = await ler(codigo, cookies[0], false);
    expect(leve).not.toHaveProperty("cardapio");
    expect(inteira.cardapio!.length).toBeGreaterThan(0);
    expect(leve).toEqual({ ...inteira, cardapio: undefined });
    expect(leve.naComanda).toMatchObject([{ meu: true }]);
    // O mesmo filtro de dado interno da resposta pública (funcionário, custo, estoque, ids internos de usuário ou do pedido).
    expect(dadosPessoaisNaResposta({ ...leve, clube: null }, { contem: [atendente.nome, atendente.login] })).toEqual([]);
    expect(JSON.stringify(leve)).not.toMatch(/custo|saldo|estoque|lancadoPor|sessaoId|produtoId|pedidoId/i);
    // Outro valor no parâmetro: a resposta inteira (só "0" pede a leve).
    expect(await (await chamar(api.verMesa, codigo, { metodo: "GET", cookie: cookies[0], caminho: "?cardapio=1" })).json()).toHaveProperty("cardapio");
    // Sem ter entrado: a leve é só o nome da mesa e que ela está aberta.
    expect(await ler(codigo)).toEqual({ mesa: expect.any(String), aberta: true, eu: null, naComanda: [], naCozinha: [], previsoes: [], servicoPorcento: 0, totalDaMesaCentavos: 0, meuTotalCentavos: 0, clube: null });
  });

  it("os celulares da mesma comanda leem juntos com 1 montagem; passado o prazo (2 s), monta de novo; sem memória, a cada leitura", async () => {
    const { codigo, pedidoId, cookies } = await mesaCom("m2", 4);
    const agora = Date.now();
    const relogio = vi.spyOn(Date, "now").mockReturnValue(agora);
    await Promise.all(cookies.map((c) => ler(codigo, c)));
    await ler(codigo, cookies[0], false);
    expect(montagens).toEqual([pedidoId]);
    relogio.mockReturnValue(agora + api.COMANDA_MS - 1);
    await ler(codigo, cookies[1]);
    expect(montagens).toEqual([pedidoId]);
    relogio.mockReturnValue(agora + api.COMANDA_MS);
    await ler(codigo, cookies[2]);
    expect(montagens).toEqual([pedidoId, pedidoId]);
    process.env.LOJA_CACHE_SEGUNDOS = "0";
    try {
      await ler(codigo, cookies[0]);
      await ler(codigo, cookies[0]);
      expect(montagens.length).toBe(4);
    } finally {
      process.env.LOJA_CACHE_SEGUNDOS = "5";
    }
  });

  it("o toque do celular esquece a comanda: a leitura logo depois já mostra o que ele marcou (sem marcar de novo)", async () => {
    const { codigo, cookies } = await mesaCom("m3", 2);
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    expect((await ler(codigo, cookies[0])).naComanda).toEqual([]);
    expect((await ler(codigo, cookies[1])).naComanda).toEqual([]);
    expect(montagens.length).toBe(1);
    const l = await chamar(api.lancar, codigo, { cookie: cookies[0], ip: novoIp(), corpo: JSON.stringify({ chave: "g2-toque-1", produtoId, quantidade: 1 }) });
    expect(l.status).toBe(200);
    // Com o relógio parado (dentro do prazo), as duas leituras seguintes já trazem o item: uma montagem nova, a mesma para os dois.
    expect((await ler(codigo, cookies[0])).naComanda).toMatchObject([{ meu: true }]);
    expect((await ler(codigo, cookies[1])).naComanda).toMatchObject([{ meu: false }]);
    expect(montagens.length).toBe(2);
    // Toque recusado também esquece (não custa nada, e a página relê logo depois).
    expect((await chamar(api.lancar, codigo, { cookie: cookies[1], ip: novoIp(), corpo: JSON.stringify({ chave: "g2-toque-2", produtoId: 2_000_000_000, quantidade: 1 }) })).status).not.toBe(200);
    await ler(codigo, cookies[1]);
    expect(montagens.length).toBe(3);
  });

  it("cada comanda tem a própria memória, e só celular que está nela a lê: o de outra mesa, sem cookie ou com cookie inventado não monta nem vê", async () => {
    const a = await mesaCom("m4", 1);
    const b = await mesaCom("m5", 1);
    const agora = Date.now();
    const relogio = vi.spyOn(Date, "now").mockReturnValue(agora);
    await chamar(api.lancar, a.codigo, { cookie: a.cookies[0], ip: novoIp(), corpo: JSON.stringify({ chave: "g2-mesa-a", produtoId, quantidade: 2 }) });
    montagens = [];
    expect((await ler(a.codigo, a.cookies[0])).naComanda).toMatchObject([{ meu: true }]);
    expect((await ler(b.codigo, b.cookies[0])).naComanda).toEqual([]);
    expect(montagens.sort()).toEqual([a.pedidoId, b.pedidoId].sort());
    // Passado o prazo, o celular da mesa B lendo a mesa A, sem cookie ou com cookie inventado: nada da comanda da A, e a
    // comanda nem é montada (só depois de conferir que o celular está nela).
    relogio.mockReturnValue(agora + api.COMANDA_MS);
    for (const cookie of [b.cookies[0], undefined, `erp_mesa=${randomBytes(24).toString("base64url")}`]) {
      const v = await ler(a.codigo, cookie);
      expect(v).toMatchObject({ eu: null, naComanda: [], naCozinha: [], totalDaMesaCentavos: 0 });
    }
    expect(montagens.length).toBe(2);
  });

  /** Um caixa aberto na loja do bloco (para dividir e receber). */
  async function caixaAberto() {
    const login = `mesa.g2.cx.${randomBytes(4).toString("hex")}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa G2 da mesa ${login}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const caixa = { ...(await atorDoCargo(db, "caixa", login)), unidadeId: u };
    const terminalId = (await criarTerminal(db, da(gerente), { nome: `G2 ${login.slice(-8)}` })).id;
    await abrirCaixa(db, caixa, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: randomBytes(8).toString("hex") });
    return caixa;
  }
  const marcar = async (codigo: string, cookie: string) => {
    const r = await chamar(api.lancar, codigo, { cookie, ip: novoIp(), corpo: JSON.stringify({ chave: `g2-${randomBytes(6).toString("hex")}`, produtoId, quantidade: 1 }) });
    expect(r.status).toBe(200);
  };
  const enviarAberta = async (pedidoId: number) => {
    const aberta = (await verPedido(db, da(atendente), pedidoId)).rodadas.find((r) => r.estado !== "enviada")!;
    await enviarRodada(db, da(atendente), { pedidoId, rodadaId: aberta.id });
  };

  it("conta dividida com a memória quente: o item que acabou de ir para a cozinha não conta duas vezes no meu total (revisão do PR 678, B1)", async () => {
    const caixa = await caixaAberto();
    const { codigo } = await gerarQrDaMesa(db, da(supervisor), { mesa: "m6" });
    const { pedidoId } = await abrirPedido(db, da(atendente), { tipo: "mesa", mesa: "m6" });
    const cookie = (await chamar(api.entrar, codigo, { ip: novoIp(), corpo: JSON.stringify({ nome: "Ana" }) })).headers.get("set-cookie")!.split(";")[0]!;
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    // 1º item de R$ 25 enviado; o caixa divide a conta inteira para um pagador só (a Ana).
    await marcar(codigo, cookie);
    await enviarAberta(pedidoId);
    await dividirConta(db, caixa, { pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana"], pesos: null }], chave: randomBytes(8).toString("hex") });
    // 2º item marcado; a leitura deixa a comanda quente com ele ainda "não foi".
    await marcar(codigo, cookie);
    expect((await ler(codigo, cookie)).naComanda).toHaveLength(1);
    // O atendente envia pela gestão (nada esquece a comanda guardada) e o celular lê de novo, dentro dos 2 s.
    await enviarAberta(pedidoId);
    const v = await ler(codigo, cookie);
    const conta = await calcularConta(db, pedidoId);
    expect(conta.pagadores.find((x) => x.pagador === "Ana")!.totalCentavos).toBe(5000);
    expect(v.meuTotalCentavos).toBe(5000);
    expect(v.naComanda).toEqual([]);
  });

  it("com a memória quente, celular tirado, comanda paga e comanda cancelada saem da mesa na hora (revisão do PR 678, L4)", async () => {
    const caixa = await caixaAberto();
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const vazio = { eu: null, naComanda: [], naCozinha: [], previsoes: [], totalDaMesaCentavos: 0, meuTotalCentavos: 0, clube: null };

    // Tirado pelo atendente: o outro celular da mesma comanda continua vendo; o tirado não vê mais nada.
    const t = await mesaCom("m7", 2);
    await marcar(t.codigo, t.cookies[0]!);
    expect((await ler(t.codigo, t.cookies[0])).naComanda).toHaveLength(1);
    const tirado = (await verPedido(db, da(atendente), t.pedidoId)).clientes.find((c) => c.rotulo === "G2 0")!.sessaoId;
    await cuidarDoCelular(db, da(atendente), "removida", { pedidoId: t.pedidoId, sessaoId: tirado });
    expect(await ler(t.codigo, t.cookies[0])).toMatchObject({ aberta: true, ...vazio });
    // O que o tirado marcou sai junto (o atendente tira o celular e os itens dele da rodada aberta): a versão da comanda
    // mudou, e o outro celular já lê o retrato novo, sem o item.
    expect(await ler(t.codigo, t.cookies[1])).toMatchObject({ eu: { rotulo: "G2 1" }, naComanda: [] });

    // Paga pelo caixa (RC-21): a mesa fecha para o celular.
    const p = await mesaCom("m8", 1);
    await marcar(p.codigo, p.cookies[0]!);
    await enviarAberta(p.pedidoId);
    expect((await ler(p.codigo, p.cookies[0])).naCozinha).toHaveLength(1);
    await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: (await calcularConta(db, p.pedidoId)).saldoCentavos, chave: randomBytes(8).toString("hex") });
    expect(await ler(p.codigo, p.cookies[0])).toMatchObject({ aberta: false, contaPaga: true, ...vazio });

    // Cancelada (o atendente desiste da comanda, nada enviado): a mesa fica livre.
    const c = await mesaCom("m9", 1);
    await marcar(c.codigo, c.cookies[0]!);
    expect((await ler(c.codigo, c.cookies[0])).naComanda).toHaveLength(1);
    await desistirDoPedido(db, da(atendente), { pedidoId: c.pedidoId });
    expect(await ler(c.codigo, c.cookies[0])).toMatchObject({ aberta: false, ...vazio });
  });
});
