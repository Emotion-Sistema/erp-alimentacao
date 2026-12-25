import type { Metadata } from "next";
import { Casca } from "../casca";
import { ConectarTotem } from "./ConectarTotem";
import "../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Conectar ao totem: E-MOTION",
  description: "Use sua conta do app no totem da loja: o totem mostra só seu primeiro nome e seus pontos.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * A página do QR do totem (PR T3b, decisão 0066, H11 a H16). O código vem depois do "#" (o navegador não o manda ao
 * servidor); quem confere tudo é a API da conta.
 */
export default function Pagina() {
  return (
    <Casca>
      <h1>Conectar ao totem</h1>
      <ConectarTotem />
    </Casca>
  );
}
