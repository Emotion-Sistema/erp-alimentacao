/**
 * A rota da foto do totem (PR A3, decisão 0066, H215 a H217; skill pagina-publica): GET /api/totem/foto/<produto>?v=<versão>.
 * O molde é a foto da loja online (apps/loja/src/servidor/loja-online.ts, `verFoto`), com o que o totem pede a mais:
 *   - o aparelho: como toda rota do totem, começa por `exigirTotem` (o token do cookie `__Host-erp_totem`). Exceção escrita
 *     (H217): sem cookie, o limite por IP vem ANTES (o MESMO de rotas.ts, `limitarSemTotem`, somando todas as rotas do
 *     aparelho), e não lê o banco;
 *   - o limite da foto fica AQUI (não no `LIMITES` de rotas.ts): por aparelho e um fusível geral (todos os totens saem pelo
 *     mesmo IP), em memória; passou, 429;
 *   - só a foto que o totem pode mostrar (`fotosDoTotem`: a visão loja_foto, só dos produtos que vendem no totem); foto inativa,
 *     tirada, de outro produto ou de produto fora do totem: 404;
 *   - o tipo do conteúdo conferido nos bytes (só WebP de verdade sai como image/webp; H216), `nosniff` e a foto sem script
 *     (CSP `default-src 'none'; sandbox`);
 *   - com a versão certa no endereço, o aparelho guarda para sempre (`private`: a resposta depende do cookie, nenhum cache no
 *     caminho guarda); versão errada ou faltando, 308 para a certa; o aparelho que já tem a foto, 304.
 * O banco é o do papel `erp_totem` (o mesmo das outras rotas do totem).
 */
import { ErroDeRegra, exigirTotem, formatoPelosBytes, fotoDoCardapioOnline, fotosDoTotem, idDaFotoNaLoja, type VersaoDaFotoNaLoja } from "@erp/dominio";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { MemoriaDeFotos } from "@erp/dominio/memoria-de-fotos";
import type { Banco } from "@erp/banco";
import { bancoDoTotem } from "./banco";
import { ipDe, json, respostaDeErro, tokenDoTotem } from "./http";
import { limitarSemTotem, unidadeDoServidor } from "./rotas";

/**
 * Por minuto. A primeira vez que o totem abre o cardápio pede todas as fotos de uma vez (umas 100 com o descanso); depois, o
 * aparelho guarda (endereço com a versão). Sem cookie (não é totem), o limite por IP é o de rotas.ts (`limitarSemTotem`).
 */
export const LIMITES_DA_VITRINE = {
  foto: { porChave: 600, todos: 12_000 },
};
type Rota = keyof typeof LIMITES_DA_VITRINE;
const limites = new Map<Rota, { porChave: number; todos: number; deCada: LimitePorMinuto; geral: LimitePorMinuto }>();

/** true: pode seguir. Primeiro o de cada um: quem passou do próprio não gasta o fusível de todos. Limite mudado (testes): recomeça. */
function permitir(rota: Rota, chave: string): boolean {
  const l = LIMITES_DA_VITRINE[rota];
  let x = limites.get(rota);
  if (!x || x.porChave !== l.porChave || x.todos !== l.todos)
    limites.set(rota, (x = { ...l, deCada: new LimitePorMinuto(l.porChave), geral: new LimitePorMinuto(l.todos) }));
  return x.deCada.permitir(chave) && x.geral.permitir("todos");
}

/** O arquivo de cada foto (produto e versão), até 32 MB, como a loja. */
const memoria = new MemoriaDeFotos();
/** A versão de cada foto que o totem pode mostrar, guardada alguns segundos (a leitura em andamento também). */
let versoes: { em: number; lista: Promise<Map<number, VersaoDaFotoNaLoja>> } | null = null;
/** Foto trocada, tirada ou produto tirado do totem some em até 5 s (o mesmo tempo em que a tela guarda o cardápio). */
const VERSOES_VALEM_MS = 5_000;

let obterBanco: () => Banco | null = bancoDoTotem;
/** Os testes trocam o banco (e esquecem o que estava guardado). */
export function usarBancoDaVitrine(fn: () => Banco | null) {
  obterBanco = fn;
  memoria.limpar();
  versoes = null;
  limites.clear();
}

function versoesDasFotos(db: Banco): Promise<Map<number, VersaoDaFotoNaLoja>> {
  const agora = Date.now();
  if (!versoes || agora - versoes.em >= VERSOES_VALEM_MS) {
    const lista = fotosDoTotem(db);
    versoes = { em: agora, lista };
    // Leitura que falhou não fica guardada.
    lista.catch(() => {
      if (versoes?.lista === lista) versoes = null;
    });
  }
  return versoes.lista;
}

const MUITAS_FOTOS = "Muitos toques seguidos. Espere um minuto e tente de novo.";
const muitas = () => json({ erro: "bloqueado", mensagem: MUITAS_FOTOS }, 429, { "retry-after": "60" });
const naoEncontrada = () => json({ erro: "nao_encontrado", mensagem: "Foto não encontrada." }, 404);

/** GET /api/totem/foto/<produto>?v=<versão>: a foto do produto no cardápio e no descanso do totem. */
export async function foto(req: Request, produto: string): Promise<Response> {
  try {
    const token = tokenDoTotem(req);
    // 1. Sem cookie não é totem: conta por IP antes de tocar no banco, no limite de todas as rotas do aparelho (rotas.ts).
    if (!token) limitarSemTotem(req);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", "O totem está fora do ar agora. Peça no caixa, por favor.");
    // 2. O aparelho (recusa e registra se não valer) e o limite dele.
    const unidade = unidadeDoServidor();
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    if (!permitir("foto", `totem:${totem.id}`)) return muitas();
    // 3. O id (só dígitos): torto, 404 sem ler as fotos.
    const id = idDaFotoNaLoja(produto);
    if (id === null) return naoEncontrada();
    // 4. A versão que vale agora: sem foto (ou fora do totem), 404; versão errada ou faltando, 308; já tem, 304.
    const f = (await versoesDasFotos(db)).get(id);
    if (!f) return naoEncontrada();
    if (new URL(req.url).searchParams.get("v") !== f.versao)
      // Relativo: vale atrás do proxy (Caddy). O id já foi conferido (só dígitos) e a versão é a do banco (16 letras do sha256).
      return new Response(null, { status: 308, headers: { location: `/api/totem/foto/${id}?v=${f.versao}`, "cache-control": "no-store" } });
    const etag = `"${f.versao}"`;
    const cabecalhos = {
      etag,
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    };
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cabecalhos });
    // 5. O arquivo, da memória ou do banco, guardado pela versão; só WebP de verdade.
    const chave = `${id}:${f.versao}`;
    let conteudo = memoria.pegar(chave);
    if (!conteudo) {
      const arquivo = await fotoDoCardapioOnline(db, id);
      // Trocada ou tirada entre as duas leituras: nunca o arquivo de outra versão com a etiqueta desta.
      if (!arquivo || arquivo.versao !== f.versao) return naoEncontrada();
      // H216: o tipo conferido nos bytes (a mesma conferência do envio da foto, fotos.ts).
      if (formatoPelosBytes(arquivo.conteudo) !== "webp") {
        console.error(JSON.stringify({ nivel: "erro", mensagem: "Foto do totem fora do formato WebP: não enviada.", produto: id }));
        return naoEncontrada();
      }
      memoria.guardar(chave, arquivo.conteudo);
      conteudo = arquivo.conteudo;
    }
    return new Response(new Uint8Array(conteudo), {
      headers: { ...cabecalhos, "content-type": "image/webp", "content-length": String(conteudo.length), "content-disposition": "inline" },
    });
  } catch (e) {
    return respostaDeErro(e);
  }
}
