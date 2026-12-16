import { comParametros } from "@/src/servidor/next";
import { definirCpfDoFuncionario, verCpfDoFuncionario } from "@/src/servidor/rotas";

export const GET = comParametros(verCpfDoFuncionario);
export const POST = comParametros(definirCpfDoFuncionario);
