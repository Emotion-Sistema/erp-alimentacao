import { comParametros } from "@/src/servidor/next";
import { verOQrDeAparelho } from "@/src/servidor/rotas";

export const GET = comParametros(verOQrDeAparelho);
