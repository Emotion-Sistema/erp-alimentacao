/** As regras do temporizador do worker, com o relógio do teste (nada espera tempo de verdade). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { criarTemporizadores } from "../src/temporizador";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Uma tarefa que só termina quando o teste manda. */
function tarefa() {
  const abertas: { terminar: () => void; falhar: (e: unknown) => void }[] = [];
  const fazer = vi.fn(() => new Promise<void>((terminar, falhar) => abertas.push({ terminar, falhar })));
  return { fazer, abertas };
}
const passar = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("roda ao subir só quem pede, e depois a cada intervalo", async () => {
  const t = criarTemporizadores(() => undefined);
  const jaDeCara = vi.fn(async () => undefined);
  const soDepois = vi.fn(async () => undefined);
  t.repetir({ aCadaMs: 1000, aoSubir: true, aoFalhar: "x", fazer: jaDeCara });
  t.repetir({ aCadaMs: 1000, aoSubir: false, aoFalhar: "x", fazer: soDepois });
  expect([jaDeCara.mock.calls.length, soDepois.mock.calls.length]).toEqual([1, 0]);
  await passar(3000);
  expect([jaDeCara.mock.calls.length, soDepois.mock.calls.length]).toEqual([4, 3]);
});

it("nunca duas voltas juntas: enquanto a anterior não acaba, pula a vez; a demora de uma não segura as outras", async () => {
  const t = criarTemporizadores(() => undefined);
  const lenta = tarefa();
  const outra = vi.fn(async () => undefined);
  t.repetir({ aCadaMs: 1000, aoSubir: true, aoFalhar: "x", fazer: lenta.fazer });
  t.repetir({ aCadaMs: 1000, aoSubir: true, aoFalhar: "x", fazer: outra });
  await passar(5000);
  expect(lenta.fazer).toHaveBeenCalledTimes(1);
  expect(outra).toHaveBeenCalledTimes(6);
  lenta.abertas[0]!.terminar();
  // Não recupera as voltas puladas: só a próxima.
  await passar(999);
  expect(lenta.fazer).toHaveBeenCalledTimes(1);
  await passar(1);
  expect(lenta.fazer).toHaveBeenCalledTimes(2);
});

it("o mesmo erro vai ao log uma vez por minuto; outro erro, na hora; e a tarefa continua", async () => {
  const log = vi.fn();
  const t = criarTemporizadores(log);
  let erro = "banco fora";
  const fazer = vi.fn(async () => Promise.reject(new Error(erro)));
  t.repetir({ aCadaMs: 1000, aoSubir: true, aoFalhar: "falha na tarefa", fazer });
  await passar(60_000);
  expect(log.mock.calls).toEqual([["erro", "falha na tarefa", { erro: "banco fora" }]]);
  await passar(1000);
  expect(log).toHaveBeenCalledTimes(2);
  erro = "outro erro";
  await passar(1000);
  expect(log).toHaveBeenLastCalledWith("erro", "falha na tarefa", { erro: "outro erro" });
  expect(log).toHaveBeenCalledTimes(3);
  expect(fazer).toHaveBeenCalledTimes(63);
});

it("com todoErro, todo erro vai ao log; o erro antes da primeira espera e o que não é Error também não derrubam", async () => {
  const log = vi.fn();
  const t = criarTemporizadores(log);
  t.repetir({
    aCadaMs: 1000,
    aoSubir: true,
    aoFalhar: "falha",
    todoErro: true,
    fazer: () => {
      throw "sem Error";
    },
  });
  await passar(2000);
  expect(log.mock.calls).toEqual(Array(3).fill(["erro", "falha", { erro: "sem Error" }]));
});

it("encerrar: nenhuma volta nova, e espera as que estão em andamento (também a que termina com erro)", async () => {
  const log = vi.fn();
  const t = criarTemporizadores(log);
  const [a, b] = [tarefa(), tarefa()];
  const rapida = vi.fn(async () => undefined);
  t.repetir({ aCadaMs: 1000, aoSubir: true, aoFalhar: "falha a", fazer: a.fazer });
  t.repetir({ aCadaMs: 1000, aoSubir: true, aoFalhar: "falha b", fazer: b.fazer });
  t.repetir({ aCadaMs: 1000, aoSubir: true, aoFalhar: "x", fazer: rapida });
  await passar(1000);
  let acabou = false;
  const fim = t.encerrar().then(() => (acabou = true));
  await passar(10_000);
  expect(acabou).toBe(false);
  a.abertas[0]!.terminar();
  await passar(0);
  expect(acabou).toBe(false);
  b.abertas[0]!.falhar(new Error("no fim"));
  await fim;
  expect(log.mock.calls).toEqual([["erro", "falha b", { erro: "no fim" }]]);
  await passar(10_000);
  expect([a.fazer.mock.calls.length, b.fazer.mock.calls.length, rapida.mock.calls.length]).toEqual([1, 1, 2]);
});
