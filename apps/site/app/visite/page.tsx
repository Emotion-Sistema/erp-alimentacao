import { connection } from "next/server";
import { ForaDoAr } from "../casca";
import { metadados } from "../_partes/metadados";
import { PaginaVisite } from "../_partes/paginas/Visite";
import { siteDaVisita } from "../_partes/site";
import { lerVitrine } from "../_partes/vitrine";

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
  if (!c) return <ForaDoAr site={site} atual="/visite" titulo="Visite" />;
  // As datas especiais do cadastro (feriado, evento) vão nos dados para o Google (E25.7).
  return <PaginaVisite site={site} c={c} horarios={(await lerVitrine())?.horarios} />;
}
