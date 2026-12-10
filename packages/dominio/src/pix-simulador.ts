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
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { reais } from "./caixa-comum";
import {
  ambientePermiteSimulador,
  provedorPedido,
  type Ambiente,
  type AvisoConferido,
  type AvisoRecebido,
  type PagamentoDoProvedor,
  type ProvedorPix,
  type SituacaoNoProvedor,
} from "./pix-provedor";

/** Diferença máxima entre a hora do aviso e o relógio do servidor (aviso velho reenviado é recusado). */
export const SIMULADOR_TOLERANCIA_SEGUNDOS = 300;
const CABECALHO_MOMENTO = "x-simulacao-momento";
const CABECALHO_ASSINATURA = "x-simulacao-assinatura";

const LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
function sorteio(n: number): string {
  // 36 símbolos: descarta bytes acima de 251 para não viciar a distribuição.
  let s = "";
  while (s.length < n) for (const b of randomBytes(n * 2)) if (b < 252 && s.length < n) s += LETRAS[b % 36];
  return s;
}

/**
 * Segredo do HMAC: derivado da chave do cofre (obrigatória na homologação). Só nos testes automáticos e no
 * `pnpm dev` (máquina local, nada exposto) há um segredo fixo de mentira.
 */
function segredoDoAmbiente(env: Ambiente): string {
  // Um segredo só do simulador (a loja pública não recebe a chave do cofre; decisão 0057). Na falta, o da chave do cofre.
  if (env.ERP_PIX_SIMULADOR_SEGREDO) {
    if (env.ERP_PIX_SIMULADOR_SEGREDO.length < 32) throw new Error("Simulador Pix: ERP_PIX_SIMULADOR_SEGREDO curto demais.");
    return createHmac("sha256", env.ERP_PIX_SIMULADOR_SEGREDO).update("pix-simulador-v1").digest("hex");
  }
  if (env.ERP_CHAVE_SEGREDOS) return createHmac("sha256", Buffer.from(env.ERP_CHAVE_SEGREDOS, "base64")).update("pix-simulador-v1").digest("hex");
  if (env.ERP_AMBIENTE === "desenvolvimento" || (env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined)) return "segredo-de-mentira-do-simulador-pix-so-desenvolvimento";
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
      .min(1)
      .max(20),
  })
  .strict();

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
    const cab = Object.fromEntries(Object.entries(aviso.cabecalhos).map(([k, v]) => [k.toLowerCase(), v]));
    const momento = cab[CABECALHO_MOMENTO] ?? "";
    const assinatura = cab[CABECALHO_ASSINATURA] ?? "";
    if (!/^[0-9]{1,12}$/.test(momento) || !/^[0-9a-f]{64}$/.test(assinatura)) return { autentico: false, motivo: "sem_assinatura" };
    const esperada = createHmac("sha256", this.segredo).update(`${momento}.${aviso.corpo}`).digest();
    if (!timingSafeEqual(esperada, Buffer.from(assinatura, "hex"))) return { autentico: false, motivo: "assinatura_invalida" };
    if (Math.abs(Date.now() / 1000 - Number(momento)) > SIMULADOR_TOLERANCIA_SEGUNDOS) return { autentico: false, motivo: "aviso_fora_da_hora" };
    let dados: z.infer<typeof esquemaDoAviso>;
    try {
      dados = esquemaDoAviso.parse(JSON.parse(aviso.corpo));
    } catch {
      return { autentico: false, motivo: "corpo_invalido" };
    }
    return { autentico: true, pagamentos: dados.pagamentos.map((p) => ({ idPagamento: p.pagamento, txid: p.txid, valorCentavos: p.centavos, pagoEm: new Date(p.em) })) };
  }

  /** Monta e assina um aviso (o que o "banco" mandaria). Nos testes, serve para avisos de qualquer tipo. */
  assinarAviso(pagamentos: PagamentoDoProvedor[], momento = Math.floor(Date.now() / 1000)): AvisoRecebido {
    const corpo = JSON.stringify({
      pagamentos: pagamentos.map((p) => ({ pagamento: p.idPagamento, txid: p.txid, centavos: p.valorCentavos, em: p.pagoEm.toISOString() })),
    });
    const assinatura = createHmac("sha256", this.segredo).update(`${momento}.${corpo}`).digest("hex");
    return { corpo, cabecalhos: { "content-type": "application/json", [CABECALHO_MOMENTO]: String(momento), [CABECALHO_ASSINATURA]: assinatura } };
  }

  /**
   * O cliente "paga" a cobrança no banco simulado. O banco paga uma vez só (pagar de novo devolve o mesmo
   * pagamento) e recusa cobrança vencida. `valorCentavos` diferente existe só para testar o alerta.
   */
  async pagar(txid: string, opcoes: { valorCentavos?: number } = {}): Promise<{ pagamento: PagamentoDoProvedor; aviso: AvisoRecebido }> {
    const pagamento = await this.db.transaction().execute(async (trx) => {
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
    return { pagamento, aviso: this.assinarAviso([pagamento]) };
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
  if (nome === "simulador") {
    if (!ambientePermiteSimulador(env)) return { provedor: null, motivo: "simulador_em_producao" };
    return { provedor: new ProvedorPixSimulado(db, { env }), motivo: "ok" };
  }
  return { provedor: null, motivo: "provedor_desconhecido" };
}
