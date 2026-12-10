import { pode } from "@erp/dominio";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { EquipeNoSite } from "./EquipeNoSite";
// A janela (gaveta) e a base visual das listas (decisão 0042).
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../site-painel.css";

export const dynamic = "force-dynamic";

/**
 * Equipe no site (E25.6, decisão 0055): os funcionários ativos da casa e a autorização de imagem de cada um. Só aparece
 * no site quem tem autorização registrada, e só com o que autorizou (nome de exibição, função e foto). Quem vê e
 * registra: equipe.site. A API confere tudo de novo.
 */
export default async function Pagina({ searchParams }: { searchParams: Promise<{ aba?: string | string[] }> }) {
  const ator = await carregarAtor();
  const aba = (await searchParams).aba === "texto" ? "texto" : "pessoas";
  return (
    <Casca ator={ator} app="gestao" exige="equipe.site">
      {pode(ator.cargoAtivo, "equipe.site") && <EquipeNoSite usuarioId={ator.usuarioId} abaInicial={aba} />}
    </Casca>
  );
}
