/**
 * Leitura do painel do site (E25.4, decisão 0052, migração 0069). O site lê, com o papel `erp_site`, só o que está
 * publicado e no ar (visões vitrine_site_pagina e vitrine_site_foto): nunca rascunho, versão agendada, autor ou nota.
 * O rascunho só chega pela prévia (funções que exigem o link secreto), numa conexão só dela (`pools().previa`): a prévia
 * nunca toma a vez da vitrine nem das fotos. O proxy também limita /previa a 30 pedidos por minuto por endereço.
 *
 * Atualização: como a vitrine, a leitura fica na memória por até VITRINE_CACHE_SEGUNDOS (padrão 30 s): a mudança
 * publicada (ou o agendamento que entrou) aparece em até 1 minuto. Banco fora: a última leitura boa; sem nenhuma, nula
 * (as páginas mostram o aviso de "fora do ar" e o rodapé usa os Dados da casa do conteúdo inicial).
 * O site confere de novo cada página com o modelo: página que não passa é deixada de fora (e vira uma linha no
 * registro), nunca desenhada pela metade.
 */
import { arrumarConteudo, type ConteudoQualquer, type Modelo, NOMES_DOS_MODELOS } from "@erp/dominio/site-cms";
import { conferirPapel, pools, produtosDoPainel, type ProdutosDoPainel } from "./vitrine";

/** `provisorios`: as seções que ainda têm o selo de provisório (o site mostra a nota "Texto provisório." nelas). */
export type PaginaLida = { chave: string; modelo: Modelo; endereco: string | null; versao: number; conteudo: ConteudoQualquer; provisorios: string[] };
export type FotoLida = { codigo: string; arquivo: string | null; largura: number; altura: number };
/** Um cartão da equipe (E25.6): só o que a pessoa autorizou (nome de exibição, função e foto). */
export type MembroLido = { nome: string; funcao: string; foto: string; largura: number; altura: number };
/**
 * `fuso`: o da unidade (vitrine_unidade), o mesmo do almoço e do horário: avisos e agenda valem nele.
 * `equipe`: quem tem a autorização de imagem valendo (vitrine_equipe), por função e nome.
 */
export type ConteudoLido = { paginas: Map<string, PaginaLida>; fotos: Map<string, FotoLida>; temProvisorio: boolean; fuso: string; equipe: MembroLido[]; lidaEm: number };

const segundos = () => Math.max(0, Number(process.env.VITRINE_CACHE_SEGUNDOS ?? 30) || 0);
/** Teto da memória das fotos do painel (bytes). Passou: sai a usada há mais tempo. */
const TETO_DAS_FOTOS = 24 * 1024 * 1024;

const g = globalThis as unknown as {
  __conteudoDoSite?: { ultima: ConteudoLido | null; lendo: Promise<ConteudoLido | null> | null; erroEm: number; fotos: Map<string, Buffer>; bytes: number };
};
const estado = (g.__conteudoDoSite ??= { ultima: null, lendo: null, erroEm: 0, fotos: new Map(), bytes: 0 });

function registrar(mensagem: string, erro?: unknown) {
  if (Date.now() - estado.erroEm < 60_000) return;
  estado.erroEm = Date.now();
  console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem, ...(erro ? { erro: erro instanceof Error ? erro.message : String(erro) } : {}) }));
}

/** Fuso de reserva, só quando o banco nunca respondeu (o de verdade vem da unidade). */
export const FUSO_PADRAO = "America/Sao_Paulo";

const ehModelo = (m: string): m is Modelo => (NOMES_DOS_MODELOS as string[]).includes(m);

/** Confere a página com o modelo (o banco já conferiu na gravação; aqui é a segunda trava). */
function conferida(x: { chave: string; modelo: string; endereco: string | null; versao: number; conteudo: unknown; provisorios?: string[] | null }): PaginaLida | null {
  if (!ehModelo(x.modelo)) return null;
  const r = arrumarConteudo(x.modelo, x.conteudo);
  if (!r.ok) {
    registrar(`página ${x.chave} do painel não passou na conferência do site; fica de fora`);
    return null;
  }
  return { chave: x.chave, modelo: x.modelo, endereco: x.endereco, versao: x.versao, conteudo: r.conteudo, provisorios: x.provisorios ?? [] };
}

async function ler(): Promise<ConteudoLido> {
  const p = pools();
  if (!p) throw new Error("site sem banco (DATABASE_URL_SITE)");
  const c = await p.dados.connect();
  try {
    await conferirPapel(c);
    await c.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
    const paginas = await c.query<{ chave: string; modelo: string; endereco: string | null; versao: number; conteudo: unknown; tem_provisorio: boolean; provisorios: string[] }>(
      "SELECT chave, modelo, endereco, versao, conteudo, tem_provisorio, provisorios FROM vitrine_site_pagina",
    );
    const fotos = await c.query<FotoLida>("SELECT codigo, arquivo, largura, altura FROM vitrine_site_foto");
    const unidade = await c.query<{ fuso: string }>("SELECT fuso FROM vitrine_unidade LIMIT 1");
    const equipe = await c.query<MembroLido>("SELECT nome, funcao, foto, largura, altura FROM vitrine_equipe");
    await c.query("COMMIT");
    const mapa = new Map<string, PaginaLida>();
    for (const x of paginas.rows) {
      const pg = conferida(x);
      if (pg) mapa.set(pg.chave, pg);
    }
    return {
      paginas: mapa,
      fotos: new Map(fotos.rows.map((f) => [f.codigo, f])),
      temProvisorio: paginas.rows.some((x) => x.tem_provisorio),
      fuso: unidade.rows[0]?.fuso ?? FUSO_PADRAO,
      equipe: equipe.rows.sort((a, b) => a.funcao.localeCompare(b.funcao, "pt-BR") || a.nome.localeCompare(b.nome, "pt-BR")),
      lidaEm: Date.now(),
    };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** O conteúdo publicado agora (até VITRINE_CACHE_SEGUNDOS de idade). Banco fora: a última leitura boa; nunca lida: nula. */
export async function lerConteudoDoSite(): Promise<ConteudoLido | null> {
  if (estado.ultima && Date.now() - estado.ultima.lidaEm < segundos() * 1000) return estado.ultima;
  if (!pools()) return estado.ultima;
  estado.lendo ??= ler()
    .then((v) => (estado.ultima = v))
    .catch((e: unknown) => {
      registrar("painel do site fora do ar; usando a última versão", e);
      return estado.ultima;
    })
    .finally(() => (estado.lendo = null));
  return estado.lendo;
}

/** Os bytes de uma foto enviada ao painel e usada numa página no ar (nula: não está no ar). Banco fora: lança erro. */
export async function lerFotoDoSite(codigo: string): Promise<Buffer | null> {
  const guardada = estado.fotos.get(codigo);
  if (guardada) {
    estado.fotos.delete(codigo);
    estado.fotos.set(codigo, guardada);
    return guardada;
  }
  const p = pools();
  if (!p) throw new Error("site sem banco (DATABASE_URL_SITE)");
  await conferirPapel(p.fotos);
  const r = await p.fotos.query<{ conteudo: Buffer | null }>("SELECT conteudo FROM vitrine_site_foto WHERE codigo = $1", [codigo]);
  const conteudo = r.rows[0]?.conteudo ?? null;
  if (conteudo && conteudo.length <= TETO_DAS_FOTOS) {
    const antes = estado.fotos.get(codigo);
    if (antes) estado.bytes -= antes.length;
    estado.fotos.set(codigo, conteudo);
    estado.bytes += conteudo.length;
    for (const [k, x] of estado.fotos) {
      if (estado.bytes <= TETO_DAS_FOTOS) break;
      estado.fotos.delete(k);
      estado.bytes -= x.length;
    }
  }
  return conteudo;
}

/** O endereço da foto da equipe: o começo do sha256 (20 letras hexadecimais). */
export const REGRA_DO_CODIGO_DA_EQUIPE = /^[0-9a-f]{20}$/;

/**
 * Os bytes da foto de um cartão da equipe que está no site AGORA (nula: autorização retirada, pessoa desligada ou
 * código que não existe). Sem memória: retirou ou desligou, a foto para de sair já no pedido seguinte (o navegador
 * guarda por até 1 hora). Banco fora: lança erro.
 */
export async function lerFotoDaEquipe(codigo: string): Promise<Buffer | null> {
  if (!REGRA_DO_CODIGO_DA_EQUIPE.test(codigo)) return null;
  const p = pools();
  if (!p) throw new Error("site sem banco (DATABASE_URL_SITE)");
  await conferirPapel(p.fotos);
  const r = await p.fotos.query<{ conteudo: Buffer }>("SELECT conteudo FROM vitrine_equipe_foto WHERE codigo = $1", [codigo]);
  return r.rows[0]?.conteudo ?? null;
}

/** O link da prévia: 43 letras de base64url (outro formato nem vai ao banco). */
export const REGRA_DO_LINK_DA_PREVIA = /^[A-Za-z0-9_-]{43}$/;

/**
 * O rascunho de uma prévia (sem memória: a prévia é sempre a do banco). Nula: link errado, vencido ou versão que não
 * passa na conferência. Banco fora: lança erro.
 */
export async function lerPrevia(token: string): Promise<{ pagina: PaginaLida; fotos: Map<string, FotoLida>; painel: ProdutosDoPainel | null } | null> {
  if (!REGRA_DO_LINK_DA_PREVIA.test(token)) return null;
  const p = pools();
  if (!p) throw new Error("site sem banco (DATABASE_URL_SITE)");
  const c = await p.previa.connect();
  try {
    await conferirPapel(c);
    const r = await c.query<{ chave: string; modelo: string; endereco: string | null; versao: number; conteudo: unknown; provisorios: string[] }>("SELECT * FROM site_ler_previa($1)", [token]);
    const x = r.rows[0];
    if (!x) return null;
    const pagina = conferida(x);
    if (!pagina) return null;
    const fotos = await c.query<FotoLida>("SELECT * FROM site_fotos_da_previa($1)", [token]);
    // Rascunho do Cardápio no site: os destaques e escondidos dele (pelo id guardado; volta o endereço de agora).
    const painel =
      pagina.modelo === "cardapio"
        ? produtosDoPainel((await c.query<{ produto: string; posicao: number | null; escondido: boolean }>("SELECT * FROM site_cardapio_da_previa($1)", [token])).rows)
        : null;
    return { pagina, fotos: new Map(fotos.rows.map((f) => [f.codigo, f])), painel };
  } finally {
    c.release();
  }
}

/** Os bytes de uma foto da versão da prévia (nula: link inválido ou foto que não é dessa versão). */
export async function lerFotoDaPrevia(token: string, codigo: string): Promise<Buffer | null> {
  if (!REGRA_DO_LINK_DA_PREVIA.test(token)) return null;
  const p = pools();
  if (!p) throw new Error("site sem banco (DATABASE_URL_SITE)");
  await conferirPapel(p.previa);
  const r = await p.previa.query<{ conteudo: Buffer | null }>("SELECT site_foto_da_previa($1, $2) AS conteudo", [token, codigo]);
  return r.rows[0]?.conteudo ?? null;
}
