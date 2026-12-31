/**
 * Clube E-MOTION, parte 5e: o Clube no QR da mesa (S12, RC-20, RC-21; decisão 0072, H170 a H184; migração 0112; decisão do
 * responsável de 25/12/2026, "Plano da mesa ok"). Contra PostgreSQL real, com os papéis da implantação: a página da mesa e a
 * conta do cliente pelo `erp_loja`, a comanda, o caixa e a produção pelo `erp_app`; várias conexões nas disputas. Só dados
 * fictícios (CPF de teste).
 * Cobre: ligar o celular à conta (ao entrar com a conta logada, depois, repetir, sem conta, não membro, outra conta, a mesma
 * conta em dois celulares, Clube desligado); o desconto só nos itens do membro e da categoria do Clube, gravado no envio com
 * a versão (nunca nos itens de outro celular nem nos do atendente), o teto, fora do horário; a conta e a divisão (o desconto
 * fica no item); o desconto do caixa (o maior; o menor recusado; tirar devolve o do Clube); os pontos no Pago (por conta, os
 * itens de cada um, uma vez; estorno na reabertura; paga de novo; com o membro do código na mesma comanda); o teto de 2
 * comandas por dia (rajada, também com o código na comanda); a troca de pontos pela mesa (a chave, tirar antes da cozinha
 * devolve, 3 por membro, saldo para uma só em disputa, só a conta logada, desconto do caixa recusa); as alergias por item
 * (titular por padrão, "para outra pessoa" só antes, na comanda e no ticket); RC-01 (uma baixa, um ticket); "só o caixa
 * marca Pago"; os papéis (ninguém grava direto; a loja só pelas funções).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  aplicarConvenio,
  aplicarDesconto,
  cancelarItemEnviado,
  calcularConta,
  CLUBE_NA_MESA_EM_OUTRO_CELULAR,
  CLUBE_NA_MESA_NAO_MEMBRO,
  CLUBE_NA_MESA_OUTRA_CONTA,
  CLUBE_NA_MESA_SO_SEU,
  FUNCIONARIO_EM_SERVICO,
  salvarConvenio,
  salvarPessoaDoConvenio,
  sairDaContaDoCliente,
  clubeDaMesaEhMaior,
  codigoDoClubeParaComanda,
  comandasDoClube,
  conferirEstoque,
  cuidarDoCelular,
  fichaDoMembro,
  PELO_CELULAR_DA_MESA,
  textoDosPontosDaComanda,
  contaDaSessao,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  dividirConta,
  encerrarPelaMesa,
  ENCERROU,
  entrarComCodigo,
  entrarNaMesa,
  entrarNoClube,
  enviadorSimulado,
  enviarRodada,
  estornarPagamento,
  gerarQrDaMesa,
  identificarNaComanda,
  lancarItem,
  lancarPelaMesa,
  ligarClubePelaMesa,
  marcarParaOutraPessoa,
  membrosDoClubeNaMesa,
  MOTIVO_DO_CLUBE_NA_MESA,
  mudarPelaMesa,
  painelDaProducao,
  paraOutraPessoaPelaMesa,
  pedirCodigoDeEntrada,
  receberPagamento,
  registrarEntrada,
  resumoDoCodigoDoClube,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarPremio,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  sairDoClube,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  tirarPelaMesa,
  trocarPontosPelaMesa,
  verMesaPublica,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  retratoDaComanda,
  tirarItem,
  type ComandaDaMesa,
  type RetratoDaComanda,
} from "../src/index";
import { parteEmCentavos } from "../src/dinheiro-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, comNotaFiscal, complementoDeTeste, dadosPessoaisNaResposta, descontoDaNotaFecha, notaEnviadaDoPedido, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let outraLoja: Banco;
let app: Banco;
let outroApp: Banco;
let socio: Ator;
let atendente: Ator;
let supervisor: Ator;
let caixa: Ator;
let cozinheira: Ator;
let prato: number;
let suco: number;
let cafe: number;
let premioSuco: number;
let catClube: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const ch = () => `mesa-clube-${s}-${++n}-${randomUUID().slice(0, 8)}`;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
let REGRAS: Record<string, unknown>;
const ENDERECO = { rua: "Rua da Mesa", numero: "12", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const sup = { login: `mesaclube.sup.${s}`, senha: SENHA_DE_TESTE };
const negado = /permission denied|permissão negada/;
const MESAS = ["m7", "m8", "m9", "m10", "m11"];

async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; message: string; code?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; message: string };
  }
  throw new Error("era esperado um erro");
}
function bancoDoApp(): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_app");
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
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  cozinheira = await atorDoCargo(db, "cozinheira");
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Sup mesa ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  const login = `mesaclube.cx.${s}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa mesa ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, socio, { nome: `Mesa Clube ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  catClube = (await salvarCategoria(db, socio, { nome: `Mesa Clube ${s}` })).id;
  const catFora = (await salvarCategoria(db, socio, { nome: `Mesa Fora ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Mesa ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Mesa"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Mesa"), categoriaId: catClube, precoCentavos: 4550, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Mesa"), categoriaId: catClube, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  cafe = (await salvarProduto(db, socio, { nome: nome("Café Mesa"), categoriaId: catFora, precoCentavos: 700, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const p of [prato, suco, cafe]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "10" }] } });
  // 10% nos itens da categoria do Clube, sem teto, 1 ponto por real, todo dia.
  REGRAS = { ligado: true, descontoPb: 1000, todasAsCategorias: false, categorias: [catClube], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
  await salvarRegrasDoClube(db, socio, REGRAS);
  premioSuco = (await salvarPremio(db, socio, { nome: nome("Suco do Clube"), pontos: 40, produtoId: suco })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criadas}::int[]), 'cancelado', ${socio.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-mesaclube-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login = ${`mesaclube.cx.${s}`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login = ${`mesaclube.cx.${s}`}`.execute(db);
  await abrirSempre(db);
  for (const b of [loja, outraLoja, app, outroApp]) await b.destroy();
  await db.destroy();
});

async function novaConta() {
  const email = `mesaclube.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const telefone = telefoneDeTeste();
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Ana Mesa ${s}`, telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, telefone, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
/** O membro, com os dados do cadastro do Clube guardados (o teste confere que nenhum aparece onde não deve). */
async function membro(alergias: { alergenicos: string[]; outra: boolean } | null = null): Promise<Conta & { cpf: string; complemento: string; nascimento: string }> {
  const c = await novaConta();
  const cadastro = { cpf: cpfFicticio(), complemento: complementoDeTeste(), nascimento: "1990-03-10" };
  await entrarNoClube(
    loja,
    c.segredo,
    {
      cpf: cadastro.cpf,
      nascimento: cadastro.nascimento,
      cep: "36010-010",
      endereco: { ...ENDERECO, complemento: cadastro.complemento },
      ...(alergias ? { alergias } : {}),
      aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ...(alergias ? { alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } : {}) },
    },
    { ip: `198.51.100.${++n % 250}` },
  );
  return { ...c, ...cadastro };
}

const criadas: number[] = [];
/** A mesa livre (fecha o que estiver aberto nela, como o caixa faria), com QR novo e a comanda aberta pelo atendente. */
async function mesaAberta(mesa: string, extra: { servico?: number } = {}) {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'cancelado', ${socio.usuarioId} FROM pedido p WHERE p.mesa = ${mesa} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  const codigo = (await gerarQrDaMesa(db, supervisor, { mesa })).codigo;
  const { pedidoId } = await abrirPedido(app, atendente, { tipo: "mesa", mesa });
  if (extra.servico !== undefined) {
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE pedido SET servico_porcento = ${extra.servico} WHERE id = ${pedidoId}`.execute(trx);
    });
  }
  criadas.push(pedidoId);
  return { codigo, pedidoId };
}
/** Um celular entra na mesa (com a conta logada, se houver). */
const celular = async (codigo: string, nomeDoCliente: string, conta: Conta | null = null) => {
  const r = await entrarNaMesa(loja, codigo, { nome: nomeDoCliente }, null, conta?.segredo ?? null);
  return { ...r, conta };
};
type Celular = Awaited<ReturnType<typeof celular>>;
const marcar = (codigo: string, c: Celular, produtoId: number, quantidade = 1) => lancarPelaMesa(loja, codigo, c.segredo, { chave: ch(), produtoId, quantidade });
const rodadaAberta = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado <> 'enviada'`.execute(db)).rows[0]!.id;
const enviar = async (pedidoId: number) => enviarRodada(app, atendente, { pedidoId, rodadaId: await rodadaAberta(pedidoId) });
const pagarTudo = async (pedidoId: number) => {
  const c = await calcularConta(app, pedidoId);
  return receberPagamento(app, caixa, { pedidoId, forma: "pix", valorCentavos: c.saldoCentavos, chave: ch() });
};
type Mov = { tipo: string; pontos: number; conta_evento_id: number | null; pedido_item_id: number | null };
const extrato = async (contaId: number) =>
  (await sql<Mov>`SELECT tipo, pontos, conta_evento_id, pedido_item_id FROM clube_ponto_movimento WHERE conta_id = ${contaId} ORDER BY id`.execute(db)).rows;
const saldo = async (contaId: number) => (await sql<{ s: number }>`SELECT coalesce(sum(pontos), 0)::int AS s FROM clube_ponto_movimento WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.s;
async function darPontos(contaId: number, pontos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
      VALUES (${contaId}, 'presente', ${pontos}, now() + interval '30 days', 'sentimos_falta', ${`membro:${contaId}${++n}`.slice(0, 17)}, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`.execute(trx);
  });
}
const baixas = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n;
const tickets = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n;
const ligacoes = async (contaId: number) =>
  (
    await sql<{ pedido_id: number; ganha_pontos: boolean | null }>`SELECT l.pedido_id, mp.ganha_pontos FROM mesa_sessao_clube l
      LEFT JOIN mesa_sessao_clube_pontos mp ON mp.link_id = l.id WHERE l.conta_id = ${contaId} ORDER BY l.id`.execute(db)
  ).rows;
const donos = async (pedidoId: number) =>
  (
    await sql<{ item: number; conta_id: number; desconto_pb: number; versao: boolean }>`
      SELECT k.pedido_item_id AS item, k.conta_id, k.desconto_pb, k.versao_id IS NOT NULL AS versao FROM pedido_item_clube k JOIN pedido_item i ON i.id = k.pedido_item_id
      JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY k.pedido_item_id`.execute(db)
  ).rows;

describe("ligar o celular da mesa à conta do Clube", () => {
  it("liga ao entrar com a conta logada; sem conta, ou não membro, entra como sempre; ligar depois; repetir dá o mesmo", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[0]!);
    const ana = await membro();
    const a = await celular(codigo, "Ana", ana);
    // Se a comanda ganha pontos só se decide no primeiro envio com item dela (B3 da revisão do PR 419).
    expect(a.clube).toEqual({ ligado: true, ganhaPontos: null });
    expect((await verMesaPublica(loja, codigo, a.segredo, ana.segredo)).clube).toMatchObject({ situacao: "ligado", nome: "Ana", percentual: "10%", ganhaPontos: null, temAlergias: false });
    // Sem conta: entra como sempre e vê o convite (nunca obrigatório).
    const bia = await celular(codigo, "Bia");
    expect(bia.clube).toBeUndefined();
    expect((await verMesaPublica(loja, codigo, bia.segredo, null)).clube).toEqual({ situacao: "entrar_na_conta" });
    // Conta que não é do Clube: o convite para entrar no Clube; ligar é recusado.
    const naoMembro = await novaConta();
    expect((await verMesaPublica(loja, codigo, bia.segredo, naoMembro.segredo)).clube).toEqual({ situacao: "entrar_no_clube" });
    expect((await erroDe(ligarClubePelaMesa(loja, codigo, bia.segredo, naoMembro.segredo))).message).toBe(CLUBE_NA_MESA_NAO_MEMBRO);
    // Entrou na conta depois de entrar na mesa: "Usar meu Clube nesta mesa".
    const bruna = await membro();
    expect((await verMesaPublica(loja, codigo, bia.segredo, bruna.segredo)).clube).toEqual({ situacao: "pode_ligar" });
    expect(await ligarClubePelaMesa(loja, codigo, bia.segredo, bruna.segredo)).toEqual({ ligado: true, ganhaPontos: null });
    expect(await ligarClubePelaMesa(loja, codigo, bia.segredo, bruna.segredo)).toEqual({ ligado: true, ganhaPontos: null });
    expect(await ligacoes(bruna.contaId)).toEqual([{ pedido_id: pedidoId, ganha_pontos: null }]);
    // O mesmo celular com outra conta: recusado; outra conta logada vê "outra_conta" (os benefícios continuam na de antes).
    expect((await erroDe(ligarClubePelaMesa(loja, codigo, bia.segredo, ana.segredo))).message).toBe(CLUBE_NA_MESA_OUTRA_CONTA);
    expect((await verMesaPublica(loja, codigo, bia.segredo, ana.segredo)).clube).toEqual({ situacao: "outra_conta" });
    expect((await verMesaPublica(loja, codigo, bia.segredo, null)).clube).toEqual({ situacao: "outra_conta" });
    // A mesma conta em outro celular da mesma comanda: recusado (H172).
    const outroCelular = await celular(codigo, "Ana de novo");
    expect((await erroDe(ligarClubePelaMesa(loja, codigo, outroCelular.segredo, ana.segredo))).message).toBe(CLUBE_NA_MESA_EM_OUTRO_CELULAR);
    // Sem celular válido, sem conta: nada é gravado.
    expect((await erroDe(ligarClubePelaMesa(loja, codigo, "x".repeat(32), ana.segredo))).codigo).toBe("nao_autenticado");
    expect((await erroDe(ligarClubePelaMesa(loja, codigo, outroCelular.segredo, null))).codigo).toBe("nao_autenticado");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_sessao_clube WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(2);
  });

  it("Clube desligado: não liga; a mesa paga: o celular sai e não liga mais", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[1]!);
    const ana = await membro();
    const a = await celular(codigo, "Ana");
    await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false });
    try {
      expect((await verMesaPublica(loja, codigo, a.segredo, ana.segredo)).clube).toEqual({ situacao: "desligado" });
      expect((await erroDe(ligarClubePelaMesa(loja, codigo, a.segredo, ana.segredo))).message).toMatch(/pausado/);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
    await marcar(codigo, a, suco);
    await enviar(pedidoId);
    await pagarTudo(pedidoId);
    expect((await erroDe(ligarClubePelaMesa(loja, codigo, a.segredo, ana.segredo))).codigo).toBe("nao_autenticado");
    expect(await ligacoes(ana.contaId)).toEqual([]);
  });
});

describe("o desconto do Clube só nos itens do membro (gravado no envio, com a versão)", () => {
  it("desconto no prato da Ana (categoria do Clube); nada no café dela (fora), nos itens da Bia nem nos do atendente; a conta e a divisão", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[0]!, { servico: 0 });
    const ana = await membro();
    const a = await celular(codigo, "Ana", ana);
    const b = await celular(codigo, "Bia");
    const pa = await marcar(codigo, a, prato);
    const ca = await marcar(codigo, a, cafe);
    const pb = await marcar(codigo, b, prato);
    const at = await lancarItem(app, atendente, { pedidoId, produtoId: suco, quantidade: 1 });
    // A prévia no celular da Ana (o que vale é o do envio).
    const antes = await verMesaPublica(loja, codigo, a.segredo, ana.segredo);
    expect(antes.clube).toMatchObject({ situacao: "ligado", previstoCentavos: 455 });
    await encerrarPelaMesa(loja, codigo, a.segredo);
    await encerrarPelaMesa(loja, codigo, b.segredo);
    await enviar(pedidoId);
    // O banco gravou o dono e o desconto de cada item do celular ligado, com a versão; nada nos outros.
    expect(await donos(pedidoId)).toEqual([
      { item: pa.itemId, conta_id: ana.contaId, desconto_pb: 1000, versao: true },
      { item: ca.itemId, conta_id: ana.contaId, desconto_pb: 0, versao: true },
    ]);
    expect((await sql<{ item: number; c: number }>`SELECT pedido_item_id AS item, desconto_centavos AS c FROM clube_mesa_descontos(${pedidoId})`.execute(app)).rows).toEqual([{ item: pa.itemId, c: 455 }]);
    const c = await calcularConta(app, pedidoId);
    expect(c).toMatchObject({ itensCentavos: 4550 + 700 + 4550 + 1000, clubeDaMesaCentavos: 455, totalCentavos: 10800 - 455 });
    expect(c.desconto).toMatchObject({ tipo: "valor", centavos: 455, motivo: MOTIVO_DO_CLUBE_NA_MESA, autorizadoPor: "Clube E-MOTION" });
    expect(c.linhas.find((l) => l.itemId === pa.itemId)?.clubeDescontoCentavos).toBe(455);
    expect(c.linhas.filter((l) => l.clubeDescontoCentavos).map((l) => l.itemId)).toEqual([pa.itemId]);
    expect(c.linhas.find((l) => l.itemId === pb.itemId)?.clubeDescontoCentavos).toBeUndefined();
    // O celular: a Ana vê o desconto no prato dela e o total dela; a Bia, nada.
    const va = await verMesaPublica(loja, codigo, a.segredo, ana.segredo);
    expect(va.naCozinha.filter((i) => i.meu).map((i) => i.clubeCentavos)).toEqual([455, 0]);
    expect(va.meuTotalCentavos).toBe(4550 - 455 + 700);
    const vb = await verMesaPublica(loja, codigo, b.segredo, null);
    expect(vb.meuTotalCentavos).toBe(4550);
    expect(JSON.stringify(vb.naCozinha.filter((i) => !i.meu))).not.toContain("clubeCentavos");
    // A divisão por cliente: o desconto do Clube fica no item da Ana (não se reparte com a Bia).
    expect(c.pagadores.map((p) => [p.pagador, p.totalCentavos])).toEqual(
      expect.arrayContaining([
        ["Ana", 4550 - 455 + 700],
        ["Bia", 4550],
      ]),
    );
    // Dividir o prato da Ana em partes iguais com a Bia: as duas pagam a metade do prato COM o desconto.
    await dividirConta(app, caixa, { pedidoId, regras: [{ itemId: pa.itemId, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    const d = await calcularConta(app, pedidoId);
    const parte = (q: string) => d.pagadores.find((p) => p.pagador === q)!.totalCentavos;
    expect(parte("Ana") + parte("Bia")).toBe(Math.ceil(4095 / 2) + Math.floor(4095 / 2) + 700 + 4550);
    expect(d.pagadores.reduce((t, p) => t + p.totalCentavos, 0)).toBe(d.totalCentavos);
    // Por valor: as partes somam o prato sem o desconto (o que o caixa vê) e repartem o prato com o desconto.
    await dividirConta(app, caixa, { pedidoId, regras: [{ itemId: pa.itemId, modo: "valor", pagadores: ["Ana", "Bia"], pesos: [3550, 1000] }], chave: ch() });
    const v = await calcularConta(app, pedidoId);
    expect(v.divisaoParaRevisar).toBe(false);
    expect(v.pagadores.reduce((t, p) => t + p.totalCentavos, 0)).toBe(v.totalCentavos);
    expect(at.itemId).toBeGreaterThan(0);
  });

  it("o teto da versão por membro na comanda (todas as rodadas); fora do horário, o item vai sem desconto mas continua do membro", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[1]!, { servico: 0 });
    await salvarRegrasDoClube(db, socio, { ...REGRAS, tetoDescontoCentavos: 600 });
    try {
      const ana = await membro();
      const a = await celular(codigo, "Ana", ana);
      await marcar(codigo, a, prato); // 455
      await enviar(pedidoId);
      await marcar(codigo, a, prato); // mais 455, o teto 600
      await enviar(pedidoId);
      const d = (await sql<{ c: number }>`SELECT desconto_centavos AS c FROM clube_mesa_descontos(${pedidoId}) ORDER BY pedido_item_id`.execute(app)).rows.map((x) => x.c);
      expect(d.reduce((t, x) => t + x, 0)).toBe(600);
      expect((await calcularConta(app, pedidoId)).clubeDaMesaCentavos).toBe(600);
      // Fora do horário do desconto (hoje sem desconto): o item é do membro, sem desconto.
      const dia = (await sql<{ d: number }>`SELECT extract(isodow FROM now() AT TIME ZONE coalesce((SELECT fuso_horario FROM unidade WHERE id = ${atendente.unidadeId}), 'America/Sao_Paulo'))::int AS d`.execute(db)).rows[0]!.d;
      await salvarRegrasDoClube(db, socio, { ...REGRAS, horarios: TODO_DIA.map((h) => (h.dia === dia ? { ...h, modo: "sem_desconto" } : h)) });
      const s3 = await marcar(codigo, a, suco);
      expect((await verMesaPublica(loja, codigo, a.segredo, ana.segredo)).clube).toMatchObject({ situacao: "ligado", aviso: "O desconto do Clube não vale hoje.", previstoCentavos: 0 });
      await enviar(pedidoId);
      expect((await donos(pedidoId)).find((x) => x.item === s3.itemId)).toMatchObject({ conta_id: ana.contaId, desconto_pb: 0 });
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
  });

  it("o desconto do caixa não soma: o menor (ou igual) é recusado; o maior substitui o do Clube; tirar devolve o do Clube", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[2]!, { servico: 0 });
    const ana = await membro();
    const a = await celular(codigo, "Ana", ana);
    await marcar(codigo, a, prato, 2); // 910 de desconto
    await lancarItem(app, atendente, { pedidoId, produtoId: cafe, quantidade: 1 });
    await enviar(pedidoId);
    expect((await calcularConta(app, pedidoId)).clubeDaMesaCentavos).toBe(910);
    expect((await erroDe(aplicarDesconto(app, caixa, { pedidoId, tipo: "valor", valorCentavos: 500, motivo: "Cliente da casa", autorizacao: sup, chave: ch() }))).message).toBe(clubeDaMesaEhMaior(910));
    expect((await erroDe(aplicarDesconto(app, caixa, { pedidoId, tipo: "valor", valorCentavos: 910, motivo: "Cliente da casa", autorizacao: sup, chave: ch() }))).message).toBe(clubeDaMesaEhMaior(910));
    // 15% da conta (9800) = 1470: maior, substitui.
    await aplicarDesconto(app, caixa, { pedidoId, tipo: "porcento", porcento: 15, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    const c = await calcularConta(app, pedidoId);
    expect(c).toMatchObject({ clubeDaMesaCentavos: 0, desconto: { tipo: "porcento", centavos: 1470 } });
    expect(c.linhas.some((l) => l.clubeDescontoCentavos)).toBe(false);
    // Tirar o desconto do caixa: o do Clube volta.
    await aplicarDesconto(app, caixa, { pedidoId, tipo: "nenhum", motivo: "Engano no desconto", autorizacao: sup, chave: ch() });
    expect((await calcularConta(app, pedidoId)).clubeDaMesaCentavos).toBe(910);
  });

  it("saiu do Clube antes do envio: os itens vão sem dono e sem desconto", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[3]!);
    const ana = await membro();
    const a = await celular(codigo, "Ana", ana);
    await marcar(codigo, a, prato);
    // Pelo caminho da loja (o que a pessoa faz em "Sua conta").
    await sairDoClube(loja, ana.segredo, { confirmar: true });
    await enviar(pedidoId);
    expect(await donos(pedidoId)).toEqual([]);
    expect((await calcularConta(app, pedidoId)).clubeDaMesaCentavos).toBe(0);
  });
});

describe("os pontos no Pago do caixa (por conta, pelos itens de cada um)", () => {
  it("só o membro, pelos itens dele, uma vez; reaberta sai (compensatório); paga de novo, entra de novo; sem a taxa de serviço", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[0]!, { servico: 10 });
    const ana = await membro();
    const a = await celular(codigo, "Ana", ana);
    const b = await celular(codigo, "Bia");
    await marcar(codigo, a, prato);
    await marcar(codigo, a, cafe);
    await marcar(codigo, b, prato);
    await enviar(pedidoId);
    const c = await calcularConta(app, pedidoId);
    expect(c).toMatchObject({ itensCentavos: 9800, desconto: { centavos: 455 }, servicoCentavos: 935 });
    await pagarTudo(pedidoId);
    // A base: 9345 (sem o serviço); a Ana fica com a parte dos itens dela (4795) = 47 pontos. A Bia não é do Clube.
    expect((await extrato(ana.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 47]]);
    // Só o caixa marca Pago: nada do Clube da mesa cria pagamento.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
    const pg = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    await estornarPagamento(app, caixa, { pagamentoId: pg, motivo: "Errado", autorizacao: sup });
    expect((await extrato(ana.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 47], ["estorno", -47]]);
    await pagarTudo(pedidoId);
    expect((await extrato(ana.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 47], ["estorno", -47], ["ganho", 47]]);
    expect(await saldo(ana.contaId)).toBe(47);
  });

  it("dois membros pelo celular e um pelo código na mesma comanda (H185): cada celular pelos seus itens; o do código (atendente) nada", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[1]!, { servico: 0 });
    const [ana, bruna, carla] = [await membro(), await membro(), await membro()];
    const a = await celular(codigo, "Ana", ana);
    const b = await celular(codigo, "Bruna", bruna);
    const d = await celular(codigo, "Dani");
    await identificarNaComanda(app, atendente, { pedidoId, codigo: (await codigoDoClubeParaComanda(loja, carla.segredo, {})).codigo });
    await marcar(codigo, a, prato); // 4550 - 455 = 4095 -> 40
    await marcar(codigo, b, suco, 3); // 3000 - 300 = 2700 -> 27
    await marcar(codigo, d, prato); // 4550 (da Carla, pelo código)
    await lancarItem(app, atendente, { pedidoId, produtoId: cafe, quantidade: 1 }); // 700 (da Carla)
    await enviar(pedidoId);
    expect((await calcularConta(app, pedidoId)).clubeDaMesaCentavos).toBe(755);
    await pagarTudo(pedidoId);
    expect((await extrato(ana.contaId)).map((x) => x.pontos)).toEqual([40]);
    expect((await extrato(bruna.contaId)).map((x) => x.pontos)).toEqual([27]);
    // O pedido com o atendente (o código) serve só para o alerta e a cortesia (0111): a Carla não ganha pontos.
    expect(await extrato(carla.contaId)).toEqual([]);
    // O ganho forjado (outra conta, outro número, repetido) é recusado pelo banco.
    const ev = (await sql<{ id: number }>`SELECT max(id) AS id FROM pedido_conta_evento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    for (const [conta, pts] of [
      [ana.contaId, 41],
      [ana.contaId, 40],
      [(await membro()).contaId, 10],
    ] as const) {
      const e = await erroDe(
        sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, conta_evento_id, versao_id, expira_em, por)
          VALUES (${conta}, 'ganho', ${pts}, ${ev}, (SELECT clube_versao_vigente()), 'infinity', ${caixa.usuarioId})`.execute(db),
      );
      expect(e.message).toMatch(/não confere|duplicate key|unique/);
    }
  });
});

describe("o registro dos sócios (Comandas do Clube e a ficha) com as comandas pelo QR da mesa", () => {
  it("cada celular ligado é uma linha: a hora, a mesa, o celular, o desconto do Clube e o do caixa, o valor pago, a troca e os pontos (ou o limite do dia, ou tirado)", async () => {
    // A Lia com alergia: o registro dos sócios nunca a mostra (conferido no fim).
    const [ana, lia] = [await membro(), await membro({ alergenicos: ["amendoim"], outra: true })];
    await darPontos(ana.contaId, 100);
    const linkDe = async (contaId: number, pedidoId: number) =>
      (await sql<{ id: number }>`SELECT id FROM mesa_sessao_clube WHERE conta_id = ${contaId} AND pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    // Ana: o prato com o desconto do Clube e a troca de um suco; paga.
    const m1 = await mesaAberta(MESAS[0]!, { servico: 0 });
    const a = await celular(m1.codigo, "Ana", ana);
    await marcar(m1.codigo, a, prato);
    await trocarPontosPelaMesa(loja, m1.codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() });
    await enviar(m1.pedidoId);
    await pagarTudo(m1.pedidoId);
    // Lia: duas comandas com pontos (na segunda o caixa dá 15%, maior que o do Clube, e vale no lugar dele), a 3ª sem pontos, e
    // uma 4ª de onde o atendente tirou o celular sem nada ter ido para a cozinha (o engano).
    const m2 = await mesaAberta(MESAS[1]!, { servico: 0 });
    const l2 = await celular(m2.codigo, "Lia", lia);
    await marcar(m2.codigo, l2, prato);
    await enviar(m2.pedidoId);
    const m3 = await mesaAberta(MESAS[2]!, { servico: 0 });
    const l3 = await celular(m3.codigo, "Lia", lia);
    await marcar(m3.codigo, l3, prato, 2);
    await enviar(m3.pedidoId);
    await aplicarDesconto(app, caixa, { pedidoId: m3.pedidoId, tipo: "porcento", porcento: 15, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    await pagarTudo(m3.pedidoId);
    const m5 = await mesaAberta(MESAS[4]!, { servico: 0 });
    await celular(m5.codigo, "Lia", lia);
    const sessao = (await sql<{ id: number }>`SELECT sessao_id AS id FROM mesa_sessao_clube WHERE conta_id = ${lia.contaId} AND pedido_id = ${m5.pedidoId}`.execute(db)).rows[0]!.id;
    await cuidarDoCelular(app, atendente, "removida", { pedidoId: m5.pedidoId, sessaoId: sessao });
    const m4 = await mesaAberta(MESAS[3]!, { servico: 0 });
    const l4 = await celular(m4.codigo, "Lia", lia);
    await marcar(m4.codigo, l4, suco);
    await enviar(m4.pedidoId);
    const r = await comandasDoClube(app, socio, {});
    const linha = (chave: string) => r.comandas.find((x) => x.chave === chave)!;
    const doAna = linha(`mesa-${await linkDe(ana.contaId, m1.pedidoId)}`);
    expect(doAna).toMatchObject({
      origem: "mesa",
      onde: expect.stringMatching(/^Mesa 7/),
      pedidoId: m1.pedidoId,
      contaId: ana.contaId,
      celular: "Ana",
      porQuem: PELO_CELULAR_DA_MESA,
      porUsuarioId: null,
      ganhaPontos: true,
      descontoDoClubeCentavos: 455,
      desconto: null,
      descontoDeFuncionario: false,
      premios: 1,
      pontosTrocados: 40,
      valorPagoCentavos: 4095,
      situacaoDosPontos: "recebidos",
      pontos: 40,
    });
    expect(doAna.identificadaEm).toBe(
      (await sql<{ em: Date }>`SELECT em FROM mesa_sessao_clube WHERE id = ${await linkDe(ana.contaId, m1.pedidoId)}`.execute(db)).rows[0]!.em.toISOString(),
    );
    expect(linha(`mesa-${await linkDe(lia.contaId, m2.pedidoId)}`)).toMatchObject({ ganhaPontos: true, descontoDoClubeCentavos: 455, valorPagoCentavos: null, situacaoDosPontos: "a_definir" });
    expect(linha(`mesa-${await linkDe(lia.contaId, m3.pedidoId)}`)).toMatchObject({ ganhaPontos: true, descontoDoClubeCentavos: 0, desconto: "15% na conta", valorPagoCentavos: 7735, situacaoDosPontos: "recebidos", pontos: 77 });
    const tirada = linha(`mesa-${await linkDe(lia.contaId, m5.pedidoId)}`);
    expect(tirada).toMatchObject({ situacaoDosPontos: "tirado", tiradaPor: expect.any(String), tiradaEm: expect.any(String) });
    const semPontos = linha(`mesa-${await linkDe(lia.contaId, m4.pedidoId)}`);
    expect(semPontos).toMatchObject({ ganhaPontos: false, situacaoDosPontos: "limite_do_dia" });
    expect(textoDosPontosDaComanda(semPontos)).toBe("Sem pontos: passou do limite do dia (2 comandas)");
    // A ficha do membro: a aba "Comandas" com as mesmas linhas.
    const ficha = await fichaDoMembro(app, socio, { contaId: lia.contaId });
    const esperadas = (await Promise.all([m2, m3, m4, m5].map(async (m) => `mesa-${await linkDe(lia.contaId, m.pedidoId)}`))).sort();
    expect(ficha.registroDeComandas.filter((x) => x.origem === "mesa").map((x) => x.chave).sort()).toEqual(esperadas);
    // O filtro "Quem digitou" (uma pessoa da equipe) não traz os celulares.
    expect((await comandasDoClube(app, socio, { porUsuarioId: atendente.usuarioId })).comandas.some((x) => x.origem === "mesa")).toBe(false);
    // Nada de CPF, e-mail, telefone, endereço, nascimento ou alergia. Nunca procurando texto na lista inteira: ela traz as comandas
    // do dia de TODOS os arquivos de teste, com nomes de sufixo aleatório que às vezes formam "cpf" (o mesmo caso do PR 447).
    // (1) A forma: cada linha (de qualquer arquivo) com as mesmas chaves da linha da Ana, e nenhuma delas de cadastro ou alergia.
    const chavesDaLinha = Object.keys(doAna).sort();
    expect(chavesDaLinha.filter((k) => /cpf|e-?mail|telefone|nascimento|cep|endereco|alerg/i.test(k))).toEqual([]);
    for (const x of r.comandas) expect(Object.keys(x).sort(), x.chave).toEqual(chavesDaLinha);
    // (2) Os dados únicos plantados na Ana e na Lia: nenhum em nenhum valor da lista; nada com cara de e-mail ou de CPF (a conta,
    //     contaId, é a única chave "pessoal" que a tela interna mostra de propósito).
    const plantados = [ana, lia].flatMap((x) => [x.cpf, x.email, x.telefone, x.complemento]).concat(ana.nascimento);
    expect(dadosPessoaisNaResposta(r, { contem: plantados, chavesPermitidas: ["contaId"] })).toEqual([]);
    // (3) Nas linhas deste teste (só nelas: os nomes são os que ele criou), nem a alergia da Lia nem palavra do cadastro.
    const minhas = r.comandas.filter((x) => x.contaId === ana.contaId || x.contaId === lia.contaId);
    expect(minhas).toHaveLength(5);
    expect(JSON.stringify(minhas)).not.toMatch(/amendoim|alergi|cpf|@exemplo|nascimento|telefone/i);
  });
});

describe("o teto de 2 comandas por dia com pontos (H109), também pelo celular da mesa", () => {
  it("rajada: a mesma conta em 4 mesas, os 4 primeiros envios ao mesmo tempo, três voltas: exatamente 2 com pontos, nenhum recusado, nenhum 40P01", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const m = await membro();
      const mesas = await Promise.all(MESAS.slice(0, 4).map((x) => mesaAberta(x)));
      const cels = [];
      for (const x of mesas) {
        const c = await celular(x.codigo, "Ana", m);
        await marcar(x.codigo, c, prato);
        cels.push(c);
      }
      // Ligar não decide nada (B3).
      expect((await ligacoes(m.contaId)).map((x) => x.ganha_pontos)).toEqual([null, null, null, null]);
      const rodadas = await Promise.all(mesas.map((x) => rodadaAberta(x.pedidoId)));
      const r = await Promise.allSettled(mesas.map((x, i) => enviarRodada(i % 2 ? outroApp : app, atendente, { pedidoId: x.pedidoId, rodadaId: rodadas[i]! })));
      expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
      expect((await ligacoes(m.contaId)).filter((x) => x.ganha_pontos === true)).toHaveLength(2);
      // Os sócios: um alerta por comanda sem pontos (do envio).
      const avisos = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'clube_comanda_sem_pontos' AND (dados ->> 'contaId')::int = ${m.contaId}`.execute(db);
      expect(avisos.rows[0]!.n).toBe(2);
      // A que ficou sem pontos: o celular diz; o desconto vale; paga, não dá pontos.
      const semPontos = (await ligacoes(m.contaId)).find((x) => x.ganha_pontos === false)!.pedido_id;
      const i = mesas.findIndex((x) => x.pedidoId === semPontos);
      expect((await verMesaPublica(loja, mesas[i]!.codigo, cels[i]!.segredo, m.segredo)).clube).toMatchObject({ situacao: "ligado", ganhaPontos: false });
      expect((await calcularConta(app, semPontos)).clubeDaMesaCentavos).toBe(455);
      await pagarTudo(semPontos);
      expect(await extrato(m.contaId)).toEqual([]);
    }
  });

  it("B3: ligar sem pedir nada e a comanda desistida não gastam a vez; o 2º envio da mesma comanda não decide de novo", async () => {
    const m = await membro();
    const [x1, x2, x3] = await Promise.all(MESAS.slice(0, 3).map((x) => mesaAberta(x)));
    // Liga nas três, mas só pede na 1ª; a 2ª desiste sem nada ir para a cozinha.
    const c1 = await celular(x1!.codigo, "Ana", m);
    const c2 = await celular(x2!.codigo, "Ana", m);
    await celular(x3!.codigo, "Ana", m);
    await marcar(x2!.codigo, c2, prato);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${x2!.pedidoId}, 'cancelado', ${socio.usuarioId})`.execute(db);
    await marcar(x1!.codigo, c1, prato);
    await enviar(x1!.pedidoId);
    await marcar(x1!.codigo, c1, suco);
    await enviar(x1!.pedidoId);
    expect(await ligacoes(m.contaId)).toEqual([
      { pedido_id: x1!.pedidoId, ganha_pontos: true },
      { pedido_id: x2!.pedidoId, ganha_pontos: null },
      { pedido_id: x3!.pedidoId, ganha_pontos: null },
    ]);
    // Ainda sobra uma vez no dia: uma 4ª comanda, com envio, ganha pontos.
    const x4 = await mesaAberta(MESAS[3]!);
    const c4 = await celular(x4.codigo, "Ana", m);
    await marcar(x4.codigo, c4, prato);
    await enviar(x4.pedidoId);
    expect((await ligacoes(m.contaId)).find((x) => x.pedido_id === x4.pedidoId)!.ganha_pontos).toBe(true);
  });

  it("o código do atendente não gasta a vez; os celulares contam; disputa de código e envios da mesma conta sem 40P01", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const m = await membro();
      const balcoes = [];
      for (let i = 0; i < 2; i++) {
        const id = (await abrirPedido(app, atendente, { tipo: "balcao" })).pedidoId;
        criadas.push(id);
        balcoes.push(id);
      }
      const mesas = await Promise.all(MESAS.slice(0, 3).map((x) => mesaAberta(x)));
      for (const x of mesas) await marcar(x.codigo, await celular(x.codigo, "Ana", m), prato);
      const rodadas = await Promise.all(mesas.map((x) => rodadaAberta(x.pedidoId)));
      const codigos = [];
      for (let i = 0; i < 2; i++) codigos.push((await codigoDoClubeParaComanda(loja, m.segredo, {})).codigo);
      const r = await Promise.allSettled([
        identificarNaComanda(app, atendente, { pedidoId: balcoes[0]!, codigo: codigos[0]! }),
        enviarRodada(app, atendente, { pedidoId: mesas[0]!.pedidoId, rodadaId: rodadas[0]! }),
        identificarNaComanda(outroApp, supervisor, { pedidoId: balcoes[1]!, codigo: codigos[1]! }),
        enviarRodada(outroApp, atendente, { pedidoId: mesas[1]!.pedidoId, rodadaId: rodadas[1]! }),
        enviarRodada(app, atendente, { pedidoId: mesas[2]!.pedidoId, rodadaId: rodadas[2]! }),
      ]);
      expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_clube WHERE conta_id = ${m.contaId} AND ganha_pontos`.execute(db)).rows[0]!.n).toBe(0);
      expect((await ligacoes(m.contaId)).filter((x) => x.ganha_pontos === true)).toHaveLength(2);
    }
  });

  it("a marca de pontos é do banco, não de quem grava (revisão do PR 419): pedido_clube e o celular da mesa; um membro de pé por comanda em pedido_clube", async () => {
    const m = await membro();
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    const balcao = async () => {
      const id = (await abrirPedido(app, atendente, { tipo: "balcao" })).pedidoId;
      criadas.push(id);
      return id;
    };
    const marca = async (pedidoId: number) =>
      (await sql<{ g: boolean }>`SELECT ganha_pontos AS g FROM pedido_clube WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.g;
    // O atendente nunca ganha pontos, mesmo que quem grava mande "true" (o superusuário, só no banco de teste).
    const p1 = await balcao();
    const cod = await codigoDoClubeParaComanda(loja, m.segredo, {});
    await sql`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos)
      SELECT ${p1}, ${m.contaId}, c.id, ${atendente.usuarioId}, 'atendente', true FROM clube_codigo_comanda c WHERE c.resumo = ${resumoDoCodigoDoClube(cod.codigo)}`.execute(db);
    expect(await marca(p1)).toBe(false);
    // Pelo app: o teto do dia decide (as 2 primeiras sim, mesmo mandando "false"; a 3ª não, mesmo mandando "true").
    const marcas = [];
    for (const enviado of [false, false, true]) {
      const p = await balcao();
      await sql`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos) VALUES (${p}, ${m.contaId}, NULL, ${sistema}, 'app', ${enviado})`.execute(db);
      marcas.push(await marca(p));
    }
    expect(marcas).toEqual([true, true, false]);
    // O celular da mesa da mesma conta: o teto já está cheio; no primeiro envio o banco decide "sem pontos".
    const { codigo, pedidoId } = await mesaAberta(MESAS[3]!);
    const c = await celular(codigo, "Ana", m);
    expect(await ligacoes(m.contaId)).toEqual([{ pedido_id: pedidoId, ganha_pontos: null }]);
    await marcar(codigo, c, prato);
    await enviar(pedidoId);
    expect(await ligacoes(m.contaId)).toEqual([{ pedido_id: pedidoId, ganha_pontos: false }]);
    // Um membro de pé por comanda em pedido_clube: o segundo é recusado pelo banco (clube_comanda_ativa pega a última linha).
    const e = await erroDe(sql`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos) VALUES (${p1}, ${(await membro()).contaId}, NULL, ${sistema}, 'app', true)`.execute(db));
    expect(e.message).toMatch(/já tem um membro do Clube identificado/);
  });

  it("B4 (H176, H188): numa comanda com celular do Clube, os itens que não são de celular do Clube não dão pontos a ninguém (nem ao membro da comanda pelo app)", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[4]!, { servico: 0 });
    const [ana, dora] = [await membro(), await membro()];
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO pedido_clube (pedido_id, conta_id, codigo_id, por, origem, ganha_pontos) VALUES (${pedidoId}, ${dora.contaId}, NULL, ${sistema}, 'app', false)`.execute(db);
    const a = await celular(codigo, "Ana", ana);
    await marcar(codigo, a, prato); // 4095 com o desconto -> 40
    await lancarItem(app, atendente, { pedidoId, produtoId: prato, quantidade: 1 }); // 4550, da Dora (o membro da comanda)
    await enviar(pedidoId);
    await pagarTudo(pedidoId);
    expect((await extrato(ana.contaId)).map((x) => x.pontos)).toEqual([40]);
    expect(await extrato(dora.contaId)).toEqual([]);
  });
});

describe("a troca de pontos por prêmio pelo app na mesa", () => {
  it("os pontos saem na hora; a mesma chave troca uma vez; tirar antes da cozinha devolve; RC-01 uma baixa; o prêmio fora dos pontos da conta", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[0]!, { servico: 0 });
    const ana = await membro();
    await darPontos(ana.contaId, 100);
    const a = await celular(codigo, "Ana", ana);
    const v = await verMesaPublica(loja, codigo, a.segredo, ana.segredo);
    expect(v.clube).toMatchObject({ situacao: "ligado", pontosParaTrocar: 100, premios: expect.arrayContaining([{ premioId: premioSuco, nome: expect.any(String), pontos: 40, alcanca: true }]) });
    const chave = ch();
    expect(await trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave })).toEqual({ trocou: true, pontos: 40 });
    expect(await trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave })).toEqual({ trocou: false, pontos: 40 });
    expect(await saldo(ana.contaId)).toBe(60);
    const item = (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows;
    expect(item).toHaveLength(1);
    expect((await verMesaPublica(loja, codigo, a.segredo, ana.segredo)).naComanda.find((i) => i.id === item[0]!.id)).toMatchObject({ meu: true, premio: true });
    // O prêmio é 1 unidade: mudar a quantidade é recusado; tirar antes da cozinha devolve os pontos (uma vez).
    expect((await erroDe(mudarPelaMesa(loja, codigo, a.segredo, { itemId: item[0]!.id, quantidade: 2 }))).message).toMatch(/prêmio|1 unidade/i);
    await tirarPelaMesa(loja, codigo, a.segredo, { itemId: item[0]!.id });
    expect(await saldo(ana.contaId)).toBe(100);
    // Troca de novo, com um prato: envia (uma baixa, um ticket por tipo) e paga.
    await trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() });
    await marcar(codigo, a, prato);
    const antes = await baixas(pedidoId);
    const r1 = await enviar(pedidoId);
    expect(await baixas(pedidoId)).toBe(antes + 1);
    const t = await tickets(pedidoId);
    // O reenvio da mesma rodada não baixa nem cria ticket de novo.
    await enviarRodada(app, atendente, { pedidoId, rodadaId: r1.rodadaId });
    expect([await baixas(pedidoId), await tickets(pedidoId)]).toEqual([antes + 1, t]);
    const c = await calcularConta(app, pedidoId);
    // O prêmio (1000) e o desconto do Clube no prato (455): os dois como desconto; o suco do prêmio sem desconto do Clube.
    expect(c).toMatchObject({ itensCentavos: 5550, clubeDaMesaCentavos: 455, desconto: { centavos: 1455 }, totalCentavos: 4095 });
    await pagarTudo(pedidoId);
    // Os pontos da conta: o prato com o desconto (4095), sem o prêmio.
    expect((await extrato(ana.contaId)).filter((x) => x.tipo === "ganho").map((x) => x.pontos)).toEqual([40]);
  });

  it("só a conta ligada e logada troca; a Bia (sem Clube) não; sem saldo, não; 3 prêmios por membro; com desconto do caixa, não", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[1]!, { servico: 0 });
    const ana = await membro();
    await darPontos(ana.contaId, 200);
    const a = await celular(codigo, "Ana", ana);
    const b = await celular(codigo, "Bia");
    const outra = await membro();
    expect((await erroDe(trocarPontosPelaMesa(loja, codigo, a.segredo, outra.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }))).message).toBe(CLUBE_NA_MESA_SO_SEU);
    expect((await erroDe(trocarPontosPelaMesa(loja, codigo, a.segredo, null, { premioId: premioSuco, pontosVistos: 40, chave: ch() }))).message).toBe(CLUBE_NA_MESA_SO_SEU);
    expect((await erroDe(trocarPontosPelaMesa(loja, codigo, b.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }))).message).toMatch(/Use o seu Clube/);
    expect((await erroDe(trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 41, chave: ch() }))).message).toMatch(/pede 40 pontos/);
    for (let i = 0; i < 3; i++) await trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() });
    expect((await erroDe(trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }))).message).toMatch(/3 prêmios/);
    expect(await saldo(ana.contaId)).toBe(80);
    // Nada ficou gravado da 4ª (o item e os pontos voltam com a transação).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(3);
    // Sem saldo.
    const pobre = await membro();
    const p = await celular(codigo, "Paula", pobre);
    expect((await erroDe(trocarPontosPelaMesa(loja, codigo, p.segredo, pobre.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }))).message).toMatch(/não dão/);
    // Com desconto do caixa na comanda (outra mesa): a troca não entra.
    const outraMesa = await mesaAberta(MESAS[2]!);
    const x = await celular(outraMesa.codigo, "Ana", (await membro()) as Conta);
    await darPontos(x.conta!.contaId, 50);
    await marcar(outraMesa.codigo, x, cafe);
    await enviar(outraMesa.pedidoId);
    await aplicarDesconto(app, caixa, { pedidoId: outraMesa.pedidoId, tipo: "porcento", porcento: 10, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    expect((await erroDe(trocarPontosPelaMesa(loja, outraMesa.codigo, x.segredo, x.conta!.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }))).message).toMatch(/desconto do caixa/);
    expect(await saldo(x.conta!.contaId)).toBe(50);
  });

  it("duas trocas da mesma conta ao mesmo tempo, em duas mesas, com saldo para uma: só uma entra; três voltas, nenhum 40P01", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const m = await membro();
      await darPontos(m.contaId, 50);
      const [x, y] = await Promise.all(MESAS.slice(0, 2).map((q) => mesaAberta(q)));
      // A mesma conta não fica em dois celulares da mesma comanda; em duas comandas, sim.
      const cx = await celular(x!.codigo, "Ana", m);
      const cy = await celular(y!.codigo, "Ana", m);
      const r = await Promise.allSettled([
        trocarPontosPelaMesa(loja, x!.codigo, cx.segredo, m.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }),
        trocarPontosPelaMesa(outraLoja, y!.codigo, cy.segredo, m.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }),
      ]);
      expect(r.filter((q) => q.status === "fulfilled")).toHaveLength(1);
      const recusa = r.find((q) => q.status === "rejected") as PromiseRejectedResult;
      expect(String(recusa.reason?.message)).toMatch(/não dão/);
      expect(String(recusa.reason?.code ?? "")).not.toBe("40P01");
      expect(await saldo(m.contaId)).toBe(10);
    }
  });
});

describe("as alergias por item (H32 a H34) na mesa", () => {
  it("titular por padrão; \"para outra pessoa\" só antes da cozinha; o alerta na comanda (gestão) e no ticket; nada nos itens de outro celular", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[0]!);
    const ana = await membro({ alergenicos: ["gluten"], outra: false });
    const a = await celular(codigo, "Ana", ana);
    const b = await celular(codigo, "Bia");
    const p1 = await marcar(codigo, a, prato);
    const s1 = await marcar(codigo, a, suco);
    const c1 = await marcar(codigo, a, cafe);
    const pb = await marcar(codigo, b, prato);
    expect((await verMesaPublica(loja, codigo, a.segredo, ana.segredo)).clube).toMatchObject({ temAlergias: true });
    await paraOutraPessoaPelaMesa(loja, codigo, a.segredo, ana.segredo, { itemId: s1.itemId });
    await paraOutraPessoaPelaMesa(loja, codigo, a.segredo, ana.segredo, { itemId: s1.itemId });
    // Item de outro celular: "não encontrado" (não diz nada dele).
    expect((await erroDe(paraOutraPessoaPelaMesa(loja, codigo, a.segredo, ana.segredo, { itemId: pb.itemId }))).codigo).toBe("nao_encontrado");
    expect((await verMesaPublica(loja, codigo, a.segredo, ana.segredo)).naComanda.find((i) => i.id === s1.itemId)).toMatchObject({ paraOutra: true });
    // O atendente vê o membro de cada celular (nome, alerta, os itens para outra pessoa); o caixa também; a cozinheira não.
    const vistos = await membrosDoClubeNaMesa(app, atendente, pedidoId);
    expect(vistos).toEqual([{ sessaoId: expect.any(Number), nome: "Ana", saiu: false, ganhaPontos: null, alerta: "ALERGIA: glúten", itensParaOutra: [s1.itemId], funcionario: false }]);
    expect(JSON.stringify(vistos)).not.toMatch(/@|cpf|telefone|Ana Mesa/);
    expect(await membrosDoClubeNaMesa(app, caixa, pedidoId)).toHaveLength(1);
    expect((await erroDe(membrosDoClubeNaMesa(app, cozinheira, pedidoId))).codigo).toBe("sem_permissao");
    // O atendente também marca, na conferência, um item do celular do membro.
    await marcarParaOutraPessoa(app, atendente, { pedidoId, itemId: c1.itemId });
    expect((await membrosDoClubeNaMesa(app, atendente, pedidoId))[0]!.itensParaOutra).toEqual([s1.itemId, c1.itemId]);
    // Depois de pedir para confirmar, o celular não muda mais (o atendente ainda pode, antes da cozinha).
    await encerrarPelaMesa(loja, codigo, a.segredo);
    expect((await erroDe(paraOutraPessoaPelaMesa(loja, codigo, a.segredo, ana.segredo, { itemId: p1.itemId }))).message).toBe(ENCERROU);
    await enviar(pedidoId);
    expect((await erroDe(marcarParaOutraPessoa(app, atendente, { pedidoId, itemId: p1.itemId }))).message).toMatch(/já foi para a cozinha/);
    // No ticket: o prato da Ana com o alerta; o suco e o café dela (para outra pessoa) sem; o prato da Bia sem.
    const alerta = Object.fromEntries(
      (await painelDaProducao(app, supervisor)).cartoes.filter((c) => c.pedidoId === pedidoId).flatMap((c) => c.itens.map((i) => [i.pedidoItemId, i.alerta])),
    );
    expect(alerta).toEqual({ [p1.itemId]: "ALERGIA: glúten", [s1.itemId]: null, [c1.itemId]: null, [pb.itemId]: null });
  });
});

describe("Segurança S8d (migração 0226): a sessão da conta de outro cliente não se encerra pela loja", () => {
  it("o prato da Ana (glúten) já na cozinha: encerrar a sessão dela (com a hora no passado) sem o segredo dela é recusado; o alerta continua", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[1]!);
    const ana = await membro({ alergenicos: ["gluten"], outra: false });
    const a = await celular(codigo, "Ana", ana);
    const p1 = await marcar(codigo, a, prato);
    await enviar(pedidoId);
    const alertaDoPrato = async () =>
      (await painelDaProducao(app, supervisor)).cartoes.filter((c) => c.pedidoId === pedidoId).flatMap((c) => c.itens).find((i) => i.pedidoItemId === p1.itemId)?.alerta;
    expect(await alertaDoPrato()).toBe("ALERGIA: glúten");
    const outra = await membro();
    const encerrar = sql`UPDATE cliente_sessao SET encerrada_em = now() - interval '1 day' WHERE conta_id = ${ana.contaId} AND encerrada_em IS NULL`;
    for (const segredo of [null, outra.segredo]) {
      const e = await erroDe(
        loja.transaction().execute(async (trx) => {
          if (segredo) await sql`SELECT set_config('erp.loja_sessao', ${segredo}, true)`.execute(trx);
          await encerrar.execute(trx);
        }),
      );
      expect(e.message).toMatch(/só encerra a sessão da conta do próprio cliente/);
      expect(e.code).toBe("42501");
    }
    expect(await alertaDoPrato()).toBe("ALERGIA: glúten");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_sessao WHERE conta_id = ${ana.contaId} AND encerrada_em IS NOT NULL`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("revisão do PR 419", () => {
  it("M1 (H27 na mesa): o convênio pago pela EMPRESA substitui o desconto do Clube mesmo menor (Clube R$ 9,10, convênio R$ 8,00); o pago pela pessoa entra no vale o maior", async () => {
    const dono = await atorDoCargo(db, "dono");
    const convenio = async (quemPaga: "empresa" | "pessoa", cracha: string) => {
      const c = await salvarConvenio(db, dono, {
        regras: {
          empresa: `Empresa Mesa ${s} ${++n}`,
          cnpj: null,
          contato: null,
          ativo: true,
          vigenciaInicio: "2026-01-01",
          vigenciaFim: null,
          desconto: { tipo: "valor", valorCentavos: 800 },
          categorias: null,
          dias: [0, 1, 2, 3, 4, 5, 6],
          horario: null,
          identificacao: "codigo",
          quemPaga,
          limite: null,
          canais: ["salao", "balcao", "retirada"],
          unidadesOnline: 1,
        },
      });
      await salvarPessoaDoConvenio(db, dono, { convenioId: c.id, nome: `Pessoa Mesa ${n}`, codigo: cracha });
      return c.id;
    };
    const comanda = async (mesa: string) => {
      const x = await mesaAberta(mesa, { servico: 0 });
      const a = await celular(x.codigo, "Ana", await membro());
      const item = await marcar(x.codigo, a, prato, 2); // 9100, Clube 10% = 910
      await enviar(x.pedidoId);
      expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(910);
      return { ...x, itemId: item.itemId };
    };
    // Pago pela pessoa: R$ 8,00 < R$ 9,10, fica o do Clube (vale o maior).
    const crachaDaPessoa = `CRP${s}${n}`;
    const daPessoa = await convenio("pessoa", crachaDaPessoa);
    const x1 = await comanda(MESAS[0]!);
    const e = await erroDe(aplicarConvenio(app, caixa, { pedidoId: x1.pedidoId, convenioId: daPessoa, identificacao: { codigo: crachaDaPessoa }, itens: [{ itemId: x1.itemId, quantidade: 1 }], chave: ch() }));
    expect(e.message).toMatch(/maior ou igual ao do convênio/);
    expect((await calcularConta(app, x1.pedidoId)).clubeDaMesaCentavos).toBe(910);
    // Pago pela empresa: substitui o do Clube, mesmo menor (H27); a fatura da empresa fica possível.
    const cracha = `CRE${s}${n}`;
    const daEmpresa = await convenio("empresa", cracha);
    const x2 = await comanda(MESAS[1]!);
    const c = await aplicarConvenio(app, caixa, { pedidoId: x2.pedidoId, convenioId: daEmpresa, identificacao: { codigo: cracha }, itens: [{ itemId: x2.itemId, quantidade: 1 }], chave: ch() });
    expect(c).toMatchObject({ clubeDaMesaCentavos: 0, desconto: { tipo: "convenio", centavos: 800 } });
    expect(c.desconto?.tipo === "convenio" && c.desconto.convenio.faturaDisponivelCentavos).toBeGreaterThan(0);
    expect(c.linhas.some((l) => l.clubeDescontoCentavos)).toBe(false);
  });

  it("M2: a conta ligada a alguém da equipe de turno não usa o Clube na mesa; fora do serviço, liga, os sócios são avisados e a linha diz conta de funcionário", async () => {
    const m = await membro();
    const login = `mesaclube.func.${s}.${++n}`;
    await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Func Mesa ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const func = await atorDoCargo(db, "atendente", login); // entra: uma sessão da equipe, de turno
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${m.contaId}, ${func.usuarioId})`.execute(trx);
    });
    const x = await mesaAberta(MESAS[2]!, { servico: 0 });
    const c = await celular(x.codigo, "Rui");
    expect((await erroDe(ligarClubePelaMesa(loja, x.codigo, c.segredo, m.segredo))).message).toBe(FUNCIONARIO_EM_SERVICO);
    expect(await ligacoes(m.contaId)).toEqual([]);
    // Saiu da gestão (fora do serviço): liga.
    await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${func.usuarioId} AND revogada_em IS NULL`.execute(db);
    expect(await ligarClubePelaMesa(loja, x.codigo, c.segredo, m.segredo)).toEqual({ ligado: true, ganhaPontos: null });
    const aviso = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'clube_mesa_funcionario' AND (dados ->> 'contaId')::int = ${m.contaId}`.execute(db);
    expect(aviso.rows[0]!.n).toBe(1);
    expect((await membrosDoClubeNaMesa(app, atendente, x.pedidoId))[0]).toMatchObject({ funcionario: true });
    const linha = (await comandasDoClube(app, socio, {})).comandas.find((y) => y.origem === "mesa" && y.contaId === m.contaId)!;
    expect(linha).toMatchObject({ contaDeFuncionario: true, pedidoId: x.pedidoId });
  });

  it("B5: a loja não grava direto o \"para outra pessoa\" de um item da mesa; a troca pede a sessão da conta no banco", async () => {
    const x = await mesaAberta(MESAS[3]!);
    const ana = await membro({ alergenicos: ["gluten"], outra: false });
    await darPontos(ana.contaId, 100);
    const a = await celular(x.codigo, "Ana", ana);
    const it1 = await marcar(x.codigo, a, prato);
    expect((await erroDe(sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (${it1.itemId}, 'outra')`.execute(loja))).message).toMatch(/só pela função do celular/);
    // Pela função, com a conta certa: entra; com a sessão de outra conta: recusado.
    const outra = await membro();
    expect((await erroDe(sql`SELECT clube_mesa_para_outra(${a.segredo}, ${outra.segredo}, ${it1.itemId})`.execute(loja))).message).toMatch(/não encontrado/);
    await paraOutraPessoaPelaMesa(loja, x.codigo, a.segredo, ana.segredo, { itemId: it1.itemId });
    // A troca direto na função com a sessão de outra conta: nada é gravado.
    const it2 = await marcar(x.codigo, a, suco);
    expect((await erroDe(sql`SELECT clube_mesa_trocar(${a.segredo}, ${outra.segredo}, ${it2.itemId}, ${premioSuco})`.execute(loja))).message).toMatch(/nada é gravado/);
    expect(await saldo(ana.contaId)).toBe(100);
  });

  it("B7: a conta sai do celular: o que ele marca depois não é do membro (o de antes fica); entrou de novo e tocou Usar: volta a valer", async () => {
    const x = await mesaAberta(MESAS[4]!, { servico: 0 });
    const ana = await membro();
    const a = await celular(x.codigo, "Ana", ana);
    const antes = await marcar(x.codigo, a, prato);
    await sairDaContaDoCliente(loja, ana.segredo);
    const depois = await marcar(x.codigo, a, suco);
    expect((await verMesaPublica(loja, x.codigo, a.segredo, null)).clube).toEqual({ situacao: "outra_conta" });
    await enviar(x.pedidoId);
    expect((await donos(x.pedidoId)).map((d) => d.item)).toEqual([antes.itemId]);
    // Entra de novo na conta: o celular pede o toque; tocou, o que marcar daqui em diante é dela de novo.
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email: ana.email }, enviadorSimulado);
    const r = await entrarComCodigo(loja, { email: ana.email, codigo: codigoDeTeste });
    if (!r.entrou) throw new Error("não entrou");
    expect((await verMesaPublica(loja, x.codigo, a.segredo, r.segredo)).clube).toEqual({ situacao: "pode_ligar" });
    await ligarClubePelaMesa(loja, x.codigo, a.segredo, r.segredo);
    expect((await verMesaPublica(loja, x.codigo, a.segredo, r.segredo)).clube).toMatchObject({ situacao: "ligado" });
    const outraVez = await marcar(x.codigo, a, cafe);
    await enviar(x.pedidoId);
    expect((await donos(x.pedidoId)).map((d) => d.item)).toEqual([antes.itemId, outraVez.itemId]);
    expect(depois.itemId).toBeGreaterThan(0);
  });

  it("BAIXO 1: o funcionário sai do turno, liga o Clube na mesa e volta ao serviço: o envio não dá o item a ele; nem quando é ele quem envia", async () => {
    const m = await membro();
    const login = `mesaclube.volta.${s}.${++n}`;
    await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Func Volta ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const primeira = await atorDoCargo(db, "atendente", login);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${m.contaId}, ${primeira.usuarioId})`.execute(trx);
    });
    const sair = () => sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${primeira.usuarioId} AND revogada_em IS NULL`.execute(db);
    // Sai do turno, liga e marca; volta ao serviço (entra de novo na gestão) antes do envio: o envio do colega não dá o item.
    await sair();
    const x = await mesaAberta(MESAS[3]!, { servico: 0 });
    const c = await celular(x.codigo, "Rui", m);
    await marcar(x.codigo, c, prato);
    expect((await verMesaPublica(loja, x.codigo, c.segredo, m.segredo)).clube).toMatchObject({ situacao: "ligado", previstoCentavos: 455 });
    const voltou = await atorDoCargo(db, "atendente", login);
    // Em serviço: nem a prévia.
    expect((await verMesaPublica(loja, x.codigo, c.segredo, m.segredo)).clube).toMatchObject({ situacao: "ligado", previstoCentavos: 0 });
    await enviar(x.pedidoId);
    expect(await donos(x.pedidoId)).toEqual([]);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos ?? 0).toBe(0);
    // Sai de novo e é ele quem envia a rodada seguinte (a sessão dele já caiu): também não.
    await sair();
    await marcar(x.codigo, c, prato);
    await enviarRodada(app, voltou, { pedidoId: x.pedidoId, rodadaId: await rodadaAberta(x.pedidoId) });
    expect(await donos(x.pedidoId)).toEqual([]);
    // Fora do serviço e enviado por um colega: o item é dele (o caminho normal continua).
    await marcar(x.codigo, c, prato);
    await enviar(x.pedidoId);
    expect((await donos(x.pedidoId)).map((d) => d.conta_id)).toEqual([m.contaId]);
  });

  it("BAIXO 2: direto, a loja só grava o \"para quem\" de itens de um pedido da loja online", async () => {
    const pedidoId = (await abrirPedido(app, atendente, { tipo: "balcao" })).pedidoId;
    criadas.push(pedidoId);
    const it1 = await lancarItem(app, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
    expect((await erroDe(sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (${it1.itemId}, 'outra')`.execute(loja))).message).toMatch(/fora da loja online/);
    expect((await sql`SELECT 1 FROM pedido_item_para_quem WHERE pedido_item_id = ${it1.itemId}`.execute(db)).rows).toEqual([]);
  });

  it("BAIXO 3: aumentar a quantidade depois de a conta sair do celular: o que foi aumentado fica sem dono (o desconto e os pontos só nas unidades de antes)", async () => {
    const x = await mesaAberta(MESAS[4]!, { servico: 0 });
    const ana = await membro();
    const a = await celular(x.codigo, "Ana", ana);
    const item = await marcar(x.codigo, a, prato); // 1 unidade, R$ 45,50
    await mudarPelaMesa(loja, x.codigo, a.segredo, { itemId: item.itemId, quantidade: 2, de: 1 }); // logado: as 2 são dela
    await sairDaContaDoCliente(loja, ana.segredo);
    await mudarPelaMesa(loja, x.codigo, a.segredo, { itemId: item.itemId, quantidade: 4, de: 2 });
    // Diminuir e aumentar de novo não devolve: a menor gravada vale.
    await mudarPelaMesa(loja, x.codigo, a.segredo, { itemId: item.itemId, quantidade: 1, de: 4 });
    await mudarPelaMesa(loja, x.codigo, a.segredo, { itemId: item.itemId, quantidade: 3, de: 1 });
    // Entrou de novo e tocou Usar: a prévia só na unidade de antes (1 de 3).
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email: ana.email }, enviadorSimulado);
    const r = await entrarComCodigo(loja, { email: ana.email, codigo: codigoDeTeste });
    if (!r.entrou) throw new Error("não entrou");
    await ligarClubePelaMesa(loja, x.codigo, a.segredo, r.segredo);
    expect((await verMesaPublica(loja, x.codigo, a.segredo, r.segredo)).clube).toMatchObject({ situacao: "ligado", previstoCentavos: 455 });
    await enviar(x.pedidoId);
    expect((await sql<{ q: number }>`SELECT quantidade AS q FROM pedido_item_clube WHERE pedido_item_id = ${item.itemId}`.execute(db)).rows).toEqual([{ q: 1 }]);
    expect((await calcularConta(app, x.pedidoId)).clubeDaMesaCentavos).toBe(455);
    // Os pontos: só a parte da unidade dela (4550 - 455 = 4095 de 13195 pagos: 40 pontos), não a comanda inteira.
    await pagarTudo(x.pedidoId);
    expect((await extrato(ana.contaId)).map((e) => e.pontos)).toEqual([40]);
  });

  it("H197: o limite do membro segue o item deixado para depois pelo atendente (duas vezes); a cópia não volta às unidades inteiras", async () => {
    const x = await mesaAberta(MESAS[4]!, { servico: 0 });
    const ana = await membro();
    const a = await celular(x.codigo, "Ana", ana);
    const item = await marcar(x.codigo, a, prato);
    const outro = await marcar(x.codigo, a, suco);
    await sairDaContaDoCliente(loja, ana.segredo);
    await mudarPelaMesa(loja, x.codigo, a.segredo, { itemId: item.itemId, quantidade: 3, de: 1 }); // 1 dela, 2 sem dono
    // O atendente manda só o suco; o prato fica para depois (a cópia na rodada seguinte, com as 3 unidades).
    await enviarRodada(app, atendente, { pedidoId: x.pedidoId, rodadaId: await rodadaAberta(x.pedidoId), itens: [outro.itemId] });
    const copia = async (de: number) => (await sql<{ id: number; q: number }>`SELECT id, quantidade AS q FROM pedido_item WHERE veio_de = ${de}`.execute(db)).rows[0]!;
    const c1 = await copia(item.itemId);
    expect(c1.q).toBe(3);
    // De novo para depois: manda só um café marcado agora (sem dono, a conta saiu).
    const cafe1 = await marcar(x.codigo, a, cafe);
    await enviarRodada(app, atendente, { pedidoId: x.pedidoId, rodadaId: await rodadaAberta(x.pedidoId), itens: [cafe1.itemId] });
    const c2 = await copia(c1.id);
    await enviar(x.pedidoId);
    expect((await sql<{ q: number }>`SELECT quantidade AS q FROM pedido_item_clube WHERE pedido_item_id = ${c2.id}`.execute(db)).rows).toEqual([{ q: 1 }]);
    expect((await sql<{ d: number }>`SELECT desconto_centavos AS d FROM clube_mesa_descontos(${x.pedidoId}) WHERE pedido_item_id = ${c2.id}`.execute(db)).rows).toEqual([{ d: 455 }]);
    expect((await donos(x.pedidoId)).map((d) => d.item)).toEqual([outro.itemId, c2.id]);
  });

  it("B8: o código do atendente e o celular da mesma conta na mesma comanda: os pontos e a troca aparecem só na linha do celular", async () => {
    const x = await mesaAberta(MESAS[0]!, { servico: 0 });
    const ana = await membro();
    await identificarNaComanda(app, atendente, { pedidoId: x.pedidoId, codigo: (await codigoDoClubeParaComanda(loja, ana.segredo, {})).codigo });
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, prato);
    await enviar(x.pedidoId);
    await pagarTudo(x.pedidoId);
    const minhas = (await comandasDoClube(app, socio, {})).comandas.filter((y) => y.pedidoId === x.pedidoId);
    expect(minhas.find((y) => y.origem === "mesa")).toMatchObject({ situacaoDosPontos: "recebidos", pontos: 40 });
    expect(minhas.find((y) => y.origem === "atendente")).toMatchObject({ situacaoDosPontos: "pelo_atendente", pontos: 0, pontosTrocados: 0 });
  });
});

describe("a nota fiscal: o desconto do Clube e o prêmio no item (contador, 25/12/2026; decisão 0048, H10)", () => {
  // O worker fiscal com o papel do servidor (erp_worker: não lê nada do Clube da mesa, só a função do desconto).
  let worker: Banco;
  beforeAll(() => {
    const u = new URL(urlDoBancoDeTeste());
    u.searchParams.set("options", "-c role=erp_worker");
    worker = criarBanco(u.href, 2);
  });
  afterAll(async () => {
    await worker.destroy();
  });
  const descontos = (n: { itens: { descontoCentavos: number }[] }) => n.itens.map((i) => i.descontoCentavos);

  it("o desconto do Clube só no prato da Ana (nada no café dela, nos itens da Bia nem no do atendente); a conta dividida fecha com a nota", async () => {
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const { codigo, pedidoId } = await mesaAberta(MESAS[2]!, { servico: 10 });
      const ana = await membro();
      const a = await celular(codigo, "Ana", ana);
      const b = await celular(codigo, "Bia");
      await marcar(codigo, a, prato);
      await marcar(codigo, a, cafe);
      const pb = await marcar(codigo, b, prato);
      await lancarItem(app, atendente, { pedidoId, produtoId: suco, quantidade: 1 });
      await enviar(pedidoId);
      // O prato da Bia dividido com a Ana: a nota não muda (é uma só), e as partes fecham com ela.
      await dividirConta(app, caixa, { pedidoId, regras: [{ itemId: pb.itemId, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
      const c = await calcularConta(app, pedidoId);
      for (const p of c.pagadores) await receberPagamento(app, caixa, { pedidoId, forma: "pix", valorCentavos: p.saldoCentavos, pagador: p.pagador, chave: ch() });
      const r = await notaEnviadaDoPedido(db, worker, pedidoId, socio.usuarioId);
      expect(r.situacao).toBe("autorizada");
      expect(r.nota.itens.map((i) => i.totalCentavos)).toEqual([4550, 700, 4550, 1000]);
      expect(descontos(r.nota)).toEqual([455, 0, 0, 0]);
      // Itens 10800, desconto 455, serviço 10% de 10345 = 1035 (à parte, não é desconto), total 11380.
      expect(r.nota).toMatchObject({ itensCentavos: 10800, descontoCentavos: 455, descontoForaDosItensCentavos: 0, servicoCentavos: 1035, totalCentavos: 11380 });
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
      expect(c.pagadores.reduce((t, p) => t + p.totalCentavos, 0)).toBe(r.nota.totalCentavos);
      expect(c.pagadores.reduce((t, p) => t + p.descontoCentavos, 0) + 455).toBe(r.nota.descontoCentavos);
    });
  });

  it("o prêmio trocado por pontos: desconto no item do prêmio (o valor dele inteiro); junto, o desconto do Clube no prato", async () => {
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const { codigo, pedidoId } = await mesaAberta(MESAS[3]!, { servico: 0 });
      const ana = await membro();
      await darPontos(ana.contaId, 100);
      const a = await celular(codigo, "Ana", ana);
      await trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() });
      await marcar(codigo, a, prato);
      await marcar(codigo, a, suco);
      await enviar(pedidoId);
      await pagarTudo(pedidoId);
      const r = await notaEnviadaDoPedido(db, worker, pedidoId, socio.usuarioId);
      expect(r.situacao).toBe("autorizada");
      // O suco do prêmio (1000, todo desconto), o prato (10%: 455) e o suco pago (10%: 100).
      expect(r.nota.itens.map((i) => i.totalCentavos)).toEqual([1000, 4550, 1000]);
      expect(descontos(r.nota)).toEqual([1000, 455, 100]);
      // Campo a campo: o suco em duas linhas (a do prêmio e a paga), cada uma com o desconto dela.
      expect(r.nota.itens.map((i) => [i.produtoId, i.quantidade, i.unitarioCentavos])).toEqual([[suco, 1, 1000], [prato, 1, 4550], [suco, 1, 1000]]);
      expect(r.nota).toMatchObject({ descontoCentavos: 1555, totalCentavos: 6550 - 1555 });
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
    });
  });
});

describe("os papéis: ninguém grava o Clube da mesa direto", () => {
  it("a gestão só lê; a loja só pelas funções; o gatilho do envio é a única porta do dono do item", async () => {
    for (const t of ["mesa_sessao_clube", "pedido_item_clube", "mesa_sessao_clube_acesso", "mesa_sessao_clube_pontos"]) {
      expect((await erroDe(sql`SELECT count(*) FROM ${sql.table(t)}`.execute(loja))).message).toMatch(negado);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)}`.execute(app)).rows[0]!.n).toBeGreaterThan(0);
    }
    expect((await erroDe(sql`INSERT INTO mesa_sessao_clube (sessao_id, pedido_id, conta_id) VALUES (1, 1, 1)`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`INSERT INTO mesa_sessao_clube_pontos (link_id, rodada_id, ganha_pontos) VALUES (1, 1, true)`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT clube_mesa_para_outra('x', 'y', 1)`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`INSERT INTO pedido_item_clube (pedido_item_id, link_id, conta_id, desconto_pb) VALUES (1, 1, 1, 0)`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT clube_mesa_ligar('x', 'y')`.execute(app))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT * FROM clube_mesa_membros(1)`.execute(loja))).message).toMatch(negado);
    // Nem o superusuário grava o dono do item fora do envio (o gatilho confere a marca do envio); nada muda nem se apaga.
    expect((await erroDe(sql`INSERT INTO pedido_item_clube (pedido_item_id, link_id, conta_id, desconto_pb) SELECT pedido_item_id, link_id, conta_id, 5000 FROM pedido_item_clube LIMIT 1`.execute(db))).message).toMatch(/só é gravado no envio/);
    expect((await erroDe(sql`UPDATE pedido_item_clube SET desconto_pb = 5000`.execute(db))).message).toMatch(/não pode|recusad|alterad/i);
    expect((await erroDe(sql`UPDATE mesa_sessao_clube SET conta_id = conta_id`.execute(db))).message).toMatch(/não pode|recusad|alterad/i);
    expect((await erroDe(sql`UPDATE mesa_sessao_clube_pontos SET ganha_pontos = true`.execute(db))).message).toMatch(/não pode|recusad|alterad/i);
  });
});

describe("revisão do PR 567, B1: o papel do totem não grava troca de pontos numa comanda (só no pedido do próprio totem)", () => {
  it("erp_totem gravando clube_resgate_item no item do membro ligado pelo app na mesa: recusado; nada muda na conta nem no saldo", async () => {
    const totemDb = await bancoDoTotem(db);
    try {
      const { codigo, pedidoId } = await mesaAberta(MESAS[1]!, { servico: 0 });
      const ana = await membro();
      await darPontos(ana.contaId, 100);
      const a = await celular(codigo, "Ana", ana);
      await marcar(codigo, a, suco);
      const item = (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND i.produto_id = ${suco}`.execute(db)).rows[0]!.id;
      const versao = (await sql<{ id: number }>`SELECT clube_premio_vigente(${premioSuco}) AS id`.execute(db)).rows[0]!.id;
      const antes = await saldo(ana.contaId);
      const r = await erroDe(
        sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) VALUES (${item}, ${pedidoId}, ${premioSuco}, ${versao}, 40, 1000)`.execute(totemDb),
      );
      expect(r.message).toMatch(/só grava troca de pontos no pedido do próprio totem/);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe(0);
      expect(await saldo(ana.contaId)).toBe(antes);
    } finally {
      await totemDb.destroy();
    }
  });
});

describe("a linha da troca só com a saída dos pontos na mesma transação (0146; revisão de segurança de 26/12/2026)", () => {
  const SEM_PONTOS = /sem a saída dos pontos na mesma transação/;
  const linhaDireta = (b: Banco, item: number, pedidoId: number, versao: number) =>
    sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) VALUES (${item}, ${pedidoId}, ${premioSuco}, ${versao}, 40, 1000)`.execute(b);
  const versaoDoSuco = async () => (await sql<{ id: number }>`SELECT clube_premio_vigente(${premioSuco}) AS id`.execute(db)).rows[0]!.id;
  const itemDoSuco = async (pedidoId: number) =>
    (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND i.produto_id = ${suco} AND i.removido_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id) ORDER BY i.id DESC LIMIT 1`.execute(db)).rows[0]!.id;
  const linhas = async (pedidoId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n;

  it("a sonda do revisor: a loja (erp_loja) grava direto a linha da troca no suco da Ana: recusado; no envio e no caixa, sem prêmio; o saldo fica 100", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[3]!, { servico: 0 });
    const ana = await membro();
    await darPontos(ana.contaId, 100);
    const a = await celular(codigo, "Ana", ana);
    await marcar(codigo, a, suco);
    const item = await itemDoSuco(pedidoId);
    const versao = await versaoDoSuco();
    // Direto, sem a transação: a conferência roda no fim do próprio comando.
    const e = await erroDe(linhaDireta(loja, item, pedidoId, versao));
    expect(e.message).toMatch(SEM_PONTOS);
    expect(e.code).toBe("23514");
    // Numa transação da loja: recusado no fim (COMMIT), nada fica; pedir a conferência na hora só a adianta.
    expect((await erroDe(loja.transaction().execute(async (trx) => linhaDireta(trx, item, pedidoId, versao)))).message).toMatch(SEM_PONTOS);
    expect(
      (
        await erroDe(
          loja.transaction().execute(async (trx) => {
            await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
            await linhaDireta(trx, item, pedidoId, versao);
            throw new Error("a linha passou com a conferência na hora");
          }),
        )
      ).message,
    ).toMatch(SEM_PONTOS);
    // Nem o dono do banco grava a linha sem os pontos (a regra é do banco, não do papel).
    expect((await erroDe(linhaDireta(db, item, pedidoId, versao))).message).toMatch(SEM_PONTOS);
    expect(await linhas(pedidoId)).toBe(0);
    expect(await saldo(ana.contaId)).toBe(100);
    await enviar(pedidoId);
    const c = await calcularConta(app, pedidoId);
    // O suco é pago (com os 10% do Clube na mesa): nenhum "Prêmio do Clube E-MOTION (pontos)".
    expect(c).toMatchObject({ itensCentavos: 1000, clubeDaMesaCentavos: 100, totalCentavos: 900 });
    expect(c.desconto?.motivo ?? "").not.toMatch(/Prêmio do Clube/);
    expect(await saldo(ana.contaId)).toBe(100);
  });

  it("o caminho certo continua (clube_mesa_trocar): a linha e os pontos juntos; tirar devolve uma vez; a linha direta no item devolvido ou num novo, não; reenvio não tira de novo", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[4]!, { servico: 0 });
    const ana = await membro();
    await darPontos(ana.contaId, 100);
    const a = await celular(codigo, "Ana", ana);
    expect(await trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() })).toEqual({ trocou: true, pontos: 40 });
    expect(await saldo(ana.contaId)).toBe(60);
    const trocado = (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    // Tirar antes da cozinha devolve os pontos UMA vez (tirar de novo não devolve de novo).
    await tirarPelaMesa(loja, codigo, a.segredo, { itemId: trocado });
    await tirarPelaMesa(loja, codigo, a.segredo, { itemId: trocado });
    expect(await saldo(ana.contaId)).toBe(100);
    expect((await extrato(ana.contaId)).filter((x) => x.pedido_item_id === trocado).map((x) => [x.tipo, x.pontos])).toEqual([["resgate", -40], ["resgate_desfeito", 40]]);
    const versao = await versaoDoSuco();
    // A linha direta de novo no item devolvido (já tem linha) e num suco novo da Ana (sem os pontos): recusadas.
    expect((await erroDe(linhaDireta(loja, trocado, pedidoId, versao))).message).toMatch(/duplicate key|duplicada|não confere/);
    await marcar(codigo, a, suco);
    const novo = await itemDoSuco(pedidoId);
    expect((await erroDe(linhaDireta(loja, novo, pedidoId, versao))).message).toMatch(SEM_PONTOS);
    expect(await saldo(ana.contaId)).toBe(100);
    // Troca de novo pelo caminho certo; envia; o reenvio da rodada não tira pontos nem cria linha.
    await trocarPontosPelaMesa(loja, codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() });
    const r = await enviar(pedidoId);
    await enviarRodada(app, atendente, { pedidoId, rodadaId: r.rodadaId });
    expect(await saldo(ana.contaId)).toBe(60);
    expect(await linhas(pedidoId)).toBe(2);
    expect((await extrato(ana.contaId)).filter((x) => x.tipo === "resgate").length).toBe(2);
    // A conta: o suco do prêmio (1000) de desconto, uma vez; o suco novo pago com os 10% do Clube.
    const c = await calcularConta(app, pedidoId);
    expect(c).toMatchObject({ itensCentavos: 2000, clubeDaMesaCentavos: 100, desconto: { centavos: 1100 }, totalCentavos: 900 });
  });

  it("L1 da revisão do PR 576: a saída dos pontos do item precisa ser da conta DONA do item (só a 0146 confere no fim da transação)", async () => {
    const { codigo, pedidoId } = await mesaAberta(MESAS[2]!, { servico: 0 });
    const ana = await membro();
    const bia = await membro();
    await darPontos(bia.contaId, 100);
    const a = await celular(codigo, "Ana", ana);
    await marcar(codigo, a, suco);
    const item = await itemDoSuco(pedidoId);
    const versao = await versaoDoSuco();
    // Como dono do banco: a linha certa no suco da Ana (as conferências da linha rodam) e, com os gatilhos desligados SÓ
    // nesse comando (a conferência do extrato recusaria a conta errada), os 40 pontos saindo da Bia. A conferência da 0146
    // já está na fila (a linha entrou com os gatilhos ligados) e roda no COMMIT: a saída não é da dona do item.
    const e = await erroDe(
      db.transaction().execute(async (trx) => {
        await linhaDireta(trx, item, pedidoId, versao);
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por)
          VALUES (${bia.contaId}, 'resgate', -40, ${item}, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`.execute(trx);
        await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      }),
    );
    expect(e.message).toMatch(SEM_PONTOS);
    expect(await linhas(pedidoId)).toBe(0);
    expect(await saldo(bia.contaId)).toBe(100);
  });

  it("duas trocas ao mesmo tempo na MESMA comanda, com saldo para uma: só uma entra; o saldo nunca fica negativo; três voltas, nenhum 40P01", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const { codigo, pedidoId } = await mesaAberta(MESAS[volta % 2]!);
      const m = await membro();
      await darPontos(m.contaId, 50);
      const cel = await celular(codigo, "Ana", m);
      const r = await Promise.allSettled([
        trocarPontosPelaMesa(loja, codigo, cel.segredo, m.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }),
        trocarPontosPelaMesa(outraLoja, codigo, cel.segredo, m.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() }),
      ]);
      expect(r.filter((q) => q.status === "fulfilled")).toHaveLength(1);
      const recusa = r.find((q) => q.status === "rejected") as PromiseRejectedResult;
      expect(String(recusa.reason?.message)).toMatch(/não dão/);
      expect(String(recusa.reason?.code ?? "")).not.toBe("40P01");
      expect(await saldo(m.contaId)).toBe(10);
      expect(await linhas(pedidoId)).toBe(1);
    }
  });
});

/**
 * O "Mesa:" da página do QR é a conta do caixa (revisão do PR 678): antes saía da soma dos preços cheios da comanda e não
 * descontava o Clube (prato de R$ 45,50 com 10%: a página dizia R$ 45,50 e o caixa cobrava R$ 40,95). Agora a página mostra o
 * `calcularConta` lido junto com a comanda, num retrato só; com o retrato guardado (como o servidor da loja), ele é lido de
 * novo quando a versão da comanda muda (enviar, lançar, tirar), e os valores nunca misturam dois momentos.
 */
describe('o "Mesa:" do celular é a conta do caixa (revisão do PR 678)', () => {
  /** Uma fonte guardada como a do servidor da loja (sem prazo: só lê de novo quando a leitura pede, `fresco`). */
  const guardado = () => {
    let r: RetratoDaComanda | null = null;
    let leituras = 0;
    const fonte: ComandaDaMesa = async (d, pedidoId, fresco) => {
      if (!r || fresco) {
        r = await retratoDaComanda(d, pedidoId);
        leituras++;
      }
      return r;
    };
    return { fonte, leituras: () => leituras };
  };
  const ver = (codigo: string, c: Celular, fonte?: ComandaDaMesa) => verMesaPublica(loja, codigo, c.segredo, c.conta?.segredo ?? null, fonte ? { comanda: fonte } : {});

  it("sem Clube e com serviço: o Mesa é o total da conta do caixa; o que ainda não foi para a cozinha não entra", async () => {
    const x = await mesaAberta(MESAS[2]!, { servico: 10 });
    const bia = await celular(x.codigo, "Bia");
    await marcar(x.codigo, bia, prato);
    await enviar(x.pedidoId);
    await marcar(x.codigo, bia, suco);
    const conta = await calcularConta(app, x.pedidoId);
    expect(conta.servicoCentavos).toBeGreaterThan(0);
    const v = await ver(x.codigo, bia);
    expect(v.totalDaMesaCentavos).toBe(conta.totalCentavos);
    expect(v.naComanda).toHaveLength(1);
  });

  it("com o Clube: o Mesa desconta o Clube como o caixa (R$ 45,50 com 10% = R$ 40,95), também com o retrato guardado, e a prévia não some depois do envio", async () => {
    const x = await mesaAberta(MESAS[3]!, { servico: 0 });
    const ana = await membro();
    const a = await celular(x.codigo, "Ana", ana);
    await marcar(x.codigo, a, prato);
    const g = guardado();
    const antes = await ver(x.codigo, a, g.fonte);
    expect(antes.clube).toMatchObject({ situacao: "ligado", previstoCentavos: 455 });
    expect(antes.meuTotalCentavos).toBe(4550);
    // O atendente envia pela gestão (nada esquece o retrato guardado): a versão mudou, a leitura lê um retrato novo.
    await enviar(x.pedidoId);
    const conta = await calcularConta(app, x.pedidoId);
    expect(conta.totalCentavos).toBe(4095);
    const depois = await ver(x.codigo, a, g.fonte);
    expect(g.leituras()).toBe(2);
    expect(depois.totalDaMesaCentavos).toBe(conta.totalCentavos);
    expect(depois.naCozinha).toMatchObject([{ meu: true, totalCentavos: 4550, clubeCentavos: 455 }]);
    expect(depois.meuTotalCentavos).toBe(4095);
    expect(depois.naComanda).toEqual([]);
    expect(depois.clube).toMatchObject({ situacao: "ligado", previstoCentavos: 0 });
    // Sem a fonte guardada (calcula na hora), o mesmo.
    expect((await ver(x.codigo, a)).totalDaMesaCentavos).toBe(4095);
  });

  it("com a conta dividida: o Mesa é o total da conta e o meu total é a minha parte, do mesmo retrato", async () => {
    const x = await mesaAberta(MESAS[4]!, { servico: 0 });
    const ana = await membro();
    const a = await celular(x.codigo, "Ana", ana);
    const it = await marcar(x.codigo, a, prato);
    await enviar(x.pedidoId);
    await dividirConta(app, caixa, { pedidoId: x.pedidoId, regras: [{ itemId: it.itemId, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    const conta = await calcularConta(app, x.pedidoId);
    const g = guardado();
    const v = await ver(x.codigo, a, g.fonte);
    expect(v.totalDaMesaCentavos).toBe(conta.totalCentavos);
    expect(v.meuTotalCentavos).toBe(conta.pagadores.find((p) => p.pagador === "Ana")!.totalCentavos);
  });

  it("com prêmio: o Mesa é o da conta (o prêmio sai pelos pontos); o prêmio tirado pelo atendente nunca aparece com preço cheio, nem com o retrato guardado", async () => {
    const x = await mesaAberta(MESAS[0]!, { servico: 0 });
    const ana = await membro();
    await darPontos(ana.contaId, 100);
    const a = await celular(x.codigo, "Ana", ana);
    await trocarPontosPelaMesa(loja, x.codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() });
    await marcar(x.codigo, a, prato);
    await enviar(x.pedidoId);
    const conta = await calcularConta(app, x.pedidoId);
    const g = guardado();
    const v = await ver(x.codigo, a, g.fonte);
    expect(v.totalDaMesaCentavos).toBe(conta.totalCentavos);
    expect(v.naCozinha.filter((i) => i.premio)).toHaveLength(1);
    expect(v.meuTotalCentavos).toBe(conta.totalCentavos);
    // Outro prêmio na rodada aberta, lido no retrato guardado; o atendente tira o item: a leitura seguinte já não o mostra.
    await trocarPontosPelaMesa(loja, x.codigo, a.segredo, ana.segredo, { premioId: premioSuco, pontosVistos: 40, chave: ch() });
    const comPremio = await ver(x.codigo, a, g.fonte);
    const premio = comPremio.naComanda.find((i) => i.premio)!;
    expect(premio).toBeDefined();
    expect(comPremio.meuTotalCentavos).toBe(conta.totalCentavos);
    await tirarItem(app, atendente, { pedidoId: x.pedidoId, itemId: premio.id });
    const semPremio = await ver(x.codigo, a, g.fonte);
    expect(semPremio.naComanda).toEqual([]);
    expect(semPremio.meuTotalCentavos).toBe(conta.totalCentavos);
  });
});

describe("o retrato do celular: foto só, versão e o seu total da conta do caixa (revisão do PR 683)", () => {
  const guardado = () => {
    let r: RetratoDaComanda | null = null;
    let leituras = 0;
    const fonte: ComandaDaMesa = async (d, pedidoId, fresco) => {
      if (!r || fresco) {
        r = await retratoDaComanda(d, pedidoId);
        leituras++;
      }
      return r;
    };
    return { fonte, leituras: () => leituras };
  };
  const ver = (codigo: string, c: Celular, fonte: ComandaDaMesa) => verMesaPublica(loja, codigo, c.segredo, c.conta?.segredo ?? null, { comanda: fonte });
  const qtdCancelada = async (pedidoId: number, itemId: number) =>
    cancelarItemEnviado(app, socio, { pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu", chave: ch() });

  it("foto só: um envio no meio das leituras não entra na conta do retrato (tudo do momento anterior)", async () => {
    const x = await mesaAberta(MESAS[1]!, { servico: 0 });
    const bia = await celular(x.codigo, "Bia");
    await marcar(x.codigo, bia, prato);
    const r = await retratoDaComanda(loja, x.pedidoId, { entreAsLeituras: () => enviar(x.pedidoId).then(() => undefined) });
    expect(r.comanda.rodadas.every((rd) => rd.estado !== "enviada")).toBe(true);
    expect(r.conta.totalCentavos).toBe(0);
    expect(r.conta.naoEnviados).toBe(1);
    // O retrato seguinte já é do momento depois do envio, e a versão mudou.
    const depois = await retratoDaComanda(loja, x.pedidoId);
    expect(depois.conta.totalCentavos).toBe((await calcularConta(app, x.pedidoId)).totalCentavos);
    expect(depois.conta.totalCentavos).toBeGreaterThan(0);
    expect(depois.versao).not.toBe(r.versao);
  });

  it("com o retrato guardado, desconto do caixa, cancelamento depois do envio, tirar um e lançar outro e mudar a quantidade aparecem na leitura seguinte", async () => {
    const x = await mesaAberta(MESAS[2]!, { servico: 0 });
    const ana = await celular(x.codigo, "Ana");
    const g = guardado();
    const confere = async () => {
      const v = await ver(x.codigo, ana, g.fonte);
      const conta = await calcularConta(app, x.pedidoId);
      expect(v.totalDaMesaCentavos).toBe(conta.totalCentavos);
      expect(v.meuTotalCentavos).toBe(conta.pagadores.find((p) => p.pagador === "Ana")?.totalCentavos ?? 0);
      return v;
    };
    const p1 = await marcar(x.codigo, ana, prato, 2);
    await marcar(x.codigo, ana, cafe);
    await enviar(x.pedidoId);
    await confere();
    // Desconto do caixa.
    await aplicarDesconto(app, caixa, { pedidoId: x.pedidoId, tipo: "porcento", porcento: 12, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    await confere();
    // Cancelamento depois do envio (1 dos 2 pratos).
    await qtdCancelada(x.pedidoId, p1.itemId);
    await confere();
    // Tirar um item da rodada aberta e lançar outro: a contagem não muda, o maior id muda.
    const aberto = await lancarItem(app, atendente, { pedidoId: x.pedidoId, produtoId: suco, quantidade: 1 });
    expect((await ver(x.codigo, ana, g.fonte)).naComanda.map((i) => i.nome)).toHaveLength(1);
    await tirarItem(app, atendente, { pedidoId: x.pedidoId, itemId: aberto.itemId });
    await lancarItem(app, atendente, { pedidoId: x.pedidoId, produtoId: cafe, quantidade: 1 });
    const trocado = await ver(x.codigo, ana, g.fonte);
    expect(trocado.naComanda).toHaveLength(1);
    expect(trocado.naComanda[0]!.nome).not.toBe((await sql<{ nome: string }>`SELECT nome FROM produto WHERE id = ${suco}`.execute(db)).rows[0]!.nome);
    // Mudar a quantidade de um item aberto (pelo celular, sem a memória da loja esquecer): a leitura seguinte já tem a nova.
    const meu = await marcar(x.codigo, ana, suco);
    expect((await ver(x.codigo, ana, g.fonte)).naComanda.find((i) => i.id === meu.itemId)).toMatchObject({ quantidade: 1 });
    await mudarPelaMesa(loja, x.codigo, ana.segredo, { itemId: meu.itemId, quantidade: 3, de: 1 });
    expect((await ver(x.codigo, ana, g.fonte)).naComanda.find((i) => i.id === meu.itemId)).toMatchObject({ quantidade: 3 });
  });

  it("Ana e Bia, sem divisão, com o desconto do caixa: o seu total de cada uma é a parte dela na conta, e as duas somam a conta", async () => {
    const x = await mesaAberta(MESAS[3]!, { servico: 0 });
    const m = await membro();
    const ana = await celular(x.codigo, "Ana", m);
    const bia = await celular(x.codigo, "Bia");
    await marcar(x.codigo, ana, prato, 2); // 9100, 910 do Clube
    await marcar(x.codigo, bia, cafe);
    await enviar(x.pedidoId);
    // 12% do caixa: maior que o do Clube, substitui.
    await aplicarDesconto(app, caixa, { pedidoId: x.pedidoId, tipo: "porcento", porcento: 12, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    const conta = await calcularConta(app, x.pedidoId);
    const parte = (nome: string) => conta.pagadores.find((p) => p.pagador === nome)!.totalCentavos;
    const g = guardado();
    const va = await ver(x.codigo, ana, g.fonte);
    const vb = await ver(x.codigo, bia, g.fonte);
    expect(va.meuTotalCentavos).toBe(parte("Ana"));
    expect(vb.meuTotalCentavos).toBe(parte("Bia"));
    expect(va.meuTotalCentavos + vb.meuTotalCentavos).toBe(conta.totalCentavos);
    expect(va.totalDaMesaCentavos).toBe(conta.totalCentavos);
  });

  it("com serviço, sem e com divisão: o seu total entra do mesmo jeito (a parte da conta, com o serviço, como o caixa)", async () => {
    const x = await mesaAberta(MESAS[4]!, { servico: 10 });
    const ana = await celular(x.codigo, "Ana");
    const bia = await celular(x.codigo, "Bia");
    const pa = await marcar(x.codigo, ana, prato);
    await marcar(x.codigo, bia, cafe);
    await enviar(x.pedidoId);
    const comServico = async (nome: string) => {
      const p = (await calcularConta(app, x.pedidoId)).pagadores.find((y) => y.pagador === nome)!;
      expect(p.servicoCentavos).toBeGreaterThan(0);
      return p.totalCentavos;
    };
    const g = guardado();
    expect((await ver(x.codigo, ana, g.fonte)).meuTotalCentavos).toBe(await comServico("Ana"));
    await dividirConta(app, caixa, { pedidoId: x.pedidoId, regras: [{ itemId: pa.itemId, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    expect((await ver(x.codigo, ana, g.fonte)).meuTotalCentavos).toBe(await comServico("Ana"));
    expect((await ver(x.codigo, bia, g.fonte)).meuTotalCentavos).toBe(await comServico("Bia"));
  });
});

describe("o seu total com o serviço e os nomes que não se repetem na comanda (revisão do PR 683, leves)", () => {
  const rotulo = async (codigo: string, c: Celular) => (await verMesaPublica(loja, codigo, c.segredo, null)).eu!.rotulo;

  it("Ana e Bia com 10% de serviço, sem e com divisão: o seu total é a parte cobrada pelo caixa; o que ainda não foi ganha a estimativa do serviço", async () => {
    const x = await mesaAberta(MESAS[0]!, { servico: 10 });
    const ana = await celular(x.codigo, "Ana");
    const bia = await celular(x.codigo, "Bia");
    const pa = await marcar(x.codigo, ana, prato);
    await marcar(x.codigo, bia, cafe);
    await enviar(x.pedidoId);
    const parte = async (nome: string) => (await calcularConta(app, x.pedidoId)).pagadores.find((p) => p.pagador === nome)!.totalCentavos;
    const meu = async (c: Celular) => (await verMesaPublica(loja, x.codigo, c.segredo, null)).meuTotalCentavos;
    expect(await meu(ana)).toBe(await parte("Ana"));
    expect(await meu(bia)).toBe(await parte("Bia"));
    expect((await meu(ana)) + (await meu(bia))).toBe((await calcularConta(app, x.pedidoId)).totalCentavos);
    // O que a Ana marcou e ainda não foi: o preço mais o serviço pela regra do caixa (parteEmCentavos).
    await marcar(x.codigo, ana, suco);
    const precoSuco = (await verMesaPublica(loja, x.codigo, ana.segredo, null)).naComanda.find((i) => i.meu)!.totalCentavos!;
    expect(await meu(ana)).toBe((await parte("Ana")) + precoSuco + parteEmCentavos(precoSuco, 10));
    // Com divisão (o prato da Ana em partes iguais entre as duas): cada uma vê a parte da divisão, com o serviço.
    await enviar(x.pedidoId);
    await dividirConta(app, caixa, { pedidoId: x.pedidoId, regras: [{ itemId: pa.itemId, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    expect(await meu(ana)).toBe(await parte("Ana"));
    expect(await meu(bia)).toBe(await parte("Bia"));
    expect((await meu(ana)) + (await meu(bia))).toBe((await calcularConta(app, x.pedidoId)).totalCentavos);
  });

  it('nome repetido (sem maiúsculas e sem acentos) ganha o número seguinte: "Ana", "ána" e "ANA" são três pagadores, e cada uma vê só a sua parte', async () => {
    const x = await mesaAberta(MESAS[1]!, { servico: 0 });
    const a1 = await celular(x.codigo, "Ana");
    const a2 = await celular(x.codigo, "ána");
    const a3 = await celular(x.codigo, " ANA ");
    expect([await rotulo(x.codigo, a1), await rotulo(x.codigo, a2), await rotulo(x.codigo, a3)]).toEqual(["Ana", "ána 2", "ANA 3"]);
    // O nome de um item lançado pelo atendente também conta: a Bia do celular vira "Bia 2".
    await lancarItem(app, atendente, { pedidoId: x.pedidoId, produtoId: cafe, quantidade: 1, cliente: "Bia" });
    const b = await celular(x.codigo, "bia");
    expect(await rotulo(x.codigo, b)).toBe("bia 2");
    // Nome comprido repetido: o número cabe nos 30 caracteres.
    const longo = "Maria Eduarda Albuquerque Sil";
    await celular(x.codigo, longo);
    const l2 = await celular(x.codigo, longo);
    const r2 = await rotulo(x.codigo, l2);
    expect(r2.length).toBeLessThanOrEqual(30);
    expect(r2).toMatch(/ 2$/);
    for (const c of [a1, a2, a3]) await marcar(x.codigo, c, prato);
    await enviar(x.pedidoId);
    const conta = await calcularConta(app, x.pedidoId);
    expect(conta.pagadores.map((p) => p.pagador)).toEqual(expect.arrayContaining(["Ana", "ána 2", "ANA 3", "Bia"]));
    for (const c of [a1, a2, a3]) {
      const nome = await rotulo(x.codigo, c);
      expect((await verMesaPublica(loja, x.codigo, c.segredo, null)).meuTotalCentavos).toBe(conta.pagadores.find((p) => p.pagador === nome)!.totalCentavos);
    }
    // A divisão e o pagamento por nome continuam certos: a "ána 2" paga a parte dela e as outras não mudam.
    await dividirConta(app, caixa, { pedidoId: x.pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "ána 2", "ANA 3", "Bia"], pesos: null }], chave: ch() });
    let c = await calcularConta(app, x.pedidoId);
    const antes = Object.fromEntries(c.pagadores.map((p) => [p.pagador, p.saldoCentavos]));
    const dela = c.pagadores.find((p) => p.pagador === "ána 2")!;
    c = await receberPagamento(app, caixa, { pedidoId: x.pedidoId, forma: "pix", valorCentavos: dela.saldoCentavos, pagador: "ána 2", chave: ch() });
    expect(Object.fromEntries(c.pagadores.map((p) => [p.pagador, p.saldoCentavos]))).toEqual({ ...antes, "ána 2": 0 });
    expect((await verMesaPublica(loja, x.codigo, a1.segredo, null)).meuTotalCentavos).toBe(c.pagadores.find((p) => p.pagador === "Ana")!.totalCentavos);
  });

  it('"Mesa" e "Cliente N" (os nomes da conta do caixa) são recusados no servidor, também com acento e maiúsculas; nada é gravado', async () => {
    const x = await mesaAberta(MESAS[2]!, { servico: 0 });
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_sessao WHERE pedido_id = ${x.pedidoId}`.execute(db)).rows[0]!.n;
    // Também as letras de compatibilidade (larga, negrito matemático, o "２" largo), pelo NFKD (revisão do PR 689).
    for (const nome of ["Mesa", "mêsa", " MESA ", "Cliente 3", "cliente  12", "Ｍｅｓａ", "𝐌𝐞𝐬𝐚", "Cliente ２"]) {
      const e = await erroDe(entrarNaMesa(loja, x.codigo, { nome }));
      expect(e.codigo, nome).toBe("dados_invalidos");
      expect(e.message).toMatch(/usado pela conta da mesa/);
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_sessao WHERE pedido_id = ${x.pedidoId}`.execute(db)).rows[0]!.n).toBe(antes);
    // Parecidos, mas não reservados: entram. O "Меsа" com letras cirílicas também entra (aceito: diário de 29/12/2026).
    for (const nome of ["Mesa 5 da Ana", "Clientela", "Cliente", "Меsа"]) expect((await entrarNaMesa(loja, x.codigo, { nome })).numero).toBeGreaterThan(0);
  });

  it("nome de 30 posições quase só de emojis, usado 4 vezes: 4 nomes diferentes, sem emoji partido ao meio (revisão do PR 689)", async () => {
    const x = await mesaAberta(MESAS[3]!, { servico: 0 });
    // 1 + 14 emojis (2 posições cada) + 1 = 30: cortar em 28 posições no meio da string partiria o 14º emoji.
    const nome = `A${"😀".repeat(14)}b`;
    expect(nome.length).toBe(30);
    const nomes: string[] = [];
    for (let i = 0; i < 4; i++) nomes.push(await rotulo(x.codigo, await celular(x.codigo, nome)));
    expect(new Set(nomes).size).toBe(4);
    for (const n of nomes) {
      expect(n).not.toMatch(/\uFFFD/);
      expect(n.length).toBeLessThanOrEqual(30);
      expect(Buffer.from(n, "utf8").toString("utf8")).toBe(n);
    }
    expect(nomes[0]).toBe(nome);
    expect(nomes.slice(1)).toEqual([`A${"😀".repeat(13)} 2`, `A${"😀".repeat(13)} 3`, `A${"😀".repeat(13)} 4`]);
  });

  it('8 entradas ao mesmo tempo com "Ana" e "ÁNA": 8 nomes diferentes (a trava da mesa)', async () => {
    const x = await mesaAberta(MESAS[4]!, { servico: 0 });
    const cels = await Promise.all(Array.from({ length: 8 }, (_, i) => celular(x.codigo, i % 2 ? "ÁNA" : "Ana")));
    const nomes = await Promise.all(cels.map((c) => rotulo(x.codigo, c)));
    const comparar = (n: string) => n.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    expect(new Set(nomes.map(comparar)).size).toBe(8);
  });

  it("com o desconto do caixa por porcentagem, a estimativa do que ainda não foi já sai com ele (revisão do PR 689)", async () => {
    const x = await mesaAberta(MESAS[0]!, { servico: 10 });
    const ana = await celular(x.codigo, "Ana");
    const bia = await celular(x.codigo, "Bia");
    await marcar(x.codigo, ana, prato);
    await marcar(x.codigo, bia, prato);
    await enviar(x.pedidoId);
    await aplicarDesconto(app, caixa, { pedidoId: x.pedidoId, tipo: "porcento", porcento: 20, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    const parte = async () => (await calcularConta(app, x.pedidoId)).pagadores.find((p) => p.pagador === "Ana")!.totalCentavos;
    await marcar(x.codigo, ana, cafe);
    const v = await verMesaPublica(loja, x.codigo, ana.segredo, null);
    const precoCafe = v.naComanda.find((i) => i.meu)!.totalCentavos!;
    const comDesconto = precoCafe - parteEmCentavos(precoCafe, 20);
    expect(v.meuTotalCentavos).toBe((await parte()) + comDesconto + parteEmCentavos(comDesconto, 10));
    // Depois do envio, a parte cobrada pelo caixa: a estimativa bate (até 2 centavos do arredondamento da partilha).
    await enviar(x.pedidoId);
    const depois = (await verMesaPublica(loja, x.codigo, ana.segredo, null)).meuTotalCentavos;
    expect(depois).toBe(await parte());
    expect(Math.abs(depois - v.meuTotalCentavos)).toBeLessThanOrEqual(2);
  });
});
