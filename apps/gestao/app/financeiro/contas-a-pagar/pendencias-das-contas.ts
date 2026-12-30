/**
 * Os envios das contas a pagar que podem ter entrado (revisão do PR 748, B1; a mesma regra do caixa, PR 732): lançar, mudar e
 * pagar. Cada envio é guardado no `sessionStorage` da aba ANTES de ir ao servidor, com a chave e o que foi preenchido (nada
 * sensível: descrição, valores, datas, a conta de onde saiu o dinheiro; o arquivo do comprovante não, que não cabe nem precisa).
 * Se a resposta se perde e a pessoa fecha a gaveta (ou toca em Voltar, ou recarrega a página), ao abrir de novo a tela volta com
 * o MESMO conteúdo e a MESMA chave e avisa: tocar de novo confere sem gravar de novo (o servidor devolve o que já entrou).
 * - Uma pendência por ação e alvo: lançar (uma por aba: o `sessionStorage` já é da aba), mudar (por conta) e pagar (por conta e
 *   parcela). E por pessoa: outra pessoa que entre na mesma aba não vê as de quem saiu.
 * - Some só quando o servidor responde sobre AQUELA chave: 2xx (entrou) ou 409 (a chave já entrou com outro conteúdo). Um 401
 *   (a sessão caiu), um 5xx ou a falta de resposta não apagam. Resposta atrasada de um envio antigo não apaga a pendência nova
 *   (`limpar` confere a chave).
 * - Toda leitura e gravação vai ao `sessionStorage` na hora; a memória (`reserva`) é só para quando o navegador não deixa guardar.
 * Limites conhecidos: outra aba e outro aparelho não as veem (o `sessionStorage` é da aba).
 */
export type Pendencia<T> = {
  chave: string;
  campos: T;
  em: number;
  envios: number;
};

const PREFIXO = "erp-contas-a-pagar:";
const reserva = new Map<string, string>();
/** Só para os testes: esvazia a reserva em memória. */
export const esvaziarReservaParaTeste = () => reserva.clear();

const nomeDa = (usuarioId: number, alvo: string) =>
  `${PREFIXO}${usuarioId}:${alvo}`;

function lerTexto(nome: string): string | null {
  try {
    return sessionStorage.getItem(nome) ?? reserva.get(nome) ?? null;
  } catch {
    return reserva.get(nome) ?? null;
  }
}
function gravarTexto(nome: string, texto: string | null) {
  try {
    if (texto === null) sessionStorage.removeItem(nome);
    else sessionStorage.setItem(nome, texto);
    reserva.delete(nome);
  } catch {
    // Recusou gravar: a reserva vale, e a cópia que estiver no `sessionStorage` sai (senão a leitura acharia a velha).
    try {
      sessionStorage.removeItem(nome);
    } catch {
      /* nem apagar: só a reserva */
    }
    if (texto === null) reserva.delete(nome);
    else reserva.set(nome, texto);
  }
}
function nomesGuardados(): string[] {
  let doNavegador: string[] = [];
  try {
    doNavegador = Array.from(
      { length: sessionStorage.length },
      (_, i) => sessionStorage.key(i) ?? "",
    );
  } catch {
    /* sem armazenamento: só a reserva */
  }
  return [...new Set([...doNavegador, ...reserva.keys()])].filter((n) =>
    n.startsWith(PREFIXO),
  );
}

export const alvoDeLancar = "lancar";
export const alvoDeMudar = (contaId: number) => `mudar:${contaId}`;
export const alvoDePagar = (contaId: number, parcela: number) =>
  `pagar:${contaId}:${parcela}`;

export const pendenciasDasContas = {
  ler<T>(usuarioId: number, alvo: string): Pendencia<T> | null {
    try {
      const p = JSON.parse(
        lerTexto(nomeDa(usuarioId, alvo)) ?? "null",
      ) as Pendencia<T> | null;
      return p && typeof p === "object" && typeof p.chave === "string"
        ? p
        : null;
    } catch {
      return null;
    }
  },
  /** Guarda ANTES de enviar. A mesma chave de novo conta mais um envio (fica a hora do primeiro). */
  guardar<T>(usuarioId: number, alvo: string, chave: string, campos: T): void {
    const antes = this.ler<T>(usuarioId, alvo);
    const p: Pendencia<T> =
      antes?.chave === chave
        ? { ...antes, campos, envios: antes.envios + 1 }
        : { chave, campos, em: Date.now(), envios: 1 };
    gravarTexto(nomeDa(usuarioId, alvo), JSON.stringify(p));
  },
  /** A resposta do servidor sobre `chave`: some só com 2xx ou 409, e só se a pendência guardada é a desta chave. */
  responder(
    usuarioId: number,
    alvo: string,
    chave: string,
    status: number,
  ): boolean {
    const resolvida = (status >= 200 && status < 300) || status === 409;
    if (resolvida && this.ler(usuarioId, alvo)?.chave === chave)
      gravarTexto(nomeDa(usuarioId, alvo), null);
    return resolvida;
  },
  /** O pagamento pendente desta conta (de qualquer parcela), com o alvo dele. */
  doPagamento<T>(
    usuarioId: number,
    contaId: number,
  ): { alvo: string; pendencia: Pendencia<T> } | null {
    const inicio = nomeDa(usuarioId, `pagar:${contaId}:`);
    for (const nome of nomesGuardados())
      if (nome.startsWith(inicio)) {
        const alvo = nome.slice(nomeDa(usuarioId, "").length);
        const pendencia = this.ler<T>(usuarioId, alvo);
        if (pendencia) return { alvo, pendencia };
      }
    return null;
  },
};
