import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ListaDeProdutos } from "./ListaDeProdutos";

export const dynamic = "force-dynamic";

/**
 * Produtos do cardápio (E07 parte 2, decisão 0018), na lista padrão (decisão 0042, parte 4). Quem só vê não
 * recebe os botões; o servidor confere de novo. `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function PaginaProdutos() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="cadastros" exige="cadastros.ver">
      <ListaDeProdutos podeGerenciar={pode(ator.cargoAtivo, "cadastros.gerenciar")} podeFiscal={pode(ator.cargoAtivo, "fiscal.configurar")} usuarioId={ator.usuarioId} />
    </Casca>
  );
}
