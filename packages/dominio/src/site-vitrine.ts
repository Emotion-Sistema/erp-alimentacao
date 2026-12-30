/**
 * Vitrine do site (E25.2, decisão 0040, migração 0052). O site lê só as visões `vitrine_*` com o
 * papel `erp_site`. O que depende de conta em TypeScript (estoque pela ficha, alergênicos,
 * ingredientes) o worker grava aqui em `site_vitrine_calculo` a cada poucos segundos.
 * "Acabou" no site = sem estoque para nenhuma porção (esgotado) ou marcado "acabou" na cozinha.
 * Fora do horário NÃO entra aqui: a visão `vitrine_categoria` calcula o horário na hora.
 */
import { sql, type Banco } from "@erp/banco";
import { calcularDisponibilidade } from "./disponibilidade";
import { publicoDasFichasDosProdutos, type PublicoDaFicha } from "./fichas";

/** Sem glúten só com a ficha toda conferida e nenhum glúten (nem traço, nem opcional). */
export function semAlergenico(p: PublicoDaFicha, ...codigos: string[]): boolean {
  if (p.situacao !== "conferido") return false;
  const todos = [...p.codigos.contem, ...p.codigos.tracos, ...p.codigos.opcionais];
  return !todos.some((c) => codigos.includes(c));
}

/** Forma pública dos alergênicos (vai para o site): só nomes, nada de id ou pendência. */
export function alergenicosPublicos(p: PublicoDaFicha) {
  return { conferido: p.situacao === "conferido", contem: p.contem, tracos: p.tracos, opcionais: p.opcionais };
}

/** Recalcula a vitrine de todos os produtos ativos. Devolve quantos produtos gravou. */
export async function atualizarVitrine(db: Banco): Promise<number> {
  const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0];
  if (!unidade) return 0;
  const ids = (await sql<{ id: number }>`SELECT id FROM site_produto_publico ORDER BY id`.execute(db)).rows.map((r) => r.id);
  if (!ids.length) return 0;
  // A conta pública (a mesma do app e do totem): com a regra das 3, o site não diz "tem" quando o app diz "Acabou por hoje"
  // (revisão do PR 622, L3).
  const [disp, fichas] = await Promise.all([calcularDisponibilidade(db, { unidadeId: unidade.id, canal: "loja", produtoIds: ids, publico: true, cadaAdicionalUmaVez: true }), publicoDasFichasDosProdutos(db, ids)]);
  const linhas = ids.map((id) => {
    const d = disp.get(id);
    const f = fichas.get(id)!;
    return {
      produto_id: id,
      sem_estoque: d ? d.porcoes === 0 || d.situacao === "esgotado" || d.situacao === "acabou" : false,
      alergenicos: alergenicosPublicos(f),
      ingredientes: f.ingredientes,
      sem_gluten: semAlergenico(f, "gluten"),
      sem_lactose: semAlergenico(f, "leite", "lactose"),
    };
  });
  await sql`
    INSERT INTO site_vitrine_calculo (produto_id, sem_estoque, alergenicos, ingredientes, sem_gluten, sem_lactose, calculado_em)
    SELECT x.produto_id, x.sem_estoque, x.alergenicos, x.ingredientes, x.sem_gluten, x.sem_lactose, clock_timestamp()
    FROM jsonb_to_recordset(${JSON.stringify(linhas)}::jsonb)
      AS x (produto_id int, sem_estoque boolean, alergenicos jsonb, ingredientes jsonb, sem_gluten boolean, sem_lactose boolean)
    ON CONFLICT (produto_id) DO UPDATE SET sem_estoque = excluded.sem_estoque, alergenicos = excluded.alergenicos,
      ingredientes = excluded.ingredientes, sem_gluten = excluded.sem_gluten, sem_lactose = excluded.sem_lactose,
      calculado_em = excluded.calculado_em`.execute(db);
  return linhas.length;
}
