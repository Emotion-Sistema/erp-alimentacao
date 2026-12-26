// O banco MOLDE dos testes de migração e do banco só de um teste (comBancoSoDoTeste, packages/dominio/testes/apoio.ts): um
// banco com todas as migrações aplicadas, que cada um copia em vez de aplicar tudo do zero de novo (medido em 26/12/2026:
// cerca de 2 s do zero, 0,1 s a cópia). A ida e a volta de cada migração continuam com o executor de verdade; o banco de
// teste da suíte (scripts/testes-preparar.ts) continua feito do zero.
//
// Regras do molde:
//  - o nome vem do banco de teste da sessão (erp_x_teste -> erp_x_molde_teste): cada sessão tem o seu;
//  - é feito na primeira vez que um teste pede a cópia, por recriarBancoDeTeste, e apagado no começo e no fim de cada
//    rodada pelo globalSetup (quem não pede cópia não paga por ele);
//  - traz no comentário do banco o resumo de todas as migrações, posto por último: molde feito pela metade ou de outra
//    versão das migrações não serve e é refeito.
//  - a cópia leva tudo o que está dentro do banco, menos a permissão de conectar NO banco (a migração 0052 dá uma ao site).
//    Nos testes não muda nada: no PostgreSQL, todo papel já pode conectar num banco novo.
import { createHash } from "node:crypto";
import pg from "pg";
import { nomeDoBancoNaUrl, urlDoBancoDeTeste } from "./banco-de-teste";
import { listarMigracoes, recriarBancoDeTeste } from "./migrar";

/** Os papéis do sistema: as migrações só dão permissão aos que já existem. No servidor eles vêm antes das migrações (papeis.ts). */
const PAPEIS = ["erp_app", "erp_worker", "erp_loja", "erp_site", "erp_site_orcamento", "erp_totem"];

const trocarBanco = (url: string, nome: string): string => {
  const u = new URL(url);
  u.pathname = `/${nome}`;
  return u.href;
};

/** O nome do banco de teste da sessão sem o "_teste"; recusa o que não for banco de teste. */
function familia(urlDaSessao: string): string {
  const nome = nomeDoBancoNaUrl(urlDaSessao);
  if (!/^[a-z0-9_]+_teste$/.test(nome)) throw new Error(`Por segurança, o molde só existe para banco de teste (veio "${nome}").`);
  return nome.replace(/_teste$/, "");
}

/** A URL do molde da sessão: erp_x_teste -> erp_x_molde_teste. */
export function urlDoMolde(urlDaSessao: string): string {
  const nome = `${familia(urlDaSessao)}_molde_teste`;
  // O PostgreSQL corta em silêncio o nome com mais de 63 letras: dois bancos virariam um.
  if (nome.length > 63) throw new Error(`Nome do banco de teste comprido demais para ter um molde: "${nome}".`);
  return trocarBanco(urlDaSessao, nome);
}

async function comoAdmin<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: trocarBanco(url, "postgres") });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/**
 * Apaga e recria o banco de `url` como uma cópia do molde (todas as migrações aplicadas, nenhum dado de teste). Só aceita um
 * banco da família da sessão (erp_x_teste -> erp_x_<alguma coisa>_teste), nunca o próprio banco da sessão nem o molde.
 */
export async function copiarDoMolde(url: string, urlDaSessao = urlDoBancoDeTeste()): Promise<void> {
  const molde = urlDoMolde(urlDaSessao);
  const nomeDoMolde = nomeDoBancoNaUrl(molde);
  const nome = nomeDoBancoNaUrl(url);
  if (!/^[a-z0-9_]{1,63}$/.test(nome) || !/_teste$/.test(nome) || !nome.startsWith(`${familia(urlDaSessao)}_`) || nome === nomeDoMolde || nome === nomeDoBancoNaUrl(urlDaSessao)) {
    throw new Error(`Por segurança, só se copia o molde para um banco próprio do teste, da família de "${familia(urlDaSessao)}" (veio "${nome}").`);
  }
  const resumo = createHash("sha256").update(JSON.stringify(await listarMigracoes())).digest("hex");
  await comoAdmin(url, async (c) => {
    const pronto = await c.query("SELECT 1 FROM pg_database WHERE datname = $1 AND shobj_description(oid, 'pg_database') = $2", [nomeDoMolde, resumo]);
    if (pronto.rowCount === 0) {
      for (const papel of PAPEIS)
        await c.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${papel}') THEN CREATE ROLE ${papel} NOLOGIN; END IF; END $$`);
      await c.query(`DROP DATABASE IF EXISTS "${nomeDoMolde}" WITH (FORCE)`);
      await recriarBancoDeTeste(molde);
      await c.query(`COMMENT ON DATABASE "${nomeDoMolde}" IS '${resumo}'`);
    }
    await c.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
    // O PostgreSQL só copia um banco sem ninguém conectado; ele mesmo espera até 5 s pela conexão que ainda está fechando.
    await c.query(`CREATE DATABASE "${nome}" TEMPLATE "${nomeDoMolde}"`);
  });
}

/** Apaga o molde da sessão, se houver. */
export async function apagarMolde(urlDaSessao: string): Promise<void> {
  const molde = urlDoMolde(urlDaSessao);
  await comoAdmin(molde, (c) => c.query(`DROP DATABASE IF EXISTS "${nomeDoBancoNaUrl(molde)}" WITH (FORCE)`));
}
