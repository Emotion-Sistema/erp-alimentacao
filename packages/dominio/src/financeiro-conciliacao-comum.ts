/**
 * A conciliação do extrato (E30 PR 14; decisão 0079, adendo do PR 14; H8 do plano): o que a tela e o servidor dividem. Sem banco.
 *
 * - Os pares: a saída da conta e o pagamento de uma conta a pagar que saiu dela (`baixa`); a entrada e os valores a receber do
 *   cartão e do vale (`recebivel`, um ou vários: o repasse que junta as vendas de um dia, D129); a entrada que é o dinheiro do cofre
 *   depositado (`deposito_cofre`, D130); a saída de uma conta e a entrada noutra conta da loja (`transferencia`, o repasse do
 *   Mercado Pago para o banco, D131).
 * - A sugestão (H8): valor exato e dia perto (até 3 dias úteis; no cartão, até 2 da data prevista). Nunca concilia sozinha: a pessoa
 *   confirma, uma a uma ou "confirmar os exatos" (valor E dia iguais, e sem outra sugestão disputando a linha ou o item).
 * - As divergências: a linha do extrato sem par há mais de 5 dias úteis (até hoje); o pagamento ou o valor a receber sem par há
 *   mais de 5 dias úteis do último dia de extrato importado da conta; a conciliação confirmada com valor diferente.
 * - Dia útil: segunda a sexta. Feriado não entra (não inventamos calendário, como a D77); a folga cobre o feriado.
 */

export const TIPOS_DE_CONCILIACAO = ["baixa", "recebivel", "deposito_cofre", "transferencia"] as const;
export type TipoDeConciliacao = (typeof TIPOS_DE_CONCILIACAO)[number];

export const NOME_DO_TIPO_DE_CONCILIACAO: Readonly<Record<TipoDeConciliacao, string>> = {
  baixa: "Pagamento de conta a pagar",
  recebivel: "Valor a receber do cartão ou do vale",
  deposito_cofre: "Depósito do dinheiro do cofre",
  transferencia: "Transferência entre contas (ex.: repasse do Mercado Pago)",
};

export const LIMITES_DA_CONCILIACAO = {
  /** Até quantos dias úteis entre a linha e o pagamento (ou a outra ponta da transferência) a sugestão aparece (H8). */
  diasUteisDaSugestao: 3,
  /** No cartão e no vale: até quantos dias úteis da data prevista (H8; a folga da D77). */
  diasUteisDoCartao: 2,
  /** Sem par por mais que isto, vira divergência (H8). */
  diasUteisParaDivergir: 5,
  /** O período que a leitura mostra de uma vez (dias corridos). */
  periodoMaximoDias: 93,
  /** Quantos pagamentos ou valores a receber numa conciliação (o repasse de um dia cabe com folga). */
  itensMaximo: 500,
  /** Quantos pares num "confirmar os exatos". */
  exatosPorVez: 200,
  /** Quantas linhas do extrato e itens do sistema a leitura traz (mais que isso: período menor). */
  linhasPorLeitura: 5000,
  itensPorLeitura: 20_000,
  observacaoMinima: 3,
  observacaoMaxima: 300,
} as const;

// ---------------------------------------------------------------- dias úteis

const DIA_MS = 86_400_000;
const emDias = (dia: string) => Math.round(Date.parse(`${dia}T00:00:00Z`) / DIA_MS);

/** Dias corridos de `a` até `b` (pode ser negativo). */
export function diasCorridosEntre(a: string, b: string): number {
  return emDias(b) - emDias(a);
}

/**
 * Quantos dias úteis (segunda a sexta) há entre dois dias: os dias úteis depois do mais antigo, até o mais novo, inclusive.
 * Sexta e a segunda seguinte: 1. Sábado e segunda: 1. O mesmo dia: 0. Sem feriados (D77).
 */
export function diasUteisEntre(a: string, b: string): number {
  let de = emDias(a);
  let ate = emDias(b);
  if (de > ate) [de, ate] = [ate, de];
  const total = ate - de;
  // 01/01/1970 foi quinta: (dia + 4) % 7 dá 0 = domingo ... 6 = sábado.
  const semana = (d: number) => (((d + 4) % 7) + 7) % 7;
  let uteis = Math.floor(total / 7) * 5;
  for (let d = de + Math.floor(total / 7) * 7 + 1; d <= ate; d++) {
    const s = semana(d);
    if (s !== 0 && s !== 6) uteis++;
  }
  return uteis;
}

// ---------------------------------------------------------------- o que a leitura traz

export type ConciliacaoResumida = {
  id: number;
  tipo: TipoDeConciliacao;
  origem: "uma" | "exatos";
  valorExtratoCentavos: number;
  valorSistemaCentavos: number;
  diferencaCentavos: number;
  observacao: string | null;
  /** As linhas do extrato dela: a conciliada e, na transferência, a da outra conta. */
  linhas: { id: number; contaId: number; conta: string; dia: string; valorCentavos: number; descricao: string; papel: "extrato" | "par" }[];
  itens: { baixaId: number | null; recebivelId: number | null; previstoVersao: number | null; valorCentavos: number }[];
  por: string;
  em: string;
  desfeita: { motivo: string; por: string; em: string } | null;
};

export type LinhaParaConciliar = {
  id: number;
  importacaoId: number;
  linhaNoArquivo: number;
  dia: string;
  valorCentavos: number;
  descricao: string;
  identificador: string | null;
  /** A conciliação em vigor desta linha (nula: sem par). */
  conciliacaoId: number | null;
};

export type PagamentoParaConciliar = {
  baixaId: number;
  contaAPagarId: number;
  parcela: number;
  descricao: string;
  fornecedor: string | null;
  dia: string;
  /** No sinal do extrato: o total pago (principal + juros + multa - desconto) com o sinal de saída. */
  valorCentavos: number;
  conciliacaoId: number | null;
};

export type RecebivelParaConciliar = {
  recebivelId: number;
  previstoVersao: number;
  maquininha: "caixa" | "online" | "totem";
  forma: string;
  bandeira: string | null;
  diaDaVenda: string;
  /** O dia em que cai (nulo: taxa não cadastrada). */
  dataPrevista: string | null;
  brutoCentavos: number;
  /** O líquido previsto (nulo: taxa não cadastrada; a conciliação usa o bruto e a diferença fica à vista). */
  liquidoCentavos: number | null;
  conciliacaoId: number | null;
};

/** A outra ponta possível de uma transferência: uma linha sem par de outra conta de banco da loja. */
export type LinhaDeOutraConta = { id: number; contaId: number; conta: string; dia: string; valorCentavos: number; descricao: string };

export type SugestaoDePar = {
  linhaId: number;
  tipo: TipoDeConciliacao;
  baixaIds: number[];
  recebivelIds: number[];
  parLinhaId: number | null;
  valorSistemaCentavos: number;
  /** Dias úteis entre a linha e o item mais longe dela. */
  distanciaDiasUteis: number;
  /** Valor e dia iguais. */
  exata: boolean;
  /** Exata, a única sugestão da linha, e nenhum item dela aparece em outra sugestão: entra no "confirmar os exatos". */
  confirmavel: boolean;
};

export type DivergenciasDaConciliacao = {
  /** Pagamentos e valores a receber sem par, mais de 5 dias úteis antes do último dia de extrato importado da conta. */
  semParNoExtrato: { tipo: "baixa" | "recebivel"; id: number; dia: string; valorCentavos: number; diasUteis: number }[];
  /** Linhas do extrato sem par há mais de 5 dias úteis (até hoje). */
  semParNoSistema: { linhaId: number; dia: string; valorCentavos: number; diasUteis: number }[];
  /** Conciliações em vigor com o valor do extrato diferente do valor do sistema. */
  valorDiferente: { conciliacaoId: number; linhaId: number; valorExtratoCentavos: number; valorSistemaCentavos: number; diferencaCentavos: number; observacao: string | null }[];
};

export type VisaoDaConciliacao = {
  conta: { id: number; nome: string; instituicao: string | null; ativa: boolean };
  de: string;
  ate: string;
  hoje: string;
  /** O último dia de extrato importado (que vale) desta conta; nulo: nenhum extrato. */
  extratoAte: string | null;
  linhas: LinhaParaConciliar[];
  pagamentos: PagamentoParaConciliar[];
  recebiveis: RecebivelParaConciliar[];
  /** As linhas de outras contas que alguma sugestão de transferência usa. */
  outrasLinhas: LinhaDeOutraConta[];
  sugestoes: SugestaoDePar[];
  divergencias: DivergenciasDaConciliacao;
  conciliacoes: ConciliacaoResumida[];
  /** A leitura parou no limite (linhas ou itens): escolha um período menor. */
  cortada: boolean;
  podeConciliar: boolean;
};

// ---------------------------------------------------------------- a sugestão (H8)

type ParaSugerir = {
  linhas: Pick<LinhaParaConciliar, "id" | "dia" | "valorCentavos" | "conciliacaoId">[];
  pagamentos: Pick<PagamentoParaConciliar, "baixaId" | "dia" | "valorCentavos" | "conciliacaoId">[];
  recebiveis: Pick<RecebivelParaConciliar, "recebivelId" | "dataPrevista" | "liquidoCentavos" | "maquininha" | "forma" | "bandeira" | "conciliacaoId">[];
  outrasLinhas: Pick<LinhaDeOutraConta, "id" | "dia" | "valorCentavos">[];
};

function porValor<T>(itens: T[], valor: (t: T) => number): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const t of itens) {
    const v = valor(t);
    const lista = m.get(v);
    if (lista) lista.push(t);
    else m.set(v, [t]);
  }
  return m;
}

/**
 * As sugestões de par para as linhas sem conciliação (H8): valor exato e dia perto. Os grupos (N para 1, D129): os pagamentos do
 * mesmo dia que somam a linha; os valores a receber da mesma data prevista que somam a linha (todos do dia; da mesma maquininha e
 * forma; e da mesma bandeira). Só os itens sem conciliação. Uma função pura, a mesma no servidor e nos testes.
 */
export function sugerirPares(d: ParaSugerir): SugestaoDePar[] {
  const L = LIMITES_DA_CONCILIACAO;
  const livres = d.linhas.filter((l) => l.conciliacaoId === null);
  const pagamentos = d.pagamentos.filter((p) => p.conciliacaoId === null);
  const recebiveis = d.recebiveis.filter((r) => r.conciliacaoId === null && r.dataPrevista !== null && r.liquidoCentavos !== null) as (ParaSugerir["recebiveis"][number] & {
    dataPrevista: string;
    liquidoCentavos: number;
  })[];

  // Os candidatos por valor: um item sozinho, ou um grupo (a soma).
  type Candidato = { tipo: TipoDeConciliacao; baixaIds: number[]; recebivelIds: number[]; parLinhaId: number | null; dias: string[]; valor: number; folga: number };
  const candidatos: Candidato[] = [];
  for (const p of pagamentos) candidatos.push({ tipo: "baixa", baixaIds: [p.baixaId], recebivelIds: [], parLinhaId: null, dias: [p.dia], valor: p.valorCentavos, folga: L.diasUteisDaSugestao });
  const pagamentosPorDia = porValor(pagamentos, (p) => emDias(p.dia));
  for (const grupo of pagamentosPorDia.values())
    if (grupo.length >= 2 && grupo.length <= L.itensMaximo)
      candidatos.push({ tipo: "baixa", baixaIds: grupo.map((p) => p.baixaId), recebivelIds: [], parLinhaId: null, dias: [grupo[0]!.dia], valor: grupo.reduce((a, p) => a + p.valorCentavos, 0), folga: L.diasUteisDaSugestao });
  for (const r of recebiveis) candidatos.push({ tipo: "recebivel", baixaIds: [], recebivelIds: [r.recebivelId], parLinhaId: null, dias: [r.dataPrevista], valor: r.liquidoCentavos, folga: L.diasUteisDoCartao });
  const grupos = new Map<string, typeof recebiveis>();
  for (const r of recebiveis) {
    for (const chave of [`${r.dataPrevista}`, `${r.dataPrevista}|${r.maquininha}|${r.forma}`, `${r.dataPrevista}|${r.maquininha}|${r.forma}|${r.bandeira ?? ""}`]) {
      const g = grupos.get(chave);
      if (g) g.push(r);
      else grupos.set(chave, [r]);
    }
  }
  const vistos = new Set<string>();
  for (const g of grupos.values()) {
    if (g.length < 2 || g.length > L.itensMaximo) continue;
    const ids = g.map((r) => r.recebivelId).sort((a, b) => a - b);
    const assinatura = ids.join(",");
    if (vistos.has(assinatura)) continue;
    vistos.add(assinatura);
    candidatos.push({ tipo: "recebivel", baixaIds: [], recebivelIds: ids, parLinhaId: null, dias: [g[0]!.dataPrevista], valor: g.reduce((a, r) => a + r.liquidoCentavos, 0), folga: L.diasUteisDoCartao });
  }
  // A outra ponta da transferência: o valor com o sinal trocado (a saída de uma conta é a entrada da outra).
  for (const o of d.outrasLinhas) candidatos.push({ tipo: "transferencia", baixaIds: [], recebivelIds: [], parLinhaId: o.id, dias: [o.dia], valor: -o.valorCentavos, folga: L.diasUteisDaSugestao });

  const indice = porValor(candidatos, (c) => c.valor);
  const sugestoes: SugestaoDePar[] = [];
  for (const l of livres) {
    for (const c of indice.get(l.valorCentavos) ?? []) {
      const distancia = Math.max(...c.dias.map((dia) => diasUteisEntre(l.dia, dia)));
      if (distancia > c.folga) continue;
      sugestoes.push({
        linhaId: l.id,
        tipo: c.tipo,
        baixaIds: c.baixaIds,
        recebivelIds: c.recebivelIds,
        parLinhaId: c.parLinhaId,
        valorSistemaCentavos: c.valor,
        distanciaDiasUteis: distancia,
        exata: c.dias.every((dia) => dia === l.dia),
        confirmavel: false,
      });
    }
  }
  // Confirmável: exata, a única sugestão da linha, e cada item (ou a outra ponta) só nesta sugestão.
  const usos = new Map<string, number>();
  const chavesDe = (s: SugestaoDePar) => [...s.baixaIds.map((i) => `b${i}`), ...s.recebivelIds.map((i) => `r${i}`), ...(s.parLinhaId ? [`l${s.parLinhaId}`] : [])];
  for (const s of sugestoes) for (const k of chavesDe(s)) usos.set(k, (usos.get(k) ?? 0) + 1);
  const porLinha = new Map<number, number>();
  for (const s of sugestoes) porLinha.set(s.linhaId, (porLinha.get(s.linhaId) ?? 0) + 1);
  for (const s of sugestoes) s.confirmavel = s.exata && porLinha.get(s.linhaId) === 1 && chavesDe(s).every((k) => usos.get(k) === 1);
  // As exatas primeiro; depois a mais perto; depois o menor grupo.
  return sugestoes.sort(
    (a, b) => a.linhaId - b.linhaId || Number(b.exata) - Number(a.exata) || a.distanciaDiasUteis - b.distanciaDiasUteis || a.baixaIds.length + a.recebivelIds.length - (b.baixaIds.length + b.recebivelIds.length),
  );
}
