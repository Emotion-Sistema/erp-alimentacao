/**
 * Turno, "Aberto agora" e "Cozinha fecha em N min" (E25.2, P4 e P5). Conta pura, hora de Juiz de Fora.
 */
import { describe, expect, it } from "vitest";
import { situacaoAgora, type DiaDoHorario, type JanelaDaCategoria } from "../app/_partes/agora";

const FUSO = "America/Sao_Paulo";
// Semana confirmada (06/12/2026): segunda fechada; ter a qui 10h; sex a dom 9h; fecha 23h30; cozinha até 23h.
const SEMANA: DiaDoHorario[] = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({
  dia,
  data: null,
  aberta: dia !== 1,
  abre: dia === 1 ? null : dia <= 4 ? "10:00" : "09:00",
  ultimoPedido: dia === 1 ? null : "23:00",
  fecha: dia === 1 ? null : "23:30",
  motivo: null,
}));
// 08/12/2026 é terça; horas em Brasília (UTC-3).
const em = (dataHora: string) => new Date(`${dataHora}-03:00`);
const turno = (dataHora: string, horarios = SEMANA, janelas: JanelaDaCategoria[] = []) => situacaoAgora(em(dataHora), FUSO, horarios, janelas);

describe("situação da casa agora", () => {
  it("turnos do dia pelos horários reais", () => {
    expect(turno("2026-12-08T09:30:00").turno).toBe("fechado"); // terça abre às 10h
    expect(turno("2026-12-08T10:00:00").turno).toBe("manha");
    expect(turno("2026-12-08T11:00:00").turno).toBe("almoco");
    expect(turno("2026-12-08T14:59:00").turno).toBe("almoco");
    expect(turno("2026-12-08T15:00:00").turno).toBe("tarde");
    expect(turno("2026-12-08T18:00:00").turno).toBe("noite");
    expect(turno("2026-12-08T23:30:00").turno).toBe("fechado");
    expect(turno("2026-12-07T12:00:00").turno).toBe("fechado"); // segunda
  });

  it("aberto agora e próxima abertura", () => {
    expect(turno("2026-12-08T12:00:00").texto).toBe("Aberto agora · até 23h30");
    expect(turno("2026-12-07T12:00:00").texto).toBe("Fechado agora · abre amanhã às 10h");
    expect(turno("2026-12-08T08:00:00").texto).toBe("Fechado agora · abre hoje às 10h");
    expect(turno("2026-12-06T23:45:00").texto).toBe("Fechado agora · abre terça às 10h"); // domingo à noite
  });

  it("cozinha fecha em N min só nos últimos 40 minutos antes do último pedido", () => {
    expect(turno("2026-12-08T22:19:00").cozinhaFechaEm).toBeNull();
    expect(turno("2026-12-08T22:20:00").cozinhaFechaEm).toBe(40);
    expect(turno("2026-12-08T22:55:00").cozinhaFechaEm).toBe(5);
    expect(turno("2026-12-08T23:10:00").cozinhaFechaEm).toBeNull();
  });

  it("feriado (data especial) troca o dia da semana", () => {
    const feriado: DiaDoHorario = { dia: 2, data: "2026-12-08", aberta: false, abre: null, ultimoPedido: null, fecha: null, motivo: "Feriado municipal" };
    const s = turno("2026-12-08T12:00:00", [...SEMANA, feriado]);
    expect(s.aberto).toBe(false);
    expect(s.motivoDeHoje).toBe("Feriado municipal");
    expect(s.texto).toBe("Fechado agora · abre amanhã às 10h");
  });

  it("o almoço segue o horário da categoria no sistema; fechado nesse dia, não há turno do almoço", () => {
    const almocoAte14: JanelaDaCategoria = { categoria: "almoco", dia: 2, data: null, modo: "aberto", inicio: "11:30", fim: "14:00" };
    expect(turno("2026-12-08T11:15:00", SEMANA, [almocoAte14]).turno).toBe("manha");
    expect(turno("2026-12-08T13:59:00", SEMANA, [almocoAte14]).turno).toBe("almoco");
    expect(turno("2026-12-08T14:00:00", SEMANA, [almocoAte14]).turno).toBe("tarde");
    const semAlmoco: JanelaDaCategoria = { categoria: "almoco", dia: 2, data: null, modo: "fechado", inicio: null, fim: null };
    const s = turno("2026-12-08T12:00:00", SEMANA, [semAlmoco]);
    expect(s.turno).toBe("tarde");
    expect(s.almoco).toBeNull();
  });
});
