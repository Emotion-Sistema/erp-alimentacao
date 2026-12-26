/**
 * Clube E-MOTION, parte 5b: o Clube na mesa e no balcão (S12, RC-21; decisão 0072, H20, H43, H73, H78 e H98 a H109; migração
 * 0106). Contra PostgreSQL real, com os papéis da implantação: o código pelo `erp_loja`, a comanda, o caixa e a produção pelo
 * `erp_app`, o worker (`erp_worker`), duas conexões nas disputas. Só dados fictícios (CPF de teste).
 * Cobre: o código (só membro, resumo, prazo, uso único, limite); identificar (certo, errado, vencido, já identificada, paga,
 * Clube desligado, caixa sim, cozinha não, limite de erros, auditoria; dois ao mesmo tempo); as alergias na comanda e no
 * ticket, o "para outra pessoa" (só antes da cozinha, copiado no envio por partes); os pontos na conta paga (sem a taxa de
 * serviço, uma vez, estorno na reabertura, ganho novo, conta dividida, sem membro nada, o forjado recusado); a troca
 * (pontos na hora, RC-01 uma baixa, o desconto na conta, os pontos da conta sem o prêmio, saldo, duas ao mesmo tempo, a mesma
 * chave, tirar antes da cozinha devolve, depois não, desistir devolve, sem outro desconto, quantidade, envio por partes, 4º
 * prêmio); a cortesia (a semana, uma vez por ano, a mesma regra da loja, quem lançou); "só o caixa marca Pago"; os papéis.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  apagarContaDoCliente,
  aplicarDesconto,
  calcularConta,
  cancelarItemEnviado,
  CODIGO_INVALIDO,
  TEXTO_DO_CLUBE_COM_O_ATENDENTE,
  TROCA_SO_PELO_APP,
  codigoDoClubeParaComanda,
  COMANDA_FECHADA_PARA_O_CLUBE,
  COMANDA_JA_IDENTIFICADA,
  conferirEstoque,
  contaDaSessao,
  CORTESIA_FORA_DA_SEMANA,
  CORTESIA_JA_PEDIDA,
  CORTESIA_SEM_PEDIDO_PAGO,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  desistirDoPedido,
  dividirConta,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  enviarRodada,
  fichaDoMembro,
  ERROS_DEMAIS,
  estornarPagamento,
  identificarNaComanda,
  lancarItem,
  LIMITES_DA_COMANDA,
  marcarParaOutraPessoa,
  mudarAlergiasDoClube,
  mudarItem,
  painelDaProducao,
  parteEmCentavos,
  pedirCodigoDeEntrada,
  pedirCortesiaDeAniversario,
  pedirCortesiaNaComanda,
  PREMIO_NA_COMANDA,
  PROPRIA_CONTA_DO_FUNCIONARIO,
  receberPagamento,
  registrarEntrada,
  resumoDoCodigoDoClube,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarPremio,
  salvarPresente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  sairDoClube,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  tirarDaComanda,
  tirarItem,
  trocarPontosNaComanda,
  verClubeNaComanda,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, naMesmaJanela, prepararDados, telefoneDeTeste, pedidoPagoDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let outroApp: Banco;
let worker: Banco;
let socio: Ator;
let atendente: Ator;
let supervisor: Ator;
let cozinheira: Ator;
let caixa: Ator;
let prato: number;
let suco: number;
let cafe: number;
let carne: number;
let premioCafe: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const ch = () => `comanda-${s}-${++n}-${randomUUID().slice(0, 8)}`;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
/** Clube ligado, sem desconto (o da comanda não entra de todo modo), 1 ponto por real, valendo 12 meses. */
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua da Comanda", numero: "7", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const sup = { login: `comanda.sup.${s}`, senha: SENHA_DE_TESTE };
const negado = /permission denied|permissão negada/;

async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; message: string };
  }
  throw new Error("era esperado um erro");
}
function bancoDoApp(papel: "erp_app" | "erp_worker" = "erp_app"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 4);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  outroApp = bancoDoApp();
  worker = bancoDoApp("erp_worker");
  loja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  cozinheira = await atorDoCargo(db, "cozinheira");
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Sup comanda ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  const login = `comanda.cx.${s}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa comanda ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, socio, { nome: `Comanda ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  const cat = (await salvarCategoria(db, socio, { nome: `Comanda ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Comanda ${s}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Comanda"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Comanda"), categoriaId: cat, precoCentavos: 4550, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Comanda"), categoriaId: cat, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  cafe = (await salvarProduto(db, socio, { nome: nome("Café Comanda"), categoriaId: cat, precoCentavos: 700, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const p of [prato, suco, cafe]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "10" }] } });
  await salvarRegrasDoClube(db, socio, REGRAS);
  premioCafe = (await salvarPremio(db, socio, { nome: nome("Café do Clube"), pontos: 40, produtoId: cafe })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // Não polui os outros arquivos: as comandas daqui são encerradas (a lista dos pedidos abertos do atendente tem teto).
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criadas}::int[]), 'cancelado', ${socio.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarPresente(db, socio, { tipo: "aniversario", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-comanda-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login = ${`comanda.cx.${s}`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login = ${`comanda.cx.${s}`}`.execute(db);
  await abrirSempre(db);
  for (const b of [loja, app, outroApp, worker]) await b.destroy();
  await db.destroy();
});

async function novaConta() {
  const email = `comanda.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Maria Comanda ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
async function membro(alergias: { alergenicos: string[]; outra: boolean } | null = null) {
  const c = await novaConta();
  await entrarNoClube(
    loja,
    c.segredo,
    {
      cpf: cpfFicticio(),
      nascimento: "1988-01-15",
      cep: "36010-010",
      endereco: { ...ENDERECO, complemento: complementoDeTeste() },
      ...(alergias ? { alergias } : {}),
      aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ...(alergias ? { alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } : {}) },
    },
    { ip: `198.51.100.${++n % 250}` },
  );
  return c;
}
const codigo = async (c: Conta) => (await codigoDoClubeParaComanda(loja, c.segredo, {})).codigo;
/**
 * Códigos "errados" que com certeza não valem: nenhum código do Clube (ativo ou não) tem o mesmo resumo. Os de verdade são 6
 * números sorteados e valem 5 minutos, e este arquivo deixa dezenas ativos (medido: 21 antes do M2). Um número fixo
 * (200000 + i) às vezes era o código de verdade de um membro: a tentativa identificava o membro, as seguintes viam "já
 * identificada" e a conta dos "inválidos" saía menor (CI do PR 469: 5 em vez de 10). Os arquivos rodam um de cada vez e
 * nada sorteia código durante as rajadas.
 */
async function codigosErrados(quantos: number, desde: number): Promise<string[]> {
  const existem = new Set((await sql<{ resumo: string }>`SELECT resumo FROM clube_codigo_comanda`.execute(db)).rows.map((x) => x.resumo));
  const errados: string[] = [];
  for (let c = desde; errados.length < quantos; c++) {
    const numero = String(c % 1_000_000).padStart(6, "0");
    if (!existem.has(resumoDoCodigoDoClube(numero))) errados.push(numero);
  }
  return errados;
}
/** As comandas abertas aqui (encerradas no fim: o banco de teste é o mesmo dos outros arquivos, e a lista dos pedidos abertos
 * de quem atende mostra no máximo 300). */
const criadas: number[] = [];
const comanda = async (extra: { servico?: number } = {}) => {
  const id = extra.servico
    ? (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por, servico_porcento) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}, ${extra.servico}) RETURNING id`.execute(db)).rows[0]!.id
    : (await abrirPedido(app, atendente, { tipo: "balcao" })).pedidoId;
  criadas.push(id);
  return id;
};
async function identificada(c: Conta, extra: { servico?: number } = {}) {
  const pedidoId = await comanda(extra);
  await identificarNaComanda(app, atendente, { pedidoId, codigo: await codigo(c) });
  return pedidoId;
}
/**
 * O pedido pelo app na mesa (QR Code; outra parte constrói): simulado aqui pelo superusuário, no banco de teste, como a
 * função dela vai fazer (decisão do responsável de 25/12/2026, H161): a marca do teto do dia pela função reutilizável e a
 * identificação com origem 'app', sem o código do atendente. Pontos e troca só neste caminho.
 */
async function pelaApp(c: Conta, extra: { servico?: number } = {}) {
  const pedidoId = await comanda(extra);
  await db.transaction().execute(async (trx) => {
    await sql`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos)
      VALUES (${pedidoId}, ${c.contaId}, NULL, ${atendente.usuarioId}, 'app', clube_comanda_ganha_pontos_hoje(${c.contaId}, ${pedidoId}))`.execute(trx);
  });
  return pedidoId;
}
const lancar = (pedidoId: number, produtoId: number, quantidade = 1) => lancarItem(app, atendente, { pedidoId, produtoId, quantidade });
const rodadaAberta = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado <> 'enviada'`.execute(db)).rows[0]!.id;
const enviar = async (pedidoId: number) => enviarRodada(app, atendente, { pedidoId, rodadaId: await rodadaAberta(pedidoId) });
const pagarTudo = async (pedidoId: number) => {
  const c = await calcularConta(app, pedidoId);
  return receberPagamento(app, caixa, { pedidoId, forma: "pix", valorCentavos: c.saldoCentavos, chave: ch() });
};
type Mov = { tipo: string; pontos: number; conta_evento_id: number | null; pedido_item_id: number | null; por: number };
const extrato = async (contaId: number) =>
  (await sql<Mov>`SELECT tipo, pontos, conta_evento_id, pedido_item_id, por FROM clube_ponto_movimento WHERE conta_id = ${contaId} ORDER BY id`.execute(db)).rows;
const saldo = async (contaId: number) => (await sql<{ s: number }>`SELECT coalesce(sum(pontos), 0)::int AS s FROM clube_ponto_movimento WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.s;
/** Pontos de presente (fictícios, só no banco de teste, com os gatilhos desligados) para a conta poder trocar. */
async function darPontos(contaId: number, pontos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
      VALUES (${contaId}, 'presente', ${pontos}, now() + interval '30 days', 'sentimos_falta', ${`membro:${contaId}${++n}`.slice(0, 17)}, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`.execute(trx);
  });
}
const baixas = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n;
const pagamentos = async (pedidoId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n;

describe("o código do Clube e a identificação na comanda (H98)", () => {
  it("o código: só para membro; no banco só o resumo; 6 números; o banco põe 5 minutos", async () => {
    const naoMembro = await novaConta();
    expect((await erroDe(codigoDoClubeParaComanda(loja, naoMembro.segredo, {}))).message).toMatch(/só para quem está no Clube/);
    expect((await erroDe(codigoDoClubeParaComanda(loja, null, {}))).codigo).toBe("nao_autenticado");
    const m = await membro();
    const r = await codigoDoClubeParaComanda(loja, m.segredo, {});
    expect(r.codigo).toMatch(/^\d{6}$/);
    const g = (await sql<{ resumo: string; minutos: number }>`SELECT resumo, round(extract(epoch FROM expira_em - criado_em) / 60)::int AS minutos FROM clube_codigo_comanda WHERE conta_id = ${m.contaId}`.execute(db)).rows;
    expect(g).toEqual([{ resumo: resumoDoCodigoDoClube(r.codigo), minutos: 5 }]);
    expect(JSON.stringify(g)).not.toContain(r.codigo);
    // A loja pede o código só pela função (revisão do PR 408): não lê nem grava os códigos.
    expect((await erroDe(sql`SELECT count(*) FROM clube_codigo_comanda`.execute(loja))).message).toMatch(negado);
    // O prazo é do banco, mesmo para quem grava direto (só no banco de teste, pelo superusuário).
    await sql`INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em) VALUES (${m.contaId}, ${"a".repeat(64)}, '2999-01-01')`.execute(db);
    expect((await sql<{ ok: boolean }>`SELECT expira_em < now() + interval '6 minutes' AS ok FROM clube_codigo_comanda WHERE resumo = ${"a".repeat(64)}`.execute(db)).rows[0]!.ok).toBe(true);
  });

  it("o membro pede até 10 códigos por hora", async () => {
    // Janela fixa (a hora do relógio do banco): os pedidos numa hora só, com um membro novo a cada vez.
    const recusa = await naMesmaJanela(db, ["hora"], async () => {
      const m = await membro();
      for (let i = 0; i < LIMITES_DA_COMANDA.codigosPorHora; i++) await codigo(m);
      return (await erroDe(codigo(m))).codigo;
    });
    expect(recusa).toBe("bloqueado");
  });

  it("identifica pelo código: o primeiro nome e o alerta; uso único; errado, vencido, já identificada, paga e Clube desligado recusados; auditoria", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const pedidoId = await comanda();
    const cod = await codigo(m);
    const v = await identificarNaComanda(app, atendente, { pedidoId, codigo: `${cod.slice(0, 3)} ${cod.slice(3)}` });
    expect(v).toMatchObject({ nome: "Maria", alerta: "ALERGIA: glúten", itensParaOutra: [], premiosNaComanda: 0 });
    expect(JSON.stringify(v)).not.toMatch(/@|cpf|telefone|Maria Comanda/);
    // O mesmo código em outra comanda: inválido (uso único).
    const outra = await comanda();
    expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId: outra, codigo: cod }))).message).toBe(CODIGO_INVALIDO);
    // Errado, vencido, já identificada.
    expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId: outra, codigo: (await codigosErrados(1, 0))[0]! }))).message).toBe(CODIGO_INVALIDO);
    const velho = await codigo(m);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_codigo_comanda SET expira_em = now() - interval '1 second' WHERE resumo = ${resumoDoCodigoDoClube(velho)}`.execute(trx);
    });
    expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId: outra, codigo: velho }))).message).toBe(CODIGO_INVALIDO);
    expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId, codigo: await codigo(m) }))).message).toBe(COMANDA_JA_IDENTIFICADA);
    // Formato: só 6 números; campo a mais recusado.
    expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId: outra, codigo: "12345" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId: outra, codigo: await codigo(m), cpf: "1" }))).codigo).toBe("dados_invalidos");
    // A comanda paga: o Clube não entra mais.
    const paga = await comanda();
    await lancar(paga, suco);
    await enviar(paga);
    await pagarTudo(paga);
    expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId: paga, codigo: await codigo(m) }))).message).toBe(COMANDA_FECHADA_PARA_O_CLUBE);
    // A auditoria registra quem tentou e o resultado (sem o código).
    const aud = (await sql<{ resultado: string; detalhes: Record<string, unknown> }>`SELECT resultado, detalhes FROM auditoria WHERE acao = 'clube.identificar_na_comanda' AND alvo_id = ${String(outra)} ORDER BY id`.execute(db)).rows;
    expect(aud.map((a) => a.detalhes.resultado)).toEqual(["codigo_invalido", "codigo_invalido", "codigo_invalido"]);
    expect(JSON.stringify(aud)).not.toContain(cod);
    // Clube desligado: ninguém é identificado.
    await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false });
    try {
      expect((await erroDe(identificarNaComanda(app, atendente, { pedidoId: outra, codigo: await codigo(m).catch(() => "111111") }))).message).toMatch(/desligado|inválido/);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
  });

  it("quem pode: atendente, caixa e supervisor identificam; a cozinheira não; o caixa não troca nem lança a cortesia", async () => {
    const m = await membro();
    const pedidoId = await comanda();
    expect((await erroDe(identificarNaComanda(app, cozinheira, { pedidoId, codigo: await codigo(m) }))).codigo).toBe("sem_permissao");
    expect((await erroDe(verClubeNaComanda(app, cozinheira, pedidoId))).codigo).toBe("sem_permissao");
    await identificarNaComanda(app, caixa, { pedidoId, codigo: await codigo(m) });
    const visto = await verClubeNaComanda(app, caixa, pedidoId);
    expect(visto).toMatchObject({ nome: "Maria", premios: null, cortesia: null });
    expect((await erroDe(trocarPontosNaComanda(app, caixa, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() }))).codigo).toBe("sem_permissao");
    expect((await erroDe(pedirCortesiaNaComanda(app, caixa, { pedidoId }))).codigo).toBe("sem_permissao");
    const outra = await comanda();
    await identificarNaComanda(app, supervisor, { pedidoId: outra, codigo: await codigo(m) });
  });

  it("limite de erros: 10 códigos errados em 10 minutos por pessoa, e nem confere o certo depois", async () => {
    const pedidoId = await comanda();
    // Janela fixa (os 10 minutos do relógio do banco): os erros numa janela só, com uma pessoa nova a cada vez.
    const depois = await naMesmaJanela(db, ["10min"], async () => {
      const login = `comanda.at.${s}.${++n}`;
      await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Atendente erro ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
      const quem = await atorDoCargo(db, "atendente", login);
      const errados = await codigosErrados(LIMITES_DA_COMANDA.errosPorPessoa10min, 100000);
      for (const codigo of errados) expect((await erroDe(identificarNaComanda(app, quem, { pedidoId, codigo }))).message).toBe(CODIGO_INVALIDO);
      const m = await membro();
      return (await erroDe(identificarNaComanda(app, quem, { pedidoId, codigo: await codigo(m) }))).message;
    });
    expect(depois).toBe(ERROS_DEMAIS);
  });

  it("dois ao mesmo tempo: dois códigos na mesma comanda, só um fica; o mesmo código em duas comandas, só uma", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const [a, b] = [await membro(), await membro()];
      const pedidoId = await comanda();
      const r = await Promise.allSettled([
        identificarNaComanda(app, atendente, { pedidoId, codigo: await codigo(a) }),
        identificarNaComanda(outroApp, supervisor, { pedidoId, codigo: await codigo(b) }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toBe(COMANDA_JA_IDENTIFICADA);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_clube WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
      const c = await codigo(a);
      const [p1, p2] = [await comanda(), await comanda()];
      const r2 = await Promise.allSettled([identificarNaComanda(app, atendente, { pedidoId: p1, codigo: c }), identificarNaComanda(outroApp, supervisor, { pedidoId: p2, codigo: c })]);
      expect(r2.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    }
  });

  it("tirar o membro da comanda: só aberta e sem prêmio; depois, a conta paga não dá pontos", async () => {
    const m = await membro();
    const pedidoId = await identificada(m);
    await tirarDaComanda(app, atendente, { pedidoId });
    expect(await verClubeNaComanda(app, atendente, pedidoId)).toBeNull();
    await lancar(pedidoId, prato);
    await enviar(pedidoId);
    await pagarTudo(pedidoId);
    expect(await extrato(m.contaId)).toEqual([]);
  });
});

describe("o pedido com o atendente: só o alerta de alergia e a cortesia (decisão do responsável de 25/12/2026)", () => {
  it("sem pontos e sem troca: a comanda diz isso ao atendente; paga, nada entra; a troca é recusada no domínio e nas duas camadas do banco", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    await darPontos(m.contaId, 200);
    const pedidoId = await identificada(m);
    const v = await verClubeNaComanda(app, atendente, pedidoId);
    expect(v).toMatchObject({ nome: "Maria", alerta: "ALERGIA: glúten", origem: "atendente", ganhaPontos: false, premios: null, aviso: TEXTO_DO_CLUBE_COM_O_ATENDENTE });
    expect(TEXTO_DO_CLUBE_COM_O_ATENDENTE).toMatch(/alerta de alergia e a cortesia de aniversário\. Pontos, troca de pontos por prêmios e desconto do Clube são só nos pedidos pelo app da Emotion \(inclusive pelo QR Code da mesa\)/);
    // A troca: o domínio recusa antes de lançar o item.
    expect((await erroDe(trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() }))).message).toBe(TROCA_SO_PELO_APP);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(0);
    // O banco recusa mesmo assim: a função da troca (pela gestão) e a linha da troca gravada direto (superusuário, teste).
    await lancar(pedidoId, cafe);
    const item = (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    const pelaFuncao = await erroDe(app.transaction().execute(async (trx) => sql`SELECT clube_comanda_trocar(${item}, ${premioCafe}, ${atendente.usuarioId})`.execute(trx)));
    expect(pelaFuncao.message).toMatch(/só no pedido pelo app/);
    const versao = (await sql<{ v: number }>`SELECT clube_premio_vigente(${premioCafe}) AS v`.execute(db)).rows[0]!.v;
    const direto = await erroDe(sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
      VALUES (${item}, ${pedidoId}, ${premioCafe}, ${versao}, 40, 700)`.execute(db));
    expect(direto.message).toMatch(/só no pedido pelo app/);
    // A primeira camada sozinha (o gatilho desligado só nesta transação, no banco de teste): a função recusa antes.
    const semGatilho = await erroDe(
      db.transaction().execute(async (trx) => {
        await sql`ALTER TABLE clube_resgate_item DISABLE TRIGGER clube_resgate_item_comanda_pelo_app`.execute(trx);
        await sql`SELECT clube_comanda_trocar(${item}, ${premioCafe}, ${atendente.usuarioId})`.execute(trx);
      }),
    );
    expect((semGatilho as { hint?: string }).hint).toBe("troca_so_pelo_app");
    expect(await saldo(m.contaId)).toBe(200);
    // Paga: nenhum ponto entra; o ganho forjado é recusado.
    await enviar(pedidoId);
    await pagarTudo(pedidoId);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "ganho")).toEqual([]);
    const ev = (await sql<{ id: number }>`SELECT max(id) AS id FROM pedido_conta_evento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    const forjado = await erroDe(
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por)
        VALUES (${m.contaId}, 'ganho', 7, ${ev}, clube_versao_vigente(), 'infinity', ${caixa.usuarioId})`.execute(db),
    );
    expect(forjado.message).toMatch(/não confere com a conta paga da comanda/);
    // "Só o caixa marca Pago" e RC-01: uma baixa, um pagamento.
    expect(await pagamentos(pedidoId)).toBe(1);
  });

  it("H162: a comanda do atendente de antes (com a marca de pontos da regra antiga), paga agora, não ganha pontos", async () => {
    const m = await membro();
    const pedidoId = await identificada(m);
    // Como uma identificação de antes da 0111 (só no banco de teste, com os gatilhos desligados).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE pedido_clube SET ganha_pontos = true WHERE pedido_id = ${pedidoId}`.execute(trx);
    });
    await lancar(pedidoId, prato);
    await enviar(pedidoId);
    await pagarTudo(pedidoId);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "ganho")).toEqual([]);
  });

  it("pelo app (QR Code da mesa, H161): pontos e troca; o teto do dia vale só ali (2 por conta, sem contar as do atendente)", async () => {
    const m = await membro();
    await darPontos(m.contaId, 100);
    // As do atendente não gastam a vez (nunca ganham pontos).
    await identificada(m);
    await identificada(m);
    const [a, b, c] = [await pelaApp(m), await pelaApp(m), await pelaApp(m)];
    const marcas = (await sql<{ g: boolean }>`SELECT ganha_pontos AS g FROM pedido_clube WHERE pedido_id = ANY(${[a, b, c]}::int[]) ORDER BY id`.execute(db)).rows.map((x) => x.g);
    expect(marcas).toEqual([true, true, false]);
    expect(await verClubeNaComanda(app, atendente, a)).toMatchObject({ origem: "app", ganhaPontos: true, aviso: null, premios: expect.any(Array) });
    await trocarPontosNaComanda(app, atendente, { pedidoId: a, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    expect(await saldo(m.contaId)).toBe(60);
  });
});

describe("as alergias na comanda e no ticket (como na 5a)", () => {
  it("o ticket do item do titular tem o alerta; 'para outra pessoa' não; a escolha só antes da cozinha; RC-01 sem ticket novo", async () => {
    const m = await membro({ alergenicos: ["ovos", "gluten"], outra: true });
    const pedidoId = await identificada(m);
    const a = await lancar(pedidoId, prato);
    const b = await lancar(pedidoId, suco);
    const v = await marcarParaOutraPessoa(app, atendente, { pedidoId, itemId: b.itemId });
    expect(v?.itensParaOutra).toEqual([b.itemId]);
    // Repetir não muda nada.
    expect((await marcarParaOutraPessoa(app, atendente, { pedidoId, itemId: b.itemId }))?.itensParaOutra).toEqual([b.itemId]);
    await enviar(pedidoId);
    const cartoes = (await painelDaProducao(app, supervisor)).cartoes.filter((c) => c.pedidoId === pedidoId);
    const alerta = Object.fromEntries(cartoes.flatMap((c) => c.itens.map((i) => [i.pedidoItemId, i.alerta])));
    expect(alerta).toEqual({ [a.itemId]: "ALERGIA: glúten, ovos; outra: perguntar ao cliente", [b.itemId]: null });
    expect(cartoes).toHaveLength(1);
    expect(await baixas(pedidoId)).toBe(1);
    // Depois da cozinha, a escolha não muda.
    expect((await erroDe(marcarParaOutraPessoa(app, atendente, { pedidoId, itemId: a.itemId }))).message).toMatch(/já foi para a cozinha/);
    // Item de outra comanda: não encontrado.
    const outra = await identificada(await membro({ alergenicos: ["soja"], outra: false }));
    expect((await erroDe(marcarParaOutraPessoa(app, atendente, { pedidoId: outra, itemId: a.itemId }))).codigo).toBe("nao_encontrado");
    // Paga a conta e entregue: o pedido encerra e o alerta sai das telas.
    await pagarTudo(pedidoId);
    expect((await verClubeNaComanda(app, atendente, pedidoId))?.alerta).toBeNull();
  });

  it("H96 na comanda: tirar as alergias apaga as escolhas \"para outra pessoa\" das comandas do membro", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const pedidoId = await identificada(m);
    const b = await lancar(pedidoId, suco);
    await marcarParaOutraPessoa(app, atendente, { pedidoId, itemId: b.itemId });
    const conta = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item_para_quem WHERE pedido_item_id = ${b.itemId}`.execute(db)).rows[0]!.n;
    expect(await conta()).toBe(1);
    await mudarAlergiasDoClube(loja, m.segredo, { alergias: null });
    expect(await conta()).toBe(0);
  });

  it("o envio por partes leva o 'para outra pessoa' junto para a rodada seguinte", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const pedidoId = await identificada(m);
    const a = await lancar(pedidoId, prato);
    const b = await lancar(pedidoId, suco);
    await marcarParaOutraPessoa(app, atendente, { pedidoId, itemId: b.itemId });
    await enviarRodada(app, atendente, { pedidoId, rodadaId: a.rodadaId, itens: [a.itemId] });
    const novo = (await sql<{ id: number }>`SELECT id FROM pedido_item WHERE veio_de = ${b.itemId}`.execute(db)).rows[0]!.id;
    expect((await verClubeNaComanda(app, atendente, pedidoId))?.itensParaOutra).toEqual([b.itemId, novo]);
    await enviar(pedidoId);
    const alerta = Object.fromEntries(
      (await painelDaProducao(app, supervisor)).cartoes.filter((c) => c.pedidoId === pedidoId).flatMap((c) => c.itens.map((i) => [i.pedidoItemId, i.alerta])),
    );
    expect(alerta).toEqual({ [a.itemId]: "ALERGIA: glúten", [novo]: null });
  });
});

describe("os pontos na conta paga (H43, H101)", () => {
  it("entram na conta paga, sem a taxa de serviço, uma vez; reaberta sai (compensatório); paga de novo, entram de novo", async () => {
    const m = await membro();
    const pedidoId = await pelaApp(m, { servico: 10 });
    await lancar(pedidoId, prato, 2); // 2 x 45,50 = 91,00; serviço 9,10; total 100,10
    await enviar(pedidoId);
    const c = await calcularConta(app, pedidoId);
    expect(c).toMatchObject({ itensCentavos: 9100, servicoCentavos: 910, totalCentavos: 10010 });
    const antes = await pagamentos(pedidoId);
    await receberPagamento(app, caixa, { pedidoId, forma: "pix", valorCentavos: 10010, chave: ch() });
    expect(await pagamentos(pedidoId)).toBe(antes + 1);
    let e = await extrato(m.contaId);
    expect(e).toEqual([expect.objectContaining({ tipo: "ganho", pontos: 91, por: caixa.usuarioId })]);
    // Reaberta (o caixa estorna o pagamento, com o supervisor): sai o que entrou.
    const pg = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    await estornarPagamento(app, caixa, { pagamentoId: pg, motivo: "Errado", autorizacao: sup });
    e = await extrato(m.contaId);
    expect(e.map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 91], ["estorno", -91]]);
    expect(await saldo(m.contaId)).toBe(0);
    // Paga de novo: um ganho novo.
    await pagarTudo(pedidoId);
    expect((await extrato(m.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 91], ["estorno", -91], ["ganho", 91]]);
    expect(await saldo(m.contaId)).toBe(91);
  });

  it("a conta sem a taxa de serviço confere com a regra do caixa para qualquer valor e porcentagem", async () => {
    const casos: [number, number][] = [];
    for (const pct of [0, 1, 5, 10, 13, 20]) for (let b = 0; b < 3000; b += 37) casos.push([b, pct]);
    const r = (
      await sql<{ b: number; pct: number; x: number }>`SELECT c.b, c.pct, caixa_base_sem_servico(c.b + ((c.b * c.pct + 50) / 100), c.pct) AS x
        FROM jsonb_to_recordset(${JSON.stringify(casos.map(([b, pct]) => ({ b, pct })))}::jsonb) AS c(b int, pct int)`.execute(db)
    ).rows;
    for (const x of r) expect(x.b + parteEmCentavos(x.b, x.pct) - parteEmCentavos(x.b, x.pct)).toBe(x.x);
  });

  it("comanda dividida: os pontos entram uma vez, quando a última parte é paga; sem membro, nada", async () => {
    const m = await membro();
    const pedidoId = await pelaApp(m);
    await lancar(pedidoId, prato, 2);
    await enviar(pedidoId);
    await dividirConta(app, caixa, { pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    const c = await calcularConta(app, pedidoId);
    for (const p of c.pagadores) await receberPagamento(app, caixa, { pedidoId, forma: "pix", valorCentavos: p.saldoCentavos, pagador: p.pagador, chave: ch() });
    expect((await extrato(m.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 91]]);
    // A parte paga pela empresa do convênio não conta (montada no banco de teste, com os gatilhos desligados só na inserção).
    const m2 = await membro();
    const p2 = await pelaApp(m2);
    await lancar(p2, prato, 2);
    await enviar(p2);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, convenio_id, convenio_pessoa_id)
        VALUES (${p2}, (SELECT id FROM caixa_sessao WHERE operador_id = ${caixa.usuarioId} AND fechada_em IS NULL), 'fatura_empresa', 3000, ${ch()}, ${caixa.usuarioId}, 999999, 999999)`.execute(trx);
    });
    await pagarTudo(p2);
    expect((await extrato(m2.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 61]]);
    const sem = await comanda();
    await lancar(sem, prato);
    await enviar(sem);
    await pagarTudo(sem);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento m JOIN pedido_conta_evento e ON e.id = m.conta_evento_id WHERE e.pedido_id = ${sem}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("o banco recusa o ganho forjado (outro número, outra conta, a marca que não é a última, o segundo) e ninguém grava direto", async () => {
    const m = await membro();
    const pedidoId = await pelaApp(m);
    await lancar(pedidoId, prato);
    await enviar(pedidoId);
    await pagarTudo(pedidoId);
    const ev = (await sql<{ id: number }>`SELECT id FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} AND tipo = 'quitada'`.execute(db)).rows[0]!.id;
    const versao = (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id;
    const forjar = (pontos: number, conta = m.contaId) =>
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por) VALUES (${conta}, 'ganho', ${pontos}, ${ev}, ${versao}, 'infinity', ${socio.usuarioId})`.execute(db);
    expect((await erroDe(forjar(999))).message).toMatch(/não confere com a conta paga/);
    expect((await erroDe(forjar(45, (await membro()).contaId))).message).toMatch(/não confere com a conta paga/);
    // O mesmo número de novo (já entrou): recusado.
    expect((await erroDe(forjar(45))).message).toMatch(/não confere|duplicate|único|unique/);
    for (const b of [app, worker, loja])
      expect((await erroDe(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por) VALUES (${m.contaId}, 'ganho', 45, ${ev}, ${versao}, 'infinity', 1)`.execute(b))).message).toMatch(negado);
    for (const b of [app, worker]) expect((await erroDe(sql`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por) VALUES (${pedidoId}, ${m.contaId}, 1, 1)`.execute(b))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT count(*) FROM pedido_clube`.execute(worker))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT clube_comanda_identificar(1, '', 1)`.execute(worker))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT clube_comanda_identificar(1, '', 1)`.execute(loja))).message).toMatch(negado);
  });
});

describe("os pontos: as segundas camadas do banco", () => {
  it("quem saiu do Clube depois de identificado não ganha; uma marca de paga repetida não dá dois ganhos; o ganho forjado sem ganho antes é recusado", async () => {
    const saiu = await membro();
    const p1 = await pelaApp(saiu);
    await lancar(p1, prato);
    await enviar(p1);
    await sairDoClube(loja, saiu.segredo, { confirmar: true });
    await pagarTudo(p1);
    expect(await extrato(saiu.contaId)).toEqual([]);
    // A marca "quitada" gravada de novo (só no banco de teste, sem a reabertura no meio): continua um ganho só.
    const m = await membro();
    const p2 = await pelaApp(m);
    await lancar(p2, prato);
    await enviar(p2);
    await pagarTudo(p2);
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${p2}, 'quitada', 4550, ${caixa.usuarioId})`.execute(db);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "ganho")).toHaveLength(1);
    // Com os pontos desligados na hora de pagar, nada entra; o ganho forjado depois é recusado pelo número.
    const z = await membro();
    const p3 = await pelaApp(z);
    await lancar(p3, prato);
    await enviar(p3);
    await salvarRegrasDoClube(db, socio, { ...REGRAS, pontosPorReal: 0 });
    try {
      await pagarTudo(p3);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
    expect(await extrato(z.contaId)).toEqual([]);
    const ev = (await sql<{ id: number }>`SELECT id FROM pedido_conta_evento WHERE pedido_id = ${p3} AND tipo = 'quitada'`.execute(db)).rows[0]!.id;
    const versao = (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id;
    expect(
      (await erroDe(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por) VALUES (${z.contaId}, 'ganho', 999, ${ev}, ${versao}, 'infinity', ${socio.usuarioId})`.execute(db))).message,
    ).toMatch(/não confere com a conta paga/);
  });
});

describe("a troca de pontos por prêmio na comanda (H78, H102)", () => {
  it("os pontos saem na hora; o prêmio é item comum (uma baixa, RC-01); a conta tira o valor como desconto; os pontos da conta sem o prêmio", async () => {
    const m = await membro();
    await darPontos(m.contaId, 100);
    const pedidoId = await pelaApp(m);
    await lancar(pedidoId, prato);
    const v = await trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    expect(v?.premiosNaComanda).toBe(1);
    expect(await saldo(m.contaId)).toBe(60);
    const r = (await extrato(m.contaId)).at(-1)!;
    expect(r).toMatchObject({ tipo: "resgate", pontos: -40, por: atendente.usuarioId });
    expect(r.pedido_item_id).not.toBeNull();
    await enviar(pedidoId);
    expect(await baixas(pedidoId)).toBe(1);
    const c = await calcularConta(app, pedidoId);
    expect(c).toMatchObject({ itensCentavos: 5250, desconto: { tipo: "valor", centavos: 700, motivo: "Prêmio do Clube E-MOTION (pontos)" }, totalCentavos: 4550 });
    await pagarTudo(pedidoId);
    expect((await extrato(m.contaId)).at(-1)).toMatchObject({ tipo: "ganho", pontos: 45 });
  });

  it("recusa: saldo que não cobre, pontos vistos diferentes, sem membro, 4º prêmio; a mesma chave troca uma vez", async () => {
    const m = await membro();
    await darPontos(m.contaId, 40);
    const pedidoId = await pelaApp(m);
    expect((await erroDe(trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 41, chave: ch() }))).message).toMatch(/pede 40 pontos/);
    const chave = ch();
    await trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave });
    await trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave });
    expect(await saldo(m.contaId)).toBe(0);
    expect((await erroDe(trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() }))).message).toMatch(/não dão/);
    // Nada ficou do item recusado (a transação inteira volta).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND i.removido_em IS NULL`.execute(db)).rows[0]!.n).toBe(1);
    const sem = await comanda();
    expect((await erroDe(trocarPontosNaComanda(app, atendente, { pedidoId: sem, premioId: premioCafe, pontosVistos: 40, chave: ch() }))).message).toMatch(/não tem membro/);
    const rico = await membro();
    await darPontos(rico.contaId, 500);
    const p4 = await pelaApp(rico);
    for (let i = 0; i < 3; i++) await trocarPontosNaComanda(app, atendente, { pedidoId: p4, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    expect((await erroDe(trocarPontosNaComanda(app, atendente, { pedidoId: p4, premioId: premioCafe, pontosVistos: 40, chave: ch() }))).message).toMatch(/já são 3/);
    expect(await saldo(rico.contaId)).toBe(380);
  });

  it("duas trocas ao mesmo tempo com saldo para uma: só uma passa", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const m = await membro();
      await darPontos(m.contaId, 40);
      const [p1, p2] = [await pelaApp(m), await pelaApp(m)];
      const r = await Promise.allSettled([
        trocarPontosNaComanda(app, atendente, { pedidoId: p1, premioId: premioCafe, pontosVistos: 40, chave: ch() }),
        trocarPontosNaComanda(outroApp, supervisor, { pedidoId: p2, premioId: premioCafe, pontosVistos: 40, chave: ch() }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(await saldo(m.contaId)).toBe(0);
    }
  });

  it("tirar o prêmio antes da cozinha devolve os pontos, uma vez; desistir da comanda também; depois da cozinha, não (H17)", async () => {
    const m = await membro();
    await darPontos(m.contaId, 120);
    const pedidoId = await pelaApp(m);
    await trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    const item = (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    // A quantidade do prêmio não muda.
    expect((await erroDe(mudarItem(app, atendente, { pedidoId, itemId: item, quantidade: 2 }))).message).toMatch(/1 unidade|prêmio/);
    await tirarItem(app, atendente, { pedidoId, itemId: item });
    await tirarItem(app, atendente, { pedidoId, itemId: item });
    expect(await saldo(m.contaId)).toBe(120);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "resgate_desfeito")).toHaveLength(1);
    // Os pontos voltam para o lote de onde saíram (a conta dos lotes junta a troca e a troca desfeita pelo item).
    expect((await sql<{ restante: number }>`SELECT restante FROM clube_pontos_lotes(${m.contaId})`.execute(db)).rows.map((x) => x.restante)).toEqual([120]);
    // Desistir da comanda (nada foi para a cozinha): volta.
    await trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    expect(await saldo(m.contaId)).toBe(80);
    await desistirDoPedido(app, atendente, { pedidoId });
    expect(await saldo(m.contaId)).toBe(120);
    // Depois da cozinha: cancelado o prêmio, os pontos não voltam (a conta deixa de cobrar o item).
    const p2 = await pelaApp(m);
    await lancar(p2, prato);
    await trocarPontosNaComanda(app, atendente, { pedidoId: p2, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    await enviar(p2);
    const it2 = (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${p2}`.execute(db)).rows[0]!.id;
    await cancelarItemEnviado(app, supervisor, { pedidoId: p2, pedidoItemId: it2, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Caiu no chão", chave: ch() });
    expect(await saldo(m.contaId)).toBe(80);
    // A troca desfeita forjada depois da cozinha é recusada pelo banco (só no banco de teste, pelo superusuário).
    expect(
      (await erroDe(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por) VALUES (${m.contaId}, 'resgate_desfeito', 40, ${it2}, ${socio.usuarioId})`.execute(db))).message,
    ).toMatch(/sem o prêmio tirado antes da cozinha/);
    const c = await calcularConta(app, p2);
    expect(c.desconto).toBeNull();
    expect(c.totalCentavos).toBe(4550);
  });

  it("H102: com prêmio, nenhum outro desconto entra; com desconto, a troca não entra; o envio por partes não deixa o prêmio para depois", async () => {
    const m = await membro();
    await darPontos(m.contaId, 200);
    const pedidoId = await pelaApp(m);
    const a = await lancar(pedidoId, prato);
    await trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    const premio = (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    expect((await erroDe(enviarRodada(app, atendente, { pedidoId, rodadaId: a.rodadaId, itens: [a.itemId] }))).message).toMatch(/prêmio do Clube vai na rodada/);
    await enviar(pedidoId);
    expect((await erroDe(aplicarDesconto(app, caixa, { pedidoId, tipo: "porcento", porcento: 10, motivo: "Cliente da casa", autorizacao: sup, chave: ch() }))).message).toBe(PREMIO_NA_COMANDA);
    // O banco também recusa (quem gravasse direto).
    expect((await erroDe(sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por) VALUES (${pedidoId}, 'porcento', 10, 'Forjado', ${socio.usuarioId}, ${ch()}, ${socio.usuarioId})`.execute(db))).message).toMatch(/prêmio do Clube/);
    void premio;
    // Uma comanda com desconto: a troca não entra.
    const p2 = await pelaApp(m);
    await lancar(p2, prato);
    await enviar(p2);
    await aplicarDesconto(app, caixa, { pedidoId: p2, tipo: "porcento", porcento: 10, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    expect((await erroDe(trocarPontosNaComanda(app, atendente, { pedidoId: p2, premioId: premioCafe, pontosVistos: 40, chave: ch() }))).message).toMatch(/com desconto/);
    expect(await saldo(m.contaId)).toBe(160);
    // Tirar o membro da comanda com prêmio valendo: recusado.
    expect((await erroDe(tirarDaComanda(app, atendente, { pedidoId }))).message).toMatch(/tire o prêmio antes/);
  });
});

describe("a cortesia de aniversário na comanda (H73)", () => {
  const diaDaLoja = async (k: number) => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() + ${k}::int, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
  async function nascimento(contaId: number, k: number) {
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_membro_dados SET nascimento = ${`1988-${(await diaDaLoja(k)).slice(5)}`}::date WHERE conta_id = ${contaId}`.execute(trx);
    });
  }
  it("na semana, uma vez por ano, com a mesma regra da loja; quem lançou fica registrado", async () => {
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 50, validadeDias: 10 });
    const m = await membro();
    const fora = await membro();
    await nascimento(m.contaId, -2);
    await nascimento(fora.contaId, 20);
    for (const c of [m, fora]) await pedidoPagoDeTeste(db, c.contaId);
    const pedidoId = await identificada(m);
    expect((await verClubeNaComanda(app, atendente, pedidoId))?.cortesia).toEqual({ pontos: 50, ate: await diaDaLoja(4) });
    await pedirCortesiaNaComanda(app, atendente, { pedidoId });
    expect(await saldo(m.contaId)).toBe(50);
    expect((await sql<{ por: number }>`SELECT c.por FROM pedido_clube_cortesia c JOIN pedido_clube p ON p.id = c.pedido_clube_id WHERE p.pedido_id = ${pedidoId}`.execute(db)).rows).toEqual([{ por: atendente.usuarioId }]);
    expect((await erroDe(pedirCortesiaNaComanda(app, atendente, { pedidoId }))).message).toBe(CORTESIA_JA_PEDIDA);
    // A mesma regra pela loja: já pediu este ano.
    expect((await erroDe(pedirCortesiaDeAniversario(loja, m.segredo, {}))).message).toBe(CORTESIA_JA_PEDIDA);
    const pf = await identificada(fora);
    expect((await verClubeNaComanda(app, atendente, pf))?.cortesia).toBeNull();
    expect((await erroDe(pedirCortesiaNaComanda(app, atendente, { pedidoId: pf }))).message).toBe(CORTESIA_FORA_DA_SEMANA);
    expect((await erroDe(pedirCortesiaNaComanda(app, atendente, { pedidoId: await comanda() }))).message).toMatch(/não tem membro/);
    // Com o atendente, a cortesia entra, mas não troca na comanda (decisão do responsável de 25/12/2026): só pelo app.
    expect((await erroDe(trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() }))).message).toBe(TROCA_SO_PELO_APP);
    expect(await saldo(m.contaId)).toBe(50);
    // "Só o caixa marca Pago": nada disso criou pagamento.
    expect(await pagamentos(pedidoId)).toBe(0);
  });
  it("revisão do PR 493 (M2 e M4): o pedido cancelado, a comanda de onde a conta foi tirada, o de R$ 0 e o devolvido não contam; pela comanda, a resposta certa", async () => {
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 45, validadeDias: 10 });
    try {
      const casos: { nome: string; opcoes: Parameters<typeof pedidoPagoDeTeste>[2] | null }[] = [
        { nome: "sem pedido nenhum", opcoes: null },
        { nome: "cancelado (com o pagamento)", opcoes: { situacao: "cancelado" } },
        { nome: "a comanda de onde a conta foi tirada", opcoes: { tirada: true } },
        { nome: "R$ 0 (desconto de 100% ou troca de pontos: nenhum pagamento)", opcoes: { pagamentoCentavos: null } },
        { nome: "o pagamento devolvido", opcoes: { devolvido: true } },
      ];
      for (const caso of casos) {
        const m = await membro();
        await nascimento(m.contaId, 0);
        if (caso.opcoes) await pedidoPagoDeTeste(db, m.contaId, caso.opcoes);
        const pedidoId = await identificada(m);
        expect((await verClubeNaComanda(app, atendente, pedidoId))?.cortesia, caso.nome).toBeNull();
        expect((await erroDe(pedirCortesiaNaComanda(app, atendente, { pedidoId }))).message, caso.nome).toBe(CORTESIA_SEM_PEDIDO_PAGO);
        expect((await erroDe(pedirCortesiaDeAniversario(loja, m.segredo, {}))).message, caso.nome).toBe(CORTESIA_SEM_PEDIDO_PAGO);
        expect(await saldo(m.contaId), caso.nome).toBe(0);
      }
      // O que conta: fechado, com um pagamento que ficou.
      const ok = await membro();
      await nascimento(ok.contaId, 0);
      await pedidoPagoDeTeste(db, ok.contaId);
      const pedidoId = await identificada(ok);
      expect((await verClubeNaComanda(app, atendente, pedidoId))?.cortesia).toEqual({ pontos: 45, ate: await diaDaLoja(6) });
      await pedirCortesiaNaComanda(app, atendente, { pedidoId });
      expect(await saldo(ok.contaId)).toBe(45);
    } finally {
      await salvarPresente(db, socio, { tipo: "aniversario", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
    }
  });
});

describe("revisão do PR 408", () => {
  it("M1: na conta dividida o prêmio só abate de quem ficou com ele (por item, por valor e em partes iguais)", async () => {
    const m = await membro();
    await darPontos(m.contaId, 100);
    const pedidoId = await pelaApp(m, { servico: 10 });
    const ana = await lancar(pedidoId, prato);
    const bia = await lancar(pedidoId, prato);
    await trocarPontosNaComanda(app, atendente, { pedidoId, premioId: premioCafe, pontosVistos: 40, chave: ch() });
    await enviar(pedidoId);
    const c = await calcularConta(app, pedidoId);
    const premio = c.linhas.find((l) => l.premioDoClube)!;
    expect(premio).toMatchObject({ totalCentavos: 700 });
    // A conta: 45,50 + 45,50 + 7,00 do prêmio, menos o prêmio; o serviço de 10% sobre 91,00.
    expect(c).toMatchObject({ itensCentavos: 9800, desconto: { centavos: 700 }, servicoCentavos: 910, totalCentavos: 10010 });
    const partes = async (regras: { itemId: number | null; modo: "iguais" | "valor"; pagadores: string[]; pesos: number[] | null }[]) => {
      const r = await dividirConta(app, caixa, { pedidoId, regras, chave: ch() });
      return Object.fromEntries(r.pagadores.map((p) => [p.pagador, [p.itensCentavos, p.descontoCentavos, p.servicoCentavos, p.totalCentavos]]));
    };
    // Por item: a Ana com o prato e o café do prêmio; a Bia com o prato. Cada uma paga 45,50 + 4,55 (antes: 48,75 e 42,25).
    expect(
      await partes([
        { itemId: ana.itemId, modo: "iguais", pagadores: ["Ana"], pesos: null },
        { itemId: bia.itemId, modo: "iguais", pagadores: ["Bia"], pesos: null },
        { itemId: premio.itemId, modo: "iguais", pagadores: ["Ana"], pesos: null },
      ]),
    ).toEqual({ Ana: [4550, 0, 455, 5005], Bia: [4550, 0, 455, 5005] });
    // Por valor: o prato da Ana dividido 30,00 e 15,50; o prêmio, todo da Bia (não muda nada para ninguém).
    expect(
      await partes([
        { itemId: ana.itemId, modo: "valor", pagadores: ["Ana", "Bia"], pesos: [3000, 1550] },
        { itemId: bia.itemId, modo: "iguais", pagadores: ["Bia"], pesos: null },
        { itemId: premio.itemId, modo: "valor", pagadores: ["Bia"], pesos: [700] },
      ]),
    ).toEqual({ Ana: [3000, 0, 300, 3300], Bia: [6100, 0, 610, 6710] });
    // Em partes iguais, a conta inteira: 50,05 cada.
    expect(await partes([{ itemId: null, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }])).toEqual({ Ana: [4550, 0, 455, 5005], Bia: [4550, 0, 455, 5005] });
    // As partes pagas fecham a conta e os pontos entram uma vez, sobre 91,00 (sem o prêmio e sem o serviço).
    for (const p of (await calcularConta(app, pedidoId)).pagadores)
      await receberPagamento(app, caixa, { pedidoId, forma: "pix", valorCentavos: p.saldoCentavos, pagador: p.pagador, chave: ch() });
    expect((await calcularConta(app, pedidoId)).saldoCentavos).toBe(0);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "ganho").map((x) => x.pontos)).toEqual([91]);
  });

  it("M2: rajada de códigos errados de uma pessoa, em várias conexões: só 10 são conferidos", async () => {
    const pedidoId = await comanda();
    const bancos = [app, outroApp, bancoDoApp(), bancoDoApp()];
    try {
      // Janela fixa (os 10 minutos do relógio do banco): a rajada numa janela só, com uma pessoa nova a cada vez.
      const { quem, r } = await naMesmaJanela(db, ["10min"], async () => {
        const login = `comanda.raj.${s}.${++n}`;
        await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Atendente rajada ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
        const quem = await atorDoCargo(db, "atendente", login);
        const errados = await codigosErrados(40, 200000);
        const r = await Promise.allSettled(errados.map((codigo, i) => identificarNaComanda(bancos[i % bancos.length]!, quem, { pedidoId, codigo })));
        return { quem, r };
      });
      const msgs = r.map((x) => (x.status === "rejected" ? (x.reason as Error).message : "passou"));
      // Todas as respostas contadas (numa falha, aparece o que veio no lugar).
      const contagem = (lista: string[]) => lista.reduce<Record<string, number>>((t, x) => ({ ...t, [x]: (t[x] ?? 0) + 1 }), {});
      expect(contagem(msgs)).toEqual({ [CODIGO_INVALIDO]: LIMITES_DA_COMANDA.errosPorPessoa10min, [ERROS_DEMAIS]: 40 - LIMITES_DA_COMANDA.errosPorPessoa10min });
      // A auditoria tem só as 10 conferidas.
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'clube.identificar_na_comanda' AND usuario_id = ${quem.usuarioId}`.execute(db)).rows[0]!.n).toBe(10);
    } finally {
      for (const b of bancos.slice(2)) await b.destroy();
    }
  });

  it("M2: o teto da unidade também segura a rajada (várias pessoas, várias conexões); o código certo devolve a reserva", async () => {
    const chave = `clube-comanda:erro:unidade:${atendente.unidadeId}`;
    const zerar = () => sql`DELETE FROM limite_tentativa WHERE chave = ${chave}`.execute(db);
    const novasPessoas = async () => {
      const pessoas: Ator[] = [];
      for (let i = 0; i < 3; i++) {
        const login = `comanda.uni.${s}.${++n}`;
        await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Atendente unidade ${s} ${i}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
        pessoas.push(await atorDoCargo(db, "atendente", login));
      }
      return pessoas;
    };
    const pedidoId = await comanda();
    const bancos = [app, outroApp, bancoDoApp(), bancoDoApp()];
    try {
      // A unidade já com 55 erros nesta hora (só no banco de teste): faltam 5 para o teto de 60. Janela fixa (a hora do
      // relógio do banco): a contagem montada e a rajada numa hora só, com pessoas novas a cada vez.
      const { pessoas, r } = await naMesmaJanela(db, ["hora"], async () => {
        const pessoas = await novasPessoas();
        await zerar();
        await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${chave}, date_trunc('hour', now()), ${LIMITES_DA_COMANDA.errosPorUnidadeHora - 5})`.execute(db);
        const r = await Promise.allSettled(
          (await codigosErrados(24, 300000)).map((codigo, i) => identificarNaComanda(bancos[i % bancos.length]!, pessoas[i % 3]!, { pedidoId, codigo })),
        );
        return { pessoas, r };
      });
      const msgs = r.map((x) => (x.status === "rejected" ? (x.reason as Error).message : "passou"));
      expect(msgs.filter((x) => x === CODIGO_INVALIDO)).toHaveLength(5);
      expect(msgs.filter((x) => x === ERROS_DEMAIS)).toHaveLength(19);
      // O código certo não fica contado como erro.
      await zerar();
      const m = await membro();
      await identificarNaComanda(app, pessoas[0]!, { pedidoId, codigo: await codigo(m) });
      expect((await sql<{ c: number }>`SELECT coalesce(max(contagem), 0)::int AS c FROM limite_tentativa WHERE chave = ${chave}`.execute(db)).rows[0]!.c).toBe(0);
    } finally {
      await zerar();
      for (const b of bancos.slice(2)) await b.destroy();
    }
  });

  it("M4 (H109): quem da equipe é ligado à conta não a identifica; com o atendente, nenhuma comanda ganha pontos (nem aviso de teto); a ficha mostra quem identificou", async () => {
    const m = await membro();
    // O atendente ligado a esta conta como funcionário (montado no banco de teste, com os gatilhos desligados só na inserção).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${m.contaId}, ${supervisor.usuarioId})`.execute(trx);
    });
    const p0 = await comanda();
    expect((await erroDe(identificarNaComanda(app, supervisor, { pedidoId: p0, codigo: await codigo(m) }))).message).toBe(PROPRIA_CONTA_DO_FUNCIONARIO);
    // Outra pessoa da equipe identifica (a primeira pelo caixa); três comandas, duas ao mesmo tempo: todas sem pontos.
    const p1 = await comanda();
    expect(await identificarNaComanda(app, caixa, { pedidoId: p1, codigo: await codigo(m) })).toMatchObject({ nome: "Maria", ganhaPontos: false, origem: "atendente" });
    const [pa, pb] = [await comanda(), await comanda()];
    const r = await Promise.all([
      identificarNaComanda(app, atendente, { pedidoId: pa, codigo: await codigo(m) }),
      identificarNaComanda(outroApp, caixa, { pedidoId: pb, codigo: await codigo(m) }),
    ]);
    expect(r.map((x) => [x!.ganhaPontos, x!.origem])).toEqual([[false, "atendente"], [false, "atendente"]]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'clube_comanda_sem_pontos' AND (dados ->> 'contaId')::int = ${m.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    const aud = (await sql<{ resultado: string; d: { resultado: string } }>`SELECT resultado, detalhes AS d FROM auditoria WHERE acao = 'clube.identificar_na_comanda' AND alvo_id = ${String(pa)}`.execute(db)).rows;
    expect(aud).toEqual([{ resultado: "permitido", d: { operacao: "identificar", resultado: "identificado" } }]);
    // A aba dos sócios: quem digitou o código em cada comanda.
    const nomeDe = async (a: Ator) => (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${a.usuarioId}`.execute(db)).rows[0]!.nome;
    const ficha = await fichaDoMembro(app, socio, { contaId: m.contaId });
    const porQuem = Object.fromEntries(ficha.comandas.map((c) => [c.porQuem, [c.total, c.hoje]]));
    expect(porQuem).toEqual({ [await nomeDe(atendente)]: [1, 1], [await nomeDe(caixa)]: [2, 2] });
  });

  it("BAIXOS 5 e 7: o banco sorteia o código, amarrado à sessão; a loja não grava nem lê a tabela; nunca um código que colide", async () => {
    const m = await membro();
    const r = await codigoDoClubeParaComanda(loja, m.segredo, {});
    expect((await sql<{ conta_id: number }>`SELECT conta_id FROM clube_codigo_comanda WHERE resumo = ${resumoDoCodigoDoClube(r.codigo)}`.execute(db)).rows).toEqual([{ conta_id: m.contaId }]);
    // Sem a sessão (ou com o resumo da sessão no lugar do segredo, que a loja consegue ler), nada.
    const resumo = (await sql<{ r: string }>`SELECT encode(resumo, 'hex') AS r FROM cliente_sessao WHERE conta_id = ${m.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.r;
    for (const falso of ["segredo-que-nao-existe", resumo])
      expect((await sql<{ c: string | null }>`SELECT clube_codigo_comanda_novo(${falso}) AS c`.execute(loja)).rows[0]!.c).toBeNull();
    expect((await erroDe(sql`INSERT INTO clube_codigo_comanda (conta_id, resumo, expira_em) VALUES (${m.contaId}, ${"a".repeat(64)}, now())`.execute(loja))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT count(*) FROM clube_codigo_comanda`.execute(app))).message).toMatch(negado);
    // Sessão encerrada: nada.
    await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${m.contaId}`.execute(db);
    expect((await sql<{ c: string | null }>`SELECT clube_codigo_comanda_novo(${m.segredo}) AS c`.execute(loja)).rows[0]!.c).toBeNull();
    // O sorteio não entrega um código que bate com outro ainda valendo e não usado (a escolha conferida com candidatos fixos,
    // pelo superusuário, no banco de teste): o primeiro livre, ou nenhum.
    const outra = await membro();
    const valendo = await codigo(outra);
    const usado = await codigo(outra);
    await identificarNaComanda(app, atendente, { pedidoId: await comanda(), codigo: usado });
    const livre = String((Number(valendo) + 1) % 1_000_000).padStart(6, "0");
    const escolher = async (c: string[]) => (await sql<{ c: string | null }>`SELECT clube_codigo_comanda_livre(${c}::text[]) AS c`.execute(db)).rows[0]!.c;
    expect(await escolher([valendo, livre])).toBe(livre);
    expect(await escolher([valendo])).toBeNull();
    // O código usado (e o vencido) não prende o número.
    expect(await escolher([valendo, usado])).toBe(usado);
    for (const b of [app, worker, loja]) expect((await erroDe(sql`SELECT clube_codigo_comanda_livre(${[livre]}::text[])`.execute(b))).message).toMatch(negado);
  });

  it("BAIXO 8: os códigos não usados saem 1 dia depois de vencer (o worker) e na exclusão da conta; os usados ficam; ninguém apaga direto", async () => {
    const m = await membro();
    const usado = await codigo(m);
    await identificarNaComanda(app, atendente, { pedidoId: await comanda(), codigo: usado });
    const solto = await codigo(m);
    const novo = await codigo(m);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE clube_codigo_comanda SET expira_em = now() - interval '25 hours' WHERE resumo IN (${resumoDoCodigoDoClube(usado)}, ${resumoDoCodigoDoClube(solto)})`.execute(trx);
    });
    const ficam = async () => (await sql<{ r: string }>`SELECT resumo AS r FROM clube_codigo_comanda WHERE conta_id = ${m.contaId} ORDER BY id`.execute(db)).rows.map((x) => x.r);
    expect((await erroDe(sql`DELETE FROM clube_codigo_comanda WHERE conta_id = ${m.contaId}`.execute(db))).message).toMatch(/só sai pela limpeza/);
    for (const b of [app, worker, loja]) expect((await erroDe(sql`DELETE FROM clube_codigo_comanda WHERE false`.execute(b))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT clube_codigos_comanda_limpar()`.execute(app))).message).toMatch(negado);
    expect((await sql<{ n: number }>`SELECT clube_codigos_comanda_limpar() AS n`.execute(worker)).rows[0]!.n).toBeGreaterThanOrEqual(1);
    expect(await ficam()).toEqual([resumoDoCodigoDoClube(usado), resumoDoCodigoDoClube(novo)]);
    // A exclusão da conta tira os não usados na hora.
    await apagarContaDoCliente(loja, m.segredo, { confirmar: true });
    expect(await ficam()).toEqual([resumoDoCodigoDoClube(usado)]);
  });

  it("BAIXO 9: o membro sai do Clube (ou apaga a conta) depois de identificado: a comanda mostra que saiu e dá para tirar", async () => {
    for (const sair of ["sair", "apagar"] as const) {
      const m = await membro({ alergenicos: ["gluten"], outra: false });
      const pedidoId = await identificada(m);
      if (sair === "sair") await sairDoClube(loja, m.segredo, { confirmar: true });
      else await apagarContaDoCliente(loja, m.segredo, { confirmar: true });
      expect(await verClubeNaComanda(app, atendente, pedidoId)).toEqual({ nome: null, saiu: true, alerta: null, itensParaOutra: [], premios: null, cortesia: null, premiosNaComanda: 0, ganhaPontos: false, origem: "atendente", aviso: null });
      await tirarDaComanda(app, atendente, { pedidoId });
      expect(await verClubeNaComanda(app, atendente, pedidoId)).toBeNull();
      const outro = await membro();
      expect(await identificarNaComanda(app, atendente, { pedidoId, codigo: await codigo(outro) })).toMatchObject({ nome: "Maria", saiu: false });
    }
  });

  it("BAIXO 10: a cortesia de aniversário pedida ao mesmo tempo pela loja e pela comanda da mesma conta: entra uma vez", async () => {
    const diaDaLoja = async (k: number) => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja() + ${k}::int, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    await salvarPresente(db, socio, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 50, validadeDias: 10 });
    try {
      for (let volta = 0; volta < 3; volta++) {
        const m = await membro();
        await db.transaction().execute(async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          await sql`UPDATE clube_membro_dados SET nascimento = ${`1988-${(await diaDaLoja(-1)).slice(5)}`}::date WHERE conta_id = ${m.contaId}`.execute(trx);
        });
        await pedidoPagoDeTeste(db, m.contaId);
        const pedidoId = await identificada(m);
        const r = await Promise.allSettled([pedirCortesiaDeAniversario(loja, m.segredo, {}), pedirCortesiaNaComanda(app, atendente, { pedidoId })]);
        expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
        expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as Error).message).toBe(CORTESIA_JA_PEDIDA);
        expect(await saldo(m.contaId)).toBe(50);
      }
    } finally {
      await salvarPresente(db, socio, { tipo: "aniversario", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
    }
  });
});
