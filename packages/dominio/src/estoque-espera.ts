/**
 * A espera máxima pela trava do estoque no envio da comanda (plano G3, PR 3; decisão 0027, "espera máxima do estoque").
 *
 * No pico, muitos envios do mesmo item esperam na fila da trava da linha do item (`estoque_item ... FOR UPDATE`). Sem
 * limite, o atendente ficava olhando a tela girar. Agora, no envio da comanda, CADA espera por uma trava de linha de item
 * dura no máximo ERP_ESPERA_ESTOQUE_MS (padrão 3 s): o `lock_timeout` vale SÓ em volta da trava dos itens (`travarItens`,
 * por `set_config(..., true)`, o mesmo que SET LOCAL) e volta ao valor de antes logo depois dela. O limite é por trava, não
 * pelo envio inteiro: um envio com N itens disputados (cada um preso por outra transação, soltando um depois do outro) pode
 * esperar até N x 3 s, mais até 5 s pela conexão da fila do envio (PR 2). O que é garantido: nenhuma espera por UMA linha
 * passa da espera máxima (o cenário f da carga mede o total). Passou disso, o PostgreSQL
 * desiste com o erro 55P03 e a transação inteira volta (nenhuma baixa, ticket ou outbox). Só a função de fora
 * (`enviarRodada`) traduz esse erro na recusa "Muitos pedidos ao mesmo tempo com este item. Toque em Enviar de novo."
 * (conflito, motivo `estoque_ocupado`). O toque de novo é seguro: a rodada não foi enviada, e um envio repetido devolve o
 * já enviado (uma baixa só, RC-01).
 *
 * O "Pagar" da loja online e do totem (plano G3, PR 5) também: a reserva (`reservarRodadaNaTrx`, opção `esperaMaximaMs`)
 * espera a trava dos itens no máximo o mesmo tempo, e só a função de fora (`pagarPedidoOnline`, `pagarNoTotem`) traduz o
 * 55P03, em "Muitos pedidos ao mesmo tempo com este item. Toque em Pagar de novo." A transação volta inteira: nenhum pedido,
 * reserva, cobrança, ponto do Clube ou senha; o toque de novo com a mesma chave do carrinho faz um pedido só.
 *
 * NUNCA na confirmação do pagamento online (`tratarPagamentoOnlineNaTrx`: aviso do Pix ou do cartão, conferência do
 * worker): ali qualquer recusa vira devolução do dinheiro de um pedido já pago; ela espera a trava como sempre.
 */
import { ErroDeRegra } from "./erros";

/** O motivo da recusa (em `dados`; a tela mostra só o texto). */
export const MOTIVO_ESTOQUE_OCUPADO = "estoque_ocupado";

export const ESTOQUE_OCUPADO = "Muitos pedidos ao mesmo tempo com este item. Toque em Enviar de novo.";
/** O mesmo, no "Pagar" da loja online e do totem (plano G3, PR 5). */
export const ESTOQUE_OCUPADO_NO_PAGAR = "Muitos pedidos ao mesmo tempo com este item. Toque em Pagar de novo.";
const TEXTO_DO_ESTOQUE_OCUPADO = { enviar: ESTOQUE_OCUPADO, pagar: ESTOQUE_OCUPADO_NO_PAGAR, totem: ESTOQUE_OCUPADO_NO_PAGAR } as const;

/** Padrão: 3 s (o plano G3). */
export const ESPERA_DO_ESTOQUE_PADRAO_MS = 3_000;
/** Faixa aceita em ERP_ESPERA_ESTOQUE_MS. Abaixo de 100 ms recusaria até em movimento comum; acima de 10 s não é espera curta. */
export const ESPERA_DO_ESTOQUE_MINIMA_MS = 100;
export const ESPERA_DO_ESTOQUE_MAXIMA_MS = 10_000;

/**
 * Quanto o envio da comanda espera a trava do estoque (ERP_ESPERA_ESTOQUE_MS, em milissegundos). Sem a variável (ou
 * vazia), 3000. Valor que não é número inteiro de 100 a 10000: erro com a frase do que fazer. A gestão confere ao ligar
 * (instrumentation.ts): com valor errado o servidor NÃO sobe, em vez de recusar todo envio depois (decisão 0027).
 */
export function esperaDoEstoqueMs(env: Record<string, string | undefined> = process.env): number {
  const v = env.ERP_ESPERA_ESTOQUE_MS;
  if (v === undefined || v.trim() === "") return ESPERA_DO_ESTOQUE_PADRAO_MS;
  const n = /^\s*[0-9]{1,6}\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < ESPERA_DO_ESTOQUE_MINIMA_MS || n > ESPERA_DO_ESTOQUE_MAXIMA_MS)
    throw new Error(
      `ERP_ESPERA_ESTOQUE_MS inválida ("${v.slice(0, 20)}"): use um número inteiro de ${ESPERA_DO_ESTOQUE_MINIMA_MS} a ${ESPERA_DO_ESTOQUE_MAXIMA_MS} (milissegundos; sem ela, ${ESPERA_DO_ESTOQUE_PADRAO_MS}).`,
    );
  return n;
}

/** O erro do PostgreSQL quando o `lock_timeout` passa (lock_not_available). Um erro de regra nunca conta. */
export function esperaDoEstoqueEstourou(e: unknown): boolean {
  return e instanceof Error && !(e instanceof ErroDeRegra) && (e as { code?: unknown }).code === "55P03";
}

/**
 * Só para as funções de fora (o envio da comanda, o "Pagar" da loja online e do totem): o 55P03 vira a recusa "estoque
 * ocupado", com uma linha de aviso no log; qualquer outro erro sai como veio. Nunca usar dentro de `enviarRodadaNaTrx` nem
 * de `reservarRodadaNaTrx` (a confirmação do Pix chama a primeira; uma recusa ali devolveria o dinheiro).
 */
export function traduzirEsperaDoEstoque(e: unknown, onde: keyof typeof TEXTO_DO_ESTOQUE_OCUPADO): unknown {
  if (!esperaDoEstoqueEstourou(e)) return e;
  console.error(JSON.stringify({ nivel: "aviso", mensagem: "trava do estoque ocupada além da espera máxima: recusado (nada gravado)", onde }));
  return new ErroDeRegra("conflito", TEXTO_DO_ESTOQUE_OCUPADO[onde], { motivo: MOTIVO_ESTOQUE_OCUPADO });
}
