/**
 * Sangria cega até a recontagem (decisão 0069; resposta do responsável de 17/12/2026: "ESCONDER"), contra PostgreSQL real,
 * por papel. Antes da recontagem, ninguém que possa recontar o envelope recebe o valor declarado por nenhuma leitura da
 * gestão: Autorizações, "Precisa de você", alertas, relatório e lista do fechamento, resumo do dia, auditoria e cofre (nem
 * os totais da gaveta, que deixariam deduzir o valor). Exceções: o operador (digitou), quem aprova (vê ao tocar em "Ver o
 * valor" e não reconta) e quem não reconta (supervisor). Depois da recontagem, o valor volta. Quem viu o valor (pedido
 * recusado, "Ver o valor" de quem não aprovou) ou o esperado da gaveta depois da sangria (contagem surpresa) não reconta:
 * código e banco.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  SENHA_DE_TESTE,
  abrirCaixa,
  caixaDeAvisos,
  centralDeAlertas,
  conferirFechamento,
  criarAlerta,
  consultarAuditoria,
  contagemSurpresa,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  fecharCaixa,
  iniciarContagemSurpresa,
  lancarMovimentoDoCaixa,
  listarAutorizacoes,
  listarEnvelopes,
  listarFechamentos,
  painelDeHoje,
  pedirAutorizacao,
  recontarEnvelope,
  relatorioDoFechamento,
  responderAutorizacao,
  resumoDoDia,
  situacaoDoCaixa,
  verMinhaAutorizacao,
  verValorDaAutorizacao,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, emCedulas, prepararDados } from "./apoio";

let db: Banco;
let admin: Ator;
let dono: Ator;
let socioGerente: Ator;
let gerente: Ator;
let gerente2: Ator;
let supervisor: Ator;
let financeiro: Ator;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-cega-${sufixo}-${++n}`;
const env = () => `C${Date.now().toString(36)}${++n}`.slice(-20);
const sup = { login: `cega.sup.${sufixo}`, senha: SENHA_DE_TESTE };

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function caixaAberto(): Promise<{ ator: Ator; sessaoId: number }> {
  const login = `cega.cx.${sufixo}.${++n}`;
  await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Caixa cega ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, admin, { nome: `Cega ${sufixo} ${n}` })).id;
  const s = await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: s.sessao!.id };
}

/**
 * Procura, em qualquer profundidade, um dos valores em centavos (só em campos de dinheiro: nome terminado em "Centavos" ou
 * "centavos"; números de registro, como ids, não contam) ou um dos textos (ex.: "37,37"). Devolve onde achou, para a
 * mensagem do teste dizer qual leitura vazou.
 */
function vazou(onde: string, v: unknown, numeros: number[], textos: string[]): string[] {
  const achados: string[] = [];
  const andar = (x: unknown, caminho: string) => {
    if (typeof x === "number" && /[cC]entavos$/.test(caminho) && numeros.includes(x)) achados.push(`${onde}${caminho} = ${x}`);
    else if (typeof x === "string" && textos.some((t) => x.includes(t))) achados.push(`${onde}${caminho} = "${x}"`);
    else if (Array.isArray(x)) x.forEach((y, i) => andar(y, `${caminho}[${i}]`));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) andar(y, `${caminho}.${k}`);
  };
  andar(v, "");
  return achados;
}

/** Tudo o que a gestão mostra a esta pessoa sobre o caixa: cada leitura, com o nome dela. */
async function leiturasDa(quem: Ator, sessaoId: number, desde: Date): Promise<[string, unknown][]> {
  const l: [string, unknown][] = [
    ["autorizações", await listarAutorizacoes(db, quem).catch(() => null)],
    ["relatório", await relatorioDoFechamento(db, quem, { sessaoId }).catch(() => null)],
    ["fechamentos", (await listarFechamentos(db, quem, { situacao: "todos" }).catch(() => [])).filter((f) => f.sessaoId === sessaoId)],
    ["para conferir", (await listarFechamentos(db, quem, { situacao: "para_conferir" }).catch(() => [])).filter((f) => f.sessaoId === sessaoId)],
    ["cofre", await listarEnvelopes(db, quem, { situacao: "todos" }).catch(() => null)],
    ["resumo do dia", await resumoDoDia(db, quem, {}).catch(() => null)],
    ["caixa de avisos", await caixaDeAvisos(db, quem).catch(() => null)],
    ["central de alertas", await centralDeAlertas(db, quem, {}).catch(() => null)],
    ["hoje", await painelDeHoje(db, quem, {}).catch(() => null)],
  ];
  for (const acao of ["caixa.operar", "caixa.autorizar", "caixa.conferir"])
    l.push([`auditoria ${acao}`, (await consultarAuditoria(db, quem, { acao, de: desde.toISOString(), limite: 200 }).catch(() => [])).map((r) => r.detalhes)]);
  return l;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  admin = await atorDoCargo(db, "administrador");
  dono = await atorDoCargo(db, "dono");
  socioGerente = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  financeiro = await atorDoCargo(db, "financeiro");
  const g2 = `cega.ger.${sufixo}`;
  await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Gerente dois ${sufixo}`, login: g2, senha: SENHA_DE_TESTE, cargo: "gerente" });
  gerente2 = await atorDoCargo(db, "gerente", g2);
  await criarUsuario(db, admin, { cpf: cpfFicticio(), nome: `Sup cega ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  supervisor = await atorDoCargo(db, "supervisor", sup.login);
});
afterAll(async () => {
  await db.destroy();
});

describe("sangria cega até a recontagem (decisão 0069)", () => {
  it("antes da recontagem, quem pode recontar não recebe o valor por nenhuma leitura; quem aprova vê ao aprovar; depois da recontagem, todos veem", async () => {
    const desde = new Date(Date.now() - 1000);
    const { ator: caixa, sessaoId } = await caixaAberto();
    const VALOR = 3737; // R$ 37,37
    const p = await pedirAutorizacao(db, caixa, { contexto: { operacao: "sangria", valorCentavos: VALOR }, chave: ch() });
    // O operador vê o valor que digitou.
    expect(p.resumo).toBe("Sangria de R$ 37,37");
    expect((await verMinhaAutorizacao(db, caixa, { id: p.id })).resumo).toBe("Sangria de R$ 37,37");
    // O alerta do pedido sai sem o valor.
    const alerta = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.autorizacao' AND dados->>'pedidoId' = ${String(p.id)}`.execute(db)).rows;
    expect(alerta).toHaveLength(1);
    expect(alerta[0]!.texto).not.toMatch(/R\$|37,37/);
    // Um alerta antigo (de antes da 0085) com o valor no texto: sai sem o valor na caixa de avisos e na central.
    await criarAlerta(db, { unidadeId: gerente.unidadeId!, paraCargos: ["gerente", "gerente_geral"], tipo: "caixa.autorizacao", texto: "Caixa antigo pede autorização: Sangria de R$ 37,37. Abra Atendimento, Autorizações.", dados: { pedidoId: p.id } });

    // Quem pode recontar (sócios, administrador, gerentes) não vê o valor do pedido, nem no "Precisa de você".
    const recontadores = { admin, dono, socioGerente, gerente, gerente2 };
    for (const [nome, quem] of Object.entries(recontadores)) {
      const x = (await listarAutorizacoes(db, quem)).find((y) => y.id === p.id);
      expect(x, nome).toMatchObject({ resumo: "Sangria", valorEscondido: true, situacao: "esperando" });
      expect(vazou(`${nome} hoje`, await painelDeHoje(db, quem, {}).catch(() => null), [VALOR], ["R$ 37,37"])).toEqual([]);
    }
    // Quem não aprova não vê o valor nem pedindo: o sócio investidor (vê a lista, não aprova) e o financeiro (sem a ação).
    expect((await erroDe(verValorDaAutorizacao(db, dono, { id: p.id }))).codigo).toBe("sem_permissao");
    expect((await erroDe(verValorDaAutorizacao(db, financeiro, { id: p.id }))).codigo).toBe("sem_permissao");
    // O caixa não pede o próprio "Ver o valor" (a dele já mostra).
    expect((await erroDe(verValorDaAutorizacao(db, caixa, { id: p.id }))).codigo).toBe("sem_permissao");

    // O supervisor não reconta: vê o valor direto (e fica gravado que viu).
    const doSup = (await listarAutorizacoes(db, supervisor)).find((y) => y.id === p.id);
    expect(doSup).toMatchObject({ resumo: "Sangria de R$ 37,37", valorEscondido: false });
    expect((await sql`SELECT 1 FROM caixa_autorizacao_visto WHERE pedido_id = ${p.id} AND usuario_id = ${supervisor.usuarioId}`.execute(db)).rows).toHaveLength(1);

    // O gerente que vai aprovar toca em "Ver o valor" (fica gravado; repetir devolve o mesmo) e aprova.
    const visto = await verValorDaAutorizacao(db, gerente, { id: p.id });
    expect(visto).toMatchObject({ resumo: "Sangria de R$ 37,37", valorEscondido: false });
    expect(await verValorDaAutorizacao(db, gerente, { id: p.id })).toEqual(visto);
    expect((await listarAutorizacoes(db, gerente)).find((y) => y.id === p.id)?.resumo).toBe("Sangria de R$ 37,37");
    expect((await responderAutorizacao(db, gerente, { id: p.id, aprovado: true })).resumo).toBe("Sangria de R$ 37,37");
    const envSangria = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: VALOR, motivo: "Cofre", envelope: envSangria, autorizacao: { autorizacaoId: p.id }, chave: ch() });
    // Fundo 100,00 - 37,37 = 62,63. Conta tudo e deixa 50,00: o envelope do fechamento é de 12,63.
    await fecharCaixa(db, caixa, { contado: emCedulas(6263), deixado: { "5000": 1 }, envelope: env(), chave: ch() });

    // Ninguém que pode recontar (e não viu) recebe o valor da sangria, o do envelope do fechamento ou os totais da gaveta.
    const segredos = { numeros: [VALOR, 1263, 6263], textos: ["R$ 37,37", "R$ 12,63", "R$ 62,63"] };
    const naoViram = { admin, dono, socioGerente, gerente2 };
    for (const [nome, quem] of Object.entries(naoViram)) {
      for (const [leitura, valor] of await leiturasDa(quem, sessaoId, desde)) expect(vazou(`${nome} ${leitura}`, valor, segredos.numeros, segredos.textos)).toEqual([]);
      expect((await listarAutorizacoes(db, quem)).find((y) => y.id === p.id), nome).toMatchObject({ resumo: "Sangria", valorEscondido: true, situacao: "usada" });
    }
    // Os totais esperam por todos (o financeiro também), e o resumo do dia não soma a diferença.
    for (const quem of [gerente2, financeiro]) {
      expect(await relatorioDoFechamento(db, quem, { sessaoId })).toMatchObject({ esperadoCentavos: null, contadoCentavos: null, diferencaCentavos: null, situacao: "esperando_recontagem" });
      expect((await resumoDoDia(db, quem, {})).diferencaCentavos).toBeNull();
    }

    // Quem aprovou não reconta; o supervisor não tem a ação.
    const envelopes = (await listarEnvelopes(db, gerente2)).filter((e) => e.sessaoId === sessaoId);
    const daSangria = envelopes.find((e) => e.numero === envSangria)!;
    const doFechamento = envelopes.find((e) => e.origem === "fechamento")!;
    expect((await erroDe(recontarEnvelope(db, gerente, { envelopeId: daSangria.id, encontrado: true, contado: emCedulas(VALOR) }))).message).toMatch(/Quem autorizou/);
    expect((await erroDe(recontarEnvelope(db, supervisor, { envelopeId: daSangria.id, encontrado: true, contado: emCedulas(VALOR) }))).codigo).toBe("sem_permissao");

    // Outro gerente reconta os dois: o valor volta para todos, a conta da gaveta aparece e o sistema confere sozinho.
    await recontarEnvelope(db, gerente2, { envelopeId: daSangria.id, encontrado: true, contado: emCedulas(VALOR) });
    // Com um envelope ainda no cofre, os totais continuam escondidos (o da sangria já aparece no relatório).
    const meio = await relatorioDoFechamento(db, socioGerente, { sessaoId });
    expect(meio).toMatchObject({ esperadoCentavos: null, situacao: "esperando_recontagem" });
    expect(meio.movimentos).toEqual([expect.objectContaining({ tipo: "sangria", valorCentavos: VALOR, envelope: envSangria })]);
    await recontarEnvelope(db, gerente2, { envelopeId: doFechamento.id, encontrado: true, contado: emCedulas(1263) });
    for (const quem of [socioGerente, gerente2, dono]) {
      expect(await relatorioDoFechamento(db, quem, { sessaoId })).toMatchObject({ esperadoCentavos: 6263, contadoCentavos: 6263, diferencaCentavos: 0, situacao: "conferido" });
      expect((await listarAutorizacoes(db, quem)).find((y) => y.id === p.id)).toMatchObject({ resumo: "Sangria de R$ 37,37", valorEscondido: false });
      const auditoria = await consultarAuditoria(db, quem, { acao: "caixa.operar", de: desde.toISOString(), limite: 200 });
      expect(auditoria.some((r) => r.alvoTipo === "caixa_movimento" && (r.detalhes as Record<string, unknown>).valorCentavos === VALOR)).toBe(true);
      expect(auditoria.some((r) => r.alvoTipo === "caixa_sessao" && (r.detalhes as Record<string, unknown>).contadoCentavos === 6263)).toBe(true);
    }
    // O resumo do dia volta a somar a diferença quando nenhum fechamento do dia, na loja, espera a recontagem (outros
    // arquivos de teste também fecham caixas nesta loja hoje: a conta depende só deles, não deste caixa).
    const resumo = await resumoDoDia(db, gerente2, {});
    const outrosEsperando = (
      await sql<{ e: boolean }>`SELECT EXISTS (SELECT 1 FROM caixa_sessao s JOIN caixa_envelope en ON en.sessao_id = s.id
        WHERE s.unidade_id = ${gerente2.unidadeId} AND (s.fechada_em AT TIME ZONE 'America/Sao_Paulo')::date = ${resumo.dia}::date
          AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id)) AS e`.execute(db)
    ).rows[0]!.e;
    expect(resumo.diferencaCentavos === null).toBe(outrosEsperando);
  });

  it("quem viu o valor de um pedido do mesmo caixa (recusado, ou 'Ver o valor' sem aprovar) não reconta; pedido usado em outra sangria não bloqueia (código e banco)", async () => {
    const { ator: caixa } = await caixaAberto();
    const pedir = (valorCentavos: number) => pedirAutorizacao(db, caixa, { contexto: { operacao: "sangria", valorCentavos }, chave: ch() });
    // P1: o gerente dois vê o valor e recusa. P2 (o mesmo valor): o supervisor aprova. A sangria usa o P2.
    const p1 = await pedir(1111);
    await verValorDaAutorizacao(db, gerente2, { id: p1.id });
    await responderAutorizacao(db, gerente2, { id: p1.id, aprovado: false });
    const p2 = await pedir(1111);
    await responderAutorizacao(db, supervisor, { id: p2.id, aprovado: true });
    const e1 = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 1111, motivo: "Cofre", envelope: e1, autorizacao: { autorizacaoId: p2.id }, chave: ch() });
    // P3: o gerente dois vê o valor, o supervisor aprova, e a sangria 2 usa o P3. A sangria 3 vem depois, pela senha.
    const p3 = await pedir(700);
    await verValorDaAutorizacao(db, gerente2, { id: p3.id });
    await responderAutorizacao(db, supervisor, { id: p3.id, aprovado: true });
    const [e2, e3] = [env(), env()];
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 700, motivo: "Cofre", envelope: e2, autorizacao: { autorizacaoId: p3.id }, chave: ch() });
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 900, motivo: "Cofre", envelope: e3, autorizacao: sup, chave: ch() });
    const id = async (numero: string) => (await listarEnvelopes(db, gerente)).find((e) => e.numero === numero)!.id;
    const recontar = async (quem: Ator, numero: string, valor: number) => recontarEnvelope(db, quem, { envelopeId: await id(numero), encontrado: true, contado: emCedulas(valor) });

    // A sangria 1: o gerente dois viu o valor no P1 (recusado, do mesmo caixa, antes da sangria). Código e banco recusam.
    expect((await erroDe(recontar(gerente2, e1, 1111))).message).toMatch(/já viu o valor/);
    await expect(
      sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
        VALUES (${await id(e1)}, true, 1111, '{}', 0, ${gerente2.usuarioId})`.execute(db),
    ).rejects.toThrow(/já viu o valor/);
    const recusa = (await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'caixa.conferir' AND resultado = 'recusado'
      AND alvo_tipo = 'caixa_envelope' AND alvo_id = ${String(await id(e1))} AND detalhes->>'motivo' = 'conhece_o_valor'`.execute(db)).rows[0]!.n;
    expect(recusa).toBe("1");
    // A sangria 2: viu o P3, que é o dela. Recusado.
    expect((await erroDe(recontar(gerente2, e2, 700))).message).toMatch(/já viu o valor/);
    // A sangria 3: o P3 foi usado na sangria 2 (outro valor): o gerente dois reconta.
    expect((await recontar(gerente2, e3, 900)).recontagem).toMatchObject({ diferencaCentavos: 0 });
    // Quem não viu (o sócio gerente) reconta as outras.
    await recontar(socioGerente, e1, 1111);
    await recontar(socioGerente, e2, 700);
    // Para quem viu, o valor do pedido continua aparecendo (ele já sabe); o supervisor ficou entre os que viram.
    expect((await listarAutorizacoes(db, gerente2)).find((y) => y.id === p1.id)?.resumo).toBe("Sangria de R$ 11,11");
    const supViu = (await sql<{ c: boolean }>`SELECT caixa_conhece_a_sangria(${supervisor.usuarioId}, m.id) AS c FROM caixa_movimento m JOIN caixa_envelope en ON en.movimento_id = m.id
      WHERE en.numero = ${e1}`.execute(db)).rows[0]!.c;
    expect(supViu).toBe(true);
    // "Ver o valor" de pedido já respondido, sem a recontagem: recusado (sem o valor) para quem ainda não viu.
    const p4 = await pedir(1300);
    await responderAutorizacao(db, supervisor, { id: p4.id, aprovado: false });
    const naoViu = await erroDe(verValorDaAutorizacao(db, socioGerente, { id: p4.id }));
    expect(naoViu.codigo).toBe("conflito");
    expect(naoViu.message).not.toMatch(/13,00/);
  });

  it("quem fez a contagem surpresa depois de uma sangria viu o esperado: não reconta essa sangria, só as de depois (código e banco)", async () => {
    const { ator: caixa } = await caixaAberto();
    const [antes, depois] = [env(), env()];
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 2500, motivo: "Cofre", envelope: antes, autorizacao: sup, chave: ch() });
    const s = (await situacaoDoCaixa(db, caixa)).sessao!.id;
    const { inicioId } = await iniciarContagemSurpresa(db, socioGerente, { sessaoId: s });
    const r = await contagemSurpresa(db, socioGerente, { inicioId, contado: { "5000": 1, "2000": 1, "500": 1 } });
    expect(r).toMatchObject({ esperadoCentavos: 7500, diferencaCentavos: 0 });
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 1500, motivo: "Cofre", envelope: depois, autorizacao: sup, chave: ch() });
    const id = async (numero: string) => (await listarEnvelopes(db, gerente)).find((e) => e.numero === numero)!.id;
    expect((await erroDe(recontarEnvelope(db, socioGerente, { envelopeId: await id(antes), encontrado: true, contado: { "2000": 1, "500": 1 } }))).message).toMatch(/já viu o valor/);
    await expect(
      sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
        VALUES (${await id(antes)}, true, 2500, '{}', 0, ${socioGerente.usuarioId})`.execute(db),
    ).rejects.toThrow(/já viu o valor/);
    expect((await recontarEnvelope(db, socioGerente, { envelopeId: await id(depois), encontrado: true, contado: { "1000": 1, "500": 1 } })).recontagem).toMatchObject({ diferencaCentavos: 0 });
    // Fecha (100 - 25 - 15 = 60, tudo no envelope): com a sangria de antes ainda no cofre, o relatório não mostra os números da
    // contagem surpresa (o esperado dela desconta a sangria).
    const fe = env();
    await fecharCaixa(db, caixa, { contado: { "5000": 1, "1000": 1 }, deixado: {}, envelope: fe, chave: ch() });
    const cego = await relatorioDoFechamento(db, gerente2, { sessaoId: s });
    expect(cego.surpresas).toEqual([expect.objectContaining({ contadoCentavos: null, esperadoCentavos: null, diferencaCentavos: null })]);
    // Outro gerente reconta a de antes e o do fechamento: a contagem surpresa aparece inteira.
    expect((await recontarEnvelope(db, gerente2, { envelopeId: await id(antes), encontrado: true, contado: { "2000": 1, "500": 1 } })).recontagem).toMatchObject({ diferencaCentavos: 0 });
    await recontarEnvelope(db, gerente2, { envelopeId: await id(fe), encontrado: true, contado: { "5000": 1, "1000": 1 } });
    expect((await relatorioDoFechamento(db, gerente2, { sessaoId: s })).surpresas).toEqual([expect.objectContaining({ contadoCentavos: 7500, esperadoCentavos: 7500, diferencaCentavos: 0 })]);
  });

  it("a conferência espera a recontagem: sem alerta nem evento antes; acima da tolerância, o alerta sai uma vez só na última recontagem", async () => {
    const { ator: caixa, sessaoId } = await caixaAberto();
    const [s1, fe] = [env(), env()];
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 2000, motivo: "Cofre", envelope: s1, autorizacao: sup, chave: ch() });
    // Esperado 80,00; conta 50,00 e deixa nada: falta 30,00, com o envelope do fechamento de 50,00.
    await fecharCaixa(db, caixa, { contado: { "5000": 1 }, deixado: {}, envelope: fe, chave: ch() });
    const alertas = async () => (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'caixa.diferenca' AND dados->>'sessaoId' = ${String(sessaoId)}`.execute(db)).rows;
    const eventos = async () => (await sql`SELECT 1 FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(sessaoId)}`.execute(db)).rows.length;
    expect(await alertas()).toEqual([]);
    expect(await eventos()).toBe(0);
    // O "Precisa de você" não mostra a diferença deste fechamento (a linha dos envelopes pede a recontagem).
    expect(vazou("hoje", await painelDeHoje(db, socioGerente, {}), [], ["de R$ 30,00"])).toEqual([]);
    const id = async (numero: string) => (await listarEnvelopes(db, gerente)).find((e) => e.numero === numero)!.id;
    await recontarEnvelope(db, gerente2, { envelopeId: await id(s1), encontrado: true, contado: { "2000": 1 } });
    expect(await alertas()).toEqual([]);
    await recontarEnvelope(db, gerente2, { envelopeId: await id(fe), encontrado: true, contado: { "5000": 1 } });
    expect(await alertas()).toEqual([{ texto: expect.stringMatching(/falta de R\$ 30,00/) }]);
    expect(await eventos()).toBe(0);
    const r = await relatorioDoFechamento(db, gerente2, { sessaoId });
    expect(r).toMatchObject({ diferencaCentavos: -3000, situacao: "para_conferir", podeConferir: true });
    await conferirFechamento(db, gerente2, { sessaoId, justificativa: "Troco a mais, conferido" });
    expect(await eventos()).toBe(1);
    expect(await alertas()).toHaveLength(1);
  });
});
