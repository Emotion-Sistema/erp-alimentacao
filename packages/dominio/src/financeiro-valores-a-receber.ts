/**
 * Taxas do cartão e valores a receber (E30 PR 11; decisão 0079, adendo do PR 11; H16 do plano, ajustada pela resposta R4 do
 * responsável: "Ainda não sei"; H25; migração 0229).
 *
 * - **O cadastro das taxas, só à mão, em versões (H16):** uma regra por maquininha (a do caixa, a loja online ou o totem),
 *   forma (débito, crédito, vale-refeição, vale-alimentação) e bandeira (ou todas as bandeiras da forma), com a empresa, a taxa
 *   (milésimos de ponto percentual), o prazo (dias corridos) e o dia em que passa a valer. Mudar é uma versão nova, inteira, com
 *   motivo; a pessoa diz a versão que estava vendo (mudou antes: 409 `versao_mudou`). Cada envio tem uma chave: o mesmo envio
 *   de novo devolve o já gravado; com outros dados, 409 `ja_gravado`. Ver: `financeiro.ver`; cadastrar e mudar:
 *   `financeiro.gerenciar` (os sócios, o administrador, o financeiro e o programador; H16: "pelos sócios e pelo financeiro").
 *   NENHUM número de taxa está no código: sem cadastro, "taxa não cadastrada".
 * - **O valor a receber de cada venda no cartão** (no caixa e sem caixa), uma vez só, com a chave no próprio fato (a venda, a
 *   devolução, a quitação da conta do funcionário e o estorno dela): o worker (`lancarValoresAReceber`, de 5 em 5 minutos e ao
 *   subir) grava quando o fato entra no financeiro (o fechamento conferido, o dia sem caixa), sob a trava do lançamento e das
 *   regras de taxa envolvidas: dois workers gravam uma vez. O previsto (taxa, líquido e data em que cai) é o que vale pelo
 *   cadastro no dia da venda; quando o cadastro muda (a taxa chega depois, ou é corrigida), o worker grava o previsto de novo,
 *   inteiro, com motivo (o histórico fica). O banco confere tudo isso (0229).
 * - **O que falha** (o cuidado das rotinas automáticas, revisões dos PRs 768, 771, 774 e 780): o erro passageiro não conta; as
 *   tentativas esperam 30 minutos e 2 horas; uma falha contada por volta; na 3ª, um aviso. Não há valor a receber lançado à mão:
 *   o lançamento NUNCA sai da fila, e os avisos dizem "não lance nada à mão" e saem sozinhos quando nada mais falta. A venda que
 *   passa 24 horas no financeiro sem virar valor a receber avisa que o sistema continua tentando.
 * - **A leitura** (`valoresAReceber`, `financeiro.ver`): o que cai em cada dia (bruto, taxa, líquido), por forma, cada valor a
 *   receber com a taxa usada, o que está sem taxa cadastrada (à parte, nunca como zero), e junto as faturas das empresas e a
 *   conta dos funcionários, lidas da fonte (H25).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { reais } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { falhaPassageira, textoDaConta } from "./financeiro-compras";
import { CODIGO_JA_GRAVADO, CODIGO_VERSAO_MUDOU } from "./financeiro-contas-a-pagar-comum";
import { contasAReceberDosFuncionarios } from "./financeiro";
import {
  BANDEIRAS_DA_TAXA,
  DIAS_MAXIMOS_DOS_VALORES,
  DIAS_PADRAO_DOS_VALORES,
  FORMAS_COM_TAXA,
  MAQUININHAS,
  PRAZO_MAXIMO_DIAS,
  TAXA_INTEIRA,
  VALORES_NO_MAXIMO,
  type CadastroDasTaxas,
  type DiaDoPrevisto,
  type FaturaAReceber,
  type FatoDoRecebivel,
  type FormaComTaxa,
  type FormaDoPrevisto,
  type Maquininha,
  type SemTaxaDaForma,
  type SomaDoPrevisto,
  type TaxaCadastrada,
  type ValorAReceber,
  type ValoresAReceber,
  type VersaoDaTaxa,
} from "./financeiro-valores-a-receber-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { ItensComErro } from "./itens-com-erro";
import { validar } from "./validar";

export * from "./financeiro-valores-a-receber-comum";

const MAIOR_ID = 2_147_483_647;
type Fragmento = ReturnType<typeof sql.raw>;
const ALVO = "fin_taxa";
/** Já existe a regra (a mesma maquininha, forma e bandeira): muda-se a que existe. */
export const CODIGO_TAXA_JA_CADASTRADA = "ja_cadastrada";

// ---------------------------------------------------------------- campos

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
const dataValida = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const dia = (oQue: string) =>
  z
    .string({ error: `${oQue} inválido.` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${oQue} inválido (AAAA-MM-DD).`)
    .refine(dataValida, `${oQue} inválido.`)
    .refine((v) => v >= "2020-01-01", `${oQue}: de 2020 em diante.`);
const chave = z.string({ error: "Envio sem chave: recarregue a tela." }).regex(/^[0-9A-Za-z_-]{16,80}$/, "Envio sem chave: recarregue a tela.");
const camposDaVersao = {
  empresa: texto("Empresa", 2, 60),
  taxaMilesimos: z
    .number({ error: "Taxa inválida." })
    .int("Taxa em milésimos de ponto, sem vírgula (1,99% = 1990).")
    .min(0, "A taxa não pode ser negativa.")
    .max(TAXA_INTEIRA, "A taxa não passa de 100%."),
  prazoDias: z.number({ error: "Prazo inválido." }).int("Prazo em dias inteiros.").min(0, "O prazo não pode ser negativo.").max(PRAZO_MAXIMO_DIAS, `O prazo vai até ${PRAZO_MAXIMO_DIAS} dias.`),
  vigenteDesde: dia("Vale a partir de"),
};
const esquemaCadastrar = z
  .object({
    chave,
    maquininha: z.enum(MAQUININHAS, { error: "Maquininha inválida." }),
    forma: z.enum(FORMAS_COM_TAXA, { error: "Forma inválida: débito, crédito, vale-refeição ou vale-alimentação." }),
    bandeira: z.string({ error: "Bandeira inválida." }).refine((b) => BANDEIRAS_DA_TAXA.includes(b), "Bandeira inválida: escolha uma da lista.").nullable(),
    ...camposDaVersao,
  })
  .strict();
const esquemaMudar = z
  .object({
    chave,
    id: z.number({ error: "Taxa inválida." }).int("Taxa inválida.").min(1, "Taxa inválida.").max(MAIOR_ID, "Taxa inválida."),
    versao: z.number({ error: "Versão inválida." }).int("Versão inválida.").min(1, "Versão inválida.").max(1000, "Versão inválida."),
    motivo: texto("Motivo", 3, 300),
    ...camposDaVersao,
  })
  .strict();
const esquemaPeriodo = z.object({ de: dia("Início").optional(), ate: dia("Fim").optional() }).strict();

async function daUnidade(db: Banco, ator: Ator | null, acao: "financeiro.ver" | "financeiro.gerenciar") {
  const quem = await exigir(db, ator, acao, { tipo: ALVO });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

const hojeDaLoja = async (db: Banco, unidadeId: number) =>
  (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE fuso_horario)::date, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
const maisDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------- o cadastro das taxas

type Campos = { empresa: string; taxaMilesimos: number; prazoDias: number; vigenteDesde: string };
type LinhaDaVersao = { taxa_id: number; versao: number; empresa: string; taxa_milesimos: number; prazo_dias: number; vigente_desde: string; motivo: string | null; chave: string; por: string; em: Date };

const camposDe = (v: LinhaDaVersao): Campos => ({ empresa: v.empresa, taxaMilesimos: v.taxa_milesimos, prazoDias: v.prazo_dias, vigenteDesde: v.vigente_desde });
const iguais = (a: Campos, b: Campos) => a.empresa === b.empresa && a.taxaMilesimos === b.taxaMilesimos && a.prazoDias === b.prazoDias && a.vigenteDesde === b.vigenteDesde;
const daVersao = (v: LinhaDaVersao): VersaoDaTaxa => ({
  versao: v.versao,
  empresa: v.empresa,
  taxaMilesimos: v.taxa_milesimos,
  prazoDias: v.prazo_dias,
  vigenteDesde: v.vigente_desde,
  motivo: v.motivo,
  por: v.por,
  em: v.em.toISOString(),
});

function conferirCampos(d: Campos, hoje: string): void {
  if (d.vigenteDesde > maisDias(hoje, 366)) throw new ErroDeRegra("dados_invalidos", "A taxa vale a partir de um dia até um ano à frente.");
}

async function versoesDe(db: Banco, ids: number[]): Promise<LinhaDaVersao[]> {
  if (ids.length === 0) return [];
  return (
    await sql<LinhaDaVersao>`
      SELECT v.taxa_id, v.versao, v.empresa, v.taxa_milesimos, v.prazo_dias, to_char(v.vigente_desde, 'YYYY-MM-DD') AS vigente_desde, v.motivo, v.chave,
        u.nome AS por, v.em
      FROM fin_taxa_versao v JOIN usuario u ON u.id = v.por WHERE v.taxa_id = ANY(${ids}::int[]) ORDER BY v.taxa_id, v.versao DESC`.execute(db)
  ).rows;
}

/** As regras da loja (todas ou uma), com as versões e a que vale hoje (pela mesma escolha do banco, dentro da regra). */
async function montarTaxas(db: Banco, unidadeId: number, so?: number): Promise<TaxaCadastrada[]> {
  const regras = (
    await sql<{ id: number; maquininha: Maquininha; forma: FormaComTaxa; bandeira: string | null }>`
      SELECT id, maquininha, forma, bandeira FROM fin_taxa WHERE unidade_id = ${unidadeId} AND (${so ?? null}::int IS NULL OR id = ${so ?? null}::int)
      ORDER BY array_position(ARRAY['caixa', 'online', 'totem'], maquininha), array_position(ARRAY['debito', 'credito', 'vale_refeicao', 'vale_alimentacao'], forma), bandeira NULLS FIRST, id`.execute(db)
  ).rows;
  const hoje = await hojeDaLoja(db, unidadeId);
  const todas = await versoesDe(
    db,
    regras.map((r) => r.id),
  );
  return regras.map((r) => {
    const versoes = todas.filter((v) => v.taxa_id === r.id);
    const vale = versoes.filter((v) => v.vigente_desde <= hoje).sort((a, b) => (a.vigente_desde === b.vigente_desde ? b.versao - a.versao : a.vigente_desde < b.vigente_desde ? 1 : -1))[0];
    return { id: r.id, maquininha: r.maquininha, forma: r.forma, bandeira: r.bandeira, valeHoje: vale ? daVersao(vale) : null, ultima: daVersao(versoes[0]!), versoes: versoes.map(daVersao) };
  });
}

/** O cadastro das taxas da loja (`financeiro.ver`). */
export async function verTaxas(db: Banco, ator: Ator | null): Promise<CadastroDasTaxas> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  return { taxas: await montarTaxas(db, quem.unidadeId), podeGerenciar: pode(quem.cargoAtivo, "financeiro.gerenciar") };
}

function traduzir(e: unknown): never {
  const erro = e as { code?: string; message?: string; constraint?: string };
  if (e instanceof ErroDeRegra) throw e;
  if (erro.code === "23505" && erro.constraint === "fin_taxa_uma_por_chave") throw new ErroDeRegra("conflito", "Esta taxa já está cadastrada. Para mudar, abra a taxa e mude (com o motivo).", { codigo: CODIGO_TAXA_JA_CADASTRADA });
  if (erro.code === "23505" && erro.constraint === "fin_taxa_versao_chave_key") throw new ErroDeRegra("conflito", "Este envio já foi gravado com outros dados. Abra as taxas de novo.", { codigo: CODIGO_JA_GRAVADO });
  if (erro.code === "23505" && erro.constraint === "fin_taxa_versao_pkey") throw new ErroDeRegra("conflito", "A taxa mudou enquanto você editava. Abra de novo para ver a versão atual.", { codigo: CODIGO_VERSAO_MUDOU });
  if (erro.code === "23514" && erro.message && !erro.constraint) throw new ErroDeRegra("dados_invalidos", erro.message);
  if (erro.code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum valor está fora do permitido. Confira os campos.");
  throw e;
}

const travarEnvio = (trx: Banco, c: string) => sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_taxa_envio:${c}`}))`.execute(trx);
const travarRegra = (trx: Banco, unidadeId: number, maquininha: string, forma: string) => sql`SELECT fin_taxa_travar(${unidadeId}::int, ${maquininha}::text, ${forma}::text)`.execute(trx);
const doEnvio = async (trx: Banco, c: string) =>
  (
    await sql<LinhaDaVersao & { unidade_id: number; maquininha: string; forma: string; bandeira: string | null }>`
      SELECT v.taxa_id, v.versao, v.empresa, v.taxa_milesimos, v.prazo_dias, to_char(v.vigente_desde, 'YYYY-MM-DD') AS vigente_desde, v.motivo, v.chave, ''::text AS por, v.em,
        t.unidade_id, t.maquininha, t.forma, t.bandeira
      FROM fin_taxa_versao v JOIN fin_taxa t ON t.id = v.taxa_id WHERE v.chave = ${c}`.execute(trx)
  ).rows[0];
const resumo = (t: { maquininha: string; forma: string; bandeira: string | null }, c: Campos) => ({
  maquininha: t.maquininha,
  forma: t.forma,
  bandeira: t.bandeira,
  empresa: c.empresa,
  taxaMilesimos: c.taxaMilesimos,
  prazoDias: c.prazoDias,
  vigenteDesde: c.vigenteDesde,
});

/**
 * Cadastra uma regra nova (a versão 1). A mesma maquininha, forma e bandeira já cadastrada: 409 `ja_cadastrada` (muda-se a que
 * existe). Na loja online e no totem, o cartão é sempre crédito e sem bandeira (D65, até a T6b): a taxa do crédito vale para
 * todos os cartões dali.
 */
export async function cadastrarTaxa(db: Banco, ator: Ator | null, dados: unknown): Promise<TaxaCadastrada> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaCadastrar, dados);
  if (d.maquininha !== "caixa" && (d.forma !== "credito" || d.bandeira !== null))
    throw new ErroDeRegra("dados_invalidos", "Na loja online e no totem, o cartão aparece como crédito, sem bandeira (até a separação pelo relatório da maquininha): cadastre o crédito sem bandeira.");
  const campos: Campos = { empresa: d.empresa, taxaMilesimos: d.taxaMilesimos, prazoDias: d.prazoDias, vigenteDesde: d.vigenteDesde };
  conferirCampos(campos, await hojeDaLoja(db, quem.unidadeId));
  let id: number;
  try {
    id = await db.transaction().execute(async (trx) => {
      await travarEnvio(trx, d.chave);
      const ja = await doEnvio(trx, d.chave);
      if (ja) {
        if (ja.unidade_id !== quem.unidadeId || ja.versao !== 1 || ja.maquininha !== d.maquininha || ja.forma !== d.forma || ja.bandeira !== d.bandeira || !iguais(camposDe(ja), campos))
          throw new ErroDeRegra("conflito", "Este envio já foi gravado com outros dados. Abra as taxas de novo.", { codigo: CODIGO_JA_GRAVADO });
        return ja.taxa_id;
      }
      await travarRegra(trx, quem.unidadeId, d.maquininha, d.forma);
      const existe = (
        await sql<{ id: number }>`SELECT id FROM fin_taxa WHERE unidade_id = ${quem.unidadeId} AND maquininha = ${d.maquininha} AND forma = ${d.forma} AND bandeira IS NOT DISTINCT FROM ${d.bandeira}::text`.execute(trx)
      ).rows[0];
      if (existe) throw new ErroDeRegra("conflito", "Esta taxa já está cadastrada. Para mudar, abra a taxa e mude (com o motivo).", { codigo: CODIGO_TAXA_JA_CADASTRADA, id: existe.id });
      const t = (
        await sql<{ id: number }>`INSERT INTO fin_taxa (unidade_id, maquininha, forma, bandeira, criado_por) VALUES (${quem.unidadeId}, ${d.maquininha}, ${d.forma}, ${d.bandeira}, ${quem.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por)
        VALUES (${t}, 1, ${campos.empresa}, ${campos.taxaMilesimos}, ${campos.prazoDias}, ${campos.vigenteDesde}::date, NULL, ${d.chave}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "financeiro.gerenciar", resultado: "permitido", alvoTipo: ALVO, alvoId: t, detalhes: { operacao: "cadastrar_taxa", versao: 1, ...resumo(d, campos) }, ip: quem.ip });
      return t;
    });
  } catch (e) {
    traduzir(e);
  }
  return (await montarTaxas(db, quem.unidadeId, id))[0]!;
}

/**
 * Muda uma regra: a versão seguinte, inteira, com motivo. `versao` é a última que a pessoa estava vendo (mudou antes: 409
 * `versao_mudou`). O mesmo conteúdo da última não grava nada. Os valores a receber que a mudança atinge o worker calcula de novo.
 */
export async function mudarTaxa(db: Banco, ator: Ator | null, dados: unknown): Promise<TaxaCadastrada> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaMudar, dados);
  const campos: Campos = { empresa: d.empresa, taxaMilesimos: d.taxaMilesimos, prazoDias: d.prazoDias, vigenteDesde: d.vigenteDesde };
  conferirCampos(campos, await hojeDaLoja(db, quem.unidadeId));
  try {
    await db.transaction().execute(async (trx) => {
      await travarEnvio(trx, d.chave);
      const ja = await doEnvio(trx, d.chave);
      if (ja) {
        if (ja.taxa_id !== d.id || ja.unidade_id !== quem.unidadeId || ja.versao !== d.versao + 1 || ja.motivo !== d.motivo || !iguais(camposDe(ja), campos))
          throw new ErroDeRegra("conflito", "Este envio já foi gravado com outros dados. Abra as taxas de novo.", { codigo: CODIGO_JA_GRAVADO });
        return;
      }
      const t = (await sql<{ maquininha: string; forma: string; bandeira: string | null }>`SELECT maquininha, forma, bandeira FROM fin_taxa WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
      if (!t) throw new ErroDeRegra("nao_encontrado", "Taxa não encontrada.");
      await travarRegra(trx, quem.unidadeId, t.maquininha, t.forma);
      const atual = (await versoesDe(trx, [d.id]))[0]!;
      if (atual.versao !== d.versao) throw new ErroDeRegra("conflito", "A taxa mudou enquanto você editava. Abra de novo para ver a versão atual.", { codigo: CODIGO_VERSAO_MUDOU });
      if (iguais(camposDe(atual), campos)) return;
      await sql`INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por)
        VALUES (${d.id}, ${atual.versao + 1}, ${campos.empresa}, ${campos.taxaMilesimos}, ${campos.prazoDias}, ${campos.vigenteDesde}::date, ${d.motivo}, ${d.chave}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: d.id,
        detalhes: { operacao: "mudar_taxa", versao: atual.versao + 1, motivo: d.motivo, antes: resumo(t, camposDe(atual)), depois: resumo(t, campos) },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  const r = (await montarTaxas(db, quem.unidadeId, d.id))[0];
  if (!r) throw new ErroDeRegra("nao_encontrado", "Taxa não encontrada.");
  return r;
}

// ---------------------------------------------------------------- o worker: o valor a receber de cada venda, uma vez só

export const LANCAMENTOS_POR_VOLTA = 100;
export const TENTATIVAS_DO_RECEBIVEL = 3;
export const ESPERA_DEPOIS_DA_FALHA_DO_RECEBIVEL_MINUTOS = [30, 120] as const;
export const HORAS_PARA_AVISAR_DO_RECEBIVEL = 24;
export const TIPO_DO_AVISO_DO_RECEBIVEL = { falhou: "fin.recebivel.falhou", demorando: "fin.recebivel.demorando" } as const;
/** Quem recebe: os mesmos das rotinas automáticas do financeiro (os sócios, o administrador, o financeiro e o programador). */
export const CARGOS_DO_AVISO_DO_RECEBIVEL = ["dono", "gerente_geral", "administrador", "financeiro", "programador"] as const;
export const MOTIVO_DO_RECALCULO = "A taxa cadastrada mudou: o valor a receber foi calculado de novo.";

const travaDoLancamento = (lancamentoId: string) => `fin_recebivel:${lancamentoId}`;

/** Cada venda no cartão que entrou no financeiro e ainda não virou valor a receber. Pedaço de SQL sobre a vista com o apelido `f`. */
const semRecebivel = sql`NOT EXISTS (SELECT 1 FROM fin_recebivel r WHERE r.fato = f.fato AND r.fato_id = f.fato_id)`;
/**
 * Cada valor a receber `r` com o previsto que vale `a` (o da versão mais nova), para ler todos de uma vez: por junção (e não por
 * uma busca por linha), para o plano ficar barato com um ano de vendas (revisão do PR 785, B1: com a busca por linha, a estimativa
 * passava do limite do JIT do PostgreSQL, e só compilar a consulta levava 1,2 s). O `OFFSET 0` separa a escolha da versão mais
 * nova do filtro de fora: sem ele, o PostgreSQL conferia `desatualizado` também nas versões antigas (que a versão nova supera
 * sempre) e rodava a conta cara para cada uma delas antes de descartá-las.
 */
const comPrevistoQueVale = sql`(SELECT x.recebivel_id, x.versao, x.taxa_id, x.taxa_versao FROM fin_recebivel_previsto x
    WHERE NOT EXISTS (SELECT 1 FROM fin_recebivel_previsto b WHERE b.recebivel_id = x.recebivel_id AND b.versao > x.versao) OFFSET 0) a
  JOIN fin_recebivel r ON r.id = a.recebivel_id`;
/** O previsto que vale para o valor a receber `r` (o da versão mais nova), para um valor a receber de cada vez. */
const ultimoPrevisto = sql`LATERAL (SELECT x.versao, x.taxa_id, x.taxa_versao, x.em FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1)`;
/**
 * Uma versão do cadastro que GANHA da taxa usada no previsto `a` do valor a receber `r` (pela mesma escolha de
 * `fin_taxa_do_dia`, 0229): ela vale no dia da venda e (a) o previsto está sem taxa, ou (b) ela é de uma regra da bandeira e a
 * usada é a de todas as bandeiras, ou (c) é da mesma regra, com o "vale a partir de" mais recente ou, no mesmo dia, mais nova.
 * Como as versões só se acrescentam, o previsto mudou se e só se uma versão assim existe. Só lê as tabelas pequenas do
 * cadastro, por índice (a mesma conta de `fin_recebivel_pendentes`, 0229). Exportada só para o teste por força bruta (revisão do PR 785,
 * L1: `financeiro-taxas-forca-bruta.teste.ts` compara esta conferência, a do banco e a conta completa).
 */
export const taxaNovaGanha = sql`EXISTS (SELECT 1 FROM fin_taxa t JOIN fin_taxa_versao v ON v.taxa_id = t.id
    WHERE t.unidade_id = r.unidade_id AND t.maquininha = r.maquininha AND t.forma = r.forma
      AND (t.bandeira IS NULL OR t.bandeira = r.bandeira) AND v.vigente_desde <= r.dia_da_venda
      AND (a.taxa_id IS NULL
        OR (t.bandeira IS NOT NULL AND (SELECT u.bandeira FROM fin_taxa u WHERE u.id = a.taxa_id) IS NULL)
        OR (t.id = a.taxa_id AND (v.vigente_desde, v.versao) > (SELECT w.vigente_desde, w.versao FROM fin_taxa_versao w WHERE w.taxa_id = a.taxa_id AND w.versao = a.taxa_versao))))`;
/**
 * O valor a receber `r`, com o último previsto `a`, que o cadastro mudou depois. A conferência cara (o cálculo de novo,
 * `fin_recebivel_calculo`) só roda depois da barata, e só para quem ela pega: o CASE obriga a ordem (o PostgreSQL não garante a
 * ordem de um AND; revisão do PR 785, B1: sem ela, o cálculo rodava para cada venda guardada, 12,5 s com um ano de vendas).
 */
const desatualizado = sql`(CASE WHEN ${taxaNovaGanha}
  THEN NOT EXISTS (SELECT 1 FROM fin_recebivel_calculo(r.id) c WHERE (c.taxa_id, c.taxa_versao) IS NOT DISTINCT FROM (a.taxa_id, a.taxa_versao))
  ELSE false END)`;

/** O lançamento pronto para tentar: sem falha, ou a espera depois da última já passou (30 minutos depois da 1ª, 2 horas depois das outras). */
const falhasDo = (alvo: unknown, agora: unknown) => sql<{ n: number; pronto: boolean }>`LATERAL (
  SELECT count(*)::int AS n,
    count(*) = 0 OR max(t.em) <= ${agora}::timestamptz - make_interval(mins => CASE count(*) WHEN 1 THEN ${ESPERA_DEPOIS_DA_FALHA_DO_RECEBIVEL_MINUTOS[0]}::int ELSE ${ESPERA_DEPOIS_DA_FALHA_DO_RECEBIVEL_MINUTOS[1]}::int END) AS pronto
  FROM fin_automatico_tentativa t WHERE t.origem = 'recebivel' AND t.alvo = ${alvo})`;

type Pendente = { lancamento: string; regras: string; fatos: string | null; recebiveis: string | null; n: number };

/** O que falta de um lançamento (dentro da trava dele): as vendas sem valor a receber (quantas e quanto) e os previstos a calcular de novo. */
async function faltaDoLancamento(trx: Banco, lancamentoId: string): Promise<{ n: number; valor: number; recalcular: number }> {
  const r = (
    await sql<{ n: number; valor: string; recalcular: number }>`
      SELECT (SELECT count(*)::int FROM fin_recebivel_fato f WHERE f.lancamento_id = ${lancamentoId}::bigint AND ${semRecebivel}) AS n,
        (SELECT coalesce(sum(f.bruto_centavos), 0)::text FROM fin_recebivel_fato f WHERE f.lancamento_id = ${lancamentoId}::bigint AND ${semRecebivel}) AS valor,
        fin_recebivel_pendentes(${lancamentoId}::bigint) - (SELECT count(*)::int FROM fin_recebivel_fato f WHERE f.lancamento_id = ${lancamentoId}::bigint AND ${semRecebivel}) AS recalcular`.execute(trx)
  ).rows[0]!;
  return { n: r.n, valor: Number(r.valor), recalcular: r.recalcular };
}

/** "do fechamento do caixa nº 12" / "da loja online de 29/12/2026" / "do totem de 29/12/2026". */
async function deOnde(db: Banco, lancamentoId: string): Promise<{ unidadeId: number; texto: string }> {
  const l = (await sql<{ unidade_id: number; origem_tipo: string; origem_id: string }>`SELECT unidade_id, origem_tipo, origem_id FROM fin_lancamento WHERE id = ${lancamentoId}::bigint`.execute(db)).rows[0]!;
  if (l.origem_tipo === "caixa_fechamento") return { unidadeId: l.unidade_id, texto: `do fechamento do caixa nº ${l.origem_id}` };
  const m = /^\d+-(\d{4})-(\d{2})-(\d{2})-(online|totem)$/.exec(l.origem_id);
  return { unidadeId: l.unidade_id, texto: m ? `${m[4] === "totem" ? "do totem" : "da loja online"} de ${m[3]}/${m[2]}/${m[1]}` : `do lançamento nº ${lancamentoId}` };
}

const quantos = (falta: { n: number; valor: number }) => `${falta.n === 1 ? "1 venda ou devolução" : `${falta.n} vendas e devoluções`}, ${reais(falta.valor)}`;

const avisar = async (trx: Banco, lancamentoId: string, tipo: keyof typeof TIPO_DO_AVISO_DO_RECEBIVEL, texto: (de: string) => string, falta: { n: number; valor: number; recalcular: number }) => {
  const o = await deOnde(trx, lancamentoId);
  return criarAlerta(trx, {
    unidadeId: o.unidadeId,
    paraCargos: CARGOS_DO_AVISO_DO_RECEBIVEL,
    tipo: TIPO_DO_AVISO_DO_RECEBIVEL[tipo],
    prioridade: "urgente",
    texto: textoDaConta(texto(o.texto), 480),
    dados: { lancamentoId, quantidade: falta.n, valorCentavos: falta.valor, recalcular: falta.recalcular },
  });
};

/**
 * Grava, dentro das travas, o que falta de um lançamento: o valor a receber (com o previsto 1) de cada venda ainda sem ele, e o
 * previsto seguinte dos que o cadastro mudou. Só os fatos e os valores a receber da volta (`fatos`, `recebiveis`); o que outro
 * worker já gravou fica de fora. As regras de taxa são travadas antes, em ordem (o cálculo vê o cadastro que já entrou).
 */
async function lancarDoLancamento(trx: Banco, p: Pendente): Promise<{ criados: number; recalculados: number }> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${travaDoLancamento(p.lancamento)}))`.execute(trx);
  for (const regra of [...new Set(p.regras.split(","))].sort()) {
    const [u, m, f] = regra.split(":");
    await travarRegra(trx, Number(u), m!, f!);
  }
  const fatos = (p.fatos ?? "")
    .split(",")
    .filter(Boolean)
    .map((x) => {
      const [fato, id] = x.split(":");
      return { fato: fato!, fato_id: Number(id) };
    });
  const recebiveis = (p.recebiveis ?? "").split(",").filter(Boolean);
  let criados = 0;
  if (fatos.length) {
    const novos = (
      await sql<{ id: string }>`
        INSERT INTO fin_recebivel (unidade_id, fato, fato_id, lancamento_id, maquininha, forma, bandeira, dia_da_venda, dia_do_fato, bruto_centavos)
        SELECT f.unidade_id, f.fato, f.fato_id, f.lancamento_id, f.maquininha, f.forma, f.bandeira, f.dia_da_venda, f.dia_do_fato, f.bruto_centavos
        FROM jsonb_to_recordset(${JSON.stringify(fatos)}::jsonb) AS x(fato text, fato_id integer)
        JOIN fin_recebivel_fato f ON f.fato = x.fato AND f.fato_id = x.fato_id
        WHERE f.lancamento_id = ${p.lancamento}::bigint AND ${semRecebivel}
        ORDER BY f.fato, f.fato_id
        RETURNING id::text AS id`.execute(trx)
    ).rows.map((r) => r.id);
    if (novos.length)
      await sql`INSERT INTO fin_recebivel_previsto (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista)
        SELECT n.id, 1, c.taxa_id, c.taxa_versao, c.taxa_centavos, c.liquido_centavos, c.data_prevista
        FROM unnest(${novos}::bigint[]) AS n(id) CROSS JOIN LATERAL fin_recebivel_calculo(n.id) c`.execute(trx);
    criados = novos.length;
  }
  let recalculados = 0;
  if (recebiveis.length) {
    const r = await sql`
      INSERT INTO fin_recebivel_previsto (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista, motivo)
      SELECT r.id, a.versao + 1, c.taxa_id, c.taxa_versao, c.taxa_centavos, c.liquido_centavos, c.data_prevista, ${MOTIVO_DO_RECALCULO}
      FROM fin_recebivel r CROSS JOIN ${ultimoPrevisto} a CROSS JOIN LATERAL fin_recebivel_calculo(r.id) c
      WHERE r.id = ANY(${recebiveis}::bigint[]) AND r.lancamento_id = ${p.lancamento}::bigint
        AND (a.taxa_id, a.taxa_versao) IS DISTINCT FROM (c.taxa_id, c.taxa_versao)`.execute(trx);
    recalculados = Number(r.numAffectedRows ?? 0);
  }
  return { criados, recalculados };
}

/**
 * A falha (fora da transação que falhou): registra a tentativa e, na 3ª, avisa uma vez. Não registra: nada mais falta do
 * lançamento (outro worker gravou), nem a falha que outro worker já contou nesta volta (a espera).
 */
export async function registrarFalhaDoRecebivel(db: Banco, lancamentoId: string, erro: unknown, agora: unknown = sql`clock_timestamp()`): Promise<void> {
  const texto = textoDaConta(erro instanceof Error ? erro.message : String(erro), 400) || "Erro sem mensagem.";
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${travaDoLancamento(lancamentoId)}))`.execute(trx);
    const falta = await faltaDoLancamento(trx, lancamentoId);
    if (falta.n + falta.recalcular === 0) return;
    const antes = (await sql<{ n: number; pronto: boolean }>`SELECT falhas.n, falhas.pronto FROM ${falhasDo(sql`${lancamentoId}::bigint`, agora)} falhas`.execute(trx)).rows[0]!;
    if (!antes.pronto) return;
    await sql`INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES ('recebivel', ${lancamentoId}::bigint, ${texto})`.execute(trx);
    if (antes.n + 1 < TENTATIVAS_DO_RECEBIVEL) return;
    if ((await sql`SELECT 1 FROM fin_automatico_aviso WHERE origem = 'recebivel' AND alvo = ${lancamentoId}::bigint AND tipo = 'falha'`.execute(trx)).rows.length) return;
    // O aviso diz só o que fazer; o erro técnico fica na tentativa. Não há valor a receber lançado à mão: o lançamento continua na fila.
    const avisoId = await avisar(
      trx,
      lancamentoId,
      "falhou",
      (de) =>
        falta.n > 0
          ? `As vendas no cartão ${de} não entraram em Valores a receber (${TENTATIVAS_DO_RECEBIVEL} tentativas com erro; ${quantos(falta)}). O sistema continua tentando a cada 2 horas e calcula cada venda uma vez só: não lance nada à mão. Avise o programador.`
          : `As vendas no cartão ${de} ainda não foram calculadas com a taxa cadastrada por último (${TENTATIVAS_DO_RECEBIVEL} tentativas com erro; ${falta.recalcular === 1 ? "1 venda" : `${falta.recalcular} vendas`}). O sistema continua tentando a cada 2 horas: não lance nada à mão nem cadastre a taxa de novo. Avise o programador.`,
      falta,
    );
    await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('recebivel', ${lancamentoId}::bigint, 'falha', ${avisoId}::bigint)`.execute(trx);
  });
}

/** O lançamento com venda no cartão sem valor a receber há mais de 24 horas (do lançamento, ou do começo, 0229): avisa uma vez que o sistema continua tentando. */
async function avisarDemorando(db: Banco, agora: unknown): Promise<number> {
  const demorando = (
    await sql<{ lancamento: string }>`
      SELECT f.lancamento_id::text AS lancamento
      FROM fin_recebivel_fato f JOIN fin_lancamento l ON l.id = f.lancamento_id CROSS JOIN fin_recebivel_inicio i
      WHERE ${semRecebivel}
        AND greatest(l.criado_em, i.desde) <= ${agora}::timestamptz - make_interval(hours => ${HORAS_PARA_AVISAR_DO_RECEBIVEL}::int)
        AND NOT EXISTS (SELECT 1 FROM fin_automatico_aviso a WHERE a.origem = 'recebivel' AND a.alvo = f.lancamento_id)
      GROUP BY f.lancamento_id ORDER BY f.lancamento_id LIMIT ${LANCAMENTOS_POR_VOLTA}`.execute(db)
  ).rows;
  let avisados = 0;
  for (const x of demorando) {
    avisados += await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${travaDoLancamento(x.lancamento)}))`.execute(trx);
      if ((await sql`SELECT 1 FROM fin_automatico_aviso WHERE origem = 'recebivel' AND alvo = ${x.lancamento}::bigint`.execute(trx)).rows.length) return 0;
      const falta = await faltaDoLancamento(trx, x.lancamento);
      if (falta.n === 0) return 0;
      const avisoId = await avisar(
        trx,
        x.lancamento,
        "demorando",
        (de) =>
          `As vendas no cartão ${de} ainda não entraram em Valores a receber (${quantos(falta)}). O sistema continua tentando e calcula cada venda uma vez só: não lance nada à mão. Se precisar do número agora, avise o programador.`,
        falta,
      );
      await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('recebivel', ${x.lancamento}::bigint, 'demora', ${avisoId}::bigint)`.execute(trx);
      return 1;
    });
  }
  return avisados;
}

/**
 * Uma volta do worker: o valor a receber de cada venda no cartão que entrou no financeiro (uma vez só) e o previsto de novo dos
 * que o cadastro das taxas mudou. `agora` (só para os testes): o instante da volta, para as esperas e as 24 horas.
 *
 * USO INTERNO, SEM PERMISSÃO: só o worker chama (nenhuma rota; `financeiro-rotas.teste.ts` confere).
 */
export async function lancarValoresAReceber(
  db: Banco,
  opcoes: { agora?: Date } = {},
): Promise<{ criados: number; recalculados: number; falhas: number; passageiras: number; atrasados: number }> {
  const feitos = { criados: 0, recalculados: 0, falhas: 0, passageiras: 0, atrasados: 0 };
  const erros = new ItensComErro();
  const agora = sql`coalesce(${opcoes.agora ? opcoes.agora.toISOString() : null}::timestamptz, clock_timestamp())`;
  // Os lançamentos com algo a fazer (as vendas sem valor a receber e os previstos que o cadastro mudou), os de menos falhas e
  // mais antigos primeiro.
  const pendentes = (
    await sql<Pendente>`
      WITH faltam AS (
        SELECT f.lancamento_id, f.unidade_id || ':' || f.maquininha || ':' || f.forma AS regra, f.fato || ':' || f.fato_id AS fato, NULL::text AS recebivel
        FROM fin_recebivel_fato f WHERE ${semRecebivel}),
      mudaram AS (
        SELECT r.lancamento_id, r.unidade_id || ':' || r.maquininha || ':' || r.forma AS regra, NULL::text AS fato, r.id::text AS recebivel
        FROM ${comPrevistoQueVale} WHERE ${desatualizado}),
      p AS (
        SELECT lancamento_id, string_agg(DISTINCT regra, ',') AS regras, string_agg(fato, ',') AS fatos, string_agg(recebivel, ',') AS recebiveis
        FROM (SELECT * FROM faltam UNION ALL SELECT * FROM mudaram) z GROUP BY lancamento_id)
      SELECT p.lancamento_id::text AS lancamento, p.regras, p.fatos, p.recebiveis, falhas.n
      FROM p CROSS JOIN ${falhasDo(sql`p.lancamento_id`, agora)} falhas
      WHERE falhas.pronto
      ORDER BY falhas.n, p.lancamento_id LIMIT ${LANCAMENTOS_POR_VOLTA}`.execute(db)
  ).rows;
  for (const p of pendentes) {
    try {
      const r = await db.transaction().execute((trx) => lancarDoLancamento(trx, p));
      feitos.criados += r.criados;
      feitos.recalculados += r.recalculados;
    } catch (erro) {
      if (falhaPassageira(erro)) {
        feitos.passageiras++;
        continue;
      }
      feitos.falhas++;
      await erros.tentar(`valores a receber do lançamento ${p.lancamento}`, () => registrarFalhaDoRecebivel(db, p.lancamento, erro, agora));
    }
  }
  await erros.tentar("valores a receber demorando", async () => {
    feitos.atrasados = await avisarDemorando(db, agora);
  });
  erros.conferir();
  return feitos;
}

// ---------------------------------------------------------------- a leitura

/** Roda as consultas uma depois da outra, na ordem, e devolve os resultados na mesma ordem. */
async function emSequencia<T extends (() => Promise<unknown>)[]>(consultas: [...T]): Promise<{ [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const r: unknown[] = [];
  for (const c of consultas) r.push(await c());
  return r as { [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

type LinhaDoValor = {
  id: string;
  fato: FatoDoRecebivel;
  maquininha: Maquininha;
  forma: FormaComTaxa;
  bandeira: string | null;
  pedido_id: number | null;
  dia_da_venda: string;
  dia_do_fato: string;
  bruto: string;
  taxa: string | null;
  liquido: string | null;
  data_prevista: string | null;
  versao: number;
  taxa_id: number | null;
  taxa_versao: number | null;
  empresa: string | null;
  taxa_milesimos: number | null;
  prazo_dias: number | null;
  vigente_desde: string | null;
};
const numeroOuNulo = (v: string | null) => (v === null ? null : Number(v));
const doValor = (x: LinhaDoValor): ValorAReceber => ({
  id: Number(x.id),
  fato: x.fato,
  maquininha: x.maquininha,
  forma: x.forma,
  bandeira: x.bandeira,
  pedidoId: x.pedido_id,
  diaDaVenda: x.dia_da_venda,
  diaDoFato: x.dia_do_fato,
  brutoCentavos: Number(x.bruto),
  taxaCentavos: numeroOuNulo(x.taxa),
  liquidoCentavos: numeroOuNulo(x.liquido),
  dataPrevista: x.data_prevista,
  taxa:
    x.taxa_id === null
      ? null
      : { taxaId: x.taxa_id, versao: x.taxa_versao!, empresa: x.empresa!, taxaMilesimos: x.taxa_milesimos!, prazoDias: x.prazo_dias!, vigenteDesde: x.vigente_desde! },
  versaoDoPrevisto: x.versao,
});

/** Os valores a receber da loja `u`, cada um com o previsto que vale (o da versão mais nova), filtrados por `onde` (apelidos `r`, `a`). */
const atuais = (u: number, onde: Fragmento) => sql`
  SELECT r.id::text AS id, r.fato, r.maquininha, r.forma, r.bandeira, f.pedido_id, to_char(r.dia_da_venda, 'YYYY-MM-DD') AS dia_da_venda,
    to_char(r.dia_do_fato, 'YYYY-MM-DD') AS dia_do_fato, r.bruto_centavos::text AS bruto, a.taxa_centavos::text AS taxa, a.liquido_centavos::text AS liquido,
    to_char(a.data_prevista, 'YYYY-MM-DD') AS data_prevista, a.versao, a.taxa_id, a.taxa_versao, v.empresa, v.taxa_milesimos, v.prazo_dias,
    to_char(v.vigente_desde, 'YYYY-MM-DD') AS vigente_desde
  FROM fin_recebivel_previsto a
  JOIN fin_recebivel r ON r.id = a.recebivel_id
  LEFT JOIN fin_taxa_versao v ON v.taxa_id = a.taxa_id AND v.versao = a.taxa_versao
  LEFT JOIN LATERAL (SELECT CASE WHEN r.fato IN ('pagamento', 'devolucao') THEN (SELECT p.pedido_id FROM pedido_pagamento p WHERE p.id = r.fato_id) END AS pedido_id) f ON true
  WHERE r.unidade_id = ${u} AND NOT EXISTS (SELECT 1 FROM fin_recebivel_previsto b WHERE b.recebivel_id = a.recebivel_id AND b.versao > a.versao) AND ${onde}`;

type Soma = { quantidade: number; bruto: string; taxa: string; liquido: string };
const daSoma = (s: Soma): SomaDoPrevisto => ({ quantidade: s.quantidade, brutoCentavos: Number(s.bruto), taxaCentavos: Number(s.taxa), liquidoCentavos: Number(s.liquido) });
const somas = sql`count(*)::int AS quantidade, coalesce(sum(z.bruto::bigint), 0)::text AS bruto, coalesce(sum(z.taxa::bigint), 0)::text AS taxa, coalesce(sum(z.liquido::bigint), 0)::text AS liquido`;

/**
 * Os valores a receber (`financeiro.ver`): pela data em que caem (`de` e `ate`; sem eles, de hoje até daqui a 45 dias, no dia da
 * loja), o bruto, a taxa e o líquido por dia e por forma, e cada um com a taxa usada; à parte, o que está SEM taxa cadastrada (de
 * qualquer dia: sem taxa não há data), nunca como zero de taxa; quantas vendas o sistema ainda está calculando; e, lidos da
 * fonte (H25), as faturas fechadas das empresas ainda em aberto e o que os funcionários devem hoje.
 */
export async function valoresAReceber(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<ValoresAReceber> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const p = validar(esquemaPeriodo, dados);
  const hoje = await hojeDaLoja(db, quem.unidadeId);
  const de = p.de ?? hoje;
  const ate = p.ate ?? maisDias(de, DIAS_PADRAO_DOS_VALORES);
  if (ate < de) throw new ErroDeRegra("dados_invalidos", "O fim vem antes do início.");
  if (ate > maisDias(de, DIAS_MAXIMOS_DOS_VALORES - 1)) throw new ErroDeRegra("dados_invalidos", `O período vai até ${DIAS_MAXIMOS_DOS_VALORES} dias.`);
  const u = quem.unidadeId;
  const noPeriodo = sql`a.data_prevista BETWEEN ${de}::date AND ${ate}::date`;
  const semTaxa = sql`a.taxa_id IS NULL`;
  // Uma consulta de cada vez (revisão do PR 785, L1): a leitura não ocupa várias conexões da gestão ao mesmo tempo.
  // O período somado UMA vez (revisão do PR 785, L2 do PR 12): o total, por dia e por forma numa consulta só (GROUPING SETS).
  const [somasDoPeriodo, itens, semTaxaTotal, semTaxaPorForma, semTaxaItens, calculando, faturas] = await emSequencia([
    () =>
      sql<Soma & { conjunto: number; dia: string | null; maquininha: Maquininha | null; forma: FormaComTaxa | null; bandeira: string | null }>`
      SELECT GROUPING(z.data_prevista, z.maquininha, z.forma, z.bandeira)::int AS conjunto, z.data_prevista AS dia, z.maquininha, z.forma, z.bandeira, ${somas}
      FROM (${atuais(u, noPeriodo)}) z
      GROUP BY GROUPING SETS ((), (z.data_prevista), (z.maquininha, z.forma, z.bandeira))
      ORDER BY conjunto, z.data_prevista, array_position(ARRAY['caixa', 'online', 'totem'], z.maquininha),
        array_position(ARRAY['debito', 'credito', 'vale_refeicao', 'vale_alimentacao'], z.forma), z.bandeira NULLS FIRST`.execute(db),
    () =>
      sql<LinhaDoValor>`SELECT * FROM (${atuais(u, noPeriodo)}) z ORDER BY z.data_prevista, z.id::bigint LIMIT ${VALORES_NO_MAXIMO + 1}`.execute(db),
    () =>
      sql<{ quantidade: number; bruto: string }>`SELECT count(*)::int AS quantidade, coalesce(sum(z.bruto::bigint), 0)::text AS bruto FROM (${atuais(u, semTaxa)}) z`.execute(db),
    () =>
      sql<{ maquininha: Maquininha; forma: FormaComTaxa; bandeira: string | null; quantidade: number; bruto: string; primeira: string; ultima: string }>`
      SELECT z.maquininha, z.forma, z.bandeira, count(*)::int AS quantidade, sum(z.bruto::bigint)::text AS bruto, min(z.dia_da_venda) AS primeira, max(z.dia_da_venda) AS ultima
      FROM (${atuais(u, semTaxa)}) z GROUP BY 1, 2, 3
      ORDER BY array_position(ARRAY['caixa', 'online', 'totem'], z.maquininha), array_position(ARRAY['debito', 'credito', 'vale_refeicao', 'vale_alimentacao'], z.forma), z.bandeira NULLS FIRST`.execute(db),
    () =>
      sql<LinhaDoValor>`SELECT * FROM (${atuais(u, semTaxa)}) z ORDER BY z.dia_da_venda, z.id::bigint LIMIT ${VALORES_NO_MAXIMO + 1}`.execute(db),
    () =>
      sql<{ n: number }>`
      SELECT (SELECT count(*)::int FROM fin_recebivel_fato f WHERE f.unidade_id = ${u} AND ${semRecebivel})
        + (SELECT count(*)::int FROM ${comPrevistoQueVale} WHERE r.unidade_id = ${u} AND ${desatualizado}) AS n`.execute(db),
    () =>
      sql<{ convenio_id: number; empresa: string; mes: string; total: string; quitado: string }>`
      SELECT x.* FROM (
        SELECT f.convenio_id, (SELECT v.empresa FROM convenio_versao v WHERE v.convenio_id = c.id ORDER BY v.versao DESC LIMIT 1) AS empresa, f.mes, f.total_centavos::text AS total,
          (SELECT coalesce(sum(q.valor_centavos), 0) FROM convenio_fatura_quitacao q
            WHERE q.fatura_id = f.id AND NOT EXISTS (SELECT 1 FROM convenio_fatura_quitacao_estorno e WHERE e.quitacao_id = q.id))::text AS quitado
        FROM convenio_fatura f JOIN convenio c ON c.id = f.convenio_id WHERE c.unidade_id = ${u}) x
      WHERE x.total::bigint > x.quitado::bigint ORDER BY x.mes, x.empresa, x.convenio_id`.execute(db),
  ]);
  // GROUPING: 15 = o total (nada agrupado); 7 = por dia (só o dia agrupado); 8 = por forma (maquininha, forma e bandeira).
  const linhas = somasDoPeriodo.rows;
  const total = linhas.find((x) => x.conjunto === 15) ?? { quantidade: 0, bruto: "0", taxa: "0", liquido: "0" };
  const porDia = linhas.filter((x) => x.conjunto === 7);
  const porForma = linhas.filter((x) => x.conjunto === 8);
  const funcionarios = await contasAReceberDosFuncionarios(db, ator, {});
  const devendo = funcionarios.contas.filter((c) => c.saldoCentavos > 0);
  return {
    de,
    ate,
    totais: daSoma(total),
    porDia: porDia.map((x): DiaDoPrevisto => ({ dia: x.dia!, ...daSoma(x) })),
    porForma: porForma.map((x): FormaDoPrevisto => ({ maquininha: x.maquininha!, forma: x.forma!, bandeira: x.bandeira, ...daSoma(x) })),
    itens: itens.rows.slice(0, VALORES_NO_MAXIMO).map(doValor),
    cortado: itens.rows.length > VALORES_NO_MAXIMO,
    semTaxa: {
      quantidade: semTaxaTotal.rows[0]!.quantidade,
      brutoCentavos: Number(semTaxaTotal.rows[0]!.bruto),
      porForma: semTaxaPorForma.rows.map(
        (x): SemTaxaDaForma => ({ maquininha: x.maquininha, forma: x.forma, bandeira: x.bandeira, quantidade: x.quantidade, brutoCentavos: Number(x.bruto), primeiraVenda: x.primeira, ultimaVenda: x.ultima }),
      ),
      itens: semTaxaItens.rows.slice(0, VALORES_NO_MAXIMO).map(doValor),
      cortado: semTaxaItens.rows.length > VALORES_NO_MAXIMO,
    },
    calculando: calculando.rows[0]!.n,
    faturasDasEmpresas: faturas.rows.map(
      (x): FaturaAReceber => ({ convenioId: x.convenio_id, empresa: x.empresa, mes: x.mes, totalCentavos: Number(x.total), quitadoCentavos: Number(x.quitado), emAbertoCentavos: Number(x.total) - Number(x.quitado) }),
    ),
    contasDosFuncionarios: { quantidade: devendo.length, saldoCentavos: devendo.reduce((s, c) => s + c.saldoCentavos, 0) },
  };
}
