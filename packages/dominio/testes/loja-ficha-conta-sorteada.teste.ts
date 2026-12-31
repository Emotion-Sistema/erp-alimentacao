/**
 * Segurança S5, revisão do PR 764 (L1 e L3): a conta da ficha no banco (loja_consumo_da_rodada, migração 0211) é a MESMA do
 * código (montarConsumo, pedidos.ts), em rodadas SORTEADAS com semente fixa, e o arredondamento do banco é exato.
 * - L1: 200 rodadas com 1 a 4 itens de um cardápio que tem de tudo: rendimentos que não dividem exato, itens opcionais na
 *   ficha, preparo da casa (completo e incompleto), tamanho com e sem ficha própria, adicionais com e sem ficha (e com item
 *   opcional), adicional de ingrediente de outra área (sai pela área do tipo do item), combo com adicionais (no combo o
 *   adicional sai pela área do ingrediente, não pela das partes), produto sem tipo, ficha pendente e produto sem ficha. Fica
 *   vermelho quando o ingrediente opcional deixa de baixar e quando o adicional sai pela área errada (sabotagens do diário de
 *   30/12/2026).
 * - L3: o arredondamento (loja_fracao_em_q4) contra o do código (q4DaFracao), com denominadores enormes; o floor(x / y) de
 *   antes errava exatamente nesses.
 * - S6 (0213): o detalhamento do consumo (pedido_item_consumo) linha a linha, nas mesmas rodadas.
 * Contra PostgreSQL real, só dados fictícios. Cada rodada é gravada numa transação que volta no fim (nada fica).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  Fracao,
  montarConsumo,
  q4DaFracao,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  textoQ4,
  type Ator,
  type ItemDaRodada,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let atendente: Ator;
let pedidoId: number;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} Sorteio ${s} ${++n}`;

/** O gerador da sorte com semente fixa (mulberry32): a mesma sequência em toda execução. */
function sorteador(semente: number) {
  let a = semente >>> 0;
  const proximo = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { ate: (max: number) => Math.floor(proximo() * max), um: <T>(lista: readonly T[]) => lista[Math.floor(proximo() * lista.length)]! };
}
const SEMENTE = 20261230;
const RODADAS = 200;

type Produto = { id: number; tamanhos: { id: number }[]; combo?: { partes: { id: number; opcoes: { id: number }[] }[] } | null };
const vendaveis: { produto: Produto; tamanhos: boolean; adicionais: boolean }[] = [];
let grupo: Awaited<ReturnType<typeof salvarGrupoDeAdicionais>>;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, socio, { nome: nome("Sorteio") })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: nome("Chapa"), area: "cozinha" })).id;
  const bar = (await salvarTipoDeProducao(db, socio, { nome: nome("Bar"), area: "cafeteria" })).id;
  const ing: number[] = [];
  for (const [k, u, area] of [
    ["carne", "g", "cozinha"],
    ["pao", "un", "cozinha"],
    ["queijo", "g", "cozinha"],
    ["bacon", "g", "cozinha"],
    ["leite", "ml", "cafeteria"],
    ["cafe", "g", "cafeteria"],
  ] as const) {
    const id = (await salvarIngrediente(db, socio, { nome: nome(k), unidadeBase: u, area })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: id, quantidade: "1000", local: "em_uso", valorCentavos: 1_000 }] });
    ing.push(id);
  }
  const [carne, pao, queijo, bacon, leite, cafe] = ing as [number, number, number, number, number, number];
  type ItemDaReceita = { ingredienteId?: number; preparoId?: number; quantidade: string; opcional?: boolean };
  const receita = (rende: string, itens: ItemDaReceita[], pendencias?: string[]) => ({ rende, itens, ...(pendencias ? { pendencias } : {}) });
  const molho = (await salvarFicha(db, socio, { tipo: "preparo", nome: nome("Molho"), unidadeRendimento: "g", receita: receita("700", [{ ingredienteId: queijo, quantidade: "300" }, { ingredienteId: leite, quantidade: "450" }]) })).resumo.id;
  const ruim = (await salvarFicha(db, socio, { tipo: "preparo", nome: nome("Ruim"), unidadeRendimento: "g", receita: receita("100", [{ ingredienteId: cafe, quantidade: "50" }], ["Conferir"]) })).resumo.id;
  grupo = await salvarGrupoDeAdicionais(db, socio, {
    nome: nome("Extras"),
    maximo: 4,
    itens: [
      { nome: "Bacon", precoCentavos: 300, maximoPorItem: 3 },
      { nome: "Sem ficha", precoCentavos: 100, maximoPorItem: 2 },
      { nome: "Leite", precoCentavos: 200, maximoPorItem: 2 },
    ],
  });
  await salvarFicha(db, socio, { tipo: "adicional", adicionalId: grupo.itens[0]!.id, receita: receita("3", [{ ingredienteId: bacon, quantidade: "20" }, { ingredienteId: queijo, quantidade: "1.5", opcional: true }]) });
  await salvarFicha(db, socio, { tipo: "adicional", adicionalId: grupo.itens[2]!.id, receita: receita("1", [{ ingredienteId: leite, quantidade: "30" }]) });
  const produto = async (dados: Record<string, unknown>, ficha: ReturnType<typeof receita> | null, flags: { tamanhos?: boolean; adicionais?: boolean } = {}) => {
    const p = (await salvarProduto(db, socio, { nome: nome("Produto"), categoriaId: cat, precoCentavos: 1000, tempoPreparoMin: 5, tipoProducaoId: chapa, ...dados })) as Produto;
    if (ficha) await salvarFicha(db, socio, { tipo: "produto", produtoId: p.id, receita: ficha });
    vendaveis.push({ produto: p, tamanhos: flags.tamanhos ?? false, adicionais: flags.adicionais ?? false });
    return p;
  };
  const burger = await produto({ gruposAdicionais: [grupo.id] }, receita("1", [{ ingredienteId: carne, quantidade: "150" }, { ingredienteId: pao, quantidade: "1" }, { ingredienteId: queijo, quantidade: "12.5", opcional: true }]), { adicionais: true });
  await produto({}, receita("3", [{ ingredienteId: carne, quantidade: "100" }, { preparoId: molho, quantidade: "35" }]));
  await produto({ tipoProducaoId: bar }, receita("7", [{ ingredienteId: cafe, quantidade: "18" }, { ingredienteId: leite, quantidade: "200", opcional: true }]));
  const cafeSemTipo = await produto({ tipoProducaoId: null, tempoPreparoMin: null }, receita("0.5", [{ ingredienteId: cafe, quantidade: "0.3" }]));
  await produto({}, receita("1", [{ preparoId: ruim, quantidade: "10" }, { ingredienteId: carne, quantidade: "10" }]));
  await produto({}, receita("1", [{ ingredienteId: carne, quantidade: "90" }], ["Pendente"]));
  await produto({}, null);
  const pizza = await produto({ tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }], gruposAdicionais: [grupo.id] }, receita("1", [{ ingredienteId: queijo, quantidade: "100" }]), { tamanhos: true, adicionais: true });
  await salvarFicha(db, socio, { tipo: "tamanho", tamanhoId: pizza.tamanhos[0]!.id, receita: receita("6", [{ ingredienteId: queijo, quantidade: "250" }, { ingredienteId: bacon, quantidade: "5", opcional: true }]) });
  // O combo (sem tipo de produção, como o cadastro exige) tem adicionais: no combo, o adicional sai pela área do ingrediente, e
  // não pela das partes (a primeira parte é do bar, na cafeteria; o bacon e o queijo são da cozinha).
  const cappuccino = await produto({ tipoProducaoId: bar }, receita("1", [{ ingredienteId: cafe, quantidade: "9" }, { ingredienteId: leite, quantidade: "120" }]));
  await produto(
    {
      tipoProducaoId: null,
      tempoPreparoMin: null,
      gruposAdicionais: [grupo.id],
      combo: {
        partes: [
          { nome: "Bebida", opcoes: [{ produtoId: cappuccino.id, acrescimoCentavos: 0 }, { produtoId: cafeSemTipo.id, acrescimoCentavos: 0 }] },
          { nome: "Lanche", opcoes: [{ produtoId: burger.id, acrescimoCentavos: 0 }, { produtoId: pizza.id, tamanhoId: pizza.tamanhos[0]!.id, acrescimoCentavos: 0 }, { produtoId: pizza.id, tamanhoId: pizza.tamanhos[1]!.id, acrescimoCentavos: 100 }] },
        ],
      },
    },
    null,
    { adicionais: true },
  );
  pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
}, 180_000);
afterAll(async () => {
  await abrirSempre(db);
  await db.destroy();
});

/** Uma escolha válida, sorteada, para o produto. */
function escolhaSorteada(sorte: ReturnType<typeof sorteador>, v: (typeof vendaveis)[number]): Record<string, unknown> {
  const e: Record<string, unknown> = {};
  if (v.tamanhos) e.tamanhoId = sorte.um(v.produto.tamanhos).id;
  if (v.adicionais) {
    const adicionais: { id: number; quantidade: number }[] = [];
    let total = 0;
    for (const a of grupo.itens) {
      const q = sorte.ate(3);
      if (q > 0 && total + q <= 4 && q <= (a === grupo.itens[0] ? 3 : 2)) {
        adicionais.push({ id: a.id, quantidade: q });
        total += q;
      }
    }
    if (adicionais.length) e.adicionais = adicionais;
  }
  if (v.produto.combo) e.combo = v.produto.combo.partes.map((p) => ({ parteId: p.id, opcaoId: sorte.um(p.opcoes).id }));
  return e;
}

type Linha = { chave: string; area: string; q: string };
const emOrdem = (l: Linha[]) => [...l].sort((a, b) => a.chave.localeCompare(b.chave) || a.area.localeCompare(b.area));
const VOLTA = new Error("volta a transação de propósito");

describe("L1: a conta do banco é a do código em rodadas sorteadas", () => {
  it(`${RODADAS} rodadas sorteadas (semente ${SEMENTE}): o banco e o código pedem o mesmo do estoque`, { timeout: 240_000 }, async () => {
    const sorte = sorteador(SEMENTE);
    let comAlgo = 0;
    for (let r = 0; r < RODADAS; r++) {
      const quantos = 1 + sorte.ate(4);
      const itens = Array.from({ length: quantos }, () => {
        const v = sorte.um(vendaveis);
        return { produtoId: v.produto.id, quantidade: 1 + sorte.ate(5), escolha: escolhaSorteada(sorte, v) };
      });
      let codigo: Linha[] = [];
      let banco: Linha[] = [];
      let detalheDoCodigo: string[] = [];
      let detalheDoBanco: string[] = [];
      await db
        .transaction()
        .execute(async (trx) => {
          const rodadaId = (
            await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por)
              VALUES (${pedidoId}, (SELECT coalesce(max(numero), 0) + 1 FROM pedido_rodada WHERE pedido_id = ${pedidoId}), ${atendente.usuarioId}) RETURNING id`.execute(trx)
          ).rows[0]!.id;
          const gravados: ItemDaRodada[] = [];
          for (const i of itens) {
            const id = (
              await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por)
                VALUES (${rodadaId}, ${i.produtoId}, ${i.quantidade}, ${JSON.stringify(i.escolha)}::jsonb, ${atendente.usuarioId}) RETURNING id`.execute(trx)
            ).rows[0]!.id;
            gravados.push({ id, produto_id: i.produtoId, quantidade: i.quantidade, escolha: i.escolha, observacao: null, cliente: null });
          }
          const { paraBaixar, linhas } = await montarConsumo(trx, "delivery", gravados, false);
          // O detalhamento (pedido_item_consumo), linha a linha (0213, Segurança S6): o do código e o do banco, sem o motivo.
          const linhaDoDetalhe = (x: unknown[]) => JSON.stringify(x);
          detalheDoCodigo = linhas
            .map((l) =>
              linhaDoDetalhe([l.pedidoItemId, l.produtoId, l.adicionalId, l.fichaId, l.versaoId, l.ref?.ingredienteId ?? null, l.ref?.preparoId ?? null, l.ref?.area ?? null, l.f ? `${l.f.n}/${l.f.d}` : null, l.semBaixa]),
            )
            .sort();
          detalheDoBanco = (
            await sql<{ d: unknown[] }>`
              SELECT json_build_array(c.pedido_item_id, c.produto_id, c.adicional_id, c.ficha_id, c.ficha_versao_id, c.ingrediente_id, c.preparo_id, c.area,
                CASE WHEN c.num IS NULL THEN NULL ELSE c.num::text || '/' || c.den::text END, c.sem_baixa) AS d
              FROM pedido_item i CROSS JOIN LATERAL loja_consumo_do_item(i.id) c WHERE i.rodada_id = ${rodadaId}`.execute(trx)
          ).rows
            .map((x) => linhaDoDetalhe(x.d))
            .sort();
          codigo = emOrdem(
            paraBaixar.map((x) => ({
              chave: x.ingredienteId !== undefined ? `i${x.ingredienteId}` : `p${x.preparoId}`,
              area: x.area!,
              q: textoQ4(q4DaFracao(x.quantidade as Fracao)),
            })),
          );
          banco = emOrdem(
            (
              await sql<{ i: number | null; p: number | null; area: string; q: string }>`
                SELECT ingrediente_id AS i, preparo_id AS p, area, quantidade::text AS q FROM loja_consumo_da_rodada(${rodadaId})`.execute(trx)
            ).rows.map((x) => ({ chave: x.i !== null ? `i${x.i}` : `p${x.p}`, area: x.area, q: textoQ4(BigInt(x.q.replace(".", ""))) })),
          );
          throw VOLTA;
        })
        .catch((e: unknown) => {
          if (e !== VOLTA) throw e;
        });
      expect(banco, `rodada ${r + 1}: ${JSON.stringify(itens)}`).toEqual(codigo);
      expect(detalheDoBanco, `detalhamento da rodada ${r + 1}: ${JSON.stringify(itens)}`).toEqual(detalheDoCodigo);
      if (codigo.length) comAlgo++;
    }
    // O sorteio não ficou trivial: a maioria das rodadas baixa alguma coisa.
    expect(comAlgo).toBeGreaterThan(RODADAS / 2);
  });
});

describe("L3: o arredondamento do banco é o do código (a conta isolada)", () => {
  const doBanco = async (num: bigint, den: bigint) =>
    (await sql<{ q: string }>`SELECT round(loja_fracao_em_q4(${num.toString()}::numeric, ${den.toString()}::numeric), 4)::text AS q`.execute(db)).rows[0]!.q;
  const doCodigo = (num: bigint, den: bigint) => {
    const v = q4DaFracao(new Fracao(num, den));
    const neg = v < 0n;
    const a = neg ? -v : v;
    return `${neg ? "-" : ""}${a / 10000n}.${(a % 10000n).toString().padStart(4, "0")}`;
  };

  it("logo abaixo do meio, com denominador enorme: o banco arredonda para baixo, como o código (o floor(x / y) de antes errava)", async () => {
    // num / den = (2k + 1) / 20000 - 1 / den: um fio abaixo de k,5 dez-milésimos.
    const M = 10n ** 36n;
    const k = 3n;
    const den = 20000n * M;
    const num = (2n * k + 1n) * M - 1n;
    expect(doCodigo(num, den)).toBe("0.0003");
    expect(await doBanco(num, den)).toBe("0.0003");
    // A conta de antes (floor da divisão do numeric) dava 0.0004 aqui.
    const antes = (await sql<{ q: string }>`SELECT floor((2 * ${num.toString()}::numeric * 10000 + ${den.toString()}::numeric) / (2 * ${den.toString()}::numeric))::text AS q`.execute(db)).rows[0]!.q;
    expect(antes).toBe("4");
    // Exatamente no meio: para cima.
    expect(await doBanco((2n * k + 1n) * M, den)).toBe("0.0004");
  });

  it("500 frações sorteadas (semente fixa), de pequenas a enormes, positivas e negativas: o banco e o código dão o mesmo", async () => {
    const sorte = sorteador(SEMENTE + 1);
    const grande = () => {
      let v = 0n;
      const digitos = 1 + sorte.ate(45);
      for (let i = 0; i < digitos; i++) v = v * 10n + BigInt(sorte.ate(10));
      return v;
    };
    for (let i = 0; i < 500; i++) {
      const den = grande() + 1n;
      const num = (sorte.ate(2) ? -1n : 1n) * grande();
      expect(await doBanco(num, den), `${num}/${den}`).toBe(doCodigo(num, den));
    }
  });
});
