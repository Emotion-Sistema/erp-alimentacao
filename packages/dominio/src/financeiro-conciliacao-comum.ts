/**
 * A conciliação do extrato (E30 PR 14; decisão 0079, adendo do PR 14; H8 do plano): o que a tela e o servidor dividem. Sem banco.
 *
 * - Os pares: a saída da conta e o pagamento de uma conta a pagar que saiu dela (`baixa`); a entrada e os valores a receber do
 *   cartão e do vale (`recebivel`, um ou vários: o repasse que junta as vendas de um dia, D129); a entrada que é o dinheiro do cofre
 *   depositado (`deposito_cofre`, D130); a saída de uma conta e a entrada noutra conta da loja (`transferencia`, o repasse do
 *   Mercado Pago para o banco, D131); a entrada e o aporte de um sócio que entrou nela (`aporte_socio`, só para quem vê o movimento
 *   dos sócios, R6; D145). O extrato e o sistema têm sempre o mesmo sinal (D141).
 * - A sugestão (H8): valor exato e dia perto (até 3 dias úteis; no cartão, até 2 da data prevista). Nunca concilia sozinha: a pessoa
 *   confirma, uma a uma ou "confirmar os exatos" (valor E dia iguais, e sem outra sugestão disputando a linha ou o item).
 * - As divergências: a linha do extrato sem par há mais de 5 dias úteis (até hoje); o pagamento ou o valor a receber sem par há
 *   mais de 5 dias úteis do último dia de extrato importado da conta; a conciliação confirmada com valor diferente.
 * - Dia útil: segunda a sexta. Feriado não entra (não inventamos calendário, como a D77); a folga cobre o feriado.
 */

export const TIPOS_DE_CONCILIACAO = ["baixa", "recebivel", "deposito_cofre", "transferencia", "aporte_socio"] as const;
export type TipoDeConciliacao = (typeof TIPOS_DE_CONCILIACAO)[number];

export const NOME_DO_TIPO_DE_CONCILIACAO: Readonly<Record<TipoDeConciliacao, string>> = {
  baixa: "Pagamento de conta a pagar",
  recebivel: "Valor a receber do cartão ou do vale",
  deposito_cofre: "Depósito do dinheiro do cofre",
  transferencia: "Transferência entre contas (ex.: repasse do Mercado Pago)",
  aporte_socio: "Aporte de sócio",
};

export const LIMITES_DA_CONCILIACAO = {
  /** Até quantos dias úteis entre a linha e o pagamento (ou a outra ponta da transferência) a sugestão aparece (H8). */
  diasUteisDaSugestao: 3,
  /** No cartão e no vale: até quantos dias úteis da data prevista (H8; a folga da D77). */
  diasUteisDoCartao: 2,
  /** Sem par por mais que isto, vira divergência (H8). */
  diasUteisParaDivergir: 5,
  /** Dois trechos de extrato importado separados por até isto (dias úteis) contam como um só (a virada do mês com fim de semana; D148). */
  diasUteisDeFolgaNaCobertura: 5,
  /** O período que a leitura mostra de uma vez (dias corridos). */
  periodoMaximoDias: 93,
  /** Quantos pagamentos ou valores a receber numa conciliação (o repasse de um dia cabe com folga). */
  itensMaximo: 500,
  /** Quantos pares num "confirmar os exatos". */
  exatosPorVez: 200,
  /** Quantas linhas do extrato e itens do sistema a leitura traz (mais que isso: período menor). */
  linhasPorLeitura: 5000,
  itensPorLeitura: 20_000,
  /** As melhores sugestões de cada linha, e o teto de todas de uma vez (D142). */
  sugestoesPorLinha: 5,
  sugestoesMaximo: 2_000,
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

/** O tipo neutro da conciliação do aporte do sócio, para quem não vê o movimento dos sócios (R6; revisão do PR 802, B3; D147). */
export const TIPO_RESTRITO = "restrita" as const;
export const AVISO_DA_CONCILIACAO_RESTRITA = "Conciliada; só os sócios veem.";

export type ConciliacaoResumida = {
  id: number;
  /** "restrita": a conciliação do aporte do sócio, para quem não vê o movimento dos sócios (sem observação, autor nem itens). */
  tipo: TipoDeConciliacao | typeof TIPO_RESTRITO;
  origem: "uma" | "exatos";
  valorExtratoCentavos: number;
  valorSistemaCentavos: number;
  diferencaCentavos: number;
  observacao: string | null;
  /** As linhas do extrato dela: a conciliada e, na transferência, a da outra conta. */
  linhas: { id: number; contaId: number; conta: string; dia: string; valorCentavos: number; descricao: string; papel: "extrato" | "par" }[];
  itens: { baixaId: number | null; recebivelId: number | null; socioMovimentoId: number | null; previstoVersao: number | null; valorCentavos: number }[];
  /** Na restrita: o aviso "Conciliada; só os sócios veem." */
  aviso?: string;
  /** Quem conciliou (nulo na restrita). */
  por: string | null;
  em: string;
  /** Desfeita: o motivo e quem (nulos na restrita). */
  desfeita: { motivo: string | null; por: string | null; em: string } | null;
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

/** O aporte de um sócio que entrou nesta conta (0220): só para quem vê o movimento dos sócios (R6). */
export type AporteParaConciliar = {
  socioMovimentoId: number;
  socio: string;
  dia: string;
  valorCentavos: number;
  descricao: string;
  conciliacaoId: number | null;
};

/** A outra ponta possível de uma transferência: uma linha sem par de outra conta de banco da loja. */
export type LinhaDeOutraConta = { id: number; contaId: number; conta: string; dia: string; valorCentavos: number; descricao: string };

export type SugestaoDePar = {
  linhaId: number;
  tipo: TipoDeConciliacao;
  baixaIds: number[];
  recebivelIds: number[];
  /** Os aportes dos sócios (só aparecem para quem vê o movimento dos sócios). */
  aporteIds: number[];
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
  /**
   * Pagamentos, valores a receber e aportes sem par, num dia COBERTO pelo extrato importado da conta, com mais de 5 dias úteis de
   * extrato importado depois dele, sem buraco (L1 da revisão do PR 802).
   */
  semParNoExtrato: { tipo: "baixa" | "recebivel" | "aporte_socio"; id: number; dia: string; valorCentavos: number; diasUteis: number }[];
  /**
   * O que está sem par e não dá para conferir: não há extrato importado onde a linha dele cairia (um buraco entre as importações, o
   * fim de um trecho sem continuação, ou antes da primeira importação). Por janela de dias sem extrato (`de`/`ate`; nulo = sem
   * limite), para a pessoa importar o extrato que falta (revisão do PR 802, B4; D148).
   */
  semExtratoParaConferir: { de: string | null; ate: string | null; itens: { tipo: "baixa" | "recebivel" | "aporte_socio"; id: number; dia: string; valorCentavos: number }[] }[];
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
  /** Os aportes dos sócios que entraram nesta conta (vazio para quem não vê o movimento dos sócios). */
  aportes: AporteParaConciliar[];
  /** As linhas de outras contas que alguma sugestão de transferência usa. */
  outrasLinhas: LinhaDeOutraConta[];
  sugestoes: SugestaoDePar[];
  /** Há item sem extrato para conferir: nulo, ou o aviso para importar o extrato dos dias indicados (D148). */
  avisoDeExtrato: string | null;
  /** Passou do limite de sugestões: nulo, ou o aviso para filtrar o período ou a conta (D142). */
  avisoDeSugestoes: string | null;
  divergencias: DivergenciasDaConciliacao;
  /** Os depósitos do cofre do período (em todas as contas de banco da loja), para a tela mostrar (D130 ajustada). */
  depositosDoCofre: { lista: { conciliacaoId: number; linhaId: number; contaId: number; conta: string; dia: string; valorCentavos: number; observacao: string; por: string; em: string }[]; totalCentavos: number };
  conciliacoes: ConciliacaoResumida[];
  /** A leitura parou no limite (linhas ou itens): escolha um período menor. */
  cortada: boolean;
  podeConciliar: boolean;
  /** Vê e concilia o aporte dos sócios (`financeiro.socios`). */
  veSocios: boolean;
};

// ---------------------------------------------------------------- a sugestão (H8)

type ParaSugerir = {
  linhas: Pick<LinhaParaConciliar, "id" | "dia" | "valorCentavos" | "conciliacaoId">[];
  pagamentos: Pick<PagamentoParaConciliar, "baixaId" | "dia" | "valorCentavos" | "conciliacaoId">[];
  recebiveis: Pick<RecebivelParaConciliar, "recebivelId" | "dataPrevista" | "liquidoCentavos" | "maquininha" | "forma" | "bandeira" | "conciliacaoId">[];
  outrasLinhas: Pick<LinhaDeOutraConta, "id" | "dia" | "valorCentavos">[];
  /** Os aportes dos sócios desta conta (só para quem vê o movimento dos sócios; vazio para os outros). */
  aportes?: Pick<AporteParaConciliar, "socioMovimentoId" | "dia" | "valorCentavos" | "conciliacaoId">[];
};

export type SugestoesDePar = {
  sugestoes: SugestaoDePar[];
  /** Quantas sugestões havia ao todo (antes dos limites por linha e do total). */
  total: number;
  /** Passou do limite: há mais sugestões do que as mostradas (filtre o período ou a conta). */
  cortadas: boolean;
};

export const AVISO_DE_SUGESTOES_CORTADAS = "Há mais sugestões do que as mostradas: filtre o período ou a conta.";

/**
 * As sugestões de par para as linhas sem conciliação (H8): valor exato (o mesmo valor é também o mesmo sinal: a saída com o que
 * saiu, a entrada com o que entrou) e dia perto. Os grupos (N para 1, D129): os pagamentos do mesmo dia que somam a linha; os
 * valores a receber da mesma data prevista que somam a linha (todos do dia; da mesma maquininha e forma; e da mesma bandeira). Só
 * os itens sem conciliação. Até 5 por linha (as melhores) e 2.000 ao todo (D142); "confirmável" conta TODAS, também as que ficaram
 * de fora, para nunca confirmar de uma vez um par ambíguo. Uma função pura, a mesma no servidor e nos testes.
 */
export function sugerirPares(d: ParaSugerir): SugestoesDePar {
  const L = LIMITES_DA_CONCILIACAO;
  const livres = d.linhas.filter((l) => l.conciliacaoId === null);
  const pagamentos = d.pagamentos.filter((p) => p.conciliacaoId === null);
  const recebiveis = d.recebiveis.filter((r) => r.conciliacaoId === null && r.dataPrevista !== null && r.liquidoCentavos !== null) as (ParaSugerir["recebiveis"][number] & {
    dataPrevista: string;
    liquidoCentavos: number;
  })[];
  const aportes = (d.aportes ?? []).filter((a) => a.conciliacaoId === null);

  // Os candidatos: um item sozinho, ou um grupo (a soma), cada um com UM dia; o índice é por valor e por dia.
  type Candidato = { tipo: TipoDeConciliacao; baixaIds: number[]; recebivelIds: number[]; aporteIds: number[]; parLinhaId: number | null; dia: string; valor: number; folga: number };
  const candidatos: Candidato[] = [];
  const novo = (c: Partial<Candidato> & Pick<Candidato, "tipo" | "dia" | "valor" | "folga">) => candidatos.push({ baixaIds: [], recebivelIds: [], aporteIds: [], parLinhaId: null, ...c });
  for (const p of pagamentos) novo({ tipo: "baixa", baixaIds: [p.baixaId], dia: p.dia, valor: p.valorCentavos, folga: L.diasUteisDaSugestao });
  const pagamentosPorDia = new Map<string, typeof pagamentos>();
  for (const p of pagamentos) {
    const g = pagamentosPorDia.get(p.dia);
    if (g) g.push(p);
    else pagamentosPorDia.set(p.dia, [p]);
  }
  for (const grupo of pagamentosPorDia.values())
    if (grupo.length >= 2 && grupo.length <= L.itensMaximo)
      novo({ tipo: "baixa", baixaIds: grupo.map((p) => p.baixaId), dia: grupo[0]!.dia, valor: grupo.reduce((a, p) => a + p.valorCentavos, 0), folga: L.diasUteisDaSugestao });
  for (const r of recebiveis) novo({ tipo: "recebivel", recebivelIds: [r.recebivelId], dia: r.dataPrevista, valor: r.liquidoCentavos, folga: L.diasUteisDoCartao });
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
    novo({ tipo: "recebivel", recebivelIds: ids, dia: g[0]!.dataPrevista, valor: g.reduce((a, r) => a + r.liquidoCentavos, 0), folga: L.diasUteisDoCartao });
  }
  for (const a of aportes) novo({ tipo: "aporte_socio", aporteIds: [a.socioMovimentoId], dia: a.dia, valor: a.valorCentavos, folga: L.diasUteisDaSugestao });
  // A outra ponta da transferência: o valor com o sinal trocado (a saída de uma conta é a entrada da outra).
  for (const o of d.outrasLinhas) novo({ tipo: "transferencia", parLinhaId: o.id, dia: o.dia, valor: -o.valorCentavos, folga: L.diasUteisDaSugestao });

  const indice = new Map<number, Map<number, number[]>>();
  candidatos.forEach((c, i) => {
    const porDia = indice.get(c.valor) ?? new Map<number, number[]>();
    indice.set(c.valor, porDia);
    const dia = emDias(c.dia);
    const lista = porDia.get(dia);
    if (lista) lista.push(i);
    else porDia.set(dia, [i]);
  });
  // Todas as que servem, por linha (o índice e a distância), e quantas vezes cada item aparece.
  const chavesDe = (c: Candidato) => [...c.baixaIds.map((i) => `b${i}`), ...c.recebivelIds.map((i) => `r${i}`), ...c.aporteIds.map((i) => `a${i}`), ...(c.parLinhaId ? [`l${c.parLinhaId}`] : [])];
  const usosPorChave = new Map<string, number>();
  const porLinha: { l: (typeof livres)[number]; achados: { i: number; distancia: number; exata: boolean }[] }[] = [];
  for (const l of livres) {
    const porDia = indice.get(l.valorCentavos);
    if (!porDia) continue;
    const achados: { i: number; distancia: number; exata: boolean }[] = [];
    const diaDaLinha = emDias(l.dia);
    // 3 dias úteis cabem em 7 corridos (o fim de semana no meio).
    for (let k = -7; k <= 7; k++)
      for (const i of porDia.get(diaDaLinha + k) ?? []) {
        const c = candidatos[i]!;
        const distancia = diasUteisEntre(l.dia, c.dia);
        if (distancia > c.folga) continue;
        achados.push({ i, distancia, exata: c.dia === l.dia });
        for (const ch of chavesDe(c)) usosPorChave.set(ch, (usosPorChave.get(ch) ?? 0) + 1);
      }
    if (achados.length) porLinha.push({ l, achados });
  }
  let total = 0;
  const escolhidas: SugestaoDePar[] = [];
  for (const { l, achados } of porLinha) {
    total += achados.length;
    const unica = achados.length === 1;
    achados.sort((a, b) => Number(b.exata) - Number(a.exata) || a.distancia - b.distancia || chavesDe(candidatos[a.i]!).length - chavesDe(candidatos[b.i]!).length || a.i - b.i);
    for (const a of achados.slice(0, L.sugestoesPorLinha)) {
      const c = candidatos[a.i]!;
      escolhidas.push({
        linhaId: l.id,
        tipo: c.tipo,
        baixaIds: c.baixaIds,
        recebivelIds: c.recebivelIds,
        aporteIds: c.aporteIds,
        parLinhaId: c.parLinhaId,
        valorSistemaCentavos: c.valor,
        distanciaDiasUteis: a.distancia,
        exata: a.exata,
        // Exata, a única da linha, e cada item (ou a outra ponta) só nesta sugestão (contando todas, também as cortadas).
        confirmavel: a.exata && unica && chavesDe(c).every((k) => usosPorChave.get(k) === 1),
      });
    }
  }
  const ordem = (a: SugestaoDePar, b: SugestaoDePar) =>
    a.linhaId - b.linhaId || Number(b.exata) - Number(a.exata) || a.distanciaDiasUteis - b.distanciaDiasUteis || a.baixaIds.length + a.recebivelIds.length - (b.baixaIds.length + b.recebivelIds.length);
  // O teto: ficam as confirmáveis, depois as exatas, depois as mais perto.
  const cortadas = escolhidas.length > L.sugestoesMaximo || total > escolhidas.length;
  const ficam =
    escolhidas.length > L.sugestoesMaximo
      ? [...escolhidas].sort((a, b) => Number(b.confirmavel) - Number(a.confirmavel) || Number(b.exata) - Number(a.exata) || a.distanciaDiasUteis - b.distanciaDiasUteis || a.linhaId - b.linhaId).slice(0, L.sugestoesMaximo)
      : escolhidas;
  return { sugestoes: ficam.sort(ordem), total, cortadas };
}

// ---------------------------------------------------------------- a cobertura do extrato (L1 e B4 da revisão do PR 802)

export type TrechoDeExtrato = { inicio: string; fim: string };

const umDia = (dia: string, k: number) => new Date(Date.parse(`${dia}T00:00:00Z`) + k * DIA_MS).toISOString().slice(0, 10);

/**
 * Os trechos de dias cobertos pelo extrato importado de uma conta: os períodos das importações que valem, juntados quando se
 * cruzam, se tocam ou ficam a até 5 dias úteis um do outro (o extrato de outubro termina na sexta 30 e o de novembro começa na
 * segunda 2: os dias sem lançamento no meio estão cobertos; D148).
 */
export function juntarPeriodos(periodos: TrechoDeExtrato[]): TrechoDeExtrato[] {
  const trechos: TrechoDeExtrato[] = [];
  for (const p of [...periodos].sort((a, b) => a.inicio.localeCompare(b.inicio) || a.fim.localeCompare(b.fim))) {
    const ultimo = trechos[trechos.length - 1];
    if (ultimo && (p.inicio <= umDia(ultimo.fim, 1) || diasUteisEntre(ultimo.fim, p.inicio) <= LIMITES_DA_CONCILIACAO.diasUteisDeFolgaNaCobertura)) {
      if (p.fim > ultimo.fim) ultimo.fim = p.fim;
    } else trechos.push({ ...p });
  }
  return trechos;
}

/**
 * Onde fica um item sem par em relação ao extrato importado: divergente (o dia está coberto e há mais de 5 dias úteis cobertos
 * depois dele, sem buraco) ou sem extrato para conferir, com a janela de dias sem extrato onde a linha dele cairia (o buraco em que
 * o dia está, ou o que vem depois do trecho cujo fim está a até 5 dias úteis do item). Nada some (D148).
 */
export function ondeFicaNaCobertura(trechos: TrechoDeExtrato[], dia: string): { divergente: true; diasUteis: number } | { divergente: false; de: string | null; ate: string | null } {
  const D = LIMITES_DA_CONCILIACAO.diasUteisParaDivergir;
  const i = trechos.findIndex((t) => t.inicio <= dia && dia <= t.fim);
  if (i >= 0) {
    const t = trechos[i]!;
    const uteis = diasUteisEntre(dia, t.fim);
    if (uteis > D) return { divergente: true, diasUteis: uteis };
    const seguinte = trechos[i + 1];
    return { divergente: false, de: umDia(t.fim, 1), ate: seguinte ? umDia(seguinte.inicio, -1) : null };
  }
  const antes = [...trechos].reverse().find((t) => t.fim < dia);
  const depois = trechos.find((t) => t.inicio > dia);
  return { divergente: false, de: antes ? umDia(antes.fim, 1) : null, ate: depois ? umDia(depois.inicio, -1) : null };
}

export const AVISO_DE_EXTRATO_QUE_FALTA = "Há itens sem extrato importado para conferir: importe o extrato dos dias indicados.";
