/**
 * Clube E-MOTION: proteção contra cadastro repetido na entrada (decisão 0072, H44, respostas do responsável de 23/12/2026;
 * migração 0097), contra o PostgreSQL real, com os papéis de verdade (a entrada pelo `erp_loja`; a conferência pelo
 * `erp_app`; o prazo pelo `erp_worker`):
 * - o CPF igual ao de outra conta do Clube bloqueia sozinho; 2 entre nascimento, endereço e telefone também (cada par);
 *   1 critério só não bloqueia; o endereço e o telefone comparados normalizados;
 * - bloqueia a ENTRADA, não a conta: a mesma resposta e o mesmo tempo para qualquer motivo, sem dizer o que bateu; com uma
 *   entrada esperando, nada é conferido de novo;
 * - a gestão vê o critério e a conta, sem dado pessoal; libera (a pessoa entra no Clube) ou recusa (pode pedir de novo),
 *   com autor, horário e motivo (RC-17) e a auditoria; o CPF continua um por conta;
 * - duas entradas ao mesmo tempo com dados que colidem: só uma passa direto, a outra cai na conferência;
 * - o prazo de 30 dias e a conta apagada apagam o cadastro guardado; os papéis só fazem o que é deles.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  apagarContaDoCliente,
  clubeDaConta,
  contaDaSessao,
  CLUBE_DESLIGADO_NA_LIBERACAO,
  CPF_AINDA_EM_OUTRA_CONTA,
  cpfFicticio,
  criarUsuario,
  ENTRADA_JA_CONFERIDA,
  ENTRADA_PARA_CONFERIR,
  entradasDoClube,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  ErroDeRegra,
  liberarEntradaDoClube,
  MOTIVO_MAXIMO,
  pedirCodigoDeEntrada,
  PISO_DA_ENTRADA_PARA_CONFERIR_MS,
  recusarEntradaDoClube,
  resumoDoCpfDoClube,
  rodarCadaTarefa,
  sairDoClube,
  salvarRegrasDoClube,
  SENHA_DE_TESTE,
  tarefasDoClubeNoWorker,
  vencerEntradasDoClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DAS_OFERTAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  type TarefaDoWorker,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, naMesmaJanela, prepararDados, telefoneDeTeste } from "./apoio";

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
/** A consulta como a loja, com o segredo da sessão da conta nesta transação (Segurança S8e, migração 0227). */
const comASessaoDe = (conta: { segredo: string }, q: { execute: (b: Banco) => Promise<unknown> }) =>
  loja.transaction().execute(async (trx) => {
    await sql`SELECT set_config('erp.loja_sessao', ${conta.segredo}, true)`.execute(trx);
    return q.execute(trx) as Promise<{ rows: Record<string, unknown>[] }>;
  });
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
  const login = `prog.entradas.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Entradas ${s}`, login, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", login);
  await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
}, 60_000);
afterAll(async () => {
  await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
  for (const b of [loja, outraLoja, app, outroApp, worker]) await b.destroy();
  await db.destroy();
});

/** Uma conta nova pela loja, com o telefone dado (só dígitos, como a conta guarda) ou um único. */
async function novaConta(telefone = telefoneDeTeste(), banco: Banco = loja) {
  const email = `entradas.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(banco, { email }, enviadorSimulado);
  const r = await entrarComCodigo(banco, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Entradas ${s} ${n}`, telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(banco, r.segredo))!.contaId, telefone };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
/** Um nascimento único (entre 1950 e 1999) e um endereço único (CEP do teste, número e complemento novos). */
const nascimentoUnico = () => {
  const k = ++n;
  return `${1950 + (k % 50)}-${String(1 + (k % 12)).padStart(2, "0")}-${String(1 + (Math.floor(k / 12) % 28)).padStart(2, "0")}`;
};
let semente = Math.floor(Math.random() * 9000);
const enderecoUnico = () => ({ rua: "Rua das Flores", numero: String(1000 + (++semente % 8000)), complemento: complementoDeTeste(), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" });
type Cadastro = { cpf: string; nascimento: string; cep: string; endereco: ReturnType<typeof enderecoUnico> | Record<string, string> };
const cadastroUnico = (): Cadastro => ({ cpf: cpfFicticio(), nascimento: nascimentoUnico(), cep: "36010-010", endereco: enderecoUnico() });
const comAceite = (c: Cadastro) => ({ ...c, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } });
const ip = () => `198.51.100.${++n % 250}`;
const entrar = (c: Conta, cad: Cadastro, banco: Banco = loja) => entrarNoClube(banco, c.segredo, comAceite(cad), { ip: ip() });
/** Um membro do Clube com um cadastro único (devolve o cadastro, para os testes copiarem o que quiserem). */
async function membro(cad: Cadastro = cadastroUnico(), telefone?: string) {
  const c = await novaConta(telefone);
  await entrar(c, cad);
  return { ...c, cad };
}
const conferenciasDe = async (contaId: number) =>
  (
    await sql<{ id: number; esperando: boolean; batidas: { conta_id: number; criterios: string[] }[] }>`
      SELECT e.id::int AS id, NOT EXISTS (SELECT 1 FROM clube_entrada_decisao x WHERE x.conferencia_id = e.id) AS esperando,
        (SELECT jsonb_agg(jsonb_build_object('conta_id', b.conta_id, 'criterios', b.criterios) ORDER BY b.conta_id) FROM clube_entrada_conferencia_conta b WHERE b.conferencia_id = e.id) AS batidas
      FROM clube_entrada_conferencia e WHERE e.conta_id = ${contaId} ORDER BY e.id`.execute(db)
  ).rows;
const ehMembro = async (contaId: number) => (await sql<{ m: number | null }>`SELECT clube_membro_ativo(${contaId}) AS m`.execute(db)).rows[0]!.m !== null;
const dadosGuardados = async (id: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_entrada_conferencia_dados WHERE conferencia_id = ${id}`.execute(db)).rows[0]!.n;
/** Entra e espera ficar para conferir (com a resposta única). Devolve a conferência. */
async function bloqueada(c: Conta, cad: Cadastro) {
  const e = await erroDe(entrar(c, cad));
  expect([e.codigo, e.message]).toEqual(["conflito", ENTRADA_PARA_CONFERIR]);
  expect(await ehMembro(c.contaId)).toBe(false);
  const lista = await conferenciasDe(c.contaId);
  return lista[lista.length - 1]!;
}

describe("o que bloqueia a entrada (H44)", () => {
  it("o CPF igual ao de uma conta do Clube bloqueia sozinho; a conta continua sem o Clube, e o cadastro fica guardado só para a conferência", async () => {
    const a = await membro();
    const b = await novaConta();
    const conf = await bloqueada(b, { ...cadastroUnico(), cpf: a.cad.cpf });
    expect(conf).toMatchObject({ esperando: true, batidas: [{ conta_id: a.contaId, criterios: ["cpf"] }] });
    expect(await dadosGuardados(conf.id)).toBe(1);
    // O CPF guardado para a conferência está cifrado e resumido, nunca em claro.
    const d = (await sql<{ t: string }>`SELECT cpf_resumo || cpf_cifrado AS t FROM clube_entrada_conferencia_dados WHERE conferencia_id = ${conf.id}`.execute(db)).rows[0]!.t;
    expect(d).not.toContain(a.cad.cpf);
    // A conta mostra a espera (sem o formulário), e mais nada do Clube; o evento sem o dado.
    const clube = await clubeDaConta(loja, b);
    expect([clube.membro, clube.conferencia]).toEqual([null, true]);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${b.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("clube_conferencia");
    // A conta de quem já estava no Clube não muda nada.
    expect(await ehMembro(a.contaId)).toBe(true);
    expect((await clubeDaConta(loja, a)).conferencia).toBe(false);
  });

  it("cada par bloqueia: nascimento e endereço, nascimento e telefone, endereço e telefone; os três também", async () => {
    // nascimento + endereço (telefone e CPF diferentes)
    const a = await membro();
    const b = await novaConta();
    expect((await bloqueada(b, { ...cadastroUnico(), nascimento: a.cad.nascimento, endereco: a.cad.endereco })).batidas).toEqual([{ conta_id: a.contaId, criterios: ["nascimento", "endereco"] }]);
    // nascimento + telefone
    const c = await membro();
    const d = await novaConta(c.telefone);
    expect((await bloqueada(d, { ...cadastroUnico(), nascimento: c.cad.nascimento })).batidas).toEqual([{ conta_id: c.contaId, criterios: ["nascimento", "telefone"] }]);
    // endereço + telefone
    const e = await membro();
    const f = await novaConta(e.telefone);
    expect((await bloqueada(f, { ...cadastroUnico(), endereco: e.cad.endereco })).batidas).toEqual([{ conta_id: e.contaId, criterios: ["endereco", "telefone"] }]);
    // os três (com CPF diferente)
    const g = await membro();
    const h = await novaConta(g.telefone);
    expect((await bloqueada(h, { ...g.cad, cpf: cpfFicticio() })).batidas).toEqual([{ conta_id: g.contaId, criterios: ["nascimento", "endereco", "telefone"] }]);
  });

  it("um critério só não bloqueia (nascimento, endereço ou telefone iguais a de outra conta, sozinhos): a pessoa entra", async () => {
    const a = await membro();
    const soNascimento = await novaConta();
    await entrar(soNascimento, { ...cadastroUnico(), nascimento: a.cad.nascimento });
    const soEndereco = await novaConta();
    await entrar(soEndereco, { ...cadastroUnico(), endereco: a.cad.endereco });
    const soTelefone = await novaConta(a.telefone);
    await entrar(soTelefone, cadastroUnico());
    for (const c of [soNascimento, soEndereco, soTelefone]) {
      expect(await ehMembro(c.contaId)).toBe(true);
      expect(await conferenciasDe(c.contaId)).toEqual([]);
    }
    // Um critério com cada uma de duas contas diferentes também não: os 2 têm de bater com a MESMA conta.
    const x = await membro();
    const y = await membro();
    const z = await novaConta(y.telefone);
    await entrar(z, { ...cadastroUnico(), nascimento: x.cad.nascimento });
    expect(await ehMembro(z.contaId)).toBe(true);
  });

  it("quem saiu do Clube não tem mais dado guardado: os mesmos dados (e o mesmo CPF) entram de novo em outra conta", async () => {
    const a = await membro();
    await sairDoClube(loja, a.segredo, { confirmar: true });
    const b = await novaConta(a.telefone);
    await entrar(b, a.cad);
    expect(await ehMembro(b.contaId)).toBe(true);
  });
});

describe("a normalização (H44)", () => {
  it("endereço: CEP + número + complemento, sem diferença de maiúscula, acento, espaço ou pontuação; outro CEP ou outro complemento é outro endereço", async () => {
    const base = { rua: "Rua das Flores", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
    const marca = randomUUID().slice(0, 6);
    const a = await membro({ ...cadastroUnico(), cep: "36016-000", endereco: { ...base, numero: "12-B", complemento: `Bloco Á, apto. 3 ${marca}` } });
    // A rua, o bairro e a cidade não contam (vêm do CEP); o número e o complemento escritos de outro jeito são o mesmo.
    const b = await novaConta();
    const conf = await bloqueada(b, {
      ...cadastroUnico(),
      nascimento: a.cad.nascimento,
      cep: "36016000",
      endereco: { ...base, rua: "R. das Flores", numero: "12 b", complemento: `bloco a apto 3 ${marca.toUpperCase()}` },
    });
    expect(conf.batidas).toEqual([{ conta_id: a.contaId, criterios: ["nascimento", "endereco"] }]);
    // Outro CEP com o mesmo número e complemento, ou outro complemento: não é o mesmo endereço (só o nascimento bate).
    const c = await novaConta();
    await entrar(c, { ...cadastroUnico(), nascimento: a.cad.nascimento, cep: "36016001", endereco: { ...base, numero: "12-B", complemento: `Bloco Á, apto. 3 ${marca}` } });
    const d = await novaConta();
    await entrar(d, { ...cadastroUnico(), nascimento: a.cad.nascimento, cep: "36016-000", endereco: { ...base, numero: "12-B", complemento: `Bloco Á, apto. 4 ${marca}` } });
    expect([await ehMembro(c.contaId), await ehMembro(d.contaId)]).toEqual([true, true]);
  });

  it("telefone: só os dígitos, sem o 55 nem o 0; o DDD e os últimos 8 (o celular com ou sem o 9 da frente é o mesmo)", async () => {
    const tel = async (t: string) => (await sql<{ t: string | null }>`SELECT clube_telefone_para_comparar(${t}) AS t`.execute(db)).rows[0]!.t;
    expect(await tel("32988887777")).toBe("3288887777");
    expect(await tel("+55 (32) 98888-7777")).toBe("3288887777");
    expect(await tel("0 32 9 8888 7777")).toBe("3288887777");
    expect(await tel("3288887777")).toBe("3288887777");
    expect(await tel("(32) 3215-0000")).toBe("3232150000");
    expect(await tel("21988887777")).toBe("2188887777");
    expect(await tel("123")).toBe("123");
    const texto = async (t: string) => (await sql<{ t: string }>`SELECT clube_texto_para_comparar(${t}) AS t`.execute(db)).rows[0]!.t;
    expect(await texto("  Apto. 3 - Bloco ÁÉÍÓÚ çã  ")).toBe("apto3blocoaeiouca");
    // Duas contas: o celular com o 9 (11 dígitos) e sem o 9 (10 dígitos) são o mesmo telefone.
    const base = String(10_000_000 + Math.floor(Math.random() * 89_999_999));
    const a = await membro(cadastroUnico(), `329${base}`);
    const b = await novaConta(`32${base}`);
    expect((await bloqueada(b, { ...cadastroUnico(), nascimento: a.cad.nascimento })).batidas).toEqual([{ conta_id: a.contaId, criterios: ["nascimento", "telefone"] }]);
  });
});

describe("a resposta não diz o motivo (H44)", () => {
  it("a mesma mensagem e o mesmo tempo para o CPF, para dois dados iguais e para a entrada já esperando; com uma esperando, nada é conferido de novo", async () => {
    const medir = async (c: Conta, cad: Cadastro) => {
      const inicio = performance.now();
      const e = await erroDe(entrar(c, cad));
      return { ms: performance.now() - inicio, resposta: [e.codigo, e.message, e.dados ?? null] };
    };
    const tempos: Record<string, number[]> = { cpf: [], par: [], esperando: [] };
    for (let i = 0; i < 2; i++) {
      const a = await membro();
      const porCpf = await novaConta();
      const porPar = await novaConta(a.telefone);
      const r1 = await medir(porCpf, { ...cadastroUnico(), cpf: a.cad.cpf });
      const r2 = await medir(porPar, { ...cadastroUnico(), nascimento: a.cad.nascimento });
      // De novo, com dados que não batem com ninguém: a entrada já espera, a resposta é a mesma e nada novo é gravado.
      const r3 = await medir(porCpf, cadastroUnico());
      for (const r of [r1, r2, r3]) expect(r.resposta).toEqual(["conflito", ENTRADA_PARA_CONFERIR, null]);
      tempos.cpf!.push(r1.ms);
      tempos.par!.push(r2.ms);
      tempos.esperando!.push(r3.ms);
      expect(await conferenciasDe(porCpf.contaId)).toHaveLength(1);
      expect(await ehMembro(porCpf.contaId)).toBe(false);
    }
    // Nenhuma resposta antes do piso; o mais rápido de cada motivo fica perto dos outros (a diferença é só o barulho da máquina).
    const todos = Object.values(tempos).flat();
    // O piso decidido (H66): 1 segundo, escrito aqui à parte (mudar o piso exige mudar o teste).
    expect(PISO_DA_ENTRADA_PARA_CONFERIR_MS).toBe(1000);
    for (const t of todos) expect(t).toBeGreaterThanOrEqual(995);
    const melhores = Object.values(tempos).map((l) => Math.min(...l));
    expect(Math.max(...melhores) - Math.min(...melhores)).toBeLessThan(250);
  });

  // O tempo do teste cabe a espera da janela (até 20 s, a margem abaixo) mais a rajada (uns 7 s, o piso de 1 s em cada
  // tentativa), até 3 vezes se a janela virar no meio: com os 20 s de sempre, a espera sozinha estourava o tempo (CI do PR 414,
  // 25/12/2026, perto da virada dos 10 minutos).
  it("as tentativas continuam limitadas (5 em 10 minutos por conta), contadas antes de conferir", { timeout: 90_000 }, async () => {
    const a = await membro();
    // A janela de 10 minutos é fixa e as 6 tentativas levam uns 7 s (o piso de 1 s em cada): fora da virada da janela (no CI
    // de 23/12/2026 a rajada atravessou as 20:40:00 e a 6ª não foi barrada). Conta nova a cada volta.
    await naMesmaJanela(
      db,
      ["10min"],
      async () => {
        const b = await novaConta();
        for (let i = 0; i < 5; i++) expect((await erroDe(entrar(b, { ...cadastroUnico(), cpf: a.cad.cpf }))).message).toBe(ENTRADA_PARA_CONFERIR);
        expect((await erroDe(entrar(b, cadastroUnico()))).codigo).toBe("bloqueado");
        expect(await conferenciasDe(b.contaId)).toHaveLength(1);
      },
      20,
    );
  });
});

describe("a conferência na gestão (H44)", () => {
  it("a lista mostra o critério e a conta, com o mínimo de dado pessoal (nome e e-mail mascarado)", async () => {
    const a = await membro();
    const b = await novaConta(a.telefone);
    const cad = { ...cadastroUnico(), nascimento: a.cad.nascimento };
    const conf = await bloqueada(b, cad);
    const lista = await entradasDoClube(app, gerente);
    const e = lista.find((x) => x.id === conf.id)!;
    expect(e).toMatchObject({
      situacao: "para_conferir",
      quem: { contaId: b.contaId, nome: expect.stringContaining(`Cliente Entradas ${s}`), emailMascarado: `${b.email.slice(0, 2)}***@exemplo.com` },
      batidas: [{ contaId: a.contaId, criterios: ["nascimento", "telefone"], aindaNoClube: true, emailMascarado: `${a.email.slice(0, 2)}***@exemplo.com` }],
      decisao: null,
      cpfAindaEmOutraConta: false,
    });
    // As que esperam vêm primeiro.
    expect(lista.findIndex((x) => x.situacao !== "para_conferir")).not.toBe(0);
    // Nenhum dado pessoal: nem CPF, nem nascimento, nem CEP, nem endereço, nem telefone, nem o e-mail inteiro.
    const json = JSON.stringify(lista);
    for (const dado of [cad.cpf, a.cad.cpf, cad.nascimento, "36010010", "36010-010", cad.endereco.complemento!, a.telefone, b.telefone, a.email, b.email]) expect(json).not.toContain(dado);
  });

  it("liberar: a pessoa entra no Clube com o cadastro que mandou; decisão com autor, horário e motivo; auditoria; nada se apaga", async () => {
    const a = await membro();
    const b = await novaConta();
    const cad = { ...cadastroUnico(), nascimento: a.cad.nascimento, endereco: a.cad.endereco };
    const conf = await bloqueada(b, cad);
    const antes = (await sql<{ id: number }>`SELECT coalesce(max(id), 0)::int AS id FROM auditoria`.execute(db)).rows[0]!.id;
    const r = await liberarEntradaDoClube(app, socio, { id: conf.id, motivo: "  Mãe e filha na mesma casa, conferido na loja  " });
    expect(r).toMatchObject({ id: conf.id, situacao: "liberada", decisao: { por: expect.any(String), motivo: "Mãe e filha na mesma casa, conferido na loja" } });
    expect(await ehMembro(b.contaId)).toBe(true);
    const membroB = await clubeDaConta(loja, b);
    expect(membroB.membro).toMatchObject({ nascimento: cad.nascimento, cep: "36010010", endereco: cad.endereco });
    expect(membroB.membro!.cpf).toBe(`***.${cad.cpf.slice(3, 6)}.${cad.cpf.slice(6, 9)}-**`);
    expect(membroB.conferencia).toBe(false);
    // O cadastro guardado para a conferência saiu; a decisão fica (com quem, quando e o motivo), só de inserção.
    expect(await dadosGuardados(conf.id)).toBe(0);
    const d = (await sql<{ decisao: string; por: number; motivo: string; em: Date }>`SELECT decisao, por, motivo, em FROM clube_entrada_decisao WHERE conferencia_id = ${conf.id}`.execute(db)).rows[0]!;
    expect(d).toMatchObject({ decisao: "liberada", por: socio.usuarioId, motivo: "Mãe e filha na mesma casa, conferido na loja" });
    expect(Date.now() - new Date(d.em).getTime()).toBeLessThan(60_000);
    for (const q of [
      sql`UPDATE clube_entrada_decisao SET motivo = 'outro' WHERE conferencia_id = ${conf.id}`,
      sql`DELETE FROM clube_entrada_decisao WHERE conferencia_id = ${conf.id}`,
      sql`DELETE FROM clube_entrada_conferencia_conta WHERE conferencia_id = ${conf.id}`,
      sql`UPDATE clube_entrada_conferencia SET conta_id = conta_id WHERE id = ${conf.id}`,
    ])
      expect((await erroDoBanco(q.execute(db))).message).toMatch(/não pode ser alterad|recusad|só inserção|histórico/i);
    const aud = (await sql<{ acao: string; resultado: string; usuario_id: number; alvo_tipo: string; alvo_id: string; detalhes: Record<string, unknown> }>`
      SELECT acao, resultado, usuario_id, alvo_tipo, alvo_id, detalhes FROM auditoria WHERE id > ${antes} AND alvo_tipo = 'clube_entrada' AND alvo_id = ${String(conf.id)}`.execute(db)).rows;
    expect(aud).toEqual([{ acao: "clube.conferir_entradas", resultado: "permitido", usuario_id: socio.usuarioId, alvo_tipo: "clube_entrada", alvo_id: String(conf.id), detalhes: { operacao: "liberar", contaId: b.contaId, motivo: "Mãe e filha na mesma casa, conferido na loja" } }]);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${b.contaId} ORDER BY id DESC LIMIT 2`.execute(db)).rows.map((x) => x.tipo).sort()).toEqual(["clube_entrou", "clube_liberado"]);
    // Uma vez só: decidir de novo é recusado (liberar ou recusar).
    expect((await erroDe(liberarEntradaDoClube(app, socio, { id: conf.id }))).message).toBe(ENTRADA_JA_CONFERIDA);
    expect((await erroDe(recusarEntradaDoClube(app, gerente, { id: conf.id }))).message).toBe(ENTRADA_JA_CONFERIDA);
    expect((await erroDe(liberarEntradaDoClube(app, socio, { id: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
  });

  it("com o Clube desligado, liberar é recusado com a mensagem clara (recusar continua); ligado de novo, libera", async () => {
    const a = await membro();
    const b = await novaConta(a.telefone);
    const conf = await bloqueada(b, { ...cadastroUnico(), nascimento: a.cad.nascimento });
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
    try {
      expect((await erroDe(liberarEntradaDoClube(app, socio, { id: conf.id }))).message).toBe(CLUBE_DESLIGADO_NA_LIBERACAO);
      expect(await ehMembro(b.contaId)).toBe(false);
      expect((await conferenciasDe(b.contaId))[0]!.esperando).toBe(true);
      expect(await dadosGuardados(conf.id)).toBe(1);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
    await liberarEntradaDoClube(app, socio, { id: conf.id });
    expect(await ehMembro(b.contaId)).toBe(true);
  });

  it("recusar: a conta continua sem o Clube; o cadastro guardado sai; motivo opcional; a pessoa pode pedir de novo", async () => {
    const a = await membro();
    const b = await novaConta(a.telefone);
    const cad = { ...cadastroUnico(), endereco: a.cad.endereco };
    const conf = await bloqueada(b, cad);
    const r = await recusarEntradaDoClube(app, gerente, { id: conf.id });
    expect(r).toMatchObject({ situacao: "recusada", decisao: { motivo: null } });
    expect(await ehMembro(b.contaId)).toBe(false);
    expect(await dadosGuardados(conf.id)).toBe(0);
    expect((await clubeDaConta(loja, b)).conferencia).toBe(false);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${b.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("clube_entrada_recusada");
    // Pede de novo: confere de novo (e cai de novo na conferência, com uma entrada nova).
    const outra = await bloqueada(b, cad);
    expect(outra.id).not.toBe(conf.id);
    expect((await conferenciasDe(b.contaId)).map((x) => x.esperando)).toEqual([false, true]);
    // Motivo: curto demais e com quebra de linha são recusados; nada gravado.
    expect((await erroDe(recusarEntradaDoClube(app, gerente, { id: outra.id, motivo: "x" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(recusarEntradaDoClube(app, gerente, { id: outra.id, motivo: "linha\nnova" }))).codigo).toBe("dados_invalidos");
    // O motivo é curto (120 letras, também no banco).
    expect((await erroDe(recusarEntradaDoClube(app, gerente, { id: outra.id, motivo: "x".repeat(MOTIVO_MAXIMO + 1) }))).codigo).toBe("dados_invalidos");
    expect(MOTIVO_MAXIMO).toBe(120);
    expect((await erroDoBanco(sql`SELECT clube_entrada_recusar(${outra.id}, ${gerente.usuarioId}, ${"x".repeat(121)})`.execute(app))).message).toMatch(/Motivo da conferência inválido/);
    expect((await conferenciasDe(b.contaId))[1]!.esperando).toBe(true);
  });

  it("CPF ainda em outra conta do Clube: liberar é recusado (um CPF por conta) até a outra conta sair", async () => {
    const a = await membro();
    const b = await novaConta();
    const conf = await bloqueada(b, { ...cadastroUnico(), cpf: a.cad.cpf });
    expect((await entradasDoClube(app, socio)).find((x) => x.id === conf.id)!.cpfAindaEmOutraConta).toBe(true);
    expect((await erroDe(liberarEntradaDoClube(app, socio, { id: conf.id }))).message).toBe(CPF_AINDA_EM_OUTRA_CONTA);
    expect(await ehMembro(b.contaId)).toBe(false);
    expect((await conferenciasDe(b.contaId))[0]!.esperando).toBe(true);
    await sairDoClube(loja, a.segredo, { confirmar: true });
    expect((await entradasDoClube(app, socio)).find((x) => x.id === conf.id)!).toMatchObject({ cpfAindaEmOutraConta: false, batidas: [{ aindaNoClube: false }] });
    await liberarEntradaDoClube(app, programador, { id: conf.id });
    expect(await ehMembro(b.contaId)).toBe(true);
  });

  it("só sócios, gerente e programador veem e decidem; os outros são recusados, com a recusa na auditoria", async () => {
    const a = await membro();
    const b = await novaConta();
    const conf = await bloqueada(b, { ...cadastroUnico(), cpf: a.cad.cpf });
    for (const quem of [socio, dono, gerente, programador]) expect((await entradasDoClube(app, quem)).some((x) => x.id === conf.id)).toBe(true);
    for (const quem of [administrador, caixa]) {
      const antes = (await sql<{ id: number }>`SELECT coalesce(max(id), 0)::int AS id FROM auditoria`.execute(db)).rows[0]!.id;
      expect((await erroDe(entradasDoClube(app, quem))).codigo).toBe("sem_permissao");
      expect((await erroDe(liberarEntradaDoClube(app, quem, { id: conf.id }))).codigo).toBe("sem_permissao");
      expect((await erroDe(recusarEntradaDoClube(app, quem, { id: conf.id }))).codigo).toBe("sem_permissao");
      const recusas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE id > ${antes} AND acao = 'clube.conferir_entradas' AND resultado = 'recusado' AND usuario_id = ${quem.usuarioId}`.execute(db)).rows[0]!.n;
      expect(recusas).toBe(3);
    }
    expect((await conferenciasDe(b.contaId))[0]!.esperando).toBe(true);
    // Sem sessão: recusado também.
    expect((await erroDe(entradasDoClube(app, null))).codigo).toBe("nao_autenticado");
  });

  it("dois gerentes decidindo a mesma entrada ao mesmo tempo (duas conexões): uma decisão só", async () => {
    const a = await membro();
    const b = await novaConta(a.telefone);
    const conf = await bloqueada(b, { ...cadastroUnico(), nascimento: a.cad.nascimento });
    const r = await Promise.allSettled([liberarEntradaDoClube(app, socio, { id: conf.id }), recusarEntradaDoClube(outroApp, gerente, { id: conf.id })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as ErroDeRegra).message).toBe(ENTRADA_JA_CONFERIDA);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_entrada_decisao WHERE conferencia_id = ${conf.id}`.execute(db)).rows[0]!.n).toBe(1);
  });
});

describe("concorrência (H44)", () => {
  it("duas entradas ao mesmo tempo com dados que colidem (duas conexões): só uma passa direto, a outra cai na conferência", async () => {
    // Voltas pares: o mesmo nascimento e o mesmo telefone; voltas ímpares: o mesmo CPF (revisão do PR 396, item 9: o resultado
    // conferido no banco, uma conta só com o CPF no Clube).
    for (let volta = 0; volta < 4; volta++) {
      const porCpf = volta % 2 === 1;
      const telefone = telefoneDeTeste();
      const x = await novaConta(porCpf ? telefoneDeTeste() : telefone);
      const y = await novaConta(porCpf ? telefoneDeTeste() : telefone, outraLoja);
      const nascimento = nascimentoUnico();
      const cpf = cpfFicticio();
      const cadastroDe = () => (porCpf ? { ...cadastroUnico(), cpf } : { ...cadastroUnico(), nascimento });
      // Uma terceira conexão segura a trava do critério em comum: as duas entradas chegam lá e esperam juntas (a corrida de
      // verdade, e não uma depois da outra).
      const [classe, chave] = porCpf ? [9701, resumoDoCpfDoClube(cpf)] : [9702, nascimento];
      let corrida: Promise<PromiseSettledResult<unknown>[]> | null = null;
      await db.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(${classe}::int, hashtext(${chave}))`.execute(trx);
        corrida = Promise.allSettled([entrar(x, cadastroDe(), loja), entrar(y, cadastroDe(), outraLoja)]);
        const esperando = async () =>
          (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND classid = ${classe} AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`.execute(db)).rows[0]!.n;
        for (let i = 0; i < 200 && (await esperando()) < 2; i++) await new Promise((r) => setTimeout(r, 25));
        expect(await esperando()).toBe(2);
      });
      // A trava saiu com o fim da transação: as duas seguem, uma de cada vez.
      const r = await corrida!;
      expect(r.filter((v) => v.status === "fulfilled")).toHaveLength(1);
      expect(((r.find((v) => v.status === "rejected") as PromiseRejectedResult).reason as ErroDeRegra).message).toBe(ENTRADA_PARA_CONFERIR);
      const membros = [await ehMembro(x.contaId), await ehMembro(y.contaId)];
      expect(membros.filter(Boolean)).toHaveLength(1);
      const [quemEntrou, quemEspera] = membros[0] ? [x, y] : [y, x];
      expect(await conferenciasDe(quemEspera.contaId)).toMatchObject([
        { esperando: true, batidas: [{ conta_id: quemEntrou.contaId, criterios: porCpf ? ["cpf"] : ["nascimento", "telefone"] }] },
      ]);
      if (porCpf) {
        const comOCpf = (await sql<{ conta_id: number }>`SELECT conta_id FROM clube_membro_dados WHERE cpf_resumo = ${resumoDoCpfDoClube(cpf)}`.execute(db)).rows;
        expect(comOCpf).toEqual([{ conta_id: quemEntrou.contaId }]);
      }
    }
  });
});

describe("o prazo, a conta apagada e os papéis (H44)", () => {
  it("depois de 30 dias sem conferência, a entrada vence (o worker): o cadastro guardado sai e a pessoa pode pedir de novo", async () => {
    const a = await membro();
    const b = await novaConta();
    const conf = await bloqueada(b, { ...cadastroUnico(), cpf: a.cad.cpf });
    // 29 dias: ainda espera.
    const envelhecer = (dias: number) =>
      db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE clube_entrada_conferencia SET pedida_em = clock_timestamp() - make_interval(days => ${dias}) WHERE id = ${conf.id}`.execute(trx);
      });
    await envelhecer(29);
    await vencerEntradasDoClube(worker);
    expect((await conferenciasDe(b.contaId))[0]!.esperando).toBe(true);
    await envelhecer(31);
    expect(await vencerEntradasDoClube(worker)).toBeGreaterThanOrEqual(1);
    expect(await dadosGuardados(conf.id)).toBe(0);
    expect((await sql<{ decisao: string; por: number | null }>`SELECT decisao, por FROM clube_entrada_decisao WHERE conferencia_id = ${conf.id}`.execute(db)).rows[0]).toEqual({ decisao: "vencida", por: null });
    expect((await entradasDoClube(app, gerente)).find((x) => x.id === conf.id)!.situacao).toBe("vencida");
    expect((await clubeDaConta(loja, b)).conferencia).toBe(false);
    // Vencida, não se decide mais.
    expect((await erroDe(liberarEntradaDoClube(app, socio, { id: conf.id }))).message).toBe(ENTRADA_JA_CONFERIDA);
  });

  it("no worker, o prazo roda mesmo quando vencer os pontos e dar os presentes falham (cada tarefa sozinha)", async () => {
    const a = await membro();
    const b = await novaConta();
    const conf = await bloqueada(b, { ...cadastroUnico(), cpf: a.cad.cpf });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_entrada_conferencia SET pedida_em = clock_timestamp() - interval '31 days' WHERE id = ${conf.id}`.execute(trx);
    });
    const tarefas = tarefasDoClubeNoWorker(worker);
    // A quinta (parte 5a da 0072, H96): apagar as escolhas "para quem" dos pedidos encerrados há 30 dias.
    expect(tarefas.map((x) => x.nome)).toEqual([
      "vencer os pontos do Clube",
      "dar os presentes do Clube",
      "vencer as entradas no Clube sem conferência",
      "apagar os carrinhos do Clube com mais de 6 meses",
      'apagar as escolhas "para quem" dos pedidos encerrados',
      // A sexta (parte 5b): os códigos do Clube para a comanda vencidos e não usados.
      "apagar os códigos do Clube vencidos",
    ]);
    const [pontos, presentes, entradas] = tarefas as [TarefaDoWorker, TarefaDoWorker, TarefaDoWorker, TarefaDoWorker, TarefaDoWorker, TarefaDoWorker];
    const registros: [string, string][] = [];
    const feitas = await rodarCadaTarefa(
      [{ ...pontos, fazer: () => Promise.reject(new Error("pontos fora do ar")) }, { ...presentes, fazer: () => Promise.reject(new Error("presentes fora do ar")) }, entradas],
      (nivel, mensagem) => void registros.push([nivel, mensagem]),
    );
    expect(feitas).toEqual([
      { nome: "vencer os pontos do Clube", ok: false },
      { nome: "dar os presentes do Clube", ok: false },
      { nome: "vencer as entradas no Clube sem conferência", ok: true },
    ]);
    expect(registros.filter((x) => x[0] === "erro").map((x) => x[1])).toEqual(["falha ao vencer os pontos do Clube", "falha ao dar os presentes do Clube"]);
    expect(await dadosGuardados(conf.id)).toBe(0);
    expect((await sql<{ decisao: string }>`SELECT decisao FROM clube_entrada_decisao WHERE conferencia_id = ${conf.id}`.execute(db)).rows[0]!.decisao).toBe("vencida");
    // E com a última falhando, as primeiras rodam (e o erro não sobe).
    const ordem: string[] = [];
    const r = await rodarCadaTarefa(
      [
        { nome: "a", fazer: async () => (ordem.push("a"), null) },
        { nome: "b", fazer: () => Promise.reject(new Error("b")) },
        { nome: "c", fazer: async () => (ordem.push("c"), null) },
      ],
      () => undefined,
    );
    expect([ordem, r.map((x) => x.ok)]).toEqual([["a", "c"], [true, false, true]]);
  });

  it("apagar a conta com a entrada esperando: o cadastro guardado sai, e a lista mostra a conta apagada", async () => {
    const a = await membro();
    const b = await novaConta();
    const conf = await bloqueada(b, { ...cadastroUnico(), cpf: a.cad.cpf });
    await apagarContaDoCliente(loja, b.segredo, { confirmar: true });
    expect(await dadosGuardados(conf.id)).toBe(0);
    const e = (await entradasDoClube(app, gerente)).find((x) => x.id === conf.id)!;
    expect(e).toMatchObject({ situacao: "conta_apagada", quem: { nome: null, emailMascarado: null }, decisao: { por: null } });
    // E a conta que bateu, apagada depois: a lista continua, sem o nome.
    await apagarContaDoCliente(loja, a.segredo, { confirmar: true });
    expect((await entradasDoClube(app, gerente)).find((x) => x.id === conf.id)!.batidas[0]).toMatchObject({ nome: null, emailMascarado: null, aindaNoClube: false });
  });

  it("a H44 vale pelo banco: a loja não insere direto o membro nem o cadastro do Clube; a função recusa a entrada sem o aceite", async () => {
    const a = await membro();
    const b = await novaConta();
    const cad = { ...cadastroUnico(), cpf: a.cad.cpf };
    // Direto pelo papel da loja, pulando a conferência (o mesmo CPF da conta a): recusado pelo banco.
    expect((await erroDoBanco(sql`INSERT INTO clube_membro (conta_id) VALUES (${b.contaId})`.execute(loja))).message).toMatch(negado);
    expect(
      (
        await erroDoBanco(
          sql`INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco)
            VALUES (${b.contaId}, ${resumoDoCpfDoClube(cad.cpf)}, 'v1.QQ==.QQ==.QQ==', ${cad.nascimento}::date, '36010010', ${JSON.stringify(cad.endereco)}::jsonb)`.execute(loja),
        )
      ).message,
    ).toMatch(negado);
    expect(await ehMembro(b.contaId)).toBe(false);
    // Pela função, sem o aceite do Clube (ou com alergias sem o aceite delas): recusada, nada gravado.
    const semAceite = (aceiteClube: string | null, alergias: string[] | null) =>
      sql`SELECT clube_entrada_conferir(${b.contaId}, ${resumoDoCpfDoClube(cpfFicticio())}, 'v1.QQ==.QQ==.QQ==', ${nascimentoUnico()}::date, '36010010',
        ${JSON.stringify(enderecoUnico())}::jsonb, false, ${alergias}::text[], ${alergias ? false : null}::boolean, ${aceiteClube}::text, null, null)`;
    // Sem o segredo da sessão da conta nesta transação (Segurança S8e, B1 da revisão do PR 797): recusada antes de tudo.
    expect((await erroDoBanco(semAceite(VERSAO_DO_ACEITE_DO_CLUBE, null).execute(loja))).message).toMatch(/só grava em nome do próprio cliente/);
    expect((await erroDoBanco(comASessaoDe(b, semAceite(null, null)))).message).toMatch(/sem o aceite/);
    expect((await erroDoBanco(comASessaoDe(b, semAceite(VERSAO_DO_ACEITE_DO_CLUBE, ["ovos"])))).message).toMatch(/sem o aceite/);
    expect(await ehMembro(b.contaId)).toBe(false);
    // Revisão 2 do PR 396, item 2: o aceite na versão que vale agora (as versões do banco são as mesmas do código).
    const versoes = (await sql<{ c: string; a: string; o: string }>`SELECT clube_versao_do_aceite('clube') AS c, clube_versao_do_aceite('alergias') AS a, clube_versao_do_aceite('ofertas') AS o`.execute(db)).rows[0]!;
    expect(versoes).toEqual({ c: VERSAO_DO_ACEITE_DO_CLUBE, a: VERSAO_DO_ACEITE_DAS_ALERGIAS, o: VERSAO_DO_ACEITE_DAS_OFERTAS });
    const comAceites = (clube: string, alergias: string | null, ofertas: string | null) =>
      sql`SELECT clube_entrada_conferir(${b.contaId}, ${resumoDoCpfDoClube(cpfFicticio())}, 'v1.QQ==.QQ==.QQ==', ${nascimentoUnico()}::date, '36010010',
        ${JSON.stringify(enderecoUnico())}::jsonb, ${ofertas !== null}, ${alergias ? ["ovos"] : null}::text[], ${alergias ? false : null}::boolean,
        ${clube}::text, ${ofertas}::text, ${alergias}::text)`;
    expect((await erroDoBanco(comASessaoDe(b, comAceites("1999-01-01", null, null)))).message).toMatch(/aceite de outra versão/);
    expect((await erroDoBanco(comASessaoDe(b, comAceites(VERSAO_DO_ACEITE_DO_CLUBE, "1999-01-01", null)))).message).toMatch(/aceite de outra versão/);
    expect((await erroDoBanco(comASessaoDe(b, comAceites(VERSAO_DO_ACEITE_DO_CLUBE, null, "1999-01-01")))).message).toMatch(/aceite de outra versão/);
    expect(await ehMembro(b.contaId)).toBe(false);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_aceite WHERE conta_id = ${b.contaId} AND tipo <> 'conta'`.execute(db)).rows[0]!.n).toBe(0);
    // Com as versões de agora, entra (as três).
    expect((await comASessaoDe(b, comAceites(VERSAO_DO_ACEITE_DO_CLUBE, VERSAO_DO_ACEITE_DAS_ALERGIAS, VERSAO_DO_ACEITE_DAS_OFERTAS))).rows[0]).toEqual({ clube_entrada_conferir: "livre" });
    expect(await ehMembro(b.contaId)).toBe(true);
    // Revisão 2 do PR 396, item 1: com o Clube desligado, nem chamando a função direto (como a loja).
    const c = await novaConta();
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
    try {
      const direto = sql`SELECT clube_entrada_conferir(${c.contaId}, ${resumoDoCpfDoClube(cpfFicticio())}, 'v1.QQ==.QQ==.QQ==', ${nascimentoUnico()}::date, '36010010',
        ${JSON.stringify(enderecoUnico())}::jsonb, false, null, null, ${VERSAO_DO_ACEITE_DO_CLUBE}::text, null, null)`;
      expect((await erroDoBanco(comASessaoDe(c, direto))).message).toMatch(/Clube está desligado/);
      expect(await ehMembro(c.contaId)).toBe(false);
      expect(await conferenciasDe(c.contaId)).toEqual([]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
    // A loja continua corrigindo o cadastro de quem é membro (endereço e ofertas), só pela função da sessão (Portão 3, M1):
    // a do membro responde (falso: nada mudou); direto na tabela, recusado.
    const ofertas = (await sql<{ o: boolean }>`SELECT ofertas AS o FROM clube_membro_dados WHERE conta_id = ${a.contaId}`.execute(db)).rows[0]!.o;
    expect((await sql<{ m: boolean | null }>`SELECT loja_clube_mudar_ofertas(${a.segredo}, ${ofertas}) AS m`.execute(loja)).rows[0]!.m).toBe(false);
    await expect(sql`UPDATE clube_membro_dados SET ofertas = ofertas WHERE conta_id = ${a.contaId}`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
  });

  it("os papéis: a loja só entra pela função; a gestão só lê a lista e decide pelas funções; o worker só vence; o cadastro guardado, ninguém lê", async () => {
    const a = await membro();
    const b = await novaConta();
    const conf = await bloqueada(b, { ...cadastroUnico(), cpf: a.cad.cpf });
    // A loja: só sabe, pela função estreita, se a conta tem uma entrada esperando; não lê a tabela das entradas, nem as outras
    // contas, os critérios ou o cadastro guardado (revisão do PR 396, item 7).
    expect((await sql<{ x: boolean }>`SELECT clube_conta_em_conferencia(${b.contaId}) AS x`.execute(loja)).rows[0]!.x).toBe(true);
    expect((await sql<{ x: boolean }>`SELECT clube_conta_em_conferencia(${a.contaId}) AS x`.execute(loja)).rows[0]!.x).toBe(false);
    for (const q of [
      sql`SELECT id, conta_id FROM clube_entrada_conferencia LIMIT 1`,
      sql`SELECT pedida_em FROM clube_entrada_conferencia LIMIT 1`,
      sql`SELECT * FROM clube_entrada_conferencia_conta LIMIT 1`,
      sql`SELECT * FROM clube_entrada_conferencia_dados LIMIT 1`,
      sql`SELECT decisao FROM clube_entrada_decisao LIMIT 1`,
      sql`INSERT INTO clube_entrada_conferencia (conta_id) VALUES (${b.contaId})`,
      sql`SELECT clube_entrada_liberar(${conf.id}, 1, null)`,
      sql`SELECT clube_entradas_vencer(30)`,
    ])
      expect((await erroDoBanco(q.execute(loja))).message).toMatch(negado);
    // A gestão: lê a lista, sem o cadastro guardado; não grava direto nem entra pela loja.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_entrada_conferencia_conta WHERE conferencia_id = ${conf.id}`.execute(app)).rows[0]!.n).toBe(1);
    for (const q of [
      sql`SELECT * FROM clube_entrada_conferencia_dados LIMIT 1`,
      sql`INSERT INTO clube_entrada_decisao (conferencia_id, decisao, por) VALUES (${conf.id}, 'liberada', ${socio.usuarioId})`,
      sql`INSERT INTO clube_entrada_conferencia (conta_id) VALUES (${b.contaId})`,
      sql`SELECT clube_entrada_conferir(${b.contaId}, ${"0".repeat(64)}, 'v1.a.b.c', '1990-01-01', '36010010', '{}'::jsonb, false, null, null, '2026-12-24', null, null)`,
      sql`INSERT INTO clube_membro (conta_id) VALUES (${b.contaId})`,
      sql`SELECT clube_presente_aniversario(${b.contaId})`,
      sql`SELECT clube_entradas_vencer(30)`,
    ])
      expect((await erroDoBanco(q.execute(app))).message).toMatch(negado);
    // O worker: nada das tabelas, nem liberar ou recusar; vencer, sim.
    for (const q of [
      sql`SELECT count(*) FROM clube_entrada_conferencia`,
      sql`SELECT count(*) FROM clube_entrada_conferencia_conta`,
      sql`SELECT count(*) FROM clube_entrada_conferencia_dados`,
      sql`SELECT count(*) FROM clube_entrada_decisao`,
      sql`SELECT clube_entrada_liberar(${conf.id}, 1, null)`,
      sql`SELECT clube_entrada_recusar(${conf.id}, 1, null)`,
    ])
      expect((await erroDoBanco(q.execute(worker))).message).toMatch(negado);
    expect(await vencerEntradasDoClube(worker)).toBeGreaterThanOrEqual(0);
    // O banco confere quem decide: uma pessoa ativa da equipe.
    expect((await erroDoBanco(sql`SELECT clube_entrada_liberar(${conf.id}, ${2_000_000_000}, null)`.execute(app))).message).toMatch(/pessoa ativa/);
    expect((await conferenciasDe(b.contaId))[0]!.esperando).toBe(true);
  });
});
