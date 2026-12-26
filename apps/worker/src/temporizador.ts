/** O registro dos erros das tarefas repetidas do worker. */
export type Registrar = (nivel: string, mensagem: string, extra?: Record<string, unknown>) => void;

const REPETIR_O_ERRO_MS = 60_000;

/** Quem registra os erros de uma tarefa: o mesmo texto, no máximo uma vez por minuto (`todos`: registra sempre). */
export function registradorDeErro(registrar: Registrar, mensagem: string, todos = false): (erro: unknown) => void {
  let ultimo = { texto: "", em: 0 };
  return (erro) => {
    const texto = erro instanceof Error ? erro.message : String(erro);
    if (!todos && texto === ultimo.texto && Date.now() - ultimo.em <= REPETIR_O_ERRO_MS) return;
    registrar("erro", mensagem, { erro: texto });
    ultimo = { texto, em: Date.now() };
  };
}
