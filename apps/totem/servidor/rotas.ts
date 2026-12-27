/**
 * As rotas do totem (decisão 0066, PR T2a; skill pagina-publica). Toda regra fica no domínio (totens.ts, totem-pedido.ts);
 * aqui só HTTP:
 *   - TODA rota (menos o pareamento) começa por `exigirTotem` com o token do cookie `__Host-erp_totem`: totem revogado,
 *     token inventado ou de outra unidade é recusado e registrado (com teto por janela, totens.ts);
 *   - sem cookie nenhum (não é totem), o limite por IP vem ANTES do banco e da auditoria;
 *   - limite de requisições POR APARELHO (o totem do token), em memória, e um fusível geral por rota (todos os totens saem
 *     pelo mesmo IP; decisão 0066, item 5). No "Pagar", os limites do aparelho também ficam no banco (H40);
 *   - origem conferida e corpo pequeno no POST; resposta sem cache e fora da busca; erro sem detalhe interno;
 *   - o banco pelo papel `erp_totem` (DATABASE_URL_TOTEM); o Pix pelo provedor do AMBIENTE (nunca o que a tela diz).
 * A confirmação do pagamento NÃO passa por aqui: só pelo aviso autenticado do provedor (gestão) e pela conferência do worker.
 */
import QRCode from "qrcode";
import { sql, type Banco } from "@erp/banco";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import {
  acharCobrancaDoTotem,
  cancelarNoTotem,
  cardapioDoTotem,
  cartaoNoTotem,
  confirmarContaNoTotem,
  desconectarContaDoTotem,
  enderecoDoQrDaConta,
  ErroDeRegra,
  exigirTotem,
  exigirTv,
  filaDaTvConferida,
  hashToken,
  pagarNoTotem,
  parearTotem,
  parearTv,
  pedirConfirmacaoNoTotem,
  provedorPixDoAmbiente,
  qrDaContaNoTotem,
  revisarNoTotem,
  situacaoDaConfirmacaoNoTotem,
  situacaoDaContaNoTotem,
  situacaoNoTotem,
  type ProvedorPix,
  type TotemNoServidor,
} from "@erp/dominio";
import { bancoDoTotem } from "./banco";
import { provedorDoCartao } from "./cartao";
import type {
  CancelamentoNaResposta,
  CardapioNaResposta,
  CobrancaNaResposta,
  ComHora,
  ConfirmacaoNaResposta,
  ContaNaResposta,
  FilaDoPainelNaResposta,
  PagamentoNaResposta,
  PainelPareadoNaResposta,
  PareadoNaResposta,
  ProcuraNaResposta,
  QrDaContaNaResposta,
  RevisaoNaResposta,
  SemHora,
  SituacaoDaConfirmacaoNaResposta,
} from "./formato";
import { conferirOrigem, cookieDaTv, cookieDoTotem, corpoJson, ipDe, json as jsonSemTipo, respostaDeErro, tokenDaTv, tokenDoTotem } from "./http";

/** A resposta de cada rota no formato que a tela lê (formato.ts): cada rota diz o seu (sem dizer, não monta), e `pnpm tipos` confere. */
const json = <Formato = never>(dados: NoInfer<Formato>, status?: number, cabecalhos?: HeadersInit) => jsonSemTipo(dados, status, cabecalhos);

/** Um pedido com 30 linhas, cada uma com escolhas e observação, cabe com folga. */
const CORPO_MAXIMO = 16 * 1024;
const FORA_DO_AR = "O totem está fora do ar agora. Peça no caixa, por favor.";

let obterBanco: () => Banco | null = bancoDoTotem;
/** Os testes trocam o banco. */
export function usarBanco(fn: () => Banco | null) {
  obterBanco = fn;
  limites.clear();
}
let obterPix: (db: Banco) => ProvedorPix | null = (db) => provedorPixDoAmbiente(db).provedor;
/** Os testes trocam o provedor. */
export function usarPix(fn: (db: Banco) => ProvedorPix | null) {
  obterPix = fn;
}

/**
 * Por minuto, por aparelho, e o fusível geral (todos os totens somados). A tela do Pix pergunta a situação a cada 2 s (30 por
 * minuto). O pareamento conta por IP (antes de parear não existe aparelho; o banco tem o limite de verdade, H37).
 */
export const LIMITES = {
  parear: { porChave: 10, todos: 600 },
  /** Quem chama sem o cookie do totem, por IP, somando todas as rotas do aparelho. Não gasta o limite de nenhum totem. */
  semTotem: { porChave: 60, todos: 6_000 },
  cardapio: { porChave: 60, todos: 6_000 },
  revisar: { porChave: 60, todos: 6_000 },
  pagar: { porChave: 10, todos: 1_200 },
  pagamento: { porChave: 60, todos: 12_000 },
  cancelar: { porChave: 20, todos: 2_400 },
  procurar: { porChave: 20, todos: 2_400 },
  // A conta do app (PR T3b; ligadas na parte 2a). O QR: no banco, 30 a cada 10 minutos por totem (H73). A situação: a tela
  // pergunta a cada 2 s com o QR aberto e a cada 5 s com a conta ligada (30 por minuto, com folga).
  contaQr: { porChave: 20, todos: 2_400 },
  conta: { porChave: 60, todos: 12_000 },
  contaConfirmar: { porChave: 20, todos: 2_400 },
  contaSair: { porChave: 30, todos: 3_600 },
  // O desconto e a troca (PR T3b parte 2b): pedir a confirmação no celular é um toque raro; a situação, a cada 2 s enquanto a
  // tela mostra os 2 dígitos (30 por minuto, com folga).
  contaConfirmacao: { porChave: 20, todos: 2_400 },
  contaConfirmacaoSituacao: { porChave: 60, todos: 12_000 },
  // A TV de retirada (decisão 0077). O pareamento, como o do totem: por IP (o banco tem o limite de verdade). A fila: a TV
  // pergunta a cada 5 s (12 por minuto; PAINEL_PERGUNTA_A_CADA_SEGUNDOS); 30 por minuto por TV dão folga para recarregar a
  // página e para a rede que segura e depois manda junto, sem deixar uma TV com defeito martelar o banco. O fusível de todas
  // as TVs somadas (1.500 por minuto: 50 TVs no ritmo normal, mais que qualquer loja) protege o banco de uma enxurrada.
  // Sem o cookie da TV, por IP, antes do banco (60 por minuto, à parte do "semTotem": não gasta o limite do totem).
  painelParear: { porChave: 10, todos: 600 },
  painelFila: { porChave: 30, todos: 1_500 },
  semTv: { porChave: 60, todos: 6_000 },
} satisfies Record<string, { porChave: number; todos: number }>;
type Rota = keyof typeof LIMITES;
const limites = new Map<Rota, { porChave: LimitePorMinuto; todos: LimitePorMinuto }>();

function limitar(rota: Rota, chave: string) {
  let l = limites.get(rota);
  if (!l) limites.set(rota, (l = { porChave: new LimitePorMinuto(LIMITES[rota].porChave), todos: new LimitePorMinuto(LIMITES[rota].todos) }));
  // Primeiro o do aparelho: quem passou do próprio não gasta o fusível de todos.
  if (!l.porChave.permitir(chave) || !l.todos.permitir("todos")) throw new ErroDeRegra("bloqueado", "Muitos toques seguidos. Espere um minuto e tente de novo.");
}

/**
 * O limite de quem chama SEM o cookie do totem, por IP, somando todas as rotas do aparelho (`LIMITES.semTotem`), antes do banco
 * e da auditoria. As rotas dos arquivos próprios (rotas-<assunto>.ts) usam este mesmo, para um estranho não ganhar outra cota.
 */
export function limitarSemTotem(req: Request): void {
  limitar("semTotem", `ip:${ipDe(req) ?? "desconhecido"}`);
}

function banco(): Banco {
  const db = obterBanco();
  if (!db) throw new ErroDeRegra("conflito", FORA_DO_AR);
  return db;
}

/**
 * A unidade deste servidor do totem (ERP_TOTEM_UNIDADE): totem de outra unidade é recusado. Valor inválido derruba o servidor
 * (nenhuma rota responde); na produção (ERP_AMBIENTE=producao) ela é obrigatória (revisão do PR T2a, BAIXO 6). Fora da
 * produção, sem ela, vale a unidade do próprio totem.
 */
export function unidadeDoServidor(env: Record<string, string | undefined> = process.env): number | undefined {
  const v = env.ERP_TOTEM_UNIDADE;
  if (v === undefined || v === "") {
    if (env.ERP_AMBIENTE === "producao") throw new Error("ERP_TOTEM_UNIDADE é obrigatória na produção (a unidade deste servidor do totem).");
    return undefined;
  }
  if (!/^[1-9][0-9]{0,9}$/.test(v) || Number(v) > 2_147_483_647) throw new Error("ERP_TOTEM_UNIDADE inválida: use o número da unidade (ex.: 1).");
  return Number(v);
}

/**
 * Na partida do servidor do totem (instrumentation.ts; 3ª revisão do PR T2a, BAIXO 7): com ERP_TOTEM_UNIDADE, a unidade tem
 * de existir no banco. Não existe (ou o banco não responde): erro com a frase do que fazer, e o servidor não sobe. Sem a
 * variável fora da produção, nada a conferir (vale a unidade do próprio totem).
 */
export async function conferirUnidadeAoLigar(db: Banco, env: Record<string, string | undefined> = process.env): Promise<number | undefined> {
  const unidade = unidadeDoServidor(env);
  if (unidade === undefined) return undefined;
  const achou = (await sql<{ id: number }>`SELECT id FROM unidade WHERE id = ${unidade}`.execute(db)).rows.length > 0;
  if (!achou)
    throw new Error(
      `ERP_TOTEM_UNIDADE=${unidade}: essa unidade não existe no banco. Confira o número da unidade (ou faça o primeiro acesso, que cria a unidade) e suba o totem de novo.`,
    );
  return unidade;
}

/** O totem do cookie (recusa e registra se não valer) e o limite da rota por aparelho. */
async function doTotem(req: Request, db: Banco, rota: Rota): Promise<TotemNoServidor> {
  const unidade = unidadeDoServidor();
  const token = tokenDoTotem(req);
  // Sem cookie não é totem: conta por IP antes de tocar no banco. Com cookie, não: os totens saem pelo mesmo IP da loja (e do
  // wi-fi dos clientes), e um estranho ali não pode travar o totem de verdade.
  if (!token) limitarSemTotem(req);
  const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
  limitar(rota, `totem:${totem.id}`);
  return { ...totem, tokenResumo: hashToken(token!) };
}

const idDaRota = (texto: string) => (/^[1-9][0-9]{0,9}$/.test(texto) ? Number(texto) : 0);

/** POST /api/totem/parear `{ "codigo": "ABCDE-FGHJK" }`: troca o código por um token novo, gravado no cookie do aparelho. */
export async function parear(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const quem = ipDe(req);
    limitar("parear", `ip:${quem ?? "desconhecido"}`);
    const db = banco();
    const r = await parearTotem(db, await corpoJson(req, 1024), { ip: quem });
    return json<PareadoNaResposta>({ id: r.totem.id, nome: r.totem.nome }, 200, { "set-cookie": cookieDoTotem(r.token) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST /api/painel/parear `{ "codigo": "ABCDE-FGHJK" }` (decisão 0077): a TV troca o código por um token, no cookie da TV. */
export async function parearPainel(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const quem = ipDe(req);
    limitar("painelParear", `ip:${quem ?? "desconhecido"}`);
    const db = banco();
    const r = await parearTv(db, await corpoJson(req, 1024), { ip: quem });
    return json<PainelPareadoNaResposta>({ nome: r.tv.nome }, 200, { "set-cookie": cookieDaTv(r.token) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/**
 * GET /api/painel/fila (decisão 0077): a fila de senhas da unidade DA TV (Preparando e Pronto), com a hora do servidor. Sem o
 * cookie da TV, o limite por IP vem antes do banco; com ele, a TV é conferida (revogada, inventada ou de outra unidade:
 * recusada e registrada) e o limite é por TV. Só GET, sem corpo: nada a conferir de origem. A resposta tem só a senha, a hora
 * do pronto, o modo e a origem de cada cartão.
 */
export async function filaDoPainel(req: Request): Promise<Response> {
  try {
    const db = banco();
    const unidade = unidadeDoServidor();
    const token = tokenDaTv(req);
    if (!token) limitar("semTv", `ip:${ipDe(req) ?? "desconhecido"}`);
    const opcoes = { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) };
    const tv = await exigirTv(db, token, opcoes);
    limitar("painelFila", `tv:${tv.id}`);
    return json<FilaDoPainelNaResposta>(await filaDaTvConferida(db, tv, token!, opcoes));
  } catch (e) {
    return respostaDeErro(e);
  }
}

/**
 * A hora do servidor junto da resposta: as horas que vão nela (vencimento do Pix, hora do pagamento, previsão) só se comparam com
 * esta, porque o relógio do aparelho pode estar errado.
 */
const jsonComHora = <Formato extends ComHora = never>(dados: NoInfer<SemHora<Formato>>) => json<SemHora<Formato> & ComHora>({ ...dados, agora: new Date().toISOString() });

/** GET /api/totem/cardapio: o cardápio da loja que vende no totem, com a situação da loja, se há Pix e se há cartão (T5-2c, H298). */
export async function cardapio(req: Request): Promise<Response> {
  try {
    const db = banco();
    const totem = await doTotem(req, db, "cardapio");
    const cartao = (await cartaoNoTotem(db, totem, provedorDoCartao(db))).disponivel;
    return jsonComHora<CardapioNaResposta>(await cardapioDoTotem(db, totem, { pix: obterPix(db), cartao }));
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST /api/totem/revisar: o servidor confere o pedido (preço e horário da loja) e devolve total e previsão. */
export async function revisar(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    const totem = await doTotem(req, db, "revisar");
    return jsonComHora<RevisaoNaResposta>(await revisarNoTotem(db, totem, await corpoJson(req, CORPO_MAXIMO), { pix: obterPix(db) }));
  } catch (e) {
    return respostaDeErro(e);
  }
}

const imagemDoQr = (copiaECola: string) => QRCode.toDataURL(copiaECola, { margin: 1, width: 480, errorCorrectionLevel: "M" });

/** POST /api/totem/pagar: grava o pedido aguardando o Pix, com a reserva, e gera o Pix de 15 minutos. */
export async function pagar(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    const totem = await doTotem(req, db, "pagar");
    const cobranca = await pagarNoTotem(db, totem, await corpoJson(req, CORPO_MAXIMO), obterPix(db));
    // O QR do Pix pronto (a tela só mostra a imagem): o "copia e cola" do provedor.
    return jsonComHora<CobrancaNaResposta>({ ...cobranca, qrImagem: await imagemDoQr(cobranca.copiaECola) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/**
 * GET /api/totem/pagamento/[id]: a situação do pagamento (só lê; só o provedor confirma). Com `?qr=1` e o Pix ainda esperando,
 * vem também a imagem do QR: o totem que reiniciou com o Pix aberto volta a mostrar a mesma cobrança.
 */
export async function pagamento(req: Request, id: string): Promise<Response> {
  try {
    const db = banco();
    const totem = await doTotem(req, db, "pagamento");
    const s = await situacaoNoTotem(db, totem, idDaRota(id));
    const comQr = s.estado === "aguardando" && s.copiaECola && new URL(req.url).searchParams.get("qr") === "1";
    return jsonComHora<PagamentoNaResposta>(comQr ? { ...s, qrImagem: await imagemDoQr(s.copiaECola!) } : s);
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST /api/totem/pagamento/procurar `{ "chave": "totem-..." }`: o número da cobrança do "Pagar" cuja resposta se perdeu. */
export async function procurar(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    const totem = await doTotem(req, db, "procurar");
    return json<ProcuraNaResposta>(await acharCobrancaDoTotem(db, totem, await corpoJson(req, 1024)));
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST /api/totem/pagamento/[id]/cancelar: cancela o pedido que ainda não foi pago (Recomeçar, Cancelar, inatividade). */
export async function cancelar(req: Request, id: string): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    const totem = await doTotem(req, db, "cancelar");
    await corpoJson(req, 256);
    return json<CancelamentoNaResposta>(await cancelarNoTotem(db, totem, idDaRota(id), obterPix(db)));
  } catch (e) {
    return respostaDeErro(e);
  }
}

// ---------------------------------------------------------------- a conta do app (PR T3b; rotas ligadas na parte 2a)

/**
 * ENDERECO_DA_LOJA do servidor do totem (revisão do PR 538, B5), conferida como a ERP_TOTEM_UNIDADE: valor inválido derruba o
 * servidor (instrumentation.ts); na produção (ERP_AMBIENTE=producao) ela é obrigatória, e o QR nunca usa o `Host` do pedido.
 * Fora da produção, sem ela: indefinida (vale o endereço do totem com "loja.", abaixo).
 */
export function enderecoDaLojaDoServidor(env: Record<string, string | undefined> = process.env): string | undefined {
  const v = env.ENDERECO_DA_LOJA;
  if (v === undefined || v === "") {
    if (env.ERP_AMBIENTE === "producao") throw new Error("ENDERECO_DA_LOJA é obrigatória na produção (o endereço público da loja, para o QR do \"Tenho o app\").");
    return undefined;
  }
  const u = URL.canParse(v) ? new URL(v) : null;
  if (!u || (u.protocol !== "https:" && env.ERP_AMBIENTE === "producao") || (u.protocol !== "https:" && u.protocol !== "http:"))
    throw new Error("ENDERECO_DA_LOJA inválida: use o endereço da loja, por exemplo https://loja.exemplo.com.br.");
  return u.origin;
}

/**
 * O endereço público da loja (o QR da conta leva o celular a `<loja>/totem#<código>`): ENDERECO_DA_LOJA ou, sem ela (fora da
 * produção), o do próprio totem com "loja." no lugar de "totem." (como a homologação: totem.<domínio> e loja.<domínio>). Sem os
 * dois, "Tenho o app" fica indisponível (o pedido sem o app segue normal).
 */
export function enderecoDaLojaParaOTotem(req: Request, env: Record<string, string | undefined> = process.env): string {
  const fixo = enderecoDaLojaDoServidor(env);
  if (fixo) return fixo;
  const u = new URL(req.url);
  const host = req.headers.get("host") ?? u.host;
  if (host.startsWith("totem.")) return `https://loja.${host.slice(6)}`;
  throw new ErroDeRegra("conflito", "Entrar com o app não está disponível neste totem agora. Peça sem o app, por favor.");
}

/** POST /api/totem/conta/qr: "Tenho o app" (H11). Um QR de uso único, 2 minutos, só deste totem (o anterior acaba). */
export async function contaQr(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    await doTotem(req, db, "contaQr");
    await corpoJson(req, 256);
    const loja = enderecoDaLojaParaOTotem(req);
    const q = await qrDaContaNoTotem(db, tokenDoTotem(req), { ip: ipDe(req) });
    const endereco = enderecoDoQrDaConta(loja, q.codigo);
    // O código vai só dentro do endereço (depois do "#", H70) e da imagem do QR; não volta de novo em nenhuma rota.
    return json<QrDaContaNaResposta>({ codigoId: q.codigoId, endereco, expiraEm: q.expiraEm, agora: q.agora, qrImagem: await QRCode.toDataURL(endereco, { margin: 1, width: 480, errorCorrectionLevel: "M" }) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** GET /api/totem/conta?codigo=<id>: a situação (o QR ainda vale, "Você é Ana?", conectado só com o primeiro nome e os pontos). */
export async function conta(req: Request): Promise<Response> {
  try {
    const db = banco();
    await doTotem(req, db, "conta");
    const codigo = new URL(req.url).searchParams.get("codigo");
    return json<ContaNaResposta>(await situacaoDaContaNoTotem(db, tokenDoTotem(req), codigo === null || codigo === "" ? null : codigo, { ip: ipDe(req) }));
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST /api/totem/conta/confirmar: "Sou eu" (H78). */
export async function contaConfirmar(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    await doTotem(req, db, "contaConfirmar");
    await corpoJson(req, 256);
    return json<ContaNaResposta>(await confirmarContaNoTotem(db, tokenDoTotem(req), { ip: ipDe(req) }));
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST /api/totem/conta/sair `{ "motivo": "sair" | "inatividade" | "cancelar" | "pagar" | "reinicio" | "nao_sou_eu" }` (H16). */
export async function contaSair(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    await doTotem(req, db, "contaSair");
    return json<{ desconectou: boolean }>(await desconectarContaDoTotem(db, tokenDoTotem(req), await corpoJson(req, 256), { ip: ipDe(req) }));
  } catch (e) {
    return respostaDeErro(e);
  }
}

/**
 * POST /api/totem/conta/confirmacao (PR T3b parte 2b): "Confirmar no celular". O corpo é o pedido (modo, itens, prêmios); o
 * servidor recalcula o desconto e os prêmios e o banco sorteia os 2 dígitos, que a tela mostra para a pessoa digitar no celular
 * dela. Responde { autorizacaoId, digitos, venceEm, descontoCentavos, resgatePontos, totalCentavos }.
 */
export async function contaConfirmacao(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    const totem = await doTotem(req, db, "contaConfirmacao");
    return json<ConfirmacaoNaResposta>(await pedirConfirmacaoNoTotem(db, totem, await corpoJson(req, CORPO_MAXIMO), { pix: obterPix(db) }));
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** GET /api/totem/conta/confirmacao/[id]: aguardando, autorizada (no celular), usada, vencida, encerrada ou nao_existe. Só lê. */
export async function contaConfirmacaoSituacao(req: Request, id: string): Promise<Response> {
  try {
    const db = banco();
    const totem = await doTotem(req, db, "contaConfirmacaoSituacao");
    return json<SituacaoDaConfirmacaoNaResposta>(await situacaoDaConfirmacaoNoTotem(db, totem, /^[1-9][0-9]{0,17}$/.test(id) ? id : "0"));
  } catch (e) {
    return respostaDeErro(e);
  }
}
