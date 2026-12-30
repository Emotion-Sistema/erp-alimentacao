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
import { lerLinhaDigitavel, type LeituraDoBoleto } from "./boleto-comum";
import { reais } from "./dinheiro-comum";
import { ErroDeRegra } from "./erros";
import {
  LIMITES_DA_CONTA_A_PAGAR as L,
  type AnexoDaConta,
  type ContaAPagarNaLista,
  type DetalheDaContaAPagar,
  type ParcelaDaConta,
  type SituacaoDaContaAPagar,
  type VersaoDaContaAPagar,
} from "./financeiro-contas-a-pagar-comum";
import { formatoPelosBytes, refazerFoto, QUALIDADES } from "./fotos";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./boleto-comum";
export * from "./financeiro-contas-a-pagar-comum";

const MAIOR_ID = 2_147_483_647;
const ALVO = "fin_conta_pagar";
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
    throw new ErroDeRegra("conflito", "Este lançamento já foi gravado com outros dados. Abra a conta de novo.");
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
      if (atual.versao !== d.versao) throw new ErroDeRegra("conflito", "A conta mudou enquanto você editava. Abra de novo para ver a versão atual.");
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
      const conta = (await sql<{ id: number }>`SELECT id FROM fin_conta_pagar WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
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
      if (atual.versao !== d.versao) throw new ErroDeRegra("conflito", "A conta mudou enquanto você olhava. Abra de novo para aprovar a versão que vale agora.");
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

async function montarDetalhe(db: Banco, unidadeId: number, contaId: number, quem: Pick<Ator, "usuarioId" | "cargoAtivo">): Promise<DetalheDaContaAPagar> {
  const conta = (
    await sql<{ id: number; criado_por: string; criado_por_id: number; criado_em: string; motivo: string | null; cancelou: string | null; cancelado_em: string | null }>`
      SELECT c.id, u.nome AS criado_por, c.criado_por AS criado_por_id, to_char(c.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS criado_em,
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
  const tirar = ({ contaId: _c, porId: _p, ...v }: VersaoDaContaAPagar & { contaId: number; porId: number }): VersaoDaContaAPagar => v;
  const cancelada = conta.motivo !== null;
  const aprovacoes = (
    await sql<{ versao: number; por: string; em: string }>`
      SELECT a.versao, u.nome AS por, to_char(a.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em
      FROM fin_conta_pagar_aprovacao a JOIN usuario u ON u.id = a.por WHERE a.conta_id = ${contaId} ORDER BY a.versao DESC`.execute(db)
  ).rows;
  const aprovacao = aprovacoes.find((a) => a.versao === atual.versao) ?? null;
  const situacao: SituacaoDaContaAPagar = cancelada ? "cancelada" : aprovacao ? "aprovada" : "a_aprovar";
  return {
    id: conta.id,
    situacao,
    origem: "manual",
    atual: tirar(atual),
    anteriores: anteriores.map(tirar),
    anexos,
    cancelamento: cancelada ? { motivo: conta.motivo!, por: conta.cancelou!, em: conta.cancelado_em! } : null,
    criadoPor: conta.criado_por,
    criadoEm: conta.criado_em,
    podeMudar: pode(quem.cargoAtivo, "financeiro.gerenciar") && !cancelada,
    aprovacao,
    aprovacoes,
    // Aprova quem tem a ação, a conta ainda a aprovar e a pessoa não criou a conta nem gravou nenhuma versão dela (D14).
    podeAprovar:
      situacao === "a_aprovar" &&
      pode(quem.cargoAtivo, "financeiro.contas_pagar_aprovar") &&
      quem.usuarioId !== conta.criado_por_id &&
      !todasAsVersoes.some((v) => v.porId === quem.usuarioId),
  };
}

/** Uma conta, com as versões, as parcelas, os anexos (sem o arquivo) e o cancelamento. */
export async function verContaAPagar(db: Banco, ator: Ator | null, dados: { id: number }): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.ver", ALVO, dados.id > 0 ? dados.id : undefined);
  if (!Number.isSafeInteger(dados.id) || dados.id <= 0 || dados.id > MAIOR_ID) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
  return montarDetalhe(db, quem.unidadeId, dados.id, quem);
}

const esquemaLista = z
  .object({
    situacao: z.enum(["a_aprovar", "aprovada", "cancelada"], { error: "Situação inválida." }).optional(),
    limite: z
      .string()
      .regex(/^[0-9]{1,3}$/, "Limite inválido.")
      .transform(Number)
      .refine((n) => n >= 1 && n <= 500, "Limite inválido.")
      .optional(),
  })
  .strict();

/** As contas da loja, da mais nova para a mais antiga, com a versão que vale. */
export async function listarContasAPagar(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<{ contas: ContaAPagarNaLista[]; podeMudar: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const d = validar(esquemaLista, dados);
  // Aprovada = há aprovação da versão que vale (mudou depois, volta a "a aprovar").
  const aprovadaSql = sql`EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao ap WHERE ap.conta_id = c.id
    AND ap.versao = (SELECT max(v.versao) FROM fin_conta_pagar_versao v WHERE v.conta_id = c.id))`;
  const filtro =
    d.situacao === "cancelada"
      ? sql`AND x.conta_id IS NOT NULL`
      : d.situacao === "aprovada"
        ? sql`AND x.conta_id IS NULL AND ${aprovadaSql}`
        : d.situacao === "a_aprovar"
          ? sql`AND x.conta_id IS NULL AND NOT ${aprovadaSql}`
          : sql``;
  const contas = (
    await sql<{ id: number; cancelada: boolean; aprovadas: number[]; anexos: number }>`
      SELECT c.id, x.conta_id IS NOT NULL AS cancelada,
        ARRAY(SELECT ap.versao FROM fin_conta_pagar_aprovacao ap WHERE ap.conta_id = c.id) AS aprovadas,
        (SELECT count(*)::int FROM fin_conta_pagar_anexo a WHERE a.conta_id = c.id) AS anexos
      FROM fin_conta_pagar c LEFT JOIN fin_conta_pagar_cancelamento x ON x.conta_id = c.id
      WHERE c.unidade_id = ${quem.unidadeId} ${filtro}
      ORDER BY c.id DESC LIMIT ${d.limite ?? 200}`.execute(db)
  ).rows;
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
      const situacao: SituacaoDaContaAPagar = c.cancelada ? "cancelada" : c.aprovadas.includes(v.versao) ? "aprovada" : "a_aprovar";
      // O filtro da situação foi feito na primeira leitura; a conta que mudou entre as duas fica de fora do filtro dela.
      if (d.situacao && d.situacao !== situacao) return [];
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
      }];
    }),
    podeMudar: pode(quem.cargoAtivo, "financeiro.gerenciar"),
  };
}

// ---------------------------------------------------------------- anexos

const esquemaAnexo = z
  .object({
    contaId: id("Conta"),
    arquivo: z.string({ error: "Envie o arquivo." }).min(1, "Envie o arquivo."),
    nome: z
      .string({ error: "Nome do arquivo inválido." })
      .trim()
      .min(1, "Nome do arquivo inválido.")
      .max(L.nomeDoArquivoMaximo, "Nome do arquivo comprido demais.")
      // eslint-disable-next-line no-control-regex
      .refine((v) => !/[\u0000-\u001f\u007f/\\]/.test(v), "Nome do arquivo inválido.")
      .refine(bemFormado, "Nome do arquivo com caractere quebrado. Mude o nome do arquivo e envie de novo.")
      .nullable()
      .optional(),
  })
  .strict();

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
  const original = decodificar(d.arquivo);
  let gravar: { tipo: "image/webp" | "application/pdf"; conteudo: Buffer; largura: number | null; altura: number | null };
  if (ehPdf(original)) {
    if (original.length > L.pdfBytesMaximo) throw new ErroDeRegra("dados_invalidos", "PDF grande demais: o máximo é 5 MB.");
    gravar = { tipo: "application/pdf", conteudo: original, largura: null, altura: null };
  } else if (formatoPelosBytes(original)) {
    const foto = await refazerFoto(original, QUALIDADES, LIMITES_DA_FOTO);
    gravar = { tipo: "image/webp", conteudo: foto.conteudo, largura: foto.largura, altura: foto.altura };
  } else throw new ErroDeRegra("dados_invalidos", "Envie uma foto (JPEG, PNG ou WebP) ou um PDF.");
  const sha256 = createHash("sha256").update(gravar.conteudo).digest("hex");
  // O nome termina sempre com a extensão do que foi guardado (revisão do PR 727, L4): "nota.html" com PDF vira "nota.pdf";
  // "boleto.jpg" refeito vira "boleto.webp". Quem baixa nunca recebe um nome que finge outro tipo.
  const extensao = gravar.tipo === "application/pdf" ? ".pdf" : ".webp";
  // O corte conta caracteres inteiros (revisão do PR 727, N1): cortar no meio de um emoji deixaria metade dele e daria erro.
  const nomeGravado = d.nome ? `${[...(d.nome.replace(/\.[^.]*$/, "").trim() || "anexo")].slice(0, L.nomeDoArquivoMaximo - extensao.length).join("")}${extensao}` : null;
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
