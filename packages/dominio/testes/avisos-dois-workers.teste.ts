/**
 * As três filas de avisos no celular (loja, equipe e ofertas do Clube): com vários workers ao mesmo tempo, cada aviso sai uma
 * vez só; e a recusa da chave (401) na equipe e no Clube não encerra o aparelho. Banco só de cada teste.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { rodarOfertasDoClube } from "../src/clube-avisos-envio";
import { rodarAvisosDaEquipe } from "../src/equipe-avisos-envio";
import { prepararAvisos } from "../src/loja-avisos";
import { rodarAvisosDaLoja } from "../src/loja-avisos-envio";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";
import { campanhaComAparelhos, chavesNovas, pedidosPagosComAparelho, saidaNovaComAparelhos } from "./avisos-apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const FILAS = [
  { fila: "loja", montar: async (b: Banco, n: number) => (await pedidosPagosComAparelho(b, n), void (await prepararAvisos(b))), rodar: rodarAvisosDaLoja, envio: "loja_aviso_envio" },
  { fila: "equipe", montar: saidaNovaComAparelhos, rodar: rodarAvisosDaEquipe, envio: "equipe_aviso_envio" },
  { fila: "clube", montar: campanhaComAparelhos, rodar: rodarOfertasDoClube, envio: "clube_aviso_envio" },
] as const;

it.each(FILAS)("$fila: 3 workers ao mesmo tempo, 25 avisos: cada um sai uma vez", { timeout: 60_000 }, (f) =>
  comBancoSoDoTeste(db, `dois${f.fila}`, async (banco, url) => {
    await f.montar(banco, 25);
    const chaves = chavesNovas();
    const enviados: string[] = [];
    // Cada envio demora um pouco: as três listas são lidas antes de o primeiro acabar.
    const enviar = async (destino: string) => (enviados.push(destino), await new Promise((ok) => setTimeout(ok, 10)), { status: 201 });
    const workers = [1, 2, 3].map(() => criarBanco(url, 2));
    try {
      const r = await Promise.all(workers.map((w) => f.rodar(w, chaves, { enviar })));
      expect(r.reduce((t, x) => t + x.enviados, 0)).toBe(25);
    } finally {
      for (const w of workers) await w.destroy();
    }
    expect([enviados.length, new Set(enviados).size]).toEqual([25, 25]);
    expect((await sql`SELECT DISTINCT situacao, tentativas FROM ${sql.table(f.envio)}`.execute(banco)).rows).toEqual([{ situacao: "enviado", tentativas: 1 }]);
  }));

it.each([
  { ...FILAS[1], inscricaoViva: sql`SELECT 1 FROM equipe_aviso_inscricao WHERE fim_em IS NULL AND endpoint IS NOT NULL` },
  { ...FILAS[2], inscricaoViva: sql`SELECT 1 FROM clube_ofertas_inscricao i WHERE i.endpoint IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)` },
])("$fila: a chave recusada (401) conta como falha, tenta de novo e não encerra o aparelho", { timeout: 60_000 }, (f) =>
  comBancoSoDoTeste(db, `chave${f.fila}`, async (banco) => {
    await f.montar(banco, 1);
    expect(await f.rodar(banco, chavesNovas(), { enviar: async () => ({ status: 401 }) })).toMatchObject({ enviados: 0, falhas: 1, recusados: 0, desistiu: 0 });
    expect((await f.inscricaoViva.execute(banco)).rows).toHaveLength(1);
    expect((await sql`SELECT situacao, tentativas, resposta, proxima_em > clock_timestamp() AS espera FROM ${sql.table(f.envio)}`.execute(banco)).rows).toEqual([{ situacao: "pendente", tentativas: 1, resposta: 401, espera: true }]);
  }));
