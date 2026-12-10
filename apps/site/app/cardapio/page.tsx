import { connection } from "next/server";
import { metadados } from "../_partes/metadados";
import { PaginaCardapio } from "../_partes/paginas/Cardapio";
import { siteDaVisita } from "../_partes/site";
import { lerVitrineDoSite } from "../_partes/vitrine-do-site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  const g = site.cardapio().google;
  return metadados({ site, titulo: g.titulo, descricao: g.descricao, caminho: "/cardapio", imagem: "cardapio" });
}

type Busca = { busca?: string | string[]; filtro?: string | string[] };
const lista = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

export default async function Cardapio({ searchParams }: { searchParams: Promise<Busca> }) {
  await connection();
  const sp = await searchParams;
  const busca = (lista(sp.busca)[0] ?? "").slice(0, 60);
  const filtros = lista(sp.filtro).filter((f) => ["vegetariano", "sem-gluten", "sem-lactose"].includes(f));
  const site = await siteDaVisita();
  return <PaginaCardapio site={site} v={await lerVitrineDoSite(site)} busca={busca} filtros={filtros} />;
}
