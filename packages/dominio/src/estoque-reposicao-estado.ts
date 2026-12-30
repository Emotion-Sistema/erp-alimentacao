/**
 * Estado de reposição do item por área (E10 parte 1; RC-09 seções 3 e 4; migração 0025; decisão 0029).
 *
 * `avaliarReposicao` roda DENTRO da transação de todo movimento que muda saldo, no fechamento do
 * lançamento (`Lancamento.fechar`, em estoque.ts), com o item já travado (FOR UPDATE). Por isso
 * dois movimentos ao mesmo tempo nunca avaliam o mesmo item juntos: o segundo espera a trava e já
 * lê o estado que o primeiro gravou. É o que garante UM aviso por cruzamento de linha. A mudança
 * de linha (`definirLinhas`) e a reavaliação da virada do dia (`reavaliarReposicao`, no worker)
 * passam pela mesma função, sob a mesma trava.
 *
 * Este arquivo não importa estoque.ts (estoque.ts é quem o chama).
 */
import { sql, type Banco } from "@erp/banco";
import { criarAviso, type Prioridade } from "./avisos";
import { AREAS_ESTOQUE, NOME_DA_AREA, type AreaEstoque } from "./cadastros";
import { acaoDaArea, q4DoBanco, textoQ4 } from "./estoque-comum";
import { CARGOS, PERMISSOES, type Cargo } from "./permissoes";

type Trx = Banco;

export const SITUACOES_DE_REPOSICAO = ["saudavel", "repor", "emergencia", "esgotado"] as const;
export type SituacaoDeReposicao = (typeof SITUACOES_DE_REPOSICAO)[number];
/** Quanto pior, maior. */
const GRAVIDADE: Readonly<Record<SituacaoDeReposicao, number>> = { saudavel: 0, repor: 1, emergencia: 2, esgotado: 3 };
export const gravidade = (s: SituacaoDeReposicao) => GRAVIDADE[s];

export const AVISOS_DO_GUARDADO = ["urgente", "normal", "desligado"] as const;
export type AvisoDoGuardado = (typeof AVISOS_DO_GUARDADO)[number];

/** Tipos dos avisos de reposição na central (o `dados` de cada um serve à lista de compras). */
export const TIPOS_DE_AVISO_DE_REPOSICAO = {
  repor: "estoque.repor",
  emergencia: "estoque.emergencia",
  esgotado: "estoque.esgotado",
  usandoGuardado: "estoque.usando_guardado",
  abastecer: "estoque.abastecer",
} as const;

export type Linhas = { saudavel: bigint | null; emergencia: bigint | null; abastecimento: bigint | null };

/**
 * Situação pelo total livre (em uso + guardado; sem bloqueado, vencido nem "a receber").
 * Zero = esgotado; abaixo da emergência = emergência; abaixo da saudável = repor. Em cima da linha
 * ainda não cruzou.
 */
export function situacaoPelasLinhas(total: bigint, l: Linhas): SituacaoDeReposicao {
  if (total <= 0n) return "esgotado";
  if (l.emergencia !== null && total < l.emergencia) return "emergencia";
  if (l.saudavel !== null && total < l.saudavel) return "repor";
  return "saudavel";
}

/**
 * Precisa trazer do guardado: em uso abaixo do nível de abastecimento, ou o consumo já está usando o
 * guardado (RC-09 seção 1); e só se há guardado para trazer.
 */
export function precisaAbastecer(emUso: bigint, guardado: bigint, abastecimento: bigint | null, usandoGuardado: boolean): boolean {
  const abaixo = (abastecimento !== null && emUso < abastecimento) || usandoGuardado;
  return abaixo && guardado > 0n;
}

/** Quem compra (avisos de linha saudável, emergência e uso do guardado). */
const COMPRAS: readonly Cargo[] = ["gerente_geral", "gerente"];

/** Quem cuida da área (linha, contagem, abastecer), sem a gestão: cozinha = cozinheira; salão = supervisor. */
export function quemCuidaDaArea(area: AreaEstoque): Cargo[] {
  return CARGOS.filter((c) => PERMISSOES[c].includes(acaoDaArea(area)) && !PERMISSOES[c].includes("compras.gerenciar"));
}

export type ParParaReavaliar = { itemId: number; area: AreaEstoque; usouGuardado: boolean };

type Atual = {
  nome: string;
  unidade: string;
  area_padrao: AreaEstoque;
  ingrediente_id: number | null;
  preparo_id: number | null;
  saudavel: string | null;
  emergencia: string | null;
  abastecimento: string | null;
  aviso_guardado: AvisoDoGuardado | null;
  tem_linha: boolean;
  situacao: SituacaoDeReposicao | null;
  usando_guardado: boolean | null;
  abastecer: boolean | null;
  em_uso: string;
  guardado: string;
  dia: string;
};

/**
 * De cada item e área (sem repetir), numa leitura só: o saldo livre (em uso e guardado; sem bloqueado, vencido nem "a receber"),
 * as linhas e o estado. Na ordem dos pares; nulo = o item não existe.
 * `dia` = o dia da loja em que o vencido é contado (nulo = hoje). O `s.quantidade > 0` deixa o banco usar o
 * índice parcial `estoque_saldo_item` (sem ele, percorre a tabela inteira com o item travado).
 */
async function lerAtuais(trx: Trx, pares: readonly ParParaReavaliar[], dia: string | null): Promise<(Atual | null)[]> {
  const r = await sql<Atual & { ordem: number }>`
    SELECT p.ordem::int AS ordem, coalesce(i.nome, f.nome) AS nome, coalesce(i.unidade_base, f.unidade_rendimento) AS unidade,
      coalesce(i.area_estoque, e.area_preparo) AS area_padrao, e.ingrediente_id, e.preparo_id,
      ln.saudavel::text AS saudavel, ln.emergencia::text AS emergencia, ln.abastecimento::text AS abastecimento,
      ln.aviso_guardado, (ln.item_id IS NOT NULL) AS tem_linha,
      st.situacao, st.usando_guardado, st.abastecer,
      coalesce((SELECT sum(s.quantidade) FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
        WHERE s.item_id = e.id AND s.area = p.area AND s.local = 'em_uso' AND s.quantidade > 0 AND NOT s.bloqueado
          AND coalesce(l.validade >= d.dia, true)), 0)::text AS em_uso,
      coalesce((SELECT sum(s.quantidade) FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
        WHERE s.item_id = e.id AND s.area = p.area AND s.local = 'guardado' AND s.quantidade > 0 AND NOT s.bloqueado
          AND coalesce(l.validade >= d.dia, true)), 0)::text AS guardado,
      to_char(d.dia, 'YYYY-MM-DD') AS dia
    FROM unnest(${pares.map((p) => p.itemId)}::int[], ${pares.map((p) => p.area)}::text[]) WITH ORDINALITY AS p(item_id, area, ordem)
    JOIN estoque_item e ON e.id = p.item_id CROSS JOIN (SELECT coalesce(${dia}::date, hoje_na_loja()) AS dia) d
    LEFT JOIN ingrediente i ON i.id = e.ingrediente_id LEFT JOIN ficha f ON f.id = e.preparo_id
    LEFT JOIN estoque_linha ln ON ln.item_id = e.id AND ln.area = p.area
    LEFT JOIN estoque_reposicao_estado st ON st.item_id = e.id AND st.area = p.area`.execute(trx);
  const achados = new Map(r.rows.map((x) => [x.ordem, x]));
  return pares.map((_, k) => achados.get(k + 1) ?? null);
}

const nulo = (t: string | null) => (t === null ? null : q4DoBanco(t));

/** A área já teve saldo do item (todo movimento deixa uma linha de saldo, que nunca se apaga). */
async function areaJaUsada(trx: Trx, itemId: number, area: AreaEstoque): Promise<boolean> {
  const r = await sql<{ sim: boolean }>`SELECT EXISTS (SELECT 1 FROM estoque_saldo WHERE item_id = ${itemId} AND area = ${area}) AS sim`.execute(trx);
  return r.rows[0]!.sim;
}

/** Todos os destinatários são da gestão de compras (podem ver quantidades e linhas). */
const soCompras = (cargos: readonly Cargo[]) => cargos.every((c) => PERMISSOES[c].includes("compras.gerenciar"));
const comUnidade = (q: bigint, un: string) => `${textoQ4(q)} ${un}`;

/**
 * Avalia o estado de reposição de cada (item, área) tocado por um movimento (ou por uma mudança de
 * linha ou pela virada do dia, com `movimentoId` nulo) e manda os avisos de quem cruzou uma linha
 * para pior. Quem chama já travou os itens. Só avalia a área do item, uma área com linha definida
 * ou uma que já tem estado (o item que passa por outra área, sem linha lá, não gera aviso dela).
 * `dia`: o dia da loja para o vencido (sem ele, hoje).
 */
export async function avaliarReposicao(trx: Trx, pares: readonly ParParaReavaliar[], movimentoId: string | null, dia: string | null = null): Promise<void> {
  if (pares.length === 0) return;
  const juntos = new Map<string, ParParaReavaliar>();
  for (const p of pares) {
    const k = `${p.itemId}:${p.area}`;
    const ja = juntos.get(k);
    juntos.set(k, { ...p, usouGuardado: p.usouGuardado || (ja?.usouGuardado ?? false) });
  }
  const ordem = [...juntos.values()].sort((a, b) => a.itemId - b.itemId || AREAS_ESTOQUE.indexOf(a.area) - AREAS_ESTOQUE.indexOf(b.area));
  let unidadeId: number | null | undefined;
  const unidade = async () => {
    if (unidadeId === undefined) {
      const u = await trx.selectFrom("unidade").select("id").orderBy("id").limit(1).executeTakeFirst();
      unidadeId = u?.id ?? null;
    }
    return unidadeId;
  };
  const atuais = await lerAtuais(trx, ordem, dia);
  const estados: { itemId: number; area: AreaEstoque; situacao: SituacaoDeReposicao; usando: boolean; abastecer: boolean; total: bigint; emUso: bigint; guardado: bigint; dia: string }[] = [];
  for (const [k, p] of ordem.entries()) {
    const a = atuais[k];
    if (!a) continue;
    if (!a.tem_linha && a.area_padrao !== p.area && a.situacao === null) continue;
    const linhas: Linhas = { saudavel: nulo(a.saudavel), emergencia: nulo(a.emergencia), abastecimento: nulo(a.abastecimento) };
    const emUso = q4DoBanco(a.em_uso);
    const guardado = q4DoBanco(a.guardado);
    const total = emUso + guardado;
    const antes = {
      situacao: a.situacao ?? "saudavel",
      usando: a.usando_guardado ?? false,
      abastecer: a.abastecer ?? false,
    };
    const situacao = situacaoPelasLinhas(total, linhas);
    // Usando o guardado: liga quando o consumo trouxe do guardado; desliga quando o em uso foi
    // abastecido (há em uso livre de novo). Assim o aviso é um a cada vez que COMEÇA a usar.
    const usando = p.usouGuardado ? true : emUso > 0n ? false : antes.usando;
    const abastecer = precisaAbastecer(emUso, guardado, linhas.abastecimento, usando);

    const lugar = NOME_DA_AREA[p.area];
    // Para quem não é da gestão de compras (cozinheira, supervisor): sem quantidades nem linhas.
    const dadosCegos = { itemId: p.itemId, area: p.area, estado: situacao, movimentoId };
    const dados = {
      itemId: p.itemId,
      ingredienteId: a.ingrediente_id,
      preparoId: a.preparo_id,
      area: p.area,
      unidade: a.unidade,
      quantidade: textoQ4(total),
      emUso: textoQ4(emUso),
      guardado: textoQ4(guardado),
      saudavel: linhas.saudavel === null ? null : textoQ4(linhas.saudavel),
      emergencia: linhas.emergencia === null ? null : textoQ4(linhas.emergencia),
      abastecimento: linhas.abastecimento === null ? null : textoQ4(linhas.abastecimento),
      // Quanto falta para voltar à linha saudável (para a lista de compras).
      paraRepor: linhas.saudavel !== null && linhas.saudavel > total ? textoQ4(linhas.saudavel - total) : null,
      movimentoId,
    };
    // Começo calado: só a primeira avaliação, sem movimento (mudança de linha), de uma área que nunca
    // teve saldo do item (ex.: linha nova do leite na cafeteria, ou ingrediente que nunca foi comprado
    // nem teve saldo inicial: a primeira carga de linhas não vira centenas de "esgotou"). Lá não houve
    // cruzamento: só registra o estado. Numa área que já teve saldo (item com saldo de antes da
    // migração, sem movimento depois), avisa e grava o evento normalmente. E10 parte 2 (26/11/2026).
    const silencioso = a.situacao === null && movimentoId === null && !(await areaJaUsada(trx, p.itemId, p.area));
    const avisar = async (tipo: string, prioridade: Prioridade, paraCargos: readonly Cargo[], texto: string, extra: Record<string, unknown>) => {
      if (silencioso) return null;
      const u = await unidade();
      if (u === null) return null;
      const base = soCompras(paraCargos) ? dados : dadosCegos;
      return criarAviso(trx, { unidadeId: u, paraCargos, tipo, prioridade, texto, dados: { ...base, ...extra } });
    };
    const evento = async (tipo: "situacao" | "usando_guardado" | "abastecer", de: string, para: string, avisoId: string | null) => {
      if (silencioso) return; // o estado só começa aqui: não houve mudança
      await trx
        .insertInto("estoque_reposicao_evento")
        .values({ item_id: p.itemId, area: p.area, tipo, de, para, quantidade: textoQ4(total), em_uso: textoQ4(emUso), movimento_id: movimentoId, aviso_id: avisoId })
        .execute();
    };

    if (situacao !== antes.situacao) {
      let avisoId: string | null = null;
      // Só avisa quando piora (cruzou uma linha para baixo). Recuperar não avisa: zera o "já avisei".
      if (gravidade(situacao) > gravidade(antes.situacao)) {
        const ext = { estado: situacao, acao: situacao === "esgotado" ? "ver_produtos_afetados" : situacao === "emergencia" ? "comprar_agora" : "lista_de_compras" };
        if (situacao === "repor")
          avisoId = await avisar(
            TIPOS_DE_AVISO_DE_REPOSICAO.repor,
            "normal",
            COMPRAS,
            `"${a.nome}" entrou em reposição (${lugar}): há ${comUnidade(total, a.unidade)}, linha saudável ${comUnidade(linhas.saudavel!, a.unidade)}. Coloque na lista de compras.`,
            ext,
          );
        else if (situacao === "emergencia")
          avisoId = await avisar(
            TIPOS_DE_AVISO_DE_REPOSICAO.emergencia,
            "urgente",
            COMPRAS,
            `Emergência: "${a.nome}" (${lugar}) está abaixo da linha de emergência: há ${comUnidade(total, a.unidade)}, linha ${comUnidade(linhas.emergencia!, a.unidade)}. Comprar agora.`,
            ext,
          );
        else
          avisoId = await avisar(
            TIPOS_DE_AVISO_DE_REPOSICAO.esgotado,
            "urgente",
            [...COMPRAS, ...quemCuidaDaArea(p.area)],
            `"${a.nome}" esgotou (${lugar}). Registre a entrada ou confira os produtos afetados.`,
            ext,
          );
      }
      await evento("situacao", antes.situacao, situacao, avisoId);
    }

    if (usando !== antes.usando) {
      let avisoId: string | null = null;
      const config = a.aviso_guardado ?? "urgente";
      if (usando && config !== "desligado")
        avisoId = await avisar(
          TIPOS_DE_AVISO_DE_REPOSICAO.usandoGuardado,
          config,
          COMPRAS,
          `Começou a usar o estoque guardado de "${a.nome}" (${lugar}): restam ${comUnidade(guardado, a.unidade)} no guardado. Coloque na lista de compras.`,
          { estado: situacao, acao: "lista_de_compras" },
        );
      await evento("usando_guardado", antes.usando ? "sim" : "nao", usando ? "sim" : "nao", avisoId);
    }

    if (abastecer !== antes.abastecer) {
      let avisoId: string | null = null;
      // Para quem cuida da área: sem quantidades no texto nem no `dados` (a contagem cega vale também nos avisos).
      if (abastecer)
        avisoId = await avisar(
          TIPOS_DE_AVISO_DE_REPOSICAO.abastecer,
          "normal",
          quemCuidaDaArea(p.area),
          `Abastecer a linha: trazer "${a.nome}" do guardado para o em uso (${lugar}).`,
          { estado: situacao, acao: "confirmar_que_trouxe" },
        );
      await evento("abastecer", antes.abastecer ? "sim" : "nao", abastecer ? "sim" : "nao", avisoId);
    }

    estados.push({ itemId: p.itemId, area: p.area, situacao, usando, abastecer, total, emUso, guardado, dia: a.dia });
  }
  if (!estados.length) return;
  const coluna = <T>(valor: (e: (typeof estados)[number]) => T) => estados.map(valor);
  // A hora da avaliação (atualizado_em) é sempre do banco: o padrão da coluna na inserção e clock_timestamp() na mudança. A loja
  // insere aqui (a baixa do pedido online) só pelas colunas, sem a hora (Segurança S3, migração 0203).
  await sql`
    INSERT INTO estoque_reposicao_estado (item_id, area, situacao, usando_guardado, abastecer, quantidade, em_uso, guardado, dia, movimento_id)
    SELECT x.*, ${movimentoId}::bigint
    FROM unnest(${coluna((e) => e.itemId)}::int[], ${coluna((e) => e.area)}::text[], ${coluna((e) => e.situacao)}::text[], ${coluna((e) => e.usando)}::boolean[], ${coluna((e) => e.abastecer)}::boolean[],
      ${coluna((e) => textoQ4(e.total))}::numeric[], ${coluna((e) => textoQ4(e.emUso))}::numeric[], ${coluna((e) => textoQ4(e.guardado))}::numeric[], ${coluna((e) => e.dia)}::date[]) AS x
    ON CONFLICT (item_id, area) DO UPDATE SET situacao = EXCLUDED.situacao, usando_guardado = EXCLUDED.usando_guardado, abastecer = EXCLUDED.abastecer,
      quantidade = EXCLUDED.quantidade, em_uso = EXCLUDED.em_uso, guardado = EXCLUDED.guardado, dia = EXCLUDED.dia,
      movimento_id = coalesce(EXCLUDED.movimento_id, estoque_reposicao_estado.movimento_id), atualizado_em = clock_timestamp()`.execute(trx);
}

/**
 * Conferência (para `conferirEstoque`): o estado de cada item e área bate com o saldo livre e as
 * linhas de agora. O vencido é contado pelo dia da última avaliação; a virada do dia é tolerada
 * até o dia seguinte (o worker reavalia de hora em hora e logo depois da virada). Estado de antes
 * de ontem com lote que venceu depois dele = reavaliação atrasada (o worker não rodou).
 */
export async function conferirReposicao(db: Banco): Promise<string[]> {
  const r = await sql<{ item_id: number; area: AreaEstoque; situacao: SituacaoDeReposicao; abastecer: boolean; usando: boolean; q: string; em_uso: string; guardado: string; em_uso_agora: string; guardado_agora: string; saudavel: string | null; emergencia: string | null; abastecimento: string | null; atrasada: boolean }>`
    SELECT st.item_id, st.area, st.situacao, st.abastecer, st.usando_guardado AS usando, st.quantidade::text AS q, st.em_uso::text AS em_uso, st.guardado::text AS guardado,
      coalesce((SELECT sum(s.quantidade) FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
        WHERE s.item_id = st.item_id AND s.area = st.area AND s.local = 'em_uso' AND s.quantidade > 0 AND NOT s.bloqueado AND coalesce(l.validade >= st.dia, true)), 0)::text AS em_uso_agora,
      coalesce((SELECT sum(s.quantidade) FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
        WHERE s.item_id = st.item_id AND s.area = st.area AND s.local = 'guardado' AND s.quantidade > 0 AND NOT s.bloqueado AND coalesce(l.validade >= st.dia, true)), 0)::text AS guardado_agora,
      (st.dia < hoje_na_loja() - 1 AND EXISTS (SELECT 1 FROM estoque_saldo s JOIN estoque_lote l ON l.id = s.lote_id
        WHERE s.item_id = st.item_id AND s.area = st.area AND s.local IN ('em_uso', 'guardado') AND s.quantidade > 0 AND NOT s.bloqueado
          AND l.validade >= st.dia AND l.validade < hoje_na_loja() - 1)) AS atrasada,
      ln.saudavel::text AS saudavel, ln.emergencia::text AS emergencia, ln.abastecimento::text AS abastecimento
    FROM estoque_reposicao_estado st LEFT JOIN estoque_linha ln ON ln.item_id = st.item_id AND ln.area = st.area`.execute(db);
  const problemas: string[] = [];
  for (const x of r.rows) {
    const onde = `reposição ${x.item_id}/${x.area}`;
    const emUso = q4DoBanco(x.em_uso_agora);
    const guardado = q4DoBanco(x.guardado_agora);
    if (q4DoBanco(x.em_uso) !== emUso || q4DoBanco(x.guardado) !== guardado) problemas.push(`${onde} difere do saldo livre`);
    const linhas = { saudavel: nulo(x.saudavel), emergencia: nulo(x.emergencia), abastecimento: nulo(x.abastecimento) };
    if (situacaoPelasLinhas(emUso + guardado, linhas) !== x.situacao) problemas.push(`${onde} com situação diferente das linhas`);
    if (precisaAbastecer(emUso, guardado, linhas.abastecimento, x.usando) !== x.abastecer) problemas.push(`${onde} com "abastecer" diferente do saldo`);
    if (x.atrasada) problemas.push(`${onde} sem a reavaliação da virada do dia (lote vencido)`);
  }
  return problemas;
}
