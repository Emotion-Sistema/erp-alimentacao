/**
 * A porta do Pagar (faxina, defeito 11): enquanto houver no aparelho uma cobrança sem fim conhecido, o totem não gera outra. É a
 * única regra que decide isso; a fonte real passa por ela antes de TODO Pagar, seja qual for a tela ou o cliente.
 *
 * | A cobrança guardada                               | O que fazer                                              |
 * |---------------------------------------------------|----------------------------------------------------------|
 * | nenhuma, vencida ou cancelada                     | gerar                                                    |
 * | esperando o Pix, e é a deste mesmo pedido         | gerar (a mesma chave: o servidor devolve a MESMA)        |
 * | esperando o Pix, de antes                         | cancelar e perguntar de novo                             |
 * | esperando o Pix, e o cancelar não a encerrou      | esperar (já paga, falta a confirmação chegar)            |
 * | paga ou devolvida, e ninguém viu                  | mostrar esse fim; não gerar                              |
 * | paga ou devolvida há muito tempo, e ninguém viu   | avisar (procure o caixa) e só depois gerar               |
 * | no cartão, esperando na maquininha, deste pedido  | gerar no cartão (a mesma chave: a MESMA cobrança)        |
 * | no cartão, esperando na maquininha, outro caso    | bloquear: nem Pix nem outra cobrança (H298)              |
 * | sem resposta do servidor                          | não gerar                                                |
 *
 * O cartão na maquininha nunca é cancelado aqui (T5-2c, H298): quem está ali pode estar pagando nela. Só a tela do cartão cancela,
 * pelo botão dela (a maquininha diz se valeu), e a maquininha encerra sozinha no prazo dela. Acabado sem pagamento (recusado,
 * cancelado, vencido ou sem confirmação, que nunca libera e devolve sozinho se cobrar), conta como "vencido".
 */
export type CobrancaGuardada = "nenhuma" | "aguardando" | "na_maquininha" | "pago" | "devolvido" | "vencido" | "cancelado" | "sem_resposta";
export type Decisao = "gerar" | "cancelar" | "esperar" | "mostrar_o_fim" | "avisar" | "nao_gerar" | "bloquear";

export function portaDoPagar(c: {
  situacao: CobrancaGuardada;
  /** É a cobrança deste mesmo pedido (a mesma chave e a mesma forma). */
  doMesmoPedido: boolean;
  /** O cancelar já foi tentado agora, e o servidor respondeu. */
  jaTentouCancelar: boolean;
  /** O fim aconteceu há mais tempo do que a senha fica disponível, pela hora do SERVIDOR (retomada.ts). */
  antiga: boolean;
}): Decisao {
  switch (c.situacao) {
    case "nenhuma":
    case "vencido":
    case "cancelado":
      return "gerar";
    case "aguardando":
      return c.doMesmoPedido ? "gerar" : c.jaTentouCancelar ? "esperar" : "cancelar";
    case "na_maquininha":
      return c.doMesmoPedido ? "gerar" : "bloquear";
    case "pago":
    case "devolvido":
      return c.antiga ? "avisar" : "mostrar_o_fim";
    case "sem_resposta":
      return "nao_gerar";
  }
}
