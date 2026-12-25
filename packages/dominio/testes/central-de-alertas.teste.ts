/**
 * Central de alertas (decisão 0042, parte 3), contra PostgreSQL real:
 * - cada alerta só aparece para quem tem as ações da tela de destino (mesmo que o aviso tenha nascido para o
 *   cargo); o cartão dos envelopes, só para quem reconta;
 * - "Resolver" grava quem e quando (aviso_resolucao), "Desfazer" só logo depois e só o próprio, nada é
 *   apagado;
 * - alerta de dinheiro e de autorização não sai à mão: sai quando a conferência, a recontagem ou a resposta
 *   é feita, com quem fez; o de dinheiro sem ação sai quando vence;
 * - autorização mostra quando vence e some quando vence sem resposta;
 * - "N em aberto" conta só o que está em aberto.
 * Cada teste usa uma loja própria (os avisos de outros arquivos de teste não entram).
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
  comoSaiDoAviso,
  conferirFechamento,
  criarAlerta,
  criarTerminal,
  cpfFicticio, criarUsuario,
  darCiencia,
  desfazerResolucao,
  enviarComunicado,
  DESTINOS_DO_CATALOGO,
  destinoDoAviso,
  fecharCaixa,
  ITENS_DO_MENU_AGRUPADO,
  APLICATIVOS,
  MINUTOS_PARA_DESFAZER,
  pedirAutorizacao,
  recontarEnvelope,
  resolverAviso,
  responderAutorizacao,
  situacaoDoCaixa,
  TIPOS_DO_CATALOGO,
  TIPOS_SEM_RESOLVER_A_MAO,
  type Ator,
  type CartaoDeAlerta,
} from "../src/index";
import { turnosDoDiaTodo } from "../src/semente";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let dono: Ator;
let socioGerente: Ator;
let gerente: Ator;
let supervisor: Ator;
let atendente: Ator;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const ch = () => `teste-central-${sufixo}-${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  dono = await atorDoCargo(db, "dono");
  socioGerente = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
});
afterAll(async () => {
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("Era para dar erro.");
}

/** Uma loja só deste teste, com turnos o dia todo. */
async function loja(): Promise<number> {
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja alertas")} FROM unidade WHERE id = ${dono.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  await turnosDoDiaTodo(db, u);
  return u;
}
const na = (a: Ator, u: number): Ator => ({ ...a, unidadeId: u });

/** Só no teste: um caixa novo, com o caixa aberto num terminal novo da loja (fundo de R$ 100,00). */
async function caixaAberto(u: number): Promise<Ator> {
  const sg = na(socioGerente, u);
  const login = `central.cx.${sufixo}.${++n}`;
  await criarUsuario(db, sg, { cpf: cpfFicticio(), nome: `Caixa central ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const a = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, sg, { nome: `Central ${sufixo} ${n}` })).id;
  await abrirCaixa(db, a, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: ch() });
  return a;
}

const central = (a: Ator, u: number) => centralDeAlertas(db, na(a, u));
const cartaoDo = (cartoes: CartaoDeAlerta[], id: string) => cartoes.find((c) => c.ids.includes(id));

describe("quem vê cada alerta: só quem abre a tela de destino", () => {
  let u: number;
  let diferenca: string;
  let repor: string;
  let tolerancia: string;
  beforeAll(async () => {
    u = await loja();
    // Nascem também para o supervisor, mas ele não abre Fechamentos nem Compras: não aparecem para ele.
    diferenca = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente_geral", "gerente", "dono", "supervisor"], tipo: "caixa.diferenca", texto: "Fechamento com falta (teste).", dados: { sessaoId: 999999 } });
    repor = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente_geral", "gerente", "supervisor"], tipo: "estoque.repor", prioridade: "normal", texto: "Queijo entrou em reposição (teste)." });
    tolerancia = await criarAlerta(db, { unidadeId: u, paraCargos: ["dono", "gerente_geral"], tipo: "caixa.tolerancia", prioridade: "normal", texto: "Tolerância mudou (teste)." });
  });

  it("gerente: diferença com Conferir e reposição com Repor; a mudança de tolerância não nasceu para ele", async () => {
    const c = await central(gerente, u);
    expect(cartaoDo(c.cartoes, diferenca)).toMatchObject({ estado: "aberto", comoSai: "acao", situacao: "urgente", acao: { texto: "Conferir", caminho: "/fechamentos-do-caixa" } });
    expect(cartaoDo(c.cartoes, repor)).toMatchObject({ estado: "aberto", comoSai: "mao", acao: { texto: "Repor", caminho: "/estoque/compras" } });
    expect(cartaoDo(c.cartoes, tolerancia)).toBeUndefined();
  });

  it("supervisor: o aviso nasceu para ele, mas ele não abre a tela de destino, então não vê", async () => {
    const c = await central(supervisor, u);
    expect(cartaoDo(c.cartoes, diferenca)).toBeUndefined();
    expect(cartaoDo(c.cartoes, repor)).toBeUndefined();
    expect(c.cartoes.some((x) => x.chave === "envelopes")).toBe(false);
    // O sino (número e bipe) segue a mesma regra: a caixa de avisos dele também não traz esses alertas.
    const sino = (await caixaDeAvisos(db, na(supervisor, u))).map((a) => a.id);
    expect(sino).not.toContain(diferenca);
    expect(sino).not.toContain(repor);
    expect((await caixaDeAvisos(db, na(gerente, u))).map((a) => a.id)).toEqual(expect.arrayContaining([diferenca, repor]));
  });

  it("sócio investidor: a tolerância com Ver nos Ajustes do caixa", async () => {
    const c = await central(dono, u);
    expect(cartaoDo(c.cartoes, tolerancia)).toMatchObject({ titulo: "Tolerância do caixa mudou", acao: { texto: "Ver", caminho: "/configuracoes?secao=caixa&tela=caixa" } });
  });

  it("atendente: nada da gestão; a mesa que chamou, com Ver mesa", async () => {
    const mesa = await criarAlerta(db, { unidadeId: u, paraCargos: ["atendente", "supervisor"], tipo: "mesa.chamado", texto: "Mesa 7 chamou (teste)." });
    const c = await central(atendente, u);
    expect(c.cartoes.map((x) => x.tipo)).not.toContain("caixa.diferenca");
    expect(cartaoDo(c.cartoes, mesa)).toMatchObject({ acao: { texto: "Ver mesa", caminho: "/atendimento" } });
  });

  it("sem entrar: recusado e registrado", async () => {
    expect((await erroDe(centralDeAlertas(db, null))).codigo).toBe("nao_autenticado");
    expect((await erroDe(centralDeAlertas(db, { ...gerente, segundoFator: "pendente" }))).codigo).toBe("segundo_fator");
  });
});

describe("Resolver grava quem e quando; Desfazer logo depois; nada é apagado", () => {
  let u: number;
  let aviso: string;
  beforeAll(async () => {
    u = await loja();
    aviso = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente", "dono"], tipo: "estoque.usando_guardado", prioridade: "normal", texto: "Usando o guardado (teste)." });
  });

  it("gerente resolve: Resolvidos mostra quem e quando; a linha fica gravada; o sino também vê resolvido", async () => {
    const antes = await central(gerente, u);
    expect(cartaoDo(antes.cartoes, aviso)!.estado).toBe("aberto");
    await resolverAviso(db, na(gerente, u), Number(aviso));
    await resolverAviso(db, na(gerente, u), Number(aviso)); // repetir não muda nada
    const c = await central(gerente, u);
    const cartao = cartaoDo(c.cartoes, aviso)!;
    expect(cartao).toMatchObject({ estado: "resolvido", resolvidoPor: gerente.nome });
    expect(Math.abs(new Date(cartao.resolvidoEm!).getTime() - Date.now())).toBeLessThan(60_000);
    expect(new Date(cartao.podeDesfazerAte!).getTime() - new Date(cartao.resolvidoEm!).getTime()).toBe(MINUTOS_PARA_DESFAZER * 60_000);
    const linhas = await sql<{ usuario_id: number; resolvido: boolean }>`SELECT usuario_id, resolvido FROM aviso_resolucao WHERE aviso_id = ${aviso} ORDER BY id`.execute(db);
    expect(linhas.rows).toEqual([{ usuario_id: gerente.usuarioId, resolvido: true }]);
    expect((await caixaDeAvisos(db, na(gerente, u))).find((a) => a.id === aviso)!.situacao).toBe("resolvido");
    // Cada pessoa tem a própria situação (decisão 0013): para o sócio continua em aberto.
    expect(cartaoDo((await central(dono, u)).cartoes, aviso)!.estado).toBe("aberto");
  });

  it("Desfazer: volta a aberto com uma linha nova (a primeira data em aviso_destino continua); só o próprio desfaz", async () => {
    // O sócio não resolveu: desfazer não muda nada para ele nem para o gerente.
    await desfazerResolucao(db, na(dono, u), Number(aviso));
    expect(cartaoDo((await central(gerente, u)).cartoes, aviso)!.estado).toBe("resolvido");
    await desfazerResolucao(db, na(gerente, u), Number(aviso));
    const c = await central(gerente, u);
    expect(cartaoDo(c.cartoes, aviso)).toMatchObject({ estado: "aberto", resolvidoPor: null, podeDesfazerAte: null });
    expect((await caixaDeAvisos(db, na(gerente, u))).find((a) => a.id === aviso)!.situacao).not.toBe("resolvido");
    const linhas = await sql<{ resolvido: boolean }>`SELECT resolvido FROM aviso_resolucao WHERE aviso_id = ${aviso} AND usuario_id = ${gerente.usuarioId} ORDER BY id`.execute(db);
    expect(linhas.rows.map((x) => x.resolvido)).toEqual([true, false]);
    const destino = await sql<{ resolvido_em: Date | null }>`SELECT resolvido_em FROM aviso_destino WHERE aviso_id = ${aviso} AND usuario_id = ${gerente.usuarioId}`.execute(db);
    expect(destino.rows[0]!.resolvido_em).not.toBeNull();
    // Nada se apaga nem muda: a tabela recusa.
    await expect(sql`DELETE FROM aviso_resolucao WHERE aviso_id = ${aviso}`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE aviso_resolucao SET resolvido = true WHERE aviso_id = ${aviso}`.execute(db)).rejects.toThrow();
    // Resolver de novo vale.
    await resolverAviso(db, na(gerente, u), Number(aviso));
    expect(cartaoDo((await central(gerente, u)).cartoes, aviso)!.estado).toBe("resolvido");
  });

  it(`Desfazer só até ${MINUTOS_PARA_DESFAZER} minutos depois de resolver`, async () => {
    const velho = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.abastecer", prioridade: "normal", texto: "Abastecer (teste).", dados: { area: "cozinha" } });
    await central(gerente, u); // entrega
    await sql`INSERT INTO aviso_resolucao (aviso_id, usuario_id, resolvido, em) VALUES (${velho}, ${gerente.usuarioId}, true, clock_timestamp() - interval '11 minutes')`.execute(db);
    const cartao = cartaoDo((await central(gerente, u)).cartoes, velho)!;
    expect(cartao).toMatchObject({ estado: "resolvido", podeDesfazerAte: null });
    expect((await erroDe(desfazerResolucao(db, na(gerente, u), Number(velho)))).codigo).toBe("conflito");
  });

  it("aviso que não chegou à pessoa: não encontrado (nem para resolver nem para desfazer)", async () => {
    const deOutro = await criarAlerta(db, { unidadeId: u, paraCargos: ["dono"], tipo: "estoque.repor", texto: "Só do sócio (teste)." });
    expect((await erroDe(resolverAviso(db, na(gerente, u), Number(deOutro)))).codigo).toBe("nao_encontrado");
    expect((await erroDe(desfazerResolucao(db, na(gerente, u), Number(deOutro)))).codigo).toBe("nao_encontrado");
  });

  it("dois toques ao mesmo tempo: uma linha só", async () => {
    const duplo = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.repor", prioridade: "normal", texto: "Duplo (teste)." });
    await central(gerente, u);
    await Promise.all([resolverAviso(db, na(gerente, u), Number(duplo)), resolverAviso(db, na(gerente, u), Number(duplo))]);
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso_resolucao WHERE aviso_id = ${duplo}`.execute(db);
    expect(r.rows[0]!.n).toBe(1);
  });
});

describe("dinheiro e autorização: só saem quando a ação é feita", () => {
  let u: number;
  let caixa1: Ator;
  let caixa2: Ator;
  let sessao1: number;
  let sessaoDoEnvelope: number;

  beforeAll(async () => {
    u = await loja();
    // Caixa 1 fecha com R$ 50,00 a menos, tudo de troco (sem envelope): o alerta da diferença sai na hora.
    caixa1 = await caixaAberto(u);
    sessao1 = (await fecharCaixa(db, caixa1, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() })).sessaoId;
    // Outro caixa fecha certo, com o envelope para recontar (decisão 0069: a conferência dele espera a recontagem).
    const caixaDoEnvelope = await caixaAberto(u);
    sessaoDoEnvelope = (await fecharCaixa(db, caixaDoEnvelope, { contado: { "5000": 2 }, deixado: {}, envelope: `C${Date.now().toString(36)}`.slice(-20), chave: ch() })).sessaoId;
    caixa2 = await caixaAberto(u);
  });

  it("diferença no fechamento: sem Resolver (o servidor recusa); sai com a conferência, com quem conferiu", async () => {
    const c = await central(gerente, u);
    const dif = c.cartoes.find((x) => x.tipo === "caixa.diferenca")!;
    expect(dif).toMatchObject({ estado: "aberto", comoSai: "acao", acao: { texto: "Conferir" } });
    expect((await erroDe(resolverAviso(db, na(gerente, u), Number(dif.ids[0])))).codigo).toBe("conflito");
    expect((await central(gerente, u)).cartoes.find((x) => x.tipo === "caixa.diferenca")!.estado).toBe("aberto");
    await conferirFechamento(db, na(gerente, u), { sessaoId: sessao1, justificativa: "Troco dado a mais (teste)." });
    const depois = (await central(socioGerente, u)).cartoes.find((x) => x.ids.includes(dif.ids[0]!))!;
    expect(depois).toMatchObject({ estado: "resolvido", resolvidoPor: gerente.nome, acao: { texto: "Ver" } });
  });

  it("envelope para recontar: um cartão do Cofre que sai quando o envelope é recontado", async () => {
    const antes = (await central(gerente, u)).cartoes.find((x) => x.chave === "envelopes")!;
    expect(antes).toMatchObject({ estado: "aberto", comoSai: "acao", acao: { texto: "Recontar", caminho: "/cofre" } });
    expect(antes.texto).not.toMatch(/R\$/); // a recontagem é cega
    const env = (await sql<{ id: number }>`SELECT id FROM caixa_envelope WHERE sessao_id = ${sessaoDoEnvelope}`.execute(db)).rows[0]!.id;
    await recontarEnvelope(db, na(socioGerente, u), { envelopeId: env, encontrado: true, contado: { "5000": 2 } });
    expect((await central(gerente, u)).cartoes.some((x) => x.chave === "envelopes")).toBe(false);
  });

  it("sangria acima do esperado: sai quando aquele envelope é recontado, com quem recontou", async () => {
    // Um envelope de verdade (o do fechamento de outro caixa) e o alerta que aponta para ele.
    const caixa3 = await caixaAberto(u);
    const numero = `S${Date.now().toString(36)}`.slice(-20);
    const s3 = (await fecharCaixa(db, caixa3, { contado: { "5000": 2 }, deixado: {}, envelope: numero, chave: ch() })).sessaoId;
    const envelope = (await sql<{ id: number }>`SELECT id FROM caixa_envelope WHERE sessao_id = ${s3}`.execute(db)).rows[0]!.id;
    const alerta = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente", "gerente_geral"], tipo: "caixa.sangria_alem", texto: "Sangria além (teste).", dados: { sessaoId: s3, envelope: numero } });
    expect(cartaoDo((await central(gerente, u)).cartoes, alerta)).toMatchObject({ estado: "aberto", comoSai: "acao", acao: { texto: "Recontar", caminho: "/cofre" } });
    expect((await erroDe(resolverAviso(db, na(gerente, u), Number(alerta)))).codigo).toBe("conflito");
    await recontarEnvelope(db, na(socioGerente, u), { envelopeId: envelope, encontrado: true, contado: { "5000": 2 } });
    expect(cartaoDo((await central(gerente, u)).cartoes, alerta)).toMatchObject({ estado: "resolvido", resolvidoPor: socioGerente.nome });
  });

  it("autorização: mostra quando vence, não sai à mão, sai com a resposta (com quem respondeu)", async () => {
    const pedido = await pedirAutorizacao(db, caixa2, { contexto: { operacao: "sangria", valorCentavos: 2000 }, chave: ch() });
    const c = await central(gerente, u);
    const cartao = c.cartoes.find((x) => x.tipo === "caixa.autorizacao" && x.estado === "aberto")!;
    expect(cartao).toMatchObject({ comoSai: "acao", acao: { texto: "Aprovar", caminho: "/autorizacoes" } });
    const falta = new Date(cartao.venceEm!).getTime() - new Date(c.agora).getTime();
    expect(falta).toBeGreaterThan(9 * 60_000);
    expect(falta).toBeLessThanOrEqual(10 * 60_000);
    expect((await erroDe(resolverAviso(db, na(gerente, u), Number(cartao.ids[0])))).codigo).toBe("conflito");
    // Quem aprova é um gerente desta loja.
    const login = `central.ger.${sufixo}.${++n}`;
    await criarUsuario(db, na(socioGerente, u), { cpf: cpfFicticio(), nome: `Gerente central ${n}`, login, senha: SENHA_DE_TESTE, cargo: "gerente" });
    const gerenteDaLoja = await atorDoCargo(db, "gerente", login);
    await responderAutorizacao(db, gerenteDaLoja, { id: pedido.id, aprovado: true });
    expect(cartaoDo((await central(supervisor, u)).cartoes, cartao.ids[0]!)).toMatchObject({ estado: "resolvido", titulo: "Autorização aprovada", resolvidoPor: gerenteDaLoja.nome, venceEm: null });
  });

  it("autorização vencida sem resposta some da lista (de todas as abas)", async () => {
    const s2 = (await sql<{ id: number }>`SELECT id FROM caixa_sessao WHERE operador_id = ${caixa2.usuarioId} AND fechada_em IS NULL`.execute(db)).rows[0]!.id;
    const pedidoId = (
      await sql<{ id: number }>`INSERT INTO caixa_autorizacao_pedido (unidade_id, sessao_id, pedido_por, operacao, contexto, resumo, chave, criado_em, expira_em)
        VALUES (${u}, ${s2}, ${caixa2.usuarioId}, 'sangria', '{}'::jsonb, 'Sangria de teste', ${ch()}, clock_timestamp() - interval '20 minutes', clock_timestamp() - interval '10 minutes')
        RETURNING id`.execute(db)
    ).rows[0]!.id;
    const alerta = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "caixa.autorizacao", texto: "Pede autorização (teste).", dados: { pedidoId } });
    expect(cartaoDo((await central(gerente, u)).cartoes, alerta)).toBeUndefined();
  });

  it("Desfazer em alerta de dinheiro: conflito; e quem não abre a tela de destino não resolve pela API", async () => {
    const dif = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente", "supervisor"], tipo: "caixa.diferenca", texto: "Diferença (teste do desfazer).", dados: { sessaoId: 999998 } });
    await central(gerente, u);
    await central(supervisor, u);
    expect((await erroDe(desfazerResolucao(db, na(gerente, u), Number(dif)))).codigo).toBe("conflito");
    // O supervisor recebeu o aviso, mas não o vê na central: nem resolve, nem desfaz, nem dá ciência.
    expect((await erroDe(resolverAviso(db, na(supervisor, u), Number(dif)))).codigo).toBe("nao_encontrado");
    expect((await erroDe(desfazerResolucao(db, na(supervisor, u), Number(dif)))).codigo).toBe("nao_encontrado");
  });
});

describe("Dar ciência (envelope, contagem surpresa e vigia do caixa)", () => {
  let u: number;
  let outroGerente: Ator;
  beforeAll(async () => {
    u = await loja();
    const login = `central.ger2.${sufixo}.${++n}`;
    await criarUsuario(db, na(socioGerente, u), { cpf: cpfFicticio(), nome: `Gerente ciência ${n}`, login, senha: SENHA_DE_TESTE, cargo: "gerente" });
    outroGerente = await atorDoCargo(db, "gerente", login);
  });
  const PARA = ["gerente_geral", "gerente", "dono", "administrador", "supervisor"] as const;

  it("os tipos de ciência: sem Resolver, sem deslize, sem Desfazer; o botão só para quem tem caixa.conferir", async () => {
    for (const tipo of ["caixa.envelope", "caixa.surpresa", "caixa.diferenca_repetida", "caixa.estorno_rapido", "caixa.muitos_descontos", "caixa.pix"]) {
      const id = await criarAlerta(db, { unidadeId: u, paraCargos: [...PARA], tipo, texto: `${tipo} (teste).` });
      const c = cartaoDo((await central(gerente, u)).cartoes, id)!;
      expect(c, tipo).toMatchObject({ estado: "aberto", comoSai: "ciencia", podeDarCiencia: true });
      expect((await erroDe(resolverAviso(db, na(gerente, u), Number(id)))).codigo, tipo).toBe("conflito");
      expect((await erroDe(desfazerResolucao(db, na(gerente, u), Number(id)))).codigo, tipo).toBe("conflito");
    }
    expect(comoSaiDoAviso("caixa.diferenca_repetida", "alerta")).toBe("ciencia");
  });

  it("sem caixa.conferir: recusado e registrado na auditoria", async () => {
    const id = await criarAlerta(db, { unidadeId: u, paraCargos: [...PARA], tipo: "caixa.surpresa", texto: "Surpresa com falta (teste da recusa)." });
    await central(supervisor, u);
    expect((await erroDe(darCiencia(db, na(supervisor, u), Number(id), { justificativa: "Conferi com o operador do caixa." }))).codigo).toBe("sem_permissao");
    const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${supervisor.usuarioId} AND acao = 'caixa.conferir' AND resultado = 'recusado' AND alvo_tipo = 'aviso' AND alvo_id = ${id}`.execute(db);
    expect(recusa.rows[0]!.n).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso_ciencia WHERE aviso_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("sem justificativa (ou com menos de 10 letras): recusado", async () => {
    const id = await criarAlerta(db, { unidadeId: u, paraCargos: [...PARA], tipo: "caixa.envelope", texto: "Envelope com falta (teste da justificativa)." });
    await central(gerente, u);
    for (const dados of [{}, { justificativa: "" }, { justificativa: "  curta   " }, { justificativa: "123456789" }, { justificativa: "x".repeat(501) }, { justificativa: "Conferi tudo certo.", extra: 1 }])
      expect((await erroDe(darCiencia(db, na(gerente, u), Number(id), dados))).codigo, JSON.stringify(dados).slice(0, 40)).toBe("dados_invalidos");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso_ciencia WHERE aviso_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("com tudo certo: grava quem, quando e o texto, vai para a auditoria e sai da lista para todos", async () => {
    const id = await criarAlerta(db, { unidadeId: u, paraCargos: [...PARA], tipo: "caixa.diferenca_repetida", texto: "Teste caixa teve diferença 3 vezes (teste)." });
    await central(outroGerente, u);
    await central(gerente, u);
    const texto = "Conversei com o operador; foi troco errado.";
    await darCiencia(db, na(gerente, u), Number(id), { justificativa: `  ${texto}  ` });
    await darCiencia(db, na(gerente, u), Number(id), { justificativa: texto }); // toque duplo
    const linha = await sql<{ por: number; justificativa: string; em: Date }>`SELECT por, justificativa, em FROM aviso_ciencia WHERE aviso_id = ${id}`.execute(db);
    expect(linha.rows).toEqual([{ por: gerente.usuarioId, justificativa: texto, em: expect.any(Date) }]);
    const auditoria = await sql<{ detalhes: Record<string, unknown> }>`SELECT detalhes FROM auditoria WHERE usuario_id = ${gerente.usuarioId} AND acao = 'caixa.conferir' AND resultado = 'permitido' AND alvo_tipo = 'aviso' AND alvo_id = ${id}`.execute(db);
    expect(auditoria.rows).toEqual([{ detalhes: { ciencia: true, tipo: "caixa.diferenca_repetida", justificativa: texto } }]);
    // Para o outro gerente também saiu, com quem deu ciência e o texto.
    expect(cartaoDo((await central(outroGerente, u)).cartoes, id)).toMatchObject({ estado: "resolvido", resolvidoPor: gerente.nome, justificativa: texto, podeDarCiencia: false });
    // Outra ciência com outro texto: conflito; nada se apaga nem muda.
    expect((await erroDe(darCiencia(db, na(outroGerente, u), Number(id), { justificativa: "Outra justificativa qualquer." }))).codigo).toBe("conflito");
    await expect(sql`UPDATE aviso_ciencia SET justificativa = 'mudou aqui de propósito' WHERE aviso_id = ${id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM aviso_ciencia WHERE aviso_id = ${id}`.execute(db)).rejects.toThrow();
  });

  it("justificativa com quebra de linha: vira espaço antes de validar e de gravar", async () => {
    const id = await criarAlerta(db, { unidadeId: u, paraCargos: [...PARA], tipo: "caixa.estorno_rapido", texto: "Estorno rápido (teste da quebra de linha)." });
    await central(gerente, u);
    // Só quebras de linha e poucas letras: continua curta demais.
    expect((await erroDe(darCiencia(db, na(gerente, u), Number(id), { justificativa: "abc\n\r\ndef" }))).codigo).toBe("dados_invalidos");
    await darCiencia(db, na(gerente, u), Number(id), { justificativa: "Conferi a gaveta\ncom o operador\r\ne estava certo." });
    const r = await sql<{ justificativa: string }>`SELECT justificativa FROM aviso_ciencia WHERE aviso_id = ${id}`.execute(db);
    expect(r.rows[0]!.justificativa).toBe("Conferi a gaveta com o operador e estava certo.");
  });

  it("três pessoas com caixa.conferir dão ciência ao mesmo tempo: uma fica, as outras dão conflito, uma linha de auditoria", async () => {
    const id = await criarAlerta(db, { unidadeId: u, paraCargos: [...PARA], tipo: "caixa.muitos_descontos", texto: "Muitos descontos (teste de concorrência)." });
    const pessoas = [na(gerente, u), na(socioGerente, u), na(outroGerente, u)];
    for (const a of pessoas) await centralDeAlertas(db, a);
    const r = await Promise.allSettled(pessoas.map((a, k) => darCiencia(db, a, Number(id), { justificativa: `Ciência ao mesmo tempo, pessoa ${k + 1}.` })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusas = r.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(recusas).toHaveLength(2);
    for (const x of recusas) expect(x.reason).toBeInstanceOf(ErroDeRegra);
    expect(recusas.map((x) => (x.reason as ErroDeRegra).codigo)).toEqual(["conflito", "conflito"]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso_ciencia WHERE aviso_id = ${id}`.execute(db)).rows[0]!.n).toBe(1);
    const auditoria = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'caixa.conferir' AND alvo_tipo = 'aviso' AND alvo_id = ${id} AND resultado = 'permitido'`.execute(db);
    expect(auditoria.rows[0]!.n).toBe(1);
  });

  it("sem ciência, vence em 7 dias: \"Venceu sem ciência\", conta em Resolvidos e não aceita mais ciência", async () => {
    const vencido = (
      await sql<{ id: string }>`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, criado_em)
        VALUES (${u}, ARRAY['gerente']::text[], 'caixa.envelope', 'Envelope antigo (teste).', 'urgente', 'alerta', now() - interval '1 hour', now() - interval '8 days') RETURNING id::text AS id`.execute(db)
    ).rows[0]!.id;
    await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, entregue_em) VALUES (${vencido}, ${gerente.usuarioId}, 'gerente', now() - interval '8 days')`.execute(db);
    const c = await central(gerente, u);
    expect(cartaoDo(c.cartoes, vencido)).toMatchObject({ estado: "encerrado", comoSai: "ciencia", resolvidoPor: null, podeDarCiencia: false });
    expect(c.contagem.resolvidos).toBe(c.cartoes.filter((x) => x.estado === "resolvido" || (x.estado === "encerrado" && x.comoSai === "ciencia")).length);
    expect((await erroDe(darCiencia(db, na(gerente, u), Number(vencido), { justificativa: "Tarde demais para isto." }))).codigo).toBe("conflito");
  });
});

describe("Desfazer em comunicado", () => {
  it("\"Li e entendi\" não se desfaz (conflito)", async () => {
    const { id } = await enviarComunicado(db, gerente, { texto: `Comunicado do teste ${sufixo}`, cargos: ["supervisor"] });
    const c = cartaoDo((await centralDeAlertas(db, supervisor)).cartoes, id)!;
    expect(c).toMatchObject({ comoSai: "leitura", estado: "aberto" });
    await resolverAviso(db, supervisor, Number(id));
    expect((await erroDe(desfazerResolucao(db, supervisor, Number(id)))).codigo).toBe("conflito");
    expect(cartaoDo((await centralDeAlertas(db, supervisor)).cartoes, id)).toMatchObject({ estado: "resolvido", podeDesfazerAte: null });
  });
});

describe("Ver mais antigos: nenhum aviso fica sem lugar", () => {
  it("o que tem mais de 30 dias vem na página seguinte; no fim, não há próxima", async () => {
    const u = await loja();
    const velho = (
      await sql<{ id: string }>`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, criado_em)
        VALUES (${u}, ARRAY['gerente']::text[], 'estoque.repor', 'Aviso de 40 dias (teste).', 'normal', 'alerta', now() - interval '33 days', now() - interval '40 days') RETURNING id::text AS id`.execute(db)
    ).rows[0]!.id;
    await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, entregue_em, visto_em, resolvido_em) VALUES (${velho}, ${gerente.usuarioId}, 'gerente', now() - interval '40 days', now() - interval '40 days', now() - interval '39 days')`.execute(db);
    const novo = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.repor", prioridade: "normal", texto: "Aviso de hoje (teste)." });
    const primeira = await central(gerente, u);
    expect(cartaoDo(primeira.cartoes, novo)).toBeTruthy();
    expect(cartaoDo(primeira.cartoes, velho)).toBeUndefined();
    expect(primeira.proximo).toBe(novo);
    // Sem nada nos últimos 30 dias, a primeira página vem vazia, mas aponta para os antigos.
    const u2 = await loja();
    const soVelho = (
      await sql<{ id: string }>`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, criado_em)
        VALUES (${u2}, ARRAY['gerente']::text[], 'estoque.repor', 'Só antigo (teste).', 'normal', 'alerta', now() - interval '33 days', now() - interval '40 days') RETURNING id::text AS id`.execute(db)
    ).rows[0]!.id;
    await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, entregue_em) VALUES (${soVelho}, ${gerente.usuarioId}, 'gerente', now() - interval '40 days')`.execute(db);
    const vazia = await central(gerente, u2);
    expect(vazia.cartoes).toEqual([]);
    expect(cartaoDo((await centralDeAlertas(db, na(gerente, u2), { antesDe: vazia.proximo! })).cartoes, soVelho)).toMatchObject({ estado: "encerrado" });
    const segunda = await centralDeAlertas(db, na(gerente, u), { antesDe: primeira.proximo });
    expect(cartaoDo(segunda.cartoes, velho)).toMatchObject({ estado: "resolvido", resolvidoPor: gerente.nome });
    expect(segunda.proximo).toBeNull();
    expect((await erroDe(centralDeAlertas(db, na(gerente, u), { antesDe: "abc" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(centralDeAlertas(db, na(gerente, u), { antesDe: "1", outro: "x" }))).codigo).toBe("dados_invalidos");
  });
});

describe("contagem: \"N em aberto\" e a aba Todos contam só o que está em aberto", () => {
  it("resolvido e vencido não contam; urgentes contam à parte", async () => {
    const u = await loja();
    const a = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.emergencia", prioridade: "urgente", texto: "Emergência (teste)." });
    await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.validade_curta", prioridade: "normal", texto: "Validade curta (teste)." });
    const b = await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.perto_do_vencimento", prioridade: "normal", texto: "Perto do vencimento (teste).", dados: { area: "cozinha" } });
    await central(gerente, u);
    await resolverAviso(db, na(gerente, u), Number(b));
    const c = await central(gerente, u);
    const abertos = c.cartoes.filter((x) => x.estado === "aberto");
    expect(c.contagem).toEqual({ urgentes: 1, abertos: abertos.length, resolvidos: 1 });
    expect(abertos.length).toBe(2);
    // Urgentes primeiro; os resolvidos depois dos abertos.
    expect(c.cartoes[0]!.ids).toContain(a);
    expect(c.cartoes.findIndex((x) => x.estado !== "aberto")).toBe(2);
  });

  it("vários itens para repor em aberto viram um cartão só, com os avisos dele", async () => {
    const u = await loja();
    const ids = [
      await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.repor", prioridade: "normal", texto: "Item A (teste)." }),
      await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente"], tipo: "estoque.repor", prioridade: "normal", texto: "Item B (teste)." }),
    ];
    const c = await central(gerente, u);
    const grupo = c.cartoes.find((x) => x.chave === "grupo-estoque.repor")!;
    expect(grupo.ids.sort()).toEqual([...ids].sort());
    expect(grupo.texto).toBe("2 itens entraram em reposição. Coloque na lista de compras.");
    expect(c.contagem.abertos).toBe(1);
  });
});

describe("catálogo", () => {
  it("dinheiro e autorização não saem à mão; comunicado sai com a leitura", () => {
    expect([...TIPOS_SEM_RESOLVER_A_MAO].sort()).toEqual([
      "caixa.autorizacao",
      "caixa.diferenca",
      "caixa.diferenca_repetida",
      "caixa.envelope",
      "caixa.estorno_rapido",
      "caixa.muitos_descontos",
      // Pix integrado (E19, decisão 0043): dinheiro que entrou pelo banco e não virou Pago.
      "caixa.pix",
      "caixa.sangria_alem",
      "caixa.surpresa",
    ]);
    expect(comoSaiDoAviso("comunicado", "comunicado")).toBe("leitura");
    expect(comoSaiDoAviso("tipo.novo", "alerta")).toBe("mao");
  });

  it("cada tela de destino existe e pede pelo menos a ação que a página confere", () => {
    // Uma tela pode pedir uma lista de ações (Configurações, parte 8: basta uma); o destino pode ter "?secao=".
    const lista = (a: string | readonly string[] | null) => (a === null ? null : typeof a === "string" ? [a] : [...a]);
    const telas = [...ITENS_DO_MENU_AGRUPADO.map((i) => ({ caminho: i.caminho, acao: lista(i.acao) })), ...APLICATIVOS.flatMap((a) => a.itens.map((i) => ({ caminho: i.caminho, acao: lista(i.acao) })))];
    for (const d of DESTINOS_DO_CATALOGO) {
      const daTela = telas.filter((t) => t.caminho === d.caminho.split("?")[0]);
      expect(daTela.length, d.caminho).toBeGreaterThan(0);
      expect(
        daTela.some((t) => t.acao === null || t.acao.some((a) => (d.exige as readonly string[]).includes(a))),
        `${d.caminho} pede ${d.exige.join(", ")}`,
      ).toBe(true);
    }
    expect(TIPOS_DO_CATALOGO.length).toBeGreaterThan(20);
  });

  it("estoque leva à área do aviso; sem a ação de nenhuma tela, o alerta não aparece", () => {
    expect(destinoDoAviso("cozinheira", "estoque.abastecer", "operacional", { area: "cozinha" }).destino?.caminho).toBe("/estoque");
    expect(destinoDoAviso("supervisor", "estoque.abastecer", "operacional", { area: "bebidas_salao" }).destino?.caminho).toBe("/estoque/salao");
    expect(destinoDoAviso("supervisor", "estoque.abastecer", "operacional", { area: "cozinha" })).toEqual({ visivel: false, destino: null });
    expect(destinoDoAviso("caixa", "caixa.diferenca", "alerta", {})).toEqual({ visivel: false, destino: null });
    expect(destinoDoAviso("caixa", "comunicado", "comunicado", {})).toEqual({ visivel: true, destino: null });
    // Clube na comanda (decisão 0072, ajuste 5c; revisão do PR 416): a comanda sem pontos leva a "Comandas do Clube", só para
    // quem vê a aba dos sócios (o tipo antigo da 6ª recusada também).
    for (const tipo of ["clube_comanda_sem_pontos", "clube_comanda_teto", "clube_mesa_funcionario"]) {
      for (const cargo of ["dono", "gerente_geral", "programador"])
        expect(destinoDoAviso(cargo, tipo, "alerta", {}).destino, `${tipo} ${cargo}`).toEqual({ texto: "Ver comandas", caminho: "/clube/membros?visao=comandas", exige: ["clube.ver_membros"] });
      expect(destinoDoAviso("gerente", tipo, "alerta", {}), tipo).toEqual({ visivel: false, destino: null });
    }
  });
});
