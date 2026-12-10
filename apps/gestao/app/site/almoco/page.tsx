import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { AlmocoDaSemana } from "./AlmocoDaSemana";
// A janela (gaveta) e a base visual das listas (decisão 0042).
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../site-painel.css";

export const dynamic = "force-dynamic";

/**
 * Almoço da semana (E25.5, S2 e P11, decisão 0054): os pratos do almoço de cada dia, de hoje a 13 dias à frente. Vale
 * na hora no site ("Hoje no almoço" e o cardápio da semana do almoço corporativo), sem a publicação do painel. Quem vê
 * e escolhe: almoco.escolher. A API confere tudo de novo.
 */
export default async function Pagina() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} app="gestao" exige="almoco.escolher">
      {pode(ator.cargoAtivo, "almoco.escolher") && <AlmocoDaSemana usuarioId={ator.usuarioId} />}
    </Casca>
  );
}
