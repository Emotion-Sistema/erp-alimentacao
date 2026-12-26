/**
 * O worker de verdade recebendo o pedido de encerrar no meio do trabalho: cada fila que manda para fora termina o item em
 * andamento e não começa outro (a ligação `parar` de cada uma no index.ts). Banco só de cada teste, com as linhas gravadas
 * direto.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { chavesNovas, pedidosPagosComAparelho, saidaNovaComAparelhos } from "../../../packages/dominio/testes/avisos-apoio";
import { aparelhoFalso } from "../../../packages/dominio/testes/servidor-de-push-falso";
import { esperarAte, ligarWorker } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

/** Uma campanha enviada a `quantos` aparelhos. Quem recebe e quando pode são de outro teste: aqui, sempre pode. */
async function campanhaComAparelhos(banco: Banco, quantos: number) {
  await sql.raw(`DO $$ DECLARE f record; BEGIN
      FOR f IN SELECT oid, proname FROM pg_proc WHERE proname IN ('clube_ofertas_inscricao_ativa', 'clube_recebe_ofertas', 'clube_chave_ligada', 'clube_campanha_do_dia', 'unidade_aberta_em') LOOP
        EXECUTE format('CREATE OR REPLACE FUNCTION %I(%s) RETURNS boolean LANGUAGE sql STABLE AS %L', f.proname, pg_get_function_arguments(f.oid),
          CASE f.proname WHEN 'clube_chave_ligada' THEN 'SELECT $1 = ''campanhas''' ELSE 'SELECT true' END);
      END LOOP; END $$;
    CREATE OR REPLACE FUNCTION clube_versao_vigente() RETURNS integer LANGUAGE sql VOLATILE AS 'SELECT max(id) FROM clube_regras_versao';`).execute(banco);
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios) VALUES (true, 500, true, 0, '[1,2,3,4,5,6,7]')`.execute(trx);
    await sql`INSERT INTO clube_campanha (id, unidade_id, titulo, texto, publico, enviar_em, situacao, enviada_em, destinatarios, criada_por)
      OVERRIDING SYSTEM VALUE VALUES (900001, 1, 'Campanha', 'Texto da campanha.', 'todos', now(), 'enviada', now(), 1, 1)`.execute(trx);
    for (let id = 900001; id <= 900000 + quantos; id++) {
      const { inscricao: a } = aparelhoFalso();
      await sql`INSERT INTO clube_ofertas_inscricao (id, conta_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo)
        OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 1, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256(${`x${id}`}::bytea))`.execute(trx);
      await sql`INSERT INTO clube_aviso_envio (tipo, campanha_id, inscricao_id, conta_id, descadastro) VALUES ('campanha', 900001, ${id}, 1, md5(${`a${id}`}) || md5(${`b${id}`}))`.execute(trx);
    }
  });
}

it("avisos no celular: loja, equipe e ofertas do Clube param entre um envio e outro; o que não saiu não gasta tentativa nem espera", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "encerraaviso", async (isolado, url) => {
    await pedidosPagosComAparelho(isolado, 3);
    await saidaNovaComAparelhos(isolado, 3);
    await campanhaComAparelhos(isolado, 3);
    // No processo do worker, o servidor de push é de mentira: anota no registro e demora 4 s para aceitar.
    const falso = `globalThis.fetch = async () => { console.log(JSON.stringify({ nivel: "teste", mensagem: "enviando" })); await new Promise((ok) => setTimeout(ok, 4000)); return { status: 201, body: null }; };`;
    const worker = await ligarWorker(url, { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(falso)}`, ERP_WEB_PUSH_CHAVE_PRIVADA: chavesNovas().privada, ERP_WEB_PUSH_CHAVE_PUBLICA: "" });
    try {
      await esperarAte("as três filas começarem um envio", () => worker.linhas.filter((l) => l.mensagem === "enviando").length === 3);
    } finally {
      expect(await worker.encerrar()).toBe(0);
    }
    for (const tabela of ["loja_aviso_envio", "equipe_aviso_envio", "clube_aviso_envio"]) {
      const r = await sql`SELECT situacao, tentativas, proxima_em <= clock_timestamp() AS na_vez FROM ${sql.table(tabela)} ORDER BY id`.execute(isolado);
      expect({ tabela, linhas: r.rows }).toEqual({ tabela, linhas: [{ situacao: "enviado", tentativas: 1, na_vez: false }, ...Array(2).fill({ situacao: "pendente", tentativas: 0, na_vez: true })] });
    }
  }));

/** Liga o worker com o provedor simulado parado (uma trava nas tabelas dele), pede para encerrar e só então o solta. */
async function encerrarComOProvedorParado(isolado: Banco, url: string, tabelas: string, paradas: number) {
  let worker: Awaited<ReturnType<typeof ligarWorker>> | undefined;
  try {
    await isolado.transaction().execute(async (trava) => {
      await sql.raw(`LOCK TABLE ${tabelas} IN ACCESS EXCLUSIVE MODE`).execute(trava);
      worker = await ligarWorker(url, { ERP_PIX_PROVEDOR: "simulador", ERP_FISCAL_PROVEDOR: "simulador", ERP_CARTAO_PROVEDOR: "simulador" });
      const n = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(isolado)).rows[0]!.n;
      await esperarAte("as consultas ao provedor pararem", async () => (await n()) >= paradas, 50_000);
      void worker.encerrar();
      await esperarAte("o worker receber o pedido de encerrar", () => worker!.linhas.some((l) => l.mensagem.startsWith("encerrando")));
    });
  } finally {
    expect(await worker?.encerrar()).toBe(0);
  }
}

it("Pix, pagamento online e devoluções param entre um item e outro", { timeout: 150_000 }, () =>
  comBancoSoDoTeste(db, "encerradinheiro", async (isolado, url) => {
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      for (const id of [900001, 900002, 900003, 900004]) {
        await sql`INSERT INTO pix_cobranca (unidade_id, pedido_id, sessao_id, valor_centavos, provedor, txid, copia_e_cola, gerada_em, expira_em, gerada_por, chave)
          VALUES (1, ${id}, 1, 1000, 'simulador', ${`CX${id}`}, 'copia-e-cola', now() - interval '2 hours', now() - interval '1 hour', 1, ${`chave-${id}`})`.execute(trx);
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 'retirada', 'delivery', 1)`.execute(trx);
        await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${`chave-${id}`}, 'retirada', 1000, 0, 0, 1000)`.execute(trx);
        await sql`INSERT INTO loja_pagamento (id, loja_pedido_id, forma, provedor, valor_centavos, estado, txid, copia_e_cola, criado_em, expira_em)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, 'pix', 'simulador', 1000, 'aguardando', ${`TX${id}`}, 'copia-e-cola', now() - interval '2 hours', now() - interval '1 hour')`.execute(trx);
        await sql`INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos) VALUES (${id}, 'simulador', 'pix', ${`PAG${id}`}, 1000)`.execute(trx);
      }
    });
    // Os três começam juntos aos 30 s; o worker tem 2 conexões, então dois param no provedor e o outro espera a vez.
    await encerrarComOProvedorParado(isolado, url, "pix_simulador_cobranca, pix_simulador_pagamento, simulador_devolucao", 2);
    const r = await sql`SELECT
        (SELECT count(*)::int FROM pix_cobranca WHERE estado = 'aguardando' AND conferida_em IS NULL) AS pix,
        (SELECT count(*)::int FROM loja_pagamento WHERE estado = 'aguardando') AS online,
        (SELECT count(*)::int FROM loja_estorno WHERE estado = 'pendente' AND tentativas = 0) AS devolucoes`.execute(isolado);
    // Cada fila fez no máximo o item em andamento: dos 4, sobram 3 ou 4.
    for (const [fila, sobrou] of Object.entries(r.rows[0] as Record<string, number>)) expect({ fila, sobrou: sobrou >= 3 }).toEqual({ fila, sobrou: true });
  }));

it("notas fiscais param entre uma nota e outra: a que falta continua pendente, sem ter sido mandada", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "encerrafiscal", async (isolado, url) => {
    const venda = { itens: [{ produtoId: 900001, produto: "Produto", quantidade: 1, unitarioCentavos: 1000, totalCentavos: 1000, descontoCentavos: 0 }], itensCentavos: 1000, descontoCentavos: 0, descontoForaDosItensCentavos: 0, descontoTipo: null, servicoCentavos: 0, entregaCentavos: 0, totalCentavos: 1000, pagamentos: [{ forma: "pix", valorCentavos: 1000 }] };
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO produto_fiscal (produto_id, ncm, cfop, cst, origem, por) VALUES (900001, '21069090', '5102', '102', '0', 1)`.execute(trx);
      for (const id of [900001, 900002, 900003]) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 'retirada', 'loja', 1)`.execute(trx);
        await sql`INSERT INTO pedido_conta_evento (id, pedido_id, tipo, total_centavos, por) OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, 'quitada', 1000, 1)`.execute(trx);
        await sql`INSERT INTO fiscal_documento (id, unidade_id, pedido_id, sequencia, quitada_id, referencia, numeracao, total_centavos, venda)
          OVERRIDING SYSTEM VALUE VALUES (${id}, 1, ${id}, 1, ${id}, ${`REF${id}`}, 'provedor', 1000, ${JSON.stringify(venda)}::jsonb)`.execute(trx);
        await sql`INSERT INTO fiscal_documento_evento (id, documento_id, situacao, origem) OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, 'pendente', 'sistema')`.execute(trx);
        await sql`INSERT INTO fiscal_documento_situacao (documento_id, situacao, evento_id, desde) VALUES (${id}, 'pendente', ${id}, now())`.execute(trx);
      }
    });
    await encerrarComOProvedorParado(isolado, url, "fiscal_simulador_chamada", 1);
    const r = await sql<{ s: string }>`SELECT situacao AS s FROM fiscal_documento_situacao ORDER BY documento_id`.execute(isolado);
    // A primeira estava em andamento e foi até o fim; as outras nem foram pegas.
    expect(r.rows.map((x) => x.s)).toEqual(["autorizada", "pendente", "pendente"]);
  }));

it("a conferência pedida pela loja para entre um pagamento e outro", { timeout: 120_000 }, () =>
  comBancoSoDoTeste(db, "encerrapedida", async (isolado, url) => {
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      for (const id of [900001, 900002, 900003]) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 'retirada', 'delivery', 1)`.execute(trx);
        await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${`chave-${id}`}, 'retirada', 1000, 0, 0, 1000)`.execute(trx);
        await sql`INSERT INTO loja_pagamento (id, loja_pedido_id, forma, provedor, valor_centavos, estado, txid, copia_e_cola, expira_em, conferir_pedido_em)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, 'pix', 'simulador', 1000, 'aguardando', ${`TX${id}`}, 'copia-e-cola', now() + interval '1 hour', now())`.execute(trx);
      }
    });
    await encerrarComOProvedorParado(isolado, url, "pix_simulador_cobranca, pix_simulador_pagamento", 1);
    expect((await sql`SELECT 1 FROM loja_pagamento WHERE conferida_em IS NULL`.execute(isolado)).rows).toHaveLength(2);
  }));
