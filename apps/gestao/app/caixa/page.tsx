import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { InicioDoTurno } from "./InicioDoTurno";
import "./caixa.css";

export const dynamic = "force-dynamic";

/** Início do turno do caixa (E17, decisão 0038): abrir, sangria, suprimento e fechar. Só o caixa. */
export default async function PaginaDoCaixa() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="caixa" exige="caixa.operar">
      <InicioDoTurno usuarioId={ator?.usuarioId ?? null} />
    </Casca>
  );
}
