/**
 * Lê o arquivo do extrato do banco (E30 PR 13; decisão 0079, adendo do PR 13): OFX (o padrão aberto, que o Itaú e a Unicred
 * oferecem, resposta R2) ou CSV num "modelo de colunas" cadastrado. Só lê TEXTO e devolve as linhas: nada aqui grava, nada
 * aqui conhece o banco, nada do arquivo é executado nem interpretado como código (sem biblioteca de XML: o leitor do OFX é
 * daqui, pequeno, e só entende as marcas do OFX; DOCTYPE, ENTITY, CDATA e comentário são recusados). Roda só no servidor.
 *
 * - Codificação: UTF-8 (com ou sem marca) ou Windows-1252 (o OFX diz no cabeçalho, CHARSET:1252; o CSV, no modelo). UTF-16,
 *   byte zero, caractere de controle e byte que o Windows-1252 não define são recusados.
 * - Valor em centavos, por texto (nunca número com vírgula flutuante); até 2 casas (mais casas só se forem zeros).
 * - Dia de 2020 até amanhã (no dia da loja); fora disso, o arquivo inteiro é recusado, com o número da linha (D92).
 * - Descrição e identificador que começam com = + - @ ganham um apóstrofo na frente (uma planilha que abrir o dado depois não
 *   roda fórmula, D94).
 */
import {
  EXTRATO_DESCRICAO_MAXIMA,
  EXTRATO_IDENTIFICADOR_MAXIMO,
  EXTRATO_LINHAS_MAXIMO,
  type ExtratoLido,
  type LinhaLidaDoExtrato,
  type ModeloDeColunas,
} from "./financeiro-extrato-comum";
import { ErroDeRegra } from "./erros";

const recusar = (texto: string): never => {
  throw new ErroDeRegra("dados_invalidos", texto);
};

const VALOR_MAXIMO_CENTAVOS = 100_000_000_000;
const PROFUNDIDADE_MAXIMA = 32;

// ---------------------------------------------------------------- tipo e codificação

/** Pelo começo do arquivo (sem a marca do UTF-8 e os espaços): o OFX 1 (SGML), o OFX 2 (XML) ou o OFX sem cabeçalho. */
export function pareceOfx(b: Uint8Array): boolean {
  let i = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
  while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
  const comeco = Buffer.from(b.subarray(i, i + 4096)).toString("latin1").toUpperCase();
  return comeco.startsWith("OFXHEADER:") || comeco.startsWith("<OFX>") || (comeco.startsWith("<?XML") && comeco.includes("<?OFX"));
}

/** Arquivo que não é texto: PDF, imagem, zip (planilha .xlsx), Excel antigo, ou com byte zero. */
export function pareceBinario(b: Uint8Array): boolean {
  const comeca = (...x: number[]) => x.every((v, i) => b[i] === v);
  if (comeca(0x25, 0x50, 0x44, 0x46) || comeca(0x89, 0x50, 0x4e, 0x47) || comeca(0xff, 0xd8, 0xff) || comeca(0x47, 0x49, 0x46, 0x38) || comeca(0x50, 0x4b) || comeca(0xd0, 0xcf, 0x11, 0xe0)) return true;
  if (comeca(0xff, 0xfe) || comeca(0xfe, 0xff)) return false; // UTF-16: tem zeros de propósito; a codificação recusa com a explicação
  return b.subarray(0, 65536).includes(0);
}

/** Bytes que o Windows-1252 não define: um arquivo com eles não é Windows-1252 (nem UTF-8). */
const INDEFINIDOS_NO_1252 = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);

/**
 * O texto do arquivo. UTF-8 sempre vale (o ASCII é UTF-8); o Windows-1252 só quando `aceita1252`. Recusa UTF-16 e UTF-32, byte
 * zero e caractere de controle (fora a tabulação e a quebra de linha).
 */
export function decodificarExtrato(b: Uint8Array, aceita1252: boolean, dica: string): string {
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0x00 && b[1] === 0x00))
    return recusar("Codificação do arquivo não aceita (UTF-16). Baixe o extrato de novo do banco, em UTF-8 ou no padrão do Windows.");
  if (b.includes(0)) return recusar("O arquivo tem caracteres inválidos (byte zero): não parece um extrato. Baixe de novo do banco.");
  const corpo = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(corpo);
  } catch {
    if (!aceita1252) return recusar(dica);
    if (corpo.some((x) => INDEFINIDOS_NO_1252.has(x))) return recusar("Codificação do arquivo não reconhecida (nem UTF-8 nem Windows-1252). Baixe o extrato de novo do banco.");
    texto = new TextDecoder("windows-1252").decode(corpo);
  }
  // eslint-disable-next-line no-control-regex
  const controle = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.exec(texto);
  if (controle) return recusar(`O arquivo tem um caractere de controle na linha ${linhaDoIndice(texto, controle.index)}: não parece um extrato. Baixe de novo do banco.`);
  return texto;
}

const linhaDoIndice = (texto: string, i: number) => texto.slice(0, i).split(/\r\n|\r|\n/).length;

// ---------------------------------------------------------------- campos

/** Espaços juntos viram um; sem espaço nas pontas; sem quebra de linha nem tabulação. */
function limpar(v: string): string {
  return v.replace(/[\s\u00a0\u2000-\u200b\u202f\u205f\u3000\ufeff]+/g, " ").trim();
}

/** Começa com = + - @: um apóstrofo na frente (a planilha que abrir o dado depois não roda fórmula; D94). */
function semFormula(v: string): string {
  return /^[=+\-@]/.test(v) ? `'${v}` : v;
}

/** Corta em caracteres inteiros (nunca no meio de um emoji) e limpa de novo (o corte pode deixar espaço na ponta). */
function cortar(v: string, maximo: number): string {
  const c = [...v];
  return c.length <= maximo ? v : limpar(c.slice(0, maximo).join(""));
}

function descricaoDe(...partes: (string | null | undefined)[]): string {
  const vistas: string[] = [];
  for (const p of partes) {
    const l = limpar(p ?? "");
    if (l && !vistas.includes(l)) vistas.push(l);
  }
  const texto = vistas.join(" - ");
  return texto ? cortar(semFormula(texto), EXTRATO_DESCRICAO_MAXIMA) : "Sem descrição";
}

function identificadorDe(v: string | null | undefined, linha: number): string | null {
  const l = limpar(v ?? "");
  if (!l) return null;
  const s = semFormula(l);
  if ([...s].length > EXTRATO_IDENTIFICADOR_MAXIMO) return recusar(`Linha ${linha}: identificador do banco comprido demais.`);
  return s;
}

const dataReal = (a: number, m: number, d: number) => {
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** Dia de 2020 até amanhã no dia da loja (D92). */
function conferirDia(a: number, m: number, d: number, linha: number, amanha: string): string {
  if (!dataReal(a, m, d)) return recusar(`Linha ${linha}: data inválida.`);
  const dia = `${a}-${doisDigitos(m)}-${doisDigitos(d)}`;
  if (dia < "2020-01-01" || dia > amanha) return recusar(`Linha ${linha}: data fora do permitido (${doisDigitos(d)}/${doisDigitos(m)}/${a}). O extrato vai de 2020 até hoje.`);
  return dia;
}

/** Centavos a partir dos números inteiros e das casas (até 4; da 3ª em diante, só zero). */
function centavosDe(sinal: string, inteiros: string, casas: string | undefined, linha: number): number {
  const c = (casas ?? "").padEnd(2, "0");
  if (c.length > 2 && /[1-9]/.test(c.slice(2))) return recusar(`Linha ${linha}: valor com mais de 2 casas depois da vírgula.`);
  const valor = Number(inteiros) * 100 + Number(c.slice(0, 2));
  if (!Number.isSafeInteger(valor) || valor > VALOR_MAXIMO_CENTAVOS) return recusar(`Linha ${linha}: valor grande demais.`);
  return sinal === "-" ? -valor : valor;
}

// ---------------------------------------------------------------- OFX

/** `fechada`: a marca que já recebeu o seu fechamento (</MARCA>); não fecha de novo (L4 da 2ª rodada do PR 787). */
type No = { tag: string; filhos: No[]; valor: string | null; linha: number; fechada?: boolean };

/**
 * As marcas do OFX que juntam outras (as "agregadas"). Toda outra marca é um campo: o valor é o texto logo depois dela, e o
 * fechamento (</MARCA>) é opcional, como no OFX 1 (SGML). Uma marca agregada fechada fora de ordem, ou não fechada, é recusada
 * (arquivo cortado ou montado à mão).
 */
const AGREGADAS = new Set(
  [
    "OFX", "SIGNONMSGSRSV1", "SONRS", "STATUS", "FI", "SIGNUPMSGSRSV1", "BANKMSGSRSV1", "STMTTRNRS", "STMTRS", "BANKACCTFROM",
    "BANKACCTTO", "BANKTRANLIST", "STMTTRN", "LEDGERBAL", "AVAILBAL", "BALLIST", "BAL", "CURRENCY", "ORIGCURRENCY", "PAYEE",
    "CCACCTFROM", "CCACCTTO", "CREDITCARDMSGSRSV1", "CCSTMTTRNRS", "CCSTMTRS", "INVSTMTMSGSRSV1", "INVSTMTTRNRS", "INVSTMTRS",
    "MKTGINFO", "IMAGEDATA",
  ],
);

function decodificarEntidades(v: string): string {
  return v.replace(/&(amp|lt|gt|quot|apos|nbsp|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g, (todo, nome: string, dec?: string, hex?: string) => {
    if (dec || hex) {
      const n = dec ? Number(dec) : parseInt(hex!, 16);
      // Só caractere de texto: controle (fora a tabulação) e metade de caractere viram espaço (limpos depois).
      return n >= 0x20 && n !== 0x7f && !(n >= 0x80 && n <= 0x9f) && !(n >= 0xd800 && n <= 0xdfff) && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[nome] ?? todo;
  });
}

/** A árvore das marcas a partir do <OFX>. Só marcas de letras, números e ponto; qualquer outro "<" recusa o arquivo. */
function arvoreDoOfx(texto: string): No {
  const proibido = /<!(DOCTYPE|ENTITY|ELEMENT|ATTLIST|\[CDATA\[|--)/i.exec(texto);
  if (proibido) recusar(`O arquivo tem conteúdo não permitido num extrato (${proibido[0].slice(0, 12)}) na linha ${linhaDoIndice(texto, proibido.index)}.`);
  const inicio = texto.search(/<OFX>/i);
  if (inicio < 0) recusar("O arquivo não tem a marca <OFX>: não é um extrato OFX.");
  const raiz: No = { tag: "#", filhos: [], valor: null, linha: 0 };
  const pilha: No[] = [raiz];
  let ultimoCampo: No | null = null;
  let linha = linhaDoIndice(texto, inicio);
  const marca = /<(\/?)([A-Za-z0-9.]{1,40})(\/?)>/y;
  let i = inicio;
  while (i < texto.length) {
    const c = texto[i]!;
    if (c === "<") {
      marca.lastIndex = i;
      const m = marca.exec(texto);
      if (!m) return recusar(`Marca inválida no arquivo OFX, na linha ${linha}.`);
      const tag = m[2]!.toUpperCase();
      const topo = pilha[pilha.length - 1]!;
      if (m[1]) {
        if (AGREGADAS.has(tag)) {
          if (topo.tag !== tag) return recusar(`Arquivo OFX malformado: </${tag}> fora de ordem na linha ${linha}. Baixe o extrato de novo do banco.`);
          pilha.pop();
          ultimoCampo = null;
        } else if (ultimoCampo?.tag === tag) {
          ultimoCampo.fechada = true;
          ultimoCampo = null;
        } else {
          // Fechamento de uma marca que o leitor não conhece como agregada (uma marca própria do banco): ela passa a agregar o
          // que veio depois dela, na profundidade certa (os campos de dentro dela não viram campos do lançamento; L4 da revisão
          // do PR 787). Sem a marca aberta antes (ou aberta com valor), o arquivo é recusado.
          // A marca aberta é a última com o mesmo nome que ainda não foi fechada, sem valor e sem nada dentro: uma de mesmo nome
          // dentro dela, já fechada, não rouba o fechamento (senão o que veio entre as duas escaparia para fora).
          const k = topo.filhos.findLastIndex((f) => f.tag === tag && !f.fechada && f.filhos.length === 0 && !(f.valor ?? "").trim());
          const aberta = k >= 0 ? topo.filhos[k]! : null;
          if (!aberta) return recusar(`Arquivo OFX malformado: </${tag}> fora de lugar na linha ${linha}.`);
          aberta.valor = null;
          aberta.fechada = true;
          aberta.filhos = topo.filhos.splice(k + 1);
          if (pilha.length + profundidade(aberta) > PROFUNDIDADE_MAXIMA) return recusar("Arquivo OFX malformado: marcas demais umas dentro das outras.");
          ultimoCampo = null;
        }
      } else {
        if (pilha.length === 1 && raiz.filhos.length > 0) return recusar(`Arquivo OFX malformado: conteúdo depois do </OFX>, na linha ${linha}.`);
        if (pilha.length === 1 && tag !== "OFX") return recusar("O arquivo não começa pela marca <OFX>: não é um extrato OFX.");
        const no: No = { tag, filhos: [], valor: null, linha };
        topo.filhos.push(no);
        if (m[3]) {
          // <MARCA/>: vazia (OFX 2).
          no.valor = "";
          ultimoCampo = null;
        } else if (AGREGADAS.has(tag)) {
          if (pilha.length > PROFUNDIDADE_MAXIMA) return recusar("Arquivo OFX malformado: marcas demais umas dentro das outras.");
          pilha.push(no);
          ultimoCampo = null;
        } else {
          // O valor do campo é o texto até a próxima marca.
          const fim = texto.indexOf("<", m.index + m[0].length);
          const bruto = texto.slice(m.index + m[0].length, fim < 0 ? texto.length : fim);
          no.valor = decodificarEntidades(bruto);
          linha += (bruto.match(/\r\n|\r|\n/g) ?? []).length;
          ultimoCampo = no;
          i = fim < 0 ? texto.length : fim;
          continue;
        }
      }
      i = m.index + m[0].length;
    } else {
      // Texto entre marcas agregadas: só espaço e quebra de linha.
      const fim = texto.indexOf("<", i);
      const bruto = texto.slice(i, fim < 0 ? texto.length : fim);
      if (bruto.trim()) return recusar(`Arquivo OFX malformado: texto fora de um campo na linha ${linha}.`);
      linha += (bruto.match(/\r\n|\r|\n/g) ?? []).length;
      i = fim < 0 ? texto.length : fim;
    }
  }
  if (pilha.length > 1) return recusar(`Arquivo OFX incompleto: falta fechar <${pilha[pilha.length - 1]!.tag}> (o arquivo foi cortado?). Baixe o extrato de novo do banco.`);
  if (!raiz.filhos.length) return recusar("O arquivo não tem a marca <OFX>: não é um extrato OFX.");
  return raiz.filhos[0]!;
}

/** Quantos níveis há abaixo da marca (com ela), por laço: uma marca com 200 mil marcas dentro não estoura a pilha (L1). */
function profundidade(n: No): number {
  let maior = 0;
  const fila: [No, number][] = [[n, 1]];
  while (fila.length) {
    const [no, nivel] = fila.pop()!;
    if (nivel > maior) maior = nivel;
    for (const f of no.filhos) fila.push([f, nivel + 1]);
  }
  return maior;
}

const filhos = (n: No | undefined, tag: string) => (n ? n.filhos.filter((f) => f.tag === tag) : []);
const filho = (n: No | undefined, tag: string) => filhos(n, tag)[0];
const campo = (n: No | undefined, tag: string) => filho(n, tag)?.valor ?? null;
function todos(n: No, tag: string, saida: No[] = []): No[] {
  for (const f of n.filhos) {
    if (f.tag === tag) saida.push(f);
    todos(f, tag, saida);
  }
  return saida;
}

/** A codificação que o cabeçalho do OFX diz (CHARSET do OFX 1, encoding do XML do OFX 2). */
function cabecalhoAceita1252(b: Uint8Array): boolean {
  const cabeca = Buffer.from(b.subarray(0, 2048)).toString("latin1");
  const ate = cabeca.search(/<OFX>/i);
  const parte = (ate < 0 ? cabeca : cabeca.slice(0, ate)).toUpperCase();
  const charset = /CHARSET:\s*([A-Z0-9-]+)/.exec(parte)?.[1];
  const xml = /ENCODING="([A-Z0-9-]+)"/.exec(parte)?.[1];
  return ["1252", "WINDOWS-1252", "ISO-8859-1", "8859-1", "LATIN1"].includes(charset ?? xml ?? "");
}

function diaDoOfx(v: string | null, linha: number, amanha: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(limpar(v ?? ""));
  if (!m) return recusar(`Linha ${linha}: data inválida no OFX.`);
  return conferirDia(Number(m[1]), Number(m[2]), Number(m[3]), linha, amanha);
}

function valorDoOfx(v: string | null, linha: number): number {
  // O OFX usa ponto; alguns bancos mandam vírgula. Sem separador de milhar.
  // Alguns bancos mandam ".50" (sem o zero na frente).
  const m = /^([+-]?)(\d{0,12})(?:[.,](\d{1,4}))?$/.exec(limpar(v ?? ""));
  if (!m || (!m[2] && !m[3])) return recusar(`Linha ${linha}: valor inválido no OFX.`);
  return centavosDe(m[1]!, m[2] || "0", m[3], linha);
}

/**
 * Lê o OFX (1.x SGML ou 2.x XML) de UMA conta corrente. Recusa o extrato do cartão de crédito (D91), o de mais de uma conta e
 * moeda que não seja o real.
 */
export function lerOfx(b: Uint8Array, amanha: string): ExtratoLido {
  const texto = decodificarExtrato(b, cabecalhoAceita1252(b), "O arquivo OFX não está em UTF-8 e o cabeçalho não diz a codificação (CHARSET). Baixe o extrato de novo do banco.");
  const ofx = arvoreDoOfx(texto);
  if (todos(ofx, "CCSTMTRS").length) return recusar("Este é um extrato de cartão de crédito. Importe aqui só o extrato da conta no banco.");
  if (todos(ofx, "INVSTMTRS").length && !todos(ofx, "STMTRS").length) return recusar("Este é um extrato de investimentos. Importe aqui só o extrato da conta no banco.");
  const extratos = todos(ofx, "STMTRS");
  if (!extratos.length) return recusar("O arquivo OFX não tem o extrato de nenhuma conta.");
  if (extratos.length > 1) return recusar("O arquivo tem o extrato de mais de uma conta. Baixe uma conta por vez.");
  // Cada coisa no seu lugar (L4 da revisão do PR 787): OFX > BANKMSGSRSV1 > STMTTRNRS > STMTRS > BANKTRANLIST > STMTTRN.
  const st = filhos(ofx, "BANKMSGSRSV1").flatMap((m) => filhos(m, "STMTTRNRS")).flatMap((r) => filhos(r, "STMTRS"))[0];
  if (!st || st !== extratos[0]) return recusar("Arquivo OFX malformado: o extrato da conta (STMTRS) está fora do lugar.");
  const moeda = limpar(campo(st, "CURDEF") ?? "BRL").toUpperCase();
  if (moeda !== "BRL") return recusar(`O extrato está em outra moeda (${moeda.slice(0, 3)}). Só extrato em real.`);
  // A conta no banco só pelos números, sem os zeros da frente (D108): "0001/00123-4" e "1/1234" são a mesma conta.
  const de = filho(st, "BANKACCTFROM");
  const partes = ["BANKID", "BRANCHID", "ACCTID"].map((t) => (campo(de, t) ?? "").replace(/\D/g, "").replace(/^0+(?=\d)/, "")).filter(Boolean);
  const contaNoBanco = partes.length ? cortar(partes.join("/"), 120) : null;
  const listas = filhos(st, "BANKTRANLIST");
  if (listas.length > 1 || todos(st, "BANKTRANLIST").length !== listas.length) return recusar("Arquivo OFX malformado: mais de uma lista de lançamentos (BANKTRANLIST). Baixe o extrato de novo do banco.");
  const lista = listas[0];
  const lancamentos = filhos(lista, "STMTTRN");
  if (todos(st, "STMTTRN").length !== lancamentos.length) return recusar("Arquivo OFX malformado: lançamento (STMTTRN) fora da lista de lançamentos.");
  if (lancamentos.length > EXTRATO_LINHAS_MAXIMO) return recusar(`O extrato tem ${lancamentos.length.toLocaleString("pt-BR")} lançamentos; o máximo é ${EXTRATO_LINHAS_MAXIMO.toLocaleString("pt-BR")} por arquivo. Baixe um período menor.`);
  const brutas = lancamentos.map((t) => {
    for (const nome of ["TRNTYPE", "DTPOSTED", "TRNAMT", "FITID", "NAME", "MEMO"])
      if (filhos(t, nome).length > 1) recusar(`Linha ${t.linha}: o lançamento tem o campo ${nome} duas vezes. Baixe o extrato de novo do banco.`);
    const tipo = limpar(campo(t, "TRNTYPE") ?? "").toUpperCase();
    return {
      linha: t.linha,
      dia: diaDoOfx(campo(t, "DTPOSTED"), t.linha, amanha),
      valorCentavos: valorDoOfx(campo(t, "TRNAMT"), t.linha),
      descricao: descricaoDe(campo(t, "NAME") ?? campo(filho(t, "PAYEE"), "NAME"), campo(t, "MEMO")),
      identificador: identificadorDe(campo(t, "FITID"), t.linha),
      tipoNoBanco: /^[A-Z]{1,20}$/.test(tipo) ? tipo : null,
    };
  });
  return { formato: "ofx", contaNoBanco, saldo: saldoDoOfx(filho(st, "LEDGERBAL"), amanha), ...arrumar(brutas) };
}

/** O saldo que o banco informa (LEDGERBAL), só para mostrar e conferir depois (PR 14): ilegível ou fora do período, fica sem. */
function saldoDoOfx(lb: No | undefined, amanha: string): ExtratoLido["saldo"] {
  if (!lb || campo(lb, "BALAMT") === null) return null;
  try {
    return { centavos: valorDoOfx(campo(lb, "BALAMT"), lb.linha), dia: diaDoOfx(campo(lb, "DTASOF"), lb.linha, amanha) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- CSV

/** As células de cada linha (aspas como no Excel: "" dentro de aspas é uma aspa), com o número da linha onde ela começa. */
function linhasDoCsv(texto: string, sep: string, maximo: number, primeira: number): { numero: number; celulas: string[] }[] {
  const saida: { numero: number; celulas: string[] }[] = [];
  let celula = "";
  let celulas: string[] = [];
  let numero = primeira;
  let comeco = primeira;
  let aspas = false;
  let aspasDesde = 0;
  const fechar = () => {
    celulas.push(celula);
    if (celulas.some((x) => x.trim() !== "")) saida.push({ numero: comeco, celulas });
    if (saida.length > maximo) recusar(`O extrato tem mais de ${EXTRATO_LINHAS_MAXIMO.toLocaleString("pt-BR")} lançamentos; o máximo é ${EXTRATO_LINHAS_MAXIMO.toLocaleString("pt-BR")} por arquivo. Baixe um período menor.`);
    celula = "";
    celulas = [];
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      numero++;
      // Quebra de linha dentro de aspas (L2 da 2ª rodada do PR 787): um extrato não tem; costuma ser aspas sem fechar que engolem
      // as linhas seguintes. Recusa, com a linha onde as aspas abriram.
      if (aspas) recusar(`Linha ${aspasDesde}: quebra de linha dentro de aspas. Confira essa linha do arquivo.`);
      fechar();
      comeco = numero;
      continue;
    }
    if (aspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          celula += '"';
          i++;
        } else aspas = false;
      } else celula += c;
      continue;
    }
    if (c === '"' && celula.trim() === "") {
      aspas = true;
      aspasDesde = numero;
      celula = "";
    } else if (c === sep) {
      celulas.push(celula);
      celula = "";
    } else celula += c;
  }
  if (aspas) recusar(`Aspas (") abertas e não fechadas na linha ${aspasDesde} do arquivo.`);
  if (celula !== "" || celulas.length) fechar();
  return saida;
}

const nomeDaColuna = (v: string) => limpar(v).toLowerCase();

function diaDoCsv(v: string, formato: ModeloDeColunas["formatoData"], linha: number, amanha: string): string {
  const t = limpar(v);
  // A hora depois da data (" 10:22", "T10:22:33-03:00") não conta: vale o dia escrito.
  const m =
    formato === "aaaa-mm-dd" ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(t) : formato === "dd/mm/aaaa" ? /^(\d{2})\/(\d{2})\/(\d{4})(?: .*)?$/.exec(t) : /^(\d{2})-(\d{2})-(\d{4})(?: .*)?$/.exec(t);
  if (!m) return recusar(`Linha ${linha}: data "${cortar(t, 20)}" fora do formato do modelo (${formato}).`);
  const [a, mes, d] = formato === "aaaa-mm-dd" ? [m[1], m[2], m[3]] : [m[3], m[2], m[1]];
  return conferirDia(Number(a), Number(mes), Number(d), linha, amanha);
}

/** O valor escrito no CSV, pelo separador de centavos do modelo; aceita "R$", o sinal na frente e o separador de milhar. */
function valorDoCsv(v: string, decimal: ModeloDeColunas["decimal"], linha: number): number | null {
  const t = limpar(v).replace(/^R\$\s?/i, "").replace(/^([+-])\s?R\$\s?/i, "$1");
  if (!t) return null;
  const milhar = decimal === "," ? "\\." : ",";
  const dec = decimal === "," ? "," : "\\.";
  const m = new RegExp(`^([+-]?)(\\d{1,3}(?:${milhar}\\d{3})+|\\d{1,12})(?:${dec}(\\d{1,2}))?$`).exec(t);
  if (!m) return recusar(`Linha ${linha}: valor "${cortar(t, 20)}" inválido (o modelo usa "${decimal}" para os centavos).`);
  return centavosDe(m[1]!, m[2]!.replace(/[.,]/g, ""), m[3], linha);
}

/** Lê o CSV no modelo de colunas cadastrado. Nenhum modelo de banco está escrito aqui (pergunta R2). */
export function lerCsvDoExtrato(b: Uint8Array, modelo: ModeloDeColunas, amanha: string): ExtratoLido {
  const texto = decodificarExtrato(
    b,
    modelo.codificacao === "windows-1252",
    "O arquivo não está em UTF-8, como diz o modelo de colunas. Confira o modelo escolhido ou baixe o extrato de novo do banco.",
  );
  // As linhas antes do cabeçalho são puladas sem ler (podem ter qualquer coisa: o nome do banco, a agência, o período).
  let resto = texto;
  let pulei = 0;
  for (; pulei < modelo.linhasAntes; pulei++) {
    const q = /\r\n|\r|\n/.exec(resto);
    if (!q) return recusar("O arquivo termina antes do cabeçalho do modelo de colunas. Confira o modelo escolhido.");
    resto = resto.slice(q.index + q[0].length);
  }
  const linhas = linhasDoCsv(resto, modelo.separador, EXTRATO_LINHAS_MAXIMO + 1, pulei + 1);
  const cabecalho = linhas.shift();
  if (!cabecalho) return recusar("O arquivo está vazio: sem cabeçalho nem lançamentos.");
  const nomes = cabecalho.celulas.map(nomeDaColuna);
  const coluna = (nome: string | null): number | null => {
    if (nome === null) return null;
    const alvo = nomeDaColuna(nome);
    const achadas = nomes.flatMap((n, i) => (n === alvo ? [i] : []));
    if (!achadas.length) return recusar(`O arquivo não tem a coluna "${cortar(limpar(nome), 60)}" do modelo (cabeçalho na linha ${cabecalho.numero}). Confira o modelo escolhido.`);
    if (achadas.length > 1) return recusar(`O cabeçalho tem duas colunas "${cortar(limpar(nome), 60)}". Confira o modelo escolhido.`);
    return achadas[0]!;
  };
  const cData = coluna(modelo.colunaData)!;
  const cDescricao = coluna(modelo.colunaDescricao)!;
  const cValor = coluna(modelo.colunaValor);
  const cEntrada = coluna(modelo.colunaEntrada);
  const cSaida = coluna(modelo.colunaSaida);
  const cId = coluna(modelo.colunaIdentificador);
  let ignoradasSemData = 0;
  const brutas: Omit<LinhaLidaDoExtrato, "ordem">[] = [];
  // Coluna a mais ou a menos desloca o valor (B1 da revisão do PR 787): célula preenchida além do cabeçalho, ou a linha com data
  // sem a coluna do valor (ou sem valor), recusa o arquivo inteiro, com o número da linha (D110).
  const largura = cabecalho.celulas.reduce((ultima, c, i) => (limpar(c) ? i + 1 : ultima), 0);
  const usadas = [cData, cDescricao, cValor, cEntrada, cSaida, cId].filter((c): c is number => c !== null);
  const precisa = Math.max(...usadas) + 1;
  const nomeDe = (i: number) => cortar(limpar(cabecalho.celulas[i] ?? ""), 60);
  for (const l of linhas) {
    const cel = (i: number | null) => (i === null ? "" : (l.celulas[i] ?? ""));
    // Mais células que o cabeçalho, contando as vazias (B1 da 2ª rodada): a linha está deslocada. O cabeçalho que termina em ";"
    // tem uma célula vazia a mais, e a linha igual a ele continua aceita.
    if (l.celulas.length > cabecalho.celulas.length)
      return recusar(`Linha ${l.numero}: tem mais colunas que o cabeçalho (linha ${cabecalho.numero}). Confira o arquivo e o modelo escolhido.`);
    if (l.celulas.slice(largura).some((c) => limpar(c)))
      return recusar(`Linha ${l.numero}: tem mais colunas preenchidas que o cabeçalho (linha ${cabecalho.numero}). Confira o arquivo e o modelo escolhido.`);
    if (!limpar(cel(cData))) {
      ignoradasSemData++;
      continue;
    }
    if (l.celulas.length < precisa) {
      const falta = usadas.find((c) => c >= l.celulas.length)!;
      return recusar(`Linha ${l.numero}: falta a coluna "${nomeDe(falta)}" (a linha tem menos colunas que o cabeçalho). Confira o arquivo e o modelo escolhido.`);
    }
    const dia = diaDoCsv(cel(cData), modelo.formatoData, l.numero, amanha);
    let valor: number;
    if (cValor !== null) {
      const v = valorDoCsv(cel(cValor), modelo.decimal, l.numero);
      if (v === null) return recusar(`Linha ${l.numero}: tem data e não tem valor na coluna "${nomeDe(cValor)}". Confira o arquivo e o modelo escolhido.`);
      valor = v;
    } else {
      const entrada = valorDoCsv(cel(cEntrada), modelo.decimal, l.numero);
      const saida = valorDoCsv(cel(cSaida), modelo.decimal, l.numero);
      if (entrada === null && saida === null)
        return recusar(`Linha ${l.numero}: tem data e não tem valor nem na entrada nem na saída. Confira o arquivo e o modelo escolhido.`);
      if ((entrada ?? 0) !== 0 && (saida ?? 0) !== 0) return recusar(`Linha ${l.numero}: entrada e saída na mesma linha.`);
      valor = (entrada ?? 0) !== 0 ? Math.abs(entrada!) : -Math.abs(saida ?? 0);
    }
    brutas.push({ linha: l.numero, dia, valorCentavos: valor, descricao: descricaoDe(cel(cDescricao)), identificador: identificadorDe(cel(cId), l.numero), tipoNoBanco: null });
  }
  const r = arrumar(brutas);
  return { formato: "csv", contaNoBanco: null, saldo: null, ...r, noArquivo: r.noArquivo + ignoradasSemData, ignoradas: r.ignoradas + ignoradasSemData };
}

// ---------------------------------------------------------------- o que vale para os dois

/**
 * Tira os lançamentos de valor zero (ignorados) e o mesmo identificador repetido no arquivo com o mesmo dia, valor e descrição
 * (repetido); o mesmo identificador com qualquer um diferente recusa o arquivo, com as linhas em conflito. Dá a ordem entre as linhas iguais de cada dia, sem
 * identificador (D90).
 */
function arrumar(brutas: Omit<LinhaLidaDoExtrato, "ordem">[]): Pick<ExtratoLido, "linhas" | "noArquivo" | "ignoradas" | "repetidasNoArquivo"> {
  let ignoradas = 0;
  let repetidasNoArquivo = 0;
  const porId = new Map<string, Omit<LinhaLidaDoExtrato, "ordem">>();
  const conflitos: string[] = [];
  const iguais = new Map<string, number>();
  const linhas: LinhaLidaDoExtrato[] = [];
  for (const b of brutas) {
    if (b.valorCentavos === 0) {
      ignoradas++;
      continue;
    }
    if (b.identificador !== null) {
      const antes = porId.get(b.identificador);
      if (antes) {
        // Repetido com o mesmo dia, valor e descrição: conta uma vez. Com qualquer um diferente (a descrição também, M3 da revisão
        // do PR 787): o arquivo é recusado, com as linhas em conflito.
        if (antes.dia !== b.dia || antes.valorCentavos !== b.valorCentavos || antes.descricao !== b.descricao) conflitos.push(`"${cortar(b.identificador, 40)}" nas linhas ${antes.linha} e ${b.linha}`);
        else repetidasNoArquivo++;
        continue;
      }
      porId.set(b.identificador, b);
      linhas.push({ ...b, ordem: null });
    } else {
      const k = `${b.dia}|${b.valorCentavos}|${b.descricao}`;
      const ordem = (iguais.get(k) ?? 0) + 1;
      iguais.set(k, ordem);
      linhas.push({ ...b, ordem });
    }
  }
  if (conflitos.length)
    return recusar(
      `O mesmo identificador do banco aparece com dados diferentes: ${conflitos.slice(0, 10).join("; ")}${conflitos.length > 10 ? ` e mais ${conflitos.length - 10}` : ""}. Baixe o extrato de novo do banco.`,
    );
  return { linhas, noArquivo: brutas.length, ignoradas, repetidasNoArquivo };
}
