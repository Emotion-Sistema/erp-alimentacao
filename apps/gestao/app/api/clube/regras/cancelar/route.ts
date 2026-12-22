import { cancelarTrocaDoClube } from "@/src/servidor/rotas";

// Cancela a troca das regras do Clube agendada para depois (decisão 0072, parte 2). Só os sócios e o programador.
export const POST = cancelarTrocaDoClube;
