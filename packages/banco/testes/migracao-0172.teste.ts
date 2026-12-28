/**
 * Migração 0172 (endereço único no cardápio do site; pendência da revisão do PR 394), com o executor de verdade, num banco
 * só deste arquivo, apagado no fim. Antes: "Xås" (segundo "xas", vira "xas-2") e "Xas 2" (limpo "xas-2") têm o mesmo
 * endereço, e a vitrine_foto devolve duas fotos para ele. Depois da ida: todo endereço é único, só o mais novo de cada
 * colisão muda (ganha "--2"), todos os outros ficam iguais, e cada endereço tem só a foto do seu produto. Volta (a colisão
 * de antes) e ida de novo. Produtos e categorias. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { REGRA_DO_ENDERECO_DO_CARDAPIO } from "../../dominio/src/site-cms-comum";
import { bancoDaMigracao } from "./apoio";

const { q, ida, volta } = bancoDaMigracao("0172");

type Linha = { id: number; slug: string };
const produtos = async (ids: number[]) => q<Linha>("SELECT id, slug FROM site_produto_publico WHERE id = ANY($1) ORDER BY id", [ids]);
const categorias = async (ids: number[]) => q<Linha>("SELECT id, slug FROM site_categoria_publica WHERE id = ANY($1) ORDER BY id", [ids]);
const repetidos = async (visao: string) =>
  (await q<{ n: string }>(`SELECT count(*) AS n FROM (SELECT slug FROM ${visao} GROUP BY slug HAVING count(*) > 1) x`))[0]!.n;
/** As fotos que o site lê pelo endereço (vitrine_foto), com a versão de cada uma. */
const fotos = async () => q<{ produto: string; v: string }>(`SELECT produto, left(sha256, 16) AS v FROM vitrine_foto ORDER BY produto COLLATE "C", v`);

describe("migração 0172: endereço único no cardápio do site; ida, volta e ida", () => {
  it("só o mais novo de cada colisão muda de endereço; os outros ficam iguais; cada endereço com a foto do seu produto", { timeout: 120_000 }, async () => {
    const [u] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m172', 'Pessoa M172', 'x') RETURNING id");
    const categoria = async (nome: string) => (await q<{ id: number }>("INSERT INTO categoria (nome) VALUES ($1) RETURNING id", [nome]))[0]!.id;
    const produto = async (nome: string, cat: number) =>
      (await q<{ id: number }>("INSERT INTO produto (nome, categoria_id, preco_centavos) VALUES ($1, $2, 1000) RETURNING id", [nome, cat]))[0]!.id;
    const sha = (n: number) => String(n).repeat(64).slice(0, 64);
    const foto = (p: number, s: string) =>
      q("INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, enviada_por) VALUES ($1, '\\x52494646', 400, 300, $2, $3)", [p, s, u!.id]);

    // Os nomes repetidos são barrados (nome_de_unidade, migração 0006), mas ela não troca "å" nem "ý" e o site_slug troca:
    // só por aí dois nomes aceitos dão o mesmo endereço.
    // Categorias: "Bebidas M172" (limpo), "Bebidås M172" (segunda, "-2") e "Bebidas M172 2" (limpo, o mesmo "-2").
    const cat1 = await categoria("Bebidas M172");
    const cat2 = await categoria("Bebidås M172");
    const cat3 = await categoria("Bebidas M172 2");
    const cat4 = await categoria("Lanches M172");
    // Produtos: o caso da revisão do PR 394 e uma colisão no "-3", com o limpo cadastrado ANTES do repetido.
    const xas = await produto("Xas M172", cat4);
    const xasAcento = await produto("Xås M172", cat4); // "xas-m172-2"
    const xas2 = await produto("Xas M172 2", cat4); // limpo "xas-m172-2", mais novo: é ele que muda
    const aa3 = await produto("Aa M172 3", cat4); // limpo "aa-m172-3", mais antigo: fica
    const aa = await produto("Aa M172", cat4); // "aa-m172"
    const aaAnel = await produto("Åa M172", cat4); // "aa-m172-2"
    const aaAneis = await produto("ÅÅ M172", cat4); // "aa-m172-3" (terceiro "aa"), mais novo: é ele que muda
    const outro = await produto("Pão de queijo M172", cat4);
    const b1 = await produto("Suco M172", cat1);
    const b2 = await produto("Chá M172", cat2);
    const b3 = await produto("Café M172", cat3);
    const todos = [xas, xasAcento, xas2, aa3, aa, aaAnel, aaAneis, outro, b1, b2, b3];
    for (const [i, p] of [xas, xasAcento, xas2, aa3, aaAneis].entries()) await foto(p, sha(i + 1));
    const cats = [cat1, cat2, cat3, cat4];

    // Antes: os endereços colidem e o endereço repetido devolve duas fotos.
    const prodAntes = await produtos(todos);
    const catAntes = await categorias(cats);
    const de = (l: Linha[], id: number) => l.find((x) => x.id === id)!.slug;
    expect(de(prodAntes, xasAcento)).toBe("xas-m172-2");
    expect(de(prodAntes, xas2)).toBe("xas-m172-2");
    expect(de(prodAntes, aa3)).toBe("aa-m172-3");
    expect(de(prodAntes, aaAneis)).toBe("aa-m172-3");
    expect(de(catAntes, cat2)).toBe(de(catAntes, cat3));
    expect((await fotos()).filter((f) => f.produto === "xas-m172-2")).toHaveLength(2);

    await ida();
    const prodDepois = await produtos(todos);
    const catDepois = await categorias(cats);
    // Só os mais novos das colisões mudam; todos os outros endereços ficam como estavam.
    const mudou = (antes: Linha[], depois: Linha[]) => depois.filter((d) => de(antes, d.id) !== d.slug).map((d) => [d.id, d.slug]);
    expect(mudou(prodAntes, prodDepois)).toEqual([
      [xas2, "xas-m172-2--2"],
      [aaAneis, "aa-m172-3--2"],
    ]);
    expect(mudou(catAntes, catDepois)).toEqual([[cat3, "bebidas-m172-2--2"]]);
    expect(await repetidos("site_produto_publico")).toBe("0");
    expect(await repetidos("site_categoria_publica")).toBe("0");
    expect(await repetidos("vitrine_produto")).toBe("0");
    expect(await repetidos("vitrine_categoria")).toBe("0");
    // O endereço segue a regra do painel (só letras, números e "-" ou "--"): a regra de verdade, importada, não uma cópia.
    for (const l of [...prodDepois, ...catDepois]) expect(l.slug).toMatch(REGRA_DO_ENDERECO_DO_CARDAPIO);
    // Cada endereço com a foto do seu produto, uma só.
    expect(await fotos()).toEqual([
      { produto: "aa-m172-3", v: sha(4).slice(0, 16) },
      { produto: "aa-m172-3--2", v: sha(5).slice(0, 16) },
      { produto: "xas-m172", v: sha(1).slice(0, 16) },
      { produto: "xas-m172-2", v: sha(2).slice(0, 16) },
      { produto: "xas-m172-2--2", v: sha(3).slice(0, 16) },
    ]);
    // A página do produto acha a categoria pelo endereço novo.
    const pagina = await q<{ categoria: string }>("SELECT categoria FROM vitrine_produto WHERE slug = 'cafe-m172'");
    expect(pagina).toEqual([{ categoria: "bebidas-m172-2--2" }]);

    await volta();
    expect(await produtos(todos)).toEqual(prodAntes);
    expect(await categorias(cats)).toEqual(catAntes);

    await ida();
    expect(await produtos(todos)).toEqual(prodDepois);
    expect(await categorias(cats)).toEqual(catDepois);
  });
});
