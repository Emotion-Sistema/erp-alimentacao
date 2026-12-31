/**
 * Despesas fixas e rateio (E30 PR 7; decisão 0079, H13 ajustada pela resposta R5 do responsável e a exceção da H3; migração 0214).
 *
 * - **O modelo** (aluguel, energia, internet...): descrição, categoria do plano de contas, fornecedor (opcional), valor, dia do
 *   vencimento, o rateio por frente (cozinha, cafeteria, delivery; em centésimos de ponto que somam 100%; sem rateio, "comum")
 *   e o "repetir todo mês" (desligado até a pessoa ligar, a partir de um mês). Lançado e mudado à mão pelos sócios, pelo
 *   administrador e pelo programador (`financeiro.despesas_fixas`; resposta R5). Mudar é uma VERSÃO nova, inteira, com motivo;
 *   quem muda diz a versão que estava vendo. Nada se apaga (RC-17).
 * - **Aprovar o modelo** (H3): os sócios e o programador (`financeiro.contas_pagar_aprovar`), nunca quem criou o modelo ou gravou
 *   versão dele. Mudou depois, volta a "a aprovar".
 * - **A conta do mês**, uma só por modelo e mês (a chave; trava por modelo e mês e UNIQUE no banco):
 *   - à mão ("lançar a conta do mês"): com o valor e o vencimento do mês (a energia muda todo mês); segue a aprovação de sempre;
 *   - pelo "repetir" (o worker, de hora em hora): no dia 1 ou 10 dias antes do vencimento, o que vier primeiro (H13), com o valor
 *     do modelo; os meses de antes do "desde" nunca. A conta gerada de um modelo cuja versão que vale está aprovada já nasce
 *     aprovada (a exceção da H3), pela pessoa que aprovou o modelo, se ela ainda tiver o cargo; senão, segue a aprovação de sempre.
 *   - o mês que o worker não conseguiu gerar (categoria ou fornecedor desativados, por exemplo) avisa os sócios, o administrador,
 *     o financeiro e o programador, uma vez por modelo e mês, sem o erro técnico; o aviso sai sozinho quando a conta daquele mês
 *     nasce. O erro passageiro (deadlock, trava, conexão) não avisa logo: a volta seguinte tenta de novo; passadas 24 horas do
 *     dia de gerar sem a conta, avisa, seja qual for o erro (revisão do PR 771, L3).
 * - Ver: `financeiro.ver`. A auditoria usa o alvo `fin_despesa_fixa` (quem não tem `financeiro.ver` não vê os detalhes).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { ErroDeRegra } from "./erros";
import { falhaPassageira, textoDaConta } from "./financeiro-compras";
import { CATEGORIA_DA_FATURA, CODIGO_JA_GRAVADO, CODIGO_VERSAO_MUDOU, LIMITES_DA_CONTA_A_PAGAR as L, type DetalheDaContaAPagar } from "./financeiro-contas-a-pagar-comum";
import { verContaAPagar } from "./financeiro-contas-a-pagar";
import {
  CODIGO_CHAVE_OUTRA,
  CODIGO_MES_JA_LANCADO,
  FRENTES,
  mesesSemContaDoRepetir,
  RATEIO_INTEIRO,
  vencimentoNoMes,
  type ContaDaDespesaFixa,
  type DespesaFixaNaLista,
  type DetalheDaDespesaFixa,
  type LinhaDoRateio,
  type VersaoDaDespesaFixa,
} from "./financeiro-despesas-fixas-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./financeiro-despesas-fixas-comum";

const MAIOR_ID = 2_147_483_647;
const ALVO = "fin_despesa_fixa";
const ALVO_DA_CONTA = "fin_conta_pagar";
/** Até quantos meses à frente o "repetir" pode começar (o banco confere o mesmo). */
export const MESES_PARA_COMECAR = 24;
/** A conta do mês lançada à mão: até 12 meses para trás ou para a frente do mês de hoje. */
export const MESES_DA_CONTA_A_MAO = 12;
/** Quantos meses o worker trata por volta (o resto fica para a volta seguinte). */
export const MESES_POR_VOLTA = 500;
export const TIPO_DO_AVISO_DA_DESPESA_FIXA = "fin.despesa_fixa.falhou";
/** Quem recebe o aviso do mês que não foi gerado: os mesmos dos avisos das contas a pagar (D33 e D45). */
export const CARGOS_DO_AVISO_DA_DESPESA_FIXA = ["dono", "gerente_geral", "administrador", "financeiro", "programador"] as const;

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
const id = (oQue: string) => z.number({ error: `${oQue} inválido.` }).int(`${oQue} inválido.`).min(1, `${oQue} inválido.`).max(MAIOR_ID, `${oQue} inválido.`);
const mes = (oQue: string) => z.string({ error: `${oQue} inválido.` }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, `${oQue} inválido (AAAA-MM).`);
const dataValida = (v: string) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const chave = z.string({ error: "Envio sem chave: recarregue a tela." }).regex(/^[0-9A-Za-z_-]{16,80}$/, "Envio sem chave: recarregue a tela.");
const versao = z.number({ error: "Versão inválida." }).int("Versão inválida.").min(1, "Versão inválida.").max(1000, "Versão inválida.");
const valor = z.number({ error: "Valor inválido." }).int("Valor em centavos, sem vírgula.").min(1, "O valor é de pelo menos R$ 0,01.").max(L.valorMaximoCentavos, "Valor grande demais.");

const camposDoModelo = {
  fornecedorId: id("Fornecedor").nullable().optional(),
  categoriaId: id("Categoria"),
  descricao: texto("Descrição", L.descricaoMinima, L.descricaoMaxima),
  valorCentavos: valor,
  diaVencimento: z.number({ error: "Dia do vencimento inválido." }).int("Dia do vencimento inválido.").min(1, "Dia do vencimento: de 1 a 31.").max(31, "Dia do vencimento: de 1 a 31."),
  repetir: z.boolean({ error: "Diga se repete todo mês." }),
  desde: mes("Mês de começo").nullable().optional(),
  rateio: z
    .array(
      z
        .object({
          frente: z.enum(FRENTES, { error: "Frente inválida." }),
          centesimos: z.number({ error: "Percentual inválido." }).int("Percentual inválido.").min(1, "Cada frente com pelo menos 0,01%.").max(RATEIO_INTEIRO, "Percentual acima de 100%."),
        })
        .strict(),
      { error: "Rateio inválido." },
    )
    .max(FRENTES.length, "Rateio inválido."),
};
const esquemaLancar = z.object({ chave, ...camposDoModelo }).strict();
const esquemaMudar = z.object({ id: id("Despesa fixa"), versao, chave, motivo: texto("Motivo", L.motivoMinimo, L.motivoMaximo), ...camposDoModelo }).strict();
const esquemaAprovar = z.object({ id: id("Despesa fixa"), versao }).strict();
const esquemaContaDoMes = z
  .object({
    chave,
    id: id("Despesa fixa"),
    versao,
    mes: mes("Mês"),
    valorCentavos: valor.optional(),
    vencimento: z.string({ error: "Vencimento inválido." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Vencimento inválido.").refine(dataValida, "Vencimento inválido.").optional(),
  })
  .strict();

type Campos = {
  fornecedorId: number | null;
  categoriaId: number;
  descricao: string;
  valorCentavos: number;
  diaVencimento: number;
  repetir: boolean;
  desde: string | null;
  rateio: LinhaDoRateio[];
};

function traduzir(e: unknown): never {
  const erro = e as { code?: string; message?: string; constraint?: string };
  if (e instanceof ErroDeRegra) throw e;
  if (erro.code === "23505" && erro.constraint === "fin_conta_pagar_despesa_fixa_mes") throw new ErroDeRegra("conflito", "A conta deste mês já foi lançada.", { codigo: CODIGO_MES_JA_LANCADO });
  if (erro.code === "23505" && (erro.constraint === "fin_despesa_fixa_versao_chave_key" || erro.constraint === "fin_conta_pagar_versao_chave_key"))
    throw new ErroDeRegra("conflito", "Este envio já foi usado em outro lançamento. Tente de novo.", { codigo: CODIGO_CHAVE_OUTRA });
  if (erro.code === "23505") throw new ErroDeRegra("conflito", "Já existe um registro igual.");
  if (erro.code === "23514" && erro.message && !erro.constraint) throw new ErroDeRegra("dados_invalidos", erro.message);
  if (erro.code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum valor está fora do permitido. Confira os campos.");
  if (erro.code === "23503") throw new ErroDeRegra("dados_invalidos", "Fornecedor ou categoria não encontrados.");
  throw e;
}

async function daUnidade(db: Banco, ator: Ator | null, acao: "financeiro.ver" | "financeiro.despesas_fixas" | "financeiro.contas_pagar_aprovar", alvo = ALVO, alvoId?: number) {
  const quem = await exigir(db, ator, acao, { tipo: alvo, ...(alvoId ? { id: alvoId } : {}) });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

async function mesDaLoja(db: Banco, unidadeId: number): Promise<string> {
  return (await sql<{ m: string }>`SELECT to_char(fin_mes_da_loja(${unidadeId}), 'YYYY-MM') AS m`.execute(db)).rows[0]!.m;
}
async function hojeNaLoja(db: Banco, unidadeId: number): Promise<string> {
  return (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
}
/** O mês ("AAAA-MM") somado de `n` meses. */
export function somarMeses(m: string, n: number): string {
  const [a, mm] = m.split("-").map(Number) as [number, number];
  const t = a * 12 + (mm - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Confere o que o esquema não confere: o "desde" com o "repetir", o rateio (frentes sem repetir, soma 100%). */
function conferirCampos(d: z.infer<typeof esquemaLancar> | z.infer<typeof esquemaMudar>, mesAtual: string, anterior: Campos | null): Campos {
  const desde = d.desde ?? null;
  if (d.repetir && !desde) throw new ErroDeRegra("dados_invalidos", 'Diga a partir de que mês o "repetir todo mês" começa.');
  if (!d.repetir && desde) throw new ErroDeRegra("dados_invalidos", 'O mês de começo só vale com o "repetir todo mês" ligado.');
  // Ligado agora (ou com outro começo): deste mês em diante, até 2 anos (ligar de novo nunca gera os meses que passaram).
  if (d.repetir && desde && !(anterior?.repetir && anterior.desde === desde) && (desde < mesAtual || desde > somarMeses(mesAtual, MESES_PARA_COMECAR)))
    throw new ErroDeRegra("dados_invalidos", 'O "repetir todo mês" começa neste mês ou depois (até 2 anos à frente).');
  const frentes = new Set(d.rateio.map((r) => r.frente));
  if (frentes.size !== d.rateio.length) throw new ErroDeRegra("dados_invalidos", "Cada frente aparece uma vez só no rateio.");
  const soma = d.rateio.reduce((t, r) => t + r.centesimos, 0);
  if (d.rateio.length > 0 && soma !== RATEIO_INTEIRO) throw new ErroDeRegra("dados_invalidos", "O rateio entre as frentes soma 100%.");
  const rateio = [...d.rateio].sort((a, b) => FRENTES.indexOf(a.frente) - FRENTES.indexOf(b.frente));
  return { fornecedorId: d.fornecedorId ?? null, categoriaId: d.categoriaId, descricao: d.descricao, valorCentavos: d.valorCentavos, diaVencimento: d.diaVencimento, repetir: d.repetir, desde, rateio };
}

const camposDaVersao = (v: VersaoDaDespesaFixa): Campos => ({
  fornecedorId: v.fornecedorId,
  categoriaId: v.categoriaId,
  descricao: v.descricao,
  valorCentavos: v.valorCentavos,
  diaVencimento: v.diaVencimento,
  repetir: v.repetir,
  desde: v.desde,
  rateio: v.rateio,
});

async function gravarVersao(trx: Banco, despesaId: number, n: number, c: Campos, motivo: string | null, chaveDoEnvio: string, por: number) {
  // A categoria da fatura do cartão não é de despesa fixa (revisão do PR 813, B2; o banco confere de novo).
  if ((await sql`SELECT 1 FROM fin_categoria WHERE id = ${c.categoriaId} AND chave = ${CATEGORIA_DA_FATURA}`.execute(trx)).rows.length)
    throw new ErroDeRegra("dados_invalidos", "A categoria \"Fatura do cartão de crédito\" é só da conta que nasce da fatura do cartão: escolha outra categoria.");
  const v = (
    await sql<{ id: string }>`
      INSERT INTO fin_despesa_fixa_versao (despesa_id, versao, fornecedor_id, categoria_id, descricao, valor_centavos, dia_vencimento, repetir, desde, motivo, chave, por)
      VALUES (${despesaId}, ${n}, ${c.fornecedorId}, ${c.categoriaId}, ${c.descricao}, ${c.valorCentavos}, ${c.diaVencimento}, ${c.repetir},
        ${c.desde ? `${c.desde}-01` : null}::date, ${motivo}, ${chaveDoEnvio}, ${por})
      RETURNING id`.execute(trx)
  ).rows[0]!;
  for (const r of c.rateio) await sql`INSERT INTO fin_despesa_fixa_rateio (versao_id, frente, centesimos) VALUES (${v.id}::bigint, ${r.frente}, ${r.centesimos})`.execute(trx);
}

const travarEnvio = (trx: Banco, chaveDoEnvio: string) => sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_despesa_fixa_envio:${chaveDoEnvio}`}))`.execute(trx);
const travarMes = (trx: Banco, despesaId: number, m: string) => sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_despesa_fixa_mes:${despesaId}:${m}`}))`.execute(trx);

async function versaoDoEnvio(trx: Banco, chaveDoEnvio: string): Promise<{ despesa_id: number; unidade_id: number; versao: number; motivo: string | null } | null> {
  return (
    (
      await sql<{ despesa_id: number; unidade_id: number; versao: number; motivo: string | null }>`
        SELECT v.despesa_id, d.unidade_id, v.versao, v.motivo FROM fin_despesa_fixa_versao v JOIN fin_despesa_fixa d ON d.id = v.despesa_id WHERE v.chave = ${chaveDoEnvio}`.execute(trx)
    ).rows[0] ?? null
  );
}

/** O mesmo envio só devolve o que já foi gravado se os dados forem os mesmos; com outros dados, 409 (como na conta a pagar). */
async function conferirMesmoEnvio(trx: Banco, ja: { despesa_id: number; versao: number; motivo: string | null }, campos: Campos, motivo: string | null) {
  const gravada = (await versoes(trx, [ja.despesa_id])).find((v) => v.versao === ja.versao)!;
  if (JSON.stringify(camposDaVersao(gravada)) !== JSON.stringify(campos) || ja.motivo !== motivo)
    throw new ErroDeRegra("conflito", "Este lançamento já foi gravado com outros dados. Abra a despesa fixa de novo.", { codigo: CODIGO_JA_GRAVADO });
}

const resumo = (c: Campos) => ({ ...c });

// ---------------------------------------------------------------- lançar, mudar, aprovar

/** Lança uma despesa fixa (o modelo). O mesmo envio (a chave) de novo devolve a já lançada, sem gravar outra. */
export async function lancarDespesaFixa(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaDespesaFixa> {
  const quem = await daUnidade(db, ator, "financeiro.despesas_fixas");
  const d = validar(esquemaLancar, dados);
  const campos = conferirCampos(d, await mesDaLoja(db, quem.unidadeId), null);
  let despesaId: number;
  try {
    despesaId = await db.transaction().execute(async (trx) => {
      await travarEnvio(trx, d.chave);
      const ja = await versaoDoEnvio(trx, d.chave);
      if (ja) {
        if (ja.unidade_id !== quem.unidadeId || ja.versao !== 1) throw new ErroDeRegra("conflito", "Este envio já foi usado em outro lançamento. Tente de novo.", { codigo: CODIGO_CHAVE_OUTRA });
        await conferirMesmoEnvio(trx, ja, campos, null);
        return ja.despesa_id;
      }
      const c = (await sql<{ id: number }>`INSERT INTO fin_despesa_fixa (unidade_id, criado_por) VALUES (${quem.unidadeId}, ${quem.usuarioId}) RETURNING id`.execute(trx)).rows[0]!;
      await gravarVersao(trx, c.id, 1, campos, null, d.chave, quem.usuarioId);
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "financeiro.despesas_fixas", resultado: "permitido", alvoTipo: ALVO, alvoId: c.id, detalhes: { operacao: "lancar_despesa_fixa", versao: 1, ...resumo(campos) }, ip: quem.ip });
      return c.id;
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, despesaId, quem);
}

/** Muda o modelo: a versão seguinte, inteira, com motivo. `versao` é a que a pessoa estava vendo (mudou antes: 409). */
export async function mudarDespesaFixa(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaDespesaFixa> {
  const quem = await daUnidade(db, ator, "financeiro.despesas_fixas");
  const d = validar(esquemaMudar, dados);
  const mesAtual = await mesDaLoja(db, quem.unidadeId);
  try {
    await db.transaction().execute(async (trx) => {
      await travarEnvio(trx, d.chave);
      const modelo = (await sql<{ id: number }>`SELECT id FROM fin_despesa_fixa WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!modelo) throw new ErroDeRegra("nao_encontrado", "Despesa fixa não encontrada.");
      const todas = await versoes(trx, [d.id]);
      const ja = await versaoDoEnvio(trx, d.chave);
      if (ja) {
        if (ja.despesa_id !== d.id) throw new ErroDeRegra("conflito", "Este envio já foi usado em outro lançamento. Tente de novo.", { codigo: CODIGO_CHAVE_OUTRA });
        const anteriorDoEnvio = todas.find((v) => v.versao === ja.versao - 1);
        await conferirMesmoEnvio(trx, ja, conferirCampos(d, mesAtual, anteriorDoEnvio ? camposDaVersao(anteriorDoEnvio) : null), d.motivo);
        return;
      }
      const atual = todas[0]!;
      if (atual.versao !== d.versao) throw new ErroDeRegra("conflito", "A despesa fixa mudou enquanto você editava. Abra de novo para ver a versão atual.", { codigo: CODIGO_VERSAO_MUDOU });
      const antes = camposDaVersao(atual);
      const campos = conferirCampos(d, mesAtual, antes);
      if (JSON.stringify(antes) === JSON.stringify(campos)) return;
      await gravarVersao(trx, d.id, atual.versao + 1, campos, d.motivo, d.chave, quem.usuarioId);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.despesas_fixas",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: d.id,
        detalhes: { operacao: "mudar_despesa_fixa", versao: atual.versao + 1, motivo: d.motivo, antes: resumo(antes), depois: resumo(campos) },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, d.id, quem);
}

/**
 * Aprova a versão que vale do modelo (H3): os sócios e o programador, nunca quem criou o modelo ou gravou versão dele. Com ela,
 * a conta que o "repetir" gerar dessa versão já nasce aprovada. Aprovar de novo a mesma versão devolve como está.
 */
export async function aprovarDespesaFixa(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaDespesaFixa> {
  const quem = await daUnidade(db, ator, "financeiro.contas_pagar_aprovar");
  const d = validar(esquemaAprovar, dados);
  try {
    await db.transaction().execute(async (trx) => {
      const modelo = (await sql<{ criado_por: number }>`SELECT criado_por FROM fin_despesa_fixa WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!modelo) throw new ErroDeRegra("nao_encontrado", "Despesa fixa não encontrada.");
      const todas = await versoes(trx, [d.id]);
      if (todas[0]!.versao !== d.versao) throw new ErroDeRegra("conflito", "A despesa fixa mudou enquanto você olhava. Abra de novo para aprovar a versão que vale agora.", { codigo: CODIGO_VERSAO_MUDOU });
      if (quem.usuarioId === modelo.criado_por || todas.some((v) => v.porId === quem.usuarioId))
        throw new ErroDeRegra("sem_permissao", "Quem lançou ou mudou a despesa fixa não a aprova: peça a outro sócio.");
      const r = await sql`INSERT INTO fin_despesa_fixa_aprovacao (despesa_id, versao, por) VALUES (${d.id}, ${d.versao}, ${quem.usuarioId}) ON CONFLICT (despesa_id, versao) DO NOTHING`.execute(trx);
      if (!r.numAffectedRows) return;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.contas_pagar_aprovar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: d.id,
        detalhes: { operacao: "aprovar_despesa_fixa", versao: d.versao, valorCentavos: todas[0]!.valorCentavos },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return montarDetalhe(db, quem.unidadeId, d.id, quem);
}

// ---------------------------------------------------------------- a conta do mês

type ModeloAgora = {
  versao_id: string;
  versao: number;
  por: number;
  fornecedor_id: number | null;
  categoria_id: number;
  descricao: string;
  valor: string;
  dia: number;
  repetir: boolean;
  desde: string | null;
  aprovacao_id: string | null;
  aprovou: number | null;
  aprovador_vale: boolean;
};

/** A versão que vale do modelo, com a aprovação dela (o modelo travado antes, por quem chama). */
async function modeloAgora(trx: Banco, despesaId: number, unidadeId: number): Promise<ModeloAgora> {
  return (
    await sql<ModeloAgora>`
      SELECT v.id::text AS versao_id, v.versao, v.por, v.fornecedor_id, v.categoria_id, v.descricao, v.valor_centavos::text AS valor, v.dia_vencimento AS dia, v.repetir,
        to_char(v.desde, 'YYYY-MM') AS desde, a.id::text AS aprovacao_id, a.por AS aprovou,
        coalesce(fin_pode_aprovar_conta(a.por, ${unidadeId}), false) AS aprovador_vale
      FROM fin_despesa_fixa_versao v
      LEFT JOIN fin_despesa_fixa_aprovacao a ON a.despesa_id = v.despesa_id AND a.versao = v.versao
      WHERE v.despesa_id = ${despesaId} ORDER BY v.versao DESC LIMIT 1`.execute(trx)
  ).rows[0]!;
}

/** Grava a conta do mês (dentro das travas do mês e do modelo). Devolve o número da conta. */
async function gravarContaDoMes(
  trx: Banco,
  o: {
    despesaId: number;
    unidadeId: number;
    m: string;
    modelo: ModeloAgora;
    valorCentavos: number;
    vencimento: string;
    chave: string;
    por: number;
    automatica: boolean;
    /** À mão: o que a pessoa mandou (null = o do modelo), para conferir o reenvio (revisão do PR 771, L4). */
    enviado?: { valorCentavos: number | null; vencimento: string | null };
    ip?: string | null;
  },
): Promise<number> {
  const herdada = o.automatica && o.modelo.aprovacao_id !== null && o.modelo.aprovador_vale && o.modelo.aprovou !== o.por;
  const contaId = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (${o.unidadeId}, 'despesa_fixa', ${o.por}) RETURNING id`.execute(trx)).rows[0]!.id;
  const versaoId = (
    await sql<{ id: string }>`
      INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
      VALUES (${contaId}, 1, ${o.modelo.fornecedor_id}, ${o.modelo.categoria_id}, ${o.modelo.descricao}, ${`${o.m}-01`}::date, ${o.valorCentavos}, 1, NULL, ${o.chave}, ${o.por})
      RETURNING id`.execute(trx)
  ).rows[0]!.id;
  await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versaoId}::bigint, 1, ${o.vencimento}::date, ${o.valorCentavos}, NULL)`.execute(trx);
  if (o.enviado)
    await sql`
      INSERT INTO fin_conta_pagar_despesa_fixa (conta_id, despesa_id, mes, despesa_versao_id, automatica, despesa_aprovacao_id, valor_enviado, vencimento_enviado)
      VALUES (${contaId}, ${o.despesaId}, ${`${o.m}-01`}::date, ${o.modelo.versao_id}::bigint, false, NULL, ${o.enviado.valorCentavos}, ${o.enviado.vencimento}::date)`.execute(trx);
  else
    await sql`
      INSERT INTO fin_conta_pagar_despesa_fixa (conta_id, despesa_id, mes, despesa_versao_id, automatica, despesa_aprovacao_id)
      VALUES (${contaId}, ${o.despesaId}, ${`${o.m}-01`}::date, ${o.modelo.versao_id}::bigint, ${o.automatica}, ${herdada ? o.modelo.aprovacao_id : null}::bigint)`.execute(trx);
  await auditar(trx, {
    usuarioId: o.por,
    acao: "financeiro.despesas_fixas",
    resultado: "permitido",
    alvoTipo: ALVO_DA_CONTA,
    alvoId: contaId,
    detalhes: {
      operacao: "lancar_conta_a_pagar",
      origem: "despesa_fixa",
      despesaFixaId: o.despesaId,
      despesaFixaVersao: o.modelo.versao,
      mes: o.m,
      automatica: o.automatica,
      versao: 1,
      fornecedorId: o.modelo.fornecedor_id,
      categoriaId: o.modelo.categoria_id,
      descricao: o.modelo.descricao,
      competencia: o.m,
      valorCentavos: o.valorCentavos,
      parcelas: [{ vencimento: o.vencimento, valorCentavos: o.valorCentavos, boleto: false }],
    },
    ...(o.ip ? { ip: o.ip } : {}),
  });
  if (herdada) {
    await sql`INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES (${contaId}, 1, ${o.modelo.aprovou})`.execute(trx);
    await auditar(trx, {
      usuarioId: o.modelo.aprovou!,
      acao: "financeiro.contas_pagar_aprovar",
      resultado: "permitido",
      alvoTipo: ALVO_DA_CONTA,
      alvoId: contaId,
      detalhes: { operacao: "aprovar_conta_a_pagar", versao: 1, valorCentavos: o.valorCentavos, pelaDespesaFixa: o.despesaId, despesaFixaVersao: o.modelo.versao },
    });
  }
  return contaId;
}

/**
 * Lança à mão a conta de um mês da despesa fixa, com o valor e o vencimento daquele mês (sem eles, os do modelo). Uma por mês:
 * o mês que já tem conta é recusado (409). `versao` é a do modelo que a pessoa estava vendo. A conta segue a aprovação de sempre.
 * O mesmo envio (a chave) de novo devolve a conta já lançada.
 */
export async function lancarContaDoMesDaDespesaFixa(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaContaAPagar> {
  const quem = await daUnidade(db, ator, "financeiro.despesas_fixas");
  const d = validar(esquemaContaDoMes, dados);
  const mesAtual = await mesDaLoja(db, quem.unidadeId);
  if (d.mes < somarMeses(mesAtual, -MESES_DA_CONTA_A_MAO) || d.mes > somarMeses(mesAtual, MESES_DA_CONTA_A_MAO) || d.mes < "2020-01")
    throw new ErroDeRegra("dados_invalidos", "Mês fora do permitido (até 12 meses para trás ou para a frente).");
  const hoje = await hojeNaLoja(db, quem.unidadeId);
  const limite = `${Number(hoje.slice(0, 4)) + L.anosAFrente}${hoje.slice(4)}`;
  if (d.vencimento !== undefined && (d.vencimento < "2020-01-01" || d.vencimento > limite)) throw new ErroDeRegra("dados_invalidos", "Vencimento fora do permitido.");
  let contaId: number;
  try {
    contaId = await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_conta_pagar_envio:${d.chave}`}))`.execute(trx);
      await travarMes(trx, d.id, d.mes);
      const modelo = (await sql<{ id: number }>`SELECT id FROM fin_despesa_fixa WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)).rows[0];
      if (!modelo) throw new ErroDeRegra("nao_encontrado", "Despesa fixa não encontrada.");
      const agora = await modeloAgora(trx, d.id, quem.unidadeId);
      const valorDoMes = d.valorCentavos ?? Number(agora.valor);
      const vencimento = d.vencimento ?? vencimentoNoMes(d.mes, agora.dia);
      const ja = (
        await sql<{ conta_id: number; despesa_id: number | null; mes: string | null; valor: string | null; vencimento: string | null }>`
          SELECT v.conta_id, l.despesa_id, to_char(l.mes, 'YYYY-MM') AS mes, l.valor_enviado::text AS valor, to_char(l.vencimento_enviado, 'YYYY-MM-DD') AS vencimento
          FROM fin_conta_pagar_versao v LEFT JOIN fin_conta_pagar_despesa_fixa l ON l.conta_id = v.conta_id WHERE v.chave = ${d.chave}`.execute(trx)
      ).rows[0];
      if (ja) {
        if (ja.despesa_id !== d.id || ja.mes !== d.mes) throw new ErroDeRegra("conflito", "Este envio já foi usado em outro lançamento. Tente de novo.", { codigo: CODIGO_CHAVE_OUTRA });
        // O reenvio é comparado com o que foi mandado na primeira vez (guardado com a chave), nunca com o modelo de agora (L4).
        if ((ja.valor === null ? null : Number(ja.valor)) !== (d.valorCentavos ?? null) || ja.vencimento !== (d.vencimento ?? null))
          throw new ErroDeRegra("conflito", "Este lançamento já foi gravado com outros dados. Abra a conta de novo.", { codigo: CODIGO_JA_GRAVADO });
        return ja.conta_id;
      }
      if (agora.versao !== d.versao) throw new ErroDeRegra("conflito", "A despesa fixa mudou enquanto você olhava. Abra de novo.", { codigo: CODIGO_VERSAO_MUDOU });
      const outra = (await sql<{ conta_id: number }>`SELECT conta_id FROM fin_conta_pagar_despesa_fixa WHERE despesa_id = ${d.id} AND mes = ${`${d.mes}-01`}::date`.execute(trx)).rows[0];
      if (outra) throw new ErroDeRegra("conflito", `A conta deste mês já foi lançada (conta ${outra.conta_id}).`, { codigo: CODIGO_MES_JA_LANCADO, contaId: outra.conta_id });
      return gravarContaDoMes(trx, {
        despesaId: d.id,
        unidadeId: quem.unidadeId,
        m: d.mes,
        modelo: agora,
        valorCentavos: valorDoMes,
        vencimento,
        chave: d.chave,
        por: quem.usuarioId,
        automatica: false,
        enviado: { valorCentavos: d.valorCentavos ?? null, vencimento: d.vencimento ?? null },
        ip: quem.ip,
      });
    });
  } catch (e) {
    traduzir(e);
  }
  return verContaAPagar(db, ator, { id: contaId });
}

const chaveDoMes = (despesaId: number, m: string) => `despesa-fixa-${String(despesaId).padStart(10, "0")}-${m.replace("-", "")}`;

/** A conta do mês pelo "repetir" (dentro das travas). Devolve se criou e se herdou a aprovação. */
async function gerarUmMes(trx: Banco, despesaId: number, m: string): Promise<{ criou: boolean; aprovada: boolean }> {
  await travarMes(trx, despesaId, m);
  const modelo = (await sql<{ unidade_id: number }>`SELECT unidade_id FROM fin_despesa_fixa WHERE id = ${despesaId} FOR UPDATE`.execute(trx)).rows[0]!;
  const agora = await modeloAgora(trx, despesaId, modelo.unidade_id);
  // Mudou entre a busca e a trava (desligou, mudou o começo) ou outro worker (ou alguém à mão) já lançou: nada a fazer.
  if (!agora.repetir || agora.desde === null || agora.desde > m) return { criou: false, aprovada: false };
  if ((await sql`SELECT 1 FROM fin_conta_pagar_despesa_fixa WHERE despesa_id = ${despesaId} AND mes = ${`${m}-01`}::date`.execute(trx)).rows.length) return { criou: false, aprovada: false };
  const valorDoMes = Number(agora.valor);
  const contaId = await gravarContaDoMes(trx, {
    despesaId,
    unidadeId: modelo.unidade_id,
    m,
    modelo: agora,
    valorCentavos: valorDoMes,
    vencimento: vencimentoNoMes(m, agora.dia),
    chave: chaveDoMes(despesaId, m),
    por: agora.por,
    automatica: true,
  });
  const aprovada = (await sql`SELECT 1 FROM fin_conta_pagar_aprovacao WHERE conta_id = ${contaId}`.execute(trx)).rows.length > 0;
  return { criou: true, aprovada };
}

/** O mês que não foi gerado: um aviso por modelo e mês (sem o erro técnico, que fica na tabela). Já tem conta: nada. */
async function registrarFalhaDoMes(db: Banco, despesaId: number, m: string, erro: unknown): Promise<boolean> {
  const textoDoErro = textoDaConta(erro instanceof Error ? erro.message : String(erro), 400) || "Erro sem mensagem.";
  return db.transaction().execute(async (trx) => {
    await travarMes(trx, despesaId, m);
    if ((await sql`SELECT 1 FROM fin_conta_pagar_despesa_fixa WHERE despesa_id = ${despesaId} AND mes = ${`${m}-01`}::date`.execute(trx)).rows.length) return false;
    if ((await sql`SELECT 1 FROM fin_despesa_fixa_falha WHERE despesa_id = ${despesaId} AND mes = ${`${m}-01`}::date`.execute(trx)).rows.length) return false;
    const x = (
      await sql<{ unidade_id: number; descricao: string }>`
        SELECT d.unidade_id, v.descricao FROM fin_despesa_fixa d
        JOIN LATERAL (SELECT descricao FROM fin_despesa_fixa_versao v WHERE v.despesa_id = d.id ORDER BY v.versao DESC LIMIT 1) v ON true
        WHERE d.id = ${despesaId}`.execute(trx)
    ).rows[0]!;
    const [a, mm] = m.split("-");
    const avisoId = await criarAlerta(trx, {
      unidadeId: x.unidade_id,
      paraCargos: CARGOS_DO_AVISO_DA_DESPESA_FIXA,
      tipo: TIPO_DO_AVISO_DA_DESPESA_FIXA,
      prioridade: "urgente",
      // O aviso não pede lançamento à mão (revisão do PR 771, 2ª rodada, B1): o sistema continua tentando, e uma conta avulsa
      // entraria em dobro com a que ele gerar.
      texto: `A despesa fixa "${textoDaConta(x.descricao, 120)}" ainda não gerou a conta de ${mm}/${a}. O sistema continua tentando: não lance conta avulsa. Confira a categoria e o fornecedor da despesa fixa ou avise um sócio ou o administrador.`,
      dados: { despesaFixaId: despesaId, mes: m },
    });
    await sql`INSERT INTO fin_despesa_fixa_falha (despesa_id, mes, erro, aviso_id) VALUES (${despesaId}, ${`${m}-01`}::date, ${textoDoErro}, ${avisoId}::bigint)`.execute(trx);
    return true;
  });
}

/**
 * Uma volta do "repetir todo mês" (o worker, de hora em hora e ao subir): para cada modelo com o "repetir" ligado, o mês
 * anterior (a volta perdida na virada), o de hoje e o seguinte, desde o "desde", já no dia de gerar (dia 1 ou 10 dias antes do
 * vencimento) e ainda sem conta. Cada mês na sua transação: a falha de um não segura os outros. `hoje` e `agora` (só para os
 * testes): o dia da loja e o instante da volta (só `hoje`: o meio-dia daquele dia na loja).
 */
export async function gerarContasDasDespesasFixas(
  db: Banco,
  opcoes: { hoje?: string; agora?: Date } = {},
): Promise<{ criadas: number; aprovadas: number; falhas: number; passageiras: number; avisos: number }> {
  const hoje = opcoes.hoje ?? null;
  const agora = opcoes.agora ? opcoes.agora.toISOString() : null;
  const feitos = { criadas: 0, aprovadas: 0, falhas: 0, passageiras: 0, avisos: 0 };
  const meses = (
    await sql<{ despesa_id: number; mes: string; atrasado: boolean }>`
      SELECT d.id AS despesa_id, to_char(g.m, 'YYYY-MM') AS mes,
        -- 24 horas depois do mais tarde entre o dia de gerar, o "repetir" ligado e a aprovação do modelo (2ª rodada, L3).
        h.agora >= greatest(
          (least(g.m::date, fin_vencimento_no_mes(g.m::date, v.dia_vencimento) - 10)::timestamp AT TIME ZONE u.fuso_horario),
          ligado.em, aprovado.em) + interval '24 hours' AS atrasado
      FROM fin_despesa_fixa d JOIN unidade u ON u.id = d.unidade_id
      CROSS JOIN LATERAL (SELECT * FROM fin_despesa_fixa_versao v WHERE v.despesa_id = d.id ORDER BY v.versao DESC LIMIT 1) v
      -- Quando o "repetir" foi ligado: a versão mais nova com ele ligado cuja anterior estava desligada (ou a primeira).
      CROSS JOIN LATERAL (
        SELECT max(x.em) AS em FROM fin_despesa_fixa_versao x
        LEFT JOIN fin_despesa_fixa_versao y ON y.despesa_id = x.despesa_id AND y.versao = x.versao - 1
        WHERE x.despesa_id = d.id AND x.repetir AND NOT coalesce(y.repetir, false)) ligado
      CROSS JOIN LATERAL (SELECT max(a.em) AS em FROM fin_despesa_fixa_aprovacao a WHERE a.despesa_id = d.id AND a.versao = v.versao) aprovado
      CROSS JOIN LATERAL (
        SELECT coalesce(${hoje}::date, (coalesce(${agora}::timestamptz, clock_timestamp()) AT TIME ZONE u.fuso_horario)::date) AS dia,
          coalesce(${agora}::timestamptz, (${hoje}::date + time '12:00') AT TIME ZONE u.fuso_horario, clock_timestamp()) AS agora) h
      CROSS JOIN LATERAL generate_series(date_trunc('month', h.dia) - interval '1 month', date_trunc('month', h.dia) + interval '1 month', interval '1 month') AS g(m)
      WHERE v.repetir AND g.m::date >= v.desde
        AND h.dia >= least(g.m::date, fin_vencimento_no_mes(g.m::date, v.dia_vencimento) - 10)
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa l WHERE l.despesa_id = d.id AND l.mes = g.m::date)
      ORDER BY d.id, g.m LIMIT ${MESES_POR_VOLTA}`.execute(db)
  ).rows;
  let primeiroErro: unknown = null;
  for (const x of meses)
    try {
      const r = await db.transaction().execute((trx) => gerarUmMes(trx, x.despesa_id, x.mes));
      if (r.criou) feitos.criadas++;
      if (r.aprovada) feitos.aprovadas++;
    } catch (erro) {
      if (falhaPassageira(erro)) {
        feitos.passageiras++;
        // Passou 24 horas do dia de gerar sem a conta nascer: avisa, seja qual for o erro (revisão do PR 771, L3).
        if (!x.atrasado) continue;
      } else feitos.falhas++;
      try {
        if (await registrarFalhaDoMes(db, x.despesa_id, x.mes, erro)) feitos.avisos++;
      } catch (e) {
        primeiroErro ??= e;
      }
    }
  if (primeiroErro) throw primeiroErro;
  return feitos;
}

// ---------------------------------------------------------------- ler

type LinhaDaVersao = {
  despesa_id: number;
  versao: number;
  fornecedor_id: number | null;
  fornecedor: string | null;
  categoria_id: number;
  categoria: string;
  grupo: string;
  descricao: string;
  valor: string;
  dia: number;
  repetir: boolean;
  desde: string | null;
  rateio: LinhaDoRateio[] | null;
  motivo: string | null;
  por: string;
  por_id: number;
  em: string;
};

/** As versões dos modelos, da mais nova para a mais antiga em cada um. */
async function versoes(db: Banco, despesas: number[]): Promise<(VersaoDaDespesaFixa & { despesaId: number; porId: number })[]> {
  if (despesas.length === 0) return [];
  const linhas = (
    await sql<LinhaDaVersao>`
      SELECT v.despesa_id, v.versao, v.fornecedor_id, f.nome AS fornecedor, v.categoria_id, c.nome AS categoria, g.nome AS grupo, v.descricao,
        v.valor_centavos::text AS valor, v.dia_vencimento AS dia, v.repetir, to_char(v.desde, 'YYYY-MM') AS desde, v.motivo, u.nome AS por, v.por AS por_id,
        to_char(v.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em,
        (SELECT json_agg(json_build_object('frente', r.frente, 'centesimos', r.centesimos)
           ORDER BY array_position(ARRAY['cozinha', 'cafeteria', 'delivery'], r.frente)) FROM fin_despesa_fixa_rateio r WHERE r.versao_id = v.id) AS rateio
      FROM fin_despesa_fixa_versao v
      JOIN fin_categoria c ON c.id = v.categoria_id JOIN fin_categoria g ON g.id = c.pai_id
      LEFT JOIN fornecedor f ON f.id = v.fornecedor_id
      JOIN usuario u ON u.id = v.por
      WHERE v.despesa_id = ANY(${despesas}::int[])
      ORDER BY v.despesa_id, v.versao DESC`.execute(db)
  ).rows;
  return linhas.map((l) => ({
    despesaId: l.despesa_id,
    versao: l.versao,
    fornecedorId: l.fornecedor_id,
    fornecedor: l.fornecedor,
    categoriaId: l.categoria_id,
    categoria: l.categoria,
    grupo: l.grupo,
    descricao: l.descricao,
    valorCentavos: Number(l.valor),
    diaVencimento: l.dia,
    repetir: l.repetir,
    desde: l.desde,
    rateio: l.rateio ?? [],
    motivo: l.motivo,
    por: l.por,
    porId: l.por_id,
    em: l.em,
  }));
}

const tirar = ({ despesaId: _d, porId: _p, ...v }: VersaoDaDespesaFixa & { despesaId: number; porId: number }): VersaoDaDespesaFixa => v;

async function montarDetalhe(db: Banco, unidadeId: number, despesaId: number, quem: Pick<Ator, "usuarioId" | "cargoAtivo">): Promise<DetalheDaDespesaFixa> {
  const modelo = (
    await sql<{ id: number; criado_por: string; criado_por_id: number; criado_em: string }>`
      SELECT d.id, u.nome AS criado_por, d.criado_por AS criado_por_id, to_char(d.criado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS criado_em
      FROM fin_despesa_fixa d JOIN usuario u ON u.id = d.criado_por WHERE d.id = ${despesaId} AND d.unidade_id = ${unidadeId}`.execute(db)
  ).rows[0];
  if (!modelo) throw new ErroDeRegra("nao_encontrado", "Despesa fixa não encontrada.");
  const todas = await versoes(db, [despesaId]);
  const [atual, ...anteriores] = todas;
  if (!atual) throw new ErroDeRegra("nao_encontrado", "Despesa fixa não encontrada.");
  const aprovacoes = (
    await sql<{ versao: number; por: string; em: string }>`
      SELECT a.versao, u.nome AS por, to_char(a.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em
      FROM fin_despesa_fixa_aprovacao a JOIN usuario u ON u.id = a.por WHERE a.despesa_id = ${despesaId} ORDER BY a.versao DESC`.execute(db)
  ).rows;
  const aprovacao = aprovacoes.find((a) => a.versao === atual.versao) ?? null;
  const contas: ContaDaDespesaFixa[] = (
    await sql<{ mes: string; conta_id: number; automatica: boolean; herdou: boolean; cancelada: boolean }>`
      SELECT to_char(l.mes, 'YYYY-MM') AS mes, l.conta_id, l.automatica, l.despesa_aprovacao_id IS NOT NULL AS herdou,
        EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = l.conta_id) AS cancelada
      FROM fin_conta_pagar_despesa_fixa l WHERE l.despesa_id = ${despesaId} ORDER BY l.mes DESC`.execute(db)
  ).rows.map((c) => ({ mes: c.mes, contaId: c.conta_id, automatica: c.automatica, herdouAprovacao: c.herdou, cancelada: c.cancelada }));
  const gerencia = pode(quem.cargoAtivo, "financeiro.despesas_fixas");
  return {
    id: modelo.id,
    atual: tirar(atual),
    anteriores: anteriores.map(tirar),
    aprovacao,
    aprovacoes,
    contas,
    criadoPor: modelo.criado_por,
    criadoEm: modelo.criado_em,
    podeMudar: gerencia,
    podeAprovar: aprovacao === null && pode(quem.cargoAtivo, "financeiro.contas_pagar_aprovar") && quem.usuarioId !== modelo.criado_por_id && !todas.some((v) => v.porId === quem.usuarioId),
    podeLancarMes: gerencia,
    mesesSemConta: atual.repetir ? mesesSemContaDoRepetir(atual.desde, atual.diaVencimento, await hojeNaLoja(db, unidadeId), new Set(contas.map((c) => c.mes))) : [],
  };
}

export async function verDespesaFixa(db: Banco, ator: Ator | null, dados: { id: number }): Promise<DetalheDaDespesaFixa> {
  const quem = await daUnidade(db, ator, "financeiro.ver", ALVO, Number.isInteger(dados.id) && dados.id > 0 && dados.id <= MAIOR_ID ? dados.id : undefined);
  if (!Number.isInteger(dados.id) || dados.id < 1 || dados.id > MAIOR_ID) throw new ErroDeRegra("nao_encontrado", "Despesa fixa não encontrada.");
  return montarDetalhe(db, quem.unidadeId, dados.id, quem);
}

/** As despesas fixas da loja, da mais nova para a mais antiga, com a versão que vale e se está aprovada. */
export async function listarDespesasFixas(db: Banco, ator: Ator | null): Promise<{ despesas: DespesaFixaNaLista[]; podeLancar: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const ids = (
    await sql<{ id: number; aprovada: boolean; ultimo: string | null }>`
      SELECT d.id,
        EXISTS (SELECT 1 FROM fin_despesa_fixa_aprovacao a WHERE a.despesa_id = d.id
          AND a.versao = (SELECT max(v.versao) FROM fin_despesa_fixa_versao v WHERE v.despesa_id = d.id)) AS aprovada,
        (SELECT to_char(max(l.mes), 'YYYY-MM') FROM fin_conta_pagar_despesa_fixa l WHERE l.despesa_id = d.id) AS ultimo
      FROM fin_despesa_fixa d WHERE d.unidade_id = ${quem.unidadeId} ORDER BY d.id DESC LIMIT 500`.execute(db)
  ).rows;
  const atuais = new Map<number, VersaoDaDespesaFixa>();
  for (const v of await versoes(db, ids.map((i) => i.id))) if (!atuais.has(v.despesaId)) atuais.set(v.despesaId, tirar(v));
  return {
    despesas: ids.filter((i) => atuais.has(i.id)).map((i) => ({ id: i.id, atual: atuais.get(i.id)!, aprovada: i.aprovada, ultimoMes: i.ultimo })),
    podeLancar: pode(quem.cargoAtivo, "financeiro.despesas_fixas"),
  };
}
