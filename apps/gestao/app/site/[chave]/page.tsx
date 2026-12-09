import { pode } from "@erp/dominio";
import { PAGINAS_FIXAS } from "@erp/dominio/site-cms";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { EditorDaPagina } from "./EditorDaPagina";
import "../../cadastros/ingredientes.css";
import "../../cadastros/cadastros-lista.css";
import "../site-painel.css";

export const dynamic = "force-dynamic";

/**
 * Uma página do site aberta para editar (E25.4, decisão 0052): os campos do modelo da página, o rascunho, a prévia, a
 * conferência antes de publicar e o histórico de versões. A Casca confere site.editar no servidor; a API confere tudo
 * de novo (publicar: site.publicar). `podePublicar` só mostra os botões certos.
 */
export default async function PaginaDoSiteAberta({ params }: { params: Promise<{ chave: string }> }) {
  const [ator, { chave }] = await Promise.all([carregarAtor(), params]);
  const fixa = PAGINAS_FIXAS.find((p) => p.chave === chave);
  return (
    <Casca ator={ator} app="gestao" exige="site.editar" pai="/site" titulo={fixa ? `Site: ${fixa.nome}` : "Página do site"}>
      {pode(ator.cargoAtivo, "site.editar") && <EditorDaPagina chave={chave} podePublicar={pode(ator.cargoAtivo, "site.publicar")} />}
    </Casca>
  );
}
