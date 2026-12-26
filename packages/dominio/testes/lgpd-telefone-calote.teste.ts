/**
 * LGPD, o telefone de quem não recebeu um pedido "pagar na entrega" (decisão do responsável, opção B, 26/12/2026; decisão
 * 0053; migração 0143), contra PostgreSQL real, com os papéis reais (a loja `erp_loja`, a gestão `erp_app` e o worker
 * `erp_worker`) e só com dados fictícios.
 * Cobre: o calote, a conta apagada e a conta nova com o mesmo telefone (em outro formato) continua suspensa (na hora e pelo
 * worker); o problema resolvido (perdoado, pago, cancelado sem culpa, decidido pelos sócios) tira o resumo e a pessoa volta a
 * poder; o que continua em aberto guarda o resumo; o mesmo telefone em formatos diferentes dá o mesmo resumo; nenhum
 * telefone em claro sobra depois da anonimização; o resumo não aparece em resposta, aviso, outbox, auditoria nem registro;
 * as corridas entre a anonimização e a resolução; e o banco recusa as sabotagens (apagar, mudar, ler, inserir fora do lugar).
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirRetiradas,
  aceitarSaida,
  anonimizarPedidosDaLoja,
  apagarContaDoCliente,
  cadastrarEstacao,
  cancelarPedidoOnlinePago,
  chaveDaEntrega,
  codigoDaEntrega,
  CODIGO_DE_TESTE,
  conferirEstoque,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  decidirPagarNaEntrega,
  entrar,
  entregarRetirada,
  liberarPagarNaEntrega,
  NA_ENTREGA_INDISPONIVEL,
  NA_ENTREGA_SUSPENSA,
  naEntregaRecusadoPeloBanco,
  montarSaida,
  pagarPedidoOnline,
  passoNaEntrega,
  pegarRetirada,
  ProvedorPixSimulado,
  receberDoMotoboy,
  registrarEntrada,
  resumoDoTelefoneNaEntrega,
  revisarPedidoOnline,
  revogarEstacao,
  sairComASaida,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPagarNaEntrega,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  suspensoesDoPagarNaEntrega,
  telefoneNormalizado,
  tocarItens,
  vencerResumosDoTelefone,
  verContaDoCliente,
  type Ator,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, prepararDados, sessaoDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
let socio: Ator;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let motoboy: Ator;
let unidadeId: number;
let burger: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const LIGADO = { pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 };
const DESLIGADO = { pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 };
const ENDERECO = { rua: "Rua do Calote Fictícia", numero: "42", complemento: "Fundos", referencia: "Perto da praça", cep: "36099125" };
const TOTAL = 3000;

/**
 * Um celular fictício que não se repete (DDD 37, fora do DDD 32 dos outros testes; 11 números, o 4º número 9): "37 9 9xxx-xxxx". Assim ele também tem a forma
 * antiga de 10 números (sem o 9 da frente), que a normalização volta para a mesma.
 */
let telefoneDaRodada = (Date.now() % 1_000_000) * 7;
const celular = () => `3799${String(++telefoneDaRodada % 10_000_000).padStart(7, "0")}`;
/** O mesmo celular na forma antiga, sem o 9 da frente (10 números). */
const formaAntiga = (t: string) => `${t.slice(0, 2)}${t.slice(3)}`;

async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `lgpdtel.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}
const segredos = new Map<number, string>();
/** Os pedidos para pagar na entrega deste arquivo (os outros arquivos montam casos com os gatilhos desligados). */
const deste = new Set<number>();
async function contaNova(telefone: string): Promise<number> {
  const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${conta}, 'Rui Calote Fictício', ${`lgpdtel.${randomUUID()}@exemplo.com`}, ${telefone})`.execute(db);
  segredos.set(conta, await sessaoDeTeste(db, conta));
  return conta;
}
const segredoDe = (conta: number) => segredos.get(conta)!;

const corpoDe = () => ({ chave: `lgpdtel-${randomUUID()}`, receber: "entrega" as const, bairroId, endereco: ENDERECO, itens: [{ produtoId: burger, quantidade: 1 }] });
/** A revisão do carrinho pela loja, com a sessão da conta (como a rota de verdade). */
const revisarDa = (conta: number) => revisarPedidoOnline(loja, corpoDe(), { contaId: conta, segredoDaConta: segredoDe(conta), pagamentoNoAmbiente: true, simulacao: true });
/** "Pagar na entrega" pela loja (erp_loja), com a conta e a sessão. Devolve o pedido e o pedido online. */
async function pedirNaEntrega(conta: number) {
  const corpo = corpoDe();
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, segredoDaConta: segredoDe(conta), pagamentoNoAmbiente: true, simulacao: true });
  const resposta = await pagarPedidoOnline(loja, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredoDe(conta) }, pix);
  const r = (await sql<{ pedido_id: number; id: number }>`SELECT pedido_id, id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!;
  deste.add(r.id);
  return { pedidoId: r.pedido_id, lp: r.id, resposta, rev };
}
async function erroDe(p: Promise<unknown>): Promise<Error & { codigo?: string; code?: string }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { codigo?: string; code?: string };
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
/** A cozinha termina e o atendente leva ao caixa ("Para sair"). */
async function prontoNoCaixa(pedidoId: number) {
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
  await tocarItens(app, cozinha.token, { ticketItemIds: itens, para: "pronto" });
  await abrirRetiradas(app, { pedidoIds: [pedidoId] });
  const aviso = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
  await pegarRetirada(app, atendente, { retiradaId: aviso.id });
  await entregarRetirada(app, atendente, { retiradaId: aviso.id });
}
const entregaDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
/** O pedido sai com o motoboy (a 1ª vez, ou de novo depois de um "Não entregue"). */
async function naRua(pedidoId: number, primeira = true): Promise<number> {
  if (primeira) await prontoNoCaixa(pedidoId);
  const { saidaId } = await montarSaida(app, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [pedidoId] });
  await aceitarSaida(app, motoboy, { saidaId });
  await sairComASaida(app, motoboy, { saidaId });
  return entregaDe(pedidoId);
}
const naoEntregue = (entregaId: number, motivo: "ausente" | "outro" = "ausente") =>
  passoNaEntrega(app, motoboy, { entregaId, passo: "nao_entregue", motivo, ...(motivo === "outro" ? { observacao: "O portão do prédio estava quebrado" } : {}) });
async function entregueEPago(entregaId: number) {
  const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${entregaId}`.execute(db)).rows[0]!.sal;
  await passoNaEntrega(app, motoboy, { entregaId, passo: "entregue", codigo: codigoDaEntrega(chaveDaEntrega()!, entregaId, sal), chave: randomUUID(), recebimento: { forma: "dinheiro", recebidoCentavos: TOTAL } });
  await receberDoMotoboy(app, caixa, { chave: randomUUID(), entregaId, forma: "dinheiro", valorVistoCentavos: TOTAL });
}
const cancelar = (pedidoId: number, aPedidoDoCliente = false) =>
  cancelarPedidoOnlinePago(app, gerente, { pedidoId, motivo: "Teste encerrado", materialServe: true, chave: `cancela-${randomUUID()}`, aPedidoDoCliente }, null);
const liberar = (lp: number, quem: Banco = app) => liberarPagarNaEntrega(quem, socio, { lojaPedidoId: lp, motivo: "Conversamos com o cliente pelo telefone" });

/** O resumo guardado do pedido (como o dono do banco: nenhum papel lê). Nulo: não há linha. */
const resumoGuardado = async (lp: number) =>
  (await sql<{ resumo: Buffer | null }>`SELECT resumo FROM loja_na_entrega_telefone WHERE loja_pedido_id = ${lp}`.execute(db)).rows[0]?.resumo ?? null;
const temLinha = async (lp: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_na_entrega_telefone WHERE loja_pedido_id = ${lp}`.execute(db)).rows[0]!.n === 1;
/** A suspensão como a loja pergunta (conta e resumo do telefone da conta, só sim ou não): pela conta ou pelo telefone. */
const suspensaNaLoja = async (conta: number, telefone: string) =>
  (await sql<{ s: boolean }>`SELECT suspensa OR suspensa_telefone AS s FROM loja_na_entrega_da_conta(${conta}, ${resumoDoTelefoneNaEntrega(telefone)})`.execute(loja)).rows[0]!.s;
const contato = async (lp: number) =>
  (await sql<{ nome: string; telefone: string | null; anonimizado: boolean }>`SELECT nome, telefone, anonimizado_em IS NOT NULL AS anonimizado FROM loja_pedido_contato WHERE loja_pedido_id = ${lp}`.execute(db)).rows[0]!;

/**
 * Procura um texto em TODAS as colunas de texto, JSON e bytea (vista como texto) de todas as tabelas do banco. Devolve
 * "tabela.coluna" de cada uma onde achou. `fora`: as colunas que não contam (ex.: a do próprio resumo).
 */
async function ondeAparece(texto: string, fora: string[] = []): Promise<string[]> {
  if (!/^[A-Za-z0-9+/=_-]{8,}$/.test(texto)) throw new Error("só números, hexadecimal ou base64, com 8 ou mais caracteres");
  const cols = (
    await sql<{ t: string; c: string }>`
      SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c JOIN information_schema.tables x ON x.table_name = c.table_name AND x.table_schema = c.table_schema
      WHERE c.table_schema = 'public' AND x.table_type = 'BASE TABLE' AND c.data_type IN ('text', 'character varying', 'jsonb', 'json', 'bytea', 'character')`.execute(db)
  ).rows.filter((x) => !fora.includes(`${x.t}.${x.c}`));
  const porTabela = new Map<string, string[]>();
  for (const x of cols) porTabela.set(x.t, [...(porTabela.get(x.t) ?? []), x.c]);
  const achados: string[] = [];
  for (const [t, cs] of porTabela) {
    const r = await sql.raw<{ c: string }>(cs.map((c) => `SELECT '${c}' AS c WHERE EXISTS (SELECT 1 FROM "${t}" WHERE strpos("${c}"::text, '${texto}') > 0)`).join(" UNION ALL ")).execute(db);
    for (const y of r.rows) achados.push(`${t}.${y.c}`);
  }
  return achados;
}

/** Uma conexão crua num papel real (para segurar uma transação aberta numa corrida). */
async function conexaoDoPapel(papel: "erp_app" | "erp_worker" | "erp_loja"): Promise<pg.Client> {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  const c = new pg.Client({ connectionString: u.href });
  await c.connect();
  return c;
}

/** O calote de sempre: pedido para pagar na entrega, o motoboy não entrega (cliente ausente) e a loja cancela. */
async function calote(conta: number) {
  const p = await pedirNaEntrega(conta);
  await naoEntregue(await naRua(p.pedidoId));
  await cancelar(p.pedidoId);
  return p;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  unidadeId = socio.unidadeId!;
  atendente = await pessoa("atendente");
  motoboy = await pessoa("motoboy");
  caixa = await pessoa("caixa");
  const t = (await criarTerminal(db, socio, { nome: nome("Terminal calote") })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: `lgpdtel-${randomUUID()}` });
  const cat = (await salvarCategoria(db, socio, { nome: `Calote ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa calote ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne calote"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "900000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, socio, { nome: nome("Burger calote"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const NOME = `Bairro Calote ${s}`;
  bairroId = (await salvarBairroDaLojaOnline(db, socio, { nome: NOME, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === NOME)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true });
  await salvarPagarNaEntrega(db, socio, LIGADO);
  pix = new ProvedorPixSimulado(loja);
  for (const id of (
    await sql<{ id: number }>`SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows)
    await revogarEstacao(db, socio, id.id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, socio, { nome: nome("Tablet calote") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
}, 180_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
  // A regra de sempre (0143): pedido para pagar na entrega sem o problema resolvido tem a linha do resumo (ou o registro de que
  // ela saiu pelo prazo de 2 anos, H32); resolvido, não tem.
  // Só os deste arquivo: outros arquivos montam casos com os gatilhos desligados (session_replication_role = replica).
  const quebrados = (
    await sql<{ id: number; resolvido: boolean; linha: boolean; vencido: boolean }>`
      SELECT n.loja_pedido_id AS id, loja_na_entrega_resolvido(n.loja_pedido_id) AS resolvido,
        EXISTS (SELECT 1 FROM loja_na_entrega_telefone r WHERE r.loja_pedido_id = n.loja_pedido_id) AS linha,
        EXISTS (SELECT 1 FROM loja_na_entrega_telefone_vencido v WHERE v.loja_pedido_id = n.loja_pedido_id) AS vencido
      FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = ANY(${[...deste]}::int[])`.execute(db)
  ).rows.filter((x) => x.resolvido === x.linha && !(x.linha === false && x.vencido));
  expect(quebrados).toEqual([]);
});
afterAll(async () => {
  await salvarPagarNaEntrega(db, socio, DESLIGADO);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, socio, cozinha.id);
  await Promise.all([loja.destroy(), app.destroy(), worker.destroy()]);
  await db.destroy();
});

describe("o mesmo telefone em formatos diferentes dá o mesmo resumo", () => {
  it("espaços, traços, parênteses, +55, o 0 da operadora e o celular antigo sem o 9; números diferentes e chaves diferentes não batem", () => {
    const t = "32999870011";
    const formas = ["32999870011", "(32) 99987-0011", "+55 32 99987-0011", "5532999870011", "032 99987-0011", "0 32 9 9987 0011", "32 9987-0011", "3299870011", "+55 (32) 9987-0011"];
    for (const f of formas) expect(telefoneNormalizado(f), f).toBe(t);
    const r = resumoDoTelefoneNaEntrega(t)!;
    expect(r).toHaveLength(32);
    for (const f of formas) expect(resumoDoTelefoneNaEntrega(f)!.equals(r), f).toBe(true);
    // O fixo (começa de 2 a 5) não ganha o 9; números diferentes, resumos diferentes.
    expect(telefoneNormalizado("(32) 3215-0011")).toBe("3232150011");
    expect(resumoDoTelefoneNaEntrega("3232150011")!.equals(resumoDoTelefoneNaEntrega("32932150011")!)).toBe(false);
    expect(resumoDoTelefoneNaEntrega("32999870012")!.equals(r)).toBe(false);
    // Outra chave, outro resumo (sem a chave, uma cópia do banco não testa os telefones); sem chave, sem resumo.
    expect(resumoDoTelefoneNaEntrega(t, Buffer.alloc(32, 7))!.equals(r)).toBe(false);
    expect(resumoDoTelefoneNaEntrega(t, null)).toBeNull();
    // O resumo não é o número (nem em hexadecimal, nem em base64).
    expect(r.toString("hex")).not.toContain(t);
    expect(r.toString("base64")).not.toContain(t);
    // Inválidos: curto, longo, só letras, DDD com 0.
    for (const x of ["329998", "329998700112233", "telefone", "0099987001", ""]) expect(telefoneNormalizado(x), x).toBeNull();
    expect(resumoDoTelefoneNaEntrega("329998")).toBeNull();
  });
});

describe("calote, conta apagada, conta nova com o mesmo telefone: continua suspenso", () => {
  it("na hora: o pedido cancelado perde o telefone na exclusão; o resumo fica; a conta nova (o mesmo número na forma antiga) é recusada na revisão, no Pagar e no banco", async () => {
    const tel = celular();
    const a = await contaNova(tel);
    const p = await calote(a);
    const resumo = await resumoGuardado(p.lp);
    expect(resumo).not.toBeNull();
    expect(resumo!.equals(resumoDoTelefoneNaEntrega(tel)!)).toBe(true);
    expect(await suspensaNaLoja(a, tel)).toBe(true);
    // A exclusão a pedido (pela loja): o contato do pedido concluído sai na hora; o resumo fica.
    await apagarContaDoCliente(loja, segredoDe(a), { confirmar: true });
    expect(await contato(p.lp)).toEqual({ nome: "Cliente", telefone: null, anonimizado: true });
    expect(await resumoGuardado(p.lp)).not.toBeNull();
    // Nenhum telefone em claro sobra (nem com o 9, nem sem; nem o número inteiro com o DDD) em nenhuma tabela.
    expect(await ondeAparece(tel)).toEqual([]);
    expect(await ondeAparece(formaAntiga(tel))).toEqual([]);
    // A conta nova com o mesmo número, escrito na forma antiga (10 números): suspensa.
    const b = await contaNova(formaAntiga(tel));
    // A resposta é a genérica: o problema é do telefone, que pode ser de outra pessoa (revisão do PR 569, L1).
    expect((await revisarDa(b)).naEntrega).toEqual({ pode: false, motivo: NA_ENTREGA_INDISPONIVEL });
    expect((await erroDe(pedirNaEntrega(b))).message).toBe(NA_ENTREGA_INDISPONIVEL);
    expect(await suspensaNaLoja(b, formaAntiga(tel))).toBe(true);
    // Pelo banco, sem o domínio (o gatilho do "Pagar" compara o resumo): recusado.
    const configId = (await sql<{ id: string }>`SELECT id FROM loja_online_config WHERE unidade_id = ${unidadeId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    const direto = await erroDe(
      db.transaction().execute(async (trx) => {
        const ped = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidadeId}, 'retirada', 'delivery', 'Rui', ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const o = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
            VALUES (${ped}, ${`direto-${randomUUID()}`}, ${b}, 'entrega', ${bairroId}, 2500, 500, 0, ${TOTAL}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone) VALUES (${o}, 'Rui', ${formaAntiga(tel)})`.execute(trx);
        await sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${o}, ${resumoDoTelefoneNaEntrega(formaAntiga(tel))})`.execute(trx);
        await sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) VALUES (${o}, 'dinheiro', ${TOTAL}, ${configId}::bigint)`.execute(trx);
      }),
    );
    expect(direto.message).toMatch(/loja_pedido_na_entrega_suspensa_telefone/);
    // Os sócios continuam vendo o pedido para liberar (sem o telefone e sem o resumo).
    const lista = await suspensoesDoPagarNaEntrega(app, socio);
    expect(lista.some((x) => x.lojaPedidoId === p.lp)).toBe(true);
    const texto = JSON.stringify(lista);
    for (const x of [tel, formaAntiga(tel), resumo!.toString("hex"), resumo!.toString("base64")]) expect(texto).not.toContain(x);
    // Fim: um sócio perdoa; o resumo sai; a conta nova volta a poder.
    await liberar(p.lp);
    expect(await temLinha(p.lp)).toBe(false);
    expect(await suspensaNaLoja(b, formaAntiga(tel))).toBe(false);
    expect((await revisarDa(b)).naEntrega).toMatchObject({ pode: true });
    const q = await pedirNaEntrega(b);
    await cancelar(q.pedidoId);
  });

  it("pelo worker: a conta apagada com o pedido ainda em andamento; o pedido termina; o worker tira o telefone; o resumo fica e a conta nova é recusada", async () => {
    const tel = celular();
    const a = await contaNova(tel);
    const p = await pedirNaEntrega(a);
    await naoEntregue(await naRua(p.pedidoId));
    // A exclusão com o pedido em andamento: o contato fica (o motoboy ainda pode precisar), o resumo também.
    await apagarContaDoCliente(loja, segredoDe(a), { confirmar: true });
    expect((await contato(p.lp)).anonimizado).toBe(false);
    await cancelar(p.pedidoId);
    expect(await temLinha(p.lp)).toBe(true);
    // O worker (de hora em hora) tira o contato do pedido concluído.
    expect(await anonimizarPedidosDaLoja(worker)).toBeGreaterThanOrEqual(1);
    expect(await contato(p.lp)).toEqual({ nome: "Cliente", telefone: null, anonimizado: true });
    expect(await resumoGuardado(p.lp)).not.toBeNull();
    expect(await ondeAparece(tel)).toEqual([]);
    const b = await contaNova(tel);
    expect((await erroDe(pedirNaEntrega(b))).message).toBe(NA_ENTREGA_INDISPONIVEL);
    expect(await suspensaNaLoja(b, `+55 (${tel.slice(0, 2)}) ${tel.slice(2, 7)}-${tel.slice(7)}`)).toBe(true);
    await liberar(p.lp);
    expect(await suspensaNaLoja(b, tel)).toBe(false);
  });
});

describe("problema resolvido: o resumo sai e a pessoa não fica mais suspensa", () => {
  it("pago (entregue na 2ª tentativa), cancelado sem culpa e entregue de primeira: o resumo sai no fim do pedido", async () => {
    // Não entregue (ausente), depois entregue e pago: resolvido.
    const t1 = celular();
    const c1 = await contaNova(t1);
    const p1 = await pedirNaEntrega(c1);
    expect(await temLinha(p1.lp)).toBe(true);
    await naoEntregue(await naRua(p1.pedidoId));
    expect(await suspensaNaLoja(c1, t1)).toBe(true);
    await entregueEPago(await naRua(p1.pedidoId, false));
    expect(await temLinha(p1.lp)).toBe(false);
    expect(await suspensaNaLoja(c1, t1)).toBe(false);
    // Cancelado pela loja, sem Não entregue: sem culpa do cliente, o resumo sai no cancelamento.
    const t2 = celular();
    const c2 = await contaNova(t2);
    const p2 = await pedirNaEntrega(c2);
    await cancelar(p2.pedidoId, false);
    expect(await temLinha(p2.lp)).toBe(false);
    expect(await suspensaNaLoja(c2, t2)).toBe(false);
    // Entregue e pago de primeira.
    const p3 = await pedirNaEntrega(c2);
    await entregueEPago(await naRua(p3.pedidoId));
    expect(await temLinha(p3.lp)).toBe(false);
  });

  it("o que continua em aberto guarda o resumo: cancelado a pedido do cliente (até o sócio perdoar) e o 'outro motivo' até a decisão", async () => {
    const t1 = celular();
    const c1 = await contaNova(t1);
    const p1 = await pedirNaEntrega(c1);
    await cancelar(p1.pedidoId, true);
    expect(await temLinha(p1.lp)).toBe(true);
    expect(await suspensaNaLoja(c1, t1)).toBe(true);
    await liberar(p1.lp);
    expect(await temLinha(p1.lp)).toBe(false);
    // "Outro motivo" e cancelado pela loja: espera a decisão dos sócios (o resumo fica). "Não suspende": sai.
    const t2 = celular();
    const c2 = await contaNova(t2);
    const p2 = await pedirNaEntrega(c2);
    await naoEntregue(await naRua(p2.pedidoId), "outro");
    await cancelar(p2.pedidoId, false);
    expect(await temLinha(p2.lp)).toBe(true);
    expect(await suspensaNaLoja(c2, t2)).toBe(false);
    await decidirPagarNaEntrega(app, socio, { lojaPedidoId: p2.lp, suspender: false, motivo: "O portão quebrado não foi culpa do cliente" });
    expect(await temLinha(p2.lp)).toBe(false);
    // "Suspende": vira problema; o resumo fica até o sócio liberar.
    const t3 = celular();
    const c3 = await contaNova(t3);
    const p3 = await pedirNaEntrega(c3);
    await naoEntregue(await naRua(p3.pedidoId), "outro");
    await cancelar(p3.pedidoId, false);
    await decidirPagarNaEntrega(app, socio, { lojaPedidoId: p3.lp, suspender: true, motivo: "Terceira vez que o cliente some na porta" });
    expect(await temLinha(p3.lp)).toBe(true);
    expect(await suspensaNaLoja(await contaNova(t3), t3)).toBe(true);
    await liberar(p3.lp);
    expect(await temLinha(p3.lp)).toBe(false);
  });
});

/** Só para montar o caso: o resumo passa a ter sido gravado `intervalo` atrás (os gatilhos desligados nesta transação). */
async function envelhecer(lp: number, intervalo: string) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE loja_na_entrega_telefone SET criado_em = criado_em - ${intervalo}::interval WHERE loja_pedido_id = ${lp}`.execute(trx);
  });
}
const saiuPorPrazo = async (lp: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_na_entrega_telefone_vencido WHERE loja_pedido_id = ${lp}`.execute(db)).rows[0]!.n === 1;
const suspensaPelaConta = async (conta: number) => (await sql<{ s: boolean }>`SELECT suspensa AS s FROM loja_na_entrega_da_conta(${conta}, NULL)`.execute(loja)).rows[0]!.s;

describe("prazo máximo de guarda: 2 anos (H32)", () => {
  it("vencido sai (fica o registro, sem o resumo; a suspensão pelo telefone acaba e a da conta continua); não vencido fica", async () => {
    const t1 = celular();
    const a1 = await contaNova(t1);
    const p1 = await calote(a1);
    const t2 = celular();
    const p2 = await calote(await contaNova(t2));
    await envelhecer(p1.lp, "2 years 1 day");
    await envelhecer(p2.lp, "2 years -1 day");
    expect(await vencerResumosDoTelefone(worker)).toBeGreaterThanOrEqual(1);
    expect(await temLinha(p1.lp)).toBe(false);
    expect(await saiuPorPrazo(p1.lp)).toBe(true);
    expect(await temLinha(p2.lp)).toBe(true);
    expect(await saiuPorPrazo(p2.lp)).toBe(false);
    // O registro: só o pedido e a hora (nem o resumo, nem o telefone).
    expect((await sql<{ c: string }>`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'loja_na_entrega_telefone_vencido' ORDER BY 1`.execute(db)).rows.map((x) => x.c)).toEqual(["em", "loja_pedido_id"]);
    // A conta nova com o telefone vencido volta a poder; a conta do calote continua suspensa pela conta; o não vencido, não.
    const b1 = await contaNova(t1);
    expect((await revisarDa(b1)).naEntrega).toEqual({ pode: true, motivo: null });
    expect(await suspensaPelaConta(a1)).toBe(true);
    expect((await erroDe(pedirNaEntrega(await contaNova(t2)))).message).toBe(NA_ENTREGA_INDISPONIVEL);
    // Rodar de novo não muda nada; o perdão depois do prazo continua funcionando (sem resumo para tirar).
    await vencerResumosDoTelefone(worker);
    expect(await temLinha(p2.lp)).toBe(true);
    await liberar(p1.lp);
    expect(await suspensaPelaConta(a1)).toBe(false);
    await liberar(p2.lp);
    const q = await pedirNaEntrega(b1);
    await cancelar(q.pedidoId);
  });

  it("ninguém tira antes do prazo: nem o dono, nem o worker direto, nem um registro de prazo inventado; só o banco decide a hora", async () => {
    const p = await calote(await contaNova(celular()));
    await envelhecer(p.lp, "2 years -1 hour");
    expect((await erroDe(sql`DELETE FROM loja_na_entrega_telefone WHERE loja_pedido_id = ${p.lp}`.execute(db))).message).toMatch(/loja_na_entrega_telefone_nao_resolvido/);
    expect((await erroDe(sql`INSERT INTO loja_na_entrega_telefone_vencido (loja_pedido_id) VALUES (${p.lp})`.execute(db))).message).toMatch(/loja_na_entrega_telefone_vencido_antes/);
    const negado = /permission denied|permissão negada/;
    expect((await erroDe(sql`DELETE FROM loja_na_entrega_telefone WHERE loja_pedido_id = ${p.lp}`.execute(worker))).message).toMatch(negado);
    expect((await erroDe(sql`INSERT INTO loja_na_entrega_telefone_vencido (loja_pedido_id) VALUES (${p.lp})`.execute(worker))).message).toMatch(negado);
    for (const b of [app, loja]) expect((await erroDe(sql`SELECT loja_na_entrega_telefones_vencer(10)`.execute(b))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT loja_na_entrega_telefones_vencer(0)`.execute(worker))).message).toMatch(/Limite do prazo/);
    await vencerResumosDoTelefone(worker);
    expect(await temLinha(p.lp)).toBe(true);
    // O registro de prazo não muda nem sai.
    await envelhecer(p.lp, "2 hours");
    await vencerResumosDoTelefone(worker);
    expect(await saiuPorPrazo(p.lp)).toBe(true);
    expect((await erroDe(sql`DELETE FROM loja_na_entrega_telefone_vencido WHERE loja_pedido_id = ${p.lp}`.execute(db))).message).toMatch(/RC-17|não pode ser alterado/);
    expect((await erroDe(sql`UPDATE loja_na_entrega_telefone_vencido SET em = now() WHERE loja_pedido_id = ${p.lp}`.execute(db))).message).toMatch(/RC-17|não pode ser alterado/);
    await liberar(p.lp);
  });

  it("corrida com o Pago (o worker segura a transação; o Pago espera e termina) e com o perdão (a liberação aberta enquanto o worker tira)", async () => {
    // 1. O Pago depois de um Não entregue, enquanto o worker tira o resumo vencido.
    const c = await contaNova(celular());
    const p = await pedirNaEntrega(c);
    await naoEntregue(await naRua(p.pedidoId));
    const e2 = await naRua(p.pedidoId, false);
    await envelhecer(p.lp, "2 years 1 day");
    const w = await conexaoDoPapel("erp_worker");
    try {
      await w.query("BEGIN");
      expect((await w.query<{ n: number }>("SELECT loja_na_entrega_telefones_vencer(10000) AS n")).rows[0]!.n).toBeGreaterThanOrEqual(1);
      let terminou = false;
      const pago = entregueEPago(e2).then(() => (terminou = true));
      await new Promise((r) => setTimeout(r, 400));
      expect(terminou).toBe(false);
      await w.query("COMMIT");
      await pago;
    } finally {
      await w.end();
    }
    expect(await temLinha(p.lp)).toBe(false);
    expect(await saiuPorPrazo(p.lp)).toBe(true);
    expect((await sql<{ r: boolean }>`SELECT loja_na_entrega_resolvido(${p.lp}) AS r`.execute(db)).rows[0]!.r).toBe(true);
    // 2. A liberação aberta (o resumo ainda lá); o worker tira por prazo e termina; a liberação termina sem erro.
    const q = await calote(await contaNova(celular()));
    await envelhecer(q.lp, "2 years 1 day");
    const gestao = await conexaoDoPapel("erp_app");
    try {
      await gestao.query("BEGIN");
      await gestao.query("INSERT INTO loja_na_entrega_liberacao (loja_pedido_id, motivo, por) VALUES ($1, 'Cliente explicou que viajou', $2)", [q.lp, socio.usuarioId]);
      expect(await vencerResumosDoTelefone(worker)).toBeGreaterThanOrEqual(1);
      expect(await saiuPorPrazo(q.lp)).toBe(true);
      await gestao.query("COMMIT");
    } finally {
      await gestao.end();
    }
    expect(await temLinha(q.lp)).toBe(false);
    // 3. O pedido que outra transação está resolvendo agora (a trava da conferência dele presa): o worker não espera, pula e
    // deixa para a volta seguinte.
    const z = await calote(await contaNova(celular()));
    await envelhecer(z.lp, "2 years 1 day");
    const outra = await conexaoDoPapel("erp_app");
    try {
      await outra.query("BEGIN");
      await outra.query("SELECT pg_advisory_xact_lock(hashtext('loja_na_entrega_telefone:' || $1::int))", [z.lp]);
      const volta = vencerResumosDoTelefone(worker).then(() => "terminou");
      expect(await Promise.race([volta, new Promise((r) => setTimeout(() => r("esperando"), 3000))])).toBe("terminou");
      expect(await temLinha(z.lp)).toBe(true);
      await outra.query("COMMIT");
    } finally {
      await outra.end();
    }
    await vencerResumosDoTelefone(worker);
    expect(await saiuPorPrazo(z.lp)).toBe(true);
    await liberar(z.lp);
  });
});

describe("a resposta pública não conta o que é do telefone (revisão do PR 569, L1)", () => {
  it("suspenso pelo telefone, pedido em aberto de outra conta com o mesmo telefone e a loja sem a chave: exatamente a mesma resposta; o motivo exato só na auditoria", async () => {
    const publico = (e: Error & { codigo?: string; dados?: unknown }) => ({ codigo: e.codigo, mensagem: e.message, dados: e.dados });
    // 1. Suspenso pelo telefone (o calote é de outra conta).
    const t1 = celular();
    const p1 = await calote(await contaNova(t1));
    const b = await contaNova(t1);
    // 2. Um pedido para pagar na entrega em aberto de OUTRA conta com o mesmo telefone.
    const t2 = celular();
    const p2 = await pedirNaEntrega(await contaNova(t2));
    const d = await contaNova(t2);
    // 3. A loja sem a chave das entregas (um motivo que não tem nada a ver com a pessoa).
    const e = await contaNova(celular());
    const revisoes = [(await revisarDa(b)).naEntrega, (await revisarDa(d)).naEntrega];
    const recusas = [publico(await erroDe(pedirNaEntrega(b))), publico(await erroDe(pedirNaEntrega(d)))];
    const antes = process.env.ERP_CHAVE_ENTREGA;
    process.env.ERP_CHAVE_ENTREGA = "chave-curta-demais";
    try {
      revisoes.push((await revisarDa(e)).naEntrega);
      recusas.push(publico(await erroDe(pedirNaEntrega(e))));
    } finally {
      if (antes === undefined) delete process.env.ERP_CHAVE_ENTREGA;
      else process.env.ERP_CHAVE_ENTREGA = antes;
    }
    for (const r of revisoes) expect(r).toEqual({ pode: false, motivo: NA_ENTREGA_INDISPONIVEL });
    for (const r of recusas) expect(r).toEqual({ codigo: "conflito", mensagem: NA_ENTREGA_INDISPONIVEL, dados: undefined });
    expect(NA_ENTREGA_INDISPONIVEL).not.toMatch(/suspens|telefone|a caminho|aberto|calote/i);
    // O que fazer (revisão do PR 569, L3): Pix, cartão ou falar com a loja.
    expect(NA_ENTREGA_INDISPONIVEL).toBe("Pagar na entrega não está disponível para esta conta agora. Pague com Pix ou cartão, ou fale com a loja.");
    // A recusa do banco (o gatilho do "Pagar", quando duas contas se cruzam): as duas pelo telefone dão a mesma frase.
    const doBanco = (m: string) => naEntregaRecusadoPeloBanco(Object.assign(new Error(m), { code: "23514" }));
    expect(doBanco("loja_pedido_na_entrega_suspensa_telefone: o telefone está suspenso")).toBe(NA_ENTREGA_INDISPONIVEL);
    expect(doBanco("loja_pedido_na_entrega_aberto_telefone: já há um pedido deste telefone")).toBe(NA_ENTREGA_INDISPONIVEL);
    expect(doBanco("loja_pedido_na_entrega_resumo: o resumo vem antes")).toBe(NA_ENTREGA_INDISPONIVEL);
    // A própria conta continua sabendo o motivo dela (é dela).
    expect(doBanco("loja_pedido_na_entrega_suspensa: a conta está suspensa")).toBe(NA_ENTREGA_SUSPENSA);
    // O motivo exato só na auditoria interna, sem o telefone e sem o resumo.
    const auditados = async (conta: number) =>
      (await sql<{ d: { motivo: string }; r: string }>`SELECT detalhes AS d, resultado AS r FROM auditoria WHERE acao = 'loja_online.na_entrega_recusado' AND alvo_id = ${String(conta)} ORDER BY id`.execute(db)).rows;
    expect(await auditados(b)).toEqual([{ d: { motivo: "suspensa_pelo_telefone" }, r: "recusado" }]);
    expect(await auditados(d)).toEqual([{ d: { motivo: "aberto_pelo_telefone" }, r: "recusado" }]);
    expect(await auditados(e)).toEqual([{ d: { motivo: "sem_chave_das_entregas" }, r: "recusado" }]);
    await liberar(p1.lp);
    await cancelar(p2.pedidoId);
  });
});

describe("o resumo não aparece em tela, aviso, outbox, auditoria nem registro", () => {
  it("as respostas da loja e da gestão, as tabelas de texto do banco e o que sai no console não trazem o resumo", async () => {
    const saidas: string[] = [];
    const espioes = (["log", "error", "warn", "info"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...x: unknown[]) => void saidas.push(x.map(String).join(" "))));
    try {
      const tel = celular();
      const a = await contaNova(tel);
      const rev1 = await revisarDa(a);
      const p = await calote(a);
      const resumo = (await resumoGuardado(p.lp))!;
      const formas = [resumo.toString("hex"), resumo.toString("base64"), resumo.toString("base64url")];
      const respostas = JSON.stringify([
        rev1,
        p.rev,
        p.resposta,
        await revisarDa(a),
        await verContaDoCliente(loja, segredoDe(a)),
        await suspensoesDoPagarNaEntrega(app, socio),
      ]);
      for (const f of formas) expect(respostas).not.toContain(f);
      // Em nenhuma coluna de texto, JSON ou bytea do banco, fora a do próprio resumo.
      for (const f of formas) expect(await ondeAparece(f, ["loja_na_entrega_telefone.resumo"])).toEqual([]);
      for (const f of formas) for (const x of saidas) expect(x).not.toContain(f);
      await liberar(p.lp);
    } finally {
      for (const e of espioes) e.mockRestore();
    }
  });
});

describe("corridas entre a anonimização e a resolução do problema", () => {
  it("o sócio perdoa (transação aberta) enquanto a conta é apagada; e o worker anonimiza (transação aberta) enquanto o sócio perdoa: no fim, sem telefone e sem resumo", async () => {
    // 1. A liberação segura a transação; a exclusão da conta (loja) passa e tira o telefone; a liberação termina e o resumo sai.
    const t1 = celular();
    const c1 = await contaNova(t1);
    const p1 = await calote(c1);
    const gestao = await conexaoDoPapel("erp_app");
    try {
      // A mesma ordem do domínio (liberarPagarNaEntrega): trava o pedido e grava a liberação.
      await gestao.query("BEGIN");
      await gestao.query("SELECT id FROM pedido WHERE id = $1 FOR UPDATE", [p1.pedidoId]);
      await gestao.query("INSERT INTO loja_na_entrega_liberacao (loja_pedido_id, motivo, por) VALUES ($1, 'Cliente explicou que viajou', $2)", [p1.lp, socio.usuarioId]);
      // A exclusão da conta espera o pedido (o nome do pedido vira "Cliente"); o resumo continua lá até a liberação terminar.
      let terminou = false;
      const exclusao = apagarContaDoCliente(loja, segredoDe(c1), { confirmar: true }).then(() => (terminou = true));
      await new Promise((r) => setTimeout(r, 400));
      expect(terminou).toBe(false);
      expect(await temLinha(p1.lp)).toBe(true);
      await gestao.query("COMMIT");
      await exclusao;
    } finally {
      await gestao.end();
    }
    expect((await contato(p1.lp)).anonimizado).toBe(true);
    expect(await temLinha(p1.lp)).toBe(false);
    expect(await ondeAparece(t1)).toEqual([]);
    expect(await suspensaNaLoja(await contaNova(t1), t1)).toBe(false);

    // 2. O worker anonimiza numa transação aberta; o sócio perdoa (o resumo sai); o worker termina: sem telefone e sem resumo.
    const t2 = celular();
    const c2 = await contaNova(t2);
    const p2 = await pedirNaEntrega(c2);
    await naoEntregue(await naRua(p2.pedidoId));
    await apagarContaDoCliente(loja, segredoDe(c2), { confirmar: true });
    await cancelar(p2.pedidoId);
    const w = await conexaoDoPapel("erp_worker");
    try {
      await w.query("BEGIN");
      expect((await w.query<{ n: number }>("SELECT loja_pedidos_anonimizar(500) AS n")).rows[0]!.n).toBeGreaterThanOrEqual(1);
      // O perdão espera o pedido (o worker trocou o nome dele); o resumo fica até o perdão terminar.
      let terminou = false;
      const perdao = liberar(p2.lp).then(() => (terminou = true));
      await new Promise((r) => setTimeout(r, 400));
      expect(terminou).toBe(false);
      expect(await temLinha(p2.lp)).toBe(true);
      await w.query("COMMIT");
      await perdao;
    } finally {
      await w.end();
    }
    expect(await contato(p2.lp)).toEqual({ nome: "Cliente", telefone: null, anonimizado: true });
    expect(await temLinha(p2.lp)).toBe(false);
    expect(await ondeAparece(t2)).toEqual([]);
  });

  it("ao mesmo tempo, várias vezes: a exclusão da conta e o perdão do sócio; o worker e o perdão; sempre sem telefone, sem resumo e sem erro", async () => {
    for (let i = 0; i < 6; i++) {
      const t = celular();
      const c = await contaNova(t);
      if (i % 2 === 0) {
        const p = await calote(c);
        await Promise.all([apagarContaDoCliente(loja, segredoDe(c), { confirmar: true }), liberar(p.lp)]);
        expect(await contato(p.lp)).toEqual({ nome: "Cliente", telefone: null, anonimizado: true });
        expect(await temLinha(p.lp)).toBe(false);
        continue;
      }
      // A conta apagada com o pedido em andamento; o pedido termina; o worker e o perdão ao mesmo tempo.
      const p = await pedirNaEntrega(c);
      await naoEntregue(await naRua(p.pedidoId));
      await apagarContaDoCliente(loja, segredoDe(c), { confirmar: true });
      await cancelar(p.pedidoId);
      await Promise.all([anonimizarPedidosDaLoja(worker), liberar(p.lp)]);
      expect(await contato(p.lp)).toEqual({ nome: "Cliente", telefone: null, anonimizado: true });
      expect(await temLinha(p.lp)).toBe(false);
      expect(await ondeAparece(t)).toEqual([]);
    }
  });

  it("o Pago e a decisão 'suspender' ao mesmo tempo (sem a trava do domínio): a decisão que chega depois do pedido pago é recusada (nunca fica problema sem o resumo)", async () => {
    const t = celular();
    const c = await contaNova(t);
    const p = await pedirNaEntrega(c);
    await naoEntregue(await naRua(p.pedidoId), "outro");
    const e2 = await naRua(p.pedidoId, false);
    // Os sócios gravam a decisão (transação aberta: o pedido ainda não estava pago); o caixa marca Pago e o resumo sai.
    const gestao = await conexaoDoPapel("erp_app");
    try {
      await gestao.query("BEGIN");
      await gestao.query("INSERT INTO loja_na_entrega_decisao (loja_pedido_id, suspende, motivo, por) VALUES ($1, true, 'O cliente sumiu de novo na porta', $2)", [p.lp, socio.usuarioId]);
      await entregueEPago(e2);
      expect(await temLinha(p.lp)).toBe(false);
      const fim = await erroDe(gestao.query("COMMIT"));
      expect(fim.message).toMatch(/loja_na_entrega_telefone_falta/);
    } finally {
      await gestao.end();
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_na_entrega_decisao WHERE loja_pedido_id = ${p.lp}`.execute(db)).rows[0]!.n).toBe(0);
    expect(await suspensaNaLoja(c, t)).toBe(false);
  });
});

describe("sabotagens: o banco recusa, para qualquer papel", () => {
  it("apagar o resumo de um problema em aberto, mudar, esvaziar a tabela, gravar sem resumo, fora do 'Pagar' ou sem o pedido para pagar na entrega", async () => {
    const tel = celular();
    const a = await contaNova(tel);
    const p = await calote(a);
    // Apagar (até o dono do banco): recusado enquanto o problema está em aberto.
    expect((await erroDe(sql`DELETE FROM loja_na_entrega_telefone WHERE loja_pedido_id = ${p.lp}`.execute(db))).message).toMatch(/loja_na_entrega_telefone_nao_resolvido/);
    // Mudar (trocar o resumo por outro, ou tirar): recusado.
    expect((await erroDe(sql`UPDATE loja_na_entrega_telefone SET resumo = ${Buffer.alloc(32, 1)} WHERE loja_pedido_id = ${p.lp}`.execute(db))).message).toMatch(/RC-17|não pode ser alterado/);
    expect((await erroDe(sql`UPDATE loja_na_entrega_telefone SET resumo = NULL WHERE loja_pedido_id = ${p.lp}`.execute(db))).message).toMatch(/RC-17|não pode ser alterado/);
    expect((await erroDe(sql`TRUNCATE loja_na_entrega_telefone`.execute(db))).message).toMatch(/RC-17|não pode ser alterado/);
    expect(await resumoGuardado(p.lp)).not.toBeNull();
    // Gravar de novo no mesmo pedido, sem resumo, com tamanho errado, num pedido concluído ou de retirada: recusado.
    expect((await erroDe(sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${p.lp}, ${Buffer.alloc(32, 2)})`.execute(loja))).message).toMatch(/duplicate key|loja_na_entrega_telefone_pedido/);
    const outro = await contaNova(celular());
    const q = await pedirNaEntrega(outro);
    await cancelar(q.pedidoId);
    expect((await erroDe(sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${q.lp}, ${Buffer.alloc(32, 3)})`.execute(loja))).message).toMatch(/loja_na_entrega_telefone_pedido/);
    const semPedido = await erroDe(
      db.transaction().execute(async (trx) => {
        const ped = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidadeId}, 'retirada', 'delivery', 'Rui', ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const o = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
            VALUES (${ped}, ${`sabotagem-${randomUUID()}`}, ${outro}, 'entrega', ${bairroId}, 2500, 500, 0, ${TOTAL}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone) VALUES (${o}, 'Rui', ${celular()})`.execute(trx);
        // Sem resumo: recusado já aqui. Com tamanho errado: recusado. Com o resumo e sem o pedido para pagar na entrega: no fim.
        await sql`SAVEPOINT a`.execute(trx);
        expect((await erroDe(sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${o}, NULL)`.execute(trx))).message).toMatch(/loja_na_entrega_telefone_sem_resumo/);
        await sql`ROLLBACK TO SAVEPOINT a`.execute(trx);
        expect((await erroDe(sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${o}, ${Buffer.alloc(31, 4)})`.execute(trx))).message).toMatch(/loja_na_entrega_telefone_resumo/);
        await sql`ROLLBACK TO SAVEPOINT a`.execute(trx);
        await sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${o}, ${Buffer.alloc(32, 5)})`.execute(trx);
      }),
    );
    expect(semPedido.message).toMatch(/loja_na_entrega_telefone_sem_pedido/);
    // O pedido para pagar na entrega sem o resumo antes: recusado (sem a chave das entregas, não há pagar na entrega).
    const configId = (await sql<{ id: string }>`SELECT id FROM loja_online_config WHERE unidade_id = ${unidadeId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    const semResumo = await erroDe(
      db.transaction().execute(async (trx) => {
        const ped = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidadeId}, 'retirada', 'delivery', 'Rui', ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const o = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
            VALUES (${ped}, ${`sabotagem-${randomUUID()}`}, ${outro}, 'entrega', ${bairroId}, 2500, 500, 0, ${TOTAL}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone) VALUES (${o}, 'Rui', ${celular()})`.execute(trx);
        await sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) VALUES (${o}, 'dinheiro', ${TOTAL}, ${configId}::bigint)`.execute(trx);
      }),
    );
    expect(semResumo.message).toMatch(/loja_pedido_na_entrega_resumo/);
    await liberar(p.lp);
  });

  it("os papéis: a loja só insere (não lê, não muda, não apaga, não executa a função da suspensão direto); a gestão e o worker não têm nada", async () => {
    const tel = celular();
    const p = await calote(await contaNova(tel));
    const negado = /permission denied|permissão negada/;
    for (const [quem, b] of [["loja", loja], ["gestão", app], ["worker", worker]] as const) {
      expect((await erroDe(sql`SELECT resumo FROM loja_na_entrega_telefone`.execute(b))).message, quem).toMatch(negado);
      expect((await erroDe(sql`SELECT count(*) FROM loja_na_entrega_telefone`.execute(b))).message, quem).toMatch(negado);
      expect((await erroDe(sql`DELETE FROM loja_na_entrega_telefone WHERE loja_pedido_id = ${p.lp}`.execute(b))).message, quem).toMatch(negado);
      expect((await erroDe(sql`UPDATE loja_na_entrega_telefone SET criado_em = now() WHERE false`.execute(b))).message, quem).toMatch(negado);
      // A função da suspensão direto (ela recebe o telefone em claro), a da resolução e a da conferência.
      expect((await erroDe(sql`SELECT loja_na_entrega_suspensa(NULL, ${resumoDoTelefoneNaEntrega(tel)}, ${tel})`.execute(b))).message, quem).toMatch(negado);
      expect((await erroDe(sql`SELECT loja_na_entrega_resolvido(${p.lp})`.execute(b))).message, quem).toMatch(negado);
      expect((await erroDe(sql`SELECT loja_na_entrega_telefone_conferir(${p.lp})`.execute(b))).message, quem).toMatch(negado);
    }
    // A gestão e o worker não gravam o resumo; nem a função da revisão do carrinho (só da loja).
    for (const [quem, b] of [["gestão", app], ["worker", worker]] as const) {
      expect((await erroDe(sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${p.lp}, ${Buffer.alloc(32)})`.execute(b))).message, quem).toMatch(negado);
      expect((await erroDe(sql`SELECT * FROM loja_na_entrega_da_conta(1, NULL)`.execute(b))).message, quem).toMatch(negado);
    }
    await liberar(p.lp);
  });
});
