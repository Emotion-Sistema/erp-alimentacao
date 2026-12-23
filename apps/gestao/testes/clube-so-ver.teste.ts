/**
 * Clube E-MOTION, caminho de quem só vê (decisão 0042, parte 11b): `clube.ver` sem `clube.gerenciar`. Hoje nenhum cargo tem
 * esse par (a matriz não muda por este teste), então as abas são montadas fora do Next, com `podeGerenciar` falso, e o
 * HTML é conferido: nenhum botão de gravar, nenhum interruptor e a linha não abre a gaveta de editar. Com `podeGerenciar`
 * verdadeiro, os mesmos botões aparecem (o teste confere que a diferença é só a permissão). Só dados fictícios.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AbaCampanhas } from "../app/clube/AbaCampanhas";
import { AbaPontos } from "../app/clube/AbaPontos";
import type { PainelDoClube } from "../app/clube/contas";
import type { PropsDaAba } from "../app/clube/TelaDoClube";

const painel: PainelDoClube = {
  regras: {
    ligado: true,
    descontoPb: 1000,
    todasAsCategorias: true,
    categorias: [],
    tetoDescontoCentavos: null,
    pontosPorReal: 1,
    pontosValidadeMeses: 12,
    campanhasPorSemana: 2,
    horarios: [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario" as const, inicio: null, fim: null })),
    atualizadoEm: "2026-12-01T12:00:00.000Z",
  },
  premios: [
    { id: 1, nome: "Café de teste", descricao: "Um café por conta da casa.", pontos: 100, produtoId: null, ativo: true, versao: 1 },
    { id: 2, nome: "Suco de teste", descricao: null, pontos: 80, produtoId: null, ativo: false, versao: 1 },
  ],
  presentes: [],
  campanhas: [
    { id: 1, unidadeId: 1, titulo: "Terça de teste", texto: "Pontos em dobro.", publico: "todos", enviarEm: "2026-12-22T15:00", situacao: "agendada", criadaPor: "Pessoa de Teste", criadaEm: "2026-12-01T12:00:00.000Z", motivoCancelamento: null, destinatarios: null },
  ],
  categorias: [],
  produtos: [],
  unidades: [{ id: 1, nome: "Loja de teste" }],
};

function montar(aba: typeof AbaPontos, podeGerenciar: boolean): string {
  const props: PropsDaAba = { painel, podeGerenciar, avisar: () => undefined, recarregar: async () => undefined, usuarioId: 1 };
  return renderToStaticMarkup(createElement(aba, props));
}

describe("Clube: quem só vê não recebe nada de gravar (parte 11b)", () => {
  it("Pontos e prêmios: sem Salvar pontos, sem Adicionar prêmio, sem interruptor e o nome do prêmio não abre a gaveta", () => {
    const so = montar(AbaPontos, false);
    expect(so).toContain("Café de teste");
    expect(so).not.toContain("Salvar pontos");
    expect(so).not.toContain("Adicionar prêmio");
    expect(so).not.toContain('role="switch"');
    expect(so).not.toContain('aria-label="Editar Café de teste"');
    // O campo dos pontos fica só para ler.
    expect(so).toMatch(/<input[^>]*disabled=""/);

    const gerente = montar(AbaPontos, true);
    expect(gerente).toContain("Salvar pontos");
    expect(gerente).toContain("Adicionar prêmio");
    expect(gerente).toContain('role="switch"');
    expect(gerente).toContain('aria-label="Editar Café de teste"');
  });

  it("Campanhas: sem Agendar campanha, sem Salvar limite, e a agendada abre só para ler", () => {
    const so = montar(AbaCampanhas, false);
    expect(so).toContain("Terça de teste");
    expect(so).not.toContain("Agendar campanha");
    expect(so).not.toContain("Salvar limite");
    expect(so).not.toContain('aria-label="Editar Terça de teste"');
    expect(so).toContain('aria-label="Ver Terça de teste"');

    const gerente = montar(AbaCampanhas, true);
    expect(gerente).toContain("Agendar campanha");
    expect(gerente).toContain("Salvar limite");
    expect(gerente).toContain('aria-label="Editar Terça de teste"');
  });
});
