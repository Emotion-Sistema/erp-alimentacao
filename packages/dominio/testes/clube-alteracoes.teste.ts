/**
 * Clube E-MOTION: a reconferência quando um membro troca o endereço ou o telefone (decisão do responsável de 24/12/2026
 * sobre o item 3 da revisão do PR 396; decisão 0072; migração 0098), contra o PostgreSQL real, com os papéis de verdade (as
 * trocas pelo `erp_loja`; a conferência pelo `erp_app`):
 * - o endereço do Clube ou o telefone da conta que passa a bater 2 entre 3 (nascimento, endereço e telefone) com outra conta
 *   do Clube: a troca acontece, a pessoa continua no Clube e com os pontos, e a alteração entra na lista do gerente; um
 *   critério só não entra; a troca só de grafia (ou da rua) não confere de novo; o dado trocado tem de estar entre os que
 *   bateram (H74);
 * - "Está certo" e "Tirar do Clube" (o mesmo caminho do "Sair do Clube"), com autor, horário, motivo e auditoria; quem sai
 *   sozinho ou apaga a conta fecha a alteração; cada cargo pela função;
 * - duas trocas ao mesmo tempo que colidem: a segunda vê a primeira; dois gerentes ao mesmo tempo: uma decisão só;
 * - o cliente não recebe nada que revele a coincidência; os papéis só fazem o que é deles.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  ALTERACAO_JA_CONFERIDA,
  ALTERACAO_JA_SAIU,
  alteracoesDoClube,
  apagarContaDoCliente,
  clubeDaConta,
  contaDaSessao,
  cpfFicticio,
  criarUsuario,
  ENTRADA_PARA_CONFERIR,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  ErroDeRegra,
  liberarEntradaDoClube,
  marcarAlteracaoCerta,
  mudarDadosDoCliente,
  mudarEnderecoDoClube,
  pedirCodigoDeEntrada,
  pedirCortesiaDeAniversario,
  sairDoClube,
  salvarPresente,
  salvarRegrasDoClube,
  SENHA_DE_TESTE,
  tirarDoClubePelaAlteracao,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, prepararDados, telefoneDeTeste, pedidoPagoDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let outraLoja: Banco;
let app: Banco;
let outroApp: Banco;
let worker: Banco;
let socio: Ator;
let dono: Ator;
let gerente: Ator;
let administrador: Ator;
let programador: Ator;
let caixa: Ator;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS_DO_CLUBE = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 0, horarios: TODO_DIA };
const negado = /permission denied|permissão negada/;

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 3);
}
async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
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
  await prepararDados(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  outroApp = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  administrador = await atorDoCargo(db, "administrador");
  caixa = await atorDoCargo(db, "caixa");
  const login = `prog.alteracoes.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Alterações ${s}`, login, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", login);
  await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
}, 60_000);
afterAll(async () => {
  await salvarPresente(db, socio, { tipo: "aniversario", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
  await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
  for (const b of [loja, outraLoja, app, outroApp, worker]) await b.destroy();
  await db.destroy();
});

async function novaConta(telefone = telefoneDeTeste(), banco: Banco = loja) {
  const email = `alteracoes.${s}.${++n}@exemplo.com`;
  const nome = `Cliente Alterações ${s} ${n}`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(banco, { email }, enviadorSimulado);
  const r = await entrarComCodigo(banco, { email, codigo: codigoDeTeste, cadastro: { nome, telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, nome, segredo: r.segredo, contaId: (await contaDaSessao(banco, r.segredo))!.contaId, telefone };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
const nascimentoUnico = () => {
  const k = ++n;
  return `${1950 + (k % 50)}-${String(1 + (k % 12)).padStart(2, "0")}-${String(1 + (Math.floor(k / 12) % 28)).padStart(2, "0")}`;
};
let semente = Math.floor(Math.random() * 9000);
const enderecoUnico = () => ({ rua: "Rua das Flores", numero: String(1000 + (++semente % 8000)), complemento: complementoDeTeste(), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" });
type Endereco = ReturnType<typeof enderecoUnico>;
type Cadastro = { cpf: string; nascimento: string; cep: string; endereco: Endereco };
const cadastroUnico = (): Cadastro => ({ cpf: cpfFicticio(), nascimento: nascimentoUnico(), cep: "36010-010", endereco: enderecoUnico() });
const ip = () => `198.51.100.${++n % 250}`;
async function membro(cad: Cadastro = cadastroUnico(), telefone?: string) {
  const c = await novaConta(telefone);
  await entrarNoClube(loja, c.segredo, { ...cad, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: ip() });
  return { ...c, cad };
}
const mudarEndereco = (m: Conta, endereco: Endereco, cep = "36010-010", banco: Banco = loja) => mudarEnderecoDoClube(banco, m.segredo, { cep, endereco });
const mudarTelefone = (m: Conta, telefone: string, banco: Banco = loja) => mudarDadosDoCliente(banco, m.segredo, { nome: m.nome, telefone });
type Alteracao = { id: number; mudou: string; esperando: boolean; decisao: string | null; por: number | null; motivo: string | null; batidas: { conta_id: number; criterios: string[] }[] };
const alteracoesDe = async (contaId: number): Promise<Alteracao[]> =>
  (
    await sql<Alteracao>`
      SELECT a.id::int AS id, a.mudou, x.alteracao_id IS NULL AS esperando, x.decisao, x.por, x.motivo,
        (SELECT jsonb_agg(jsonb_build_object('conta_id', b.conta_id, 'criterios', b.criterios) ORDER BY b.conta_id) FROM clube_alteracao_conferencia_conta b WHERE b.alteracao_id = a.id) AS batidas
      FROM clube_alteracao_conferencia a LEFT JOIN clube_alteracao_decisao x ON x.alteracao_id = a.id WHERE a.conta_id = ${contaId} ORDER BY a.id`.execute(db)
  ).rows;
const ehMembro = async (contaId: number) => (await sql<{ m: number | null }>`SELECT clube_membro_ativo(${contaId}) AS m`.execute(db)).rows[0]!.m !== null;
const saldo = async (contaId: number) => (await sql<{ s: number }>`SELECT clube_pontos_saldo(${contaId}) AS s`.execute(db)).rows[0]!.s;
const movimentos = async (contaId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.n;
/** Um membro (b) que, depois de entrar, troca o endereço para o de outro membro (a) com o mesmo nascimento: 2 entre 3. */
async function parQueColide() {
  const a = await membro();
  const b = await membro({ ...cadastroUnico(), nascimento: a.cad.nascimento });
  expect(await alteracoesDe(b.contaId)).toEqual([]);
  await mudarEndereco(b, a.cad.endereco);
  const lista = await alteracoesDe(b.contaId);
  expect(lista).toHaveLength(1);
  return { a, b, alteracao: lista[0]! };
}
/** Hoje no relógio da loja (MM-DD): um nascimento na semana do aniversário, para a cortesia dar pontos ao membro. */
const nascidoHoje = async () => `1988-${(await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'MM-DD') AS d`.execute(db)).rows[0]!.d}`;

describe("a troca que colide entra na lista (responsável, 24/12/2026)", () => {
  it("endereço: a troca vale, a pessoa continua no Clube e com os pontos, e a alteração fica para conferir; nada no que o cliente vê", async () => {
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 40, validadeDias: 30 });
    const a = await membro({ ...cadastroUnico(), nascimento: await nascidoHoje() });
    const b = await membro({ ...cadastroUnico(), nascimento: a.cad.nascimento });
    await pedidoPagoDeTeste(db, b.contaId);
    await pedirCortesiaDeAniversario(loja, b.segredo, {});
    expect(await saldo(b.contaId)).toBe(40);
    const antes = await movimentos(b.contaId);
    const r = await mudarEndereco(b, a.cad.endereco);
    // A troca aconteceu e a pessoa não foi bloqueada nem avisada.
    expect(r.membro!.endereco).toEqual(a.cad.endereco);
    expect(await ehMembro(b.contaId)).toBe(true);
    expect(r.conferencia).toBe(false);
    const resposta = JSON.stringify(r);
    for (const segredo of [a.nome, a.email, "conferir", "gerente", "coincid"]) expect(resposta).not.toContain(segredo);
    expect(await alteracoesDe(b.contaId)).toMatchObject([{ mudou: "endereco", esperando: true, batidas: [{ conta_id: a.contaId, criterios: ["nascimento", "endereco"] }] }]);
    // Os pontos não mudam.
    expect([await saldo(b.contaId), await movimentos(b.contaId)]).toEqual([40, antes]);
    // A outra conta (a que já estava) não entra na lista.
    expect(await alteracoesDe(a.contaId)).toEqual([]);
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
  });

  it("telefone (o da conta, com ou sem o 9 da frente): a troca que bate 2 entre 3 entra na lista; trocar só o nome, não", async () => {
    const a = await membro();
    const b = await membro({ ...cadastroUnico(), nascimento: a.cad.nascimento });
    await mudarDadosDoCliente(loja, b.segredo, { nome: `${b.nome} Silva`, telefone: b.telefone });
    expect(await alteracoesDe(b.contaId)).toEqual([]);
    // O telefone de a sem o 9 da frente (DDD + os últimos 8): o mesmo telefone (H62).
    const outroJeito = `${a.telefone.slice(0, 2)}${a.telefone.slice(-8)}`;
    expect(outroJeito).not.toBe(a.telefone);
    await mudarTelefone({ ...b, nome: `${b.nome} Silva` }, outroJeito);
    expect(await alteracoesDe(b.contaId)).toMatchObject([{ mudou: "telefone", esperando: true, batidas: [{ conta_id: a.contaId, criterios: ["nascimento", "telefone"] }] }]);
    expect(await ehMembro(b.contaId)).toBe(true);
  });

  it("um critério só não entra; a troca só de grafia ou da rua não confere de novo; conta fora do Clube não entra", async () => {
    const a = await membro();
    // Só o endereço igual (o resto diferente): não entra.
    const c = await membro();
    await mudarEndereco(c, a.cad.endereco);
    expect(await alteracoesDe(c.contaId)).toEqual([]);
    // Só o telefone igual: não entra.
    const d = await membro();
    await mudarTelefone(d, a.telefone);
    expect(await alteracoesDe(d.contaId)).toEqual([]);
    // b colide pelo endereço; depois muda só a grafia do complemento e a rua (o mesmo endereço para comparar): nada novo.
    const par = await parQueColide();
    const grafia = { ...par.a.cad.endereco, rua: "Avenida Outra", complemento: ` ${par.a.cad.endereco.complemento.toUpperCase()}.` };
    const r = await mudarEndereco(par.b, grafia);
    expect(r.membro!.endereco.rua).toBe("Avenida Outra");
    expect(await alteracoesDe(par.b.contaId)).toHaveLength(1);
    // A mesma troca de verdade (outro número que bate de novo, depois volta): cada troca que colide conta uma vez.
    await mudarEndereco(par.b, enderecoUnico());
    await mudarEndereco(par.b, par.a.cad.endereco);
    expect(await alteracoesDe(par.b.contaId)).toHaveLength(2);
    // Quem não está no Clube troca o telefone para o de um membro: nada.
    const fora = await novaConta();
    await mudarTelefone(fora, a.telefone);
    expect(await alteracoesDe(fora.contaId)).toEqual([]);
  });

  it("H74: o dado trocado tem de estar entre os que bateram (dois membros que já batiam, liberados, trocando outra coisa, não entram)", async () => {
    const a = await membro();
    // b entra com o mesmo nascimento e o mesmo endereço: fica para conferir, e o gerente libera (moram juntos).
    const b = await novaConta();
    const e = await erroDe(entrarNoClube(loja, b.segredo, { ...cadastroUnico(), nascimento: a.cad.nascimento, endereco: a.cad.endereco, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: ip() }));
    expect(e.message).toBe(ENTRADA_PARA_CONFERIR);
    const conf = (await sql<{ id: number }>`SELECT id::int AS id FROM clube_entrada_conferencia WHERE conta_id = ${b.contaId}`.execute(db)).rows[0]!.id;
    await liberarEntradaDoClube(app, gerente, { id: conf, motivo: "Irmãos na mesma casa" });
    // b troca o telefone para um novo: o par nascimento e endereço continua, mas o telefone não está nele: não entra.
    await mudarTelefone(b, telefoneDeTeste());
    expect(await alteracoesDe(b.contaId)).toEqual([]);
    // b troca o telefone para o de a: agora o telefone bateu também (os três): entra.
    await mudarTelefone(b, a.telefone);
    expect(await alteracoesDe(b.contaId)).toMatchObject([{ mudou: "telefone", batidas: [{ conta_id: a.contaId, criterios: ["nascimento", "endereco", "telefone"] }] }]);
  });
});

describe("o telefone trocado enquanto a entrada espera a conferência (revisão do PR 398, item 2)", () => {
  /** b pede para entrar com o mesmo nascimento e o mesmo endereço de a: fica para conferir. Devolve a entrada. */
  async function entradaEsperando(a: Awaited<ReturnType<typeof membro>>, telefone?: string) {
    const b = await novaConta(telefone);
    const e = await erroDe(entrarNoClube(loja, b.segredo, { ...cadastroUnico(), nascimento: a.cad.nascimento, endereco: a.cad.endereco, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: ip() }));
    expect(e.message).toBe(ENTRADA_PARA_CONFERIR);
    const conf = (await sql<{ id: number }>`SELECT id::int AS id FROM clube_entrada_conferencia WHERE conta_id = ${b.contaId}`.execute(db)).rows[0]!.id;
    return { b, conf };
  }

  it("trocou o telefone na espera: liberada a entrada, a comparação é refeita e a alteração entra na lista", async () => {
    const a = await membro();
    const { b, conf } = await entradaEsperando(a);
    // Na espera, b ainda não é membro: trocar o telefone não confere nada (não há cadastro do Clube).
    await mudarTelefone(b, a.telefone);
    expect(await alteracoesDe(b.contaId)).toEqual([]);
    await liberarEntradaDoClube(app, gerente, { id: conf, motivo: "Moram juntas" });
    expect(await ehMembro(b.contaId)).toBe(true);
    expect(await alteracoesDe(b.contaId)).toMatchObject([
      { mudou: "telefone", esperando: true, batidas: [{ conta_id: a.contaId, criterios: ["nascimento", "endereco", "telefone"] }] },
    ]);
    expect((await alteracoesDoClube(app, gerente)).find((x) => x.quem.contaId === b.contaId)).toMatchObject({ mudou: "telefone", situacao: "para_conferir" });
  });

  it("sem trocar o telefone na espera: liberar não cria alteração (o gerente já conferiu aquela coincidência, telefone incluído)", async () => {
    const a = await membro();
    // b entra já com o telefone de a (nascimento, endereço e telefone iguais): o gerente libera essa coincidência.
    const { b, conf } = await entradaEsperando(a, a.telefone);
    await mudarDadosDoCliente(loja, b.segredo, { nome: `${b.nome} Souza`, telefone: b.telefone });
    await liberarEntradaDoClube(app, gerente, { id: conf });
    expect(await ehMembro(b.contaId)).toBe(true);
    expect(await alteracoesDe(b.contaId)).toEqual([]);
  });
});

describe("a conferência na gestão", () => {
  it("a lista mostra o que mudou, o critério e a conta, só com o nome e o e-mail mascarado", async () => {
    const { a, b, alteracao } = await parQueColide();
    const item = (await alteracoesDoClube(app, gerente)).find((x) => x.id === alteracao.id)!;
    // Campo por campo: qualquer dado a mais (o endereço, o número da casa) já falha. O número da casa não é procurado solto no
    // texto: sorteado de 1000 a 8999, podia ser igual ao ano da data (2026) ou a um pedaço de outro número.
    const mascarado = expect.stringMatching(/\*\*\*/);
    expect(item).toStrictEqual({
      id: alteracao.id,
      em: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      mudou: "endereco",
      situacao: "para_conferir",
      noClube: true,
      quem: { contaId: b.contaId, nome: b.nome, emailMascarado: mascarado },
      batidas: [{ contaId: a.contaId, nome: a.nome, emailMascarado: mascarado, criterios: ["nascimento", "endereco"], aindaNoClube: true }],
      decisao: null,
    });
    const texto = JSON.stringify(item);
    for (const dado of [a.email, b.email, a.cad.nascimento, a.cad.endereco.complemento, a.telefone, a.cad.cpf]) expect(texto).not.toContain(dado);
  });

  it("\"Está certo\": a pessoa continua no Clube; decisão com autor, horário e motivo; auditoria; uma vez só; só inserção", async () => {
    const { b, alteracao } = await parQueColide();
    const r = await marcarAlteracaoCerta(app, gerente, { id: alteracao.id, motivo: "Irmãos na mesma casa" });
    expect(r).toMatchObject({ situacao: "certo", decisao: { motivo: "Irmãos na mesma casa" } });
    expect(r.decisao!.por).toBeTruthy();
    expect(await alteracoesDe(b.contaId)).toMatchObject([{ esperando: false, decisao: "certo", por: gerente.usuarioId, motivo: "Irmãos na mesma casa" }]);
    expect(await ehMembro(b.contaId)).toBe(true);
    const aud = (await sql<{ detalhes: { operacao: string; contaId: number } }>`SELECT detalhes FROM auditoria WHERE acao = 'clube.conferir_entradas' AND alvo_tipo = 'clube_alteracao' AND alvo_id = ${String(alteracao.id)} AND resultado = 'permitido'`.execute(db)).rows;
    expect(aud.map((x) => [x.detalhes.operacao, x.detalhes.contaId])).toEqual([["certo", b.contaId]]);
    expect((await erroDe(marcarAlteracaoCerta(app, socio, { id: alteracao.id }))).message).toBe(ALTERACAO_JA_CONFERIDA);
    expect((await erroDe(tirarDoClubePelaAlteracao(app, socio, { id: alteracao.id }))).message).toBe(ALTERACAO_JA_CONFERIDA);
    for (const q of [
      sql`UPDATE clube_alteracao_decisao SET decisao = 'tirada' WHERE alteracao_id = ${alteracao.id}`,
      sql`DELETE FROM clube_alteracao_conferencia_conta WHERE alteracao_id = ${alteracao.id}`,
      sql`DELETE FROM clube_alteracao_conferencia WHERE id = ${alteracao.id}`,
    ])
      expect((await erroDoBanco(q.execute(db))).message).toMatch(/não pode|recus|histórico|imutável|apag/i);
  });

  it("\"Tirar do Clube\": como sair do Clube (o cadastro sai, a conta continua, os pontos parados); o fim fica \"gerente\"; outras esperando também fecham", async () => {
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 25, validadeDias: 30 });
    try {
      const a = await membro({ ...cadastroUnico(), nascimento: await nascidoHoje() });
      const b = await membro({ ...cadastroUnico(), nascimento: a.cad.nascimento });
      await pedidoPagoDeTeste(db, b.contaId);
      await pedirCortesiaDeAniversario(loja, b.segredo, {});
      await mudarEndereco(b, a.cad.endereco);
      await mudarTelefone(b, a.telefone);
      const [primeira, segunda] = await alteracoesDe(b.contaId);
      expect([primeira!.esperando, segunda!.esperando]).toEqual([true, true]);
      const antes = await movimentos(b.contaId);
      const r = await tirarDoClubePelaAlteracao(app, socio, { id: primeira!.id, motivo: "Segunda conta da mesma pessoa" });
      expect(r).toMatchObject({ situacao: "tirada", noClube: false });
      expect(await ehMembro(b.contaId)).toBe(false);
      // O mesmo que sair: o cadastro do Clube saiu; a conta continua; os pontos ficam parados (H18).
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_membro_dados WHERE conta_id = ${b.contaId}`.execute(db)).rows[0]!.n).toBe(0);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados WHERE conta_id = ${b.contaId}`.execute(db)).rows[0]!.n).toBe(1);
      expect([await saldo(b.contaId), await movimentos(b.contaId)]).toEqual([25, antes]);
      expect((await sql<{ motivo: string }>`SELECT f.motivo FROM clube_membro_fim f JOIN clube_membro m ON m.id = f.membro_id WHERE m.conta_id = ${b.contaId}`.execute(db)).rows).toEqual([{ motivo: "gerente" }]);
      expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${b.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("clube_saiu");
      expect(await alteracoesDe(b.contaId)).toMatchObject([
        { decisao: "tirada", por: socio.usuarioId, motivo: "Segunda conta da mesma pessoa" },
        { decisao: "tirada", por: socio.usuarioId, motivo: null },
      ]);
      // A conta vê só que não está no Clube (os pontos parados), como quem saiu; pode pedir para entrar de novo.
      const vista = await clubeDaConta(loja, b);
      expect([vista.membro, vista.conferencia, vista.pontos!.saldo]).toEqual([null, false, 25]);
    } finally {
      await salvarPresente(db, socio, { tipo: "aniversario", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
    }
  });

  it("quem sai sozinho fecha a alteração como \"saiu\" (tirar é recusado; está certo fecha); apagar a conta fecha como \"conta apagada\"", async () => {
    const um = await parQueColide();
    await sairDoClube(loja, um.b.segredo, { confirmar: true });
    expect(await alteracoesDe(um.b.contaId)).toMatchObject([{ esperando: false, decisao: "saiu", por: null }]);
    const dois = await parQueColide();
    await apagarContaDoCliente(loja, dois.b.segredo, { confirmar: true });
    expect(await alteracoesDe(dois.b.contaId)).toMatchObject([{ esperando: false, decisao: "conta_apagada", por: null }]);
    const lista = await alteracoesDoClube(app, gerente);
    expect(lista.find((x) => x.id === dois.alteracao.id)).toMatchObject({ situacao: "conta_apagada", quem: { nome: null } });
    // A tirada que já não está no Clube (forçando a saída sem fechar, só no banco de teste): recusada com a mensagem.
    const tres = await parQueColide();
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO clube_membro_fim (membro_id, motivo) SELECT m.id, 'cliente' FROM clube_membro m WHERE m.conta_id = ${tres.b.contaId}
        AND NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)`.execute(trx);
    });
    expect((await erroDe(tirarDoClubePelaAlteracao(app, gerente, { id: tres.alteracao.id }))).message).toBe(ALTERACAO_JA_SAIU);
    expect((await marcarAlteracaoCerta(app, gerente, { id: tres.alteracao.id })).situacao).toBe("certo");
  });

  it("só sócios, gerente e programador veem e decidem; administrador e caixa recusados, com a recusa na auditoria", async () => {
    const { alteracao } = await parQueColide();
    for (const quem of [socio, dono, gerente, programador]) expect((await alteracoesDoClube(app, quem)).some((x) => x.id === alteracao.id)).toBe(true);
    for (const quem of [administrador, caixa]) {
      const antes = (await sql<{ id: number }>`SELECT coalesce(max(id), 0)::int AS id FROM auditoria`.execute(db)).rows[0]!.id;
      expect((await erroDe(alteracoesDoClube(app, quem))).codigo).toBe("sem_permissao");
      expect((await erroDe(marcarAlteracaoCerta(app, quem, { id: alteracao.id }))).codigo).toBe("sem_permissao");
      expect((await erroDe(tirarDoClubePelaAlteracao(app, quem, { id: alteracao.id }))).codigo).toBe("sem_permissao");
      const recusas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE id > ${antes} AND acao = 'clube.conferir_entradas' AND resultado = 'recusado' AND usuario_id = ${quem.usuarioId}`.execute(db)).rows[0]!.n;
      expect(recusas).toBe(3);
    }
    expect((await erroDe(alteracoesDoClube(app, null))).codigo).toBe("nao_autenticado");
    expect((await alteracoesDe((await alteracoesDoClube(app, gerente)).find((x) => x.id === alteracao.id)!.quem.contaId))[0]!.esperando).toBe(true);
    // Motivo com dado demais é recusado (o mesmo teto da entrada).
    expect((await erroDe(marcarAlteracaoCerta(app, gerente, { id: alteracao.id, motivo: "x".repeat(121) }))).codigo).toBe("dados_invalidos");
  });
});

describe("concorrência", () => {
  it("duas trocas ao mesmo tempo que passam a colidir (duas conexões): a segunda vê a primeira e entra na lista; nenhuma é bloqueada", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const nascimento = nascimentoUnico();
      const x = await membro({ ...cadastroUnico(), nascimento });
      const y = await membro({ ...cadastroUnico(), nascimento });
      const novo = enderecoUnico();
      // Uma terceira conexão segura a trava do nascimento: as duas trocas chegam lá e esperam juntas.
      let corrida: Promise<PromiseSettledResult<unknown>[]> | null = null;
      await db.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(9702, hashtext(${nascimento}))`.execute(trx);
        corrida = Promise.allSettled([mudarEndereco(x, novo, "36010-010", loja), mudarEndereco(y, novo, "36010-010", outraLoja)]);
        const esperando = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid = 9702 AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`.execute(db)).rows[0]!.n;
        for (let i = 0; i < 200 && (await esperando()) < 2; i++) await new Promise((r) => setTimeout(r, 25));
        expect(await esperando()).toBe(2);
      });
      const r = await corrida!;
      expect(r.every((v) => v.status === "fulfilled")).toBe(true);
      const total = [...(await alteracoesDe(x.contaId)), ...(await alteracoesDe(y.contaId))];
      expect(total).toHaveLength(1);
      expect(total[0]!.batidas[0]!.criterios).toEqual(["nascimento", "endereco"]);
      expect([await ehMembro(x.contaId), await ehMembro(y.contaId)]).toEqual([true, true]);
    }
  });

  it("dois gerentes decidindo a mesma alteração ao mesmo tempo (duas conexões): uma decisão só", async () => {
    const { b, alteracao } = await parQueColide();
    const r = await Promise.allSettled([marcarAlteracaoCerta(app, socio, { id: alteracao.id }), tirarDoClubePelaAlteracao(outroApp, gerente, { id: alteracao.id })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as ErroDeRegra).message).toBe(ALTERACAO_JA_CONFERIDA);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_alteracao_decisao WHERE alteracao_id = ${alteracao.id}`.execute(db)).rows[0]!.n).toBe(1);
    const certo = r[0]!.status === "fulfilled";
    expect(await ehMembro(b.contaId)).toBe(certo);
  });
});

describe("os papéis", () => {
  it("só os gatilhos gravam a alteração; a gestão só lê e decide pelas funções; a loja e o worker não leem nada dela", async () => {
    const { alteracao, b } = await parQueColide();
    for (const banco of [loja, worker])
      for (const q of [sql`SELECT count(*) FROM clube_alteracao_conferencia`, sql`SELECT count(*) FROM clube_alteracao_conferencia_conta`, sql`SELECT count(*) FROM clube_alteracao_decisao`])
        expect((await erroDoBanco(q.execute(banco))).message).toMatch(negado);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_alteracao_conferencia_conta WHERE alteracao_id = ${alteracao.id}`.execute(app)).rows[0]!.n).toBe(1);
    for (const q of [
      sql`INSERT INTO clube_alteracao_conferencia (conta_id, mudou) VALUES (${b.contaId}, 'endereco')`,
      sql`INSERT INTO clube_alteracao_decisao (alteracao_id, decisao, por) VALUES (${alteracao.id}, 'certo', ${socio.usuarioId})`,
      sql`SELECT clube_alteracao_reconferir(${b.contaId}, 'endereco')`,
      sql`SELECT clube_cortesia_pedir(${b.contaId})`,
      sql`SELECT clube_presente_aniversario(${b.contaId})`,
    ])
      expect((await erroDoBanco(q.execute(app))).message).toMatch(negado);
    for (const q of [sql`SELECT clube_alteracao_tirar(${alteracao.id}, ${socio.usuarioId}, null)`, sql`SELECT clube_alteracao_reconferir(${b.contaId}, 'endereco')`, sql`SELECT clube_cortesia_pedir(${b.contaId})`])
      expect((await erroDoBanco(q.execute(worker))).message).toMatch(negado);
    for (const q of [sql`SELECT clube_alteracao_certo(${alteracao.id}, ${socio.usuarioId}, null)`, sql`SELECT clube_alteracao_reconferir(${b.contaId}, 'endereco')`, sql`SELECT clube_presente_aniversario(${b.contaId})`])
      expect((await erroDoBanco(q.execute(loja))).message).toMatch(negado);
    // O banco confere o autor: sem uma pessoa ativa da equipe, nenhuma decisão é gravada (mesmo chamando a função direto).
    const inativo = (await sql<{ id: number }>`SELECT id FROM usuario WHERE NOT ativo ORDER BY id LIMIT 1`.execute(db)).rows[0]?.id ?? 0;
    for (const por of [0, inativo])
      for (const q of [sql`SELECT clube_alteracao_certo(${alteracao.id}, ${por}, null)`, sql`SELECT clube_alteracao_tirar(${alteracao.id}, ${por}, null)`])
        expect((await erroDoBanco(q.execute(db))).message).toMatch(/sem uma pessoa ativa da equipe/);
    expect((await alteracoesDe(b.contaId))[0]!.esperando).toBe(true);
  });
});

