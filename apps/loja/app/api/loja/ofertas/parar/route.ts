import { pararOfertasPeloAviso } from "../../../../../src/servidor/loja-online";

// "Não quero mais ofertas" na notificação do Clube (decisão 0072, parte 6b): sem login, pelo código do aviso.
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  return pararOfertasPeloAviso(req);
}
