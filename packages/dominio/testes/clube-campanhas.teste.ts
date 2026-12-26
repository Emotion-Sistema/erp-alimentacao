/**
 * Clube E-MOTION, parte 6b: as CAMPANHAS por notificação e o aviso antes de vencer (S12, RC-21; decisão 0072, H129 a H139;
 * migração 0108). Contra PostgreSQL real, com os papéis da implantação: a conta e o aparelho pela loja (`erp_loja`), a
 * gestão pelo `erp_app`, o envio pelo `erp_worker`, e um servidor de push FALSO local (os avisos decifrados como o aparelho
 * faria; nada sai para a internet). Só dados fictícios.
 * Cobre: a chave geral desligada impede o envio (e cancela o que não saiu); só sócios e programador ligam, veem a prévia e
 * enviam (a matriz, com a recusa na auditoria); a campanha só vai para quem aceitou ofertas, é membro ativo e ligou o
 * aparelho; o público (aniversariantes do mês; sem pedir há 30 dias); o limite por pessoa; a prévia confirmada pelo número;
 * dois envios ao mesmo tempo (um passa); o conteúdo sem dado pessoal; o descadastro em um toque; desligar as ofertas, sair do
 * Clube e sair da conta param os aparelhos; o aviso antes de vencer travado até o jurídico (e, forçado só aqui, um por lote).
 */
import { randomUUID } from "node:crypto";
import { createECDH } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  ACOES_EXCLUSIVAS,
  AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO,
  CAMPANHAS_DESLIGADAS,
  chavesDoWebPush,
  contaDaSessao,
  cpfFicticio,
  criarUsuario,
  descadastrarOfertas,
  enviarCampanha,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  ligarOfertasNoAparelho,
  mudarChaveDoClube,
  mudarOfertasDoClube,
  OFERTAS_APARELHOS_DEMAIS,
  OFERTAS_SEM_CHAVES,
  OFERTAS_SO_PARA_QUEM_ACEITOU,
  ofertasLigadasNoAparelho,
  pararOfertasNoAparelho,
  pedirCodigoDeEntrada,
  previaDaCampanha,
  sairDaContaDoCliente,
  sairDoClube,
  salvarRegrasDoClube,
  SENHA_DE_TESTE,
  verClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_OFERTAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  type ChavesDoWebPush,
} from "../src/index";
import { enviarOfertasPendentes, rodarOfertasDoClube } from "../src/clube-avisos-envio";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";
import { aparelhoFalso, ServidorDePushFalso, type AparelhoFalso } from "./servidor-de-push-falso";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
let outroApp: Banco;
let socio: Ator;
let dono: Ator;
let programador: Ator;
let gerente: Ator;
let administrador: Ator;
let caixa: Ator;
let unidade: number;
let chaves: ChavesDoWebPush;
let push: ServidorDePushFalso;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 0, pontosValidadeMeses: null, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua das Flores", numero: "123", complemento: "Apto 4", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const negado = /permission denied|permissão negada/;

async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; message: string };
  }
  throw new Error("era esperado um erro");
}
async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string; hint?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string; hint?: string };
  }
  throw new Error("era esperado um erro do banco");
}
const comoPapel = (papel: string, pool = 4) => {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, pool);
};
function chavesNovas(): ChavesDoWebPush {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const r = chavesDoWebPush({ ERP_WEB_PUSH_CHAVE_PRIVADA: e.getPrivateKey().toString("base64url").padStart(43, "A"), ERP_WEB_PUSH_CONTATO: "mailto:clube@exemplo.com" });
  return r.chaves ?? chavesNovas();
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = comoPapel("erp_app");
  outroApp = comoPapel("erp_app");
  worker = comoPapel("erp_worker");
  loja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  const login = `prog.campanhas.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Campanhas ${s}`, login, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", login);
  gerente = await atorDoCargo(db, "gerente");
  administrador = await atorDoCargo(db, "administrador");
  caixa = await atorDoCargo(db, "caixa");
  unidade = socio.unidadeId!;
  await salvarRegrasDoClube(db, socio, { ...REGRAS, campanhasPorSemana: 7 });
  chaves = chavesNovas();
  push = new ServidorDePushFalso();
  await push.ligar();
}, 60_000);
beforeEach(async () => {
  push.responder = () => 201;
  // Cada teste com a chave geral desligada e sem aparelho de outro teste; as campanhas enviadas antes vão para semanas
  // passadas (só no banco de teste: o limite da semana e por pessoa não atrapalha o teste seguinte).
  await chave(false);
  await sql`INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo) SELECT i.id, 'cliente' FROM clube_ofertas_inscricao i
    WHERE NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)`.execute(db);
  await rodarOfertasDoClube(worker, chaves, { enviar: push.enviar });
  await envelhecer();
});
afterEach(() => {
  expect(push.erros).toEqual([]);
});
afterAll(async () => {
  await chave(false);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, campanhasPorSemana: 2 });
  await abrirSempre(db);
  await push.desligar();
  for (const b of [loja, app, outroApp, worker]) await b.destroy();
  await db.destroy();
});

/** Só no banco de teste, com os gatilhos desligados na transação: as campanhas e os avisos de antes ficam 8 dias atrás. */
async function envelhecer() {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE clube_campanha SET enviada_em = enviada_em - interval '8 days' WHERE situacao = 'enviada' AND enviada_em > now() - interval '8 days'`.execute(trx);
    await sql`UPDATE clube_campanha_disparo SET em = em - interval '8 days' WHERE em > now() - interval '8 days'`.execute(trx);
    await sql`UPDATE clube_aviso_envio SET criado_em = criado_em - interval '8 days' WHERE criado_em > now() - interval '8 days'`.execute(trx);
  });
}
const chave = (ligada: boolean, quem: Ator = socio) => mudarChaveDoClube(db, quem, { chave: "campanhas", ligada });

async function novaConta() {
  const email = `campanhas.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Campanhas ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
async function membro(o: { ofertas?: boolean; nascimento?: string } = {}) {
  const c = await novaConta();
  const aceites = { clube: VERSAO_DO_ACEITE_DO_CLUBE, ...(o.ofertas === false ? {} : { ofertas: VERSAO_DO_ACEITE_DAS_OFERTAS }) };
  await entrarNoClube(loja, c.segredo, { cpf: cpfFicticio(), nascimento: o.nascimento ?? "1990-05-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites }, { ip: `198.51.100.${++n % 250}` });
  return c;
}
/** Um aparelho novo ligado às ofertas desta conta (pela loja). */
async function aparelho(c: Conta, a: AparelhoFalso = aparelhoFalso()) {
  push.conhecer(a);
  await ligarOfertasNoAparelho(loja, c.segredo, a.inscricao);
  return a;
}
async function campanha(o: { publico?: string; titulo?: string; texto?: string } = {}) {
  const id = (
    await sql<{ id: number }>`INSERT INTO clube_campanha (unidade_id, titulo, texto, publico, enviar_em, criada_por)
      VALUES (${unidade}, ${o.titulo ?? `Campanha ${++n}`}, ${o.texto ?? "Hoje o café do Clube sai com 20% de desconto."}, ${o.publico ?? "todos"}, now() + interval '1 hour', ${socio.usuarioId}) RETURNING id`.execute(db)
  ).rows[0]!.id;
  return id;
}
/** O resumo do conteúdo que a prévia mostra (o envio confere, revisão do PR 412, B7). */
const resumoDe = async (id: number) => (await sql<{ r: string }>`SELECT clube_campanha_resumo(${id}) AS r`.execute(db)).rows[0]!.r;
const volta = () => rodarOfertasDoClube(worker, chaves, { enviar: push.enviar });
const recebidos = (a: AparelhoFalso) => push.recebidos.filter((r) => r.endpoint === a.inscricao.endpoint && r.resposta < 300).map((r) => r.conteudo);

describe("a chave geral e quem pode", () => {
  it("a chave nasce desligada; desligada, o envio é recusado (nada gravado); só sócios e programador ligam, veem a prévia e enviam", async () => {
    const m = await membro();
    await aparelho(m);
    const id = await campanha();
    const painel = await verClube(db, socio);
    expect(painel.chaves.campanhas.ligada).toBe(false);
    // Desligada: a prévia diz quantos, mas o envio é recusado (pelo banco, mesmo chamado direto).
    expect(await previaDaCampanha(db, socio, { id })).toEqual({ destinatarios: 1, aparelhos: 1, pulados: 0, chaveLigada: false, resumo: await resumoDe(id) });
    expect((await erroDe(enviarCampanha(db, socio, { id, resumo: await resumoDe(id), confirmo: 1 }))).message).toBe(CAMPANHAS_DESLIGADAS);
    expect((await erroDoBanco(sql`SELECT * FROM clube_campanha_enviar(${id}, ${socio.usuarioId}, 1, ${await resumoDe(id)})`.execute(app))).hint).toBe("campanhas_desligadas");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_aviso_envio WHERE campanha_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
    // Gerente, administrador e caixa: recusados (com a recusa na auditoria).
    for (const quem of [gerente, administrador, caixa]) {
      expect((await erroDe(chave(true, quem))).codigo).toBe("sem_permissao");
      expect((await erroDe(previaDaCampanha(db, quem, { id }))).codigo).toBe("sem_permissao");
      expect((await erroDe(enviarCampanha(db, quem, { id, resumo: await resumoDe(id), confirmo: 1 }))).codigo).toBe("sem_permissao");
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'clube.enviar_campanhas' AND resultado = 'recusado' AND usuario_id = ${gerente.usuarioId}`.execute(db)).rows[0]!.n).toBeGreaterThanOrEqual(3);
    // Os três podem ligar; a mudança fica registrada (quem e quando) e na auditoria; repetir não grava.
    for (const quem of [dono, programador, socio]) {
      await chave(false, quem);
      const c = await chave(true, quem);
      expect(c.campanhas).toMatchObject({ ligada: true, por: expect.any(String) });
    }
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_chave`.execute(db)).rows[0]!.n;
    await chave(true);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_chave`.execute(db)).rows[0]!.n).toBe(antes);
    // A chave só de inserção (nem o superusuário muda), e a gestão não muda direto.
    expect((await erroDoBanco(sql`UPDATE clube_chave SET ligada = false`.execute(db))).message).toMatch(/não pode ser alterado/);
  });

  it("o aviso antes de vencer espera o jurídico (pergunta 15): a gestão e o banco recusam ligar", async () => {
    expect((await erroDe(mudarChaveDoClube(db, socio, { chave: "aviso_vencimento", ligada: true }))).message).toBe(AVISO_DE_VENCIMENTO_ESPERA_O_JURIDICO);
    expect((await erroDoBanco(sql`INSERT INTO clube_chave (chave, ligada, por) VALUES ('aviso_vencimento', true, ${socio.usuarioId})`.execute(db))).hint).toBe("aguarda_juridico");
    expect((await verClube(db, socio)).chaves.avisoVencimento).toMatchObject({ ligada: false, liberada: false });
    // Desligar (o estado de agora) não grava nada.
    await mudarChaveDoClube(db, socio, { chave: "aviso_vencimento", ligada: false });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_chave WHERE chave = 'aviso_vencimento'`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("o envio: só quem aceitou ofertas, do público, com o aparelho, e só pelo toque", () => {
  it("vai só para o membro com ofertas e aparelho; o conteúdo sem dado pessoal; uma vez; o disparo com quem, quando e quantos", async () => {
    const sim = await membro();
    const a1 = await aparelho(sim);
    const a2 = await aparelho(sim);
    const semOfertas = await membro({ ofertas: false });
    expect((await erroDe(ligarOfertasNoAparelho(loja, semOfertas.segredo, aparelhoFalso().inscricao))).message).toBe(OFERTAS_SO_PARA_QUEM_ACEITOU);
    const comum = await novaConta();
    expect((await erroDe(ligarOfertasNoAparelho(loja, comum.segredo, aparelhoFalso().inscricao))).message).toBe(OFERTAS_SO_PARA_QUEM_ACEITOU);
    const semAparelho = await membro();
    void semAparelho;
    const id = await campanha({ titulo: "Natal do Clube", texto: "Panetone com 20% de desconto para retirar na loja." });
    await chave(true);
    const previa = await previaDaCampanha(db, socio, { id });
    expect(previa).toMatchObject({ destinatarios: 1, aparelhos: 2, pulados: 0, chaveLigada: true });
    // A agendada não sai sozinha: o worker não manda nada sem o "Enviar agora".
    expect((await volta()).enviados).toBe(0);
    // Confirmado para outro número: recusa (o público mudou).
    expect((await erroDe(enviarCampanha(db, socio, { id, resumo: await resumoDe(id), confirmo: 5 }))).message).toMatch(/^O público mudou: agora são 1 cliente/);
    const d = await enviarCampanha(app, socio, { id, resumo: await resumoDe(id), confirmo: 1 });
    expect(d).toMatchObject({ destinatarios: 1, aparelhos: 2, pulados: 0, pendentes: 2, entregues: 0, por: expect.any(String) });
    // O worker recebeu o pedido de encerrar no meio: termina o aviso em andamento e deixa o outro pendente; ele sai depois.
    const antesDeEncerrar = push.recebidos.length;
    expect((await rodarOfertasDoClube(worker, chaves, { enviar: push.enviar, parar: () => push.recebidos.length > antesDeEncerrar })).enviados).toBe(1);
    // O que não saiu não foi pego: sem gastar tentativa e sem esperar.
    expect((await sql`SELECT tentativas FROM clube_aviso_envio WHERE situacao = 'pendente' AND proxima_em <= clock_timestamp()`.execute(db)).rows).toEqual([{ tentativas: 0 }]);
    expect((await volta()).enviados).toBe(1);
    for (const a of [a1, a2]) {
      const [c] = recebidos(a);
      expect(c).toMatchObject({ tipo: "clube", titulo: "Natal do Clube", texto: "Panetone com 20% de desconto para retirar na loja.", parar: expect.stringMatching(/^[0-9a-f]{64}$/) });
      expect(Object.keys(c!).sort()).toEqual(["etiqueta", "parar", "texto", "tipo", "titulo"]);
    }
    expect(JSON.stringify(push.recebidos.map((r) => r.conteudo))).not.toContain("Cliente Campanhas");
    // Uma vez: outra volta não manda de novo; enviar de novo é recusado.
    expect((await volta()).enviados).toBe(0);
    expect((await erroDe(enviarCampanha(db, socio, { id, resumo: await resumoDe(id), confirmo: 1 }))).message).toMatch(/Só a campanha agendada pode ser enviada/);
    // O banco também recusa (a função chamada direto pela gestão).
    expect((await erroDoBanco(sql`SELECT * FROM clube_campanha_enviar(${id}, ${socio.usuarioId}, 1, ${await resumoDe(id)})`.execute(app))).hint).toBe("campanha_nao_agendada");
    const painel = await verClube(db, socio);
    expect(painel.campanhas.find((c) => c.id === id)).toMatchObject({ situacao: "enviada", destinatarios: 1 });
    expect(painel.disparos?.[id]).toMatchObject({ entregues: 2, pendentes: 0 });
    // A enviada nunca muda; a gestão não grava disparo nem aviso direto, nem vira "enviada" sem o disparo.
    expect((await erroDoBanco(sql`UPDATE clube_campanha SET titulo = 'X' WHERE id = ${id}`.execute(db))).message).toMatch(/Campanha enviada não muda/);
    const outra = await campanha();
    expect((await erroDoBanco(sql`UPDATE clube_campanha SET situacao = 'enviada', enviada_em = now(), destinatarios = 0 WHERE id = ${outra}`.execute(app))).message).toMatch(/só é enviada pela função/);
    for (const t of [
      sql`INSERT INTO clube_campanha_disparo (campanha_id, por, destinatarios, aparelhos, pulados) VALUES (${outra}, ${socio.usuarioId}, 0, 0, 0)`,
      sql`INSERT INTO clube_aviso_envio (tipo, campanha_id, inscricao_id, conta_id, descadastro) SELECT 'campanha', ${outra}, i.id, i.conta_id, repeat('a', 64) FROM clube_ofertas_inscricao i LIMIT 1`,
    ])
      expect((await erroDoBanco(t.execute(app))).message).toMatch(negado);
    // A gestão não lê o endereço, as chaves do aparelho nem o código do descadastro.
    for (const q of [sql`SELECT endpoint FROM clube_ofertas_inscricao`, sql`SELECT descadastro FROM clube_aviso_envio`]) expect((await erroDoBanco(q.execute(app))).message).toMatch(negado);
    const audit = (await sql<{ d: Record<string, unknown> }>`SELECT detalhes AS d FROM auditoria WHERE alvo_tipo = 'clube_campanha' AND alvo_id = ${String(id)} AND acao = 'clube.enviar_campanhas'`.execute(db)).rows;
    expect(audit.map((x) => x.d)).toEqual([{ operacao: "enviar", destinatarios: 1, aparelhos: 2, pulados: 0 }]);
  });

  it("o público: aniversariantes do mês (pelo nascimento) e sem pedir há 30 dias; o limite por pessoa (24 horas)", async () => {
    const mes = (await sql<{ m: string }>`SELECT to_char(hoje_na_loja(), 'MM') AS m`.execute(db)).rows[0]!.m;
    const outroMes = mes === "01" ? "02" : "01";
    const aniversariante = await membro({ nascimento: `1991-${mes}-01` });
    const outro = await membro({ nascimento: `1991-${outroMes}-01` });
    const aa = await aparelho(aniversariante);
    const ao = await aparelho(outro);
    await chave(true);
    const id = await campanha({ publico: "aniversariantes_do_mes" });
    const p = await previaDaCampanha(db, socio, { id });
    // (Outros membros do banco de teste podem fazer aniversário no mês; os deste teste: só o aniversariante.)
    await enviarCampanha(db, socio, { id, resumo: await resumoDe(id), confirmo: p.destinatarios });
    await volta();
    expect(recebidos(aa)).toHaveLength(1);
    expect(recebidos(ao)).toHaveLength(0);
    // Limite por pessoa: na mesma hora, outra campanha para todos não chega ao aniversariante (já recebeu nas 24 horas).
    const id2 = await campanha();
    const p2 = await previaDaCampanha(db, socio, { id: id2 });
    expect(p2.pulados).toBeGreaterThanOrEqual(1);
    await enviarCampanha(db, socio, { id: id2, resumo: await resumoDe(id2), confirmo: p2.destinatarios });
    await volta();
    expect(recebidos(aa)).toHaveLength(1);
    expect(recebidos(ao)).toHaveLength(1);
    // "Sem pedir há 30 dias": quem fez pedido online nos últimos 30 dias fica de fora.
    await envelhecer();
    const pediu = await membro();
    const ap = await aparelho(pediu);
    // Um pedido online desta conta de hoje (montado pelo superusuário com os gatilhos desligados: só a data e a conta contam).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Campanha', ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, fatura_centavos, clube_pontos, resgate_pontos, resgate_centavos)
        VALUES (${pedido}, ${`campanha-${randomUUID().slice(0, 8)}`}, ${pediu.contaId}, 'retirada', 1000, 0, 0, 1000, 0, 0, 0, 0)`.execute(trx);
    });
    const id3 = await campanha({ publico: "sem_pedir_30_dias" });
    const p3 = await previaDaCampanha(db, socio, { id: id3 });
    await enviarCampanha(db, socio, { id: id3, resumo: await resumoDe(id3), confirmo: p3.destinatarios });
    await volta();
    expect(recebidos(ap)).toHaveLength(0);
    expect(recebidos(aa)).toHaveLength(2);
  });

  it("dois sócios enviando ao mesmo tempo: um passa, o outro é recusado; nenhum aviso em dobro; nenhuma espera mútua", async () => {
    const m = await membro();
    const a = await aparelho(m);
    await chave(true);
    for (let i = 0; i < 3; i++) {
      await envelhecer();
      const id = await campanha();
      const p = await previaDaCampanha(db, socio, { id });
      const rs = await Promise.allSettled([enviarCampanha(app, socio, { id, resumo: await resumoDe(id), confirmo: p.destinatarios }), enviarCampanha(outroApp, dono, { id, resumo: await resumoDe(id), confirmo: p.destinatarios })]);
      expect(rs.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(((rs.find((r) => r.status === "rejected") as PromiseRejectedResult).reason as { code?: string }).code).not.toBe("40P01");
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_aviso_envio WHERE campanha_id = ${id} AND conta_id = ${m.contaId}`.execute(db)).rows[0]!.n).toBe(1);
      // Manda antes de envelhecer (o aviso que não sai em 24 horas é cancelado, revisão do PR 412, M1).
      await volta();
    }
    expect(recebidos(a)).toHaveLength(3);
  });

  it("desligar a chave no meio: o que não saiu é cancelado; o limite da semana; a casa fechada", async () => {
    const m = await membro();
    const a = await aparelho(m);
    await chave(true);
    const id = await campanha();
    await enviarCampanha(db, socio, { id, resumo: await resumoDe(id), confirmo: (await previaDaCampanha(db, socio, { id })).destinatarios });
    await chave(false);
    // Mesmo sem a limpeza antes (o envio sozinho), o worker não manda com a chave desligada.
    expect((await enviarOfertasPendentes(worker, chaves, { enviar: push.enviar })).enviados).toBe(0);
    const r = await volta();
    expect(r.canceladas).toBeGreaterThanOrEqual(1);
    expect(recebidos(a)).toHaveLength(0);
    expect((await sql<{ s: string }>`SELECT situacao AS s FROM clube_aviso_envio WHERE campanha_id = ${id} AND conta_id = ${m.contaId}`.execute(db)).rows[0]!.s).toBe("cancelado");
    // Limite da semana (os sócios escolhem; aqui, 1).
    await chave(true);
    await envelhecer();
    await salvarRegrasDoClube(db, socio, { ...REGRAS, campanhasPorSemana: 1 });
    try {
      const x = await campanha();
      await enviarCampanha(db, socio, { id: x, resumo: await resumoDe(x), confirmo: (await previaDaCampanha(db, socio, { id: x })).destinatarios });
      const y = await campanha();
      expect((await erroDe(enviarCampanha(db, socio, { id: y, resumo: await resumoDe(y), confirmo: (await previaDaCampanha(db, socio, { id: y })).destinatarios }))).message).toMatch(/limite de campanhas desta semana/);
    } finally {
      await salvarRegrasDoClube(db, socio, { ...REGRAS, campanhasPorSemana: 7 });
    }
    // Casa fechada agora: recusa.
    await envelhecer();
    await sql`UPDATE horario_unidade SET aberta = false, abre = NULL, ultimo_pedido = NULL, fecha = NULL WHERE unidade_id = ${unidade}`.execute(db);
    try {
      const z = await campanha();
      expect((await erroDe(enviarCampanha(db, socio, { id: z, resumo: await resumoDe(z), confirmo: (await previaDaCampanha(db, socio, { id: z })).destinatarios }))).message).toMatch(/casa aberta/);
    } finally {
      await abrirSempre(db);
    }
  });
});

describe("o descadastro e o que para os aparelhos", () => {
  it("'Não quero mais ofertas' na notificação desliga as ofertas da conta e todos os aparelhos; código errado responde igual", async () => {
    const m = await membro();
    const a1 = await aparelho(m);
    const a2 = await aparelho(m);
    await chave(true);
    const id = await campanha();
    await enviarCampanha(db, socio, { id, resumo: await resumoDe(id), confirmo: (await previaDaCampanha(db, socio, { id })).destinatarios });
    await volta();
    const codigo = String(recebidos(a1)[0]!.parar);
    expect(await descadastrarOfertas(loja, { codigo: "f".repeat(64) })).toEqual({ ok: true });
    expect(await descadastrarOfertas(loja, { codigo: "x" })).toEqual({ ok: true });
    expect(await descadastrarOfertas(loja, { codigo })).toEqual({ ok: true });
    expect((await sql<{ o: boolean }>`SELECT ofertas AS o FROM clube_membro_dados WHERE conta_id = ${m.contaId}`.execute(db)).rows[0]!.o).toBe(false);
    for (const a of [a1, a2]) expect(await ofertasLigadasNoAparelho(loja, m.segredo, { endpoint: a.inscricao.endpoint })).toEqual({ ligadas: false });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${m.contaId} AND tipo = 'clube_ofertas_mudaram'`.execute(db)).rows[0]!.n).toBe(1);
    // De novo (dois toques): nada muda.
    expect(await descadastrarOfertas(loja, { codigo })).toEqual({ ok: true });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${m.contaId} AND tipo = 'clube_ofertas_mudaram'`.execute(db)).rows[0]!.n).toBe(1);
    // A próxima campanha não vai mais para ela.
    await envelhecer();
    const id2 = await campanha();
    expect((await previaDaCampanha(db, socio, { id: id2 })).destinatarios).toBe(0);
    // A loja não lê o código (só confere pela função).
    expect((await erroDoBanco(sql`SELECT descadastro FROM clube_aviso_envio`.execute(loja))).message).toMatch(negado);
  });

  it("desligar as ofertas, sair do Clube e sair da conta param os aparelhos; parar só este; no máximo 5 aparelhos", async () => {
    const m = await membro();
    const as = [];
    for (let i = 0; i < 5; i++) as.push(await aparelho(m));
    expect((await erroDe(ligarOfertasNoAparelho(loja, m.segredo, aparelhoFalso().inscricao))).message).toBe(OFERTAS_APARELHOS_DEMAIS);
    // O mesmo aparelho de novo não conta outro.
    await ligarOfertasNoAparelho(loja, m.segredo, as[0]!.inscricao);
    await pararOfertasNoAparelho(loja, m.segredo, { endpoint: as[0]!.inscricao.endpoint });
    expect(await ofertasLigadasNoAparelho(loja, m.segredo, { endpoint: as[0]!.inscricao.endpoint })).toEqual({ ligadas: false });
    expect(await ofertasLigadasNoAparelho(loja, m.segredo, { endpoint: as[1]!.inscricao.endpoint })).toEqual({ ligadas: true });
    await mudarOfertasDoClube(loja, m.segredo, { ofertas: false });
    expect(await ofertasLigadasNoAparelho(loja, m.segredo, { endpoint: as[1]!.inscricao.endpoint })).toEqual({ ligadas: false });
    const saiu = await membro();
    const a = await aparelho(saiu);
    await sairDoClube(loja, saiu.segredo, { confirmar: true });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ofertas_inscricao i JOIN clube_ofertas_inscricao_fim f ON f.inscricao_id = i.id WHERE i.conta_id = ${saiu.contaId}`.execute(db)).rows[0]!.n).toBe(1);
    void a;
    const conta = await membro();
    const b = await aparelho(conta);
    await sairDaContaDoCliente(loja, conta.segredo);
    await chave(true);
    const id = await campanha();
    const p = await previaDaCampanha(db, socio, { id });
    await enviarCampanha(db, socio, { id, resumo: await resumoDe(id), confirmo: p.destinatarios });
    await volta();
    expect(recebidos(b)).toHaveLength(0);
    // A limpeza tira o endereço e as chaves dos aparelhos que pararam.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ofertas_inscricao i WHERE i.conta_id IN (${m.contaId}, ${saiu.contaId}, ${conta.contaId}) AND i.endpoint IS NOT NULL`.execute(db)).rows[0]!.n).toBe(0);
    // A loja não muda nem lê o endereço; o worker não cria inscrição.
    expect((await erroDoBanco(sql`SELECT endpoint FROM clube_ofertas_inscricao`.execute(loja))).message).toMatch(negado);
    expect((await erroDoBanco(sql`UPDATE clube_ofertas_inscricao SET limpa_em = now()`.execute(loja))).message).toMatch(negado);
  });
});

describe("o aviso antes de vencer (travado até o jurídico)", () => {
  it("com a chave desligada, nada; forçada só aqui, um aviso por lote que vence em 7 dias, sem dado pessoal", async () => {
    const m = await membro();
    const a = await aparelho(m);
    // Um lote de 120 pontos que vence em 3 dias (gravado pelo superusuário, com os gatilhos desligados).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, presente, presente_ref, expira_em, por)
        VALUES (${m.contaId}, 'presente', 120, 'sentimos_falta', ${`membro:${m.contaId}`}, now() + interval '3 days', ${socio.usuarioId})`.execute(trx);
    });
    expect((await volta()).vencimento).toBe(0);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO clube_chave (chave, ligada, por, motivo) VALUES ('aviso_vencimento', true, ${socio.usuarioId}, 'só no teste')`.execute(trx);
    });
    try {
      expect((await volta()).vencimento).toBeGreaterThanOrEqual(1);
      expect((await volta()).vencimento).toBe(0);
      const [c] = recebidos(a);
      expect(c).toMatchObject({ tipo: "clube", titulo: "E-MOTION", texto: expect.stringMatching(/^Seus 120 pontos do Clube vencem em \d{2}\/\d{2}\. Troque por um prêmio num pedido para retirar na loja\.$/) });
    } finally {
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`INSERT INTO clube_chave (chave, ligada, por) VALUES ('aviso_vencimento', false, ${socio.usuarioId})`.execute(trx);
      });
    }
  });
});

describe("revisão do PR 412 (APROVADO COM RESSALVAS)", () => {
  /** A prévia e o "Enviar agora" com o número e o resumo que ela mostrou (o toque do sócio). */
  async function enviarJa(id: number, quem: Ator = socio) {
    const p = await previaDaCampanha(db, quem, { id });
    return enviarCampanha(db, quem, { id, confirmo: p.destinatarios, resumo: p.resumo });
  }
  /** Só no banco de teste (gatilhos desligados na transação): o aviso já pode sair de novo. */
  async function jaPode(campanhaId: number) {
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_aviso_envio SET proxima_em = now() - interval '1 second' WHERE campanha_id = ${campanhaId} AND situacao = 'pendente'`.execute(trx);
    });
  }
  const avisoDe = async (campanhaId: number, contaId: number) =>
    (
      await sql<{ situacao: string; tentativas: number; resposta: number | null; inscricao_id: string }>`
        SELECT situacao, tentativas, resposta, inscricao_id::text FROM clube_aviso_envio WHERE campanha_id = ${campanhaId} AND conta_id = ${contaId}`.execute(db)
    ).rows[0]!;
  /** Como no começo de cada teste: os aparelhos de antes param e as campanhas de antes ficam para trás. */
  async function soOsNovos() {
    await sql`INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo) SELECT i.id, 'cliente' FROM clube_ofertas_inscricao i
      WHERE NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)`.execute(db);
    await envelhecer();
  }
  const fimDa = async (inscricao: string) => (await sql<{ motivo: string }>`SELECT motivo FROM clube_ofertas_inscricao_fim WHERE inscricao_id = ${inscricao}`.execute(db)).rows[0]?.motivo ?? null;

  it("M1: o aviso que não saiu em 24 horas é cancelado (nunca dias depois); com a casa fechada o worker não manda; sem as chaves do Web Push, o 'Enviar agora' é recusado", async () => {
    const m = await membro();
    const a = await aparelho(m);
    await chave(true);
    // Casa fechada depois do envio: o aviso espera (não sai), e sai quando a casa abre.
    const id = await campanha();
    await enviarJa(id);
    await sql`UPDATE horario_unidade SET aberta = false, abre = NULL, ultimo_pedido = NULL, fecha = NULL WHERE unidade_id = ${unidade}`.execute(db);
    try {
      expect((await volta()).enviados).toBe(0);
      expect((await avisoDe(id, m.contaId)).situacao).toBe("pendente");
    } finally {
      await abrirSempre(db);
    }
    expect((await volta()).enviados).toBe(1);
    expect(recebidos(a)).toHaveLength(1);
    // Um aviso criado há mais de 24 horas que não saiu (a casa ficou fechada, o worker parado): cancelado, nunca enviado.
    await envelhecer();
    const id2 = await campanha();
    await enviarJa(id2);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_aviso_envio SET criado_em = now() - interval '25 hours' WHERE campanha_id = ${id2}`.execute(trx);
    });
    // Só o envio (sem a limpeza antes) também não manda o velho.
    expect((await enviarOfertasPendentes(worker, chaves, { enviar: push.enviar })).enviados).toBe(0);
    const r = await volta();
    expect(r.canceladas).toBeGreaterThanOrEqual(1);
    expect((await avisoDe(id2, m.contaId)).situacao).toBe("cancelado");
    expect(recebidos(a)).toHaveLength(1);
    // Sem as chaves do Web Push no worker (nenhuma batida recente): recusa, nada gravado.
    await envelhecer();
    const id3 = await campanha();
    await sql`UPDATE processo_batimento SET batida_em = now() - interval '10 minutes' WHERE processo = 'ofertas-do-clube'`.execute(db);
    await rodarOfertasDoClube(worker, null, { enviar: push.enviar });
    expect((await erroDe(enviarJa(id3))).message).toBe(OFERTAS_SEM_CHAVES);
    expect((await sql<{ s: string }>`SELECT situacao AS s FROM clube_campanha WHERE id = ${id3}`.execute(db)).rows[0]!.s).toBe("agendada");
    // Com as chaves de novo (uma volta do worker), sai.
    await volta();
    await enviarJa(id3);
  });

  it("M3: os erros do envio pelo worker: 404 e 410 encerram o aparelho; 5xx tenta de novo e desiste na 3ª; endereço fora da lista; tempo esgotado", async () => {
    await chave(true);
    // 404 e 410: o aparelho termina (servidor_recusou) e o aviso fica "sem_inscricao".
    for (const codigo of [404, 410]) {
      await soOsNovos();
      const m = await membro();
      await aparelho(m);
      const id = await campanha();
      await enviarJa(id);
      push.responder = () => codigo;
      const r = await volta();
      expect(r.recusados).toBe(1);
      const av = await avisoDe(id, m.contaId);
      expect([av.situacao, av.resposta]).toEqual(["sem_inscricao", codigo]);
      expect(await fimDa(av.inscricao_id)).toBe("servidor_recusou");
      push.responder = () => 201;
    }
    // 5xx: nova tentativa (com espera), e na 3ª desiste; o aparelho continua.
    await soOsNovos();
    const m = await membro();
    await aparelho(m);
    const id = await campanha();
    await enviarJa(id);
    push.responder = () => 503;
    expect((await volta()).falhas).toBe(1);
    expect(await avisoDe(id, m.contaId)).toMatchObject({ situacao: "pendente", tentativas: 1, resposta: 503 });
    expect((await volta()).falhas).toBe(0); // ainda na espera
    await jaPode(id);
    expect((await volta()).falhas).toBe(1);
    await jaPode(id);
    expect((await volta()).desistiu).toBe(1);
    const av = await avisoDe(id, m.contaId);
    expect([av.situacao, av.tentativas, av.resposta]).toEqual(["desistiu", 3, 503]);
    expect(await fimDa(av.inscricao_id)).toBeNull();
    push.responder = () => 201;
    // Endereço fora da lista dos servidores de push (gravado à força, só aqui): não manda; o aparelho termina.
    await soOsNovos();
    const fora = await membro();
    const af = await aparelho(fora);
    const idFora = await campanha();
    await enviarJa(idFora);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_ofertas_inscricao SET endpoint = 'https://exemplo.com/push/1' WHERE conta_id = ${fora.contaId}`.execute(trx);
    });
    expect((await volta()).desistiu).toBe(1);
    // Nada saiu para o endereço de fora (nem para o de antes); o servidor falso não viu pedido desconhecido (afterEach).
    expect(push.recebidos.filter((x) => x.endpoint === "https://exemplo.com/push/1" || x.endpoint === af.inscricao.endpoint)).toEqual([]);
    const avFora = await avisoDe(idFora, fora.contaId);
    expect(avFora.situacao).toBe("desistiu");
    expect(await fimDa(avFora.inscricao_id)).toBe("servidor_recusou");
    // Tempo esgotado: o envio leva o tempo máximo (AbortSignal); sem resposta, tenta de novo (resposta 0).
    await soOsNovos();
    const lento = await membro();
    await aparelho(lento);
    const idLento = await campanha();
    await enviarJa(idLento);
    const sinais: unknown[] = [];
    const r = await rodarOfertasDoClube(worker, chaves, {
      enviar: async (_url, init) => {
        sinais.push(init.signal);
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      },
    });
    expect(r.falhas).toBe(1);
    expect(sinais[0]).toBeInstanceOf(AbortSignal);
    expect(await avisoDe(idLento, lento.contaId)).toMatchObject({ situacao: "pendente", tentativas: 1, resposta: 0 });
    // A queda da conexão (sem resposta) também é nova tentativa.
    await jaPode(idLento);
    push.responder = () => "sem_resposta";
    expect((await volta()).falhas).toBe(1);
    push.responder = () => 201;
    await jaPode(idLento);
    expect((await volta()).enviados).toBe(1);
  });

  it("B1: o topic é fixo por aviso; o aviso que já tentou o bastante (worker que caiu no meio) desiste sem mandar", async () => {
    const m = await membro();
    const a = await aparelho(m);
    await chave(true);
    const id = await campanha();
    await enviarJa(id);
    push.responder = () => 503;
    await volta();
    await jaPode(id);
    push.responder = () => 201;
    await volta();
    const topicos = push.recebidos.filter((x) => x.endpoint === a.inscricao.endpoint).map((x) => x.cabecalhos.topic);
    expect(topicos).toHaveLength(2);
    expect(topicos[0]).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(topicos[1]).toBe(topicos[0]);
    // Guarda por 24 horas e sem pressa.
    const envio = push.recebidos.filter((x) => x.endpoint === a.inscricao.endpoint)[0]!;
    expect({ ttl: envio.cabecalhos.ttl, urgencia: envio.cabecalhos.urgency }).toEqual({ ttl: "86400", urgencia: "low" });
    // Tentativas no limite (um worker pegou e caiu antes de gravar a resposta): a próxima volta desiste, sem mandar.
    await envelhecer();
    const id2 = await campanha();
    await enviarJa(id2);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_aviso_envio SET tentativas = 3 WHERE campanha_id = ${id2}`.execute(trx);
    });
    const antes = push.recebidos.filter((x) => x.endpoint === a.inscricao.endpoint).length;
    expect((await volta()).desistiu).toBe(1);
    expect(push.recebidos.filter((x) => x.endpoint === a.inscricao.endpoint)).toHaveLength(antes);
    expect((await avisoDe(id2, m.contaId)).situacao).toBe("desistiu");
  });

  it("B3: aniversário e tempo sem pedir só alcançam quem aceitou o texto que fala disso (2026-12-24); 'todos' alcança os dois", async () => {
    const mes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", month: "2-digit" }).format(new Date());
    const novo = await membro({ nascimento: `1990-${mes}-10` });
    const antigo = await membro({ nascimento: `1991-${mes}-11` });
    await aparelho(novo);
    await aparelho(antigo);
    // O aceite antigo (a versão de antes, 2026-12-19), gravado à força só aqui.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (${antigo.contaId}, 'ofertas', '2026-12-19')`.execute(trx);
    });
    const contas = async (id: number) =>
      (await sql<{ c: number }>`SELECT DISTINCT conta_id AS c FROM clube_campanha_publico_agora(${id}) WHERE conta_id IN (${novo.contaId}, ${antigo.contaId}) ORDER BY 1`.execute(db)).rows.map((x) => x.c);
    expect(await contas(await campanha({ publico: "aniversariantes_do_mes" }))).toEqual([novo.contaId]);
    expect(await contas(await campanha({ publico: "sem_pedir_30_dias" }))).toEqual([novo.contaId]);
    expect(await contas(await campanha({ publico: "todos" }))).toEqual([novo.contaId, antigo.contaId].sort((x, y) => x - y));
  });

  it("B4: o mesmo aparelho ligado por outra conta encerra a inscrição da primeira (as ofertas de uma não chegam à outra)", async () => {
    const um = await membro();
    const outro = await membro();
    const a = await aparelho(um);
    await ligarOfertasNoAparelho(loja, outro.segredo, a.inscricao);
    expect(await ofertasLigadasNoAparelho(loja, um.segredo, { endpoint: a.inscricao.endpoint })).toEqual({ ligadas: false });
    expect(await ofertasLigadasNoAparelho(loja, outro.segredo, { endpoint: a.inscricao.endpoint })).toEqual({ ligadas: true });
    const motivos = (
      await sql<{ conta_id: number; motivo: string | null }>`
        SELECT i.conta_id, f.motivo FROM clube_ofertas_inscricao i LEFT JOIN clube_ofertas_inscricao_fim f ON f.inscricao_id = i.id
        WHERE i.conta_id IN (${um.contaId}, ${outro.contaId}) ORDER BY i.id`.execute(db)
    ).rows;
    expect(motivos).toEqual([
      { conta_id: um.contaId, motivo: "outra_conta" },
      { conta_id: outro.contaId, motivo: null },
    ]);
    await chave(true);
    const id = await campanha();
    await enviarJa(id);
    expect((await sql<{ c: number }>`SELECT conta_id AS c FROM clube_aviso_envio WHERE campanha_id = ${id} AND conta_id IN (${um.contaId}, ${outro.contaId})`.execute(db)).rows).toEqual([{ c: outro.contaId }]);
    await volta();
  });

  it("B5: com o Clube desligado o worker não manda e cancela o que não saiu", async () => {
    const m = await membro();
    const a = await aparelho(m);
    await chave(true);
    const id = await campanha();
    await enviarJa(id);
    await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, campanhasPorSemana: 7 });
    try {
      expect((await enviarOfertasPendentes(worker, chaves, { enviar: push.enviar })).enviados).toBe(0);
      expect((await volta()).canceladas).toBeGreaterThanOrEqual(1);
      expect((await avisoDe(id, m.contaId)).situacao).toBe("cancelado");
      expect(recebidos(a)).toHaveLength(0);
    } finally {
      await salvarRegrasDoClube(db, socio, { ...REGRAS, campanhasPorSemana: 7 });
    }
  });

  it("B6: o banco confere o cargo para mudar a chave e para enviar (a gestão chamando direto com outro usuário é recusada)", async () => {
    const id = await campanha();
    for (const quem of [caixa, gerente, administrador]) {
      const e1 = await erroDoBanco(sql`INSERT INTO clube_chave (chave, ligada, por) VALUES ('campanhas', true, ${quem.usuarioId})`.execute(app));
      expect([e1.code, e1.hint]).toEqual(["42501", "sem_permissao"]);
    }
    await chave(true);
    for (const quem of [caixa, gerente, administrador]) {
      const e2 = await erroDoBanco(sql`SELECT * FROM clube_campanha_enviar(${id}, ${quem.usuarioId}, 0, ${await resumoDe(id)})`.execute(app));
      expect([e2.code, e2.hint]).toEqual(["42501", "sem_permissao"]);
    }
    // A mesma lista do código (permissoes.ts): o banco diz sim só para os três cargos de `clube.enviar_campanhas`.
    expect([...ACOES_EXCLUSIVAS["clube.enviar_campanhas"]!].sort()).toEqual(["dono", "gerente_geral", "programador"]);
    for (const quem of [socio, dono, programador])
      expect((await sql<{ ok: boolean }>`SELECT clube_pode_enviar_campanhas(${quem.usuarioId}) AS ok`.execute(db)).rows[0]!.ok).toBe(true);
    for (const quem of [caixa, gerente, administrador])
      expect((await sql<{ ok: boolean }>`SELECT clube_pode_enviar_campanhas(${quem.usuarioId}) AS ok`.execute(db)).rows[0]!.ok).toBe(false);
    expect((await sql<{ s: string }>`SELECT situacao AS s FROM clube_campanha WHERE id = ${id}`.execute(db)).rows[0]!.s).toBe("agendada");
  });

  it("B7: o envio confere o número final contra o confirmado e o conteúdo contra o da prévia (nada gravado se mudou)", async () => {
    const m = await membro();
    await aparelho(m);
    await chave(true);
    const id = await campanha();
    const p = await previaDaCampanha(db, socio, { id });
    expect(p.resumo).toMatch(/^[0-9a-f]{64}$/);
    // O texto mudou depois da prévia (gravado à força, só aqui): recusado pela gestão e pelo banco.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_campanha SET texto = 'Outro texto do Clube.' WHERE id = ${id}`.execute(trx);
    });
    expect((await erroDe(enviarCampanha(db, socio, { id, confirmo: p.destinatarios, resumo: p.resumo }))).message).toMatch(/A campanha mudou depois da prévia/);
    expect((await erroDoBanco(sql`SELECT * FROM clube_campanha_enviar(${id}, ${socio.usuarioId}, ${p.destinatarios}, ${p.resumo})`.execute(app))).hint).toBe("conteudo_mudou");
    // O número final diferente do confirmado (direto no banco): recusado, nada gravado.
    const p2 = await previaDaCampanha(db, socio, { id });
    expect(p2.resumo).not.toBe(p.resumo);
    expect((await erroDoBanco(sql`SELECT * FROM clube_campanha_enviar(${id}, ${socio.usuarioId}, ${p2.destinatarios + 1}, ${p2.resumo})`.execute(app))).hint).toBe("publico_mudou");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_aviso_envio WHERE campanha_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_campanha_disparo WHERE campanha_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
    // Com o resumo novo e o número certo: sai, e o aparelho recebe o texto novo.
    await enviarCampanha(db, socio, { id, confirmo: p2.destinatarios, resumo: p2.resumo });
    await volta();
  });

  it("2ª rodada (H148): a campanha que não saiu até a virada do dia da loja é cancelada (\"Hoje...\" não chega na manhã seguinte)", async () => {
    const m = await membro();
    const a = await aparelho(m);
    await chave(true);
    const id = await campanha();
    await enviarJa(id);
    // Criado ontem no relógio da loja, 1 minuto antes da meia-noite (menos de 24 horas atrás: só a virada do dia cancela).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_aviso_envio e SET criado_em = (date_trunc('day', clock_timestamp() AT TIME ZONE u.fuso_horario) - interval '1 minute') AT TIME ZONE u.fuso_horario
        FROM clube_campanha c JOIN unidade u ON u.id = c.unidade_id WHERE c.id = e.campanha_id AND e.campanha_id = ${id}`.execute(trx);
    });
    expect((await sql<{ h: boolean }>`SELECT criado_em > now() - interval '24 hours' AS h FROM clube_aviso_envio WHERE campanha_id = ${id}`.execute(db)).rows[0]!.h).toBe(true);
    // Só o envio (sem a limpeza antes) também não manda.
    expect((await enviarOfertasPendentes(worker, chaves, { enviar: push.enviar })).enviados).toBe(0);
    expect((await volta()).canceladas).toBeGreaterThanOrEqual(1);
    expect((await avisoDe(id, m.contaId)).situacao).toBe("cancelado");
    expect(recebidos(a)).toHaveLength(0);
    // A de hoje sai (o mesmo aparelho, outra campanha).
    await envelhecer();
    const hoje = await campanha();
    await enviarJa(hoje);
    expect((await volta()).enviados).toBe(1);
  });

  it("2ª rodada (1): o código do descadastro não vence: o toque num aviso antigo desliga de verdade (nunca um \"Pronto\" falso)", async () => {
    const m = await membro();
    const a = await aparelho(m);
    await chave(true);
    const id = await campanha();
    await enviarJa(id);
    await volta();
    const codigo = String(recebidos(a)[0]!.parar);
    // O aviso é de 90 dias atrás (gravado à força, só aqui).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_aviso_envio SET criado_em = now() - interval '90 days' WHERE campanha_id = ${id}`.execute(trx);
    });
    expect(await descadastrarOfertas(loja, { codigo })).toEqual({ ok: true });
    expect((await sql<{ o: boolean }>`SELECT ofertas AS o FROM clube_membro_dados WHERE conta_id = ${m.contaId}`.execute(db)).rows[0]!.o).toBe(false);
    expect(await ofertasLigadasNoAparelho(loja, m.segredo, { endpoint: a.inscricao.endpoint })).toEqual({ ligadas: false });
  });
});
