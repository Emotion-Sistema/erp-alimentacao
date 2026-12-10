import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { VisitasDoSite } from "./VisitasDoSite";
import "../../cadastros/cadastros-lista.css";
import "../site-painel.css";

export const dynamic = "force-dynamic";

/**
 * Visitas do site (E25.7, decisão 0056): a medição própria do site, sem cookies e sem dado pessoal (só contagens), e os
 * pedidos de orçamento que chegaram pelo site. Quem vê: site.editar. A API confere de novo.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="site.editar">
      {pode(ator.cargoAtivo, "site.editar") && <VisitasDoSite />}
    </Casca>
  );
}
