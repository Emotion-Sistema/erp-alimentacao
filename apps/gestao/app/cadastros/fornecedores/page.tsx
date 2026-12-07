import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { Fornecedores } from "./Fornecedores";

export const dynamic = "force-dynamic";

/**
 * Fornecedores (E07), na lista padrão (decisão 0042, parte 11a). Quem só vê não recebe os botões nem os dados de
 * contato (o servidor manda nulos); `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function PaginaFornecedores() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="cadastros" exige="cadastros.ver">
      <Fornecedores podeGerenciar={pode(ator.cargoAtivo, "cadastros.gerenciar")} usuarioId={ator.usuarioId} />
    </Casca>
  );
}
