/* global process, console, URL */
/*
 * Conferência antes de produção do site (decisão 0040): nada de conteúdo provisório no ar.
 *
 * Como funciona: lê as páginas que o `next build` já gerou prontas (.next/server/app: *.html das
 * páginas e *.body do mapa do site e do robots) e procura os marcadores do conteúdo provisório.
 * Por que o build e não os fontes: o que importa é o que a pessoa recebe. Comentário de código não
 * chega ao HTML (não dá falso alarme) e texto montado de várias partes (ex.: o endereço) só aparece
 * inteiro depois de renderizado. As páginas fixas são estáticas e estão no build. O Início e as do cardápio
 * (E25.2) são feitas a cada visita com os dados do banco e não estão no build: os textos delas vêm de
 * app/conteudo.ts, coberto pela trava CONTEUDO_CONFIRMADO abaixo, e os produtos vêm do cadastro.
 *
 * Uso: pnpm --filter @erp/site conferir:producao (faz o build e confere). Sai com erro e lista onde
 * achou cada marcador. NÃO entra no CI comum: enquanto o conteúdo for provisório, falhar é o esperado.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Letra antes ou depois não vale: "exemplo" não casa dentro de outra palavra.
const limite = (t) => new RegExp(`(?<![\\p{L}\\p{N}])${t}(?![\\p{L}\\p{N}])`, "giu");

export const MARCADORES = [
  { nome: "Rua de Exemplo", regra: limite("rua de exemplo") },
  { nome: "exemplo", regra: limite("exemplo") },
  { nome: "Texto provisório", regra: limite("texto provisório") },
  { nome: "provisório", regra: limite("provis[óo]ri[oa]s?") },
];

/** Marcadores achados num texto já renderizado: [{ marcador, trecho }]. */
export function procurarMarcadores(texto) {
  // Endereço dentro de link (ex.: mapa) vem com %20 ou + no lugar do espaço.
  const normal = texto.replace(/%20|\+/g, " ");
  const achados = [];
  for (const m of MARCADORES) {
    for (const r of normal.matchAll(m.regra)) {
      const i = r.index ?? 0;
      achados.push({
        marcador: m.nome,
        trecho: normal.slice(Math.max(0, i - 40), i + r[0].length + 40).replace(/\s+/g, " "),
      });
    }
  }
  return achados;
}

function arquivos(pasta, saida = []) {
  for (const n of readdirSync(pasta)) {
    const c = join(pasta, n);
    if (statSync(c).isDirectory()) arquivos(c, saida);
    else if (/\.(html|body)$/.test(n)) saida.push(c);
  }
  return saida;
}

/** Confere todas as páginas geradas numa pasta (.next/server/app). Devolve a lista de problemas. */
export function conferirPasta(pasta) {
  const problemas = [];
  for (const f of arquivos(pasta)) {
    const vistos = new Set();
    for (const a of procurarMarcadores(readFileSync(f, "utf8"))) {
      const chave = `${a.marcador}|${a.trecho}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      problemas.push({ arquivo: relative(pasta, f), ...a });
    }
  }
  return problemas;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pasta = fileURLToPath(new URL("../.next/server/app", import.meta.url));
  if (!existsSync(pasta)) {
    console.error("Não achei o build do site (.next/server/app). Rode o build antes.");
    process.exit(2);
  }
  const problemas = conferirPasta(pasta);
  const fonte = readFileSync(fileURLToPath(new URL("../app/conteudo.ts", import.meta.url)), "utf8");
  if (!/export const CONTEUDO_CONFIRMADO = true;/.test(fonte)) {
    problemas.push({ arquivo: "app/conteudo.ts", marcador: "CONTEUDO_CONFIRMADO ainda é false", trecho: "o responsável precisa confirmar todo o conteúdo" });
  }
  if (problemas.length) {
    // Um item por página e marcador, com a quantidade e o primeiro trecho achado.
    const grupos = new Map();
    for (const p of problemas) {
      const chave = `${p.arquivo}: "${p.marcador}"`;
      const g = grupos.get(chave) ?? { vezes: 0, trecho: p.trecho };
      g.vezes++;
      grupos.set(chave, g);
    }
    console.error(`Conteúdo provisório no site (${problemas.length} trechos). Não publique ainda:\n`);
    for (const [chave, g] of grupos) console.error(`- ${chave} (${g.vezes}x), ex.: …${g.trecho}…`);
    process.exit(1);
  }
  console.log("Nenhum conteúdo provisório nas páginas geradas.");
}
