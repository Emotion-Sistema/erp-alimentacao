import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { Faturas } from "./Faturas";
// A janela (gaveta) e a base visual das listas (decisão 0042).
import "../../cadastros/ingredientes.css";
import "../../cadastros/horarios/horarios.css";
import "../../cadastros/cadastros-lista.css";
import "../financeiro.css";
import "../../convenios/convenios.css";

export const dynamic = "force-dynamic";

/**
 * Faturas das empresas (E21 parte 4, S9, decisão 0047): a conta a receber de cada empresa conveniada, mês a mês, na lista
 * padrão com gaveta (extrato por pessoa e por pedido, fechar o mês, registrar o pagamento da empresa). Sócios,
 * administrador e financeiro (financeiro.ver; fechar e quitar com financeiro.gerenciar): a Casca confere no servidor e a
 * API confere de novo. O gerente (não sócio), o caixa e o supervisor são recusados (decisão 0041).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.ver">
      <Faturas usuarioId={ator.usuarioId} />
    </Casca>
  );
}
