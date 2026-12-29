import { gravarContaFinanceira, verContasFinanceiras } from "@/src/servidor/rotas";

export const GET = verContasFinanceiras;
export const POST = gravarContaFinanceira;
