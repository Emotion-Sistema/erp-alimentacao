import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";

/**
 * O que NÃO volta do carrinho guardado no aparelho ao abrir o cardápio: o "para outra pessoa" (a conta pode ter mudado; na
 * dúvida, a cozinha recebe o aviso da alergia) e o carrinho de uma conta que já saiu daqui. O servidor é imitado.
 */
test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });

const CARRINHO = "emotion-loja-carrinho-v1";
const guardado = (page: Page) => page.evaluate((k) => localStorage.getItem(k), CARRINHO);

async function imitarServidor(page: Page, conta: unknown) {
  const loja = { aberta: true, cheia: false, texto: "Aberto", pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, aceitaEntrega: true, aceitaRetirada: true, pagamentoOnline: false, avisoPagamento: "", formas: [], simulacao: false, cartaoPedeCodigo: false };
  const cafe = { id: 1, nome: "Café de teste", categoria: { id: 1, nome: "Bebidas", ordem: 1 }, precoCentavos: 700, situacao: "disponivel", voltaAs: null, escolhas: null, foto: null, alergenicos: { conferido: true, contem: ["leite"], tracos: [], opcionais: [] } };
  await page.route("**/api/loja/**", async (rota) => {
    const caminho = new URL(rota.request().url()).pathname;
    const respostas: Record<string, unknown> = { "/api/loja/cardapio": { loja, bairros: [], itens: [cafe] }, "/api/loja/conta": { conta, entrarDisponivel: true } };
    const corpo = respostas[caminho];
    await rota.fulfill({ status: corpo ? 200 : 503, contentType: "application/json", body: JSON.stringify(corpo ?? { mensagem: "Fora do teste." }) });
  });
}

test("'para outra pessoa' não volta do aparelho: ao recarregar, o item é 'para mim' e o aviso da alergia aparece", async ({ page }) => {
  const clube = { aberto: true, desconto: null, alergenicosDaCasa: [{ codigo: "leite", nome: "Leite" }], buscaDeCep: false, pontos: null, regrasDosPontos: [], premios: null, cortesia: null, presentes: [], membro: { alergias: { alergenicos: ["leite"], outra: false } } };
  await imitarServidor(page, { nome: "Cliente de Teste", email: "cliente@exemplo.com", telefone: "32999990000", endereco: null, carrinho: null, funcionario: false, convenios: { empresas: [], codigosAguardando: [] }, pedidos: [], clube });
  await page.goto(URL_LOJA + "/cardapio");
  await page.getByRole("button", { name: "Adicionar Café de teste" }).click();
  const linha = page.getByTestId("linha-do-carrinho");
  await linha.getByRole("radio", { name: "Para outra pessoa" }).check();
  await expect(linha.getByTestId("alergia-da-linha")).toHaveCount(0);
  // O aparelho guardou a escolha: é a leitura que a descarta.
  expect(await guardado(page)).toContain('"para":"outra"');
  await page.reload();
  await expect(linha.getByRole("radio", { name: "Para mim" })).toBeChecked();
  await expect(linha.getByTestId("alergia-da-linha")).toContainText("leite");
});

for (const { nome, geracao, fica } of [
  { nome: "da conta que saiu: não aparece e é apagado do aparelho", geracao: "1", fica: false },
  { nome: "de agora: continua", geracao: "2", fica: true },
]) {
  test(`carrinho guardado ${nome}`, async ({ page }) => {
    await imitarServidor(page, null);
    // Cada saída de conta sobe o número do aparelho (aqui, 2); o carrinho leva o número de quando foi gravado.
    const carrinho = {
      chave: "c-carrinho-de-teste",
      montagem: "montagem-de-teste",
      linhas: [{ id: "l1", produtoId: 1, nome: "Café de teste", quantidade: 1, detalhe: [] }],
      receber: "entrega",
      bairroId: null,
      endereco: { rua: "Rua de Quem Saiu", numero: "10", complemento: "", referencia: "", cep: "" },
      cliente: { nome: "Quem Saiu", telefone: "32999990000" },
      geracao,
    };
    await page.addInitScript(([k, v]) => {
      localStorage.setItem("emotion-loja-geracao-v1", "2");
      localStorage.setItem(k!, v!);
    }, [CARRINHO, JSON.stringify(carrinho)]);
    await page.goto(URL_LOJA + "/cardapio");
    if (fica) {
      await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(1);
      await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("Rua de Quem Saiu");
      return;
    }
    await expect(page.getByTestId("carrinho-vazio")).toBeVisible();
    expect(await guardado(page)).toBeNull();
  });
}
