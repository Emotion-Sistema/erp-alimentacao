/**
 * Prestação de contas do motoboy (E29 parte 3, decisão 0073; RC-14) e a regra de quanto ele recebe. Regra crítica de
 * DINHEIRO: tudo em centavos inteiros, só de inserção, com quem e quando (RC-17).
 *
 * - A regra (H19, respondida em 24/12/2026: os sócios decidem na gestão): nasce "a definir". Só os sócios (e o programador)
 *   cadastram (`motoboys.regra_pagamento`): valor fixo por entrega, valor por bairro ou diária. Cada salvar é uma versão nova
 *   que vale desde aquele instante.
 * - A prestação (`motoboys.organizar`, a tela Motoboys do caixa): por saída (a saída inteira terminou) ou no fim do turno
 *   (tudo o que o motoboy terminou e ainda não prestou, de qualquer data). O caixa confere e fecha as ENTREGAS (quantas,
 *   quais, entregues e não entregues), SEM ver valores (RC-12: o caixa não vê nem lança dinheiro; revisão do PR 409, M1).
 * - O sistema grava, em cada entrega, a versão da regra que valia no FIM dela (hora do servidor) e o valor por ela (M3); a
 *   diária, com a versão que valia no fim da primeira entrega do dia. Bairro sem valor numa regra por bairro: o fechamento é
 *   recusado com o nome do bairro e os sócios são avisados (M5). Regra "a definir": o valor fica "a definir".
 * - O dinheiro fica com quem tem o financeiro: "A pagar aos motoboys" (`financeiro.ver`) mostra o devido de cada prestação
 *   (totais somados no banco, sem limite; M2); a diferença em dinheiro é um ajuste (`financeiro.gerenciar`), só com
 *   justificativa (ao menos 10 letras), nunca pelo próprio motoboy.
 * - Idempotência: a chave do toque (repetir devolve a mesma prestação, e o mesmo ajuste); uma entrega entra numa prestação só
 *   (chave primária no banco). Dois caixas ao mesmo tempo: o primeiro fecha; o segundo ouve quem fechou.
 * - Ordem única de travas: pedido, saída, entrega; depois a regra (compartilhada; B7); depois a prestação do motoboy.
 * - Não marca Pago de pedido nenhum (o dinheiro com o motoboy é a parte 5).
 * - Horas: só as do servidor (o `em` dos passos, o fim do pedido e o `fechada_em`), nunca a hora vinda do aparelho.
 * - Ninguém confere, fecha nem ajusta a própria prestação (a mesma pessoa pode ter os cargos Motoboy e Caixa): recusado aqui e
 *   no banco.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { NOME_DO_MOTIVO, type MotivoNaoEntregue } from "./entregas-comum";
import {
  ENTREGAS_POR_PRESTACAO,
  FORMATOS_DA_REGRA,
  JUSTIFICATIVA_MAXIMA,
  JUSTIFICATIVA_MINIMA,
  MAXIMO_DA_DIARIA_CENTAVOS,
  MAXIMO_DA_DIFERENCA_CENTAVOS,
  MAXIMO_POR_ENTREGA_CENTAVOS,
  MOTIVO_A_DEFINIR,
  REGRA_A_DEFINIR,
  descreverRegra,
  letrasDe,
  type APagarAosMotoboys,
  type EntregaNaPrestacao,
  type FormatoDaRegra,
  type ModoDaPrestacao,
  type MotoboyParaPrestar,
  type PrestacaoFechada,
  type PrestacaoNoFinanceiro,
  type PreviaDaPrestacao,
  type RegraDoMotoboy,
  type ResultadoDoFechamento,
  type ResultadoNaPrestacao,
  type TelaDaPrestacao,
  type TelaDaRegraDoMotoboy,
} from "./entregas-prestacao-comum";
import { reais } from "./caixa-comum";
import { recebimentosNoCaixa } from "./entregas-na-entrega";
import { ErroDeRegra } from "./erros";
import { primeiroNome } from "./loja-acompanhar-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./entregas-prestacao-comum";

const MAIOR_ID = 2_147_483_647;
/** Até 90 dias no "A pagar aos motoboys"; a lista mostra até 200 prestações (os totais somam todas). */
const DIAS_DO_FINANCEIRO = 90;
const LIMITE_DA_LISTA = 200;
/** Os sócios (e o programador) cadastram a regra: o aviso de bairro sem valor vai para eles. */
const QUEM_CADASTRA_A_REGRA = ["dono", "gerente_geral", "programador"] as const;

async function daUnidade(db: Banco, ator: Ator | null, acao: "motoboys.organizar" | "motoboys.regra_pagamento" | "financeiro.ver" | "financeiro.gerenciar", tipo: string) {
  const quem = await exigir(db, ator, acao, { tipo });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/**
 * O gatilho do banco recusou (migração 0105), a chave única pegou uma corrida, ou o banco desfez a transação por impasse de
 * travas (40P01, que não deve acontecer: a ordem é a mesma em todo caminho): vira um aviso claro, sem detalhe técnico.
 */
async function noBanco<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    const msg = String((e as Error).message);
    if (codigo === "40P01") throw new ErroDeRegra("conflito", "A prestação mudou agora mesmo. Atualize a tela.");
    if (codigo === "23505" && /entrega_prestacao/.test(msg)) throw new ErroDeRegra("conflito", "Estas entregas já entraram numa prestação de contas. Atualize a tela.");
    if (codigo === "23514" && /nao_a_propria/.test(msg)) throw new ErroDeRegra("sem_permissao", "Você não pode conferir nem ajustar a sua própria prestação de contas.");
    if (codigo === "23514" && /entrega_prestacao_falta_bairro/.test(msg)) throw new ErroDeRegra("conflito", "Falta o valor de um bairro na regra dos motoboys: peça a um sócio.");
    if (codigo === "23514" && /entrega_prestacao_ajuste_a_definir/.test(msg)) throw new ErroDeRegra("conflito", "O valor desta prestação está a definir: não há diferença a registrar.");
    if (codigo === "23514" && /entrega_prestacao_ajuste_teto/.test(msg)) throw new ErroDeRegra("dados_invalidos", `A soma das diferenças desta prestação vai até ${reais(MAXIMO_DA_DIFERENCA_CENTAVOS)} para mais ou para menos.`);
    if (codigo === "23514" && /entrega_prestacao_ajuste_negativo/.test(msg)) throw new ErroDeRegra("dados_invalidos", "A diferença deixa o valor devido abaixo de zero.");
    if (codigo === "23514" && /entrega_(prestacao|regra)/.test(msg)) throw new ErroDeRegra("conflito", "A prestação não confere com as entregas e a regra. Atualize a tela.");
    throw e;
  }
}

// ---------------------------------------------------------------- a regra

type LinhaDaRegra = {
  id: number;
  formato: FormatoDaRegra;
  por_entrega_centavos: number | null;
  diaria_centavos: number | null;
  conta_nao_entregue: boolean | null;
  por: string;
  criada_em: Date;
};

async function bairrosDasVersoes(db: Banco, ids: number[]): Promise<Map<number, RegraDoMotoboy["bairros"]>> {
  const saida = new Map<number, RegraDoMotoboy["bairros"]>();
  if (!ids.length) return saida;
  const r = await sql<{ versao_id: number; bairro_id: number; valor_centavos: number; nome: string }>`
    SELECT b.versao_id, b.bairro_id, b.valor_centavos,
      (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = b.bairro_id ORDER BY v.id DESC LIMIT 1) AS nome
    FROM entrega_regra_bairro b WHERE b.versao_id = ANY(${ids}::int[]) ORDER BY nome, b.bairro_id`.execute(db);
  for (const l of r.rows) saida.set(l.versao_id, [...(saida.get(l.versao_id) ?? []), { bairroId: l.bairro_id, nome: l.nome, valorCentavos: l.valor_centavos }]);
  return saida;
}

const daLinha = (l: LinhaDaRegra, bairros: RegraDoMotoboy["bairros"]): RegraDoMotoboy => ({
  versaoId: l.id,
  formato: l.formato,
  porEntregaCentavos: l.por_entrega_centavos,
  diariaCentavos: l.diaria_centavos,
  contaNaoEntregue: l.conta_nao_entregue,
  bairros,
  por: l.por,
  em: l.criada_em.toISOString(),
});

const LER_REGRA = sql`
  SELECT v.id, v.formato, v.por_entrega_centavos, v.diaria_centavos, v.conta_nao_entregue, u.nome AS por, v.criada_em
  FROM entrega_regra_versao v JOIN usuario u ON u.id = v.criada_por`;

/** A regra que vale agora na unidade (sem nenhuma versão: "a definir"). */
export async function regraVigente(db: Banco, unidadeId: number): Promise<RegraDoMotoboy> {
  const l = (await sql<LinhaDaRegra>`${LER_REGRA} WHERE v.unidade_id = ${unidadeId} ORDER BY v.criada_em DESC, v.id DESC LIMIT 1`.execute(db)).rows[0];
  if (!l) return REGRA_A_DEFINIR;
  return daLinha(l, (await bairrosDasVersoes(db, [l.id])).get(l.id) ?? []);
}

async function regraDaVersao(db: Banco, versaoId: number | null): Promise<RegraDoMotoboy> {
  if (versaoId === null) return REGRA_A_DEFINIR;
  const l = (await sql<LinhaDaRegra>`${LER_REGRA} WHERE v.id = ${versaoId}`.execute(db)).rows[0];
  if (!l) return REGRA_A_DEFINIR;
  return daLinha(l, (await bairrosDasVersoes(db, [l.id])).get(l.id) ?? []);
}

async function bairrosDaLoja(db: Banco, unidadeId: number): Promise<TelaDaRegraDoMotoboy["bairros"]> {
  const r = await sql<{ id: number; nome: string; ativo: boolean }>`
    SELECT b.id, v.nome, v.ativo FROM loja_online_bairro b
    JOIN LATERAL (SELECT x.nome, x.ativo FROM loja_online_bairro_versao x WHERE x.bairro_id = b.id ORDER BY x.id DESC LIMIT 1) v ON true
    WHERE b.unidade_id = ${unidadeId} ORDER BY v.nome, b.id`.execute(db);
  return r.rows.map((b) => ({ bairroId: b.id, nome: b.nome, ativo: b.ativo }));
}

async function telaDaRegra(db: Banco, unidadeId: number): Promise<TelaDaRegraDoMotoboy> {
  const linhas = (await sql<LinhaDaRegra>`${LER_REGRA} WHERE v.unidade_id = ${unidadeId} ORDER BY v.criada_em DESC, v.id DESC LIMIT 30`.execute(db)).rows;
  const bairros = await bairrosDasVersoes(db, linhas.map((l) => l.id));
  const historico = linhas.map((l) => {
    const r = daLinha(l, bairros.get(l.id) ?? []);
    return { ...r, descricao: descreverRegra(r) };
  });
  return { vigente: historico[0] ?? REGRA_A_DEFINIR, historico, bairros: await bairrosDaLoja(db, unidadeId) };
}

/** A tela da regra (só os sócios e o programador). */
export async function verRegraDoMotoboy(db: Banco, ator: Ator | null): Promise<TelaDaRegraDoMotoboy> {
  const quem = await daUnidade(db, ator, "motoboys.regra_pagamento", "entrega_regra");
  return telaDaRegra(db, quem.unidadeId);
}

const centavos = (max: number, nome: string) =>
  z.number({ error: `${nome}: valor inválido.` }).int(`${nome}: em centavos, sem vírgula.`).min(1, `${nome}: maior que zero.`).max(max, `${nome}: valor alto demais.`);

const esquemaRegra = z
  .object({
    formato: z.enum(FORMATOS_DA_REGRA, { error: "Escolha o formato." }),
    porEntregaCentavos: centavos(MAXIMO_POR_ENTREGA_CENTAVOS, "Valor por entrega").nullable().optional(),
    diariaCentavos: centavos(MAXIMO_DA_DIARIA_CENTAVOS, "Diária").nullable().optional(),
    contaNaoEntregue: z.boolean({ error: "Diga se a não entregue conta." }).nullable().optional(),
    bairros: z
      .array(z.object({ bairroId: z.number({ error: "Bairro inválido." }).int().positive().max(MAIOR_ID), valorCentavos: centavos(MAXIMO_POR_ENTREGA_CENTAVOS, "Valor do bairro") }).strict(), { error: "Bairros inválidos." })
      .max(200, "No máximo 200 bairros.")
      .refine((l) => new Set(l.map((b) => b.bairroId)).size === l.length, "O mesmo bairro apareceu duas vezes.")
      .optional(),
  })
  .strict()
  .superRefine((d, c) => {
    const falta = (m: string) => c.addIssue({ code: "custom", message: m });
    const temEntrega = d.porEntregaCentavos != null;
    const temDiaria = d.diariaCentavos != null;
    const temConta = d.contaNaoEntregue != null;
    const temBairros = (d.bairros ?? []).length > 0;
    if (d.formato === "a_definir" && (temEntrega || temDiaria || temConta || temBairros)) falta("Com o formato A definir, nenhum valor é gravado.");
    if (d.formato === "por_entrega") {
      if (!temEntrega) falta("Escreva o valor por entrega.");
      if (!temConta) falta("Diga se a tentativa não entregue também conta.");
      if (temDiaria || temBairros) falta("No valor por entrega, só o valor e a não entregue.");
    }
    if (d.formato === "por_bairro") {
      if (!temBairros) falta("Escreva o valor de cada bairro.");
      if (!temConta) falta("Diga se a tentativa não entregue também conta.");
      if (temEntrega || temDiaria) falta("No valor por bairro, só os bairros e a não entregue.");
    }
    if (d.formato === "diaria") {
      if (!temDiaria) falta("Escreva o valor da diária.");
      if (temEntrega || temConta || temBairros) falta("Na diária, só o valor da diária.");
    }
  });

const mesmaRegra = (a: RegraDoMotoboy, b: { formato: FormatoDaRegra; porEntregaCentavos: number | null; diariaCentavos: number | null; contaNaoEntregue: boolean | null; bairros: { bairroId: number; valorCentavos: number }[] }) =>
  a.formato === b.formato &&
  a.porEntregaCentavos === b.porEntregaCentavos &&
  a.diariaCentavos === b.diariaCentavos &&
  a.contaNaoEntregue === b.contaNaoEntregue &&
  JSON.stringify([...a.bairros].map((x) => [x.bairroId, x.valorCentavos]).sort((x, y) => x[0]! - y[0]!)) ===
    JSON.stringify([...b.bairros].map((x) => [x.bairroId, x.valorCentavos]).sort((x, y) => x[0]! - y[0]!));

/**
 * Salvar a regra (só os sócios e o programador): uma versão nova, que vale desde agora. Igual à vigente: nada muda (nenhuma
 * versão nova). Por bairro: todo bairro ativo da área de entrega precisa de valor (senão a entrega dele ficaria "a definir").
 */
export async function salvarRegraDoMotoboy(db: Banco, ator: Ator | null, dados: unknown): Promise<TelaDaRegraDoMotoboy> {
  const quem = await daUnidade(db, ator, "motoboys.regra_pagamento", "entrega_regra");
  const d = validar(esquemaRegra, dados);
  const nova = {
    formato: d.formato,
    porEntregaCentavos: d.porEntregaCentavos ?? null,
    diariaCentavos: d.diariaCentavos ?? null,
    contaNaoEntregue: d.contaNaoEntregue ?? null,
    bairros: d.bairros ?? [],
  };
  return noBanco(() =>
    db.transaction().execute(async (trx) => {
      // A trava da regra da unidade: dois sócios salvando, um depois do outro; e nenhuma prestação fecha no meio (ela pega a
      // mesma trava, compartilhada, depois das entregas; revisão do PR 409, B7).
      await sql`SELECT pg_advisory_xact_lock(hashtext('entrega_regra'), ${quem.unidadeId})`.execute(trx);
      const antes = await regraVigente(trx, quem.unidadeId);
      if (mesmaRegra(antes, nova)) return telaDaRegra(trx, quem.unidadeId);
      if (nova.formato === "por_bairro") {
        const daLoja = await bairrosDaLoja(trx, quem.unidadeId);
        const ids = new Set(daLoja.map((b) => b.bairroId));
        if (nova.bairros.some((b) => !ids.has(b.bairroId))) throw new ErroDeRegra("dados_invalidos", "Um dos bairros não é da área de entrega desta loja.");
        const faltam = daLoja.filter((b) => b.ativo && !nova.bairros.some((x) => x.bairroId === b.bairroId));
        if (faltam.length) throw new ErroDeRegra("dados_invalidos", `Falta o valor ${faltam.length === 1 ? "do bairro" : "dos bairros"} ${faltam.map((b) => b.nome).join(", ")}.`);
      }
      const versaoId = (
        await sql<{ id: number }>`
          INSERT INTO entrega_regra_versao (unidade_id, formato, por_entrega_centavos, diaria_centavos, conta_nao_entregue, criada_por)
          VALUES (${quem.unidadeId}, ${nova.formato}, ${nova.porEntregaCentavos}, ${nova.diariaCentavos}, ${nova.contaNaoEntregue}, ${quem.usuarioId})
          RETURNING id`.execute(trx)
      ).rows[0]!.id;
      for (const b of nova.bairros) await sql`INSERT INTO entrega_regra_bairro (versao_id, bairro_id, valor_centavos) VALUES (${versaoId}, ${b.bairroId}, ${b.valorCentavos})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "motoboys.regra_pagamento",
        resultado: "permitido",
        alvoTipo: "entrega_regra",
        alvoId: versaoId,
        detalhes: { operacao: "salvar", antes: { versaoId: antes.versaoId, descricao: descreverRegra(antes) }, depois: { versaoId, descricao: descreverRegra({ ...nova, bairros: nova.bairros.map((b) => ({ ...b, nome: "" })) }) } },
        ip: quem.ip,
      });
      return telaDaRegra(trx, quem.unidadeId);
    }),
  );
}

// ---------------------------------------------------------------- as entregas para prestar

type LinhaParaPrestar = {
  entrega_id: number;
  saida_id: number;
  saida_em: Date;
  pedido_id: number;
  motoboy_id: number;
  motoboy: string;
  cliente: string | null;
  bairro_id: number | null;
  bairro: string | null;
  motivo: MotivoNaoEntregue | null;
  observacao: string | null;
  /** entregue | nao_entregue | cancelada; nulo: não entra (tirada, cancelada antes do Saí) ou ainda na rua (`na_rua`). */
  resultado: ResultadoNaPrestacao | null;
  na_rua: boolean;
  saiu: Date | null;
  fim: Date | null;
  /** As horas do servidor em texto (com os microssegundos), para gravar exatamente as que o banco confere. */
  saiu_txt: string | null;
  fim_txt: string | null;
  /** A versão da regra que valia no fim desta entrega, o formato dela, o valor por ela e a diária dela. */
  versao: number | null;
  formato: FormatoDaRegra | null;
  valor: number | null;
  diaria: number | null;
  /** O dia da loja do Saí (a diária). */
  dia: string | null;
  antiga: boolean;
};

/**
 * As entregas da unidade (de um motoboy, de uma saída) ainda sem prestação, de qualquer data (nada some com o tempo; revisão do
 * PR 409, M4). O resultado, as horas, a versão da regra e o valor saem das MESMAS funções do banco que o gatilho usa
 * (`entrega_regra_da_entrega`, `entrega_valor_pela_regra`, `entrega_dia_da_loja`): o domínio e o banco não divergem.
 */
async function entregasSemPrestacao(db: Banco, unidadeId: number, filtro: { motoboyId?: number; saidaId?: number } = {}): Promise<LinhaParaPrestar[]> {
  const r = await sql<LinhaParaPrestar>`
    SELECT q.*, r.versao, v.formato, v.diaria_centavos AS diaria,
      CASE WHEN q.resultado IS NOT NULL THEN entrega_valor_pela_regra(r.versao, q.resultado, q.bairro_id) END AS valor
    FROM (
      SELECT e.id AS entrega_id, e.saida_id, s.criada_em AS saida_em, e.pedido_id, s.motoboy_id, s.unidade_id, u.nome AS motoboy, p.nome AS cliente,
        o.bairro_id,
        coalesce((SELECT bv.nome FROM loja_online_bairro_versao bv WHERE bv.bairro_id = o.bairro_id AND bv.em <= o.criado_em ORDER BY bv.id DESC LIMIT 1),
                 (SELECT bv.nome FROM loja_online_bairro_versao bv WHERE bv.bairro_id = o.bairro_id ORDER BY bv.id DESC LIMIT 1)) AS bairro,
        f.motivo, f.observacao,
        CASE WHEN f.tipo IN ('entregue', 'nao_entregue') THEN f.tipo
             WHEN f.tipo IS NULL AND sa.em IS NOT NULL AND pf.situacao = 'cancelado' THEN 'cancelada' END AS resultado,
        (f.tipo IS NULL AND pf.situacao IS DISTINCT FROM 'cancelado') AS na_rua,
        sa.em AS saiu, sa.em::text AS saiu_txt,
        CASE WHEN f.tipo IN ('entregue', 'nao_entregue') THEN f.em WHEN f.tipo IS NULL AND pf.situacao = 'cancelado' THEN pf.em END AS fim,
        (CASE WHEN f.tipo IN ('entregue', 'nao_entregue') THEN f.em WHEN f.tipo IS NULL AND pf.situacao = 'cancelado' THEN pf.em END)::text AS fim_txt,
        entrega_dia_da_loja(s.unidade_id, sa.em)::text AS dia,
        s.criada_em <= now() - interval '30 days' AS antiga
      FROM entrega e
      JOIN entrega_saida s ON s.id = e.saida_id
      JOIN usuario u ON u.id = s.motoboy_id
      JOIN pedido p ON p.id = e.pedido_id
      LEFT JOIN loja_pedido o ON o.pedido_id = e.pedido_id
      LEFT JOIN pedido_fim pf ON pf.pedido_id = e.pedido_id
      LEFT JOIN LATERAL (SELECT x.em FROM entrega_evento x WHERE x.entrega_id = e.id AND x.tipo = 'saiu') sa ON true
      LEFT JOIN LATERAL (SELECT x.tipo, x.em, x.motivo, x.observacao FROM entrega_evento x
                         WHERE x.entrega_id = e.id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada') LIMIT 1) f ON true
      WHERE s.unidade_id = ${unidadeId}
        ${filtro.motoboyId !== undefined ? sql`AND s.motoboy_id = ${filtro.motoboyId}` : sql``}
        ${filtro.saidaId !== undefined ? sql`AND e.saida_id = ${filtro.saidaId}` : sql``}
        AND NOT EXISTS (SELECT 1 FROM entrega_prestacao_item i WHERE i.entrega_id = e.id)
    ) q
    LEFT JOIN LATERAL (SELECT CASE WHEN q.resultado IS NOT NULL THEN entrega_regra_da_entrega(q.unidade_id, q.fim, q.resultado, q.bairro_id) END AS versao) r ON true
    LEFT JOIN entrega_regra_versao v ON v.id = r.versao
    ORDER BY q.saida_id, q.entrega_id`.execute(db);
  return r.rows;
}

const textoDoMotivo = (l: Pick<LinhaParaPrestar, "motivo" | "observacao">) => (l.motivo ? (l.motivo === "outro" && l.observacao ? l.observacao : NOME_DO_MOTIVO[l.motivo]) : null);
const faltaBairroTexto = (nomes: string[]) =>
  `Falta o valor ${nomes.length === 1 ? "do bairro" : "dos bairros"} ${nomes.join(", ")} na regra dos motoboys: peça a um sócio.`;

const faltaReceberTexto = (l: { valorCentavos: number }[]) =>
  `Receba do motoboy o dinheiro dos clientes e marque Pago (ou registre a falta) antes de fechar: ${l.length === 1 ? "1 pedido" : `${l.length} pedidos`}, ${reais(l.reduce((t, r) => t + r.valorCentavos, 0))}.`;

type Calculo = {
  previa: PreviaDaPrestacao;
  itens: LinhaParaPrestar[];
  diarias: { dia: string; versao: number; valor: number }[];
  faltaBairros: { bairroId: number | null; nome: string }[];
};

/** A prévia (e a conta do fechamento): as entregas terminadas, a versão e o valor de cada uma, as diárias e o impedimento. */
async function calcular(db: Banco, unidadeId: number, motoboyId: number, modo: ModoDaPrestacao, saidaId: number | null): Promise<Calculo> {
  const motoboy = (await sql<{ nome: string }>`
    SELECT u.nome FROM usuario u WHERE u.id = ${motoboyId}
      AND EXISTS (SELECT 1 FROM entrega_saida s WHERE s.motoboy_id = u.id AND s.unidade_id = ${unidadeId})`.execute(db)).rows[0];
  if (!motoboy) throw new ErroDeRegra("nao_encontrado", "Motoboy não encontrado.");
  if (modo === "saida") {
    const s = (await sql<{ id: number }>`SELECT id FROM entrega_saida WHERE id = ${saidaId} AND unidade_id = ${unidadeId} AND motoboy_id = ${motoboyId}`.execute(db)).rows[0];
    if (!s) throw new ErroDeRegra("nao_encontrado", "Saída não encontrada.");
  }
  const linhas = await entregasSemPrestacao(db, unidadeId, modo === "saida" ? { motoboyId, saidaId: saidaId! } : { motoboyId });
  const itens = linhas.filter((l) => l.resultado !== null);
  const naRua = linhas.filter((l) => l.resultado === null && l.na_rua).length;
  // Bairro sem valor na regra por bairro que valia no fim da entrega (M5): não fecha.
  const faltaBairros = [...new Map(itens.filter((l) => l.formato === "por_bairro" && l.valor === null).map((l) => [l.bairro_id, { bairroId: l.bairro_id, nome: l.bairro ?? "sem bairro" }])).values()];
  // A diária: um dia (do Saí) com entrega numa versão diária, ainda sem diária paga; a versão da primeira entrega daquele dia
  // entre TODAS as do motoboy (prestadas ou não; a mesma função do banco; 2ª rodada da revisão, Q8).
  const diarias: Calculo["diarias"] = [];
  const dias = [...new Set(itens.filter((l) => l.formato === "diaria").map((l) => l.dia!))].sort();
  if (dias.length) {
    const pagos = new Set(
      (await sql<{ dia: string }>`SELECT dia::text AS dia FROM entrega_prestacao_diaria WHERE unidade_id = ${unidadeId} AND motoboy_id = ${motoboyId} AND dia = ANY(${dias}::date[])`.execute(db)).rows.map((x) => x.dia),
    );
    for (const dia of dias.filter((x) => !pagos.has(x))) {
      const v = (await sql<{ versao: number; valor: number }>`
        SELECT v.id AS versao, v.diaria_centavos AS valor FROM entrega_regra_versao v
        WHERE v.id = entrega_versao_da_diaria(${unidadeId}, ${motoboyId}, ${dia}::date)`.execute(db)).rows[0];
      if (v) diarias.push({ dia, versao: v.versao, valor: v.valor });
    }
  }
  // O dinheiro dos clientes (pagar na entrega, parte 5): os recebimentos das entregas entregues desta prestação.
  const recebimentos = await recebimentosNoCaixa(db, unidadeId, { entregaIds: itens.filter((l) => l.resultado === "entregue").map((l) => l.entrega_id) });
  const semReceber = recebimentos.filter((r) => r.situacao === "a_receber");
  const entregas: EntregaNaPrestacao[] = itens.map((l) => ({
    entregaId: l.entrega_id,
    saidaId: l.saida_id,
    pedidoId: l.pedido_id,
    rotulo: `Entrega: ${primeiroNome(l.cliente) ?? l.pedido_id}`,
    bairro: l.bairro ?? "",
    resultado: l.resultado!,
    motivo: l.resultado === "nao_entregue" ? textoDoMotivo(l) : null,
    saiuEm: l.saiu!.toISOString(),
    fimEm: l.fim!.toISOString(),
  }));
  return {
    itens,
    diarias,
    faltaBairros,
    previa: {
      motoboyId,
      motoboy: motoboy.nome,
      modo,
      saidaId: modo === "saida" ? saidaId : null,
      entregas,
      entregues: entregas.filter((e) => e.resultado === "entregue").length,
      naoEntregues: entregas.filter((e) => e.resultado === "nao_entregue").length,
      canceladas: entregas.filter((e) => e.resultado === "cancelada").length,
      naRua,
      impedimento: faltaBairros.length ? faltaBairroTexto(faltaBairros.map((b) => b.nome)) : semReceber.length ? faltaReceberTexto(semReceber) : null,
      dinheiro: {
        pagarNaEntrega: recebimentos.length > 0,
        aReceberCentavos: recebimentos.filter((r) => r.situacao !== "pago").reduce((t, r) => t + r.valorCentavos, 0),
        recebimentos,
      },
    },
  };
}

/** O aviso aos sócios de bairro sem valor na regra (uma vez por bairro enquanto o aviso valer). */
async function avisarFaltaDeBairro(db: Banco, unidadeId: number, faltam: Calculo["faltaBairros"]) {
  for (const b of faltam) {
    const ja = (await sql`SELECT 1 FROM aviso WHERE unidade_id = ${unidadeId} AND tipo = 'motoboy.regra_sem_bairro' AND expira_em > now()
                           AND dados ->> 'bairroId' = ${String(b.bairroId)}`.execute(db)).rows.length;
    if (ja) continue;
    await criarAlerta(db, {
      unidadeId,
      paraCargos: QUEM_CADASTRA_A_REGRA,
      tipo: "motoboy.regra_sem_bairro",
      prioridade: "urgente",
      texto: `Falta o valor do bairro ${b.nome} na regra dos motoboys (Configurações, Motoboys): a prestação de contas não fecha.`,
      dados: { bairroId: b.bairroId },
      validadeMinutos: 24 * 60,
    });
  }
}

// ---------------------------------------------------------------- a tela do caixa (sem valores)

type LinhaFechada = {
  id: number;
  motoboy_id: number;
  motoboy: string;
  modo: ModoDaPrestacao;
  saida_id: number | null;
  entregas: number;
  entregues: number;
  fechada_por: string;
  fechada_em: Date;
};

const LER_FECHADAS = sql`
  SELECT p.id, p.motoboy_id, m.nome AS motoboy, p.modo, p.saida_id, f.nome AS fechada_por, p.fechada_em,
    (SELECT count(*)::int FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id) AS entregas,
    (SELECT count(*)::int FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id AND i.resultado = 'entregue') AS entregues
  FROM entrega_prestacao p JOIN usuario m ON m.id = p.motoboy_id JOIN usuario f ON f.id = p.fechada_por`;

const daLinhaFechada = (l: LinhaFechada): PrestacaoFechada => ({
  prestacaoId: l.id,
  motoboyId: l.motoboy_id,
  motoboy: l.motoboy,
  modo: l.modo,
  saidaId: l.saida_id,
  entregas: l.entregas,
  entregues: l.entregues,
  fechadaPor: l.fechada_por,
  fechadaEm: l.fechada_em.toISOString(),
});

/** A prestação de contas na tela Motoboys: quem tem entregas para prestar (por saída e no total) e as fechadas nas últimas 24 h. */
export async function verPrestacoes(db: Banco, ator: Ator | null): Promise<TelaDaPrestacao> {
  const quem = await daUnidade(db, ator, "motoboys.organizar", "entrega_prestacao");
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const linhas = await entregasSemPrestacao(db, quem.unidadeId);
  const porMotoboy = new Map<number, MotoboyParaPrestar>();
  for (const l of linhas) {
    if (!l.resultado && !l.na_rua) continue;
    const m = porMotoboy.get(l.motoboy_id) ?? { motoboyId: l.motoboy_id, nome: l.motoboy, paraPrestar: 0, antigas: 0, naRua: 0, saidas: [] };
    porMotoboy.set(l.motoboy_id, m);
    const s = m.saidas.find((x) => x.saidaId === l.saida_id) ?? m.saidas[m.saidas.push({ saidaId: l.saida_id, criadaEm: l.saida_em.toISOString(), paraPrestar: 0, naRua: 0 }) - 1]!;
    if (l.resultado) {
      m.paraPrestar++;
      s.paraPrestar++;
      if (l.antiga) m.antigas++;
    } else {
      m.naRua++;
      s.naRua++;
    }
  }
  const motoboys = [...porMotoboy.values()]
    // A própria prestação não aparece para quem também é motoboy (outra pessoa do caixa confere).
    .filter((m) => m.paraPrestar > 0 && m.motoboyId !== quem.usuarioId)
    // Por saída, só a que terminou inteira (a que ainda tem entrega na rua entra no Fim do turno ou espera ele voltar).
    .map((m) => ({ ...m, saidas: m.saidas.filter((s) => s.paraPrestar > 0 && s.naRua === 0) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR") || a.motoboyId - b.motoboyId);
  const fechadas = (await sql<LinhaFechada>`${LER_FECHADAS} WHERE p.unidade_id = ${quem.unidadeId} AND p.fechada_em > now() - interval '24 hours' ORDER BY p.fechada_em DESC, p.id DESC LIMIT 100`.execute(db)).rows.map(
    daLinhaFechada,
  );
  return { agora: agora.toISOString(), motoboys, fechadas };
}

/** Quem tem os cargos Motoboy e Caixa não confere nem fecha a própria prestação: chame outra pessoa do caixa. */
function naoAPropria(quem: number, motoboyId: number) {
  if (quem === motoboyId) throw new ErroDeRegra("sem_permissao", "Você não pode conferir a sua própria prestação de contas: chame outra pessoa do caixa.");
}

const esquemaPrevia = z
  .object({
    motoboyId: z.number({ error: "Escolha o motoboy." }).int().positive().max(MAIOR_ID),
    modo: z.enum(["saida", "turno"], { error: "Escolha: por saída ou fim do turno." }),
    saidaId: z.number({ error: "Saída inválida." }).int().positive().max(MAIOR_ID).nullable().optional(),
  })
  .strict()
  .superRefine((d, c) => {
    if (d.modo === "saida" && d.saidaId == null) c.addIssue({ code: "custom", message: "Escolha a saída." });
    if (d.modo === "turno" && d.saidaId != null) c.addIssue({ code: "custom", message: "No fim do turno, sem saída." });
  });

/** A prévia da prestação (o caixa confere antes de fechar): as entregas, sem valores. Só leitura. */
export async function previaDaPrestacao(db: Banco, ator: Ator | null, dados: unknown): Promise<PreviaDaPrestacao> {
  const quem = await daUnidade(db, ator, "motoboys.organizar", "entrega_prestacao");
  const d = validar(esquemaPrevia, dados);
  naoAPropria(quem.usuarioId, d.motoboyId);
  const { previa } = await calcular(db, quem.unidadeId, d.motoboyId, d.modo, d.saidaId ?? null);
  if (!previa.entregas.length) throw new ErroDeRegra("conflito", previa.naRua ? `${previa.motoboy} ainda está na rua: nada terminado para prestar.` : "Nada para prestar: estas entregas já foram prestadas.");
  return previa;
}

const esquemaFechar = z
  .object({
    chave: z.uuid({ error: "Toque inválido. Atualize a tela." }),
    motoboyId: z.number({ error: "Escolha o motoboy." }).int().positive().max(MAIOR_ID),
    modo: z.enum(["saida", "turno"], { error: "Escolha: por saída ou fim do turno." }),
    saidaId: z.number({ error: "Saída inválida." }).int().positive().max(MAIOR_ID).nullable().optional(),
    /** As entregas que o caixa conferiu na tela (o servidor confere que são as mesmas). */
    entregaIds: z
      .array(z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID), { error: "Entregas inválidas." })
      .min(1, "Nenhuma entrega para prestar.")
      .max(ENTREGAS_POR_PRESTACAO, `No máximo ${ENTREGAS_POR_PRESTACAO} entregas numa prestação: preste por saída.`)
      .refine((l) => new Set(l).size === l.length, "A mesma entrega apareceu duas vezes."),
  })
  .strict()
  .superRefine((d, c) => {
    if (d.modo === "saida" && d.saidaId == null) c.addIssue({ code: "custom", message: "Escolha a saída." });
    if (d.modo === "turno" && d.saidaId != null) c.addIssue({ code: "custom", message: "No fim do turno, sem saída." });
  });

const horaCurta = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

class FaltaBairro extends Error {
  constructor(readonly faltam: Calculo["faltaBairros"]) {
    super("falta bairro");
  }
}

/**
 * Fechar a prestação (o caixa, depois de conferir as entregas). O sistema grava cada entrega com a versão da regra que valia
 * no fim dela e o valor por ela, e as diárias; o caixa não vê nem escolhe valores. Repetir o mesmo toque (a mesma chave)
 * devolve a mesma prestação. Travas: os pedidos, as saídas e as entregas (nesta ordem, cada grupo pelo id), a regra da
 * unidade (compartilhada) e, por último, a do motoboy.
 */
export async function fecharPrestacao(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDoFechamento> {
  const quem = await daUnidade(db, ator, "motoboys.organizar", "entrega_prestacao");
  const d = validar(esquemaFechar, dados);
  naoAPropria(quem.usuarioId, d.motoboyId);
  const jaFeita = async (trx: Banco): Promise<ResultadoDoFechamento | null> => {
    const p = (await sql<{ id: number; unidade_id: number; motoboy_id: number }>`
      SELECT id, unidade_id, motoboy_id FROM entrega_prestacao WHERE chave = ${d.chave}::uuid`.execute(trx)).rows[0];
    if (!p) return null;
    if (p.unidade_id !== quem.unidadeId || p.motoboy_id !== d.motoboyId) throw new ErroDeRegra("conflito", "Toque inválido. Atualize a tela.");
    return { prestacaoId: p.id, repetida: true };
  };
  try {
    return await noBanco(() =>
      db.transaction().execute(async (trx) => {
        const antes = await jaFeita(trx);
        if (antes) return antes;
        const donos = (await sql<{ id: number; pedido_id: number; saida_id: number }>`
          SELECT e.id, e.pedido_id, e.saida_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id
          WHERE e.id = ANY(${d.entregaIds}::int[]) AND s.unidade_id = ${quem.unidadeId} AND s.motoboy_id = ${d.motoboyId}`.execute(trx)).rows;
        if (donos.length !== d.entregaIds.length) throw new ErroDeRegra("nao_encontrado", "Entrega não encontrada.");
        if (d.modo === "saida" && donos.some((x) => x.saida_id !== d.saidaId)) throw new ErroDeRegra("conflito", "Uma das entregas não é desta saída. Atualize a tela.");
        const pedidos = [...new Set(donos.map((x) => x.pedido_id))];
        const saidas = [...new Set([...donos.map((x) => x.saida_id), ...(d.saidaId ? [d.saidaId] : [])])];
        await sql`SELECT id FROM pedido WHERE id = ANY(${pedidos}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
        await sql`SELECT id FROM entrega_saida WHERE id = ANY(${saidas}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
        await sql`SELECT id FROM entrega WHERE id = ANY(${d.entregaIds}::int[]) ORDER BY id FOR UPDATE`.execute(trx);
        // A regra da unidade (compartilhada: as prestações não se esperam; o sócio que salva espera) e a prestação do motoboy.
        await sql`SELECT pg_advisory_xact_lock_shared(hashtext('entrega_regra'), ${quem.unidadeId})`.execute(trx);
        await sql`SELECT pg_advisory_xact_lock(hashtext('entrega_prestacao'), ${d.motoboyId})`.execute(trx);
        const corrida = await jaFeita(trx);
        if (corrida) return corrida;
        const outra = (await sql<{ fechada_por: string; fechada_em: Date }>`
          SELECT u.nome AS fechada_por, p.fechada_em FROM entrega_prestacao_item i JOIN entrega_prestacao p ON p.id = i.prestacao_id
          JOIN usuario u ON u.id = p.fechada_por WHERE i.entrega_id = ANY(${d.entregaIds}::int[]) ORDER BY p.id LIMIT 1`.execute(trx)).rows[0];
        if (outra) throw new ErroDeRegra("conflito", `Estas entregas já foram prestadas por ${outra.fechada_por} às ${horaCurta(outra.fechada_em)}. Atualize a tela.`);
        const c = await calcular(trx, quem.unidadeId, d.motoboyId, d.modo, d.saidaId ?? null);
        const vistas = [...d.entregaIds].sort((a, b) => a - b).join(",");
        const agora = c.itens.map((e) => e.entrega_id).sort((a, b) => a - b).join(",");
        if (vistas !== agora) throw new ErroDeRegra("conflito", "As entregas mudaram desde que você abriu (outra terminou ou voltou). Confira de novo.");
        if (d.modo === "saida" && c.previa.naRua > 0) throw new ErroDeRegra("conflito", "Esta saída ainda tem entrega na rua: preste contas quando ele voltar.");
        if (c.faltaBairros.length) throw new FaltaBairro(c.faltaBairros);
        // Pagar na entrega (parte 5): o caixa recebe o dinheiro dos clientes (e marca Pago) ou registra a falta antes de fechar.
        const semReceber = c.previa.dinheiro.recebimentos.filter((r) => r.situacao === "a_receber");
        if (semReceber.length) throw new ErroDeRegra("conflito", faltaReceberTexto(semReceber));
        const prestacaoId = (
          await sql<{ id: number }>`
            INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, chave, fechada_por)
            VALUES (${quem.unidadeId}, ${d.motoboyId}, ${d.modo}, ${d.modo === "saida" ? d.saidaId! : null}, ${d.chave}::uuid, ${quem.usuarioId})
            RETURNING id`.execute(trx)
        ).rows[0]!.id;
        for (const e of [...c.itens].sort((a, b) => a.entrega_id - b.entrega_id))
          await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, saiu_em, fim_em, regra_versao_id, valor_centavos)
                    VALUES (${e.entrega_id}, ${prestacaoId}, ${e.resultado}, ${e.bairro_id}, ${e.saiu_txt}::timestamptz, ${e.fim_txt}::timestamptz, ${e.versao}, ${e.valor})`.execute(trx);
        for (const x of c.diarias)
          await sql`INSERT INTO entrega_prestacao_diaria (unidade_id, motoboy_id, dia, prestacao_id, regra_versao_id, valor_centavos)
                    VALUES (${quem.unidadeId}, ${d.motoboyId}, ${x.dia}::date, ${prestacaoId}, ${x.versao}, ${x.valor})`.execute(trx);
        await auditar(trx, {
          usuarioId: quem.usuarioId,
          acao: "motoboys.organizar",
          resultado: "permitido",
          alvoTipo: "entrega_prestacao",
          alvoId: prestacaoId,
          detalhes: { operacao: "fechar_prestacao", motoboyId: d.motoboyId, modo: d.modo, saidaId: d.saidaId ?? null, entregas: c.itens.length, diarias: c.diarias.length },
          ip: quem.ip,
        });
        return { prestacaoId, repetida: false };
      }),
    );
  } catch (e) {
    if (!(e instanceof FaltaBairro)) throw e;
    // Fora da transação desfeita: o aviso aos sócios fica gravado; o caixa ouve o que falta.
    await avisarFaltaDeBairro(db, quem.unidadeId, e.faltam);
    throw new ErroDeRegra("conflito", faltaBairroTexto(e.faltam.map((b) => b.nome)));
  }
}

// ---------------------------------------------------------------- o financeiro

const esquemaPeriodo = z
  .object({
    dias: z.number({ error: "Período inválido." }).int().min(1, "Período inválido.").max(DIAS_DO_FINANCEIRO, `No máximo ${DIAS_DO_FINANCEIRO} dias.`).optional(),
    /** Quantas prestações a lista mostra (até 200; os totais somam todas). */
    limite: z.number({ error: "Limite inválido." }).int().min(1, "Limite inválido.").max(LIMITE_DA_LISTA, `No máximo ${LIMITE_DA_LISTA}.`).optional(),
  })
  .strict();

type LinhaDoFinanceiro = LinhaFechada & {
  conta_id: number | null;
  conta_paga: boolean | null;
  conta_cancelada: boolean | null;
  antes: boolean;
  nao_virou: boolean;
  pela_regra: string | null;
  sem_regra: boolean;
  a_definir: boolean;
  diarias: string;
  ajustes: string;
  versoes: number[];
  posteriores: number;
};

/** Os detalhes de dinheiro de cada prestação (para a lista do financeiro). */
async function noFinanceiro(db: Banco, linhas: LinhaDoFinanceiro[]): Promise<PrestacaoNoFinanceiro[]> {
  const ids = linhas.map((l) => l.id);
  const ajustes = ids.length
    ? (
        await sql<{ prestacao_id: number; diferenca_centavos: number; justificativa: string; por: string; em: Date }>`
          SELECT a.prestacao_id, a.diferenca_centavos, a.justificativa, u.nome AS por, a.em FROM entrega_prestacao_ajuste a JOIN usuario u ON u.id = a.por
          WHERE a.prestacao_id = ANY(${ids}::int[]) ORDER BY a.id`.execute(db)
      ).rows
    : [];
  const versoes = [...new Set(linhas.flatMap((l) => l.versoes ?? []))];
  const descricao = new Map<number, string>();
  for (const v of versoes) descricao.set(v, descreverRegra(await regraDaVersao(db, v)));
  return linhas.map((l) => {
    const aDefinir = l.sem_regra || l.a_definir;
    const ajustesCentavos = Number(l.ajustes);
    const pela = aDefinir ? null : Number(l.pela_regra);
    return {
      ...daLinhaFechada(l),
      regras: (l.versoes ?? []).map((v) => descricao.get(v) ?? "").filter(Boolean),
      pelaRegraCentavos: pela,
      motivoADefinir: !aDefinir ? null : l.sem_regra ? MOTIVO_A_DEFINIR.sem_regra : MOTIVO_A_DEFINIR.a_definir,
      diariasCentavos: Number(l.diarias),
      entregasPorVersaoPosterior: l.posteriores,
      ajustes: ajustes.filter((a) => a.prestacao_id === l.id).map((a) => ({ diferencaCentavos: a.diferenca_centavos, justificativa: a.justificativa, por: a.por, em: a.em.toISOString() })),
      ajustesCentavos,
      devidoCentavos: pela === null ? null : pela + ajustesCentavos,
      conta: l.conta_id === null ? null : { id: l.conta_id, paga: !!l.conta_paga, cancelada: !!l.conta_cancelada },
      antesDoFinanceiro: l.antes,
      naoVirouConta: l.nao_virou,
    };
  });
}

const LER_NO_FINANCEIRO = sql`
  SELECT f.*,
    (SELECT (coalesce(sum(i.valor_centavos), 0) + coalesce((SELECT sum(d.valor_centavos) FROM entrega_prestacao_diaria d WHERE d.prestacao_id = f.id), 0))::text
       FROM entrega_prestacao_item i WHERE i.prestacao_id = f.id) AS pela_regra,
    EXISTS (SELECT 1 FROM entrega_prestacao_item i WHERE i.prestacao_id = f.id AND i.regra_versao_id IS NULL) AS sem_regra,
    EXISTS (SELECT 1 FROM entrega_prestacao_item i WHERE i.prestacao_id = f.id AND i.valor_centavos IS NULL) AS a_definir,
    (SELECT coalesce(sum(d.valor_centavos), 0)::text FROM entrega_prestacao_diaria d WHERE d.prestacao_id = f.id) AS diarias,
    (SELECT coalesce(sum(a.diferenca_centavos), 0)::text FROM entrega_prestacao_ajuste a WHERE a.prestacao_id = f.id) AS ajustes,
    (SELECT coalesce(array_agg(DISTINCT i.regra_versao_id) FILTER (WHERE i.regra_versao_id IS NOT NULL), '{}') FROM entrega_prestacao_item i WHERE i.prestacao_id = f.id) AS versoes,
    (SELECT count(*)::int FROM entrega_prestacao_item i JOIN entrega_prestacao p2 ON p2.id = i.prestacao_id
      WHERE i.prestacao_id = f.id AND i.regra_versao_id IS DISTINCT FROM entrega_regra_vigente_em(p2.unidade_id, i.fim_em)) AS posteriores,
    -- A conta a pagar que vale (a geração mais nova; E30 PR 8): paga (os pagamentos em vigor cobrem a versão que vale) e cancelada.
    cv.conta_id, cv.paga AS conta_paga, cv.cancelada AS conta_cancelada,
    f.fechada_em < (SELECT desde FROM fin_motoboy_inicio) AS antes,
    -- Saiu da fila com o aviso das 3 falhas e sem conta em aberto (revisão do PR 774, 2ª rodada, L3): a tela pede o lançamento à mão.
    (EXISTS (SELECT 1 FROM fin_automatico_aviso fa WHERE fa.origem = 'motoboy_conta' AND fa.alvo = f.id AND fa.tipo = 'falha')
      AND (cv.conta_id IS NULL OR cv.cancelada)) AS nao_virou
  FROM (${LER_FECHADAS}) f
  LEFT JOIN LATERAL (
    SELECT l.conta_id,
      EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = l.conta_id) AS cancelada,
      (SELECT coalesce(sum(b.principal_centavos), 0) FROM fin_conta_pagar_baixa b WHERE b.conta_id = l.conta_id
         AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id))
        >= (SELECT v.valor_centavos FROM fin_conta_pagar_versao v WHERE v.conta_id = l.conta_id ORDER BY v.versao DESC LIMIT 1) AS paga
    FROM fin_conta_pagar_motoboy l WHERE l.prestacao_id = f.id ORDER BY l.geracao DESC LIMIT 1) cv ON true`;

/**
 * O que a casa deve aos motoboys (quem tem financeiro.ver): os totais por motoboy, somados no banco, de TODAS as prestações do
 * período (sem limite; revisão do PR 409, M2), e a lista das mais novas até o limite, com o aviso de corte. As "a definir"
 * aparecem à parte e não entram no total. O pagamento é feito pela conta a pagar de cada prestação (E30 PR 8): cada prestação
 * diz se já virou conta e se já foi paga; só a "a definir" e as de antes do financeiro ficam sem conta.
 */
export async function aPagarAosMotoboys(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<APagarAosMotoboys> {
  const quem = await daUnidade(db, ator, "financeiro.ver", "entrega_prestacao");
  const d = validar(esquemaPeriodo, dados ?? {});
  const dias = d.dias ?? 30;
  const limite = d.limite ?? LIMITE_DA_LISTA;
  const periodo = (await sql<{ de: Date; ate: Date }>`SELECT now() - make_interval(days => ${dias}) AS de, now() AS ate`.execute(db)).rows[0]!;
  const totais = (
    await sql<{ motoboy_id: number; nome: string; prestacoes: number; a_definir: number; com_ajuste: number; devido: string }>`
      WITH p AS (SELECT id, motoboy_id FROM entrega_prestacao WHERE unidade_id = ${quem.unidadeId} AND fechada_em > ${periodo.de}),
      it AS (SELECT i.prestacao_id, sum(i.valor_centavos) AS s, bool_or(i.valor_centavos IS NULL) AS indef
             FROM entrega_prestacao_item i JOIN p ON p.id = i.prestacao_id GROUP BY 1),
      di AS (SELECT x.prestacao_id, sum(x.valor_centavos) AS s FROM entrega_prestacao_diaria x JOIN p ON p.id = x.prestacao_id GROUP BY 1),
      aj AS (SELECT a.prestacao_id, sum(a.diferenca_centavos) AS s, count(*) AS n FROM entrega_prestacao_ajuste a JOIN p ON p.id = a.prestacao_id GROUP BY 1)
      SELECT p.motoboy_id, u.nome, count(*)::int AS prestacoes, (count(*) FILTER (WHERE it.indef))::int AS a_definir,
        (count(*) FILTER (WHERE aj.n > 0))::int AS com_ajuste,
        coalesce(sum(coalesce(it.s, 0) + coalesce(di.s, 0) + coalesce(aj.s, 0)) FILTER (WHERE NOT it.indef), 0)::text AS devido
      FROM p JOIN it ON it.prestacao_id = p.id LEFT JOIN di ON di.prestacao_id = p.id LEFT JOIN aj ON aj.prestacao_id = p.id
      JOIN usuario u ON u.id = p.motoboy_id
      GROUP BY p.motoboy_id, u.nome ORDER BY u.nome, p.motoboy_id`.execute(db)
  ).rows;
  const linhas = (
    await sql<LinhaDoFinanceiro>`
      SELECT * FROM (${LER_NO_FINANCEIRO}) q WHERE q.id IN (SELECT id FROM entrega_prestacao WHERE unidade_id = ${quem.unidadeId} AND fechada_em > ${periodo.de})
      ORDER BY q.fechada_em DESC, q.id DESC LIMIT ${limite + 1}`.execute(db)
  ).rows;
  const motoboys = totais.map((t) => ({ motoboyId: t.motoboy_id, nome: t.nome, devidoCentavos: Number(t.devido), prestacoes: t.prestacoes, aDefinir: t.a_definir, comAjuste: t.com_ajuste }));
  return {
    de: periodo.de.toISOString(),
    ate: periodo.ate.toISOString(),
    totalCentavos: motoboys.reduce((s, m) => s + m.devidoCentavos, 0),
    prestacoes: motoboys.reduce((s, m) => s + m.prestacoes, 0),
    aDefinir: motoboys.reduce((s, m) => s + m.aDefinir, 0),
    motoboys,
    lista: await noFinanceiro(db, linhas.slice(0, limite)),
    cortada: linhas.length > limite,
    limite,
    podeAjustar: pode(quem.cargoAtivo, "financeiro.gerenciar"),
  };
}

const esquemaAjuste = z
  .object({
    chave: z.uuid({ error: "Toque inválido. Atualize a tela." }),
    prestacaoId: z.number({ error: "Prestação inválida." }).int().positive().max(MAIOR_ID),
    diferencaCentavos: z
      .number({ error: "Diferença inválida." })
      .int("A diferença em centavos, sem vírgula.")
      .refine((v) => v !== 0, "Digite a diferença (a mais ou a menos).")
      .refine((v) => Math.abs(v) <= MAXIMO_DA_DIFERENCA_CENTAVOS, `A diferença vai até ${reais(MAXIMO_DA_DIFERENCA_CENTAVOS)} para mais ou para menos.`),
    justificativa: z
      .string({ error: "Escreva a justificativa." })
      .trim()
      .max(JUSTIFICATIVA_MAXIMA, `A justificativa tem no máximo ${JUSTIFICATIVA_MAXIMA} letras.`)
      .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.")
      .refine((t) => letrasDe(t) >= JUSTIFICATIVA_MINIMA, `A justificativa precisa de ao menos ${JUSTIFICATIVA_MINIMA} letras (espaços, números e sinais não contam).`),
  })
  .strict();

/**
 * Registrar a diferença em dinheiro de uma prestação (quem cuida do financeiro: `financeiro.gerenciar`). Só de inserção: cada
 * ajuste é um movimento novo, com a justificativa, quem e quando; o devido nunca fica abaixo de zero; o próprio motoboy não
 * ajusta a dele; "a definir" não tem diferença. Repetir o toque (a mesma chave) não grava outro.
 */
export async function registrarAjusteDaPrestacao(db: Banco, ator: Ator | null, dados: unknown): Promise<PrestacaoNoFinanceiro> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar", "entrega_prestacao");
  const d = validar(esquemaAjuste, dados);
  return noBanco(() =>
    db.transaction().execute(async (trx) => {
      const p = (await sql<{ id: number; motoboy_id: number }>`
        SELECT id, motoboy_id FROM entrega_prestacao WHERE id = ${d.prestacaoId} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!p) throw new ErroDeRegra("nao_encontrado", "Prestação não encontrada.");
      if (p.motoboy_id === quem.usuarioId) throw new ErroDeRegra("sem_permissao", "Você não pode ajustar a sua própria prestação de contas.");
      const repetido = (await sql<{ prestacao_id: number }>`SELECT prestacao_id FROM entrega_prestacao_ajuste WHERE chave = ${d.chave}::uuid`.execute(trx)).rows[0];
      if (repetido && repetido.prestacao_id !== p.id) throw new ErroDeRegra("conflito", "Toque inválido. Atualize a tela.");
      if (!repetido) {
        // O teto vale para a SOMA das diferenças da prestação (2ª rodada da revisão), não para cada uma.
        const soma = Number((await sql<{ s: string }>`SELECT coalesce(sum(diferenca_centavos), 0)::text AS s FROM entrega_prestacao_ajuste WHERE prestacao_id = ${p.id}`.execute(trx)).rows[0]!.s);
        if (Math.abs(soma + d.diferencaCentavos) > MAXIMO_DA_DIFERENCA_CENTAVOS)
          throw new ErroDeRegra("dados_invalidos", `A soma das diferenças desta prestação vai até ${reais(MAXIMO_DA_DIFERENCA_CENTAVOS)} para mais ou para menos (já há ${reais(soma)}).`);
        const id = (
          await sql<{ id: number }>`
            INSERT INTO entrega_prestacao_ajuste (prestacao_id, diferenca_centavos, justificativa, chave, por)
            VALUES (${p.id}, ${d.diferencaCentavos}, ${d.justificativa}, ${d.chave}::uuid, ${quem.usuarioId}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await auditar(trx, {
          usuarioId: quem.usuarioId,
          acao: "financeiro.gerenciar",
          resultado: "permitido",
          alvoTipo: "entrega_prestacao",
          alvoId: p.id,
          detalhes: { operacao: "ajuste_da_prestacao", ajusteId: id, diferencaCentavos: d.diferencaCentavos },
          ip: quem.ip,
        });
      }
      const linha = (await sql<LinhaDoFinanceiro>`SELECT * FROM (${LER_NO_FINANCEIRO}) q WHERE q.id = ${p.id}`.execute(trx)).rows[0]!;
      return (await noFinanceiro(trx, [linha]))[0]!;
    }),
  );
}
