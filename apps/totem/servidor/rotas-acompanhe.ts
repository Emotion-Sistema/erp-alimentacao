/**
 * O QR do "Acompanhe" na tela final do totem (ideia 28, plano da senha para todos, PR 8; decisão 0076, adendo do totem): a rota do
 * totem, em arquivo próprio, com o próprio limite (não no `LIMITES` de rotas.ts). A regra fica no domínio
 * (`packages/dominio/src/totem-acompanhe.ts`); aqui só HTTP, como as outras rotas do totem:
 *   - só GET, sem corpo (nada a conferir de origem, como a situação do pagamento em rotas.ts); sem o cookie do totem (não é totem),
 *     o limite por IP vem ANTES do banco, e é o mesmo das outras rotas (`limitarSemTotem`, de rotas.ts);
 *   - a porta: `exigirTotem` (o token do cookie `__Host-erp_totem`; revogado, inventado ou de outra unidade: recusado e
 *     registrado) e, logo depois, o limite por aparelho e o fusível de todos os totens;
 *   - a cobrança tem de ser PAGA e do PRÓPRIO totem, conferido NO BANCO pelo resumo do token (a tela só diz o número);
 *   - a resposta é só a imagem do QR (o link da loja, `<loja>/acompanhe/<segredo>`): nada de nome, itens, valores ou o pedido.
 *     Sem link (sem a chave, vencido, sem senha, sem o endereço da loja): `qrImagem` nulo, e a tela não mostra o cartão.
 * O banco é o do papel `erp_totem` (o mesmo das outras rotas do totem).
 */
import QRCode from "qrcode";
import type { Banco } from "@erp/banco";
import { ErroDeRegra, exigirTotem, hashToken, linkDoAcompanheNoTotem } from "@erp/dominio";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { bancoDoTotem } from "./banco";
import type { AcompanheNaResposta } from "./formato";
import { ipDe, json, respostaDeErro, tokenDoTotem } from "./http";
import { enderecoDaLojaParaOTotem, limitarSemTotem, unidadeDoServidor } from "./rotas";

/**
 * Por minuto, por aparelho. A tela pergunta uma vez quando o pedido fica pago (e de novo se o totem reiniciar na tela final).
 * Sem cookie (não é totem), o MESMO limite por IP das outras rotas (`limitarSemTotem`): um estranho não ganha outra cota.
 */
export const LIMITES_DO_ACOMPANHE = {
  acompanhe: { porChave: 10, todos: 1_200 },
};
type Limite = keyof typeof LIMITES_DO_ACOMPANHE;
const limites = new Map<Limite, { deCada: LimitePorMinuto; geral: LimitePorMinuto }>();

/** Primeiro o de cada um: quem passou do próprio não gasta o fusível de todos. */
function permitir(qual: Limite, chave: string): boolean {
  let x = limites.get(qual);
  if (!x) limites.set(qual, (x = { deCada: new LimitePorMinuto(LIMITES_DO_ACOMPANHE[qual].porChave), geral: new LimitePorMinuto(LIMITES_DO_ACOMPANHE[qual].todos) }));
  return x.deCada.permitir(chave) && x.geral.permitir("todos");
}
const MUITOS = "Muitos toques seguidos. Espere um minuto e tente de novo.";

let obterBanco: () => Banco | null = bancoDoTotem;
/** Os testes trocam o banco (e os limites recomeçam). */
export function usarBancoDoAcompanhe(fn: () => Banco | null) {
  obterBanco = fn;
  limites.clear();
}

const idDaRota = (texto: string) => (/^[1-9][0-9]{0,9}$/.test(texto) ? Number(texto) : 0);

/** O endereço da loja, ou nulo (sem ele, não há QR; o pedido segue igual). */
function lojaOuNada(req: Request): string | null {
  try {
    return enderecoDaLojaParaOTotem(req);
  } catch (e) {
    if (e instanceof ErroDeRegra) return null;
    throw e;
  }
}

/** GET /api/totem/pagamento/[id]/acompanhe: a imagem do QR do "Acompanhe" do pedido pago desta cobrança (ou nulo). */
export async function acompanheDoPagamento(req: Request, id: string): Promise<Response> {
  try {
    const token = tokenDoTotem(req);
    // Sem cookie não é totem: conta por IP antes de tocar no banco, no MESMO limite das outras rotas do totem.
    if (!token) limitarSemTotem(req);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", "O totem está fora do ar agora. Peça no caixa, por favor.");
    // O aparelho (recusa e registra se não valer) e o limite dele.
    const unidade = unidadeDoServidor();
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    if (!permitir("acompanhe", `totem:${totem.id}`)) throw new ErroDeRegra("bloqueado", MUITOS);
    const loja = lojaOuNada(req);
    const segredo = loja ? await linkDoAcompanheNoTotem(db, { ...totem, tokenResumo: hashToken(token!) }, idDaRota(id)) : null;
    const resposta: AcompanheNaResposta = {
      qrImagem: segredo ? await QRCode.toDataURL(`${loja}/acompanhe/${segredo}`, { margin: 1, width: 480, errorCorrectionLevel: "M" }) : null,
    };
    return json(resposta);
  } catch (e) {
    return respostaDeErro(e);
  }
}
