/**
 * Entregas, parte 4 (E29, decisão 0073; RC-14, RC-17, RC-18; ideia nº 23), contra PostgreSQL real e só com dados fictícios.
 * A loja (o "Pagar" e a página do pedido) roda no papel restrito dela (`erp_loja`), com o Pix de SIMULAÇÃO.
 * Cobre: o aviso de saída nova (um por saída) e o aviso no celular do motoboy pelo Web Push (servidor de push falso; um por
 * aviso e por aparelho; sai com a sessão; outro motoboy no mesmo aparelho; cargo trocado não recebe); o "Problema na
 * entrega" (avisa o caixa e o supervisor uma vez; o mesmo toque e o mesmo problema seguido não duplicam; só o motoboy da
 * saída; nada depois do fim; o gatilho do banco; ao mesmo tempo que o Não entregue, sem impasse); o "Meu dia" (hora do
 * servidor, nunca `tocado_em`); a previsão de cada parada para o cliente, a volta do motoboy e o tempo real do bairro pelo
 * histórico (bairro sem tempo, sem histórico); a retirada do iFood; a linha do tempo do pedido. Nada baixa estoque.
 */
import { createECDH, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirRetiradas,
  aceitarSaida,
  anularRetiradaDoIfood,
  avisosNoCelularDaEquipe,
  CODIGO_DE_TESTE,
  cadastrarEstacao,
  chaveDaEntrega,
  codigoDaEntrega,
  criarCodigos,
  chavesDoWebPush,
  conferirEstoque,
  cpfFicticio,
  criarUsuario,
  entrar,
  entregarRetirada,
  ErroDeRegra,
  guardarTemposDosBairros,
  liberarCodigo,
  ligarAvisosNoCelular,
  linhaDoTempo,
  meuDia,
  minhasEntregas,
  montarSaida,
  pagarPedidoOnline,
  pararAvisosNoCelular,
  passoNaEntrega,
  pegarRetirada,
  problemaNaEntrega,
  ProvedorPixSimulado,
  registrarRetiradaDoIfood,
  retiradasDoIfood,
  revisarPedidoOnline,
  revogarEstacao,
  sairComASaida,
  sair as sairDaSessao,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  simularPagamentoOnline,
  tocarItens,
  registrarEntrada,
  trocarCargoAtivo,
  verExpedicao,
  verPedidoOnline,
  type Ator,
  type ChavesDoWebPush,
} from "../src/index";
import { rodarAvisosDaEquipe } from "../src/equipe-avisos-envio";
import { entrarNaEstacao } from "../src/estacao";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDoPapel, conferenciaDoWorker, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";
import { aparelhoFalso, ServidorDePushFalso } from "./servidor-de-push-falso";

let db: Banco;
let loja: Banco;
/** O worker (papel erp_worker) na conferência pedida pelo "Simular pagamento" (Portão 3, M2). */
let conferente: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let motoboy: Ator;
let motoboy2: Ator;
let unidadeId: number;
let burger: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
let chaves: ChavesDoWebPush;
let push: ServidorDePushFalso;
const bairro: Record<"perto" | "longe" | "sem" | "historico", number> = { perto: 0, longe: 0, sem: 0, historico: 0 };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
const ENDERECO = { rua: "Rua da Parte Quatro Fictícia", numero: "44", complemento: "Fundos", referencia: "Muro verde", cep: "36099444" };
const MIN = 60_000;
const publicaAntes = process.env.ERP_WEB_PUSH_CHAVE_PUBLICA;

function chavesNovas(): ChavesDoWebPush {
  const e = createECDH("prime256v1");
  e.generateKeys();
  const r = chavesDoWebPush({ ERP_WEB_PUSH_CHAVE_PRIVADA: e.getPrivateKey().toString("base64url").padStart(43, "A"), ERP_WEB_PUSH_CONTATO: "mailto:avisos@exemplo.com" });
  return r.chaves ?? chavesNovas();
}

async function pessoa(cargo: string, extra: string[] = []): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `e29p4.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  const uid = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = ${login}`.execute(db)).rows[0]!.id;
  for (const c of extra) await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${uid}, ${c}, ${unidadeId})`.execute(db);
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  conferente = await bancoDoPapel(db, "erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  unidadeId = gerente.unidadeId!;
  atendente = await pessoa("atendente");
  caixa = await pessoa("caixa");
  // O supervisor no turno recebe o aviso do problema (pelo cargo).
  await pessoa("supervisor");
  motoboy = await pessoa("motoboy");
  motoboy2 = await pessoa("motoboy");
  const cat = (await salvarCategoria(db, gerente, { nome: `Parte 4 ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa p4 ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "200000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  for (const [k, minutos] of [["perto", 10], ["longe", 25], ["sem", 0], ["historico", 30]] as const) {
    const nomeDoBairro = `Bairro P4 ${k} ${s}`;
    const v = await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: minutos });
    bairro[k] = v.bairros.find((b) => b.nome === nomeDoBairro)!.id;
  }
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  const elevadores = (
    await sql<{ id: number }>`
      SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows;
  for (const e of elevadores) await revogarEstacao(db, gerente, e.id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet p4") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
  chaves = chavesNovas();
  process.env.ERP_WEB_PUSH_CHAVE_PUBLICA = chaves.publica;
  push = new ServidorDePushFalso();
  await push.ligar();
}, 120_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  if (publicaAntes === undefined) delete process.env.ERP_WEB_PUSH_CHAVE_PUBLICA;
  else process.env.ERP_WEB_PUSH_CHAVE_PUBLICA = publicaAntes;
  await push?.desligar();
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await revogarEstacao(db, gerente, cozinha.id);
  await loja.destroy();
  await conferente.destroy();
  await db.destroy();
});

/** O "Pagar" pela loja (erp_loja), a confirmação simulada, a cozinha e o "Levei ao caixa": o pedido fica "Para sair". */
async function pedidoNoCaixa(b: keyof typeof bairro = "perto", cliente = "Rita Parada Fictícia") {
  const corpo = {
    chave: `p4-${randomUUID()}`,
    receber: "entrega" as const,
    bairroId: bairro[b],
    endereco: ENDERECO,
    itens: [{ produtoId: burger, quantidade: 1 }],
    cliente: { nome: cliente, telefone: telefoneDeTeste() },
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
  await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(conferente, { pix: new ProvedorPixSimulado(conferente) }) });
  const pedidoId = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.pedido_id;
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
  await tocarItens(db, cozinha.token, { ticketItemIds: itens, para: "pronto" });
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  const rt = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
  await pegarRetirada(db, atendente, { retiradaId: rt });
  await entregarRetirada(db, atendente, { retiradaId: rt });
  return { segredo: r.acompanhar, pedidoId };
}
const entregaDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
/** Monta, aceita e sai (o Saí de verdade, com o código). */
async function naRua(quem: Ator, pedidoIds: number[]) {
  const { saidaId } = await montarSaida(db, caixa, { motoboyId: quem.usuarioId, pedidoIds });
  await aceitarSaida(db, quem, { saidaId });
  await sairComASaida(db, quem, { saidaId });
  return saidaId;
}
/** O Entregue sem o código (o caixa liberou: o cliente confirmou por telefone). */
async function entregarSemCodigo(quem: Ator, entregaId: number) {
  await liberarCodigo(db, caixa, { entregaId, tipo: "sem_codigo", motivo: "Cliente confirmou por telefone" });
  return passoNaEntrega(db, quem, { entregaId, passo: "entregue", chave: randomUUID() });
}
const previsaoDoCliente = async (segredo: string) => (await verPedidoOnline(loja, segredo, { simulacao: true, env: DURANTE }))!.acompanhamento!;
const avisosDe = async (tipo: string, desde: Date) =>
  (await sql<{ texto: string; para_cargos: string[]; para_usuario_id: number | null; prioridade: string; dados: Record<string, unknown> }>`
    SELECT texto, para_cargos, para_usuario_id, prioridade, dados FROM aviso WHERE tipo = ${tipo} AND criado_em >= ${desde} ORDER BY id`.execute(db)).rows;
const agoraNoBanco = async () => (await sql<{ t: Date }>`SELECT clock_timestamp() AS t`.execute(db)).rows[0]!.t;

describe("saída nova: o aviso ao motoboy e o aviso no celular, mesmo com a tela apagada (RC-18)", () => {
  it("um aviso por saída, só para o motoboy dela, sem nome nem endereço do cliente", async () => {
    const antes = await agoraNoBanco();
    const p = await pedidoNoCaixa("perto", "Olívia Saída Fictícia");
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    const avisos = await avisosDe("entrega.saida_nova", antes);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ para_cargos: ["motoboy"], para_usuario_id: motoboy.usuarioId, prioridade: "urgente", dados: { saidaId } });
    expect(avisos[0]!.texto).toBe("Saída nova: 1 entrega. Abra Minhas entregas e toque em Aceitar a saída.");
    for (const proibido of ["Olívia", ENDERECO.rua, ENDERECO.numero]) expect(avisos[0]!.texto).not.toContain(proibido);
    // A saída recusada (o pedido já está com ele) não cria aviso.
    await erroDe(montarSaida(db, caixa, { motoboyId: motoboy2.usuarioId, pedidoIds: [p.pedidoId] }));
    expect(await avisosDe("entrega.saida_nova", antes)).toHaveLength(1);
    await aceitarSaida(db, motoboy, { saidaId });
    await sairComASaida(db, motoboy, { saidaId });
    await passoNaEntrega(db, motoboy, { entregaId: await entregaDe(p.pedidoId), passo: "nao_entregue", motivo: "ausente" });
  });

  it("Web Push: o motoboy liga neste celular; o worker manda a saída nova UMA vez, cifrada; sai com a sessão; outro motoboy no mesmo aparelho; cargo trocado não recebe", async () => {
    const m = await pessoa("motoboy");
    const aparelho = aparelhoFalso();
    push.conhecer(aparelho);
    // Sem a chave no servidor, não liga.
    delete process.env.ERP_WEB_PUSH_CHAVE_PUBLICA;
    expect((await avisosNoCelularDaEquipe(db, m)).chave).toBeNull();
    expect((await erroDe(ligarAvisosNoCelular(db, m, aparelho.inscricao))).message).toMatch(/desligados/);
    process.env.ERP_WEB_PUSH_CHAVE_PUBLICA = chaves.publica;
    // Endereço fora da lista de servidores de push: recusado.
    expect((await erroDe(ligarAvisosNoCelular(db, m, { ...aparelho.inscricao, endpoint: "https://interno.exemplo/push" }))).codigo).toBe("dados_invalidos");
    // O caixa não tem a ação.
    expect((await erroDe(ligarAvisosNoCelular(db, caixa, aparelho.inscricao))).codigo).toBe("sem_permissao");
    await ligarAvisosNoCelular(db, m, aparelho.inscricao);
    await ligarAvisosNoCelular(db, m, aparelho.inscricao);
    expect(await avisosNoCelularDaEquipe(db, m, aparelho.inscricao.endpoint)).toEqual({ chave: chaves.publica, ligado: true });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM equipe_aviso_inscricao WHERE usuario_id = ${m.usuarioId}`.execute(db)).rows[0]!.n).toBe(1);

    const p = await pedidoNoCaixa("perto", "Paula Celular Fictícia");
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [p.pedidoId] });
    // Duas voltas juntas e uma depois: um aviso só.
    await Promise.all([rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar }), rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar })]);
    await rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar });
    expect(push.textosDe(aparelho)).toEqual(["Saída nova: 1 entrega. Abra Minhas entregas e toque em Aceitar a saída."]);
    const r = push.recebidos.find((x) => x.endpoint === aparelho.inscricao.endpoint)!;
    expect(r.vapid.k).toBe(chaves.publica);
    expect(r.conteudo).toEqual({ titulo: "E-MOTION Entregas", texto: expect.any(String), etiqueta: `saida:${saidaId}`, abrir: "/entregas" });
    expect(JSON.stringify(r.conteudo)).not.toContain("Paula");
    // O aviso de outra pessoa (o caixa) nunca vai a este aparelho.
    await problemaNaEntrega(db, m, { entregaId: await entregaDe(p.pedidoId), motivo: "moto", chave: randomUUID() });
    await rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar });
    expect(push.textosDe(aparelho)).toHaveLength(1);

    // Trocou para outro cargo (ex.: atendente): a saída nova não chega como aviso no celular.
    const duplo = await trocarCargoAtivo(db, await pessoa("motoboy", ["atendente"]), { cargo: "motoboy" });
    const outro = aparelhoFalso();
    push.conhecer(outro);
    await ligarAvisosNoCelular(db, duplo, outro.inscricao);
    await trocarCargoAtivo(db, duplo, { cargo: "atendente" });
    await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, para_usuario_id, expira_em, dados)
      VALUES (${unidadeId}, ARRAY['motoboy'], 'entrega.saida_nova', 'Saída nova: 1 entrega.', 'urgente', 'operacional', ${duplo.usuarioId}, now() + interval '1 hour', '{}')`.execute(db);
    await rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar });
    expect(push.textosDe(outro)).toEqual([]);

    // Outro motoboy liga no MESMO aparelho: a inscrição anterior termina (a saída do primeiro não vai mais para ele).
    const m2 = await pessoa("motoboy");
    await ligarAvisosNoCelular(db, m2, aparelho.inscricao);
    expect((await sql<{ fim_motivo: string | null }>`SELECT fim_motivo FROM equipe_aviso_inscricao WHERE usuario_id = ${m.usuarioId}`.execute(db)).rows[0]!.fim_motivo).toBe("outra_inscricao");
    expect((await avisosNoCelularDaEquipe(db, m, aparelho.inscricao.endpoint)).ligado).toBe(false);
    // "Sair": a sessão termina e os avisos param; o worker encerra e esvazia os dados do aparelho.
    await sairDaSessao(db, m2);
    await rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar });
    const fim = (await sql<{ fim_motivo: string; endpoint: string | null; p256dh: string | null; limpa_em: Date | null }>`
      SELECT fim_motivo, endpoint, p256dh, limpa_em FROM equipe_aviso_inscricao WHERE usuario_id = ${m2.usuarioId}`.execute(db)).rows[0]!;
    expect(fim).toMatchObject({ fim_motivo: "sessao_terminou", endpoint: null, p256dh: null });
    expect(fim.limpa_em).not.toBeNull();
    // O banco recusa mudar uma inscrição terminada (só termina e esvazia).
    await expect(sql`UPDATE equipe_aviso_inscricao SET fim_motivo = 'parou' WHERE usuario_id = ${m2.usuarioId}`.execute(db)).rejects.toThrow(/só termina/);
    await expect(sql`DELETE FROM equipe_aviso_envio WHERE true`.execute(db)).rejects.toThrow();
    // Parar (o próprio): só este aparelho.
    const m3 = await pessoa("motoboy");
    const terceiro = aparelhoFalso();
    await ligarAvisosNoCelular(db, m3, terceiro.inscricao);
    await pararAvisosNoCelular(db, m3, { endpoint: terceiro.inscricao.endpoint });
    expect((await avisosNoCelularDaEquipe(db, m3, terceiro.inscricao.endpoint)).ligado).toBe(false);
    await passoNaEntrega(db, m, { entregaId: await entregaDe(p.pedidoId), passo: "nao_entregue", motivo: "ausente" }).catch(async () => {
      await aceitarSaida(db, m, { saidaId });
      await sairComASaida(db, m, { saidaId });
      await passoNaEntrega(db, m, { entregaId: await entregaDe(p.pedidoId), passo: "nao_entregue", motivo: "ausente" });
    });
  });

  it("o servidor de push responde 410: a inscrição termina; erro passageiro: nova tentativa, sem duplicar", async () => {
    const m = await pessoa("motoboy");
    const aparelho = aparelhoFalso();
    push.conhecer(aparelho);
    await ligarAvisosNoCelular(db, m, aparelho.inscricao);
    let resposta: number = 500;
    push.responder = (e) => (e === aparelho.inscricao.endpoint ? resposta : 201);
    const p = await pedidoNoCaixa();
    await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [p.pedidoId] });
    expect((await rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar })).falhas).toBe(1);
    // A nova tentativa espera 15 s: puxa para agora.
    await sql`UPDATE equipe_aviso_envio SET proxima_em = clock_timestamp() WHERE situacao = 'pendente' AND inscricao_id IN (SELECT id FROM equipe_aviso_inscricao WHERE usuario_id = ${m.usuarioId})`.execute(db);
    resposta = 410;
    expect((await rodarAvisosDaEquipe(db, chaves, { enviar: push.enviar })).recusados).toBe(1);
    expect((await sql<{ fim_motivo: string }>`SELECT fim_motivo FROM equipe_aviso_inscricao WHERE usuario_id = ${m.usuarioId}`.execute(db)).rows[0]!.fim_motivo).toBe("servidor_recusou");
    push.responder = () => 201;
    await tirarSeAinda(p.pedidoId);
  });
});

async function tirarSeAinda(pedidoId: number) {
  const e = await entregaDe(pedidoId);
  await sql`INSERT INTO entrega_evento (entrega_id, tipo, por) SELECT ${e}, 'tirada', ${caixa.usuarioId}
    WHERE NOT EXISTS (SELECT 1 FROM entrega_evento WHERE entrega_id = ${e} AND tipo IN ('saiu', 'tirada', 'entregue', 'nao_entregue'))`.execute(db);
}

describe("Problema na entrega (RC-14): avisa o caixa e o supervisor na hora, uma vez", () => {
  it("o aviso urgente com o motivo; o mesmo toque e o mesmo problema seguido não duplicam; outro motivo avisa; só o motoboy da saída; nada depois do fim", async () => {
    const antes = await agoraNoBanco();
    const p = await pedidoNoCaixa("perto", "Sara Problema Fictícia");
    await naRua(motoboy, [p.pedidoId]);
    const entregaId = await entregaDe(p.pedidoId);
    const chave = randomUUID();
    const r1 = await problemaNaEntrega(db, motoboy, { entregaId, motivo: "endereco", chave });
    expect(r1.avisou).toBe(true);
    // O mesmo toque reenviado (sem sinal): a mesma resposta, sem aviso novo.
    expect(await problemaNaEntrega(db, motoboy, { entregaId, motivo: "endereco", chave })).toEqual({ problemaId: r1.problemaId, avisou: false });
    // A chave é de um toque: a mesma chave com outro motivo ou texto não é o mesmo toque. Recusa ("Atualize a tela"), sem
    // gravar nem avisar, e sem devolver o problema antigo como se fosse o novo (revisão do PR 415, B3).
    expect((await erroDe(problemaNaEntrega(db, motoboy, { entregaId, motivo: "acidente", chave }))).codigo).toBe("conflito");
    expect((await erroDe(problemaNaEntrega(db, motoboy, { entregaId, motivo: "outro", observacao: "Outro texto", chave }))).codigo).toBe("conflito");
    // O mesmo problema logo depois (outro toque): o caixa já sabe.
    expect((await problemaNaEntrega(db, motoboy, { entregaId, motivo: "endereco", chave: randomUUID() })).avisou).toBe(false);
    // Outro problema: avisa.
    expect((await problemaNaEntrega(db, motoboy, { entregaId, motivo: "outro", observacao: "A rua está fechada", chave: randomUUID() })).avisou).toBe(true);
    const avisos = await avisosDe("entrega.problema", antes);
    // O aviso fica gravado (só inserção): o número do pedido, nunca o nome de quem pediu online (LGPD; revisão do PR 493).
    expect(avisos.map((a) => a.texto)).toEqual([
      `Problema na entrega do pedido ${p.pedidoId} com ${motoboy.nome}: Não acho o endereço. Ligue para o motoboy (veja em Motoboys).`,
      `Problema na entrega do pedido ${p.pedidoId} com ${motoboy.nome}: A rua está fechada. Ligue para o motoboy (veja em Motoboys).`,
    ]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE criado_em >= ${antes} AND (texto LIKE '%Sara%' OR dados::text LIKE '%Sara%')`.execute(db)).rows[0]!.n).toBe(0);
    expect(avisos.every((a) => a.prioridade === "urgente" && a.para_cargos.join() === "caixa,supervisor")).toBe(true);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_problema WHERE entrega_id = ${entregaId}`.execute(db)).rows[0]!.n).toBe(2);
    // Outro motoboy: "não encontrada"; o caixa não tem a ação; "Outro" sem texto: recusado.
    expect((await erroDe(problemaNaEntrega(db, motoboy2, { entregaId, motivo: "moto", chave: randomUUID() }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(problemaNaEntrega(db, caixa, { entregaId, motivo: "moto", chave: randomUUID() }))).codigo).toBe("sem_permissao");
    expect((await erroDe(problemaNaEntrega(db, motoboy, { entregaId, motivo: "outro", chave: randomUUID() }))).codigo).toBe("dados_invalidos");
    // O banco recusa mesmo gravado direto: por outra pessoa, ou mudar.
    await expect(sql`INSERT INTO entrega_problema (entrega_id, motivo, chave, por) VALUES (${entregaId}, 'moto', ${randomUUID()}::uuid, ${caixa.usuarioId})`.execute(db)).rejects.toThrow(/só o motoboy/);
    await expect(sql`UPDATE entrega_problema SET motivo = 'moto' WHERE entrega_id = ${entregaId}`.execute(db)).rejects.toThrow();
    // Depois do fim: recusado (no domínio e no banco).
    await entregarSemCodigo(motoboy, entregaId);
    expect((await erroDe(problemaNaEntrega(db, motoboy, { entregaId, motivo: "acidente", chave: randomUUID() }))).message).toMatch(/já terminou/);
    await expect(sql`INSERT INTO entrega_problema (entrega_id, motivo, chave, por) VALUES (${entregaId}, 'moto', ${randomUUID()}::uuid, ${motoboy.usuarioId})`.execute(db)).rejects.toThrow(/já terminou/);
  });

  it("problema e Não entregue ao mesmo tempo (10 rodadas): sem impasse (40P01); o problema fica antes do fim ou é recusado", async () => {
    for (let i = 0; i < 10; i++) {
      const p = await pedidoNoCaixa();
      await naRua(motoboy, [p.pedidoId]);
      const entregaId = await entregaDe(p.pedidoId);
      const [a, b] = await Promise.allSettled([
        problemaNaEntrega(db, motoboy, { entregaId, motivo: "atraso", chave: randomUUID() }),
        passoNaEntrega(db, motoboy, { entregaId, passo: "nao_entregue", motivo: "ausente" }),
      ]);
      expect(b.status).toBe("fulfilled");
      if (a.status === "rejected") expect((a.reason as ErroDeRegra).message).toMatch(/já terminou/);
      const ordem = (
        await sql<{ t: string }>`SELECT 'p' AS t, em FROM entrega_problema WHERE entrega_id = ${entregaId}
          UNION ALL SELECT 'f', em FROM entrega_evento WHERE entrega_id = ${entregaId} AND tipo = 'nao_entregue' ORDER BY em`.execute(db)
      ).rows.map((x) => x.t);
      expect(ordem.at(-1)).toBe("f");
    }
  }, 240_000);
});

describe("Meu dia do motoboy: entregas e tempo médio, pela hora do servidor", () => {
  it("conta só as próprias, do dia; o tempo médio vem do Saí e do Entregue no servidor, nunca da hora do aparelho (tocado_em)", async () => {
    const m = await pessoa("motoboy");
    expect(await meuDia(db, m)).toMatchObject({ entregues: 0, naoEntregues: 0, saidas: 0, tempoMedioMin: null, problemas: 0, entregas: [] });
    const p1 = await pedidoNoCaixa("perto");
    const p2 = await pedidoNoCaixa("longe");
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [p1.pedidoId, p2.pedidoId] });
    await aceitarSaida(db, m, { saidaId });
    // O Saí de 20 minutos atrás (gravado direto, com o código da entrega nascendo como no Saí não importa aqui).
    for (const pid of [p1.pedidoId, p2.pedidoId]) await sql`INSERT INTO entrega_evento (entrega_id, tipo, por, em) VALUES (${await entregaDe(pid)}, 'saiu', ${m.usuarioId}, clock_timestamp() - interval '20 minutes')`.execute(db);
    const e1 = await entregaDe(p1.pedidoId);
    // O código da entrega, como no Saí; o Entregue com o código certo e a hora do APARELHO: 3 minutos depois do Saí (o toque
    // guardado sem sinal; fica registrada em tocado_em). Não vale para o Meu dia: o servidor recebeu 20 minutos depois.
    await criarCodigos(db, [e1]);
    const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${e1}`.execute(db)).rows[0]!.sal;
    const tocadoEm = new Date(Date.now() - 17 * MIN).toISOString();
    await passoNaEntrega(db, m, { entregaId: e1, passo: "entregue", codigo: codigoDaEntrega(chaveDaEntrega()!, e1, sal), chave: randomUUID(), tocadoEm });
    expect((await sql<{ t: Date | null }>`SELECT tocado_em AS t FROM entrega_codigo_tentativa WHERE entrega_id = ${e1}`.execute(db)).rows[0]!.t).not.toBeNull();
    await passoNaEntrega(db, m, { entregaId: await entregaDe(p2.pedidoId), passo: "nao_entregue", motivo: "recusou" });
    await problemaNaEntrega(db, m, { entregaId: await entregaDe(p2.pedidoId), motivo: "moto", chave: randomUUID() }).catch(() => undefined);
    const dia = await meuDia(db, m);
    expect(dia).toMatchObject({ entregues: 1, naoEntregues: 1, saidas: 1, tempoMedioMin: 20 });
    expect(dia.entregas.map((e) => [e.situacao, e.minutos])).toEqual([
      ["nao_entregue", 20],
      ["entregue", 20],
    ]);
    // O de outro motoboy não aparece; o caixa não vê (a ação é do motoboy).
    expect((await meuDia(db, motoboy2)).entregas.some((e) => e.entregaId === e1)).toBe(false);
    expect((await erroDe(meuDia(db, caixa))).codigo).toBe("sem_permissao");
  });
});

describe("tempo de rota grátis (ideia nº 23): a previsão de cada parada, a volta e o tempo real do bairro", () => {
  it("o cliente da 2ª parada vê a previsão somando a 1ª; a 3ª em bairro sem tempo fica sem previsão; a volta no caixa", async () => {
    const a = await pedidoNoCaixa("perto", "Ana Primeira Fictícia");
    const b = await pedidoNoCaixa("longe", "Bia Segunda Fictícia");
    const c = await pedidoNoCaixa("sem", "Cida Terceira Fictícia");
    // Na Expedição: o tempo de cada bairro (cadastrado; o "sem" fica sem tempo).
    const fila = (await verExpedicao(db, caixa)).pedidos;
    expect(fila.find((x) => x.pedidoId === a.pedidoId)!.tempo).toMatchObject({ minutos: 10, origem: "cadastro" });
    expect(fila.find((x) => x.pedidoId === c.pedidoId)!.tempo).toMatchObject({ minutos: null, origem: "sem_tempo" });
    const m = await pessoa("motoboy");
    const saidaId = await naRua(m, [a.pedidoId, b.pedidoId, c.pedidoId]);
    const saiu = (await sql<{ em: Date }>`SELECT em FROM entrega_evento WHERE entrega_id = ${await entregaDe(a.pedidoId)} AND tipo = 'saiu'`.execute(db)).rows[0]!.em.getTime();
    // A página do cliente (papel erp_loja): a 1ª chega em saída + 10; a 2ª em saída + 10 + 25 (outro bairro).
    const pa = await previsaoDoCliente(a.segredo);
    const pb = await previsaoDoCliente(b.segredo);
    const pc = await previsaoDoCliente(c.segredo);
    expect(pa.etapa).toBe("saiu_para_entrega");
    // A página arredonda para cima de 5 em 5 minutos no relógio (previsaoParaOCliente): confere a faixa.
    const alvo = (x: typeof pa) => Date.parse(x.previsao!.previstoPara!);
    expect(alvo(pa)).toBeGreaterThanOrEqual(saiu + 10 * MIN);
    expect(alvo(pa)).toBeLessThan(saiu + 15 * MIN + 1000);
    expect(alvo(pb)).toBeGreaterThanOrEqual(saiu + 35 * MIN);
    expect(alvo(pb)).toBeLessThan(saiu + 40 * MIN + 1000);
    expect(pc.previsao).toBeNull();
    // No aplicativo do motoboy: a previsão de cada parada e a volta (sem: a 3ª é de bairro sem tempo).
    const minha = (await minhasEntregas(db, m)).saidas.find((x) => x.saidaId === saidaId)!;
    expect(minha.entregas.map((e) => (e.previstaEm ? Math.round((Date.parse(e.previstaEm) - saiu) / MIN) : null))).toEqual([10, 35, null]);
    expect(minha.voltaEm).toBeNull();
    expect((await verExpedicao(db, caixa)).motoboys.find((x) => x.usuarioId === m.usuarioId)).toMatchObject({ voltaEm: null, voltaSemPrevisao: true });
    // A 3ª foi entregue: sobra a volta pelo último bairro com tempo? Não: o último é o "sem", então segue sem previsão. Ao
    // terminar a 1ª, a 2ª passa a contar do fim dela.
    await entregarSemCodigo(m, await entregaDe(a.pedidoId));
    const fimA = (await sql<{ em: Date }>`SELECT em FROM entrega_evento WHERE entrega_id = ${await entregaDe(a.pedidoId)} AND tipo = 'entregue'`.execute(db)).rows[0]!.em.getTime();
    const depois = (await minhasEntregas(db, m)).saidas.find((x) => x.saidaId === saidaId)!;
    expect(Math.round((Date.parse(depois.entregas[1]!.previstaEm!) - fimA) / MIN)).toBe(25);
    expect(depois.entregas[0]!.previstaEm).toBeNull();
    await passoNaEntrega(db, m, { entregaId: await entregaDe(b.pedidoId), passo: "nao_entregue", motivo: "ausente" });
    await passoNaEntrega(db, m, { entregaId: await entregaDe(c.pedidoId), passo: "nao_entregue", motivo: "ausente" });
  }, 180_000);

  it("a volta do motoboy no caixa: na rua e voltando, pela conta das paradas; o tempo real do bairro com 5 entregas vale no lugar do cadastrado", async () => {
    const m = await pessoa("motoboy");
    // Sem histórico: vale o cadastrado (30 min). O tempo real fica guardado por 1 min (como na loja e na gestão de verdade).
    const x = await pedidoNoCaixa("historico");
    guardarTemposDosBairros(60_000);
    expect((await verExpedicao(db, caixa)).pedidos.find((p) => p.pedidoId === x.pedidoId)!.tempo).toMatchObject({ minutos: 30, origem: "cadastro", amostras: 0 });
    // 5 entregas de 12 minutos (o Saí gravado 12 min atrás; o Entregue agora, pela hora do servidor).
    for (let i = 0; i < 5; i++) {
      const p = i === 0 ? x : await pedidoNoCaixa("historico");
      const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [p.pedidoId] });
      await aceitarSaida(db, m, { saidaId });
      await sql`INSERT INTO entrega_evento (entrega_id, tipo, por, em) VALUES (${await entregaDe(p.pedidoId)}, 'saiu', ${m.usuarioId}, clock_timestamp() - interval '12 minutes')`.execute(db);
      if (i === 0) {
        // Na rua: a volta = Saí + 30 (ida) + 30 (volta), pelo cadastro.
        const v = (await verExpedicao(db, caixa)).motoboys.find((q) => q.usuarioId === m.usuarioId)!;
        const saiu = (await sql<{ em: Date }>`SELECT em FROM entrega_evento WHERE entrega_id = ${await entregaDe(p.pedidoId)} AND tipo = 'saiu'`.execute(db)).rows[0]!.em.getTime();
        expect(Math.round((Date.parse(v.voltaEm!) - saiu) / MIN)).toBe(60);
      }
      await entregarSemCodigo(m, await entregaDe(p.pedidoId));
    }
    const y = await pedidoNoCaixa("historico");
    // Com o tempo real guardado (revisão do PR 415, B6): o que foi lido antes vale até o prazo; depois, a leitura nova.
    expect((await verExpedicao(db, caixa)).pedidos.find((p) => p.pedidoId === y.pedidoId)!.tempo).toMatchObject({ minutos: 30, origem: "cadastro" });
    guardarTemposDosBairros(0);
    expect((await verExpedicao(db, caixa)).pedidos.find((p) => p.pedidoId === y.pedidoId)!.tempo).toMatchObject({ minutos: 12, origem: "historico", cadastroMin: 30, amostras: 5 });
    // Voltando: a última entrega terminou agora; a volta = agora + 12 (o tempo real do bairro).
    const v = (await verExpedicao(db, caixa)).motoboys.find((q) => q.usuarioId === m.usuarioId)!;
    expect(v.naRuaDesde).toBeNull();
    expect(Math.round((Date.parse(v.voltaEm!) - Date.now()) / MIN)).toBeGreaterThanOrEqual(11);
    expect(Math.round((Date.parse(v.voltaEm!) - Date.now()) / MIN)).toBeLessThanOrEqual(12);
    await naRua(m, [y.pedidoId]);
    await passoNaEntrega(db, m, { entregaId: await entregaDe(y.pedidoId), passo: "nao_entregue", motivo: "ausente" });
  }, 180_000);
});

describe("retirada pelos motoboys do iFood (só o registro)", () => {
  it("registra com a hora do servidor, o mesmo toque uma vez, anula com motivo uma vez; só quem organiza os motoboys", async () => {
    const chave = randomUUID();
    const r = await registrarRetiradaDoIfood(db, caixa, { codigo: "IF-4821", entregador: "Marcos do iFood", chave });
    expect(await registrarRetiradaDoIfood(db, caixa, { codigo: "IF-4821", entregador: "Marcos do iFood", chave })).toEqual(r);
    expect((await retiradasDoIfood(db, caixa)).retiradas.filter((x) => x.codigo === "IF-4821")).toHaveLength(1);
    expect((await erroDe(registrarRetiradaDoIfood(db, caixa, { codigo: "x", entregador: "Marcos", chave: randomUUID() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(registrarRetiradaDoIfood(db, motoboy, { codigo: "IF-1", entregador: "Marcos", chave: randomUUID() }))).codigo).toBe("sem_permissao");
    await anularRetiradaDoIfood(db, caixa, { retiradaId: r.retiradaId, motivo: "Código digitado errado" });
    await anularRetiradaDoIfood(db, caixa, { retiradaId: r.retiradaId, motivo: "De novo" });
    const l = (await retiradasDoIfood(db, caixa)).retiradas.find((x) => x.id === r.retiradaId)!;
    expect(l).toMatchObject({ codigo: "IF-4821", entregador: "Marcos do iFood", por: caixa.nome, anulada: { motivo: "Código digitado errado", por: caixa.nome } });
    await expect(sql`UPDATE entrega_ifood_retirada SET codigo = 'IF-0' WHERE id = ${r.retiradaId}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM entrega_ifood_retirada_anulada WHERE retirada_id = ${r.retiradaId}`.execute(db)).rejects.toThrow();
  });
});

describe("a saída e a entrega na linha do tempo do pedido (RC-17)", () => {
  it("montar, aceitar, sair, problema, não entregue, a 2ª saída, a liberação e o Entregue, com quem e quando", async () => {
    const p = await pedidoNoCaixa("perto", "Tina Linha Fictícia");
    await naRua(motoboy, [p.pedidoId]);
    await problemaNaEntrega(db, motoboy, { entregaId: await entregaDe(p.pedidoId), motivo: "cliente_nao_atende", chave: randomUUID() });
    await passoNaEntrega(db, motoboy, { entregaId: await entregaDe(p.pedidoId), passo: "nao_entregue", motivo: "ausente" });
    await naRua(motoboy2, [p.pedidoId]);
    const e2 = await entregaDe(p.pedidoId);
    // Um código ERRADO de verdade: o código é sorteado (1 em 10 mil dá "0000"), então "0000" fixo às vezes era o certo, o
    // Entregue passava e a liberação seguinte ouvia "Esta entrega já terminou" (falha do CI no PR 690). E o erro é conferido,
    // não engolido.
    const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${e2}`.execute(db)).rows[0]!.sal;
    const certo = codigoDaEntrega(chaveDaEntrega()!, e2, sal);
    const errado = String((Number(certo) + 1) % 10_000).padStart(4, "0");
    expect((await erroDe(passoNaEntrega(db, motoboy2, { entregaId: e2, passo: "entregue", codigo: errado, chave: randomUUID() }))).dados).toEqual({ codigo: "errado", restam: 2 });
    await entregarSemCodigo(motoboy2, e2);
    const l = await linhaDoTempo(db, gerente, p.pedidoId);
    const textos = l.eventos.map((e) => `${e.texto} | ${e.quem ?? ""}`);
    const achar = (t: string) => textos.findIndex((x) => x.startsWith(t));
    for (const t of [
      `Saída montada para ${motoboy.nome}: 1ª de 1 parada | ${caixa.nome}`,
      `O motoboy aceitou a saída | ${motoboy.nome}`,
      `Saiu para entrega | ${motoboy.nome}`,
      `Problema na entrega: O cliente não atende (aviso ao caixa e ao supervisor) | ${motoboy.nome}`,
      `Não entregue: Cliente ausente | ${motoboy.nome}`,
      `Saída montada para ${motoboy2.nome} (2ª tentativa): 1ª de 1 parada | ${caixa.nome}`,
      `Saiu para entrega (2ª tentativa) | ${motoboy2.nome}`,
      `Código da entrega errado | ${motoboy2.nome}`,
      `Liberou a entrega sem o código: Cliente confirmou por telefone | ${caixa.nome}`,
      `Entregue pelo motoboy (2ª tentativa) | ${motoboy2.nome}`,
      "Pedido fechado",
    ])
      expect(achar(t), t).toBeGreaterThanOrEqual(0);
    // Em ordem, e o código nunca aparece.
    expect(achar("Saída montada para")).toBeLessThan(achar("Saiu para entrega |"));
    expect(achar("Não entregue")).toBeLessThan(achar("Entregue pelo motoboy"));
    expect(l.eventos.find((e) => e.texto.startsWith("Não entregue"))!.atraso).toBe(true);
  }, 120_000);
});
