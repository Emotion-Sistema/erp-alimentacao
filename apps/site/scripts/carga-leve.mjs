#!/usr/bin/env node
/* global process, console, performance, fetch, AbortSignal */
/**
 * Teste de carga leve do site (E25.7, decisão 0056). Sem ferramenta de fora: só o fetch do Node.
 *
 * Simula N visitantes ao mesmo tempo, por S segundos, abrindo as páginas principais (Início, Cardápio, Para empresas,
 * serviços, Quem somos, Visite, Agenda, Perguntas, mapa do site), às vezes o kit em PDF, e mandando a medição de cada
 * visita. Cada visitante tem o seu endereço (X-Forwarded-For de exemplo, como o Caddy manda), para o limite por endereço
 * não confundir a carga com um robô. No fim: pedidos por segundo, tempo de resposta (p50, p95, p99) e erros.
 * Reprova (saída 1) com qualquer erro de rede ou resposta 5xx, ou com p95 acima do limite.
 *
 * Uso (com o site já de pé, de preferência o `next start` do build):
 *   node apps/site/scripts/carga-leve.mjs --endereco http://localhost:3002 --visitantes 20 --segundos 30 --p95 1500
 *   --conferir-limite   também confere que um só endereço, rápido demais, recebe 429 (proteção ligada).
 * Nunca rode contra o site no ar sem combinar: é carga de verdade.
 */

const args = process.argv.slice(2);
const valor = (nome, padrao) => {
  const i = args.indexOf(`--${nome}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : padrao;
};
const ENDERECO = valor("endereco", "http://localhost:3002").replace(/\/$/, "");
const VISITANTES = Math.max(1, Number(valor("visitantes", 20)));
const SEGUNDOS = Math.max(1, Number(valor("segundos", 30)));
const P95_MAXIMO = Math.max(1, Number(valor("p95", 1500)));
const CONFERIR_LIMITE = args.includes("--conferir-limite");

if (/emotionjf\.com\.br/.test(ENDERECO) && !args.includes("--sei-o-que-faco")) {
  console.error("Recusado: este teste não roda contra o site no ar sem --sei-o-que-faco (combine antes).");
  process.exit(2);
}

// O que um visitante comum abre (com peso: o Início e o Cardápio mais vezes).
const PAGINAS = [
  ["/", 4],
  ["/cardapio", 4],
  ["/para-empresas", 2],
  ["/para-empresas/coffee-break", 1],
  ["/para-empresas/almoco-corporativo", 1],
  ["/quem-somos", 1],
  ["/visite", 2],
  ["/agenda", 1],
  ["/perguntas", 1],
  ["/sitemap.xml", 1],
  ["/para-empresas/kit.pdf", 1],
].flatMap(([p, peso]) => Array(peso).fill(p));

const tempos = new Map();
const situacoes = new Map();
let errosDeRede = 0;
let total = 0;

function anotar(rotulo, ms, status) {
  if (!tempos.has(rotulo)) tempos.set(rotulo, []);
  tempos.get(rotulo).push(ms);
  situacoes.set(status, (situacoes.get(status) ?? 0) + 1);
  total++;
}

async function pedir(caminho, ip, opcoes = {}) {
  const inicio = performance.now();
  try {
    const r = await fetch(`${ENDERECO}${caminho}`, {
      ...opcoes,
      headers: { "x-forwarded-for": ip, "user-agent": "Mozilla/5.0 (carga leve do ERP) Chrome/131.0", ...(opcoes.headers ?? {}) },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    await r.arrayBuffer();
    anotar(opcoes.method === "POST" ? "POST /medir" : caminho, performance.now() - inicio, r.status);
    return r.status;
  } catch {
    errosDeRede++;
    return 0;
  }
}

async function visitante(n, ate) {
  let i = n;
  while (Date.now() < ate) {
    // A cada página, outro "visitante" (outro endereço de exemplo): o limite é por endereço, como no site no ar.
    const ip = `198.51.${100 + (n % 100)}.${(i % 250) + 1}`;
    const caminho = PAGINAS[i++ % PAGINAS.length];
    await pedir(caminho, ip);
    if (!caminho.endsWith(".pdf") && !caminho.endsWith(".xml")) {
      await pedir("/medir", ip, { method: "POST", body: JSON.stringify({ t: "v", c: caminho, o: "direto" }), headers: { "content-type": "text/plain;charset=UTF-8" } });
    }
  }
}

const quantil = (lista, q) => {
  const s = [...lista].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0;
};

console.log(`Carga leve: ${VISITANTES} visitantes por ${SEGUNDOS} s em ${ENDERECO}`);
// Aquecimento: cada página uma vez (o primeiro pedido monta a página e enche a memória da vitrine).
for (const p of new Set(PAGINAS)) await pedir(p, "198.51.100.254");
tempos.clear();
situacoes.clear();
total = 0;
errosDeRede = 0;

const comeco = Date.now();
await Promise.all(Array.from({ length: VISITANTES }, (_, n) => visitante(n, comeco + SEGUNDOS * 1000)));
const duracao = (Date.now() - comeco) / 1000;

const todos = [...tempos.values()].flat();
const linhas = [...tempos.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([rotulo, l]) => ({
  pagina: rotulo,
  pedidos: l.length,
  p50_ms: Math.round(quantil(l, 0.5)),
  p95_ms: Math.round(quantil(l, 0.95)),
  max_ms: Math.round(Math.max(...l)),
}));
console.table(linhas);
const p95 = Math.round(quantil(todos, 0.95));
const respostas5xx = [...situacoes.entries()].filter(([s]) => s >= 500).reduce((s, [, n]) => s + n, 0);
console.log(
  JSON.stringify({ pedidos: total, por_segundo: Math.round(total / duracao), p50_ms: Math.round(quantil(todos, 0.5)), p95_ms: p95, p99_ms: Math.round(quantil(todos, 0.99)), situacoes: Object.fromEntries(situacoes), errosDeRede }),
);

let reprovado = false;
if (errosDeRede > 0 || respostas5xx > 0) {
  console.error(`REPROVADO: ${errosDeRede} erros de rede e ${respostas5xx} respostas 5xx.`);
  reprovado = true;
}
if (p95 > P95_MAXIMO) {
  console.error(`REPROVADO: p95 de ${p95} ms acima de ${P95_MAXIMO} ms.`);
  reprovado = true;
}
const naoEsperadas = [...situacoes.keys()].filter((s) => ![200, 204, 304, 308].includes(s));
if (naoEsperadas.length) {
  console.error(`REPROVADO: respostas inesperadas ${naoEsperadas.join(", ")} (com um endereço por visitante, nenhuma deveria ser barrada).`);
  reprovado = true;
}

if (CONFERIR_LIMITE) {
  // Um só endereço pedindo rápido demais: o limite por endereço tem de barrar (429) depois do teto.
  const status = [];
  for (let i = 0; i < 400; i++) status.push(await pedir("/visite", "203.0.113.7"));
  const barrados = status.filter((s) => s === 429).length;
  console.log(JSON.stringify({ limite: { pedidos: status.length, barrados } }));
  if (!barrados) {
    console.error("REPROVADO: 400 pedidos seguidos do mesmo endereço e nenhum 429 (o limite por endereço está desligado?).");
    reprovado = true;
  }
}

console.log(reprovado ? "Carga leve: REPROVADO." : "Carga leve: APROVADO.");
process.exit(reprovado ? 1 : 0);
