/**
 * O que as peças da tela da Conciliação do extrato (E30 PR 15; decisão 0079, adendos dos PRs 13 e 14) dividem: os nomes, os
 * textos e as contas de TELA (nenhuma regra: o servidor decide e confere tudo de novo). Sem React.
 */
import { reais } from "@erp/dominio/caixa";
import {
  NOME_DO_TIPO_DE_CONCILIACAO,
  TIPO_RESTRITO,
  type ConciliacaoResumida,
  type SugestaoDePar,
  type TipoDeConciliacao,
  type VisaoDaConciliacao,
} from "@erp/dominio/conciliacao";
import { NOME_DA_FORMA_COM_TAXA, NOME_DA_MAQUININHA, type FormaComTaxa } from "@erp/dominio/valores-a-receber";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";

export const dataCurta = (d: string) => d.split("-").reverse().join("/");
export const maisDias = (dia: string, k: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
export { reais };

/** O par que a pessoa escolheu (o que vai ao servidor, sem a observação). */
export type ParEscolhido = {
  linhaId: number;
  tipo: TipoDeConciliacao;
  baixaIds: number[];
  recebivelIds: number[];
  aporteIds: number[];
  parLinhaId: number | null;
};

/** O corpo do POST: só os campos do tipo (o servidor recusa o que não é do tipo). */
export function corpoDoPar(p: ParEscolhido): Record<string, unknown> {
  return {
    linhaId: p.linhaId,
    tipo: p.tipo,
    ...(p.tipo === "baixa" ? { baixaIds: p.baixaIds } : {}),
    ...(p.tipo === "recebivel" ? { recebivelIds: p.recebivelIds } : {}),
    ...(p.tipo === "aporte_socio" ? { aporteIds: p.aporteIds } : {}),
    ...(p.tipo === "transferencia" ? { parLinhaId: p.parLinhaId } : {}),
  };
}

export const parDaSugestao = (s: SugestaoDePar): ParEscolhido => ({
  linhaId: s.linhaId,
  tipo: s.tipo,
  baixaIds: s.baixaIds,
  recebivelIds: s.recebivelIds,
  aporteIds: s.aporteIds,
  parLinhaId: s.parLinhaId,
});

const mesmos = (a: readonly number[], b: readonly number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === [...b].sort((x, y) => x - y)[i]);

/** A conciliação em vigor desta linha é este par (o envio que pode ter entrado, conferido pela leitura). */
export function parEstaConciliado(v: VisaoDaConciliacao, p: ParEscolhido): boolean {
  return v.conciliacoes.some(
    (c) =>
      !c.desfeita &&
      c.tipo === p.tipo &&
      c.linhas.some((l) => l.papel === "extrato" && l.id === p.linhaId) &&
      mesmos(c.itens.flatMap((i) => (i.baixaId === null ? [] : [i.baixaId])), p.baixaIds) &&
      mesmos(c.itens.flatMap((i) => (i.recebivelId === null ? [] : [i.recebivelId])), p.recebivelIds) &&
      mesmos(c.itens.flatMap((i) => (i.socioMovimentoId === null ? [] : [i.socioMovimentoId])), p.aporteIds) &&
      (p.parLinhaId === null || c.linhas.some((l) => l.papel === "par" && l.id === p.parLinhaId)),
  );
}

export const nomeDoTipo = (t: ConciliacaoResumida["tipo"]) => (t === TIPO_RESTRITO ? "Conciliada (restrita)" : NOME_DO_TIPO_DE_CONCILIACAO[t]);

export const nomeDaForma = (f: string) => NOME_DA_FORMA_COM_TAXA[f as FormaComTaxa] ?? f;

/** Um item do lado do sistema, em texto (para a sugestão, a conciliação e as divergências). */
export function textoDoItem(v: VisaoDaConciliacao, tipo: "baixa" | "recebivel" | "aporte_socio", id: number): string {
  if (tipo === "baixa") {
    const p = v.pagamentos.find((x) => x.baixaId === id);
    return p ? `${p.descricao}${p.fornecedor ? ` (${p.fornecedor})` : ""}, parcela ${p.parcela}, pago em ${dataCurta(p.dia)}` : `Pagamento nº ${id}`;
  }
  if (tipo === "recebivel") {
    const r = v.recebiveis.find((x) => x.recebivelId === id);
    return r
      ? `${NOME_DA_MAQUININHA[r.maquininha]}, ${nomeDaForma(r.forma).toLowerCase()}${r.bandeira ? ` ${r.bandeira}` : ""}, venda de ${dataCurta(r.diaDaVenda)}${r.dataPrevista ? `, cai em ${dataCurta(r.dataPrevista)}` : ", taxa não cadastrada"}`
      : `Valor a receber nº ${id}`;
  }
  const a = v.aportes.find((x) => x.socioMovimentoId === id);
  return a ? `Aporte de ${a.socio} em ${dataCurta(a.dia)}: ${a.descricao}` : `Aporte nº ${id}`;
}

/** O texto curto do que uma sugestão junta ("2 pagamentos de 05/12", "a linha do Banco X de 06/12"). */
export function textoDaSugestao(v: VisaoDaConciliacao, s: SugestaoDePar): string {
  if (s.tipo === "transferencia") {
    const o = v.outrasLinhas.find((x) => x.id === s.parLinhaId);
    return o ? `Transferência: a linha de ${o.conta} de ${dataCurta(o.dia)} (${o.descricao})` : "Transferência entre contas";
  }
  const itens = s.tipo === "baixa" ? s.baixaIds.map((i) => textoDoItem(v, "baixa", i)) : s.tipo === "recebivel" ? s.recebivelIds.map((i) => textoDoItem(v, "recebivel", i)) : s.aporteIds.map((i) => textoDoItem(v, "aporte_socio", i));
  if (itens.length === 1) return itens[0]!;
  const nome = s.tipo === "baixa" ? "pagamentos" : s.tipo === "recebivel" ? "valores a receber" : "aportes";
  return `${itens.length} ${nome} juntos: ${itens.join("; ")}`;
}

/**
 * L3 da revisão do PR 802: a taxa do cartão mudou depois da conciliação (o previsto ganhou versão nova) e o valor previsto de
 * agora não bate com o que a conciliação guardou. Devolve o valor de agora, ou nulo. Só leitura: quem decide é a pessoa
 * (desfazer e conciliar de novo).
 */
export function taxaMudouDepois(v: VisaoDaConciliacao, c: ConciliacaoResumida): number | null {
  if (c.tipo !== "recebivel" || c.desfeita) return null;
  let mudou = false;
  let agora = 0;
  for (const i of c.itens) {
    if (i.recebivelId === null) continue;
    const r = v.recebiveis.find((x) => x.recebivelId === i.recebivelId);
    if (!r) return null;
    if (i.previstoVersao !== null && r.previstoVersao !== i.previstoVersao) mudou = true;
    agora += r.liquidoCentavos ?? r.brutoCentavos;
  }
  return mudou && agora !== c.valorSistemaCentavos ? agora : null;
}

/**
 * O aviso da taxa que mudou depois (L3 da revisão do PR 802; L1 da revisão do PR 818): só manda "desfaça e concilie de novo" quando
 * o valor previsto de agora bate com o extrato (conciliar de novo resolve); senão, pede para conferir a taxa cadastrada.
 */
export function avisoDaTaxaQueMudou(v: VisaoDaConciliacao, c: ConciliacaoResumida): { texto: string; refazer: boolean } | null {
  const agora = taxaMudouDepois(v, c);
  if (agora === null) return null;
  return agora === c.valorExtratoCentavos
    ? {
        refazer: true,
        texto: `A taxa do cartão mudou depois desta conciliação: o valor previsto agora é ${valorComSinal(agora)} e bate com o extrato (a conciliação usou ${valorComSinal(c.valorSistemaCentavos)}). Desfaça e concilie de novo.`,
      }
    : { refazer: false, texto: "O valor previsto mudou depois da conciliação; confira a taxa cadastrada." };
}

/**
 * A janela de "sem extrato para conferir" que começa depois de hoje (L7 da revisão do PR 802): o extrato ainda não pode ter
 * chegado; a tela diz "aguardando o próximo extrato", e não "importe".
 */
export const aguardandoExtrato = (j: { de: string | null }, hoje: string) => j.de !== null && j.de > hoje;

export function textoDaJanela(j: { de: string | null; ate: string | null }, hoje: string): string {
  if (aguardandoExtrato(j, hoje)) return `Aguardando o próximo extrato (a partir de ${dataCurta(j.de!)}).`;
  if (j.de && j.ate) return `Sem extrato importado de ${dataCurta(j.de)} a ${dataCurta(j.ate)}: importe o extrato desses dias.`;
  if (j.de) return `Sem extrato importado a partir de ${dataCurta(j.de)}: importe o extrato desses dias.`;
  if (j.ate) return `Sem extrato importado até ${dataCurta(j.ate)}: importe o extrato desses dias.`;
  return "Nenhum extrato importado nesta conta: importe o extrato do período.";
}

export const valorComSinal = (centavos: number) => (centavos < 0 ? `- ${reais(-centavos)}` : reais(centavos));

/**
 * O número de divergências (o da aba e o do topo): sem par no sistema, sem par no extrato, valor diferente e os itens sem extrato
 * para conferir, menos os que só aguardam o próximo extrato (a janela começa depois de hoje; L5 da revisão do PR 818).
 */
export const totalDeDivergencias = (v: VisaoDaConciliacao) =>
  v.divergencias.semParNoSistema.length +
  v.divergencias.semParNoExtrato.length +
  v.divergencias.valorDiferente.length +
  v.divergencias.semExtratoParaConferir.filter((j) => !aguardandoExtrato(j, v.hoje)).reduce((t, j) => t + j.itens.length, 0);

/** O par guardado em `corpoDoPar` (só os campos do tipo), de volta inteiro. */
export const parDoCorpo = (c: Record<string, unknown>): ParEscolhido => ({
  linhaId: Number(c.linhaId),
  tipo: c.tipo as TipoDeConciliacao,
  baixaIds: (c.baixaIds as number[] | undefined) ?? [],
  recebivelIds: (c.recebivelIds as number[] | undefined) ?? [],
  aporteIds: (c.aporteIds as number[] | undefined) ?? [],
  parLinhaId: (c.parLinhaId as number | null | undefined) ?? null,
});

/**
 * O "confirmar os exatos" que pode ter entrado ainda tem o que conferir (L4 da revisão do PR 818)? Sim enquanto algum par do lote
 * continua livre e exato na leitura (confirmável). Os que entraram ficam em vigor; os que o servidor pulou (ambíguos, não exatos
 * mais, já conciliados por outra pessoa) deixam de ser confirmáveis. Nenhum confirmável: a pendência sai.
 */
export function exatosAindaPendentes(v: VisaoDaConciliacao, pares: Record<string, unknown>[]): boolean {
  return pares.some((corpo) => {
    const p = parDoCorpo(corpo);
    if (parEstaConciliado(v, p)) return false;
    return v.sugestoes.some((s) => s.confirmavel && JSON.stringify(corpoDoPar(parDaSugestao(s))) === JSON.stringify(corpoDoPar(p)) && v.linhas.some((l) => l.id === p.linhaId && l.conciliacaoId === null));
  });
}

/**
 * O par guardado não entrou (L6 da revisão do PR 818): a tela foi lida DEPOIS do envio e o par não está em vigor (a leitura que
 * mostra o par em vigor já tirou a pendência). Aí o aviso não diz mais "confere sem gravar de novo".
 */
export const parNaoEntrou = (v: VisaoDaConciliacao, par: ParEscolhido, lidoEm: number, enviadoEm: number) => lidoEm > enviadoEm && !parEstaConciliado(v, par);

// ---------------------------------------------------------------- as pendências (a proteção do envio)

/** Os alvos das pendências desta tela (no mesmo cofre das outras telas do financeiro, `pendencias-das-contas.ts`). */
export const alvoDoPar = (linhaId: number) => `conciliacao:par:${linhaId}`;
export const alvoDoDesfazer = (conciliacaoId: number) => `conciliacao:desfazer:${conciliacaoId}`;
export const alvoDosExatos = (contaId: number) => `conciliacao:exatos:${contaId}`;
export const alvoDoImportar = (contaId: number) => `extrato:importar:${contaId}`;
export const alvoDoModelo = "extrato:modelo";
export const alvoDoEstorno = (importacaoId: number) => `extrato:estornar:${importacaoId}`;

export const novaChave = () => crypto.randomUUID();

/**
 * A resposta do servidor sobre o envio guardado: a regra comum (`pendenciasDasContas.responder`: 2xx apaga; 401, 5xx e a falta de
 * resposta não apagam; a recusa clara só com um envio) e, nesta tela, o 409 também apaga. Os envios daqui não levam chave de
 * repetição (as rotas do extrato e da conciliação não pedem): o MESMO par ou o MESMO arquivo de novo voltam 200 (nada grava duas
 * vezes); desfazer, estornar e cadastrar o modelo repetidos voltam 409 ("já foi desfeita", "já foi estornada", "já existe um
 * modelo com este nome"), isto é, o anterior entrou; e os outros 409 são recusas que não mudam com outro envio (a linha já tem
 * outro par, a importação tem linha conciliada). Em todos, não há o que mandar de novo. O servidor não manda código no 409 daqui.
 */
export function responderAqui(usuarioId: number, alvo: string, chave: string, r: { status: number; dados: unknown }): void {
  const codigo = (r.dados as { dados?: { codigo?: unknown } } | null)?.dados?.codigo;
  pendenciasDasContas.responder(usuarioId, alvo, chave, r.status, typeof codigo === "string" ? codigo : null);
  if (r.status === 409 && pendenciasDasContas.ler(usuarioId, alvo)?.chave === chave) pendenciasDasContas.descartar(usuarioId, alvo);
}
