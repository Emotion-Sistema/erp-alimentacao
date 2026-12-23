import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { EntradasDoClube } from "./EntradasDoClube";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012); o resto vem do layout do Clube.
import "../../cadastros/cadastros-lista.css";

export const dynamic = "force-dynamic";

/**
 * Entradas no Clube para conferir (decisão 0072, H44), na lista padrão + gaveta (decisão 0042). A Casca confere
 * clube.conferir_entradas no servidor (sócios, gerente e programador) e cada rota confere de novo. `usuarioId` só separa
 * as preferências da lista por pessoa.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="clube.conferir_entradas">
      <EntradasDoClube usuarioId={ator.usuarioId} />
    </Casca>
  );
}
