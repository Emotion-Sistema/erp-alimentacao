"use client";

import { createContext, useContext } from "react";
import type { FimDaCobranca } from "../fonte/retomada";
import type {
  CardapioDoTotem,
  ConfirmacaoNoTotem,
  CobrancaNaTela,
  ContaNoTotem,
  Descanso,
  FonteDoTotem,
  FormaDePagar,
  ItemDoPedido,
  LugarNaLoja,
  MesaDoTotem,
  ModoDeComer,
  ProdutoDoTotem,
  QrDaConta,
  RevisaoDoPedido,
  SituacaoDoPagamento,
  SituacaoDoTotem,
} from "../fonte/tipos";

export type Tela =
  | "descanso"
  | "inicio"
  | "cardapio"
  | "produto"
  | "observacao"
  | "pedido"
  /** H90: "Em qual mesa você está?" (depois de "Comer aqui", ou para trocar antes de pagar). */
  | "mesa"
  /** H90: "Sua mesa: 12. Está certo?" (ou "Seu lugar: Bancada.", H97), no fim do pedido, antes de pagar. */
  | "confirmarMesa"
  | "nome"
  | "pagamento"
  | "pix"
  /** T5-2c: "Aproxime ou insira o cartão na maquininha ao lado", até a maquininha (pelo provedor) dizer como acabou. */
  | "cartao"
  /** T5-2c: o cartão acabou sem pagamento (recusado, vencido) ou sem confirmação (`fimDoCartao`). */
  | "cartaoFim"
  | "pronto"
  | "vencido"
  | "devolucao"
  | "cancelado"
  | "semrede";

/** "chamar": a equipe acabou de ser avisada; "jaChamado": já havia um chamado aberto (H25, migração 0163). */
export type Janela = "acess" | "chamar" | "jaChamado" | "inativo" | "sair";

/** O cartão "Tem o app?" do início (PR T3b): fechado, mostrando o QR, QR vencido ou sem conseguir gerar. */
export type CartaoDoApp = { estado: "fechado" } | { estado: "qr"; qr: QrDaConta } | { estado: "vencido" } | { estado: "erro"; mensagem: string };

export type LinhaDoCarrinho = ItemDoPedido & { chave: number };

/** O produto sendo montado (tela do produto ou folha "Combina com"). */
export type Montagem = {
  produto: ProdutoDoTotem;
  /** Opções escolhidas por grupo. */
  escolhas: Record<string, string[]>;
  sem: string[];
  observacao: string;
  quantidade: number;
};

export type Acessibilidade = { letra: boolean; contraste: boolean; alcance: boolean };

/** O que o pedido pago diz na tela da senha (como foi gravado no servidor). */
export type PedidoFeito = { modo: ModoDeComer; nome: string; talheres: boolean };

/** A cobrança de um pedido de antes que acabou sem ninguém ver (o totem reiniciou no meio). */
export type FimDeAntes = { modo: ModoDeComer; fim: FimDaCobranca; antiga?: boolean };

export type Pago = Extract<SituacaoDoPagamento, { estado: "pago" }>;
/**
 * Como o pagamento acabou sem a senha: no cartão, recusado ou vencido (nada cobrado) ou sem confirmação (nunca "nada cobrado"); o
 * Pix que o banco disse pago e não confirmou no prazo (revisão do PR 744), também nunca "nada cobrado".
 */
export type FimDoCartao = "recusado" | "vencido" | "sem_confirmacao" | "pix_sem_confirmacao";

/** PR T3b parte 2b: a confirmação no celular que a tela pediu (os 2 números) e se o celular já confirmou. */
export type ConfirmacaoNaTela = ConfirmacaoNoTotem & { estado: "aguardando" | "autorizada" };

/** H117: no máximo 3 prêmios por pedido (o servidor confere também). */
export const PREMIOS_POR_PEDIDO = 3;

export type ContextoDoTotem = {
  fonte: FonteDoTotem;
  tela: Tela;
  ir: (t: Tela) => void;
  situacao: SituacaoDoTotem | null;
  descanso: Descanso | null;
  cardapio: CardapioDoTotem | null;
  modo: ModoDeComer;
  escolherModo: (m: ModoDeComer) => void;
  trocarModo: () => void;
  /** H90: as mesas da unidade (sem mesas e sem bancada, o totem não pergunta o lugar). */
  mesas: MesaDoTotem[];
  /** H97: a unidade tem bancada (o botão "Bancada" no fim da grade). */
  bancada: boolean;
  /** H90/H97: a mesa (número) ou a bancada escolhida no Comer aqui (nula até escolher). */
  mesa: LugarNaLoja | null;
  /** H90: escolheu na grade. Vindo do início, segue para o cardápio; vindo de "Trocar mesa", segue para pagar. */
  escolherMesa: (lugar: LugarNaLoja) => void;
  /** H90: "Trocar mesa" na confirmação. */
  trocarMesa: () => void;
  /** "Voltar" da grade de mesas: para onde veio (início ou confirmação). */
  voltarDaMesa: () => void;
  /** Do nome para o pagamento: no Comer aqui, passa antes pela confirmação da mesa (H90). */
  seguirParaPagar: () => void;
  /** "Voltar" do pagamento: para a confirmação da mesa (Comer aqui) ou para o nome. */
  voltarDoPagamento: () => void;
  carrinho: LinhaDoCarrinho[];
  mudarQuantidade: (chave: number, delta: number) => void;
  revisao: RevisaoDoPedido | null;
  /** A revisão falhou (vai de novo sozinha) ou o servidor recusou o pedido: a frase para o cliente. */
  avisoDaRevisao: string | null;
  nome: string;
  setNome: (n: string) => void;
  /** D7: "Mostrar meu primeiro nome na TV" (padrão: não). */
  nomeNaTv: boolean;
  setNomeNaTv: (v: boolean) => void;
  talheres: boolean;
  setTalheres: (v: boolean) => void;
  montagem: Montagem | null;
  setMontagem: (m: Montagem | null) => void;
  abrirProduto: (id: number) => void;
  adicionarMontagem: (m: Montagem, comoSugestao: boolean) => void;
  folha: Montagem | null;
  abrirFolha: (id: number) => void;
  fecharFolha: () => void;
  /** A cobrança aberta: o Pix (com o QR) ou o cartão na maquininha (T5-2c). */
  cobranca: CobrancaNaTela | null;
  /** Cancelando a cobrança (esperando o servidor dizer se ela acabou ou já foi paga). */
  encerrando: boolean;
  pagarComPix: () => Promise<void>;
  /** T5-2c: o mesmo Pagar, com o valor indo à maquininha ao lado (só com "cartao" em `situacao.formasDePagar`). */
  pagarComCartao: () => Promise<void>;
  fimDoCartao: FimDoCartao | null;
  /** Como foi pago (ou devolvido) o pedido da senha ou da devolução na tela. */
  formaDoFim: FormaDePagar;
  /** Este pedido teve um cartão "sem confirmação": "Nada foi cobrado nesta tentativa" (L7), nunca só "nada foi cobrado". */
  semConfirmacaoNoPedido: boolean;
  trocarFormaDePagar: () => void;
  /** "Cancelar pedido" e "Recomeçar". */
  cancelarPedido: () => void;
  /** O fim do cartão sem confirmação: o pedido sai e o totem volta ao início, sem a tela "Pedido cancelado" (T5-2c). */
  voltarAoInicio: () => void;
  pago: Pago | null;
  pedidoPago: RevisaoDoPedido | null;
  feito: PedidoFeito | null;
  fimDeAntes: FimDeAntes | null;
  fecharFimDeAntes: () => void;
  devolucao: string | null;
  acess: Acessibilidade;
  alternarAcess: (k: keyof Acessibilidade) => void;
  janela: Janela | null;
  abrirJanela: (j: Janela) => void;
  fecharJanela: () => void;
  chamarAtendente: () => void;
  avisar: (texto: string) => void;
  erro: string;
  /** A conta do app conectada (H15: só o primeiro nome e os pontos) ou nula. */
  conta: ContaNoTotem | null;
  cartaoDoApp: CartaoDoApp;
  /** "Tenho o app": um QR novo (H11), no início. */
  pedirQrDaConta: () => void;
  fecharQrDaConta: () => void;
  /** "Sair" (H16): depois da confirmação. */
  sairDaConta: () => void;
  /** H78: o primeiro nome da conta que chegou e espera "Sou eu" (nulo: nenhuma). */
  porConfirmar: string | null;
  souEu: () => void;
  naoSouEu: () => void;
  /** PR T3b parte 2b: os prêmios do Clube escolhidos (o id de cada um) e trocar um (no máximo 3). */
  premios: number[];
  alternarPremio: (premioId: number) => void;
  /** A confirmação no celular pedida (os 2 números que a tela mostra) ou nula. */
  confirmacao: ConfirmacaoNaTela | null;
  /** "Confirmar no celular": o servidor recalcula e sorteia os 2 números. */
  pedirConfirmacao: () => void;
  cancelarConfirmacao: () => void;
  /** "Repetir o último pedido" (PR T3b parte 2c): já repetiu neste pedido (o cartão some). */
  jaRepetiu: boolean;
  /** Muda a cada conta que entra ou sai: a resposta pedida por uma conta não vale para a seguinte. */
  vezDaConta: number;
  /** Põe no carrinho os itens do último pedido que o servidor deixou entrar (o "Revisar" confere de novo e dá o preço). */
  repetirItens: (itens: ItemDoPedido[]) => void;
};

export const Contexto = createContext<ContextoDoTotem | null>(null);

export function useTotem(): ContextoDoTotem {
  const c = useContext(Contexto);
  if (!c) throw new Error("useTotem fora do Totem");
  return c;
}
