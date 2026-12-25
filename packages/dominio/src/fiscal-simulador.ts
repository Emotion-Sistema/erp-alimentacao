/**
 * Emissor fiscal de SIMULAÇÃO (E20 parte 1; decisão 0048), para testes e homologação. Faz o papel do provedor:
 * - as notas são claramente de mentira (chave "SIMULADA-...", protocolo "SIMPROT...", XML com "SEM VALOR FISCAL"),
 *   fora de qualquer formato oficial;
 * - guarda o "lado do provedor" no banco (tabelas fiscal_simulador_*), para a consulta funcionar entre processos;
 * - idempotente pela referência, como a porta exige: emitir de novo uma referência autorizada devolve a mesma nota
 *   (resposta repetida); o índice único do lado dele garante uma autorização só por referência;
 * - consegue simular, por referência (ou para a próxima nota qualquer), os casos do roteiro: rejeitar (com código e
 *   motivo), ficar sem resposta (tendo recebido e autorizado, ou sem ter recebido), demorar, responder em dobro, entrar
 *   em contingência e recusar o cancelamento. O padrão é autorizar.
 * NUNCA liga em produção: o construtor recusa (ambientePermiteEmissorSimulado) e emissorFiscalDoAmbiente nem tenta.
 * Nenhum certificado, CSC ou credencial: não fala com ninguém de fora.
 */
import { randomBytes } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { ambientePermiteEmissorSimulado, descontoDaNotaIncoerente, emissorPedido, type AmbienteFiscal, type EmissorFiscal, type NotaParaEmitir, type RespostaDoCancelamento, type RespostaDoEmissor } from "./fiscal-emissor";

export const CENARIOS_DO_SIMULADOR_FISCAL = ["rejeitar", "sem_resposta", "sem_resposta_nao_recebida", "demora", "duplicada", "contingencia", "recusar_cancelamento", "numero_diferente"] as const;
export type CenarioDoSimuladorFiscal = (typeof CENARIOS_DO_SIMULADOR_FISCAL)[number];

/** O provedor simulado "caiu" no meio: a chamada termina sem resposta (o sistema consulta antes de reenviar). */
export class EmissorSemResposta extends Error {
  constructor() {
    super("O emissor simulado não respondeu.");
  }
}

const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
function sorteio(n: number): string {
  let s = "";
  while (s.length < n) for (const b of randomBytes(n * 2)) if (b < 252 && s.length < n) s += LETRAS[b % 36];
  return s;
}
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Série que o simulador usa quando o emissor numera (de mentira; a de verdade vem do dono). */
export const SERIE_DO_SIMULADOR = 900;

type NotaDoSimulador = {
  resultado: "autorizada" | "rejeitada";
  em: Date;
  em_contingencia: boolean;
  serie: number | null;
  numero: number | null;
  chave: string | null;
  protocolo: string | null;
  codigo: string | null;
  motivo: string | null;
};

export class EmissorFiscalSimulado implements EmissorFiscal {
  readonly nome = "simulador";
  readonly simulacao = true;

  constructor(
    private readonly db: Banco,
    opcoes: { env?: AmbienteFiscal } = {},
  ) {
    if (!ambientePermiteEmissorSimulado(opcoes.env ?? (process.env as AmbienteFiscal))) throw new Error("O emissor fiscal de simulação nunca liga em produção.");
  }

  /** Programa o que o simulador faz na próxima chamada desta referência (ou da próxima qualquer, sem referência). */
  async programar(cenario: CenarioDoSimuladorFiscal, opcoes: { referencia?: string | null; parametro?: number } = {}): Promise<void> {
    await sql`INSERT INTO fiscal_simulador_cenario (referencia, cenario, parametro) VALUES (${opcoes.referencia ?? null}, ${cenario}, ${opcoes.parametro ?? 0})`.execute(this.db);
  }

  /** Usa o cenário programado para a referência (antes) ou o geral. Só os cenários da operação. */
  private async cenario(referencia: string, aceitos: readonly CenarioDoSimuladorFiscal[]): Promise<{ cenario: CenarioDoSimuladorFiscal; parametro: number } | null> {
    const r = await sql<{ cenario: CenarioDoSimuladorFiscal; parametro: number }>`
      UPDATE fiscal_simulador_cenario SET usado_em = clock_timestamp()
      WHERE id = (SELECT id FROM fiscal_simulador_cenario
                  WHERE usado_em IS NULL AND (referencia = ${referencia} OR referencia IS NULL) AND cenario = ANY(${[...aceitos]}::text[])
                  ORDER BY referencia NULLS LAST, id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING cenario, parametro`.execute(this.db);
    return r.rows[0] ?? null;
  }

  private async chamada(operacao: string, referencia: string) {
    await sql`INSERT INTO fiscal_simulador_chamada (operacao, referencia) VALUES (${operacao}, ${referencia})`.execute(this.db);
  }

  private async ultima(referencia: string): Promise<NotaDoSimulador | null> {
    return (
      (
        await sql<NotaDoSimulador>`
          SELECT resultado, coalesce(contingencia_ate > clock_timestamp(), false) AS em_contingencia, coalesce(contingencia_ate, em) AS em, serie, numero, chave, protocolo, codigo, motivo
          FROM fiscal_simulador_nota WHERE referencia = ${referencia} ORDER BY (resultado = 'autorizada') DESC, id DESC LIMIT 1`.execute(this.db)
      ).rows[0] ?? null
    );
  }

  private resposta(n: NotaDoSimulador, repetida: boolean): RespostaDoEmissor {
    if (n.resultado === "rejeitada") return { situacao: "rejeitada", codigo: n.codigo!, motivo: n.motivo! };
    if (n.em_contingencia) return { situacao: "contingencia", motivo: "Emissão em contingência simulada (teste): a nota é transmitida depois." };
    return {
      situacao: "autorizada",
      repetida,
      serie: n.serie!,
      numero: n.numero!,
      chave: n.chave!,
      protocolo: n.protocolo!,
      xml: `<simulacao>NOTA SIMULADA - SEM VALOR FISCAL - ${n.chave}</simulacao>`,
      autorizadaEm: new Date(n.em),
    };
  }

  /** Autoriza a referência (uma vez só; a segunda devolve a mesma). Numera como a nota pediu ou com a série dele. */
  private async autorizar(nota: NotaParaEmitir, contingenciaSegundos: number | null, outroNumero = false): Promise<{ nota: NotaDoSimulador; repetida: boolean }> {
    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fiscal_simulador:${nota.referencia}`}))`.execute(trx);
      const ja = (await sql<{ id: number }>`SELECT id FROM fiscal_simulador_nota WHERE referencia = ${nota.referencia} AND resultado = 'autorizada'`.execute(trx)).rows[0];
      if (!ja) {
        const serie = nota.numeracao?.serie ?? SERIE_DO_SIMULADOR;
        const numero =
          (nota.numeracao && outroNumero ? nota.numeracao.numero + 1000 : nota.numeracao?.numero) ??
          (await sql<{ n: number }>`SELECT coalesce(max(numero), 0) + 1 AS n FROM fiscal_simulador_nota WHERE serie = ${serie} AND resultado = 'autorizada'`.execute(trx)).rows[0]!.n;
        await sql`INSERT INTO fiscal_simulador_nota (referencia, resultado, contingencia_ate, serie, numero, chave, protocolo, total_centavos)
          VALUES (${nota.referencia}, 'autorizada', ${contingenciaSegundos === null ? null : sql`clock_timestamp() + make_interval(secs => ${contingenciaSegundos})`},
            ${serie}, ${numero}, ${`SIMULADA-${sorteio(20)}`}, ${`SIMPROT${sorteio(16)}`}, ${nota.totalCentavos})`.execute(trx);
      }
      return { nota: (await this.ultimaNa(trx, nota.referencia))!, repetida: !!ja };
    });
  }

  private async ultimaNa(trx: Banco, referencia: string): Promise<NotaDoSimulador | null> {
    return (
      (
        await sql<NotaDoSimulador>`
          SELECT resultado, coalesce(contingencia_ate > clock_timestamp(), false) AS em_contingencia, coalesce(contingencia_ate, em) AS em, serie, numero, chave, protocolo, codigo, motivo
          FROM fiscal_simulador_nota WHERE referencia = ${referencia} AND resultado = 'autorizada'`.execute(trx)
      ).rows[0] ?? null
    );
  }

  async emitir(nota: NotaParaEmitir): Promise<RespostaDoEmissor> {
    await this.chamada("emitir", nota.referencia);
    // Já autorizada (ou em contingência): o provedor devolve a mesma nota, nunca outra.
    const antes = await this.ultima(nota.referencia);
    if (antes?.resultado === "autorizada") return this.resposta(antes, true);
    // O desconto que não fecha (itens contra a nota): recusada, como um emissor real recusaria (o código é de mentira).
    const incoerente = descontoDaNotaIncoerente(nota);
    if (incoerente) {
      const codigo = "SIMULADO-DESCONTO";
      const motivo = `Rejeição simulada (teste): ${incoerente}.`;
      await sql`INSERT INTO fiscal_simulador_nota (referencia, resultado, codigo, motivo, total_centavos) VALUES (${nota.referencia}, 'rejeitada', ${codigo}, ${motivo}, ${nota.totalCentavos})`.execute(this.db);
      return { situacao: "rejeitada", codigo, motivo };
    }
    const c = await this.cenario(nota.referencia, ["rejeitar", "sem_resposta", "sem_resposta_nao_recebida", "demora", "duplicada", "contingencia", "numero_diferente"]);
    switch (c?.cenario) {
      case "rejeitar": {
        const codigo = "SIMULADO-REJEICAO";
        const motivo = "Rejeição simulada (teste): o emissor recusou esta nota.";
        await sql`INSERT INTO fiscal_simulador_nota (referencia, resultado, codigo, motivo, total_centavos) VALUES (${nota.referencia}, 'rejeitada', ${codigo}, ${motivo}, ${nota.totalCentavos})`.execute(this.db);
        return { situacao: "rejeitada", codigo, motivo };
      }
      case "sem_resposta":
        // Recebeu e autorizou; a resposta se perdeu no caminho.
        await this.autorizar(nota, null);
        throw new EmissorSemResposta();
      case "sem_resposta_nao_recebida":
        // A nota nem chegou ao provedor.
        throw new EmissorSemResposta();
      case "demora": {
        // Processa e demora a responder (acima do limite do sistema, vira "sem resposta" lá).
        const r = await this.autorizar(nota, null);
        await esperar(c.parametro);
        return this.resposta(r.nota, r.repetida);
      }
      case "duplicada": {
        // O pedido chegou duas vezes ao provedor: a segunda resposta é a que volta ("já autorizada").
        await this.autorizar(nota, null);
        const r = await this.autorizar(nota, null);
        return this.resposta(r.nota, r.repetida);
      }
      case "contingencia": {
        const r = await this.autorizar(nota, c.parametro);
        return this.resposta(r.nota, false);
      }
      case "numero_diferente": {
        // Um emissor com defeito: autoriza com outro número, não o que o sistema deu.
        const r = await this.autorizar(nota, null, true);
        return this.resposta(r.nota, r.repetida);
      }
      default: {
        const r = await this.autorizar(nota, null);
        return this.resposta(r.nota, r.repetida);
      }
    }
  }

  async consultar(referencia: string): Promise<RespostaDoEmissor> {
    await this.chamada("consultar", referencia);
    const c = await this.cenario(referencia, ["sem_resposta", "demora"]);
    if (c?.cenario === "sem_resposta") throw new EmissorSemResposta();
    if (c?.cenario === "demora") await esperar(c.parametro);
    const cancelada = (await sql<{ protocolo: string }>`SELECT protocolo FROM fiscal_simulador_cancelamento WHERE referencia = ${referencia}`.execute(this.db)).rows[0];
    if (cancelada) return { situacao: "cancelada", protocolo: cancelada.protocolo };
    const n = await this.ultima(referencia);
    return n ? this.resposta(n, false) : { situacao: "desconhecida" };
  }

  async cancelar(e: { referencia: string; motivo: string }): Promise<RespostaDoCancelamento> {
    await this.chamada("cancelar", e.referencia);
    const c = await this.cenario(e.referencia, ["recusar_cancelamento", "sem_resposta", "sem_resposta_nao_recebida"]);
    if (c?.cenario === "sem_resposta_nao_recebida") throw new EmissorSemResposta();
    if (c?.cenario === "recusar_cancelamento") return { situacao: "recusado", codigo: "SIMULADO-CANCELAMENTO", motivo: "Cancelamento recusado (simulação de teste)." };
    const n = await this.ultima(e.referencia);
    if (n?.resultado !== "autorizada" || n.em_contingencia) return { situacao: "recusado", codigo: "SIMULADO-NAO-AUTORIZADA", motivo: "O emissor simulado não tem esta nota autorizada." };
    // Idempotente: cancelar de novo devolve o mesmo protocolo.
    const r = await sql<{ protocolo: string }>`
      INSERT INTO fiscal_simulador_cancelamento (referencia, protocolo) VALUES (${e.referencia}, ${`SIMCANC${sorteio(16)}`})
      ON CONFLICT (referencia) DO UPDATE SET referencia = EXCLUDED.referencia RETURNING protocolo`.execute(this.db);
    if (c?.cenario === "sem_resposta") throw new EmissorSemResposta();
    return { situacao: "cancelada", protocolo: r.rows[0]!.protocolo };
  }

  /** Para os testes: quantas chamadas e quantas notas autorizadas o provedor simulado tem para a referência. */
  async contar(referencia: string): Promise<{ emitir: number; consultar: number; cancelar: number; autorizadas: number }> {
    const r = (
      await sql<{ emitir: number; consultar: number; cancelar: number; autorizadas: number }>`
        SELECT (SELECT count(*)::int FROM fiscal_simulador_chamada WHERE referencia = ${referencia} AND operacao = 'emitir') AS emitir,
          (SELECT count(*)::int FROM fiscal_simulador_chamada WHERE referencia = ${referencia} AND operacao = 'consultar') AS consultar,
          (SELECT count(*)::int FROM fiscal_simulador_chamada WHERE referencia = ${referencia} AND operacao = 'cancelar') AS cancelar,
          (SELECT count(*)::int FROM fiscal_simulador_nota WHERE referencia = ${referencia} AND resultado = 'autorizada') AS autorizadas`.execute(this.db)
    ).rows[0]!;
    return r;
  }
}

/** Resultado da configuração: o emissor ligado (ou nenhum) e por quê. */
export type EmissorDoAmbiente = { emissor: EmissorFiscal | null; motivo: "ok" | "nao_configurado" | "simulador_em_producao" | "emissor_desconhecido" | "treino_so_simulador" };

/**
 * O emissor que este servidor usa, pela configuração (ERP_FISCAL_PROVEDOR). Simulador em produção: recusado. Os
 * adaptadores de provedor real entram na parte 2; até lá, qualquer outro nome deixa a emissão sem emissor (as notas
 * pedidas ficam pendentes e a tela diz isso).
 */
export function emissorFiscalDoAmbiente(db: Banco, env: AmbienteFiscal = process.env as AmbienteFiscal): EmissorDoAmbiente {
  const nome = emissorPedido(env);
  if (!nome) return { emissor: null, motivo: "nao_configurado" };
  // Ambiente de treino (E24, decisão 0050): nota só no simulador (sem valor fiscal), mesmo que a configuração peça outro.
  if (env.ERP_AMBIENTE === "treino" && nome !== "simulador") return { emissor: null, motivo: "treino_so_simulador" };
  if (nome === "simulador") {
    if (!ambientePermiteEmissorSimulado(env)) return { emissor: null, motivo: "simulador_em_producao" };
    return { emissor: new EmissorFiscalSimulado(db, { env }), motivo: "ok" };
  }
  return { emissor: null, motivo: "emissor_desconhecido" };
}
