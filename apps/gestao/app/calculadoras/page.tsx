import { calculadorasParaATela, pode, usaMenuAgrupado } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Calculadoras } from "./Calculadoras";
import "./calculadoras.css";

export const dynamic = "force-dynamic";

/**
 * Calculadoras (E32, RC-16, decisão 0083), no modelo Painel (decisão 0042): as 16 do RC-16, por assunto; cada uma mostra a
 * conta feita e de onde vieram os números, e a troca de um número à mão sai marcada "Simulação". A Casca confere
 * cadastros.ver (a ação da tela); a lista vem da regra de quem vê (H1), a mesma que o servidor confere em cada calculadora.
 * Quem usa a gestão inteira chega pelo menu agrupado; a cozinheira, pelo aplicativo Cadastros; o financeiro, pelo Financeiro.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  const app = usaMenuAgrupado(ator.cargoAtivo) ? "gestao" : pode(ator.cargoAtivo, "financeiro.ver") ? "financeiro" : "cadastros";
  return (
    <Casca ator={ator} app={app} exige="cadastros.ver">
      <Calculadoras calculadoras={calculadorasParaATela(ator.cargoAtivo)} />
    </Casca>
  );
}
