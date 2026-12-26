/** Liga o worker de verdade (o mesmo `src/index.ts` do servidor), num processo separado, contra um banco só do teste. */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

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

export async function ligarWorker(url: string, ambiente: Record<string, string> = {}) {
  const pasta = fileURLToPath(new URL("..", import.meta.url));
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
    await esperarAte("worker no ar", () => {
      if (processo.exitCode !== null) throw new Error(`O worker saiu antes de ficar no ar: ${erros}`);
      return linhas.some((l) => l.mensagem === "worker no ar");
    });
  } catch (erro) {
    processo.kill("SIGKILL");
    await saiu;
    throw erro;
  }
  return { linhas, encerrar };
}
