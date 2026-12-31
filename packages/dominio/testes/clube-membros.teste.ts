/**
 * Clube E-MOTION, parte 7: a aba dos sócios, "Clube: membros" (decisão 0072; H25 mudada pelo responsável em 22/12/2026; H28
 * a H31 aprovadas pela autorização de 24/12/2026; migração 0100), contra o PostgreSQL real, com os papéis da implantação (a
 * conta e o "Pagar" pela loja, `erp_loja`; a aba pela gestão, `erp_app`; o prazo pelo worker, `erp_worker`). Só dados
 * fictícios.
 * - Quem vê: sócio investidor, sócio gerente e programador; o gerente (não sócio), o administrador e o caixa não (a recusa
 *   fica na auditoria). Cada abertura da lista e de cada ficha vai para a auditoria (quem, quando, de quem), sem o dado.
 * - A lista: quem está no Clube e quem saiu ("saiu"); quem nunca entrou e quem apagou a conta não aparecem. Nunca o CPF, as
 *   alergias, o nascimento nem o endereço do cadastro do Clube.
 * - Os carrinhos: só de membro ativo (H80), um por chave, congelado no "Pagar", sem compra só se o pagamento não confirmou;
 *   apagados de vez depois de 6 meses (o worker) e na hora com a conta apagada (H29); o teto por conta; o formato.
 * - As compras: os pedidos confirmados feitos enquanto no Clube (H83).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  apagarContaDoCliente,
  cancelarPedidoOnlinePago,
  conferirEstoque,
  conferirPagamentosOnline,
  contaDaSessao,
  cpfFicticio,
  criarUsuario,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  fichaDoMembro,
  guardarNaContaDoCliente,
  listaDeMembrosDoClube,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  PRAZO_DOS_CARRINHOS_MESES,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  sairDoClube,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  tarefasDoClubeNoWorker,
  tratarAvisoPix,
  vencerCarrinhosDoClube,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, chaveDe, encerrarOsAbertos, prepararDados, telefoneDeTeste, TODA_A_FILA } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
let socio: Ator;
let dono: Ator;
let programador: Ator;
let gerente: Ator;
let administrador: Ator;
let caixa: Ator;
let pix: ProvedorPixSimulado;
let prato: number;
let suco: number;
let centro: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 2, pontosValidadeMeses: 12, horarios: TODO_DIA };
const negado = /permission denied|permissão negada/;

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 3);
}
async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("era esperado um erro do banco");
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  loja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  administrador = await atorDoCargo(db, "administrador");
  caixa = await atorDoCargo(db, "caixa");
  const login = `prog.membros.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Membros ${s}`, login, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", login);
  const almoco = (await salvarCategoria(db, socio, { nome: `Almoço Membros ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Membros ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Membros"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "5000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Membros"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Membros"), categoriaId: almoco, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const p of [prato, suco]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  centro = (await salvarBairroDaLojaOnline(db, socio, { nome: `Centro Membros ${s}`, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((b) => b.nome === `Centro Membros ${s}`)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS);
}, 60_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `membros-${s}`);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  for (const b of [loja, app, worker]) await b.destroy();
  await db.destroy();
});

async function novaConta() {
  const email = `membros.${s}.${++n}@exemplo.com`;
  const nomeDaConta = `Cliente Membros ${s} ${n}`;
  const telefone = telefoneDeTeste();
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: nomeDaConta, telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, nome: nomeDaConta, telefone, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>> & { cpf?: string };
const ip = () => `198.51.100.${++n % 250}`;
let ano = 1950;
const enderecoUnico = () => ({ rua: "Rua das Flores", numero: String(100 + ++n), complemento: complementoDeTeste(), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" });
const nascimentoUnico = () => `${(ano = ano >= 1999 ? 1951 : ano + 1)}-03-${String(1 + (++n % 27)).padStart(2, "0")}`;
async function entrar(c: Conta, comAlergia = false): Promise<string> {
  const cpf = cpfFicticio();
  await entrarNoClube(
    loja,
    c.segredo,
    {
      cpf,
      nascimento: nascimentoUnico(),
      cep: "36010-010",
      endereco: enderecoUnico(),
      ...(comAlergia ? { alergias: { alergenicos: ["gluten"], outra: false } } : {}),
      aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ...(comAlergia ? { alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } : {}) },
    },
    { ip: ip() },
  );
  return cpf;
}
async function membro(comAlergia = false): Promise<Conta> {
  const c = await novaConta();
  return { ...c, cpf: await entrar(c, comAlergia) };
}
const chave = () => chaveDe(`membros-${s}`);
const guardar = (c: Conta, k: string, itens: { produtoId: number; quantidade: number; observacao?: string }[]) => guardarNaContaDoCliente(loja, c.segredo, { carrinho: itens, chave: k });
const carrinhosNoBanco = async (contaId: number) =>
  (await sql<{ chave: string; itens: unknown; comecou_em: Date; mudou_em: Date }>`SELECT chave, itens, comecou_em, mudou_em FROM clube_carrinho WHERE conta_id = ${contaId} ORDER BY id`.execute(db)).rows;
async function pagar(c: Conta, k: string, itens = [{ produtoId: prato, quantidade: 1 }]) {
  const rev = await revisarPedidoOnline(loja, { chave: k, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
  await pagarPedidoOnline(loja, { chave: k, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: c.contaId, segredoDaConta: c.segredo }, pix, null);
  return (await sql<{ id: number; pedido_id: number; txid: string }>`SELECT o.id, o.pedido_id, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${k})`.execute(db)).rows[0]!;
}
async function confirmar(txid: string) {
  const aviso = (await pix.pagar(txid)).aviso;
  expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["pago"]);
}
const naLista = async (contaId: number, quem: Ator = socio) => (await listaDeMembrosDoClube(app, quem)).membros.find((m) => m.contaId === contaId) ?? null;
const auditoria = async (desde: number) =>
  (
    await sql<{ usuario_id: number | null; acao: string; resultado: string; alvo_tipo: string | null; alvo_id: string | null; detalhes: Record<string, unknown> }>`
      SELECT usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes FROM auditoria WHERE id > ${desde} AND acao = 'clube.ver_membros' ORDER BY id`.execute(db)
  ).rows;
const ultimaAuditoria = async () => (await sql<{ id: number }>`SELECT coalesce(max(id), 0)::int AS id FROM auditoria`.execute(db)).rows[0]!.id;
/** Só no banco de teste, pelo usuário dos testes (superusuário): o carrinho passa a ter a última mudança há tanto tempo. */
async function envelhecer(contaId: number, intervalo: string) {
  await sql`UPDATE clube_carrinho SET comecou_em = clock_timestamp() - ${intervalo}::interval, mudou_em = clock_timestamp() - ${intervalo}::interval WHERE conta_id = ${contaId}`.execute(db);
}

describe("quem vê a aba dos sócios", () => {
  it("sócio investidor, sócio gerente e programador veem a lista e a ficha; gerente, administrador e caixa não, e a recusa fica na auditoria", async () => {
    const m = await membro();
    for (const quem of [dono, socio, programador]) {
      expect((await naLista(m.contaId, quem))?.nome).toBe(m.nome);
      expect((await fichaDoMembro(app, quem, { contaId: m.contaId })).email).toBe(m.email);
    }
    const antes = await ultimaAuditoria();
    for (const quem of [gerente, administrador, caixa]) {
      expect((await erroDe(listaDeMembrosDoClube(app, quem))).codigo).toBe("sem_permissao");
      expect((await erroDe(fichaDoMembro(app, quem, { contaId: m.contaId }))).codigo).toBe("sem_permissao");
    }
    expect((await erroDe(listaDeMembrosDoClube(app, null))).codigo).toBe("nao_autenticado");
    const recusas = await auditoria(antes);
    expect(recusas.map((r) => [r.usuario_id, r.resultado, r.alvo_tipo])).toEqual([
      [gerente.usuarioId, "recusado", "clube_membros"],
      [gerente.usuarioId, "recusado", "clube_membro"],
      [administrador.usuarioId, "recusado", "clube_membros"],
      [administrador.usuarioId, "recusado", "clube_membro"],
      [caixa.usuarioId, "recusado", "clube_membros"],
      [caixa.usuarioId, "recusado", "clube_membro"],
      [null, "recusado", "clube_membros"],
    ]);
  });

  it("cada abertura da lista e de cada ficha vai para a auditoria: quem, quando e de quem, sem o dado da pessoa", async () => {
    const m = await membro();
    const antes = await ultimaAuditoria();
    await listaDeMembrosDoClube(app, socio);
    await fichaDoMembro(app, dono, { contaId: m.contaId });
    await fichaDoMembro(app, dono, { contaId: m.contaId });
    const r = await auditoria(antes);
    expect(r.map((x) => [x.usuario_id, x.resultado, x.alvo_tipo, x.alvo_id, x.detalhes])).toEqual([
      [socio.usuarioId, "permitido", "clube_membros", null, { operacao: "abrir_lista" }],
      [dono.usuarioId, "permitido", "clube_membro", String(m.contaId), { operacao: "abrir_ficha" }],
      [dono.usuarioId, "permitido", "clube_membro", String(m.contaId), { operacao: "abrir_ficha" }],
    ]);
    const texto = JSON.stringify(r);
    for (const dado of [m.nome, m.email, m.telefone]) expect(texto).not.toContain(dado);
    // A ficha de uma conta que não existe também fica registrada (a tentativa), e responde "não encontrado".
    const antes2 = await ultimaAuditoria();
    expect((await erroDe(fichaDoMembro(app, socio, { contaId: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
    expect((await auditoria(antes2)).map((x) => x.alvo_id)).toEqual(["2000000000"]);
    // Formato estrito: nada além do número da conta.
    expect((await erroDe(fichaDoMembro(app, socio, { contaId: m.contaId, extra: 1 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(fichaDoMembro(app, socio, { contaId: "1" }))).codigo).toBe("dados_invalidos");
  });
});

describe("a lista e a ficha", () => {
  it("o membro aparece com nome, e-mail e telefone; quem nunca entrou no Clube não; nunca o CPF, as alergias, o nascimento ou o endereço do Clube", async () => {
    const m = await membro(true);
    const fora = await novaConta();
    const linha = (await naLista(m.contaId))!;
    expect(linha).toMatchObject({ nome: m.nome, email: m.email, telefone: m.telefone, situacao: "no_clube", motivoDaSaida: null, saiuEm: null, compras: 0, carrinhosSemCompra: 0, saldoDePontos: 0 });
    expect(await naLista(fora.contaId)).toBeNull();
    expect((await erroDe(fichaDoMembro(app, socio, { contaId: fora.contaId }))).codigo).toBe("nao_encontrado");
    const ficha = await fichaDoMembro(app, socio, { contaId: m.contaId });
    expect(ficha).toMatchObject({ nome: m.nome, email: m.email, telefone: m.telefone, situacao: "no_clube", compras: [], carrinhos: [], movimentos: [] });
    expect(ficha.endereco).toBeNull();
    // O endereço que aparece é o último de entrega guardado na conta (H81), nunca o do cadastro do Clube.
    await guardarNaContaDoCliente(loja, m.segredo, { endereco: { bairroId: centro, rua: "Avenida Fictícia", numero: "42", complemento: "Casa 2" } });
    expect((await fichaDoMembro(app, socio, { contaId: m.contaId })).endereco).toBe(`Avenida Fictícia, 42, Casa 2, Centro Membros ${s}`);
    const tudo = JSON.stringify([linha, ficha]).toLowerCase();
    const digitos = m.cpf!.replace(/\D/g, "");
    for (const proibido of [digitos, digitos.slice(3, 9), "gluten", "glúten", "36010", "rua das flores", "nascimento", "cpf", "alerg"]) expect(tudo).not.toContain(proibido);
  });

  it("quem saiu do Clube aparece como 'saiu', com os carrinhos que já existiam; carrinho novo depois de sair não é guardado (H80)", async () => {
    const m = await membro();
    const k1 = chave();
    await guardar(m, k1, [{ produtoId: prato, quantidade: 2 }]);
    await sairDoClube(loja, m.segredo, { confirmar: true });
    await guardar(m, chave(), [{ produtoId: suco, quantidade: 1 }]);
    expect((await carrinhosNoBanco(m.contaId)).map((k) => k.chave)).toEqual([k1]);
    expect(await naLista(m.contaId)).toMatchObject({ situacao: "saiu", motivoDaSaida: "cliente", carrinhosSemCompra: 1 });
    const ficha = await fichaDoMembro(app, socio, { contaId: m.contaId });
    expect(ficha.situacao).toBe("saiu");
    expect(ficha.motivoDaSaida).toBe("cliente");
    expect(ficha.periodos).toHaveLength(1);
    expect(ficha.periodos[0]!.saiu).not.toBeNull();
    expect(ficha.carrinhos.map((k) => k.itens)).toEqual([[{ nome: expect.stringContaining("Prato Membros"), quantidade: 2 }]]);
    // Voltou ao Clube: aparece de novo como no Clube, com os dois períodos, e o carrinho novo volta a ser guardado.
    await entrar(m);
    await guardar(m, chave(), [{ produtoId: suco, quantidade: 1 }]);
    expect(await naLista(m.contaId)).toMatchObject({ situacao: "no_clube", carrinhosSemCompra: 2 });
    expect((await fichaDoMembro(app, socio, { contaId: m.contaId })).periodos.map((p) => p.saiu === null)).toEqual([false, true]);
  });

  it("apagar a conta tira a pessoa da lista e apaga os carrinhos na hora (H29)", async () => {
    const m = await membro();
    await guardar(m, chave(), [{ produtoId: prato, quantidade: 1 }]);
    await guardar(m, chave(), [{ produtoId: suco, quantidade: 3 }]);
    expect(await carrinhosNoBanco(m.contaId)).toHaveLength(2);
    await apagarContaDoCliente(loja, m.segredo, { confirmar: true });
    expect(await carrinhosNoBanco(m.contaId)).toEqual([]);
    expect(await naLista(m.contaId)).toBeNull();
    expect((await erroDe(fichaDoMembro(app, socio, { contaId: m.contaId }))).codigo).toBe("nao_encontrado");
  });
});

describe("os carrinhos que não viraram compra", () => {
  it("só de membro ativo: a conta sem Clube não guarda; o mesmo carrinho (a mesma chave) muda no lugar; só o produto e a quantidade", async () => {
    const fora = await novaConta();
    await guardar(fora, chave(), [{ produtoId: prato, quantidade: 1 }]);
    expect(await carrinhosNoBanco(fora.contaId)).toEqual([]);
    const m = await membro();
    const k = chave();
    await guardar(m, k, [{ produtoId: prato, quantidade: 1, observacao: "Sem cebola, entregar para Fulano" }]);
    const [primeiro] = await carrinhosNoBanco(m.contaId);
    await guardar(m, k, [
      { produtoId: prato, quantidade: 2 },
      { produtoId: suco, quantidade: 1 },
    ]);
    const depois = await carrinhosNoBanco(m.contaId);
    expect(depois).toHaveLength(1);
    expect(depois[0]!.itens).toEqual([
      { produtoId: prato, quantidade: 2 },
      { produtoId: suco, quantidade: 1 },
    ]);
    expect(depois[0]!.comecou_em).toEqual(primeiro!.comecou_em);
    expect(depois[0]!.mudou_em.getTime()).toBeGreaterThanOrEqual(primeiro!.mudou_em.getTime());
    expect(JSON.stringify(await carrinhosNoBanco(m.contaId))).not.toContain("cebola");
    // Sem a chave (uma loja antiga): só o "pedir de novo" da conta, nada para a aba.
    await guardarNaContaDoCliente(loja, m.segredo, { carrinho: [{ produtoId: suco, quantidade: 5 }] });
    expect(await carrinhosNoBanco(m.contaId)).toHaveLength(1);
    // A chave em formato errado é recusada antes de ir ao banco.
    expect((await erroDe(guardarNaContaDoCliente(loja, m.segredo, { carrinho: [{ produtoId: suco, quantidade: 1 }], chave: "curta" }))).codigo).toBe("dados_invalidos");
    const ficha = await fichaDoMembro(app, socio, { contaId: m.contaId });
    expect(ficha.carrinhos).toHaveLength(1);
    expect(ficha.carrinhos[0]).toMatchObject({ chegouAoPagar: false, itens: [{ quantidade: 2 }, { quantidade: 1 }] });
    const dias = (new Date(ficha.carrinhos[0]!.apagaEm).getTime() - new Date(ficha.carrinhos[0]!.mudouEm).getTime()) / 86_400_000;
    expect(dias).toBeGreaterThanOrEqual(PRAZO_DOS_CARRINHOS_MESES * 28);
    expect(dias).toBeLessThanOrEqual(PRAZO_DOS_CARRINHOS_MESES * 31 + 1);
  });

  it("o carrinho pago vira compra (sai dos sem compra e entra nas compras); o que chegou ao Pagar sem pagamento fica, marcado; o carrinho fica congelado no Pagar", async () => {
    const m = await membro();
    const pago = chave();
    await guardar(m, pago, [{ produtoId: prato, quantidade: 1 }]);
    const p1 = await pagar(m, pago);
    await confirmar(p1.txid);
    // Depois do "Pagar", a mesma chave não muda mais o carrinho.
    await guardar(m, pago, [{ produtoId: suco, quantidade: 9 }]);
    expect((await carrinhosNoBanco(m.contaId))[0]!.itens).toEqual([{ produtoId: prato, quantidade: 1 }]);
    const semPagar = chave();
    await guardar(m, semPagar, [{ produtoId: suco, quantidade: 2 }]);
    const p2 = await pagar(m, semPagar, [{ produtoId: suco, quantidade: 2 }]);
    const aberto = chave();
    await guardar(m, aberto, [{ produtoId: prato, quantidade: 3 }]);
    const linha = (await naLista(m.contaId))!;
    expect(linha).toMatchObject({ compras: 1, carrinhosSemCompra: 2 });
    expect(linha.saldoDePontos).toBeGreaterThan(0);
    const ficha = await fichaDoMembro(app, programador, { contaId: m.contaId });
    expect(ficha.compras.map((c) => [c.pedidoId, c.situacao, c.receber, c.desconto, c.itens])).toEqual([[p1.pedido_id, "Pago", "retirada", "Clube", [{ nome: expect.stringContaining("Prato Membros"), quantidade: 1 }]]]);
    expect(ficha.compras[0]!.pontosGanhos).toBe(linha.saldoDePontos);
    expect(ficha.movimentos.map((x) => [x.texto, x.pedidoId])).toEqual([["Ganhou no pedido", p1.pedido_id]]);
    expect(ficha.carrinhos.map((k) => [k.chegouAoPagar, k.itens.map((i) => i.quantidade)])).toEqual([
      [false, [3]],
      [true, [2]],
    ]);
    expect(p2.pedido_id).not.toBe(p1.pedido_id);
  });

  it("os pontos ganhos de cada compra são os do extrato: o pedido cancelado depois do ganho mostra 0 (o ganho menos o estorno)", async () => {
    const m = await membro();
    const p1 = await pagar(m, chave());
    await confirmar(p1.txid);
    const p2 = await pagar(m, chave(), [{ produtoId: prato, quantidade: 2 }]);
    await confirmar(p2.txid);
    const extrato = async (lojaPedidoId: number) =>
      (await sql<{ tipo: string; pontos: number }>`SELECT m.tipo, m.pontos FROM clube_ponto_movimento m WHERE m.loja_pedido_id = ${lojaPedidoId} ORDER BY m.id`.execute(db)).rows;
    const ganho2 = (await extrato(p2.id)).find((x) => x.tipo === "ganho")!.pontos;
    expect(ganho2).toBeGreaterThan(0);
    // A gerência cancela o segundo pedido pago (a devolução pelo provedor): o estorno tira os pontos que ele deu.
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: p2.pedido_id, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: chave() }, { pix, cartao: null });
    expect(await extrato(p2.id)).toEqual([
      { tipo: "ganho", pontos: ganho2 },
      { tipo: "estorno", pontos: -ganho2 },
    ]);
    const ficha = await fichaDoMembro(app, socio, { contaId: m.contaId });
    const doPedido = (pedidoId: number) => ficha.compras.find((c) => c.pedidoId === pedidoId)!;
    expect(doPedido(p2.pedido_id)).toMatchObject({ situacao: "Cancelado", pontosGanhos: 0 });
    const ganho1 = (await extrato(p1.id)).find((x) => x.tipo === "ganho")!.pontos;
    expect(doPedido(p1.pedido_id)).toMatchObject({ situacao: "Pago", pontosGanhos: ganho1 });
    // A ficha bate com o saldo da conta: a soma dos ganhos das compras (sem presentes nem trocas nesta conta).
    expect(ficha.compras.reduce((t, c) => t + c.pontosGanhos, 0)).toBe((await naLista(m.contaId))!.saldoDePontos);
  });

  it("o carrinho fantasma (revisão do PR 401, item 1): depois do Pagar, a mesma lista numa chave nova não vira carrinho sem compra; outra lista vira", async () => {
    const m = await membro();
    const comprado = [
      { produtoId: prato, quantidade: 1 },
      { produtoId: suco, quantidade: 2 },
    ];
    const k1 = chave();
    await guardar(m, k1, comprado);
    const p = await pagar(m, k1, comprado);
    // A loja continua com os mesmos itens numa chave nova (a página do pedido ainda não limpou): antes da confirmação...
    await guardar(m, chave(), comprado);
    // ... a mesma soma por produto em outra ordem e em duas linhas também é a mesma lista.
    await guardar(m, chave(), [
      { produtoId: suco, quantidade: 1 },
      { produtoId: prato, quantidade: 1 },
      { produtoId: suco, quantidade: 1 },
    ]);
    await confirmar(p.txid);
    // ... e depois da confirmação.
    await guardar(m, chave(), comprado);
    expect((await carrinhosNoBanco(m.contaId)).map((k) => k.chave)).toEqual([k1]);
    expect((await fichaDoMembro(app, socio, { contaId: m.contaId })).carrinhos).toEqual([]);
    expect((await naLista(m.contaId))!).toMatchObject({ compras: 1, carrinhosSemCompra: 0 });
    // Outra lista (mudou a quantidade): é um carrinho novo, guardado.
    const k2 = chave();
    await guardar(m, k2, [{ produtoId: prato, quantidade: 1 }]);
    expect((await carrinhosNoBanco(m.contaId)).map((k) => k.chave)).toEqual([k1, k2]);
    // A mesma lista do pedido, mas o pedido tem mais de 2 horas: é uma compra nova que a pessoa montou (guardada).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pedido SET criado_em = criado_em - interval '3 hours' WHERE id = ${p.id}`.execute(trx);
    });
    const k3 = chave();
    await guardar(m, k3, comprado);
    expect((await carrinhosNoBanco(m.contaId)).map((k) => k.chave)).toEqual([k1, k2, k3]);
  });

  it("o pagamento que chega depois do prazo (a devolver, o pedido nunca feito) não é compra (revisão do PR 401, item 2)", async () => {
    const m = await membro();
    const k = chave();
    await guardar(m, k, [{ produtoId: suco, quantidade: 1 }]);
    const p = await pagar(m, k, [{ produtoId: suco, quantidade: 1 }]);
    const conf = await conferirPagamentosOnline(db, pix, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: TODA_A_FILA } });
    expect(conf.expirados).toBeGreaterThanOrEqual(1);
    const aviso = (await pix.pagar(p.txid)).aviso;
    expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["cobranca_expirada"]);
    expect((await sql<{ e: string }>`SELECT estado AS e FROM loja_pagamento WHERE loja_pedido_id = ${p.id}`.execute(db)).rows[0]!.e).toBe("estorno_pendente");
    const ficha = await fichaDoMembro(app, socio, { contaId: m.contaId });
    expect(ficha.compras).toEqual([]);
    expect(ficha.carrinhos.map((x) => x.chegouAoPagar)).toEqual([true]);
    expect((await naLista(m.contaId))!).toMatchObject({ compras: 0, carrinhosSemCompra: 1 });
  });

  it("as compras de antes de entrar no Clube e de depois de sair não aparecem (H83)", async () => {
    const c = await novaConta();
    const antes = await pagar(c, chave());
    await confirmar(antes.txid);
    await entrar(c);
    const durante = await pagar(c, chave());
    await confirmar(durante.txid);
    await sairDoClube(loja, c.segredo, { confirmar: true });
    const depois = await pagar(c, chave());
    await confirmar(depois.txid);
    const ficha = await fichaDoMembro(app, socio, { contaId: c.contaId });
    expect(ficha.compras.map((x) => x.pedidoId)).toEqual([durante.pedido_id]);
    expect((await naLista(c.contaId))!.compras).toBe(1);
  });

  it("6 meses sem mudança: o worker apaga de vez (pela tarefa do Clube); antes disso, fica", async () => {
    const velho = await membro();
    const novo = await membro();
    await guardar(velho, chave(), [{ produtoId: prato, quantidade: 1 }]);
    await guardar(novo, chave(), [{ produtoId: prato, quantidade: 1 }]);
    await envelhecer(velho.contaId, `${PRAZO_DOS_CARRINHOS_MESES} months 1 day`);
    await envelhecer(novo.contaId, `${PRAZO_DOS_CARRINHOS_MESES} months -1 day`);
    const tarefa = tarefasDoClubeNoWorker(worker).find((t) => t.nome === "apagar os carrinhos do Clube com mais de 6 meses")!;
    expect(await tarefa.fazer()).toEqual({ carrinhos: 1 });
    expect(await carrinhosNoBanco(velho.contaId)).toEqual([]);
    expect(await carrinhosNoBanco(novo.contaId)).toHaveLength(1);
    expect(await vencerCarrinhosDoClube(worker)).toBe(0);
    expect((await fichaDoMembro(app, socio, { contaId: velho.contaId })).carrinhos).toEqual([]);
  });

  it("o teto por conta: com 200 carrinhos guardados, um novo não entra (o mesmo carrinho continua mudando)", async () => {
    const m = await membro();
    const k = chave();
    await guardar(m, k, [{ produtoId: prato, quantidade: 1 }]);
    await sql`INSERT INTO clube_carrinho (conta_id, chave, itens) SELECT ${m.contaId}, ${`membros-${s}-teto-`} || g, ${JSON.stringify([{ produtoId: prato, quantidade: 1 }])}::jsonb FROM generate_series(1, 199) g`.execute(db);
    await guardar(m, chave(), [{ produtoId: suco, quantidade: 1 }]);
    expect(await carrinhosNoBanco(m.contaId)).toHaveLength(200);
    await guardar(m, k, [{ produtoId: suco, quantidade: 4 }]);
    expect((await carrinhosNoBanco(m.contaId))[0]!.itens).toEqual([{ produtoId: suco, quantidade: 4 }]);
    await sql`DELETE FROM clube_carrinho WHERE conta_id = ${m.contaId}`.execute(db);
  });

  it("o banco: formato conferido; produto que não existe fica de fora; os papéis só fazem o que é deles", async () => {
    const m = await membro();
    const k = chave();
    // Como a loja, com o segredo da sessão da conta nesta transação (Segurança S8g, migração 0237).
    const comoALoja = (c: { segredo: string }, q: { execute: (b: Banco) => Promise<unknown> }) =>
      loja.transaction().execute(async (trx) => {
        await sql`SELECT set_config('erp.loja_sessao', ${c.segredo}, true)`.execute(trx);
        return q.execute(trx) as Promise<{ rows: { r: boolean }[] }>;
      });
    for (const ruim of [sql`SELECT clube_carrinho_guardar(${m.contaId}, 'x', '[]'::jsonb)`, sql`SELECT clube_carrinho_guardar(${m.contaId}, ${k}, '{}'::jsonb)`])
      expect((await erroDoBanco(comoALoja(m, ruim))).code).toBe("23514");
    const itensRuins = [
      { produtoId: 2_000_000_000, quantidade: 1 },
      { produtoId: prato, quantidade: 1.5 },
      { produtoId: String(prato), quantidade: 1 },
      { produtoId: suco, quantidade: 2, observacao: "x" },
    ];
    const r = await comoALoja(m, sql<{ r: boolean }>`SELECT clube_carrinho_guardar(${m.contaId}, ${k}, ${JSON.stringify(itensRuins)}::jsonb) AS r`);
    expect(r.rows[0]!.r).toBe(true);
    expect((await carrinhosNoBanco(m.contaId))[0]!.itens).toEqual([{ produtoId: suco, quantidade: 2 }]);
    // Outra conta: desde a S8g (migração 0237), só com a sessão dela nesta transação; a conta sem Clube volta "não".
    const fora = await novaConta();
    await expect(sql`SELECT clube_carrinho_guardar(${fora.contaId}, ${chave()}, '[]'::jsonb)`.execute(loja)).rejects.toThrow(/só grava em nome do próprio cliente/);
    expect((await comoALoja(fora, sql<{ r: boolean }>`SELECT clube_carrinho_guardar(${fora.contaId}, ${chave()}, ${JSON.stringify([{ produtoId: suco, quantidade: 1 }])}::jsonb) AS r`)).rows[0]!.r).toBe(false);
    // A loja não lê nem grava a tabela; a gestão só lê; o worker nada (só a função do prazo).
    await expect(sql`SELECT count(*) FROM clube_carrinho`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM clube_carrinho WHERE false`.execute(loja)).rejects.toThrow(negado);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_carrinho WHERE conta_id = ${m.contaId}`.execute(app)).rows[0]!.n).toBe(1);
    await expect(sql`INSERT INTO clube_carrinho (conta_id, chave, itens) VALUES (${m.contaId}, ${chave()}, '[{"produtoId": 1, "quantidade": 1}]')`.execute(app)).rejects.toThrow(negado);
    await expect(sql`UPDATE clube_carrinho SET itens = itens WHERE false`.execute(app)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM clube_carrinho WHERE false`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT clube_carrinho_guardar(${m.contaId}, ${chave()}, '[]'::jsonb)`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT clube_carrinhos_vencer()`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT count(*) FROM clube_carrinho`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT clube_carrinho_guardar(${m.contaId}, ${chave()}, '[]'::jsonb)`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT clube_carrinhos_vencer()`.execute(loja)).rejects.toThrow(negado);
    // A gestão continua sem nada do cadastro do Clube nem das alergias (a aba não abre essa porta).
    await expect(sql`SELECT count(*) FROM clube_membro_dados`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT count(*) FROM clube_membro_alergia`.execute(app)).rejects.toThrow(negado);
  });
});
