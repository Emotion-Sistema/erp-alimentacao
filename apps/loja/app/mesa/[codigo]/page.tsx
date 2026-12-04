import type { Metadata } from "next";
import { Mesa } from "./Mesa";
import "./mesa.css";

export const metadata: Metadata = {
  title: "Sua mesa na E-MOTION",
  description: "Peça pelo celular na sua mesa.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Página da mesa (QR Code impresso). O código vai no endereço; quem confere é a API. */
export default async function Pagina({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  return <Mesa codigo={codigo} />;
}
