import { batimento } from "../../../../servidor/rotas-batimento";

// O "estou vivo" do totem a cada 30 s (começa por exigirTotem; limites por IP e por totem em rotas-batimento.ts).
export const dynamic = "force-dynamic";
export const POST = batimento;
