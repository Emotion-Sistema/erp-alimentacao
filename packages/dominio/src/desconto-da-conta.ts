/**
 * Uma regra só para o desconto e os pontos da conta do app, com duas leituras (plano do T3b-2, seção A, item 1; decisão 0066,
 * H13 e H14; PR T3b parte 2a, migração 0141):
 *   - `escolherDescontoDaConta` e `pontosDoPagamentoDaConta` são PURAS: recebem as "entradas" da conta (o que ela tem direito agora) e o
 *     carrinho, e decidem. Vale o maior entre funcionário, convênio, Clube e presente; no empate, nessa ordem; o Clube e o
 *     presente não entram quando vence o convênio pago pela empresa (H27 da 0072). Os pontos: reais inteiros do que a pessoa
 *     paga em produtos vezes os pontos por real, só para membro ativo com os pontos ligados (a mesma conta do banco, 0094);
 *   - `entradasDaConta` lê as entradas com acesso ao cadastro (gestão, worker, testes); o totem, que NÃO lê conta, Clube nem
 *     funcionário (papel `erp_totem`), lê as mesmas entradas pela função estreita do banco `totem_conta_entradas`
 *     (`entradasDaContaNoTotem`, em totem-conta.ts), que só responde para a conexão aberta e confirmada daquele totem. O teste
 *     "as duas leituras dão o mesmo" (totem-conta-pontos.teste.ts) compara as duas, e as duas com `descontoDaConta`.
 * A loja online usa `descontoDaConta` (cliente-conta.ts), que desde o PR T3b parte 2b (H107) só lê (as entradas e os convênios)
 * e chama `escolherDescontoDaConta`; o totem chama a mesma escolha com as entradas da função do banco (sem convênio nem presente).
 */
import { sql, type Banco } from "@erp/banco";
import { porcentoDoFuncionario } from "./caixa-conta";
import { descontoDoClube, pontosDoPagamento, textoDoPercentual, type HorarioDoDesconto } from "./clube-comum";
import { avisoDoClube } from "./clube-membro";
import { PRESENTE_FICA_GUARDADO, textoDoDescontoDoPresente, type PresenteNoPedido } from "./clube-presentes";
import { parteEmCentavos } from "./dinheiro-comum";

/** O aviso da revisão quando a conta está ligada a um funcionário, mas o desconto não vale agora (decisão 0062). */
export const DESCONTO_DE_FUNCIONARIO_NAO_VALE =
  "O desconto de funcionário não vale agora: o cadastro está sem o desconto ou não está ativo. Fale com a gerência.";

/** O aviso ao membro quando o Clube não entra porque vale o convênio pago pela empresa (H27 da 0072). */
export const CLUBE_FICA_COM_O_CONVENIO = "Neste pedido vale o convênio da sua empresa: o desconto do Clube não entra junto.";

/** As regras do Clube que valem agora, como entram na escolha (as categorias já sem as desativadas no cadastro). */
export type RegrasDoClubeNasEntradas = {
  versaoId: number;
  ligado: boolean;
  descontoPb: number;
  todasAsCategorias: boolean;
  categorias: number[];
  tetoDescontoCentavos: number | null;
  pontosPorReal: number;
  pontosValidadeMeses: number | null;
  horarios: HorarioDoDesconto[];
};

/** O que a conta tem direito agora (sem dado pessoal: nem nome, nem contato, nem saldo). */
export type EntradasDaConta = {
  /** O vínculo de funcionário (nulo sem vínculo): `vale` é a chave "Desconto de funcionário" (decisão 0062); o percentual de hoje. */
  funcionario: { vale: boolean; porcento: number } | null;
  /** Membro ativo do Clube E-MOTION. */
  membro: boolean;
  /**
   * Funcionário de turno na unidade agora (clube_conta_em_servico, 0112). No totem, quem está em serviço tem o desconto de
   * funcionário, mas não o Clube nem os pontos (decisão do responsável, 26/12/2026, item 2). Fora do totem, só informa.
   */
  emServico: boolean;
  /** A versão das regras do Clube que vale agora (nula: nenhuma ainda). */
  regras: RegrasDoClubeNasEntradas | null;
  /** O dia (1 a 7, segunda = 1) e a hora ("HH:MM") da unidade, para o horário do desconto do Clube. */
  momento: { dia: number; hora: string } | null;
};

/** O carrinho como a escolha vê: cada linha (categoria, quantidade e preço unitário) e os totais em centavos. */
export type CarrinhoParaDesconto = {
  itens: readonly { categoriaId: number | null; quantidade: number; unitarioCentavos: number }[];
  subtotalCentavos: number;
  taxaCentavos: number;
};

/** Um convênio já calculado (só o online: o limite e as unidades dependem do banco), com o que a escolha precisa. */
export type ConvenioCandidato<C> = { texto: string; centavos: number; pagoPelaEmpresa: boolean; dados: C };

export type DescontoEscolhido<C = never> = {
  tipo: "funcionario" | "convenio" | "clube" | "presente";
  texto: string;
  centavos: number;
  convenio?: C;
  clube?: { versaoId: number };
  presente?: { presenteId: number };
};

/**
 * O desconto que vale (o maior; não acumulam, RC-13 §3a) e os avisos do que não entrou, na mesma ordem de `descontoDaConta`.
 * `clube: false` tira o Clube da disputa (o totem com a conta em serviço). `convenios`: os candidatos já calculados e os
 * avisos deles, em ordem (o totem nunca passa: convênio nunca no totem, H13). `presente`: o presente já conferido.
 */
export function escolherDescontoDaConta<C = never>(
  e: EntradasDaConta,
  a: CarrinhoParaDesconto,
  opcoes: { clube?: boolean; convenios?: { candidatos: readonly ConvenioCandidato<C>[]; avisos: readonly string[] }; presente?: PresenteNoPedido["candidato"] } = {},
): { desconto: DescontoEscolhido<C> | null; avisos: string[] } {
  const avisos: string[] = [];
  const candidatos: (DescontoEscolhido<C> & { pagoPelaEmpresa?: boolean })[] = [];
  if (e.funcionario) {
    if (!e.funcionario.vale) avisos.push(DESCONTO_DE_FUNCIONARIO_NAO_VALE);
    else {
      const base = a.subtotalCentavos + a.taxaCentavos;
      candidatos.push({
        tipo: "funcionario",
        texto: `Desconto de funcionário (${e.funcionario.porcento}%) sobre os produtos e a entrega`,
        centavos: Math.min(base, parteEmCentavos(base, e.funcionario.porcento)),
      });
    }
  }
  if (opcoes.convenios) {
    avisos.push(...opcoes.convenios.avisos);
    for (const c of opcoes.convenios.candidatos)
      if (c.centavos > 0) candidatos.push({ tipo: "convenio", texto: c.texto, centavos: c.centavos, convenio: c.dados, pagoPelaEmpresa: c.pagoPelaEmpresa });
  }
  // H27 da 0072: primeiro funcionário contra convênio, sem o Clube; vencendo o convênio pago pela empresa, o Clube e o presente
  // não entram (a pessoa perderia a parte que a empresa paga).
  const semClube = [...candidatos].sort((x, y) => y.centavos - x.centavos)[0];
  const venceConvenioDaEmpresa = semClube?.tipo === "convenio" && semClube.pagoPelaEmpresa === true;
  if (opcoes.clube !== false && e.membro && e.regras && e.momento) {
    const r = descontoDoClube(e.regras, a.itens.map((i) => ({ categoriaId: i.categoriaId, totalCentavos: i.unitarioCentavos * i.quantidade })), e.momento);
    const aviso = avisoDoClube(r);
    if (aviso) avisos.push(aviso);
    if (r.descontoCentavos > 0) {
      if (venceConvenioDaEmpresa) avisos.push(CLUBE_FICA_COM_O_CONVENIO);
      else candidatos.push({ tipo: "clube", texto: `Clube E-MOTION (${textoDoPercentual(e.regras.descontoPb)} no app)`, centavos: r.descontoCentavos, clube: { versaoId: e.regras.versaoId } });
    }
  }
  if (opcoes.presente) {
    if (venceConvenioDaEmpresa) avisos.push(PRESENTE_FICA_GUARDADO);
    else
      candidatos.push({
        tipo: "presente",
        texto: textoDoDescontoDoPresente(opcoes.presente.nome, opcoes.presente.texto),
        centavos: opcoes.presente.centavos,
        presente: { presenteId: opcoes.presente.presenteId },
      });
  }
  // Ordenação estável: no empate fica a ordem de entrada (funcionário, convênio, Clube, presente).
  const vence = candidatos.sort((x, y) => y.centavos - x.centavos)[0] ?? null;
  if (opcoes.presente && !venceConvenioDaEmpresa && vence?.tipo !== "presente") avisos.push(PRESENTE_FICA_GUARDADO);
  if (!vence || vence.centavos <= 0) return { desconto: null, avisos };
  const { pagoPelaEmpresa: _p, ...desconto } = vence;
  void _p;
  return { desconto, avisos };
}

/**
 * Os pontos do Clube que um pagamento dá (a mesma conta do banco, loja_pedido_confere_pontos_clube): membro ativo, Clube ligado,
 * pontos por real acima de 0 e a validade escolhida; os reais inteiros de `aPagarProdutosCentavos` vezes os pontos por real.
 * Nulo: não dá pontos.
 */
export function pontosDoPagamentoDaConta(e: EntradasDaConta, aPagarProdutosCentavos: number): { pontos: number; versaoId: number } | null {
  const r = e.regras;
  if (!e.membro || !r || !r.ligado || r.pontosPorReal <= 0 || r.pontosValidadeMeses === null) return null;
  const pontos = pontosDoPagamento({ ligado: true, pontosPorReal: r.pontosPorReal }, Math.max(0, aPagarProdutosCentavos));
  return pontos > 0 ? { pontos, versaoId: r.versaoId } : null;
}

/** Linha das regras do Clube como as duas leituras recebem do banco. */
export type LinhaDasRegras = {
  versao_id: number | null;
  ligado: boolean | null;
  desconto_pb: number | null;
  todas_as_categorias: boolean | null;
  categorias: number[] | null;
  teto_desconto_centavos: number | null;
  pontos_por_real: number | null;
  pontos_validade_meses: number | null;
  horarios: HorarioDoDesconto[] | null;
};

export const regrasDaLinha = (v: LinhaDasRegras): RegrasDoClubeNasEntradas | null =>
  v.versao_id === null
    ? null
    : {
        versaoId: v.versao_id,
        ligado: v.ligado!,
        descontoPb: v.desconto_pb!,
        todasAsCategorias: v.todas_as_categorias!,
        categorias: v.categorias ?? [],
        tetoDescontoCentavos: v.teto_desconto_centavos,
        pontosPorReal: v.pontos_por_real!,
        pontosValidadeMeses: v.pontos_validade_meses,
        horarios: v.horarios ?? [],
      };

/**
 * As entradas da conta, lidas com acesso ao cadastro (a gestão, o worker e os testes; não o papel do totem nem o da loja). As
 * mesmas leituras de `descontoDaConta`: o vínculo de funcionário pela função estreita (que trava a chave para leitura até o fim
 * da transação), o percentual de hoje, se é membro ativo, a versão das regras que vale agora (as categorias desativadas saem
 * sozinhas, como em descontoDoClubeDaConta) e o momento da unidade. `emServico`: lê também se está de turno na unidade.
 */
export async function entradasDaConta(db: Banco, unidadeId: number, contaId: number, opcoes: { emServico?: boolean } = {}): Promise<EntradasDaConta> {
  const f = (await sql<{ vale: boolean }>`SELECT vale FROM loja_funcionario_da_conta(${contaId})`.execute(db)).rows[0];
  const membro = (await sql<{ id: number | null }>`SELECT clube_membro_ativo(${contaId}) AS id`.execute(db)).rows[0]?.id != null;
  const v = (
    await sql<LinhaDasRegras>`
      SELECT v.id AS versao_id, v.ligado, v.desconto_pb, v.todas_as_categorias,
        CASE WHEN v.todas_as_categorias OR cardinality(v.categorias) = 0 THEN v.categorias
             ELSE ARRAY(SELECT k.id FROM categoria k WHERE k.id = ANY (v.categorias) AND k.ativo ORDER BY k.id) END AS categorias,
        v.teto_desconto_centavos, v.pontos_por_real, v.pontos_validade_meses::int AS pontos_validade_meses, v.horarios
      FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)
  ).rows[0];
  const m = (
    await sql<{ dia: number; hora: string }>`
      SELECT extract(isodow FROM now() AT TIME ZONE u.fuso_horario)::int AS dia, to_char(now() AT TIME ZONE u.fuso_horario, 'HH24:MI') AS hora
      FROM unidade u WHERE u.id = ${unidadeId}`.execute(db)
  ).rows[0];
  const emServico = opcoes.emServico
    ? (await sql<{ s: boolean }>`SELECT clube_conta_em_servico(${contaId}, ${unidadeId}) AS s`.execute(db)).rows[0]!.s
    : false;
  return {
    funcionario: f ? { vale: f.vale, porcento: await porcentoDoFuncionario(db) } : null,
    membro,
    emServico,
    regras: v ? regrasDaLinha(v) : null,
    momento: m ?? null,
  };
}
