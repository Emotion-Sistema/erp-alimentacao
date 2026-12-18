import type { Metadata } from "next";
import { Casca } from "../../casca";
import { Acompanhar } from "./Acompanhar";
import "../../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Seu pedido: E-MOTION",
  description: "Acompanhe o seu pedido online: etapas, cada item e a previsão.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * O link do pedido online (E27, decisão 0057; acompanhamento da E28, decisão 0068): o pagamento e, depois de confirmado,
 * as etapas, cada item, a posição na fila e a previsão. O endereço tem o segredo do pedido (vale como senha: sem ele,
 * nada aparece). Fora da busca e sem mandar o endereço para outros sites (referrer).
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
