/**
 * Estoque (E09; RC-09; migração 0021; decisão 0027).
 * - Saldo por lote, área, local (em uso ou guardado) e situação (livre ou bloqueado). Lote vencido
 *   (validade antes de hoje na loja) não é usado por consumo nem transferência: conta como bloqueado.
 * - Todo lançamento é um movimento imutável com autor e horário (RC-17). Erro se corrige com
 *   movimento contrário.
 * - Concorrência: cada lançamento trava as linhas de `estoque_item` envolvidas, sempre em ordem de
 *   id (sem impasse). Saldo nunca fica negativo (o banco também recusa).
 * - Repetição: com `chave`, o mesmo lançamento enviado de novo devolve o movimento já gravado; a
 *   mesma chave com conteúdo diferente é recusada.
 * - Permissão por área (`estoque.cozinha` ou `estoque.salao`), conferida no servidor em cada ação.
 *   Valores em reais só para quem tem `custos.ver`.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { AREAS_ESTOQUE, converterParaBase, NOME_DA_AREA, type AreaEstoque } from "./cadastros";
import { CONTAGEM_ABERTA } from "./contagem-aberta";
import { ErroDeRegra } from "./erros";
import {
  acaoDaArea,
  custoMedioPorUnidade,
  ESCALA,
  MOTIVOS_DE_BLOQUEIO,
  MOTIVOS_DE_PERDA,
  NOME_DO_LOCAL,
  NOME_DO_LOCAL_DO_SALDO,
  q4,
  q4DaFracao,
  q4DoBanco,
  QUANTIDADE_MAXIMA,
  textoQ4,
  valorDaSaida,
  estimarValor,
  type LocalDoEstoque,
  type LocalDoSaldo,
} from "./estoque-comum";
import { area, chave, data, id, local, MSG_UM_ITEM, referencia, somarDias, textoCurto, textoLivre, umItem, validar, type Referencia } from "./estoque-esquemas";
import { Fracao } from "./fichas-comum";
import { FUSO_DA_LOJA } from "./fuso-da-loja";
import { consumoDaFicha } from "./fichas";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { criarAviso } from "./avisos";
import { avaliarReposicao, conferirReposicao, type ParParaReavaliar } from "./estoque-reposicao-estado";
import { chaveDoPar, fotosParaVenda } from "./estoque-reserva-saldo";

type Trx = Banco;
const VALOR_MAXIMO_CENTAVOS = 10_000_000_000; // R$ 100 milhões num lançamento
const ITENS_POR_LANCAMENTO = 200;
/** Saldo inicial vem de planilha: até o limite de linhas da importação. */
const ITENS_DO_SALDO_INICIAL = 2000;

// ---------------------------------------------------------------- validação

const quantidade = z
  .union([z.string(), z.number()], { error: "Quantidade em formato inválido." })
  .transform((v, ctx) => {
    const q = q4(v);
    if (q === null || q <= 0n || q > QUANTIDADE_MAXIMA) {
      ctx.addIssue({ code: "custom", message: "Quantidade: um número maior que zero, com até 4 casas depois da vírgula." });
      return z.NEVER;
    }
    return textoQ4(q);
  });
const unidade = z.string({ error: "Unidade em formato inválido." }).trim().min(1, "Unidade em formato inválido.").max(40, "Unidade em formato inválido.");

// ---------------------------------------------------------------- itens e travas

type ItemTravado = {
  id: number;
  ingredienteId: number | null;
  preparoId: number | null;
  nome: string;
  unidade: string;
  areaPadrao: AreaEstoque;
  ativo: boolean;
  q: bigint;
  v: bigint;
  ultimoC: bigint | null;
  ultimoQ: bigint | null;
  refC: bigint | null;
  refQ: bigint | null;
};

/** Garante a linha de `estoque_item` de cada referência e devolve os ids, na ordem recebida. */
async function garantirItens(trx: Trx, refs: readonly Referencia[]): Promise<number[]> {
  const chaveDe = (r: Referencia) => (r.ingredienteId !== undefined ? `i${r.ingredienteId}` : `p${r.preparoId!}`);
  const buscar = async () => {
    const ing = refs.flatMap((r) => (r.ingredienteId !== undefined ? [r.ingredienteId] : []));
    const prep = refs.flatMap((r) => (r.preparoId !== undefined ? [r.preparoId] : []));
    const linhas = await trx
      .selectFrom("estoque_item")
      .select(["id", "ingrediente_id", "preparo_id"])
      .where((eb) => eb.or([eb("ingrediente_id", "in", ing.length ? ing : [0]), eb("preparo_id", "in", prep.length ? prep : [0])]))
      .execute();
    return new Map(linhas.map((l) => [l.ingrediente_id !== null ? `i${l.ingrediente_id}` : `p${l.preparo_id!}`, l.id]));
  };
  let mapa = await buscar();
  // Os que faltam nascem em ordem fixa (ingredientes, depois preparos, por id): dois lançamentos
  // com itens novos em ordem trocada não esperam um pelo outro na chave única.
  const faltam = [...new Map(refs.filter((r) => !mapa.has(chaveDe(r))).map((r) => [chaveDe(r), r])).values()].sort(
    (x, y) => Number(x.ingredienteId === undefined) - Number(y.ingredienteId === undefined) || (x.ingredienteId ?? x.preparoId!) - (y.ingredienteId ?? y.preparoId!),
  );
  for (const r of faltam) {
    if (r.ingredienteId !== undefined) {
      const ing = await trx.selectFrom("ingrediente").select("id").where("id", "=", r.ingredienteId).executeTakeFirst();
      if (!ing) throw new ErroDeRegra("nao_encontrado", "Ingrediente não encontrado.");
      await sql`INSERT INTO estoque_item (ingrediente_id) VALUES (${r.ingredienteId}) ON CONFLICT (ingrediente_id) DO NOTHING`.execute(trx);
    } else {
      const f = await trx.selectFrom("ficha").select("id").where("id", "=", r.preparoId!).where("tipo", "=", "preparo").executeTakeFirst();
      if (!f) throw new ErroDeRegra("nao_encontrado", "Preparo não encontrado.");
      await sql`INSERT INTO estoque_item (preparo_id, area_preparo) VALUES (${r.preparoId!}, 'cozinha') ON CONFLICT (preparo_id) DO NOTHING`.execute(trx);
    }
  }
  if (faltam.length) mapa = await buscar();
  return refs.map((r) => mapa.get(chaveDe(r))!);
}

/** Área padrão de cada referência, sem travar nada (para conferir a permissão antes da transação). */
async function areasPadrao(db: Banco, refs: readonly Referencia[]): Promise<AreaEstoque[]> {
  const saida: AreaEstoque[] = [];
  for (const r of refs) {
    if (r.ingredienteId !== undefined) {
      const i = await db.selectFrom("ingrediente").select("area_estoque").where("id", "=", r.ingredienteId).executeTakeFirst();
      if (!i) throw new ErroDeRegra("nao_encontrado", "Ingrediente não encontrado.");
      saida.push(i.area_estoque as AreaEstoque);
    } else {
      const f = await db
        .selectFrom("ficha as f")
        .leftJoin("estoque_item as e", "e.preparo_id", "f.id")
        .select("e.area_preparo")
        .where("f.id", "=", r.preparoId!)
        .where("f.tipo", "=", "preparo")
        .executeTakeFirst();
      if (!f) throw new ErroDeRegra("nao_encontrado", "Preparo não encontrado.");
      saida.push(f.area_preparo ?? "cozinha");
    }
  }
  return saida;
}

type LinhaDoItem = {
  id: number;
  ingrediente_id: number | null;
  preparo_id: number | null;
  nome: string;
  unidade: string;
  area: AreaEstoque;
  ativo: boolean;
  quantidade: string;
  valor: string;
  ultimo_c: string | null;
  ultimo_q: string | null;
  ref_c: string | null;
  ref_q: string | null;
};
const COLUNAS_DO_ITEM = sql`e.id, e.ingrediente_id, e.preparo_id, coalesce(i.nome, f.nome) AS nome,
  coalesce(i.unidade_base, f.unidade_rendimento) AS unidade, coalesce(i.area_estoque, e.area_preparo) AS area,
  coalesce(i.ativo, f.ativo) AS ativo, e.quantidade::text AS quantidade, e.valor_centavos::text AS valor,
  e.ultimo_custo_centavos::text AS ultimo_c, e.ultimo_custo_quantidade::text AS ultimo_q,
  i.custo_ref_centavos::text AS ref_c, i.custo_ref_quantidade::text AS ref_q`;

function paraItem(r: LinhaDoItem): ItemTravado {
  return {
    id: r.id,
    ingredienteId: r.ingrediente_id,
    preparoId: r.preparo_id,
    nome: r.nome,
    unidade: r.unidade,
    areaPadrao: r.area,
    ativo: r.ativo,
    q: q4DoBanco(r.quantidade),
    v: BigInt(r.valor),
    ultimoC: r.ultimo_c === null ? null : BigInt(r.ultimo_c),
    ultimoQ: r.ultimo_q === null ? null : q4DoBanco(r.ultimo_q),
    refC: r.ref_c === null ? null : BigInt(r.ref_c),
    refQ: r.ref_q === null ? null : q4DoBanco(r.ref_q),
  };
}

/** Trava os itens (FOR UPDATE), sempre em ordem de id. */
async function travarItens(trx: Trx, ids: readonly number[]): Promise<Map<number, ItemTravado>> {
  return buscarItens(trx, ids, true);
}

/**
 * Trava os itens esperando NO MÁXIMO `ms` POR LINHA (decisão 0027, "espera máxima do estoque"; plano G3, PR 3): o
 * PostgreSQL conta o `lock_timeout` a cada linha que espera, então N itens disputados podem somar até N x `ms`. Ele
 * vale só nesta instrução: guarda o valor de antes, liga com `set_config(..., true)` (o mesmo que SET LOCAL: some no fim da
 * transação, nunca passa para a próxima transação da conexão) e devolve o de antes logo depois da trava, para as outras
 * travas da mesma transação (reposição, gatilhos do Clube) esperarem como sempre. Passou do tempo: o PostgreSQL desiste com
 * 55P03 e a transação está perdida (volta inteira; o SET LOCAL também). O erro sai cru: só a função de fora traduz.
 */
async function travarItensComEspera(trx: Trx, ids: readonly number[], ms: number): Promise<Map<number, ItemTravado>> {
  const antes = (await sql<{ antes: string }>`SELECT current_setting('lock_timeout') AS antes`.execute(trx)).rows[0]!.antes;
  await sql`SELECT set_config('lock_timeout', ${`${ms}ms`}, true)`.execute(trx);
  const itens = await travarItens(trx, ids);
  // Sem finally: depois de um erro a transação não aceita mais nada (e o ROLLBACK já desfaz o SET LOCAL).
  await sql`SELECT set_config('lock_timeout', ${antes}, true)`.execute(trx);
  return itens;
}

/**
 * Lê os itens SEM travar (a conferência cedo do saldo, decisão 0027 parte "recusa cedo"): não espera quem está com a
 * trava. O que vem daqui serve só para recusar cedo; a baixa sempre confere de novo com a trava.
 */
async function lerItens(trx: Trx, ids: readonly number[]): Promise<Map<number, ItemTravado>> {
  return buscarItens(trx, ids, false);
}

async function buscarItens(trx: Trx, ids: readonly number[], travar: boolean): Promise<Map<number, ItemTravado>> {
  const unicos = [...new Set(ids)].sort((a, b) => a - b);
  const r = await sql<LinhaDoItem>`
    SELECT ${COLUNAS_DO_ITEM}
    FROM estoque_item e LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id
    WHERE e.id = ANY(${unicos}::int[]) ORDER BY e.id ${travar ? sql`FOR UPDATE OF e` : sql``}`.execute(trx);
  return new Map(r.rows.map((l) => [l.id, paraItem(l)]));
}

// ---------------------------------------------------------------- pedaços de saldo

type Pedaco = { loteId: number; area: AreaEstoque; local: LocalDoSaldo; bloqueado: boolean; quantidade: bigint; validade: string | null; vencido: boolean };

type Filtro = {
  area: AreaEstoque;
  local: LocalDoEstoque;
  /** livre = só o livre e não vencido; bloqueado = só o bloqueado; perda = vencido livre, depois livre, (e bloqueado se pedido). */
  modo: "livre" | "bloqueado" | "vencido_e_livre";
  loteId?: number;
};

type LinhaDoPedaco = { item_id: number; lote_id: number; area: AreaEstoque; local: LocalDoEstoque; bloqueado: boolean; quantidade: string; validade: string | null; vencido: boolean };
const COLUNAS_DO_PEDACO = sql`s.item_id, s.lote_id, s.area, s.local, s.bloqueado, s.quantidade::text AS quantidade,
      to_char(l.validade, 'YYYY-MM-DD') AS validade, coalesce(l.validade < hoje_na_loja(), false) AS vencido`;
/** O vencido primeiro, depois o que vence antes. */
const ORDEM_DOS_PEDACOS = sql`coalesce(l.validade < hoje_na_loja(), false) DESC, l.validade ASC NULLS LAST, l.id`;
const paraPedaco = (p: LinhaDoPedaco): Pedaco => ({
  loteId: p.lote_id,
  area: p.area,
  local: p.local,
  bloqueado: p.bloqueado,
  quantidade: q4DoBanco(p.quantidade),
  validade: p.validade,
  vencido: p.vencido,
});
const livreParaUso = (p: Pedaco) => !p.bloqueado && !p.vencido;

async function pedacos(trx: Trx, itemId: number, f: Filtro): Promise<Pedaco[]> {
  const r = await sql<LinhaDoPedaco>`
    SELECT ${COLUNAS_DO_PEDACO}
    FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
    WHERE s.item_id = ${itemId} AND s.area = ${f.area} AND s.local = ${f.local} AND s.quantidade > 0
      AND (${f.loteId ?? null}::int IS NULL OR s.lote_id = ${f.loteId ?? null}::int)
    ORDER BY ${ORDEM_DOS_PEDACOS}`.execute(trx);
  const todos = r.rows.map(paraPedaco);
  if (f.modo === "livre") return todos.filter(livreParaUso);
  if (f.modo === "bloqueado") return todos.filter((p) => p.bloqueado);
  return todos.filter((p) => !p.bloqueado); // vencidos primeiro (a ordem já põe), depois o livre
}

type LivreDoPar = { emUso: Pedaco[]; guardado: Pedaco[] };

/** O livre (sem bloqueio nem vencido) de cada item e área, em uso e guardado, numa leitura só; na mesma ordem de `pedacos`. */
async function livresDosPares(trx: Trx, pares: readonly { itemId: number; area: AreaEstoque }[]): Promise<Map<string, LivreDoPar>> {
  const m = new Map<string, LivreDoPar>(pares.map((p) => [chaveDoPar(p), { emUso: [], guardado: [] }]));
  if (!pares.length) return m;
  const r = await sql<LinhaDoPedaco>`
    SELECT ${COLUNAS_DO_PEDACO}
    FROM unnest(${pares.map((p) => p.itemId)}::int[], ${pares.map((p) => p.area)}::text[]) AS x(item_id, area)
    JOIN estoque_saldo s ON s.item_id = x.item_id AND s.area = x.area AND s.local IN ('em_uso', 'guardado') AND s.quantidade > 0
    JOIN estoque_lote l ON l.id = s.lote_id
    ORDER BY ${ORDEM_DOS_PEDACOS}`.execute(trx);
  for (const x of r.rows) {
    const p = paraPedaco(x);
    if (livreParaUso(p)) m.get(chaveDoPar({ itemId: x.item_id, area: x.area }))![p.local === "em_uso" ? "emUso" : "guardado"].push(p);
  }
  return m;
}

// ---------------------------------------------------------------- lançamento

type Estado = { q: bigint; v: bigint; dq: bigint; dv: bigint; faltou: bigint; estimado: boolean; tocado: boolean; ultimo: { c: bigint; q: bigint } | null; informado: bigint | null };

type Mexida = { itemId: number; loteId: number; area: AreaEstoque; local: LocalDoSaldo; bloqueado: boolean; delta: bigint; automatica: boolean };

/**
 * Um movimento em construção: muda saldos, cria lotes e, no fim, grava o resumo por item.
 * `emLote` (a baixa da venda): `mexer` só anota, e os saldos e as linhas são gravados juntos no `fechar`, para encurtar o tempo
 * com a trava dos itens. Quem liga não pode reler do banco um saldo que já mexeu neste lançamento.
 */
class Lancamento {
  private readonly mexidas: Mexida[] = [];
  private readonly estados = new Map<number, Estado>();
  /** Cada (item, área) cujo saldo mudou: o estado de reposição é reavaliado no fechamento (E10). */
  private readonly tocados = new Map<string, ParParaReavaliar>();
  constructor(
    private readonly trx: Trx,
    readonly movimentoId: string,
    readonly itens: Map<number, ItemTravado>,
    private readonly emLote = false,
  ) {}

  item(itemId: number): ItemTravado {
    const i = this.itens.get(itemId);
    if (!i) throw new Error(`Item ${itemId} não travado.`);
    return i;
  }

  private estado(itemId: number): Estado {
    let e = this.estados.get(itemId);
    if (!e) {
      const i = this.item(itemId);
      e = { q: i.q, v: i.v, dq: 0n, dv: 0n, faltou: 0n, estimado: false, tocado: false, ultimo: null, informado: null };
      this.estados.set(itemId, e);
    }
    return e;
  }

  /** Só registra o item no movimento (transferência, bloqueio: o total não muda). */
  tocar(itemId: number): void {
    this.estado(itemId).tocado = true;
  }

  async mexer(itemId: number, loteId: number, area: AreaEstoque, local: LocalDoSaldo, bloqueado: boolean, delta: bigint, automatica = false): Promise<void> {
    if (delta === 0n) return;
    this.mexidas.push({ itemId, loteId, area, local, bloqueado, delta, automatica });
    if (!this.emLote) await this.gravarMexidas();
    this.tocar(itemId);
    // Passagem automática saindo do guardado = o consumo começou (ou continua) a usar o guardado.
    const k = `${itemId}:${area}`;
    const usou = automatica && local === "guardado" && delta < 0n;
    this.tocados.set(k, { itemId, area, usouGuardado: usou || (this.tocados.get(k)?.usouGuardado ?? false) });
  }

  /**
   * Grava o que `mexer` anotou: a soma de cada pedaço de saldo num comando e as linhas do movimento em outro, na ordem em que
   * aconteceram (o id segue o ordinal). O que passou pelo em uso e saiu soma zero, e o pedaço nasce zerado, como antes.
   */
  private async gravarMexidas(): Promise<void> {
    if (!this.mexidas.length) return;
    const linhas = this.mexidas.splice(0);
    const somas = new Map<string, Mexida>();
    for (const m of linhas) {
      const k = `${m.loteId}:${m.area}:${m.local}:${m.bloqueado}`;
      const ja = somas.get(k);
      if (ja) ja.delta += m.delta;
      else somas.set(k, { ...m });
    }
    const colunas = (l: readonly Mexida[]) =>
      sql`${l.map((m) => m.itemId)}::int[], ${l.map((m) => m.loteId)}::int[], ${l.map((m) => m.area)}::text[], ${l.map((m) => m.local)}::text[], ${l.map((m) => m.bloqueado)}::boolean[], ${l.map((m) => textoQ4(m.delta))}::numeric[]`;
    const saem = [...somas.values()].filter((m) => m.delta < 0n);
    const entram = [...somas.values()].filter((m) => m.delta >= 0n);
    if (saem.length) {
      // Saída: o pedaço tem de existir e ter o bastante (o banco recusa negativo).
      const r = await sql`
        UPDATE estoque_saldo s SET quantidade = s.quantidade + x.q
        FROM unnest(${colunas(saem)}) AS x(item_id, lote_id, area, local, bloqueado, q)
        WHERE s.lote_id = x.lote_id AND s.area = x.area AND s.local = x.local AND s.bloqueado = x.bloqueado AND s.item_id = x.item_id`.execute(this.trx);
      if (Number(r.numAffectedRows ?? 0) !== saem.length) throw new Error("Saída de um saldo que não existe.");
    }
    if (entram.length)
      await sql`
        INSERT INTO estoque_saldo (lote_id, area, local, bloqueado, item_id, quantidade)
        SELECT x.lote_id, x.area, x.local, x.bloqueado, x.item_id, x.q FROM unnest(${colunas(entram)}) AS x(item_id, lote_id, area, local, bloqueado, q)
        ON CONFLICT (lote_id, area, local, bloqueado) DO UPDATE SET quantidade = estoque_saldo.quantidade + EXCLUDED.quantidade`.execute(this.trx);
    await sql`
      INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica)
      SELECT ${this.movimentoId}::bigint, x.item_id, x.lote_id, x.area, x.local, x.bloqueado, x.q, x.automatica
      FROM unnest(${colunas(linhas)}, ${linhas.map((m) => m.automatica)}::boolean[]) WITH ORDINALITY AS x(item_id, lote_id, area, local, bloqueado, q, automatica, ordem)
      ORDER BY x.ordem`.execute(this.trx);
  }

  async novoLote(itemId: number, validade: string | null, codigo: string | null): Promise<number> {
    const r = await this.trx
      .insertInto("estoque_lote")
      .values({ item_id: itemId, validade, codigo, movimento_id: this.movimentoId })
      .returning("id")
      .executeTakeFirstOrThrow();
    return r.id;
  }

  /** Saída do total: leva a parte proporcional do valor (custo médio). Devolve o valor. */
  saida(itemId: number, q: bigint): bigint {
    const e = this.estado(itemId);
    const v = valorDaSaida(e.q, e.v, q);
    e.q -= q;
    e.v -= v;
    e.dq -= q;
    e.dv -= v;
    e.tocado = true;
    return v;
  }

  entrada(itemId: number, q: bigint, v: bigint, { estimado = false, ultimoCusto = false } = {}): void {
    const e = this.estado(itemId);
    e.q += q;
    e.v += v;
    e.dq += q;
    e.dv += v;
    e.tocado = true;
    if (estimado) e.estimado = true;
    if (ultimoCusto && q > 0n) e.ultimo = { c: v, q };
  }

  /** Só valor (correção de custo): soma `dv`, sem deixar o valor negativo nem dar valor a item zerado. */
  ajustarValor(itemId: number, dv: bigint, informado: bigint, ultimo: { c: bigint; q: bigint } | null): bigint {
    const e = this.estado(itemId);
    let aplicado = e.q === 0n ? 0n : dv;
    if (e.v + aplicado < 0n) aplicado = -e.v;
    e.v += aplicado;
    e.dv += aplicado;
    e.tocado = true;
    e.informado = informado;
    if (ultimo) e.ultimo = ultimo;
    return aplicado;
  }

  /** Estorno: muda o total em `dq` e o valor em `dv` (o valor nunca fica negativo; zerou, zera). */
  desfazer(itemId: number, dq: bigint, dv: bigint): void {
    const e = this.estado(itemId);
    e.q += dq;
    let v = dv;
    if (e.v + v < 0n) v = -e.v;
    if (e.q === 0n) v = -e.v;
    e.v += v;
    e.dq += dq;
    e.dv += v;
    e.tocado = true;
  }

  faltou(itemId: number, q: bigint): void {
    const e = this.estado(itemId);
    e.faltou += q;
    e.tocado = true;
  }

  /** Valor estimado de `q` quando não há custo informado. */
  estimar(itemId: number, q: bigint): bigint {
    const e = this.estado(itemId);
    const i = this.item(itemId);
    const ultimo = e.ultimo ?? (i.ultimoC !== null && i.ultimoQ !== null ? { c: i.ultimoC, q: i.ultimoQ } : null);
    const referencia = i.refC !== null && i.refQ !== null ? { c: i.refC, q: i.refQ } : null;
    return estimarValor(q, { quantidade: e.q, valor: e.v, ultimo, referencia }) ?? 0n;
  }

  quantidadeAtual(itemId: number): bigint {
    return this.estado(itemId).q;
  }

  async fechar(): Promise<void> {
    await this.gravarMexidas();
    const mudados = [...this.estados].sort((a, b) => a[0] - b[0]).filter(([, e]) => e.tocado);
    for (const [, e] of mudados) {
      if (e.q < 0n || e.v < 0n) throw new Error("Saldo negativo no fechamento do movimento.");
      // Zerou a quantidade: o valor zera junto (o que sobrar de arredondamento sai neste movimento).
      if (e.q === 0n && e.v !== 0n) {
        e.dv -= e.v;
        e.v = 0n;
      }
    }
    if (mudados.length) {
      const coluna = <T>(valor: (e: Estado) => T) => mudados.map(([, e]) => valor(e));
      const ids = mudados.map(([itemId]) => itemId);
      await sql`
        INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois, faltou, custo_estimado, valor_informado)
        SELECT ${this.movimentoId}::bigint, x.* FROM unnest(${ids}::int[], ${coluna((e) => textoQ4(e.dq))}::numeric[], ${coluna((e) => e.dv.toString())}::bigint[],
          ${coluna((e) => textoQ4(e.q))}::numeric[], ${coluna((e) => e.v.toString())}::bigint[], ${coluna((e) => textoQ4(e.faltou))}::numeric[],
          ${coluna((e) => e.estimado)}::boolean[], ${coluna((e) => e.informado?.toString() ?? null)}::bigint[]) AS x`.execute(this.trx);
      await sql`
        UPDATE estoque_item i SET quantidade = x.q, valor_centavos = x.v, atualizado_em = clock_timestamp()
        FROM unnest(${ids}::int[], ${coluna((e) => textoQ4(e.q))}::numeric[], ${coluna((e) => e.v.toString())}::bigint[]) AS x(id, q, v) WHERE i.id = x.id`.execute(this.trx);
      // O último custo só muda na compra (nunca na venda).
      for (const [itemId, e] of mudados)
        if (e.ultimo) await this.trx.updateTable("estoque_item").set({ ultimo_custo_centavos: e.ultimo.c.toString(), ultimo_custo_quantidade: textoQ4(e.ultimo.q) }).where("id", "=", itemId).execute();
    }
    // Linhas de reposição (E10): na mesma transação e sob a mesma trava do item, para cada (item,
    // área) que mudou. Todo caminho que muda saldo passa por aqui (mexer -> fechar).
    await avaliarReposicao(this.trx, [...this.tocados.values()], this.movimentoId);
  }

  /**
   * Tira `q` dos pedaços (na ordem dada). Devolve quanto tirou e de onde. Não mexe no valor (quem
   * chama decide se é saída do total ou só mudança de lugar).
   */
  async tirar(itemId: number, partes: readonly Pedaco[], q: bigint, automatica = false): Promise<{ tirado: bigint; de: { p: Pedaco; q: bigint }[] }> {
    let falta = q;
    const de: { p: Pedaco; q: bigint }[] = [];
    for (const p of partes) {
      if (falta <= 0n) break;
      const t = p.quantidade < falta ? p.quantidade : falta;
      await this.mexer(itemId, p.loteId, p.area, p.local, p.bloqueado, -t, automatica);
      de.push({ p, q: t });
      falta -= t;
    }
    return { tirado: q - falta, de };
  }
}

type Cabecalho = {
  tipo: "entrada" | "saldo_inicial" | "transferencia" | "perda" | "bloqueio" | "desbloqueio" | "consumo" | "producao" | "ajuste" | "custo" | "estorno" | "devolucao";
  autorId: number;
  motivo?: string | null;
  observacao?: string | null;
  recebidoPor?: number | null;
  chave?: string | null;
  assinatura?: string | null;
  origemTipo?: string | null;
  origemId?: string | null;
  fornecedorId?: number | null;
  notaNumero?: string | null;
  notaData?: string | null;
  fichaVersaoId?: number | null;
  previsto?: string | null;
  estornoDe?: string | null;
  corrigeCustoDe?: string | null;
  contagemId?: number | null;
};

async function novoMovimento(trx: Trx, c: Cabecalho): Promise<string> {
  const r = await trx
    .insertInto("estoque_movimento")
    .values({
      tipo: c.tipo,
      autor_id: c.autorId,
      motivo: c.motivo ?? null,
      observacao: c.observacao ?? null,
      recebido_por: c.recebidoPor ?? null,
      chave: c.chave ?? null,
      assinatura: c.assinatura ?? null,
      origem_tipo: c.origemTipo ?? null,
      origem_id: c.origemId ?? null,
      fornecedor_id: c.fornecedorId ?? null,
      nota_numero: c.notaNumero ?? null,
      nota_data: c.notaData ?? null,
      ficha_versao_id: c.fichaVersaoId ?? null,
      previsto: c.previsto ?? null,
      estorno_de: c.estornoDe ?? null,
      corrige_custo_de: c.corrigeCustoDe ?? null,
      contagem_id: c.contagemId ?? null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return String(r.id);
}

/** Resultado de todo lançamento. `repetido` = a mesma chave já tinha sido gravada (nada mudou agora). */
export type Lancado = { movimentoId: string; repetido: boolean };

/** Etiqueta de um lote que acabou de entrar, para escrever no pacote (ideia nº 16). */
export type EtiquetaDoLote = {
  itemId: number;
  nome: string;
  /** BAC-002 */
  etiqueta: string;
  /** Dia em que o lote entrou (ou foi feito, no preparo), no fuso da loja. */
  dia: string;
  validade: string | null;
};

/** As etiquetas dos lotes que o movimento criou (também no reenvio, para a tela mostrar de novo). */
export async function etiquetasDoMovimento(db: Banco | Trx, movimentoId: string): Promise<EtiquetaDoLote[]> {
  const r = await sql<{ item_id: number; nome: string; etiqueta: string; dia: string; validade: string | null }>`
    SELECT l.item_id, coalesce(i.nome, f.nome) AS nome, l.etiqueta,
      to_char((l.criado_em AT TIME ZONE ${FUSO_DA_LOJA})::date, 'YYYY-MM-DD') AS dia,
      to_char(l.validade, 'YYYY-MM-DD') AS validade
    FROM estoque_lote l
    JOIN estoque_item e ON e.id = l.item_id
    LEFT JOIN ingrediente i ON i.id = e.ingrediente_id
    LEFT JOIN ficha f ON f.id = e.preparo_id
    WHERE l.movimento_id = ${movimentoId}::bigint AND l.etiqueta IS NOT NULL
    ORDER BY l.id`.execute(db);
  return r.rows.map((x) => ({ itemId: x.item_id, nome: x.nome, etiqueta: x.etiqueta, dia: x.dia, validade: x.validade }));
}

/**
 * Assinatura do conteúdo (sem o autor: o reenvio do mesmo pedido por outro aparelho ou pelo worker
 * é o mesmo lançamento). A chave já distingue um lançamento do outro.
 */
const assinar = (tipo: string, dados: unknown) => createHash("sha256").update(JSON.stringify([tipo, dados])).digest("hex");

/**
 * Com chave: trava a chave e, se ela já foi gravada, devolve o movimento (mesmo conteúdo) ou
 * recusa (conteúdo diferente). Sem chave: segue.
 */
async function jaLancado(trx: Trx, chaveDoLancamento: string | undefined, assinatura: string): Promise<Lancado | null> {
  if (!chaveDoLancamento) return null;
  await sql`SELECT pg_advisory_xact_lock(hashtext(${"estoque:" + chaveDoLancamento}))`.execute(trx);
  const m = await trx.selectFrom("estoque_movimento").select(["id", "assinatura"]).where("chave", "=", chaveDoLancamento).executeTakeFirst();
  if (!m) return null;
  if (m.assinatura !== assinatura) throw new ErroDeRegra("conflito", "Este lançamento já foi gravado com outros dados. Abra a tela de novo.");
  return { movimentoId: String(m.id), repetido: true };
}

/** Exige a permissão de cada área tocada (em ordem fixa, para a recusa ser sempre a mesma). */
async function exigirAreas(db: Banco, ator: Ator | null, areas: Iterable<AreaEstoque>): Promise<Ator> {
  const lista = [...new Set(areas)].sort();
  let a: Ator | null = ator;
  for (const ar of lista) a = await exigir(db, ator, acaoDaArea(ar), { tipo: "estoque_area", id: ar });
  if (!a) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  return a;
}

const nomeDaArea = (a: AreaEstoque) => NOME_DA_AREA[a];

/**
 * ": há 3 un" na mensagem de recusa, ou nada enquanto há contagem aberta do item na área e a
 * pessoa não é da gestão (a contagem é cega também nas mensagens).
 */
async function quantoHa(trx: Trx, ator: Ator, item: ItemTravado, area: AreaEstoque, q: bigint, prefixo = ": há "): Promise<string> {
  if (!pode(ator.cargoAtivo, "estoque.desfazer")) {
    const r = await sql<{ ok: boolean }>`
      SELECT EXISTS (SELECT 1 FROM estoque_contagem c JOIN estoque_contagem_item ci ON ci.contagem_id = c.id
        WHERE ci.item_id = ${item.id} AND c.area = ${area} AND ${CONTAGEM_ABERTA}) AS ok`.execute(trx);
    if (r.rows[0]!.ok) return prefixo === ": há " ? " (o item está em contagem)" : "; o item está em contagem;";
  }
  return `${prefixo}${comUnidade(q, item)}`;
}
const comUnidade = (q: bigint, i: ItemTravado) => `${textoQ4(q)} ${i.unidade}`;

/** Quantidade informada (com unidade opcional) -> dez-milésimos na unidade do estoque do item. */
async function quantidadeNaBase(trx: Trx, item: ItemTravado, qtd: string, un: string | undefined): Promise<bigint> {
  if (un === undefined || un.toLowerCase() === item.unidade) return q4DoBanco(qtd);
  if (item.ingredienteId === null) throw new ErroDeRegra("dados_invalidos", `O preparo "${item.nome}" conta em ${item.unidade}. Informe a quantidade nessa unidade.`);
  const base = q4DoBanco(await converterParaBase(trx, item.ingredienteId, qtd, un));
  if (base <= 0n) throw new ErroDeRegra("dados_invalidos", "A quantidade ficou zero na unidade do estoque.");
  if (base > QUANTIDADE_MAXIMA) throw new ErroDeRegra("dados_invalidos", "Quantidade grande demais.");
  return base;
}

/** Hoje na loja (AAAA-MM-DD). */
async function hoje(trx: Trx): Promise<string> {
  const r = await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(trx);
  return r.rows[0]!.d;
}

// ---------------------------------------------------------------- entrada

const esquemaEntrada = z.object(
  {
    chave: chave.optional(),
    fornecedorId: id("Fornecedor não encontrado.").optional(),
    notaNumero: textoCurto("Número da nota", 60).optional(),
    notaData: data.optional(),
    /**
     * Quando a compra vence (E30 PR 6, H11 e H12): opcional, informado por quem dá a entrada (o gerente informa e não vê a
     * conta). A conta a pagar da compra nasce com ele (pelo worker); sem ele, vence no prazo de pagamento do fornecedor (0231) ou, sem prazo cadastrado, 30 dias depois da entrada, com um aviso ao financeiro para conferir (D37).
     */
    venceEm: data.optional(),
    /**
     * A compra JÁ PAGA (E30 PR 6b, H11 e H12; migração 0243): quem dá a entrada (o gerente informa e não vê a conta) diz como foi
     * paga: débito ou Pix de uma conta do banco (`conta`), um cartão de crédito da empresa (`cartao`) ou o dinheiro de um sócio
     * (`socio`). A conta a pagar da compra nasce paga (pelo worker, na mesma transação em que nasce). Sem "Vence em"; com o
     * fornecedor e o valor de todas as linhas (o pagamento cobre a compra inteira).
     */
    pago: z
      .discriminatedUnion(
        "forma",
        [
          z.object({ forma: z.literal("conta"), contaId: id("Conta do banco não encontrada.") }).strict(),
          z.object({ forma: z.literal("cartao"), contaId: id("Cartão não encontrado.") }).strict(),
          z.object({ forma: z.literal("socio"), socioId: id("Sócio não encontrado.") }).strict(),
        ],
        { error: "Escolha como a compra foi paga: conta do banco, cartão da empresa ou sócio." },
      )
      .optional(),
    observacao: textoLivre("Observação", 500).optional(),
    itens: z
      .array(
        z
          .object(
            {
              ...referencia,
              quantidade,
              unidade: unidade.optional(),
              area: area.optional(),
              local,
              validade: data.optional(),
              lote: textoCurto("Código do lote", 60).optional(),
              /** Valor total desta linha em centavos (o que foi pago). Sem ele, o custo é estimado. */
              valorCentavos: z
                .number({ error: "Valor em centavos, um número inteiro." })
                .int("Valor em centavos, um número inteiro.")
                .min(0, "Valor não pode ser negativo.")
                .max(VALOR_MAXIMO_CENTAVOS, "Valor grande demais.")
                .optional(),
            },
            { error: "Item da entrada em formato inválido." },
          )
          .refine(umItem, MSG_UM_ITEM),
        { error: "Itens da entrada em formato inválido." },
      )
      .min(1, "Informe ao menos um item.")
      .max(ITENS_DO_SALDO_INICIAL, `No máximo ${ITENS_DO_SALDO_INICIAL} itens de uma vez.`),
  },
  { error: "Entrada em formato inválido." },
);

/**
 * Entrada de mercadoria (compra recebida). Cada linha vira um lote novo, no local escolhido.
 * Valor em reais só com `custos.ver`; sem valor, o custo é estimado (custo médio, último custo ou
 * custo de referência) e fica marcado como estimado para alguém corrigir depois.
 * Preparo da casa não entra por compra: entra pela produção.
 */
export async function registrarEntrada(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaEntrada> {
  return lancarEntrada(db, ator, dados, "entrada");
}

/** Linha da entrada com validade mais curta que o mínimo do ingrediente (D4a). Só alerta: a entrada vale. */
export type ValidadeCurta = { itemId: number; nome: string; validade: string; dias: number; minimoDias: number };
export type ResultadoDaEntrada = Lancado & { validadeCurta: ValidadeCurta[]; etiquetas: EtiquetaDoLote[] };
export const TIPO_DO_AVISO_DE_VALIDADE_CURTA = "estoque.validade_curta";

/** Dias de `de` até `ate` (AAAA-MM-DD). */
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

/** O que já havia na loja ao começar a usar o sistema (também aceita preparo). */
export async function registrarSaldoInicial(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaEntrada> {
  return lancarEntrada(db, ator, dados, "saldo_inicial");
}

/** Saldo inicial gravado pela planilha: guarda o resumo do pedido (para o reenvio). Uso de estoque-importar. */
export async function registrarSaldoInicialDaPlanilha(db: Banco, ator: Ator | null, dados: unknown, resumoDoPedido: string): Promise<ResultadoDaEntrada> {
  return lancarEntrada(db, ator, dados, "saldo_inicial", resumoDoPedido);
}

async function lancarEntrada(db: Banco, ator: Ator | null, dados: unknown, tipo: "entrada" | "saldo_inicial", resumoDaPlanilha?: string): Promise<ResultadoDaEntrada> {
  if (!ator) await exigir(db, ator, "estoque.cozinha");
  const d = validar(esquemaEntrada, dados);
  if (tipo === "entrada" && d.itens.length > ITENS_POR_LANCAMENTO) throw new ErroDeRegra("dados_invalidos", `No máximo ${ITENS_POR_LANCAMENTO} itens por entrada.`);
  // Permissão antes de tudo (antes da chave e das travas): quem não pode não descobre nada.
  const padrao = await areasPadrao(db, d.itens);
  const areas = d.itens.map((i, k) => i.area ?? padrao[k]!);
  await exigirAreas(db, ator, areas);
  if (d.itens.some((i) => i.valorCentavos !== undefined)) await exigir(db, ator, "custos.ver", { tipo: "estoque_entrada" });
  if (tipo === "entrada" && d.itens.some((i) => i.preparoId !== undefined))
    throw new ErroDeRegra("dados_invalidos", "Preparo da casa não entra por compra: registre a produção dele.");
  if (d.venceEm !== undefined && tipo !== "entrada") throw new ErroDeRegra("dados_invalidos", "O vencimento é só da compra (entrada de mercadoria).");
  if (d.pago !== undefined) {
    // O "já pago" (E30 PR 6b): só na compra, com o fornecedor (vira conta a pagar), sem "Vence em" (já foi paga) e com o valor de
    // todas as linhas (o pagamento cobre a compra inteira; o banco confere de novo a conta, o cartão e o sócio).
    if (tipo !== "entrada") throw new ErroDeRegra("dados_invalidos", "O \"já pago\" é só da compra (entrada de mercadoria).");
    if (d.fornecedorId === undefined) throw new ErroDeRegra("dados_invalidos", "Para marcar \"já pago\", escolha o fornecedor.");
    if (d.venceEm !== undefined) throw new ErroDeRegra("dados_invalidos", "A compra já paga não tem \"Vence em\": escolha um dos dois.");
    if (d.itens.some((i) => i.valorCentavos === undefined)) throw new ErroDeRegra("dados_invalidos", "Para marcar \"já pago\", informe o valor de todas as linhas.");
    if (d.itens.reduce((t, i) => t + (i.valorCentavos ?? 0), 0) < 1) throw new ErroDeRegra("dados_invalidos", "Para marcar \"já pago\", a compra precisa ter valor.");
  }
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar(tipo, d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) {
      // Reenvio (a resposta da primeira vez se perdeu): devolve o alerta de novo, sem aviso novo.
      const validadeCurta = tipo === "entrada" ? await conferirValidadeCurta(trx, ator!, ja.movimentoId, d.itens, await garantirItens(trx, d.itens), await hoje(trx), false) : [];
      return { ...ja, validadeCurta, etiquetas: await etiquetasDoMovimento(trx, ja.movimentoId) };
    }
    const ids = await garantirItens(trx, d.itens);
    const itens = await travarItens(trx, ids);
    if (d.fornecedorId !== undefined) {
      const f = await trx.selectFrom("fornecedor").select("ativo").where("id", "=", d.fornecedorId).executeTakeFirst();
      if (!f) throw new ErroDeRegra("nao_encontrado", "Fornecedor não encontrado.");
      if (!f.ativo) throw new ErroDeRegra("conflito", "O fornecedor está desativado. Reative em Fornecedores ou escolha outro.");
    }
    const dia = await hoje(trx);
    const mov = await novoMovimento(trx, {
      tipo,
      autorId: ator!.usuarioId,
      observacao: d.observacao ?? null,
      chave: d.chave ?? null,
      assinatura: d.chave ? assinatura : null,
      fornecedorId: d.fornecedorId ?? null,
      notaNumero: d.notaNumero ?? null,
      notaData: d.notaData ?? null,
      ...(resumoDaPlanilha ? { origemTipo: "planilha", origemId: resumoDaPlanilha } : {}),
    });
    if (d.venceEm !== undefined) {
      // O vencimento da compra (H11): de um dia de 2020 em diante até 10 anos à frente (os mesmos limites da conta a pagar).
      const ate = `${Number(dia.slice(0, 4)) + 10}${dia.slice(4)}`;
      if (d.venceEm < "2020-01-01" || d.venceEm > ate) throw new ErroDeRegra("dados_invalidos", "Vencimento da compra fora do permitido (até 10 anos à frente).");
      await sql`INSERT INTO estoque_entrada_vencimento (movimento_id, vence_em, por) VALUES (${mov}::bigint, ${d.venceEm}::date, ${ator!.usuarioId})`.execute(trx);
    }
    if (d.pago !== undefined)
      // O "já pago" (E30 PR 6b, migração 0243): junto da entrada; o banco confere a conta do banco, o cartão (ativo, com os dias da
      // fatura) e o sócio da loja. A recusa dele vira mensagem (a entrada inteira volta).
      await sql`INSERT INTO estoque_entrada_pago (movimento_id, forma, conta_financeira_id, socio_id, por)
        VALUES (${mov}::bigint, ${d.pago.forma}, ${d.pago.forma === "socio" ? null : d.pago.contaId}, ${d.pago.forma === "socio" ? d.pago.socioId : null}, ${ator!.usuarioId})`
        .execute(trx)
        .catch((e: { code?: string; message?: string; constraint?: string }) => {
          if (e.code === "23514" && e.message && !e.constraint) throw new ErroDeRegra("dados_invalidos", e.message);
          if (e.code === "23503") throw new ErroDeRegra("dados_invalidos", "A conta, o cartão ou o sócio informados não foram encontrados.");
          throw e;
        });
    const l = new Lancamento(trx, mov, itens);
    for (const [k, linha] of d.itens.entries()) {
      const item = l.item(ids[k]!);
      if (!item.ativo && tipo === "entrada") throw new ErroDeRegra("conflito", `"${item.nome}" está desativado. Reative no cadastro antes de dar entrada.`);
      // Compra vencida não entra. No saldo inicial, o vencido que já está na loja entra BLOQUEADO
      // (para a contagem bater e alguém dar baixa como perda).
      const vencido = linha.validade !== undefined && linha.validade < dia;
      if (vencido && tipo === "entrada")
        throw new ErroDeRegra("dados_invalidos", `A validade de "${item.nome}" (${linha.validade}) já passou. Produto vencido não entra no estoque.`);
      const q = await quantidadeNaBase(trx, item, linha.quantidade, linha.unidade);
      const lote = await l.novoLote(item.id, linha.validade ?? null, linha.lote ?? null);
      await l.mexer(item.id, lote, areas[k]!, linha.local, vencido, q);
      if (linha.valorCentavos !== undefined) l.entrada(item.id, q, BigInt(linha.valorCentavos), { ultimoCusto: true });
      else l.entrada(item.id, q, l.estimar(item.id, q), { estimado: true });
    }
    await l.fechar();
    if (tipo === "entrada") {
      // O custo informado de cada item, para a conta a pagar da compra (E30 PR 6; revisão do PR 768, L1): o valor só das linhas
      // com custo e quantas vieram sem (o estoque guarda o item já com o estimado; a conta leva só o dinheiro informado).
      const porItem = new Map<number, { valor: bigint; linhas: number; semCusto: number }>();
      for (const [k, linha] of d.itens.entries()) {
        const x = porItem.get(ids[k]!) ?? { valor: 0n, linhas: 0, semCusto: 0 };
        x.linhas++;
        if (linha.valorCentavos !== undefined) x.valor += BigInt(linha.valorCentavos);
        else x.semCusto++;
        porItem.set(ids[k]!, x);
      }
      for (const [itemId, x] of porItem)
        await sql`INSERT INTO estoque_entrada_item_informado (movimento_id, item_id, valor_centavos, linhas, linhas_sem_custo)
          VALUES (${mov}::bigint, ${itemId}, ${x.valor.toString()}::bigint, ${x.linhas}, ${x.semCusto})`.execute(trx);
    }
    const validadeCurta = tipo === "entrada" ? await conferirValidadeCurta(trx, ator!, mov, d.itens, ids, dia, true) : [];
    return { movimentoId: mov, repetido: false, validadeCurta, etiquetas: await etiquetasDoMovimento(trx, mov) };
  });
}

/**
 * D4a (ideia nº 15): a compra chegou com validade mais curta que o mínimo do ingrediente. Não recusa
 * (a mercadoria já está na loja): devolve o alerta para a tela e, se quem deu entrada não é de
 * compras, avisa o gerente geral (normal), para falar com o fornecedor. Um aviso por entrada.
 */
async function conferirValidadeCurta(
  trx: Trx,
  ator: Ator,
  movimentoId: string,
  linhas: readonly { validade?: string | undefined }[],
  ids: readonly number[],
  dia: string,
  avisar: boolean,
): Promise<ValidadeCurta[]> {
  const comValidade = linhas.flatMap((x, k) => (x.validade !== undefined ? [{ itemId: ids[k]!, validade: x.validade }] : []));
  if (!comValidade.length) return [];
  const minimos = await sql<{ item_id: number; minimo: number; nome: string }>`
    SELECT e.id AS item_id, i.validade_minima_dias AS minimo, i.nome FROM estoque_item e JOIN ingrediente i ON i.id = e.ingrediente_id
    WHERE e.id = ANY(${[...new Set(comValidade.map((x) => x.itemId))]}::int[]) AND i.validade_minima_dias IS NOT NULL`.execute(trx);
  const minimo = new Map(minimos.rows.map((x) => [x.item_id, x]));
  const curtas: ValidadeCurta[] = [];
  for (const x of comValidade) {
    const m = minimo.get(x.itemId);
    if (m === undefined) continue;
    const dias = diasEntre(dia, x.validade);
    if (dias < m.minimo) curtas.push({ itemId: x.itemId, nome: m.nome, validade: x.validade, dias, minimoDias: m.minimo });
  }
  if (avisar && curtas.length && !pode(ator.cargoAtivo, "compras.gerenciar")) {
    const u = await trx.selectFrom("unidade").select("id").orderBy("id").limit(1).executeTakeFirst();
    if (u) {
      const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
      const lista = curtas.map((c) => `"${c.nome}" vence ${ddmm(c.validade)} (mínimo ${c.minimoDias} dias)`).join("; ");
      await criarAviso(trx, {
        unidadeId: u.id,
        paraCargos: ["gerente_geral", "gerente"],
        tipo: TIPO_DO_AVISO_DE_VALIDADE_CURTA,
        prioridade: "normal",
        texto: `Entrada com validade curta: ${lista}. Fale com o fornecedor.`,
        dados: { movimentoId, itens: curtas.map((c) => ({ itemId: c.itemId, validade: c.validade, minimoDias: c.minimoDias })), acao: "ver_entrada" },
      });
    }
  }
  return curtas;
}

// ---------------------------------------------------------------- tirar um item de um lugar

/**
 * O miolo da transferência, da perda, do bloqueio e do desbloqueio: um item só, tirado de um lugar. A ordem é sempre esta:
 * garante e trava o item, abre o movimento, põe a quantidade na unidade do estoque, tira dos pedaços do `modo` e recusa se
 * não houver o bastante (a recusa desfaz a transação inteira). Quem chama confere antes a chave repetida e, depois, põe o que
 * tirou (`de`) onde for o caso e fecha (`l.fechar()`). `comoEsta` completa a frase da recusa (" livre", " bloqueado").
 */
async function tirarDeUmLugar(
  trx: Trx,
  ator: Ator,
  d: Referencia & { chave?: string | undefined; quantidade: string; unidade?: string | undefined; observacao?: string | null | undefined; loteId?: number | undefined },
  p: { cabecalho: Pick<Cabecalho, "tipo" | "motivo" | "recebidoPor">; assinatura: string; de: { area: AreaEstoque; local: LocalDoEstoque }; modo: Filtro["modo"]; comoEsta: string },
): Promise<{ movimentoId: string; l: Lancamento; itemId: number; q: bigint; de: { p: Pedaco; q: bigint }[] }> {
  const { area, local } = p.de;
  const [itemId] = await garantirItens(trx, [d]);
  const itens = await travarItens(trx, [itemId!]);
  const movimentoId = await novoMovimento(trx, {
    ...p.cabecalho,
    autorId: ator.usuarioId,
    observacao: d.observacao ?? null,
    chave: d.chave ?? null,
    assinatura: d.chave ? p.assinatura : null,
  });
  const l = new Lancamento(trx, movimentoId, itens);
  const item = l.item(itemId!);
  const q = await quantidadeNaBase(trx, item, d.quantidade, d.unidade);
  const { tirado, de } = await l.tirar(item.id, await pedacos(trx, item.id, { area, local, modo: p.modo, loteId: d.loteId }), q);
  if (tirado < q)
    throw new ErroDeRegra(
      "conflito",
      `Não há ${comUnidade(q, item)} de "${item.nome}"${p.comoEsta} em ${nomeDaArea(area)} (${NOME_DO_LOCAL[local].toLowerCase()})${await quantoHa(trx, ator, item, area, tirado)}.`,
    );
  return { movimentoId, l, itemId: item.id, q, de };
}

// ---------------------------------------------------------------- transferência

const lugar = z.object({ area, local }, { error: "Lugar em formato inválido." });
const esquemaTransferencia = z
  .object(
    {
      chave: chave.optional(),
      ...referencia,
      quantidade,
      unidade: unidade.optional(),
      de: lugar,
      para: lugar,
      /** Um lote específico; sem ele, o que vence primeiro sai primeiro. */
      loteId: id("Lote não encontrado.").optional(),
      /** Entre áreas: quem vai receber e confirmar (tem de cuidar da área de destino). */
      recebidoPor: id("Quem recebeu não foi encontrado.").optional(),
      observacao: textoLivre("Observação", 500).optional(),
    },
    { error: "Transferência em formato inválido." },
  )
  .refine(umItem, MSG_UM_ITEM)
  .refine((t) => t.de.area !== t.para.area || t.de.local !== t.para.local, "Origem e destino são o mesmo lugar.")
  .refine((t) => t.de.area === t.para.area || t.recebidoPor !== undefined, "Entre áreas, informe quem recebeu.");

/** Transferência entre áreas: fica "a receber" no destino até quem recebe confirmar (migração 0024). */
export type ResultadoDaTransferencia = Lancado & {
  aReceber: { recebimentoId: number; area: AreaEstoque; recebidoPor: { usuarioId: number; nome: string } } | null;
};

/**
 * Leva do em uso para o guardado (ou o contrário), na mesma área, na hora. De uma área para outra
 * (decisão do responsável, 25/11/2026): sai da origem e fica "a receber" na área de destino até a
 * pessoa indicada (ou a supervisão daquela área) confirmar, escolhendo em uso ou guardado; o local
 * de destino informado aqui é só sugestão. Só o livre e não vencido muda de lugar. Não muda o
 * total nem o valor do item.
 */
export async function transferir(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaTransferencia> {
  if (!ator) await exigir(db, ator, "estoque.cozinha");
  const d = validar(esquemaTransferencia, dados);
  await exigirAreas(db, ator, [d.de.area]);
  const entreAreas = d.de.area !== d.para.area;
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("transferencia", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return { ...ja, aReceber: await aReceberDaTransferencia(trx, ja.movimentoId) };
    if (entreAreas) await conferirQuemRecebe(trx, ator!.usuarioId, d.recebidoPor!, d.para.area);
    const { movimentoId, l, itemId, q, de } = await tirarDeUmLugar(trx, ator!, d, {
      cabecalho: { tipo: "transferencia", recebidoPor: entreAreas ? d.recebidoPor! : null },
      assinatura,
      de: d.de,
      modo: "livre",
      comoEsta: " livre",
    });
    // Entre áreas: os mesmos lotes ficam "a receber" no destino (a recusa os devolve).
    for (const x of de) await l.mexer(itemId, x.p.loteId, d.para.area, entreAreas ? "a_receber" : d.para.local, false, x.q);
    await l.fechar();
    if (!entreAreas) return { movimentoId, repetido: false, aReceber: null };
    await trx
      .insertInto("estoque_recebimento")
      .values({
        movimento_id: movimentoId,
        item_id: itemId,
        area_origem: d.de.area,
        local_origem: d.de.local,
        area_destino: d.para.area,
        local_sugerido: d.para.local,
        quantidade: textoQ4(q),
        recebido_por: d.recebidoPor!,
      })
      .execute();
    return { movimentoId, repetido: false, aReceber: await aReceberDaTransferencia(trx, movimentoId) };
  });
}

async function aReceberDaTransferencia(trx: Trx, movimentoId: string): Promise<ResultadoDaTransferencia["aReceber"]> {
  const r = await trx
    .selectFrom("estoque_recebimento as r")
    .innerJoin("usuario as u", "u.id", "r.recebido_por")
    .select(["r.id", "r.area_destino", "r.recebido_por", "u.nome"])
    .where("r.movimento_id", "=", movimentoId)
    .executeTakeFirst();
  return r ? { recebimentoId: r.id, area: r.area_destino, recebidoPor: { usuarioId: r.recebido_por, nome: r.nome } } : null;
}

/**
 * Quem recebe numa área tem de estar ativo, ter um cargo que cuida dela e não ser quem manda (a
 * confirmação é de outra pessoa; decisão 0027, item 9).
 */
async function conferirQuemRecebe(trx: Trx, quemManda: number, usuarioId: number, destino: AreaEstoque): Promise<void> {
  if (usuarioId === quemManda) throw new ErroDeRegra("dados_invalidos", "Quem manda não pode ser quem recebe.");
  const cargos = await trx
    .selectFrom("usuario_perfil as up")
    .innerJoin("usuario as u", "u.id", "up.usuario_id")
    .select("up.perfil_codigo")
    .where("up.usuario_id", "=", usuarioId)
    .where("up.removido_em", "is", null)
    .where("u.ativo", "=", true)
    .execute();
  if (!cargos.some((c) => pode(c.perfil_codigo, acaoDaArea(destino))))
    throw new ErroDeRegra("dados_invalidos", `Quem recebeu precisa cuidar da área ${nomeDaArea(destino)}.`);
}

// ---------------------------------------------------------------- perda, bloqueio, desbloqueio

const esquemaPerda = z
  .object(
    {
      chave: chave.optional(),
      ...referencia,
      quantidade,
      unidade: unidade.optional(),
      area,
      local,
      motivo: z.enum(MOTIVOS_DE_PERDA, { error: "Motivo da perda inválido." }),
      observacao: textoLivre("Observação", 500).optional(),
      loteId: id("Lote não encontrado.").optional(),
      /** A perda sai do que está bloqueado (ex.: descarte do que estava em quarentena). */
      doBloqueado: z.boolean({ error: "Do bloqueado: sim ou não." }).optional(),
    },
    { error: "Perda em formato inválido." },
  )
  .refine(umItem, MSG_UM_ITEM)
  .refine((p) => p.motivo !== "outro" || !!p.observacao, "Escreva o motivo na observação.");

/** Perda (estragou, venceu, caiu...). Sai primeiro o vencido, depois o que vence antes. */
export async function registrarPerda(db: Banco, ator: Ator | null, dados: unknown): Promise<Lancado> {
  if (!ator) await exigir(db, ator, "estoque.cozinha");
  const d = validar(esquemaPerda, dados);
  await exigirAreas(db, ator, [d.area]);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("perda", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return ja;
    const { movimentoId, l, itemId, q } = await tirarDeUmLugar(trx, ator!, d, {
      cabecalho: { tipo: "perda", motivo: d.motivo },
      assinatura,
      de: d,
      modo: d.doBloqueado ? "bloqueado" : "vencido_e_livre",
      comoEsta: d.doBloqueado ? " bloqueado" : "",
    });
    l.saida(itemId, q);
    await l.fechar();
    return { movimentoId, repetido: false };
  });
}

const esquemaBloqueio = z
  .object(
    {
      chave: chave.optional(),
      ...referencia,
      quantidade,
      unidade: unidade.optional(),
      area,
      local,
      motivo: z.enum(MOTIVOS_DE_BLOQUEIO, { error: "Motivo do bloqueio inválido." }).optional(),
      observacao: textoLivre("Observação", 500).optional(),
      loteId: id("Lote não encontrado.").optional(),
    },
    { error: "Bloqueio em formato inválido." },
  )
  .refine(umItem, MSG_UM_ITEM);

/** Separa do livre (quarentena, suspeita). O bloqueado não vai para consumo nem para venda. */
export async function bloquear(db: Banco, ator: Ator | null, dados: unknown): Promise<Lancado> {
  return mudarSituacao(db, ator, dados, "bloqueio");
}

/** Devolve ao livre o que estava bloqueado. */
export async function desbloquear(db: Banco, ator: Ator | null, dados: unknown): Promise<Lancado> {
  return mudarSituacao(db, ator, dados, "desbloqueio");
}

async function mudarSituacao(db: Banco, ator: Ator | null, dados: unknown, tipo: "bloqueio" | "desbloqueio"): Promise<Lancado> {
  if (!ator) await exigir(db, ator, "estoque.cozinha");
  const d = validar(esquemaBloqueio, dados);
  if (tipo === "bloqueio" && !d.motivo) throw new ErroDeRegra("dados_invalidos", "Escolha o motivo do bloqueio.");
  if (d.motivo === "outro" && !d.observacao) throw new ErroDeRegra("dados_invalidos", "Escreva o motivo na observação.");
  await exigirAreas(db, ator, [d.area]);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar(tipo, d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return ja;
    const { movimentoId, l, itemId, de } = await tirarDeUmLugar(trx, ator!, d, {
      cabecalho: { tipo, motivo: d.motivo ?? null },
      assinatura,
      de: d,
      modo: tipo === "bloqueio" ? "vencido_e_livre" : "bloqueado",
      comoEsta: tipo === "bloqueio" ? " livre" : " bloqueado",
    });
    for (const x of de) await l.mexer(itemId, x.p.loteId, d.area, d.local, tipo === "bloqueio", x.q);
    await l.fechar();
    return { movimentoId, repetido: false };
  });
}

// ---------------------------------------------------------------- consumo (E11 usa)

export type ItemDoConsumo = Referencia & {
  /** Quanto gastar, na unidade do estoque. Fração exata (da ficha) ou decimal em texto. */
  quantidade: Fracao | string;
  /** Área de onde sai; sem ela, a área do item. */
  area?: AreaEstoque;
};

export type DadosDoConsumo = {
  autorId: number;
  itens: readonly ItemDoConsumo[];
  /** Venda autorizada sem saldo (só loja física, com autorização): registra o que faltou. */
  permitirFalta?: boolean;
  /**
   * Recusa cedo, sem travar (decisão 0027, "recusa cedo do estoque"): antes da trava dos itens, confere o saldo com uma
   * leitura comum, com a mesma conta da parte travada (`quantoHaParaVenda`). Faltou: recusa na hora com o mesmo "Sem
   * saldo: ...", sem esperar quem está com a trava. Havendo saldo, segue e confere de novo com a trava (a que vale).
   * Ignorada com `permitirFalta`. Só o envio da comanda liga; NUNCA a confirmação do pagamento online (ali uma recusa
   * vira devolução do dinheiro) nem a rodada com reserva própria.
   */
  recusarSemTravar?: boolean;
  /**
   * Espera máxima pela trava dos itens, em ms (decisão 0027, "espera máxima do estoque"): o `lock_timeout` só em volta de
   * `travarItens`. Passou: erro 55P03 cru (a transação inteira volta); quem chama de fora traduz. Só o envio da comanda
   * liga (ERP_ESPERA_ESTOQUE_MS); NUNCA a confirmação do pagamento online nem o "Pagar" da loja e do totem.
   */
  esperaMaximaMs?: number;
  /**
   * Roda na MESMA transação, logo antes da trava dos itens (decisão 0027, "trava do estoque mais curta"; plano G3, PR 4),
   * depois da recusa cedo: o que quem chama grava e não depende da baixa (o envio: detalhamento do consumo, tickets e o
   * evento do ticket na outbox). Na baixa já gravada (a mesma chave), roda antes de devolver o gravado. Roda uma vez.
   * Um erro aqui desfaz a transação inteira, como antes.
   */
  antesDaTrava?: () => Promise<void>;
  /**
   * A mensagem de "sem saldo" diz quanto há (padrão). Falso para quem não é da gestão (contagem
   * cega): diz só o que falta e quanto precisa.
   */
  mostrarSaldo?: boolean;
  /**
   * Venda (RC-01, L = F - B - R): não gasta o que outros pedidos reservaram. `exceto` é a reserva da
   * própria rodada (convertida nesta baixa). Sem isto (uso interno, produção de preparo), o reservado
   * não segura o físico. `margemOnline` (delivery sem reserva própria; E12, decisão 0033): também
   * deixa de lado a margem do delivery do item, em cada área.
   */
  reservas?: { exceto: number | null; margemOnline?: boolean };
  /**
   * Obrigatória: a baixa acontece UMA vez (RC-01). O pedido usa a dele (ex.: "pedido:123:r2"); o
   * mesmo consumo de novo devolve o já gravado, venha de quem vier.
   */
  chave: string;
  origemTipo?: string;
  origemId?: string;
  motivo?: string;
  observacao?: string;
};

const esquemaDoConsumo = z
  .object(
    {
      autorId: id("Autor do consumo inválido."),
      permitirFalta: z.boolean().optional(),
      recusarSemTravar: z.boolean().optional(),
      esperaMaximaMs: z.number({ error: "Espera do estoque inválida." }).int("Espera do estoque inválida.").min(1, "Espera do estoque inválida.").max(60_000, "Espera do estoque inválida.").optional(),
      mostrarSaldo: z.boolean().optional(),
      reservas: z.object({ exceto: z.number().int().positive().nullable(), margemOnline: z.boolean().optional() }, { error: "Reservas do consumo inválidas." }).strict().optional(),
      chave,
      origemTipo: z.string().regex(/^[a-z_]{2,30}$/, "Origem do consumo inválida.").optional(),
      origemId: z.string().min(1, "Origem do consumo inválida.").max(60, "Origem do consumo inválida.").refine((v) => !/\p{Cc}/u.test(v), "Origem do consumo inválida.").optional(),
      motivo: z.string().trim().min(1, "Motivo inválido.").max(40, "Motivo com no máximo 40 letras.").refine((v) => !/\p{Cc}/u.test(v), "Motivo inválido.").optional(),
      observacao: textoLivre("Observação", 500).optional(),
    },
    { error: "Consumo em formato inválido." },
  )
  .refine((c) => (c.origemTipo === undefined) === (c.origemId === undefined), "Origem do consumo: tipo e número juntos.");

export type ResultadoDoConsumo = Lancado & {
  /** O que não havia (só com `permitirFalta`). */
  faltas: { itemId: number; nome: string; unidade: string; quantidade: string; area?: AreaEstoque }[];
  /** Itens em que o consumo precisou trazer do guardado (aviso da E10). */
  usouGuardado: { itemId: number; nome: string; unidade: string; quantidade: string }[];
};

/**
 * Baixa de estoque DENTRO da transação de quem chama (o pedido da E11, na mesma transação do
 * pedido e do outbox). Sai primeiro do em uso; se faltar, traz do guardado sozinho (linhas
 * marcadas como automáticas: passagem, não consumo) e consome. Sem saldo: recusa, ou, com
 * `permitirFalta`, consome o que há e registra o que faltou (para a contagem).
 * Quem chama já conferiu a permissão. Lote vencido ou bloqueado nunca é consumido.
 */
export async function consumirNaTransacao(trx: Trx, dados: DadosDoConsumo): Promise<ResultadoDoConsumo> {
  const extra = validar(esquemaDoConsumo, { ...dados, itens: undefined });
  const d = { ...extra, itens: dados.itens };
  if (!Array.isArray(d.itens) || d.itens.length === 0) throw new ErroDeRegra("dados_invalidos", "Nada para consumir.");
  if (d.itens.length > ITENS_POR_LANCAMENTO) throw new ErroDeRegra("dados_invalidos", "Itens demais num consumo.");
  for (const i of d.itens) {
    if (!umItem(i)) throw new ErroDeRegra("dados_invalidos", MSG_UM_ITEM);
    validar(z.object({ ...referencia, area: area.optional() }, { error: "Item do consumo em formato inválido." }), { ingredienteId: i.ingredienteId, preparoId: i.preparoId, area: i.area });
  }
  // Fração exata por linha; o mesmo item (mesma área) soma exato e só então arredonda.
  const exatas = d.itens.map((i) => {
    const f = typeof i.quantidade === "string" ? (q4(i.quantidade) === null ? null : new Fracao(q4(i.quantidade)!, ESCALA)) : i.quantidade;
    if (f === null || f.n < 0n) throw new ErroDeRegra("dados_invalidos", "Quantidade do consumo inválida.");
    return f;
  });
  const assinatura = assinar("consumo", {
    itens: d.itens.map((i, k) => [i.ingredienteId ?? null, i.preparoId ?? null, i.area ?? null, `${exatas[k]!.n}/${exatas[k]!.d}`]),
    permitirFalta: d.permitirFalta ?? false,
    origem: [d.origemTipo ?? null, d.origemId ?? null],
  });
  const ja = await jaLancado(trx, d.chave, assinatura);
  if (ja) {
    // Aqui não há trava (a baixa já existe). Para o envio é redundante: a gravação de reserva no fim do envio
    // (`gravarAntesDaTrava` em pedidos.ts, logo depois da baixa) cobriria este caso; fica para o gancho cumprir o que
    // promete a qualquer quem chame (roda uma vez, antes de devolver) e não muda trava nem ordem (revisão do PR 600, L2).
    await dados.antesDaTrava?.();
    return { ...ja, ...(await resumoDoConsumo(trx, ja.movimentoId)) };
  }
  const ids = await garantirItens(trx, d.itens);
  if (d.recusarSemTravar && !d.permitirFalta) await recusarSemTravar(trx, d, ids, exatas);
  // O que quem chama grava na mesma transação e não depende da baixa (o envio: detalhamento, tickets e outbox) vai AQUI,
  // antes da trava: a linha do item fica presa só até o COMMIT, e tudo o que vem depois dela é espera para os outros.
  await dados.antesDaTrava?.();
  const itens = d.esperaMaximaMs === undefined ? await travarItens(trx, ids) : await travarItensComEspera(trx, ids, d.esperaMaximaMs);
  const mov = await novoMovimento(trx, {
    tipo: "consumo",
    autorId: d.autorId,
    motivo: d.motivo ?? null,
    observacao: d.observacao ?? null,
    chave: d.chave,
    assinatura,
    origemTipo: d.origemTipo ?? null,
    origemId: d.origemId ?? null,
  });
  const l = new Lancamento(trx, mov, itens, true);
  const pedidos = somarPorItemEArea(d.itens, exatas, ids, itens);
  // Tudo o que a conta lê vem de uma vez, já com os itens travados: por item seriam várias idas ao banco com os outros esperando.
  const comSaida = pedidos.filter((p) => p.q > 0n);
  const livres = await livresDosPares(trx, comSaida);
  // Venda: o que outros pedidos reservaram e a margem do delivery (canal online é rígido, RC-09) não estão livres.
  const fotos = d.reservas ? await fotosParaVenda(trx, comSaida, { exceto: d.reservas.exceto, margem: d.reservas.margemOnline === true }) : null;
  const faltas: ResultadoDoConsumo["faltas"] = [];
  const usouGuardado: ResultadoDoConsumo["usouGuardado"] = [];
  const semSaldo: string[] = [];
  for (const p of comSaida) {
    const item = l.item(p.itemId);
    // Os itens já estão travados: a conta vale.
    let limite = p.q;
    const foto = fotos?.get(chaveDoPar(p));
    if (foto) {
      const { livre, reservado: r, margem: m } = foto;
      if (r + m > 0n) {
        const paraVenda = quantoHaParaVenda(livre, r, m);
        if (paraVenda < limite) limite = paraVenda;
        // Liberação sem saldo não come o que está reservado (pedido pago aguardando, decisão 0031
        // item 27): o material existe, mas é de outro pedido. Recusa dizendo isso.
        if (d.permitirFalta && limite < p.q && livre > limite) {
          semSaldo.push(`"${item.nome}" (o que há está reservado para pedido aguardando pagamento)`);
          continue;
        }
      }
    }
    const { emUso, guardado } = livres.get(chaveDoPar(p))!;
    const gasto = await gastarDosPedacos(l, item.id, p.area, limite, emUso, () => guardado);
    const trazido = gasto.trazido;
    const falta = gasto.falta + (p.q - limite);
    if (trazido > 0n) usouGuardado.push({ itemId: item.id, nome: item.nome, unidade: item.unidade, quantidade: textoQ4(trazido) });
    if (falta > 0n) {
      if (!d.permitirFalta) {
        semSaldo.push(textoDaFalta(item, p.area, p.q, p.q - falta, d.mostrarSaldo));
        continue;
      }
      l.faltou(item.id, falta);
      faltas.push({ itemId: item.id, nome: item.nome, unidade: item.unidade, quantidade: textoQ4(falta), area: p.area });
    }
    l.saida(item.id, p.q - falta);
  }
  if (semSaldo.length) throw recusaSemSaldo(semSaldo);
  if (!comSaida.length) throw new ErroDeRegra("dados_invalidos", "Nada para consumir (as quantidades deram zero).");
  await l.fechar();
  return { movimentoId: mov, repetido: false, faltas, usouGuardado };
}

/**
 * Quanto do item há para venda numa área (RC-01, L = F - B - R): o livre (em uso e guardado, sem bloqueio nem vencido)
 * menos o que outros pedidos reservaram e, no delivery sem reserva própria, a margem online. Nunca negativo.
 * Conta pura e ÚNICA: a conferência cedo (sem trava) e a baixa travada usam esta mesma função, para nunca divergirem.
 */
export function quantoHaParaVenda(livre: bigint, reservado: bigint, margem: bigint): bigint {
  const fora = reservado + margem;
  return livre > fora ? livre - fora : 0n;
}

type PedidoDoItem = { itemId: number; area: AreaEstoque; q: bigint };

/**
 * Mesmo item em duas linhas (ex.: pão no lanche e no adicional): soma a fração exata por item e área e só então
 * arredonda (`q4DaFracao`). Em ordem de item e área. Usada pela conferência cedo e pela parte travada.
 */
function somarPorItemEArea(linhas: readonly ItemDoConsumo[], exatas: readonly Fracao[], ids: readonly number[], itens: ReadonlyMap<number, ItemTravado>): PedidoDoItem[] {
  const somas = new Map<string, { itemId: number; area: AreaEstoque; f: Fracao }>();
  linhas.forEach((i, k) => {
    const item = itens.get(ids[k]!);
    if (!item) throw new Error(`Item ${ids[k]} não lido.`);
    const ar = i.area ?? item.areaPadrao;
    const ch = `${item.id}:${ar}`;
    const atual = somas.get(ch);
    if (atual) atual.f = atual.f.mais(exatas[k]!);
    else somas.set(ch, { itemId: item.id, area: ar, f: exatas[k]! });
  });
  return [...somas.values()]
    .map((p) => {
      const q = q4DaFracao(p.f);
      if (q > QUANTIDADE_MAXIMA) throw new ErroDeRegra("dados_invalidos", "Quantidade do consumo grande demais.");
      return { itemId: p.itemId, area: p.area, q };
    })
    .sort((a, b) => a.itemId - b.itemId || a.area.localeCompare(b.area));
}

/** A recusa da baixa por falta: o sinal em `dados` diz a quem chama que foi falta de saldo, sem ler o texto. */
const recusaSemSaldo = (itens: readonly string[]) => new ErroDeRegra("conflito", `Sem saldo: ${itens.join("; ")}.`, { semSaldo: true });

/** Um item do "Sem saldo: ...": o mesmo texto na conferência cedo e na travada. */
function textoDaFalta(item: ItemTravado, area: AreaEstoque, precisa: bigint, ha: bigint, mostrarSaldo: boolean | undefined): string {
  return mostrarSaldo === false
    ? `"${item.nome}" (precisa ${comUnidade(precisa, item)} em ${nomeDaArea(area)})`
    : `"${item.nome}" (precisa ${comUnidade(precisa, item)}, há ${comUnidade(ha, item)} livre em ${nomeDaArea(area)})`;
}

/**
 * A conferência cedo (`recusarSemTravar`): lê os itens sem `FOR UPDATE` e faz a mesma conta da parte travada. Faltou:
 * recusa já, com o mesmo texto. Não grava nada. O livre (em uso + guardado), o reservado e a margem de todos os itens
 * vêm de UMA instrução só (`fotosParaVenda`): um retrato só do banco, nunca metade de uma gravação de outra
 * conexão. O retrato pode ser de um instante antes de quem está com a trava terminar (ex.: uma entrada sendo gravada);
 * por isso ela só RECUSA cedo: quem passa aqui é conferido de novo, com a trava, na baixa.
 */
async function recusarSemTravar(trx: Trx, d: { itens: readonly ItemDoConsumo[]; reservas?: DadosDoConsumo["reservas"]; mostrarSaldo?: boolean }, ids: readonly number[], exatas: readonly Fracao[]): Promise<void> {
  const itens = await lerItens(trx, ids);
  const semSaldo: string[] = [];
  const pedidos = somarPorItemEArea(d.itens, exatas, ids, itens).filter((p) => p.q > 0n);
  const fotos = await fotosParaVenda(trx, pedidos, { exceto: d.reservas?.exceto ?? null, margem: d.reservas?.margemOnline === true, cedo: true });
  for (const p of pedidos) {
    const item = itens.get(p.itemId)!;
    const f = fotos.get(chaveDoPar(p))!;
    // Sem `reservas` (uso interno), a parte travada não desconta o reservado: aqui também não.
    const ha = d.reservas ? quantoHaParaVenda(f.livre, f.reservado, f.margem) : quantoHaParaVenda(f.livre, 0n, 0n);
    if (ha < p.q) semSaldo.push(textoDaFalta(item, p.area, p.q, ha, d.mostrarSaldo));
  }
  if (semSaldo.length) throw recusaSemSaldo(semSaldo);
}

/**
 * Gasta `q` do em uso livre da área (o que vence primeiro antes); se faltar, traz do guardado
 * (linhas automáticas) e gasta. Não mexe no valor. Devolve o que faltou e o que veio do guardado.
 */
async function gastarDaArea(trx: Trx, l: Lancamento, itemId: number, area: AreaEstoque, q: bigint): Promise<{ falta: bigint; trazido: bigint }> {
  const ler = (local: LocalDoEstoque) => pedacos(trx, itemId, { area, local, modo: "livre" });
  return gastarDosPedacos(l, itemId, area, q, await ler("em_uso"), () => ler("guardado"));
}

/** `gastarDaArea` com o livre já lido (o guardado só é pedido se o em uso não bastar). */
async function gastarDosPedacos(l: Lancamento, itemId: number, area: AreaEstoque, q: bigint, emUso: readonly Pedaco[], lerGuardado: () => readonly Pedaco[] | Promise<readonly Pedaco[]>): Promise<{ falta: bigint; trazido: bigint }> {
  const r1 = await l.tirar(itemId, emUso, q);
  let falta = q - r1.tirado;
  let trazido = 0n;
  if (falta > 0n) {
    const r2 = await l.tirar(itemId, await lerGuardado(), falta, true);
    for (const x of r2.de) {
      await l.mexer(itemId, x.p.loteId, area, "em_uso", false, x.q, true);
      await l.mexer(itemId, x.p.loteId, area, "em_uso", false, -x.q);
    }
    trazido = r2.tirado;
    falta -= r2.tirado;
  }
  return { falta, trazido };
}

async function resumoDoConsumo(trx: Trx, movimentoId: string): Promise<Pick<ResultadoDoConsumo, "faltas" | "usouGuardado">> {
  const r = await sql<{ item_id: number; nome: string; unidade: string; faltou: string; trazido: string }>`
    SELECT mi.item_id, coalesce(i.nome, f.nome) AS nome, coalesce(i.unidade_base, f.unidade_rendimento) AS unidade, mi.faltou::text AS faltou,
      coalesce((SELECT sum(-l.quantidade) FROM estoque_movimento_linha l
                 WHERE l.movimento_id = mi.movimento_id AND l.item_id = mi.item_id AND l.automatica AND l.local = 'guardado'), 0)::text AS trazido
    FROM estoque_movimento_item mi JOIN estoque_item e ON e.id = mi.item_id
    LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id
    WHERE mi.movimento_id = ${movimentoId}::bigint ORDER BY mi.item_id`.execute(trx);
  return {
    faltas: r.rows.filter((x) => q4DoBanco(x.faltou) > 0n).map((x) => ({ itemId: x.item_id, nome: x.nome, unidade: x.unidade, quantidade: textoQ4(q4DoBanco(x.faltou)) })),
    usouGuardado: r.rows.filter((x) => q4DoBanco(x.trazido) > 0n).map((x) => ({ itemId: x.item_id, nome: x.nome, unidade: x.unidade, quantidade: textoQ4(q4DoBanco(x.trazido)) })),
  };
}

// ---------------------------------------------------------------- consultas

/** Áreas que o cargo ativo pode ver. */
export function areasDoAtor(ator: Ator | null): AreaEstoque[] {
  if (!ator) return [];
  return AREAS_ESTOQUE.filter((a) => pode(ator.cargoAtivo, acaoDaArea(a)));
}

/** Recusa quem não cuida de nenhuma área do estoque. */
export async function exigirAlgumaArea(db: Banco, ator: Ator | null): Promise<{ ator: Ator; areas: AreaEstoque[] }> {
  const areas = areasDoAtor(ator);
  if (!ator || areas.length === 0 || ator.segundoFator === "pendente") {
    await exigir(db, ator, "estoque.cozinha", { tipo: "estoque" });
  }
  return { ator: ator!, areas };
}

/**
 * Áreas dos Custos do estoque (só leitura; decisão 0064): com `custos.ver_estoque`, todas as áreas, mesmo sem cuidar de
 * nenhuma (o financeiro); sem ela, as áreas que a pessoa cuida (`exigirAlgumaArea`). Serve só aos relatórios de custos:
 * nenhuma gravação do estoque passa por aqui.
 */
export async function exigirAreasDosCustos(db: Banco, ator: Ator | null): Promise<{ ator: Ator; areas: AreaEstoque[] }> {
  if (ator && pode(ator.cargoAtivo, "custos.ver_estoque")) {
    const a = await exigir(db, ator, "custos.ver_estoque", { tipo: "estoque" });
    return { ator: a, areas: [...AREAS_ESTOQUE] };
  }
  return exigirAlgumaArea(db, ator);
}

/** O painel das áreas dadas, para os relatórios de custos (o valor só com custos.ver; contagem aberta continua cega). */
async function painelParaOsCustos(db: Banco, ator: Ator, areas: readonly AreaEstoque[]): Promise<ItemDoPainel[]> {
  return esconderEmContagem(db, ator, await carregarPainel(db, areas, pode(ator.cargoAtivo, "custos.ver")));
}

export type SaldoDaArea = {
  area: AreaEstoque;
  /** Quantidades: nulas enquanto há contagem aberta do item nesta área (contagem cega; só a gestão vê). */
  emUso: string | null;
  guardado: string | null;
  bloqueado: string | null;
  vencido: string | null;
  /** Livre para usar agora (sem bloqueado e sem vencido; o "a receber" não entra). Ainda sem descontar o reservado (E12, decisão 0031 item 30). */
  livre: string | null;
  /** Veio de outra área e espera quem recebe confirmar (não é livre nem é consumido). */
  aReceber: string | null;
  /** Há contagem aberta do item nesta área. */
  emContagem: boolean;
  /** Só com custos.ver: valor proporcional ao custo médio. */
  valorCentavos: string | null;
};

export type ItemDoPainel = {
  itemId: number | null;
  ingredienteId: number | null;
  preparoId: number | null;
  nome: string;
  /** Código do produto para a etiqueta (BAC = bacalhau; ideia nº 16). */
  codigo: string | null;
  /** Falso: o produto não usa etiqueta (sal, açúcar, descartáveis) e o lote entra sem código. */
  usaEtiqueta: boolean;
  /** Etiquetas dos lotes com saldo nas áreas da pessoa (para achar pelo código: BAC-002). */
  etiquetas: string[];
  unidade: string;
  areaPadrao: AreaEstoque;
  /** Nulo enquanto há contagem aberta do item numa área da pessoa (contagem cega). */
  total: string | null;
  valorCentavos: string | null;
  custoMedioCentavos: string | null;
  emContagem: boolean;
  /** Menor validade com saldo (para "vence logo"). */
  proximaValidade: string | null;
  areas: SaldoDaArea[];
  /**
   * Situação de reposição (E10) nas áreas da pessoa que já têm estado (linha definida ou saldo).
   * Sem quantidades. Some enquanto há contagem aberta do item na área (contagem cega).
   */
  reposicao: SituacaoDaArea[];
};

export type SituacaoDaArea = { area: AreaEstoque; situacao: "saudavel" | "repor" | "emergencia" | "esgotado"; usandoGuardado: boolean; abastecer: boolean };

type LinhaDoSaldo = { item_id: number; area: AreaEstoque; local: LocalDoSaldo; bloqueado: boolean; vencido: boolean; quantidade: string; validade: string | null; etiqueta: string | null };

async function saldosDosItens(db: Banco, itemIds: readonly number[]): Promise<LinhaDoSaldo[]> {
  if (itemIds.length === 0) return [];
  const r = await sql<LinhaDoSaldo>`
    SELECT s.item_id, s.area, s.local, s.bloqueado, coalesce(l.validade < hoje_na_loja(), false) AS vencido,
      s.quantidade::text AS quantidade, to_char(l.validade, 'YYYY-MM-DD') AS validade, l.etiqueta
    FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
    WHERE s.item_id = ANY(${[...itemIds]}::int[]) AND s.quantidade > 0`.execute(db);
  return r.rows;
}

function montarAreas(linhas: readonly LinhaDoSaldo[], areasVisiveis: readonly AreaEstoque[], qTotal: bigint, vTotal: bigint, comValor: boolean): SaldoDaArea[] {
  const porArea = new Map<AreaEstoque, { emUso: bigint; guardado: bigint; bloqueado: bigint; vencido: bigint; aReceber: bigint }>();
  for (const s of linhas) {
    if (!areasVisiveis.includes(s.area)) continue;
    const a = porArea.get(s.area) ?? { emUso: 0n, guardado: 0n, bloqueado: 0n, vencido: 0n, aReceber: 0n };
    const q = q4DoBanco(s.quantidade);
    porArea.set(s.area, a);
    // A receber: ainda não é da área (nem livre, nem bloqueado, nem vencido) até alguém confirmar.
    if (s.local === "a_receber") {
      a.aReceber += q;
      continue;
    }
    if (s.local === "em_uso") a.emUso += q;
    else a.guardado += q;
    if (s.bloqueado) a.bloqueado += q;
    else if (s.vencido) a.vencido += q;
  }
  return [...porArea.entries()]
    .sort((x, y) => AREAS_ESTOQUE.indexOf(x[0]) - AREAS_ESTOQUE.indexOf(y[0]))
    .map(([ar, a]) => ({
      area: ar,
      emUso: textoQ4(a.emUso),
      guardado: textoQ4(a.guardado),
      bloqueado: textoQ4(a.bloqueado),
      vencido: textoQ4(a.vencido),
      livre: textoQ4(a.emUso + a.guardado - a.bloqueado - a.vencido),
      aReceber: textoQ4(a.aReceber),
      valorCentavos: comValor ? valorDaSaida(qTotal, vTotal, a.emUso + a.guardado + a.aReceber).toString() : null,
      emContagem: false,
    }));
}

/**
 * Painel do estoque: todo ingrediente ativo e todo preparo ativo das áreas que a pessoa cuida
 * (mesmo zerados), mais os itens que têm saldo nessas áreas. Valores só com `custos.ver`.
 */
export async function painelDoEstoque(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<ItemDoPainel[]> {
  const f = validar(z.object({ area: area.optional() }, { error: "Filtro em formato inválido." }), filtro);
  const { ator: a, areas: visiveis } = await exigirAlgumaArea(db, ator);
  if (f.area && !visiveis.includes(f.area)) await exigir(db, ator, acaoDaArea(f.area), { tipo: "estoque_area", id: f.area });
  const areas = f.area ? [f.area] : visiveis;
  return esconderEmContagem(db, a, await carregarPainel(db, areas, pode(a.cargoAtivo, "custos.ver")));
}

async function carregarPainel(db: Banco, areas: readonly AreaEstoque[], comValor: boolean, ref?: Referencia): Promise<ItemDoPainel[]> {
  const candidatos = ref
    ? sql`SELECT ${ref.ingredienteId ?? null}::int AS ingrediente_id, ${ref.preparoId ?? null}::int AS preparo_id`
    : sql`
      SELECT i.id AS ingrediente_id, NULL::int AS preparo_id FROM ingrediente i WHERE i.ativo AND i.area_estoque = ANY(${areas}::text[])
      UNION
      SELECT NULL::int, f.id FROM ficha f
        LEFT JOIN estoque_item e ON e.preparo_id = f.id
        WHERE f.tipo = 'preparo' AND f.ativo AND coalesce(e.area_preparo, 'cozinha') = ANY(${areas}::text[])
      UNION
      SELECT e.ingrediente_id, e.preparo_id FROM estoque_item e
        WHERE EXISTS (SELECT 1 FROM estoque_saldo s WHERE s.item_id = e.id AND s.quantidade > 0 AND s.area = ANY(${areas}::text[]))`;
  const r = await sql<{ item_id: number | null; ingrediente_id: number | null; preparo_id: number | null; nome: string; codigo: string | null; usa_etiqueta: boolean | null; unidade: string; area: AreaEstoque; quantidade: string; valor: string }>`
    WITH candidatos AS (${candidatos})
    SELECT e.id AS item_id, c.ingrediente_id, c.preparo_id, coalesce(i.nome, f.nome) AS nome, ep.codigo, ep.usa_etiqueta,
      coalesce(i.unidade_base, f.unidade_rendimento) AS unidade, coalesce(i.area_estoque, e.area_preparo, 'cozinha') AS area,
      coalesce(e.quantidade, 0)::text AS quantidade, coalesce(e.valor_centavos, 0)::text AS valor
    FROM candidatos c
    LEFT JOIN ingrediente i ON i.id = c.ingrediente_id
    LEFT JOIN ficha f ON f.id = c.preparo_id AND f.tipo = 'preparo'
    LEFT JOIN estoque_item e ON (e.ingrediente_id = c.ingrediente_id OR e.preparo_id = c.preparo_id)
    LEFT JOIN etiqueta_produto ep ON (ep.ingrediente_id = c.ingrediente_id OR ep.preparo_id = c.preparo_id)
    WHERE i.id IS NOT NULL OR f.id IS NOT NULL
    ORDER BY lower(coalesce(i.nome, f.nome)), c.ingrediente_id NULLS LAST, c.preparo_id`.execute(db);
  const saldos = await saldosDosItens(
    db,
    r.rows.flatMap((x) => (x.item_id === null ? [] : [x.item_id])),
  );
  const porItem = new Map<number, LinhaDoSaldo[]>();
  for (const s of saldos) porItem.set(s.item_id, [...(porItem.get(s.item_id) ?? []), s]);
  const situacoes = await situacoesDosItens(
    db,
    r.rows.flatMap((x) => (x.item_id === null ? [] : [x.item_id])),
    areas,
  );
  return r.rows.map((x) => {
    const qT = q4DoBanco(x.quantidade);
    const vT = BigInt(x.valor);
    const linhas = x.item_id === null ? [] : (porItem.get(x.item_id) ?? []);
    const validades = linhas.filter((s) => s.validade !== null && areas.includes(s.area)).map((s) => s.validade!);
    // Só o que está nas áreas que a pessoa vê (o total das outras áreas não aparece).
    const qVisivel = linhas.filter((s) => areas.includes(s.area)).reduce((t, s) => t + q4DoBanco(s.quantidade), 0n);
    return {
      itemId: x.item_id,
      ingredienteId: x.ingrediente_id,
      preparoId: x.preparo_id,
      nome: x.nome,
      codigo: x.codigo,
      usaEtiqueta: x.usa_etiqueta ?? true,
      etiquetas: [...new Set(linhas.filter((s) => s.etiqueta !== null && areas.includes(s.area)).map((s) => s.etiqueta!))].sort(),
      unidade: x.unidade,
      areaPadrao: x.area,
      total: textoQ4(qVisivel),
      valorCentavos: comValor ? valorDaSaida(qT, vT, qVisivel).toString() : null,
      custoMedioCentavos: comValor ? custoMedioPorUnidade(qT, vT) : null,
      proximaValidade: validades.length ? validades.sort()[0]! : null,
      emContagem: false,
      areas: montarAreas(linhas, areas, qT, vT, comValor),
      reposicao: x.item_id === null ? [] : (situacoes.get(x.item_id) ?? []),
    };
  });
}

/** Estado de reposição (E10) dos itens nas áreas vistas, na ordem das áreas. */
async function situacoesDosItens(db: Banco, itemIds: readonly number[], areas: readonly AreaEstoque[]): Promise<Map<number, SituacaoDaArea[]>> {
  const m = new Map<number, SituacaoDaArea[]>();
  if (itemIds.length === 0) return m;
  const r = (
    await sql<{ item_id: number; area: string; situacao: string; usando_guardado: boolean; abastecer: boolean }>`
      SELECT item_id, area, situacao, usando_guardado, abastecer FROM estoque_reposicao_estado
      WHERE item_id = ANY(${[...itemIds]}::int[]) AND area = ANY(${[...areas]}::text[])`.execute(db)
  ).rows;
  for (const x of r.sort((a, b) => AREAS_ESTOQUE.indexOf(a.area as AreaEstoque) - AREAS_ESTOQUE.indexOf(b.area as AreaEstoque)))
    m.set(x.item_id, [
      ...(m.get(x.item_id) ?? []),
      { area: x.area as AreaEstoque, situacao: x.situacao as SituacaoDaArea["situacao"], usandoGuardado: x.usando_guardado, abastecer: x.abastecer },
    ]);
  return m;
}

/**
 * Contagem cega fora da tela da contagem: enquanto houver contagem aberta de um item numa área,
 * quem não é da gestão (sem `estoque.desfazer`) não vê as quantidades dele nessa área, no painel,
 * no item nem no histórico.
 */
async function esconderEmContagem<T extends ItemDoPainel>(db: Banco, ator: Ator, itens: T[]): Promise<T[]> {
  if (pode(ator.cargoAtivo, "estoque.desfazer")) return itens;
  const ids = itens.flatMap((i) => (i.itemId === null ? [] : [i.itemId]));
  if (!ids.length) return itens;
  const abertas = await sql<{ item_id: number; area: AreaEstoque }>`
    SELECT DISTINCT ci.item_id, c.area FROM estoque_contagem c JOIN estoque_contagem_item ci ON ci.contagem_id = c.id
    WHERE ci.item_id = ANY(${ids}::int[]) AND ${CONTAGEM_ABERTA}`.execute(db);
  if (!abertas.rows.length) return itens;
  const chaves = new Set(abertas.rows.map((x) => `${x.item_id}:${x.area}`));
  return itens.map((i) => {
    if (i.itemId === null) return i;
    const areas = i.areas.map((a) =>
      chaves.has(`${i.itemId}:${a.area}`) ? { ...a, emUso: null, guardado: null, bloqueado: null, vencido: null, livre: null, aReceber: null, valorCentavos: null, emContagem: true } : a,
    );
    const algum = areas.some((a) => a.emContagem) || chaves.has(`${i.itemId}:${i.areaPadrao}`);
    // A situação também conta quanto há: some na área em contagem.
    const reposicao = i.reposicao.filter((x) => !chaves.has(`${i.itemId}:${x.area}`));
    return algum ? { ...i, areas, reposicao, etiquetas: [], proximaValidade: null, total: null, valorCentavos: null, emContagem: true } : { ...i, reposicao };
  });
}

export type LoteDoItem = {
  loteId: number;
  validade: string | null;
  vencido: boolean;
  codigo: string | null;
  /** Etiqueta do sistema (BAC-002); nula se o produto não usa etiqueta ou o lote é de antes dela. */
  etiqueta: string | null;
  entrouEm: string;
  saldos: { area: AreaEstoque; local: LocalDoSaldo; bloqueado: boolean; quantidade: string | null }[];
};

export type EstoqueDoItem = ItemDoPainel & { lotes: LoteDoItem[] };

/**
 * Um item com os lotes e onde cada lote está. Vê quem cuida da área do item ou de uma área onde
 * ele tem saldo; mostra só o que está nas áreas da pessoa.
 */
export async function estoqueDoItem(db: Banco, ator: Ator | null, ref: unknown): Promise<EstoqueDoItem> {
  const r = validar(z.object(referencia, { error: "Item em formato inválido." }).refine(umItem, MSG_UM_ITEM), ref);
  const { ator: a, areas } = await exigirAlgumaArea(db, ator);
  const [item] = await carregarPainel(db, areas, pode(a.cargoAtivo, "custos.ver"), r);
  if (!item) throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
  if (!areas.includes(item.areaPadrao) && item.areas.length === 0 && item.itemId !== null) {
    // Sem saldo agora nas áreas da pessoa: ainda vê se já houve movimento nelas (o histórico não some).
    const teve = await sql<{ ok: boolean }>`SELECT EXISTS (SELECT 1 FROM estoque_movimento_linha WHERE item_id = ${item.itemId} AND area = ANY(${areas}::text[])) AS ok`.execute(db);
    if (!teve.rows[0]!.ok) await exigir(db, a, acaoDaArea(item.areaPadrao), { tipo: "estoque_area", id: item.areaPadrao });
  } else if (!areas.includes(item.areaPadrao) && item.areas.length === 0) await exigir(db, a, acaoDaArea(item.areaPadrao), { tipo: "estoque_area", id: item.areaPadrao });
  const lotes: LoteDoItem[] = [];
  if (item.itemId !== null) {
    const l = await sql<{ id: number; validade: string | null; vencido: boolean; codigo: string | null; etiqueta: string | null; entrou: string; area: AreaEstoque; local: LocalDoSaldo; bloqueado: boolean; quantidade: string }>`
      SELECT l.id, to_char(l.validade, 'YYYY-MM-DD') AS validade, coalesce(l.validade < hoje_na_loja(), false) AS vencido, l.codigo, l.etiqueta,
        to_char(l.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS entrou, s.area, s.local, s.bloqueado, s.quantidade::text AS quantidade
      FROM estoque_lote l JOIN estoque_saldo s ON s.lote_id = l.id
      WHERE l.item_id = ${item.itemId} AND s.quantidade > 0 AND s.area = ANY(${areas}::text[])
      ORDER BY l.validade ASC NULLS LAST, l.id, s.area, s.local, s.bloqueado`.execute(db);
    const porLote = new Map<number, LoteDoItem>();
    for (const x of l.rows) {
      let lote = porLote.get(x.id);
      if (!lote) {
        lote = { loteId: x.id, validade: x.validade, vencido: x.vencido, codigo: x.codigo, etiqueta: x.etiqueta, entrouEm: x.entrou, saldos: [] };
        porLote.set(x.id, lote);
        lotes.push(lote);
      }
      lote.saldos.push({ area: x.area, local: x.local, bloqueado: x.bloqueado, quantidade: textoQ4(q4DoBanco(x.quantidade)) });
    }
  }
  const [visto] = await esconderEmContagem(db, a, [item]);
  const escondidas = new Set(visto!.areas.filter((x) => x.emContagem).map((x) => x.area));
  return {
    ...visto!,
    // Contagem cega (decisão do responsável, 03/12/2026): na área em contagem os pacotes somem da
    // lista (nem quantos são, nem a validade, nem a etiqueta); voltam quando a contagem fechar.
    // O pacote com parte na área contada some inteiro (mostrar a outra parte revelaria a validade).
    lotes: lotes.filter((l) => !l.saldos.some((x) => escondidas.has(x.area))),
  };
}

export type MovimentoDoHistorico = {
  movimentoId: string;
  tipo: string;
  motivo: string | null;
  observacao: string | null;
  quando: string;
  autor: string;
  /** A mudança (nas áreas que a pessoa vê). */
  quantidade: string | null;
  /** Total depois do movimento; nulo para quem não vê todas as áreas. */
  quantidadeDepois: string | null;
  valorCentavos: string | null;
  valorDepois: string | null;
  faltou: string;
  custoEstimado: boolean;
  usouGuardado: boolean;
  desfeitoPor: string | null;
  /**
   * Mudança entre áreas (migração 0024): a que mandou fica "a_receber", "confirmado" ou "recusado";
   * a que tirou do "a receber" é a "confirmacao" ou a "devolucao". Nenhuma delas se desfaz.
   */
  recebimento: "a_receber" | "confirmado" | "recusado" | "confirmacao" | "devolucao" | null;
};

/** Histórico do item (o mais novo primeiro), com o saldo depois de cada movimento. */
export async function historicoDoItem(db: Banco, ator: Ator | null, dados: unknown): Promise<MovimentoDoHistorico[]> {
  const d = validar(
    z
      .object(
        {
          ...referencia,
          antesDe: z.string().regex(/^\d{1,18}$/, "Página inválida.").optional(),
          limite: z.number({ error: "Limite inválido." }).int("Limite inválido.").min(1, "Limite inválido.").max(200, "Limite de no máximo 200.").optional(),
        },
        { error: "Consulta em formato inválido." },
      )
      .refine(umItem, MSG_UM_ITEM),
    dados,
  );
  const item = await estoqueDoItem(db, ator, { ingredienteId: d.ingredienteId, preparoId: d.preparoId });
  if (item.itemId === null) return [];
  // Contagem cega: com contagem aberta do item, quem conta não vê o histórico (quantos movimentos
  // houve, o "faltou" e o tipo de cada um dão ideia de quanto tem). Volta quando a contagem fechar.
  if (item.emContagem) return [];
  const comValor = pode(ator!.cargoAtivo, "custos.ver");
  // Quem não vê todas as áreas vê só os movimentos com linha nas suas áreas, com a mudança só
  // delas e sem o "depois" (que é o total de todas as áreas).
  const areas = areasDoAtor(ator);
  const todas = areas.length === AREAS_ESTOQUE.length;
  const r = await sql<{
    id: string;
    tipo: string;
    motivo: string | null;
    observacao: string | null;
    quando: string;
    autor: string;
    quantidade: string;
    quantidade_depois: string;
    valor: string;
    valor_depois: string;
    faltou: string;
    custo_estimado: boolean;
    usou_guardado: boolean;
    desfeito_por: string | null;
    recebimento: MovimentoDoHistorico["recebimento"];
  }>`
    SELECT m.id::text AS id, m.tipo, m.motivo, m.observacao, to_char(m.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS quando,
      u.nome AS autor,
      (CASE WHEN ${todas} THEN mi.quantidade
            ELSE (SELECT coalesce(sum(l.quantidade), 0) FROM estoque_movimento_linha l
                  WHERE l.movimento_id = m.id AND l.item_id = mi.item_id AND l.area = ANY(${areas}::text[])) END)::text AS quantidade,
      mi.quantidade_depois::text AS quantidade_depois,
      mi.valor_centavos::text AS valor, mi.valor_depois::text AS valor_depois, mi.faltou::text AS faltou, mi.custo_estimado,
      EXISTS (SELECT 1 FROM estoque_movimento_linha l WHERE l.movimento_id = m.id AND l.item_id = mi.item_id AND l.automatica) AS usou_guardado,
      (SELECT e.id::text FROM estoque_movimento e WHERE e.estorno_de = m.id) AS desfeito_por,
      coalesce(
        (SELECT coalesce(f.situacao, 'a_receber') FROM estoque_recebimento r LEFT JOIN estoque_recebimento_fim f ON f.recebimento_id = r.id WHERE r.movimento_id = m.id),
        (SELECT CASE f.situacao WHEN 'confirmado' THEN 'confirmacao' ELSE 'devolucao' END FROM estoque_recebimento_fim f WHERE f.movimento_id = m.id)) AS recebimento
    FROM estoque_movimento_item mi JOIN estoque_movimento m ON m.id = mi.movimento_id JOIN usuario u ON u.id = m.autor_id
    WHERE mi.item_id = ${item.itemId} AND (${d.antesDe ?? null}::bigint IS NULL OR m.id < ${d.antesDe ?? null}::bigint)
      AND (${todas} OR EXISTS (SELECT 1 FROM estoque_movimento_linha l WHERE l.movimento_id = m.id AND l.item_id = mi.item_id AND l.area = ANY(${areas}::text[])))
    ORDER BY m.id DESC LIMIT ${d.limite ?? 50}`.execute(db);
  return r.rows.map((x) => ({
    movimentoId: x.id,
    tipo: x.tipo,
    motivo: x.motivo,
    observacao: x.observacao,
    quando: x.quando,
    autor: x.autor,
    quantidade: textoQ4(q4DoBanco(x.quantidade)),
    quantidadeDepois: todas ? textoQ4(q4DoBanco(x.quantidade_depois)) : null,
    valorCentavos: comValor && todas ? x.valor : null,
    valorDepois: comValor && todas ? x.valor_depois : null,
    faltou: textoQ4(q4DoBanco(x.faltou)),
    custoEstimado: x.custo_estimado,
    usouGuardado: x.usou_guardado,
    desfeitoPor: x.desfeito_por,
    recebimento: x.recebimento,
  }));
}

/**
 * Conferência de integridade (testes e diagnóstico): para cada item, a soma das linhas é o saldo,
 * o saldo somado é o total do item, e a soma dos movimentos fecha com total e valor; o estado de
 * reposição (E10) bate com o saldo livre e as linhas.
 * Devolve a lista de diferenças (vazia = tudo certo).
 */
export async function conferirEstoque(db: Banco): Promise<string[]> {
  const r = await sql<{ problema: string }>`
    SELECT 'saldo ' || s.lote_id || '/' || s.area || '/' || s.local || '/' || s.bloqueado || ' difere das linhas' AS problema
    FROM estoque_saldo s
    LEFT JOIN (SELECT lote_id, area, local, bloqueado, sum(quantidade) AS q FROM estoque_movimento_linha GROUP BY 1, 2, 3, 4) l
      USING (lote_id, area, local, bloqueado)
    WHERE s.quantidade <> coalesce(l.q, 0)
    UNION ALL
    SELECT 'item ' || e.id || ' total difere dos saldos'
    FROM estoque_item e LEFT JOIN (SELECT item_id, sum(quantidade) AS q FROM estoque_saldo GROUP BY 1) s ON s.item_id = e.id
    WHERE e.quantidade <> coalesce(s.q, 0)
    UNION ALL
    SELECT 'item ' || e.id || ' difere da soma dos movimentos'
    FROM estoque_item e LEFT JOIN (SELECT item_id, sum(quantidade) AS q, sum(valor_centavos) AS v FROM estoque_movimento_item GROUP BY 1) m ON m.item_id = e.id
    WHERE e.quantidade <> coalesce(m.q, 0) OR e.valor_centavos <> coalesce(m.v, 0)
    UNION ALL
    SELECT 'movimento ' || mi.movimento_id || ' item ' || mi.item_id || ' difere das linhas'
    FROM estoque_movimento_item mi
    LEFT JOIN (SELECT movimento_id, item_id, sum(quantidade) AS q FROM estoque_movimento_linha GROUP BY 1, 2) l USING (movimento_id, item_id)
    WHERE mi.quantidade <> coalesce(l.q, 0)
    UNION ALL
    SELECT 'lote ' || l.id || ' de outro item' FROM estoque_movimento_linha x JOIN estoque_lote l ON l.id = x.lote_id WHERE l.item_id <> x.item_id
    UNION ALL
    -- O "a receber" de cada lote e área é a soma do que os recebimentos pendentes deixaram lá.
    SELECT 'a receber ' || coalesce(s.lote_id, p.lote_id) || '/' || coalesce(s.area, p.area) || ' difere dos recebimentos pendentes'
    FROM (SELECT lote_id, area, sum(quantidade) AS q FROM estoque_saldo WHERE local = 'a_receber' GROUP BY 1, 2 HAVING sum(quantidade) <> 0) s
    FULL JOIN (
      SELECT x.lote_id, x.area, sum(x.quantidade) AS q
      FROM estoque_recebimento r JOIN estoque_movimento_linha x
        ON x.movimento_id = r.movimento_id AND x.item_id = r.item_id AND x.area = r.area_destino AND x.local = 'a_receber'
      WHERE NOT EXISTS (SELECT 1 FROM estoque_recebimento_fim f WHERE f.recebimento_id = r.id)
      GROUP BY 1, 2
    ) p ON p.lote_id = s.lote_id AND p.area = s.area
    WHERE coalesce(s.q, 0) <> coalesce(p.q, 0)
    UNION ALL
    SELECT 'recebimento ' || r.id || ' difere das linhas a receber'
    FROM estoque_recebimento r
    LEFT JOIN (SELECT movimento_id, item_id, area, sum(quantidade) AS q FROM estoque_movimento_linha WHERE local = 'a_receber' AND quantidade > 0 GROUP BY 1, 2, 3) x
      ON x.movimento_id = r.movimento_id AND x.item_id = r.item_id AND x.area = r.area_destino
    WHERE r.quantidade <> coalesce(x.q, 0)`.execute(db);
  // Linhas de reposição (E10): o estado de cada item e área bate com o saldo livre e as linhas.
  return [...r.rows.map((x) => x.problema), ...(await conferirReposicao(db))];
}

// ---------------------------------------------------------------- compras: lista e correção de custo

/** Áreas tocadas por um movimento (pelas linhas). */
async function areasDoMovimento(db: Banco, movimentoId: string): Promise<AreaEstoque[]> {
  const r = await sql<{ area: AreaEstoque }>`SELECT DISTINCT area FROM estoque_movimento_linha WHERE movimento_id = ${movimentoId}::bigint ORDER BY area`.execute(db);
  return r.rows.map((x) => x.area);
}

/**
 * Quem cuida de alguma área tocada pela entrada pode vê-la (e anexar a foto da nota). Recusa com
 * "não encontrada" o que não é entrada; sem área em comum, recusa por cargo (auditado).
 */
export async function exigirEntradaVisivel(db: Banco, ator: Ator | null, movimentoId: string): Promise<{ ator: Ator; tipo: "entrada" | "saldo_inicial" }> {
  const { ator: a, areas } = await exigirAlgumaArea(db, ator);
  const m = await db.selectFrom("estoque_movimento").select("tipo").where("id", "=", movimentoId).executeTakeFirst();
  if (!m || (m.tipo !== "entrada" && m.tipo !== "saldo_inicial")) throw new ErroDeRegra("nao_encontrado", "Entrada não encontrada.");
  const tocadas = await areasDoMovimento(db, movimentoId);
  if (!tocadas.some((t) => areas.includes(t))) await exigir(db, a, acaoDaArea(tocadas[0] ?? "cozinha"), { tipo: "estoque_movimento", id: movimentoId });
  return { ator: a, tipo: m.tipo };
}

const idDoMovimento = z
  .union([z.string(), z.number()], { error: "Movimento não encontrado." })
  .transform((v) => String(v))
  .refine((v) => /^[1-9][0-9]{0,17}$/.test(v), "Movimento não encontrado.");

const esquemaCorrecaoDeCusto = z.object(
  {
    chave: chave.optional(),
    movimentoId: idDoMovimento,
    itens: z
      .array(
        z
          .object(
            {
              ...referencia,
              /** O valor total CERTO desta linha da entrada (o que foi pago), em centavos. */
              valorCentavos: z
                .number({ error: "Valor em centavos, um número inteiro." })
                .int("Valor em centavos, um número inteiro.")
                .min(0, "Valor não pode ser negativo.")
                .max(VALOR_MAXIMO_CENTAVOS, "Valor grande demais."),
            },
            { error: "Item em formato inválido." },
          )
          .refine(umItem, MSG_UM_ITEM),
        { error: "Itens em formato inválido." },
      )
      .min(1, "Informe ao menos um item.")
      .max(ITENS_POR_LANCAMENTO, "Itens demais."),
    observacao: textoLivre("Observação", 500).optional(),
  },
  { error: "Correção de custo em formato inválido." },
);

/**
 * Corrige o custo de uma entrada (preço que chegou depois, valor estimado, erro de digitação).
 * Só com `custos.ver`. A diferença entre o valor certo e o que a entrada vale hoje vai para o
 * estoque na proporção do que ainda resta dos lotes daquela entrada (o que já saiu saiu com o
 * custo da época). Nada se reescreve: nasce um movimento "custo" ligado à entrada.
 */
export async function corrigirCustoDaEntrada(db: Banco, ator: Ator | null, dados: unknown): Promise<Lancado & { aplicadoCentavos: string }> {
  const quem = await exigir(db, ator, "custos.ver", { tipo: "estoque_custo" });
  const d = validar(esquemaCorrecaoDeCusto, dados);
  // Além de ver custos, tem de cuidar de uma área da entrada (quem corrige vê o que corrige).
  await exigirEntradaVisivel(db, quem, d.movimentoId);
  // Conta pesada fora da trava (as vendas do item não esperam por ela).
  const previa = new Map<number, { fica: bigint; ultimo: string }>();
  for (const i of d.itens) {
    const e = await db.selectFrom("estoque_item").select("id").where(i.ingredienteId !== undefined ? "ingrediente_id" : "preparo_id", "=", (i.ingredienteId ?? i.preparoId)!).executeTakeFirst();
    if (e) previa.set(e.id, await quantoFicaDaEntrada(db, e.id, d.movimentoId, ESCALA_DA_FRACAO));
  }
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("custo", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) {
      const r = await trx.selectFrom("estoque_movimento_item").select(sql<string>`sum(valor_centavos)::text`.as("v")).where("movimento_id", "=", ja.movimentoId).executeTakeFirst();
      return { ...ja, aplicadoCentavos: r?.v ?? "0" };
    }
    // Mesma trava do desfazer: correção e desfazer da mesma entrada não passam juntos.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${"estoque_estorno:" + d.movimentoId}))`.execute(trx);
    const m = await trx.selectFrom("estoque_movimento").select(["id", "tipo"]).where("id", "=", d.movimentoId).executeTakeFirst();
    if (!m || (m.tipo !== "entrada" && m.tipo !== "saldo_inicial")) throw new ErroDeRegra("nao_encontrado", "Entrada não encontrada.");
    if (await trx.selectFrom("estoque_movimento").select("id").where("estorno_de", "=", d.movimentoId).executeTakeFirst())
      throw new ErroDeRegra("conflito", "Esta entrada foi desfeita: não há custo para corrigir.");
    const ids = await garantirItens(trx, d.itens);
    if (new Set(ids).size !== ids.length) throw new ErroDeRegra("dados_invalidos", "Cada item aparece uma vez só na correção.");
    const itens = await travarItens(trx, ids);
    const mov = await novoMovimento(trx, {
      tipo: "custo",
      autorId: quem.usuarioId,
      observacao: d.observacao ?? null,
      chave: d.chave ?? null,
      assinatura: d.chave ? assinatura : null,
      corrigeCustoDe: d.movimentoId,
    });
    const l = new Lancamento(trx, mov, itens);
    let aplicado = 0n;
    for (const [k, linha] of d.itens.entries()) {
      const item = l.item(ids[k]!);
      const r = await sql<{ entrou: string | null; valor_atual: string | null; ultima: boolean }>`
        SELECT mi.quantidade::text AS entrou,
          mi.valor_centavos::text AS valor_atual,
          NOT EXISTS (SELECT 1 FROM estoque_movimento_item o JOIN estoque_movimento om ON om.id = o.movimento_id
                      WHERE o.item_id = mi.item_id AND om.tipo IN ('entrada', 'saldo_inicial') AND o.movimento_id > mi.movimento_id
                        AND (NOT o.custo_estimado OR EXISTS (
                          SELECT 1 FROM estoque_movimento c JOIN estoque_movimento_item ci ON ci.movimento_id = c.id
                          WHERE c.tipo = 'custo' AND c.corrige_custo_de = o.movimento_id AND ci.item_id = o.item_id))) AS ultima
        FROM estoque_movimento_item mi WHERE mi.movimento_id = ${d.movimentoId}::bigint AND mi.item_id = ${item.id}`.execute(trx);
      const x = r.rows[0];
      if (!x || x.entrou === null) throw new ErroDeRegra("dados_invalidos", `"${item.nome}" não está nesta entrada.`);
      // Valor que a entrada tem hoje: o da última correção, ou o original.
      const ultimaCorrecao = await trx
        .selectFrom("estoque_movimento_item as ci")
        .innerJoin("estoque_movimento as cm", "cm.id", "ci.movimento_id")
        .select("ci.valor_informado")
        .where("cm.tipo", "=", "custo")
        .where("cm.corrige_custo_de", "=", d.movimentoId)
        .where("ci.item_id", "=", item.id)
        .orderBy("ci.movimento_id", "desc")
        .limit(1)
        .executeTakeFirst();
      const atual = ultimaCorrecao?.valor_informado != null ? BigInt(ultimaCorrecao.valor_informado) : BigInt(x.valor_atual!);
      const entrou = q4DoBanco(x.entrou);
      const novo = BigInt(linha.valorCentavos);
      const diferenca = novo - atual;
      // Parte da diferença que ainda está no estoque, pelo custo médio: cada saída depois da
      // entrada leva "saída / quantidade antes" do valor que havia (lotes saem por validade, mas
      // o valor sai pela média; por isso a conta é pelas saídas, não pelos lotes).
      // O grosso foi contado antes da trava; aqui só as saídas que chegaram depois.
      const antes = previa.get(item.id) ?? { fica: ESCALA_DA_FRACAO, ultimo: d.movimentoId };
      const { fica } = await quantoFicaDaEntrada(trx, item.id, antes.ultimo, antes.fica);
      const parte = (diferenca * fica + (diferenca < 0n ? -ESCALA_DA_FRACAO / 2n : ESCALA_DA_FRACAO / 2n)) / ESCALA_DA_FRACAO;
      aplicado += l.ajustarValor(item.id, parte, novo, x.ultima ? { c: novo, q: entrou } : null);
    }
    await l.fechar();
    return { movimentoId: mov, repetido: false, aplicadoCentavos: aplicado.toString() };
  });
}

const ITENS_NA_LISTA = 50;

/** Escala da fração "quanto fica" (10^18): erro final bem abaixo de 1 centavo. */
const ESCALA_DA_FRACAO = 10n ** 18n;

/**
 * Quanto do valor de uma entrada ainda está no estoque, pelo custo médio: produto de
 * "depois / antes" das saídas do item depois de `desde` (movimentos em ordem, pois todo
 * lançamento trava o item antes de nascer). Inteiro com escala fixa, arredondado a cada passo;
 * para cedo quando zera. Devolve também o último movimento contado, para continuar dali.
 */
async function quantoFicaDaEntrada(db: Banco, itemId: number, desde: string, fica0: bigint): Promise<{ fica: bigint; ultimo: string }> {
  let fica = fica0;
  let ultimo = desde;
  for (;;) {
    if (fica === 0n) return { fica, ultimo };
    const r = await sql<{ id: string; q: string; depois: string }>`
      SELECT movimento_id::text AS id, quantidade::text AS q, quantidade_depois::text AS depois FROM estoque_movimento_item
      WHERE item_id = ${itemId} AND movimento_id > ${ultimo}::bigint AND quantidade < 0 ORDER BY movimento_id LIMIT 5000`.execute(db);
    for (const sd of r.rows) {
      const depois = q4DoBanco(sd.depois);
      const antes = depois - q4DoBanco(sd.q);
      fica = depois === 0n ? 0n : (fica * depois + antes / 2n) / antes;
      ultimo = sd.id;
      if (fica === 0n) break;
    }
    if (r.rows.length < 5000) return { fica, ultimo };
  }
}

export type EntradaDaLista = {
  movimentoId: string;
  tipo: "entrada" | "saldo_inicial";
  quando: string;
  autor: string;
  fornecedor: string | null;
  notaNumero: string | null;
  notaData: string | null;
  observacao: string | null;
  fotos: number[];
  /** Itens que não couberam na lista (vêm até 50 por entrada). */
  maisItens: number;
  itens: {
    itemId: number;
    ingredienteId: number | null;
    preparoId: number | null;
    nome: string;
    unidade: string;
    /** Nula durante contagem cega aberta do item numa área da pessoa (quem conta não vê quanto entrou). */
    quantidade: string | null;
    /** Só com custos.ver: o valor que a entrada tem hoje (corrigido, se houve correção). */
    valorCentavos: string | null;
    estimado: boolean;
    corrigido: boolean;
  }[];
};

const esquemaListaDeEntradas = z.object(
  {
    desde: data.optional(),
    ate: data.optional(),
    fornecedorId: id("Fornecedor não encontrado.").optional(),
    /** Só as que têm custo estimado e ainda sem correção (para alguém pôr o preço). */
    soEstimadas: z.boolean({ error: "Só estimadas: sim ou não." }).optional(),
    antesDe: idDoMovimento.optional(),
    limite: z.number({ error: "Limite inválido." }).int().min(1).max(100).optional(),
  },
  { error: "Filtro em formato inválido." },
);

/** Entradas (compras e saldo inicial) das áreas da pessoa, a mais nova primeiro. */
export async function listarEntradas(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<EntradaDaLista[]> {
  const f = validar(esquemaListaDeEntradas, filtro);
  const { ator: a, areas } = await exigirAlgumaArea(db, ator);
  // Valor só para quem vê custos E todas as áreas (o valor da linha é do item inteiro).
  const comValor = pode(a.cargoAtivo, "custos.ver") && areas.length === AREAS_ESTOQUE.length;
  const movs = await sql<{
    id: string;
    tipo: "entrada" | "saldo_inicial";
    quando: string;
    autor: string;
    fornecedor: string | null;
    nota_numero: string | null;
    nota_data: string | null;
    observacao: string | null;
  }>`
    SELECT m.id::text AS id, m.tipo, to_char(m.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS quando, u.nome AS autor,
      fo.nome AS fornecedor, m.nota_numero, to_char(m.nota_data, 'YYYY-MM-DD') AS nota_data, m.observacao
    FROM estoque_movimento m JOIN usuario u ON u.id = m.autor_id LEFT JOIN fornecedor fo ON fo.id = m.fornecedor_id
    WHERE m.tipo IN ('entrada', 'saldo_inicial')
      AND EXISTS (SELECT 1 FROM estoque_movimento_linha l WHERE l.movimento_id = m.id AND l.area = ANY(${areas}::text[]))
      AND (${f.desde ?? null}::date IS NULL OR (m.criado_em AT TIME ZONE ${FUSO_DA_LOJA})::date >= ${f.desde ?? null}::date)
      AND (${f.ate ?? null}::date IS NULL OR (m.criado_em AT TIME ZONE ${FUSO_DA_LOJA})::date <= ${f.ate ?? null}::date)
      AND (${f.fornecedorId ?? null}::int IS NULL OR m.fornecedor_id = ${f.fornecedorId ?? null}::int)
      AND (${f.antesDe ?? null}::bigint IS NULL OR m.id < ${f.antesDe ?? null}::bigint)
      AND (NOT ${f.soEstimadas ?? false} OR EXISTS (
        SELECT 1 FROM estoque_movimento_item mi WHERE mi.movimento_id = m.id AND mi.custo_estimado
          AND NOT EXISTS (SELECT 1 FROM estoque_movimento c JOIN estoque_movimento_item ci ON ci.movimento_id = c.id
                          WHERE c.tipo = 'custo' AND c.corrige_custo_de = m.id AND ci.item_id = mi.item_id)))
    ORDER BY m.id DESC LIMIT ${f.limite ?? 30}`.execute(db);
  if (movs.rows.length === 0) return [];
  const ids = movs.rows.map((m) => m.id);
  const itens = await sql<{ movimento_id: string; item_id: number; ingrediente_id: number | null; preparo_id: number | null; nome: string; unidade: string; quantidade: string; valor: string; estimado: boolean; informado: string | null }>`
    SELECT mi.movimento_id::text AS movimento_id, mi.item_id, e.ingrediente_id, e.preparo_id, coalesce(i.nome, f.nome) AS nome, coalesce(i.unidade_base, f.unidade_rendimento) AS unidade,
      (SELECT sum(l.quantidade) FROM estoque_movimento_linha l WHERE l.movimento_id = mi.movimento_id AND l.item_id = mi.item_id AND l.area = ANY(${areas}::text[]))::text AS quantidade,
      mi.valor_centavos::text AS valor, mi.custo_estimado AS estimado,
      (SELECT ci.valor_informado::text FROM estoque_movimento c JOIN estoque_movimento_item ci ON ci.movimento_id = c.id
        WHERE c.tipo = 'custo' AND c.corrige_custo_de = mi.movimento_id AND ci.item_id = mi.item_id ORDER BY c.id DESC LIMIT 1) AS informado
    FROM estoque_movimento_item mi JOIN estoque_item e ON e.id = mi.item_id
    LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id
    WHERE mi.movimento_id = ANY(${ids}::bigint[])
      AND EXISTS (SELECT 1 FROM estoque_movimento_linha l WHERE l.movimento_id = mi.movimento_id AND l.item_id = mi.item_id AND l.area = ANY(${areas}::text[]))
    ORDER BY lower(coalesce(i.nome, f.nome))`.execute(db);
  const fotos = await db.selectFrom("estoque_nota_foto").select(["id", "movimento_id"]).where("movimento_id", "in", ids).orderBy("id").execute();
  // Contagem cega: quem conta não vê quanto entrou do item que está contando (somado ao que já
  // havia, daria o saldo). Vale para o item em contagem em qualquer área da pessoa.
  const emContagem = new Set<number>();
  if (!pode(a.cargoAtivo, "estoque.desfazer")) {
    const abertas = await sql<{ item_id: number }>`
      SELECT DISTINCT ci.item_id FROM estoque_contagem c JOIN estoque_contagem_item ci ON ci.contagem_id = c.id
      WHERE c.area = ANY(${areas}::text[]) AND ci.item_id = ANY(${[...new Set(itens.rows.map((x) => x.item_id))]}::int[])
        AND ${CONTAGEM_ABERTA}`.execute(db);
    for (const x of abertas.rows) emContagem.add(x.item_id);
  }
  return movs.rows.map((m) => ({
    movimentoId: m.id,
    tipo: m.tipo,
    quando: m.quando,
    autor: m.autor,
    fornecedor: m.fornecedor,
    notaNumero: m.nota_numero,
    notaData: m.nota_data,
    observacao: m.observacao,
    // A foto da nota também diz quanto entrou: some enquanto um item dela está em contagem.
    fotos: itens.rows.some((x) => x.movimento_id === m.id && emContagem.has(x.item_id)) ? [] : fotos.filter((x) => String(x.movimento_id) === m.id).map((x) => x.id),
    // Até 50 itens por entrada na lista (o saldo inicial pode ter 2000); o resto, no histórico do item.
    maisItens: Math.max(0, itens.rows.filter((x) => x.movimento_id === m.id).length - ITENS_NA_LISTA),
    itens: itens.rows
      .filter((x) => x.movimento_id === m.id)
      .slice(0, ITENS_NA_LISTA)
      .map((x) => ({
        itemId: x.item_id,
        ingredienteId: x.ingrediente_id,
        preparoId: x.preparo_id,
        nome: x.nome,
        unidade: x.unidade,
        quantidade: emContagem.has(x.item_id) ? null : textoQ4(q4DoBanco(x.quantidade)),
        valorCentavos: comValor && !emContagem.has(x.item_id) ? (x.informado ?? x.valor) : null,
        estimado: x.estimado,
        corrigido: x.informado !== null,
      })),
  }));
}

// ---------------------------------------------------------------- produção de preparo

const esquemaProducao = z.object(
  {
    chave: chave.optional(),
    preparoId: id("Preparo não encontrado."),
    /** Quanto a receita manda fazer (na unidade do preparo): é por aqui que os ingredientes saem. */
    previsto: quantidade,
    /** Quanto saiu de verdade (pesado ou contado). Diferente do previsto: o custo se ajusta. */
    rendimento: quantidade,
    /** Rendeu mais que o dobro do previsto (ou menos de um décimo): só com esta confirmação. */
    confirmarRendimento: z.boolean({ error: "Confirmar rendimento: sim ou não." }).optional(),
    local: local.optional(),
    /** Sem ela, hoje + a validade da ficha (se a ficha tiver). */
    validade: data.optional(),
    lote: textoCurto("Código do lote", 60).optional(),
    observacao: textoLivre("Observação", 500).optional(),
  },
  { error: "Produção em formato inválido." },
);

export type ResultadoDaProducao = Lancado & {
  /** rendimento - previsto, na unidade do preparo (negativo = rendeu menos). */
  diferenca: string;
  /** Só com custos.ver: custo total da produção e de 1 unidade do preparo. */
  custoCentavos: string | null;
  custoPorUnidade: string | null;
  /** A etiqueta do lote feito (vazia se o preparo não usa etiqueta). */
  etiquetas: EtiquetaDoLote[];
};

/**
 * Produção de um preparo da casa (molho, massa, recheio): gasta o que a ficha manda para o
 * `previsto` (ingredientes e preparos de dentro, do em uso e, se faltar, do guardado da área do
 * preparo) e cria um lote do preparo com o `rendimento` real. O valor do lote é o valor do que
 * saiu: rendeu menos, cada grama fica mais cara. Sem saldo de algum item: recusa e diz quanto falta.
 */
export async function produzirPreparo(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaProducao> {
  if (!ator) await exigir(db, ator, "estoque.cozinha");
  const d = validar(esquemaProducao, dados);
  const [qPrev, qRend] = [q4DoBanco(d.previsto), q4DoBanco(d.rendimento)];
  if (!d.confirmarRendimento && (qRend > 2n * qPrev || qRend * 10n < qPrev))
    throw new ErroDeRegra("dados_invalidos", `Rendeu ${d.rendimento} para ${d.previsto} previsto: confira o número (erro de digitação muda o custo do preparo). Se estiver certo, confirme.`);
  const [areaDoPreparo] = await areasPadrao(db, [{ preparoId: d.preparoId }]);
  const quem = await exigirAreas(db, ator, [areaDoPreparo!]);
  const comValor = pode(quem.cargoAtivo, "custos.ver");
  const ficha = await consumoDaFicha(db, d.preparoId);
  const versao = await db.selectFrom("ficha_versao").select(["validade_dias"]).where("id", "=", ficha.versaoId).executeTakeFirstOrThrow();
  const previsto = Fracao.decimal(d.previsto);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("producao", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return { ...ja, ...(await resumoDaProducao(trx, ja.movimentoId, d.preparoId, comValor)), etiquetas: await etiquetasDoMovimento(trx, ja.movimentoId) };
    const gastos = ficha.consumo.map((c) => ({ ingredienteId: c.ingredienteId ?? undefined, preparoId: c.preparoId ?? undefined, q: q4DaFracao(Fracao.deTexto(c.exata).vezes(previsto)) }));
    const refs: Referencia[] = [{ preparoId: d.preparoId }, ...gastos];
    const ids = await garantirItens(trx, refs);
    const itens = await travarItens(trx, ids);
    const dia = await hoje(trx);
    const validade = d.validade ?? (versao.validade_dias !== null ? somarDias(dia, versao.validade_dias) : null);
    if (validade !== null && validade < dia) throw new ErroDeRegra("dados_invalidos", "A validade já passou.");
    const mov = await novoMovimento(trx, {
      tipo: "producao",
      autorId: quem.usuarioId,
      observacao: d.observacao ?? null,
      chave: d.chave ?? null,
      assinatura: d.chave ? assinatura : null,
      fichaVersaoId: ficha.versaoId,
      previsto: d.previsto,
    });
    const l = new Lancamento(trx, mov, itens);
    let valor = 0n;
    const semSaldo: string[] = [];
    for (const [k, g] of gastos.entries()) {
      if (g.q === 0n) continue;
      const item = l.item(ids[k + 1]!);
      if (item.id === ids[0]) throw new ErroDeRegra("conflito", "O preparo não pode gastar ele mesmo.");
      const { falta } = await gastarDaArea(trx, l, item.id, areaDoPreparo!, g.q);
      if (falta > 0n) {
        semSaldo.push(`"${item.nome}" (precisa ${comUnidade(g.q, item)}${await quantoHa(trx, quem, item, areaDoPreparo!, g.q - falta, ", há ")} livre em ${nomeDaArea(areaDoPreparo!)})`);
        continue;
      }
      valor += l.saida(item.id, g.q);
    }
    if (semSaldo.length) throw new ErroDeRegra("conflito", `Falta para produzir: ${semSaldo.join("; ")}.`);
    const prep = l.item(ids[0]!);
    const rendimento = q4DoBanco(d.rendimento);
    const lote = await l.novoLote(prep.id, validade, d.lote ?? null);
    await l.mexer(prep.id, lote, areaDoPreparo!, d.local ?? "em_uso", false, rendimento);
    l.entrada(prep.id, rendimento, valor, { ultimoCusto: true });
    await l.fechar();
    return {
      movimentoId: mov,
      repetido: false,
      diferenca: textoQ4(rendimento - q4DoBanco(d.previsto)),
      custoCentavos: comValor ? valor.toString() : null,
      custoPorUnidade: comValor ? custoMedioPorUnidade(rendimento, valor) : null,
      etiquetas: await etiquetasDoMovimento(trx, mov),
    };
  });
}

async function resumoDaProducao(trx: Trx, movimentoId: string, preparoId: number, comValor: boolean): Promise<Omit<ResultadoDaProducao, keyof Lancado | "etiquetas">> {
  const r = await sql<{ quantidade: string; valor: string; previsto: string }>`
    SELECT mi.quantidade::text AS quantidade, mi.valor_centavos::text AS valor, m.previsto::text AS previsto
    FROM estoque_movimento m JOIN estoque_movimento_item mi ON mi.movimento_id = m.id JOIN estoque_item e ON e.id = mi.item_id
    WHERE m.id = ${movimentoId}::bigint AND e.preparo_id = ${preparoId}`.execute(trx);
  const x = r.rows[0]!;
  const q = q4DoBanco(x.quantidade);
  return {
    diferenca: textoQ4(q - q4DoBanco(x.previsto)),
    custoCentavos: comValor ? x.valor : null,
    custoPorUnidade: comValor ? custoMedioPorUnidade(q, BigInt(x.valor)) : null,
  };
}

// ---------------------------------------------------------------- desfazer (estorno)

const TIPOS_QUE_SE_DESFAZEM = ["entrada", "saldo_inicial", "transferencia", "perda", "bloqueio", "desbloqueio", "producao", "ajuste", "consumo"] as const;

const esquemaDesfazer = z.object(
  {
    chave: chave.optional(),
    movimentoId: z
      .union([z.string(), z.number()], { error: "Movimento não encontrado." })
      .transform((v) => String(v))
      .refine((v) => /^[1-9][0-9]{0,17}$/.test(v), "Movimento não encontrado."),
    /** Por que está desfazendo (obrigatório: fica no histórico). */
    observacao: z
      .string({ error: "Escreva por que está desfazendo." })
      .trim()
      .min(3, "Escreva por que está desfazendo.")
      .max(500, "Observação com no máximo 500 letras.")
      .refine((v) => !/[^\P{Cc}\n\r\t]/u.test(v), "Observação com caractere inválido."),
  },
  { error: "Pedido em formato inválido." },
);

/**
 * Desfaz um movimento lançado errado (`estoque.desfazer` e a área de cada linha): lança o
 * movimento contrário, linha por linha, no mesmo lote e lugar. O original fica no histórico,
 * marcado como desfeito. Cada movimento se desfaz uma vez só. Não se desfaz: correção de custo
 * (corrija de novo), estorno (lance de novo) e consumo de pedido (o cancelamento do pedido cuida).
 * Se parte do que entrou já foi usada (ou mudou de lugar), recusa e diz o quê.
 */
export async function desfazerMovimento(db: Banco, ator: Ator | null, dados: unknown): Promise<Lancado> {
  const quem = await exigir(db, ator, "estoque.desfazer", { tipo: "estoque_movimento" });
  const d = validar(esquemaDesfazer, dados);
  const m = await db.selectFrom("estoque_movimento").select(["id", "tipo", "origem_tipo"]).where("id", "=", d.movimentoId).executeTakeFirst();
  if (!m) throw new ErroDeRegra("nao_encontrado", "Movimento não encontrado.");
  if (!(TIPOS_QUE_SE_DESFAZEM as readonly string[]).includes(m.tipo))
    throw new ErroDeRegra(
      "conflito",
      m.tipo === "custo"
        ? "Correção de custo não se desfaz: corrija o custo de novo."
        : m.tipo === "devolucao"
          ? "Devolução de pedido cancelado não se desfaz: lance uma perda ou um ajuste."
          : "Este movimento já é um desfazer: lance de novo o que for preciso.",
    );
  if (m.tipo === "consumo" && m.origem_tipo !== null) throw new ErroDeRegra("conflito", "Consumo de pedido não se desfaz aqui: cancele o pedido.");
  await exigirAreas(db, quem, await areasDoMovimento(db, d.movimentoId));
  if (m.tipo === "transferencia") await recusarDesfazerDeRecebimento(db, d.movimentoId);
  return db.transaction().execute(async (trx) => {
    const assinatura = assinar("estorno", d);
    const ja = await jaLancado(trx, d.chave, assinatura);
    if (ja) return ja;
    // Um desfazer por vez para o mesmo movimento (o UNIQUE de estorno_de também garante).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${"estoque_estorno:" + d.movimentoId}))`.execute(trx);
    const antes = await trx.selectFrom("estoque_movimento").select("id").where("estorno_de", "=", d.movimentoId).executeTakeFirst();
    if (antes) throw new ErroDeRegra("conflito", "Este movimento já foi desfeito.");
    const resumo = await trx.selectFrom("estoque_movimento_item").select(["item_id", "quantidade", "valor_centavos"]).where("movimento_id", "=", d.movimentoId).execute();
    const linhas = await trx
      .selectFrom("estoque_movimento_linha")
      .select(["item_id", "lote_id", "area", "local", "bloqueado", "quantidade"])
      .where("movimento_id", "=", d.movimentoId)
      .orderBy("id", "desc")
      .execute();
    const itens = await travarItens(trx, resumo.map((r) => r.item_id));
    // Correções de custo de uma entrada desfeita saem junto (lidas já com a trava).
    const correcoes = await sql<{ id: string; item_id: number; v: string }>`
      SELECT c.id::text AS id, ci.item_id, ci.valor_centavos::text AS v FROM estoque_movimento c JOIN estoque_movimento_item ci ON ci.movimento_id = c.id
      WHERE c.tipo = 'custo' AND c.corrige_custo_de = ${d.movimentoId}::bigint ORDER BY c.id`.execute(trx);
    const mov = await novoMovimento(trx, {
      tipo: "estorno",
      autorId: quem.usuarioId,
      observacao: d.observacao,
      estornoDe: d.movimentoId,
      chave: d.chave ?? null,
      assinatura: d.chave ? assinatura : null,
    });
    const l = new Lancamento(trx, mov, itens);
    // Junta por pedaço de saldo (o mesmo pedaço pode ter várias linhas) e confere antes de mexer.
    const porPedaco = new Map<string, { item_id: number; lote_id: number; area: AreaEstoque; local: LocalDoSaldo; bloqueado: boolean; q: bigint }>();
    for (const x of linhas) {
      const k = `${x.lote_id}|${x.area}|${x.local}|${x.bloqueado}`;
      const atual = porPedaco.get(k);
      if (atual) atual.q += q4DoBanco(x.quantidade);
      else porPedaco.set(k, { item_id: x.item_id, lote_id: x.lote_id, area: x.area, local: x.local, bloqueado: x.bloqueado, q: q4DoBanco(x.quantidade) });
    }
    const faltando: string[] = [];
    for (const p of porPedaco.values()) {
      if (p.q <= 0n) continue;
      const r = await trx
        .selectFrom("estoque_saldo")
        .select("quantidade")
        .where("lote_id", "=", p.lote_id)
        .where("area", "=", p.area)
        .where("local", "=", p.local)
        .where("bloqueado", "=", p.bloqueado)
        .executeTakeFirst();
      const tem = r ? q4DoBanco(r.quantidade) : 0n;
      if (tem < p.q) {
        const item = l.item(p.item_id);
        faltando.push(`"${item.nome}" em ${nomeDaArea(p.area)} (${NOME_DO_LOCAL_DO_SALDO[p.local].toLowerCase()}${p.bloqueado ? ", bloqueado" : ""}): precisa ${comUnidade(p.q, item)}, há ${comUnidade(tem, item)}`);
      }
    }
    if (faltando.length) throw new ErroDeRegra("conflito", `Não dá para desfazer: parte já foi usada ou mudou de lugar. ${faltando.join("; ")}. Lance uma perda ou um ajuste no lugar.`);
    // Primeiro o que sai (o que tinha entrado), depois o que volta.
    const ordem = [...porPedaco.values()].filter((p) => p.q !== 0n).sort((a, b) => Number(b.q > 0n) - Number(a.q > 0n));
    for (const p of ordem) await l.mexer(p.item_id, p.lote_id, p.area, p.local, p.bloqueado, -p.q);
    for (const r of resumo) {
      // O que entrou com valor sai pela parte que ainda resta pelo custo médio (as saídas
      // depois dele já levaram a parte delas); cada correção de custo, pela parte que resta
      // desde ELA (o que ela aplicou já era só o que restava na época). O que saiu volta com o
      // valor com que saiu.
      const original = BigInt(r.valor_centavos);
      const restaDesde = async (desde: string, v: bigint) => {
        if (v === 0n) return 0n;
        const { fica } = await quantoFicaDaEntrada(trx, r.item_id, desde, ESCALA_DA_FRACAO);
        return new Fracao(v * fica, ESCALA_DA_FRACAO).arredondado();
      };
      let dv: bigint;
      if (original > 0n || correcoes.rows.some((c) => c.item_id === r.item_id)) {
        dv = -(original > 0n ? await restaDesde(d.movimentoId, original) : original);
        for (const c of correcoes.rows.filter((x) => x.item_id === r.item_id)) dv -= await restaDesde(c.id, BigInt(c.v));
      } else dv = -original;
      l.desfazer(r.item_id, -q4DoBanco(r.quantidade), dv);
    }
    await l.fechar();
    // O último custo volta para a entrada válida mais recente (o desfeito pode ter preço errado).
    for (const r of resumo) {
      if (q4DoBanco(r.quantidade) <= 0n) continue;
      const u = await sql<{ c: string; q: string }>`
        SELECT coalesce((SELECT ci.valor_informado FROM estoque_movimento c JOIN estoque_movimento_item ci ON ci.movimento_id = c.id
                         WHERE c.tipo = 'custo' AND c.corrige_custo_de = o.movimento_id AND ci.item_id = o.item_id ORDER BY c.id DESC LIMIT 1),
                        o.valor_centavos)::text AS c, o.quantidade::text AS q
        FROM estoque_movimento_item o JOIN estoque_movimento om ON om.id = o.movimento_id
        WHERE o.item_id = ${r.item_id} AND om.tipo IN ('entrada', 'saldo_inicial', 'producao') AND o.quantidade > 0
          AND NOT EXISTS (SELECT 1 FROM estoque_movimento x WHERE x.estorno_de = om.id)
          AND (NOT o.custo_estimado OR EXISTS (SELECT 1 FROM estoque_movimento c JOIN estoque_movimento_item ci ON ci.movimento_id = c.id
                                               WHERE c.tipo = 'custo' AND c.corrige_custo_de = o.movimento_id AND ci.item_id = o.item_id))
        ORDER BY o.movimento_id DESC LIMIT 1`.execute(trx);
      const x = u.rows[0];
      await trx
        .updateTable("estoque_item")
        .set(x ? { ultimo_custo_centavos: x.c, ultimo_custo_quantidade: x.q } : { ultimo_custo_centavos: null, ultimo_custo_quantidade: null })
        .where("id", "=", r.item_id)
        .execute();
    }
    return { movimentoId: mov, repetido: false };
  });
}

/**
 * Mudança entre áreas (com recebimento) não se desfaz: enquanto pendente, quem recebe recusa e o
 * item volta para a origem; depois de confirmada ou recusada, muda-se de lugar de novo. Assim o
 * recebimento nunca fica pendente sem nada "a receber" (nem o contrário). O vínculo não muda depois
 * de gravado, então a conferência fora da transação basta.
 */
async function recusarDesfazerDeRecebimento(db: Banco, movimentoId: string): Promise<void> {
  const r = await sql<{ origem: boolean; pendente: boolean; fim: boolean }>`
    SELECT EXISTS (SELECT 1 FROM estoque_recebimento WHERE movimento_id = ${movimentoId}::bigint) AS origem,
      EXISTS (SELECT 1 FROM estoque_recebimento r WHERE r.movimento_id = ${movimentoId}::bigint
              AND NOT EXISTS (SELECT 1 FROM estoque_recebimento_fim f WHERE f.recebimento_id = r.id)) AS pendente,
      EXISTS (SELECT 1 FROM estoque_recebimento_fim WHERE movimento_id = ${movimentoId}::bigint) AS fim`.execute(db);
  const x = r.rows[0]!;
  if (x.pendente) throw new ErroDeRegra("conflito", "Esta mudança entre áreas ainda espera quem recebe: peça para recusar o recebimento (o item volta para onde estava).");
  if (x.origem || x.fim) throw new ErroDeRegra("conflito", "Mudança entre áreas já recebida (ou recusada) não se desfaz: mude de lugar de novo.");
}

/**
 * Peças internas do estoque para os outros arquivos do domínio (contagem). Não use fora de
 * packages/dominio: quem chama confere a permissão e trava os itens antes de mexer.
 */
export const motorDoEstoque = {
  Lancamento,
  garantirItens,
  travarItens,
  travarItensComEspera,
  lerItens,
  pedacos,
  novoMovimento,
  jaLancado,
  assinar,
  exigirAreas,
  exigirAlgumaArea,
  exigirAreasDosCustos,
  painelParaOsCustos,
  hoje,
  quantidadeNaBase,
  areasPadrao,
  esconderEmContagem,
};

/**
 * Quem pode receber numa área (para a transferência entre áreas): pessoas ativas com um cargo que
 * cuida da área de destino, menos quem pergunta (quem manda não recebe). Só para quem cuida de
 * alguma área; devolve só id e nome.
 */
export async function quemRecebeNaArea(db: Banco, ator: Ator | null, dados: unknown): Promise<{ usuarioId: number; nome: string }[]> {
  const { ator: a } = await exigirAlgumaArea(db, ator);
  const d = validar(z.object({ area }, { error: "Área de estoque inválida." }), dados);
  const r = await db
    .selectFrom("usuario as u")
    .innerJoin("usuario_perfil as up", "up.usuario_id", "u.id")
    .select(["u.id", "u.nome", "up.perfil_codigo"])
    .where("u.ativo", "=", true)
    .where("up.removido_em", "is", null)
    .where("u.id", "<>", a.usuarioId)
    .orderBy("u.nome")
    .execute();
  const vistos = new Map<number, string>();
  for (const x of r) if (pode(x.perfil_codigo, acaoDaArea(d.area))) vistos.set(x.id, x.nome);
  return [...vistos.entries()].map(([usuarioId, nome]) => ({ usuarioId, nome }));
}
