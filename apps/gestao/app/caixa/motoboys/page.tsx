import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { Expedicao } from "./Expedicao";
import { RetiradasDoIfood } from "./RetiradasDoIfood";
import { TurnoDaTelaProvedor } from "../turno-da-tela";
import "../caixa.css";

export const dynamic = "force-dynamic";

/**
 * Motoboys (E29 parte 1, decisão 0073; RC-14): a fila de expedição do caixa e os motoboys no turno. A Casca confere a ação no
 * servidor (`motoboys.organizar`); cada rota confere de novo. Parte 4: o registro da retirada pelos motoboys do iFood.
 */
export default async function PaginaMotoboys() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="caixa" exige="motoboys.organizar">
      {/* O turno desta aba vai no Pago do dinheiro do motoboy (revisão do PR 784, L-a). */}
      <TurnoDaTelaProvedor operaCaixa={pode(ator.cargoAtivo, "caixa.operar")}>
        <Expedicao />
        <RetiradasDoIfood />
      </TurnoDaTelaProvedor>
    </Casca>
  );
}
