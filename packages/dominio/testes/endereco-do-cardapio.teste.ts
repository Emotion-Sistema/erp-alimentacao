/**
 * A regra do endereço do cardápio no painel (REGRA_DO_ENDERECO_DO_CARDAPIO): a mesma forma que o site_slug gera (migração
 * 0052) e o "--2" de quem perdeu uma colisão (migração 0172). Falha se a regra antiga, sem "--", voltar: uma categoria
 * com "--2" no endereço deixaria de poder ser escolhida no painel. Sem banco.
 */
import { describe, expect, it } from "vitest";
import { REGRA_DO_ENDERECO_DO_CARDAPIO as regra } from "../src/site-cms-comum";

describe("endereço do cardápio no painel", () => {
  it("aceita o endereço limpo, o com número e o com --2 da colisão", () => {
    for (const e of ["lanches", "pao-de-queijo", "xas-2", "xas-2--2", "bebidas-m172-2--2", "a1"]) expect(e, e).toMatch(regra);
  });

  it("recusa o que o site_slug nunca gera", () => {
    for (const e of ["", "-a", "a-", "a--", "a---b", "A", "a b", "a_b", "pão", "a/b", "--2"]) expect(e, e).not.toMatch(regra);
  });
});
