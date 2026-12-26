/**
 * Conferências que as gravações do caixa fazem do mesmo jeito: a chave repetida (toque duplo) e o que todo desconto da conta
 * (comum, de funcionário e de convênio) confere antes e depois de gravar. O que é só de um desconto fica na função dele; a
 * ordem das chamadas também (ela decide qual motivo a pessoa lê quando dois valem juntos).
 */
import { sql, type Banco } from "@erp/banco";
import { pagouAMais, parteEmCentavos, reais, type ContaNoCaixa } from "./caixa-comum";
import { ErroDeRegra } from "./erros";

/** Onde a chave é gravada e a coluna que diz para quem foi. Lista fechada: nenhum nome vem de fora. */
const ONDE_A_CHAVE_FICA = {
  pedido_pagamento: "pedido_id",
  pedido_desconto: "pedido_id",
  pedido_divisao: "pedido_id",
  funcionario_conta_quitacao: "funcionario_id",
  convenio_fatura_quitacao: "fatura_id",
} as const;

/**
 * Esta chave já foi gravada? Do mesmo autor e para o mesmo alvo é o toque duplo (verdadeiro: quem chama responde sem gravar);
 * de outra pessoa ou de outro alvo é recusada. Quem grava chama DUAS vezes: antes de tudo e de novo depois da trava (dois
 * envios podem passar juntos pela primeira).
 */
export async function chaveRepetida(db: Banco, tabela: keyof typeof ONDE_A_CHAVE_FICA, chave: string, dono: { por: number; alvo: number }): Promise<boolean> {
  const g = (
    await sql<{ por: number; alvo: number }>`SELECT por, ${sql.ref(ONDE_A_CHAVE_FICA[tabela])} AS alvo FROM ${sql.table(tabela)} WHERE chave = ${chave}`.execute(db)
  ).rows[0];
  if (!g) return false;
  if (g.por !== dono.por || g.alvo !== dono.alvo) throw new ErroDeRegra("conflito", "Chave já usada.");
  return true;
}

/** A conta ainda recebe desconto (ou a troca dele): não fechada, não paga e com algo já na cozinha. */
export function contaAceitaDesconto(c: ContaNoCaixa): void {
  if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
  if (c.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga: para dar desconto, estorne o pagamento antes.");
  if (c.linhas.length === 0) throw new ErroDeRegra("conflito", "Nada deste pedido foi para a cozinha ainda.");
}

/** Com este desconto (em centavos, no lugar do atual), o total com a taxa de serviço não fica abaixo do já pago. */
export function descontoCabeNoJaPago(c: ContaNoCaixa, descontoCentavos: number): void {
  const base = c.itensCentavos - descontoCentavos;
  if (base + parteEmCentavos(base, c.servicoPorcento) < c.pagoCentavos)
    throw new ErroDeRegra("conflito", `Já foram pagos ${reais(c.pagoCentavos)}: o total não pode ficar abaixo disso. Estorne um pagamento antes.`);
}

/** A conta JÁ com o desconto gravado (na transação, que se desfaz com a recusa): ninguém ficou com parte menor do que pagou. */
export function ninguemPagouAMais(comDesconto: ContaNoCaixa): void {
  const aMais = pagouAMais(comDesconto.pagadores);
  if (aMais) throw new ErroDeRegra("conflito", `${aMais.pagador} já pagou ${reais(aMais.pagoCentavos)}: com este desconto a parte dele ficaria menor. Estorne antes.`);
}
