/**
 * Portão 3, revisão de segurança da área pública, achado M1 (LGPD; migração 0133). Contra PostgreSQL real, com os papéis da
 * implantação (a loja no papel `erp_loja`, com as permissões de permissoesDaLoja; a gestão e o worker com as de
 * PERMISSOES_DAS_TABELAS). O processo da loja é o único exposto à internet: com uma falha que lhe desse SQL, ele NÃO pode:
 *  - ler, mudar ou apagar os dados pessoais de nenhuma conta direto nas tabelas (cliente_dados, clube_membro_dados com o
 *    CPF cifrado, clube_membro_alergia, dado de saúde);
 *  - criar sessão, ou apontar uma sessão para outra conta (entrar na conta dos outros);
 *  - chegar aos dados de outra conta pelas funções: elas recebem o segredo da sessão e só acham a conta daquela sessão; um
 *    segredo inventado, o resumo lido da tabela de sessões ou o de uma sessão encerrada não acham nada.
 * E continua fazendo o que a conta pede: ver e mudar os próprios dados, as alergias, sair do Clube, apagar a conta e baixar a
 * cópia dos dados (H24). Só dados fictícios (CPF de teste).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { FUNCOES_DA_SESSAO_DA_LOJA, PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  apagarContaDoCliente,
  contaDaSessao,
  copiaDosDadosDaConta,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  guardarNaContaDoCliente,
  mudarAlergiasDoClube,
  mudarDadosDoCliente,
  mudarEnderecoDoClube,
  pedirCodigoDeEntrada,
  sairDaContaDoCliente,
  sairDoClube,
  salvarRegrasDoClube,
  verContaDoCliente,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const negado = /permission denied|permissão negada/;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
// Sem pontos (pontosPorReal 0): as regras do Clube são do banco inteiro, e os pontos ligados mudam o que a conta de outros
// arquivos de teste mostra (o texto das regras dos pontos). No fim, o Clube volta desligado, como os outros arquivos deixam.
const REGRAS = { ligado: true, descontoPb: 0, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 0, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua Fictícia das Sondas", numero: "77", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const segredoInventado = () => randomBytes(32).toString("base64url");

function comoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 2);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql`GRANT erp_app, erp_worker TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = comoPapel("erp_app");
  worker = comoPapel("erp_worker");
  loja = await bancoDaLoja(db);
  await salvarRegrasDoClube(db, await atorDoCargo(db, "gerente_geral"), REGRAS);
});
afterAll(async () => {
  await salvarRegrasDoClube(db, await atorDoCargo(db, "gerente_geral"), { ...REGRAS, ligado: false });
  await loja?.destroy();
  await app?.destroy();
  await worker?.destroy();
  await db.destroy();
});

type Conta = { email: string; segredo: string; contaId: number; telefone: string };
/** Uma conta pela loja (o papel erp_loja), como a pessoa faz: o código no e-mail e o cadastro. */
async function novaConta(): Promise<Conta> {
  const email = `m1.${s}.${++n}@exemplo.com`;
  const telefone = telefoneDeTeste();
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente M1 ${s} ${n}`, telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId, telefone };
}
/** Um membro do Clube com alergia registrada (dado de saúde), pela loja. */
async function membroComAlergia(): Promise<Conta & { cpf: string }> {
  const c = await novaConta();
  const cpf = cpfFicticio();
  await entrarNoClube(loja, c.segredo, { cpf, nascimento: "1990-05-10", cep: "36010010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: `198.51.100.${n % 250}` });
  await mudarAlergiasDoClube(loja, c.segredo, { alergias: { alergenicos: ["ovos"], outra: true }, versao: VERSAO_DO_ACEITE_DAS_ALERGIAS });
  return { ...c, cpf };
}
const dadosNoBanco = async (contaId: number) =>
  (await sql<{ nome: string; telefone: string; endereco: unknown }>`SELECT nome, telefone, endereco FROM cliente_dados WHERE conta_id = ${contaId}`.execute(db)).rows[0];
const alergiasNoBanco = async (contaId: number) =>
  (await sql<{ alergenicos: string[]; outra: boolean }>`SELECT alergenicos, outra FROM clube_membro_alergia WHERE conta_id = ${contaId}`.execute(db)).rows[0] ?? null;
const enderecoDoClubeNoBanco = async (contaId: number) =>
  (await sql<{ endereco: { rua: string } }>`SELECT endereco FROM clube_membro_dados WHERE conta_id = ${contaId}`.execute(db)).rows[0]?.endereco ?? null;

describe("M1: a loja não chega direto aos dados pessoais de nenhuma conta", () => {
  it("ler, gravar, mudar e apagar direto nas tabelas: recusado (a sonda S1 da revisão não devolve mais nada)", async () => {
    const a = await membroComAlergia();
    // A sonda S1: o e-mail e o telefone de qualquer conta.
    await expect(sql`SELECT count(*), min(email), min(telefone) FROM cliente_dados`.execute(loja)).rejects.toThrow(negado);
    for (const tabela of ["cliente_dados", "clube_membro_dados", "clube_membro_alergia"]) {
      await expect(sql`SELECT * FROM ${sql.table(tabela)} LIMIT 1`.execute(loja), tabela).rejects.toThrow(negado);
      await expect(sql`SELECT conta_id FROM ${sql.table(tabela)} LIMIT 1`.execute(loja), tabela).rejects.toThrow(negado);
      await expect(sql`DELETE FROM ${sql.table(tabela)} WHERE conta_id = ${a.contaId}`.execute(loja), tabela).rejects.toThrow(negado);
    }
    // Trocar o e-mail de uma conta (para depois entrar nela com o código): recusado.
    await expect(sql`UPDATE cliente_dados SET email = 'invasor@exemplo.com' WHERE conta_id = ${a.contaId}`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE clube_membro_dados SET endereco = '{}'::jsonb WHERE conta_id = ${a.contaId}`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE clube_membro_alergia SET outra = false WHERE conta_id = ${a.contaId}`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone) SELECT 0, 'x', 'x@exemplo.com', '32999990000' WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) SELECT 0, ARRAY['ovos'] WHERE false`.execute(loja)).rejects.toThrow(negado);
    // O dado continua lá (nada mudou).
    expect(await alergiasNoBanco(a.contaId)).toEqual({ alergenicos: ["ovos"], outra: true });
    // A conta nova não nasce direto (só pela função de entrar).
    await expect(sql`INSERT INTO cliente_conta DEFAULT VALUES`.execute(loja)).rejects.toThrow(negado);
  });

  it("a sessão: a loja não cria sessão nem aponta a dela para outra conta; só grava o fim (e uma vez)", async () => {
    const a = await novaConta();
    const b = await novaConta();
    const minha = (await contaDaSessao(loja, b.segredo))!;
    const eu = segredoInventado();
    // Criar uma sessão com um segredo conhecido para a conta de outra pessoa: recusado.
    await expect(
      sql`INSERT INTO cliente_sessao (conta_id, resumo, expira_em) VALUES (${a.contaId}, ${createHash("sha256").update(eu).digest()}, now() + interval '1 day')`.execute(loja),
    ).rejects.toThrow(negado);
    // Apontar a própria sessão para a conta de outra pessoa, ou trocar o resumo: recusado (sem a permissão da coluna).
    await expect(sql`UPDATE cliente_sessao SET conta_id = ${a.contaId} WHERE id = ${minha.sessaoId}`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE cliente_sessao SET resumo = ${createHash("sha256").update(eu).digest()} WHERE id = ${minha.sessaoId}`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE cliente_sessao SET expira_em = now() + interval '900 days' WHERE id = ${minha.sessaoId}`.execute(loja)).rejects.toThrow(negado);
    // Nem o dono das tabelas troca a conta de uma sessão (o gatilho vale para todos), nem reabre uma encerrada.
    await expect(sql`UPDATE cliente_sessao SET conta_id = ${a.contaId} WHERE id = ${minha.sessaoId}`.execute(db)).rejects.toThrow(/só recebe o fim/);
    expect((await contaDaSessao(loja, b.segredo))!.contaId).toBe(b.contaId);
    // O fim, sim (o "Sair"), com o segredo da própria sessão nesta transação (Segurança S8d, migração 0226).
    await loja.transaction().execute(async (trx) => {
      await sql`SELECT set_config('erp.loja_sessao', ${b.segredo}, true)`.execute(trx);
      await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE id = ${minha.sessaoId} AND encerrada_em IS NULL`.execute(trx);
    });
    expect(await contaDaSessao(loja, b.segredo)).toBeNull();
    await expect(sql`UPDATE cliente_sessao SET encerrada_em = NULL WHERE id = ${minha.sessaoId}`.execute(db)).rejects.toThrow(/só recebe o fim/);
  });

  it("entrar: o banco confere o código em texto (Segurança S10a, migração 0233); a loja não grava, não reabre e não lê os códigos", async () => {
    const a = await novaConta();
    const b = await novaConta();
    // Gravar direto um código para o e-mail de outra pessoa, reabrir um usado ou ler os resumos: a loja não tem mais nenhuma
    // permissão na tabela (o M1 da revisão do PR 470 só fecha na S10b: até lá, a loja ainda sorteia o código pela função).
    await expect(
      sql`INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, expira_em) VALUES (decode('00', 'hex'), decode('00', 'hex'), decode('00', 'hex'), now() + interval '1 hour')`.execute(loja),
    ).rejects.toThrow(negado);
    await expect(sql`UPDATE cliente_codigo SET usado_em = NULL WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT codigo_resumo FROM cliente_codigo LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM cliente_codigo WHERE false`.execute(loja)).rejects.toThrow(negado);
    // As duas etapas (a tentativa numa transação, a resposta em outra; revisão do PR 815, B2).
    const tentar = async (email: string, codigo: string) => (await sql<{ id: string }>`SELECT loja_conta_tentar(${email}, ${codigo}, NULL) AS id`.execute(loja)).rows[0]!.id;
    const entrar = async (email: string, codigo: string, segredo = segredoInventado()) =>
      (await sql<{ situacao: string; conta_id: number | null }>`SELECT situacao, conta_id FROM loja_conta_entrar(${await tentar(email, codigo)}::bigint, ${email}, ${segredo}, 90, NULL, NULL, NULL)`.execute(loja)).rows[0]!;
    // Um código novo pedido para o e-mail de B não abre a conta de A.
    const { codigoDeTeste: codigoDeB } = await pedirCodigoDeEntrada(loja, { email: b.email }, enviadorSimulado);
    expect(await entrar(a.email, codigoDeB!)).toEqual({ situacao: "codigo_vencido", conta_id: null });
    // O número da linha do código não serve mais (a função antiga saiu).
    await expect(sql`SELECT * FROM loja_conta_entrar(${b.email}, 1::bigint, ${segredoInventado()}, 90, NULL, NULL, NULL)`.execute(loja)).rejects.toThrow(/does not exist|não existe/);
    // Errado: conta o erro; 5 erros e o código não vale mais (nem o certo depois).
    for (let i = 0; i < 5; i++) expect(await entrar(b.email, "000000" === codigoDeB ? "111111" : "000000")).toEqual({ situacao: "codigo_errado", conta_id: null });
    expect(await entrar(b.email, codigoDeB!)).toEqual({ situacao: "codigo_vencido", conta_id: null });
    // Um código VENCIDO (revisão do PR 470, BAIXO 1): recusado pelo banco e não usado. O prazo recua só no banco de teste.
    const { codigoDeTeste: vencido } = await pedirCodigoDeEntrada(loja, { email: b.email }, enviadorSimulado);
    await sql`UPDATE cliente_codigo SET criado_em = now() - interval '20 minutes', expira_em = now() - interval '1 second'
      WHERE id = (SELECT max(id) FROM cliente_codigo)`.execute(db);
    expect(await entrar(b.email, vencido!)).toEqual({ situacao: "codigo_vencido", conta_id: null });
    // Prazo da sessão fora do teto e segredo fora do formato: recusados.
    const { codigoDeTeste: certo } = await pedirCodigoDeEntrada(loja, { email: b.email }, enviadorSimulado);
    const t = await tentar(b.email, certo!);
    await expect(sql`SELECT * FROM loja_conta_entrar(${t}::bigint, ${b.email}, ${segredoInventado()}, 3650, NULL, NULL, NULL)`.execute(loja)).rejects.toThrow(/inválidos/);
    await expect(sql`SELECT * FROM loja_conta_entrar(${t}::bigint, ${b.email}, 'curto', 90, NULL, NULL, NULL)`.execute(loja)).rejects.toThrow(/inválidos/);
    // O certo: o código de B com o e-mail de B abre só a conta de B; usado, não serve de novo.
    expect(await entrar(b.email, certo!)).toEqual({ situacao: "entrou", conta_id: b.contaId });
    expect(await entrar(b.email, certo!)).toEqual({ situacao: "codigo_vencido", conta_id: null });
  });
});

describe("M1: pelas funções, cada sessão só alcança a própria conta", () => {
  it("ler: a sessão de A vê só A; o segredo inventado, o resumo lido da tabela e a sessão encerrada não veem nada", async () => {
    const a = await membroComAlergia();
    const b = await membroComAlergia();
    const daSessao = async (segredo: string | null) => ({
      conta: (await sql<{ conta_id: number; email: string }>`SELECT conta_id, email FROM loja_conta_dados(${segredo}::text)`.execute(loja)).rows,
      clube: (await sql<{ cpf_cifrado: string; alergenicos: string[] }>`SELECT cpf_cifrado, alergenicos FROM loja_clube_cadastro(${segredo}::text)`.execute(loja)).rows,
      alergia: (await sql<{ x: boolean | null }>`SELECT loja_clube_tem_alergia(${segredo}::text) AS x`.execute(loja)).rows[0]!.x,
      sessao: (await sql<{ conta_id: number }>`SELECT conta_id FROM loja_sessao_da_conta(${segredo}::text)`.execute(loja)).rows,
    });
    const deA = await daSessao(a.segredo);
    expect(deA.conta).toEqual([{ conta_id: a.contaId, email: a.email }]);
    expect(deA.clube).toHaveLength(1);
    expect(deA.clube[0]!.alergenicos).toEqual(["ovos"]);
    expect(deA.alergia).toBe(true);
    expect(deA.sessao).toEqual([{ conta_id: a.contaId }]);
    // O CPF cifrado que volta é o de A, nunca o de B.
    const cifrados = (await sql<{ conta_id: number; cpf_cifrado: string }>`SELECT conta_id, cpf_cifrado FROM clube_membro_dados WHERE conta_id IN (${a.contaId}, ${b.contaId})`.execute(db)).rows;
    expect(deA.clube[0]!.cpf_cifrado).toBe(cifrados.find((x) => x.conta_id === a.contaId)!.cpf_cifrado);
    // Segredo forjado (formato certo, sorteado), vazio, nulo, fora do formato e o resumo da sessão de B lido da tabela de
    // sessões (que a loja lê): nada.
    const resumoDeB = (await sql<{ r: Buffer }>`SELECT resumo AS r FROM cliente_sessao WHERE conta_id = ${b.contaId} ORDER BY id DESC LIMIT 1`.execute(loja)).rows[0]!.r;
    for (const forjado of [segredoInventado(), "", null, "x".repeat(44), "' OR true --", resumoDeB.toString("base64url").slice(0, 43), resumoDeB.toString("hex")]) {
      const r = await daSessao(forjado);
      expect(r, String(forjado)).toEqual({ conta: [], clube: [], alergia: null, sessao: [] });
    }
    // A sessão encerrada ("Sair") não vê mais nada.
    await sairDaContaDoCliente(loja, b.segredo);
    expect(await daSessao(b.segredo)).toEqual({ conta: [], clube: [], alergia: null, sessao: [] });
  });

  it("mudar: a sessão de A muda só A; com segredo forjado nada muda; B fica como estava", async () => {
    const a = await membroComAlergia();
    const b = await membroComAlergia();
    const antesB = { dados: await dadosNoBanco(b.contaId), alergias: await alergiasNoBanco(b.contaId), endereco: await enderecoDoClubeNoBanco(b.contaId) };
    // Pelo domínio, como a conta faz.
    await mudarDadosDoCliente(loja, a.segredo, { nome: "Nome Novo Fictício", telefone: "32988887777" });
    await guardarNaContaDoCliente(loja, a.segredo, { endereco: null, carrinho: [] });
    await mudarEnderecoDoClube(loja, a.segredo, { cep: "36015000", endereco: { ...ENDERECO, rua: "Rua Nova Fictícia" } });
    await mudarAlergiasDoClube(loja, a.segredo, { alergias: { alergenicos: ["leite"], outra: false }, versao: VERSAO_DO_ACEITE_DAS_ALERGIAS });
    expect(await dadosNoBanco(a.contaId)).toMatchObject({ nome: "Nome Novo Fictício", telefone: "32988887777" });
    expect(await alergiasNoBanco(a.contaId)).toEqual({ alergenicos: ["leite"], outra: false });
    expect((await enderecoDoClubeNoBanco(a.contaId))!.rua).toBe("Rua Nova Fictícia");
    // Direto nas funções, com segredo forjado: nulo (sem sessão) e nada muda em ninguém.
    for (const forjado of [segredoInventado(), null]) {
      const r = (
        await sql<{ d: boolean | null; e: boolean | null; c: boolean | null; ce: boolean | null; co: boolean | null; ga: boolean | null; ta: boolean | null; ap: string | null; ac: boolean }>`
          SELECT loja_conta_mudar_dados(${forjado}::text, 'Invasor', '32911112222') AS d,
                 loja_conta_guardar_endereco(${forjado}::text, '{"rua":"x"}'::jsonb) AS e,
                 loja_conta_guardar_carrinho(${forjado}::text, '[]'::jsonb) AS c,
                 loja_clube_mudar_endereco(${forjado}::text, '36010000', '{"rua":"x"}'::jsonb) AS ce,
                 loja_clube_mudar_ofertas(${forjado}::text, true) AS co,
                 loja_clube_guardar_alergias(${forjado}::text, ARRAY['soja'], false) AS ga,
                 loja_clube_tirar_alergias(${forjado}::text) AS ta,
                 loja_conta_apagar_dados(${forjado}::text) AS ap,
                 loja_clube_apagar_cadastro(${forjado}::text) AS ac`.execute(loja)
      ).rows[0]!;
      expect(r).toEqual({ d: null, e: null, c: null, ce: null, co: null, ga: null, ta: null, ap: null, ac: false });
    }
    // B não mudou em nada (nem pelo domínio de A, nem pelas funções forjadas).
    expect({ dados: await dadosNoBanco(b.contaId), alergias: await alergiasNoBanco(b.contaId), endereco: await enderecoDoClubeNoBanco(b.contaId) }).toEqual(antesB);
    // E A também não (o forjado não achou A).
    expect(await alergiasNoBanco(a.contaId)).toEqual({ alergenicos: ["leite"], outra: false });
  });

  it("apagar a conta e sair do Clube pela loja continuam: só a própria conta; a cópia dos dados (H24) só da própria conta", async () => {
    const a = await membroComAlergia();
    const b = await membroComAlergia();
    // A cópia de A: os dados de A (com o CPF completo, só para ela), nada de B.
    const copia = await copiaDosDadosDaConta(loja, a.segredo, {});
    expect(copia.conta).toMatchObject({ email: a.email, telefone: a.telefone });
    expect(copia.clube.cadastro?.alergias).toEqual({ nomes: expect.arrayContaining([expect.any(String)]), outra: true });
    expect(copia.clube.cadastro?.cpf.replace(/\D/g, "")).toBe(a.cpf.replace(/\D/g, ""));
    const texto = JSON.stringify(copia);
    expect(texto).not.toContain(b.email);
    const cpfDeB = b.cpf.replace(/\D/g, "");
    for (const forma of [cpfDeB, `${cpfDeB.slice(0, 3)}.${cpfDeB.slice(3, 6)}.${cpfDeB.slice(6, 9)}-${cpfDeB.slice(9)}`]) expect(texto).not.toContain(forma);
    // Com segredo forjado, a cópia não sai.
    await expect(copiaDosDadosDaConta(loja, segredoInventado(), {})).rejects.toMatchObject({ codigo: "nao_autenticado" });
    // B sai do Clube: só o cadastro de B some.
    await sairDoClube(loja, b.segredo, { confirmar: true });
    expect(await alergiasNoBanco(b.contaId)).toBeNull();
    expect(await enderecoDoClubeNoBanco(b.contaId)).toBeNull();
    expect(await alergiasNoBanco(a.contaId)).toEqual({ alergenicos: ["ovos"], outra: true });
    // A apaga a conta: os dados de A somem (os da conta e os do Clube); B continua com a conta.
    expect(await apagarContaDoCliente(loja, a.segredo, { confirmar: true })).toEqual({ apagada: true });
    expect(await dadosNoBanco(a.contaId)).toBeUndefined();
    expect(await alergiasNoBanco(a.contaId)).toBeNull();
    expect(await enderecoDoClubeNoBanco(a.contaId)).toBeNull();
    expect(await verContaDoCliente(loja, a.segredo)).toBeNull();
    expect((await verContaDoCliente(loja, b.segredo))!.email).toBe(b.email);
    // A exclusão do Clube pela função de número (loja_conta_apagar_clube) continua só para conta já apagada: a de B, não.
    await expect(sql`SELECT loja_conta_apagar_clube(${b.contaId})`.execute(loja)).rejects.toThrow(/conta apagada/);
  });
});

describe("M1: as funções da sessão são só da loja", () => {
  it("a gestão e o worker não executam nenhuma; nenhuma para PUBLIC; todas SECURITY DEFINER com o caminho de busca fixo", async () => {
    for (const f of FUNCOES_DA_SESSAO_DA_LOJA) {
      const r = (
        await sql<{ app: boolean; worker: boolean; publico: boolean; loja: boolean; definidor: boolean; config: string[] | null }>`
          SELECT has_function_privilege('erp_app', ${f}::regprocedure, 'EXECUTE') AS app, has_function_privilege('erp_worker', ${f}::regprocedure, 'EXECUTE') AS worker,
            has_function_privilege('public', ${f}::regprocedure, 'EXECUTE') AS publico, has_function_privilege('erp_loja', ${f}::regprocedure, 'EXECUTE') AS loja,
            p.prosecdef AS definidor, p.proconfig AS config FROM pg_proc p WHERE p.oid = ${f}::regprocedure`.execute(db)
      ).rows[0]!;
      expect({ ...r, config: undefined }, f).toEqual({ app: false, worker: false, publico: false, loja: true, definidor: true, config: undefined });
      expect(r.config, f).toContain("search_path=pg_catalog, public, pg_temp");
    }
    await expect(sql`SELECT * FROM loja_conta_dados(${segredoInventado()})`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM loja_clube_cadastro(${segredoInventado()})`.execute(worker)).rejects.toThrow(negado);
  });
});
