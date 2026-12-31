/**
 * Aplicativos por cargo (RC-03, decisão 0012). A lista ESPERADA fica aqui à parte, de
 * propósito: mudar o que um cargo vê exige mudar o código e este teste no mesmo PR.
 */
import { describe, expect, it } from "vitest";
import { ACOES, ACOES_FINANCEIRAS, APLICATIVOS, CARGOS, ITENS_DO_MENU_AGRUPADO, aplicativosDoCargo, itensDaBarra, itensVisiveis, pode, temAcaoDoItem, usaMenuAgrupado, type Cargo } from "../src/index";

const ESPERADO: Record<Cargo, string[]> = {
  dono: ["caixa", "atendimento", "producao", "estoque", "gestao", "cadastros", "financeiro"],
  administrador: ["caixa", "atendimento", "producao", "estoque", "gestao", "cadastros", "financeiro"],
  gerente_geral: ["caixa", "atendimento", "producao", "estoque", "gestao", "cadastros", "financeiro"],
  gerente: ["caixa", "atendimento", "producao", "estoque", "gestao", "cadastros"],
  financeiro: ["estoque", "cadastros", "financeiro"],
  supervisor: ["caixa", "atendimento", "producao", "estoque", "gestao", "cadastros"],
  atendente: ["atendimento"],
  caixa: ["caixa"],
  cozinheira: ["producao", "estoque", "cadastros"],
  auxiliar_cozinha: ["producao"],
  motoboy: ["entregas"],
  contador: ["financeiro"],
  // Programador (18/12/2026, decisão 0011): as ações do administrador, os mesmos aplicativos.
  // 19/12/2026: "Programador pode fazer tudo!!!" (também as próprias entregas).
  programador: ["caixa", "atendimento", "producao", "estoque", "gestao", "cadastros", "financeiro", "entregas"],
};

describe("aplicativos por cargo", () => {
  it.each(CARGOS)("%s vê exatamente os aplicativos esperados", (cargo) => {
    expect(aplicativosDoCargo(cargo).map((a) => a.codigo)).toEqual(ESPERADO[cargo]);
  });

  it("todo cargo tem pelo menos um aplicativo", () => {
    for (const c of CARGOS) expect(aplicativosDoCargo(c).length, c).toBeGreaterThan(0);
  });

  it("sem cargo ativo ou cargo desconhecido não vê nada", () => {
    expect(aplicativosDoCargo(null)).toEqual([]);
    expect(aplicativosDoCargo("chefe")).toEqual([]);
  });

  it("item de menu só aparece para quem tem a ação dele", () => {
    for (const c of CARGOS)
      for (const app of APLICATIVOS)
        for (const i of itensVisiveis(app, c)) expect(pode(c, i.acao), `${c} ${i.caminho}`).toBe(true);
  });

  it("itens do Caixa e do Estoque por cargo (tabela escrita à mão)", () => {
    const itens = (app: string, c: Cargo) => itensVisiveis(APLICATIVOS.find((a) => a.codigo === app)!, c).map((i) => i.caminho);
    // Notas fiscais no Caixa (decisão 0048, H2 respondida em 18/12/2026): só para quem opera o caixa.
    expect(itens("caixa", "caixa")).toEqual(["/caixa", "/caixa/mesas", "/historico", "/caixa/receber", "/caixa/funcionario", "/caixa/motoboys", "/notas-fiscais"]);
    expect(itens("caixa", "dono")).toEqual(["/caixa/mesas", "/caixa/motoboys"]);
    expect(itens("caixa", "gerente_geral")).toEqual(["/caixa/mesas", "/caixa/motoboys"]);
    expect(itens("caixa", "gerente")).toEqual(["/caixa/mesas", "/caixa/motoboys"]);
    expect(itens("caixa", "supervisor")).toEqual(["/caixa/mesas"]);
    // Custos do estoque pede também uma área do estoque ou, só para ler, custos.ver_estoque: o financeiro (sem área) vê o
    // item (resposta do responsável em 15/12/2026, decisão 0064).
    expect(itens("estoque", "financeiro")).toEqual(["/estoque/materiais", "/estoque/custos"]);
    expect(itens("estoque", "gerente")).toContain("/estoque/custos");
    expect(itens("estoque", "cozinheira")).toEqual(["/estoque"]);
    expect(itens("estoque", "supervisor")).toEqual(["/estoque/salao", "/estoque/sorvete", "/estoque/sorvete/dia"]);
    // Notas fiscais só para ver (decisão 0048, hipótese): o contador e o financeiro, no aplicativo Financeiro; o gerente
    // (fiscal.ver sem financeiro) não ganha o aplicativo Financeiro por isso.
    expect(itens("financeiro", "contador")).toEqual(["/financeiro/contabil", "/notas-fiscais"]);
    expect(itens("financeiro", "financeiro")).toContain("/notas-fiscais");
    expect(itens("financeiro", "gerente")).toEqual([]);
    expect(itens("gestao", "dono")).toContain("/comunicados");
    expect(itens("gestao", "gerente_geral")).toContain("/comunicados");
    expect(itens("gestao", "supervisor")).not.toContain("/comunicados");
    // Turnos, Preços no site, Estações e Ajustes do caixa viraram seções de Configurações (decisão 0042, parte 8).
    for (const c of ["/turnos", "/site/precos", "/estacoes", "/ajustes-do-caixa"]) expect(itens("gestao", "dono")).not.toContain(c);
    // No aplicativo Cadastros (cozinheira e financeiro), Horários de venda e Tipos de produção viraram "Configurações".
    for (const c of ["cozinheira", "financeiro", "gerente"] as const) expect(itens("cadastros", c)).toContain("/configuracoes");
    for (const c of ["/cadastros/horarios", "/cadastros/tipos-producao"]) expect(itens("cadastros", "cozinheira")).not.toContain(c);
    for (const c of ["dono", "administrador", "gerente_geral", "gerente"] as const) expect(itens("gestao", c)).toContain("/clube");
    for (const c of ["supervisor", "atendente", "caixa", "financeiro"] as const) expect(itens("gestao", c)).not.toContain("/clube");
    // Fichas técnicas (E08): logo depois de Produtos; a cozinheira também consulta (sem custo, o servidor tira).
    const cadastros = itens("cadastros", "gerente_geral");
    expect(cadastros.indexOf("/cadastros/fichas")).toBe(cadastros.indexOf("/cadastros/produtos") + 1);
    for (const c of ["dono", "gerente_geral", "supervisor", "financeiro", "cozinheira"] as const) expect(itens("cadastros", c)).toContain("/cadastros/fichas");
    for (const c of ["atendente", "caixa", "auxiliar_cozinha", "motoboy", "contador"] as const) expect(itensVisiveis(APLICATIVOS.find((a) => a.codigo === "cadastros")!, c)).toEqual([]);
  });

  // Faxina, item 63: um catálogo só. As telas da Gestão vêm do menu agrupado; os aplicativos de função são escritos à mão.
  const CADASTROS = ["/cadastros", "/cadastros/embalagens", "/cadastros/fornecedores", "/cadastros/produtos", "/cadastros/fichas", "/cadastros/adicionais", "/cadastros/categorias", "/calculadoras", "/configuracoes"];
  const MENU_DE_FUNCAO: Partial<Record<Cargo, Record<string, string[]>>> = {
    financeiro: {
      estoque: ["/estoque/materiais", "/estoque/custos"],
      cadastros: CADASTROS,
      financeiro: ["/financeiro", "/financeiro/contas-a-pagar", "/financeiro/valores-a-receber", "/financeiro/conciliacao", "/financeiro/despesas-fixas", "/financeiro/faturas", "/financeiro/motoboys", "/financeiro/faturamento", "/financeiro/resultado", "/relatorios/vendas", "/relatorios/paineis", "/consumo-funcionarios", "/fechamentos-do-caixa", "/cofre", "/calculadoras", "/financeiro/contabil", "/notas-fiscais", "/devolucoes-online"],
    },
    atendente: { atendimento: ["/atendimento", "/atendimento/novo-pedido", "/atendimento/pedidos", "/historico"] },
    caixa: { caixa: ["/caixa", "/caixa/mesas", "/historico", "/caixa/receber", "/caixa/funcionario", "/caixa/motoboys", "/notas-fiscais"] },
    cozinheira: { producao: ["/producao"], estoque: ["/estoque"], cadastros: CADASTROS },
    auxiliar_cozinha: { producao: ["/producao"] },
    motoboy: { entregas: ["/entregas"] },
    contador: { financeiro: ["/financeiro/contabil", "/notas-fiscais"] },
  };

  it("menu inteiro de cada cargo sem menu agrupado (tabela escrita à mão)", () => {
    expect(Object.keys(MENU_DE_FUNCAO)).toEqual(CARGOS.filter((c) => !usaMenuAgrupado(c)));
    for (const [cargo, menu] of Object.entries(MENU_DE_FUNCAO))
      expect(Object.fromEntries(aplicativosDoCargo(cargo).map((a) => [a.codigo, itensVisiveis(a, cargo).map((i) => i.caminho)])), cargo).toEqual(menu);
  });

  it("nenhum cargo sem menu agrupado tem a ação de uma tela que não aparece para ele", () => {
    // Hoje e Alertas são de todos: abrem pela marca e pelo sino do topo.
    for (const cargo of CARGOS.filter((c) => !usaMenuAgrupado(c))) {
      const noMenu = new Set(aplicativosDoCargo(cargo).flatMap((a) => itensVisiveis(a, cargo).map((i) => i.caminho)));
      expect(ITENS_DO_MENU_AGRUPADO.filter((i) => temAcaoDoItem(cargo, i.acao) && !noMenu.has(i.caminho)).map((i) => i.caminho), cargo).toEqual(["/", "/avisos"]);
    }
  });

  it("a Gestão tem o Resumo e as telas do menu agrupado que nenhum aplicativo de função tem, com o mesmo nome e a mesma ação", () => {
    const gestao = APLICATIVOS.find((a) => a.codigo === "gestao")!;
    expect(gestao.itens.map((i) => i.caminho)).toEqual([
      "/gestao", "/empresas", "/convenios", "/clube", "/clube/entradas", "/clube/membros", "/site", "/site/almoco", "/site/equipe", "/site/visitas",
      "/funcionarios", "/comunicados", "/alteracoes", "/auditoria",
    ]);
    for (const i of gestao.itens.slice(1)) expect(ITENS_DO_MENU_AGRUPADO).toContainEqual(i);
    // Tela do menu agrupado que pede uma de várias ações não cabe no aplicativo sozinha: precisa estar num de função.
    const nosApps = new Set(APLICATIVOS.flatMap((a) => a.itens.map((i) => i.caminho)));
    expect(ITENS_DO_MENU_AGRUPADO.filter((i) => !nosApps.has(i.caminho)).map((i) => i.caminho)).toEqual(["/", "/avisos"]);
  });

  it("Atendimento: Novo pedido no menu e no botão grande do celular, sem repetir na barra", () => {
    const app = APLICATIVOS.find((a) => a.codigo === "atendimento")!;
    expect(itensVisiveis(app, "atendente").map((i) => i.caminho)).toEqual(["/atendimento", "/atendimento/novo-pedido", "/atendimento/pedidos", "/historico"]);
    // O supervisor vê todos os pedidos (não tem ver_proprios) e também entra em Meus pedidos (decisão 0034).
    expect(itensVisiveis(app, "supervisor").map((i) => i.caminho)).toContain("/atendimento/pedidos");
    expect(app.principal).toMatchObject({ caminho: "/atendimento/novo-pedido", acao: "pedidos.lancar" });
    const barra = itensDaBarra(app, "atendente");
    expect(barra.naBarra.map((i) => i.caminho)).toEqual(["/atendimento", "/atendimento/pedidos", "/historico"]);
    expect(barra.noMais).toEqual([]);
  });

  it("caixa e gerente não veem nenhum item do financeiro; os sócios veem o mesmo", () => {
    expect(aplicativosDoCargo("gerente_geral").map((a) => a.codigo)).toEqual(aplicativosDoCargo("dono").map((a) => a.codigo));
    for (const c of ["caixa", "gerente"] as const)
      for (const app of aplicativosDoCargo(c))
        for (const i of itensVisiveis(app, c)) expect(ACOES_FINANCEIRAS, `${c} ${i.caminho}`).not.toContain(i.acao);
  });

  it("cada item usa uma ação que existe, códigos e caminhos não se repetem", () => {
    const codigos = APLICATIVOS.map((a) => a.codigo);
    expect(new Set(codigos).size).toBe(codigos.length);
    for (const app of APLICATIVOS) {
      const caminhos = app.itens.map((i) => i.caminho);
      expect(new Set(caminhos).size, app.codigo).toBe(caminhos.length);
      for (const i of app.itens) expect(ACOES).toContain(i.acao);
    }
  });
});
