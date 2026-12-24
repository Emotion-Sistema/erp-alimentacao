import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { APagarAosMotoboys } from "./APagarAosMotoboys";
import "../financeiro.css";

export const dynamic = "force-dynamic";

/**
 * A pagar aos motoboys (E29 parte 3, decisão 0073; modelo Painel da decisão 0042): o que a casa deve aos motoboys pelas
 * prestações de contas fechadas no caixa. Só leitura. Sócios, administrador e financeiro (financeiro.ver); a Casca confere
 * no servidor e a API confere de novo. O gerente (não sócio) e o caixa são recusados (RC-12, decisão 0041).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="financeiro.ver">
      <APagarAosMotoboys />
    </Casca>
  );
}
