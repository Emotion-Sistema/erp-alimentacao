/**
 * O relatório do teste de carga em Markdown, a partir de `$CARGA_SAIDA/resultados.json` (e, se houver, do que o
 * PostgreSQL registrou para o banco de carga e dos erros dos aplicativos). A CONSISTÊNCIA vem primeiro; os tempos depois.
 * Uso: pnpm exec tsx scripts/carga/relatorio.ts [arquivo-de-saida.md]
 * Sem arquivo: `$CARGA_SAIDA/relatorio.md`. Os gargalos e sugestões vêm de `$CARGA_SAIDA/gargalos.md`, se existir
 * (escritos por quem analisou a rodada), e o resumo do topo de `$CARGA_SAIDA/resumo.md`; o relatório nunca inventa causa.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Resultados, ResultadoDoCenario } from "./carga";
import { SAIDA } from "./config";

const res = JSON.parse(readFileSync(join(SAIDA, "resultados.json"), "utf8")) as Resultados;
const destino = process.argv[2] ?? join(SAIDA, "relatorio.md");
const ler = (f: string) => (existsSync(join(SAIDA, f)) ? readFileSync(join(SAIDA, f), "utf8") : "");

const ms = (x: number) => (x >= 1000 ? `${(x / 1000).toFixed(1)} s` : `${x} ms`);
const pct = (x: number) => `${(x * 100).toFixed(x > 0 && x < 0.001 ? 3 : 1)}%`;
const linhas: string[] = [];
const l = (s = "") => linhas.push(s);

const porCenario = new Map<string, ResultadoDoCenario[]>();
for (const c of res.cenarios) porCenario.set(c.cenario, [...(porCenario.get(c.cenario) ?? []), c]);

const todasOk = res.cenarios.every((c) => c.verificacoes.every((v) => v.ok) && c.deadlocks === 0 && !c.erro);
const total500 = res.cenarios.reduce((s, c) => s + c.rotas.reduce((t, r) => t + Object.entries(r.situacoes).filter(([k]) => Number(k) >= 500).reduce((u, [, v]) => u + v, 0), 0), 0);
const totalRede = res.cenarios.reduce((s, c) => s + c.rotas.reduce((t, r) => t + (r.situacoes["0"] ?? 0), 0), 0);
const totalReq = res.cenarios.reduce((s, c) => s + c.rotas.reduce((t, r) => t + r.total, 0), 0);
/** Um cenário sem nenhuma requisição não foi medido: nunca aparece com ✅ (item 4.1 da carga de 27/12). */
const naoMedido = (c: ResultadoDoCenario) => c.rotas.reduce((t, r) => t + r.total, 0) === 0;
let banco = "erp_carga_teste";
try {
  banco = (JSON.parse(readFileSync(join(SAIDA, "estado.json"), "utf8")) as { banco?: string }).banco ?? banco;
} catch {
  /* sem estado.json: fica o nome padrão */
}

l(`# Portão 3: teste de carga (${res.inicio.slice(0, 10)})`);
l();
l(`Rodada local, de ${res.inicio.slice(11, 16)} a ${(res.fim ?? "").slice(11, 16)} (UTC), banco próprio \`${banco}\`, dados fictícios.`);
l(`Níveis: ${res.niveis.map((x) => `${x}x`).join(", ")} da hipótese; cada cenário ${res.segundos} s de chegada + até ${res.escoar} s para escoar.`);
l(`Máquina: ${res.maquina.cpus} CPUs, carga média antes ${res.maquina.cargaAntes.map((x) => x.toFixed(1)).join(" / ")} e depois ${(res.maquina.cargaDepois ?? []).map((x) => x.toFixed(1)).join(" / ")} (1, 5 e 15 min).`);
l();
l("> **Atenção aos números de tempo.** Esta máquina é dividida com outras sessões de trabalho (outros builds e suítes de");
const cargas = [...res.maquina.cargaAntes, ...(res.maquina.cargaDepois ?? [])];
l(`> teste rodando ao mesmo tempo; nesta rodada a carga média foi de ${Math.min(...cargas).toFixed(0)} a ${Math.max(...cargas).toFixed(0)} em ${res.maquina.cpus} CPUs). Os tempos absolutos são PESSIMISTAS: servem para comparar`);
l("> 1x, 2x e 5x entre si e achar gargalo, não como promessa do servidor de produção. A consistência não depende disso.");
l();
const resumo = ler("resumo.md");
if (resumo.trim()) {
  l("## Resumo");
  l();
  l(resumo.trim());
  l();
}
l("## 1. Consistência (o que mais importa)");
l();
const semMedida = res.cenarios.filter(naoMedido).map((c) => `${c.cenario} ${c.nivel}x`);
l(todasOk ? `**Tudo consistente em todos os cenários e níveis${semMedida.length ? " medidos" : ""}.**` : "**Há falha de consistência: veja as linhas marcadas com ❌.**");
if (semMedida.length) {
  l();
  l(`**Não medido** (nenhuma requisição; a conferência do banco não diz nada sobre ele): ${semMedida.join(", ")}.`);
}
l();
l(`Requisições: ${totalReq}; respostas 5xx: ${total500}; erros de rede: ${totalRede}.`);
l();
const nomesDasVerificacoes = [...new Set(res.cenarios.flatMap((c) => c.verificacoes.map((v) => v.nome)))];
l(`| Verificação | ${res.cenarios.map((c) => `${c.cenario} ${c.nivel}x`).join(" | ")} |`);
l(`|---|${res.cenarios.map(() => "---").join("|")}|`);
for (const nome of nomesDasVerificacoes) {
  l(`| ${nome} | ${res.cenarios.map((c) => { if (naoMedido(c)) return "não medido"; const v = c.verificacoes.find((x) => x.nome === nome); return v ? (v.ok ? "✅" : "❌") : "-"; }).join(" | ")} |`);
}
l(`| nenhum deadlock (40P01) no banco | ${res.cenarios.map((c) => (naoMedido(c) ? "não medido" : c.deadlocks === 0 ? "✅" : `❌ ${c.deadlocks}`)).join(" | ")} |`);
l(`| nenhuma resposta 500 | ${res.cenarios.map((c) => { if (naoMedido(c)) return "não medido"; const n = c.rotas.reduce((t, r) => t + Object.entries(r.situacoes).filter(([k]) => Number(k) >= 500).reduce((u, [, v]) => u + v, 0), 0); return n === 0 ? "✅" : `❌ ${n}`; }).join(" | ")} |`);
l();
const falhas = res.cenarios.flatMap((c) => c.verificacoes.filter((v) => !v.ok).map((v) => `- ${c.cenario} ${c.nivel}x, ${v.nome}: ${v.detalhe}`));
if (falhas.length) {
  l("Detalhe das falhas:");
  l();
  for (const f of falhas) l(f);
  l();
}
l("Detalhe da última conferência de cada nível (números do banco inteiro de carga, acumulados):");
l();
for (const c of res.cenarios.filter((x) => x.cenario === (res.cenarios.at(-1)?.cenario ?? ""))) {
  l(`- ${c.nivel}x: ${c.verificacoes.map((v) => `${v.nome}: ${v.detalhe}`).join("; ")}.`);
}
l();

const disputa = porCenario.get("f") ?? [];
if (disputa.length) {
  l("### Disputa pelo insumo escasso (cenário f)");
  l();
  l("| Nível | Estoque | Tentativas (atendente / celular / online) | Respostas ok / recusadas (409) / erro | Unidades que foram à cozinha | Saldo depois (esperado) |");
  l("|---|---|---|---|---|---|");
  for (const c of disputa) {
    const k = c.contagem;
    const ok = k.unidadesEnviadas! <= k.estoqueInicial! + k.saldoAntes! && k.saldoDepois === k.esperadoSaldoDepois && k.saldoDepois! >= 0;
    l(`| ${c.nivel}x | ${k.estoqueInicial} | ${k.tentativas} (${k.tentativasAtendente} / ${k.tentativasCelular} / ${k.tentativasOnline}) | ${k.respostasOk} / ${k.respostasRecusado} / ${k.respostasErro} | ${k.unidadesEnviadas} | ${k.saldoDepois} (${k.esperadoSaldoDepois}) ${ok ? "✅" : "❌"} |`);
  }
  l();
  l(
    `"Toque em Enviar de novo" (o "Enviar" toca de novo, até 5 vezes): ${disputa.map((c) => `${c.nivel}x: ${c.contagem.toquesDeNovoEstoqueOcupado ?? 0} pela trava do estoque ocupada, ${c.contagem.toquesDeNovoFilaDoEnvio ?? 0} pela fila do envio cheia, ${c.contagem.desistiuDeTocarDeNovo ?? 0} desistências; "Pagar" da loja online tocado de novo: ${c.contagem.toquesDeNovoPagar ?? 0}`).join("; ")}.`,
  );
  l();
  l("Uma resposta \"ok\" do celular conta a rodada da mesa inteira (vários celulares na mesma rodada): por isso o número que vale é o de unidades enviadas, contado no banco.");
  l();
}

l("## 2. Hipóteses de volume (1x)");
l();
l("Nenhum número de movimento da loja está registrado (`cerebro/empresa/operacao.md`: \"Picos... a levantar\"). Hipóteses do Claude, como \"pior minuto\":");
l();
const h = res.hipoteses;
l(`- **Almoço:** ${h.almoco.comandasPorMinuto} comandas novas por minuto, ${h.almoco.rodadasPorComanda} rodadas de ${h.almoco.itensPorRodada} itens cada. ${h.almoco.porque}`);
l(`- **Equipe:** ${h.equipe.tabletsCozinha} tablets, ${h.equipe.atendentes} atendentes, ${h.equipe.caixas} caixa, ${h.equipe.gerentes} gerente. ${h.equipe.porque}`);
l(`- **Loja online (noite):** ${h.loja.pedidosPorMinuto} pedidos pagos por minuto e ${h.loja.olhandoOCardapio} pessoas olhando o cardápio. ${h.loja.porque}`);
l(`- **QR da mesa:** ${h.mesaQr.celulares} celulares ao mesmo tempo. ${h.mesaQr.porque}`);
l(`- **Site:** ${h.site.paginasPorMinuto} páginas por minuto. ${h.site.porque}`);
if (h.totem) l(`- **Totem:** ${h.totem.totens} totens, ${h.totem.tvs} TV de retirada, ${h.totem.pedidosPorMinuto} pedidos por minuto. ${h.totem.porque}`);
l(`- **Disputa:** ${h.disputa.unidadesDoInsumo} unidades do insumo, ${h.disputa.tentativasPorUnidade} pedidos por unidade. ${h.disputa.porque}`);
l();
l("No 2x e no 5x tudo é multiplicado: chegadas, celulares, visitantes e também a equipe (tablets, atendentes e caixas), para a concorrência entre aparelhos crescer junto.");
l();

l("## 3. Limites de requisições (429 onde deveria)");
l();
const site = porCenario.get("d") ?? [];
for (const c of site) {
  const k = c.contagem;
  l(`- Site ${c.nivel}x: rajada de 330 páginas de um endereço só: ${k.rajada200 ?? 0} passaram e ${k.rajada429 ?? 0} receberam 429 (limite 300/min). Formulário de orçamento, 8 envios seguidos do mesmo endereço: ${k.orcamento_recebido ?? 0} recebidos e ${k.orcamento_limite ?? 0} barrados pelo limite (5/min)${k.formularioSemAcao ? " (a página não trouxe a ação do formulário: não enviado)" : ""}.`);
}
const com429 = res.cenarios.flatMap((c) => c.rotas.filter((r) => (r.situacoes["429"] ?? 0) > 0 && !r.rota.includes("rajada")).map((r) => `${c.cenario} ${c.nivel}x ${r.rota}: ${r.situacoes["429"]}`));
l(com429.length ? `- 429 fora do teste de limite (aparelho comum barrado): ${com429.join("; ")}.` : "- Nenhum aparelho comum recebeu 429: cada aparelho tem o seu IP fictício (CONFIAR_PROXY=1, como atrás do Caddy).");
l();

l("## 4. Tempos de resposta por rota");
l();
for (const lista of porCenario.values()) {
  l(`### ${lista[0]!.nome}`);
  l();
  if (lista.every(naoMedido)) {
    l("Não medido: nenhuma requisição neste cenário.");
    l();
    continue;
  }
  const rotas = [...new Set(lista.flatMap((c) => c.rotas.map((r) => r.rota)))].sort();
  l(`| Rota | ${lista.map((c) => `${c.nivel}x n`).join(" | ")} | ${lista.map((c) => `${c.nivel}x p50/p95/p99`).join(" | ")} | ${lista.map((c) => `${c.nivel}x erro`).join(" | ")} |`);
  l(`|---|${lista.map(() => "---:").join("|")}|${lista.map(() => "---").join("|")}|${lista.map(() => "---:").join("|")}|`);
  for (const rota of rotas) {
    const rs = lista.map((c) => c.rotas.find((r) => r.rota === rota));
    l(`| ${rota} | ${rs.map((r) => r?.total ?? 0).join(" | ")} | ${rs.map((r) => (r ? `${ms(r.p50)} / ${ms(r.p95)} / ${ms(r.p99)}` : "-")).join(" | ")} | ${rs.map((r) => (r ? pct(r.taxaDeErro) : "-")).join(" | ")} |`);
  }
  l();
  for (const c of lista) {
    const cont = { ...c.contagem };
    // A soma do tempo até confirmar vira a média por pedido confirmado.
    if (cont.msAteConfirmar !== undefined && cont.confirmados) {
      cont.msMedioAteConfirmar = Math.round(cont.msAteConfirmar / cont.confirmados);
      delete cont.msAteConfirmar;
    }
    const k = Object.entries(cont).map(([a, b]) => `${a} ${b}`).join(", ");
    l(`- ${c.nivel}x (${c.segundos} s): ${k || "sem contagem"}.`);
    const erros = c.rotas.filter((r) => r.amostrasDeErro.length).map((r) => `${r.rota} → ${r.amostrasDeErro[0]}`);
    if (erros.length) l(`  - Respostas inesperadas (amostra): ${erros.slice(0, 6).join("; ")}`);
    if (c.erro) l(`  - O cenário parou com erro: \`${c.erro.split("\n")[0]}\``);
  }
  l();
}

l("## 5. Banco e worker");
l();
l("Conexões ao banco de carga (amostra a cada 1 s; `erp` = gestão + worker + o próprio teste; por processo do Next, a fila geral de 10 e a do envio de 4, `ERP_BANCO_CONEXOES` e `ERP_BANCO_CONEXOES_ENVIO`):");
l();
l("| Cenário | Papel | Máx. conexões | Máx. ativas | Média ativas | Máx. esperando trava |");
l("|---|---|---:|---:|---:|---:|");
for (const c of res.cenarios) for (const [p, x] of Object.entries(c.conexoes)) if (p !== "null") l(`| ${c.cenario} ${c.nivel}x | ${p} | ${x.maxTotal} | ${x.maxAtivas} | ${x.mediaAtivas} | ${x.maxEsperandoTrava} |`);
l();
l("Worker: da criação do ticket até a entrega às telas (outbox, laço de 1 s) e do Pix pago no \"banco\" até o pedido confirmado:");
l();
l("| Cenário | Tickets entregues | Outbox p50 / p95 / máx | Pix confirmados | Pix p50 / p95 / máx | Pix achados só pela conferência (> 5 s) | Rollbacks | Deadlocks |");
l("|---|---:|---|---:|---|---:|---:|---:|");
for (const c of res.cenarios) {
  const w = c.worker;
  l(`| ${c.cenario} ${c.nivel}x | ${w.outboxEntregues} | ${ms(w.outboxAtrasoP50ms!)} / ${ms(w.outboxAtrasoP95ms!)} / ${ms(w.outboxAtrasoMaxMs!)} | ${w.pixConfirmados} | ${ms(w.pixAtrasoP50ms!)} / ${ms(w.pixAtrasoP95ms!)} / ${ms(w.pixAtrasoMaxMs!)} | ${w.pixConfirmadosPeloWorker} | ${c.rollbacks} | ${c.deadlocks} |`);
}
l();
const pg = ler("postgres.log");
// Um registro por entrada do log (a consulta vem nas linhas seguintes, sem o prefixo da data).
const linhasPg = pg
  .split(/\n(?=\d{4}-\d{2}-\d{2} )/)
  .map((x) => x.replace(/\s+/g, " ").trim())
  .filter(Boolean)
  .filter((x) => !/DROP SCHEMA public CASCADE/.test(x)); // o preparo apaga o esquema: não é carga
const deadlocksLog = linhasPg.filter((x) => /deadlock detected|40P01/.test(x));
const lentas = linhasPg.filter((x) => /duration: /.test(x));
const travas = linhasPg.filter((x) => /still waiting for|acquired .* after/.test(x));
l(`Registro do PostgreSQL (só as linhas do banco de carga): ${deadlocksLog.length} deadlocks, ${lentas.length} consultas acima de 250 ms, ${travas.length} esperas de trava acima de 1 s.`);
if (lentas.length) {
  // As consultas lentas mais frequentes, pelo começo do texto.
  const grupos = new Map<string, { n: number; max: number }>();
  for (const x of lentas) {
    const d = Number(/duration: ([0-9.]+) ms/.exec(x)?.[1] ?? 0);
    const q = (/(?:statement|execute [^:]*): (.*?)(?: \d{4}-\d{2}-\d{2} .*DETAIL:.*)?$/.exec(x)?.[1] ?? "").replace(/\$\d+/g, "?").slice(0, 160);
    const chaveDoGrupo = q || "(texto da consulta não registrado)";
    const g = grupos.get(chaveDoGrupo) ?? { n: 0, max: 0 };
    g.n++;
    g.max = Math.max(g.max, d);
    grupos.set(chaveDoGrupo, g);
  }
  l();
  l("| Vezes | Maior | Consulta (começo) |");
  l("|---:|---:|---|");
  for (const [q, g] of [...grupos.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 12)) l(`| ${g.n} | ${ms(Math.round(g.max))} | \`${q.replace(/\|/g, "\\|")}\` |`);
}
const errosApps = ler("erros-dos-apps.log").split("\n").filter(Boolean);
l();
l(`Erros registrados pelos aplicativos (linhas "nivel":"erro"): ${errosApps.length}.`);
if (errosApps.length) {
  const tipos = new Map<string, number>();
  for (const x of errosApps) {
    let m = x.slice(0, 120);
    try {
      m = (JSON.parse(x) as { mensagem?: string }).mensagem?.slice(0, 120) ?? m;
    } catch {
      /* linha que não é JSON */
    }
    tipos.set(m, (tipos.get(m) ?? 0) + 1);
  }
  for (const [m, n] of [...tipos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) l(`- ${n}x ${m}`);
}
l();

const gargalos = ler("gargalos.md");
l("## 6. Gargalos encontrados e sugestão de correção");
l();
l(gargalos.trim() || "Nenhuma análise de gargalo anexada a esta rodada.");
l();
l("## 7. Como repetir");
l();
l("`bash scripts/carga/rodar.sh` (detalhes em `scripts/carga/LEIA-ME.md`). Só na máquina local, nunca contra a homologação ou a produção.");
l();
writeFileSync(destino, linhas.join("\n"));
console.log(`relatório: ${destino}`);
