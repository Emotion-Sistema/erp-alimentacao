// Dossiê jurídico, seção do Clube E-MOTION: monta o HTML com os textos de aceite lidos do código (transcrição exata)
// e gera o PDF com o Chromium do Playwright.
//
// Uso (da raiz do repositório):  node docs/juridico/clube/gerar.js [saida.pdf]
// Sem argumento, o PDF sai em docs/juridico/clube/clube-aceites-juridico.pdf (fora do Git: *.pdf no .gitignore).
// ERP_FONTE_DOMINIO aponta para outra pasta packages/dominio/src (por exemplo, a de uma branch ainda não juntada).
/* global process, console, document */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = process.env.ERP_FONTE_DOMINIO
  ? path.resolve(process.env.ERP_FONTE_DOMINIO)
  : path.resolve(AQUI, "../../../packages/dominio/src");
const SAIDA = path.resolve(process.argv[2] || path.join(AQUI, "clube-aceites-juridico.pdf"));
const N_PERGUNTAS = 24;

function carregarPlaywright() {
  for (const nome of ["playwright", "@playwright/test", "/opt/node-tools/node_modules/playwright"]) {
    try {
      return require(nome);
    } catch {
      /* tenta o próximo */
    }
  }
  throw new Error("Playwright não encontrado: instale com `pnpm add -D playwright` ou use a máquina da sessão na nuvem.");
}

function constante(arquivo, nome) {
  const caminho = path.join(RAIZ, arquivo);
  if (!fs.existsSync(caminho))
    throw new Error(`Não achei ${caminho}. O código do Clube está nesta branch? Se não, use ERP_FONTE_DOMINIO=<pasta packages/dominio/src>.`);
  const fonte = fs.readFileSync(caminho, "utf8");
  const m = fonte.match(new RegExp(`export const ${nome}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)";`));
  if (!m) throw new Error(`Não achei a constante ${nome} em ${arquivo}.`);
  return JSON.parse(`"${m[1]}"`);
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const dataBr = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v} (${v.slice(8)}/${v.slice(5, 7)}/${v.slice(0, 4)})` : v);

const valores = {
  TEXTO_CLUBE: constante("clube-membro-comum.ts", "TEXTO_DO_ACEITE_DO_CLUBE"),
  VERSAO_CLUBE: constante("clube-membro-comum.ts", "VERSAO_DO_ACEITE_DO_CLUBE"),
  TEXTO_ALERGIAS: constante("clube-membro-comum.ts", "TEXTO_DO_ACEITE_DAS_ALERGIAS"),
  VERSAO_ALERGIAS: constante("clube-membro-comum.ts", "VERSAO_DO_ACEITE_DAS_ALERGIAS"),
  TEXTO_OFERTAS: constante("clube-membro-comum.ts", "TEXTO_DO_ACEITE_DAS_OFERTAS"),
  VERSAO_OFERTAS: constante("clube-membro-comum.ts", "VERSAO_DO_ACEITE_DAS_OFERTAS"),
  TEXTOS_PROVISORIOS: constante("clube-membro-comum.ts", "TEXTOS_PROVISORIOS"),
  TEXTO_CONTA: constante("cliente-conta-comum.ts", "TEXTO_DO_ACEITE"),
  VERSAO_CONTA: constante("cliente-conta-comum.ts", "VERSAO_DO_ACEITE"),
};
for (const k of Object.keys(valores)) valores[k] = esc(k.startsWith("VERSAO") ? dataBr(valores[k]) : valores[k]);
valores.RESPOSTAS = Array.from(
  { length: N_PERGUNTAS },
  (_, i) => `<div class="resposta"><div class="topo">Pergunta ${i + 1} <span>ver seção 6</span></div><div class="linhas"></div></div>`,
).join("\n  ");

let html = fs.readFileSync(path.join(AQUI, "modelo.html"), "utf8");
html = html.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => {
  if (!(k in valores)) throw new Error(`Sem valor para {{${k}}}.`);
  return valores[k];
});
const nPerguntas = (html.match(/<li><span class="tema">/g) || []).length;
if (nPerguntas !== N_PERGUNTAS) throw new Error(`O modelo tem ${nPerguntas} perguntas; gerar.js espera ${N_PERGUNTAS}. Ajuste N_PERGUNTAS.`);
// Ao lado do modelo, para as fontes em fontes/ resolverem pelo caminho relativo (final.html fica fora do Git).
const FINAL = path.join(AQUI, "final.html");
fs.writeFileSync(FINAL, html);

try {
  const { chromium } = carregarPlaywright();
  const navegador = await chromium.launch();
  try {
    const pagina = await navegador.newPage();
    await pagina.goto("file://" + FINAL, { waitUntil: "load" });
    await pagina.evaluate(() => document.fonts.ready);
    await pagina.pdf({ path: SAIDA, format: "A4", printBackground: true, preferCSSPageSize: true });
  } finally {
    await navegador.close();
  }
  console.log("PDF gerado:", SAIDA);
} catch (e) {
  console.error(e.message || e);
  process.exit(1);
}
