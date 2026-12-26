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

/**
 * `esperaPorConexaoMs`: quanto um pedido de conexão espera, com todas ocupadas (ou abrindo uma nova), antes de desistir com
 * o erro do pg-pool ("timeout exceeded when trying to connect"). Sem ele, espera o quanto for preciso (o padrão de sempre).
 */
export function criarBanco(url = urlDoBanco(), max = CONEXOES_PADRAO, opcoes: { esperaPorConexaoMs?: number } = {}): Banco {
  const pool = new PoolDoBanco({ connectionString: url, max, ...(opcoes.esperaPorConexaoMs ? { connectionTimeoutMillis: opcoes.esperaPorConexaoMs } : {}) });
  return new Kysely<BancoTabelas>({ dialect: new PostgresDialect({ pool }) });
}

/**
 * Quantas conexões cada aplicativo abre com o banco (plano G3, PR 2; decisão 0027, "fila própria do envio").
 * - `geral` (ERP_BANCO_CONEXOES, padrão 10): a fila de todas as rotas da gestão e da loja.
 * - `envio` (ERP_BANCO_CONEXOES_ENVIO, padrão 4): uma fila PEQUENA e separada só para a transação que trava o estoque no
 *   envio da comanda (gestão) e no "Pagar" da loja online. Na disputa pelo mesmo item, quem espera a trava do estoque
 *   ocupa só esta fila; as outras telas (caixa, cozinha, "Meus pedidos") continuam com as conexões da fila geral.
 * Valor fora de 1 a 50 (geral) ou de 1 a 20 (envio), ou que não é número inteiro, ou as duas somando mais que
 * TETO_DE_CONEXOES_POR_APLICATIVO: erro com a frase do que fazer (o aplicativo não sobe; instrumentation.ts de cada um
 * confere ao ligar).
 */
export function conexoesDoBanco(env: Record<string, string | undefined> = process.env): { geral: number; envio: number } {
  const geral = numeroDeConexoes(env, "ERP_BANCO_CONEXOES", CONEXOES_PADRAO, 50);
  const envio = numeroDeConexoes(env, "ERP_BANCO_CONEXOES_ENVIO", CONEXOES_DO_ENVIO_PADRAO, 20);
  if (geral + envio > TETO_DE_CONEXOES_POR_APLICATIVO)
    throw new Error(
      `As conexões somam ${geral + envio} (ERP_BANCO_CONEXOES ${geral} + ERP_BANCO_CONEXOES_ENVIO ${envio}), acima de ${TETO_DE_CONEXOES_POR_APLICATIVO} por aplicativo: o PostgreSQL aceita ${MAXIMO_DO_POSTGRESQL} no total, para a gestão, a loja, o totem, o site, o worker e as tarefas juntos. Diminua uma delas.`,
    );
  return { geral, envio };
}

/**
 * Teto de conexões de UM aplicativo (a fila geral mais a do envio; revisão do PR 559, B1). O PostgreSQL aceita 100
 * (`max_connections`, o padrão, também na homologação), divididas entre a gestão, a loja (até 20, o limite do erp_loja), o
 * totem (até 10), o site (até 15), o worker, as migrações e o terminal de quem cuida do servidor. 40 deixa folga para o resto.
 */
export const TETO_DE_CONEXOES_POR_APLICATIVO = 40;
const MAXIMO_DO_POSTGRESQL = 100;

/** A fila geral de cada aplicativo (ERP_BANCO_CONEXOES). */
export const CONEXOES_PADRAO = 10;
/** A fila do envio (ERP_BANCO_CONEXOES_ENVIO). */
export const CONEXOES_DO_ENVIO_PADRAO = 4;
/**
 * Quanto o envio (ou o "Pagar") espera uma conexão livre da fila do envio. Passou disso, recusa ANTES de abrir a transação
 * (nada foi gravado) com "Muitos pedidos ao mesmo tempo. Toque em ... de novo." (transacaoNaFilaDoEnvio, no domínio).
 */
export const ESPERA_DA_FILA_DO_ENVIO_MS = 5_000;

function numeroDeConexoes(env: Record<string, string | undefined>, nome: string, padrao: number, maximo: number): number {
  const v = env[nome];
  if (v === undefined || v.trim() === "") return padrao;
  const n = /^\s*[0-9]{1,3}\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > maximo) throw new Error(`${nome} inválida ("${v.slice(0, 20)}"): use um número inteiro de 1 a ${maximo} (sem ela, ${padrao}).`);
  return n;
}

const global = globalThis as unknown as { __erpBanco?: Banco; __erpBancoDoEnvio?: Banco };

/** Conexão única por processo (o Next recarrega módulos em desenvolvimento). */
export function banco(): Banco {
  global.__erpBanco ??= criarBanco(urlDoBanco(), conexoesDoBanco().geral);
  return global.__erpBanco;
}

/**
 * A fila do envio da gestão (plano G3, PR 2): poucas conexões, no mesmo banco e no mesmo papel do `banco()`, que esperam
 * no máximo ESPERA_DA_FILA_DO_ENVIO_MS por uma livre. Só a transação do envio da comanda passa por ela.
 */
export function bancoDoEnvio(): Banco {
  global.__erpBancoDoEnvio ??= criarBanco(urlDoBanco(), conexoesDoBanco().envio, { esperaPorConexaoMs: ESPERA_DA_FILA_DO_ENVIO_MS });
  return global.__erpBancoDoEnvio;
}
