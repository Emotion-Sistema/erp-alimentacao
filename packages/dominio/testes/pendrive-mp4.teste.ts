/**
 * A montagem do MP4 do vídeo do pendrive (E34; decisão 0080), sem banco: as caixas do arquivo lidas de volta
 * por um leitor à parte, escrito aqui (o tamanho de cada caixa fecha, o índice vem antes dos quadros, a posição dos quadros
 * aponta para o primeiro byte deles, os tamanhos e os quadros inteiros batem, a duração, o tamanho em pixels, só uma trilha e
 * ela de vídeo, sem som). E os textos da tela (preço, duração e nome do arquivo). O vídeo de verdade, feito pelo navegador, é
 * conferido no teste de tela (pendrive.spec.ts).
 */
import { describe, expect, it } from "vitest";
import { duracaoDoVideo, montarMp4, nomeDoArquivoDoVideo, textoDoPreco, type QuadroCodificado } from "../src/pendrive-comum";

type Caixa = { tipo: string; inicio: number; corpo: number; fim: number };
function caixas(b: Buffer, de: number, ate: number): Caixa[] {
  const l: Caixa[] = [];
  for (let p = de; p < ate; ) {
    const t = b.readUInt32BE(p);
    expect(t, `caixa em ${p}`).toBeGreaterThanOrEqual(8);
    expect(p + t, `caixa em ${p} passa do fim`).toBeLessThanOrEqual(ate);
    l.push({ tipo: b.toString("latin1", p + 4, p + 8), inicio: p, corpo: p + 8, fim: p + t });
    p += t;
  }
  return l;
}
const dentro = (b: Buffer, c: Caixa, ...caminho: string[]): Caixa => {
  let atual = c;
  for (const tipo of caminho) {
    const achada = caixas(b, atual.corpo, atual.fim).find((x) => x.tipo === tipo);
    expect(achada, `${caminho.join("/")}: falta ${tipo}`).toBeDefined();
    atual = achada!;
  }
  return atual;
};

const AVCC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 2, 0x68, 0xee]);
const quadro = (n: number, chave: boolean, tamanho = 10 + n): QuadroCodificado => ({ dados: Uint8Array.from({ length: tamanho }, (_, i) => (n * 7 + i) & 0xff), chave });

function montar(quadros: QuadroCodificado[], largura = 1920, altura = 1080) {
  return Buffer.concat(montarMp4({ largura, altura, quadrosPorSegundo: 30, avcC: AVCC, quadros }));
}

describe("montar o MP4", () => {
  it("ftyp, moov e mdat, nesta ordem; os quadros no mdat, na posição que o stco diz; tamanhos, quadros inteiros e duração", () => {
    const quadros = Array.from({ length: 90 }, (_, i) => quadro(i, i % 60 === 0));
    const b = montar(quadros);
    const topo = caixas(b, 0, b.length);
    expect(topo.map((c) => c.tipo)).toEqual(["ftyp", "moov", "mdat"]);
    const ftyp = topo[0]!;
    expect(b.toString("latin1", ftyp.corpo, ftyp.corpo + 4)).toBe("isom");
    const moov = topo[1]!;
    const mdat = topo[2]!;
    // Só uma trilha, de vídeo, sem som.
    expect(caixas(b, moov.corpo, moov.fim).map((c) => c.tipo)).toEqual(["mvhd", "trak"]);
    expect(b.includes(Buffer.from("soun"))).toBe(false);
    expect(b.includes(Buffer.from("smhd"))).toBe(false);
    const hdlr = dentro(b, moov, "trak", "mdia", "hdlr");
    expect(b.toString("latin1", hdlr.corpo + 8, hdlr.corpo + 12)).toBe("vide");
    // Duração: 90 quadros a 30 por segundo = 3 s (mvhd em milissegundos; mdhd em 30000 por segundo).
    const mvhd = dentro(b, moov, "mvhd");
    expect([b.readUInt32BE(mvhd.corpo + 12), b.readUInt32BE(mvhd.corpo + 16)]).toEqual([1000, 3000]);
    const mdhd = dentro(b, moov, "trak", "mdia", "mdhd");
    expect([b.readUInt32BE(mdhd.corpo + 12), b.readUInt32BE(mdhd.corpo + 16)]).toEqual([30000, 90000]);
    // Tamanho em pixels, no tkhd (16.16) e na entrada avc1.
    const tkhd = dentro(b, moov, "trak", "tkhd");
    expect([b.readUInt32BE(tkhd.corpo + 76) >>> 16, b.readUInt32BE(tkhd.corpo + 80) >>> 16]).toEqual([1920, 1080]);
    const stbl = dentro(b, moov, "trak", "mdia", "minf", "stbl");
    const stsd = dentro(b, stbl, "stsd");
    const avc1 = caixas(b, stsd.corpo + 8, stsd.fim)[0]!;
    expect(avc1.tipo).toBe("avc1");
    expect([b.readUInt16BE(avc1.corpo + 24), b.readUInt16BE(avc1.corpo + 26)]).toEqual([1920, 1080]);
    const avcC = caixas(b, avc1.corpo + 78, avc1.fim)[0]!;
    expect(avcC.tipo).toBe("avcC");
    expect(Buffer.from(b.subarray(avcC.corpo, avcC.fim))).toEqual(Buffer.from(AVCC));
    // Cada quadro dura o mesmo (30 por segundo constante).
    const stts = dentro(b, stbl, "stts");
    expect([b.readUInt32BE(stts.corpo + 4), b.readUInt32BE(stts.corpo + 8), b.readUInt32BE(stts.corpo + 12)]).toEqual([1, 90, 1000]);
    // Os quadros inteiros: o 1 e o 61.
    const stss = dentro(b, stbl, "stss");
    expect([b.readUInt32BE(stss.corpo + 4), b.readUInt32BE(stss.corpo + 8), b.readUInt32BE(stss.corpo + 12)]).toEqual([2, 1, 61]);
    // Tamanhos e posição: o mdat começa onde o stco diz e os quadros estão lá, na ordem, sem nada no meio.
    const stsz = dentro(b, stbl, "stsz");
    expect(b.readUInt32BE(stsz.corpo + 8)).toBe(90);
    const tamanhos = Array.from({ length: 90 }, (_, i) => b.readUInt32BE(stsz.corpo + 12 + 4 * i));
    expect(tamanhos).toEqual(quadros.map((q) => q.dados.length));
    const stco = dentro(b, stbl, "stco");
    const posicao = b.readUInt32BE(stco.corpo + 8);
    expect(posicao).toBe(mdat.corpo);
    let p = posicao;
    for (const q of quadros) {
      expect(Buffer.from(b.subarray(p, p + q.dados.length))).toEqual(Buffer.from(q.dados));
      p += q.dados.length;
    }
    expect(p).toBe(b.length);
  });

  it("em pé: 1080 x 1920 nos dois lugares", () => {
    const b = montar([quadro(0, true), quadro(1, false)], 1080, 1920);
    const moov = caixas(b, 0, b.length).find((c) => c.tipo === "moov")!;
    const tkhd = dentro(b, moov, "trak", "tkhd");
    expect([b.readUInt32BE(tkhd.corpo + 76) >>> 16, b.readUInt32BE(tkhd.corpo + 80) >>> 16]).toEqual([1080, 1920]);
  });

  it("recusa: sem quadro, sem configuração, começar sem quadro inteiro, tamanho torto", () => {
    expect(() => montar([])).toThrow("sem nenhum quadro");
    expect(() => montarMp4({ largura: 1920, altura: 1080, quadrosPorSegundo: 30, avcC: new Uint8Array(), quadros: [quadro(0, true)] })).toThrow("Configuração");
    expect(() => montar([quadro(0, false), quadro(1, true)])).toThrow("quadro inteiro");
    expect(() => montar([quadro(0, true)], 1919.5, 1080)).toThrow("Tamanho");
    expect(() => montar([quadro(0, true)], 8, 1080)).toThrow("Tamanho");
  });
});

describe("os textos da tela", () => {
  it("preço, duração e nome do arquivo", () => {
    expect(textoDoPreco({ precoCentavos: 3290, aPartirDe: false })).toBe("R$ 32,90");
    expect(textoDoPreco({ precoCentavos: 123456, aPartirDe: true })).toBe("a partir de R$ 1.234,56");
    expect(duracaoDoVideo(12, 6)).toBe(72);
    expect(nomeDoArquivoDoVideo("deitado", new Date(2026, 11, 29))).toBe("produtos-deitado-2026-12-29.mp4");
    expect(nomeDoArquivoDoVideo("em_pe", new Date(2027, 0, 5))).toBe("produtos-em-pe-2027-01-05.mp4");
  });
});
