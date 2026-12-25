/**
 * Provedor de cartão presencial de SIMULAÇÃO (Totem T5, primeira parte; decisão 0066, H80 a H87), para testes,
 * homologação e treino. Faz o papel da adquirente E da maquininha ao lado do totem:
 * - não existe cartão nem número de cartão em lugar nenhum: quem "paga" é o teste (ou, depois, a tela de simulação da
 *   homologação), dizendo ao simulador `aprovar`, `recusar` ou `esgotarTempo`;
 * - a cobrança e o fim dela ficam no banco de dados (cartao_presencial_simulador_*, migração 0125), pela NOSSA referência,
 *   para a consulta funcionar entre processos. O fim é UMA linha por cobrança: cancelar e aprovar ao mesmo tempo, a
 *   primeira gravação vale (H83);
 * - o aviso é assinado com HMAC-SHA256 (hora + corpo), como o do Pix simulado, com um segredo do mesmo cofre e outro
 *   rótulo: a assinatura de um simulador nunca vale no outro;
 * - devolve pelo mesmo "banco" de devoluções simuladas do Pix e do cartão online (simulador_devolucao), SÓ o valor inteiro
 *   (H84).
 * É determinístico: nada acontece sozinho, salvo o prazo da cobrança (o relógio do banco), e cada controle devolve o aviso
 * assinado que a adquirente mandaria, para o teste entregar quando e quantas vezes quiser (repetido, fora de ordem).
 * NUNCA liga em produção: o construtor recusa (ambientePermiteSimulador) e provedorCartaoPresencialDoAmbiente nem tenta.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import {
  ambientePermiteCartaoPresencialSimulado,
  cartaoPresencialPedido,
  conferirInicioPresencial,
  type AmbienteDoCartaoPresencial,
  type AvisoPresencialConferido,
  type InicioPresencial,
  type MudancaPresencial,
  type ProvedorCartaoPresencial,
  type SituacaoPresencial,
} from "./cartao-presencial-provedor";
import type { AvisoRecebido, DevolucaoDoProvedor } from "./pix-provedor";
import { assinarCorpoSimulado, motivoDaAssinaturaSimuladaRecusada, segredoDoAmbiente } from "./pix-simulador";
import { consultarDevolucaoNoSimulador, devolucoesDoAviso, devolucoesParaOAviso, devolverNoSimulador, esquemaDevolucoesDoAviso, sorteioDoSimulador } from "./simulador-devolucao";

export const NOME_DO_CARTAO_PRESENCIAL_SIMULADO = "simulador_cartao_presencial";
const ROTULO_DO_SEGREDO = "cartao-presencial-simulador-v1";

type Linha = { referencia: string; terminal: string; valor: number; expira_em: Date; vencida: boolean; fim: SituacaoFinal | null; id_pagamento: string | null; em: Date | null };
type SituacaoFinal = "aprovado" | "recusado" | "cancelado" | "expirado";

const esquemaDoAviso = z
  .object({
    cobrancas: z
      .array(
        z
          .object({
            referencia: z.string().regex(/^[A-Za-z0-9]{1,35}$/),
            situacao: z.enum(["aprovado", "recusado", "cancelado", "expirado"]),
            pagamento: z.string().regex(/^[A-Za-z0-9]{1,64}$/).nullable(),
            centavos: z.number().int().min(1).max(100_000_000).nullable(),
            em: z.iso.datetime({ offset: true }),
          })
          .strict()
          // Só a aprovação traz o pagamento (e sempre traz).
          .refine((c) => (c.situacao === "aprovado") === (c.pagamento !== null && c.centavos !== null)),
      )
      .max(20),
    devolucoes: esquemaDevolucoesDoAviso.optional(),
  })
  .strict()
  .refine((a) => a.cobrancas.length + (a.devolucoes?.length ?? 0) > 0);

function situacaoDaLinha(l: Linha): SituacaoPresencial {
  if (l.fim === "aprovado") return { situacao: "aprovado", pagamento: { idPagamento: l.id_pagamento!, txid: l.referencia, valorCentavos: l.valor, pagoEm: l.em! } };
  if (l.fim) return { situacao: l.fim };
  return l.vencida ? { situacao: "expirado" } : { situacao: "aguardando", expiraEm: l.expira_em };
}

function mudancaDaLinha(l: Linha): MudancaPresencial {
  const s = situacaoDaLinha(l);
  if (s.situacao === "aguardando") throw new Error("A maquininha simulada não avisa cobrança que ainda espera.");
  return { referencia: l.referencia, em: l.em!, ...s };
}

export class ProvedorCartaoPresencialSimulado implements ProvedorCartaoPresencial {
  readonly nome = NOME_DO_CARTAO_PRESENCIAL_SIMULADO;
  readonly simulacao = true;
  private readonly env: AmbienteDoCartaoPresencial;
  private readonly segredoDado: string | undefined;

  constructor(
    private readonly db: Banco,
    opcoes: { segredo?: string; env?: AmbienteDoCartaoPresencial } = {},
  ) {
    this.env = opcoes.env ?? (process.env as AmbienteDoCartaoPresencial);
    if (!ambientePermiteCartaoPresencialSimulado(this.env)) throw new Error("O provedor de cartão presencial de simulação nunca liga em produção.");
    this.segredoDado = opcoes.segredo;
  }

  private get segredo(): string {
    return this.segredoDado ?? segredoDoAmbiente(this.env, ROTULO_DO_SEGREDO);
  }

  private async linha(db: Banco, referencia: string): Promise<Linha | null> {
    const r = await sql<Linha>`
      SELECT c.referencia, c.terminal, c.valor_centavos AS valor, c.expira_em, c.expira_em <= clock_timestamp() AS vencida,
             f.situacao AS fim, f.id_pagamento, f.em
      FROM cartao_presencial_simulador_cobranca c LEFT JOIN cartao_presencial_simulador_fim f ON f.referencia = c.referencia
      WHERE c.referencia = ${referencia}`.execute(db);
    return r.rows[0] ?? null;
  }

  /**
   * Grava o fim da cobrança, se ainda não tem (a primeira gravação vale). O prazo vencido vira "expirado" antes de qualquer
   * outro fim: a maquininha não aprova depois do tempo. Devolve a linha como ficou.
   */
  private async terminar(referencia: string, fim: SituacaoFinal): Promise<Linha | null> {
    return this.db.transaction().execute(async (trx) => {
      // A trava da cobrança num comando SÓ DELA, e a leitura do fim no comando seguinte: num "FOR UPDATE" com o fim junto
      // (LEFT JOIN), quem esperou a trava relê só a cobrança e continua vendo o fim de ANTES (sem o que o outro acabou de
      // gravar), e gravaria um segundo fim (achado pelo teste de cancelar e aprovar ao mesmo tempo).
      if (!(await sql`SELECT 1 FROM cartao_presencial_simulador_cobranca WHERE referencia = ${referencia} FOR UPDATE`.execute(trx)).rows.length) return null;
      const l = (await this.linha(trx, referencia))!;
      if (l.fim) return l;
      const final = l.vencida ? "expirado" : fim;
      await sql`INSERT INTO cartao_presencial_simulador_fim (referencia, situacao, id_pagamento)
        VALUES (${referencia}, ${final}, ${final === "aprovado" ? `CPRPAG${sorteioDoSimulador(26)}` : null})`.execute(trx);
      return this.linha(trx, referencia);
    });
  }

  async iniciarCobranca(e: InicioPresencial): Promise<SituacaoPresencial> {
    conferirInicioPresencial(e);
    await sql`INSERT INTO cartao_presencial_simulador_cobranca (referencia, terminal, valor_centavos, expira_em)
      VALUES (${e.referencia}, ${e.terminal}, ${e.valorCentavos}, clock_timestamp() + make_interval(secs => ${e.validadeSegundos}))
      ON CONFLICT (referencia) DO NOTHING`.execute(this.db);
    const l = (await this.linha(this.db, e.referencia))!;
    if (l.terminal !== e.terminal || l.valor !== e.valorCentavos) throw new Error("A maquininha simulada recusa: esta referência já foi usada com outro valor ou outro terminal.");
    return situacaoDaLinha(l);
  }

  async consultarCobranca(referencia: string): Promise<SituacaoPresencial | null> {
    const l = await this.linha(this.db, referencia);
    if (!l) return null;
    // Venceu sem fim gravado: grava "expirado" agora, para nenhuma aprovação atrasada passar por cima.
    if (!l.fim && l.vencida) return situacaoDaLinha((await this.terminar(referencia, "expirado"))!);
    return situacaoDaLinha(l);
  }

  async cancelarCobranca(referencia: string): Promise<SituacaoPresencial | null> {
    const l = await this.terminar(referencia, "cancelado");
    return l ? situacaoDaLinha(l) : null;
  }

  async conferirAviso(aviso: AvisoRecebido): Promise<AvisoPresencialConferido> {
    const recusa = motivoDaAssinaturaSimuladaRecusada(this.segredo, aviso);
    if (recusa) return { autentico: false, motivo: recusa };
    let dados: z.infer<typeof esquemaDoAviso>;
    try {
      dados = esquemaDoAviso.parse(JSON.parse(aviso.corpo));
    } catch {
      return { autentico: false, motivo: "corpo_invalido" };
    }
    return {
      autentico: true,
      cobrancas: dados.cobrancas.map((c): MudancaPresencial => {
        const em = new Date(c.em);
        if (c.situacao === "aprovado") return { referencia: c.referencia, em, situacao: "aprovado", pagamento: { idPagamento: c.pagamento!, txid: c.referencia, valorCentavos: c.centavos!, pagoEm: em } };
        return { referencia: c.referencia, em, situacao: c.situacao };
      }),
      devolucoes: devolucoesDoAviso(dados.devolucoes ?? []),
    };
  }

  /** Devolução: só o valor INTEIRO do pagamento (H84); outro valor é recusado. A mesma chave devolve a mesma devolução. */
  devolver(e: { idPagamento: string; valorCentavos: number; chave: string }): Promise<DevolucaoDoProvedor> {
    return devolverNoSimulador(this.db, this.nome, e, async (trx, id) => {
      const p = (
        await sql<{ valor: number }>`SELECT c.valor_centavos AS valor FROM cartao_presencial_simulador_fim f
          JOIN cartao_presencial_simulador_cobranca c ON c.referencia = f.referencia WHERE f.id_pagamento = ${id}`.execute(trx)
      ).rows[0];
      return p && p.valor === e.valorCentavos ? p.valor : null;
    });
  }

  consultarDevolucao(chave: string): Promise<DevolucaoDoProvedor | null> {
    return consultarDevolucaoNoSimulador(this.db, this.nome, chave);
  }

  // ---- Os controles do teste: o que o cliente faz na maquininha e o que a adquirente manda. ----

  /** Monta e assina um aviso (o que a adquirente mandaria). `momento` em segundos: um aviso velho serve para testar a hora. */
  assinarAviso(cobrancas: MudancaPresencial[], momento = Math.floor(Date.now() / 1000), devolucoes: DevolucaoDoProvedor[] = []): AvisoRecebido {
    const corpo = JSON.stringify({
      cobrancas: cobrancas.map((c) => ({
        referencia: c.referencia,
        situacao: c.situacao,
        pagamento: c.situacao === "aprovado" ? c.pagamento.idPagamento : null,
        centavos: c.situacao === "aprovado" ? c.pagamento.valorCentavos : null,
        em: c.em.toISOString(),
      })),
      ...(devolucoes.length ? { devolucoes: devolucoesParaOAviso(devolucoes) } : {}),
    });
    return assinarCorpoSimulado(this.segredo, corpo, momento);
  }

  /** O fim da cobrança e o aviso dele. O mesmo fim de novo devolve o MESMO resultado (o cliente não paga duas vezes). */
  private async fimComAviso(referencia: string, fim: SituacaoFinal): Promise<{ situacao: SituacaoPresencial; aviso: AvisoRecebido }> {
    const l = await this.terminar(referencia, fim);
    if (!l) throw new Error("A maquininha simulada não conhece esta cobrança.");
    return { situacao: situacaoDaLinha(l), aviso: this.assinarAviso([mudancaDaLinha(l)]) };
  }

  /** O cliente aproxima o cartão e a adquirente aprova. Depois do prazo, do cancelamento ou da recusa, nada é aprovado. */
  aprovar(referencia: string) {
    return this.fimComAviso(referencia, "aprovado");
  }

  /** A adquirente recusa o cartão (nada cobrado). */
  recusar(referencia: string) {
    return this.fimComAviso(referencia, "recusado");
  }

  /** O tempo do cliente na maquininha acaba agora (sem esperar o prazo). */
  esgotarTempo(referencia: string) {
    return this.fimComAviso(referencia, "expirado");
  }

  /** O aviso do fim que já existe, assinado de novo (a adquirente reenvia: aviso repetido). */
  async avisoDe(referencia: string, momento?: number): Promise<AvisoRecebido> {
    const l = await this.linha(this.db, referencia);
    if (!l?.fim) throw new Error("A maquininha simulada não avisa cobrança que ainda espera.");
    return this.assinarAviso([mudancaDaLinha(l)], momento);
  }
}

export type CartaoPresencialDoAmbiente = {
  provedor: ProvedorCartaoPresencial | null;
  motivo: "ok" | "nao_configurado" | "simulador_em_producao" | "provedor_desconhecido" | "treino_so_simulador";
};

/**
 * O provedor de cartão presencial deste servidor, pela configuração (ERP_CARTAO_PRESENCIAL_PROVEDOR). Simulador em
 * produção: recusado (o totem fica só com o Pix, H10). Nenhum adaptador real existe ainda: qualquer outro nome também
 * deixa o cartão presencial indisponível.
 */
export function provedorCartaoPresencialDoAmbiente(db: Banco, env: AmbienteDoCartaoPresencial = process.env as AmbienteDoCartaoPresencial): CartaoPresencialDoAmbiente {
  const nome = cartaoPresencialPedido(env);
  if (!nome) return { provedor: null, motivo: "nao_configurado" };
  if (env.ERP_AMBIENTE === "treino" && nome !== "simulador") return { provedor: null, motivo: "treino_so_simulador" };
  if (nome === "simulador") {
    if (!ambientePermiteCartaoPresencialSimulado(env)) return { provedor: null, motivo: "simulador_em_producao" };
    return { provedor: new ProvedorCartaoPresencialSimulado(db, { env }), motivo: "ok" };
  }
  return { provedor: null, motivo: "provedor_desconhecido" };
}
