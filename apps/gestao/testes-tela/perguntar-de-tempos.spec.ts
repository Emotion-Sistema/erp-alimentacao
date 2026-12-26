import { expect, test, type Page } from "@playwright/test";
import { entrar } from "./ajudas";

/**
 * O "perguntar de tempos em tempos e apitar" dos quatro avisos da gestão (faxina, item 17): pedido pronto (Retiradas), cliente
 * da mesa chamando (ChamadosDaMesa), a central (CentralDeAvisos) e a saída nova do motoboy (MinhasEntregas).
 *
 * Fotografa, segundo a segundo, quando cada um pergunta (tela à vista, escondida, volta à tela e foco), quando para e o que
 * toca e vibra. O relógio do navegador é parado e andado pelo teste, e as respostas do servidor são de mentira: nada aqui
 * depende da hora nem da velocidade da máquina.
 */
type Tom = { hz: number; ganho: number; de: number; ate: number };
declare global {
  interface Window {
    __tons: Tom[];
    __vibrou: unknown[];
    __escondida: boolean;
    /** Perguntas em andamento: do pedido até a tela terminar de tratar a resposta. */
    __noAr: number;
  }
}

const RETIRADAS = "/api/retiradas";
const MESAS = "/api/pedidos/mesas";
const AVISOS = "/api/avisos";
const TURNO = "/api/eu/turno";
const ENTREGAS = "/api/entregas";

const TURNO_ABERTO = { noTurno: true, turnoAcabou: false, podeContinuar: false, recebeAte: null, turnoAtual: null };
const retirada = (id: number) => ({ id, pedidoId: id, rodadaId: id, rotulo: `Mesa ${id}`, parte: "tudo", locais: ["cozinha"], itens: [{ descricao: "Café", quantidade: 1 }], criadaEm: "2026-12-01T12:00:00Z", paraMim: true, subiu: false, paraQuem: "Teste", pegouQuem: null, pegouEm: null, entrega: false });
const retiradas = (...ids: number[]) => ({ agora: "2026-12-01T12:00:00Z", aguardando: ids.map(retirada), aEntregar: [], podePegar: false });
const mesa = (n: number, sessoes: number[]) => ({ codigo: `m${n}`, nome: `Mesa ${n}`, pedidoId: n, abertoEm: "2026-12-01T12:00:00Z", enviados: 1, esperando: 0, paraConfirmar: sessoes.map((s) => ({ sessaoId: s, rotulo: `Cliente ${s}`, desde: "2026-12-01T12:00:00Z" })) });
const aviso = (id: string, prioridade: "urgente" | "normal" | "informativo") => ({ id, criadoEm: "2026-12-01T12:00:00Z", tipo: "comunicado", texto: "Aviso de teste", prioridade, natureza: "comunicado", autorNome: null, situacao: "novo", vistoEm: null, resolvidoEm: null });
const saida = (id: number) => ({ saidaId: id, criadaEm: "2026-12-01T12:00:00Z", situacao: "recebida", entregas: [], voltaEm: null });
const saidas = (...ids: number[]) => ({ agora: "2026-12-01T12:00:00Z", usuarioId: 1, saidas: ids.map(saida) });

type Resposta = { status?: number; json: unknown };

/** A tela com o relógio parado e o servidor de mentira. `perguntas` guarda o segundo de cada pergunta. */
async function telaParada(page: Page, inicial: Record<string, unknown>) {
  const respostas = new Map<string, Resposta>(Object.entries({ [TURNO]: TURNO_ABERTO, ...inicial }).map(([c, json]) => [c, { json }]));
  const perguntas: Record<string, number[]> = {};
  let segundo = 0;
  // Sai da tela em que a pessoa entrou (ela também pergunta) e começa como uma aba nova, sem nada conhecido.
  await page.goto("/api/saude");
  await page.evaluate(() => sessionStorage.clear());
  await page.addInitScript((caminhos) => {
    window.__noAr = 0;
    const buscar = window.fetch.bind(window);
    // A resposta conta como tratada numa tarefa DEPOIS da leitura: a pergunta seguinte ou o próximo temporizador já começou.
    const tratada = () => {
      const c = new MessageChannel();
      c.port1.onmessage = () => void window.__noAr--;
      c.port2.postMessage(0);
    };
    window.fetch = async (alvo, opcoes) => {
      if (!caminhos.includes(new URL(String(alvo), location.href).pathname)) return buscar(alvo, opcoes);
      window.__noAr++;
      const r = await buscar(alvo, opcoes);
      const ler = r.json.bind(r);
      r.json = () => ler().finally(tratada);
      return r;
    };
    window.__tons = [];
    window.__vibrou = [];
    window.__escondida = false;
    Object.defineProperty(document, "hidden", { get: () => window.__escondida });
    navigator.vibrate = (p) => (window.__vibrou.push(p), true);
    window.AudioContext = class {
      state = "running";
      currentTime = 0;
      destination = {};
      createGain() {
        return { gain: { value: 1 }, connect: (x: unknown) => x };
      }
      createOscillator() {
        const tom = { hz: 0, ganho: 0, de: -1, ate: -1 };
        const osc = {
          frequency: { value: 0 },
          connect(g: { gain: { value: number } }) {
            tom.ganho = g.gain.value;
            return g;
          },
          start(t: number) {
            tom.hz = osc.frequency.value;
            tom.de = t;
          },
          stop(t: number) {
            tom.ate = Math.round(t * 1000) / 1000;
            window.__tons.push(tom);
          },
        };
        return osc;
      }
    } as unknown as typeof AudioContext;
  }, [...respostas.keys()]);
  await page.route(
    (u) => respostas.has(u.pathname),
    async (rota) => {
      const caminho = new URL(rota.request().url()).pathname;
      (perguntas[caminho] ??= []).push(segundo);
      const r = respostas.get(caminho)!;
      await rota.fulfill({ status: r.status ?? 200, json: r.json });
    },
  );
  await page.clock.install({ time: new Date("2026-12-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-01T12:00:10Z"));

  /** Espera a tela terminar de tratar todas as respostas (o relógio está parado: nada novo começa). */
  const assentar = () => page.waitForFunction(() => window.__noAr === 0, undefined, { polling: 5 }).then(() => undefined);
  return {
    perguntas,
    responder: (caminho: string, json: unknown, status = 200) => void respostas.set(caminho, { json, status }),
    abrir: async (caminho: string) => {
      const vezes = (c: string) => (perguntas[c] ?? []).length;
      const antes = [vezes(AVISOS), vezes(TURNO)];
      await page.goto(caminho);
      await expect.poll(() => vezes(AVISOS)).toBeGreaterThan(antes[0]!);
      await expect.poll(() => vezes(TURNO)).toBeGreaterThan(antes[1]!);
      await assentar();
    },
    passar: async (segundos: number) => {
      for (let i = 0; i < segundos; i++) {
        segundo++;
        await page.clock.runFor(1_000);
        await assentar();
      }
    },
    esconder: (escondida: boolean) =>
      page.evaluate((e) => {
        window.__escondida = e;
        document.dispatchEvent(new Event("visibilitychange"));
      }, escondida).then(assentar),
    foco: () => page.evaluate(() => void window.dispatchEvent(new Event("focus"))).then(assentar),
    ouvir: () =>
      page.evaluate(() => {
        const r = { tons: window.__tons, vibrou: window.__vibrou, sons: window.__sons ?? [], curtas: window.__vibracoes ?? [] };
        window.__tons = [];
        window.__vibrou = [];
        window.__sons = [];
        window.__vibracoes = [];
        return r;
      }),
  };
}

const NADA = { tons: [], vibrou: [], sons: [], curtas: [] };
const DOIS_BIPES: Tom[] = [
  { hz: 660, ganho: 0.18, de: 0, ate: 0.18 },
  { hz: 990, ganho: 0.18, de: 0.22, ate: 0.4 },
];
const BIPE_DA_CENTRAL: Tom = { hz: 880, ganho: 0.15, de: 0, ate: 0.15 };

test.describe("atendente", () => {
  test.beforeEach(async ({ page }) => entrar(page, "atendente"));

  test("cada aviso pergunta no seu tempo: à vista, escondida, ao voltar e no foco", async ({ page }) => {
    const t = await telaParada(page, { [RETIRADAS]: retiradas(), [MESAS]: [], [AVISOS]: [] });
    await t.abrir("/minha-conta");
    await t.passar(31);
    expect(t.perguntas).toEqual({ [RETIRADAS]: [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30], [MESAS]: [0, 4, 8, 12, 16, 20, 24, 28], [AVISOS]: [0, 15, 30], [TURNO]: [0, 15, 30] });

    // Escondida: a volta já marcada acontece; daí em diante, mais devagar. Esconder não pergunta nada.
    for (const l of Object.values(t.perguntas)) l.length = 0;
    await t.esconder(true);
    await t.passar(59);
    expect(t.perguntas).toEqual({ [RETIRADAS]: [33, 43, 53, 63, 73, 83], [MESAS]: [32, 44, 56, 68, 80], [AVISOS]: [45, 75], [TURNO]: [45, 75] });

    // Voltou (segundo 90): os três perguntam na hora. O foco da janela: só a central.
    for (const l of Object.values(t.perguntas)) l.length = 0;
    await t.esconder(false);
    expect(t.perguntas).toEqual({ [RETIRADAS]: [90], [MESAS]: [90], [AVISOS]: [90], [TURNO]: [90] });
    await t.foco();
    expect(t.perguntas).toEqual({ [RETIRADAS]: [90], [MESAS]: [90], [AVISOS]: [90, 90], [TURNO]: [90, 90] });
    expect(await t.ouvir()).toEqual(NADA);
  });

  test("sem permissão, pedido pronto e mesa param; a central só para sem sessão; falha não para nada", async ({ page }) => {
    const t = await telaParada(page, { [RETIRADAS]: retiradas(), [MESAS]: [], [AVISOS]: [] });
    await t.abrir("/minha-conta");
    for (const c of [RETIRADAS, MESAS, AVISOS]) t.responder(c, { mensagem: "Fora do ar." }, 500);
    await t.passar(16);
    expect(t.perguntas).toEqual({ [RETIRADAS]: [0, 3, 6, 9, 12, 15], [MESAS]: [0, 4, 8, 12, 16], [AVISOS]: [0, 15], [TURNO]: [0] });
    for (const c of [RETIRADAS, MESAS, AVISOS]) t.responder(c, { mensagem: "Sem permissão." }, 403);
    await t.passar(30);
    await t.esconder(false);
    expect(t.perguntas).toEqual({ [RETIRADAS]: [0, 3, 6, 9, 12, 15, 18], [MESAS]: [0, 4, 8, 12, 16, 20], [AVISOS]: [0, 15, 30, 45, 46], [TURNO]: [0] });
    t.responder(AVISOS, { mensagem: "Entre de novo." }, 401);
    await t.passar(40);
    await t.foco();
    expect(t.perguntas[AVISOS]).toEqual([0, 15, 30, 45, 46, 60]);
  });

  test("o que toca e vibra em cada aviso, uma vez só, também ao trocar de página", async ({ page }) => {
    const t = await telaParada(page, { [RETIRADAS]: retiradas(1), [MESAS]: [mesa(1, [1])], [AVISOS]: [aviso("a1", "urgente")] });
    // Abrir a aba com tudo esperando: só o pedido pronto apita.
    await t.abrir("/minha-conta");
    expect(await t.ouvir()).toEqual({ ...NADA, tons: DOIS_BIPES, vibrou: [[250, 120, 250]], sons: ["retirada"] });
    await t.passar(16);
    expect(await t.ouvir()).toEqual(NADA);

    t.responder(RETIRADAS, retiradas(1, 2));
    await t.passar(2);
    expect(await t.ouvir()).toEqual({ ...NADA, tons: DOIS_BIPES, vibrou: [[250, 120, 250]], sons: ["retirada"] });
    t.responder(MESAS, [mesa(1, [1, 2])]);
    await t.passar(2);
    expect(await t.ouvir()).toEqual({ ...NADA, vibrou: [150], curtas: [150] });

    // A central: normal, 1 bipe; urgente, 2; informativo, nada.
    t.responder(AVISOS, [aviso("a1", "urgente"), aviso("a2", "normal")]);
    await t.passar(10);
    expect(await t.ouvir()).toEqual({ ...NADA, tons: [BIPE_DA_CENTRAL], vibrou: [200] });
    t.responder(AVISOS, [aviso("a1", "urgente"), aviso("a2", "normal"), aviso("a3", "urgente")]);
    await t.passar(15);
    expect(await t.ouvir()).toEqual({ ...NADA, tons: [BIPE_DA_CENTRAL, { ...BIPE_DA_CENTRAL, de: 0.3, ate: 0.45 }], vibrou: [[200, 100, 200]] });
    t.responder(AVISOS, [aviso("a1", "urgente"), aviso("a2", "normal"), aviso("a3", "urgente"), aviso("a4", "informativo")]);
    await t.passar(15);
    expect(await t.ouvir()).toEqual(NADA);

    // Outra página, na mesma aba: o que já tocou não toca de novo; o que chegou no meio do caminho, sim.
    await t.abrir("/minha-conta");
    expect(await t.ouvir()).toEqual(NADA);
    expect(await page.evaluate(() => ["erp-retiradas-conhecidas", "erp-para-confirmar-conhecidos", "erp-avisos-conhecidos"].map((c) => sessionStorage.getItem(c)))).toEqual([
      "[1,2]",
      '["1@2026-12-01T12:00:00Z","2@2026-12-01T12:00:00Z"]',
      '["a1","a2","a3","a4"]',
    ]);
    t.responder(MESAS, [mesa(1, [1, 2]), mesa(2, [3])]);
    await t.abrir("/minha-conta");
    expect(await t.ouvir()).toEqual({ ...NADA, vibrou: [150], curtas: [150] });
  });
});

test("motoboy: pergunta a cada 5 s (15 s escondida), apita a saída nova e para sem permissão", async ({ page }) => {
  await entrar(page, "motoboy");
  const t = await telaParada(page, { [ENTREGAS]: saidas(), [AVISOS]: [] });
  await t.abrir("/entregas");
  // Ao abrir, a fila de toques sem internet também pergunta (de quem é a sessão, e de novo no fim).
  expect(t.perguntas[ENTREGAS]).toEqual([0, 0, 0]);
  t.perguntas[ENTREGAS]!.length = 1;
  await t.passar(11);
  expect(t.perguntas[ENTREGAS]).toEqual([0, 5, 10]);
  expect(await t.ouvir()).toEqual(NADA);
  await t.esconder(true);
  await t.passar(20);
  expect(t.perguntas[ENTREGAS]).toEqual([0, 5, 10, 15, 30]);
  await t.esconder(false);
  await t.foco();
  expect(t.perguntas[ENTREGAS]).toEqual([0, 5, 10, 15, 30, 31]);

  t.responder(ENTREGAS, saidas(7));
  await t.passar(14);
  expect(t.perguntas[ENTREGAS]).toEqual([0, 5, 10, 15, 30, 31, 45]);
  expect(await t.ouvir()).toEqual({ ...NADA, tons: DOIS_BIPES, vibrou: [[250, 120, 250]], sons: ["saida"] });
  // Sumiu e voltou: quem já foi conhecida não apita de novo (diferente do pedido pronto).
  t.responder(ENTREGAS, saidas());
  await t.passar(5);
  t.responder(ENTREGAS, saidas(7));
  await t.passar(5);
  expect(await t.ouvir()).toEqual(NADA);
  await t.abrir("/entregas");
  expect(await t.ouvir()).toEqual(NADA);
  // Aba nova com a saída esperando: a primeira leitura também avisa.
  await page.evaluate(() => sessionStorage.clear());
  await t.abrir("/entregas");
  expect(await t.ouvir()).toEqual({ ...NADA, tons: DOIS_BIPES, vibrou: [[250, 120, 250]], sons: ["saida"] });

  t.responder(ENTREGAS, { mensagem: "Entre de novo como Motoboy." }, 403);
  t.perguntas[ENTREGAS]!.length = 0;
  await t.passar(20);
  await t.esconder(false);
  expect(t.perguntas[ENTREGAS]).toHaveLength(1);
  await expect(page.getByText("Entre de novo como Motoboy.")).toBeVisible();
});
