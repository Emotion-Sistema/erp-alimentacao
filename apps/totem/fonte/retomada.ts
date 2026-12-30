/**
 * A cobrança que está na tela, guardada no aparelho: se a página recarregar ou o totem reiniciar com o Pix aberto, quem pagou
 * ainda vê a senha (faxina, defeito 11). Só a referência da cobrança e se é comer aqui ou levar; nada da pessoa nem do pedido.
 * Some quando a cobrança acaba e o cliente já viu o fim dela. É só da fonte real (fora de `tipos.ts`, que é comum às duas).
 */
import type { CobrancaNaTela, ModoDeComer, PedidoDoTotem, SituacaoDoPagamento } from "./tipos";

export type FimDaCobranca = Extract<SituacaoDoPagamento, { estado: "pago" | "devolvido" }>;
/** `cobranca`: a que ainda espera, o Pix (com o QR) ou o cartão na maquininha (T5-2c), que volta pelas rotas do cartão. */
export type Retomada = { modo: ModoDeComer; cobranca: CobrancaNaTela } | { modo: ModoDeComer; fim: FimDaCobranca };
/**
 * O fim que o Recomeçar achou (B1 da 4ª revisão do PR 696). `deAntes`: a cobrança NÃO é a do "Pagar" desta tela (a guardada no
 * aparelho, ou o "Pagar" perdido de outro pedido): a tela mostra a senha de antes por cima, com o modo dela, sem a revisão nem o
 * modo do pedido de agora, e o pedido de agora continua. `antiga`: só o aviso, sem a senha.
 */
export type FimNoRecomecar = { modo: ModoDeComer; fim: FimDaCobranca; deAntes: boolean; antiga?: boolean };
/**
 * O pedido como ele está agora na tela, para o Recomeçar saber se o fim é do "Pagar" dele (B1 da 5ª revisão do PR 696): o mesmo
 * pedido (cada item novo, ou trocado, é outro), o total que a tela mostra agora e se a conta do app está ligada. Sem ele, ou sem o
 * total, todo fim é de antes.
 */
export type PedidoNaTela = { pedido: PedidoDoTotem; totalCentavos: number | null; comConta: boolean };

/** O Pagar achou uma cobrança de antes que já acabou e ninguém viu: em vez de gerar outra, a tela mostra o fim dela. */
export class FimDaCobrancaDeAntes extends Error {
  constructor(
    readonly modo: ModoDeComer,
    readonly fim: FimDaCobranca,
    /** Aconteceu há muito tempo: a tela só avisa quem está ali para procurar o caixa, sem mostrar a senha. */
    readonly antiga = false,
  ) {
    super("Um pedido de antes já foi pago neste totem.");
  }
}
/** O Pagar achou uma cobrança de antes já paga, faltando a confirmação chegar: espera (quem lê pode ser outro cliente). */
export class EsperandoACobrancaDeAntes extends Error {
  constructor() {
    super("O totem está conferindo o pagamento de um pedido anterior. Espere um instante ou peça no caixa.");
  }
}

/** A mesma frase do servidor (totem-pedido.ts, CARTAO_EM_ANDAMENTO_NO_TOTEM): as telas não importam o domínio. */
export const CARTAO_EM_ANDAMENTO = "Há um pagamento no cartão em andamento neste totem: termine na maquininha ou chame o atendente.";
/**
 * O Pagar achou um pagamento no cartão de antes ainda na maquininha (T5-2c, H298): nem Pix nem outra cobrança até ele terminar
 * (quem está ali pode estar pagando nela). Como a espera pela cobrança de antes: a tela tenta de novo sozinha, de tempos em tempos.
 */
export class CartaoEmAndamento extends EsperandoACobrancaDeAntes {
  constructor() {
    super();
    this.message = CARTAO_EM_ANDAMENTO;
  }
}

/**
 * O "Pagar" que ficou sem resposta era um cartão que acabou SEM confirmação (B2 da re-revisão do PR 660): antes de cobrar de novo, a
 * tela mostra a frase da H303 (nunca "nada foi cobrado"). Se a maquininha cobrar, o valor volta sozinho.
 */
export class CartaoSemConfirmacao extends Error {
  constructor() {
    super("Não conseguimos confirmar o pagamento no cartão. Se o valor for cobrado, ele volta sozinho.");
  }
}

export interface RetomaCobranca {
  /** O QR desta cobrança apareceu na tela: guarda a referência no aparelho. */
  mostrada(cobranca: CobrancaNaTela, modo: ModoDeComer): void;
  /**
   * A tela mostrou a cobrança que a retomada trouxe (L14): ela passa a ser do pedido de agora, e o "sem confirmação" dela marca este
   * pedido. Sem isto, a cobrança fica com o dono de antes (o pedido que a pagou, ou nenhum, se a página reabriu).
   */
  assumida?(cobrancaId: string): void;
  /**
   * A cobrança que ficou de antes: aberta (volta para a tela do Pix), paga ou devolvida (mostra o fim), ou nenhuma. Antes disso
   * acerta o "Pagar" cuja resposta se perdeu: acha a cobrança pela chave e a cancela (o QR dela nunca apareceu). `soNaTela`: não
   * mexe nele, porque alguém está com um pedido aberto e pode estar pagando agora; e o cartão guardado sem confirmação marca este
   * pedido (só a retomada do descanso, sem `soNaTela`, não marca o de outra pessoa: L12). Sem resposta do servidor: erro.
   */
  retomar(o?: { soNaTela?: boolean }): Promise<Retomada | null>;
  /**
   * Só o "Pagar" desta tela que ficou sem resposta (B2 da revisão do PR 660): acha a cobrança pela chave e a cancela pela rota da
   * forma (o cartão, perguntando à maquininha). Paga ou devolvida: o fim dela, para a tela mostrar. Sem confirmação: `semConfirmacao`
   * (nunca "nada foi cobrado"). Cancelada (ou nenhuma): nulo, e aí "nada foi cobrado" é verdade. Ainda esperando, um "Pagar" no
   * caminho (espera por ele), não achada logo depois do "Pagar" (H305) ou sem resposta do servidor: erro. Depois, o cartão guardado
   * no aparelho (B1 da 3ª revisão do PR 696): na maquininha, cancela perguntando a ela (não deixou: erro); sem confirmação, marca e diz;
   * pago, o fim. O Pix guardado não mexe.
   */
  resolverSemResposta(atual?: PedidoNaTela): Promise<FimNoRecomecar | { modo: ModoDeComer; cobranca: CobrancaNaTela } | { semConfirmacao: true } | null>;
  /** Há cobrança guardada (ou um "Pagar" sem resposta) por resolver agora. O fim antigo não: espera calado o próximo Pagar. */
  pendente(): boolean;
  /** A senha ou a devolução já esteve na tela e saiu: esquece. Só a tela sabe disso; saber o fim não basta. */
  fimVisto(): void;
}

/**
 * O que fica no aparelho: a cobrança na tela, com a hora em que o Pix dela vence (a do servidor), e, à parte, a chave do "Pagar"
 * que ainda não teve resposta.
 */
/** `forma`: "cartao" para o pagamento na maquininha (T5-2c, H300); sem ela, o Pix (o que os aparelhos de antes guardaram). */
export type Guardada = { cobrancaId: string; modo: ModoDeComer; venceEm: string | null; forma?: "cartao" };

/** Por quanto tempo o fim de uma cobrança espera por quem pagou. Depois, ele já foi: a senha não aparece para o próximo cliente. */
const FIM_VALE_MS = 30 * 60_000;
/**
 * O fim é antigo? Só com horas do SERVIDOR, as três da mesma origem: o relógio do aparelho pode estar errado, e um pagamento de
 * agora não pode parecer antigo. O pago conta da hora do pagamento; a devolução não diz a hora, e conta do vencimento do Pix (o
 * último instante em que podia ser pago). Sem saber a hora: não é antigo (na dúvida, quem pagou vê).
 */
export function fimAntigo(g: Pick<Guardada, "venceEm">, s: { agora?: string; pagoEm?: string }): boolean {
  const desde = s.pagoEm ?? g.venceEm;
  return !!desde && !!s.agora && Date.parse(s.agora) - Date.parse(desde) > FIM_VALE_MS;
}
export type Gaveta = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const NOME = "erp_totem_cobranca";
const NOME_DA_CHAVE = "erp_totem_pagando";
/**
 * Quando começou o "Pagar" da chave guardada e de qual forma (L8 da revisão do PR 660): junto da chave, para o reinício com o
 * "Pagar com cartão" a caminho não esquecer a chave na primeira busca (H305). Só a hora do aparelho e a forma.
 */
const NOME_DO_DESDE = "erp_totem_pagando_desde";
/** O "Pagar" sem resposta: quando começou (relógio do aparelho) e a forma. */
export type PagandoDesde = { em: number; forma: "pix" | "cartao" };
/**
 * A marca de que o servidor já disse a este armazenamento qual é a última cobrança do totem (H277). Sem ela, o armazenamento é
 * novo, foi apagado (o modo quiosque pode apagar ao reiniciar) ou a pergunta ainda não teve resposta: a fonte pergunta ao servidor.
 * Com ela, o que está guardado vale (inclusive "nada": a senha já foi vista e esquecida, e não volta).
 */
const NOME_DA_MARCA = "erp_totem_aparelho";

/** O armazenamento do navegador do totem (nulo fora dele, ou bloqueado). */
export function gavetaDoNavegador(): Gaveta | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Lê e grava no aparelho; sem armazenamento (ou com ele cheio ou bloqueado), vale só a memória. */
export function criarGaveta(gaveta: Gaveta | null) {
  /** Havia algo guardado que não deu para ler (ex.: uma forma desconhecida): como apagado, o servidor diz qual é a última. */
  let ilegivel = false;
  let atual: Guardada | null = ler();
  let pagando: string | null = lerChave();
  let desde: PagandoDesde | null = lerDesde();
  // A hora sem a chave (sobrou de antes): não vale nada e sai do armazenamento.
  if (pagando === null && desde !== null) {
    desde = null;
    gravar(NOME_DO_DESDE, null);
  }
  // A marca NÃO é gravada aqui: só quando o servidor respondeu qual é a última cobrança (`marcar`, em fonte/servidor.ts; revisão do
  // PR 645, B1). Aberto sem rede e recarregado, o armazenamento continua "apagado" e a pergunta é feita de novo.
  const apagada = !temMarca() || ilegivel;
  function gravar(nome: string, valor: string | null) {
    try {
      if (valor) gaveta?.setItem(nome, valor);
      else gaveta?.removeItem(nome);
    } catch {
      // Sem armazenamento: vale a memória.
    }
  }
  function temMarca(): boolean {
    try {
      return gaveta?.getItem(NOME_DA_MARCA) === "1";
    } catch {
      return false;
    }
  }
  function lerDesde(): PagandoDesde | null {
    try {
      const d = JSON.parse(gaveta?.getItem(NOME_DO_DESDE) ?? "null") as Partial<PagandoDesde> | null;
      return d && Number.isFinite(d.em) && (d.forma === "pix" || d.forma === "cartao") ? { em: d.em!, forma: d.forma } : null;
    } catch {
      return null;
    }
  }
  function lerChave(): string | null {
    try {
      const c = gaveta?.getItem(NOME_DA_CHAVE);
      return c && /^[A-Za-z0-9_-]{20,100}$/.test(c) ? c : null;
    } catch {
      return null;
    }
  }
  function ler(): Guardada | null {
    try {
      const g = JSON.parse(gaveta?.getItem(NOME) ?? "null") as (Omit<Partial<Guardada>, "forma"> & { forma?: unknown }) | null;
      // Uma forma desconhecida não vira Pix: sem saber a forma, não dá para perguntar pela rota certa (a última, do servidor, diz).
      if (!g) return null;
      if (!/^\d{1,10}$/.test(g.cobrancaId ?? "") || (g.modo !== "aqui" && g.modo !== "levar") || (g.forma !== undefined && g.forma !== "cartao")) {
        // Sai do armazenamento junto com a marca: se a página cair antes de o servidor responder, abre de novo como apagada.
        ilegivel = true;
        gravar(NOME_DA_MARCA, null);
        gravar(NOME, null);
        return null;
      }
      const venceEm = typeof g.venceEm === "string" && Number.isFinite(Date.parse(g.venceEm)) ? g.venceEm : null;
      return { cobrancaId: g.cobrancaId!, modo: g.modo, venceEm, ...(g.forma === "cartao" ? { forma: "cartao" as const } : {}) };
    } catch {
      ilegivel = gaveta !== null;
      return null;
    }
  }
  return {
    /** O armazenamento abriu novo ou apagado (sem a marca; sem armazenamento, sempre): vale perguntar ao servidor (H277). */
    apagada,
    /** Grava a marca: o servidor já respondeu (ou o armazenamento tem o que vale). Daqui em diante, o que está guardado vale. */
    marcar() {
      gravar(NOME_DA_MARCA, "1");
    },
    get atual() {
      return atual;
    },
    guardar(g: Guardada | null) {
      atual = g;
      gravar(NOME, g && JSON.stringify(g));
    },
    get pagando() {
      return pagando;
    },
    guardarPagando(chave: string | null) {
      pagando = chave;
      gravar(NOME_DA_CHAVE, chave);
      if (chave === null) this.guardarDesde(null);
    },
    /** Só com uma chave guardada; sem ela, nada. */
    get desde(): PagandoDesde | null {
      return pagando === null ? null : desde;
    },
    guardarDesde(d: PagandoDesde | null) {
      desde = d;
      gravar(NOME_DO_DESDE, d && JSON.stringify(d));
    },
  };
}
