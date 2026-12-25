/**
 * Painel do site completo (E25.5, decisão 0054, migração 0071). Contra PostgreSQL real, só dados fictícios.
 * Modelos novos (avisos com entrada e saída, agenda, quem somos, cardápio no site), o catálogo para escolher categoria e
 * produtos, o almoço da semana (permissão cargo por cargo, prazo, produto ativo, histórico, concorrência e a vitrine do
 * papel erp_site) e o lembrete "atualize também no Google" (S4).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ALMOCO_DIAS_A_FRENTE,
  ALMOCO_PRATOS_MAXIMO,
  arrumarConteudo,
  caixaDeAvisos,
  CARDAPIO_INICIAL,
  CARGOS,
  catalogoDoSite,
  conferirAntesDePublicar,
  conferirVersaoDoSite,
  CONTEUDO_INICIAL,
  ErroDeRegra,
  escolherAlmocoDoDia,
  cancelarAgendamentoDoSite,
  lembrarDoGoogleDasAgendadas,
  listarPaginasDoSite,
  pode,
  publicarVersaoDoSite,
  salvarDataDaUnidade,
  salvarRascunhoDoSite,
  salvarSemanaDaUnidade,
  verAlmocoDaSemana,
  verPaginaDoSite,
  type Ator,
  type ConteudoDe,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let gerente: Ator;
let hoje: string;
const marca = randomUUID().slice(0, 6);
let categoriaId: number;
let pratoA: { id: number; nome: string };
let pratoB: { id: number; nome: string };
let pratoInativo: { id: number; nome: string };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  hoje = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE u.fuso_horario)::date, 'YYYY-MM-DD') AS d FROM site_unidade u`.execute(db)).rows[0]!.d;
  categoriaId = (await db.insertInto("categoria").values({ nome: `Almoço teste ${marca}` }).returning("id").executeTakeFirstOrThrow()).id;
  const produto = async (nome: string, ativo = true) => {
    const r = await db.insertInto("produto").values({ nome, categoria_id: categoriaId, preco_centavos: 2990, ativo }).returning(["id", "nome"]).executeTakeFirstOrThrow();
    return r;
  };
  pratoA = await produto(`Strogonoff teste ${marca}`);
  pratoB = await produto(`Feijoada teste ${marca}`);
  pratoInativo = await produto(`Prato inativo ${marca}`, false);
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

const somarDias = (data: string, n: number) => {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const comoSite = <T>(consulta: string): Promise<T[]> =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL ROLE erp_site`.execute(trx);
    return (await sql.raw<T>(consulta).execute(trx)).rows;
  });

const slugDe = async (id: number) => (await sql<{ slug: string }>`SELECT slug FROM site_produto_publico WHERE id = ${id}`.execute(db)).rows[0]!.slug;

describe("páginas novas (migração 0071)", () => {
  it("Quem somos, Cardápio no site, Agenda e Avisos: a versão 1 veio do arquivo, publicada; estão no ar; selo onde depende do dono", async () => {
    // Outros testes (o do site) publicam versões novas e devolvem o conteúdo como versão nova: aqui vale a versão 1
    // gravada pela migração e que a página está no ar (em qualquer versão).
    const v1 = await sql<{ chave: string; publicada: boolean }>`
      SELECT g.chave, EXISTS (SELECT 1 FROM site_publicacao p WHERE p.versao_id = v.id AND p.origem = 'arquivo' AND p.acao = 'publicar') AS publicada
      FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id
      WHERE v.numero = 1 AND v.origem = 'arquivo' AND g.chave IN ('quem-somos', 'cardapio', 'agenda', 'avisos')`.execute(db);
    expect(v1.rows.map((x) => x.chave).sort()).toEqual(["agenda", "avisos", "cardapio", "quem-somos"]);
    expect(v1.rows.every((x) => x.publicada)).toBe(true);
    const lista = await listarPaginasDoSite(db, gerente);
    for (const chave of ["quem-somos", "cardapio", "agenda", "avisos"]) {
      const p = lista.find((x) => x.chave === chave);
      expect(p, chave).toBeDefined();
      expect(p!.noAr, chave).not.toBeNull();
    }
    expect(lista.find((p) => p.chave === "quem-somos")!.provisorias).toBeGreaterThan(0);
    expect(lista.find((p) => p.chave === "avisos")!.provisorias).toBe(0);
    // O cardápio da versão 1 é o que estava no código do site (textos por turno, frases e fotos das categorias).
    expect(CONTEUDO_INICIAL.find((c) => c.chave === "cardapio")!.conteudo).toEqual(CARDAPIO_INICIAL);
  });

  it("o site vê quais seções ainda são provisórias (vitrine e prévia), sem nada interno", async () => {
    const r = await comoSite<{ chave: string; provisorios: string[] }>("SELECT chave, provisorios FROM vitrine_site_pagina WHERE chave IN ('quem-somos', 'avisos') ORDER BY chave");
    expect(r.find((x) => x.chave === "avisos")!.provisorios).toEqual([]);
    // A missão, a visão e os valores são os oficiais desde a 0119: sem o selo. A história continua provisória.
    expect(r.find((x) => x.chave === "quem-somos")!.provisorios).toEqual(["google", "abertura", "historia", "valoresDaCasa"]);
    const colunas = await comoSite<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'vitrine_site_pagina' ORDER BY ordinal_position",
    );
    expect(colunas.map((c) => c.column_name)).toEqual(["chave", "modelo", "endereco", "versao", "conteudo", "tem_provisorio", "publicada_em", "provisorios"]);
  });
});

/** Contexto da conferência: as fotos do conteúdo estão na biblioteca, nenhum endereço no ar, sem selo. */
const contexto = (conteudo: unknown = {}) => ({
  enderecosNoAr: new Set<string>(["/", "/cardapio"]),
  fotosDaBiblioteca: new Set([...JSON.stringify(conteudo).matchAll(/"codigo":"([0-9a-f]+)"/g)].map((m) => m[1]!)),
  provisorios: [] as string[],
});

describe("modelos novos", () => {
  const aviso = (x: Partial<ConteudoDe<"avisos">["avisos"][number]> = {}) => ({
    texto: "Fechado no Natal",
    onde: "todas",
    entra: "2026-12-24T15:00",
    sai: "2026-12-26T08:00",
    link: "",
    textoDoLink: "",
    ...x,
  });

  it("avisos: data e hora no formato certo; sair antes de entrar impede publicar; onde só aceita as opções", () => {
    expect(arrumarConteudo("avisos", { avisos: [aviso()] }).ok).toBe(true);
    expect(arrumarConteudo("avisos", { avisos: [aviso({ entra: "24/12/2026 15:00" })] }).ok).toBe(false);
    expect(arrumarConteudo("avisos", { avisos: [aviso({ entra: "2026-02-30T10:00" })] }).ok).toBe(false);
    expect(arrumarConteudo("avisos", { avisos: [aviso({ onde: "rodape" as "todas" })] }).ok).toBe(false);
    const c = conferirAntesDePublicar("avisos", { avisos: [aviso({ sai: "2026-12-24T15:00" })] }, contexto());
    expect(c.bloqueios.some((b) => /sai|sair/i.test(b))).toBe(true);
    expect(conferirAntesDePublicar("avisos", { avisos: [aviso()] }, contexto()).bloqueios).toEqual([]);
  });

  it("agenda: dia no formato certo, foto e link podem ficar vazios", () => {
    const evento = { titulo: "Noite do hambúrguer", data: "2026-12-19", hora: "a partir das 19h", texto: "Hambúrguer na brasa.", foto: null, link: "" };
    const base = CONTEUDO_INICIAL.find((c) => c.chave === "agenda")!.conteudo as ConteudoDe<"agenda">;
    expect(arrumarConteudo("agenda", { ...base, eventos: [evento] }).ok).toBe(true);
    expect(arrumarConteudo("agenda", { ...base, eventos: [{ ...evento, data: "19/12/2026" }] }).ok).toBe(false);
  });

  it("cardápio: categoria pelo endereço, produtos pelo id; produto repetido entra uma vez só; o que não está no site só avisa", () => {
    const ok = { ...CARDAPIO_INICIAL, destaques: [41], escondidos: [] };
    expect(arrumarConteudo("cardapio", ok).ok).toBe(true);
    const repetido = arrumarConteudo("cardapio", { ...ok, destaques: [41, 41] });
    expect(repetido.ok && (repetido.conteudo as ConteudoDe<"cardapio">).destaques).toEqual([41]);
    expect(arrumarConteudo("cardapio", { ...ok, categorias: [{ ...CARDAPIO_INICIAL.categorias[0]!, categoria: "Almoço!" }] }).ok).toBe(false);
    // O endereço não vale mais (muda com o nome): só o id.
    for (const ruim of [["x-bacon"], [0], [1.5], ["41"]]) expect(arrumarConteudo("cardapio", { ...ok, destaques: ruim }).ok, JSON.stringify(ruim)).toBe(false);
    const c = conferirAntesDePublicar("cardapio", ok, { ...contexto(ok), cardapio: { categorias: new Set(["cafeteria"]), produtos: new Set(), nomes: new Map([[41, "X-Bacon"]]) } });
    expect(c.bloqueios).toEqual([]);
    expect(c.avisos.some((a) => a.includes("X-Bacon"))).toBe(true);
    // Sem o cardápio de agora (banco do site fora), não avisa nada disso.
    expect(conferirAntesDePublicar("cardapio", ok, contexto(ok)).avisos.some((a) => a.includes("X-Bacon"))).toBe(false);
  });
});

describe("catálogo do site (para o editor)", () => {
  it("só quem edita o site vê; só o que o site mostra (produto inativo fica de fora)", async () => {
    const cat = await catalogoDoSite(db, gerente);
    expect(cat.produtos.some((p) => p.slug === "")).toBe(false);
    const nomes = cat.produtos.map((p) => p.nome);
    expect(nomes).toContain(pratoA.nome);
    expect(nomes).not.toContain(pratoInativo.nome);
    for (const c of CARGOS.filter((x) => !pode(x, "site.editar"))) {
      expect((await erroDe(catalogoDoSite(db, await atorDoCargo(db, c)))).codigo, c).toBe("sem_permissao");
    }
  });

  it("a conferência antes de publicar o cardápio avisa do produto que não está no site", async () => {
    const pagina = await verPaginaDoSite(db, gerente, { chave: "cardapio" });
    const conteudo = { ...(pagina.atual.conteudo as ConteudoDe<"cardapio">), destaques: [pratoA.id, pratoInativo.id, 2_000_000_000] };
    const v = await salvarRascunhoDoSite(db, gerente, { chave: "cardapio", base: pagina.atual.versao, conteudo, provisorios: pagina.atual.provisorios });
    const c = await conferirVersaoDoSite(db, gerente, { chave: "cardapio", versao: v.versao });
    expect(c.bloqueios).toEqual([]);
    // O desligado aparece pelo nome; o que não existe, pelo número.
    expect(c.avisos.some((a) => a.includes(pratoInativo.nome) && a.includes("n.º 2000000000"))).toBe(true);
    expect(c.avisos.some((a) => a.includes(pratoA.nome))).toBe(false);
  });
});

describe("destaques e escondidos pelo id do produto (revisão da E25.5)", () => {
  /** Publica o Cardápio no site com estes destaques e escondidos; devolve como desfazer. */
  async function publicarCardapio(destaques: number[], escondidos: number[]) {
    const antes = await verPaginaDoSite(db, socio, { chave: "cardapio" });
    // Desfazer volta ao que estava NO AR (a versão mais nova pode ser um rascunho de outro teste).
    const noAr = (await sql<{ conteudo: ConteudoDe<"cardapio">; provisorios: string[] }>`SELECT conteudo, provisorios FROM site_versao_no_ar WHERE chave = 'cardapio'`.execute(db)).rows[0]!;
    const original = noAr.conteudo;
    const v = await salvarRascunhoDoSite(db, socio, { chave: "cardapio", base: antes.atual.versao, conteudo: { ...original, destaques, escondidos }, provisorios: noAr.provisorios });
    await publicarVersaoDoSite(db, socio, { chave: "cardapio", versao: v.versao });
    return async () => {
      const agora = await verPaginaDoSite(db, socio, { chave: "cardapio" });
      const w = await salvarRascunhoDoSite(db, socio, { chave: "cardapio", base: agora.atual.versao, conteudo: original, provisorios: noAr.provisorios });
      await publicarVersaoDoSite(db, socio, { chave: "cardapio", versao: w.versao });
    };
  }
  const painel = () => comoSite<{ produto: string; posicao: number | null; escondido: boolean }>("SELECT produto, posicao, escondido FROM vitrine_site_produto_painel ORDER BY produto");

  it("renomear um produto escondido não faz ele voltar: o site recebe o endereço novo, ainda escondido", async () => {
    const p = await db.insertInto("produto").values({ nome: `Torrada escondida ${marca}`, categoria_id: categoriaId, preco_centavos: 990 }).returning("id").executeTakeFirstOrThrow();
    const desfazer = await publicarCardapio([pratoA.id], [p.id]);
    try {
      const antes = await slugDe(p.id);
      expect(await painel()).toEqual(expect.arrayContaining([{ produto: antes, posicao: null, escondido: true }, { produto: await slugDe(pratoA.id), posicao: 1, escondido: false }]));
      await sql`UPDATE produto SET nome = ${`Torrada da casa ${marca}`} WHERE id = ${p.id}`.execute(db);
      const depois = await slugDe(p.id);
      expect(depois).not.toBe(antes);
      const linhas = await painel();
      expect(linhas).toContainEqual({ produto: depois, posicao: null, escondido: true });
      expect(linhas.some((l) => l.produto === antes)).toBe(false);
      // O site não vê ids nem nada do painel além do endereço, da posição e do "escondido".
      const colunas = await comoSite<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'vitrine_site_produto_painel' ORDER BY ordinal_position");
      expect(colunas.map((c) => c.column_name)).toEqual(["produto", "posicao", "escondido"]);
    } finally {
      await desfazer();
      await sql`UPDATE produto SET ativo = false WHERE id = ${p.id}`.execute(db);
    }
  });

  it("desligar um produto de nome igual não troca qual dos dois fica escondido", async () => {
    // Nomes diferentes no cadastro ("y" e "ý"), o mesmo endereço no site: o segundo ganha o "-2".
    const a = await db.insertInto("produto").values({ nome: `Bauru ${marca} y`, categoria_id: categoriaId, preco_centavos: 1990 }).returning("id").executeTakeFirstOrThrow();
    const b = await db.insertInto("produto").values({ nome: `Bauru ${marca} ý`, categoria_id: categoriaId, preco_centavos: 1990 }).returning("id").executeTakeFirstOrThrow();
    const slugA = await slugDe(a.id);
    expect(await slugDe(b.id)).toBe(`${slugA}-2`);
    const desfazer = await publicarCardapio([], [b.id]);
    try {
      expect((await painel()).filter((l) => l.produto.startsWith(slugA))).toEqual([{ produto: `${slugA}-2`, posicao: null, escondido: true }]);
      // Sai o primeiro: o segundo passa a ter o endereço sem "-2" e continua escondido; nada de "-2" escondido sobrando.
      await sql`UPDATE produto SET ativo = false WHERE id = ${a.id}`.execute(db);
      expect(await slugDe(b.id)).toBe(slugA);
      expect((await painel()).filter((l) => l.produto.startsWith(slugA))).toEqual([{ produto: slugA, posicao: null, escondido: true }]);
      // E o contrário: o primeiro volta e o escondido segue sendo o segundo (de novo com "-2"), não o primeiro.
      await sql`UPDATE produto SET ativo = true WHERE id = ${a.id}`.execute(db);
      expect((await painel()).filter((l) => l.produto.startsWith(slugA))).toEqual([{ produto: `${slugA}-2`, posicao: null, escondido: true }]);
    } finally {
      await desfazer();
      await sql`UPDATE produto SET ativo = false WHERE id IN (${a.id}, ${b.id})`.execute(db);
    }
  });
});

describe("almoço da semana (S2 e P11)", () => {
  it("permissão cargo por cargo: ver e escolher só com almoco.escolher; a recusa fica na auditoria", async () => {
    for (const c of CARGOS) {
      const ator = await atorDoCargo(db, c);
      if (pode(c, "almoco.escolher")) {
        const s = await verAlmocoDaSemana(db, ator);
        expect(s.dias, c).toHaveLength(ALMOCO_DIAS_A_FRENTE + 1);
        expect(s.dias[0]!.data, c).toBe(hoje);
      } else {
        expect((await erroDe(verAlmocoDaSemana(db, ator))).codigo, c).toBe("sem_permissao");
        expect((await erroDe(escolherAlmocoDoDia(db, ator, { data: hoje, produtos: [pratoA.id] }))).codigo, c).toBe("sem_permissao");
      }
    }
    expect(pode("gerente", "almoco.escolher")).toBe(true);
    expect(pode("caixa", "almoco.escolher")).toBe(false);
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'almoco.escolher' AND resultado = 'recusado'`.execute(db);
    expect(r.rows[0]!.n).toBeGreaterThan(0);
  });

  it("escolhe os pratos de um dia, na ordem; igual ao que já está não grava; mudar grava linha nova (histórico)", async () => {
    const dia = somarDias(hoje, 2);
    const s = await escolherAlmocoDoDia(db, gerente, { data: dia, produtos: [pratoB.id, pratoA.id] });
    const d = s.dias.find((x) => x.data === dia)!;
    expect(d.pratos.map((p) => p.produtoId)).toEqual([pratoB.id, pratoA.id]);
    expect(d.mudou?.por).toBeTruthy();
    await escolherAlmocoDoDia(db, gerente, { data: dia, produtos: [pratoB.id, pratoA.id] });
    const linhas = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM site_almoco_dia WHERE data = ${dia}::date`.execute(db)).rows[0]!.n;
    expect(await linhas()).toBe(1);
    await escolherAlmocoDoDia(db, gerente, { data: dia, produtos: [pratoA.id] });
    expect(await linhas()).toBe(2);
    // Lista vazia: o dia fica sem prato (também é uma linha nova).
    const vazio = await escolherAlmocoDoDia(db, gerente, { data: dia, produtos: [] });
    expect(vazio.dias.find((x) => x.data === dia)!.pratos).toEqual([]);
    expect(await linhas()).toBe(3);
  });

  it("recusa dia fora do prazo, data mal escrita, produto inativo ou que não existe e pratos demais", async () => {
    expect((await erroDe(escolherAlmocoDoDia(db, gerente, { data: somarDias(hoje, -1), produtos: [pratoA.id] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherAlmocoDoDia(db, gerente, { data: somarDias(hoje, ALMOCO_DIAS_A_FRENTE + 1), produtos: [pratoA.id] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherAlmocoDoDia(db, gerente, { data: "31/12/2026", produtos: [pratoA.id] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: [pratoInativo.id] }))).message).toMatch(/não está mais ativo/);
    expect((await erroDe(escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: [2_000_000_000] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: ["1"] }))).codigo).toBe("dados_invalidos");
    const muitos = Array.from({ length: ALMOCO_PRATOS_MAXIMO + 1 }, (_, i) => i + 1);
    expect((await erroDe(escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: muitos }))).message).toMatch(/No máximo/);
    // O dia do limite (hoje + 13) é aceito.
    await escolherAlmocoDoDia(db, gerente, { data: somarDias(hoje, ALMOCO_DIAS_A_FRENTE), produtos: [pratoA.id] });
  });

  it("duas escolhas do mesmo dia ao mesmo tempo: as duas ficam no histórico e vale a última", async () => {
    const dia = somarDias(hoje, 5);
    const outro = await atorDoCargo(db, "gerente_geral");
    await Promise.all([escolherAlmocoDoDia(db, gerente, { data: dia, produtos: [pratoA.id] }), escolherAlmocoDoDia(db, outro, { data: dia, produtos: [pratoB.id] })]);
    const r = await sql<{ produtos: number[] }>`SELECT produtos FROM site_almoco_dia WHERE data = ${dia}::date ORDER BY id`.execute(db);
    expect(r.rows).toHaveLength(2);
    const valendo = (await verAlmocoDaSemana(db, gerente)).dias.find((x) => x.data === dia)!.pratos.map((p) => p.produtoId);
    expect(valendo).toEqual(r.rows[1]!.produtos);
  });

  it("o site (erp_site) vê os pratos de cada dia pelo endereço, sem autor nem hora; o histórico não se altera", async () => {
    await escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: [pratoA.id, pratoB.id] });
    const linhas = await comoSite<{ data: string; posicao: number; produto: string }>(`SELECT * FROM vitrine_almoco_dia WHERE data = '${hoje}' ORDER BY posicao`);
    expect(linhas.map((l) => l.produto)).toEqual([await slugDe(pratoA.id), await slugDe(pratoB.id)]);
    const colunas = await comoSite<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name = 'vitrine_almoco_dia' ORDER BY ordinal_position");
    expect(colunas.map((c) => c.column_name)).toEqual(["data", "posicao", "produto"]);
    await expect(comoSite("SELECT * FROM site_almoco_dia")).rejects.toThrow(/permission denied/);
    // Produto desativado depois da escolha some do site (o site só mostra o que está à venda).
    await sql`UPDATE produto SET ativo = false WHERE id = ${pratoB.id}`.execute(db);
    try {
      const depois = await comoSite<{ produto: string }>(`SELECT produto FROM vitrine_almoco_dia WHERE data = '${hoje}'`);
      expect(depois.map((l) => l.produto)).toEqual([await slugDe(pratoA.id)]);
    } finally {
      await sql`UPDATE produto SET ativo = true WHERE id = ${pratoB.id}`.execute(db);
    }
    await expect(sql`UPDATE site_almoco_dia SET produtos = '{}'`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM site_almoco_dia`.execute(db)).rejects.toThrow();
    await expect(sql`TRUNCATE site_almoco_dia`.execute(db)).rejects.toThrow();
  });
});

describe('lembrete "atualize também no Google" (S4)', () => {
  const doGoogle = (a: { texto: string }) => a.texto.startsWith("Atualize também o Perfil da Empresa no Google.");
  const contar = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'site.google'`.execute(db)).rows[0]!.n;

  it("mudar o horário da semana avisa quem cuida do site, com o horário pronto; salvar igual não avisa", async () => {
    const atual = await sql<{ dia: number; aberta: boolean; abre: string | null; ultimo_pedido: string | null; fecha: string | null }>`
      SELECT dia, aberta, to_char(abre, 'HH24:MI') AS abre, to_char(ultimo_pedido, 'HH24:MI') AS ultimo_pedido, to_char(fecha, 'HH24:MI') AS fecha
      FROM horario_unidade WHERE unidade_id = ${gerente.unidadeId} ORDER BY dia`.execute(db);
    const dias = Array.from({ length: 7 }, (_, i) => {
      const x = atual.rows.find((r) => r.dia === i + 1);
      return x?.aberta ? { dia: i + 1, aberta: true, abre: x.abre, ultimoPedido: x.ultimo_pedido, fecha: x.fecha } : { dia: i + 1, aberta: false, abre: null, ultimoPedido: null, fecha: null };
    });
    await salvarSemanaDaUnidade(db, gerente, { dias });
    const antes = await contar();
    await salvarSemanaDaUnidade(db, gerente, { dias });
    expect(await contar()).toBe(antes);
    const novo = dias.map((d) => (d.dia === 1 ? { dia: 1, aberta: true, abre: "07:15", ultimoPedido: "21:30", fecha: "22:00" } : d));
    await salvarSemanaDaUnidade(db, gerente, { dias: novo });
    expect(await contar()).toBe(antes + 1);
    const noSino = (await caixaDeAvisos(db, socio)).filter(doGoogle);
    expect(noSino.some((a) => a.texto.includes("Seg 07:15 às 22:00"))).toBe(true);
    // Quem não publica o site não recebe.
    expect((await caixaDeAvisos(db, gerente)).some(doGoogle)).toBe(false);
    await salvarSemanaDaUnidade(db, gerente, { dias });
  });

  it("feriado (data especial da loja) também lembra", async () => {
    const antes = await contar();
    await salvarDataDaUnidade(db, gerente, { data: somarDias(hoje, 20), aberta: false, motivo: "Feriado" });
    expect(await contar()).toBe(antes + 1);
  });

  it("publicar Dados da casa com outro telefone lembra; publicar sem mudar nome, endereço e contatos não", async () => {
    const pagina = await verPaginaDoSite(db, socio, { chave: "geral" });
    const g = pagina.atual.conteudo as ConteudoDe<"geral">;
    const antes = await contar();
    const v1 = await salvarRascunhoDoSite(db, socio, { chave: "geral", base: pagina.atual.versao, conteudo: { ...g, frase: `${g.frase.replace(/[.!]+$/, "")}!` }, provisorios: pagina.atual.provisorios });
    await publicarVersaoDoSite(db, socio, { chave: "geral", versao: v1.versao });
    expect(await contar()).toBe(antes);
    const v2 = await salvarRascunhoDoSite(db, socio, {
      chave: "geral",
      base: v1.versao,
      conteudo: { ...g, whatsapp: { ...g.whatsapp, texto: "(32) 90000-0000" } },
      provisorios: pagina.atual.provisorios,
    });
    await publicarVersaoDoSite(db, socio, { chave: "geral", versao: v2.versao });
    expect(await contar()).toBe(antes + 1);
    expect((await caixaDeAvisos(db, socio)).some((a) => doGoogle(a) && a.texto.includes("(32) 90000-0000"))).toBe(true);
    // Volta como estava (nova versão igual à de antes; o histórico fica).
    const v3 = await salvarRascunhoDoSite(db, socio, { chave: "geral", base: v2.versao, conteudo: g, provisorios: pagina.atual.provisorios });
    await publicarVersaoDoSite(db, socio, { chave: "geral", versao: v3.versao });
  });

  it("mudança agendada: o lembrete sai quando ela entra no ar (uma vez só); agendada e cancelada, nunca", async () => {
    const pagina = await verPaginaDoSite(db, socio, { chave: "geral" });
    const g = pagina.atual.conteudo as ConteudoDe<"geral">;
    const telefone = "(32) 91111-2222";
    const v = await salvarRascunhoDoSite(db, socio, { chave: "geral", base: pagina.atual.versao, conteudo: { ...g, whatsapp: { ...g.whatsapp, texto: telefone } }, provisorios: pagina.atual.provisorios });
    const antes = await contar();
    // Agendar não lembra; cancelar antes de entrar também não.
    const agendada = await publicarVersaoDoSite(db, socio, { chave: "geral", versao: v.versao, entraEm: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(await contar()).toBe(antes);
    expect(await lembrarDoGoogleDasAgendadas(db)).toBe(0);
    await cancelarAgendamentoDoSite(db, socio, { publicacao: agendada.publicacao });
    // Uma agendada há 5 minutos que acabou de entrar no ar (o relógio não anda no teste: a linha vem pronta).
    const entrou = (await sql<{ id: number }>`
      INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem, feita_por, feita_em)
      SELECT pagina_id, id, 'publicar', clock_timestamp() - interval '1 second', 'pessoa', ${socio.usuarioId}, clock_timestamp() - interval '5 minutes'
      FROM site_versao WHERE pagina_id = (SELECT id FROM site_pagina WHERE chave = 'geral') AND numero = ${v.versao} RETURNING id`.execute(db)).rows[0]!.id;
    expect(await lembrarDoGoogleDasAgendadas(db)).toBe(1);
    expect(await lembrarDoGoogleDasAgendadas(db)).toBe(0);
    expect(await contar()).toBe(antes + 1);
    const r = await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'site.google' AND dados ->> 'publicacao' = ${String(entrou)}`.execute(db);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.texto).toContain(telefone);
    // Volta como estava.
    const atual = await verPaginaDoSite(db, socio, { chave: "geral" });
    const w = await salvarRascunhoDoSite(db, socio, { chave: "geral", base: atual.atual.versao, conteudo: g, provisorios: pagina.atual.provisorios });
    await publicarVersaoDoSite(db, socio, { chave: "geral", versao: w.versao });
  });
});
