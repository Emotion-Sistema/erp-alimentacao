/**
 * O vídeo das TVs de produtos pelo pendrive, lado do servidor (E34, PR 1 no escopo novo; decisão 0080). O
 * servidor NÃO faz o vídeo: só diz à tela da gestão quais produtos podem entrar, com o preço de agora, e entrega as fotos. O
 * vídeo é montado no navegador (pendrive-comum.ts e a tela).
 *
 * - Só entra produto À VENDA agora na loja (RC-09): ativo, de categoria ativa, com a situação "disponível" ou "últimas" do
 *   cardápio da loja (o mesmo cálculo do Novo pedido: estoque, "acabou" e horário). E só com foto (a foto ativa do cadastro, a
 *   mesma do cardápio da loja online e do totem).
 * - O preço é o do canal da loja, do cadastro, agora (`cardapioDaUnidade` com o canal "loja"): nunca digitado na tela. É o
 *   menor que a loja cobra (com o tamanho, as opções do combo e as escolhas obrigatórias mais baratas; `precoParaOPendrive`),
 *   como "a partir de" quando a escolha muda o preço ou é obrigatória.
 * - Quem pode: `tvs.gerenciar` (quem cuida das TVs: os sócios, o administrador e o programador; H1 da 0077), na unidade do
 *   cargo ativo. A ação é a mesma das TVs de senhas: não nasce ação nova (decisão 0080).
 */
import { sql, type Banco } from "@erp/banco";
import { cardapioDaUnidade } from "./cardapio";
import { menorPrecoAVenda, vendavel, type ItemDoCardapio } from "./cardapio-comum";
import { ErroDeRegra } from "./erros";
import type { ListaParaOPendrive, ProdutoParaOPendrive } from "./pendrive-comum";
import { exigir, type Ator } from "./sessao";

export * from "./pendrive-comum";

const ACAO = "tvs.gerenciar" as const;
const MAIOR_ID = 2_147_483_647;

async function exigirQuemCuidaDasTvs(db: Banco, ator: Ator | null): Promise<Ator & { unidadeId: number }> {
  const a = await exigir(db, ator, ACAO, { tipo: "pendrive" });
  if (a.unidadeId === null) throw new ErroDeRegra("dados_invalidos", "Seu usuário não tem unidade.");
  return a as Ator & { unidadeId: number };
}

/**
 * O menor preço que a loja cobra pelo item agora, no canal da loja (o mesmo do cardápio do Novo pedido), e se é "a partir de".
 * A conta é a de todos os cartões, `menorPrecoAVenda` (cardapio-comum.ts): o resultado do vídeo não muda. Nulo: não há escolha
 * que dê para vender agora.
 */
export function precoParaOPendrive(i: Pick<ItemDoCardapio, "precoCentavos" | "escolhas">): { precoCentavos: number; aPartirDe: boolean } | null {
  return menorPrecoAVenda(i);
}

/**
 * Os produtos à venda agora na loja, com foto, na ordem do cardápio; e quantos à venda ficaram de fora por não ter foto e por
 * não ter, agora, uma escolha que dê para vender (revisão do PR 708, N2).
 */
export async function produtosParaOPendrive(db: Banco, ator: Ator | null): Promise<ListaParaOPendrive> {
  const a = await exigirQuemCuidaDasTvs(db, ator);
  const lidoEm = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const cardapio = await cardapioDaUnidade(db, a.unidadeId, "loja");
  const aVenda = cardapio.filter((i) => vendavel(i.situacao));
  const produtos: ProdutoParaOPendrive[] = [];
  let semFoto = 0;
  let semEscolha = 0;
  for (const i of aVenda) {
    const preco = precoParaOPendrive(i);
    // Sem escolha que dê para vender agora (tamanhos esgotados, parte do combo sem opção, escolha obrigatória sem item): fora.
    if (!preco) {
      semEscolha++;
      continue;
    }
    if (i.fotoId === null) {
      semFoto++;
      continue;
    }
    produtos.push({
      id: i.id,
      nome: i.nome,
      categoria: i.categoria.nome,
      ...preco,
      situacao: i.situacao as ProdutoParaOPendrive["situacao"],
      fotoVersao: String(i.fotoId),
    });
  }
  return { produtos, semFoto, semEscolha, lidoEm: new Date(lidoEm).toISOString() };
}

/**
 * A foto (pela versão, que é o número da foto) para o vídeo: só a foto ATIVA de um produto ativo. A foto de um número nunca
 * muda (trocar a foto cria outro número), então pode ficar guardada no aparelho.
 */
export async function fotoParaOPendrive(db: Banco, ator: Ator | null, versao: unknown): Promise<{ conteudo: Buffer; tipo: "image/webp"; sha256: string }> {
  await exigirQuemCuidaDasTvs(db, ator);
  // Permissão primeiro; depois o número (só dígitos: nada de "0x1", " 1" ou "1e3").
  const texto = typeof versao === "number" ? String(versao) : versao;
  const fotoId = typeof texto === "string" && /^[1-9][0-9]{0,9}$/.test(texto) ? Number(texto) : 0;
  if (!fotoId || fotoId > MAIOR_ID) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  const f = (
    await sql<{ conteudo: Buffer; tipo: "image/webp"; sha256: string }>`
      SELECT f.conteudo, f.tipo, f.sha256 FROM produto_foto f JOIN produto p ON p.id = f.produto_id
      WHERE f.id = ${fotoId} AND f.ativa AND p.ativo`.execute(db)
  ).rows[0];
  if (!f) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  return f;
}
