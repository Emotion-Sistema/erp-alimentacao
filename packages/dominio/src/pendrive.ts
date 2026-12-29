/**
 * O vídeo das TVs de produtos pelo pendrive, lado do servidor (E34, PR 1 no escopo novo; decisão 0080). O
 * servidor NÃO faz o vídeo: só diz à tela da gestão quais produtos podem entrar, com o preço de agora, e entrega as fotos. O
 * vídeo é montado no navegador (pendrive-comum.ts e a tela).
 *
 * - Só entra produto À VENDA agora na loja (RC-09): ativo, de categoria ativa, com a situação "disponível" ou "últimas" do
 *   cardápio da loja (o mesmo cálculo do Novo pedido: estoque, "acabou" e horário). E só com foto (a foto ativa do cadastro, a
 *   mesma do cardápio da loja online e do totem).
 * - O preço é o do canal da loja, do cadastro, agora (`cardapioDaUnidade` com o canal "loja"): nunca digitado na tela. Produto
 *   com tamanhos de preço diferente vai como "a partir de" o menor.
 * - Quem pode: `tvs.gerenciar` (quem cuida das TVs: os sócios, o administrador e o programador; H1 da 0077), na unidade do
 *   cargo ativo. A ação é a mesma das TVs de senhas: não nasce ação nova (decisão 0080).
 */
import { sql, type Banco } from "@erp/banco";
import { cardapioDaUnidade } from "./cardapio";
import { vendavel } from "./cardapio-comum";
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

/** Os produtos à venda agora na loja, com foto, na ordem do cardápio; e quantos à venda ficaram de fora por não ter foto. */
export async function produtosParaOPendrive(db: Banco, ator: Ator | null): Promise<ListaParaOPendrive> {
  const a = await exigirQuemCuidaDasTvs(db, ator);
  const lidoEm = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const cardapio = await cardapioDaUnidade(db, a.unidadeId, "loja");
  const aVenda = cardapio.filter((i) => vendavel(i.situacao));
  const produtos: ProdutoParaOPendrive[] = [];
  for (const i of aVenda) {
    if (i.fotoId === null) continue;
    // Tamanhos que valem: o menor preço entre eles; com preços diferentes, "a partir de".
    // No combo, cada parte soma o menor acréscimo das opções à venda (a escolha mais barata); opções de preço diferente
    // também fazem "a partir de". Adicionais são à parte (opcionais): não mudam o preço que aparece.
    const faixas = [
      (i.escolhas?.tamanhos ?? []).filter((t) => !t.esgotado).map((t) => t.acrescimoCentavos),
      ...(i.escolhas?.combo ?? []).map((parte) => parte.opcoes.filter((o) => o.vendavel).map((o) => o.acrescimoCentavos)),
    ].filter((f) => f.length > 0);
    const menor = faixas.reduce((s, f) => s + Math.min(...f), 0);
    produtos.push({
      id: i.id,
      nome: i.nome,
      categoria: i.categoria.nome,
      precoCentavos: i.precoCentavos + menor,
      aPartirDe: faixas.some((f) => new Set(f).size > 1),
      situacao: i.situacao as ProdutoParaOPendrive["situacao"],
      fotoVersao: String(i.fotoId),
    });
  }
  return { produtos, semFoto: aVenda.length - produtos.length, lidoEm: new Date(lidoEm).toISOString() };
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
