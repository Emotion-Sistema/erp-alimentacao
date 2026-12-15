/**
 * Devolução no "banco" de SIMULAÇÃO (E27 parte 2, decisão 0058), comum ao Pix e ao cartão simulados. Faz o papel do
 * provedor: a mesma chave devolve a mesma devolução (idempotência), nunca devolve mais do que foi pago (soma das
 * devoluções feitas) e recusa pagamento que ele não conhece. Guarda tudo no banco de dados (tabela simulador_devolucao),
 * para o worker e a gestão verem o mesmo. Nunca liga em produção (só os simuladores a usam, e eles recusam a produção).
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import type { DevolucaoDoProvedor } from "./pix-provedor";

const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
/** Letras e números sorteados (36 símbolos, sem viciar a distribuição). */
export function sorteioDoSimulador(n: number): string {
  let s = "";
  while (s.length < n) for (const b of randomBytes(n * 2)) if (b < 252 && s.length < n) s += LETRAS[b % 36];
  return s;
}

type Linha = { chave: string; provedor: string; id_pagamento: string; id_devolucao: string; valor_centavos: number; situacao: "devolvida" | "recusada"; criada_em: Date };
const paraPorta = (l: Linha): DevolucaoDoProvedor => ({
  chave: l.chave,
  idPagamento: l.id_pagamento,
  idDevolucao: l.id_devolucao,
  valorCentavos: l.valor_centavos,
  situacao: l.situacao,
  devolvidaEm: l.situacao === "devolvida" ? l.criada_em : null,
});

/**
 * Devolve `valorCentavos` do pagamento `idPagamento`. `pagoCentavos`: quanto o simulador recebeu nesse pagamento (nulo:
 * ele não conhece o pagamento). A mesma chave devolve a mesma resposta; a chave usada em outro pagamento é recusada.
 */
export async function devolverNoSimulador(
  db: Banco,
  provedor: string,
  e: { idPagamento: string; valorCentavos: number; chave: string },
  pagoCentavos: (trx: Banco, idPagamento: string) => Promise<number | null>,
): Promise<DevolucaoDoProvedor> {
  if (!/^[A-Za-z0-9]{1,35}$/.test(e.chave)) throw new Error("O banco simulado recusa: chave de devolução inválida.");
  return db.transaction().execute(async (trx) => {
    // Uma devolução por vez em cada pagamento (duas chaves juntas não passam do valor pago).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`simulador-devolucao:${provedor}:${e.idPagamento}`}))`.execute(trx);
    const ja = (await sql<Linha>`SELECT * FROM simulador_devolucao WHERE chave = ${e.chave}`.execute(trx)).rows[0];
    if (ja) {
      if (ja.provedor !== provedor || ja.id_pagamento !== e.idPagamento) throw new Error("O banco simulado recusa: esta chave já foi usada em outro pagamento.");
      return paraPorta(ja);
    }
    const pago = await pagoCentavos(trx, e.idPagamento);
    const devolvido = Number(
      (await sql<{ v: string }>`SELECT coalesce(sum(valor_centavos), 0)::text AS v FROM simulador_devolucao WHERE provedor = ${provedor}
        AND id_pagamento = ${e.idPagamento} AND situacao = 'devolvida'`.execute(trx)).rows[0]!.v,
    );
    const situacao = pago !== null && e.valorCentavos <= pago - devolvido ? "devolvida" : "recusada";
    const l = (
      await sql<Linha>`INSERT INTO simulador_devolucao (chave, provedor, id_pagamento, id_devolucao, valor_centavos, situacao)
        VALUES (${e.chave}, ${provedor}, ${e.idPagamento}, ${`SIMDEV${sorteioDoSimulador(26)}`}, ${e.valorCentavos}, ${situacao}) RETURNING *`.execute(trx)
    ).rows[0]!;
    return paraPorta(l);
  });
}

export async function consultarDevolucaoNoSimulador(db: Banco, provedor: string, chave: string): Promise<DevolucaoDoProvedor | null> {
  const l = (await sql<Linha>`SELECT * FROM simulador_devolucao WHERE chave = ${chave} AND provedor = ${provedor}`.execute(db)).rows[0];
  return l ? paraPorta(l) : null;
}

/** As devoluções no corpo do aviso simulado (o formato é só do simulador). */
export const esquemaDevolucoesDoAviso = z
  .array(
    z
      .object({
        chave: z.string().regex(/^[A-Za-z0-9]{1,35}$/),
        pagamento: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
        devolucao: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
        centavos: z.number().int().min(1).max(100_000_000),
        situacao: z.enum(["em_processamento", "devolvida", "recusada"]),
        em: z.iso.datetime({ offset: true }).nullable(),
      })
      .strict(),
  )
  .max(20);

export const devolucoesDoAviso = (l: z.infer<typeof esquemaDevolucoesDoAviso>): DevolucaoDoProvedor[] =>
  l.map((d) => ({ chave: d.chave, idPagamento: d.pagamento, idDevolucao: d.devolucao, valorCentavos: d.centavos, situacao: d.situacao, devolvidaEm: d.em ? new Date(d.em) : null }));

export const devolucoesParaOAviso = (l: DevolucaoDoProvedor[]) =>
  l.map((d) => ({ chave: d.chave, pagamento: d.idPagamento, devolucao: d.idDevolucao, centavos: d.valorCentavos, situacao: d.situacao, em: d.devolvidaEm?.toISOString() ?? null }));
