import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { AjustesDoCaixa } from "./AjustesDoCaixa";
import "../caixa/caixa.css";
import "../cadastros/ingredientes.css";

export const dynamic = "force-dynamic";

/** Ajustes do caixa (E17, decisão 0038): limite da gaveta, lista do início do turno e terminais. */
export default async function PaginaAjustesDoCaixa() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="caixa.configurar">
      <AjustesDoCaixa />
    </Casca>
  );
}
