import { pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { ConsumoDosFuncionarios } from "./ConsumoDosFuncionarios";

export const dynamic = "force-dynamic";

/** Consumo dos funcionários (E17, decisão 0038): gestor e financeiro. */
export default async function PaginaConsumoDosFuncionarios() {
  const ator = await carregarAtor();
  return (
    // O financeiro não abre a Gestão: acha a tela no aplicativo Financeiro.
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="funcionarios.consumo">
      <ConsumoDosFuncionarios />
    </Casca>
  );
}
