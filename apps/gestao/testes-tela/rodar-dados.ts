import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { BANCO } from "./playwright.config";

const RAIZ = join(import.meta.dirname, "..", "..", "..");

/**
 * Roda um dos programas de dados deste diretório (ex.: "loja-acompanhar-dados.ts"), que agem pelo caminho de verdade (o domínio),
 * e devolve a saída. Cada chamada é um processo novo, para nada passar de uma para a outra. O Node direto, sem o `pnpm exec`
 * na frente: 1,1 s por chamada em vez de 1,8 s (uma rodada faz perto de 60).
 */
export function rodarDados(arquivo: `${string}-dados.ts`, args: readonly string[] = [], ambiente: Record<string, string> = {}): string {
  return execFileSync(process.execPath, ["--import", "tsx", join("apps/gestao/testes-tela", arquivo), ...args], {
    cwd: RAIZ,
    env: { ...process.env, DATABASE_URL: BANCO, ...ambiente },
    encoding: "utf8",
  });
}

/** O mesmo, com o JSON da última linha da saída. */
export const lerDados = <T>(...x: Parameters<typeof rodarDados>): T => JSON.parse(rodarDados(...x).trim().split("\n").at(-1)!) as T;
