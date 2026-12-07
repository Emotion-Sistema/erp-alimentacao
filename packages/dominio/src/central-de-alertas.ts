/**
 * Central de alertas (decisão 0042, layout novo da gestão, parte 3): os avisos e alertas que chegaram à
 * pessoa no cargo ativo (a mesma caixa do sino, RC-18, decisão 0013), em cartões com um botão de ação que
 * leva direto à tela que resolve.
 *
 * - Quem vê o quê: o mesmo de sempre (o aviso nasce para cargos; a entrega é por pessoa, unidade e turno), e
 *   mais: cada alerta e cada botão só aparecem se o cargo ativo tem as ações que a tela de destino confere no
 *   servidor (`destinoDoAviso`). O cartão dos envelopes para recontar (do Cofre) só para quem reconta.
 * - Como sai da lista em aberto (`comoSaiDoAviso`): aviso simples, à mão (com quem e quando, e "Desfazer");
 *   dinheiro e autorização, só quando a ação é feita (conferência do fechamento, recontagem do envelope,
 *   resposta da autorização); dinheiro sem ação no sistema, quando o alerta vence; comunicado, "Li e entendi".
 * - Autorização: mostra quando vence (10 min) e some da lista quando vence sem resposta.
 * - Nada é apagado: Resolvidos mostra quem resolveu e quando.
 */
import { sql, type Banco } from "@erp/banco";
import { entregarAvisos, exigirQuemEntrou, RESOLVIDO_EM } from "./avisos";
import {
  aparenciaDoAviso,
  comoSaiDoAviso,
  destinoDoAviso,
  DESTINO_DOS_ENVELOPES,
  MINUTOS_PARA_DESFAZER,
  situacaoDaPrioridade,
  type CartaoDeAlerta,
  type CentralDeAlertas,
  type SituacaoDoAlerta,
} from "./central-de-alertas-comum";
import { pode } from "./permissoes";
import type { Ator } from "./sessao";

export * from "./central-de-alertas-comum";

/** Quantos dias de avisos a central lê e quantos avisos no máximo (os mais novos). */
const DIAS_DA_CENTRAL = 30;
const MAXIMO_DE_AVISOS = 300;
/** Quantos cartões já resolvidos ou vencidos vão para a tela (os mais novos). */
const MAXIMO_FECHADOS = 40;
/** Tipos que viram um cartão só quando há vários em aberto (como no sino: "avisos mais calmos", E10). */
const TIPOS_QUE_SE_JUNTAM: Readonly<Record<string, (n: number) => string>> = {
  "estoque.repor": (n) => `${n} itens entraram em reposição. Coloque na lista de compras.`,
};

type LinhaDoAviso = {
  id: string;
  criado_em: Date;
  tipo: string;
  texto: string;
  prioridade: string;
  natureza: string;
  expira_em: Date | null;
  dados: Record<string, unknown> | null;
  visto_em: Date | null;
  resolvido_em: Date | null;
};

type Resolucao = { por: string | null; em: Date };

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : typeof v === "string" && /^\d{1,10}$/.test(v) ? Number(v) : null);

/** Fechamentos conferidos (pelo gerente ou pelo sistema), por sessão do caixa. */
async function conferencias(db: Banco, unidadeId: number, sessoes: number[]): Promise<Map<number, Resolucao>> {
  if (!sessoes.length) return new Map();
  const r = await sql<{ sessao_id: number; automatica: boolean; em: Date; nome: string | null }>`
    SELECT c.sessao_id, c.automatica, c.em, u.nome FROM caixa_conferencia c
    JOIN caixa_sessao s ON s.id = c.sessao_id LEFT JOIN usuario u ON u.id = c.por
    WHERE c.sessao_id = ANY(${sessoes}::int[]) AND s.unidade_id = ${unidadeId}`.execute(db);
  return new Map(r.rows.map((x) => [x.sessao_id, { por: x.automatica ? "o sistema" : x.nome, em: x.em }]));
}

/** Envelopes recontados, por "sessão|número". */
async function recontagens(db: Banco, unidadeId: number, sessoes: number[]): Promise<Map<string, Resolucao>> {
  if (!sessoes.length) return new Map();
  const r = await sql<{ sessao_id: number; numero: string; em: Date; nome: string | null }>`
    SELECT en.sessao_id, en.numero, r.em, u.nome FROM caixa_envelope en
    JOIN caixa_envelope_recontagem r ON r.envelope_id = en.id LEFT JOIN usuario u ON u.id = r.por
    WHERE en.sessao_id = ANY(${sessoes}::int[]) AND en.unidade_id = ${unidadeId}`.execute(db);
  return new Map(r.rows.map((x) => [`${x.sessao_id}|${x.numero}`, { por: x.nome, em: x.em }]));
}

type PedidoDeAutorizacao = { expiraEm: Date; vencido: boolean; resposta: (Resolucao & { aprovado: boolean }) | null };

/** Pedidos de autorização: quando vencem e quem respondeu. */
async function autorizacoes(db: Banco, unidadeId: number, ids: number[]): Promise<Map<number, PedidoDeAutorizacao>> {
  if (!ids.length) return new Map();
  const r = await sql<{ id: number; expira_em: Date; vencido: boolean; aprovado: boolean | null; em: Date | null; nome: string | null }>`
    SELECT p.id, p.expira_em, p.expira_em <= clock_timestamp() AS vencido, r.aprovado, r.em, u.nome
    FROM caixa_autorizacao_pedido p LEFT JOIN caixa_autorizacao_resposta r ON r.pedido_id = p.id LEFT JOIN usuario u ON u.id = r.por
    WHERE p.id = ANY(${ids}::int[]) AND p.unidade_id = ${unidadeId}`.execute(db);
  return new Map(
    r.rows.map((x) => [x.id, { expiraEm: x.expira_em, vencido: x.vencido, resposta: x.aprovado === null || !x.em ? null : { aprovado: x.aprovado, por: x.nome, em: x.em } }]),
  );
}

/** Os envelopes que esperam a recontagem na loja (só os números; o valor nunca aparece aqui). */
async function envelopesParaRecontar(db: Banco, unidadeId: number): Promise<{ numeros: string[]; total: number; desde: Date | null }> {
  const r = await sql<{ numero: string; em: Date; total: number }>`
    SELECT en.numero, en.em, count(*) OVER ()::int AS total FROM caixa_envelope en
    WHERE en.unidade_id = ${unidadeId} AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id)
    ORDER BY en.em, en.id LIMIT 5`.execute(db);
  return { numeros: r.rows.map((x) => x.numero), total: r.rows[0]?.total ?? 0, desde: r.rows[0]?.em ?? null };
}

const PESO: Readonly<Record<SituacaoDoAlerta, number>> = { urgente: 0, atencao: 1, info: 2 };

/**
 * A central de alertas de quem está vendo, no cargo ativo. Qualquer pessoa que entrou (cada um vê só o
 * que chegou a ele). A consulta também entrega os avisos novos, como a do sino.
 */
export async function centralDeAlertas(db: Banco, ator: Ator | null): Promise<CentralDeAlertas> {
  const quem = await exigirQuemEntrou(db, ator, "avisos.ver");
  const agora = (await sql<{ agora: Date }>`SELECT clock_timestamp() AS agora`.execute(db)).rows[0]!.agora;
  const vazio: CentralDeAlertas = { agora: agora.toISOString(), cartoes: [], contagem: { urgentes: 0, abertos: 0, resolvidos: 0 } };
  if (!quem.cargoAtivo || !quem.unidadeId) return vazio;
  const cargo = quem.cargoAtivo;
  const unidadeId = quem.unidadeId;
  await entregarAvisos(db, { ...quem, cargoAtivo: cargo, unidadeId });
  const p = (a: Parameters<typeof pode>[1]) => pode(cargo, a);

  const linhas = (
    await sql<LinhaDoAviso>`
      SELECT a.id::text AS id, a.criado_em, a.tipo, a.texto, a.prioridade, a.natureza, a.expira_em, a.dados, d.visto_em, ${RESOLVIDO_EM} AS resolvido_em
      FROM aviso_destino d JOIN aviso a ON a.id = d.aviso_id
      WHERE d.usuario_id = ${quem.usuarioId} AND a.unidade_id = ${unidadeId} AND ${cargo} = ANY (a.para_cargos)
        AND a.criado_em > ${agora}::timestamptz - make_interval(days => ${DIAS_DA_CENTRAL})
        -- Contagem cega (como no sino): aviso do estoque sobre um item em contagem aberta naquela área some
        -- para quem conta; volta quando a contagem fechar.
        AND (${p("estoque.desfazer")} OR NOT EXISTS (
          SELECT 1 FROM estoque_contagem c JOIN estoque_contagem_item ci ON ci.contagem_id = c.id
          WHERE ci.item_id::text = a.dados->>'itemId' AND c.area = a.dados->>'area'
            AND NOT EXISTS (SELECT 1 FROM estoque_contagem_fim f WHERE f.contagem_id = c.id)))
      ORDER BY a.id DESC LIMIT ${MAXIMO_DE_AVISOS}`.execute(db)
  ).rows;

  // O que resolve os alertas de dinheiro e de autorização, numa consulta por tipo.
  const sessoesDe = (tipo: string) => [...new Set(linhas.filter((l) => l.tipo === tipo).map((l) => numero(l.dados?.sessaoId)).filter((x): x is number => x !== null))];
  const [conferidas, recontados, pedidos] = await Promise.all([
    conferencias(db, unidadeId, sessoesDe("caixa.diferenca")),
    recontagens(db, unidadeId, sessoesDe("caixa.sangria_alem")),
    autorizacoes(db, unidadeId, [...new Set(linhas.filter((l) => l.tipo === "caixa.autorizacao").map((l) => numero(l.dados?.pedidoId)).filter((x): x is number => x !== null))]),
  ]);

  const cartoes: CartaoDeAlerta[] = [];
  for (const l of linhas) {
    const dados = l.dados ?? {};
    const { visivel, destino } = destinoDoAviso(cargo, l.tipo, l.natureza, dados);
    if (!visivel) continue;
    const como = comoSaiDoAviso(l.tipo, l.natureza);
    const aparencia = aparenciaDoAviso(l.tipo, l.natureza);
    let estado: CartaoDeAlerta["estado"] = "aberto";
    let resolucao: Resolucao | null = null;
    let venceEm: Date | null = null;
    let titulo = aparencia.titulo;
    if (como === "acao") {
      if (l.tipo === "caixa.diferenca") resolucao = conferidas.get(numero(dados.sessaoId) ?? 0) ?? null;
      else if (l.tipo === "caixa.sangria_alem") resolucao = recontados.get(`${numero(dados.sessaoId) ?? 0}|${String(dados.envelope ?? "")}`) ?? null;
      else if (l.tipo === "caixa.autorizacao") {
        const pedido = pedidos.get(numero(dados.pedidoId) ?? 0);
        if (pedido?.resposta) {
          resolucao = pedido.resposta;
          titulo = pedido.resposta.aprovado ? "Autorização aprovada" : "Autorização recusada";
        } else if (!pedido || pedido.vencido) continue; // venceu sem resposta: some da lista
        else venceEm = pedido.expiraEm;
      }
      if (resolucao) estado = "resolvido";
    } else if (como === "prazo") {
      if (l.expira_em && l.expira_em <= agora) {
        estado = "encerrado";
        resolucao = { por: null, em: l.expira_em };
      }
    } else if (l.resolvido_em) {
      estado = "resolvido";
      resolucao = { por: quem.nome, em: l.resolvido_em };
    } else if (l.expira_em && l.expira_em <= agora) {
      // Aviso do turno que acabou sem ninguém resolver (o comunicado "até ler" não vence).
      estado = "encerrado";
      resolucao = { por: null, em: l.expira_em };
    }
    const podeDesfazer = como === "mao" && estado === "resolvido" && l.resolvido_em && agora.getTime() - l.resolvido_em.getTime() < MINUTOS_PARA_DESFAZER * 60_000;
    cartoes.push({
      chave: `aviso-${l.id}`,
      ids: [l.id],
      tipo: l.tipo,
      icone: aparencia.icone,
      titulo,
      texto: l.texto,
      criadoEm: l.criado_em.toISOString(),
      situacao: situacaoDaPrioridade(l.prioridade),
      estado,
      comoSai: como,
      acao: destino ? { texto: estado === "aberto" ? destino.texto : "Ver", caminho: destino.caminho } : null,
      venceEm: iso(venceEm),
      resolvidoPor: resolucao?.por ?? null,
      resolvidoEm: iso(resolucao?.em),
      podeDesfazerAte: podeDesfazer ? new Date(l.resolvido_em!.getTime() + MINUTOS_PARA_DESFAZER * 60_000).toISOString() : null,
      novo: !l.visto_em,
    });
  }

  // Envelopes para recontar (do Cofre): um cartão, só para quem reconta. Sai quando todos forem recontados.
  if (DESTINO_DOS_ENVELOPES.exige.every((a) => p(a))) {
    const e = await envelopesParaRecontar(db, unidadeId);
    if (e.total > 0)
      cartoes.push({
        chave: "envelopes",
        ids: [],
        tipo: "caixa.envelopes_para_recontar",
        icone: "envelope",
        titulo: e.total === 1 ? "Envelope para recontar" : "Envelopes para recontar",
        texto:
          e.total === 1
            ? `O envelope ${e.numeros[0]} aguarda a recontagem no cofre.`
            : `${e.total} envelopes aguardam a recontagem no cofre: ${e.numeros.join(", ")}${e.total > e.numeros.length ? " e outros" : ""}.`,
        criadoEm: (e.desde ?? agora).toISOString(),
        situacao: "atencao",
        estado: "aberto",
        comoSai: "acao",
        acao: { texto: DESTINO_DOS_ENVELOPES.texto, caminho: DESTINO_DOS_ENVELOPES.caminho },
        venceEm: null,
        resolvidoPor: null,
        resolvidoEm: null,
        podeDesfazerAte: null,
        novo: false,
      });
  }

  // Vários itens em reposição em aberto viram um cartão só (urgentes nunca se juntam).
  const juntos = new Map<string, CartaoDeAlerta[]>();
  for (const c of cartoes)
    if (c.estado === "aberto" && c.situacao !== "urgente" && Object.hasOwn(TIPOS_QUE_SE_JUNTAM, c.tipo)) juntos.set(c.tipo, [...(juntos.get(c.tipo) ?? []), c]);
  const final: CartaoDeAlerta[] = [];
  const postos = new Set<string>();
  for (const c of cartoes) {
    const grupo = juntos.get(c.tipo);
    if (!grupo || grupo.length < 2 || !grupo.includes(c)) {
      final.push(c);
      continue;
    }
    if (postos.has(c.tipo)) continue;
    postos.add(c.tipo);
    final.push({ ...c, chave: `grupo-${c.tipo}`, ids: grupo.flatMap((g) => g.ids), texto: TIPOS_QUE_SE_JUNTAM[c.tipo]!(grupo.length), novo: grupo.some((g) => g.novo) });
  }

  const abertos = final.filter((c) => c.estado === "aberto").sort((a, b) => PESO[a.situacao] - PESO[b.situacao] || b.criadoEm.localeCompare(a.criadoEm));
  const fechados = final
    .filter((c) => c.estado !== "aberto")
    .sort((a, b) => (b.resolvidoEm ?? b.criadoEm).localeCompare(a.resolvidoEm ?? a.criadoEm))
    .slice(0, MAXIMO_FECHADOS);
  return {
    agora: agora.toISOString(),
    cartoes: [...abertos, ...fechados],
    contagem: {
      urgentes: abertos.filter((c) => c.situacao === "urgente").length,
      abertos: abertos.length,
      resolvidos: fechados.filter((c) => c.estado === "resolvido").length,
    },
  };
}
