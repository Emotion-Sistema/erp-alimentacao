import { Parear } from "./Parear";

/**
 * Pareamento do aparelho (PR T1a; rota POST /api/totem/parear): alguém da casa digita o código de uso único que o gerente
 * gerou em Configurações, Totens. O token fica só no cookie `__Host-erp_totem` (a página não o lê).
 */
export default function PaginaDoPareamento() {
  return <Parear />;
}
