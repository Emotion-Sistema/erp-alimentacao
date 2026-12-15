/**
 * Provedor de cartão de SIMULAÇÃO (E27 parte 2, decisão 0058), para testes, homologação e treino. Faz o papel da
 * operadora:
 * - o "cartão" é um TOKEN FALSO que o formulário fictício da loja sorteia no navegador (`SIMTOK` + A de aprovado ou R
 *   de recusado + 24 letras e números). Não existe número de cartão em lugar nenhum: o formulário nem pede;
 * - a cobrança fica no banco de dados (cartao_simulador_cobranca), pela NOSSA referência: a consulta do worker e da loja
 *   acha a mesma cobrança em qualquer processo;
 * - o aviso é assinado com HMAC-SHA256 como o do Pix simulado, com um segredo derivado do mesmo cofre e outro rótulo
 *   (a assinatura de um nunca vale no outro);
 * - devolve pelo mesmo "banco" de devoluções simuladas do Pix (simulador_devolucao).
 * NUNCA liga em produção: o construtor recusa (ambientePermiteSimulador) e provedorCartaoDoAmbiente nem tenta.
 */
import { sql, type Banco } from "@erp/banco";
import { ambientePermiteCartaoSimulado, cartaoPedido, type AmbienteDoCartao, type ProvedorCartao } from "./cartao-provedor";
import { assinarAvisoSimulado, conferirAvisoSimulado, segredoDoAmbiente } from "./pix-simulador";
import type { AvisoConferido, AvisoRecebido, DevolucaoDoProvedor, PagamentoDoProvedor, SituacaoNoProvedor } from "./pix-provedor";
import { consultarDevolucaoNoSimulador, devolverNoSimulador, sorteioDoSimulador } from "./simulador-devolucao";

export const NOME_DO_CARTAO_SIMULADO = "simulador_cartao";
/** O token falso do formulário fictício: A = cartão de teste aprovado, R = recusado. */
export const TOKEN_DO_CARTAO_SIMULADO = /^SIMTOK[AR][A-Za-z0-9]{24}$/;

export class ProvedorCartaoSimulado implements ProvedorCartao {
  readonly nome = NOME_DO_CARTAO_SIMULADO;
  readonly simulacao = true;
  private readonly env: AmbienteDoCartao;
  private readonly segredoDado: string | undefined;

  constructor(
    private readonly db: Banco,
    opcoes: { segredo?: string; env?: AmbienteDoCartao } = {},
  ) {
    this.env = opcoes.env ?? (process.env as AmbienteDoCartao);
    if (!ambientePermiteCartaoSimulado(this.env)) throw new Error("O provedor de cartão de simulação nunca liga em produção.");
    this.segredoDado = opcoes.segredo;
  }

  private get segredo(): string {
    return this.segredoDado ?? segredoDoAmbiente(this.env, "cartao-simulador-v1");
  }

  tokenValido(token: string): boolean {
    return TOKEN_DO_CARTAO_SIMULADO.test(token);
  }

  /** A operadora simulada aprova (token A) ou recusa (token R) na hora. A mesma referência de novo não cobra outra vez. */
  async cobrarCartao(e: { referencia: string; token: string; valorCentavos: number; validadeSegundos: number; descricao: string }) {
    if (!this.tokenValido(e.token)) throw new Error("A operadora simulada recusa: token inválido.");
    const aprovada = e.token[6] === "A";
    await sql`INSERT INTO cartao_simulador_cobranca (referencia, valor_centavos, resultado, id_pagamento, pago_em)
      VALUES (${e.referencia}, ${e.valorCentavos}, ${aprovada ? "aprovada" : "recusada"}, ${aprovada ? `CARPAG${sorteioDoSimulador(26)}` : null}, ${aprovada ? sql`clock_timestamp()` : null})
      ON CONFLICT (referencia) DO NOTHING`.execute(this.db);
    const c = (
      await sql<{ resultado: string; expira_em: Date }>`SELECT resultado, criada_em + make_interval(secs => ${e.validadeSegundos}) AS expira_em
        FROM cartao_simulador_cobranca WHERE referencia = ${e.referencia}`.execute(this.db)
    ).rows[0]!;
    return { situacao: c.resultado === "recusada" ? ("recusada" as const) : ("processando" as const), expiraEm: c.expira_em };
  }

  async consultarCobranca(referencia: string): Promise<SituacaoNoProvedor | null> {
    const c = (
      await sql<{ resultado: string; id_pagamento: string | null; valor: number; pago_em: Date | null }>`
        SELECT resultado, id_pagamento, valor_centavos AS valor, pago_em FROM cartao_simulador_cobranca WHERE referencia = ${referencia}`.execute(this.db)
    ).rows[0];
    if (!c) return null;
    if (c.resultado === "recusada") return { situacao: "recusada" };
    return { situacao: "paga", pagamento: { idPagamento: c.id_pagamento!, txid: referencia, valorCentavos: c.valor, pagoEm: c.pago_em! } };
  }

  async conferirAviso(aviso: AvisoRecebido): Promise<AvisoConferido> {
    return conferirAvisoSimulado(this.segredo, aviso);
  }

  /** Monta e assina um aviso (o que a operadora mandaria). Nos testes, serve para avisos de qualquer tipo. */
  assinarAviso(pagamentos: PagamentoDoProvedor[], momento = Math.floor(Date.now() / 1000), devolucoes: DevolucaoDoProvedor[] = []): AvisoRecebido {
    return assinarAvisoSimulado(this.segredo, pagamentos, momento, devolucoes);
  }

  devolver(e: { idPagamento: string; valorCentavos: number; chave: string }): Promise<DevolucaoDoProvedor> {
    return devolverNoSimulador(this.db, this.nome, e, async (trx, id) => {
      const p = (await sql<{ valor: number }>`SELECT valor_centavos AS valor FROM cartao_simulador_cobranca WHERE id_pagamento = ${id}`.execute(trx)).rows[0];
      return p?.valor ?? null;
    });
  }

  consultarDevolucao(chave: string): Promise<DevolucaoDoProvedor | null> {
    return consultarDevolucaoNoSimulador(this.db, this.nome, chave);
  }
}

export type CartaoDoAmbiente = { provedor: ProvedorCartao | null; motivo: "ok" | "nao_configurado" | "simulador_em_producao" | "provedor_desconhecido" | "treino_so_simulador" };

/**
 * O provedor de cartão deste servidor, pela configuração (ERP_CARTAO_PROVEDOR). Simulador em produção: recusado (o
 * cartão fica indisponível e a loja oferece só o Pix). Nenhum adaptador real existe ainda: qualquer outro nome também
 * deixa o cartão indisponível.
 */
export function provedorCartaoDoAmbiente(db: Banco, env: AmbienteDoCartao = process.env as AmbienteDoCartao): CartaoDoAmbiente {
  const nome = cartaoPedido(env);
  if (!nome) return { provedor: null, motivo: "nao_configurado" };
  if (env.ERP_AMBIENTE === "treino" && nome !== "simulador") return { provedor: null, motivo: "treino_so_simulador" };
  if (nome === "simulador") {
    if (!ambientePermiteCartaoSimulado(env)) return { provedor: null, motivo: "simulador_em_producao" };
    return { provedor: new ProvedorCartaoSimulado(db, { env }), motivo: "ok" };
  }
  return { provedor: null, motivo: "provedor_desconhecido" };
}
