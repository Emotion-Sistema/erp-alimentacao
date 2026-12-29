/**
 * Configurações num lugar só (decisão 0042, parte 8): cada seção pede a MESMA ação que a tela antiga conferia (nenhuma
 * permissão muda), cada cargo vê só as seções e telas que já abria, os endereços antigos levam à seção certa e a busca
 * acha sem acento. Sem banco (catálogo puro).
 */
import { describe, expect, it } from "vitest";
import {
  ACOES_DAS_CONFIGURACOES,
  blocoCombina,
  CARGOS,
  CARGOS_AVISADOS_DA_TOLERANCIA,
  enderecoDaTela,
  nomesDosCargos,
  pode,
  quemPode,
  secoesDoCargo,
  TELAS_DE_CONFIGURACAO,
} from "../src/index";

const telasDo = (cargo: string) => secoesDoCargo(cargo).flatMap((s) => s.telas.map((t) => t.codigo));

describe("configurações num lugar só (decisão 0042, parte 8)", () => {
  it("cada tela antiga pede a mesma ação de antes (escrito à mão, do exige de cada page.tsx antiga)", () => {
    expect(Object.fromEntries(TELAS_DE_CONFIGURACAO.filter((t) => t.caminhoAntigo !== null).map((t) => [t.caminhoAntigo, t.acao]))).toEqual({
      "/ajustes-do-caixa": "caixa.configurar",
      "/cadastros/horarios": "cadastros.ver",
      "/turnos": "horarios.gerenciar",
      "/cadastros/tipos-producao": "cadastros.ver",
      "/estacoes": "estacoes.ver",
      "/site/precos": "site.precos",
    });
    // A loja online (E26, decisão 0051) e a configuração fiscal (E20, decisão 0048) nasceram nas Configurações, sem endereço antigo.
    expect(TELAS_DE_CONFIGURACAO.filter((t) => t.caminhoAntigo === null).map((t) => [t.codigo, t.acao])).toEqual([
      ["loja-online", "delivery.configurar"],
      ["motoboys", "motoboys.regra_pagamento"],
      ["totens", "totens.gerenciar"],
      ["tvs", "tvs.gerenciar"],
      // O vídeo do pendrive das TVs de produtos (E34, decisão 0080): a mesma ação das TVs de senhas.
      ["tvs-pendrive", "tvs.gerenciar"],
      ["aparelhos", "aparelhos.gerenciar"],
      ["fiscal", "fiscal.configurar"],
      ["empresa", "configuracao.gerenciar"],
    ]);
    expect([...ACOES_DAS_CONFIGURACOES].sort()).toEqual(["aparelhos.gerenciar", "cadastros.ver", "caixa.configurar", "configuracao.gerenciar", "delivery.configurar", "estacoes.ver", "fiscal.configurar", "horarios.gerenciar", "motoboys.regra_pagamento", "site.precos", "totens.gerenciar", "tvs.gerenciar"]);
  });

  it("cada cargo vê só as telas que já abria; seção sem tela some", () => {
    for (const cargo of CARGOS) {
      const esperadas = TELAS_DE_CONFIGURACAO.filter((t) => pode(cargo, t.acao)).map((t) => t.codigo);
      expect(telasDo(cargo), cargo).toEqual(esperadas);
      for (const s of secoesDoCargo(cargo)) expect(s.telas.length, `${cargo} ${s.codigo}`).toBeGreaterThan(0);
    }
    // Escrito à mão (matriz de permissoes.ts, decisões 0011 e 0041).
    expect(secoesDoCargo("gerente").map((s) => s.codigo)).toEqual(["caixa", "loja", "cozinha", "cardapio", "loja-online"]);
    expect(telasDo("dono")).toEqual(["caixa", "horarios", "turnos", "tipos-producao", "estacoes", "precos-site", "loja-online", "motoboys", "totens", "tvs", "tvs-pendrive", "aparelhos", "fiscal", "empresa"]);
    // Os dados da empresa da capa do pacote contábil (decisão 0082, H11): quem cuida das configurações (sócios, administrador
    // e programador); nem o gerente (não sócio), nem o financeiro, nem o contador.
    expect(CARGOS.filter((c) => telasDo(c).includes("empresa"))).toEqual(["dono", "administrador", "gerente_geral", "programador"]);
    // Os aparelhos liberados (decisão 0075, H2): sócios, administrador e programador; o gerente (não sócio), não.
    expect(telasDo("administrador")).toContain("aparelhos");
    expect(telasDo("gerente")).not.toContain("aparelhos");
    // Os totens (decisão 0066, H35): sócios, administrador e programador; o gerente (não sócio), não.
    expect(telasDo("administrador")).toContain("totens");
    expect(telasDo("gerente")).not.toContain("totens");
    // As TVs de senhas (decisão 0077, H1): os mesmos do totem; o gerente (não sócio), o supervisor e o caixa, não.
    expect(telasDo("administrador")).toContain("tvs");
    expect(telasDo("gerente")).not.toContain("tvs");
    expect(telasDo("supervisor")).not.toContain("tvs");
    expect(telasDo("administrador")).toContain("tvs-pendrive");
    expect(telasDo("gerente")).not.toContain("tvs-pendrive");
    // A regra de quanto o motoboy recebe (decisão 0073): só os sócios (e o programador); o administrador não.
    expect(telasDo("administrador")).not.toContain("motoboys");
    expect(telasDo("supervisor")).toEqual(["horarios", "tipos-producao", "estacoes"]);
    expect(telasDo("cozinheira")).toEqual(["horarios", "tipos-producao"]);
    expect(telasDo("financeiro")).toEqual(["horarios", "tipos-producao"]);
    for (const c of ["caixa", "atendente", "auxiliar_cozinha", "motoboy", "contador", null, "", "inventado"]) expect(secoesDoCargo(c), String(c)).toEqual([]);
  });

  it("o endereço antigo leva à seção e à tela", () => {
    expect(enderecoDaTela("caixa")).toBe("/configuracoes?secao=caixa&tela=caixa");
    expect(enderecoDaTela("turnos")).toBe("/configuracoes?secao=loja&tela=turnos");
    expect(enderecoDaTela("horarios")).toBe("/configuracoes?secao=loja&tela=horarios");
    expect(enderecoDaTela("tipos-producao")).toBe("/configuracoes?secao=cozinha&tela=tipos-producao");
    expect(enderecoDaTela("estacoes")).toBe("/configuracoes?secao=cozinha&tela=estacoes");
    expect(enderecoDaTela("precos-site")).toBe("/configuracoes?secao=cardapio&tela=precos-site");
    expect(enderecoDaTela("loja-online")).toBe("/configuracoes?secao=loja-online&tela=loja-online");
    expect(enderecoDaTela("fiscal")).toBe("/configuracoes?secao=fiscal&tela=fiscal");
    expect(enderecoDaTela("motoboys")).toBe("/configuracoes?secao=motoboys&tela=motoboys");
    expect(enderecoDaTela("totens")).toBe("/configuracoes?secao=totens&tela=totens");
    expect(enderecoDaTela("tvs")).toBe("/configuracoes?secao=totens&tela=tvs");
    expect(enderecoDaTela("tvs-pendrive")).toBe("/configuracoes?secao=totens&tela=tvs-pendrive");
  });

  it("quem muda o desconto de funcionário e quem é avisado da tolerância: os nomes reais dos cargos", () => {
    expect(quemPode("configuracao.gerenciar")).toBe("Sócio investidor, Administrador, Sócio gerente ou Programador");
    expect(nomesDosCargos(CARGOS_AVISADOS_DA_TOLERANCIA)).toBe("Sócio investidor, Sócio gerente e Administrador");
  });

  it("a busca acha pelo título ou pela explicação, sem acento e sem diferença de maiúscula", () => {
    expect(blocoCombina("tolerancia", "Tolerância do fechamento", "Diferença aceita")).toBe(true);
    expect(blocoCombina("DIFERENÇA aceita", "Tolerância do fechamento", "Diferença aceita sozinha")).toBe(true);
    expect(blocoCombina("estação", "Tolerância do fechamento", "Diferença aceita")).toBe(false);
    expect(blocoCombina("  ", "qualquer", "coisa")).toBe(true);
  });
});
