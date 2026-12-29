import { comParametros } from "@/src/servidor/next";
import { verArquivoDaBiblioteca } from "@/src/servidor/rotas";

// O arquivo inteiro (biblioteca de mídia das TVs, decisão 0081; midia.editar).
export const GET = comParametros(verArquivoDaBiblioteca);
