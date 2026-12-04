import { banco } from "@erp/banco";
import { mesaDaLoja, mesasDaUnidade, nomeDaMesa, pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { NovoPedido } from "./NovoPedido";

export const dynamic = "force-dynamic";

/**
 * Novo pedido (atendimento). A Casca confere pedidos.lancar no servidor e cada API confere de novo.
 * A mesa vem do mapa (?mesa=N, o número escolhido pelo supervisor); número que não é mesa da loja vira
 * pedido de balcão. Um pedido aberto da lista vem por ?pedido=N (a API diz se a pessoa pode ver).
 * A foto do produto aparece para quem lança pedido (a rota da foto aceita pedidos.lancar, 25/11/2026).
 */
export default async function Pagina({ searchParams }: { searchParams: Promise<{ mesa?: string | string[]; pedido?: string | string[] }> }) {
  const ator = await carregarAtor();
  const busca = await searchParams;
  const texto = typeof busca.mesa === "string" ? busca.mesa : "";
  const pedido = typeof busca.pedido === "string" && /^[1-9][0-9]{0,9}$/.test(busca.pedido) ? Number(busca.pedido) : null;
  const mesas = pode(ator.cargoAtivo, "pedidos.lancar") ? await mesasDaUnidade(banco(), ator, "pedidos.lancar") : [];
  const m = pedido === null && /^[1-9][0-9]{0,2}$/.test(texto) ? mesaDaLoja(Number(texto), mesas) : undefined;
  return (
    <Casca ator={ator} app="atendimento" exige="pedidos.lancar">
      <NovoPedido
        // Outra mesa ou outro pedido: a tela começa do zero.
        key={pedido !== null ? `p${pedido}` : m ? m.codigo : "novo"}
        mesa={m ? { numero: m.numero, nome: nomeDaMesa(m), codigo: m.codigo } : null}
        pedidoInicial={pedido}
        podeVerFoto
        podeEntregar={pode(ator.cargoAtivo, "pedidos.marcar_entregue")}
      />
    </Casca>
  );
}
