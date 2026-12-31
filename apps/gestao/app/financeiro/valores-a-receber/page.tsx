import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ValoresAReceber } from "./ValoresAReceber";
// A janela (gaveta) e a base visual das listas (decisão 0042), os blocos da gaveta das contas a pagar e as peças do painel.
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../financeiro.css";
import "../../painel/painel.css";
import "../contas-a-pagar/contas-a-pagar.css";
import "./valores-a-receber.css";

export const dynamic = "force-dynamic";

/**
 * Valores a receber (E30 PR 12, decisão 0079, adendo do PR 11; H16 com a resposta R4; H25): a agenda do que cai de cada venda
 * no cartão (bruto, taxa e líquido), o que está sem taxa cadastrada (à parte, nunca como zero), o que o sistema ainda está
 * calculando, as faturas das empresas e a conta dos funcionários; e o cadastro manual das taxas, em versões. Vê com
 * financeiro.ver (sócios, administrador, financeiro e programador); cadastra e muda a taxa com financeiro.gerenciar. O gerente
 * (não sócio), o caixa e o supervisor são recusados (decisão 0041). A Casca confere no servidor e a API confere de novo.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.ver">
      <ValoresAReceber usuarioId={ator.usuarioId} />
    </Casca>
  );
}
