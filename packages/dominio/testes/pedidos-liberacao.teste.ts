/**
 * Venda sem saldo liberada na hora (E11 parte 3; decisão 0031 item 7; RC-01 critério 3 "nenhum saldo
 * negativo sem autorização" e critério 7 "falta de insumo rastreável"). Contra PostgreSQL real. Só
 * dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  conferirEstoque,
  cpfFicticio, criarUsuario,
  desligarUsuario,
  enviarRodada,
  entrar,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  marcarAcabou,
  registrarEntrada,
  reservarRodada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let dono: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
// Pessoas próprias deste arquivo: os testes de senha errada bloqueiam o login delas.
const pessoa = async (cargo: string, extra: Record<string, unknown> = {}) => {
  const login = `lib.${cargo.slice(0, 6)}.${sufixo}.${++n}`;
  const u = await criarUsuario(db, cargo === "gerente_geral" ? dono : gerente, { cpf: cpfFicticio(), nome: `Teste ${cargo} ${n}`, login, senha: SENHA_DE_TESTE, cargo, ...extra });
  return { id: u.id, login, nome: u.nome };
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Liberação ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa L ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Pedido de balcão com 2 pratos que gastam 150 g de carne cada; há `temCarne` g em uso. */
async function pedidoSemSaldo(temCarne: string, ator: Ator = atendente) {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  if (temCarne !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: temCarne, local: "em_uso", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const { pedidoId } = await abrirPedido(db, ator, { tipo: "balcao" });
  const { rodadaId } = await lancarItem(db, ator, { pedidoId, produtoId: prato.id, quantidade: 2 });
  return { carne, pedidoId, rodadaId };
}
const total = async (ingredienteId: number) => (await estoqueDoItem(db, gerente, { ingredienteId })).total;
const conta = async (consulta: ReturnType<typeof sql<{ n: string }>>) => Number((await consulta.execute(db)).rows[0]!.n);

describe("vender sem saldo com liberação (decisão 0031 item 7)", () => {
  it("sem liberação recusa e sugere liberar; o supervisor libera com a senha: baixa o que há, registra a falta e quem liberou", async () => {
    const sup = await pessoa("supervisor");
    const { carne, pedidoId, rodadaId } = await pedidoSemSaldo("100");
    const recusa = await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId }));
    expect(recusa.codigo).toBe("conflito");
    expect(recusa.message).toMatch(/O supervisor ou o gerente pode liberar com a senha/);
    const r = await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: sup.login, senha: SENHA_DE_TESTE } });
    expect(r.repetido).toBe(false);
    expect(r.tickets).toHaveLength(1);
    // Baixou o que havia (100 g), nunca negativo; faltaram 200 g, registrados no movimento.
    expect(await total(carne)).toBe("0");
    const mi = await sql<{ faltou: string }>`SELECT mi.faltou::text AS faltou FROM estoque_movimento_item mi JOIN estoque_item e ON e.id = mi.item_id
      WHERE mi.movimento_id = ${r.movimentoId}::bigint AND e.ingrediente_id = ${carne}`.execute(db);
    expect(mi.rows.map((x) => Number(x.faltou))).toEqual([200]);
    // Quem liberou e o que faltou (só nomes: quanto faltou não aparece para quem lança).
    const nomeDaCarne = (await sql<{ nome: string }>`SELECT nome FROM ingrediente WHERE id = ${carne}`.execute(db)).rows[0]!.nome;
    expect(r.liberacao).toStrictEqual({ usuarioId: sup.id, nome: sup.nome, faltaram: [nomeDaCarne] });
    const lib = await sql<{ autorizado_por: number }>`SELECT autorizado_por FROM pedido_rodada_liberacao WHERE rodada_id = ${rodadaId}`.execute(db);
    expect(lib.rows).toEqual([{ autorizado_por: sup.id }]);
    expect((await sql<{ cargo: string }>`SELECT cargo FROM pedido_rodada_liberacao WHERE rodada_id = ${rodadaId}`.execute(db)).rows).toEqual([{ cargo: "supervisor" }]);
    const aud = await sql<{ usuario_id: number; resultado: string }>`SELECT usuario_id, resultado FROM auditoria
      WHERE acao = 'caixa.autorizar' AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodadaId)} ORDER BY id`.execute(db);
    expect(aud.rows).toEqual([{ usuario_id: sup.id, resultado: "permitido" }]);
    // Reenviar (com ou sem liberação) devolve o mesmo resultado: nenhuma baixa nem liberação nova.
    const de2 = await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: sup.login, senha: SENHA_DE_TESTE } });
    const de3 = await enviarRodada(db, atendente, { pedidoId, rodadaId });
    // Reenvio com senha errada: devolve o gravado e nem confere a senha (não conta tentativa).
    const de4 = await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: sup.login, senha: "senha-errada-123" } });
    expect((await sql<{ senha_erros: number }>`SELECT senha_erros FROM usuario WHERE id = ${sup.id}`.execute(db)).rows[0]!.senha_erros).toBe(0);
    for (const x of [de2, de3, de4]) expect(x).toMatchObject({ repetido: true, movimentoId: r.movimentoId, liberacao: r.liberacao });
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)} AND id >= ${r.movimentoId}::bigint`)).toBe(1);
  });

  it("sócio gerente no aparelho de outra pessoa: a senha sozinha não libera (segundo fator, decisão 0041); recusa registrada e nada gravado", async () => {
    const socio = await pessoa("gerente_geral");
    const a = await pedidoSemSaldo("0");
    const e = await erroDe(enviarRodada(db, atendente, { pedidoId: a.pedidoId, rodadaId: a.rodadaId, liberacao: { login: socio.login, senha: SENHA_DE_TESTE } }));
    expect([e.codigo, e.message]).toEqual(["sem_permissao", expect.stringMatching(/segundo fator/)]);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_rodada_liberacao WHERE rodada_id = ${a.rodadaId}`)).toBe(0);
    const rec = await sql<{ motivo: string }>`SELECT detalhes->>'motivo' AS motivo FROM auditoria WHERE usuario_id = ${socio.id} AND acao = 'caixa.autorizar' ORDER BY id DESC LIMIT 1`.execute(db);
    expect(rec.rows[0]?.motivo).toBe("segundo_fator");
  });

  it("outra pessoa com segundo fator confirmado (sócio investidor, administrador) lança e digita a senha do sócio gerente: recusa", async () => {
    const socio = await pessoa("gerente_geral");
    for (const cargo of ["dono", "administrador"]) {
      const quemLanca = await atorDoCargo(db, cargo);
      expect(quemLanca.segundoFator).toBe("ok");
      const a = await pedidoSemSaldo("0", quemLanca);
      const e = await erroDe(enviarRodada(db, quemLanca, { pedidoId: a.pedidoId, rodadaId: a.rodadaId, liberacao: { login: socio.login, senha: SENHA_DE_TESTE } }));
      expect([e.codigo, e.message], cargo).toEqual(["sem_permissao", expect.stringMatching(/segundo fator/)]);
      expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_rodada_liberacao WHERE rodada_id = ${a.rodadaId}`)).toBe(0);
      const rec = await sql<{ motivo: string; pedido_por: string }>`SELECT detalhes->>'motivo' AS motivo, detalhes->>'pedidoPor' AS pedido_por FROM auditoria
        WHERE usuario_id = ${socio.id} AND acao = 'caixa.autorizar' ORDER BY id DESC LIMIT 1`.execute(db);
      expect(rec.rows[0]).toEqual({ motivo: "segundo_fator", pedido_por: String(quemLanca.usuarioId) });
    }
  });

  it("sessão do sócio gerente com o segundo fator pendente não libera a própria venda", async () => {
    const socio = await pessoa("gerente_geral");
    const ok = await atorDoCargo(db, "gerente_geral", socio.login); // confirma o segundo fator nesta sessão
    const a = await pedidoSemSaldo("0", ok);
    const pendente = (await entrar(db, { login: socio.login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
    expect(pendente.segundoFator).toBe("pendente");
    const e = await erroDe(enviarRodada(db, pendente, { pedidoId: a.pedidoId, rodadaId: a.rodadaId, liberacao: { login: socio.login, senha: SENHA_DE_TESTE } }));
    expect(e.codigo).toBe("segundo_fator");
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_rodada_liberacao WHERE rodada_id = ${a.rodadaId}`)).toBe(0);
    expect(await total(a.carne)).toBe("0");
  });

  it("sócio gerente na própria sessão, com o segundo fator confirmado, libera a própria venda sem saldo", async () => {
    const socio = await pessoa("gerente_geral");
    const ator = await atorDoCargo(db, "gerente_geral", socio.login);
    expect(ator.segundoFator).toBe("ok");
    const a = await pedidoSemSaldo("0", ator);
    const r = await enviarRodada(db, ator, { pedidoId: a.pedidoId, rodadaId: a.rodadaId, liberacao: { login: socio.login, senha: SENHA_DE_TESTE } });
    expect(r.liberacao?.usuarioId).toBe(socio.id);
    const gravado = (await sql<{ cargo: string; autorizado_por: number }>`SELECT cargo, autorizado_por FROM pedido_rodada_liberacao WHERE rodada_id = ${a.rodadaId}`.execute(db)).rows;
    expect(gravado).toEqual([{ cargo: "gerente_geral", autorizado_por: socio.id }]);
  });

  it("o gerente também libera; com saldo suficiente a liberação não fica registrada", async () => {
    const ger = await pessoa("gerente");
    const a = await pedidoSemSaldo("0");
    const r = await enviarRodada(db, atendente, { pedidoId: a.pedidoId, rodadaId: a.rodadaId, liberacao: { login: ger.login, senha: SENHA_DE_TESTE } });
    expect(r.liberacao?.usuarioId).toBe(ger.id);
    expect(await total(a.carne)).toBe("0");
    const b = await pedidoSemSaldo("1000");
    const r2 = await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId, liberacao: { login: ger.login, senha: SENHA_DE_TESTE } });
    expect(r2.liberacao).toBeNull();
    expect(await total(b.carne)).toBe("700");
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_rodada_liberacao WHERE rodada_id = ${b.rodadaId}`)).toBe(0);
  });

  it("atendente, caixa e cozinheira não liberam; supervisor de outra loja também não; nada é gravado", async () => {
    const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
    const filial = (await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `Filial L ${sufixo}` }).returning("id").executeTakeFirstOrThrow()).id;
    const supFora = await pessoa("supervisor");
    // Tira o supervisor desta loja: fica só com o cargo da filial.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${supFora.id}, 'supervisor', ${filial}, ${dono.usuarioId})`.execute(db);
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${dono.usuarioId} WHERE usuario_id = ${supFora.id} AND unidade_id <> ${filial}`.execute(db);
    const { carne, pedidoId, rodadaId } = await pedidoSemSaldo("100");
    // Dono e administrador entram com segundo fator: a liberação só com a senha não vale para eles.
    const donoLogin = (await sql<{ login: string }>`SELECT login FROM usuario WHERE id = ${dono.usuarioId}`.execute(db)).rows[0]!.login;
    const eDono = await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: donoLogin, senha: SENHA_DE_TESTE } }));
    expect(eDono.codigo).toBe("sem_permissao");
    for (const cargo of ["atendente", "caixa", "cozinheira"]) {
      const p = await pessoa(cargo);
      const e = await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: p.login, senha: SENHA_DE_TESTE } }));
      expect([cargo, e.codigo, e.message]).toEqual([cargo, "sem_permissao", "Só o supervisor ou o gerente desta loja libera venda sem saldo."]);
    }
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: supFora.login, senha: SENHA_DE_TESTE } }))).codigo).toBe("sem_permissao");
    expect(await total(carne)).toBe("100");
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_rodada WHERE id = ${rodadaId} AND estado = 'enviada'`)).toBe(0);
    expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'caixa.autorizar' AND resultado = 'recusado' AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodadaId)}`)).toBe(5);
  });

  it("senha errada não desconecta quem lança; 5 erros bloqueiam o login de quem libera (o mesmo bloqueio do login)", async () => {
    const sup = await pessoa("supervisor");
    const { pedidoId, rodadaId } = await pedidoSemSaldo("0");
    for (let i = 0; i < 5; i++) {
      const e = await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: sup.login, senha: "senha-errada-123" } }));
      expect(e.codigo).toBe(i < 4 ? "sem_permissao" : "bloqueado");
      if (i < 4) expect(e.message).toBe("Login ou senha de quem libera incorretos.");
    }
    // Agora nem a senha certa passa (bloqueado por 15 minutos), e o login dele também está bloqueado.
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: sup.login, senha: SENHA_DE_TESTE } }))).codigo).toBe("bloqueado");
    expect((await erroDe(entrar(db, { login: sup.login, senha: SENHA_DE_TESTE }, { ip: null, agente: null }))).codigo).toBe("bloqueado");
    // Cada tentativa fica com quem pediu e qual rodada (quem errou a senha de outra pessoa aparece).
    const tentativas = await sql<{ detalhes: Record<string, unknown> }>`SELECT detalhes FROM auditoria
      WHERE acao = 'caixa.autorizar' AND usuario_id = ${sup.id} AND resultado IN ('falhou', 'recusado')
        AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodadaId)} ORDER BY id`.execute(db);
    expect(tentativas.rows.length).toBeGreaterThanOrEqual(6);
    for (const t of tentativas.rows) expect(t.detalhes).toMatchObject({ pedidoPor: atendente.usuarioId, pedidoId, rodadaId, operacao: "venda_sem_saldo" });
    // Login que não existe responde igual à senha errada.
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: `ninguem.${sufixo}`, senha: SENHA_DE_TESTE } }))).message).toBe("Login ou senha de quem libera incorretos.");
    // Formato inválido.
    for (const liberacao of [{ login: sup.login }, { login: sup.login, senha: SENHA_DE_TESTE, extra: 1 }, "x"])
      expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao }))).codigo).toBe("dados_invalidos");
  });

  it("pedido de delivery não é liberado sem saldo (canal rígido)", async () => {
    const sup = await pessoa("supervisor");
    const { pedidoId, rodadaId } = await pedidoSemSaldo("0");
    // Um pedido de delivery (o canal ainda não tem tela; gravado direto para testar a regra).
    const outro = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${atendente.unidadeId}, 'retirada', 'delivery', ${atendente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    const item = await sql<{ produto_id: number }>`SELECT produto_id FROM pedido_item WHERE rodada_id = ${rodadaId}`.execute(db);
    const { rodadaId: r2 } = await lancarItem(db, atendente, { pedidoId: outro, produtoId: item.rows[0]!.produto_id, quantidade: 1 });
    const e = await erroDe(enviarRodada(db, atendente, { pedidoId: outro, rodadaId: r2, liberacao: { login: sup.login, senha: SENHA_DE_TESTE } }));
    expect([e.codigo, e.message]).toEqual(["conflito", "Pedido de delivery não pode ser liberado sem saldo."]);
    // E a recusa normal do delivery não sugere liberar.
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId: outro, rodadaId: r2 }))).message).not.toMatch(/liberar/);
    expect(pedidoId).toBeGreaterThan(0);
  });

  it("a liberação só entra no envio: depois de enviada, o banco recusa acrescentar", async () => {
    const sup = await pessoa("supervisor");
    const { pedidoId, rodadaId } = await pedidoSemSaldo("1000");
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    await expect(sql`INSERT INTO pedido_rodada_liberacao (rodada_id, autorizado_por, cargo, faltas) VALUES (${rodadaId}, ${sup.id}, 'supervisor', '[{"nome":"x"}]')`.execute(db)).rejects.toThrow(/já foi enviada/);
  });

  it("o supervisor que lança libera o próprio pedido com a senha; desligado não libera", async () => {
    const sup = await pessoa("supervisor");
    const supAtor = await entrar(db, { login: sup.login, senha: SENHA_DE_TESTE }, { ip: null, agente: null });
    const a = await pedidoSemSaldo("0", supAtor.ator);
    expect((await erroDe(enviarRodada(db, supAtor.ator, { pedidoId: a.pedidoId, rodadaId: a.rodadaId }))).codigo).toBe("conflito");
    const r = await enviarRodada(db, supAtor.ator, { pedidoId: a.pedidoId, rodadaId: a.rodadaId, liberacao: { login: sup.login, senha: SENHA_DE_TESTE } });
    expect(r.liberacao?.usuarioId).toBe(sup.id);
    const outro = await pessoa("supervisor");
    await desligarUsuario(db, gerente, outro.id);
    const b = await pedidoSemSaldo("0");
    const e = await erroDe(enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: b.rodadaId, liberacao: { login: outro.login, senha: SENHA_DE_TESTE } }));
    expect([e.codigo, e.message]).toEqual(["sem_permissao", "Login ou senha de quem libera incorretos."]);
  });

  it("envio com liberação e envio sem liberação ao mesmo tempo: uma baixa, um ticket, no máximo uma liberação", async () => {
    const sup = await pessoa("supervisor");
    for (let volta = 0; volta < 3; volta++) {
      const { carne, pedidoId, rodadaId } = await pedidoSemSaldo("100");
      const r = await Promise.allSettled([
        enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: sup.login, senha: SENHA_DE_TESTE } }),
        enviarRodada(db, atendente, { pedidoId, rodadaId }),
      ]);
      // A liberada sempre passa; a outra recusa (se correu antes) ou devolve o gravado (se correu depois).
      expect(r[0].status).toBe("fulfilled");
      if (r[1].status === "rejected") expect((r[1].reason as ErroDeRegra).codigo).toBe("conflito");
      expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)} AND id >= ${(r[0] as PromiseFulfilledResult<{ movimentoId: string }>).value.movimentoId}::bigint`)).toBe(1);
      expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket WHERE rodada_id = ${rodadaId}`)).toBe(1);
      expect(await conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_rodada_liberacao WHERE rodada_id = ${rodadaId}`)).toBe(1);
      expect(await total(carne)).toBe("0");
    }
  });

  // Defeito 5 da faxina: sem tipo de produção a linha sai da área do item do estoque, e o preparo que nunca foi produzido ainda
  // não tem item no estoque. A área ia vazia e o banco recusava o detalhamento (23514): a liberação não passava.
  it("produto sem tipo de produção com preparo nunca produzido: sem liberar recusa; liberado, envia pela cozinha e registra a falta", async () => {
    const sup = await pessoa("supervisor");
    const insumo = (await salvarIngrediente(db, gerente, { nome: nome("Insumo do molho"), unidadeBase: "g", area: "cozinha" })).id;
    const preparo = async () =>
      (await salvarFicha(db, gerente, { tipo: "preparo", nome: nome("Molho nunca feito"), unidadeRendimento: "g", receita: { rende: "100", itens: [{ ingredienteId: insumo, quantidade: "100" }] } })).resumo.id;
    const pronto = async (preparoId: number, quantidade: string) => {
      const p = await salvarProduto(db, gerente, { nome: nome("Pronto"), categoriaId: cat, precoCentavos: 1000 });
      await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ preparoId, quantidade }] } });
      return p.id;
    };
    const temItemNoEstoque = (preparoId: number) => conta(sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_item WHERE preparo_id = ${preparoId}`);
    const detalhamento = async (rodadaId: number) =>
      (await sql`SELECT c.preparo_id, c.area, c.quantidade::text AS quantidade, c.exata, c.sem_baixa FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id
        WHERE i.rodada_id = ${rodadaId} ORDER BY c.id`.execute(db)).rows;

    const molho = await preparo();
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: await pronto(molho, "10"), quantidade: 3 });
    expect(await temItemNoEstoque(molho)).toBe(0);
    const recusa = await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId }));
    expect(recusa.message).toMatch(/^Não dá para enviar: sem saldo: ".*" \(precisa 30 g em Alimentos da cozinha\)\. O supervisor ou o gerente pode liberar com a senha\.$/);
    // A recusa desfez tudo: o preparo continua sem item no estoque.
    expect(await temItemNoEstoque(molho)).toBe(0);
    const r = await enviarRodada(db, atendente, { pedidoId, rodadaId, liberacao: { login: sup.login, senha: SENHA_DE_TESTE } });
    expect(r.liberacao).toMatchObject({ usuarioId: sup.id });
    expect(r.tickets).toEqual([]);
    expect(await detalhamento(rodadaId)).toEqual([{ preparo_id: molho, area: "cozinha", quantidade: "30.0000", exata: "30/1", sem_baixa: null }]);
    // Uma baixa só, sem saldo negativo: faltaram os 30 g, na área da cozinha. Reenviar não baixa de novo.
    const mov = await sql<{ faltou: string }>`SELECT mi.faltou::text AS faltou FROM estoque_movimento_item mi JOIN estoque_item e ON e.id = mi.item_id
      WHERE mi.movimento_id = ${r.movimentoId}::bigint AND e.preparo_id = ${molho}`.execute(db);
    expect(mov.rows.map((x) => Number(x.faltou))).toEqual([30]);
    expect((await sql<{ faltas: { area: string }[] }>`SELECT faltas FROM pedido_rodada_liberacao WHERE rodada_id = ${rodadaId}`.execute(db)).rows[0]!.faltas.map((f) => f.area)).toEqual(["cozinha"]);
    expect((await estoqueDoItem(db, gerente, { preparoId: molho })).total).toBe("0");
    expect(await enviarRodada(db, atendente, { pedidoId, rodadaId })).toMatchObject({ repetido: true, movimentoId: r.movimentoId });

    // Quantidade que arredonda para zero (só detalhamento, nada a baixar): passa sem liberação, pelo mesmo motivo.
    const tempero = await preparo();
    const b = await abrirPedido(db, atendente, { tipo: "balcao" });
    const p2 = await salvarProduto(db, gerente, { nome: nome("Pronto"), categoriaId: cat, precoCentavos: 1000 });
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: p2.id, receita: { rende: "1000", itens: [{ preparoId: tempero, quantidade: "0.001" }] } });
    const lb = await lancarItem(db, atendente, { pedidoId: b.pedidoId, produtoId: p2.id, quantidade: 1 });
    expect((await enviarRodada(db, atendente, { pedidoId: b.pedidoId, rodadaId: lb.rodadaId })).movimentoId).toBeNull();
    expect(await detalhamento(lb.rodadaId)).toEqual([{ preparo_id: tempero, area: "cozinha", quantidade: "0.0000", exata: "1/1000000", sem_baixa: null }]);
  });

  // A recusa por falta (de saldo ou "acabou") fica na auditoria de quem lança; as outras recusas do envio, não.
  it("o que vai para a auditoria do envio: sem saldo, reservado para outro e acabou; as outras recusas não", async () => {
    const sup = await pessoa("supervisor");
    const recusas = async (rodadaId: number) =>
      (await sql<{ usuario_id: number; detalhes: Record<string, unknown> }>`SELECT usuario_id, detalhes FROM auditoria
        WHERE acao = 'pedidos.lancar' AND resultado = 'recusado' AND alvo_tipo = 'pedido_rodada' AND alvo_id = ${String(rodadaId)} ORDER BY id`.execute(db)).rows;
    const auditada = async (p: { pedidoId: number; rodadaId: number }, extra: Record<string, unknown> = {}) => {
      const e = await erroDe(enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: p.rodadaId, ...extra }));
      expect(await recusas(p.rodadaId)).toEqual([{ usuario_id: atendente.usuarioId, detalhes: { motivo: "sem_saldo", pedidoId: p.pedidoId, mensagem: e.message } }]);
      return e;
    };
    const liberacao = { login: sup.login, senha: SENHA_DE_TESTE };

    const semSaldo = await auditada(await pedidoSemSaldo("100"));
    expect(semSaldo.message).toMatch(/^Não dá para enviar: sem saldo: ".*" \(precisa 300 g em Alimentos da cozinha\)\. O supervisor ou o gerente pode liberar com a senha\.$/);

    // Há 1000 g, mas 900 g são de outro pedido que espera o pagamento: nem a liberação passa, e a mensagem não sugere liberar.
    const reservado = await pedidoSemSaldo("1000");
    const outro = await abrirPedido(db, atendente, { tipo: "balcao" });
    const produtoId = (await sql<{ p: number }>`SELECT produto_id AS p FROM pedido_item WHERE rodada_id = ${reservado.rodadaId}`.execute(db)).rows[0]!.p;
    const doOutro = await lancarItem(db, atendente, { pedidoId: outro.pedidoId, produtoId, quantidade: 6 });
    await reservarRodada(db, atendente, { pedidoId: outro.pedidoId, rodadaId: doOutro.rodadaId });
    const daReserva = await auditada(reservado, { liberacao });
    expect(daReserva.message).toMatch(/^Não dá para enviar: sem saldo: ".*" \(o que há está reservado para pedido aguardando pagamento\)\.$/);

    const acabou = await pedidoSemSaldo("1000");
    const doAcabou = (await sql<{ p: number }>`SELECT produto_id AS p FROM pedido_item WHERE rodada_id = ${acabou.rodadaId}`.execute(db)).rows[0]!.p;
    await marcarAcabou(db, await atorDoCargo(db, "cozinheira"), { produtoId: doAcabou });
    const doBotao = await auditada(acabou);
    expect(doBotao.message).toMatch(/^Não dá para enviar: .* Tire o item da rodada\.$/);
    expect(doBotao.message).not.toMatch(/liberar/);

    // Item de outra rodada, rodada que não existe e senha errada: recusas que não são falta.
    const comum = await pedidoSemSaldo("1000");
    await erroDe(enviarRodada(db, atendente, { pedidoId: comum.pedidoId, rodadaId: comum.rodadaId, itens: [doOutro.itemId] }));
    await erroDe(enviarRodada(db, atendente, { pedidoId: outro.pedidoId, rodadaId: comum.rodadaId }));
    await erroDe(enviarRodada(db, atendente, { pedidoId: comum.pedidoId, rodadaId: comum.rodadaId, liberacao: { login: sup.login, senha: "senha-errada-123" } }));
    expect(await recusas(comum.rodadaId)).toEqual([]);
  });

  it("a recusa por falta leva o sinal em `dados`: a tela só oferece liberar quando a senha resolve", async () => {
    const sinal = async (canal: "loja" | "delivery", acabou: boolean) => {
      const p = await pedidoSemSaldo("0");
      const produtoId = (await sql<{ p: number }>`SELECT produto_id AS p FROM pedido_item WHERE rodada_id = ${p.rodadaId}`.execute(db)).rows[0]!.p;
      let alvo = { pedidoId: p.pedidoId, rodadaId: p.rodadaId };
      if (canal === "delivery") {
        const pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${atendente.unidadeId}, 'retirada', 'delivery', ${atendente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
        alvo = { pedidoId, rodadaId: (await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 })).rodadaId };
      }
      if (acabou) await marcarAcabou(db, await atorDoCargo(db, "cozinheira"), { produtoId });
      const e = await erroDe(enviarRodada(db, atendente, alvo));
      expect(e.message.endsWith("pode liberar com a senha.")).toBe(e.dados?.podeLiberar);
      return e.dados;
    };
    expect(await sinal("loja", false)).toEqual({ recusaPorFalta: true, podeLiberar: true });
    expect(await sinal("delivery", false)).toEqual({ recusaPorFalta: true, podeLiberar: false });
    expect(await sinal("loja", true)).toEqual({ recusaPorFalta: true, podeLiberar: false });
  });
});
