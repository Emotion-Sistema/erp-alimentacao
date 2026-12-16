import { comParametros } from "@/src/servidor/next";
import { definirCpfDoFuncionario } from "@/src/servidor/rotas";

// Informar ou corrigir o CPF. "Mostrar CPF" é POST em ./ver (grava auditoria; decisão 0063, revisão do PR 320).
export const POST = comParametros(definirCpfDoFuncionario);
