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

export type Vitrine = {
  fuso: string;
  categorias: CategoriaDaVitrine[];
  produtos: ProdutoDaVitrine[];
  /** Preço de cada produto, por página; só as páginas com a chave ligada têm entradas. */
  precos: Record<PaginaComPreco, Map<string, PrecoDaVitrine>>;
  maisPedidos: Record<Turno, string[]>;
  horarios: DiaDoHorario[];
  janelas: JanelaDaCategoria[];
  /** Quando foi lida (para o aviso de dados antigos, se o banco cair). */
  lidaEm: number;
};

const SEGUNDOS = Math.max(0, Number(process.env.VITRINE_CACHE_SEGUNDOS ?? 30) || 0);

// Guardado em globalThis: o Next pode carregar o módulo mais de uma vez no mesmo processo.
const g = globalThis as unknown as { __vitrine?: { pool: Pool | null; ultima: Vitrine | null; lendo: Promise<Vitrine | null> | null; erroEm: number } };
const estado = (g.__vitrine ??= { pool: null, ultima: null, lendo: null, erroEm: 0 });

function pool(): Pool | null {
  const url = process.env.DATABASE_URL_SITE;
  if (!url) return null;
  estado.pool ??= new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 3_000, statement_timeout: 5_000 });
  return estado.pool;
}

async function ler(p: Pool): Promise<Vitrine> {
  const c = await p.connect();
  try {
    // Em produção o site só lê com o papel próprio: com qualquer outro usuário, recusa (nunca o dono do banco).
    if (process.env.NODE_ENV === "production") {
      const quem = (await c.query<{ u: string }>("SELECT current_user AS u")).rows[0]?.u;
      if (quem !== "erp_site") throw new Error("o site só lê o banco com o papel erp_site");
    }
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
  if (estado.ultima && Date.now() - estado.ultima.lidaEm < SEGUNDOS * 1000) return estado.ultima;
  const p = pool();
  if (!p) return estado.ultima;
  estado.lendo ??= ler(p)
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

/** A foto de um produto (WebP), lida na hora (não fica na memória). Nula se não houver. */
export async function lerFoto(produto: string): Promise<{ conteudo: Buffer; versao: string } | null> {
  const p = pool();
  if (!p) return null;
  const r = await p.query<{ conteudo: Buffer; sha256: string }>("SELECT conteudo, sha256 FROM vitrine_foto WHERE produto = $1", [produto]);
  const f = r.rows[0];
  return f ? { conteudo: f.conteudo, versao: f.sha256.slice(0, 16) } : null;
}
