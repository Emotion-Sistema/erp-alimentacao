import { comParametros } from "@/src/servidor/next";
import { cancelarOQrDeAparelho } from "@/src/servidor/rotas";

export const POST = comParametros(cancelarOQrDeAparelho);
