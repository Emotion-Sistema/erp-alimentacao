/**
 * Potes de sorvete da 60 Sabores (E21 parte 2; RC-11; migração 0061; decisão 0045). Contra PostgreSQL real, com
 * sabores inventados. Critério do RC-11: receber, trocar pote, registrar perda e contar mantêm o saldo por sabor
 * correto; cruzar a linha gera aviso ao supervisor e item na lista do gerente. Mais: troca sem guardado recusada,
 * toque duplo e duas trocas ao mesmo tempo (conexões separadas) abrem um pote só, validade mais próxima primeiro,
 * contagem com diferença exige justificativa, um aviso por cruzamento, permissões no servidor, histórico imutável,
 * consumo por dia e semana e os avisos de validade do worker.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  avisarPotes,
  conferirPotes,
  contarPotes,
  historicoDeConsumo,
  movimentosDoSabor,
  painelDosPotes,
  pedidoAFranquia,
  perderPotes,
  poteAcabou,
  receberPotes,
  salvarSabor,
  TIPOS_DE_AVISO_DOS_POTES,
  trocarPote,
  type Ator,
  type SaborNoPainel,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let supervisor: Ator;
let gerente: Ator;
let socioGerente: Ator;
let hoje: string;
let meioDia: Date;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const ch = () => `teste-${randomUUID()}`;
const mais = (iso: string, dias: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  supervisor = await atorDoCargo(db, "supervisor");
  gerente = await atorDoCargo(db, "gerente");
  socioGerente = await atorDoCargo(db, "gerente_geral");
  const r = await sql<{ hoje: string; meio_dia: Date }>`
    SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS hoje, (hoje_na_loja() + time '12:00') AT TIME ZONE u.fuso_horario AS meio_dia
    FROM unidade u ORDER BY u.id LIMIT 1`.execute(db);
  hoje = r.rows[0]!.hoje;
  meioDia = r.rows[0]!.meio_dia;
});
afterAll(async () => {
  expect(await conferirPotes(db)).toEqual([]);
  await db.destroy();
});

const novoSabor = async (base: string, linhas: { saudavel?: number | null; emergencia?: number | null } = {}) => (await salvarSabor(db, supervisor, { nome: nome(base), ...linhas })).saborId;
const receber = (saborId: number, quantidade: number, validade = mais(hoje, 60), lote?: string, ator: Ator = supervisor) =>
  receberPotes(db, ator, { chave: ch(), itens: [{ saborId, quantidade, validade, ...(lote ? { lote } : {}) }] });
async function doSabor(id: number, ator: Ator = supervisor): Promise<SaborNoPainel> {
  return (await painelDosPotes(db, ator)).sabores.find((s) => s.id === id)!;
}
const emUsoDe = async (id: number) => (await doSabor(id)).emUso?.id ?? null;
/** A versão do sabor que a tela mostra ao começar a contar. */
const versaoDe = async (id: number) => (await doSabor(id)).versao;
const contar = async (itens: { saborId: number; contado: number; justificativa?: string; validadeDaSobra?: string }[], ator: Ator = supervisor) =>
  contarPotes(db, ator, { chave: ch(), itens: await Promise.all(itens.map(async (i) => ({ ...i, versao: await versaoDe(i.saborId) }))) });
const trocar = async (saborId: number, sobraQuartos = 0, ator: Ator = supervisor) => trocarPote(db, ator, { chave: ch(), saborId, poteEmUsoId: await emUsoDe(saborId), sobraQuartos });
async function erroDe(p: Promise<unknown>): Promise<{ codigo: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo: string; message: string };
  }
  throw new Error("era para recusar");
}
async function avisosDoSabor(saborId: number, tipo?: string) {
  const r = await sql<{ tipo: string; prioridade: string; para_cargos: string[]; texto: string; dados: Record<string, unknown> }>`
    SELECT tipo, prioridade, para_cargos, texto, dados FROM aviso WHERE tipo LIKE 'sorvete.%' AND (dados->>'saborId')::int = ${saborId}
    ORDER BY id`.execute(db);
  return tipo ? r.rows.filter((a) => a.tipo === tipo) : r.rows;
}
/** Pote vencido no freezer (o recebimento recusa validade passada): grava como um recebimento antigo. */
async function poteVencido(saborId: number, dias = 3) {
  const m = await sql<{ id: string }>`
    INSERT INTO sorvete_movimento (tipo, autor_id, chave, assinatura, recebido_em)
    VALUES ('recebimento', ${supervisor.usuarioId}, ${ch()}, 'teste', ${mais(hoje, -30)}::date) RETURNING id::text AS id`.execute(db);
  const p = await sql<{ id: string }>`
    INSERT INTO sorvete_pote (sabor_id, validade, recebido_em, movimento_id, local)
    VALUES (${saborId}, ${mais(hoje, -dias)}::date, ${mais(hoje, -30)}::date, ${m.rows[0]!.id}::bigint, 'guardado') RETURNING id::text AS id`.execute(db);
  await sql`INSERT INTO sorvete_movimento_pote (movimento_id, pote_id, de, para) VALUES (${m.rows[0]!.id}::bigint, ${p.rows[0]!.id}::bigint, NULL, 'guardado')`.execute(db);
}

describe("saldo por sabor (critério do RC-11)", () => {
  it("receber, trocar, acabou, perder e contar mantêm guardado e em uso certos", async () => {
    const s = await novoSabor("Morango");
    await receber(s, 3, mais(hoje, 40), "L1");
    await receber(s, 2, mais(hoje, 50), "L2");
    expect(await doSabor(s)).toMatchObject({ guardado: 5, emUso: null, situacao: "saudavel" });

    // Abre o primeiro pote: sai do guardado, fica em uso.
    const ab = await trocar(s);
    expect(ab.aberto).toMatchObject({ lote: "L1", validade: mais(hoje, 40) });
    expect(await doSabor(s)).toMatchObject({ guardado: 4, emUso: { lote: "L1" } });
    // Troca: o em uso vira consumido (com sobra de 1/4) e outro sai do guardado.
    await trocar(s, 1);
    expect(await doSabor(s)).toMatchObject({ guardado: 3, emUso: { lote: "L1" } });
    // Perda de 1 guardado (derreteu) e do em uso (contaminou).
    await perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", quantidade: 1, motivo: "derreteu" });
    expect((await doSabor(s)).guardado).toBe(2);
    await perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "em_uso", poteId: await emUsoDe(s), motivo: "contaminou" });
    expect(await doSabor(s)).toMatchObject({ guardado: 2, emUso: null });
    // Abre e o pote acaba sem outro no lugar.
    await trocar(s);
    await poteAcabou(db, supervisor, { chave: ch(), saborId: s, poteEmUsoId: await emUsoDe(s), sobraQuartos: 2 });
    expect(await doSabor(s)).toMatchObject({ guardado: 1, emUso: null });
    // Contagem: achou 3 (2 a mais, com a validade escrita neles) e depois 2 (1 a menos).
    const c1 = await contar([{ saborId: s, contado: 3, justificativa: "Dois potes no fundo do freezer.", validadeDaSobra: mais(hoje, 20) }]);
    expect(c1.diferencas).toEqual([expect.objectContaining({ saborId: s, esperado: 1, contado: 3 })]);
    expect((await doSabor(s)).guardado).toBe(3);
    await contar([{ saborId: s, contado: 2, justificativa: "Um pote sumiu." }]);
    const fim = await doSabor(s);
    expect(fim.guardado).toBe(2);
    // A falta levou o que vence primeiro (um dos achados, de 20 dias); ficaram o outro achado e o L2 (50 dias).
    expect(fim.potes.map((p) => p.validade)).toEqual([mais(hoje, 20), mais(hoje, 50)]);
    const lugares = await sql<{ local: string; n: number }>`SELECT local, count(*)::int AS n FROM sorvete_pote WHERE sabor_id = ${s} GROUP BY local ORDER BY local`.execute(db);
    expect(lugares.rows).toEqual([
      { local: "baixado", n: 1 },
      { local: "consumido", n: 2 },
      { local: "guardado", n: 2 },
      { local: "perdido", n: 2 },
    ]);
    expect(await conferirPotes(db)).toEqual([]);
  });

  it("recebimento de vários sabores num lançamento; vencido, data futura e sabor inativo são recusados", async () => {
    const a = await novoSabor("Chocolate");
    const b = await novoSabor("Limão");
    await receberPotes(db, supervisor, {
      chave: ch(),
      recebidoEm: mais(hoje, -1),
      itens: [
        { saborId: a, quantidade: 2, validade: mais(hoje, 90), lote: "C9" },
        { saborId: b, quantidade: 4, validade: mais(hoje, 80) },
      ],
    });
    expect((await doSabor(a)).guardado).toBe(2);
    expect((await doSabor(b)).guardado).toBe(4);
    expect((await doSabor(a)).potes[0]).toMatchObject({ lote: "C9", recebidoEm: mais(hoje, -1) });
    expect((await erroDe(receber(a, 1, mais(hoje, -1)))).message).toMatch(/já passou. Pote vencido não entra/);
    expect((await erroDe(receberPotes(db, supervisor, { chave: ch(), recebidoEm: mais(hoje, 1), itens: [{ saborId: a, quantidade: 1, validade: mais(hoje, 9) }] }))).message).toMatch(/depois de hoje/);
    // Até 7 dias atrás (hipótese H5): o dia 8 é recusado.
    expect((await erroDe(receberPotes(db, supervisor, { chave: ch(), recebidoEm: mais(hoje, -8), itens: [{ saborId: a, quantidade: 1, validade: mais(hoje, 9) }] }))).message).toMatch(/até 7 dias atrás/);
    await receberPotes(db, supervisor, { chave: ch(), recebidoEm: mais(hoje, -7), itens: [{ saborId: a, quantidade: 1, validade: mais(hoje, 9) }] });
    // Validade até 2 anos à frente (H5): 731 dias é recusado; 730 entra.
    expect((await erroDe(receber(a, 1, mais(hoje, 731)))).message).toMatch(/passa de 2 anos/);
    await receber(a, 1, mais(hoje, 730));
    const c = await novoSabor("Coco");
    await salvarSabor(db, supervisor, { id: c, ativo: false });
    expect((await erroDe(receber(c, 1))).message).toMatch(/inativo/);
    expect((await erroDe(receber(999999, 1))).codigo).toBe("nao_encontrado");
  });
});

describe("troca de pote", () => {
  it("com guardado zerado é recusada com mensagem clara (e nada muda)", async () => {
    const s = await novoSabor("Uva");
    const e1 = await erroDe(trocar(s));
    expect(e1.codigo).toBe("conflito");
    expect(e1.message).toBe(`Não há pote guardado de "${(await doSabor(s)).nome}" para abrir. Registre o recebimento primeiro.`);
    await receber(s, 1);
    await trocar(s);
    const e2 = await erroDe(trocar(s));
    expect(e2.message).toMatch(/Não há pote guardado de ".*" para abrir. Registre o recebimento ou, se o pote do buffet acabou, toque em "Acabou"./);
    expect(await doSabor(s)).toMatchObject({ guardado: 0, emUso: { validade: mais(hoje, 60) } });
    // Só vencido no freezer: recusa e manda registrar a perda.
    await poteVencido(s);
    expect((await erroDe(trocar(s))).message).toMatch(/estão vencidos. Registre a perda/);
    expect(await doSabor(s)).toMatchObject({ guardado: 0, vencidos: 1 });
  });

  it("abre sempre o pote de validade mais próxima (nunca o vencido)", async () => {
    const s = await novoSabor("Flocos");
    await receber(s, 1, mais(hoje, 30), "A30");
    await receber(s, 1, mais(hoje, 10), "A10");
    await receber(s, 1, mais(hoje, 20), "A20");
    await poteVencido(s);
    await contar([{ saborId: s, contado: 5, justificativa: "Achei um no fundo.", validadeDaSobra: mais(hoje, 90) }]);
    const abertos: (string | null)[] = [];
    for (let i = 0; i < 4; i++) abertos.push((await trocar(s)).aberto!.lote);
    expect(abertos).toEqual(["A10", "A20", "A30", null]); // o achado na contagem (90 dias, sem lote) por último
    expect((await doSabor(s)).vencidos).toBe(1);
  });

  it("toque duplo (a mesma chave, em sequência e ao mesmo tempo) grava um movimento só; outra chave com o pote antigo é recusada", async () => {
    const s = await novoSabor("Pistache");
    await receber(s, 5);
    const dados = { chave: ch(), saborId: s, poteEmUsoId: null };
    const [a, b] = await Promise.all([trocarPote(db, supervisor, dados), trocarPote(db, supervisor, dados)]);
    expect(a.movimentoId).toBe(b.movimentoId);
    expect([a.repetido, b.repetido].sort()).toEqual([false, true]);
    expect(b.aberto).toEqual(a.aberto);
    const c = await trocarPote(db, supervisor, dados);
    expect(c).toMatchObject({ movimentoId: a.movimentoId, repetido: true });
    expect((await doSabor(s)).guardado).toBe(4);
    // A mesma chave com outro conteúdo é recusada.
    expect((await erroDe(trocarPote(db, supervisor, { ...dados, sobraQuartos: 2 }))).message).toMatch(/já foi gravado com outros dados/);
    // Outra chave, mas a tela ainda via "nenhum em uso": outra pessoa já abriu.
    const e = await erroDe(trocarPote(db, supervisor, { chave: ch(), saborId: s, poteEmUsoId: null }));
    expect(e.message).toMatch(/já foi trocado agora há pouco \(.+, às \d\d:\d\d\)/);
    expect((await doSabor(s)).guardado).toBe(4);
  });

  it("duas trocas ao mesmo tempo do mesmo sabor (conexões separadas, chaves diferentes) abrem um pote só; um aviso só", async () => {
    for (let rodada = 0; rodada < 3; rodada++) {
      const s = await novoSabor("Menta", { saudavel: 4 });
      await receber(s, 5);
      await trocar(s); // em uso 1, guardado 4 (em cima da linha: ainda saudável)
      const antes = await emUsoDe(s);
      // Duas conexões separadas (o banco de teste tem 5): cada uma na sua transação.
      const r = await Promise.allSettled([
        trocarPote(db, supervisor, { chave: ch(), saborId: s, poteEmUsoId: antes }),
        trocarPote(db, gerente, { chave: ch(), saborId: s, poteEmUsoId: antes }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect((recusa.reason as Error).message).toMatch(/já foi trocado agora há pouco/);
      expect(await doSabor(s)).toMatchObject({ guardado: 3, situacao: "repor" });
      const pot = await sql<{ local: string; n: number }>`SELECT local, count(*)::int AS n FROM sorvete_pote WHERE sabor_id = ${s} GROUP BY local ORDER BY local`.execute(db);
      expect(pot.rows).toEqual([
        { local: "consumido", n: 1 },
        { local: "em_uso", n: 1 },
        { local: "guardado", n: 3 },
      ]);
      expect(await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.repor)).toHaveLength(1);
    }
  });

  it("o banco recusa dois potes em uso no mesmo sabor e pote voltando de lugar", async () => {
    const s = await novoSabor("Nata");
    await receber(s, 2);
    await trocar(s);
    const outro = await sql<{ id: string }>`SELECT id::text AS id FROM sorvete_pote WHERE sabor_id = ${s} AND local = 'guardado'`.execute(db);
    await expect(sql`UPDATE sorvete_pote SET local = 'em_uso' WHERE id = ${outro.rows[0]!.id}::bigint`.execute(db)).rejects.toThrow(/sorvete_pote_um_em_uso/);
    await poteAcabou(db, supervisor, { chave: ch(), saborId: s, poteEmUsoId: await emUsoDe(s) });
    await expect(sql`UPDATE sorvete_pote SET local = 'guardado' WHERE sabor_id = ${s} AND local = 'consumido'`.execute(db)).rejects.toThrow(/não volta/);
  });
});

describe("perda e contagem", () => {
  it("perda exige motivo (e a observação no 'outro'); do guardado sai primeiro o que vence antes, ou o pote escolhido", async () => {
    const s = await novoSabor("Abacaxi");
    await receber(s, 1, mais(hoje, 15), "P15");
    await receber(s, 1, mais(hoje, 5), "P5");
    await receber(s, 1, mais(hoje, 25), "P25");
    expect((await erroDe(perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", quantidade: 1 }))).message).toMatch(/motivo/);
    expect((await erroDe(perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", quantidade: 1, motivo: "outro" }))).message).toMatch(/Escreva o motivo/);
    await perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", quantidade: 1, motivo: "venceu" });
    expect((await doSabor(s)).potes.map((p) => p.lote)).toEqual(["P15", "P25"]);
    const p25 = (await doSabor(s)).potes.find((p) => p.lote === "P25")!.id;
    await perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", poteId: p25, motivo: "outro", observacao: "Tampa aberta." });
    expect((await doSabor(s)).potes.map((p) => p.lote)).toEqual(["P15"]);
    expect((await erroDe(perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", quantidade: 2, motivo: "caiu" }))).message).toMatch(/Há só 1 pote guardado/);
    expect((await erroDe(perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", poteId: p25, motivo: "caiu" }))).message).toMatch(/não está mais guardado/);
  });

  it("contagem com diferença exige justificativa (nada é gravado); sem diferença, não; cada sabor uma vez", async () => {
    const a = await novoSabor("Ameixa");
    const b = await novoSabor("Banana");
    await receber(a, 3);
    await receber(b, 2);
    const e = await erroDe(contar([{ saborId: a, contado: 3 }, { saborId: b, contado: 1 }]));
    expect(e.codigo).toBe("dados_invalidos");
    expect(e.message).toMatch(/^Escreva a justificativa de ".*Banana.*": o sistema tem 2 e a contagem deu 1\.$/);
    expect((await doSabor(b)).guardado).toBe(2);
    const r = await contar([{ saborId: a, contado: 3, justificativa: "ignorada" }, { saborId: b, contado: 1, justificativa: "Pote derretido jogado fora sem registro." }]);
    expect(r.diferencas.map((d) => d.saborId)).toEqual([b]);
    const linhas = await sql<{ sabor_id: number; esperado: number; contado: number; justificativa: string | null }>`
      SELECT sabor_id, esperado, contado, justificativa FROM sorvete_contagem_linha WHERE movimento_id = ${r.movimentoId}::bigint ORDER BY sabor_id`.execute(db);
    expect(linhas.rows).toEqual([
      { sabor_id: a, esperado: 3, contado: 3, justificativa: null },
      { sabor_id: b, esperado: 2, contado: 1, justificativa: "Pote derretido jogado fora sem registro." },
    ]);
    expect((await erroDe(contar([{ saborId: a, contado: 3 }, { saborId: a, contado: 3 }]))).message).toMatch(/uma vez só/);
    // Pote a mais com validade de mais de 2 anos é recusado; já vencido entra como vencido (para a perda).
    expect((await erroDe(contar([{ saborId: a, contado: 4, justificativa: "Achei um.", validadeDaSobra: mais(hoje, 731) }]))).message).toMatch(/passa de 2 anos/);
    await contar([{ saborId: a, contado: 4, justificativa: "Achei um vencido no fundo.", validadeDaSobra: mais(hoje, -2) }]);
    expect(await doSabor(a)).toMatchObject({ guardado: 3, vencidos: 1 });
    await perderPotes(db, supervisor, { chave: ch(), saborId: a, lugar: "guardado", quantidade: 1, motivo: "venceu" });
    expect(await doSabor(a)).toMatchObject({ guardado: 3, vencidos: 0 }); // a perda levou o vencido primeiro
    // Pote a mais pede a validade escrita nele.
    expect((await erroDe(contar([{ saborId: a, contado: 4, justificativa: "Achei um." }]))).message).toMatch(/Escreva a validade dos potes a mais de ".*Ameixa.*"/);
    // O banco também exige a justificativa.
    await expect(sql`INSERT INTO sorvete_contagem_linha (movimento_id, sabor_id, esperado, contado) VALUES (${r.movimentoId}::bigint, ${a}, 1, 2)`.execute(db)).rejects.toThrow(/sorvete_contagem_justificada/);
  });
});

describe("contagem ao mesmo tempo que a troca (conexões separadas)", () => {
  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Segura a chave de um lançamento numa conexão própria: ele espera até `soltar`. */
  async function segurarChave(chave: string, fn: () => Promise<void>) {
    await db.connection().execute(async (c) => {
      await sql`SELECT pg_advisory_lock(hashtext(${"sorvete:" + chave}))`.execute(c);
      try {
        await fn();
      } finally {
        await sql`SELECT pg_advisory_unlock(hashtext(${"sorvete:" + chave}))`.execute(c);
      }
    });
  }
  const lugares = async (s: number) =>
    Object.fromEntries((await sql<{ local: string; n: number }>`SELECT local, count(*)::int AS n FROM sorvete_pote WHERE sabor_id = ${s} GROUP BY local`.execute(db)).rows.map((x) => [x.local, x.n]));

  it("troca no meio da contagem: a contagem é recusada (não apaga a falta) e nada é gravado", async () => {
    const s = await novoSabor("Avelã");
    await receber(s, 3);
    await trocar(s); // guardado 2: é o que a pessoa vê ao começar a contar
    const visto = await versaoDe(s);
    const chaveDaContagem = ch();
    let contagem: Promise<unknown> = Promise.resolve();
    await segurarChave(chaveDaContagem, async () => {
      // Ela contou 1 (faltou um pote), mas a contagem chega depois de uma troca (guardado 1).
      contagem = contarPotes(db, supervisor, { chave: chaveDaContagem, itens: [{ saborId: s, versao: visto, contado: 1, justificativa: "Faltou um pote." }] }).then(
        () => null,
        (e: Error) => e,
      );
      await esperar(200);
      await trocar(s);
    });
    const erro = (await contagem) as Error | null;
    expect(erro?.message).toMatch(/mudaram enquanto você contava/);
    expect(await lugares(s)).toEqual({ consumido: 1, em_uso: 1, guardado: 1 });
    const linhas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM sorvete_contagem_linha WHERE sabor_id = ${s}`.execute(db);
    expect(linhas.rows[0]!.n).toBe(0);
    // Contando de novo, com o número novo, a falta vale.
    await contar([{ saborId: s, contado: 0, justificativa: "Faltou um pote." }]);
    expect(await lugares(s)).toEqual({ consumido: 1, em_uso: 1, baixado: 1 });
  });

  it("contagem antes da troca: a contagem vale e a troca que esperava abre o pote que sobrou", async () => {
    const s = await novoSabor("Coco queimado");
    await receber(s, 3);
    await trocar(s); // guardado 2
    const chaveDaTroca = ch();
    const emUso = await emUsoDe(s);
    let troca: Promise<unknown> = Promise.resolve();
    await segurarChave(chaveDaTroca, async () => {
      troca = trocarPote(db, gerente, { chave: chaveDaTroca, saborId: s, poteEmUsoId: emUso });
      await esperar(200);
      await contar([{ saborId: s, contado: 1, justificativa: "Faltou um pote." }]);
    });
    await troca;
    expect(await lugares(s)).toEqual({ baixado: 1, consumido: 1, em_uso: 1 });
    expect((await doSabor(s)).guardado).toBe(0);
  });

  it("corrida de verdade (3 rodadas): ou a contagem vale e a troca vem depois, ou a contagem é recusada; nunca uma falta apagada", async () => {
    for (let rodada = 0; rodada < 3; rodada++) {
      const s = await novoSabor("Paçoca");
      await receber(s, 4);
      await trocar(s); // guardado 3
      const visto = await versaoDe(s);
      const emUso = await emUsoDe(s);
      const [c, t] = await Promise.allSettled([
        contarPotes(db, supervisor, { chave: ch(), itens: [{ saborId: s, versao: visto, contado: 2, justificativa: "Faltou um pote." }] }),
        trocarPote(db, gerente, { chave: ch(), saborId: s, poteEmUsoId: emUso }),
      ]);
      expect(t.status).toBe("fulfilled");
      if (c.status === "fulfilled") expect(await lugares(s)).toEqual({ baixado: 1, consumido: 1, em_uso: 1, guardado: 1 });
      else {
        expect((c.reason as Error).message).toMatch(/mudaram enquanto você contava/);
        expect(await lugares(s)).toEqual({ consumido: 1, em_uso: 1, guardado: 2 });
      }
    }
  });

  it("outra contagem no meio (mesmo sem diferença) também muda a versão", async () => {
    const s = await novoSabor("Cereja");
    await receber(s, 2);
    const visto = await versaoDe(s);
    await contar([{ saborId: s, contado: 2 }]);
    expect((await erroDe(contarPotes(db, supervisor, { chave: ch(), itens: [{ saborId: s, versao: visto, contado: 1, justificativa: "x" }] }))).message).toMatch(/mudaram enquanto você contava/);
    expect((await erroDe(contarPotes(db, supervisor, { chave: ch(), itens: [{ saborId: s, contado: 1, justificativa: "x" }] }))).message).toMatch(/versão do sabor/);
  });

  it("falta na contagem leva o não vencido que vence primeiro; vencido só sai por perda", async () => {
    const s = await novoSabor("Jabuticaba");
    await receber(s, 1, mais(hoje, 30), "J30");
    await receber(s, 1, mais(hoje, 10), "J10");
    await poteVencido(s);
    await contar([{ saborId: s, contado: 2, justificativa: "Faltou um." }]);
    expect((await doSabor(s)).potes.map((p) => p.lote)).toEqual([null, "J30"]); // o vencido (sem lote) e o J30
    expect((await erroDe(contar([{ saborId: s, contado: 0, justificativa: "Sumiram." }]))).message).toMatch(/tem 1 pote vencido no sistema: registre a perda/);
  });
});

describe("linhas de reposição e avisos (mesma lógica do RC-09, decisão 0029)", () => {
  it("cruzar a linha gera UM aviso (ao supervisor e ao gerente) e item na lista do gerente; as trocas seguintes não repetem; recuperar rearma", async () => {
    const s = await novoSabor("Doce de leite", { saudavel: 4, emergencia: 2 });
    await receber(s, 6);
    await trocar(s); // guardado 5
    await trocar(s); // 4: em cima da linha, ainda saudável
    expect(await avisosDoSabor(s)).toEqual([]);
    await trocar(s); // 3: repor
    await trocar(s); // 2: ainda repor (não repete)
    const repor = await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.repor);
    expect(repor).toHaveLength(1);
    // RC-11 (critério de aceite): cruzar a linha avisa o supervisor, e o item entra na lista do gerente.
    expect(repor[0]).toMatchObject({ prioridade: "normal", para_cargos: ["gerente_geral", "gerente", "supervisor"] });
    expect(repor[0]!.texto).toMatch(/entrou em reposição: 3 potes guardados, linha saudável 4/);
    expect(repor[0]!.dados).toMatchObject({ saborId: s, guardado: 3, paraRepor: 1, area: "sorvete" });
    let lista = await pedidoAFranquia(db, gerente);
    expect(lista.itens.find((i) => i.saborId === s)).toMatchObject({ situacao: "repor", guardado: 2, pedir: 2 });
    await trocar(s); // 1: emergência (urgente)
    const emerg = await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.emergencia);
    expect(emerg).toHaveLength(1);
    expect(emerg[0]).toMatchObject({ prioridade: "urgente", para_cargos: ["gerente_geral", "gerente", "supervisor"] });
    await trocar(s); // 0 guardado, 1 em uso: em exposição sem reposição (urgente, também ao supervisor)
    const semRep = await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.semReposicao);
    expect(semRep).toHaveLength(1);
    expect(semRep[0]!.para_cargos).toEqual(["gerente_geral", "gerente", "supervisor"]);
    expect(semRep[0]!.texto).toMatch(/em exposição sem reposição/);
    expect(await doSabor(s)).toMatchObject({ situacao: "esgotado", semReposicao: true });
    lista = await pedidoAFranquia(db, socioGerente);
    expect(lista.itens.find((i) => i.saborId === s)).toMatchObject({ semReposicao: true, pedir: 4 });
    expect(lista.itens.findIndex((i) => i.saborId === s)).toBeLessThan(lista.itens.findIndex((i) => !i.semReposicao)); // sem reposição primeiro
    // O pote acaba: sai do buffet, sem aviso novo (já está sem guardado).
    await poteAcabou(db, supervisor, { chave: ch(), saborId: s, poteEmUsoId: await emUsoDe(s) });
    expect(await avisosDoSabor(s)).toHaveLength(3);
    // Recebe e volta a saudável: nenhum aviso. Cai de novo: novo aviso de repor.
    await receber(s, 5);
    expect(await doSabor(s)).toMatchObject({ situacao: "saudavel", semReposicao: false });
    expect((await pedidoAFranquia(db, gerente)).itens.some((i) => i.saborId === s)).toBe(false);
    await trocar(s);
    await trocar(s);
    expect(await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.repor)).toHaveLength(2);
    const eventos = await sql<{ tipo: string; de: string; para: string }>`SELECT tipo, de, para FROM sorvete_estado_evento WHERE sabor_id = ${s} ORDER BY id`.execute(db);
    // O cadastro com linha começa calado em "esgotado" (nunca teve pote); o primeiro recebimento é a primeira mudança.
    expect(eventos.rows.map((e) => `${e.tipo}:${e.de}>${e.para}`)).toEqual([
      "situacao:esgotado>saudavel",
      "situacao:saudavel>repor",
      "situacao:repor>emergencia",
      "situacao:emergencia>esgotado",
      "sem_reposicao:nao>sim",
      "sem_reposicao:sim>nao",
      "situacao:esgotado>saudavel",
      "situacao:saudavel>repor",
    ]);
  });

  it("sabor sem pote guardado (fora do buffet) avisa gerente e supervisor; pulo direto = um aviso só (o mais grave)", async () => {
    const s = await novoSabor("Maracujá", { saudavel: 5, emergencia: 3 });
    await receber(s, 6);
    await perderPotes(db, supervisor, { chave: ch(), saborId: s, lugar: "guardado", quantidade: 6, motivo: "derreteu" });
    const av = await avisosDoSabor(s);
    expect(av.map((a) => a.tipo)).toEqual([TIPOS_DE_AVISO_DOS_POTES.semGuardado]);
    expect(av[0]).toMatchObject({ prioridade: "urgente", para_cargos: ["gerente_geral", "gerente", "supervisor"] });
    expect(av[0]!.texto).toMatch(/sem pote guardado/);
  });

  it("sabor novo com linha não avisa (começo calado); mudar a linha reavalia e avisa uma vez; linha inválida é recusada", async () => {
    const s = await novoSabor("Tapioca", { saudavel: 3 });
    expect(await avisosDoSabor(s)).toEqual([]);
    expect((await pedidoAFranquia(db, gerente)).itens.find((i) => i.saborId === s)).toMatchObject({ situacao: "esgotado", pedir: 3 });
    await receber(s, 3);
    await salvarSabor(db, supervisor, { id: s, saudavel: 6 });
    expect(await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.repor)).toHaveLength(1);
    await salvarSabor(db, supervisor, { id: s, saudavel: 6 });
    expect(await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.repor)).toHaveLength(1);
    expect((await erroDe(salvarSabor(db, supervisor, { id: s, saudavel: 2, emergencia: 3 }))).message).toMatch(/emergência não pode ser maior/);
    const mud = await sql<{ n: number }>`SELECT count(*)::int AS n FROM sorvete_sabor_mudanca WHERE sabor_id = ${s}`.execute(db);
    expect(mud.rows[0]!.n).toBe(2); // criou e mudou a linha (salvar igual não repete)
  });

  it("pote guardado que vence sai da conta das linhas na virada do dia (worker), com um aviso", async () => {
    const s = await novoSabor("Cupuaçu", { saudavel: 3 });
    await receber(s, 1, mais(hoje, 3));
    await receber(s, 2, mais(hoje, 60));
    expect((await doSabor(s)).situacao).toBe("saudavel");
    await avisarPotes(db, { dia: mais(hoje, 4), agora: meioDia });
    const st = await sql<{ situacao: string; guardado: number }>`SELECT situacao, guardado FROM sorvete_estado WHERE sabor_id = ${s}`.execute(db);
    expect(st.rows[0]).toEqual({ situacao: "repor", guardado: 2 });
    expect(await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.repor)).toHaveLength(1);
    // A reavaliação de hoje volta (o pote ainda não venceu de verdade) e não avisa de novo ao recuperar.
    await avisarPotes(db, { agora: meioDia });
    expect(await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.repor)).toHaveLength(1);
  });
});

describe("avisos de validade (worker)", () => {
  it("um aviso por sabor e validade para o que vence em até 7 dias ou já venceu; cada pote uma vez só, também com duas execuções juntas", async () => {
    const s = await novoSabor("Ninho");
    await receber(s, 2, mais(hoje, 5));
    await receber(s, 1, mais(hoje, 40));
    await poteVencido(s, 2);
    await Promise.all([avisarPotes(db, { agora: meioDia }), avisarPotes(db, { agora: meioDia })]);
    const av = await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.vencimento);
    expect(av).toHaveLength(2);
    expect(av.map((a) => a.texto)).toEqual([expect.stringMatching(/^Pote vencido: 1 pote de ".*" venceu em .* Registre a perda com o motivo "Venceu"\.$/), expect.stringMatching(/^Perto do vencimento: 2 potes de ".*" vencem em 5 dias/)]);
    expect(av[1]!.para_cargos).toEqual(["supervisor", "gerente_geral", "gerente"]);
    await avisarPotes(db, { agora: meioDia });
    expect(await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.vencimento)).toHaveLength(2);
    expect((await doSabor(s)).pertoDoVencimento).toBe(2);
  });

  it("o pote avisado perto do vencimento recebe também o aviso de vencido depois (um de cada)", async () => {
    const s = await novoSabor("Manga");
    await receber(s, 1, mais(hoje, 3));
    await avisarPotes(db, { agora: meioDia });
    await avisarPotes(db, { dia: mais(hoje, 4), agora: meioDia });
    await avisarPotes(db, { dia: mais(hoje, 5), agora: meioDia });
    const av = await avisosDoSabor(s, TIPOS_DE_AVISO_DOS_POTES.vencimento);
    expect(av.map((a) => a.texto.split(":")[0])).toEqual(["Perto do vencimento", "Pote vencido"]);
    await avisarPotes(db, { agora: meioDia }); // volta o estado de hoje
  });
});

describe("histórico de consumo por sabor", () => {
  it("por dia e por semana, em quartos de pote (a sobra desconta), os que mais saem primeiro; perda à parte", async () => {
    const a = await novoSabor("Creme");
    const b = await novoSabor("Café");
    await receber(a, 5);
    await receber(b, 5);
    await trocar(a);
    await trocar(a, 0); // 1 pote inteiro
    await trocar(a, 2); // + meio pote
    await trocar(b);
    await trocar(b, 3); // um quarto
    await perderPotes(db, supervisor, { chave: ch(), saborId: b, lugar: "guardado", quantidade: 1, motivo: "caiu" });
    const dia = await historicoDeConsumo(db, supervisor, { periodo: "dia" });
    expect(dia.periodos).toHaveLength(14);
    expect(dia.periodos.at(-1)).toBe(hoje);
    const la = dia.sabores.find((x) => x.saborId === a)!;
    const lb = dia.sabores.find((x) => x.saborId === b)!;
    expect(la).toMatchObject({ total: 6, perdas: 0 });
    expect(la.porPeriodo.at(-1)).toBe(6);
    expect(lb).toMatchObject({ total: 1, perdas: 1 });
    expect(dia.sabores.indexOf(la)).toBeLessThan(dia.sabores.indexOf(lb));
    const semana = await historicoDeConsumo(db, supervisor, { periodo: "semana" });
    expect(semana.periodos).toHaveLength(8);
    expect(semana.sabores.find((x) => x.saborId === a)!.porPeriodo.at(-1)).toBe(6);
    expect((await erroDe(historicoDeConsumo(db, supervisor, { periodo: "mes" }))).codigo).toBe("dados_invalidos");
    const movs = await movimentosDoSabor(db, supervisor, { saborId: String(b) });
    expect(movs.map((m) => m.tipo)).toEqual(["perda", "troca", "abertura", "recebimento"]);
    expect(movs[1]!.detalhe).toMatch(/sobrou três quartos/);
    expect(movs[0]!.autor).toBe(supervisor.nome);
  });
});

describe("cadastro de sabores", () => {
  it("nome repetido (sem diferença de maiúscula) é recusado; inativar com pote guardado é recusado", async () => {
    const nomeA = nome("Groselha");
    const id = (await salvarSabor(db, supervisor, { nome: nomeA })).saborId;
    expect((await erroDe(salvarSabor(db, supervisor, { nome: nomeA.toUpperCase() }))).message).toMatch(/Já existe/);
    await receber(id, 1);
    expect((await erroDe(salvarSabor(db, supervisor, { id, ativo: false }))).message).toMatch(/ainda tem pote guardado/);
    expect((await erroDe(salvarSabor(db, supervisor, { nome: "" }))).codigo).toBe("dados_invalidos");
  });

  it("duas pessoas criando o mesmo nome ao mesmo tempo: um sabor só e a outra recebe \"Já existe\"", async () => {
    for (let rodada = 0; rodada < 3; rodada++) {
      const n = nome("Tamarindo");
      const r = await Promise.allSettled([salvarSabor(db, supervisor, { nome: n }), salvarSabor(db, gerente, { nome: n })]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as Error).message).toBe(`Já existe o sabor "${n}".`);
    }
  });
});

describe("permissões no servidor (hipóteses da decisão 0045)", () => {
  it("cozinheira, caixa, atendente, auxiliar, motoboy, financeiro e contador são recusados em tudo; a recusa fica na auditoria", async () => {
    const s = await novoSabor("Baunilha");
    await receber(s, 2);
    for (const cargo of ["cozinheira", "caixa", "atendente", "auxiliar_cozinha", "motoboy", "financeiro", "contador"]) {
      const a = await atorDoCargo(db, cargo);
      const chamadas: (() => Promise<unknown>)[] = [
        () => painelDosPotes(db, a),
        () => salvarSabor(db, a, { nome: nome("Proibido") }),
        () => receberPotes(db, a, { chave: ch(), itens: [{ saborId: s, quantidade: 1, validade: mais(hoje, 9) }] }),
        () => trocarPote(db, a, { chave: ch(), saborId: s, poteEmUsoId: null }),
        () => poteAcabou(db, a, { chave: ch(), saborId: s, poteEmUsoId: "1" }),
        () => perderPotes(db, a, { chave: ch(), saborId: s, lugar: "guardado", quantidade: 1, motivo: "caiu" }),
        () => contarPotes(db, a, { chave: ch(), itens: [{ saborId: s, versao: "0", contado: 0, justificativa: "x" }] }),
        () => historicoDeConsumo(db, a, {}),
        () => movimentosDoSabor(db, a, { saborId: String(s) }),
        () => pedidoAFranquia(db, a),
      ];
      for (const c of chamadas) expect((await erroDe(c())).codigo, cargo).toBe("sem_permissao");
      const rec = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND resultado = 'recusado' AND acao IN ('estoque.salao', 'compras.gerenciar') AND ocorrido_em > now() - interval '1 minute'`.execute(db);
      expect(rec.rows[0]!.n, cargo).toBeGreaterThanOrEqual(10);
    }
    expect((await doSabor(s)).guardado).toBe(2);
  });

  it("o supervisor opera a aba mas não abre o pedido à franquia; gerente e sócio gerente abrem", async () => {
    expect((await erroDe(pedidoAFranquia(db, supervisor))).codigo).toBe("sem_permissao");
    expect((await painelDosPotes(db, supervisor)).podePedido).toBe(false);
    expect((await painelDosPotes(db, gerente)).podePedido).toBe(true);
    await pedidoAFranquia(db, gerente);
    await pedidoAFranquia(db, socioGerente);
  });
});

describe("histórico imutável (RC-17)", () => {
  it("movimento, linha do pote, contagem, evento e sabor não mudam nem somem", async () => {
    const s = await novoSabor("Kiwi");
    const r = await receber(s, 1);
    await expect(sql`UPDATE sorvete_movimento SET observacao = 'x' WHERE id = ${r.movimentoId}::bigint`.execute(db)).rejects.toThrow(/não muda nem é apagado/);
    await expect(sql`DELETE FROM sorvete_movimento_pote WHERE movimento_id = ${r.movimentoId}::bigint`.execute(db)).rejects.toThrow(/não muda nem é apagado/);
    await expect(sql`DELETE FROM sorvete_pote WHERE sabor_id = ${s}`.execute(db)).rejects.toThrow(/não muda nem é apagado/);
    await expect(sql`UPDATE sorvete_pote SET validade = NULL WHERE sabor_id = ${s}`.execute(db)).rejects.toThrow(/só muda o lugar/);
    await expect(sql`DELETE FROM sorvete_sabor WHERE id = ${s}`.execute(db)).rejects.toThrow(/não muda nem é apagado/);
    await expect(sql`TRUNCATE sorvete_movimento CASCADE`.execute(db)).rejects.toThrow();
  });
});
