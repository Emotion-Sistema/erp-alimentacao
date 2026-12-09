/**
 * Leitura do dia da sorveteria (decisão 0046): as versões gravadas e o resultado do período para o painel (Hoje e
 * Faturamento). Separado de `sorveteria.ts` (que lança no financeiro) para o financeiro poder ler a sorveteria sem
 * importar quem lança. Só `resultadoDaSorveteria` sai do pacote, e ela confere `faturamento.ver`.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { exigir, type Ator } from "./sessao";
import {
  DIAS_PARA_LANCAR,
  FORMAS_DA_SORVETERIA,
  textoDaOrigem,
  ticketMedioDaSorveteria,
  type DiaDaSorveteria,
  type FormaDaSorveteria,
  type ResultadoDaSorveteria,
  type TipoDeFonteDaSorveteria,
  type VersaoDoDiaDaSorveteria,
} from "./sorveteria-comum";

export const ALVO = { tipo: "sorveteria_dia" } as const;

export function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

/**
 * O dia de hoje da loja (no fuso dela) e o mais antigo que ainda se lança (hoje − 31). `agora` só para testes (relógio
 * injetado, ex.: a virada da meia-noite); sem ele, o relógio do banco.
 */
export async function hojeDaLoja(db: Banco, unidadeId: number, agora?: Date): Promise<{ hoje: string; minimo: string; fuso: string }> {
  const instante = agora ? sql`${agora}::timestamptz` : sql`now()`;
  const r = (
    await sql<{ hoje: string; minimo: string; fuso: string }>`
      SELECT to_char((${instante} AT TIME ZONE fuso_horario)::date, 'YYYY-MM-DD') AS hoje,
        to_char((${instante} AT TIME ZONE fuso_horario)::date - ${DIAS_PARA_LANCAR}::int, 'YYYY-MM-DD') AS minimo, fuso_horario AS fuso
      FROM unidade WHERE id = ${unidadeId}`.execute(db)
  ).rows[0];
  if (!r) throw new ErroDeRegra("nao_encontrado", "Loja não encontrada.");
  return r;
}

/** Soma dias a uma data AAAA-MM-DD (sem fuso: meio-dia em UTC). */
export const somarDias = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const dataCurta = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

export async function exigirNaUnidade(db: Banco, ator: Ator | null, acao: "sorveteria.lancar" | "faturamento.ver") {
  const quem = await exigir(db, ator, acao, ALVO);
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

// ---------------------------------------------------------------- versões gravadas

export type VersaoSql = {
  dia: string;
  versao: number;
  fonte: TipoDeFonteDaSorveteria;
  referencia: string | null;
  por: string | null;
  por_id: number | null;
  em: Date;
  em_dia: string;
  em_texto: string;
  motivo: string | null;
  total: string;
  atendimentos: number;
  dinheiro: string;
  pix: string;
  debito: string;
  credito: string;
  vale_refeicao: string;
  vale_alimentacao: string;
  peso_gramas: number | null;
  assinatura: string;
};

/** As versões dos dias de `de` a `ate`, da mais nova para a mais antiga em cada dia. */
export async function versoesDosDias(db: Banco, unidadeId: number, de: string, ate: string): Promise<VersaoSql[]> {
  return (
    await sql<VersaoSql>`
      SELECT to_char(f.dia, 'YYYY-MM-DD') AS dia, f.versao, f.fonte, f.referencia, u.nome AS por, f.por AS por_id, f.em,
        to_char(f.em AT TIME ZONE un.fuso_horario, 'DD/MM') AS em_dia,
        to_char(f.em AT TIME ZONE un.fuso_horario, 'DD/MM "às" HH24:MI') AS em_texto,
        f.motivo, f.total_centavos::text AS total, f.atendimentos,
        f.dinheiro_centavos::text AS dinheiro, f.pix_centavos::text AS pix, f.debito_centavos::text AS debito,
        f.credito_centavos::text AS credito, f.vale_refeicao_centavos::text AS vale_refeicao,
        f.vale_alimentacao_centavos::text AS vale_alimentacao, f.peso_gramas, f.assinatura
      FROM sorveteria_fechamento f JOIN unidade un ON un.id = f.unidade_id LEFT JOIN usuario u ON u.id = f.por
      WHERE f.unidade_id = ${unidadeId} AND f.dia BETWEEN ${de}::date AND ${ate}::date
      ORDER BY f.dia, f.versao DESC`.execute(db)
  ).rows;
}

/**
 * Uma versão para a tela. Sem `comValores` (quem não vê o faturamento): nem os números, nem o motivo das versões de
 * outras pessoas (o motivo pode ter um valor escrito; o da própria pessoa ela já sabe).
 */
export const daVersao = (v: VersaoSql, comValores: boolean, quemLe: number | null = null): VersaoDoDiaDaSorveteria => ({
  versao: v.versao,
  fonte: v.fonte,
  referencia: v.referencia,
  por: v.por,
  em: v.em.toISOString(),
  emTexto: v.em_texto,
  motivo: comValores || (quemLe !== null && v.por_id === quemLe) ? v.motivo : null,
  origem: textoDaOrigem(v.fonte, v.por, v.em_dia),
  valores: comValores
    ? {
        totalCentavos: Number(v.total),
        atendimentos: v.atendimentos,
        formas: {
          dinheiro: Number(v.dinheiro),
          pix: Number(v.pix),
          debito: Number(v.debito),
          credito: Number(v.credito),
          vale_refeicao: Number(v.vale_refeicao),
          vale_alimentacao: Number(v.vale_alimentacao),
        },
        pesoGramas: v.peso_gramas,
      }
    : null,
});

// ---------------------------------------------------------------- resultado (painel)

const esquemaPeriodo = z
  .object({ de: z.iso.date({ error: "Data inicial inválida." }), ate: z.iso.date({ error: "Data final inválida." }) })
  .strict()
  .refine((p) => p.de <= p.ate, "A data inicial vem antes da final.");

/**
 * O resultado da sorveteria no período (dias da loja), como linha PRÓPRIA (RC-11, RC-15): o dinheiro vem do financeiro
 * (origem `sorveteria_dia`); atendimentos, peso e a origem de cada dia vêm da última versão gravada. Não sabe de que
 * fonte veio cada número além do texto da origem: trocar a fonte não muda o painel. Só quem vê o faturamento.
 */
export async function resultadoDaSorveteria(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaSorveteria> {
  const quem = await exigirNaUnidade(db, ator, "faturamento.ver");
  const p = validar(esquemaPeriodo, dados);
  const u = quem.unidadeId;
  const dinheiro = (
    await sql<{ dia: string; forma: FormaDaSorveteria; valor: string }>`
      SELECT to_char(l.competencia, 'YYYY-MM-DD') AS dia, l.forma, sum(l.valor_centavos)::text AS valor
      FROM fin_lancamento_linha l JOIN fin_lancamento f ON f.id = l.lancamento_id
      WHERE f.unidade_id = ${u} AND f.origem_tipo = 'sorveteria_dia' AND l.competencia BETWEEN ${p.de}::date AND ${p.ate}::date
      GROUP BY 1, 2 ORDER BY 1, 2`.execute(db)
  ).rows;
  const versoes = await versoesDosDias(db, u, p.de, p.ate);
  const porDia = new Map<string, VersaoSql[]>();
  for (const v of versoes) porDia.set(v.dia, [...(porDia.get(v.dia) ?? []), v]);
  const formasDoDia = new Map<string, Map<FormaDaSorveteria, number>>();
  for (const x of dinheiro) {
    const m = formasDoDia.get(x.dia) ?? new Map<FormaDaSorveteria, number>();
    m.set(x.forma, (m.get(x.forma) ?? 0) + Number(x.valor));
    formasDoDia.set(x.dia, m);
  }
  const diasComAlgo = [...new Set([...porDia.keys(), ...formasDoDia.keys()])].sort();
  const dias: DiaDaSorveteria[] = diasComAlgo.map((dia) => {
    const vs = porDia.get(dia) ?? [];
    const ultima = vs[0];
    const formas = formasDoDia.get(dia) ?? new Map<FormaDaSorveteria, number>();
    const porForma = FORMAS_DA_SORVETERIA.filter((f) => (formas.get(f) ?? 0) !== 0).map((f) => ({ forma: f, centavos: formas.get(f)! }));
    return {
      dia,
      totalCentavos: porForma.reduce((s, f) => s + f.centavos, 0),
      porForma,
      atendimentos: ultima?.atendimentos ?? 0,
      pesoGramas: ultima?.peso_gramas ?? null,
      origem: ultima ? textoDaOrigem(ultima.fonte, ultima.por, ultima.em_dia) : "origem: sistema da franquia",
      correcoes: Math.max(0, (ultima?.versao ?? 1) - 1),
      versoes: vs.map((v) => daVersao(v, true)),
    };
  });
  const totalCentavos = dias.reduce((s, d) => s + d.totalCentavos, 0);
  const atendimentos = dias.reduce((s, d) => s + d.atendimentos, 0);
  const comPeso = dias.filter((d) => d.pesoGramas !== null);
  const somaFormas = new Map<FormaDaSorveteria, number>();
  for (const d of dias) for (const f of d.porForma) somaFormas.set(f.forma, (somaFormas.get(f.forma) ?? 0) + f.centavos);

  // Dias sem lançamento que ainda dá para lançar: do primeiro lançamento da loja (ou do começo do período, ou do mais
  // antigo que ainda se lança, hoje − 31) até ontem. Mais antigo que isso não entra: não teria como lançar.
  const faltam = (
    await sql<{ d: string }>`
      WITH b AS (
        SELECT (SELECT min(dia) FROM sorveteria_fechamento WHERE unidade_id = ${u}) AS primeiro,
          (SELECT (now() AT TIME ZONE fuso_horario)::date - 1 FROM unidade WHERE id = ${u}) AS ontem,
          (SELECT (now() AT TIME ZONE fuso_horario)::date - ${DIAS_PARA_LANCAR}::int FROM unidade WHERE id = ${u}) AS minimo
      )
      SELECT to_char(g.d, 'YYYY-MM-DD') AS d
      FROM b, generate_series(greatest(${p.de}::date, b.primeiro, b.minimo), least(${p.ate}::date, b.ontem), interval '1 day') AS g(d)
      WHERE b.primeiro IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM sorveteria_fechamento s WHERE s.unidade_id = ${u} AND s.dia = g.d::date)
      ORDER BY g.d DESC`.execute(db)
  ).rows.map((x) => x.d);

  // O último dia lançado até o fim do período (pode ser de antes dele).
  const ultimoDia = (await sql<{ d: string | null }>`SELECT to_char(max(dia), 'YYYY-MM-DD') AS d FROM sorveteria_fechamento WHERE unidade_id = ${u} AND dia <= ${p.ate}::date`.execute(db)).rows[0]!.d;
  let ultimo: ResultadoDaSorveteria["ultimo"] = null;
  if (ultimoDia) {
    const dentro = dias.find((d) => d.dia === ultimoDia);
    if (dentro) ultimo = { dia: dentro.dia, totalCentavos: dentro.totalCentavos, atendimentos: dentro.atendimentos, origem: dentro.origem };
    else {
      const v = (await versoesDosDias(db, u, ultimoDia, ultimoDia))[0]!;
      const total = (
        await sql<{ t: string | null }>`
          SELECT sum(l.valor_centavos)::text AS t FROM fin_lancamento_linha l JOIN fin_lancamento f ON f.id = l.lancamento_id
          WHERE f.unidade_id = ${u} AND f.origem_tipo = 'sorveteria_dia' AND l.competencia = ${ultimoDia}::date`.execute(db)
      ).rows[0]!.t;
      ultimo = { dia: ultimoDia, totalCentavos: Number(total ?? 0), atendimentos: v.atendimentos, origem: textoDaOrigem(v.fonte, v.por, v.em_dia) };
    }
  }

  return {
    de: p.de,
    ate: p.ate,
    totalCentavos,
    atendimentos,
    ticketMedioCentavos: ticketMedioDaSorveteria(totalCentavos, atendimentos),
    pesoGramas: comPeso.length ? comPeso.reduce((s, d) => s + d.pesoGramas!, 0) : null,
    porForma: FORMAS_DA_SORVETERIA.filter((f) => (somaFormas.get(f) ?? 0) !== 0).map((f) => ({ forma: f, centavos: somaFormas.get(f)! })),
    dias,
    faltam,
    ultimo,
  };
}
