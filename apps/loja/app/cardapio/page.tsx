import type { Metadata } from "next";
import { Casca } from "../casca";
import { Loja } from "./Loja";
import "./loja.css";

export const metadata: Metadata = {
  title: "Cardápio e pedido: E-MOTION",
  description: "Monte seu pedido na E-MOTION: entrega ou retirada, com o preço e a taxa calculados na hora.",
};

/**
 * Loja online (E26 parte 1, decisão 0051). A página fica pronta desde a montagem (igual para todos); o cardápio, a
 * situação da loja e as contas vêm do servidor pelo navegador, sempre atualizados.
 */
export default function Pagina() {
  return (
    <Casca atual="/cardapio">
      <h1>Cardápio</h1>
      <Loja />
    </Casca>
  );
}
