import { Aviso, Cartao } from "@erp/interface";
import { FormularioEntrada } from "./FormularioEntrada";

/**
 * Entrada (decisão 0042, parte 12b): sem casca, só a identidade nova (`sem-casca.css`): a marca em cima e um cartão
 * com o formulário. A segurança é a do servidor (limite de tentativas, a mesma mensagem para usuário ou senha errados).
 * `?sem-js=1`: o navegador mandou o formulário antes de o JavaScript carregar (POST, a senha no corpo e nunca no endereço);
 * nada é conferido aqui, a página só pede para tentar de novo.
 */
export default async function PaginaEntrar({ searchParams }: { searchParams: Promise<{ "sem-js"?: string | string[] }> }) {
  const semJs = (await searchParams)["sem-js"] !== undefined;
  return (
    <main className="pagina-centro sem-casca">
      <div className="entrada">
        <img src="/marca/logo-completa.webp" alt="E-MOTION: Coffee, Grill, Express" width={640} height={556} className="entrada__logo entrada__logo--claro" />
        {/* No escuro, a logo de fundo escuro (o nome em letra clara). */}
        <img src="/marca/logo-completa-fundo-escuro.webp" alt="E-MOTION: Coffee, Grill, Express" width={640} height={556} className="entrada__logo entrada__logo--escuro" />
        <Cartao>
          <div className="entrada__cab">
            <h1>Entrar</h1>
            <p>Use a sua matrícula (ou o usuário) e a senha que o gestor criou para você.</p>
          </div>
          {semJs && (
            <Aviso tipo="atencao" data-testid="entrar-sem-js">
              A página ainda não tinha terminado de carregar e nada foi enviado. Espere um instante e entre de novo.
            </Aviso>
          )}
          <FormularioEntrada />
        </Cartao>
        <p className="entrada__rodape">Esqueceu a senha? Peça ao gerente para criar outra.</p>
      </div>
    </main>
  );
}
