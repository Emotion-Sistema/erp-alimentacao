/**
 * O código de confirmação da entrega (E29 parte 2, decisão 0073, H17, H18 e H23 a H28; RC-14, critérios 2 e 3). Só no
 * servidor (usa a chave do cofre).
 *
 * - Cada entrega ganha, no Saí, um código de 4 números. O banco NUNCA guarda o código: guarda um sal sorteado (16 bytes) e
 *   o resumo do código com a chave própria das entregas (`ERP_CHAVE_ENTREGA`, no cofre, fora do banco). O código sai do
 *   sal e da chave (HMAC), então a página do pedido (loja) o mostra quantas vezes o cliente abrir, sem guardá-lo.
 * - Quatro números se adivinham com 10 mil tentativas, e quem tem a chave e o sal acha o código: a proteção de verdade é o
 *   limite de tentativas no banco (3 erros seguidos travam a entrega; função entrega_codigo_tentar, migração 0104) e a
 *   chave fora do banco (uma cópia do banco sozinha não revela código nenhum).
 * - Quem tem a chave: a loja (mostra ao cliente) e a gestão (confere o que o motoboy digitou). A gestão tem a chave e lê o sal,
 *   então PODERIA calcular o código: a proteção é que nenhuma rota da gestão o expõe (nem ao motoboy, nem ao caixa; coberto
 *   por teste). Decisão do coordenador na revisão do PR 403: o caixa já libera "sem o código" com registro, então saber o
 *   código não lhe daria poder novo. Opção futura (decisão 0073, 2b.6): o código sorteado por uma função do banco e legível
 *   só pela loja.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { sql, type Banco } from "@erp/banco";

/** A mesma regra da chave do Clube: a chave de mentira só nos testes e no desenvolvimento. */
export function permiteChaveDeMentira(env: Partial<Record<"ERP_AMBIENTE" | "NODE_ENV", string>>): boolean {
  if (env.ERP_AMBIENTE === "producao" || env.NODE_ENV === "production") return false;
  if (env.ERP_AMBIENTE === "desenvolvimento") return true;
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined;
}

/**
 * A chave própria das entregas (H24 da 0073): 32 bytes em base64 em ERP_CHAVE_ENTREGA, no cofre, na loja e na gestão (a
 * loja pública não recebe a chave geral, decisão 0059). Sem a chave, só nos testes e no desenvolvimento, uma chave fixa de
 * mentira. Em qualquer outro ambiente sem a chave (ou com uma chave que não tem 32 bytes): nulo. Aí o Saí funciona, mas a
 * entrega sai sem código: o motoboy só entrega com a liberação do caixa ("Entregar sem código", depois de falar com o
 * cliente), e o registro diz por quê (uma vez por processo). Nunca o valor da chave.
 */
/** O aviso de chave faltando ou errada sai uma vez por processo (revisão do PR 403, B5), não a cada pedido. */
let avisou = false;
function avisarUmaVez(mensagem: string) {
  if (avisou) return;
  avisou = true;
  console.error(JSON.stringify({ nivel: "erro", mensagem }));
}

export function chaveDaEntrega(env: Partial<Record<"ERP_CHAVE_ENTREGA" | "ERP_AMBIENTE" | "NODE_ENV", string>> = process.env): Buffer | null {
  const t = env.ERP_CHAVE_ENTREGA?.trim();
  if (t) {
    const k = Buffer.from(t, "base64");
    if (k.length === 32) return k;
    avisarUmaVez("ERP_CHAVE_ENTREGA precisa ter 32 bytes em base64: as entregas saem sem código.");
    return null;
  }
  if (!permiteChaveDeMentira(env)) {
    avisarUmaVez("ERP_CHAVE_ENTREGA vazia: as entregas saem sem código (a chave vem do cofre).");
    return null;
  }
  return createHash("sha256").update("chave-das-entregas-de-desenvolvimento-nao-usar-em-producao").digest();
}

/** Uma chave para cada uso, tirada da chave das entregas (o código e o resumo nunca usam a mesma). */
const chaveDoUso = (k: Buffer, uso: "codigo" | "resumo") => createHmac("sha256", k).update(`erp:entrega-${uso}`, "utf8").digest();

/** O código de 4 números da entrega (de 0000 a 9999), tirado da chave e do sal. */
export function codigoDaEntrega(k: Buffer, entregaId: number, sal: Buffer): string {
  const h = createHmac("sha256", chaveDoUso(k, "codigo")).update(`${entregaId}:`, "utf8").update(sal).digest();
  // 2^32 não é múltiplo de 10 000: a diferença entre os códigos é de uma parte em meio milhão (sem importância aqui).
  return String(h.readUInt32BE(0) % 10_000).padStart(4, "0");
}

/** O resumo de um código (o guardado no Saí e o digitado pelo motoboy): HMAC com a chave do uso, 32 bytes. */
export function resumoDoCodigo(k: Buffer, entregaId: number, sal: Buffer, codigo: string): Buffer {
  return createHmac("sha256", chaveDoUso(k, "resumo")).update(`${entregaId}:${sal.toString("hex")}:${codigo}`, "utf8").digest();
}

export const FORMATO_DO_CODIGO_DA_ENTREGA = /^\d{4}$/;

/**
 * Cria o código das entregas que acabaram de sair (o mesmo toque do Saí, na mesma transação). Entrega que já tem código
 * fica como está. Sem a chave, nenhuma ganha código (o registro diz por quê): o Saí não para por isso.
 */
export async function criarCodigos(trx: Banco, entregaIds: number[]): Promise<void> {
  if (!entregaIds.length) return;
  const k = chaveDaEntrega();
  if (!k) return;
  const ja = new Set(
    (await sql<{ entrega_id: number }>`SELECT entrega_id FROM entrega_codigo WHERE entrega_id = ANY(${entregaIds}::int[])`.execute(trx)).rows.map((r) => r.entrega_id),
  );
  for (const id of entregaIds) {
    if (ja.has(id)) continue;
    const sal = randomBytes(16);
    const resumo = resumoDoCodigo(k, id, sal, codigoDaEntrega(k, id, sal));
    await sql`INSERT INTO entrega_codigo (entrega_id, sal, resumo) VALUES (${id}, ${sal}, ${resumo})`.execute(trx);
  }
}

/** O resumo do que o motoboy digitou (nulo: a entrega não tem código, ou falta a chave). Lê só o sal. */
export async function resumoDoDigitado(trx: Banco, entregaId: number, codigo: string): Promise<Buffer | null> {
  const k = chaveDaEntrega();
  const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${entregaId}`.execute(trx)).rows[0]?.sal;
  return k && sal ? resumoDoCodigo(k, entregaId, sal, codigo) : null;
}

/**
 * O código para a página do pedido (loja; só leitura): o da entrega mais nova do pedido, enquanto ela está na rua (saiu e
 * não terminou). Fora disso, nulo. Sem a chave: nulo (a página diz para falar com a loja se o entregador pedir).
 */
export async function codigoParaOCliente(db: Banco, pedidoId: number): Promise<string | null> {
  const r = await sql<{ id: number; sal: Buffer | null }>`
    SELECT e.id, c.sal FROM entrega e LEFT JOIN entrega_codigo c ON c.entrega_id = e.id
    WHERE e.pedido_id = ${pedidoId}
      AND EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu')
      AND NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada'))
    ORDER BY e.tentativa DESC LIMIT 1`.execute(db);
  const x = r.rows[0];
  if (!x?.sal) return null;
  const k = chaveDaEntrega();
  return k ? codigoDaEntrega(k, x.id, x.sal) : null;
}
