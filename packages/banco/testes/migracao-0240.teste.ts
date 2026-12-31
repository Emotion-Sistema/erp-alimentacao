/**
 * Migração 0240 (a conferência da exclusão a pedido, só de leitura; LGPD, RC-21 §5a; revisão do PR 803), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim. Os dados vêm ANTES da ida (contas vivas, apagadas e pela metade); a ida
 * cria `loja_conta_esta_apagada`, que só diz "sim" com o fim gravado e nenhum dado pessoal (nem da conta, nem do Clube, nem
 * alergia, nem participação sem o fim); só lê (nada muda), SECURITY DEFINER com o caminho de busca fixo, nada para PUBLIC e a
 * loja executa; a volta tira só ela (os dados ficam); ida de novo. Só dados fictícios.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { bancoDaMigracao } from "./apoio";

const { q, ida, volta, semGatilhos } = bancoDaMigracao("0240");

const CPF = "v1.AAAA.BBBB.CCCC";
let conta: Record<string, number>;
/** Uma conta nova (só a identidade). */
const novaConta = async () => (await q<{ id: number }>("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id"))[0]!.id;
const dados = (id: number, n: number) =>
  semGatilhos("INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES ($1, 'Cliente M240', $2, '32999990000')", [id, `m240.${n}@exemplo.com`]);
const fim = (id: number) => semGatilhos("INSERT INTO cliente_conta_fim (conta_id) VALUES ($1)", [id]);
// Sem os gatilhos (só no banco de teste): a conta já apagada não entra no Clube, e o caso pela metade precisa existir.
const membro = async (id: number, comFim: boolean) => {
  await semGatilhos("INSERT INTO clube_membro (conta_id) VALUES ($1)", [id]);
  const m = (await q<{ id: number }>("SELECT id FROM clube_membro WHERE conta_id = $1", [id]))[0]!.id;
  if (comFim) await semGatilhos("INSERT INTO clube_membro_fim (membro_id, motivo) VALUES ($1, 'conta_apagada')", [m]);
};
/** Um retrato dos dados (a função não pode mudar nada, e a volta também não). */
const retrato = async () =>
  (
    await q<{ t: string; n: number }>(
      `SELECT 'cliente_dados' AS t, count(*)::int AS n FROM cliente_dados UNION ALL SELECT 'cliente_conta_fim', count(*)::int FROM cliente_conta_fim
       UNION ALL SELECT 'clube_membro_dados', count(*)::int FROM clube_membro_dados UNION ALL SELECT 'clube_membro_alergia', count(*)::int FROM clube_membro_alergia
       UNION ALL SELECT 'clube_membro_fim', count(*)::int FROM clube_membro_fim ORDER BY 1`,
    )
  ).map((x) => `${x.t}=${x.n}`);
const existe = async () => (await q("SELECT 1 FROM pg_proc WHERE proname = 'loja_conta_esta_apagada'")).length === 1;
const apagada = async (id: number) => (await q<{ a: boolean }>("SELECT loja_conta_esta_apagada($1) AS a", [id]))[0]!.a;

beforeAll(async () => {
  // Os dados de antes da ida: cada caso da exclusão.
  conta = {};
  conta.viva = await novaConta();
  await dados(conta.viva, 1);
  conta.apagada = await novaConta();
  await fim(conta.apagada);
  await membro(conta.apagada, true);
  conta.fimComDados = await novaConta();
  await dados(conta.fimComDados, 2);
  await fim(conta.fimComDados);
  conta.fimComClube = await novaConta();
  await fim(conta.fimComClube);
  await semGatilhos(`INSERT INTO clube_membro_dados (conta_id, cpf_resumo, cpf_cifrado, nascimento, cep, endereco) VALUES ($1, repeat('a', 64), '${CPF}', '1990-01-01', '36000000', '{}')`, [conta.fimComClube]);
  conta.fimComAlergia = await novaConta();
  await fim(conta.fimComAlergia);
  await semGatilhos("INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES ($1, ARRAY['leite'])", [conta.fimComAlergia]);
  conta.fimComMembroAtivo = await novaConta();
  await fim(conta.fimComMembroAtivo);
  await membro(conta.fimComMembroAtivo, false);
  conta.semNada = await novaConta();
});

describe("migração 0240: loja_conta_esta_apagada, só de leitura", () => {
  it("ida: sim só com o fim e sem nenhum dado pessoal; não muda nada; a loja executa, PUBLIC não; volta e ida de novo", async () => {
    expect(await existe()).toBe(false);
    const antes = await retrato();
    await ida();
    expect(await existe()).toBe(true);
    const respostas = Object.fromEntries(await Promise.all(Object.entries(conta).map(async ([k, id]) => [k, await apagada(id)])));
    expect(respostas).toEqual({ viva: false, apagada: true, fimComDados: false, fimComClube: false, fimComAlergia: false, fimComMembroAtivo: false, semNada: false });
    expect(await apagada(2_000_000_000)).toBe(false);
    expect(await retrato()).toEqual(antes);
    const f = (
      await q<{ definer: boolean; config: string[]; volatil: string; publico: boolean; loja: boolean }>(
        `SELECT prosecdef AS definer, proconfig AS config, provolatile AS volatil, has_function_privilege('public', oid, 'EXECUTE') AS publico,
           has_function_privilege('erp_loja', oid, 'EXECUTE') AS loja FROM pg_proc WHERE proname = 'loja_conta_esta_apagada'`,
      )
    )[0]!;
    expect(f).toEqual({ definer: true, config: ["search_path=pg_catalog, public, pg_temp"], volatil: "s", publico: false, loja: true });
    // Volta: só a função sai; os dados ficam.
    await volta();
    expect(await existe()).toBe(false);
    expect(await retrato()).toEqual(antes);
    await ida();
    expect(await apagada(conta.apagada!)).toBe(true);
    expect(await apagada(conta.viva!)).toBe(false);
  });
});
