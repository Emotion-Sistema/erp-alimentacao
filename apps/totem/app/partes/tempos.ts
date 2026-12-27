/** Os relógios da tela do totem e as telas em que cada um vale (faxina, item 58: vieram de Totem.tsx, sem mudar nenhum). */
import type { Tela } from "../contexto";

/** H8: aviso aos 75 s sem toque; o pedido é apagado 15 s depois (90 s). */
export const AVISO_DE_INATIVIDADE_MS = 75_000;
/**
 * Telas sem contagem de inatividade: descanso, confirmado, fora do ar e cancelado (como no protótipo) e a tela do Pix
 * (H36, responsável 25/12/2026: quem está pagando no app do banco não perde o pedido; a tela espera os 15 min do
 * próprio Pix, com "Cancelar pedido" sempre à mão).
 */
// O cartão na maquininha (T5-2c) também: quem está ali pode estar pagando nela, e ela encerra sozinha no prazo dela (3 min).
export const SEM_INATIVIDADE = new Set<Tela>(["descanso", "pronto", "semrede", "cancelado", "pix", "cartao"]);
/** O fim de quem pagou: a senha ou a devolução. Nada tira esta tela antes da hora, nem a internet cair. */
export const FIM_DO_PAGAMENTO = new Set<Tela>(["pronto", "devolucao"]);
/** Fora do ar, menos para quem está vendo a senha ou a devolução. */
export const semRede = (t: Tela): Tela => (FIM_DO_PAGAMENTO.has(t) ? t : "semrede");
/** Confirmado e cancelado voltam sozinhos ao descanso em 20 s. */
export const VOLTA_AO_DESCANSO_MS = 20_000;
/** De quanto em quanto tempo a tela pergunta à fonte se o Pix foi pago. */
export const CONSULTA_DO_PAGAMENTO_MS = 2_000;
/** Conta do app (PR T3b): enquanto o QR aparece, pergunta a cada 2 s se o celular conectou; conectada, a cada 5 s (o celular
 * pode desconectar, o totem pode ser revogado). */
export const CONSULTA_DO_QR_MS = 2_000;
export const VIGIA_DA_CONTA_MS = 5_000;
/** PR T3b parte 2b: enquanto a tela mostra os 2 números, pergunta se o celular já confirmou. */
export const VIGIA_DA_CONFIRMACAO_MS = 2_000;
/** A cobrança de antes que não deu para resolver: tenta de novo logo, com espaço crescente; depois, a cada 30 s. */
export const RETOMAR_DE_NOVO_MS = [5_000, 10_000, 20_000, 30_000];
/** Pagando, com a cobrança de antes paga e sem confirmar: de quanto em quanto tempo passa pela porta de novo. */
export const ESPERAR_A_DE_ANTES_MS = 5_000;
/** Fora do ar (loja fechada, servidor ou rede): de quanto em quanto tempo tenta voltar sozinho (DF4). */
export const TENTAR_VOLTAR_MS = 15_000;
/** Descanso parado: de quanto em quanto tempo lê de novo o turno, o cardápio e se a loja está aberta (DF5). */
export const ATUALIZAR_O_DESCANSO_MS = 120_000;
/** Revisão que falhou: "muitos toques" espera mais; sem resposta ou erro do servidor, 3 vezes seguidas e aí é fora do ar. */
export const REVISAR_DE_NOVO_MS = { muitosToques: 10_000, semResposta: 3_000 } as const;
export const FALHAS_DA_REVISAO = 3;
