/**
 * Preço no site por página (E25.2, decisão 0040 item 4). Gerente geral, dono e administrador ligam
 * ou desligam o preço no Início, no Cardápio e na página do Produto. Sacola e pagamento mostram
 * sempre (E26); Para empresas nunca. Padrão: tudo desligado. Cada mudança é uma linha nova em
 * `site_preco_mudanca` (com autor e hora, nada se apaga, RC-17) e vai para a auditoria.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { exigir, type Ator } from "./sessao";

export const PAGINAS_COM_PRECO = ["inicio", "cardapio", "produto"] as const;
export type PaginaComPreco = (typeof PAGINAS_COM_PRECO)[number];

export type PrecoDaPagina = {
  pagina: PaginaComPreco;
  ligado: boolean;
  /** Última mudança desta página (nulo = nunca mudou: desligado de fábrica). */
  ultima: { por: string; em: string } | null;
};
export type PrecosNoSite = { paginas: PrecoDaPagina[] };

const esquema = z.object({
  pagina: z.enum(PAGINAS_COM_PRECO, { error: "Página: início, cardápio ou produto." }),
  ligado: z.boolean({ error: "Diga se o preço fica ligado ou desligado." }),
});

async function estado(db: Banco): Promise<PrecosNoSite> {
  const r = await sql<{ pagina: PaginaComPreco; ligado: boolean; por: string; em: Date }>`
    SELECT DISTINCT ON (m.pagina) m.pagina, m.ligado, u.nome AS por, m.em
    FROM site_preco_mudanca m JOIN usuario u ON u.id = m.por
    ORDER BY m.pagina, m.id DESC`.execute(db);
  const porPagina = new Map(r.rows.map((x) => [x.pagina, x]));
  return {
    paginas: PAGINAS_COM_PRECO.map((pagina) => {
      const x = porPagina.get(pagina);
      return { pagina, ligado: x?.ligado ?? false, ultima: x ? { por: x.por, em: new Date(x.em).toISOString() } : null };
    }),
  };
}

export async function verPrecosNoSite(db: Banco, ator: Ator | null): Promise<PrecosNoSite> {
  await exigir(db, ator, "site.precos", { tipo: "site_preco" });
  return estado(db);
}

/** Liga ou desliga o preço de uma página. Mesmo estado de agora: não grava nada. */
export async function mudarPrecoNoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<PrecosNoSite> {
  const quem = await exigir(db, ator, "site.precos", { tipo: "site_preco" });
  const p = esquema.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const { pagina, ligado } = p.data;
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('site_preco_mudanca'))`.execute(trx);
    const antes =
      (await sql<{ ligado: boolean }>`SELECT ligado FROM site_preco_mudanca WHERE pagina = ${pagina} ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]?.ligado ?? false;
    if (antes === ligado) return;
    const id = (await sql<{ id: number }>`INSERT INTO site_preco_mudanca (pagina, ligado, por) VALUES (${pagina}, ${ligado}, ${quem.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "site.precos",
      resultado: "permitido",
      alvoTipo: "site_preco",
      alvoId: id,
      detalhes: { pagina, antes, depois: ligado },
      ip: quem.ip,
    });
  });
  return estado(db);
}
