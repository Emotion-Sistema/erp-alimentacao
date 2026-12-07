/**
 * Tela Reposição (decisão 0042, parte 6; imagem aprovada `reposicao-v1`): o que a tela e o servidor contam igual,
 * sem banco, para o cliente importar (`@erp/dominio/reposicao`). Nenhuma regra nova de estoque: a lista é a de
 * `itensParaRepor` (o que está abaixo da linha saudável, RC-09), o "Pedir X" é o `paraRepor` de lá (quanto falta
 * para voltar à linha saudável), os dias até acabar são a conta do "dura até" (`calcularSugestao`) e o valor é a
 * estimativa da entrada sem preço (`estimarValor`). Aqui só se resume e se agrupa.
 */
import type { ItemParaRepor } from "./estoque-reposicao";

/** Um item da Reposição: o de `itensParaRepor` mais em uso e guardado, os dias até acabar e o valor sugerido. */
export type ItemDaReposicao = ItemParaRepor & {
  /** Livre agora no em uso e no guardado da área (sem bloqueado nem vencido), na unidade do estoque. */
  emUso: string;
  guardado: string;
  /**
   * Dias até acabar no ritmo dos últimos `diasDoRitmo` dias (a conta do "dura até" da gaveta do item: livre ÷
   * consumo médio por dia, dias inteiros para baixo). Nulo sem consumo no período.
   */
  duraDias: number | null;
  /**
   * Valor estimado do "Pedir X", em centavos (a mesma estimativa da entrada sem preço). Só vem para quem tem
   * `custos.ver`: para os outros o servidor nem manda o campo. Nulo quando não há custo conhecido ou nada a pedir.
   */
  valorSugeridoCentavos?: string | null;
};

export type Reposicao = {
  itens: ItemDaReposicao[];
  /** O cargo ativo vê custos (`custos.ver`): só então os itens trazem `valorSugeridoCentavos`. */
  podeVerCusto: boolean;
  /** Quantos dias de consumo a conta dos dias até acabar olha (o mesmo período da sugestão de linhas). */
  diasDoRitmo: number;
};

/** "Acabam em até 2 dias" (o número do topo da imagem aprovada). */
export const DIAS_ACABAM_LOGO = 2;

/** Abas da tela: a Cozinha e o Salão (bebidas, cafeteria e sorvete), as mesmas das telas de estoque. */
export const ABAS_DA_REPOSICAO = { cozinha: ["cozinha"], salao: ["bebidas_salao", "cafeteria", "sorvete"] } as const;
export type AbaDaReposicao = keyof typeof ABAS_DA_REPOSICAO;
export const daAba = (i: Pick<ItemDaReposicao, "area">, aba: AbaDaReposicao) => (ABAS_DA_REPOSICAO[aba] as readonly string[]).includes(i.area);

/** Acaba em até 2 dias: não está esgotado e o consumo dos últimos dias leva tudo em até 2 dias. */
export const acabaLogo = (i: Pick<ItemDaReposicao, "situacao" | "duraDias">) => i.situacao !== "esgotado" && i.duraDias !== null && i.duraDias <= DIAS_ACABAM_LOGO;

export type ResumoDaReposicao = {
  /** Itens esgotados (nada livre). */
  emFalta: number;
  /** Itens que acabam em até 2 dias no ritmo atual (sem os esgotados). */
  acabamLogo: number;
  /** Soma dos valores sugeridos (centavos); nulo para quem não vê custo. */
  valorCentavos: string | null;
  /** Itens com algo a pedir mas sem custo conhecido (ficam fora da soma). */
  semCusto: number;
};

/** Os 3 números do topo, para os itens dados (os da aba aberta). Soma em centavos inteiros (BigInt). */
export function resumoDaReposicao(itens: readonly ItemDaReposicao[], podeVerCusto: boolean): ResumoDaReposicao {
  let valor = 0n;
  let semCusto = 0;
  for (const i of itens) {
    if (i.paraRepor === null) continue;
    if (i.valorSugeridoCentavos == null) semCusto++;
    else valor += BigInt(i.valorSugeridoCentavos);
  }
  return {
    emFalta: itens.filter((i) => i.situacao === "esgotado").length,
    acabamLogo: itens.filter(acabaLogo).length,
    valorCentavos: podeVerCusto ? valor.toString() : null,
    semCusto: podeVerCusto ? semCusto : 0,
  };
}

/** Nome de cada situação de reposição (RC-09), o mesmo dos avisos e da gaveta do item. */
export const NOME_DA_SITUACAO_NA_REPOSICAO: Readonly<Record<ItemDaReposicao["situacao"], string>> = { esgotado: "Esgotado", emergencia: "Emergência", repor: "Repor" };

/** Situação de reposição que vem do servidor, sempre com a palavra: Esgotado e Emergência em vermelho, Repor em âmbar. */
export function situacaoDoItem(i: Pick<ItemDaReposicao, "situacao">): { situacao: "urgente" | "atencao"; texto: string } {
  return { situacao: i.situacao === "repor" ? "atencao" : "urgente", texto: NOME_DA_SITUACAO_NA_REPOSICAO[i.situacao] };
}

/** O que aparece em "Dias até acabar": a situação de cada item, sempre com a palavra (decisão 0042, item 5). */
export function prazoDoItem(i: Pick<ItemDaReposicao, "situacao" | "duraDias">): { situacao: "urgente" | "atencao" | "inativo" | null; texto: string } {
  if (i.situacao === "esgotado") return { situacao: "urgente", texto: "Esgotado" };
  if (i.duraDias === null) return { situacao: "inativo", texto: "Sem consumo" };
  if (i.duraDias === 0) return { situacao: "urgente", texto: "Acaba hoje" };
  const texto = i.duraDias === 1 ? "1 dia" : `${i.duraDias.toLocaleString("pt-BR")} dias`;
  return { situacao: i.duraDias <= DIAS_ACABAM_LOGO ? "atencao" : null, texto };
}

export type PedidoDoFornecedor = {
  fornecedor: NonNullable<ItemParaRepor["fornecedor"]>;
  itens: ItemDaReposicao[];
  /** Soma dos valores sugeridos; nulo sem custo à vista (quem não vê custo) ou se algum item não tem custo. */
  totalCentavos: string | null;
};

/**
 * Pedidos de compra por fornecedor (ajuste aprovado da imagem: "um pedido por fornecedor"). Os itens sem
 * fornecedor no cadastro do ingrediente ficam de fora (`semFornecedor`, para o aviso), e os que não têm quanto
 * pedir (sem linha saudável) também (`semQuantidade`). Ordem: fornecedor por nome; itens como vieram.
 */
export function pedidosPorFornecedor(itens: readonly ItemDaReposicao[]): { pedidos: PedidoDoFornecedor[]; semFornecedor: ItemDaReposicao[]; semQuantidade: ItemDaReposicao[] } {
  const porId = new Map<number, PedidoDoFornecedor>();
  const semFornecedor: ItemDaReposicao[] = [];
  const semQuantidade: ItemDaReposicao[] = [];
  for (const i of itens) {
    if (i.paraRepor === null) semQuantidade.push(i);
    else if (!i.fornecedor) semFornecedor.push(i);
    else {
      const p = porId.get(i.fornecedor.id) ?? { fornecedor: i.fornecedor, itens: [], totalCentavos: null };
      p.itens.push(i);
      porId.set(i.fornecedor.id, p);
    }
  }
  const pedidos = [...porId.values()].map((p) => {
    const valores = p.itens.map((i) => i.valorSugeridoCentavos);
    const total = valores.every((v) => v != null) ? valores.reduce((s, v) => s + BigInt(v!), 0n).toString() : null;
    return { ...p, totalCentavos: total };
  });
  pedidos.sort((a, b) => a.fornecedor.nome.localeCompare(b.fornecedor.nome, "pt-BR"));
  return { pedidos, semFornecedor, semQuantidade };
}

/** Tira o valor de quem não vê custo: o campo nem vai na resposta (como o custo na lista de Produtos). */
export function respostaDaReposicao(itens: readonly ItemDaReposicao[], podeVerCusto: boolean, diasDoRitmo: number): Reposicao {
  return {
    itens: itens.map((i) => {
      const r = { ...i };
      if (!podeVerCusto) delete r.valorSugeridoCentavos;
      return r;
    }),
    podeVerCusto,
    diasDoRitmo,
  };
}
