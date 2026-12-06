import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Empresas } from "./Empresas";
import "../cadastros/horarios/horarios.css";
import "./empresas.css";

export const dynamic = "force-dynamic";

/**
 * Empresas (E25.3, RC-07 §3.3): os pedidos de orçamento que chegam pelo site, com a situação de cada um.
 * A Casca confere empresas.ver no servidor; a API confere de novo (e empresas.gerenciar para trocar).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="empresas.ver">
      <div className="hor-tela" data-testid="empresas">
        <h1>Empresas</h1>
        <p className="hor-tela__intro">Pedidos de orçamento que chegam pelo site. Abra um pedido para ver os contatos, responder e mudar a situação.</p>
        <Empresas />
      </div>
    </Casca>
  );
}
