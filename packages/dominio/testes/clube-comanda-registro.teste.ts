/**
 * Clube E-MOTION, ajuste 5c (decisão 0072; H109 aprovada pelo responsável em 25/12/2026 com o teto de 2; H150 a H155;
 * migração 0111). Contra PostgreSQL real, com os papéis da implantação (a comanda, o caixa e a aba dos sócios pelo `erp_app`,
 * o código pela loja `erp_loja`), várias conexões nas disputas. Só dados fictícios (CPF de teste).
 * Cobre: só 2 comandas por dia por conta ganham pontos (rajada em várias conexões, três voltas, sem 40P01); a 3ª fica
 * identificada sem pontos (o alerta, a troca), a conta paga não dá pontos e o ganho forjado é recusado; tirar o Clube devolve
 * a vez; o dia no fuso da unidade (a virada); o registro dos sócios ("Comandas do Clube" e a ficha): a hora do banco, quem
 * digitou, onde, o desconto de funcionário (e qual valeu), o valor pago, os pontos ("a definir", "sem pontos: limite",
 * "tirado"); os filtros por dia e por pessoa; só os 3 cargos; a auditoria de cada abertura; nada de CPF ou alergia.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  aplicarDescontoFuncionario,
  calcularConta,
  codigoDoClubeParaComanda,
  comandasDoClube,
  COMANDAS_COM_PONTOS_POR_DIA,
  conferirEstoque,
  contaDaSessao,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviadorSimulado,
  enviarRodada,
  entrarComCodigo,
  entrarNoClube,
  fichaDoMembro,
  identificarNaComanda,
  lancarItem,
  pedirCodigoDeEntrada,
  receberPagamento,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  textoDosPontosDaComanda,
  tirarDaComanda,
  verClubeNaComanda,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  type ComandaDoClube,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, dadosPessoaisNaResposta, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let socio: Ator;
let dono: Ator;
let programador: Ator;
let atendente: Ator;
let caixa: Ator;
let prato: number;
let suco: number;
let funcionaria: { login: string; senha: string; nome: string };
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const ch = () => `registro-${s}-${++n}-${randomUUID().slice(0, 8)}`;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua do Registro", numero: "9", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const negado = /permission denied|permissão negada/;

async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; message: string; code?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; message: string };
  }
  throw new Error("era esperado um erro");
}
function bancoDoApp(): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_app");
  return criarBanco(u.href, 4);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  loja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  atendente = await atorDoCargo(db, "atendente");
  const lp = `prog.registro.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Registro ${s}`, login: lp, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", lp);
  const lc = `registro.cx.${s}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa Registro ${s}`, login: lc, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", lc);
  funcionaria = { login: `registro.func.${s}`, senha: SENHA_DE_TESTE, nome: `Rita Funcionária ${s}` };
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: funcionaria.nome, login: funcionaria.login, senha: SENHA_DE_TESTE, cargo: "cozinheira" });
  const t = (await criarTerminal(db, socio, { nome: `Registro ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  const cat = (await salvarCategoria(db, socio, { nome: `Registro ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Registro ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Registro"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Registro"), categoriaId: cat, precoCentavos: 4000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Registro"), categoriaId: cat, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const p of [prato, suco]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "10" }] } });
  await salvarRegrasDoClube(db, socio, REGRAS);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criadas}::int[]), 'cancelado', ${socio.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-registro-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login = ${`registro.cx.${s}`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login = ${`registro.cx.${s}`}`.execute(db);
  await abrirSempre(db);
  for (const b of [loja, app]) await b.destroy();
  await db.destroy();
});

async function membro(alergias: { alergenicos: string[]; outra: boolean } | null = null) {
  const email = `registro.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  // Os dados do cadastro ficam guardados para o teste conferir que nenhum aparece no registro dos sócios.
  const telefone = telefoneDeTeste();
  const complemento = complementoDeTeste();
  const nascimento = "1990-03-10";
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Joana Registro ${s}`, telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const cpf = cpfFicticio();
  await entrarNoClube(
    loja,
    r.segredo,
    {
      cpf,
      nascimento,
      cep: "36010-010",
      endereco: { ...ENDERECO, complemento },
      ...(alergias ? { alergias } : {}),
      aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ...(alergias ? { alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } : {}) },
    },
    { ip: `198.51.100.${++n % 250}` },
  );
  return { segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId, cpf, email, telefone, complemento, nascimento };
}
type Membro = Awaited<ReturnType<typeof membro>>;
const codigo = async (m: Membro) => (await codigoDoClubeParaComanda(loja, m.segredo, {})).codigo;
const criadas: number[] = [];
const comanda = async () => {
  const id = (await abrirPedido(app, atendente, { tipo: "balcao" })).pedidoId;
  criadas.push(id);
  return id;
};
/**
 * O pedido pelo app na mesa (QR Code; outra parte constrói), simulado pelo superusuário no banco de teste como a função dela
 * vai fazer (decisão do responsável de 25/12/2026, H161): a marca do teto do dia pela função reutilizável e a identificação
 * com origem 'app', na mesma transação. Só este caminho ganha pontos.
 */
const identificar = async (m: Membro, pedidoId?: number, quem: Ator = atendente, b: Banco = db) => {
  const p = pedidoId ?? (await comanda());
  const ganhaPontos = await b.transaction().execute(
    async (trx) =>
      (
        await sql<{ g: boolean }>`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos)
          VALUES (${p}, ${m.contaId}, NULL, ${quem.usuarioId}, 'app', clube_comanda_ganha_pontos_hoje(${m.contaId}, ${p})) RETURNING ganha_pontos AS g`.execute(trx)
      ).rows[0]!.g,
  );
  return { pedidoId: p, ganhaPontos };
};
/** O pedido com o atendente: o código digitado na comanda (só o alerta e a cortesia). */
const peloAtendente = async (m: Membro, pedidoId?: number, quem: Ator = atendente) => {
  const p = pedidoId ?? (await comanda());
  const v = await identificarNaComanda(app, quem, { pedidoId: p, codigo: await codigo(m) });
  return { pedidoId: p, ganhaPontos: v!.ganhaPontos, origem: v!.origem };
};
const rodadaAberta = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado <> 'enviada'`.execute(db)).rows[0]!.id;
async function consumirEPagar(pedidoId: number, produtoId = prato, antesDePagar?: () => Promise<unknown>) {
  await lancarItem(app, atendente, { pedidoId, produtoId, quantidade: 1 });
  await enviarRodada(app, atendente, { pedidoId, rodadaId: await rodadaAberta(pedidoId) });
  await antesDePagar?.();
  const c = await calcularConta(app, pedidoId);
  await receberPagamento(app, caixa, { pedidoId, forma: "pix", valorCentavos: c.saldoCentavos, chave: ch() });
  return c.totalCentavos;
}
const ganhos = async (contaId: number) =>
  (
    await sql<{ pedido_id: number; pontos: number }>`
      SELECT e.pedido_id, m.pontos FROM clube_ponto_movimento m JOIN pedido_conta_evento e ON e.id = m.conta_evento_id
      WHERE m.conta_id = ${contaId} AND m.tipo = 'ganho' ORDER BY m.id`.execute(db)
  ).rows;
/** Muda a hora das identificações (só no banco de teste, com os gatilhos desligados): a virada do dia. */
async function moverIdentificacoes(contaId: number, para: "ontem_no_fuso" | "hoje_no_fuso") {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const desloca = para === "ontem_no_fuso" ? sql`- interval '1 second'` : sql`+ interval '1 second'`;
    await sql`UPDATE pedido_clube c SET em = (date_trunc('day', clock_timestamp() AT TIME ZONE f.fuso) AT TIME ZONE f.fuso) ${desloca}
      FROM (SELECT p.id, coalesce(u.fuso_horario, 'America/Sao_Paulo') AS fuso FROM pedido p JOIN unidade u ON u.id = p.unidade_id) f
      WHERE f.id = c.pedido_id AND c.conta_id = ${contaId}`.execute(trx);
  });
}
const hojeNaLoja = async () =>
  (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE coalesce((SELECT fuso_horario FROM unidade WHERE id = ${atendente.unidadeId}), 'America/Sao_Paulo'), 'YYYY-MM-DD') AS d`.execute(db))
    .rows[0]!.d;

describe("só 2 comandas por dia ganham pontos (H109, teto 2, responsável 25/12/2026)", () => {
  it("a 3ª em diante fica identificada sem pontos (o alerta continua); pagas, só as 2 primeiras dão pontos; o ganho forjado é recusado", async () => {
    expect(COMANDAS_COM_PONTOS_POR_DIA).toBe(2);
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const a = await identificar(m);
    const b = await identificar(m);
    const c = await identificar(m);
    const d = await identificar(m);
    expect([a, b, c, d].map((x) => x.ganhaPontos)).toEqual([true, true, false, false]);
    // A 3ª: o membro continua na comanda, com o alerta de alergia e os prêmios para quem atende.
    expect(await verClubeNaComanda(app, atendente, c.pedidoId)).toMatchObject({ nome: "Joana", saiu: false, alerta: "ALERGIA: glúten", ganhaPontos: false, premios: expect.any(Array) });
    for (const x of [a, b, c, d]) await consumirEPagar(x.pedidoId);
    expect(await ganhos(m.contaId)).toEqual([
      { pedido_id: a.pedidoId, pontos: 40 },
      { pedido_id: b.pedidoId, pontos: 40 },
    ]);
    // O ganho forjado na comanda sem pontos (pelo superusuário, no banco de teste) é recusado pela conferência do extrato.
    const ev = (await sql<{ id: number }>`SELECT max(id) AS id FROM pedido_conta_evento WHERE pedido_id = ${c.pedidoId}`.execute(db)).rows[0]!.id;
    const versao = (await sql<{ v: number }>`SELECT clube_versao_vigente() AS v`.execute(db)).rows[0]!.v;
    const forjado = await erroDe(
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por)
        VALUES (${m.contaId}, 'ganho', 40, ${ev}, ${versao}, 'infinity', ${caixa.usuarioId})`.execute(db),
    );
    expect(forjado.message).toMatch(/não confere com a conta paga da comanda/);
    // A marca não muda depois (só de inserção), nem pela gestão.
    expect((await erroDe(sql`UPDATE pedido_clube SET ganha_pontos = true WHERE conta_id = ${m.contaId}`.execute(db))).message).toMatch(/não pode|imutável|recusad|alterad/i);
    expect((await erroDe(sql`UPDATE pedido_clube SET ganha_pontos = true WHERE false`.execute(app))).message).toMatch(negado);
  });

  it("rajada: seis comandas pelo app ao mesmo tempo, em quatro conexões, três voltas: exatamente 2 com pontos, nenhuma recusada, sem 40P01", async () => {
    const u = urlDoBancoDeTeste();
    const bancos = [db, criarBanco(u, 2), criarBanco(u, 2), criarBanco(u, 2)];
    const pessoas = [atendente, caixa, socio, atendente];
    try {
      for (let volta = 0; volta < 3; volta++) {
        const m = await membro();
        const pedidos = await Promise.all(Array.from({ length: 6 }, () => comanda()));
        const r = await Promise.allSettled(pedidos.map((pedidoId, i) => identificar(m, pedidoId, pessoas[i % 4]!, bancos[i % 4]!)));
        const erros = r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason?.code ?? (x as PromiseRejectedResult).reason));
        expect(erros, `volta ${volta}`).toEqual([]);
        const marcas = r.map((x) => (x as PromiseFulfilledResult<{ ganhaPontos: boolean }>).value.ganhaPontos);
        expect(marcas.filter(Boolean), `volta ${volta}`).toHaveLength(COMANDAS_COM_PONTOS_POR_DIA);
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_clube WHERE conta_id = ${m.contaId} AND ganha_pontos`.execute(db)).rows[0]!.n).toBe(2);
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_clube WHERE conta_id = ${m.contaId}`.execute(db)).rows[0]!.n).toBe(6);
      }
    } finally {
      for (const b of bancos.slice(1)) await b.destroy();
    }
  });

  it("com o atendente nada ganha pontos nem gasta a vez do app; o teto não é para quem só chama a função de fora (nenhum papel a executa)", async () => {
    const m = await membro();
    for (let i = 0; i < 3; i++) expect(await peloAtendente(m)).toMatchObject({ ganhaPontos: false, origem: "atendente" });
    expect((await identificar(m)).ganhaPontos).toBe(true);
    expect((await erroDe(sql`SELECT clube_comanda_ganha_pontos_hoje(${m.contaId}, ${await comanda()})`.execute(app))).message).toMatch(negado);
    // A identificação pelo app precisa vir sem o código do atendente (e a do atendente, com ele).
    expect((await erroDe(sql`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos) VALUES (${await comanda()}, ${m.contaId}, NULL, ${atendente.usuarioId}, 'atendente', false)`.execute(db))).message).toMatch(/pedido_clube_codigo_do_atendente/);
  });

  it("o engano do atendente não gasta a vez: tirar o Clube de uma comanda devolve a vez; a comanda tirada não dá pontos", async () => {
    const m = await membro();
    const a = await identificar(m);
    const b = await identificar(m);
    await tirarDaComanda(app, atendente, { pedidoId: b.pedidoId });
    const c = await identificar(m);
    expect(c.ganhaPontos).toBe(true);
    expect((await identificar(m)).ganhaPontos).toBe(false);
    // Na comanda tirada, o Clube volta (outro código) já sem pontos: a vez foi para a outra comanda.
    expect((await identificar(m, b.pedidoId)).ganhaPontos).toBe(false);
    void a;
  });

  it("o dia é o da unidade (a virada no fuso): as de ontem não contam, as de hoje (logo depois da meia-noite da loja) contam", async () => {
    const ontem = await membro();
    await identificar(ontem);
    await identificar(ontem);
    await moverIdentificacoes(ontem.contaId, "ontem_no_fuso");
    expect((await identificar(ontem)).ganhaPontos).toBe(true);
    const hoje = await membro();
    await identificar(hoje);
    await identificar(hoje);
    await moverIdentificacoes(hoje.contaId, "hoje_no_fuso");
    expect((await identificar(hoje)).ganhaPontos).toBe(false);
  });
});

describe("o registro dos sócios: Comandas do Clube e a ficha (H153)", () => {
  it("cada comanda com a hora do banco, quem digitou, onde, o desconto de funcionário, o valor pago e os pontos; nada de CPF ou alergia", async () => {
    const m = await membro({ alergenicos: ["amendoim"], outra: false });
    // 1ª: com desconto de funcionário (15%), paga: 40,00 - 6,00 = 34,00 e 34 pontos.
    const a = await identificar(m);
    const totalA = await consumirEPagar(a.pedidoId, prato, () => aplicarDescontoFuncionario(app, caixa, { pedidoId: a.pedidoId, identificacao: { login: funcionaria.login, senha: funcionaria.senha }, chave: ch() }));
    expect(totalA).toBe(3400);
    // 2ª: aberta (a definir); 3ª: sem pontos (limite), paga; 4ª: tirada; 5ª: com o atendente (sem pontos), paga.
    const b = await identificar(m, undefined, caixa);
    const c = await identificar(m);
    await consumirEPagar(c.pedidoId, suco);
    const d = await identificar(m);
    await tirarDaComanda(app, atendente, { pedidoId: d.pedidoId });
    const e = await peloAtendente(m);
    await consumirEPagar(e.pedidoId, suco);

    const r = await comandasDoClube(app, socio, {});
    expect(r.dia).toBe(await hojeNaLoja());
    const minhas = r.comandas.filter((x) => x.contaId === m.contaId);
    const por = (p: number) => minhas.find((x) => x.pedidoId === p)!;
    const nomeDe = async (a: Ator) => (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${a.usuarioId}`.execute(db)).rows[0]!.nome;
    const em = async (p: number) => (await sql<{ em: Date }>`SELECT em FROM pedido_clube WHERE pedido_id = ${p} ORDER BY id LIMIT 1`.execute(db)).rows[0]!.em.toISOString();
    // A mais recente primeiro.
    expect(minhas.map((x) => x.pedidoId)).toEqual([e.pedidoId, d.pedidoId, c.pedidoId, b.pedidoId, a.pedidoId]);
    expect(por(a.pedidoId)).toEqual<ComandaDoClube>({
      id: expect.any(Number),
      chave: expect.stringMatching(/^\d+$/),
      pedidoId: a.pedidoId,
      contaId: m.contaId,
      membro: `Joana Registro ${s}`,
      onde: `Balcão ${a.pedidoId}`,
      identificadaEm: await em(a.pedidoId),
      porQuem: await nomeDe(atendente),
      porUsuarioId: atendente.usuarioId,
      celular: null,
      tiradaEm: null,
      tiradaPor: null,
      ganhaPontos: true,
      origem: "app",
      descontoDoClubeCentavos: 0,
      contaDeFuncionario: false,
      desconto: `Funcionário (${funcionaria.nome}), 15%`,
      descontoDeFuncionario: true,
      premios: 0,
      pontosTrocados: 0,
      valorPagoCentavos: 3400,
      naContaDe: null,
      situacaoDosPontos: "recebidos",
      pontos: 34,
    });
    expect(textoDosPontosDaComanda(por(a.pedidoId))).toBe("34 pontos");
    expect(por(b.pedidoId)).toMatchObject({ porQuem: await nomeDe(caixa), ganhaPontos: true, desconto: null, descontoDeFuncionario: false, valorPagoCentavos: null, situacaoDosPontos: "a_definir", pontos: 0 });
    expect(textoDosPontosDaComanda(por(b.pedidoId))).toBe("A definir até o pagamento");
    expect(por(c.pedidoId)).toMatchObject({ ganhaPontos: false, valorPagoCentavos: 1000, situacaoDosPontos: "limite_do_dia", pontos: 0 });
    expect(textoDosPontosDaComanda(por(c.pedidoId))).toBe("Sem pontos: passou do limite do dia (2 comandas)");
    expect(por(e.pedidoId)).toMatchObject({ origem: "atendente", ganhaPontos: false, valorPagoCentavos: 1000, situacaoDosPontos: "pelo_atendente", pontos: 0 });
    expect(textoDosPontosDaComanda(por(e.pedidoId))).toBe("Sem pontos: pedido pelo atendente");
    expect(por(d.pedidoId)).toMatchObject({ ganhaPontos: false, situacaoDosPontos: "tirado", tiradaPor: await nomeDe(atendente), tiradaEm: expect.any(String) });
    // Nada do cadastro do Clube: nem o CPF (nem pedaço), nem a alergia, nem o e-mail, o telefone, o endereço ou o nascimento.
    // Nunca procurando texto na lista inteira: ela traz as comandas do dia de TODOS os arquivos de teste, com nomes de sufixo
    // aleatório que às vezes formam "cpf" (o mesmo caso do PR 447). Três conferências:
    // (1) a forma: o topo, cada pessoa e cada linha (de qualquer arquivo) só com as chaves do registro (a linha "a", conferida
    //     inteira acima, é o modelo); uma chave nova, como "cpf" ou "alergias", aparece aqui;
    const chavesDaLinha = Object.keys(por(a.pedidoId)).sort();
    expect(Object.keys(r).sort()).toEqual(["comandas", "cortada", "dia", "pessoas"]);
    for (const x of r.comandas) expect(Object.keys(x).sort(), x.chave).toEqual(chavesDaLinha);
    for (const p of r.pessoas) expect(Object.keys(p).sort()).toEqual(["nome", "usuarioId"]);
    // (2) os dados únicos plantados neste membro: nenhum em nenhum valor da lista, nada com cara de e-mail ou de CPF; a conta
    //     (contaId) é a única chave "pessoal" que a tela interna mostra de propósito;
    expect(dadosPessoaisNaResposta(r, { contem: [m.cpf, m.email, m.telefone, m.complemento, m.nascimento], chavesPermitidas: ["contaId"] })).toEqual([]);
    // (3) nas linhas deste teste (só nelas: os nomes são os que ele criou), nem o pedaço do CPF, nem a alergia, nem palavra do cadastro.
    expect(dadosPessoaisNaResposta(minhas, { contem: [m.cpf.slice(3, 9)], chavesPermitidas: ["contaId"] })).toEqual([]);
    expect(JSON.stringify(minhas)).not.toMatch(/amendoim|alergi|cpf|@exemplo|nascimento/i);

    // A ficha do membro traz o mesmo registro.
    const ficha = await fichaDoMembro(app, socio, { contaId: m.contaId });
    expect(ficha.registroDeComandas).toEqual(minhas);
    expect(ficha.registroCortado).toBe(false);
    expect(JSON.stringify(ficha.registroDeComandas)).not.toMatch(/amendoim|alergi/i);

    // Filtros: por quem digitou; outro dia (vazio); dia inválido e campo a mais recusados.
    const doCaixa = await comandasDoClube(app, socio, { porUsuarioId: caixa.usuarioId });
    expect(doCaixa.comandas.filter((x) => x.contaId === m.contaId).map((x) => x.pedidoId)).toEqual([b.pedidoId]);
    expect(doCaixa.comandas.every((x) => x.porUsuarioId === caixa.usuarioId)).toBe(true);
    expect(doCaixa.pessoas.map((p) => p.usuarioId)).toEqual(expect.arrayContaining([atendente.usuarioId, caixa.usuarioId]));
    expect((await comandasDoClube(app, socio, { dia: "2001-02-03" })).comandas).toEqual([]);
    for (const errado of [{ dia: "2026-02-30" }, { dia: "ontem" }, { porUsuarioId: 0 }, { dia: "2026-12-25", cpf: "1" }])
      expect((await erroDe(comandasDoClube(app, socio, errado))).codigo, JSON.stringify(errado)).toBe("dados_invalidos");
  });

  it("a virada do dia na lista: a comanda de ontem (no fuso da loja) sai da lista de hoje e aparece na de ontem", async () => {
    const m = await membro();
    const a = await identificar(m);
    await moverIdentificacoes(m.contaId, "ontem_no_fuso");
    const hoje = await hojeNaLoja();
    const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    expect((await comandasDoClube(app, socio, { dia: hoje })).comandas.some((x) => x.pedidoId === a.pedidoId)).toBe(false);
    expect((await comandasDoClube(app, socio, { dia: ontem })).comandas.some((x) => x.pedidoId === a.pedidoId)).toBe(true);
  });

  it("revisão do PR 416: sem dia, o \"hoje\" é o da unidade de quem consulta (não o de São Paulo fixo)", async () => {
    expect(socio.unidadeId).not.toBeNull();
    const fusoAntes = (await sql<{ f: string | null }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.f;
    // Um fuso em que a data de agora é outra que a de São Paulo (um dos dois sempre é).
    const datas = (
      await sql<{ sp: string; kiri: string; menos12: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS sp,
        to_char(clock_timestamp() AT TIME ZONE 'Pacific/Kiritimati', 'YYYY-MM-DD') AS kiri, to_char(clock_timestamp() AT TIME ZONE 'Etc/GMT+12', 'YYYY-MM-DD') AS menos12`.execute(db)
    ).rows[0]!;
    const [fuso, esperado] = datas.kiri !== datas.sp ? ["Pacific/Kiritimati", datas.kiri] : ["Etc/GMT+12", datas.menos12];
    expect(esperado).not.toBe(datas.sp);
    await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = ${socio.unidadeId}`.execute(db);
    try {
      expect((await comandasDoClube(app, socio, {})).dia).toBe(esperado);
    } finally {
      await sql`UPDATE unidade SET fuso_horario = ${fusoAntes} WHERE id = ${socio.unidadeId}`.execute(db);
    }
  });

  it("só sócio investidor, sócio gerente e programador veem; os outros são recusados (na auditoria); cada abertura vai para a auditoria com o dia e o filtro", async () => {
    for (const quem of [dono, socio, programador]) expect((await comandasDoClube(app, quem, {})).dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const cargo of ["gerente", "administrador", "caixa", "atendente", "supervisor", "cozinheira"]) {
      const quem = cargo === "caixa" ? caixa : await atorDoCargo(db, cargo);
      const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND acao = 'clube.ver_membros' AND resultado = 'recusado'`.execute(db)).rows[0]!.n;
      expect((await erroDe(comandasDoClube(app, quem, {}))).codigo, cargo).toBe("sem_permissao");
      const depois = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND acao = 'clube.ver_membros' AND resultado = 'recusado'`.execute(db)).rows[0]!.n;
      expect(depois, cargo).toBe(antes + 1);
    }
    expect((await erroDe(comandasDoClube(app, null, {}))).codigo).toBe("nao_autenticado");
    await comandasDoClube(app, programador, { dia: "2026-12-24", porUsuarioId: atendente.usuarioId });
    const aud = (
      await sql<{ alvo_tipo: string; detalhes: Record<string, unknown> }>`
        SELECT alvo_tipo, detalhes FROM auditoria WHERE usuario_id = ${programador.usuarioId} AND acao = 'clube.ver_membros' AND resultado = 'permitido' ORDER BY id DESC LIMIT 1`.execute(db)
    ).rows[0]!;
    expect(aud).toEqual({ alvo_tipo: "clube_comandas", detalhes: { operacao: "abrir_comandas", dia: "2026-12-24", porUsuarioId: atendente.usuarioId } });
  });
});
