/**
 * Ler o MP4 sem converter (E34, PR 1; decisão 0081; RC-02: "nem converter vídeo nele"). Só lê as "caixas" do próprio arquivo
 * (o formato ISO de mídia): confere pelos primeiros bytes que é MP4 (a caixa `ftyp` no começo, com uma marca de MP4), acha o
 * `moov` e tira dele a duração, o tamanho em pixels (já girado, para o vídeo gravado em pé no celular), a codificação da
 * trilha de vídeo e se há trilha de som. Não decodifica nenhum quadro e não depende de programa de fora.
 *
 * Arquivo de quem envia não é confiável: cada caixa é conferida contra os limites da caixa de fora, a leitura só desce nas
 * caixas que precisa, com profundidade limitada, e nunca lê fora do arquivo. Qualquer coisa torta é recusada com uma frase
 * simples.
 */
import { ErroDeRegra } from "./erros";

export type InfoDoMp4 = {
  duracaoMs: number;
  largura: number;
  altura: number;
  /** O tipo da entrada da trilha de vídeo (ex.: avc1, hvc1, av01, vp09), em minúsculas. */
  codificacao: string;
  temAudio: boolean;
};

const RECUSA = "Envie o vídeo em MP4.";
const QUEBRADO = "Não foi possível ler o vídeo. Confira se o arquivo MP4 abre no computador e tente de novo.";
/** Marcas do `ftyp` que dizem MP4 (a família ISO). Só QuickTime (`qt  `, o .mov do iPhone) não é MP4. */
const MARCAS_DE_MP4 = new Set(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "iso7", "iso8", "iso9", "mp41", "mp42", "avc1", "M4V ", "dash", "mmp4"]);
/** Caixas em que a leitura desce (o resto é pulado). */
const CONTEINERES = new Set(["moov", "trak", "mdia", "minf", "stbl", "mvex", "edts"]);
const PROFUNDIDADE_MAXIMA = 8;

type Caixa = { tipo: string; inicio: number; corpo: number; fim: number };

/** O formato pelos primeiros bytes: um MP4 começa pela caixa `ftyp`. */
export function pareceMp4(b: Uint8Array): boolean {
  return b.length >= 12 && String.fromCharCode(...b.subarray(4, 8)) === "ftyp";
}

function quebrado(): never {
  throw new ErroDeRegra("dados_invalidos", QUEBRADO);
}

/** As caixas entre `de` e `ate` (cada uma dentro dos limites; tamanho 0 só no fim, que vai até `ate`). */
function caixas(b: Buffer, de: number, ate: number): Caixa[] {
  const lista: Caixa[] = [];
  let p = de;
  while (p < ate) {
    if (ate - p < 8) quebrado();
    let tamanho = b.readUInt32BE(p);
    const tipo = b.toString("latin1", p + 4, p + 8);
    let corpo = p + 8;
    if (tamanho === 1) {
      if (ate - p < 16) quebrado();
      const grande = b.readBigUInt64BE(p + 8);
      if (grande > BigInt(ate - p)) quebrado();
      tamanho = Number(grande);
      corpo = p + 16;
    } else if (tamanho === 0) tamanho = ate - p;
    if (tamanho < corpo - p || p + tamanho > ate) quebrado();
    lista.push({ tipo, inicio: p, corpo, fim: p + tamanho });
    p += tamanho;
  }
  return lista;
}

const filhas = (b: Buffer, c: Caixa) => caixas(b, c.corpo, c.fim);
const achar = (lista: Caixa[], tipo: string) => lista.find((c) => c.tipo === tipo);

/** Confere que há `n` bytes no corpo da caixa a partir de `deslocamento`. */
function cabe(c: Caixa, deslocamento: number, n: number) {
  if (c.corpo + deslocamento + n > c.fim) quebrado();
}

/** Duração e escala de tempo de uma caixa "completa" (versão 0: 32 bits; versão 1: 64 bits): mvhd e mdhd. */
function duracaoDaCaixa(b: Buffer, c: Caixa): { escala: number; duracao: bigint } {
  cabe(c, 0, 4);
  const versao = b[c.corpo]!;
  if (versao === 1) {
    cabe(c, 4, 28);
    return { escala: b.readUInt32BE(c.corpo + 20), duracao: b.readBigUInt64BE(c.corpo + 24) };
  }
  if (versao !== 0) quebrado();
  cabe(c, 4, 16);
  const d = b.readUInt32BE(c.corpo + 16);
  // 0xFFFFFFFF quer dizer "não se sabe".
  return { escala: b.readUInt32BE(c.corpo + 12), duracao: d === 0xffffffff ? 0n : BigInt(d) };
}

function emMs(escala: number, duracao: bigint): number {
  if (!escala || duracao <= 0n) return 0;
  const ms = (duracao * 1000n) / BigInt(escala);
  return ms > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(ms);
}

/** Largura e altura da trilha (tkhd, ponto fixo 16.16), giradas pela matriz quando o vídeo está de lado (90 ou 270 graus). */
function tamanhoDaTrilha(b: Buffer, c: Caixa): { largura: number; altura: number } {
  cabe(c, 0, 4);
  const versao = b[c.corpo]!;
  if (versao !== 0 && versao !== 1) quebrado();
  // Depois de versão e marcas: datas e duração (v0: 4+4+4+4+4; v1: 8+8+4+4+8), 8 reservados, camada, grupo, volume e 2
  // reservados (8), a matriz (36) e então largura e altura (4 + 4).
  const matriz = 4 + (versao === 1 ? 32 : 20) + 8 + 8;
  cabe(c, matriz, 44);
  const a = b.readInt32BE(c.corpo + matriz);
  const bb = b.readInt32BE(c.corpo + matriz + 4);
  const largura = Math.round(b.readUInt32BE(c.corpo + matriz + 36) / 65536);
  const altura = Math.round(b.readUInt32BE(c.corpo + matriz + 40) / 65536);
  const deLado = a === 0 && Math.abs(bb) === 0x10000;
  return deLado ? { largura: altura, altura: largura } : { largura, altura };
}

/** O tipo da caixa `hdlr` da trilha (vide, soun...). */
function manipulador(b: Buffer, c: Caixa): string {
  cabe(c, 0, 12);
  return b.toString("latin1", c.corpo + 8, c.corpo + 12);
}

/** A primeira entrada do `stsd` (a codificação) e, se for vídeo, a largura e a altura dela (para quando o tkhd vem zerado). */
function entradaDoStsd(b: Buffer, c: Caixa): { tipo: string; largura: number; altura: number } {
  cabe(c, 0, 8);
  if (b.readUInt32BE(c.corpo + 4) < 1) quebrado();
  const [primeira] = caixas(b, c.corpo + 8, c.fim);
  if (!primeira) quebrado();
  // Entrada visual: 6 reservados, índice (2), 16 de pré-definidos e reservados, largura (2) e altura (2).
  const temTamanho = primeira.fim - primeira.corpo >= 28;
  return {
    tipo: primeira.tipo,
    largura: temTamanho ? b.readUInt16BE(primeira.corpo + 24) : 0,
    altura: temTamanho ? b.readUInt16BE(primeira.corpo + 26) : 0,
  };
}

/** Lê o MP4 inteiro (já montado na memória). Recusa o que não for MP4 com trilha de vídeo legível. */
export function lerMp4(b: Buffer): InfoDoMp4 {
  if (!pareceMp4(b)) throw new ErroDeRegra("dados_invalidos", RECUSA);
  const topo = caixas(b, 0, b.length);
  const ftyp = topo[0]!;
  if (ftyp.tipo !== "ftyp" || ftyp.fim - ftyp.corpo < 8) quebrado();
  const marcas = [b.toString("latin1", ftyp.corpo, ftyp.corpo + 4)];
  for (let p = ftyp.corpo + 8; p + 4 <= ftyp.fim; p += 4) marcas.push(b.toString("latin1", p, p + 4));
  if (!marcas.some((m) => MARCAS_DE_MP4.has(m))) throw new ErroDeRegra("dados_invalidos", RECUSA);
  const moov = topo.filter((c) => c.tipo === "moov");
  if (moov.length !== 1 || !achar(topo, "mdat")) quebrado();

  const dentro = filhas(b, moov[0]!);
  const mvhd = achar(dentro, "mvhd");
  if (!mvhd) quebrado();
  const geral = duracaoDaCaixa(b, mvhd);
  let duracaoMs = emMs(geral.escala, geral.duracao);

  let video: { codificacao: string; largura: number; altura: number; duracaoMs: number } | null = null;
  let temAudio = false;
  let trilhas = 0;
  for (const trak of dentro.filter((c) => c.tipo === "trak")) {
    if (++trilhas > 32) quebrado();
    const t = filhas(b, trak);
    const tkhd = achar(t, "tkhd");
    const mdia = achar(t, "mdia");
    if (!tkhd || !mdia) quebrado();
    const m = filhas(b, mdia);
    const hdlr = achar(m, "hdlr");
    if (!hdlr) quebrado();
    const tipo = manipulador(b, hdlr);
    if (tipo === "soun") temAudio = true;
    if (tipo !== "vide" || video) continue;
    const mdhd = achar(m, "mdhd");
    const minf = achar(m, "minf");
    const stbl = minf ? achar(filhas(b, minf), "stbl") : undefined;
    const stsd = stbl ? achar(filhas(b, stbl), "stsd") : undefined;
    if (!mdhd || !stsd) quebrado();
    const entrada = entradaDoStsd(b, stsd);
    const tamanho = tamanhoDaTrilha(b, tkhd);
    const daTrilha = duracaoDaCaixa(b, mdhd);
    video = {
      codificacao: entrada.tipo,
      largura: tamanho.largura || entrada.largura,
      altura: tamanho.altura || entrada.altura,
      duracaoMs: emMs(daTrilha.escala, daTrilha.duracao),
    };
  }
  if (!video) throw new ErroDeRegra("dados_invalidos", "O arquivo MP4 não tem vídeo.");
  if (video.codificacao === "encv") throw new ErroDeRegra("dados_invalidos", "Vídeo protegido contra cópia não pode ir para as TVs.");
  if (!/^[a-z0-9]{4}$/.test(video.codificacao)) throw new ErroDeRegra("dados_invalidos", "Codificação de vídeo não reconhecida. Envie o vídeo em MP4.");

  // Sem duração no mvhd (vídeo em fragmentos), vale a da trilha ou a do mehd.
  if (!duracaoMs) duracaoMs = video.duracaoMs;
  if (!duracaoMs) {
    const mvex = achar(dentro, "mvex");
    const mehd = mvex ? achar(filhas(b, mvex), "mehd") : undefined;
    if (mehd) {
      cabe(mehd, 0, 4);
      const v1 = b[mehd.corpo] === 1;
      cabe(mehd, 4, v1 ? 8 : 4);
      duracaoMs = emMs(geral.escala, v1 ? b.readBigUInt64BE(mehd.corpo + 4) : BigInt(b.readUInt32BE(mehd.corpo + 4)));
    }
  }
  if (!duracaoMs) throw new ErroDeRegra("dados_invalidos", "Não foi possível ler a duração do vídeo.");
  if (!video.largura || !video.altura || video.largura > 8192 || video.altura > 8192) throw new ErroDeRegra("dados_invalidos", "Não foi possível ler o tamanho do vídeo.");
  return { duracaoMs, largura: video.largura, altura: video.altura, codificacao: video.codificacao, temAudio };
}
