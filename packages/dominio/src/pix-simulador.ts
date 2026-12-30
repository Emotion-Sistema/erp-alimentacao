/**
 * Provedor Pix de SIMULAÇÃO (E19; decisão 0043), para testes e homologação. Faz o papel do banco:
 * - o "copia e cola" é claramente de mentira ("PIX SIMULADO - NAO PAGUE ..."): não segue o formato do
 *   Banco Central e nenhum aplicativo de banco o aceita;
 * - guarda as cobranças e os pagamentos simulados no banco de dados (tabelas pix_simulador_*), para a
 *   consulta do worker funcionar entre processos;
 * - assina os avisos com HMAC-SHA256 (hora + corpo); o segredo vem do cofre da homologação (derivado da
 *   ERP_CHAVE_SEGREDOS, nunca escrito no Git) ou, no desenvolvimento e nos testes, é de mentira.
 * NUNCA liga em produção: o construtor recusa (ambientePermiteSimulador) e provedorPixDoAmbiente nem tenta.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { reais } from "./caixa-comum";
import {
  ambientePermiteSimulador,
  PROVEDORES_PIX_CONHECIDOS,
  provedorPedido,
  type Ambiente,
  type AvisoConferido,
  type AvisoRecebido,
  type DevolucaoDoProvedor,
  type PagamentoDoProvedor,
  type ProvedorPix,
  type SituacaoNoProvedor,
} from "./pix-provedor";
import { consultarDevolucaoNoSimulador, devolucoesDoAviso, devolucoesParaOAviso, devolverNoSimulador, esquemaDevolucoesDoAviso, sorteioDoSimulador } from "./simulador-devolucao";

/** Diferença máxima entre a hora do aviso e o relógio do servidor (aviso velho reenviado é recusado). */
export const SIMULADOR_TOLERANCIA_SEGUNDOS = 300;
const CABECALHO_MOMENTO = "x-simulacao-momento";
const CABECALHO_ASSINATURA = "x-simulacao-assinatura";

const sorteio = sorteioDoSimulador;

/**
 * Segredo do HMAC: derivado da chave do cofre (obrigatória na homologação). Só nos testes automáticos e no
 * `pnpm dev` (máquina local, nada exposto) há um segredo fixo de mentira.
 */
export function segredoDoAmbiente(env: Ambiente, rotulo = "pix-simulador-v1"): string {
  // Um segredo só do simulador (a loja pública não recebe a chave do cofre; decisão 0057). Na falta, o da chave do cofre.
  // O cartão simulado (decisão 0058) usa o mesmo segredo com outro rótulo: as assinaturas de um nunca valem no outro.
  if (env.ERP_PIX_SIMULADOR_SEGREDO) {
    if (env.ERP_PIX_SIMULADOR_SEGREDO.length < 32) throw new Error("Simulador Pix: ERP_PIX_SIMULADOR_SEGREDO curto demais.");
    return createHmac("sha256", env.ERP_PIX_SIMULADOR_SEGREDO).update(rotulo).digest("hex");
  }
  if (env.ERP_CHAVE_SEGREDOS) return createHmac("sha256", Buffer.from(env.ERP_CHAVE_SEGREDOS, "base64")).update(rotulo).digest("hex");
  if (env.ERP_AMBIENTE === "desenvolvimento" || (env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined)) return rotulo === "pix-simulador-v1" ? "segredo-de-mentira-do-simulador-pix-so-desenvolvimento" : `segredo-de-mentira-${rotulo}-so-desenvolvimento`;
  throw new Error("Simulador Pix sem segredo: ERP_CHAVE_SEGREDOS não configurada.");
}

const esquemaDoAviso = z
  .object({
    pagamentos: z
      .array(
        z
          .object({
            pagamento: z.string().regex(/^[A-Za-z0-9]{1,64}$/),
            txid: z.string().regex(/^[A-Za-z0-9]{1,35}$/).nullable(),
            centavos: z.number().int().min(1).max(100_000_000),
            em: z.iso.datetime({ offset: true }),
          })
          .strict(),
      )
      .max(20),
    // Devoluções (E27 parte 2, decisão 0058): o aviso pode trazer só devoluções.
    devolucoes: esquemaDevolucoesDoAviso.optional(),
  })
  .strict()
  .refine((a) => a.pagamentos.length + (a.devolucoes?.length ?? 0) > 0);

/**
 * Só a assinatura (hora + corpo) de um aviso simulado: comum ao Pix, ao cartão online e ao cartão presencial (cada um com
 * o seu segredo). Nula: a assinatura confere e a hora está dentro da tolerância; senão, o motivo da recusa.
 */
export function motivoDaAssinaturaSimuladaRecusada(segredo: string, aviso: AvisoRecebido): "sem_assinatura" | "assinatura_invalida" | "aviso_fora_da_hora" | null {
  const cab = Object.fromEntries(Object.entries(aviso.cabecalhos).map(([k, v]) => [k.toLowerCase(), v]));
  const momento = cab[CABECALHO_MOMENTO] ?? "";
  const assinatura = cab[CABECALHO_ASSINATURA] ?? "";
  if (!/^[0-9]{1,12}$/.test(momento) || !/^[0-9a-f]{64}$/.test(assinatura)) return "sem_assinatura";
  const esperada = createHmac("sha256", segredo).update(`${momento}.${aviso.corpo}`).digest();
  if (!timingSafeEqual(esperada, Buffer.from(assinatura, "hex"))) return "assinatura_invalida";
  if (Math.abs(Date.now() / 1000 - Number(momento)) > SIMULADOR_TOLERANCIA_SEGUNDOS) return "aviso_fora_da_hora";
  return null;
}

/** Assina um corpo de aviso simulado (o que o "banco" ou a operadora mandaria), com a hora `momento` (segundos). */
export function assinarCorpoSimulado(segredo: string, corpo: string, momento: number): AvisoRecebido {
  const assinatura = createHmac("sha256", segredo).update(`${momento}.${corpo}`).digest("hex");
  return { corpo, cabecalhos: { "content-type": "application/json", [CABECALHO_MOMENTO]: String(momento), [CABECALHO_ASSINATURA]: assinatura } };
}

/** Confere a assinatura (hora + corpo) e o corpo de um aviso simulado (Pix e cartão; cada um com o seu segredo). */
export function conferirAvisoSimulado(segredo: string, aviso: AvisoRecebido): AvisoConferido {
  const recusa = motivoDaAssinaturaSimuladaRecusada(segredo, aviso);
  if (recusa) return { autentico: false, motivo: recusa };
  let dados: z.infer<typeof esquemaDoAviso>;
  try {
    dados = esquemaDoAviso.parse(JSON.parse(aviso.corpo));
  } catch {
    return { autentico: false, motivo: "corpo_invalido" };
  }
  return {
    autentico: true,
    pagamentos: dados.pagamentos.map((p) => ({ idPagamento: p.pagamento, txid: p.txid, valorCentavos: p.centavos, pagoEm: new Date(p.em) })),
    devolucoes: devolucoesDoAviso(dados.devolucoes ?? []),
  };
}

/** Monta e assina um aviso simulado (o que o "banco" mandaria). */
export function assinarAvisoSimulado(segredo: string, pagamentos: PagamentoDoProvedor[], momento: number, devolucoes: DevolucaoDoProvedor[] = []): AvisoRecebido {
  const corpo = JSON.stringify({
    pagamentos: pagamentos.map((p) => ({ pagamento: p.idPagamento, txid: p.txid, centavos: p.valorCentavos, em: p.pagoEm.toISOString() })),
    ...(devolucoes.length ? { devolucoes: devolucoesParaOAviso(devolucoes) } : {}),
  });
  return assinarCorpoSimulado(segredo, corpo, momento);
}

export class ProvedorPixSimulado implements ProvedorPix {
  readonly nome = "simulador";
  readonly simulacao = true;
  private readonly env: Ambiente;
  private readonly segredoDado: string | undefined;

  constructor(
    private readonly db: Banco,
    opcoes: { segredo?: string; env?: Ambiente } = {},
  ) {
    this.env = opcoes.env ?? (process.env as Ambiente);
    if (!ambientePermiteSimulador(this.env)) throw new Error("O provedor Pix de simulação nunca liga em produção.");
    this.segredoDado = opcoes.segredo;
  }

  /** Só quem assina ou confere aviso precisa do segredo (o worker só consulta e não recebe a chave do cofre). */
  private get segredo(): string {
    return this.segredoDado ?? segredoDoAmbiente(this.env);
  }

  async criarCobranca(e: { valorCentavos: number; validadeSegundos: number; descricao: string }) {
    const txid = `SIMULADO${sorteio(24)}`;
    const r = await sql<{ expira_em: Date }>`
      INSERT INTO pix_simulador_cobranca (txid, valor_centavos, expira_em)
      VALUES (${txid}, ${e.valorCentavos}, clock_timestamp() + make_interval(secs => ${e.validadeSegundos}))
      RETURNING expira_em`.execute(this.db);
    return {
      txid,
      // Não segue o formato do Banco Central (não começa por "000201"): nenhum aplicativo de banco aceita.
      copiaECola: `PIX SIMULADO - NAO PAGUE - TESTE SEM VALOR - ${reais(e.valorCentavos)} - ${txid}`,
      expiraEm: r.rows[0]!.expira_em,
    };
  }

  async consultarCobranca(txid: string): Promise<SituacaoNoProvedor | null> {
    const c = (
      await sql<{ vencida: boolean; id_pagamento: string | null; valor: number | null; pago_em: Date | null }>`
        SELECT c.expira_em < clock_timestamp() AS vencida, p.id_pagamento, p.valor_centavos AS valor, p.pago_em
        FROM pix_simulador_cobranca c LEFT JOIN pix_simulador_pagamento p ON p.txid = c.txid WHERE c.txid = ${txid}`.execute(this.db)
    ).rows[0];
    if (!c) return null;
    if (c.id_pagamento) return { situacao: "paga", pagamento: { idPagamento: c.id_pagamento, txid, valorCentavos: c.valor!, pagoEm: c.pago_em! } };
    return c.vencida ? { situacao: "expirada" } : { situacao: "ativa" };
  }

  async conferirAviso(aviso: AvisoRecebido): Promise<AvisoConferido> {
    return conferirAvisoSimulado(this.segredo, aviso);
  }

  /** Monta e assina um aviso (o que o "banco" mandaria). Nos testes, serve para avisos de qualquer tipo. */
  assinarAviso(pagamentos: PagamentoDoProvedor[], momento = Math.floor(Date.now() / 1000), devolucoes: DevolucaoDoProvedor[] = []): AvisoRecebido {
    return assinarAvisoSimulado(this.segredo, pagamentos, momento, devolucoes);
  }

  /**
   * O cliente "paga" a cobrança no banco simulado. O banco paga uma vez só (pagar de novo devolve o mesmo
   * pagamento) e recusa cobrança vencida. `valorCentavos` diferente existe só para testar o alerta.
   */
  async pagar(txid: string, opcoes: { valorCentavos?: number } = {}): Promise<{ pagamento: PagamentoDoProvedor; aviso: AvisoRecebido }> {
    const pagamento = await this.pagarNoBanco(txid, opcoes);
    return { pagamento, aviso: this.assinarAviso([pagamento]) };
  }

  /**
   * Só o pagamento no banco simulado, sem montar o aviso (sem o segredo): o "Simular pagamento" da loja pública (Portão 3,
   * M2). Quem confirma o pedido é a consulta do worker, como num aviso perdido; a loja não assina nem trata aviso.
   */
  async pagarNoBanco(txid: string, opcoes: { valorCentavos?: number } = {}): Promise<PagamentoDoProvedor> {
    return this.db.transaction().execute(async (trx) => {
      const c = (
        await sql<{ valor: number; vencida: boolean }>`SELECT valor_centavos AS valor, expira_em < clock_timestamp() AS vencida FROM pix_simulador_cobranca WHERE txid = ${txid} FOR UPDATE`.execute(trx)
      ).rows[0];
      if (!c) throw new Error("O banco simulado não conhece esta cobrança.");
      const ja = (await sql<{ id_pagamento: string; valor: number; pago_em: Date }>`SELECT id_pagamento, valor_centavos AS valor, pago_em FROM pix_simulador_pagamento WHERE txid = ${txid}`.execute(trx)).rows[0];
      if (ja) return { idPagamento: ja.id_pagamento, txid, valorCentavos: ja.valor, pagoEm: ja.pago_em };
      if (c.vencida) throw new Error("O banco simulado recusa: o tempo deste Pix acabou.");
      const r = await sql<{ id_pagamento: string; pago_em: Date }>`
        INSERT INTO pix_simulador_pagamento (id_pagamento, txid, valor_centavos) VALUES (${`SIMPAG${sorteio(26)}`}, ${txid}, ${opcoes.valorCentavos ?? c.valor})
        RETURNING id_pagamento, pago_em`.execute(trx);
      return { idPagamento: r.rows[0]!.id_pagamento, txid, valorCentavos: opcoes.valorCentavos ?? c.valor, pagoEm: r.rows[0]!.pago_em };
    });
  }

  /** Devolução (E27 parte 2): o banco simulado devolve até o valor pago, uma vez por chave. */
  devolver(e: { idPagamento: string; valorCentavos: number; chave: string }): Promise<DevolucaoDoProvedor> {
    return devolverNoSimulador(this.db, this.nome, e, async (trx, id) => {
      const p = (await sql<{ valor: number }>`SELECT valor_centavos AS valor FROM pix_simulador_pagamento WHERE id_pagamento = ${id}`.execute(trx)).rows[0];
      return p?.valor ?? null;
    });
  }

  consultarDevolucao(chave: string): Promise<DevolucaoDoProvedor | null> {
    return consultarDevolucaoNoSimulador(this.db, this.nome, chave);
  }
}

/** Resultado da configuração: o provedor ligado (ou nenhum) e por quê. */
export type PixDoAmbiente = { provedor: ProvedorPix | null; motivo: "ok" | "nao_configurado" | "simulador_em_producao" | "provedor_desconhecido" | "treino_so_simulador" };

/**
 * O provedor que este servidor usa, pela configuração (ERP_PIX_PROVEDOR). Simulador em produção: recusado,
 * e o Pix integrado fica indisponível (o caixa usa o Pix manual). Os adaptadores de banco real entram na
 * parte 2; até lá, qualquer outro nome também deixa o Pix integrado indisponível.
 */
export function provedorPixDoAmbiente(db: Banco, env: Ambiente = process.env as Ambiente): PixDoAmbiente {
  const nome = provedorPedido(env);
  if (!nome) return { provedor: null, motivo: "nao_configurado" };
  // Ambiente de treino (E24, decisão 0050): só o simulador, nunca um banco de verdade, mesmo que a configuração peça.
  if (env.ERP_AMBIENTE === "treino" && nome !== "simulador") return { provedor: null, motivo: "treino_so_simulador" };
  // Só um provedor da lista que o sistema conhece liga (revisão do PR 719, N1): o adaptador novo entra em PROVEDORES_PIX_CONHECIDOS
  // (a conferência do worker usa a lista para reconhecer o Pix de um provedor trocado). Fora dela, nunca liga.
  if (!PROVEDORES_PIX_CONHECIDOS.includes(nome)) return { provedor: null, motivo: "provedor_desconhecido" };
  if (nome === "simulador") {
    if (!ambientePermiteSimulador(env)) return { provedor: null, motivo: "simulador_em_producao" };
    return { provedor: new ProvedorPixSimulado(db, { env }), motivo: "ok" };
  }
  return { provedor: null, motivo: "provedor_desconhecido" };
}
