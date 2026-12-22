/**
 * Um servidor de push FALSO, local, só para os testes dos avisos no celular (decisão 0071). Faz o papel do servidor de push
 * do navegador (FCM, Mozilla, Apple) e do próprio aparelho, sem sair da máquina:
 * - recebe o pedido do worker (o `enviar` daqui troca o endereço https do servidor de verdade por este servidor local);
 * - CONFERE a assinatura VAPID (RFC 8292): o JWT ES256 com `aud` = a origem do endereço, `exp` em até 24 h e `sub` = o
 *   contato, assinado pela chave pública que vem em `k`;
 * - DECIFRA o conteúdo como o aparelho faria (RFC 8291 sobre RFC 8188, aes128gcm), com a chave privada e o segredo `auth`
 *   do aparelho de mentira. A decifragem é escrita aqui, independente da biblioteca que cifra: se a cifra estiver errada,
 *   o teste falha;
 * - responde o que o teste mandar (201 por padrão; 410, 404, 500, sem resposta...).
 * Nada daqui vai para o servidor: só testes.
 */
import { createECDH, createPublicKey, createDecipheriv, hkdfSync, randomBytes, verify, type ECDH } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Enviar } from "../src/loja-avisos-envio";

/** Um aparelho de mentira: a inscrição que o navegador daria e as chaves para decifrar. */
export type AparelhoFalso = {
  inscricao: { endpoint: string; expirationTime: null; keys: { p256dh: string; auth: string } };
  ecdh: ECDH;
  auth: Buffer;
};

let n = 0;
/** Um aparelho novo, num dos servidores de push conhecidos (o endereço é de mentira: o `enviar` daqui manda para o local). */
export function aparelhoFalso(servidor = "https://fcm.googleapis.com/fcm/send/"): AparelhoFalso {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    inscricao: {
      endpoint: `${servidor}teste-${randomBytes(12).toString("base64url")}-${++n}`,
      expirationTime: null,
      keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
    },
    ecdh,
    auth,
  };
}

/** Decifra o corpo aes128gcm de um aviso (RFC 8291 §3.4 e RFC 8188 §2), como o navegador do aparelho faria. */
export function decifrar(corpo: Buffer, aparelho: { ecdh: ECDH; auth: Buffer }): string {
  const sal = corpo.subarray(0, 16);
  const rs = corpo.readUInt32BE(16);
  const idlen = corpo[20]!;
  const daAplicacao = corpo.subarray(21, 21 + idlen);
  if (idlen !== 65) throw new Error(`keyid de ${idlen} bytes (esperado: a chave pública de 65 bytes do servidor)`);
  const cifrado = corpo.subarray(21 + idlen);
  if (cifrado.length > rs) throw new Error("mais de um registro (o aviso é pequeno: cabe num só)");
  const segredoEcdh = aparelho.ecdh.computeSecret(daAplicacao);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), aparelho.ecdh.getPublicKey(), daAplicacao]);
  const ikm = Buffer.from(hkdfSync("sha256", segredoEcdh, aparelho.auth, info, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, sal, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, sal, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(cifrado.subarray(cifrado.length - 16));
  const claro = Buffer.concat([d.update(cifrado.subarray(0, cifrado.length - 16)), d.final()]);
  // Último registro: o texto, o delimitador 0x02 e zeros de enchimento.
  let fim = claro.length - 1;
  while (fim >= 0 && claro[fim] === 0) fim--;
  if (claro[fim] !== 2) throw new Error("sem o delimitador do último registro (0x02)");
  return claro.subarray(0, fim).toString("utf8");
}

/** Confere o cabeçalho Authorization "vapid t=<jwt>, k=<chave>" (RFC 8292 §3). Devolve o que o JWT diz. */
export function conferirVapid(autorizacao: string | undefined, endpoint: string): { aud: string; exp: number; sub: string; k: string } {
  const m = /^vapid t=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+), k=([A-Za-z0-9_-]+)$/.exec(autorizacao ?? "");
  if (!m) throw new Error(`Authorization fora do formato vapid: ${autorizacao}`);
  const [cab, carga, assinatura] = m[1]!.split(".") as [string, string, string];
  const k = m[2]!;
  const cabecalho = JSON.parse(Buffer.from(cab, "base64url").toString()) as { typ: string; alg: string };
  if (cabecalho.alg !== "ES256") throw new Error(`alg ${cabecalho.alg}`);
  const ponto = Buffer.from(k, "base64url");
  const chave = createPublicKey({ key: { kty: "EC", crv: "P-256", x: ponto.subarray(1, 33).toString("base64url"), y: ponto.subarray(33, 65).toString("base64url") }, format: "jwk" });
  if (!verify("sha256", Buffer.from(`${cab}.${carga}`), { key: chave, dsaEncoding: "ieee-p1363" }, Buffer.from(assinatura, "base64url")))
    throw new Error("assinatura VAPID não confere com a chave k");
  const c = JSON.parse(Buffer.from(carga, "base64url").toString()) as { aud: string; exp: number; sub: string };
  const u = new URL(endpoint);
  if (c.aud !== `${u.protocol}//${u.host}`) throw new Error(`aud ${c.aud} não é a origem do servidor de push`);
  const agora = Math.floor(Date.now() / 1000);
  if (!(c.exp > agora && c.exp <= agora + 24 * 3600)) throw new Error(`exp fora das 24 h: ${c.exp}`);
  return { ...c, k };
}

export type Recebido = {
  endpoint: string;
  cabecalhos: IncomingMessage["headers"];
  vapid: ReturnType<typeof conferirVapid>;
  /** O conteúdo decifrado (JSON). */
  conteudo: Record<string, unknown>;
  texto: string;
  /** O que o servidor falso respondeu (o aviso só "chegou" ao aparelho com 2xx). */
  resposta: number;
};

/**
 * O servidor falso. `responder(endpoint)` decide a resposta de cada pedido (código HTTP, ou "sem resposta" para derrubar a
 * conexão). `aparelhos`: os aparelhos conhecidos (pelo endereço), para decifrar.
 */
export class ServidorDePushFalso {
  readonly recebidos: Recebido[] = [];
  readonly erros: string[] = [];
  private servidor: Server | null = null;
  private porta = 0;
  private aparelhos = new Map<string, AparelhoFalso>();
  responder: (endpoint: string) => number | "sem_resposta" = () => 201;

  conhecer(...a: AparelhoFalso[]) {
    for (const x of a) this.aparelhos.set(x.inscricao.endpoint, x);
  }

  async ligar(): Promise<void> {
    this.servidor = createServer((req, res) => {
      const partes: Buffer[] = [];
      req.on("data", (p: Buffer) => partes.push(p));
      req.on("end", () => {
        const endpoint = decodeURIComponent((req.url ?? "/").slice(1));
        const resposta = this.responder(endpoint);
        if (resposta === "sem_resposta") {
          req.socket.destroy();
          return;
        }
        try {
          const aparelho = this.aparelhos.get(endpoint);
          if (!aparelho) throw new Error(`aparelho desconhecido: ${endpoint}`);
          if (req.method !== "POST") throw new Error(`método ${req.method}`);
          if (req.headers["content-encoding"] !== "aes128gcm") throw new Error(`Content-Encoding ${req.headers["content-encoding"]}`);
          if (!req.headers.ttl) throw new Error("sem TTL (RFC 8030 §5.2)");
          const vapid = conferirVapid(req.headers.authorization, endpoint);
          const texto = decifrar(Buffer.concat(partes), aparelho);
          this.recebidos.push({ endpoint, cabecalhos: req.headers, vapid, texto, conteudo: JSON.parse(texto) as Record<string, unknown>, resposta });
        } catch (e) {
          this.erros.push(e instanceof Error ? e.message : String(e));
          res.writeHead(400).end();
          return;
        }
        res.writeHead(resposta).end();
      });
    });
    await new Promise<void>((ok) => this.servidor!.listen(0, "127.0.0.1", ok));
    this.porta = (this.servidor.address() as AddressInfo).port;
  }

  async desligar(): Promise<void> {
    await new Promise<void>((ok) => (this.servidor ? this.servidor.close(() => ok()) : ok()));
  }

  /** O `enviar` do worker apontado para cá: o endereço de verdade vai no caminho (nada sai da máquina). */
  readonly enviar: Enviar = async (url, init) => {
    const r = await fetch(`http://127.0.0.1:${this.porta}/${encodeURIComponent(url)}`, init);
    await r.body?.cancel().catch(() => undefined);
    return { status: r.status };
  };

  /** O que chegou a um aparelho (o texto de cada aviso aceito pelo servidor de push, na ordem). */
  textosDe(a: AparelhoFalso): string[] {
    return this.recebidos.filter((r) => r.endpoint === a.inscricao.endpoint && r.resposta < 300).map((r) => String(r.conteudo.texto));
  }
}
