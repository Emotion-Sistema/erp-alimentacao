/**
 * O vídeo das TVs de produtos pelo pendrive (E34, PR 1 no escopo novo; decisão do responsável de 29/12/2026; decisão 0080).
 * As duas TVs de produtos do salão tocam um VÍDEO do pendrive, no USB da própria TV, em repetição: não há player web nem
 * aparelho na TV. A gestão monta esse vídeo NO NAVEGADOR (o servidor não converte nem gera vídeo; decisão 0003 e RC-02): as
 * fotos dos produtos à venda, cada uma por alguns segundos, com o nome e o preço por cima (opcional).
 *
 * Aqui só o que a tela e o servidor dividem, sem banco e sem nada do navegador: os números, os tipos, o texto do preço e a
 * montagem do arquivo MP4 (as "caixas" do formato) a partir dos quadros já codificados em H.264 pelo navegador.
 */
import { reais } from "./dinheiro-comum";

/** Tamanhos do vídeo: deitado (Full HD) ou em pé. */
export const TAMANHOS_DO_VIDEO = {
  deitado: { largura: 1920, altura: 1080 },
  em_pe: { largura: 1080, altura: 1920 },
} as const;
export type OrientacaoDoVideo = keyof typeof TAMANHOS_DO_VIDEO;
/** Quadros por segundo (constante: vídeo de quadros variáveis é o que mais costuma dar problema em TV). */
export const QUADROS_POR_SEGUNDO = 30;
/** Quanto tempo cada produto fica na tela (padrão de 6 s; de 3 a 30 s). */
export const SEGUNDOS_POR_PRODUTO_PADRAO = 6;
export const SEGUNDOS_POR_PRODUTO_MINIMO = 3;
export const SEGUNDOS_POR_PRODUTO_MAXIMO = 30;
/** Esmaecer: meio segundo de uma foto para a outra (no fim, da última para a primeira, para a repetição não dar salto). */
export const QUADROS_DO_ESMAECER = 15;
/** Produtos num vídeo, no máximo (60 x 30 s = 30 minutos). */
export const PRODUTOS_NO_VIDEO_MAXIMO = 60;
/** Um quadro inteiro (com tudo o que é igual) a cada 2 segundos: a TV acha logo onde começar e a repetição volta limpa. */
export const QUADROS_ENTRE_CHAVES = 2 * QUADROS_POR_SEGUNDO;
/** Teto do arquivo montado (o MP4 simples guarda as posições em 32 bits). */
export const VIDEO_BYTES_MAXIMO = 2 ** 32 - 1;

export type TransicaoDoVideo = "esmaecer" | "corte";

/** Um produto que pode ir para o vídeo (só os à venda na loja, com foto; o preço é o da loja, agora). */
export type ProdutoParaOPendrive = {
  id: number;
  nome: string;
  categoria: string;
  /** Preço do canal da loja, em centavos (o mesmo do Novo pedido). */
  precoCentavos: number;
  /** O produto tem tamanhos com preço diferente: o texto é "a partir de". */
  aPartirDe: boolean;
  situacao: "disponivel" | "ultimas";
  /** A versão da foto (muda quando a foto muda); o endereço é /api/tvs/pendrive/foto/<id>?v=<versão>. */
  fotoVersao: string;
};

export type ListaParaOPendrive = {
  produtos: ProdutoParaOPendrive[];
  /** Produtos à venda agora sem foto (não entram no vídeo): só a contagem, para a tela lembrar de cadastrar. */
  semFoto: number;
  /**
   * Produtos à venda agora que não têm, neste momento, uma escolha que dê para vender (todos os tamanhos esgotados, uma parte
   * do combo sem opção à venda, ou a escolha obrigatória sem itens que bastem): ficam de fora e a tela diz quantos (revisão do
   * PR 708, N2).
   */
  semEscolha: number;
  /** Quando a lista foi lida (hora do servidor). O preço fica gravado no vídeo: mudou o preço, gera de novo. */
  lidoEm: string;
};

/** O texto do preço sobre a foto ("R$ 32,90" ou "a partir de R$ 18,00"). */
export function textoDoPreco(p: Pick<ProdutoParaOPendrive, "precoCentavos" | "aPartirDe">): string {
  return `${p.aPartirDe ? "a partir de " : ""}${reais(p.precoCentavos)}`;
}

/** Quantos segundos o vídeo dura (cada produto pelo tempo escolhido). */
export function duracaoDoVideo(produtos: number, segundosPorProduto: number): number {
  return produtos * segundosPorProduto;
}

/** O nome do arquivo para o pendrive: só letras simples, sem espaço (algumas TVs não mostram acento no nome). */
export function nomeDoArquivoDoVideo(orientacao: OrientacaoDoVideo, dia: Date): string {
  const d = `${dia.getFullYear()}-${String(dia.getMonth() + 1).padStart(2, "0")}-${String(dia.getDate()).padStart(2, "0")}`;
  return `produtos-${orientacao === "deitado" ? "deitado" : "em-pe"}-${d}.mp4`;
}

// ---------------------------------------------------------------- montar o MP4

/**
 * Um erro do vídeo com a frase para a pessoa (a tela mostra a mensagem como está): vídeo grande demais, quadros fora de
 * ordem, navegador sem codificador...
 */
export class ErroDoVideoDoPendrive extends Error {}

/**
 * Um quadro já codificado pelo navegador (H.264 no formato "avc": cada parte com o tamanho na frente) e o instante dele, em
 * microssegundos, na ordem em que o navegador entregou.
 */
export type QuadroCodificado = { dados: Uint8Array; chave: boolean; tempo: number };

export type VideoParaMontar = {
  largura: number;
  altura: number;
  quadrosPorSegundo: number;
  /** A configuração do H.264 (a caixa avcC), que o navegador entrega junto do primeiro quadro. */
  avcC: Uint8Array;
  quadros: readonly QuadroCodificado[];
};

const ESCALA_DO_FILME = 1000;
/** Escala de tempo da trilha: cada quadro dura 1000 nela (30 fps = 30000). */
const DURACAO_DO_QUADRO = 1000;

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0);
  return b;
}
function u16(n: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n & 0xffff);
  return b;
}
const zeros = (n: number) => new Uint8Array(n);
const ascii = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));

function juntar(partes: readonly Uint8Array[]): Uint8Array {
  const total = partes.reduce((s, p) => s + p.length, 0);
  const saida = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    saida.set(p, pos);
    pos += p.length;
  }
  return saida;
}

/** Uma caixa do MP4: tamanho, tipo e conteúdo. */
function caixa(tipo: string, ...partes: Uint8Array[]): Uint8Array {
  const corpo = juntar(partes);
  return juntar([u32(8 + corpo.length), ascii(tipo), corpo]);
}
/** Caixa "completa" (com versão e marcas). */
const completa = (tipo: string, versao: number, marcas: number, ...partes: Uint8Array[]) => caixa(tipo, u32(((versao & 0xff) << 24) | (marcas & 0xffffff)), ...partes);

/** A matriz que não gira nem muda o tamanho. */
const MATRIZ = juntar([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);

/**
 * Monta o MP4 (uma trilha de vídeo H.264, SEM trilha de som) com o índice no começo do arquivo ("início rápido"): ftyp, moov
 * e o mdat com os quadros na ordem. Devolve as partes, na ordem, para o navegador juntar num arquivo sem copiar tudo de novo.
 * Recusa o que não fecha (sem quadro, sem configuração, o primeiro quadro não é inteiro, tamanho fora do H.264 de TV).
 */
export function montarMp4(v: VideoParaMontar): Uint8Array[] {
  const n = v.quadros.length;
  const erro = (m: string) => new ErroDoVideoDoPendrive(m);
  if (!n) throw erro("Vídeo sem nenhum quadro.");
  if (!v.avcC.length || v.avcC[0] !== 1) throw erro("Configuração do H.264 inválida.");
  if (!v.quadros[0]!.chave) throw erro("O vídeo precisa começar por um quadro inteiro.");
  if (!Number.isInteger(v.largura) || !Number.isInteger(v.altura) || v.largura < 16 || v.altura < 16 || v.largura > 4096 || v.altura > 4096)
    throw erro("Tamanho do vídeo inválido.");
  if (!Number.isInteger(v.quadrosPorSegundo) || v.quadrosPorSegundo < 1 || v.quadrosPorSegundo > 120) throw erro("Quadros por segundo inválidos.");
  // Este MP4 não tem a tabela de reordenação (ctts): cada quadro sai na ordem em que é mostrado. Se o navegador entregar um
  // quadro com instante igual ou anterior ao do quadro antes dele, recusa em vez de montar um vídeo que a TV toca errado.
  for (let i = 1; i < n; i++)
    if (!(v.quadros[i]!.tempo > v.quadros[i - 1]!.tempo))
      throw erro("Este navegador fez os quadros numa ordem que o sistema não monta. Use o Google Chrome atualizado, no computador.");
  const dadosBytes = v.quadros.reduce((s, q) => s + q.dados.length, 0);
  const escala = v.quadrosPorSegundo * DURACAO_DO_QUADRO;
  const duracaoNaTrilha = n * DURACAO_DO_QUADRO;
  const duracaoMs = Math.round((n * 1000) / v.quadrosPorSegundo);

  const ftyp = caixa("ftyp", ascii("isom"), u32(0x200), ascii("isom"), ascii("iso2"), ascii("avc1"), ascii("mp41"));
  const mvhd = completa("mvhd", 0, 0, u32(0), u32(0), u32(ESCALA_DO_FILME), u32(duracaoMs), u32(0x00010000), u16(0x0100), zeros(10), MATRIZ, zeros(24), u32(2));
  const tkhd = completa("tkhd", 0, 3, u32(0), u32(0), u32(1), u32(0), u32(duracaoMs), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIZ, u32(v.largura << 16), u32(v.altura << 16));
  // Idioma "und" (indefinido), em 3 letras de 5 bits.
  const mdhd = completa("mdhd", 0, 0, u32(0), u32(0), u32(escala), u32(duracaoNaTrilha), u16(0x55c4), u16(0));
  const hdlr = completa("hdlr", 0, 0, u32(0), ascii("vide"), zeros(12), ascii("VideoHandler\0"));
  const vmhd = completa("vmhd", 0, 1, u16(0), zeros(6));
  const dinf = caixa("dinf", completa("dref", 0, 0, u32(1), completa("url ", 0, 1)));
  const avc1 = caixa(
    "avc1",
    zeros(6),
    u16(1), // índice da referência de dados
    zeros(16),
    u16(v.largura),
    u16(v.altura),
    u32(0x00480000), // 72 dpi
    u32(0x00480000),
    u32(0),
    u16(1), // um quadro por amostra
    zeros(32), // nome do compressor (vazio)
    u16(0x0018), // cores de 24 bits
    u16(0xffff),
    caixa("avcC", v.avcC),
  );
  const stsd = completa("stsd", 0, 0, u32(1), avc1);
  const stts = completa("stts", 0, 0, u32(1), u32(n), u32(DURACAO_DO_QUADRO));
  const chaves = v.quadros.flatMap((q, i) => (q.chave ? [i + 1] : []));
  const stss = completa("stss", 0, 0, u32(chaves.length), ...chaves.map(u32));
  // Todos os quadros num pedaço só, seguidos no mdat.
  const stsc = completa("stsc", 0, 0, u32(1), u32(1), u32(n), u32(1));
  const stsz = completa("stsz", 0, 0, u32(0), u32(n), ...v.quadros.map((q) => u32(q.dados.length)));
  // A posição dos quadros depende do tamanho do moov, que não depende dela (sempre 4 bytes): monta, mede e monta de novo.
  const moovCom = (posicao: number) => {
    const stco = completa("stco", 0, 0, u32(1), u32(posicao));
    const stbl = caixa("stbl", stsd, stts, stss, stsc, stsz, stco);
    const minf = caixa("minf", vmhd, dinf, stbl);
    const mdia = caixa("mdia", mdhd, hdlr, minf);
    const trak = caixa("trak", tkhd, mdia);
    return caixa("moov", mvhd, trak);
  };
  const tamanhoDoMoov = moovCom(0).length;
  const inicioDosQuadros = ftyp.length + tamanhoDoMoov + 8;
  const total = inicioDosQuadros + dadosBytes;
  if (total > VIDEO_BYTES_MAXIMO) throw erro("Vídeo grande demais. Escolha menos produtos ou menos segundos por produto.");
  const moov = moovCom(inicioDosQuadros);
  const mdat = juntar([u32(8 + dadosBytes), ascii("mdat")]);
  return [ftyp, moov, mdat, ...v.quadros.map((q) => q.dados)];
}

// ---------------------------------------------------------------- cores do quadro

/**
 * Um quadro do canvas (RGBA) em YUV 4:2:0 (I420) na FAIXA LIMITADA (16 a 235), na regra BT.709: o padrão do vídeo para TV.
 * O canvas entregue direto ao codificador sai em faixa completa (0 a 255), que algumas TVs mostram com o preto acinzentado ou
 * as cores lavadas; com o quadro já em faixa limitada, o codificador marca o vídeo como "tv" (revisão do PR 708, L5). A cor de
 * cada 2 x 2 pixels é a média deles. Largura e altura pares.
 */
export function quadroEmFaixaLimitada(rgba: Uint8Array | Uint8ClampedArray, largura: number, altura: number): Uint8Array {
  if (largura % 2 || altura % 2 || rgba.length !== largura * altura * 4) throw new ErroDoVideoDoPendrive("Tamanho do quadro inválido.");
  const area = largura * altura;
  const saida = new Uint8Array(area + area / 2);
  const inicioU = area;
  const inicioV = area + area / 4;
  const ky = 219 / 255;
  const kc = 224 / 255;
  for (let y = 0; y < altura; y += 2) {
    for (let x = 0; x < largura; x += 2) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = (y + dy) * largura + x + dx;
          const p = i * 4;
          const r = rgba[p]!;
          const g = rgba[p + 1]!;
          const b = rgba[p + 2]!;
          saida[i] = Math.round(16 + (0.2126 * r + 0.7152 * g + 0.0722 * b) * ky);
          sr += r;
          sg += g;
          sb += b;
        }
      }
      const r = sr / 4;
      const g = sg / 4;
      const b = sb / 4;
      const c = (y / 2) * (largura / 2) + x / 2;
      saida[inicioU + c] = Math.round(128 + (-0.1146 * r - 0.3854 * g + 0.5 * b) * kc);
      saida[inicioV + c] = Math.round(128 + (0.5 * r - 0.4542 * g - 0.0458 * b) * kc);
    }
  }
  return saida;
}

// ---------------------------------------------------------------- a lista mudou?

/**
 * O que mudou nos produtos escolhidos entre a lista que a tela tinha e a lida agora, na hora de fazer o vídeo (revisão do PR
 * 708, L1): saiu da venda, mudou o preço, o nome ou a foto. Vazio: nada mudou, pode fazer o vídeo com a lista de agora.
 */
export function mudancasNosEscolhidos(antes: readonly ProdutoParaOPendrive[], agora: readonly ProdutoParaOPendrive[]): string[] {
  const novos = new Map(agora.map((p) => [p.id, p]));
  const linhas: string[] = [];
  for (const p of antes) {
    const n = novos.get(p.id);
    if (!n) {
      linhas.push(`${p.nome} não está mais à venda agora (ou ficou sem foto) e saiu do vídeo.`);
      continue;
    }
    if (n.precoCentavos !== p.precoCentavos || n.aPartirDe !== p.aPartirDe) linhas.push(`O preço de ${n.nome} mudou: de ${textoDoPreco(p)} para ${textoDoPreco(n)}.`);
    if (n.nome !== p.nome) linhas.push(`${p.nome} agora se chama ${n.nome}.`);
    if (n.fotoVersao !== p.fotoVersao) linhas.push(`A foto de ${n.nome} mudou.`);
  }
  return linhas;
}

/** "1 produto", "3 produtos". */
export const textoDeProdutos = (n: number) => `${n} ${n === 1 ? "produto" : "produtos"}`;

// ---------------------------------------------------------------- a frase do erro

/**
 * A frase certa para cada erro ao fazer o vídeo (revisões do PR 708, L3 e N1): a do próprio vídeo (`ErroDoVideoDoPendrive`), a
 * de memória (RangeError ou QuotaExceededError: faltou memória mesmo), a do codificador que não conseguiu (EncodingError ou
 * OperationError: nem sempre é memória) e a geral.
 */
export function mensagemDoErroDoVideo(e: unknown): string {
  if (e instanceof ErroDoVideoDoPendrive) return e.message;
  const nome = (e as { name?: string } | null)?.name;
  if (e instanceof RangeError || nome === "QuotaExceededError")
    return "Este computador ficou sem memória para fazer este vídeo. Escolha menos produtos ou menos segundos por produto e tente de novo.";
  if (nome === "EncodingError" || nome === "OperationError") return "Este computador não conseguiu fazer este vídeo. Tente com menos produtos ou menos segundos.";
  return "Não foi possível fazer o vídeo. Tente com menos produtos ou menos segundos por produto; se continuar, use o Google Chrome atualizado, no computador.";
}

/**
 * Quantos produtos à venda ficaram de fora do vídeo e por quê, numa frase (revisão do PR 708, N2): sem foto e sem escolha que
 * dê para vender agora. Vazio: nenhum ficou de fora.
 */
export function textoDosQueFicaramDeFora(semFoto: number, semEscolha: number): string {
  const parte = (n: number, motivo: string) => (n === 1 ? `1 produto à venda ${motivo} ficou de fora` : `${n} produtos à venda ${motivo} ficaram de fora`);
  return [
    semFoto > 0 ? parte(semFoto, "sem foto") : "",
    semEscolha > 0 ? parte(semEscolha, "sem escolha que dê para vender agora (tamanho, opção do combo ou escolha obrigatória esgotada)") : "",
  ]
    .filter(Boolean)
    .join("; ");
}
