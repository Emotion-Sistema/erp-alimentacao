// Dossiê jurídico, seção dos PRÊMIOS e PRESENTES do Clube E-MOTION (decisão 0072, parte 4): monta o HTML com as regras dos prêmios lidas
// do código (transcrição exata) e gera o PDF com o Chromium do Playwright.
//
// Uso (da raiz do repositório):  node docs/juridico/clube-premios/gerar.js [saida.pdf]
// Sem argumento, o PDF sai em docs/juridico/clube-pontos/clube-premios-juridico.pdf (fora do Git: *.pdf no .gitignore).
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
const SAIDA = path.resolve(process.argv[2] || path.join(AQUI, "clube-premios-juridico.pdf"));
const N_PERGUNTAS = 14;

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

function constante(nome, arquivo = "clube-premios-comum.ts") {
  const caminho = path.join(RAIZ, arquivo);
  if (!fs.existsSync(caminho))
    throw new Error(`Não achei ${caminho}. Os prêmios do Clube estão nesta branch? Se não, use ERP_FONTE_DOMINIO=<pasta packages/dominio/src>.`);
  const fonte = fs.readFileSync(caminho, "utf8");
  const m = fonte.match(new RegExp(`export const ${nome}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)";`));
  if (!m) throw new Error(`Não achei a constante ${nome} em ${arquivo}.`);
  return JSON.parse(`"${m[1]}"`);
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Os números que os sócios escolhem aparecem como lacunas destacadas (o texto do aplicativo troca pelos números em vigor).
const lacunas = (s) =>
  s
    .replace(/\{ate\}/g, '<span class="lacuna">[DD/MM]</span>')
    .replace(/\{pontos\}/g, '<span class="lacuna">[N pontos]</span>')
    .replace(/\{dias\}/g, '<span class="lacuna">[N dias]</span>')
    .replace(/\{semPedir\}/g, '<span class="lacuna">[N dias]</span>');

const NOMES = [
  "TEXTO_DOS_PREMIOS_COMO_TROCA",
  "TEXTO_DOS_PREMIOS_SO_NA_LOJA",
  "PREMIOS_SO_NA_LOJA",
  "TEXTO_DOS_PREMIOS_PRECO_DO_DIA",
  "TEXTO_DOS_PREMIOS_QUANDO_SAEM",
  "TEXTO_DOS_PREMIOS_SALDO",
  "TEXTO_DOS_PREMIOS_NAO_ACUMULA",
  "TEXTO_DOS_PRESENTES_DE_DESCONTO",
  "TEXTO_DO_PRESENTE_BOAS_VINDAS",
  "TEXTO_DO_PRESENTE_ANIVERSARIO",
  "TEXTO_DO_PRESENTE_SENTIMOS_FALTA",
  "TEXTOS_DOS_PREMIOS_PROVISORIOS",
  "TEXTO_SEM_PREMIOS",
];
const valores = { VERSAO: esc(constante("VERSAO_DAS_REGRAS_DOS_PREMIOS")) };
for (const n of NOMES) valores[n] = lacunas(esc(constante(n)));
// O texto de H17 é o mesmo das regras dos pontos (as duas listas dizem o mesmo).
valores.TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM = esc(constante("TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM", "clube-pontos-comum.ts"));
valores.TEXTO_DO_ACEITE_DO_CLUBE = esc(constante("TEXTO_DO_ACEITE_DO_CLUBE", "clube-membro-comum.ts"));
// A proteção contra cadastro repetido (H44, 23/12/2026): a versão do aceite, a frase única e o prazo da conferência.
valores.VERSAO_DO_ACEITE_DO_CLUBE = esc(constante("VERSAO_DO_ACEITE_DO_CLUBE", "clube-membro-comum.ts"));
valores.ENTRADA_PARA_CONFERIR = esc(constante("ENTRADA_PARA_CONFERIR", "clube-membro-comum.ts"));
{
  const m = fs.readFileSync(path.join(RAIZ, "clube-membro-comum.ts"), "utf8").match(/export const PRAZO_DA_CONFERENCIA_DIAS = (\d+);/);
  if (!m) throw new Error("Não achei PRAZO_DA_CONFERENCIA_DIAS em clube-membro-comum.ts.");
  valores.PRAZO_DA_CONFERENCIA_DIAS = m[1];
}
valores.RESPOSTAS = Array.from(
  { length: N_PERGUNTAS },
  (_, i) => `<div class="resposta"><div class="topo">Pergunta P${i + 1}</div><div class="linhas"></div></div>`,
).join("\n  ");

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
