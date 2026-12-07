import { AREAS_ESTOQUE, NOME_DA_AREA, pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Ingredientes } from "./Ingredientes";

export const dynamic = "force-dynamic";

/**
 * Ingredientes, unidades de compra e conversões (E07), na lista padrão (decisão 0042, parte 11a). Quem pode gerenciar vê
 * os botões; o servidor confere de novo. `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function PaginaIngredientes() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="cadastros" exige="cadastros.ver">
      <Ingredientes
        areas={AREAS_ESTOQUE.map((a) => ({ valor: a, texto: NOME_DA_AREA[a] }))}
        podeGerenciar={pode(ator.cargoAtivo, "cadastros.gerenciar")}
        usuarioId={ator.usuarioId}
      />
    </Casca>
  );
}
