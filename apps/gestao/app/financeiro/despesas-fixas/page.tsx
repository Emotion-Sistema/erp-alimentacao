import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { DespesasFixas } from "./DespesasFixas";
// A janela (gaveta) e a base visual das listas (decisão 0042), e os blocos da gaveta das contas a pagar.
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../financeiro.css";
// O bloco do detalhe da gaveta (pn-detalhe).
import "../../painel/painel.css";
import "../contas-a-pagar/contas-a-pagar.css";
import "./despesas-fixas.css";

export const dynamic = "force-dynamic";

/**
 * Despesas fixas (E30 PR 7b, decisão 0079, H13 com a resposta R5): o modelo de cada despesa de todo mês, com o rateio entre
 * cozinha, cafeteria e delivery e o "repetir todo mês", na lista padrão com gaveta (decisão 0042). Vê com financeiro.ver
 * (sócios, administrador, financeiro e programador); lançar, mudar e lançar a conta de um mês com financeiro.despesas_fixas
 * (sócios, administrador e programador); aprovar só os sócios e o programador. A Casca confere no servidor e a API confere de
 * novo. O gerente (não sócio), o caixa e o supervisor são recusados (decisão 0041).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.ver">
      <DespesasFixas usuarioId={ator.usuarioId} />
    </Casca>
  );
}
