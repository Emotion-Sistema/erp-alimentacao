/**
 * Leitura da vitrine (E25.2, migração 0052). O site conecta com o papel `erp_site`, que só enxerga as
 * visões `vitrine_*`: nunca custo, saldo, quantidade, id interno, funcionário ou cliente.
 *
 * Atualização: as páginas do cardápio são feitas a cada visita (`connection()`), com a leitura guardada
 * em memória por até VITRINE_CACHE_SEGUNDOS (padrão 30 s): o site mostra mudanças em até 1 minuto. Se o
 * banco cair, o site continua com a última leitura boa; sem nenhuma, mostra o aviso "cardápio fora do ar".
 * Só no servidor (o pacote `pg` não vai para o navegador).
 */
import { Pool } from "pg";
import type { DiaDoHorario, JanelaDaCategoria } from "./agora";
import type { Turno } from "../conteudo";

export type PaginaComPreco = "inicio" | "cardapio" | "produto";

export type CategoriaDaVitrine = {
  slug: string;
  nome: string;
  descricao: string | null;
  ordem: number;
  vendendoAgora: boolean;
  motivoFora: string | null;
  voltaAs: string | null;
};
export type AlergenicosPublicos = { conferido: boolean; contem: string[]; tracos: string[]; opcionais: { nome: string; itens: string[] }[] };
export type ProdutoDaVitrine = {
  slug: string;
  categoria: string;
  nome: string;
  descricao: string | null;
  ordem: number;
  /** Versão da foto (para o endereço mudar quando a foto muda); nula = sem foto. */
  foto: { versao: string; largura: number; altura: number } | null;
  alergenicos: AlergenicosPublicos;
  ingredientes: string[];
  vegetariano: boolean | null;
  semGluten: boolean;
  semLactose: boolean;
  acabou: boolean;
};
export type PrecoDaVitrine = { centavos: number; aPartirDe: boolean };

/**
 * Destaques (na ordem) e escondidos do Cardápio no site (painel, E25.5). O painel guarda o id do produto; o banco devolve
 * o endereço de AGORA (visão vitrine_site_produto_painel), lido junto com os produtos: nome mudou, continua valendo.
 */
export type ProdutosDoPainel = { destaques: string[]; escondidos: string[] };
export function produtosDoPainel(linhas: readonly { produto: string; posicao: number | null; escondido: boolean }[]): ProdutosDoPainel {
  return {
    destaques: linhas.filter((x) => x.posicao !== null).sort((a, b) => a.posicao! - b.posicao!).map((x) => x.produto),
    escondidos: linhas.filter((x) => x.escondido).map((x) => x.produto),
  };
}

export type Vitrine = {
  fuso: string;
  categorias: CategoriaDaVitrine[];
  produtos: ProdutoDaVitrine[];
  /** Preço de cada produto, por página; só as páginas com a chave ligada têm entradas. */
  precos: Record<PaginaComPreco, Map<string, PrecoDaVitrine>>;
  maisPedidos: Record<Turno, string[]>;
  horarios: DiaDoHorario[];
  janelas: JanelaDaCategoria[];
  /** "Hoje no almoço" (S2, E25.5): os pratos escolhidos de cada dia, de ontem a 13 dias à frente (endereço de cada produto). */
  almoco: { data: string; produtos: string[] }[];
  /** Destaques e escondidos publicados no painel (Cardápio no site). */
  painel: ProdutosDoPainel;
  /** Quando foi lida (para o aviso de dados antigos, se o banco cair). */
  lidaEm: number;
};

const segundos = () => Math.max(0, Number(process.env.VITRINE_CACHE_SEGUNDOS ?? 30) || 0);

/** Teto da memória de fotos (bytes). Passou: sai a foto usada há mais tempo. */
const TETO_DAS_FOTOS = 32 * 1024 * 1024;

/** `previa`: 1 conexão só para a prévia de rascunho (E25.4), que nunca disputa com a vitrine nem com as fotos. */
type Pools = { url: string; dados: Pool; fotos: Pool; previa: Pool };
type FotoGuardada = { conteudo: Buffer; versao: string };
// Guardado em globalThis: o Next pode carregar o módulo mais de uma vez no mesmo processo.
const g = globalThis as unknown as {
  __vitrine?: { pools: Pools | null; ultima: Vitrine | null; lendo: Promise<Vitrine | null> | null; erroEm: number; fotos: Map<string, FotoGuardada>; bytes: number; papelConferido: boolean };
};
const estado = (g.__vitrine ??= { pools: null, ultima: null, lendo: null, erroEm: 0, fotos: new Map(), bytes: 0, papelConferido: false });

/**
 * Dois pools: um para a vitrine (até 2 conexões) e outro só para as fotos (1 conexão, os pedidos de
 * foto fazem fila nele e nunca tomam a vez da vitrine). Mudou o endereço do banco: pools novos.
 * O painel do site (conteudo-do-site.ts, E25.4) usa os mesmos pools e o mesmo papel.
 */
export function pools(): Pools | null {
  const url = process.env.DATABASE_URL_SITE;
  if (!url) return null;
  if (estado.pools?.url !== url) {
    if (estado.pools) {
      void estado.pools.dados.end().catch(() => undefined);
      void estado.pools.fotos.end().catch(() => undefined);
      void estado.pools.previa.end().catch(() => undefined);
    }
    const base = { connectionString: url, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 3_000, statement_timeout: 5_000 };
    const dados = new Pool({ ...base, max: 2 });
    const fotos = new Pool({ ...base, max: 1 });
    const previa = new Pool({ ...base, max: 1 });
    // Sem isto, uma conexão parada que cai derruba o processo.
    dados.on("error", () => undefined);
    fotos.on("error", () => undefined);
    previa.on("error", () => undefined);
    estado.pools = { url, dados, fotos, previa };
    estado.papelConferido = false;
  }
  return estado.pools;
}

/** Em produção o site só lê com o papel próprio: com qualquer outro usuário, recusa (nunca o dono do banco). */
export async function conferirPapel(c: { query: Pool["query"] }) {
  if (process.env.NODE_ENV !== "production" || estado.papelConferido) return;
  const quem = (await c.query<{ u: string }>("SELECT current_user AS u")).rows[0]?.u;
  if (quem !== "erp_site") throw new Error("o site só lê o banco com o papel erp_site");
  estado.papelConferido = true;
}

async function ler(p: Pool): Promise<Vitrine> {
  const c = await p.connect();
  try {
    await conferirPapel(c);
    await c.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
    const fuso = (await c.query<{ fuso: string }>("SELECT fuso FROM vitrine_unidade")).rows[0]?.fuso ?? "America/Sao_Paulo";
    const categorias = await c.query<{ slug: string; nome: string; descricao: string | null; ordem: number; vendendo_agora: boolean; motivo_fora: string | null; volta_as: string | null }>(
      "SELECT slug, nome, descricao, ordem, vendendo_agora, motivo_fora, volta_as FROM vitrine_categoria ORDER BY ordem, nome",
    );
    const produtos = await c.query<{
      slug: string;
      categoria: string;
      nome: string;
      descricao: string | null;
      ordem: number;
      tem_foto: boolean;
      foto_versao: string | null;
      foto_largura: number | null;
      foto_altura: number | null;
      alergenicos: AlergenicosPublicos;
      ingredientes: string[];
      vegetariano: boolean | null;
      sem_gluten: boolean;
      sem_lactose: boolean;
      acabou: boolean;
    }>("SELECT * FROM vitrine_produto ORDER BY ordem, nome");
    const precos = await c.query<{ pagina: PaginaComPreco; produto: string; preco_centavos: number; a_partir_de: boolean }>("SELECT pagina, produto, preco_centavos, a_partir_de FROM vitrine_preco");
    const mais = await c.query<{ turno: Turno; posicao: number; produto: string }>("SELECT turno, posicao, produto FROM vitrine_mais_pedidos ORDER BY turno, posicao");
    const horarios = await c.query<{ dia: number; data: string | null; aberta: boolean; abre: string | null; ultimo_pedido: string | null; fecha: string | null; motivo: string | null }>(
      "SELECT dia, to_char(data, 'YYYY-MM-DD') AS data, aberta, abre, ultimo_pedido, fecha, motivo FROM vitrine_horario_unidade",
    );
    const janelas = await c.query<JanelaDaCategoria>("SELECT categoria, dia, to_char(data, 'YYYY-MM-DD') AS data, modo, inicio, fim FROM vitrine_horario_categoria");
    const almoco = await c.query<{ data: string; posicao: number; produto: string }>("SELECT data, posicao, produto FROM vitrine_almoco_dia ORDER BY data, posicao");
    const painel = await c.query<{ produto: string; posicao: number | null; escondido: boolean }>("SELECT produto, posicao, escondido FROM vitrine_site_produto_painel");
    await c.query("COMMIT");
    const porPagina: Vitrine["precos"] = { inicio: new Map(), cardapio: new Map(), produto: new Map() };
    for (const x of precos.rows) porPagina[x.pagina]?.set(x.produto, { centavos: Number(x.preco_centavos), aPartirDe: x.a_partir_de });
    const maisPedidos: Vitrine["maisPedidos"] = { manha: [], almoco: [], tarde: [], noite: [], fechado: [] };
    for (const x of mais.rows) maisPedidos[x.turno]?.push(x.produto);
    return {
      fuso,
      categorias: categorias.rows.map((x) => ({ slug: x.slug, nome: x.nome, descricao: x.descricao, ordem: x.ordem, vendendoAgora: x.vendendo_agora, motivoFora: x.motivo_fora, voltaAs: x.volta_as })),
      produtos: produtos.rows.map((x) => ({
        slug: x.slug,
        categoria: x.categoria,
        nome: x.nome,
        descricao: x.descricao,
        ordem: x.ordem,
        foto: x.tem_foto && x.foto_versao ? { versao: x.foto_versao, largura: x.foto_largura ?? 640, altura: x.foto_altura ?? 800 } : null,
        alergenicos: x.alergenicos,
        ingredientes: x.ingredientes,
        vegetariano: x.vegetariano,
        semGluten: x.sem_gluten,
        semLactose: x.sem_lactose,
        acabou: x.acabou,
      })),
      precos: porPagina,
      maisPedidos,
      horarios: horarios.rows.map((x) => ({ dia: x.dia, data: x.data, aberta: x.aberta, abre: x.abre, ultimoPedido: x.ultimo_pedido, fecha: x.fecha, motivo: x.motivo })),
      janelas: janelas.rows,
      almoco: almoco.rows.reduce<{ data: string; produtos: string[] }[]>((dias, x) => {
        const ultimo = dias.at(-1);
        if (ultimo?.data === x.data) ultimo.produtos.push(x.produto);
        else dias.push({ data: x.data, produtos: [x.produto] });
        return dias;
      }, []),
      painel: produtosDoPainel(painel.rows),
      lidaEm: Date.now(),
    };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/**
 * A vitrine de agora (até VITRINE_CACHE_SEGUNDOS de idade). Banco fora: a última leitura boa. Nunca
 * lida (banco fora desde que o site subiu, ou sem DATABASE_URL_SITE, como no build): nula.
 */
export async function lerVitrine(): Promise<Vitrine | null> {
  if (estado.ultima && Date.now() - estado.ultima.lidaEm < segundos() * 1000) return estado.ultima;
  const p = pools();
  if (!p) return estado.ultima;
  estado.lendo ??= ler(p.dados)
    .then((v) => (estado.ultima = v))
    .catch((e: unknown) => {
      // Uma linha no registro por minuto, sem a URL nem a senha.
      if (Date.now() - estado.erroEm > 60_000) {
        estado.erroEm = Date.now();
        console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem: "vitrine fora do ar; usando a última versão", erro: e instanceof Error ? e.message : String(e) }));
      }
      return estado.ultima;
    })
    .finally(() => (estado.lendo = null));
  return estado.lendo;
}

/**
 * A foto de um produto (WebP) na versão pedida. Fica na memória por produto e versão, até o teto de
 * bytes (sai a usada há mais tempo); a leitura do banco faz fila no pool de 1 conexão. Nula se o
 * produto não tiver foto ou a foto do banco já for outra. Banco fora: lança erro.
 */
export async function lerFoto(produto: string, versao: string): Promise<FotoGuardada | null> {
  const chave = `${produto}:${versao}`;
  const guardada = estado.fotos.get(chave);
  if (guardada) {
    // Volta para o fim da fila (usada agora).
    estado.fotos.delete(chave);
    estado.fotos.set(chave, guardada);
    return guardada;
  }
  const p = pools();
  if (!p) throw new Error("site sem banco (DATABASE_URL_SITE)");
  await conferirPapel(p.fotos);
  const r = await p.fotos.query<{ conteudo: Buffer; sha256: string }>("SELECT conteudo, sha256 FROM vitrine_foto WHERE produto = $1", [produto]);
  const f = r.rows[0];
  if (!f || f.sha256.slice(0, 16) !== versao) return null;
  const nova = { conteudo: f.conteudo, versao };
  if (f.conteudo.length <= TETO_DAS_FOTOS) {
    // Dois pedidos ao mesmo tempo da mesma foto: guarda uma vez e soma uma vez (revisor, E25.2).
    const antes = estado.fotos.get(chave);
    if (antes) estado.bytes -= antes.conteudo.length;
    estado.fotos.set(chave, nova);
    estado.bytes += f.conteudo.length;
    for (const [k, x] of estado.fotos) {
      if (estado.bytes <= TETO_DAS_FOTOS) break;
      estado.fotos.delete(k);
      estado.bytes -= x.conteudo.length;
    }
  }
  return nova;
}
