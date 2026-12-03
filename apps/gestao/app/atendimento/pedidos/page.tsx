import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { MeusPedidos, TaxaDeServico } from "./MeusPedidos";

export const dynamic = "force-dynamic";

/**
 * Meus pedidos (atendimento): os pedidos abertos da pessoa (todos, para quem vê todos). A Casca confere
 * pedidos.lancar no servidor (o supervisor vê todos e não tem ver_proprios) e a API confere de novo. A
 * taxa de serviço aparece só para quem cuida da configuração (dono e administrador; a API confere).
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="atendimento" exige="pedidos.lancar">
      <div className="hor-tela">
        <h1>Meus pedidos</h1>
        <p className="hor-tela__intro">Os pedidos abertos. Toque em Abrir para ver a comanda, lançar mais ou enviar.</p>
        <MeusPedidos veTodos={pode(ator.cargoAtivo, "pedidos.ver_todos")} />
        {pode(ator.cargoAtivo, "configuracao.gerenciar") && <TaxaDeServico />}
      </div>
    </Casca>
  );
}
