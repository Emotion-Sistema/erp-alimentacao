/** Liga o worker de verdade (o mesmo `src/index.ts` do servidor), num processo separado, contra um banco só do teste. */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

export type LinhaDoLog = { nivel: string; mensagem: string } & Record<string, unknown>;

/** Espera `conferir` dar verdadeiro (pergunta de novo a cada 100 ms); passou do prazo, falha dizendo o que esperava. */
export async function esperarAte(oQue: string, conferir: () => boolean | Promise<boolean>, prazoMs = 30_000): Promise<void> {
  const fim = Date.now() + prazoMs;
  while (!(await conferir())) {
    if (Date.now() > fim) throw new Error(`Passou de ${prazoMs} ms esperando: ${oQue}`);
    await new Promise((ok) => setTimeout(ok, 100));
  }
}

/**
 * Para juntar ao ambiente de `ligarWorker`: os temporizadores de 30 s do worker passam a 3 s, só no processo dele (os outros
 * intervalos ficam), e cada `setInterval` do temporizador.ts vai ao registro com o intervalo PEDIDO.
 */
const troca = `const antes = globalThis.setInterval;
  globalThis.setInterval = (fn, ms, ...resto) => {
    if (!new Error().stack.includes("/src/temporizador.ts")) return antes(fn, ms, ...resto);
    console.log(JSON.stringify({ nivel: "teste", mensagem: "intervalo", ms }));
    return antes(fn, ms === 30000 ? 3000 : ms, ...resto);
  };`;
export const RELOGIO_RAPIDO = { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(troca)}` };

const pastaDoWorker = fileURLToPath(new URL("..", import.meta.url));

/**
 * Quanto o worker pode levar para dizer "worker no ar" DEPOIS de `aquecerWorker`. O que se mede aqui é a partida de verdade
 * (carregar os módulos já compilados, o pg-boss, a unidade e os agendamentos). Medido em 26/12/2026, numa máquina de 4 núcleos
 * já carregada por outras sessões: 0,9 a 3,6 s; com 32 processos de CPU a mais, 8,9 s. 30 s é mais de 3 vezes o pior medido.
 */
export const PRAZO_DO_WORKER_NO_AR_MS = 30_000;
/**
 * O prazo do `beforeAll(aquecerWorker, ...)` de cada arquivo. Compilar a frio o worker e o domínio inteiro (o tsx guarda o
 * resultado em disco por caminho e conteúdo: uma pasta nova, ou um arquivo mudado, compila de novo) disputa CPU e disco com
 * o resto da máquina. Medido em 26/12/2026 (4 núcleos): 3,6 a 5,5 s com a máquina leve; 6,6 a 7,7 s com 12 processos de CPU
 * a mais; 21 s com 32; 35 s com a carga de outras sessões (carga ~12). Na suíte inteira local isso chegou a 35 e 47 s e
 * estourava os 30 s do "worker no ar" (falha solta do encerrar.teste.ts). 180 s é mais de 3 vezes o pior visto.
 */
export const PRAZO_PARA_AQUECER_MS = 180_000;

let aquecido: Promise<void> | null = null;
/**
 * Compila (com o tsx, como o worker liga) o worker e o domínio numa vez, sem ligar nada, para a partida cronometrada de
 * `ligarWorker` carregar o que já está compilado. Uma vez por arquivo de teste; `ligarWorker` também chama (sem custo depois
 * da primeira). Falhou: o erro do processo (o stderr) vem na mensagem.
 */
export function aquecerWorker(): Promise<void> {
  aquecido ??= new Promise<void>((ok, falha) => {
    const codigo = 'await import("@erp/dominio"); await import("@erp/dominio/clube-avisos-envio"); await import("@erp/dominio/loja-avisos-envio"); await import("@erp/dominio/equipe-avisos-envio"); await import("./src/agendadas.ts"); await import("./src/temporizador.ts");';
    const processo = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", codigo], { cwd: pastaDoWorker, env: process.env, stdio: ["ignore", "ignore", "pipe"] });
    let erros = "";
    processo.stderr.on("data", (pedaco: Buffer) => (erros += pedaco.toString()));
    processo.once("exit", (codigo) => (codigo === 0 ? ok() : falha(new Error(`Aquecer o worker falhou (saiu com ${codigo}): ${erros.slice(-2000)}`))));
  });
  return aquecido;
}

export async function ligarWorker(url: string, ambiente: Record<string, string> = {}) {
  await aquecerWorker();
  const pasta = pastaDoWorker;
  const inicio = Date.now();
  const processo = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { cwd: pasta, env: { ...process.env, DATABASE_URL: url, ...ambiente }, stdio: ["ignore", "pipe", "pipe"] });
  const linhas: LinhaDoLog[] = [];
  let resto = "";
  let erros = "";
  processo.stdout.on("data", (pedaco: Buffer) => {
    const partes = (resto + pedaco.toString()).split("\n");
    resto = partes.pop()!;
    for (const p of partes) if (p.startsWith("{")) linhas.push(JSON.parse(p) as LinhaDoLog);
  });
  processo.stderr.on("data", (pedaco: Buffer) => (erros += pedaco.toString()));
  const saiu = new Promise<number | null>((ok) => processo.once("exit", (codigo) => ok(codigo)));
  const encerrar = async () => {
    if (processo.exitCode === null && processo.signalCode === null) processo.kill("SIGTERM");
    return saiu;
  };
  try {
    await esperarAte(
      "worker no ar",
      () => {
        if (processo.exitCode !== null) throw new Error(`O worker saiu antes de ficar no ar: ${erros}`);
        return linhas.some((l) => l.mensagem === "worker no ar");
      },
      PRAZO_DO_WORKER_NO_AR_MS,
    );
  } catch (erro) {
    processo.kill("SIGKILL");
    await saiu;
    // O que o worker chegou a dizer, para a falha mostrar onde ele parou (e não só "passou do prazo").
    if (erro instanceof Error)
      erro.message += ` (depois de ${Date.now() - inicio} ms; últimas linhas do registro: ${JSON.stringify(linhas.slice(-5).map((l) => l.mensagem))}; fim do stderr: ${JSON.stringify(erros.slice(-1000))})`;
    throw erro;
  }
  return { linhas, encerrar };
}

export type WorkerLigado = Awaited<ReturnType<typeof ligarWorker>>;

/**
 * Roda `fazer` e, no fim, encerra o worker (se ele chegou a ligar) e confere que saiu com 0. Se `fazer` falhou, é ESSE erro que
 * sai, com o código de saída do worker junto: antes, o `expect` do encerramento no `finally` tomava o lugar dele (uma partida
 * lenta aparecia como "expected undefined to be 0", e não como "worker no ar").
 */
export async function comWorker(worker: () => WorkerLigado | undefined, fazer: () => Promise<void>): Promise<void> {
  let falhou = false;
  let erro: unknown;
  try {
    await fazer();
  } catch (e) {
    falhou = true;
    erro = e;
  }
  const w = worker();
  const codigo = w ? await w.encerrar() : undefined;
  if (falhou) {
    if (erro instanceof Error) erro.message += w ? ` (o worker saiu com ${String(codigo)})` : " (o worker não chegou a ligar)";
    throw erro;
  }
  expect(w, "o worker não chegou a ligar").toBeDefined();
  expect(codigo).toBe(0);
}
