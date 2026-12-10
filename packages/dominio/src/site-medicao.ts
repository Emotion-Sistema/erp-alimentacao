/**
 * Visitas do site (E25.7, decisão 0056; migração 0075): o que a medição própria somou (visitas por página e por dia,
 * de onde vieram, cliques em WhatsApp, iFood, Instagram, mapa, e-mail e telefone) e os pedidos de orçamento que
 * chegaram pelo site no período. Só contagens: não há dado de nenhuma pessoa para mostrar. Quem vê: site.editar.
 */
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { exigir, type Ator } from "./sessao";

export const PERIODOS_DA_MEDICAO = [7, 30, 90] as const;
export type PeriodoDaMedicao = (typeof PERIODOS_DA_MEDICAO)[number];

export const NOME_DA_ORIGEM: Readonly<Record<string, string>> = {
  direto: "Direto (digitou ou salvou o endereço)",
  busca: "Busca (Google e outros)",
  instagram: "Instagram",
  facebook: "Facebook",
  whatsapp: "WhatsApp",
  outro_site: "Outro site",
  proprio_site: "Dentro do próprio site",
};
export const NOME_DO_ALVO: Readonly<Record<string, string>> = {
  whatsapp: "WhatsApp",
  ifood: "iFood",
  instagram: "Instagram",
  mapa: "Mapa (como chegar)",
  email: "E-mail",
  telefone: "Telefone",
};
export const NOME_DO_SERVICO_DO_ORCAMENTO: Readonly<Record<string, string>> = {
  coffee_break: "Coffee break",
  almoco: "Almoço",
  noite: "Noite",
  recorrente: "Plano recorrente",
  outro: "Outro",
};

export type MedicaoDoSite = {
  dias: PeriodoDaMedicao;
  /** Primeiro e último dia do período ("AAAA-MM-DD"), no fuso da loja; o último é hoje. */
  de: string;
  ate: string;
  visitas: number;
  porDia: { dia: string; visitas: number }[];
  paginas: { caminho: string; visitas: number }[];
  origens: { origem: string; nome: string; visitas: number }[];
  cliques: { alvo: string; nome: string; cliques: number }[];
  orcamentos: { total: number; porServico: { servico: string; nome: string; pedidos: number }[] };
};

/** As contagens do período (7, 30 ou 90 dias, até hoje). */
export async function verMedicaoDoSite(db: Banco, ator: Ator | null, dados: unknown): Promise<MedicaoDoSite> {
  await exigir(db, ator, "site.editar", { tipo: "site_medicao" });
  const pedido = dados && typeof dados === "object" ? (dados as Record<string, unknown>).dias : undefined;
  const dias = (PERIODOS_DA_MEDICAO as readonly unknown[]).includes(pedido) ? (pedido as PeriodoDaMedicao) : pedido === undefined ? 30 : null;
  if (!dias) throw new ErroDeRegra("dados_invalidos", "Escolha 7, 30 ou 90 dias.");
  const p = (await sql<{ de: string; ate: string; fuso: string }>`
    SELECT to_char(h - ${dias - 1}::int, 'YYYY-MM-DD') AS de, to_char(h, 'YYYY-MM-DD') AS ate, f AS fuso
    FROM (SELECT coalesce((SELECT fuso_horario FROM site_unidade), 'America/Sao_Paulo') AS f) x
    CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE x.f)::date AS h) y`.execute(db)).rows[0]!;
  const [porDia, paginas, origens, cliques, orcamentos] = await Promise.all([
    sql<{ dia: string; visitas: number }>`
      SELECT to_char(d.dia, 'YYYY-MM-DD') AS dia, coalesce(sum(m.quantidade), 0)::int AS visitas
      FROM generate_series(${p.de}::date, ${p.ate}::date, interval '1 day') d (dia)
      LEFT JOIN site_medicao_dia m ON m.dia = d.dia::date AND m.tipo = 'visita'
      GROUP BY d.dia ORDER BY d.dia`.execute(db),
    sql<{ caminho: string; visitas: number }>`
      SELECT caminho, sum(quantidade)::int AS visitas FROM site_medicao_dia
      WHERE tipo = 'visita' AND dia BETWEEN ${p.de}::date AND ${p.ate}::date
      GROUP BY caminho ORDER BY visitas DESC, caminho LIMIT 30`.execute(db),
    sql<{ origem: string; visitas: number }>`
      SELECT origem, sum(quantidade)::int AS visitas FROM site_medicao_dia
      WHERE tipo = 'visita' AND dia BETWEEN ${p.de}::date AND ${p.ate}::date
      GROUP BY origem ORDER BY visitas DESC, origem`.execute(db),
    sql<{ alvo: string; cliques: number }>`
      SELECT alvo, sum(quantidade)::int AS cliques FROM site_medicao_dia
      WHERE tipo = 'clique' AND dia BETWEEN ${p.de}::date AND ${p.ate}::date
      GROUP BY alvo ORDER BY cliques DESC, alvo`.execute(db),
    sql<{ servico: string; pedidos: number }>`
      SELECT servico, count(*)::int AS pedidos FROM empresa_orcamento
      WHERE (recebido_em AT TIME ZONE ${p.fuso})::date BETWEEN ${p.de}::date AND ${p.ate}::date
      GROUP BY servico ORDER BY pedidos DESC, servico`.execute(db),
  ]);
  return {
    dias,
    de: p.de,
    ate: p.ate,
    visitas: porDia.rows.reduce((s, x) => s + x.visitas, 0),
    porDia: porDia.rows,
    paginas: paginas.rows,
    origens: origens.rows.map((x) => ({ ...x, nome: NOME_DA_ORIGEM[x.origem] ?? x.origem })),
    cliques: cliques.rows.map((x) => ({ ...x, nome: NOME_DO_ALVO[x.alvo] ?? x.alvo })),
    orcamentos: {
      total: orcamentos.rows.reduce((s, x) => s + x.pedidos, 0),
      porServico: orcamentos.rows.map((x) => ({ ...x, nome: NOME_DO_SERVICO_DO_ORCAMENTO[x.servico] ?? x.servico })),
    },
  };
}
