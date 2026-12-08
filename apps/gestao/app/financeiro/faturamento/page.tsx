import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { Faturamento } from "./Faturamento";
import "../../cadastros/ingredientes.css";
import "../financeiro.css";

export const dynamic = "force-dynamic";

/**
 * Faturamento (E21 parte 1, decisão 0044; modelo Painel da decisão 0042): vem sozinho dos fechamentos de caixa conferidos.
 * Sócios, administrador e financeiro (faturamento.ver); a Casca confere no servidor e a API confere de novo. O gerente
 * (não sócio), o caixa e o supervisor são recusados (decisão 0041).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    // Quem usa a gestão inteira (sócios, administrador) vê pelo menu agrupado; o financeiro, pelo aplicativo dele.
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="faturamento.ver">
      <Faturamento podeVerPedidos={pode(ator.cargoAtivo, "pedidos.ver_todos")} />
    </Casca>
  );
}
