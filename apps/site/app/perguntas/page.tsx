import { connection } from "next/server";
import { ForaDoAr } from "../casca";
import { metadados } from "../_partes/metadados";
import { PaginaPerguntas } from "../_partes/paginas/Perguntas";
import { siteDaVisita } from "../_partes/site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("perguntas", "perguntas");
  return metadados({ site, titulo: c?.google.titulo ?? "Perguntas frequentes", descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: "/perguntas", imagem: "perguntas" });
}

export default async function Perguntas() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("perguntas", "perguntas");
  return c ? <PaginaPerguntas site={site} c={c} /> : <ForaDoAr site={site} atual="/perguntas" titulo="Perguntas frequentes" />;
}
