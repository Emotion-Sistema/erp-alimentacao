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
  pode,
  usaMenuAgrupado,
  type Acao,
} from "../src/index";

const nomes = (cargo: string) => menuAgrupadoDoCargo(cargo).flatMap((g) => g.itens.map((i) => i.texto));

describe("menu agrupado (decisão 0042)", () => {
  it("só os cargos de quem usa a gestão inteira", () => {
    expect(CARGOS.filter(usaMenuAgrupado)).toEqual(["dono", "administrador", "gerente_geral", "gerente", "supervisor"]);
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
      const nosApps = APLICATIVOS.flatMap((a) => a.itens).filter((i) => pode(cargo, i.acao) && !fora.has(i.caminho));
      const noMenu = new Set(menuAgrupadoDoCargo(cargo).flatMap((g) => g.itens.map((i) => i.caminho)));
      expect(nosApps.map((i) => i.caminho).filter((c) => !noMenu.has(c)), cargo).toEqual([]);
    }
  });

  it("item nunca depende de ação exclusiva (o menu agrupado não é o aplicativo do caixa, da cozinha ou do motoboy)", () => {
    const exclusivas = Object.keys(ACOES_EXCLUSIVAS) as Acao[];
    expect(ITENS_DO_MENU_AGRUPADO.filter((i) => i.acao && exclusivas.includes(i.acao))).toEqual([]);
  });

  it("cada cargo vê só o que a matriz deixa; grupo vazio some", () => {
    for (const cargo of CARGOS.filter(usaMenuAgrupado)) {
      for (const g of menuAgrupadoDoCargo(cargo)) {
        expect(g.itens.length, `${cargo} ${g.nome}`).toBeGreaterThan(0);
        for (const i of g.itens) expect(i.acao === null || pode(cargo, i.acao), `${cargo} ${i.caminho}`).toBe(true);
      }
    }
    // Escrito à mão (decisões 0011 e 0041): o gerente não vê o financeiro; o supervisor vê pouco.
    expect(nomes("gerente")).not.toContain("Contas");
    expect(nomes("gerente")).not.toContain("Pacote contábil");
    expect(nomes("gerente_geral")).toContain("Contas");
    expect(nomes("dono")).toEqual(nomes("gerente_geral"));
    expect(nomes("supervisor")).toEqual([
      "Hoje",
      "Autorizações",
      "Todos os avisos",
      "Histórico de pedidos",
      "Mesas",
      "Novo pedido",
      "Meus pedidos",
      "Produção agora",
      "Estoque do salão",
      "Produtos",
      "Fichas técnicas",
      "Adicionais",
      "Categorias",
      "Ingredientes",
      "Embalagens",
      "Fornecedores",
      "Funcionários",
      "Horários de venda",
      "Tipos de produção",
      "Estações",
    ]);
    expect(menuAgrupadoDoCargo("supervisor").map((g) => g.nome)).not.toContain("Relatórios");
  });

  it("atalho ★: o primeiro favorito que o cargo vê; sem favorito, o Estoque (o supervisor fica com o Novo pedido)", () => {
    expect(atalhoDaEstrela("gerente", [])?.caminho).toBe("/estoque");
    expect(atalhoDaEstrela("dono", [])?.caminho).toBe("/estoque");
    expect(atalhoDaEstrela("supervisor", [])?.caminho).toBe("/atendimento/novo-pedido");
    expect(atalhoDaEstrela("gerente", ["/cadastros/produtos", "/cofre"])?.caminho).toBe("/cadastros/produtos");
    // Favorito que o cargo ativo não vê (a pessoa tem outro cargo) não vira atalho.
    expect(atalhoDaEstrela("supervisor", ["/auditoria", "/turnos", "/funcionarios"])?.caminho).toBe("/funcionarios");
    expect(atalhoDaEstrela("caixa", ["/cadastros/produtos"])).toBeUndefined();
  });
});
