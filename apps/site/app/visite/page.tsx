import { connection } from "next/server";
import { ForaDoAr } from "../casca";
import { metadados } from "../_partes/metadados";
import { PaginaVisite } from "../_partes/paginas/Visite";
import { siteDaVisita } from "../_partes/site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("visite", "visite");
  return metadados({ site, titulo: c?.google.titulo ?? "Visite", descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: "/visite", imagem: "visite" });
}

export default async function Visite() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("visite", "visite");
  return c ? <PaginaVisite site={site} c={c} /> : <ForaDoAr site={site} atual="/visite" titulo="Visite" />;
}
