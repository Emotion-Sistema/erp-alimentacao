/**
 * Limites da porta de entrada da gestão (Portão 3, revisão de segurança B: A1 e M5; decisão 0014, seção "Limites da
 * gestão na internet"). A gestão está na internet: o login, o segundo fator e a estação precisam de freio por endereço,
 * e o bloqueio por pessoa não pode virar arma na mão de um estranho.
 *
 * - **Aparelho conhecido.** Toda entrada certa grava no aparelho um cookie ASSINADO pelo servidor (resumo com a chave
 *   dos segredos; sem tabela). Só quem já entrou com sucesso naquele aparelho o tem. Nele vale o bloqueio de sempre (5
 *   senhas erradas travam a pessoa por 15 minutos e avisam os sócios). Os aparelhos da loja são todos conhecidos.
 * - **De fora** (sem o cookie: outro aparelho, outro navegador, um estranho na internet), as tentativas contam em
 *   `limite_tentativa`, por pessoa e endereço, por endereço e por pessoa no total. Esgotar essas contas NUNCA trava a
 *   pessoa nos aparelhos conhecidos: o estranho só tranca a porta de fora.
 * - **A auditoria não cresce sem fim com recusas:** a recusa por limite (e a sem sessão, sem estação) é gravada uma vez
 *   por janela.
 *
 * Os contadores são reservados ANTES do trabalho caro (o argon2 da senha), numa soma atômica no banco: rajada em paralelo
 * não passa do teto. Chaves só com resumos (nunca o login digitado nem o IP em texto). A limpeza é a mesma dos outros
 * contadores (o worker apaga o que passou de dois dias).
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { auditar, type RegistroAuditoria } from "./auditoria";
import { inicioDaJanela, resumoCurto, type JanelaDaTentativa } from "./limite-tentativa";
import { resumoComChave } from "./segredos";

// ---------------------------------------------------------------- endereço

/**
 * O endereço de quem pede, para as chaves dos limites: IPv4 como veio; IPv4 escrito como IPv6 ("::ffff:203.0.113.9")
 * conta como o IPv4; IPv6 pela faixa /64 (uma pessoa recebe a faixa inteira e trocaria de endereço a cada pedido). A mesma
 * conta da loja (apps/loja/src/servidor/http.ts) e do site.
 */
export function enderecoDoLimite(ip: string): string {
  const mapeado = /^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip.trim());
  if (mapeado) return mapeado[1]!;
  return ip.includes(":") ? blocoV6(ip.trim()) : ip.trim();
}

function blocoV6(ip: string): string {
  const [esq = "", dir] = ip.toLowerCase().split("::");
  const a = esq ? esq.split(":") : [];
  const b = dir !== undefined && dir !== "" ? dir.split(":") : [];
  const meio = dir !== undefined ? Array(Math.max(0, 8 - a.length - b.length)).fill("0") : [];
  return [...a, ...meio, ...b].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** Resumo curto do endereço para compor uma chave (nunca o IP em texto). */
export const resumoDoEndereco = (ip: string) => resumoCurto("endereco", enderecoDoLimite(ip));

// ---------------------------------------------------------------- aparelho conhecido

const VERSAO_DO_APARELHO = "a1";
/** Quanto vale o cookie do aparelho conhecido (renovado a cada entrada certa). */
export const DIAS_DO_APARELHO = 400;
const assinaturaDoAparelho = (corpo: string) => resumoComChave("aparelho-conhecido", corpo);

/**
 * Um cookie novo de aparelho conhecido: versão, hora da emissão, 128 bits sorteados e a assinatura (HMAC com a chave dos
 * segredos). Só é entregue depois de uma entrada certa: um estranho não tem como fazer um.
 */
export function emitirAparelho(agora = Date.now()): string {
  const corpo = `${VERSAO_DO_APARELHO}.${Math.floor(agora / 1000).toString(36)}.${randomBytes(16).toString("base64url")}`;
  return `${corpo}.${assinaturaDoAparelho(corpo)}`;
}

/** O cookie é um aparelho conhecido válido (assinatura certa, emitido há no máximo DIAS_DO_APARELHO)? */
export function aparelhoConhecido(token: string | null | undefined, agora = Date.now()): boolean {
  if (!token || token.length > 200) return false;
  const partes = token.split(".");
  if (partes.length !== 4) return false;
  const [versao, emitido, sorteado, assinatura] = partes as [string, string, string, string];
  if (versao !== VERSAO_DO_APARELHO || !/^[0-9a-z]{1,10}$/.test(emitido) || !/^[A-Za-z0-9_-]{22}$/.test(sorteado) || !/^[0-9a-f]{64}$/.test(assinatura)) return false;
  const esperado = Buffer.from(assinaturaDoAparelho(`${versao}.${emitido}.${sorteado}`), "hex");
  if (!timingSafeEqual(esperado, Buffer.from(assinatura, "hex"))) return false;
  const idadeSegundos = agora / 1000 - parseInt(emitido, 36);
  return idadeSegundos >= -300 && idadeSegundos <= DIAS_DO_APARELHO * 24 * 3600;
}

/** Resumo do aparelho para compor uma chave (o cookie em si nunca vai para o banco). */
export const resumoDoAparelho = (token: string) => createHash("sha256").update(`aparelho:${token}`, "utf8").digest("hex").slice(0, 32);

// ---------------------------------------------------------------- contadores

export type ChaveDaEntrada = { rotulo: string; chave: string; maximo: number; janela: JanelaDaTentativa };
export type ReservaDaEntrada = ChaveDaEntrada & { inicio: Date; contagem: number };

/**
 * Soma uma tentativa em cada chave, na ordem dada (as mais específicas primeiro, a mais geral por último). Na primeira que
 * passar do máximo, para: as seguintes nem são contadas e as anteriores são DEVOLVIDAS (uma tentativa recusada, sem
 * conferir nada, não gasta o teto de ninguém; só a chave que recusou continua contando). `devolver` tira a reserva das
 * que ficaram (a tentativa deu certo).
 */
export async function reservarNaEntrada(db: Banco, chaves: ChaveDaEntrada[]): Promise<{ recusada: ReservaDaEntrada | null; feitas: ReservaDaEntrada[]; devolver: () => Promise<void> }> {
  const feitas: ReservaDaEntrada[] = [];
  const devolverEstas = async (lista: ReservaDaEntrada[]) => {
    for (const f of lista) await sql`UPDATE limite_tentativa SET contagem = greatest(contagem - 1, 0) WHERE chave = ${f.chave} AND janela = ${f.inicio}`.execute(db);
  };
  for (const c of chaves) {
    const r = (
      await sql<{ contagem: number; janela: Date }>`
        INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${c.chave}, ${inicioDaJanela(c.janela)}, 1)
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_tentativa.contagem + 1
        RETURNING contagem, janela`.execute(db)
    ).rows[0]!;
    const feita = { ...c, inicio: r.janela, contagem: r.contagem };
    if (r.contagem > c.maximo) {
      await devolverEstas(feitas.splice(0));
      return { recusada: feita, feitas: [], devolver: async () => undefined };
    }
    feitas.push(feita);
  }
  return { recusada: null, feitas, devolver: () => devolverEstas(feitas.splice(0)) };
}

/** Zera chaves inteiras (todas as janelas): a entrada certa daquele endereço, o "zerar segundo fator" de um sócio. */
export async function zerarChaves(db: Banco, chaves: string[]): Promise<void> {
  if (chaves.length === 0) return;
  await sql`DELETE FROM limite_tentativa WHERE chave = ANY(${chaves}::text[])`.execute(db);
}

/**
 * Grava na auditoria no máximo `maximo` vezes por janela para a mesma chave (a recusa repetida por limite, sem sessão ou
 * sem estação: a primeira fica registrada, com o autor que houver e o endereço; as repetições da mesma janela, não; o
 * contador da chave é o resumo). Devolve se gravou.
 */
export async function auditarUmaVezNaJanela(db: Banco, chave: string, registro: RegistroAuditoria, opcoes: { janela?: JanelaDaTentativa; maximo?: number } = {}): Promise<boolean> {
  const janela = opcoes.janela ?? "10min";
  const r = (
    await sql<{ contagem: number }>`
      INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${`aud:${resumoCurto("auditoria", chave)}`}, ${inicioDaJanela(janela)}, 1)
      ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_tentativa.contagem + 1
      RETURNING contagem`.execute(db)
  ).rows[0]!;
  if (r.contagem > (opcoes.maximo ?? 1)) return false;
  await auditar(db, registro);
  return true;
}

/**
 * Recusa sem autor (sem sessão, sem estação): sem pessoa nem endereço, a auditoria guarda as primeiras 20 de cada ação e
 * motivo a cada 10 minutos; as seguintes da mesma janela, só no contador (Portão 3). O uso normal (uma sessão que venceu,
 * um tablet desligado) fica todo registrado; a enxurrada de um estranho, não.
 */
export const AUDITORIA_SEM_QUEM_POR_JANELA = 20;
export function auditarSemQuem(db: Banco, registro: RegistroAuditoria & { usuarioId: null }): Promise<boolean> {
  const motivo = String(registro.detalhes?.motivo ?? "");
  return auditarUmaVezNaJanela(db, `sem-quem:${registro.acao}:${motivo}`, registro, { maximo: AUDITORIA_SEM_QUEM_POR_JANELA });
}
