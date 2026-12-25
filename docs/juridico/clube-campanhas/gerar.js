// Dossiê jurídico, seção das CAMPANHAS do Clube E-MOTION (decisão 0072, parte 6b): monta o HTML com o aceite das ofertas e
// os textos das notificações lidos do código (transcrição exata) e gera o PDF com o Chromium do Playwright.
//
// Uso (da raiz do repositório):  node docs/juridico/clube-campanhas/gerar.js [saida.pdf]
// Sem argumento, o PDF sai em docs/juridico/clube-campanhas/clube-campanhas-juridico.pdf (fora do Git: *.pdf no .gitignore).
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
const SAIDA = path.resolve(process.argv[2] || path.join(AQUI, "clube-campanhas-juridico.pdf"));
const N_PERGUNTAS = 5;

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

function fonte(arquivo) {
  const caminho = path.join(RAIZ, arquivo);
  if (!fs.existsSync(caminho))
    throw new Error(`Não achei ${caminho}. As campanhas estão nesta branch? Se não, use ERP_FONTE_DOMINIO=<pasta packages/dominio/src>.`);
  return fs.readFileSync(caminho, "utf8");
}
function constante(nome, arquivo) {
  const m = fonte(arquivo).match(new RegExp(`export const ${nome}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)";`));
  if (!m) throw new Error(`Não achei a constante ${nome} em ${arquivo}.`);
  return JSON.parse(`"${m[1]}"`);
}
function numero(nome, arquivo) {
  const m = fonte(arquivo).match(new RegExp(`export const ${nome} = (\\d+);`));
  if (!m) throw new Error(`Não achei ${nome} em ${arquivo}.`);
  return m[1];
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const valores = {
  VERSAO_DO_ACEITE_DAS_OFERTAS: esc(constante("VERSAO_DO_ACEITE_DAS_OFERTAS", "clube-membro-comum.ts")),
  TEXTO_DO_ACEITE_DAS_OFERTAS: esc(constante("TEXTO_DO_ACEITE_DAS_OFERTAS", "clube-membro-comum.ts")),
  BOTAO_PARAR_OFERTAS: esc(constante("BOTAO_PARAR_OFERTAS", "clube-campanhas-comum.ts")),
  OFERTAS_PARAR_NAO_DEU: esc(constante("OFERTAS_PARAR_NAO_DEU", "clube-campanhas-comum.ts")),
  OFERTAS_PARADAS: esc(constante("OFERTAS_PARADAS", "clube-campanhas-comum.ts")),
  AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO: esc(constante("AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO", "clube-campanhas-comum.ts")),
  DIAS_DO_AVISO_DE_VENCIMENTO: numero("DIAS_DO_AVISO_DE_VENCIMENTO", "clube-campanhas-comum.ts"),
  RESPOSTAS: Array.from(
    { length: N_PERGUNTAS },
    (_, i) => `<div class="resposta"><div class="topo">Pergunta P${i + 1}</div><div class="linhas"></div></div>`,
  ).join("\n  "),
};

let html = fs.readFileSync(path.join(AQUI, "modelo.html"), "utf8");
html = html.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => {
  if (!(k in valores)) throw new Error(`Sem valor para {{${k}}}.`);
  return valores[k];
});
const nPerguntas = (html.match(/<li><span class="tema">/g) || []).length;
if (nPerguntas !== N_PERGUNTAS) throw new Error(`O modelo tem ${nPerguntas} perguntas; gerar.js espera ${N_PERGUNTAS}. Ajuste N_PERGUNTAS.`);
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
