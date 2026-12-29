import { comParametros } from "@/src/servidor/next";
import { verFotoParaOPendrive } from "@/src/servidor/rotas";

// A foto ativa de um produto, para o vídeo do pendrive das TVs de produtos (tvs.gerenciar).
export const GET = comParametros(verFotoParaOPendrive);
