/**
 * Comanda vista pelo aparelho do atendente (E13; decisão 0034). Sem banco: serve à tela e ao
 * servidor. Dinheiro sempre em centavos inteiros.
 */

export type EstadoDaRodada = "aberta" | "cliente_encerrou" | "em_conferencia" | "enviada";

/** Um item da comanda como a tela mostra. */
import type { SituacaoNaProducao } from "./producao-comum";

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
  /** Nome do funcionário que lançou, ou o rótulo do cliente que marcou pelo celular. */
  lancadoPor: string;
  /** Celular do cliente que marcou (RC-20), ou nulo. */
  sessaoId: number | null;
  /** Preço de uma unidade: o aplicado (enviado) ou o de agora (rodada aberta, só estimativa). */
  unitarioCentavos: number | null;
  totalCentavos: number | null;
  /** Rodada aberta: o que impede o envio agora (acabou, fora do horário, opção que saiu). */
  problema: string | null;
  /** Já enviado: em que pé está na produção (Na fila, Em preparo, Pronto...). Nulo: não passa pela produção. */
  producao: SituacaoNaProducao | null;
  /** Ainda não enviado: as áreas da produção por onde passa (cozinha, cafeteria; combo pode ter as duas). */
  areas: ("cozinha" | "cafeteria")[];
};

export type RodadaDaComanda = {
  id: number;
  numero: number;
  estado: EstadoDaRodada;
  enviadaEm: string | null;
  enviadaPor: string | null;
  itens: ItemDaComanda[];
  /** Como o cliente quer receber, quando há mais de uma área (E15): tudo junto ou o que ficar pronto. */
  receber: "junto" | "partes";
  /** Enviada e já entregue na mesa (E15). */
  entregue: boolean;
  entregueEm: string | null;
  entreguePor: string | null;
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
  /** Celulares na mesa pelo QR (RC-20), na ordem de chegada; os tirados pelo atendente não aparecem. */
  clientes: ClienteNaMesa[];
};

/** Um celular na comanda da mesa (RC-20). */
export type ClienteNaMesa = {
  sessaoId: number;
  numero: number;
  /** "Ana" ou "Cliente 2". */
  rotulo: string;
  entrouEm: string;
  /** Tocou Encerrei e espera a conferência. */
  encerrou: boolean;
  /** Chamou o atendente e ainda não foi atendido: o motivo. */
  chamou: MotivoDoChamado | null;
};

export const MOTIVOS_DO_CHAMADO = ["ajustar", "conta", "outro"] as const;
export type MotivoDoChamado = (typeof MOTIVOS_DO_CHAMADO)[number];
export const NOME_DO_CHAMADO: Record<MotivoDoChamado, string> = { ajustar: "Ajustar o pedido", conta: "Pedir a conta", outro: "Outra coisa" };

/** "Ana" ou "Cliente 2". */
export const rotuloDoCliente = (c: { numero: number; nome: string | null }) => c.nome ?? `Cliente ${c.numero}`;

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
