/**
 * Comanda vista pelo aparelho do atendente (E13; decisão 0034). Sem banco: serve à tela e ao
 * servidor. Dinheiro sempre em centavos inteiros.
 */

export type EstadoDaRodada = "aberta" | "cliente_encerrou" | "em_conferencia" | "enviada";

/** Um item da comanda como a tela mostra. */
import type { SituacaoNaProducao } from "./producao-comum";

/** Vai em `dados` da recusa do envio por falta (sem saldo ou "acabou"): `podeLiberar`, se a senha do supervisor ou do gerente resolve. */
export type RecusaPorFalta = { recusaPorFalta: true; podeLiberar: boolean };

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
  /** Enviada e ainda na produção: a previsão de agora (E16). Nula: não passa pela produção. */
  previsao: PrevisaoNaTela | null;
};

/** A previsão como a tela mostra (E16; decisão 0037): faixa, horário e cada área. */
export type PrevisaoNaTela = {
  texto: string;
  previstoPara: string;
  pedidosAFrente: number;
  pronta: boolean;
  areas: { area: "cozinha" | "cafeteria"; texto: string; previstoPara: string; pronta: boolean }[];
  /** O horário prometido no envio. */
  prometidoPara: string | null;
  /** Ficaria pronto bem depois do prometido (além do limite de piora, sem o arredondamento da faixa). */
  piorou: boolean;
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
  /** A rodada aberta, se enviar agora (E16): quanto vai levar. Nula: nada nela passa pela produção. */
  seEnviarAgora: PrevisaoNaTela | null;
};

/**
 * A comanda como a gestão a lê (`verPedido`): a mesma, com a senha do dia ("047"; plano da senha para todos, PR 2). Nula sem
 * senha (mesa, ou ainda não enviado). A página da mesa (RC-20) usa a `ComandaDoPedido`, sem a senha.
 */
export type ComandaDaGestao = ComandaDoPedido & { senha: string | null };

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
  /** A senha do dia ("047"; plano da senha para todos, PR 2): o balcão e a retirada no 1º envio, o totem no pagamento. Nula na mesa. */
  senha: string | null;
};

/** Situação de cada mesa com comanda aberta (para o mapa). */
export type MesaOcupada = {
  codigo: string;
  /** "Mesa 5" (o número escolhido pelo supervisor). */
  nome: string;
  pedidoId: number;
  abertoEm: string;
  enviados: number;
  esperando: number;
  /**
   * Os celulares que tocaram "Confirmar com o atendente" e esperam a conferência (RC-20; responsável, 25/12/2026): o contador
   * da mesa e a faixa do atendente.
   */
  paraConfirmar: { sessaoId: number; rotulo: string; desde: string }[];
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

// ---------------------------------------------------------------- histórico e linha do tempo (E15; RC-17)

/** Situação do atendimento de um pedido na busca (Pago e Concluído chegam com o caixa, E17). */
export const SITUACOES_DO_HISTORICO = ["aberto", "entregue", "fechado", "cancelado"] as const;
export type SituacaoDoHistorico = (typeof SITUACOES_DO_HISTORICO)[number];
export const NOME_DA_SITUACAO_DO_HISTORICO: Readonly<Record<SituacaoDoHistorico, string>> = {
  aberto: "Aberto",
  entregue: "Entregue",
  fechado: "Fechado",
  cancelado: "Cancelado",
};
/**
 * Canal (origem) na busca: os tipos da loja (mesa, balcão e retirada, feitos pela equipe), o totem (autoatendimento,
 * decisão 0066: canal `loja`, ponto de venda `totem`, separado do balcão) e o delivery (a loja online).
 */
export const CANAIS_DO_HISTORICO = ["mesa", "balcao", "retirada", "totem", "delivery"] as const;
export type CanalDoHistorico = (typeof CANAIS_DO_HISTORICO)[number];
export const NOME_DO_CANAL_DO_HISTORICO: Readonly<Record<CanalDoHistorico, string>> = {
  mesa: "Mesa",
  balcao: "Balcão",
  retirada: "Retirada",
  totem: "Totem",
  delivery: "Delivery",
};

/**
 * Senha do dia para chamar o cliente (decisão 0066, item 9; migração 0123): três algarismos ("007", "047"); de 1000 em
 * diante, o número inteiro. Recomeça a cada dia na unidade.
 */
export function textoDaSenha(numero: number): string {
  return String(numero).padStart(3, "0");
}

export type PedidoDoHistorico = {
  id: number;
  rotulo: string;
  canal: CanalDoHistorico;
  /** Senha do dia ("047"; migração 0123): por enquanto só no pedido do totem, dada na confirmação do pagamento; senão nula. */
  senha: string | null;
  abertoEm: string;
  abertoPor: string;
  itens: number;
  totalCentavos: number;
  situacao: SituacaoDoHistorico;
};

export type ResultadoDaBusca = {
  pedidos: PedidoDoHistorico[];
  temMais: boolean;
  /** Período usado (as datas em AAAA-MM-DD no fuso da unidade); nulo na busca só pelo número. */
  periodo: { de: string; ate: string } | null;
  /** Fuso da unidade, para mostrar as horas. */
  fuso: string;
};

/** Pessoas para os filtros (só para quem vê todos os pedidos). */
export type OpcoesDaBusca = { verTodos: boolean; atendentes: { id: number; nome: string }[]; cozinha: { id: number; nome: string }[] };

export type EventoDaLinhaDoTempo = {
  /** Único na linha (tipo + id do registro). */
  id: string;
  em: string;
  tipo: "pedido" | "item" | "qr" | "receber" | "envio" | "estoque" | "cozinha" | "producao" | "alerta" | "alteracao" | "aviso" | "entrega" | "fim";
  texto: string;
  quem: string | null;
  onde: string | null;
  /** Número da parte (rodada) do pedido, quando o evento é de uma. */
  parte: number | null;
  /** Segundos desde o evento anterior da linha. */
  desdeAnteriorS: number | null;
  atraso: boolean;
};

export type TempoDaEtapa = { rotulo: string; segundos: number; padraoS: number | null; atraso: boolean };

export type LinhaDoTempo = {
  id: number;
  rotulo: string;
  canal: CanalDoHistorico;
  /** Senha do dia ("047"; migração 0123): por enquanto só no pedido do totem; senão nula. */
  senha: string | null;
  situacao: SituacaoDoHistorico;
  abertoEm: string;
  abertoPor: string;
  totalCentavos: number;
  /** Fuso da unidade, para mostrar as horas. */
  fuso: string;
  eventos: EventoDaLinhaDoTempo[];
  /** Tempos de cada parte enviada (e de cada item no preparo). */
  tempos: { parte: number; etapas: TempoDaEtapa[] }[];
};

/** "1 min 05 s", "45 s", "1 h 02 min". */
export function textoDaDuracao(segundos: number): string {
  const s = Math.max(0, Math.round(segundos));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

/** O tamanho máximo da descrição do item no ticket da produção (producao_ticket_item.descricao, em caracteres). */
export const LIMITE_DA_DESCRICAO_DO_TICKET = 500;

/**
 * A descrição do item no ticket ("Produto (tamanho) · do combo X · + adicional · Obs.: ... · Cliente: ..."), cortada no limite
 * por caractere de verdade (ponto de código), como o banco conta: nunca parte um emoji ao meio (revisão do PR 694, 2ª rodada,
 * L4). Partido, o banco gravaria um caractere trocado e a anonimização (0177) não reconheceria o começo da observação.
 */
export function descricaoDoTicket(pedacos: string[]): string {
  return Array.from(pedacos.join(" · ")).slice(0, LIMITE_DA_DESCRICAO_DO_TICKET).join("");
}
