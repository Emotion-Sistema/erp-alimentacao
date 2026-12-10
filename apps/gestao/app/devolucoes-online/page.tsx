import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { DevolucoesOnline } from "./DevolucoesOnline";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012); a lista de passos usa o histórico das notas.
import "../cadastros/ingredientes.css";
import "../cadastros/horarios/horarios.css";
import "../cadastros/cadastros-lista.css";
import "../notas-fiscais/notas-fiscais.css";

export const dynamic = "force-dynamic";

/**
 * Devoluções online (E27 parte 2, decisão 0058), na lista padrão + gaveta (decisão 0042). A Casca confere
 * pagamento_online.ver_devolucoes no servidor (sócios, administrador, gerente e financeiro) e cada rota confere de novo;
 * "Tentar de novo" e "Cancelar pedido online" pedem pagamento_online.devolver (a tela só mostra para quem tem).
 * `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="pagamento_online.ver_devolucoes">
      <DevolucoesOnline usuarioId={ator.usuarioId} />
    </Casca>
  );
}
