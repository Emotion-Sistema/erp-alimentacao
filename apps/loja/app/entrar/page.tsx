import type { Metadata } from "next";
import { Casca } from "../casca";
import { Conta } from "./Conta";
import "../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Sua conta: E-MOTION",
  description: "Entre sem senha (o código chega no e-mail) para guardar seu endereço e pedir de novo. A conta é opcional.",
  robots: { index: false, follow: false },
};

/** Sua conta na loja online (E26 parte 2, decisão 0053). Os dados vêm do servidor pelo navegador. */
export default function Pagina() {
  return (
    <Casca atual="/entrar">
      <h1>Sua conta</h1>
      <Conta />
    </Casca>
  );
}
