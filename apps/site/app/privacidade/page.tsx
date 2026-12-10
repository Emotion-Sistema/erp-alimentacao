import { connection } from "next/server";
import { ForaDoAr } from "../casca";
import { metadados } from "../_partes/metadados";
import { PaginaPrivacidade } from "../_partes/paginas/Privacidade";
import { siteDaVisita } from "../_partes/site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("privacidade", "privacidade");
  return metadados({ site, titulo: c?.google.titulo ?? "Política de privacidade", descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: "/privacidade", imagem: "inicio" });
}

/** Política de privacidade: o texto (provisório) fica no painel do site. */
export default async function Privacidade() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("privacidade", "privacidade");
  return c ? <PaginaPrivacidade site={site} c={c} /> : <ForaDoAr site={site} titulo="Política de privacidade" />;
}
