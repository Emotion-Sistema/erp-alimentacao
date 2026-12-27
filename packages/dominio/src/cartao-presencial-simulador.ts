/**
 * Provedor de cartão presencial de SIMULAÇÃO (Totem T5, primeira parte; decisão 0066, H80 a H87), para testes,
 * homologação e treino. Faz o papel da adquirente E da maquininha ao lado do totem:
 * - não existe cartão nem número de cartão em lugar nenhum: quem "paga" é o teste (ou, depois, a tela de simulação da
 *   homologação), dizendo ao simulador `aprovar`, `recusar` ou `esgotarTempo`;
 * - a cobrança e o fim dela ficam no banco de dados (cartao_presencial_simulador_*, migrações 0125 e 0161), pela NOSSA
 *   referência, para a consulta funcionar entre processos. O fim é UMA linha por cobrança: cancelar e aprovar ao mesmo
 *   tempo, a primeira gravação vale (H83);
 * - imita o Mercado Pago Point (decisão do responsável de 26/12/2026; H242 a H244): uma cobrança esperando por terminal
 *   (`TerminalOcupado`), o valor na tela da maquininha (o cancelamento não vale), o resultado "a conferir" no aparelho, a
 *   idempotência de 24 horas e o prazo de 30 s a 3 h;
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
  TerminalOcupado,
} from "./cartao-presencial-provedor";
import type { AvisoRecebido, DevolucaoDoProvedor } from "./pix-provedor";
import { assinarCorpoSimulado, motivoDaAssinaturaSimuladaRecusada, segredoDoAmbiente } from "./pix-simulador";
import { mercadoPagoPointDoAmbiente, NOME_DO_MERCADO_PAGO_POINT, type AmbienteDoMercadoPago } from "./cartao-presencial-mercado-pago";
import { consultarDevolucaoNoSimulador, devolucoesDoAviso, devolucoesParaOAviso, devolverNoSimulador, esquemaDevolucoesDoAviso, sorteioDoSimulador } from "./simulador-devolucao";

export const NOME_DO_CARTAO_PRESENCIAL_SIMULADO = "simulador_cartao_presencial";
const ROTULO_DO_SEGREDO = "cartao-presencial-simulador-v1";

type SituacaoFinal = "aprovado" | "recusado" | "cancelado" | "expirado";
type Linha = {
  referencia: string;
  terminal: string;
  valor: number;
  criada_em: Date;
  expira_em: Date;
  vencida: boolean;
  fim: SituacaoFinal | null;
  id_pagamento: string | null;
  em: Date | null;
  no_terminal: boolean;
  a_conferir: boolean;
};

const esquemaDoAviso = z
  .object({
    cobrancas: z
      .array(
        z
          .object({
            referencia: z.string().regex(/^[A-Za-z0-9]{1,35}$/),
            situacao: z.enum(["aprovado", "recusado", "cancelado", "expirado", "conferir"]),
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

/**
 * A situação como o Mercado Pago Point a daria (decisão do responsável de 26/12/2026): `created` e `at_terminal` são
 * "aguardando" (`noTerminal`), `action_required` é "conferir" (acao_no_terminal), `processed` é "aprovado", `failed` é "recusado", `canceled` e
 * `expired`; `refunded` continua "aprovado" (a devolução é acompanhada à parte, pela simulador_devolucao).
 */
function situacaoDaLinha(l: Linha): SituacaoPresencial {
  if (l.fim === "aprovado") return { situacao: "aprovado", pagamento: { idPagamento: l.id_pagamento!, txid: l.referencia, valorCentavos: l.valor, pagoEm: new Date(l.em!) } };
  if (l.fim) return { situacao: l.fim };
  if (l.a_conferir) return { situacao: "conferir", motivo: "acao_no_terminal" };
  return l.vencida ? { situacao: "expirado" } : { situacao: "aguardando", expiraEm: new Date(l.expira_em), noTerminal: l.no_terminal };
}

function mudancaDaLinha(l: Linha): MudancaPresencial {
  const s = situacaoDaLinha(l);
  if (s.situacao === "aguardando") throw new Error("A maquininha simulada não avisa cobrança que ainda espera.");
  return { referencia: l.referencia, em: new Date(l.em ?? Date.now()), ...s };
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

  /**
   * Tudo pelas funções do banco (migração 0161): o papel do totem inicia, consulta e cancela sem ler as tabelas (nota B4 da
   * revisão do PR 458); aprovar, recusar e esgotar o tempo (os controles do teste) são da gestão e do worker.
   */
  private async linha(referencia: string): Promise<Linha | null> {
    return (await sql<Linha>`SELECT * FROM cartao_presencial_simulador_linha(${referencia})`.execute(this.db)).rows[0] ?? null;
  }

  /** Grava o fim, se ainda não tem (a primeira gravação vale; o prazo vencido vira "expirado"). Devolve a linha como ficou. */
  private async terminar(referencia: string, fim: SituacaoFinal): Promise<Linha | null> {
    const id = fim === "aprovado" ? `CPRPAG${sorteioDoSimulador(26)}` : null;
    return (await sql<Linha>`SELECT * FROM cartao_presencial_simulador_terminar(${referencia}, ${fim}, ${id})`.execute(this.db)).rows[0] ?? null;
  }

  async iniciarCobranca(e: InicioPresencial): Promise<SituacaoPresencial> {
    conferirInicioPresencial(e);
    let l: Linha;
    try {
      l = (await sql<Linha>`SELECT * FROM cartao_presencial_simulador_iniciar(${e.referencia}, ${e.terminal}, ${e.valorCentavos}, ${e.validadeSegundos})`.execute(this.db)).rows[0]!;
    } catch (erro) {
      if ((erro as { hint?: string }).hint === "terminal_ocupado") throw new TerminalOcupado();
      throw erro;
    }
    if (l.terminal !== e.terminal || l.valor !== e.valorCentavos) throw new Error("A maquininha simulada recusa: esta referência já foi usada com outro valor ou outro terminal.");
    return situacaoDaLinha(l);
  }

  async consultarCobranca(referencia: string): Promise<SituacaoPresencial | null> {
    const l = (await sql<Linha>`SELECT * FROM cartao_presencial_simulador_consultar(${referencia})`.execute(this.db)).rows[0];
    return l ? situacaoDaLinha(l) : null;
  }

  async cancelarCobranca(referencia: string): Promise<SituacaoPresencial | null> {
    const l = (await sql<Linha>`SELECT * FROM cartao_presencial_simulador_cancelar(${referencia})`.execute(this.db)).rows[0];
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
        if (c.situacao === "conferir") return { referencia: c.referencia, em, situacao: "conferir", motivo: "acao_no_terminal" };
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

  /** O aviso do fim (ou do "a conferir") que já existe, assinado de novo (a adquirente reenvia: aviso repetido). */
  async avisoDe(referencia: string, momento?: number): Promise<AvisoRecebido> {
    const l = await this.linha(referencia);
    if (!l?.fim && !l?.a_conferir) throw new Error("A maquininha simulada não avisa cobrança que ainda espera.");
    return this.assinarAviso([mudancaDaLinha(l)], momento);
  }

  private async marcar(referencia: string, marca: "no_terminal" | "a_conferir" | "prazo_passou"): Promise<Linha> {
    await sql`INSERT INTO cartao_presencial_simulador_marca (referencia, marca) SELECT ${referencia}, ${marca}
      WHERE NOT EXISTS (SELECT 1 FROM cartao_presencial_simulador_fim f WHERE f.referencia = ${referencia}) ON CONFLICT DO NOTHING`.execute(this.db);
    const l = await this.linha(referencia);
    if (!l) throw new Error("A maquininha simulada não conhece esta cobrança.");
    return l;
  }

  /** `at_terminal`: o valor chegou à tela e o cliente começou a pagar (o cancelamento pela API não vale mais, H243). */
  async chegarAoTerminal(referencia: string): Promise<SituacaoPresencial> {
    return situacaoDaLinha(await this.marcar(referencia, "no_terminal"));
  }

  /** `action_required`: o resultado ficou só na tela da maquininha (H242). Devolve o aviso que a adquirente mandaria. */
  async deixarParaConferir(referencia: string): Promise<{ situacao: SituacaoPresencial; aviso: AvisoRecebido }> {
    const l = await this.marcar(referencia, "a_conferir");
    return { situacao: situacaoDaLinha(l), aviso: this.assinarAviso([mudancaDaLinha(l)]) };
  }

  /** Antes de cada teste: as cobranças que esperam neste terminal acabam por tempo ("expirado"); o terminal fica livre. */
  async liberarTerminal(terminal: string): Promise<void> {
    await sql`SELECT x.referencia FROM cartao_presencial_simulador_cobranca c,
      cartao_presencial_simulador_terminar(c.referencia, 'expirado', NULL) x
      WHERE c.terminal = ${terminal} AND NOT EXISTS (SELECT 1 FROM cartao_presencial_simulador_fim f WHERE f.referencia = c.referencia)`.execute(this.db);
  }

  /** O relógio dos testes: o prazo da cobrança passa agora (sem esperar os 30 s mínimos). */
  async passarDoPrazo(referencia: string): Promise<void> {
    await this.marcar(referencia, "prazo_passou");
  }
}

export type CartaoPresencialDoAmbiente = {
  provedor: ProvedorCartaoPresencial | null;
  motivo: "ok" | "nao_configurado" | "simulador_em_producao" | "provedor_desconhecido" | "treino_so_simulador";
};

/**
 * O provedor de cartão presencial deste servidor, pela configuração (ERP_CARTAO_PRESENCIAL_PROVEDOR). Simulador em
 * produção: recusado (o totem fica só com o Pix, H10). `mercado_pago_point`: o adaptador da Mercado Pago Point
 * (cartao-presencial-mercado-pago.ts, H258). Qualquer outro nome deixa o cartão presencial indisponível.
 */
export function provedorCartaoPresencialDoAmbiente(
  db: Banco,
  env: AmbienteDoCartaoPresencial & AmbienteDoMercadoPago = process.env as AmbienteDoCartaoPresencial & AmbienteDoMercadoPago,
): CartaoPresencialDoAmbiente {
  const nome = cartaoPresencialPedido(env);
  if (!nome) return { provedor: null, motivo: "nao_configurado" };
  if (env.ERP_AMBIENTE === "treino" && nome !== "simulador") return { provedor: null, motivo: "treino_so_simulador" };
  if (nome === "simulador") {
    if (!ambientePermiteCartaoPresencialSimulado(env)) return { provedor: null, motivo: "simulador_em_producao" };
    return { provedor: new ProvedorCartaoPresencialSimulado(db, { env }), motivo: "ok" };
  }
  // Mercado Pago Point (H258): só quando declarado; sem a credencial ou o segredo do aviso, ERRO na partida.
  if (nome === NOME_DO_MERCADO_PAGO_POINT) return { provedor: mercadoPagoPointDoAmbiente(db, env), motivo: "ok" };
  return { provedor: null, motivo: "provedor_desconhecido" };
}
