/**
 * Os envios das contas a pagar que podem ter entrado (revisão do PR 748, B1; a mesma regra do caixa, PR 732): lançar, mudar e
 * pagar. Cada envio é guardado no `sessionStorage` da aba ANTES de ir ao servidor, com a chave e o que foi preenchido (nada
 * sensível: descrição, valores, datas, a conta de onde saiu o dinheiro; o arquivo do comprovante não, que não cabe nem precisa).
 * Se a resposta se perde e a pessoa fecha a gaveta (ou toca em Voltar, ou recarrega a página), ao abrir de novo a tela volta com
 * o MESMO conteúdo e a MESMA chave e avisa: tocar de novo confere sem gravar de novo (o servidor devolve o que já entrou).
 * - Uma pendência por ação e alvo: lançar (uma por aba: o `sessionStorage` já é da aba), mudar (por conta) e pagar (por conta e
 *   parcela). E por pessoa: outra pessoa que entre na mesma aba não vê as de quem saiu.
 * - Some quando o servidor responde sobre AQUELA chave (revisão do PR 748, L1 e L2; a regra do caixa, PR 754):
 *   - 2xx: entrou (ou o servidor devolveu o que já tinha entrado);
 *   - 409 com `codigo: "ja_gravado"`: a chave já entrou com outro conteúdo;
 *   - uma recusa clara (4xx que não é 401, inclusive o 409 `versao_mudou`) SÓ se aquela chave foi enviada uma vez só: com
 *     mais de um envio, um anterior pode ter entrado (o caixa conta os envios do mesmo jeito);
 *   - não apagam: o 409 sem código, o 401 (a sessão caiu), o 5xx e a falta de resposta.
 *   Resposta atrasada de um envio antigo não apaga a pendência nova (confere a chave). A pessoa também pode descartar o envio
 *   (botão "Descartar este envio", com confirmação).
 * - Toda leitura e gravação vai ao `sessionStorage` na hora; a memória (`reserva`) é só para quando o navegador não deixa guardar.
 * - **Só as do operador da aba** (L3 da revisão do PR 818): quando outro operador entra na mesma aba (ao entrar, a Casca chama
 *   `limparDeOutros`; e a cada leitura ou gravação daqui), as pendências de quem saiu são apagadas do `sessionStorage` e da
 *   reserva: nada de uma pessoa (descrições, valores, motivos) fica guardado para a próxima. As do próprio operador continuam
 *   (também depois de recarregar a página ou de entrar de novo com a sessão vencida).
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

/** O operador dono de uma pendência guardada (o número logo depois do prefixo), ou nulo se o nome não é desse jeito. */
const operadorDo = (nome: string): number | null => {
  const m = /^(\d+):/.exec(nome.slice(PREFIXO.length));
  return m ? Number(m[1]) : null;
};

/** Apaga as pendências de qualquer outro operador (L3 da revisão do PR 818). Devolve quantas saíram. */
function limparDeOutros(usuarioId: number): number {
  let saiu = 0;
  for (const nome of nomesGuardados())
    if (operadorDo(nome) !== usuarioId) {
      gravarTexto(nome, null);
      saiu++;
    }
  return saiu;
}

export const alvoDeLancar = "lancar";
export const alvoDeMudar = (contaId: number) => `mudar:${contaId}`;
export const alvoDePagar = (contaId: number, parcela: number) =>
  `pagar:${contaId}:${parcela}`;

export const pendenciasDasContas = {
  /** Ao entrar (a Casca chama) e quando o operador da aba muda: as pendências de outro operador saem. */
  limparDeOutros,
  ler<T>(usuarioId: number, alvo: string): Pendencia<T> | null {
    limparDeOutros(usuarioId);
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
    limparDeOutros(usuarioId);
    const antes = this.ler<T>(usuarioId, alvo);
    const p: Pendencia<T> =
      antes?.chave === chave
        ? { ...antes, campos, envios: antes.envios + 1 }
        : { chave, campos, em: Date.now(), envios: 1 };
    gravarTexto(nomeDa(usuarioId, alvo), JSON.stringify(p));
  },
  /**
   * A resposta do servidor sobre `chave` (`status` e o `codigo` do 409, se veio). Devolve o que houve: "entrou" (2xx ou o 409
   * `ja_gravado`), "recusada" (recusa clara com um envio só: a pendência some), ou null (a pendência fica).
   */
  responder(usuarioId: number, alvo: string, chave: string, status: number, codigo?: string | null): "entrou" | "recusada" | null {
    const agora = this.ler(usuarioId, alvo);
    if (agora?.chave !== chave) return null;
    const entrou = (status >= 200 && status < 300) || (status === 409 && codigo === "ja_gravado");
    // O 409 é recusa clara só com um código que diz que nada entrou: a versão mudou, o mês da despesa fixa já tem conta
    // (`mes_ja_lancado`), a chave é de outro lançamento (`chave_outra`; revisão do PR 772) ou a taxa do cartão já está
    // cadastrada (`ja_cadastrada`; E30 PR 12).
    const clara = status >= 400 && status < 500 && status !== 401 && (status !== 409 || ["versao_mudou", "mes_ja_lancado", "chave_outra", "ja_cadastrada"].includes(codigo ?? ""));
    const resultado = entrou ? "entrou" : clara && agora.envios === 1 ? "recusada" : null;
    if (resultado) gravarTexto(nomeDa(usuarioId, alvo), null);
    return resultado;
  },
  /** A pessoa descartou o envio (com confirmação): some sem perguntar ao servidor. */
  descartar(usuarioId: number, alvo: string): void {
    gravarTexto(nomeDa(usuarioId, alvo), null);
  },
  /** A primeira pendência cujo alvo começa com `prefixo` (ex.: os meses de uma despesa fixa), com o alvo dela. */
  doPrefixo<T>(usuarioId: number, prefixo: string): { alvo: string; pendencia: Pendencia<T> } | null {
    limparDeOutros(usuarioId);
    const inicio = nomeDa(usuarioId, prefixo);
    for (const nome of nomesGuardados())
      if (nome.startsWith(inicio)) {
        const alvo = nome.slice(nomeDa(usuarioId, "").length);
        const pendencia = this.ler<T>(usuarioId, alvo);
        if (pendencia) return { alvo, pendencia };
      }
    return null;
  },
  /** O pagamento pendente desta conta (de qualquer parcela), com o alvo dele. */
  doPagamento<T>(
    usuarioId: number,
    contaId: number,
  ): { alvo: string; pendencia: Pendencia<T> } | null {
    limparDeOutros(usuarioId);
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

/** O código do 409 que o servidor manda em `dados.codigo` (revisão do PR 748, L1). */
export const codigoDaResposta = (r: { dados: unknown }): string | null => {
  const d = (r.dados as { dados?: { codigo?: unknown } } | null)?.dados?.codigo;
  return typeof d === "string" ? d : null;
};
