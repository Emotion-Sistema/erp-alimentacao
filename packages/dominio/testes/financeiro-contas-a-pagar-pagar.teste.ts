/**
 * Contas a pagar, pagar (baixa) (E30 PR 4; RC-15; decisão 0079; migração 0202), contra PostgreSQL real: só conta aprovada é
 * paga (conferido com a conta travada); pagamento parcial e o resto em aberto; juros, multa e desconto à parte; nunca passa do
 * que falta, também com dois pagamentos ao mesmo tempo; a chave do envio; versão vista desatualizada; conta com pagamento não
 * muda nem é cancelada (D20); estorno com motivo devolve a parcela; de onde saiu o dinheiro (banco, cofre, cartão da empresa,
 * ativa, da loja); o dia não é futuro; o comprovante; permissões e a auditoria sem os detalhes para quem não vê o financeiro.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  aprovarContaAPagar,
  arquivoDoComprovanteDaBaixa,
  cancelarContaAPagar,
  consultarAuditoria,
  estornarPagamentoDaConta,
  lancarContaAPagar,
  listarContasAPagar,
  mudarContaAPagar,
  pagarContaAPagar,
  salvarContaFinanceira,
  verContaAPagar,
  verPlanoDeContas,
  type Ator,
  type DetalheDaContaAPagar,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let investidor: Ator;
let adm: Ator;
let financeiro: Ator;
let hoje: string;
let energia: number;
let itau: number;
let cartao: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const chave = () => `teste-pg-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const baixas = async (contaId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_baixa WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.n;

/** Lança (o financeiro) e aprova (o sócio gerente) uma conta de duas parcelas de R$ 100,00 e R$ 50,00. */
async function contaAprovada(descricao = nome("A pagar")): Promise<DetalheDaContaAPagar> {
  const c = await lancarContaAPagar(db, financeiro, {
    chave: chave(),
    categoriaId: energia,
    descricao,
    competencia: hoje.slice(0, 7),
    parcelas: [
      { vencimento: hoje, valorCentavos: 10_000 },
      { vencimento: hoje, valorCentavos: 5_000 },
    ],
  });
  return aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
}
const pagamento = (c: { id: number; atual: { versao: number } }, extra: Record<string, unknown> = {}) => ({
  chave: chave(),
  id: c.id,
  versao: c.atual.versao,
  parcela: 1,
  contaFinanceiraId: itau,
  dia: hoje,
  valorCentavos: 10_000,
  ...extra,
});

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  investidor = await atorDoCargo(db, "dono");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.d;
  energia = (await verPlanoDeContas(db, socio)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const nova = async (campos: Record<string, unknown>) => (await salvarContaFinanceira(db, adm, campos)).contas.find((c) => c.nome === campos.nome)!.id;
  itau = await nova({ tipo: "banco", nome: nome("Itaú fictício"), instituicao: "Itaú" });
  // O cartão com os dias da fatura (E30 PR 6b: sem os dois dias, o cartão não é usado).
  cartao = await nova({ tipo: "cartao_credito", nome: nome("Cartão da empresa fictício"), diaFechamento: 5, diaVencimento: 12 });
});
afterAll(async () => {
  await db.destroy();
});

describe("pagar: permissões e aprovação", () => {
  it("quem não tem financeiro.gerenciar é recusado, com a recusa na auditoria; o comprovante só com financeiro.ver", { timeout: 90_000 }, async () => {
    const c = await contaAprovada();
    for (const cargo of ["gerente", "caixa", "supervisor", "contador", "atendente"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await erroDe(pagarContaAPagar(db, a, pagamento(c)))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(estornarPagamentoDaConta(db, a, { baixaId: 1, motivo: "Tentar" }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(arquivoDoComprovanteDaBaixa(db, a, "1"))).codigo, cargo).toBe("sem_permissao");
    }
    expect(await baixas(c.id)).toBe(0);
  });

  it("só conta aprovada é paga; conta mudada depois de aprovada volta a pedir aprovação", async () => {
    const c = await lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: energia, descricao: nome("Sem aprovação"), competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 10_000 }] });
    expect((await verContaAPagar(db, financeiro, { id: c.id })).podePagar).toBe(false);
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c)))).message).toBe("A conta ainda não foi aprovada: só conta aprovada é paga.");
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    await mudarContaAPagar(db, adm, { chave: chave(), id: c.id, versao: 1, motivo: "Subiu", categoriaId: energia, descricao: c.atual.descricao, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 12_000 }] });
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c)))).message).toContain("A conta mudou enquanto você olhava");
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento({ id: c.id, atual: { versao: 2 } })))).message).toContain("ainda não foi aprovada");
    expect(await baixas(c.id)).toBe(0);
  });
});

describe("pagar: parcial, juros, multa, desconto e o que falta", () => {
  it("parcial deixa \"paga em parte\"; o resto quita; nunca passa do que falta; a lista mostra o pago", async () => {
    const c = await contaAprovada();
    expect(c.podePagar).toBe(true);
    let d = await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 4_000 }));
    expect(d.situacao).toBe("paga_em_parte");
    expect(d.pagoPorParcela).toEqual([
      { numero: 1, valorCentavos: 10_000, pagoCentavos: 4_000, faltaCentavos: 6_000 },
      { numero: 2, valorCentavos: 5_000, pagoCentavos: 0, faltaCentavos: 5_000 },
    ]);
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 6_001 })))).message).toBe("O pagamento passa do que falta pagar desta parcela.");
    await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 6_000 }));
    d = await pagarContaAPagar(db, socio, pagamento(c, { parcela: 2, valorCentavos: 5_000, jurosCentavos: 150, multaCentavos: 100, descontoCentavos: 50 }));
    expect([d.situacao, d.podePagar, d.podeMudar]).toEqual(["paga", false, false]);
    expect(d.baixas[0]).toMatchObject({ parcela: 2, principalCentavos: 5_000, jurosCentavos: 150, multaCentavos: 100, descontoCentavos: 50, totalCentavos: 5_200, estorno: null });
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { parcela: 3 })))).message).toContain("Parcela não encontrada");
    const naLista = (await listarContasAPagar(db, financeiro, { situacao: "paga" })).contas.find((x) => x.id === c.id);
    expect(naLista).toMatchObject({ situacao: "paga", pagoCentavos: 15_000 });
  });

  it("recusa: desconto maior que o pago, centavos quebrados, dia que ainda não chegou (também no banco), conta de onde saiu desativada ou de outra loja", async () => {
    const c = await contaAprovada();
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 100, descontoCentavos: 101 })))).message).toContain("O desconto não passa");
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 10.5 })))).message).toContain("centavos");
    const amanha = (await sql<{ d: string }>`SELECT to_char(${hoje}::date + 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { dia: amanha })))).message).toContain("já passou");
    const parada = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: nome("Banco parado") })).contas.find((x) => x.nome.startsWith(`Banco parado ${sufixo}`))!.id;
    await salvarContaFinanceira(db, adm, { id: parada, ativa: false });
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { contaFinanceiraId: parada })))).message).toContain("Escolha uma conta ativa da loja");
    const outraLoja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja B")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const deFora = (await sql<{ id: number }>`INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES (${outraLoja}, 'banco', ${nome("Banco da loja B")}, ${adm.usuarioId}, ${adm.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { contaFinanceiraId: deFora })))).message).toContain("Escolha uma conta ativa da loja");
    expect(await baixas(c.id)).toBe(0);
  });

  it("D25: pago no cartão de crédito da empresa, a conta fica paga no dia", async () => {
    const c = await contaAprovada();
    await pagarContaAPagar(db, financeiro, pagamento(c, { contaFinanceiraId: cartao }));
    const d = await pagarContaAPagar(db, financeiro, pagamento(c, { parcela: 2, valorCentavos: 5_000, contaFinanceiraId: cartao }));
    expect(d.situacao).toBe("paga");
    expect(d.baixas.every((b) => b.contaFinanceiraId === cartao)).toBe(true);
  });
});

describe("pagar: chave do envio, corrida, mudar e cancelar, estorno", () => {
  it("o mesmo envio de novo não grava outra baixa; a mesma chave com outros dados é recusada (409)", async () => {
    const c = await contaAprovada();
    const envio = pagamento(c, { valorCentavos: 3_000 });
    await pagarContaAPagar(db, financeiro, envio);
    await pagarContaAPagar(db, financeiro, envio);
    expect(await baixas(c.id)).toBe(1);
    const outra = await erroDe(pagarContaAPagar(db, financeiro, { ...envio, valorCentavos: 3_001 }));
    expect([outra.codigo, outra.message]).toEqual(["conflito", "Este pagamento já foi gravado com outros dados. Abra a conta de novo."]);
  });

  it("dois pagamentos da parcela inteira ao mesmo tempo: só um entra (a conta travada)", { timeout: 60_000 }, async () => {
    const c = await contaAprovada();
    const resultados = await db.connection().execute(async (segura) => {
      await sql`BEGIN`.execute(segura);
      await sql`SELECT id FROM fin_conta_pagar WHERE id = ${c.id} FOR UPDATE`.execute(segura);
      const envios = [pagarContaAPagar(db, financeiro, pagamento(c)), pagarContaAPagar(db, socio, pagamento(c))].map((p) =>
        p.then(
          () => "pagou",
          (e: Error) => e.message,
        ),
      );
      for (let i = 0; i < 200; i++) {
        await sql`SELECT pg_stat_clear_snapshot()`.execute(segura);
        const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`.execute(segura)).rows[0]!.n;
        if (esperando >= 2) break;
        if (i === 199) throw new Error(`só ${esperando} dos 2 pagamentos chegaram à espera`);
        await new Promise((r) => setTimeout(r, 25));
      }
      await sql`COMMIT`.execute(segura);
      return Promise.all(envios);
    });
    expect(resultados.sort()).toEqual(["O pagamento passa do que falta pagar desta parcela.", "pagou"]);
    expect(await baixas(c.id)).toBe(1);
  });

  it("D20: com pagamento em vigor, a conta não muda nem é cancelada; estornado, muda (e volta a pedir aprovação)", async () => {
    const c = await contaAprovada();
    const d = await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 2_000 }));
    expect(d.podeMudar).toBe(false);
    const mudanca = { chave: chave(), id: c.id, versao: 1, motivo: "Errado", categoriaId: energia, descricao: c.atual.descricao, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 12_000 }] };
    expect((await erroDe(mudarContaAPagar(db, adm, mudanca))).message).toBe("A conta tem pagamento registrado: estorne o pagamento antes de mudar ou cancelar.");
    expect((await erroDe(cancelarContaAPagar(db, adm, { id: c.id, motivo: "Errado" }))).message).toContain("estorne o pagamento");
    // Estorno: com motivo; quem pagou pode estornar (D23); a parcela volta a ficar em aberto.
    const baixaId = d.baixas[0]!.id;
    expect((await erroDe(estornarPagamentoDaConta(db, financeiro, { baixaId, motivo: " " }))).codigo).toBe("dados_invalidos");
    const e = await estornarPagamentoDaConta(db, financeiro, { baixaId, motivo: "Pago na conta errada" });
    expect([e.situacao, e.baixas[0]!.estorno?.motivo, e.pagoPorParcela[0]!.pagoCentavos, e.podeMudar]).toEqual(["aprovada", "Pago na conta errada", 0, true]);
    expect((await estornarPagamentoDaConta(db, socio, { baixaId, motivo: "De novo" })).baixas[0]!.estorno?.motivo).toBe("Pago na conta errada");
    const v2 = await mudarContaAPagar(db, adm, { ...mudanca, chave: chave() });
    expect([v2.situacao, v2.atual.versao, v2.baixas]).toEqual(["a_aprovar", 2, [expect.objectContaining({ id: baixaId, versao: 1 })]]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar_baixa' AND alvo_id = ${String(baixaId)}`.execute(db)).rows[0]!.n).toBe(2);
    expect((await erroDe(estornarPagamentoDaConta(db, socio, { baixaId: 9_999_999_999, motivo: "Fantasma" }))).codigo).toBe("nao_encontrado");
  });

  it("cancelada não se paga", async () => {
    const c = await contaAprovada();
    await cancelarContaAPagar(db, adm, { id: c.id, motivo: "Em dobro" });
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c)))).message).toContain("cancelada");
  });
});

describe("pagar: comprovante e auditoria", () => {
  it("o comprovante (PDF) vai junto, se baixa como veio; de outra loja não; foto refeita em WebP", async () => {
    const c = await contaAprovada();
    const pdf = Buffer.from(`%PDF-1.4\n% comprovante fictício ${sufixo}\n`);
    const d = await pagarContaAPagar(db, financeiro, pagamento(c, { comprovante: { arquivo: pdf.toString("base64"), nome: "comprovante.html" } }));
    const b = d.baixas[0]!;
    expect(b.comprovante).toEqual({ tipo: "application/pdf", nome: "comprovante.pdf" });
    const arq = await arquivoDoComprovanteDaBaixa(db, socio, String(b.id));
    expect([arq.tipo, arq.nome, Buffer.compare(arq.conteudo, pdf)]).toEqual(["application/pdf", "comprovante.pdf", 0]);
    expect((await erroDe(arquivoDoComprovanteDaBaixa(db, socio, "abc"))).codigo).toBe("nao_encontrado");
    expect((await erroDe(pagarContaAPagar(db, financeiro, pagamento(c, { parcela: 2, valorCentavos: 5_000, comprovante: { arquivo: Buffer.from("<html>").toString("base64") } })))).message).toContain("Envie uma foto");
    // A baixa sem comprovante não ganha um depois (o banco recusa).
    const semComprovante = (await pagarContaAPagar(db, financeiro, pagamento(c, { parcela: 2, valorCentavos: 1_000 }))).baixas[0]!;
    await expect(
      sql`INSERT INTO fin_conta_pagar_baixa_comprovante (baixa_id, tipo, conteudo, sha256) VALUES (${semComprovante.id}, 'application/pdf', ${pdf}, ${"c".repeat(64)})`.execute(db),
    ).rejects.toThrow(/junto do pagamento/);
  });

  it("o gerente que não é sócio vê o registro do pagamento sem o valor; o sócio vê tudo", async () => {
    const c = await contaAprovada();
    const d = await pagarContaAPagar(db, investidor, pagamento(c, { valorCentavos: 7_654 }));
    const doPagamento = (l: { alvoTipo: string | null; alvoId: string | null }) => l.alvoTipo === "fin_conta_pagar_baixa" && l.alvoId === String(d.baixas[0]!.id);
    const doSocio = (await consultarAuditoria(db, socio, { usuarioId: investidor.usuarioId, limite: 200 })).filter(doPagamento);
    expect(doSocio[0]!.detalhes).toMatchObject({ operacao: "pagar_conta_a_pagar", principalCentavos: 7_654 });
    const doGerente = (await consultarAuditoria(db, await atorDoCargo(db, "gerente"), { usuarioId: investidor.usuarioId, limite: 200 })).filter(doPagamento);
    expect(doGerente).toHaveLength(1);
    expect(JSON.stringify(doGerente)).not.toMatch(/principalCentavos|totalCentavos/);
  });
});

describe("revisão do PR 740", () => {
  it("B1: estorna quem registrou o pagamento ou um sócio (e o programador); outra pessoa com financeiro.gerenciar é recusada, com registro", { timeout: 60_000 }, async () => {
    const c = await contaAprovada();
    const d = await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 1_000 }));
    const baixaId = d.baixas[0]!.id;
    // O administrador (tem financeiro.gerenciar, não é sócio nem registrou): recusado e na auditoria.
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${adm.usuarioId} AND resultado = 'recusado' AND alvo_tipo = 'fin_conta_pagar_baixa'`.execute(db)).rows[0]!.n;
    const recusa = await erroDe(estornarPagamentoDaConta(db, adm, { baixaId, motivo: "Não fui eu" }));
    expect([recusa.codigo, recusa.message]).toEqual(["sem_permissao", "Só quem registrou o pagamento, os sócios ou o programador estornam."]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${adm.usuarioId} AND resultado = 'recusado' AND alvo_tipo = 'fin_conta_pagar_baixa'`.execute(db)).rows[0]!.n).toBe(antes + 1);
    // Quem registrou passa.
    expect((await estornarPagamentoDaConta(db, financeiro, { baixaId, motivo: "Fui eu" })).baixas[0]!.estorno?.motivo).toBe("Fui eu");
    // Um sócio estorna o pagamento que outra pessoa registrou.
    const outro = (await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 1_000 }))).baixas[0]!.id;
    expect((await estornarPagamentoDaConta(db, investidor, { baixaId: outro, motivo: "Quem registrou saiu" })).baixas.find((b) => b.id === outro)!.estorno?.motivo).toBe("Quem registrou saiu");
  });

  it("L3: o estorno na auditoria traz o valor, a parcela e quem tinha registrado o pagamento", async () => {
    const c = await contaAprovada();
    const b = (await pagarContaAPagar(db, financeiro, pagamento(c, { parcela: 2, valorCentavos: 4_000, jurosCentavos: 10 }))).baixas[0]!;
    await estornarPagamentoDaConta(db, socio, { baixaId: b.id, motivo: "Conta errada" });
    const aud = (await sql<{ d: Record<string, unknown> }>`SELECT detalhes AS d FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar_baixa' AND alvo_id = ${String(b.id)} AND detalhes->>'operacao' = 'estornar_pagamento_da_conta'`.execute(db)).rows;
    expect(aud).toHaveLength(1);
    expect(aud[0]!.d).toMatchObject({ parcela: 2, principalCentavos: 4_000, jurosCentavos: 10, totalCentavos: 4_010, registradoPor: { id: financeiro.usuarioId }, motivo: "Conta errada" });
  });

  it("L4 (hipótese): desconto igual ao valor pago, total zero, é aceito", async () => {
    const c = await contaAprovada();
    const d = await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 500, descontoCentavos: 500 }));
    expect(d.baixas[0]).toMatchObject({ principalCentavos: 500, descontoCentavos: 500, totalCentavos: 0 });
  });

  it("L5: o reenvio de um pagamento já estornado (mesma chave) devolve a situação de agora com o aviso", async () => {
    const c = await contaAprovada();
    const envio = pagamento(c, { valorCentavos: 2_500 });
    const d = await pagarContaAPagar(db, financeiro, envio);
    await estornarPagamentoDaConta(db, financeiro, { baixaId: d.baixas[0]!.id, motivo: "Errado" });
    const reenvio = await pagarContaAPagar(db, financeiro, envio);
    expect(reenvio.situacao).toBe("aprovada");
    expect(reenvio.aviso).toContain("Este pagamento foi estornado");
    expect(await baixas(c.id)).toBe(1);
    expect((await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 100 }))).aviso).toBeUndefined();
  });

  it("L1: a lista separa a situação antes do limite; com limite pequeno, a conta em aberto não some atrás das pagas", { timeout: 60_000 }, async () => {
    const aberta = await contaAprovada(nome("Aberta antiga"));
    // Três contas pagas mais novas que a aberta.
    for (let i = 0; i < 3; i++) {
      const c = await contaAprovada();
      await pagarContaAPagar(db, financeiro, pagamento(c));
      await pagarContaAPagar(db, financeiro, pagamento(c, { parcela: 2, valorCentavos: 5_000 }));
    }
    const emAberto = await listarContasAPagar(db, financeiro, { situacao: "em_aberto", limite: "1" });
    expect(emAberto.contas.map((x) => x.id)).toEqual([expect.any(Number)]);
    expect(emAberto.contas[0]!.situacao).not.toBe("paga");
    const aprovadas = await listarContasAPagar(db, financeiro, { situacao: "aprovada", limite: "500" });
    expect(aprovadas.contas.some((x) => x.id === aberta.id)).toBe(true);
    const pagas = await listarContasAPagar(db, financeiro, { situacao: "paga", limite: "3" });
    expect(pagas.contas).toHaveLength(3);
    expect(pagas.contas.every((x) => x.situacao === "paga")).toBe(true);
  });

  it("L2: outra loja não paga, não estorna e não baixa o comprovante de uma conta desta", { timeout: 60_000 }, async () => {
    const c = await contaAprovada();
    const pdf = Buffer.from(`%PDF-1.4\n% L2 ${sufixo}\n`);
    const b = (await pagarContaAPagar(db, financeiro, pagamento(c, { valorCentavos: 1_000, comprovante: { arquivo: pdf.toString("base64") } }))).baixas[0]!;
    // Um sócio só da outra loja (cargo vigente lá).
    const outraLoja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja L2")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const deFora = { ...investidor, unidadeId: outraLoja };
    expect((await erroDe(pagarContaAPagar(db, deFora, pagamento(c, { valorCentavos: 1_000 })))).codigo).toBe("nao_encontrado");
    expect((await erroDe(estornarPagamentoDaConta(db, deFora, { baixaId: b.id, motivo: "De fora" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(arquivoDoComprovanteDaBaixa(db, deFora, String(b.id)))).codigo).toBe("nao_encontrado");
    // Nada gravado: nem outro pagamento, nem o estorno.
    expect(await baixas(c.id)).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_baixa_estorno WHERE baixa_id = ${b.id}`.execute(db)).rows[0]!.n).toBe(0);
  });
});

