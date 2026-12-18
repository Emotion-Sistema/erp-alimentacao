import type { Metadata } from "next";
import { Casca } from "../casca";
import { MeusPedidos } from "./MeusPedidos";
import "../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Meu pedido: E-MOTION",
  description: "Acompanhe os seus pedidos online.",
  robots: { index: false, follow: false },
};

/** Os pedidos deste aparelho e da conta (E28 parte 1, decisão 0068). Cada um abre o link de acompanhamento. */
export default function Pagina() {
  return (
    <Casca atual="/meu-pedido">
      <h1>Meu pedido</h1>
      <MeusPedidos />
    </Casca>
  );
}
