import { comParametros } from "@/src/servidor/next";
import { verMiniaturaDaBiblioteca } from "@/src/servidor/rotas";

// A miniatura (biblioteca de mídia das TVs, decisão 0081; midia.editar).
export const GET = comParametros(verMiniaturaDaBiblioteca);
