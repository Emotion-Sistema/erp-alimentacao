/**
 * O resumo do IP de quem toca em "Pagar" na loja online (`loja_pedido.ip_resumo`; decisão 0053, pendência B4 da revisão do
 * PR 493). Serve só para o teto de pedidos esperando o pagamento por cliente (decisão 0057: telefone, conta e IP).
 *
 * Antes era um SHA-256 do IP sem sal: com uma cópia do banco, quem conhece um IP conferia se ele fez pedidos (há só uns 4
 * bilhões de IPv4; dá para conferir todos). Agora é um HMAC com uma chave PRÓPRIA, fora do banco (`ERP_CHAVE_IP_LOJA`: 32
 * bytes em base64, no cofre, só na loja): a cópia do banco sozinha não diz nada sobre IP nenhum. O formato no banco é o mesmo
 * (32 letras hexadecimais). Os resumos antigos ficam como estão (não se recalcula dado gravado); a única diferença é que, logo
 * depois da troca, um pedido de antes ainda esperando o pagamento não conta no teto por IP do mesmo cliente (o de telefone e o
 * de conta continuam contando).
 *
 * Sem a chave:
 * - nos testes e no desenvolvimento, uma chave fixa de mentira (a mesma regra das chaves do Clube e das entregas);
 * - na PRODUÇÃO (ERP_AMBIENTE=producao), a loja não sobe (conferirChaveDoIpDaLoja na partida, com a mensagem do que falta);
 * - nos outros ambientes (homologação sem a chave, treino, testes de tela), o "Pagar" funciona e NÃO grava resumo nenhum
 *   (nunca o resumo sem sal); só o teto por IP fica desligado, e o registro diz por quê (uma vez por processo).
 * Chave torta (não tem 32 bytes em base64): a loja não sobe, em qualquer ambiente. Nunca o valor da chave numa mensagem.
 * Trocar a chave só muda os resumos dali em diante (o mesmo efeito da troca descrito acima): não precisa ir no kit de
 * recuperação (infra/backup/kit.sh).
 */
import { createHash, createHmac } from "node:crypto";
import { permiteChaveDeMentira } from "./entregas-codigo";

type AmbienteDaChaveDoIp = Partial<Record<"ERP_CHAVE_IP_LOJA" | "ERP_AMBIENTE" | "NODE_ENV", string>>;

/** O rótulo da chave do uso (a chave do cofre nunca resume nada direto). */
const ROTULO = "erp:loja-ip-resumo";

/** A chave do cofre, se tem 32 bytes em base64; senão, nula. */
function chaveLida(env: AmbienteDaChaveDoIp): Buffer | null {
  const t = env.ERP_CHAVE_IP_LOJA?.trim();
  if (!t) return null;
  const k = Buffer.from(t, "base64");
  return k.length === 32 ? k : null;
}

/**
 * A chave do uso, tirada da chave do cofre. Sem a chave (ou torta), só nos testes e no desenvolvimento, a de mentira; em
 * qualquer outro ambiente, nula (o "Pagar" não grava o resumo).
 */
export function chaveDoIpDaLoja(env: AmbienteDaChaveDoIp = process.env): Buffer | null {
  let k = chaveLida(env);
  if (!k && !env.ERP_CHAVE_IP_LOJA?.trim() && permiteChaveDeMentira(env)) k = createHash("sha256").update("chave-do-ip-da-loja-de-desenvolvimento-nao-usar-em-producao").digest();
  return k ? createHmac("sha256", k).update(ROTULO, "utf8").digest() : null;
}

/** O resumo do IP com a chave do uso: 32 letras hexadecimais (o formato que o banco exige). */
export const resumoDoIpDaLoja = (ip: string, chaveDoUso: Buffer): string => createHmac("sha256", chaveDoUso).update(`ip:${ip}`, "utf8").digest("hex").slice(0, 32);

/** O aviso de chave faltando sai uma vez por processo, não a cada "Pagar". */
let avisou = false;

/**
 * O resumo do IP para gravar no pedido, ou nulo (sem IP, ou sem a chave fora dos testes e do desenvolvimento). Nunca o
 * resumo sem sal.
 */
export function resumoDoIpParaOPedido(ip: string | null | undefined, env: AmbienteDaChaveDoIp = process.env): string | null {
  if (!ip) return null;
  const k = chaveDoIpDaLoja(env);
  if (k) return resumoDoIpDaLoja(ip, k);
  if (!avisou) {
    avisou = true;
    console.error(JSON.stringify({ nivel: "erro", mensagem: "ERP_CHAVE_IP_LOJA vazia ou torta: o Pagar não grava o resumo do IP e o teto de pedidos por IP fica desligado (a chave vem do cofre)." }));
  }
  return null;
}

/**
 * Na partida da loja. Chave torta: erro (a loja não sobe), em qualquer ambiente. Chave faltando na produção
 * (ERP_AMBIENTE=producao): erro (a loja não sobe). Chave faltando nos outros ambientes: devolve a mensagem para o registro
 * (a loja sobe, sem o teto por IP). Nulo: chave certa (ou a de mentira dos testes e do desenvolvimento).
 */
export function conferirChaveDoIpDaLoja(env: AmbienteDaChaveDoIp = process.env): string | null {
  const t = env.ERP_CHAVE_IP_LOJA?.trim();
  if (t && !chaveLida(env)) throw new Error("ERP_CHAVE_IP_LOJA precisa ter 32 bytes em base64 (a chave do resumo do IP da loja online, decisão 0053).");
  if (chaveDoIpDaLoja(env)) return null;
  if (env.ERP_AMBIENTE === "producao")
    throw new Error("ERP_CHAVE_IP_LOJA vazia: na produção a loja não sobe sem a chave do resumo do IP (decisão 0053). A chave vem do cofre (segredos/erp.env).");
  return "ERP_CHAVE_IP_LOJA vazia: o Pagar não grava o resumo do IP e o teto de pedidos por IP fica desligado (decisão 0053). A chave vem do cofre (na homologação, segredos/erp.env, criada pelo atualizar.sh).";
}
