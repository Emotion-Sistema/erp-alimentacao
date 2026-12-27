import { ultimaCobranca } from "../../../../servidor/rotas-ultima-cobranca";

// A última cobrança deste totem, para o aparelho que abriu sem nada guardado (começa por exigirTotem; só lê; H275).
export const dynamic = "force-dynamic";
export const GET = ultimaCobranca;
