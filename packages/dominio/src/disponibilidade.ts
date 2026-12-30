/**
 * Disponibilidade para venda (E12; RC-09 seção 2 e 2a; decisão 0033).
 *
 * O que cada canal pode vender é CALCULADO, nunca digitado: para cada produto, quantas porções ainda
 * dá para vender = o menor (livre para venda do item do estoque ÷ quanto a ficha gasta), olhando
 * todos os itens da ficha (do tamanho ou do produto), os adicionais obrigatórios e, no combo, cada
 * parte (vale a melhor opção). Livre para venda: L = F - B - R (em uso + guardado, sem bloqueado nem
 * vencido, menos o reservado ativo); no delivery, menos a margem de segurança do item.
 * Preparo da casa conta o que está PRONTO (o saldo do preparo), nunca a matéria-prima crua.
 * Ficha ausente, desligada ou com pendência não limita (como não baixa: decisão 0031 item 6).
 *
 * Além do estoque: o botão "acabou" da produção (sai de todos os canais) e o horário de venda do
 * canal e da categoria (`situacao_de_venda`, migração 0010).
 *
 * O número é informação, não garantia: a verificação que vale é a da transação do pedido (RC-01).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { gruposDeAdicionaisPorId } from "./adicionais";
import { auditar } from "./auditoria";
import type { SituacaoDoProduto } from "./cardapio-comum";
import { criarAviso } from "./avisos";
import { type AreaEstoque } from "./cadastros";
import { ErroDeRegra } from "./erros";
import { quemCuidaDaArea } from "./estoque-reposicao-estado";
import { q4, q4DoBanco, textoQ4 } from "./estoque-comum";
import { consumosDiretosDasFichas } from "./fichas";
import { Fracao } from "./fichas-comum";
import { type Canal } from "./horarios-comum";
import { type Produto } from "./produtos-comum";
import { produtosPorIds } from "./produtos";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

/** Até quantas porções o atendente vê o selo "últimas unidades" (hipótese da decisão 0033). */
export const ULTIMAS_UNIDADES = 3;


export type DisponibilidadeDoProduto = {
  produtoId: number;
  situacao: SituacaoDoProduto;
  /** Porções que ainda dá para vender (nulo = sem limite: sem ficha completa). Uso interno: não mostrar a quem conta às cegas. */
  porcoes: number | null;
  /** Fora do horário: motivo do banco (unidade_fechada, cozinha_fechada...) e quando abre, se houver. */
  horario: { motivo: string; abreAs: string | null } | null;
  /** Tamanhos esgotados (sem estoque para nenhuma porção). */
  tamanhosEsgotados: number[];
  /** Adicionais esgotados (o grupo segue oferecendo os outros). */
  adicionaisEsgotados: number[];
  /**
   * A situação do produto como OPÇÃO de um combo (revisão do PR 758, decisão do coordenador): no combo, os grupos próprios do
   * produto não são perguntados, nem cobrados, nem baixados; vale só a ficha dele (a mesma conta das porções do combo), o "acabou"
   * e o horário. O cardápio, o carrinho, a conferência do Pagar, a mesa e o totem usam esta na parte do combo.
   */
  situacaoNoCombo: SituacaoDoProduto;
  /**
   * A regra das 3 (ideia aceita pelo responsável em 25/12/2026; migração 0159): só na conta PÚBLICA (o app e o totem), as porções
   * que a categoria guarda para o balcão e a mesa. Com ela, `porcoes` já vem sem essas (o que o app e o totem podem vender).
   */
  guardadasParaOBalcao?: number;
};

const MAIOR_ID = 2_147_483_647;
const idValido = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= MAIOR_ID;

type ConsumoPorItem = { ref: string; area: AreaEstoque; f: Fracao }[];

/**
 * Quantas porções um grupo obrigatório deixa montar (RC-09; revisão do PR 758). Cada porção pede `minimo` escolhas; a opção que
 * entra até `vezes` vezes oferece uma "vez" por repetição, e a j-ésima vez dela rende as porções dela divididas por j (a mesma
 * ficha, j vezes na porção). As porções do grupo são as da `minimo`-ésima melhor vez: com mínimo 1, a melhor opção (como sempre);
 * com cada adicional uma vez, a N-ésima melhor opção. Sem vezes que bastem para o mínimo: 0. `porcoes` nulo: sem limite.
 */
export function porcoesDoGrupo(opcoes: readonly { porcoes: number | null; vezes: number }[], minimo: number): number | null {
  const vezes: (number | null)[] = [];
  for (const o of opcoes) {
    if (o.porcoes === 0) continue;
    for (let j = 1; j <= Math.max(1, o.vezes); j++) {
      const v = o.porcoes === null ? null : Math.floor(o.porcoes / j);
      if (v === 0) break;
      vezes.push(v);
    }
  }
  if (vezes.length < minimo) return 0;
  // Do melhor para o pior (nulo, sem limite, primeiro).
  vezes.sort((x, y) => (x === null ? -1 : y === null ? 1 : y - x));
  return vezes[minimo - 1]!;
}

/**
 * Disponibilidade de todos os produtos ativos (ou dos pedidos) no canal, agora. Só leitura; quem
 * chama já conferiu a permissão.
 */
export async function calcularDisponibilidade(
  db: Banco,
  /**
   * `publico` (regra das 3): a conta do app e do totem. O produto de categoria com "esconder do app e do totem com X ou menos"
   * guarda as últimas X porções para o balcão e a mesa (que vendem até acabar): com X ou menos, esgotado; acima, só o que passa
   * de X. Balcão, mesa e as telas internas chamam sem ela.
   *
   * `cadaAdicionalUmaVez`: como a tela que vende monta a escolha obrigatória (revisão do PR 758, decisão do coordenador). Na loja
   * online, no delivery, na mesa e no totem cada adicional é uma caixa de marcar (uma vez); no balcão (e no vídeo do pendrive, que
   * mostra o cardápio do balcão) o atendente repete até as "vezes por item". Sem ela: a regra do balcão.
   */
  a: { unidadeId: number; canal: Canal; produtoIds?: number[]; publico?: boolean; cadaAdicionalUmaVez?: boolean },
): Promise<Map<number, DisponibilidadeDoProduto>> {
  const ids = a.produtoIds
    ? a.produtoIds.filter(idValido)
    : (await sql<{ id: number }>`SELECT p.id FROM produto p JOIN categoria c ON c.id = p.categoria_id WHERE p.ativo AND c.ativo ORDER BY p.id`.execute(db)).rows.map((r) => r.id);
  const saida = new Map<number, DisponibilidadeDoProduto>();
  if (!ids.length) return saida;
  const produtos = await produtosPorIds(db, ids);
  // Opções dos combos (produtos que podem estar fora da lista pedida).
  const opcoesIds = [...new Set(produtos.flatMap((p) => p.combo?.partes.flatMap((pt) => pt.opcoes.map((o) => o.produtoId)) ?? []))].filter(
    (i) => !produtos.some((p) => p.id === i),
  );
  const todos = new Map([...produtos, ...(await produtosPorIds(db, opcoesIds))].map((p) => [p.id, p]));
  const grupos = new Map((await gruposDeAdicionaisPorId(db, [...todos.values()].flatMap((p) => p.gruposAdicionais))).map((g) => [g.id, g]));

  // Fichas ativas de produtos, tamanhos e adicionais.
  const prodIds = [...todos.keys()];
  const tamIds = [...todos.values()].flatMap((p) => p.tamanhos.map((t) => t.id));
  const adIds = [...grupos.values()].flatMap((g) => g.itens.filter((i) => i.ativo).map((i) => i.id));
  const fichas = await sql<{ id: number; tipo: "produto" | "tamanho" | "adicional"; alvo: number }>`
    SELECT id, tipo, coalesce(produto_id, tamanho_id, adicional_id) AS alvo FROM ficha WHERE ativo AND (
      (tipo = 'produto' AND produto_id = ANY(${prodIds}::int[])) OR (tipo = 'tamanho' AND tamanho_id = ANY(${tamIds}::int[]))
      OR (tipo = 'adicional' AND adicional_id = ANY(${adIds}::int[])))`.execute(db);
  const fichaDe = new Map(fichas.rows.map((f) => [`${f.tipo}:${f.alvo}`, f.id]));
  const consumos = await consumosDiretosDasFichas(
    db,
    fichas.rows.map((f) => f.id),
  );

  // Área de cada produto (a do tipo de produção) e a área padrão de cada item do estoque.
  const areaDoProduto = new Map(
    (
      await sql<{ id: number; area: AreaEstoque | null }>`
        SELECT p.id, t.area FROM produto p LEFT JOIN tipo_producao t ON t.id = p.tipo_producao_id WHERE p.id = ANY(${prodIds}::int[])`.execute(db)
    ).rows.map((x) => [x.id, x.area ?? undefined]),
  );
  const refs = new Set<string>();
  for (const c of consumos.values()) for (const x of c ?? []) refs.add(x.ingredienteId !== null ? `i${x.ingredienteId}` : `p${x.preparoId}`);
  const ings = [...refs].filter((r) => r.startsWith("i")).map((r) => Number(r.slice(1)));
  const preps = [...refs].filter((r) => r.startsWith("p")).map((r) => Number(r.slice(1)));
  const itemDa = new Map<string, { itemId: number | null; area: AreaEstoque }>();
  if (ings.length)
    for (const x of (
      await sql<{ id: number; area: AreaEstoque; item: number | null }>`
        SELECT g.id, g.area_estoque AS area, e.id AS item FROM ingrediente g LEFT JOIN estoque_item e ON e.ingrediente_id = g.id WHERE g.id = ANY(${ings}::int[])`.execute(db)
    ).rows)
      itemDa.set(`i${x.id}`, { itemId: x.item, area: x.area });
  if (preps.length) {
    const r = await sql<{ id: number; area: AreaEstoque | null; item: number | null }>`
      SELECT f.id, e.area_preparo AS area, e.id AS item FROM ficha f LEFT JOIN estoque_item e ON e.preparo_id = f.id WHERE f.id = ANY(${preps}::int[])`.execute(db);
    for (const x of r.rows) itemDa.set(`p${x.id}`, { itemId: x.item, area: x.area ?? "cozinha" });
  }

  // L = F - B - R por item e área (e, no delivery, menos a margem do item).
  const itemIds = [...new Set([...itemDa.values()].flatMap((x) => (x.itemId ? [x.itemId] : [])))];
  const livre = new Map<string, bigint>();
  if (itemIds.length) {
    const f = await sql<{ item_id: number; area: AreaEstoque; q: string }>`
      SELECT s.item_id, s.area, sum(s.quantidade)::text AS q FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
      WHERE s.item_id = ANY(${itemIds}::int[]) AND s.local IN ('em_uso', 'guardado') AND NOT s.bloqueado AND s.quantidade > 0
        AND NOT coalesce(l.validade < hoje_na_loja(), false)
      GROUP BY s.item_id, s.area`.execute(db);
    for (const x of f.rows) livre.set(`${x.item_id}:${x.area}`, q4DoBanco(x.q));
    const r = await sql<{ item_id: number; area: AreaEstoque; q: string }>`
      SELECT l.item_id, l.area, sum(l.quantidade)::text AS q
      FROM estoque_reserva r JOIN estoque_reserva_linha l ON l.reserva_id = r.id
      WHERE r.expira_em > now() AND r.expira_em > clock_timestamp() AND l.item_id = ANY(${itemIds}::int[])
        AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim x WHERE x.reserva_id = r.id)
      GROUP BY l.item_id, l.area`.execute(db);
    for (const x of r.rows) livre.set(`${x.item_id}:${x.area}`, (livre.get(`${x.item_id}:${x.area}`) ?? 0n) - q4DoBanco(x.q));
    if (a.canal === "delivery") {
      const m = await margensOnline(db, itemIds);
      for (const [k, v] of livre) {
        const item = Number(k.split(":")[0]);
        livre.set(k, v - (m.get(item) ?? 0n));
      }
    }
  }

  /** Consumo de uma ficha por porção, por item do estoque e área (a da produção do produto, ou a do item). */
  const consumoDa = (fichaId: number | undefined, areaDaProducao: AreaEstoque | undefined): ConsumoPorItem | null => {
    if (fichaId === undefined) return null;
    const c = consumos.get(fichaId);
    if (!c) return null;
    return c.map((x) => {
      const ref = x.ingredienteId !== null ? `i${x.ingredienteId}` : `p${x.preparoId}`;
      return { ref, area: areaDaProducao ?? itemDa.get(ref)?.area ?? "cozinha", f: Fracao.deTexto(x.exata) };
    });
  };
  /** Porções que o livre cobre (nulo = sem limite). Itens repetidos somam antes. */
  const porcoesDe = (c: ConsumoPorItem | null): number | null => {
    if (!c) return null;
    const soma = new Map<string, { ref: string; area: AreaEstoque; f: Fracao }>();
    for (const x of c) {
      const k = `${x.ref}:${x.area}`;
      const atual = soma.get(k);
      if (atual) atual.f = atual.f.mais(x.f);
      else soma.set(k, { ...x });
    }
    let menor: number | null = null;
    for (const x of soma.values()) {
      if (x.f.n <= 0n) continue;
      const it = itemDa.get(x.ref);
      const l = it?.itemId ? (livre.get(`${it.itemId}:${x.area}`) ?? 0n) : 0n;
      // porções = piso(L / (f x 10000)), com L em dez-milésimos.
      const p = l <= 0n ? 0n : (l * x.f.d) / (x.f.n * 10_000n);
      const n = p > 1_000_000n ? 1_000_000 : Number(p);
      menor = menor === null ? n : Math.min(menor, n);
    }
    return menor;
  };
  const min = (a1: number | null, b: number | null) => (a1 === null ? b : b === null ? a1 : Math.min(a1, b));
  /** Melhor de duas opções (nulo = sem limite, ganha sempre). */
  const max = (a1: number | null, b: number | null) => (a1 === null || b === null ? null : Math.max(a1, b));

  const acabou = await produtosQueAcabaram(db, a.unidadeId);
  const horarios = new Map(
    (
      await sql<{ categoria_id: number; aberta: boolean; motivo: string | null; abre_as: Date | null }>`
        SELECT c.id AS categoria_id, s.aberta, s.motivo, s.abre_as FROM categoria c
        CROSS JOIN LATERAL situacao_de_venda(${a.unidadeId}, ${a.canal}, c.id, now()) s
        WHERE c.id = ANY(${[...new Set([...todos.values()].map((p) => p.categoriaId))]}::int[])`.execute(db)
    ).rows.map((x) => [x.categoria_id, x]),
  );

  /**
   * Porções do produto em si (o melhor tamanho, ou o tamanho fixo da opção do combo), sem adicionais.
   * Tamanho fixo que não está mais entre os ativos vale 0 (a venda recusa essa opção).
   */
  const doBasico = (p: Produto, tamanhoFixo: number | null): { porcoes: number | null; tamanhos: number[] } => {
    if (acabou.has(p.id)) return { porcoes: 0, tamanhos: [] };
    const area = areaDoProduto.get(p.id);
    const fichaProduto = fichaDe.get(`produto:${p.id}`);
    const tamanhosEsgotados: number[] = [];
    if (tamanhoFixo !== null || p.tamanhos.length) {
      const tams = tamanhoFixo !== null ? p.tamanhos.filter((t) => t.id === tamanhoFixo) : p.tamanhos;
      let base: number | null = 0;
      for (const t of tams) {
        const pt = porcoesDe(consumoDa(fichaDe.get(`tamanho:${t.id}`) ?? fichaProduto, area));
        if (pt === 0) tamanhosEsgotados.push(t.id);
        base = max(base, pt);
      }
      return { porcoes: base, tamanhos: tamanhosEsgotados };
    }
    return { porcoes: porcoesDe(consumoDa(fichaProduto, area)), tamanhos: [] };
  };
  /**
   * Adicionais dos grupos do produto (cada um pela sua ficha, da área dada; no combo, da área do item). No combo valem só os grupos
   * do próprio combo (os das opções nunca são cobrados nem baixados). O grupo obrigatório limita pelas porções que dá para montar
   * com o mínimo dele (`porcoesDoGrupo`): com mínimo 1, a melhor opção; com mínimo N, a N-ésima melhor "vez" de opção, em que cada
   * adicional conta uma vez nas telas do público e até as "vezes por item" no balcão. Sem vezes que bastem: 0, o produto esgota.
   */
  const umaVez = a.cadaAdicionalUmaVez === true;
  const dosGrupos = (gruposIds: number[], area: AreaEstoque | undefined): { limite: number | null; adicionais: number[] } => {
    let limite: number | null = null;
    const adicionaisEsgotados: number[] = [];
    for (const gid of gruposIds) {
      const g = grupos.get(gid);
      if (!g || !g.ativo) continue;
      const opcoes: { porcoes: number | null; vezes: number }[] = [];
      for (const ad of g.itens.filter((i) => i.ativo)) {
        const pa = porcoesDe(consumoDa(fichaDe.get(`adicional:${ad.id}`), area));
        if (pa === 0) adicionaisEsgotados.push(ad.id);
        opcoes.push({ porcoes: pa, vezes: umaVez ? 1 : ad.maximoPorItem });
      }
      if (g.minimo > 0) limite = min(limite, porcoesDoGrupo(opcoes, g.minimo));
    }
    return { limite, adicionais: adicionaisEsgotados };
  };

  const guardadas = a.publico
    ? new Map(
        (
          await sql<{ id: number; x: number }>`SELECT id, esconder_online_com AS x FROM categoria
            WHERE id = ANY(${[...new Set([...todos.values()].map((p) => p.categoriaId))]}::int[]) AND esconder_online_com IS NOT NULL`.execute(db)
        ).rows.map((c) => [c.id, c.x]),
      )
    : new Map<number, number>();

  for (const id of ids) {
    const p = todos.get(id);
    if (!p) continue;
    let h = horarios.get(p.categoriaId);
    let r: { porcoes: number | null; tamanhos: number[]; adicionais: number[] };
    /** As porções como opção de combo: só a ficha do produto, sem os grupos dele (nulo: sem limite). */
    let noCombo: number | null;
    if (p.combo) {
      // Cada parte precisa de ao menos uma opção; vale a melhor opção de cada parte.
      let porcoes: number | null = acabou.has(p.id) ? 0 : null;
      for (const parte of p.combo.partes) {
        let melhor: number | null = 0;
        let fechadaPorHorario: typeof h;
        let todasFechadas = parte.opcoes.length > 0;
        for (const o of parte.opcoes) {
          const op = todos.get(o.produtoId);
          const hOp = op ? horarios.get(op.categoriaId) : undefined;
          const fechada = !!hOp && !hOp.aberta;
          if (fechada) fechadaPorHorario ??= hOp;
          else todasFechadas = false;
          const po = !op || !op.ativo || op.combo || fechada ? 0 : doBasico(op, o.tamanhoId).porcoes;
          melhor = max(melhor, po);
        }
        // Parte em que nenhuma opção está no horário: o combo fica fora do horário (com quando volta).
        if (todasFechadas && fechadaPorHorario && (!h || h.aberta)) h = fechadaPorHorario;
        porcoes = min(porcoes, melhor);
      }
      const g = dosGrupos(p.gruposAdicionais, undefined);
      r = { porcoes: min(porcoes, g.limite), tamanhos: [], adicionais: g.adicionais };
      noCombo = r.porcoes;
    } else {
      const b = doBasico(p, null);
      noCombo = b.porcoes;
      const g = acabou.has(p.id) ? { limite: 0, adicionais: [] } : dosGrupos(p.gruposAdicionais, areaDoProduto.get(p.id));
      r = { porcoes: min(b.porcoes, g.limite), tamanhos: b.tamanhos, adicionais: g.adicionais };
    }
    // A regra das 3 (só na conta pública): as últimas porções ficam para o balcão e a mesa.
    const x = guardadas.get(p.categoriaId);
    if (x !== undefined && r.porcoes !== null) r = { ...r, porcoes: Math.max(0, r.porcoes - x) };
    let situacao: SituacaoDoProduto;
    if (acabou.has(p.id)) situacao = "acabou";
    else if (h && !h.aberta) situacao = "fora_do_horario";
    else if (r.porcoes === 0) situacao = "esgotado";
    else if (r.porcoes !== null && r.porcoes <= ULTIMAS_UNIDADES) situacao = "ultimas";
    else situacao = "disponivel";
    // Como opção de combo: sem os grupos próprios e sem a regra das 3 (como as porções do combo, que só olham a ficha da opção).
    const situacaoNoCombo: SituacaoDoProduto = acabou.has(p.id)
      ? "acabou"
      : h && !h.aberta
        ? "fora_do_horario"
        : noCombo === 0
          ? "esgotado"
          : noCombo !== null && noCombo <= ULTIMAS_UNIDADES
            ? "ultimas"
            : "disponivel";
    saida.set(id, {
      produtoId: id,
      situacao,
      porcoes: r.porcoes,
      horario: h && !h.aberta ? { motivo: h.motivo ?? "fora_do_horario", abreAs: h.abre_as ? new Date(h.abre_as).toISOString() : null } : null,
      tamanhosEsgotados: r.tamanhos,
      adicionaisEsgotados: r.adicionais,
      situacaoNoCombo,
      ...(x !== undefined ? { guardadasParaOBalcao: x } : {}),
    });
  }
  return saida;
}

/**
 * A regra das 3 com o prêmio do Clube (revisão do PR 611, L4; decisão 0066, adendo de 26/12/2026): o prêmio é uma unidade a mais
 * do produto, somada aos itens do carrinho. Devolve a posição (em `premios`) de cada prêmio que passa do que o app e o totem
 * podem vender (o que sobra além das porções guardadas para o balcão e a mesa). Sem prêmio, não consulta nada.
 */
export async function premiosAlemDaRegraDas3(
  db: Banco,
  a: { unidadeId: number; canal: Canal; itens: readonly { produtoId: number; quantidade: number }[]; premios: readonly { produtoId: number }[] },
): Promise<Set<number>> {
  const saida = new Set<number>();
  if (!a.premios.length) return saida;
  const disp = await calcularDisponibilidade(db, { unidadeId: a.unidadeId, canal: a.canal, produtoIds: [...new Set(a.premios.map((p) => p.produtoId))], publico: true, cadaAdicionalUmaVez: true });
  const pedidos = new Map<number, number>();
  for (const i of a.itens) pedidos.set(i.produtoId, (pedidos.get(i.produtoId) ?? 0) + i.quantidade);
  a.premios.forEach((p, k) => {
    pedidos.set(p.produtoId, (pedidos.get(p.produtoId) ?? 0) + 1);
    const d = disp.get(p.produtoId);
    if (d?.guardadasParaOBalcao !== undefined && d.porcoes !== null && pedidos.get(p.produtoId)! > d.porcoes) saida.add(k);
  });
  return saida;
}

/** Produtos com "acabou" aberto na unidade. */
async function produtosQueAcabaram(db: Banco, unidadeId: number): Promise<Set<number>> {
  const r = await sql<{ produto_id: number }>`
    SELECT a.produto_id FROM produto_acabou a
    WHERE a.unidade_id = ${unidadeId} AND NOT EXISTS (SELECT 1 FROM produto_acabou_fim f WHERE f.acabou_id = a.id)`.execute(db);
  return new Set(r.rows.map((x) => x.produto_id));
}

/** A margem do delivery em vigor de cada item (a última gravada). */
async function margensOnline(db: Banco, itemIds: number[]): Promise<Map<number, bigint>> {
  if (!itemIds.length) return new Map();
  const r = await sql<{ item_id: number; q: string }>`
    SELECT DISTINCT ON (item_id) item_id, quantidade::text AS q FROM estoque_margem_online
    WHERE item_id = ANY(${itemIds}::int[]) ORDER BY item_id, id DESC`.execute(db);
  return new Map(r.rows.map((x) => [x.item_id, q4DoBanco(x.q)]));
}

/** A margem do delivery de um item (zero se nunca definida). Para a reserva do delivery. */
export async function margemOnlineDoItem(db: Banco, itemId: number): Promise<bigint> {
  return (await margensOnline(db, [itemId])).get(itemId) ?? 0n;
}

// ---------------------------------------------------------------- conferência no pedido

/**
 * O que impede lançar o produto agora no canal (RC-09 2a: o servidor recusa fora do horário mesmo
 * que a tela tente; "acabou" tira o produto de todos os canais). Estoque não entra aqui: quem decide
 * é a baixa, na transação do envio. Devolve a mensagem da recusa, ou nulo.
 */
export async function impedimentoDeVenda(
  db: Banco,
  unidadeId: number,
  canal: Canal,
  produtoIds: number[],
  { soAcabou = false }: { soAcabou?: boolean } = {},
): Promise<string | null> {
  return primeiroImpedimento(await impedimentosDeVenda(db, unidadeId, canal, produtoIds, { soAcabou }), produtoIds);
}

/** Dos produtos de um item, o impedimento do de menor número (nulo se nenhum). */
export function primeiroImpedimento(impedimentos: ReadonlyMap<number, string>, produtoIds: readonly number[]): string | null {
  const id = [...produtoIds].sort((a, b) => a - b).find((x) => impedimentos.has(x));
  return id === undefined ? null : impedimentos.get(id)!;
}

/** O impedimento de cada produto (só os que têm), lendo o banco uma vez: a comanda do atendente confere todos os itens. */
export async function impedimentosDeVenda(
  db: Banco,
  unidadeId: number,
  canal: Canal,
  produtoIds: readonly number[],
  { soAcabou = false }: { soAcabou?: boolean } = {},
): Promise<Map<number, string>> {
  const saida = new Map<number, string>();
  const ids = [...new Set(produtoIds.filter(idValido))];
  if (!ids.length) return saida;
  const r = await sql<{ id: number; nome: string; acabou: boolean; aberta: boolean; motivo: string | null; abre_as: Date | null; fuso: string }>`
    SELECT p.id, p.nome,
      EXISTS (SELECT 1 FROM produto_acabou a WHERE a.unidade_id = ${unidadeId} AND a.produto_id = p.id
              AND NOT EXISTS (SELECT 1 FROM produto_acabou_fim f WHERE f.acabou_id = a.id)) AS acabou,
      s.aberta, s.motivo, s.abre_as, u.fuso_horario AS fuso
    FROM produto p JOIN unidade u ON u.id = ${unidadeId}
    CROSS JOIN LATERAL situacao_de_venda(${unidadeId}, ${canal}, p.categoria_id, now()) s
    WHERE p.id = ANY(${ids}::int[])`.execute(db);
  for (const x of r.rows) {
    if (x.acabou) saida.set(x.id, `"${x.nome}" acabou: a produção marcou como esgotado.`);
    else if (!x.aberta && !soAcabou) {
      const hora = x.abre_as
        ? ` Volta às ${new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: x.fuso }).format(new Date(x.abre_as))}.`
        : "";
      saida.set(x.id, `"${x.nome}" está fora do horário de venda agora.${hora}`);
    }
  }
  return saida;
}

// ---------------------------------------------------------------- "acabou" e "voltou"

const esquemaAcabou = z
  .object(
    {
      produtoId: z.number({ error: "Produto não encontrado." }).int().positive().max(MAIOR_ID),
      motivo: z
        .string()
        .trim()
        .min(2, "Motivo com pelo menos 2 letras.")
        .max(200, "Motivo com no máximo 200 letras.")
        .refine((v) => !/\p{Cc}/u.test(v), "Motivo com caractere inválido.")
        .optional(),
    },
    { error: "Dados em formato inválido." },
  )
  .strict();

export type Acabado = { acabouId: number; produtoId: number; produto: string; motivo: string | null; por: string; em: string };

/**
 * Botão "acabou" (RC-09): a produção marca o produto como esgotado com um toque, mesmo que o sistema
 * mostre saldo. Sai de todos os canais na hora (o lançamento recusa e o cardápio mostra "acabou"), e
 * quem cuida da área recebe o aviso para contar os itens da ficha (corrigir a diferença entre o
 * teórico e o real). Marcar de novo o que já acabou não muda nada. Ação `producao.sensivel`.
 */
export async function marcarAcabou(db: Banco, ator: Ator | null, dados: unknown): Promise<{ acabouId: number; repetido: boolean }> {
  const quem = await exigir(db, ator, "producao.sensivel", { tipo: "produto" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaAcabou, dados);
  const unidadeId = quem.unidadeId;
  return db.transaction().execute(async (trx) => {
    // Trava o produto: dois toques ao mesmo tempo viram um só.
    const p = (await sql<{ id: number; nome: string; ativo: boolean }>`SELECT id, nome, ativo FROM produto WHERE id = ${d.produtoId} FOR NO KEY UPDATE`.execute(trx)).rows[0];
    if (!p) throw new ErroDeRegra("nao_encontrado", "Produto não encontrado.");
    const ja = (
      await sql<{ id: number }>`SELECT a.id FROM produto_acabou a WHERE a.unidade_id = ${unidadeId} AND a.produto_id = ${p.id}
        AND NOT EXISTS (SELECT 1 FROM produto_acabou_fim f WHERE f.acabou_id = a.id)`.execute(trx)
    ).rows[0];
    if (ja) return { acabouId: ja.id, repetido: true };
    const a = (
      await sql<{ id: number }>`INSERT INTO produto_acabou (unidade_id, produto_id, motivo, por) VALUES (${unidadeId}, ${p.id}, ${d.motivo ?? null}, ${quem.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!;
    // Aviso de contagem para quem cuida de cada área dos itens da ficha do produto (e dos tamanhos).
    const itens = await itensDaFichaDoProduto(trx, p.id);
    const porArea = new Map<AreaEstoque, string[]>();
    for (const i of itens) porArea.set(i.area, [...(porArea.get(i.area) ?? []), i.nome]);
    for (const [area, nomes] of porArea)
      await criarAviso(trx, {
        unidadeId,
        paraCargos: quemCuidaDaArea(area),
        tipo: "estoque.contar_acabou",
        texto: `${quem.nome} marcou "${p.nome}" como acabou. Conte: ${[...new Set(nomes)].join(", ")}.`.slice(0, 500),
        dados: { produtoId: p.id, acabouId: a.id },
      });
    if (!itens.length)
      await criarAviso(trx, {
        unidadeId,
        paraCargos: ["supervisor", "gerente_geral", "gerente"],
        tipo: "estoque.contar_acabou",
        texto: `${quem.nome} marcou "${p.nome}" como acabou (o produto não tem ficha completa: confira o estoque à mão).`.slice(0, 500),
        dados: { produtoId: p.id, acabouId: a.id },
      });
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "producao.sensivel",
      resultado: "permitido",
      alvoTipo: "produto",
      alvoId: p.id,
      detalhes: { operacao: "acabou", acabouId: a.id, motivo: d.motivo ?? null },
      ip: quem.ip,
    });
    return { acabouId: a.id, repetido: false };
  });
}

/** "Voltou": o produto volta aos canais (o estoque ainda decide). Sem "acabou" aberto: nada muda. */
export async function marcarVoltou(db: Banco, ator: Ator | null, dados: unknown): Promise<{ acabouId: number | null }> {
  const quem = await exigir(db, ator, "producao.sensivel", { tipo: "produto" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(esquemaAcabou.omit({ motivo: true }), dados);
  const unidadeId = quem.unidadeId;
  return db.transaction().execute(async (trx) => {
    const p = (await sql<{ id: number }>`SELECT id FROM produto WHERE id = ${d.produtoId} FOR NO KEY UPDATE`.execute(trx)).rows[0];
    if (!p) throw new ErroDeRegra("nao_encontrado", "Produto não encontrado.");
    const ja = (
      await sql<{ id: number }>`SELECT a.id FROM produto_acabou a WHERE a.unidade_id = ${unidadeId} AND a.produto_id = ${p.id}
        AND NOT EXISTS (SELECT 1 FROM produto_acabou_fim f WHERE f.acabou_id = a.id)`.execute(trx)
    ).rows[0];
    if (!ja) return { acabouId: null };
    await sql`INSERT INTO produto_acabou_fim (acabou_id, por) VALUES (${ja.id}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "producao.sensivel",
      resultado: "permitido",
      alvoTipo: "produto",
      alvoId: p.id,
      detalhes: { operacao: "voltou", acabouId: ja.id },
      ip: quem.ip,
    });
    return { acabouId: ja.id };
  });
}

/** Os produtos marcados como "acabou" agora na unidade de quem pergunta (para a tela da produção). */
export async function listarAcabados(db: Banco, ator: Ator | null): Promise<Acabado[]> {
  const quem = await exigir(db, ator, "producao.ver", { tipo: "produto" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const r = await sql<{ id: number; produto_id: number; produto: string; motivo: string | null; por: string; em: Date }>`
    SELECT a.id, a.produto_id, p.nome AS produto, a.motivo, u.nome AS por, a.em FROM produto_acabou a
    JOIN produto p ON p.id = a.produto_id JOIN usuario u ON u.id = a.por
    WHERE a.unidade_id = ${quem.unidadeId} AND NOT EXISTS (SELECT 1 FROM produto_acabou_fim f WHERE f.acabou_id = a.id)
    ORDER BY a.em DESC, a.id DESC`.execute(db);
  return r.rows.map((x) => ({ acabouId: x.id, produtoId: x.produto_id, produto: x.produto, motivo: x.motivo, por: x.por, em: new Date(x.em).toISOString() }));
}

/** Itens do estoque (nome e área) que a ficha do produto e as dos tamanhos usam. */
async function itensDaFichaDoProduto(db: Banco, produtoId: number): Promise<{ nome: string; area: AreaEstoque }[]> {
  const f = await sql<{ id: number }>`
    SELECT id FROM ficha WHERE ativo AND ((tipo = 'produto' AND produto_id = ${produtoId})
      OR (tipo = 'tamanho' AND tamanho_id IN (SELECT id FROM produto_tamanho WHERE produto_id = ${produtoId})))`.execute(db);
  const c = await consumosDiretosDasFichas(
    db,
    f.rows.map((x) => x.id),
  );
  const area = (await sql<{ area: AreaEstoque | null }>`SELECT t.area FROM produto p LEFT JOIN tipo_producao t ON t.id = p.tipo_producao_id WHERE p.id = ${produtoId}`.execute(db)).rows[0]?.area;
  const lista = [...c.values()].flatMap((x) => x ?? []);
  const ingIds = [...new Set(lista.flatMap((x) => (x.ingredienteId !== null ? [x.ingredienteId] : [])))];
  const areaDoIngrediente = new Map(
    ingIds.length
      ? (await sql<{ id: number; area: AreaEstoque }>`SELECT id, area_estoque AS area FROM ingrediente WHERE id = ANY(${ingIds}::int[])`.execute(db)).rows.map((x) => [x.id, x.area])
      : [],
  );
  const saida = lista.map((x) => ({ nome: x.nome, area: area ?? (x.ingredienteId !== null ? areaDoIngrediente.get(x.ingredienteId) : undefined) ?? "cozinha" }));
  return saida;
}

// ---------------------------------------------------------------- margem do delivery

const esquemaMargem = z
  .object(
    {
      ingredienteId: z.number().int().positive().max(MAIOR_ID).optional(),
      preparoId: z.number().int().positive().max(MAIOR_ID).optional(),
      /** Na unidade do estoque (g, ml, un), até 4 casas. "0" tira a margem. */
      quantidade: z.string({ error: "Quantidade da margem inválida." }).refine((v) => q4(v) !== null && q4(v)! >= 0n, "Quantidade da margem inválida."),
    },
    { error: "Margem em formato inválido." },
  )
  .strict()
  .refine((x) => (x.ingredienteId === undefined) !== (x.preparoId === undefined), "Escolha um ingrediente ou um preparo.");

/**
 * Margem de segurança do delivery de um item do estoque (RC-09: o online não vende o que pode não
 * existir). Quem compra decide (`compras.gerenciar`: gerente geral, dono e administrador). Fica
 * registrada com autor; a última vale.
 */
export async function definirMargemOnline(db: Banco, ator: Ator | null, dados: unknown): Promise<{ quantidade: string }> {
  const quem = await exigir(db, ator, "compras.gerenciar", { tipo: "estoque_item" });
  const d = validar(esquemaMargem, dados);
  return db.transaction().execute(async (trx) => {
    const item = (
      await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ${d.ingredienteId !== undefined ? sql`ingrediente_id = ${d.ingredienteId}` : sql`preparo_id = ${d.preparoId!}`} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!item) throw new ErroDeRegra("nao_encontrado", "Este item ainda não tem estoque.");
    const q = q4(d.quantidade)!;
    await sql`INSERT INTO estoque_margem_online (item_id, quantidade, por) VALUES (${item.id}, ${textoQ4(q)}::numeric, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "compras.gerenciar",
      resultado: "permitido",
      alvoTipo: "estoque_item",
      alvoId: item.id,
      detalhes: { operacao: "margem_online", quantidade: textoQ4(q) },
      ip: quem.ip,
    });
    return { quantidade: textoQ4(q) };
  });
}

const esquemaItemDaMargem = z
  .object(
    { ingredienteId: z.number().int().positive().max(MAIOR_ID).optional(), preparoId: z.number().int().positive().max(MAIOR_ID).optional() },
    { error: "Item em formato inválido." },
  )
  .strict()
  .refine((x) => (x.ingredienteId === undefined) !== (x.preparoId === undefined), "Escolha um ingrediente ou um preparo.");

/** A margem do delivery do item, com quem mudou por último (para a gaveta do estoque). */
export async function verMargemOnline(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
): Promise<{ quantidade: string; por: string | null; em: string | null }> {
  await exigir(db, ator, "compras.gerenciar", { tipo: "estoque_item" });
  const d = validar(esquemaItemDaMargem, dados);
  const r = await sql<{ q: string; por: string; em: Date }>`
    SELECT m.quantidade::text AS q, u.nome AS por, m.em FROM estoque_item i
    JOIN estoque_margem_online m ON m.item_id = i.id JOIN usuario u ON u.id = m.por
    WHERE ${d.ingredienteId !== undefined ? sql`i.ingrediente_id = ${d.ingredienteId}` : sql`i.preparo_id = ${d.preparoId!}`}
    ORDER BY m.id DESC LIMIT 1`.execute(db);
  const x = r.rows[0];
  return x ? { quantidade: textoQ4(q4DoBanco(x.q)), por: x.por, em: new Date(x.em).toISOString() } : { quantidade: "0", por: null, em: null };
}

// ---------------------------------------------------------------- painel da produção

export type LinhaDoPainelDeVenda = {
  produtoId: number;
  nome: string;
  categoria: string;
  situacao: SituacaoDoProduto;
  /**
   * Porções que o estoque ainda permite (nulo = sem ficha completa, ou quem pede conta às cegas: o
   * número revelaria o saldo teórico, decisão 0031 item 17). Só para quem vê o saldo (`estoque.desfazer`).
   */
  porcoes: number | null;
  acabou: Acabado | null;
};

/**
 * O que está à venda agora na loja, para a produção (tela Produção): situação de cada produto ativo
 * (combos fora: marca-se a parte) e o "acabou" aberto, com quem marcou. Ação `producao.ver`.
 */
export async function painelDeVenda(db: Banco, ator: Ator | null): Promise<LinhaDoPainelDeVenda[]> {
  const quem = await exigir(db, ator, "producao.ver", { tipo: "produto" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const lista = await sql<{ id: number; nome: string; categoria: string }>`
    SELECT p.id, p.nome, c.nome AS categoria FROM produto p JOIN categoria c ON c.id = p.categoria_id
    WHERE p.ativo AND c.ativo AND NOT p.combo
    ORDER BY c.ordem, c.id, p.ordem, p.nome, p.id`.execute(db);
  const disp = await calcularDisponibilidade(db, { unidadeId: quem.unidadeId, canal: "loja", produtoIds: lista.rows.map((x) => x.id) });
  const acabados = new Map((await listarAcabados(db, quem)).map((a) => [a.produtoId, a]));
  const verNumero = pode(quem.cargoAtivo, "estoque.desfazer");
  return lista.rows.map((x) => {
    const d = disp.get(x.id);
    return { produtoId: x.id, nome: x.nome, categoria: x.categoria, situacao: d?.situacao ?? "disponivel", porcoes: verNumero ? (d?.porcoes ?? null) : null, acabou: acabados.get(x.id) ?? null };
  });
}
