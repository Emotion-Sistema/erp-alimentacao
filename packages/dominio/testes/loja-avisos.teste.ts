/**
 * Avisos no celular do pedido online (Web Push; E28 parte 3, decisão 0071; migração 0087). Contra PostgreSQL real, só
 * dados fictícios: a loja no papel restrito dela (`erp_loja`), o worker no papel dele (`erp_worker`, com as permissões da
 * implantação), o Pix de SIMULAÇÃO e um servidor de push FALSO local que confere a assinatura VAPID e decifra o aviso
 * como o aparelho faria (servidor-de-push-falso.ts). Chaves geradas na hora.
 * Cobre: a inscrição (só com o link certo; pedido da conta só com a conta dona; pedido terminado não; o mesmo aparelho uma
 * vez; teto de aparelhos; só servidores de push conhecidos), o envio (um aviso por etapa e por inscrição, nunca repetido,
 * nem em voltas juntas; etapa pulada e etapa velha; o que a pessoa já viu), as novas tentativas, a inscrição que o servidor
 * de push recusa (410/404) e a que recusa a chave (401/403: só a segunda seguida, com a prova de que a chave funciona, encerra;
 * sem a prova, nenhuma, e alerta), o
 * link que vence, a saída da conta, a limpeza dos dados do aparelho, o conteúdo mínimo e o
 * RC-01 (nenhuma escrita fora das tabelas dos avisos).
 */
import { createECDH, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  aceitarSaida,
  montarSaida,
  sairComASaida,
  abrirRetiradas,
  apagarContaDoCliente,
  APARELHOS_POR_PEDIDO,
  AVISOS_SO_NA_CONTA,
  AVISOS_TERMINADOS,
  cadastrarEstacao,
  CARGOS_DA_OPERACAO,
  chavePublicaDoWebPush,
  chavesDoWebPush,
  CODIGO_DE_TESTE,
  conferirEstoque,
  desfazerToque,
  contaDaSessao,
  encerrarELimparAvisos,
  endpointPermitido,
  entrarComCodigo,
  enviadorSimulado,
  entregarRetirada,
  inscreverParaAvisos,
  LINK_NAO_ENCONTRADO,
  pagarPedidoOnline,
  pararAvisos,
  pedirCodigoDeEntrada,
  pegarRetirada,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  revogarEstacao,
  sairDaContaDoCliente,
  sairDeTodosOsAparelhos,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  simularPagamentoOnline,
  tocarItens,
  VERSAO_DO_ACEITE,
  verPedidoOnline,
  type Ator,
  type ChavesDoWebPush,
  liberarCodigo,
  passoNaEntrega,
} from "../src/index";
import { consultaDaProva, conteudoDoAviso, enviarAvisosPendentes, montarAviso, rodarAvisosDaLoja, TENTATIVAS } from "../src/loja-avisos-envio";
import { avisoAindaVale, prepararAvisos, servicoDePush, SERVICO_DO_SERVIDOR, SERVIDORES_DE_PUSH, type PassoDoAviso } from "../src/loja-avisos";
import { entrarNaEstacao } from "../src/estacao";
import { erroDe } from "./ajudas";
import { textoDaSenha } from "../src/pedidos-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDoPapel, conferenciaDoWorker, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";
import { aparelhoFalso, decifrar, ServidorDePushFalso, type AparelhoFalso } from "./servidor-de-push-falso";

const URL_TESTE = urlDoBancoDeTeste();
let db: Banco;
let loja: Banco;
/** O worker (papel erp_worker) na conferência pedida pelo "Simular pagamento" (Portão 3, M2). */
let conferente: Banco;
let worker: Banco;
let soAvisos: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let motoboy: Ator;
let burger: number;
let refri: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
let push: ServidorDePushFalso;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const NOME_DO_BAIRRO = `Bairro Avisos ${s}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const email = () => `avisos.${s}.${++n}@exemplo.com`;
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
/** O conteúdo do aviso sem os campos sorteados (`ref` e `etiqueta`): o que se procura de dado pessoal não pode bater por acaso no UUID. */
const semIdsSorteados = (c: Record<string, unknown>) => JSON.stringify({ ...c, ref: undefined, etiqueta: undefined });
const ENDERECO = { rua: "Rua dos Avisos Escondidos", numero: "777", complemento: "Casa 9", referencia: "Perto da praça secreta", cep: "36099777" };
/** Um papel só deste arquivo: lê tudo, mas só grava nas três tabelas dos avisos (prova do RC-01). */
const PAPEL_SO_AVISOS = `erp_teste_so_avisos_${s.replace(/[^a-z0-9]/g, "")}`;

/** Chaves do Web Push geradas na hora (nunca as de um servidor). */
function chavesNovas(): ChavesDoWebPush {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const r = chavesDoWebPush({ ERP_WEB_PUSH_CHAVE_PRIVADA: e.getPrivateKey().toString("base64url").padStart(43, "A"), ERP_WEB_PUSH_CONTATO: "mailto:avisos@exemplo.com" });
  // A privada com menos de 32 bytes (raro): gera outra.
  return r.chaves ?? chavesNovas();
}
let chaves: ChavesDoWebPush;

const comoPapel = (papel: string, pool = 4) => {
  const u = new URL(URL_TESTE);
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, pool);
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  conferente = await bancoDoPapel(db, "erp_worker");
  // O worker com as mesmas permissões da implantação (papeis.ts), sem login (só SET ROLE do usuário do teste).
  await sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
    END $$`.execute(db);
  await sql`GRANT erp_app, erp_worker TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  worker = comoPapel("erp_worker");
  // RC-01: um papel que lê tudo e só grava nas tabelas dos avisos. Se a volta do worker gravasse em qualquer outra tabela
  // (pedido, estoque, ticket, pagamento, entrega, auditoria...), daria "permissão negada".
  await sql.raw(`CREATE ROLE ${PAPEL_SO_AVISOS} NOLOGIN;
    GRANT ${PAPEL_SO_AVISOS} TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
    GRANT USAGE ON SCHEMA public TO ${PAPEL_SO_AVISOS};
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${PAPEL_SO_AVISOS};
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${PAPEL_SO_AVISOS};
    GRANT EXECUTE ON ALL ROUTINES IN SCHEMA public TO ${PAPEL_SO_AVISOS};
    GRANT INSERT, UPDATE ON loja_aviso_inscricao, loja_aviso_inscricao_fim, loja_aviso_envio TO ${PAPEL_SO_AVISOS};`).execute(db);
  soAvisos = comoPapel(PAPEL_SO_AVISOS, 2);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  caixa = await atorDoCargo(db, "caixa");
  motoboy = await atorDoCargo(db, "motoboy");
  const cat = (await salvarCategoria(db, gerente, { nome: `Avisos ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa avisos ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  const lata = (await salvarIngrediente(db, gerente, { nome: nome("Lata"), unidadeBase: "un", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, {
    itens: [
      { ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 },
      { ingredienteId: lata, quantidade: "1000", local: "em_uso", valorCentavos: 1000 },
    ],
  });
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger Avisos"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  refri = (await salvarProduto(db, gerente, { nome: nome("Refri Avisos"), categoriaId: cat, precoCentavos: 600, tipoProducaoId: null })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: refri, receita: { rende: "1", itens: [{ ingredienteId: lata, quantidade: "1" }] } });
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: NOME_DO_BAIRRO, taxaCentavos: 500, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === NOME_DO_BAIRRO)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  // Sem Elevador (o Pronto da cozinha vale para a retirada), e um tablet com a cozinheira dentro.
  const elevadores = (
    await sql<{ id: number }>`SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${gerente.unidadeId!} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows;
  for (const e of elevadores) await revogarEstacao(db, gerente, e.id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet avisos") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
  chaves = chavesNovas();
  push = new ServidorDePushFalso();
  await push.ligar();
});
beforeEach(async () => {
  push.responder = () => 201;
  // Cada teste começa sem inscrição de outro teste pendente: as de antes terminam (o worker limparia do mesmo jeito).
  await sql`INSERT INTO loja_aviso_inscricao_fim (inscricao_id, motivo) SELECT i.id, 'cliente' FROM loja_aviso_inscricao i
    WHERE NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = i.id)`.execute(db);
  await encerrarELimparAvisos(db);
});
afterEach(async () => {
  expect(push.erros).toEqual([]);
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, gerente, cozinha.id);
  await push.desligar();
  await loja.destroy();
  await conferente.destroy();
  await worker.destroy();
  await soAvisos.destroy();
  await sql.raw(`DROP OWNED BY ${PAPEL_SO_AVISOS}; DROP ROLE ${PAPEL_SO_AVISOS};`).execute(db);
  await db.destroy();
});

type Itens = { produtoId: number; quantidade: number }[];
/** O "Pagar" pela loja (papel erp_loja), como a tela faz. */
async function pagar(o: { receber: "entrega" | "retirada"; itens?: Itens; contaId?: number | null; segredoDaConta?: string; nomeDoCliente?: string; tel?: string }) {
  const corpo = {
    chave: `avisos-${randomUUID()}`,
    receber: o.receber,
    ...(o.receber === "entrega" ? { bairroId, endereco: ENDERECO } : {}),
    itens: o.itens ?? [{ produtoId: burger, quantidade: 1 }],
    cliente: { nome: o.nomeDoCliente ?? "Ana Maria Souza", telefone: o.tel ?? telefoneDeTeste() },
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: o.contaId ?? null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: o.contaId ?? null, segredoDaConta: o.segredoDaConta ?? null }, pix);
  const x = (await sql<{ pedido_id: number; id: number }>`SELECT pedido_id, id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!;
  return { segredo: r.acompanhar, pedidoId: x.pedido_id, lojaPedidoId: x.id, total: rev.totalCentavos };
}
const confirmar = (segredo: string) => simularPagamentoOnline(loja, segredo, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(conferente, { pix: new ProvedorPixSimulado(conferente) }) });
async function ticketItens(pedidoId: number): Promise<number[]> {
  return (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
}
const tocar = async (pedidoId: number, para: "fila" | "preparo" | "pronto") => tocarItens(db, cozinha.token, { ticketItemIds: await ticketItens(pedidoId), para });
async function retirada(pedidoId: number): Promise<number> {
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  return (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
}
/** A senha do dia do pedido (o app para retirar ganha no pagamento, migração 0147), como o aviso mostra. */
const senhaDe = async (pedidoId: number) => textoDaSenha((await sql<{ n: number }>`SELECT numero AS n FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n);
/** A cozinha desfaz o "pronto" de todos os itens do pedido (o pedido volta a "em preparo"). */
async function desfazerPronto(pedidoId: number, segredo: string) {
  const prontos = (
    await sql<{ id: number }>`SELECT x.id::int AS id FROM producao_item_evento x WHERE x.ticket_item_id IN (${sql.join(await ticketItens(pedidoId))})
      AND x.situacao = 'pronto' AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = x.id)`.execute(db)
  ).rows;
  expect(prontos.length).toBeGreaterThan(0);
  for (const ev of prontos) await desfazerToque(db, cozinha.token, { eventoId: ev.id });
  expect((await verPedidoOnline(loja, segredo, { simulacao: true, env: DURANTE }))!.acompanhamento!.etapa).toBe("em_preparo");
}
/** Uma volta do worker, no papel dele, com o servidor de push falso. */
const volta = (banco: Banco = worker) => rodarAvisosDaLoja(banco, chaves, { enviar: push.enviar });
/** Liga os avisos de um aparelho novo para o pedido do link (pela loja). */
async function inscrever(segredo: string, quem: { contaId: number | null; sessaoId: string | null } = { contaId: null, sessaoId: null }, a: AparelhoFalso = aparelhoFalso()) {
  push.conhecer(a);
  // O segredo da sessão de quem pede (o cookie): o banco confere no pedido da conta (Segurança S8g, migração 0237).
  const r = await inscreverParaAvisos(loja, segredo, a.inscricao, { ...quem, segredo: quem.sessaoId ? (segredoDaSessao.get(String(quem.sessaoId)) ?? null) : null });
  return { ...r, aparelho: a };
}
const inscricao = async (ref: string) =>
  (
    await sql<{ id: number; endpoint: string | null; p256dh: string | null; auth: string | null; limpa_em: Date | null; motivo: string | null; etapa_inicial: string; sessao_id: string | null }>`
      SELECT i.id, i.endpoint, i.p256dh, i.auth, i.limpa_em, i.etapa_inicial, i.sessao_id, f.motivo FROM loja_aviso_inscricao i
      LEFT JOIN loja_aviso_inscricao_fim f ON f.inscricao_id = i.id WHERE i.ref = ${ref}`.execute(db)
  ).rows[0]!;
const envios = async (ref: string) =>
  (
    await sql<{ etapa: string; situacao: string; tentativas: number; resposta: number | null }>`
      SELECT e.etapa, e.situacao, e.tentativas, e.resposta FROM loja_aviso_envio e JOIN loja_aviso_inscricao i ON i.id = e.inscricao_id
      WHERE i.ref = ${ref} ORDER BY e.id`.execute(db)
  ).rows;
/** Faz o aviso pendente valer agora (no lugar de esperar a próxima tentativa). */
const tentarJa = (ref: string) =>
  sql`UPDATE loja_aviso_envio e SET proxima_em = now() FROM loja_aviso_inscricao i WHERE i.id = e.inscricao_id AND i.ref = ${ref} AND e.situacao = 'pendente'`.execute(db);
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; baixas: number; movimentos: number; pagos: number; fins: number; retiradas: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM estoque_movimento) AS movimentos,
        (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos,
        (SELECT count(*)::int FROM pedido_fim WHERE pedido_id = ${pedidoId}) AS fins,
        (SELECT count(*)::int FROM retirada WHERE pedido_id = ${pedidoId}) AS retiradas`.execute(db)
  ).rows[0]!;

async function novaConta() {
  const e = email();
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email: e, codigo: codigoDeTeste, cadastro: { nome: "Bruna Cliente Sobrenome", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const c = (await contaDaSessao(db, r.segredo))!;
  segredoDaSessao.set(String(c.sessaoId), r.segredo);
  return { segredo: r.segredo, contaId: c.contaId, sessaoId: c.sessaoId };
}
/** O segredo de cada sessão do teste (o cookie do aparelho). */
const segredoDaSessao = new Map<string, string>();

describe("as chaves do Web Push e para onde o worker pode mandar", () => {
  it("a pública sai da privada; par trocado, privada inválida ou sem contato no servidor: desligado (o motivo nunca traz a chave)", () => {
    const a = chavesNovas();
    const b = chavesNovas();
    const ok = chavesDoWebPush({ ERP_WEB_PUSH_CHAVE_PRIVADA: a.privada, ERP_WEB_PUSH_CHAVE_PUBLICA: a.publica, ERP_WEB_PUSH_CONTATO: "https://loja.exemplo.com" });
    expect(ok.chaves).toEqual({ privada: a.privada, publica: a.publica, contato: "https://loja.exemplo.com" });
    expect(chavePublicaDoWebPush({ ERP_WEB_PUSH_CHAVE_PUBLICA: a.publica })).toBe(a.publica);
    const casos = [
      {},
      { ERP_WEB_PUSH_CHAVE_PRIVADA: a.privada, ERP_WEB_PUSH_CHAVE_PUBLICA: b.publica },
      { ERP_WEB_PUSH_CHAVE_PRIVADA: "curta" },
      { ERP_WEB_PUSH_CHAVE_PRIVADA: a.publica },
      { ERP_WEB_PUSH_CHAVE_PRIVADA: "A".repeat(43) },
      { ERP_WEB_PUSH_CHAVE_PRIVADA: a.privada, ERP_AMBIENTE: "homologacao" },
      { ERP_WEB_PUSH_CHAVE_PRIVADA: a.privada, NODE_ENV: "production" },
      { ERP_WEB_PUSH_CHAVE_PRIVADA: a.privada, ERP_WEB_PUSH_CONTATO: "loja.exemplo.com" },
    ];
    for (const env of casos) {
      const r = chavesDoWebPush(env);
      expect(r.chaves, JSON.stringify(Object.keys(env))).toBeNull();
      expect(r.motivo).toBeTruthy();
      expect(r.motivo).not.toContain(a.privada);
    }
    for (const errada of [undefined, "", a.privada, a.publica.slice(1), `${a.publica}A`, "B".repeat(87)]) expect(chavePublicaDoWebPush({ ERP_WEB_PUSH_CHAVE_PUBLICA: errada })).toBeNull();
  });

  it("o serviço de cada servidor de push sai do mapa único (Google, Apple, Mozilla, Microsoft); fora da lista, nenhum (revisão do PR 363, rodada 5, item 3)", () => {
    expect(servicoDePush("https://fcm.googleapis.com/fcm/send/abc")).toBe("google");
    expect(servicoDePush("https://web.push.apple.com/QGx")).toBe("apple");
    expect(servicoDePush("https://api.push.apple.com/QGx")).toBe("apple");
    expect(servicoDePush("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe("mozilla");
    expect(servicoDePush("https://wns2-par02p.notify.windows.com/w/?token=abc")).toBe("microsoft");
    for (const fora of ["https://push.apple.com/x", "https://fcm.googleapis.com.exemplo.com/x", "https://interno.exemplo/x", "http://fcm.googleapis.com/x"])
      expect(servicoDePush(fora), fora).toBeNull();
    // Cada servidor permitido tem o seu serviço (a lista e o mapa são a mesma coisa).
    expect(SERVIDORES_DE_PUSH.map((x) => SERVICO_DO_SERVIDOR[x])).toEqual(["google", "mozilla", "apple", "microsoft"]);
  });

  it("só os servidores de push dos navegadores, por HTTPS na porta padrão; endereço interno, IP, outra porta, usuário ou parecido: nunca", () => {
    for (const bom of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/QAbc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
      "https://fcm.googleapis.com:443/fcm/send/abc",
    ])
      expect(endpointPermitido(bom), bom).toBe(true);
    for (const ruim of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.exemplo.com/x",
      "https://exemplo.com/fcm.googleapis.com/x",
      "https://user:senha@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://notify.windows.com/x",
      "https://push.apple.com/x",
      "https://xpush.apple.com/x",
      "https://127.0.0.1/x",
      "https://169.254.169.254/latest/meta-data",
      "https://banco:5432/x",
      "https://localhost/x",
      "https://fcm.googleapis.com",
      "https://fcm.googleapis.com?x=1",
      "ftp://fcm.googleapis.com/x",
      `https://fcm.googleapis.com/${"a".repeat(1100)}`,
      null,
      42,
    ])
      expect(endpointPermitido(ruim), String(ruim)).toBe(false);
  });
});

describe("a inscrição (só com o toque e o link certo; a loja no papel restrito)", () => {
  it("convidado: o link certo liga; o mesmo aparelho de novo recebe a mesma inscrição; link errado ou vencido: a mesma resposta do link", async () => {
    const p = await pagar({ receber: "retirada" });
    const a = aparelhoFalso();
    const r1 = await inscrever(p.segredo, undefined, a);
    expect(r1.ref).toMatch(/^[0-9a-f-]{36}$/);
    expect((await inscrever(p.segredo, undefined, a)).ref).toBe(r1.ref);
    const i = await inscricao(r1.ref);
    // Pedido de convidado: sem sessão; a etapa do toque é "aguardando" (ainda não pagou).
    expect(i).toMatchObject({ etapa_inicial: "aguardando", sessao_id: null, motivo: null, endpoint: a.inscricao.endpoint });
    const trocado = p.segredo.slice(0, -1) + (p.segredo.endsWith("A") ? "B" : "A");
    for (const errado of [trocado, "A".repeat(43), "", "x", null, 123, String(p.pedidoId)]) {
      const e = await erroDe(inscreverParaAvisos(loja, errado, aparelhoFalso().inscricao, { contaId: null, sessaoId: null }));
      expect([e.codigo, e.message], String(errado)).toEqual(["nao_encontrado", LINK_NAO_ENCONTRADO]);
    }
    // Link que deixou de valer (a conta foi apagada a pedido: LGPD): igual a inexistente.
    const c = await novaConta();
    const daConta = await pagar({ receber: "retirada", contaId: c.contaId, segredoDaConta: c.segredo });
    await apagarContaDoCliente(db, c.segredo, { confirmar: true });
    const e = await erroDe(inscreverParaAvisos(loja, daConta.segredo, aparelhoFalso().inscricao, { contaId: c.contaId, sessaoId: c.sessaoId }));
    expect([e.codigo, e.message]).toEqual(["nao_encontrado", LINK_NAO_ENCONTRADO]);
  });

  it("a inscrição do navegador é conferida: servidor de push conhecido, chaves no tamanho certo, nada a mais; nada é gravado no erro", async () => {
    const p = await pagar({ receber: "retirada" });
    const bom = aparelhoFalso().inscricao;
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_aviso_inscricao`.execute(db)).rows[0]!.n;
    for (const ruim of [
      null,
      "texto",
      {},
      { ...bom, endpoint: "https://127.0.0.1/x" },
      { ...bom, endpoint: "http://fcm.googleapis.com/fcm/send/x" },
      { ...bom, endpoint: "https://interno.exemplo.com/x" },
      { ...bom, keys: { ...bom.keys, p256dh: bom.keys.p256dh.slice(2) } },
      { ...bom, keys: { ...bom.keys, p256dh: "B".repeat(87) } },
      { ...bom, keys: { ...bom.keys, auth: "curto" } },
      { ...bom, keys: { ...bom.keys, outra: "x" } },
      { ...bom, extra: true },
      { endpoint: bom.endpoint },
    ]) {
      const e = await erroDe(inscreverParaAvisos(loja, p.segredo, ruim, { contaId: null, sessaoId: null }));
      expect(e.codigo, JSON.stringify(ruim)?.slice(0, 80)).toBe("dados_invalidos");
      expect(e.message).toBe("Não deu para ligar os avisos neste navegador.");
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_aviso_inscricao`.execute(db)).rows[0]!.n).toBe(antes);
    // Base64 comum (com "+", "/" e "="), como alguns navegadores mandam: aceito e guardado em base64url.
    const a = aparelhoFalso();
    const comum = { ...a.inscricao, keys: { p256dh: Buffer.from(a.inscricao.keys.p256dh, "base64url").toString("base64"), auth: Buffer.from(a.inscricao.keys.auth, "base64url").toString("base64") } };
    push.conhecer(a);
    const r = await inscreverParaAvisos(loja, p.segredo, comum, { contaId: null, sessaoId: null });
    expect((await inscricao(r.ref)).p256dh).toBe(a.inscricao.keys.p256dh);
  });

  it("pedido da conta: só a conta dona logada liga (a inscrição leva a sessão); sem conta, outra conta: recusado", async () => {
    const dona = await novaConta();
    const outra = await novaConta();
    const p = await pagar({ receber: "retirada", contaId: dona.contaId, segredoDaConta: dona.segredo, nomeDoCliente: "Bruna Cliente Sobrenome" });
    for (const quem of [
      { contaId: null, sessaoId: null },
      { contaId: outra.contaId, sessaoId: outra.sessaoId },
      { contaId: dona.contaId, sessaoId: null },
    ]) {
      const e = await erroDe(inscreverParaAvisos(loja, p.segredo, aparelhoFalso().inscricao, quem));
      expect([e.codigo, e.message]).toEqual(["sem_permissao", AVISOS_SO_NA_CONTA]);
    }
    const r = await inscrever(p.segredo, { contaId: dona.contaId, sessaoId: dona.sessaoId });
    expect(String((await inscricao(r.ref)).sessao_id)).toBe(String(dona.sessaoId));
    // Convidado: a sessão de quem pede não entra (o pedido não é de conta nenhuma).
    const g = await pagar({ receber: "retirada" });
    const rg = await inscrever(g.segredo, { contaId: dona.contaId, sessaoId: dona.sessaoId });
    expect((await inscricao(rg.ref)).sessao_id).toBeNull();
  });

  it("o banco recusa a inscrição incoerente (uma loja comprometida não liga o pedido da conta a outra pessoa) e a loja não lê o endereço nem as chaves", async () => {
    const dona = await novaConta();
    const outra = await novaConta();
    const p = await pagar({ receber: "retirada", contaId: dona.contaId, segredoDaConta: dona.segredo });
    const g = await pagar({ receber: "retirada" });
    const a = aparelhoFalso().inscricao;
    const gravar = (lojaPedidoId: number, sessaoId: string | null) =>
      sql`INSERT INTO loja_aviso_inscricao (loja_pedido_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
        VALUES (${lojaPedidoId}, ${sessaoId}, ${a.endpoint}, ${a.keys.p256dh}, ${a.keys.auth}, sha256('x'), 'aguardando')`.execute(loja);
    // Desde a S8g (migração 0237) a regra da loja recusa antes do gatilho do dono (sem o link nem o segredo da sessão nesta
    // transação); o gatilho do dono continua para os outros papéis.
    const SO_DO_PROPRIO = /só grava em nome do próprio cliente/;
    await expect(gravar(p.lojaPedidoId, outra.sessaoId)).rejects.toThrow(SO_DO_PROPRIO);
    await expect(gravar(p.lojaPedidoId, null)).rejects.toThrow(SO_DO_PROPRIO);
    await expect(gravar(g.lojaPedidoId, dona.sessaoId)).rejects.toThrow(SO_DO_PROPRIO);
    const r = await inscrever(g.segredo);
    for (const coluna of ["endpoint", "p256dh", "auth", "etapa_inicial", "limpa_em"])
      await expect(sql.raw(`SELECT ${coluna} FROM loja_aviso_inscricao LIMIT 1`).execute(loja), coluna).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`SELECT * FROM loja_aviso_envio`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`UPDATE loja_aviso_inscricao SET limpa_em = now() WHERE ref = ${r.ref}`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`DELETE FROM loja_aviso_inscricao_fim`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
    // A gestão (erp_app) não lê o endereço, as chaves nem os avisos; não muda a inscrição (só encerra, como a loja).
    const app = comoPapel("erp_app", 1);
    try {
      for (const consulta of ["SELECT endpoint FROM loja_aviso_inscricao", "SELECT p256dh, auth FROM loja_aviso_inscricao", "SELECT ref FROM loja_aviso_inscricao", "SELECT * FROM loja_aviso_envio"])
        await expect(sql.raw(`${consulta} LIMIT 1`).execute(app), consulta).rejects.toThrow(/permission denied|permissão negada/);
      await expect(sql`UPDATE loja_aviso_inscricao SET limpa_em = now() WHERE false`.execute(app)).rejects.toThrow(/permission denied|permissão negada/);
      await expect(sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa) SELECT 1, 'pago' WHERE false`.execute(app)).rejects.toThrow(/permission denied|permissão negada/);
    } finally {
      await app.destroy();
    }
  });

  it("pedido que não tem mais etapa para avisar (saiu para entrega, pronto para retirada, entregue): recusado; teto de aparelhos por pedido", async () => {
    const p = await pagar({ receber: "retirada" });
    await confirmar(p.segredo);
    await tocar(p.pedidoId, "pronto");
    const rt = await retirada(p.pedidoId);
    await pegarRetirada(db, atendente, { retiradaId: rt });
    const e = await erroDe(inscreverParaAvisos(loja, p.segredo, aparelhoFalso().inscricao, { contaId: null, sessaoId: null }));
    expect([e.codigo, e.message]).toEqual(["conflito", AVISOS_TERMINADOS]);
    const q = await pagar({ receber: "retirada" });
    for (let i = 0; i < APARELHOS_POR_PEDIDO; i++) await inscrever(q.segredo);
    expect((await erroDe(inscrever(q.segredo))).codigo).toBe("conflito");
    // Um aparelho para: abre a vaga.
    const um = (await sql<{ endpoint: string }>`SELECT i.endpoint FROM loja_aviso_inscricao i WHERE i.loja_pedido_id = ${q.lojaPedidoId} ORDER BY i.id LIMIT 1`.execute(db)).rows[0]!;
    await pararAvisos(loja, q.segredo, { endpoint: um.endpoint });
    await inscrever(q.segredo);
  });
});

describe("o envio pelo worker (um aviso por etapa e por inscrição)", () => {
  it("retirada: pago, em preparo e pronto para retirada, cifrados para o aparelho e assinados; conteúdo mínimo; depois a inscrição termina e os dados saem", async () => {
    const tel = telefoneDeTeste();
    const p = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 2 }, { produtoId: refri, quantidade: 1 }], tel });
    const { ref, aparelho } = await inscrever(p.segredo);
    // Antes de pagar, nada.
    await volta();
    expect(push.textosDe(aparelho)).toEqual([]);
    await confirmar(p.segredo);
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pagamento confirmado"]);
    // A fila não avisa (é o mesmo degrau de "pago").
    await tocar(p.pedidoId, "fila");
    await volta();
    expect(push.textosDe(aparelho)).toHaveLength(1);
    await tocar(p.pedidoId, "preparo");
    await volta();
    // Na retirada, o "pronto" da cozinha não avisa (vira "pronto para retirada" no Peguei).
    await tocar(p.pedidoId, "pronto");
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pagamento confirmado", "Pedido de Ana: em preparo"]);
    await pegarRetirada(db, atendente, { retiradaId: await retirada(p.pedidoId) });
    await volta();
    // Plano da senha, PR 10: o "pronto para retirada" leva a senha do dia (a mesma do link e da TV).
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pagamento confirmado", "Pedido de Ana: em preparo", `Pedido de Ana: senha ${await senhaDe(p.pedidoId)} pronta para retirada`]);
    expect(await envios(ref)).toEqual([
      { etapa: "pago", situacao: "enviado", tentativas: 1, resposta: 201 },
      { etapa: "em_preparo", situacao: "enviado", tentativas: 1, resposta: 201 },
      { etapa: "pronto_para_retirada", situacao: "enviado", tentativas: 1, resposta: 201 },
    ]);
    // Cada aviso: a assinatura VAPID com o contato e a chave do servidor, o conteúdo com SÓ estes campos.
    const deste = push.recebidos.filter((r) => r.endpoint === aparelho.inscricao.endpoint && r.resposta < 300);
    for (const r of deste) {
      expect(r.vapid).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "mailto:avisos@exemplo.com", k: chaves.publica });
      expect(Object.keys(r.conteudo).sort()).toEqual(["conta", "etapa", "etiqueta", "ref", "texto", "titulo"]);
      expect(r.conteudo).toMatchObject({ titulo: "E-MOTION", ref, conta: false });
      expect(r.cabecalhos.topic).toBe(ref.replace(/-/g, ""));
      expect(Number(r.cabecalhos.ttl)).toBe(3600);
      // Procura no que o aviso mostra, sem os dois campos sorteados (`ref` e `etiqueta`, um UUID): um número curto como o do
      // pedido pode aparecer por acaso dentro do UUID (falha intermitente achada na E29). Eles são conferidos acima e aqui.
      expect(r.conteudo.etiqueta).toBe(`${ref}:${r.conteudo.etapa}`);
      // A senha do dia (pelo menos 3 números, plano da senha PR 10; até 99999, migração 0123) também sai de lugar: um número curto
      // como o do pedido pode estar nela. Com a suíte inteira, o dia passa de 999 senhas e a senha tem 4 números ("1055"): a
      // procura pega a senha inteira, não só os 3 primeiros.
      const SENHA = /senha \d{3,5}(?!\d)/g;
      expect(semIdsSorteados(r.conteudo).match(SENHA) ?? []).toEqual(r.conteudo.etapa === "pronto_para_retirada" ? [`senha ${await senhaDe(p.pedidoId)}`] : []);
      const visivel = semIdsSorteados(r.conteudo).replace(SENHA, "senha ***");
      for (const proibido of [tel, tel.slice(-8), "Maria", "Souza", "Burger", "Refri", "R$", String(p.total), String(p.pedidoId), ENDERECO.rua])
        expect(visivel, proibido).not.toContain(proibido);
    }
    expect(deste.map((r) => r.cabecalhos.urgency)).toEqual(["normal", "normal", "high"]);
    // Nada mais a avisar: a inscrição termina e o endereço e as chaves do aparelho saem (ficam a hora e o motivo).
    await volta();
    const i = await inscricao(ref);
    expect(i).toMatchObject({ motivo: "pedido_terminou", endpoint: null, p256dh: null, auth: null });
    expect(i.limpa_em).not.toBeNull();
    // O Entregue depois não avisa nada.
    await entregarRetirada(db, atendente, { retiradaId: await retirada(p.pedidoId) });
    await volta();
    expect(push.textosDe(aparelho)).toHaveLength(3);
  });

  it("entrega: pago, em preparo, pronto e saiu para entrega (no Saí do motoboy); o Peguei e o 'Levei ao caixa' não avisam", async () => {
    const p = await pagar({ receber: "entrega", nomeDoCliente: "Carlos Entrega" });
    await confirmar(p.segredo);
    // Ligou depois de pago: a pessoa já viu "pago"; o primeiro aviso é o "em preparo".
    const { ref, aparelho } = await inscrever(p.segredo);
    expect((await inscricao(ref)).etapa_inicial).toBe("pago");
    await volta();
    expect(push.textosDe(aparelho)).toEqual([]);
    await tocar(p.pedidoId, "preparo");
    await volta();
    await tocar(p.pedidoId, "pronto");
    await volta();
    const rt = await retirada(p.pedidoId);
    await pegarRetirada(db, atendente, { retiradaId: rt });
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Carlos: em preparo", "Pedido de Carlos: pronto"]);
    // "Levei ao caixa" (E29, decisão 0073): o pedido ainda não saiu, nenhum aviso.
    await entregarRetirada(db, atendente, { retiradaId: rt });
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Carlos: em preparo", "Pedido de Carlos: pronto"]);
    // O Saí do motoboy: "saiu para entrega".
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId });
    await volta();
    expect(push.textosDe(aparelho)).toHaveLength(2);
    await sairComASaida(db, motoboy, { saidaId });
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Carlos: em preparo", "Pedido de Carlos: pronto", "Pedido de Carlos: saiu para entrega"]);
    // O endereço da entrega nunca vai no aviso.
    for (const r of push.recebidos.filter((x) => x.endpoint === aparelho.inscricao.endpoint))
      for (const proibido of [ENDERECO.rua, ENDERECO.numero, ENDERECO.complemento, NOME_DO_BAIRRO]) expect(semIdsSorteados(r.conteudo), proibido).not.toContain(proibido);
    // E29 parte 4 (nota B4): na rua o pedido ainda pode voltar, a inscrição continua.
    await volta();
    expect((await inscricao(ref)).motivo).toBeNull();
    // Não entregue: o pedido volta para a loja ("pronto" de novo), nenhum aviso.
    const e1 = (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${p.pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
    await passoNaEntrega(db, motoboy, { entregaId: e1, passo: "nao_entregue", motivo: "ausente" });
    await volta();
    expect(push.textosDe(aparelho)).toHaveLength(3);
    // A 2ª saída avisa de novo, uma vez, com etiqueta própria (o aparelho toca de novo).
    const s2 = (await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] })).saidaId;
    await aceitarSaida(db, motoboy, { saidaId: s2 });
    await sairComASaida(db, motoboy, { saidaId: s2 });
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Carlos: em preparo", "Pedido de Carlos: pronto", "Pedido de Carlos: saiu para entrega", "Pedido de Carlos: saiu de novo para entrega"]);
    const ultimo = push.recebidos.filter((x) => x.endpoint === aparelho.inscricao.endpoint).at(-1)!;
    expect(ultimo.conteudo.etiqueta).toBe(`${ref}:saiu_para_entrega:2`);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_aviso_envio WHERE inscricao_id = (SELECT id FROM loja_aviso_inscricao WHERE ref = ${ref}::uuid) AND etapa = 'saiu_para_entrega'`.execute(db)).rows[0]!.n).toBe(2);
    // O Entregue (o caixa libera sem o código): nada a avisar; a inscrição termina.
    const e2 = (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${p.pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
    await liberarCodigo(db, caixa, { entregaId: e2, tipo: "sem_codigo", motivo: "Cliente confirmou por telefone" });
    await passoNaEntrega(db, motoboy, { entregaId: e2, passo: "entregue", chave: randomUUID() });
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toHaveLength(4);
    expect((await inscricao(ref)).motivo).toBe("pedido_terminou");
  });

  it("ligou os avisos com o pedido já na 2ª saída: essa saída não avisa (a página mostrava); só a saída depois do toque avisa (revisão do PR 415, B2)", async () => {
    const p = await pagar({ receber: "entrega", nomeDoCliente: "Dora Segunda" });
    await confirmar(p.segredo);
    await tocar(p.pedidoId, "pronto");
    const rt = await retirada(p.pedidoId);
    await pegarRetirada(db, atendente, { retiradaId: rt });
    await entregarRetirada(db, atendente, { retiradaId: rt });
    const ultimaEntrega = async () => (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${p.pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
    const saida = async () => {
      const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
      await aceitarSaida(db, motoboy, { saidaId });
      await sairComASaida(db, motoboy, { saidaId });
    };
    await saida();
    await passoNaEntrega(db, motoboy, { entregaId: await ultimaEntrega(), passo: "nao_entregue", motivo: "ausente" });
    await saida();
    // Na rua pela 2ª vez: a pessoa liga os avisos agora. Nada sai (ela já vê "Saiu para entrega" na página).
    const { aparelho } = await inscrever(p.segredo);
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual([]);
    // Voltou de novo e saiu pela 3ª vez: agora avisa, uma vez.
    await passoNaEntrega(db, motoboy, { entregaId: await ultimaEntrega(), passo: "nao_entregue", motivo: "ausente" });
    await volta();
    await saida();
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Dora: saiu de novo para entrega"]);
    await passoNaEntrega(db, motoboy, { entregaId: await ultimaEntrega(), passo: "nao_entregue", motivo: "ausente" });
  });

  it("idempotência: voltas repetidas, voltas juntas e dois aparelhos: cada aparelho recebe cada etapa UMA vez; nenhuma escrita fora das tabelas dos avisos (RC-01)", async () => {
    const p = await pagar({ receber: "retirada" });
    const um = await inscrever(p.segredo);
    const dois = await inscrever(p.segredo);
    await confirmar(p.segredo);
    const antes = await efeitos(p.pedidoId);
    // Voltas juntas (dois workers ao mesmo tempo) e repetidas (reinício), no papel que só grava nas tabelas dos avisos.
    await Promise.all([volta(), volta(), volta(soAvisos), volta(soAvisos)]);
    for (let i = 0; i < 5; i++) await volta(soAvisos);
    await tocar(p.pedidoId, "preparo");
    await Promise.all([volta(soAvisos), volta(), volta(soAvisos)]);
    for (let i = 0; i < 5; i++) await volta();
    for (const x of [um, dois]) expect(push.textosDe(x.aparelho)).toEqual(["Pedido de Ana: pagamento confirmado", "Pedido de Ana: em preparo"]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_aviso_envio e JOIN loja_aviso_inscricao i ON i.id = e.inscricao_id WHERE i.loja_pedido_id = ${p.lojaPedidoId}`.execute(db)).rows[0]!.n).toBe(4);
    // RC-01: nada mexeu no pedido, no estoque, nos tickets, no pagamento nem na entrega.
    expect(await efeitos(p.pedidoId)).toEqual(antes);
  });

  it("corrida na ETAPA FINAL: 4 workers preparando juntos não encerram a inscrição antes do último aviso sair (revisão do PR 363, item 1)", async () => {
    for (let vez = 0; vez < 6; vez++) {
      const p = await pagar({ receber: "retirada" });
      const { ref, aparelho } = await inscrever(p.segredo);
      await confirmar(p.segredo);
      // Pago direto a pronto (na retirada, o "pronto" da cozinha não avisa): nenhum aviso ainda.
      await tocar(p.pedidoId, "pronto");
      await prepararAvisos(worker);
      expect(await envios(ref), `vez ${vez}`).toEqual([]);
      // O Peguei: "pronto para retirada", a ÚLTIMA etapa que avisa. Quatro preparos ao mesmo tempo (dois workers, duas
      // voltas cada): um cria o aviso; nenhum pode gravar "pedido terminou" com o aviso ainda pendente.
      await pegarRetirada(db, atendente, { retiradaId: await retirada(p.pedidoId) });
      await Promise.all([prepararAvisos(worker), prepararAvisos(worker), prepararAvisos(soAvisos), prepararAvisos(soAvisos)]);
      expect(await envios(ref), `vez ${vez}`).toEqual([{ etapa: "pronto_para_retirada", situacao: "pendente", tentativas: 0, resposta: null }]);
      expect((await inscricao(ref)).motivo, `vez ${vez}`).toBeNull();
      await volta();
      expect(push.textosDe(aparelho), `vez ${vez}`).toEqual([`Pedido de Ana: senha ${await senhaDe(p.pedidoId)} pronta para retirada`]);
      await volta();
      expect((await inscricao(ref)).motivo, `vez ${vez}`).toBe("pedido_terminou");
    }
  });

  it("a trava da inscrição (FOR UPDATE): um worker com a etapa VELHA (leu 'em preparo' antes da cozinha marcar 'pronto') espera o outro e não cria o aviso velho (revisão do PR 363, rodada 2, item 5)", async () => {
    const p = await pagar({ receber: "entrega" });
    const { ref } = await inscrever(p.segredo);
    await confirmar(p.segredo);
    await volta();
    await tocar(p.pedidoId, "preparo");
    const { id } = await inscricao(ref);
    // O worker A já leu "pronto" e está no meio da transação dele: travou a inscrição e criou o aviso do "pronto" (ainda
    // sem gravar de vez). O worker B leu a etapa um instante antes: "em preparo".
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const travada = new Promise<void>((ok) => (travou = ok));
    const a = db.transaction().execute(async (trx) => {
      await sql`SELECT 1 FROM loja_aviso_inscricao WHERE id = ${id} FOR UPDATE`.execute(trx);
      await sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa) VALUES (${id}, 'pronto')`.execute(trx);
      travou();
      await solto;
    });
    await travada;
    let bTerminou = false;
    const b = prepararAvisos(worker).then((r) => ((bTerminou = true), r));
    // Com a trava, B fica esperando A (o PostgreSQL mostra a espera); sem ela, B termina sozinho e grava o aviso velho.
    for (let i = 0; i < 100 && !bTerminou; i++) {
      const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()
        AND query LIKE '%loja_aviso_inscricao%FOR UPDATE%'`.execute(db)).rows[0]!.n;
      if (esperando > 0) break;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    soltar();
    await a;
    await b;
    // B, depois da trava, leu que o "pronto" já existe: não criou o "em preparo" (que sairia DEPOIS do "pronto").
    expect((await envios(ref)).map((e) => [e.etapa, e.situacao])).toEqual([
      ["pago", "enviado"],
      ["pronto", "pendente"],
    ]);
  });

  it("etapa pulada (pago direto a pronto): só a de agora; aviso pendente que ficou para trás vira 'superado'; a cozinha desfez: nada para trás", async () => {
    const p = await pagar({ receber: "entrega" });
    const { ref, aparelho } = await inscrever(p.segredo);
    await confirmar(p.segredo);
    // O servidor de push falha no "pago"; antes da nova tentativa, o pedido já está em preparo.
    push.responder = () => 503;
    await volta();
    expect((await envios(ref))[0]).toMatchObject({ etapa: "pago", situacao: "pendente", tentativas: 1, resposta: 503 });
    push.responder = () => 201;
    await tocar(p.pedidoId, "preparo");
    await tocar(p.pedidoId, "pronto");
    await tentarJa(ref);
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pronto"]);
    expect((await envios(ref)).map((e) => [e.etapa, e.situacao])).toEqual([
      ["pago", "superado"],
      ["pronto", "enviado"],
    ]);
    // A cozinha desfaz o "pronto" (o item volta a "em preparo"): nenhum aviso para trás; pronto de novo: não repete.
    await desfazerPronto(p.pedidoId, p.segredo);
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pronto"]);
    expect((await envios(ref)).map((e) => e.etapa)).toEqual(["pago", "pronto"]);
    await tocar(p.pedidoId, "pronto");
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pronto"]);
  });

  it("o 'pronto' esperando nova tentativa NÃO sai depois que a cozinha desfaz: vira 'superado'; pronto de novo: avisa uma vez (revisão do PR 363, item 2)", async () => {
    const p = await pagar({ receber: "entrega" });
    const { ref, aparelho } = await inscrever(p.segredo);
    await confirmar(p.segredo);
    await volta();
    await tocar(p.pedidoId, "preparo");
    await volta();
    // O servidor de push falha no "pronto": ele fica esperando a nova tentativa.
    push.responder = () => 503;
    await tocar(p.pedidoId, "pronto");
    await volta();
    expect((await envios(ref))[2]).toMatchObject({ etapa: "pronto", situacao: "pendente", tentativas: 1, resposta: 503 });
    push.responder = () => 201;
    // A cozinha desfaz o "pronto" antes da nova tentativa: na hora de enviar, o pedido está em preparo; o aviso não sai.
    await desfazerPronto(p.pedidoId, p.segredo);
    await tentarJa(ref);
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pagamento confirmado", "Pedido de Ana: em preparo"]);
    expect((await envios(ref)).map((e) => [e.etapa, e.situacao])).toEqual([
      ["pago", "enviado"],
      ["em_preparo", "enviado"],
      ["pronto", "superado"],
    ]);
    // Pronto de novo: agora o aviso vale (um novo, uma vez só, mesmo com voltas juntas).
    await tocar(p.pedidoId, "pronto");
    await Promise.all([volta(), volta(), volta(soAvisos)]);
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: pagamento confirmado", "Pedido de Ana: em preparo", "Pedido de Ana: pronto"]);
    expect((await envios(ref)).map((e) => [e.etapa, e.situacao])).toEqual([
      ["pago", "enviado"],
      ["em_preparo", "enviado"],
      ["pronto", "superado"],
      ["pronto", "enviado"],
    ]);
    // O banco não aceita dois avisos da mesma etapa que não foram superados.
    const i = await inscricao(ref);
    await expect(sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa) VALUES (${i.id}, 'pronto')`.execute(worker)).rejects.toThrow(/loja_aviso_envio_uma_vez/);
  });

  it("a conferência da hora de enviar: vale na etapa ou depois dela; o pedido que voltou ou não anda mais (cancelado): não vale", () => {
    const em = (passo: PassoDoAviso | null) => ({ passo, terminou: passo === null, naFatura: false });
    expect(avisoAindaVale(em("pronto"), "pronto")).toBe(true);
    expect(avisoAindaVale(em("pronto_para_retirada"), "pronto")).toBe(true);
    expect(avisoAindaVale(em("em_preparo"), "pronto")).toBe(false);
    expect(avisoAindaVale(em("pago"), "em_preparo")).toBe(false);
    expect(avisoAindaVale(em("aguardando"), "pago")).toBe(false);
    expect(avisoAindaVale(em(null), "pago")).toBe(false);
  });

  it("novas tentativas com espera; sem resposta conta como falha; depois de 5 tentativas, desiste; o worker que caiu no meio não repete o que já saiu", async () => {
    const p = await pagar({ receber: "retirada" });
    const { ref, aparelho } = await inscrever(p.segredo);
    await confirmar(p.segredo);
    let vez = 0;
    push.responder = () => (++vez === 1 ? "sem_resposta" : 500);
    await volta();
    expect((await envios(ref))[0]).toMatchObject({ situacao: "pendente", tentativas: 1, resposta: 0 });
    // Antes da hora da próxima tentativa, nada sai.
    await volta();
    expect((await envios(ref))[0]!.tentativas).toBe(1);
    for (let t = 2; t <= TENTATIVAS; t++) {
      await tentarJa(ref);
      await volta();
    }
    expect((await envios(ref))[0]).toMatchObject({ situacao: "desistiu", tentativas: TENTATIVAS, resposta: 500 });
    expect(push.textosDe(aparelho)).toEqual([]);
    // Um aviso pego por um worker que caiu antes de gravar o resultado: depois do prazo, outro worker manda (uma vez só).
    push.responder = () => 201;
    await tocar(p.pedidoId, "preparo");
    await prepararSomente();
    await sql`UPDATE loja_aviso_envio e SET tentativas = 1, proxima_em = now() + interval '2 minutes' FROM loja_aviso_inscricao i
      WHERE i.id = e.inscricao_id AND i.ref = ${ref} AND e.situacao = 'pendente'`.execute(db);
    await volta();
    expect(push.textosDe(aparelho)).toEqual([]);
    await tentarJa(ref);
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual(["Pedido de Ana: em preparo"]);
  });

  it("o servidor de push diz que a inscrição não existe mais (410 ou 404): termina e os dados do aparelho saem; nada mais é enviado", async () => {
    for (const codigo of [410, 404]) {
      const p = await pagar({ receber: "retirada" });
      const { ref, aparelho } = await inscrever(p.segredo);
      await confirmar(p.segredo);
      push.responder = () => codigo;
      await volta();
      expect((await envios(ref))[0]).toMatchObject({ situacao: "sem_inscricao", resposta: codigo });
      expect(await inscricao(ref)).toMatchObject({ motivo: "servidor_recusou", endpoint: null, p256dh: null, auth: null });
      push.responder = () => 201;
      await tocar(p.pedidoId, "preparo");
      await volta();
      expect(push.textosDe(aparelho)).toEqual([]);
    }
  });

  it("401/403 do servidor de push: só encerra com a SEGUNDA recusa seguida, 15 min depois, E um aviso de outra inscrição saindo depois da primeira (a prova de que a chave funciona); com outra resposta no meio, não (revisão do PR 363, rodadas 2 e 3)", async () => {
    for (const codigo of [401, 403]) {
      const p = await pagar({ receber: "retirada" });
      const { ref, aparelho } = await inscrever(p.segredo);
      const outra = await pagar({ receber: "retirada" });
      const o = await inscrever(outra.segredo);
      await confirmar(p.segredo);
      let chamadas = 0;
      push.responder = (endpoint) => (endpoint === aparelho.inscricao.endpoint ? (chamadas++, codigo) : 201);
      expect(await volta()).toMatchObject({ chaveEmEspera: 1, chaveRecusada: 0, chaveSemProva: 0 });
      expect(await envios(ref)).toEqual([{ etapa: "pago", situacao: "pendente", tentativas: 1, resposta: codigo }]);
      expect((await inscricao(ref)).motivo).toBeNull();
      // A segunda tentativa só daqui a 15 min (outra volta, com intervalo): agora, nada sai.
      const espera = (await sql<{ s: number }>`SELECT extract(epoch FROM e.proxima_em - clock_timestamp())::int AS s FROM loja_aviso_envio e JOIN loja_aviso_inscricao i ON i.id = e.inscricao_id WHERE i.ref = ${ref}`.execute(db)).rows[0]!.s;
      expect(espera).toBeGreaterThan(14 * 60);
      await volta();
      expect(chamadas).toBe(1);
      // Outra inscrição recebe um aviso (201) DEPOIS da primeira recusa: a chave deste servidor funciona.
      await confirmar(outra.segredo);
      await volta();
      expect(push.textosDe(o.aparelho)).toEqual(["Pedido de Ana: pagamento confirmado"]);
      // A segunda recusa seguida, com a prova: encerra ("chave_recusada"), os dados do aparelho saem.
      await tentarJa(ref);
      expect(await volta()).toMatchObject({ chaveRecusada: 1, chaveEmEspera: 0, chaveSemProva: 0 });
      expect(chamadas).toBe(2);
      expect(await envios(ref)).toEqual([{ etapa: "pago", situacao: "sem_inscricao", tentativas: 2, resposta: codigo }]);
      expect(await inscricao(ref)).toMatchObject({ motivo: "chave_recusada", endpoint: null, p256dh: null, auth: null });
      // As etapas seguintes não criam aviso nem chamam o servidor de push de novo.
      push.responder = () => 201;
      await tocar(p.pedidoId, "preparo");
      await volta();
      await volta();
      expect(chamadas).toBe(2);
      expect(push.textosDe(aparelho)).toEqual([]);
    }
    // 401, depois 503, depois 403, com avisos de outra inscrição saindo no meio: não são seguidas; a inscrição continua.
    const q = await pagar({ receber: "retirada" });
    const b = await inscrever(q.segredo);
    const outras = [await pagar({ receber: "retirada" }), await pagar({ receber: "retirada" }), await pagar({ receber: "retirada" })];
    for (const x of outras) await inscrever(x.segredo);
    await confirmar(q.segredo);
    const respostas = [401, 503, 403, 201];
    push.responder = (endpoint) => (endpoint === b.aparelho.inscricao.endpoint ? respostas.shift()! : 201);
    for (let i = 0; i < 4; i++) {
      if (outras[i]) await confirmar(outras[i]!.segredo);
      await tentarJa(b.ref);
      await volta();
      expect((await inscricao(b.ref)).motivo, `resposta ${i + 1}`).toBeNull();
    }
    expect(push.textosDe(b.aparelho)).toEqual(["Pedido de Ana: pagamento confirmado"]);
  });

  it("401/403 SEM a prova: a recusa uma por volta, em 4 inscrições (o dia a dia), não encerra nenhuma e cria UM alerta da operação por pessoa; prova antiga (antes da primeira recusa, ou de mais de 30 min) não vale (revisão do PR 363, rodada 3, item 1)", async () => {
    const antes = (await sql<{ id: string | null }>`SELECT max(id) AS id FROM aviso`.execute(db)).rows[0]!.id ?? "0";
    const alertas = async () =>
      (await sql<{ para: number; texto: string; dados: { recusadas: number } }>`SELECT para_usuario_id AS para, texto, dados FROM aviso WHERE id > ${antes} AND tipo = 'operacao.avisos_chave' ORDER BY id`.execute(db)).rows;
    const pessoas = (await sql<{ n: number }>`SELECT count(DISTINCT usuario_id)::int AS n FROM usuario_perfil WHERE removido_em IS NULL AND perfil_codigo = ANY(${sql.val([...CARGOS_DA_OPERACAO])}::text[])`.execute(db)).rows[0]!.n;
    expect(pessoas).toBeGreaterThan(0);
    // Um aviso que saiu ANTES de tudo (de outra inscrição): não prova nada sobre a chave de depois.
    const velho = await pagar({ receber: "retirada" });
    const v = await inscrever(velho.segredo);
    await confirmar(velho.segredo);
    await volta();
    expect(push.textosDe(v.aparelho)).toHaveLength(1);
    // Quatro inscrições; cada uma recebe as duas recusas na SUA volta (uma por vez, como no dia a dia).
    push.responder = () => 401;
    const xs = [];
    for (let i = 0; i < 4; i++) {
      const p = await pagar({ receber: "retirada" });
      const x = await inscrever(p.segredo);
      xs.push(x);
      await confirmar(p.segredo);
      expect(await volta(), `primeira ${i}`).toMatchObject({ chaveEmEspera: 1, chaveRecusada: 0 });
      await tentarJa(x.ref);
      expect(await volta(), `segunda ${i}`).toMatchObject({ chaveSemProva: 1, chaveRecusada: 0 });
    }
    for (const x of xs) expect((await inscricao(x.ref)).motivo).toBeNull();
    const a1 = await alertas();
    expect(a1).toHaveLength(pessoas);
    expect(a1[0]!.texto).toMatch(/recusou duas vezes seguidas a chave deste servidor e, nos últimos 30 minutos, depois da primeira recusa, nenhum aviso saiu pelo mesmo serviço/);
    for (const x of xs) expect(JSON.stringify(a1)).not.toContain(x.aparelho.inscricao.endpoint);
    // Prova depois da recusa mas de mais de 30 min: a primeira recusa foi há 2 h (o worker ficou parado) e um aviso saiu há
    // 1 h; nenhum nos últimos 30 min (os avisos que saíram antes, neste banco de teste, ficam 3 h mais velhos: só aqui, sem
    // os gatilhos). Não vale: não encerra.
    const x0 = xs[0]!;
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_aviso_envio SET terminado_em = terminado_em - interval '3 hours', resposta_em = resposta_em - interval '3 hours' WHERE situacao = 'enviado'`.execute(trx);
    });
    await sql`UPDATE loja_aviso_envio e SET resposta_em = clock_timestamp() - interval '2 hours' FROM loja_aviso_inscricao i WHERE i.id = e.inscricao_id AND i.ref = ${x0.ref}`.execute(db);
    const z = await inscrever((await pagar({ receber: "retirada" })).segredo);
    await sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa, situacao, tentativas, resposta, resposta_em, servico, terminado_em, criado_em)
      SELECT i.id, 'pago', 'enviado', 1, 201, clock_timestamp() - interval '1 hour', 'google', clock_timestamp() - interval '1 hour', clock_timestamp() - interval '1 hour'
      FROM loja_aviso_inscricao i WHERE i.ref = ${z.ref}`.execute(db);
    await tentarJa(x0.ref);
    expect(await volta()).toMatchObject({ chaveSemProva: 1, chaveRecusada: 0 });
    expect((await inscricao(x0.ref)).motivo).toBeNull();
    // O alerta não repete (6 h).
    expect(await alertas()).toHaveLength(pessoas);
    // Acertaram a chave do servidor: os avisos saem.
    push.responder = () => 201;
    for (const x of xs) await tentarJa(x.ref);
    await volta();
    for (const x of xs) expect(push.textosDe(x.aparelho)).toEqual(["Pedido de Ana: pagamento confirmado"]);
  });

  it("um aviso da MESMA inscrição não é prova (só de outra): a segunda recusa sem aviso de outra inscrição não encerra (revisão do PR 363, rodada 3, item 1)", async () => {
    const p = await pagar({ receber: "retirada" });
    const x = await inscrever(p.segredo);
    await confirmar(p.segredo);
    push.responder = () => 401;
    await volta();
    // Um aviso desta mesma inscrição gravado como enviado depois da primeira recusa.
    await sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa, situacao, tentativas, resposta, resposta_em, servico, terminado_em)
      SELECT i.id, 'em_preparo', 'enviado', 1, 201, clock_timestamp(), 'google', clock_timestamp() FROM loja_aviso_inscricao i WHERE i.ref = ${x.ref}`.execute(db);
    await tentarJa(x.ref);
    expect(await enviarAvisosPendentes(worker, chaves, { enviar: push.enviar })).toMatchObject({ chaveRecusada: 0, chaveSemProva: 1 });
    expect((await inscricao(x.ref)).motivo).toBeNull();
  });

  it("a prova é do MESMO serviço de push: um aviso que saiu pelo Google não encerra um iPhone; um que saiu pela Apple, sim (revisão do PR 363, rodada 4, item 6)", async () => {
    const iphone = await pagar({ receber: "retirada" });
    const x = await inscrever(iphone.segredo, undefined, aparelhoFalso("https://web.push.apple.com/"));
    const android = await pagar({ receber: "retirada" });
    const g = await inscrever(android.segredo);
    const outroIphone = await pagar({ receber: "retirada" });
    const y = await inscrever(outroIphone.segredo, undefined, aparelhoFalso("https://web.push.apple.com/"));
    push.responder = (endpoint) => (endpoint === x.aparelho.inscricao.endpoint ? 403 : 201);
    await confirmar(iphone.segredo);
    expect(await volta()).toMatchObject({ chaveEmEspera: 1 });
    // Saiu um aviso pelo Google depois da recusa: não prova nada para a Apple.
    await confirmar(android.segredo);
    await volta();
    expect(push.textosDe(g.aparelho)).toHaveLength(1);
    await tentarJa(x.ref);
    expect(await volta()).toMatchObject({ chaveSemProva: 1, chaveRecusada: 0 });
    expect((await inscricao(x.ref)).motivo).toBeNull();
    // Saiu um aviso pela Apple (outro iPhone) depois da recusa: a chave funciona na Apple; a próxima recusa encerra.
    await confirmar(outroIphone.segredo);
    await volta();
    expect(push.textosDe(y.aparelho)).toHaveLength(1);
    expect((await sql<{ servico: string }>`SELECT e.servico FROM loja_aviso_envio e JOIN loja_aviso_inscricao i ON i.id = e.inscricao_id WHERE i.ref = ${y.ref}`.execute(db)).rows).toEqual([{ servico: "apple" }]);
    await tentarJa(x.ref);
    expect(await volta()).toMatchObject({ chaveRecusada: 1 });
    expect((await inscricao(x.ref)).motivo).toBe("chave_recusada");
  });

  it("sem a prova até a última tentativa: o aviso desiste na 5ª, contado como 'sem prova', e a inscrição continua (revisão do PR 363, rodada 4, item 2)", async () => {
    const p = await pagar({ receber: "retirada" });
    const x = await inscrever(p.segredo);
    await confirmar(p.segredo);
    push.responder = () => 401;
    const resultados = [];
    for (let t = 1; t <= TENTATIVAS; t++) {
      await tentarJa(x.ref);
      resultados.push(await volta());
    }
    expect(resultados.map((v) => [v.chaveEmEspera, v.chaveSemProva, v.desistiu])).toEqual([
      [1, 0, 0],
      ...Array.from({ length: TENTATIVAS - 2 }, () => [0, 1, 0]),
      [0, 1, 1],
    ]);
    expect(await envios(x.ref)).toEqual([{ etapa: "pago", situacao: "desistiu", tentativas: TENTATIVAS, resposta: 401 }]);
    expect(TENTATIVAS).toBe(5);
    expect((await inscricao(x.ref)).motivo).toBeNull();
  });

  it("a consulta da prova usa o índice dos avisos enviados (por serviço e hora), sem ler a tabela inteira (revisão do PR 363, rodadas 4 e 5)", async () => {
    const p = await pagar({ receber: "retirada" });
    const a = aparelhoFalso().inscricao;
    // Uma tabela de tamanho real (5 mil avisos enviados em 30 dias, pelos 4 serviços), só dentro desta transação (desfeita
    // no fim), com as estatísticas em dia: o plano não depende do que os outros testes deixaram nem do autovacuum.
    const DESFAZER = new Error("desfazer");
    let plano = "";
    await db
      .transaction()
      .execute(async (trx) => {
        await sql`INSERT INTO loja_aviso_inscricao (loja_pedido_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
          SELECT ${p.lojaPedidoId}, 'https://fcm.googleapis.com/fcm/send/plano-' || g, ${a.keys.p256dh}, ${a.keys.auth}, sha256(convert_to('plano-' || g, 'UTF8')), 'aguardando'
          FROM generate_series(1, 5000) g`.execute(trx);
        await sql`INSERT INTO loja_aviso_envio (inscricao_id, etapa, situacao, tentativas, resposta, resposta_em, servico, terminado_em)
          SELECT i.id, 'pago', 'enviado', 1, 201, t, (ARRAY['google', 'apple', 'mozilla', 'microsoft'])[1 + i.id % 4], t
          FROM (SELECT id, clock_timestamp() - random() * interval '30 days' AS t FROM loja_aviso_inscricao WHERE endpoint LIKE 'https://fcm.googleapis.com/fcm/send/plano-%') i`.execute(trx);
        await sql`ANALYZE loja_aviso_envio`.execute(trx);
        const q = consultaDaProva({ inscricaoId: 1, servico: "apple", desde: new Date(Date.now() - 600_000) });
        plano = (await sql<{ "QUERY PLAN": string }>`EXPLAIN ${q}`.execute(trx)).rows.map((r) => r["QUERY PLAN"]).join("\n");
        throw DESFAZER;
      })
      .catch((e: unknown) => {
        if (e !== DESFAZER) throw e;
      });
    expect(plano).toMatch(/Index (Only )?Scan using loja_aviso_envio_enviado|Bitmap Index Scan on loja_aviso_envio_enviado/);
    expect(plano).toMatch(/Index Cond: .*servico.*terminado_em|Index Cond: .*terminado_em.*servico/);
    expect(plano).not.toMatch(/Seq Scan/);
  });

  it("o contador de tentativas tem teto (20): o aviso no teto não é pego e vira 'desistiu'; os outros saem na mesma volta (revisão do PR 363, item 4)", async () => {
    const p = await pagar({ receber: "retirada" });
    const q = await pagar({ receber: "retirada" });
    const r = await pagar({ receber: "retirada" });
    const noTeto = await inscrever(p.segredo);
    const quase = await inscrever(q.segredo);
    const comum = await inscrever(r.segredo);
    for (const x of [p, q, r]) await confirmar(x.segredo);
    await prepararSomente();
    // Um worker que caiu no meio do envio muitas vezes: 20 tentativas (o teto do banco) e 19.
    await sql`UPDATE loja_aviso_envio e SET tentativas = 20 FROM loja_aviso_inscricao i WHERE i.id = e.inscricao_id AND i.ref = ${noTeto.ref}`.execute(db);
    await sql`UPDATE loja_aviso_envio e SET tentativas = 19 FROM loja_aviso_inscricao i WHERE i.id = e.inscricao_id AND i.ref = ${quase.ref}`.execute(db);
    const v = await enviarAvisosPendentes(worker, chaves, { enviar: push.enviar });
    expect(v).toMatchObject({ enviados: 2, desistiu: 1 });
    expect(push.textosDe(noTeto.aparelho)).toEqual([]);
    expect(push.textosDe(quase.aparelho)).toEqual(["Pedido de Ana: pagamento confirmado"]);
    expect(push.textosDe(comum.aparelho)).toEqual(["Pedido de Ana: pagamento confirmado"]);
    expect(await envios(noTeto.ref)).toEqual([{ etapa: "pago", situacao: "desistiu", tentativas: 20, resposta: null }]);
    expect(await envios(quase.ref)).toEqual([{ etapa: "pago", situacao: "enviado", tentativas: 20, resposta: 201 }]);
    await volta();
    expect(push.textosDe(noTeto.aparelho)).toEqual([]);
  });

  it("o 'desistiu' do teto não pega o aviso que outro worker está enviando (o prazo de quem pegou ainda vale); depois do prazo, sim (revisão do PR 363, rodada 2, item 6)", async () => {
    const p = await pagar({ receber: "retirada" });
    const emEnvio = await inscrever(p.segredo);
    await confirmar(p.segredo);
    await prepararSomente();
    // Outro worker acabou de pegar (de 19 para 20 tentativas; a próxima vez é o prazo dele, daqui a 2 min).
    await sql`UPDATE loja_aviso_envio e SET tentativas = 20, proxima_em = clock_timestamp() + interval '2 minutes' FROM loja_aviso_inscricao i
      WHERE i.id = e.inscricao_id AND i.ref = ${emEnvio.ref}`.execute(db);
    expect(await enviarAvisosPendentes(worker, chaves, { enviar: push.enviar })).toMatchObject({ desistiu: 0 });
    expect(await envios(emEnvio.ref)).toEqual([{ etapa: "pago", situacao: "pendente", tentativas: 20, resposta: null }]);
    // O outro worker grava o resultado normalmente.
    await sql`UPDATE loja_aviso_envio e SET situacao = 'enviado', resposta = 201, terminado_em = clock_timestamp() FROM loja_aviso_inscricao i
      WHERE i.id = e.inscricao_id AND i.ref = ${emEnvio.ref} AND e.situacao = 'pendente'`.execute(db);
    expect((await envios(emEnvio.ref))[0]!.situacao).toBe("enviado");
    // Se ele tivesse caído: passado o prazo, desiste.
    const q = await pagar({ receber: "retirada" });
    const caiu = await inscrever(q.segredo);
    await confirmar(q.segredo);
    await prepararSomente();
    await sql`UPDATE loja_aviso_envio e SET tentativas = 20, proxima_em = clock_timestamp() - interval '1 second' FROM loja_aviso_inscricao i
      WHERE i.id = e.inscricao_id AND i.ref = ${caiu.ref}`.execute(db);
    expect(await enviarAvisosPendentes(worker, chaves, { enviar: push.enviar })).toMatchObject({ desistiu: 1 });
    expect((await envios(caiu.ref))[0]!.situacao).toBe("desistiu");
  });

  it("o link vence (7 dias): a inscrição termina e os dados saem; o cliente para: termina e nada mais sai", async () => {
    const p = await pagar({ receber: "retirada" });
    const { ref } = await inscrever(p.segredo);
    await encerrarELimparAvisos(worker, new Date(Date.now() + 7 * 24 * 3600_000 + 60_000));
    expect(await inscricao(ref)).toMatchObject({ motivo: "link_vencido", endpoint: null });
    const q = await pagar({ receber: "retirada" });
    const b = await inscrever(q.segredo);
    await pararAvisos(loja, q.segredo, { endpoint: b.aparelho.inscricao.endpoint });
    // Parar de novo, ou com um endereço que não está inscrito: a mesma resposta.
    expect(await pararAvisos(loja, q.segredo, { endpoint: b.aparelho.inscricao.endpoint })).toEqual({ ok: true });
    expect(await pararAvisos(loja, q.segredo, { endpoint: "https://fcm.googleapis.com/fcm/send/outro" })).toEqual({ ok: true });
    expect((await erroDe(pararAvisos(loja, "A".repeat(43), { endpoint: b.aparelho.inscricao.endpoint }))).message).toBe(LINK_NAO_ENCONTRADO);
    await confirmar(q.segredo);
    await volta();
    expect(push.textosDe(b.aparelho)).toEqual([]);
    expect(await inscricao(b.ref)).toMatchObject({ motivo: "cliente", endpoint: null });
  });

  it("pedido da conta: o aviso tem só o primeiro nome (o que o link mostra a qualquer um); 'Sair', 'Sair de todos', 'Apagar a conta' e a sessão vencida param os avisos", async () => {
    const casos: { nome: string; sair: (c: Awaited<ReturnType<typeof novaConta>>) => Promise<unknown> }[] = [
      { nome: "sair", sair: (c) => sairDaContaDoCliente(loja, c.segredo) },
      { nome: "sair de todos", sair: (c) => sairDeTodosOsAparelhos(loja, c.segredo) },
      { nome: "apagar", sair: (c) => apagarContaDoCliente(loja, c.segredo, { confirmar: true }) },
      // A sessão vencida: só no banco de teste, o prazo recua sem os gatilhos (desde a 0133 a sessão só recebe o fim).
      {
        nome: "sessão vencida",
        sair: (c) =>
          db.transaction().execute(async (trx) => {
            await sql`SET LOCAL session_replication_role = replica`.execute(trx);
            await sql`UPDATE cliente_sessao SET criada_em = now() - interval '2 seconds', expira_em = now() - interval '1 second' WHERE id = ${c.sessaoId}`.execute(trx);
          }),
      },
    ];
    for (const caso of casos) {
      const c = await novaConta();
      const p = await pagar({ receber: "entrega", contaId: c.contaId, segredoDaConta: c.segredo, nomeDoCliente: "Bruna Cliente Sobrenome" });
      const { ref, aparelho } = await inscrever(p.segredo, { contaId: c.contaId, sessaoId: c.sessaoId });
      await confirmar(p.segredo);
      await volta();
      expect(push.textosDe(aparelho), caso.nome).toEqual(["Pedido de Bruna: pagamento confirmado"]);
      expect(push.recebidos.find((r) => r.endpoint === aparelho.inscricao.endpoint)!.conteudo.conta).toBe(true);
      await caso.sair(c);
      await tocar(p.pedidoId, "preparo");
      await volta();
      expect(push.textosDe(aparelho), caso.nome).toHaveLength(1);
      expect(await inscricao(ref), caso.nome).toMatchObject({ motivo: "saiu_da_conta", endpoint: null, p256dh: null, auth: null });
    }
  });

  it("aviso pendente de uma sessão que acabou de sair não sai (a sessão é conferida no envio)", async () => {
    const c = await novaConta();
    const p = await pagar({ receber: "retirada", contaId: c.contaId, segredoDaConta: c.segredo });
    const { ref, aparelho } = await inscrever(p.segredo, { contaId: c.contaId, sessaoId: c.sessaoId });
    await confirmar(p.segredo);
    await prepararSomente();
    expect((await envios(ref))[0]).toMatchObject({ situacao: "pendente", tentativas: 0 });
    // A sessão termina por fora (sem passar pelo "Sair" da loja): o envio confere e não manda.
    await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE id = ${c.sessaoId}`.execute(db);
    await enviarAvisosPendentes(worker, chaves, { enviar: push.enviar });
    expect(push.textosDe(aparelho)).toEqual([]);
    await volta();
    expect((await envios(ref))[0]).toMatchObject({ situacao: "sem_inscricao", tentativas: 0 });
  });

  it("endereço fora da lista gravado por fora da loja: o worker nunca manda para ele", async () => {
    const p = await pagar({ receber: "retirada" });
    const a = aparelhoFalso();
    await sql`INSERT INTO loja_aviso_inscricao (loja_pedido_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial)
      VALUES (${p.lojaPedidoId}, 'https://interno.exemplo.com/roubar', ${a.inscricao.keys.p256dh}, ${a.inscricao.keys.auth}, sha256('fora'), 'aguardando')`.execute(db);
    await confirmar(p.segredo);
    let chamadas = 0;
    await rodarAvisosDaLoja(worker, chaves, {
      enviar: async (url, init) => {
        chamadas++;
        return push.enviar(url, init);
      },
    });
    expect(chamadas).toBe(0);
    const r = (await sql<{ situacao: string; motivo: string }>`SELECT e.situacao, f.motivo FROM loja_aviso_envio e JOIN loja_aviso_inscricao i ON i.id = e.inscricao_id
      JOIN loja_aviso_inscricao_fim f ON f.inscricao_id = i.id WHERE i.loja_pedido_id = ${p.lojaPedidoId}`.execute(db)).rows;
    expect(r).toEqual([{ situacao: "desistiu", motivo: "servidor_recusou" }]);
  });

  it("os gatilhos: a inscrição só muda para limpar (uma vez, depois do fim); o fim não muda; o aviso só anda para a frente", async () => {
    const p = await pagar({ receber: "retirada" });
    const { ref } = await inscrever(p.segredo);
    const i = await inscricao(ref);
    await expect(sql`UPDATE loja_aviso_inscricao SET endpoint = NULL, p256dh = NULL, auth = NULL, limpa_em = now() WHERE id = ${i.id}`.execute(worker)).rejects.toThrow(/depois do fim/);
    await expect(sql`UPDATE loja_aviso_inscricao SET etapa_inicial = 'pago' WHERE id = ${i.id}`.execute(worker)).rejects.toThrow(/não muda/);
    await confirmar(p.segredo);
    await volta();
    await expect(sql`UPDATE loja_aviso_envio SET situacao = 'pendente', terminado_em = NULL FROM loja_aviso_inscricao x WHERE x.id = loja_aviso_envio.inscricao_id AND x.ref = ${ref}`.execute(worker)).rejects.toThrow(/só anda para a frente/);
    await pararAvisos(loja, p.segredo, { endpoint: (await inscricao(ref)).endpoint! });
    // O fim nem o worker muda (Segurança S11b: ele só grava o fim, não muda).
    await expect(sql`UPDATE loja_aviso_inscricao_fim SET motivo = 'link_vencido' WHERE inscricao_id = ${i.id}`.execute(worker)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`UPDATE loja_aviso_inscricao_fim SET motivo = 'link_vencido' WHERE inscricao_id = ${i.id}`.execute(db)).rejects.toThrow(/não muda/);
    await volta();
    expect((await inscricao(ref)).endpoint).toBeNull();
    await expect(sql`UPDATE loja_aviso_inscricao SET limpa_em = now() WHERE id = ${i.id}`.execute(worker)).rejects.toThrow(/não muda/);
    // O worker não apaga nada (RC-17).
    await expect(sql`DELETE FROM loja_aviso_envio`.execute(worker)).rejects.toThrow(/permission denied|permissão negada/);
  });

  it("sem as chaves (avisos desligados no servidor): nenhum aviso sai; as inscrições terminadas ainda são limpas", async () => {
    const p = await pagar({ receber: "retirada" });
    const { ref, aparelho } = await inscrever(p.segredo);
    await confirmar(p.segredo);
    await rodarAvisosDaLoja(worker, null, { enviar: push.enviar });
    expect(push.textosDe(aparelho)).toEqual([]);
    expect(await envios(ref)).toEqual([]);
    await pararAvisos(loja, p.segredo, { endpoint: aparelho.inscricao.endpoint });
    await rodarAvisosDaLoja(worker, null);
    expect((await inscricao(ref)).endpoint).toBeNull();
  });

  it("a cifra e o conteúdo: o aviso decifrado é o conteúdo montado; convênio vira 'pedido confirmado'; sem nome, 'Seu pedido'", () => {
    const a = aparelhoFalso();
    const conteudo = conteudoDoAviso({ ref: randomUUID(), etapa: "pago", nome: "  Joana   da Silva ", conta: true, naFatura: true });
    expect(conteudo.texto).toBe("Pedido de Joana: pedido confirmado");
    expect(conteudoDoAviso({ ref: randomUUID(), etapa: "saiu_para_entrega", nome: null, conta: false, naFatura: false }).texto).toBe("Seu pedido: saiu para entrega");
    const pedido = montarAviso(chaves, { endpoint: a.inscricao.endpoint, ...a.inscricao.keys }, conteudo);
    expect(pedido.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(JSON.parse(decifrar(pedido.body!, a))).toEqual(conteudo);
    // Outro aparelho não decifra.
    expect(() => decifrar(pedido.body!, aparelhoFalso())).toThrow();
  });
});

/** Só a parte que cria os avisos (sem mandar), para os testes que precisam do aviso pendente. */
async function prepararSomente() {
  const { prepararAvisos } = await import("../src/loja-avisos");
  await prepararAvisos(worker);
}
