import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { PrecosNoSite } from "./PrecosNoSite";
import "../../cadastros/horarios/horarios.css";

export const dynamic = "force-dynamic";

/** Preços no site (E25.2, decisão 0040 item 4): em que página do site o preço aparece. */
export default async function PaginaPrecosNoSite() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="site.precos">
      <PrecosNoSite />
    </Casca>
  );
}
