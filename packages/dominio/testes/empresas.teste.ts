/**
 * Para empresas (E25.3, migração 0053). Contra PostgreSQL real, só dados fictícios. O site grava pelo
 * papel erp_site_orcamento, que só executa registrar_orcamento (não lê nada); o mesmo pedido duas vezes
 * vira um registro (a chave é feita no banco, migração 0134); teto por hora por endereço e no total; um aviso por janela;
 * o banco confere os campos; só quem tem empresas.ver vê e só quem tem
 * empresas.gerenciar muda a situação; o histórico fica; o aviso chega ao sino.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  CARGOS,
  caixaDeAvisos,
  ErroDeRegra,
  limparTetoDoOrcamento,
  listarOrcamentos,
  mudarSituacaoDoOrcamento,
  pode,
  verOrcamento,
  type Ator,
} from "../src/index";
import { hojeNoFuso, somarDias } from "../src/empresas-comum";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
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
  // Os testes que não medem o teto por hora nem a janela do aviso (migração 0134) rodam com teto alto e um aviso por pedido.
  // Os que medem mudam dentro de uma transação desfeita no fim (emTransacaoDesfeita).
  await sql`UPDATE empresa_orcamento_teto SET por_origem_hora = 100000, geral_hora = 1000000, janela_aviso_min = 0`.execute(db);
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
  origem: string;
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
  origem: `teste-${randomUUID()}`,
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

type Resultado = "novo" | "repetido" | "limite_origem" | "limite_geral";

/** A chamada da função, como o site faz (o primeiro parâmetro é o endereço de quem enviou). */
const chamada = (p: Pedido) => sql<{ r: Resultado }>`
  SELECT registrar_orcamento(${p.origem}, ${p.servico}, ${p.pacote}, ${p.data}::date, ${p.horario}::time, ${p.pessoas}::integer,
    ${p.onde}, ${p.detalhes}, ${p.empresa}, ${p.cnpj}, ${p.nome}, ${p.email}, ${p.whatsapp}, ${p.consentimento}, ${p.prazo}::integer) AS r`;

/** Chama a função como o site chama: com o papel erp_site_orcamento (ou outro papel, para conferir que não pode). */
async function registrar(p: Pedido, papel = "erp_site_orcamento"): Promise<Resultado> {
  return db.transaction().execute(async (trx) => {
    await sql.raw(`SET LOCAL ROLE ${papelConhecido(papel)}`).execute(trx);
    return (await chamada(p).execute(trx)).rows[0]!.r;
  });
}

const DESFEITA = new Error("desfazer");
/**
 * Roda numa transação desfeita no fim (nada fica no banco): `antes` como dono (mudar os tetos, tirar os avisos de
 * orçamento dos outros testes para a janela começar vazia), depois `registrar` como o papel do site.
 */
async function emTransacaoDesfeita(
  tetos: { porOrigem: number; geral?: number; janela: number },
  fn: (registrar: (p: Pedido) => Promise<Resultado>, trx: Banco) => Promise<void>,
): Promise<void> {
  await expect(
    db.transaction().execute(async (trx) => {
      const naHora = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento WHERE recebido_em > now() - interval '1 hour'`.execute(trx)).rows[0]!.n;
      await sql`UPDATE empresa_orcamento_teto SET por_origem_hora = ${tetos.porOrigem}, geral_hora = ${naHora + (tetos.geral ?? 100_000)}, janela_aviso_min = ${tetos.janela}`.execute(trx);
      // Os avisos não se apagam (gatilho): só aqui, numa transação que é desfeita, o gatilho fica de lado.
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`DELETE FROM aviso WHERE tipo LIKE 'empresas.orcamento%'`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      await fn(async (p) => {
        await sql`SET LOCAL ROLE erp_site_orcamento`.execute(trx);
        try {
          return (await chamada(p).execute(trx)).rows[0]!.r;
        } finally {
          await sql`RESET ROLE`.execute(trx);
        }
      }, trx as unknown as Banco);
      throw DESFEITA;
    }),
  ).rejects.toBe(DESFEITA);
}

/** Roda uma consulta como o papel do formulário, sem gravar nada. */
async function comoOrcamento(consulta: string, papel = "erp_site_orcamento"): Promise<unknown[]> {
  return db.transaction().execute(async (trx) => {
    await sql.raw(`SET LOCAL ROLE ${papelConhecido(papel)}`).execute(trx);
    return (await sql.raw(consulta).execute(trx)).rows;
  });
}

/** Cada pedido de teste tem uma empresa sorteada: acha o registro por ela. */
const idsDe = async (p: Pedido, banco: Banco = db) =>
  (await sql<{ id: number }>`SELECT id FROM empresa_orcamento WHERE empresa = ${p.empresa}`.execute(banco)).rows.map((r) => r.id);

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
    expect(await registrar(pedido())).toBe("novo");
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
  it("o mesmo pedido duas vezes, inclusive ao mesmo tempo, vira um registro só, com um aviso só", async () => {
    const p = pedido();
    const [a, b] = await Promise.all([registrar(p), registrar(p)]);
    expect([a, b].sort()).toEqual(["novo", "repetido"]);
    expect(await registrar(p)).toBe("repetido");
    const ids = await idsDe(p);
    expect(ids).toHaveLength(1);
    const avisos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'empresas.orcamento' AND dados->>'orcamentoId' = ${String(ids[0])}`.execute(db)).rows[0]!.n;
    expect(avisos).toBe(1);
    const sit = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento_situacao WHERE orcamento_id = ${ids[0]!}`.execute(db)).rows[0]!.n;
    expect(sit).toBe(1);
  });

  it("a chave contra repetição é do banco: o mesmo pedido com outras maiúsculas e espaços, de outro endereço, é repetido; outro conteúdo é outro pedido", async () => {
    const p = pedido();
    expect(await registrar(p)).toBe("novo");
    const igual = { ...p, origem: `teste-${randomUUID()}`, empresa: `  ${p.empresa.toUpperCase()} `, nome: p.nome.toLowerCase(), email: p.email!.toUpperCase(), whatsapp: "32 99999 0000", cnpj: "11222333000181" };
    expect(await registrar(igual)).toBe("repetido");
    expect(await idsDe(p)).toHaveLength(1);
    // Mudar o que importa (data, pessoas, serviço, detalhes) é outro pedido.
    for (const extra of [{ data: somarDias(hoje, 11) }, { pessoas: 26 }, { servico: "almoco" }, { detalhes: "Outro detalhe." }] as Partial<Pedido>[])
      expect(await registrar({ ...p, ...extra }), JSON.stringify(extra)).toBe("novo");
    expect(await idsDe(p)).toHaveLength(5);
    // A chave guardada é a do banco (não um uuid sorteado): a mesma conta do conteúdo, nunca repetida.
    const chaves = (await sql<{ c: string }>`SELECT chave::text AS c FROM empresa_orcamento WHERE empresa = ${p.empresa}`.execute(db)).rows.map((r) => r.c);
    expect(new Set(chaves).size).toBe(5);
  });

  it("endereço: obrigatório e curto; o banco não grava o IP, só o apelido dele (SHA-256 com o sal da hora)", async () => {
    for (const origem of ["", "   ", "x".repeat(81)]) {
      const erro = await registrar(pedido({ origem })).then(() => null, (e: unknown) => e as { message: string; code?: string });
      expect(erro?.code, JSON.stringify(origem)).toBe("23514");
      expect(erro?.message).toMatch(/^orçamento: falta o endereço de origem/);
    }
    const ip = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
    expect(await registrar(pedido({ origem: ip }))).toBe("novo");
    const linhas = (await sql<{ resumo: string }>`SELECT resumo FROM empresa_orcamento_origem`.execute(db)).rows;
    expect(linhas.length).toBeGreaterThan(0);
    for (const l of linhas) {
      expect(l.resumo).toMatch(/^[0-9a-f]{64}$/);
      expect(l.resumo).not.toContain(ip);
    }
    // O papel do site não lê nem muda os tetos nem a contagem.
    for (const t of ["empresa_orcamento_teto", "empresa_orcamento_origem"]) await expect(comoOrcamento(`SELECT 1 FROM ${t}`), t).rejects.toThrow(NEGADO);
    await expect(comoOrcamento("UPDATE empresa_orcamento_teto SET geral_hora = 1000000")).rejects.toThrow(NEGADO);
    await expect(comoOrcamento("DELETE FROM empresa_orcamento_origem")).rejects.toThrow(NEGADO);
  });

  it("teto por endereço na hora: acima dele recusa sem gravar nada (nem aviso); outro endereço segue; repetido não conta", async () => {
    await emTransacaoDesfeita({ porOrigem: 3, janela: 0 }, async (registrarAqui, trx) => {
      const origem = `teste-${randomUUID()}`;
      const primeiro = pedido({ origem });
      expect(await registrarAqui(primeiro)).toBe("novo");
      // O mesmo pedido de novo não gasta o teto.
      expect(await registrarAqui(primeiro)).toBe("repetido");
      expect(await registrarAqui(pedido({ origem }))).toBe("novo");
      expect(await registrarAqui(pedido({ origem }))).toBe("novo");
      const avisosAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo LIKE 'empresas.orcamento%'`.execute(trx)).rows[0]!.n;
      expect(avisosAntes).toBe(3);
      const recusado = pedido({ origem });
      expect(await registrarAqui(recusado)).toBe("limite_origem");
      expect(await registrarAqui(pedido({ origem }))).toBe("limite_origem");
      expect(await idsDe(recusado, trx)).toEqual([]);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo LIKE 'empresas.orcamento%'`.execute(trx)).rows[0]!.n).toBe(3);
      // Outro endereço tem a própria conta; o pedido já gravado continua "repetido" (não "limite").
      expect(await registrarAqui(pedido({ origem: `teste-${randomUUID()}` }))).toBe("novo");
      expect(await registrarAqui(primeiro)).toBe("repetido");
    });
  });

  it("teto geral na hora (todos os endereços): acima dele recusa e manda UM aviso de muitos pedidos, sem dados pessoais", async () => {
    await emTransacaoDesfeita({ porOrigem: 100, geral: 2, janela: 0 }, async (registrarAqui, trx) => {
      expect(await registrarAqui(pedido())).toBe("novo");
      expect(await registrarAqui(pedido())).toBe("novo");
      // 60 endereços diferentes tentando (o ataque reproduzido na revisão): nenhum grava.
      const tentativas = Array.from({ length: 60 }, () => pedido());
      for (const t of tentativas) expect(await registrarAqui(t)).toBe("limite_geral");
      for (const t of tentativas.slice(0, 5)) expect(await idsDe(t, trx)).toEqual([]);
      const avisos = (await sql<{ tipo: string; texto: string; para: string[] }>`
        SELECT tipo, texto, para_cargos AS para FROM aviso WHERE tipo LIKE 'empresas.orcamento%' ORDER BY id`.execute(trx)).rows;
      expect(avisos.map((a) => a.tipo)).toEqual(["empresas.orcamento", "empresas.orcamento", "empresas.orcamento_teto"]);
      const teto = avisos[2]!;
      expect(teto.texto).toMatch(/Muitos pedidos de orçamento pelo site/);
      expect([...teto.para].sort()).toEqual(CARGOS.filter((c) => pode(c, "empresas.ver")).sort());
      for (const t of tentativas) expect(teto.texto).not.toContain(t.empresa);
    });
  });

  it("um aviso por janela: o primeiro pedido avisa; os seguintes na janela entram em Empresas sem aviso novo", async () => {
    await emTransacaoDesfeita({ porOrigem: 100, janela: 30 }, async (registrarAqui, trx) => {
      const pedidos = Array.from({ length: 6 }, (_, i) => pedido({ origem: `teste-${i}-${randomUUID()}` }));
      for (const p of pedidos) expect(await registrarAqui(p)).toBe("novo");
      const avisos = (await sql<{ texto: string; id: string | null }>`
        SELECT texto, dados->>'orcamentoId' AS id FROM aviso WHERE tipo = 'empresas.orcamento'`.execute(trx)).rows;
      expect(avisos).toHaveLength(1);
      expect(avisos[0]!.id).toBe(String((await idsDe(pedidos[0]!, trx))[0]));
      expect(avisos[0]!.texto).toMatch(/Os que chegarem nos próximos 30 minutos entram lá sem outro aviso\./);
      // Todos os 6 estão gravados, com a situação "novo", para a lista de Gestão, Empresas.
      for (const p of pedidos) {
        const [id] = await idsDe(p, trx);
        expect((await sql<{ s: string }>`SELECT situacao AS s FROM empresa_orcamento_situacao WHERE orcamento_id = ${id!}`.execute(trx)).rows.map((r) => r.s)).toEqual(["novo"]);
      }
      // Passada a janela (o aviso de 31 minutos atrás não conta mais), o próximo pedido avisa de novo.
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE aviso SET criado_em = now() - interval '31 minutes' WHERE tipo = 'empresas.orcamento'`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      expect(await registrarAqui(pedido())).toBe("novo");
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'empresas.orcamento'`.execute(trx)).rows[0]!.n).toBe(2);
    });
  });

  it("o apelido do IP usa um sal aleatório da hora: na hora seguinte o mesmo IP tem outro apelido, e o sal antigo some", async () => {
    await emTransacaoDesfeita({ porOrigem: 100, janela: 0 }, async (registrarAqui, trx) => {
      const ip = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
      expect(await registrarAqui(pedido({ origem: ip }))).toBe("novo");
      const salDaHora = async () => {
        const r = (await sql<{ sal: string }>`SELECT encode(sal, 'hex') AS sal FROM empresa_orcamento_sal WHERE hora = date_trunc('hour', now())`.execute(trx)).rows;
        expect(r).toHaveLength(1);
        return r[0]!.sal;
      };
      const apelido = (sal: string) => createHash("sha256").update(Buffer.concat([Buffer.from(sal, "hex"), Buffer.from(ip)])).digest("hex");
      const temApelido = async (resumo: string) =>
        (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento_origem WHERE resumo = ${resumo}`.execute(trx)).rows[0]!.n;
      const sal1 = await salDaHora();
      expect(sal1).toMatch(/^[0-9a-f]{64}$/);
      // O apelido é o SHA-256 do sal da hora com o IP; não é o SHA-256 do IP sozinho nem com um prefixo fixo (isso se
      // desfaz varrendo os IPv4).
      const resumo1 = apelido(sal1);
      expect(await temApelido(resumo1)).toBe(1);
      for (const fixo of [ip, `erp.orcamento.origem:${ip}`]) expect(await temApelido(createHash("sha256").update(fixo).digest("hex"))).toBe(0);
      // A hora acaba (as contagens e o sal passam para a hora anterior) e o mesmo IP manda outro pedido.
      await sql`UPDATE empresa_orcamento_origem SET hora = hora - interval '1 hour'`.execute(trx);
      await sql`UPDATE empresa_orcamento_sal SET hora = hora - interval '1 hour'`.execute(trx);
      expect(await registrarAqui(pedido({ origem: ip }))).toBe("novo");
      const sal2 = await salDaHora();
      expect(sal2).not.toBe(sal1);
      expect(apelido(sal2)).not.toBe(resumo1);
      expect(await temApelido(apelido(sal2))).toBe(1);
      // O sal e o apelido da hora passada saíram.
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento_sal WHERE encode(sal, 'hex') = ${sal1}`.execute(trx)).rows[0]!.n).toBe(0);
      expect(await temApelido(resumo1)).toBe(0);
    });
  });

  it("limpeza sem pedido novo (a do worker): o apelido e o sal das horas que acabaram somem; os da hora atual ficam", async () => {
    await emTransacaoDesfeita({ porOrigem: 100, janela: 0 }, async (_r, trx) => {
      const velho = "a".repeat(64);
      const atual = "b".repeat(64);
      await sql`INSERT INTO empresa_orcamento_origem (resumo, hora, contagem) VALUES
        (${velho}, date_trunc('hour', now()) - interval '3 hours', 2), (${atual}, date_trunc('hour', now()), 1)`.execute(trx);
      await sql`INSERT INTO empresa_orcamento_sal (hora, sal) VALUES
        (date_trunc('hour', now()) - interval '3 hours', decode(repeat('11', 32), 'hex')), (date_trunc('hour', now()), decode(repeat('22', 32), 'hex'))
        ON CONFLICT (hora) DO NOTHING`.execute(trx);
      expect(await limparTetoDoOrcamento(trx)).toBeGreaterThanOrEqual(2);
      const resumos = (await sql<{ r: string }>`SELECT resumo AS r FROM empresa_orcamento_origem`.execute(trx)).rows.map((x) => x.r);
      expect(resumos).toContain(atual);
      expect(resumos).not.toContain(velho);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento_sal WHERE hora < date_trunc('hour', now())`.execute(trx)).rows[0]!.n).toBe(0);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento_sal WHERE hora = date_trunc('hour', now())`.execute(trx)).rows[0]!.n).toBe(1);
    });
    // O papel do site não chama a limpeza; o worker chama a cada 10 minutos, com ou sem pedido novo.
    await expect(comoOrcamento("SELECT empresa_orcamento_limpar()")).rejects.toThrow(NEGADO);
    const worker = readFileSync(new URL("../../../apps/worker/src/index.ts", import.meta.url), "utf8");
    expect(worker).toMatch(/limparTetoDoOrcamento\(db\)/);
    // O intervalo de verdade, com o worker ligado, é conferido em apps/worker/testes/temporizadores.teste.ts (tetoDoOrcamento).
    expect(worker).toMatch(/aCadaMs: 10 \* 60 \* 1000,\s+aoSubir: true,\s+aoFalhar: "falha na limpeza do teto do formulário Para empresas"/);
  });

  it("mudar os tetos deixa autor e horário (RC-17), e o histórico não se apaga", async () => {
    await emTransacaoDesfeita({ porOrigem: 7, janela: 15 }, async (_r, trx) => {
      const linha = (await sql<{ por: string; em: string }>`SELECT mudado_por AS por, mudado_em::text AS em FROM empresa_orcamento_teto`.execute(trx)).rows[0]!;
      expect(linha.por).toBe((await sql<{ u: string }>`SELECT current_user AS u`.execute(trx)).rows[0]!.u);
      const ultima = (await sql<{ por: string; depois: { por_origem_hora: number; janela_aviso_min: number } }>`
        SELECT por, depois FROM empresa_orcamento_teto_mudanca ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]!;
      expect(ultima.por).toBe(linha.por);
      expect(ultima.depois).toMatchObject({ por_origem_hora: 7, janela_aviso_min: 15 });
      await expect(sql`UPDATE empresa_orcamento_teto_mudanca SET por = 'outro' WHERE true`.execute(trx)).rejects.toThrow();
    });
    await expect(sql`DELETE FROM empresa_orcamento_teto_mudanca WHERE true`.execute(db)).rejects.toThrow();
  });

  describe("o aplicativo e o worker nos papéis reais (revisão do PR 469, B1 e B2)", () => {
    beforeAll(async () => {
      await sql`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
        END $$`.execute(db);
      // As mesmas permissões da implantação (papeis.ts aplica PERMISSOES_DAS_TABELAS).
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    });
    /** Roda como o papel, numa transação desfeita no fim; devolve o erro (ou null). */
    const como = async (papel: "erp_app" | "erp_worker", consulta: string | string[]): Promise<{ erro: string | null; linhas: unknown[] }> => {
      let saida: { erro: string | null; linhas: unknown[] } = { erro: null, linhas: [] };
      await expect(
        db.transaction().execute(async (trx) => {
          await sql.raw(`SET LOCAL ROLE ${papel}`).execute(trx);
          try {
            let linhas: unknown[] = [];
            for (const c of Array.isArray(consulta) ? consulta : [consulta]) linhas = (await sql.raw(c).execute(trx)).rows;
            saida = { erro: null, linhas };
          } catch (e) {
            saida = { erro: e instanceof Error ? e.message : String(e), linhas: [] };
          }
          throw DESFEITA;
        }),
      ).rejects.toBe(DESFEITA);
      return saida;
    };

    it("B1: a gestão e o worker não leem nem mexem no sal da hora nem nos apelidos; a limpeza do worker continua", async () => {
      expect(await registrar(pedido())).toBe("novo");
      for (const papel of ["erp_app", "erp_worker"] as const) {
        for (const consulta of [
          "SELECT encode(sal, 'hex') FROM empresa_orcamento_sal",
          "SELECT resumo FROM empresa_orcamento_origem",
          "DELETE FROM empresa_orcamento_sal",
          "UPDATE empresa_orcamento_origem SET contagem = 0",
          "INSERT INTO empresa_orcamento_sal (hora, sal) VALUES (now(), decode(repeat('00', 32), 'hex'))",
        ])
          expect((await como(papel, consulta)).erro, `${papel}: ${consulta}`).toMatch(NEGADO);
        // A limpeza (a do worker) continua, pela função SECURITY DEFINER.
        expect((await como(papel, "SELECT empresa_orcamento_limpar() AS n")).erro, papel).toBeNull();
      }
    });

    it("B2: ninguém inventa uma mudança no histórico dos tetos; a mudança verdadeira pela gestão fica registrada com o autor", async () => {
      for (const papel of ["erp_app", "erp_worker"] as const) {
        const forjada = await como(papel, `INSERT INTO empresa_orcamento_teto_mudanca (por, antes, depois) VALUES ('erp_dono', '{}', '{"geral_hora": 1}')`);
        expect(forjada.erro, papel).toMatch(NEGADO);
      }
      // A gestão muda os tetos de verdade: passa, e o gatilho grava o histórico em nome dela (não de quem ela disser).
      const mudou = await como("erp_app", [
        "UPDATE empresa_orcamento_teto SET por_origem_hora = 99, mudado_por = 'erp_dono' WHERE true",
        `SELECT (SELECT mudado_por FROM empresa_orcamento_teto) AS na_linha,
                (SELECT por FROM empresa_orcamento_teto_mudanca ORDER BY id DESC LIMIT 1) AS no_historico,
                (SELECT depois->>'por_origem_hora' FROM empresa_orcamento_teto_mudanca ORDER BY id DESC LIMIT 1) AS depois`,
      ]);
      expect(mudou.erro).toBeNull();
      expect(mudou.linhas).toEqual([{ na_linha: "erp_app", no_historico: "erp_app", depois: "99" }]);
    });
  });

  describe("envios ao mesmo tempo (a trava da função)", () => {
    // Um pool só destes testes, com 20 conexões: os envios chegam ao banco de verdade ao mesmo tempo.
    let muitos: Banco;
    const registrarEm = (banco: Banco, p: Pedido) =>
      banco.transaction().execute(async (trx) => {
        await sql`SET LOCAL ROLE erp_site_orcamento`.execute(trx);
        return (await chamada(p).execute(trx)).rows[0]!.r;
      });
    const tetosGravados = async (porOrigem: number, geral: number) => {
      const naHora = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM empresa_orcamento WHERE recebido_em > now() - interval '1 hour'`.execute(db)).rows[0]!.n;
      await sql`UPDATE empresa_orcamento_teto SET por_origem_hora = ${porOrigem}, geral_hora = ${naHora + geral}, janela_aviso_min = 0`.execute(db);
    };
    beforeAll(() => {
      muitos = criarBanco(urlDoBancoDeTeste(), 20);
    });
    afterAll(async () => {
      await sql`UPDATE empresa_orcamento_teto SET por_origem_hora = 100000, geral_hora = 1000000, janela_aviso_min = 0`.execute(db);
      await muitos.destroy();
    });

    it("20 envios ao mesmo tempo do mesmo IP com teto 5: exatamente 5 gravados", async () => {
      await tetosGravados(5, 100_000);
      const origem = `teste-junto-${randomUUID()}`;
      const pedidos = Array.from({ length: 20 }, () => pedido({ origem }));
      const r = await Promise.all(pedidos.map((p) => registrarEm(muitos, p)));
      expect(r.filter((x) => x === "novo")).toHaveLength(5);
      expect(r.filter((x) => x === "limite_origem")).toHaveLength(15);
      let gravados = 0;
      for (const p of pedidos) gravados += (await idsDe(p)).length;
      expect(gravados).toBe(5);
    });

    it("40 IPs ao mesmo tempo para 30 vagas do teto geral: exatamente 30 gravados e 1 aviso de muitos pedidos", async () => {
      const avisoAntes = (await sql<{ id: string | null }>`SELECT max(id)::text AS id FROM aviso`.execute(db)).rows[0]!.id ?? "0";
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'empresas.orcamento_teto' AND criado_em > now() - interval '1 hour'`.execute(db)).rows[0]!.n).toBe(0);
      await tetosGravados(100, 30);
      const pedidos = Array.from({ length: 40 }, () => pedido());
      const r = await Promise.all(pedidos.map((p) => registrarEm(muitos, p)));
      expect(r.filter((x) => x === "novo")).toHaveLength(30);
      expect(r.filter((x) => x === "limite_geral")).toHaveLength(10);
      let gravados = 0;
      for (const p of pedidos) gravados += (await idsDe(p)).length;
      expect(gravados).toBe(30);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'empresas.orcamento_teto' AND id > ${avisoAntes}::bigint`.execute(db)).rows[0]!.n).toBe(1);
    });
  });

  it("os tetos de fábrica (migração 0134): 5 por endereço e 30 no total por hora, janela de 30 minutos; a linha não se apaga", async () => {
    await emTransacaoDesfeita({ porOrigem: 1, janela: 0 }, async (_r, trx) => {
      await expect(sql`DELETE FROM empresa_orcamento_teto`.execute(trx)).rejects.toThrow();
    });
    const fabrica = (await sql<{ texto: string }>`SELECT pg_get_functiondef('registrar_orcamento(text, text, text, date, time, integer, text, text, text, text, text, text, text, text, integer)'::regprocedure) AS texto`.execute(db)).rows[0]!.texto;
    expect(fabrica).toContain("SECURITY DEFINER");
    expect(fabrica).toMatch(/search_path TO 'pg_catalog', 'public', 'pg_temp'/);
  });

  it("guarda só o necessário, normalizado, com autor 'site', hora, consentimento (texto e data) e prazo de guarda", async () => {
    const p = pedido();
    await registrar(p);
    const [id] = await idsDe(p);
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
      expect(await idsDe(p), JSON.stringify(r)).toEqual([]);
    }
    // CNPJ em branco é aceito (é opcional).
    expect(await registrar(pedido({ cnpj: null }))).toBe("novo");
    expect(await registrar(pedido({ cnpj: "" }))).toBe("novo");
  });

  it("virada do dia: data de ontem (o site conferiu antes da meia-noite) é aceita; anteontem não", async () => {
    const p = pedido({ data: somarDias(hoje, -1) });
    expect(await registrar(p)).toBe("novo");
    const [id] = await idsDe(p);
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
      WHERE o.empresa = ${p.empresa}`.execute(db)).rows[0]!;
    expect(r.ok).toBe(true);
    await expect(sql`UPDATE empresa_consentimento SET texto = 'Outro texto qualquer' WHERE true`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM empresa_consentimento WHERE true`.execute(db)).rejects.toThrow();
  });

  it("data perto marca prazo curto (o pedido é aceito do mesmo jeito)", async () => {
    const p = pedido({ servico: "noite", data: somarDias(hoje, 3), prazo: 7 });
    expect(await registrar(p)).toBe("novo");
    const [id] = await idsDe(p);
    const d = await verOrcamento(db, gerente, { id });
    expect(d.prazoCurto).toBe(true);
  });

  it("o pedido e o histórico não se alteram nem se apagam (RC-17)", async () => {
    const p = pedido();
    await registrar(p);
    const [id] = await idsDe(p);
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
    const [id] = await idsDe(p);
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
    const [id] = await idsDe(p);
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
    const [id] = await idsDe(p);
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
    const [id] = await idsDe(p);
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
