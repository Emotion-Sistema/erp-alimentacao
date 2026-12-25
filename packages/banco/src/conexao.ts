import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import type { BancoTabelas } from "./tabelas";

// bigint (int8) volta como string no pg; convertemos para number só onde é seguro (ids).
// Dinheiro nunca usa float: colunas de valor são bigint em centavos e são tratadas como string/BigInt.
pg.types.setTypeParser(20, (v) => v);

export type Banco = Kysely<BancoTabelas>;

export function urlDoBanco(): string {
  const url = process.env.DATABASE_URL;
  if (url) return url;
  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL não definida.");
  }
  return "postgres://erp:erp@localhost:5432/erp";
}

/**
 * Pool do pg com duas correções (erro 57P01 solto na suíte, 25/12/2026):
 *
 * 1. `end()` só termina quando TODAS as conexões fecharam de verdade. O `end()` original do pg-pool responde assim que
 *    manda o "tchau" às conexões paradas, antes de o PostgreSQL recebê-lo. Quem logo depois apaga o banco com
 *    `DROP DATABASE ... WITH (FORCE)` (testes, `pnpm treino`) derrubava essas conexões ainda vivas, e o aviso do
 *    PostgreSQL ("terminating connection due to administrator command") chegava a um pool sem ninguém ouvindo.
 * 2. Erro em conexão parada nunca derruba o processo. Sem ouvinte de `error`, o Node transforma o aviso em erro não
 *    tratado: a gestão, a loja e o worker caíam se o PostgreSQL reiniciasse ou encerrasse uma conexão ociosa. O pg-pool
 *    já descarta a conexão e abre outra no próximo uso; aqui só fica o registro. Durante o `end()` o erro é esperado
 *    (a conexão já está sendo fechada) e não é registrado.
 */
export class PoolDoBanco extends pg.Pool {
  readonly #abertas = new Set<pg.PoolClient>();
  #encerrando = false;

  constructor(config: pg.PoolConfig) {
    super(config);
    this.on("connect", (c) => void this.#abertas.add(c));
    this.on("remove", (c) => void this.#abertas.delete(c));
    this.on("error", (e: Error & { code?: string }) => {
      if (this.#encerrando) return;
      console.error(JSON.stringify({ nivel: "aviso", mensagem: "uma conexão parada com o banco caiu e foi descartada", codigo: e.code ?? null, detalhe: e.message }));
    });
  }

  /** Conexões com o PostgreSQL ainda abertas (inclusive as que estão fechando). */
  get conexoesAbertas(): number {
    return this.#abertas.size;
  }

  override end(): Promise<void>;
  override end(cb: () => void): void;
  override end(cb?: () => void): Promise<void> | void {
    this.#encerrando = true;
    const fim = (async () => {
      await super.end();
      while (this.#abertas.size > 0) await new Promise((ok) => this.once("remove", ok));
    })();
    if (!cb) return fim;
    void fim.then(cb, cb);
  }
}

export function criarBanco(url = urlDoBanco(), max = 10): Banco {
  const pool = new PoolDoBanco({ connectionString: url, max });
  return new Kysely<BancoTabelas>({ dialect: new PostgresDialect({ pool }) });
}

const global = globalThis as unknown as { __erpBanco?: Banco };

/** Conexão única por processo (o Next recarrega módulos em desenvolvimento). */
export function banco(): Banco {
  global.__erpBanco ??= criarBanco();
  return global.__erpBanco;
}
