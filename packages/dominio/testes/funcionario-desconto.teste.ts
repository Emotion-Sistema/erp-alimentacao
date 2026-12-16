/**
 * Desconto de funcionário escolhido a dedo pela gerência (decisão 0062; ideia 19 do cliente; migração 0080), contra
 * PostgreSQL real, só com dados fictícios. A chave "Desconto de funcionário: sim / não" do cadastro decide, nos DOIS canais
 * (caixa e loja online), com uma regra só no banco. Só sócios e administrador mudam; ninguém muda a própria; cada mudança
 * fica no histórico e na auditoria; desligar vale na hora, inclusive no vínculo já ligado na conta da loja (que fica e é
 * ignorado). A loja (papel `erp_loja`) não lê nem grava a chave: só a função estreita. A corrida com o "Pagar" da loja e o
 * valor inicial da migração (com ida, volta e ida num banco próprio) também estão aqui.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../../banco/src/migrar";
import {
  abrirCaixa,
  abrirPedido,
  aplicarDescontoFuncionario,
  calcularConta,
  CARGOS,
  contaDaSessao,
  criarTerminal,
  criarUsuario,
  DESCONTO_DE_FUNCIONARIO_NAO_VALE,
  desligarUsuario,
  enviadorSimulado,
  enviarRodada,
  entrarComCodigo,
  ErroDeRegra,
  FUNCIONARIO_SEM_DESCONTO,
  gerarMeuCodigoDaLoja,
  lancarItem,
  ligarContaAoFuncionario,
  listarUsuarios,
  mudarChaveDoDesconto,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  PERMISSOES,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SEM_DESCONTO_DE_FUNCIONARIO,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  situacaoDoMeuCodigoDaLoja,
  verContaDoCliente,
  VERSAO_DO_ACEITE,
  type Ator,
  type Cargo,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, codigoAgora, prepararDados, segredoDoTeste, zerarJanelaDoCodigoDaLoja } from "./apoio";

let db: Banco;
/** Outra conexão: quem desliga a chave enquanto o "Pagar" está no meio. */
let outroDb: Banco;
/** A loja pública no papel restrito dela (erp_loja), com as mesmas permissões da implantação. */
let loja: Banco;
let dono: Ator;
let admin: Ator;
let socio: Ator;
let caixa: Ator;
let atendente: Ator;
let pix: ProvedorPixSimulado;
let cat: number;
let chapa: number;
let prato: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const ch = () => `desc-func-${s}-${++n}`;
const negado = /permission denied|permissão negada/;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;
const origem = { ip: null };

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Um funcionário novo deste arquivo (o dono cria qualquer cargo); devolve o id e o login. */
async function funcionario(cargo: Cargo = "atendente") {
  const login = `desc.${cargo.replace("_", ".")}.${s}.${++n}`;
  const u = await criarUsuario(db, dono, { nome: nome(`Funcionário ${cargo}`), login, senha: SENHA_DE_TESTE, cargo });
  return { id: u.id, login, nome: u.nome, desconto: u.desconto };
}

const chave = async (usuarioId: number) =>
  (await sql<{ ligado: boolean; origem: string; mudado_por: number | null }>`SELECT ligado, origem, mudado_por FROM funcionario_desconto_chave WHERE usuario_id = ${usuarioId}`.execute(db)).rows[0];
const historico = async (usuarioId: number) =>
  (await sql<{ antes: boolean; depois: boolean; por: number }>`SELECT antes, depois, por FROM funcionario_desconto_chave_mudanca WHERE usuario_id = ${usuarioId} ORDER BY id`.execute(db)).rows;

/** Uma conta de cliente da loja, criada pelo papel da loja, com o telefone guardado. */
async function novaConta() {
  const email = `desc.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente desconto ${s}`, telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}

/** Funcionário novo com a conta da loja já ligada pelo código de uso único (decisão 0061). */
async function funcionarioLigadoNaLoja(cargo: Cargo = "atendente") {
  const f = await funcionario(cargo);
  const ator = await atorDoCargo(db, cargo, f.login);
  const c = await novaConta();
  const { codigo } = await gerarMeuCodigoDaLoja(db, ator, {});
  expect((await ligarContaAoFuncionario(loja, c.segredo, { codigo }, origem)).funcionario).toBe(true);
  return { ...f, ator, ...c };
}

/** Dois pratos de R$ 25,00 para retirar (sem taxa): com o desconto de 15%, R$ 42,50. */
const revisar = (contaId: number) => revisarPedidoOnline(loja, { chave: `r-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: prato, quantidade: 2 }] }, { contaId });
const corpoDoPagar = (total: number) => ({ chave: `p-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: prato, quantidade: 2 }], forma: "pix", totalVistoCentavos: total });

/** Um pedido do salão já na cozinha (R$ 40,00), para o caixa. */
async function pedidoNoCaixa() {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const p = await salvarProduto(db, socio, { nome: nome("Prato caixa"), categoriaId: cat, precoCentavos: 4000, tipoProducaoId: chapa, tempoPreparoMin: 5 });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  dono = await atorDoCargo(db, "dono");
  admin = await atorDoCargo(db, "administrador");
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  loja = await bancoDaLoja(db);
  cat = (await salvarCategoria(db, socio, { nome: nome("Desconto") })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: nome("Chapa desconto"), area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato loja"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  // O caixa deste arquivo, com a sessão aberta.
  const login = `desc.cx.${s}`;
  await criarUsuario(db, dono, { nome: nome("Caixa desconto"), login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, socio, { nome: nome("Caixa desc") })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
}, 60_000);
afterAll(async () => {
  // Os outros arquivos contam com o pagamento online desligado e a sessão deste caixa fechada.
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT x.id, 0, '{}', 0, '{}', 'fim-desc-' || x.id, x.operador_id FROM caixa_sessao x WHERE x.fechada_em IS NULL AND x.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await loja.destroy();
  await outroDb.destroy();
  await db.destroy();
});

describe("a chave no cadastro", () => {
  it("padrão ao entrar: \"sim\" para todos os cargos, menos o contador externo; o autor técnico da loja nunca", async () => {
    for (const cargo of CARGOS) {
      const f = await funcionario(cargo);
      expect(f.desconto, cargo).toMatchObject({ ligado: cargo !== "contador", origem: "cadastro" });
      expect(await chave(f.id), cargo).toMatchObject({ ligado: cargo !== "contador", origem: "cadastro", mudado_por: dono.usuarioId });
      // O padrão não é mudança da gerência: nada no histórico.
      expect(await historico(f.id)).toEqual([]);
    }
    // Dar outro cargo depois não mexe na chave (o contador continua "não").
    const c = await funcionario("contador");
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) SELECT ${c.id}, 'atendente', unidade_id, ${dono.usuarioId} FROM usuario_perfil WHERE usuario_id = ${c.id}`.execute(db);
    expect((await chave(c.id))!.ligado).toBe(false);
    const tecnico = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    expect((await chave(tecnico))?.ligado ?? false).toBe(false);
    await expect(
      sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_por) VALUES (${tecnico}, true, 'gerencia', ${dono.usuarioId})
        ON CONFLICT (usuario_id) DO UPDATE SET ligado = true, origem = 'gerencia', mudado_por = ${dono.usuarioId}`.execute(db),
    ).rejects.toThrow(/autor técnico/);
    expect((await erroDe(mudarChaveDoDesconto(db, dono, tecnico, { ligado: true }))).codigo).toMatch(/sem_permissao|nao_encontrado/);
  });

  it("só sócio investidor, administrador e sócio gerente mudam (cada cargo da matriz); cada mudança no histórico e na auditoria", async () => {
    const alvo = await funcionario("atendente");
    const podem: Cargo[] = ["dono", "administrador", "gerente_geral"];
    expect(CARGOS.filter((c) => PERMISSOES[c].includes("funcionarios.desconto"))).toEqual(podem);
    for (const cargo of CARGOS) {
      const ator = cargo === "dono" ? dono : cargo === "administrador" ? admin : cargo === "gerente_geral" ? socio : await atorDoCargo(db, cargo);
      const antesDoHistorico = (await historico(alvo.id)).length;
      if (podem.includes(cargo)) {
        expect((await mudarChaveDoDesconto(db, ator, alvo.id, { ligado: false })).ligado, cargo).toBe(false);
        expect(await mudarChaveDoDesconto(db, ator, alvo.id, { ligado: true }), cargo).toMatchObject({ ligado: true, origem: "gerencia", mudadoPor: ator.nome });
        expect((await historico(alvo.id)).slice(antesDoHistorico), cargo).toEqual([
          { antes: true, depois: false, por: ator.usuarioId },
          { antes: false, depois: true, por: ator.usuarioId },
        ]);
        const auditoria = (
          await sql<{ detalhes: { antes: boolean; depois: boolean } }>`SELECT detalhes FROM auditoria WHERE usuario_id = ${ator.usuarioId} AND acao = 'funcionarios.desconto'
            AND resultado = 'permitido' AND alvo_id = ${String(alvo.id)} ORDER BY id DESC LIMIT 2`.execute(db)
        ).rows.map((r) => [r.detalhes.antes, r.detalhes.depois]);
        expect(auditoria, cargo).toEqual([
          [false, true],
          [true, false],
        ]);
      } else {
        expect((await erroDe(mudarChaveDoDesconto(db, ator, alvo.id, { ligado: false }))).codigo, cargo).toBe("sem_permissao");
        expect((await chave(alvo.id))!.ligado, cargo).toBe(true);
        expect((await historico(alvo.id)).length, cargo).toBe(antesDoHistorico);
        expect(
          (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${ator.usuarioId} AND acao = 'funcionarios.desconto' AND resultado = 'recusado'`.execute(db)).rows[0]!.n,
          cargo,
        ).toBeGreaterThan(0);
      }
    }
    // Pedir o valor que já está não grava nada.
    const total = (await historico(alvo.id)).length;
    await mudarChaveDoDesconto(db, dono, alvo.id, { ligado: true });
    expect((await historico(alvo.id)).length).toBe(total);
    // A lista de funcionários mostra a chave (quem vê a lista; a chave não é segredo).
    expect((await listarUsuarios(db, socio)).find((u) => u.id === alvo.id)!.desconto).toMatchObject({ ligado: true, origem: "gerencia" });
  });

  it("ninguém muda a própria chave; nem a de quem foi desligado; corpo inválido recusado; nada se apaga", async () => {
    expect((await erroDe(mudarChaveDoDesconto(db, dono, dono.usuarioId, { ligado: false }))).message).toMatch(/próprio desconto/);
    await expect(sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${dono.usuarioId} WHERE usuario_id = ${dono.usuarioId}`.execute(db)).rejects.toThrow(/própria chave/);
    const f = await funcionario();
    expect((await erroDe(mudarChaveDoDesconto(db, dono, f.id, { ligado: "nao" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(mudarChaveDoDesconto(db, dono, f.id, { ligado: false, usuarioId: 1 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(mudarChaveDoDesconto(db, null, f.id, { ligado: false }))).codigo).toBe("nao_autenticado");
    await mudarChaveDoDesconto(db, dono, f.id, { ligado: false });
    // Só a gerência muda, e mudando de verdade; nada se apaga (nem a chave nem o histórico).
    await expect(sql`UPDATE funcionario_desconto_chave SET ligado = true, origem = 'cadastro' WHERE usuario_id = ${f.id}`.execute(db)).rejects.toThrow(/só muda pela gerência/);
    await expect(sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${admin.usuarioId} WHERE usuario_id = ${f.id}`.execute(db)).rejects.toThrow(/já está assim/);
    await expect(sql`DELETE FROM funcionario_desconto_chave WHERE usuario_id = ${f.id}`.execute(db)).rejects.toThrow(/não se apaga/);
    await expect(sql`TRUNCATE funcionario_desconto_chave`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE funcionario_desconto_chave_mudanca SET depois = true WHERE usuario_id = ${f.id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM funcionario_desconto_chave_mudanca WHERE usuario_id = ${f.id}`.execute(db)).rejects.toThrow();
    const semCargo = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES ('Sem cargo', ${`desc.semlinha.${s}`}, NULL) RETURNING id`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem) VALUES (${semCargo}, true, 'migracao')`.execute(db)).rejects.toThrow(/origem inválida/);
    await desligarUsuario(db, dono, f.id);
    expect((await erroDe(mudarChaveDoDesconto(db, dono, f.id, { ligado: true }))).message).toMatch(/desligado/);
    expect(await historico(f.id)).toEqual([{ antes: true, depois: false, por: dono.usuarioId }]);
  });
});

describe("caixa: a mesma chave", () => {
  it("com \"não\" o caixa não dá o desconto (recusa registrada); ligar a chave de novo devolve", async () => {
    const f = await funcionario("atendente");
    const pedidoId = await pedidoNoCaixa();
    await mudarChaveDoDesconto(db, socio, f.id, { ligado: false });
    const e = await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: f.login, senha: SENHA_DE_TESTE }, chave: ch() }));
    expect(e.message).toBe(FUNCIONARIO_SEM_DESCONTO(f.nome));
    expect((await calcularConta(db, pedidoId)).totalCentavos).toBe(4000);
    expect(
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${caixa.usuarioId} AND resultado = 'recusado' AND alvo_id = ${String(f.id)} AND detalhes->>'motivo' = 'sem_desconto'`.execute(db)).rows[0]!.n,
    ).toBe(1);
    await mudarChaveDoDesconto(db, socio, f.id, { ligado: true });
    expect((await aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: f.login, senha: SENHA_DE_TESTE }, chave: ch() })).totalCentavos).toBe(3400);
  });

  it("H9 respondida: sócio e administrador com \"sim\" têm o desconto no caixa, com a senha E o código do autenticador (a senha sozinha não basta)", async () => {
    const g = await funcionario("gerente_geral");
    const ator = await atorDoCargo(db, "gerente_geral", g.login);
    const segredo = segredoDoTeste(ator.usuarioId)!;
    const pedidoId = await pedidoNoCaixa();
    const corpo = (extra: Record<string, unknown> = {}) => ({ pedidoId, identificacao: { login: g.login, senha: SENHA_DE_TESTE, ...extra }, chave: ch() });
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, corpo()))).message).toMatch(/autenticador/);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, corpo({ codigo: "000000" })))).codigo).toBe("sem_permissao");
    // O mesmo intervalo de 30 s em que ele entrou: o teste libera o "último código usado" (no sistema, código repetido é recusado).
    await sql`UPDATE usuario SET totp_ultimo_passo = NULL, totp_erros = 0 WHERE id = ${ator.usuarioId}`.execute(db);
    const codigo = codigoAgora(segredo);
    expect((await aplicarDescontoFuncionario(db, caixa, corpo({ codigo }))).totalCentavos).toBe(3400);
    // O mesmo código não vale de novo (nem aqui, nem para entrar).
    const outro = await pedidoNoCaixa();
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { ...corpo({ codigo }), pedidoId: outro }))).message).toMatch(/já usado/);
    // Com a chave "não", nem com o código.
    await mudarChaveDoDesconto(db, dono, g.id, { ligado: false });
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { ...corpo({ codigo: codigoAgora(segredo) }), pedidoId: outro }))).message).toBe(FUNCIONARIO_SEM_DESCONTO(g.nome));
  });
});

describe("loja online: a mesma chave", () => {
  it("com \"não\", o vínculo já ligado continua, mas a loja não dá o desconto; ligar a chave de novo devolve, sem código novo", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionarioLigadoNaLoja();
    expect(await revisar(f.contaId)).toMatchObject({ subtotalCentavos: 5000, descontoCentavos: 750, totalCentavos: 4250, desconto: { tipo: "funcionario" } });
    await mudarChaveDoDesconto(db, dono, f.id, { ligado: false });
    const sem = await revisar(f.contaId);
    expect(sem).toMatchObject({ descontoCentavos: 0, totalCentavos: 5000, desconto: null });
    expect(sem.avisos).toContain(DESCONTO_DE_FUNCIONARIO_NAO_VALE);
    // O vínculo não acabou (só é ignorado): a conta continua ligada e nada ganhou fim.
    expect((await verContaDoCliente(loja, f.segredo))!.funcionario).toBe(true);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_funcionario x JOIN cliente_funcionario_fim y ON y.vinculo_id = x.id WHERE x.conta_id = ${f.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await situacaoDoMeuCodigoDaLoja(db, f.ator)).semDesconto).toBe(true);
    // O "Pagar" com o total de antes (com desconto) é recusado: o total mudou.
    expect((await erroDe(pagarPedidoOnline(loja, corpoDoPagar(4250), { contaId: f.contaId }, pix))).message).toMatch(/total mudou/);
    await mudarChaveDoDesconto(db, dono, f.id, { ligado: true });
    expect(await revisar(f.contaId)).toMatchObject({ descontoCentavos: 750, totalCentavos: 4250 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_funcionario WHERE usuario_id = ${f.id}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("com \"não\", não se gera o código; o código gerado antes de desligar não liga (resultado \"sem_desconto\")", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionario();
    const ator = await atorDoCargo(db, "atendente", f.login);
    const { codigo } = await gerarMeuCodigoDaLoja(db, ator, {});
    await mudarChaveDoDesconto(db, admin, f.id, { ligado: false });
    expect((await erroDe(gerarMeuCodigoDaLoja(db, ator, {}))).message).toBe(SEM_DESCONTO_DE_FUNCIONARIO);
    expect(
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${f.id} AND acao = 'loja_online.ligar_minha_conta' AND resultado = 'recusado' AND detalhes->>'motivo' = 'sem_desconto'`.execute(db)).rows[0]!.n,
    ).toBe(1);
    const c = await novaConta();
    expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo }, origem))).codigo).toBe("sem_permissao");
    expect((await sql<{ resultado: string }>`SELECT resultado FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ resultado: "sem_desconto" }]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_funcionario WHERE usuario_id = ${f.id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("o banco recusa gravar o pedido online com desconto de funcionário de quem está com \"não\" (nem a loja comprometida grava)", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionarioLigadoNaLoja();
    const autor = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(loja)).rows[0]!.id;
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    /** Grava direto, como uma loja comprometida, e desfaz no fim (o que interessa é se o banco aceita). */
    const gravar = (desconto: number) =>
      loja.transaction().execute(async (trx) => {
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Invasor', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos)
          VALUES (${p}, ${`invasor-${randomUUID()}`}, ${f.contaId}, 'retirada', 5000, 0, ${desconto}, 'funcionario', ${5000 - desconto})`.execute(trx);
        throw new Error("desfaz");
      });
    // Com "sim": até 15% passa (desfeito no fim); acima, não.
    await expect(gravar(750)).rejects.toThrow(/desfaz/);
    await expect(gravar(751)).rejects.toThrow(/acima do percentual/);
    await mudarChaveDoDesconto(db, dono, f.id, { ligado: false });
    await expect(gravar(750)).rejects.toThrow(/sem a chave "sim"/);
    await expect(gravar(1)).rejects.toThrow(/sem a chave "sim"/);
  });
});

describe("o papel da loja (erp_loja) não lê nem grava a chave", () => {
  it("nem a chave nem o histórico, nem a regra direto; só a função estreita, que devolve o vínculo e sim ou não", async () => {
    for (const t of ["funcionario_desconto_chave", "funcionario_desconto_chave_mudanca"]) {
      await expect(sql`SELECT * FROM ${sql.table(t)} LIMIT 1`.execute(loja), t).rejects.toThrow(negado);
      await expect(sql`DELETE FROM ${sql.table(t)} WHERE false`.execute(loja), t).rejects.toThrow(negado);
    }
    await expect(sql`UPDATE funcionario_desconto_chave SET ligado = true WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_por) SELECT 1, true, 'gerencia', 1 WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO funcionario_desconto_chave_mudanca (usuario_id, antes, depois, por) SELECT 1, false, true, 1 WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT funcionario_tem_desconto(1)`.execute(loja)).rejects.toThrow(negado);
    const colunas = (await sql<{ c: string }>`SELECT pg_get_function_result('loja_funcionario_da_conta(integer)'::regprocedure) AS c`.execute(db)).rows[0]!.c;
    expect(colunas).toBe("TABLE(vinculo_id integer, usuario_id integer, vale boolean)");
    expect((await sql`SELECT * FROM loja_funcionario_da_conta(${2_147_483_647})`.execute(loja)).rows).toEqual([]);
  });
});

describe("corrida: a chave desligada no meio de um \"Pagar\" da loja online", () => {
  /** Espera até alguma conexão deste banco estar parada esperando uma trava (no máximo 10 s; a trava de linha não tem banco). */
  async function esperarAlguemTravado() {
    for (let i = 0; i < 100; i++) {
      const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()`.execute(db);
      if (r.rows[0]!.n > 0) return;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error("ninguém ficou esperando a trava");
  }
  const resolvido = async (p: Promise<unknown>) => Promise.race([p.then(() => true, () => true), new Promise((ok) => setTimeout(() => ok(false), 400))]);

  it("desligar DEPOIS da conferência: o pedido em andamento usa o valor da conferência; o desligar espera o pedido terminar e vale para o próximo", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionarioLigadoNaLoja();
    // Segura o "Pagar" logo depois da conferência (a trava do cliente, passo 4b), numa conexão própria.
    const trava = `loja_cliente:conta:${f.contaId}`;
    let soltar!: () => void;
    const segurar = new Promise<void>((ok) => (soltar = ok));
    let pegou!: () => void;
    const pegouTrava = new Promise<void>((ok) => (pegou = ok));
    const segurando = outroDb.connection().execute(async (c) => {
      await sql`SELECT pg_advisory_lock(hashtext(${trava}))`.execute(c);
      pegou();
      await segurar;
      await sql`SELECT pg_advisory_unlock(hashtext(${trava}))`.execute(c);
    });
    await pegouTrava;
    const pagando = pagarPedidoOnline(loja, corpoDoPagar(4250), { contaId: f.contaId }, pix);
    await esperarAlguemTravado();
    // A gerência desliga agora: espera o "Pagar" (a conferência travou a chave para leitura até o fim da transação).
    const desligando = mudarChaveDoDesconto(db, dono, f.id, { ligado: false });
    expect(await resolvido(desligando)).toBe(false);
    expect((await chave(f.id))!.ligado).toBe(true);
    soltar();
    await segurando;
    const r = await pagando;
    expect(r.pedido.situacao).toBe("aguardando_pagamento");
    await desligando;
    const gravado = (await sql<{ desconto_tipo: string; desconto_centavos: number; total_centavos: number }>`
      SELECT o.desconto_tipo, o.desconto_centavos, o.total_centavos FROM loja_pedido o WHERE o.conta_id = ${f.contaId}`.execute(db)).rows;
    expect(gravado).toEqual([{ desconto_tipo: "funcionario", desconto_centavos: 750, total_centavos: 4250 }]);
    // Desligado: o próximo pedido já não tem o desconto.
    expect((await chave(f.id))!.ligado).toBe(false);
    expect(await revisar(f.contaId)).toMatchObject({ descontoCentavos: 0, totalCentavos: 5000 });
  });

  it("desligar ANTES da conferência terminar: o \"Pagar\" espera, vê \"não\" e recusa (o total mudou); nada é gravado", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionarioLigadoNaLoja();
    // A gerência começou a desligar (a chave travada para mudar), numa conexão própria.
    let soltar!: () => void;
    const segurar = new Promise<void>((ok) => (soltar = ok));
    let pegou!: () => void;
    const pegouTrava = new Promise<void>((ok) => (pegou = ok));
    const desligando = outroDb.transaction().execute(async (trx) => {
      await sql`SELECT 1 FROM funcionario_desconto_chave WHERE usuario_id = ${f.id} FOR UPDATE`.execute(trx);
      pegou();
      await segurar;
      await sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${dono.usuarioId} WHERE usuario_id = ${f.id}`.execute(trx);
    });
    await pegouTrava;
    const c = corpoDoPagar(4250);
    const pagando = erroDe(pagarPedidoOnline(loja, c, { contaId: f.contaId }, pix));
    await esperarAlguemTravado();
    expect(await resolvido(pagando)).toBe(false);
    soltar();
    await desligando;
    expect((await pagando).message).toMatch(/total mudou/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = ${c.chave}`.execute(db)).rows[0]!.n).toBe(0);
    expect(await historico(f.id)).toEqual([{ antes: true, depois: false, por: dono.usuarioId }]);
  });
});

describe("migração 0080: o valor inicial, a ida, a volta e a ida", () => {
  it("\"sim\" para os ativos com cargo, menos quem só é contador; sem cargo, desligado e o autor técnico ficam \"não\"; a volta recusa com mudança gravada", { timeout: 180_000 }, async () => {
    const base = new URL(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste");
    const proprio = new URL(base.href);
    proprio.pathname = `/${decodeURIComponent(base.pathname.slice(1)).replace(/_teste$/, "")}_m0080_teste`;
    const url = proprio.href;
    await recriarBancoDeTeste(url);
    const ultima = async (c: Banco) => (await sql<{ v: string }>`SELECT max(versao) AS v FROM migracao_aplicada`.execute(c)).rows[0]!.v;
    const voltarAte0079 = async (c: Banco) => {
      while ((await ultima(c)) >= "0080") await reverterUltima(url, () => undefined);
    };
    const m = criarBanco(url, 2);
    try {
      await voltarAte0079(m);
      expect(await ultima(m)).toBe("0079");
      expect((await sql<{ x: string | null }>`SELECT to_regclass('funcionario_desconto_chave')::text AS x`.execute(m)).rows[0]!.x).toBeNull();
      // Gente de antes da 0080 (só SQL: o código novo já conta com a tabela da chave).
      const empresa = (await sql<{ id: number }>`INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M80', 'M80') RETURNING id`.execute(m)).rows[0]!.id;
      const unidade = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${empresa}, 'Loja M80') RETURNING id`.execute(m)).rows[0]!.id;
      const pessoa = async (login: string, cargos: string[], opcoes: { ativo?: boolean; removidoPor?: number } = {}) => {
        const ativo = opcoes.ativo ?? true;
        const id = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, ativo, desligado_em) VALUES (${login}, ${login}, NULL, ${ativo}, ${ativo ? null : new Date()}) RETURNING id`.execute(m)).rows[0]!.id;
        for (const c of cargos)
          await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, removido_em, removido_por)
            VALUES (${id}, ${c}, ${unidade}, ${opcoes.removidoPor ? new Date() : null}, ${opcoes.removidoPor ?? null})`.execute(m);
        return id;
      };
      const donoM80 = await pessoa("m80.dono", ["dono"]);
      const ids = {
        atendente: await pessoa("m80.atendente", ["atendente"]),
        dono: donoM80,
        soContador: await pessoa("m80.contador", ["contador"]),
        contadorECaixa: await pessoa("m80.contador.caixa", ["contador", "caixa"]),
        semCargo: await pessoa("m80.sem.cargo", ["atendente"], { removidoPor: donoM80 }),
        desligado: await pessoa("m80.desligado", ["cozinheira"], { ativo: false }),
      };
      const tecnico = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(m)).rows[0]!.id;
      const esperado = { atendente: true, dono: true, soContador: false, contadorECaixa: true, semCargo: false, desligado: false };
      const conferir = async () => {
        const r = new Map(
          (await sql<{ usuario_id: number; ligado: boolean; origem: string }>`SELECT usuario_id, ligado, origem FROM funcionario_desconto_chave`.execute(m)).rows.map((x) => [x.usuario_id, x]),
        );
        for (const [k, v] of Object.entries(esperado)) expect(r.get(ids[k as keyof typeof ids]), k).toMatchObject({ ligado: v, origem: "migracao" });
        expect(r.get(tecnico)).toMatchObject({ ligado: false, origem: "migracao" });
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM funcionario_desconto_chave_mudanca`.execute(m)).rows[0]!.n).toBe(0);
      };
      // Ida.
      await migrar(url, () => undefined);
      await conferir();
      // Volta (sem mudança gravada) e ida de novo: o mesmo valor inicial.
      await voltarAte0079(m);
      expect((await sql<{ x: string | null }>`SELECT to_regclass('funcionario_desconto_chave')::text AS x`.execute(m)).rows[0]!.x).toBeNull();
      expect((await sql<{ c: string }>`SELECT pg_get_constraintdef(oid) AS c FROM pg_constraint WHERE conname = 'loja_codigo_tentativa_resultado_check'`.execute(m)).rows[0]!.c).not.toMatch(/sem_desconto/);
      await migrar(url, () => undefined);
      await conferir();
      // Com uma mudança da gerência gravada, a volta é recusada (o histórico não se apaga).
      await sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${ids.dono} WHERE usuario_id = ${ids.atendente}`.execute(m);
      await expect(voltarAte0079(m)).rejects.toThrow(/0080 não volta/);
      expect(await ultima(m)).toBe("0080");
    } finally {
      await m.destroy();
      const admin = new URL(url);
      admin.pathname = "/postgres";
      const c = new pg.Client({ connectionString: admin.href });
      await c.connect();
      try {
        await c.query(`DROP DATABASE IF EXISTS "${decodeURIComponent(proprio.pathname.slice(1))}" WITH (FORCE)`);
      } finally {
        await c.end();
      }
    }
  });
});
