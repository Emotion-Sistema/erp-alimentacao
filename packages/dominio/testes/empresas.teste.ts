/**
 * Para empresas (E25.3, migração 0053). Contra PostgreSQL real, só dados fictícios. O site grava pelo
 * papel erp_site_orcamento, que só executa registrar_orcamento (não lê nada); o mesmo pedido duas vezes
 * vira um registro; o banco confere os campos; só quem tem empresas.ver vê e só quem tem
 * empresas.gerenciar muda a situação; o histórico fica; o aviso chega ao sino.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  caixaDeAvisos,
  ErroDeRegra,
  listarOrcamentos,
  mudarSituacaoDoOrcamento,
  pode,
  verOrcamento,
  type Ator,
} from "../src/index";
import { hojeNoFuso, somarDias } from "../src/empresas-comum";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let hoje: string;

/** O texto de consentimento aceito hoje (o banco só registra textos da lista empresa_consentimento). */
let CONSENTIMENTO = "";

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  const fuso = (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM site_unidade`.execute(db)).rows[0]!.fuso;
  hoje = hojeNoFuso(fuso);
  CONSENTIMENTO = (await sql<{ t: string }>`SELECT texto AS t FROM empresa_consentimento ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.t;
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
  throw new Error("era esperado um erro e a ação foi aceita");
}

type Pedido = {
  chave: string;
  servico: string;
  pacote: string | null;
  data: string;
  horario: string | null;
  pessoas: number;
  onde: string;
  detalhes: string | null;
  empresa: string;
  cnpj: string | null;
  nome: string;
  email: string | null;
  whatsapp: string | null;
  consentimento: string;
  prazo: number;
};

/** Dados fictícios (empresa e pessoa inventadas, CNPJ de teste com dígito certo). */
const pedido = (extra: Partial<Pedido> = {}): Pedido => ({
  chave: randomUUID(),
  servico: "coffee_break",
  pacote: "Completo",
  data: somarDias(hoje, 10),
  horario: "09:00",
  pessoas: 25,
  onde: "na_empresa",
  detalhes: "Sem lactose para 2 pessoas.",
  empresa: `Empresa Fictícia ${randomUUID().slice(0, 6)}`,
  cnpj: "11.222.333/0001-81",
  nome: "Pessoa de Teste",
  email: "Teste@Exemplo.com.br",
  whatsapp: "(32) 99999-0000",
  consentimento: CONSENTIMENTO,
  prazo: 2,
  ...extra,
});

/** Chama a função como o site chama: com o papel erp_site_orcamento (ou outro papel, para conferir que não pode). */
async function registrar(p: Pedido, papel = "erp_site_orcamento"): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    await sql.raw(`SET LOCAL ROLE ${papelConhecido(papel)}`).execute(trx);
    const r = await sql<{ novo: boolean }>`
      SELECT registrar_orcamento(${p.chave}::uuid, ${p.servico}, ${p.pacote}, ${p.data}::date, ${p.horario}::time, ${p.pessoas}::integer,
        ${p.onde}, ${p.detalhes}, ${p.empresa}, ${p.cnpj}, ${p.nome}, ${p.email}, ${p.whatsapp}, ${p.consentimento}, ${p.prazo}::integer) AS novo`.execute(trx);
    return r.rows[0]!.novo;
  });
}

/** Roda uma consulta como o papel do formulário, sem gravar nada. */
async function comoOrcamento(consulta: string, papel = "erp_site_orcamento"): Promise<unknown[]> {
  return db.transaction().execute(async (trx) => {
    await sql.raw(`SET LOCAL ROLE ${papelConhecido(papel)}`).execute(trx);
    return (await sql.raw(consulta).execute(trx)).rows;
  });
}

const idDaChave = async (chave: string) =>
  (await sql<{ id: number }>`SELECT id FROM empresa_orcamento WHERE chave = ${chave}::uuid`.execute(db)).rows.map((r) => r.id);

const papelConhecido = (p: string) => {
  if (p !== "erp_site_orcamento" && p !== "erp_site") throw new Error(`papel inesperado: ${p}`);
  return p;
};

const NEGADO = /permission denied|permissão negada/i;

describe("papel do formulário (erp_site_orcamento)", () => {
  it("só registra: não lê nenhuma tabela nem visão (nem as vitrine_*) e não grava direto", async () => {
    for (const t of ["empresa_orcamento", "empresa_orcamento_situacao", "aviso", "usuario", "pedido", "produto", "auditoria", "site_unidade", "vitrine_produto", "vitrine_unidade"])
      await expect(comoOrcamento(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(NEGADO);
    await expect(comoOrcamento("INSERT INTO empresa_orcamento_situacao (orcamento_id, situacao, pelo_site) VALUES (1, 'novo', true)")).rejects.toThrow(NEGADO);
    await expect(comoOrcamento("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto) VALUES (1, ARRAY['dono'], 'x', 'x')")).rejects.toThrow(NEGADO);
    // Função interna do CNPJ: também não.
    await expect(comoOrcamento("SELECT empresa_cnpj_valido('11222333000181')")).rejects.toThrow(NEGADO);
    expect(await registrar(pedido())).toBe(true);
  });

  it("o papel de leitura do site (erp_site) não registra, e ninguém de fora (PUBLIC) executa a função", async () => {
    await expect(registrar(pedido(), "erp_site")).rejects.toThrow(NEGADO);
    const acl = (await sql<{ acl: string | null }>`SELECT proacl::text AS acl FROM pg_proc WHERE proname = 'registrar_orcamento'`.execute(db)).rows;
    expect(acl).toHaveLength(1);
    expect(acl[0]!.acl ?? "=X").not.toMatch(/(^|[{,])=X/);
    expect(acl[0]!.acl).toMatch(/erp_site_orcamento=X/);
    const papel = (await sql<{ limite: number; config: string[]; super: boolean; login: boolean }>`
      SELECT rolconnlimit AS limite, rolconfig AS config, rolsuper AS super, rolcanlogin AS login FROM pg_roles WHERE rolname = 'erp_site_orcamento'`.execute(db)).rows[0]!;
    expect(papel.super).toBe(false);
    expect(papel.limite).toBe(5);
    expect(papel.config).toContain("statement_timeout=3s");
  });

  it("cada papel do site só executa as suas funções; PUBLIC não executa nenhuma, nem as criadas depois", async () => {
    const executa = async (papel: string) =>
      (await sql<{ f: string }>`
        SELECT p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND has_function_privilege(${papel}, p.oid, 'EXECUTE') ORDER BY 1`.execute(db)).rows.map((r) => r.f);
    expect(await executa("erp_site_orcamento")).toEqual(["registrar_orcamento", "site_contar"]);
    // Painel do site (E25.4, migração 0069): as três funções da prévia, que exigem o link secreto.
    expect(await executa("erp_site")).toEqual(["site_cardapio_da_previa", "site_foto_da_previa", "site_fotos_da_previa", "site_ler_previa", "site_situacao_da_categoria", "site_slug"]);
    expect(await executa("public")).toEqual([]);
    // Função nova (como numa próxima migração): também sem EXECUTE para PUBLIC.
    // Cria numa transação que é desfeita no fim (nada fica no banco).
    const DESFAZER = new Error("desfazer");
    await expect(
      db.transaction().execute(async (trx) => {
        await sql`CREATE FUNCTION teste_funcao_nova() RETURNS int LANGUAGE sql AS 'SELECT 1'`.execute(trx);
        const r = (await sql<{ pub: boolean; orc: boolean }>`
          SELECT has_function_privilege('public', 'teste_funcao_nova()', 'EXECUTE') AS pub,
                 has_function_privilege('erp_site_orcamento', 'teste_funcao_nova()', 'EXECUTE') AS orc`.execute(trx)).rows[0]!;
        expect(r).toEqual({ pub: false, orc: false });
        throw DESFAZER;
      }),
    ).rejects.toBe(DESFAZER);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'teste_funcao_nova'`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("dados pessoais do pedido não aparecem em nenhuma visão vitrine_*", async () => {
    const colunas = (await sql<{ visao: string; coluna: string }>`
      SELECT table_name AS visao, column_name AS coluna FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name LIKE 'vitrine\\_%'`.execute(db)).rows;
    expect(colunas.length).toBeGreaterThan(0);
    for (const c of colunas) expect(c.coluna, c.visao).not.toMatch(/cnpj|email|whatsapp|consentimento|empresa|orcamento/);
    const fontes = (await sql<{ visao: string }>`
      SELECT DISTINCT view_name AS visao FROM information_schema.view_table_usage
      WHERE view_name LIKE 'vitrine\\_%' AND table_name IN ('empresa_orcamento', 'empresa_orcamento_situacao')`.execute(db)).rows;
    expect(fontes).toEqual([]);
  });
});

describe("registro do pedido", () => {
  it("o mesmo pedido (mesma chave) duas vezes, inclusive ao mesmo tempo, vira um registro só, com um aviso só", async () => {
    const p = pedido();
    const [a, b] = await Promise.all([registrar(p), registrar(p)]);
    expect([a, b].sort()).toEqual([false, true]);
    expect(await registrar(p)).toBe(false);
    const ids = await idDaChave(p.chave);
    expect(ids).toHaveLength(1);
    const avisos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'empresas.orcamento' AND dados->>'orcamentoId' = ${String(ids[0])}`.execute(db)).rows[0]!.n;
    expect(avisos).toBe(1);
    const sit = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento_situacao WHERE orcamento_id = ${ids[0]!}`.execute(db)).rows[0]!.n;
    expect(sit).toBe(1);
  });

  it("guarda só o necessário, normalizado, com autor 'site', hora, consentimento (texto e data) e prazo de guarda", async () => {
    const p = pedido();
    await registrar(p);
    const [id] = await idDaChave(p.chave);
    const d = await verOrcamento(db, gerente, { id });
    expect(d.cnpj).toBe("11222333000181");
    expect(d.whatsapp).toBe("32999990000");
    expect(d.email).toBe("teste@exemplo.com.br");
    expect(d.consentimento.texto).toBe(CONSENTIMENTO);
    expect(Math.abs(Date.parse(d.consentimento.em) - Date.now())).toBeLessThan(60_000);
    expect(d.antecedenciaDias).toBe(10);
    expect(d.prazoMinimoDias).toBe(2);
    expect(d.prazoCurto).toBe(false);
    expect(d.guardarDadosAte).toBe(`${Number(hoje.slice(0, 4)) + 2}${hoje.slice(4)}`.replace(/-02-29$/, "-03-01"));
    expect(d.historico).toHaveLength(1);
    expect(d.historico[0]).toMatchObject({ situacao: "novo", por: "site", motivo: null });
    const linha = (await sql<{ autor: string }>`SELECT autor FROM empresa_orcamento WHERE id = ${id!}`.execute(db)).rows[0]!;
    expect(linha.autor).toBe("site");
  });

  it("o banco recusa o que está errado, mesmo se o site deixar passar", async () => {
    const recusas: Partial<Pedido>[] = [
      { cnpj: "11.222.333/0001-82" }, // dígito errado
      { cnpj: "11111111111111" },
      { data: somarDias(hoje, -2) },
      { data: somarDias(hoje, 401) },
      { email: null, whatsapp: null },
      { whatsapp: "123" },
      { email: "sem-arroba" },
      { servico: "churrasco" },
      { onde: "na_lua" },
      { pessoas: 0 },
      { pessoas: 1001 },
      { empresa: "x" },
      { nome: "Nome\u0007com controle" },
      { consentimento: "" },
      { detalhes: "x".repeat(1001) },
      { prazo: 61 },
      { prazo: 3 }, // coffee break pede 2
      { servico: "noite", prazo: 2 }, // noite pede 7
      { consentimento: "Aceito qualquer coisa que o site mandar." },
      { email: "a@b.com?cc=outro@x.com" },
      { email: "a&b@x.com" },
      { email: "a#b@x.com" },
      { email: "a%40b@x.com" },
      { email: "a b@x.com" },
      { email: "ação@x.com" },
      { email: "a\u200b@x.com" },
      { nome: "Nome\u200bInvisível" },
      { empresa: "Empresa\u202eAo contrário" },
      { pacote: "Pacote\u0085" },
      { detalhes: "Linha\u2028separada" },
    ];
    for (const r of recusas) {
      const p = pedido(r);
      const erro = await registrar(p).then(
        () => null,
        (e: unknown) => e as { message: string; detail?: string; code?: string },
      );
      expect(erro, JSON.stringify(r)).not.toBeNull();
      // Recusado pela função, com mensagem fixa: nunca por um CHECK da tabela (que poria a linha inteira,
      // com os dados pessoais, no DETAIL e no registro do servidor).
      expect(erro!.code, JSON.stringify(r)).toBe("23514");
      expect(erro!.message, JSON.stringify(r)).toMatch(/^orçamento: /);
      expect(erro!.detail, JSON.stringify(r)).toBeUndefined();
      for (const v of [p.empresa, p.nome, p.email, p.whatsapp]) if (v) expect(erro!.message).not.toContain(v);
      expect(await idDaChave(p.chave), JSON.stringify(r)).toEqual([]);
    }
    // CNPJ em branco é aceito (é opcional).
    expect(await registrar(pedido({ cnpj: null }))).toBe(true);
    expect(await registrar(pedido({ cnpj: "" }))).toBe(true);
  });

  it("virada do dia: data de ontem (o site conferiu antes da meia-noite) é aceita; anteontem não", async () => {
    const p = pedido({ data: somarDias(hoje, -1) });
    expect(await registrar(p)).toBe(true);
    const [id] = await idDaChave(p.chave);
    const d = await verOrcamento(db, gerente, { id });
    expect(d.antecedenciaDias).toBe(0);
    expect(d.prazoCurto).toBe(true);
    await expect(registrar(pedido({ data: somarDias(hoje, -2) }))).rejects.toThrow(/data fora do intervalo/);
  });

  it("guarda qual texto de consentimento foi aceito (a lista de textos não se altera)", async () => {
    const p = pedido();
    await registrar(p);
    const r = (await sql<{ ok: boolean }>`
      SELECT o.consentimento_texto = c.texto AS ok FROM empresa_orcamento o JOIN empresa_consentimento c ON c.id = o.consentimento_id
      WHERE o.chave = ${p.chave}::uuid`.execute(db)).rows[0]!;
    expect(r.ok).toBe(true);
    await expect(sql`UPDATE empresa_consentimento SET texto = 'Outro texto qualquer' WHERE true`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM empresa_consentimento WHERE true`.execute(db)).rejects.toThrow();
  });

  it("data perto marca prazo curto (o pedido é aceito do mesmo jeito)", async () => {
    const p = pedido({ servico: "noite", data: somarDias(hoje, 3), prazo: 7 });
    expect(await registrar(p)).toBe(true);
    const [id] = await idDaChave(p.chave);
    const d = await verOrcamento(db, gerente, { id });
    expect(d.prazoCurto).toBe(true);
  });

  it("o pedido e o histórico não se alteram nem se apagam (RC-17)", async () => {
    const p = pedido();
    await registrar(p);
    const [id] = await idDaChave(p.chave);
    await expect(sql`UPDATE empresa_orcamento SET empresa = 'Outra' WHERE id = ${id!}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM empresa_orcamento WHERE id = ${id!}`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE empresa_orcamento_situacao SET situacao = 'fechado' WHERE orcamento_id = ${id!}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM empresa_orcamento_situacao WHERE orcamento_id = ${id!}`.execute(db)).rejects.toThrow();
  });
});

describe("Gestão → Empresas", () => {
  it("só os cargos com empresas.ver veem; só os com empresas.gerenciar mudam a situação", async () => {
    const p = pedido();
    await registrar(p);
    const [id] = await idDaChave(p.chave);
    for (const cargo of CARGOS) {
      const ator = await atorDoCargo(db, cargo);
      if (pode(cargo, "empresas.ver")) {
        expect((await listarOrcamentos(db, ator, {})).some((o) => o.id === id), cargo).toBe(true);
        expect((await verOrcamento(db, ator, { id })).podeMudar, cargo).toBe(pode(cargo, "empresas.gerenciar"));
      } else {
        expect((await erroDe(listarOrcamentos(db, ator, {}))).codigo, cargo).toBe("sem_permissao");
        expect((await erroDe(verOrcamento(db, ator, { id }))).codigo, cargo).toBe("sem_permissao");
      }
      if (!pode(cargo, "empresas.gerenciar")) {
        expect((await erroDe(mudarSituacaoDoOrcamento(db, ator, { id, situacao: "em_conversa" }))).codigo, cargo).toBe("sem_permissao");
      }
    }
    // Hoje (hipótese): dono, administrador e gerente geral; caixa e financeiro não. O programador também: tem as ações do
    // sócio investidor, menos as 7 de quem executa o trabalho (18/12/2026).
    expect(CARGOS.filter((c) => pode(c, "empresas.ver"))).toEqual(["dono", "administrador", "gerente_geral", "gerente", "programador"]);
    expect(CARGOS.filter((c) => pode(c, "empresas.gerenciar"))).toEqual(["dono", "administrador", "gerente_geral", "gerente", "programador"]);
  });

  it("mudar a situação cria linha nova com autor e hora; perdido exige motivo; o histórico fica inteiro; filtro por situação", async () => {
    const p = pedido();
    await registrar(p);
    const [id] = await idDaChave(p.chave);
    await mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "em_conversa" });
    // Repetir a mesma situação não cria linha.
    await mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "em_conversa" });
    await mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "proposta_enviada" });
    expect((await erroDe(mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "perdido" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "perdido", motivo: "  " }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "inventada" }))).codigo).toBe("dados_invalidos");
    const d = await mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "perdido", motivo: "Fechou com outro fornecedor" });
    expect(d.situacao).toBe("perdido");
    expect(d.historico.map((h) => h.situacao)).toEqual(["novo", "em_conversa", "proposta_enviada", "perdido"]);
    expect(d.historico[0]!.por).toBe("site");
    expect(d.historico.slice(1).every((h) => h.por !== "site" && h.por.length > 0 && !!h.em)).toBe(true);
    expect(d.historico[3]!.motivo).toBe("Fechou com outro fornecedor");
    const linhas = (await sql<{ por: number | null }>`SELECT por FROM empresa_orcamento_situacao WHERE orcamento_id = ${id!} ORDER BY id`.execute(db)).rows;
    expect(linhas.map((l) => l.por)).toEqual([null, gerente.usuarioId, gerente.usuarioId, gerente.usuarioId]);
    // Auditoria da troca, com o autor.
    const aud = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'empresa_orcamento' AND alvo_id = ${String(id)} AND usuario_id = ${gerente.usuarioId} AND acao = 'empresas.gerenciar' AND detalhes->>'depois' IS NOT NULL`.execute(db)).rows[0]!.n;
    expect(aud).toBe(3);
    // Volta de perdido para em conversa: permitido, e o perdido continua no histórico.
    const volta = await mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "em_conversa" });
    expect(volta.historico).toHaveLength(5);
    expect((await listarOrcamentos(db, gerente, { situacao: "em_conversa" })).some((o) => o.id === id)).toBe(true);
    expect((await listarOrcamentos(db, gerente, { situacao: "perdido" })).some((o) => o.id === id)).toBe(false);
    expect((await erroDe(listarOrcamentos(db, gerente, { situacao: "qualquer" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(verOrcamento(db, gerente, { id: 999_999_999 }))).codigo).toBe("nao_encontrado");
  });

  it("duas pessoas trocando a situação ao mesmo tempo: a trava faz uma esperar a outra (sem linha repetida)", async () => {
    const p = pedido();
    await registrar(p);
    const [id] = await idDaChave(p.chave);
    const outro = await atorDoCargo(db, "administrador");
    await Promise.all([
      mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "em_conversa" }),
      mudarSituacaoDoOrcamento(db, outro, { id, situacao: "em_conversa" }),
      mudarSituacaoDoOrcamento(db, gerente, { id, situacao: "em_conversa" }),
      mudarSituacaoDoOrcamento(db, outro, { id, situacao: "em_conversa" }),
    ]);
    const linhas = (await sql<{ s: string }>`SELECT situacao AS s FROM empresa_orcamento_situacao WHERE orcamento_id = ${id!} ORDER BY id`.execute(db)).rows;
    expect(linhas.map((l) => l.s)).toEqual(["novo", "em_conversa"]);
  });

  it("o aviso chega ao sino de quem tem empresas.ver, sem dados pessoais no texto; quem não tem não recebe", async () => {
    const pessoas = 100 + Math.floor(Math.random() * 800);
    const p = pedido({ pessoas, servico: "noite", data: somarDias(hoje, 2), prazo: 7 });
    await registrar(p);
    const [id] = await idDaChave(p.chave);
    // A lista de cargos do aviso (na função do banco) é a mesma de quem tem empresas.ver.
    const para = (await sql<{ para: string[] }>`SELECT para_cargos AS para FROM aviso WHERE tipo = 'empresas.orcamento' AND dados->>'orcamentoId' = ${String(id)}`.execute(db)).rows[0]!.para;
    expect([...para].sort()).toEqual(CARGOS.filter((c) => pode(c, "empresas.ver")).sort());
    const doPedido = (a: { texto: string; tipo: string }) => a.tipo === "empresas.orcamento" && a.texto.includes(`${pessoas} pessoas`);
    const caixaDoGerente = await caixaDeAvisos(db, gerente);
    const aviso = caixaDoGerente.find(doPedido);
    expect(aviso).toBeDefined();
    expect(aviso!.natureza).toBe("alerta");
    expect(aviso!.texto).toContain("Prazo curto");
    expect(aviso!.texto).not.toContain(p.empresa);
    expect(aviso!.texto).not.toContain("Pessoa de Teste");
    const supervisor = await atorDoCargo(db, "supervisor");
    expect((await caixaDeAvisos(db, supervisor)).some(doPedido)).toBe(false);
  });
});
