import { randomUUID } from "node:crypto";
import type { Banco } from "@erp/banco";
import { registrarEntrada, salvarFicha, salvarGrupoDeAdicionais, salvarIngrediente, salvarProduto, type Ator } from "../src/index";

/**
 * O caso 1 da revisão do PR 758, para conferir cada canal com o cardápio dele: um produto com grupo obrigatório de mínimo 2 em que
 * só o Molho A ("até 2 vezes") tem estoque; o Molho B, não. O balcão (e o pendrive) monta 2x o A; a loja online, o delivery, a mesa e
 * o totem marcam cada adicional uma vez e não montam: o produto sai esgotado ali. Só dados fictícios.
 */
export async function produtoComDoisMolhos(db: Banco, ator: Ator, extra: Record<string, unknown>): Promise<{ id: number; nome: string }> {
  const s = randomUUID().slice(0, 6);
  const ingrediente = async (nome: string) => (await salvarIngrediente(db, ator, { nome: `${nome} ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  const molhoA = await ingrediente("Molho A");
  const molhoB = await ingrediente("Molho B");
  const queijo = await ingrediente("Queijo");
  await registrarEntrada(db, ator, { itens: [molhoA, queijo].map((ingredienteId) => ({ ingredienteId, quantidade: "1000", local: "em_uso" as const, valorCentavos: 1000 })) });
  const g = await salvarGrupoDeAdicionais(db, ator, {
    nome: `Dois molhos ${s}`,
    minimo: 2,
    maximo: 2,
    itens: [
      { nome: "Molho A", precoCentavos: 200, maximoPorItem: 2 },
      { nome: "Molho B", precoCentavos: 300 },
    ],
  });
  await salvarFicha(db, ator, { tipo: "adicional", adicionalId: g.itens[0]!.id, receita: { rende: "1", itens: [{ ingredienteId: molhoA, quantidade: "10" }] } });
  await salvarFicha(db, ator, { tipo: "adicional", adicionalId: g.itens[1]!.id, receita: { rende: "1", itens: [{ ingredienteId: molhoB, quantidade: "10" }] } });
  const nome = `Dois molhos ${s}`;
  const p = await salvarProduto(db, ator, { nome, precoCentavos: 2500, gruposAdicionais: [g.id], ...extra });
  await salvarFicha(db, ator, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: queijo, quantidade: "20" }] } });
  return { id: p.id, nome };
}
