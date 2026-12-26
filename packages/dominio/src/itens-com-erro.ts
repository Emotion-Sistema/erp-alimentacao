/**
 * Para as voltas do worker que tratam uma lista: um item por vez, cada um com o seu tratamento de erro, para que o erro de
 * um não segure os seguintes (o mesmo da conferência dos pagamentos online, PR 461). Quem falhou não é marcado como feito:
 * a próxima volta tenta de novo.
 */
export class ItensComErro {
  total = 0;
  /** O primeiro que falhou e a mensagem (só isso vai para o registro). */
  primeiro: string | null = null;

  async tentar(item: string, fazer: () => Promise<void>): Promise<void> {
    try {
      await fazer();
    } catch (erro) {
      this.total++;
      this.primeiro ??= `${item}: ${(erro instanceof Error ? erro.message : String(erro)).slice(0, 300)}`;
    }
  }

  /** No fim da volta: se algum falhou, o erro sobe para quem chamou registrar. */
  conferir(): void {
    if (this.total > 0) throw new Error(`${this.total} ${this.total === 1 ? "item" : "itens"} com erro (os outros seguiram). O primeiro, ${this.primeiro}`);
  }
}
