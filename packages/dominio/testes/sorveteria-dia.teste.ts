/**
 * O dia da sorveteria 60 Sabores (E21 parte 3; RC-11 caminho 5; RC-15; decisão 0046), contra PostgreSQL real: lançar e
 * relançar o mesmo dia dá um lançamento só; a correção entra pela diferença e nada se apaga; dois lançamentos do mesmo
 * dia ao mesmo tempo (conexões separadas); a sorveteria fica separada da casa no financeiro; trocar a fonte não muda o
 * painel; permissões no servidor (quem lança, quem vê o valor; o gerente que não é sócio lança sem ver o valor).
 * Este arquivo não cria pedidos nem caixas.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  FONTE_MANUAL,
  consultarAuditoria,
  faturamentoDoPeriodo,
  lancarDiaDaSorveteria,
  painelDeHoje,
  registrarFechamentoDaSorveteria,
  resultadoDaSorveteria,
  telaDoDiaDaSorveteria,
  type Ator,
  type FechamentoColetado,
  type FonteDaSorveteria,
  type FormaDaSorveteria,
  type ResultadoDaSorveteria,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let db2: Banco;
let socio: Ator;
let investidor: Ator;
let administrador: Ator;
let gerente: Ator;
let supervisor: Ator;
let financeiro: Ator;
let hoje: string;
let unidadeId: number;

const somar = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** "08/12" */
const curta = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const atras = (n: number) => somar(hoje, -n);

type Formas = Partial<Record<FormaDaSorveteria, number>>;
const formasCheias = (f: Formas): Record<FormaDaSorveteria, number> => ({ dinheiro: 0, pix: 0, debito: 0, credito: 0, vale_refeicao: 0, vale_alimentacao: 0, ...f });
const total = (f: Formas) => Object.values(f).reduce((s, v) => s + (v ?? 0), 0);
/** O corpo da tela (lançamento à mão). */
const corpo = (dia: string, f: Formas, atendimentos: number, extra: Record<string, unknown> = {}) => ({
  dia,
  totalCentavos: total(f),
  atendimentos,
  formas: formasCheias(f),
  pesoGramas: null,
  versaoVista: 0,
  ...extra,
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

const origemId = (dia: string) => `${unidadeId}-${dia}`;
const versoes = async (dia: string) =>
  (
    await sql<{ versao: number; total: string; motivo: string | null; lancamento_id: string | null; fonte: string }>`
      SELECT versao, total_centavos::text AS total, motivo, lancamento_id::text, fonte FROM sorveteria_fechamento
      WHERE unidade_id = ${unidadeId} AND dia = ${dia}::date ORDER BY versao`.execute(db)
  ).rows;
const lancamentosFin = async (dia: string) =>
  (
    await sql<{ id: string; versao: number; natureza: string; motivo: string | null }>`
      SELECT id::text, versao, natureza, motivo FROM fin_lancamento WHERE origem_tipo = 'sorveteria_dia' AND origem_id = ${origemId(dia)} ORDER BY versao`.execute(db)
  ).rows;
/** As linhas do financeiro do dia, somadas por forma (todas as versões). */
const linhasFin = async (dia: string) =>
  Object.fromEntries(
    (
      await sql<{ forma: string; valor: string }>`
        SELECT l.forma, sum(l.valor_centavos)::text AS valor FROM fin_lancamento f JOIN fin_lancamento_linha l ON l.lancamento_id = f.id
        WHERE f.origem_tipo = 'sorveteria_dia' AND f.origem_id = ${origemId(dia)}
        GROUP BY 1 HAVING sum(l.valor_centavos) <> 0 ORDER BY 1`.execute(db)
    ).rows.map((x) => [x.forma, Number(x.valor)]),
  );

/**
 * Uma SEGUNDA fonte, só de teste: um "relatório exportado" da franquia em texto (dia;total;atendimentos;dinheiro;pix;
 * debito;credito;vale-refeição;vale-alimentação;peso). Simula o caminho 2 do RC-11 sem mexer no painel.
 */
const fonteDeArquivo: FonteDaSorveteria = {
  tipo: "exportacao",
  coletar(entrada) {
    const linha = String((entrada as { arquivo: string }).arquivo).trim();
    const [dia, t, a, din, pix, deb, cred, vr, va, peso] = linha.split(";");
    const n = (x: string | undefined) => Number(x);
    const c: FechamentoColetado = {
      dia: dia!,
      totalCentavos: n(t),
      atendimentos: n(a),
      formas: { dinheiro: n(din), pix: n(pix), debito: n(deb), credito: n(cred), vale_refeicao: n(vr), vale_alimentacao: n(va) },
      pesoGramas: peso ? n(peso) : null,
      referencia: "fechamento-teste.csv",
    };
    return c;
  },
};

beforeAll(async () => {
  db = bancoDeTeste();
  db2 = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  investidor = await atorDoCargo(db, "dono");
  administrador = await atorDoCargo(db, "administrador");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  financeiro = await atorDoCargo(db, "financeiro");
  unidadeId = socio.unidadeId!;
  hoje = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE fuso_horario)::date, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
});
afterAll(async () => {
  await db2.destroy();
  await db.destroy();
});

describe("lançar o dia: um lançamento só, com a origem", () => {
  const dia = () => atras(1);
  const numeros = { dinheiro: 32050, pix: 41000, debito: 18000, credito: 25500, vale_refeicao: 3000 };

  it("o primeiro lançamento grava a versão 1 e lança o dinheiro no financeiro (canal sorveteria, uma linha por forma)", async () => {
    const r = await lancarDiaDaSorveteria(db, supervisor, { ...corpo(dia(), numeros, 87), pesoGramas: 12345 });
    expect(r).toMatchObject({ dia: dia(), versao: 1, repetido: false, financeiro: { criado: true, versao: 1 } });
    expect(r.origem).toBe(`origem: sistema da franquia (lançado à mão por ${supervisor.nome} em ${curta(hoje)})`);
    expect((await versoes(dia())).map((v) => [v.versao, Number(v.total), v.fonte])).toEqual([[1, 119550, "manual"]]);
    expect(await lancamentosFin(dia())).toEqual([expect.objectContaining({ versao: 1, natureza: "original", motivo: null })]);
    const linhas = (
      await sql<{ tipo: string; forma: string; canal: string; competencia: string; quantidade: number; valor: string }>`
        SELECT l.tipo, l.forma, l.canal, to_char(l.competencia, 'YYYY-MM-DD') AS competencia, l.quantidade, l.valor_centavos::text AS valor
        FROM fin_lancamento f JOIN fin_lancamento_linha l ON l.lancamento_id = f.id
        WHERE f.origem_tipo = 'sorveteria_dia' AND f.origem_id = ${origemId(dia())} ORDER BY l.forma`.execute(db)
    ).rows;
    expect(linhas).toEqual([
      { tipo: "venda", forma: "credito", canal: "sorveteria", competencia: dia(), quantidade: 0, valor: "25500" },
      { tipo: "venda", forma: "debito", canal: "sorveteria", competencia: dia(), quantidade: 0, valor: "18000" },
      { tipo: "venda", forma: "dinheiro", canal: "sorveteria", competencia: dia(), quantidade: 0, valor: "32050" },
      { tipo: "venda", forma: "pix", canal: "sorveteria", competencia: dia(), quantidade: 0, valor: "41000" },
      { tipo: "venda", forma: "vale_refeicao", canal: "sorveteria", competencia: dia(), quantidade: 0, valor: "3000" },
    ]);
    // A versão aponta para o lançamento do financeiro que gerou.
    expect((await versoes(dia()))[0]!.lancamento_id).toBe((await lancamentosFin(dia()))[0]!.id);
  });

  it("relançar o mesmo dia (toque duplo, reenvio com a tela velha, 10 vezes) não cria versão nem lançamento", async () => {
    for (let k = 0; k < 10; k++) {
      const r = await lancarDiaDaSorveteria(db, supervisor, { ...corpo(dia(), numeros, 87), pesoGramas: 12345, versaoVista: k % 2 });
      expect(r).toMatchObject({ versao: 1, repetido: true, financeiro: { criado: false, versao: null } });
    }
    expect((await versoes(dia())).length).toBe(1);
    expect((await lancamentosFin(dia())).length).toBe(1);
  });

  it("a mesma tela com outros números e a versão velha é recusada (outra pessoa lançou no meio)", async () => {
    const e = await erroDe(lancarDiaDaSorveteria(db, gerente, corpo(dia(), { dinheiro: 100 }, 1)));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toContain(`foi lançado agora há pouco por ${supervisor.nome}`);
    expect((await versoes(dia())).length).toBe(1);
  });
});

describe("correção: versão nova, pela diferença, nada se apaga", () => {
  const dia = () => atras(2);

  it("corrige pela diferença (compensação no financeiro) e guarda a versão anterior com o motivo", async () => {
    await lancarDiaDaSorveteria(db, supervisor, corpo(dia(), { dinheiro: 10000, pix: 20000, debito: 5000 }, 40));
    // Sem motivo: recusado. Motivo curto: recusado.
    expect((await erroDe(lancarDiaDaSorveteria(db, supervisor, corpo(dia(), { dinheiro: 10000, pix: 25000 }, 40, { versaoVista: 1 })))).message).toContain("motivo");
    expect((await erroDe(lancarDiaDaSorveteria(db, supervisor, corpo(dia(), { dinheiro: 10000, pix: 25000 }, 40, { versaoVista: 1, motivo: "ops" })))).codigo).toBe("dados_invalidos");
    const r = await lancarDiaDaSorveteria(db, supervisor, corpo(dia(), { dinheiro: 10000, pix: 25000 }, 40, { versaoVista: 1, motivo: "Digitei o débito no Pix" }));
    expect(r).toMatchObject({ versao: 2, repetido: false, financeiro: { criado: true, versao: 2 } });
    // O financeiro tem o original e a compensação (só a diferença: Pix +50,00, débito −50,00).
    const fin = await lancamentosFin(dia());
    expect(fin.map((x) => [x.versao, x.natureza])).toEqual([
      [1, "original"],
      [2, "compensacao"],
    ]);
    expect(fin[1]!.motivo).toContain("Digitei o débito no Pix");
    const comp = (
      await sql<{ forma: string; valor: string }>`
        SELECT l.forma, l.valor_centavos::text AS valor FROM fin_lancamento_linha l WHERE l.lancamento_id = ${fin[1]!.id}::bigint ORDER BY l.forma`.execute(db)
    ).rows;
    expect(comp).toEqual([
      { forma: "debito", valor: "-5000" },
      { forma: "pix", valor: "5000" },
    ]);
    // A soma de todas as versões no financeiro é o fechamento corrigido.
    expect(await linhasFin(dia())).toEqual({ dinheiro: 10000, pix: 25000 });
    // Nada se apaga: as duas versões estão lá.
    expect((await versoes(dia())).map((v) => [v.versao, Number(v.total), v.motivo])).toEqual([
      [1, 35000, null],
      [2, 35000, "Digitei o débito no Pix"],
    ]);
  });

  it("corrigir só os atendimentos ou o peso grava a versão sem lançamento novo no financeiro", async () => {
    const r = await lancarDiaDaSorveteria(db, socio, { ...corpo(dia(), { dinheiro: 10000, pix: 25000 }, 42, { versaoVista: 2, motivo: "Faltavam dois atendimentos" }), pesoGramas: 8000 });
    expect(r).toMatchObject({ versao: 3, financeiro: { criado: false } });
    expect((await versoes(dia()))[2]!.lancamento_id).toBeNull();
    expect((await lancamentosFin(dia())).length).toBe(2);
    expect(await linhasFin(dia())).toEqual({ dinheiro: 10000, pix: 25000 });
  });

  it("o banco recusa mudar ou apagar uma versão, pular versão e total diferente da soma das formas", async () => {
    await expect(sql`UPDATE sorveteria_fechamento SET total_centavos = 1 WHERE unidade_id = ${unidadeId} AND dia = ${dia()}::date`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM sorveteria_fechamento WHERE unidade_id = ${unidadeId} AND dia = ${dia()}::date`.execute(db)).rejects.toThrow();
    await expect(sql`TRUNCATE sorveteria_fechamento`.execute(db)).rejects.toThrow();
    const inserir = (versao: number, totalC: number, dinheiro: number, motivo: string | null) =>
      sql`INSERT INTO sorveteria_fechamento (unidade_id, dia, versao, fonte, total_centavos, atendimentos, dinheiro_centavos, pix_centavos,
          debito_centavos, credito_centavos, vale_refeicao_centavos, vale_alimentacao_centavos, assinatura, motivo, por)
        VALUES (${unidadeId}, ${dia()}::date, ${versao}, 'manual', ${totalC}, 1, ${dinheiro}, 0, 0, 0, 0, 0, ${"a".repeat(64)}, ${motivo}, ${socio.usuarioId})`.execute(db);
    await expect(inserir(5, 100, 100, "Pulando a versão 4")).rejects.toThrow(/fora de ordem/);
    await expect(inserir(4, 100, 90, "Soma que não bate")).rejects.toThrow(/sorveteria_fechamento_soma/);
    await expect(inserir(4, 100, 100, null)).rejects.toThrow(/sorveteria_fechamento_motivo/);
    expect((await versoes(dia())).length).toBe(3);
  });
});

describe("dois lançamentos do mesmo dia ao mesmo tempo (conexões separadas)", () => {
  it("os mesmos números: uma versão e um lançamento no financeiro (3 rodadas)", async () => {
    for (let k = 0; k < 3; k++) {
      const dia = atras(3 + k);
      const c = corpo(dia, { dinheiro: 5000 + k, pix: 7000 }, 20);
      const rs = await Promise.all([lancarDiaDaSorveteria(db, supervisor, c), lancarDiaDaSorveteria(db2, gerente, c)]);
      expect(rs.map((r) => r.versao)).toEqual([1, 1]);
      expect(rs.filter((r) => r.repetido).length).toBe(1);
      expect((await versoes(dia)).length).toBe(1);
      expect((await lancamentosFin(dia)).length).toBe(1);
      expect(await linhasFin(dia)).toEqual({ dinheiro: 5000 + k, pix: 7000 });
    }
  });

  it("números diferentes: o primeiro vale e o segundo é recusado, sem nada pela metade (3 rodadas)", async () => {
    for (let k = 0; k < 3; k++) {
      const dia = atras(6 + k);
      const rs = await Promise.allSettled([
        lancarDiaDaSorveteria(db, supervisor, corpo(dia, { dinheiro: 1000 }, 3)),
        lancarDiaDaSorveteria(db2, gerente, corpo(dia, { pix: 2000 }, 4)),
      ]);
      const ok = rs.filter((r) => r.status === "fulfilled");
      const recusados = rs.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      expect(ok.length).toBe(1);
      expect(recusados.length).toBe(1);
      expect((recusados[0]!.reason as ErroDeRegra).codigo).toBe("conflito");
      expect((await versoes(dia)).length).toBe(1);
      expect((await lancamentosFin(dia)).length).toBe(1);
      const v = (await versoes(dia))[0]!;
      expect(await linhasFin(dia)).toEqual(Number(v.total) === 1000 ? { dinheiro: 1000 } : { pix: 2000 });
    }
  });

  it("duas correções ao mesmo tempo em cima da mesma versão: uma vale, a outra é recusada", async () => {
    const dia = atras(9);
    await lancarDiaDaSorveteria(db, supervisor, corpo(dia, { dinheiro: 1000 }, 3));
    const rs = await Promise.allSettled([
      lancarDiaDaSorveteria(db, supervisor, corpo(dia, { dinheiro: 1500 }, 3, { versaoVista: 1, motivo: "Correção da Ana" })),
      lancarDiaDaSorveteria(db2, gerente, corpo(dia, { dinheiro: 1800 }, 3, { versaoVista: 1, motivo: "Correção do Beto" })),
    ]);
    expect(rs.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect((await versoes(dia)).map((v) => v.versao)).toEqual([1, 2]);
    const v2 = Number((await versoes(dia))[1]!.total);
    expect(await linhasFin(dia)).toEqual({ dinheiro: v2 });
  });
});

describe("o financeiro: a sorveteria separada da casa", () => {
  it("lançar a sorveteria não muda os números da casa; ela vem à parte, com a origem, e a soma bate com o financeiro", async () => {
    const de = atras(12);
    const ate = atras(10);
    const antes = await faturamentoDoPeriodo(db, financeiro, { de, ate });
    await lancarDiaDaSorveteria(db, supervisor, corpo(atras(11), { dinheiro: 2000, credito: 8000 }, 5));
    await lancarDiaDaSorveteria(db, gerente, { ...corpo(atras(10), { pix: 4500, vale_alimentacao: 500 }, 3), pesoGramas: 1500 });
    const depois = await faturamentoDoPeriodo(db, financeiro, { de, ate });
    // A casa não mudou (totais, formas, canais, dias e fechamentos).
    expect({ ...depois, sorveteria: null }).toEqual({ ...antes, sorveteria: null });
    expect(depois.porCanal.map((c) => c.canal)).not.toContain("sorveteria");
    // A sorveteria à parte.
    const s = depois.sorveteria;
    expect(s.totalCentavos).toBe(15000);
    expect(s.atendimentos).toBe(8);
    expect(s.ticketMedioCentavos).toBe(1875);
    expect(s.pesoGramas).toBe(1500);
    expect(s.porForma).toEqual([
      { forma: "dinheiro", centavos: 2000 },
      { forma: "pix", centavos: 4500 },
      { forma: "credito", centavos: 8000 },
      { forma: "vale_alimentacao", centavos: 500 },
    ]);
    expect(s.dias.map((d) => [d.dia, d.totalCentavos, d.atendimentos])).toEqual([
      [atras(11), 10000, 5],
      [atras(10), 5000, 3],
    ]);
    expect(s.dias[0]!.origem).toBe(`origem: sistema da franquia (lançado à mão por ${supervisor.nome} em ${curta(hoje)})`);
    expect(s.dias[1]!.origem).toBe(`origem: sistema da franquia (lançado à mão por ${gerente.nome} em ${curta(hoje)})`);
    // O dia 12 está antes do primeiro lançamento da loja: não conta como "falta lançar" (o teste das permissões confere
    // um dia que falta de verdade).
    expect(s.faltam).toEqual([]);
    // O dinheiro do resultado é o do financeiro, e bate com a última versão gravada de cada dia.
    const fin = (
      await sql<{ t: string }>`SELECT coalesce(sum(l.valor_centavos), 0)::text AS t FROM fin_lancamento f JOIN fin_lancamento_linha l ON l.lancamento_id = f.id
        WHERE f.unidade_id = ${unidadeId} AND f.origem_tipo = 'sorveteria_dia' AND l.competencia BETWEEN ${de}::date AND ${ate}::date`.execute(db)
    ).rows[0]!.t;
    expect(Number(fin)).toBe(s.totalCentavos);
    for (const d of s.dias) expect(d.versoes[0]!.valores!.totalCentavos).toBe(d.totalCentavos);
  });

  it("um período com correção mostra o corrigido e as versões; o mês passado inteiro funciona", async () => {
    const r = await resultadoDaSorveteria(db, socio, { de: atras(2), ate: atras(2) });
    expect(r.totalCentavos).toBe(35000);
    expect(r.atendimentos).toBe(42);
    expect(r.dias[0]!.correcoes).toBe(2);
    expect(r.dias[0]!.versoes.map((v) => v.versao)).toEqual([3, 2, 1]);
    expect(r.dias[0]!.versoes[1]!.motivo).toBe("Digitei o débito no Pix");
    expect(r.ultimo?.dia).toBe(atras(2));
    // Um período sem nada: o último lançado de antes aparece (o painel mostra).
    const vazio = await resultadoDaSorveteria(db, socio, { de: "2020-01-01", ate: "2020-01-31" });
    expect(vazio).toMatchObject({ totalCentavos: 0, dias: [], faltam: [], ultimo: null });
  });
});

describe("trocar a fonte não muda o painel", () => {
  it("o mesmo fechamento por outra fonte dá o mesmo resultado; só a origem diz de onde veio", async () => {
    const f = { dinheiro: 12000, pix: 30000, debito: 4000, credito: 9900, vale_refeicao: 100, vale_alimentacao: 0 };
    const t = total(f);
    // Dia A à mão; dia B pela fonte de arquivo (a segunda implementação), com os mesmos números.
    await lancarDiaDaSorveteria(db, socio, { ...corpo(atras(13), f, 61), pesoGramas: 9500 });
    const r = await registrarFechamentoDaSorveteria(db, socio, fonteDeArquivo, { arquivo: `${atras(14)};${t};61;12000;30000;4000;9900;100;0;9500` }, { versaoVista: 0 });
    expect(r).toMatchObject({ versao: 1, repetido: false, financeiro: { criado: true } });
    expect(r.origem).toBe(`origem: sistema da franquia (importado do relatório em ${curta(hoje)})`);
    const a = await resultadoDaSorveteria(db, socio, { de: atras(13), ate: atras(13) });
    const b = await resultadoDaSorveteria(db, socio, { de: atras(14), ate: atras(14) });
    // Tirando o dia, a origem e quem/quando, o painel é o mesmo.
    const semOrigem = (x: ResultadoDaSorveteria) => ({
      ...x,
      de: null,
      ate: null,
      faltam: null,
      ultimo: x.ultimo && { ...x.ultimo, dia: null, origem: null },
      dias: x.dias.map((d) => ({ ...d, dia: null, origem: null, versoes: d.versoes.map((v) => ({ ...v.valores, versao: v.versao, motivo: v.motivo })) })),
    });
    expect(semOrigem(b)).toEqual(semOrigem(a));
    expect(b.dias[0]!.versoes[0]).toMatchObject({ fonte: "exportacao", referencia: "fechamento-teste.csv" });
    expect((await versoes(atras(14)))[0]!.fonte).toBe("exportacao");
    // O mesmo fechamento do dia A, agora pela fonte de arquivo: nada muda (nem versão, nem financeiro, nem painel).
    const repetido = await registrarFechamentoDaSorveteria(db, socio, fonteDeArquivo, { arquivo: `${atras(13)};${t};61;12000;30000;4000;9900;100;0;9500` }, { versaoVista: 1 });
    expect(repetido).toMatchObject({ versao: 1, repetido: true, financeiro: { criado: false } });
    expect(await resultadoDaSorveteria(db, socio, { de: atras(13), ate: atras(13) })).toEqual(a);
    // A fonte de arquivo também passa pela mesma validação (soma das formas) e pela mesma permissão.
    const e = await erroDe(registrarFechamentoDaSorveteria(db, socio, fonteDeArquivo, { arquivo: `${atras(15)};999;1;100;0;0;0;0;0;` }, { versaoVista: 0 }));
    expect(e.message).toContain("não bate com o total");
    expect((await erroDe(registrarFechamentoDaSorveteria(db, financeiro, fonteDeArquivo, { arquivo: `${atras(15)};100;1;100;0;0;0;0;0;` }, { versaoVista: 0 }))).codigo).toBe("sem_permissao");
    // A fonte manual é a da tela.
    expect(FONTE_MANUAL.tipo).toBe("manual");
  });
});

describe("tela de lançamento e painel Hoje", () => {
  it("a tela mostra o dia, quem lançou e as versões; o valor só para quem vê o faturamento", async () => {
    const paraSocio = await telaDoDiaDaSorveteria(db, socio, { dia: atras(2) });
    expect(paraSocio.podeVerValores).toBe(true);
    expect(paraSocio.atual?.versao).toBe(3);
    expect(paraSocio.atual?.valores?.totalCentavos).toBe(35000);
    expect(paraSocio.versoes.map((v) => v.versao)).toEqual([3, 2, 1]);
    for (const quem of [supervisor, gerente]) {
      const t = await telaDoDiaDaSorveteria(db, quem, { dia: atras(2) });
      expect(t.podeVerValores, quem.cargoAtivo!).toBe(false);
      expect(t.atual?.origem).toContain("lançado à mão por");
      for (const v of t.versoes) expect(v.valores, quem.cargoAtivo!).toBeNull();
      // Nenhum número em lugar nenhum da resposta.
      expect(JSON.stringify(t)).not.toMatch(/35000|25000|Centavos/);
    }
    const semDia = await telaDoDiaDaSorveteria(db, supervisor, {});
    expect(semDia.recentes.length).toBe(8);
    expect(semDia.recentes[0]!.dia).toBe(hoje);
    expect(semDia.recentes[1]).toMatchObject({ dia: atras(1), versao: 1, por: supervisor.nome });
    // Ontem já lançado: abre em hoje.
    expect(semDia.dia).toBe(hoje);
    expect(semDia.diaMinimo).toBe(atras(31));
  });

  it("a tela Hoje mostra a sorveteria (período Ontem) com a origem e a data, só para quem vê o faturamento", async () => {
    for (const quem of [socio, investidor, administrador]) {
      const p = await painelDeHoje(db, quem, { periodo: "ontem" });
      expect(p.sorveteria, quem.cargoAtivo!).toMatchObject({ totalCentavos: 119550, atendimentos: 87, diasLancados: 1, podeLancar: true });
      expect(p.sorveteria!.ultimo?.origem).toBe(`origem: sistema da franquia (lançado à mão por ${supervisor.nome} em ${curta(hoje)})`);
    }
    // Hoje (ainda sem lançamento): vazio, com o último dia lançado.
    const h = await painelDeHoje(db, socio, {});
    expect(h.sorveteria).toMatchObject({ diasLancados: 0, totalCentavos: 0 });
    expect(h.sorveteria!.ultimo?.dia).toBe(atras(1));
    // O gerente (não sócio) e o supervisor não recebem a sorveteria no Hoje.
    for (const quem of [gerente, supervisor]) expect((await painelDeHoje(db, quem, { periodo: "ontem" })).sorveteria, quem.cargoAtivo!).toBeNull();
  });
});

describe("validação e permissões no servidor", () => {
  it("dia futuro, mais de 31 dias atrás, soma diferente do total, negativo e quebrado são recusados", async () => {
    const recusa = async (dados: unknown, trecho: string) => {
      const e = await erroDe(lancarDiaDaSorveteria(db, socio, dados));
      expect(e.codigo).toBe("dados_invalidos");
      expect(e.message).toContain(trecho);
    };
    await recusa(corpo(somar(hoje, 1), { dinheiro: 100 }, 1), "ainda não aconteceu");
    await recusa(corpo(atras(32), { dinheiro: 100 }, 1), "31 dias");
    await recusa({ ...corpo(atras(20), { dinheiro: 100 }, 1), totalCentavos: 150 }, "não bate com o total");
    await recusa(corpo(atras(20), { dinheiro: -100 }, 1), "negativo");
    await recusa(corpo(atras(20), { dinheiro: 10.5 }, 1), "Dinheiro");
    await recusa({ ...corpo(atras(20), { dinheiro: 100 }, 1), formas: { dinheiro: 100 } }, "Pix");
    await recusa({ ...corpo(atras(20), { dinheiro: 100 }, 1), extra: 1 }, "");
    await recusa("texto", "Dados inválidos");
    expect((await versoes(atras(20))).length).toBe(0);
  });

  it("lançam: supervisor, gerente, sócios e administrador; os outros são recusados, com a recusa na auditoria", async () => {
    // Quem lança: (supervisor e gerente já lançaram acima) sócio investidor e administrador também.
    expect((await lancarDiaDaSorveteria(db, investidor, corpo(atras(21), { dinheiro: 100 }, 1))).versao).toBe(1);
    expect((await lancarDiaDaSorveteria(db, administrador, corpo(atras(22), { dinheiro: 100 }, 1))).versao).toBe(1);
    // Agora o primeiro lançamento da loja é o dia 22: o 20 (nunca lançado) falta; o 21 e o 22, não.
    expect((await resultadoDaSorveteria(db, socio, { de: atras(22), ate: atras(20) })).faltam).toEqual([atras(20)]);
    for (const cargo of ["financeiro", "caixa", "atendente", "cozinheira", "auxiliar_cozinha", "motoboy", "contador"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await erroDe(lancarDiaDaSorveteria(db, a, corpo(atras(23), { dinheiro: 100 }, 1)))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(telaDoDiaDaSorveteria(db, a, {}))).codigo, cargo).toBe("sem_permissao");
      const reg = await consultarAuditoria(db, socio, { usuarioId: a.usuarioId, acao: "sorveteria.lancar" });
      expect(reg.some((x) => x.resultado === "recusado"), cargo).toBe(true);
    }
    expect((await erroDe(lancarDiaDaSorveteria(db, null, corpo(atras(23), { dinheiro: 100 }, 1)))).codigo).toBe("nao_autenticado");
    expect((await versoes(atras(23))).length).toBe(0);
  });

  it("veem o valor: sócios, administrador e financeiro; o gerente (não sócio) e o supervisor são recusados, com auditoria", async () => {
    for (const quem of [socio, investidor, administrador, financeiro]) expect((await resultadoDaSorveteria(db, quem, { de: atras(1), ate: atras(1) })).totalCentavos, quem.cargoAtivo!).toBe(119550);
    for (const quem of [gerente, supervisor]) {
      expect((await erroDe(resultadoDaSorveteria(db, quem, { de: atras(1), ate: atras(1) }))).codigo, quem.cargoAtivo!).toBe("sem_permissao");
      expect((await erroDe(faturamentoDoPeriodo(db, quem, { de: atras(1), ate: atras(1) }))).codigo, quem.cargoAtivo!).toBe("sem_permissao");
      const reg = await consultarAuditoria(db, socio, { usuarioId: quem.usuarioId, acao: "faturamento.ver" });
      expect(reg.some((x) => x.resultado === "recusado"), quem.cargoAtivo!).toBe(true);
    }
  });

  it("a auditoria do lançamento tem quem, o dia e a versão, mas nunca o valor (o gerente lê a auditoria)", async () => {
    const reg = await consultarAuditoria(db, socio, { usuarioId: supervisor.usuarioId, acao: "sorveteria.lancar" });
    const ok = reg.filter((x) => x.resultado === "permitido");
    expect(ok.length).toBeGreaterThan(0);
    for (const x of ok) {
      expect(x.alvoTipo).toBe("sorveteria_dia");
      expect(JSON.stringify(x.detalhes)).not.toMatch(/centavos|total|valor|\d{4,}/i);
    }
  });
});
