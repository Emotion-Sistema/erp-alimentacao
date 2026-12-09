import { pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { ContasAReceber } from "./ContasAReceber";
// A janela (gaveta) e a base visual das listas (decisão 0042).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "./financeiro.css";

export const dynamic = "force-dynamic";

/**
 * Contas (E21 parte 1, decisão 0044): as contas a receber dos funcionários, na lista padrão com gaveta (decisão 0042).
 * Sócios, administrador e financeiro (financeiro.ver); a Casca confere no servidor e a API confere de novo. O gerente
 * (não sócio), o caixa e o supervisor são recusados (decisão 0041). `usuarioId` só separa as preferências da lista.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.ver">
      <ContasAReceber usuarioId={ator.usuarioId} />
    </Casca>
  );
}
