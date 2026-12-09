import { pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { NotasFiscais } from "./NotasFiscais";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "./notas-fiscais.css";

export const dynamic = "force-dynamic";

/**
 * Notas fiscais (E20 parte 1, decisão 0048): a lista padrão com gaveta (decisão 0042). A Casca confere fiscal.ver no
 * servidor; a API confere de novo (e fiscal.operar para reenviar e cancelar). A gerência vê pela Gestão; o financeiro e
 * o contador, pelo aplicativo Financeiro. `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app={pode(ator.cargoAtivo, "auditoria.ver") ? "gestao" : "financeiro"} exige="fiscal.ver">
      <NotasFiscais usuarioId={ator.usuarioId} />
    </Casca>
  );
}
