import { CARGOS, NOME_DO_CARGO } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Comunicados } from "./Comunicados";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "./comunicados.css";

export const dynamic = "force-dynamic";

/**
 * Comunicados (lista padrão com gaveta, decisão 0042, parte 11b). A Casca confere comunicados.enviar no servidor; a rota
 * confere de novo ao ler e ao enviar. `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function PaginaComunicados() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="comunicados.enviar">
      <Comunicados cargos={CARGOS.map((c) => ({ valor: c, texto: NOME_DO_CARGO[c] }))} usuarioId={ator.usuarioId} />
    </Casca>
  );
}
