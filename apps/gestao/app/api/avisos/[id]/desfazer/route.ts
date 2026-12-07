import { comParametros } from "@/src/servidor/next";
import { desfazerUmAviso } from "@/src/servidor/rotas";

export const POST = comParametros(desfazerUmAviso);
