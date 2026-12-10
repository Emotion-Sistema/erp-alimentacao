import { connection } from "next/server";
import { ForaDoAr } from "../casca";
import { metadados } from "../_partes/metadados";
import { PaginaAgenda } from "../_partes/paginas/Agenda";
import { siteDaVisita } from "../_partes/site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("agenda", "agenda");
  return metadados({ site, titulo: c?.google.titulo ?? "Agenda", descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: "/agenda", imagem: "inicio" });
}

/** Agenda da casa (S7): eventos no painel (E25.5). */
export default async function Agenda() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("agenda", "agenda");
  if (!c) return <ForaDoAr site={site} atual="/agenda" titulo="Agenda" />;
  return <PaginaAgenda site={site} c={c} />;
}
