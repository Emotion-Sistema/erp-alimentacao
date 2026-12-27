import { comParametros } from "@/src/servidor/next";
import { desligarMaquininha } from "@/src/servidor/rotas";

// Desliga a maquininha deste totem (totens.gerenciar; Totem T5-2b). Com um pagamento esperando nela, recusado.
export const POST = comParametros(desligarMaquininha);
