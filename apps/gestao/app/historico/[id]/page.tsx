import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/**
 * Endereço do pedido (E15 parte 2; RC-17). A linha do tempo abre agora na gaveta do Histórico (decisão 0042, "Telas
 * faltantes"): o link continua valendo (a busca geral leva para cá, e links guardados também) e vai para a lista com a gaveta
 * deste pedido aberta, com o topo e o menu no Histórico. Aqui não se lê nada: quem pode ver o pedido continua sendo decidido
 * lá, pelo domínio (quem não pode vê "Pedido não encontrado." ou a recusa da tela).
 */
export default async function Pagina({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/historico?pedido=${encodeURIComponent(id.slice(0, 32))}`);
}
