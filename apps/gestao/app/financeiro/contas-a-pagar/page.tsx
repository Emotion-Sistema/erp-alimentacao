import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ContasAPagar } from "./ContasAPagar";
// A janela (gaveta) e a base visual das listas (decisão 0042).
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../financeiro.css";
import "./contas-a-pagar.css";

export const dynamic = "force-dynamic";

/**
 * Contas a pagar (E30 PR 5, decisão 0079): a agenda (a pagar, atrasadas, vence hoje, próximos 7 dias, a aprovar, pagas e
 * canceladas), lançar e mudar a conta, aprovar, pagar e estornar o pagamento, os anexos e o histórico, na lista padrão com
 * gaveta (decisão 0042). Vê com financeiro.ver (sócios, administrador, financeiro e programador); lançar, mudar, pagar e
 * anexar com financeiro.gerenciar; aprovar só os sócios e o programador. A Casca confere no servidor e a API confere de novo.
 * O gerente (não sócio), o caixa e o supervisor são recusados (decisão 0041).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca
      ator={ator}
      app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"}
      exige="financeiro.ver"
    >
      {/* O link para o movimento do sócio (E30 PR 9b) só para quem vê o movimento dos sócios (os sócios e o programador). */}
      <ContasAPagar usuarioId={ator.usuarioId} podeVerSocios={pode(ator.cargoAtivo, "financeiro.socios")} />
    </Casca>
  );
}
