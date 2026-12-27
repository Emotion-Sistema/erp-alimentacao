/**
 * O CARTÃO PRESENCIAL no totem (Totem T5-2a; decisão 0066, H80 a H87 e H240 a H249): a maquininha (Mercado Pago Point, decisão
 * do responsável de 26/12/2026) ao lado do totem, ligada ao MESMO motor do "Pagar" do totem (pagarNoTotemPelo, totem-pedido.ts).
 * Só com o simulador: o adaptador real é outro PR e entra pela porta `ProvedorCartaoPresencial`, sem mexer aqui.
 *
 * O caminho do dinheiro:
 *   1. "Pagar com cartão" (o papel do totem): numa transação, o mesmo pedido, itens e reserva do Pix, e a cobrança
 *      "cartao_presencial" em "criando" com a NOSSA referência (a chave de idempotência no provedor, H81) e a ordem para a
 *      maquininha ligada a ESTE totem (totem_cartao_cobranca; o banco recusa outro terminal, terminal desligado e terminal
 *      com outra cobrança esperando, H243). O prazo é o do banco: 3 minutos (H245). Antes, a cobrança anterior que ainda
 *      espera na maquininha deste totem é cancelada (H83). Depois, fora da transação, o valor vai ao terminal.
 *   2. Confirmação: SÓ pelo provedor, nunca pela tela (regra do CLAUDE.md; H85). O aviso autenticado só "acorda" o sistema: a
 *      decisão é sempre pela CONSULTA ao provedor (H240; a assinatura do aviso do Mercado Pago Point não cobre o corpo). O
 *      worker também consulta (conferirCartoesDoTotem). "aprovado" segue o caminho único do pagamento do provedor
 *      (tratarPagamentoPix -> tratarPagamentoOnlineNaTrx): a reserva vira consumo (UMA baixa, RC-01), os tickets, a outbox,
 *      o Pago sem caixa e o "quitada"; o aviso repetido (mesmo ao mesmo tempo) não faz nada de novo; valor diferente (nota B1),
 *      loja fechada ou falta de insumo: nada vai para a cozinha e o valor inteiro volta sozinho.
 *   3. "conferir" (action_required: o resultado ficou na tela da maquininha): nunca libera; a gerência é avisada (H242).
 *   4. Recusado, cancelado ou vencido no provedor: a cobrança, a reserva e o pedido se encerram, nada cobrado.
 *   5. Sem resposta do provedor (a maquininha não responde): o pedido não é feito, a cobrança fica "incerta" e a gerência é
 *      avisada; o worker continua consultando: cobrado, devolve; o prazo da dúvida acaba, alerta para conferir no painel.
 *   6. Pago depois de vencer, de cancelar ou de ficar incerto: o mesmo do Pix pago depois de vencer (a devolução automática,
 *      só do valor inteiro, pelo caminho que já existe).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { PARA_A_GERENCIA } from "./caixa-cego";
import { reais } from "./caixa-comum";
import {
  combinarSituacaoPresencial,
  referenciaPresencialValida,
  situacaoPresencialValida,
  TerminalOcupado,
  terminalValido,
  type ProvedorCartaoPresencial,
  type SituacaoPresencial,
} from "./cartao-presencial-provedor";
import { ErroDeRegra } from "./erros";
import { tratarDevolucoesDoAviso, type ResultadoDaDevolucao } from "./loja-estorno";
import { encerrarSemPagamento, PRAZO_DA_DUVIDA_MINUTOS, resumoDaChaveDoCarrinho } from "./loja-pagamento";
import { RECUSAS_REGISTRADAS_POR_MINUTO, tratarPagamentoPix } from "./pix";
import { codigoDoErro, comLimite, devolucaoValida, ESPERA_DO_PROVEDOR_MS, type AvisoRecebido, type DevolucaoDoProvedor } from "./pix-provedor";
import { exigir, type Ator } from "./sessao";
import { sorteioDoSimulador } from "./simulador-devolucao";
import { pagarNoTotemPelo, situacaoDaCobrancaNoTotem, type CartaoNoPagarDoTotem, type TotemNoServidor } from "./totem-pedido";
import type { PrevisaoNoTotem } from "./totem-pedido-comum";
import { validar } from "./validar";
import { desligarMaquininhaNaTrx } from "./totem-maquininha";
import { MAQUININHA_INVALIDA, maquininhaNormalizada, maquininhaValida, type LigacaoDaMaquininha, type MaquininhasDosTotens } from "./totem-maquininha-comum";

// ---------------------------------------------------------------- regras e textos

/** Os números do cartão presencial no totem (hipóteses H245 e H247). */
export const CARTAO_NO_TOTEM = {
  /** O prazo da cobrança na maquininha (o banco grava o mesmo: 3 minutos da gravação). */
  validadeSegundos: 180,
  /** A reserva do estoque: o prazo mais 5 minutos de folga para a confirmação chegar. */
  reservaMinutos: 8,
  /** "Mandando à maquininha" há mais que isto: o worker pergunta ao provedor. */
  presoSegundos: 30,
  /** De quanto em quanto tempo o worker consulta a mesma cobrança. */
  intervaloSegundos: 10,
  /** Folga depois do prazo antes de o worker pedir o cancelamento da cobrança que ainda espera. */
  margemSegundos: 30,
  /** Por quanto tempo a cobrança incerta continua consultada (o mesmo do cartão online). */
  duvidaMinutos: PRAZO_DA_DUVIDA_MINUTOS,
  porVolta: 20,
} as const;

export const CARTAO_DO_TOTEM_INDISPONIVEL = "O cartão não está disponível neste totem agora. Pague com Pix ou no caixa.";
export const MAQUININHA_OCUPADA = "A maquininha ainda está terminando o pagamento anterior. Espere um instante e toque em Pagar de novo.";
export const CARTAO_JA_APROVADO = "O cartão já foi aprovado. O pedido vai para a cozinha.";
export const MAQUININHA_NAO_RESPONDEU = "A maquininha não respondeu. Se ela cobrar, o valor volta sozinho.";
export const CANCELAMENTO_NAO_VALEU = "A maquininha está terminando o pagamento e não deu para cancelar agora. Se ela cobrar, o valor volta sozinho.";
export const COBRANCA_DO_CARTAO_NAO_ENCONTRADA = "Pagamento não encontrado.";
export const MAQUININHA_EM_OUTRO_TOTEM = "Esta maquininha já está ligada a outro totem. Desligue lá primeiro.";
export const TOTEM_MUDOU_DE_MAQUININHA = "Este totem acabou de ganhar outra maquininha. Confira a lista e tente de novo.";
/** O limite de pedidos esperando o pagamento por totem (H40), com o texto do cartão (revisão do PR 633, L8). */
export const TOTEM_COM_PAGAMENTO_ABERTO = "Este totem já tem pedidos esperando o pagamento. Termine ou cancele o pagamento aberto antes.";

// ---------------------------------------------------------------- o contrato com a tela (T5-2c)

/**
 * A situação do pagamento no cartão, para a tela do totem (ela pergunta a cada poucos segundos; só lê):
 * - "enviando": o valor está indo para a maquininha;
 * - "na_maquininha": "Aproxime ou insira o cartão na maquininha" (até `venceEm`);
 * - "pago": a senha e a previsão (o mesmo do Pix);
 * - "recusado": o cartão foi recusado (nada cobrado): tentar de novo (referência nova) ou pagar com Pix;
 * - "cancelado" / "vencido" / "nao_enviado": nada cobrado (não deu para mandar à maquininha, no "nao_enviado");
 * - "sem_confirmacao": a maquininha não confirmou nem negou (ou o resultado ficou na tela dela): "Não conseguimos confirmar o
 *   pagamento. Se for cobrado, o valor volta sozinho." Nunca "nada foi cobrado";
 * - "devolvido": pago, mas não deu para fazer; o valor inteiro volta sozinho.
 */
export type SituacaoDoCartaoNoTotem =
  | { estado: "enviando"; valorCentavos: number; venceEm: string }
  | { estado: "na_maquininha"; valorCentavos: number; venceEm: string }
  | { estado: "pago"; pedidoId: number; senha: string; pagoEm: string; previsao: PrevisaoNoTotem | null }
  | { estado: "recusado" }
  | { estado: "cancelado" }
  | { estado: "vencido" }
  | { estado: "nao_enviado" }
  | { estado: "sem_confirmacao" }
  | { estado: "devolvido"; pedidoId: number };

/** A resposta do "Pagar com cartão" (o mesmo corpo do "Pagar" do Pix: modo, itens, nome, chave, total visto, conta, prêmios). */
export type CobrancaDoCartaoNoTotem = { forma: "cartao_presencial"; cobrancaId: number; pedidoId: number; valorCentavos: number; situacao: SituacaoDoCartaoNoTotem };

/** O resultado de cada referência de um aviso (para o registro da rota e para os testes). */
export type ResultadoDoCartaoNoTotem = {
  referencia: string;
  resultado: "pago" | "a_devolver" | "repetido" | "encerrado" | "igual" | "aguardando" | "conferir" | "conflito" | "desconhecida" | "sem_resposta" | "incerto";
};

// ---------------------------------------------------------------- leitura

type Terminal = { terminal_id: number; provedor: string; terminal: string; aberta_id: number | null; aberta_referencia: string | null };

/** O terminal ligado AGORA a este totem (pelo resumo do token; nada de outro totem) e a cobrança dele que ainda espera. */
async function terminalDoTotem(db: Banco, totem: TotemNoServidor): Promise<Terminal | null> {
  return (await sql<Terminal>`SELECT terminal_id, provedor, terminal, aberta_id, aberta_referencia FROM totem_cartao_terminal(${totem.tokenResumo})`.execute(db)).rows[0] ?? null;
}

/** O cartão aparece no totem só com o provedor configurado e a maquininha ligada a ele, do mesmo provedor (H86). */
export async function cartaoNoTotem(db: Banco, totem: TotemNoServidor, provedor: ProvedorCartaoPresencial | null): Promise<{ disponivel: boolean }> {
  if (!provedor) return { disponivel: false };
  const t = await terminalDoTotem(db, totem);
  return { disponivel: !!t && t.provedor === provedor.nome };
}

type CobrancaLida = { id: number; pedido_id: number; estado: string; motivo: string | null; valor_centavos: number; expira_em: Date | null; txid: string | null; forma: string };

/** A cobrança do cartão deste totem (nula: não existe, é de outro totem ou não é do cartão; responde igual). */
async function cobrancaDoCartao(db: Banco, totem: TotemNoServidor, cobrancaId: number): Promise<CobrancaLida | null> {
  const c = (
    await sql<Omit<CobrancaLida, "forma">>`SELECT id, pedido_id, estado, motivo, valor_centavos, expira_em, txid FROM totem_cobranca(${totem.tokenResumo}, ${cobrancaId})`.execute(db)
  ).rows[0];
  if (!c) return null;
  const forma = (await sql<{ forma: string }>`SELECT forma FROM loja_pagamento WHERE id = ${c.id}`.execute(db)).rows[0]!.forma;
  return forma === "cartao_presencial" ? { ...c, forma } : null;
}

const idDaCobranca = z.number({ error: COBRANCA_DO_CARTAO_NAO_ENCONTRADA }).int(COBRANCA_DO_CARTAO_NAO_ENCONTRADA).positive(COBRANCA_DO_CARTAO_NAO_ENCONTRADA).max(2_147_483_647, COBRANCA_DO_CARTAO_NAO_ENCONTRADA);

/** A situação do pagamento no cartão (a tela pergunta; só lê: a tela nunca confirma nada). */
export async function situacaoDoCartaoNoTotem(db: Banco, totem: TotemNoServidor, cobrancaId: unknown): Promise<SituacaoDoCartaoNoTotem> {
  const id = validar(idDaCobranca, cobrancaId);
  const c = await cobrancaDoCartao(db, totem, id);
  if (!c) throw new ErroDeRegra("nao_encontrado", COBRANCA_DO_CARTAO_NAO_ENCONTRADA);
  const vence = c.expira_em ? new Date(c.expira_em).toISOString() : new Date().toISOString();
  switch (c.estado) {
    case "criando":
      return { estado: "enviando", valorCentavos: c.valor_centavos, venceEm: vence };
    case "aguardando":
      return { estado: "na_maquininha", valorCentavos: c.valor_centavos, venceEm: vence };
    case "incerto":
      return { estado: "sem_confirmacao" };
    case "pago":
    case "estorno_pendente":
    case "estornado": {
      const s = await situacaoDaCobrancaNoTotem(db, totem, id);
      if (s.estado === "pago" || s.estado === "devolvido") return s;
      return { estado: "sem_confirmacao" };
    }
    default:
      if (c.motivo === "cartao_recusado") return { estado: "recusado" };
      if (c.motivo === "cobranca_encerrada") return { estado: "cancelado" };
      if (c.motivo === "sem_confirmacao") return { estado: "sem_confirmacao" };
      if (c.motivo === "falhou") return { estado: "nao_enviado" };
      return { estado: "vencido" };
  }
}

// ---------------------------------------------------------------- pagar

/** A cobrança já gravada com a chave deste carrinho (nula: nenhuma, ou a chave em formato inválido, que o "Pagar" recusa). */
async function pagamentoDaChave(db: Banco, dados: unknown): Promise<number | null> {
  const chave = (dados as { chave?: unknown } | null)?.chave;
  if (typeof chave !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(chave)) return null;
  return (await sql<{ pagamento: number | null }>`SELECT pagamento FROM totem_chave_usada(${resumoDaChaveDoCarrinho(chave)})`.execute(db)).rows[0]?.pagamento ?? null;
}

/** A nossa referência: uma por tentativa de pagar (H81), letras e números (o formato que a porta aceita). */
const novaReferencia = () => `TC${sorteioDoSimulador(30)}`;

/** O motivo gravado quando o provedor diz que nada foi cobrado. */
const MOTIVO_DO_FIM = { recusado: "cartao_recusado", cancelado: "cobranca_encerrada", expirado: "expirado" } as const;

/**
 * "Pagar com cartão" no totem: o mesmo corpo e o mesmo motor do "Pagar" do Pix (pagarNoTotemPelo). A mesma chave devolve a
 * mesma cobrança. `provedor`: o do servidor do totem (nulo: sem cartão). Nada aqui confirma pagamento: o banco recusa o "pago"
 * gravado pelo papel do totem, e só o aviso (consultado) ou o worker confirmam.
 */
export async function pagarComCartaoNoTotem(
  db: Banco,
  totem: TotemNoServidor,
  dados: unknown,
  provedor: ProvedorCartaoPresencial | null,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<CobrancaDoCartaoNoTotem> {
  if (!provedor) throw new ErroDeRegra("conflito", CARTAO_DO_TOTEM_INDISPONIVEL);
  const espera = opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS;
  const t = await terminalDoTotem(db, totem);
  if (!t || t.provedor !== provedor.nome || !terminalValido(t.terminal)) throw new ErroDeRegra("conflito", CARTAO_DO_TOTEM_INDISPONIVEL);
  // H83: a cobrança anterior deste totem que ainda espera na maquininha é cancelada antes (o cancelamento só vale confirmado
  // pela consulta; se não valeu, o banco recusa a nova cobrança no mesmo terminal e a tela pede para esperar).
  // A cobrança que espera e é DESTE MESMO carrinho (toque duplo, tela recarregada) não é cancelada: o "Pagar" devolve ela mesma.
  if (t.aberta_id && t.aberta_referencia && (await pagamentoDaChave(db, dados)) !== t.aberta_id)
    await cancelarNoProvedor(db, totem, t.aberta_id, t.aberta_referencia, provedor, espera).catch(() => undefined);
  const referencia = novaReferencia();
  const resposta = (pagamentoId: number, pedidoId: number, valorCentavos: number) => async (): Promise<CobrancaDoCartaoNoTotem> => ({
    forma: "cartao_presencial",
    cobrancaId: pagamentoId,
    pedidoId,
    valorCentavos,
    situacao: await situacaoDoCartaoNoTotem(db, totem, pagamentoId),
  });
  const meio: CartaoNoPagarDoTotem<CobrancaDoCartaoNoTotem> = {
    nome: provedor.nome,
    comPagamentoAberto: TOTEM_COM_PAGAMENTO_ABERTO,
    reservaMinutos: CARTAO_NO_TOTEM.reservaMinutos,
    gravar: async (trx, c) => {
      const id = (
        await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, txid)
          VALUES (${c.lojaPedidoId}, 'cartao_presencial', ${provedor.nome}, ${c.valorCentavos}, ${referencia}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      try {
        await sql`INSERT INTO totem_cartao_cobranca (loja_pagamento_id, terminal_id) VALUES (${id}, ${t.terminal_id})`.execute(trx);
      } catch (e) {
        const hint = (e as { hint?: string }).hint;
        if (hint === "totem_terminal_ocupado") throw new ErroDeRegra("conflito", MAQUININHA_OCUPADA);
        if (hint === "totem_terminal_outro") throw new ErroDeRegra("conflito", CARTAO_DO_TOTEM_INDISPONIVEL);
        throw e;
      }
      return id;
    },
    repetido: async (dbr, pagamentoId) => {
      // O toque duplo chega enquanto o primeiro ainda manda o valor à maquininha: espera o mesmo tempo que o primeiro.
      const limite = Date.now() + espera + 1000;
      let c = await cobrancaDoCartao(dbr, totem, pagamentoId);
      while (c?.estado === "criando" && Date.now() < limite) {
        await new Promise((ok) => setTimeout(ok, 100));
        c = await cobrancaDoCartao(dbr, totem, pagamentoId);
      }
      if (!c) throw new ErroDeRegra("conflito", "Este pedido já foi feito. Recomece o pedido.");
      return resposta(c.id, c.pedido_id, c.valor_centavos)();
    },
    depois: async (dbd, c) => {
      await enviarAoTerminal(dbd, totem, provedor, { ...c, referencia, terminal: t.terminal }, espera);
      return resposta(c.pagamentoId, c.pedidoId, c.valorCentavos)();
    },
  };
  return (await pagarNoTotemPelo<CobrancaDoCartaoNoTotem>(db, totem, dados, null, meio, opcoes)) as CobrancaDoCartaoNoTotem;
}

/**
 * Fora da transação do "Pagar": manda o valor ao terminal. O que o provedor responde só leva a cobrança a "aguardando" ou a
 * um fim sem dinheiro (recusado, cancelado, vencido); "aprovado" aqui NÃO confirma (o papel do totem não confirma): vira
 * "aguardando" e a confirmação vem pelo aviso ou pelo worker. Sem resposta: a cobrança fica em "criando" e o worker pergunta
 * ao provedor (a mesma referência nunca cobra duas vezes). Terminal ocupado (outra cobrança esperando lá): nada foi mandado.
 */
async function enviarAoTerminal(
  db: Banco,
  totem: TotemNoServidor,
  provedor: ProvedorCartaoPresencial,
  c: { pagamentoId: number; pedidoId: number; valorCentavos: number; referencia: string; terminal: string },
  espera: number,
): Promise<void> {
  let s: SituacaoPresencial;
  try {
    s = await comLimite(
      provedor.iniciarCobranca({
        terminal: c.terminal,
        referencia: c.referencia,
        valorCentavos: c.valorCentavos,
        validadeSegundos: CARTAO_NO_TOTEM.validadeSegundos,
        descricao: `Pedido do totem ${c.pedidoId}`,
      }),
      espera,
    );
    if (!situacaoPresencialValida(s, c.referencia)) throw new Error("situação inválida do provedor");
  } catch (e) {
    if (e instanceof TerminalOcupado) {
      await encerrarSemPagamento(db, c.pagamentoId, "falhou", "falhou", totem.id);
      throw new ErroDeRegra("conflito", MAQUININHA_OCUPADA);
    }
    // Só o código do erro no registro (nunca a mensagem crua do provedor).
    console.error(JSON.stringify({ nivel: "aviso", mensagem: "totem: a maquininha não respondeu ao Pagar; o worker confere", provedor: provedor.nome, erro: codigoDoErro(e) }));
    return;
  }
  if (s.situacao === "recusado" || s.situacao === "cancelado" || s.situacao === "expirado") {
    await encerrarSemPagamento(db, c.pagamentoId, "falhou", MOTIVO_DO_FIM[s.situacao], totem.id);
    return;
  }
  await sql`UPDATE loja_pagamento SET estado = 'aguardando' WHERE id = ${c.pagamentoId} AND estado = 'criando'`.execute(db);
}

// ---------------------------------------------------------------- cancelar

/**
 * PEDE o cancelamento ao provedor e decide pela CONSULTA logo depois (H243: o terminal pode priorizar o pagamento em
 * andamento). Cancelado (ou recusado, vencido, desconhecido): encerra, nada cobrado. Aprovado: não cancela (a confirmação vem
 * pelo aviso ou pelo worker). Ainda esperando ou a conferir: não cancela.
 */
async function cancelarNoProvedor(
  db: Banco,
  totem: TotemNoServidor,
  pagamentoId: number,
  referencia: string,
  provedor: ProvedorCartaoPresencial,
  espera: number,
): Promise<"encerrada" | "aprovada" | "esperando" | "incerta"> {
  let s: SituacaoPresencial | null;
  try {
    await comLimite(provedor.cancelarCobranca(referencia), espera);
    s = await comLimite(provedor.consultarCobranca(referencia), espera);
    if (s && !situacaoPresencialValida(s, referencia)) throw new Error("situação inválida do provedor");
  } catch (e) {
    console.error(JSON.stringify({ nivel: "aviso", mensagem: "totem: a maquininha não respondeu ao cancelar", provedor: provedor.nome, erro: codigoDoErro(e) }));
    throw new ErroDeRegra("conflito", MAQUININHA_NAO_RESPONDEU);
  }
  if (s?.situacao === "aprovado") return "aprovada";
  if (s?.situacao === "aguardando" || s?.situacao === "conferir") return "esperando";
  // O provedor não conhece a referência (revisão do PR 633, B1): a resposta do "mandar" pode ter se perdido com a ordem já na
  // maquininha. Nunca "nada cobrado" sem o provedor dizer: o pedido não é feito, a reserva é solta, a cobrança fica INCERTA e o
  // worker continua consultando (e avisa a gerência; o papel do totem não cria aviso).
  if (!s) {
    await encerrarSemPagamento(db, pagamentoId, "incerto", "sem_confirmacao", totem.id);
    return "incerta";
  }
  await encerrarSemPagamento(db, pagamentoId, "falhou", MOTIVO_DO_FIM[s.situacao], totem.id);
  return "encerrada";
}

/** "Cancelar" no totem (Recomeçar, Cancelar, inatividade) com o cartão: cancela na maquininha. Repetir não faz nada. */
export async function cancelarCartaoNoTotem(
  db: Banco,
  totem: TotemNoServidor,
  cobrancaId: unknown,
  provedor: ProvedorCartaoPresencial | null,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<SituacaoDoCartaoNoTotem> {
  const id = validar(idDaCobranca, cobrancaId);
  const c = await cobrancaDoCartao(db, totem, id);
  if (!c) throw new ErroDeRegra("nao_encontrado", COBRANCA_DO_CARTAO_NAO_ENCONTRADA);
  if ((c.estado === "criando" || c.estado === "aguardando") && c.txid) {
    if (!provedor) throw new ErroDeRegra("conflito", MAQUININHA_NAO_RESPONDEU);
    const r = await cancelarNoProvedor(db, totem, id, c.txid, provedor, opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS);
    if (r === "aprovada") throw new ErroDeRegra("conflito", CARTAO_JA_APROVADO);
    if (r === "esperando") throw new ErroDeRegra("conflito", CANCELAMENTO_NAO_VALEU);
    // "incerta": a tela mostra "sem_confirmacao" (nunca "nada cobrado").
  }
  const depois = await situacaoDoCartaoNoTotem(db, totem, id);
  if (depois.estado === "pago") throw new ErroDeRegra("conflito", CARTAO_JA_APROVADO);
  return depois;
}

// ---------------------------------------------------------------- a situação do provedor (aviso e worker)

type LinhaDaCobranca = {
  id: number;
  estado: string;
  motivo: string | null;
  valor_centavos: number;
  id_pagamento: string | null;
  valor_pago_centavos: number | null;
  pedido_id: number;
  unidade_id: number;
};

async function lerCobranca(db: Banco, pagamentoId: number, travar = false): Promise<LinhaDaCobranca | null> {
  return (
    (
      await sql<LinhaDaCobranca>`
        SELECT lp.id, lp.estado, lp.motivo, lp.valor_centavos, lp.id_pagamento, lp.valor_pago_centavos, o.pedido_id, p.unidade_id
        FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id JOIN pedido p ON p.id = o.pedido_id
        WHERE lp.id = ${pagamentoId} AND lp.forma = 'cartao_presencial' ${travar ? sql`FOR UPDATE OF lp` : sql``}`.execute(db)
    ).rows[0] ?? null
  );
}

/** A situação final que o sistema já gravou (nula: nenhuma, ou o sistema encerrou sem o provedor dizer). */
function gravadaDa(c: LinhaDaCobranca): SituacaoPresencial | null {
  if (c.id_pagamento && c.valor_pago_centavos) return { situacao: "aprovado", pagamento: { idPagamento: c.id_pagamento, txid: null, valorCentavos: c.valor_pago_centavos, pagoEm: new Date(0) } };
  if (c.motivo === "cartao_recusado") return { situacao: "recusado" };
  if (c.motivo === "cobranca_encerrada") return { situacao: "cancelado" };
  if (c.motivo === "expirado") return { situacao: "expirado" };
  return null;
}

/** Um alerta por cobrança e tipo (o aviso repetido e o worker não repetem o alerta), na transação com a cobrança travada. */
type TipoDoAvisoDoCartao = "totem.maquininha_sem_resposta" | "totem.cartao_conferir" | "totem.cartao_sem_confirmacao" | "totem.cartao_conflito";
async function alertarUmaVez(trx: Banco, c: LinhaDaCobranca, tipo: TipoDoAvisoDoCartao, texto: string, extra: Record<string, unknown> = {}): Promise<void> {
  // Pelo índice parcial único da 0161 (aviso_do_cartao_do_totem; revisão do PR 633, L4): o IN repete o filtro dele para o
  // planejador usar o índice, sem varrer os avisos.
  const ja =
    (
      await sql`SELECT 1 FROM aviso WHERE tipo = ${tipo} AND tipo IN ('totem.maquininha_sem_resposta', 'totem.cartao_conferir', 'totem.cartao_sem_confirmacao', 'totem.cartao_conflito')
        AND dados->>'lojaPagamentoId' = ${String(c.id)} LIMIT 1`.execute(trx)
    ).rows.length > 0;
  if (ja) return;
  await criarAlerta(trx, { unidadeId: c.unidade_id, paraCargos: PARA_A_GERENCIA, tipo, texto, dados: { lojaPagamentoId: c.id, pedidoId: c.pedido_id, valorCentavos: c.valor_centavos, ...extra } });
}

// Sem o nome do totem: o worker não lê o cadastro dos totens (só o número do pedido).
const doPedido = (c: LinhaDaCobranca) => `do pedido ${c.pedido_id} do totem`;

/**
 * A maquininha (o provedor) não confirmou nem negou: o pedido não é feito (a reserva é solta), a cobrança fica "incerta" e
 * continua consultada; a gerência é avisada uma vez (H248). Só se a cobrança ainda estava aberta.
 */
async function ficarIncerta(db: Banco, pagamentoId: number): Promise<boolean> {
  if (!(await encerrarSemPagamento(db, pagamentoId, "incerto"))) return false;
  await avisarSemResposta(db, pagamentoId);
  return true;
}

/** O aviso "a maquininha não respondeu", uma vez por cobrança (também da que o totem deixou incerta ao cancelar, B1). */
async function avisarSemResposta(db: Banco, pagamentoId: number): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const c = (await lerCobranca(trx, pagamentoId, true))!;
    await alertarUmaVez(
      trx,
      c,
      "totem.maquininha_sem_resposta",
      `A maquininha não respondeu ao pagamento de ${reais(c.valor_centavos)} ${doPedido(c)}. O pedido não foi feito. Confira se a maquininha está ligada e com internet. Se ela cobrou, o valor volta sozinho (acompanhe em Devoluções online).`,
    );
  });
}

/** A cobrança incerta que o provedor resolveu sem dinheiro (recusado, cancelado, vencido), ou cujo prazo da dúvida acabou. */
async function encerrarIncerta(db: Banco, pagamentoId: number, motivo: "cartao_recusado" | "cobranca_encerrada" | "expirado" | "sem_confirmacao"): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const c = await lerCobranca(trx, pagamentoId, true);
    if (!c || c.estado !== "incerto") return false;
    await sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = ${motivo} WHERE id = ${pagamentoId}`.execute(trx);
    if (motivo === "sem_confirmacao")
      await alertarUmaVez(
        trx,
        c,
        "totem.cartao_sem_confirmacao",
        `O pagamento de ${reais(c.valor_centavos)} ${doPedido(c)} ficou sem confirmação da maquininha por ${CARTAO_NO_TOTEM.duvidaMinutos} minutos. O pedido não foi feito. Confira no painel da adquirente: se foi cobrado, devolva por lá.`,
      );
    return true;
  });
}

/**
 * Aplica o que o PROVEDOR disse (pela consulta) sobre uma cobrança do cartão do totem. Idempotente: a situação repetida não
 * muda nada; "aprovado" vai pelo caminho único do pagamento do provedor (uma baixa, um ticket; o repetido, mesmo ao mesmo
 * tempo, não faz nada de novo; valor diferente, pago depois de vencer ou de cancelar: devolve o valor inteiro).
 */
async function aplicarSituacao(db: Banco, provedorNome: string, pagamentoId: number, s: SituacaoPresencial, origem: "aviso" | "conferencia"): Promise<ResultadoDoCartaoNoTotem["resultado"]> {
  if (s.situacao === "aprovado") {
    const r = await tratarPagamentoPix(db, provedorNome, s.pagamento, origem);
    return r === "pago" ? "pago" : r === "repetido" ? "repetido" : "a_devolver";
  }
  const c = await lerCobranca(db, pagamentoId);
  if (!c) return "desconhecida";
  if (s.situacao === "aguardando") {
    if (c.estado === "criando") await sql`UPDATE loja_pagamento SET estado = 'aguardando' WHERE id = ${pagamentoId} AND estado = 'criando'`.execute(db);
    return "aguardando";
  }
  if (s.situacao === "conferir") {
    // H242: nunca libera; a gerência confere na maquininha. A cobrança aberta continua esperando a confirmação autenticada
    // (até o prazo; depois, fica incerta: o pedido não é feito e, cobrado, devolve).
    if (c.estado === "criando") await sql`UPDATE loja_pagamento SET estado = 'aguardando' WHERE id = ${pagamentoId} AND estado = 'criando'`.execute(db);
    await db.transaction().execute(async (trx) => {
      const t = (await lerCobranca(trx, pagamentoId, true))!;
      await alertarUmaVez(
        trx,
        t,
        "totem.cartao_conferir",
        `O pagamento de ${reais(t.valor_centavos)} ${doPedido(t)} ficou para conferir na tela da maquininha. Nada foi para a cozinha. Veja na maquininha e no painel da adquirente o que aconteceu; se o cliente pagou e o sistema não confirmar, o valor volta sozinho.`,
        { motivo: s.motivo },
      );
    });
    return "conferir";
  }
  // Recusado, cancelado ou vencido no provedor: nada cobrado.
  if (c.estado === "criando" || c.estado === "aguardando") {
    const estado = s.situacao === "expirado" && c.estado === "aguardando" ? "expirado" : "falhou";
    return (await encerrarSemPagamento(db, pagamentoId, estado, MOTIVO_DO_FIM[s.situacao])) ? "encerrado" : "igual";
  }
  if (c.estado === "incerto") return (await encerrarIncerta(db, pagamentoId, MOTIVO_DO_FIM[s.situacao])) ? "encerrado" : "igual";
  // Já terminou: a mesma final, nada; outra (ex.: "cancelado" depois de "aprovado"), nada muda sozinho e a gerência confere (H82).
  const gravada = gravadaDa(c);
  if (!gravada || combinarSituacaoPresencial(gravada, s) !== "conflito") return "igual";
  await db.transaction().execute(async (trx) => {
    const t = (await lerCobranca(trx, pagamentoId, true))!;
    await alertarUmaVez(
      trx,
      t,
      "totem.cartao_conflito",
      `A adquirente informou "${s.situacao}" para o pagamento de ${reais(t.valor_centavos)} ${doPedido(t)}, que o sistema já tinha como "${gravada.situacao}". Nada mudou sozinho. Confira no painel da adquirente.`,
    );
  });
  return "conflito";
}

/** A cobrança do cartão presencial desta referência e deste provedor (nula: não é nossa). */
async function cobrancaDaReferencia(db: Banco, provedorNome: string, referencia: string): Promise<number | null> {
  return (await sql<{ id: number }>`SELECT id FROM loja_pagamento WHERE txid = ${referencia} AND provedor = ${provedorNome} AND forma = 'cartao_presencial'`.execute(db)).rows[0]?.id ?? null;
}

// ---------------------------------------------------------------- o aviso do provedor (a rota pública da gestão chama)

/**
 * O aviso do provedor do cartão presencial (a rota pública `/api/cartao-presencial/aviso/[provedor]` chama). Sem
 * autenticidade: registrado como recusado (no máximo 20 por minuto), sem efeito. Autêntico: o aviso só ACORDA o sistema (H240):
 * cada referência é CONSULTADA no provedor e vale o que a consulta disser; o que o corpo diz não decide nada. As devoluções do
 * aviso também só acordam: cada uma é CONSULTADA no provedor (consultarDevolucao) e vai pelo caminho de sempre.
 */
export async function tratarAvisoCartaoPresencial(
  db: Banco,
  provedor: ProvedorCartaoPresencial,
  aviso: AvisoRecebido,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<{ autentico: boolean; resultados: ResultadoDoCartaoNoTotem[]; devolucoes?: ResultadoDaDevolucao[] }> {
  const conferido = await provedor.conferirAviso(aviso);
  if (!conferido.autentico) {
    const motivo = /^[a-z_]{3,40}$/.test(conferido.motivo) ? conferido.motivo : "nao_autentico";
    const n = (
      await sql<{ contagem: number }>`INSERT INTO limite_publico (chave, janela, contagem) VALUES (${`pix-recusa:${provedor.nome}`}, date_trunc('minute', now()), 1)
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_publico.contagem + 1 RETURNING contagem`.execute(db)
    ).rows[0]!.contagem;
    if (n <= RECUSAS_REGISTRADAS_POR_MINUTO)
      await sql`INSERT INTO pix_aviso (provedor, origem, autentico, motivo, resultado) VALUES (${provedor.nome}, 'aviso', false, ${motivo}, 'recusado')`.execute(db);
    return { autentico: false, resultados: [] };
  }
  const espera = opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS;
  const resultados: ResultadoDoCartaoNoTotem[] = [];
  for (const referencia of [...new Set(conferido.cobrancas.map((m) => m.referencia))]) {
    if (!referenciaPresencialValida(referencia)) continue;
    const id = await cobrancaDaReferencia(db, provedor.nome, referencia);
    if (!id) {
      resultados.push({ referencia, resultado: "desconhecida" });
      continue;
    }
    let s: SituacaoPresencial | null;
    try {
      s = await comLimite(provedor.consultarCobranca(referencia), espera);
      if (s && !situacaoPresencialValida(s, referencia)) throw new Error("situação inválida do provedor");
    } catch {
      // A consulta não respondeu: o worker consulta de novo (o aviso não decide nada sozinho).
      resultados.push({ referencia, resultado: "sem_resposta" });
      continue;
    }
    resultados.push({ referencia, resultado: s ? await aplicarSituacao(db, provedor.nome, id, s, "aviso") : "desconhecida" });
  }
  if (!conferido.devolucoes.length) return { autentico: true, resultados };
  // As devoluções também só acordam (H240; revisão do PR 633, L3): vale o que o provedor responde à CONSULTA de cada uma.
  const consultadas: DevolucaoDoProvedor[] = [];
  for (const chave of [...new Set(conferido.devolucoes.map((x) => x.chave))]) {
    try {
      const d = await comLimite(provedor.consultarDevolucao(chave), espera);
      if (d && devolucaoValida(d) && d.chave === chave) consultadas.push(d);
    } catch {
      // Sem resposta: o worker das devoluções consulta de novo.
    }
  }
  return { autentico: true, resultados, devolucoes: consultadas.length ? await tratarDevolucoesDoAviso(db, provedor.nome, consultadas) : [] };
}

// ---------------------------------------------------------------- o worker

/**
 * A conferência do cartão do totem (worker, a cada poucos segundos; como a do Pix do totem): consulta o provedor e aplica o
 * que ele disser.
 *   - "Mandando à maquininha" há mais de 30 s: o provedor conhece e espera, vira "aguardando"; disse o fim, aplica; não
 *     respondeu (ou não conhece): INCERTA, com o aviso "a maquininha não responde" (H248).
 *   - Esperando: aprovado, confirma; fim sem dinheiro, encerra; passou do prazo (com a margem) e o provedor ainda espera: pede
 *     o cancelamento e decide pela consulta seguinte (H243); sem resposta depois do prazo: incerta.
 *   - Incerta: consulta a cada vez até o prazo da dúvida (60 min); cobrado, devolve; o provedor disse o fim sem dinheiro,
 *     falha; acabou o prazo: falha, com alerta para conferir no painel.
 * Um pagamento por vez; o erro de um não derruba a volta. Só as cobranças deste provedor.
 */
export async function conferirCartoesDoTotem(
  db: Banco,
  provedor: ProvedorCartaoPresencial,
  opcoes: { esperaDoProvedorMs?: number; conferencia?: Partial<Record<keyof typeof CARTAO_NO_TOTEM, number>>; parar?: () => boolean } = {},
): Promise<{ pagos: number; encerrados: number; incertos: number; semResposta: number; falhas: number }> {
  const C = { ...CARTAO_NO_TOTEM, ...opcoes.conferencia };
  const espera = opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS;
  const r = { pagos: 0, encerrados: 0, incertos: 0, semResposta: 0, falhas: 0 };
  const lista = (
    await sql<{ id: number; estado: string; txid: string; vencida: boolean; acabou: boolean }>`
      SELECT id, estado, txid, coalesce(expira_em < now() - make_interval(secs => ${C.margemSegundos}), false) AS vencida,
        coalesce(encerrado_em < now() - make_interval(mins => ${C.duvidaMinutos}), false) AS acabou
      FROM loja_pagamento
      WHERE forma = 'cartao_presencial' AND provedor = ${provedor.nome}
        AND ((estado = 'criando' AND criado_em < now() - make_interval(secs => ${C.presoSegundos})) OR estado IN ('aguardando', 'incerto'))
        AND (conferida_em IS NULL OR conferida_em < now() - make_interval(secs => ${C.intervaloSegundos}))
      ORDER BY coalesce(conferida_em, criado_em), id LIMIT ${C.porVolta}`.execute(db)
  ).rows;
  for (const x of lista) {
    if (opcoes.parar?.()) break;
    try {
      // Consultado (ou tentado): vai para o fim da fila, com ou sem resposta (revisão das filas, PR 461).
      await sql`UPDATE loja_pagamento SET conferida_em = clock_timestamp() WHERE id = ${x.id}`.execute(db);
      const consultar = async () => {
        const s = await comLimite(provedor.consultarCobranca(x.txid), espera);
        if (s && !situacaoPresencialValida(s, x.txid)) throw new Error("situação inválida do provedor");
        return s;
      };
      let s: SituacaoPresencial | null | undefined;
      try {
        s = await consultar();
      } catch {
        s = undefined;
      }
      // Passou do prazo e o provedor ainda espera: pede o cancelamento e decide pela consulta seguinte (H243).
      if (s?.situacao === "aguardando" && (x.vencida || x.estado === "incerto")) {
        try {
          await comLimite(provedor.cancelarCobranca(x.txid), espera);
          s = await consultar();
        } catch {
          s = undefined;
        }
      }
      if (s === undefined || s === null) {
        r.semResposta++;
        if (x.estado === "criando" || (x.estado === "aguardando" && x.vencida)) {
          if (await ficarIncerta(db, x.id)) r.incertos++;
        } else if (x.estado === "incerto") {
          if (x.acabou && (await encerrarIncerta(db, x.id, "sem_confirmacao"))) r.encerrados++;
          else await avisarSemResposta(db, x.id);
        }
        continue;
      }
      if ((s.situacao === "aguardando" || s.situacao === "conferir") && x.estado === "aguardando" && x.vencida) {
        if (s.situacao === "conferir") await aplicarSituacao(db, provedor.nome, x.id, s, "conferencia");
        if (await ficarIncerta(db, x.id)) r.incertos++;
        continue;
      }
      if ((s.situacao === "aguardando" || s.situacao === "conferir") && x.estado === "incerto") {
        if (s.situacao === "conferir") await aplicarSituacao(db, provedor.nome, x.id, s, "conferencia");
        if (x.acabou && (await encerrarIncerta(db, x.id, "sem_confirmacao"))) r.encerrados++;
        continue;
      }
      const res = await aplicarSituacao(db, provedor.nome, x.id, s, "conferencia");
      if (res === "pago" || res === "a_devolver") r.pagos++;
      else if (res === "encerrado") r.encerrados++;
    } catch (erro) {
      r.falhas++;
      console.error(JSON.stringify({ nivel: "erro", mensagem: "falha na conferência de um cartão do totem", lojaPagamentoId: x.id, erro: (erro instanceof Error ? erro.message : String(erro)).slice(0, 300) }));
    }
  }
  return r;
}

// ---------------------------------------------------------------- a maquininha do totem (gestão)

const ACAO = "totens.gerenciar" as const;
const esquemaLigar = z
  .object(
    {
      totemId: z.number({ error: "Totem inválido." }).int("Totem inválido.").positive("Totem inválido.").max(2_147_483_647, "Totem inválido."),
      // H291: o identificador do Mercado Pago Point (TIPO__SERIAL), em maiúsculas.
      terminal: z
        .string({ error: MAQUININHA_INVALIDA })
        .max(200, MAQUININHA_INVALIDA)
        .transform(maquininhaNormalizada)
        .refine(maquininhaValida, MAQUININHA_INVALIDA),
    },
    { error: "Dados inválidos." },
  )
  .strict();
const esquemaDesligar = esquemaLigar.pick({ totemId: true });

async function exigirGestorDoTotem(db: Banco, ator: Ator | null, totemId?: number): Promise<Ator & { unidadeId: number }> {
  const a = await exigir(db, ator, ACAO, { tipo: "totem", id: totemId });
  if (!a.sessaoId || a.estacaoId !== null) throw new ErroDeRegra("sem_permissao", "Cuide dos totens entrando com o seu usuário, no seu aparelho (não no tablet da cozinha).");
  if (a.unidadeId === null) throw new ErroDeRegra("dados_invalidos", "Seu usuário não tem unidade.");
  return a as Ator & { unidadeId: number };
}

/**
 * Liga a maquininha a um totem da unidade de quem está logado (quem gerencia os totens, H35). Uma maquininha por totem e um
 * totem por maquininha; a que estava ligada antes ao totem é desligada (se não tiver pagamento esperando). Tudo com autor e
 * hora (RC-17; nada se apaga). `provedor`: o nome do provedor do servidor (nunca o que a tela diz).
 */
export async function ligarMaquininhaAoTotem(db: Banco, ator: Ator | null, provedorNome: string | null, dados: unknown): Promise<{ id: number; totemId: number; terminal: string; ligadoEm: string }> {
  const d = validar(esquemaLigar, dados);
  const a = await exigirGestorDoTotem(db, ator, d.totemId);
  if (!provedorNome) throw new ErroDeRegra("conflito", CARTAO_DO_TOTEM_INDISPONIVEL);
  return db.transaction().execute(async (trx) => {
    const t = (await sql<{ id: number; nome: string }>`SELECT id, nome FROM totem WHERE id = ${d.totemId} AND unidade_id = ${a.unidadeId} AND revogado_em IS NULL AND pareado_em IS NOT NULL FOR UPDATE`.execute(trx)).rows[0];
    if (!t) throw new ErroDeRegra("nao_encontrado", "Totem não encontrado, não pareado ou revogado.");
    const ocupada = (await sql<{ totem_id: number }>`SELECT totem_id FROM totem_terminal WHERE provedor = ${provedorNome} AND terminal = ${d.terminal} AND desligado_em IS NULL FOR UPDATE`.execute(trx)).rows[0];
    if (ocupada && ocupada.totem_id !== d.totemId) throw new ErroDeRegra("conflito", MAQUININHA_EM_OUTRO_TOTEM);
    const atual = (await sql<{ id: number; terminal: string; provedor: string }>`SELECT id, terminal, provedor FROM totem_terminal WHERE totem_id = ${d.totemId} AND desligado_em IS NULL FOR UPDATE`.execute(trx)).rows[0];
    if (atual && atual.terminal === d.terminal && atual.provedor === provedorNome) throw new ErroDeRegra("conflito", "Esta maquininha já está ligada a este totem.");
    // Trocar desliga a de agora na mesma transação (H293); com um pagamento aberto nela, recusado (H294).
    if (atual) await desligarMaquininhaNaTrx(trx, { totemId: d.totemId, por: a.usuarioId, ip: a.ip, motivo: "trocada" });
    const n = (
      await sql<{ id: number; ligado_em: Date }>`INSERT INTO totem_terminal (totem_id, provedor, terminal, ligado_por) VALUES (${d.totemId}, ${provedorNome}, ${d.terminal}, ${a.usuarioId})
        RETURNING id, ligado_em`.execute(trx).catch((e: unknown) => {
          // Duas pessoas ao mesmo tempo (revisão do PR 656, M1): a primeira grava, a segunda esbarra no índice único (23505).
          const x = e as { code?: string; constraint?: string };
          if (x.code === "23505" && x.constraint === "totem_terminal_um_totem_por_terminal") throw new ErroDeRegra("conflito", MAQUININHA_EM_OUTRO_TOTEM);
          if (x.code === "23505" && x.constraint === "totem_terminal_um_por_totem") throw new ErroDeRegra("conflito", TOTEM_MUDOU_DE_MAQUININHA);
          throw e;
        })
    ).rows[0]!;
    await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "totem", alvoId: d.totemId, detalhes: { operacao: "ligar_maquininha", nome: t.nome, terminal: d.terminal, provedor: provedorNome, trocou: !!atual }, ip: a.ip });
    return { id: n.id, totemId: d.totemId, terminal: d.terminal, ligadoEm: new Date(n.ligado_em).toISOString() };
  });
}

/** Desliga a maquininha do totem (com um pagamento aberto nela, recusado: H294). */
export async function desligarMaquininhaDoTotem(db: Banco, ator: Ator | null, dados: unknown): Promise<{ desligada: boolean }> {
  const d = validar(esquemaDesligar, dados);
  const a = await exigirGestorDoTotem(db, ator, d.totemId);
  return db.transaction().execute(async (trx) => {
    // Só o totem da unidade de quem está logado (revisão do PR 656, M3).
    const t = (await sql<{ id: number }>`SELECT id FROM totem WHERE id = ${d.totemId} AND unidade_id = ${a.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
    if (!t) return { desligada: false };
    return { desligada: (await desligarMaquininhaNaTrx(trx, { totemId: d.totemId, por: a.usuarioId, ip: a.ip, motivo: "desligada" })) !== null };
  });
}

/**
 * A maquininha de cada totem pareado e não revogado da unidade de quem está logado (quem gerencia os totens, H35), com o
 * histórico de cada ligação: quem ligou, quando, e quem desligou e quando (H293; nada se apaga). `provedorNome`: o provedor do
 * cartão presencial deste servidor (nulo: o cartão não está ligado aqui; a tela não deixa ligar).
 */
export async function maquininhasDosTotens(db: Banco, ator: Ator | null, provedorNome: string | null): Promise<MaquininhasDosTotens> {
  const a = await exigirGestorDoTotem(db, ator);
  const totens = (
    await sql<{ id: number; nome: string }>`SELECT id, nome FROM totem WHERE unidade_id = ${a.unidadeId} AND pareado_em IS NOT NULL AND revogado_em IS NULL ORDER BY nome, id`.execute(db)
  ).rows;
  const ligacoes = totens.length
    ? (
        await sql<{ id: number; totem_id: number; terminal: string; provedor: string; ligado_por: string; ligado_em: Date; desligado_por: string | null; desligado_em: Date | null }>`
          SELECT x.id, x.totem_id, x.terminal, x.provedor, ul.nome AS ligado_por, x.ligado_em, ud.nome AS desligado_por, x.desligado_em
          FROM totem_terminal x JOIN usuario ul ON ul.id = x.ligado_por LEFT JOIN usuario ud ON ud.id = x.desligado_por
          WHERE x.totem_id = ANY(${totens.map((t) => t.id)}::int[]) ORDER BY x.ligado_em DESC, x.id DESC`.execute(db)
      ).rows
    : [];
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    cartaoLigado: provedorNome !== null,
    provedor: provedorNome,
    totens: totens.map((t) => {
      const historico: LigacaoDaMaquininha[] = ligacoes
        .filter((l) => l.totem_id === t.id)
        .map((l) => ({ id: l.id, terminal: l.terminal, provedor: l.provedor, ligadaPor: l.ligado_por, ligadaEm: iso(l.ligado_em)!, desligadaPor: l.desligado_por, desligadaEm: iso(l.desligado_em) }));
      return { totemId: t.id, totemNome: t.nome, agora: historico.find((l) => l.desligadaEm === null) ?? null, historico };
    }),
  };
}
