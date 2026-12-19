/**
 * O worker dos avisos no celular no teste de tela (E28 parte 3, decisão 0071; o worker não roda nos testes de tela): uma
 * volta de verdade (`rodarAvisosDaLoja`) com as chaves do Web Push desta rodada (geradas na hora pelo playwright.config.ts)
 * e um servidor de push FALSO local, que confere a assinatura e decifra o aviso com as chaves do aparelho de mentira que o
 * teste deu ao navegador. Escreve na saída o que chegou ao aparelho (JSON).
 * Uso: DATABASE_URL=<banco de teste> AVISO_APARELHO='{"endpoint":...,"privada":...,"auth":...}' pnpm exec tsx apps/gestao/testes-tela/loja-avisos-dados.ts
 */
import { createECDH } from "node:crypto";
import { criarBanco } from "@erp/banco";
import { chavesDoWebPush } from "@erp/dominio";
import { rodarAvisosDaLoja } from "@erp/dominio/loja-avisos-envio";
import { ServidorDePushFalso, type AparelhoFalso } from "../../../packages/dominio/testes/servidor-de-push-falso";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const { chaves, motivo } = chavesDoWebPush({ ...process.env, ERP_AMBIENTE: "desenvolvimento", NODE_ENV: "test" });
if (!chaves) throw new Error(`sem as chaves do Web Push do teste: ${motivo}`);
const a = JSON.parse(process.env.AVISO_APARELHO ?? "null") as { endpoint: string; privada: string; auth: string } | null;
if (!a) throw new Error("AVISO_APARELHO faltando");
const ecdh = createECDH("prime256v1");
ecdh.setPrivateKey(Buffer.from(a.privada, "base64url"));
const aparelho: AparelhoFalso = {
  inscricao: { endpoint: a.endpoint, expirationTime: null, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: a.auth } },
  ecdh,
  auth: Buffer.from(a.auth, "base64url"),
};
const db = criarBanco(url, 2);
const push = new ServidorDePushFalso();
await push.ligar();
push.conhecer(aparelho);
try {
  const volta = await rodarAvisosDaLoja(db, chaves, { enviar: push.enviar });
  console.log(JSON.stringify({ volta, erros: push.erros, recebidos: push.recebidos.map((r) => ({ conteudo: r.conteudo, vapidOk: r.vapid.k === chaves.publica })) }));
} finally {
  await push.desligar();
  await db.destroy();
}
