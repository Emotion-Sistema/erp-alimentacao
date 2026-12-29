import { comParametros } from "@/src/servidor/next";
import { desistirDoVideoDaBiblioteca } from "@/src/servidor/rotas";

// Desistir do envio do vídeo (biblioteca de mídia das TVs, decisão 0081; midia.editar).
export const POST = comParametros(desistirDoVideoDaBiblioteca);
