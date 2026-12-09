import { notFound } from "next/navigation";
import { connection } from "next/server";
import { metadados } from "../_partes/metadados";
import { PaginaLivre } from "../_partes/paginas/Livre";
import { siteDaVisita } from "../_partes/site";

type Params = { params: Promise<{ pagina: string }> };
/** Endereço de página livre: letras minúsculas sem acento, números e "-" (o painel só cria assim). */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

async function achar(params: Params["params"]) {
  const { pagina } = await params;
  if (pagina.length > 60 || !SLUG.test(pagina)) return null;
  const site = await siteDaVisita();
  const c = site.pagina(`livre-${pagina}`, "livre");
  return c ? { site, c, endereco: `/${pagina}` } : null;
}

export async function generateMetadata({ params }: Params) {
  await connection();
  const r = await achar(params);
  if (!r) return { title: "Página não encontrada", robots: { index: false } };
  return metadados({ site: r.site, titulo: r.c.google.titulo, descricao: r.c.google.descricao, caminho: r.endereco, imagem: "inicio" });
}

/** Página livre criada no painel do site (E25.4): só aparece enquanto estiver publicada e no ar. */
export default async function Pagina({ params }: Params) {
  await connection();
  const r = await achar(params);
  if (!r) notFound();
  return <PaginaLivre site={r.site} c={r.c} endereco={r.endereco} />;
}
