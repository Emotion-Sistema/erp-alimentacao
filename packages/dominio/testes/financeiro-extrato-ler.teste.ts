/**
 * O leitor do extrato (E30 PR 13; decisão 0079), sem banco: OFX 1 (SGML) e 2 (XML) com crédito e débito, valor em centavos por
 * texto, a ordem das linhas iguais sem identificador, o mesmo identificador repetido no arquivo, o cartão de crédito e as duas
 * contas recusados; o CSV num modelo de colunas FICTÍCIO (não é o de nenhum banco); e o que é recusado: codificação estranha,
 * caractere de controle, marca estranha, DOCTYPE e ENTITY, arquivo cortado, datas absurdas, valor inválido. A fórmula de
 * planilha (=CMD) vira texto com apóstrofo. Só dados inventados.
 */
import { describe, expect, it } from "vitest";
import { lerCsvDoExtrato, lerOfx, pareceBinario, pareceOfx } from "../src/financeiro-extrato-ler";
import { EXTRATO_LINHAS_MAXIMO } from "../src/financeiro-extrato-comum";
import { csvFicticio, MODELO_FICTICIO, ofxSgml, ofxXml } from "./extrato-ficticio";

const AMANHA = "2026-12-31";
const b = (t: string, codificacao: BufferEncoding = "utf8") => Buffer.from(t, codificacao);
const erro = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("não recusou");
};

describe("OFX", () => {
  it("1.02 (SGML): crédito e débito, centavos por texto, conta no banco e saldo", () => {
    const r = lerOfx(
      b(
        ofxSgml(
          [
            { dia: "2026-03-02", valor: "1500.00", fitid: "A1", nome: "PIX RECEBIDO", memo: "CLIENTE FICTICIO" },
            { dia: "2026-03-02", valor: "-89.9", fitid: "A2", memo: "TARIFA" },
            { dia: "2026-03-03", valor: "-0.01", fitid: "A3" },
            { dia: "2026-03-03", valor: "0.00", fitid: "A4" },
          ],
          { saldo: { valor: "-1410.09", dia: "2026-03-03" } },
        ),
      ),
      AMANHA,
    );
    expect(r.formato).toBe("ofx");
    // A conta no banco só pelos números, sem os zeros da frente (D108).
    expect(r.contaNoBanco).toBe("999/1/123456");
    expect(r.saldo).toEqual({ centavos: -141_009, dia: "2026-03-03" });
    expect(r.linhas.map((l) => [l.dia, l.valorCentavos, l.identificador, l.descricao, l.tipoNoBanco, l.ordem])).toEqual([
      ["2026-03-02", 150_000, "A1", "PIX RECEBIDO - CLIENTE FICTICIO", "CREDIT", null],
      ["2026-03-02", -8_990, "A2", "TARIFA", "DEBIT", null],
      ["2026-03-03", -1, "A3", "LANCAMENTO FICTICIO", "DEBIT", null],
    ]);
    expect([r.noArquivo, r.ignoradas, r.repetidasNoArquivo]).toEqual([4, 1, 0]);
    // O número da linha no arquivo, para a pessoa achar.
    expect(r.linhas[0]!.linha).toBeGreaterThan(20);
  });

  it("2.x (XML), vírgula no valor, entidades e Windows-1252 quando o cabeçalho diz", () => {
    const x = lerOfx(b(ofxXml([{ dia: "2026-03-05", valor: "12,34", fitid: "X1", memo: "P&amp;G &#233; &lt;b&gt;" }])), AMANHA);
    expect(x.linhas.map((l) => [l.valorCentavos, l.descricao, l.identificador])).toEqual([[1234, "P&G é <b>", "X1"]]);
    expect(x.contaNoBanco).toBe("999/2/77771");
    expect(lerOfx(b(ofxSgml([{ dia: "2026-03-05", valor: "1.00" }], { conta: "00123-4" })), AMANHA).contaNoBanco).toBe(lerOfx(b(ofxSgml([{ dia: "2026-03-05", valor: "2.00" }], { conta: "1234" })), AMANHA).contaNoBanco);
    const latin = lerOfx(b(ofxSgml([{ dia: "2026-03-05", valor: "-5.00", memo: "PADARIA SÃO JOÃO" }]), "latin1"), AMANHA);
    expect(latin.linhas[0]!.descricao).toBe("PADARIA SÃO JOÃO");
    // Sem CHARSET de Windows no cabeçalho, o que não é UTF-8 é recusado.
    expect(erro(() => lerOfx(b(ofxSgml([{ dia: "2026-03-05", valor: "-5.00", memo: "SÃO" }], { charset: "NONE" }), "latin1"), AMANHA))).toMatch(/não está em UTF-8/);
  });

  it("sem identificador: a ordem entre as linhas iguais do dia; o mesmo identificador repetido no arquivo conta uma vez", () => {
    const r = lerOfx(
      b(
        ofxSgml([
          { dia: "2026-03-02", valor: "-10.00", fitid: null, memo: "TARIFA" },
          { dia: "2026-03-02", valor: "-10.00", fitid: null, memo: "TARIFA" },
          { dia: "2026-03-02", valor: "-10.00", fitid: null, memo: "OUTRA" },
          { dia: "2026-03-03", valor: "-10.00", fitid: null, memo: "TARIFA" },
          { dia: "2026-03-04", valor: "7.00", fitid: "R1" },
          { dia: "2026-03-04", valor: "7.00", fitid: "R1" },
        ]),
      ),
      AMANHA,
    );
    expect(r.linhas.map((l) => [l.dia, l.descricao, l.ordem, l.identificador])).toEqual([
      ["2026-03-02", "TARIFA", 1, null],
      ["2026-03-02", "TARIFA", 2, null],
      ["2026-03-02", "OUTRA", 1, null],
      ["2026-03-03", "TARIFA", 1, null],
      ["2026-03-04", "LANCAMENTO FICTICIO", null, "R1"],
    ]);
    expect([r.noArquivo, r.repetidasNoArquivo]).toEqual([6, 1]);
    expect(erro(() => lerOfx(b(ofxSgml([{ dia: "2026-03-04", valor: "7.00", fitid: "R1" }, { dia: "2026-03-04", valor: "8.00", fitid: "R1" }])), AMANHA))).toMatch(/dados diferentes: "R1" nas linhas \d+ e \d+/);
  });

  it("recusa: cartão de crédito, duas contas, outra moeda, arquivo cortado, marca fora de ordem, texto solto", () => {
    const um = ofxSgml([{ dia: "2026-03-02", valor: "1.00" }]);
    expect(erro(() => lerOfx(b(um.replace(/STMTRS>/g, "CCSTMTRS>").replace("BANKMSGSRSV1", "CREDITCARDMSGSRSV1").replace("</BANKMSGSRSV1", "</CREDITCARDMSGSRSV1")), AMANHA))).toMatch(/cartão de crédito/);
    const corpo = /<STMTTRNRS>[\s\S]*<\/STMTTRNRS>/.exec(um)![0];
    expect(erro(() => lerOfx(b(um.replace(corpo, corpo + corpo)), AMANHA))).toMatch(/mais de uma conta/);
    expect(erro(() => lerOfx(b(ofxSgml([{ dia: "2026-03-02", valor: "1.00" }], { moeda: "USD" })), AMANHA))).toMatch(/outra moeda \(USD\)/);
    expect(erro(() => lerOfx(b(um.slice(0, um.indexOf("</BANKTRANLIST>"))), AMANHA))).toMatch(/incompleto/);
    expect(erro(() => lerOfx(b(um.replace("</BANKTRANLIST>", "</STMTRS></BANKTRANLIST>")), AMANHA))).toMatch(/fora de ordem/);
    expect(erro(() => lerOfx(b(um.replace("<BANKTRANLIST>", "<BANKTRANLIST>\nTEXTO SOLTO")), AMANHA))).toMatch(/texto fora de um campo/);
    expect(erro(() => lerOfx(b(um.replace("</OFX>", "</OFX>\n<OFX>")), AMANHA))).toMatch(/depois do <\/OFX>/);
  });

  it("arquivo malicioso: marca estranha, script, DOCTYPE, ENTITY e CDATA são recusados; nada é executado", () => {
    const um = ofxSgml([{ dia: "2026-03-02", valor: "1.00" }]);
    expect(erro(() => lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", '<MEMO><img src=x onerror="alert(1)">')), AMANHA))).toMatch(/Marca inválida no arquivo OFX, na linha \d+/);
    // <script> é uma marca que o OFX não conhece: vira um campo qualquer, ignorado (nada é executado nem guardado na linha).
    const script = lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO><script>alert(1)</script>")), AMANHA);
    expect(script.linhas.map((l) => l.descricao)).toEqual(["Sem descrição"]);
    // O fechamento de uma marca que o leitor não conhece: ela agrega o que veio depois dela (os campos de dentro não viram campos
    // do lançamento, L4); sem a marca aberta antes, o arquivo é recusado.
    const ext = lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO>x\n<BANCO.EXT>\n<TRNAMT>999.00\n<MEMO>OUTRA\n</BANCO.EXT>")), AMANHA);
    expect(ext.linhas.map((l) => [l.descricao, l.valorCentavos])).toEqual([["x", 100]]);
    expect(erro(() => lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO>x</script>")), AMANHA))).toMatch(/<\/SCRIPT> fora de lugar/);
    // L4 (2ª rodada): uma marca do banco com outra de mesmo nome dentro, já fechada, não deixa o campo de dentro escapar.
    const mesmoNome = lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO>x\n<B.EXT>\n<TRNAMT>999.00\n<B.EXT>\n</B.EXT>\n</B.EXT>")), AMANHA);
    expect(mesmoNome.linhas.map((l) => [l.descricao, l.valorCentavos])).toEqual([["x", 100]]);
    const dentroComValor = lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO>x\n<B.EXT>\n<B.EXT>y\n<TRNAMT>999.00\n</B.EXT>")), AMANHA);
    expect(dentroComValor.linhas.map((l) => [l.descricao, l.valorCentavos])).toEqual([["x", 100]]);
    // <MARCA/> vazia (OFX 2) e o valor sem o zero na frente.
    expect(lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO/>").replace("<TRNAMT>1.00", "<TRNAMT>-.5")), AMANHA).linhas.map((l) => [l.descricao, l.valorCentavos])).toEqual([["Sem descrição", -50]]);
    expect(erro(() => lerOfx(b(um.replace("<OFX>", '<!DOCTYPE OFX [<!ENTITY x SYSTEM "file:///etc/passwd">]>\n<OFX>')), AMANHA))).toMatch(/conteúdo não permitido/);
    expect(erro(() => lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO><![CDATA[x]]>")), AMANHA))).toMatch(/conteúdo não permitido/);
    expect(erro(() => lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO><!-- x -->")), AMANHA))).toMatch(/conteúdo não permitido/);
    // Muitas marcas umas dentro das outras.
    expect(erro(() => lerOfx(b(um.replace("<BANKTRANLIST>", "<BANKTRANLIST>" + "<BAL>".repeat(40))), AMANHA))).toMatch(/marcas demais/);
    // Marca desconhecida é um campo qualquer (ignorado), não muda nada.
    const desconhecida = lerOfx(b(um.replace("<MEMO>", "<XYZ.EXT>valor qualquer\n<MEMO>")), AMANHA);
    expect(desconhecida.linhas).toHaveLength(1);
    // A fórmula de planilha na descrição e no identificador vira texto.
    const formula = lerOfx(b(ofxSgml([{ dia: "2026-03-02", valor: "1.00", fitid: "=1+1", memo: "=CMD|' /C calc'!A0" }])), AMANHA);
    expect([formula.linhas[0]!.descricao, formula.linhas[0]!.identificador]).toEqual(["'=CMD|' /C calc'!A0", "'=1+1"]);
  });

  it("L4: cada campo na profundidade certa; segunda lista de lançamentos, campo repetido e extrato fora do lugar recusam", () => {
    const um = ofxSgml([{ dia: "2026-03-02", valor: "1.00" }]);
    const lista = /<BANKTRANLIST>[\s\S]*<\/BANKTRANLIST>/.exec(um)![0];
    expect(erro(() => lerOfx(b(um.replace(lista, lista + "\n" + lista)), AMANHA))).toMatch(/mais de uma lista de lançamentos/);
    expect(erro(() => lerOfx(b(um.replace("<TRNAMT>1.00", "<TRNAMT>1.00\n<TRNAMT>900.00")), AMANHA))).toMatch(/o lançamento tem o campo TRNAMT duas vezes/);
    expect(erro(() => lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", "<MEMO>A\n<MEMO>B")), AMANHA))).toMatch(/campo MEMO duas vezes/);
    // O extrato (STMTRS) fora do caminho OFX > BANKMSGSRSV1 > STMTTRNRS.
    const st = /<STMTRS>[\s\S]*<\/STMTRS>/.exec(um)![0];
    expect(erro(() => lerOfx(b(um.replace(st, "").replace("</SONRS>", `</SONRS>\n${st}`)), AMANHA))).toMatch(/STMTRS\) está fora do lugar/);
    // Lançamento fora da lista (dentro de uma marca própria do banco que agrega).
    expect(erro(() => lerOfx(b(um.replace("</BANKTRANLIST>", "<X.EXT>\n<STMTTRN>\n<TRNAMT>5.00\n</STMTTRN>\n</X.EXT>\n</BANKTRANLIST>")), AMANHA))).toMatch(/fora da lista de lançamentos/);
  });

  it("M3: o mesmo identificador com o mesmo dia e valor e outra descrição recusa o arquivo, com as linhas em conflito", () => {
    const e = erro(() =>
      lerOfx(
        b(
          ofxSgml([
            { dia: "2026-03-02", valor: "1.00", fitid: "M", memo: "UMA" },
            { dia: "2026-03-02", valor: "1.00", fitid: "M", memo: "OUTRA" },
            { dia: "2026-03-03", valor: "2.00", fitid: "N" },
            { dia: "2026-03-04", valor: "2.00", fitid: "N" },
          ]),
        ),
        AMANHA,
      ),
    );
    expect(e).toMatch(/^O mesmo identificador do banco aparece com dados diferentes: "M" nas linhas \d+ e \d+; "N" nas linhas \d+ e \d+\. /);
  });

  it("recusa codificação estranha e caractere de controle", () => {
    const um = ofxSgml([{ dia: "2026-03-02", valor: "1.00" }]);
    expect(erro(() => lerOfx(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(um, "utf16le")]), AMANHA))).toMatch(/UTF-16/);
    expect(erro(() => lerOfx(b(um.replace("LANCAMENTO", "LANC\u0007AMENTO")), AMANHA))).toMatch(/caractere de controle na linha \d+/);
    expect(erro(() => lerOfx(Buffer.concat([b(um.replace("LANCAMENTO FICTICIO", "X")), Buffer.from([0x81])]), AMANHA))).toMatch(/nem UTF-8 nem Windows-1252/);
    expect(erro(() => lerOfx(Buffer.concat([b(um), Buffer.from([0])]), AMANHA))).toMatch(/byte zero/);
  });

  it("recusa datas absurdas e valores inválidos, com o número da linha", () => {
    const com = (dia: string, valor = "1.00") => () => lerOfx(b(ofxSgml([{ dia, valor }])), AMANHA);
    expect(erro(com("2019-12-31"))).toMatch(/Linha \d+: data fora do permitido \(31\/12\/2019\)/);
    expect(erro(com("2027-01-01"))).toMatch(/data fora do permitido/);
    expect(erro(com("2026-02-30"))).toMatch(/data inválida/);
    expect(lerOfx(b(ofxSgml([{ dia: AMANHA, valor: "1.00" }])), AMANHA).linhas).toHaveLength(1);
    expect(erro(com("2026-03-02", "1.005"))).toMatch(/mais de 2 casas/);
    expect(lerOfx(b(ofxSgml([{ dia: "2026-03-02", valor: "-1.2500" }])), AMANHA).linhas[0]!.valorCentavos).toBe(-125);
    expect(erro(com("2026-03-02", "1e5"))).toMatch(/valor inválido/);
    expect(erro(com("2026-03-02", "-"))).toMatch(/valor inválido/);
    expect(erro(com("2026-03-02", "."))).toMatch(/valor inválido/);
    expect(erro(com("2026-03-02", "1,234.00"))).toMatch(/valor inválido/);
    expect(erro(com("2026-03-02", "1000000001.00"))).toMatch(/grande demais/);
  });

  it("L1: uma marca do banco com 200 mil marcas dentro não estoura a pilha", { timeout: 30_000 }, () => {
    const um = ofxSgml([{ dia: "2026-03-02", valor: "1.00" }]);
    const dentro = "<A>1\n".repeat(200_000);
    const r = lerOfx(b(um.replace("<MEMO>LANCAMENTO FICTICIO", `<MEMO>x\n<B.EXT>\n${dentro}</B.EXT>`)), AMANHA);
    expect(r.linhas.map((l) => [l.descricao, l.valorCentavos])).toEqual([["x", 100]]);
  });

  it("até 20 mil lançamentos por arquivo", () => {
    const muitos = Array.from({ length: EXTRATO_LINHAS_MAXIMO + 1 }, (_, i) => ({ dia: "2026-03-02", valor: "1.00", fitid: `M${i}` }));
    expect(erro(() => lerOfx(b(ofxSgml(muitos)), AMANHA))).toMatch(/20\.001 lançamentos; o máximo é 20\.000/);
  });

  it("o tipo pelo conteúdo", () => {
    expect(pareceOfx(b(`\ufeff\n  ${ofxSgml([])}`))).toBe(true);
    expect(pareceOfx(b(ofxXml([])))).toBe(true);
    expect(pareceOfx(b("<ofx>"))).toBe(true);
    expect(pareceOfx(b(csvFicticio([])))).toBe(false);
    expect(pareceBinario(b("%PDF-1.4 ..."))).toBe(true);
    expect(pareceBinario(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    expect(pareceBinario(b(csvFicticio([])))).toBe(false);
  });
});

describe("CSV no modelo de colunas (FICTÍCIO: não é o de nenhum banco)", () => {
  it("lê data, valor com milhar, descrição e identificador; pula as linhas antes do cabeçalho; ignora linha sem data e valor zero", () => {
    const r = lerCsvDoExtrato(
      b(
        csvFicticio([
          ["02/03/2026", "PIX RECEBIDO FICTICIO", "1.500,00", "D1"],
          ["02/03/2026", '"TARIFA; PACOTE ""MENSAL"""', "-89,90", ""],
          ["02/03/2026", "TARIFA AVULSA", "R$ -89,90", ""],
          ["", "SALDO DO DIA", "1.320,20", ""],
          ["03/03/2026 10:22", "ZERADO", "0,00", "D9"],
          ["03/03/2026", "  ESPAÇOS   DEMAIS ", "+10", "D3"],
        ]),
      ),
      MODELO_FICTICIO,
      AMANHA,
    );
    expect(r.formato).toBe("csv");
    expect(r.linhas.map((l) => [l.linha, l.dia, l.valorCentavos, l.descricao, l.identificador, l.ordem])).toEqual([
      [4, "2026-03-02", 150_000, "PIX RECEBIDO FICTICIO", "D1", null],
      [5, "2026-03-02", -8_990, 'TARIFA; PACOTE "MENSAL"', null, 1],
      [6, "2026-03-02", -8_990, "TARIFA AVULSA", null, 1],
      [9, "2026-03-03", 1_000, "ESPAÇOS DEMAIS", "D3", null],
    ]);
    expect([r.noArquivo, r.ignoradas]).toEqual([6, 2]);
  });

  it("entrada e saída em colunas separadas, ponto nos centavos, data aaaa-mm-dd com hora, Windows-1252", () => {
    const modelo = { ...MODELO_FICTICIO, separador: "," as const, linhasAntes: 0, formatoData: "aaaa-mm-dd" as const, decimal: "." as const, codificacao: "windows-1252" as const, colunaValor: null, colunaEntrada: "Entrada", colunaSaida: "Saída", colunaIdentificador: null };
    const texto = 'Data,Histórico,Entrada,Saída\n2026-03-02T10:00:00-03:00,DEPÓSITO,"1,500.00",\n2026-03-02,PÃO,,25.5\n2026-03-02,PÃO,,-25.50\n';
    const r = lerCsvDoExtrato(b(texto, "latin1"), modelo, AMANHA);
    expect(r.linhas.map((l) => [l.valorCentavos, l.descricao, l.ordem])).toEqual([
      [150_000, "DEPÓSITO", 1],
      [-2_550, "PÃO", 1],
      [-2_550, "PÃO", 2],
    ]);
    expect(erro(() => lerCsvDoExtrato(b("Data,Histórico,Entrada,Saída\n2026-03-02,X,1.00,2.00\n"), modelo, AMANHA))).toMatch(/Linha 2: entrada e saída na mesma linha/);
  });

  it("B1: coluna a mais preenchida, coluna do valor faltando e linha com data sem valor recusam o arquivo, com o número da linha", () => {
    const ler = (linhas: string[][], modelo = MODELO_FICTICIO) => () => lerCsvDoExtrato(b(csvFicticio(linhas)), modelo, AMANHA);
    expect(erro(ler([["02/03/2026", "PIX", "10,00", "D1", "99,00"]]))).toBe("Linha 4: tem mais colunas que o cabeçalho (linha 3). Confira o arquivo e o modelo escolhido.");
    // Até a linha sem data (que seria ignorada) com célula a mais recusa: o arquivo está deslocado.
    expect(erro(ler([["02/03/2026", "PIX", "10,00", "D1"], ["", "SALDO", "1,00", "", "x"]]))).toMatch(/^Linha 5: tem mais colunas que o cabeçalho/);
    // Cabeçalho com ";" no fim (uma coluna vazia): a linha que preenche essa coluna está deslocada.
    const preenche = ["Banco", "Agência", "Data;Histórico;Valor (R$);Documento;", "01/12/2026;PIX;10,00;D1;X"].join("\n");
    expect(erro(() => lerCsvDoExtrato(b(preenche), MODELO_FICTICIO, AMANHA))).toBe("Linha 4: tem mais colunas preenchidas que o cabeçalho (linha 3). Confira o arquivo e o modelo escolhido.");
    // Mais células que o cabeçalho, mesmo vazias (2ª rodada): os dois casos do revisor.
    const comTexto = (...linhas: string[]) => () => lerCsvDoExtrato(b(["Banco", "Agência", "Data;Histórico;Valor (R$);Documento", ...linhas].join("\n") + "\n"), MODELO_FICTICIO, AMANHA);
    expect(erro(comTexto("01/12/2026;PIX MARIA;5;-1000,00;"))).toBe("Linha 4: tem mais colunas que o cabeçalho (linha 3). Confira o arquivo e o modelo escolhido.");
    expect(erro(comTexto("01/12/2026;PIX;-10,00;D1", ";01/12/2026;PIX;-10,00;"))).toBe("Linha 5: tem mais colunas que o cabeçalho (linha 3). Confira o arquivo e o modelo escolhido.");
    // O cabeçalho que termina em ";" continua aceito, com as linhas iguais a ele ou sem o ";" do fim.
    const fimComPontoEVirgula = ["Banco", "Agência", "Data;Histórico;Valor (R$);Documento;", "01/12/2026;PIX;10,00;D1;", "02/12/2026;PIX;11,00;D2"].join("\n");
    expect(lerCsvDoExtrato(b(fimComPontoEVirgula), MODELO_FICTICIO, AMANHA).linhas.map((l) => l.valorCentavos)).toEqual([1000, 1100]);
    expect(erro(ler([["02/03/2026", "PIX"]]))).toBe('Linha 4: falta a coluna "Valor (R$)" (a linha tem menos colunas que o cabeçalho). Confira o arquivo e o modelo escolhido.');
    expect(erro(ler([["02/03/2026", "PIX", "10,00"]]))).toMatch(/^Linha 4: falta a coluna "Documento"/);
    expect(erro(ler([["02/03/2026", "PIX", "", "D1"]]))).toBe('Linha 4: tem data e não tem valor na coluna "Valor (R$)". Confira o arquivo e o modelo escolhido.');
    const duas = { ...MODELO_FICTICIO, colunaValor: null, colunaEntrada: "Entrada", colunaSaida: "Saída", colunaIdentificador: null };
    const csvDuas = (l: string[]) => b(csvFicticio([l], { cabecalho: ["Data", "Histórico", "Entrada", "Saída"] }));
    expect(erro(() => lerCsvDoExtrato(csvDuas(["02/03/2026", "PIX", "", ""]), duas, AMANHA))).toMatch(/^Linha 4: tem data e não tem valor nem na entrada nem na saída/);
    expect(lerCsvDoExtrato(csvDuas(["02/03/2026", "PIX", "", "5,00"]), duas, AMANHA).linhas.map((l) => l.valorCentavos)).toEqual([-500]);
  });

  it("fórmula de planilha (=CMD) vira texto; no valor, recusa", () => {
    const r = lerCsvDoExtrato(b(csvFicticio([["02/03/2026", "=CMD|' /C calc'!A0", "1,00", "@SUM(1)"], ["02/03/2026", "+5", "2,00", "-x"]])), MODELO_FICTICIO, AMANHA);
    expect(r.linhas.map((l) => [l.descricao, l.identificador])).toEqual([
      ["'=CMD|' /C calc'!A0", "'@SUM(1)"],
      ["'+5", "'-x"],
    ]);
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([["02/03/2026", "X", "=1+1", ""]])), MODELO_FICTICIO, AMANHA))).toMatch(/Linha 4: valor "=1\+1" inválido/);
  });

  it("recusa: coluna do modelo que não existe, coluna repetida, data fora do formato, aspas abertas, UTF-8 que não é", () => {
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([], { cabecalho: ["Data", "Descrição", "Valor (R$)", "Documento"] })), MODELO_FICTICIO, AMANHA))).toMatch(/não tem a coluna "Histórico" do modelo \(cabeçalho na linha 3\)/);
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([], { cabecalho: ["Data", "Histórico", "Valor (R$)", "Documento", "data"] })), MODELO_FICTICIO, AMANHA))).toMatch(/duas colunas "Data"/);
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([["2026-03-02", "X", "1,00", ""]])), MODELO_FICTICIO, AMANHA))).toMatch(/Linha 4: data "2026-03-02" fora do formato do modelo \(dd\/mm\/aaaa\)/);
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([["01/01/2019", "X", "1,00", ""]])), MODELO_FICTICIO, AMANHA))).toMatch(/Linha 4: data fora do permitido/);
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([["02/03/2026", '"X', "1,00", ""]])), MODELO_FICTICIO, AMANHA))).toMatch(/^Linha 4: quebra de linha dentro de aspas/);
    // Quebra de linha dentro de aspas (L2 da 2ª rodada): recusa, com a linha onde as aspas abriram.
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([["02/03/2026", '"PIX\nMARIA"', "1,00", ""]])), MODELO_FICTICIO, AMANHA))).toBe("Linha 4: quebra de linha dentro de aspas. Confira essa linha do arquivo.");
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([["02/03/2026", "PÃO", "1,00", ""]]), "latin1"), MODELO_FICTICIO, AMANHA))).toMatch(/não está em UTF-8, como diz o modelo/);
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio([["02/03/2026", "X", "1.234.5", ""]])), MODELO_FICTICIO, AMANHA))).toMatch(/valor "1\.234\.5" inválido \(o modelo usa "," para os centavos\)/);
    expect(erro(() => lerCsvDoExtrato(b("só uma linha"), MODELO_FICTICIO, AMANHA))).toMatch(/termina antes do cabeçalho/);
  });

  it("até 20 mil lançamentos por arquivo", () => {
    const muitas = Array.from({ length: EXTRATO_LINHAS_MAXIMO + 1 }, (_, i) => ["02/03/2026", `L${i}`, "1,00", `D${i}`]);
    expect(erro(() => lerCsvDoExtrato(b(csvFicticio(muitas)), MODELO_FICTICIO, AMANHA))).toMatch(/mais de 20\.000 lançamentos/);
    expect(lerCsvDoExtrato(b(csvFicticio(muitas.slice(1))), MODELO_FICTICIO, AMANHA).linhas).toHaveLength(EXTRATO_LINHAS_MAXIMO);
  });
});
