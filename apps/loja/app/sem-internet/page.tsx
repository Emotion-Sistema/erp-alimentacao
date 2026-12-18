import type { Metadata } from "next";
import { Casca } from "../casca";
import "../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Sem internet: E-MOTION",
  description: "Sem internet: o cardápio guardado abre, mas para pedir é preciso estar conectado.",
  robots: { index: false, follow: false },
};

/**
 * Aplicativo instalável (E28 parte 2, decisão 0070): a página que o service worker mostra no lugar das outras ("Meu
 * pedido", "Sua conta", o link do pedido) quando o aparelho está sem internet. Igual para todos, sem nenhum dado pessoal:
 * fica guardada no aparelho junto com o cardápio.
 */
export default function Pagina() {
  return (
    <Casca>
      <h1>Sem internet</h1>
      <section className="lo lo-conta" data-testid="pagina-sem-internet">
        <div className="lo-cartao">
          <p>Esta página precisa de internet. Confira o Wi-Fi ou os dados móveis e tente de novo.</p>
          <p className="lo-suave">O cardápio guardado neste aparelho abre sem internet, mas pode estar desatualizado. Para pedir, conecte-se.</p>
          <div className="lo-acoes lo-acoes--inicio">
            <a className="lo-botao" href="/cardapio">
              Ver o cardápio guardado
            </a>
          </div>
        </div>
      </section>
    </Casca>
  );
}
