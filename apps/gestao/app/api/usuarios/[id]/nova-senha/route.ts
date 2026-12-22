import { comParametros } from "@/src/servidor/next";
import { definirNovaSenhaDoUsuario } from "@/src/servidor/rotas";

export const POST = comParametros(definirNovaSenhaDoUsuario);
