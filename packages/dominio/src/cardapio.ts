/**
 * Cardápio para lançar pedido (tela "Novo pedido" do atendimento). Só leitura, sob a ação
 * `pedidos.lancar` (decisão 0011): produtos ativos de categorias ativas, com o preço da loja e o
 * tempo de preparo. Nunca custo, ficha técnica, preço de delivery nem outro dado interno.
 * Desde a E12 (decisão 0033) traz a situação de venda calculada (estoque, "acabou" e horário), sem o
 * número de porções.
 */
import type { Banco } from "@erp/banco";
import { gruposDeAdicionaisPorId } from "./adicionais";
import { vendavel, type EscolhasDoCardapio, type ItemDoCardapio } from "./cardapio-comum";
import { calcularDisponibilidade, type DisponibilidadeDoProduto } from "./disponibilidade";
import { type Canal } from "./horarios-comum";
import { acrescimoNoCanal, precoDoAdicionalNoCanal, precoNoCanal, type GrupoDeAdicionais, type Produto } from "./produtos-comum";
import { produtosPorIds } from "./produtos";
import { fotosAtivas } from "./fotos";
import { exigir, type Ator } from "./sessao";

export async function cardapioParaLancar(db: Banco, ator: Ator | null): Promise<ItemDoCardapio[]> {
  const quem = await exigir(db, ator, "pedidos.lancar", { tipo: "cardapio" });
  return cardapioDaUnidade(db, quem.unidadeId ?? null);
}

/**
 * O cardápio de uma unidade num canal (sem conferir quem pede: quem chama confere antes). Usado pelo
 * atendente e pela página da mesa (RC-20), com o preço da loja, e pela loja online (E26, decisão 0051), com o
 * preço e a disponibilidade do delivery (que desconta a margem de segurança dos itens críticos).
 */
export async function cardapioDaUnidade(
  db: Banco,
  unidadeId: number | null,
  canal: Canal = "loja",
  /**
   * `publico`: o app (loja online) e o totem, com a regra das 3 (`calcularDisponibilidade`). O atendente e a mesa, sem.
   * `cadaAdicionalUmaVez`: a tela que vende marca cada adicional uma vez (loja online, delivery, mesa e totem); o balcão e o
   * pendrive repetem até as "vezes por item" (revisão do PR 758).
   */
  conta: { publico?: boolean; cadaAdicionalUmaVez?: boolean } = {},
): Promise<ItemDoCardapio[]> {
  const quem = { unidadeId };
  const linhas = await db
    .selectFrom("produto as p")
    .innerJoin("categoria as c", "c.id", "p.categoria_id")
    .where("p.ativo", "=", true)
    .where("c.ativo", "=", true)
    .select([
      "p.id",
      "p.nome",
      "p.preco_centavos as precoCentavos",
      "p.tempo_preparo_min as tempoPreparoMin",
      "c.id as categoriaId",
      "c.nome as categoriaNome",
      "c.ordem as categoriaOrdem",
    ])
    .orderBy("c.ordem")
    .orderBy("c.id")
    .orderBy("p.ordem")
    .orderBy("p.nome")
    .orderBy("p.id")
    .execute();
  const fotos = await fotosAtivas(db, linhas.map((l) => l.id));
  // Sem unidade escolhida não há estoque nem horário para olhar: o lançamento é que recusa.
  const disp = quem.unidadeId ? await calcularDisponibilidade(db, { unidadeId: quem.unidadeId, canal, produtoIds: linhas.map((l) => l.id), publico: conta.publico === true, cadaAdicionalUmaVez: conta.cadaAdicionalUmaVez === true }) : new Map();
  const fuso = quem.unidadeId
    ? ((await db.selectFrom("unidade").select("fuso_horario").where("id", "=", quem.unidadeId).executeTakeFirst())?.fuso_horario ?? "America/Sao_Paulo")
    : "America/Sao_Paulo";
  const hora = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: fuso });
  // Tamanhos, adicionais e partes do combo (E13): o atendente escolhe antes de lançar.
  const produtos = new Map((await produtosPorIds(db, linhas.map((l) => l.id))).map((p) => [p.id, p]));
  const idsDasOpcoes = [...new Set([...produtos.values()].flatMap((p) => p.combo?.partes.flatMap((pt) => pt.opcoes.map((o) => o.produtoId)) ?? []))];
  const opcoes = new Map((await produtosPorIds(db, idsDasOpcoes.filter((i) => !produtos.has(i)))).map((p) => [p.id, p]));
  for (const [k, v] of produtos) opcoes.set(k, v);
  const grupos = new Map((await gruposDeAdicionaisPorId(db, [...produtos.values()].flatMap((p) => p.gruposAdicionais))).map((g) => [g.id, g]));
  const dispDasOpcoes: Map<number, DisponibilidadeDoProduto> = quem.unidadeId
    ? await calcularDisponibilidade(db, { unidadeId: quem.unidadeId, canal, produtoIds: idsDasOpcoes.filter((i) => !disp.has(i)), publico: conta.publico === true, cadaAdicionalUmaVez: conta.cadaAdicionalUmaVez === true })
    : new Map();
  for (const [k, v] of disp) dispDasOpcoes.set(k, v);
  return linhas.map((l) => ({
    id: l.id,
    nome: l.nome,
    categoria: { id: l.categoriaId, nome: l.categoriaNome, ordem: l.categoriaOrdem },
    precoCentavos: produtos.get(l.id) ? precoNoCanal(produtos.get(l.id)!, canal) : l.precoCentavos,
    fotoId: fotos.get(l.id) ?? null,
    tempoPreparoMin: l.tempoPreparoMin,
    situacao: disp.get(l.id)?.situacao ?? "disponivel",
    voltaAs: disp.get(l.id)?.horario?.abreAs ? hora.format(new Date(disp.get(l.id)!.horario!.abreAs!)) : null,
    escolhas: escolhasDo(produtos.get(l.id), grupos, opcoes, dispDasOpcoes, canal),
  }));
}

/** O que escolher num produto (nulo = simples). Só o que está ativo; preços do canal. */
function escolhasDo(
  p: Produto | undefined,
  grupos: Map<number, GrupoDeAdicionais>,
  opcoes: Map<number, Produto>,
  disp: Map<number, DisponibilidadeDoProduto>,
  canal: Canal,
): EscolhasDoCardapio | null {
  if (!p) return null;
  const d = disp.get(p.id);
  const oferecidos = p.gruposAdicionais.map((id) => grupos.get(id)).filter((g): g is GrupoDeAdicionais => !!g && g.ativo);
  const x: EscolhasDoCardapio = {
    tamanhos: p.tamanhos.map((t) => ({ id: t.id, nome: t.nome, acrescimoCentavos: acrescimoNoCanal(t, canal), esgotado: !!d?.tamanhosEsgotados.includes(t.id) })),
    grupos: oferecidos.map((g) => ({
      id: g.id,
      nome: g.nome,
      minimo: g.minimo,
      maximo: g.maximo,
      itens: g.itens
        .filter((a) => a.ativo)
        .map((a) => ({ id: a.id, nome: a.nome, precoCentavos: precoDoAdicionalNoCanal(a, canal), maximoPorItem: a.maximoPorItem, esgotado: !!d?.adicionaisEsgotados.includes(a.id) })),
    })),
    combo: p.combo
      ? p.combo.partes.map((parte) => ({
          id: parte.id,
          nome: parte.nome,
          opcoes: parte.opcoes.map((o) => {
            const op = opcoes.get(o.produtoId);
            const t = op && o.tamanhoId !== null ? op.tamanhos.find((y) => y.id === o.tamanhoId) : undefined;
            const existe = !!op && op.ativo && !op.combo && op.id !== p.id && (o.tamanhoId === null ? op.tamanhos.length === 0 : t !== undefined);
            // Dentro do combo, os grupos do produto não são perguntados: vale a situação dele como opção (revisão do PR 758).
            const situacao = disp.get(o.produtoId)?.situacaoNoCombo ?? "disponivel";
            const tamanhoEsgotado = t !== undefined && !!disp.get(o.produtoId)?.tamanhosEsgotados.includes(t.id);
            return {
              id: o.id,
              nome: op ? (t ? `${op.nome} (${t.nome})` : op.nome) : "Opção indisponível",
              acrescimoCentavos: acrescimoNoCanal(o, canal),
              vendavel: existe && vendavel(situacao) && !tamanhoEsgotado,
            };
          }),
        }))
      : null,
  };
  return x.tamanhos.length || x.grupos.length || x.combo ? x : null;
}
