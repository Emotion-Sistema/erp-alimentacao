import type { Metadata } from "next";
import { Casca } from "../../casca";
import { Acompanhar } from "./Acompanhar";
import "../../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Seu pedido: E-MOTION",
  description: "Acompanhe o pagamento do seu pedido online.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Acompanhamento mínimo do pedido online (E27, decisão 0057): "recebemos e pagamos". O endereço tem o segredo do pedido
 * (vale como senha: sem ele, nada aparece). O acompanhamento completo, etapa por etapa, é da E28.
 */
export default async function Pagina({ params }: { params: Promise<{ segredo: string }> }) {
  const { segredo } = await params;
  return (
    <Casca atual="/meu-pedido">
      <h1>Seu pedido</h1>
      <Acompanhar segredo={segredo} />
    </Casca>
  );
}
