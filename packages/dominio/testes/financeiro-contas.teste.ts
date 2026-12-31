/**
 * Base do financeiro completo (E30 PR 1; RC-15; decisão 0079; migração 0185), contra PostgreSQL real: as contas onde o
 * dinheiro fica (banco, cartão de crédito da empresa e cofre), o saldo inicial lançado à mão (vale o último, nada se apaga,
 * o mesmo envio duas vezes grava uma vez só, também ao mesmo tempo) e o plano de contas em dois níveis (só se desativa; a
 * fixa não se desativa; o banco confere as mesmas regras). Permissões: ver com financeiro.ver; cadastrar e mudar as contas e
 * lançar o saldo inicial com financeiro.contas_gerenciar (D1: sócios, administrador e programador; o cargo Financeiro não);
 * mudar o plano de contas com financeiro.gerenciar. Gerente (não sócio), caixa, supervisor, atendente e contador recusados,
 * com a recusa na auditoria.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  consultarAuditoria,
  pode,
  lancarSaldoInicial,
  listarContasFinanceiras,
  salvarCategoriaDoPlano,
  salvarContaFinanceira,
  verPlanoDeContas,
  type Ator,
  type ContaFinanceira,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let investidor: Ator;
let adm: Ator;
let financeiro: Ator;
let programador: Ator;
let hoje: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nomeNovo = (base: string) => `${base} ${sufixo} ${++n}`;

const contaPorNome = (contas: ContaFinanceira[], nome: string) => contas.find((c) => c.nome === nome)!;
const saldosNoBanco = async (contaId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_saldo_inicial WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.n;
const recusasNaAuditoria = async (usuarioId: number, alvo: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${usuarioId} AND resultado = 'recusado' AND alvo_tipo = ${alvo}`.execute(db)).rows[0]!.n;
/** O erro do banco (o gatilho ou a restrição), para conferir que ele também recusa por fora do domínio. */
async function erroDoBanco(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("era esperado um erro do banco e a ação foi aceita");
}

async function novaConta(quem: Ator, campos: Record<string, unknown>): Promise<ContaFinanceira> {
  const nome = campos.nome as string;
  return contaPorNome((await salvarContaFinanceira(db, quem, campos)).contas, nome);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  investidor = await atorDoCargo(db, "dono");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  programador = await atorDoCargo(db, "programador");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.d;
});
afterAll(async () => {
  await db.destroy();
});

describe("permissões (RC-12, decisão 0041): caixa e gerente que não é sócio não entram no financeiro", () => {
  it("quem não tem financeiro.ver nem financeiro.gerenciar é recusado em tudo, e a recusa fica na auditoria", async () => {
    for (const cargo of ["gerente", "caixa", "supervisor", "atendente", "contador", "cozinheira", "motoboy"]) {
      const a = await atorDoCargo(db, cargo);
      const antes = await recusasNaAuditoria(a.usuarioId, "fin_conta");
      expect((await erroDe(listarContasFinanceiras(db, a))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(salvarContaFinanceira(db, a, { tipo: "banco", nome: nomeNovo("Intrusa") }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(lancarSaldoInicial(db, a, { contaId: 1, data: hoje, valorCentavos: 1, motivo: "teste" }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(verPlanoDeContas(db, a))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(salvarCategoriaDoPlano(db, a, { tipo: "despesa", nome: nomeNovo("Intrusa") }))).codigo, cargo).toBe("sem_permissao");
      expect(await recusasNaAuditoria(a.usuarioId, "fin_conta"), cargo).toBe(antes + 2);
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta WHERE nome LIKE ${`Intrusa ${sufixo}%`}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_categoria WHERE nome LIKE ${`Intrusa ${sufixo}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("os sócios, o administrador e o programador veem e cadastram as contas", async () => {
    for (const a of [socio, investidor, adm, programador]) {
      const nome = nomeNovo("Conta de");
      const c = await novaConta(a, { tipo: "banco", nome, instituicao: "Banco fictício" });
      expect(c.ativa).toBe(true);
      const lista = await listarContasFinanceiras(db, a);
      expect(lista.podeMudar).toBe(true);
      expect(contaPorNome(lista.contas, nome).atualizadoPor).toBeTruthy();
      const plano = await verPlanoDeContas(db, a);
      expect(plano.podeMudar).toBe(true);
    }
  });

  it("D1 (responsável, 29/12/2026: \"Administrador e sócios\"): o cargo Financeiro vê as contas e mexe no plano, mas não cadastra conta nem lança saldo inicial", async () => {
    const c = await novaConta(socio, { tipo: "banco", nome: nomeNovo("Só dos sócios"), instituicao: "Banco fictício" });
    const lista = await listarContasFinanceiras(db, financeiro);
    expect(lista.podeMudar).toBe(false);
    expect(lista.contas.some((x) => x.id === c.id)).toBe(true);
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${financeiro.usuarioId} AND resultado = 'recusado' AND acao = 'financeiro.contas_gerenciar'`.execute(db)).rows[0]!.n;
    expect((await erroDe(salvarContaFinanceira(db, financeiro, { tipo: "banco", nome: nomeNovo("Do financeiro") }))).codigo).toBe("sem_permissao");
    expect((await erroDe(salvarContaFinanceira(db, financeiro, { id: c.id, nome: nomeNovo("Mudada pelo financeiro") }))).codigo).toBe("sem_permissao");
    expect((await erroDe(lancarSaldoInicial(db, financeiro, { contaId: c.id, data: hoje, valorCentavos: 1, motivo: "Do financeiro" }))).codigo).toBe("sem_permissao");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${financeiro.usuarioId} AND resultado = 'recusado' AND acao = 'financeiro.contas_gerenciar'`.execute(db)).rows[0]!.n).toBe(antes + 3);
    expect(await saldosNoBanco(c.id)).toBe(0);
    // O plano de contas continua com o financeiro (H1 do plano: "editável pelos sócios e pelo financeiro").
    expect((await verPlanoDeContas(db, financeiro)).podeMudar).toBe(true);
  });
});

describe("contas onde o dinheiro fica", () => {
  it("banco, cartão de crédito e cofre; um cofre só por loja; o tipo nunca muda", async () => {
    const itau = await novaConta(socio, { tipo: "banco", nome: nomeNovo("Itaú fictício"), instituicao: "Itaú" });
    expect(itau.tipo).toBe("banco");
    const cartao = await novaConta(socio, { tipo: "cartao_credito", nome: nomeNovo("Cartão da empresa"), instituicao: "Banco fictício", diaFechamento: 5, diaVencimento: 12 });
    expect([cartao.diaFechamento, cartao.diaVencimento]).toEqual([5, 12]);
    const cofre = await novaConta(socio, { tipo: "cofre", nome: nomeNovo("Cofre da loja") });
    expect(cofre.instituicao).toBeNull();
    const outro = await erroDe(salvarContaFinanceira(db, socio, { tipo: "cofre", nome: nomeNovo("Outro cofre") }));
    expect([outro.codigo, outro.message]).toEqual(["conflito", "A loja já tem o cofre cadastrado."]);
    expect((await erroDe(salvarContaFinanceira(db, socio, { id: itau.id, tipo: "cofre" }))).message).toContain("O tipo da conta não muda");
    expect((await erroDoBanco(sql`UPDATE fin_conta SET tipo = 'cofre' WHERE id = ${itau.id}`.execute(db)))).toContain("não mudam");
  });

  it("confere os campos: dias só no cartão, cofre sem banco, nome repetido, valores do formato", async () => {
    expect((await erroDe(salvarContaFinanceira(db, socio, { tipo: "banco", nome: nomeNovo("Com dia"), diaVencimento: 10 }))).message).toContain("só do cartão");
    expect((await erroDe(salvarContaFinanceira(db, socio, { tipo: "cofre", nome: nomeNovo("Cofre com banco"), instituicao: "Itaú" }))).message).toContain("não tem banco");
    expect((await erroDe(salvarContaFinanceira(db, socio, { tipo: "cartao_credito", nome: nomeNovo("Dia 32"), diaFechamento: 32 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(salvarContaFinanceira(db, socio, { tipo: "banco" }))).message).toContain("nome");
    expect((await erroDe(salvarContaFinanceira(db, socio, { nome: nomeNovo("Sem tipo") }))).message).toContain("tipo");
    expect((await erroDe(salvarContaFinanceira(db, socio, { tipo: "banco", nome: "X\u0007y" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(salvarContaFinanceira(db, socio, { tipo: "banco", nome: nomeNovo("Extra"), saldo: 10 }))).codigo).toBe("dados_invalidos");
    const nome = nomeNovo("Unicred fictícia");
    await novaConta(socio, { tipo: "banco", nome });
    const repetida = await erroDe(salvarContaFinanceira(db, adm, { tipo: "banco", nome: `  ${nome.toUpperCase()} ` }));
    expect(repetida.codigo).toBe("conflito");
    expect(repetida.message).toContain("Já existe uma conta com esse nome");
  });

  it("mudar só o que veio, com o antes e o depois na auditoria; desativar não apaga; o banco recusa apagar", async () => {
    const c = await novaConta(socio, { tipo: "cartao_credito", nome: nomeNovo("Cartão a mudar"), instituicao: "Banco A" });
    const novoNome = nomeNovo("Cartão mudado");
    const depois = contaPorNome((await salvarContaFinanceira(db, adm, { id: c.id, nome: novoNome, diaVencimento: 20 })).contas, novoNome);
    expect([depois.instituicao, depois.diaFechamento, depois.diaVencimento, depois.ativa]).toEqual(["Banco A", null, 20, true]);
    const aud = (
      await sql<{ usuario_id: number; detalhes: { operacao: string; antes: Record<string, unknown>; depois: Record<string, unknown> } }>`
        SELECT usuario_id, detalhes FROM auditoria WHERE alvo_tipo = 'fin_conta' AND alvo_id = ${String(c.id)} AND resultado = 'permitido' ORDER BY id`.execute(db)
    ).rows;
    expect(aud.map((l) => l.detalhes.operacao)).toEqual(["criar_conta", "mudar_conta"]);
    expect(aud[1]!.usuario_id).toBe(adm.usuarioId);
    expect(aud[1]!.detalhes.antes).toEqual({ nome: c.nome, diaVencimento: null });
    expect(aud[1]!.detalhes.depois).toEqual({ nome: novoNome, diaVencimento: 20 });
    // Nada diferente, nada gravado.
    await salvarContaFinanceira(db, adm, { id: c.id, nome: novoNome });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'fin_conta' AND alvo_id = ${String(c.id)} AND resultado = 'permitido'`.execute(db)).rows[0]!.n).toBe(2);
    // null limpa; desativar não apaga.
    const desativada = contaPorNome((await salvarContaFinanceira(db, socio, { id: c.id, instituicao: null, ativa: false })).contas, novoNome);
    expect([desativada.instituicao, desativada.ativa]).toEqual([null, false]);
    expect((await erroDoBanco(sql`DELETE FROM fin_conta WHERE id = ${c.id}`.execute(db)))).toBeTruthy();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta WHERE id = ${c.id}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await erroDe(salvarContaFinanceira(db, socio, { id: 2_000_000_000, nome: nomeNovo("Fantasma") }))).codigo).toBe("nao_encontrado");
  });
});

describe("saldo inicial (resposta R7: manual)", () => {
  it("vale o último; o anterior fica no histórico; motivo, autor e data; nada se muda nem se apaga no banco", async () => {
    const c = await novaConta(socio, { tipo: "banco", nome: nomeNovo("Saldo"), instituicao: "Mercado Pago" });
    expect(c.saldoInicial).toBeNull();
    let conta = contaPorNome((await lancarSaldoInicial(db, adm, { contaId: c.id, data: "2026-12-01", valorCentavos: 1_234_56, motivo: "Saldo do extrato fictício" })).contas, c.nome);
    expect(conta.saldoInicial).toMatchObject({ data: "2026-12-01", valorCentavos: 1_234_56, motivo: "Saldo do extrato fictício" });
    conta = contaPorNome((await lancarSaldoInicial(db, socio, { contaId: c.id, data: "2026-12-01", valorCentavos: -5_00, motivo: "Corrigido: estava no limite" })).contas, c.nome);
    expect(conta.saldoInicial).toMatchObject({ valorCentavos: -5_00, motivo: "Corrigido: estava no limite" });
    expect(conta.saldosAnteriores.map((s) => s.valorCentavos)).toEqual([1_234_56]);
    expect(await saldosNoBanco(c.id)).toBe(2);
    const aud = (await sql<{ detalhes: { antes: unknown } }>`SELECT detalhes FROM auditoria WHERE alvo_tipo = 'fin_conta_saldo_inicial' AND detalhes->>'contaId' = ${String(c.id)} ORDER BY id`.execute(db)).rows;
    expect(aud.map((l) => l.detalhes.antes)).toEqual([null, { data: "2026-12-01", valorCentavos: 1_234_56 }]);
    expect(await erroDoBanco(sql`UPDATE fin_conta_saldo_inicial SET valor_centavos = 1 WHERE conta_id = ${c.id}`.execute(db))).toBeTruthy();
    expect(await erroDoBanco(sql`DELETE FROM fin_conta_saldo_inicial WHERE conta_id = ${c.id}`.execute(db))).toBeTruthy();
    expect(await saldosNoBanco(c.id)).toBe(2);
  });

  it("o mesmo saldo mandado de novo não grava outra vez, nem dois ao mesmo tempo (trava da conta)", async () => {
    const c = await novaConta(socio, { tipo: "banco", nome: nomeNovo("Clique duplo") });
    const envio = { contaId: c.id, data: hoje, valorCentavos: 50_000_00, motivo: "Saldo do dia" };
    // Uma conexão segura a linha da conta; os três envios chegam juntos e esperam. Sem a trava da conta no domínio, os três
    // leriam "nada lançado" e ficariam parados só no INSERT (a chave estrangeira espera a mesma linha): três saldos.
    await db.connection().execute(async (segura) => {
      await sql`BEGIN`.execute(segura);
      await sql`SELECT id FROM fin_conta WHERE id = ${c.id} FOR UPDATE`.execute(segura);
      const envios = [lancarSaldoInicial(db, socio, envio), lancarSaldoInicial(db, programador, envio), lancarSaldoInicial(db, adm, envio)];
      for (let i = 0; i < 200; i++) {
        // A visão da atividade é tirada uma vez por transação: limpa antes de cada olhada.
        await sql`SELECT pg_stat_clear_snapshot()`.execute(segura);
        const esperando = (
          await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`.execute(segura)
        ).rows[0]!.n;
        if (esperando >= 3) break;
        if (i === 199) throw new Error(`só ${esperando} dos 3 envios chegaram à trava`);
        await new Promise((r) => setTimeout(r, 25));
      }
      await sql`COMMIT`.execute(segura);
      await Promise.all(envios);
    });
    expect(await saldosNoBanco(c.id)).toBe(1);
    await lancarSaldoInicial(db, socio, envio);
    expect(await saldosNoBanco(c.id)).toBe(1);
    // Mesmo dia e valor com motivo NOVO: é outro lançamento (grava, e o motivo novo é o que vale).
    const conta = contaPorNome((await lancarSaldoInicial(db, adm, { ...envio, motivo: "Conferido com o extrato" })).contas, c.nome);
    expect(await saldosNoBanco(c.id)).toBe(2);
    expect(conta.saldoInicial).toMatchObject({ valorCentavos: 50_000_00, motivo: "Conferido com o extrato" });
    expect(conta.saldosAnteriores.map((x) => x.motivo)).toEqual(["Saldo do dia"]);
  });

  it("recusa: dia que ainda não chegou, centavos quebrados, conta desativada (também no banco), conta de outra loja, valor grande demais", async () => {
    const c = await novaConta(socio, { tipo: "banco", nome: nomeNovo("Recusas") });
    const amanha = (await sql<{ d: string }>`SELECT to_char(${hoje}::date + 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: c.id, data: amanha, valorCentavos: 1, motivo: "Futuro" }))).message).toContain("já passou");
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: c.id, data: hoje, valorCentavos: 12.5, motivo: "Quebrado" }))).message).toContain("centavos");
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: c.id, data: "2026-02-30", valorCentavos: 1, motivo: "Dia torto" }))).message).toBe("Data inválida.");
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: c.id, data: "2019-12-31", valorCentavos: 1, motivo: "Antigo" }))).message).toContain("antiga");
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: c.id, data: hoje, valorCentavos: 100_000_000_001, motivo: "Grande" }))).message).toContain("grande");
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: c.id, data: hoje, valorCentavos: 1, motivo: "  " }))).codigo).toBe("dados_invalidos");
    await salvarContaFinanceira(db, socio, { id: c.id, ativa: false });
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: c.id, data: hoje, valorCentavos: 1, motivo: "Desativada" }))).message).toContain("desativada");
    expect(await erroDoBanco(sql`INSERT INTO fin_conta_saldo_inicial (conta_id, data, valor_centavos, motivo, por) VALUES (${c.id}, ${hoje}::date, 1, 'Por fora', ${socio.usuarioId})`.execute(db))).toContain("desativada");
    // Conta de outra loja: não existe para quem está nesta.
    const outraLoja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nomeNovo("Loja B")} FROM unidade WHERE id = ${socio.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    const deFora = (
      await sql<{ id: number }>`INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES (${outraLoja}, 'banco', ${nomeNovo("Da loja B")}, ${socio.usuarioId}, ${socio.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    expect((await erroDe(lancarSaldoInicial(db, socio, { contaId: deFora, data: hoje, valorCentavos: 1, motivo: "Outra loja" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(salvarContaFinanceira(db, socio, { id: deFora, nome: nomeNovo("Pega") }))).codigo).toBe("nao_encontrado");
    expect((await listarContasFinanceiras(db, socio)).contas.some((x) => x.id === deFora)).toBe(false);
    expect(await saldosNoBanco(c.id)).toBe(0);
  });
});

describe("plano de contas gerencial (H1): dois níveis, só se desativa", () => {
  it("vem com o plano inicial: 12 grupos na ordem, com as categorias e as fixas que o sistema usa", async () => {
    const { grupos } = await verPlanoDeContas(db, financeiro);
    const iniciais = grupos.filter((g) => g.chave !== null);
    expect(iniciais.map((g) => g.nome)).toEqual([
      "Receitas",
      "Custo das vendas",
      "Pessoal",
      "Ocupação",
      "Taxas e tarifas",
      "Manutenção e materiais",
      "Marketing",
      "Serviços",
      "Impostos",
      "Financeiras",
      "Investimentos",
      "Sócios",
    ]);
    const socios = grupos.find((g) => g.chave === "socios")!;
    expect(socios.tipo).toBe("socios");
    expect(socios.categorias.filter((c) => c.chave !== null).map((c) => [c.nome, c.fixa])).toEqual([
      ["Pró-labore", true],
      ["Retiradas", true],
      ["Aportes", true],
    ]);
    const fixas = grupos.flatMap((g) => g.categorias).filter((c) => c.fixa).map((c) => c.chave).sort();
    expect(fixas).toEqual(
      [
        "custo.comida",
        "financeiras.descontos",
        "financeiras.fatura_cartao",
        "financeiras.juros",
        "financeiras.multas",
        "impostos.guias",
        "manutencao.materiais",
        "receitas.convenio",
        "receitas.delivery",
        "receitas.sorveteria",
        "receitas.vendas_casa",
        "socios.aportes",
        "socios.pro_labore",
        "socios.retiradas",
        "taxas.cartao",
        "taxas.motoboys",
      ].sort(),
    );
    for (const g of grupos) for (const c of g.categorias) expect(c.tipo, c.nome).toBe(g.tipo);
  });

  it("cria grupo e categoria (com o tipo do grupo), muda o nome, desativa e reativa; tudo na auditoria", async () => {
    let plano = await salvarCategoriaDoPlano(db, financeiro, { tipo: "despesa", nome: nomeNovo("Eventos") });
    const grupo = plano.grupos.find((g) => g.nome.startsWith(`Eventos ${sufixo}`))!;
    expect([grupo.tipo, grupo.chave, grupo.fixa, grupo.ativa]).toEqual(["despesa", null, false, true]);
    expect(plano.grupos.at(-1)!.id).toBe(grupo.id);
    plano = await salvarCategoriaDoPlano(db, socio, { grupoId: grupo.id, nome: nomeNovo("Som") });
    let cat = plano.grupos.find((g) => g.id === grupo.id)!.categorias[0]!;
    expect(cat.tipo).toBe("despesa");
    expect((await erroDe(salvarCategoriaDoPlano(db, socio, { grupoId: grupo.id, tipo: "receita", nome: nomeNovo("Tipo") }))).message).toContain("tipo do grupo");
    expect((await erroDe(salvarCategoriaDoPlano(db, socio, { grupoId: grupo.id, nome: cat.nome.toLowerCase() }))).codigo).toBe("conflito");
    const novoNome = nomeNovo("Som e luz");
    plano = await salvarCategoriaDoPlano(db, adm, { id: cat.id, nome: novoNome });
    cat = plano.grupos.find((g) => g.id === grupo.id)!.categorias[0]!;
    expect(cat.nome).toBe(novoNome);
    expect((await erroDe(salvarCategoriaDoPlano(db, adm, { id: grupo.id, ativa: false }))).message).toContain("categorias ativas");
    await salvarCategoriaDoPlano(db, adm, { id: cat.id, ativa: false });
    plano = await salvarCategoriaDoPlano(db, adm, { id: grupo.id, ativa: false });
    expect(plano.grupos.find((g) => g.id === grupo.id)!.ativa).toBe(false);
    expect((await erroDe(salvarCategoriaDoPlano(db, adm, { id: cat.id, ativa: true }))).message).toContain("reative o grupo");
    expect((await erroDe(salvarCategoriaDoPlano(db, adm, { grupoId: grupo.id, nome: nomeNovo("No desativado") }))).message).toContain("reative o grupo");
    await salvarCategoriaDoPlano(db, adm, { id: grupo.id, ativa: true });
    await salvarCategoriaDoPlano(db, adm, { id: cat.id, ativa: true });
    const ops = (await sql<{ op: string }>`SELECT detalhes->>'operacao' AS op FROM auditoria WHERE alvo_tipo = 'fin_categoria' AND alvo_id IN (${String(grupo.id)}, ${String(cat.id)}) AND resultado = 'permitido' ORDER BY id`.execute(db)).rows.map((l) => l.op);
    expect(ops).toEqual(["criar_grupo", "criar_categoria", "mudar_categoria", "mudar_categoria", "mudar_categoria", "mudar_categoria", "mudar_categoria"]);
  });

  it("recusa: terceiro nível, mudar grupo ou tipo, desativar a fixa (também no banco), apagar (no banco)", async () => {
    const { grupos } = await verPlanoDeContas(db, socio);
    const juros = grupos.flatMap((g) => g.categorias).find((c) => c.chave === "financeiras.juros")!;
    const aluguel = grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.aluguel")!;
    expect((await erroDe(salvarCategoriaDoPlano(db, socio, { grupoId: juros.id, nome: nomeNovo("Neta") }))).message).toContain("dois níveis");
    expect(await erroDoBanco(sql`INSERT INTO fin_categoria (pai_id, tipo, nome, ordem) VALUES (${juros.id}, 'despesa', ${nomeNovo("Neta no banco")}, 1)`.execute(db))).toContain("dois níveis");
    expect((await erroDe(salvarCategoriaDoPlano(db, socio, { id: aluguel.id, grupoId: juros.id }))).message).toContain("não mudam");
    expect(await erroDoBanco(sql`UPDATE fin_categoria SET tipo = 'receita' WHERE id = ${aluguel.id}`.execute(db))).toContain("não mudam");
    expect((await erroDe(salvarCategoriaDoPlano(db, socio, { id: juros.id, ativa: false }))).message).toContain("usada pelo sistema");
    expect(await erroDoBanco(sql`UPDATE fin_categoria SET ativa = false WHERE id = ${juros.id}`.execute(db))).toContain("usada pelo sistema");
    // A fixa muda de nome (e volta).
    await salvarCategoriaDoPlano(db, socio, { id: juros.id, nome: "Juros pagos" });
    await salvarCategoriaDoPlano(db, socio, { id: juros.id, nome: "Juros" });
    expect(await erroDoBanco(sql`DELETE FROM fin_categoria WHERE id = ${aluguel.id}`.execute(db))).toBeTruthy();
    expect((await erroDe(salvarCategoriaDoPlano(db, socio, { nome: nomeNovo("Sem grupo nem tipo") }))).message).toContain("Escolha o grupo");
    expect((await erroDe(salvarCategoriaDoPlano(db, socio, { id: 2_000_000_000, nome: nomeNovo("Fantasma") }))).codigo).toBe("nao_encontrado");
  });

  it("desativar o grupo e criar uma categoria nele ao mesmo tempo: nunca fica categoria ativa em grupo desativado", async () => {
    for (let i = 0; i < 5; i++) {
      const g = (await salvarCategoriaDoPlano(db, socio, { tipo: "despesa", nome: nomeNovo("Corrida") })).grupos.find((x) => x.nome === `Corrida ${sufixo} ${n}`)!;
      await Promise.allSettled([salvarCategoriaDoPlano(db, socio, { id: g.id, ativa: false }), salvarCategoriaDoPlano(db, financeiro, { grupoId: g.id, nome: nomeNovo("Filha") })]);
      const r = (
        await sql<{ ativa: boolean; filhas: number }>`SELECT g.ativa, (SELECT count(*)::int FROM fin_categoria c WHERE c.pai_id = g.id AND c.ativa) AS filhas FROM fin_categoria g WHERE g.id = ${g.id}`.execute(db)
      ).rows[0]!;
      expect(r.ativa || r.filhas === 0).toBe(true);
    }
  });
});

describe("auditoria (RC-12, decisão 0041): sem financeiro.ver, o registro do financeiro fica sem os detalhes", () => {
  it("quem vê a auditoria e não o financeiro vê quem, o quê e quando, sem valor, motivo, frase, nome nem banco da conta", async () => {
    const nome = nomeNovo("Conta secreta");
    const c = await novaConta(socio, { tipo: "banco", nome, instituicao: "Banco Escondido" });
    await lancarSaldoInicial(db, socio, { contaId: c.id, data: hoje, valorCentavos: 987_654_32, motivo: "Motivo escondido" });
    await salvarCategoriaDoPlano(db, socio, { tipo: "despesa", nome: nomeNovo("Grupo escondido") });
    const doFinanceiro = (l: { alvoTipo: string | null }) => typeof l.alvoTipo === "string" && l.alvoTipo.startsWith("fin_");
    // Os sócios veem tudo.
    const doSocio = (await consultarAuditoria(db, investidor, { usuarioId: socio.usuarioId, limite: 200 })).filter(doFinanceiro);
    expect(doSocio.map((l) => l.alvoTipo)).toEqual(expect.arrayContaining(["fin_conta", "fin_conta_saldo_inicial", "fin_categoria"]));
    expect(JSON.stringify(doSocio)).toContain("Banco Escondido");
    expect(JSON.stringify(doSocio)).toContain("R$ 987.654,32");
    // Todo cargo que vê a auditoria e não vê o financeiro (pela matriz de hoje, só o gerente que não é sócio).
    const semFinanceiro = CARGOS.filter((cargo) => pode(cargo, "auditoria.ver") && !pode(cargo, "financeiro.ver"));
    expect(semFinanceiro).toContain("gerente");
    for (const cargo of semFinanceiro) {
      const a = await atorDoCargo(db, cargo);
      const vistos = (await consultarAuditoria(db, a, { usuarioId: socio.usuarioId, limite: 200 })).filter(doFinanceiro);
      const ids = new Set(doSocio.map((l) => l.id));
      const mesmos = vistos.filter((l) => ids.has(l.id));
      expect(mesmos.length, cargo).toBe(doSocio.length);
      for (const l of mesmos) expect(Object.keys(l.detalhes as object).sort(), cargo).toEqual(["oculto", "operacao"]);
      const texto = JSON.stringify(mesmos);
      for (const segredo of ["Banco Escondido", "Conta secreta", "987.654", "98765432", "Motivo escondido", "Grupo escondido", "valorCentavos"]) expect(texto, `${cargo}: ${segredo}`).not.toContain(segredo);
    }
  });
});
