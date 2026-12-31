/**
 * Avisos no celular do pedido online (Web Push, RFC 8030, 8291 e 8292; E28 parte 3, decisão 0071; RC-08 "Avisos por
 * notificação a cada mudança de etapa").
 *
 * - **Inscrição** (a loja, papel `erp_loja`): só com o toque do cliente em "Avisar no celular", pelo link do pedido
 *   (o segredo da E27). Liga um aparelho (o endereço do servidor de push do navegador e as chaves públicas dele) a UM
 *   pedido. Pedido de convidado: quem tem o link. Pedido de uma conta: só a conta dona logada, e a inscrição leva a sessão
 *   dela (sai com a conta: "Sair", "Sair de todos", "Apagar a conta", sessão vencida). Vale até o link do pedido vencer.
 * - **Envio** (o worker, `loja-avisos-envio.ts`): a cada poucos segundos, LÊ a etapa de cada pedido com inscrição (a mesma
 *   conta da página do link, decisão 0068) e cria UM aviso por etapa e por inscrição (chave única no banco): reinício,
 *   duas voltas juntas ou dois workers não repetem. Tenta de novo com espera crescente; o servidor de push que diz 404 ou
 *   410 (a inscrição não existe mais) encerra a inscrição; 401/403 (não aceita a chave deste servidor), só duas vezes
 *   seguidas com 15 min entre elas e com a prova de que a chave funciona (outro aviso saiu depois); sem a prova, alerta a
 *   operação.
 * - **Limpeza**: a inscrição terminada (o cliente parou, saiu da conta, o link venceu, o pedido terminou, o servidor
 *   recusou a inscrição ou a chave) perde o endereço e as chaves do aparelho; ficam só a hora e o motivo.
 * - **RC-01**: nada aqui mexe em pedido, estoque, ticket, pagamento ou entrega. Só as três tabelas dos avisos (migração 0087)
 *   e, quando a chave do servidor é recusada sem a prova de que funciona, o alerta da operação na tabela `aviso`
 *   (`loja-avisos-envio.ts`).
 * - **As chaves do Web Push (VAPID)**: a privada é segredo do servidor (só o worker recebe); a pública vai ao navegador.
 *   Geradas no servidor pelo `atualizar.sh` (homologação), como as outras senhas; no desenvolvimento, pelo `pnpm dev`; nos
 *   testes, na hora. Nunca em Git, log, documento ou cérebro. Vão no kit de recuperação (`infra/backup/kit.sh`).
 * - **Para onde o worker manda**: só para os servidores de push dos navegadores (lista fechada, `SERVIDORES_DE_PUSH`), por
 *   HTTPS na porta padrão. O endereço vem do navegador do cliente: sem a lista, alguém poderia fazer o worker chamar um
 *   endereço interno.
 */
import { createECDH, createHash, ECDH } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { traduzirSessaoTerminada } from "./cliente-conta";
import { ErroDeRegra } from "./erros";
import { ItensComErro } from "./itens-com-erro";
import { FORMATO_DO_SEGREDO, lerEtapaDoPedido, linkVale, resumoDoSegredo, situacaoDoPedidoOnline, type EstadoDoPagamentoOnline } from "./loja-acompanhar";
import { LINK_NAO_ENCONTRADO, type EtapaDoPedido } from "./loja-acompanhar-comum";
import {
  AVISOS_SO_NA_CONTA,
  AVISOS_TERMINADOS,
  ETAPAS_COM_AVISO,
  etapaAvisa,
  ORDEM_DO_PASSO,
  type EtapaComAviso,
  type PassoDoAviso,
} from "./loja-avisos-comum";
import type { SituacaoDoPedidoOnline } from "./loja-pagamento-comum";

export * from "./loja-avisos-comum";

// ---------------------------------------------------------------- chaves do Web Push (VAPID, RFC 8292)

export type ChavesDoWebPush = { publica: string; privada: string; contato: string };
type Ambiente = Record<string, string | undefined>;

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const deBase64url = (s: string) => Buffer.from(s, "base64url");

/** A chave pública (ponto P-256 não comprimido, 65 bytes, em base64url sem "="), ou nulo se não for uma. */
function chavePublicaValida(s: string | undefined): string | null {
  if (!s || s.length !== 87 || !BASE64URL.test(s)) return null;
  const b = deBase64url(s);
  if (b.length !== 65 || b[0] !== 4) return null;
  try {
    ECDH.convertKey(b, "prime256v1");
    return s;
  } catch {
    return null;
  }
}

/** A pública que corresponde à privada (32 bytes em base64url), ou nulo se a privada não for uma chave P-256. */
function publicaDaPrivada(privada: string | undefined): string | null {
  if (!privada || privada.length !== 43 || !BASE64URL.test(privada)) return null;
  const b = deBase64url(privada);
  if (b.length !== 32) return null;
  try {
    const e = createECDH("prime256v1");
    e.setPrivateKey(b);
    return e.getPublicKey().toString("base64url");
  } catch {
    return null;
  }
}

const servidorExposto = (env: Ambiente) => env.NODE_ENV === "production" || ["homologacao", "producao", "treino"].includes(env.ERP_AMBIENTE ?? "");

/**
 * As chaves do worker (a privada e a pública). Nulas: avisos desligados (o motivo vai ao log, sem a chave). A pública,
 * quando vem junto, tem de ser a da privada (a loja mostra ao navegador a pública; se forem de pares diferentes, todo aviso
 * seria recusado pelo servidor de push). O contato (RFC 8292: https ou mailto) é obrigatório no servidor exposto.
 */
export function chavesDoWebPush(env: Ambiente = process.env): { chaves: ChavesDoWebPush | null; motivo: string | null } {
  const privada = env.ERP_WEB_PUSH_CHAVE_PRIVADA;
  if (!privada) return { chaves: null, motivo: "sem ERP_WEB_PUSH_CHAVE_PRIVADA" };
  const publica = publicaDaPrivada(privada);
  if (!publica) return { chaves: null, motivo: "ERP_WEB_PUSH_CHAVE_PRIVADA não é uma chave P-256 (32 bytes em base64url)" };
  if (env.ERP_WEB_PUSH_CHAVE_PUBLICA && env.ERP_WEB_PUSH_CHAVE_PUBLICA !== publica)
    return { chaves: null, motivo: "ERP_WEB_PUSH_CHAVE_PUBLICA não é a pública da ERP_WEB_PUSH_CHAVE_PRIVADA" };
  const contato = env.ERP_WEB_PUSH_CONTATO || (servidorExposto(env) ? "" : "https://loja.invalid");
  if (!/^(https:\/\/[^\s/]+|mailto:[^\s@]+@[^\s@]+)/.test(contato)) return { chaves: null, motivo: "ERP_WEB_PUSH_CONTATO faltando ou inválido (https:// ou mailto:)" };
  return { chaves: { publica, privada, contato }, motivo: null };
}

/** A chave pública da loja (a única que a loja recebe). Nula: avisos desligados (o botão não aparece). */
export const chavePublicaDoWebPush = (env: Ambiente = process.env): string | null => chavePublicaValida(env.ERP_WEB_PUSH_CHAVE_PUBLICA);

// ---------------------------------------------------------------- para onde o worker pode mandar

/**
 * Os servidores de push dos navegadores (H6 da decisão 0071). Exato, ou terminado em (começa com "."). Chrome, Edge novo,
 * Samsung Internet e Opera no Android: FCM; Firefox: Mozilla; Safari (Mac e iPhone com o aplicativo instalado): Apple;
 * Edge no Windows: WNS. Navegador com outro servidor não liga os avisos (o link continua atualizando sozinho).
 */
export type ServicoDePush = "google" | "mozilla" | "apple" | "microsoft";
/**
 * O mapa ÚNICO de servidor de push para o serviço (revisão do PR 363, rodada 5, item 3): a lista do que é permitido e o
 * serviço gravado em cada aviso (a prova da chave é por serviço) saem daqui.
 */
export const SERVICO_DO_SERVIDOR: Readonly<Record<string, ServicoDePush>> = {
  "fcm.googleapis.com": "google",
  "updates.push.services.mozilla.com": "mozilla",
  ".push.apple.com": "apple",
  ".notify.windows.com": "microsoft",
};
export const SERVIDORES_DE_PUSH = Object.keys(SERVICO_DO_SERVIDOR);
/** O servidor da lista que atende este host (exato, ou terminado em quando começa com "."), ou nulo. */
const servidorDoHost = (h: string) => SERVIDORES_DE_PUSH.find((s) => (s.startsWith(".") ? h.endsWith(s) && h.length > s.length : h === s)) ?? null;

/** O endereço é de um servidor de push conhecido, por HTTPS na porta padrão, sem usuário nem senha. */
export function endpointPermitido(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1024 || !URL.canParse(endpoint)) return false;
  const u = new URL(endpoint);
  if (u.protocol !== "https:" || u.username || u.password || (u.port !== "" && u.port !== "443")) return false;
  if (!/^https:\/\/[^/?#@\s]+\//.test(endpoint)) return false;
  const h = u.hostname.toLowerCase();
  return servidorDoHost(h) !== null;
}

/** O serviço de push do endereço (pelo mapa `SERVICO_DO_SERVIDOR`), ou nulo se não for de nenhum. */
export function servicoDePush(endpoint: string): ServicoDePush | null {
  if (!endpointPermitido(endpoint)) return null;
  const s = servidorDoHost(new URL(endpoint).hostname.toLowerCase());
  return s ? SERVICO_DO_SERVIDOR[s]! : null;
}

export const resumoDoEndpoint = (endpoint: string) => createHash("sha256").update(`loja-aviso:${endpoint}`, "utf8").digest();

// ---------------------------------------------------------------- o passo do pedido (só leitura)

/** Situações em que o pedido ainda espera a confirmação do pagamento (pode virar pago). */
const ESPERANDO: SituacaoDoPedidoOnline[] = ["gerando", "aguardando_pagamento", "sem_confirmacao"];

const PASSO_DA_ETAPA: Record<EtapaDoPedido, PassoDoAviso> = {
  recebido: "pago",
  na_fila: "pago",
  em_preparo: "em_preparo",
  pronto: "pronto",
  pronto_para_retirada: "pronto_para_retirada",
  saiu_para_entrega: "saiu_para_entrega",
  entregue: "entregue",
};

export type PassoDoPedido = {
  /** O passo de agora (nulo: o pedido não anda mais e não avisa: cancelado, devolvido, vencido...). */
  passo: PassoDoAviso | null;
  /** Não há mais nada a avisar depois deste passo. */
  terminou: boolean;
  /** Na fatura do convênio ("pedido confirmado" em vez de "pagamento confirmado"). */
  naFatura: boolean;
  /**
   * Na entrega, a vez que o pedido está na rua (1ª, 2ª... saída; E29 parte 4, nota B4): a 2ª saída, depois de um Não
   * entregue, avisa de novo "saiu para entrega". 1 fora da rua.
   */
  saida?: number;
};

type LinhaDoPedido = {
  pedido_id: number;
  unidade_id: number;
  receber: "entrega" | "retirada";
  estado: EstadoDoPagamentoOnline | null;
  motivo: string | null;
  fim: "fechado" | "cancelado" | null;
};

/** O passo de um pedido online para os avisos, pelo que está gravado (pagamento e a etapa da página do link). */
export async function passoDoPedido(db: Banco, o: LinhaDoPedido): Promise<PassoDoPedido> {
  const situacao = situacaoDoPedidoOnline(o.estado, o.motivo, o.fim === "cancelado");
  if (ESPERANDO.includes(situacao)) return { passo: "aguardando", terminou: false, naFatura: false, saida: 1 };
  if (situacao !== "pago" && situacao !== "na_fatura") return { passo: null, terminou: true, naFatura: false, saida: 1 };
  const { etapa, saidas } = await lerEtapaDoPedido(db, { pedidoId: o.pedido_id, unidadeId: o.unidade_id, receber: o.receber, fechado: o.fim === "fechado" });
  const passo = PASSO_DA_ETAPA[etapa];
  // Depois do "pronto para retirada" (retirada), nenhuma etapa avisa mais. Na entrega (E29 parte 4, nota B4), o pedido na
  // rua ainda pode voltar (Não entregue) e sair de novo: a inscrição só termina no Entregue (ou no fim do pedido).
  const terminou = o.receber === "entrega" ? ORDEM_DO_PASSO[passo] >= ORDEM_DO_PASSO.entregue : ORDEM_DO_PASSO[passo] >= ORDEM_DO_PASSO.saiu_para_entrega;
  return { passo, terminou, naFatura: situacao === "na_fatura", saida: passo === "saiu_para_entrega" ? Math.max(1, saidas) : 1 };
}

/**
 * Na hora de enviar (revisão do PR 363, item 2): o aviso da `etapa` ainda vale se o pedido está nela ou já passou dela (a
 * etapa que ficou para trás o `prepararAvisos` já marca como superada). Se o pedido VOLTOU para antes dela (a cozinha
 * desfez o "pronto") ou não anda mais (cancelado), não vale: vira "superado", e só um aviso novo, quando o pedido chegar de
 * novo à etapa, avisa.
 */
export const avisoAindaVale = (agora: PassoDoPedido, etapa: EtapaComAviso): boolean => agora.passo !== null && ORDEM_DO_PASSO[agora.passo] >= ORDEM_DO_PASSO[etapa];

const DADOS_DO_PEDIDO = sql`o.pedido_id, p.unidade_id, o.receber, lp.estado, lp.motivo, f.situacao AS fim`;
const JUNTAR_O_PEDIDO = sql`JOIN pedido p ON p.id = o.pedido_id LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id LEFT JOIN pedido_fim f ON f.pedido_id = o.pedido_id`;

// ---------------------------------------------------------------- inscrição (a loja)

/** Quantos aparelhos podem receber os avisos de um mesmo pedido ao mesmo tempo (H5). */
export const APARELHOS_POR_PEDIDO = 5;

/** De base64 (com ou sem "=", com "+/" ou "-_") para base64url sem "=". */
const paraBase64url = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const INSCRICAO_INVALIDA = "Não deu para ligar os avisos neste navegador.";
const esquemaDaInscricao = z
  .object(
    {
      endpoint: z.string({ error: INSCRICAO_INVALIDA }).max(1024, INSCRICAO_INVALIDA),
      // O navegador manda; não usamos (a inscrição vale até o link vencer).
      expirationTime: z.number({ error: INSCRICAO_INVALIDA }).nullable().optional(),
      keys: z.object({ p256dh: z.string({ error: INSCRICAO_INVALIDA }).max(100, INSCRICAO_INVALIDA), auth: z.string({ error: INSCRICAO_INVALIDA }).max(40, INSCRICAO_INVALIDA) }, { error: INSCRICAO_INVALIDA }).strict(),
    },
    { error: INSCRICAO_INVALIDA },
  )
  .strict();

/** A inscrição que o navegador deu (`PushSubscription.toJSON()`), conferida: servidor conhecido, chaves no tamanho certo. */
export function lerInscricao(dados: unknown): { endpoint: string; p256dh: string; auth: string } {
  const v = esquemaDaInscricao.safeParse(dados);
  if (!v.success) throw new ErroDeRegra("dados_invalidos", INSCRICAO_INVALIDA);
  const { endpoint } = v.data;
  if (!endpointPermitido(endpoint)) throw new ErroDeRegra("dados_invalidos", INSCRICAO_INVALIDA);
  const p256dh = chavePublicaValida(paraBase64url(v.data.keys.p256dh));
  const auth = paraBase64url(v.data.keys.auth);
  if (!p256dh || auth.length !== 22 || !BASE64URL.test(auth) || deBase64url(auth).length !== 16) throw new ErroDeRegra("dados_invalidos", INSCRICAO_INVALIDA);
  return { endpoint, p256dh, auth };
}

type PedidoDoLink = LinhaDoPedido & { id: number; conta_id: number | null };

async function pedidoDoLink(db: Banco, segredo: unknown): Promise<PedidoDoLink> {
  if (typeof segredo !== "string" || !FORMATO_DO_SEGREDO.test(segredo)) throw new ErroDeRegra("nao_encontrado", LINK_NAO_ENCONTRADO);
  const o = (
    await sql<PedidoDoLink>`
      SELECT o.id, o.conta_id, ${DADOS_DO_PEDIDO}
      FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id ${JUNTAR_O_PEDIDO}
      WHERE l.resumo = ${resumoDoSegredo(segredo)} AND ${linkVale()}`.execute(db)
  ).rows[0];
  // Código errado, de outro formato, vencido ou da conta apagada: a mesma resposta (decisão 0068).
  if (!o) throw new ErroDeRegra("nao_encontrado", LINK_NAO_ENCONTRADO);
  return o;
}

/** Quem pede, pelo cookie da conta deste aparelho (nulos: sem conta logada), e o segredo da sessão dela (Segurança S8g, 0237). */
export type QuemPedeOsAvisos = { contaId: number | null; sessaoId: string | null; segredo?: string | null };

/**
 * "Avisar no celular": liga este aparelho aos avisos do pedido do link. Devolve a `ref` da inscrição (o aparelho guarda,
 * junto do link, para abrir o pedido ao tocar no aviso). O mesmo aparelho pedindo de novo recebe a mesma inscrição.
 * - link errado ou vencido: "não encontrado" (a mesma resposta do link);
 * - pedido de uma conta: só a conta dona logada (a inscrição leva a sessão: sai com a conta);
 * - pedido que não anda mais (entregue, pronto para retirada, cancelado, devolvido...): recusado. Na entrega, com o pedido na
 *   rua, é aceito (E29 parte 4: ele ainda pode voltar e sair de novo); a saída daquele momento conta como já vista (a página
 *   mostrava), e só uma saída DEPOIS do toque avisa "saiu de novo para entrega" (revisão do PR 415, B2);
 * - no máximo `APARELHOS_POR_PEDIDO` aparelhos ao mesmo tempo.
 * Só grava a inscrição (RC-01).
 */
export async function inscreverParaAvisos(db: Banco, segredo: unknown, dados: unknown, quem: QuemPedeOsAvisos): Promise<{ ref: string }> {
  const o = await pedidoDoLink(db, segredo);
  const insc = lerInscricao(dados);
  if (o.conta_id !== null && (quem.contaId !== o.conta_id || !quem.sessaoId)) throw new ErroDeRegra("sem_permissao", AVISOS_SO_NA_CONTA);
  const sessaoId = o.conta_id === null ? null : quem.sessaoId;
  const agora = await passoDoPedido(db, o);
  if (agora.passo === null || agora.terminou) throw new ErroDeRegra("conflito", AVISOS_TERMINADOS);
  const resumo = resumoDoEndpoint(insc.endpoint);
  // A sessão terminou no meio (outra aba saiu): "Entre na sua conta de novo", nunca o erro cru (revisão do PR 806, L3).
  return db
    .transaction()
    .execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_aviso:${o.id}`}))`.execute(trx);
    // O link do pedido e, no pedido da conta, o segredo da sessão dela, nesta transação (Segurança S8g, migração 0237).
    await sql`SELECT set_config('erp.loja_link', ${segredo as string}, true)`.execute(trx);
    if (sessaoId !== null) await sql`SELECT set_config('erp.loja_sessao', ${quem.segredo ?? ""}, true)`.execute(trx);
    const ativas = (
      await sql<{ ref: string; resumo: Buffer; sessao_id: string | null }>`
        SELECT i.ref, i.endpoint_resumo AS resumo, i.sessao_id FROM loja_aviso_inscricao i
        WHERE i.loja_pedido_id = ${o.id} AND NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)`.execute(trx)
    ).rows;
    const mesma = ativas.find((a) => Buffer.compare(a.resumo, resumo) === 0 && (a.sessao_id === null ? sessaoId === null : String(a.sessao_id) === String(sessaoId)));
    if (mesma) return { ref: mesma.ref };
    if (ativas.length >= APARELHOS_POR_PEDIDO) throw new ErroDeRegra("conflito", "Este pedido já tem avisos ligados em muitos aparelhos. Desligue em um deles ou acompanhe pelo link.");
    const r = await sql<{ ref: string }>`
      INSERT INTO loja_aviso_inscricao (loja_pedido_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
      VALUES (${o.id}, ${sessaoId}, ${insc.endpoint}, ${insc.p256dh}, ${insc.auth}, ${resumo}, ${agora.passo})
      RETURNING ref`.execute(trx);
    return { ref: r.rows[0]!.ref };
    })
    .catch(traduzirSessaoTerminada);
}

const esquemaDoParar = z.object({ endpoint: z.string({ error: INSCRICAO_INVALIDA }).max(1024, INSCRICAO_INVALIDA) }, { error: INSCRICAO_INVALIDA }).strict();

/**
 * "Parar os avisos" deste aparelho para o pedido do link (o aparelho manda o endereço da inscrição dele; só ele sabe).
 * Responde igual se não havia inscrição. Link errado ou vencido: "não encontrado".
 */
export async function pararAvisos(db: Banco, segredo: unknown, dados: unknown): Promise<{ ok: true }> {
  const o = await pedidoDoLink(db, segredo);
  const v = esquemaDoParar.safeParse(dados);
  if (!v.success) throw new ErroDeRegra("dados_invalidos", INSCRICAO_INVALIDA);
  // Com o segredo do link do pedido nesta transação (Segurança S8e, migração 0227).
  await db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('erp.loja_link', ${segredo as string}, true)`.execute(trx);
    await sql`
      INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo)
      SELECT i.id, 'cliente' FROM loja_aviso_inscricao i
      WHERE i.loja_pedido_id = ${o.id} AND i.endpoint_resumo = ${resumoDoEndpoint(v.data.endpoint)}
        AND NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)
      ON CONFLICT DO NOTHING`.execute(trx);
  });
  return { ok: true };
}

/**
 * "Os avisos deste aparelho estão ligados para ESTE pedido?" (revisão do PR 363, rodada 2, item 7). A página pergunta ao
 * abrir, com o endereço da inscrição de agora do navegador (só o aparelho sabe): a ligação guardada no aparelho e a mesma
 * chave pública não bastam, porque a inscrição do navegador pode ter sido refeita (outro endereço, ligada a outro pedido)
 * ou terminada no servidor (o servidor de push recusou, o link venceu). A resposta é só sim ou não; o servidor compara o
 * RESUMO do endereço (a loja não lê o endereço de ninguém). Link errado ou vencido: "não encontrado" (a mesma do link).
 */
export async function avisosLigadosNoAparelho(db: Banco, segredo: unknown, dados: unknown): Promise<{ ligados: boolean }> {
  const o = await pedidoDoLink(db, segredo);
  const v = esquemaDoParar.safeParse(dados);
  if (!v.success) throw new ErroDeRegra("dados_invalidos", INSCRICAO_INVALIDA);
  const r = await sql<{ x: number }>`
    SELECT 1 AS x FROM loja_aviso_inscricao i
    WHERE i.loja_pedido_id = ${o.id} AND i.endpoint_resumo = ${resumoDoEndpoint(v.data.endpoint)}
      AND NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)
    LIMIT 1`.execute(db);
  return { ligados: r.rows.length > 0 };
}

/**
 * A conta saiu: os avisos dos pedidos dela param na hora (o worker também confere a sessão a cada envio: a sessão vencida
 * ou encerrada por outro caminho para os avisos do mesmo jeito). `sessaoId`: só este aparelho ("Sair"); `contaId`: todos
 * ("Sair de todos", "Apagar a conta"). Pode rodar dentro da transação de quem chama.
 */
export async function encerrarAvisosDaConta(db: Banco, de: { sessaoId: string } | { contaId: number }): Promise<void> {
  const filtro = "sessaoId" in de ? sql`i.sessao_id = ${de.sessaoId}` : sql`i.sessao_id IN (SELECT s.id FROM cliente_sessao s WHERE s.conta_id = ${de.contaId})`;
  await sql`
    INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo)
    SELECT i.id, 'saiu_da_conta' FROM loja_aviso_inscricao i
    WHERE ${filtro} AND NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)
    ON CONFLICT DO NOTHING`.execute(db);
}

// ---------------------------------------------------------------- o worker: encerrar, limpar e preparar os avisos

/** A sessão da conta (quando a inscrição tem) ainda vale. */
const sessaoVale = sql`(i.sessao_id IS NULL OR EXISTS (SELECT 1 FROM cliente_sessao s WHERE s.id = i.sessao_id AND s.encerrada_em IS NULL AND s.expira_em > now()))`;
const semFim = sql`NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)`;

/**
 * Encerra as inscrições cujo link venceu ou cuja sessão da conta terminou, marca os avisos pendentes delas como "sem
 * inscrição" e apaga o endereço e as chaves do aparelho de toda inscrição terminada. Roda a cada 5 s: só olha as que ainda
 * têm os dados do aparelho (o índice parcial `limpa_em IS NULL`); a já limpa sempre tem fim. `agora` só nos testes.
 */
export async function encerrarELimparAvisos(db: Banco, agora: Date | null = null): Promise<{ encerradas: number; limpas: number }> {
  const venceu = await sql`
    INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo)
    SELECT i.id, CASE WHEN ${sessaoVale} THEN 'link_vencido' ELSE 'saiu_da_conta' END
    FROM loja_aviso_inscricao i JOIN loja_pedido o ON o.id = i.loja_pedido_id
    WHERE i.limpa_em IS NULL AND ${semFim} AND (NOT ${linkVale(agora)} OR NOT ${sessaoVale})
    ON CONFLICT DO NOTHING`.execute(db);
  await sql`
    UPDATE loja_aviso_envio e SET situacao = 'sem_inscricao', terminado_em = clock_timestamp()
    WHERE e.situacao = 'pendente' AND EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = e.inscricao_id)`.execute(db);
  const limpas = await sql`
    UPDATE loja_aviso_inscricao i SET endpoint = NULL, p256dh = NULL, auth = NULL, limpa_em = clock_timestamp()
    WHERE i.limpa_em IS NULL AND NOT ${semFim}`.execute(db);
  return { encerradas: Number(venceu.numAffectedRows ?? 0), limpas: Number(limpas.numAffectedRows ?? 0) };
}

/** Etapas de ordem menor que `passo` (o aviso pendente delas ficou velho: o pedido já passou). */
const etapasAntesDe = (passo: PassoDoAviso) => ETAPAS_COM_AVISO.filter((e) => ORDEM_DO_PASSO[e] < ORDEM_DO_PASSO[passo]);

/**
 * Lê o passo de cada pedido com inscrição ativa e cria o aviso da etapa nova (um por etapa e por inscrição: a chave única
 * do banco e a trava da inscrição seguram duas voltas juntas). Nunca avisa o que a pessoa já viu (a etapa do toque), nem
 * para trás (a cozinha desfez um "pronto"), nem uma etapa pulada (o pedido foi de "pago" direto a "pronto": só "pronto").
 * O aviso pendente de uma etapa que ficou para trás vira "superado". Sem mais nada a avisar, a inscrição termina ("pedido
 * terminou"). `limite`: quantos pedidos por volta.
 *
 * Revisão do PR 363, item 1 (dois workers): cada inscrição é preparada numa transação que TRAVA a linha dela (`FOR
 * UPDATE`) e só DEPOIS lê as etapas já avisadas e os avisos pendentes. Sem isso, dois workers liam "nenhum pendente", um
 * criava o último aviso, o outro esbarrava na chave única e gravava "pedido terminou": o último aviso nunca saía. O fim,
 * além disso, só é gravado se a mesma consulta não achar aviso pendente (essa corrida, cada proteção sozinha segura).
 * A trava segura também o que o `NOT EXISTS` sozinho não segura (rodada 2 da revisão, item 5): o passo do pedido é lido
 * FORA da transação; um worker que leu "em preparo" um instante antes de a cozinha marcar "pronto" chegaria aqui depois
 * de outro worker já ter criado o "pronto" (ainda não gravado de vez). Sem a trava, ele não via o "pronto" e criava o
 * "em preparo", que sairia DEPOIS do "pronto". Com a trava, espera, lê o "pronto" e não cria nada (teste próprio).
 *
 * Revisão do PR 363, item 2: o aviso "superado" porque o pedido VOLTOU (a cozinha desfez o "pronto" que esperava nova
 * tentativa; `enviarAvisosPendentes` confere na hora de enviar) não conta como etapa avisada: quando o pedido chega de
 * novo à etapa, nasce outro aviso dela (a chave única vale só para os avisos que não foram superados).
 *
 * A inscrição que dá erro não segura as seguintes: conta em `comErro` (e a primeira, com a mensagem, em `erro`) e a próxima
 * volta tenta de novo.
 */
export async function prepararAvisos(db: Banco, limite = 200): Promise<{ criados: number; superados: number; terminadas: number; comErro: number; erro: string | null }> {
  const inscricoes = (
    await sql<{ id: number; loja_pedido_id: number; etapa_inicial: PassoDoAviso } & LinhaDoPedido>`
      SELECT i.id, i.loja_pedido_id, i.etapa_inicial, ${DADOS_DO_PEDIDO}
      FROM loja_aviso_inscricao i JOIN loja_pedido o ON o.id = i.loja_pedido_id ${JUNTAR_O_PEDIDO}
      WHERE ${semFim} AND i.limpa_em IS NULL
        AND i.loja_pedido_id IN (SELECT DISTINCT x.loja_pedido_id FROM loja_aviso_inscricao x
                                 WHERE x.limpa_em IS NULL AND NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim y WHERE y.inscricao_id = x.id)
                                 ORDER BY x.loja_pedido_id LIMIT ${limite})
      ORDER BY i.id`.execute(db)
  ).rows;
  const passos = new Map<number, PassoDoPedido>();
  let criados = 0;
  let superados = 0;
  let terminadas = 0;
  const erros = new ItensComErro();
  for (const i of inscricoes)
    await erros.tentar(`inscrição ${i.id}`, async () => {
      let agora = passos.get(i.loja_pedido_id);
      // O passo é lido FORA da transação (o pool do worker é pequeno: a transação usa só a conexão dela).
      if (!agora) passos.set(i.loja_pedido_id, (agora = await passoDoPedido(db, i)));
      const passo = agora;
      const r = await db.transaction().execute((trx) => prepararUmaInscricao(trx, i, passo));
      criados += r.criados;
      superados += r.superados;
      terminadas += r.terminadas;
    });
  return { criados, superados, terminadas, comErro: erros.total, erro: erros.primeiro };
}

/** Uma inscrição, dentro da transação, com a linha dela travada (item 1 da revisão do PR 363). */
async function prepararUmaInscricao(
  trx: Banco,
  i: { id: number; etapa_inicial: PassoDoAviso; receber: "entrega" | "retirada" },
  agora: PassoDoPedido,
): Promise<{ criados: number; superados: number; terminadas: number }> {
  const r = { criados: 0, superados: 0, terminadas: 0 };
  // A trava: outro worker preparando esta inscrição espera aqui. O que decide vem na consulta SEGUINTE (lida depois da
  // trava, já com o que o outro gravou).
  await sql`SELECT 1 FROM loja_aviso_inscricao WHERE id = ${i.id} FOR UPDATE`.execute(trx);
  const estado = (
    await sql<{ etapas: EtapaComAviso[] | null; saidas: number | null; saidas_antes: number; viva: boolean }>`
      SELECT (SELECT array_agg(e.etapa) FROM loja_aviso_envio e WHERE e.inscricao_id = i.id AND e.situacao <> 'superado') AS etapas,
        (SELECT max(e.saida)::int FROM loja_aviso_envio e WHERE e.inscricao_id = i.id AND e.situacao <> 'superado' AND e.etapa = 'saiu_para_entrega') AS saidas,
        -- As saídas que já tinham saído quando a pessoa ligou os avisos (a página mostrava): nunca avisam (revisão do PR 415, B2).
        (SELECT count(*)::int FROM loja_pedido o JOIN entrega en ON en.pedido_id = o.pedido_id
           JOIN entrega_evento x ON x.entrega_id = en.id AND x.tipo = 'saiu'
         WHERE o.id = i.loja_pedido_id AND x.em <= i.criada_em) AS saidas_antes,
        (i.limpa_em IS NULL AND ${semFim}) AS viva
      FROM loja_aviso_inscricao i WHERE i.id = ${i.id}`.execute(trx)
  ).rows[0];
  if (!estado?.viva) return r;
  const ja = Math.max(ORDEM_DO_PASSO[i.etapa_inicial], ...(estado.etapas ?? []).map((e) => ORDEM_DO_PASSO[e]));
  if (agora.passo !== null) {
    if (etapaAvisa(i.receber, agora.passo) && ORDEM_DO_PASSO[agora.passo] > ja) {
      const x = await sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa, saida) VALUES (${i.id}, ${agora.passo}, ${agora.passo === "saiu_para_entrega" ? (agora.saida ?? 1) : 1}) ON CONFLICT DO NOTHING`.execute(trx);
      r.criados += Number(x.numAffectedRows ?? 0);
    } else if (agora.passo === "saiu_para_entrega" && i.receber === "entrega" && (agora.saida ?? 1) > 1) {
      // Nova saída (E29 parte 4, nota B4): o pedido voltou com Não entregue e saiu de novo. Um aviso por saída: a que a pessoa
      // já viu é a maior já avisada ou a última que tinha saído quando ela ligou os avisos (contada pela hora do Saí no
      // servidor; ligar com o pedido na 2ª saída não avisa essa mesma saída; revisão do PR 415, B2).
      const vista = Math.max(estado.saidas_antes, estado.saidas ?? 0);
      if (agora.saida! > vista) {
        const x = await sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa, saida) VALUES (${i.id}, 'saiu_para_entrega', ${agora.saida!}) ON CONFLICT DO NOTHING`.execute(trx);
        r.criados += Number(x.numAffectedRows ?? 0);
      }
    }
    const velhas = etapasAntesDe(agora.passo);
    if (velhas.length) {
      const x = await sql`
        UPDATE loja_aviso_envio SET situacao = 'superado', terminado_em = clock_timestamp()
        WHERE inscricao_id = ${i.id} AND situacao = 'pendente' AND etapa IN (${sql.join(velhas)})`.execute(trx);
      r.superados += Number(x.numAffectedRows ?? 0);
    }
  } else {
    // O pedido não anda mais (cancelado, devolvido...): nada pendente sai.
    const x = await sql`UPDATE loja_aviso_envio SET situacao = 'superado', terminado_em = clock_timestamp() WHERE inscricao_id = ${i.id} AND situacao = 'pendente'`.execute(trx);
    r.superados += Number(x.numAffectedRows ?? 0);
  }
  if (agora.terminou) {
    // Só termina sem aviso pendente, conferido NA MESMA consulta que grava o fim.
    const x = await sql`
      INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo)
      SELECT ${i.id}, 'pedido_terminou'
      WHERE NOT EXISTS (SELECT 1 FROM loja_aviso_envio e WHERE e.inscricao_id = ${i.id} AND e.situacao = 'pendente')
      ON CONFLICT DO NOTHING`.execute(trx);
    r.terminadas += Number(x.numAffectedRows ?? 0);
  }
  return r;
}
