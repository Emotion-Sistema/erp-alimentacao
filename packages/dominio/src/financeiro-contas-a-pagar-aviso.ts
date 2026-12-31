/**
 * Aviso de vencimento das contas a pagar (E30 PR 5b; H23; decisão 0079). O worker chama de hora em hora:
 * - a conta ATRASADA, a que vence HOJE e a que vence AMANHÃ (no dia da loja, no fuso da unidade) geram um aviso aos sócios
 *   (dono e gerente geral), ao administrador, ao financeiro e ao programador (D33; o programador também aprova as contas),
 *   UM por conta por dia: a marca `fin_conta_pagar_aviso` (chave conta e dia) é gravada na mesma transação do aviso, sob uma
 *   trava da conta e do dia;
 * - o aviso vale até o fim do dia da loja (revisão do PR 765, L5) e o sistema o resolve sozinho quando a parcela avisada recebe
 *   pagamento (inteiro ou em parte), a conta é cancelada ou mudada (L1; `fin_conta_pagar_aviso_resolvido_em`, migração 0205);
 * - conta a aprovar entra também (o aviso diz que ainda falta a aprovação); a cancelada e a paga, não;
 * - "falta pagar" é o da versão que vale, sem os pagamentos estornados (a mesma conta da lista);
 * - um por conta por dia, na ordem atrasada, vence hoje, vence amanhã (D35 e D36, decisão do coordenador de 30/12/2026): com
 *   uma parcela atrasada e outra vencendo hoje, o aviso é o da atrasada.
 * O texto não leva o fornecedor nem a categoria (só a descrição, o valor e o dia): quem vê o aviso já vê o financeiro.
 *
 * E o RESUMO (resposta do responsável de 31/12/2026: "Um aviso para cada e um aviso com resumo."; migração 0230): na mesma
 * volta, UM aviso por dia, por loja, aos mesmos cargos, com quantas contas estão atrasadas, quantas vencem hoje e o total que
 * falta pagar nelas (`fin_conta_pagar_pendencias`, as mesmas regras do aviso de cada conta). Sem fornecedor nem categoria. Sem
 * nenhuma atrasada nem vencendo hoje, não sai. A marca `fin_conta_pagar_resumo` (chave loja e dia) é gravada na mesma
 * transação, sob uma trava da loja e do dia. O sistema o resolve sozinho no fim do dia ou quando não resta nenhuma conta
 * atrasada nem vencendo hoje (`fin_conta_pagar_resumo_resolvido_em`).
 */
import { sql, type Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { ItensComErro } from "./itens-com-erro";

/** Os cargos que recebem o aviso de vencimento (D33). */
export const CARGOS_DO_AVISO_DE_VENCIMENTO = ["dono", "gerente_geral", "administrador", "financeiro", "programador"] as const;
export const TIPO_DO_AVISO_DE_VENCIMENTO = { atrasada: "fin.conta_pagar.atrasada", vence_hoje: "fin.conta_pagar.vence_hoje", vence_amanha: "fin.conta_pagar.vence_amanha" } as const;
/** O tipo do resumo do dia (migração 0230). */
export const TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR = "fin.conta_pagar.resumo";

type Candidata = {
  conta_id: number;
  unidade_id: number;
  dia: string;
  tipo: "atrasada" | "vence_hoje" | "vence_amanha";
  versao: number;
  parcela: number;
  /** O fim do dia da loja (o aviso vale até lá; revisão do PR 765, L5). */
  fim_do_dia: string;
  /** No aviso da atrasada: a parcela que também vence hoje, se houver (revisão do PR 765, N2). */
  hoje_parcela: number | null;
  hoje_falta: string | null;
  vencimento: string;
  falta: string;
  descricao: string;
  aprovada: boolean;
};

/**
 * As contas a avisar hoje (ou só a `contaId`), já sem as avisadas hoje. A mesma leitura é feita de novo dentro da trava, que é
 * a que vale. `agora` só nos testes (o dia da loja sai de `clock_timestamp()` no fuso da unidade).
 */
function candidatas(db: Banco, opcoes: { contaId?: number; agora?: Date }) {
  const agora = opcoes.agora ? sql`${opcoes.agora.toISOString()}::timestamptz` : sql`clock_timestamp()`;
  return sql<Candidata>`
    WITH hoje AS (
      SELECT u.id AS unidade_id, u.fuso_horario, (${agora} AT TIME ZONE u.fuso_horario)::date AS dia FROM unidade u
    ), atual AS (
      SELECT DISTINCT ON (v.conta_id) v.conta_id, v.id AS versao_id, v.versao, v.descricao FROM fin_conta_pagar_versao v ORDER BY v.conta_id, v.versao DESC
    ), falta AS (
      SELECT c.id AS conta_id, c.unidade_id, h.dia, h.fuso_horario, a.descricao, a.versao, p.numero AS parcela, p.vencimento,
        p.valor_centavos - coalesce((SELECT sum(b.principal_centavos) FROM fin_conta_pagar_baixa b
          WHERE b.conta_id = c.id AND b.versao = a.versao AND b.parcela = p.numero
            AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)), 0) AS falta
      FROM fin_conta_pagar c
      JOIN hoje h ON h.unidade_id = c.unidade_id
      JOIN atual a ON a.conta_id = c.id
      JOIN fin_conta_pagar_parcela p ON p.versao_id = a.versao_id
      WHERE NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id)
        -- A conta paga pelo sócio (aporte em vigor; D58) não parece devida: não avisa.
        AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento m WHERE m.conta_pagar_id = c.id
          AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id))
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_aviso av WHERE av.conta_id = c.id AND av.dia = h.dia)
        ${opcoes.contaId === undefined ? sql`` : sql`AND c.id = ${opcoes.contaId}`}
    )
    SELECT DISTINCT ON (f.conta_id) f.conta_id, f.unidade_id, to_char(f.dia, 'YYYY-MM-DD') AS dia,
      CASE WHEN f.vencimento < f.dia THEN 'atrasada' WHEN f.vencimento = f.dia THEN 'vence_hoje' ELSE 'vence_amanha' END AS tipo,
      f.versao, f.parcela, to_char(f.vencimento, 'YYYY-MM-DD') AS vencimento, f.falta::text AS falta, f.descricao,
      to_char(((f.dia + 1)::timestamp AT TIME ZONE f.fuso_horario) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fim_do_dia,
      (SELECT h.parcela FROM falta h WHERE h.conta_id = f.conta_id AND h.vencimento = f.dia AND h.falta > 0 ORDER BY h.parcela LIMIT 1) AS hoje_parcela,
      (SELECT h.falta::text FROM falta h WHERE h.conta_id = f.conta_id AND h.vencimento = f.dia AND h.falta > 0 ORDER BY h.parcela LIMIT 1) AS hoje_falta,
      EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao ap WHERE ap.conta_id = f.conta_id AND ap.versao = f.versao) AS aprovada
    FROM falta f
    WHERE f.falta > 0 AND f.vencimento <= f.dia + 1
    -- Atrasada, depois vence hoje, depois vence amanhã (é a ordem do vencimento); entre as atrasadas, a mais antiga.
    ORDER BY f.conta_id, f.vencimento, f.parcela`.execute(db);
}

const dataCurta = (dia: string) => dia.slice(8, 10) + "/" + dia.slice(5, 7);

function texto(c: Candidata): string {
  const falta = reais(Number(c.falta));
  const aprovar = c.aprovada ? "" : " Ainda falta a aprovação de um sócio.";
  if (c.tipo === "atrasada") {
    // A parcela que também vence hoje entra no mesmo aviso (um por conta por dia; N2).
    const hoje = c.hoje_parcela !== null ? ` A parcela ${c.hoje_parcela} também vence hoje (falta ${reais(Number(c.hoje_falta))}).` : "";
    return `A conta "${c.descricao}" está atrasada: a parcela ${c.parcela} venceu em ${dataCurta(c.vencimento)} e falta pagar ${falta}.${hoje}${aprovar} Veja em Contas a pagar.`;
  }
  const quando = c.tipo === "vence_hoje" ? "vence hoje" : "vence amanhã";
  return `A conta "${c.descricao}" ${quando} (${dataCurta(c.vencimento)}): parcela ${c.parcela}, falta pagar ${falta}.${aprovar} Veja em Contas a pagar.`;
}

type Resumo = { unidade_id: number; dia: string; hora: string; fim_do_dia: string; atrasadas: number; vencem_hoje: number; falta: string };

/**
 * O resumo de hoje de cada loja (ou só da `unidadeId`), já sem as lojas que tiveram resumo hoje e sem as que não têm nenhuma
 * conta atrasada nem vencendo hoje. A mesma leitura é feita de novo dentro da trava, que é a que vale.
 */
function resumosAMandar(db: Banco, opcoes: { unidadeId?: number; agora?: Date }) {
  const agora = opcoes.agora ? sql`${opcoes.agora.toISOString()}::timestamptz` : sql`clock_timestamp()`;
  return sql<Resumo>`
    WITH hoje AS (
      SELECT u.id AS unidade_id, u.fuso_horario, (${agora} AT TIME ZONE u.fuso_horario)::date AS dia,
        to_char(${agora} AT TIME ZONE u.fuso_horario, 'HH24:MI') AS hora FROM unidade u
      ${opcoes.unidadeId === undefined ? sql`` : sql`WHERE u.id = ${opcoes.unidadeId}`}
    )
    SELECT h.unidade_id, to_char(h.dia, 'YYYY-MM-DD') AS dia, h.hora,
      to_char(((h.dia + 1)::timestamp AT TIME ZONE h.fuso_horario) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS fim_do_dia,
      p.atrasadas, p.vencem_hoje, p.falta_centavos::text AS falta
    FROM hoje h CROSS JOIN LATERAL fin_conta_pagar_pendencias(h.unidade_id, h.dia) p
    WHERE p.atrasadas + p.vencem_hoje > 0
      AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_resumo r WHERE r.unidade_id = h.unidade_id AND r.dia = h.dia)
    ORDER BY h.unidade_id`.execute(db);
}

/** "3 contas atrasadas e 1 vence hoje" (sem a parte que é zero). */
function quantas(r: Resumo): string {
  const atrasadas = r.atrasadas === 1 ? "1 conta atrasada" : `${r.atrasadas} contas atrasadas`;
  const hoje = (n: number, comConta: boolean) => (n === 1 ? `1 ${comConta ? "conta " : ""}vence hoje` : `${n} ${comConta ? "contas " : ""}vencem hoje`);
  if (r.vencem_hoje === 0) return atrasadas;
  if (r.atrasadas === 0) return hoje(r.vencem_hoje, true);
  return `${atrasadas} e ${hoje(r.vencem_hoje, false)}`;
}

/**
 * O texto do resumo: a hora em que saiu (no fuso da loja; os números são daquela hora, revisão do PR 786, L1), sem fornecedor
 * nem categoria; nada que leve a lançar outra conta (só "veja").
 */
function textoDoResumo(r: Resumo): string {
  return `Às ${r.hora}: ${quantas(r)}, falta pagar ${reais(Number(r.falta))}. Cada conta tem o seu aviso. Veja os valores atualizados em Contas a pagar.`;
}

async function avisarResumos(db: Banco, opcoes: { agora?: Date }, erros: ItensComErro): Promise<number> {
  let feitos = 0;
  for (const primeiro of (await resumosAMandar(db, opcoes)).rows)
    await erros.tentar(`resumo das contas a pagar da loja ${primeiro.unidade_id}`, async () => {
      const feito = await db.transaction().execute(async (trx) => {
        // Uma trava por loja e dia: dois workers ao mesmo tempo dão um resumo só (o segundo relê e acha a marca).
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_conta_pagar_resumo:${primeiro.unidade_id}:${primeiro.dia}`}))`.execute(trx);
        const r = (await resumosAMandar(trx, { ...opcoes, unidadeId: primeiro.unidade_id })).rows[0];
        // O dia virou entre a leitura e a trava: fica para a próxima volta (a trava era do outro dia).
        if (!r || r.dia !== primeiro.dia) return false;
        const avisoId = await criarAlerta(trx, {
          unidadeId: r.unidade_id,
          paraCargos: CARGOS_DO_AVISO_DE_VENCIMENTO,
          tipo: TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR,
          prioridade: "urgente",
          texto: textoDoResumo(r),
          expiraEm: r.fim_do_dia,
          dados: { dia: r.dia, atrasadas: r.atrasadas, vencemHoje: r.vencem_hoje, faltaCentavos: Number(r.falta) },
        });
        await sql`INSERT INTO fin_conta_pagar_resumo (unidade_id, dia, atrasadas, vencem_hoje, falta_centavos, aviso_id)
          VALUES (${r.unidade_id}, ${r.dia}::date, ${r.atrasadas}, ${r.vencem_hoje}, ${Number(r.falta)}, ${avisoId}::bigint)`.execute(trx);
        return true;
      });
      if (feito) feitos++;
    });
  return feitos;
}

export async function avisarVencimentosDasContasAPagar(
  db: Banco,
  opcoes: { agora?: Date } = {},
): Promise<{ atrasadas: number; venceHoje: number; venceAmanha: number; resumos: number }> {
  const lista = (await candidatas(db, opcoes)).rows;
  const feitos = { atrasadas: 0, venceHoje: 0, venceAmanha: 0, resumos: 0 };
  const erros = new ItensComErro();
  for (const primeira of lista)
    await erros.tentar(`conta a pagar ${primeira.conta_id}`, async () => {
      const feito = await db.transaction().execute(async (trx) => {
        // Uma trava por conta e dia: dois workers ao mesmo tempo dão um aviso só (o segundo relê e acha a marca).
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_conta_pagar_aviso:${primeira.conta_id}:${primeira.dia}`}))`.execute(trx);
        const c = (await candidatas(trx, { ...opcoes, contaId: primeira.conta_id })).rows[0];
        if (!c || c.dia !== primeira.dia) return null;
        const avisoId = await criarAlerta(trx, {
          unidadeId: c.unidade_id,
          paraCargos: CARGOS_DO_AVISO_DE_VENCIMENTO,
          tipo: TIPO_DO_AVISO_DE_VENCIMENTO[c.tipo],
          prioridade: c.tipo === "vence_amanha" ? "normal" : "urgente",
          texto: texto(c),
          // Vale até o fim do dia da loja (L5): amanhã sai outro, se ainda faltar pagar.
          expiraEm: c.fim_do_dia,
          dados: { contaId: c.conta_id, parcela: c.parcela, vencimento: c.vencimento, faltaCentavos: Number(c.falta) },
        });
        await sql`INSERT INTO fin_conta_pagar_aviso (conta_id, dia, tipo, versao, parcela, vencimento, falta_centavos, aviso_id)
          VALUES (${c.conta_id}, ${c.dia}::date, ${c.tipo}, ${c.versao}, ${c.parcela}, ${c.vencimento}::date, ${Number(c.falta)}, ${avisoId}::bigint)`.execute(trx);
        return c.tipo;
      });
      if (feito === "atrasada") feitos.atrasadas++;
      else if (feito === "vence_hoje") feitos.venceHoje++;
      else if (feito === "vence_amanha") feitos.venceAmanha++;
    });
  // O resumo do dia sai depois dos avisos de cada conta (fica em cima na central), mesmo se algum deles falhou.
  feitos.resumos = await avisarResumos(db, opcoes, erros);
  erros.conferir();
  return feitos;
}
