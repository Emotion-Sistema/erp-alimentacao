import { sql } from "@erp/banco";

/**
 * O fuso horário da loja, como pedaço de SQL (o da primeira unidade; sem nenhuma, o de São Paulo). Para as consultas que
 * comparam um instante com o dia da loja: `(x.criado_em AT TIME ZONE ${FUSO_DA_LOJA})::date`. A função do banco
 * `hoje_na_loja()` tem a mesma regra, mas só responde o dia de agora. Arquivo separado e sem outras importações: o worker
 * compila `clube-avisos-envio.ts` à parte. As telas do site usam o fuso da `site_unidade`, que é outra leitura.
 */
export const FUSO_DA_LOJA = sql<string>`coalesce((SELECT fuso_horario FROM unidade ORDER BY id LIMIT 1), 'America/Sao_Paulo')`;
