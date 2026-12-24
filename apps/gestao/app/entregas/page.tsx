import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { MinhasEntregas } from "./MinhasEntregas";
import "../caixa/caixa.css";

export const dynamic = "force-dynamic";

/**
 * Minhas entregas, o aplicativo do motoboy (E29 parte 1, decisão 0073; RC-14). A Casca confere a ação no servidor
 * (`entregas.proprias`: motoboy e programador); cada rota confere de novo e só mostra as saídas da própria pessoa.
 */
export default async function PaginaMinhasEntregas() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="entregas" exige="entregas.proprias">
      <MinhasEntregas />
    </Casca>
  );
}
