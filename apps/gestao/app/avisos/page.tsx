import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { CentralDeAlertasTela } from "./CentralDeAlertasTela";

export const dynamic = "force-dynamic";

/**
 * Central de alertas (decisão 0042, parte 3; antes "Todos os avisos"): o sino do topo e o botão Alertas da
 * barra do celular abrem aqui. Qualquer cargo; cada um vê só o que chegou a ele, e cada alerta e cada botão
 * só aparecem se o cargo abre a tela de destino (conferido no servidor, /api/avisos/central).
 */
export default async function PaginaAlertas() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} titulo="Alertas">
      <div className="hor-tela">
        <h1>Alertas</h1>
        <CentralDeAlertasTela />
      </div>
    </Casca>
  );
}
