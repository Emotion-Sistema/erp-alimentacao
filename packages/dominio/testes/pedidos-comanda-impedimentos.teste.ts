/**
 * Fotografia da comanda aberta do atendente (faxina, item 11): preço, detalhe, área e mensagem de CADA item quando algo mudou
 * depois do lançamento (produto fora de venda, "acabou", fora do horário, combo com a parte fora, tamanho e adicional
 * tirados). Um item com problema não derruba os outros. E a comanda não consulta o banco item por item.
 * Num banco só deste arquivo (a previsão "se enviar agora" depende da fila da cozinha). Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  calcularPrecoDoItem,
  detalheDoPreco,
  ErroDeRegra,
  impedimentoDeVenda,
  lancarItem,
  marcarAcabou,
  salvarCategoria,
  salvarGrupoDeAdicionais,
  salvarProduto,
  salvarTipoDeProducao,
  estimativasDoPedido,
  verPedido,
  type Ator,
  type Produto,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(async () => {
  await db.destroy();
});

/** Conta as consultas que passam pela conexão. */
function contando(b: Banco): { banco: Banco; quantas: () => number } {
  let n = 0;
  const banco = b.withPlugin({
    transformQuery: (a) => {
      n++;
      return a.node;
    },
    transformResult: async (a) => a.result,
  });
  return { banco, quantas: () => n };
}

async function cardapio(b: Banco) {
  const gerente = await atorDoCargo(b, "gerente_geral");
  const atendente = await atorDoCargo(b, "atendente");
  const cozinheira = await atorDoCargo(b, "cozinheira");
  const cat = (await salvarCategoria(b, gerente, { nome: "Comanda" })).id;
  const catFecha = (await salvarCategoria(b, gerente, { nome: "Só no almoço" })).id;
  const chapa = (await salvarTipoDeProducao(b, gerente, { nome: "Chapa da comanda", area: "cozinha" })).id;
  const cafe = (await salvarTipoDeProducao(b, gerente, { nome: "Café da comanda", area: "cafeteria" })).id;
  const prato = (nome: string, precoCentavos: number, extra: Record<string, unknown> = {}) =>
    salvarProduto(b, gerente, { nome, categoriaId: cat, precoCentavos, tipoProducaoId: chapa, tempoPreparoMin: 10, ...extra });
  return { gerente, atendente, cozinheira, cat, catFecha, chapa, cafe, prato };
}
const comboDe = (c: Produto, ...opcoes: number[]) => ({ combo: c.combo!.partes.map((p, i) => ({ parteId: p.id, opcaoId: p.opcoes[opcoes[i]!]!.id })) });

describe("comanda aberta com itens que não podem ir", () => {
  it("cada item com o seu preço, o seu detalhe, a sua área e a sua mensagem; a previsão só conta o que tem preço", { timeout: 60_000 }, async () => {
    await comBancoSoDoTeste(db, "comanda", async (b) => {
      const { gerente, atendente, cozinheira, catFecha, cafe, prato } = await cardapio(b);
      const bom = await prato("Bom", 1000);
      const desativado = await prato("Desativado", 1100);
      const acabou = await prato("Que acabou", 1200);
      const fecha = await prato("Do almoço", 1300, { categoriaId: catFecha, tipoProducaoId: cafe });
      const adicionais = await salvarGrupoDeAdicionais(b, gerente, { nome: "Extras", maximo: 5, itens: [{ nome: "Bacon", precoCentavos: 300, maximoPorItem: 3 }, { nome: "Ovo", precoCentavos: 200 }] });
      const comExtra = await prato("Com extra", 1400, { gruposAdicionais: [adicionais.id] });
      const comTamanho = await prato("Com tamanho", 1500, { tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }] });
      const parte = await prato("Parte", 1600);
      const parteFora = await prato("Parte fora", 1700);
      const parteDoAlmoco = await prato("Parte do almoço", 1800, { categoriaId: catFecha, tipoProducaoId: cafe });
      const refri = await salvarProduto(b, gerente, { nome: "Refri", categoriaId: bom.categoriaId, precoCentavos: 600 });
      const partes = [
        { nome: "Prato", opcoes: [parte, parteFora, acabou, parteDoAlmoco].map((p) => ({ produtoId: p.id, acrescimoCentavos: 0 })) },
        { nome: "Bebida", opcoes: [{ produtoId: refri.id, acrescimoCentavos: 150 }] },
      ];
      const combo = await salvarProduto(b, gerente, { nome: "Combo", categoriaId: bom.categoriaId, precoCentavos: 3000, combo: { partes } });
      const comboAcabou = await salvarProduto(b, gerente, { nome: "Combo que acabou", categoriaId: bom.categoriaId, precoCentavos: 3100, combo: { partes } });

      const { pedidoId } = await abrirPedido(b, atendente, { tipo: "balcao" });
      const lancar = (p: Produto, quantidade = 1, escolha: Record<string, unknown> = {}) => lancarItem(b, atendente, { pedidoId, produtoId: p.id, quantidade, escolha });
      const adicional = (nome: string) => adicionais.itens.find((x) => x.nome === nome)!.id;
      await lancar(bom, 2);
      await lancar(desativado);
      await lancar(acabou, 3);
      await lancar(fecha);
      await lancar(comExtra, 1, { adicionais: [{ id: adicional("Bacon"), quantidade: 2 }] });
      await lancar(comExtra, 1, { adicionais: [{ id: adicional("Ovo"), quantidade: 1 }] });
      await lancar(comTamanho, 1, { tamanhoId: comTamanho.tamanhos[0]!.id });
      await lancar(comTamanho, 1, { tamanhoId: comTamanho.tamanhos[1]!.id });
      for (const opcao of [0, 1, 2, 3]) await lancar(combo, 1, comboDe(combo, opcao, 0));
      await lancar(comboAcabou, 1, comboDe(comboAcabou, 0, 0));
      await lancar(comboAcabou, 1, comboDe(comboAcabou, 2, 0));
      await lancar(refri, 2);
      await lancar(bom, 1);

      // O que mudou depois do lançamento.
      await salvarProduto(b, gerente, { id: desativado.id, ativo: false });
      await salvarProduto(b, gerente, { id: parteFora.id, ativo: false });
      await salvarGrupoDeAdicionais(b, gerente, { id: adicionais.id, itens: adicionais.itens.filter((x) => x.nome === "Bacon").map((x) => ({ id: x.id, nome: x.nome, precoCentavos: 350, maximoPorItem: 3 })) });
      await salvarProduto(b, gerente, { id: comTamanho.id, tamanhos: [{ id: comTamanho.tamanhos[1]!.id, nome: "G", acrescimoCentavos: 700 }] });
      await marcarAcabou(b, cozinheira, { produtoId: acabou.id });
      await marcarAcabou(b, cozinheira, { produtoId: comboAcabou.id });
      await sql`INSERT INTO horario_venda (unidade_id, canal, categoria_id, dia, modo) SELECT ${atendente.unidadeId}, 'loja', ${catFecha}, d, 'fechado' FROM generate_series(1, 7) d
        ON CONFLICT (unidade_id, canal, categoria_id, dia) DO UPDATE SET modo = 'fechado', inicio = NULL, fim = NULL`.execute(b);

      const c = await verPedido(b, atendente, pedidoId);
      const ACABOU = `"Que acabou" acabou: a produção marcou como esgotado.`;
      const FORA = (nome: string) => `"${nome}" está fora do horário de venda agora.`;
      const itens = c.rodadas[0]!.itens;
      expect(itens.map((i) => [i.nome, i.quantidade, i.unitarioCentavos, i.totalCentavos, i.detalhe.join(" | "), i.areas.join("+"), i.problema])).toEqual([
        ["Bom", 2, 1000, 2000, "", "cozinha", null],
        ["Desativado", 1, null, null, "", "cozinha", "Desativado: produto fora de venda."],
        ["Que acabou", 3, 1200, 3600, "", "cozinha", ACABOU],
        ["Do almoço", 1, 1300, 1300, "", "cafeteria", FORA("Do almoço")],
        ["Com extra", 1, 2100, 2100, "+ 2x Bacon", "cozinha", null],
        ["Com extra", 1, null, null, "", "cozinha", "Com extra: adicional não disponível para este produto."],
        ["Com tamanho", 1, null, null, "", "cozinha", "Com tamanho: tamanho não encontrado."],
        ["Com tamanho", 1, 2200, 2200, "G", "cozinha", null],
        ["Combo", 1, 3150, 3150, "Prato: Parte | Bebida: Refri", "cozinha", null],
        ["Combo", 1, null, null, "", "", "Prato: esta opção não está disponível. Escolha outra."],
        ["Combo", 1, 3150, 3150, "Prato: Que acabou | Bebida: Refri", "cozinha", ACABOU],
        ["Combo", 1, 3150, 3150, "Prato: Parte do almoço | Bebida: Refri", "cafeteria", FORA("Parte do almoço")],
        ["Combo que acabou", 1, 3250, 3250, "Prato: Parte | Bebida: Refri", "cozinha", `"Combo que acabou" acabou: a produção marcou como esgotado.`],
        // Dois impedimentos no mesmo item: aparece um só, o do produto de menor número (a parte nasceu antes do combo).
        ["Combo que acabou", 1, 3250, 3250, "Prato: Que acabou | Bebida: Refri", "cozinha", ACABOU],
        ["Refri", 2, 600, 1200, "", "", null],
        ["Bom", 1, 1000, 1000, "", "cozinha", null],
      ]);
      expect(c.contas).toMatchObject({ itens: 29350, total: 29350 });

      // A mesma resposta de conferir um item de cada vez (o que o lançamento e o envio fazem).
      for (const i of itens) {
        const sozinho = await calcularPrecoDoItem(b, i.produtoId, "loja", i.escolha).then(
          async (p) => ({ unitario: p.unitarioCentavos, detalhe: detalheDoPreco(p), problema: await impedimentoDeVenda(b, atendente.unidadeId!, "loja", [i.produtoId, ...p.combo.map((x) => x.produtoId)]) }),
          (e: unknown) => {
            if (!(e instanceof ErroDeRegra)) throw e;
            return { unitario: null, detalhe: [], problema: e.message };
          },
        );
        expect({ unitario: i.unitarioCentavos, detalhe: i.detalhe, problema: i.problema }, i.nome).toEqual(sozinho);
      }

      // A previsão de enviar agora: 12 unidades de 10 minutos na chapa e 2 no café, uma de cada vez (o que não tem preço fica fora).
      const previsao = (await estimativasDoPedido(b, atendente.unidadeId!, pedidoId)).seEnviarAgora!;
      expect([previsao.prontoS, ...previsao.areas.map((a) => `${a.area}: ${a.texto}`)]).toEqual([12 * 600 + 120, "cozinha: 115 a 125 min", "cafeteria: 10 a 20 min"]);
      expect(c.seEnviarAgora).toMatchObject({ texto: previsao.texto, pedidosAFrente: 0, areas: previsao.areas.map((a) => ({ area: a.area, texto: a.texto })) });
    });
  });

  it("a comanda não consulta o banco item por item: 2 ou 12 itens, o mesmo número de consultas", { timeout: 60_000 }, async () => {
    await comBancoSoDoTeste(db, "consultas", async (b) => {
      const { gerente, atendente, prato } = await cardapio(b);
      const x = await prato("Opção", 1000);
      const partes = [{ nome: "Prato", opcoes: [{ produtoId: x.id, acrescimoCentavos: 0 }] }];
      const consultas = async (quem: Ator, itens: number) => {
        const { pedidoId } = await abrirPedido(b, quem, { tipo: "balcao" });
        for (let i = 0; i < itens; i += 2) {
          await lancarItem(b, quem, { pedidoId, produtoId: (await prato(`Prato ${itens} ${i}`, 1000)).id, quantidade: 1 });
          const combo = await salvarProduto(b, gerente, { nome: `Combo ${itens} ${i}`, categoriaId: x.categoriaId, precoCentavos: 3000, combo: { partes } });
          await lancarItem(b, quem, { pedidoId, produtoId: combo.id, quantidade: 1, escolha: comboDe(combo, 0) });
        }
        const c = contando(b);
        expect((await verPedido(c.banco, quem, pedidoId)).rodadas[0]!.itens).toHaveLength(itens);
        return c.quantas();
      };
      expect(await consultas(atendente, 12)).toBe(await consultas(atendente, 2));
    });
  });
});
