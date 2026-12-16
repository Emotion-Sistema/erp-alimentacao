/**
 * Estimativa de tempo (E16; RC-10 §7; decisão 0037): a conta, sem banco (pode ir para o navegador e é
 * a mesma que se faz à mão).
 *
 * 1. Espera na fila de cada tipo = soma do que falta dos itens à frente ÷ capacidade do tipo (quantos
 *    itens ao mesmo tempo). Item Novo ou Na fila conta o tempo inteiro; Em preparo, o que falta no
 *    relógio (atrasado conta 1 minuto). Cada unidade conta: 2 hambúrgueres são 2 itens.
 * 2. Preparo do pedido no tipo = espera + o tempo para fazer os próprios itens com a capacidade do tipo
 *    (até a capacidade, ao mesmo tempo: vale o maior; passando dela, o maior primeiro, cada um no
 *    primeiro lugar que vagar).
 * 3. Cada área (cozinha, cafeteria) = o tipo mais demorado dela, mais a etapa fixa da área (cozinha:
 *    conferência e elevador).
 * 4. Pedido pronto = a área mais demorada ("tudo junto"), mais a embalagem na retirada.
 * Mostrado como faixa e horário arredondados pelo lado seguro: "20 a 30 min, previsto para 20:15".
 */

export type AreaDaEstimativa = "cozinha" | "cafeteria";

/**
 * De onde vem a capacidade de agora (decisão 0065): "quem_entrou" = quantas pessoas entraram nos tablets que mostram o tipo
 * (no mínimo 1); "reserva" = ninguém nos tablets da área, vale a do turno em andamento ou a do tipo.
 */
export type FonteDaCapacidade = "quem_entrou" | "reserva";

export type TipoNaConta = {
  id: number;
  nome: string;
  area: AreaDaEstimativa;
  capacidade: number;
  ativo?: boolean;
  fonte?: FonteDaCapacidade;
  /** Pessoas nos tablets que mostram o tipo agora. */
  pessoas?: number;
  /** A capacidade fixa (do turno em andamento ou do tipo), que vale quando ninguém entrou nos tablets da área. */
  reserva?: number;
};

/** O que um tipo tem à frente: a soma, em segundos de trabalho (cada unidade conta). */
export type FilaDoTipo = { tipoId: number; trabalhoS: number; pedidos: number };

/** Uma unidade do próprio pedido: o tempo que falta para fazê-la. */
export type UnidadeDoPedido = { tipoId: number; segundos: number };

export type EtapasFixas = { elevadorS: number; embalagemS: number };

export type ContaDoTipo = { tipoId: number; nome: string; area: AreaDaEstimativa; capacidade: number; esperaS: number; proprioS: number; prontoS: number };
export type ContaDaArea = { area: AreaDaEstimativa; prontoS: number; etapaS: number; totalS: number };
export type ContaDoPedido = { tipos: ContaDoTipo[]; areas: ContaDaArea[]; embalagemS: number; prontoS: number };

/** Em preparo e atrasado: ainda falta alguma coisa (pelo lado seguro). */
export const ATRASADO_CONTA_S = 60;

/** Tempo para fazer as unidades com `capacidade` lugares: o maior primeiro, cada uma no primeiro lugar livre. */
export function tempoDosProprios(segundos: number[], capacidade: number): number {
  const lugares = new Array<number>(Math.max(1, Math.floor(capacidade))).fill(0);
  for (const s of [...segundos].sort((a, b) => b - a)) {
    let i = 0;
    for (let j = 1; j < lugares.length; j++) if (lugares[j]! < lugares[i]!) i = j;
    lugares[i]! += Math.max(0, s);
  }
  return Math.max(0, ...lugares);
}

/** A conta inteira (itens 1 a 4). Só entram os tipos em que o pedido tem algo a fazer. */
export function contaDoPedido(tipos: TipoNaConta[], filas: FilaDoTipo[], proprios: UnidadeDoPedido[], etapas: EtapasFixas, retirada: boolean): ContaDoPedido {
  const porTipo = new Map<number, number[]>();
  for (const u of proprios) porTipo.set(u.tipoId, [...(porTipo.get(u.tipoId) ?? []), u.segundos]);
  const contas: ContaDoTipo[] = [];
  for (const [tipoId, lista] of porTipo) {
    const t = tipos.find((x) => x.id === tipoId);
    if (!t) continue;
    const capacidade = Math.max(1, t.capacidade);
    const trabalho = filas.find((f) => f.tipoId === tipoId)?.trabalhoS ?? 0;
    const esperaS = Math.ceil(trabalho / capacidade);
    const proprioS = tempoDosProprios(lista, capacidade);
    contas.push({ tipoId, nome: t.nome, area: t.area, capacidade, esperaS, proprioS, prontoS: esperaS + proprioS });
  }
  contas.sort((a, b) => a.tipoId - b.tipoId);
  const areas: ContaDaArea[] = [];
  for (const area of ["cozinha", "cafeteria"] as const) {
    const daArea = contas.filter((c) => c.area === area);
    if (!daArea.length) continue;
    const prontoS = Math.max(...daArea.map((c) => c.prontoS));
    const etapaS = area === "cozinha" ? etapas.elevadorS : 0;
    areas.push({ area, prontoS, etapaS, totalS: prontoS + etapaS });
  }
  const embalagemS = retirada && areas.length ? etapas.embalagemS : 0;
  const prontoS = areas.length ? Math.max(...areas.map((a) => a.totalS)) + embalagemS : 0;
  return { tipos: contas, areas, embalagemS, prontoS };
}

/** Espera de cada tipo sem pedido nenhum (a fila de agora): soma à frente ÷ capacidade. */
export function esperaDosTipos(tipos: TipoNaConta[], filas: FilaDoTipo[]): { tipoId: number; nome: string; area: AreaDaEstimativa; capacidade: number; esperaS: number; pedidos: number }[] {
  return tipos.map((t) => {
    const f = filas.find((x) => x.tipoId === t.id);
    return { tipoId: t.id, nome: t.nome, area: t.area, capacidade: t.capacidade, esperaS: Math.ceil((f?.trabalhoS ?? 0) / Math.max(1, t.capacidade)), pedidos: f?.pedidos ?? 0 };
  });
}

export type Faixa = { de: number; ate: number };

/**
 * Faixa em minutos, arredondada pelo lado seguro: o fim é o tempo arredondado para cima de 5 em 5
 * (mínimo 5); o começo, 10 minutos antes (5 antes até 15 min). "Até 5 min" quando o começo dá zero.
 */
export function faixaDoTempo(segundos: number): Faixa {
  const minutos = Math.ceil(Math.max(0, segundos) / 60);
  const ate = Math.max(5, Math.ceil(minutos / 5) * 5);
  const de = Math.max(0, ate - (ate >= 20 ? 10 : 5));
  return { de, ate };
}

/** Horário previsto: agora + o fim da faixa (o cliente nunca espera mais que o prometido). */
export function previstoPara(agora: Date, faixa: Faixa): Date {
  return new Date(Math.ceil((agora.getTime() + faixa.ate * 60_000) / 60_000) * 60_000);
}

/** "20 a 30 min" ou "até 5 min". */
export function textoDaFaixa(f: Faixa): string {
  return f.de === 0 ? `até ${f.ate} min` : `${f.de} a ${f.ate} min`;
}

/** O que a tela mostra de uma estimativa (atendente, cliente, gestão). */
export type Estimativa = {
  /** Segundos até ficar pronto, pelo lado seguro (de `calculadaEm`). */
  prontoS: number;
  faixa: Faixa;
  texto: string;
  previstoPara: string;
  calculadaEm: string;
  /** Pedidos diferentes com item à frente nas mesmas filas. */
  pedidosAFrente: number;
  areas: { area: AreaDaEstimativa; faixa: Faixa; texto: string; previstoPara: string; pronta: boolean }[];
  conta: ContaDoPedido;
  /** Já está tudo pronto: não há o que estimar. */
  pronta: boolean;
};

export function montarEstimativa(agora: Date, conta: ContaDoPedido, pedidosAFrente: number, areasProntas: AreaDaEstimativa[] = []): Estimativa {
  const faixa = faixaDoTempo(conta.prontoS);
  const areas = [
    ...conta.areas.map((a) => {
      const f = faixaDoTempo(a.totalS);
      return { area: a.area, faixa: f, texto: textoDaFaixa(f), previstoPara: previstoPara(agora, f).toISOString(), pronta: false };
    }),
    ...areasProntas.filter((a) => !conta.areas.some((x) => x.area === a)).map((a) => ({ area: a, faixa: { de: 0, ate: 0 }, texto: "Pronto", previstoPara: agora.toISOString(), pronta: true })),
  ];
  return {
    prontoS: conta.prontoS,
    faixa,
    texto: textoDaFaixa(faixa),
    previstoPara: previstoPara(agora, faixa).toISOString(),
    calculadaEm: agora.toISOString(),
    pedidosAFrente,
    areas,
    conta,
    pronta: conta.areas.length === 0,
  };
}

/** Os ajustes da estimativa (hipóteses da decisão 0037; a casa muda pela tela). */
export type ConfigDaEstimativa = { elevadorS: number; embalagemS: number; pioraS: number; filaAlertaS: number; areaAtrasoS: number };
export const CONFIG_PADRAO: ConfigDaEstimativa = { elevadorS: 120, embalagemS: 120, pioraS: 300, filaAlertaS: 3600, areaAtrasoS: 300 };

/** A fila de agora (atendente e gestão). */
export type FilaAgora = {
  agora: string;
  areas: { area: AreaDaEstimativa; esperaS: number; texto: string }[];
  tipos: { tipoId: number; nome: string; area: AreaDaEstimativa; capacidade: number; esperaS: number; pedidos: number }[];
};

export type CapacidadesPorTurno = {
  turnos: { id: number; nome: string; inicio: string; fim: string }[];
  /** Turno em andamento agora (nulo: fora de turno, vale a capacidade do tipo). */
  turnoAgora: number | null;
  /** Quantas pessoas estão nos tablets de cada área agora (decisão 0065); nenhuma: vale a reserva. */
  agora: { area: AreaDaEstimativa; pessoas: number; fonte: FonteDaCapacidade }[];
  tipos: {
    id: number;
    nome: string;
    area: AreaDaEstimativa;
    capacidade: number;
    ativo: boolean;
    porTurno: Record<number, number>;
    /** A capacidade que a previsão usa agora e de onde ela vem (decisão 0065). */
    agora: { capacidade: number; fonte: FonteDaCapacidade; pessoas: number };
  }[];
};

export type RelatorioDosTempos = {
  dias: number;
  /** Rodadas com prometido no período. */
  total: number;
  noPrazo: number;
  atrasadas: number;
  /** Ainda na produção (sem todos os itens prontos). */
  pendentes: number;
  atrasoMedioMin: number;
  maiorAtrasoMin: number;
  /** As mais atrasadas (até 20), sem nomes de pessoas. */
  piores: { pedidoId: number; rotulo: string; enviadaEm: string; prometidoPara: string; prontaEm: string; atrasoMin: number }[];
  /** Produtos em que o tempo real medido difere 20% ou mais do cadastro: sugestão de correção. */
  sugestoes: { produtoId: number; produto: string; cadastroMin: number; medidoS: number; amostras: number }[];
};
