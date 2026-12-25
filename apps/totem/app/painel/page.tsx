import type { Metadata } from "next";
import { PainelDeRetirada } from "./Painel";
import "./painel.css";

export const metadata: Metadata = {
  title: "E-MOTION: senhas",
  description: "Painel de retirada da E-MOTION: senhas em preparo e prontas.",
};

/** Painel de retirada (T4): a TV da loja, deitada. Fora da busca (herda do app do totem). */
export default function PaginaDoPainel() {
  return <PainelDeRetirada />;
}
