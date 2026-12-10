import { connection } from "next/server";
import { ForaDoAr } from "./casca";
import { metadados } from "./_partes/metadados";
import { PaginaInicial } from "./_partes/paginas/Inicio";
import { siteDaVisita } from "./_partes/site";
import { lerVitrineDoSite } from "./_partes/vitrine-do-site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const c = site.pagina("inicio", "inicio");
  return metadados({ site, titulo: c?.google.titulo ?? site.geral.google.titulo, descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: "/", imagem: "inicio", tituloInteiro: true });
}

export default async function Inicio() {
  // Feita a cada visita: os textos e as fotos vêm do painel (E25.4); "Aberto agora", o turno e "Agora na casa", da vitrine (E25.2).
  await connection();
  const site = await siteDaVisita();
  const v = await lerVitrineDoSite(site);
  const c = site.pagina("inicio", "inicio");
  if (!c) return <ForaDoAr site={site} atual="/" titulo={site.geral.nome} />;
  return <PaginaInicial site={site} c={c} empresas={site.pagina("para-empresas", "para-empresas")} v={v} />;
}
