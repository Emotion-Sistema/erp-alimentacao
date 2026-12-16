import { comParametros } from "@/src/servidor/next";
import { verCpfDoFuncionario } from "@/src/servidor/rotas";

// "Mostrar CPF" (decisão 0063): POST porque grava na auditoria que o CPF foi visto (com a conferência de origem).
export const POST = comParametros(verCpfDoFuncionario);
