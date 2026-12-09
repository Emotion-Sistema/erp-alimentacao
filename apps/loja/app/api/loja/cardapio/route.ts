import { verCardapio } from "../../../../src/servidor/loja-online";

// O cardápio muda com o estoque e o horário: nunca pronto na montagem.
export const dynamic = "force-dynamic";
export const GET = verCardapio;
