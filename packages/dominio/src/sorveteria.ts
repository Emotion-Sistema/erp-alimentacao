/**
 * O dia da sorveteria 60 Sabores no financeiro e no painel (E21 parte 3; RC-11 caminho 5; RC-15; migração 0063;
 * decisão 0046).
 *
 * - **Interface única de coleta** (`FonteDaSorveteria`): cada caminho do RC-11 (lançamento à mão, exportação, API,
 *   e-mail, XML) só precisa entregar o fechamento do dia no mesmo formato (`FechamentoColetado`). Daí em diante é tudo
 *   igual: versão, financeiro e painel. Trocar a fonte não mexe no painel (o painel lê o que ficou gravado). Hoje existe
 *   só a fonte `manual`. Nenhuma fonte escreve no sistema da franquia (somente leitura).
 * - **Versões, nunca apagar** (RC-17): o primeiro lançamento do dia é a versão 1; a correção é a versão seguinte, com
 *   motivo. O mesmo fechamento de novo (toque duplo, reenvio, outra fonte com os mesmos números) não cria versão.
 *   Quem corrige diz qual versão estava vendo: se outra pessoa lançou no meio, a segunda é recusada (nada se perde).
 * - **Financeiro**: o dinheiro do dia entra pela origem `sorveteria_dia` (`lancarOrigemNa`, decisão 0044), canal
 *   `sorveteria`, como linha PRÓPRIA: não se mistura com o caixa da casa nem com o estoque. A correção entra só pela
 *   diferença (compensação). Tudo na mesma transação, com o dia travado.
 * - **Permissão**: lançar = `sorveteria.lancar` (supervisor e gerência). Ver o valor (o que foi lançado e o resultado)
 *   = `faturamento.ver` (sócios, administrador e financeiro; o gerente que não é sócio e o supervisor lançam sem ver o
 *   valor depois de gravado). Conferida aqui, no servidor.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { reais } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { lancarOrigemNa, type LinhaDoLancamento } from "./financeiro";
import { pode } from "./permissoes";
import { ALVO, dataCurta, daVersao, exigirNaUnidade, hojeDaLoja, somarDias, versoesDosDias, type VersaoSql } from "./sorveteria-leitura";
import type { Ator } from "./sessao";
import {
  DIAS_PARA_LANCAR,
  DIAS_RECENTES,
  FORMAS_DA_SORVETERIA,
  MAIOR_PESO_EM_GRAMAS,
  MAIOR_VALOR_DA_SORVETERIA,
  MAIS_ATENDIMENTOS,
  somaDasFormas,
  textoDaOrigem,
  type FechamentoColetado,
  type FormaDaSorveteria,
  type ResultadoDoLancamentoDaSorveteria,
  type TelaDoDiaDaSorveteria,
  type TipoDeFonteDaSorveteria,
} from "./sorveteria-comum";
import { validar } from "./validar";

export * from "./sorveteria-comum";
export { resultadoDaSorveteria } from "./sorveteria-leitura";


/**
 * A interface única de coleta (RC-11: "construir atrás de uma interface única, para trocar o caminho sem mexer no
 * painel"). Uma fonte só LÊ o fechamento do dia (da tela, de um arquivo exportado, da API) e o devolve no formato comum.
 * Quem grava, versiona, lança no financeiro e confere a permissão é `registrarFechamentoDaSorveteria`, igual para todas.
 */
export interface FonteDaSorveteria {
  readonly tipo: TipoDeFonteDaSorveteria;
  coletar(entrada: unknown): Promise<FechamentoColetado> | FechamentoColetado;
}

const centavos = (rotulo: string) =>
  z
    .number({ error: `${rotulo}: um valor em reais.` })
    .int(`${rotulo}: um valor em reais.`)
    .min(0, `${rotulo}: o valor não pode ser negativo.`)
    .max(MAIOR_VALOR_DA_SORVETERIA, `${rotulo}: valor alto demais.`);
const NOME_NO_ERRO: Readonly<Record<FormaDaSorveteria, string>> = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  debito: "Débito",
  credito: "Crédito",
  vale_refeicao: "Vale-refeição",
  vale_alimentacao: "Vale-alimentação",
};
const esquemaFormas = z
  .object(Object.fromEntries(FORMAS_DA_SORVETERIA.map((f) => [f, centavos(NOME_NO_ERRO[f])])) as Record<FormaDaSorveteria, ReturnType<typeof centavos>>, {
    error: "Diga o valor de cada forma de pagamento.",
  })
  .strict();

/** O fechamento como a fonte entrega: o mesmo para todas as fontes (o total tem de ser a soma das formas). */
const esquemaColetado = z
  .object({
    dia: z.iso.date({ error: "Dia em formato inválido (use AAAA-MM-DD)." }),
    totalCentavos: centavos("Total vendido"),
    atendimentos: z
      .number({ error: "Atendimentos: um número inteiro." })
      .int("Atendimentos: um número inteiro.")
      .min(0, "Atendimentos: não pode ser negativo.")
      .max(MAIS_ATENDIMENTOS, "Atendimentos: número alto demais."),
    formas: esquemaFormas,
    pesoGramas: z
      .number({ error: "Peso em formato inválido." })
      .int("Peso em formato inválido.")
      .min(0, "Peso em formato inválido.")
      .max(MAIOR_PESO_EM_GRAMAS, "Peso alto demais.")
      .nullable(),
    referencia: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((v) => !/\p{Cc}/u.test(v), "Referência com caractere inválido.")
      .nullable(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const soma = somaDasFormas(d.formas);
    if (soma !== d.totalCentavos)
      ctx.addIssue({
        code: "custom",
        message: `A soma das formas de pagamento (${reais(soma)}) não bate com o total vendido (${reais(d.totalCentavos)}). Confira os números do fechamento da franquia.`,
      });
  });

/** O que a tela manda no lançamento à mão (os mesmos números, sem referência). */
const esquemaManual = z
  .object({
    dia: z.unknown(),
    totalCentavos: z.unknown(),
    atendimentos: z.unknown(),
    formas: z.unknown(),
    pesoGramas: z.unknown().optional(),
  })
  .strict();

/** A primeira fonte: o fechamento lançado à mão na tela (RC-11, caminho 5). */
export const FONTE_MANUAL: FonteDaSorveteria = {
  tipo: "manual",
  coletar(entrada) {
    const d = validar(esquemaManual, entrada);
    return validar(esquemaColetado, { ...d, pesoGramas: d.pesoGramas ?? null, referencia: null });
  },
};

const esquemaControle = z
  .object({
    /** A versão que a tela via (0 = nenhuma): a correção em cima de outra que chegou no meio é recusada. */
    versaoVista: z.number({ error: "Abra o dia de novo antes de lançar." }).int("Abra o dia de novo antes de lançar.").min(0, "Abra o dia de novo antes de lançar.").max(1000, "Abra o dia de novo antes de lançar."),
    motivo: z
      .string({ error: "Motivo em formato inválido." })
      .trim()
      .max(200, "Motivo com no máximo 200 letras.")
      .refine((v) => !/\p{Cc}/u.test(v), "Motivo com caractere inválido.")
      .optional(),
  })
  .strict();

/** Assinatura dos números (sem autor, fonte nem referência): o mesmo fechamento é o mesmo lançamento. */
const assinar = (c: FechamentoColetado) =>
  createHash("sha256")
    .update(JSON.stringify([c.dia, c.totalCentavos, c.atendimentos, FORMAS_DA_SORVETERIA.map((f) => c.formas[f]), c.pesoGramas]))
    .digest("hex");

const origemIdDo = (unidadeId: number, dia: string) => `${unidadeId}-${dia}`;

/** As linhas do financeiro: uma por forma com valor, venda no canal sorveteria, competência = o dia. */
const linhasDoDia = (c: FechamentoColetado): LinhaDoLancamento[] =>
  FORMAS_DA_SORVETERIA.filter((f) => c.formas[f] > 0).map((f) => ({
    competencia: c.dia,
    tipo: "venda",
    forma: f,
    bandeira: null,
    canal: "sorveteria",
    // O fechamento da franquia não diz quantos pagamentos houve em cada forma: só o valor. Os atendimentos ficam no
    // fechamento da sorveteria (número da operação, não do financeiro).
    quantidade: 0,
    valorCentavos: c.formas[f],
  }));

// ---------------------------------------------------------------- registrar (todas as fontes)

/** Só para testes: o relógio injetado (ex.: a virada da meia-noite no fuso da loja). */
export type OpcoesDaSorveteria = { agora?: Date };

/**
 * Grava o fechamento de um dia vindo de qualquer fonte e lança o dinheiro no financeiro, numa transação, com o dia
 * travado. Primeira vez: versão 1 e o original no financeiro. Mesmos números de novo: nada (devolve a versão que já
 * está). Números diferentes: versão nova com motivo e, no financeiro, só a diferença. Quem corrige diz a versão que via.
 *
 * Sem vazar o valor (revisão de 09/12/2026): quem não vê o faturamento não pode usar a resposta para adivinhar o número
 * que outra pessoa gravou. Por isso:
 * - "nada mudou" só sai para quem vê o faturamento, para quem gravou a última versão ou para quem diz que estava vendo a
 *   versão atual; com a versão velha e os números de outra pessoa, a resposta é o mesmo conflito de números diferentes;
 * - na correção em cima da versão atual de outra pessoa, o motivo é conferido ANTES de comparar os números (a mesma
 *   recusa para iguais e diferentes);
 * - o conflito fica na auditoria (sem valores).
 */
export async function registrarFechamentoDaSorveteria(
  db: Banco,
  ator: Ator | null,
  fonte: FonteDaSorveteria,
  entrada: unknown,
  controle: unknown,
  opcoes: OpcoesDaSorveteria = {},
): Promise<ResultadoDoLancamentoDaSorveteria> {
  const quem = await exigirNaUnidade(db, ator, "sorveteria.lancar");
  const ctrl = validar(esquemaControle, controle);
  const c = validar(esquemaColetado, await fonte.coletar(entrada));
  const assinatura = assinar(c);
  const veValores = pode(quem.cargoAtivo, "faturamento.ver");
  type Saida = { ok: ResultadoDoLancamentoDaSorveteria } | { conflito: string; versaoAtual: number };
  const saida: Saida = await db.transaction().execute(async (trx): Promise<Saida> => {
    const { hoje, minimo } = await hojeDaLoja(trx, quem.unidadeId, opcoes.agora);
    if (c.dia > hoje) throw new ErroDeRegra("dados_invalidos", "O dia ainda não aconteceu: lance o fechamento depois que a sorveteria fechar.");
    if (c.dia < minimo) throw new ErroDeRegra("dados_invalidos", `Só dá para lançar ou corrigir até ${DIAS_PARA_LANCAR} dias atrás (desde ${dataCurta(minimo)}). Para um dia mais antigo, fale com os sócios.`);
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`sorveteria_dia:${quem.unidadeId}:${c.dia}`}))`.execute(trx);
    const atual = (await versoesDosDias(trx, quem.unidadeId, c.dia, c.dia))[0];
    const vista = atual?.versao ?? 0;
    const motivoDado = ctrl.motivo ?? "";
    // Correção em cima da versão atual: o motivo antes de comparar os números.
    if (atual && ctrl.versaoVista === vista && !veValores && atual.por_id !== quem.usuarioId && motivoDado.length < 5) throw new ErroDeRegra("dados_invalidos", "Diga o motivo da correção (pelo menos 5 letras).");
    if (atual && atual.assinatura === assinatura && (veValores || atual.por_id === quem.usuarioId || ctrl.versaoVista === vista))
      return { ok: { dia: c.dia, versao: atual.versao, repetido: true, financeiro: { criado: false, versao: null }, origem: textoDaOrigem(atual.fonte, atual.por, atual.em_dia) } };
    if (ctrl.versaoVista !== vista)
      return {
        conflito: atual
          ? `O fechamento de ${dataCurta(c.dia)} foi lançado agora há pouco por ${atual.por ?? "outra fonte"} (${atual.em_texto}). Abra o dia de novo e confira antes de corrigir.`
          : "Este dia mudou enquanto você lançava. Abra o dia de novo.",
        versaoAtual: vista,
      };
    const versao = vista + 1;
    const motivo = versao > 1 ? motivoDado : null;
    if (motivo !== null && motivo.length < 5) throw new ErroDeRegra("dados_invalidos", "Diga o motivo da correção (pelo menos 5 letras).");
    const linhas = linhasDoDia(c);
    // Dia todo zerado (sorveteria fechada ou sem venda) e nada lançado antes: nenhum lançamento vazio no financeiro. O
    // dia fica registrado no fechamento da sorveteria (conta como lançado). Se já havia dinheiro, a correção para zero
    // entra como compensação (as linhas negativas).
    const jaNoFinanceiro =
      linhas.length > 0 ||
      !!(await sql<{ x: number }>`SELECT 1 AS x FROM fin_lancamento WHERE origem_tipo = 'sorveteria_dia' AND origem_id = ${origemIdDo(quem.unidadeId, c.dia)} LIMIT 1`.execute(trx)).rows[0];
    const fin = jaNoFinanceiro
      ? await lancarOrigemNa(trx, {
          unidadeId: quem.unidadeId,
          origemTipo: "sorveteria_dia",
          origemId: origemIdDo(quem.unidadeId, c.dia),
          ...(motivo ? { motivo: `Correção do fechamento da sorveteria: ${motivo}`.slice(0, 300) } : {}),
          linhas,
        })
      : { lancamentoId: null, versao: null, criado: false };
    await sql`
      INSERT INTO sorveteria_fechamento (unidade_id, dia, versao, fonte, referencia, total_centavos, atendimentos,
        dinheiro_centavos, pix_centavos, debito_centavos, credito_centavos, vale_refeicao_centavos, vale_alimentacao_centavos,
        peso_gramas, assinatura, motivo, por, lancamento_id)
      VALUES (${quem.unidadeId}, ${c.dia}::date, ${versao}, ${fonte.tipo}, ${c.referencia}, ${c.totalCentavos}, ${c.atendimentos},
        ${c.formas.dinheiro}, ${c.formas.pix}, ${c.formas.debito}, ${c.formas.credito}, ${c.formas.vale_refeicao}, ${c.formas.vale_alimentacao},
        ${c.pesoGramas}, ${assinatura}, ${motivo}, ${quem.usuarioId}, ${fin.criado ? fin.lancamentoId : null})`.execute(trx);
    // Na auditoria vai quem, quando, o dia, a versão e o motivo; o valor não. O motivo só aparece na auditoria para quem
    // vê o faturamento (consultarAuditoria), porque alguém pode ter escrito um número nele.
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "sorveteria.lancar",
      resultado: "permitido",
      alvoTipo: ALVO.tipo,
      alvoId: c.dia,
      detalhes: { versao, fonte: fonte.tipo, ...(motivo ? { motivo } : {}) },
      ip: quem.ip ?? null,
    });
    const gravada = (await versoesDosDias(trx, quem.unidadeId, c.dia, c.dia))[0]!;
    return { ok: { dia: c.dia, versao, repetido: false, financeiro: { criado: fin.criado, versao: fin.versao }, origem: textoDaOrigem(gravada.fonte, gravada.por, gravada.em_dia) } };
  });
  if ("ok" in saida) return saida.ok;
  // Fora da transação (que não gravou nada): a recusa fica na auditoria, sem valores.
  await auditar(db, {
    usuarioId: quem.usuarioId,
    acao: "sorveteria.lancar",
    resultado: "recusado",
    alvoTipo: ALVO.tipo,
    alvoId: c.dia,
    detalhes: { recusa: "versao_velha", versaoVista: ctrl.versaoVista, versaoAtual: saida.versaoAtual, fonte: fonte.tipo },
    ip: quem.ip ?? null,
  });
  throw new ErroDeRegra("conflito", saida.conflito);
}

/**
 * Lançamento à mão (a tela; a fonte `manual`). Corpo: o dia, o total, os atendimentos, o valor de cada forma e, se
 * quiser, o peso; mais a versão que a tela via (`versaoVista`) e, na correção, o `motivo`.
 */
export async function lancarDiaDaSorveteria(db: Banco, ator: Ator | null, dados: unknown, opcoes: OpcoesDaSorveteria = {}): Promise<ResultadoDoLancamentoDaSorveteria> {
  await exigirNaUnidade(db, ator, "sorveteria.lancar");
  if (typeof dados !== "object" || dados === null || Array.isArray(dados)) throw new ErroDeRegra("dados_invalidos", "Dados inválidos.");
  const { versaoVista, motivo, ...entrada } = dados as Record<string, unknown>;
  return registrarFechamentoDaSorveteria(db, ator, FONTE_MANUAL, entrada, { versaoVista, ...(motivo !== undefined ? { motivo } : {}) }, opcoes);
}

// ---------------------------------------------------------------- tela de lançamento

const esquemaTela = z.object({ dia: z.iso.date({ error: "Dia em formato inválido (use AAAA-MM-DD)." }).optional() }).strict();

/**
 * A tela de lançamento: o dia (sem dia: ontem, se ainda falta; senão, hoje), a última versão e as anteriores (com os
 * números só para quem vê o faturamento) e os últimos 8 dias com quem lançou.
 */
export async function telaDoDiaDaSorveteria(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: OpcoesDaSorveteria = {}): Promise<TelaDoDiaDaSorveteria> {
  const quem = await exigirNaUnidade(db, ator, "sorveteria.lancar");
  const d = validar(esquemaTela, dados ?? {});
  const { hoje, minimo } = await hojeDaLoja(db, quem.unidadeId, opcoes.agora);
  const podeVerValores = pode(quem.cargoAtivo, "faturamento.ver");
  const recentesV = await versoesDosDias(db, quem.unidadeId, somarDias(hoje, -(DIAS_RECENTES - 1)), hoje);
  const ultimaDe = new Map<string, VersaoSql>();
  for (const v of recentesV) if (!ultimaDe.has(v.dia)) ultimaDe.set(v.dia, v);
  const recentes: TelaDoDiaDaSorveteria["recentes"] = Array.from({ length: DIAS_RECENTES }, (_, k) => {
    const dia = somarDias(hoje, -k);
    const v = ultimaDe.get(dia);
    return { dia, versao: v?.versao ?? null, por: v?.por ?? null, emTexto: v?.em_texto ?? null };
  });
  const ontem = recentes[1]!.dia;
  const dia = d.dia ?? (ultimaDe.has(ontem) ? hoje : ontem);
  if (dia > hoje) throw new ErroDeRegra("dados_invalidos", "O dia ainda não aconteceu.");
  if (dia < minimo) throw new ErroDeRegra("dados_invalidos", `Só dá para lançar ou corrigir até ${DIAS_PARA_LANCAR} dias atrás.`);
  const versoes = (await versoesDosDias(db, quem.unidadeId, dia, dia)).map((v) => daVersao(v, podeVerValores, quem.usuarioId));
  return { hoje, diaMinimo: minimo, dia, podeVerValores, atual: versoes[0] ?? null, versoes, recentes };
}

