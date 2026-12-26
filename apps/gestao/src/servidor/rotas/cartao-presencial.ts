/**
 * Rota PÚBLICA do aviso do provedor do CARTÃO PRESENCIAL do totem (decisão 0066, H250 a H259): o webhook da Mercado Pago
 * Point (ou do simulador, nos testes e na homologação), em `/api/cartao-presencial/aviso/[provedor]`. Fica na gestão, como o
 * aviso do Pix (rotas/caixa.ts, `receberAvisoPix`), e segue o mesmo padrão: só o provedor ligado neste servidor, limite de
 * requisições por endereço e no total, corpo com tamanho máximo e resposta sem nada interno (nem o porquê da recusa).
 * O que muda para a Mercado Pago:
 * - a assinatura cobre o `data.id` da URL (e não o corpo): a rota entrega ao provedor também os parâmetros da URL;
 * - a decisão vem da CONSULTA da ordem (o provedor consulta ao conferir, e o motor consulta de novo; H240, H251);
 * - a Mercado Pago espera a confirmação por 22 s e manda de novo a cada 15 minutos: a rota responde em até
 *   PRAZO_DA_RESPOSTA_MS. Passou disso, responde 500 (ela manda de novo; o aviso repetido não muda nada) e o trabalho
 *   termina sozinho; a consulta do worker cobre o aviso que nunca chegar (H85).
 */
import {
  chaveDoLimite,
  ErroDeRegra,
  limitarRequisicoes,
  provedorCartaoPresencialDoAmbiente,
  tratarAvisoCartaoPresencial,
  type AvisoRecebido,
  type ProvedorCartaoPresencial,
} from "@erp/dominio";
import type { Banco } from "@erp/banco";
import { corpoTextoLimitado, CORPO_GRANDE_DEMAIS, ipDaRequisicao, json } from "../http";
import { type Parametros, obterBanco } from "./base";

/** Aviso do provedor: no máximo 16 KB (o maior exemplo da documentação tem menos de 1 KB); os limites são HIPÓTESES (H258). */
export const AVISO_CARTAO_PRESENCIAL_BYTES = 16 * 1024;
export const AVISOS_CARTAO_PRESENCIAL_POR_MINUTO_POR_ENDERECO = 120;
export const AVISOS_CARTAO_PRESENCIAL_POR_MINUTO = 600;
/** A rota responde antes disto (a Mercado Pago espera 22 s pela confirmação). */
export const PRAZO_DA_RESPOSTA_MS = 12_000;
/** Os parâmetros da URL que a Mercado Pago manda (`?data.id=ORD...&type=order`); nenhum outro é lido. */
const PARAMETROS_DO_AVISO = ["data.id", "type"] as const;

/** O que o motor faz com o aviso (o tratador: confere pelo provedor, consulta e grava). */
export type TratadorDoAvisoPresencial = (db: Banco, provedor: ProvedorCartaoPresencial, aviso: AvisoRecebido) => Promise<{ autentico: boolean }>;

/**
 * O motor do cartão no totem (T5-2a, packages/dominio/src/totem-cartao.ts): confere pelo provedor, CONSULTA cada referência
 * e aplica o que a consulta disser (o corpo do aviso não decide nada; H240). Registra a recusa (pix_aviso).
 */
let tratarAviso: TratadorDoAvisoPresencial = (db, provedor, aviso) => tratarAvisoCartaoPresencial(db, provedor, aviso);
/** Os testes trocam o tratador (um dublê) e o provedor (o servidor falso da Mercado Pago). */
export function usarTratadorDoAvisoPresencial(fn: TratadorDoAvisoPresencial) {
  tratarAviso = fn;
}
let obterProvedorCartaoPresencial: () => ProvedorCartaoPresencial | null = () => provedorCartaoPresencialDoAmbiente(obterBanco()).provedor;
export function usarProvedorCartaoPresencial(fn: () => ProvedorCartaoPresencial | null) {
  obterProvedorCartaoPresencial = fn;
}

const PASSOU_DO_PRAZO = Symbol("passou do prazo");

export const receberAvisoCartaoPresencial = async (req: Request, p: Parametros): Promise<Response> => {
  try {
    // Só o provedor ligado neste servidor, pelo nome no endereço; qualquer outro (ou nenhum): 404, sem dizer por quê.
    const provedor = obterProvedorCartaoPresencial();
    if (!provedor || provedor.nome !== p.provedor) return json({ erro: "nao_encontrado" }, 404);
    const db = obterBanco();
    await limitarRequisicoes(db, [
      { chave: chaveDoLimite("cartao-presencial-ip", ipDaRequisicao(req) ?? "sem-endereco"), maximo: AVISOS_CARTAO_PRESENCIAL_POR_MINUTO_POR_ENDERECO },
      { chave: `cartao-presencial-aviso:${provedor.nome}`, maximo: AVISOS_CARTAO_PRESENCIAL_POR_MINUTO },
    ]);
    const corpo = await corpoTextoLimitado(req, AVISO_CARTAO_PRESENCIAL_BYTES);
    const cabecalhos: Record<string, string> = {};
    for (const [k, v] of req.headers) if (k !== "cookie" && k !== "authorization") cabecalhos[k] = v;
    const url = new URL(req.url);
    const parametros: Record<string, string> = {};
    for (const nome of PARAMETROS_DO_AVISO) {
      const v = url.searchParams.get(nome);
      if (v !== null && v.length <= 128) parametros[nome] = v;
    }
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([
      tratarAviso(db, provedor, { corpo, cabecalhos, parametros }),
      new Promise<typeof PASSOU_DO_PRAZO>((ok) => (relogio = setTimeout(() => ok(PASSOU_DO_PRAZO), PRAZO_DA_RESPOSTA_MS))),
    ]).finally(() => clearTimeout(relogio));
    if (r === PASSOU_DO_PRAZO) {
      console.error(JSON.stringify({ nivel: "erro", mensagem: "aviso do cartão presencial passou do prazo da resposta", provedor: provedor.nome }));
      return json({ erro: "interno" }, 500);
    }
    return r.autentico ? json({ ok: true }) : json({ erro: "recusado" }, 401);
  } catch (e) {
    if (e instanceof ErroDeRegra && e.codigo === "bloqueado") return json({ erro: "muitas_requisicoes" }, 429);
    if (e instanceof ErroDeRegra && e.codigo === "dados_invalidos") return json({ erro: "recusado" }, e.message === CORPO_GRANDE_DEMAIS ? 413 : 400);
    // Só o código do erro (o ErroDoMercadoPago já não leva corpo nem token).
    console.error(JSON.stringify({ nivel: "erro", mensagem: "falha no aviso do cartão presencial", erro: (e as Error)?.message }));
    // Erro nosso ou do provedor na consulta: ele manda de novo (e o aviso repetido não muda nada).
    return json({ erro: "interno" }, 500);
  }
};
