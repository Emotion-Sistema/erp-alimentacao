/**
 * `pnpm treino:documentos`: grava os roteiros de treino em docs/treinamento/<cargo>.md a partir de
 * packages/dominio/src/treino-roteiros.ts (E24, decisão 0050). Rode depois de mudar um roteiro.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { documentosDosRoteiros } from "../packages/dominio/src/treino-documentos";

const pasta = join(import.meta.dirname, "..", "docs", "treinamento");
mkdirSync(pasta, { recursive: true });
for (const [arquivo, conteudo] of documentosDosRoteiros()) {
  writeFileSync(join(pasta, arquivo), conteudo);
  console.log(`docs/treinamento/${arquivo}`);
}
