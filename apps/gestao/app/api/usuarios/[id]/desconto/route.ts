import { comParametros } from "@/src/servidor/next";
import { descontoDoUsuario } from "@/src/servidor/rotas";

export const POST = comParametros(descontoDoUsuario);
