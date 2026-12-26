/**
 * Nas filas do worker, um item com erro não segura os seguintes, e o pedido de encerrar para entre um item e outro: avisos
 * da loja online e da equipe, e conta do funcionário acima do limite (a vigia do caixa está em caixa-autorizacao.teste.ts;
 * o Clube, em clube-campanhas.teste.ts). O erro é de um gatilho só do teste que recusa a PRIMEIRA gravação (a contagem é
 * uma sequência, que não volta atrás): não importa em que ordem os itens são tratados. Banco só de cada teste, com as
 * linhas gravadas direto.
 */
import { createECDH } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { avisarContasDosFuncionarios, chavesDoWebPush, type ChavesDoWebPush } from "../src/index";
import { prepararAvisos } from "../src/loja-avisos";
import { rodarAvisosDaEquipe } from "../src/equipe-avisos-envio";
import { rodarAvisosDaLoja } from "../src/loja-avisos-envio";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";
import { aparelhoFalso } from "./servidor-de-push-falso";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

function chavesNovas(): ChavesDoWebPush {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const r = chavesDoWebPush({ ERP_WEB_PUSH_CHAVE_PRIVADA: e.getPrivateKey().toString("base64url").padStart(43, "A"), ERP_WEB_PUSH_CONTATO: "mailto:avisos@exemplo.com" });
  return r.chaves ?? chavesNovas();
}

/** A primeira gravação que casa com `quando` dá erro; as outras passam. */
async function falharNaPrimeira(banco: Banco, tabela: string, quando: string) {
  await sql.raw(`
    CREATE SEQUENCE teste_falha_${tabela};
    CREATE FUNCTION teste_falha_${tabela}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF nextval('teste_falha_${tabela}') = 1 THEN RAISE EXCEPTION 'erro do teste'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER zz_teste_falha BEFORE ${quando} EXECUTE FUNCTION teste_falha_${tabela}();`).execute(banco);
}

/** `quantos` pedidos online pagos, sem nada na cozinha (já "pronto" para entrega), cada um com um aparelho a avisar. */
async function pedidosPagosComAparelho(banco: Banco, quantos: number) {
  const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(banco)).rows[0]!.id;
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    for (let id = 900001; id <= 900000 + quantos; id++) {
      const { inscricao: a } = aparelhoFalso();
      await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, ${unidade}, 'retirada', 'delivery', 1)`.execute(trx);
      await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
        OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${`chave-${id}`}, 'entrega', 1, 1000, 0, 0, 1000)`.execute(trx);
      await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, motivo, encerrado_em, id_pagamento, pago_em, valor_pago_centavos, txid, copia_e_cola, expira_em)
        VALUES (${id}, 'pix', 'simulado', 1000, 'pago', 'pago', now(), ${`E${id}`}, now(), 1000, ${`TX${id}`}, 'copia-e-cola', now())`.execute(trx);
      await sql`INSERT INTO loja_aviso_inscricao (id, loja_pedido_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
        OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(${`x${id}`}::bytea), 'aguardando')`.execute(trx);
    }
  });
}
const situacoes = async (banco: Banco) => (await sql<{ s: string }>`SELECT situacao AS s FROM loja_aviso_envio ORDER BY id`.execute(banco)).rows.map((x) => x.s);

it("avisos da loja: a inscrição que dá erro ao preparar não segura as seguintes, e sai na volta seguinte (um aviso cada)", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "itemprepara", async (banco) => {
    await pedidosPagosComAparelho(banco, 3);
    await falharNaPrimeira(banco, "loja_aviso_envio", "INSERT ON loja_aviso_envio FOR EACH ROW");
    const enviados: string[] = [];
    const enviar = async (url: string) => (enviados.push(url), { status: 201 });
    const r = await rodarAvisosDaLoja(banco, chavesNovas(), { enviar });
    expect(r).toMatchObject({ criados: 2, enviados: 2, comErro: 1, erro: expect.stringMatching(/^inscrição 90000\d: erro do teste$/) });
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ criados: 1, enviados: 1, comErro: 0, erro: null });
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ criados: 0, enviados: 0, comErro: 0 });
    expect(new Set(enviados).size).toBe(3);
    expect(enviados).toHaveLength(3);
  }));

it("avisos da loja: o aviso que dá erro ao enviar não segura os outros da volta, e não sai de novo antes da hora", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "itemenvia", async (banco) => {
    await pedidosPagosComAparelho(banco, 3);
    expect(await prepararAvisos(banco)).toMatchObject({ criados: 3, comErro: 0 });
    await falharNaPrimeira(banco, "loja_aviso_envio", "UPDATE ON loja_aviso_envio FOR EACH ROW WHEN (NEW.situacao = 'enviado')");
    const enviados: string[] = [];
    const enviar = async (url: string) => (enviados.push(url), { status: 201 });
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ enviados: 2, comErro: 1, erro: expect.stringMatching(/^aviso \d+: erro do teste$/) });
    expect((await situacoes(banco)).sort()).toEqual(["enviado", "enviado", "pendente"]);
    // O que falhou espera a vez dele (o prazo de quem pegou): a volta seguinte não manda nada de novo.
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ enviados: 0, comErro: 0 });
    expect(enviados).toHaveLength(3);
  }));

/** Um envio falso que, no primeiro aviso, recebe o pedido de encerrar o worker. */
function encerrandoNoPrimeiro() {
  const enviados: string[] = [];
  return { enviados, parar: () => enviados.length >= 1, enviar: async (url: string) => (enviados.push(url), { status: 201 }) };
}

it("encerrar: o aviso da loja em andamento termina, os outros ficam pendentes e saem uma vez na próxima vida do worker", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "encerraloja", async (banco) => {
    await pedidosPagosComAparelho(banco, 3);
    const e = encerrandoNoPrimeiro();
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), e)).toMatchObject({ criados: 3, enviados: 1 });
    expect((await situacoes(banco)).sort()).toEqual(["enviado", "pendente", "pendente"]);
    await sql`UPDATE loja_aviso_envio SET proxima_em = now() WHERE situacao = 'pendente'`.execute(banco);
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar: e.enviar })).toMatchObject({ criados: 0, enviados: 2 });
    expect(new Set(e.enviados).size).toBe(3);
    expect(e.enviados).toHaveLength(3);
  }));

it("encerrar: o aviso da equipe em andamento termina, os outros ficam pendentes e saem uma vez na próxima vida do worker", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "encerraequipe", async (banco) => {
    await banco.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO sessao (id, usuario_id, cargo_ativo, expira_em) VALUES ('sessao-do-teste', 1, 'motoboy', now() + interval '1 hour')`.execute(trx);
      for (let i = 1; i <= 3; i++) {
        const { inscricao: a } = aparelhoFalso();
        await sql`INSERT INTO equipe_aviso_inscricao (usuario_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo, criada_em)
          VALUES (1, 'sessao-do-teste', ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(${`x${i}`}::bytea), now() - interval '1 minute')`.execute(trx);
      }
      await sql`INSERT INTO aviso (unidade_id, para_cargos, para_usuario_id, tipo, texto, expira_em) VALUES (1, '{motoboy}', 1, 'entrega.saida_nova', 'Saída nova.', now() + interval '1 hour')`.execute(trx);
    });
    const e = encerrandoNoPrimeiro();
    expect(await rodarAvisosDaEquipe(banco, chavesNovas(), e)).toMatchObject({ criados: 3, enviados: 1 });
    await sql`UPDATE equipe_aviso_envio SET proxima_em = now() WHERE situacao = 'pendente'`.execute(banco);
    expect(await rodarAvisosDaEquipe(banco, chavesNovas(), { enviar: e.enviar })).toMatchObject({ criados: 0, enviados: 2 });
    expect(new Set(e.enviados).size).toBe(3);
    expect(e.enviados).toHaveLength(3);
  }));

it("conta do funcionário acima do limite: o que dá erro não segura os outros, o erro sobe no fim, e cada um é avisado uma vez", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "itemconta", async (banco) => {
    const pessoas = (await sql<{ id: number; unidade_id: number }>`SELECT u.id, (SELECT min(id) FROM unidade) AS unidade_id FROM usuario u ORDER BY u.id DESC LIMIT 3`.execute(banco)).rows;
    await banco.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      for (const [i, p] of pessoas.entries()) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${900001 + i}, ${p.unidade_id}, 'retirada', 'loja', 1)`.execute(trx);
        await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, funcionario_id, por, chave) VALUES (${900001 + i}, 900001, 'conta_funcionario', 90000000, ${p.id}, 1, ${`chave-${i}-teste`})`.execute(trx);
      }
    });
    await falharNaPrimeira(banco, "funcionario_conta_aviso", "INSERT ON funcionario_conta_aviso FOR EACH ROW");
    const avisados = async () => (await sql<{ f: number }>`SELECT (dados->>'funcionarioId')::int AS f FROM aviso WHERE tipo = 'funcionario.conta_acima' ORDER BY f`.execute(banco)).rows.map((x) => x.f);
    await expect(avisarContasDosFuncionarios(banco)).rejects.toThrow(/^1 item com erro \(os outros seguiram\)\. O primeiro, funcionário \d+: erro do teste$/);
    expect(await avisados()).toHaveLength(2);
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 1 });
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 0 });
    expect(await avisados()).toEqual(pessoas.map((p) => p.id).sort((a, b) => a - b));
  }));
