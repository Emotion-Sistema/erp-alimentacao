/**
 * Contas a pagar, lançar (E30 PR 2; RC-15; decisão 0079, adendo do PR 2; migração 0197).
 *
 * - Lançar: fornecedor (o cadastro da E07, opcional), categoria do plano de contas (segundo nível, de custo, despesa ou
 *   investimento), descrição, mês de competência (H2) e as parcelas (vencimento, valor em centavos, a linha do boleto
 *   quando houver). O valor da conta é a soma das parcelas (o banco confere no fim da transação).
 * - Mudar: uma VERSÃO nova, inteira, com motivo; a que vale é a maior. Quem muda diz qual versão estava vendo: se outra
 *   pessoa mudou antes, a mudança é recusada (abra de novo). Nada diferente, nada gravado.
 * - Cancelar: um registro próprio, com motivo, uma vez só. A conta e as versões continuam (RC-17).
 * - Chave por envio (revisão do PR 700, L5): cada envio da tela leva uma chave sorteada; o mesmo envio repetido (clique
 *   duplo, reenvio atrasado) devolve o que já foi gravado e nunca grava de novo. A chave é única no banco.
 * - Boleto (H6): a linha digitável é conferida pelo padrão público (`boleto-comum.ts`); valor e vencimento que ela trouxer
 *   têm de bater com a parcela. Não paga nada.
 * - Anexos (H5): foto refeita em WebP (sem dados escondidos) ou PDF guardado como veio, até 5 MB, conferido pelo começo do
 *   arquivo; só para baixar, nunca aberto dentro da gestão. Até 5 por conta; o mesmo arquivo não duplica.
 *
 * Permissões (H3 e H26 do plano): ver com `financeiro.ver`; lançar, mudar, cancelar, anexar e conferir o boleto com
 * `financeiro.gerenciar` (sócios, administrador, financeiro e programador). A auditoria usa o alvo `fin_conta_pagar` (e
 * `fin_conta_pagar_anexo`): quem não tem `financeiro.ver` não vê os detalhes (regra `fin_` da 0079).
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { faturaDaConta } from "./financeiro-faturas";
import { lerLinhaDigitavel, type LeituraDoBoleto } from "./boleto-comum";
import { reais } from "./dinheiro-comum";
import { ErroDeRegra } from "./erros";
import {
  LIMITES_DA_CONTA_A_PAGAR as L,
  type AnexoDaConta,
  type BaixaDaConta,
  type PagoDaParcela,
  situacaoDaContaAPagar,
  type ContaAPagarNaLista,
  type DetalheDaContaAPagar,
  type ParcelaDaConta,
  type SituacaoDaContaAPagar,
  type VersaoDaContaAPagar,
  CODIGO_JA_GRAVADO,
  CODIGO_VERSAO_MUDOU,
  CATEGORIA_DA_FATURA,
  MENSAGEM_DA_FATURA_SEM_CANCELAR,
} from "./financeiro-contas-a-pagar-comum";
import type { DespesaFixaDaConta } from "./financeiro-despesas-fixas-comum";
import { formatoPelosBytes, refazerFoto, QUALIDADES } from "./fotos";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./boleto-comum";
export * from "./financeiro-contas-a-pagar-comum";

const MAIOR_ID = 2_147_483_647;
const ALVO = "fin_conta_pagar";
/** Quem lançou a conta da fatura, quando é um sócio, para quem não vê o movimento dos sócios (revisão do PR 813, L2). */
const RESTRITO_AOS_SOCIOS = "Restrito aos sócios";
const ALVO_DO_ANEXO = "fin_conta_pagar_anexo";

/** A foto do anexo: como a da nota de compra (comprida, letra miúda). */
const LIMITES_DA_FOTO = {
  ladoMaximo: 2000,
  ladoMinimo: 200,
  proporcaoMaxima: 10,
  gravadaMaxima: 2 * 1024 * 1024,
  detalheDemais: "Foto pesada demais (mais de 2 MB mesmo reduzida). Tire a foto de novo, mais de perto.",
};

// ---------------------------------------------------------------- campos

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
    // Metade de um caractere (emoji cortado ao meio): o banco recusaria com erro interno; aqui vira recusa clara.
    .refine(bemFormado, `${oQue} com caractere quebrado. Apague e digite de novo.`);
const id = (oQue: string) => z.number({ error: `${oQue} inválido.` }).int(`${oQue} inválido.`).min(1, `${oQue} inválido.`).max(MAIOR_ID, `${oQue} inválido.`);
const dataValida = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const data = (oQue: string) => z.string({ error: `${oQue} inválido.` }).regex(/^\d{4}-\d{2}-\d{2}$/, `${oQue} inválido.`).refine(dataValida, `${oQue} inválido.`);
const chave = z.string({ error: "Envio sem chave: recarregue a tela." }).regex(/^[0-9A-Za-z_-]{16,80}$/, "Envio sem chave: recarregue a tela.");
const motivo = texto("Motivo", L.motivoMinimo, L.motivoMaximo);

const esquemaParcela = z
  .object({
    vencimento: data("Vencimento"),
    valorCentavos: z.number({ error: "Valor inválido." }).int("Valor em centavos, sem vírgula.").min(1, "O valor é de pelo menos R$ 0,01.").max(L.valorMaximoCentavos, "Valor grande demais."),
    linhaDigitavel: z.string({ error: "Linha do boleto inválida." }).max(80, "Linha do boleto inválida.").nullable().optional(),
  })
  .strict();

const camposDaConta = {
  fornecedorId: id("Fornecedor").nullable().optional(),
  categoriaId: id("Categoria"),
  descricao: texto("Descrição", L.descricaoMinima, L.descricaoMaxima),
  competencia: z.string({ error: "Mês de competência inválido." }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês de competência inválido (AAAA-MM)."),
  parcelas: z.array(esquemaParcela, { error: "Informe as parcelas." }).min(1, "Informe pelo menos uma parcela.").max(L.parcelasMaximo, `No máximo ${L.parcelasMaximo} parcelas.`),
};

const esquemaLancar = z.object({ chave, ...camposDaConta }).strict();
const esquemaMudar = z.object({ id: id("Conta"), versao: z.number({ error: "Versão inválida." }).int().min(1).max(1000), chave, motivo, ...camposDaConta }).strict();
const esquemaCancelar = z.object({ id: id("Conta"), motivo }).strict();

type Campos = { fornecedorId: number | null; categoriaId: number; descricao: string; competencia: string; parcelas: ParcelaDaConta[] };

/** Chave repetida e regra do gatilho viram mensagem para a pessoa; o resto sobe como está. */
function traduzir(e: unknown): never {
  const erro = e as { code?: string; message?: string; constraint?: string };
  if (e instanceof ErroDeRegra) throw e;
  if (erro.code === "23505" && erro.constraint === "fin_conta_pagar_versao_chave_key") throw new ErroDeRegra("conflito", "Este envio já foi usado em outra conta. Recarregue a tela.");
  if (erro.code === "23505") throw new ErroDeRegra("conflito", "Já existe um registro igual.");
  if (erro.code === "23514" && erro.message && !erro.constraint) throw new ErroDeRegra("dados_invalidos", erro.message);
  if (erro.code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum valor está fora do permitido. Confira os campos.");
  if (erro.code === "23503") throw new ErroDeRegra("dados_invalidos", "Fornecedor ou categoria não encontrados.");
  throw e;
}

async function daUnidade(db: Banco, ator: Ator | null, acao: "financeiro.ver" | "financeiro.gerenciar" | "financeiro.contas_pagar_aprovar", alvo = ALVO, alvoId?: number) {
  const quem = await exigir(db, ator, acao, { tipo: alvo, ...(alvoId ? { id: alvoId } : {}) });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

async function hojeNaLoja(db: Banco, unidadeId: number): Promise<string> {
  return (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
}

const somarAnos = (dia: string, anos: number) => `${Number(dia.slice(0, 4)) + anos}${dia.slice(4)}`;

/** Confere o que o esquema não confere: datas, ordem das parcelas, soma, e o boleto de cada parcela. */
function conferirCampos(d: z.infer<typeof esquemaLancar> | z.infer<typeof esquemaMudar>, hoje: string): Campos {
  const limite = somarAnos(hoje, L.anosAFrente);
  if (`${d.competencia}-01` < "2020-01-01" || `${d.competencia}-01` > limite) throw new ErroDeRegra("dados_invalidos", "Mês de competência fora do permitido.");
  let soma = 0;
  let anterior = "";
  const parcelas: ParcelaDaConta[] = d.parcelas.map((p, i) => {
    const n = i + 1;
    if (p.vencimento < "2020-01-01" || p.vencimento > limite) throw new ErroDeRegra("dados_invalidos", `Parcela ${n}: vencimento fora do permitido.`);
    if (p.vencimento < anterior) throw new ErroDeRegra("dados_invalidos", "As parcelas vão em ordem de vencimento.");
    anterior = p.vencimento;
    soma += p.valorCentavos;
    let linha: string | null = null;
    if (p.linhaDigitavel && p.linhaDigitavel.trim()) {
      const leitura = lerLinhaDigitavel(p.linhaDigitavel, hoje);
      if ("erro" in leitura) throw new ErroDeRegra("dados_invalidos", `Parcela ${n}: ${leitura.erro}`);
      if (leitura.valorCentavos !== null && leitura.valorCentavos !== p.valorCentavos)
        throw new ErroDeRegra("dados_invalidos", `Parcela ${n}: o boleto diz ${reais(leitura.valorCentavos)}, e a parcela está com ${reais(p.valorCentavos)}.`);
      if (leitura.vencimento !== null && leitura.vencimento !== p.vencimento)
        throw new ErroDeRegra("dados_invalidos", `Parcela ${n}: o boleto vence em ${leitura.vencimento.split("-").reverse().join("/")}, e a parcela está com outra data.`);
      linha = leitura.linha;
    }
    return { numero: n, vencimento: p.vencimento, valorCentavos: p.valorCentavos, linhaDigitavel: linha };
  });
  if (soma > L.valorMaximoCentavos) throw new ErroDeRegra("dados_invalidos", "Valor grande demais.");
  return { fornecedorId: d.fornecedorId ?? null, categoriaId: d.categoriaId, descricao: d.descricao, competencia: d.competencia, parcelas };
}

const resumoDosCampos = (c: Campos) => ({
  fornecedorId: c.fornecedorId,
  categoriaId: c.categoriaId,
  descricao: c.descricao,
  competencia: c.competencia,
  valorCentavos: c.parcelas.reduce((s, p) => s + p.valorCentavos, 0),
  parcelas: c.parcelas.map((p) => ({ vencimento: p.vencimento, valorCentavos: p.valorCentavos, boleto: p.linhaDigitavel !== null })),
});

async function gravarVersao(trx: Banco, contaId: number, versao: number, c: Campos, motivoDaMudanca: string | null, chaveDoEnvio: string, por: number, unidadeId: number) {
  // A categoria da fatura do cartão é só da conta que nasce da fatura (revisão do PR 813, B2; o banco confere de novo).
  if (
    (await sql`SELECT 1 FROM fin_categoria g WHERE g.id = ${c.categoriaId} AND g.chave = ${CATEGORIA_DA_FATURA}
      AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar k WHERE k.id = ${contaId} AND k.origem = 'fatura')`.execute(trx)).rows.length
  )
    throw new ErroDeRegra("dados_invalidos", "A categoria \"Fatura do cartão de crédito\" é só da conta que nasce da fatura do cartão: escolha outra categoria.");
  const total = c.parcelas.reduce((s, p) => s + p.valorCentavos, 0);
  // O mesmo boleto não entra duas vezes (o gatilho da parcela confere, com uma trava por loja e boleto). As travas em ordem,
  // antes das parcelas: dois lançamentos com os mesmos boletos em outra ordem não se travam um ao outro.
  const linhas = [...new Set(c.parcelas.map((p) => p.linhaDigitavel).filter((l): l is string => l !== null))].sort();
  if (linhas.length !== c.parcelas.filter((p) => p.linhaDigitavel !== null).length) throw new ErroDeRegra("dados_invalidos", "Este boleto já está em outra parcela desta conta.");
  for (const l of linhas) await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_conta_pagar_boleto:${unidadeId}:${l}`}))`.execute(trx);
  const v = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${contaId}, ${versao}, ${c.fornecedorId}, ${c.categoriaId}, ${c.descricao}, ${`${c.competencia}-01`}::date, ${total}, ${c.parcelas.length}, ${motivoDaMudanca}, ${chaveDoEnvio}, ${por})
      RETURNING id`.execute(trx)
  ).rows[0]!;
  for (const p of c.parcelas)
    await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel)
      VALUES (${v.id}, ${p.numero}, ${p.vencimento}::date, ${p.valorCentavos}, ${p.linhaDigitavel})`.execute(trx);
}

/** A conta e a versão que já têm este envio (a chave), ou null. */
async function contaDoEnvio(trx: Banco, chaveDoEnvio: string): Promise<{ conta_id: number; unidade_id: number; versao: number; motivo: string | null } | null> {
  return (
    (
      await sql<{ conta_id: number; unidade_id: number; versao: number; motivo: string | null }>`
        SELECT v.conta_id, c.unidade_id, v.versao, v.motivo FROM fin_conta_pagar_versao v JOIN fin_conta_pagar c ON c.id = v.conta_id WHERE v.chave = ${chaveDoEnvio}`.execute(trx)
    ).rows[0] ?? null
  );
}

/**
 * O mesmo envio (a chave) só devolve o que já foi gravado se os dados forem os mesmos (revisão do PR 727, L5): a chave com
 * outros dados é recusada (409), para a tela não achar que gravou o que não gravou.
 */
async function conferirMesmoEnvio(trx: Banco, ja: { conta_id: number; versao: number; motivo: string | null }, campos: Campos, motivoDaMudanca: string | null) {
  const gravada = (await versoes(trx, [ja.conta_id])).find((v) => v.versao === ja.versao)!;
  if (JSON.stringify(camposDaVersao(gravada)) !== JSON.stringify(campos) || ja.motivo !== motivoDaMudanca)
    throw new ErroDeRegra("conflito", "Este lançamento já foi gravado com outros dados. Abra a conta de novo.", { codigo: CODIGO_JA_GRAVADO });
}
const travarEnvio = (trx: Banco, chaveDoEnvio: string) => sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_conta_pagar_envio:${chaveDoEnvio}`}))`.execute(trx);

// ---------------------------------------------------------------- lançar, mudar, cancelar

/** Lança uma conta a pagar. O mesmo envio (a chave) de novo devolve a conta já lançada, sem gravar outra. */
export async function lancarContaAPagar(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaLancar, dados);
  const campos = conferirCampos(d, await hojeNaLoja(db, quem.unidadeId));
  let contaId: number;
  try {
    contaId = await db.transaction().execute(async (trx) => {
      await travarEnvio(trx, d.chave);
      const ja = await contaDoEnvio(trx, d.chave);
      if (ja) {
        if (ja.unidade_id !== quem.unidadeId || ja.versao !== 1) throw new ErroDeRegra("conflito", "Este envio já foi usado em outra conta. Recarregue a tela.");
        await conferirMesmoEnvio(trx, ja, campos, null);
        return ja.conta_id;
      }
      const c = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES (${quem.unidadeId}, ${quem.usuarioId}) RETURNING id`.execute(trx)).rows[0]!;
      await gravarVersao(trx, c.id, 1, campos, null, d.chave, quem.usuarioId, quem.unidadeId);
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "financeiro.gerenciar", resultado: "permitido", alvoTipo: ALVO, alvoId: c.id, detalhes: { operacao: "lancar_conta_a_pagar", versao: 1, ...resumoDosCampos(campos) }, ip: quem.ip });
      return c.id;
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, contaId, quem);
}

/**
 * Muda a conta: grava a versão seguinte, inteira, com motivo. `versao` é a que a pessoa estava vendo: se já há outra
 * depois dela, recusa (abra de novo). O mesmo envio de novo devolve a conta sem gravar outra vez.
 */
export async function mudarContaAPagar(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaMudar, dados);
  const campos = conferirCampos(d, await hojeNaLoja(db, quem.unidadeId));
  try {
    await db.transaction().execute(async (trx) => {
      await travarEnvio(trx, d.chave);
      const ja = await contaDoEnvio(trx, d.chave);
      if (ja) {
        if (ja.conta_id !== d.id || ja.unidade_id !== quem.unidadeId) throw new ErroDeRegra("conflito", "Este envio já foi usado em outra conta. Recarregue a tela.");
        await conferirMesmoEnvio(trx, ja, campos, d.motivo);
        return;
      }
      const conta = (await sql<{ id: number }>`SELECT id FROM fin_conta_pagar WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      if ((await sql`SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = ${d.id}`.execute(trx)).rows.length)
        throw new ErroDeRegra("dados_invalidos", "A conta está cancelada: não muda mais.");
      const atual = (await versoes(trx, [d.id]))[0]!;
      if (atual.versao !== d.versao) throw new ErroDeRegra("conflito", "A conta mudou enquanto você editava. Abra de novo para ver a versão atual.", { codigo: CODIGO_VERSAO_MUDOU });
      const antes = camposDaVersao(atual);
      if (JSON.stringify(antes) === JSON.stringify(campos)) return;
      await gravarVersao(trx, d.id, atual.versao + 1, campos, d.motivo, d.chave, quem.usuarioId, quem.unidadeId);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: d.id,
        detalhes: { operacao: "mudar_conta_a_pagar", versao: atual.versao + 1, motivo: d.motivo, antes: resumoDosCampos(antes), depois: resumoDosCampos(campos) },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, d.id, quem);
}

/** Cancela a conta, com motivo. Já cancelada: devolve como está (o cancelamento é um só). */
export async function cancelarContaAPagar(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaCancelar, dados);
  try {
    await db.transaction().execute(async (trx) => {
      const conta = (await sql<{ id: number; origem: string }>`SELECT id, origem FROM fin_conta_pagar WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      // A conta da fatura não se cancela (revisão do PR 813, B2; o banco confere de novo).
      if (conta.origem === "fatura") throw new ErroDeRegra("conflito", MENSAGEM_DA_FATURA_SEM_CANCELAR);
      const r = await sql`INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES (${d.id}, ${d.motivo}, ${quem.usuarioId}) ON CONFLICT (conta_id) DO NOTHING`.execute(trx);
      if (!r.numAffectedRows) return;
      const atual = (await versoes(trx, [d.id]))[0]!;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: d.id,
        detalhes: { operacao: "cancelar_conta_a_pagar", versao: atual.versao, motivo: d.motivo, valorCentavos: atual.valorCentavos },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, d.id, quem);
}

/** Confere a linha do boleto sem gravar nada (a tela mostra o valor e o vencimento que ela traz). */
export async function conferirBoleto(db: Banco, ator: Ator | null, dados: unknown): Promise<LeituraDoBoleto> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(z.object({ linha: z.string({ error: "Digite a linha do boleto." }).max(80, "Linha do boleto inválida.") }).strict(), dados);
  const leitura = lerLinhaDigitavel(d.linha, await hojeNaLoja(db, quem.unidadeId));
  if ("erro" in leitura) throw new ErroDeRegra("dados_invalidos", leitura.erro);
  return leitura;
}

const esquemaAprovar = z.object({ id: id("Conta"), versao: z.number({ error: "Versão inválida." }).int("Versão inválida.").min(1, "Versão inválida.").max(1000, "Versão inválida.") }).strict();

/**
 * Aprova a conta (H3; resposta R3: "Só Sócios"; P1 respondida em 29/12/2026: "Programador aprova"). `versao` é a que a pessoa estava vendo:
 * se a conta mudou, recusa (a aprovação vale para uma versão; mudou depois, volta a "a aprovar"). Quem criou a conta ou gravou
 * qualquer versão dela não a aprova (D14). Aprovar de novo a mesma versão devolve a conta como está. O banco confere tudo de novo.
 */
export async function aprovarContaAPagar(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.contas_pagar_aprovar");
  const d = validar(esquemaAprovar, dados);
  try {
    await db.transaction().execute(async (trx) => {
      const conta = (await sql<{ id: number; criado_por: number }>`SELECT id, criado_por FROM fin_conta_pagar WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      if ((await sql`SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = ${d.id}`.execute(trx)).rows.length)
        throw new ErroDeRegra("dados_invalidos", "A conta está cancelada: não se aprova.");
      const atual = (await versoes(trx, [d.id]))[0];
      if (!atual) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      if (atual.versao !== d.versao) throw new ErroDeRegra("conflito", "A conta mudou enquanto você olhava. Abra de novo para aprovar a versão que vale agora.", { codigo: CODIGO_VERSAO_MUDOU });
      // Quem criou a conta ou gravou QUALQUER versão dela não aprova (revisão do PR 736, L2: o sócio que mudou o valor não aprova
      // o valor que ele mesmo pôs, mesmo que outra pessoa mexa depois só na descrição).
      const todas = await versoes(trx, [d.id]);
      if (quem.usuarioId === conta.criado_por || todas.some((v) => v.porId === quem.usuarioId))
        throw new ErroDeRegra("sem_permissao", "Quem lançou ou mudou a conta não a aprova: peça a outro sócio.");
      const r = await sql`INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES (${d.id}, ${d.versao}, ${quem.usuarioId}) ON CONFLICT (conta_id, versao) DO NOTHING`.execute(trx);
      if (!r.numAffectedRows) return;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.contas_pagar_aprovar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: d.id,
        detalhes: { operacao: "aprovar_conta_a_pagar", versao: d.versao, valorCentavos: atual.valorCentavos },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, d.id, quem);
}

// ---------------------------------------------------------------- ler

type LinhaDaVersao = {
  conta_id: number;
  versao: number;
  fornecedor_id: number | null;
  fornecedor: string | null;
  categoria_id: number;
  categoria: string;
  grupo: string;
  descricao: string;
  competencia: string;
  valor: string;
  motivo: string | null;
  por: string;
  por_id: number;
  em: string;
  parcelas: { numero: number; vencimento: string; valor: string; linha: string | null }[];
};

/** As versões das contas, da mais nova para a mais antiga em cada conta. */
async function versoes(db: Banco, contas: number[]): Promise<(VersaoDaContaAPagar & { contaId: number; porId: number })[]> {
  if (contas.length === 0) return [];
  const linhas = (
    await sql<LinhaDaVersao>`
      SELECT v.conta_id, v.versao, v.fornecedor_id, f.nome AS fornecedor, v.categoria_id, c.nome AS categoria, g.nome AS grupo, v.descricao,
        to_char(v.competencia, 'YYYY-MM') AS competencia, v.valor_centavos::text AS valor, v.motivo, u.nome AS por, v.por AS por_id,
        to_char(v.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em,
        (SELECT json_agg(json_build_object('numero', p.numero, 'vencimento', to_char(p.vencimento, 'YYYY-MM-DD'), 'valor', p.valor_centavos::text, 'linha', p.linha_digitavel) ORDER BY p.numero)
         FROM fin_conta_pagar_parcela p WHERE p.versao_id = v.id) AS parcelas
      FROM fin_conta_pagar_versao v
      JOIN fin_categoria c ON c.id = v.categoria_id JOIN fin_categoria g ON g.id = c.pai_id
      LEFT JOIN fornecedor f ON f.id = v.fornecedor_id
      JOIN usuario u ON u.id = v.por
      WHERE v.conta_id = ANY(${contas}::int[])
      ORDER BY v.conta_id, v.versao DESC`.execute(db)
  ).rows;
  return linhas.map((l) => ({
    contaId: l.conta_id,
    versao: l.versao,
    fornecedorId: l.fornecedor_id,
    fornecedor: l.fornecedor,
    categoriaId: l.categoria_id,
    categoria: l.categoria,
    grupo: l.grupo,
    descricao: l.descricao,
    competencia: l.competencia,
    valorCentavos: Number(l.valor),
    parcelas: (l.parcelas ?? []).map((p) => ({ numero: p.numero, vencimento: p.vencimento, valorCentavos: Number(p.valor), linhaDigitavel: p.linha })),
    motivo: l.motivo,
    por: l.por,
    porId: l.por_id,
    em: l.em,
  }));
}

const camposDaVersao = (v: VersaoDaContaAPagar): Campos => ({
  fornecedorId: v.fornecedorId,
  categoriaId: v.categoriaId,
  descricao: v.descricao,
  competencia: v.competencia,
  parcelas: v.parcelas.map((p) => ({ numero: p.numero, vencimento: p.vencimento, valorCentavos: p.valorCentavos, linhaDigitavel: p.linhaDigitavel })),
});

/** O aporte do sócio em vigor que pagou a conta `c` (D58): o nome do sócio e o dia (o mais antigo, se houver mais de um). */
const pagaPeloSocioSql = sql<string | null>`(SELECT s.nome FROM fin_socio_movimento m JOIN usuario s ON s.id = m.socio_id
  WHERE m.conta_pagar_id = c.id AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id) ORDER BY m.id LIMIT 1)`;
const diaDoSocioSql = sql<string | null>`(SELECT to_char(m.dia, 'YYYY-MM-DD') FROM fin_socio_movimento m
  WHERE m.conta_pagar_id = c.id AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id) ORDER BY m.id LIMIT 1)`;

async function despesaFixaDaConta(db: Banco, contaId: number): Promise<DespesaFixaDaConta | null> {
  const l = (
    await sql<{ id: number; descricao: string; mes: string; automatica: boolean; herdou: boolean; rateio: DespesaFixaDaConta["rateio"] | null }>`
      SELECT l.despesa_id AS id, v.descricao, to_char(l.mes, 'YYYY-MM') AS mes, l.automatica, l.despesa_aprovacao_id IS NOT NULL AS herdou,
        (SELECT json_agg(json_build_object('frente', r.frente, 'centesimos', r.centesimos)
           ORDER BY array_position(ARRAY['cozinha', 'cafeteria', 'delivery'], r.frente)) FROM fin_despesa_fixa_rateio r WHERE r.versao_id = v.id) AS rateio
      FROM fin_conta_pagar_despesa_fixa l JOIN fin_despesa_fixa_versao v ON v.id = l.despesa_versao_id WHERE l.conta_id = ${contaId}`.execute(db)
  ).rows[0];
  return l ? { id: l.id, descricao: l.descricao, mes: l.mes, automatica: l.automatica, herdouAprovacao: l.herdou, rateio: l.rateio ?? [] } : null;
}

async function montarDetalhe(db: Banco, unidadeId: number, contaId: number, quem: Pick<Ator, "usuarioId" | "cargoAtivo">): Promise<DetalheDaContaAPagar> {
  const conta = (
    await sql<{ id: number; origem: DetalheDaContaAPagar["origem"]; socio: string | null; socio_dia: string | null; entrada: string | null; criado_por: string; criado_por_id: number; criado_em: string; motivo: string | null; cancelou: string | null; cancelado_em: string | null }>`
      SELECT c.id, c.origem, ${pagaPeloSocioSql} AS socio, ${diaDoSocioSql} AS socio_dia, (SELECT k.movimento_id::text FROM fin_conta_pagar_compra k WHERE k.conta_id = c.id) AS entrada, u.nome AS criado_por, c.criado_por AS criado_por_id, to_char(c.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS criado_em,
        x.motivo, ux.nome AS cancelou, to_char(x.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS cancelado_em
      FROM fin_conta_pagar c JOIN usuario u ON u.id = c.criado_por
      LEFT JOIN fin_conta_pagar_cancelamento x ON x.conta_id = c.id LEFT JOIN usuario ux ON ux.id = x.por
      WHERE c.id = ${contaId} AND c.unidade_id = ${unidadeId}`.execute(db)
  ).rows[0];
  if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
  const todasAsVersoes = await versoes(db, [contaId]);
  const [atual, ...anteriores] = todasAsVersoes;
  const anexos = (
    await sql<{ id: number; tipo: "image/webp" | "application/pdf"; nome: string | null; bytes: number; por: string; em: string }>`
      SELECT a.id, a.tipo, a.nome, octet_length(a.conteudo) AS bytes, u.nome AS por, to_char(a.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em
      FROM fin_conta_pagar_anexo a JOIN usuario u ON u.id = a.por WHERE a.conta_id = ${contaId} ORDER BY a.id`.execute(db)
  ).rows;
  // Conta sem versão (o banco não deixa nascer assim; revisão do PR 727, L7): como se não existisse.
  if (!atual) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
  // A conta da fatura cujo primeiro valor é um movimento de sócio (a retirada no cartão; revisão do PR 813, L2): quem lançou é o
  // sócio, e quem não vê o movimento dos sócios não vê o nome dele (R6).
  const escondeQuemLancou =
    conta.origem === "fatura" &&
    !pode(quem.cargoAtivo, "financeiro.socios") &&
    (
      await sql<{ tipo: string }>`
        SELECT i.tipo FROM fin_cartao_fatura_item i JOIN fin_cartao_fatura_fechamento x ON x.fatura_id = i.fatura_id
        WHERE x.conta_pagar_id = ${contaId} AND i.valor_centavos > 0 ORDER BY i.id LIMIT 1`.execute(db)
    ).rows[0]?.tipo === "socio";
  const tirar = ({ contaId: _c, porId, ...v }: VersaoDaContaAPagar & { contaId: number; porId: number }): VersaoDaContaAPagar =>
    escondeQuemLancou && porId === conta.criado_por_id ? { ...v, por: RESTRITO_AOS_SOCIOS } : v;
  const cancelada = conta.motivo !== null;
  const aprovacoes = (
    await sql<{ versao: number; por: string; em: string }>`
      SELECT a.versao, u.nome AS por, to_char(a.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em
      FROM fin_conta_pagar_aprovacao a JOIN usuario u ON u.id = a.por WHERE a.conta_id = ${contaId} ORDER BY a.versao DESC`.execute(db)
  ).rows;
  const aprovacao = aprovacoes.find((a) => a.versao === atual.versao) ?? null;
  // Estorna quem registrou aquele pagamento OU os sócios e o programador (D23 com a leitura do coordenador; o banco confere).
  const estornaQualquer = pode(quem.cargoAtivo, "financeiro.contas_pagar_aprovar");
  // O pagamento pelo sócio não se estorna aqui: um sócio estorna o aporte (o pagamento sai junto; E30 PR 6b).
  const baixas: BaixaDaConta[] = (await baixasDasContas(db, [contaId])).map(({ contaId: _c, porId, ...b }) => ({
    ...b,
    podeEstornar: b.estorno === null && b.socio === null && pode(quem.cargoAtivo, "financeiro.gerenciar") && (porId === quem.usuarioId || estornaQualquer),
  }));
  const pagoPorParcela = pagoDasParcelas(atual, baixas);
  const situacao: SituacaoDaContaAPagar = situacaoDaContaAPagar({ cancelada, aprovada: aprovacao !== null, parcelas: pagoPorParcela });
  const emVigor = baixas.some((b) => b.estorno === null);
  return {
    id: conta.id,
    situacao,
    origem: conta.origem,
    // A entrada de mercadoria que gerou a conta (origem "compra", E30 PR 6).
    entradaId: conta.entrada === null ? null : Number(conta.entrada),
    // A despesa fixa e o mês, com o rateio da versão do modelo que gerou a conta (origem "despesa_fixa", E30 PR 7).
    despesaFixa: conta.origem === "despesa_fixa" ? await despesaFixaDaConta(db, contaId) : null,
    // Paga com o dinheiro do sócio (aporte em vigor; D58, com o pagamento gravado na conta pelo PR 6b).
    pagaPeloSocio: conta.socio && !cancelada ? { socio: conta.socio, dia: conta.socio_dia! } : null,
    // A fatura do cartão (origem "fatura", E30 PR 6b), com o que entrou nela (o movimento de sócio sem o nome para quem não o vê).
    fatura: conta.origem === "fatura" ? await faturaDaConta(db, unidadeId, contaId, pode(quem.cargoAtivo, "financeiro.socios")) : null,
    // A prestação do motoboy (origem "motoboy", E30 PR 8).
    prestacao:
      conta.origem === "motoboy"
        ? ((
            await sql<{ id: number; motoboy: string }>`
              SELECT p.id, u.nome AS motoboy FROM fin_conta_pagar_motoboy l JOIN entrega_prestacao p ON p.id = l.prestacao_id JOIN usuario u ON u.id = p.motoboy_id
              WHERE l.conta_id = ${contaId}`.execute(db)
          ).rows[0] ?? null)
        : null,
    atual: tirar(atual),
    anteriores: anteriores.map(tirar),
    anexos,
    cancelamento: cancelada ? { motivo: conta.motivo!, por: conta.cancelou!, em: conta.cancelado_em! } : null,
    criadoPor: escondeQuemLancou ? RESTRITO_AOS_SOCIOS : conta.criado_por,
    criadoEm: conta.criado_em,
    // Conta com pagamento em vigor não muda nem é cancelada (D20): estorne o pagamento antes.
    // Paga pelo sócio (aporte em vigor; revisão do PR 775, B1 e L3): nem muda, nem é cancelada, nem recebe pagamento.
    podeMudar: pode(quem.cargoAtivo, "financeiro.gerenciar") && !cancelada && !emVigor && !(conta.socio && !cancelada),
    aprovacao,
    aprovacoes,
    // Aprova quem tem a ação, a conta ainda a aprovar e a pessoa não criou a conta nem gravou nenhuma versão dela (D14).
    podeAprovar:
      situacao === "a_aprovar" &&
      pode(quem.cargoAtivo, "financeiro.contas_pagar_aprovar") &&
      quem.usuarioId !== conta.criado_por_id &&
      !todasAsVersoes.some((v) => v.porId === quem.usuarioId),
    baixas,
    pagoPorParcela,
    podePagar: pode(quem.cargoAtivo, "financeiro.gerenciar") && (situacao === "aprovada" || situacao === "paga_em_parte") && !conta.socio,
  };
}

type LinhaDaBaixa = {
  id: string;
  conta_id: number;
  versao: number;
  parcela: number;
  conta_financeira_id: number | null;
  por_id: number;
  conta_financeira: string | null;
  socio: string | null;
  na_entrada: boolean;
  fatura_id: string | null;
  fatura_fechamento: string | null;
  fatura_fechada: boolean | null;
  dia: string;
  principal: string;
  juros: string;
  multa: string;
  desconto: string;
  comprovante_tipo: "image/webp" | "application/pdf" | null;
  comprovante_nome: string | null;
  por: string;
  em: string;
  estorno_motivo: string | null;
  estorno_por: string | null;
  estorno_em: string | null;
};

/** Os pagamentos das contas (com os estornados), do mais novo para o mais antigo. */
async function baixasDasContas(db: Banco, contas: number[]): Promise<(Omit<BaixaDaConta, "podeEstornar"> & { contaId: number; porId: number })[]> {
  if (contas.length === 0) return [];
  const linhas = (
    await sql<LinhaDaBaixa>`
      SELECT b.id, b.conta_id, b.versao, b.parcela, b.conta_financeira_id, f.nome AS conta_financeira, s.nome AS socio, b.entrada_id IS NOT NULL AS na_entrada,
        fi.fatura_id::text AS fatura_id, to_char(fa.fechamento, 'YYYY-MM-DD') AS fatura_fechamento,
        CASE WHEN fi.fatura_id IS NOT NULL THEN EXISTS (SELECT 1 FROM fin_cartao_fatura_fechamento fx WHERE fx.fatura_id = fi.fatura_id) END AS fatura_fechada,
        to_char(b.dia, 'YYYY-MM-DD') AS dia,
        b.principal_centavos::text AS principal, b.juros_centavos::text AS juros, b.multa_centavos::text AS multa, b.desconto_centavos::text AS desconto,
        k.tipo AS comprovante_tipo, k.nome AS comprovante_nome, u.nome AS por, b.por AS por_id, to_char(b.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em,
        e.motivo AS estorno_motivo, ue.nome AS estorno_por, to_char(e.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS estorno_em
      FROM fin_conta_pagar_baixa b
      -- O pagamento pelo sócio não tem conta do financeiro (E30 PR 6b): o nome do sócio do aporte.
      LEFT JOIN fin_conta f ON f.id = b.conta_financeira_id
      LEFT JOIN fin_socio_movimento sm ON sm.id = b.socio_movimento_id LEFT JOIN usuario s ON s.id = sm.socio_id
      LEFT JOIN fin_cartao_fatura_item fi ON fi.tipo = 'pagamento' AND fi.baixa_id = b.id LEFT JOIN fin_cartao_fatura fa ON fa.id = fi.fatura_id
      JOIN usuario u ON u.id = b.por
      LEFT JOIN fin_conta_pagar_baixa_comprovante k ON k.baixa_id = b.id
      LEFT JOIN fin_conta_pagar_baixa_estorno e ON e.baixa_id = b.id
      LEFT JOIN usuario ue ON ue.id = e.por
      WHERE b.conta_id = ANY(${contas}::int[])
      ORDER BY b.id DESC`.execute(db)
  ).rows;
  return linhas.map((l) => {
    const principal = Number(l.principal);
    const juros = Number(l.juros);
    const multa = Number(l.multa);
    const desconto = Number(l.desconto);
    return {
      id: Number(l.id),
      contaId: l.conta_id,
      porId: l.por_id,
      versao: l.versao,
      parcela: l.parcela,
      contaFinanceiraId: l.conta_financeira_id,
      contaFinanceira: l.conta_financeira ?? `Dinheiro do sócio ${l.socio ?? ""}`.trim(),
      socio: l.conta_financeira_id === null ? (l.socio ?? "") : null,
      naEntrada: l.na_entrada,
      fatura: l.fatura_id ? { id: Number(l.fatura_id), fechamento: l.fatura_fechamento!, fechada: l.fatura_fechada === true } : null,
      dia: l.dia,
      principalCentavos: principal,
      jurosCentavos: juros,
      multaCentavos: multa,
      descontoCentavos: desconto,
      totalCentavos: principal + juros + multa - desconto,
      comprovante: l.comprovante_tipo ? { tipo: l.comprovante_tipo, nome: l.comprovante_nome ?? `comprovante-${l.id}${l.comprovante_tipo === "application/pdf" ? ".pdf" : ".webp"}` } : null,
      por: l.por,
      em: l.em,
      estorno: l.estorno_motivo !== null ? { motivo: l.estorno_motivo, por: l.estorno_por!, em: l.estorno_em! } : null,
    };
  });
}

/** O que está pago de cada parcela da versão mostrada: só os pagamentos em vigor dessa versão. */
function pagoDasParcelas(v: VersaoDaContaAPagar, baixas: readonly Pick<BaixaDaConta, "versao" | "parcela" | "principalCentavos" | "estorno">[]): PagoDaParcela[] {
  return v.parcelas.map((p) => {
    const pago = baixas.filter((b) => b.versao === v.versao && b.parcela === p.numero && b.estorno === null).reduce((s, b) => s + b.principalCentavos, 0);
    return { numero: p.numero, valorCentavos: p.valorCentavos, pagoCentavos: pago, faltaCentavos: Math.max(p.valorCentavos - pago, 0) };
  });
}

/** Uma conta, com as versões, as parcelas, os anexos (sem o arquivo) e o cancelamento. */
export async function verContaAPagar(db: Banco, ator: Ator | null, dados: { id: number }): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.ver", ALVO, dados.id > 0 ? dados.id : undefined);
  if (!Number.isSafeInteger(dados.id) || dados.id <= 0 || dados.id > MAIOR_ID) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
  return montarDetalhe(db, quem.unidadeId, dados.id, quem);
}

const esquemaLista = z
  .object({
    // "em_aberto": tudo que falta pagar (a aprovar, aprovada e paga em parte), para a agenda da tela.
    situacao: z.enum(["a_aprovar", "aprovada", "paga_em_parte", "paga", "cancelada", "em_aberto"], { error: "Situação inválida." }).optional(),
    limite: z
      .string()
      .regex(/^[0-9]{1,3}$/, "Limite inválido.")
      .transform(Number)
      .refine((n) => n >= 1 && n <= 500, "Limite inválido.")
      .optional(),
  })
  .strict();

/** As contas da loja, da mais nova para a mais antiga, com a versão que vale. */
export async function listarContasAPagar(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<{ contas: ContaAPagarNaLista[]; podeMudar: boolean; maisContas: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const d = validar(esquemaLista, dados);
  // A situação calculada NA consulta, antes do limite (revisão do PR 740, L1): o corte de N contas nunca esconde a conta da
  // situação pedida. A mesma regra de `situacaoDaContaAPagar` (comum): cancelada; paga (toda parcela da versão que vale paga
  // com os pagamentos em vigor); paga em parte (algum pagamento); aprovada; a aprovar.
  const situacaoSql = sql`(
    SELECT CASE
      WHEN x.conta_id IS NOT NULL THEN 'cancelada'
      WHEN bool_and(pg.pago >= pg.valor) THEN 'paga'
      WHEN bool_or(pg.pago > 0) THEN 'paga_em_parte'
      WHEN EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao ap WHERE ap.conta_id = c.id AND ap.versao = max(pg.versao)) THEN 'aprovada'
      ELSE 'a_aprovar' END
    FROM (
      SELECT v.versao, p.valor_centavos AS valor,
        coalesce((SELECT sum(b.principal_centavos) FROM fin_conta_pagar_baixa b WHERE b.conta_id = c.id AND b.versao = v.versao AND b.parcela = p.numero
          AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)), 0) AS pago
      FROM fin_conta_pagar_versao v JOIN fin_conta_pagar_parcela p ON p.versao_id = v.id
      WHERE v.conta_id = c.id AND v.versao = (SELECT max(v2.versao) FROM fin_conta_pagar_versao v2 WHERE v2.conta_id = c.id)
    ) pg)`;
  // O vencimento mais antigo que ainda falta pagar (a ordem de "em aberto"; revisão do PR 748, L2).
  const maisAntigaSql = sql`(
    SELECT min(p.vencimento) FROM fin_conta_pagar_versao v JOIN fin_conta_pagar_parcela p ON p.versao_id = v.id
    WHERE v.conta_id = c.id AND v.versao = (SELECT max(v2.versao) FROM fin_conta_pagar_versao v2 WHERE v2.conta_id = c.id)
      AND p.valor_centavos > coalesce((SELECT sum(b.principal_centavos) FROM fin_conta_pagar_baixa b WHERE b.conta_id = c.id AND b.versao = v.versao
        AND b.parcela = p.numero AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)), 0))`;
  const limite = d.limite ?? 200;
  const situacoes =
    d.situacao === undefined ? null : d.situacao === "em_aberto" ? ["a_aprovar", "aprovada", "paga_em_parte"] : [d.situacao];
  const contas = (
    await sql<{ id: number; cancelada: boolean; aprovadas: number[]; anexos: number; socio: string | null; socio_dia: string | null }>`
      SELECT q.id, q.cancelada, q.aprovadas, q.anexos, q.socio, q.socio_dia FROM (
        SELECT c.id, x.conta_id IS NOT NULL AS cancelada,
          ${pagaPeloSocioSql} AS socio, ${diaDoSocioSql} AS socio_dia,
          ARRAY(SELECT ap.versao FROM fin_conta_pagar_aprovacao ap WHERE ap.conta_id = c.id) AS aprovadas,
          (SELECT count(*)::int FROM fin_conta_pagar_anexo a WHERE a.conta_id = c.id) AS anexos,
          ${situacaoSql} AS situacao,
          ${maisAntigaSql} AS mais_antiga
        FROM fin_conta_pagar c LEFT JOIN fin_conta_pagar_cancelamento x ON x.conta_id = c.id
        WHERE c.unidade_id = ${quem.unidadeId}
      ) q
      WHERE ${situacoes === null ? sql`true` : sql`q.situacao = ANY(${situacoes}::text[])`}
      ${
        // Em aberto: o corte fica com as MAIS ANTIGAS (as mais atrasadas primeiro), nunca com as mais novas (revisão do PR 748,
        // L2). As outras leituras: a mais nova primeiro. Uma a mais que o limite diz se ficou conta de fora.
        d.situacao === "em_aberto" ? sql`ORDER BY q.mais_antiga ASC NULLS LAST, q.id ASC` : sql`ORDER BY q.id DESC`
      } LIMIT ${limite + 1}`.execute(db)
  ).rows;
  const maisContas = contas.length > limite;
  if (maisContas) contas.length = limite;
  const baixasDaLista = await baixasDasContas(
    db,
    contas.map((c) => c.id),
  );
  const atuais = new Map<number, VersaoDaContaAPagar>();
  for (const v of await versoes(
    db,
    contas.map((c) => c.id),
  ))
    if (!atuais.has(v.contaId)) atuais.set(v.contaId, v);
  return {
    // Conta sem versão ou sem parcela (o banco não deixa nascer assim; revisão do PR 727, L7): fica fora da lista, sem quebrá-la.
    contas: contas.flatMap((c) => {
      const v = atuais.get(c.id);
      if (!v || v.parcelas.length === 0) return [];
      // "Aprovada" pela versão MOSTRADA (revisão do PR 736, L1): as versões e as aprovações vêm de duas leituras; se a conta mudou
      // entre elas, a versão nova (ainda sem aprovação) aparece "a aprovar", nunca "aprovada". Quem paga (PR 4) confere a
      // aprovação no banco, com a conta travada, nunca pela lista.
      const pagos = pagoDasParcelas(
        v,
        baixasDaLista.filter((b) => b.contaId === c.id),
      );
      const situacao: SituacaoDaContaAPagar = situacaoDaContaAPagar({ cancelada: c.cancelada, aprovada: c.aprovadas.includes(v.versao), parcelas: pagos });
      // O filtro da situação foi feito na primeira leitura; a conta que mudou entre as duas fica de fora do filtro dela.
      if (situacoes !== null && !situacoes.includes(situacao)) return [];
      return [{
        id: c.id,
        situacao,
        versao: v.versao,
        fornecedor: v.fornecedor,
        categoria: v.categoria,
        descricao: v.descricao,
        competencia: v.competencia,
        valorCentavos: v.valorCentavos,
        parcelas: v.parcelas.length,
        primeiroVencimento: v.parcelas[0]!.vencimento,
        anexos: c.anexos,
        pagoCentavos: pagos.reduce((soma, x) => soma + x.pagoCentavos, 0),
        faltaCentavos: situacao === "cancelada" ? 0 : pagos.reduce((soma, x) => soma + x.faltaCentavos, 0),
        proximoVencimento: situacao === "cancelada" ? null : (v.parcelas.find((p, i) => pagos[i]!.faltaCentavos > 0)?.vencimento ?? null),
        emAberto: situacao === "cancelada" ? [] : v.parcelas.flatMap((p, i) => (pagos[i]!.faltaCentavos > 0 ? [{ numero: p.numero, vencimento: p.vencimento, faltaCentavos: pagos[i]!.faltaCentavos }] : [])),
        pagaPeloSocio: c.socio && situacao !== "cancelada" ? { socio: c.socio, dia: c.socio_dia! } : null,
      }];
    }),
    podeMudar: pode(quem.cargoAtivo, "financeiro.gerenciar"),
    maisContas,
  };
}

// ---------------------------------------------------------------- anexos

const nomeDoArquivo = z
  .string({ error: "Nome do arquivo inválido." })
  .trim()
  .min(1, "Nome do arquivo inválido.")
  .max(L.nomeDoArquivoMaximo, "Nome do arquivo comprido demais.")
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\u0000-\u001f\u007f/\\]/.test(v), "Nome do arquivo inválido.")
  .refine(bemFormado, "Nome do arquivo com caractere quebrado. Mude o nome do arquivo e envie de novo.")
  .nullable()
  .optional();

const esquemaAnexo = z
  .object({
    contaId: id("Conta"),
    arquivo: z.string({ error: "Envie o arquivo." }).min(1, "Envie o arquivo."),
    nome: nomeDoArquivo,
  })
  .strict();

type ArquivoPronto = { tipo: "image/webp" | "application/pdf"; conteudo: Buffer; largura: number | null; altura: number | null; sha256: string; nome: string | null };

/**
 * O arquivo como vai ser guardado (anexo da conta e comprovante do pagamento): foto refeita em WebP; PDF como veio, conferido
 * pelo começo ("%PDF-"), até 5 MB; outro arquivo, recusado. O nome termina com a extensão do que foi guardado.
 */
async function prepararArquivo(arquivo: string, nome: string | null | undefined): Promise<ArquivoPronto> {
  const original = decodificar(arquivo);
  let gravar: Omit<ArquivoPronto, "sha256" | "nome">;
  if (ehPdf(original)) {
    if (original.length > L.pdfBytesMaximo) throw new ErroDeRegra("dados_invalidos", "PDF grande demais: o máximo é 5 MB.");
    gravar = { tipo: "application/pdf", conteudo: original, largura: null, altura: null };
  } else if (formatoPelosBytes(original)) {
    const foto = await refazerFoto(original, QUALIDADES, LIMITES_DA_FOTO);
    gravar = { tipo: "image/webp", conteudo: foto.conteudo, largura: foto.largura, altura: foto.altura };
  } else throw new ErroDeRegra("dados_invalidos", "Envie uma foto (JPEG, PNG ou WebP) ou um PDF.");
  // O nome termina sempre com a extensão do que foi guardado (revisão do PR 727, L4): "nota.html" com PDF vira "nota.pdf";
  // "boleto.jpg" refeito vira "boleto.webp". Quem baixa nunca recebe um nome que finge outro tipo.
  const extensao = gravar.tipo === "application/pdf" ? ".pdf" : ".webp";
  // O corte conta caracteres inteiros (revisão do PR 727, N1): cortar no meio de um emoji deixaria metade dele e daria erro.
  const nomeGravado = nome ? `${[...(nome.replace(/\.[^.]*$/, "").trim() || "anexo")].slice(0, L.nomeDoArquivoMaximo - extensao.length).join("")}${extensao}` : null;
  return { ...gravar, sha256: createHash("sha256").update(gravar.conteudo).digest("hex"), nome: nomeGravado };
}

function decodificar(base64: string): Buffer {
  const limpo = base64.replace(/\s+/g, "");
  // A foto vai até 8 MB antes de refeita; o PDF, até 5 MB (conferido depois).
  if (limpo.length > Math.ceil((8 * 1024 * 1024) / 3) * 4) throw new ErroDeRegra("dados_invalidos", "Arquivo grande demais: foto até 8 MB, PDF até 5 MB.");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(limpo) || limpo.length % 4 !== 0) throw new ErroDeRegra("dados_invalidos", "Arquivo inválido.");
  return Buffer.from(limpo, "base64");
}

const ehPdf = (b: Uint8Array) => b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d;

/**
 * Anexa a foto ou o PDF do boleto ou da nota. Foto: refeita em WebP. PDF: guardado como veio, conferido pelo começo
 * ("%PDF-"), até 5 MB. Outro arquivo: recusado. O mesmo arquivo de novo devolve o que já está.
 */
export async function anexarNaContaAPagar(db: Banco, ator: Ator | null, dados: unknown): Promise<AnexoDaConta & { repetido: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar", ALVO_DO_ANEXO);
  const d = validar(esquemaAnexo, dados);
  const gravar = await prepararArquivo(d.arquivo, d.nome);
  const { sha256, nome: nomeGravado } = gravar;
  try {
    return await db.transaction().execute(async (trx) => {
      const conta = (await sql<{ id: number }>`SELECT id FROM fin_conta_pagar WHERE id = ${d.contaId} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      const ja = (await sql<{ id: number }>`SELECT id FROM fin_conta_pagar_anexo WHERE conta_id = ${d.contaId} AND sha256 = ${sha256}`.execute(trx)).rows[0];
      let anexoId = ja?.id;
      if (!anexoId) {
        anexoId = (
          await sql<{ id: number }>`
            INSERT INTO fin_conta_pagar_anexo (conta_id, tipo, conteudo, largura, altura, sha256, nome, por)
            VALUES (${d.contaId}, ${gravar.tipo}, ${gravar.conteudo}, ${gravar.largura}, ${gravar.altura}, ${sha256}, ${nomeGravado}, ${quem.usuarioId}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await auditar(trx, {
          usuarioId: quem.usuarioId,
          acao: "financeiro.gerenciar",
          resultado: "permitido",
          alvoTipo: ALVO_DO_ANEXO,
          alvoId: anexoId,
          detalhes: { operacao: "anexar_na_conta_a_pagar", contaId: d.contaId, tipo: gravar.tipo, bytes: gravar.conteudo.length, nome: nomeGravado },
          ip: quem.ip,
        });
      }
      const a = (
        await sql<AnexoDaConta>`
          SELECT a.id, a.tipo, a.nome, octet_length(a.conteudo) AS bytes, u.nome AS por, to_char(a.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em
          FROM fin_conta_pagar_anexo a JOIN usuario u ON u.id = a.por WHERE a.id = ${anexoId}`.execute(trx)
      ).rows[0]!;
      return { ...a, repetido: Boolean(ja) };
    });
  } catch (e) {
    traduzir(e);
  }
}

/** O arquivo de um anexo, para quem vê o financeiro da loja dele. */
export async function arquivoDoAnexoDaConta(db: Banco, ator: Ator | null, texto: string | null): Promise<{ conteudo: Buffer; tipo: string; nome: string; sha256: string }> {
  const quem = await daUnidade(db, ator, "financeiro.ver", ALVO_DO_ANEXO);
  const anexoId = typeof texto === "string" && /^[1-9][0-9]{0,9}$/.test(texto) && Number(texto) <= MAIOR_ID ? Number(texto) : 0;
  const a = anexoId
    ? (
        await sql<{ conteudo: Buffer; tipo: string; nome: string | null; sha256: string }>`
          SELECT a.conteudo, a.tipo, a.nome, a.sha256 FROM fin_conta_pagar_anexo a JOIN fin_conta_pagar c ON c.id = a.conta_id
          WHERE a.id = ${anexoId} AND c.unidade_id = ${quem.unidadeId}`.execute(db)
      ).rows[0]
    : undefined;
  if (!a) throw new ErroDeRegra("nao_encontrado", "Anexo não encontrado.");
  const padrao = a.tipo === "application/pdf" ? `anexo-${anexoId}.pdf` : `anexo-${anexoId}.webp`;
  return { conteudo: a.conteudo, tipo: a.tipo, nome: a.nome ?? padrao, sha256: a.sha256 };
}

// ---------------------------------------------------------------- pagar (baixa) e estornar

const ALVO_DA_BAIXA = "fin_conta_pagar_baixa";
const centavos = (oQue: string, min: number) =>
  z
    .number({ error: `${oQue} inválido.` })
    .int(`${oQue} em centavos, sem vírgula.`)
    .min(min, min > 0 ? `${oQue}: pelo menos R$ 0,01.` : `${oQue} inválido.`)
    .max(L.valorMaximoCentavos, `${oQue} grande demais.`);

const esquemaPagar = z
  .object({
    chave,
    id: id("Conta"),
    versao: z.number({ error: "Versão inválida." }).int("Versão inválida.").min(1, "Versão inválida.").max(1000, "Versão inválida."),
    parcela: z.number({ error: "Parcela inválida." }).int("Parcela inválida.").min(1, "Parcela inválida.").max(L.parcelasMaximo, "Parcela inválida."),
    contaFinanceiraId: id("Conta de onde saiu o dinheiro"),
    dia: data("Dia do pagamento"),
    valorCentavos: centavos("Valor pago da parcela", 1),
    jurosCentavos: centavos("Juros", 0).optional(),
    multaCentavos: centavos("Multa", 0).optional(),
    descontoCentavos: centavos("Desconto", 0).optional(),
    comprovante: z.object({ arquivo: z.string({ error: "Envie o arquivo." }).min(1, "Envie o arquivo."), nome: nomeDoArquivo }).strict().nullable().optional(),
  })
  .strict()
  .refine((d) => (d.descontoCentavos ?? 0) <= d.valorCentavos, "O desconto não passa do valor pago da parcela.");

const esquemaEstornar = z.object({ baixaId: z.number({ error: "Pagamento inválido." }).int("Pagamento inválido.").min(1, "Pagamento inválido.").max(Number.MAX_SAFE_INTEGER, "Pagamento inválido."), motivo }).strict();

/**
 * Registra o pagamento de uma parcela (a baixa; o pagamento em si é feito no aplicativo do banco). Só conta aprovada (a versão
 * que vale; o banco confere com a conta travada, nunca pela lista). `versao` é a que a pessoa via. Pagamento parcial: o resto
 * fica em aberto. A chave do envio: o mesmo envio de novo devolve a conta; a mesma chave com outros dados é recusada (409).
 */
export async function pagarContaAPagar(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar", ALVO_DA_BAIXA);
  const d = validar(esquemaPagar, dados);
  if (d.dia < "2020-01-01" || d.dia > (await hojeNaLoja(db, quem.unidadeId))) throw new ErroDeRegra("dados_invalidos", "O pagamento é de hoje ou de um dia que já passou.");
  const comprovante = d.comprovante ? await prepararArquivo(d.comprovante.arquivo, d.comprovante.nome) : null;
  const valores = { principal: d.valorCentavos, juros: d.jurosCentavos ?? 0, multa: d.multaCentavos ?? 0, desconto: d.descontoCentavos ?? 0 };
  let aviso: string | undefined;
  try {
    await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_conta_pagar_baixa_envio:${d.chave}`}))`.execute(trx);
      const ja = (
        await sql<{ conta_id: number; versao: number; parcela: number; conta_financeira_id: number; dia: string; principal: string; juros: string; multa: string; desconto: string; sha: string | null; unidade_id: number; estornado_por: string | null; estornado_em: string | null }>`
          SELECT b.conta_id, b.versao, b.parcela, b.conta_financeira_id, to_char(b.dia, 'YYYY-MM-DD') AS dia, b.principal_centavos::text AS principal,
            b.juros_centavos::text AS juros, b.multa_centavos::text AS multa, b.desconto_centavos::text AS desconto, k.sha256 AS sha, c.unidade_id,
            ue.nome AS estornado_por, to_char(e.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS estornado_em
          FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar c ON c.id = b.conta_id LEFT JOIN fin_conta_pagar_baixa_comprovante k ON k.baixa_id = b.id
          LEFT JOIN fin_conta_pagar_baixa_estorno e ON e.baixa_id = b.id LEFT JOIN usuario ue ON ue.id = e.por
          WHERE b.chave = ${d.chave}`.execute(trx)
      ).rows[0];
      if (ja) {
        const igual =
          ja.unidade_id === quem.unidadeId &&
          ja.conta_id === d.id &&
          ja.versao === d.versao &&
          ja.parcela === d.parcela &&
          ja.conta_financeira_id === d.contaFinanceiraId &&
          ja.dia === d.dia &&
          Number(ja.principal) === valores.principal &&
          Number(ja.juros) === valores.juros &&
          Number(ja.multa) === valores.multa &&
          Number(ja.desconto) === valores.desconto &&
          ja.sha === (comprovante?.sha256 ?? null);
        if (!igual) throw new ErroDeRegra("conflito", "Este pagamento já foi gravado com outros dados. Abra a conta de novo.", { codigo: CODIGO_JA_GRAVADO });
        // Reenvio de um pagamento que já foi estornado (revisão do PR 740, L5): devolve a situação de agora, com o aviso.
        if (ja.estornado_por) aviso = `Este pagamento foi estornado por ${ja.estornado_por}. A conta mostra a situação de agora.`;
        return;
      }
      const conta = (await sql<{ id: number }>`SELECT id FROM fin_conta_pagar WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      // Paga pelo sócio (aporte em vigor, com o pagamento pelo sócio na conta; E30 PR 6b): conferido com a conta travada, antes da
      // soma das parcelas (a mensagem diz o que houve; o banco confere de novo).
      if ((await sql`SELECT 1 FROM fin_socio_movimento m WHERE m.conta_pagar_id = ${d.id} AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id)`.execute(trx)).rows.length)
        throw new ErroDeRegra("conflito", "Esta conta já foi paga com o dinheiro do sócio (aporte): não registre outro pagamento.");
      const atual = (await versoes(trx, [d.id]))[0];
      if (!atual) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      if (atual.versao !== d.versao) throw new ErroDeRegra("conflito", "A conta mudou enquanto você olhava. Abra de novo antes de pagar.", { codigo: CODIGO_VERSAO_MUDOU });
      // A aprovação é conferida aqui, com a conta travada (e de novo no banco); nunca pela lista (revisão do PR 736, L1).
      if (!(await sql`SELECT 1 FROM fin_conta_pagar_aprovacao WHERE conta_id = ${d.id} AND versao = ${d.versao}`.execute(trx)).rows.length)
        throw new ErroDeRegra("dados_invalidos", "A conta ainda não foi aprovada: só conta aprovada é paga.");
      const b = (
        await sql<{ id: string }>`
          INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, juros_centavos, multa_centavos, desconto_centavos, chave, por)
          VALUES (${d.id}, ${d.versao}, ${d.parcela}, ${d.contaFinanceiraId}, ${d.dia}::date, ${valores.principal}, ${valores.juros}, ${valores.multa}, ${valores.desconto}, ${d.chave}, ${quem.usuarioId})
          RETURNING id`.execute(trx)
      ).rows[0]!;
      if (comprovante)
        await sql`INSERT INTO fin_conta_pagar_baixa_comprovante (baixa_id, tipo, conteudo, largura, altura, sha256, nome)
          VALUES (${b.id}, ${comprovante.tipo}, ${comprovante.conteudo}, ${comprovante.largura}, ${comprovante.altura}, ${comprovante.sha256}, ${comprovante.nome})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO_DA_BAIXA,
        alvoId: b.id,
        detalhes: {
          operacao: "pagar_conta_a_pagar",
          contaId: d.id,
          versao: d.versao,
          parcela: d.parcela,
          contaFinanceiraId: d.contaFinanceiraId,
          dia: d.dia,
          principalCentavos: valores.principal,
          jurosCentavos: valores.juros,
          multaCentavos: valores.multa,
          descontoCentavos: valores.desconto,
          totalCentavos: valores.principal + valores.juros + valores.multa - valores.desconto,
          comprovante: comprovante ? comprovante.tipo : null,
        },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  const detalhe = await montarDetalhe(db, quem.unidadeId, d.id, quem);
  return aviso ? { ...detalhe, aviso } : detalhe;
}

/**
 * Estorna um pagamento (um registro contrário, com motivo; a parcela volta a ficar em aberto). Estorna quem registrou aquele
 * pagamento OU os sócios e o programador (D23: decidido pelo responsável em 30/12/2026, "Quem registrou", com a leitura do
 * coordenador na revisão do PR 740, B1: se quem registrou sair da empresa, um sócio resolve). Os outros com
 * financeiro.gerenciar são recusados, com a recusa na auditoria. Já estornado: devolve a conta como está.
 */
export async function estornarPagamentoDaConta(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar", ALVO_DA_BAIXA);
  const d = validar(esquemaEstornar, dados);
  const baixa = (
    await sql<{ conta_id: number; por: number; por_nome: string; parcela: number; versao: number; principal: string; juros: string; multa: string; desconto: string; pelo_socio: boolean }>`
      SELECT b.conta_id, b.por, b.socio_movimento_id IS NOT NULL AS pelo_socio, u.nome AS por_nome, b.parcela, b.versao, b.principal_centavos::text AS principal, b.juros_centavos::text AS juros,
        b.multa_centavos::text AS multa, b.desconto_centavos::text AS desconto
      FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar c ON c.id = b.conta_id JOIN usuario u ON u.id = b.por
      WHERE b.id = ${d.baixaId} AND c.unidade_id = ${quem.unidadeId}`.execute(db)
  ).rows[0];
  if (!baixa) throw new ErroDeRegra("nao_encontrado", "Pagamento não encontrado.");
  // O pagamento pelo sócio sai junto do aporte (E30 PR 6b; o banco confere de novo).
  if (baixa.pelo_socio)
    throw new ErroDeRegra("conflito", "Este pagamento foi feito com o dinheiro do sócio: um sócio estorna o aporte em Movimento dos sócios (o pagamento sai junto).");
  if (baixa.por !== quem.usuarioId && !pode(quem.cargoAtivo, "financeiro.contas_pagar_aprovar")) {
    await auditar(db, {
      usuarioId: quem.usuarioId,
      acao: "financeiro.gerenciar",
      resultado: "recusado",
      alvoTipo: ALVO_DA_BAIXA,
      alvoId: d.baixaId,
      detalhes: { motivo: "nao_registrou_o_pagamento", contaId: baixa.conta_id, cargoAtivo: quem.cargoAtivo },
      ip: quem.ip,
    });
    throw new ErroDeRegra("sem_permissao", "Só quem registrou o pagamento, os sócios ou o programador estornam.");
  }
  const valores = { principal: Number(baixa.principal), juros: Number(baixa.juros), multa: Number(baixa.multa), desconto: Number(baixa.desconto) };
  try {
    await db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM fin_conta_pagar WHERE id = ${baixa.conta_id} FOR UPDATE`.execute(trx);
      // Conciliado com o extrato (PR 14, migração 0239): desfaça a conciliação antes. Com a conta travada; o banco confere de novo.
      const conciliado = (
        await sql<{ c: boolean }>`
          SELECT EXISTS (SELECT 1 FROM fin_conciliacao_item i JOIN fin_conciliacao_vigente v ON v.id = i.conciliacao_id WHERE i.baixa_id = ${d.baixaId})
            AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = ${d.baixaId}) AS c`.execute(trx)
      ).rows[0]!.c;
      if (conciliado) throw new ErroDeRegra("conflito", "O pagamento está conciliado com o extrato: desfaça a conciliação antes de estornar.");
      const r = await sql`INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES (${d.baixaId}, ${d.motivo}, ${quem.usuarioId}) ON CONFLICT (baixa_id) DO NOTHING`.execute(trx);
      if (!r.numAffectedRows) return;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO_DA_BAIXA,
        alvoId: d.baixaId,
        // O valor, a parcela e quem tinha registrado o pagamento (revisão do PR 740, L3; regra fin_ da auditoria).
        detalhes: {
          operacao: "estornar_pagamento_da_conta",
          contaId: baixa.conta_id,
          versao: baixa.versao,
          parcela: baixa.parcela,
          principalCentavos: valores.principal,
          jurosCentavos: valores.juros,
          multaCentavos: valores.multa,
          descontoCentavos: valores.desconto,
          totalCentavos: valores.principal + valores.juros + valores.multa - valores.desconto,
          registradoPor: { id: baixa.por, nome: baixa.por_nome },
          motivo: d.motivo,
        },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, baixa.conta_id, quem);
}

/** O comprovante de um pagamento, para quem vê o financeiro da loja dele. */
export async function arquivoDoComprovanteDaBaixa(db: Banco, ator: Ator | null, texto: string | null): Promise<{ conteudo: Buffer; tipo: string; nome: string; sha256: string }> {
  const quem = await daUnidade(db, ator, "financeiro.ver", ALVO_DA_BAIXA);
  const baixaId = typeof texto === "string" && /^[1-9][0-9]{0,15}$/.test(texto) && Number(texto) <= Number.MAX_SAFE_INTEGER ? Number(texto) : 0;
  const k = baixaId
    ? (
        await sql<{ conteudo: Buffer; tipo: string; nome: string | null; sha256: string }>`
          SELECT k.conteudo, k.tipo, k.nome, k.sha256 FROM fin_conta_pagar_baixa_comprovante k
          JOIN fin_conta_pagar_baixa b ON b.id = k.baixa_id JOIN fin_conta_pagar c ON c.id = b.conta_id
          WHERE k.baixa_id = ${baixaId} AND c.unidade_id = ${quem.unidadeId}`.execute(db)
      ).rows[0]
    : undefined;
  if (!k) throw new ErroDeRegra("nao_encontrado", "Comprovante não encontrado.");
  return { conteudo: k.conteudo, tipo: k.tipo, nome: k.nome ?? `comprovante-${baixaId}${k.tipo === "application/pdf" ? ".pdf" : ".webp"}`, sha256: k.sha256 };
}

