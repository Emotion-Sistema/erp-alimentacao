/**
 * A biblioteca de mídia das TVs (E34, PR 1; decisão 0081; RC-02): os números e os tipos que a tela também usa (sem nada do
 * servidor). Os tetos são os da hipótese H1 do plano da E34 (aprovada em 29/12/2026) e o banco confere os mesmos (migração
 * 0184).
 */

/** Maior vídeo aceito: 50 MB (o banco também confere). */
export const MIDIA_VIDEO_BYTES_MAXIMO = 50 * 1024 * 1024;
/** Maior imagem GUARDADA, já refeita em WebP pelo servidor (o arquivo enviado pode ter até 8 MB, como as fotos). */
export const MIDIA_IMAGEM_GRAVADA_MAXIMO = 2 * 1024 * 1024;
/** Tudo o que a biblioteca guarda, somado (enviando, pronto e inativo): 2 GB. */
export const MIDIA_TETO_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
/** O vídeo vai em pedaços deste tamanho (o último é o que sobra). */
export const MIDIA_PEDACO_BYTES = 1024 * 1024;
/** Quanto tempo o envio de um vídeo fica aberto (pelo relógio do banco). */
export const MIDIA_ENVIO_VALE_MINUTOS = 60;
/** Duração aceita do vídeo, em milissegundos (de 1 segundo a 30 minutos). */
export const MIDIA_DURACAO_MINIMA_MS = 1000;
export const MIDIA_DURACAO_MAXIMA_MS = 30 * 60 * 1000;
/** Lado maior da imagem guardada (Full HD, deitada ou em pé). */
export const MIDIA_IMAGEM_LADO_MAXIMO = 1920;
/** Lado menor aceito na imagem enviada (abaixo disso fica borrada numa TV). */
export const MIDIA_IMAGEM_LADO_MINIMO = 480;
/** Lado maior da miniatura (para a lista da biblioteca). */
export const MIDIA_MINIATURA_LADO = 320;
export const MIDIA_MINIATURA_BYTES_MAXIMO = 64 * 1024;

/**
 * As codificações de vídeo que o piloto já provou que o aparelho da TV toca (RC-02, critério de aceite no equipamento real).
 * VAZIA DE PROPÓSITO: o aparelho ainda não foi escolhido (pergunta 1 do plano da E34) e a compatibilidade não é presumida
 * (CLAUDE.md). A biblioteca aceita o MP4 e guarda a codificação lida do próprio arquivo; a tela avisa "ainda não testada na
 * TV". O PR 7 (o roteiro do piloto) preenche esta lista com o que o teste no aparelho de verdade provar.
 */
export const CODIFICACOES_TESTADAS_NA_TV: readonly string[] = [];

export type TipoDaMidia = "imagem" | "video";
export type SituacaoDaMidia = "enviando" | "pronto" | "inativo";
export type OrientacaoDaMidia = "deitada" | "em_pe";

export type ArquivoDaMidia = {
  id: number;
  tipo: TipoDaMidia;
  nome: string;
  situacao: SituacaoDaMidia;
  bytes: number;
  /** As primeiras letras da impressão (sha256), para conferir que é o mesmo arquivo. */
  impressao: string;
  largura: number | null;
  altura: number | null;
  orientacao: OrientacaoDaMidia | null;
  duracaoMs: number | null;
  codificacao: string | null;
  /** A codificação já foi provada no aparelho da TV (CODIFICACOES_TESTADAS_NA_TV)? Só vale para vídeo. */
  testadaNaTv: boolean | null;
  temAudio: boolean | null;
  /** Validade por dia, inclusive (AAAA-MM-DD), no fuso da unidade. Nulo: não vence. */
  validoDe: string | null;
  validoAte: string | null;
  /** A validade já passou (pelo dia de hoje na unidade). */
  vencido: boolean;
  temMiniatura: boolean;
  criadoEm: string;
  criadoPor: string;
  usoAutorizadoPor: string;
  usoAutorizadoEm: string;
  prontoEm: string | null;
  inativadoEm: string | null;
  inativadoPor: string | null;
  /** O envio aberto (só vídeo enviando): quantos pedaços chegaram e até quando. */
  envio: { pedacos: number; recebidos: number; expiraEm: string } | null;
};

export type BibliotecaDaMidia = { arquivos: ArquivoDaMidia[]; guardadoBytes: number; tetoBytes: number };

export type EnvioDeVideoAberto = { id: number; pedacos: number; pedacoBytes: number; expiraEm: string };
