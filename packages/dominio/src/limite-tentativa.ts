/**
 * Contadores de tentativas por janela (10 minutos, hora, dia) para a conta do cliente da loja online (E26 parte 2,
 * decisão 0053): código de entrada, vínculo de funcionário e de convênio. Cada tentativa é RESERVADA antes do trabalho
 * (uma soma atômica no banco): rajada em paralelo não passa do teto. Chaves só com resumos (nunca o e-mail, o login ou o
 * IP em texto). Limpeza certa a cada contagem (o que passou de dois dias) e, na exclusão da conta, as chaves dela.
 */
import { createHash } from "node:crypto";
import { sql, type Banco } from "@erp/banco";

export type JanelaDaTentativa = "10min" | "hora" | "dia";
export type ChaveDaTentativa = { chave: string; maximo: number; janela: JanelaDaTentativa };

/** Resumo curto (32 caracteres) para compor uma chave: nunca o texto em claro. */
export const resumoCurto = (rotulo: string, texto: string) => createHash("sha256").update(`${rotulo}:${texto}`, "utf8").digest("hex").slice(0, 32);

/** O começo da janela atual (10 minutos, hora ou dia), no relógio do banco. */
export const inicioDaJanela = (j: JanelaDaTentativa) =>
  j === "dia" ? sql`date_trunc('day', now())` : j === "hora" ? sql`date_trunc('hour', now())` : sql`date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00')`;

/**
 * Soma uma tentativa em cada chave, na ordem dada (as específicas primeiro, a mais geral por último: quem passou do seu
 * teto não gasta o teto dos outros). Devolve falso na primeira que passar do máximo (as seguintes nem são contadas).
 */
export async function reservarTentativa(db: Banco, chaves: ChaveDaTentativa[]): Promise<boolean> {
  await sql`DELETE FROM limite_tentativa WHERE janela < now() - interval '2 days'`.execute(db);
  for (const c of chaves) {
    const r = await sql<{ contagem: number }>`
      INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${c.chave}, ${inicioDaJanela(c.janela)}, 1)
      ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_tentativa.contagem + 1
      RETURNING contagem`.execute(db);
    if (r.rows[0]!.contagem > c.maximo) return false;
  }
  return true;
}

/**
 * Como `reservarTentativa`, para quando só o erro deve contar (o código do Clube na comanda; revisão do PR 408, M2): cada
 * tentativa reserva ANTES de conferir (rajada em paralelo não passa do teto) e, se der certo, `devolver` tira a reserva na
 * mesma janela em que ela entrou. Passou do teto: `ok` falso (a tentativa nem é conferida).
 */
export async function reservarParaDevolver(db: Banco, chaves: ChaveDaTentativa[]): Promise<{ ok: boolean; devolver: () => Promise<void> }> {
  await sql`DELETE FROM limite_tentativa WHERE janela < now() - interval '2 days'`.execute(db);
  const feitas: { chave: string; janela: Date }[] = [];
  const devolver = async () => {
    for (const f of feitas.splice(0))
      await sql`UPDATE limite_tentativa SET contagem = greatest(contagem - 1, 0) WHERE chave = ${f.chave} AND janela = ${f.janela}`.execute(db);
  };
  for (const c of chaves) {
    const r = await sql<{ contagem: number; janela: Date }>`
      INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${c.chave}, ${inicioDaJanela(c.janela)}, 1)
      ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_tentativa.contagem + 1
      RETURNING contagem, janela`.execute(db);
    feitas.push({ chave: c.chave, janela: r.rows[0]!.janela });
    if (r.rows[0]!.contagem > c.maximo) return { ok: false, devolver };
  }
  return { ok: true, devolver };
}
