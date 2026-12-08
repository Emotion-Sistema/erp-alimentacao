import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ImportarPlanilha } from "./ImportarPlanilha";

export const dynamic = "force-dynamic";

/**
 * Importar planilha (E07 parte 3, decisão 0020). Só quem tem `cadastros.gerenciar` entra; o
 * servidor confere de novo em cada chamada (conferir, gravar e baixar o modelo).
 */
export default async function PaginaImportar({ searchParams }: { searchParams: Promise<{ tipo?: string | string[] }> }) {
  const ator = await carregarAtor();
  const { tipo } = await searchParams;
  const deIngredientes = tipo === "ingredientes";
  // Fora do menu: o topo diz "Importar planilha" e o item de onde a pessoa veio (Produtos ou Ingredientes) fica aceso.
  return (
    <Casca ator={ator} app="cadastros" exige="cadastros.gerenciar" titulo="Importar planilha" pai={deIngredientes ? "/cadastros" : "/cadastros/produtos"}>
      <ImportarPlanilha tipoInicial={deIngredientes ? "ingredientes" : "produtos"} />
    </Casca>
  );
}
