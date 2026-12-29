/**
 * O aviso no celular "Senha 047 pronta" pelo Acompanhe sem conta (plano da senha, PR 10; S6 e D8; migração 0173), contra
 * PostgreSQL real, só dados fictícios. A loja liga no papel restrito dela (`erp_loja`); o worker manda no `erp_worker`, para um
 * servidor de push falso que confere a assinatura VAPID e decifra. Cobre:
 *  - ligar: só com o link certo (o mesmo "não achei"), só com o pedido esperando, o mesmo aparelho uma vez, teto de 5, parar;
 *  - o envio: nada antes do "pronto"; no "pronto", UM aviso só com a senha (nada de nome, itens, valores ou observação), e a
 *    inscrição termina já sem os dados do aparelho;
 *  - idempotência: voltas repetidas, quatro voltas ao mesmo tempo, o "pronto" desfeito e refeito: o aviso sai uma vez só;
 *  - o "pronto" desfeito antes do envio: o aviso não sai, e sai uma vez quando fica pronto de novo;
 *  - o fim: entregue antes do aviso, pedido terminado ou link vencido encerram e esvaziam (LGPD); 404 do servidor de push;
 *  - as permissões (a loja só pelas funções, a gestão sem acesso, o worker não cria inscrição) e o RC-01.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  abrirRetiradas,
  ACOMPANHE_NAO_ENCONTRADO,
  AVISO_DA_SENHA_MUITOS,
  AVISO_DA_SENHA_TERMINOU,
  cadastrarEstacao,
  CODIGO_DE_TESTE,
  conferirEstoque,
  desfazerToque,
  enviarRodada,
  entregarRetirada,
  lancarItem,
  ligarAvisoDaSenha,
  linkDoAcompanhe,
  pararAvisoDaSenha,
  pegarRetirada,
  resumoDoAcompanhe,
  revogarEstacao,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  tocarItens,
  type Ator,
  type ChavesDoWebPush,
} from "../src/index";
import { encerrarAvisosDaSenha, prepararAvisosDaSenha, rodarAvisosDaSenha, TENTATIVAS_DA_SENHA } from "../src/acompanhe-avisos-envio";
import { entrarNaEstacao } from "../src/estacao";
import { textoDaSenha } from "../src/pedidos-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";
import { chavesNovas } from "./avisos-apoio";
import { aparelhoFalso, ServidorDePushFalso, type AparelhoFalso } from "./servidor-de-push-falso";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
let gerente: Ator;
let atendente: Ator;
let cafe: number;
let cozinha: { id: number; token: string };
let chaves: ChavesDoWebPush;
let push: ServidorDePushFalso;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const NOME_DO_CLIENTE = `Cliente Secreto ${s}`;
const OBSERVACAO = `Sem cebola segredo ${s}`;
const criados: number[] = [];

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria Aviso Senha") })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa Aviso Senha"), area: "cozinha" })).id;
  cafe = (await salvarProduto(db, gerente, { nome: nome("Café Aviso Senha"), categoriaId: cat, precoCentavos: 1234, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet Aviso Senha") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
  chaves = chavesNovas();
  push = new ServidorDePushFalso();
  await push.ligar();
});
beforeEach(() => {
  push.responder = () => 201;
});
afterEach(async () => {
  expect(push.erros).toEqual([]);
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await revogarEstacao(db, gerente, cozinha.id);
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await encerrarAvisosDaSenha(db);
  await push.desligar();
  for (const b of [loja, app, worker]) await b.destroy();
  await db.destroy();
});

/** Um pedido de balcão enviado à cozinha (a senha nasce no 1º envio), com nome e observação que nunca podem aparecer. */
async function balcao(): Promise<{ pedidoId: number; segredo: string; senha: string }> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: NOME_DO_CLIENTE, nomeNaTv: true })).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: cafe, quantidade: 1, observacao: OBSERVACAO });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  const segredo = (await linkDoAcompanhe(app, pedidoId))!;
  expect(segredo).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const numero = (await sql<{ n: number }>`SELECT numero AS n FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n;
  return { pedidoId, segredo, senha: textoDaSenha(numero) };
}
const ticketItens = async (pedidoId: number) =>
  (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
const tocar = async (pedidoId: number, para: "fila" | "preparo" | "pronto") => tocarItens(db, cozinha.token, { ticketItemIds: await ticketItens(pedidoId), para });
/** A cozinha desfaz o "pronto" de todos os itens do pedido (volta a "preparando", como o Acompanhe mostra). */
async function desfazerPronto(pedidoId: number) {
  const prontos = (
    await sql<{ id: number }>`SELECT x.id::int AS id FROM producao_item_evento x WHERE x.ticket_item_id IN (${sql.join(await ticketItens(pedidoId))})
      AND x.situacao = 'pronto' AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = x.id)`.execute(db)
  ).rows;
  expect(prontos.length).toBeGreaterThan(0);
  for (const ev of prontos) await desfazerToque(db, cozinha.token, { eventoId: ev.id });
}
/** O dia seguinte a uma data "AAAA-MM-DD". */
const dataSeguinte = (dia: string) => new Date(Date.parse(`${dia}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
/**
 * Só no teste: um fuso POSIX em que agora é meio-dia do dia seguinte a `dia` ("TBB-hh:mm:ss" é a leste do UTC; o PostgreSQL
 * aceita até 167 h, como o fuso escolhido na hora de senha-do-balcao.teste.ts). Meio-dia: longe das duas meias-noites.
 */
async function fusoNoDiaSeguinte(dia: string): Promise<string> {
  const k = Math.round(
    Number((await sql<{ s: number }>`SELECT extract(epoch FROM ((${dia}::date + 1) + time '12:00') AT TIME ZONE 'UTC' - clock_timestamp())::float8 AS s`.execute(db)).rows[0]!.s),
  );
  expect(k).toBeGreaterThan(0);
  const dois = (x: number) => String(x).padStart(2, "0");
  return `TBB-${dois(Math.floor(k / 3600))}:${dois(Math.floor((k % 3600) / 60))}:${dois(k % 60)}`;
}
/** Liga o aviso de um aparelho novo pela loja (papel erp_loja). */
async function ligar(segredo: string, a: AparelhoFalso = aparelhoFalso()) {
  push.conhecer(a);
  const { ref } = await ligarAvisoDaSenha(loja, segredo, a.inscricao);
  return { ref, aparelho: a };
}
const volta = (banco: Banco = worker) => rodarAvisosDaSenha(banco, chaves, { enviar: push.enviar });
const erroDe = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as Error & { codigo?: string };
  }
  throw new Error("devia falhar");
};
const inscricoes = async (pedidoId: number) =>
  (
    await sql<{ fim_motivo: string | null; limpa: boolean; endpoint: string | null; p256dh: string | null; auth: string | null; resumo: Buffer | null }>`
      SELECT fim_motivo, limpa_em IS NOT NULL AS limpa, endpoint, p256dh, auth, endpoint_resumo AS resumo
      FROM acompanhe_aviso_inscricao WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)
  ).rows;
const envios = async (pedidoId: number) =>
  (
    await sql<{ situacao: string }>`SELECT x.situacao FROM acompanhe_aviso_envio x JOIN acompanhe_aviso_inscricao i ON i.id = x.inscricao_id
      WHERE i.pedido_id = ${pedidoId} ORDER BY x.id`.execute(db)
  ).rows.map((r) => r.situacao);
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; baixas: number; movimentos: number; senhas: number; fins: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM estoque_movimento) AS movimentos,
        (SELECT count(*)::int FROM pedido_senha WHERE pedido_id = ${pedidoId}) AS senhas,
        (SELECT count(*)::int FROM pedido_fim WHERE pedido_id = ${pedidoId}) AS fins`.execute(db)
  ).rows[0]!;
/** Peguei e Entregue do atendente (o cliente levou). */
async function entregar(pedidoId: number) {
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  const retirada = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
  await pegarRetirada(db, atendente, { retiradaId: retirada });
  await entregarRetirada(db, atendente, { retiradaId: retirada });
}

describe("ligar o aviso pelo Acompanhe", () => {
  it("só com o link certo e o pedido esperando; o mesmo aparelho uma vez; teto de 5; parar abre a vaga", async () => {
    const p = await balcao();
    // Link errado, fora do formato, vazio: a mesma resposta do Acompanhe.
    for (const errado of ["x".repeat(43), "curto", "", 42])
      expect(await erroDe(ligarAvisoDaSenha(loja, errado, aparelhoFalso().inscricao))).toMatchObject({ codigo: "nao_encontrado", message: ACOMPANHE_NAO_ENCONTRADO });
    // Inscrição torta ou de servidor fora da lista: recusada.
    expect((await erroDe(ligarAvisoDaSenha(loja, p.segredo, { endpoint: "https://exemplo.com/x", keys: aparelhoFalso().inscricao.keys }))).codigo).toBe("dados_invalidos");
    const a = await ligar(p.segredo);
    // O mesmo aparelho de novo: a mesma inscrição.
    expect((await ligar(p.segredo, a.aparelho)).ref).toBe(a.ref);
    for (let i = 0; i < 4; i++) await ligar(p.segredo);
    expect((await erroDe(ligar(p.segredo))).codigo).toBe("conflito");
    await pararAvisoDaSenha(loja, p.segredo, { endpoint: a.aparelho.inscricao.endpoint });
    await ligar(p.segredo);
    expect((await inscricoes(p.pedidoId)).map((i) => i.fim_motivo)).toEqual(["parou", null, null, null, null, null]);
    // Parar com o link errado: o mesmo "não achei".
    expect((await erroDe(pararAvisoDaSenha(loja, "y".repeat(43), { endpoint: a.aparelho.inscricao.endpoint }))).codigo).toBe("nao_encontrado");
    // Teto total (revisão do PR 684, L3): ligar e parar em sequência não cria linhas sem fim; 20 por pedido.
    const t = await balcao();
    for (let i = 0; i < 20; i++) {
      const x = await ligar(t.segredo);
      await pararAvisoDaSenha(loja, t.segredo, { endpoint: x.aparelho.inscricao.endpoint });
    }
    expect(await erroDe(ligar(t.segredo))).toMatchObject({ codigo: "conflito", message: AVISO_DA_SENHA_MUITOS });
    expect(await inscricoes(t.pedidoId)).toHaveLength(20);
    // Pronto: não há mais o que avisar.
    await tocar(p.pedidoId, "pronto");
    expect(await erroDe(ligar(p.segredo))).toMatchObject({ codigo: "conflito", message: AVISO_DA_SENHA_TERMINOU });
  });

  it("permissões: a loja só pelas funções, a gestão sem acesso, o worker não cria inscrição nem chama as funções", async () => {
    for (const consulta of ["SELECT * FROM acompanhe_aviso_inscricao", "SELECT * FROM acompanhe_aviso_envio", "SELECT pedido_id FROM acompanhe_aviso_inscricao"])
      for (const b of [loja, app]) await expect(sql.raw(`${consulta} LIMIT 1`).execute(b), consulta).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`INSERT INTO acompanhe_aviso_inscricao (pedido_id) VALUES (1)`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`INSERT INTO acompanhe_aviso_inscricao (pedido_id, endpoint, p256dh, auth, endpoint_resumo) SELECT 1, 'a', 'b', 'c', sha256('d') WHERE false`.execute(worker)).rejects.toThrow(
      /permission denied|permissão negada/,
    );
    for (const f of ["acompanhe_aviso_ligar(NULL, NULL, NULL, NULL, NULL)", "acompanhe_aviso_parar(NULL, NULL)"])
      for (const b of [app, worker]) await expect(sql.raw(`SELECT * FROM ${f}`).execute(b), f).rejects.toThrow(/permission denied|permissão negada/);
    // O worker lê, termina e esvazia; a gestão nem isso.
    await sql`SELECT endpoint FROM acompanhe_aviso_inscricao LIMIT 1`.execute(worker);
    // Só termina e esvazia: mudar o pedido de uma inscrição, apagar ou reabrir, recusado (mesmo para o dono).
    const p = await balcao();
    await ligar(p.segredo);
    await expect(sql`UPDATE acompanhe_aviso_inscricao SET pedido_id = pedido_id + 1 WHERE pedido_id = ${p.pedidoId}`.execute(db)).rejects.toThrow(/só termina/);
    await expect(sql`DELETE FROM acompanhe_aviso_inscricao WHERE pedido_id = ${p.pedidoId}`.execute(db)).rejects.toThrow();
  });
});

describe("o envio pelo worker (uma vez só por senha pronta)", () => {
  it("nada antes do pronto; no pronto, UM aviso só com a senha; voltas repetidas e juntas não repetem; o pronto refeito não repete; a inscrição termina limpa", async () => {
    const p = await balcao();
    const antes = await efeitos(p.pedidoId);
    const { ref, aparelho } = await ligar(p.segredo);
    await volta();
    await tocar(p.pedidoId, "preparo");
    await volta();
    expect(push.textosDe(aparelho)).toEqual([]);
    await tocar(p.pedidoId, "pronto");
    // Quatro voltas ao mesmo tempo (dois workers, reinício) e mais duas depois.
    await Promise.all([volta(), volta(), volta(), volta()]);
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual([`Senha ${p.senha} pronta`]);
    // O evento repetido: a cozinha desfaz e refaz o pronto. Nada de novo.
    await desfazerPronto(p.pedidoId);
    await volta();
    await tocar(p.pedidoId, "pronto");
    await volta();
    expect(push.textosDe(aparelho)).toHaveLength(1);
    expect(await envios(p.pedidoId)).toEqual(["enviado"]);
    // O conteúdo: só estes campos, só a senha no texto.
    const r = push.recebidos.find((x) => x.endpoint === aparelho.inscricao.endpoint)!;
    expect(Object.keys(r.conteudo).sort()).toEqual(["conta", "etapa", "etiqueta", "ref", "texto", "titulo"]);
    expect(r.conteudo).toMatchObject({ titulo: "E-MOTION", texto: `Senha ${p.senha} pronta`, ref, conta: false, etiqueta: `${ref}:senha` });
    expect(r.vapid).toMatchObject({ sub: "mailto:avisos@exemplo.com", k: chaves.publica });
    expect(Number(r.cabecalhos.ttl)).toBe(900);
    expect(r.cabecalhos.urgency).toBe("high");
    for (const proibido of [NOME_DO_CLIENTE, "Cliente", OBSERVACAO, "cebola", "Café", "12,34", "1234", "R$"])
      expect(`${r.conteudo.titulo} ${r.conteudo.texto}`, proibido).not.toContain(proibido);
    // A inscrição terminou ("avisado") e perdeu o endereço, as chaves e o resumo.
    expect(await inscricoes(p.pedidoId)).toEqual([{ fim_motivo: "avisado", limpa: true, endpoint: null, p256dh: null, auth: null, resumo: null }]);
    // RC-01: nenhuma baixa, ticket, senha ou fim a mais.
    expect(await efeitos(p.pedidoId)).toEqual(antes);
  });

  it("o pronto desfeito antes do envio: o aviso não sai; quando fica pronto de novo, sai uma vez", async () => {
    const p = await balcao();
    const { aparelho } = await ligar(p.segredo);
    await tocar(p.pedidoId, "pronto");
    expect(await prepararAvisosDaSenha(worker)).toMatchObject({ criados: 1 });
    await desfazerPronto(p.pedidoId);
    expect(await volta()).toMatchObject({ voltaram: 1, enviados: 0 });
    expect(push.textosDe(aparelho)).toEqual([]);
    await tocar(p.pedidoId, "pronto");
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual([`Senha ${p.senha} pronta`]);
    expect(await envios(p.pedidoId)).toEqual(["superado", "enviado"]);
  });

  it("dois aparelhos: um aviso para cada; 404 do servidor de push encerra a do aparelho e esvazia", async () => {
    const p = await balcao();
    const a = await ligar(p.segredo);
    const b = await ligar(p.segredo);
    push.responder = (endpoint) => (endpoint === b.aparelho.inscricao.endpoint ? 410 : 201);
    await tocar(p.pedidoId, "pronto");
    await volta();
    expect(push.textosDe(a.aparelho)).toEqual([`Senha ${p.senha} pronta`]);
    expect(push.textosDe(b.aparelho)).toEqual([]);
    expect((await inscricoes(p.pedidoId)).map((i) => [i.fim_motivo, i.limpa])).toEqual([
      ["avisado", true],
      ["servidor_recusou", true],
    ]);
  });

  it("falha do servidor de push: tenta de novo e sai uma vez; sem chaves, só encerra e limpa", async () => {
    const p = await balcao();
    const { aparelho } = await ligar(p.segredo);
    await tocar(p.pedidoId, "pronto");
    push.responder = () => 503;
    expect(await volta()).toMatchObject({ falhas: 1, enviados: 0 });
    push.responder = () => 201;
    await sql`UPDATE acompanhe_aviso_envio x SET proxima_em = now() FROM acompanhe_aviso_inscricao i WHERE i.id = x.inscricao_id AND i.pedido_id = ${p.pedidoId}`.execute(db);
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual([`Senha ${p.senha} pronta`]);
    // Sem chaves: nada sai, mas o fim do pedido ainda limpa.
    const q = await balcao();
    const outro = await ligar(q.segredo);
    await tocar(q.pedidoId, "pronto");
    await rodarAvisosDaSenha(worker, null, { enviar: push.enviar });
    expect(push.textosDe(outro.aparelho)).toEqual([]);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${q.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    await rodarAvisosDaSenha(worker, null);
    expect((await inscricoes(q.pedidoId)).map((i) => [i.fim_motivo, i.limpa])).toEqual([["pedido_terminou", true]]);
  });

  it("o aviso que desiste (503 até o fim) ou vence sem sair: a inscrição termina e os dados do aparelho saem (revisão do PR 684, L1)", async () => {
    const semDados = async (pedidoId: number) => expect(await inscricoes(pedidoId)).toEqual([{ fim_motivo: "nao_entregue", limpa: true, endpoint: null, p256dh: null, auth: null, resumo: null }]);
    const agora = (pedidoId: number) =>
      sql`UPDATE acompanhe_aviso_envio x SET proxima_em = now() FROM acompanhe_aviso_inscricao i WHERE i.id = x.inscricao_id AND i.pedido_id = ${pedidoId} AND x.situacao = 'pendente'`.execute(db);
    // Desistiu: o servidor de push responde 503 em todas as tentativas.
    const p = await balcao();
    const { aparelho } = await ligar(p.segredo);
    await tocar(p.pedidoId, "pronto");
    push.responder = () => 503;
    for (let i = 0; i < TENTATIVAS_DA_SENHA; i++) {
      await agora(p.pedidoId);
      await volta();
    }
    expect(await envios(p.pedidoId)).toEqual(["desistiu"]);
    await entregar(p.pedidoId);
    await volta();
    await volta();
    expect(push.textosDe(aparelho)).toEqual([]);
    await semDados(p.pedidoId);
    // Vencido: o aviso pendente passou de 15 min sem sair (a hora dele é recuada só neste pedido do teste).
    const q = await balcao();
    await ligar(q.segredo);
    await tocar(q.pedidoId, "pronto");
    expect(await volta()).toMatchObject({ falhas: 1 });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE acompanhe_aviso_envio x SET criado_em = now() - interval '16 minutes' FROM acompanhe_aviso_inscricao i WHERE i.id = x.inscricao_id AND i.pedido_id = ${q.pedidoId}`.execute(trx);
    });
    push.responder = () => 201;
    await entregar(q.pedidoId);
    await volta();
    await volta();
    expect(await envios(q.pedidoId)).toEqual(["vencido"]);
    await semDados(q.pedidoId);
  });

  it("o fim (LGPD): entregue antes do aviso, pedido terminado e link vencido encerram sem aviso e esvaziam", async () => {
    // Entregue antes de o worker ver o pronto: nenhum aviso.
    const a = await balcao();
    const x = await ligar(a.segredo);
    await tocar(a.pedidoId, "pronto");
    await entregar(a.pedidoId);
    await volta();
    expect(push.textosDe(x.aparelho)).toEqual([]);
    expect((await inscricoes(a.pedidoId)).map((i) => [i.fim_motivo, i.limpa])).toEqual([["pedido_terminou", true]]);
    // Cancelado com o aviso pendente: não sai.
    const b = await balcao();
    const y = await ligar(b.segredo);
    await tocar(b.pedidoId, "pronto");
    await prepararAvisosDaSenha(worker);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${b.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    await volta();
    expect(push.textosDe(y.aparelho)).toEqual([]);
    expect(await envios(b.pedidoId)).toEqual(["superado"]);
    expect((await inscricoes(b.pedidoId)).map((i) => [i.fim_motivo, i.limpa])).toEqual([["pedido_terminou", true]]);
    // O link venceu (passou a meia-noite do dia da senha, no fuso da unidade): encerrada como "venceu" e esvaziada.
    // A senha fica como o sistema a deu (hoje, na sequência do dia); quem anda é o relógio da loja: só no teste, a unidade vai
    // para um fuso em que agora já é o dia seguinte ao da senha, e volta no fim. Antes o teste empurrava a senha para ontem por
    // fora dos gatilhos, o que deixava um buraco na sequência de hoje e um número solto na de ontem, e o "sem buraco" da
    // senha-do-balcao.teste.ts caía quando este arquivo rodava antes (PR do teste da sequência da senha, 29/12/2026).
    const c = await balcao();
    await ligar(c.segredo);
    const daSenha = (
      await sql<{ unidade: number; fuso: string; dia: string }>`SELECT s.unidade_id AS unidade, u.fuso_horario AS fuso, to_char(s.dia, 'YYYY-MM-DD') AS dia
        FROM pedido_senha s JOIN unidade u ON u.id = s.unidade_id WHERE s.pedido_id = ${c.pedidoId}`.execute(db)
    ).rows[0]!;
    await sql`UPDATE unidade SET fuso_horario = ${await fusoNoDiaSeguinte(daSenha.dia)} WHERE id = ${daSenha.unidade}`.execute(db);
    try {
      expect(
        (await sql<{ d: string }>`SELECT to_char(now() AT TIME ZONE fuso_horario, 'YYYY-MM-DD HH24') AS d FROM unidade WHERE id = ${daSenha.unidade}`.execute(db)).rows[0]!.d,
      ).toMatch(new RegExp(`^${dataSeguinte(daSenha.dia)} 1[12]$`));
      await volta();
      expect((await inscricoes(c.pedidoId)).map((i) => [i.fim_motivo, i.limpa])).toEqual([["venceu", true]]);
      // E o link vencido não liga mais nada (o mesmo "não achei").
      expect((await erroDe(ligar(c.segredo))).codigo).toBe("nao_encontrado");
      // A função do banco direto, no papel da loja, sem passar pelo domínio (revisão do PR 684, L4): recusa o link vencido.
      const a2 = aparelhoFalso().inscricao;
      expect(
        (await sql<{ ref: string | null; resultado: string }>`SELECT ref, resultado FROM acompanhe_aviso_ligar(${resumoDoAcompanhe(c.segredo)}, ${a2.endpoint}, ${a2.keys.p256dh}, ${a2.keys.auth}, sha256(${a2.endpoint}::bytea))`.execute(loja)).rows,
      ).toEqual([{ ref: null, resultado: "nao_encontrado" }]);
      expect((await sql<{ ok: boolean }>`SELECT acompanhe_aviso_parar(${resumoDoAcompanhe(c.segredo)}, sha256(${a2.endpoint}::bytea)) AS ok`.execute(loja)).rows).toEqual([{ ok: false }]);
      expect(await inscricoes(c.pedidoId)).toHaveLength(1);
    } finally {
      await sql`UPDATE unidade SET fuso_horario = ${daSenha.fuso} WHERE id = ${daSenha.unidade}`.execute(db);
    }
  });
});
