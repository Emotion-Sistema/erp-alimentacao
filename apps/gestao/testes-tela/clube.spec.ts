import { expect, test, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, avisoNaTela, consultar, entrar, janelaNoCentro, janelaSemEstouro, loginDoCargo, mostrarColuna, nomesDoMenu, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

// Base do Clube E-MOTION na gestão (RC-21 seção 2, decisão 0024): o sócio gerente muda o percentual
// e vê a prévia; marca só uma categoria; cria e desativa um prêmio; liga um presente com produto
// grátis; agenda uma campanha numa terça às 15h da semana que vem, edita e cancela com motivo;
// segunda-feira (casa fechada) é recusada com a mensagem do servidor; atendente e supervisor não veem
// o item e recebem o bloqueio; celular sem rolagem de lado. Só dados fictícios (a semente).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const SUFIXO = Math.random().toString(36).slice(2, 7);
const PREMIO = `Café do Clube ${SUFIXO}`;
const CAMPANHA = `Terça em dobro ${SUFIXO}`;
const CAMPANHA_NOVA = `Terça de pontos ${SUFIXO}`;

type Painel = {
  regras: {
    ligado: boolean;
    descontoPb: number;
    todasAsCategorias: boolean;
    categorias: number[];
    tetoDescontoCentavos: number | null;
    horarios: { dia: number; modo: string; inicio: string | null; fim: string | null }[];
  };
  premios: { id: number; nome: string; pontos: number; produtoId: number | null; ativo: boolean }[];
  pontos?: { referencia: number | null };
  presentes: { tipo: string; ligado: boolean; beneficio: string; valor: number | null; produtoId: number | null }[];
  campanhas: { id: number; titulo: string; texto: string; enviarEm: string; situacao: string; motivoCancelamento: string | null }[];
  categorias: { id: number; nome: string; ativo: boolean }[];
  produtos: { id: number; nome: string; ativo: boolean }[];
};

async function painel(page: Page): Promise<Painel> {
  const r = await page.request.get("/api/clube");
  expect(r.ok()).toBe(true);
  return (await r.json()) as Painel;
}

/** Dia (AAAA-MM-DD) da semana que vem, no relógio da loja: 1 = segunda, 2 = terça. */
function diaDaSemanaQueVem(diaDaSemana: number): string {
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const [a, m, d] = hoje.split("-").map(Number) as [number, number, number];
  const base = new Date(Date.UTC(a, m - 1, d));
  const isoHoje = base.getUTCDay() === 0 ? 7 : base.getUTCDay();
  base.setUTCDate(base.getUTCDate() + (8 - isoHoje) + (diaDaSemana - 1));
  return base.toISOString().slice(0, 10);
}
const brasileiro = (iso: string) => iso.split("-").reverse().join("/");

async function abrirAba(page: Page, nome: string) {
  await page.getByRole("tab", { name: nome }).click();
  await expect(page.getByRole("tab", { name: nome })).toHaveAttribute("aria-selected", "true");
}

test.beforeAll(() => {
  // Semana padrão da casa (segunda fechada; terça das 10h às 23h30) e nenhuma data especial.
  sql(`UPDATE horario_unidade SET aberta = false, abre = NULL, ultimo_pedido = NULL, fecha = NULL WHERE dia = 1`);
  sql(`UPDATE horario_unidade SET aberta = true, abre = '10:00', ultimo_pedido = '23:00', fecha = '23:30' WHERE dia = 2`);
  sql(`UPDATE horario_unidade_data SET ativo = false WHERE ativo`);
});

test("sócio gerente muda o percentual e vê a prévia", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/gestao");
  expect(await nomesDoMenu(page)).toContain("Clube E-MOTION");
  await page.goto("/clube");
  await expect(page.getByRole("heading", { name: "Clube E-MOTION", level: 1 })).toBeVisible();
  await expect(page.getByTestId("faixa-do-clube")).toHaveText(
    "O cliente entra no Clube pela conta da loja online. Cada troca nas regras vale a partir da hora em que é salva: os pedidos já feitos não mudam.",
  );
  // A versão das regras em vigor e só o NÚMERO de membros (decisão 0072).
  await expect(page.getByTestId("versao-do-clube")).toHaveText(/^Regras em vigor: versão \d+, desde \d{2}\/\d{2}\/\d{4},? \d{2}:\d{2}:\d{2} · (1 membro|\d+ membros)$/);
  const versaoAntes = Number(/versão (\d+)/.exec((await page.getByTestId("versao-do-clube").textContent())!)![1]);
  await expect(page.getByTestId("selo-do-clube")).toHaveText("Clube desligado");
  await expect(page.getByTestId("so-ler")).toHaveCount(0);

  const frase = page.getByTestId("frase-da-previa");
  // Nasce com 10% em todas as categorias, todo o horário de venda.
  await expect(frase).toHaveText("Num pedido de R$ 50,00 agora: desconto de R$ 5,00 (quando o Clube for ligado)");
  await page.getByLabel("Desconto (%)").fill("12,5");
  await expect(frase).toHaveText("Num pedido de R$ 50,00 agora: desconto de R$ 6,25 (quando o Clube for ligado)");
  await page.getByLabel("Pedido de exemplo (R$)").fill("80,00");
  await expect(frase).toHaveText("Num pedido de R$ 80,00 agora: desconto de R$ 10,00 (quando o Clube for ligado)");
  await page.getByLabel("Teto do desconto por pedido (R$)").fill("8,00");
  await expect(frase).toHaveText("Num pedido de R$ 80,00 agora: desconto de R$ 8,00 (limitado pelo teto) (quando o Clube for ligado)");
  await page.getByLabel("Clube ligado").check();
  await expect(frase).toHaveText("Num pedido de R$ 80,00 agora: desconto de R$ 8,00 (limitado pelo teto)");

  // Percentual acima de 50%: a tela explica e nada é gravado.
  await page.getByLabel("Desconto (%)").fill("60");
  await page.getByRole("button", { name: "Salvar desconto" }).click();
  await expect(avisoNaTela(page)).toHaveText("Desconto: escreva um número de 0 a 50, por exemplo 10 ou 7,5.");
  expect((await painel(page)).regras.descontoPb).toBe(1000);

  await page.getByLabel("Desconto (%)").fill("12,5");
  await page.getByRole("button", { name: "Salvar desconto" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Desconto do aplicativo salvo.");
  await expect(page.getByTestId("selo-do-clube")).toHaveText("Clube ligado");
  // Salvar gravou uma versão nova, que vale desde agora.
  await expect(page.getByTestId("versao-do-clube")).toContainText(`versão ${versaoAntes + 1},`);
  const r = (await painel(page)).regras;
  expect(r).toMatchObject({ ligado: true, descontoPb: 1250, tetoDescontoCentavos: 800, todasAsCategorias: true });
  // Recarregada, a tela mostra o que foi gravado.
  await page.reload();
  await expect(page.getByLabel("Desconto (%)")).toHaveValue("12,5");
  await expect(page.getByLabel("Teto do desconto por pedido (R$)")).toHaveValue("8,00");
});

test("marca só uma categoria e muda o horário de um dia", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  const cafeteria = (await painel(page)).categorias.find((c) => c.nome === "Cafeteria" && c.ativo)!;
  expect(cafeteria).toBeTruthy();
  await page.getByLabel("Só nas categorias escolhidas").check();
  await expect(page.getByLabel("Cafeteria")).toBeVisible();
  // Nenhuma marcada: a tela explica antes de mandar.
  await page.getByRole("button", { name: "Salvar desconto" }).click();
  await expect(avisoNaTela(page)).toHaveText('Marque pelo menos uma categoria, ou escolha "Vale em todas as categorias".');
  await page.getByLabel("Cafeteria").check();

  const terca = page.getByTestId("desconto-dia-2");
  await terca.getByLabel("Só das ... às ...").check();
  await terca.getByRole("textbox", { name: "Das (terça)" }).fill("14");
  await terca.getByRole("textbox", { name: "Das (terça)" }).blur();
  await expect(terca.getByRole("textbox", { name: "Das (terça)" })).toHaveValue("14:00");
  await terca.getByRole("textbox", { name: "Às (terça)" }).fill("17:00");
  await page.getByTestId("desconto-dia-6").getByLabel("Sem desconto").check();
  await page.getByRole("button", { name: "Salvar desconto" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Desconto do aplicativo salvo.");

  const r = (await painel(page)).regras;
  expect(r.todasAsCategorias).toBe(false);
  expect(r.categorias).toEqual([cafeteria.id]);
  expect(r.horarios.find((h) => h.dia === 2)).toEqual({ dia: 2, modo: "janela", inicio: "14:00", fim: "17:00" });
  expect(r.horarios.find((h) => h.dia === 6)).toMatchObject({ modo: "sem_desconto" });
  await page.reload();
  await expect(page.getByLabel("Cafeteria")).toBeChecked();
  await expect(page.getByLabel("Almoço")).not.toBeChecked();
  await expect(page.getByTestId("sem-categoria-ativa")).toHaveCount(0);

  // A única categoria marcada sai de uso no cadastro: a tela avisa que o desconto não vale.
  sql(`UPDATE categoria SET ativo = false WHERE id = ${cafeteria.id}`);
  try {
    await page.reload();
    await expect(page.getByTestId("sem-categoria-ativa")).toHaveText(
      "O Clube está ligado, mas nenhuma categoria marcada está ativa. Sem categoria, o desconto não vale.",
    );
  } finally {
    sql(`UPDATE categoria SET ativo = true WHERE id = ${cafeteria.id}`);
  }
  await page.reload();
  await expect(page.getByTestId("sem-categoria-ativa")).toHaveCount(0);
});

test("cria e desativa um prêmio", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  await abrirAba(page, "Pontos e prêmios");
  // Os pontos começam desligados (0 por real) até os sócios definirem (respostas do responsável de 22/12/2026, H13 a H15).
  await expect(page.getByTestId("frase-dos-pontos")).toHaveText("R$ 25,90 pago = 0 pontos");
  await page.getByLabel("Pontos por real pago").fill("2");
  await expect(page.getByTestId("frase-dos-pontos")).toHaveText("R$ 25,90 pago = 50 pontos");
  // Sem a validade, os pontos continuam desligados (decisão 0072, parte 3).
  await expect(page.getByTestId("situacao-dos-pontos")).toContainText(/desligad/);
  await expect(page.getByLabel("Os pontos valem por (meses)")).toHaveValue("");

  await page.getByRole("button", { name: "Adicionar prêmio" }).click();
  const janela = page.getByRole("dialog", { name: "Novo prêmio" });
  await janelaNoCentro(page, janela);
  await janela.getByLabel("Nome do prêmio").fill(PREMIO);
  await janela.getByRole("button", { name: "Criar prêmio" }).click();
  await expect(avisoNaTela(page)).toHaveText("Pontos para trocar: um número inteiro de 1 a 100.000.");
  await janela.getByLabel("Pontos para trocar").fill("100");
  await janela.getByLabel("Descrição (opcional)").fill("Um café expresso por conta da casa.");
  await janela.getByLabel("Produto do prêmio", { exact: true }).selectOption({ label: "Café expresso" });
  await janela.getByRole("button", { name: "Criar prêmio" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Prêmio ${PREMIO} criado.`);
  const cartao = page.getByTestId(`premio-${PREMIO}`);
  await expect(cartao.getByTestId("pontos-do-premio")).toHaveText("100 pontos");
  await expect(cartao).toContainText("Café expresso");
  // Cada gravação é uma versão (decisão 0072, parte 4).
  await expect(cartao).toContainText("Versão 1");
  const p = (await painel(page)).premios.find((x) => x.nome === PREMIO)!;
  const cafe = (await painel(page)).produtos.find((x) => x.nome === "Café expresso")!;
  expect(p).toMatchObject({ pontos: 100, produtoId: cafe.id, ativo: true });

  // Lista padrão (decisão 0042, parte 11b): o interruptor "Ativo" é o Desativar/Reativar de antes, com "Desfazer".
  const ativo = page.getByRole("switch", { name: `Ativo: ${PREMIO}` });
  await expect(ativo).toHaveAttribute("aria-checked", "true");
  await ativo.click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Prêmio ${PREMIO} desativado.`);
  await expect(cartao).toHaveClass(/lp-linha--desligada/);
  await expect(cartao).toContainText("Desativado");
  await expect(ativo).toHaveAttribute("aria-checked", "false");
  expect((await painel(page)).premios.find((x) => x.id === p.id)!.ativo).toBe(false);
  // "Desfazer" do aviso volta o prêmio (gravação nova, nada se apaga): confere na API.
  await page.getByTestId("aviso-rapido").getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Pronto: ${PREMIO} voltou.`);
  await expect(ativo).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await painel(page)).premios.find((x) => x.id === p.id)!.ativo).toBe(true);
  // Desativa de novo para ver o desativado na lista.
  await ativo.click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Prêmio ${PREMIO} desativado.`);
  await expect(ativo).toHaveAttribute("aria-checked", "false");
  // O desativado fica no fim da lista e continua lá (nada se apaga), e na visão Desativados.
  const nomes = await page.getByTestId("premios").locator("tbody tr").evaluateAll((l) => l.map((e) => e.getAttribute("data-testid")));
  expect(nomes.at(-1)).toBe(`premio-${PREMIO}`);
  await page.getByRole("tab", { name: /^Desativados/ }).click();
  await expect(cartao).toBeVisible();
  await page.getByRole("tab", { name: /^Ativos/ }).click();
  await expect(cartao).toHaveCount(0);
  await page.getByRole("tab", { name: /^Todos/ }).click();
  // Reativar pelo interruptor também volta (e desativa de novo).
  await ativo.click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Prêmio ${PREMIO} reativado.`);
  await ativo.click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Prêmio ${PREMIO} desativado.`);
  // Abrir pela linha: a gaveta do prêmio, já preenchida.
  await page.getByRole("button", { name: `Editar ${PREMIO}` }).click();
  const edicao = page.getByRole("dialog", { name: `Editar ${PREMIO}` });
  await janelaNoCentro(page, edicao);
  await expect(edicao.getByLabel("Pontos para trocar")).toHaveValue("100");
  await page.keyboard.press("Escape");
  await expect(edicao).toBeHidden();
  // Os pontos digitados e não salvos ficam na tela; salva agora.
  await page.getByRole("button", { name: "Salvar pontos" }).click();
  // Pontos por real sem a validade: a tela explica e nada é gravado.
  await expect(avisoNaTela(page)).toHaveText("Para ligar os pontos, escolha também por quantos meses eles valem.");
  await page.getByLabel("Os pontos valem por (meses)").fill("40");
  await page.getByRole("button", { name: "Salvar pontos" }).click();
  await expect(avisoNaTela(page)).toHaveText("Validade: um número inteiro de 1 a 36 meses (ou vazio para deixar os pontos desligados).");
  await page.getByLabel("Os pontos valem por (meses)").fill("12");
  await page.getByRole("button", { name: "Salvar pontos" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Pontos salvos.");
  const v = JSON.parse(consultar("SELECT row_to_json(x) FROM (SELECT pontos_por_real AS p, pontos_validade_meses AS m FROM clube_regras_versao WHERE id = clube_versao_vigente()) x"));
  expect(v).toEqual({ p: 2, m: 12 });
  // Espera a tela reler as regras gravadas antes de mexer de novo (CI do PR 748: com o "voltar a desligado" digitado antes da
  // releitura terminar, a tela ficou com "Pontos ligados"; não reproduzido aqui, a releitura é a corrida que sobra).
  await expect(page.getByTestId("situacao-dos-pontos")).toContainText("2 pontos por real");
  // De volta aos pontos desligados (os outros testes de tela contam com isso).
  await page.getByLabel("Pontos por real pago").fill("0");
  await page.getByLabel("Os pontos valem por (meses)").fill("");
  await page.getByRole("button", { name: "Salvar pontos" }).click();
  await expect(page.getByTestId("situacao-dos-pontos")).toContainText(/desligad/);
  expect(consultar("SELECT pontos_por_real FROM clube_regras_versao WHERE id = clube_versao_vigente()")).toBe("0");
});

test("liga um presente em pontos (os outros benefícios não ligam, parte 4) e desliga", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  await abrirAba(page, "Presentes");
  const cartao = page.getByTestId("presente-aniversario");
  await expect(cartao.getByTestId("situacao-do-presente")).toHaveText("Desligado");
  await expect(cartao.getByTestId("frase-do-presente")).toHaveText("O membro ganha: 15% de desconto");
  // Desde 24/12/2026, a cortesia de aniversário é só pedida (na semana do aniversário), e os pontos só se trocam na loja.
  await expect(cartao.getByTestId("validade-do-aniversario")).toContainText("Cortesia pedida: não entra sozinha.");
  await expect(page.getByText(/a cortesia de aniversário só quando a pessoa pede/)).toBeVisible();
  await cartao.getByLabel("Presente ligado").check();
  // Com o desconto do cadastro antigo, ligar é recusado (decisão 0072, parte 4, H45).
  await cartao.getByRole("button", { name: "Salvar Cortesia de aniversário" }).click();
  await expect(avisoNaTela(page)).toHaveText('Por enquanto o presente só pode ser em pontos: escolha "Pontos extras" para ligar.');
  // Só "Pontos extras" e o benefício gravado aparecem na lista.
  await expect(cartao.getByLabel("O que o membro ganha").locator("option")).toHaveText(["Desconto em %", "Pontos extras"]);
  await cartao.getByLabel("O que o membro ganha").selectOption({ label: "Pontos extras" });
  await cartao.getByLabel("Pontos extras", { exact: true }).fill("50");
  await expect(cartao.getByTestId("frase-do-presente")).toHaveText("O membro ganha: 50 pontos");
  await cartao.getByLabel("Mensagem (opcional)").fill("Feliz aniversário! Um café por nossa conta.");
  await expect(cartao.getByText("43 de 140 letras")).toBeVisible();
  await cartao.getByRole("button", { name: "Salvar Cortesia de aniversário" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText('Presente "Cortesia de aniversário" salvo.');
  await expect(page.getByTestId("presente-aniversario").getByTestId("situacao-do-presente")).toHaveText("Ligado");

  const dados = await painel(page);
  expect(dados.presentes.find((x) => x.tipo === "aniversario")).toMatchObject({ ligado: true, beneficio: "pontos", valor: 50, produtoId: null });
  // Os outros dois não mudaram.
  expect(dados.presentes.find((x) => x.tipo === "boas_vindas")).toMatchObject({ ligado: false, beneficio: "desconto_percentual", valor: 1000 });
  // Desliga de novo (os outros arquivos de tela contam com os presentes desligados).
  const depois = page.getByTestId("presente-aniversario");
  await depois.getByLabel("Presente ligado").uncheck();
  await depois.getByRole("button", { name: "Salvar Cortesia de aniversário" }).click();
  await expect(page.getByTestId("presente-aniversario").getByTestId("situacao-do-presente")).toHaveText("Desligado");
});

test("presente de desconto em produto (parte 6a): só percentual (sem campo em reais), cria com a prévia, encerra com motivo; o gerente só vê", async ({ page }) => {
  const nome = `Presente ${SUFIXO}`;
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  await abrirAba(page, "Presentes");
  const novo = page.getByTestId("novo-presente-de-desconto");
  await expect(novo.getByLabel(/R\$/)).toHaveCount(0);
  await novo.getByRole("button", { name: "Criar presente" }).click();
  await expect(avisoNaTela(page)).toHaveText("Escreva o nome do presente (de 2 a 60 letras).");
  await novo.getByLabel("Nome do presente").fill(nome);
  await novo.getByLabel("Produto", { exact: true }).selectOption({ label: "Café expresso" });
  await novo.getByLabel("Desconto (%)").fill("100");
  await expect(novo.getByTestId("previa-presente-de-desconto")).toHaveText("O membro vai ver: 1 Café expresso sem custo, junto de pelo menos 1 item pago");
  await novo.getByLabel("Desconto (%)").fill("20");
  await expect(novo.getByTestId("previa-presente-de-desconto")).toHaveText("O membro vai ver: 20% em 1 unidade de Café expresso");
  const ate = consultar(`SELECT to_char(hoje_na_loja() + 7, 'YYYY-MM-DD')`);
  await novo.getByLabel("Vale até").fill(ate);
  await novo.getByRole("button", { name: "Criar presente" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Presente criado.");
  const id = consultar(`SELECT id FROM clube_presente_desconto WHERE nome = '${nome}'`);
  const linha = page.getByTestId(`presente-de-desconto-${id}`);
  await expect(linha).toContainText(`20% em 1 unidade de Café expresso. Até ${brasileiro(ate)}. Usado por 0 membros.`);
  await expect(linha).toContainText("Valendo");
  await semEstouroDeLargura(page);
  await linha.getByRole("button", { name: "Encerrar" }).click();
  await linha.getByLabel("Motivo (opcional)").fill("Teste de tela");
  await linha.getByRole("button", { name: "Sim, encerrar" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Presente encerrado.");
  await expect(page.getByTestId(`presente-de-desconto-${id}`)).toContainText("Encerrado");
  await expect(page.getByTestId(`presente-de-desconto-${id}`).getByRole("button", { name: "Encerrar" })).toHaveCount(0);
  expect(consultar(`SELECT motivo FROM clube_presente_desconto_fim WHERE presente_id = ${id}`)).toBe("Teste de tela");
  // O gerente (só clube.ver) vê a lista, sem o formulário nem o botão; a API recusa.
  await entrar(page, "gerente");
  await page.goto("/clube");
  await abrirAba(page, "Presentes");
  await expect(page.getByTestId(`presente-de-desconto-${id}`)).toBeVisible();
  await expect(page.getByTestId("novo-presente-de-desconto")).toHaveCount(0);
  expect((await page.request.post("/api/clube/presentes-desconto", { data: { nome: "X x", alvo: "produto", produtoId: 1, percentualPb: 100, valeAte: ate } })).status()).toBe(403);
});

test("valor de referência do ponto: salva, mostra os pontos em aberto e sugere os pontos do prêmio", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  await abrirAba(page, "Pontos e prêmios");
  await expect(page.getByTestId("pontos-em-aberto")).toContainText("Pontos em aberto de todos os membros:");
  await page.getByLabel("Valor de referência de 1 ponto (R$)").fill("abc");
  await page.getByRole("button", { name: "Salvar referência" }).click();
  await expect(avisoNaTela(page)).toHaveText("Valor de referência: um valor de R$ 0,0001 a R$ 1.000,00 (ou vazio).");
  await page.getByLabel("Valor de referência de 1 ponto (R$)").fill("0,05");
  await page.getByRole("button", { name: "Salvar referência" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Valor de referência salvo.");
  expect((await painel(page)).pontos?.referencia).toBe(500);
  await page.getByRole("button", { name: "Adicionar prêmio" }).click();
  const janela = page.getByRole("dialog", { name: "Novo prêmio" });
  await janela.getByLabel("Produto do prêmio", { exact: true }).selectOption({ label: "Café expresso" });
  await expect(janela.getByTestId("sugestao-de-pontos")).toContainText(/^Sugestão pelo valor de referência: [\d.]+ pontos \(R\$\s?[\d,.]+ no delivery ÷ R\$ 0,05 por ponto\)/);
  // Escolher o produto já conta como mexer: o Cancelar pede para descartar.
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(janela).toBeHidden();
  // Esvazia (volta a sem referência).
  await page.getByLabel("Valor de referência de 1 ponto (R$)").fill("");
  await page.getByRole("button", { name: "Salvar referência" }).click();
  await expect.poll(async () => (await painel(page)).pontos?.referencia).toBeNull();
});

test("agenda uma campanha na terça às 15h, edita e cancela com motivo; segunda é recusada", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  await abrirAba(page, "Campanhas");
  await expect(page.getByTestId("aviso-das-campanhas")).toHaveText(
    'Campanhas só saem por notificação do aplicativo, para quem aceitou receber ofertas e ligou as ofertas no celular, só com a chave geral ligada, só com a casa aberta e só quando um sócio toca em "Enviar agora" (agendar marca a data prevista; não envia sozinho). Nada por WhatsApp, SMS ou e-mail.',
  );
  const terca = diaDaSemanaQueVem(2);
  const segunda = diaDaSemanaQueVem(1);

  await page.getByRole("button", { name: "Agendar campanha" }).click();
  const janela = page.getByRole("dialog", { name: "Agendar campanha" });
  await janelaNoCentro(page, janela);
  // Uma loja só: nada para escolher.
  await expect(janela.getByLabel("Loja")).toHaveCount(0);
  await janela.getByLabel("Título").fill(CAMPANHA);
  await janela.getByLabel("Texto").fill("Cada real pago vale o dobro de pontos.");
  await expect(janela.getByTestId("contador-do-texto")).toHaveText("38 de 180 letras");
  const previa = janela.getByTestId("previa-da-notificacao");
  await expect(previa.locator(".clube__notificacao-titulo")).toHaveText(CAMPANHA);
  await expect(previa.locator(".clube__notificacao-texto")).toHaveText("Cada real pago vale o dobro de pontos.");
  await janela.getByLabel("Para quem").selectOption({ label: "Aniversariantes do mês" });

  // Segunda: a casa está fechada; a mensagem é a do servidor.
  await janela.getByLabel("Dia e hora do envio").fill(`${segunda}T15:00`);
  await janela.getByRole("button", { name: "Agendar", exact: true }).click();
  await expect(avisoNaTela(page)).toHaveText("Esse horário está fora do horário da casa. Campanha só sai com a casa aberta.");
  expect((await painel(page)).campanhas.find((c) => c.titulo === CAMPANHA)).toBeUndefined();

  await janela.getByLabel("Dia e hora do envio").fill(`${terca}T15:00`);
  await janela.getByRole("button", { name: "Agendar", exact: true }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Campanha "${CAMPANHA}" agendada.`);
  const cartao = page.getByTestId(`campanha-${CAMPANHA}`);
  await expect(cartao.getByTestId("situacao-da-campanha")).toHaveText("Agendada");
  await expect(cartao.getByTestId("quando-da-campanha")).toHaveText(`Terça, ${brasileiro(terca)} às 15:00`);
  await expect(cartao).toContainText("Aniversariantes do mês");
  const c = (await painel(page)).campanhas.find((x) => x.titulo === CAMPANHA)!;
  // "Criada por" começa escondida (Colunas).
  await mostrarColuna(page, "Criada por");
  await expect(cartao).toContainText((c as unknown as { criadaPor: string }).criadaPor);
  expect(c).toMatchObject({ enviarEm: `${terca}T15:00`, situacao: "agendada" });

  // Editar: título e hora.
  await page.getByRole("button", { name: `Editar ${CAMPANHA}` }).click();
  const edicao = page.getByRole("dialog", { name: `Editar ${CAMPANHA}` });
  await expect(edicao.getByLabel("Dia e hora do envio")).toHaveValue(`${terca}T15:00`);
  await edicao.getByLabel("Título").fill(CAMPANHA_NOVA);
  await edicao.getByLabel("Dia e hora do envio").fill(`${terca}T16:30`);
  await edicao.getByRole("button", { name: "Salvar alteração" }).click();
  await expect(edicao).toBeHidden();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Campanha "${CAMPANHA_NOVA}" salva.`);
  const editada = page.getByTestId(`campanha-${CAMPANHA_NOVA}`);
  await expect(editada.getByTestId("quando-da-campanha")).toHaveText(`Terça, ${brasileiro(terca)} às 16:30`);
  expect((await painel(page)).campanhas.find((x) => x.id === c.id)).toMatchObject({ titulo: CAMPANHA_NOVA, enviarEm: `${terca}T16:30` });

  // Cancelar (na gaveta da campanha agendada) pede o motivo.
  await page.getByRole("button", { name: `Editar ${CAMPANHA_NOVA}` }).click();
  const gaveta = page.getByRole("dialog", { name: `Editar ${CAMPANHA_NOVA}` });
  // O rodapé fecha com "Fechar" (não "Cancelar"), para não confundir com "Cancelar esta campanha".
  await expect(gaveta.locator(".janela__rodape").getByRole("button", { name: "Fechar" })).toBeVisible();
  await expect(gaveta.locator(".janela__rodape").getByRole("button", { name: /^Cancelar/ })).toHaveCount(0);
  await gaveta.getByRole("button", { name: `Cancelar ${CAMPANHA_NOVA}` }).click();
  const confirmar = gaveta.getByTestId("cancelar-campanha");
  await confirmar.getByRole("button", { name: "Cancelar campanha" }).click();
  await expect(avisoNaTela(page)).toHaveText("Escreva o motivo do cancelamento (pelo menos 2 letras).");
  await confirmar.getByLabel("Motivo do cancelamento").fill("A promoção mudou de data.");
  // O botão trava enquanto grava: dois cliques seguidos mandam um pedido só.
  let pedidosDeCancelar = 0;
  await page.route("**/api/clube/campanhas/cancelar", async (rota) => {
    pedidosDeCancelar++;
    await new Promise((r) => setTimeout(r, 400));
    await rota.fallback();
  });
  await confirmar.getByRole("button", { name: "Cancelar campanha" }).dblclick();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Campanha "${CAMPANHA_NOVA}" cancelada.`);
  await expect(gaveta).toBeHidden();
  expect(pedidosDeCancelar).toBe(1);
  await page.unroute("**/api/clube/campanhas/cancelar");
  await expect(editada.getByTestId("situacao-da-campanha")).toHaveText("Cancelada");
  await expect(editada.getByTestId("motivo-do-cancelamento")).toHaveText("Motivo do cancelamento: A promoção mudou de data.");
  await expect(page.getByRole("button", { name: `Editar ${CAMPANHA_NOVA}` })).toHaveCount(0);
  // A cancelada abre só para ler, e fica na visão Canceladas.
  await page.getByRole("tab", { name: /^Canceladas/ }).click();
  await page.getByRole("button", { name: `Ver ${CAMPANHA_NOVA}` }).click();
  const leitura = page.getByTestId("gaveta-da-campanha");
  await expect(leitura).toContainText("Motivo do cancelamento: A promoção mudou de data.");
  await expect(leitura.getByRole("textbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /^Todas/ }).click();
  expect((await painel(page)).campanhas.find((x) => x.id === c.id)).toMatchObject({ situacao: "cancelada", motivoCancelamento: "A promoção mudou de data." });

  // Limite por semana: fica nas regras.
  await page.getByLabel("Campanhas por semana (no máximo)").fill("3");
  await page.getByRole("button", { name: "Salvar limite" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Limite de campanhas salvo.");
  expect(((await painel(page)).regras as unknown as { campanhasPorSemana: number }).campanhasPorSemana).toBe(3);
});

// Parte 2 da decisão 0072 (adendo da 0024): só os sócios e o programador mudam o Clube. O administrador e o gerente (não
// sócio) veem tudo só para ler, sem botão de gravar, e a API responde 403.
for (const [cargo, login, doisFatores] of [["administrador", "administrador", true], ["gerente", "gerente", false]] as const) {
  test(`${cargo} vê o Clube só para ler e recebe 403 ao mudar`, async ({ page }) => {
    await entrar(page, login, doisFatores);
    await page.goto("/clube");
    await expect(page.getByRole("heading", { name: "Clube E-MOTION", level: 1 })).toBeVisible();
    await expect(page.getByTestId("so-ler")).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar desconto" })).toHaveCount(0);
    await expect(page.getByLabel("Começa a valer em (opcional)")).toHaveCount(0);
    expect((await page.request.get("/api/clube")).status()).toBe(200);
    for (const [rota, corpo] of [["/api/clube/regras", { descontoPb: 100 }], ["/api/clube/regras/cancelar", { versaoId: 1, motivo: "teste" }], ["/api/clube/premios", {}], ["/api/clube/referencia", { referencia: 500 }]] as const)
      expect((await page.request.post(rota, { data: corpo })).status(), rota).toBe(403);
  });
}

test("sócio gerente agenda uma troca do desconto e cancela antes de valer", async ({ page }) => {
  await entrar(page, "gerente.geral", true);
  await page.goto("/clube");
  const antes = (await painel(page)).regras.descontoPb;
  const daquiADuasHoras = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .format(new Date(Date.now() + 2 * 60 * 60 * 1000))
    .replace(" ", "T");
  await page.getByLabel("Desconto (%)").fill("17");
  await page.getByLabel("Começa a valer em (opcional)").fill(daquiADuasHoras);
  await page.getByRole("button", { name: "Salvar desconto" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Troca agendada. Até a hora marcada, valem as regras de agora.");
  await expect(page.getByTestId("troca-agendada")).toContainText(/Troca agendada: a versão \d+ começa a valer em/);
  // Separado (revisão do PR 371, item 4): a caixa mostra a troca; as abas, o que vale agora.
  await expect(page.getByTestId("regras-da-agendada")).toContainText("Com a troca: desconto de 17%");
  await expect(page.getByLabel("Desconto (%)")).toHaveValue(String(antes / 100).replace(".", ","));
  // Outra troca com uma agendada esperando: a mensagem do servidor.
  await page.getByLabel("Desconto (%)").fill("18");
  await page.getByRole("button", { name: "Salvar desconto" }).click();
  await expect(avisoNaTela(page)).toContainText("Já há uma troca agendada para");
  // Cancelar pede o motivo; depois a tela volta às regras de agora.
  const cancelar = page.getByRole("button", { name: "Cancelar a troca agendada" });
  await expect(cancelar).toBeDisabled();
  await page.getByLabel("Motivo do cancelamento").fill("Promoção adiada");
  await cancelar.click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Troca agendada cancelada.");
  await expect(page.getByTestId("troca-agendada")).toHaveCount(0);
  expect((await painel(page)).regras.descontoPb).toBe(antes);
});

for (const cargo of ["atendente", "supervisor"] as const) {
  test(`${cargo} não vê o item e recebe o bloqueio`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo));
    if (cargo === "supervisor") {
      await page.goto("/gestao");
      expect(await nomesDoMenu(page)).not.toContain("Clube E-MOTION");
    }
    await page.goto("/clube");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Clube E-MOTION", exact: true })).toHaveCount(0);
    await expect(page.getByTestId("faixa-do-clube")).toHaveCount(0);
    expect((await page.request.get("/api/clube")).status()).toBe(403);
    expect((await page.request.post("/api/clube/regras", { data: { descontoPb: 100 } })).status()).toBe(403);
  });
}

test.describe("celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("todas as abas e a janela da campanha sem rolagem de lado", async ({ page }) => {
    await entrar(page, "gerente.geral", true);
    await page.goto("/clube");
    await expect(page.getByTestId("aba-desconto")).toBeVisible();
    await semEstouroDeLargura(page);
    for (const aba of ["Pontos e prêmios", "Presentes", "Campanhas"]) {
      await abrirAba(page, aba);
      await semEstouroDeLargura(page);
    }
    await page.getByRole("button", { name: "Agendar campanha" }).click();
    const janela = page.getByRole("dialog", { name: "Agendar campanha" });
    await expect(janela).toBeVisible();
    await janelaSemEstouro(page);
    await semEstouroDeLargura(page);
  });
});

test("campanhas (parte 6b): a chave geral nasce desligada; a prévia; ligar com motivo; enviar com a confirmação; o gerente só vê", async ({ page }) => {
  const titulo = `Enviar ${SUFIXO}`;
  abrirLojaParaOTeste();
  const versao = consultar(`SELECT id FROM clube_regras_versao ORDER BY id DESC LIMIT 1`);
  sql(`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, pontos_validade_meses, horarios)
       SELECT true, desconto_pb, todas_as_categorias, categorias, 0, NULL, horarios FROM clube_regras_versao WHERE id = ${versao}`);
  sql(`INSERT INTO clube_campanha (unidade_id, titulo, texto, publico, enviar_em, criada_por)
       SELECT u.id, '${titulo}', 'Teste de tela: nenhum cliente recebe.', 'todos', now() + interval '2 days', (SELECT id FROM usuario WHERE login = 'gerente.geral') FROM unidade u ORDER BY u.id LIMIT 1`);
  try {
    await entrar(page, "gerente.geral", true);
    await page.goto("/clube");
    await abrirAba(page, "Campanhas");
    const chave = page.getByTestId("chave-das-campanhas");
    await expect(chave.getByTestId("situacao-da-chave")).toHaveText("Desligada");
    await expect(chave).toContainText("Nunca foi ligada.");
    await expect(page.getByTestId("chave-do-vencimento")).toContainText("Aguarda o jurídico");
    // A prévia com a chave desligada: o número e o aviso, sem o botão de enviar.
    await page.getByRole("button", { name: `Editar ${titulo}` }).click();
    const janela = page.getByTestId("janela-campanha");
    await janela.getByRole("button", { name: "Ver quantos recebem" }).click();
    await expect(janela.getByTestId("previa-do-envio")).toContainText(/^Agora: \d+ clientes?/);
    await expect(janela.getByText(/A chave geral "Campanhas do Clube" está desligada/)).toBeVisible();
    await expect(janela.getByRole("button", { name: "Enviar agora" })).toHaveCount(0);
    await janela.locator("footer").getByRole("button", { name: "Fechar" }).click();
    // Liga a chave, com motivo (fica quem e quando).
    await chave.getByRole("button", { name: "Ligar as campanhas" }).click();
    await chave.getByLabel("Motivo (opcional)").fill("Teste de tela");
    await chave.getByRole("button", { name: "Sim, mudar" }).click();
    await expect(page.getByTestId("aviso-rapido")).toContainText("Campanhas do Clube ligadas.");
    await expect(page.getByTestId("chave-das-campanhas").getByTestId("situacao-da-chave")).toHaveText("Ligada");
    expect(consultar(`SELECT motivo FROM clube_chave ORDER BY id DESC LIMIT 1`)).toBe("Teste de tela");
    // Sem o worker com as chaves do Web Push (nenhuma batida recente): recusado, nada enviado (revisão do PR 412, M1).
    sql(`DELETE FROM processo_batimento WHERE processo = 'ofertas-do-clube'`);
    await page.getByRole("button", { name: `Editar ${titulo}` }).click();
    await janela.getByRole("button", { name: "Ver quantos recebem" }).click();
    const enviar = janela.getByRole("button", { name: "Enviar agora" });
    await expect(enviar).toBeDisabled();
    await janela.getByRole("checkbox", { name: /^Confirmo o envio desta mensagem a \d+ clientes?\.$/ }).check();
    await enviar.click();
    await expect(janela.getByText(/O servidor não está pronto para mandar notificações/)).toBeVisible();
    expect(consultar(`SELECT situacao FROM clube_campanha WHERE titulo = '${titulo}'`)).toBe("agendada");
    // Com a batida do worker (como se ele estivesse com as chaves): a confirmação pelo número; o botão só com a caixa marcada.
    sql(`INSERT INTO processo_batimento (processo, iniciado_em, batida_em) VALUES ('ofertas-do-clube', now(), now()) ON CONFLICT (processo) DO UPDATE SET batida_em = now()`);
    await janela.getByRole("button", { name: "Ver quantos recebem" }).click();
    await expect(enviar).toBeDisabled();
    await janela.getByRole("checkbox", { name: /^Confirmo o envio desta mensagem a \d+ clientes?\.$/ }).check();
    await enviar.click();
    await expect(page.getByTestId("aviso-rapido")).toContainText(/Campanha enviada para \d+ clientes?\./);
    expect(consultar(`SELECT situacao FROM clube_campanha WHERE titulo = '${titulo}'`)).toBe("enviada");
    await expect(page.getByTestId(`campanha-${titulo}`).getByTestId("envio-da-campanha")).toContainText(/por .+ em .+; \d+ entregues/);
    await semEstouroDeLargura(page);
    // O gerente (não sócio): vê a chave, sem o botão; a API recusa.
    await entrar(page, "gerente");
    await page.goto("/clube");
    await abrirAba(page, "Campanhas");
    await expect(page.getByTestId("chave-das-campanhas")).toBeVisible();
    await expect(page.getByTestId("chave-das-campanhas").getByRole("button")).toHaveCount(0);
    expect((await page.request.post("/api/clube/campanhas/chave", { data: { chave: "campanhas", ligada: false } })).status()).toBe(403);
    expect((await page.request.post("/api/clube/campanhas/enviar", { data: { id: 1, confirmo: 0 } })).status()).toBe(403);
  } finally {
    // A chave volta a desligada (os outros arquivos de tela contam com isso); as regras e o horário, como estavam.
    sql(`INSERT INTO clube_chave (chave, ligada, por) SELECT 'campanhas', false, id FROM usuario WHERE login = 'gerente.geral'`);
    sql(`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, pontos_validade_meses, horarios)
         SELECT ligado, desconto_pb, todas_as_categorias, categorias, pontos_por_real, pontos_validade_meses, horarios FROM clube_regras_versao WHERE id = ${versao}`);
    voltarHorarioDaLoja();
  }
});

