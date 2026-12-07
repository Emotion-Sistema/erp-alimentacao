import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { banco } from "@erp/banco";
import { atorDaSessao } from "@erp/dominio";
import { Cartao } from "@erp/interface";
import { COOKIE_SESSAO } from "@/src/servidor/http";
import { ConfigurarSegundoFator } from "./ConfigurarSegundoFator";

export const dynamic = "force-dynamic";

/** Segundo fator (decisão 0042, parte 12b): sem casca, a mesma identidade da Entrada. A conferência é a do servidor. */
export default async function PaginaSegundoFator() {
  const token = (await cookies()).get(COOKIE_SESSAO)?.value;
  const ator = await atorDaSessao(banco(), token);
  if (!ator) redirect("/entrar");
  if (ator.segundoFator !== "pendente") redirect("/");
  return (
    <main className="pagina-centro sem-casca">
      <div className="entrada segundo-fator">
        <img src="/marca/logo-completa.webp" alt="E-MOTION: Coffee, Grill, Express" width={640} height={556} className="entrada__logo entrada__logo--claro" />
        {/* No escuro, a logo de fundo escuro (o nome em letra clara). */}
        <img src="/marca/logo-completa-fundo-escuro.webp" alt="E-MOTION: Coffee, Grill, Express" width={640} height={556} className="entrada__logo entrada__logo--escuro" />
        <Cartao>
          <div className="entrada__cab">
            <h1>Confirmar que é você</h1>
          </div>
          <ConfigurarSegundoFator jaConfigurado={ator.segundoFatorConfigurado} />
        </Cartao>
      </div>
    </main>
  );
}
