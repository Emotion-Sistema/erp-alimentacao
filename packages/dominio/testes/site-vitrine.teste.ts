/**
 * Vitrine do site e preço por página (E25.2, decisão 0040, migração 0052). Contra PostgreSQL real, só
 * dados fictícios. O papel erp_site lê só as visões vitrine_*; preço só aparece com a chave ligada;
 * "acabou" segue o estoque e a produção; horário vem do banco; mudança de preço tem autor e hora.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { precoDoCartao } from "../src/cardapio-comum";
import { cardapioDaUnidade } from "../src/cardapio";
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
  salvarGrupoDeAdicionais,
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

describe("preço com a escolha obrigatória: a mesma conta do cartão (`precoDoCartao`; migração 0209)", () => {
  it("tamanho, combo e grupo obrigatório (cada adicional uma vez): o site mostra o que o cartão da loja mostra", async () => {
    await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: true });
    const grupo = (minimo: number, itens: [string, number, number?][]) =>
      salvarGrupoDeAdicionais(db, gerente, { nome: nome("G"), minimo, maximo: Math.max(minimo, 1), itens: itens.map(([n0, precoCentavos, maximoPorItem]) => ({ nome: n0, precoCentavos, maximoPorItem: maximoPorItem ?? 1 })) });
    const doisMolhos = await grupo(2, [["Arroz", 1100, 2], ["Fritas", 1500], ["Salada", 1800]]);
    const pontoGratis = await grupo(1, [["Ao ponto", 0], ["Bem passado", 0]]);
    const opcional = (await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Opcional"), minimo: 0, maximo: 3, itens: [{ nome: "Bacon", precoCentavos: 500 }] })).id;
    // Mínimo 2 com um adicional só, que no balcão entra até 2 vezes: o cadastro aceita, mas a tela do público não monta.
    const naoFecha = await grupo(2, [["Só um", 700, 2]]);
    const lanche = await produto({ precoCentavos: 900 });
    const refri = await produto({ precoCentavos: 600, tamanhos: [{ nome: "Lata", acrescimoCentavos: 0 }, { nome: "600 ml", acrescimoCentavos: 300 }] });
    const produtos = {
      simples: await produto({ precoCentavos: 1500 }),
      tamanhos: await produto({ precoCentavos: 2000, tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }] }),
      tamanhoUnico: await produto({ precoCentavos: 2000, tamanhos: [{ nome: "Único", acrescimoCentavos: 250 }] }),
      doisDiferentes: await produto({ precoCentavos: 1000, gruposAdicionais: [doisMolhos.id] }),
      obrigatorioGratis: await produto({ precoCentavos: 2500, gruposAdicionais: [pontoGratis.id, opcional] }),
      soOpcional: await produto({ precoCentavos: 2500, gruposAdicionais: [opcional] }),
      naoFecha: await produto({ precoCentavos: 3000, gruposAdicionais: [naoFecha.id] }),
      tamanhoEObrigatorio: await produto({ precoCentavos: 2000, tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }], gruposAdicionais: [doisMolhos.id] }),
      combo: await produto({
        precoCentavos: 3200,
        tipoProducaoId: null,
        tempoPreparoMin: null,
        combo: {
          partes: [
            { nome: "Lanche", opcoes: [{ produtoId: lanche.id, acrescimoCentavos: 0 }] },
            { nome: "Bebida", opcoes: [{ produtoId: refri.id, tamanhoId: refri.tamanhos[0]!.id, acrescimoCentavos: 0 }, { produtoId: refri.id, tamanhoId: refri.tamanhos[1]!.id, acrescimoCentavos: 300 }] },
          ],
        },
      }),
      comboFixo: await produto({ precoCentavos: 2800, tipoProducaoId: null, tempoPreparoMin: null, combo: { partes: [{ nome: "Lanche", opcoes: [{ produtoId: lanche.id, acrescimoCentavos: 150 }] }] } }),
    };
    const cardapio = new Map((await cardapioDaUnidade(db, gerente.unidadeId, "loja")).map((i) => [i.id, i]));
    const doSite = new Map(
      (await comoSite<{ produto: string; preco_centavos: number; a_partir_de: boolean }>("SELECT produto, preco_centavos, a_partir_de FROM vitrine_preco WHERE pagina = 'produto'")).map((x) => [
        x.produto,
        { precoCentavos: Number(x.preco_centavos), aPartirDe: x.a_partir_de },
      ]),
    );
    for (const [caso, p] of Object.entries(produtos)) expect(doSite.get(await slugDe(p.id)), caso).toEqual(precoDoCartao(cardapio.get(p.id)!));
    // Os valores, para quem lê: 10,00 e 2 adicionais diferentes (11,00 + 15,00), nunca 2x o Arroz; o que não fecha fica no preço do cadastro.
    expect(doSite.get(await slugDe(produtos.doisDiferentes.id))).toEqual({ precoCentavos: 3600, aPartirDe: true });
    expect(doSite.get(await slugDe(produtos.naoFecha.id))).toEqual({ precoCentavos: 3000, aPartirDe: true });
    expect(doSite.get(await slugDe(produtos.soOpcional.id))).toEqual({ precoCentavos: 2500, aPartirDe: false });
    expect(doSite.get(await slugDe(produtos.combo.id))).toEqual({ precoCentavos: 3200, aPartirDe: true });
    await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: false });
  });

  for (const caso of ["o tamanho da opção é desativado", "o produto da opção passa a ter tamanho"] as const)
    it(`combo montado e, depois, ${caso}: a opção não vale mais no site, como no cardápio (revisão do PR 759)`, async () => {
      await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: true });
      const lanche = await produto({ precoCentavos: 900 });
      const lancheCaro = await produto({ precoCentavos: 1200 });
      const refri = await produto({ precoCentavos: 600, tamanhos: [{ nome: "Lata", acrescimoCentavos: 0 }, { nome: "600 ml", acrescimoCentavos: 300 }] });
      const [lata, grande] = refri.tamanhos;
      const combo = await produto({
        precoCentavos: 3000,
        tipoProducaoId: null,
        tempoPreparoMin: null,
        combo: {
          partes: [
            { nome: "Lanche", opcoes: [{ produtoId: lanche.id, acrescimoCentavos: 0 }, { produtoId: lancheCaro.id, acrescimoCentavos: 200 }] },
            { nome: "Bebida", opcoes: [{ produtoId: refri.id, tamanhoId: lata!.id, acrescimoCentavos: 0 }, { produtoId: refri.id, tamanhoId: grande!.id, acrescimoCentavos: 300 }] },
          ],
        },
      });
      const site = async () =>
        (await comoSite<{ preco_centavos: number; a_partir_de: boolean }>(`SELECT preco_centavos, a_partir_de FROM vitrine_preco WHERE pagina = 'produto' AND produto = '${await slugDe(combo.id)}'`)).map(
          (x) => ({ precoCentavos: Number(x.preco_centavos), aPartirDe: x.a_partir_de }),
        )[0];
      const cartao = async () => precoDoCartao((await cardapioDaUnidade(db, gerente.unidadeId, "loja")).find((i) => i.id === combo.id)!);
      expect(await site()).toEqual({ precoCentavos: 3000, aPartirDe: true });
      if (caso === "o tamanho da opção é desativado") {
        // A Lata sai do refri (fica inativa): a opção "refri Lata" do combo não vale; a bebida mais barata passa a ser a de 600 ml.
        await salvarProduto(db, gerente, { id: refri.id, tamanhos: [{ id: grande!.id, nome: "600 ml", acrescimoCentavos: 300 }] });
        expect(await site()).toEqual({ precoCentavos: 3300, aPartirDe: true });
      } else {
        // O lanche passa a ter tamanho: a opção do combo sem tamanho não vale; o lanche mais barato passa a ser o caro (+2,00).
        await salvarProduto(db, gerente, { id: lanche.id, tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 400 }] });
        expect(await site()).toEqual({ precoCentavos: 3200, aPartirDe: true });
      }
      expect(await site()).toEqual(await cartao());
      await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: false });
    });

  it("em produtos sorteados (grupos obrigatórios de mínimo 1 a 3, adicionais até 2 vezes, tamanhos): o site é o cartão", async () => {
    await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: true });
    let semente = 209;
    const sorteio = (max: number) => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return Math.floor(semente / 65536) % max;
    };
    const ids: number[] = [];
    for (let k = 0; k < 15; k++) {
      const grupos: number[] = [];
      for (let g = 0; g < sorteio(3); g++) {
        const itens = Array.from({ length: 1 + sorteio(4) }, (_, i) => ({ nome: `A${i}`, precoCentavos: 100 * (1 + sorteio(15)), maximoPorItem: 1 + sorteio(2) }));
        // O cadastro recusa mínimo maior que o que os adicionais somam (com as vezes de cada um).
        const minimo = Math.min(sorteio(4), itens.reduce((x, i) => x + i.maximoPorItem, 0));
        grupos.push((await salvarGrupoDeAdicionais(db, gerente, { nome: nome("S"), minimo, maximo: Math.max(minimo, 1 + sorteio(3)), itens })).id);
      }
      const tamanhos = Array.from({ length: sorteio(3) }, (_, i) => ({ nome: `T${i}`, acrescimoCentavos: 250 * sorteio(3) }));
      ids.push((await produto({ precoCentavos: 500 + 100 * sorteio(30), ...(tamanhos.length ? { tamanhos } : {}), ...(grupos.length ? { gruposAdicionais: grupos } : {}) })).id);
    }
    const cardapio = new Map((await cardapioDaUnidade(db, gerente.unidadeId, "loja")).map((i) => [i.id, i]));
    const doSite = new Map(
      (await comoSite<{ produto: string; preco_centavos: number; a_partir_de: boolean }>("SELECT produto, preco_centavos, a_partir_de FROM vitrine_preco WHERE pagina = 'produto'")).map((x) => [
        x.produto,
        { precoCentavos: Number(x.preco_centavos), aPartirDe: x.a_partir_de },
      ]),
    );
    for (const id of ids) expect(doSite.get(await slugDe(id)), `produto ${id}`).toEqual(precoDoCartao(cardapio.get(id)!));
    await mudarPrecoNoSite(db, gerente, { pagina: "produto", ligado: false });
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
