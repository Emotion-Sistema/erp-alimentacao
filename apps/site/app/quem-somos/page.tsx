import { connection } from "next/server";
import { ForaDoAr } from "../casca";
import { metadados } from "../_partes/metadados";
import { PaginaQuemSomos } from "../_partes/paginas/QuemSomos";
import { siteDaVisita } from "../_partes/site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("quem-somos", "quem-somos");
  return metadados({ site, titulo: c?.google.titulo ?? "Quem somos", descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: "/quem-somos", imagem: "quem-somos" });
}

/** Quem somos: textos e fotos no painel (E25.5). */
export default async function QuemSomos() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("quem-somos", "quem-somos");
  if (!c) return <ForaDoAr site={site} atual="/quem-somos" titulo="Quem somos" />;
  return <PaginaQuemSomos site={site} c={c} />;
}
