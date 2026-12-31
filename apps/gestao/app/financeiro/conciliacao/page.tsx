import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { Conciliacao } from "./Conciliacao";
// A janela (gaveta) e a base visual das listas (decisão 0042), os blocos da gaveta das contas a pagar e as peças do painel.
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../financeiro.css";
import "../../painel/painel.css";
import "../contas-a-pagar/contas-a-pagar.css";
import "./conciliacao.css";

export const dynamic = "force-dynamic";

/**
 * Conciliação do extrato (E30 PR 15, decisão 0079, adendos dos PRs 13 e 14): o extrato do banco e o sistema lado a lado, as
 * sugestões, conciliar e desfazer, as divergências, os depósitos do cofre, o saldo que o banco informou e, na mesma tela (D99),
 * importar o extrato (OFX ou CSV), o modelo de colunas do CSV e o estorno de uma importação. Vê com financeiro.ver (sócios,
 * administrador, financeiro e programador); concilia, importa e estorna com financeiro.gerenciar. O gerente (não sócio), o caixa e
 * o supervisor são recusados (decisão 0041). A Casca confere no servidor e a API confere de novo.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.ver">
      <Conciliacao usuarioId={ator.usuarioId} />
    </Casca>
  );
}
