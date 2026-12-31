/**
 * Clube E-MOTION, parte 1 (S12, RC-21; decisão 0072; migração 0090). Contra PostgreSQL real, pelo papel da loja pública
 * (`erp_loja`, as mesmas permissões da implantação), duas conexões nas disputas, só dados fictícios (CPF de teste).
 * Cobre: entrar no Clube (aceite, CPF, 18 anos, Clube desligado, CPF em outra conta, um membro por conta, limites); o
 * dado sensível (alergias só com o aceite próprio, tirar apaga); corrigir, ofertas e sair (apaga); a exclusão da conta
 * sem nenhum dado do Clube no banco inteiro; os textos presos às versões; o desconto do app (revisão e "Pagar", a versão
 * gravada, categorias, horário, teto, só produtos, vale o maior); o banco recusando o desconto forjado; e a troca de regra
 * disputando com o "Pagar".
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  apagarContaDoCliente,
  calcularPrecoDoItem,
  chaveDoClube,
  CLUBE_FECHADO,
  clubeDaConta,
  conferirEstoque,
  contaDaSessao,
  cpfFicticio,
  CLUBE_FICA_COM_O_CONVENIO,
  ENTRADA_PARA_CONFERIR,
  criarUsuario,
  decidirPedidoDeVinculo,
  descontoDoClubeDaConta,
  ENDERECO_LONGO,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  ErroDeRegra,
  gerarMeuCodigoDaLoja,
  inserirItem,
  LIMITES_DO_CLUBE,
  ligarContaAoConvenio,
  ligarContaAoFuncionario,
  MENOR_DE_IDADE,
  membrosDoClube,
  mudarAlergiasDoClube,
  mudarEnderecoDoClube,
  mudarOfertasDoClube,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  sairDoClube,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  travarPedido,
  TEXTO_DO_ACEITE_DAS_ALERGIAS,
  TEXTO_DO_ACEITE_DAS_OFERTAS,
  TEXTO_DO_ACEITE_DO_CLUBE,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DAS_OFERTAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, chaveDe, encerrarOsAbertos, naMesmaJanela, prepararDados, versaoDoClubeDaquiA, zerarJanelaDoCodigoDaLoja, telefoneDeTeste } from "./apoio";

let db: Banco;
let outroDb: Banco;
let loja: Banco;
let outraLoja: Banco;
let socio: Ator;
let dono: Ator;
let pix: ProvedorPixSimulado;
let almoco: number;
let bebidas: number;
let prato: number;
let suco: number;
/** Uma categoria a mais, com um bolo (R$ 20,00): a que é desativada no teste da categoria (item 7 da revisão). */
let doces: number;
let bolo: number;
/** O ingrediente de todos os produtos deste arquivo (1 g cada). */
let carne: number;
let centro: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
// Telefone e complemento únicos: a entrada no Clube compara com as outras contas do Clube (H44).
const telefone = telefoneDeTeste;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
/** As regras do Clube destes testes: ligado, 5% em todas as categorias, sem teto, todo o horário. */
const REGRAS_DO_CLUBE = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 0, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua das Flores", numero: "123", complemento: "Apto 4", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const negado = /permission denied|permissão negada/;

/** O erro do banco (sem tradução): para os gatilhos. */
async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("era esperado um erro do banco");
}

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  almoco = (await salvarCategoria(db, socio, { nome: `Almoço Clube ${s}` })).id;
  bebidas = (await salvarCategoria(db, socio, { nome: `Bebidas Clube ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Clube ${s}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Clube"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Clube"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Clube"), categoriaId: bebidas, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  doces = (await salvarCategoria(db, socio, { nome: `Doces Clube ${s}` })).id;
  bolo = (await salvarProduto(db, socio, { nome: nome("Bolo Clube"), categoriaId: doces, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const p of [prato, suco, bolo]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  centro = (await salvarBairroDaLojaOnline(db, socio, { nome: `Centro Clube ${s}`, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((b) => b.nome === `Centro Clube ${s}`)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `clube-${s}`);
  await salvarRegrasDoClube(db, socio, { ligado: false, descontoPb: 1000, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, horarios: TODO_DIA });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  await loja.destroy();
  await outraLoja.destroy();
  await outroDb.destroy();
  await db.destroy();
});

/** Uma conta de cliente nova, criada pelo papel da loja. */
async function novaConta(banco: Banco = loja) {
  const email = `clube.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(banco, { email }, enviadorSimulado);
  const r = await entrarComCodigo(banco, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Clube ${s}`, telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(banco, r.segredo))!.contaId;
  segredoDe.set(contaId, r.segredo);
  return { email, segredo: r.segredo, contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
/** O cadastro do Clube completo e válido (CPF de teste novo, 30 e poucos anos). */
const cadastro = (extra: Record<string, unknown> = {}) => ({
  cpf: cpfFicticio(),
  nascimento: "1990-05-10",
  cep: "36010-010",
  endereco: { ...ENDERECO, complemento: complementoDeTeste() },
  aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE },
  ...extra,
});
const ip = () => `198.51.100.${++n % 250}`;
async function membro(extra: Record<string, unknown> = {}) {
  const c = await novaConta();
  const dados = cadastro(extra);
  await entrarNoClube(loja, c.segredo, dados, { ip: ip() });
  return { ...c, cpf: dados.cpf as string };
}
const hojeNaLoja = async () => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
/** A data de `anos` anos atrás (mais `dias` dias), no relógio da loja. */
async function haAnos(anos: number, dias = 0): Promise<string> {
  return (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() - make_interval(years => ${anos}) + make_interval(days => ${dias}), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
}
const revisar = (c: Conta | null, itens: { produtoId: number; quantidade: number }[], extra: Record<string, unknown> = {}, banco: Banco = loja) =>
  revisarPedidoOnline(banco, { chave: chaveDe(`clube-${s}`), receber: "retirada", itens, ...extra }, { contaId: c?.contaId ?? null, pagamentoNoAmbiente: true });
const corpo = (itens: { produtoId: number; quantidade: number }[], total: number, extra: Record<string, unknown> = {}) => ({
  chave: chaveDe(`clube-${s}`),
  receber: "retirada",
  itens,
  forma: "pix",
  totalVistoCentavos: total,
  ...extra,
});
const pagar = (c: Conta, b: Record<string, unknown>, banco: Banco = loja) => pagarPedidoOnline(banco, b, { contaId: c.contaId, segredoDaConta: c.segredo }, pix, null);
const doPedido = async (chave: string) =>
  (
    await sql<{ desconto_centavos: number; desconto_tipo: string | null; clube_versao_id: number | null; total_centavos: number; subtotal_centavos: number }>`
      SELECT desconto_centavos, desconto_tipo, clube_versao_id, total_centavos, subtotal_centavos FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0];
const vigente = async () => (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id;
const DOIS_PRATOS_E_SUCO = () => [
  { produtoId: prato, quantidade: 2 },
  { produtoId: suco, quantidade: 1 },
];

describe("os textos dos aceites", () => {
  it("cada texto está preso à sua versão (mudou o texto, mude a versão)", () => {
    const resumo = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 16);
    expect({ v: VERSAO_DO_ACEITE_DO_CLUBE, r: resumo(TEXTO_DO_ACEITE_DO_CLUBE) }).toEqual({ v: "2026-12-24b", r: "c8d6cd36ab2dc174" });
    expect({ v: VERSAO_DO_ACEITE_DAS_ALERGIAS, r: resumo(TEXTO_DO_ACEITE_DAS_ALERGIAS) }).toEqual({ v: "2026-12-19", r: "6664e6d2ed5dc6e3" });
    // A 2026-12-24 ganhou, na revisão do PR 412 (M2), como desligar no celular sem botões: a mesma versão, que não chegou à main.
    expect({ v: VERSAO_DO_ACEITE_DAS_OFERTAS, r: resumo(TEXTO_DO_ACEITE_DAS_OFERTAS) }).toEqual({ v: "2026-12-24", r: "9bee9a18115237af" });
  });
});

describe("entrar no Clube", () => {
  it("formato estrito: sem o aceite, campo a mais, aceite antigo, CEP, UF e data inválidos são recusados sem gravar nada", async () => {
    const c = await novaConta();
    const casos: Record<string, unknown>[] = [
      { ...cadastro(), aceites: {} },
      { ...cadastro(), aceites: { clube: "2020-01-01" } },
      { ...cadastro(), extra: 1 },
      cadastro({ cep: "3601" }),
      cadastro({ endereco: { ...ENDERECO, uf: "XX" } }),
      cadastro({ nascimento: "1990-02-30" }),
      cadastro({ nascimento: "1899-12-31" }),
      cadastro({ endereco: { ...ENDERECO, rua: "a\u0007b" } }),
    ];
    for (const d of casos) expect((await erroDe(entrarNoClube(loja, c.segredo, d))).codigo, JSON.stringify(d)).toBe("dados_invalidos");
    expect((await clubeDaConta(db, c)).membro).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_membro WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("sem conta logada: pede para entrar", async () => {
    expect((await erroDe(entrarNoClube(loja, "x".repeat(43), cadastro()))).codigo).toBe("nao_autenticado");
  });

  it("CPF com dígito errado é recusado no servidor", async () => {
    const c = await novaConta();
    const cpf = cpfFicticio();
    const errado = cpf.slice(0, 10) + String((Number(cpf[10]) + 1) % 10);
    expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro({ cpf: errado })))).message).toBe("CPF inválido: confira os 11 números.");
  });

  it("18 anos ou mais pela data da loja: um dia antes dos 18 recusa (e o banco também); no dia dos 18, entra", async () => {
    const c = await novaConta();
    expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro({ nascimento: await haAnos(18, 1) })))).message).toBe(MENOR_DE_IDADE);
    expect((await clubeDaConta(db, c)).membro).toBeNull();
    const dia18 = await haAnos(18);
    const r = await entrarNoClube(loja, c.segredo, cadastro({ nascimento: dia18 }));
    expect(r.membro?.nascimento).toBe(dia18);
    // O banco confere sozinho (uma loja que pule a conferência do domínio e chame a função da entrada, a única porta desde a
    // revisão do PR 396, item 2): o gatilho do cadastro recusa, e nada fica gravado.
    const outra = await novaConta();
    // Com a sessão da própria conta nesta transação (Segurança S8e, migração 0227).
    const nascimento = await haAnos(18, 1);
    const e = await erroDoBanco(
      loja.transaction().execute(async (trx) => {
        await sql`SELECT set_config('erp.loja_sessao', ${outra.segredo}, true)`.execute(trx);
        return sql`SELECT clube_entrada_conferir(${outra.contaId}, ${"a".repeat(64)}, 'v1.AA.AA.AA', ${nascimento}::date, '36010010',
          ${JSON.stringify({ ...ENDERECO, complemento: complementoDeTeste() })}::jsonb, false, null, null, ${VERSAO_DO_ACEITE_DO_CLUBE}, null, null)`.execute(trx);
      }),
    );
    expect(e.message).toMatch(/18 anos/);
    expect((await clubeDaConta(db, outra)).membro).toBeNull();
    expect(await hojeNaLoja()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("com o Clube desligado pelos sócios, ninguém entra", async () => {
    const c = await novaConta();
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
    try {
      expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro()))).message).toBe(CLUBE_FECHADO);
      expect((await clubeDaConta(db, c)).aberto).toBe(false);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });

  it("entra: CPF só mascarado na resposta, cifrado e resumido no banco (nunca em claro), aceites com a versão, evento sem o dado", async () => {
    const c = await novaConta();
    const cpf = cpfFicticio();
    const dados = cadastro({ cpf, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ofertas: VERSAO_DO_ACEITE_DAS_OFERTAS } });
    const r = await entrarNoClube(loja, c.segredo, dados);
    expect(r.membro).toMatchObject({ cpf: `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`, cep: "36010010", endereco: dados.endereco, alergias: null, ofertas: true });
    expect(r.conferencia).toBe(false);
    expect(JSON.stringify(r)).not.toContain(cpf);
    const d = (await sql<{ cpf_resumo: string; cpf_cifrado: string }>`SELECT cpf_resumo, cpf_cifrado FROM clube_membro_dados WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!;
    expect(d.cpf_resumo).toMatch(/^[0-9a-f]{64}$/);
    expect(d.cpf_cifrado).toMatch(/^v1\./);
    expect(`${d.cpf_resumo}${d.cpf_cifrado}`).not.toContain(cpf);
    expect(JSON.stringify(r)).not.toContain(d.cpf_resumo);
    expect((await sql<{ tipo: string; versao: string }>`SELECT tipo, versao FROM cliente_aceite WHERE conta_id = ${c.contaId} ORDER BY id`.execute(db)).rows).toEqual([
      { tipo: "conta", versao: VERSAO_DO_ACEITE },
      { tipo: "clube", versao: VERSAO_DO_ACEITE_DO_CLUBE },
      { tipo: "ofertas", versao: VERSAO_DO_ACEITE_DAS_OFERTAS },
    ]);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${c.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("clube_entrou");
    // De novo na mesma conta: já está.
    expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro()))).message).toBe("Você já está no Clube.");
  });

  it("um CPF por conta: o mesmo CPF em outra conta não entra (fica para conferir, H44; com o evento, sem o dado) e nada fica no Clube", async () => {
    const a = await membro();
    const b = await novaConta();
    const e = await erroDe(entrarNoClube(loja, b.segredo, cadastro({ cpf: a.cpf })));
    expect([e.codigo, e.message]).toEqual(["conflito", ENTRADA_PARA_CONFERIR]);
    // Digitado com pontos e traço: o mesmo CPF (e, com a entrada já esperando, a mesma resposta).
    const comPontos = `${a.cpf.slice(0, 3)}.${a.cpf.slice(3, 6)}.${a.cpf.slice(6, 9)}-${a.cpf.slice(9)}`;
    expect((await erroDe(entrarNoClube(loja, b.segredo, cadastro({ cpf: comPontos })))).message).toBe(ENTRADA_PARA_CONFERIR);
    expect((await clubeDaConta(db, b)).membro).toBeNull();
    expect((await clubeDaConta(db, b)).conferencia).toBe(true);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_membro WHERE conta_id = ${b.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${b.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("clube_conferencia");
  });

  it("duas entradas da mesma conta ao mesmo tempo (duas conexões): uma entra, a outra é recusada; um membro só", async () => {
    const c = await novaConta();
    const r = await Promise.allSettled([entrarNoClube(loja, c.segredo, cadastro()), entrarNoClube(outraLoja, c.segredo, cadastro())]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const falhou = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect((falhou.reason as ErroDeRegra).message).toBe("Você já está no Clube.");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_membro WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(1);
    // O banco também recusa um segundo membro ativo: a loja nem insere direto (só pela função da entrada, revisão do PR 396,
    // item 2), e o gatilho do membro recusa mesmo quem pode inserir (o superusuário dos testes).
    expect((await erroDoBanco(sql`INSERT INTO clube_membro (conta_id) VALUES (${c.contaId})`.execute(loja))).message).toMatch(negado);
    expect((await erroDoBanco(sql`INSERT INTO clube_membro (conta_id) VALUES (${c.contaId})`.execute(db))).message).toMatch(/já é do Clube/);
  });

  it(`as tentativas contam antes de conferir o CPF: ${LIMITES_DO_CLUBE.conta10min} em 10 minutos por conta, depois bloqueia`, async () => {
    const ruim = cpfFicticio().slice(0, 10) + "x";
    // Janela fixa (os 10 minutos do relógio do banco): as tentativas numa janela só, com uma conta nova a cada vez.
    const { c, recusa } = await naMesmaJanela(db, ["10min"], async () => {
      const c = await novaConta();
      for (let i = 0; i < LIMITES_DO_CLUBE.conta10min; i++) expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro({ cpf: ruim }), { ip: ip() }))).codigo).toBe("dados_invalidos");
      return { c, recusa: (await erroDe(entrarNoClube(loja, c.segredo, cadastro(), { ip: ip() }))).codigo };
    });
    expect(recusa).toBe("bloqueado");
    expect((await clubeDaConta(db, c)).membro).toBeNull();
  });

  it(`por IP: ${LIMITES_DO_CLUBE.ipDia} por dia, somando as contas`, async () => {
    // Janela fixa (o dia do relógio do banco): as entradas num dia só, do zero a cada vez (os contadores por IP limpos).
    const recusa = await naMesmaJanela(db, ["dia"], async () => {
      const mesmoIp = `203.0.113.${(n % 200) + 1}`;
      await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'clube:ip:%'`.execute(db);
      for (let i = 0; i < LIMITES_DO_CLUBE.ipDia; i++) {
        const c = await novaConta();
        expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro({ cpf: "111" }), { ip: mesmoIp }))).codigo).toBe("dados_invalidos");
      }
      const c = await novaConta();
      return (await erroDe(entrarNoClube(loja, c.segredo, cadastro(), { ip: mesmoIp }))).codigo;
    });
    expect(recusa).toBe("bloqueado");
  });
});

describe("alergias (dado sensível)", () => {
  it("só com o aceite próprio; da lista da casa; o banco recusa sem o aceite e depois de tirar", async () => {
    const c = await novaConta();
    const alergias = { alergenicos: ["gluten", "amendoim"], outra: true };
    expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro({ alergias })))).message).toMatch(/aceite das alergias/);
    expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro({ alergias: { alergenicos: ["veneno"], outra: false }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } })))).codigo).toBe("dados_invalidos");
    expect((await erroDe(entrarNoClube(loja, c.segredo, cadastro({ alergias: { alergenicos: ["gluten", "gluten"], outra: false }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } })))).codigo).toBe("dados_invalidos");
    const r = await entrarNoClube(loja, c.segredo, cadastro({ alergias, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } }));
    expect(r.membro?.alergias).toEqual(alergias);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_aceite WHERE conta_id = ${c.contaId} AND tipo = 'alergias'`.execute(db)).rows).toHaveLength(1);
    // Mudar sem o aceite: recusa. Com o aceite: grava outro aceite (versão e hora).
    expect((await erroDe(mudarAlergiasDoClube(loja, c.segredo, { alergias: { alergenicos: ["soja"], outra: false } }))).codigo).toBe("dados_invalidos");
    expect((await mudarAlergiasDoClube(loja, c.segredo, { alergias: { alergenicos: ["soja"], outra: false }, versao: VERSAO_DO_ACEITE_DAS_ALERGIAS })).membro?.alergias).toEqual({ alergenicos: ["soja"], outra: false });
    // Tirar: apaga na hora (a linha some), com o evento sem o dado.
    expect((await mudarAlergiasDoClube(loja, c.segredo, { alergias: null })).membro?.alergias).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_membro_alergia WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${c.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("alergias_retiradas");
    // Depois de tirar, o aceite antigo não serve: o banco recusa gravar direto (o gatilho vale para qualquer papel). A loja
    // nem chega à tabela (Portão 3, M1): só pelas funções da sessão.
    const e = await erroDoBanco(sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${c.contaId}, ARRAY['ovos'])`.execute(db));
    expect(e.message).toMatch(/aceite próprio/);
    await expect(sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${c.contaId}, ARRAY['ovos'])`.execute(loja)).rejects.toThrow(negado);
    expect((await erroDoBanco(sql`SELECT loja_clube_guardar_alergias(${c.segredo}, ARRAY['ovos'], false)`.execute(loja))).message).toMatch(/aceite próprio/);
  });

  it("o banco recusa alergias de quem nunca aceitou e de quem não é membro", async () => {
    const m = await membro();
    expect((await erroDoBanco(sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${m.contaId}, ARRAY['ovos'])`.execute(db))).message).toMatch(/aceite próprio/);
    const c = await novaConta();
    // O aceite gravado como dado de teste (desde a 0227, a loja só grava o aceite com a sessão da conta na transação).
    await sql`INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (${c.contaId}, 'alergias', ${VERSAO_DO_ACEITE_DAS_ALERGIAS})`.execute(db);
    expect((await erroDoBanco(sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${c.contaId}, ARRAY['ovos'])`.execute(db))).message).toMatch(/membro ativo/);
    // Pela função da loja, quem não é membro ativo: nada (nulo), sem gravar.
    expect((await sql<{ m: boolean | null }>`SELECT loja_clube_guardar_alergias(${c.segredo}, ARRAY['ovos'], false) AS m`.execute(loja)).rows[0]!.m).toBeNull();
  });
});

describe("corrigir, ofertas e sair", () => {
  it("o endereço muda (evento sem o dado); o CPF e o nascimento não mudam nem direto no banco", async () => {
    const m = await membro();
    const novo = { ...ENDERECO, rua: "Avenida Nova", numero: "9", complemento: undefined };
    const r = await mudarEnderecoDoClube(loja, m.segredo, { cep: "36015000", endereco: { rua: "Avenida Nova", numero: "9", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" } });
    expect(r.membro).toMatchObject({ cep: "36015000", endereco: { rua: novo.rua, numero: "9", bairro: "Centro" } });
    expect(r.membro?.endereco.complemento).toBeUndefined();
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${m.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("clube_endereco_mudou");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${m.contaId} AND tipo::text ILIKE '%Nova%'`.execute(db)).rows[0]!.n).toBe(0);
    expect((await erroDoBanco(sql`UPDATE clube_membro_dados SET nascimento = '1980-01-01' WHERE conta_id = ${m.contaId}`.execute(db))).message).toMatch(/não mudam/);
    expect((await erroDoBanco(sql`UPDATE clube_membro_dados SET cpf_resumo = ${"b".repeat(64)} WHERE conta_id = ${m.contaId}`.execute(db))).message).toMatch(/não mudam/);
    await expect(sql`UPDATE clube_membro_dados SET nascimento = '1980-01-01' WHERE conta_id = ${m.contaId}`.execute(loja)).rejects.toThrow(negado);
    expect((await erroDe(mudarEnderecoDoClube(loja, m.segredo, { cep: "36015000", endereco: ENDERECO, cpf: "1" }))).codigo).toBe("dados_invalidos");
  });

  it("ofertas: ligar grava o aceite (versão e hora); desligar em um toque", async () => {
    const m = await membro();
    expect((await erroDe(mudarOfertasDoClube(loja, m.segredo, { ofertas: true }))).codigo).toBe("dados_invalidos");
    expect((await mudarOfertasDoClube(loja, m.segredo, { ofertas: true, versao: VERSAO_DO_ACEITE_DAS_OFERTAS })).membro?.ofertas).toBe(true);
    expect((await mudarOfertasDoClube(loja, m.segredo, { ofertas: false })).membro?.ofertas).toBe(false);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_aceite WHERE conta_id = ${m.contaId} AND tipo = 'ofertas'`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("sair do Clube apaga o cadastro e as alergias; fica só a marca; dá para entrar de novo com o mesmo CPF", async () => {
    const c = await novaConta();
    const cpf = cpfFicticio();
    await entrarNoClube(loja, c.segredo, cadastro({ cpf, alergias: { alergenicos: ["leite"], outra: false }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } }));
    const antes = await membrosDoClube(db);
    expect((await erroDe(sairDoClube(loja, c.segredo, {}))).codigo).toBe("dados_invalidos");
    expect((await sairDoClube(loja, c.segredo, { confirmar: true })).membro).toBeNull();
    expect(await membrosDoClube(db)).toBe(antes - 1);
    for (const t of ["clube_membro_dados", "clube_membro_alergia"])
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n, t).toBe(0);
    expect((await sql<{ motivo: string }>`SELECT f.motivo FROM clube_membro_fim f JOIN clube_membro m ON m.id = f.membro_id WHERE m.conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ motivo: "cliente" }]);
    expect((await erroDe(sairDoClube(loja, c.segredo, { confirmar: true }))).message).toBe("Você não está no Clube.");
    // A marca não se apaga nem muda.
    await expect(sql`DELETE FROM clube_membro WHERE conta_id = ${c.contaId}`.execute(db)).rejects.toThrow(/não pode ser/);
    await expect(sql`DELETE FROM clube_membro WHERE conta_id = ${c.contaId}`.execute(loja)).rejects.toThrow(negado);
    // Entra de novo, com o mesmo CPF (e as alergias pedem o aceite de novo).
    const r = await entrarNoClube(loja, c.segredo, cadastro({ cpf }));
    expect(r.membro?.alergias).toBeNull();
    expect((await erroDoBanco(sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${c.contaId}, ARRAY['leite'])`.execute(db))).message).toMatch(/aceite próprio/);
  });

  it("apagar a conta apaga o cadastro do Clube: nenhum CPF, nascimento, CEP ou rua no banco inteiro", async () => {
    const c = await novaConta();
    const cpf = cpfFicticio();
    const rua = `Rua Secreta Clube ${s}`;
    await entrarNoClube(loja, c.segredo, cadastro({ cpf, nascimento: "1977-03-21", cep: "36099123", endereco: { ...ENDERECO, rua }, alergias: { alergenicos: ["peixes"], outra: true }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } }));
    const cifrado = (await sql<{ c: string; r: string }>`SELECT cpf_cifrado AS c, cpf_resumo AS r FROM clube_membro_dados WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!;
    await apagarContaDoCliente(loja, c.segredo, { confirmar: true });
    const tabelas = (await sql<{ t: string }>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`.execute(db)).rows.map((r) => r.t);
    for (const procurado of [cpf, cifrado.c, cifrado.r, rua, "1977-03-21", "36099123"])
      for (const t of tabelas) {
        const achou = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} x WHERE x::text ILIKE ${`%${procurado}%`}`.execute(db)).rows[0]!.n;
        expect(achou, `${procurado} em ${t}`).toBe(0);
      }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_membro_alergia WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ motivo: string }>`SELECT f.motivo FROM clube_membro_fim f JOIN clube_membro m ON m.id = f.membro_id WHERE m.conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ motivo: "conta_apagada" }]);
    // O CPF fica livre (o mesmo CPF entra numa conta nova).
    const nova = await novaConta();
    expect((await entrarNoClube(loja, nova.segredo, cadastro({ cpf }))).membro).not.toBeNull();
  });
});

describe("desconto do app (revisão e Pagar)", () => {
  it("membro tem 5% sobre os produtos (arredondado para baixo); quem não é membro e o convidado, não", async () => {
    const m = await membro();
    const r = await revisar(m, [{ produtoId: prato, quantidade: 1 }, { produtoId: suco, quantidade: 1 }]);
    expect(r.desconto).toEqual({ tipo: "clube", texto: "Clube E-MOTION (5% no app)" });
    expect([r.subtotalCentavos, r.descontoCentavos, r.totalCentavos]).toEqual([3500, 175, 3325]);
    // 1 suco a R$ 10,00 com 3,33%: R$ 0,333 vira R$ 0,33 (para baixo).
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 333 });
    try {
      expect((await revisar(m, [{ produtoId: suco, quantidade: 1 }])).descontoCentavos).toBe(33);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
    const c = await novaConta();
    expect((await revisar(c, [{ produtoId: suco, quantidade: 1 }])).desconto).toBeNull();
    expect((await revisar(null, [{ produtoId: suco, quantidade: 1 }], { cliente: { nome: "Convidado", telefone: telefone() } })).desconto).toBeNull();
  });

  it("só sobre os produtos: a taxa de entrega fica fora (H4)", async () => {
    const m = await membro();
    const r = await revisar(m, [{ produtoId: prato, quantidade: 2 }], { receber: "entrega", bairroId: centro, endereco: { rua: "Rua A", numero: "1" } });
    expect([r.subtotalCentavos, r.taxaEntregaCentavos, r.descontoCentavos, r.totalCentavos]).toEqual([5000, 500, 250, 5250]);
  });

  it("categorias, horário e teto da versão que vale agora; com o Clube pausado, sem desconto e com o aviso", async () => {
    const m = await membro();
    const itens = DOIS_PRATOS_E_SUCO();
    try {
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, todasAsCategorias: false, categorias: [almoco] });
      expect((await revisar(m, itens)).descontoCentavos).toBe(250);
      expect((await revisar(m, [{ produtoId: suco, quantidade: 1 }])).avisos).toContain("Nenhum item deste pedido tem o desconto do Clube.");
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, tetoDescontoCentavos: 100 });
      expect((await revisar(m, itens)).descontoCentavos).toBe(100);
      const agora = (await sql<{ dia: number; min: number }>`SELECT extract(isodow FROM now() AT TIME ZONE 'America/Sao_Paulo')::int AS dia,
        (extract(hour FROM now() AT TIME ZONE 'America/Sao_Paulo') * 60 + extract(minute FROM now() AT TIME ZONE 'America/Sao_Paulo'))::int AS min`.execute(db)).rows[0]!;
      const fora = agora.min >= 120 ? { inicio: "00:00", fim: "01:00" } : { inicio: "22:00", fim: "23:00" };
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, horarios: TODO_DIA.map((h) => (h.dia === agora.dia ? { dia: h.dia, modo: "janela", ...fora } : h)) });
      const r = await revisar(m, itens);
      expect([r.descontoCentavos, r.avisos]).toEqual([0, ["O desconto do Clube não vale neste horário."]]);
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, horarios: TODO_DIA.map((h) => (h.dia === agora.dia ? { dia: h.dia, modo: "sem_desconto", inicio: null, fim: null } : h)) });
      expect((await revisar(m, itens)).avisos).toEqual(["O desconto do Clube não vale hoje."]);
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
      const p = await revisar(m, itens);
      expect([p.descontoCentavos, p.desconto, p.avisos]).toEqual([0, null, ["O Clube E-MOTION está pausado: o desconto do app não vale agora."]]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });

  it("não acumula: vale o maior. Funcionário (15% com a entrega) vence o Clube de 5%; com o Clube de 20%, vence o Clube", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const login = `clube.func.${s}.${++n}`;
    await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Funcionário Clube ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const func = await atorDoCargo(db, "atendente", login);
    const m = await membro();
    const g = await gerarMeuCodigoDaLoja(db, func, {});
    await ligarContaAoFuncionario(loja, m.segredo, { codigo: g.codigo }, { ip: null });
    const itens = [{ produtoId: prato, quantidade: 2 }];
    const r = await revisar(m, itens);
    expect([r.desconto?.tipo, r.descontoCentavos]).toEqual(["funcionario", 750]);
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 2000 });
    try {
      const r2 = await revisar(m, itens);
      expect([r2.desconto?.tipo, r2.descontoCentavos, r2.totalCentavos]).toEqual(["clube", 1000, 4000]);
      // Empate (15% x 15% sem entrega): fica o funcionário, que vem antes (H5).
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 1500 });
      expect((await revisar(m, itens)).desconto?.tipo).toBe("funcionario");
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });

  it("Pagar grava o desconto do Clube com a versão usada; trocar a regra depois não muda o pedido feito", async () => {
    const m = await membro();
    const itens = DOIS_PRATOS_E_SUCO();
    const b = corpo(itens, 5700);
    await pagar(m, b);
    const v1 = await vigente();
    expect(await doPedido(b.chave as string)).toEqual({ desconto_centavos: 300, desconto_tipo: "clube", clube_versao_id: v1, total_centavos: 5700, subtotal_centavos: 6000 });
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 1000 });
    try {
      const v2 = await vigente();
      expect(v2).not.toBe(v1);
      expect(await doPedido(b.chave as string)).toMatchObject({ desconto_centavos: 300, clube_versao_id: v1 });
      // O total visto com a regra antiga: o "Pagar" refaz a revisão e recusa, sem gravar nada.
      const velho = corpo(itens, 5700);
      expect((await erroDe(pagar(m, velho))).message).toBe("O total mudou para R$ 54,00. Confira o pedido e toque em Pagar de novo.");
      expect(await doPedido(velho.chave as string)).toBeUndefined();
      const novo = corpo(itens, 5400);
      await pagar(m, novo);
      expect(await doPedido(novo.chave as string)).toMatchObject({ desconto_centavos: 600, desconto_tipo: "clube", clube_versao_id: v2 });
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });

  it("quem saiu do Clube entre a revisão e o Pagar paga sem o desconto (o total mudou)", async () => {
    const m = await membro();
    const itens = [{ produtoId: suco, quantidade: 2 }];
    expect((await revisar(m, itens)).totalCentavos).toBe(1900);
    await sairDoClube(loja, m.segredo, { confirmar: true });
    const b = corpo(itens, 1900);
    expect((await erroDe(pagar(m, b))).message).toBe("O total mudou para R$ 20,00. Confira o pedido e toque em Pagar de novo.");
    expect(await doPedido(b.chave as string)).toBeUndefined();
  });
});

/**
 * Grava direto, como a loja comprometida: um pedido com itens (como o "Pagar": o preço gravado no item) e o pedido online
 * com o desconto dado, numa transação desfeita. Sem `itens`, 10 sucos (R$ 100,00). `antes` roda antes do pedido online.
 */
/** O segredo da sessão de cada conta do teste (a loja comprometida dos testes do desconto o tem). */
const segredoDe = new Map<number, string>();
async function forjar(
  contaId: number | null,
  d: { desconto: number; versao: number | null; tipo?: string; itens?: { produtoId: number; quantidade: number }[]; antes?: (trx: Banco) => Promise<void> },
  banco: Banco = loja,
) {
  const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
  const autor = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(loja)).rows[0]!.id;
  const itens = d.itens ?? [{ produtoId: suco, quantidade: 10 }];
  return banco.transaction().execute(async (trx) => {
    // A loja comprometida destes testes tem o segredo do cliente (Segurança S8g, migração 0237): mede só o desconto.
    if (contaId !== null) await sql`SELECT set_config('erp.loja_sessao', ${segredoDe.get(contaId) ?? ""}, true)`.execute(trx);
    let subtotal = 0;
    const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Forjado', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
    const p = await travarPedido(trx, { unidadeId: unidade, usuarioId: autor }, pedido);
    for (const i of itens) {
      const r = await inserirItem(trx, unidade, p, { pedidoId: pedido, produtoId: i.produtoId, quantidade: i.quantidade }, { usuarioId: autor });
      const preco = await calcularPrecoDoItem(trx, i.produtoId, "delivery", {});
      subtotal += preco.unitarioCentavos * i.quantidade;
      await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos * i.quantidade},
        preco = ${JSON.stringify(preco)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
    }
    await d.antes?.(trx);
    await sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos, clube_versao_id)
      VALUES (${pedido}, ${`clube-${s}-forjado-${randomUUID()}`}, ${contaId}, 'retirada', ${subtotal}, 0, ${d.desconto}, ${d.tipo ?? "clube"}, ${subtotal - d.desconto}, ${d.versao})`.execute(trx);
    throw new Error("desfaz");
  });
}
describe("o banco confere o desconto do Clube (uma loja comprometida)", () => {
  const recusa = async (p: Promise<unknown>) => {
    const e = await erroDoBanco(p);
    return e.message;
  };

  it("aceita o certo e recusa: sem membro, versão velha, acima do percentual, acima do teto, Clube desligado, tipo sem versão", async () => {
    const m = await membro();
    const v = await vigente();
    // O certo passa pelo gatilho (só a transação é desfeita no fim).
    expect(await recusa(forjar(m.contaId, { desconto: 500, versao: v }))).toBe("desfaz");
    const c = await novaConta();
    expect(await recusa(forjar(c.contaId, { desconto: 500, versao: v }))).toMatch(/sem membro ativo/);
    expect(await recusa(forjar(null, { desconto: 500, versao: v }))).toMatch(/sem membro ativo/);
    expect(await recusa(forjar(m.contaId, { desconto: 501, versao: v }))).toMatch(/acima do percentual/);
    // Sem a versão: o gatilho recusa antes da regra da tabela (loja_pedido_clube), que também recusa.
    expect(await recusa(forjar(m.contaId, { desconto: 500, versao: null }))).toMatch(/não vale agora/);
    expect(await recusa(forjar(m.contaId, { desconto: 500, versao: v, tipo: "funcionario" }))).toMatch(/loja_pedido_clube|chave "sim"/);
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, tetoDescontoCentavos: 300 });
    try {
      const comTeto = await vigente();
      expect(await recusa(forjar(m.contaId, { desconto: 500, versao: v }))).toMatch(/não vale agora/);
      expect(await recusa(forjar(m.contaId, { desconto: 301, versao: comTeto }))).toMatch(/acima do percentual ou do teto/);
      expect(await recusa(forjar(m.contaId, { desconto: 300, versao: comTeto }))).toBe("desfaz");
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
      expect(await recusa(forjar(m.contaId, { desconto: 100, versao: await vigente() }))).toMatch(/não vale agora/);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
    // A base é a soma dos itens que participam (não o subtotal): só os sucos de uma versão "só bebidas".
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, todasAsCategorias: false, categorias: [bebidas] });
    try {
      const soBebidas = await vigente();
      const misto = [{ produtoId: suco, quantidade: 2 }, { produtoId: prato, quantidade: 4 }];
      expect(await recusa(forjar(m.contaId, { desconto: 100, versao: soBebidas, itens: misto }))).toBe("desfaz");
      expect(await recusa(forjar(m.contaId, { desconto: 101, versao: soBebidas, itens: misto }))).toMatch(/acima do percentual ou do teto/);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
    // Quem saiu do Clube: recusado.
    await sairDoClube(loja, m.segredo, { confirmar: true });
    expect(await recusa(forjar(m.contaId, { desconto: 100, versao: await vigente() }))).toMatch(/sem membro ativo/);
  });

  it("parte 2: o banco confere o horário do desconto (dia sem desconto e fora da janela recusados; dentro, aceito)", async () => {
    const m = await membro();
    const agora = (await sql<{ dia: number; min: number }>`SELECT extract(isodow FROM now() AT TIME ZONE u.fuso_horario)::int AS dia,
      (extract(hour FROM now() AT TIME ZONE u.fuso_horario) * 60 + extract(minute FROM now() AT TIME ZONE u.fuso_horario))::int AS min FROM site_unidade u`.execute(db)).rows[0]!;
    const hoje = (h: { modo: string; inicio: string | null; fim: string | null }) => TODO_DIA.map((x) => (x.dia === agora.dia ? { dia: x.dia, ...h } : x));
    const fora = agora.min >= 120 ? { inicio: "00:00", fim: "01:00" } : { inicio: "22:00", fim: "23:00" };
    const dentro = agora.min < 1438 ? { inicio: "00:00", fim: "23:59" } : null;
    try {
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, horarios: hoje({ modo: "sem_desconto", inicio: null, fim: null }) });
      expect(await recusa(forjar(m.contaId, { desconto: 100, versao: await vigente() }))).toMatch(/fora do horário do desconto/);
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, horarios: hoje({ modo: "janela", ...fora }) });
      expect(await recusa(forjar(m.contaId, { desconto: 100, versao: await vigente() }))).toMatch(/fora do horário do desconto/);
      if (dentro) {
        await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, horarios: hoje({ modo: "janela", ...dentro }) });
        expect(await recusa(forjar(m.contaId, { desconto: 100, versao: await vigente() }))).toBe("desfaz");
      }
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });

  it("revisão do PR 371, item 2: o horário vale no fuso da LOJA (uma janela curta em volta da hora local de agora, fora dela em UTC)", async () => {
    const m = await membro();
    const unidade = (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM site_unidade`.execute(db)).rows[0]!.fuso;
    expect(unidade).toBe("America/Sao_Paulo");
    const relogio = async (fuso: string) =>
      (await sql<{ dia: number; min: number }>`SELECT extract(isodow FROM now() AT TIME ZONE ${fuso})::int AS dia,
        (extract(hour FROM now() AT TIME ZONE ${fuso}) * 60 + extract(minute FROM now() AT TIME ZONE ${fuso}))::int AS min`.execute(db)).rows[0]!;
    // Perto da meia-noite em São Paulo (a janela não caberia no dia), o pedido sai de uma loja no fuso de Manaus (uma hora
    // antes; numa transação desfeita): o teste sempre confere. Os dois fusos ficam a 3 ou 4 horas de UTC, então uma janela de
    // 6 minutos em volta da hora local nunca contém a hora UTC.
    const perto = (await relogio(unidade)).min >= 23 * 60 + 50 || (await relogio(unidade)).min < 10;
    const fuso = perto ? "America/Manaus" : unidade;
    const agora = await relogio(fuso);
    const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
    const horarios = TODO_DIA.map((h) =>
      h.dia === agora.dia ? { dia: h.dia, modo: "janela", inicio: hhmm(agora.min - 2), fim: hhmm(agora.min + 4) } : { dia: h.dia, modo: "sem_desconto", inicio: null, fim: null },
    );
    const noFuso = async (trx: Banco) => {
      if (perto) await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = (SELECT id FROM site_unidade)`.execute(trx);
    };
    try {
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, horarios });
      expect(await recusa(forjar(m.contaId, { desconto: 100, versao: await vigente(), antes: noFuso }, db))).toBe("desfaz");
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });

  it("revisão do PR 371, itens 2 e 5: a regra do horário no banco, em qualquer dia e hora (domingo, fronteira da janela, janela sem início ou fim)", async () => {
    const vale = async (horarios: unknown, momento: string) =>
      (await sql<{ v: boolean }>`SELECT clube_horario_vale(${JSON.stringify(horarios)}::jsonb, ${momento}::timestamp) AS v`.execute(db)).rows[0]!.v;
    const so = (dia: number, h: { modo: string; inicio?: string | null; fim?: string | null }) =>
      TODO_DIA.map((x) => (x.dia === dia ? { dia, modo: h.modo, inicio: h.inicio ?? null, fim: h.fim ?? null } : { dia: x.dia, modo: "sem_desconto", inicio: null, fim: null }));
    // 27/12/2026 é domingo (dia 7 na conta ISO; 0 na outra) e 28/12/2026, segunda.
    expect(await vale(so(7, { modo: "todo_horario" }), "2026-12-27 12:00")).toBe(true);
    expect(await vale(so(7, { modo: "todo_horario" }), "2026-12-28 12:00")).toBe(false);
    expect(await vale(so(1, { modo: "todo_horario" }), "2026-12-28 00:00")).toBe(true);
    // A janela: o início vale, o fim não (como o domínio).
    const janela = so(7, { modo: "janela", inicio: "10:00", fim: "12:00" });
    expect(await vale(janela, "2026-12-27 09:59:59")).toBe(false);
    expect(await vale(janela, "2026-12-27 10:00")).toBe(true);
    expect(await vale(janela, "2026-12-27 11:59:59")).toBe(true);
    expect(await vale(janela, "2026-12-27 12:00")).toBe(false);
    // Janela sem início ou sem fim (dado quebrado): não vale.
    expect(await vale(so(7, { modo: "janela", inicio: null, fim: "12:00" }), "2026-12-27 11:00")).toBe(false);
    expect(await vale(so(7, { modo: "janela", inicio: "10:00", fim: null }), "2026-12-27 11:00")).toBe(false);
    expect(await vale(so(7, { modo: "sem_desconto" }), "2026-12-27 11:00")).toBe(false);
    // Um dia que não está na lista (horário quebrado): não vale (nunca vazio).
    expect(await vale(so(7, { modo: "todo_horario" }).filter((h) => h.dia !== 1), "2026-12-28 11:00")).toBe(false);
  });

  it("as versões das regras não mudam nem se apagam; a loja só lê", async () => {
    const v = await vigente();
    await expect(sql`UPDATE clube_regras_versao SET desconto_pb = 5000 WHERE id = ${v}`.execute(db)).rejects.toThrow(/não pode ser/);
    await expect(sql`DELETE FROM clube_regras_versao WHERE id = ${v}`.execute(db)).rejects.toThrow(/não pode ser/);
    await expect(sql`UPDATE clube_regras_versao SET desconto_pb = 5000 WHERE id = ${v}`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios) VALUES (true, 5000, true, 1, '[1,2,3,4,5,6,7]')`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM clube_regras_versao WHERE id = ${v}`.execute(loja)).resolves.toBeDefined();
  });
});

describe("a troca de regra disputando com o Pagar", () => {
  /** Espera até alguma conexão estar parada esperando a trava das regras do Clube. */
  async function alguemEsperando() {
    for (let i = 0; i < 200; i++) {
      const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = hashtext('clube_regras')::oid AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`.execute(db);
      if (r.rows[0]!.n > 0) return;
      await new Promise((ok) => setTimeout(ok, 25));
    }
    throw new Error("ninguém ficou esperando a trava das regras do Clube");
  }

  it("a troca segura a trava: o Pagar espera e revisa com a versão nova (o total mudou, nada gravado)", async () => {
    const m = await membro();
    const itens = [{ produtoId: suco, quantidade: 2 }];
    const b = corpo(itens, 1900);
    let soltar!: () => void;
    const segurando = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const travada = new Promise<void>((ok) => (travou = ok));
    const troca = outroDb.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('clube_regras'))`.execute(trx);
      travou();
      await sql`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, horarios)
        VALUES (true, 1000, true, '{}', 0, ${JSON.stringify(TODO_DIA)}::jsonb)`.execute(trx);
      await segurando;
    });
    // Só depois de a troca ter a trava: o "Pagar" chega e espera.
    await travada;
    const pagamento = erroDe(pagar(m, b));
    await alguemEsperando();
    soltar();
    await troca;
    expect((await pagamento).message).toBe("O total mudou para R$ 18,00. Confira o pedido e toque em Pagar de novo.");
    expect(await doPedido(b.chave as string)).toBeUndefined();
    await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
  });

  it("o Pagar segura a trava (compartilhada): a troca de regra espera o pedido terminar", async () => {
    let soltar!: () => void;
    const segurando = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const travada = new Promise<void>((ok) => (travou = ok));
    const pagamento = outraLoja.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock_shared(hashtext('clube_regras'))`.execute(trx);
      travou();
      await segurando;
    });
    await travada;
    let salvou = false;
    const troca = salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 600 }).then(() => (salvou = true));
    await alguemEsperando();
    expect(salvou).toBe(false);
    soltar();
    await pagamento;
    await troca;
    expect(salvou).toBe(true);
    await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
  });
});

describe("papéis", () => {
  it("a loja lê as versões e o membro; insere o fim; não insere o membro nem o cadastro (só pela função da entrada); o cadastro e as alergias, só pelas funções da sessão; não apaga a marca", async () => {
    const priv = async (papel: string, tabela: string, acao: string) =>
      (await sql<{ p: boolean }>`SELECT has_table_privilege(${papel}, ${tabela}, ${acao}) AS p`.execute(db)).rows[0]!.p;
    // A inserção da loja é por coluna (Segurança S3, migração 0203): o fim do membro, só as colunas do código (sem a hora).
    const insereAlguma = async (papel: string, tabela: string) =>
      (await sql<{ p: boolean }>`SELECT has_any_column_privilege(${papel}, ${tabela}, 'INSERT') AS p`.execute(db)).rows[0]!.p;
    expect(await priv("erp_loja", "clube_regras_versao", "SELECT")).toBe(true);
    for (const a of ["INSERT", "UPDATE", "DELETE"]) expect(await priv("erp_loja", "clube_regras_versao", a), a).toBe(false);
    // Revisão do PR 396, item 2: o membro e o cadastro nascem só pela função clube_entrada_conferir (a conferência da H44).
    for (const t of ["clube_membro", "clube_membro_fim"]) {
      expect(await priv("erp_loja", t, "SELECT"), t).toBe(true);
      expect(await insereAlguma("erp_loja", t), t).toBe(t === "clube_membro_fim");
      expect(await priv("erp_loja", t, "INSERT"), t).toBe(false);
      expect(await priv("erp_loja", t, "UPDATE"), t).toBe(false);
      expect(await priv("erp_loja", t, "DELETE"), t).toBe(false);
    }
    // Portão 3, M1 (migração 0133): o cadastro (com o CPF cifrado) e as alergias (dado de saúde), nenhum acesso direto da loja:
    // só pelas funções que recebem o segredo da sessão (loja-dados-pessoais.teste.ts).
    for (const t of ["clube_membro_dados", "clube_membro_alergia"])
      for (const a of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await priv("erp_loja", t, a), `${t} ${a}`).toBe(false);
    for (const a of ["TRUNCATE", "TRIGGER", "REFERENCES"]) expect(await priv("erp_loja", "clube_membro_dados", a), a).toBe(false);
  });
});

describe("revisão do PR 365", () => {
  it("item 1: endereço com letras de vários bytes; acima de 1000 bytes, a mensagem amigável ao entrar e ao corrigir (nunca erro 500)", async () => {
    // "€" ocupa 3 bytes. Um endereço de uns 700 bytes entra e é guardado como veio.
    const medio = { ...ENDERECO, rua: "Rua São João €".padEnd(110, "€"), bairro: "Coração ".padEnd(60, "ç"), cidade: "São José" };
    expect(Buffer.byteLength(JSON.stringify(medio))).toBeGreaterThan(450);
    const c = await novaConta();
    expect((await entrarNoClube(loja, c.segredo, cadastro({ endereco: medio }))).membro?.endereco).toEqual(medio);
    // No limite de letras de cada campo, mas acima de 1000 bytes: recusado com a mensagem, sem tocar no banco.
    const longo = { rua: "€".repeat(120), numero: "1", complemento: "€".repeat(60), bairro: "€".repeat(80), cidade: "€".repeat(80), uf: "MG" };
    expect(Buffer.byteLength(JSON.stringify(longo))).toBeGreaterThan(1000);
    const outra = await novaConta();
    const e = await erroDe(entrarNoClube(loja, outra.segredo, cadastro({ endereco: longo })));
    expect([e.codigo, e.message]).toEqual(["dados_invalidos", ENDERECO_LONGO]);
    expect((await clubeDaConta(db, outra)).membro).toBeNull();
    const e2 = await erroDe(mudarEnderecoDoClube(loja, c.segredo, { cep: "36010010", endereco: longo }));
    expect([e2.codigo, e2.message]).toEqual(["dados_invalidos", ENDERECO_LONGO]);
    expect((await clubeDaConta(db, c)).membro?.endereco).toEqual(medio);
    // Corrigir com letras de vários bytes dentro do teto: aceito.
    const outroMedio = { ...medio, rua: "Avenida Ípsilon ".padEnd(100, "ã") };
    expect((await mudarEnderecoDoClube(loja, c.segredo, { cep: "36010010", endereco: outroMedio })).membro?.endereco).toEqual(outroMedio);
    // O banco aceita o maior endereço que os campos permitem (cada campo no limite de letras, com letras de 3 bytes; as de
    // 4 bytes contam 2 letras e dão menos), acima do teto do servidor: o banco nunca recusa um endereço que o servidor deixou.
    const maximo = { ...longo, numero: "1234567890" };
    expect(Buffer.byteLength(JSON.stringify(maximo))).toBeGreaterThan(1050);
    expect((await sql<{ m: boolean | null }>`SELECT loja_clube_mudar_endereco(${c.segredo}, '36010010', ${JSON.stringify(maximo)}::jsonb) AS m`.execute(loja)).rows[0]!.m).toBe(true);
  });

  it("item 3: a chave de mentira só nos testes e no desenvolvimento; produção, homologação e treino sem chave, ou chave curta: nulo", () => {
    const certa = Buffer.alloc(32, 3);
    expect(chaveDoClube({ NODE_ENV: "production", ERP_AMBIENTE: "producao" })).toBeNull();
    expect(chaveDoClube({ NODE_ENV: "production" })).toBeNull();
    expect(chaveDoClube({ NODE_ENV: "production", ERP_AMBIENTE: "homologacao" })).toBeNull();
    expect(chaveDoClube({ ERP_AMBIENTE: "treino" })).toBeNull();
    expect(chaveDoClube({ ERP_AMBIENTE: "homologacao" })).toBeNull();
    expect(chaveDoClube({ NODE_ENV: "development" })).toBeNull();
    expect(chaveDoClube({ NODE_ENV: "test" })).toHaveLength(32);
    expect(chaveDoClube({ NODE_ENV: "development", ERP_AMBIENTE: "desenvolvimento" })).toHaveLength(32);
    expect(chaveDoClube({ NODE_ENV: "test", ERP_CHAVE_CLUBE: Buffer.alloc(16, 3).toString("base64") })).toBeNull();
    expect(chaveDoClube({ NODE_ENV: "production", ERP_AMBIENTE: "producao", ERP_CHAVE_CLUBE: Buffer.alloc(31, 3).toString("base64") })).toBeNull();
    expect(chaveDoClube({ NODE_ENV: "production", ERP_AMBIENTE: "producao", ERP_CHAVE_CLUBE: certa.toString("base64") })).toEqual(certa);
  });

  /**
   * Os convênios criados aqui, desligados no fim do teste: a busca do convênio pelo CPF é lenta de propósito (um resumo
   * lento para CADA convênio de delivery ativo), e o banco de teste é dividido com a suíte inteira. Cada convênio que
   * sobra ativo deixa mais lenta toda busca seguinte (com a suíte inteira, o teste da H27 passou de 20 s).
   */
  const conveniosDoTeste: { id: number; regras: Record<string, unknown> }[] = [];
  async function desligarConveniosDoTeste() {
    for (const c of conveniosDoTeste.splice(0))
      await salvarConvenio(db, dono, { id: c.id, regras: { ...c.regras, ativo: false }, motivo: "Fim do teste do Clube" });
  }
  /** Uma conta da loja ligada (aprovada) a um convênio novo: desconto em %, quem paga, no almoço. */
  async function ligarConvenio(c: Conta, porcento: number, quemPaga: "empresa" | "pessoa") {
    const cpf = cpfFicticio();
    const regras = {
      empresa: nome("Empresa Clube"), cnpj: null, contato: null, ativo: true, vigenciaInicio: "2026-01-01", vigenciaFim: null,
      desconto: { tipo: "porcento", porcento }, categorias: [almoco], dias: [0, 1, 2, 3, 4, 5, 6], horario: null,
      identificacao: "cpf", quemPaga, limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 }, canais: ["salao", "balcao", "delivery"], unidadesOnline: 5,
    };
    const convenioId = (await salvarConvenio(db, dono, { regras })).id;
    conveniosDoTeste.push({ id: convenioId, regras });
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Clube"), cpf });
    await ligarContaAoConvenio(loja, c.segredo, { cpf });
    const pedido = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
    await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido.id, aprovar: true, codigo: pedido.codigo });
  }
  /** Liga a conta ao cadastro de um funcionário novo (código de uso único gerado na gestão). */
  async function ligarFuncionario(c: Conta) {
    await zerarJanelaDoCodigoDaLoja(db);
    const login = `clube.func.${s}.${++n}`;
    await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Funcionário Clube ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const g = await gerarMeuCodigoDaLoja(db, await atorDoCargo(db, "atendente", login), {});
    await ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, { ip: null });
  }

  it("H27 com os três descontos: convênio pago pela empresa que vence o funcionário tira o Clube (com aviso); se vence o funcionário, o Clube disputa", async () => {
    const dois = [{ produtoId: prato, quantidade: 2 }];
    try {
      // Funcionário 15% (R$ 7,50), convênio da empresa 30% (R$ 15,00), Clube 40% (R$ 20,00): fica o convênio; o Clube não
      // entra e o membro vê o aviso; a empresa paga a parte dela na fatura.
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 4000 });
      const a = await membro();
      await ligarFuncionario(a);
      await ligarConvenio(a, 30, "empresa");
      const ra = await revisar(a, dois);
      expect([ra.desconto?.tipo, ra.descontoCentavos, ra.faturaEmpresaCentavos, ra.aPagarCentavos]).toEqual(["convenio", 1500, 3500, 0]);
      expect(ra.avisos).toContain(CLUBE_FICA_COM_O_CONVENIO);
      // Funcionário 15% (R$ 7,50) vence o convênio da empresa 10% (R$ 5,00): o Clube disputa e, com 20% (R$ 10,00), vence.
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 2000 });
      const b = await membro();
      await ligarFuncionario(b);
      await ligarConvenio(b, 10, "empresa");
      const rb = await revisar(b, dois);
      expect([rb.desconto?.tipo, rb.descontoCentavos, rb.faturaEmpresaCentavos]).toEqual(["clube", 1000, 0]);
      expect(rb.avisos).not.toContain(CLUBE_FICA_COM_O_CONVENIO);
      // O mesmo, com o Clube de 12% (R$ 6,00): fica o funcionário (o maior dos três).
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 1200 });
      expect((await revisar(b, dois)).desconto?.tipo).toBe("funcionario");
      // Só convênio da empresa (sem funcionário) contra Clube maior: fica o convênio, com o aviso.
      await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, descontoPb: 2000 });
      const c = await membro();
      await ligarConvenio(c, 10, "empresa");
      const rc = await revisar(c, dois);
      expect([rc.desconto?.tipo, rc.descontoCentavos, rc.avisos.includes(CLUBE_FICA_COM_O_CONVENIO)]).toEqual(["convenio", 500, true]);
      // Convênio pago pela PESSOA contra Clube maior: vale o maior (o Clube), sem o aviso.
      const d = await membro();
      await ligarConvenio(d, 10, "pessoa");
      const rd = await revisar(d, dois);
      expect([rd.desconto?.tipo, rd.descontoCentavos, rd.faturaEmpresaCentavos, rd.avisos.includes(CLUBE_FICA_COM_O_CONVENIO)]).toEqual(["clube", 1000, 0, false]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
      await desligarConveniosDoTeste();
    }
    // Quatro buscas lentas de propósito (CPF do convênio) e dois funcionários: mais tempo que o padrão de 20 s, porque o
    // custo cresce com os convênios que a suíte inteira deixa no banco dividido.
  }, 60_000);

  it("item 5: a gestão (erp_app) não tem NENHUM acesso ao cadastro do Clube nem às alergias; conta os membros; a exclusão apaga pela função", async () => {
    await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
    await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    // Sem GRANT do papel ao usuário dos testes (revisão do PR 365, rodada 2): ele é superusuário e entra no papel direto.
    const u = new URL(urlDoBancoDeTeste());
    u.searchParams.set("options", "-c role=erp_app");
    const app = criarBanco(u.href, 2);
    try {
      const m = await membro({ alergias: { alergenicos: ["ovos"], outra: false }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } });
      for (const q of [
        sql`SELECT conta_id FROM clube_membro_dados LIMIT 1`,
        sql`SELECT conta_id FROM clube_membro_alergia LIMIT 1`,
        sql`SELECT count(*) FROM clube_membro_alergia`,
        sql`SELECT nascimento FROM clube_membro_dados LIMIT 1`,
        sql`SELECT alergenicos FROM clube_membro_alergia LIMIT 1`,
        sql`UPDATE clube_membro_dados SET ofertas = true WHERE conta_id = ${m.contaId}`,
        sql`UPDATE clube_membro_alergia SET outra = true WHERE conta_id = ${m.contaId}`,
        sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${m.contaId}, ARRAY['soja'])`,
        sql`DELETE FROM clube_membro_dados WHERE conta_id = ${m.contaId}`,
        sql`DELETE FROM clube_membro_alergia WHERE conta_id = ${m.contaId}`,
        sql`DELETE FROM clube_membro_alergia`,
      ])
        await expect(q.execute(app)).rejects.toThrow(negado);
      // O número de membros sai da marca do membro (sem tocar no cadastro).
      expect(await membrosDoClube(app)).toBe(await membrosDoClube(db));
      // A função da exclusão não apaga o cadastro de conta viva (nem pela loja nem pela gestão).
      for (const b of [app, loja]) expect((await erroDoBanco(sql`SELECT loja_conta_apagar_clube(${m.contaId})`.execute(b))).message).toMatch(/conta apagada a pedido/);
      // A exclusão a pedido (pela loja, o caminho da conta; desde a 0133 a gestão não executa as funções da sessão): apaga o
      // cadastro e as alergias e grava o fim "conta_apagada".
      await apagarContaDoCliente(loja, m.segredo, { confirmar: true });
      for (const t of ["clube_membro_dados", "clube_membro_alergia"])
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} WHERE conta_id = ${m.contaId}`.execute(db)).rows[0]!.n, t).toBe(0);
      expect((await sql<{ motivo: string }>`SELECT f.motivo FROM clube_membro_fim f JOIN clube_membro x ON x.id = f.membro_id WHERE x.conta_id = ${m.contaId}`.execute(db)).rows).toEqual([{ motivo: "conta_apagada" }]);
    } finally {
      await app.destroy();
    }
  });

  it("item 5 da rodada 2: sem a chave fora dos testes e do desenvolvimento, o registro de erro diz por quê (sem o valor)", () => {
    const erros: string[] = [];
    const original = console.error;
    console.error = (m: unknown) => void erros.push(String(m));
    try {
      expect(chaveDoClube({ NODE_ENV: "production", ERP_AMBIENTE: "homologacao", ERP_CHAVE_CLUBE: "" })).toBeNull();
      expect(chaveDoClube({ NODE_ENV: "test" })).toHaveLength(32);
    } finally {
      console.error = original;
    }
    expect(erros).toEqual([JSON.stringify({ nivel: "erro", mensagem: "ERP_CHAVE_CLUBE vazia: o Clube fica indisponível (a chave vem do cofre)." })]);
  });

  it("revisão do PR 371, item 8: uma troca agendada que começa a valer no meio do Pagar faz o banco recusar: 'o total mudou', nada gravado", async () => {
    const m = await membro();
    const itens = [{ produtoId: suco, quantidade: 2 }];
    expect((await revisar(m, itens)).totalCentavos).toBe(1900);
    const b = corpo(itens, 1900);
    const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
    // O "Pagar" revisa com a versão de agora (5%) e para na reserva; ENQUANTO ele espera, uma troca (10%) passa a valer
    // (gravada com a hora de agora, como uma troca agendada cuja hora chegou; sem depender de relógio).
    let soltar!: () => void;
    const segurando = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const travada = new Promise<void>((ok) => (travou = ok));
    let pidDaTrava = 0;
    const trava = outroDb.transaction().execute(async (trx) => {
      await sql`SELECT id FROM estoque_item WHERE id = ${item} FOR UPDATE`.execute(trx);
      pidDaTrava = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(trx)).rows[0]!.pid;
      travou();
      await segurando;
    });
    try {
      await travada;
      const pagamento = erroDe(pagar(m, b));
      let esperou = false;
      for (let i = 0; i < 400 && !esperou; i++) {
        esperou = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND ${pidDaTrava}::int = ANY(pg_blocking_pids(pid)) AND query ILIKE '%FROM estoque_item%FOR UPDATE%'`.execute(db)).rows[0]!.n > 0;
        if (!esperou) await new Promise((ok) => setTimeout(ok, 25));
      }
      expect(esperou, "o Pagar precisa estar parado na reserva antes de a troca valer").toBe(true);
      const nova = await versaoDoClubeDaquiA(db, 0, { descontoPb: 1000, horarios: TODO_DIA });
      expect(await vigente()).toBe(nova);
      soltar();
      await trava;
      expect((await pagamento).message).toBe("O total mudou agora. Confira o pedido e toque em Pagar de novo.");
      expect(await doPedido(b.chave as string)).toBeUndefined();
    } finally {
      soltar();
      await trava.catch(() => undefined);
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });

  it("Pagar de verdade: a categoria desativada no meio do Pagar faz o banco recusar o desconto: 'o total mudou', nada gravado nem cobrado", async () => {
    const m = await membro();
    const itens = [{ produtoId: bolo, quantidade: 2 }];
    expect((await revisar(m, itens)).totalCentavos).toBe(3800);
    const b = corpo(itens, 3800);
    const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
    const cobrancasAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_cobranca`.execute(db)).rows[0]!.n;
    // Outra conexão trava o item de estoque do bolo: o "Pagar" revisa (com a categoria ativa), lança os itens e para na
    // reserva. Enquanto ele espera, a categoria é desativada; solta a trava e o "Pagar" segue até o gatilho do pedido.
    let soltar!: () => void;
    const segurando = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const travada = new Promise<void>((ok) => (travou = ok));
    let pidDaTrava = 0;
    const trava = outroDb.transaction().execute(async (trx) => {
      await sql`SELECT id FROM estoque_item WHERE id = ${item} FOR UPDATE`.execute(trx);
      pidDaTrava = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(trx)).rows[0]!.pid;
      travou();
      await segurando;
      await sql`UPDATE categoria SET ativo = false WHERE id = ${doces}`.execute(trx);
    });
    try {
      await travada;
      const pagamento = erroDe(pagar(m, b));
      // Revisão da rodada 3 (item 0): espera até ver o PRÓPRIO "Pagar" parado na reserva, isto é, uma sessão travada por
      // ESTA trava (pg_blocking_pids) no "FOR UPDATE" do estoque; só então desativa a categoria e solta.
      let esperou = false;
      for (let i = 0; i < 400 && !esperou; i++) {
        const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND ${pidDaTrava}::int = ANY(pg_blocking_pids(pid)) AND query ILIKE '%FROM estoque_item%FOR UPDATE%'`.execute(db);
        esperou = r.rows[0]!.n > 0;
        if (!esperou) await new Promise((ok) => setTimeout(ok, 25));
      }
      expect(esperou, "o Pagar precisa estar parado na reserva antes de a categoria ser desativada").toBe(true);
      soltar();
      await trava;
      expect((await pagamento).message).toBe("O total mudou agora. Confira o pedido e toque em Pagar de novo.");
      expect(await doPedido(b.chave as string)).toBeUndefined();
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_cobranca`.execute(db)).rows[0]!.n).toBe(cobrancasAntes);
    } finally {
      soltar();
      await trava.catch(() => undefined);
      await sql`UPDATE categoria SET ativo = true WHERE id = ${doces}`.execute(db);
    }
  });

  it("item 7: categoria desativada sai do desconto mesmo guardada na versão, no cálculo e no banco", async () => {
    const m = await membro();
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, todasAsCategorias: false, categorias: [almoco, doces] });
    const v = await vigente();
    try {
      expect((await descontoDoClubeDaConta(db, unidade, m.contaId, [{ categoriaId: doces, totalCentavos: 2000 }]))?.resultado.descontoCentavos).toBe(100);
      const bolos = [{ produtoId: bolo, quantidade: 2 }];
      expect((await erroDoBanco(forjar(m.contaId, { desconto: 200, versao: v, itens: bolos }, db))).message).toBe("desfaz");
      // Desativada no cadastro (numa transação desfeita no fim, para não mexer nos outros testes): sem desconto.
      const desativada = await db
        .transaction()
        .execute(async (trx) => {
          await sql`UPDATE categoria SET ativo = false WHERE id = ${doces}`.execute(trx);
          throw { r: await descontoDoClubeDaConta(trx, unidade, m.contaId, [{ categoriaId: doces, totalCentavos: 2000 }]) };
        })
        .catch((x: { r: Awaited<ReturnType<typeof descontoDoClubeDaConta>> }) => x.r);
      expect([desativada?.resultado.descontoCentavos, desativada?.resultado.motivo]).toEqual([0, "sem_itens_do_clube"]);
      expect((await sql<{ ativo: boolean }>`SELECT ativo FROM categoria WHERE id = ${doces}`.execute(db)).rows[0]!.ativo).toBe(true);
      const e = await erroDoBanco(forjar(m.contaId, { desconto: 1, versao: v, itens: bolos, antes: (trx) => sql`UPDATE categoria SET ativo = false WHERE id = ${doces}`.execute(trx).then(() => undefined) }, db));
      expect(e.message).toMatch(/acima do percentual ou do teto/);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
  });
});
