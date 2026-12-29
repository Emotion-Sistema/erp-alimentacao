import { comParametros } from "@/src/servidor/next";
import { tirarArquivoDaBiblioteca } from "@/src/servidor/rotas";

// Tirar da biblioteca (fica inativo) (biblioteca de mídia das TVs, decisão 0081; midia.editar).
export const POST = comParametros(tirarArquivoDaBiblioteca);
