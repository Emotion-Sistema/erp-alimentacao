/**
 * Tempo de rota grátis, sem mapa (E29 parte 4, decisão 0073; ideia nº 23): a conta pura das paradas (sem banco). As leituras
 * do banco e a página do cliente estão em entregas-p4.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { AMOSTRAS_MINIMAS, duracaoDaSaida, MINUTOS_NA_PORTA, MINUTOS_NO_MESMO_BAIRRO, ordemSugerida, preverParadas, tempoQueVale, textoDoTempo } from "../src/entregas-rota-comum";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 24, 20, 0);

describe("o tempo que vale para um bairro (H51)", () => {
  it("o real pelo histórico com amostras suficientes; senão o cadastrado; zero ou nada é 'sem tempo'", () => {
    expect(tempoQueVale(20, { minutos: 17.4, amostras: AMOSTRAS_MINIMAS })).toMatchObject({ minutos: 17, origem: "historico", cadastroMin: 20, historicoMin: 17 });
    expect(tempoQueVale(20, { minutos: 17, amostras: AMOSTRAS_MINIMAS - 1 })).toMatchObject({ minutos: 20, origem: "cadastro", historicoMin: null, amostras: AMOSTRAS_MINIMAS - 1 });
    expect(tempoQueVale(20, null)).toMatchObject({ minutos: 20, origem: "cadastro" });
    expect(tempoQueVale(0, null)).toMatchObject({ minutos: null, origem: "sem_tempo", cadastroMin: null });
    expect(tempoQueVale(null, null)).toMatchObject({ minutos: null, origem: "sem_tempo" });
    // Sem cadastro, mas com histórico: vale o real.
    expect(tempoQueVale(0, { minutos: 9, amostras: 8 })).toMatchObject({ minutos: 9, origem: "historico" });
    // O real nunca vira zero (a conta não promete chegar na hora do Saí).
    expect(tempoQueVale(10, { minutos: 0.2, amostras: 9 }).minutos).toBe(1);
    expect(textoDoTempo(tempoQueVale(20, null))).toBe("20 min (cadastrado)");
    expect(textoDoTempo(tempoQueVale(20, { minutos: 15, amostras: 12 }))).toBe("15 min (real, de 12 entregas)");
    expect(textoDoTempo(tempoQueVale(0, null))).toBe("sem tempo");
  });
});

describe("a previsão de cada parada e a volta (H52)", () => {
  it("bairros diferentes somam o tempo de cada um; o mesmo bairro soma 5 min; a volta é o tempo do último bairro", () => {
    const r = preverParadas(
      [
        { id: 1, bairroId: 10, minutos: 10 },
        { id: 2, bairroId: 10, minutos: 10 },
        { id: 3, bairroId: 20, minutos: 25 },
      ],
      T0,
      T0,
    );
    expect(r.paradas.map((p) => (p.previstaEm! - T0) / MIN)).toEqual([10, 10 + MINUTOS_NO_MESMO_BAIRRO, 10 + MINUTOS_NO_MESMO_BAIRRO + 25]);
    expect((r.voltaEm! - T0) / MIN).toBe(10 + MINUTOS_NO_MESMO_BAIRRO + 25 + 25);
    expect(duracaoDaSaida([{ id: 1, bairroId: 10, minutos: 10 }])).toBe(20);
  });

  it("bairro sem tempo: a parada e as depois dela ficam sem previsão, e a volta também; as antes continuam", () => {
    const r = preverParadas(
      [
        { id: 1, bairroId: 10, minutos: 10 },
        { id: 2, bairroId: 30, minutos: null },
        { id: 3, bairroId: 20, minutos: 25 },
      ],
      T0,
      T0,
    );
    expect(r.paradas.map((p) => p.previstaEm)).toEqual([T0 + 10 * MIN, null, null]);
    expect(r.voltaEm).toBeNull();
    // Só o último sem tempo: a volta fica sem previsão.
    expect(preverParadas([{ id: 1, bairroId: 10, minutos: 10 }, { id: 2, bairroId: 30, minutos: null }], T0, T0).voltaEm).toBeNull();
    // Duas paradas no mesmo bairro sem tempo: a 2ª também sem previsão (não há de onde contar).
    expect(preverParadas([{ id: 1, bairroId: 30, minutos: null }, { id: 2, bairroId: 30, minutos: null }], T0, T0).paradas.map((p) => p.previstaEm)).toEqual([null, null]);
  });

  it("parada terminada vale a hora do fim; Cheguei conta a porta; atrasado numa parada, as seguintes contam de agora; tirada e cancelada não contam", () => {
    const agora = T0 + 30 * MIN;
    const r = preverParadas(
      [
        { id: 1, bairroId: 10, minutos: 10, terminouEm: T0 + 12 * MIN },
        { id: 2, bairroId: 20, minutos: 10, fora: true },
        { id: 3, bairroId: 30, minutos: 10 },
        { id: 4, bairroId: 40, minutos: 15 },
      ],
      T0,
      agora,
    );
    // A 3ª: do fim da 1ª (a tirada não tem caminho) + 10 = 22 min, já passou (atrasado): a 4ª conta de agora.
    expect(r.paradas.map((p) => p.previstaEm)).toEqual([T0 + 12 * MIN, null, T0 + 22 * MIN, agora + 15 * MIN]);
    expect(r.paradas.map((p) => p.terminou)).toEqual([true, true, false, false]);
    expect(r.voltaEm).toBe(agora + 30 * MIN);
    const c = preverParadas([{ id: 1, bairroId: 10, minutos: 10, chegueiEm: T0 + 8 * MIN }, { id: 2, bairroId: 20, minutos: 10 }], T0, T0 + 8 * MIN);
    expect(c.paradas.map((p) => p.previstaEm)).toEqual([T0 + 8 * MIN, T0 + (8 + MINUTOS_NA_PORTA + 10) * MIN]);
  });

  it("antes do Saí, a conta conta de agora (as durações)", () => {
    expect(preverParadas([{ id: 1, bairroId: 10, minutos: 7 }], null, T0).paradas[0]!.previstaEm).toBe(T0 + 7 * MIN);
  });
});

describe("a ordem sugerida (H50)", () => {
  it("o bairro mais perto primeiro, o mesmo bairro junto, os sem tempo no fim; no empate, a ordem de chegada", () => {
    const paradas = [
      { id: 5, bairroId: 3, bairro: "Longe", minutos: 30 },
      { id: 1, bairroId: 9, bairro: "Sem tempo", minutos: null },
      { id: 2, bairroId: 1, bairro: "Centro", minutos: 10 },
      { id: 7, bairroId: 3, bairro: "Longe", minutos: 30 },
      { id: 3, bairroId: 2, bairro: "Meio", minutos: 20 },
      { id: 4, bairroId: 1, bairro: "Centro", minutos: 10 },
    ];
    expect(ordemSugerida(paradas)).toEqual([2, 4, 3, 5, 7, 1]);
    // A soma das esperas é a menor nessa ordem (comparada à ordem de chegada).
    const soma = (ids: number[]) =>
      preverParadas(ids.map((id) => paradas.find((p) => p.id === id)!).filter((p) => p.minutos !== null), 0, 0).paradas.reduce((a, p) => a + (p.previstaEm ?? 0), 0);
    expect(soma(ordemSugerida(paradas))).toBeLessThan(soma([5, 2, 7, 3, 4]));
  });
});
