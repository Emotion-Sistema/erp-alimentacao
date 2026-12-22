/**
 * Textos e selos comuns das telas Fechamentos do caixa e Cofre (decisão 0042, parte 7). Nenhuma conta de dinheiro:
 * só escrevem o que o servidor mandou (centavos inteiros) com a palavra e a cor da situação.
 */
import { SeloDeSituacao, type Situacao } from "@erp/interface";
import { NOME_DA_SITUACAO_DO_FECHAMENTO, reais, type RecontagemDoEnvelope, type SituacaoDoFechamento } from "@erp/dominio/caixa";

const FUSO = "America/Sao_Paulo";
const formatoDia = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: FUSO });
const formatoHora = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: FUSO });

/** "05/12/2026" no fuso da loja. */
export const diaDe = (v: string) => formatoDia.format(new Date(v));
/** "15h30" no fuso da loja. */
export const horaDe = (v: string) => formatoHora.format(new Date(v)).replace(":", "h");
/** "05/12/2026 às 15h30". */
export const quandoDe = (v: string) => `${diaDe(v)} às ${horaDe(v)}`;
/** Hora só, se for hoje; senão, dia e hora. */
export const desdeDe = (v: string) => (diaDe(v) === formatoDia.format(new Date()) ? horaDe(v) : quandoDe(v));

/** "Sobra de R$ 2,00", "Falta de R$ 20,00" ou "Sem diferença" (frases do relatório e das mensagens). */
export const textoDaDiferenca = (c: number) => (c === 0 ? "Sem diferença" : `${c > 0 ? "Sobra" : "Falta"} de ${reais(Math.abs(c))}`);

/** O que a tela escreve no lugar de um número da gaveta que espera a recontagem dos envelopes (decisão 0069). */
export const DEPOIS_DA_RECONTAGEM = "Depois da recontagem";

/** Um valor em reais, ou "Depois da recontagem" quando o servidor não manda o número (decisão 0069). */
export const reaisOu = (c: number | null) => (c === null ? DEPOIS_DA_RECONTAGEM : reais(c));

/**
 * Selo da diferença: "Sem diferença" (verde), "Falta R$ 20,00" (vermelho) ou "Sobra R$ 2,00" (âmbar). Sem o número (envelope
 * esperando a recontagem, decisão 0069): "Depois da recontagem" (cinza).
 */
export function seloDaDiferenca(c: number | null): { situacao: Situacao; texto: string } {
  if (c === null) return { situacao: "inativo", texto: DEPOIS_DA_RECONTAGEM };
  if (c === 0) return { situacao: "ok", texto: "Sem diferença" };
  return c < 0 ? { situacao: "urgente", texto: `Falta ${reais(-c)}` } : { situacao: "atencao", texto: `Sobra ${reais(c)}` };
}

const SITUACAO_DO_FECHAMENTO: Record<SituacaoDoFechamento, Situacao> = { conferido: "ok", conferido_pelo_gerente: "info", para_conferir: "atencao", esperando_recontagem: "atencao" };

/** Selo da situação do fechamento, com a palavra de sempre ("Para conferir", "Conferido pelo gerente"...). */
export const seloDoFechamento = (s: SituacaoDoFechamento) => ({ situacao: SITUACAO_DO_FECHAMENTO[s], texto: NOME_DA_SITUACAO_DO_FECHAMENTO[s] });

/** Selo da recontagem do envelope: "Para recontar", "Não encontrado" ou a diferença achada pelo gerente. */
export function seloDaRecontagem(r: RecontagemDoEnvelope | null): { situacao: Situacao; texto: string } {
  if (!r) return { situacao: "atencao", texto: "Para recontar" };
  if (!r.encontrado) return { situacao: "urgente", texto: "Não encontrado" };
  // Decisão 0069 (H8): outro envelope do caixa ainda espera; o resultado aparece quando todos forem recontados.
  if (r.diferencaCentavos === null) return { situacao: "info", texto: "Recontado" };
  return seloDaDiferenca(r.diferencaCentavos);
}

/** Soma de centavos inteiros (exata), para o total de uma lista que o servidor mandou. */
export const somar = (valores: number[]) => Number(valores.reduce((s, v) => s + BigInt(v), 0n));
/** A soma, ou nulo se algum valor veio escondido (decisão 0069). */
export const somarOu = (valores: (number | null)[]) => (valores.some((v) => v === null) ? null : somar(valores as number[]));

/** Selo de situação com a palavra (as funções acima dizem qual e o texto). */
export function Selo({ s, testid }: { s: { situacao: Situacao; texto: string }; testid?: string }) {
  return (
    <SeloDeSituacao situacao={s.situacao} data-testid={testid}>
      {s.texto}
    </SeloDeSituacao>
  );
}
