/**
 * Fonte de dados do totem (decisão 0066): a ÚNICA porta por onde a tela recebe e manda dados.
 *
 * A tela do totem não calcula preço, não decide o que está à venda, não confirma pagamento e não gera senha: tudo isso
 * vem por esta interface. Hoje a implementação é a FICTÍCIA (`ficticia.ts`, produtos de exemplo, nada real). Os próximos
 * PRs trocam a implementação, sem mudar a tela:
 *  - T1a (aparelho pareado): identidade do totem e `situacao()` real; T1b: `batimento()` (a fictícia não chama nada);
 *  - T2a (motor "pagar antes do preparo"): `cardapio()`, `revisar()`, `pagarComPix()`, `situacaoDoPagamento()` e
 *    `cancelar()` pelo servidor (preço e horário da loja, reserva, confirmação só pelo provedor);
 *  - T2b (senha e origem): a senha diária vem em `situacaoDoPagamento()`.
 *
 * Dinheiro sempre em centavos inteiros. Textos já prontos para mostrar (a tela não monta regra a partir deles).
 */

/** Momento do dia, nos mesmos turnos do site (apps/site/app/conteudo.ts). */
export type Turno = "manha" | "almoco" | "tarde" | "noite";

/** H3: comer aqui (`balcao`) ou levar (`retirada`). */
export type ModoDeComer = "aqui" | "levar";

export type FormaDePagar = "pix" | "cartao";

export type PrevisaoDaCozinha = {
  /** Texto pronto, ex.: "15 a 20 min". */
  faixa: string;
  /** Minutos usados para a hora prevista ("previsto para 12:35"). */
  minutos: number;
};

export type SituacaoDoTotem = {
  /** H6: sem internet (ou totem desligado pela gestão) o totem não vende: mostra "fora do ar". */
  noAr: boolean;
  turno: Turno;
  /** Cozinha cheia: faixa de aviso, previsão maior e selo "Demora mais agora" nos pratos de preparo longo. */
  cozinhaCheia: boolean;
  previsao: PrevisaoDaCozinha;
  /** H10: a 1ª versão é só Pix; "cartao" entra com a maquininha integrada (T5). */
  formasDePagar: FormaDePagar[];
};

export type FotoDoDescanso = {
  /** Endereço da foto (ex.: "/fotos/cappuccino.webp"). */
  foto: string;
  nome: string;
  precoCentavos: number;
  aPartirDe: boolean;
};

/** Tela de descanso por horário: só produtos à venda no momento. */
export type Descanso = {
  /** Ex.: "Manhã – Conheça nossos cafés e salgados". */
  titulo: string;
  fotos: FotoDoDescanso[];
};

/** H34: alérgenos cadastrados e conferidos pela cozinha (mesma regra do site: na dúvida, "em conferência"). */
export type AlergenosDoProduto = {
  conferido: boolean;
  contem: string[];
  tracos: string[];
  /** "Contém X se pedir Y". */
  opcionais: { nome: string; itens: string[] }[];
  vegetariano: boolean;
};

export type OpcaoDoGrupo = {
  id: string;
  nome: string;
  /** Preço da opção: soma ao produto, ou é o preço do produto quando o grupo `definePreco`. */
  precoCentavos: number;
  esgotada: boolean;
};

export type GrupoDeOpcoes = {
  id: string;
  nome: string;
  /** Texto da regra, ex.: "Escolha 1", "Opcional, até 2". */
  regra: string;
  minimo: number;
  maximo: number;
  /** A opção escolhida É o preço do produto (ex.: a proteína do executivo). */
  definePreco: boolean;
  /** Opções já marcadas ao abrir o produto. */
  padrao: string[];
  opcoes: OpcaoDoGrupo[];
};

/** RC-09: quem decide se está à venda é o servidor (estoque, ficha técnica e horário), nunca a tela. */
export type SituacaoDoProduto = "a_venda" | "esgotado" | "fora_do_horario";

export type ProdutoDoTotem = {
  id: number;
  categoriaId: string;
  nome: string;
  descricao: string;
  precoCentavos: number;
  aPartirDe: boolean;
  foto: string | null;
  situacao: SituacaoDoProduto;
  /** Ex.: "Começa às 11h", "Volta amanhã às 11h". */
  avisoDeHorario: string | null;
  /** Ex.: "Mais pedido", "Últimas unidades". */
  selo: string | null;
  /** Cozinha cheia e preparo longo: "Demora mais agora". */
  demoraMais: boolean;
  alergenos: AlergenosDoProduto;
  grupos: GrupoDeOpcoes[];
  /** Ingredientes que o cliente pode pedir para tirar. */
  podeTirar: string[];
};

export type NomeDoIconeDeCategoria = "hamburguer" | "almoco" | "porcoes" | "cafe" | "doces" | "bebidas";

export type CategoriaDoTotem = {
  id: string;
  nome: string;
  texto: string;
  icone: NomeDoIconeDeCategoria;
  avisoDeHorario: string | null;
};

/** Atalho grande no topo do cardápio (H30, almoço: prato do dia e executivo). */
export type AtalhoDoCardapio = {
  titulo: string;
  subtitulo: string;
  produtoId: number;
};

/** H30: cardápio por horário. As categorias já vêm na ordem do turno. */
export type CardapioDoTotem = {
  categorias: CategoriaDoTotem[];
  produtos: ProdutoDoTotem[];
  atalhos: AtalhoDoCardapio[];
};

export type ItemDoPedido = {
  produtoId: number;
  quantidade: number;
  /** Ids das opções escolhidas (de todos os grupos). */
  opcoes: string[];
  /** Ingredientes a tirar (nomes de `podeTirar`). */
  sem: string[];
  observacao: string;
};

export type PedidoDoTotem = {
  modo: ModoDeComer;
  itens: ItemDoPedido[];
  /** H4: opcional. */
  nome: string;
  /** Só no Levar: a sacola sempre vai; talheres e guardanapo são perguntados (padrão: não). */
  talheres: boolean;
};

export type LinhaRevisada = {
  nome: string;
  detalhe: string;
  foto: string | null;
  quantidade: number;
  totalCentavos: number;
};

/** O servidor confere tudo (preço, à venda, horário) e devolve o que a tela mostra. */
export type RevisaoDoPedido = {
  /** Uma linha por item, na MESMA ordem de `PedidoDoTotem.itens`. */
  linhas: LinhaRevisada[];
  /** Ex.: "Enquanto você escolhia, acabou: ...". */
  avisos: string[];
  totalCentavos: number;
  quantidadeDeItens: number;
  previsao: PrevisaoDaCozinha;
  podePagar: boolean;
};

export type CobrancaPix = {
  id: string;
  valorCentavos: number;
  /** Data e hora (ISO) em que o Pix vence (15 min). */
  venceEm: string;
  /** Imagem do QR Code pronta (ex.: data URL vinda do servidor). Nulo na fonte fictícia: a tela desenha um QR de exemplo. */
  qrImagem: string | null;
};

export type Comprovante = {
  /** QR da nota (H26; a forma depende do contador). Nulo enquanto não houver nota. */
  notaQr: string | null;
  /** QR "acompanhe pelo celular", sem app (T4). */
  acompanharQr: string | null;
};

/** Pedido só é confirmado pelo provedor de pagamento, nunca pela tela. */
export type SituacaoDoPagamento =
  | { estado: "aguardando" }
  | { estado: "pago"; senha: string; previsao: PrevisaoDaCozinha; pagoEm: string; comprovante: Comprovante }
  | { estado: "vencido" }
  /** Pago, mas um item acabou no instante do pagamento: devolução automática. */
  | { estado: "devolvido"; numero: string };

/**
 * H29 e H53 da 0066: papel, impressora e maquininha. A batida já aceita este estado, OPCIONAL, mas ele é ignorado até existir
 * o aparelho escolhido e testado na loja (RC-04). Nenhuma compatibilidade com equipamento é presumida. Os mesmos nomes de
 * `EstadoDoAparelhoDoTotem` (packages/dominio/src/totens-comum.ts; o app não importa o domínio).
 */
export type EstadoDoAparelho = {
  papel?: "ok" | "acabando" | "acabou";
  impressora?: "ok" | "parada";
  maquininha?: "ok" | "desligada";
};

export interface FonteDoTotem {
  /** Verdadeiro na implementação de exemplo (a tela mostra a marca "exemplo"). */
  readonly ficticia: boolean;
  situacao(): Promise<SituacaoDoTotem>;
  descanso(turno: Turno): Promise<Descanso>;
  cardapio(turno: Turno): Promise<CardapioDoTotem>;
  /** "Combina com" (H31): até 3 produtos, sempre com uma opção leve. Ids do cardápio. */
  combinaCom(produtoId: number, turno: Turno): Promise<number[]>;
  revisar(pedido: PedidoDoTotem): Promise<RevisaoDoPedido>;
  /** O total que a tela mostrou vai junto só para conferir (o servidor nunca cobra por ele). */
  pagarComPix(pedido: PedidoDoTotem, totalVistoCentavos: number): Promise<CobrancaPix>;
  situacaoDoPagamento(cobrancaId: string): Promise<SituacaoDoPagamento>;
  /** Cancelar o pedido (Recomeçar, Cancelar, inatividade). Com cobrança aberta, ela é cancelada. */
  cancelar(cobrancaId: string | null): Promise<void>;
  /** H25: avisa a equipe. */
  chamarAtendente(tela: string): Promise<void>;
  /**
   * Batimento (PR T1b, H50): o "estou vivo" do aparelho, a cada 30 s (`fonte/batimento.ts`), SÓ na fonte de verdade: a
   * fictícia não chama nada. Sem batida há 3 minutos, com a loja aberta, a gestão recebe o alerta "totem sem sinal".
   */
  batimento(estado?: EstadoDoAparelho): Promise<void>;
}
