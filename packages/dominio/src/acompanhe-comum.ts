/**
 * O "Acompanhe" público sem conta (ideia 28, S4; plano da senha para todos, PR 7; decisão 0076): as partes sem banco,
 * usadas pelo servidor e pela página do link. A página mostra só a senha, a situação e quantos estão na frente (com a
 * previsão): nada de nome, itens, valores, telefone, mesa ou id interno.
 */

/** O que o cliente vê. "Recebido" e "na fila" ficam juntos: para quem espera, os dois são "na fila". */
export const SITUACOES_DO_ACOMPANHE = ["na_fila", "preparando", "pronto", "entregue", "cancelado"] as const;
export type SituacaoDoAcompanhe = (typeof SITUACOES_DO_ACOMPANHE)[number];

export const NOME_DA_SITUACAO_DO_ACOMPANHE: Record<SituacaoDoAcompanhe, string> = {
  na_fila: "Na fila",
  preparando: "Preparando",
  pronto: "Pronto",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

export const TEXTO_DA_SITUACAO_DO_ACOMPANHE: Record<SituacaoDoAcompanhe, string> = {
  na_fila: "O seu pedido está na fila da cozinha.",
  preparando: "O seu pedido está sendo preparado.",
  pronto: "O seu pedido está pronto. Fique de olho na sua senha.",
  entregue: "Pedido entregue. Bom apetite!",
  cancelado: "Este pedido foi cancelado. Em caso de dúvida, fale com o atendimento.",
};

/**
 * A resposta da página (a lista fechada: campo novo só entra de propósito, e um teste confere). `aFrente`: pedidos à frente
 * nas mesmas filas da cozinha (por tipo de produção, D4), só enquanto o pedido espera na fila. `previsao`: o horário de
 * pronto (arredondado de 5 em 5 minutos) e a faixa, só enquanto espera ou prepara.
 */
export type AcompanhePublico = {
  senha: string;
  situacao: SituacaoDoAcompanhe;
  aFrente: number | null;
  previsao: { texto: string; previstoPara: string } | null;
  calculadoEm: string;
};
export const CAMPOS_DO_ACOMPANHE: readonly (keyof AcompanhePublico)[] = ["senha", "situacao", "aFrente", "previsao", "calculadoEm"];

/**
 * A ÚNICA saída de toda resposta da página (revisão do PR 627, L1): copia só os campos da lista fechada, e da previsão só o
 * texto e o horário. Um campo a mais em qualquer situação (o cancelado, por exemplo) não sai daqui.
 */
export function respostaDoAcompanhe(r: AcompanhePublico): AcompanhePublico {
  const saida = {} as Record<keyof AcompanhePublico, unknown>;
  for (const c of CAMPOS_DO_ACOMPANHE) saida[c] = c === "previsao" ? (r.previsao ? { texto: r.previsao.texto, previstoPara: r.previsao.previstoPara } : null) : r[c];
  return saida as AcompanhePublico;
}

/** A posição como o cliente lê (D4): nenhum à frente, "Você é o próximo"; 3 à frente, "Você é o 4º". */
export function textoDaPosicao(aFrente: number): string {
  return aFrente <= 0 ? "Você é o próximo" : `Você é o ${aFrente + 1}º`;
}

/**
 * A resposta de "não achei" é UMA só: segredo errado, fora do formato, vencido ou de pedido que não existe (decisão 0076).
 * O texto não diz qual foi.
 */
export const ACOMPANHE_NAO_ENCONTRADO = "Não encontramos este pedido. O link vale até 2 horas depois que o pedido termina, no máximo até a meia-noite.";

/** De quanto em quanto tempo a página pergunta de novo: na fila ou preparando, 10 s; pronto (até ser entregue), 15 s. */
export const ACOMPANHE_A_CADA_S = 10;
export const ACOMPANHE_PRONTO_A_CADA_S = 15;

/** Quanto esperar até a próxima leitura (nulo: terminou, a página para de perguntar). */
export function proximaLeituraDoAcompanhe(situacao: SituacaoDoAcompanhe): number | null {
  if (situacao === "entregue" || situacao === "cancelado") return null;
  return (situacao === "pronto" ? ACOMPANHE_PRONTO_A_CADA_S : ACOMPANHE_A_CADA_S) * 1000;
}

// ---------------------------------------------------------------- o aviso "Senha 047 pronta" (plano da senha, PR 10; S6 e D8)

/**
 * O texto do aviso no celular quando a senha fica pronta: SÓ a senha. Nunca nome, itens, valores, mesa ou número do pedido
 * (quem vê a tela do celular bloqueado vê só isto).
 */
export const textoDoAvisoDaSenha = (senha: string) => `Senha ${senha} pronta`;

/** O cartão "Avisar no celular" só aparece enquanto o pedido espera: na fila ou preparando (depois, não há o que avisar). */
export const acompanheAindaAvisa = (situacao: SituacaoDoAcompanhe) => situacao === "na_fila" || situacao === "preparando";

export const AVISO_DA_SENHA_EXPLICA =
  "Receba um aviso neste aparelho quando a sua senha ficar pronta, mesmo com esta página fechada. O aviso mostra só a senha.";
export const AVISO_DA_SENHA_LIGADO = "Pronto: você vai receber um aviso neste aparelho quando a sua senha ficar pronta.";
export const AVISO_DA_SENHA_ESTA_LIGADO = "Aviso ligado neste aparelho: você recebe um aviso quando a senha ficar pronta.";
export const AVISO_DA_SENHA_TERMINOU = "A senha já está pronta ou o pedido terminou: não há mais o que avisar.";
export const AVISO_DA_SENHA_MUITOS = "Este pedido já tem o aviso ligado em muitos aparelhos. Desligue em um deles ou acompanhe por este link.";
