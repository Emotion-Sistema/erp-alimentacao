import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { MovimentoDosSocios } from "./MovimentoDosSocios";
// A janela (gaveta) e a base visual das listas (decisão 0042), os blocos da gaveta das contas a pagar e as tabelas do painel.
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../financeiro.css";
import "../../painel/painel.css";
import "../contas-a-pagar/contas-a-pagar.css";
import "./socios.css";

export const dynamic = "force-dynamic";

/**
 * Movimento dos sócios (E30 PR 9b, decisão 0079, H19 com as respostas R6 e R9): aporte, retirada e pró-labore, com os totais
 * por sócio e por tipo (sem os estornados), lançar e estornar, na lista padrão com gaveta (decisão 0042). Só os sócios e o
 * programador (`financeiro.socios`): nem o administrador, nem o financeiro, nem o gerente. A Casca confere no servidor e a API
 * confere de novo.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.socios">
      <MovimentoDosSocios usuarioId={ator.usuarioId} />
    </Casca>
  );
}
