import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Convenios } from "./Convenios";
// A janela (gaveta) e a base visual das listas (decisão 0042).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "./convenios.css";

export const dynamic = "force-dynamic";

/**
 * Convênios de empresas (E21 parte 4, S9, decisão 0047): o cadastro de cada acordo (as 6 escolhas, com histórico) e a
 * lista de pessoas da empresa, na lista padrão com gaveta (decisão 0042). Sócios e administrador (convenios.gerenciar;
 * hipótese da 0047): a Casca confere no servidor e a API confere de novo. `usuarioId` só separa as preferências da lista.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="convenios.gerenciar">
      <Convenios usuarioId={ator.usuarioId} />
    </Casca>
  );
}
