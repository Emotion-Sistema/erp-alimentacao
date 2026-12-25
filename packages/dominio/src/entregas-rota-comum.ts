/**
 * Tempo de rota GRÁTIS, sem mapa (E29 parte 4, decisão 0073; ideia nº 23): a conta da ordem sugerida das paradas, da
 * previsão de cada parada e da volta do motoboy, só com o tempo de cada bairro. Sem banco: vai para o navegador e serve à
 * gestão (caixa e motoboy) e à loja (a página do pedido) com a MESMA conta. Nada de serviço de mapa (H15: "Mapa fica para
 * depois").
 *
 * O tempo de um bairro (H51):
 * - o **tempo real** do bairro, quando há pelo menos `AMOSTRAS_MINIMAS` entregas nos últimos `DIAS_DO_HISTORICO` dias: o do
 *   meio (mediana) do tempo do Saí até o Entregue da primeira parada de cada saída, pela hora do servidor (nunca a hora do
 *   aparelho, `tocado_em`; 0073 §2b item 9). O do meio, e não a média simples: um Entregue esquecido por uma hora não puxa
 *   a conta de todos;
 * - senão, o **tempo cadastrado** do bairro na tela Loja online (maior que zero);
 * - senão, **sem tempo**: a parada (e as depois dela) fica sem previsão. Zero no cadastro conta como "sem tempo" (nenhuma
 *   entrega leva zero minuto).
 *
 * A conta das paradas (H52), na ordem da saída, a partir do Saí:
 * - a 1ª parada leva o tempo do bairro dela;
 * - cada parada seguinte no MESMO bairro da anterior leva `MINUTOS_NO_MESMO_BAIRRO` (a porta e a volta no quarteirão);
 * - cada parada seguinte em OUTRO bairro leva o tempo desse bairro (sem mapa, não se sabe o caminho entre dois bairros: a
 *   conta é a de quem sai da loja, que fica do lado de quem espera menos do que o prometido);
 * - parada já terminada (Entregue ou Não entregue): vale a hora em que terminou, e as seguintes contam dali;
 * - parada em que o motoboy tocou Cheguei: ele está na porta; as seguintes contam da hora do Cheguei mais
 *   `MINUTOS_NA_PORTA`;
 * - se a previsão de uma parada já passou e ela não terminou, as seguintes contam de AGORA (ele está atrasado nesta);
 * - a volta: depois da última parada, o tempo do bairro dela de novo (o caminho de volta para a loja).
 *
 * A ordem sugerida (H50): o bairro mais perto primeiro (o menor tempo), as paradas do mesmo bairro juntas, os sem tempo no
 * fim. Com a conta acima, é a ordem em que a soma das esperas dos clientes é a menor.
 */

/** Entregas de antes que valem para o tempo real de um bairro (H51). */
export const AMOSTRAS_MINIMAS = 5;
/** Até quantos dias para trás o tempo real olha (H51). */
export const DIAS_DO_HISTORICO = 60;
/** Uma parada no mesmo bairro da anterior (H52). */
export const MINUTOS_NO_MESMO_BAIRRO = 5;
/** Depois do Cheguei, o motoboy fica na porta este tempo, em média (H52). */
export const MINUTOS_NA_PORTA = 3;
/** Uma amostra do tempo real só vale até este tempo (o mesmo teto do cadastro, 180 min): acima, foi esquecimento. */
export const MINUTOS_MAXIMOS = 180;

/** O tempo de um bairro, com de onde veio. */
export type TempoDoBairro = {
  /** Minutos que valem para a conta (nulo: sem tempo). */
  minutos: number | null;
  origem: "historico" | "cadastro" | "sem_tempo";
  /** O tempo cadastrado na Loja online (nulo ou zero: não cadastrado). */
  cadastroMin: number | null;
  /** O tempo real pelo histórico (nulo: menos de `AMOSTRAS_MINIMAS` entregas). */
  historicoMin: number | null;
  /** Quantas entregas entraram no tempo real. */
  amostras: number;
};

/** Qual tempo vale para um bairro (H51). */
export function tempoQueVale(cadastroMin: number | null, historico: { minutos: number; amostras: number } | null): TempoDoBairro {
  const amostras = historico?.amostras ?? 0;
  const historicoMin = historico && amostras >= AMOSTRAS_MINIMAS ? Math.max(1, Math.round(historico.minutos)) : null;
  const cadastro = cadastroMin && cadastroMin > 0 ? cadastroMin : null;
  if (historicoMin !== null) return { minutos: historicoMin, origem: "historico", cadastroMin: cadastro, historicoMin, amostras };
  if (cadastro !== null) return { minutos: cadastro, origem: "cadastro", cadastroMin: cadastro, historicoMin: null, amostras };
  return { minutos: null, origem: "sem_tempo", cadastroMin: null, historicoMin: null, amostras };
}

/** Uma parada da saída para a conta. */
export type ParadaParaAConta = {
  /** De quem é (o pedido ou a entrega). */
  id: number;
  bairroId: number | null;
  minutos: number | null;
  /** Quando terminou (Entregue ou Não entregue), em ms; nulo: não terminou. */
  terminouEm?: number | null;
  /** Quando o motoboy tocou Cheguei, em ms. */
  chegueiEm?: number | null;
  /** Tirada ou cancelada: não entra na conta (não tem caminho). */
  fora?: boolean;
};

export type PrevisaoDaParada = {
  id: number;
  /** A hora prevista da chegada (ms); nulo: sem previsão (bairro sem tempo nesta parada ou antes). */
  previstaEm: number | null;
  /** Já terminou (a hora é a do fim). */
  terminou: boolean;
};

const MIN = 60_000;

/**
 * A previsão de cada parada a partir do Saí (`saiuEm`, ms; pela hora do servidor) e a volta do motoboy à loja. `agora`: a hora
 * do servidor (ms). Sem o Saí, a conta começa de `agora` (a saída ainda vai sair: as durações valem do mesmo jeito).
 */
export function preverParadas(paradas: readonly ParadaParaAConta[], saiuEm: number | null, agora: number): { paradas: PrevisaoDaParada[]; voltaEm: number | null } {
  let t: number | null = saiuEm ?? agora;
  let anterior: ParadaParaAConta | null = null;
  const saida: PrevisaoDaParada[] = [];
  for (const p of paradas) {
    if (p.fora) {
      saida.push({ id: p.id, previstaEm: null, terminou: true });
      continue;
    }
    if (p.terminouEm != null) {
      saida.push({ id: p.id, previstaEm: p.terminouEm, terminou: true });
      t = p.terminouEm;
      anterior = p;
      continue;
    }
    if (p.chegueiEm != null) {
      saida.push({ id: p.id, previstaEm: p.chegueiEm, terminou: false });
      t = Math.max(p.chegueiEm + MINUTOS_NA_PORTA * MIN, agora);
      anterior = p;
      continue;
    }
    const trecho = anterior && anterior.bairroId !== null && anterior.bairroId === p.bairroId ? MINUTOS_NO_MESMO_BAIRRO : p.minutos;
    if (t === null || trecho === null) {
      t = null;
      saida.push({ id: p.id, previstaEm: null, terminou: false });
      anterior = p;
      continue;
    }
    const prevista: number = t + trecho * MIN;
    saida.push({ id: p.id, previstaEm: prevista, terminou: false });
    // Atrasado nesta parada (a hora prevista passou): as seguintes contam de agora.
    t = Math.max(prevista, agora);
    anterior = p;
  }
  const ultima = [...paradas].reverse().find((p) => !p.fora);
  const voltaEm = ultima && t !== null && ultima.minutos !== null ? t + ultima.minutos * MIN : null;
  return { paradas: saida, voltaEm };
}

/**
 * A ordem sugerida das paradas (H50): o bairro de menor tempo primeiro, as do mesmo bairro juntas, as sem tempo no fim; no
 * empate, a ordem de chegada (o `id`). Devolve os ids na ordem.
 */
export function ordemSugerida<T extends { id: number; bairroId: number | null; bairro: string; minutos: number | null }>(paradas: readonly T[]): number[] {
  return [...paradas]
    .sort(
      (a, b) =>
        (a.minutos ?? Number.POSITIVE_INFINITY) - (b.minutos ?? Number.POSITIVE_INFINITY) ||
        a.bairro.localeCompare(b.bairro, "pt-BR") ||
        (a.bairroId ?? 0) - (b.bairroId ?? 0) ||
        a.id - b.id,
    )
    .map((p) => p.id);
}

/** Quanto tempo a saída inteira leva, do Saí à volta, na ordem dada (minutos; nulo: algum bairro sem tempo). */
export function duracaoDaSaida(paradas: readonly ParadaParaAConta[]): number | null {
  const { voltaEm } = preverParadas(paradas, 0, 0);
  return voltaEm === null ? null : Math.round(voltaEm / MIN);
}

/** "15 min (tempo real de 12 entregas)", "20 min (cadastrado)", "sem tempo". */
export function textoDoTempo(t: TempoDoBairro): string {
  if (t.minutos === null) return "sem tempo";
  return t.origem === "historico" ? `${t.minutos} min (real, de ${t.amostras} entregas)` : `${t.minutos} min (cadastrado)`;
}
