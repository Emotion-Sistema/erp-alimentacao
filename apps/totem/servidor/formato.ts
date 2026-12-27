/**
 * O formato das respostas das rotas do totem (faxina, item 57), num lugar só. SÓ TIPOS: nada daqui vai para o navegador. Quem manda é
 * o domínio, com o que cada rota acrescenta; `rotas.ts` responde com estes tipos e a fonte real (`fonte/servidor.ts`) os lê. Se um
 * campo mudar no servidor, `pnpm tipos` acusa na rota ou na tela.
 *
 * As telas e a fonte continuam sem importar o domínio: elas leem daqui, só com `import type` (testes/telas.teste.ts confere).
 */
import type {
  BatimentoDoTotem,
  CardapioDoTotemNoServidor,
  ChamadoDoTotem,
  CobrancaAchadaNoTotem,
  CobrancaDoCartaoNoTotem,
  CobrancaDoTotem,
  FilaDaTv,
  ConfirmacaoPedidaNoTotem,
  QrDaContaGerado,
  RevisaoNoTotem,
  SituacaoDaConfirmacaoNoTotem,
  SituacaoDaContaNoTotem,
  SituacaoDoCartaoNoTotem,
  SituacaoNoTotem,
  UltimaCobrancaDoTotem,
  UltimoPedidoNoTotem,
} from "@erp/dominio";

export type { EscolhasDoCardapio, ItemDoCardapioDoTotem, PrevisaoNoTotem } from "@erp/dominio";
export type { EstadoDoAparelhoDoTotem } from "@erp/dominio/totens";

/** A hora do servidor quando ele respondeu. As horas que ele manda só se comparam com ela, nunca com o relógio do aparelho. */
export type ComHora = { agora: string };
/** A resposta antes de levar a hora: cada situação continua com os campos dela, e campo a mais é acusado. */
export type SemHora<T> = T extends unknown ? Omit<T, "agora"> : never;
/** A imagem do QR pronta (a tela só mostra). */
type ComQr = { qrImagem: string };

export type ErroNaResposta = { erro: string; mensagem: string };
export type PareadoNaResposta = { id: number; nome: string };
export type CardapioNaResposta = CardapioDoTotemNoServidor & ComHora;
export type RevisaoNaResposta = RevisaoNoTotem & ComHora;
export type CobrancaNaResposta = CobrancaDoTotem & ComQr & ComHora;
/** Com `?qr=1` e o Pix ainda esperando, vem também o QR. */
export type PagamentoNaResposta = SituacaoNoTotem & Partial<ComQr> & ComHora;
/** O cancelar responde a situação, sem a hora. */
export type CancelamentoNaResposta = SituacaoNoTotem;
/** O "Pagar" cuja resposta se perdeu: o número e a forma (o cartão é cancelado pelas rotas dele, que perguntam à maquininha). */
export type ProcuraNaResposta = CobrancaAchadaNoTotem;
/**
 * O cartão na maquininha ao lado do totem (Totem T5-2c, rotas-cartao.ts; H297 a H304): o "Pagar com cartão" responde o número, o
 * valor e a situação; a situação e o cancelar respondem só a situação (o cancelar que não valeu é erro 409, com a frase).
 */
export type CobrancaDoCartaoNaResposta = CobrancaDoCartaoNoTotem & ComHora;
export type CartaoNaResposta = SituacaoDoCartaoNoTotem & ComHora;
/**
 * A última cobrança deste totem (rotas-ultima-cobranca.ts, H275): o aparelho abriu sem nada guardado. Só o número, comer aqui ou
 * levar e o vencimento do Pix (hora do servidor); nada da pessoa nem o valor.
 */
export type UltimaCobrancaNaResposta = UltimaCobrancaDoTotem & ComHora;
/** O código do QR não volta: vai só dentro do endereço e da imagem (H70). */
export type QrDaContaNaResposta = Pick<QrDaContaGerado, "codigoId" | "expiraEm" | "agora"> & { endereco: string } & ComQr;
export type ContaNaResposta = SituacaoDaContaNoTotem;
export type ConfirmacaoNaResposta = ConfirmacaoPedidaNoTotem;
export type SituacaoDaConfirmacaoNaResposta = SituacaoDaConfirmacaoNoTotem;
/** A TV de retirada (decisão 0077): o pareamento responde só o nome (o token vai no cookie `__Host-erp_tv`). */
export type PainelPareadoNaResposta = { nome: string };
/**
 * O "Combina com" de um produto (A4, H280 a H285): só os ids das sugestões (até 3, a opção leve por último), na ordem. Nada de
 * contagem nem de dado de pedido; a tela acha o nome no cardápio que já tem.
 */
export type CombinaNaResposta = { ids: number[] } & ComHora;
/** A fila da TV: só a senha, a hora do pronto, o modo e a origem de cada cartão, e a hora do servidor (`lidoEm`). */
export type FilaDoPainelNaResposta = FilaDaTv;
/** A batida (rotas-batimento.ts, H207): só quando bater de novo e a hora do servidor; nada interno (nem o totem, nem se gravou). */
export type BatimentoNaResposta = Pick<BatimentoDoTotem, "proximaEmSegundos"> & ComHora;
/** "Chamar atendente" (H25, migração 0163; rota própria rotas-chamado.ts): "chamado" ou "ja_chamado" e quando foi. */
export type ChamadoNaResposta = ChamadoDoTotem & ComHora;
/** "Repetir o último pedido" (PR T3b parte 2c, rotas-repetir.ts): só produto, nome do cardápio, quantidade e escolha, sem valor. */
export type RepeticaoNaResposta = UltimoPedidoNoTotem;
/**
 * O QR do "Acompanhe" na tela final (rotas-acompanhe.ts, decisão 0076): só a imagem do QR (o link da loja, com o segredo). Nada de
 * nome, itens, valores ou o pedido. Nulo: sem link agora (a tela não mostra o cartão).
 */
export type AcompanheNaResposta = { qrImagem: string | null };
