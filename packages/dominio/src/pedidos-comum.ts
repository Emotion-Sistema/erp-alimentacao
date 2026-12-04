/**
 * Comanda vista pelo aparelho do atendente (E13; decisão 0034). Sem banco: serve à tela e ao
 * servidor. Dinheiro sempre em centavos inteiros.
 */

export type EstadoDaRodada = "aberta" | "cliente_encerrou" | "em_conferencia" | "enviada";

/** Um item da comanda como a tela mostra. */
export type ItemDaComanda = {
  id: number;
  produtoId: number;
  nome: string;
  quantidade: number;
  /** Quantas unidades foram canceladas depois do envio (a conta já desconta). */
  cancelados: number;
  /** A escolha como foi lançada (tamanho, adicionais, combo), para lançar igual de novo. */
  escolha: { tamanhoId?: number | null; adicionais?: { id: number; quantidade: number }[]; combo?: { parteId: number; opcaoId: number }[] };
  /** Tamanho, adicionais e partes do combo em texto ("Grande", "+ 2x Bacon", "Bebida: Suco"). */
  detalhe: string[];
  observacao: string | null;
  cliente: string | null;
  origem: "atendente" | "cliente";
  lancadoPor: string;
  /** Preço de uma unidade: o aplicado (enviado) ou o de agora (rodada aberta, só estimativa). */
  unitarioCentavos: number | null;
  totalCentavos: number | null;
  /** Rodada aberta: o que impede o envio agora (acabou, fora do horário, opção que saiu). */
  problema: string | null;
};

export type RodadaDaComanda = {
  id: number;
  numero: number;
  estado: EstadoDaRodada;
  enviadaEm: string | null;
  enviadaPor: string | null;
  itens: ItemDaComanda[];
};

export type ComandaDoPedido = {
  id: number;
  tipo: "mesa" | "balcao" | "retirada";
  mesa: { codigo: string; numero: number; nome: string } | null;
  nome: string | null;
  abertoEm: string;
  abertoPor: string;
  fechado: boolean;
  servicoPorcento: number;
  /** Rodadas já enviadas, na ordem; a aberta (se houver) vem por último. */
  rodadas: RodadaDaComanda[];
  /** Itens, serviço e total da comanda inteira (enviados pelo preço aplicado; abertos, estimativa). */
  contas: { itens: number; servico: number; total: number; quantidade: number };
};

/** Linha da lista de pedidos abertos (Atendimento, Pedidos). */
export type PedidoAbertoDaLista = {
  id: number;
  tipo: "mesa" | "balcao" | "retirada";
  mesa: { codigo: string; numero: number; nome: string } | null;
  nome: string | null;
  abertoEm: string;
  abertoPor: string;
  /** Quantas unidades já foram para a produção e quantas esperam na comanda. */
  enviados: number;
  esperando: number;
  /** Total do que já foi enviado (preço aplicado, sem serviço). */
  enviadoCentavos: number;
};

/** Situação de cada mesa com comanda aberta (para o mapa). */
export type MesaOcupada = {
  codigo: string;
  pedidoId: number;
  abertoEm: string;
  enviados: number;
  esperando: number;
};

/** Texto curto do pedido: "Mesa 5", "Balcão: Ana", "Retirada: João", "Balcão 123". */
export function tituloDoPedido(p: Pick<ComandaDoPedido, "id" | "tipo" | "mesa" | "nome">): string {
  if (p.tipo === "mesa") return p.mesa?.nome ?? "Mesa";
  const tipo = p.tipo === "balcao" ? "Balcão" : "Retirada";
  return p.nome ? `${tipo}: ${p.nome}` : `${tipo} ${p.id}`;
}

/** Minutos desde a abertura, em texto ("agora", "12 min", "1 h 05"). */
export function tempoDesde(isoInicio: string, agora: number = Date.now()): string {
  const min = Math.max(0, Math.floor((agora - Date.parse(isoInicio)) / 60_000));
  if (min < 1) return "agora";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

/** Tipos de motivo da alteração (decisão 0011: o gerente separa "lançado errado" de "cliente trocou"). */
export const TIPOS_DE_MOTIVO = ["lancado_errado", "cliente_trocou", "outro"] as const;
export type TipoDeMotivo = (typeof TIPOS_DE_MOTIVO)[number];
export const NOME_DO_MOTIVO: Readonly<Record<TipoDeMotivo, string>> = {
  lancado_errado: "Lançado errado",
  cliente_trocou: "Cliente trocou",
  outro: "Outro motivo",
};

/** Uma alteração de pedido já enviado (aba Alterações de pedidos, para o gerente). */
export type AlteracaoDePedido = {
  id: number;
  em: string;
  por: string;
  pedidoId: number;
  pedido: string;
  produto: string;
  quantidade: number;
  motivoTipo: TipoDeMotivo | null;
  motivo: string;
  materialServe: boolean;
  /** Valor das unidades tiradas, pelo preço aplicado no envio. */
  valorCentavos: number;
};
