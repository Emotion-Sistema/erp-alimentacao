/**
 * "Pedir de novo" a partir de um pedido online anterior (E28 parte 2, decisão 0070; RC-08 "Aplicativo do cliente": "último
 * endereço e pedir de novo"; RC-07 O19).
 *
 * - De onde: o link do pedido (`/pedido/<segredo>`, "Meu pedido" deste aparelho) ou a lista da conta ("Seus pedidos", pela
 *   `ref` e a sessão da própria conta). A mesma validade do link (`linkVale`): vencido, de outra conta, de convidado (pela
 *   conta) ou da conta apagada responde igual a inexistente.
 * - O quê: os itens do pedido (produto, quantidade, escolha e observação), conferidos AGORA pela mesma revisão da loja
 *   (`revisarPedidoOnline`, RC-09: o servidor decide o que está à venda e o preço). O que não está à venda não entra; o que
 *   mudou de preço entra com o preço de agora, avisado. Nunca o preço antigo: o carrinho é revisado e o "Pagar" recalcula
 *   tudo de novo, como qualquer carrinho.
 * - Só leitura: nada aqui grava pedido, reserva, ticket ou estoque (RC-01). Nada de endereço, nome, telefone ou valores do
 *   pedido anterior na resposta (o endereço vem do "último endereço": a conta no servidor, o convidado no aparelho).
 * - A observação do item (texto livre: a pessoa pode ter escrito o apartamento ou o telefone) segue a regra do endereço no
 *   link (decisão 0068, resposta de 18/12/2026): pelo link, só volta no pedido de convidado ou para a conta dona do pedido
 *   (o cookie dela, conferido no servidor). Quem tem só o link de um pedido da conta recebe os itens sem a observação.
 *   Pela rota da conta, a observação volta sempre (a conta só pede de novo os próprios pedidos).
 * - Os itens tirados ANTES de ir para a produção (`removido_em`: o "–" da comanda e o envio por partes) não entram. O
 *   pedido online não tem isso: a equipe não tira nem cancela item por item (`recusarPedidoOnline`); ela cancela o pedido
 *   inteiro, e esse cancelamento é um registro à parte (`pedido_item_cancelamento`), que não toca em `removido_em`. Por
 *   isso o item cancelado depois (por falta, por exemplo) volta inteiro (H9 da 0070).
 */
import { sql, type Banco } from "@erp/banco";
import { contaDaSessao } from "./cliente-conta";
import { ErroDeRegra } from "./erros";
import { FORMATO_DO_SEGREDO, linkVale, resumoDoSegredo } from "./loja-acompanhar";
import type { ItemParaPedirDeNovo, PedidoDeNovo } from "./loja-acompanhar-comum";
import { revisarPedidoOnline } from "./loja-online";
import { LINHAS_NO_CARRINHO, QUANTIDADE_POR_LINHA, type ItemNoCarrinho } from "./loja-online-comum";
import { esquemaItem } from "./loja-online-esquemas";
import { textoDosCentavos } from "./produtos-comum";
import { z } from "zod";

/** A escolha que voltou do banco não serve mais (o formato mudou): o item não entra. */
export const ESCOLHA_NAO_SERVE = "Esta escolha não existe mais. Escolha de novo no cardápio.";
export const precoMudou = (antes: number, agora: number) => `O preço mudou: era ${textoDosCentavos(antes)}, agora é ${textoDosCentavos(agora)}.`;

type LinhaDoPedido = { nome: string; produto_id: number; quantidade: number; escolha: unknown; observacao: string | null; unitario: number | null };

/** Os itens do pedido `pedidoId`, conferidos agora. Só leitura. */
async function conferirItens(db: Banco, pedidoId: number, receber: "entrega" | "retirada", comObservacao: boolean): Promise<PedidoDeNovo> {
  const linhas = (
    await sql<LinhaDoPedido>`
      SELECT pr.nome, i.produto_id, i.quantidade, i.escolha, CASE WHEN ${comObservacao}::boolean THEN i.observacao END AS observacao,
        i.unitario_centavos AS unitario
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
      -- Só o tirado ANTES da produção fica de fora; o cancelado depois (outro registro) volta inteiro (H9 da 0070).
      WHERE r.pedido_id = ${pedidoId} AND i.removido_em IS NULL
        -- Envio por partes: a cópia que seguiu na rodada seguinte é o mesmo item (conta uma vez só).
        AND NOT EXISTS (SELECT 1 FROM pedido_item c WHERE c.veio_de = i.id)
        -- O prêmio do Clube (parte 4 da 0072) não volta como item pago: a troca se escolhe de novo no carrinho.
        AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
      ORDER BY i.id LIMIT ${LINHAS_NO_CARRINHO}`.execute(db)
  ).rows;
  // A quantidade PEDIDA (o que a cozinha cancelou depois, por falta, a pessoa provavelmente ainda quer).
  const prontos: { linha: LinhaDoPedido; item: ItemNoCarrinho }[] = [];
  const saida: (ItemParaPedirDeNovo | null)[] = linhas.map((l) => {
    const escolha = l.escolha && typeof l.escolha === "object" && Object.keys(l.escolha).length ? l.escolha : undefined;
    const v = esquemaItem.safeParse({
      produtoId: l.produto_id,
      quantidade: Math.min(Math.max(1, l.quantidade), QUANTIDADE_POR_LINHA),
      ...(escolha ? { escolha } : {}),
      ...(l.observacao ? { observacao: l.observacao.slice(0, 140) } : {}),
    });
    if (!v.success) return { situacao: "indisponivel", nome: l.nome, quantidade: l.quantidade, aviso: ESCOLHA_NAO_SERVE };
    prontos.push({ linha: l, item: v.data as ItemNoCarrinho });
    return null;
  });
  if (prontos.length) {
    // A MESMA revisão do carrinho (preço do canal delivery e situação de venda agora). Sem conta: aqui só interessam o preço
    // de cada item e se está à venda; o desconto da conta aparece na revisão do carrinho, como sempre.
    const rev = await revisarPedidoOnline(db, { chave: "pedir-de-novo", receber, itens: prontos.map((p) => p.item) });
    let k = 0;
    for (let i = 0; i < saida.length; i++) {
      if (saida[i]) continue;
      const { linha, item } = prontos[k]!;
      const r = rev.itens[k++]!;
      if (r.problema || r.unitarioCentavos === null) {
        // O nome é o do pedido (a pessoa já o viu): o produto que saiu do cardápio não ganha nome novo nem o id.
        saida[i] = { situacao: "indisponivel", nome: linha.nome, quantidade: item.quantidade, aviso: r.problema ?? ESCOLHA_NAO_SERVE };
        continue;
      }
      const mudou = linha.unitario !== null && linha.unitario !== r.unitarioCentavos;
      saida[i] = {
        situacao: mudou ? "preco_mudou" : "igual",
        produtoId: item.produtoId,
        nome: r.nome,
        quantidade: item.quantidade,
        ...(item.escolha ? { escolha: item.escolha } : {}),
        ...(item.observacao ? { observacao: item.observacao } : {}),
        detalhe: r.detalhe,
        unitarioCentavos: r.unitarioCentavos,
        aviso: mudou ? precoMudou(linha.unitario!, r.unitarioCentavos) : null,
      };
    }
  }
  return { receber, itens: saida.filter((x): x is ItemParaPedirDeNovo => x !== null) };
}

/**
 * "Pedir de novo" pelo link do pedido ("Meu pedido" deste aparelho). Sem o segredo certo, ou com o link vencido: nulo (a
 * mesma resposta de "não achei" do link). `contaId`: a conta logada de QUEM LÊ (o cookie do aparelho; nulo: ninguém). No
 * pedido da conta, a observação dos itens só vai para a conta dona (a mesma regra do endereço, decisão 0068).
 * `agora`: só nos testes.
 */
export async function pedirDeNovoPeloLink(db: Banco, segredo: unknown, opcoes: { agora?: Date; contaId?: number | null } = {}): Promise<PedidoDeNovo | null> {
  if (typeof segredo !== "string" || !FORMATO_DO_SEGREDO.test(segredo)) return null;
  const o = (
    await sql<{ pedido_id: number; receber: "entrega" | "retirada"; conta_id: number | null }>`
      SELECT o.pedido_id, o.receber, o.conta_id FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id
      WHERE l.resumo = ${resumoDoSegredo(segredo)} AND ${linkVale(opcoes.agora ?? null)}`.execute(db)
  ).rows[0];
  if (!o) return null;
  const comObservacao = o.conta_id === null || (typeof opcoes.contaId === "number" && opcoes.contaId === o.conta_id);
  return conferirItens(db, o.pedido_id, o.receber, comObservacao);
}

const esquemaRef = z.object({ ref: z.number({ error: "Pedido inválido." }).int().positive().max(2_147_483_647) }, { error: "Pedido inválido." }).strict();

/**
 * "Pedir de novo" de um pedido DA CONTA ("Seus pedidos"): a `ref` da lista, com a sessão da própria conta. De outra conta,
 * de convidado, vencido ou da conta apagada: "não encontrado", igual a inexistente. `agora`: só nos testes.
 */
export async function pedirDeNovoDaConta(db: Banco, contaId: number, dados: unknown, opcoes: { agora?: Date } = {}): Promise<PedidoDeNovo> {
  const v = esquemaRef.safeParse(dados);
  if (!v.success) throw new ErroDeRegra("dados_invalidos", "Pedido inválido.");
  const o = (
    await sql<{ pedido_id: number; receber: "entrega" | "retirada" }>`
      SELECT o.pedido_id, o.receber FROM loja_pedido o WHERE o.id = ${v.data.ref} AND o.conta_id = ${contaId} AND ${linkVale(opcoes.agora ?? null)}`.execute(db)
  ).rows[0];
  if (!o) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  // A própria conta dona: a observação volta.
  return conferirItens(db, o.pedido_id, o.receber, true);
}

/** A rota da conta: confere a sessão do aparelho (o cookie) e chama `pedirDeNovoDaConta`. */
export async function pedirDeNovoNaConta(db: Banco, segredo: unknown, dados: unknown): Promise<PedidoDeNovo> {
  const c = await contaDaSessao(db, segredo);
  if (!c) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  return pedirDeNovoDaConta(db, c.contaId, dados);
}
