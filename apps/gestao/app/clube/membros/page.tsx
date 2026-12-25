import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { MembrosDoClube } from "./MembrosDoClube";
// A janela (gaveta) e a base visual dos cadastros (decisão 0012); o resto vem do layout do Clube.
import "../../cadastros/cadastros-lista.css";

export const dynamic = "force-dynamic";

/**
 * Clube: membros, a aba dos sócios (decisão 0072, parte 7), na lista padrão + gaveta (decisão 0042). A Casca confere
 * clube.ver_membros no servidor (sócios e programador) e cada rota confere de novo; o domínio registra cada abertura da
 * lista e de cada ficha na auditoria. `usuarioId` só separa as preferências da lista por pessoa.
 */
export default async function Pagina({ searchParams }: { searchParams: Promise<{ visao?: string | string[] }> }) {
  const ator = await carregarAtor();
  // O botão da central de alertas (comanda do Clube sem pontos) abre direto a visão "Comandas do Clube".
  const abrirComandas = (await searchParams).visao === "comandas";
  return (
    <Casca ator={ator} app="gestao" exige="clube.ver_membros">
      <MembrosDoClube usuarioId={ator.usuarioId} abrirComandas={abrirComandas} />
    </Casca>
  );
}
