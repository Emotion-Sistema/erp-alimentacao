/**
 * O movimento dos sócios (E30 PR 9; decisão 0079, H19 com as respostas R6 e R9), contra PostgreSQL real e só com dados
 * fictícios, com a gestão no papel de verdade (`erp_app`): só os sócios (e o programador) veem e lançam; o administrador, o
 * financeiro e o gerente não; o mesmo envio devolve o mesmo; retirada e pró-labore saem de uma conta; o aporte entra numa
 * conta ou pagou uma conta a pagar; o dia não é futuro; o sócio é sócio; o estorno com motivo, uma vez; os totais sem os
 * estornados; a auditoria sem os detalhes para quem não é sócio.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  avisarVencimentosDasContasAPagar,
  listarContasAPagar,
  naVisaoDaContaAPagar,
  verContaAPagar,
  aprovarContaAPagar,
  estornarMovimentoDoSocio,
  pagarContaAPagar,
  lancarContaAPagar,
  lancarMovimentoDoSocio,
  salvarContaFinanceira,
  verMovimentoDosSocios,
  verPlanoDeContas,
  naVisaoDoMovimento,
  totaisPorTipo,
  TIPOS_DE_MOVIMENTO_DO_SOCIO,
  VISOES_DO_MOVIMENTO_DOS_SOCIOS,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import { atorDoCargo, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";

let db: Banco;
let app: Banco;
let dono: Ator;
let socio: Ator;
let adm: Ator;
let financeiro: Ator;
let gerente: Ator;
let programador: Ator;
let banco: number;
let hoje: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const chave = () => `teste-socio-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const movimento = (extra: Record<string, unknown> = {}) => ({ chave: chave(), socioId: dono.usuarioId, tipo: "aporte", valorCentavos: 500_000, dia: hoje, contaFinanceiraId: banco, descricao: "Aporte para o capital de giro", ...extra });

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  app = await bancoDoPapel(db, "erp_app");
  dono = await atorDoCargo(db, "dono");
  socio = await atorDoCargo(db, "gerente_geral");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  gerente = await atorDoCargo(db, "gerente");
  programador = await atorDoCargo(db, "programador");
  const nome = `Banco sócios ${sufixo}`;
  banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome })).contas.find((c) => c.nome === nome)!.id;
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.d;
});
afterAll(async () => {
  await app.destroy();
  await db.destroy();
});

describe("o movimento dos sócios (H19; resposta R6: só os sócios)", () => {
  it("os sócios e o programador lançam e veem; o administrador, o financeiro e o gerente, não", { timeout: 60_000 }, async () => {
    const m = await lancarMovimentoDoSocio(app, socio, movimento());
    expect(m).toMatchObject({ socioId: dono.usuarioId, tipo: "aporte", valorCentavos: 500_000, dia: hoje, contaFinanceiraId: banco, estorno: null });
    expect((await lancarMovimentoDoSocio(app, programador, movimento({ tipo: "pro_labore", socioId: socio.usuarioId, valorCentavos: 300_000, descricao: "Pró-labore do mês" }))).tipo).toBe("pro_labore");
    expect((await verMovimentoDosSocios(app, dono)).movimentos.some((x) => x.id === m.id)).toBe(true);
    for (const quem of [adm, financeiro, gerente]) {
      expect((await erroDe(verMovimentoDosSocios(app, quem))).codigo).toBe("sem_permissao");
      expect((await erroDe(lancarMovimentoDoSocio(app, quem, movimento()))).codigo).toBe("sem_permissao");
      expect((await erroDe(estornarMovimentoDoSocio(app, quem, { id: m.id, motivo: "Lançado errado" }))).codigo).toBe("sem_permissao");
    }
  });

  it("o mesmo envio devolve o mesmo; com outros dados, 409 ja_gravado", { timeout: 60_000 }, async () => {
    const dados = movimento({ tipo: "retirada", valorCentavos: 100_000, descricao: "Retirada de dezembro" });
    const a = await lancarMovimentoDoSocio(app, dono, dados);
    expect((await lancarMovimentoDoSocio(app, dono, dados)).id).toBe(a.id);
    const outro = await erroDe(lancarMovimentoDoSocio(app, dono, { ...dados, valorCentavos: 1 }));
    expect(outro.codigo).toBe("conflito");
    expect(outro.dados).toMatchObject({ codigo: "ja_gravado" });
  });

  it("retirada e pró-labore saem de uma conta; o aporte entra numa conta ou pagou uma conta a pagar; o dia não é futuro; o sócio é sócio", { timeout: 60_000 }, async () => {
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, movimento({ tipo: "retirada", contaFinanceiraId: null })))).message).toContain("de onde o dinheiro saiu");
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, movimento({ contaFinanceiraId: null })))).message).toContain("conta em que o dinheiro entrou");
    const amanha = new Date(Date.parse(`${hoje}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, movimento({ dia: amanha })))).message).toContain("depois de hoje");
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, movimento({ socioId: adm.usuarioId })))).message).toContain("sócio da loja");
    // O aporte que pagou uma conta a pagar (a compra paga com o dinheiro do sócio investidor, R9), sem conta do financeiro.
    const plano = await verPlanoDeContas(db, adm);
    const categoria = plano.grupos.flatMap((g) => g.categorias).find((c) => c.tipo === "custo" && c.ativa)!.id;
    const conta = await lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: categoria, descricao: "Compra no mercado", competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 12_345 }] });
    const aporte = await lancarMovimentoDoSocio(app, dono, movimento({ contaFinanceiraId: null, contaPagarId: conta.id, valorCentavos: 12_345, descricao: "Compra paga pelo sócio investidor" }));
    expect(aporte).toMatchObject({ contaFinanceiraId: null, contaPagarId: conta.id });
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, movimento({ tipo: "retirada", contaPagarId: conta.id })))).message).toContain("Só o aporte");
  });

  it("o estorno com motivo, uma vez; os totais do período sem os estornados", { timeout: 60_000 }, async () => {
    const m = await lancarMovimentoDoSocio(app, socio, movimento({ socioId: socio.usuarioId, tipo: "retirada", valorCentavos: 77_700, descricao: "Retirada que vai ser estornada" }));
    const antes = (await verMovimentoDosSocios(app, dono)).totais.find((t) => t.socioId === socio.usuarioId)!.retiradaCentavos;
    const e = await estornarMovimentoDoSocio(app, dono, { id: m.id, motivo: "Lançada em dobro" });
    expect(e.estorno).toMatchObject({ motivo: "Lançada em dobro" });
    expect((await estornarMovimentoDoSocio(app, socio, { id: m.id, motivo: "De novo" })).estorno!.motivo).toBe("Lançada em dobro");
    const depois = (await verMovimentoDosSocios(app, dono)).totais.find((t) => t.socioId === socio.usuarioId)!.retiradaCentavos;
    expect(antes - depois).toBe(77_700);
    expect((await erroDe(verMovimentoDosSocios(app, dono, { de: hoje, ate: "2020-01-01" }))).codigo).toBe("dados_invalidos");
  });

  it("as visões da tela (PR 9b) e os totais por tipo batem com o que o banco somou", { timeout: 60_000 }, async () => {
    const vivo = await lancarMovimentoDoSocio(app, dono, movimento({ tipo: "pro_labore", valorCentavos: 12_345, descricao: "Pró-labore das visões" }));
    const morto = await lancarMovimentoDoSocio(app, dono, movimento({ tipo: "pro_labore", valorCentavos: 54_321, descricao: "Pró-labore estornado das visões" }));
    await estornarMovimentoDoSocio(app, dono, { id: morto.id, motivo: "Lançado errado" });
    const lido = await verMovimentoDosSocios(app, dono);
    const v = (m: { id: number }) => lido.movimentos.find((x) => x.id === m.id)!;
    expect(VISOES_DO_MOVIMENTO_DOS_SOCIOS.filter((visao) => naVisaoDoMovimento(v(vivo), visao))).toEqual(["todos", "pro_labore"]);
    expect(VISOES_DO_MOVIMENTO_DOS_SOCIOS.filter((visao) => naVisaoDoMovimento(v(morto), visao))).toEqual(["todos", "estornados"]);
    // A linha "Total" da tela (por tipo) é a soma dos em vigor da lista, a mesma que o banco fez por sócio.
    const porTipo = totaisPorTipo(lido.totais);
    for (const tipo of TIPOS_DE_MOVIMENTO_DO_SOCIO)
      expect(porTipo[tipo], tipo).toBe(lido.movimentos.filter((m) => naVisaoDoMovimento(m, tipo)).reduce((t, m) => t + m.valorCentavos, 0));
  });

  it("a auditoria do movimento: com os detalhes só para os sócios", { timeout: 60_000 }, async () => {
    const m = await lancarMovimentoDoSocio(app, dono, movimento({ descricao: "Aporte auditado" }));
    const aud = (await sql<{ acao: string; alvo: string; op: string }>`SELECT acao, alvo_tipo AS alvo, detalhes->>'operacao' AS op FROM auditoria WHERE alvo_tipo = 'fin_socio_movimento' AND alvo_id = ${String(m.id)}`.execute(db)).rows;
    expect(aud).toEqual([{ acao: "financeiro.socios", alvo: "fin_socio_movimento", op: "lancar_movimento_do_socio" }]);
    const { ehDeAcaoFinanceira } = await import("../src/consultas");
    expect(ehDeAcaoFinanceira({ acao: "financeiro.socios", resultado: "permitido" })).toBe(true);
  });
});

describe("o aporte que paga uma conta a pagar (resposta R9): nunca em dobro", () => {
  async function contaNova(valor = 20_000) {
    const plano = await verPlanoDeContas(db, adm);
    const categoria = plano.grupos.flatMap((g) => g.categorias).find((c) => c.tipo === "custo" && c.ativa)!.id;
    return lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: categoria, descricao: `Compra no mercado ${++n}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: valor }] });
  }
  const aporteDa = (contaId: number, extra: Record<string, unknown> = {}) => movimento({ contaFinanceiraId: null, contaPagarId: contaId, valorCentavos: 20_000, descricao: "Compra paga pelo sócio investidor", ...extra });

  it("a mesma conta duas vezes: recusada; com o estorno, pode de novo; dois ao mesmo tempo, um só; nunca acima do valor", { timeout: 60_000 }, async () => {
    const conta = await contaNova();
    const a = await lancarMovimentoDoSocio(app, dono, aporteDa(conta.id));
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, aporteDa(conta.id)))).message).toContain("já foi paga por um aporte do sócio");
    await estornarMovimentoDoSocio(app, dono, { id: a.id, motivo: "Foi o outro sócio que pagou" });
    const b = await lancarMovimentoDoSocio(app, socio, aporteDa(conta.id, { socioId: socio.usuarioId }));
    expect(b.contaPagarId).toBe(conta.id);
    // Dois ao mesmo tempo para outra conta: um só entra.
    const outra = await contaNova();
    const r = await Promise.allSettled([lancarMovimentoDoSocio(app, dono, aporteDa(outra.id)), lancarMovimentoDoSocio(app, socio, aporteDa(outra.id))]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_socio_movimento WHERE conta_pagar_id = ${outra.id}`.execute(db)).rows[0]!.n).toBe(1);
    // Diferente do valor da conta (acima ou abaixo): recusado (revisão do PR 775, B2).
    const terceira = await contaNova(5_000);
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, aporteDa(terceira.id, { valorCentavos: 5_001 })))).message).toContain("igual ao valor da conta");
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, aporteDa(terceira.id, { valorCentavos: 4_999 })))).message).toContain("igual ao valor da conta");
    // Conta do banco e conta a pagar ao mesmo tempo: recusado (L4).
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, aporteDa(terceira.id, { valorCentavos: 5_000, contaFinanceiraId: banco })))).message).toContain("um caminho só");
  });

  it("a conta já paga pela empresa não recebe aporte; a conta paga pelo sócio não recebe pagamento (até o estorno do aporte)", { timeout: 60_000 }, async () => {
    const nome = `Banco pagamento ${++n}`;
    const conta = await contaNova();
    await aprovarContaAPagar(db, socio, { id: conta.id, versao: 1 });
    // A conta paga pelo sócio: o pagamento pela empresa é recusado.
    const a = await lancarMovimentoDoSocio(app, dono, aporteDa(conta.id));
    const pagar = () => pagarContaAPagar(db, financeiro, { chave: chave(), id: conta.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 20_000 });
    expect((await erroDe(pagar())).message).toContain("já foi paga com o dinheiro do sócio");
    // Estornado o aporte, a empresa paga; depois disso, o aporte é recusado.
    await estornarMovimentoDoSocio(app, dono, { id: a.id, motivo: "A empresa vai pagar" });
    expect((await pagar()).situacao).toBe("paga");
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, aporteDa(conta.id)))).message).toContain("já tem pagamento registrado");
    expect(nome).toContain("Banco");
  });
});

describe("a conta paga pelo sócio não parece devida (D58)", () => {
  async function contaQueVence(vencimento: string) {
    const plano = await verPlanoDeContas(db, adm);
    const categoria = plano.grupos.flatMap((g) => g.categorias).find((c) => c.tipo === "custo" && c.ativa)!.id;
    return lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: categoria, descricao: `Compra vencendo ${++n}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento, valorCentavos: 9_000 }] });
  }
  const aporte = (contaId: number) => movimento({ contaFinanceiraId: null, contaPagarId: contaId, valorCentavos: 9_000, descricao: "Compra paga pelo sócio investidor" });

  it("o aviso de vencimento não avisa a conta paga pelo sócio; o aviso aberto se resolve sozinho quando o aporte entra", { timeout: 60_000 }, async () => {
    const worker = await bancoDoPapel(db, "erp_worker");
    try {
      const paga = await contaQueVence(hoje);
      await lancarMovimentoDoSocio(app, dono, aporte(paga.id));
      const aberta = await contaQueVence(hoje);
      await avisarVencimentosDasContasAPagar(worker);
      const avisos = async (contaId: number) =>
        (await sql<{ resolvido: Date | null }>`SELECT ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM fin_conta_pagar_aviso x JOIN aviso a ON a.id = x.aviso_id WHERE x.conta_id = ${contaId}`.execute(db)).rows;
      expect(await avisos(paga.id)).toEqual([]);
      expect(await avisos(aberta.id)).toHaveLength(1);
      expect((await avisos(aberta.id))[0]!.resolvido).toBeNull();
      const m = await lancarMovimentoDoSocio(app, dono, aporte(aberta.id));
      expect((await avisos(aberta.id))[0]!.resolvido).toBeInstanceOf(Date);
      // Estornado o aporte, a conta volta a ser devida.
      await estornarMovimentoDoSocio(app, dono, { id: m.id, motivo: "Foi lançado na conta errada" });
      expect((await avisos(aberta.id))[0]!.resolvido).toBeNull();
    } finally {
      await worker.destroy();
    }
  });

  // D58 fechada pelo PR 6b: o aporte grava o pagamento pelo sócio na própria conta, e ela aparece PAGA (não mais "aguardando o
  // registro"): fora de "a pagar", atrasadas, hoje e semana; o pagamento mostra o dinheiro do sócio e não se estorna sozinho.
  it("a lista e a gaveta mostram \"Paga pelo sócio\": a conta está paga, com o pagamento pelo sócio (D58 fechada pelo PR 6b)", { timeout: 60_000 }, async () => {
    const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const conta = await contaQueVence(ontem);
    await lancarMovimentoDoSocio(app, dono, aporte(conta.id));
    expect((await listarContasAPagar(db, financeiro, { situacao: "em_aberto", limite: "500" })).contas.some((c) => c.id === conta.id)).toBe(false);
    const linha = (await listarContasAPagar(db, financeiro, { situacao: "paga", limite: "500" })).contas.find((c) => c.id === conta.id)!;
    expect(linha.situacao).toBe("paga");
    expect(linha.faltaCentavos).toBe(0);
    expect(linha.pagaPeloSocio).toEqual({ socio: dono.nome, dia: hoje });
    for (const v of ["a_pagar", "atrasadas", "hoje", "semana"] as const) expect(naVisaoDaContaAPagar(linha, v, hoje), v).toBe(false);
    expect(naVisaoDaContaAPagar(linha, "pagas", hoje)).toBe(true);
    const det = await verContaAPagar(db, financeiro, { id: conta.id });
    expect(det.situacao).toBe("paga");
    expect(det.pagaPeloSocio).toEqual({ socio: dono.nome, dia: hoje });
    expect(det.baixas).toHaveLength(1);
    expect(det.baixas[0]).toMatchObject({ contaFinanceiraId: null, socio: dono.nome, naEntrada: false, dia: hoje, podeEstornar: false, estorno: null });
    expect(det.baixas[0]!.contaFinanceira).toBe(`Dinheiro do sócio ${dono.nome}`);
    const { textoDaPagaPeloSocio } = await import("../src/financeiro-contas-a-pagar-comum");
    expect(textoDaPagaPeloSocio(det.pagaPeloSocio!)).toBe(`Paga pelo sócio ${dono.nome} em ${hoje.split("-").reverse().join("/")} (aporte do sócio).`);
  });
});

/** Pausa forçada (só no teste): o cancelamento DESTA conta segura a trava 1,5 s antes de confirmar (2ª rodada do PR 775, B1). */
async function comPausaNoCancelamento<T>(dbDono: Banco, contaId: number, corpo: () => Promise<T>): Promise<T> {
  const nome = `teste_pausa_cancelamento_${contaId}`;
  await sql.raw(`CREATE FUNCTION ${nome}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.conta_id = ${contaId} THEN PERFORM pg_sleep(1.5); END IF; RETURN NEW; END $f$;
    CREATE TRIGGER ${nome} AFTER INSERT ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION ${nome}();`).execute(dbDono);
  try {
    return await corpo();
  } finally {
    await sql.raw(`DROP TRIGGER ${nome} ON fin_conta_pagar_cancelamento; DROP FUNCTION ${nome}();`).execute(dbDono);
  }
}
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("o aporte em vigor conta como pagamento (revisão do PR 775, B1, L2 e L3)", () => {
  async function contaAprovada(valor = 7_000) {
    const plano = await verPlanoDeContas(db, adm);
    const categoria = plano.grupos.flatMap((g) => g.categorias).find((c) => c.tipo === "custo" && c.ativa)!.id;
    const c = await lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: categoria, descricao: `Compra aprovada ${++n}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: valor }] });
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    return c;
  }
  const aporteDa = (contaId: number, valor = 7_000) => movimento({ contaFinanceiraId: null, contaPagarId: contaId, valorCentavos: valor, descricao: "Compra paga pelo sócio investidor" });

  it("a conta paga pelo sócio não muda nem é cancelada até o estorno; podePagar e podeMudar ficam falsos", { timeout: 60_000 }, async () => {
    const { cancelarContaAPagar, mudarContaAPagar } = await import("../src/index");
    const c = await contaAprovada();
    const m = await lancarMovimentoDoSocio(app, dono, aporteDa(c.id));
    const det = await verContaAPagar(db, financeiro, { id: c.id });
    expect(det.podePagar).toBe(false);
    expect(det.podeMudar).toBe(false);
    expect((await erroDe(cancelarContaAPagar(db, financeiro, { id: c.id, motivo: "Não era desta loja" }))).message).toContain("peça a um sócio para estornar o aporte");
    const a = det.atual;
    const mudar = () => mudarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, motivo: "Valor certo", categoriaId: a.categoriaId, descricao: a.descricao, competencia: a.competencia, fornecedorId: a.fornecedorId, parcelas: [{ vencimento: hoje, valorCentavos: 90_000 }] });
    expect((await erroDe(mudar())).message).toContain("peça a um sócio para estornar o aporte");
    await estornarMovimentoDoSocio(app, dono, { id: m.id, motivo: "Lançado na conta errada" });
    expect((await mudar()).atual.valorCentavos).toBe(90_000);
  });

  it("o aporte enquanto a conta é cancelada à mão (pausa forçada no meio): o aporte vê o cancelamento e é recusado", { timeout: 60_000 }, async () => {
    const { cancelarContaAPagar } = await import("../src/index");
    const c = await contaAprovada(7_100);
    const [cancelou, aportou] = await comPausaNoCancelamento(db, c.id, async () => {
      const cancelar = cancelarContaAPagar(app, financeiro, { id: c.id, motivo: "Não era desta loja" });
      await esperar(400);
      const aporte = lancarMovimentoDoSocio(app, dono, aporteDa(c.id, 7_100));
      return Promise.allSettled([cancelar, aporte]);
    });
    expect(cancelou.status).toBe("fulfilled");
    expect(aportou.status).toBe("rejected");
    expect(String((aportou as PromiseRejectedResult).reason.message)).toContain("cancelada");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_socio_movimento WHERE conta_pagar_id = ${c.id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("o aporte e o pagamento da mesma conta ao mesmo tempo, 40 rodadas: um só entra, sem impasse (40P01)", { timeout: 240_000 }, async () => {
    let impasses = 0;
    for (let i = 0; i < 40; i++) {
      const c = await contaAprovada(3_000 + i);
      const r = await Promise.allSettled([
        lancarMovimentoDoSocio(app, dono, aporteDa(c.id, 3_000 + i)),
        pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 3_000 + i }),
      ]);
      impasses += r.filter((x) => x.status === "rejected" && /deadlock|40P01|impasse/i.test(String((x.reason as Error).message ?? x.reason))).length;
      expect(r.filter((x) => x.status === "fulfilled"), `rodada ${i}`).toHaveLength(1);
    }
    expect(impasses).toBe(0);
  });
});

