/**
 * Saúde da operação e vigia do servidor (E22, decisão 0049). Contra PostgreSQL real; só dados fictícios.
 * O que grava alerta ou outbox roda numa transação desfeita no fim: os outros arquivos usam o mesmo banco de teste.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  alertarOperacao,
  avaliarOperacao,
  baterCoracao,
  CARGOS_DA_OPERACAO,
  LIMITES_DA_OPERACAO,
  lerFatosDoServidor,
  PROCESSO_WORKER,
  saudeDoBanco,
  saudePublica,
  vigiarOperacao,
  type FatosDoServidor,
  type SaudeDoBanco,
} from "../src/index";
import { bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
});
afterAll(() => db.destroy());

class Desfazer extends Error {}
/** Roda `fn` numa transação e desfaz tudo no fim (nada fica no banco de teste). */
async function eDesfaz<T>(fn: (trx: Banco) => Promise<T>): Promise<T> {
  let r: T | undefined;
  await db
    .transaction()
    .execute(async (trx) => {
      r = await fn(trx);
      throw new Desfazer();
    })
    .catch((e) => {
      if (!(e instanceof Desfazer)) throw e;
    });
  return r as T;
}

const AGORA = "2026-12-09T15:00:00-03:00";
const agoraS = new Date(AGORA).getTime() / 1000;
const SAUDE_BOA: SaudeDoBanco = { workerBatidaSegundos: 5, outboxAtrasoSegundos: null, arquivador: { ligado: true, falhas: 0, ultimoOkSegundos: 30, ultimaFalhaSegundos: null } };
/** Info do pgBackRest com um completo há `completoH` horas e um diferencial há `difH` horas. */
const info = (completoH: number, difH?: number, status = { code: 0, message: "ok" }) => [
  {
    name: "erp",
    status,
    backup: [
      { type: "full", error: false, timestamp: { start: agoraS - completoH * 3600 - 60, stop: agoraS - completoH * 3600 } },
      ...(difH === undefined ? [] : [{ type: "diff", error: false, timestamp: { start: agoraS - difH * 3600 - 30, stop: agoraS - difH * 3600 } }]),
    ],
  },
];
const fatos = (mais: Partial<FatosDoServidor> = {}): FatosDoServidor =>
  lerFatosDoServidor({
    coletadoEm: AGORA,
    backup: { ligado: true, info: info(30, 2) },
    wal: { prontosParaEnviar: 0, maisAntigoSegundos: null },
    discos: [{ ponto: "/", usoPorcento: 40, livreMb: 30000 }],
    worker: { conteiner: "rodando", reinicios: 0 },
    ...mais,
  });
const codigos = (f: FatosDoServidor, s: SaudeDoBanco | null = SAUDE_BOA) => avaliarOperacao(f, s).map((p) => p.codigo);

describe("batimento e saúde do banco", () => {
  it("sem batida: sem sinal; depois de bater: ok; a saúde pública só diz a palavra", async () => {
    await eDesfaz(async (trx) => {
      await sql`DELETE FROM processo_batimento WHERE processo = ${PROCESSO_WORKER}`.execute(trx);
      const antes = await saudeDoBanco(trx);
      expect(antes.workerBatidaSegundos).toBeNull();
      expect(saudePublica(antes).worker).toBe("sem_sinal");
      await baterCoracao(trx, PROCESSO_WORKER, new Date(), "b".repeat(40));
      const depois = await saudeDoBanco(trx);
      expect(depois.workerBatidaSegundos).toBeLessThan(5);
      expect(saudePublica(depois)).toEqual({ worker: "ok", outbox: saudePublica(depois).outbox });
      // Versão que não é commit não é gravada (nada inventado pelo ambiente).
      await baterCoracao(trx, PROCESSO_WORKER, new Date(), "<script>");
      const v = await sql<{ versao: string | null }>`SELECT versao FROM processo_batimento WHERE processo = ${PROCESSO_WORKER}`.execute(trx);
      expect(v.rows[0]!.versao).toBeNull();
      // Batida velha (worker travado): parado.
      await sql`UPDATE processo_batimento SET batida_em = clock_timestamp() - interval '10 minutes' WHERE processo = ${PROCESSO_WORKER}`.execute(trx);
      const velha = await saudeDoBanco(trx);
      expect(velha.workerBatidaSegundos).toBeGreaterThanOrEqual(600);
      expect(saudePublica(velha).worker).toBe("parado");
    });
  });

  it("o banco recusa nome de processo e versão fora do formato", async () => {
    await expect(eDesfaz((trx) => sql`INSERT INTO processo_batimento VALUES ('Worker; drop', now(), now(), null)`.execute(trx))).rejects.toThrow(/check/i);
    await expect(eDesfaz((trx) => sql`INSERT INTO processo_batimento VALUES ('x', now(), now(), 'abc')`.execute(trx))).rejects.toThrow(/check/i);
  });

  it("ticket esperando na outbox há 10 min: outbox atrasada", async () => {
    await eDesfaz(async (trx) => {
      // Só o evento deste teste: os que outros arquivos deixaram sem tratar (nos testes não há worker) ficam tratados nesta
      // transação, que é desfeita no fim. Sem isso, numa suíte de mais de 10 min eles mesmos passavam de 10 min e o "depois"
      // continuava atrasado (falhou assim em 16/12/2026; reproduzido com um ticket alheio de 11 min).
      await sql`INSERT INTO outbox_tratado (consumidor, evento_id, resultado)
        SELECT 'producao', e.id, 'entregue' FROM outbox_evento e WHERE e.tipo = 'producao.ticket_criado'
          AND NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = 'producao' AND t.evento_id = e.id)`.execute(trx);
      await sql`INSERT INTO outbox_tratado (consumidor, evento_id, resultado)
        SELECT 'financeiro', e.id, 'entregue' FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido'
          AND NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = 'financeiro' AND t.evento_id = e.id)`.execute(trx);
      expect((await saudeDoBanco(trx)).outboxAtrasoSegundos).toBeNull();
      await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados, criado_em)
        VALUES ('producao.ticket_criado', 'producao_ticket', 'teste-operacao', '{}', clock_timestamp() - interval '10 minutes')`.execute(trx);
      const s = await saudeDoBanco(trx);
      expect(s.outboxAtrasoSegundos).toBeGreaterThanOrEqual(600);
      expect(saudePublica(s).outbox).toBe("atrasada");
      // Tratado pela produção: sai da conta (e não sobra nenhum outro).
      await sql`INSERT INTO outbox_tratado (consumidor, evento_id, resultado)
        SELECT 'producao', id, 'entregue' FROM outbox_evento WHERE agregado_id = 'teste-operacao'`.execute(trx);
      const depois = await saudeDoBanco(trx);
      expect(depois.outboxAtrasoSegundos).toBeNull();
    });
  });

  it("o arquivamento do WAL aparece como o PostgreSQL o vê", async () => {
    const s = await saudeDoBanco(db);
    expect(typeof s.arquivador.ligado).toBe("boolean");
    expect(s.arquivador.falhas).toBeGreaterThanOrEqual(0);
  });
});

describe("avaliar os fatos do servidor (vigia)", () => {
  it("tudo em dia: nenhum problema", () => {
    expect(codigos(fatos())).toEqual([]);
  });

  it("backup atrasado: diferencial há 30 h; completo há 9 dias; nenhum backup; erro ao ler; repositório com problema", () => {
    expect(codigos(fatos({ backup: { ligado: true, info: info(30, 30) } }))).toEqual(["backup"]);
    const p = avaliarOperacao(fatos({ backup: { ligado: true, info: info(9 * 24, 3) } }), SAUDE_BOA)[0]!;
    expect(p).toMatchObject({ codigo: "backup", prioridade: "urgente" });
    expect(p.texto).toContain("completo foi há 9 dias");
    expect(avaliarOperacao(fatos({ backup: { ligado: true, info: [{ name: "erp", status: { code: 2, message: "no valid backups" }, backup: [] }] } }), SAUDE_BOA)[0]!.texto).toContain(
      "nenhum backup",
    );
    const erro = avaliarOperacao(fatos({ backup: { ligado: true, erro: "HostConnectError: unable to connect to 's3-teste:443'" } }), SAUDE_BOA)[0]!;
    expect(erro.texto).toContain("unable to connect");
    expect(erro.texto).toContain("fora do ar");
    expect(codigos(fatos({ backup: { ligado: true, info: info(20, 1, { code: 99, message: "other" }) } }))).toEqual(["backup"]);
    // Backup desligado (homologação antes do "ligar"): não cobra.
    expect(codigos(fatos({ backup: { ligado: false } }))).toEqual([]);
  });

  it("WAL esperando há 20 min: alerta, e diz que o envio está falhando quando o PostgreSQL viu falha", () => {
    const f = fatos({ wal: { prontosParaEnviar: 7, maisAntigoSegundos: 20 * 60 } });
    expect(avaliarOperacao(f, SAUDE_BOA)[0]!.texto).not.toContain("falhando");
    const falhando: SaudeDoBanco = { ...SAUDE_BOA, arquivador: { ligado: true, falhas: 12, ultimoOkSegundos: 1300, ultimaFalhaSegundos: 20 } };
    const p = avaliarOperacao(f, falhando)[0]!;
    expect(p).toMatchObject({ codigo: "wal", prioridade: "urgente" });
    expect(p.texto).toContain("7 parte(s)");
    expect(p.texto).toContain("falhando");
    // Até o limite (10 min), não alerta.
    expect(codigos(fatos({ wal: { prontosParaEnviar: 2, maisAntigoSegundos: 9 * 60 } }))).toEqual([]);
  });

  it("disco: 87% atenção, 97% urgente, o pior primeiro", () => {
    expect(avaliarOperacao(fatos({ discos: [{ ponto: "/", usoPorcento: 87, livreMb: 3000 }] }), SAUDE_BOA)[0]).toMatchObject({ codigo: "disco", prioridade: "normal" });
    const p = avaliarOperacao(fatos({ discos: [{ ponto: "/", usoPorcento: 87, livreMb: 3000 }, { ponto: "/var/lib/docker", usoPorcento: 97, livreMb: 300 }] }), SAUDE_BOA)[0]!;
    expect(p).toMatchObject({ codigo: "disco", prioridade: "urgente" });
    expect(p.texto).toContain("/var/lib/docker");
    expect(p.texto).toContain("300 MB");
  });

  it("worker: contêiner parado; batida velha (travado); nunca bateu", () => {
    expect(codigos(fatos({ worker: { conteiner: "parado" } }))).toEqual(["worker"]);
    expect(codigos(fatos(), { ...SAUDE_BOA, workerBatidaSegundos: 600 })).toEqual(["worker"]);
    expect(codigos(fatos(), { ...SAUDE_BOA, workerBatidaSegundos: null })).toEqual(["worker"]);
    expect(codigos(fatos(), { ...SAUDE_BOA, workerBatidaSegundos: LIMITES_DA_OPERACAO.workerParadoSegundos })).toEqual([]);
  });

  it("outbox atrasada e banco fora", () => {
    expect(codigos(fatos(), { ...SAUDE_BOA, outboxAtrasoSegundos: 300 })).toEqual(["outbox"]);
    expect(codigos(fatos(), null)).toEqual(["banco"]);
  });

  it("fatos fora do formato são recusados (o vigia não inventa número)", () => {
    expect(() => lerFatosDoServidor({ coletadoEm: "ontem", backup: { ligado: true }, discos: [], worker: { conteiner: "rodando" } })).toThrow();
    expect(() => lerFatosDoServidor({ coletadoEm: AGORA, backup: { ligado: true }, discos: [{ ponto: "/", usoPorcento: 140, livreMb: 1 }], worker: { conteiner: "rodando" } })).toThrow();
  });
});

describe("avaliar: restauração pendente, falha registrada do backup e envio desligado", () => {
  it("restauração pendente: alerta urgente e não cobra o envio desligado (ele fica desligado de propósito)", () => {
    const desligado: SaudeDoBanco = { ...SAUDE_BOA, arquivador: { ...SAUDE_BOA.arquivador, ligado: false } };
    const p = avaliarOperacao(fatos({ restauracaoPendente: { desde: "09/12 14:00", detalhe: "até 2026-12-09 13:59" } }), desligado);
    expect(p.map((x) => x.codigo)).toEqual(["restauracao"]);
    expect(p[0]!.texto).toContain("erp backup proteger");
  });

  it("envio do registro desligado com o backup ligado: urgente (B4)", () => {
    const desligado: SaudeDoBanco = { ...SAUDE_BOA, arquivador: { ...SAUDE_BOA.arquivador, ligado: false } };
    const p = avaliarOperacao(fatos(), desligado);
    expect(p).toEqual([expect.objectContaining({ codigo: "wal", prioridade: "urgente" })]);
    expect(p[0]!.texto).toContain("DESLIGADO");
    // Backup desligado no servidor (antes do "ligar"): não cobra.
    expect(codigos(fatos({ backup: { ligado: false } }), desligado)).toEqual([]);
  });

  it("a última execução do backup ou da verificação falhou: alerta mesmo com o backup em dia (B3)", () => {
    const execucoes = [
      { tipo: "diferencial", ok: true, em: AGORA, mensagem: "ok" },
      { tipo: "verificar", ok: false, em: AGORA, mensagem: "falta o pedaço 000000010000000000000007 do registro no destino" },
    ];
    const p = avaliarOperacao(fatos({ backup: { ligado: true, info: info(30, 2), execucoes } }), SAUDE_BOA);
    expect(p.map((x) => x.codigo)).toEqual(["backup"]);
    expect(p[0]!.texto).toContain("A verificação semanal do backup de 09/12 15:00 falhou: falta o pedaço");
    // Deu certo da vez seguinte: some.
    expect(codigos(fatos({ backup: { ligado: true, info: info(30, 2), execucoes: [{ ...execucoes[1]!, ok: true }] } }))).toEqual([]);
  });
});

describe("alertas da operação", () => {
  const alertasDe = (trx: Banco, codigo: string) =>
    sql<{ tipo: string; para_cargos: string[]; para_usuario_id: number; unidade_id: number; prioridade: string; texto: string; natureza: string }>`
      SELECT tipo, para_cargos, para_usuario_id, unidade_id, prioridade, texto, natureza FROM aviso
      WHERE tipo = ${`operacao.${codigo}`} OR (tipo = 'operacao.normal' AND dados->>'codigo' = ${codigo}) ORDER BY id`.execute(trx);
  const pessoas = async (trx: Banco) =>
    Number(
      (
        await sql<{ n: string }>`SELECT count(DISTINCT usuario_id)::text AS n FROM usuario_perfil
          WHERE removido_em IS NULL AND perfil_codigo = ANY(${sql.val([...CARGOS_DA_OPERACAO])}::text[])`.execute(trx)
      ).rows[0]!.n,
    );

  it("alerta cada sócio e administrador uma vez; repete só depois de 6 h; avisa quando volta ao normal", async () => {
    await eDesfaz(async (trx) => {
      const n = await pessoas(trx);
      expect(n).toBeGreaterThan(0);
      const problema = avaliarOperacao(fatos({ backup: { ligado: true, info: info(30, 30) } }), SAUDE_BOA);
      expect(await alertarOperacao(trx, problema)).toEqual({ alertados: ["backup"], normalizados: [] });
      let a = (await alertasDe(trx, "backup")).rows;
      expect(a).toHaveLength(n);
      expect(new Set(a.map((x) => x.para_usuario_id)).size).toBe(n);
      expect(a[0]).toMatchObject({ tipo: "operacao.backup", prioridade: "urgente", natureza: "alerta" });
      expect([...a[0]!.para_cargos].sort()).toEqual([...CARGOS_DA_OPERACAO].sort());
      expect(a[0]!.texto).toMatch(/^Backup do banco: O último backup terminou há 30 h/);
      // Rodou de novo (5 min depois): nada novo.
      expect(await alertarOperacao(trx, problema)).toEqual({ alertados: [], normalizados: [] });
      expect((await alertasDe(trx, "backup")).rows).toHaveLength(n);
      // 7 h depois, continua: alerta de novo.
      await sql`ALTER TABLE aviso DISABLE TRIGGER aviso_so_insercao`.execute(trx);
      await sql`UPDATE aviso SET criado_em = criado_em - interval '7 hours' WHERE tipo = 'operacao.backup'`.execute(trx);
      await sql`ALTER TABLE aviso ENABLE TRIGGER aviso_so_insercao`.execute(trx);
      expect(await alertarOperacao(trx, problema)).toEqual({ alertados: ["backup"], normalizados: [] });
      expect((await alertasDe(trx, "backup")).rows).toHaveLength(2 * n);
      // Resolvido: um "voltou ao normal" informativo, uma vez só.
      expect(await alertarOperacao(trx, [])).toEqual({ alertados: [], normalizados: ["backup"] });
      expect(await alertarOperacao(trx, [])).toEqual({ alertados: [], normalizados: [] });
      a = (await alertasDe(trx, "backup")).rows;
      expect(a.at(-1)).toMatchObject({ tipo: "operacao.normal", prioridade: "informativo", texto: "Backup do banco: voltou ao normal." });
      // Voltou o problema logo depois: alerta na hora (o último foi o "normal").
      expect(await alertarOperacao(trx, problema)).toEqual({ alertados: ["backup"], normalizados: [] });
    });
  });

  it("quem vê duas unidades recebe UM alerta, não um por unidade", async () => {
    await eDesfaz(async (trx) => {
      const dono = (await sql<{ usuario_id: number; unidade_id: number }>`
        SELECT usuario_id, unidade_id FROM usuario_perfil WHERE perfil_codigo = 'dono' AND removido_em IS NULL ORDER BY usuario_id LIMIT 1`.execute(trx)).rows[0]!;
      const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, 'Loja E22 alertas' FROM unidade WHERE id = ${dono.unidade_id} RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${dono.usuario_id}, 'dono', ${outra})`.execute(trx);
      await alertarOperacao(trx, avaliarOperacao(fatos({ worker: { conteiner: "parado" } }), SAUDE_BOA));
      const doDono = (await alertasDe(trx, "worker")).rows.filter((x) => x.para_usuario_id === dono.usuario_id);
      expect(doDono).toHaveLength(1);
      expect(doDono[0]!.unidade_id).toBe(Math.min(dono.unidade_id, outra));
    });
  });

  it("disco de atenção para urgente: alerta de novo na hora, sem esperar 6 h", async () => {
    await eDesfaz(async (trx) => {
      const n = await pessoas(trx);
      const disco = (uso: number) => avaliarOperacao(fatos({ discos: [{ ponto: "/", usoPorcento: uso, livreMb: 900 }] }), SAUDE_BOA);
      await alertarOperacao(trx, disco(88));
      await alertarOperacao(trx, disco(89));
      expect((await alertasDe(trx, "disco")).rows.map((x) => x.prioridade)).toEqual(Array(n).fill("normal"));
      await alertarOperacao(trx, disco(97));
      const a = (await alertasDe(trx, "disco")).rows;
      expect(a.filter((x) => x.prioridade === "urgente")).toHaveLength(n);
      // Voltou a "atenção" sem resolver: não repete (prioridade menor).
      await alertarOperacao(trx, disco(90));
      expect((await alertasDe(trx, "disco")).rows).toHaveLength(2 * n);
    });
  });

  it("um problema NOVO do mesmo código alerta na hora (ex.: arquivo estragado e, depois, um buraco no registro)", async () => {
    await eDesfaz(async (trx) => {
      const n = await pessoas(trx);
      const verificacao = (em: string, mensagem: string) =>
        avaliarOperacao(fatos({ backup: { ligado: true, info: info(30, 2), execucoes: [{ tipo: "verificar", ok: false, em, mensagem }] } }), SAUDE_BOA);
      await alertarOperacao(trx, verificacao("2026-12-09T11:00:00-03:00", "arquivo estragado"));
      await alertarOperacao(trx, verificacao("2026-12-09T11:00:00-03:00", "arquivo estragado"));
      expect((await alertasDe(trx, "backup")).rows).toHaveLength(n);
      await alertarOperacao(trx, verificacao("2026-12-09T11:39:00-03:00", "falta o pedaço 000000010000000000000014"));
      const a = (await alertasDe(trx, "backup")).rows;
      expect(a).toHaveLength(2 * n);
      expect(a.at(-1)!.texto).toContain("falta o pedaço");
    });
  });

  it("buraco antes do último completo: aviso de atenção separado, uma vez por buraco, sem tocar no backup", async () => {
    await eDesfaz(async (trx) => {
      const n = await pessoas(trx);
      // A mensagem traz o horário do backup completo, que muda toda semana; a chave é só o buraco.
      const janela = (nome: string, completo = "09/12 12:00") =>
        avaliarOperacao(
          fatos({
            backup: {
              ligado: true,
              info: info(30, 2),
              execucoes: [{ tipo: "historico", ok: false, aviso: true, em: AGORA, chave: nome, mensagem: `Não dá para voltar a um minuto entre 09/12 10:00 e ${completo} (horário da loja)` }],
            },
          }),
          SAUDE_BOA,
        );
      const p = janela("000000020000000000000005");
      expect(p.map((x) => [x.codigo, x.prioridade])).toEqual([["historico", "normal"]]);
      await alertarOperacao(trx, p);
      await sql`ALTER TABLE aviso DISABLE TRIGGER aviso_so_insercao`.execute(trx);
      await sql`UPDATE aviso SET criado_em = criado_em - interval '7 hours' WHERE tipo = 'operacao.historico'`.execute(trx);
      await sql`ALTER TABLE aviso ENABLE TRIGGER aviso_so_insercao`.execute(trx);
      await alertarOperacao(trx, janela("000000020000000000000005"));
      // Uma semana depois: completo novo (outra data na mensagem), mesmo buraco: não avisa de novo.
      await alertarOperacao(trx, janela("000000020000000000000005", "16/12 03:17"));
      expect((await alertasDe(trx, "historico")).rows).toHaveLength(n);
      await alertarOperacao(trx, janela("000000030000000000000009"));
      expect((await alertasDe(trx, "historico")).rows).toHaveLength(2 * n);
    });
  });

  it("vários problemas ao mesmo tempo: um alerta de cada; o banco fora não grava nada (não há onde)", async () => {
    await eDesfaz(async (trx) => {
      const p = avaliarOperacao(
        fatos({ worker: { conteiner: "parado" }, discos: [{ ponto: "/", usoPorcento: 99, livreMb: 50 }], wal: { prontosParaEnviar: 3, maisAntigoSegundos: 3600 } }),
        SAUDE_BOA,
      );
      expect(p.map((x) => x.codigo).sort()).toEqual(["disco", "wal", "worker"]);
      expect((await alertarOperacao(trx, [...p, { codigo: "banco", prioridade: "urgente", texto: "fora" }])).alertados.sort()).toEqual(["disco", "wal", "worker"]);
    });
  });

  it("worker parado pela batida só alerta se a segunda leitura confirmar", async () => {
    await eDesfaz(async (trx) => {
      await sql`DELETE FROM processo_batimento WHERE processo = ${PROCESSO_WORKER}`.execute(trx);
      await baterCoracao(trx, PROCESSO_WORKER, new Date());
      await sql`UPDATE processo_batimento SET batida_em = clock_timestamp() - interval '10 minutes' WHERE processo = ${PROCESSO_WORKER}`.execute(trx);
      // Entre a primeira e a segunda leitura o worker bate de novo: nada de alerta.
      const voltou = vigiarOperacao(trx, fatos(), LIMITES_DA_OPERACAO, { confirmarMs: 200 });
      await new Promise((ok) => setTimeout(ok, 50));
      await sql`UPDATE processo_batimento SET batida_em = clock_timestamp() WHERE processo = ${PROCESSO_WORKER}`.execute(trx);
      expect((await voltou).problemas.map((x) => x.codigo)).not.toContain("worker");
      // Continua sem bater: alerta.
      await sql`UPDATE processo_batimento SET batida_em = clock_timestamp() - interval '10 minutes' WHERE processo = ${PROCESSO_WORKER}`.execute(trx);
      expect((await vigiarOperacao(trx, fatos(), LIMITES_DA_OPERACAO, { confirmarMs: 50 })).alertados).toContain("worker");
    });
  });
});
