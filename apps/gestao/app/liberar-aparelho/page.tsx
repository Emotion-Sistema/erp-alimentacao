import Link from "next/link";
import { Cartao } from "@erp/interface";
import { CodigoDeLiberacao } from "./CodigoDeLiberacao";

/**
 * O endereço que o QR de liberação abre no aparelho novo (decisão 0075, seção 4, item 2): sem casca e sem sessão, como a
 * entrada. O código vem depois do # (o navegador não o manda ao servidor nem a outros sites) e é enviado sozinho; sem ele,
 * a pessoa digita. Depois, o caminho é a tela de entrada.
 */
export default function PaginaLiberarAparelho() {
  return (
    <main className="pagina-centro sem-casca">
      <div className="entrada">
        <Cartao>
          <div className="entrada__cab">
            <h1>Liberar este aparelho</h1>
            <p>Para entrar na gestão, este aparelho precisa ser liberado uma vez, com o QR que aparece na conta de um sócio.</p>
          </div>
          <CodigoDeLiberacao lerDoEndereco />
          <p className="entrada__rodape">
            <Link href="/entrar" data-testid="ir-para-entrar">
              Ir para a entrada
            </Link>
          </p>
        </Cartao>
      </div>
    </main>
  );
}
