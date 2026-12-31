/**
 * Importar o extrato do banco (E30 PR 13; RC-15; decisão 0079; migração 0232), contra PostgreSQL real e com a gestão no papel de
 * verdade (`erp_app`): permissões cargo por cargo (caixa e gerente que não é sócio não veem nada, decisão 0041), com a recusa na
 * auditoria; o OFX com crédito e débito; o mesmo arquivo de novo (nada novo); o sobreposto (só as linhas novas; o mesmo
 * identificador com outro valor fica divergente e não entra); sem identificador (a ordem entre as linhas iguais do dia); o CSV
 * num modelo de colunas FICTÍCIO (não é o de nenhum banco); o arquivo guardado como veio e baixado igual; grande demais;
 * malicioso (fórmula, DOCTYPE, PDF, outra extensão); a conta (só de banco, ativa, da loja; o mesmo arquivo ou a mesma conta no
 * banco em outra conta, não); duas importações ao mesmo tempo (do mesmo arquivo e de dois que se sobrepõem); a auditoria sem os
 * detalhes para quem não vê o financeiro. Só dados inventados.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  arquivoDoExtrato,
  cadastrarModeloDeExtrato,
  consultarAuditoria,
  estornarImportacaoDoExtrato,
  importarExtrato,
  pode,
  salvarContaFinanceira,
  verExtratos,
  verLinhasDoExtrato,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";
import { csvFicticio, MODELO_FICTICIO, ofxSgml, ofxXml, type LancamentoFicticio } from "./extrato-ficticio";

let db: Banco;
let app: Banco;
let socio: Ator;
let adm: Ator;
let financeiro: Ator;
let programador: Ator;
let hoje: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const b64 = (t: string | Buffer) => (typeof t === "string" ? Buffer.from(t) : t).toString("base64");
/** Um dia de N dias atrás, no dia da loja. */
const diaAtras = async (dias: number) => (await sql<{ d: string }>`SELECT to_char(${hoje}::date - ${dias}::int, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
/** Uma conta de banco nova (cada teste com a sua: o mesmo arquivo não entra em duas contas). */
const contaNova = async (tipo: "banco" | "cartao_credito" = "banco") => {
  const nomeDaConta = nome(tipo === "banco" ? "Banco fictício" : "Cartão fictício");
  return (await salvarContaFinanceira(db, adm, { tipo, nome: nomeDaConta })).contas.find((c) => c.nome === nomeDaConta)!.id;
};
const linhasDaConta = async (conta: number) =>
  (
    await sql<{ dia: string; valor: string; descricao: string; identificador: string | null; ordem: number | null; importacao: number }>`
      SELECT to_char(dia, 'YYYY-MM-DD') AS dia, valor_centavos::text AS valor, descricao, identificador, ordem, importacao_id AS importacao
      FROM fin_extrato_linha WHERE conta_id = ${conta} ORDER BY dia, id`.execute(db)
  ).rows;
const importacoesDaConta = async (conta: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_extrato_importacao WHERE conta_id = ${conta}`.execute(db)).rows[0]!.n;
/** Uma conta no banco inventada e única, só números (o extrato de uma conta no banco só entra numa conta do financeiro; D108). */
const contaNoBanco = () => `${++n}${Math.floor(Math.random() * 1_000_000)}`;

let d1: string;
let d2: string;
let d3: string;
let d4: string;

let daSemente: Record<"socio" | "adm" | "financeiro" | "programador" | "dono", Ator>;
/** Cada teste numa loja nova (o limite é de 20 importações por dia na loja, L7): os mesmos usuários, trabalhando nela. */
let dono: Ator;
const naLoja = (a: Ator, unidadeId: number): Ator => ({ ...a, unidadeId });

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  app = await bancoDoPapel(db, "erp_app");
  daSemente = {
    socio: await atorDoCargo(db, "gerente_geral"),
    adm: await atorDoCargo(db, "administrador"),
    financeiro: await atorDoCargo(db, "financeiro"),
    programador: await atorDoCargo(db, "programador"),
    dono: await atorDoCargo(db, "dono"),
  };
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${daSemente.socio.unidadeId}`.execute(db)).rows[0]!.d;
  [d1, d2, d3, d4] = [await diaAtras(10), await diaAtras(9), await diaAtras(8), await diaAtras(7)];
});
beforeEach(async () => {
  const loja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja do extrato")} FROM unidade WHERE id = ${daSemente.socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  socio = naLoja(daSemente.socio, loja);
  adm = naLoja(daSemente.adm, loja);
  financeiro = naLoja(daSemente.financeiro, loja);
  programador = naLoja(daSemente.programador, loja);
  dono = naLoja(daSemente.dono, loja);
});
afterAll(async () => {
  await app.destroy();
  await db.destroy();
});

describe("permissões (RC-12, decisão 0041): caixa e gerente que não é sócio não veem nada do extrato", () => {
  it("quem não tem financeiro.ver nem financeiro.gerenciar é recusado em tudo, e a recusa fica na auditoria", { timeout: 90_000 }, async () => {
    const conta = await contaNova();
    for (const cargo of ["gerente", "caixa", "supervisor", "atendente", "contador", "cozinheira", "motoboy"]) {
      const a = await atorDoCargo(db, cargo);
      const contar = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND resultado = 'recusado' AND alvo_tipo LIKE 'fin_extrato%'`.execute(db)).rows[0]!.n;
      const antes = await contar();
      expect((await erroDe(verExtratos(app, a))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(verLinhasDoExtrato(app, a, { contaId: String(conta) }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(arquivoDoExtrato(app, a, "1"))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(importarExtrato(app, a, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: "1.00" }])) }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(cadastrarModeloDeExtrato(app, a, { ...MODELO_FICTICIO, nome: nome("Intruso") }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(estornarImportacaoDoExtrato(app, a, { importacaoId: 1, motivo: "Intruso" }))).codigo, cargo).toBe("sem_permissao");
      expect(await contar(), cargo).toBe(antes + 6);
    }
    expect(await importacoesDaConta(conta)).toBe(0);
  });

  it("os sócios, o administrador, o financeiro e o programador importam e veem", { timeout: 90_000 }, async () => {
    for (const a of [socio, dono, adm, financeiro, programador]) {
      const conta = await contaNova();
      const r = await importarExtrato(app, a, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: "1.00", fitid: `P${n}` }], { conta: contaNoBanco() })) });
      expect(r.repetida).toBe(false);
      const v = await verExtratos(app, a, { contaId: String(conta) });
      expect(v.importacoes.map((i) => i.id)).toEqual([r.importacao.id]);
      expect(v.podeImportar).toBe(true);
      expect(v.contas.some((c) => c.id === conta)).toBe(true);
    }
  });
});

describe("importar OFX", () => {
  it("crédito e débito: as linhas, os contadores, o arquivo guardado como veio, a auditoria", async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const texto = ofxSgml(
      [
        { dia: d1, valor: "1500.00", fitid: "C1", nome: "PIX RECEBIDO", memo: "CLIENTE FICTICIO" },
        { dia: d1, valor: "-89.90", fitid: "C2", memo: "TARIFA" },
        { dia: d2, valor: "-1250.35", fitid: "C3", memo: "BOLETO FICTICIO" },
        { dia: d2, valor: "0.00", fitid: "C4", memo: "INFORMATIVO" },
      ],
      { conta: banco, saldo: { valor: "159.75", dia: d2 } },
    );
    const r = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(texto), nome: "extrato marco.OFX" });
    expect(r.repetida).toBe(false);
    expect(r.importacao).toMatchObject({
      contaId: conta,
      formato: "ofx",
      modelo: null,
      nome: "extrato marco.ofx",
      bytes: Buffer.byteLength(texto),
      contaNoBanco: `999/1/${banco}`,
      inicio: d1,
      fim: d2,
      saldoCentavos: 15_975,
      saldoDia: d2,
      linhasNoArquivo: 4,
      novas: 3,
      jaImportadas: 0,
      ignoradas: 1,
      divergentes: 0,
      divergencias: [],
    });
    expect(await linhasDaConta(conta)).toEqual([
      { dia: d1, valor: "150000", descricao: "PIX RECEBIDO - CLIENTE FICTICIO", identificador: "C1", ordem: null, importacao: r.importacao.id },
      { dia: d1, valor: "-8990", descricao: "TARIFA", identificador: "C2", ordem: null, importacao: r.importacao.id },
      { dia: d2, valor: "-125035", descricao: "BOLETO FICTICIO", identificador: "C3", ordem: null, importacao: r.importacao.id },
    ]);
    const v = await verLinhasDoExtrato(app, financeiro, { contaId: String(conta), de: d2 });
    expect(v.linhas.map((l) => [l.dia, l.valorCentavos, l.tipoNoBanco])).toEqual([[d2, -125_035, "DEBIT"]]);
    expect(v.maisLinhas).toBe(false);
    const arquivo = await arquivoDoExtrato(app, financeiro, String(r.importacao.id));
    expect([arquivo.conteudo.equals(Buffer.from(texto)), arquivo.tipo, arquivo.nome]).toEqual([true, "application/x-ofx", "extrato marco.ofx"]);
    const aud = (await sql<{ d: Record<string, unknown> }>`SELECT detalhes AS d FROM auditoria WHERE alvo_tipo = 'fin_extrato_importacao' AND alvo_id = ${String(r.importacao.id)}`.execute(db)).rows;
    expect(aud.map((l) => [l.d.operacao, l.d.novas, l.d.ignoradas])).toEqual([["importar_extrato", 3, 1]]);
  });

  it("o mesmo arquivo de novo: devolve a importação que já existe, sem linha nova", async () => {
    const conta = await contaNova();
    const texto = b64(ofxSgml([{ dia: d1, valor: "10.00", fitid: "M1" }, { dia: d2, valor: "-3.00", fitid: "M2" }], { conta: contaNoBanco() }));
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: texto });
    const b = await importarExtrato(app, socio, { contaId: conta, arquivo: texto, nome: "outro nome.ofx" });
    expect([b.repetida, b.importacao.id, b.importacao.nome]).toEqual([true, a.importacao.id, null]);
    expect(await importacoesDaConta(conta)).toBe(1);
    expect(await linhasDaConta(conta)).toHaveLength(2);
  });

  it("sobreposto: só as linhas novas entram; o mesmo identificador com outro valor fica divergente e não troca nada (OFX 1 e 2)", async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const primeiro: LancamentoFicticio[] = [
      { dia: d1, valor: "100.00", fitid: "S1" },
      { dia: d2, valor: "-20.00", fitid: "S2" },
      { dia: d3, valor: "-5.00", fitid: "S3" },
    ];
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml(primeiro, { conta: banco })) });
    expect(a.importacao.novas).toBe(3);
    const segundo: LancamentoFicticio[] = [
      { dia: d2, valor: "-20.00", fitid: "S2" },
      { dia: d3, valor: "-5.50", fitid: "S3" },
      { dia: d4, valor: "42.00", fitid: "S4" },
      { dia: d4, valor: "-1.00", fitid: "S5" },
    ];
    const b = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml(segundo, { conta: banco })) });
    expect(b.importacao).toMatchObject({ linhasNoArquivo: 4, novas: 2, jaImportadas: 1, divergentes: 1, inicio: d2, fim: d4 });
    expect(b.importacao.divergencias).toEqual([{ linha: expect.any(Number), identificador: "S3", dia: d3, valorCentavos: -550, diaGravado: d3, valorGravadoCentavos: -500 }]);
    expect((await linhasDaConta(conta)).map((l) => [l.identificador, l.valor, l.importacao])).toEqual([
      ["S1", "10000", a.importacao.id],
      ["S2", "-2000", a.importacao.id],
      ["S3", "-500", a.importacao.id],
      ["S4", "4200", b.importacao.id],
      ["S5", "-100", b.importacao.id],
    ]);
    // O mesmo período de novo em OFX 2 (XML), outro arquivo: nada novo.
    const xml = ofxXml(segundo.slice(2).map((l) => ({ ...l })), { conta: banco });
    const c = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(xml.replace("<BANKID>999</BANKID><BRANCHID>0002</BRANCHID>", "<BANKID>999</BANKID><BRANCHID>0001</BRANCHID>")) });
    expect([c.repetida, c.importacao.novas, c.importacao.jaImportadas]).toEqual([false, 0, 2]);
  });

  it("sem identificador do banco: a chave é dia, valor, descrição e a ordem entre as iguais do dia (D90)", async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const tarifa = (dia: string) => ({ dia, valor: "-10.00", fitid: null, memo: "TARIFA FICTICIA" });
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([tarifa(d1), tarifa(d2), tarifa(d2)], { conta: banco })) });
    expect(a.importacao.novas).toBe(3);
    // O dia d2 baixado de novo, agora com uma terceira tarifa igual: só ela entra.
    const b = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([tarifa(d2), tarifa(d2), tarifa(d2), tarifa(d3)], { conta: banco })) });
    expect([b.importacao.novas, b.importacao.jaImportadas]).toEqual([2, 2]);
    expect((await linhasDaConta(conta)).map((l) => [l.dia, l.ordem])).toEqual([
      [d1, 1],
      [d2, 1],
      [d2, 2],
      [d2, 3],
      [d3, 1],
    ]);
  });
});

describe("importar CSV no modelo de colunas (FICTÍCIO: não é o de nenhum banco)", () => {
  it("cadastra o modelo e importa; reimportar sobreposto não duplica; sem identificador vale a ordem do dia", async () => {
    const m = await cadastrarModeloDeExtrato(app, financeiro, { ...MODELO_FICTICIO, nome: nome("Modelo fictício") });
    expect(m).toMatchObject({ separador: ";", linhasAntes: 2, colunaValor: "Valor (R$)", colunaEntrada: null, colunaIdentificador: "Documento" });
    expect((await verExtratos(app, socio)).modelos.some((x) => x.id === m.id)).toBe(true);
    const conta = await contaNova();
    const br = (d: string) => d.split("-").reverse().join("/");
    const csv1 = csvFicticio([
      [br(d1), "PIX RECEBIDO FICTICIO", "1.500,00", "D1"],
      [br(d1), "TARIFA", "-10,00", ""],
      [br(d1), "TARIFA", "-10,00", ""],
      ["", "SALDO DO DIA", "1.480,00", ""],
    ]);
    const a = await importarExtrato(app, financeiro, { contaId: conta, modeloId: m.id, arquivo: b64(csv1), nome: "extrato.csv" });
    expect(a.importacao).toMatchObject({ formato: "csv", modelo: m.nome, linhasNoArquivo: 4, novas: 3, ignoradas: 1, contaNoBanco: null, saldoCentavos: null });
    const csv2 = csvFicticio([
      [br(d1), "TARIFA", "-10,00", ""],
      [br(d1), "TARIFA", "-10,00", ""],
      [br(d2), "=CMD|' /C calc'!A0", "-1,00", "D7"],
    ]);
    const b = await importarExtrato(app, financeiro, { contaId: conta, modeloId: m.id, arquivo: b64(csv2), nome: "extrato.txt" });
    expect([b.importacao.novas, b.importacao.jaImportadas, b.importacao.nome]).toEqual([1, 2, "extrato.csv"]);
    expect((await linhasDaConta(conta)).map((l) => [l.descricao, l.identificador, l.ordem])).toEqual([
      ["PIX RECEBIDO FICTICIO", "D1", null],
      ["TARIFA", null, 1],
      ["TARIFA", null, 2],
      ["'=CMD|' /C calc'!A0", "D7", null],
    ]);
    expect((await arquivoDoExtrato(app, financeiro, String(b.importacao.id))).tipo).toBe("text/csv");
  });

  it("o modelo: nome único, uma coluna de valor OU entrada e saída, colunas diferentes; sem modelo o CSV é recusado", async () => {
    const nomeDoModelo = nome("Modelo único");
    await cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: nomeDoModelo });
    expect((await erroDe(cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: nomeDoModelo.toUpperCase() }))).message).toBe("Já existe um modelo de colunas com este nome.");
    expect((await erroDe(cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: nome("M"), colunaEntrada: "Entrada", colunaSaida: "Saída" }))).message).toMatch(/OU as duas colunas/);
    expect((await erroDe(cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: nome("M"), colunaValor: null, colunaEntrada: "Entrada" }))).message).toMatch(/OU as duas colunas/);
    expect((await erroDe(cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: nome("M"), colunaIdentificador: "data" }))).message).toMatch(/mesmo nome/);
    expect((await erroDe(cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: nome("M"), separador: "x" }))).message).toMatch(/Separador inválido/);
    expect((await erroDe(cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: nome("M"), extra: 1 }))).codigo).toBe("dados_invalidos");
    const conta = await contaNova();
    expect((await erroDe(importarExtrato(app, socio, { contaId: conta, arquivo: b64(csvFicticio([["01/01/2026", "X", "1,00", ""]])) }))).message).toMatch(/escolha o modelo de colunas/);
    expect((await erroDe(importarExtrato(app, socio, { contaId: conta, modeloId: 999_999, arquivo: b64(csvFicticio([["01/01/2026", "X", "1,00", ""]])) }))).codigo).toBe("nao_encontrado");
  });
});

describe("segurança do arquivo", () => {
  /** A mensagem não mostra caminho interno, nome de tabela, de arquivo do sistema nem do banco. */
  const semCaminho = (m: string) => expect(m).not.toMatch(/\/home|\/tmp|\/etc|packages\/|node_modules|\.ts\b|fin_extrato|pg_|sql/i);

  it("no limite: 20 mil lançamentos entram de uma vez, e o mesmo período de novo não grava nada", { timeout: 120_000 }, async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const muitos = Array.from({ length: 20_000 }, (_, i) => ({ dia: [d1, d2, d3, d4][i % 4]!, valor: `${i % 2 ? "-" : ""}${(i % 997) + 1}.${String(i % 100).padStart(2, "0")}`, fitid: i % 5 ? `G${i}` : null, memo: `LANCAMENTO ${i % 50}` }));
    const texto = ofxSgml(muitos, { conta: banco });
    expect(Buffer.byteLength(texto)).toBeLessThan(5 * 1024 * 1024);
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(texto) });
    expect([a.importacao.linhasNoArquivo, a.importacao.novas]).toEqual([20_000, 20_000]);
    const b = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(texto.replace("<TRNUID>1001", "<TRNUID>1002")) });
    expect([b.repetida, b.importacao.novas, b.importacao.jaImportadas]).toEqual([false, 0, 20_000]);
    expect((await linhasDaConta(conta)).length).toBe(20_000);
    const v = await verLinhasDoExtrato(app, socio, { contaId: String(conta), importacaoId: String(a.importacao.id) });
    expect([v.linhas.length, v.maisLinhas]).toEqual([500, true]);
  });

  it("grande demais (mais de 5 MB) e vazio", async () => {
    const conta = await contaNova();
    const grande = await erroDe(importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(Buffer.alloc(5 * 1024 * 1024 + 1, 0x41)) }));
    expect(grande.message).toBe("Arquivo grande demais: o extrato vai até 5 MB. Baixe um período menor.");
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: conta, arquivo: "" }))).message).toBe("Envie o arquivo do extrato.");
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: conta, arquivo: "não é base64!" }))).message).toBe("Arquivo inválido.");
    expect(await importacoesDaConta(conta)).toBe(0);
  });

  it("malicioso ou de outro tipo: recusado com mensagem clara, sem caminho interno, sem gravar nada", async () => {
    const conta = await contaNova();
    const um = ofxSgml([{ dia: d1, valor: "1.00" }], { conta: contaNoBanco() });
    const casos: [string | Buffer, string | null, RegExp][] = [
      [um.replace("<OFX>", '<!DOCTYPE OFX [<!ENTITY x SYSTEM "file:///etc/passwd">]>\n<OFX>'), "x.ofx", /conteúdo não permitido/],
      [um.replace("<MEMO>LANCAMENTO FICTICIO", '<MEMO><img src=x onerror="alert(1)">'), "x.ofx", /Marca inválida/],
      ["%PDF-1.4\n%fictício", "extrato.pdf", /Envie o extrato em OFX ou CSV/],
      ["%PDF-1.4\n%fictício", "extrato.ofx", /não é um extrato OFX nem CSV/],
      [Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), null, /não é um extrato OFX nem CSV/],
      [um, "extrato.exe", /Envie o extrato em OFX ou CSV/],
      [um, "extrato.csv", /diz ser \.csv, mas por dentro é OFX/],
      ["Data;Valor\n01/01/2026;1,00\n", "extrato.ofx", /diz ser \.ofx, mas por dentro não é/],
      [Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(um, "utf16le")]), "x.ofx", /UTF-16/],
      [ofxSgml([{ dia: "2019-01-01", valor: "1.00" }]), null, /data fora do permitido/],
      [ofxSgml([{ dia: d1, valor: "0.00" }]), null, /não tem nenhum lançamento/],
    ];
    for (const [arquivo, nomeDoArquivo, esperado] of casos) {
      const e = await erroDe(importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(arquivo), nome: nomeDoArquivo }));
      expect([e.codigo, e.message], String(esperado)).toEqual(["dados_invalidos", expect.stringMatching(esperado)]);
      semCaminho(e.message);
    }
    expect(await importacoesDaConta(conta)).toBe(0);
  });

  it("a conta: só de banco, ativa e da loja; o mesmo arquivo e a mesma conta no banco não entram em outra conta", async () => {
    const um = (banco: string) => b64(ofxSgml([{ dia: d1, valor: "1.00", fitid: `K${banco}` }], { conta: banco }));
    const cartao = await contaNova("cartao_credito");
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: cartao, arquivo: um(contaNoBanco()) }))).message).toMatch(/só em conta de banco/);
    const desativada = await contaNova();
    await salvarContaFinanceira(db, adm, { id: desativada, ativa: false });
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: desativada, arquivo: um(contaNoBanco()) }))).message).toMatch(/desativada/);
    const outraLoja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja B")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const deFora = (await sql<{ id: number }>`INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES (${outraLoja}, 'banco', ${nome("Banco B")}, ${adm.usuarioId}, ${adm.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: deFora, arquivo: um(contaNoBanco()) }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(verLinhasDoExtrato(app, financeiro, { contaId: "x" }))).message).toBe("Escolha a conta.");

    const banco = contaNoBanco();
    const a = await contaNova();
    const b = await contaNova();
    const arquivo = um(banco);
    await importarExtrato(app, financeiro, { contaId: a, arquivo });
    const mesmo = await erroDe(importarExtrato(app, financeiro, { contaId: b, arquivo }));
    expect(mesmo.message).toMatch(/Este arquivo já foi importado na conta "Banco fictício/);
    // Outro arquivo da mesma conta no banco em outra conta do financeiro; e o de outra conta no banco nesta.
    const outroArquivo = b64(ofxSgml([{ dia: d2, valor: "2.00", fitid: "K2" }], { conta: banco }));
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: b, arquivo: outroArquivo }))).message).toMatch(/já entra na conta "Banco fictício/);
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: a, arquivo: um(contaNoBanco()) }))).message).toMatch(/é de outra conta no banco/);
    expect(await importacoesDaConta(b)).toBe(0);
    // O arquivo de outra loja não se baixa daqui.
    expect((await erroDe(arquivoDoExtrato(app, financeiro, "999999"))).codigo).toBe("nao_encontrado");
    expect((await erroDe(arquivoDoExtrato(app, financeiro, "abc"))).codigo).toBe("nao_encontrado");
  });
});

describe("revisão do PR 787: formatos que se cruzam, estorno da importação, limite por dia", () => {
  const br = (d: string) => d.split("-").reverse().join("/");
  const ddmm = (d: string) => br(d).slice(0, 5);

  it("M1: OFX e CSV (ou dois modelos) do mesmo período não entram em dobro; período que não se cruza entra", async () => {
    const conta = await contaNova();
    const m1 = await cadastrarModeloDeExtrato(app, financeiro, { ...MODELO_FICTICIO, nome: nome("Modelo A") });
    const m2 = await cadastrarModeloDeExtrato(app, financeiro, { ...MODELO_FICTICIO, nome: nome("Modelo B") });
    await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: "10.00", fitid: "X1" }, { dia: d2, valor: "-2.00", fitid: "X2" }], { conta: contaNoBanco() })) });
    const csv = (dia: string, doc: string) => b64(csvFicticio([[br(dia), "PIX FICTICIO", "10,00", doc]]));
    const cruza = await erroDe(importarExtrato(app, financeiro, { contaId: conta, modeloId: m1.id, arquivo: csv(d2, "C1") }));
    expect(cruza.message).toBe(`Esta conta já tem extrato de ${ddmm(d1)} a ${ddmm(d2)} em OFX. Importe no mesmo formato.`);
    // Fora do período do OFX, o CSV entra; outro modelo de CSV no mesmo dia, não.
    await importarExtrato(app, financeiro, { contaId: conta, modeloId: m1.id, arquivo: csv(d4, "C2") });
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: conta, modeloId: m2.id, arquivo: csv(d4, "C3") }))).message).toBe(
      `Esta conta já tem extrato de ${ddmm(d4)} a ${ddmm(d4)} em CSV (modelo "${m1.nome}"). Importe no mesmo formato.`,
    );
    expect((await linhasDaConta(conta)).length).toBe(3);
  });

  it("M2: estornar a importação errada: as linhas deixam de valer e não ocupam o identificador; o arquivo entra de novo", async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const errado = ofxSgml([{ dia: d1, valor: "10.00", fitid: "E1" }, { dia: d2, valor: "-3.00", fitid: "E2" }], { conta: banco });
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(errado) });
    expect((await verLinhasDoExtrato(app, financeiro, { contaId: String(conta) })).linhas).toHaveLength(2);
    expect((await erroDe(estornarImportacaoDoExtrato(app, financeiro, { importacaoId: a.importacao.id, motivo: "" }))).codigo).toBe("dados_invalidos");
    const e = await estornarImportacaoDoExtrato(app, financeiro, { importacaoId: a.importacao.id, motivo: "Era de outro mês" });
    expect(e.estorno).toMatchObject({ motivo: "Era de outro mês", por: expect.any(String), em: expect.any(String) });
    expect([e.incompletas, e.aviso]).toEqual([[], null]);
    expect((await erroDe(estornarImportacaoDoExtrato(app, socio, { importacaoId: a.importacao.id, motivo: "De novo" }))).message).toBe("Esta importação já foi estornada.");
    // Nada se apaga: as linhas continuam gravadas, mas não valem.
    expect(await linhasDaConta(conta)).toHaveLength(2);
    expect((await verLinhasDoExtrato(app, financeiro, { contaId: String(conta) })).linhas).toEqual([]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_extrato_linha_valida WHERE conta_id = ${conta}`.execute(db)).rows[0]!.n).toBe(0);
    // O arquivo certo (com os mesmos identificadores) entra inteiro; o mesmo arquivo errado também entraria de novo.
    const certo = ofxSgml([{ dia: d1, valor: "10.00", fitid: "E1" }, { dia: d2, valor: "-3.50", fitid: "E2" }, { dia: d3, valor: "1.00", fitid: "E3" }], { conta: banco });
    const b = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(certo) });
    expect([b.repetida, b.importacao.novas, b.importacao.jaImportadas, b.importacao.divergentes]).toEqual([false, 3, 0, 0]);
    expect((await verLinhasDoExtrato(app, financeiro, { contaId: String(conta) })).linhas.map((l) => [l.identificador, l.valorCentavos])).toEqual([
      ["E1", 1000],
      ["E2", -350],
      ["E3", 100],
    ]);
    expect((await sql<{ g: number[] }>`SELECT array_agg(geracao ORDER BY id) AS g FROM fin_extrato_linha WHERE conta_id = ${conta} AND identificador = 'E1'`.execute(db)).rows[0]!.g).toEqual([0, 1]);
    // O estorno da importação de outra loja não se faz daqui; a auditoria registra o estorno.
    expect((await erroDe(estornarImportacaoDoExtrato(app, naLoja(financeiro, daSemente.financeiro.unidadeId!), { importacaoId: b.importacao.id, motivo: "De fora" }))).codigo).toBe("nao_encontrado");
    const aud = (await sql<{ d: { operacao: string } }>`SELECT detalhes AS d FROM auditoria WHERE alvo_tipo = 'fin_extrato_importacao' AND alvo_id = ${String(a.importacao.id)} ORDER BY id`.execute(db)).rows;
    expect(aud.map((x) => x.d.operacao)).toEqual(["importar_extrato", "estornar_importacao_do_extrato"]);
    // A lista mostra as duas, a estornada com o estorno.
    expect((await verExtratos(app, socio, { contaId: String(conta) })).importacoes.map((i) => i.estorno !== null)).toEqual([false, true]);
  });

  it("M1 (2ª rodada), roteiro da sobreposição: estornar avisa quem ficou incompleto, e reenviar o arquivo completa", async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const arquivoA = b64(ofxSgml([{ dia: d1, valor: "10.00", fitid: "S1" }, { dia: d2, valor: "-2.00", fitid: "S2" }], { conta: banco }));
    const arquivoB = b64(ofxSgml([{ dia: d2, valor: "-2.00", fitid: "S2" }, { dia: d3, valor: "5.00", fitid: "S3" }], { conta: banco }));
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: arquivoA });
    const b = await importarExtrato(app, financeiro, { contaId: conta, arquivo: arquivoB });
    expect([b.importacao.novas, b.importacao.jaImportadas]).toEqual([1, 1]);
    const e = await estornarImportacaoDoExtrato(app, financeiro, { importacaoId: a.importacao.id, motivo: "Arquivo da conta errada" });
    expect([e.incompletas, e.aviso]).toEqual([[b.importacao.id], `A importação ${b.importacao.id} tinha linhas desta. Envie de novo esse arquivo para completar.`]);
    // O S2 ficou sem linha que vale: o mesmo arquivo B de novo completa (uma importação nova, só com o S2, na geração seguinte).
    const c = await importarExtrato(app, financeiro, { contaId: conta, arquivo: arquivoB });
    expect([c.repetida, c.importacao.novas, c.importacao.jaImportadas]).toEqual([false, 1, 1]);
    expect((await sql<{ g: number }>`SELECT geracao AS g FROM fin_extrato_importacao WHERE id = ${c.importacao.id}`.execute(db)).rows[0]!.g).toBe(1);
    expect((await verLinhasDoExtrato(app, financeiro, { contaId: String(conta) })).linhas.map((l) => l.identificador)).toEqual(["S2", "S3"]);
    // Completo, o mesmo arquivo de novo é só o que já está.
    const d = await importarExtrato(app, financeiro, { contaId: conta, arquivo: arquivoB });
    expect([d.repetida, d.importacao.id]).toEqual([true, c.importacao.id]);
    // E o arquivo A (estornado) de novo traz só o S1.
    expect((await importarExtrato(app, financeiro, { contaId: conta, arquivo: arquivoA })).importacao.novas).toBe(1);
    expect((await verLinhasDoExtrato(app, financeiro, { contaId: String(conta) })).linhas.map((l) => l.identificador)).toEqual(["S1", "S2", "S3"]);
  });

  it("M1 (2ª rodada), roteiro da divergência: estornei a linha errada e reenviei o arquivo certo; a certa entra", async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const errado = b64(ofxSgml([{ dia: d1, valor: "10.00", fitid: "E1" }, { dia: d2, valor: "-3.00", fitid: "E2" }], { conta: banco }));
    const certo = b64(ofxSgml([{ dia: d1, valor: "10.00", fitid: "E1" }, { dia: d2, valor: "-3.50", fitid: "E2" }, { dia: d3, valor: "1.00", fitid: "E3" }], { conta: banco }));
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: errado });
    const b = await importarExtrato(app, financeiro, { contaId: conta, arquivo: certo });
    expect([b.importacao.novas, b.importacao.jaImportadas, b.importacao.divergentes]).toEqual([1, 1, 1]);
    const outro = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d2, valor: "-3.00", fitid: "E2" }, { dia: d4, valor: "7.00", fitid: "E4" }], { conta: banco })) });
    const e = await estornarImportacaoDoExtrato(app, financeiro, { importacaoId: a.importacao.id, motivo: "O valor da E2 estava errado" });
    expect(e.incompletas).toEqual([b.importacao.id, outro.importacao.id]);
    expect(e.aviso).toBe(`As importações ${b.importacao.id} e ${outro.importacao.id} tinham linhas desta. Envie de novo esses arquivos para completar.`);
    const c = await importarExtrato(app, financeiro, { contaId: conta, arquivo: certo });
    expect([c.repetida, c.importacao.novas, c.importacao.divergentes]).toEqual([false, 2, 0]);
    expect((await verLinhasDoExtrato(app, financeiro, { contaId: String(conta) })).linhas.map((l) => [l.identificador, l.valorCentavos])).toEqual([
      ["E1", 1000],
      ["E2", -350],
      ["E3", 100],
      ["E4", 700],
    ]);
  });

  it("leves do PR 787 (no PR 14): L1, a divergente entra no aviso mesmo sem o período cruzar; L3, a que não dá para ler de novo também (nada pula em silêncio)", async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    // A: a E1 no dia d1. B: a mesma E1 noutro dia (d4, divergente) e a E5; o período de B (d4) não cruza o de A (d1).
    const a = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: "10.00", fitid: "V1" }], { conta: banco })) });
    const b = await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d4, valor: "10.00", fitid: "V1" }, { dia: d4, valor: "5.00", fitid: "V5" }], { conta: banco })) });
    expect([b.importacao.inicio, b.importacao.fim, b.importacao.novas, b.importacao.divergentes]).toEqual([d4, d4, 1, 1]);
    // C: uma importação cujo arquivo o leitor de hoje não lê mais (gravada direto, como se fosse de um leitor antigo), no período de A.
    const c = (
      await sql<{ id: number }>`
        INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por)
        VALUES (${financeiro.unidadeId}, ${conta}, 'ofx', ${Buffer.from("isto não é mais um OFX")}, ${d1}::date, ${d1}::date, 1, 0, 1, 0, 0, ${financeiro.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    const e = await estornarImportacaoDoExtrato(app, financeiro, { importacaoId: a.importacao.id, motivo: "Dia errado" });
    expect([e.incompletas, e.naoConferidas]).toEqual([[b.importacao.id], [c]]);
    expect(e.aviso).toBe(
      `A importação ${b.importacao.id} tinha linhas desta. Envie de novo esse arquivo para completar. Não deu para ler de novo o arquivo da importação ${c}: confira se ela ficou incompleta e, se ficou, envie o arquivo de novo.`,
    );
  });

  it("L7: até 20 importações por dia na loja", { timeout: 60_000 }, async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    for (let i = 0; i < 20; i++) await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: `${i + 1}.00`, fitid: `L${i}` }], { conta: banco })) });
    const e = await erroDe(importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: "99.00", fitid: "L99" }], { conta: banco })) }));
    expect(e.message).toBe("Limite de 20 importações de extrato por dia nesta loja. Tente de novo amanhã.");
    // O mesmo arquivo de novo não conta (devolve o que já existe).
    expect((await importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: "1.00", fitid: "L0" }], { conta: banco })) })).repetida).toBe(true);
    expect(await importacoesDaConta(conta)).toBe(20);
  });

  it("B1 e M3 pelo caminho de verdade: nada é gravado", async () => {
    const conta = await contaNova();
    const m = await cadastrarModeloDeExtrato(app, financeiro, { ...MODELO_FICTICIO, nome: nome("Modelo B1") });
    const deslocada = csvFicticio([[br(d1), "PIX FICTICIO", "10,00", "D1", "99,00"]]);
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: conta, modeloId: m.id, arquivo: b64(deslocada) }))).message).toMatch(/^Linha 4: tem mais colunas que o cabeçalho/);
    const repetida = ofxSgml([{ dia: d1, valor: "1.00", fitid: "R", memo: "UMA" }, { dia: d1, valor: "1.00", fitid: "R", memo: "OUTRA" }]);
    expect((await erroDe(importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(repetida) }))).message).toMatch(/"R" nas linhas \d+ e \d+/);
    expect(await importacoesDaConta(conta)).toBe(0);
  });
});

describe("ao mesmo tempo", () => {
  it("o mesmo arquivo duas vezes ao mesmo tempo: uma importação, as linhas uma vez; a outra devolve a mesma", { timeout: 60_000 }, async () => {
    const conta = await contaNova();
    const lancamentos = Array.from({ length: 300 }, (_, i) => ({ dia: i % 2 ? d1 : d2, valor: `${i % 3 ? "-" : ""}${i + 1}.25`, fitid: `Z${i}` }));
    const arquivo = b64(ofxSgml(lancamentos, { conta: contaNoBanco() }));
    const app2 = await bancoDoPapel(db, "erp_app");
    try {
      const [x, y] = await Promise.all([importarExtrato(app, financeiro, { contaId: conta, arquivo }), importarExtrato(app2, socio, { contaId: conta, arquivo })]);
      expect([x.repetida, y.repetida].sort()).toEqual([false, true]);
      expect(x.importacao.id).toBe(y.importacao.id);
    } finally {
      await app2.destroy();
    }
    expect(await importacoesDaConta(conta)).toBe(1);
    expect(await linhasDaConta(conta)).toHaveLength(300);
  });

  it("dois arquivos que se sobrepõem, ao mesmo tempo: nenhuma linha duplicada", { timeout: 60_000 }, async () => {
    const conta = await contaNova();
    const banco = contaNoBanco();
    const todos = Array.from({ length: 200 }, (_, i) => ({ dia: i < 100 ? d1 : d2, valor: `-${i + 1}.00`, fitid: i % 4 ? `Y${i}` : null, memo: `LINHA ${i % 10}` }));
    const app2 = await bancoDoPapel(db, "erp_app");
    try {
      const [x, y] = await Promise.all([
        importarExtrato(app, financeiro, { contaId: conta, arquivo: b64(ofxSgml(todos.slice(0, 150), { conta: banco })) }),
        importarExtrato(app2, financeiro, { contaId: conta, arquivo: b64(ofxSgml(todos.slice(50), { conta: banco })) }),
      ]);
      expect(x.importacao.novas + y.importacao.novas).toBe(200);
      expect(x.importacao.jaImportadas + y.importacao.jaImportadas).toBe(100);
    } finally {
      await app2.destroy();
    }
    const linhas = await linhasDaConta(conta);
    expect(linhas).toHaveLength(200);
    expect(new Set(linhas.map((l) => `${l.identificador}|${l.valor}`)).size).toBe(200);
  });
});

describe("auditoria (regra fin_ da 0079)", () => {
  it("quem não vê o financeiro não vê os detalhes da importação nem do modelo", async () => {
    const conta = await contaNova();
    const segredo = nome("ArquivoSecreto");
    await importarExtrato(app, socio, { contaId: conta, arquivo: b64(ofxSgml([{ dia: d1, valor: "1.00", fitid: segredo }], { conta: contaNoBanco() })), nome: `${segredo}.ofx` });
    await cadastrarModeloDeExtrato(app, socio, { ...MODELO_FICTICIO, nome: `${segredo} modelo` });
    const doExtrato = (l: { alvoTipo: string | null }) => typeof l.alvoTipo === "string" && l.alvoTipo.startsWith("fin_extrato");
    expect(JSON.stringify((await consultarAuditoria(db, await atorDoCargo(db, "dono"), { usuarioId: socio.usuarioId, limite: 200 })).filter(doExtrato))).toContain(segredo);
    const semFinanceiro = CARGOS.filter((cargo) => pode(cargo, "auditoria.ver") && !pode(cargo, "financeiro.ver"));
    expect(semFinanceiro).toContain("gerente");
    for (const cargo of semFinanceiro) {
      const vistos = (await consultarAuditoria(db, await atorDoCargo(db, cargo), { usuarioId: socio.usuarioId, limite: 200 })).filter(doExtrato);
      expect(vistos.length, cargo).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(vistos), cargo).not.toContain(segredo);
    }
  });
});
