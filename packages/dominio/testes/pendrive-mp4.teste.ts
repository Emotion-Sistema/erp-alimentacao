/**
 * A montagem do MP4 do vídeo do pendrive (E34; decisão 0080), sem banco: as caixas do arquivo lidas de volta
 * por um leitor à parte, escrito aqui (o tamanho de cada caixa fecha, o índice vem antes dos quadros, a posição dos quadros
 * aponta para o primeiro byte deles, os tamanhos e os quadros inteiros batem, a duração, o tamanho em pixels, só uma trilha e
 * ela de vídeo, sem som). E os textos da tela (preço, duração e nome do arquivo). O vídeo de verdade, feito pelo navegador, é
 * conferido no teste de tela (pendrive.spec.ts).
 */
import { describe, expect, it } from "vitest";
import {
  duracaoDoVideo,
  ErroDoVideoDoPendrive,
  montarMp4,
  mensagemDoErroDoVideo,
  mudancasNosEscolhidos,
  nomeDoArquivoDoVideo,
  quadroEmFaixaLimitada,
  textoDeProdutos,
  textoDoPreco,
  textoDosQueFicaramDeFora,
  type ProdutoParaOPendrive,
  type QuadroCodificado,
} from "../src/pendrive-comum";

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
const quadro = (n: number, chave: boolean, tamanho = 10 + n): QuadroCodificado => ({ dados: Uint8Array.from({ length: tamanho }, (_, i) => (n * 7 + i) & 0xff), chave, tempo: Math.round((n * 1_000_000) / 30) });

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

  it("quadros fora de ordem (instante igual ou anterior ao de antes): recusa com a frase para a pessoa (revisão do PR 708, L4)", () => {
    const fora = [quadro(0, true), quadro(2, false), quadro(1, false)];
    expect(() => montar(fora)).toThrow(ErroDoVideoDoPendrive);
    expect(() => montar(fora)).toThrow("numa ordem que o sistema não monta");
    const repetido = [quadro(0, true), quadro(1, false), { ...quadro(2, false), tempo: quadro(1, false).tempo }];
    expect(() => montar(repetido)).toThrow("numa ordem que o sistema não monta");
    // Em ordem, mesmo com o instante pulando, monta.
    expect(() => montar([quadro(0, true), quadro(5, false), quadro(9, false)])).not.toThrow();
  });

  it("recusa: sem quadro, sem configuração, começar sem quadro inteiro, tamanho torto", () => {
    expect(() => montar([])).toThrow(ErroDoVideoDoPendrive);
    expect(() => montar([])).toThrow("sem nenhum quadro");
    expect(() => montarMp4({ largura: 1920, altura: 1080, quadrosPorSegundo: 30, avcC: new Uint8Array(), quadros: [quadro(0, true)] })).toThrow("Configuração");
    expect(() => montar([quadro(0, false), quadro(1, true)])).toThrow("quadro inteiro");
    expect(() => montar([quadro(0, true)], 1919.5, 1080)).toThrow("Tamanho");
    expect(() => montar([quadro(0, true)], 8, 1080)).toThrow("Tamanho");
  });
});

describe("o quadro em faixa limitada (BT.709, 16 a 235; revisão do PR 708, L5)", () => {
  const cor = (r: number, g: number, b: number, l = 4, a = 2) => {
    const rgba = new Uint8Array(l * a * 4);
    for (let i = 0; i < l * a; i++) rgba.set([r, g, b, 255], i * 4);
    return quadroEmFaixaLimitada(rgba, l, a);
  };
  it("branco 235, preto 16, cinza sem cor (128); o tamanho do I420 certo", () => {
    const branco = cor(255, 255, 255);
    expect(branco.length).toBe(4 * 2 * 1.5);
    expect([...branco.subarray(0, 8)].every((v) => v === 235)).toBe(true);
    expect([...branco.subarray(8)].every((v) => v === 128)).toBe(true);
    const preto = cor(0, 0, 0);
    expect([...preto.subarray(0, 8)].every((v) => v === 16)).toBe(true);
    expect([...preto.subarray(8)].every((v) => v === 128)).toBe(true);
  });
  it("o laranja do preço volta quase igual (BT.709 de ida e volta)", () => {
    const [y, u, v] = [cor(0xb8, 0x47, 0x0e)[0]!, cor(0xb8, 0x47, 0x0e)[8]!, cor(0xb8, 0x47, 0x0e)[10]!];
    const yy = (y - 16) * (255 / 219);
    const uu = (u - 128) * (255 / 224);
    const vv = (v - 128) * (255 / 224);
    const r = yy + 1.5748 * vv;
    const g = yy - 0.1873 * uu - 0.4681 * vv;
    const b = yy + 1.8556 * uu;
    for (const [obtido, alvo] of [[r, 0xb8], [g, 0x47], [b, 0x0e]] as const) expect(Math.abs(obtido - alvo)).toBeLessThanOrEqual(3);
  });
  it("tamanho ímpar ou dados que não batem: recusa", () => {
    expect(() => quadroEmFaixaLimitada(new Uint8Array(3 * 2 * 4), 3, 2)).toThrow(ErroDoVideoDoPendrive);
    expect(() => quadroEmFaixaLimitada(new Uint8Array(10), 4, 2)).toThrow(ErroDoVideoDoPendrive);
  });
});

describe("a lista mudou antes de fazer o vídeo (revisão do PR 708, L1)", () => {
  const p = (id: number, precoCentavos: number, extra: Partial<ProdutoParaOPendrive> = {}): ProdutoParaOPendrive => ({
    id,
    nome: `Produto ${id}`,
    categoria: "Lanches",
    precoCentavos,
    aPartirDe: false,
    situacao: "disponivel",
    fotoVersao: `${id}0`,
    ...extra,
  });
  it("nada mudou: vazio; saiu da venda, preço, nome e foto: uma frase cada", () => {
    expect(mudancasNosEscolhidos([p(1, 1000), p(2, 2000)], [p(2, 2000), p(1, 1000), p(3, 500)])).toEqual([]);
    expect(
      mudancasNosEscolhidos([p(1, 1000), p(2, 2000), p(3, 900), p(4, 700)], [p(2, 2500), p(3, 900, { nome: "Novo 3" }), p(4, 700, { fotoVersao: "99" })]),
    ).toEqual([
      "Produto 1 não está mais à venda agora (ou ficou sem foto) e saiu do vídeo.",
      "O preço de Produto 2 mudou: de R$ 20,00 para R$ 25,00.",
      "Produto 3 agora se chama Novo 3.",
      "A foto de Produto 4 mudou.",
    ]);
    expect(mudancasNosEscolhidos([p(1, 1000)], [p(1, 1000, { aPartirDe: true })])).toEqual(["O preço de Produto 1 mudou: de R$ 10,00 para a partir de R$ 10,00."]);
  });
});

describe("a frase do erro ao fazer o vídeo (revisões do PR 708, L3 e N1)", () => {
  it("do vídeo, de memória, do codificador e a geral", () => {
    expect(mensagemDoErroDoVideo(new ErroDoVideoDoPendrive("Vídeo grande demais. Escolha menos produtos."))).toBe("Vídeo grande demais. Escolha menos produtos.");
    expect(mensagemDoErroDoVideo(new RangeError("Array buffer allocation failed"))).toContain("ficou sem memória");
    expect(mensagemDoErroDoVideo({ name: "QuotaExceededError" })).toContain("ficou sem memória");
    // O codificador que não conseguiu nem sempre é falta de memória (N1).
    for (const name of ["EncodingError", "OperationError"])
      expect(mensagemDoErroDoVideo({ name })).toBe("Este computador não conseguiu fazer este vídeo. Tente com menos produtos ou menos segundos.");
    expect(mensagemDoErroDoVideo(new Error("x"))).toContain("Não foi possível fazer o vídeo");
    expect(mensagemDoErroDoVideo(null)).toContain("Não foi possível fazer o vídeo");
  });
});

describe("os textos da tela", () => {
  it("quem ficou de fora: singular, plural, os dois motivos e nenhum", () => {
    expect(textoDosQueFicaramDeFora(0, 0)).toBe("");
    expect(textoDosQueFicaramDeFora(1, 0)).toBe("1 produto à venda sem foto ficou de fora");
    expect(textoDosQueFicaramDeFora(2, 1)).toBe(
      "2 produtos à venda sem foto ficaram de fora; 1 produto à venda sem escolha que dê para vender agora (tamanho, opção do combo ou escolha obrigatória esgotada) ficou de fora",
    );
    expect(textoDosQueFicaramDeFora(0, 3)).toMatch(/^3 produtos à venda sem escolha .* ficaram de fora$/);
  });

  it("preço, duração, plural e nome do arquivo", () => {
    expect(textoDeProdutos(1)).toBe("1 produto");
    expect(textoDeProdutos(3)).toBe("3 produtos");
    expect(textoDoPreco({ precoCentavos: 3290, aPartirDe: false })).toBe("R$ 32,90");
    expect(textoDoPreco({ precoCentavos: 123456, aPartirDe: true })).toBe("a partir de R$ 1.234,56");
    expect(duracaoDoVideo(12, 6)).toBe(72);
    expect(nomeDoArquivoDoVideo("deitado", new Date(2026, 11, 29))).toBe("produtos-deitado-2026-12-29.mp4");
    expect(nomeDoArquivoDoVideo("em_pe", new Date(2027, 0, 5))).toBe("produtos-em-pe-2027-01-05.mp4");
  });
});
