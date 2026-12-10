/**
 * Gestão → Conteúdo do site, o painel do site (E25.4, RC-07 §4, decisão 0052; migração 0069).
 *
 * Quem pode (matriz, decisão 0011): `site.editar` (sócios, administrador e gerente) grava rascunho, restaura uma versão,
 * vê a prévia, pede a publicação, cria página livre e envia foto. `site.publicar` (sócios e administrador) publica,
 * agenda, tira página livre do ar, cancela agendamento, devolve o pedido e tira o selo de provisório.
 *
 * Regras:
 * - Nada se apaga (RC-17): cada gravação é uma versão nova (1, 2, 3...), com autor e hora; "voltar para esta versão"
 *   grava uma versão nova igual à antiga. Tudo vai para a auditoria.
 * - Duas pessoas editando a mesma página: quem salva diz de qual versão partiu (`base`); se outra pessoa salvou depois,
 *   a gravação é recusada com o nome e a hora (nada se perde em silêncio).
 * - Publicar passa pela conferência (foto sem texto alternativo, link para página que não existe, campo vazio).
 * - O site só vê o que está no ar (visões vitrine_site_*); rascunho só pela prévia, com link secreto de 30 minutos.
 * - Fotos: o mesmo caminho da foto do produto (decisão 0022): conferida pelos bytes, refeita em WebP sem EXIF nem GPS,
 *   guardada no banco.
 */
import { createHash, randomBytes } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { ErroDeRegra } from "./erros";
import { decodificarFoto, refazerFoto } from "./fotos";
import { CARGOS, pode, type Cargo } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { lembrarDoGoogle } from "./site-google";
import {
  AGENDAR_ATE_DIAS,
  arrumarConteudo,
  conferirAntesDePublicar,
  conferirEnderecoNovo,
  fotosDoConteudo,
  linksInternosDoConteudo,
  MODELOS,
  mesmoConteudo,
  NOTA_MAX,
  PREVIA_MINUTOS,
  REGRA_DO_CODIGO_DA_FOTO,
  secoesDoModelo,
  secoesQueMudaram,
  jsonEstavel,
  temLetraDeControle,
  type ConteudoDe,
  type ConferenciaDoSite,
  type ConteudoQualquer,
  type Modelo,
  type SituacaoDaPagina,
} from "./site-cms-comum";

type Executor = Banco;

export type PaginaDoSiteNaLista = {
  chave: string;
  nome: string;
  modelo: Modelo;
  endereco: string | null;
  fixa: boolean;
  situacao: SituacaoDaPagina;
  /** A versão no ar e desde quando (nula: fora do ar). */
  noAr: { versao: number; desde: string } | null;
  /** A versão mais nova (pode ser o rascunho). */
  maisNova: { versao: number; por: string | null; em: string };
  temRascunho: boolean;
  esperando: boolean;
  agendada: { versao: number | null; acao: "publicar" | "tirar"; entraEm: string } | null;
  /** Quantas seções da versão mais nova são provisórias. */
  provisorias: number;
};

export type VersaoDoSite = {
  versao: number;
  por: string | null;
  em: string;
  nota: string | null;
  restauradaDe: number | null;
  /** Origem "arquivo": veio do conteudo.ts na migração 0069. */
  doArquivo: boolean;
};

export type PublicacaoDoSite = {
  id: number;
  versao: number | null;
  acao: "publicar" | "tirar";
  entraEm: string;
  por: string | null;
  em: string;
  cancelada: boolean;
  /** Já entrou (pela hora). */
  entrou: boolean;
};

export type PedidoDePublicacao = {
  id: number;
  versao: number;
  por: string;
  em: string;
  nota: string | null;
  situacao: "esperando" | "publicado" | "devolvido" | "substituido";
  devolvido: { por: string; em: string; motivo: string } | null;
};

export type FotoDaBiblioteca = {
  codigo: string;
  descricao: string;
  largura: number;
  altura: number;
  /** Veio com o site (arquivo em apps/site/public/fotos) ou foi enviada por alguém. */
  doSite: boolean;
  por: string | null;
  em: string;
};

export type PaginaDoSiteAberta = {
  pagina: { chave: string; nome: string; modelo: Modelo; endereco: string | null; fixa: boolean };
  /** A versão mais nova, com o conteúdo (é a que se edita). */
  atual: VersaoDoSite & { conteudo: ConteudoQualquer; provisorios: string[] };
  noAr: { versao: number; desde: string } | null;
  versoes: VersaoDoSite[];
  publicacoes: PublicacaoDoSite[];
  pedidos: PedidoDePublicacao[];
  /** As fotos da biblioteca que a versão mais nova usa (para as miniaturas). */
  fotos: FotoDaBiblioteca[];
  /** O cargo ativo publica (site.publicar). */
  podePublicar: boolean;
};

const ALVO = { tipo: "site_pagina" } as const;
const iso = (d: Date | string) => new Date(d).toISOString();

function erroDeDados(mensagens: string | string[]): never {
  throw new ErroDeRegra("dados_invalidos", Array.isArray(mensagens) ? mensagens.join(" ") : mensagens);
}

function objeto(dados: unknown): Record<string, unknown> {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) erroDeDados("Dados em formato inválido.");
  return dados as Record<string, unknown>;
}

const REGRA_DA_CHAVE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
function chaveDe(d: Record<string, unknown>): string {
  const c = d.chave;
  if (typeof c !== "string" || c.length > 70 || !REGRA_DA_CHAVE.test(c)) throw new ErroDeRegra("nao_encontrado", "Página não encontrada.");
  return c;
}
function numeroDe(v: unknown, nome = "versão"): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 2_000_000_000) erroDeDados(`Diga qual ${nome}.`);
  return v;
}
function notaDe(v: unknown, rotulo = "A nota"): string | null {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") erroDeDados(`${rotulo} precisa ser um texto.`);
  if (temLetraDeControle(v.replace(/\n/g, " "))) erroDeDados(`${rotulo} tem uma letra invisível ou de controle.`);
  const t = v.replace(/\s+/g, " ").trim();
  if (t.length > NOTA_MAX) erroDeDados(`${rotulo}: no máximo ${NOTA_MAX} letras.`);
  return t || null;
}

const JA_DEVOLVIDO = "Este pedido já foi devolvido (alguém devolveu agora há pouco).";
const JA_CANCELADO = "Este agendamento já foi cancelado (alguém cancelou agora há pouco).";

/** Trava a linha da página: pedidos, publicações e cancelamentos da mesma página entram em fila. */
async function travarPagina(trx: Executor, paginaId: number): Promise<void> {
  await sql`SELECT id FROM site_pagina WHERE id = ${paginaId} FOR UPDATE`.execute(trx);
}

/** A gravação que repete outra (chave única) vira a mensagem simples, nunca o erro técnico. */
async function semRepetir<T>(p: Promise<T>, mensagem: string): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") erroDeDados(mensagem);
    throw e;
  }
}

/** O site está em produção (ERP_AMBIENTE=producao): lá, versão com selo de provisório não vai ao ar. */
const emProducao = () => process.env.ERP_AMBIENTE === "producao";

/** Cargos que recebem o aviso de pedido de publicação: quem tem site.publicar. */
const CARGOS_QUE_PUBLICAM: readonly Cargo[] = CARGOS.filter((c) => pode(c, "site.publicar"));
/** Cargos de quem edita (o aviso da devolução vai para a pessoa, no cargo com que ela edita). */
const CARGOS_QUE_EDITAM: readonly Cargo[] = CARGOS.filter((c) => pode(c, "site.editar"));

type LinhaDaPagina = { id: number; chave: string; nome: string; modelo: Modelo; endereco: string | null; fixa: boolean };

async function paginaPelaChave(db: Executor, chave: string, travar = false): Promise<LinhaDaPagina> {
  const r = travar
    ? await sql<LinhaDaPagina>`SELECT id, chave, nome, modelo, endereco, fixa FROM site_pagina WHERE chave = ${chave} FOR UPDATE`.execute(db)
    : await sql<LinhaDaPagina>`SELECT id, chave, nome, modelo, endereco, fixa FROM site_pagina WHERE chave = ${chave}`.execute(db);
  const p = r.rows[0];
  if (!p) throw new ErroDeRegra("nao_encontrado", "Página não encontrada.");
  return p;
}

type LinhaDaVersao = { id: number; numero: number; conteudo: ConteudoQualquer; provisorios: string[]; feita_em: Date; por: string | null; nota: string | null; restaurada_de: number | null; origem: string };

async function versaoMaisNova(db: Executor, paginaId: number): Promise<LinhaDaVersao> {
  const r = await sql<LinhaDaVersao>`
    SELECT v.id, v.numero, v.conteudo, v.provisorios, v.feita_em, u.nome AS por, v.nota, v.restaurada_de, v.origem
    FROM site_versao v LEFT JOIN usuario u ON u.id = v.feita_por
    WHERE v.pagina_id = ${paginaId} ORDER BY v.numero DESC LIMIT 1`.execute(db);
  return r.rows[0]!;
}

async function versaoPeloNumero(db: Executor, paginaId: number, numero: number): Promise<LinhaDaVersao> {
  const r = await sql<LinhaDaVersao>`
    SELECT v.id, v.numero, v.conteudo, v.provisorios, v.feita_em, u.nome AS por, v.nota, v.restaurada_de, v.origem
    FROM site_versao v LEFT JOIN usuario u ON u.id = v.feita_por
    WHERE v.pagina_id = ${paginaId} AND v.numero = ${numero}`.execute(db);
  const v = r.rows[0];
  if (!v) throw new ErroDeRegra("nao_encontrado", `A versão ${numero} desta página não existe.`);
  return v;
}

async function unidadeDoSite(db: Executor): Promise<number> {
  const r = await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db);
  return r.rows[0]?.id ?? 1;
}

const resumoDaVersao = (v: LinhaDaVersao): VersaoDoSite => ({
  versao: v.numero,
  por: v.por,
  em: iso(v.feita_em),
  nota: v.nota,
  restauradaDe: v.restaurada_de,
  doArquivo: v.origem === "arquivo",
});

// ---------------------------------------------------------------------------------------------------------------
// Ler
// ---------------------------------------------------------------------------------------------------------------

export type CatalogoDoCardapio = {
  categorias: { slug: string; nome: string }[];
  /** `id`: o que o painel guarda (destaques e escondidos); `slug`: o endereço de agora no site. */
  produtos: { id: number; slug: string; nome: string; categoria: string }[];
};

/** As categorias e os produtos que o site mostra (pelo endereço de cada um), na ordem do cadastro. */
async function catalogoDoCardapio(db: Executor): Promise<CatalogoDoCardapio> {
  const categorias = await sql<{ slug: string; nome: string }>`SELECT slug, nome FROM site_categoria_publica ORDER BY ordem, nome`.execute(db);
  const produtos = await sql<{ id: number; slug: string; nome: string; categoria: string }>`
    SELECT p.id, p.slug, p.nome, c.slug AS categoria FROM site_produto_publico p JOIN site_categoria_publica c ON c.id = p.categoria_id
    ORDER BY c.ordem, c.nome, p.ordem, p.nome`.execute(db);
  return { categorias: categorias.rows, produtos: produtos.rows };
}

/** O cardápio para os campos de categoria e de produtos do painel (Cardápio no site: destaques, escondidos). */
export async function catalogoDoSite(db: Banco, ator: Ator | null): Promise<CatalogoDoCardapio> {
  await exigir(db, ator, "site.editar", ALVO);
  return catalogoDoCardapio(db);
}

/** As páginas do site com a situação de cada uma (lista da gestão). */
export async function listarPaginasDoSite(db: Banco, ator: Ator | null): Promise<PaginaDoSiteNaLista[]> {
  await exigir(db, ator, "site.editar", ALVO);
  const r = await sql<{
    chave: string;
    nome: string;
    modelo: Modelo;
    endereco: string | null;
    fixa: boolean;
    mais_nova: number;
    feita_em: Date;
    por: string | null;
    provisorias: number;
    no_ar: number | null;
    publicada_em: Date | null;
    ag_numero: number | null;
    ag_acao: "publicar" | "tirar" | null;
    ag_em: Date | null;
    esperando: boolean;
  }>`
    SELECT g.chave, g.nome, g.modelo, g.endereco, g.fixa,
      m.numero AS mais_nova, m.feita_em, u.nome AS por, cardinality(m.provisorios) AS provisorias,
      n.numero AS no_ar, n.publicada_em,
      ag.numero AS ag_numero, ag.acao AS ag_acao, ag.entra_em AS ag_em,
      EXISTS (
        SELECT 1 FROM site_pedido_publicacao pp JOIN site_versao pv ON pv.id = pp.versao_id
        WHERE pv.pagina_id = g.id
          AND NOT EXISTS (SELECT 1 FROM site_pedido_devolvido d WHERE d.pedido_id = pp.id)
          AND NOT EXISTS (
            SELECT 1 FROM site_pedido_publicacao mais JOIN site_versao mv ON mv.id = mais.versao_id
            WHERE mv.pagina_id = g.id AND mais.id > pp.id)
          AND NOT EXISTS (
            SELECT 1 FROM site_publicacao pub JOIN site_versao xv ON xv.id = pub.versao_id
            WHERE pub.pagina_id = g.id AND xv.numero >= pv.numero AND pub.feita_em >= pp.pedido_em
              AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = pub.id))
      ) AS esperando
    FROM site_pagina g
    CROSS JOIN LATERAL (SELECT * FROM site_versao v WHERE v.pagina_id = g.id ORDER BY v.numero DESC LIMIT 1) m
    LEFT JOIN usuario u ON u.id = m.feita_por
    LEFT JOIN site_versao_no_ar n ON n.pagina_id = g.id
    LEFT JOIN LATERAL (
      SELECT p.acao, p.entra_em, v.numero FROM site_publicacao p LEFT JOIN site_versao v ON v.id = p.versao_id
      WHERE p.pagina_id = g.id AND p.entra_em > now() AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id)
      ORDER BY p.entra_em, p.id LIMIT 1
    ) ag ON true
    ORDER BY g.fixa DESC, g.id`.execute(db);
  return r.rows.map((x) => {
    const temRascunho = x.no_ar === null ? true : x.mais_nova > x.no_ar;
    const agendada = x.ag_acao && x.ag_em ? { versao: x.ag_numero, acao: x.ag_acao, entraEm: iso(x.ag_em) } : null;
    const situacao: SituacaoDaPagina = x.esperando ? "esperando" : agendada ? "agendada" : x.no_ar === null ? "fora_do_ar" : temRascunho ? "rascunho" : "no_ar";
    return {
      chave: x.chave,
      nome: x.nome,
      modelo: x.modelo,
      endereco: x.endereco,
      fixa: x.fixa,
      situacao,
      noAr: x.no_ar !== null && x.publicada_em ? { versao: x.no_ar, desde: iso(x.publicada_em) } : null,
      maisNova: { versao: x.mais_nova, por: x.por, em: iso(x.feita_em) },
      temRascunho: x.no_ar !== null && temRascunho,
      esperando: x.esperando,
      agendada,
      provisorias: Number(x.provisorias),
    };
  });
}

async function fotosPorCodigo(db: Executor, codigos: readonly string[]): Promise<FotoDaBiblioteca[]> {
  if (!codigos.length) return [];
  const r = await sql<{ codigo: string; descricao: string; largura: number; altura: number; arquivo: string | null; por: string | null; enviada_em: Date }>`
    SELECT f.codigo, f.descricao, f.largura, f.altura, f.arquivo, u.nome AS por, f.enviada_em
    FROM site_foto f LEFT JOIN usuario u ON u.id = f.enviada_por
    WHERE f.codigo = ANY(${sql.val([...codigos])}::text[])`.execute(db);
  return r.rows.map((f) => ({ codigo: f.codigo, descricao: f.descricao, largura: f.largura, altura: f.altura, doSite: f.arquivo !== null, por: f.por, em: iso(f.enviada_em) }));
}

/** Uma página com a versão mais nova (para editar), o histórico, as publicações e os pedidos. */
export async function verPaginaDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<PaginaDoSiteAberta> {
  const quem = await exigir(db, ator, "site.editar", ALVO);
  const pagina = await paginaPelaChave(db, chaveDe(objeto(dados)));
  const atual = await versaoMaisNova(db, pagina.id);
  const versoes = await sql<LinhaDaVersao>`
    SELECT v.id, v.numero, '{}'::jsonb AS conteudo, v.provisorios, v.feita_em, u.nome AS por, v.nota, v.restaurada_de, v.origem
    FROM site_versao v LEFT JOIN usuario u ON u.id = v.feita_por
    WHERE v.pagina_id = ${pagina.id} ORDER BY v.numero DESC LIMIT 200`.execute(db);
  const noAr = (await sql<{ numero: number; publicada_em: Date }>`SELECT numero, publicada_em FROM site_versao_no_ar WHERE pagina_id = ${pagina.id}`.execute(db)).rows[0];
  const pubs = await sql<{ id: number; numero: number | null; acao: "publicar" | "tirar"; entra_em: Date; por: string | null; feita_em: Date; cancelada: boolean; entrou: boolean }>`
    SELECT p.id, v.numero, p.acao, p.entra_em, u.nome AS por, p.feita_em,
      EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id) AS cancelada,
      p.entra_em <= now() AS entrou
    FROM site_publicacao p LEFT JOIN site_versao v ON v.id = p.versao_id LEFT JOIN usuario u ON u.id = p.feita_por
    WHERE p.pagina_id = ${pagina.id} ORDER BY p.id DESC LIMIT 50`.execute(db);
  const pedidos = await sql<{
    id: number;
    numero: number;
    por: string;
    pedido_em: Date;
    nota: string | null;
    dev_por: string | null;
    dev_em: Date | null;
    motivo: string | null;
    publicado: boolean;
    substituido: boolean;
  }>`
    SELECT pp.id, pv.numero, u.nome AS por, pp.pedido_em, pp.nota,
      du.nome AS dev_por, d.em AS dev_em, d.motivo,
      EXISTS (
        SELECT 1 FROM site_publicacao pub JOIN site_versao xv ON xv.id = pub.versao_id
        WHERE pub.pagina_id = ${pagina.id} AND xv.numero >= pv.numero AND pub.feita_em >= pp.pedido_em
          AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = pub.id)) AS publicado,
      EXISTS (
        SELECT 1 FROM site_pedido_publicacao mais JOIN site_versao mv ON mv.id = mais.versao_id
        WHERE mv.pagina_id = ${pagina.id} AND mais.id > pp.id) AS substituido
    FROM site_pedido_publicacao pp
    JOIN site_versao pv ON pv.id = pp.versao_id
    JOIN usuario u ON u.id = pp.pedido_por
    LEFT JOIN site_pedido_devolvido d ON d.pedido_id = pp.id
    LEFT JOIN usuario du ON du.id = d.por
    WHERE pv.pagina_id = ${pagina.id}
    ORDER BY pp.id DESC LIMIT 20`.execute(db);
  return {
    pagina: { chave: pagina.chave, nome: pagina.nome, modelo: pagina.modelo, endereco: pagina.endereco, fixa: pagina.fixa },
    atual: { ...resumoDaVersao(atual), conteudo: atual.conteudo, provisorios: atual.provisorios },
    noAr: noAr ? { versao: noAr.numero, desde: iso(noAr.publicada_em) } : null,
    versoes: versoes.rows.map(resumoDaVersao),
    publicacoes: pubs.rows.map((p) => ({ id: p.id, versao: p.numero, acao: p.acao, entraEm: iso(p.entra_em), por: p.por, em: iso(p.feita_em), cancelada: p.cancelada, entrou: p.entrou })),
    pedidos: pedidos.rows.map((p) => ({
      id: p.id,
      versao: p.numero,
      por: p.por,
      em: iso(p.pedido_em),
      nota: p.nota,
      situacao: p.dev_em ? "devolvido" : p.publicado ? "publicado" : p.substituido ? "substituido" : "esperando",
      devolvido: p.dev_em && p.dev_por && p.motivo ? { por: p.dev_por, em: iso(p.dev_em), motivo: p.motivo } : null,
    })),
    fotos: await fotosPorCodigo(db, fotosDoConteudo(pagina.modelo, atual.conteudo)),
    podePublicar: pode(quem.cargoAtivo, "site.publicar"),
  };
}

/** O conteúdo de uma versão antiga (para comparar ou restaurar). */
export async function verVersaoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<VersaoDoSite & { conteudo: ConteudoQualquer; provisorios: string[]; fotos: FotoDaBiblioteca[] }> {
  await exigir(db, ator, "site.editar", ALVO);
  const d = objeto(dados);
  const pagina = await paginaPelaChave(db, chaveDe(d));
  const v = await versaoPeloNumero(db, pagina.id, numeroDe(d.versao));
  return { ...resumoDaVersao(v), conteudo: v.conteudo, provisorios: v.provisorios, fotos: await fotosPorCodigo(db, fotosDoConteudo(pagina.modelo, v.conteudo)) };
}

// ---------------------------------------------------------------------------------------------------------------
// Gravar uma versão (rascunho e restauração)
// ---------------------------------------------------------------------------------------------------------------

/** Confere que a pessoa partiu da versão mais nova; senão, diz quem salvou depois e quando. */
async function conferirBase(db: Executor, pagina: LinhaDaPagina, base: number): Promise<LinhaDaVersao> {
  const atual = await versaoMaisNova(db, pagina.id);
  if (atual.numero !== base) {
    const hora = (await sql<{ h: string }>`SELECT to_char(${atual.feita_em}::timestamptz AT TIME ZONE coalesce((SELECT fuso_horario FROM site_unidade), 'America/Sao_Paulo'), 'DD/MM "às" HH24:MI') AS h`.execute(db)).rows[0]!.h;
    throw new ErroDeRegra(
      "conflito",
      `${atual.por ?? "O sistema"} salvou a versão ${atual.numero} desta página em ${hora}, depois da versão que você abriu (${base}). Sua mudança não foi salva. Abra a página de novo para ver a versão nova e refaça a sua mudança.`,
    );
  }
  return atual;
}

/** Grava a versão nova (e as fotos que ela usa). As fotos precisam estar na biblioteca. */
async function gravarVersao(
  trx: Executor,
  quem: Ator,
  pagina: LinhaDaPagina,
  numero: number,
  conteudo: ConteudoQualquer,
  provisorios: string[],
  extra: { nota: string | null; restauradaDe: number | null },
): Promise<number> {
  const codigos = fotosDoConteudo(pagina.modelo, conteudo);
  const fotos = codigos.length
    ? (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM site_foto WHERE codigo = ANY(${sql.val(codigos)}::text[])`.execute(trx)).rows
    : [];
  if (fotos.length !== codigos.length) erroDeDados("Uma das fotos escolhidas não está na biblioteca. Escolha a foto de novo.");
  const v = await sql<{ id: number }>`
    INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem, feita_por, restaurada_de, nota)
    VALUES (${pagina.id}, ${numero}, ${JSON.stringify(conteudo)}::jsonb, ${sql.val(provisorios)}::text[], 'pessoa', ${quem.usuarioId}, ${extra.restauradaDe}, ${extra.nota})
    RETURNING id`.execute(trx);
  const versaoId = v.rows[0]!.id;
  for (const f of fotos) await sql`INSERT INTO site_versao_foto (versao_id, foto_id) VALUES (${versaoId}, ${f.id})`.execute(trx);
  return versaoId;
}

function provisoriosDe(modelo: Modelo, v: unknown): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) erroDeDados("Diga quais partes são provisórias.");
  const validas = new Set(secoesDoModelo(modelo).map((s) => s.chave));
  const lista = [...new Set(v as string[])];
  if (lista.some((x) => !validas.has(x))) erroDeDados("Parte provisória desconhecida.");
  return secoesDoModelo(modelo).map((s) => s.chave).filter((c) => lista.includes(c));
}

/**
 * Salva o rascunho: uma versão nova da página. `base` é a versão de onde a pessoa partiu (conflito se outra pessoa
 * salvou depois). Pode faltar coisa (campo vazio, foto sem escolher): a conferência de publicar barra. Tirar o selo
 * "provisório" de uma parte só com site.publicar (quem confirma o texto é quem publica).
 */
export async function salvarRascunhoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ versao: number }> {
  const quem = await exigir(db, ator, "site.editar", ALVO);
  const d = objeto(dados);
  const chave = chaveDe(d);
  const base = numeroDe(d.base, "versão de partida");
  const nota = notaDe(d.nota);
  return db.transaction().execute(async (trx) => {
    const pagina = await paginaPelaChave(trx, chave, true);
    const r = arrumarConteudo(pagina.modelo, d.conteudo, { rascunho: true });
    if (!r.ok) erroDeDados(r.erros);
    const provisorios = provisoriosDe(pagina.modelo, d.provisorios ?? []);
    const anterior = await conferirBase(trx, pagina, base);
    const tirados = anterior.provisorios.filter((p) => !provisorios.includes(p));
    if (tirados.length && !pode(quem.cargoAtivo, "site.publicar")) {
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.publicar", resultado: "recusado", alvoTipo: ALVO.tipo, alvoId: chave, detalhes: { motivo: "tirar_provisorio", tirados }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", "Só quem publica (sócios e administrador) tira o selo de provisório de um texto.");
    }
    if (mesmoConteudo(r.conteudo, anterior.conteudo) && mesmoConteudo(provisorios, anterior.provisorios))
      erroDeDados("Nada mudou desde a versão " + anterior.numero + ".");
    const numero = anterior.numero + 1;
    await gravarVersao(trx, quem, pagina, numero, r.conteudo, provisorios, { nota, restauradaDe: null });
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "site.editar",
      resultado: "permitido",
      alvoTipo: ALVO.tipo,
      alvoId: chave,
      detalhes: { operacao: "salvar_rascunho", versao: numero, mudou: secoesQueMudaram(pagina.modelo, anterior.conteudo, r.conteudo), tirouProvisorio: tirados },
      ip: quem.ip,
    });
    return { versao: numero };
  });
}

/** "Voltar para esta versão": grava uma versão nova igual à escolhida (o histórico fica inteiro). Depois, publicar. */
export async function restaurarVersaoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ versao: number }> {
  const quem = await exigir(db, ator, "site.editar", ALVO);
  const d = objeto(dados);
  const chave = chaveDe(d);
  const base = numeroDe(d.base, "versão de partida");
  const alvo = numeroDe(d.versao);
  return db.transaction().execute(async (trx) => {
    const pagina = await paginaPelaChave(trx, chave, true);
    const anterior = await conferirBase(trx, pagina, base);
    if (alvo === anterior.numero) erroDeDados("Esta já é a versão mais nova.");
    const antiga = await versaoPeloNumero(trx, pagina.id, alvo);
    // Restaurar uma versão que tinha selo de provisório volta o selo (quem edita pode pôr o selo; só não pode tirar).
    const tirados = anterior.provisorios.filter((p) => !antiga.provisorios.includes(p));
    if (tirados.length && !pode(quem.cargoAtivo, "site.publicar")) {
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.publicar", resultado: "recusado", alvoTipo: ALVO.tipo, alvoId: chave, detalhes: { motivo: "tirar_provisorio", tirados, restaurar: alvo }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", "A versão escolhida não tem o selo de provisório que a atual tem. Só quem publica tira o selo: peça a um sócio ou ao administrador.");
    }
    const numero = anterior.numero + 1;
    await gravarVersao(trx, quem, pagina, numero, antiga.conteudo, antiga.provisorios, { nota: `Volta para a versão ${alvo}.`, restauradaDe: alvo });
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.editar", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: chave, detalhes: { operacao: "restaurar", de: alvo, versao: numero }, ip: quem.ip });
    return { versao: numero };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Conferir, pedir, publicar, agendar, tirar do ar
// ---------------------------------------------------------------------------------------------------------------

async function conferirVersao(db: Executor, pagina: LinhaDaPagina, v: LinhaDaVersao): Promise<ConferenciaDoSite & { mudou: string[] }> {
  const completo = arrumarConteudo(pagina.modelo, v.conteudo);
  // Páginas que podem receber link: as fixas, a própria e as livres no ar (menos as que têm saída do ar agendada).
  const enderecos = await sql<{ endereco: string }>`
    SELECT g.endereco FROM site_pagina g
    WHERE g.endereco IS NOT NULL AND (g.fixa OR g.id = ${pagina.id} OR (
      EXISTS (SELECT 1 FROM site_versao_no_ar n WHERE n.pagina_id = g.id)
      AND NOT EXISTS (
        SELECT 1 FROM site_publicacao t WHERE t.pagina_id = g.id AND t.acao = 'tirar' AND t.entra_em > now()
          AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = t.id))))`.execute(db);
  const codigos = fotosDoConteudo(pagina.modelo, v.conteudo);
  const naBiblioteca = codigos.length ? (await sql<{ codigo: string }>`SELECT codigo FROM site_foto WHERE codigo = ANY(${sql.val(codigos)}::text[])`.execute(db)).rows.map((x) => x.codigo) : [];
  const catalogo = await catalogoDoCardapio(db);
  const c = conferirAntesDePublicar(pagina.modelo, v.conteudo, {
    enderecosNoAr: new Set(enderecos.rows.map((x) => x.endereco)),
    fotosDaBiblioteca: new Set(naBiblioteca),
    provisorios: v.provisorios,
    cardapio: {
      categorias: new Set(catalogo.categorias.map((x) => x.slug)),
      produtos: new Set(catalogo.produtos.map((x) => x.id)),
      nomes: new Map((await sql<{ id: number; nome: string }>`SELECT id, nome FROM produto`.execute(db)).rows.map((x) => [x.id, x.nome])),
    },
  });
  const noAr = (await sql<{ conteudo: ConteudoQualquer }>`SELECT conteudo FROM site_versao_no_ar WHERE pagina_id = ${pagina.id}`.execute(db)).rows[0];
  // Agendamento que ainda vai entrar: ele passa a valer depois desta publicação (vale o que entra por último).
  const agendadas = await sql<{ numero: number | null; acao: string; quando: string }>`
    SELECT v.numero, p.acao, to_char(p.entra_em AT TIME ZONE coalesce((SELECT fuso_horario FROM site_unidade), 'America/Sao_Paulo'), 'DD/MM "às" HH24:MI') AS quando
    FROM site_publicacao p LEFT JOIN site_versao v ON v.id = p.versao_id
    WHERE p.pagina_id = ${pagina.id} AND p.entra_em > now() AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id)
    ORDER BY p.entra_em`.execute(db);
  const avisosDoAgendamento = agendadas.rows.map((a) =>
    a.acao === "tirar"
      ? `Há uma saída do ar agendada para ${a.quando}: ela vale depois desta publicação (cancele no histórico se não quiser mais).`
      : `A versão ${a.numero} está agendada para ${a.quando}: quando entrar, ela passa a valer no lugar desta (cancele no histórico se não quiser mais).`,
  );
  // Em produção, o selo de provisório impede (texto a confirmar não vai ao ar); fora dela, só avisa.
  const provisoriasImpedem = emProducao() && v.provisorios.length > 0;
  const nomesProvisorios = secoesDoModelo(pagina.modelo).filter((x) => v.provisorios.includes(x.chave)).map((x) => x.rotulo);
  return {
    bloqueios: [
      ...(completo.ok ? [] : completo.erros),
      ...c.bloqueios,
      ...(provisoriasImpedem ? [`Partes provisórias (${nomesProvisorios.join(", ")}): no site em produção não vai texto a confirmar. Confirme o texto com o responsável e tire o selo antes de publicar.`] : []),
    ],
    avisos: [...c.avisos.filter((a) => !(provisoriasImpedem && a.startsWith("Partes ainda provisórias"))), ...avisosDoAgendamento],
    mudou: secoesQueMudaram(pagina.modelo, noAr?.conteudo ?? null, v.conteudo),
  };
}

/** A conferência de uma versão antes de publicar e o que muda no site (quem edita também vê, antes de pedir). */
export async function conferirVersaoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<ConferenciaDoSite & { mudou: string[] }> {
  await exigir(db, ator, "site.editar", ALVO);
  const d = objeto(dados);
  const pagina = await paginaPelaChave(db, chaveDe(d));
  return conferirVersao(db, pagina, await versaoPeloNumero(db, pagina.id, numeroDe(d.versao)));
}

/** Quem edita pede a publicação de uma versão: aviso no sino de quem publica. Pedir de novo a mesma versão não repete. */
export async function pedirPublicacaoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ pedido: number }> {
  const quem = await exigir(db, ator, "site.editar", ALVO);
  const d = objeto(dados);
  const chave = chaveDe(d);
  const numero = numeroDe(d.versao);
  const nota = notaDe(d.nota);
  return db.transaction().execute(async (trx) => {
    const pagina = await paginaPelaChave(trx, chave, true);
    const v = await versaoPeloNumero(trx, pagina.id, numero);
    const noAr = (await sql<{ numero: number }>`SELECT numero FROM site_versao_no_ar WHERE pagina_id = ${pagina.id}`.execute(trx)).rows[0];
    if (noAr?.numero === numero) erroDeDados("Esta versão já está no ar.");
    const conf = await conferirVersao(trx, pagina, v);
    if (conf.bloqueios.length) erroDeDados(["Antes de pedir, acerte:", ...conf.bloqueios.slice(0, 8)]);
    const ja = (await sql<{ id: number }>`
      SELECT pp.id FROM site_pedido_publicacao pp
      WHERE pp.versao_id = ${v.id} AND NOT EXISTS (SELECT 1 FROM site_pedido_devolvido x WHERE x.pedido_id = pp.id)
      ORDER BY pp.id DESC LIMIT 1`.execute(trx)).rows[0];
    if (ja) return { pedido: ja.id };
    const id = (await sql<{ id: number }>`INSERT INTO site_pedido_publicacao (versao_id, pedido_por, nota) VALUES (${v.id}, ${quem.usuarioId}, ${nota}) RETURNING id`.execute(trx)).rows[0]!.id;
    await criarAlerta(trx, {
      unidadeId: await unidadeDoSite(trx),
      paraCargos: CARGOS_QUE_PUBLICAM,
      tipo: "site.pedido_publicacao",
      texto: `${quem.nome} pediu para publicar a página ${pagina.nome} do site (versão ${numero}). Veja em Gestão, Conteúdo do site.`,
      prioridade: "normal",
      dados: { chave, versao: numero },
    });
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.editar", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: chave, detalhes: { operacao: "pedir_publicacao", versao: numero, pedido: id }, ip: quem.ip });
    return { pedido: id };
  });
}

/** Quem publica devolve o pedido com o motivo: aviso no sino de quem pediu. */
export async function devolverPedidoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ ok: true }> {
  const quem = await exigir(db, ator, "site.publicar", ALVO);
  const d = objeto(dados);
  const pedidoId = numeroDe(d.pedido, "pedido");
  const motivo = notaDe(d.motivo, "O motivo");
  if (!motivo || motivo.length < 3) erroDeDados("Diga o motivo da devolução (pelo menos 3 letras).");
  return db.transaction().execute(async (trx) => {
    const achado = (await sql<{ pagina_id: number }>`
      SELECT v.pagina_id FROM site_pedido_publicacao pp JOIN site_versao v ON v.id = pp.versao_id WHERE pp.id = ${pedidoId}`.execute(trx)).rows[0];
    if (!achado) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    // A trava da página põe em fila quem devolve e quem publica; a leitura de depois da trava já vê o que o outro gravou.
    await travarPagina(trx, achado.pagina_id);
    const p = (await sql<{ id: number; pedido_por: number; chave: string; nome: string; numero: number; devolvido: boolean; publicado: boolean; substituido: boolean }>`
      SELECT pp.id, pp.pedido_por, g.chave, g.nome, v.numero,
        EXISTS (SELECT 1 FROM site_pedido_devolvido x WHERE x.pedido_id = pp.id) AS devolvido,
        EXISTS (
          SELECT 1 FROM site_publicacao pub JOIN site_versao xv ON xv.id = pub.versao_id
          WHERE pub.pagina_id = g.id AND xv.numero >= v.numero AND pub.feita_em >= pp.pedido_em
            AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = pub.id)) AS publicado,
        EXISTS (
          SELECT 1 FROM site_pedido_publicacao mais JOIN site_versao mv ON mv.id = mais.versao_id
          WHERE mv.pagina_id = g.id AND mais.id > pp.id) AS substituido
      FROM site_pedido_publicacao pp JOIN site_versao v ON v.id = pp.versao_id JOIN site_pagina g ON g.id = v.pagina_id
      WHERE pp.id = ${pedidoId}`.execute(trx)).rows[0]!;
    if (p.devolvido) erroDeDados(JA_DEVOLVIDO);
    if (p.publicado) erroDeDados("Este pedido já foi publicado: não dá para devolver. Para voltar atrás, publique outra versão.");
    if (p.substituido) erroDeDados("Há um pedido mais novo desta página: devolva o mais novo.");
    await semRepetir(sql`INSERT INTO site_pedido_devolvido (pedido_id, por, motivo) VALUES (${p.id}, ${quem.usuarioId}, ${motivo})`.execute(trx), JA_DEVOLVIDO);
    await criarAlerta(trx, {
      unidadeId: await unidadeDoSite(trx),
      paraCargos: CARGOS_QUE_EDITAM,
      paraUsuarioId: p.pedido_por,
      tipo: "site.pedido_devolvido",
      texto: `${quem.nome} devolveu o seu pedido de publicar a página ${p.nome} do site (versão ${p.numero}): ${motivo}`,
      prioridade: "normal",
      dados: { chave: p.chave, versao: p.numero },
    });
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.publicar", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: p.chave, detalhes: { operacao: "devolver", pedido: p.id, motivo }, ip: quem.ip });
    return { ok: true as const };
  });
}

/**
 * Quando entra: vazio = agora. `entraEmLocal` ("2026-12-24T18:00", o que a pessoa digitou) vale no FUSO DA UNIDADE
 * (Juiz de Fora), nunca no do aparelho; `entraEm` é um instante completo (ISO, com fuso). De 1 minuto a 180 dias à frente.
 */
async function quandoEntra(db: Executor, d: Record<string, unknown>): Promise<Date | null> {
  let t: Date;
  if (d.entraEmLocal !== undefined && d.entraEmLocal !== null && d.entraEmLocal !== "") {
    const local = d.entraEmLocal;
    if (typeof local !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) erroDeDados("Data e hora de publicar inválidas.");
    // Data que não existe (31/02, 25:00) volta diferente do que foi digitado: recusada.
    const r = await sql<{ t: Date | null }>`
      SELECT CASE WHEN to_char(to_timestamp(${local}, 'YYYY-MM-DD"T"HH24:MI'), 'YYYY-MM-DD"T"HH24:MI') = ${local}
        THEN to_timestamp(${local}, 'YYYY-MM-DD"T"HH24:MI')::timestamp AT TIME ZONE coalesce((SELECT fuso_horario FROM site_unidade), 'America/Sao_Paulo')
        END AS t`.execute(db).catch(() => ({ rows: [{ t: null }] }));
    if (!r.rows[0]?.t) erroDeDados("Data e hora de publicar inválidas.");
    t = new Date(r.rows[0]!.t!);
  } else {
    const v = d.entraEm;
    if (v === undefined || v === null || v === "") return null;
    if (typeof v !== "string" || v.length > 40) erroDeDados("Data e hora de publicar inválidas.");
    t = new Date(v);
  }
  if (Number.isNaN(t.getTime())) erroDeDados("Data e hora de publicar inválidas.");
  const agora = Date.now();
  if (t.getTime() < agora + 60_000) erroDeDados("Para agendar, escolha uma hora pelo menos 1 minuto à frente (ou publique agora).");
  if (t.getTime() > agora + AGENDAR_ATE_DIAS * 86_400_000) erroDeDados(`Dá para agendar até ${AGENDAR_ATE_DIAS} dias à frente.`);
  return t;
}

/**
 * S4: o lembrete "atualize também no Google" de uma publicação dos Dados da casa que já está no ar, se ela mudou o nome,
 * o endereço ou os contatos em relação ao que estava no ar logo antes dela. Uma vez só por publicação (trava e marca
 * `dados.publicacao` no alerta).
 */
async function lembrarDaPublicacao(trx: Executor, publicacaoId: number): Promise<boolean> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('site.google'), ${publicacaoId})`.execute(trx);
  const ja = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'site.google' AND dados ->> 'publicacao' = ${String(publicacaoId)}`.execute(trx);
  if (ja.rows[0]!.n > 0) return false;
  const r = await sql<{ novo: ConteudoDe<"geral">; velho: ConteudoDe<"geral"> | null }>`
    SELECT v.conteudo AS novo,
      (SELECT av.conteudo FROM site_publicacao a JOIN site_versao av ON av.id = a.versao_id
       WHERE a.pagina_id = p.pagina_id AND a.acao = 'publicar' AND (a.entra_em, a.id) < (p.entra_em, p.id)
         AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = a.id)
       ORDER BY a.entra_em DESC, a.id DESC LIMIT 1) AS velho
    FROM site_publicacao p JOIN site_versao v ON v.id = p.versao_id JOIN site_pagina g ON g.id = p.pagina_id
    WHERE p.id = ${publicacaoId} AND g.chave = 'geral' AND p.acao = 'publicar'`.execute(trx);
  const x = r.rows[0];
  if (!x) return false;
  const daCasa = (g: ConteudoDe<"geral"> | null) => (g ? jsonEstavel([g.nome, g.endereco, g.whatsapp, g.email]) : "");
  if (daCasa(x.novo) === daCasa(x.velho)) return false;
  const e = x.novo.endereco;
  await lembrarDoGoogle(
    trx as Banco,
    await unidadeDoSite(trx),
    `Dados da casa no site: ${x.novo.nome}; ${e.rua}, ${e.bairro}, ${e.cidade} (${e.estado}), CEP ${e.cep}; WhatsApp ${x.novo.whatsapp.texto}; ${x.novo.email}.`,
    { publicacao: publicacaoId },
  );
  return true;
}

/**
 * Worker (a cada minuto): os Dados da casa agendados que entraram no ar desde a última volta (até 7 dias atrás) ganham o
 * lembrete do Google agora. Cancelado antes de entrar não entra (e não lembra). Devolve quantos lembretes saíram.
 */
export async function lembrarDoGoogleDasAgendadas(db: Banco): Promise<number> {
  const entraram = await sql<{ id: number }>`
    SELECT p.id FROM site_publicacao p JOIN site_pagina g ON g.id = p.pagina_id AND g.chave = 'geral'
    WHERE p.acao = 'publicar' AND p.origem = 'pessoa' AND p.entra_em <= clock_timestamp() AND p.entra_em > p.feita_em + interval '30 seconds'
      AND p.entra_em >= clock_timestamp() - interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'site.google' AND a.dados ->> 'publicacao' = p.id::text)
    ORDER BY p.entra_em, p.id`.execute(db);
  let n = 0;
  for (const x of entraram.rows) if (await db.transaction().execute((trx) => lembrarDaPublicacao(trx, x.id))) n++;
  return n;
}

/** Publica uma versão agora ou agenda. Passa pela conferência (o que bloqueia, bloqueia). */
export async function publicarVersaoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ publicacao: number; entraEm: string }> {
  const quem = await exigir(db, ator, "site.publicar", ALVO);
  const d = objeto(dados);
  const chave = chaveDe(d);
  const numero = numeroDe(d.versao);
  const entra = await quandoEntra(db, d);
  return db.transaction().execute(async (trx) => {
    const pagina = await paginaPelaChave(trx, chave, true);
    const v = await versaoPeloNumero(trx, pagina.id, numero);
    const noAr = (await sql<{ numero: number }>`SELECT numero FROM site_versao_no_ar WHERE pagina_id = ${pagina.id}`.execute(trx)).rows[0];
    if (!entra && noAr?.numero === numero) erroDeDados("Esta versão já está no ar.");
    const conf = await conferirVersao(trx, pagina, v);
    if (conf.bloqueios.length) erroDeDados(["Não dá para publicar ainda:", ...conf.bloqueios.slice(0, 8)]);
    const r = (await sql<{ id: number; entra_em: Date }>`
      INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem, feita_por)
      VALUES (${pagina.id}, ${v.id}, 'publicar', coalesce(${entra}::timestamptz, clock_timestamp()), 'pessoa', ${quem.usuarioId})
      RETURNING id, entra_em`.execute(trx)).rows[0]!;
    // S4 (decisão 0054): nome, endereço ou contatos da casa mudaram no site; no Google, a mão. Publicado agora: o
    // lembrete sai agora. Agendado: sai quando entrar no ar (lembrarDoGoogleDasAgendadas, no worker); cancelado, nunca.
    if (pagina.chave === "geral" && !entra) await lembrarDaPublicacao(trx, r.id);
    // Quem pediu fica sabendo (pedido desta versão ou de uma mais velha, ainda esperando).
    const pedintes = await sql<{ pedido_por: number }>`
      SELECT DISTINCT pp.pedido_por FROM site_pedido_publicacao pp JOIN site_versao pv ON pv.id = pp.versao_id
      WHERE pv.pagina_id = ${pagina.id} AND pv.numero <= ${numero} AND pp.pedido_por <> ${quem.usuarioId}
        AND NOT EXISTS (SELECT 1 FROM site_pedido_devolvido x WHERE x.pedido_id = pp.id)
        AND NOT EXISTS (
          SELECT 1 FROM site_publicacao pub JOIN site_versao xv ON xv.id = pub.versao_id
          WHERE pub.pagina_id = ${pagina.id} AND pub.id <> ${r.id} AND xv.numero >= pv.numero AND pub.feita_em >= pp.pedido_em
            AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = pub.id))`.execute(trx);
    for (const p of pedintes.rows)
      await criarAlerta(trx, {
        unidadeId: await unidadeDoSite(trx),
        paraCargos: CARGOS_QUE_EDITAM,
        paraUsuarioId: p.pedido_por,
        tipo: "site.publicada",
        texto: entra
          ? `${quem.nome} agendou a página ${pagina.nome} do site (versão ${numero}) para entrar no ar sozinha.`
          : `${quem.nome} publicou a página ${pagina.nome} do site (versão ${numero}). Já está no ar.`,
        prioridade: "informativo",
        dados: { chave, versao: numero },
      });
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "site.publicar",
      resultado: "permitido",
      alvoTipo: ALVO.tipo,
      alvoId: chave,
      detalhes: { operacao: entra ? "agendar" : "publicar", versao: numero, publicacao: r.id, entraEm: iso(r.entra_em), mudou: conf.mudou, provisorios: v.provisorios },
      ip: quem.ip,
    });
    return { publicacao: r.id, entraEm: iso(r.entra_em) };
  });
}

/** Tira uma página livre do ar (agora ou agendado). As fixas não saem: são o desenho do site. */
export async function tirarPaginaDoSiteDoAr(db: Banco, ator: Ator | null, dados: unknown): Promise<{ publicacao: number; entraEm: string }> {
  const quem = await exigir(db, ator, "site.publicar", ALVO);
  const d = objeto(dados);
  const chave = chaveDe(d);
  const entra = await quandoEntra(db, d);
  return db.transaction().execute(async (trx) => {
    const pagina = await paginaPelaChave(trx, chave, true);
    if (pagina.fixa) erroDeDados("Esta página faz parte do desenho do site e não sai do ar. Mude o conteúdo dela.");
    const noAr = (await sql<{ numero: number }>`SELECT numero FROM site_versao_no_ar WHERE pagina_id = ${pagina.id}`.execute(trx)).rows[0];
    if (!noAr && !entra) erroDeDados("Esta página já está fora do ar.");
    // Link que ficaria quebrado: das páginas no ar (o menu está nos Dados da casa) e das versões agendadas que vão entrar.
    const outras = await sql<{ nome: string; modelo: Modelo; conteudo: ConteudoQualquer; agendada: boolean }>`
      SELECT g.nome, g.modelo, n.conteudo, false AS agendada FROM site_versao_no_ar n JOIN site_pagina g ON g.id = n.pagina_id WHERE n.pagina_id <> ${pagina.id}
      UNION ALL
      SELECT g.nome, g.modelo, v.conteudo, true FROM site_publicacao p JOIN site_versao v ON v.id = p.versao_id JOIN site_pagina g ON g.id = p.pagina_id
      WHERE p.acao = 'publicar' AND p.entra_em > now() AND p.pagina_id <> ${pagina.id}
        AND NOT EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id)`.execute(trx);
    const apontam = [
      ...new Set(outras.rows.filter((o) => linksInternosDoConteudo(o.modelo, o.conteudo).some((l) => l.caminho === pagina.endereco)).map((o) => (o.agendada ? `${o.nome} (versão agendada)` : o.nome))),
    ];
    if (apontam.length)
      erroDeDados(`Ainda há links para ${pagina.endereco} em: ${apontam.join(", ")}. Tire os links (o menu fica em Dados da casa, menu e rodapé), publique e depois tire esta página do ar.`);
    const r = (await sql<{ id: number; entra_em: Date }>`
      INSERT INTO site_publicacao (pagina_id, acao, entra_em, origem, feita_por)
      VALUES (${pagina.id}, 'tirar', coalesce(${entra}::timestamptz, clock_timestamp()), 'pessoa', ${quem.usuarioId})
      RETURNING id, entra_em`.execute(trx)).rows[0]!;
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.publicar", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: chave, detalhes: { operacao: "tirar_do_ar", publicacao: r.id, entraEm: iso(r.entra_em) }, ip: quem.ip });
    return { publicacao: r.id, entraEm: iso(r.entra_em) };
  });
}

/** Cancela um agendamento que ainda não entrou no ar (fica no histórico, marcado como cancelado). */
export async function cancelarAgendamentoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ ok: true }> {
  const quem = await exigir(db, ator, "site.publicar", ALVO);
  const d = objeto(dados);
  const id = numeroDe(d.publicacao, "publicação");
  return db.transaction().execute(async (trx) => {
    const achado = (await sql<{ pagina_id: number }>`SELECT pagina_id FROM site_publicacao WHERE id = ${id}`.execute(trx)).rows[0];
    if (!achado) throw new ErroDeRegra("nao_encontrado", "Agendamento não encontrado.");
    // Trava a página e só depois lê: dois cancelamentos ao mesmo tempo, o segundo vê o primeiro (mensagem simples).
    await travarPagina(trx, achado.pagina_id);
    const p = (await sql<{ id: number; chave: string; futura: boolean; cancelada: boolean }>`
      SELECT p.id, g.chave, p.entra_em > now() AS futura,
        EXISTS (SELECT 1 FROM site_publicacao_cancelada c WHERE c.publicacao_id = p.id) AS cancelada
      FROM site_publicacao p JOIN site_pagina g ON g.id = p.pagina_id WHERE p.id = ${id}`.execute(trx)).rows[0]!;
    if (p.cancelada) erroDeDados(JA_CANCELADO);
    if (!p.futura) erroDeDados("Esta publicação já entrou no ar. Para voltar atrás, publique outra versão.");
    await semRepetir(sql`INSERT INTO site_publicacao_cancelada (publicacao_id, por) VALUES (${p.id}, ${quem.usuarioId})`.execute(trx), JA_CANCELADO);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.publicar", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: p.chave, detalhes: { operacao: "cancelar_agendamento", publicacao: p.id }, ip: quem.ip });
    return { ok: true as const };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Página livre e prévia
// ---------------------------------------------------------------------------------------------------------------

/** Cria uma página livre (rascunho vazio, fora do ar). O endereço não muda depois (o link compartilhado não quebra). */
export async function criarPaginaDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ chave: string }> {
  const quem = await exigir(db, ator, "site.editar", ALVO);
  const d = objeto(dados);
  const titulo = typeof d.titulo === "string" ? d.titulo.replace(/\s+/g, " ").trim() : "";
  const r = arrumarConteudo("livre", { titulo, google: { titulo, descricao: "" }, blocos: [] }, { rascunho: true });
  if (!r.ok) erroDeDados(r.erros);
  if (titulo.length < 3) erroDeDados("Dê um título à página (pelo menos 3 letras).");
  const endereco = typeof d.endereco === "string" ? d.endereco.trim() : "";
  const problema = conferirEnderecoNovo(endereco);
  if (problema) erroDeDados(problema);
  const chave = `livre-${endereco.slice(1)}`;
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('site_pagina_nova'))`.execute(trx);
    const ja = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM site_pagina WHERE endereco = ${endereco} OR chave = ${chave}`.execute(trx)).rows[0]!.n;
    if (ja) throw new ErroDeRegra("conflito", "Já existe uma página com este endereço. Escolha outro.");
    const id = (await sql<{ id: number }>`
      INSERT INTO site_pagina (chave, modelo, endereco, nome, fixa, criada_por) VALUES (${chave}, 'livre', ${endereco}, ${titulo.slice(0, 80)}, false, ${quem.usuarioId})
      RETURNING id`.execute(trx)).rows[0]!.id;
    await sql`
      INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem, feita_por, nota)
      VALUES (${id}, 1, ${JSON.stringify(r.conteudo)}::jsonb, '{}', 'pessoa', ${quem.usuarioId}, 'Página criada.')`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "site.editar", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: chave, detalhes: { operacao: "criar_pagina", endereco, titulo }, ip: quem.ip });
    return { chave };
  });
}

/**
 * Link de prévia de uma versão (30 minutos): o site mostra o rascunho como ele fica no ar, só para quem tem o link.
 * O banco guarda só o resumo do link. A versão precisa estar completa (a prévia mostra a página de verdade).
 */
export async function criarPreviaDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<{ token: string; caminho: string; expiraEm: string }> {
  const quem = await exigir(db, ator, "site.editar", ALVO);
  const d = objeto(dados);
  const pagina = await paginaPelaChave(db, chaveDe(d));
  const v = await versaoPeloNumero(db, pagina.id, numeroDe(d.versao));
  const completo = arrumarConteudo(pagina.modelo, v.conteudo);
  if (!completo.ok) erroDeDados(["Para ver a prévia, complete a versão:", ...completo.erros.slice(0, 6)]);
  const token = randomBytes(32).toString("base64url");
  const resumo = createHash("sha256").update(token, "utf8").digest("hex");
  const r = (await sql<{ expira_em: Date }>`
    INSERT INTO site_previa (token_sha256, versao_id, criada_por, expira_em)
    VALUES (${resumo}, ${v.id}, ${quem.usuarioId}, clock_timestamp() + make_interval(mins => ${PREVIA_MINUTOS}))
    RETURNING expira_em`.execute(db)).rows[0]!;
  await auditar(db, { usuarioId: quem.usuarioId, acao: "site.editar", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: pagina.chave, detalhes: { operacao: "previa", versao: v.numero }, ip: quem.ip });
  return { token, caminho: `/previa/${token}`, expiraEm: iso(r.expira_em) };
}

// ---------------------------------------------------------------------------------------------------------------
// Biblioteca de fotos
// ---------------------------------------------------------------------------------------------------------------

/** Limites da foto do site: os da foto do produto (decisão 0022), com lado menor de 300 px. */
export const LIMITES_DA_FOTO_DO_SITE = { ladoMinimo: 300, detalheDemais: "Foto com detalhe demais para o site. Tente outra foto." } as const;

/** A biblioteca: as fotos que vieram com o site e as enviadas, as mais novas primeiro. */
export async function listarFotosDoSite(db: Banco, ator: Ator | null): Promise<FotoDaBiblioteca[]> {
  await exigir(db, ator, "site.editar", ALVO);
  const r = await sql<{ codigo: string }>`SELECT codigo FROM site_foto ORDER BY id DESC LIMIT 1000`.execute(db);
  const fotos = await fotosPorCodigo(db, r.rows.map((x) => x.codigo));
  const ordem = new Map(r.rows.map((x, i) => [x.codigo, i]));
  return fotos.sort((a, b) => ordem.get(a.codigo)! - ordem.get(b.codigo)!);
}

/**
 * Envia uma foto à biblioteca: confere pelos bytes (JPEG, PNG ou WebP), tamanho (até 8 MB, lado menor de 300 px),
 * refaz em WebP sem EXIF nem GPS e guarda no banco. A descrição é o texto alternativo sugerido (de 3 a 160 letras).
 * A mesma foto enviada de novo volta a que já está lá.
 */
export async function enviarFotoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<FotoDaBiblioteca> {
  const quem = await exigir(db, ator, "site.editar", { tipo: "site_foto" });
  const d = objeto(dados);
  const descricao = typeof d.descricao === "string" ? d.descricao.replace(/\s+/g, " ").trim() : "";
  if (typeof d.descricao === "string" && temLetraDeControle(d.descricao.replace(/\n/g, " "))) erroDeDados("A descrição tem uma letra invisível ou de controle.");
  if (descricao.length < 3 || descricao.length > 160) erroDeDados("Descreva a foto em poucas palavras (de 3 a 160 letras): é o que o leitor de tela lê.");
  if (typeof d.arquivo !== "string" || !d.arquivo) erroDeDados("Envie o arquivo da foto.");
  // Refaz fora da transação (trabalho pesado não segura trava do banco).
  const foto = await refazerFoto(decodificarFoto(d.arquivo), undefined, LIMITES_DA_FOTO_DO_SITE);
  const sha256 = createHash("sha256").update(foto.conteudo).digest("hex");
  const codigo = sha256.slice(0, 20);
  await db.transaction().execute(async (trx) => {
    const nova = await sql<{ id: number }>`
      INSERT INTO site_foto (codigo, sha256, conteudo, largura, altura, descricao, origem, enviada_por)
      VALUES (${codigo}, ${sha256}, ${foto.conteudo}, ${foto.largura}, ${foto.altura}, ${descricao}, 'pessoa', ${quem.usuarioId})
      ON CONFLICT (sha256) DO NOTHING RETURNING id`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "site.editar",
      resultado: "permitido",
      alvoTipo: "site_foto",
      alvoId: codigo,
      detalhes: { operacao: nova.rows.length ? "enviar_foto" : "foto_repetida", largura: foto.largura, altura: foto.altura, bytes: foto.conteudo.length },
      ip: quem.ip,
    });
  });
  return (await fotosPorCodigo(db, [codigo]))[0]!;
}

/** O arquivo de uma foto da biblioteca (a enviada: o WebP do banco; a que veio com o site: o nome do arquivo). */
export async function arquivoDaFotoDoSite(db: Banco, ator: Ator | null, codigo: unknown): Promise<{ conteudo: Buffer | null; arquivo: string | null; codigo: string }> {
  await exigir(db, ator, "site.editar", { tipo: "site_foto" });
  if (typeof codigo !== "string" || !REGRA_DO_CODIGO_DA_FOTO.test(codigo)) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  const f = (await sql<{ conteudo: Buffer | null; arquivo: string | null }>`SELECT conteudo, arquivo FROM site_foto WHERE codigo = ${codigo}`.execute(db)).rows[0];
  if (!f) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  return { ...f, codigo };
}

/** Os modelos que existem (para a tela saber o nome de cada um). */
export const NOMES_DOS_MODELOS_DO_SITE: Readonly<Record<Modelo, string>> = Object.fromEntries(Object.entries(MODELOS).map(([k, m]) => [k, m.nome])) as Record<Modelo, string>;
