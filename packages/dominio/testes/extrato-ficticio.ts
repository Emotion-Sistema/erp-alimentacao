/**
 * Extratos INVENTADOS para os testes da importação do extrato (E30 PR 13). Nenhum extrato real entra no repositório (H7): o OFX
 * segue o padrão aberto (OFX 1.02 em SGML e 2.x em XML); o CSV usa um modelo de colunas FICTÍCIO, que não é o de nenhum banco
 * (o de cada banco só vai existir depois de ver um exemplo de verdade, pergunta R2). Bancos, agências, contas e descrições são
 * inventados.
 */
import type { ModeloDeColunas } from "../src/financeiro-extrato-comum";

export type LancamentoFicticio = { dia: string; valor: string; fitid?: string | null; nome?: string; memo?: string; tipo?: string };

const dataOfx = (dia: string) => `${dia.replace(/-/g, "")}120000[-3:BRT]`;

/** Um OFX 1.02 (SGML, sem fechar os campos), como os bancos costumam mandar. */
export function ofxSgml(
  lancamentos: LancamentoFicticio[],
  o: { conta?: string; charset?: string; saldo?: { valor: string; dia: string } | null; moeda?: string; antesDoFim?: string } = {},
): string {
  const t = lancamentos
    .map(
      (l) =>
        `<STMTTRN>\n<TRNTYPE>${l.tipo ?? (l.valor.startsWith("-") ? "DEBIT" : "CREDIT")}\n<DTPOSTED>${dataOfx(l.dia)}\n<TRNAMT>${l.valor}\n` +
        (l.fitid === null ? "" : `<FITID>${l.fitid ?? `F${l.dia.replace(/-/g, "")}${l.valor.replace(/[^0-9]/g, "")}`}\n`) +
        (l.nome !== undefined ? `<NAME>${l.nome}\n` : "") +
        `<MEMO>${l.memo ?? "LANCAMENTO FICTICIO"}\n</STMTTRN>`,
    )
    .join("\n");
  const dias = lancamentos.map((l) => l.dia).sort();
  const saldo = o.saldo === null ? "" : `<LEDGERBAL>\n<BALAMT>${o.saldo?.valor ?? "1000.00"}\n<DTASOF>${dataOfx(o.saldo?.dia ?? dias[dias.length - 1] ?? "2026-01-01")}\n</LEDGERBAL>\n`;
  return (
    `OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:USASCII\nCHARSET:${o.charset ?? "1252"}\nCOMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n` +
    `<OFX>\n<SIGNONMSGSRSV1>\n<SONRS>\n<STATUS>\n<CODE>0\n<SEVERITY>INFO\n</STATUS>\n<DTSERVER>20260101120000[-3:BRT]\n<LANGUAGE>POR\n</SONRS>\n</SIGNONMSGSRSV1>\n` +
    `<BANKMSGSRSV1>\n<STMTTRNRS>\n<TRNUID>1001\n<STATUS>\n<CODE>0\n<SEVERITY>INFO\n</STATUS>\n<STMTRS>\n<CURDEF>${o.moeda ?? "BRL"}\n` +
    `<BANKACCTFROM>\n<BANKID>999\n<BRANCHID>0001\n<ACCTID>${o.conta ?? "12345-6"}\n<ACCTTYPE>CHECKING\n</BANKACCTFROM>\n` +
    `<BANKTRANLIST>\n<DTSTART>${dataOfx(dias[0] ?? "2026-01-01")}\n<DTEND>${dataOfx(dias[dias.length - 1] ?? "2026-01-01")}\n${t}\n</BANKTRANLIST>\n${saldo}` +
    `</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n${o.antesDoFim ?? ""}</OFX>\n`
  );
}

/** O mesmo extrato em OFX 2.x (XML: cada campo fechado). */
export function ofxXml(lancamentos: LancamentoFicticio[], o: { conta?: string } = {}): string {
  const t = lancamentos
    .map(
      (l) =>
        `<STMTTRN><TRNTYPE>${l.valor.startsWith("-") ? "DEBIT" : "CREDIT"}</TRNTYPE><DTPOSTED>${dataOfx(l.dia)}</DTPOSTED><TRNAMT>${l.valor}</TRNAMT>` +
        (l.fitid === null ? "" : `<FITID>${l.fitid ?? `X${l.dia}${l.valor}`}</FITID>`) +
        `<MEMO>${l.memo ?? "LANCAMENTO FICTICIO"}</MEMO></STMTTRN>`,
    )
    .join("\n");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>\n` +
    `<OFX><BANKMSGSRSV1><STMTTRNRS><TRNUID>1</TRNUID><STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS><STMTRS><CURDEF>BRL</CURDEF>` +
    `<BANKACCTFROM><BANKID>999</BANKID><BRANCHID>0002</BRANCHID><ACCTID>${o.conta ?? "7777-1"}</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>` +
    `<BANKTRANLIST><DTSTART>20260101</DTSTART><DTEND>20260131</DTEND>\n${t}\n</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>\n`
  );
}

/**
 * Modelo de colunas FICTÍCIO (não é o de nenhum banco): ponto e vírgula, duas linhas antes do cabeçalho, data dd/mm/aaaa,
 * vírgula nos centavos, valor numa coluna só (negativo = saída) e uma coluna de identificador.
 */
export const MODELO_FICTICIO: ModeloDeColunas = {
  separador: ";",
  codificacao: "utf-8",
  linhasAntes: 2,
  formatoData: "dd/mm/aaaa",
  decimal: ",",
  colunaData: "Data",
  colunaDescricao: "Histórico",
  colunaValor: "Valor (R$)",
  colunaEntrada: null,
  colunaSaida: null,
  colunaIdentificador: "Documento",
};

/** Um CSV no modelo fictício. `linhas`: [data, histórico, valor, documento]. */
export function csvFicticio(linhas: string[][], o: { cabecalho?: string[] } = {}): string {
  const cab = o.cabecalho ?? ["Data", "Histórico", "Valor (R$)", "Documento"];
  return ["Banco Fictício de Teste S.A.", "Agência 0001 Conta 00000-0 (fictícia)", cab.join(";"), ...linhas.map((l) => l.join(";"))].join("\r\n") + "\r\n";
}
