/**
 * Turno, "Aberto agora" e "Cozinha fecha em N min" (E25.2, P4 e P5). Conta pura (sem banco), com a
 * hora da casa (fuso da unidade, America/Sao_Paulo): testada em apps/site/testes/agora.teste.ts.
 * O horário vem da vitrine (cadastro da unidade, com datas especiais como feriado: P4).
 */
import { ALMOCO_PADRAO, AVISO_DA_COZINHA_MINUTOS, CATEGORIA_DO_ALMOCO, INICIO_DA_NOITE, hora, type Turno } from "../conteudo";

/** Um dia do horário da unidade: semana (data nula) ou data especial. `dia`: 1 = segunda ... 7 = domingo. */
export type DiaDoHorario = {
  dia: number;
  data: string | null;
  aberta: boolean;
  abre: string | null;
  ultimoPedido: string | null;
  fecha: string | null;
  motivo: string | null;
};
/** Janela de uma categoria na loja (só os dias que não seguem a unidade). */
export type JanelaDaCategoria = { categoria: string; dia: number; data: string | null; modo: string; inicio: string | null; fim: string | null };

export type Situacao = {
  aberto: boolean;
  turno: Turno;
  /** "Aberto agora · até 23h30" ou "Fechado agora · abre amanhã às 9h". */
  texto: string;
  /** Feriado ou data especial de hoje (P4), se houver. */
  motivoDeHoje: string | null;
  /** Minutos até o último pedido da cozinha, só dentro do aviso (P5). */
  cozinhaFechaEm: number | null;
  /** Hoje tem almoço do dia e a que horas (para "O almoço do dia volta às 11h"). */
  almoco: { inicio: string; fim: string } | null;
};

const NOMES_DOS_DIAS = ["", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

/** "HH:MM" em minutos do dia ("24:00" = 1440). */
export const emMinutos = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};

/** Data ("AAAA-MM-DD"), dia da semana (1 = segunda) e minutos do dia no fuso da casa. */
export function horaLocal(agora: Date, fuso: string): { data: string; dia: number; minutos: number } {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(agora)
      .map((p) => [p.type, p.value]),
  );
  const dia = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(partes.weekday!) + 1;
  return { data: `${partes.year}-${partes.month}-${partes.day}`, dia, minutos: Number(partes.hour) * 60 + Number(partes.minute) };
}

/** Soma dias a uma data "AAAA-MM-DD" (sem fuso: só o calendário). */
function somarDias(data: string, n: number): { data: string; dia: number } {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return { data: d.toISOString().slice(0, 10), dia: ((d.getUTCDay() + 6) % 7) + 1 };
}

/** O horário que vale num dia: a data especial, se houver; senão a semana. */
export function horarioDoDia(lista: readonly DiaDoHorario[], data: string, dia: number): DiaDoHorario | null {
  return lista.find((h) => h.data === data) ?? lista.find((h) => h.data === null && h.dia === dia) ?? null;
}

/** Janela do almoço num dia: a da categoria no sistema; sem horário próprio, a padrão; fechada: nula. */
export function almocoDoDia(janelas: readonly JanelaDaCategoria[], data: string, dia: number): { inicio: string; fim: string } | null {
  const doAlmoco = janelas.filter((j) => j.categoria === CATEGORIA_DO_ALMOCO);
  const j = doAlmoco.find((x) => x.data === data) ?? doAlmoco.find((x) => x.data === null && x.dia === dia);
  if (!j) return ALMOCO_PADRAO;
  if (j.modo === "aberto" && j.inicio && j.fim) return { inicio: j.inicio, fim: j.fim };
  return null;
}

const abertoNoDia = (h: DiaDoHorario | null): h is DiaDoHorario & { abre: string; fecha: string } => !!h && h.aberta && !!h.abre && !!h.fecha;

/** A próxima abertura depois de agora (até 8 dias à frente). */
function proximaAbertura(lista: readonly DiaDoHorario[], data: string, minutos: number): string | null {
  for (let n = 0; n <= 8; n++) {
    const d = somarDias(data, n);
    const h = horarioDoDia(lista, d.data, d.dia);
    if (!abertoNoDia(h)) continue;
    if (n === 0 && emMinutos(h.abre) <= minutos) continue;
    const quando = n === 0 ? "hoje" : n === 1 ? "amanhã" : NOMES_DOS_DIAS[d.dia]!;
    return `abre ${quando} às ${hora(h.abre)}`;
  }
  return null;
}

/** Situação da casa agora: aberta ou fechada, turno, aviso da cozinha e o almoço de hoje. */
export function situacaoAgora(agora: Date, fuso: string, horarios: readonly DiaDoHorario[], janelas: readonly JanelaDaCategoria[]): Situacao {
  const { data, dia, minutos } = horaLocal(agora, fuso);
  const hoje = horarioDoDia(horarios, data, dia);
  const motivoDeHoje = hoje?.data ? hoje.motivo : null;
  const almoco = abertoNoDia(hoje) ? almocoDoDia(janelas, data, dia) : null;
  const aberto = abertoNoDia(hoje) && minutos >= emMinutos(hoje.abre) && minutos < emMinutos(hoje.fecha);
  if (!aberto) {
    const proxima = proximaAbertura(horarios, data, minutos);
    return { aberto: false, turno: "fechado", texto: `Fechado agora${proxima ? ` · ${proxima}` : ""}`, motivoDeHoje, cozinhaFechaEm: null, almoco };
  }
  let turno: Turno;
  if (almoco && minutos >= emMinutos(almoco.inicio) && minutos < emMinutos(almoco.fim)) turno = "almoco";
  else if (minutos >= emMinutos(INICIO_DA_NOITE)) turno = "noite";
  else if (minutos < emMinutos(almoco?.inicio ?? ALMOCO_PADRAO.inicio)) turno = "manha";
  else turno = "tarde";
  const falta = hoje.ultimoPedido ? emMinutos(hoje.ultimoPedido) - minutos : null;
  const cozinhaFechaEm = falta !== null && falta > 0 && falta <= AVISO_DA_COZINHA_MINUTOS ? falta : null;
  return { aberto: true, turno, texto: `Aberto agora · até ${hora(hoje.fecha)}`, motivoDeHoje, cozinhaFechaEm, almoco };
}
