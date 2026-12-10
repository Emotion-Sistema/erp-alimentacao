/**
 * Kit para empresas em PDF (E25.7, decisão 0056): /para-empresas/kit.pdf. Feito no próprio site com o que está
 * publicado no painel (Para empresas e Dados da casa) e guardado na memória até uma das duas páginas mudar de versão
 * (no máximo um kit sendo feito por vez). Passa pelo limite de pedidos por endereço (proxy.ts). Banco fora desde que o
 * site subiu: 503.
 */
import { lerConteudoDoSite } from "../../_partes/conteudo-do-site";
import { montarKit } from "../../_partes/kit-pdf";
import { siteDaVisita } from "../../_partes/site";

const g = globalThis as unknown as {
  __kit?: { chave: string; pdf: Uint8Array | null; fazendo: Promise<Uint8Array | null> | null; chaveFazendo: string; falhou: { chave: string; em: number } | null };
};
const estado = (g.__kit ??= { chave: "", pdf: null, fazendo: null, chaveFazendo: "", falhou: null });
/** Montagem que falhou: a mesma versão só é tentada de novo depois deste tempo (sem refazer a cada pedido). */
const ESPERA_DEPOIS_DE_FALHA_MS = 60_000;

const FORA = () => new Response("O kit está sendo atualizado. Tente de novo em 1 minuto.", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });

export async function GET(req: Request) {
  const lido = await lerConteudoDoSite();
  const empresas = lido?.paginas.get("para-empresas");
  if (!lido || !empresas) return FORA();
  // A chave muda quando muda a versão do Para empresas, dos Dados da casa ou o selo de provisório.
  const geral = lido.paginas.get("geral");
  const chave = `${empresas.versao}.${empresas.provisorios.length}-${geral?.versao ?? 0}`;
  if (estado.chave !== chave || !estado.pdf) {
    if (estado.falhou?.chave === chave && Date.now() - estado.falhou.em < ESPERA_DEPOIS_DE_FALHA_MS) return FORA();
    if (!estado.fazendo || estado.chaveFazendo !== chave) {
      estado.chaveFazendo = chave;
      estado.fazendo = siteDaVisita()
        .then(montarKit)
        .finally(() => (estado.fazendo = null));
    }
    const pdf = await estado.fazendo.catch((e: unknown) => {
      console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem: "kit para empresas: o PDF não foi montado", erro: e instanceof Error ? e.message : String(e) }));
      return null;
    });
    if (!pdf) {
      estado.falhou = { chave, em: Date.now() };
      return FORA();
    }
    estado.falhou = null;
    estado.pdf = pdf;
    estado.chave = chave;
  }
  const etag = `"kit-${chave}"`;
  const cabecalhos = {
    ETag: etag,
    "Cache-Control": "public, max-age=600",
    "X-Content-Type-Options": "nosniff",
  };
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cabecalhos });
  return new Response(new Uint8Array(estado.pdf), {
    headers: { ...cabecalhos, "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="kit-para-empresas.pdf"' },
  });
}
