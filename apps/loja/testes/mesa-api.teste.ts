/**
 * API pública da comanda pela mesa (E13 parte 3; RC-20; skill pagina-publica). Contra PostgreSQL real,
 * só dados fictícios: origem do POST, cookie do celular (HttpOnly), limite de requisições, corpo grande,
 * erro sem detalhe interno e nada de dado interno na resposta (nome de funcionário, custo, estoque).
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@erp/banco";
import { type Banco } from "@erp/banco";
import {
  abrirPedido,
  contaDaSessao,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  gerarQrDaMesa,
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
  } = {},
) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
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
