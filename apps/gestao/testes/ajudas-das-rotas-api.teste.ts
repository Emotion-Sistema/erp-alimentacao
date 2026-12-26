/**
 * O que as rotas da gestão respondem quando o id vem no endereço, quando servem um arquivo e quando o pedido vem de outro
 * site: status, cabeçalhos e corpo, contra PostgreSQL real. Id ausente ou escrito de um jeito que não é número recebe a
 * mesma recusa; número que não existe chega ao domínio; sem sessão e cargo sem permissão continuam recusados.
 * Só dados fictícios.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOTP } from "otpauth";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  lancarItem,
  pedirAutorizacao,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  semear,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  type Ator,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo } from "../../../packages/dominio/testes/apoio";
import * as r from "../src/servidor/rotas";

const S = randomUUID().slice(0, 6);
let db: Banco;
let gerente: Ator;
let caixa: Ator;
let pedidoId: number;
let pixId: number;
let autorizacaoId: number;
let sessaoId: number;
let foto: { conteudo: Buffer; sha256: string; produto: number; nota: number };
/** Um cookie por pessoa, para todos os testes. */
const cookies: Record<string, string | undefined> = { ninguem: undefined };

function req(caminho: string, quem: string, corpo?: unknown, cabecalhos: Record<string, string> = {}) {
  const headers = new Headers(cabecalhos);
  if (cookies[quem]) headers.set("cookie", cookies[quem]);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(`http://gestao.teste/api/${caminho}`, { method: corpo === undefined ? "GET" : "POST", headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

async function entrar(quem: string, login = quem.replace("_", ".")): Promise<void> {
  const e = await r.entrarNaSessao(req("sessao", "ninguem", { login, senha: SENHA_DE_TESTE }));
  expect(e.status, login).toBe(200);
  cookies[quem] = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator !== "pendente") return;
  await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
  const { segredo } = (await (await r.novoSegundoFator(req("segundo-fator", quem, {}))).json()) as { segredo: string };
  const codigo = TOTP.generate({ secret: new TOTP({ secret: segredo }).secret });
  expect((await r.confirmarSegundo(req("sessao/segundo-fator", quem, { codigo }))).status).toBe(200);
}

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
  await abrirSempre(db);
  const provedor = new ProvedorPixSimulado(db, { segredo: "segredo-ficticio-das-ajudas-das-rotas", env: { NODE_ENV: "test" } });
  r.usarProvedorPix(() => provedor);
  gerente = await atorDoCargo(db, "gerente_geral");
  const atendente = await atorDoCargo(db, "atendente");
  const login = `ajudas.cx.${S}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa ajudas ${S}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  await entrar("caixa", login);
  for (const quem of ["gerente_geral", "atendente", "cozinheira", "motoboy"]) await entrar(quem);

  const categoriaId = (await salvarCategoria(db, gerente, { nome: `Ajudas ${S}` })).id;
  const tipoProducaoId = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa ajudas ${S}`, area: "cozinha" })).id;
  const produtoId = (await salvarProduto(db, gerente, { nome: `Lanche ajudas ${S}`, categoriaId, precoCentavos: 2150, tipoProducaoId, tempoPreparoMin: 5 })).id;
  pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Teste" })).pedidoId;
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });

  const terminalId = (await criarTerminal(db, gerente, { nome: `Ajudas ${S}` })).id;
  await abrirCaixa(db, caixa, { terminalId, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: `ajudas-abrir-${S}` });
  sessaoId = (await sql<{ id: number }>`SELECT id FROM caixa_sessao WHERE operador_id = ${caixa.usuarioId}`.execute(db)).rows[0]!.id;
  autorizacaoId = (await pedirAutorizacao(db, caixa, { contexto: { operacao: "suprimento", valorCentavos: 500 }, chave: `ajudas-aut-${S}` })).id;
  const pix = await r.gerarPixNoCaixa(req("caixa/pix", "caixa", { pedidoId, chave: `ajudas-pix-${S}` }));
  expect(pix.status).toBe(200);
  pixId = ((await pix.json()) as { id: number }).id;

  // O mesmo arquivo fictício nos quatro lugares que guardam foto (o que importa aqui é como a rota o entrega).
  const conteudo = Buffer.concat([Buffer.from("RIFF"), randomBytes(64)]);
  const sha256 = createHash("sha256").update(conteudo).digest("hex");
  const ingredienteId = (await salvarIngrediente(db, gerente, { nome: `Farinha ajudas ${S}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId, quantidade: "1000", local: "em_uso", valorCentavos: 600 }] });
  const quem = gerente.usuarioId;
  const produto = (await sql<{ id: number }>`INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, enviada_por) VALUES (${produtoId}, ${conteudo}, 10, 10, ${sha256}, ${quem}) RETURNING id`.execute(db)).rows[0]!.id;
  const nota = (
    await sql<{ id: number }>`INSERT INTO estoque_nota_foto (movimento_id, conteudo, largura, altura, sha256, enviada_por)
      SELECT max(m.id), ${conteudo}, 10, 10, ${sha256}, ${quem} FROM estoque_movimento m WHERE m.tipo = 'entrada' RETURNING id`.execute(db)
  ).rows[0]!.id;
  await sql`INSERT INTO equipe_foto (codigo, sha256, conteudo, largura, altura, enviada_por) VALUES (${sha256.slice(0, 20)}, ${sha256}, ${conteudo}, 10, 10, ${quem})`.execute(db);
  await sql`INSERT INTO site_foto (codigo, sha256, conteudo, largura, altura, descricao, origem, enviada_por) VALUES (${sha256.slice(0, 20)}, ${sha256}, ${conteudo}, 10, 10, 'Foto de teste', 'pessoa', ${quem})`.execute(db);
  foto = { conteudo, sha256, produto, nota };
});
afterAll(async () => {
  r.usarProvedorPix(() => null);
  // Não polui os outros arquivos (o banco de teste é o mesmo): encerra o pedido e o caixa daqui.
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${gerente.usuarioId}) ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    VALUES (${sessaoId}, 0, '{}', 0, '{}', ${`ajudas-fim-${S}`}, ${caixa.usuarioId})`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${sessaoId}`.execute(db);
  await db.destroy();
});

const JSON_DA_GESTAO = { "cache-control": "no-store", "content-type": "application/json; charset=utf-8" };
/** Status, todos os cabeçalhos e o corpo. */
const tudo = async (x: Response) => ({ status: x.status, cabecalhos: Object.fromEntries(x.headers), corpo: (await x.json()) as Record<string, unknown> });
const recusa = (status: number, erro: string, mensagem: string) => ({ status, cabecalhos: JSON_DA_GESTAO, corpo: { erro, mensagem } });

/** Jeitos de escrever que não são um id (vazio, letra, sinal, expoente, hexadecimal, espaço, decimal, mais de 10 números). */
const TORTOS = ["", "abc", "-1", "1e3", "0x1", "%201", "1.0", "12345678901", "1".repeat(70)];
const NAO_EXISTE = 2_147_483_000;

type Rota = {
  nome: string;
  chamar: (q: Request) => Promise<Response>;
  parametro: string;
  /** Quem pode ver, quem não pode e o id que existe. */
  pode: string;
  naoPode: string;
  existe: () => number | null;
  /** Um pedaço do corpo que prova que foi o id pedido. */
  achou?: () => Record<string, unknown>;
  torto: [number, string, string];
  naoExiste: [number, string, string];
  /** Sem o parâmetro: igual a torto, a não ser aqui. */
  semParametro?: Record<string, unknown>;
};

const PEDIDO_INVALIDO: [number, string, string] = [400, "dados_invalidos", "Pedido inválido."];
const SEM_PEDIDO: [number, string, string] = [404, "nao_encontrado", "Pedido não encontrado."];
const ROTAS: Rota[] = [
  { nome: "pedidos/estimativa", chamar: r.verEstimativa, parametro: "id", pode: "atendente", naoPode: "motoboy", existe: () => pedidoId, torto: PEDIDO_INVALIDO, naoExiste: SEM_PEDIDO },
  { nome: "pedidos/comanda", chamar: r.verComanda, parametro: "id", pode: "atendente", naoPode: "motoboy", existe: () => pedidoId, achou: () => ({ id: pedidoId }), torto: SEM_PEDIDO, naoExiste: SEM_PEDIDO },
  { nome: "pedidos/clube", chamar: r.verClubeDaComanda, parametro: "id", pode: "atendente", naoPode: "motoboy", existe: () => pedidoId, torto: SEM_PEDIDO, naoExiste: SEM_PEDIDO },
  { nome: "pedidos/clube/mesa", chamar: r.verClubeDosCelularesDaMesa, parametro: "id", pode: "atendente", naoPode: "motoboy", existe: () => pedidoId, torto: SEM_PEDIDO, naoExiste: SEM_PEDIDO },
  { nome: "caixa/conta", chamar: r.verContaDoPedido, parametro: "id", pode: "caixa", naoPode: "atendente", existe: () => pedidoId, achou: () => ({ pedidoId }), torto: PEDIDO_INVALIDO, naoExiste: SEM_PEDIDO },
  {
    nome: "caixa/pix", chamar: r.verPixDoCaixa, parametro: "id", pode: "caixa", naoPode: "atendente", existe: () => pixId, achou: () => ({ id: pixId, pedidoId }),
    torto: [400, "dados_invalidos", "Cobrança inválido."], naoExiste: [404, "nao_encontrado", "Cobrança Pix não encontrada."], semParametro: { disponivel: true, simulacao: true },
  },
  {
    nome: "caixa/autorizacoes/situacao", chamar: r.verAutorizacaoDoCaixa, parametro: "id", pode: "caixa", naoPode: "atendente", existe: () => autorizacaoId, achou: () => ({ id: autorizacaoId }),
    torto: PEDIDO_INVALIDO, naoExiste: SEM_PEDIDO,
  },
  {
    // O caixa ainda está aberto: o id existe, mas não há fechamento dele.
    nome: "caixa/fechamentos/relatorio", chamar: r.verRelatorioDoFechamento, parametro: "id", pode: "gerente_geral", naoPode: "caixa", existe: () => null,
    torto: [400, "dados_invalidos", "Fechamento inválido."], naoExiste: [404, "nao_encontrado", "Fechamento não encontrado."],
  },
  {
    nome: "devolucoes-online/item", chamar: r.verUmaDevolucaoOnline, parametro: "id", pode: "gerente_geral", naoPode: "caixa", existe: () => null,
    torto: [400, "dados_invalidos", "Devolução inválido."], naoExiste: [404, "nao_encontrado", "Devolução não encontrada."],
  },
  {
    nome: "devolucoes-online/pedido", chamar: r.verPedidoOnlineDaDevolucao, parametro: "pedido", pode: "gerente_geral", naoPode: "caixa", existe: () => null,
    torto: PEDIDO_INVALIDO, naoExiste: [404, "nao_encontrado", "Pedido online não encontrado. Confira o número do pedido."],
  },
  {
    nome: "financeiro/funcionarios/extrato", chamar: r.verExtratoParaOFinanceiro, parametro: "id", pode: "gerente_geral", naoPode: "caixa", existe: () => caixa.usuarioId,
    achou: () => ({ funcionarioId: caixa.usuarioId }), torto: [400, "dados_invalidos", "Funcionário inválido."], naoExiste: [404, "nao_encontrado", "Funcionário não encontrado."],
  },
];

describe("id no endereço", () => {
  it.each(ROTAS)("$nome: id que existe, que não existe, torto e ausente; sem sessão e cargo sem permissão", async (rota) => {
    const pedir = async (quem: string, valor: string | number | null) => tudo(await rota.chamar(req(`${rota.nome}${valor === null ? "" : `?${rota.parametro}=${valor}`}`, quem)));
    const id = rota.existe();
    if (id !== null) {
      const certo = await pedir(rota.pode, id);
      expect({ status: certo.status, cabecalhos: certo.cabecalhos }).toEqual({ status: 200, cabecalhos: JSON_DA_GESTAO });
      if (rota.achou) expect(certo.corpo).toMatchObject(rota.achou());
    }
    expect(await pedir(rota.pode, NAO_EXISTE)).toEqual(recusa(...rota.naoExiste));
    for (const torto of TORTOS) expect(await pedir(rota.pode, torto), `"${torto}"`).toEqual(recusa(...rota.torto));
    expect(await pedir(rota.pode, null)).toEqual(rota.semParametro ? { status: 200, cabecalhos: JSON_DA_GESTAO, corpo: rota.semParametro } : recusa(...rota.torto));
    for (const valor of [id ?? NAO_EXISTE, "abc", null]) {
      expect((await pedir("ninguem", valor)).status, `sem sessão, ${valor}`).toBe(401);
      expect(await pedir(rota.naoPode, valor), `${rota.naoPode}, ${valor}`).toEqual(recusa(403, "sem_permissao", "Seu cargo não permite esta ação."));
    }
  });

  it("financeiro/faturamento/origem: o fechamento (?sessao=) é opcional; torto é recusado", async () => {
    const pedir = async (quem: string, resto: string) => tudo(await r.verOrigemDoFaturamento(req(`financeiro/faturamento/origem?de=2026-01-01&ate=2026-01-31&grupo=faturamento${resto}`, quem)));
    for (const bom of ["", "&sessao=1", `&sessao=${NAO_EXISTE}`]) expect((await pedir("gerente_geral", bom)).status, bom).toBe(200);
    // Todo jeito torto recebe a mesma recusa, por inteiro (o texto dela vem do domínio).
    const primeira = await pedir("gerente_geral", "&sessao=abc");
    expect(primeira).toMatchObject({ status: 400, cabecalhos: JSON_DA_GESTAO, corpo: { erro: "dados_invalidos" } });
    for (const torto of TORTOS) expect(await pedir("gerente_geral", `&sessao=${torto}`), `"${torto}"`).toEqual(primeira);
    expect((await pedir("ninguem", "&sessao=1")).status).toBe(401);
    expect((await pedir("caixa", "&sessao=1")).status).toBe(403);
  });
});

describe("arquivo de foto", () => {
  const SEGURANCA = { "content-type": "image/webp", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "content-disposition": "inline" };
  const GUARDA = "private, max-age=31536000, immutable";
  const codigo = () => foto.sha256.slice(0, 20);
  const semFoto = recusa(404, "nao_encontrado", "Foto não encontrada.");

  it.each([
    { nome: "produto", chamar: (quem: string, id: string) => r.verFotoDoProduto(req("cadastros/produtos/foto/x", quem), { id }), id: () => String(foto.produto), outros: () => ({ "cache-control": GUARDA, etag: `"${foto.sha256}"` }), naoPode: "motoboy" },
    { nome: "nota da entrada", chamar: (quem: string, id: string) => r.verFotoDaNota(req("estoque/entradas/foto/x", quem), { id }), id: () => String(foto.nota), outros: () => ({ "cache-control": GUARDA, etag: `"${foto.sha256}"` }), naoPode: "motoboy" },
    { nome: "equipe no site", chamar: (quem: string, id: string) => r.verFotoDaEquipe(req(`site/equipe/foto?codigo=${id}`, quem)), id: codigo, outros: () => ({ "cache-control": "private, no-store" }), naoPode: "caixa" },
    { nome: "biblioteca do site", chamar: (quem: string, id: string) => r.verFotoDoSite(req(`site/foto?codigo=${id}`, quem)), id: codigo, outros: () => ({ "cache-control": GUARDA, etag: `"${codigo()}"` }), naoPode: "caixa" },
  ])("$nome: a imagem inteira com os cabeçalhos exatos; código torto, sem sessão e sem permissão", async ({ chamar, id, outros, naoPode }) => {
    const x = await chamar("gerente_geral", id());
    expect(x.status).toBe(200);
    // Todos os cabeçalhos, nem mais nem menos.
    expect(Object.fromEntries(x.headers)).toEqual({ ...SEGURANCA, "content-length": String(foto.conteudo.length), ...outros() });
    expect(Buffer.from(await x.arrayBuffer()).equals(foto.conteudo)).toBe(true);
    for (const torto of ["abc", "0x1", ""]) expect(await tudo(await chamar("gerente_geral", torto)), `"${torto}"`).toEqual(semFoto);
    expect((await chamar("ninguem", id())).status).toBe(401);
    expect(await tudo(await chamar(naoPode, id()))).toEqual(recusa(403, "sem_permissao", "Seu cargo não permite esta ação."));
  });

  it("biblioteca do site: a foto que veio com o site sai do arquivo, com os mesmos cabeçalhos", async () => {
    const daCasa = (await sql<{ codigo: string }>`SELECT codigo FROM site_foto WHERE conteudo IS NULL ORDER BY id LIMIT 1`.execute(db)).rows[0]!.codigo;
    const x = await r.verFotoDoSite(req(`site/foto?codigo=${daCasa}`, "gerente_geral"));
    expect(x.status).toBe(200);
    const bytes = Buffer.from(await x.arrayBuffer());
    expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
    expect(Object.fromEntries(x.headers)).toEqual({ ...SEGURANCA, "content-length": String(bytes.length), "cache-control": GUARDA, etag: `"${daCasa}"` });
  });
});

describe("pedido vindo de outro site", () => {
  it.each([
    { nome: "avisos", chamar: r.verAvisos },
    { nome: "avisos/central", chamar: r.verCentralDeAlertas },
    { nome: "busca?q=teste", chamar: r.buscarGeral },
  ])("$nome: recusado antes de conferir a sessão; do próprio aplicativo, funciona", async ({ nome, chamar }) => {
    for (const quem of ["caixa", "ninguem"]) expect(await tudo(await chamar(req(nome, quem, undefined, { "sec-fetch-site": "cross-site" }))), quem).toEqual(recusa(403, "sem_permissao", "Origem não permitida."));
    // Sem o cabeçalho (navegador antigo) ou vindo daqui: segue para a sessão.
    for (const site of [undefined, "same-origin", "same-site", "none"]) {
      const cabecalhos: Record<string, string> = site ? { "sec-fetch-site": site } : {};
      expect((await chamar(req(nome, "caixa", undefined, cabecalhos))).status, String(site)).toBe(200);
      expect((await chamar(req(nome, "ninguem", undefined, cabecalhos))).status, `${site}, sem sessão`).toBe(401);
    }
  });
});
