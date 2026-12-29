import { comParametros } from "@/src/servidor/next";
import { concluirVideoDaBiblioteca } from "@/src/servidor/rotas";

// Concluir o envio do vídeo (biblioteca de mídia das TVs, decisão 0081; midia.editar).
export const POST = comParametros(concluirVideoDaBiblioteca);
