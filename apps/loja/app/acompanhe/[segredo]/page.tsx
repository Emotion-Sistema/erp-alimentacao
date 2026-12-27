import type { Metadata } from "next";
import { Casca } from "../../casca";
import { Acompanhe } from "./Acompanhe";
import "../../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Acompanhe seu pedido: E-MOTION",
  description: "A sua senha, a situação do pedido e quantos estão na sua frente.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * O "Acompanhe" público sem conta (ideia 28, S4; decisão 0076): quem pediu no balcão, no totem ou no app abre o link (depois,
 * pelo QR do comprovante e do totem) e vê só a senha, a situação e quantos estão na frente. O endereço tem o segredo do
 * pedido (sem ele, nada aparece). Fora da busca e sem mandar o endereço para outros sites (referrer).
 */
export default async function Pagina({ params }: { params: Promise<{ segredo: string }> }) {
  const { segredo } = await params;
  return (
    <Casca>
      <h1>Acompanhe seu pedido</h1>
      <Acompanhe segredo={segredo} />
    </Casca>
  );
}
