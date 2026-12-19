import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { Receber } from "./Receber";
import "../caixa.css";

export const dynamic = "force-dynamic";

/** Receber (E17, decisão 0038): painel de contas e a conta de cada pedido. Só o caixa (ou o programador, 19/12/2026) marca Pago. */
export default async function PaginaReceber({ searchParams }: { searchParams: Promise<{ pedido?: string }> }) {
  const ator = await carregarAtor();
  const { pedido } = await searchParams;
  return (
    <Casca ator={ator} app="caixa" exige="pagamento.marcar_pago">
      <Receber pedidoInicial={pedido && /^[0-9]{1,9}$/.test(pedido) ? Number(pedido) : null} />
    </Casca>
  );
}
