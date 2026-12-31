/**
 * Segurança S8b do papel da loja pública (`erp_loja`), 30/12/2026 (migração 0222; decisão 0059, adendo S8b; achado da sondagem
 * da revisão do PR 773). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra crítica de PERMISSÃO.
 * Uma regra só para quatro tabelas: a loja só encerra vínculo do PRÓPRIO cliente (o da sessão da conta que ela tem nesta
 * transação, conferida pelo resumo):
 *   - o ataque (antes aceito): o fim da conta, do vínculo de funcionário, do Clube e do convênio de OUTRO cliente, só pelo número,
 *     sem sessão, com a sessão de outra conta, com um segredo inventado ou com a sessão encerrada em outra transação: recusado;
 *     vários de uma vez também;
 *   - os caminhos de verdade continuam: o próprio cliente desliga o funcionário e o convênio, sai do Clube e apaga a conta
 *     (LGPD), com os vínculos e o Clube saindo junto.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  contaDaSessao,
  cpfFicticio,
  desligarContaDoConvenio,
  desligarContaDoFuncionario,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  ligarContaAoConvenio,
  pedirCodigoDeEntrada,
  sairDaContaDoCliente,
  sairDoClube,
  salvarRegrasDoClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let socio: Ator;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS_DO_CLUBE = { ligado: true, descontoPb: 0, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 0, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua dos Vínculos", numero: "222", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const SO_DO_PROPRIO = /só encerra vínculo do próprio cliente \(o da conta da sessão, nesta transação\)/;

async function recusado(p: Promise<unknown>) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(SO_DO_PROPRIO);
  expect(e!.code).toBe("42501");
}

/** Uma conta fictícia com os quatro vínculos: membro do Clube, funcionário (dado de teste), um pedido de convênio. */
async function contaComVinculos() {
  const email = `vinculo.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Vínculo ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(loja, r.segredo))!.contaId;
  await entrarNoClube(
    loja,
    r.segredo,
    { cpf: cpfFicticio(), nascimento: "1990-05-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
    { ip: `198.51.100.${++n % 250}` },
  );
  // O vínculo de funcionário nasce pelo código da gestão; aqui, o dado de teste direto (como cliente-conta-papeis).
  await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${contaId}, ${socio.usuarioId})`.execute(db);
  // O pedido de convênio pelo caminho de verdade (um código que não acha ninguém também grava o pedido).
  await ligarContaAoConvenio(loja, r.segredo, { codigo: "ZZZ-999" });
  const ids = (
    await sql<{ membro: number; vinculo: number; convenio: number }>`SELECT
      (SELECT max(id) FROM clube_membro WHERE conta_id = ${contaId}) AS membro,
      (SELECT max(id) FROM cliente_funcionario WHERE conta_id = ${contaId}) AS vinculo,
      (SELECT max(id) FROM cliente_convenio_pedido WHERE conta_id = ${contaId}) AS convenio`.execute(db)
  ).rows[0]!;
  expect(ids.membro && ids.vinculo && ids.convenio).toBeTruthy();
  return { segredo: r.segredo, contaId, ...ids };
}
type Conta = Awaited<ReturnType<typeof contaComVinculos>>;

/** Os quatro fins de uma conta, direto (o que a loja invadida tentaria). */
const fins = (c: Conta) => [
  sql`INSERT INTO cliente_conta_fim (conta_id) VALUES (${c.contaId})`,
  sql`INSERT INTO cliente_funcionario_fim (vinculo_id, motivo) VALUES (${c.vinculo}, 'cliente')`,
  sql`INSERT INTO clube_membro_fim (membro_id, motivo) VALUES (${c.membro}, 'cliente')`,
  sql`INSERT INTO cliente_convenio_fim (pedido_id, motivo) VALUES (${c.convenio}, 'cliente')`,
];
const comSessao = (segredo: string | null, q: ReturnType<typeof sql>) =>
  loja.transaction().execute(async (trx) => {
    if (segredo !== null) await sql`SELECT set_config('erp.loja_sessao', ${segredo}, true)`.execute(trx);
    await q.execute(trx);
  });
/** Quantos fins a conta tem (nenhum, enquanto o ataque é recusado). */
const finsDa = async (c: Conta) =>
  (
    await sql<{ conta: number; funcionario: number; clube: number; convenio: number }>`SELECT
      (SELECT count(*)::int FROM cliente_conta_fim WHERE conta_id = ${c.contaId}) AS conta,
      (SELECT count(*)::int FROM cliente_funcionario_fim WHERE vinculo_id = ${c.vinculo}) AS funcionario,
      (SELECT count(*)::int FROM clube_membro_fim WHERE membro_id = ${c.membro}) AS clube,
      (SELECT count(*)::int FROM cliente_convenio_fim WHERE pedido_id = ${c.convenio}) AS convenio`.execute(db)
  ).rows[0]!;
const NENHUM = { conta: 0, funcionario: 0, clube: 0, convenio: 0 };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
}, 120_000);
afterAll(async () => {
  await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
  await loja.destroy();
  await db.destroy();
});

describe("o fim do vínculo de outro cliente (o ataque da sondagem)", () => {
  it("sem sessão, com a sessão de OUTRA conta ou com um segredo inventado: os quatro fins são recusados", async () => {
    const vitima = await contaComVinculos();
    const atacante = await contaComVinculos();
    for (const q of fins(vitima)) {
      await recusado(comSessao(null, q));
      await recusado(comSessao(atacante.segredo, q));
      await recusado(comSessao(randomUUID().replace(/-/g, "").padEnd(43, "x").slice(0, 43), q));
      await recusado(comSessao("", q));
    }
    expect(await finsDa(vitima)).toEqual(NENHUM);
    // A vítima continua com a conta e os vínculos: ela mesma desliga tudo depois (os caminhos de verdade, abaixo).
    expect(await contaDaSessao(loja, vitima.segredo)).toMatchObject({ contaId: vitima.contaId });
  });

  it("vários de uma vez (as contas de dois clientes num INSERT só): recusado, nenhuma termina", async () => {
    const a = await contaComVinculos();
    const b = await contaComVinculos();
    // Com a sessão de "a": a conta dela passaria, a de "b" segura a linha inteira.
    await recusado(comSessao(a.segredo, sql`INSERT INTO cliente_conta_fim (conta_id) VALUES (${a.contaId}), (${b.contaId})`));
    expect(await finsDa(a)).toEqual(NENHUM);
    expect(await finsDa(b)).toEqual(NENHUM);
  });

  it("a sessão da vítima encerrada em OUTRA transação não vale (só a encerrada nesta, a da exclusão)", async () => {
    const c = await contaComVinculos();
    await sairDaContaDoCliente(loja, c.segredo);
    for (const q of fins(c)) await recusado(comSessao(c.segredo, q));
    expect(await finsDa(c)).toEqual(NENHUM);
  });

  it("a sessão encerrada antes, \"renovada\" nesta transação (UPDATE ... SET encerrada_em = encerrada_em): não vale (revisão do PR 778, L1)", async () => {
    const c = await contaComVinculos();
    await sairDaContaDoCliente(loja, c.segredo);
    // Desde a 0226 (Segurança S8d), a própria "renovação" pela loja já é recusada (a sessão terminou em outra transação); a
    // regra da 0222 (`encerrada_em = now()`, não o `xmin`) fica como a segunda barreira.
    for (const q of fins(c)) {
      let e: { code?: string; message: string } | null = null;
      try {
        await loja.transaction().execute(async (trx) => {
          await sql`SELECT set_config('erp.loja_sessao', ${c.segredo}, true)`.execute(trx);
          await sql`UPDATE cliente_sessao SET encerrada_em = encerrada_em WHERE resumo = sha256(convert_to(${c.segredo}, 'UTF8'))`.execute(trx);
          await q.execute(trx);
        });
      } catch (x) {
        e = x as { code?: string; message: string };
      }
      expect(e, "o banco aceitou e era para recusar").not.toBeNull();
      expect(e!.message).toMatch(/só encerra a sessão da conta do próprio cliente|só encerra vínculo do próprio cliente/);
      expect(e!.code).toBe("42501");
    }
    expect(await finsDa(c)).toEqual(NENHUM);
  });
});

describe("os caminhos de verdade do próprio cliente continuam", () => {
  it("desligar o funcionário e o convênio e sair do Clube: cada fim gravado, com a sessão da própria conta", async () => {
    const c = await contaComVinculos();
    await desligarContaDoFuncionario(loja, c.segredo);
    await desligarContaDoConvenio(loja, c.segredo);
    await sairDoClube(loja, c.segredo, { confirmar: true });
    expect(await finsDa(c)).toEqual({ conta: 0, funcionario: 1, clube: 1, convenio: 1 });
  });

  it("a exclusão da conta pelo próprio cliente (LGPD) continua: a conta termina e o Clube sai junto", async () => {
    const c = await contaComVinculos();
    await apagarContaDoCliente(loja, c.segredo, { confirmar: true });
    expect(await finsDa(c)).toMatchObject({ conta: 1, clube: 1 });
    // Os vínculos de funcionário e de convênio saem apagados pela função do banco (loja_conta_apagar_vinculos).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_funcionario WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect(await contaDaSessao(loja, c.segredo)).toBeNull();
  });
});
