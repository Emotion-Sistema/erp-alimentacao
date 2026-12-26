/**
 * O resumo do telefone de quem paga na entrega (decisão do responsável, opção B, 26/12/2026; decisão 0053; migração 0143).
 *
 * Quem não recebe um pedido "pagar na entrega" fica suspenso pela conta e pelo telefone. Para a suspensão pelo telefone
 * continuar depois que a conta é apagada (e o telefone sai dos pedidos, 0137), o banco guarda só um RESUMO do telefone,
 * e só enquanto o problema não for resolvido.
 *
 * - O resumo é um HMAC-SHA256 com uma chave tirada da chave própria das entregas (`ERP_CHAVE_ENTREGA`, no cofre, fora do
 *   Git e fora do banco), com um rótulo só deste uso. É um PSEUDÔNIMO, não um dado anônimo (continua dado pessoal pela
 *   LGPD): os celulares do Brasil são poucos, e quem tiver a chave e uma cópia da tabela (ou do backup) acha o número
 *   testando todos. Sem a chave, a cópia sozinha não basta.
 * - Antes do resumo, o telefone é normalizado: o mesmo número escrito de jeitos diferentes dá o mesmo resumo.
 * - O resumo nunca vai para tela, registro, aviso, outbox nem exportação: só para o banco, no "Pagar" e na revisão do carrinho.
 * - Prazo máximo de guarda (H32): o resumo de um problema ainda não resolvido sai sozinho 2 anos depois de criado (a volta
 *   do worker, `vencerResumosDoTelefone`). O prazo e a hora são do banco (loja_na_entrega_telefone_prazo).
 */
import { createHmac } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { chaveDaEntrega } from "./entregas-codigo";

/** O rótulo da chave deste uso (nunca o mesmo do código da entrega). */
const ROTULO = "erp:na-entrega-telefone";

/**
 * O telefone no formato do projeto (o DDD e o número, só os números: 10 ou 11), de qualquer jeito que ele venha escrito:
 * com espaços, traços, parênteses, "+55" (o código do Brasil), o "0" da operadora na frente do DDD, e o celular antigo de
 * 8 números (sem o 9 da frente: desde 2016 todo celular tem 9 números e começa com 9; o número que começa com 6, 7, 8 ou 9
 * é celular). Telefone que não fica com 10 ou 11 números válidos: nulo.
 */
export function telefoneNormalizado(texto: string): string | null {
  if (typeof texto !== "string" || texto.length > 30) return null;
  let d = texto.replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  else if ((d.length === 11 || d.length === 12) && d.startsWith("0")) d = d.slice(1);
  // O celular antigo (8 números, começando com 6 a 9) ganha o 9 da frente.
  if (d.length === 10 && /[6-9]/.test(d[2]!)) d = `${d.slice(0, 2)}9${d.slice(2)}`;
  return /^[1-9][0-9]{9,10}$/.test(d) ? d : null;
}

/**
 * O resumo do telefone (32 bytes) com a chave das entregas. Nulo sem a chave (fora dos testes e do desenvolvimento) ou com
 * um telefone inválido: aí não há pagar na entrega (o banco exige o resumo).
 */
export function resumoDoTelefoneNaEntrega(telefone: string, k: Buffer | null = chaveDaEntrega()): Buffer | null {
  const t = telefoneNormalizado(telefone);
  if (!k || !t) return null;
  const chaveDoUso = createHmac("sha256", k).update(ROTULO, "utf8").digest();
  return createHmac("sha256", chaveDoUso).update(t, "utf8").digest();
}

/** Quantos resumos vencidos o worker tira por volta (o resto fica para a próxima). */
export const RESUMOS_VENCIDOS_POR_VOLTA = 500;

/**
 * Prazo máximo de guarda (H32; decisão 0053): tira os resumos do telefone com mais de 2 anos, mesmo com o problema ainda
 * aberto. A suspensão pelo telefone termina; a pela conta continua. O banco decide quais (pelo relógio dele) e grava que
 * saíram por prazo, sem o resumo. Roda no worker de hora em hora. Devolve quantos saíram.
 */
export async function vencerResumosDoTelefone(db: Banco, limite = RESUMOS_VENCIDOS_POR_VOLTA): Promise<number> {
  return (await sql<{ n: number }>`SELECT loja_na_entrega_telefones_vencer(${limite}) AS n`.execute(db)).rows[0]!.n;
}
