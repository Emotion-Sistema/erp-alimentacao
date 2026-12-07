import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Auditoria } from "./Auditoria";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012).
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "./auditoria.css";

export const dynamic = "force-dynamic";

/**
 * Auditoria (lista padrão com gaveta, decisão 0042, parte 11b): só leitura. A Casca confere auditoria.ver no servidor e a
 * rota confere de novo. `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function PaginaAuditoria() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="auditoria.ver">
      <Auditoria usuarioId={ator.usuarioId} />
    </Casca>
  );
}
