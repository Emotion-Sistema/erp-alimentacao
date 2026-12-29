/**
 * Contas a pagar, aprovar (E30 PR 3; RC-15; decisão 0079; migração 0200), contra PostgreSQL real: só os sócios aprovam (o
 * programador também: P1 respondida, "Programador aprova"); quem criou a conta ou gravou a versão que vale não aprova (D14); a aprovação vale para
 * uma versão (mudou depois, volta a "a aprovar", D15); versão vista desatualizada, conta cancelada e aprovação repetida;
 * mudar e aprovar ao mesmo tempo. E dois leves da conferência do PR 727: o corte do nome do anexo não parte um emoji (N1) e
 * dois lançamentos com os mesmos boletos em ordens diferentes não se travam (N2). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  anexarNaContaAPagar,
  consultarAuditoria,
  aprovarContaAPagar,
  cancelarContaAPagar,
  lancarContaAPagar,
  listarContasAPagar,
  modulo10,
  modulo11Banco,
  mudarContaAPagar,
  verContaAPagar,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let investidor: Ator;
let socio: Ator;
let adm: Ator;
let financeiro: Ator;
let programador: Ator;
let hoje: string;
let energia: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const chave = () => `teste-ap-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const umaConta = (descricao: string, extra: Record<string, unknown> = {}) => ({
  chave: chave(),
  categoriaId: energia,
  descricao,
  competencia: hoje.slice(0, 7),
  parcelas: [{ vencimento: hoje, valorCentavos: 9_900 }],
  ...extra,
});
const aprovacoes = async (contaId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_aprovacao WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.n;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  investidor = await atorDoCargo(db, "dono");
  socio = await atorDoCargo(db, "gerente_geral");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  programador = await atorDoCargo(db, "programador");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.d;
  energia = (await verPlanoDeContas(db, socio)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
});
afterAll(async () => {
  await db.destroy();
});

describe("quem aprova (H3, resposta R3: \"Só Sócios\"; P1: \"Programador aprova\")", () => {
  it("o administrador, o financeiro, o gerente, o caixa, o supervisor e o contador são recusados, com a recusa na auditoria", { timeout: 90_000 }, async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Recusas")));
    for (const cargo of ["administrador", "financeiro", "gerente", "caixa", "supervisor", "contador"]) {
      const a = await atorDoCargo(db, cargo);
      const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND resultado = 'recusado' AND acao = 'financeiro.contas_pagar_aprovar'`.execute(db)).rows[0]!.n;
      expect((await erroDe(aprovarContaAPagar(db, a, { id: c.id, versao: 1 }))).codigo, cargo).toBe("sem_permissao");
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND resultado = 'recusado' AND acao = 'financeiro.contas_pagar_aprovar'`.execute(db)).rows[0]!.n, cargo).toBe(antes + 1);
    }
    expect(await aprovacoes(c.id)).toBe(0);
    expect((await verContaAPagar(db, adm, { id: c.id })).podeAprovar).toBe(false);
  });

  it("os dois sócios e o programador aprovam (cada um uma conta lançada por outra pessoa)", async () => {
    for (const a of [investidor, socio, programador]) {
      const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Para aprovar")));
      expect((await verContaAPagar(db, a, { id: c.id })).podeAprovar).toBe(true);
      const x = await aprovarContaAPagar(db, a, { id: c.id, versao: 1 });
      expect([x.situacao, x.aprovacao?.versao, x.aprovacao?.por, x.podeAprovar]).toEqual(["aprovada", 1, expect.any(String), false]);
    }
  });
});

describe("regras da aprovação", () => {
  it("D14: quem criou a conta não aprova; quem gravou a versão que vale também não; outro sócio aprova", async () => {
    const c = await lancarContaAPagar(db, socio, umaConta(nome("Do sócio")));
    expect((await verContaAPagar(db, socio, { id: c.id })).podeAprovar).toBe(false);
    const propria = await erroDe(aprovarContaAPagar(db, socio, { id: c.id, versao: 1 }));
    expect([propria.codigo, propria.message]).toEqual(["sem_permissao", "Quem lançou ou mudou a conta não a aprova: peça a outro sócio."]);
    // O financeiro lança; o sócio investidor muda (versão 2): ele não aprova mais; o sócio gerente aprova.
    const d = await lancarContaAPagar(db, financeiro, umaConta(nome("Mudada")));
    await mudarContaAPagar(db, investidor, { ...umaConta(d.atual.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 10_100 }] }), id: d.id, versao: 1, motivo: "Valor certo" });
    expect((await erroDe(aprovarContaAPagar(db, investidor, { id: d.id, versao: 2 }))).codigo).toBe("sem_permissao");
    expect((await aprovarContaAPagar(db, socio, { id: d.id, versao: 2 })).situacao).toBe("aprovada");
    const aud = (await sql<{ op: string; v: number; valor: number }>`SELECT detalhes->>'operacao' AS op, (detalhes->>'versao')::int AS v, (detalhes->>'valorCentavos')::int AS valor FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(d.id)} AND acao = 'financeiro.contas_pagar_aprovar'`.execute(db)).rows;
    expect(aud).toEqual([{ op: "aprovar_conta_a_pagar", v: 2, valor: 10_100 }]);
  });

  it("D15: mudar depois de aprovada volta a \"a aprovar\"; a aprovação antiga fica no histórico; a lista filtra", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Aprovada e mudada")));
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    expect((await listarContasAPagar(db, socio, { situacao: "aprovada" })).contas.some((x) => x.id === c.id)).toBe(true);
    const v2 = await mudarContaAPagar(db, financeiro, { ...umaConta(c.atual.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 12_000 }] }), id: c.id, versao: 1, motivo: "Subiu" });
    expect([v2.situacao, v2.aprovacao, v2.aprovacoes.map((a) => a.versao)]).toEqual(["a_aprovar", null, [1]]);
    expect((await listarContasAPagar(db, socio, { situacao: "a_aprovar" })).contas.find((x) => x.id === c.id)?.situacao).toBe("a_aprovar");
    expect((await listarContasAPagar(db, socio, { situacao: "aprovada" })).contas.some((x) => x.id === c.id)).toBe(false);
    expect((await aprovarContaAPagar(db, investidor, { id: c.id, versao: 2 })).aprovacoes.map((a) => a.versao)).toEqual([2, 1]);
  });

  it("versão vista desatualizada, conta cancelada, outra loja e aprovação repetida", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Versão velha")));
    await mudarContaAPagar(db, adm, { ...umaConta(c.atual.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 9_000 }] }), id: c.id, versao: 1, motivo: "Desconto" });
    expect((await erroDe(aprovarContaAPagar(db, socio, { id: c.id, versao: 1 }))).message).toContain("A conta mudou enquanto você olhava");
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 2 });
    expect((await aprovarContaAPagar(db, investidor, { id: c.id, versao: 2 })).aprovacao?.por).toBeTruthy();
    expect(await aprovacoes(c.id)).toBe(1);
    const x = await lancarContaAPagar(db, financeiro, umaConta(nome("Cancelada")));
    await cancelarContaAPagar(db, adm, { id: x.id, motivo: "Em dobro" });
    expect((await erroDe(aprovarContaAPagar(db, socio, { id: x.id, versao: 1 }))).message).toContain("cancelada");
    expect((await erroDe(aprovarContaAPagar(db, socio, { id: 2_000_000_000, versao: 1 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(aprovarContaAPagar(db, socio, { id: x.id }))).codigo).toBe("dados_invalidos");
  });

  it("mudar e aprovar ao mesmo tempo: nunca fica \"aprovada\" uma versão que ninguém aprovou", async () => {
    for (let i = 0; i < 4; i++) {
      const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Corrida")));
      await Promise.allSettled([
        mudarContaAPagar(db, adm, { ...umaConta(c.atual.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 9_901 }] }), id: c.id, versao: 1, motivo: "Ao mesmo tempo" }),
        aprovarContaAPagar(db, socio, { id: c.id, versao: 1 }),
      ]);
      const d = await verContaAPagar(db, socio, { id: c.id });
      expect(d.atual.versao).toBe(2);
      expect(d.situacao).toBe("a_aprovar");
    }
  });
});

describe("leves da conferência do PR 727", () => {
  it("N1: o nome do anexo cortado no limite não parte um emoji", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Nome comprido")));
    const nomeDoArquivo = `${"a".repeat(115)}😀bbb`;
    const a = await anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: Buffer.from(`%PDF-1.4\n% ${sufixo}\n`).toString("base64"), nome: nomeDoArquivo });
    expect(a.nome).toBe(`${"a".repeat(115)}😀.pdf`);
  });

  it("N2: dois lançamentos com os mesmos boletos em ordens diferentes (A,B e B,A) terminam sem se travar: um entra, o outro é recusado", { timeout: 60_000 }, async () => {
    const vence = (await sql<{ d: string }>`SELECT to_char(${hoje}::date + 30, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    const fator = (await sql<{ f: number }>`SELECT (${vence}::date - date '2025-02-22' + 1000)::int AS f`.execute(db)).rows[0]!.f;
    const linha = (valor: number) => {
      const livre = `${String(valor).padStart(10, "0")}${"5".repeat(15)}`;
      const f = String(fator).padStart(4, "0");
      const v = String(valor).padStart(10, "0");
      const c1 = `0019${livre.slice(0, 5)}`;
      const c2 = livre.slice(5, 15);
      const c3 = livre.slice(15, 25);
      return `${c1}${modulo10(c1)}${c2}${modulo10(c2)}${c3}${modulo10(c3)}${modulo11Banco(`0019${f}${v}${livre}`)}${f}${v}`;
    };
    const a = { vencimento: vence, valorCentavos: 11_111, linhaDigitavel: linha(11_111) };
    const b = { vencimento: vence, valorCentavos: 22_222, linhaDigitavel: linha(22_222) };
    const chaveDaTrava = (l: string) => `fin_conta_pagar_boleto:${socio.unidadeId}:${l}`;
    // Uma conexão segura as travas dos dois boletos até os dois lançamentos esperarem; ao soltar, cada um tenta a sua primeira.
    const resultados = await db.connection().execute(async (segura) => {
      await sql`BEGIN`.execute(segura);
      await sql`SELECT pg_advisory_xact_lock(hashtext(${chaveDaTrava(a.linhaDigitavel)})), pg_advisory_xact_lock(hashtext(${chaveDaTrava(b.linhaDigitavel)}))`.execute(segura);
      const envios = [lancarContaAPagar(db, socio, umaConta(nome("Boletos A,B"), { parcelas: [a, b] })), lancarContaAPagar(db, adm, umaConta(nome("Boletos B,A"), { parcelas: [b, a] }))].map((p) =>
        p.then(
          (c) => `ok ${c.id}`,
          (e: Error) => e.message,
        ),
      );
      for (let i = 0; i < 200; i++) {
        await sql`SELECT pg_stat_clear_snapshot()`.execute(segura);
        const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`.execute(segura)).rows[0]!.n;
        if (esperando >= 2) break;
        if (i === 199) throw new Error(`só ${esperando} dos 2 lançamentos chegaram à espera`);
        await new Promise((r) => setTimeout(r, 25));
      }
      await sql`COMMIT`.execute(segura);
      return Promise.all(envios);
    });
    expect(resultados.filter((x) => x.startsWith("ok "))).toHaveLength(1);
    expect(resultados.filter((x) => x.includes("Este boleto já está lançado na conta"))).toHaveLength(1);
    expect(resultados.join(" ")).not.toMatch(/deadlock/i);
  });
});

describe("revisão do PR 736", () => {
  it("L1: lendo a lista e a conta enquanto ela muda, \"aprovada\" só aparece na versão que foi aprovada", { timeout: 120_000 }, async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Lida enquanto muda")));
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    let parar = false;
    const erradas: string[] = [];
    let leituras = 0;
    const ler = async () => {
      while (!parar) {
        const l = (await listarContasAPagar(db, investidor)).contas.find((x) => x.id === c.id);
        if (l && l.situacao === "aprovada" && l.versao !== 1) erradas.push(`lista: versão ${l.versao} aprovada`);
        const d = await verContaAPagar(db, investidor, { id: c.id });
        if (d.situacao === "aprovada" && d.atual.versao !== 1) erradas.push(`detalhe: versão ${d.atual.versao} aprovada`);
        leituras++;
      }
    };
    const mudar = async () => {
      for (let v = 1; v <= 15; v++)
        await mudarContaAPagar(db, adm, { ...umaConta(c.atual.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 9_900 + v }] }), id: c.id, versao: v, motivo: `Mudança ${v}` });
      parar = true;
    };
    await Promise.all([ler(), ler(), ler(), mudar()]);
    expect(leituras).toBeGreaterThan(10);
    expect(erradas).toEqual([]);
    expect((await verContaAPagar(db, investidor, { id: c.id })).situacao).toBe("a_aprovar");
  });

  it("L2: quem gravou qualquer versão não aprova, mesmo que outra pessoa mexa depois só na descrição", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("R$ 10"), { parcelas: [{ vencimento: hoje, valorCentavos: 1_000 }] }));
    await mudarContaAPagar(db, socio, { ...umaConta(c.atual.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 900_000 }] }), id: c.id, versao: 1, motivo: "Valor certo" });
    const v3 = await mudarContaAPagar(db, financeiro, { ...umaConta(nome("Só a descrição"), { parcelas: [{ vencimento: hoje, valorCentavos: 900_000 }] }), id: c.id, versao: 2, motivo: "Descrição" });
    expect(v3.atual.versao).toBe(3);
    expect((await verContaAPagar(db, socio, { id: c.id })).podeAprovar).toBe(false);
    const recusa = await erroDe(aprovarContaAPagar(db, socio, { id: c.id, versao: 3 }));
    expect([recusa.codigo, recusa.message]).toEqual(["sem_permissao", "Quem lançou ou mudou a conta não a aprova: peça a outro sócio."]);
    expect((await aprovarContaAPagar(db, investidor, { id: c.id, versao: 3 })).situacao).toBe("aprovada");
  });

  it("L3 (caminho do domínio): a aprovação espera a mudança aberta noutra conexão e é recusada como \"a conta mudou\"", { timeout: 60_000 }, async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Mudança aberta")));
    const resultado = await db.connection().execute(async (outra) => {
      await sql`BEGIN`.execute(outra);
      const v = (
        await sql<{ id: string }>`INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
          VALUES (${c.id}, 2, ${energia}, ${c.atual.descricao}, ${`${hoje.slice(0, 7)}-01`}::date, 5000, 1, 'Mudança aberta', ${chave()}, ${adm.usuarioId}) RETURNING id`.execute(outra)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES (${v}, 1, ${hoje}::date, 5000)`.execute(outra);
      const aprovar = aprovarContaAPagar(db, socio, { id: c.id, versao: 1 }).then(
        () => "aprovou",
        (e: Error & { codigo?: string }) => `${e.codigo}: ${e.message}`,
      );
      let esperando = false;
      for (let i = 0; i < 200 && !esperando; i++) {
        await sql`SELECT pg_stat_clear_snapshot()`.execute(outra);
        esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`.execute(outra)).rows[0]!.n > 0;
        if (!esperando) await new Promise((r) => setTimeout(r, 25));
      }
      await sql`COMMIT`.execute(outra);
      return { esperando, r: await aprovar };
    });
    expect(resultado.esperando).toBe(true);
    expect(resultado.r).toBe("conflito: A conta mudou enquanto você olhava. Abra de novo para aprovar a versão que vale agora.");
    expect(await aprovacoes(c.id)).toBe(0);
  });

  it("L5: na auditoria da aprovação, o administrador (tem o financeiro, não a ação) vê os detalhes; o gerente não", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Auditoria da aprovação"), { parcelas: [{ vencimento: hoje, valorCentavos: 7_777 }] }));
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    const daAprovacao = (l: { acao: string; alvoId: string | null }) => l.acao === "financeiro.contas_pagar_aprovar" && l.alvoId === String(c.id);
    const doAdm = (await consultarAuditoria(db, adm, { acao: "financeiro.contas_pagar_aprovar", limite: 200 })).filter(daAprovacao);
    expect(doAdm).toHaveLength(1);
    expect(doAdm[0]!.detalhes).toMatchObject({ operacao: "aprovar_conta_a_pagar", versao: 1, valorCentavos: 7_777 });
    const doGerente = (await consultarAuditoria(db, await atorDoCargo(db, "gerente"), { acao: "financeiro.contas_pagar_aprovar", limite: 200 })).filter(daAprovacao);
    expect(doGerente).toHaveLength(1);
    expect(Object.keys(doGerente[0]!.detalhes as object).sort()).toEqual(["oculto", "operacao"]);
  });
});

