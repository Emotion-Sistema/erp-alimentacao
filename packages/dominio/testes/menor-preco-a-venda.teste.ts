import { describe, expect, it } from "vitest";
import { menorPrecoAVenda, precoDoCartao, type EscolhasDoCardapio, type ItemDoCardapio } from "../src/cardapio-comum";
import { precoParaOPendrive } from "../src/pendrive";
import { obrigatoriasMaisBaratas } from "../src/produtos-comum";

/**
 * O menor preço à venda (`menorPrecoAVenda`) e o preço do cartão (`precoDoCartao`): a conta única dos cartões da loja online, da
 * mesa e do totem, e do vídeo do pendrive das TVs (decisões 0021 e 0080). Sem banco: a conta é pura. O vídeo do pendrive tem de dar
 * EXATAMENTE o que dava antes: comparado com uma cópia congelada da conta de antes, em muitos itens gerados.
 */
const escolhas = (e: Partial<EscolhasDoCardapio>): EscolhasDoCardapio => ({ tamanhos: [], grupos: [], combo: null, ...e });
const grupo = (minimo: number, itens: [number, boolean, number?][]) => ({
  id: 1,
  nome: "G",
  minimo,
  maximo: 5,
  itens: itens.map(([precoCentavos, esgotado, maximoPorItem], i) => ({ id: i + 1, nome: `I${i}`, precoCentavos, maximoPorItem: maximoPorItem ?? 1, esgotado })),
});
const t = (acrescimoCentavos: number, esgotado: boolean, id: number) => ({ id, nome: `T${id}`, acrescimoCentavos, esgotado });
const o = (acrescimoCentavos: number, vendavel: boolean, id: number) => ({ id, nome: `O${id}`, acrescimoCentavos, vendavel });

/** A conta do vídeo do pendrive COMO ERA antes deste PR (`precoParaOPendrive` em pendrive.ts, PR 720), congelada para comparar. */
function contaDeAntesDoPendrive(i: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">): { precoCentavos: number; aPartirDe: boolean } | null {
  const e = i.escolhas;
  if (!e) return { precoCentavos: i.precoCentavos, aPartirDe: false };
  let preco = i.precoCentavos;
  let aPartirDe = false;
  if (e.tamanhos.length) {
    const valem = e.tamanhos.filter((x) => !x.esgotado).map((x) => x.acrescimoCentavos);
    if (!valem.length) return null;
    preco += Math.min(...valem);
    if (new Set(valem).size > 1) aPartirDe = true;
  }
  for (const parte of e.combo ?? []) {
    const valem = parte.opcoes.filter((x) => x.vendavel).map((x) => x.acrescimoCentavos);
    if (!valem.length) return null;
    preco += Math.min(...valem);
    if (new Set(valem).size > 1) aPartirDe = true;
  }
  const obrigatorios = e.grupos.filter((g) => g.minimo > 0);
  if (obrigatorios.length) {
    const r = obrigatoriasMaisBaratas(
      obrigatorios.map((g) => ({ minimo: g.minimo, itens: g.itens.filter((x) => !x.esgotado) })),
      (x) => x.precoCentavos,
    );
    if (!r.completo) return null;
    preco += r.totalCentavos;
    aPartirDe = true;
  }
  return { precoCentavos: preco, aPartirDe };
}

/** Gerador repetível (sempre os mesmos itens): tamanhos, combos e grupos (opcionais e obrigatórios) com esgotados de vez em quando. */
function itensGerados(n: number): Pick<ItemDoCardapio, "precoCentavos" | "escolhas">[] {
  let semente = 20261230;
  const sorteio = (max: number) => {
    semente = (semente * 1103515245 + 12345) % 2147483648;
    return semente % max;
  };
  const lista: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">[] = [];
  for (let k = 0; k < n; k++) {
    if (sorteio(6) === 0) {
      lista.push({ precoCentavos: sorteio(5000), escolhas: null });
      continue;
    }
    const tamanhos = Array.from({ length: sorteio(4) }, (_, i) => t(sorteio(4) * 250, sorteio(5) === 0, i + 1));
    const combo = sorteio(3) === 0 ? Array.from({ length: 1 + sorteio(2) }, (_, p) => ({ id: p + 1, nome: `P${p}`, opcoes: Array.from({ length: 1 + sorteio(3) }, (_, i) => o(sorteio(3) * 150, sorteio(5) !== 0, i + 1)) })) : null;
    const grupos = Array.from({ length: sorteio(3) }, (_, g) => ({
      ...grupo(sorteio(3), Array.from({ length: 1 + sorteio(4) }, () => [sorteio(6) * 100, sorteio(6) === 0, 1 + sorteio(2)] as [number, boolean, number])),
      id: g + 1,
    }));
    lista.push({ precoCentavos: 500 + sorteio(4000), escolhas: escolhas({ tamanhos, combo, grupos }) });
  }
  return lista;
}

describe("menorPrecoAVenda: o menor preço que a loja cobra agora", () => {
  it("escolha obrigatória: soma a mais barata que não esgotou e diz 'a partir de'; opcional não muda o preço", () => {
    expect(menorPrecoAVenda({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(1, [[800, false], [1200, false]])] }) })).toEqual({ precoCentavos: 2800, aPartirDe: true });
    expect(menorPrecoAVenda({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(1, [[500, true], [800, false]])] }) })).toEqual({ precoCentavos: 2800, aPartirDe: true });
    // Obrigatória grátis (o ponto da carne): o preço é o mesmo, mas é "a partir de" (há escolha a fazer).
    expect(menorPrecoAVenda({ precoCentavos: 2500, escolhas: escolhas({ grupos: [grupo(1, [[0, false], [0, false]])] }) })).toEqual({ precoCentavos: 2500, aPartirDe: true });
    expect(menorPrecoAVenda({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(0, [[300, false]])] }) })).toEqual({ precoCentavos: 2000, aPartirDe: false });
  });
  it("tamanho e combo: o mais barato à venda; 'a partir de' só quando o preço muda", () => {
    expect(menorPrecoAVenda({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(0, false, 1), t(1500, false, 2)] }) })).toEqual({ precoCentavos: 1000, aPartirDe: true });
    expect(menorPrecoAVenda({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(0, true, 1), t(300, false, 2)] }) })).toEqual({ precoCentavos: 1300, aPartirDe: false });
    expect(menorPrecoAVenda({ precoCentavos: 3000, escolhas: escolhas({ combo: [{ id: 1, nome: "Bebida", opcoes: [o(0, false, 1), o(400, true, 2)] }] }) })).toEqual({ precoCentavos: 3400, aPartirDe: false });
  });
  it("nada que dê para vender agora: nulo", () => {
    expect(menorPrecoAVenda({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(1, [[500, true], [800, true]])] }) })).toBeNull();
    expect(menorPrecoAVenda({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(0, true, 1)] }) })).toBeNull();
  });
  it("o vídeo do pendrive dá EXATAMENTE o que dava antes, em 2.000 itens gerados (e é a mesma conta dos cartões)", () => {
    const itens = itensGerados(2000);
    // O gerador cobre os caminhos: nulo, sem escolhas, obrigatória e "a partir de".
    expect(itens.some((i) => contaDeAntesDoPendrive(i) === null)).toBe(true);
    expect(itens.some((i) => i.escolhas === null)).toBe(true);
    expect(itens.some((i) => i.escolhas?.grupos.some((g) => g.minimo > 0) && contaDeAntesDoPendrive(i) !== null)).toBe(true);
    for (const i of itens) {
      expect(precoParaOPendrive(i)).toEqual(contaDeAntesDoPendrive(i));
      expect(menorPrecoAVenda(i)).toEqual(contaDeAntesDoPendrive(i));
    }
  });
});

describe("precoDoCartao: o preço que o cartão mostra", () => {
  it("com escolha à venda: o menor preço à venda", () => {
    expect(precoDoCartao({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(1, [[800, false], [1200, false]])] }) })).toEqual({ precoCentavos: 2800, aPartirDe: true });
    expect(precoDoCartao({ precoCentavos: 1500, escolhas: null })).toEqual({ precoCentavos: 1500, aPartirDe: false });
  });
  it("sem escolha à venda (hipótese do coordenador): o preço base, com 'a partir de' quando há escolha a fazer", () => {
    expect(precoDoCartao({ precoCentavos: 2000, escolhas: escolhas({ grupos: [grupo(1, [[500, true], [800, true]])] }) })).toEqual({ precoCentavos: 2000, aPartirDe: true });
    expect(precoDoCartao({ precoCentavos: 1000, escolhas: escolhas({ tamanhos: [t(0, true, 1)] }) })).toEqual({ precoCentavos: 1000, aPartirDe: true });
    expect(precoDoCartao({ precoCentavos: 3000, escolhas: escolhas({ combo: [{ id: 1, nome: "Bebida", opcoes: [o(0, false, 1)] }] }) })).toEqual({ precoCentavos: 3000, aPartirDe: true });
  });
});

describe("precoDoCartao nas telas do público: cada adicional é uma caixa de marcar (uma vez só; B1 da revisão do PR 751)", () => {
  it("mínimo 2 com um adicional que entra até 2 vezes no balcão: o cartão soma os 2 mais baratos diferentes; o pendrive repete", () => {
    const item = { precoCentavos: 0, escolhas: escolhas({ grupos: [grupo(2, [[1100, false, 2], [1500, false], [1800, false]])] }) };
    expect(precoDoCartao(item)).toEqual({ precoCentavos: 2600, aPartirDe: true });
    expect(precoParaOPendrive(item)).toEqual({ precoCentavos: 2200, aPartirDe: true });
  });

  /**
   * O menor preço que a tela do público deixa montar, por força bruta: um tamanho à venda, uma opção à venda em cada parte do combo
   * e, em cada grupo, um conjunto de adicionais à venda (cada um uma vez) entre o mínimo e o máximo. Nulo: não dá para montar.
   */
  function minimoPelaTela(i: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">): number | null {
    const e = i.escolhas;
    if (!e) return i.precoCentavos;
    let total = i.precoCentavos;
    if (e.tamanhos.length) {
      const v = e.tamanhos.filter((x) => !x.esgotado).map((x) => x.acrescimoCentavos);
      if (!v.length) return null;
      total += Math.min(...v);
    }
    for (const parte of e.combo ?? []) {
      const v = parte.opcoes.filter((x) => x.vendavel).map((x) => x.acrescimoCentavos);
      if (!v.length) return null;
      total += Math.min(...v);
    }
    for (const g of e.grupos) {
      const itens = g.itens.filter((x) => !x.esgotado);
      let melhor: number | null = null;
      for (let mascara = 0; mascara < 1 << itens.length; mascara++) {
        const escolhidos = itens.filter((_, k) => mascara & (1 << k));
        if (escolhidos.length < g.minimo || escolhidos.length > g.maximo) continue;
        const soma = escolhidos.reduce((x, y) => x + y.precoCentavos, 0);
        if (melhor === null || soma < melhor) melhor = soma;
      }
      if (melhor === null) return null;
      total += melhor;
    }
    return total;
  }

  it("em 4.000 produtos sorteados, o cartão é o mínimo que a tela deixa montar (ou o preço base, quando não dá para montar)", () => {
    let semente = 751;
    // Os bits de cima do gerador (os de baixo repetem em ciclos curtos).
    const sorteio = (max: number) => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return Math.floor(semente / 65536) % max;
    };
    let repeticaoMudaria = 0;
    let naoDaParaMontar = 0;
    for (let k = 0; k < 4000; k++) {
      const tamanhos = Array.from({ length: sorteio(3) }, (_, n) => t(sorteio(4) * 250, sorteio(6) === 0, n + 1));
      const combo = sorteio(4) === 0 ? [{ id: 1, nome: "P", opcoes: Array.from({ length: 1 + sorteio(3) }, (_, n) => o(sorteio(3) * 150, sorteio(6) !== 0, n + 1)) }] : null;
      const grupos = Array.from({ length: sorteio(3) }, (_, g) => {
        const minimo = sorteio(4);
        const itens = Array.from({ length: 1 + sorteio(5) }, () => [100 * (1 + sorteio(20)), sorteio(7) === 0, 1 + sorteio(3)] as [number, boolean, number]);
        return { ...grupo(minimo, itens), id: g + 1, maximo: Math.max(minimo, 1 + sorteio(4)) };
      });
      const item = { precoCentavos: 500 + sorteio(3000), escolhas: escolhas({ tamanhos, combo, grupos }) };
      const tela = minimoPelaTela(item);
      const cartao = precoDoCartao(item);
      if (tela === null) {
        naoDaParaMontar++;
        expect(cartao.precoCentavos, `item ${k}`).toBe(item.precoCentavos);
        expect(cartao.aPartirDe, `item ${k}`).toBe(true);
      } else expect(cartao.precoCentavos, `item ${k}`).toBe(tela);
      if (tela !== null && precoParaOPendrive(item)?.precoCentavos !== tela) repeticaoMudaria++;
    }
    // O sorteio pega os casos que importam: repetir no balcão daria outro preço, e às vezes não dá para montar.
    expect(repeticaoMudaria).toBeGreaterThan(50);
    expect(naoDaParaMontar).toBeGreaterThan(50);
  });
});

