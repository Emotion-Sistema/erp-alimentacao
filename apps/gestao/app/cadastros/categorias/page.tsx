import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ListaDeCategorias } from "./ListaDeCategorias";

export const dynamic = "force-dynamic";

/**
 * Categorias do cardápio (E07 parte 2), na lista padrão (decisão 0042, parte 11a). Quem só vê não recebe os botões; o
 * servidor confere de novo. `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function PaginaCategorias() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="cadastros" exige="cadastros.ver">
      <ListaDeCategorias podeGerenciar={pode(ator.cargoAtivo, "cadastros.gerenciar")} usuarioId={ator.usuarioId} />
    </Casca>
  );
}
