import { comParametros } from "@/src/servidor/next";
import { alterarArquivoDaBiblioteca } from "@/src/servidor/rotas";

// Mudar o nome e a validade (biblioteca de mídia das TVs, decisão 0081; midia.editar).
export const POST = comParametros(alterarArquivoDaBiblioteca);
