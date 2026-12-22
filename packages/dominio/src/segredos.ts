/**
 * Cifra segredos que precisam ser lidos de volta (ex.: semente do segundo fator).
 * AES-256-GCM do próprio Node; nenhuma criptografia escrita à mão.
 * A chave vem do cofre (ERP_CHAVE_SEGREDOS, 32 bytes em base64). Sem ela, em produção,
 * nada funciona; em desenvolvimento e teste usa uma chave fixa de mentira.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

const VERSAO = "v1";

function chave(): Buffer {
  const texto = process.env.ERP_CHAVE_SEGREDOS;
  if (texto) {
    const k = Buffer.from(texto, "base64");
    if (k.length !== 32) throw new Error("ERP_CHAVE_SEGREDOS precisa ter 32 bytes em base64.");
    return k;
  }
  if (process.env.NODE_ENV === "production") throw new Error("ERP_CHAVE_SEGREDOS não configurada (cofre).");
  return createHash("sha256").update("chave-de-desenvolvimento-nao-usar-em-producao").digest();
}

export function cifrar(texto: string): string {
  return cifrarCom(chave(), texto);
}

/** O mesmo `cifrar`, com outra chave de 32 bytes (ex.: a chave própria do Clube, decisão 0072). */
export function cifrarCom(k: Buffer, texto: string): string {
  if (k.length !== 32) throw new Error("A chave precisa ter 32 bytes.");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const dados = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return [VERSAO, iv.toString("base64"), c.getAuthTag().toString("base64"), dados.toString("base64")].join(".");
}

export function decifrar(guardado: string): string {
  return decifrarCom(chave(), guardado);
}

/** O mesmo `decifrar`, com outra chave de 32 bytes. */
export function decifrarCom(k: Buffer, guardado: string): string {
  const [versao, iv, tag, dados] = guardado.split(".");
  if (versao !== VERSAO || !iv || !tag || !dados) throw new Error("Segredo guardado em formato desconhecido.");
  const d = createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(dados, "base64")), d.final()]).toString("utf8");
}

/**
 * Resumo com chave (HMAC-SHA256), para achar um dado pessoal sem guardá-lo (ex.: o CPF do funcionário, decisão 0063): o
 * mesmo texto dá sempre o mesmo resumo, mas sem a chave (que fica no cofre, fora do banco) não dá para testar todos os
 * CPFs a partir da tabela. A chave de cada uso é tirada da chave dos segredos com um rótulo próprio. Hexadecimal, 64.
 */
export function resumoComChave(rotulo: string, texto: string): string {
  return resumoComChaveDe(chave(), rotulo, texto);
}

/** O mesmo `resumoComChave`, com outra chave. */
export function resumoComChaveDe(k: Buffer, rotulo: string, texto: string): string {
  const chaveDoUso = createHmac("sha256", k).update(`erp:${rotulo}`, "utf8").digest();
  return createHmac("sha256", chaveDoUso).update(texto, "utf8").digest("hex");
}
