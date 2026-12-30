/**
 * Despesas fixas e rateio (E30 PR 7; decisão 0079, H13 com a resposta R5 e a exceção da H3), contra PostgreSQL real e só com
 * dados fictícios, com a gestão (`erp_app`) e o worker (`erp_worker`) nos papéis de verdade: lançar o modelo (o mesmo envio, o
 * rateio de 100%, o começo do "repetir", quem pode); aprovar e mudar (volta a "a aprovar"); a conta do mês à mão (uma por mês);
 * o "repetir" no dia certo, uma vez só com quatro voltas ao mesmo tempo, a do modelo aprovado já aprovada; desligar e ligar de
 * novo; o mês que falha avisa uma vez e o aviso sai sozinho; o erro passageiro não avisa.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  aprovarContaAPagar,
  aprovarDespesaFixa,
  diaDeGerar,
  gerarContasDasDespesasFixas,
  lancarContaDoMesDaDespesaFixa,
  lancarDespesaFixa,
  listarDespesasFixas,
  mudarDespesaFixa,
  salvarCategoriaDoPlano,
  salvarFornecedor,
  somarMeses,
  verContaAPagar,
  verDespesaFixa,
  vencimentoNoMes,
  type Ator,
  type DetalheDaDespesaFixa,
} from "../src/index";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import { aparenciaDoAviso, destinoDoAviso } from "../src/central-de-alertas-comum";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";

let db: Banco;
let app: Banco;
let worker: Banco;
let adm: Ator;
let socio: Ator;
let dono: Ator;
let financeiro: Ator;
let gerente: Ator;
let categoria: number;
let fornecedor: number;
let mes: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `teste-fixa-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;

const modelo = (extra: Record<string, unknown> = {}) => ({
  chave: chave(),
  categoriaId: categoria,
  fornecedorId: fornecedor,
  descricao: nome("Aluguel"),
  valorCentavos: 250_000,
  diaVencimento: 10,
  repetir: false,
  rateio: [] as { frente: string; centesimos: number }[],
  ...extra,
});
const camposDe = (d: DetalheDaDespesaFixa) => ({
  categoriaId: d.atual.categoriaId,
  fornecedorId: d.atual.fornecedorId,
  descricao: d.atual.descricao,
  valorCentavos: d.atual.valorCentavos,
  diaVencimento: d.atual.diaVencimento,
  repetir: d.atual.repetir,
  desde: d.atual.desde,
  rateio: d.atual.rateio,
});
const seguinteMes = () => somarMeses(mes, 1);
const contaDoMes = async (despesaId: number, m: string) =>
  (await sql<{ conta_id: number }>`SELECT conta_id FROM fin_conta_pagar_despesa_fixa WHERE despesa_id = ${despesaId} AND mes = ${`${m}-01`}::date`.execute(db)).rows.map((r) => r.conta_id);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  adm = await atorDoCargo(db, "administrador");
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  financeiro = await atorDoCargo(db, "financeiro");
  gerente = await atorDoCargo(db, "gerente");
  categoria = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE tipo = 'despesa' AND pai_id IS NOT NULL AND ativa ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  fornecedor = (await salvarFornecedor(db, socio, { nome: nome("Imobiliária fictícia") })).id;
  mes = (await sql<{ m: string }>`SELECT to_char(fin_mes_da_loja(id), 'YYYY-MM') AS m FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.m;
});
afterAll(async () => {
  await Promise.all([app.destroy(), worker.destroy()]);
  await db.destroy();
});

describe("o modelo da despesa fixa (H13, resposta R5)", () => {
  it("o administrador lança com o rateio; o mesmo envio devolve o mesmo; o rateio soma 100%; o financeiro só vê; o gerente nem vê", { timeout: 60_000 }, async () => {
    const dados = modelo({ rateio: [{ frente: "delivery", centesimos: 2000 }, { frente: "cozinha", centesimos: 5000 }, { frente: "cafeteria", centesimos: 3000 }] });
    const d = await lancarDespesaFixa(app, adm, dados);
    expect(d.atual).toMatchObject({ versao: 1, valorCentavos: 250_000, diaVencimento: 10, repetir: false, desde: null });
    expect(d.atual.rateio).toEqual([{ frente: "cozinha", centesimos: 5000 }, { frente: "cafeteria", centesimos: 3000 }, { frente: "delivery", centesimos: 2000 }]);
    expect(d.aprovacao).toBeNull();
    expect(d.podeAprovar).toBe(false);
    expect((await lancarDespesaFixa(app, adm, dados)).id).toBe(d.id);
    const outro = await erroDe(lancarDespesaFixa(app, adm, { ...dados, valorCentavos: 1 }));
    expect(outro.codigo).toBe("conflito");
    expect(outro.dados).toMatchObject({ codigo: "ja_gravado" });
    // Sem rateio: "comum".
    expect((await lancarDespesaFixa(app, adm, modelo())).atual.rateio).toEqual([]);
    expect((await erroDe(lancarDespesaFixa(app, adm, modelo({ rateio: [{ frente: "cozinha", centesimos: 9000 }] })))).message).toContain("soma 100%");
    expect((await erroDe(lancarDespesaFixa(app, adm, modelo({ rateio: [{ frente: "cozinha", centesimos: 5000 }, { frente: "cozinha", centesimos: 5000 }] })))).message).toContain("uma vez só");
    expect((await erroDe(lancarDespesaFixa(app, adm, modelo({ repetir: true })))).codigo).toBe("dados_invalidos");
    expect((await erroDe(lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: somarMeses(mes, -1) })))).message).toContain("começa neste mês ou depois");
    expect((await erroDe(lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: somarMeses(mes, 25) })))).codigo).toBe("dados_invalidos");
    expect((await erroDe(lancarDespesaFixa(app, adm, modelo({ desde: mes })))).codigo).toBe("dados_invalidos");
    // O financeiro vê e não lança; o gerente (não sócio) nem vê.
    expect((await erroDe(lancarDespesaFixa(app, financeiro, modelo()))).codigo).toBe("sem_permissao");
    const lista = await listarDespesasFixas(app, financeiro);
    expect(lista.podeLancar).toBe(false);
    expect(lista.despesas.some((x) => x.id === d.id)).toBe(true);
    expect((await verDespesaFixa(app, financeiro, { id: d.id })).podeMudar).toBe(false);
    expect((await erroDe(listarDespesasFixas(app, gerente))).codigo).toBe("sem_permissao");
    expect((await erroDe(verDespesaFixa(app, gerente, { id: d.id }))).codigo).toBe("sem_permissao");
  });

  it("aprovar (sócios e programador, nunca quem lançou) e mudar (versão nova, volta a 'a aprovar'; a versão vista mudou: 409)", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo());
    expect((await erroDe(aprovarDespesaFixa(app, adm, { id: d.id, versao: 1 }))).codigo).toBe("sem_permissao");
    expect((await verDespesaFixa(app, socio, { id: d.id })).podeAprovar).toBe(true);
    const a = await aprovarDespesaFixa(app, socio, { id: d.id, versao: 1 });
    expect(a.aprovacao).toMatchObject({ versao: 1 });
    expect((await listarDespesasFixas(app, adm)).despesas.find((x) => x.id === d.id)!.aprovada).toBe(true);
    // O sócio que lançou não aprova a própria.
    const doDono = await lancarDespesaFixa(app, dono, modelo());
    expect((await erroDe(aprovarDespesaFixa(app, dono, { id: doDono.id, versao: 1 }))).codigo).toBe("sem_permissao");
    // Mudar: a versão nova volta a "a aprovar"; nada diferente, nada gravado; a versão vista mudou: 409.
    const igual = await mudarDespesaFixa(app, adm, { id: d.id, versao: 1, chave: chave(), motivo: "Nada mudou", ...camposDe(a) });
    expect(igual.atual.versao).toBe(1);
    const v2 = await mudarDespesaFixa(app, adm, { id: d.id, versao: 1, chave: chave(), motivo: "Reajuste do aluguel", ...camposDe(a), valorCentavos: 270_000 });
    expect(v2.atual).toMatchObject({ versao: 2, valorCentavos: 270_000, motivo: "Reajuste do aluguel" });
    expect(v2.aprovacao).toBeNull();
    expect(v2.anteriores.map((v) => v.versao)).toEqual([1]);
    const velha = await erroDe(mudarDespesaFixa(app, adm, { id: d.id, versao: 1, chave: chave(), motivo: "Outra", ...camposDe(a), valorCentavos: 1 }));
    expect(velha.dados).toMatchObject({ codigo: "versao_mudou" });
    // A auditoria (alvo fin_despesa_fixa): lançar, aprovar, mudar.
    const aud = (await sql<{ op: string }>`SELECT detalhes->>'operacao' AS op FROM auditoria WHERE alvo_tipo = 'fin_despesa_fixa' AND alvo_id = ${String(d.id)} ORDER BY id`.execute(db)).rows.map((x) => x.op);
    expect(aud).toEqual(["lancar_despesa_fixa", "aprovar_despesa_fixa", "mudar_despesa_fixa"]);
  });
});

describe("a conta de cada mês", () => {
  it("à mão: com o valor do mês, o rateio no detalhe da conta, a aprovação de sempre; uma por mês; o mesmo envio devolve a mesma", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo({ diaVencimento: 31, rateio: [{ frente: "cozinha", centesimos: 7000 }, { frente: "delivery", centesimos: 3000 }] }));
    const envio = { chave: chave(), id: d.id, versao: 1, mes, valorCentavos: 123_456 };
    const conta = await lancarContaDoMesDaDespesaFixa(app, adm, envio);
    expect(conta.origem).toBe("despesa_fixa");
    expect(conta.situacao).toBe("a_aprovar");
    expect(conta.atual).toMatchObject({ competencia: mes, valorCentavos: 123_456, descricao: d.atual.descricao, categoriaId: categoria, fornecedorId: fornecedor });
    expect(conta.atual.parcelas).toEqual([{ numero: 1, vencimento: vencimentoNoMes(mes, 31), valorCentavos: 123_456, linhaDigitavel: null }]);
    expect(conta.despesaFixa).toEqual({ id: d.id, descricao: d.atual.descricao, mes, automatica: false, herdouAprovacao: false, rateio: [{ frente: "cozinha", centesimos: 7000 }, { frente: "delivery", centesimos: 3000 }] });
    expect((await lancarContaDoMesDaDespesaFixa(app, adm, envio)).id).toBe(conta.id);
    expect((await erroDe(lancarContaDoMesDaDespesaFixa(app, adm, { ...envio, valorCentavos: 1 }))).dados).toMatchObject({ codigo: "ja_gravado" });
    const outra = await erroDe(lancarContaDoMesDaDespesaFixa(app, adm, { ...envio, chave: chave() }));
    expect(outra.codigo).toBe("conflito");
    expect(outra.message).toContain(`conta ${conta.id}`);
    expect((await erroDe(lancarContaDoMesDaDespesaFixa(app, adm, { ...envio, chave: chave(), mes: somarMeses(mes, 13) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(lancarContaDoMesDaDespesaFixa(app, financeiro, { ...envio, chave: chave(), mes: somarMeses(mes, 1) }))).codigo).toBe("sem_permissao");
    // A aprovação de sempre (o administrador lançou; o sócio aprova).
    expect((await aprovarContaAPagar(app, socio, { id: conta.id, versao: 1 })).situacao).toBe("aprovada");
    // O detalhe do modelo lista a conta do mês.
    expect((await verDespesaFixa(app, financeiro, { id: d.id })).contas).toEqual([{ mes, contaId: conta.id, automatica: false, herdouAprovacao: false, cancelada: false }]);
  });

  it("o reenvio da conta do mês compara com o que foi mandado na 1ª vez, nunca com o modelo de agora (PR 771, L4)", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo({ valorCentavos: 50_000 }));
    const envio = { chave: chave(), id: d.id, versao: 1, mes: seguinteMes() };
    const conta = await lancarContaDoMesDaDespesaFixa(app, adm, envio);
    expect(conta.atual.valorCentavos).toBe(50_000);
    // O modelo muda depois (outro valor e outro dia); o reenvio igual devolve a mesma conta, sem o 409 enganoso.
    await mudarDespesaFixa(app, adm, { id: d.id, versao: 1, chave: chave(), motivo: "Reajuste", ...camposDe(d), valorCentavos: 60_000, diaVencimento: 20 });
    expect((await lancarContaDoMesDaDespesaFixa(app, adm, envio)).id).toBe(conta.id);
    // O reenvio com outro conteúdo (agora com valor): 409 ja_gravado.
    expect((await erroDe(lancarContaDoMesDaDespesaFixa(app, adm, { ...envio, valorCentavos: 50_000 }))).dados).toMatchObject({ codigo: "ja_gravado" });
    expect((await erroDe(lancarContaDoMesDaDespesaFixa(app, adm, { ...envio, vencimento: vencimentoNoMes(seguinteMes(), 10) }))).dados).toMatchObject({ codigo: "ja_gravado" });
  });

  it("os códigos do 409 da conta do mês: chave_outra (a chave já foi de outro mês) e mes_ja_lancado (o mês já tem conta) (revisão do PR 772)", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo());
    const k = chave();
    await lancarContaDoMesDaDespesaFixa(app, adm, { chave: k, id: d.id, versao: 1, mes });
    const outraChave = await erroDe(lancarContaDoMesDaDespesaFixa(app, adm, { chave: k, id: d.id, versao: 1, mes: seguinteMes() }));
    expect(outraChave.codigo).toBe("conflito");
    expect(outraChave.dados).toMatchObject({ codigo: "chave_outra" });
    const jaTem = await erroDe(lancarContaDoMesDaDespesaFixa(app, adm, { chave: chave(), id: d.id, versao: 1, mes }));
    expect(jaTem.codigo).toBe("conflito");
    expect(jaTem.dados).toMatchObject({ codigo: "mes_ja_lancado" });
    // A chave de um modelo usada para mudar outro modelo: "chave_outra".
    const outro = await lancarDespesaFixa(app, adm, modelo());
    const k2 = chave();
    await mudarDespesaFixa(app, adm, { id: d.id, versao: 1, chave: k2, motivo: "Reajuste", ...camposDe(d), valorCentavos: 260_000 });
    expect((await erroDe(mudarDespesaFixa(app, adm, { id: outro.id, versao: 1, chave: k2, motivo: "Reajuste", ...camposDe(outro), valorCentavos: 1 }))).dados).toMatchObject({ codigo: "chave_outra" });
  });

  it("repetir: no dia certo, uma vez só (quatro voltas ao mesmo tempo); a do modelo aprovado nasce aprovada (H3); a do não aprovado, a aprovar", { timeout: 90_000 }, async () => {
    const aprovado = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: mes, diaVencimento: 5, rateio: [{ frente: "cafeteria", centesimos: 10000 }] }));
    await aprovarDespesaFixa(app, socio, { id: aprovado.id, versao: 1 });
    const semAprovar = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: mes, diaVencimento: 20 }));
    const seguinte = somarMeses(mes, 1);
    // No dia 1 do mês: a deste mês dos dois; a do mês seguinte ainda não; a do mês anterior nunca (antes do "desde").
    await Promise.all([1, 2, 3, 4].map(() => gerarContasDasDespesasFixas(worker, { hoje: `${mes}-01` })));
    expect(await contaDoMes(aprovado.id, mes)).toHaveLength(1);
    expect(await contaDoMes(semAprovar.id, mes)).toHaveLength(1);
    expect(await contaDoMes(aprovado.id, seguinte)).toEqual([]);
    expect(await contaDoMes(aprovado.id, somarMeses(mes, -1))).toEqual([]);
    const [ca] = await contaDoMes(aprovado.id, mes);
    const va = await verContaAPagar(app, financeiro, { id: ca! });
    expect(va.situacao).toBe("aprovada");
    expect(va.aprovacao!.por).toBe(socio.nome);
    expect(va.despesaFixa).toMatchObject({ id: aprovado.id, mes, automatica: true, herdouAprovacao: true, rateio: [{ frente: "cafeteria", centesimos: 10000 }] });
    expect(va.atual).toMatchObject({ valorCentavos: 250_000, competencia: mes });
    expect(va.atual.parcelas[0]!.vencimento).toBe(vencimentoNoMes(mes, 5));
    const [cs] = await contaDoMes(semAprovar.id, mes);
    expect((await verContaAPagar(app, financeiro, { id: cs! })).situacao).toBe("a_aprovar");
    // A auditoria da conta gerada: lançar e a aprovação herdada (com o modelo).
    const aud = (await sql<{ op: string; pela: string | null }>`SELECT detalhes->>'operacao' AS op, detalhes->>'pelaDespesaFixa' AS pela FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(ca!)} ORDER BY id`.execute(db)).rows;
    expect(aud).toEqual([{ op: "lancar_conta_a_pagar", pela: null }, { op: "aprovar_conta_a_pagar", pela: String(aprovado.id) }]);
    // Dez dias antes do vencimento do mês seguinte (dia 5): a do aprovado sai; a do outro (dia 20) só no dia 1.
    await gerarContasDasDespesasFixas(worker, { hoje: diaDeGerar(seguinte, 5) });
    expect(await contaDoMes(aprovado.id, seguinte)).toHaveLength(1);
    expect(await contaDoMes(semAprovar.id, seguinte)).toEqual([]);
    await gerarContasDasDespesasFixas(worker, { hoje: `${seguinte}-01` });
    expect(await contaDoMes(semAprovar.id, seguinte)).toHaveLength(1);
    expect((await verDespesaFixa(app, adm, { id: aprovado.id })).contas.map((c) => [c.mes, c.automatica, c.herdouAprovacao])).toEqual([
      [seguinte, true, true],
      [mes, true, true],
    ]);
  });

  it("o mês lançado à mão não é gerado de novo; a versão nova sem aprovação gera a conta a aprovar; desligado não gera; ligar de novo só daqui em diante", { timeout: 90_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: mes, diaVencimento: 15 }));
    await aprovarDespesaFixa(app, socio, { id: d.id, versao: 1 });
    const mao = await lancarContaDoMesDaDespesaFixa(app, adm, { chave: chave(), id: d.id, versao: 1, mes, valorCentavos: 99_000 });
    await gerarContasDasDespesasFixas(worker, { hoje: `${mes}-01` });
    expect(await contaDoMes(d.id, mes)).toEqual([mao.id]);
    const seguinte = somarMeses(mes, 1);
    const v2 = await mudarDespesaFixa(app, adm, { id: d.id, versao: 1, chave: chave(), motivo: "Reajuste", ...camposDe(d), valorCentavos: 260_000 });
    await gerarContasDasDespesasFixas(worker, { hoje: `${seguinte}-01` });
    const [c2] = await contaDoMes(d.id, seguinte);
    const v = await verContaAPagar(app, financeiro, { id: c2! });
    expect(v.situacao).toBe("a_aprovar");
    expect(v.atual.valorCentavos).toBe(260_000);
    expect(v.despesaFixa!.herdouAprovacao).toBe(false);
    // Desligado: nada nos meses seguintes.
    const v3 = await mudarDespesaFixa(app, adm, { id: d.id, versao: 2, chave: chave(), motivo: "Contrato acabou", ...camposDe(v2), repetir: false, desde: null });
    await gerarContasDasDespesasFixas(worker, { hoje: `${somarMeses(mes, 2)}-01` });
    expect(await contaDoMes(d.id, somarMeses(mes, 2))).toEqual([]);
    // Ligar de novo: só deste mês em diante (o mês que passou desligado não volta).
    expect((await erroDe(mudarDespesaFixa(app, adm, { id: d.id, versao: 3, chave: chave(), motivo: "Voltou", ...camposDe(v3), repetir: true, desde: somarMeses(mes, -1) }))).codigo).toBe("dados_invalidos");
    const v4 = await mudarDespesaFixa(app, adm, { id: d.id, versao: 3, chave: chave(), motivo: "Voltou", ...camposDe(v3), repetir: true, desde: mes });
    expect(v4.atual).toMatchObject({ versao: 4, repetir: true, desde: mes });
    await gerarContasDasDespesasFixas(worker, { hoje: `${seguinte}-01` });
    expect(await contaDoMes(d.id, mes)).toEqual([mao.id]);
    expect(await contaDoMes(d.id, seguinte)).toEqual([c2]);
    // O banco só aceita a conta do "repetir" do mês anterior ao seguinte (PR 771, L1): dois meses à frente, nada.
    await gerarContasDasDespesasFixas(worker, { hoje: `${somarMeses(mes, 2)}-01` });
    expect(await contaDoMes(d.id, somarMeses(mes, 2))).toEqual([]);
  });
});

describe("o mês que o worker não gerou", () => {
  it("categoria desativada: um aviso por modelo e mês, sem o erro técnico; corrigido o modelo, a conta nasce e o aviso sai sozinho", { timeout: 90_000 }, async () => {
    const grupo = (await sql<{ pai_id: number }>`SELECT pai_id FROM fin_categoria WHERE id = ${categoria}`.execute(db)).rows[0]!.pai_id;
    const nomeDaCategoria = nome("Energia");
    await salvarCategoriaDoPlano(db, adm, { grupoId: grupo, nome: nomeDaCategoria });
    const nova = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE nome = ${nomeDaCategoria}`.execute(db)).rows[0]!.id;
    const d = await lancarDespesaFixa(app, adm, modelo({ categoriaId: nova, repetir: true, desde: mes, diaVencimento: 1 }));
    await salvarCategoriaDoPlano(db, adm, { id: nova, ativa: false });
    const r1 = await gerarContasDasDespesasFixas(worker, { hoje: `${mes}-01` });
    expect(r1.falhas).toBeGreaterThanOrEqual(1);
    await gerarContasDasDespesasFixas(worker, { hoje: `${mes}-01` });
    expect(await contaDoMes(d.id, mes)).toEqual([]);
    const avisos = (await sql<{ id: string; texto: string; para: string[]; resolvido: Date | null }>`
      SELECT a.id::text AS id, a.texto, a.para_cargos AS para, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido
      FROM fin_despesa_fixa_falha f JOIN aviso a ON a.id = f.aviso_id WHERE f.despesa_id = ${d.id}`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    const [a, m] = mes.split("-");
    // O aviso nunca pede lançamento à mão (2ª rodada, B1): uma conta avulsa entraria em dobro com a que o sistema gerar.
    expect(avisos[0]!.texto).toBe(
      `A despesa fixa "${d.atual.descricao}" ainda não gerou a conta de ${m}/${a}. O sistema continua tentando: não lance conta avulsa. Confira a categoria e o fornecedor da despesa fixa ou avise um sócio ou o administrador.`,
    );
    expect(avisos[0]!.texto).not.toMatch(/lance a conta à mão|lance à mão/);
    expect(avisos[0]!.para).toEqual(["dono", "gerente_geral", "administrador", "financeiro", "programador"]);
    expect(avisos[0]!.resolvido).toBeNull();
    await mudarDespesaFixa(app, adm, { id: d.id, versao: 1, chave: chave(), motivo: "Categoria certa", ...camposDe(d), categoriaId: categoria });
    await gerarContasDasDespesasFixas(worker, { hoje: `${mes}-01` });
    expect(await contaDoMes(d.id, mes)).toHaveLength(1);
    const depois = (await sql<{ resolvido: Date | null }>`SELECT ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM aviso a WHERE a.id = ${avisos[0]!.id}::bigint`.execute(db)).rows[0]!.resolvido;
    expect(depois).toBeInstanceOf(Date);
  });

  it("o erro passageiro (deadlock, trava, conexão) não avisa no dia de gerar: a volta seguinte gera", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: mes, diaVencimento: 15 }));
    for (const codigo of ["40P01", "55P03", "08006"]) {
      const f = `teste_erro_fixa_${sufixo}_${++n}`;
      await sql.raw(`CREATE FUNCTION ${f}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.despesa_id = ${d.id} THEN RAISE EXCEPTION 'erro simulado' USING ERRCODE = '${codigo}'; END IF; RETURN NEW; END $$`).execute(db);
      await sql.raw(`CREATE TRIGGER ${f} BEFORE INSERT ON fin_conta_pagar_despesa_fixa FOR EACH ROW EXECUTE FUNCTION ${f}()`).execute(db);
      try {
        const r = await gerarContasDasDespesasFixas(worker, { hoje: `${mes}-01` });
        expect(r.passageiras, codigo).toBeGreaterThanOrEqual(1);
      } finally {
        await sql.raw(`DROP TRIGGER ${f} ON fin_conta_pagar_despesa_fixa`).execute(db);
        await sql.raw(`DROP FUNCTION ${f}()`).execute(db);
      }
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_despesa_fixa_falha WHERE despesa_id = ${d.id}`.execute(db)).rows[0]!.n).toBe(0);
    await gerarContasDasDespesasFixas(worker, { hoje: `${mes}-01` });
    expect(await contaDoMes(d.id, mes)).toHaveLength(1);
  });

  it("24 horas depois do dia de gerar sem a conta (erro passageiro que não para): avisa, e o aviso some quando a conta nasce (PR 771, L3)", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: seguinteMes(), diaVencimento: 15 }));
    const m = seguinteMes();
    const dia = diaDeGerar(m, 15);
    const depois = new Date(Date.parse(`${dia}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const f = `teste_erro_l3_${sufixo}`;
    await sql.raw(`CREATE FUNCTION ${f}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.despesa_id = ${d.id} THEN RAISE EXCEPTION 'erro simulado' USING ERRCODE = '40P01'; END IF; RETURN NEW; END $$`).execute(db);
    await sql.raw(`CREATE TRIGGER ${f} BEFORE INSERT ON fin_conta_pagar_despesa_fixa FOR EACH ROW EXECUTE FUNCTION ${f}()`).execute(db);
    const falhas = async () =>
      (await sql<{ id: string; resolvido: Date | null }>`SELECT a.id::text AS id, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM fin_despesa_fixa_falha x JOIN aviso a ON a.id = x.aviso_id WHERE x.despesa_id = ${d.id}`.execute(db)).rows;
    try {
      await gerarContasDasDespesasFixas(worker, { hoje: dia });
      expect(await falhas()).toEqual([]);
      await gerarContasDasDespesasFixas(worker, { hoje: depois });
      expect(await falhas()).toHaveLength(1);
    } finally {
      await sql.raw(`DROP TRIGGER ${f} ON fin_conta_pagar_despesa_fixa`).execute(db);
      await sql.raw(`DROP FUNCTION ${f}()`).execute(db);
    }
    expect((await falhas())[0]!.resolvido).toBeNull();
    await gerarContasDasDespesasFixas(worker, { hoje: depois });
    expect(await contaDoMes(d.id, m)).toHaveLength(1);
    expect((await falhas())[0]!.resolvido).toBeInstanceOf(Date);
  });

  it("as 24 horas contam do mais tarde entre o dia de gerar e o \"repetir\" ligado (2ª rodada, L3)", { timeout: 60_000 }, async () => {
    // O dia de gerar deste mês (dia 15: o dia 1) já passou faz tempo; o "repetir" foi ligado agora.
    const d = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: mes, diaVencimento: 15 }));
    const f = `teste_erro_l3b_${sufixo}`;
    await sql.raw(`CREATE FUNCTION ${f}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.despesa_id = ${d.id} THEN RAISE EXCEPTION 'erro simulado' USING ERRCODE = '40P01'; END IF; RETURN NEW; END $$`).execute(db);
    await sql.raw(`CREATE TRIGGER ${f} BEFORE INSERT ON fin_conta_pagar_despesa_fixa FOR EACH ROW EXECUTE FUNCTION ${f}()`).execute(db);
    const avisos = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_despesa_fixa_falha WHERE despesa_id = ${d.id}`.execute(db)).rows[0]!.n;
    try {
      await gerarContasDasDespesasFixas(worker, { agora: new Date(Date.now() + 60 * 60_000) });
      expect(await avisos()).toBe(0);
      await gerarContasDasDespesasFixas(worker, { agora: new Date(Date.now() + 25 * 60 * 60_000), hoje: `${mes}-15` });
      expect(await avisos()).toBe(1);
    } finally {
      await sql.raw(`DROP TRIGGER ${f} ON fin_conta_pagar_despesa_fixa`).execute(db);
      await sql.raw(`DROP FUNCTION ${f}()`).execute(db);
    }
  });

  it("as 24 horas contam da aprovação do modelo: \"repetir\" ligado há 3 dias e aprovado agora não avisa em 0 h nem em 23 h, e avisa em 25 h (PR 771, L3)", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: mes, diaVencimento: 15 }));
    // O "repetir" ligado há 3 dias (só no banco de teste).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE fin_despesa_fixa_versao SET em = em - interval '3 days' WHERE despesa_id = ${d.id}`.execute(trx);
    });
    await aprovarDespesaFixa(app, socio, { id: d.id, versao: 1 });
    const f = `teste_erro_l3c_${sufixo}`;
    await sql.raw(`CREATE FUNCTION ${f}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.despesa_id = ${d.id} THEN RAISE EXCEPTION 'erro simulado' USING ERRCODE = '40P01'; END IF; RETURN NEW; END $$`).execute(db);
    await sql.raw(`CREATE TRIGGER ${f} BEFORE INSERT ON fin_conta_pagar_despesa_fixa FOR EACH ROW EXECUTE FUNCTION ${f}()`).execute(db);
    const avisos = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_despesa_fixa_falha WHERE despesa_id = ${d.id}`.execute(db)).rows[0]!.n;
    const em = (horas: number) => new Date(Date.now() + horas * 60 * 60_000);
    try {
      await gerarContasDasDespesasFixas(worker, { agora: em(0), hoje: `${mes}-15` });
      expect(await avisos()).toBe(0);
      await gerarContasDasDespesasFixas(worker, { agora: em(23), hoje: `${mes}-15` });
      expect(await avisos()).toBe(0);
      await gerarContasDasDespesasFixas(worker, { agora: em(25), hoje: `${mes}-15` });
      expect(await avisos()).toBe(1);
    } finally {
      await sql.raw(`DROP TRIGGER ${f} ON fin_conta_pagar_despesa_fixa`).execute(db);
      await sql.raw(`DROP FUNCTION ${f}()`).execute(db);
    }
  });

  it("os meses sem conta, do \"a partir de\" até hoje: cada um pode ser lançado pela própria despesa fixa (PR 7b, L1)", { timeout: 60_000 }, async () => {
    const d = await lancarDespesaFixa(app, adm, modelo({ repetir: true, desde: mes, diaVencimento: 31 }));
    const antes = await verDespesaFixa(app, financeiro, { id: d.id });
    expect(antes.mesesSemConta[0]).toBe(mes);
    expect(antes.mesesSemConta.every((m) => m >= mes && m <= seguinteMes())).toBe(true);
    await lancarContaDoMesDaDespesaFixa(app, adm, { chave: chave(), id: d.id, versao: 1, mes });
    expect((await verDespesaFixa(app, financeiro, { id: d.id })).mesesSemConta).not.toContain(mes);
    // Com o "repetir" desligado, nenhum.
    const semRepetir = await lancarDespesaFixa(app, adm, modelo());
    expect(semRepetir.mesesSemConta).toEqual([]);
  });

  it("o aviso no catálogo: título, ícone e o destino Contas a pagar, que exige financeiro.ver", () => {
    expect(aparenciaDoAviso("fin.despesa_fixa.falhou", "alerta").titulo).toBe("Despesa fixa sem a conta do mês");
    expect(destinoDoAviso("financeiro", "fin.despesa_fixa.falhou", "alerta", {}).destino?.caminho).toBe("/financeiro/contas-a-pagar");
    expect(destinoDoAviso("gerente", "fin.despesa_fixa.falhou", "alerta", {}).visivel).toBe(false);
  });
});

describe("o que a tela usa (PR 7b)", () => {
  it("o percentual digitado vira centésimos de ponto, sem número quebrado; o texto do rateio; as visões", async () => {
    const { centesimosDoTexto, centesimosNoCampo, textoDoRateio, naVisaoDaDespesaFixa } = await import("../src/financeiro-despesas-fixas-comum");
    expect(["33,33", "50", "12,5", "100%", "0,01", "", " 7 "].map(centesimosDoTexto)).toEqual([3333, 5000, 1250, 10000, 1, 0, 700]);
    expect(["abc", "100,01", "1,234", "-5", "1000"].map(centesimosDoTexto)).toEqual([null, null, null, null, null]);
    expect([3333, 5000, 1250, 1].map(centesimosNoCampo)).toEqual(["33,33", "50", "12,50", "0,01"]);
    expect(textoDoRateio([{ frente: "cozinha", centesimos: 7000 }, { frente: "delivery", centesimos: 3000 }])).toBe("Cozinha 70% · Delivery 30%");
    expect(textoDoRateio([])).toBe("Comum (sem rateio)");
    const d = (aprovada: boolean, repetir: boolean) => ({ aprovada, atual: { repetir } as never });
    expect(naVisaoDaDespesaFixa(d(true, true), "repetindo")).toBe(true);
    expect(naVisaoDaDespesaFixa(d(true, true), "a_aprovar")).toBe(false);
    expect(naVisaoDaDespesaFixa(d(false, false), "a_aprovar")).toBe(true);
    expect(naVisaoDaDespesaFixa(d(false, false), "a_mao")).toBe(true);
    expect(naVisaoDaDespesaFixa(d(false, true), "todas")).toBe(true);
    const { mesesSemContaDoRepetir } = await import("../src/financeiro-despesas-fixas-comum");
    // Do "a partir de" até hoje; o mês seguinte só depois do dia de gerar dele; no máximo 12 meses para trás.
    expect(mesesSemContaDoRepetir("2027-01", 20, "2027-03-10", new Set(["2027-02"]))).toEqual(["2027-01", "2027-03"]);
    expect(mesesSemContaDoRepetir("2027-01", 5, "2027-03-27", new Set())).toEqual(["2027-01", "2027-02", "2027-03", "2027-04"]);
    expect(mesesSemContaDoRepetir("2025-01", 20, "2027-03-10", new Set())).toHaveLength(13);
    expect(mesesSemContaDoRepetir(null, 20, "2027-03-10", new Set())).toEqual([]);
  });
});
