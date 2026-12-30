/**
 * Fonte de dados do totem (decisão 0066): a ÚNICA porta por onde a tela recebe e manda dados.
 *
 * A tela do totem não calcula preço, não decide o que está à venda, não confirma pagamento e não gera senha: tudo isso
 * vem por esta interface. Hoje a implementação é a FICTÍCIA (`ficticia.ts`, produtos de exemplo, nada real). Os próximos
 * PRs trocam a implementação, sem mudar a tela:
 *  - T1a (aparelho pareado): identidade do totem e `situacao()` real; T1b: `batimento()` (a fictícia não chama nada);
 *  - T2a (motor "pagar antes do preparo"): `cardapio()`, `revisar()`, `pagarComPix()`, `situacaoDoPagamento()` e
 *    `cancelar()` pelo servidor (preço e horário da loja, reserva, confirmação só pelo provedor);
 *  - T2b (senha e origem): a senha do dia da unidade ("047") vem em `situacaoDoPagamento()` (migração 0123).
 *
 * Dinheiro sempre em centavos inteiros. Textos já prontos para mostrar (a tela não monta regra a partir deles).
 */
import type { EstadoDoAparelhoDoTotem } from "../servidor/formato";

/** Momento do dia, nos mesmos turnos do site (apps/site/app/conteudo.ts). */
export type Turno = "manha" | "almoco" | "tarde" | "noite";

/** H3: comer aqui (`balcao`) ou levar (`retirada`). */
export type ModoDeComer = "aqui" | "levar";

/**
 * H90: uma mesa que o cliente pode escolher no "Comer aqui". Vem do cadastro de mesas da unidade (o mapa da loja com os
 * números escolhidos pela gestão, `packages/dominio/src/mesas.ts`). Só o que a tela mostra: número e apelido.
 */
export type MesaDoTotem = {
  /** O número que aparece na mesa e nas telas (1 a 999). */
  numero: number;
  /** Ex.: "Mesão". Nulo quando a mesa não tem apelido. */
  apelido: string | null;
};

/**
 * H90/H97: onde o cliente vai comer no "Comer aqui": o número de uma mesa ou a bancada (as bancadas do mapa da loja não têm
 * número; o responsável decidiu, em 26/12/2026, que a bancada entra na escolha como um lugar só).
 */
export type LugarNaLoja = number | "bancada";

/** H90/H97: o que o cliente pode escolher na unidade. Sem mesas e sem bancada, o totem não pergunta. */
export type LugaresDaUnidade = {
  mesas: MesaDoTotem[];
  /** A unidade tem bancada (no mapa da loja, `MARCOS_DA_LOJA`). */
  bancada: boolean;
};

export type FormaDePagar = "pix" | "cartao";

export type PrevisaoDaCozinha = {
  /** Texto pronto, ex.: "15 a 20 min". */
  faixa: string;
  /** Minutos usados para a hora prevista ("previsto para 12:35"), contados de `agora`. */
  minutos: number;
  /** A hora do servidor (ISO) quando fez a previsão. Sem ela (fonte de exemplo), conta do relógio do aparelho. */
  agora?: string;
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
  /** O preço base do cadastro: a conta da tela do produto parte dele (as escolhas somam). */
  precoCentavos: number;
  /** O preço do CARTÃO (cardápio, atalhos, sugestões): o menor à venda agora, com as escolhas obrigatórias (decisão 0080). */
  precoNoCartaoCentavos: number;
  /** O cartão diz "a partir de" (alguma escolha muda o preço ou é obrigatória). */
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
  /** D7: "Mostrar meu primeiro nome na TV" (padrão: não; só vale com o nome). */
  nomeNaTv?: boolean;
  /** Só no Levar: a sacola sempre vai; talheres e guardanapo são perguntados (padrão: não). */
  talheres: boolean;
  /**
   * H90/H97: só no Comer aqui, a mesa (número) ou a bancada que o cliente escolheu (e confirmou antes de pagar). Nulo no
   * Levar. O servidor confere que o lugar existe na unidade (no PR do banco, depois da T2a).
   */
  mesa: LugarNaLoja | null;
  /** PR T3b parte 2b: os prêmios do Clube que a pessoa escolheu (o id de cada um; 1 unidade, no máximo 3). */
  premios?: number[];
  /** A confirmação no celular que vale para este pedido (só depois de "autorizada"); sem ela, sem desconto nem prêmio. */
  autorizacaoId?: string | null;
};

/** Um prêmio do Clube no totem: o produto no preço da loja, 1 unidade (os pontos saem só quando o pedido é feito). */
export type PremioNaTela = { premioId: number; nome: string; pontos: number; valorCentavos: number; disponivel: boolean; motivo: string | null };

/**
 * O que a conta conectada tem neste pedido (PR T3b parte 2b). O desconto e os prêmios só entram no total com a confirmação no
 * celular da própria conta (os 2 números que o totem mostra). O texto do desconto é o da tela pública: nunca "funcionário".
 */
export type BeneficiosDaConta = {
  desconto: { texto: string; centavos: number } | null;
  premios: PremioNaTela[];
  disponiveis: PremioNaTela[];
  /** Os pontos para trocar agora (nulo: sem troca). */
  saldo: number | null;
  resgatePontos: number;
  autorizada: boolean;
  precisaConfirmar: boolean;
};

/** "Confirmar no celular": os 2 números que a tela mostra e até quando valem. */
export type ConfirmacaoNoTotem = { autorizacaoId: string; digitos: string; venceEm: string; totalCentavos: number };
export type EstadoDaConfirmacao = "aguardando" | "autorizada" | "usada" | "vencida" | "encerrada" | "nao_existe";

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
  /**
   * Os pontos do Clube que este pedido dá quando for pago (PR T3b parte 2a, H14): só com a conta do app conectada e confirmada
   * ("Sou eu"); 0 quando a conta não é do Clube (ou a pessoa está em serviço); nulo sem conta. O servidor calcula.
   */
  pontos: number | null;
  /** Os itens pagos, sem desconto (o total é este menos o desconto confirmado no celular). */
  subtotalCentavos: number;
  descontoCentavos: number;
  /** O desconto e a troca da conta conectada (nulo sem conta). */
  beneficios: BeneficiosDaConta | null;
};

export type CobrancaPix = {
  id: string;
  valorCentavos: number;
  /** Data e hora (ISO) em que o Pix vence (15 min). */
  venceEm: string;
  /** Imagem do QR Code pronta (ex.: data URL vinda do servidor). Nulo na fonte fictícia: a tela desenha um QR de exemplo. */
  qrImagem: string | null;
};

/**
 * O pagamento no cartão (Totem T5-2c, H297 a H304): o valor foi mandado à maquininha ao lado do totem, que espera o cartão até
 * `venceEm` (3 minutos, a hora do banco). A tela só mostra; quem diz como acabou é o provedor, pela fonte (nunca a tela).
 */
export type CobrancaNoCartao = {
  forma: "cartao";
  id: string;
  valorCentavos: number;
  /** Data e hora (ISO, no relógio do aparelho) em que a maquininha deixa de esperar o cartão. */
  venceEm: string;
};

/** A cobrança que a tela mostra: o QR do Pix ou a espera da maquininha. */
export type CobrancaNaTela = CobrancaPix | CobrancaNoCartao;
export const ehDoCartao = (c: CobrancaNaTela | null | undefined): c is CobrancaNoCartao => !!c && "forma" in c && c.forma === "cartao";

export type Comprovante = {
  /** QR da nota (H26; a forma depende do contador). Nulo enquanto não houver nota. */
  notaQr: string | null;
  /** QR "acompanhe pelo celular", sem app (T4). */
  acompanharQr: string | null;
};

/** Pedido só é confirmado pelo provedor de pagamento, nunca pela tela. */
export type SituacaoDoPagamento =
  | { estado: "aguardando" }
  | {
      estado: "pago";
      senha: string;
      previsao: PrevisaoDaCozinha;
      pagoEm: string;
      comprovante: Comprovante;
      /** H90/H97: a mesa ou a bancada que ficou registrada no pedido (só no Comer aqui; nulo no Levar ou sem lugar). */
      mesa: LugarNaLoja | null;
      /** Acabou há mais de 30 minutos: quem pagou já foi, e a senha não aparece para quem estiver ali. */
      antiga?: true;
      /** Como foi pago (T5-2c): a tela diz "Pago com Pix" ou "Pago no cartão". Sem ela, o Pix. */
      forma?: FormaDePagar;
    }
  /** Acabou sem pagamento: nada foi cobrado (no cartão: cancelado, vencido ou não chegou à maquininha). */
  | { estado: "vencido" }
  /** Pago, mas um item acabou no instante do pagamento: devolução automática. */
  | { estado: "devolvido"; numero: string; antiga?: true; forma?: FormaDePagar }
  /** Só do cartão (T5-2c): a maquininha recusou o cartão. Nada foi cobrado; dá para tentar de novo ou pagar com Pix. */
  | { estado: "recusado" }
  /**
   * O cartão (T5-2c): a maquininha não confirmou nem negou. O Pix (`forma: "pix"`; revisão do PR 744): o banco disse que foi pago,
   * mas a confirmação não chegou no prazo, e o pedido não foi feito. NUNCA "nada foi cobrado" nem "Gerar novo Pix", e nunca a
   * senha: se o pagamento confirmar depois, o valor volta sozinho.
   */
  | { estado: "sem_confirmacao"; forma?: FormaDePagar };

/**
 * A conta do app no totem (PR T3b; H11 a H16). O QR leva ao celular um código de uso único que vale 2 minutos e só para
 * este totem; na fonte real, `endereco` é a página do totem na loja com o código depois do "#".
 */
export type QrDaConta = {
  /** Número do código (só para perguntar a situação; não é o código). */
  codigoId: string;
  /** O que vai no QR. */
  endereco: string;
  /** Imagem do QR pronta (data URL vinda do servidor). Nulo na fonte fictícia: a tela desenha um QR de exemplo. */
  qrImagem: string | null;
  /** Data e hora (ISO) em que o código vence. */
  venceEm: string;
};

/** H15: o totem só sabe o primeiro nome e, se a pessoa é do Clube, os pontos. Nunca telefone, e-mail, CPF ou endereço. */
export type ContaNoTotem = { primeiroNome: string; pontos: number | null };

export type SituacaoDaConta =
  /** Nada ligado. `fim`: o QR que venceu (ou foi trocado) ou a conexão que acabou (ex.: "Desconectar" no celular). */
  | { estado: "livre"; fim: "vencido" | "desconectado" | null }
  | { estado: "aguardando"; venceEm: string }
  /**
   * H78: uma conta conectou e o totem pergunta "Você é <primeiro nome>?". Ainda não vale (sem pontos, nada no topo): quem
   * fotografou o QR na fila não entra no pedido de outra pessoa.
   */
  | { estado: "confirmar"; primeiroNome: string }
  | { estado: "conectado"; conta: ContaNoTotem };

/** H16: sair, 90 s sem toque, cancelar, pagar; o totem que abre de novo; e "Não sou eu" (H78). */
export type MotivoParaDesconectar = "sair" | "inatividade" | "cancelar" | "pagar" | "reinicio" | "nao_sou_eu";

/**
 * H29 e H53 da 0066: papel, impressora e maquininha. A batida já aceita este estado, OPCIONAL, mas ele é ignorado até existir
 * o aparelho escolhido e testado na loja (RC-04). Nenhuma compatibilidade com equipamento é presumida. O formato é o
 * do servidor (`servidor/formato.ts`, só o tipo).
 */
export type EstadoDoAparelho = EstadoDoAparelhoDoTotem;

export interface FonteDoTotem {
  /** Verdadeiro na implementação de exemplo (a tela mostra a marca "exemplo"). */
  readonly ficticia: boolean;
  situacao(): Promise<SituacaoDoTotem>;
  descanso(turno: Turno): Promise<Descanso>;
  cardapio(turno: Turno): Promise<CardapioDoTotem>;
  /** "Combina com" (H31): até 3 produtos, sempre com uma opção leve, nunca sobremesa (adendo de 26/12/2026). Ids do cardápio. */
  combinaCom(produtoId: number, turno: Turno): Promise<number[]>;
  /** H90/H97: as mesas (e se há bancada) da unidade do totem, para o "Comer aqui". Sem nenhuma, o totem não pergunta. */
  mesasDaUnidade(): Promise<LugaresDaUnidade>;
  revisar(pedido: PedidoDoTotem): Promise<RevisaoDoPedido>;
  /**
   * O total que a tela mostrou vai junto só para conferir (o servidor nunca cobra por ele). `comConta`: a tela mostra a conta do
   * app conectada (o servidor recusa se não for o que ele vê: a pessoa nunca paga com uma conta diferente da que viu; H102).
   */
  pagarComPix(pedido: PedidoDoTotem, totalVistoCentavos: number, comConta?: boolean): Promise<CobrancaPix>;
  situacaoDoPagamento(cobrancaId: string): Promise<SituacaoDoPagamento>;
  /** Cancelar o pedido (Recomeçar, Cancelar, inatividade). Com cobrança aberta, ela é cancelada. */
  cancelar(cobrancaId: string | null): Promise<void>;
  /**
   * T5-2c: "Cartão" (só quando `formasDePagar` tem "cartao": a maquininha ligada a este totem e o provedor no servidor). O mesmo
   * pedido, o mesmo total visto e a mesma porta do Pagar do Pix; o valor vai à maquininha ao lado.
   */
  /** `alguemAli`: a resposta que chega depois de o pedido zerar segue a regra do descarte (ver `cancelarCartao`). */
  pagarComCartao(pedido: PedidoDoTotem, totalVistoCentavos: number, comConta?: boolean, o?: { alguemAli?: () => boolean }): Promise<CobrancaNoCartao>;
  /** A situação do pagamento no cartão (só lê: só o provedor confirma). "aguardando": a maquininha espera o cartão. */
  situacaoDoCartao(cobrancaId: string): Promise<SituacaoDoPagamento>;
  /**
   * Cancelar o pagamento no cartão: pergunta à maquininha. Não valeu (o cliente está pagando nela, ou ela não respondeu): erro
   * com a frase para a tela, e o pagamento continua esperando. `descarte`: é o cancelar do "Pagar com cartão" que respondeu depois de
   * o pedido zerar (B1 da 2ª revisão do PR 696); `alguemAli` diz, na hora da resposta, se há um pedido em montagem no totem.
   */
  cancelarCartao(cobrancaId: string, o?: { descarte?: { alguemAli: () => boolean } }): Promise<void>;
  /**
   * Este pedido teve um cartão "sem confirmação" (B2 da 3ª revisão do PR 660; num lugar só): a tela nunca diz "nada foi cobrado"
   * sem mais nada (H303). A fonte marca quando a maquininha não confirma uma cobrança DESTE pedido (L14: a de quem já foi
   * não marca); só `novoPedido` apaga.
   */
  semConfirmacaoNoPedido(): boolean;
  /** O pedido foi zerado (Recomeçar, cancelar, voltar ao descanso): apaga o "sem confirmação" do pedido de antes. */
  novoPedido(): void;
  /**
   * H25: avisa a equipe (o aviso vai ao atendente e ao supervisor da unidade). `tela`: onde o cliente está. "ja_chamado": já há
   * um chamado aberto deste totem (ou um de menos de 1 minuto); nada novo, a tela mostra "já chamamos".
   */
  chamarAtendente(tela: string): Promise<"chamado" | "ja_chamado">;
  /** "Tenho o app" (H11): um QR novo, que vale 2 minutos e uma vez só (o anterior deste totem deixa de valer). */
  qrDaConta(): Promise<QrDaConta>;
  /** Pergunta a situação: o QR ainda vale, a conta conectou (só primeiro nome e pontos, H15) ou nada ligado. */
  situacaoDaConta(codigoId: string | null): Promise<SituacaoDaConta>;
  /** "Sou eu" (H78): a conta que chegou passa a valer. Devolve a situação (conectado, com o primeiro nome e os pontos). */
  confirmarConta(): Promise<SituacaoDaConta>;
  /** Desconecta a conta e encerra o QR aberto (H16). */
  desconectarConta(motivo: MotivoParaDesconectar): Promise<void>;
  /**
   * "Confirmar no celular" (PR T3b parte 2b, H113): o servidor recalcula o desconto e os prêmios deste pedido e sorteia os 2
   * números que a tela mostra; a pessoa os digita no celular dela.
   */
  pedirConfirmacao(pedido: PedidoDoTotem): Promise<ConfirmacaoNoTotem>;
  /** A situação da confirmação (a tela pergunta a cada 2 s enquanto mostra os 2 números). */
  situacaoDaConfirmacao(autorizacaoId: string): Promise<EstadoDaConfirmacao>;
  /**
   * Batimento (PR T1b, H50): o "estou vivo" do aparelho, a cada 30 s (`fonte/batimento.ts`), SÓ na fonte de verdade: a
   * fictícia não chama nada. Sem batida há 3 minutos, com a loja aberta, a gestão recebe o alerta "totem sem sinal".
   */
  batimento(estado?: EstadoDoAparelho): Promise<void>;
  /**
   * "Repetir o último pedido" (PR T3b parte 2c): os itens do último pedido pago da conta conectada e CONFIRMADA ("Sou eu"),
   * conferidos agora pelo servidor (RC-09, horário, a regra das 3). Sem valor nenhum: o preço é o de hoje, no "Revisar". Sem
   * observação nem prêmio do Clube. Lista vazia: a conta não tem pedido pago. Sem a conta confirmada: erro.
   */
  ultimoPedido(): Promise<ItemParaRepetir[]>;
}

/**
 * Um item do último pedido da conta (PR T3b parte 2c). `item`: pronto para o carrinho (sem observação; o "Revisar" confere de
 * novo e dá o preço de hoje); nulo quando não pode entrar agora, com o motivo em `aviso` (ex.: "Acabou por hoje.").
 */
export type ItemParaRepetir = { nome: string; quantidade: number; item: ItemDoPedido | null; aviso: string | null };
