/**
 * As pendências de sangria e suprimento da tela do caixa (`InicioDoTurno.tsx`), na aba (`sessionStorage`).
 */
/**
 * Um lançamento de sangria ou de suprimento que pode ter entrado (revisões do PR 732): guardado ANTES de enviar e mantido
 * enquanto o servidor não disser o que houve com a chave (sem resposta, resposta presa, janela fechada durante o envio).
 * Um por tipo (sangria e suprimento separados), com o turno, no `sessionStorage` da aba: sair pelo menu e voltar, ou
 * recarregar a página (F5), não o perdem. Só o conteúdo do lançamento (valor, motivo, envelope) e a chave; nunca a senha.
 * A janela do mesmo tipo, aberta de novo, volta com o MESMO conteúdo e a MESMA chave e avisa: com o mesmo conteúdo, o
 * servidor devolve o já gravado; com outro, recusa (409, o anterior já entrou) e a janela leva a fechar e conferir. Some
 * quando o servidor responde sobre a chave (2xx, o 409 "ja_lancado" ou o "ja_lancado_outro_turno"; outra recusa clara, que
 * não seja 401 nem outro 409 (o "envelope_repetido" é recusa clara), só se a chave foi enviada uma vez só). Uma por turno: outro operador na mesma aba tem as dele; a do turno que fechou é descartada quando o operador dele
 * volta e o turno aparece fechado (o operador vem do servidor, na situação do caixa: com outro operador entrando em outra aba
 * do mesmo navegador, a tela de A recebe a situação de B e não apaga nada de A; e, vendo o operador mudar, avisa e não deixa
 * lançar; o servidor confere o turno que a tela manda e recusa com "turno_outro", que não apaga a pendência). Limites conhecidos: outro
 * aparelho; uma aba nova (fechar a aba e abrir de novo), porque o `sessionStorage` é da aba; e, na outra aba do mesmo
 * navegador, a pendência fica guardada, mas só volta a valer quando a pessoa entrar de novo nesta aba.
 */
export type Pendencia = {
  chave: string;
  conteudo: string;
  valor: string;
  motivo: string;
  envelope: string;
  centavos: number;
  /** Quando foi enviado (para o aviso "às HH:MM"). */
  em: number;
  /** Quantas vezes esta chave foi enviada (uma recusa que não é 409 só apaga a pendência com um envio só). */
  envios: number;
};
export type TipoDeMovimento = "sangria" | "suprimento";
/** As pendências de um turno, na aba, com o operador dele (para descartar o turno dele quando aparecer fechado). */
export type PendenciasDoTurno = { operador: number | null; sangria: Pendencia | null; suprimento: Pendencia | null };

/**
 * As pendências da aba, uma chave do `sessionStorage` por turno (`erp-caixa-pendencias:<turno>`; revisão do PR 732): cada
 * operador lê só a do próprio turno, e trocar de operador na mesma aba não apaga a do outro. Toda leitura e gravação vai ao
 * `sessionStorage` NA HORA e muda só o tipo em questão (ler, mudar, gravar): uma tela antiga (desmontada, com uma resposta
 * atrasada) nunca grava por cima com uma cópia velha. A memória (`reserva`) é só para quando o navegador não deixa guardar.
 */
const PREFIXO_DAS_PENDENCIAS = "erp-caixa-pendencias:";
const reserva = new Map<string, PendenciasDoTurno>();
/** Só para os testes: esvazia a reserva em memória. */
export const esvaziarReservaParaTeste = () => reserva.clear();
const vazio = (): PendenciasDoTurno => ({ operador: null, sangria: null, suprimento: null });
function lerDoTurno(sessaoId: number): PendenciasDoTurno {
  const chave = PREFIXO_DAS_PENDENCIAS + sessaoId;
  try {
    const p = JSON.parse(sessionStorage.getItem(chave) ?? "null") as PendenciasDoTurno | null;
    // Nada guardado no `sessionStorage`: pode estar na reserva (o navegador deixou ler, mas recusou gravar; revisão do PR 732).
    if (!p || typeof p !== "object") return reserva.get(chave) ?? vazio();
    return { operador: p.operador ?? null, sangria: p.sangria ?? null, suprimento: p.suprimento ?? null };
  } catch {
    return reserva.get(chave) ?? vazio();
  }
}
function gravarDoTurno(sessaoId: number, p: PendenciasDoTurno) {
  const chave = PREFIXO_DAS_PENDENCIAS + sessaoId;
  const nada = !p.sangria && !p.suprimento;
  try {
    if (nada) sessionStorage.removeItem(chave);
    else sessionStorage.setItem(chave, JSON.stringify(p));
    reserva.delete(chave);
  } catch {
    // Recusou gravar: a reserva vale, e a cópia que estiver no `sessionStorage` sai (senão a leitura acharia a velha).
    try {
      sessionStorage.removeItem(chave);
    } catch {
      /* nem apagar: só a reserva */
    }
    if (nada) reserva.delete(chave);
    else reserva.set(chave, p);
  }
}
export const pendencias = {
  ler: (tipo: TipoDeMovimento, sessaoId: number | null): Pendencia | null => (sessaoId === null ? null : lerDoTurno(sessaoId)[tipo]),
  gravar: (tipo: TipoDeMovimento, p: Pendencia | null, sessaoId: number | null, operador: number | null) => {
    if (sessaoId === null) return;
    const atual = lerDoTurno(sessaoId);
    gravarDoTurno(sessaoId, { ...atual, operador: operador ?? atual.operador, [tipo]: p });
  },
  /** O turno aberto do operador (lido do servidor): os outros turnos DELE já fecharam (um caixa aberto por operador). */
  descartarFechados: (operador: number, sessaoId: number | null) => {
    const fechados = (chaves: string[], lerUm: (k: string) => PendenciasDoTurno | null) =>
      chaves.filter((k) => k.startsWith(PREFIXO_DAS_PENDENCIAS) && k !== PREFIXO_DAS_PENDENCIAS + sessaoId && lerUm(k)?.operador === operador);
    try {
      const chaves = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i) ?? "");
      for (const k of fechados(chaves, (c) => JSON.parse(sessionStorage.getItem(c) ?? "null") as PendenciasDoTurno | null)) sessionStorage.removeItem(k);
    } catch {
      /* sem armazenamento: só a reserva */
    }
    for (const k of fechados([...reserva.keys()], (c) => reserva.get(c) ?? null)) reserva.delete(k);
  },
};
