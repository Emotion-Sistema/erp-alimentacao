/**
 * Rascunho da receita na tela (sem React e sem banco): o que a pessoa está digitando na edição da ficha e a
 * montagem do pedido para `POST /api/fichas/previa` (prévia, não grava) e `POST /api/fichas` (grava a versão
 * nova). Quantidade digitada em kg ou L vira g ou ml por fração exata (`quantidadeNaBase`), nunca float.
 * A tela confere o básico para explicar cedo; quem decide é o servidor.
 */
import type { FichaCompleta } from "@erp/dominio";
import type { ParteDaFicha, UnidadeDaFicha } from "@erp/dominio/fichas";
import { inteiroDoCampo, quantidadeNaBase, quantidadeParaCampo, type UnidadeDigitada } from "./contas";
import { TF } from "./textos";

const T = TF.editor;

export type LinhaDoItem = {
  chave: number;
  ingredienteId: number | null;
  preparoId: number | null;
  nome: string;
  unidade: UnidadeDaFicha;
  quantidade: string;
  digitada: UnidadeDigitada;
  medida: string;
  opcional: boolean;
  /** Observação do item (vem da planilha; a tela não muda, mas não perde). */
  observacao: string | null;
};
export type LinhaDeTexto = { chave: number; texto: string };
export type LinhaDaEtapa = { chave: number; texto: string; minutos: string };

export type Rascunho = {
  nome: string;
  rende: string;
  rendeEm: UnidadeDigitada;
  porcao: string;
  porcaoUnidade: UnidadeDaFicha;
  tempo: string;
  validade: string;
  itens: LinhaDoItem[];
  pendencias: LinhaDeTexto[];
  etapas: LinhaDaEtapa[];
  equipamentos: LinhaDeTexto[];
  observacoes: string;
};

let proximaChave = 0;
export const novaChave = () => ++proximaChave;

/** O rascunho começa igual à versão aberta. */
export function rascunhoDaFicha(f: FichaCompleta): Rascunho {
  const v = f.versao;
  return {
    nome: f.resumo.tipo === "preparo" ? f.resumo.nome : "",
    rende: quantidadeParaCampo(v?.rende ?? null),
    rendeEm: f.resumo.unidadeRendimento ?? "un",
    porcao: quantidadeParaCampo(v?.porcaoQuantidade ?? null),
    porcaoUnidade: v?.porcaoUnidade ?? "g",
    tempo: v?.tempoMin == null ? "" : String(v.tempoMin),
    validade: v?.validadeDias == null ? "" : String(v.validadeDias),
    itens: (v?.itens ?? []).map((i) => ({
      chave: novaChave(),
      ingredienteId: i.ingredienteId,
      preparoId: i.preparoId,
      nome: i.nome,
      unidade: i.unidade,
      quantidade: quantidadeParaCampo(i.quantidade),
      digitada: i.unidade,
      medida: i.medidaCaseira ?? "",
      opcional: i.opcional,
      observacao: i.observacao,
    })),
    pendencias: (v?.pendencias ?? []).map((texto) => ({ chave: novaChave(), texto })),
    etapas: (v?.etapas ?? []).map((e) => ({ chave: novaChave(), texto: e.texto, minutos: e.minutos === null ? "" : String(e.minutos) })),
    equipamentos: (v?.equipamentos ?? []).map((texto) => ({ chave: novaChave(), texto })),
    observacoes: v?.observacoes ?? "",
  };
}

/** A receita no formato da API (o mesmo da gravação). */
export type ReceitaDaApi = {
  rende: string | null;
  porcaoQuantidade: string | null;
  porcaoUnidade: UnidadeDaFicha | null;
  tempoMin: number | null;
  validadeDias: number | null;
  etapas: { texto: string; minutos: number | null }[];
  equipamentos: string[];
  observacoes: string | null;
  itens: { ingredienteId?: number; preparoId?: number; quantidade: string | null; opcional: boolean; medidaCaseira: string | null; observacao: string | null }[];
  pendencias: string[];
};

export type Montagem =
  | { ok: true; receita: ReceitaDaApi; nome?: string; chaves: number[] }
  | { ok: false; erro: string; parte: ParteDaFicha | "resumo"; chave?: number };

/**
 * Monta a receita para a API. `nomeAtual` é o nome gravado do preparo (só manda `nome` se mudou). Erro diz em
 * que parte da tela está, para a tela levar a pessoa até lá.
 */
export function montarReceita(r: Rascunho, ficha: { tipo: string; nomeAtual: string }): Montagem {
  const ehPreparo = ficha.tipo === "preparo";
  let nome: string | undefined;
  if (ehPreparo) {
    const n = r.nome.trim().replace(/\s+/g, " ");
    if (n.length < 2 || n.length > 80) return { ok: false, erro: T.erros.nome, parte: "rendimento" };
    if (n !== ficha.nomeAtual) nome = n;
  }
  let rende: string | null = null;
  if (r.rende.trim()) {
    rende = quantidadeNaBase(r.rende, ehPreparo ? r.rendeEm : "un");
    if (rende === null) return { ok: false, erro: T.erros.rende, parte: "resumo" };
  }
  let porcaoQuantidade: string | null = null;
  if (r.porcao.trim()) {
    porcaoQuantidade = quantidadeNaBase(r.porcao, r.porcaoUnidade);
    if (porcaoQuantidade === null) return { ok: false, erro: T.erros.porcao, parte: "rendimento" };
  }
  const tempoMin = inteiroDoCampo(r.tempo, 0, 1440);
  if (tempoMin === undefined) return { ok: false, erro: T.erros.tempo, parte: "rendimento" };
  const validadeDias = inteiroDoCampo(r.validade, 0, 365);
  if (validadeDias === undefined) return { ok: false, erro: T.erros.validade, parte: "rendimento" };
  const itens: ReceitaDaApi["itens"] = [];
  for (const i of r.itens) {
    let quantidade: string | null = null;
    if (i.quantidade.trim()) {
      quantidade = quantidadeNaBase(i.quantidade, i.digitada);
      if (quantidade === null) return { ok: false, erro: T.erros.quantidade(i.nome), parte: "itens", chave: i.chave };
    }
    itens.push({
      ...(i.ingredienteId ? { ingredienteId: i.ingredienteId } : { preparoId: i.preparoId! }),
      quantidade,
      opcional: i.opcional,
      medidaCaseira: i.medida.trim() || null,
      observacao: i.observacao,
    });
  }
  const etapas: ReceitaDaApi["etapas"] = [];
  for (const [k, et] of r.etapas.entries()) {
    if (!et.texto.trim()) return { ok: false, erro: T.erros.etapa(k + 1), parte: "preparo", chave: et.chave };
    const minutos = inteiroDoCampo(et.minutos, 0, 1440);
    if (minutos === undefined) return { ok: false, erro: T.erros.minutos(k + 1), parte: "preparo", chave: et.chave };
    etapas.push({ texto: et.texto.trim(), minutos });
  }
  const equipamentos: string[] = [];
  for (const [k, eq] of r.equipamentos.entries()) {
    const t = eq.texto.trim();
    if (t.length < 2 || t.length > 60) return { ok: false, erro: T.erros.equipamento(k + 1), parte: "preparo", chave: eq.chave };
    equipamentos.push(t);
  }
  const pendencias: string[] = [];
  for (const [k, p] of r.pendencias.entries()) {
    const t = p.texto.trim().replace(/\s+/g, " ");
    if (t.length < 2 || t.length > 200) return { ok: false, erro: T.erros.pendencia(k + 1), parte: "pendencias", chave: p.chave };
    pendencias.push(t);
  }
  if (new Set(pendencias).size !== pendencias.length) return { ok: false, erro: T.erros.pendenciaRepetida, parte: "pendencias" };
  return {
    ok: true,
    nome,
    chaves: r.itens.map((i) => i.chave),
    receita: {
      rende,
      porcaoQuantidade,
      porcaoUnidade: porcaoQuantidade === null ? null : r.porcaoUnidade,
      tempoMin,
      validadeDias,
      etapas,
      equipamentos,
      observacoes: r.observacoes.trim() || null,
      itens,
      pendencias,
    },
  };
}
