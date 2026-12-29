/**
 * Base do Clube E-MOTION na gestão (RC-21 seção 2; migração 0018; decisão 0024).
 * Só as regras que a equipe configura: desconto do aplicativo (percentual, categorias, teto e
 * horários), pontos por real, catálogo de prêmios, presentes automáticos e campanhas.
 * Quem vê: `clube.ver`. Quem muda: `clube.gerenciar`. Nada se apaga (prêmio sai = inativo;
 * campanha desiste = cancelada com motivo) e tudo vai para a auditoria com antes e depois.
 * Nenhum dado de cliente passa por aqui: a conta do cliente e o envio vêm na E26 e depois.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import {
  BENEFICIOS,
  MODOS_DO_HORARIO,
  PB_MAXIMO_DO_DESCONTO,
  PONTOS_DO_PREMIO_MAXIMO,
  PONTOS_POR_REAL_MAXIMO,
  PUBLICOS,
  TETO_MAXIMO_CENTAVOS,
  TIPOS_DE_PRESENTE,
  type Campanha,
  type ModoDoHorario,
  type Premio,
  type Presente,
  type RegrasDoClube,
} from "./clube-comum";
import { membrosDoClube } from "./clube-membro";
import { pontosNaGestao, veDinheiroDoClube, type PontosNaGestao } from "./clube-premios";
import { presentesDeDescontoNaGestao, type PresenteDeDesconto } from "./clube-presentes";
import { chavesNaGestao, disparosDasCampanhas, type ChavesNaGestao, type DisparoDaCampanha } from "./clube-campanhas";
import { PONTOS_VALIDADE_MAXIMA_MESES, PONTOS_VALIDADE_MINIMA_MESES } from "./clube-pontos-comum";
import { ErroDeRegra } from "./erros";
import { horaValida } from "./horarios-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
const id = (msg: string) => z.number({ error: msg }).int(msg).positive(msg).max(MAIOR_ID, msg);
const inteiro = (rotulo: string, min: number, max: number) =>
  z
    .number({ error: `${rotulo}: um número inteiro.` })
    .int(`${rotulo}: um número inteiro.`)
    .min(min, `${rotulo} de pelo menos ${min}.`)
    .max(max, `${rotulo} de no máximo ${max}.`);
const texto = (rotulo: string, min: number, max: number) =>
  z
    .string({ error: `Informe ${rotulo}.` })
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .min(min, min > 1 ? `${rotulo} com pelo menos ${min} letras.` : `Informe ${rotulo}.`)
        .max(max, `${rotulo} com no máximo ${max} letras.`)
        .refine((v) => !/\p{Cc}/u.test(v), `${rotulo} com caractere inválido.`),
    );
const opcional = (rotulo: string, max: number) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(
      z
        .string()
        .max(max, `${rotulo} com no máximo ${max} letras.`)
        .refine((v) => !/\p{Cc}/u.test(v), `${rotulo} com caractere inválido.`),
    )
    .transform((v) => (v === "" ? null : v))
    .nullable();
const hora = (rotulo: string) =>
  z.string({ error: `${rotulo}: hora no formato 00:00.` }).refine((v) => horaValida(v), `${rotulo}: hora no formato 00:00.`);

const esquemaHorario = z.object(
  {
    dia: inteiro("Dia da semana", 1, 7),
    modo: z.enum(MODOS_DO_HORARIO, { error: "Horário do desconto: escolha uma das opções." }),
    inicio: hora("Início do desconto").nullable().optional(),
    fim: hora("Fim do desconto").nullable().optional(),
  },
  { error: "Horário do desconto em formato inválido." },
);

const esquemaRegras = z.object(
  {
    ligado: z.boolean({ error: "Clube ligado: sim ou não." }).optional(),
    descontoPb: inteiro("Desconto do aplicativo (em centésimos de %)", 0, PB_MAXIMO_DO_DESCONTO).optional(),
    todasAsCategorias: z.boolean({ error: "Todas as categorias: sim ou não." }).optional(),
    /** Lista completa das categorias que participam: a que não vier sai. */
    categorias: z.array(id("Categoria não encontrada."), { error: "Categorias em formato inválido." }).max(200).optional(),
    tetoDescontoCentavos: inteiro("Teto do desconto (em centavos)", 1, TETO_MAXIMO_CENTAVOS).nullable().optional(),
    pontosPorReal: inteiro("Pontos por real", 0, PONTOS_POR_REAL_MAXIMO).optional(),
    /** Validade dos pontos em meses (parte 3 da 0072); nula: ainda não escolhida (os pontos não valem). */
    pontosValidadeMeses: inteiro("Validade dos pontos (meses)", PONTOS_VALIDADE_MINIMA_MESES, PONTOS_VALIDADE_MAXIMA_MESES).nullable().optional(),
    campanhasPorSemana: inteiro("Campanhas por semana", 1, 7).optional(),
    /** Os 7 dias juntos. */
    horarios: z.array(esquemaHorario, { error: "Horários do desconto em formato inválido." }).length(7, "Mande os 7 dias da semana.").optional(),
  },
  { error: "Regras do Clube em formato inválido." },
);

const esquemaPremio = z.object(
  {
    id: id("Prêmio não encontrado.").optional(),
    nome: texto("o nome do prêmio", 2, 60).optional(),
    descricao: opcional("Descrição do prêmio", 200).optional(),
    pontos: inteiro("Pontos do prêmio", 1, PONTOS_DO_PREMIO_MAXIMO).optional(),
    produtoId: id("Produto não encontrado.").nullable().optional(),
    ativo: z.boolean({ error: "Ativo: sim ou não." }).optional(),
  },
  { error: "Prêmio em formato inválido." },
);

const esquemaPresente = z.object(
  {
    tipo: z.enum(TIPOS_DE_PRESENTE, { error: "Presente desconhecido." }),
    ligado: z.boolean({ error: "Ligado: sim ou não." }).optional(),
    beneficio: z.enum(BENEFICIOS, { error: "Benefício: escolha uma das opções." }).optional(),
    valor: inteiro("Valor do presente", 1, TETO_MAXIMO_CENTAVOS).nullable().optional(),
    produtoId: id("Produto não encontrado.").nullable().optional(),
    diasSemPedir: inteiro("Dias sem pedir", 7, 365).nullable().optional(),
    validadeDias: inteiro("Validade do presente (dias)", 1, 90).optional(),
    mensagem: opcional("Mensagem do presente", 140).optional(),
  },
  { error: "Presente em formato inválido." },
);

const DATA_HORA = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const dataHoraLocal = z.string({ error: "Dia e hora do envio: AAAA-MM-DDTHH:MM." }).refine((v) => {
  const m = DATA_HORA.exec(v);
  if (!m) return false;
  const [a, me, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const t = new Date(Date.UTC(a, me - 1, d, h, mi));
  return a >= 2000 && a <= 2999 && t.getUTCMonth() === me - 1 && t.getUTCDate() === d && h < 24 && mi < 60;
}, "Dia e hora do envio inválidos.");

/** "Começa a valer em" de uma troca das regras (parte 2 da decisão 0072): hora local da loja; vazio = agora. */
const valeAPartirDe = z
  .string({ error: "Começa a valer em: dia e hora (AAAA-MM-DDTHH:MM)." })
  .refine((v) => dataHoraLocal.safeParse(v).success, "Começa a valer em: dia e hora inválidos.")
  .nullable()
  .optional();

/** Os campos das regras que vão para a versão (o limite de campanhas por semana não é do desconto nem dos pontos). */
const CAMPOS_DA_VERSAO = ["ligado", "descontoPb", "todasAsCategorias", "categorias", "tetoDescontoCentavos", "pontosPorReal", "pontosValidadeMeses", "horarios"] as const;

/** Pontos por real acima de 0 sem a validade escolhida (parte 3 da 0072). */
export const PONTOS_SEM_VALIDADE = "Para ligar os pontos, escolha também por quantos meses eles valem.";

/** Troca agendada: pelo menos 5 minutos à frente e no máximo 90 dias (como as campanhas). */
export const TROCA_ANTECEDENCIA_MINUTOS = 5;
export const TROCA_PRAZO_DIAS = 90;

const esquemaCancelarTroca = z
  .object({ versaoId: id("Troca agendada não encontrada."), motivo: texto("o motivo", 3, 200) }, { error: "Cancelamento em formato inválido." })
  .strict();

const esquemaCampanha = z.object(
  {
    id: id("Campanha não encontrada.").optional(),
    unidadeId: id("Unidade não encontrada."),
    titulo: texto("o título da campanha", 2, 50),
    texto: texto("o texto da campanha", 2, 180),
    publico: z.enum(PUBLICOS, { error: "Público: escolha uma das opções." }),
    /** Hora local da unidade. */
    enviarEm: dataHoraLocal,
  },
  { error: "Campanha em formato inválido." },
);

const esquemaCancelar = z.object(
  { id: id("Campanha não encontrada."), motivo: texto("o motivo do cancelamento", 2, 120) },
  { error: "Cancelamento em formato inválido." },
);

/** Envio de campanha: pelo menos 5 minutos à frente e no máximo 90 dias. */
export const CAMPANHA_ANTECEDENCIA_MINUTOS = 5;
export const CAMPANHA_PRAZO_DIAS = 90;

const horaCurta = (v: string | null) => (v ? v.slice(0, 5) : null);

type LinhaDaVersao = {
  ligado: boolean;
  desconto_pb: number;
  todas_as_categorias: boolean;
  categorias: number[];
  teto_desconto_centavos: number | null;
  pontos_por_real: number;
  pontos_validade_meses: number | null;
  horarios: { dia: number; modo: ModoDoHorario; inicio: string | null; fim: string | null }[];
};
const versaoPorId = async (db: Banco, onde: "vigente" | number) =>
  (
    await sql<LinhaDaVersao>`SELECT ligado, desconto_pb, todas_as_categorias, categorias, teto_desconto_centavos, pontos_por_real, pontos_validade_meses, horarios
      FROM clube_regras_versao WHERE id = ${onde === "vigente" ? sql`clube_versao_vigente()` : sql`${onde}`}`.execute(db)
  ).rows[0];

/**
 * As regras que VALEM AGORA (revisão do PR 371, item 4): os campos do desconto, dos pontos e do horário vêm da versão
 * vigente (uma troca agendada não aparece aqui até valer; ela vem à parte, em `agendada`); o limite de campanhas e a hora
 * da última mudança, da linha das regras. Só as categorias ativas no cadastro (uma desativada sai do Clube sozinha).
 */
async function carregarRegras(db: Banco): Promise<RegrasDoClube> {
  const linha = await carregarDaLinha(db);
  const v = await versaoPorId(db, "vigente");
  if (!v) return linha;
  return { ...linha, ...await regrasDaVersao(db, v) };
}

/** Os campos de uma versão como a tela usa (categorias só as ativas no cadastro, em ordem). */
async function regrasDaVersao(db: Banco, v: LinhaDaVersao) {
  const ativas = v.categorias.length
    ? (await sql<{ id: number }>`SELECT id FROM categoria WHERE id = ANY(${v.categorias}::int[]) AND ativo ORDER BY id`.execute(db)).rows.map((c) => c.id)
    : [];
  return {
    ligado: v.ligado,
    descontoPb: v.desconto_pb,
    todasAsCategorias: v.todas_as_categorias,
    categorias: ativas,
    tetoDescontoCentavos: v.teto_desconto_centavos,
    pontosPorReal: v.pontos_por_real,
    pontosValidadeMeses: v.pontos_validade_meses,
    horarios: v.horarios.map((h) => ({ dia: h.dia, modo: h.modo, inicio: h.inicio, fim: h.fim })),
  };
}

/**
 * A linha das regras (a que o salvar escreve) volta ao retrato da versão vigente, antes de aplicar uma mudança: uma troca
 * agendada que começou a valer depois do último salvar entra na linha, e uma mudança parcial (só os pontos, por exemplo)
 * nunca desfaz o que a troca agendada trouxe. Dentro da transação, sob a trava das regras.
 */
async function alinharComAVigente(trx: Banco): Promise<void> {
  const v = await versaoPorId(trx, "vigente");
  if (!v) return;
  await sql`UPDATE clube_regras SET ligado = ${v.ligado}, desconto_pb = ${v.desconto_pb}, todas_as_categorias = ${v.todas_as_categorias},
    teto_desconto_centavos = ${v.teto_desconto_centavos}, pontos_por_real = ${v.pontos_por_real}, pontos_validade_meses = ${v.pontos_validade_meses}
    WHERE id = 1`.execute(trx);
  await sql`UPDATE clube_categoria SET ativo = (categoria_id = ANY(${v.categorias}::int[])) WHERE ativo IS DISTINCT FROM (categoria_id = ANY(${v.categorias}::int[]))`.execute(trx);
  for (const c of v.categorias)
    await sql`INSERT INTO clube_categoria (categoria_id, ativo) VALUES (${c}, true) ON CONFLICT (categoria_id) DO UPDATE SET ativo = true`.execute(trx);
  for (const h of v.horarios)
    await sql`UPDATE clube_horario_desconto SET modo = ${h.modo}, inicio = ${h.modo === "janela" ? h.inicio : null}::time, fim = ${h.modo === "janela" ? h.fim : null}::time
      WHERE dia = ${h.dia}`.execute(trx);
}

/** As regras como estão na linha (o rascunho que o salvar escreve), antes de virar versão. */
async function carregarDaLinha(db: Banco): Promise<RegrasDoClube> {
  const r = await db.selectFrom("clube_regras").selectAll().where("id", "=", 1).executeTakeFirstOrThrow();
  // Só as categorias ativas no cadastro: uma categoria desativada depois sai do Clube sozinha.
  const categorias = await db
    .selectFrom("clube_categoria as cc")
    .innerJoin("categoria as c", "c.id", "cc.categoria_id")
    .select("cc.categoria_id")
    .where("cc.ativo", "=", true)
    .where("c.ativo", "=", true)
    .orderBy("cc.categoria_id")
    .execute();
  const horarios = await db.selectFrom("clube_horario_desconto").selectAll().orderBy("dia").execute();
  return {
    ligado: r.ligado,
    descontoPb: r.desconto_pb,
    todasAsCategorias: r.todas_as_categorias,
    categorias: categorias.map((c) => c.categoria_id),
    tetoDescontoCentavos: r.teto_desconto_centavos,
    pontosPorReal: r.pontos_por_real,
    pontosValidadeMeses: r.pontos_validade_meses,
    campanhasPorSemana: r.campanhas_por_semana,
    horarios: horarios.map((h) => ({ dia: h.dia, modo: h.modo, inicio: horaCurta(h.inicio), fim: horaCurta(h.fim) })),
    atualizadoEm: new Date(r.atualizado_em).toISOString(),
  };
}

/**
 * Grava a versão das regras (o retrato salvo), que vale desde já ou, agendada, a partir de `instante` (parte 2 da 0072).
 * Dentro da transação de quem salvou.
 */
async function gravarVersaoDasRegras(trx: Banco, r: RegrasDoClube, por: number, instante: Date | null = null): Promise<void> {
  await sql`INSERT INTO clube_regras_versao (vale_desde, ligado, desconto_pb, todas_as_categorias, categorias, teto_desconto_centavos, pontos_por_real,
      pontos_validade_meses, horarios, criada_por)
    VALUES (coalesce(${instante}::timestamptz, clock_timestamp()), ${r.ligado}, ${r.descontoPb}, ${r.todasAsCategorias}, ${r.categorias}::int[],
      ${r.tetoDescontoCentavos}, ${r.pontosPorReal}, ${r.pontosValidadeMeses}, ${JSON.stringify(r.horarios)}::jsonb, ${por})`.execute(trx);
}

/** O fuso da loja (o Clube é da empresa: a hora da troca é a do relógio da loja online). */
const fusoDaLoja = async (db: Banco) => (await sql<{ f: string }>`SELECT fuso_horario AS f FROM site_unidade`.execute(db)).rows[0]?.f ?? "America/Sao_Paulo";

/** A troca agendada que ainda não começou a valer (e não foi cancelada), com a hora local da loja. */
async function trocaAgendada(db: Banco): Promise<{ versaoId: number; numero: number; valeDesde: Date; local: string } | null> {
  const fuso = await fusoDaLoja(db);
  const v = (
    await sql<{ id: number; numero: number; vale_desde: Date; local: string }>`
      SELECT v.id, (SELECT count(*)::int FROM clube_regras_versao x WHERE x.id <= v.id) AS numero, v.vale_desde,
        to_char(v.vale_desde AT TIME ZONE ${fuso}, 'DD/MM/YYYY "às" HH24:MI') AS local
      FROM clube_regras_versao v
      WHERE v.vale_desde > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM clube_regras_versao_cancelada c WHERE c.versao_id = v.id)
      ORDER BY v.vale_desde, v.id LIMIT 1`.execute(db)
  ).rows[0];
  return v ? { versaoId: v.id, numero: v.numero, valeDesde: new Date(v.vale_desde), local: v.local } : null;
}

/** O instante de "Começa a valer em" (hora local da loja): existe no relógio, de 5 minutos a 90 dias à frente. */
async function instanteDaTroca(trx: Banco, local: string): Promise<Date> {
  const fuso = await fusoDaLoja(trx);
  const c = (
    await sql<{ instante: Date; volta: string; cedo: boolean; longe: boolean }>`
      WITH x AS (SELECT (${local}::timestamp AT TIME ZONE ${fuso}) AS instante)
      SELECT x.instante, to_char(x.instante AT TIME ZONE ${fuso}, 'YYYY-MM-DD"T"HH24:MI') AS volta,
        x.instante < clock_timestamp() + make_interval(mins => ${TROCA_ANTECEDENCIA_MINUTOS}) AS cedo,
        x.instante > clock_timestamp() + make_interval(days => ${TROCA_PRAZO_DIAS}) AS longe
      FROM x`.execute(trx)
  ).rows[0]!;
  if (c.volta !== local) throw new ErroDeRegra("dados_invalidos", "Esse horário não existe no relógio da loja (troca de horário). Escolha outro.");
  if (c.cedo) throw new ErroDeRegra("dados_invalidos", `Agende com pelo menos ${TROCA_ANTECEDENCIA_MINUTOS} minutos de antecedência (ou deixe vazio para valer agora).`);
  if (c.longe) throw new ErroDeRegra("dados_invalidos", `Agende para no máximo ${TROCA_PRAZO_DIAS} dias à frente.`);
  return new Date(c.instante);
}

/**
 * Cancela a troca agendada antes de ela valer (parte 2 da 0072): grava quem, quando e por quê (só inserção) e devolve à
 * tela as regras que valem agora (a linha das regras volta ao retrato da versão vigente). O passado nunca muda.
 */
export async function cancelarTrocaAgendada(db: Banco, ator: Ator | null, dados: unknown): Promise<RegrasDoClube> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_regras" });
  const d = validar(esquemaCancelarTroca, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('clube_regras'))`.execute(trx);
      await trx.selectFrom("clube_regras").select("id").where("id", "=", 1).forUpdate().executeTakeFirstOrThrow();
      const pendente = await trocaAgendada(trx);
      if (!pendente || pendente.versaoId !== d.versaoId) throw new ErroDeRegra("nao_encontrado", "Essa troca não está agendada (já começou a valer ou foi cancelada).");
      const antes = await carregarRegras(trx);
      await sql`INSERT INTO clube_regras_versao_cancelada (versao_id, por, motivo) VALUES (${d.versaoId}, ${quem.usuarioId}, ${d.motivo})`.execute(trx);
      // A linha das regras volta ao que vale agora (já está, pois o agendar não a muda; fica por garantia).
      await alinharComAVigente(trx);
      const depois = await carregarRegras(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.gerenciar",
        resultado: "permitido",
        alvoTipo: "clube_regras",
        alvoId: 1,
        detalhes: { operacao: "cancelar_troca_agendada", versaoId: d.versaoId, motivo: d.motivo, antes, depois },
        ip: quem.ip,
      });
      return depois;
    });
  } catch (e) {
    traduzirErro(e);
  }
}

/** A versão das regras que vale agora (o número e desde quando) e quantos membros o Clube tem (só o número). */
async function versaoEMembros(db: Banco): Promise<{
  versao: { numero: number; valeDesde: string } | null;
  agendada: { versaoId: number; numero: number; valeDesde: string; regras: AgendadaNoPainel } | null;
  membros: number;
}> {
  const v = (
    await sql<{ numero: number; vale_desde: Date }>`
      SELECT (SELECT count(*)::int FROM clube_regras_versao x WHERE x.id <= v.id) AS numero, v.vale_desde
      FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)
  ).rows[0];
  const a = await trocaAgendada(db);
  // Pela marca do membro sem fim: a gestão não lê o cadastro do Clube (revisão do PR 365, item 5).
  const membros = await membrosDoClube(db);
  return {
    versao: v ? { numero: v.numero, valeDesde: new Date(v.vale_desde).toISOString() } : null,
    agendada: a ? { versaoId: a.versaoId, numero: a.numero, valeDesde: a.valeDesde.toISOString(), regras: await regrasDaVersao(db, (await versaoPorId(db, a.versaoId))!) } : null,
    membros,
  };
}

/** Regras do Clube relidas do banco (para o pedido, na E26; quem chama já conferiu a permissão). */
export async function regrasDoClube(db: Banco): Promise<RegrasDoClube> {
  return carregarRegras(db);
}

async function carregarPremios(db: Banco, ids?: number[]): Promise<Premio[]> {
  let q = db
    .selectFrom("clube_premio")
    .select([
      "id",
      "nome",
      "descricao",
      "pontos",
      "produto_id as produtoId",
      "ativo",
      // A versão que vale agora (parte 4 da 0072): cada gravação é uma versão nova, feita pelo banco.
      sql<number>`coalesce((SELECT max(v.numero) FROM clube_premio_versao v WHERE v.premio_id = clube_premio.id), 0)`.as("versao"),
    ]);
  if (ids) q = q.where("id", "in", ids);
  return q.orderBy("ativo", "desc").orderBy("pontos").orderBy("nome").orderBy("id").execute();
}

async function carregarPresentes(db: Banco): Promise<Presente[]> {
  const linhas = await db.selectFrom("clube_presente").selectAll().execute();
  const ordem = (t: string) => TIPOS_DE_PRESENTE.indexOf(t as (typeof TIPOS_DE_PRESENTE)[number]);
  return linhas
    .sort((a, b) => ordem(a.tipo) - ordem(b.tipo))
    .map((p) => ({
      tipo: p.tipo,
      ligado: p.ligado,
      beneficio: p.beneficio,
      valor: p.valor,
      produtoId: p.produto_id,
      diasSemPedir: p.dias_sem_pedir,
      validadeDias: p.validade_dias,
      mensagem: p.mensagem,
    }));
}

async function carregarCampanhas(db: Banco, ids?: number[]): Promise<Campanha[]> {
  let q = db
    .selectFrom("clube_campanha as c")
    .innerJoin("unidade as u", "u.id", "c.unidade_id")
    .innerJoin("usuario as p", "p.id", "c.criada_por")
    .select([
      "c.id",
      "c.unidade_id as unidadeId",
      "c.titulo",
      "c.texto",
      "c.publico",
      sql<string>`to_char(c.enviar_em AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD"T"HH24:MI')`.as("enviarEm"),
      "c.situacao",
      "p.nome as criadaPor",
      "c.criada_em as criadaEm",
      "c.motivo_cancelamento as motivoCancelamento",
      "c.destinatarios",
    ]);
  if (ids) q = q.where("c.id", "in", ids);
  else
    q = q.where((w) =>
      w.or([w("c.situacao", "=", "agendada"), w("c.enviar_em", ">", sql<Date>`now() - interval '120 days'`)]),
    );
  const linhas = await q.orderBy("c.enviar_em", "desc").orderBy("c.id", "desc").limit(200).execute();
  return linhas.map((c) => ({ ...c, criadaEm: new Date(c.criadaEm).toISOString() }));
}

/** As regras de uma troca agendada, para o painel mostrar ao lado das que valem agora. */
export type AgendadaNoPainel = Pick<RegrasDoClube, "ligado" | "descontoPb" | "todasAsCategorias" | "categorias" | "tetoDescontoCentavos" | "pontosPorReal" | "pontosValidadeMeses" | "horarios">;

export type PainelDoClube = {
  regras: RegrasDoClube;
  premios: Premio[];
  presentes: Presente[];
  campanhas: Campanha[];
  categorias: { id: number; nome: string; ativo: boolean }[];
  produtos: { id: number; nome: string; ativo: boolean }[];
  unidades: { id: number; nome: string }[];
  /** A versão das regras que vale agora (decisão 0072): o número e desde quando. */
  versao: { numero: number; valeDesde: string } | null;
  /** A troca agendada que ainda não vale (parte 2 da 0072), se houver, com as regras dela (separadas das que valem agora). */
  agendada: { versaoId: number; numero: number; valeDesde: string; regras: AgendadaNoPainel } | null;
  /** Quantos membros o Clube tem (só o número, nunca a lista; H25 da 0072). */
  membros: number;
  /** O valor de referência do ponto, os pontos em aberto (só o número) e os preços do delivery para a sugestão (parte 4). */
  pontos: PontosNaGestao;
  /** Os presentes de desconto em produto (parte 6a da 0072), com quantos usos (só o número). */
  presentesDeDesconto: PresenteDeDesconto[];
  /** As chaves do Clube (parte 6b da 0072): a geral das campanhas e a do aviso antes de vencer (travada até o jurídico). */
  chaves: ChavesNaGestao;
  /** O disparo de cada campanha enviada (quem, quando, quantos; só números), pelo id da campanha. */
  disparos: Record<number, DisparoDaCampanha>;
  /** Quem vê pode ligar a chave e enviar (`clube.enviar_campanhas`: sócios e programador). */
  podeEnviarCampanhas: boolean;
  /**
   * Agora na loja, pelo relógio do servidor e no fuso da unidade (o mesmo que o valor cobrado usa, `clube-membro.ts`):
   * dia de 1 (segunda) a 7 (domingo), "HH:MM" e o segundo. A prévia do desconto na gestão parte daqui, nunca do relógio
   * do aparelho. Nulo só sem unidade cadastrada.
   */
  agoraNaLoja: MomentoDaLoja | null;
};

export type MomentoDaLoja = { dia: number; hora: string; segundo: number };

/**
 * Agora na unidade de quem pede (ou na primeira, se a sessão não tem unidade), pelo relógio do servidor. Sessão sem
 * unidade vai como nulo de verdade (`IS NOT DISTINCT FROM ...::int`, como o resto do arquivo), nunca um id de mentira.
 */
async function momentoDaLoja(db: Banco, unidadeId: number | null): Promise<MomentoDaLoja | null> {
  const m = (
    await sql<MomentoDaLoja>`
      SELECT extract(isodow FROM now() AT TIME ZONE u.fuso_horario)::int AS dia, to_char(now() AT TIME ZONE u.fuso_horario, 'HH24:MI') AS hora,
        floor(extract(second FROM now() AT TIME ZONE u.fuso_horario))::int AS segundo
      FROM unidade u ORDER BY (u.id IS NOT DISTINCT FROM ${unidadeId ?? null}::int) DESC, u.id LIMIT 1`.execute(db)
  ).rows[0];
  return m ?? null;
}

/** Tudo o que a tela do Clube mostra. */
export async function verClube(db: Banco, ator: Ator | null): Promise<PainelDoClube> {
  const quem = await exigir(db, ator, "clube.ver", { tipo: "clube" });
  // O dinheiro dos pontos (o valor de referência, o valor em aberto e os preços) só para quem muda o Clube (revisão do
  // PR 385, item 5): o gerente e o administrador, só com `clube.ver`, não recebem (dado financeiro, decisão 0041).
  const financeiro = veDinheiroDoClube(quem.cargoAtivo);
  const [regras, premios, presentes, campanhas, categorias, produtos, unidades, vm, pontos, presentesDeDesconto, chaves, disparos, agoraNaLoja] = await Promise.all([
    carregarRegras(db),
    carregarPremios(db),
    carregarPresentes(db),
    carregarCampanhas(db),
    db.selectFrom("categoria").select(["id", "nome", "ativo"]).orderBy("ativo", "desc").orderBy("ordem").orderBy("nome").execute(),
    db.selectFrom("produto").select(["id", "nome", "ativo"]).orderBy("ativo", "desc").orderBy("nome").orderBy("id").execute(),
    db.selectFrom("unidade").select(["id", "nome"]).orderBy("id").execute(),
    versaoEMembros(db),
    pontosNaGestao(db, financeiro),
    presentesDeDescontoNaGestao(db),
    chavesNaGestao(db),
    disparosDasCampanhas(db),
    momentoDaLoja(db, quem.unidadeId),
  ]);
  return {
    regras,
    premios,
    presentes,
    campanhas,
    categorias,
    produtos,
    unidades,
    ...vm,
    pontos,
    presentesDeDesconto,
    chaves,
    disparos: Object.fromEntries(disparos),
    podeEnviarCampanhas: pode(quem.cargoAtivo, "clube.enviar_campanhas"),
    agoraNaLoja,
  };
}

function traduzirErro(e: unknown): never {
  if (e instanceof ErroDeRegra) throw e;
  const { code, constraint } = e as { code?: string; constraint?: string };
  if (code === "23505")
    throw new ErroDeRegra("conflito", constraint === "clube_premio_nome" ? "Já existe um prêmio ativo com esse nome." : "Já existe um igual.");
  if (code === "23514" || code === "22008" || code === "22007")
    throw new ErroDeRegra("dados_invalidos", "Algum campo está fora do permitido. Confira os campos.");
  if (code === "23503") throw new ErroDeRegra("nao_encontrado", "Algum item escolhido não existe mais.");
  throw e;
}

/**
 * Muda as regras gerais (campo ausente fica como está). Regras: horário em janela com início
 * antes do fim; Clube ligado e só algumas categorias precisa de pelo menos uma categoria ativa.
 */
export async function salvarRegrasDoClube(db: Banco, ator: Ator | null, dados: unknown): Promise<RegrasDoClube> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_regras" });
  const d = validar(esquemaRegras, dados);
  const quando = validar(z.object({ valeAPartirDe }), { valeAPartirDe: (dados as { valeAPartirDe?: unknown } | null)?.valeAPartirDe }).valeAPartirDe ?? null;
  const mexeNaVersao = CAMPOS_DA_VERSAO.some((c) => d[c] !== undefined);
  if (quando && !mexeNaVersao) throw new ErroDeRegra("dados_invalidos", "Só dá para agendar uma troca do desconto, dos pontos ou do horário.");
  // O limite de campanhas não é versão (vale na hora); numa troca agendada ele seria desfeito junto com a linha das regras
  // e a auditoria diria que mudou (revisão do PR 371). Agendada, só os campos da versão; o limite se salva à parte.
  if (quando && d.campanhasPorSemana !== undefined)
    throw new ErroDeRegra("dados_invalidos", "O limite de campanhas não se agenda: salve o limite à parte e agende só a troca do desconto, dos pontos ou do horário.");
  if (d.horarios) {
    const dias = new Set(d.horarios.map((h) => h.dia));
    if (dias.size !== 7) throw new ErroDeRegra("dados_invalidos", "Mande cada dia da semana uma vez.");
    for (const h of d.horarios) {
      if (h.modo !== "janela") continue;
      if (!h.inicio || !h.fim || h.inicio >= h.fim)
        throw new ErroDeRegra("dados_invalidos", "No horário do desconto, o início precisa ser antes do fim.");
    }
  }
  if (d.categorias && new Set(d.categorias).size !== d.categorias.length)
    throw new ErroDeRegra("dados_invalidos", "A mesma categoria veio duas vezes.");
  try {
    return await db.transaction().execute(async (trx) => {
      // A trava das regras do Clube (decisão 0072): o "Pagar" da loja pega a mesma, compartilhada, antes de reler a versão.
      await sql`SELECT pg_advisory_xact_lock(hashtext('clube_regras'))`.execute(trx);
      // Uma troca agendada por vez (parte 2 da 0072): com uma esperando a hora, salvar outra troca é recusado (senão a
      // agendada viria depois e desfaria esta sem ninguém ver). O limite de campanhas não é versão: segue livre.
      let instante: Date | null = null;
      if (mexeNaVersao) {
        const pendente = await trocaAgendada(trx);
        if (pendente)
          throw new ErroDeRegra("conflito", `Já há uma troca agendada para ${pendente.local}. Cancele a troca agendada antes de salvar outra.`);
        if (quando) instante = await instanteDaTroca(trx, quando);
      }
      // FOR UPDATE: quem agenda campanha lê o limite com FOR SHARE e espera esta gravação.
      await trx.selectFrom("clube_regras").select("id").where("id", "=", 1).forUpdate().executeTakeFirstOrThrow();
      const antes = await carregarRegras(trx);
      // A linha parte do que vale agora (revisão do PR 371, item 4). Agendada: a linha é mudada só para montar o retrato da
      // versão e depois volta (ponto de salvamento): o que vale agora não muda até a hora marcada.
      if (mexeNaVersao) await alinharComAVigente(trx);
      if (instante) await sql`SAVEPOINT clube_agendar`.execute(trx);
      const valores = {
        ...(d.ligado === undefined ? {} : { ligado: d.ligado }),
        ...(d.descontoPb === undefined ? {} : { desconto_pb: d.descontoPb }),
        ...(d.todasAsCategorias === undefined ? {} : { todas_as_categorias: d.todasAsCategorias }),
        ...(d.tetoDescontoCentavos === undefined ? {} : { teto_desconto_centavos: d.tetoDescontoCentavos }),
        ...(d.pontosPorReal === undefined ? {} : { pontos_por_real: d.pontosPorReal }),
        ...(d.pontosValidadeMeses === undefined ? {} : { pontos_validade_meses: d.pontosValidadeMeses }),
        ...(d.campanhasPorSemana === undefined ? {} : { campanhas_por_semana: d.campanhasPorSemana }),
      };
      await trx
        .updateTable("clube_regras")
        .set({ ...valores, atualizado_em: sql`now()`, atualizado_por: quem.usuarioId })
        .where("id", "=", 1)
        .execute();

      if (d.categorias) {
        if (d.categorias.length) {
          // Todas as da lista (também as que já estavam): ativas no cadastro. FOR SHARE: a
          // categoria não é desativada no meio desta gravação.
          const ativas = await trx
            .selectFrom("categoria")
            .select("id")
            .where("id", "in", d.categorias)
            .where("ativo", "=", true)
            .forShare()
            .execute();
          if (ativas.length !== d.categorias.length) throw new ErroDeRegra("nao_encontrado", "Categoria não encontrada ou desativada.");
        }
        const marcadas = await trx.selectFrom("clube_categoria").select("categoria_id").where("ativo", "=", true).execute();
        const jaMarcadas = marcadas.map((m) => m.categoria_id);
        const novas = d.categorias.filter((c) => !jaMarcadas.includes(c));
        const saem = jaMarcadas.filter((c) => !d.categorias!.includes(c));
        if (saem.length)
          await trx
            .updateTable("clube_categoria")
            .set({ ativo: false, atualizado_em: sql`now()` })
            .where("categoria_id", "in", saem)
            .execute();
        for (const c of novas)
          await trx
            .insertInto("clube_categoria")
            .values({ categoria_id: c, ativo: true })
            .onConflict((oc) => oc.column("categoria_id").doUpdateSet({ ativo: true, atualizado_em: sql`now()` }))
            .execute();
      }

      if (d.horarios)
        for (const h of d.horarios)
          await trx
            .updateTable("clube_horario_desconto")
            .set({
              modo: h.modo,
              inicio: h.modo === "janela" ? h.inicio! : null,
              fim: h.modo === "janela" ? h.fim! : null,
              atualizado_em: sql`now()`,
            })
            .where("dia", "=", h.dia)
            .execute();

      const depois = await carregarDaLinha(trx);
      // Pontos ligados pedem a validade (parte 3 da 0072, H38): sem ela, nenhum ponto teria data para vencer.
      if (mexeNaVersao && depois.pontosPorReal > 0 && depois.pontosValidadeMeses === null)
        throw new ErroDeRegra("dados_invalidos", PONTOS_SEM_VALIDADE);
      // Só confere quando esta gravação mexe nisso (uma categoria desativada no cadastro não
      // impede mudar outro campo; a tela avisa).
      const mexeuNasCategorias = d.ligado !== undefined || d.todasAsCategorias !== undefined || d.categorias !== undefined;
      if (mexeuNasCategorias && depois.ligado && !depois.todasAsCategorias) {
        const ativas = await trx
          .selectFrom("clube_categoria as cc")
          .innerJoin("categoria as c", "c.id", "cc.categoria_id")
          .select("c.id")
          .where("cc.ativo", "=", true)
          .where("c.ativo", "=", true)
          .execute();
        if (!ativas.length)
          throw new ErroDeRegra("dados_invalidos", "Escolha pelo menos uma categoria que participa, ou marque todas.");
      }
      // Cada troca vale a partir de agora (adendo da 0024; decisão 0072): uma versão nova, só de inserção, com o retrato
      // completo. Os pedidos já feitos guardam a versão que usaram e nunca são recalculados.
      if (instante) await sql`ROLLBACK TO SAVEPOINT clube_agendar`.execute(trx);
      if (mexeNaVersao) await gravarVersaoDasRegras(trx, depois, quem.usuarioId, instante);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.gerenciar",
        resultado: "permitido",
        alvoTipo: "clube_regras",
        alvoId: 1,
        detalhes: { operacao: instante ? "agendar" : "alterar", antes, depois, ...(instante ? { valeDesde: instante.toISOString() } : {}) },
        ip: quem.ip,
      });
      // As regras que valem agora (agendada: as de antes; a troca aparece à parte, no painel).
      return instante ? carregarRegras(trx) : depois;
    });
  } catch (e) {
    traduzirErro(e);
  }
}

async function conferirProduto(trx: Banco, produtoId: number): Promise<void> {
  // FOR SHARE: o produto não é desativado no meio desta gravação.
  const p = await trx.selectFrom("produto").select("id").where("id", "=", produtoId).where("ativo", "=", true).forShare().executeTakeFirst();
  if (!p) throw new ErroDeRegra("nao_encontrado", "Produto não encontrado ou desativado.");
}

/** O prêmio da loja é 1 unidade do produto sem escolha (parte 4 da 0072): combo ou produto que pede tamanho não serve. */
export const PRODUTO_NAO_SERVE_DE_PREMIO = "Este produto pede escolha (tamanho ou combo) e não serve de prêmio: escolha um produto que sai como é.";
async function conferirProdutoDoPremio(trx: Banco, produtoId: number): Promise<void> {
  await conferirProduto(trx, produtoId);
  const r = (await sql<{ preco: string | null; combo: boolean }>`SELECT loja_preco_do_item(p.id, '{}'::jsonb)::text AS preco, p.combo FROM produto p WHERE p.id = ${produtoId}`.execute(trx)).rows[0];
  if (!r || r.combo || r.preco === null || Number(r.preco) <= 0) throw new ErroDeRegra("dados_invalidos", PRODUTO_NAO_SERVE_DE_PREMIO);
}

/**
 * Cria (sem id; nome e pontos obrigatórios) ou altera (com id) um prêmio do catálogo. Cada gravação vira uma versão nova
 * (parte 4 da 0072, pelo banco), com quem gravou; a troca usa a versão que vale no "Pagar" ("preço do dia"). Sob a trava
 * das regras do Clube: uma troca de preço no meio de um "Pagar" espera o pedido terminar.
 */
export async function salvarPremio(db: Banco, ator: Ator | null, dados: unknown): Promise<Premio> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_premio" });
  const d = validar(esquemaPremio, dados);
  if (!d.id && (d.nome === undefined || d.pontos === undefined))
    throw new ErroDeRegra("dados_invalidos", "Informe o nome e os pontos do prêmio.");
  try {
    return await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('clube_regras'))`.execute(trx);
      let antes: Premio | undefined;
      if (d.id) {
        const linha = await trx.selectFrom("clube_premio").select("id").where("id", "=", d.id).forUpdate().executeTakeFirst();
        if (!linha) throw new ErroDeRegra("nao_encontrado", "Prêmio não encontrado.");
        [antes] = await carregarPremios(trx, [d.id]);
      }
      const produtoId = d.produtoId === undefined ? (antes?.produtoId ?? null) : d.produtoId;
      const ativo = d.ativo ?? antes?.ativo ?? true;
      // Ligar a um produto (ou reativar um prêmio ligado) pede um produto ativo.
      if (produtoId !== null && ativo && (produtoId !== antes?.produtoId || !antes?.ativo)) await conferirProdutoDoPremio(trx, produtoId);
      const valores = {
        ...(d.nome === undefined ? {} : { nome: d.nome }),
        ...(d.descricao === undefined ? {} : { descricao: d.descricao }),
        ...(d.pontos === undefined ? {} : { pontos: d.pontos }),
        produto_id: produtoId,
        ativo,
        atualizado_por: quem.usuarioId,
      };
      const premioId = antes
        ? (
            await trx
              .updateTable("clube_premio")
              .set({ ...valores, atualizado_em: sql`now()` })
              .where("id", "=", antes.id)
              .returning("id")
              .executeTakeFirstOrThrow()
          ).id
        : (
            await trx
              .insertInto("clube_premio")
              .values({ ...valores, nome: d.nome!, pontos: d.pontos! })
              .returning("id")
              .executeTakeFirstOrThrow()
          ).id;
      const [depois] = await carregarPremios(trx, [premioId]);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.gerenciar",
        resultado: "permitido",
        alvoTipo: "clube_premio",
        alvoId: premioId,
        detalhes: { operacao: antes ? "alterar" : "criar", antes: antes ?? null, depois },
        ip: quem.ip,
      });
      return depois!;
    });
  } catch (e) {
    traduzirErro(e);
  }
}

/** O presente ligado só em pontos (parte 4 da 0072, H45; o banco também confere). */
export const PRESENTE_SO_EM_PONTOS = "Por enquanto o presente só pode ser em pontos: escolha \"Pontos extras\" para ligar.";
/**
 * H45 (responsável, 23/12/2026): "nunca prêmio em dinheiro, sempre em pontos ou desconto em produtos". Nenhum presente
 * passa a ser em R$ (o banco também recusa, migração 0097); o desconto em produto fica para a parte 6.
 */
export const PRESENTE_SEM_DINHEIRO = "O Clube não dá presente em dinheiro: escolha \"Pontos extras\".";

/**
 * Muda um presente automático (campo ausente fica como está). O benefício decide o que vale:
 * desconto em % (valor em centésimos de %, até 100%), desconto em R$ (centavos), pontos, ou um
 * produto grátis (produto ativo). Só o "sentimos sua falta" tem dias sem pedir.
 */
export async function salvarPresente(db: Banco, ator: Ator | null, dados: unknown): Promise<Presente> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_presente" });
  const d = validar(esquemaPresente, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await trx.selectFrom("clube_presente").select("tipo").where("tipo", "=", d.tipo).forUpdate().executeTakeFirstOrThrow();
      const antes = (await carregarPresentes(trx)).find((p) => p.tipo === d.tipo)!;
      const beneficio = d.beneficio ?? antes.beneficio;
      const trocouBeneficio = beneficio !== antes.beneficio;
      let valor = d.valor === undefined ? (trocouBeneficio ? null : antes.valor) : d.valor;
      let produtoId = d.produtoId === undefined ? (trocouBeneficio ? null : antes.produtoId) : d.produtoId;
      if (beneficio === "desconto_valor" && trocouBeneficio) throw new ErroDeRegra("dados_invalidos", PRESENTE_SEM_DINHEIRO);
      if (beneficio === "produto" && d.valor != null)
        throw new ErroDeRegra("dados_invalidos", "Produto grátis não tem valor: escolha só o produto.");
      if (beneficio !== "produto" && d.produtoId != null)
        throw new ErroDeRegra("dados_invalidos", "Produto só vale no benefício \"Um produto grátis\".");
      if (beneficio === "produto") {
        valor = null;
        if (produtoId === null) throw new ErroDeRegra("dados_invalidos", "Escolha o produto do presente.");
      } else {
        produtoId = null;
        if (valor === null) throw new ErroDeRegra("dados_invalidos", "Informe o valor do presente.");
        if (beneficio === "desconto_percentual" && valor > 10_000)
          throw new ErroDeRegra("dados_invalidos", "Desconto do presente de no máximo 100%.");
        if (beneficio === "pontos" && valor > PONTOS_DO_PREMIO_MAXIMO)
          throw new ErroDeRegra("dados_invalidos", `Pontos do presente de no máximo ${PONTOS_DO_PREMIO_MAXIMO}.`);
      }
      const diasSemPedir =
        d.tipo === "sentimos_falta" ? (d.diasSemPedir === undefined ? antes.diasSemPedir : d.diasSemPedir) : null;
      if (d.tipo === "sentimos_falta" && diasSemPedir === null)
        throw new ErroDeRegra("dados_invalidos", "Informe depois de quantos dias sem pedir o presente vale.");
      if (d.tipo !== "sentimos_falta" && d.diasSemPedir != null)
        throw new ErroDeRegra("dados_invalidos", "Dias sem pedir só vale no presente \"Sentimos sua falta\".");
      const ligado = d.ligado ?? antes.ligado;
      // Parte 4 da 0072 (H45): por enquanto o presente só liga em pontos (o lote entra no extrato e se troca por prêmio).
      if (ligado && beneficio !== "pontos") throw new ErroDeRegra("dados_invalidos", PRESENTE_SO_EM_PONTOS);
      if (produtoId !== null && ligado && (produtoId !== antes.produtoId || !antes.ligado)) await conferirProduto(trx, produtoId);
      await trx
        .updateTable("clube_presente")
        .set({
          ligado,
          beneficio,
          valor,
          produto_id: produtoId,
          dias_sem_pedir: diasSemPedir,
          ...(d.validadeDias === undefined ? {} : { validade_dias: d.validadeDias }),
          ...(d.mensagem === undefined ? {} : { mensagem: d.mensagem }),
          atualizado_em: sql`now()`,
          atualizado_por: quem.usuarioId,
        })
        .where("tipo", "=", d.tipo)
        .execute();
      const depois = (await carregarPresentes(trx)).find((p) => p.tipo === d.tipo)!;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.gerenciar",
        resultado: "permitido",
        alvoTipo: "clube_presente",
        alvoId: d.tipo,
        detalhes: { operacao: "alterar", antes, depois },
        ip: quem.ip,
      });
      return depois;
    });
  } catch (e) {
    traduzirErro(e);
  }
}

/** Trava das campanhas: duas gravações ao mesmo tempo não passam juntas do limite da semana. */
async function travarCampanhas(trx: Banco): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('clube:campanhas'))`.execute(trx);
}

/**
 * Agenda (sem id) ou muda (com id, só se ainda agendada) uma campanha. O dia e a hora vêm na
 * hora local da unidade. Regras, conferidas sob trava: pelo menos 5 minutos à frente e no máximo
 * 90 dias; dentro do horário da casa (unidade aberta); no máximo N campanhas na mesma semana
 * (segunda a domingo, contando agendadas e enviadas), com N das regras do Clube.
 * Nada é enviado aqui: agendar só marca a data prevista. O envio é o "Enviar agora" de um sócio (parte 6b da 0072,
 * `enviarCampanha`, H130), só para quem aceitou ofertas e com a chave geral ligada.
 */
export async function agendarCampanha(db: Banco, ator: Ator | null, dados: unknown): Promise<Campanha> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_campanha" });
  const d = validar(esquemaCampanha, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await travarCampanhas(trx);
      // FOR SHARE: espera quem está mudando o limite por semana.
      const regras = await trx
        .selectFrom("clube_regras")
        .select("campanhas_por_semana")
        .where("id", "=", 1)
        .forShare()
        .executeTakeFirstOrThrow();
      let antes: Campanha | undefined;
      if (d.id) {
        const linha = await trx
          .selectFrom("clube_campanha")
          .select(["id", "situacao"])
          .where("id", "=", d.id)
          .forUpdate()
          .executeTakeFirst();
        if (!linha) throw new ErroDeRegra("nao_encontrado", "Campanha não encontrada.");
        if (linha.situacao !== "agendada")
          throw new ErroDeRegra("conflito", "Só dá para mudar uma campanha que ainda está agendada.");
        [antes] = await carregarCampanhas(trx, [d.id]);
      }
      const unidade = await trx.selectFrom("unidade").select(["id", "fuso_horario"]).where("id", "=", d.unidadeId).executeTakeFirst();
      if (!unidade) throw new ErroDeRegra("nao_encontrado", "Unidade não encontrada.");

      const conferencia = await sql<{ instante: Date; cedo: boolean; longe: boolean; aberta: boolean; naSemana: number }>`
        WITH x AS (SELECT (${d.enviarEm}::timestamp AT TIME ZONE ${unidade.fuso_horario}) AS instante)
        SELECT x.instante,
               x.instante < clock_timestamp() + make_interval(mins => ${CAMPANHA_ANTECEDENCIA_MINUTOS}) AS cedo,
               x.instante > clock_timestamp() + make_interval(days => ${CAMPANHA_PRAZO_DIAS}) AS longe,
               unidade_aberta_em(${unidade.id}, x.instante) AS aberta,
               (SELECT count(*)::int FROM clube_campanha c JOIN unidade cu ON cu.id = c.unidade_id
                 WHERE c.situacao <> 'cancelada'
                   AND c.id IS DISTINCT FROM ${d.id ?? null}::int
                   AND date_trunc('week', c.enviar_em AT TIME ZONE cu.fuso_horario)
                     = date_trunc('week', x.instante AT TIME ZONE ${unidade.fuso_horario})) AS "naSemana"
        FROM x`.execute(trx);
      const c = conferencia.rows[0]!;
      const volta = await sql<{ v: string }>`SELECT to_char(${c.instante}::timestamptz AT TIME ZONE ${unidade.fuso_horario}, 'YYYY-MM-DD"T"HH24:MI') AS v`.execute(trx);
      if (volta.rows[0]!.v !== d.enviarEm)
        throw new ErroDeRegra("dados_invalidos", "Esse horário não existe no relógio da loja (troca de horário). Escolha outro.");
      if (c.cedo)
        throw new ErroDeRegra("dados_invalidos", `Agende com pelo menos ${CAMPANHA_ANTECEDENCIA_MINUTOS} minutos de antecedência.`);
      if (c.longe) throw new ErroDeRegra("dados_invalidos", `Agende para no máximo ${CAMPANHA_PRAZO_DIAS} dias à frente.`);
      if (!c.aberta)
        throw new ErroDeRegra("dados_invalidos", "Esse horário está fora do horário da casa. Campanha só sai com a casa aberta.");
      if (c.naSemana >= regras.campanhas_por_semana)
        throw new ErroDeRegra(
          "conflito",
          `Essa semana já tem ${c.naSemana} campanha${c.naSemana === 1 ? "" : "s"} e o limite é ${regras.campanhas_por_semana} por semana. Escolha outra semana ou mude o limite.`,
        );

      const valores = {
        unidade_id: unidade.id,
        titulo: d.titulo,
        texto: d.texto,
        publico: d.publico,
        enviar_em: c.instante,
      };
      const campanhaId = antes
        ? (
            await trx
              .updateTable("clube_campanha")
              .set({ ...valores, atualizada_em: sql`now()` })
              .where("id", "=", antes.id)
              .returning("id")
              .executeTakeFirstOrThrow()
          ).id
        : (
            await trx
              .insertInto("clube_campanha")
              .values({ ...valores, criada_por: quem.usuarioId })
              .returning("id")
              .executeTakeFirstOrThrow()
          ).id;
      const [depois] = await carregarCampanhas(trx, [campanhaId]);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.gerenciar",
        resultado: "permitido",
        alvoTipo: "clube_campanha",
        alvoId: campanhaId,
        detalhes: { operacao: antes ? "alterar" : "agendar", antes: antes ?? null, depois },
        ip: quem.ip,
      });
      return depois!;
    });
  } catch (e) {
    traduzirErro(e);
  }
}

/** Cancela uma campanha agendada, com motivo (nada se apaga). */
export async function cancelarCampanha(db: Banco, ator: Ator | null, dados: unknown): Promise<Campanha> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_campanha" });
  const d = validar(esquemaCancelar, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await travarCampanhas(trx);
      const linha = await trx.selectFrom("clube_campanha").select(["id", "situacao"]).where("id", "=", d.id).forUpdate().executeTakeFirst();
      if (!linha) throw new ErroDeRegra("nao_encontrado", "Campanha não encontrada.");
      if (linha.situacao !== "agendada") throw new ErroDeRegra("conflito", "Só dá para cancelar uma campanha agendada.");
      const [antes] = await carregarCampanhas(trx, [d.id]);
      await trx
        .updateTable("clube_campanha")
        .set({
          situacao: "cancelada",
          cancelada_por: quem.usuarioId,
          cancelada_em: sql<Date>`now()`,
          motivo_cancelamento: d.motivo,
          atualizada_em: sql`now()`,
        })
        .where("id", "=", d.id)
        .execute();
      const [depois] = await carregarCampanhas(trx, [d.id]);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.gerenciar",
        resultado: "permitido",
        alvoTipo: "clube_campanha",
        alvoId: d.id,
        detalhes: { operacao: "cancelar", antes, depois },
        ip: quem.ip,
      });
      return depois!;
    });
  } catch (e) {
    traduzirErro(e);
  }
}

