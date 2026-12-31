/**
 * Menu agrupado da gestão (decisão 0042): quem vê, o que cada cargo vê (só o que a matriz deixa), nenhuma
 * tela some do menu de quem usa a gestão inteira e nenhum endereço novo.
 */
import { describe, expect, it } from "vitest";
import {
  ACOES_EXCLUSIVAS,
  APLICATIVOS,
  atalhoDaEstrela,
  CARGOS,
  GRUPOS_DO_MENU,
  ITENS_DO_MENU_AGRUPADO,
  menuAgrupadoDoCargo,
  ACOES_DAS_CONFIGURACOES,
  pode,
  secoesDoCargo,
  temAcaoDoItem,
  usaMenuAgrupado,
  type Acao,
} from "../src/index";

const nomes = (cargo: string) => menuAgrupadoDoCargo(cargo).flatMap((g) => g.itens.map((i) => i.texto));

describe("menu agrupado (decisão 0042)", () => {
  it("só os cargos de quem usa a gestão inteira", () => {
    expect(CARGOS.filter(usaMenuAgrupado)).toEqual(["dono", "administrador", "gerente_geral", "gerente", "supervisor", "programador"]);
    for (const c of ["caixa", "atendente", "cozinheira", "auxiliar_cozinha", "motoboy", "financeiro", "contador", null, "", "inventado"])
      expect(menuAgrupadoDoCargo(c), String(c)).toEqual([]);
  });

  it("os 7 grupos, na ordem combinada", () => {
    expect(GRUPOS_DO_MENU.map((g) => g.nome)).toEqual(["Hoje", "Vendas e caixa", "Cozinha e estoque", "Cardápio", "Pessoas", "Relatórios", "Configurações"]);
  });

  it("cada tela aparece uma vez só (tela repetida em dois aplicativos vira um item)", () => {
    const caminhos = ITENS_DO_MENU_AGRUPADO.map((i) => i.caminho);
    expect(new Set(caminhos).size).toBe(caminhos.length);
  });

  it("nenhum endereço novo: todo item é uma tela que já existe no catálogo, a página inicial ou os avisos", () => {
    const existentes = new Set(["/", "/avisos", ...APLICATIVOS.flatMap((a) => a.itens.map((i) => i.caminho))]);
    expect(ITENS_DO_MENU_AGRUPADO.map((i) => i.caminho).filter((c) => !existentes.has(c))).toEqual([]);
  });

  it("nenhuma tela some: o que o cargo via nos aplicativos está no menu agrupado", () => {
    // Fora de propósito: o mapa de mesas do caixa (o mesmo mapa do atendimento) e o Resumo da Gestão
    // (lista de atalhos que o menu agrupado e a tela Hoje substituem).
    const fora = new Set(["/caixa/mesas", "/gestao"]);
    for (const cargo of CARGOS.filter(usaMenuAgrupado)) {
      // O mesmo critério dos aplicativos (`itensVisiveis`): a ação do item e, se houver, uma das `exigeUmaDe`.
      const nosApps = APLICATIVOS.flatMap((a) => a.itens).filter((i) => pode(cargo, i.acao) && (!i.exigeUmaDe || i.exigeUmaDe.some((x) => pode(cargo, x))) && !fora.has(i.caminho));
      const noMenu = new Set(menuAgrupadoDoCargo(cargo).flatMap((g) => g.itens.map((i) => i.caminho)));
      expect(nosApps.map((i) => i.caminho).filter((c) => !noMenu.has(c)), cargo).toEqual([]);
    }
  });

  it("item que depende de ação exclusiva (caixa, entregas) só aparece, no menu agrupado, para o programador (19/12/2026)", () => {
    const exclusivas = Object.keys(ACOES_EXCLUSIVAS) as Acao[];
    const acoes = (a: (typeof ITENS_DO_MENU_AGRUPADO)[number]["acao"]): Acao[] => (a === null ? [] : typeof a === "string" ? [a] : [...a]);
    const comExclusiva = ITENS_DO_MENU_AGRUPADO.filter((i) => acoes(i.acao).some((a) => exclusivas.includes(a))).map((i) => i.caminho);
    // As de quem faz o trabalho (caixa, entregas), mais a conferência das entradas no Clube (exclusiva de sócios, gerente e
    // programador, decisão 0072, H44: fica entre as exclusivas só para não ir ao administrador pelo TUDO), a aba dos sócios
    // (exclusiva de sócios e programador, decisão 0072, parte 7) e as Configurações, que abrem com qualquer uma das ações das
    // seções (uma delas, a regra do motoboy, só dos sócios; decisão 0073) e o movimento dos sócios (só sócios e programador,
    // decisão 0079, resposta R6).
    expect(comExclusiva).toEqual(["/caixa", "/caixa/receber", "/caixa/funcionario", "/entregas", "/financeiro/socios", "/clube/entradas", "/clube/membros", "/configuracoes"]);
    const deQuemFaz = comExclusiva.filter((c) => !["/clube/entradas", "/clube/membros", "/configuracoes", "/financeiro/socios"].includes(c));
    for (const cargo of CARGOS.filter(usaMenuAgrupado)) {
      const caminhos = menuAgrupadoDoCargo(cargo).flatMap((g) => g.itens.map((i) => i.caminho));
      for (const c of deQuemFaz) expect(caminhos.includes(c), `${cargo} ${c}`).toBe(cargo === "programador");
      expect(caminhos.includes("/clube/entradas"), `${cargo} /clube/entradas`).toBe(["dono", "gerente_geral", "gerente", "programador"].includes(cargo));
      expect(caminhos.includes("/clube/membros"), `${cargo} /clube/membros`).toBe(["dono", "gerente_geral", "programador"].includes(cargo));
      expect(caminhos.includes("/financeiro/socios"), `${cargo} /financeiro/socios`).toBe(["dono", "gerente_geral", "programador"].includes(cargo));
    }
  });

  it("cada cargo vê só o que a matriz deixa; grupo vazio some", () => {
    for (const cargo of CARGOS.filter(usaMenuAgrupado)) {
      for (const g of menuAgrupadoDoCargo(cargo)) {
        expect(g.itens.length, `${cargo} ${g.nome}`).toBeGreaterThan(0);
        for (const i of g.itens) expect(temAcaoDoItem(cargo, i.acao), `${cargo} ${i.caminho}`).toBe(true);
      }
    }
    // Escrito à mão (decisões 0011 e 0041): o gerente não vê o financeiro; o supervisor vê pouco.
    expect(nomes("gerente")).not.toContain("Contas");
    expect(nomes("gerente")).not.toContain("Pacote contábil");
    // Decisão 0047: o cadastro dos convênios e as faturas das empresas são dos sócios (e do administrador e do financeiro).
    expect(nomes("gerente")).not.toContain("Convênios de empresas");
    expect(nomes("gerente")).not.toContain("Faturas das empresas");
    expect(nomes("gerente_geral")).toEqual(expect.arrayContaining(["Convênios de empresas", "Faturas das empresas"]));
    expect(nomes("gerente_geral")).toContain("Contas");
    expect(nomes("dono")).toEqual(nomes("gerente_geral"));
    // Movimento dos sócios (E30 PR 9b, decisão 0079, resposta R6): só os sócios e o programador; nem o administrador nem o gerente.
    for (const c of ["dono", "gerente_geral", "programador"] as const) expect(nomes(c), c).toContain("Movimento dos sócios");
    for (const c of ["administrador", "gerente", "supervisor"] as const) expect(nomes(c), c).not.toContain("Movimento dos sócios");
    expect(nomes("supervisor")).toEqual([
      "Hoje",
      "Autorizações",
      "Alertas",
      "Histórico de pedidos",
      "Mesas",
      "Novo pedido",
      "Meus pedidos",
      "Fechamento da sorveteria", // E21 parte 3 (decisão 0046): o supervisor lança o fechamento do dia da franquia
      "Notas fiscais", // decisão 0048, H2 (18/12/2026): o supervisor reenvia e emite de novo (as notas de hoje, sem valores)
      "Produção agora",
      "Estoque do salão",
      "Potes de sorvete", // E21 parte 2 (RC-11): o supervisor cuida dos potes
      "Calculadoras", // E32 (decisão 0083, H1): conversor, escala de receita, rendimento e desperdício da área, sem R$
      "Produtos",
      "Fichas técnicas",
      "Adicionais",
      "Categorias",
      "Ingredientes",
      "Embalagens",
      "Fornecedores",
      "Funcionários",
      "Painéis", // E33, decisão 0081 (H1): os painéis do salão, em quantidade, sem R$
      "Configurações",
    ]);
    // Dos Relatórios, o supervisor só tem os Painéis (sem o Relatório de vendas, que é em R$).
    expect(menuAgrupadoDoCargo("supervisor").find((g) => g.nome === "Relatórios")!.itens.map((i) => i.caminho)).toEqual(["/relatorios/paineis"]);
  });

  it("atalho ★: o primeiro favorito que o cargo vê; sem favorito, o Estoque (o supervisor fica com o Novo pedido)", () => {
    expect(atalhoDaEstrela("gerente", [])?.caminho).toBe("/estoque");
    expect(atalhoDaEstrela("dono", [])?.caminho).toBe("/estoque");
    expect(atalhoDaEstrela("supervisor", [])?.caminho).toBe("/atendimento/novo-pedido");
    expect(atalhoDaEstrela("gerente", ["/cadastros/produtos", "/cofre"])?.caminho).toBe("/cadastros/produtos");
    // Favorito que o cargo ativo não vê (a pessoa tem outro cargo) não vira atalho.
    expect(atalhoDaEstrela("supervisor", ["/auditoria", "/cofre", "/funcionarios"])?.caminho).toBe("/funcionarios");
    expect(atalhoDaEstrela("caixa", ["/cadastros/produtos"])).toBeUndefined();
  });

  it("Configurações (parte 8): um item só, para quem tem a ação de pelo menos uma das telas antigas", () => {
    const item = ITENS_DO_MENU_AGRUPADO.find((i) => i.caminho === "/configuracoes")!;
    expect(item.acao).toEqual(ACOES_DAS_CONFIGURACOES);
    // As telas antigas saíram do menu (os endereços continuam e levam à seção certa).
    for (const c of ["/ajustes-do-caixa", "/cadastros/horarios", "/turnos", "/cadastros/tipos-producao", "/estacoes", "/site/precos"])
      expect(ITENS_DO_MENU_AGRUPADO.map((i) => i.caminho), c).not.toContain(c);
    // O item aparece se e só se o cargo tem alguma seção.
    for (const cargo of CARGOS.filter(usaMenuAgrupado)) expect(nomes(cargo).includes("Configurações"), cargo).toBe(secoesDoCargo(cargo).length > 0);
    expect(menuAgrupadoDoCargo("gerente").map((g) => g.nome)).toContain("Configurações");
  });

  // Escrito à mão de propósito (faxina, item 63): trocar o nome, o ícone ou o nome curto de um item muda o que a equipe vê no
  // menu, na barra do celular e na busca. Mudou de propósito? Mude aqui no mesmo PR. Cada linha: endereço, nome, ícone, curto.
  it("nome, ícone e nome curto de cada item do menu agrupado, na ordem", () => {
    expect(ITENS_DO_MENU_AGRUPADO.map((i) => [i.caminho, i.texto, i.icone, i.curto ?? ""])).toEqual([
      ["/", "Hoje", "casa", ""],
      ["/autorizacoes", "Autorizações", "escudo", ""],
      ["/avisos", "Alertas", "sino", ""],
      ["/historico", "Histórico de pedidos", "relogio", "Pedidos"],
      ["/atendimento", "Mesas", "mesa", ""],
      ["/atendimento/novo-pedido", "Novo pedido", "recibo", ""],
      ["/atendimento/pedidos", "Meus pedidos", "lista", ""],
      ["/caixa", "Caixa: início do turno", "turno", "Caixa"],
      ["/caixa/receber", "Receber", "dinheiro", ""],
      ["/caixa/funcionario", "Conta do funcionário", "pessoas", "Funcionário"],
      ["/entregas", "Minhas entregas", "entrega", "Entregas"],
      ["/fechamentos-do-caixa", "Fechamentos do caixa", "dinheiro", "Fechamentos"],
      ["/estoque/sorvete/dia", "Fechamento da sorveteria", "sorvete", "Sorveteria"],
      ["/cofre", "Cofre", "cofre", ""],
      ["/caixa/motoboys", "Motoboys", "moto", ""],
      ["/empresas", "Empresas", "maleta", ""],
      ["/convenios", "Convênios de empresas", "cracha", "Convênios"],
      ["/notas-fiscais", "Notas fiscais", "documento", "Notas"],
      ["/devolucoes-online", "Devoluções online", "moeda", "Devoluções"],
      ["/financeiro", "Contas", "grafico", ""],
      ["/financeiro/contas-a-pagar", "Contas a pagar", "dinheiro", "A pagar"],
      ["/financeiro/valores-a-receber", "Valores a receber", "livro", "A receber"],
      ["/financeiro/conciliacao", "Conciliação do extrato", "escudo", "Conciliação"],
      ["/financeiro/despesas-fixas", "Despesas fixas", "relogio", "Fixas"],
      ["/financeiro/socios", "Movimento dos sócios", "maleta", "Sócios"],
      ["/financeiro/faturas", "Faturas das empresas", "calendario", "Faturas"],
      ["/financeiro/motoboys", "A pagar aos motoboys", "moto", "Motoboys"],
      ["/financeiro/faturamento", "Faturamento", "recibo", ""],
      ["/financeiro/resultado", "Resultado do mês", "folha", "Resultado"],
      ["/producao", "Produção agora", "chama", "Produção"],
      ["/estoque", "Estoque da cozinha", "caixa", "Estoque"],
      ["/estoque/salao", "Estoque do salão", "salao", "Salão"],
      ["/estoque/sorvete", "Potes de sorvete", "sorvete", "Sorvete"],
      ["/estoque/compras", "Compras do estoque", "carrinho", "Compras"],
      ["/estoque/materiais", "Compras de materiais", "ferramenta", "Materiais"],
      ["/calculadoras", "Calculadoras", "calculadora", "Calcular"],
      ["/cadastros/produtos", "Produtos", "xicara", ""],
      ["/cadastros/fichas", "Fichas técnicas", "receita", "Fichas"],
      ["/cadastros/adicionais", "Adicionais", "adicional", ""],
      ["/cadastros/categorias", "Categorias", "etiqueta", ""],
      ["/cadastros", "Ingredientes", "folha", "Ingred."],
      ["/cadastros/embalagens", "Embalagens", "pacote", ""],
      ["/cadastros/fornecedores", "Fornecedores", "caminhao", ""],
      ["/clube", "Clube E-MOTION", "estrela", "Clube"],
      ["/clube/entradas", "Clube: para conferir", "escudo", "Conferir"],
      ["/clube/membros", "Clube: membros", "pessoas", "Membros"],
      ["/site", "Conteúdo do site", "documento", "Site"],
      ["/site/almoco", "Almoço da semana", "calendario", "Almoço"],
      ["/site/equipe", "Equipe no site", "pessoas", "Equipe"],
      ["/site/visitas", "Visitas do site", "grafico", "Visitas"],
      ["/funcionarios", "Funcionários", "pessoas", ""],
      ["/comunicados", "Comunicados", "megafone", ""],
      ["/relatorios/vendas", "Relatório de vendas", "grafico", "Vendas"],
      ["/relatorios/paineis", "Painéis", "painel", ""],
      ["/estoque/custos", "Custos do estoque", "moeda", "Custos"],
      ["/consumo-funcionarios", "Consumo dos funcionários", "recibo", "Consumo"],
      ["/alteracoes", "Alterações de pedidos", "recibo", "Alterações"],
      ["/auditoria", "Auditoria", "escudo", ""],
      ["/financeiro/contabil", "Pacote contábil", "documento", "Contábil"],
      ["/configuracoes", "Configurações", "engrenagem", "Ajustes"],
    ]);
  });

  it("nome, ícone e nome curto de cada item dos aplicativos de função, na ordem (a Gestão só tem o Resumo de seu)", () => {
    const doMenu = new Set<string>(ITENS_DO_MENU_AGRUPADO.map((i) => i.caminho));
    const itens = Object.fromEntries(APLICATIVOS.map((a) => [a.codigo, a.itens.filter((i) => a.codigo !== "gestao" || !doMenu.has(i.caminho)).map((i) => [i.caminho, i.texto, i.icone, i.curto ?? ""])]));
    expect(itens).toEqual({
      caixa: [
        ["/caixa", "Início do turno", "turno", "Turno"],
        ["/caixa/mesas", "Mapa de mesas", "mesa", "Mesas"],
        ["/historico", "Histórico de pedidos", "relogio", "Histórico"],
        ["/caixa/receber", "Receber", "dinheiro", ""],
        ["/caixa/funcionario", "Conta do funcionário", "pessoas", "Funcionário"],
        ["/caixa/motoboys", "Motoboys", "moto", ""],
        ["/notas-fiscais", "Notas fiscais", "lista", "Notas"],
      ],
      atendimento: [
        ["/atendimento", "Mesas", "mesa", ""],
        ["/atendimento/novo-pedido", "Novo pedido", "recibo", ""],
        ["/atendimento/pedidos", "Meus pedidos", "lista", ""],
        ["/historico", "Histórico", "relogio", ""],
        ["/autorizacoes", "Autorizações", "escudo", "Autorizar"],
      ],
      producao: [
        ["/producao", "Visão geral", "chama", ""],
      ],
      estoque: [
        ["/estoque", "Estoque da cozinha", "caixa", "Cozinha"],
        ["/estoque/salao", "Estoque do salão", "salao", "Salão"],
        ["/estoque/sorvete", "Potes de sorvete", "sorvete", "Sorvete"],
        ["/estoque/sorvete/dia", "Fechamento da sorveteria", "sorvete", "Sorveteria"],
        ["/estoque/compras", "Compras do estoque", "carrinho", "Compras"],
        ["/estoque/materiais", "Compras de materiais", "ferramenta", "Materiais"],
        ["/estoque/custos", "Custos do estoque", "moeda", "Custos"],
      ],
      gestao: [
        ["/gestao", "Resumo", "painel", ""],
      ],
      cadastros: [
        ["/cadastros", "Ingredientes", "folha", "Ingred."],
        ["/cadastros/embalagens", "Embalagens", "pacote", ""],
        ["/cadastros/fornecedores", "Fornecedores", "caminhao", ""],
        ["/cadastros/produtos", "Produtos", "xicara", ""],
        ["/cadastros/fichas", "Fichas técnicas", "receita", "Fichas"],
        ["/cadastros/adicionais", "Adicionais", "adicional", ""],
        ["/cadastros/categorias", "Categorias", "etiqueta", ""],
        ["/calculadoras", "Calculadoras", "calculadora", "Calcular"],
        ["/configuracoes", "Configurações", "engrenagem", "Ajustes"],
      ],
      financeiro: [
        ["/financeiro", "Contas", "moeda", ""],
        ["/financeiro/contas-a-pagar", "Contas a pagar", "dinheiro", "A pagar"],
        ["/financeiro/valores-a-receber", "Valores a receber", "livro", "A receber"],
        ["/financeiro/conciliacao", "Conciliação do extrato", "escudo", "Conciliação"],
        ["/financeiro/despesas-fixas", "Despesas fixas", "relogio", "Fixas"],
        ["/financeiro/socios", "Movimento dos sócios", "maleta", "Sócios"],
        ["/financeiro/faturas", "Faturas das empresas", "calendario", "Faturas"],
        ["/financeiro/motoboys", "A pagar aos motoboys", "moto", "Motoboys"],
        ["/financeiro/faturamento", "Faturamento", "recibo", ""],
        ["/financeiro/resultado", "Resultado do mês", "folha", "Resultado"],
        ["/relatorios/vendas", "Relatório de vendas", "grafico", "Vendas"],
        ["/relatorios/paineis", "Painéis", "painel", ""],
        ["/consumo-funcionarios", "Consumo dos funcionários", "pessoas", "Consumo"],
        ["/fechamentos-do-caixa", "Fechamentos do caixa", "dinheiro", "Fechamentos"],
        ["/cofre", "Cofre", "cofre", ""],
        ["/calculadoras", "Calculadoras", "calculadora", "Calcular"],
        ["/financeiro/contabil", "Pacote contábil", "documento", "Contábil"],
        ["/notas-fiscais", "Notas fiscais", "lista", "Notas"],
        ["/devolucoes-online", "Devoluções online", "entrega", "Devoluções"],
      ],
      entregas: [
        ["/entregas", "Minhas entregas", "entrega", "Entregas"],
      ],
    });
  });
});
