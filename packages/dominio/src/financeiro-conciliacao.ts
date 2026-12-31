/**
 * A conciliação do extrato (E30 PR 14; RC-15; decisão 0079, adendo do PR 14; H8 e H21 do plano; migração 0239).
 *
 * - Ver: as linhas do extrato de uma conta num período (só as que valem: `fin_extrato_linha_valida`), os pagamentos de contas a
 *   pagar que saíram dela, os valores a receber do cartão e do vale, as sugestões de par (valor exato e dia perto, H8), as
 *   divergências (sem par no extrato, sem par no sistema, valor diferente) e as conciliações (as desfeitas também: nada se apaga).
 * - Conciliar: a pessoa confirma um par (a linha e um ou mais pagamentos; a linha e um ou mais valores a receber; a linha como
 *   depósito do cofre; a linha e a outra ponta de uma transferência). Ou "confirmar os exatos": os pares com valor E dia iguais,
 *   de uma vez. Nada concilia sozinho. A conciliação aponta para o ID da linha (não para a chave).
 * - Desfazer: um registro novo, com motivo (H21). A linha e os itens ficam livres de novo.
 * - Uma linha, um pagamento ou um valor a receber nunca está em duas conciliações em vigor: conciliar, desfazer, importar e estornar
 *   uma importação pegam a MESMA trava do extrato da loja (0232) e entram um depois do outro. Estornar a importação com linha
 *   conciliada, ou o pagamento conciliado, é recusado: desfaça a conciliação antes (o banco confere de novo).
 *
 * Permissões (H26 do plano, sem ação nova): ver com `financeiro.ver`; conciliar, confirmar os exatos e desfazer com
 * `financeiro.gerenciar` (sócios, administrador, financeiro e programador). Caixa, gerente que não é sócio e supervisor não veem
 * nada (decisão 0041). Auditoria com o alvo `fin_conciliacao` (regra `fin_` da 0079). Nada roda no worker.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import {
  LIMITES_DA_CONCILIACAO,
  TIPOS_DE_CONCILIACAO,
  diasCorridosEntre,
  diasUteisEntre,
  sugerirPares,
  type ConciliacaoResumida,
  type DivergenciasDaConciliacao,
  type LinhaDeOutraConta,
  type LinhaParaConciliar,
  type PagamentoParaConciliar,
  type RecebivelParaConciliar,
  type VisaoDaConciliacao,
} from "./financeiro-conciliacao-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./financeiro-conciliacao-comum";

const MAIOR_ID = 2_147_483_647;
const MAIOR_ID_LONGO = Number.MAX_SAFE_INTEGER;
const ALVO = "fin_conciliacao";
/** Os dias a mais, antes e depois do período, onde a sugestão procura o par (3 dias úteis cabem em 7 corridos). */
const MARGEM_DIAS = 7;
const L = LIMITES_DA_CONCILIACAO;

async function daUnidade(db: Banco, ator: Ator | null, acao: "financeiro.ver" | "financeiro.gerenciar") {
  const quem = await exigir(db, ator, acao, { tipo: ALVO });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** Chave do banco que vira mensagem para a pessoa; o resto sobe como está. */
function traduzir(e: unknown): never {
  const erro = e as { code?: string; message?: string; constraint?: string };
  if (e instanceof ErroDeRegra) throw e;
  if (erro.code === "23505" && erro.constraint === "fin_conciliacao_desfeita_pkey") throw new ErroDeRegra("conflito", "Esta conciliação já foi desfeita.");
  if (erro.code === "23505") throw new ErroDeRegra("conflito", "Algum item já está conciliado. Atualize a tela.");
  if (erro.code === "23514" && erro.message && !erro.constraint) throw new ErroDeRegra("dados_invalidos", erro.message);
  if (erro.code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum valor está fora do permitido. Confira os campos.");
  if (erro.code === "23503") throw new ErroDeRegra("dados_invalidos", "Linha, pagamento ou valor a receber não encontrados.");
  throw e;
}

const reais = (centavos: number) => {
  const sinal = centavos < 0 ? "-" : "";
  const a = Math.abs(centavos);
  return `${sinal}R$ ${Math.floor(a / 100).toLocaleString("pt-BR")},${String(a % 100).padStart(2, "0")}`;
};

/** Sem metade de caractere (uma metade de emoji sozinha): o banco não aceita e daria erro interno. */
const bemFormado = (v: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v);
const texto = (oQue: string, min: number, max: number) =>
  z
    .string({ error: `${oQue} inválido.` })
    .trim()
    .min(min, `${oQue}: pelo menos ${min} letras.`)
    .max(max, `${oQue}: no máximo ${max} letras.`)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), `${oQue} com caractere inválido.`)
    .refine(bemFormado, `${oQue} com caractere quebrado. Apague e digite de novo.`);
const idLongo = (oQue: string) => z.number({ error: `${oQue} inválido.` }).int(`${oQue} inválido.`).min(1, `${oQue} inválido.`).max(MAIOR_ID_LONGO, `${oQue} inválido.`);
const ids = (oQue: string) =>
  z
    .array(idLongo(oQue), { error: `${oQue} inválidos.` })
    .max(L.itensMaximo, `No máximo ${L.itensMaximo} itens numa conciliação.`)
    .refine((v) => new Set(v).size === v.length, `${oQue}: o mesmo item duas vezes.`);

const esquemaPar = z
  .object({
    linhaId: idLongo("Linha do extrato"),
    tipo: z.enum(TIPOS_DE_CONCILIACAO, { error: "Tipo de conciliação inválido." }),
    baixaIds: ids("Pagamentos").optional(),
    recebivelIds: ids("Valores a receber").optional(),
    parLinhaId: idLongo("Linha da outra conta").nullable().optional(),
  })
  .strict();
const esquemaConciliar = esquemaPar.extend({ observacao: texto("Observação", L.observacaoMinima, L.observacaoMaxima).nullable().optional() }).strict();
const esquemaExatos = z
  .object({
    pares: z
      .array(esquemaPar, { error: "Pares inválidos." })
      .min(1, "Escolha pelo menos um par.")
      .max(L.exatosPorVez, `No máximo ${L.exatosPorVez} pares de uma vez.`),
  })
  .strict();
const esquemaDesfazer = z.object({ conciliacaoId: idLongo("Conciliação"), motivo: texto("Motivo", 3, 300) }).strict();

type Par = z.infer<typeof esquemaPar> & { observacao?: string | null };

// ---------------------------------------------------------------- ler as conciliações

async function lerConciliacoes(db: Banco, unidadeId: number, idsDelas: number[]): Promise<ConciliacaoResumida[]> {
  if (!idsDelas.length) return [];
  const linhas = (
    await sql<Omit<ConciliacaoResumida, "valorExtratoCentavos" | "valorSistemaCentavos" | "diferencaCentavos"> & { ve: string; vs: string; dif: string }>`
      SELECT c.id::int AS id, c.tipo, c.origem, c.valor_extrato_centavos::text AS ve, c.valor_sistema_centavos::text AS vs, c.diferenca_centavos::text AS dif,
        c.observacao, u.nome AS por, to_char(c.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em,
        (SELECT json_agg(json_build_object('id', l.id, 'contaId', l.conta_id, 'conta', k.nome, 'dia', to_char(l.dia, 'YYYY-MM-DD'), 'valorCentavos', l.valor_centavos,
            'descricao', l.descricao, 'papel', cl.papel) ORDER BY cl.papel)
           FROM fin_conciliacao_linha cl JOIN fin_extrato_linha l ON l.id = cl.linha_id JOIN fin_conta k ON k.id = l.conta_id WHERE cl.conciliacao_id = c.id) AS linhas,
        (SELECT coalesce(json_agg(json_build_object('baixaId', i.baixa_id, 'recebivelId', i.recebivel_id, 'previstoVersao', i.previsto_versao, 'valorCentavos', i.valor_centavos) ORDER BY i.id), '[]')
           FROM fin_conciliacao_item i WHERE i.conciliacao_id = c.id) AS itens,
        (SELECT json_build_object('motivo', d.motivo, 'por', ud.nome, 'em', to_char(d.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
           FROM fin_conciliacao_desfeita d JOIN usuario ud ON ud.id = d.por WHERE d.conciliacao_id = c.id) AS desfeita
      FROM fin_conciliacao c JOIN usuario u ON u.id = c.por
      WHERE c.unidade_id = ${unidadeId} AND c.id = ANY(${idsDelas}::bigint[]) ORDER BY c.id`.execute(db)
  ).rows;
  return linhas.map(({ ve, vs, dif, ...c }) => ({ ...c, valorExtratoCentavos: Number(ve), valorSistemaCentavos: Number(vs), diferencaCentavos: Number(dif) }));
}

// ---------------------------------------------------------------- conferir um par (sob a trava)

type Preparado =
  | { repetida: number }
  | {
      repetida: null;
      par: Par;
      linha: { id: number; contaId: number; dia: string; valorCentavos: number };
      valorSistema: number;
      /** Os dias do lado do sistema (o pagamento, a data prevista, a outra ponta). */
      dias: string[];
      /** Algum valor a receber sem taxa cadastrada (nunca "exato"). */
      semTaxa: boolean;
    };

/**
 * Confere um par com a trava do extrato da loja já pega (na transação): a linha vale e é da loja; o que vai com ela existe, é da
 * loja, está livre (nenhuma conciliação em vigor) e combina com o tipo. O mesmo par, já conciliado, é `repetida` (o clique
 * repetido não grava outro). O banco confere tudo de novo.
 */
async function prepararPar(trx: Banco, unidadeId: number, par: Par): Promise<Preparado> {
  const baixaIds = par.baixaIds ?? [];
  const recebivelIds = par.recebivelIds ?? [];
  const parLinhaId = par.parLinhaId ?? null;
  if (par.tipo === "baixa" ? !baixaIds.length || recebivelIds.length || parLinhaId : par.tipo === "recebivel" ? !recebivelIds.length || baixaIds.length || parLinhaId : par.tipo === "transferencia" ? !parLinhaId || baixaIds.length || recebivelIds.length : baixaIds.length || recebivelIds.length || parLinhaId)
    throw new ErroDeRegra(
      "dados_invalidos",
      par.tipo === "baixa"
        ? "Escolha os pagamentos (e só eles) desta linha."
        : par.tipo === "recebivel"
          ? "Escolha os valores a receber (e só eles) desta linha."
          : par.tipo === "transferencia"
            ? "Escolha a linha da outra conta (e só ela)."
            : "O depósito do cofre vai sem pagamento, valor a receber nem outra linha.",
    );
  const linhaDeTexto = async (id: number) =>
    (
      await sql<{ id: number; conta_id: number; dia: string; valor: string; conciliacao: number | null }>`
        SELECT l.id::int AS id, l.conta_id, to_char(l.dia, 'YYYY-MM-DD') AS dia, l.valor_centavos::text AS valor,
          (SELECT cl.conciliacao_id::int FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = l.id) AS conciliacao
        FROM fin_extrato_linha_valida l JOIN fin_conta k ON k.id = l.conta_id WHERE l.id = ${id} AND k.unidade_id = ${unidadeId}`.execute(trx)
    ).rows[0];
  const l = await linhaDeTexto(par.linhaId);
  if (!l) throw new ErroDeRegra("nao_encontrado", "Linha do extrato não encontrada (ou a importação dela foi estornada).");
  if (l.conciliacao !== null) {
    const [ja] = await lerConciliacoes(trx, unidadeId, [l.conciliacao]);
    const mesmos = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === [...b].sort((x, y) => x - y)[i]);
    if (
      ja &&
      ja.tipo === par.tipo &&
      ja.linhas.find((x) => x.papel === "extrato")?.id === par.linhaId &&
      (ja.linhas.find((x) => x.papel === "par")?.id ?? null) === parLinhaId &&
      mesmos(ja.itens.flatMap((i) => (i.baixaId ? [i.baixaId] : [])), baixaIds) &&
      mesmos(ja.itens.flatMap((i) => (i.recebivelId ? [i.recebivelId] : [])), recebivelIds)
    )
      return { repetida: ja.id };
    throw new ErroDeRegra("conflito", "A linha do extrato já está conciliada: desfaça a conciliação dela antes.");
  }
  const linha = { id: l.id, contaId: l.conta_id, dia: l.dia, valorCentavos: Number(l.valor) };
  let valorSistema: number;
  const dias: string[] = [];
  let semTaxa = false;
  if (par.tipo === "baixa") {
    // A conta a pagar travada (como o estorno do pagamento): o estorno ao mesmo tempo entra antes ou depois, nunca no meio.
    await sql`SELECT 1 FROM fin_conta_pagar WHERE unidade_id = ${unidadeId} AND id IN (SELECT conta_id FROM fin_conta_pagar_baixa WHERE id = ANY(${baixaIds}::bigint[])) ORDER BY id FOR SHARE`.execute(trx);
    const b = (
      await sql<{ id: number; conta_financeira_id: number; dia: string; total: string; estornada: boolean; conciliada: boolean }>`
        SELECT b.id::int AS id, b.conta_financeira_id, to_char(b.dia, 'YYYY-MM-DD') AS dia,
          (b.principal_centavos + b.juros_centavos + b.multa_centavos - b.desconto_centavos)::text AS total,
          EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id) AS estornada,
          EXISTS (SELECT 1 FROM fin_conciliacao_item i JOIN fin_conciliacao_vigente v ON v.id = i.conciliacao_id WHERE i.baixa_id = b.id) AS conciliada
        FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar c ON c.id = b.conta_id
        WHERE b.id = ANY(${baixaIds}::bigint[]) AND c.unidade_id = ${unidadeId}`.execute(trx)
    ).rows;
    if (b.length !== baixaIds.length) throw new ErroDeRegra("nao_encontrado", "Pagamento não encontrado.");
    if (b.some((x) => x.estornada)) throw new ErroDeRegra("conflito", "O pagamento foi estornado: não se concilia. Atualize a tela.");
    if (b.some((x) => x.conciliada)) throw new ErroDeRegra("conflito", "O pagamento já está conciliado: desfaça a conciliação dele antes.");
    if (b.some((x) => x.conta_financeira_id !== linha.contaId)) throw new ErroDeRegra("dados_invalidos", "O pagamento saiu de outra conta: concilie com o extrato da conta de onde ele saiu.");
    valorSistema = -b.reduce((a, x) => a + Number(x.total), 0);
    dias.push(...b.map((x) => x.dia));
  } else if (par.tipo === "recebivel") {
    const r = (
      await sql<{ id: number; bruto: string; liquido: string | null; data: string | null; conciliado: boolean }>`
        SELECT r.id::int AS id, r.bruto_centavos::text AS bruto, a.liquido_centavos::text AS liquido, to_char(a.data_prevista, 'YYYY-MM-DD') AS data,
          EXISTS (SELECT 1 FROM fin_conciliacao_item i JOIN fin_conciliacao_vigente v ON v.id = i.conciliacao_id WHERE i.recebivel_id = r.id) AS conciliado
        FROM fin_recebivel r CROSS JOIN LATERAL (SELECT x.liquido_centavos, x.data_prevista FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
        WHERE r.id = ANY(${recebivelIds}::bigint[]) AND r.unidade_id = ${unidadeId}`.execute(trx)
    ).rows;
    if (r.length !== recebivelIds.length) throw new ErroDeRegra("nao_encontrado", "Valor a receber não encontrado.");
    if (r.some((x) => x.conciliado)) throw new ErroDeRegra("conflito", "O valor a receber já está conciliado: desfaça a conciliação dele antes.");
    valorSistema = r.reduce((a, x) => a + Number(x.liquido ?? x.bruto), 0);
    semTaxa = r.some((x) => x.liquido === null);
    dias.push(...r.flatMap((x) => (x.data ? [x.data] : [])));
  } else if (par.tipo === "deposito_cofre") {
    if (linha.valorCentavos < 0) throw new ErroDeRegra("dados_invalidos", "O depósito do cofre é uma entrada na conta (esta linha é uma saída).");
    valorSistema = linha.valorCentavos;
  } else {
    if (parLinhaId === linha.id) throw new ErroDeRegra("dados_invalidos", "A transferência é entre duas linhas diferentes.");
    const p = await linhaDeTexto(parLinhaId!);
    if (!p) throw new ErroDeRegra("nao_encontrado", "A linha da outra conta não foi encontrada (ou a importação dela foi estornada).");
    if (p.conta_id === linha.contaId) throw new ErroDeRegra("dados_invalidos", "A transferência é entre duas contas diferentes: escolha a linha da outra conta.");
    if (p.conciliacao !== null) throw new ErroDeRegra("conflito", "A linha da outra conta já está conciliada: desfaça a conciliação dela antes.");
    if (Number(p.valor) !== -linha.valorCentavos)
      throw new ErroDeRegra("dados_invalidos", `As duas pontas da transferência não batem: ${reais(linha.valorCentavos)} aqui e ${reais(Number(p.valor))} na outra conta (uma sai, a outra entra, o mesmo valor).`);
    valorSistema = -Number(p.valor);
    dias.push(p.dia);
  }
  if (linha.valorCentavos !== valorSistema && !par.observacao)
    throw new ErroDeRegra(
      "dados_invalidos",
      `Os valores são diferentes (extrato ${reais(linha.valorCentavos)}, sistema ${reais(valorSistema)}${semTaxa ? ", com valor a receber sem taxa cadastrada" : ""}): escreva na observação o porquê.`,
    );
  return { repetida: null, par, linha, valorSistema, dias, semTaxa };
}

/** Grava um par já conferido (a trava pega). */
async function gravarPar(trx: Banco, quem: { usuarioId: number; unidadeId: number; ip: string | null }, p: Extract<Preparado, { repetida: null }>, origem: "uma" | "exatos"): Promise<number> {
  const baixaIds = p.par.baixaIds ?? [];
  const recebivelIds = p.par.recebivelIds ?? [];
  const id = (
    await sql<{ id: number }>`
      INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por)
      VALUES (${quem.unidadeId}, ${p.par.tipo}, ${baixaIds.length + recebivelIds.length}, ${String(p.linha.valorCentavos)}::bigint, ${String(p.valorSistema)}::bigint,
        ${p.par.observacao ?? null}, ${origem}, ${quem.usuarioId}) RETURNING id::int AS id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES (${id}, ${p.linha.id}, 'extrato')`.execute(trx);
  if (p.par.parLinhaId) await sql`INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES (${id}, ${p.par.parLinhaId}, 'par')`.execute(trx);
  if (baixaIds.length) await sql`INSERT INTO fin_conciliacao_item (conciliacao_id, baixa_id) SELECT ${id}, x FROM unnest(${baixaIds}::bigint[]) AS x ORDER BY x`.execute(trx);
  if (recebivelIds.length) await sql`INSERT INTO fin_conciliacao_item (conciliacao_id, recebivel_id) SELECT ${id}, x FROM unnest(${recebivelIds}::bigint[]) AS x ORDER BY x`.execute(trx);
  await auditar(trx, {
    usuarioId: quem.usuarioId,
    acao: "financeiro.gerenciar",
    resultado: "permitido",
    alvoTipo: ALVO,
    alvoId: id,
    detalhes: {
      operacao: "conciliar",
      origem,
      tipo: p.par.tipo,
      linhaId: p.linha.id,
      contaId: p.linha.contaId,
      baixaIds,
      recebivelIds,
      parLinhaId: p.par.parLinhaId ?? null,
      valorExtratoCentavos: p.linha.valorCentavos,
      valorSistemaCentavos: p.valorSistema,
      diferencaCentavos: p.linha.valorCentavos - p.valorSistema,
      observacao: p.par.observacao ?? null,
    },
    ip: quem.ip,
  });
  return id;
}

const travar = (trx: Banco, unidadeId: number) => sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_extrato:${unidadeId}`}))`.execute(trx);

// ---------------------------------------------------------------- conciliar, confirmar os exatos, desfazer

/**
 * Concilia um par que a pessoa confirmou. O mesmo par de novo (o clique repetido) devolve a conciliação que já existe
 * (`repetida`). Com valor diferente, só com observação (fica nas divergências, "valor diferente").
 */
export async function conciliarExtrato(db: Banco, ator: Ator | null, dados: unknown): Promise<{ conciliacao: ConciliacaoResumida; repetida: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const par = validar(esquemaConciliar, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await travar(trx, quem.unidadeId);
      const p = await prepararPar(trx, quem.unidadeId, par);
      if (p.repetida !== null) return { conciliacao: (await lerConciliacoes(trx, quem.unidadeId, [p.repetida]))[0]!, repetida: true };
      const id = await gravarPar(trx, quem, p, "uma");
      return { conciliacao: (await lerConciliacoes(trx, quem.unidadeId, [id]))[0]!, repetida: false };
    });
  } catch (e) {
    traduzir(e);
  }
}

/**
 * "Confirmar os exatos": os pares que a tela mostrou como exatos (valor e dia iguais), de uma vez, sob a trava. O que deixou de
 * ser exato ou de estar livre (outra pessoa conciliou, a importação foi estornada) é pulado, com o motivo; o resto entra.
 */
export async function confirmarExatosDoExtrato(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
): Promise<{ conciliadas: ConciliacaoResumida[]; jaConciliadas: number[]; puladas: { linhaId: number; motivo: string }[] }> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaExatos, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await travar(trx, quem.unidadeId);
      const novas: number[] = [];
      const jaConciliadas: number[] = [];
      const puladas: { linhaId: number; motivo: string }[] = [];
      for (const par of d.pares) {
        let p: Preparado;
        try {
          p = await prepararPar(trx, quem.unidadeId, { ...par, observacao: null });
        } catch (e) {
          if (!(e instanceof ErroDeRegra)) throw e;
          puladas.push({ linhaId: par.linhaId, motivo: e.message });
          continue;
        }
        if (p.repetida !== null) {
          jaConciliadas.push(p.repetida);
          continue;
        }
        if (p.par.tipo === "deposito_cofre" || p.semTaxa || p.linha.valorCentavos !== p.valorSistema || !p.dias.length || p.dias.some((dia) => dia !== p.linha.dia)) {
          puladas.push({ linhaId: par.linhaId, motivo: "Não é exato (valor e dia iguais): confirme este par sozinho." });
          continue;
        }
        novas.push(await gravarPar(trx, quem, p, "exatos"));
      }
      return { conciliadas: await lerConciliacoes(trx, quem.unidadeId, novas), jaConciliadas, puladas };
    });
  } catch (e) {
    traduzir(e);
  }
}

/** Desfaz uma conciliação (um registro novo, com motivo; H21). A linha e os itens ficam livres para outra. */
export async function desfazerConciliacaoDoExtrato(db: Banco, ator: Ator | null, dados: unknown): Promise<ConciliacaoResumida> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaDesfazer, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await travar(trx, quem.unidadeId);
      const [c] = await lerConciliacoes(trx, quem.unidadeId, [d.conciliacaoId]);
      if (!c) throw new ErroDeRegra("nao_encontrado", "Conciliação não encontrada.");
      if (c.desfeita) throw new ErroDeRegra("conflito", "Esta conciliação já foi desfeita.");
      await sql`INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES (${c.id}, ${d.motivo}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: c.id,
        detalhes: {
          operacao: "desfazer_conciliacao",
          tipo: c.tipo,
          linhaIds: c.linhas.map((x) => x.id),
          valorExtratoCentavos: c.valorExtratoCentavos,
          valorSistemaCentavos: c.valorSistemaCentavos,
          motivo: d.motivo,
        },
        ip: quem.ip,
      });
      return (await lerConciliacoes(trx, quem.unidadeId, [c.id]))[0]!;
    });
  } catch (e) {
    traduzir(e);
  }
}

// ---------------------------------------------------------------- ver

const idDeTexto = (v: unknown) => (typeof v === "string" && /^[1-9][0-9]{0,9}$/.test(v) && Number(v) <= MAIOR_ID ? Number(v) : null);
const diaDeTexto = (v: unknown, oQue: string): string | null => {
  if (v === undefined || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v)
    throw new ErroDeRegra("dados_invalidos", `${oQue} inválido.`);
  return v;
};
const maisDias = (dia: string, k: number) => new Date(Date.parse(`${dia}T00:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);

/**
 * A conciliação de uma conta de banco num período (padrão: os últimos 30 dias, no dia da loja; até 93 dias): as linhas do extrato
 * que valem, os pagamentos que saíram dela, os valores a receber, as sugestões, as divergências e as conciliações.
 */
export async function verConciliacao(db: Banco, ator: Ator | null, filtro: { contaId?: string; de?: string; ate?: string } = {}): Promise<VisaoDaConciliacao> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const contaId = idDeTexto(filtro.contaId);
  if (!contaId) throw new ErroDeRegra("dados_invalidos", "Escolha a conta.");
  const hoje = (await sql<{ d: string }>`SELECT to_char((clock_timestamp() AT TIME ZONE fuso_horario)::date, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${quem.unidadeId}`.execute(db)).rows[0]!.d;
  const ate = diaDeTexto(filtro.ate, "Dia final") ?? hoje;
  const de = diaDeTexto(filtro.de, "Dia inicial") ?? maisDias(ate, -30);
  if (de > ate) throw new ErroDeRegra("dados_invalidos", "O dia inicial vem antes do dia final.");
  if (diasCorridosEntre(de, ate) + 1 > L.periodoMaximoDias) throw new ErroDeRegra("dados_invalidos", `Escolha um período de até ${L.periodoMaximoDias} dias.`);
  const conta = (
    await sql<{ id: number; nome: string; instituicao: string | null; ativa: boolean; tipo: string }>`
      SELECT id, nome, instituicao, ativa, tipo FROM fin_conta WHERE id = ${contaId} AND unidade_id = ${quem.unidadeId}`.execute(db)
  ).rows[0];
  if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
  if (conta.tipo !== "banco") throw new ErroDeRegra("dados_invalidos", "A conciliação é da conta de banco (o cofre e o cartão de crédito não têm extrato).");
  const [deM, ateM] = [maisDias(de, -MARGEM_DIAS), maisDias(ate, MARGEM_DIAS)];

  const linhas = (
    await sql<Omit<LinhaParaConciliar, "valorCentavos"> & { valorCentavos: string }>`
      SELECT l.id::int AS id, l.importacao_id AS "importacaoId", l.linha_no_arquivo AS "linhaNoArquivo", to_char(l.dia, 'YYYY-MM-DD') AS dia,
        l.valor_centavos::text AS "valorCentavos", l.descricao, l.identificador,
        (SELECT cl.conciliacao_id::int FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = l.id) AS "conciliacaoId"
      FROM fin_extrato_linha_valida l WHERE l.conta_id = ${contaId} AND l.dia BETWEEN ${de}::date AND ${ate}::date
      ORDER BY l.dia, l.id LIMIT ${L.linhasPorLeitura + 1}`.execute(db)
  ).rows.map((l) => ({ ...l, valorCentavos: Number(l.valorCentavos) }));
  const pagamentos = (
    await sql<Omit<PagamentoParaConciliar, "valorCentavos"> & { valorCentavos: string }>`
      SELECT b.id::int AS "baixaId", b.conta_id AS "contaAPagarId", b.parcela, v.descricao, f.nome AS fornecedor, to_char(b.dia, 'YYYY-MM-DD') AS dia,
        (-(b.principal_centavos + b.juros_centavos + b.multa_centavos - b.desconto_centavos))::text AS "valorCentavos",
        (SELECT i.conciliacao_id::int FROM fin_conciliacao_item i JOIN fin_conciliacao_vigente x ON x.id = i.conciliacao_id WHERE i.baixa_id = b.id) AS "conciliacaoId"
      FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar c ON c.id = b.conta_id
      JOIN fin_conta_pagar_versao v ON v.conta_id = b.conta_id AND v.versao = b.versao
      LEFT JOIN fornecedor f ON f.id = v.fornecedor_id
      WHERE c.unidade_id = ${quem.unidadeId} AND b.conta_financeira_id = ${contaId} AND b.dia BETWEEN ${deM}::date AND ${ateM}::date
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)
      ORDER BY b.dia, b.id LIMIT ${L.itensPorLeitura + 1}`.execute(db)
  ).rows.map((p) => ({ ...p, valorCentavos: Number(p.valorCentavos) }));
  const recebiveis = (
    await sql<Omit<RecebivelParaConciliar, "brutoCentavos" | "liquidoCentavos"> & { brutoCentavos: string; liquidoCentavos: string | null }>`
      SELECT r.id::int AS "recebivelId", a.versao AS "previstoVersao", r.maquininha, r.forma, r.bandeira, to_char(r.dia_da_venda, 'YYYY-MM-DD') AS "diaDaVenda",
        to_char(a.data_prevista, 'YYYY-MM-DD') AS "dataPrevista", r.bruto_centavos::text AS "brutoCentavos", a.liquido_centavos::text AS "liquidoCentavos",
        (SELECT i.conciliacao_id::int FROM fin_conciliacao_item i JOIN fin_conciliacao_vigente x ON x.id = i.conciliacao_id WHERE i.recebivel_id = r.id) AS "conciliacaoId"
      FROM fin_recebivel r
      CROSS JOIN LATERAL (SELECT x.versao, x.liquido_centavos, x.data_prevista FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
      WHERE r.unidade_id = ${quem.unidadeId} AND coalesce(a.data_prevista, r.dia_da_venda) BETWEEN ${deM}::date AND ${ateM}::date
      ORDER BY coalesce(a.data_prevista, r.dia_da_venda), r.id LIMIT ${L.itensPorLeitura + 1}`.execute(db)
  ).rows.map((r) => ({ ...r, brutoCentavos: Number(r.brutoCentavos), liquidoCentavos: r.liquidoCentavos === null ? null : Number(r.liquidoCentavos) }));
  // A outra ponta possível de uma transferência: as linhas sem par das outras contas de banco da loja, com o valor trocado de uma
  // linha sem par desta.
  const outrasLinhas = (
    await sql<Omit<LinhaDeOutraConta, "valorCentavos"> & { valorCentavos: string }>`
      SELECT l.id::int AS id, l.conta_id AS "contaId", k.nome AS conta, to_char(l.dia, 'YYYY-MM-DD') AS dia, l.valor_centavos::text AS "valorCentavos", l.descricao
      FROM fin_extrato_linha_valida l JOIN fin_conta k ON k.id = l.conta_id
      WHERE k.unidade_id = ${quem.unidadeId} AND l.conta_id <> ${contaId} AND l.dia BETWEEN ${deM}::date AND ${ateM}::date
        AND NOT EXISTS (SELECT 1 FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = l.id)
        AND -l.valor_centavos IN (
          SELECT m.valor_centavos FROM fin_extrato_linha_valida m WHERE m.conta_id = ${contaId} AND m.dia BETWEEN ${de}::date AND ${ate}::date
            AND NOT EXISTS (SELECT 1 FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = m.id))
      ORDER BY l.dia, l.id LIMIT ${L.linhasPorLeitura + 1}`.execute(db)
  ).rows.map((l) => ({ ...l, valorCentavos: Number(l.valorCentavos) }));
  const cortada = linhas.length > L.linhasPorLeitura || pagamentos.length > L.itensPorLeitura || recebiveis.length > L.itensPorLeitura || outrasLinhas.length > L.linhasPorLeitura;
  const [ls, ps, rs, os] = [linhas.slice(0, L.linhasPorLeitura), pagamentos.slice(0, L.itensPorLeitura), recebiveis.slice(0, L.itensPorLeitura), outrasLinhas.slice(0, L.linhasPorLeitura)];

  const sugestoes = sugerirPares({ linhas: ls, pagamentos: ps, recebiveis: rs, outrasLinhas: os });
  const extratoAte =
    (
      await sql<{ d: string | null }>`
        SELECT to_char(max(i.fim), 'YYYY-MM-DD') AS d FROM fin_extrato_importacao i
        WHERE i.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM fin_extrato_estorno e WHERE e.importacao_id = i.id)`.execute(db)
    ).rows[0]?.d ?? null;

  // O lado do sistema no período (e o que alguma sugestão usa, mesmo um pouco fora dele).
  const usados = { b: new Set(sugestoes.flatMap((s) => s.baixaIds)), r: new Set(sugestoes.flatMap((s) => s.recebivelIds)), l: new Set(sugestoes.flatMap((s) => (s.parLinhaId ? [s.parLinhaId] : []))) };
  const noPeriodo = (dia: string) => dia >= de && dia <= ate;
  const pagamentosDaVisao = ps.filter((p) => noPeriodo(p.dia) || usados.b.has(p.baixaId));
  const recebiveisDaVisao = rs.filter((r) => noPeriodo(r.dataPrevista ?? r.diaDaVenda) || usados.r.has(r.recebivelId));

  const idsDasConciliacoes = (
    await sql<{ id: number }>`
      SELECT DISTINCT cl.conciliacao_id::int AS id FROM fin_conciliacao_linha cl JOIN fin_extrato_linha_valida l ON l.id = cl.linha_id
      WHERE l.conta_id = ${contaId} AND l.dia BETWEEN ${de}::date AND ${ate}::date`.execute(db)
  ).rows.map((x) => x.id);
  const conciliacoes = await lerConciliacoes(db, quem.unidadeId, idsDasConciliacoes);

  const D = L.diasUteisParaDivergir;
  const semParNoExtrato: DivergenciasDaConciliacao["semParNoExtrato"] = [];
  if (extratoAte) {
    for (const p of pagamentosDaVisao)
      if (p.conciliacaoId === null && noPeriodo(p.dia) && p.dia <= extratoAte && diasUteisEntre(p.dia, extratoAte) > D)
        semParNoExtrato.push({ tipo: "baixa", id: p.baixaId, dia: p.dia, valorCentavos: p.valorCentavos, diasUteis: diasUteisEntre(p.dia, extratoAte) });
    for (const r of recebiveisDaVisao) {
      const dia = r.dataPrevista ?? r.diaDaVenda;
      if (r.conciliacaoId === null && noPeriodo(dia) && dia <= extratoAte && diasUteisEntre(dia, extratoAte) > D)
        semParNoExtrato.push({ tipo: "recebivel", id: r.recebivelId, dia, valorCentavos: r.liquidoCentavos ?? r.brutoCentavos, diasUteis: diasUteisEntre(dia, extratoAte) });
    }
  }
  const divergencias: DivergenciasDaConciliacao = {
    semParNoExtrato,
    semParNoSistema: ls
      .filter((l) => l.conciliacaoId === null && diasUteisEntre(l.dia, hoje) > D)
      .map((l) => ({ linhaId: l.id, dia: l.dia, valorCentavos: l.valorCentavos, diasUteis: diasUteisEntre(l.dia, hoje) })),
    valorDiferente: conciliacoes
      .filter((c) => !c.desfeita && c.diferencaCentavos !== 0)
      .map((c) => ({
        conciliacaoId: c.id,
        linhaId: c.linhas.find((x) => x.papel === "extrato")!.id,
        valorExtratoCentavos: c.valorExtratoCentavos,
        valorSistemaCentavos: c.valorSistemaCentavos,
        diferencaCentavos: c.diferencaCentavos,
        observacao: c.observacao,
      })),
  };
  return {
    conta: { id: conta.id, nome: conta.nome, instituicao: conta.instituicao, ativa: conta.ativa },
    de,
    ate,
    hoje,
    extratoAte,
    linhas: ls,
    pagamentos: pagamentosDaVisao,
    recebiveis: recebiveisDaVisao,
    outrasLinhas: os.filter((o) => usados.l.has(o.id)),
    sugestoes,
    divergencias,
    conciliacoes,
    cortada,
    podeConciliar: pode(quem.cargoAtivo, "financeiro.gerenciar"),
  };
}

