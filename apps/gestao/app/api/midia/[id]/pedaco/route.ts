import { comParametros } from "@/src/servidor/next";
import { enviarPedacoDaBiblioteca } from "@/src/servidor/rotas";

// Um pedaço do vídeo (biblioteca de mídia das TVs, decisão 0081; midia.editar).
export const POST = comParametros(enviarPedacoDaBiblioteca);
