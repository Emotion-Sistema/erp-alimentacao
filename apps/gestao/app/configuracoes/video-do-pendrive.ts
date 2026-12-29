/**
 * Faz o vídeo das TVs de produtos NO NAVEGADOR (E34, decisão 0080): desenha cada quadro num canvas (a foto do
 * produto sobre o fundo dela mesma, desfocado, e, se pedido, o nome e o preço), codifica em H.264 com o codificador do próprio
 * navegador (WebCodecs) e monta o MP4 com `montarMp4` (sem trilha de som). Nada vai para o servidor: o servidor não gera nem
 * converte vídeo (decisão 0003 e RC-02).
 *
 * Se o navegador não tiver o codificador de H.264, a tela avisa para usar o Chrome atualizado no computador.
 */
import { CORES_DO_VIDEO_DO_PENDRIVE as COR } from "@erp/interface";
import {
  ErroDoVideoDoPendrive,
  montarMp4,
  quadroEmFaixaLimitada,
  QUADROS_DO_ESMAECER,
  QUADROS_ENTRE_CHAVES,
  QUADROS_POR_SEGUNDO,
  TAMANHOS_DO_VIDEO,
  type OrientacaoDoVideo,
  type QuadroCodificado,
  type TransicaoDoVideo,
} from "@erp/dominio/pendrive";

export const SEM_CODIFICADOR = "Este navegador não consegue fazer o vídeo. Use o Google Chrome atualizado, no computador.";

/** O erro com a frase para a pessoa (o mesmo da montagem do MP4). */
export { ErroDoVideoDoPendrive as ErroDoVideo };

export type SlideDoVideo = { foto: ImageBitmap; nome: string; preco: string };

export type PedidoDoVideo = {
  orientacao: OrientacaoDoVideo;
  segundosPorProduto: number;
  transicao: TransicaoDoVideo;
  comNomeEPreco: boolean;
  slides: readonly SlideDoVideo[];
  /** De 0 a 1, enquanto codifica. */
  aoProgredir?: (parte: number) => void;
  /** Para cancelar no meio (fechar a tela, por exemplo). */
  sinal?: AbortSignal;
};

/**
 * H.264 nesta ordem: High, Main e Baseline, todos no nível 4.0 (o que cobre 1920 x 1080 a 30 quadros). O primeiro que o
 * navegador aceitar. Qual a TV toca não é presumido: o passo a passo pede para conferir na TV na primeira vez.
 */
const PERFIS = ["avc1.640028", "avc1.4d0028", "avc1.42e028"] as const;
/** Bits por segundo: foto parada comprime muito; o teto só segura o quadro inteiro de cada 2 segundos. */
const BITS_POR_SEGUNDO = 8_000_000;

export function temCodificador(): boolean {
  return typeof window !== "undefined" && typeof window.VideoEncoder === "function" && typeof window.VideoFrame === "function";
}

async function configuracao(largura: number, altura: number): Promise<VideoEncoderConfig> {
  if (!temCodificador()) throw new ErroDoVideoDoPendrive(SEM_CODIFICADOR);
  for (const codec of PERFIS) {
    const c: VideoEncoderConfig = { codec, width: largura, height: altura, bitrate: BITS_POR_SEGUNDO, framerate: QUADROS_POR_SEGUNDO, avc: { format: "avc" }, latencyMode: "quality" };
    try {
      const r = await VideoEncoder.isConfigSupported(c);
      if (r.supported) return c;
    } catch {
      // Configuração que o navegador nem entende: tenta a próxima.
    }
  }
  throw new ErroDoVideoDoPendrive(SEM_CODIFICADOR);
}

type Tela = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function novaTela(largura: number, altura: number): { canvas: OffscreenCanvas | HTMLCanvasElement; ctx: Tela } {
  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas === "function" ? new OffscreenCanvas(largura, altura) : Object.assign(document.createElement("canvas"), { width: largura, height: altura });
  // Lido a cada quadro (getImageData): o navegador guarda a imagem do jeito mais rápido para ler.
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as Tela | null;
  if (!ctx) throw new ErroDoVideoDoPendrive(SEM_CODIFICADOR);
  return { canvas, ctx };
}

/** Quebra o nome em até 2 linhas que cabem na largura; o que sobra vira "...". */
function linhasDoNome(ctx: Tela, texto: string, largura: number): string[] {
  const palavras = texto.split(/\s+/).filter(Boolean);
  const linhas: string[] = [];
  let atual = "";
  for (const p of palavras) {
    const teste = atual ? `${atual} ${p}` : p;
    if (ctx.measureText(teste).width <= largura || !atual) atual = teste;
    else {
      linhas.push(atual);
      atual = p;
    }
  }
  if (atual) linhas.push(atual);
  if (linhas.length <= 2) return linhas;
  let segunda = linhas.slice(1).join(" ");
  while (segunda.length > 1 && ctx.measureText(`${segunda}...`).width > largura) segunda = segunda.slice(0, -1);
  return [linhas[0]!, `${segunda.trimEnd()}...`];
}

/** Desenha um produto inteiro na tela: o fundo (a própria foto, desfocada e escura), a foto inteira e o nome e o preço. */
function desenharSlide(ctx: Tela, s: SlideDoVideo, largura: number, altura: number, comNomeEPreco: boolean) {
  const { foto } = s;
  ctx.save();
  ctx.fillStyle = COR.fundo;
  ctx.fillRect(0, 0, largura, altura);
  // Fundo: a foto cobrindo a tela toda, desfocada e escurecida (nada de faixa preta em volta da foto).
  const cobre = Math.max(largura / foto.width, altura / foto.height);
  ctx.filter = "blur(40px) brightness(0.45)";
  ctx.drawImage(foto, (largura - foto.width * cobre) / 2, (altura - foto.height * cobre) / 2, foto.width * cobre, foto.height * cobre);
  ctx.filter = "none";
  // A foto inteira, sem cortar, com margem; com o nome e o preço, a parte de baixo fica para eles.
  const menor = Math.min(largura, altura);
  const margem = Math.round(menor * 0.05);
  const faixa = comNomeEPreco ? Math.round(menor * 0.24) : 0;
  const caixaL = largura - 2 * margem;
  const caixaA = altura - 2 * margem - faixa;
  const cabe = Math.min(caixaL / foto.width, caixaA / foto.height);
  const w = foto.width * cabe;
  const h = foto.height * cabe;
  ctx.drawImage(foto, (largura - w) / 2, margem + (caixaA - h) / 2, w, h);
  if (comNomeEPreco) {
    const g = ctx.createLinearGradient(0, altura - faixa - margem, 0, altura);
    g.addColorStop(0, COR.faixaInicio);
    g.addColorStop(0.35, COR.faixaMeio);
    g.addColorStop(1, COR.faixaFim);
    ctx.fillStyle = g;
    ctx.fillRect(0, altura - faixa - margem, largura, faixa + margem);
    const tamNome = Math.round(menor * 0.065);
    const tamPreco = Math.round(menor * 0.06);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.font = `700 ${tamNome}px system-ui, "Segoe UI", Roboto, Arial, sans-serif`;
    const linhas = linhasDoNome(ctx, s.nome, largura - 2 * margem);
    // O preço em baixo; o nome logo acima (uma ou duas linhas).
    const basePreco = altura - margem;
    ctx.font = `800 ${tamPreco}px system-ui, "Segoe UI", Roboto, Arial, sans-serif`;
    const larguraPreco = ctx.measureText(s.preco).width;
    const folga = Math.round(tamPreco * 0.35);
    ctx.fillStyle = COR.preco;
    ctx.beginPath();
    ctx.roundRect(margem, basePreco - tamPreco - folga, larguraPreco + 2 * folga, tamPreco + 2 * folga * 0.9, folga);
    ctx.fill();
    ctx.fillStyle = COR.texto;
    ctx.fillText(s.preco, margem + folga, basePreco - folga * 0.35);
    ctx.font = `700 ${tamNome}px system-ui, "Segoe UI", Roboto, Arial, sans-serif`;
    let base = basePreco - tamPreco - folga * 2.4;
    for (const l of [...linhas].reverse()) {
      ctx.fillText(l, margem, base);
      base -= Math.round(tamNome * 1.15);
    }
  }
  ctx.restore();
}

/** BT.709 em faixa limitada: o padrão do vídeo para TV (revisão do PR 708, L5). */
const FAIXA_LIMITADA: VideoColorSpaceInit = { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false };

/** O que está desenhado na tela, em I420 de faixa limitada (quadroEmFaixaLimitada). */
function emFaixaLimitada(ctx: Tela, largura: number, altura: number): Uint8Array {
  return quadroEmFaixaLimitada(ctx.getImageData(0, 0, largura, altura).data, largura, altura);
}

/** Espera a fila do codificador baixar (sem segurar milhares de quadros na memória). */
async function esperarVez(e: VideoEncoder) {
  while (e.encodeQueueSize > 8) await new Promise<void>((r) => e.addEventListener("dequeue", () => r(), { once: true }));
}

/** Faz o vídeo e devolve o arquivo MP4. */
export async function fazerVideo(p: PedidoDoVideo): Promise<Blob> {
  if (!p.slides.length) throw new ErroDoVideoDoPendrive("Escolha pelo menos um produto.");
  const { largura, altura } = TAMANHOS_DO_VIDEO[p.orientacao];
  const config = await configuracao(largura, altura);
  const quadros: QuadroCodificado[] = [];
  // Guardado num objeto: a configuração chega pela função de saída do codificador.
  const recebido: { avcC: Uint8Array | null; falha: unknown } = { avcC: null, falha: null };
  const codificador = new VideoEncoder({
    output: (pedaco, meta) => {
      const desc = meta?.decoderConfig?.description;
      if (desc && !recebido.avcC) recebido.avcC = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength).slice() : new Uint8Array(desc).slice();
      const dados = new Uint8Array(pedaco.byteLength);
      pedaco.copyTo(dados);
      // O instante vai junto: o montarMp4 recusa quadro fora de ordem (o MP4 daqui não tem reordenação).
      quadros.push({ dados, chave: pedaco.type === "key", tempo: pedaco.timestamp });
    },
    error: (e) => {
      recebido.falha ??= e;
    },
  });
  codificador.configure(config);

  const atual = novaTela(largura, altura);
  const proximo = p.transicao === "esmaecer" ? novaTela(largura, altura) : null;
  const saida = novaTela(largura, altura);
  const porSlide = Math.round(p.segundosPorProduto * QUADROS_POR_SEGUNDO);
  const total = porSlide * p.slides.length;
  const microPorQuadro = 1_000_000 / QUADROS_POR_SEGUNDO;
  const esmaecer = proximo && p.slides.length > 1 ? Math.min(QUADROS_DO_ESMAECER, Math.floor(porSlide / 2)) : 0;
  let i = 0;
  try {
    for (let s = 0; s < p.slides.length; s++) {
      desenharSlide(atual.ctx, p.slides[s]!, largura, altura, p.comNomeEPreco);
      // O próximo (no fim, o primeiro de novo: a repetição da TV emenda sem salto).
      if (proximo && esmaecer) desenharSlide(proximo.ctx, p.slides[(s + 1) % p.slides.length]!, largura, altura, p.comNomeEPreco);
      // O quadro parado do produto, já em faixa limitada, uma vez só; os do esmaecer, um por um.
      const parado = emFaixaLimitada(atual.ctx, largura, altura);
      for (let q = 0; q < porSlide; q++, i++) {
        if (p.sinal?.aborted) throw new ErroDoVideoDoPendrive("Vídeo cancelado.");
        if (recebido.falha) throw recebido.falha;
        const noFim = q - (porSlide - esmaecer);
        let dados = parado;
        if (proximo && noFim >= 0) {
          saida.ctx.globalAlpha = 1;
          saida.ctx.drawImage(atual.canvas, 0, 0);
          saida.ctx.globalAlpha = (noFim + 1) / (esmaecer + 1);
          saida.ctx.drawImage(proximo.canvas, 0, 0);
          saida.ctx.globalAlpha = 1;
          dados = emFaixaLimitada(saida.ctx, largura, altura);
        }
        const quadro = new VideoFrame(dados, {
          format: "I420",
          codedWidth: largura,
          codedHeight: altura,
          timestamp: Math.round(i * microPorQuadro),
          duration: Math.round(microPorQuadro),
          colorSpace: FAIXA_LIMITADA,
        });
        try {
          codificador.encode(quadro, { keyFrame: i % QUADROS_ENTRE_CHAVES === 0 });
        } finally {
          quadro.close();
        }
        await esperarVez(codificador);
        if (i % 30 === 0) p.aoProgredir?.(i / total);
      }
    }
    await codificador.flush();
  } finally {
    if (codificador.state !== "closed") codificador.close();
  }
  if (recebido.falha) throw recebido.falha;
  const avcC = recebido.avcC;
  if (!avcC || quadros.length !== total) throw new ErroDoVideoDoPendrive("O vídeo não saiu inteiro. Tente de novo.");
  p.aoProgredir?.(1);
  const partes = montarMp4({ largura, altura, quadrosPorSegundo: QUADROS_POR_SEGUNDO, avcC, quadros });
  return new Blob(partes as BlobPart[], { type: "video/mp4" });
}
