import { connection } from "next/server";
import { ForaDoAr } from "../casca";
import { metadados } from "../_partes/metadados";
import { PaginaParaEmpresas, type BuscaDeEmpresas } from "../_partes/paginas/ParaEmpresas";
import { siteDaVisita } from "../_partes/site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("para-empresas", "para-empresas");
  return metadados({ site, titulo: c?.google.titulo ?? "Para empresas", descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: "/para-empresas", imagem: "para-empresas" });
}

/** Para empresas (E25.3; textos e fotos no painel desde a E25.4). */
export default async function ParaEmpresas({ searchParams }: { searchParams: Promise<BuscaDeEmpresas> }) {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("para-empresas", "para-empresas");
  if (!c) return <ForaDoAr site={site} atual="/para-empresas" titulo="Para empresas" />;
  return <PaginaParaEmpresas site={site} c={c} busca={await searchParams} />;
}
