import { comParametros } from "@/src/servidor/next";
import { simularPixDoTotem } from "@/src/servidor/rotas";

// "Simular pagamento (teste)" do Pix do totem: paga no banco simulado e pede a conferência ao worker (decisão 0066, H310).
export const POST = comParametros(simularPixDoTotem);
