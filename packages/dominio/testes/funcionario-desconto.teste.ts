/**
 * Desconto de funcionário escolhido a dedo pela gerência (decisão 0062; ideia 19 do cliente; migração 0080), contra
 * PostgreSQL real, só com dados fictícios. A chave "Desconto de funcionário: sim / não" do cadastro decide, nos DOIS canais
 * (caixa e loja online), com uma regra só no banco. Só sócios e administrador mudam; ninguém muda a própria; cada mudança
 * fica no histórico e na auditoria; desligar vale na hora, inclusive no vínculo já ligado na conta da loja (que fica e é
 * ignorado). A loja (papel `erp_loja`) não lê nem grava a chave: só a função estreita. A corrida com o "Pagar" da loja e o
 * valor inicial da migração (com ida, volta e ida num banco próprio) também estão aqui.
 * Migração 0084: o contador externo (quem tem o cargo de contador, mesmo com outro cargo) nunca tem o desconto, nem com a
 * chave "sim" gravada; ninguém liga a chave dele. Revisão do PR 343: mudar cargo, desligar e trazer de volta travam a
 * chave antes da pessoa (esperam o "Pagar" e o caixa que já conferiram), sem impasse com o caixa, a mudança da chave e a
 * ligação pelo código.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { migrarAteDeTeste, recriarBancoDeTeste, reverterUltima } from "../../banco/src/migrar";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  aplicarDescontoFuncionario,
  calcularConta,
  CARGOS,
  contaDaSessao,
  CONTADOR_NAO_E_FUNCIONARIO,
  CONTADOR_SEM_DESCONTO,
  CONTADOR_SEM_OUTRO_CARGO,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  darCargo,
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
  TOTAL_MUDOU_AGORA,
  situacaoDoMeuCodigoDaLoja,
  tirarCargo,
  verContaDoCliente,
  VERSAO_DO_ACEITE,
  type Ator,
  type Cargo,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, cargoDeDadoAntigo, codigoAgora, prepararDados, segredoDoTeste, zerarJanelaDoCodigoDaLoja, telefoneDeTeste } from "./apoio";

let db: Banco;
/** Outra conexão: quem desliga a chave enquanto o "Pagar" está no meio. */
let outroDb: Banco;
/** A loja pública no papel restrito dela (erp_loja), com as mesmas permissões da implantação. */
let loja: Banco;
/** O aplicativo da gestão no papel dele (erp_app), com as mesmas permissões da implantação (PERMISSOES_DAS_TABELAS). */
let app: Banco;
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
const origem = { ip: null };

/** Um funcionário novo deste arquivo (o dono cria qualquer cargo); devolve o id e o login. */
async function funcionario(cargo: Cargo = "atendente") {
  const login = `desc.${cargo.replace("_", ".")}.${s}.${++n}`;
  const u = await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: nome(`Funcionário ${cargo}`), login, senha: SENHA_DE_TESTE, cargo });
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
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente desconto ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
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

/** Espera até alguma conexão deste banco estar parada esperando uma trava (no máximo 10 s; a trava de linha não tem banco). */
async function esperarAlguemTravado() {
  for (let i = 0; i < 100; i++) {
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE NOT l.granted AND a.datname = current_database()`.execute(db);
    if (r.rows[0]!.n > 0) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  throw new Error("ninguém ficou esperando a trava");
}
/** A promessa terminou em 400 ms (bem ou com erro)? Falso = continua esperando uma trava. */
const resolvido = async (p: Promise<unknown>) => Promise.race([p.then(() => true, () => true), new Promise((ok) => setTimeout(() => ok(false), 400))]);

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
  await sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
    END $$`.execute(db);
  await sql`GRANT erp_app TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  const urlDoApp = new URL(urlDoBancoDeTeste());
  urlDoApp.searchParams.set("options", "-c role=erp_app");
  app = criarBanco(urlDoApp.href, 3);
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
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: nome("Caixa desconto"), login, senha: SENHA_DE_TESTE, cargo: "caixa" });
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
  await app.destroy();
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
    // Dado antigo (de antes de 26/12/2026): hoje o darCargo e o banco (migração 0176) recusam.
    await cargoDeDadoAntigo(db, c.id, "atendente", dono.usuarioId);
    expect((await chave(c.id))!.ligado).toBe(false);
    const tecnico = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    expect((await chave(tecnico))?.ligado ?? false).toBe(false);
    await expect(
      sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_por) VALUES (${tecnico}, true, 'gerencia', ${dono.usuarioId})
        ON CONFLICT (usuario_id) DO UPDATE SET ligado = true, origem = 'gerencia', mudado_por = ${dono.usuarioId}`.execute(db),
    ).rejects.toThrow(/autor técnico/);
    expect((await erroDe(mudarChaveDoDesconto(db, dono, tecnico, { ligado: true }))).codigo).toMatch(/sem_permissao|nao_encontrado/);
  });

  it("só sócio investidor, administrador, sócio gerente e programador mudam (cada cargo da matriz); cada mudança no histórico e na auditoria", async () => {
    const alvo = await funcionario("atendente");
    const podem: Cargo[] = ["dono", "administrador", "gerente_geral", "programador"];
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
          // Só a recusa deste alvo (revisão: sem o alvo, uma recusa de outro arquivo ou de outro teste contava).
          (
            await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${ator.usuarioId} AND acao = 'funcionarios.desconto'
              AND resultado = 'recusado' AND alvo_id = ${String(alvo.id)}`.execute(db)
          ).rows[0]!.n,
          cargo,
        ).toBe(1);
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

describe("direto no banco, pelo papel do aplicativo (erp_app): o autor, a origem e o histórico", () => {
  /** Muda a chave direto no banco, como um aplicativo comprometido, e desfaz no fim (o que interessa é se o banco aceita). */
  const forjar = (alvo: number, ligado: boolean, autor: number) =>
    app.transaction().execute(async (trx) => {
      await sql`UPDATE funcionario_desconto_chave SET ligado = ${ligado}, origem = 'gerencia', mudado_por = ${autor} WHERE usuario_id = ${alvo}`.execute(trx);
      throw new Error("desfaz");
    });
  const SO_GERENCIA = /só muda por sócio investidor, administrador, sócio gerente ou programador ativo da unidade/;

  it("o autor forjado é recusado: o caixa, cada cargo sem a ação, a própria pessoa por outro autor e a gerência de outra unidade ou desligada", async () => {
    const alvo = await funcionario("atendente");
    // Cada cargo da matriz: só quem tem funcionarios.desconto passa no banco (a lista do gatilho é a mesma da matriz).
    for (const cargo of CARGOS) {
      const autor = await funcionario(cargo);
      if (PERMISSOES[cargo].includes("funcionarios.desconto")) await expect(forjar(alvo.id, false, autor.id), cargo).rejects.toThrow(/desfaz/);
      else await expect(forjar(alvo.id, false, autor.id), cargo).rejects.toThrow(SO_GERENCIA);
    }
    // A prova do revisor (A1): o caixa liga a chave do contador.
    const contador = await funcionario("contador");
    await expect(forjar(contador.id, true, caixa.usuarioId)).rejects.toThrow(SO_GERENCIA);
    // A prova do revisor (A1b): a pessoa muda a própria chave com outro autor (um cargo sem a ação).
    const motoboy = await funcionario("motoboy");
    await expect(forjar(alvo.id, false, motoboy.id)).rejects.toThrow(SO_GERENCIA);
    // A própria chave, mesmo de quem é da gerência.
    await expect(forjar(socio.usuarioId, false, socio.usuarioId)).rejects.toThrow(/própria chave/);
    // Sócio investidor de OUTRA unidade (a unidade e o cargo criados e desfeitos na mesma transação).
    const longe = await funcionario("motoboy");
    await expect(
      db.transaction().execute(async (trx) => {
        const nova = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Outra unidade")} FROM unidade ORDER BY id LIMIT 1 RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${dono.usuarioId} WHERE usuario_id = ${longe.id}`.execute(trx);
        await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${longe.id}, 'dono', ${nova}, ${dono.usuarioId})`.execute(trx);
        await sql`SET LOCAL ROLE erp_app`.execute(trx);
        await sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${longe.id} WHERE usuario_id = ${alvo.id}`.execute(trx);
      }),
    ).rejects.toThrow(SO_GERENCIA);
    // Sócio gerente desligado (desfeito na mesma transação). Ativo, ele passa.
    const g = await funcionario("gerente_geral");
    await expect(forjar(alvo.id, false, g.id)).rejects.toThrow(/desfaz/);
    await expect(
      db.transaction().execute(async (trx) => {
        await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE id = ${g.id}`.execute(trx);
        await sql`SET LOCAL ROLE erp_app`.execute(trx);
        await sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${g.id} WHERE usuario_id = ${alvo.id}`.execute(trx);
      }),
    ).rejects.toThrow(SO_GERENCIA);
    // Nada mudou, nada no histórico.
    expect((await chave(alvo.id))!.ligado).toBe(true);
    expect((await chave(contador.id))!.ligado).toBe(false);
    expect(await historico(alvo.id)).toEqual([]);
    // O caminho certo, pelo mesmo papel: o cadastro e a mudança pela gerência continuam funcionando (o histórico pelo gatilho).
    const novo = await criarUsuario(app, dono, { cpf: cpfFicticio(), nome: nome("Pelo app"), login: `desc.app.${s}.${++n}`, senha: SENHA_DE_TESTE, cargo: "cozinheira" });
    expect(novo.desconto).toMatchObject({ ligado: true, origem: "cadastro" });
    expect((await mudarChaveDoDesconto(app, socio, novo.id, { ligado: false })).ligado).toBe(false);
    expect(await historico(novo.id)).toEqual([{ antes: true, depois: false, por: socio.usuarioId }]);
  });

  it("o histórico só pelo gatilho (o aplicativo e o worker não inserem); a chave \"cadastro\" só ao dar o primeiro cargo, com o valor do padrão", async () => {
    for (const papel of ["erp_app", "erp_worker"]) {
      const pode = async (p: string) =>
        (await sql<{ v: boolean }>`SELECT has_table_privilege(${papel}, 'funcionario_desconto_chave_mudanca', ${p}) AS v`.execute(db)).rows[0]!.v;
      expect([await pode("SELECT"), await pode("INSERT"), await pode("UPDATE")], papel).toEqual([true, false, false]);
    }
    // A prova do revisor (A2): uma linha de histórico forjada, sem mudar a chave.
    const alvo = await funcionario("atendente");
    await expect(sql`INSERT INTO funcionario_desconto_chave_mudanca (usuario_id, antes, depois, por) VALUES (${alvo.id}, true, false, ${dono.usuarioId})`.execute(app)).rejects.toThrow(negado);
    // A prova do revisor (A3): a chave "sim" de origem "cadastro", sem autor, de alguém sem cargo; depois o cargo de contador.
    const semCargo = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES ('Prova A3', ${`desc.a3.${s}.${++n}`}, NULL) RETURNING id`.execute(app)).rows[0]!.id;
    await expect(sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem) VALUES (${semCargo}, true, 'cadastro')`.execute(app)).rejects.toThrow(/só entra ao dar o primeiro cargo/);
    await expect(sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem) VALUES (${semCargo}, false, 'cadastro')`.execute(app)).rejects.toThrow(/só entra ao dar o primeiro cargo/);
    // Nem o dono do banco insere a origem "cadastro" direto.
    await expect(sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem) VALUES (${semCargo}, true, 'cadastro')`.execute(db)).rejects.toThrow(/só entra ao dar o primeiro cargo/);
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) SELECT ${semCargo}, 'contador', unidade_id, ${dono.usuarioId} FROM usuario_perfil WHERE usuario_id = ${dono.usuarioId} LIMIT 1`.execute(app);
    expect(await chave(semCargo)).toMatchObject({ ligado: false, origem: "cadastro", mudado_por: dono.usuarioId });
    expect((await sql<{ v: boolean }>`SELECT funcionario_tem_desconto(${semCargo}) AS v`.execute(db)).rows[0]!.v).toBe(false);
  });

  it("segunda revisão: o gatilho temporário do aplicativo não faz as vezes do primeiro cargo (nem com a função de verdade)", async () => {
    const PRIMEIRO_CARGO = /só entra ao dar o primeiro cargo/;
    const semCargo = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES ('Prova P2', ${`desc.p2.${s}.${++n}`}, NULL) RETURNING id`.execute(app)).rows[0]!.id;
    /** No papel do aplicativo, com permissão de tabela temporária (dada e desfeita na mesma transação, se faltar). */
    const comTemp = (passos: (trx: Banco) => Promise<void>) =>
      db.transaction().execute(async (trx) => {
        const tem = (await sql<{ v: boolean }>`SELECT has_database_privilege('erp_app', current_database(), 'TEMP') AS v`.execute(trx)).rows[0]!.v;
        if (!tem) {
          const banco = (await sql<{ d: string }>`SELECT current_database() AS d`.execute(trx)).rows[0]!.d;
          await sql.raw(`GRANT TEMPORARY ON DATABASE "${banco}" TO erp_app`).execute(trx);
        }
        await sql`SET LOCAL ROLE erp_app`.execute(trx);
        expect((await sql<{ v: boolean }>`SELECT has_database_privilege(current_database(), 'TEMP') AS v`.execute(trx)).rows[0]!.v).toBe(true);
        await passos(trx);
        throw new Error("desfaz");
      });
    // A prova do revisor (P2): um gatilho temporário com uma função temporária põe a inserção direta na profundidade 2.
    await expect(
      comTemp(async (trx) => {
        await sql`CREATE TEMP TABLE gancho (x int) ON COMMIT DROP`.execute(trx);
        await sql.raw(`CREATE FUNCTION pg_temp.gancho_f() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
          INSERT INTO public.funcionario_desconto_chave (usuario_id, ligado, origem) VALUES (${semCargo}, false, 'cadastro'); RETURN NULL; END $f$`).execute(trx);
        await sql`CREATE TRIGGER gancho_t AFTER INSERT ON gancho FOR EACH ROW EXECUTE FUNCTION pg_temp.gancho_f()`.execute(trx);
        await sql`INSERT INTO gancho VALUES (1)`.execute(trx);
      }),
    ).rejects.toThrow(PRIMEIRO_CARGO);
    // A função de verdade do primeiro cargo (o aplicativo pode executá-la) ligada a uma tabela temporária com as colunas do
    // cargo, para alguém sem cargo: roda como o dono, mas sem o cargo de verdade é recusada.
    await expect(
      comTemp(async (trx) => {
        await sql`CREATE TEMP TABLE cargo_falso (usuario_id int, perfil_codigo text, criado_por int) ON COMMIT DROP`.execute(trx);
        await sql`CREATE TRIGGER cargo_falso_t AFTER INSERT ON cargo_falso FOR EACH ROW EXECUTE FUNCTION public.funcionario_desconto_chave_padrao()`.execute(trx);
        await sql`INSERT INTO cargo_falso VALUES (${semCargo}, 'contador', ${dono.usuarioId})`.execute(trx);
      }),
    ).rejects.toThrow(PRIMEIRO_CARGO);
    expect(await chave(semCargo)).toBeUndefined();
    // O caminho certo continua: o primeiro cargo de verdade cria a chave com o padrão.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) SELECT ${semCargo}, 'atendente', unidade_id, ${dono.usuarioId} FROM usuario_perfil WHERE usuario_id = ${dono.usuarioId} LIMIT 1`.execute(app);
    expect(await chave(semCargo)).toMatchObject({ ligado: true, origem: "cadastro", mudado_por: dono.usuarioId });
    // Com o cargo de verdade, o gatilho temporário do aplicativo continua recusado pela regra (não por chave repetida): quem
    // grava não é o dono da função do primeiro cargo.
    await expect(
      comTemp(async (trx) => {
        await sql`CREATE TEMP TABLE gancho2 (x int) ON COMMIT DROP`.execute(trx);
        await sql.raw(`CREATE FUNCTION pg_temp.gancho2_f() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
          INSERT INTO public.funcionario_desconto_chave (usuario_id, ligado, origem) VALUES (${semCargo}, false, 'cadastro'); RETURN NULL; END $f$`).execute(trx);
        await sql`CREATE TRIGGER gancho2_t AFTER INSERT ON gancho2 FOR EACH ROW EXECUTE FUNCTION pg_temp.gancho2_f()`.execute(trx);
        await sql`INSERT INTO gancho2 VALUES (1)`.execute(trx);
      }),
    ).rejects.toThrow(PRIMEIRO_CARGO);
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

describe("corrida: a chave desligada no meio do desconto do caixa", () => {
  it("desligar ANTES da segunda conferência: o caixa espera a trava da chave, vê \"não\" e recusa; nada é gravado", async () => {
    const f = await funcionario("atendente");
    const pedidoId = await pedidoNoCaixa();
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
    // A primeira conferência (ao identificar a pessoa, fora da transação) ainda lê "sim"; a segunda espera a trava.
    const chaveDoDesconto = ch();
    const aplicando = erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: f.login, senha: SENHA_DE_TESTE }, chave: chaveDoDesconto }));
    try {
      await esperarAlguemTravado();
      expect(await resolvido(aplicando)).toBe(false);
    } finally {
      soltar();
      await desligando;
    }
    expect((await aplicando).message).toBe(FUNCIONARIO_SEM_DESCONTO(f.nome));
    expect((await calcularConta(db, pedidoId)).totalCentavos).toBe(4000);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_desconto WHERE chave = ${chaveDoDesconto}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("desligar DEPOIS da segunda conferência: o desconto em andamento usa o valor conferido; o desligar espera o caixa terminar", async () => {
    const f = await funcionario("atendente");
    const pedidoId = await pedidoNoCaixa();
    const outroPedido = await pedidoNoCaixa();
    // Segura o caixa logo depois da segunda conferência: outra transação grava (sem confirmar) um desconto com a MESMA chave
    // de pedido; a inserção do caixa espera por ela no índice único e depois segue (a outra é desfeita).
    const chaveDoDesconto = ch();
    let soltar!: () => void;
    const segurar = new Promise<void>((ok) => (soltar = ok));
    let pegou!: () => void;
    const pegouTrava = new Promise<void>((ok) => (pegou = ok));
    const segurando = outroDb
      .transaction()
      .execute(async (trx) => {
        await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por)
          VALUES (${outroPedido}, 'porcento', 1, 'Segura o caixa', ${dono.usuarioId}, ${chaveDoDesconto}, ${dono.usuarioId})`.execute(trx);
        pegou();
        await segurar;
        throw new Error("desfaz");
      })
      .catch((e: unknown) => {
        if (!(e instanceof Error) || e.message !== "desfaz") throw e;
      });
    await pegouTrava;
    const aplicando = aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: f.login, senha: SENHA_DE_TESTE }, chave: chaveDoDesconto });
    let desligando: Promise<unknown> | undefined;
    try {
      await esperarAlguemTravado();
      // A gerência desliga agora: espera o caixa (a segunda conferência travou a chave para leitura até o fim da transação).
      desligando = mudarChaveDoDesconto(db, dono, f.id, { ligado: false });
      expect(await resolvido(desligando)).toBe(false);
      expect((await chave(f.id))!.ligado).toBe(true);
    } finally {
      soltar();
      await segurando;
    }
    expect((await aplicando).totalCentavos).toBe(3400);
    await desligando;
    expect((await chave(f.id))!.ligado).toBe(false);
    expect(
      (await sql<{ tipo: string; funcionario_id: number }>`SELECT tipo, funcionario_id FROM pedido_desconto WHERE chave = ${chaveDoDesconto}`.execute(db)).rows,
    ).toEqual([{ tipo: "funcionario", funcionario_id: f.id }]);
    // Desligado: o próximo desconto já é recusado.
    const outro = await pedidoNoCaixa();
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId: outro, identificacao: { login: f.login, senha: SENHA_DE_TESTE }, chave: ch() }))).message).toBe(
      FUNCIONARIO_SEM_DESCONTO(f.nome),
    );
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
    expect((await erroDe(pagarPedidoOnline(loja, corpoDoPagar(4250), { contaId: f.contaId, segredoDaConta: f.segredo }, pix))).message).toMatch(/total mudou/);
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
        // Com o segredo do cliente (Segurança S8g, migração 0237): o teste mede só a regra da chave do desconto.
        await sql`SELECT set_config('erp.loja_sessao', ${f.segredo}, true)`.execute(trx);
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

  it("a loja comprometida não grava em pedido_desconto: nem o de funcionário, nem cortesia ou percentual, nem em pedido do salão", async () => {
    const autor = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(loja)).rows[0]!.id;
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    const contador = await funcionario("contador");
    expect((await chave(contador.id))!.ligado).toBe(false);
    const salao = await pedidoNoCaixa();
    // O gatilho roda antes das restrições e das chaves estrangeiras: o item da cortesia pode ser qualquer um.
    const item = 1;
    const SO_CONVENIO = /só grava o desconto do convênio no pedido \(o de funcionário vai no pedido online\)/;
    /** Grava como a loja, numa transação desfeita no fim; `online` = também cria um pedido online sem desconto para gravar nele. */
    const gravar = (desconto: (pedido: number) => ReturnType<typeof sql>, online = false) =>
      loja.transaction().execute(async (trx) => {
        let pedido = salao;
        if (online) {
          pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Invasor', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
          await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
            VALUES (${pedido}, ${`invasor-${randomUUID()}`}, 'retirada', 5000, 0, 0, 5000)`.execute(trx);
        }
        await desconto(pedido).execute(trx);
        throw new Error("desfaz");
      });
    // A prova do revisor (L1): o desconto de funcionário de 100% de quem está com a chave "não", num pedido do salão.
    const funcionarioCem = (p: number) => sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, funcionario_id, chave, por)
      VALUES (${p}, 'funcionario', 100, 'Prova do revisor', ${contador.id}, ${contador.id}, ${`invasor-${randomUUID()}`}, ${autor})`;
    // Com o funcionário: a loja nem tem a coluna (Segurança S3, migração 0203: ela insere só as colunas do convênio).
    await expect(gravar(funcionarioCem)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(gravar(funcionarioCem, true)).rejects.toThrow(/permission denied|permissão negada/);
    // Sem a coluna do funcionário, o tipo "funcionario" de 100%: o gatilho recusa.
    const funcionarioSemQuem = (p: number) => sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por)
      VALUES (${p}, 'funcionario', 100, 'Prova do revisor', ${contador.id}, ${`invasor-${randomUUID()}`}, ${autor})`;
    await expect(gravar(funcionarioSemQuem)).rejects.toThrow(SO_CONVENIO);
    await expect(gravar(funcionarioSemQuem, true)).rejects.toThrow(SO_CONVENIO);
    // Cortesia e percentual, no salão e no próprio pedido online.
    const cortesia = (p: number) => sql`INSERT INTO pedido_desconto (pedido_id, tipo, itens, motivo, autorizado_por, chave, por)
      VALUES (${p}, 'cortesia', ${JSON.stringify([{ itemId: item, quantidade: 1 }])}::jsonb, 'Cortesia forjada', ${autor}, ${`invasor-${randomUUID()}`}, ${autor})`;
    const porcento = (p: number) => sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por)
      VALUES (${p}, 'porcento', 90, 'Percentual forjado', ${autor}, ${`invasor-${randomUUID()}`}, ${autor})`;
    for (const d of [cortesia, porcento]) {
      await expect(gravar(d)).rejects.toThrow(SO_CONVENIO);
      await expect(gravar(d, true)).rejects.toThrow(SO_CONVENIO);
    }
    // O tipo convênio, mas num pedido do salão ou num pedido online sem convênio (o gatilho roda antes das chaves
    // estrangeiras: a versão e a pessoa não precisam existir para a recusa aparecer; o convênio de verdade, pelo "Pagar",
    // está em loja-convenio.teste.ts).
    const convenio = (p: number) => sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
      VALUES (${p}, 'convenio', 50, ${JSON.stringify([{ itemId: item, quantidade: 1 }])}::jsonb, 'Convênio forjado', ${autor}, ${`loja-convenio-${randomUUID()}`}, ${autor}, ${2_147_483_647}, ${2_147_483_647}, 0, current_date)`;
    await expect(gravar(convenio)).rejects.toThrow(/só grava o desconto do convênio no próprio pedido online/);
    await expect(gravar(convenio, true)).rejects.toThrow(/só grava o desconto do convênio no próprio pedido online/);
    // O caixa (pelo aplicativo) continua gravando os descontos dele; nada da loja ficou.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_desconto WHERE pedido_id = ${salao}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await aplicarDescontoFuncionario(db, caixa, { pedidoId: salao, identificacao: { login: (await funcionario("atendente")).login, senha: SENHA_DE_TESTE }, chave: ch() })).totalCentavos).toBe(3400);
  });

  it("o percentual muda no meio do \"Pagar\": o banco recusa o desconto e o cliente lê \"O total mudou\" (não um erro genérico); nada é gravado", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionarioLigadoNaLoja();
    expect(await revisar(f.contaId)).toMatchObject({ descontoCentavos: 750, totalCentavos: 4250 });
    // Segura o "Pagar" logo depois da revisão (a trava do cliente, passo 4b), numa conexão própria.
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
    const c = corpoDoPagar(4250);
    const pagando = erroDe(pagarPedidoOnline(loja, c, { contaId: f.contaId, segredoDaConta: f.segredo }, pix));
    try {
      await esperarAlguemTravado();
      // A gerência baixa o percentual da casa para 10% enquanto o "Pagar" está no meio.
      await sql`INSERT INTO funcionario_desconto_config (porcento, por) VALUES (10, ${dono.usuarioId})`.execute(db);
      soltar();
      await segurando;
      const e = await pagando;
      expect(e.codigo).toBe("conflito");
      expect(e.message).toBe(TOTAL_MUDOU_AGORA);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
      // Com o total novo (10% de R$ 50,00), passa.
      expect(await revisar(f.contaId)).toMatchObject({ descontoCentavos: 500, totalCentavos: 4500 });
    } finally {
      soltar();
      await segurando;
      // Os outros testes contam com o padrão da casa (15%).
      await sql`INSERT INTO funcionario_desconto_config (porcento, por) VALUES (15, ${dono.usuarioId})`.execute(db);
    }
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
    const pagando = pagarPedidoOnline(loja, corpoDoPagar(4250), { contaId: f.contaId, segredoDaConta: f.segredo }, pix);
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
    const pagando = erroDe(pagarPedidoOnline(loja, c, { contaId: f.contaId, segredoDaConta: f.segredo }, pix));
    await esperarAlguemTravado();
    expect(await resolvido(pagando)).toBe(false);
    soltar();
    await desligando;
    expect((await pagando).message).toMatch(/total mudou/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
    expect(await historico(f.id)).toEqual([{ antes: true, depois: false, por: dono.usuarioId }]);
  });
});

describe("o contador externo nunca tem o desconto (migração 0084; responsável, 15 e 17/12/2026)", () => {
  const vale = async (usuarioId: number) => (await sql<{ v: boolean }>`SELECT funcionario_tem_desconto(${usuarioId}) AS v`.execute(db)).rows[0]!.v;
  /** Grava a chave por cima dos gatilhos (só no banco de teste, pelo usuário dos testes), como uma chave "sim" antiga ou forjada. */
  async function gravarDireto(usuarioId: number, ligado: boolean) {
    if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE funcionario_desconto_chave SET ligado = ${ligado} WHERE usuario_id = ${usuarioId}`.execute(trx);
    });
    expect((await chave(usuarioId))!.ligado).toBe(ligado);
  }
  const descontoNoCaixa = async (f: { login: string }) => {
    const pedidoId = await pedidoNoCaixa();
    try {
      return (await aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: f.login, senha: SENHA_DE_TESTE }, chave: ch() })).totalCentavos;
    } catch (e) {
      if (e instanceof ErroDeRegra) return e;
      throw e;
    }
  };
  const naLista = async (usuarioId: number) => (await listarUsuarios(db, socio)).find((u) => u.id === usuarioId)!.desconto;

  it("contador com a chave \"sim\" gravada: sem desconto no caixa e na loja (a regra do banco anula; a chave gravada fica como está)", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    // Quem tinha o desconto valendo (conta da loja ligada) e passa a ser SÓ contador, com a chave "sim" gravada.
    const f = await funcionarioLigadoNaLoja("atendente");
    expect(await revisar(f.contaId)).toMatchObject({ descontoCentavos: 750, totalCentavos: 4250 });
    const { codigo } = await gerarMeuCodigoDaLoja(db, f.ator, {});
    await cargoDeDadoAntigo(db, f.id, "contador", dono.usuarioId); // dado antigo: hoje o darCargo recusa (decisão 0041, item 9)
    await tirarCargo(db, dono, f.id, { cargo: "atendente" });
    expect(await chave(f.id)).toMatchObject({ ligado: true, origem: "cadastro" });
    expect(await historico(f.id)).toEqual([]);
    expect(await vale(f.id)).toBe(false);
    expect(await naLista(f.id)).toMatchObject({ ligado: false, contadorExterno: true });
    // Loja: a revisão vai sem o desconto, com o aviso; o "Pagar" com o total de antes é recusado.
    const sem = await revisar(f.contaId);
    expect(sem).toMatchObject({ descontoCentavos: 0, totalCentavos: 5000, desconto: null });
    expect(sem.avisos).toContain(DESCONTO_DE_FUNCIONARIO_NAO_VALE);
    expect((await erroDe(pagarPedidoOnline(loja, corpoDoPagar(4250), { contaId: f.contaId, segredoDaConta: f.segredo }, pix))).message).toMatch(/total mudou/);
    // Loja comprometida: o banco recusa gravar o pedido online com o desconto de funcionário dele.
    const autor = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(loja)).rows[0]!.id;
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    await expect(
      loja.transaction().execute(async (trx) => {
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Invasor', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos)
          VALUES (${p}, ${`invasor-${randomUUID()}`}, ${f.contaId}, 'retirada', 5000, 0, 750, 'funcionario', 4250)`.execute(trx);
        throw new Error("desfaz");
      }),
    ).rejects.toThrow(/sem a chave "sim"/);
    // O código gerado antes não liga outra conta ("sem_desconto"); como contador, não se gera código novo (nem a ação ele
    // tem: decisão 0062, H7).
    const c = await novaConta();
    expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo }, origem))).codigo).toBe("sem_permissao");
    expect((await sql<{ resultado: string }>`SELECT resultado FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ resultado: "sem_desconto" }]);
    expect((await erroDe(gerarMeuCodigoDaLoja(db, await atorDoCargo(db, "contador", f.login), {}))).codigo).toBe("sem_permissao");
    // Caixa: recusa, nada gravado.
    expect(((await descontoNoCaixa(f)) as ErroDeRegra).message).toBe(CONTADOR_NAO_E_FUNCIONARIO(f.nome));

    // O contador cadastrado agora (chave "não") com a chave "sim" gravada direto, por cima dos gatilhos: também nada.
    const novo = await funcionario("contador");
    await gravarDireto(novo.id, true);
    expect(await vale(novo.id)).toBe(false);
    expect(await naLista(novo.id)).toMatchObject({ ligado: false, contadorExterno: true });
    expect(((await descontoNoCaixa(novo)) as ErroDeRegra).message).toBe(CONTADOR_NAO_E_FUNCIONARIO(novo.nome));
    // A loja pergunta pela mesma regra (loja_funcionario_da_conta): o vínculo dele, gravado direto, vale "não".
    const conta = await novaConta();
    await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${conta.contaId}, ${novo.id})`.execute(db);
    expect((await sql<{ vale: boolean }>`SELECT vale FROM loja_funcionario_da_conta(${conta.contaId})`.execute(loja)).rows).toEqual([{ vale: false }]);
    const semNada = await revisar(conta.contaId);
    expect(semNada).toMatchObject({ descontoCentavos: 0, desconto: null });
    expect(semNada.avisos).toContain(DESCONTO_DE_FUNCIONARIO_NAO_VALE);
  });

  it("ninguém liga a chave de quem só é contador (nem a gerência, nem direto no banco); desligar pode", async () => {
    const c = await funcionario("contador");
    for (const ator of [dono, admin, socio]) {
      const e = await erroDe(mudarChaveDoDesconto(db, ator, c.id, { ligado: true }));
      expect(e.codigo, ator.nome).toBe("sem_permissao");
      expect(e.message, ator.nome).toBe(CONTADOR_SEM_DESCONTO);
      expect(
        (
          await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${ator.usuarioId} AND acao = 'funcionarios.desconto'
            AND resultado = 'recusado' AND alvo_id = ${String(c.id)} AND detalhes->>'motivo' = 'contador_externo'`.execute(db)
        ).rows[0]!.n,
        ator.nome,
      ).toBe(1);
    }
    expect(await chave(c.id)).toMatchObject({ ligado: false, origem: "cadastro" });
    expect(await historico(c.id)).toEqual([]);
    // Direto no banco, pelo papel do aplicativo, com um autor que pode mudar a chave: o gatilho recusa (mudar e inserir).
    const CONTADOR = /O contador externo não tem desconto de funcionário/;
    await expect(sql`UPDATE funcionario_desconto_chave SET ligado = true, origem = 'gerencia', mudado_por = ${dono.usuarioId} WHERE usuario_id = ${c.id}`.execute(app)).rejects.toThrow(CONTADOR);
    const semLinha = await funcionario("contador");
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`DELETE FROM funcionario_desconto_chave WHERE usuario_id = ${semLinha.id}`.execute(trx);
    });
    await expect(sql`INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_por) VALUES (${semLinha.id}, true, 'gerencia', ${dono.usuarioId})`.execute(app)).rejects.toThrow(CONTADOR);
    expect(await chave(semLinha.id)).toBeUndefined();
    // Desligar a chave "sim" gravada de um contador continua permitido (vai para o histórico).
    await gravarDireto(c.id, true);
    expect(await mudarChaveDoDesconto(db, socio, c.id, { ligado: false })).toMatchObject({ ligado: false, origem: "gerencia", contadorExterno: true });
    expect(await historico(c.id)).toEqual([{ antes: true, depois: false, por: socio.usuarioId }]);
  });

  it("contador E outro cargo: nunca tem o desconto (regra estrita); ligar é recusado; a chave gravada só volta a valer se o cargo de contador sair", async () => {
    const f = await funcionario("atendente");
    expect(await vale(f.id)).toBe(true);
    expect(await descontoNoCaixa(f)).toBe(3400);
    // Ganhar o cargo de contador tira o desconto na hora; a chave "sim" gravada fica como está (nada se apaga).
    await cargoDeDadoAntigo(db, f.id, "contador", dono.usuarioId); // dado antigo: hoje o darCargo recusa
    expect((await chave(f.id))!.ligado).toBe(true);
    expect(await vale(f.id)).toBe(false);
    expect(await naLista(f.id)).toMatchObject({ ligado: false, contadorExterno: true });
    expect(((await descontoNoCaixa(f)) as ErroDeRegra).message).toBe(CONTADOR_NAO_E_FUNCIONARIO(f.nome));
    // Desligar pode; ligar de novo, não: nem a gerência (com a recusa na auditoria), nem direto no banco pelo aplicativo.
    await mudarChaveDoDesconto(db, socio, f.id, { ligado: false });
    for (const ator of [dono, admin, socio]) {
      const e = await erroDe(mudarChaveDoDesconto(db, ator, f.id, { ligado: true }));
      expect([e.codigo, e.message], ator.nome).toEqual(["sem_permissao", CONTADOR_SEM_DESCONTO]);
      expect(
        (
          await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${ator.usuarioId} AND acao = 'funcionarios.desconto'
            AND resultado = 'recusado' AND alvo_id = ${String(f.id)} AND detalhes->>'motivo' = 'contador_externo'`.execute(db)
        ).rows[0]!.n,
        ator.nome,
      ).toBe(1);
    }
    await expect(sql`UPDATE funcionario_desconto_chave SET ligado = true, origem = 'gerencia', mudado_por = ${dono.usuarioId} WHERE usuario_id = ${f.id}`.execute(app)).rejects.toThrow(
      /O contador externo não tem desconto de funcionário/,
    );
    expect(await chave(f.id)).toMatchObject({ ligado: false, origem: "gerencia", mudado_por: socio.usuarioId });
    expect(await historico(f.id)).toEqual([{ antes: true, depois: false, por: socio.usuarioId }]);
    // Só sem o cargo de contador a pessoa volta a ser como qualquer funcionário (a gerência liga a chave dela).
    await tirarCargo(db, dono, f.id, { cargo: "contador" });
    expect(await mudarChaveDoDesconto(db, socio, f.id, { ligado: true })).toMatchObject({ ligado: true, contadorExterno: false });
    expect(await vale(f.id)).toBe(true);
    expect(await descontoNoCaixa(f)).toBe(3400);
  });

  it("sonda S3 do revisor: o cargo temporário não dá o desconto ao contador (a chave não se liga; o caixa recusa)", async () => {
    const c = await funcionario("contador");
    expect((await erroDe(mudarChaveDoDesconto(db, socio, c.id, { ligado: true }))).message).toBe(CONTADOR_SEM_DESCONTO);
    // Antes (a exceção "contador com outro cargo segue a chave"): com o cargo temporário, a chave ligava e o caixa dava
    // R$ 34,00; ao tirar o cargo, o "sim" ficava esperando o próximo cargo.
    // Desde 26/12/2026 o darCargo nem dá o cargo temporário (decisão 0041, item 9); o dado antigo, direto no banco.
    expect((await erroDe(darCargo(db, dono, c.id, { cargo: "motoboy" }))).message).toBe(CONTADOR_SEM_OUTRO_CARGO);
    await cargoDeDadoAntigo(db, c.id, "motoboy", dono.usuarioId);
    expect((await erroDe(mudarChaveDoDesconto(db, socio, c.id, { ligado: true }))).message).toBe(CONTADOR_SEM_DESCONTO);
    expect(await vale(c.id)).toBe(false);
    expect(((await descontoNoCaixa(c)) as ErroDeRegra).message).toBe(CONTADOR_NAO_E_FUNCIONARIO(c.nome));
    await tirarCargo(db, dono, c.id, { cargo: "motoboy" });
    expect(await chave(c.id)).toMatchObject({ ligado: false, origem: "cadastro" });
    expect(await historico(c.id)).toEqual([]);
    expect(await vale(c.id)).toBe(false);
  });
});

describe("corrida: mudar cargo e desligar esperam quem já conferiu a chave, sem impasse (revisão do PR 343)", () => {
  const vale = async (usuarioId: number) => (await sql<{ v: boolean }>`SELECT funcionario_tem_desconto(${usuarioId}) AS v`.execute(db)).rows[0]!.v;
  const gravadoNaLoja = async (contaId: number) =>
    (await sql<{ desconto_tipo: string | null; desconto_centavos: number }>`SELECT desconto_tipo, desconto_centavos FROM loja_pedido WHERE conta_id = ${contaId}`.execute(db)).rows;

  class Desfaz extends Error {}
  /**
   * Segura uma trava numa conexão própria até a função devolvida ser chamada (para parar alguém num ponto conhecido). Sem
   * `largar`, numa transação que é desfeita no fim; com `largar`, numa conexão, e `largar` solta a trava de sessão nela.
   */
  async function segurar(pegar: (c: Banco) => Promise<unknown>, largar?: (c: Banco) => Promise<unknown>) {
    let liberar!: () => void;
    const ate = new Promise<void>((ok) => (liberar = ok));
    let pegou!: () => void;
    const pegouTrava = new Promise<void>((ok) => (pegou = ok));
    const segurando = largar
      ? outroDb.connection().execute(async (c) => {
          await pegar(c);
          pegou();
          await ate;
          await largar(c);
        })
      : outroDb
          .transaction()
          .execute(async (trx) => {
            await pegar(trx);
            pegou();
            await ate;
            throw new Desfaz();
          })
          .catch((e: unknown) => {
            if (!(e instanceof Desfaz)) throw e;
          });
    await Promise.race([pegouTrava, segurando]);
    return async () => {
      liberar();
      await segurando;
    };
  }

  /** Um "Pagar" de verdade parado logo DEPOIS da conferência da chave (na trava do cliente, passo 4b do "Pagar"). */
  async function pagarParadoDepoisDaConferencia(contaId: number, segredoDaConta: string) {
    const trava = `loja_cliente:conta:${contaId}`;
    const soltar = await segurar(
      (c) => sql`SELECT pg_advisory_lock(hashtext(${trava}))`.execute(c),
      (c) => sql`SELECT pg_advisory_unlock(hashtext(${trava}))`.execute(c),
    );
    const pagando = pagarPedidoOnline(loja, corpoDoPagar(4250), { contaId, segredoDaConta }, pix);
    await esperarAlguemTravado();
    return { pagando, soltar };
  }

  it("desligar DEPOIS da conferência do \"Pagar\": esperam o pedido, que sai com o desconto conferido; o próximo já sai sem", async () => {
    for (const mudar of [
      { nome: "desligar", fazer: (id: number) => desligarUsuario(db, dono, id) },
      // "Dar o cargo de contador" saiu daqui: desde 26/12/2026 ele não vai a quem já tem outro cargo (decisão 0041, item 9).
    ]) {
      await zerarJanelaDoCodigoDaLoja(db);
      const f = await funcionarioLigadoNaLoja();
      const pagar = await pagarParadoDepoisDaConferencia(f.contaId, f.segredo);
      const mudando = mudar.fazer(f.id);
      try {
        // A sonda S1 do revisor: antes, a mudança terminava na hora e o pedido gravava o desconto depois dela.
        expect(await resolvido(mudando), mudar.nome).toBe(false);
        expect(await vale(f.id), mudar.nome).toBe(true);
      } finally {
        await pagar.soltar();
      }
      expect((await pagar.pagando).pedido.situacao, mudar.nome).toBe("aguardando_pagamento");
      await mudando;
      expect(await gravadoNaLoja(f.contaId), mudar.nome).toEqual([{ desconto_tipo: "funcionario", desconto_centavos: 750 }]);
      expect(await vale(f.id), mudar.nome).toBe(false);
      expect(await revisar(f.contaId), mudar.nome).toMatchObject({ descontoCentavos: 0, totalCentavos: 5000 });
    }
  });

  it("tirar um cargo DEPOIS da conferência do \"Pagar\" também espera (a mesma ordem para toda mudança de cargo)", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionarioLigadoNaLoja();
    await darCargo(db, dono, f.id, { cargo: "motoboy" });
    const pagar = await pagarParadoDepoisDaConferencia(f.contaId, f.segredo);
    const tirando = tirarCargo(db, dono, f.id, { cargo: "motoboy" });
    try {
      expect(await resolvido(tirando)).toBe(false);
    } finally {
      await pagar.soltar();
    }
    expect((await pagar.pagando).pedido.situacao).toBe("aguardando_pagamento");
    await tirando;
    // Tirar o cargo não tira o desconto (fica o de atendente): o pedido e a regra seguem com ele.
    expect(await gravadoNaLoja(f.contaId)).toEqual([{ desconto_tipo: "funcionario", desconto_centavos: 750 }]);
    expect(await vale(f.id)).toBe(true);
  });

  it("desligar ANTES da conferência terminar (a chave já travada pelo desligar): o \"Pagar\" espera, vê \"não\" e recusa; nada é gravado", async () => {
    await zerarJanelaDoCodigoDaLoja(db);
    const f = await funcionarioLigadoNaLoja();
    // Para o desligar depois de travar a chave: outra conexão segura a linha da pessoa (o passo seguinte dele).
    const soltarPessoa = await segurar((c) => sql`SELECT 1 FROM usuario WHERE id = ${f.id} FOR UPDATE`.execute(c));
    let desligando: Promise<void> | undefined;
    let pagando: Promise<ErroDeRegra> | undefined;
    const c = corpoDoPagar(4250);
    try {
      desligando = desligarUsuario(db, dono, f.id);
      await esperarAlguemTravado();
      pagando = erroDe(pagarPedidoOnline(loja, c, { contaId: f.contaId, segredoDaConta: f.segredo }, pix));
      expect(await resolvido(pagando)).toBe(false);
    } finally {
      await soltarPessoa();
    }
    await desligando;
    expect((await pagando!).message).toMatch(/total mudou/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
    expect(await vale(f.id)).toBe(false);
  });

  it("sem impasse com o caixa: desligar no meio do desconto do caixa; os dois terminam, o desconto em andamento vale", async () => {
    for (const mudar of [
      { nome: "desligar", fazer: (id: number) => desligarUsuario(db, dono, id) },
      // "Dar o cargo de contador" saiu daqui: desde 26/12/2026 ele não vai a quem já tem outro cargo (decisão 0041, item 9).
    ]) {
      const f = await funcionario("atendente");
      const pedidoId = await pedidoNoCaixa();
      const outroPedido = await pedidoNoCaixa();
      // Segura o caixa logo depois da segunda conferência (a chave travada para leitura): outra transação grava, sem
      // confirmar, um desconto com a mesma chave de pedido; o caixa espera no índice único, ANTES de gravar o desconto
      // com o funcionário (que trava a linha da pessoa pela chave estrangeira).
      const chaveDoDesconto = ch();
      const soltarCaixa = await segurar(
        (c) =>
          sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por)
            VALUES (${outroPedido}, 'porcento', 1, 'Segura o caixa', ${dono.usuarioId}, ${chaveDoDesconto}, ${dono.usuarioId})`.execute(c),
      );
      const aplicando = aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: f.login, senha: SENHA_DE_TESTE }, chave: chaveDoDesconto });
      let mudando: Promise<void> | undefined;
      try {
        await esperarAlguemTravado();
        mudando = mudar.fazer(f.id);
        // A mudança espera o caixa (a chave travada para leitura até o fim da transação dele).
        expect(await resolvido(mudando), mudar.nome).toBe(false);
      } finally {
        await soltarCaixa();
      }
      // Com a ordem errada (a pessoa antes da chave), aqui um dos dois morria por impasse (deadlock detected).
      expect((await aplicando).totalCentavos, mudar.nome).toBe(3400);
      await mudando;
      expect(await vale(f.id), mudar.nome).toBe(false);
      expect(
        (await sql<{ funcionario_id: number }>`SELECT funcionario_id FROM pedido_desconto WHERE chave = ${chaveDoDesconto}`.execute(db)).rows,
        mudar.nome,
      ).toEqual([{ funcionario_id: f.id }]);
    }
  });

  it("ligar a chave enquanto a pessoa ganha o cargo de contador (dado antigo, direto no banco): o banco recusa e sai a mesma recusa (403, na auditoria), não um erro genérico", async () => {
    const f = await funcionario("atendente");
    await mudarChaveDoDesconto(db, socio, f.id, { ligado: false });
    // Para a mudança da chave depois da conferência do domínio, na trava "uma mudança por pessoa de cada vez".
    const trava = `funcionario_desconto_chave:${f.id}`;
    const soltar = await segurar(
      (c) => sql`SELECT pg_advisory_lock(hashtext(${trava}))`.execute(c),
      (c) => sql`SELECT pg_advisory_unlock(hashtext(${trava}))`.execute(c),
    );
    let ligando: Promise<ErroDeRegra> | undefined;
    try {
      ligando = erroDe(mudarChaveDoDesconto(db, socio, f.id, { ligado: true }));
      await esperarAlguemTravado();
      await cargoDeDadoAntigo(db, f.id, "contador", dono.usuarioId); // dado antigo (hoje o darCargo recusa): o gatilho da chave confere
    } finally {
      await soltar();
    }
    const e = await ligando!;
    expect([e.codigo, e.message]).toEqual(["sem_permissao", CONTADOR_SEM_DESCONTO]);
    expect(
      (
        await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${socio.usuarioId} AND acao = 'funcionarios.desconto'
          AND resultado = 'recusado' AND alvo_id = ${String(f.id)} AND detalhes->>'motivo' = 'contador_externo'`.execute(db)
      ).rows[0]!.n,
    ).toBe(1);
    expect(await chave(f.id)).toMatchObject({ ligado: false });
    expect(await vale(f.id)).toBe(false);
  });

  it("sem impasse com a mudança da chave e com a ligação pelo código: os dois terminam", async () => {
    // 1. A gerência mudando a chave (travou a chave; ainda vai gravar o histórico, que trava a pessoa pela chave estrangeira).
    const f = await funcionario("atendente");
    let gravarAgora!: () => void;
    const gravar = new Promise<void>((ok) => (gravarAgora = ok));
    let travou!: () => void;
    const travouChave = new Promise<void>((ok) => (travou = ok));
    const mudandoChave = outroDb.transaction().execute(async (trx) => {
      await sql`SELECT 1 FROM funcionario_desconto_chave WHERE usuario_id = ${f.id} FOR UPDATE`.execute(trx);
      travou();
      await gravar;
      await sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${dono.usuarioId} WHERE usuario_id = ${f.id}`.execute(trx);
    });
    await travouChave;
    const desligando = desligarUsuario(db, dono, f.id);
    try {
      expect(await resolvido(desligando)).toBe(false);
    } finally {
      gravarAgora();
    }
    await mudandoChave;
    await desligando;
    expect(await historico(f.id)).toEqual([{ antes: true, depois: false, por: dono.usuarioId }]);
    expect(await vale(f.id)).toBe(false);

    // 2. A ligação da conta da loja pelo código (travou a chave para leitura; ainda vai gravar o vínculo, que trava a pessoa
    //    pela chave estrangeira): parada na trava da conta, logo antes de gravar.
    await zerarJanelaDoCodigoDaLoja(db);
    const g = await funcionario("atendente");
    const { codigo } = await gerarMeuCodigoDaLoja(db, await atorDoCargo(db, "atendente", g.login), {});
    const conta = await novaConta();
    const trava = `cliente_funcionario_conta:${conta.contaId}`;
    const soltarConta = await segurar(
      (c) => sql`SELECT pg_advisory_lock(hashtext(${trava}))`.execute(c),
      (c) => sql`SELECT pg_advisory_unlock(hashtext(${trava}))`.execute(c),
    );
    let ligando: Promise<{ funcionario: boolean }> | undefined;
    let desligandoG: Promise<void> | undefined;
    try {
      ligando = ligarContaAoFuncionario(loja, conta.segredo, { codigo }, origem);
      await esperarAlguemTravado();
      desligandoG = desligarUsuario(db, dono, g.id);
      expect(await resolvido(desligandoG)).toBe(false);
    } finally {
      await soltarConta();
    }
    expect((await ligando!).funcionario).toBe(true);
    await desligandoG;
    // Desligado depois de ligar: o vínculo fica, mas não vale.
    expect((await sql<{ vale: boolean }>`SELECT vale FROM loja_funcionario_da_conta(${conta.contaId})`.execute(loja)).rows).toEqual([{ vale: false }]);
  });
});

describe("migração 0080: o valor inicial, a ida, a volta e a ida", () => {
  it("\"sim\" para os ativos com cargo, menos quem só é contador; sem cargo, desligado e o autor técnico ficam \"não\" (sem linha, e seguem o padrão de quem entra novo se ganharem cargo); a volta recusa com tentativa \"sem_desconto\" ou mudança gravada", async () => {
    const base = new URL(urlDoBancoDeTeste());
    const proprio = new URL(base.href);
    proprio.pathname = `/${decodeURIComponent(base.pathname.slice(1)).replace(/_teste$/, "")}_m0080_teste`;
    const url = proprio.href;
    // Só até a 0079 (a de antes): a ida aplica só a 0080, e as de depois não entram no teste (antes, todas iam e voltavam).
    await recriarBancoDeTeste(url, "0079");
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
      // Com linha: os ativos com cargo vigente ("sim", menos quem só é contador). Sem linha (vale "não"): sem cargo vigente,
      // desligado e o autor técnico (revisão da 0062, H2).
      const esperado = { atendente: true, dono: true, soContador: false, contadorECaixa: true };
      const semLinha = { semCargo: ids.semCargo, desligado: ids.desligado, tecnico };
      const conferir = async () => {
        const r = new Map(
          (await sql<{ usuario_id: number; ligado: boolean; origem: string }>`SELECT usuario_id, ligado, origem FROM funcionario_desconto_chave`.execute(m)).rows.map((x) => [x.usuario_id, x]),
        );
        for (const [k, v] of Object.entries(esperado)) expect(r.get(ids[k as keyof typeof ids]), k).toMatchObject({ ligado: v, origem: "migracao" });
        for (const [k, id] of Object.entries(semLinha)) {
          expect(r.get(id), k).toBeUndefined();
          expect((await sql<{ v: boolean }>`SELECT funcionario_tem_desconto(${id}) AS v`.execute(m)).rows[0]!.v, k).toBe(false);
        }
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM funcionario_desconto_chave_mudanca`.execute(m)).rows[0]!.n).toBe(0);
      };
      // Ida.
      expect(await migrarAteDeTeste(url, "0080", () => undefined)).toEqual(["0080"]);
      await conferir();
      // Volta (sem mudança gravada) e ida de novo: o mesmo valor inicial.
      await voltarAte0079(m);
      expect((await sql<{ x: string | null }>`SELECT to_regclass('funcionario_desconto_chave')::text AS x`.execute(m)).rows[0]!.x).toBeNull();
      expect((await sql<{ c: string }>`SELECT pg_get_constraintdef(oid) AS c FROM pg_constraint WHERE conname = 'loja_codigo_tentativa_resultado_check'`.execute(m)).rows[0]!.c).not.toMatch(/sem_desconto/);
      expect(await migrarAteDeTeste(url, "0080", () => undefined)).toEqual(["0080"]);
      await conferir();
      // Quem estava sem cargo na migração e ganha cargo depois segue o padrão de quem entra novo ("sim", com o autor).
      await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${ids.semCargo}, 'atendente', ${unidade}, ${ids.dono})`.execute(m);
      expect((await sql<{ ligado: boolean; origem: string; mudado_por: number }>`SELECT ligado, origem, mudado_por FROM funcionario_desconto_chave WHERE usuario_id = ${ids.semCargo}`.execute(m)).rows).toEqual([
        { ligado: true, origem: "cadastro", mudado_por: ids.dono },
      ]);
      // Com uma tentativa de código recusada pela chave ("sem_desconto"), a volta é recusada (o histórico não se apaga).
      await sql`INSERT INTO loja_codigo_tentativa (resultado, avaliada_em) VALUES ('sem_desconto', now())`.execute(m);
      await expect(voltarAte0079(m)).rejects.toThrow(/0080 não volta: há tentativa de código da loja recusada/);
      expect(await ultima(m)).toBe("0080");
      // Com uma mudança da gerência gravada, a volta é recusada (o histórico não se apaga).
      await sql`UPDATE funcionario_desconto_chave SET ligado = false, origem = 'gerencia', mudado_por = ${ids.dono} WHERE usuario_id = ${ids.atendente}`.execute(m);
      await expect(voltarAte0079(m)).rejects.toThrow(/0080 não volta: há mudança da chave/);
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
