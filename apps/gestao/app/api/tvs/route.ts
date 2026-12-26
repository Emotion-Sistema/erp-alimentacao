import { novaTv, verTvs } from "@/src/servidor/rotas";

// As TVs de retirada (decisão 0076): ver e cadastrar (ação tvs.gerenciar).
export const GET = verTvs;
export const POST = novaTv;
