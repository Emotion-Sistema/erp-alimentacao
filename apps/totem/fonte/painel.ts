/**
 * Fonte de dados da SENHA PRONTA (T4, decisão 0066): o painel de retirada (TV) e a página "Acompanhe pelo celular", sem
 * app. É a única porta por onde essas duas telas recebem dados; elas só LEEM e não decidem nada.
 *
 * Quem decide é a fonte (na real, o servidor):
 *  - em que etapa cada senha está (pela produção: E14/E15);
 *  - quando uma senha sai do "Pronto": depois de `MINUTOS_NO_PRONTO` ou quando o cliente retira;
 *  - o nome que aparece: SÓ o primeiro nome (H4/H15), nunca sobrenome, telefone, e-mail ou CPF;
 *  - a previsão (a mesma conta do acompanhamento da E28).
 *
 * `index.ts` escolhe a implementação (`escolherFonteDoPainel`). Hoje é a FICTÍCIA (`painel-ficticio.ts`, dados de
 * exemplo, nada real). A real entra depois da T2a (motor "pagar antes do preparo") e da T2b (senha diária por unidade),
 * sem mudar as telas:
 *  - `filaDoPainel()`: a unidade vem do APARELHO pareado (molde da T1a), nunca do endereço da página;
 *  - `acompanharPedido(codigo)`: o código do endereço é um segredo que não dá para adivinhar (como o link do pedido
 *    online da E27); código errado e código vencido respondem igual ("não encontrado"), e a leitura tem limite de
 *    requisições.
 */
/** Quanto tempo uma senha fica no "Pronto" se ninguém retirar. HIPÓTESE (a confirmar com o responsável): 5 minutos. */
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
};

/** O que a TV mostra. A fonte já tira quem passou do tempo ou retirou. */
export type FilaDoPainel = {
  /** Na ordem em que entraram na cozinha (a mais antiga primeiro). */
  preparando: SenhaNoPainel[];
  /** A que ficou pronta por último vem primeiro. */
  prontos: SenhaNoPainel[];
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
 * sem nada interno: só a senha, a etapa e a previsão.
 */
export type AcompanhamentoDaSenha =
  | { encontrado: false }
  | {
      encontrado: true;
      senha: string;
      etapa: EtapaDaSenha;
      /** Nula quando já está pronto (ou a cozinha ainda não estimou). */
      previsao: PrevisaoDaSenha | null;
      /** O cliente já retirou: a página para de atualizar. */
      retirado: boolean;
      lidoEm: string;
    };

export interface FonteDoPainel {
  /** Verdadeiro na implementação de exemplo (as telas mostram "Dados de exemplo"). */
  readonly ficticia: boolean;
  /** As senhas da unidade. Falha (rejeita) sem conexão: a TV mostra "sem conexão". */
  filaDoPainel(unidadeId: number): Promise<FilaDoPainel>;
  /** A senha do código do QR. Falha (rejeita) sem conexão; código desconhecido devolve `{ encontrado: false }`. */
  acompanharPedido(codigo: string): Promise<AcompanhamentoDaSenha>;
}
