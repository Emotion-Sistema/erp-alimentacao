/**
 * Contas a pagar, lançar (E30 PR 2; RC-15; decisão 0079; migração 0197), contra PostgreSQL real: lançar com parcelas (a soma
 * é o valor), categoria e fornecedor conferidos, boleto conferido e batendo com a parcela; o mesmo envio (chave) nunca grava
 * duas vezes, também três ao mesmo tempo; mudar só com versão nova, motivo e a versão que a pessoa via (duas mudanças ao
 * mesmo tempo: uma passa, a outra é recusada); cancelar com motivo, uma vez; anexos (foto refeita em WebP, PDF como veio,
 * até 5, sem repetir); permissões cargo por cargo com a recusa na auditoria; a auditoria sem os detalhes para quem não vê
 * o financeiro. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  anexarNaContaAPagar,
  arquivoDoAnexoDaConta,
  cancelarContaAPagar,
  conferirBoleto,
  consultarAuditoria,
  lancarContaAPagar,
  listarContasAPagar,
  modulo10,
  modulo11Banco,
  mudarContaAPagar,
  pode,
  salvarCategoriaDoPlano,
  salvarFornecedor,
  verContaAPagar,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let adm: Ator;
let financeiro: Ator;
let programador: Ator;
let hoje: string;
let energia: number;
let fornecedor: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const chave = () => `teste-cp-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const somarDias = async (dias: number) => (await sql<{ d: string }>`SELECT to_char(${hoje}::date + ${dias}::int, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
const contasComDescricao = async (descricao: string) =>
  (await sql<{ n: number }>`SELECT count(DISTINCT conta_id)::int AS n FROM fin_conta_pagar_versao WHERE descricao = ${descricao}`.execute(db)).rows[0]!.n;

/** Uma conta simples de uma parcela. */
const umaConta = (descricao: string, extra: Record<string, unknown> = {}) => ({
  chave: chave(),
  categoriaId: energia,
  descricao,
  competencia: hoje.slice(0, 7),
  parcelas: [{ vencimento: hoje, valorCentavos: 15_090 }],
  ...extra,
});

/** Linha de boleto de banco inventada, com os dígitos do padrão (boleto.teste.ts confere o leitor). */
function linhaDeBanco(fator: number, valor: number): string {
  const livre = "9876543210987654321098765";
  const f = String(fator).padStart(4, "0");
  const v = String(valor).padStart(10, "0");
  const c1 = `0019${livre.slice(0, 5)}`;
  const c2 = livre.slice(5, 15);
  const c3 = livre.slice(15, 25);
  return `${c1}${modulo10(c1)}${c2}${modulo10(c2)}${c3}${modulo10(c3)}${modulo11Banco(`0019${f}${v}${livre}`)}${f}${v}`;
}
const fatorDe = async (dia: string) => (await sql<{ f: number }>`SELECT (${dia}::date - date '2025-02-22' + 1000)::int AS f`.execute(db)).rows[0]!.f;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  programador = await atorDoCargo(db, "programador");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.d;
  const plano = await verPlanoDeContas(db, socio);
  energia = plano.grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  fornecedor = (await salvarFornecedor(db, await atorDoCargo(db, "gerente"), { nome: nome("Companhia de energia fictícia") })).id;
});
afterAll(async () => {
  await db.destroy();
});

describe("permissões (RC-12, decisão 0041): caixa e gerente que não é sócio não entram nas contas a pagar", () => {
  it("quem não tem financeiro.ver nem financeiro.gerenciar é recusado em tudo, e a recusa fica na auditoria", { timeout: 90_000 }, async () => {
    for (const cargo of ["gerente", "caixa", "supervisor", "atendente", "contador", "cozinheira", "motoboy"]) {
      const a = await atorDoCargo(db, cargo);
      const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND resultado = 'recusado' AND alvo_tipo LIKE 'fin_conta_pagar%'`.execute(db)).rows[0]!.n;
      expect((await erroDe(listarContasAPagar(db, a))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(verContaAPagar(db, a, { id: 1 }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(lancarContaAPagar(db, a, umaConta(nome("Intrusa"))))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(mudarContaAPagar(db, a, {}))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(cancelarContaAPagar(db, a, {}))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(anexarNaContaAPagar(db, a, {}))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(arquivoDoAnexoDaConta(db, a, "1"))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(conferirBoleto(db, a, { linha: "1" }))).codigo, cargo).toBe("sem_permissao");
      const depois = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND resultado = 'recusado' AND alvo_tipo LIKE 'fin_conta_pagar%'`.execute(db)).rows[0]!.n;
      expect(depois, cargo).toBe(antes + 8);
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_versao WHERE descricao LIKE ${`Intrusa ${sufixo}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("os sócios, o administrador, o financeiro e o programador lançam e veem", { timeout: 90_000 }, async () => {
    for (const a of [socio, await atorDoCargo(db, "dono"), adm, financeiro, programador]) {
      const c = await lancarContaAPagar(db, a, umaConta(nome("Conta de")));
      expect(c.situacao).toBe("a_aprovar");
      expect(c.podeMudar).toBe(true);
      expect((await verContaAPagar(db, a, { id: c.id })).atual.descricao).toBe(c.atual.descricao);
    }
  });
});

describe("lançar", () => {
  it("com parcelas: o valor é a soma; fornecedor, categoria, grupo, competência e autor", async () => {
    const descricao = nome("Energia de dezembro");
    const d2 = await somarDias(30);
    const d3 = await somarDias(60);
    const c = await lancarContaAPagar(db, financeiro, {
      ...umaConta(descricao),
      fornecedorId: fornecedor,
      parcelas: [
        { vencimento: hoje, valorCentavos: 10_000 },
        { vencimento: d2, valorCentavos: 10_000 },
        { vencimento: d3, valorCentavos: 10_001 },
      ],
    });
    expect(c.atual).toMatchObject({ versao: 1, fornecedorId: fornecedor, categoria: "Energia", grupo: "Ocupação", descricao, competencia: hoje.slice(0, 7), valorCentavos: 30_001, motivo: null });
    expect(c.atual.parcelas.map((p) => [p.numero, p.vencimento, p.valorCentavos])).toEqual([
      [1, hoje, 10_000],
      [2, d2, 10_000],
      [3, d3, 10_001],
    ]);
    expect(c.anteriores).toEqual([]);
    const aud = (await sql<{ d: { operacao: string; valorCentavos: number } }>`SELECT detalhes AS d FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(c.id)}`.execute(db)).rows;
    expect(aud.map((l) => [l.d.operacao, l.d.valorCentavos])).toEqual([["lancar_conta_a_pagar", 30_001]]);
    const lista = await listarContasAPagar(db, financeiro, { situacao: "a_aprovar" });
    expect(lista.contas.find((x) => x.id === c.id)).toMatchObject({ valorCentavos: 30_001, parcelas: 3, primeiroVencimento: hoje, fornecedor: expect.stringContaining("energia") });
  });

  it("recusa: grupo, receita, sócios, categoria desativada, fornecedor desativado, datas, ordem, centavos quebrados", async () => {
    const plano = await verPlanoDeContas(db, socio);
    const cat = (chaveDaCategoria: string) => plano.grupos.flatMap((g) => [g, ...g.categorias]).find((c) => c.chave === chaveDaCategoria)!.id;
    const recusa = async (extra: Record<string, unknown>) => (await erroDe(lancarContaAPagar(db, socio, umaConta(nome("Recusa"), extra)))).message;
    expect(await recusa({ categoriaId: cat("ocupacao") })).toContain("não um grupo");
    expect(await recusa({ categoriaId: cat("receitas.outras") })).toContain("custo, despesa ou investimento");
    expect(await recusa({ categoriaId: cat("socios.retiradas") })).toContain("custo, despesa ou investimento");
    const grupo = (await salvarCategoriaDoPlano(db, socio, { tipo: "despesa", nome: nome("Grupo velho") })).grupos.find((g) => g.nome.startsWith(`Grupo velho ${sufixo}`))!;
    const velha = (await salvarCategoriaDoPlano(db, socio, { grupoId: grupo.id, nome: nome("Velha") })).grupos.find((g) => g.id === grupo.id)!.categorias[0]!;
    await salvarCategoriaDoPlano(db, socio, { id: velha.id, ativa: false });
    expect(await recusa({ categoriaId: velha.id })).toContain("categoria ativa");
    const gerente = await atorDoCargo(db, "gerente");
    const parado = (await salvarFornecedor(db, gerente, { nome: nome("Fornecedor parado") })).id;
    await salvarFornecedor(db, gerente, { id: parado, nome: nome("Fornecedor parado"), ativo: false });
    expect(await recusa({ fornecedorId: parado })).toContain("Fornecedor desativado");
    expect(await recusa({ fornecedorId: 2_000_000_000 })).toContain("Fornecedor");
    expect(await recusa({ competencia: "2019-12" })).toContain("competência");
    expect(await recusa({ competencia: "2026-13" })).toContain("competência");
    expect(await recusa({ parcelas: [{ vencimento: "2019-12-31", valorCentavos: 1 }] })).toContain("vencimento");
    expect(await recusa({ parcelas: [{ vencimento: "2026-02-30", valorCentavos: 1 }] })).toContain("Vencimento inválido");
    expect(await recusa({ parcelas: [{ vencimento: await somarDias(10), valorCentavos: 1 }, { vencimento: hoje, valorCentavos: 1 }] })).toContain("ordem");
    expect(await recusa({ parcelas: [{ vencimento: hoje, valorCentavos: 10.5 }] })).toContain("centavos");
    expect(await recusa({ parcelas: [{ vencimento: hoje, valorCentavos: 0 }] })).toContain("pelo menos");
    expect(await recusa({ parcelas: [] })).toContain("pelo menos uma parcela");
    expect(await recusa({ parcelas: Array.from({ length: 61 }, () => ({ vencimento: hoje, valorCentavos: 1 })) })).toContain("60");
    expect(await recusa({ chave: "curta" })).toContain("chave");
    expect(await recusa({ valorCentavos: 1 })).toBeTruthy();
  });

  it("boleto: a linha confere e tem de bater com o valor e o vencimento da parcela; grava só os números", async () => {
    const vence = await somarDias(15);
    const linha = linhaDeBanco(await fatorDe(vence), 15_090);
    const comPontos = `${linha.slice(0, 5)}.${linha.slice(5, 10)} ${linha.slice(10, 21)} ${linha.slice(21)}`;
    expect(await conferirBoleto(db, financeiro, { linha: comPontos })).toEqual({ tipo: "banco", linha, valorCentavos: 15_090, vencimento: vence });
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Com boleto"), { parcelas: [{ vencimento: vence, valorCentavos: 15_090, linhaDigitavel: comPontos }] }));
    expect(c.atual.parcelas[0]!.linhaDigitavel).toBe(linha);
    const outroValor = await erroDe(lancarContaAPagar(db, financeiro, umaConta(nome("Valor errado"), { parcelas: [{ vencimento: vence, valorCentavos: 15_000, linhaDigitavel: linha }] })));
    expect(outroValor.message).toContain("o boleto diz R$ 150,90");
    const outraData = await erroDe(lancarContaAPagar(db, financeiro, umaConta(nome("Data errada"), { parcelas: [{ vencimento: hoje, valorCentavos: 15_090, linhaDigitavel: linha }] })));
    expect(outraData.message).toContain("o boleto vence em");
    const trocada = linha.slice(0, 40) + String((Number(linha[40]) + 1) % 10) + linha.slice(41);
    expect((await erroDe(lancarContaAPagar(db, financeiro, umaConta(nome("Linha torta"), { parcelas: [{ vencimento: vence, valorCentavos: 15_090, linhaDigitavel: trocada }] })))).message).toContain("não confere");
    expect((await erroDe(conferirBoleto(db, financeiro, { linha: trocada }))).codigo).toBe("dados_invalidos");
  });

  it("o mesmo envio (chave) de novo devolve a mesma conta; três ao mesmo tempo gravam uma (trava do envio)", { timeout: 60_000 }, async () => {
    const pedido = umaConta(nome("Clique duplo"));
    const a = await lancarContaAPagar(db, socio, pedido);
    const b = await lancarContaAPagar(db, socio, pedido);
    expect(b.id).toBe(a.id);
    expect(await contasComDescricao(pedido.descricao)).toBe(1);
    // Três ao mesmo tempo: uma conexão segura a categoria (a chave estrangeira da versão espera por ela) até os três chegarem.
    const junto = umaConta(nome("Ao mesmo tempo"));
    const ids = await db.connection().execute(async (segura) => {
      await sql`BEGIN`.execute(segura);
      await sql`SELECT id FROM fin_categoria WHERE id = ${energia} FOR UPDATE`.execute(segura);
      const envios = [lancarContaAPagar(db, socio, junto), lancarContaAPagar(db, financeiro, junto), lancarContaAPagar(db, adm, junto)].map((p) =>
        p.then(
          (c) => c.id,
          (e: Error) => e.message,
        ),
      );
      for (let i = 0; i < 200; i++) {
        await sql`SELECT pg_stat_clear_snapshot()`.execute(segura);
        const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`.execute(segura)).rows[0]!.n;
        if (esperando >= 3) break;
        if (i === 199) throw new Error(`só ${esperando} dos 3 envios chegaram à espera`);
        await new Promise((r) => setTimeout(r, 25));
      }
      await sql`COMMIT`.execute(segura);
      return Promise.all(envios);
    });
    expect(new Set(ids).size).toBe(1);
    expect(typeof ids[0]).toBe("number");
    expect(await contasComDescricao(junto.descricao)).toBe(1);
  });
});

describe("mudar e cancelar (nada se apaga)", () => {
  it("mudar grava a versão seguinte com motivo; a anterior fica; mesma versão de novo e conteúdo igual não gravam", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("A mudar")));
    const envio = { ...umaConta(c.atual.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 16_000 }] }), id: c.id, versao: 1, motivo: "Veio com a bandeira vermelha" };
    const v2 = await mudarContaAPagar(db, socio, envio);
    expect(v2.atual).toMatchObject({ versao: 2, valorCentavos: 16_000, motivo: "Veio com a bandeira vermelha" });
    expect(v2.anteriores.map((v) => [v.versao, v.valorCentavos])).toEqual([[1, 15_090]]);
    // O mesmo envio (reenvio atrasado): nada muda.
    expect((await mudarContaAPagar(db, socio, envio)).atual.versao).toBe(2);
    // Outro envio a partir da versão 1 (alguém editava a antiga): recusado.
    expect((await erroDe(mudarContaAPagar(db, adm, { ...envio, chave: chave() }))).message).toContain("mudou enquanto você editava");
    // Conteúdo igual ao atual: nada gravado.
    expect((await mudarContaAPagar(db, adm, { ...envio, chave: chave(), versao: 2 })).atual.versao).toBe(2);
    // Sem motivo: recusado; a chave de outra conta: recusada.
    expect((await erroDe(mudarContaAPagar(db, adm, { ...envio, chave: chave(), versao: 2, motivo: "" }))).codigo).toBe("dados_invalidos");
    const outra = await lancarContaAPagar(db, financeiro, umaConta(nome("Outra")));
    expect((await erroDe(mudarContaAPagar(db, adm, { ...envio, id: outra.id, versao: 1 }))).message).toContain("outra conta");
    const ops = (await sql<{ op: string }>`SELECT detalhes->>'operacao' AS op FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(c.id)} ORDER BY id`.execute(db)).rows.map((l) => l.op);
    expect(ops).toEqual(["lancar_conta_a_pagar", "mudar_conta_a_pagar"]);
  });

  it("duas mudanças ao mesmo tempo a partir da mesma versão: uma passa, a outra é recusada", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Corrida")));
    const base = { ...umaConta(c.atual.descricao), id: c.id, versao: 1, motivo: "Corrigido" };
    const r = await Promise.allSettled([
      mudarContaAPagar(db, socio, { ...base, chave: chave(), parcelas: [{ vencimento: hoje, valorCentavos: 1_111 }] }),
      mudarContaAPagar(db, adm, { ...base, chave: chave(), parcelas: [{ vencimento: hoje, valorCentavos: 2_222 }] }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.filter((x) => x.status === "rejected").map((x) => (x as PromiseRejectedResult).reason.message)).toEqual([expect.stringContaining("mudou enquanto")]);
    expect((await verContaAPagar(db, socio, { id: c.id })).atual.versao).toBe(2);
  });

  it("cancelar com motivo, uma vez; depois não muda nem recebe anexo; continua na lista dos cancelados", async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("A cancelar")));
    expect((await erroDe(cancelarContaAPagar(db, socio, { id: c.id, motivo: " " }))).codigo).toBe("dados_invalidos");
    const x = await cancelarContaAPagar(db, socio, { id: c.id, motivo: "Lançada em dobro" });
    expect([x.situacao, x.cancelamento?.motivo, x.podeMudar]).toEqual(["cancelada", "Lançada em dobro", false]);
    const de_novo = await cancelarContaAPagar(db, adm, { id: c.id, motivo: "Outro motivo" });
    expect(de_novo.cancelamento?.motivo).toBe("Lançada em dobro");
    expect((await erroDe(mudarContaAPagar(db, socio, { ...umaConta(c.atual.descricao), id: c.id, versao: 1, motivo: "Tentar" }))).message).toContain("cancelada");
    const pdf = Buffer.from("%PDF-1.4\n% fictício\n").toString("base64");
    expect((await erroDe(anexarNaContaAPagar(db, socio, { contaId: c.id, arquivo: pdf }))).message).toContain("cancelada");
    expect((await listarContasAPagar(db, socio, { situacao: "cancelada" })).contas.some((y) => y.id === c.id)).toBe(true);
    expect((await listarContasAPagar(db, socio, { situacao: "a_aprovar" })).contas.some((y) => y.id === c.id)).toBe(false);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(c.id)} AND detalhes->>'operacao' = 'cancelar_conta_a_pagar'`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("conta de outra loja não aparece, não muda, não cancela e não recebe anexo", async () => {
    const outraLoja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja B")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const deFora = await db.transaction().execute(async (trx) => {
      const id = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES (${outraLoja}, ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      const v = (
        await sql<{ id: string }>`INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por)
          VALUES (${id}, 1, ${energia}, 'Da loja B', ${`${hoje.slice(0, 7)}-01`}::date, 100, 1, ${chave()}, ${socio.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES (${v}, 1, ${hoje}::date, 100)`.execute(trx);
      return id;
    });
    expect((await erroDe(verContaAPagar(db, socio, { id: deFora }))).codigo).toBe("nao_encontrado");
    expect((await listarContasAPagar(db, socio)).contas.some((c) => c.id === deFora)).toBe(false);
    expect((await erroDe(mudarContaAPagar(db, socio, { ...umaConta("Da loja B"), id: deFora, versao: 1, motivo: "Pegar" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(cancelarContaAPagar(db, socio, { id: deFora, motivo: "Pegar" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(anexarNaContaAPagar(db, socio, { contaId: deFora, arquivo: Buffer.from("%PDF-1.4\n").toString("base64") }))).codigo).toBe("nao_encontrado");
    // O anexo da outra loja não se baixa daqui (L2).
    const anexoDeFora = (
      await sql<{ id: number }>`INSERT INTO fin_conta_pagar_anexo (conta_id, tipo, conteudo, sha256, por) VALUES (${deFora}, 'application/pdf', ${Buffer.from("%PDF-1.4 de fora")}, ${"f".repeat(64)}, ${socio.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    expect((await erroDe(arquivoDoAnexoDaConta(db, socio, String(anexoDeFora)))).codigo).toBe("nao_encontrado");
  });
});

describe("anexos (H5)", () => {
  it("foto refeita em WebP; PDF guardado como veio; o mesmo arquivo não duplica; até 5; outro tipo recusado; baixar", { timeout: 60_000 }, async () => {
    const c = await lancarContaAPagar(db, financeiro, umaConta(nome("Com anexos")));
    const jpeg = (await sharp({ create: { width: 600, height: 900, channels: 3, background: "#e0e0e0" } }).jpeg().toBuffer()).toString("base64");
    const foto = await anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: jpeg, nome: "boleto.jpg" });
    // O nome termina com a extensão do que foi guardado (L4): a foto refeita é WebP.
    expect([foto.tipo, foto.nome, foto.repetido]).toEqual(["image/webp", "boleto.webp", false]);
    const pdfBytes = Buffer.from(`%PDF-1.4\n% boleto fictício ${sufixo}\n%%EOF\n`);
    const pdf = await anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: pdfBytes.toString("base64"), nome: "nota.html" });
    expect(pdf.nome).toBe("nota.pdf");
    expect([pdf.tipo, pdf.bytes]).toEqual(["application/pdf", pdfBytes.length]);
    expect((await anexarNaContaAPagar(db, socio, { contaId: c.id, arquivo: pdfBytes.toString("base64") })).repetido).toBe(true);
    const baixado = await arquivoDoAnexoDaConta(db, socio, String(pdf.id));
    expect([baixado.tipo, baixado.nome, Buffer.compare(baixado.conteudo, pdfBytes)]).toEqual(["application/pdf", "nota.pdf", 0]);
    expect((await arquivoDoAnexoDaConta(db, socio, String(foto.id))).conteudo.subarray(8, 12).toString()).toBe("WEBP");
    expect((await erroDe(arquivoDoAnexoDaConta(db, socio, "abc"))).codigo).toBe("nao_encontrado");
    // Outro tipo, PDF grande demais, nome com barra.
    expect((await erroDe(anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: Buffer.from("<html>oi</html>").toString("base64") }))).message).toContain("foto");
    const grande = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024)]).toString("base64");
    expect((await erroDe(anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: grande }))).message).toContain("5 MB");
    expect((await erroDe(anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: pdfBytes.toString("base64"), nome: "../x.pdf" }))).codigo).toBe("dados_invalidos");
    // Até 5 por conta.
    for (let i = 0; i < 3; i++) await anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: Buffer.from(`%PDF-1.4\n% ${i} ${sufixo}\n`).toString("base64") });
    expect((await erroDe(anexarNaContaAPagar(db, financeiro, { contaId: c.id, arquivo: Buffer.from(`%PDF-1.4\n% sexto ${sufixo}\n`).toString("base64") }))).message).toContain("5 anexos");
    const detalhe = await verContaAPagar(db, financeiro, { id: c.id });
    expect(detalhe.anexos).toHaveLength(5);
    expect(JSON.stringify(detalhe)).not.toContain("conteudo");
    // Nada se apaga.
    await expect(sql`DELETE FROM fin_conta_pagar_anexo WHERE conta_id = ${c.id}`.execute(db)).rejects.toThrow();
  });
});

describe("auditoria (regra fin_ da 0079): sem financeiro.ver, os registros das contas a pagar ficam sem os detalhes", () => {
  it("o gerente que não é sócio vê quem, o quê e quando, sem valor, descrição nem motivo", { timeout: 90_000 }, async () => {
    const descricao = nome("Despesa secreta");
    const c = await lancarContaAPagar(db, socio, umaConta(descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 987_654_32 }] }));
    await cancelarContaAPagar(db, socio, { id: c.id, motivo: "Motivo secreto" });
    const doFin = (l: { alvoTipo: string | null; alvoId: string | null }) => l.alvoTipo === "fin_conta_pagar" && l.alvoId === String(c.id);
    expect(JSON.stringify((await consultarAuditoria(db, await atorDoCargo(db, "dono"), { usuarioId: socio.usuarioId, limite: 200 })).filter(doFin))).toContain("Motivo secreto");
    const semFinanceiro = CARGOS.filter((cargo) => pode(cargo, "auditoria.ver") && !pode(cargo, "financeiro.ver"));
    expect(semFinanceiro).toContain("gerente");
    for (const cargo of semFinanceiro) {
      const vistos = (await consultarAuditoria(db, await atorDoCargo(db, cargo), { usuarioId: socio.usuarioId, limite: 200 })).filter(doFin);
      expect(vistos.length, cargo).toBe(2);
      for (const segredo of [descricao, "Motivo secreto", "98765432", "valorCentavos"]) expect(JSON.stringify(vistos), `${cargo}: ${segredo}`).not.toContain(segredo);
    }
  });
});

describe("revisão do PR 727: mesmo envio com outros dados, mesmo boleto, item desativado, conta sem versão, texto quebrado", () => {
  it("L5: a mesma chave com outros dados é recusada (409), ao lançar e ao mudar; com os mesmos dados devolve a conta", async () => {
    const pedido = umaConta(nome("Chave igual"));
    const a = await lancarContaAPagar(db, socio, pedido);
    const outros = await erroDe(lancarContaAPagar(db, socio, { ...pedido, descricao: nome("Outra descrição") }));
    expect([outros.codigo, outros.message]).toEqual(["conflito", "Este lançamento já foi gravado com outros dados. Abra a conta de novo."]);
    expect((await lancarContaAPagar(db, socio, pedido)).id).toBe(a.id);
    const mudanca = { ...umaConta(pedido.descricao, { parcelas: [{ vencimento: hoje, valorCentavos: 20_000 }] }), id: a.id, versao: 1, motivo: "Valor certo" };
    await mudarContaAPagar(db, socio, mudanca);
    expect((await erroDe(mudarContaAPagar(db, socio, { ...mudanca, parcelas: [{ vencimento: hoje, valorCentavos: 30_000 }] }))).message).toBe("Este lançamento já foi gravado com outros dados. Abra a conta de novo.");
    expect((await erroDe(mudarContaAPagar(db, socio, { ...mudanca, motivo: "Outro motivo" }))).codigo).toBe("conflito");
    expect((await mudarContaAPagar(db, socio, mudanca)).atual).toMatchObject({ versao: 2, valorCentavos: 20_000 });
  });

  it("L6: o mesmo boleto não entra em duas contas abertas nem duas vezes na mesma; conta cancelada libera; a própria conta mantém", async () => {
    const vence = await somarDias(20);
    const linha = linhaDeBanco(await fatorDe(vence), 33_333);
    const comBoleto = (descricao: string) => umaConta(descricao, { parcelas: [{ vencimento: vence, valorCentavos: 33_333, linhaDigitavel: linha }] });
    const a = await lancarContaAPagar(db, financeiro, comBoleto(nome("Boleto 1")));
    const repetido = await erroDe(lancarContaAPagar(db, socio, comBoleto(nome("Boleto 2"))));
    expect(repetido.message).toBe(`Este boleto já está lançado na conta ${a.id}. Confira antes de lançar de novo.`);
    // A própria conta muda e mantém o boleto.
    expect((await mudarContaAPagar(db, socio, { ...comBoleto(a.atual.descricao), id: a.id, versao: 1, motivo: "Descrição nova", descricao: nome("Boleto 1b") })).atual.versao).toBe(2);
    // Duas parcelas com o mesmo boleto.
    const duas = umaConta(nome("Duas iguais"), { parcelas: [{ vencimento: vence, valorCentavos: 33_333, linhaDigitavel: linha }, { vencimento: vence, valorCentavos: 33_333, linhaDigitavel: linha }] });
    expect((await erroDe(lancarContaAPagar(db, socio, duas))).message).toContain("já está");
    // Cancelada, libera o boleto.
    await cancelarContaAPagar(db, socio, { id: a.id, motivo: "Lançada errada" });
    expect((await lancarContaAPagar(db, socio, comBoleto(nome("Boleto 3")))).atual.parcelas[0]!.linhaDigitavel).toBe(linha);
  });

  it("L6: dois lançamentos do mesmo boleto ao mesmo tempo: só um entra (trava por loja e boleto)", { timeout: 60_000 }, async () => {
    const vence = await somarDias(25);
    const linha = linhaDeBanco(await fatorDe(vence), 44_444);
    const comBoleto = () => umaConta(nome("Corrida do boleto"), { parcelas: [{ vencimento: vence, valorCentavos: 44_444, linhaDigitavel: linha }] });
    const resultados = await db.connection().execute(async (segura) => {
      await sql`BEGIN`.execute(segura);
      await sql`SELECT id FROM fin_categoria WHERE id = ${energia} FOR UPDATE`.execute(segura);
      const envios = [lancarContaAPagar(db, socio, comBoleto()), lancarContaAPagar(db, adm, comBoleto())].map((p) =>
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
  });

  it("L9: mudar só o vencimento mantém a categoria e o fornecedor desativados depois; escolher um desativado novo é recusado", async () => {
    const grupo = (await salvarCategoriaDoPlano(db, socio, { tipo: "despesa", nome: nome("Grupo L9") })).grupos.find((g) => g.nome.startsWith(`Grupo L9 ${sufixo}`))!;
    const plano = await salvarCategoriaDoPlano(db, socio, { grupoId: grupo.id, nome: nome("Categoria L9") });
    const cat = plano.grupos.find((g) => g.id === grupo.id)!.categorias[0]!;
    const gerente = await atorDoCargo(db, "gerente");
    const nomeDoFornecedor = nome("Fornecedor L9");
    const forn = (await salvarFornecedor(db, gerente, { nome: nomeDoFornecedor })).id;
    const c = await lancarContaAPagar(db, socio, umaConta(nome("Conta L9"), { categoriaId: cat.id, fornecedorId: forn }));
    await salvarCategoriaDoPlano(db, socio, { id: cat.id, ativa: false });
    await salvarFornecedor(db, gerente, { id: forn, nome: nomeDoFornecedor, ativo: false });
    const adiada = await mudarContaAPagar(db, socio, { ...umaConta(c.atual.descricao, { categoriaId: cat.id, fornecedorId: forn, parcelas: [{ vencimento: await somarDias(40), valorCentavos: 15_090 }] }), id: c.id, versao: 1, motivo: "Adiado" });
    expect(adiada.atual).toMatchObject({ versao: 2, categoriaId: cat.id, fornecedorId: forn });
    // Outra conta não pode escolher os desativados.
    expect((await erroDe(lancarContaAPagar(db, socio, umaConta(nome("Nova L9"), { categoriaId: cat.id })))).message).toContain("categoria ativa");
    expect((await erroDe(lancarContaAPagar(db, socio, umaConta(nome("Nova L9b"), { fornecedorId: forn })))).message).toContain("Fornecedor desativado");
  });

  it("L7: a conta sem versão (só por fora das regras) não derruba a lista e não abre; o banco não deixa nascer assim", async () => {
    await expect(
      db.transaction().execute(async (trx) => {
        await sql`INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES (${socio.unidadeId}, ${socio.usuarioId})`.execute(trx);
      }),
    ).rejects.toThrow(/nasce com a primeira versão/);
    // Por fora das regras (gatilhos desligados nesta conexão, só no banco de teste): a lista continua.
    const semVersao = await db.connection().execute(async (x) => {
      await sql`SET session_replication_role = replica`.execute(x);
      const id = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES (${socio.unidadeId}, ${socio.usuarioId}) RETURNING id`.execute(x)).rows[0]!.id;
      await sql`SET session_replication_role = DEFAULT`.execute(x);
      return id;
    });
    const lista = await listarContasAPagar(db, socio);
    expect(lista.contas.some((c) => c.id === semVersao)).toBe(false);
    expect(lista.contas.length).toBeGreaterThan(0);
    expect((await erroDe(verContaAPagar(db, socio, { id: semVersao }))).codigo).toBe("nao_encontrado");
  });

  it("L10: caractere quebrado (meio emoji) na descrição, no motivo ou no nome do arquivo vira recusa clara, não erro interno", async () => {
    expect((await erroDe(lancarContaAPagar(db, socio, umaConta("abc\ud800")))).message).toContain("caractere quebrado");
    const c = await lancarContaAPagar(db, socio, umaConta(nome("Texto")));
    expect((await erroDe(cancelarContaAPagar(db, socio, { id: c.id, motivo: "motivo \udc00" }))).message).toContain("caractere quebrado");
    expect((await erroDe(anexarNaContaAPagar(db, socio, { contaId: c.id, arquivo: Buffer.from("%PDF-1.4\n").toString("base64"), nome: "nota\ud800.pdf" }))).message).toContain("caractere quebrado");
    // O emoji inteiro passa.
    expect((await lancarContaAPagar(db, socio, umaConta(nome("Com emoji 😀")))).atual.descricao).toContain("😀");
  });
});
