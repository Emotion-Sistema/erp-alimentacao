import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { PotesDeSorvete } from "./PotesDeSorvete";
import "./potes.css";

export const dynamic = "force-dynamic";

/**
 * Potes de sorvete da 60 Sabores (E21 parte 2, RC-11, decisão 0045). A Casca confere `estoque.salao` (quem cuida dos
 * potes: supervisor e gerência); cada rota confere de novo. A aba "Pedido à franquia" só aparece com
 * `compras.gerenciar` (o servidor recusa os outros). `?aba=pedido` abre nela (o botão "Pedir" dos avisos).
 */
export default async function PaginaDosPotes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ator = await carregarAtor();
  const { aba } = await searchParams;
  const podePedido = pode(ator.cargoAtivo, "compras.gerenciar");
  const inicial = aba === "pedido" && podePedido ? "pedido" : aba === "consumo" ? "consumo" : "sabores";
  return (
    <Casca ator={ator} app="estoque" exige="estoque.salao">
      <PotesDeSorvete usuarioId={ator.usuarioId} podePedido={podePedido} abaInicial={inicial} />
    </Casca>
  );
}
