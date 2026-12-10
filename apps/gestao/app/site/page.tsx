import { pode } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { ConteudoDoSite } from "./ConteudoDoSite";
// A janela (gaveta) e a base visual das listas (decisão 0042).
import "../cadastros/ingredientes.css";
import "../cadastros/cadastros-lista.css";
import "./site-painel.css";

export const dynamic = "force-dynamic";

/**
 * Conteúdo do site (E25.4, RC-07 §4, decisão 0052): as páginas do site (lista padrão; a página abre para editar em
 * /site/<chave>) e a biblioteca de fotos (aba Fotos). Quem vê: site.editar. A API confere tudo de novo (publicar:
 * site.publicar).
 */
export default async function Pagina({ searchParams }: { searchParams: Promise<{ aba?: string | string[] }> }) {
  const ator = await carregarAtor();
  const aba = (await searchParams).aba === "fotos" ? "fotos" : "paginas";
  return (
    <Casca ator={ator} app="gestao" exige="site.editar">
      {pode(ator.cargoAtivo, "site.editar") && <ConteudoDoSite usuarioId={ator.usuarioId} abaInicial={aba} podePublicar={pode(ator.cargoAtivo, "site.publicar")} />}
    </Casca>
  );
}
