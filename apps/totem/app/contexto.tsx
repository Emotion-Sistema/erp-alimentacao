"use client";

import { createContext, useContext } from "react";
import type {
  CardapioDoTotem,
  CobrancaPix,
  ContaNoTotem,
  Descanso,
  FonteDoTotem,
  ItemDoPedido,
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
  | "nome"
  | "pagamento"
  | "pix"
  | "pronto"
  | "vencido"
  | "devolucao"
  | "cancelado"
  | "semrede";

export type Janela = "acess" | "chamar" | "inativo" | "sair";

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

export type Pago = Extract<SituacaoDoPagamento, { estado: "pago" }>;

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
  carrinho: LinhaDoCarrinho[];
  mudarQuantidade: (chave: number, delta: number) => void;
  revisao: RevisaoDoPedido | null;
  nome: string;
  setNome: (n: string) => void;
  talheres: boolean;
  setTalheres: (v: boolean) => void;
  montagem: Montagem | null;
  setMontagem: (m: Montagem | null) => void;
  abrirProduto: (id: number) => void;
  adicionarMontagem: (m: Montagem, comoSugestao: boolean) => void;
  folha: Montagem | null;
  abrirFolha: (id: number) => void;
  fecharFolha: () => void;
  cobranca: CobrancaPix | null;
  pagarComPix: () => Promise<void>;
  trocarFormaDePagar: () => void;
  cancelarPedido: () => void;
  pago: Pago | null;
  pedidoPago: RevisaoDoPedido | null;
  devolucao: string | null;
  acess: Acessibilidade;
  alternarAcess: (k: keyof Acessibilidade) => void;
  janela: Janela | null;
  abrirJanela: (j: Janela) => void;
  fecharJanela: () => void;
  chamarAtendente: () => void;
  recomecar: () => void;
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
};

export const Contexto = createContext<ContextoDoTotem | null>(null);

export function useTotem(): ContextoDoTotem {
  const c = useContext(Contexto);
  if (!c) throw new Error("useTotem fora do Totem");
  return c;
}
