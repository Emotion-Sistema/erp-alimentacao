import { comParametros } from "@/src/servidor/next";
import { revogarOAparelho } from "@/src/servidor/rotas";

export const POST = comParametros(revogarOAparelho);
