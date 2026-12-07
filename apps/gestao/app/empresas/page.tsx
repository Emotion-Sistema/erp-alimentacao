import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Empresas } from "./Empresas";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "./empresas.css";

export const dynamic = "force-dynamic";

/**
 * Empresas (E25.3, RC-07 §3.3): os pedidos de orçamento que chegam pelo site, na lista padrão com gaveta (decisão 0042,
 * parte 11b). A Casca confere empresas.ver no servidor; a API confere de novo (e empresas.gerenciar para trocar a situação).
 * `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="empresas.ver">
      <Empresas usuarioId={ator.usuarioId} />
    </Casca>
  );
}
