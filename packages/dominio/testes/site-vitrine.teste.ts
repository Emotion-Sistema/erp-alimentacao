/**
 * Vitrine do site e preço por página (E25.2, decisão 0040, migração 0052). Contra PostgreSQL real, só
 * dados fictícios. O papel erp_site lê só as visões vitrine_*; preço só aparece com a chave ligada;
 * "acabou" segue o estoque e a produção; horário vem do banco; mudança de preço tem autor e hora.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  atualizarVitrine,
  catalogoDeAlergenicos,
  marcarAcabou,
  marcarVoltou,
  mudarPrecoNoSite,
  registrarEntrada,
  salvarAlergenicosDoIngrediente,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  verPrecosNoSite,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";
import { produtoComDoisMolhos } from "./caso-dois-molhos";

let db: Banco;
let gerente: Ator;
let cozinheira: Ator;
let catId: number;
let catSlug: string;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  const nomeCat = `Vitrine ${sufixo}`;
  catId = (await salvarCategoria(db, gerente, { nome: nomeCat })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa V ${sufixo}`, area: "cozinha" })).id;
  // A categoria só entra na vitrine com um produto ativo.
  await produto();
  catSlug = (await sql<{ slug: string }>`SELECT slug FROM site_categoria_publica WHERE id = ${catId}`.execute(db)).rows[0]!.slug;
});
afterAll(async () => {
  // Desliga as chaves que este arquivo ligou (linha nova; nada se apaga) e volta os horários.
  for (const pagina of ["inicio", "cardapio", "produto"]) await mudarPrecoNoSite(db, gerente, { pagina, ligado: false });
  await abrirSempre(db);
  await db.destroy();
});

const produto = (extra: Record<string, unknown> = {}) =>
  salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: catId, precoCentavos: 2350, tipoProducaoId: chapa, tempoPreparoMin: 10, ...extra });
const slugDe = async (id: number) => (await sql<{ slug: string }>`SELECT slug FROM site_produto_publico WHERE id = ${id}`.execute(db)).rows[0]!.slug;
const naVitrine = async (slug: string) =>
  (await sql<Record<string, unknown>>`SELECT * FROM vitrine_produto WHERE slug = ${slug}`.execute(db)).rows[0] as
    | { acabou: boolean; ingredientes: string[]; alergenicos: { conferido: boolean; contem: string[] }; sem_gluten: boolean; sem_lactose: boolean }
    | undefined;

/** Roda a consulta como o papel do site (o mesmo que o site usa em produção), sem gravar nada. */
async function comoSite<T>(consulta: string): Promise<T[]> {
  return db.transaction().execute(async (trx) => {
    await sql`SET LOCAL ROLE erp_site`.execute(trx);
    return (await sql.raw<T>(consulta).execute(trx)).rows;
  });
}

describe("papel do site (erp_site)", () => {
  it("lê todas as visões vitrine_*", async () => {
    for (const v of ["vitrine_unidade", "vitrine_categoria", "vitrine_produto", "vitrine_foto", "vitrine_preco_pagina", "vitrine_preco", "vitrine_mais_pedidos", "vitrine_horario_unidade", "vitrine_horario_categoria"])
      await expect(comoSite(`SELECT * FROM ${v} LIMIT 1`)).resolves.toBeDefined();
  });

  it("não lê nenhuma tabela interna nem as visões internas, e não grava", async () => {
    for (const t of ["produto", "categoria", "usuario", "pedido", "pedido_item", "estoque_saldo", "ingrediente", "ficha", "auditoria", "site_vitrine_calculo", "site_preco_mudanca", "site_produto_publico", "site_categoria_publica", "site_unidade", "horario_unidade", "empresa_orcamento", "empresa_orcamento_situacao"])
      await expect(comoSite(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(/permission denied|permissão negada/i);
    await expect(comoSite("INSERT INTO site_preco_mudanca (pagina, ligado, por) VALUES ('inicio', true, 1)")).rejects.toThrow(/permission denied|permissão negada/i);
    await expect(comoSite("SELECT * FROM situacao_de_venda(1, 'loja', NULL, now())")).rejects.toThrow(/permission denied|permissão negada/i);
  });

  it("funções da vitrine sem EXECUTE para todos, papel com limites e situação só de categoria pública", async () => {
    const acl = (await sql<{ nome: string; acl: string | null }>`
      SELECT proname AS nome, proacl::text AS acl FROM pg_proc WHERE proname IN ('site_slug', 'site_situacao_da_categoria')`.execute(db)).rows;
    expect(acl).toHaveLength(2);
    // "=X/..." é o EXECUTE de PUBLIC; nulo também seria (padrão do PostgreSQL).
    for (const f of acl) expect(f.acl ?? "=X", f.nome).not.toMatch(/(^|[{,])=X/);
    const papel = (await sql<{ limite: number; config: string[] }>`SELECT rolconnlimit AS limite, rolconfig AS config FROM pg_roles WHERE rolname = 'erp_site'`.execute(db)).rows[0]!;
    expect(papel.limite).toBe(10);
    expect(papel.config).toContain("statement_timeout=3s");
    // Categoria desativada (fora da vitrine): a função não devolve nada.
    const fora = (await salvarCategoria(db, gerente, { nome: `Fora ${sufixo}` })).id;
    await sql`UPDATE categoria SET ativo = false WHERE id = ${fora}`.execute(db);
    expect(await comoSite(`SELECT * FROM site_situacao_da_categoria(${fora})`)).toEqual([]);
    expect(await comoSite(`SELECT * FROM site_situacao_da_categoria(${catId})`)).toHaveLength(1);
  });

  it("as visões não têm coluna de custo, saldo, quantidade, id interno, funcionário ou cliente", async () => {
    const r = await sql<{ tabela: string; coluna: string }>`
      SELECT table_name AS tabela, column_name AS coluna FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name LIKE 'vitrine\\_%'`.execute(db);
    expect(r.rows.length).toBeGreaterThan(20);
    const proibido = /(^id$|_id$|custo|saldo|quantidade|porc(o|õ)es|usuario|funcionario|cliente|^por$|login|senha|telefone|email|cpf)/i;
    expect(r.rows.filter((c) => proibido.test(c.coluna))).toEqual([]);
  });

  it("dados do JSON da vitrine também não têm quantidade nem id", async () => {
    const nomeFarinha = nome("Farinha");
    const ing = (await salvarIngrediente(db, gerente, { nome: nomeFarinha, unidadeBase: "g", area: "cozinha" })).id;
    const p = await produto();
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: ing, quantidade: "150" }] } });
    await atualizarVitrine(db);
    const linhas = await comoSite<Record<string, unknown>>(`SELECT * FROM vitrine_produto WHERE slug = '${await slugDe(p.id)}'`);
    expect(linhas[0]!.ingredientes).toEqual([nomeFarinha]);
    const texto = JSON.stringify(linhas).replaceAll(nomeFarinha, "");
    expect(texto).not.toMatch(/"150"|"id"|ingredienteId|quantidade|custo|pendencia/i);
  });
});

describe("preço por página", () => {
  it("desligado de fábrica: nenhuma linha de preço; ligado: só a página ligada; desligado de novo: some", async () => {
    const p = await produto();
    const slug = await slugDe(p.id);
    const precos = async () => (await sql<{ pagina: string; preco_centavos: number }>`SELECT pagina, preco_centavos FROM vitrine_preco WHERE produto = ${slug} ORDER BY pagina`.execute(db)).rows;
    // Estado inicial do banco de teste: as chaves podem ter sido ligadas por outro teste; desliga.
    for (const pagina of ["inicio", "cardapio", "produto"]) await mudarPrecoNoSite(db, gerente, { pagina, ligado: false });
    expect(await precos()).toEqual([]);
    await mudarPrecoNoSite(db, gerente, { pagina: "cardapio", ligado: true });
    expect(await precos()).toEqual([{ pagina: "cardapio", preco_centavos: 2350 }]);
    await mudarPrecoNoSite(db, gerente, { pagina: "cardapio", ligado: false });
    expect(await precos()).toEqual([]);
  });

  it("cada mudança fica gravada com autor e hora, vai para a auditoria e não se apaga", async () => {
    await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: false });
    const antes = new Date(Date.now() - 1000);
    const estado = await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: true });
    const linha = (await sql<{ id: number; por: number; em: Date; ligado: boolean }>`SELECT id, por, em, ligado FROM site_preco_mudanca WHERE pagina = 'produto' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
    expect(linha.por).toBe(gerente.usuarioId);
    expect(linha.ligado).toBe(true);
    expect(new Date(linha.em).getTime()).toBeGreaterThan(antes.getTime());
    const pagina = estado.paginas.find((x) => x.pagina === "produto")!;
    expect(pagina.ligado).toBe(true);
    expect(pagina.ultima?.por).toBe(gerente.nome);
    const aud = (await sql<{ usuario_id: number; detalhes: { pagina: string; antes: boolean; depois: boolean } }>`
      SELECT usuario_id, detalhes FROM auditoria WHERE acao = 'site.precos' AND alvo_id = ${String(linha.id)}`.execute(db)).rows;
    expect(aud).toEqual([{ usuario_id: gerente.usuarioId, detalhes: { pagina: "produto", antes: false, depois: true } }]);
    // Mesmo estado: não grava outra linha.
    await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: true });
    expect((await sql<{ id: number }>`SELECT id FROM site_preco_mudanca WHERE pagina = 'produto' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id).toBe(linha.id);
    await expect(sql`UPDATE site_preco_mudanca SET ligado = false WHERE id = ${linha.id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM site_preco_mudanca WHERE id = ${linha.id}`.execute(db)).rejects.toThrow();
  });

  it("só gerente geral, dono e administrador mudam; os outros cargos são recusados", async () => {
    await expect(verPrecosNoSite(db, gerente)).resolves.toBeDefined();
    for (const cargo of ["supervisor", "atendente", "caixa", "cozinheira", "financeiro", "contador"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await erroDe(mudarPrecoNoSite(db, a, { pagina: "inicio", ligado: true }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(verPrecosNoSite(db, a))).codigo, cargo).toBe("sem_permissao");
    }
    expect((await erroDe(mudarPrecoNoSite(db, null, { pagina: "inicio", ligado: true }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(mudarPrecoNoSite(db, gerente, { pagina: "empresas", ligado: true }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(mudarPrecoNoSite(db, gerente, { pagina: "inicio" }))).codigo).toBe("dados_invalidos");
  });
});

describe("o que está à venda (RC-09)", () => {
  it("'acabou' segue o estoque: sem ingrediente acabou; com entrada volta", async () => {
    const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
    const p = await produto();
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
    const slug = await slugDe(p.id);
    await atualizarVitrine(db);
    expect((await naVitrine(slug))!.acabou).toBe(true);
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
    expect((await naVitrine(slug))!.acabou).toBe(true); // ainda o cálculo anterior
    await atualizarVitrine(db);
    expect((await naVitrine(slug))!.acabou).toBe(false);
    // Cálculo velho (mais de 10 minutos) não afirma que acabou.
    await sql`UPDATE site_vitrine_calculo SET sem_estoque = true, calculado_em = now() - interval '11 minutes' WHERE produto_id = ${p.id}`.execute(db);
    expect((await naVitrine(slug))!.acabou).toBe(false);
  });

  it("'acabou' da cozinha aparece na hora, sem esperar o worker", async () => {
    const p = await produto();
    const slug = await slugDe(p.id);
    await atualizarVitrine(db);
    expect((await naVitrine(slug))!.acabou).toBe(false);
    await marcarAcabou(db, cozinheira, { produtoId: p.id });
    expect((await naVitrine(slug))!.acabou).toBe(true);
    await marcarVoltou(db, cozinheira, { produtoId: p.id });
    expect((await naVitrine(slug))!.acabou).toBe(false);
  });

  it("horário: categoria fechada na loja aparece fora de venda, com a hora em que volta", async () => {
    const cat = async () => (await sql<{ vendendo_agora: boolean; motivo_fora: string | null }>`SELECT vendendo_agora, motivo_fora FROM vitrine_categoria WHERE slug = ${catSlug}`.execute(db)).rows[0]!;
    await abrirSempre(db);
    expect((await cat()).vendendo_agora).toBe(true);
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo)
      SELECT ${unidade}, 'loja', ${catId}, d, 'fechado' FROM generate_series(1, 7) d
      ON CONFLICT (unidade_id, canal, categoria_id, dia) DO UPDATE SET modo = 'fechado', inicio = NULL, fim = NULL`.execute(db);
    const fechada = await cat();
    expect(fechada.vendendo_agora).toBe(false);
    expect(fechada.motivo_fora).toBeTruthy();
    await abrirSempre(db);
    expect((await cat()).vendendo_agora).toBe(true);
  });

  it("alergênicos e 'sem glúten' só com a ficha conferida; ingredientes só pelo nome", async () => {
    const catalogo = (await catalogoDeAlergenicos(db)).filter((a) => a.ativo).map((a) => a.codigo);
    const conferir = async (ingredienteId: number, contem: string[]) => {
      const atual = (await sql<{ em: Date | null }>`SELECT alergenicos_conferidos_em AS em FROM ingrediente WHERE id = ${ingredienteId}`.execute(db)).rows[0]!;
      await salvarAlergenicosDoIngrediente(db, gerente, {
        ingredienteId,
        contem,
        tracos: [],
        conferidoEmVisto: atual.em ? new Date(atual.em).toISOString() : null,
        catalogoVisto: catalogo,
      });
    };
    const nomes = [nome("Arroz"), nome("Queijo")] as const;
    const arroz = (await salvarIngrediente(db, gerente, { nome: nomes[0], unidadeBase: "g", area: "cozinha" })).id;
    const queijo = (await salvarIngrediente(db, gerente, { nome: nomes[1], unidadeBase: "g", area: "cozinha" })).id;
    const p = await produto();
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: arroz, quantidade: "200" }, { ingredienteId: queijo, quantidade: "30" }] } });
    const slug = await slugDe(p.id);
    await atualizarVitrine(db);
    let v = (await naVitrine(slug))!;
    expect(v.alergenicos.conferido).toBe(false);
    expect(v.sem_gluten).toBe(false);
    expect(v.ingredientes).toHaveLength(2);
    await conferir(arroz, []);
    await conferir(queijo, ["leite"]);
    await atualizarVitrine(db);
    v = (await naVitrine(slug))!;
    expect(v.alergenicos.conferido).toBe(true);
    expect(v.alergenicos.contem).toEqual(["Leite"]);
    expect(v.sem_gluten).toBe(true);
    expect(v.sem_lactose).toBe(false);
    expect(v.ingredientes).toEqual([...nomes]);
  });
});

describe("o caso 1 da revisão do PR 758 no site (cada adicional uma vez, como a loja online)", () => {
  it("mínimo 2 e só o Molho A ('até 2 vezes') à venda: o site mostra o produto fora de venda", async () => {
    const p = await produtoComDoisMolhos(db, gerente, { categoriaId: catId, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    await atualizarVitrine(db);
    expect(await naVitrine(await slugDe(p.id))).toMatchObject({ acabou: true });
  });
});
