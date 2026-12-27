/**
 * Fonte de dados da SENHA PRONTA (T4, decisão 0066): o painel de retirada (TV) e a página "Acompanhe pelo celular", sem
 * app. É a única porta por onde essas duas telas recebem dados; elas só LEEM e não decidem nada.
 *
 * Quem decide é a fonte (na real, o servidor):
 *  - em que etapa cada senha está (pela produção: E14/E15);
 *  - quando uma senha sai do "Pronto": depois de `MINUTOS_NO_PRONTO` ou quando o pedido é entregue (na mesa ou no caixa);
 *  - o modo (H3): "Comer aqui" (o atendente leva até a mesa, H9) ou "Levar" (o cliente retira no caixa);
 *  - o nome que aparece: SÓ o primeiro nome (H4/H15), nunca sobrenome, telefone, e-mail ou CPF;
 *  - a previsão (a mesma conta do acompanhamento da E28).
 *
 * `index.ts` escolhe a implementação (`escolherFonteDoPainel`): a FICTÍCIA (`painel-ficticio.ts`, dados de exemplo) ou, na
 * montagem com a fonte do servidor, a REAL (`painel-servidor.ts`, PR 5a do plano da senha; decisão 0077):
 *  - `filaDoPainel()`: a unidade vem do APARELHO pareado (a TV, cookie próprio), nunca do endereço da página;
 *  - `acompanharPedido(codigo)`: o código do endereço é um segredo que não dá para adivinhar (como o link do pedido
 *    online da E27); código errado e código vencido respondem igual ("não encontrado"), e a leitura tem limite de
 *    requisições.
 */
import type { LugarNaLoja, ModoDeComer } from "./tipos";

export type { LugarNaLoja, ModoDeComer };

/**
 * De onde veio o pedido da senha. "app" (H96): a loja online (site ou aplicativo); a TV mostra o símbolo do app.
 * "balcao" (ideia 28, PR 5b): o pedido feito com a equipe, no atendimento ou no caixa (os dois com o mesmo símbolo).
 * "totem": sem símbolo. A fonte real ainda não manda "balcao" (entra no PR 5a, com a TV ligada ao servidor).
 */
export type OrigemDaSenha = "totem" | "app" | "balcao";

/** Quanto tempo uma senha fica no "Pronto" se ninguém der baixa. Decidido pelo responsável em 26/12/2026: 5 minutos. */
export const MINUTOS_NO_PRONTO = 5;

/** A linha de etapas do cliente (mesmas palavras da cozinha e do acompanhamento da E28). */
export type EtapaDaSenha = "recebido" | "preparando" | "pronto";

export const ETAPAS_DA_SENHA: readonly EtapaDaSenha[] = ["recebido", "preparando", "pronto"];

export const NOME_DA_ETAPA_DA_SENHA: Record<EtapaDaSenha, string> = {
  recebido: "Recebido",
  preparando: "Preparando",
  pronto: "Pronto",
};

/** Uma senha no painel da TV. */
export type SenhaNoPainel = {
  /** A senha do dia, já pronta para mostrar (ex.: "047"). */
  senha: string;
  /** H4/H15: só o primeiro nome, quando o cliente deu um. Nulo sem nome. */
  primeiroNome: string | null;
  /** Data e hora (ISO) em que ficou pronta. Nulo enquanto prepara. */
  prontoEm: string | null;
  /**
   * H3: "aqui" (Comer aqui, `tipo='balcao'`: o atendente leva até a mesa, H9) ou "levar" (`tipo='retirada'`: retire no
   * caixa). Não é dado pessoal: pode aparecer na TV.
   */
  modo: ModoDeComer;
  /** H90/H91/H97: a mesa (número) ou a bancada, só no Comer aqui e quando o cliente escolheu. Nulo no Levar. */
  mesa: LugarNaLoja | null;
  /**
   * H96: "app" para o pedido feito pela loja online (retirada ou comer aqui; delivery não entra na TV). "balcao" para o
   * pedido feito com a equipe (atendente ou caixa).
   */
  origem: OrigemDaSenha;
};

/**
 * Uma mesa pronta (plano da senha, PR 6; S2 e D5; decisão 0077, H10 a H14): o pedido de MESA (a comanda, sem senha). Só no
 * Pronto, como "Mesa 12": só o número da mesa e a hora do pronto (nada de nome, itens nem valores).
 */
export type MesaProntaNoPainel = {
  /** O número da mesa, de 1 a 999. */
  mesa: number;
  /** Data e hora (ISO) em que ficou pronta. */
  prontoEm: string;
};

/** O que a TV mostra. A fonte já tira quem passou do tempo ou já recebeu o pedido. */
export type FilaDoPainel = {
  /** Na ordem em que entraram na cozinha (a mais antiga primeiro). */
  preparando: SenhaNoPainel[];
  /** A que ficou pronta por último vem primeiro. */
  prontos: SenhaNoPainel[];
  /** As mesas prontas (D5: só no Pronto), a mais recente primeiro. Sem o campo (a fonte de exemplo): nenhuma. */
  mesas?: MesaProntaNoPainel[];
  /** Data e hora (ISO) da leitura. */
  lidoEm: string;
};

export type PrevisaoDaSenha = {
  /** Texto pronto, ex.: "15 a 20 min". */
  faixa: string;
  /** Data e hora (ISO) prevista para ficar pronto. */
  prontoPorVolta: string;
};

/**
 * O que a página "Acompanhe pelo celular" mostra. SEM dado pessoal nenhum (nem o primeiro nome), sem valor, sem itens e
 * sem nada interno: só a senha, o modo (Comer aqui ou Levar), a mesa, a etapa e a previsão.
 */
export type AcompanhamentoDaSenha =
  | { encontrado: false }
  | {
      encontrado: true;
      senha: string;
      /** H3: muda o texto do "Pronto" (aqui: o atendente leva até a mesa; levar: retire no caixa). */
      modo: ModoDeComer;
      /** H90/H97: a mesa (número) ou a bancada (só no Comer aqui, quando houver). Não é dado pessoal. */
      mesa: LugarNaLoja | null;
      etapa: EtapaDaSenha;
      /** Nula quando já está pronto (ou a cozinha ainda não estimou). */
      previsao: PrevisaoDaSenha | null;
      /**
       * O pedido já foi entregue (Comer aqui: na mesa; Levar: retirado no caixa). A página para de atualizar. O nome do
       * campo ficou do T4; vale para os dois modos.
       */
      retirado: boolean;
      lidoEm: string;
    };

/**
 * A TV não está ligada ao sistema: não pareada, revogada ou de outra unidade (a fonte real, decisão 0077). A tela mostra "TV
 * desligada do sistema", sem dado interno, e o caminho para parear de novo.
 */
export class TvDesligadaDoSistema extends Error {
  constructor() {
    super("TV desligada do sistema.");
    this.name = "TvDesligadaDoSistema";
  }
}

/**
 * O sistema RESPONDEU, mas com erro (a fonte real): 429 (muitas perguntas), 409, 5xx... Não é "sem resposta": a tela não conta o
 * tempo sem sinal por causa do 429, e a TV desligada continua no ritmo de desligada (revisão do PR 647, L4).
 */
export class RespostaComErro extends Error {
  constructor(readonly status: number) {
    super(`A fila respondeu ${status}.`);
    this.name = "RespostaComErro";
  }
}

export interface FonteDoPainel {
  /** Verdadeiro na implementação de exemplo (as telas mostram "Dados de exemplo"). */
  readonly ficticia: boolean;
  /** De quanto em quanto tempo a TV pergunta (a real: 5 s, PR 5a). Sem ele, o padrão da tela. */
  readonly lerACadaMs?: number;
  /**
   * As senhas da unidade. Falha (rejeita) sem conexão: a TV mostra "sem conexão". Com `TvDesligadaDoSistema`: a TV não está
   * ligada ao sistema.
   */
  filaDoPainel(unidadeId: number): Promise<FilaDoPainel>;
  /** A senha do código do QR. Falha (rejeita) sem conexão; código desconhecido devolve `{ encontrado: false }`. */
  acompanharPedido(codigo: string): Promise<AcompanhamentoDaSenha>;
}
