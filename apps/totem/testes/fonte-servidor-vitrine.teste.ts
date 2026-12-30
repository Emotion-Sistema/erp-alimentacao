import { describe, expect, it } from "vitest";
import { criarFonteDoServidor } from "../fonte/servidor";

/**
 * A fonte REAL e a vitrine (PR A3): as fotos (cardápio, descanso e as linhas do pedido), a cozinha cheia com "Demora mais
 * agora" e os atalhos do almoço vêm do campo `vitrine` do cardápio do servidor. Um servidor de antes (sem o campo) ou um campo
 * torto não quebra nada: sem foto, cozinha livre, sem atalho.
 */
const VERSAO = "0123456789abcdef";
const item = (id: number, nome: string, categoria: { id: number; nome: string; ordem: number }, situacao = "disponivel") => ({
  id,
  nome,
  categoria,
  precoCentavos: 3290,
  situacao,
  voltaAs: null,
  escolhas: null,
  alergenicos: { conferido: true, contem: [], tracos: [], opcionais: [] },
});
const almoco = { id: 4, nome: "Prato do dia", ordem: 1 };
const cardapio = (vitrine?: unknown) => ({
  loja: { aberta: true, texto: "Aberta", pagamento: true },
  itens: [item(10, "Strogonoff", almoco), item(11, "Executivo", almoco), item(12, "Peixe", almoco, "esgotado")],
  nomesDosAlergenicos: {},
  ...(vitrine === undefined ? {} : { vitrine }),
});
const VITRINE = {
  cozinhaCheia: true,
  demoraMais: [11],
  fotos: [
    { produtoId: 10, versao: VERSAO },
    { produtoId: 12, versao: VERSAO },
  ],
  atalhos: [{ titulo: "Strogonoff", subtitulo: "Prato do dia", produtoId: 10 }],
  descanso: [10],
};

function fonte(c: unknown) {
  return criarFonteDoServidor({
    buscar: async (url) => {
      const caminho = String(url);
      if (caminho.endsWith("/revisar"))
        return new Response(
          JSON.stringify({ itens: [{ indice: 0, produtoId: 10, nome: "Strogonoff", detalhe: [], quantidade: 1, totalCentavos: 3290, problema: null }, { indice: 1, produtoId: 11, nome: "Executivo", detalhe: [], quantidade: 1, totalCentavos: 3290, problema: null }], totalCentavos: 6580, unidades: 2, previsao: null, impedimentos: [], podePagar: true, conta: null }),
          { status: 200 },
        );
      return new Response(JSON.stringify(c), { status: 200 });
    },
  });
}

describe("fonte real: a vitrine do servidor", () => {
  it("as fotos pelo endereço da rota do totem com a versão; Demora mais agora só com a cozinha cheia; os atalhos do servidor", async () => {
    const f = fonte(cardapio(VITRINE));
    const c = await f.cardapio("almoco");
    const p = (id: number) => c.produtos.find((x) => x.id === id)!;
    expect(p(10).foto).toBe(`/api/totem/foto/10?v=${VERSAO}`);
    expect(p(11).foto).toBeNull();
    // O esgotado também mostra a foto (com o selo).
    expect(p(12).foto).toBe(`/api/totem/foto/12?v=${VERSAO}`);
    expect(p(11).demoraMais).toBe(true);
    expect(p(10).demoraMais).toBe(false);
    expect(c.atalhos).toEqual([{ titulo: "Strogonoff", subtitulo: "Prato do dia", produtoId: 10 }]);
    expect((await f.situacao()).cozinhaCheia).toBe(true);
    expect(await f.descanso("almoco")).toEqual({ titulo: "Almoço – Conheça nossos pratos do dia", fotos: [{ foto: `/api/totem/foto/10?v=${VERSAO}`, nome: "Strogonoff", precoCentavos: 3290, aPartirDe: false }] });
    // A linha do pedido com a foto do produto (a do cardápio que a tela já tem).
    const r = await f.revisar({ modo: "aqui", nome: "", talheres: false, mesa: null, itens: [{ produtoId: 10, quantidade: 1, opcoes: [], sem: [], observacao: "" }, { produtoId: 11, quantidade: 1, opcoes: [], sem: [], observacao: "" }] });
    expect(r.linhas.map((l) => l.foto)).toEqual([`/api/totem/foto/10?v=${VERSAO}`, null]);
  });

  it("cozinha livre: nenhum selo, mesmo com produto de preparo longo na lista", async () => {
    const f = fonte(cardapio({ ...VITRINE, cozinhaCheia: false }));
    expect((await f.cardapio("almoco")).produtos.every((x) => !x.demoraMais)).toBe(true);
    expect((await f.situacao()).cozinhaCheia).toBe(false);
  });

  it("servidor de antes (sem vitrine) ou campo torto: sem foto, cozinha livre, sem atalho, descanso sem foto", async () => {
    for (const v of [undefined, null, "x", { fotos: [{ produtoId: 10, versao: "../../segredo" }, { produtoId: -1, versao: VERSAO }], atalhos: [{ produtoId: "10", titulo: "x" }], cozinhaCheia: "sim", descanso: [10] }]) {
      const f = fonte(cardapio(v));
      const c = await f.cardapio("almoco");
      expect(c.produtos.every((x) => x.foto === null && !x.demoraMais)).toBe(true);
      expect(c.atalhos).toEqual([]);
      expect((await f.situacao()).cozinhaCheia).toBe(false);
      expect((await f.descanso("almoco")).fotos).toEqual([]);
    }
  });

  it("sem servidor: o descanso fica com o título e sem foto (H6)", async () => {
    const f = criarFonteDoServidor({ buscar: async () => new Response("{}", { status: 500 }) });
    expect(await f.descanso("noite")).toEqual({ titulo: "Noite – Conheça nossos hambúrgueres e porções", fotos: [] });
  });
});

describe("o preço do cartão (decisão 0080; revisão do PR 751)", () => {
  const comEscolhas = (id: number, escolhas: unknown, cartao?: unknown) => ({ ...item(id, `P${id}`, almoco), precoCentavos: 2000, escolhas, ...(cartao ? { cartao } : {}) });
  const tamanhos = { tamanhos: [{ id: 1, nome: "P", acrescimoCentavos: 0, esgotado: false }, { id: 2, nome: "G", acrescimoCentavos: 500, esgotado: false }], grupos: [], combo: null };
  const obrigatorio = { tamanhos: [], grupos: [{ id: 3, nome: "Molho", minimo: 1, maximo: 1, itens: [{ id: 4, nome: "M", precoCentavos: 300, maximoPorItem: 1, esgotado: false }] }], combo: null };
  it("o servidor manda o `cartao`: a tela mostra ele (e o preço base segue para a conta do produto)", async () => {
    const c = { ...cardapio(), itens: [comEscolhas(20, obrigatorio, { precoCentavos: 2300, aPartirDe: true })] };
    const p = (await fonte(c).cardapio("almoco")).produtos[0]!;
    expect(p).toMatchObject({ precoCentavos: 2000, precoNoCartaoCentavos: 2300, aPartirDe: true });
  });
  it("L2: um servidor de antes, sem o `cartao`: o preço base, com 'a partir de' para tamanho e combo, como antes", async () => {
    const c = { ...cardapio(), itens: [comEscolhas(21, tamanhos), comEscolhas(22, null)] };
    const [comTamanho, simples] = (await fonte(c).cardapio("almoco")).produtos;
    expect(comTamanho).toMatchObject({ precoNoCartaoCentavos: 2000, aPartirDe: true });
    expect(simples).toMatchObject({ precoNoCartaoCentavos: 2000, aPartirDe: false });
  });
});

