import { pode, usaMenuAgrupado } from "@erp/dominio";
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
 * Notas fiscais (E20 parte 1, decisão 0048): a lista padrão com gaveta (decisão 0042). A Casca confere no servidor
 * fiscal.ver ou fiscal.emitir; a API confere de novo (fiscal.emitir para reenviar e emitir de novo, fiscal.cancelar para
 * cancelar e descartar). A gerência e o supervisor veem pela Gestão; o caixa, pelo aplicativo Caixa; o financeiro e o
 * contador, pelo aplicativo Financeiro. Quem tem só fiscal.emitir (supervisor e caixa; H2 respondida em 18/12/2026) vê
 * só as notas de hoje e sem valores (`comValores`; o servidor já manda sem). `usuarioId` só separa as preferências da
 * lista por pessoa.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  const app = usaMenuAgrupado(ator.cargoAtivo) ? "gestao" : pode(ator.cargoAtivo, "caixa.operar") ? "caixa" : "financeiro";
  return (
    <Casca ator={ator} app={app} exige={["fiscal.ver", "fiscal.emitir"]}>
      <NotasFiscais usuarioId={ator.usuarioId} comValores={pode(ator.cargoAtivo, "fiscal.ver")} />
    </Casca>
  );
}
