/**
 * A lista curta dos pedidos abertos (pedido_aberto, migração 0149; faxina, item 45; RC-01), contra PostgreSQL real, num banco só
 * de cada teste: ela é sempre igual ao que o histórico diz (pedido sem pedido_fim), com o pedido aberto, desistido, pago e
 * entregue, com a conta reaberta por estorno, com a transação desfeita no todo ou em parte e com muita gente ao mesmo tempo;
 * ninguém tira dela um pedido que não terminou; e as telas que perguntam sem parar leem só os abertos. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  criarTerminal,
  desistirDoPedido,
  enviarRodada,
  estornarPagamento,
  lancarItem,
  listarPedidosAbertos,
  marcarRodadaEntregue,
  mesasOcupadas,
  painelDeContas,
  receberPagamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const chave = () => `lista-${randomUUID()}`;
const naLista = async (b: Banco, pedidoId: number) => (await sql`SELECT 1 FROM pedido_aberto WHERE pedido_id = ${pedidoId}`.execute(b)).rows.length > 0;
/** O que a lista tem a mais ou a menos do que o histórico, numa consulta só (uma foto só do banco). */
const divergencia = async (b: Banco) =>
  (
    await sql<{ pedido_id: number; erro: string }>`
      SELECT p.id AS pedido_id, 'falta na lista' AS erro FROM pedido p
        WHERE NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AND NOT EXISTS (SELECT 1 FROM pedido_aberto l WHERE l.pedido_id = p.id)
      UNION ALL
      SELECT l.pedido_id, 'terminou e está na lista' FROM pedido_aberto l WHERE EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = l.pedido_id)`.execute(b)
  ).rows;
const desfazer = async (p: Promise<unknown>) => {
  await expect(p).rejects.toThrow("desfazer o teste");
};

it("abrir, desistir, pagar, estornar (a conta reabre) e fechar: a lista acompanha o histórico", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "listavida", async (b) => {
    const [gerente, atendente, caixa] = [await atorDoCargo(b, "gerente_geral"), await atorDoCargo(b, "atendente"), await atorDoCargo(b, "caixa")];
    await atorDoCargo(b, "supervisor");
    const categoriaId = (await salvarCategoria(b, gerente, { nome: "Lista" })).id;
    const tipoProducaoId = (await salvarTipoDeProducao(b, gerente, { nome: "Chapa da lista", area: "cozinha" })).id;
    const produtoId = (await salvarProduto(b, gerente, { nome: "Lanche da lista", categoriaId, precoCentavos: 1000, tipoProducaoId, tempoPreparoMin: 5 })).id;
    const terminalId = (await criarTerminal(b, gerente, { nome: "Caixa da lista" })).id;
    await abrirCaixa(b, caixa, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(b, caixa)).checklist, chave: chave() });
    // A semente já traz pedidos abertos e terminados: a lista começa certa.
    expect(await divergencia(b)).toEqual([]);

    const desistido = (await abrirPedido(b, atendente, { tipo: "balcao" })).pedidoId;
    expect(await naLista(b, desistido)).toBe(true);
    await desistirDoPedido(b, atendente, { pedidoId: desistido });
    expect(await naLista(b, desistido)).toBe(false);
    await desistirDoPedido(b, atendente, { pedidoId: desistido }); // de novo: nada muda
    expect(await naLista(b, desistido)).toBe(false);

    const { pedidoId } = await abrirPedido(b, atendente, { tipo: "mesa", mesa: "m1" });
    const { rodadaId } = await lancarItem(b, atendente, { pedidoId, produtoId, quantidade: 1 });
    await enviarRodada(b, atendente, { pedidoId, rodadaId });
    const pagar = () => receberPagamento(b, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 1000, recebidoCentavos: 1000, chave: chave() });
    const servico = (await sql<{ s: number }>`SELECT servico_porcento AS s FROM pedido WHERE id = ${pedidoId}`.execute(b)).rows[0]!.s;
    expect(servico).toBe(0);
    const paga = await pagar();
    expect([paga.quitada, await naLista(b, pedidoId)]).toEqual([true, true]); // pago e não entregue: continua aberto
    await estornarPagamento(b, caixa, { pagamentoId: paga.pagamentos[0]!.id, motivo: "Pagou na mesa errada", autorizacao: { login: "supervisor", senha: SENHA_DE_TESTE } });
    expect(await naLista(b, pedidoId)).toBe(true);
    await marcarRodadaEntregue(b, atendente, { pedidoId, rodadaId });
    expect((await mesasOcupadas(b, atendente)).map((m) => m.pedidoId)).toContain(pedidoId);
    expect((await painelDeContas(b, caixa)).map((c) => c.pedidoId)).toContain(pedidoId);
    await pagar();
    expect((await sql`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(b)).rows).toEqual([{ situacao: "fechado" }]);
    expect(await naLista(b, pedidoId)).toBe(false);
    expect((await mesasOcupadas(b, atendente)).map((m) => m.pedidoId)).not.toContain(pedidoId);
    expect(await divergencia(b)).toEqual([]);

    // O pedido terminado não reabre: o fim não se apaga nem muda. A mesma mesa abre OUTRO pedido, que entra na lista.
    await expect(sql`DELETE FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(b)).rejects.toThrow(/RC-17/);
    await expect(sql`UPDATE pedido_fim SET situacao = 'cancelado' WHERE pedido_id = ${pedidoId}`.execute(b)).rejects.toThrow(/RC-17/);
    const outro = (await abrirPedido(b, atendente, { tipo: "mesa", mesa: "m1" })).pedidoId;
    expect([outro === pedidoId, await naLista(b, outro)]).toEqual([false, true]);
    expect(await divergencia(b)).toEqual([]);
  }),
);

it("transação desfeita, no todo ou em parte: a lista volta junto com o pedido", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "listadesfaz", async (b) => {
    const atendente = await atorDoCargo(b, "atendente");
    const abrir = async (trx: Banco) =>
      (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    const terminar = (trx: Banco, id: number) => sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${id}, 'cancelado', ${atendente.usuarioId})`.execute(trx);
    const quantos = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_aberto`.execute(b)).rows[0]!.n;

    const antes = await quantos();
    await desfazer(
      b.transaction().execute(async (trx) => {
        expect(await naLista(trx, await abrir(trx))).toBe(true);
        throw new Error("desfazer o teste");
      }),
    );
    expect(await quantos()).toBe(antes);

    const aberto = await b.transaction().execute(abrir);
    await desfazer(
      b.transaction().execute(async (trx) => {
        await terminar(trx, aberto);
        expect(await naLista(trx, aberto)).toBe(false);
        throw new Error("desfazer o teste");
      }),
    );
    expect(await naLista(b, aberto)).toBe(true); // o fim foi desfeito: o pedido continua aberto e na lista

    // Só um pedaço desfeito: o segundo pedido e o fim do primeiro somem; o primeiro pedido e a transação ficam.
    let [primeiro, segundo] = [0, 0];
    await b.transaction().execute(async (trx) => {
      primeiro = await abrir(trx);
      await sql`SAVEPOINT pedaco`.execute(trx);
      segundo = await abrir(trx);
      await terminar(trx, primeiro);
      expect([await naLista(trx, primeiro), await naLista(trx, segundo)]).toEqual([false, true]);
      await sql`ROLLBACK TO SAVEPOINT pedaco`.execute(trx);
    });
    expect([await naLista(b, primeiro), await naLista(b, segundo)]).toEqual([true, false]);

    // Nasce e termina na mesma transação.
    const relampago = await b.transaction().execute(async (trx) => {
      const id = await abrir(trx);
      await terminar(trx, id);
      return id;
    });
    expect(await naLista(b, relampago)).toBe(false);
    expect(await divergencia(b)).toEqual([]);
  }),
);

it("muita gente abrindo, desistindo duas vezes e desfazendo ao mesmo tempo: a lista nunca diverge, nem no meio", { timeout: 90_000 }, () =>
  comBancoSoDoTeste(db, "listacorrida", async (b, url) => {
    const atendente = await atorDoCargo(b, "atendente");
    const muitas = criarBanco(url, 16);
    try {
      let acabou = false;
      let conferencias = 0;
      const erros: unknown[] = [];
      const vigia = (async () => {
        while (!acabou) {
          erros.push(...(await divergencia(b)));
          conferencias++;
        }
      })();
      const ficam: number[] = [];
      const saem: number[] = [];
      const pessoa = async (quem: number) => {
        for (let i = 0; i < 25; i++) {
          const { pedidoId } = await abrirPedido(muitas, atendente, { tipo: "balcao", chave: `corrida-${quem}-${i}` });
          if (i % 5 === 0) {
            // A desistência desfeita no fim da transação: o pedido continua aberto.
            await desfazer(
              muitas.transaction().execute(async (trx) => {
                await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${atendente.usuarioId})`.execute(trx);
                throw new Error("desfazer o teste");
              }),
            );
            ficam.push(pedidoId);
          } else if (i % 5 === 1) ficam.push(pedidoId);
          else {
            // Dois aparelhos desistem do mesmo pedido juntos.
            await Promise.all([desistirDoPedido(muitas, atendente, { pedidoId }), desistirDoPedido(muitas, atendente, { pedidoId })]);
            saem.push(pedidoId);
          }
        }
      };
      try {
        await Promise.all(Array.from({ length: 8 }, (_, quem) => pessoa(quem)));
      } finally {
        acabou = true;
        await vigia;
      }
      expect(erros).toEqual([]);
      expect(conferencias).toBeGreaterThan(5);
      expect([ficam.length, saem.length]).toEqual([80, 120]);
      const lista = new Set((await sql<{ id: number }>`SELECT pedido_id AS id FROM pedido_aberto`.execute(b)).rows.map((x) => x.id));
      expect(ficam.filter((id) => !lista.has(id))).toEqual([]);
      expect(saem.filter((id) => lista.has(id))).toEqual([]);
      expect(await divergencia(b)).toEqual([]);
    } finally {
      await muitas.destroy();
    }
  }),
);

it("a mesma mesa aberta por dois ao mesmo tempo que alguém desiste dela: um pedido aberto por vez, e a lista certa", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "listamesa", async (b) => {
    const atendente = await atorDoCargo(b, "atendente");
    let atual = (await abrirPedido(b, atendente, { tipo: "mesa", mesa: "m2" })).pedidoId;
    for (let i = 0; i < 20; i++) {
      const [, x, y] = await Promise.all([
        desistirDoPedido(b, atendente, { pedidoId: atual }),
        abrirPedido(b, atendente, { tipo: "mesa", mesa: "m2" }),
        abrirPedido(b, atendente, { tipo: "mesa", mesa: "m2" }),
      ]);
      atual = Math.max(x.pedidoId, y.pedidoId);
      if (!(await naLista(b, atual))) atual = (await abrirPedido(b, atendente, { tipo: "mesa", mesa: "m2" })).pedidoId;
      expect(await divergencia(b), `volta ${i}`).toEqual([]);
      expect((await mesasOcupadas(b, atendente)).filter((m) => m.codigo === "m2").map((m) => m.pedidoId), `volta ${i}`).toEqual([atual]);
    }
  }),
);

it("ninguém mexe na lista direto: nem a gestão e o worker com as permissões da implantação, nem o dono tira um pedido aberto", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "listapapeis", async (b, url) => {
    const atendente = await atorDoCargo(b, "atendente");
    const aberto = (await abrirPedido(b, atendente, { tipo: "balcao" })).pedidoId;
    const terminado = (await abrirPedido(b, atendente, { tipo: "balcao" })).pedidoId;
    await desistirDoPedido(b, atendente, { pedidoId: terminado });
    await sql.raw(PERMISSOES_DAS_TABELAS).execute(b);
    // Mesmo que uma permissão sobre: o gatilho recusa.
    await sql`GRANT ALL ON pedido_aberto TO erp_app, erp_worker`.execute(b);
    for (const papel of ["erp_app", "erp_worker"]) {
      const u = new URL(url);
      u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
      const p = criarBanco(u.href, 2);
      try {
        expect(await naLista(p, aberto)).toBe(true);
        await expect(sql`INSERT INTO pedido_aberto (pedido_id) VALUES (${terminado})`.execute(p), papel).rejects.toThrow(/só muda quando o pedido nasce ou termina/);
        await expect(sql`DELETE FROM pedido_aberto WHERE pedido_id = ${aberto}`.execute(p), papel).rejects.toThrow(/só muda quando o pedido nasce ou termina/);
        await expect(sql`UPDATE pedido_aberto SET pedido_id = ${terminado} WHERE pedido_id = ${aberto}`.execute(p), papel).rejects.toThrow(/só muda quando o pedido nasce ou termina/);
        await expect(sql`TRUNCATE pedido_aberto`.execute(p), papel).rejects.toThrow(/RC-17/);
        // Pelo caminho de verdade, com o papel de verdade, o pedido entra e sai.
        if (papel === "erp_app") {
          const novo = (await abrirPedido(p, atendente, { tipo: "balcao" })).pedidoId;
          expect(await naLista(p, novo)).toBe(true);
          await desistirDoPedido(p, atendente, { pedidoId: novo });
          expect(await naLista(p, novo)).toBe(false);
        }
      } finally {
        await p.destroy();
      }
    }
    await expect(sql`DELETE FROM pedido_aberto WHERE pedido_id = ${aberto}`.execute(b)).rejects.toThrow(/ainda está aberto/);
    await expect(sql`UPDATE pedido_aberto SET pedido_id = pedido_id`.execute(b)).rejects.toThrow(/só muda quando/);
    await expect(sql`TRUNCATE pedido_aberto`.execute(b)).rejects.toThrow(/RC-17/);
    expect(await divergencia(b)).toEqual([]);

  }),
);

it("pedido terminado que sobrasse na lista não aparece em nenhuma tela: quem decide é o pedido_fim", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "listasobra", async (b) => {
    const [gerente, atendente, supervisor, caixa] = [await atorDoCargo(b, "gerente_geral"), await atorDoCargo(b, "atendente"), await atorDoCargo(b, "supervisor"), await atorDoCargo(b, "caixa")];
    const categoriaId = (await salvarCategoria(b, gerente, { nome: "Sobra" })).id;
    const tipoProducaoId = (await salvarTipoDeProducao(b, gerente, { nome: "Chapa da sobra", area: "cozinha" })).id;
    const produtoId = (await salvarProduto(b, gerente, { nome: "Lanche da sobra", categoriaId, precoCentavos: 1000, tipoProducaoId, tempoPreparoMin: 5 })).id;
    const enviado = async (mesa: string) => {
      const { pedidoId } = await abrirPedido(b, atendente, { tipo: "mesa", mesa });
      const { rodadaId } = await lancarItem(b, atendente, { pedidoId, produtoId, quantidade: 1 });
      await enviarRodada(b, atendente, { pedidoId, rodadaId });
      return pedidoId;
    };
    const [aberto, terminado] = [await enviado("m4"), await enviado("m5")];
    const telas = async () => ({
      doAtendente: (await listarPedidosAbertos(b, atendente)).map((x) => x.id),
      deTodos: (await listarPedidosAbertos(b, supervisor)).map((x) => x.id),
      mesas: (await mesasOcupadas(b, atendente)).map((x) => x.pedidoId),
      caixa: (await painelDeContas(b, caixa)).map((x) => x.pedidoId),
    });
    // Antes de terminar, os dois aparecem em todas: o que some depois some pelo fim, não por outro filtro.
    for (const [tela, ids] of Object.entries(await telas())) expect(ids, tela).toEqual(expect.arrayContaining([aberto, terminado]));
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${terminado}, 'fechado', ${caixa.usuarioId})`.execute(b);
    await sql`INSERT INTO pedido_aberto (pedido_id) VALUES (${terminado})`.execute(b); // a sobra, posta pelo dono do banco
    expect(await naLista(b, terminado)).toBe(true);
    for (const [tela, ids] of Object.entries(await telas())) {
      expect(ids, tela).toContain(aberto);
      expect(ids, tela).not.toContain(terminado);
    }
  }),
);

it("com muito histórico, as listas leem só os abertos", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "listaleitura", async (b, url) => {
    const [atendente, caixa] = [await atorDoCargo(b, "atendente"), await atorDoCargo(b, "caixa")];
    const HISTORIA = 20_000;
    await b.transaction().execute(async (trx) => {
      await sql`WITH p AS (INSERT INTO pedido (unidade_id, tipo, aberto_por) SELECT ${atendente.unidadeId}, 'balcao', ${atendente.usuarioId} FROM generate_series(1, ${HISTORIA}) RETURNING id) SELECT count(*) FROM p`.execute(trx);
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT l.pedido_id, 'cancelado', ${atendente.usuarioId} FROM pedido_aberto l`.execute(trx);
      // Todos foram para a cozinha (gravado sem os gatilhos: o envio de verdade não é assunto deste teste).
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em)
        SELECT f.pedido_id, 9, 'enviada', ${atendente.usuarioId}, ${atendente.usuarioId}, now() FROM pedido_fim f`.execute(trx);
    });
    const meu = (await abrirPedido(b, atendente, { tipo: "mesa", mesa: "m3" })).pedidoId;
    await sql`ANALYZE pedido`.execute(b);
    await sql`ANALYZE pedido_fim`.execute(b);
    await sql`ANALYZE pedido_rodada`.execute(b);
    await sql`ANALYZE pedido_aberto`.execute(b);
    // Uma conexão só: o PostgreSQL conta as linhas lidas por ela (o painel do caixa abre a própria transação).
    const uma = criarBanco(url, 1);
    try {
      const contagem = async () => {
        await sql`SELECT pg_stat_force_next_flush()`.execute(uma);
        await sql`SELECT pg_stat_clear_snapshot()`.execute(uma);
        return Number(
          (await sql<{ n: string }>`SELECT sum(seq_tup_read + coalesce(idx_tup_fetch, 0)) AS n FROM pg_stat_user_tables WHERE relname IN ('pedido', 'pedido_fim')`.execute(uma)).rows[0]!.n,
        );
      };
      const lidas = async (fazer: () => Promise<unknown>) => {
        const antes = await contagem();
        await fazer();
        return (await contagem()) - antes;
      };
      // A medida enxerga: percorrer o histórico aparece nela.
      expect(await lidas(() => sql`SELECT count(nome) FROM pedido`.execute(uma))).toBeGreaterThan(HISTORIA);
      expect(await lidas(async () => expect((await listarPedidosAbertos(uma, atendente)).map((p) => p.id)).toEqual([meu]))).toBeLessThan(100);
      expect(await lidas(async () => expect((await mesasOcupadas(uma, atendente)).map((m) => m.pedidoId)).toEqual([meu]))).toBeLessThan(100);
      expect(await lidas(async () => expect(await painelDeContas(uma, caixa)).toEqual([]))).toBeLessThan(100);
    } finally {
      await uma.destroy();
    }
  }),
);
