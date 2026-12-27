/**
 * O teste de carga do Portão 3: roda cada cenário em cada nível (hipótese x1, x2, x5), mede as rotas, as conexões do
 * banco e o worker, e confere a CONSISTÊNCIA no banco depois de cada um. Grava `$CARGA_SAIDA/resultados.json`; o
 * relatório em Markdown sai de relatorio.ts. Precisa da pilha de pé (rodar.sh sobe tudo).
 * Uso: pnpm exec tsx scripts/carga/carga.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { criarBanco, sql } from "../../packages/banco/src/index";
import { almoco, disputa, lojaOnline, qrDaMesa, site, totem, type Contagem } from "./cenarios";
import { amostrarConexoes, conferirConsistencia, medirWorker, resumirConexoes, type Verificacao } from "./conferir";
import { CENARIOS, conferirSoLocal, ENDERECOS, HIPOTESES, NIVEIS, SAIDA, SEGUNDOS, SEGUNDOS_PARA_ESCOAR, TOTEM_JUNTO, urlDoBancoDeCarga } from "./config";
import { Medidas, type ResumoDaRota } from "./medidas";
import type { Estado } from "./preparar";

export type ResultadoDoCenario = {
  cenario: string;
  nome: string;
  nivel: number;
  inicio: string;
  segundos: number;
  rotas: ResumoDaRota[];
  contagem: Contagem;
  verificacoes: Verificacao[];
  worker: Record<string, number>;
  conexoes: ReturnType<typeof resumirConexoes>;
  deadlocks: number;
  rollbacks: number;
  erro?: string;
};

export type Resultados = {
  inicio: string;
  fim?: string;
  maquina: { cpus: number; cargaAntes: number[]; cargaDepois?: number[] };
  hipoteses: typeof HIPOTESES;
  niveis: number[];
  segundos: number;
  escoar: number;
  cenarios: ResultadoDoCenario[];
};

const NOMES: Record<string, string> = {
  a: "(a) Almoço no salão: comandas, rodadas, cozinha, Entregue e Pago",
  b: "(b) Loja online: cardápio, Pagar com Pix simulado, aviso do provedor, worker e link",
  c: "(c) QR da mesa: vários celulares na mesma mesa, Clube",
  d: "(d) Site: páginas, cardápio, formulário de orçamento (limite)",
  e: "(e) Totem: pareamento, cardápio, revisar, Pagar com Pix simulado, aviso do provedor, senha e TV de retirada",
  f: "(f) Disputa: o mesmo insumo escasso por todos os canais ao mesmo tempo",
};
const FUNCOES = { a: almoco, b: lojaOnline, c: qrDaMesa, d: site, e: (ctx: Parameters<typeof totem>[0]) => totem(ctx), f: disputa } as const;

async function principal() {
  conferirSoLocal();
  const os = await import("node:os");
  const estado = JSON.parse(readFileSync(join(SAIDA, "estado.json"), "utf8")) as Estado;
  const db = criarBanco(urlDoBancoDeCarga(), 3);
  for (const [nome, u] of Object.entries(ENDERECOS)) {
    if (nome === "totem" && !CENARIOS.includes("e") && !TOTEM_JUNTO) continue;
    const r = await fetch(u + (nome === "gestao" ? "/api/saude" : "/"), { headers: { "x-forwarded-for": "198.18.250.9" } }).catch(() => null);
    if (!r || r.status >= 500) throw new Error(`${nome} não respondeu em ${u} (suba a pilha com scripts/carga/rodar.sh).`);
  }
  const res: Resultados = {
    inicio: new Date().toISOString(),
    maquina: { cpus: os.cpus().length, cargaAntes: os.loadavg() },
    hipoteses: HIPOTESES,
    niveis: NIVEIS,
    segundos: SEGUNDOS,
    escoar: SEGUNDOS_PARA_ESCOAR,
    cenarios: [],
  };
  const gravar = () => writeFileSync(join(SAIDA, "resultados.json"), JSON.stringify(res, null, 2));
  try {
    for (const nivel of NIVEIS) {
      for (const cen of CENARIOS) {
        const f = FUNCOES[cen as keyof typeof FUNCOES];
        if (!f) continue;
        // Com o totem junto, o (e) não roda sozinho: roda dentro de cada um dos outros.
        if (cen === "e" && TOTEM_JUNTO) continue;
        const junto = TOTEM_JUNTO && cen !== "e";
        const nome = junto ? `${NOMES[cen]} + (e) totem junto` : NOMES[cen]!;
        console.log(`\n=== ${nome} — ${nivel}x (${new Date().toLocaleTimeString("pt-BR")})`);
        const medidas = new Medidas();
        const desde = new Date((await sql<{ agora: Date }>`SELECT clock_timestamp() AS agora`.execute(db)).rows[0]!.agora);
        const antes = (await sql<{ d: string; r: string }>`SELECT deadlocks::text AS d, xact_rollback::text AS r FROM pg_stat_database WHERE datname = current_database()`.execute(db)).rows[0]!;
        let parar = false;
        const amostra = amostrarConexoes(db, () => parar);
        const t0 = Date.now();
        let contagem: Contagem = {};
        let erro: string | undefined;
        try {
          if (junto) {
            const [k, kt] = await Promise.all([f({ estado, medidas, nivel }), totem({ estado, medidas, nivel }, { semEquipe: true })]);
            contagem = { ...k, ...Object.fromEntries(Object.entries(kt).map(([x, y]) => [`totem_${x}`, y])) };
          } else contagem = await f({ estado, medidas, nivel });
        } catch (e) {
          erro = (e as Error).stack ?? String(e);
          console.error(erro);
        }
        parar = true;
        await amostra.fim;
        // O worker termina o que ficou (outbox a cada 1 s; conferência do Pix a cada 30 s) antes da conferência.
        await new Promise((ok) => setTimeout(ok, 3_000));
        const c = await conferirConsistencia(db, estado, desde);
        const worker = await medirWorker(db, desde);
        const r: ResultadoDoCenario = {
          cenario: cen,
          nome,
          nivel,
          inicio: desde.toISOString(),
          segundos: Math.round((Date.now() - t0) / 1000),
          rotas: medidas.resumo(),
          contagem,
          verificacoes: c.verificacoes,
          worker,
          conexoes: resumirConexoes(amostra.amostras),
          deadlocks: c.numeros.deadlocksTotal! - Number(antes.d),
          rollbacks: c.numeros.rollbacksTotal! - Number(antes.r),
          ...(erro ? { erro } : {}),
        };
        res.cenarios.push(r);
        gravar();
        const falhas = r.verificacoes.filter((x) => !x.ok);
        const inesperados = r.rotas.reduce((s, x) => s + x.inesperados, 0);
        console.log(`   ${r.segundos}s, ${r.rotas.reduce((s, x) => s + x.total, 0)} requisições, ${inesperados} inesperadas, deadlocks ${r.deadlocks}, consistência ${falhas.length ? "FALHOU: " + falhas.map((x) => x.nome).join("; ") : "ok"}`);
        console.log(`   ${JSON.stringify(contagem)}`);
      }
    }
  } finally {
    res.fim = new Date().toISOString();
    res.maquina.cargaDepois = os.loadavg();
    gravar();
    await db.destroy();
  }
}

await principal();
