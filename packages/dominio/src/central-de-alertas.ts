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
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { entregarAvisos, exigirQuemEntrou, RESOLVIDO_EM, RESOLVIDO_PELO_SISTEMA_EM, TEXTO_ANTIGO_DA_QUITACAO, TEXTO_DO_AVISO, textoDoAlertaSemOFinanceiro, TIPOS_DA_CONTA_DO_FUNCIONARIO } from "./avisos";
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
import { caixasCegos, leitorDoCaixa } from "./caixa-cego";
import { encerramentoDosChamados, TIPO_DO_CHAMADO_DO_TOTEM } from "./totem-chamado";
import { ALERTAS_COM_A_DIFERENCA, semValorDaDiferenca, semValorDaSangria } from "./caixa-comum";
import { CONTAGEM_ABERTA } from "./contagem-aberta";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import type { Ator } from "./sessao";

export * from "./central-de-alertas-comum";

/** A central lê os avisos dos últimos 30 dias (no máximo 500); os mais antigos vêm em páginas de 100. */
const DIAS_DA_CENTRAL = 30;
const MAXIMO_DE_AVISOS = 500;
const POR_PAGINA = 100;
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
  /** Resolvido pelo próprio sistema (o "Totem sem sinal" cujo episódio acabou; revisão do PR 440, B3). */
  sistema_em: Date | null;
};

type Resolucao = { por: string | null; em: Date; justificativa?: string };

/** Ciências dadas (uma por alerta). */
async function ciencias(db: Banco, ids: string[]): Promise<Map<string, Resolucao>> {
  if (!ids.length) return new Map();
  const r = await sql<{ aviso_id: string; nome: string; em: Date; justificativa: string }>`
    SELECT c.aviso_id::text AS aviso_id, u.nome, c.em, c.justificativa FROM aviso_ciencia c JOIN usuario u ON u.id = c.por
    WHERE c.aviso_id = ANY(${ids}::bigint[])`.execute(db);
  return new Map(r.rows.map((x) => [x.aviso_id, { por: x.nome, em: x.em, justificativa: x.justificativa }]));
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const numero = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : typeof v === "string" && /^\d{1,10}$/.test(v) ? Number(v) : null);

/**
 * Fechamentos conferidos (pelo gerente ou pelo sistema), por sessão do caixa. Para quem não é sócio (`soLancadas`), só os
 * que já têm o evento do financeiro: a conferência guardada de um sócio (decisão 0069, H12) não aparece antes.
 */
async function conferencias(db: Banco, unidadeId: number, sessoes: number[], soLancadas: boolean): Promise<Map<number, Resolucao>> {
  if (!sessoes.length) return new Map();
  const r = await sql<{ sessao_id: number; automatica: boolean; em: Date; nome: string | null }>`
    SELECT c.sessao_id, c.automatica, c.em, u.nome FROM caixa_conferencia c
    JOIN caixa_sessao s ON s.id = c.sessao_id LEFT JOIN usuario u ON u.id = c.por
    WHERE c.sessao_id = ANY(${sessoes}::int[]) AND s.unidade_id = ${unidadeId}
      ${soLancadas ? sql`AND EXISTS (SELECT 1 FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao' AND e.agregado_id = s.id::text)` : sql``}`.execute(db);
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

type Quem = Ator & { cargoAtivo: string; unidadeId: number };

/**
 * Os avisos da pessoa no cargo ativo: os dos últimos 30 dias (sem `antesDe`) ou os 100 anteriores ao aviso
 * `antesDe` (o "Ver mais antigos"). Devolve também se há mais antigos.
 */
async function lerAvisos(db: Banco, quem: Quem, agora: Date, antesDe: string | null): Promise<{ linhas: LinhaDoAviso[]; proximo: string | null }> {
  const filtro = sql`d.usuario_id = ${quem.usuarioId} AND a.unidade_id = ${quem.unidadeId} AND ${quem.cargoAtivo} = ANY (a.para_cargos)
    -- A conta do funcionário é dado do financeiro (decisão 0044): sem funcionarios.consumo, o alerta dela não aparece.
    AND (${pode(quem.cargoAtivo, "funcionarios.consumo")} OR (a.tipo NOT LIKE ${TIPOS_DA_CONTA_DO_FUNCIONARIO} AND a.texto NOT LIKE ${TEXTO_ANTIGO_DA_QUITACAO}))
    -- Contagem cega (como no sino): aviso do estoque sobre um item em contagem aberta naquela área some
    -- para quem conta; volta quando a contagem fechar.
    AND (${pode(quem.cargoAtivo, "estoque.desfazer")} OR NOT EXISTS (
      SELECT 1 FROM estoque_contagem c JOIN estoque_contagem_item ci ON ci.contagem_id = c.id
      WHERE ci.item_id::text = a.dados->>'itemId' AND c.area = a.dados->>'area'
        AND ${CONTAGEM_ABERTA}))`;
  // Sem página: do primeiro aviso dos últimos 30 dias em diante (pelo número, para a página seguinte continuar
  // exatamente de onde esta parou). Com página: os anteriores ao `antesDe`.
  let corte: string | null = antesDe;
  if (antesDe === null) {
    const r = await sql<{ desde: string | null; maior: string | null }>`
      SELECT (SELECT min(a.id)::text FROM aviso_destino d JOIN aviso a ON a.id = d.aviso_id
              WHERE ${filtro} AND a.criado_em > ${agora}::timestamptz - make_interval(days => ${DIAS_DA_CENTRAL})) AS desde,
             (SELECT (max(a.id) + 1)::text FROM aviso_destino d JOIN aviso a ON a.id = d.aviso_id WHERE ${filtro}) AS maior`.execute(db);
    corte = r.rows[0]!.desde ?? r.rows[0]!.maior ?? "1";
  }
  const recorte = antesDe === null ? sql`a.id >= ${corte}::bigint` : sql`a.id < ${antesDe}::bigint`;
  const limite = antesDe === null ? MAXIMO_DE_AVISOS : POR_PAGINA;
  const linhas = (
    await sql<LinhaDoAviso>`
      SELECT a.id::text AS id, a.criado_em, a.tipo, ${TEXTO_DO_AVISO} AS texto, a.prioridade, a.natureza, a.expira_em, a.dados, d.visto_em, ${RESOLVIDO_EM} AS resolvido_em,
        ${RESOLVIDO_PELO_SISTEMA_EM} AS sistema_em
      FROM aviso_destino d JOIN aviso a ON a.id = d.aviso_id
      WHERE ${filtro} AND ${recorte}
      ORDER BY a.id DESC LIMIT ${limite}`.execute(db)
  ).rows;
  const menor = linhas.length ? linhas[linhas.length - 1]!.id : corte;
  const haMais =
    menor !== null &&
    (await sql<{ ha: boolean }>`SELECT EXISTS (SELECT 1 FROM aviso_destino d JOIN aviso a ON a.id = d.aviso_id WHERE ${filtro} AND a.id < ${menor}::bigint) AS ha`.execute(db)).rows[0]!.ha;
  return { linhas, proximo: haMais ? menor : null };
}

/** Monta os cartões dos avisos, com o que resolve cada alerta de dinheiro e de autorização. */
async function montarCartoes(db: Banco, quem: Quem, agora: Date, linhas: LinhaDoAviso[]): Promise<CartaoDeAlerta[]> {
  const cargo = quem.cargoAtivo;
  const unidadeId = quem.unidadeId;
  const socio = (await leitorDoCaixa(db, quem.usuarioId, unidadeId)).socio;
  const sessoesDe = (tipo: string) => [...new Set(linhas.filter((l) => l.tipo === tipo).map((l) => numero(l.dados?.sessaoId)).filter((x): x is number => x !== null))];
  const [conferidas, recontados, pedidos, cientes] = await Promise.all([
    conferencias(db, unidadeId, sessoesDe("caixa.diferenca"), !socio),
    recontagens(db, unidadeId, sessoesDe("caixa.sangria_alem")),
    autorizacoes(db, unidadeId, [...new Set(linhas.filter((l) => l.tipo === "caixa.autorizacao").map((l) => numero(l.dados?.pedidoId)).filter((x): x is number => x !== null))]),
    ciencias(db, linhas.filter((l) => comoSaiDoAviso(l.tipo, l.natureza) === "ciencia").map((l) => l.id)),
  ]);
  const podeConferir = pode(cargo, "caixa.conferir");
  // "Chamar atendente" do totem (migração 0163): quem atendeu (o nome), no lugar de "o sistema".
  const chamados = await encerramentoDosChamados(
    db,
    unidadeId,
    linhas.filter((l) => l.tipo === TIPO_DO_CHAMADO_DO_TOTEM && l.sistema_em).map((l) => String(l.dados?.chamado ?? "")),
  );
  // Decisão 0069: alerta com a diferença de um caixa que ainda espera a recontagem sai sem o valor para quem não é sócio.
  const comDiferenca = linhas.filter((l) => ALERTAS_COM_A_DIFERENCA.includes(l.tipo)).map((l) => numero(l.dados?.sessaoId) ?? 0);
  const cegos = comDiferenca.length && !socio ? await caixasCegos(db, comDiferenca) : new Set<number>();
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
    } else if (como === "ciencia") {
      resolucao = cientes.get(l.id) ?? null;
      if (resolucao) estado = "resolvido";
      else if (l.expira_em && l.expira_em <= agora) {
        // Venceu sem ninguém dar ciência: aparece em Resolvidos, em vermelho.
        estado = "encerrado";
        resolucao = { por: null, em: l.expira_em };
      }
    } else if (l.resolvido_em) {
      estado = "resolvido";
      resolucao = { por: quem.nome, em: l.resolvido_em };
    } else if (l.sistema_em) {
      // O sistema resolveu (o totem voltou ou foi revogado): sai da lista em aberto, com "o sistema" como autor. O chamado do
      // totem atendido por outra pessoa da equipe: com o nome dela.
      estado = "resolvido";
      const atendido = l.tipo === TIPO_DO_CHAMADO_DO_TOTEM ? chamados.get(String(l.dados?.chamado ?? "")) : undefined;
      resolucao = { por: atendido?.por ?? "o sistema", em: l.sistema_em };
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
      // Pedido de autorização antigo com o valor da sangria no texto (decisão 0069): sai sem o valor.
      texto:
        l.tipo === "caixa.autorizacao"
          ? semValorDaSangria(pode(cargo, "financeiro.ver") ? l.texto : textoDoAlertaSemOFinanceiro(l.texto, dados.textoSemValor))
          : ALERTAS_COM_A_DIFERENCA.includes(l.tipo) && cegos.has(numero(dados.sessaoId) ?? 0)
            ? semValorDaDiferenca(l.texto)
            : l.texto,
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
      podeDarCiencia: como === "ciencia" && estado === "aberto" && podeConferir,
      justificativa: resolucao?.justificativa ?? null,
    });
  }
  return cartoes;
}

/** Vários itens em reposição em aberto viram um cartão só (urgentes nunca se juntam). */
function juntarReposicoes(cartoes: CartaoDeAlerta[]): CartaoDeAlerta[] {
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
  return final;
}

/** Em aberto primeiro (urgentes antes, mais novos antes); depois os resolvidos e vencidos, mais novos antes. */
function ordenar(cartoes: CartaoDeAlerta[]): CartaoDeAlerta[] {
  const abertos = cartoes.filter((c) => c.estado === "aberto").sort((a, b) => PESO[a.situacao] - PESO[b.situacao] || b.criadoEm.localeCompare(a.criadoEm));
  const fechados = cartoes.filter((c) => c.estado !== "aberto").sort((a, b) => (b.resolvidoEm ?? b.criadoEm).localeCompare(a.resolvidoEm ?? a.criadoEm));
  return [...abertos, ...fechados];
}

/** Conta como a tela: em aberto, urgentes em aberto e o que vai para Resolvidos (inclusive "Venceu sem ciência"). */
function contar(cartoes: CartaoDeAlerta[]): CentralDeAlertas["contagem"] {
  const abertos = cartoes.filter((c) => c.estado === "aberto");
  return {
    urgentes: abertos.filter((c) => c.situacao === "urgente").length,
    abertos: abertos.length,
    resolvidos: cartoes.filter((c) => c.estado === "resolvido" || (c.estado === "encerrado" && c.comoSai === "ciencia")).length,
  };
}

const esquemaPagina = z.object({ antesDe: z.string().regex(/^[1-9]\d{0,17}$/, "Página inválida.").optional() }).strict();

/**
 * A central de alertas de quem está vendo, no cargo ativo. Qualquer pessoa que entrou (cada um vê só o
 * que chegou a ele). Sem página: os últimos 30 dias, mais o cartão dos envelopes, e a consulta também entrega
 * os avisos novos, como a do sino. Com `antesDe` (o "Ver mais antigos"): os 100 avisos anteriores a ele.
 */
export async function centralDeAlertas(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<CentralDeAlertas> {
  const quem0 = await exigirQuemEntrou(db, ator, "avisos.ver");
  const pagina = esquemaPagina.safeParse(filtro ?? {});
  if (!pagina.success) throw new ErroDeRegra("dados_invalidos", "Página inválida.");
  const antesDe = pagina.data.antesDe ?? null;
  const agora = (await sql<{ agora: Date }>`SELECT clock_timestamp() AS agora`.execute(db)).rows[0]!.agora;
  const vazio: CentralDeAlertas = { agora: agora.toISOString(), cartoes: [], proximo: null, contagem: { urgentes: 0, abertos: 0, resolvidos: 0 } };
  if (!quem0.cargoAtivo || !quem0.unidadeId) return vazio;
  const quem: Quem = { ...quem0, cargoAtivo: quem0.cargoAtivo, unidadeId: quem0.unidadeId };
  if (antesDe === null) await entregarAvisos(db, quem);

  const { linhas, proximo } = await lerAvisos(db, quem, agora, antesDe);
  const cartoes = await montarCartoes(db, quem, agora, linhas);

  // Envelopes para recontar (do Cofre): um cartão, só para quem reconta. Sai quando todos forem recontados.
  if (antesDe === null && DESTINO_DOS_ENVELOPES.exige.every((a) => pode(quem.cargoAtivo, a))) {
    const e = await envelopesParaRecontar(db, quem.unidadeId);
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
        podeDarCiencia: false,
        justificativa: null,
      });
  }

  const final = ordenar(antesDe === null ? juntarReposicoes(cartoes) : cartoes);
  return { agora: agora.toISOString(), cartoes: final, proximo, contagem: contar(final) };
}
