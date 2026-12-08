import { comParametros } from "@/src/servidor/next";
import { receberAvisoPix } from "@/src/servidor/rotas";

// Rota PÚBLICA: o aviso de pagamento do provedor Pix (decisão 0043). Validação, limite e corpo máximo em rotas.ts.
export const POST = comParametros(receberAvisoPix);
