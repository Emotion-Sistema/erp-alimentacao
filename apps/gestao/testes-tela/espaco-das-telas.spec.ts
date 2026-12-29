import { expect, test, type Page } from "@playwright/test";
import { itensVisiveis, APLICATIVOS } from "../../../packages/dominio/src/aplicativos";
import { menuAgrupadoDoCargo } from "../../../packages/dominio/src/menu-da-gestao";
import { entrar } from "./ajudas";

/**
 * O espaço entre os blocos é o da lista padrão, 12 px, em todas as telas, e é o mesmo por qualquer caminho de abertura
 * (faxina, item 59; decisão do responsável). Antes, 26 telas mudavam conforme o caminho: abertas direto (favorito, F5) tinham um
 * espaço, abertas pelo menu depois de outra tela tinham outro, porque o estilo de uma ficava carregado na seguinte.
 * O programador vê todas as telas: cada uma é medida aberta direto e, depois, chegando pelo menu com o estilo de todas
 * as outras já carregado.
 */
const TELAS = [
  ...new Set([
    ...menuAgrupadoDoCargo("programador").flatMap((g) => g.itens.map((i) => i.caminho)),
    ...APLICATIVOS.flatMap((a) => itensVisiveis(a, "programador").map((i) => i.caminho)),
    "/cadastros/importar",
    "/site/inicio",
    "/minha-conta",
    "/minha-conta/loja-online",
  ]),
  // "/gestao" é endereço antigo: leva para a tela Hoje.
].filter((c) => c !== "/gestao");

/** O bloco de fora de cada tela: a grade que separa os blocos. Configurações e Novo pedido têm colunas próprias. */
const DE_FORA = ".hor-tela, .lp-tela, .cx-tela, .prod, .cfg__conteudo, .np-cardapio";
/** O que mudava conforme o caminho. */
const ESTILOS = ["display", "row-gap", "margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-left", "max-width", "text-align", "color", "border-top-left-radius", "flex-wrap"];

async function medir(page: Page) {
  await expect(page.locator(DE_FORA).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  return page.evaluate(
    ([deFora, estilos]) => {
      const ler = (e: Element) => estilos!.map((p) => `${p}: ${getComputedStyle(e).getPropertyValue(p)}`).join("; ");
      const fora = document.querySelector(deFora as string)!;
      // A primeira peça de cada tipo dentro da tela: a frase, o aviso de vazio, a seção, as abas e o rodapé do editor.
      const pecas = [".hor-tela__intro", ".hor-vazio", ".hor-secao", ".hor-abas", ".hor-abas__painel", ".cms-ed__rodape"];
      return { espaco: getComputedStyle(fora).rowGap, fora: ler(fora), ...Object.fromEntries(pecas.map((p) => [p, fora.querySelector(p)]).filter(([, e]) => e).map(([p, e]) => [p, ler(e as Element)])) };
    },
    [DE_FORA, ESTILOS] as const,
  );
}

for (const [aparelho, width, height] of [["celular", 390, 844], ["computador", 1440, 900]] as const) {
  test(`12 px em toda tela (${aparelho})`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height });
    await entrar(page, "programador", true);

    const direto = new Map<string, Awaited<ReturnType<typeof medir>>>();
    for (const c of TELAS) {
      await page.goto(c);
      direto.set(c, await medir(page));
    }
    expect([...direto].filter(([, m]) => m.espaco !== "12px").map(([c, m]) => `${c}: ${m.espaco}`)).toEqual([]);

    // O caminho muda os dois tamanhos do mesmo jeito (é o arquivo carregado): no celular basta a medida acima.
    if (aparelho === "celular") return;
    // Uma sessão nova para as duas voltas pelo menu: as três voltas juntas fazem cerca de 1.190 pedidos à API (contados em
    // 29/12/2026, com ~80 telas), e no CI elas cabem em pouco mais de um minuto, no limite do fusível de 1.200 por sessão por
    // minuto (limites.ts). Passando do fusível, a tela recebe "Muitos pedidos seguidos" e a medida falha (PR 730). O limite é
    // de produção e fica como está; o teste é que não pode depender de caber nele.
    await entrar(page, "programador", true);
    // Na mesma aba, sem recarregar: a primeira volta carrega o estilo de cada tela; a segunda mede com tudo carregado.
    const ir = async (c: string) => {
      await page.evaluate((x) => (window as unknown as { next: { router: { push(u: string): void } } }).next.router.push(x), c);
      await page.waitForURL((u) => u.pathname === c);
    };
    for (const c of TELAS) await ir(c);
    for (const c of TELAS) {
      await ir(c);
      // A espera é da tela nova terminar de montar (não de tempo): a medida tem de chegar à de quando abriu direto.
      await expect.poll(() => medir(page), { message: `${c}: aberta pelo menu é igual a aberta direto` }).toEqual(direto.get(c));
    }
  });
}
