import { comParametros } from "@/src/servidor/next";
import { ligarMaquininha } from "@/src/servidor/rotas";

// Liga a maquininha (o número do terminal no Mercado Pago Point) a este totem (totens.gerenciar; Totem T5-2b).
export const POST = comParametros(ligarMaquininha);
