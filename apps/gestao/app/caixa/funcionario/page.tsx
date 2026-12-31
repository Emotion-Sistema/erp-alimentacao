import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ContaDoFuncionario } from "./ContaDoFuncionario";
import { TurnoDaTelaProvedor } from "../turno-da-tela";
import "../caixa.css";

export const dynamic = "force-dynamic";

/** Conta do funcionário no caixa (E17, decisão 0038): extrato e quitação. Só o caixa recebe. */
export default async function PaginaContaDoFuncionario() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="caixa" exige="pagamento.marcar_pago">
      {/* O turno desta aba vai na quitação (revisão do PR 784, L-a). */}
      <TurnoDaTelaProvedor operaCaixa={pode(ator.cargoAtivo, "caixa.operar")}>
        <ContaDoFuncionario />
      </TurnoDaTelaProvedor>
    </Casca>
  );
}
