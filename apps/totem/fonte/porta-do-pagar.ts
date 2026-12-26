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
 * | paga ou devolvida há muito tempo                  | gerar (quem pagou já foi)                                |
 * | sem resposta do servidor                          | não gerar                                                |
 */
export type CobrancaGuardada = "nenhuma" | "aguardando" | "pago" | "devolvido" | "vencido" | "cancelado" | "sem_resposta";
export type Decisao = "gerar" | "cancelar" | "esperar" | "mostrar_o_fim" | "nao_gerar";

export function portaDoPagar(c: {
  situacao: CobrancaGuardada;
  /** É a cobrança deste mesmo pedido (a mesma chave). */
  doMesmoPedido: boolean;
  /** O cancelar já foi tentado agora, e o servidor respondeu. */
  jaTentouCancelar: boolean;
  /** O fim aconteceu há mais tempo do que a senha fica disponível (retomada.ts). */
  antiga: boolean;
}): Decisao {
  switch (c.situacao) {
    case "nenhuma":
    case "vencido":
    case "cancelado":
      return "gerar";
    case "aguardando":
      return c.doMesmoPedido ? "gerar" : c.jaTentouCancelar ? "esperar" : "cancelar";
    case "pago":
    case "devolvido":
      return c.antiga ? "gerar" : "mostrar_o_fim";
    case "sem_resposta":
      return "nao_gerar";
  }
}
