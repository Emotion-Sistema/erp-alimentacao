/** Erros de regra com código estável, traduzidos em resposta HTTP pela borda. */
export type CodigoDeErro =
  | "nao_autenticado"
  | "sem_permissao"
  | "dados_invalidos"
  | "conflito"
  | "nao_encontrado"
  | "bloqueado" // muitas tentativas erradas
  | "segundo_fator" // falta confirmar o código do aplicativo autenticador
  | "confirmar_codigo" // ação sensível na estação: digite o código pessoal de novo
  | "trocar_senha" // entrou com a senha provisória: crie a senha nova (decisão 0011, "Definir nova senha")
  | "desatualizado"; // o que a tela mostra ficou velho (ex.: o painel foi calculado em outro dia; decisão 0081): atualize a tela

export class ErroDeRegra extends Error {
  constructor(
    readonly codigo: CodigoDeErro,
    mensagem: string,
    /**
     * O que a tela precisa para oferecer o próximo passo (ex.: a pessoa desligada com o mesmo CPF, para readmitir; decisão
     * 0063). Vai na resposta como `dados`: nunca dado sensível.
     */
    readonly dados?: Record<string, unknown>,
  ) {
    super(mensagem);
  }
}

export * from "./rede-publica";
