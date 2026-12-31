import { execFileSync } from "node:child_process";
import { expect, type Locator, type Page } from "@playwright/test";
import { Secret, TOTP } from "otpauth";
import { APLICATIVOS } from "../../../packages/dominio/src/aplicativos";
import { BANCO } from "./playwright.config";

export const SENHA = "senha-de-teste-123";

/** Só no teste: executa SQL no banco de teste de tela. */
export function sql(comando: string): void {
  execFileSync("psql", [BANCO, "-v", "ON_ERROR_STOP=1", "-c", comando], {
    stdio: "pipe",
  });
}

/** Só no teste: um valor lido do banco de teste de tela (primeira coluna da primeira linha). */
export function consultar(comando: string): string {
  return execFileSync("psql", [BANCO, "-v", "ON_ERROR_STOP=1", "-At", "-c", comando], { stdio: "pipe" }).toString().trim().split("\n")[0] ?? "";
}

/** Login da semente: o cargo com "_" trocado por ".". */
export const loginDoCargo = (cargo: string) => cargo.replace("_", ".");

export function zerarSegundoFator(login: string) {
  sql(
    `UPDATE usuario SET totp_segredo = NULL, totp_pendente = NULL, totp_ultimo_passo = NULL WHERE login = '${login}'`,
  );
}

/** Caminhos onde a pessoa pode cair ao entrar: o lançador ("/") ou a tela do seu único aplicativo. */
const PAGINAS_INICIAIS = new Set([
  "/",
  ...APLICATIVOS.flatMap((a) => a.itens.map((i) => i.caminho)),
]);

/**
 * Espera a pessoa chegar ao início: o lançador, ou a tela do aplicativo se o cargo tem só um. Confere o endereço até ele
 * chegar (`toHaveURL`), e não pela navegação (`waitForURL`): uma navegação do meio do caminho interrompida pelo navegador
 * (net::ERR_ABORTED, visto uma vez com a máquina cheia; PR 784) não derruba o teste se a pessoa chegou ao início.
 */
export async function aguardarInicio(page: Page) {
  await expect(page).toHaveURL((u) => PAGINAS_INICIAIS.has(u.pathname));
  await expect(page.getByTestId("cargo-ativo")).toBeVisible();
}

/**
 * Trocar cargo, tela cheia, minha conta e sair ficam na conta: gaveta no celular, janela pequena no
 * computador (decisão 0028). Abre quando o botão da conta está à vista.
 */
export async function abrirConta(page: Page) {
  const botao = page.getByRole("button", { name: /^Conta de / });
  if (await botao.isVisible()) {
    await botao.click();
    await expect(page.locator("#casca-conta")).toBeVisible();
  }
}

/**
 * Nomes de tudo que o menu oferece. No computador, o trilho de ícones (decisão 0028). No celular (18/11/2026), a barra
 * de baixo mais a gaveta "Mais" (abre, lê e fecha); no lançador do celular não há barra: valem as
 * linhas dos aplicativos. A ordem da barra pode ser outra (as mais usadas primeiro).
 */
export async function nomesDoMenu(page: Page): Promise<string[]> {
  if ((await page.locator(".menu-g").count()) > 0) return itensDoMenuAgrupado(page);
  const nav = page.getByRole("navigation", { name: "Menu" });
  if ((await nav.count()) === 0)
    return page.locator(".inicio-app__nome").allTextContents();
  // Na barra, o nome curto aparece e o nome inteiro fica no aria-label.
  const nomes = await nav
    .getByRole("link")
    .evaluateAll((els) =>
      els.map((e) =>
        (e.getAttribute("aria-label") ?? e.textContent ?? "").trim(),
      ),
    );
  const mais = page.locator('button[popovertarget="barra-mais"]');
  if (await mais.isVisible()) {
    await mais.click();
    await expect(page.locator("#barra-mais")).toBeVisible();
    nomes.push(
      ...(
        await page.locator("#barra-mais .barra__mais-item").allTextContents()
      ).map((t) => t.trim()),
    );
    await page.keyboard.press("Escape");
    await expect(page.locator("#barra-mais")).toBeHidden();
  }
  return nomes;
}

/**
 * Menu agrupado (decisão 0042): os nomes de todos os itens dos grupos, na ordem, abertos ou não (sem os
 * Favoritos nem os Visitados, que repetem itens). No computador lê o menu lateral; no celular, o "Mais".
 */
export async function itensDoMenuAgrupado(page: Page): Promise<string[]> {
  const lado = page.locator(".menu-g__lado");
  const onde = (await lado.isVisible()) ? lado : page.locator("#menu-mais");
  return onde
    .locator(".menu-g__lista--grupo .menu-g__link")
    .evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
}

/** Menu agrupado: os nomes dos grupos, na ordem. */
export async function gruposDoMenuAgrupado(page: Page): Promise<string[]> {
  const lado = page.locator(".menu-g__lado");
  const onde = (await lado.isVisible()) ? lado : page.locator("#menu-mais");
  return onde.locator(".menu-g__cabeca").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
}

/**
 * Logins da semente que sempre pedem o segundo fator e que os testes usam sem o `true` (o financeiro e o contador passaram a
 * exigir em 26/12/2026, decisão 0041, item 9): configuram o segundo fator ao entrar, como a pessoa faria.
 */
const SEMPRE_COM_SEGUNDO_FATOR = new Set(["financeiro", "contador"]);

/** Entra pela tela. Dono e administrador (e financeiro e contador) também configuram o segundo fator, como uma pessoa faria. */
export async function entrar(
  page: Page,
  login: string,
  comSegundoFator = SEMPRE_COM_SEGUNDO_FATOR.has(login),
) {
  if (comSegundoFator) zerarSegundoFator(login);
  await page.goto("/entrar");
  // Só toca em Entrar com o JavaScript carregado: antes, o navegador manda o formulário pelo jeito dele (`/entrar?sem-js=1`),
  // nada entra e a página pede para entrar de novo (o teste ficaria esperando o início).
  await expect(page.locator('form[data-js="pronto"]')).toBeAttached();
  await page.getByLabel("Usuário").fill(login);
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  if (comSegundoFator) {
    await page.waitForURL("**/segundo-fator");
    const segredo = (await page
      .getByTestId("segredo-2fa")
      .textContent())!.trim();
    await expect(page.locator(".qr svg")).toBeVisible();
    const codigo = TOTP.generate({ secret: Secret.fromBase32(segredo) });
    await expect(page.locator('form[data-js="pronto"]')).toBeAttached();
    await page.getByLabel("Código do aplicativo autenticador").fill(codigo);
    await page.getByRole("button", { name: "Confirmar" }).click();
  }
  await aguardarInicio(page);
}

/**
 * Aviso de erro ou sucesso da página (role="alert"). Deixa de fora o anunciador de troca de
 * página do Next (`#__next-route-announcer__`), que também é role="alert" e aparece depois de
 * uma navegação: sem isso, `getByRole("alert")` acha dois e o teste falha por acaso.
 */
export const avisoNaTela = (page: Page) =>
  page.locator('[role="alert"]:not(#__next-route-announcer__)');

/**
 * A janela (dialog) abre no lugar certo (o responsável viu deslocada em 17/11/2026). No visual Balcão
 * (decisão 0028) ela é uma gaveta: encostada na direita, da altura da tela inteira. O nome ficou o
 * mesmo para não mexer em todos os testes.
 */
export async function janelaNoCentro(page: Page, janela: Locator) {
  const tela = page.viewportSize()!;
  // Gaveta da lista padrão no celular (decisão 0042, parte 4): folha que sobe de baixo, da largura da tela,
  // encostada embaixo (não chega ao alto: a alça e um pedaço da tela ficam à vista).
  const folhaDeBaixo = tela.width <= 640 && (await janela.evaluate((d) => d.classList.contains("lp-gaveta")));
  // Espera a animação de entrada terminar (ela desliza alguns pixels).
  await expect
    .poll(
      async () => {
        const c = (await janela.boundingBox())!;
        const direita = Math.abs(tela.width - (c.x + c.width));
        if (folhaDeBaixo) return Math.max(direita, Math.abs(c.x), Math.abs(tela.height - (c.y + c.height)));
        const alto = Math.abs(c.y);
        const altura = Math.abs(tela.height - c.height);
        return Math.max(direita, alto, altura);
      },
      { message: folhaDeBaixo ? "gaveta no celular: folha de baixo, da largura da tela" : "janela em gaveta, encostada na direita e da altura da tela" },
    )
    .toBeLessThanOrEqual(2);
}
/** Nome novo e certo para a mesma conferência (a janela agora é gaveta). */
export const janelaEmGaveta = janelaNoCentro;

/** Garante que a página não ficou mais larga do que a tela. */
export async function semEstouroDeLargura(page: Page) {
  const { rolagem, largura } = await page.evaluate(() => ({
    rolagem: document.documentElement.scrollWidth,
    largura: document.documentElement.clientWidth,
  }));
  expect(
    rolagem,
    `largura da página ${rolagem} maior que a tela ${largura}`,
  ).toBeLessThanOrEqual(largura);
}

/**
 * Tela de Ingredientes: abre a janela "Adicionar ingrediente" (botão no topo da lista) na aba pedida.
 * Rápido = catálogo pronto e lista colada; Comum = um ingrediente por vez.
 */
export async function abrirAdicionar(page: Page, aba: "Rápido" | "Comum") {
  // A lista padrão (decisão 0042, parte 11a): tabela no computador, cartões no celular, com o mesmo id.
  await expect(page.locator("#lista-ingredientes")).toBeVisible();
  await page
    .getByRole("button", { name: "Adicionar ingrediente", exact: true })
    .click();
  const janela = page.getByRole("dialog", { name: "Adicionar ingrediente" });
  await expect(janela).toBeVisible();
  await janelaNoCentro(page, janela);
  const guia = janela.getByRole("tab", { name: aba, exact: true });
  await guia.click();
  await expect(guia).toHaveAttribute("aria-selected", "true");
  return janela;
}

/** Nada dentro da janela aberta passa da largura dela (a rolagem é só para baixo) e a janela cabe na tela. */
export async function janelaSemEstouro(page: Page) {
  const r = await page.locator("dialog.janela[open]").evaluate((d) => {
    const corpo = d.querySelector<HTMLElement>(".janela__corpo")!;
    const cabeca = d.querySelector<HTMLElement>(".janela__cabeca")!;
    // Para a mensagem de erro: o elemento que passa da borda direita do corpo.
    const limite = corpo.getBoundingClientRect().right;
    const culpado = Array.from(corpo.querySelectorAll<HTMLElement>("*")).find(
      (e) =>
        e.getClientRects().length &&
        e.getBoundingClientRect().right > limite + 0.5,
    );
    return {
      culpado: culpado
        ? `${culpado.tagName}.${culpado.className} "${(culpado.textContent ?? "").slice(0, 40)}"` +
          ` ${(() => {
            const c: string[] = [];
            for (
              let e: HTMLElement | null = culpado;
              e && e !== corpo;
              e = e.parentElement
            ) {
              const r = e.getBoundingClientRect();
              c.push(
                `${e.tagName}.${e.className}[${Math.round(r.left)}-${Math.round(r.right)} w${e.scrollWidth}/${e.clientWidth}]`,
              );
            }
            return c.join(" < ");
          })()}`
        : "",
      corpo: [corpo.scrollWidth, corpo.clientWidth],
      cabeca: [cabeca.scrollWidth, cabeca.clientWidth],
      // A janela em si nunca rola (só o corpo): senão o cabeçalho e o Fechar sairiam da tela.
      altura: [d.scrollHeight, d.clientHeight],
      janela: d.getBoundingClientRect().width,
      tela: document.documentElement.clientWidth,
    };
  });
  expect(
    r.corpo[0],
    `conteúdo da janela ${r.corpo[0]} maior que ${r.corpo[1]} (${r.culpado})`,
  ).toBeLessThanOrEqual(r.corpo[1]!);
  expect(
    r.cabeca[0],
    `cabeçalho da janela ${r.cabeca[0]} maior que ${r.cabeca[1]}`,
  ).toBeLessThanOrEqual(r.cabeca[1]!);
  expect(
    r.altura[0],
    `a janela rola sozinha (${r.altura[0]} > ${r.altura[1]})`,
  ).toBeLessThanOrEqual(r.altura[1]!);
  expect(r.janela).toBeLessThanOrEqual(r.tela);
}

/**
 * Só no teste: a loja aberta o dia todo, para lançar pedido a qualquer hora (o servidor confere o
 * horário de venda). Guarda o horário de antes numa cópia; `voltarHorarioDaLoja` devolve igual.
 */
export function abrirLojaParaOTeste(): void {
  sql(`CREATE TABLE IF NOT EXISTS e2e_copia_horario_unidade AS SELECT unidade_id, dia, aberta, abre, ultimo_pedido, fecha FROM horario_unidade;
       CREATE TABLE IF NOT EXISTS e2e_copia_horario_venda AS SELECT id, modo, inicio, fim FROM horario_venda;
       UPDATE horario_unidade SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00';
       UPDATE horario_venda SET modo = 'segue', inicio = NULL, fim = NULL WHERE modo <> 'segue';`);
}

export function voltarHorarioDaLoja(): void {
  sql(`DO $$ BEGIN
         IF to_regclass('e2e_copia_horario_unidade') IS NOT NULL THEN
           UPDATE horario_unidade h SET aberta = c.aberta, abre = c.abre, ultimo_pedido = c.ultimo_pedido, fecha = c.fecha
             FROM e2e_copia_horario_unidade c WHERE c.unidade_id = h.unidade_id AND c.dia = h.dia;
           UPDATE horario_venda h SET modo = c.modo, inicio = c.inicio, fim = c.fim FROM e2e_copia_horario_venda c WHERE c.id = h.id;
           DROP TABLE e2e_copia_horario_unidade;
           DROP TABLE e2e_copia_horario_venda;
         END IF;
       END $$;`);
}

/**
 * Só no teste: fecha todo pedido aberto (como o caixa faria), para cada teste começar com as mesas livres. O autor é uma
 * pessoa da equipe (o gerente da semente), nunca "o primeiro usuário": esse é o autor técnico da loja online (migração
 * 0074), que o banco só deixa encerrar pedido da loja online (decisão 0059).
 */
export function fecharPedidosAbertos(): void {
  sql(`INSERT INTO pedido_fim (pedido_id, situacao, por)
       SELECT p.id, 'fechado', (SELECT id FROM usuario WHERE login = 'gerente') FROM pedido p
       WHERE NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`);
}

/**
 * Lista padrão (decisão 0042, parte 4): liga uma coluna que começa escondida (ex.: "Setor" em Produtos) pelo
 * botão "Colunas". A escolha fica no aparelho; cada teste começa num navegador limpo.
 */
export async function mostrarColuna(page: Page, titulo: string) {
  if ((await page.getByRole("columnheader", { name: new RegExp(`^${titulo}`) }).count()) > 0) return;
  await page.getByRole("button", { name: "Colunas" }).click();
  await page.getByRole("menuitemcheckbox", { name: titulo, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: new RegExp(`^${titulo}`) })).toBeVisible();
}

/**
 * O turno aberto (a sessão do caixa) de quem está logado neste contexto: a API do caixa exige o turno da tela na sangria, no
 * suprimento, no fechar, no receber, no Pix, no estorno e no Pago da conta zerada (revisão do PR 784).
 */
export async function turnoDoCaixa(api: { get: (url: string) => Promise<{ json: () => Promise<unknown> }> }): Promise<number | undefined> {
  return ((await (await api.get("/api/caixa")).json()) as { sessao: { id: number } | null }).sessao?.id;
}

/**
 * O operador de quem está logado neste contexto: "Abrir o caixa" pela API exige o operador que a tela viu (revisão do PR 784,
 * L-b; outro, 409 `operador_outro`).
 */
export async function operadorDoCaixa(api: { get: (url: string) => Promise<{ json: () => Promise<unknown> }> }): Promise<number> {
  return ((await (await api.get("/api/caixa")).json()) as { operadorId: number }).operadorId;
}
