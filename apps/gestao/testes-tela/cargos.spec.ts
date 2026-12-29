import { expect, test } from "@playwright/test";
import {
  abrirConta,
  avisoNaTela,
  entrar,
  gruposDoMenuAgrupado,
  itensDoMenuAgrupado,
  loginDoCargo,
  nomesDoMenu,
  semEstouroDeLargura,
} from "./ajudas";

// Resultado esperado escrito à mão (independente do código), conforme as decisões 0011 e 0041.
// Entram com segundo fator: os dois sócios, o administrador e o programador (18/12/2026).
const COM_SEGUNDO_FATOR = ["dono", "gerente_geral", "administrador", "programador", "financeiro", "contador"];
const GRUPOS = ["Hoje", "Vendas e caixa", "Cozinha e estoque", "Cardápio", "Pessoas", "Relatórios", "Configurações"];
type Esperado = {
  nome: string;
  /** Aplicativos do lançador (cargo com mais de um). */
  apps?: string[];
  /** Quem usa a gestão inteira (decisão 0042): menu agrupado, com os grupos e alguns itens que tem e não tem. */
  menu?: { grupos: string[]; tem: string[]; naoTem: string[] };
  /** Cargo com um só aplicativo: cai direto nele (caminho e itens do menu). */
  direto?: { caminho: string; itens: string[] };
  funcionarios: boolean;
  auditoria: boolean;
};
const MENU: Record<string, Esperado> = {
  dono: { nome: "Sócio investidor", menu: { grupos: GRUPOS, tem: ["Contas", "Pacote contábil", "Auditoria", "Configurações", "Produtos"], naoTem: ["Receber", "Início do turno", "Minhas entregas"] }, funcionarios: true, auditoria: true },
  administrador: {
    nome: "Administrador",
    menu: { grupos: GRUPOS, tem: ["Contas", "Pacote contábil", "Auditoria", "Configurações"], naoTem: ["Receber", "Início do turno"] },
    funcionarios: true,
    auditoria: true,
  },
  gerente_geral: {
    nome: "Sócio gerente",
    menu: { grupos: GRUPOS, tem: ["Contas", "Faturamento", "Pacote contábil", "Auditoria", "Configurações"], naoTem: ["Receber", "Início do turno"] },
    funcionarios: true,
    auditoria: true,
  },
  gerente: {
    nome: "Gerente",
    menu: { grupos: GRUPOS, tem: ["Auditoria", "Fechamentos do caixa", "Cofre", "Configurações"], naoTem: ["Contas", "Faturamento", "Pacote contábil", "Receber"] },
    funcionarios: true,
    auditoria: true,
  },
  financeiro: {
    nome: "Financeiro",
    apps: ["Estoque e compras", "Cadastros", "Financeiro"],
    funcionarios: false,
    auditoria: false,
  },
  supervisor: {
    nome: "Supervisor",
    menu: {
      // Relatórios: só os Painéis, do salão e sem R$ (E33, decisão 0081, H1).
      grupos: GRUPOS,
      tem: ["Autorizações", "Estoque do salão", "Funcionários", "Histórico de pedidos", "Notas fiscais", "Painéis"],
      naoTem: ["Auditoria", "Fechamentos do caixa", "Cofre", "Estoque da cozinha", "Turnos", "Contas"],
    },
    funcionarios: true,
    auditoria: false,
  },
  atendente: {
    nome: "Atendente",
    direto: { caminho: "/atendimento", itens: ["Mesas", "Meus pedidos", "Histórico"] },
    funcionarios: false,
    auditoria: false,
  },
  caixa: {
    nome: "Caixa",
    direto: {
      caminho: "/caixa",
      // Notas fiscais: reenviar e emitir de novo (decisão 0048, H2 respondida em 18/12/2026).
      itens: ["Início do turno", "Mapa de mesas", "Histórico de pedidos", "Receber", "Conta do funcionário", "Motoboys", "Notas fiscais"],
    },
    funcionarios: false,
    auditoria: false,
  },
  cozinheira: {
    nome: "Cozinheira",
    apps: ["Produção", "Estoque e compras", "Cadastros"],
    funcionarios: false,
    auditoria: false,
  },
  auxiliar_cozinha: {
    nome: "Auxiliar de cozinha",
    direto: { caminho: "/producao", itens: ["Visão geral"] },
    funcionarios: false,
    auditoria: false,
  },
  motoboy: {
    nome: "Motoboy próprio",
    direto: { caminho: "/entregas", itens: ["Minhas entregas"] },
    funcionarios: false,
    auditoria: false,
  },
  contador: {
    nome: "Contador externo",
    // Notas fiscais só para ver (E20 parte 1, decisão 0048, hipótese).
    direto: { caminho: "/financeiro/contabil", itens: ["Pacote contábil", "Notas fiscais"] },
    funcionarios: false,
    auditoria: false,
  },
  // Programador (responsável, 18/12/2026: "Programador pode fazer tudo no sistema"; decisão 0011): o menu da gestão inteira,
  // com o dinheiro da empresa; desde 19/12/2026 ("Programador pode fazer tudo!!!") também o trabalho de quem faz (caixa,
  // receber e as próprias entregas).
  programador: {
    nome: "Programador",
    menu: { grupos: GRUPOS, tem: ["Contas", "Faturamento", "Pacote contábil", "Auditoria", "Configurações", "Produtos", "Caixa: início do turno", "Receber", "Conta do funcionário", "Minhas entregas"], naoTem: ["Início do turno"] },
    funcionarios: true,
    auditoria: true,
  },
};

test.use({ viewport: { width: 390, height: 844 } });

for (const [cargo, esperado] of Object.entries(MENU)) {
  test(`início e telas do cargo ${cargo}`, async ({ page }) => {
    await entrar(
      page,
      loginDoCargo(cargo),
      COM_SEGUNDO_FATOR.includes(cargo),
    );
    await expect(page.getByTestId("cargo-ativo")).toHaveText(esperado.nome);

    // Celular: barra de baixo + "Mais" (a ordem da barra põe as mais usadas primeiro).
    const ordenado = (l: string[]) => [...l].sort((a, b) => a.localeCompare(b));
    if (esperado.direto) {
      expect(new URL(page.url()).pathname).toBe(esperado.direto.caminho);
      expect(ordenado(await nomesDoMenu(page))).toEqual(
        ordenado(esperado.direto.itens),
      );
    } else if (esperado.menu) {
      // Menu agrupado (decisão 0042): entra na tela Hoje; no celular, a barra fixa e o "Mais".
      expect(new URL(page.url()).pathname).toBe("/");
      await expect(page.getByRole("heading", { level: 1, name: "Hoje" })).toBeAttached();
      expect(await gruposDoMenuAgrupado(page)).toEqual(esperado.menu.grupos);
      const itens = await itensDoMenuAgrupado(page);
      for (const t of esperado.menu.tem) expect(itens, `${cargo} tem ${t}`).toContain(t);
      for (const t of esperado.menu.naoTem) expect(itens, `${cargo} não tem ${t}`).not.toContain(t);
      // A tela Hoje de verdade (parte 2): o painel do dia com o "Precisa de você".
      await expect(page.getByTestId("tela-hoje")).toBeVisible();
      await expect(page.getByTestId("precisa-de-voce")).toBeVisible();
    } else {
      expect(new URL(page.url()).pathname).toBe("/");
      expect(await nomesDoMenu(page)).toEqual(esperado.apps);
    }
    await semEstouroDeLargura(page);

    const telas: [string, boolean, string][] = [
      ["/funcionarios", esperado.funcionarios, "Funcionários"],
      ["/auditoria", esperado.auditoria, "Auditoria"],
    ];
    for (const [url, pode, titulo] of telas) {
      await page.goto(url);
      if (pode) {
        await expect(
          page.getByRole("heading", { level: 1, name: titulo }),
        ).toBeVisible();
      } else {
        await expect(
          page.getByRole("heading", {
            name: "Seu cargo não permite esta tela",
          }),
        ).toBeVisible();
      }
    }
    await page.goto("/minha-conta");
    await expect(
      page.getByRole("heading", { name: "Minha conta" }),
    ).toBeVisible();
    await semEstouroDeLargura(page);
  });
}

test("sem sessão, páginas internas levam para a entrada", async ({ page }) => {
  await page.goto("/funcionarios");
  await expect(page).toHaveURL(/\/entrar$/);
});

test("senha errada mostra a mensagem do servidor", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill("caixa");
  await page.getByLabel("Senha").fill("senha-errada-123");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(avisoNaTela(page)).toBeVisible();
});

test("dono entra de novo com segundo fator já configurado (código na tela de entrada)", async ({
  page,
}) => {
  await entrar(page, "dono", true);
  await abrirConta(page);
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/entrar$/);
  await page.getByLabel("Usuário").fill("dono");
  await page.getByLabel("Senha").fill("senha-de-teste-123");
  await page.getByRole("button", { name: "Entrar" }).click();
  // Pede o código do aplicativo (sem chegar à página inicial).
  await expect(
    page.getByLabel("Código do aplicativo autenticador"),
  ).toBeVisible();
  await page.getByLabel("Código do aplicativo autenticador").fill("000000");
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(avisoNaTela(page)).toBeVisible();
});
