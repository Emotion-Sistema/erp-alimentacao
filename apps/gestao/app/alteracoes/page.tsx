import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Alteracoes } from "./Alteracoes";

export const dynamic = "force-dynamic";

/**
 * Alterações de pedidos (gestão): os itens tirados depois de enviados. A Casca confere auditoria.ver
 * no servidor (dono, administrador, gerente geral) e a API confere de novo.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="auditoria.ver">
      <div className="hor-tela">
        <h1>Alterações de pedidos</h1>
        <p className="hor-tela__intro">Cada item tirado depois de ir para a cozinha: quem tirou, por quê e se voltou ao estoque ou virou perda.</p>
        <Alteracoes />
      </div>
    </Casca>
  );
}
