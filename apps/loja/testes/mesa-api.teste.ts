/**
 * API pública da comanda pela mesa (E13 parte 3; RC-20; skill pagina-publica). Contra PostgreSQL real,
 * só dados fictícios: origem do POST, cookie do celular (HttpOnly), limite de requisições, corpo grande,
 * erro sem detalhe interno e nada de dado interno na resposta (nome de funcionário, custo, estoque).
 */
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "@erp/banco";
import { type Banco } from "@erp/banco";
import {
  abrirPedido,
  cardapioDaUnidade,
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
  naMesmaJanela,
  prepararDados,
  telefoneDeTeste,
} from "../../../packages/dominio/testes/apoio";
import * as api from "../src/servidor/mesa";

let db: Banco;
let lojaDb: Banco;
let atendente: Ator;
let supervisor: Ator;
let produtoId: number;
const BASE = "http://localhost:3001";

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // A mesa roda no papel restrito da loja (erp_loja, decisão 0059), com as permissões da implantação.
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  const gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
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
  } = {},
) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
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
    const semEntrar = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'mesa' = 'm10'`.execute(db);
    expect(semEntrar.rows[0]!.n).toBe(1);
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m10" });
    const e = await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome: "Caio" }) });
    const cookie = e.headers.get("set-cookie")!.split(";")[0]!;
    expect((await chamar(api.chamar, codigo, { cookie, corpo: JSON.stringify({ motivo: "conta" }) })).status).toBe(200);
    expect((await chamar(api.lancar, codigo, { cookie, corpo: JSON.stringify({ chave: "api-mesa-chamar-1", produtoId, quantidade: 1 }) })).status).toBe(200);
    const fim = await chamar(api.encerrei, codigo, { cookie, corpo: "{}" });
    expect(fim.status, await fim.clone().text()).toBe(200);
    const depois = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'mesa' = 'm10'`.execute(db);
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

  it("corpo grande demais e JSON quebrado são recusados", async () => {
    const grande = await chamar(api.chamar, codigoQualquer(), {
      corpo: JSON.stringify({ motivo: "x".repeat(9000) }),
    });
    expect(grande.status).toBe(400);
    const quebrado = await chamar(api.chamar, codigoQualquer(), { corpo: "{" });
    expect(quebrado.status).toBe(400);
  });

  it("limite de requisições por mesa: passou do máximo, 429", async () => {
    // O limite conta por janela de minuto fixa (date_trunc no relógio do banco): se as 21 chamadas atravessassem a virada
    // do minuto, a contagem recomeçava e a 21ª dava 404 (falhou assim na suíte de 16/12/2026; reproduzido começando a 20 ms
    // da virada). Perto da virada espera o minuto novo, e se mesmo assim virar no meio, de novo com outra mesa.
    const status = await naMesmaJanela(db, ["minuto"], async () => {
      const codigo = codigoQualquer();
      const st: number[] = [];
      for (let i = 0; i < 21; i++) st.push((await chamar(api.chamar, codigo, { corpo: JSON.stringify({ motivo: "conta" }) })).status);
      return st;
    });
    expect(status.slice(0, 20).every((s) => s === 404)).toBe(true);
    expect(status[20]).toBe(429);
  });
});

/**
 * Portão 3, gargalo G1 (decisão 0034): cada grupo de rota (ler, entrar, marcar, chamar) tem o próprio contador. Antes, a
 * leitura a cada 2 s somava no mesmo contador do chamar e do entrar: em ~20 s o celular não chamava mais o atendente e,
 * depois de 1 minuto de leitura, a próxima pessoa não entrava na mesa (42 de 88 entradas com 429 na carga 1x).
 */
describe("limite da mesa por grupo de rota (G1)", () => {
  const L = api.LIMITES_DA_MESA;
  const proxyAntes = process.env.CONFIAR_PROXY;
  beforeAll(() => {
    // O IP só conta atrás do nosso proxy (x-forwarded-for).
    process.env.CONFIAR_PROXY = "1";
  });
  afterAll(() => {
    if (proxyAntes === undefined) delete process.env.CONFIAR_PROXY;
    else process.env.CONFIAR_PROXY = proxyAntes;
  });
  const cookieDe = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;
  const cookieFalso = () => `erp_mesa=${randomBytes(24).toString("base64url")}`;
  // Um IP de documentação diferente em cada teste (198.51.100.0/24): os contadores de um teste não somam no outro.
  let ultimoIp = 0;
  const novoIp = () => `198.51.100.${++ultimoIp}`;
  async function vezes(n: number, fazer: (i: number) => Promise<Response>) {
    const st: number[] = [];
    for (let i = 0; i < n; i++) st.push((await fazer(i)).status);
    return st;
  }

  it("ler a cada 2 s por 2 minutos, em 2 celulares no mesmo Wi-Fi, não impede chamar, marcar nem a próxima pessoa entrar", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m7" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m7" });
    const wifi = novoIp();
    const ana = cookieDe(await chamar(api.entrar, codigo, { ip: wifi, corpo: JSON.stringify({ nome: "Ana" }) }));
    const beto = cookieDe(await chamar(api.entrar, codigo, { ip: wifi, corpo: JSON.stringify({ nome: "Beto" }) }));
    // 2 minutos de leitura a cada 2 s = 60 leituras por celular, de propósito todas na MESMA janela de minuto do limite
    // (na vida real são 30 por janela: aqui é o dobro). Se mesmo assim virar o minuto no meio, de novo.
    const r = await naMesmaJanela(
      db,
      ["minuto"],
      async () => {
        const leituras = await vezes(120, (i) => chamar(api.verMesa, codigo, { metodo: "GET", ip: wifi, cookie: i % 2 ? beto : ana }));
        return {
          leituras,
          chamar: (await chamar(api.chamar, codigo, { ip: wifi, cookie: ana, corpo: JSON.stringify({ motivo: "conta" }) })).status,
          marcar: (await chamar(api.lancar, codigo, { ip: wifi, cookie: ana, corpo: JSON.stringify({ chave: `g1-ler-${randomBytes(6).toString("hex")}`, produtoId, quantidade: 1 }) })).status,
          entrar: (await chamar(api.entrar, codigo, { ip: wifi, corpo: JSON.stringify({ nome: "Caio" }) })).status,
          lerDepois: (await chamar(api.verMesa, codigo, { metodo: "GET", ip: wifi, cookie: ana })).status,
        };
      },
      20,
    );
    expect(r.leituras.every((s) => s === 200)).toBe(true);
    expect(r).toMatchObject({ chamar: 200, marcar: 200, entrar: 200, lerDepois: 200 });
  });

  it("a rajada em cada grupo continua recebendo 429, e um grupo barrado não barra os outros", async () => {
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa: "m8" });
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m8" });
    const r = await naMesmaJanela(
      db,
      ["minuto"],
      async () => {
        const cel = cookieDe(await chamar(api.entrar, codigo, { corpo: JSON.stringify({ nome: "Dani" }) }));
        // ler: o celular passa de 90 por minuto (a página em 3 abas, cada uma a cada 2 s).
        const ler = await vezes(L.ler.celular, () => chamar(api.verMesa, codigo, { metodo: "GET", cookie: cel }));
        const lerBarrado = (await chamar(api.verMesa, codigo, { metodo: "GET", cookie: cel })).status;
        // O mesmo celular, barrado no ler, ainda marca e chama.
        const marcarDepoisDoLer = (await chamar(api.lancar, codigo, { cookie: cel, corpo: JSON.stringify({ chave: `g1-raj-${randomBytes(6).toString("hex")}`, produtoId, quantidade: 1 }) })).status;
        const chamarDepoisDoLer = (await chamar(api.chamar, codigo, { cookie: cel, corpo: JSON.stringify({ motivo: "outro" }) })).status;
        // chamar: o celular passa de 10 (o 1º já foi acima); depois de barrado no chamar, o ler continua barrado e o marcar não.
        const chamarCel = await vezes(L.chamar.celular, () => chamar(api.chamar, codigo, { cookie: cel, corpo: JSON.stringify({ motivo: "outro" }) }));
        // marcar: o celular passa de 60 (o 1º já foi acima). Corpo inválido (400) também conta: o limite vem antes da regra.
        const marcarCel = await vezes(L.marcar.celular, () => chamar(api.lancar, codigo, { cookie: cel, corpo: "{}" }));
        return { ler, lerBarrado, marcarDepoisDoLer, chamarDepoisDoLer, chamarCel, marcarCel };
      },
      20,
    );
    expect(r.ler.every((s) => s === 200)).toBe(true);
    expect(r.lerBarrado).toBe(429);
    expect(r.marcarDepoisDoLer).toBe(200);
    expect(r.chamarDepoisDoLer).toBe(200);
    expect(r.chamarCel.slice(0, -1).every((s) => s === 200)).toBe(true);
    expect(r.chamarCel.at(-1)).toBe(429);
    expect(r.marcarCel.slice(0, -1).every((s) => s === 400)).toBe(true);
    expect(r.marcarCel.at(-1)).toBe(429);
  });

  it("entrar: barrado por IP, por celular e por mesa; chamar, por IP e por mesa", async () => {
    const r = await naMesmaJanela(
      db,
      ["minuto"],
      async () => {
        const ipDoEntrar = novoIp();
        const ipDoChamar = novoIp();
        const cel = cookieFalso();
        const mesaDoEntrar = codigoQualquer();
        const mesaDoChamar = codigoQualquer();
        const entrar = (codigo: string, o: { ip?: string; cookie?: string }) => chamar(api.entrar, codigo, { ...o, corpo: JSON.stringify({ nome: "Eva" }) });
        return {
          // Código que não existe: 404 até passar do limite (o limite vem antes da regra). Um código novo em cada um, para
          // contar só o IP ou só o celular.
          entrarIp: await vezes(L.entrar.ip + 1, () => entrar(codigoQualquer(), { ip: ipDoEntrar })),
          entrarCel: await vezes(L.entrar.celular + 1, () => entrar(codigoQualquer(), { cookie: cel })),
          entrarMesa: await vezes(L.entrar.mesa + 1, () => entrar(mesaDoEntrar, {})),
          // O IP barrado no entrar ainda lê e chama.
          lerDoIpBarrado: (await chamar(api.verMesa, codigoQualquer(), { metodo: "GET", ip: ipDoEntrar })).status,
          chamarIp: await vezes(L.chamar.ip + 1, () => chamar(api.chamar, codigoQualquer(), { ip: ipDoChamar, corpo: JSON.stringify({ motivo: "conta" }) })),
          chamarMesa: await vezes(L.chamar.mesa + 1, () => chamar(api.chamar, mesaDoChamar, { corpo: JSON.stringify({ motivo: "conta" }) })),
        };
      },
      20,
    );
    for (const k of ["entrarIp", "entrarCel", "entrarMesa", "chamarIp", "chamarMesa"] as const) {
      expect(r[k].slice(0, -1).every((s) => s === 404), k).toBe(true);
      expect(r[k].at(-1), k).toBe(429);
    }
    expect(r.lerDoIpBarrado).toBe(404);
  });

  it("o celular barrado no próprio limite não gasta o contador da mesa inteira (do mais particular ao mais geral)", async () => {
    const r = await naMesmaJanela(db, ["minuto"], async () => {
      const mesa = codigoQualquer();
      const abusado = cookieFalso();
      // Um celular insiste no chamar: passa dos 10 dele e continua tocando até o dobro do limite da mesa.
      const doAbusado = await vezes(2 * L.chamar.mesa, () => chamar(api.chamar, mesa, { cookie: abusado, corpo: JSON.stringify({ motivo: "conta" }) }));
      // Outro celular da mesma mesa ainda chama (a mesa contou só os 10 que passaram).
      const outro = (await chamar(api.chamar, mesa, { cookie: cookieFalso(), corpo: JSON.stringify({ motivo: "conta" }) })).status;
      return { doAbusado, outro };
    });
    expect(r.doAbusado.slice(0, L.chamar.celular).every((s) => s === 404)).toBe(true);
    expect(r.doAbusado.slice(L.chamar.celular).every((s) => s === 429)).toBe(true);
    expect(r.outro).toBe(404);
  });

  it("ler: barrado por IP (a rede inteira) e por mesa, cada um no contador do ler", async () => {
    // Os máximos do ler são milhares por minuto: o contador do minuto começa a 2 do máximo, gravado direto no banco com a
    // chave do grupo (a mesma conta do limitador), e as 3 leituras seguintes passam, passam e dão 429. Com um contador só
    // para todas as rotas (o defeito do G1), a chave do ler não seria a que conta, e nada daria 429.
    const r = await naMesmaJanela(db, ["minuto"], async () => {
      const rede = novoIp();
      const mesa = codigoQualquer();
      for (const [chave, maximo] of [
        [chaveDoLimite("mesa:ler:ip", rede), L.ler.ip],
        [chaveDoLimite("mesa:ler:mesa", mesa), L.ler.mesa],
      ] as const)
        await sql`INSERT INTO limite_publico (chave, janela, contagem) VALUES (${chave}, date_trunc('minute', now()), ${maximo - 2})`.execute(db);
      return {
        porIp: await vezes(3, () => chamar(api.verMesa, codigoQualquer(), { metodo: "GET", ip: rede })),
        porMesa: await vezes(3, () => chamar(api.verMesa, mesa, { metodo: "GET" })),
        // O IP barrado no ler ainda chama (o chamar tem o próprio contador).
        chamarDaRede: (await chamar(api.chamar, codigoQualquer(), { ip: rede, corpo: JSON.stringify({ motivo: "conta" }) })).status,
      };
    });
    expect(r.porIp).toEqual([404, 404, 429]);
    expect(r.porMesa).toEqual([404, 404, 429]);
    expect(r.chamarDaRede).toBe(404);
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

  it("item que acabou: a leitura pode mostrar o cardápio antigo até o prazo, mas lançar pelo celular é recusado na hora", async () => {
    api.usarCalculoDoCardapio((d, unidadeId) => cardapioDaUnidade(d, unidadeId));
    const cozinheira = await atorDoCargo(db, "cozinheira");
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
