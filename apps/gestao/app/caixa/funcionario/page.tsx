import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { ContaDoFuncionario } from "./ContaDoFuncionario";
import "../caixa.css";

export const dynamic = "force-dynamic";

/** Conta do funcionário no caixa (E17, decisão 0038): extrato e quitação. Só o caixa recebe. */
export default async function PaginaContaDoFuncionario() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="caixa" exige="pagamento.marcar_pago">
      <ContaDoFuncionario />
    </Casca>
  );
}
