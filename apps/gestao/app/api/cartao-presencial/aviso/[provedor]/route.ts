import { comParametros } from "@/src/servidor/next";
import { receberAvisoCartaoPresencial } from "@/src/servidor/rotas";

// Rota PÚBLICA: o aviso do provedor do cartão presencial do totem (decisão 0066, H250 a H259). Limites em rotas/cartao-presencial.ts.
export const POST = comParametros(receberAvisoCartaoPresencial);
