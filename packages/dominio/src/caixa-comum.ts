/**
 * Partes do caixa (E17; RC-13; decisão 0038) que a tela também usa: cédulas e moedas, a soma da
 * contagem e o valor em reais. Tudo em centavos inteiros (nunca número com vírgula).
 */
import { parteEmCentavos, reais } from "./dinheiro-comum";
import type { NotaNoCaixa } from "./fiscal-comum";

export { parteEmCentavos, reais };

/** Cédulas e moedas do real, em centavos, da maior para a menor. */
export const CEDULAS = [20000, 10000, 5000, 2000, 1000, 500, 200] as const;
export const MOEDAS = [100, 50, 25, 10, 5, 1] as const;
export const DINHEIRO = [...CEDULAS, ...MOEDAS] as const;

/** Quantas de cada cédula ou moeda ({"20000": 1, "500": 4}). */
export type Contagem = Partial<Record<string, number>>;

export const MAX_POR_CEDULA = 9999;

/** Soma da contagem em centavos. Cédula ou moeda que não existe, ou quantidade inválida: erro. */
export function somarContagem(c: Contagem): number {
  let total = 0;
  for (const [k, q] of Object.entries(c)) {
    const valor = Number(k);
    if (!(DINHEIRO as readonly number[]).includes(valor) || String(valor) !== k) throw new Error(`"${k}" não é cédula nem moeda do real.`);
    if (q === undefined) continue;
    if (!Number.isInteger(q) || q < 0 || q > MAX_POR_CEDULA) throw new Error(`Quantidade inválida de ${reais(valor)}.`);
    total += valor * q;
  }
  return total;
}

/** Nome da cédula ou moeda: "R$ 200", "R$ 0,25". */
export const nomeDaCedula = (centavos: number): string => (centavos % 100 === 0 ? `R$ ${centavos / 100}` : reais(centavos));

/** Hipóteses da decisão 0038 (a casa muda em Ajustes do caixa). */
export const LIMITE_GAVETA_PADRAO = 50000;
/** Diferença no fechamento que o sistema aceita sozinho (hipótese: R$ 2,00; pergunta 19 do roteiro). */
export const TOLERANCIA_PADRAO = 200;
export const CHECKLIST_PADRAO: readonly string[] = [
  "Conferir os horários do dia (loja, delivery e categorias)",
  "Maquininha ligada, com bateria e papel",
  "Troco contado e guardado na gaveta",
];

/**
 * Quem recebe o alerta quando a tolerância do fechamento muda (decisões 0039 e 0041): os dois sócios e o
 * administrador. A tela de Configurações avisa isso antes de salvar.
 */
export const CARGOS_AVISADOS_DA_TOLERANCIA = ["dono", "gerente_geral", "administrador"] as const;

export type AjustesDoCaixa = {
  limiteGavetaCentavos: number;
  /** Até esta diferença o fechamento é conferido sozinho; acima, alerta e conferência do gerente (E18). */
  toleranciaCentavos: number;
  checklist: string[];
  terminais: { id: number; nome: string }[];
  /** Desativados (podem ser reativados). */
  desativados: { id: number; nome: string }[];
};

/** Sangria e suprimento como o operador vê: sem o valor depois de lançado (E18: ele não refaz a conta). */
export type MovimentoDoCaixa = { id: number; tipo: "sangria" | "suprimento"; motivo: string; autorizadoPor: string; em: string };
export type SessaoDoCaixa = {
  id: number;
  terminal: { id: number; nome: string };
  abertaEm: string;
  movimentos: MovimentoDoCaixa[];
  /** A gaveta passou do limite da casa: sugerir sangria (sem dizer quanto há). */
  gavetaCheia: boolean;
  /** Pix gerados neste caixa ainda esperando pagamento (E19): a tela de fechar avisa. */
  pixAguardando: number;
};
export type SituacaoDoCaixa = {
  sessao: SessaoDoCaixa | null;
  terminais: { id: number; nome: string; ocupadoPor: string | null }[];
  checklist: string[];
  limiteGavetaCentavos: number;
  /**
   * Quem pediu a situação (o usuário desta sessão de login): a tela do caixa só descarta as pendências de um turno quando o
   * operador é o mesmo (com outro operador entrando em outra aba do mesmo navegador, a tela de A recebe a situação de B).
   */
  operadorId: number;
};
/**
 * O código explícito do 409 em que a chave JÁ LANÇOU um movimento para este operador, neste turno (vai em `dados.codigo`): a
 * tela do caixa só apaga a pendência com 2xx ou com este código. Os outros 409 ("Abra o caixa antes.", "Chave já usada." de
 * outro operador) não dizem o que houve com a chave (revisão do PR 754).
 */
export const CODIGO_JA_LANCADO = "ja_lancado";
/**
 * O 409 em que a chave lançou o movimento num turno PASSADO deste operador, e nada entrou no de agora: a tela apaga a
 * pendência, troca a chave e pede para conferir e lançar de novo, se precisar (senão o operador ficaria preso na mesma chave).
 */
export const CODIGO_JA_LANCADO_OUTRO_TURNO = "ja_lancado_outro_turno";
/** O 409 do número de envelope já usado: recusa clara (nada entrou); a tela diz para usar outro envelope. */
export const CODIGO_ENVELOPE_REPETIDO = "envelope_repetido";
/**
 * O 409 do turno que a tela mandou e que não é o turno aberto de quem está logado agora (outra pessoa entrou em outra aba do
 * mesmo navegador, ou o turno fechou): a tela trata como aba antiga e não lança nada.
 */
export const CODIGO_TURNO_OUTRO = "turno_outro";
/** A frase do `turno_outro` (o servidor e a tela usam a mesma). */
export const MSG_TURNO_OUTRO = "O caixa mudou desde que esta tela abriu (outra pessoa entrou neste navegador, ou o turno mudou). Atualize a página para continuar.";
/** O que a tela mostra no `envelope_repetido` (revisão do PR 784, L-c). */
export const MSG_ENVELOPE_REPETIDO = "Este envelope já foi usado. Confira a lista de sangrias; se for outra, use outro envelope.";
/**
 * O 409 de "Abrir o caixa" quando o operador que a tela viu ao abrir a página não é quem está logado agora (outra pessoa
 * entrou em outra aba do mesmo navegador; revisão do PR 784, L-b): a tela trata como aba antiga e não abre nada.
 */
export const CODIGO_OPERADOR_OUTRO = "operador_outro";
/** A frase do `operador_outro` (o servidor e a tela usam a mesma). */
export const MSG_OPERADOR_OUTRO = "Outra pessoa entrou neste navegador desde que esta tela abriu. Atualize a página para continuar.";
/** `repetido`: a chave já tinha lançado este mesmo movimento; nada entrou de novo (a resposta de antes se perdeu). */
export type RespostaDoMovimento = SituacaoDoCaixa & { repetido?: true };

// ---------------------------------------------------------------- conta e recebimento (parte 2)

export const FORMAS_DE_PAGAMENTO = ["dinheiro", "pix", "debito", "credito", "vale_refeicao", "vale_alimentacao", "conta_funcionario", "fatura_empresa"] as const;
export type FormaDePagamento = (typeof FORMAS_DE_PAGAMENTO)[number];
export const NOME_DA_FORMA: Record<FormaDePagamento, string> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  debito: "Débito",
  credito: "Crédito",
  vale_refeicao: "Vale-refeição",
  vale_alimentacao: "Vale-alimentação",
  conta_funcionario: "Conta do funcionário",
  // Convênio de almoço (E21 parte 4, decisão 0047): só aparece na conta com convênio pago pela empresa.
  fatura_empresa: "Fatura da empresa",
};
/** Formas que não entram na gaveta nem no "recebido": o dinheiro vem depois (conta do funcionário e fatura da empresa). */
export const FORMAS_A_RECEBER_DEPOIS: readonly FormaDePagamento[] = ["conta_funcionario", "fatura_empresa"];
/** Formas passadas na maquininha avulsa: pedem bandeira e número do comprovante. */
export const FORMAS_DA_MAQUININHA: readonly FormaDePagamento[] = ["debito", "credito", "vale_refeicao", "vale_alimentacao"];
/** Bandeiras na tela (lista simples; "Outra" para o que faltar). */
export const BANDEIRAS = ["Visa", "Mastercard", "Elo", "Hipercard", "American Express", "Alelo", "Pluxee (Sodexo)", "Ticket", "VR", "Ben", "Outra"] as const;

export type DescontoDaConta =
  | { tipo: "porcento"; porcento: number; centavos: number; motivo: string; autorizadoPor: string }
  | { tipo: "valor"; centavos: number; motivo: string; autorizadoPor: string }
  | { tipo: "cortesia"; itens: { itemId: number; quantidade: number }[]; centavos: number; motivo: string; autorizadoPor: string }
  | { tipo: "funcionario"; porcento: number; centavos: number; motivo: string; autorizadoPor: string }
  | {
      tipo: "convenio";
      /** Percentual ou valor fixo da versão do convênio que valeu (um dos dois). */
      porcento: number | null;
      valorFixoCentavos: number | null;
      centavos: number;
      motivo: string;
      autorizadoPor: string;
      convenio: {
        id: number;
        versao: number;
        empresa: string;
        pessoa: string;
        pessoaId: number;
        quemPaga: "pessoa" | "empresa";
        /** Valor dos itens do convênio agora (os que estão na conta). */
        elegivelCentavos: number;
        /** Quanto ainda pode ir para a fatura da empresa (itens do convênio menos o desconto menos o já lançado na fatura). */
        faturaDisponivelCentavos: number;
      };
    };

export type PagamentoDaConta = {
  id: number;
  forma: FormaDePagamento;
  bandeira: string | null;
  comprovante: string | null;
  valorCentavos: number;
  trocoCentavos: number;
  por: string;
  em: string;
  estorno: { motivo: string; autorizadoPor: string; por: string; em: string } | null;
  pagador: string | null;
  /** Pix confirmado pelo banco (Pix integrado, E19): a devolução do dinheiro é feita no banco. */
  doBanco?: boolean;
};

export type LinhaDaConta = {
  itemId: number;
  produto: string;
  quantidade: number;
  unitarioCentavos: number;
  totalCentavos: number;
  cliente: string | null;
  /** Categoria do produto (o convênio vale por categoria; decisão 0047). */
  categoriaId?: number | null;
  /**
   * Prêmio do Clube trocado por pontos na comanda (decisão 0072, parte 5b): os pontos cobrem a linha inteira e o desconto
   * da conta é o valor dela. Na divisão a linha vale zero (não entra) e esse desconto não é repartido: o prêmio só abate de
   * quem ficou com ele.
   */
  premioDoClube?: boolean;
  /**
   * O desconto do Clube pelo app na mesa nesta linha (decisão 0072, parte 5e), já calculado pelo banco. Na divisão a linha vale
   * o total menos ele (RC-20 §5b: o valor de cada item já vem com o desconto) e ele não é repartido entre os outros.
   */
  clubeDescontoCentavos?: number;
};

/** O motivo do desconto do Clube pelo app na mesa, na conta (parte 5e da 0072). */
export const MOTIVO_DO_CLUBE_NA_MESA = "Clube E-MOTION (pedido pelo app na mesa)";
/** H173: o desconto do caixa não soma com o do Clube da mesa; só entra se for maior (e então substitui). */
export const clubeDaMesaEhMaior = (centavos: number) =>
  `O desconto do Clube E-MOTION nos itens pedidos pelo app (${reais(centavos)}) é maior ou igual: vale o maior, fica o atual. Um desconto do caixa só entra se for maior, e então substitui o do Clube na conta inteira.`;

export type ContaNoCaixa = {
  pedidoId: number;
  rotulo: string;
  linhas: LinhaDaConta[];
  itensCentavos: number;
  desconto: DescontoDaConta | null;
  /** O desconto do Clube pelo app na mesa que está dentro do desconto da conta (parte 5e da 0072); 0 sem ele. */
  clubeDaMesaCentavos?: number;
  servicoPorcento: number;
  servicoCentavos: number;
  /** Taxa de entrega do pedido online (E27); 0 nos outros. */
  entregaCentavos: number;
  totalCentavos: number;
  pagoCentavos: number;
  saldoCentavos: number;
  pagamentos: PagamentoDaConta[];
  /** Pago (só o caixa ou o programador marca, 19/12/2026): a conta inteira quitada. */
  quitada: boolean;
  /** Todas as partes enviadas já foram entregues (o pedido só fecha com Pago e Entregue). */
  entregue: boolean;
  /** Há itens marcados que ainda não foram para a cozinha (não entram na conta). */
  naoEnviados: number;
  fechado: boolean;
  contaPedidaEm: string | null;
  /** A senha do balcão ou da retirada ("047"), só na conta aberta pelo caixa (verConta), para o botão "Imprimir senha". */
  senha?: string | null;
  /** Quem paga quanto (sem divisão gravada: cada item de quem o pediu; sem dono, da "Mesa"). */
  pagadores: ParteDoPagador[];
  /** A divisão gravada (nula: a de quem pediu cada item). */
  divisao: RegraDeDivisao[] | null;
  /** Pago sem dizer de quem (abate só o total da mesa). */
  pagoSemDonoCentavos: number;
  /** Alguma regra por valor deixou de fechar (item cancelado depois): vale em partes iguais; divida de novo. */
  divisaoParaRevisar: boolean;
  /** A nota fiscal do pedido (E20, decisão 0048): só a situação e o motivo. Nulo: nenhuma nota pedida. */
  notaFiscal?: NotaNoCaixa | null;
};

/**
 * A espera do painel de contas em palavras: "há 12 min", "há 2 h 05 min", "há 3 dias". Espera longa vai em horas e em
 * dias, nunca em milhares de minutos ("há 49687 min" vira "há 34 dias"). Só texto: a ordem e a cor seguem os minutos.
 */
export function textoDaEspera(minutos: number): string {
  const min = Math.max(0, Math.floor(minutos));
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) {
    const horas = Math.floor(min / 60);
    const resto = min % 60;
    return resto === 0 ? `há ${horas} h` : `há ${horas} h ${String(resto).padStart(2, "0")} min`;
  }
  const dias = Math.floor(min / (24 * 60));
  return dias === 1 ? "há 1 dia" : `há ${dias} dias`;
}

export type SituacaoNoPainel = "em_atendimento" | "conta_pedida" | "aguardando_pagamento" | "pago_aguardando_entrega";
export type ContaNoPainel = {
  pedidoId: number;
  rotulo: string;
  tipo: "mesa" | "balcao" | "retirada";
  situacao: SituacaoNoPainel;
  totalCentavos: number;
  saldoCentavos: number;
  abertoEm: string;
  /** Desde quando espera o pagamento (entregue ou conta pedida); nulo se ainda em atendimento. */
  esperandoDesde: string | null;
  /** A senha do dia do balcão ou da retirada ("047"; plano da senha para todos, PR 2). Nula na mesa. */
  senha: string | null;
};

// ---------------------------------------------------------------- dividir a conta (parte 3; RC-20 §5b)

/**
 * Reparte `total` centavos pelos pesos (iguais: todos 1). Cada parte é o piso da sua fração e o que
 * sobra vai um centavo de cada vez para os primeiros da lista (que tenham peso), numa ordem fixa. A soma
 * das partes é sempre exatamente o total. Ex.: 2999 em 2 = [1500, 1499]; 1000 em 3 = [334, 333, 333].
 */
export function repartir(total: number, pesos: readonly number[]): number[] {
  if (!Number.isSafeInteger(total) || total < 0) throw new Error("Total precisa ser inteiro e não negativo.");
  if (pesos.length === 0 || pesos.some((p) => !Number.isSafeInteger(p) || p < 0)) throw new Error("Pesos inválidos.");
  const soma = pesos.reduce((a, b) => a + b, 0);
  if (soma === 0) {
    if (total === 0) return pesos.map(() => 0);
    throw new Error("Pesos somam zero.");
  }
  const t = BigInt(total);
  const s = BigInt(soma);
  const partes = pesos.map((p) => Number((t * BigInt(p)) / s));
  let resto = total - partes.reduce((a, b) => a + b, 0);
  for (let i = 0; resto > 0; i = (i + 1) % pesos.length) {
    if (pesos[i]! > 0) {
      partes[i]!++;
      resto--;
    }
  }
  return partes;
}

// ---------------------------------------------------------------- o desconto item por item, na nota fiscal

/**
 * Uma parte do desconto da conta, para a nota fiscal (resposta do contador ao responsável, 25/12/2026: o desconto do Clube e
 * o prêmio trocado por pontos aparecem na nota como desconto NO ITEM; decisão 0048, H10). `itens`: os itens a que a parte
 * pertence, com a base de cada um (o máximo dela que cabe no item); nulo: a conta inteira (a base de cada item é o que
 * sobrou dele depois das partes anteriores).
 */
export type ParteDoDescontoNaNota = { centavos: number; itens: { itemId: number; baseCentavos: number }[] | null };
export type DescontoNosItens = {
  /** O desconto de cada item (itemId), em centavos inteiros; os itens sem desconto ficam com 0. */
  porItem: Map<number, number>;
  /**
   * O que não coube em item nenhum (a conta inteira já ficou zerada). Só o desconto de funcionário da loja online chega a
   * isso, porque ele vale também sobre a taxa de entrega (cliente-conta.ts): como essa sobra aparece na nota é do contador.
   */
  foraDosItensCentavos: number;
};

/**
 * O desconto da conta item por item, em centavos inteiros (nunca float), na ordem das partes (primeiro as de item certo:
 * prêmio, Clube da mesa, cortesia, presente; depois as da conta inteira):
 * - cada parte reparte o valor dela entre os itens a que pertence, na proporção da base de cada um, nunca acima do que
 *   sobrou do item (`repartir`: cada item recebe o piso da sua fração e o RESTO DO ARREDONDAMENTO vai um centavo de cada
 *   vez para os primeiros itens da lista, na ordem da conta: rodada e item; a mesma regra da divisão da conta);
 * - o que passar dos itens a que a parte pertence cai, do mesmo jeito, sobre os outros itens da conta; o que passar da
 *   conta inteira fica em `foraDosItensCentavos`.
 * Sempre: a soma dos itens mais `foraDosItensCentavos` é a soma das partes, e nenhum item fica com desconto acima do valor
 * dele. Determinístico: a mesma conta dá sempre o mesmo resultado.
 */
export function descontoNosItens(linhas: readonly { itemId: number; totalCentavos: number }[], partes: readonly ParteDoDescontoNaNota[]): DescontoNosItens {
  const inteiro = (v: number) => Number.isSafeInteger(v) && v >= 0;
  const resta = new Map<number, number>();
  const porItem = new Map<number, number>();
  for (const l of linhas) {
    if (!inteiro(l.itemId) || !inteiro(l.totalCentavos) || resta.has(l.itemId)) throw new Error("Itens da conta inválidos para o desconto da nota.");
    resta.set(l.itemId, l.totalCentavos);
    porItem.set(l.itemId, 0);
  }
  const ordem = linhas.map((l) => l.itemId);
  /** Reparte `valor` pelos itens com as bases dadas (na ordem da conta); devolve o que não coube. */
  const aplicar = (valor: number, bases: Map<number, number>): number => {
    const alvo = ordem.filter((id) => bases.has(id));
    const pesos = alvo.map((id) => Math.min(bases.get(id)!, resta.get(id)!));
    const cabe = Math.min(valor, pesos.reduce((a, b) => a + b, 0));
    if (cabe <= 0) return valor;
    repartir(cabe, pesos).forEach((c, i) => {
      const id = alvo[i]!;
      resta.set(id, resta.get(id)! - c);
      porItem.set(id, porItem.get(id)! + c);
    });
    return valor - cabe;
  };
  let fora = 0;
  for (const p of partes) {
    if (!inteiro(p.centavos)) throw new Error("Parte do desconto inválida para a nota.");
    let sobra = p.centavos;
    if (p.itens !== null) {
      const bases = new Map<number, number>();
      for (const x of p.itens) {
        if (!inteiro(x.itemId) || !inteiro(x.baseCentavos)) throw new Error("Parte do desconto inválida para a nota.");
        // Item que não está mais na conta (cancelado depois): fica de fora; o mesmo item duas vezes soma as bases.
        if (resta.has(x.itemId)) bases.set(x.itemId, (bases.get(x.itemId) ?? 0) + x.baseCentavos);
      }
      sobra = aplicar(sobra, bases);
    }
    sobra = aplicar(sobra, new Map(ordem.map((id) => [id, resta.get(id)!])));
    fora += sobra;
  }
  return { porItem, foraDosItensCentavos: fora };
}

export type ModoDeDividir = "iguais" | "porcento" | "valor";
/** Regra de divisão: de um item (itemId) ou da conta inteira (itemId nulo, só "iguais"). */
export type RegraDeDivisao = { itemId: number | null; modo: ModoDeDividir; pagadores: string[]; pesos: number[] | null };
export type ParteDoPagador = {
  pagador: string;
  itensCentavos: number;
  descontoCentavos: number;
  servicoCentavos: number;
  totalCentavos: number;
  pagoCentavos: number;
  saldoCentavos: number;
};
/** Pagador das linhas sem dono (lançadas sem cliente). */
export const PAGADOR_DA_MESA = "Mesa";

/** Quem pagou mais do que a parte dele (cancelamento ou desconto depois do pagamento): precisa de estorno. */
export const pagouAMais = (pagadores: readonly ParteDoPagador[]) => pagadores.find((p) => p.saldoCentavos < 0) ?? null;

/**
 * Quanto cada pagador deve, em centavos exatos: as partes de cada item pela regra (sem regra: de quem
 * pediu o item; sem dono: da "Mesa"); a regra da conta inteira reparte em partes iguais o que nenhuma
 * regra de item cobre. Desconto e serviço repartidos na proporção dos itens (menos o prêmio do Clube na comanda, que
 * vale zero na partilha). A soma das contas é sempre o total da mesa. Ordem dos pagadores: a da divisão, depois a de quem aparece primeiro na conta.
 */
export function partesPorPagador(
  todas: LinhaDaConta[],
  divisao: RegraDeDivisao[] | null,
  descontoTotal: number,
  servicoCentavos: number,
  pagamentos: PagamentoDaConta[],
): { pagadores: ParteDoPagador[]; semDono: number; revisar: boolean } {
  // O prêmio do Clube na comanda (parte 5b da 0072) sai da partilha com o desconto dele: ninguém paga parte do prêmio do outro.
  const premio = todas.filter((l) => l.premioDoClube).reduce((t, l) => t + l.totalCentavos, 0);
  // O desconto do Clube pelo app na mesa (parte 5e da 0072) fica na própria linha: quem paga a linha paga o valor com o
  // desconto, e o desconto não é repartido entre os outros (RC-20 §5b).
  const clube = todas.filter((l) => !l.premioDoClube).reduce((t, l) => t + (l.clubeDescontoCentavos ?? 0), 0);
  const linhas = todas.filter((l) => !l.premioDoClube).map((l) => (l.clubeDescontoCentavos ? { ...l, totalCentavos: l.totalCentavos - l.clubeDescontoCentavos } : l));
  const descontoCentavos = Math.max(0, descontoTotal - premio - clube);
  // Nomes iguais sem diferença de maiúsculas ("ana" e "Ana") são a mesma pessoa; vale a primeira grafia.
  const ordem: string[] = [];
  const itens = new Map<string, number>();
  const chaveDe = new Map<string, string>();
  const nome = (q: string) => {
    const k = q.trim().toLowerCase();
    if (!chaveDe.has(k)) chaveDe.set(k, q.trim());
    return chaveDe.get(k)!;
  };
  const somar = (q: string, c: number) => {
    const quem = nome(q);
    if (!itens.has(quem)) ordem.push(quem);
    itens.set(quem, (itens.get(quem) ?? 0) + c);
  };
  for (const r of divisao ?? []) for (const q of r.pagadores) if (!itens.has(q)) somar(q, 0);
  let revisar = false;
  let semRegra = 0;
  const regraDaConta = divisao?.find((r) => r.itemId === null) ?? null;
  for (const l of linhas) {
    const r = divisao?.find((x) => x.itemId === l.itemId);
    if (!r) {
      if (regraDaConta) semRegra += l.totalCentavos;
      else somar(l.cliente ?? PAGADOR_DA_MESA, l.totalCentavos);
      continue;
    }
    let pesos = r.modo === "iguais" ? r.pagadores.map(() => 1) : r.pesos!;
    // Por valor que não fecha mais (item cancelado depois da divisão): vale em partes iguais.
    // Por valor, as partes somam o valor da linha sem o desconto do Clube da mesa (o que o caixa vê): repartem a linha com ele.
    if (r.modo === "valor" && pesos.reduce((a, b) => a + b, 0) !== l.totalCentavos + (l.clubeDescontoCentavos ?? 0)) {
      revisar = true;
      pesos = r.pagadores.map(() => 1);
    }
    repartir(l.totalCentavos, pesos).forEach((c, i) => somar(r.pagadores[i]!, c));
  }
  if (regraDaConta) repartir(semRegra, regraDaConta.pagadores.map(() => 1)).forEach((c, i) => somar(regraDaConta.pagadores[i]!, c));
  // Quem pagou continua na lista mesmo se a parte dele sumiu (item cancelado): o saldo negativo aparece.
  for (const pg of pagamentos) if (pg.pagador && !pg.estorno) somar(pg.pagador, 0);
  const nomes = ordem.filter((q) => (itens.get(q) ?? 0) > 0 || pagamentos.some((p) => p.pagador !== null && nome(p.pagador) === q && !p.estorno));
  const base = nomes.map((q) => itens.get(q) ?? 0);
  const total = base.reduce((a, b) => a + b, 0);
  const descontos = total > 0 ? repartir(descontoCentavos, base) : base.map(() => 0);
  const servicos = total > 0 ? repartir(servicoCentavos, base.map((b, i) => b - descontos[i]!)) : base.map(() => 0);
  const pagoDe = (q: string) => pagamentos.filter((p) => p.pagador !== null && nome(p.pagador) === q && !p.estorno).reduce((t, p) => t + p.valorCentavos, 0);
  // "O que já foi pago fica como está" (RC-20 §5b): o serviço e o desconto são repartidos de novo a cada
  // mudança e o arredondamento pode mexer 1 ou 2 centavos na parte de quem já pagou. Essa diferença vai
  // para quem ainda deve mais (a soma continua exata). Aceito: quem pagou até 2 centavos a menos que a
  // parte fica quitado e o centavo passa para quem ainda deve (decisão 0038).
  const ARREDONDAMENTO = 2;
  const pagos = nomes.map(pagoDe);
  const totalDe = (k: number) => base[k]! - descontos[k]! + servicos[k]!;
  for (let i = 0; i < nomes.length; i++) {
    const delta = totalDe(i) - pagos[i]!;
    if (pagos[i]! === 0 || delta === 0 || Math.abs(delta) > ARREDONDAMENTO) continue;
    const candidatos = nomes
      .map((_, j) => j)
      .filter((j) => j !== i && totalDe(j) - pagos[j]! + delta >= 0 && !(pagos[j]! > 0 && Math.abs(totalDe(j) - pagos[j]!) <= ARREDONDAMENTO))
      .sort((x, y) => totalDe(y) - pagos[y]! - (totalDe(x) - pagos[x]!) || x - y);
    for (const j of candidatos) {
      // Passa a diferença pelo serviço (ou, sem serviço, pelo desconto), sem deixar parte negativa.
      if (servicos[i]! - delta >= 0 && servicos[j]! + delta >= 0) {
        servicos[i]! -= delta;
        servicos[j]! += delta;
        break;
      }
      if (descontos[i]! + delta >= 0 && descontos[j]! - delta >= 0) {
        descontos[i]! += delta;
        descontos[j]! -= delta;
        break;
      }
    }
  }
  const pagadores = nomes.map((q, i) => {
    const t = base[i]! - descontos[i]! + servicos[i]!;
    return { pagador: q, itensCentavos: base[i]!, descontoCentavos: descontos[i]!, servicoCentavos: servicos[i]!, totalCentavos: t, pagoCentavos: pagoDe(q), saldoCentavos: t - pagoDe(q) };
  });
  const semDono = pagamentos.filter((p) => !p.estorno && p.pagador === null).reduce((t, p) => t + p.valorCentavos, 0);
  return { pagadores, semDono, revisar };
}

// ---------------------------------------------------------------- funcionário (parte 4; RC-13 §3a)

/** Regra real da casa (18/11/2026): 15% para todo funcionário. Sócios e administrador mudam. */
export const DESCONTO_FUNCIONARIO_PADRAO = 15;

export type LancamentoDaContaDoFuncionario =
  | { tipo: "compra"; em: string; pedidoId: number; rotulo: string; itens: string[]; descontoPorcento: number; valorCentavos: number }
  | { tipo: "pagamento"; em: string; forma: string; valorCentavos: number };
export type ExtratoDoFuncionario = { funcionarioId: number; nome: string; saldoCentavos: number; lancamentos: LancamentoDaContaDoFuncionario[] };
export type ConsumoDoFuncionario = {
  funcionarioId: number;
  nome: string;
  compras: number;
  consumoCentavos: number;
  descontoCentavos: number;
  naContaCentavos: number;
  quitadoCentavos: number;
  saldoCentavos: number;
};

// ---------------------------------------------------------------- fechamento e conferência (E18)

/**
 * `esperando_recontagem` (decisão 0069): há envelope deste caixa (sangria ou fechamento) esperando a recontagem no cofre.
 * Até lá ninguém vê os números da gaveta e o fechamento não é conferido (nem pelo sistema).
 */
export type SituacaoDoFechamento = "conferido" | "conferido_pelo_gerente" | "para_conferir" | "esperando_recontagem";
export const NOME_DA_SITUACAO_DO_FECHAMENTO: Record<SituacaoDoFechamento, string> = {
  conferido: "Conferido pelo sistema",
  conferido_pelo_gerente: "Conferido pelo gerente",
  para_conferir: "Para conferir",
  esperando_recontagem: "Recontar o envelope antes",
};

/** Por que um caixa está cego (decisão 0069; regra do banco `caixa_motivo_cego`). */
export type MotivoDoCaixaCego = "aberto" | "proprio" | "anterior" | "seguinte_aberto" | "seguinte";
/** O que fazer para o caixa deixar de estar cego, conforme o motivo (a tela e as recusas usam o mesmo texto). */
export const MOTIVO_DO_CAIXA_CEGO: Record<MotivoDoCaixaCego, string> = {
  aberto: "Este caixa ainda está aberto: os números aparecem depois do fechamento e da recontagem dos envelopes.",
  proprio: "Reconte antes, no Cofre, os envelopes deste caixa.",
  anterior: "Reconte antes, no Cofre, os envelopes do caixa anterior deste terminal (o troco dele é o fundo deste; ou de um caixa antes dele, se os do meio não mandaram nada ao cofre).",
  seguinte_aberto: "O caixa seguinte deste terminal ainda está aberto (o troco deste é o fundo dele; ou um caixa depois dele, se os do meio não mandaram nada ao cofre): espere ele fechar e ter os envelopes recontados.",
  seguinte: "Reconte antes, no Cofre, os envelopes do caixa seguinte deste terminal (o troco deste é o fundo dele; ou de um caixa depois dele, se os do meio não mandaram nada ao cofre).",
};

export type FechamentoNaLista = {
  sessaoId: number;
  terminal: string;
  operador: string;
  abertaEm: string;
  fechadaEm: string;
  /**
   * Esperado, contado e diferença vêm `null` enquanto algum envelope deste caixa espera a recontagem (decisão 0069): com
   * eles dava para deduzir o valor declarado dos envelopes (contado menos o troco; o esperado desconta as sangrias).
   */
  esperadoCentavos: number | null;
  contadoCentavos: number | null;
  diferencaCentavos: number | null;
  toleranciaCentavos: number;
  situacao: SituacaoDoFechamento;
  /** Por que o caixa está cego (para todos os que não são sócios), ou nulo (decisão 0069). */
  motivoDaEspera: MotivoDoCaixaCego | null;
};

/** `centavos` nulo: dinheiro em espécie de um caixa com envelope esperando a recontagem (decisão 0069, H8). */
export type TotalPorForma = { forma: FormaDePagamento; bandeira: string | null; quantidade: number; centavos: number | null };

/**
 * Decisão 0069 (H8): para quem não é sócio, enquanto algum envelope deste caixa (ou do caixa anterior do mesmo terminal,
 * cujo troco é o fundo deste) espera a recontagem, os números de dinheiro em espécie vêm `null` (`numerosEscondidos`):
 * fundo, troco, recebido e quitações em dinheiro, estornos em dinheiro, suprimentos, sangrias, o declarado e a recontagem
 * dos envelopes. Com eles dava para calcular o envelope (fundo + recebido + suprimentos − estornos + quitações − troco −
 * diferença). Pix e cartão continuam.
 */
export type RelatorioDoFechamento = FechamentoNaLista & {
  fundoCentavos: number | null;
  fundoDetalhe: Record<string, number> | null;
  /** O que o fechamento anterior do terminal deixou, e o motivo se o fundo foi diferente. */
  anteriorCentavos: number | null;
  justificativaDaAbertura: string | null;
  /** `null` enquanto algum envelope deste caixa espera a recontagem (decisão 0069). */
  contadoDetalhe: Record<string, number> | null;
  deixadoCentavos: number | null;
  deixadoDetalhe: Record<string, number> | null;
  /** Recebido nos pedidos nesta sessão, por forma e bandeira (antes dos estornos, que vêm à parte). */
  recebido: TotalPorForma[];
  /** Conta de funcionário quitada nesta sessão, por forma. */
  quitacoes: TotalPorForma[];
  /** Estornos feitos nesta sessão (o pagamento pode ser de outra; o dinheiro sai desta gaveta). */
  estornos: { pedidoId: number; forma: FormaDePagamento; centavos: number | null; motivo: string; autorizadoPor: string; em: string }[];
  descontos: { pedidoId: number; tipo: string; motivo: string; autorizadoPor: string; em: string }[];
  /**
   * Sangrias e suprimentos. A sangria leva o número do envelope (parte 2), o suprimento vem com `null`. Recontagem cega:
   * enquanto o envelope da sangria espera no cofre (`paraRecontar`), o número e o valor vêm `null`.
   */
  movimentos: {
    tipo: "sangria" | "suprimento";
    valorCentavos: number | null;
    motivo: string;
    autorizadoPor: string;
    em: string;
    envelope: string | null;
    paraRecontar: boolean;
  }[];
  conferencia: { automatica: boolean; justificativa: string | null; por: string | null; em: string } | null;
  /** Contagens surpresa feitas pelo gerente com o caixa aberto (E18 parte 4). Os números vêm `null` até a recontagem (0069). */
  surpresas: { contadoCentavos: number | null; esperadoCentavos: number | null; diferencaCentavos: number | null; por: string; em: string }[];
  /** Contas pela metade deixadas como pendência ao fechar (E18 parte 4). */
  pendencia: { pedidos: number[]; motivo: string } | null;
  /** Quitações da conta do funcionário estornadas neste caixa (E18 parte 4). */
  estornosDeQuitacao: { funcionario: string; forma: string; centavos: number | null; motivo: string; autorizadoPor: string; em: string }[];
  /** Envelopes deste caixa (sangrias e fechamento) e a recontagem do gerente. O declarado só vem depois da recontagem. */
  envelopes: { numero: string; origem: "sangria" | "fechamento"; declaradoCentavos: number | null; recontagem: RecontagemDoEnvelope | null }[];
  /** Quem está vendo pode conferir este (tem a ação, não é o operador, os envelopes já foram recontados e ele espera conferência). */
  podeConferir: boolean;
  /** Algum envelope deste caixa espera a recontagem (decisão 0069): o fechamento não é conferido até lá. */
  esperandoRecontagem: boolean;
  /** Quem lê não vê os números de dinheiro deste caixa agora (decisão 0069, H8; os sócios veem sempre). */
  numerosEscondidos: boolean;
};

// ---------------------------------------------------------------- cofre e envelopes (E18 parte 2)

/** Envelope na lista do cofre. O valor só aparece depois da recontagem (o gerente conta às cegas). */
export type EnvelopeDoCofre = {
  id: number;
  numero: string;
  origem: "sangria" | "fechamento";
  sessaoId: number;
  terminal: string;
  operador: string;
  em: string;
  recontagem: RecontagemDoEnvelope | null;
  /** Só para os sócios (veem tudo sobre dinheiro, decisão 0069): o valor declarado, mesmo antes da recontagem. */
  declaradoCentavos?: number;
};
/**
 * Os números (e a observação, que pode citar valores) vêm `null` para quem não é sócio enquanto outro envelope do mesmo
 * caixa espera a recontagem (decisão 0069, H8).
 */
export type RecontagemDoEnvelope = {
  encontrado: boolean;
  declaradoCentavos: number | null;
  contadoCentavos: number | null;
  diferencaCentavos: number | null;
  observacao: string | null;
  por: string;
  em: string;
};

// ---------------------------------------------------------------- autorização pelo celular (E18 parte 3)

/** Pedido de autorização do caixa, como o caixa e o gerente veem. */
export type PedidoDeAutorizacao = {
  id: number;
  resumo: string;
  pedidoPor: string;
  terminal: string;
  criadoEm: string;
  expiraEm: string;
  situacao: "esperando" | "aprovada" | "recusada" | "vencida" | "usada";
  respondidoPor: string | null;
  /**
   * Sangria com o valor escondido (decisão 0069): quem lê pode recontar o envelope e ainda não viu o valor. Esperando, quem
   * aprova toca em "Ver o valor" (`/api/caixa/autorizacoes/ver-valor`): fica gravado, e a pessoa não reconta esse envelope.
   */
  valorEscondido: boolean;
};

/** Texto da sangria sem o valor (decisão 0069). */
export const SANGRIA_SEM_VALOR = "Sangria";
/** Tira o valor da sangria, do suprimento e do estorno em dinheiro de um texto já gravado (alertas antigos do pedido de autorização; decisão 0069). */
export const semValorDaSangria = (texto: string) =>
  texto
    .replace(/Sangria de R\$\s?[\d.]+,\d{2}/g, SANGRIA_SEM_VALOR)
    .replace(/Suprimento de R\$\s?[\d.]+,\d{2}/g, "Suprimento")
    .replace(/Estorno de Dinheiro R\$\s?[\d.]+,\d{2}/g, "Estorno em dinheiro")
    .replace(/(Estorno da quitação[^,]*,) R\$\s?[\d.]+,\d{2}/g, "$1 valor escondido");
/** O aviso no lugar do valor de um estorno na conta do funcionário ou na fatura da empresa (decisões 0044 e 0047). */
export const VALOR_SO_PARA_O_FINANCEIRO = "valor só para o financeiro";
/**
 * O pedido de autorização do estorno de um pagamento na conta do funcionário ou na fatura da empresa, sem o valor, para
 * quem não tem `financeiro.ver` (o supervisor e o gerente que não é sócio; decisão 0044, item 10, e 0047, item 7; hipótese):
 * "Estorno de conta do funcionário da comanda 2 (valor só para o financeiro)". Quem aprova continua aprovando.
 */
export function estornoAReceberSemValor(forma: "conta_funcionario" | "fatura_empresa", pedidoId: number): string {
  return `Estorno de ${NOME_DA_FORMA[forma].toLocaleLowerCase("pt-BR")} da comanda ${pedidoId} (${VALOR_SO_PARA_O_FINANCEIRO})`;
}
/**
 * O mesmo num texto já gravado com o valor (o alerta `caixa.autorizacao` é um só para todos os cargos que aprovam, e os
 * gravados antes desta regra): "Estorno de Conta do funcionário R$ 19,87 da comanda 2" fica sem o valor.
 */
export const semValorDoEstornoAReceber = (texto: string) =>
  texto.replace(new RegExp(`Estorno de (${NOME_DA_FORMA.conta_funcionario}|${NOME_DA_FORMA.fatura_empresa}) R\\$\\s?[\\d.]+,\\d{2}( da comanda (\\d+))?`, "g"), (_t, nome: string, _c, pedido: string | undefined) =>
    pedido
      ? estornoAReceberSemValor(nome === NOME_DA_FORMA.conta_funcionario ? "conta_funcionario" : "fatura_empresa", Number(pedido))
      : `Estorno de ${nome.toLocaleLowerCase("pt-BR")} (${VALOR_SO_PARA_O_FINANCEIRO})`,
  );
/**
 * Tira "sobra/falta de R$ X" de um alerta do caixa (diferença do fechamento ou da contagem surpresa) gravado antes da
 * decisão 0069, enquanto aquele caixa espera a recontagem e quem lê não é sócio.
 */
export const semValorDaDiferenca = (texto: string) => texto.replace(/(sobra|falta) de R\$\s?[\d.]+,\d{2}/g, "$1 (o valor aparece depois da recontagem dos envelopes)");
/** Tipos de alerta do caixa que trazem a diferença de um caixa no texto. */
export const ALERTAS_COM_A_DIFERENCA = ["caixa.diferenca", "caixa.surpresa"];

/** Caixa aberto agora, para a contagem surpresa do gerente (E18 parte 4). */
export type CaixaAberto = {
  sessaoId: number;
  terminal: string;
  operador: string;
  abertaEm: string;
  surpresas: number;
  /** Hora do servidor nesta consulta: a contagem surpresa compara com o esperado deste instante. */
  consultadoEm: string;
};
/** Resultado da contagem surpresa (o gerente vê; o operador não). */
export type ResultadoDaSurpresa = { sessaoId: number; contadoCentavos: number; esperadoCentavos: number; diferencaCentavos: number; toleranciaCentavos: number };

/** Minutos sem mexer até a tela do caixa bloquear (RC-13 §6; hipótese, E18 parte 4). */
export const MINUTOS_PARA_BLOQUEAR_O_CAIXA = 5;

/** Resumo do caixa num dia (E18 parte 4): para a gerência e os sócios. */
export type ResumoDoDia = {
  dia: string;
  recebido: TotalPorForma[];
  /**
   * O que entrou de verdade: pagamentos não estornados (sem o fiado) mais quitações não estornadas. `null` (e o dinheiro em
   * `recebido`, e o estornado) para quem não é sócio enquanto algum envelope do dia espera a recontagem (decisão 0069, H8).
   */
  recebidoCentavos: number | null;
  /** Vendido na conta do funcionário (fiado; não entrou dinheiro). */
  naContaDoFuncionarioCentavos: number;
  estornos: number;
  estornadoCentavos: number | null;
  descontos: number;
  fechamentos: number;
  /** `null` para quem não é sócio enquanto algum envelope do dia espera a recontagem (decisão 0069). */
  diferencaCentavos: number | null;
  paraConferir: number;
  envelopesParaRecontar: number;
};
