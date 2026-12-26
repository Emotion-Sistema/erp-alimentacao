/**
 * Os temporizadores do worker: cada tarefa roda de tempos em tempos, fora do laço da entrega à produção (RC-01), e as regras
 * são as mesmas para todas:
 * - nunca duas voltas da mesma tarefa ao mesmo tempo: se a anterior não acabou, pula a vez;
 * - erro não para o worker nem as outras tarefas; o mesmo erro (ex.: banco fora) vai ao log no máximo uma vez por minuto;
 * - `encerrar` para os relógios e espera a volta em andamento de todas (nenhuma tarefa nova fica de fora).
 */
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

export type TarefaRepetida = {
  aCadaMs: number;
  /** Roda já ao ligar o worker, além de a cada `aCadaMs`. */
  aoSubir: boolean;
  /** A mensagem do log quando dá erro. */
  aoFalhar: string;
  /** Registra todo erro, sem o limite de uma vez por minuto (tarefas que rodam de minuto em minuto ou mais). */
  todoErro?: true;
  fazer: () => Promise<unknown>;
};

export function criarTemporizadores(registrar: Registrar) {
  const relogios: NodeJS.Timeout[] = [];
  const emAndamento = new Set<Promise<void>>();
  let encerrando = false;

  function repetir(t: TarefaRepetida): void {
    const falhou = registradorDeErro(registrar, t.aoFalhar, t.todoErro);
    let rodando = false;
    const volta = () => {
      if (encerrando || rodando) return;
      rodando = true;
      const esta: Promise<void> = (async () => t.fazer())()
        .then(() => undefined, falhou)
        .finally(() => {
          rodando = false;
          emAndamento.delete(esta);
        });
      emAndamento.add(esta);
    };
    if (t.aoSubir) volta();
    relogios.push(setInterval(volta, t.aCadaMs));
  }

  async function encerrar(): Promise<void> {
    encerrando = true;
    for (const r of relogios) clearInterval(r);
    await Promise.all(emAndamento);
  }

  return { repetir, encerrar };
}
