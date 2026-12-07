import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Alteracoes } from "./Alteracoes";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";

export const dynamic = "force-dynamic";

/**
 * Alterações de pedidos (gestão): os itens tirados depois de enviados, na lista padrão (decisão 0042, parte 11b). A Casca
 * confere auditoria.ver no servidor (sócios, administrador e gerente) e a API confere de novo. `usuarioId` só separa as
 * preferências da lista por pessoa.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="auditoria.ver">
      <Alteracoes usuarioId={ator.usuarioId} />
    </Casca>
  );
}
