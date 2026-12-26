/**
 * Rotas dos cadastros: produtos, adicionais, fichas, fotos, cardápio, disponibilidade, tipos, categorias, horários,
 * ingredientes e fornecedores.
 */
import {
  cadastrarEmLote,
  catalogoParaCadastrar,
  cardapioParaLancar,
  marcarAcabou,
  marcarVoltou,
  painelDeVenda,
  listarModelosDeEmbalagem,
  listarCategorias,
  listarTiposDeProducao,
  listarProdutos,
  listaDeProdutosDaGestao,
  acaoEmMassaNosProdutos,
  desfazerAcaoEmMassa,
  arquivoDaFoto,
  removerFotoDoProduto,
  salvarFotoDoProduto,
  listarGruposDeAdicionais,
  painelDeFichas,
  verFicha,
  verVersaoDaFicha,
  salvarFicha,
  previaDaFicha,
  salvarCustoDeReferencia,
  salvarLimiteDeCusto,
  listarAlergenicos,
  salvarAlergenico,
  salvarAlergenicosDoIngrediente,
  salvarGrupoDeAdicionais,
  salvarProduto,
  salvarTipoDeProducao,
  salvarCategoria,
  verHorarios,
  salvarSemanaDaUnidade,
  salvarSemanaDeVenda,
  salvarDataDaUnidade,
  salvarDataDeVenda,
  cancelarDataEspecial,
  pausarVenda,
  retomarVenda,
  salvarModeloDeEmbalagem,
  consultarCnpj,
  lerListaColada,
  listarFornecedores,
  listarIngredientes,
  salvarConversao,
  salvarFornecedor,
  salvarIngrediente,
  ErroDeRegra,
  exigir,
  escolherTelaDaEstacao,
  painelDaProducao,
  telasDasEstacoes,
} from "@erp/dominio";
import { corpoJson, corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, seguroComId, idDe, respostaDeFoto, fotoQueNaoMuda, LIMITE_DA_FOTO } from "./base";

// ---------- cadastros (E07, decisão 0015) ----------

// ---------- produtos (E07 parte 2, decisão 0018) ----------
export const verProdutos = seguro(async (req) => json(await listarProdutos(obterBanco(), await ator(req))));
export const gravarProduto = seguro(async (req) => json(await salvarProduto(obterBanco(), await ator(req), await corpoJson(req))));
// Lista padrão de Produtos (decisão 0042, parte 4): situação de venda (RC-09) e, só com custos.ver, custo e margem.
export const verListaDeProdutos = seguro(async (req) => json(await listaDeProdutosDaGestao(obterBanco(), await ator(req))));
// Ação em massa (até 100 produtos) e o "Desfazer" da última: cadastros.gerenciar, conferido no domínio.
export const produtosEmMassa = seguro(async (req) =>
  json(await acaoEmMassaNosProdutos(obterBanco(), await ator(req), await corpoJsonLimitado(req, 4 * 1024, "Escolha no máximo 100 produtos de uma vez."))),
);
export const desfazerProdutosEmMassa = seguro(async (req) =>
  json(await desfazerAcaoEmMassa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Ação não encontrada."))),
);
// Grupos de adicionais (decisão 0021).
export const verGruposDeAdicionais = seguro(async (req) => json(await listarGruposDeAdicionais(obterBanco(), await ator(req))));
export const gravarGrupoDeAdicionais = seguro(async (req) => json(await salvarGrupoDeAdicionais(obterBanco(), await ator(req), await corpoJson(req))));

// Fichas técnicas (E08, decisão 0025). Custo só sai para quem tem custos.ver (o domínio tira).
export const verPainelDeFichas = seguro(async (req) => json(await painelDeFichas(obterBanco(), await ator(req))));
export const verUmaFicha = seguroComId(async (req, p) => json(await verFicha(obterBanco(), await ator(req), p.id)));
export const verUmaVersaoDaFicha = seguroComId(async (req, p) => json(await verVersaoDaFicha(obterBanco(), await ator(req), p.id)));
/** A ficha inteira cabe no mesmo teto da prévia (abaixo); a permissão é conferida ANTES de ler (Portão 3, A2). */
export const gravarFicha = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "cadastros.gerenciar", { tipo: "ficha" });
  return json(await salvarFicha(db, a, await corpoJsonLimitado(req, LIMITE_DA_PREVIA_DA_FICHA, "Receita grande demais. Confira o número de itens e o tamanho dos textos.")));
});
// Revisar antes de salvar (decisão 0042, parte 5): a mesma conta da gravação, sem gravar.
/**
 * Corpo da prévia: a receita inteira no pior caso cabe com folga. 80 itens x ~400 bytes (ids, quantidade, medida caseira de
 * 60 letras, observação de 120, acentos em 2 bytes) = 32 KB; 40 etapas x ~1 KB (500 letras) = 40 KB; 30 pendências x ~400 =
 * 12 KB; 20 equipamentos x ~120 = 2,4 KB; observações (2000 letras) ~4 KB; nome e motivo ~1 KB. Total ~92 KB: limite de 128 KB.
 */
export const LIMITE_DA_PREVIA_DA_FICHA = 128 * 1024;
export const verPreviaDaFicha = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  // A permissão ANTES de ler os 128 KB (Portão 3, A2); o domínio confere de novo.
  await exigir(db, a, "cadastros.gerenciar", { tipo: "ficha" });
  return json(await previaDaFicha(db, a, await corpoJsonLimitado(req, LIMITE_DA_PREVIA_DA_FICHA, "Receita grande demais para conferir. Confira o número de itens e o tamanho dos textos.")));
});
export const gravarCustoDeReferencia = seguro(async (req) => json(await salvarCustoDeReferencia(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarLimiteDeCusto = seguro(async (req) => json(await salvarLimiteDeCusto(obterBanco(), await ator(req), await corpoJson(req))));
export const enviarFotoDoProduto = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "cadastros.gerenciar", { tipo: "produto_foto" });
  const corpo = await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Foto grande demais: o máximo é 8 MB.");
  return json(await salvarFotoDoProduto(db, a, corpo), 201);
});
export const tirarFotoDoProduto = seguro(async (req) => json(await removerFotoDoProduto(obterBanco(), await ator(req), await corpoJson(req))));
/** O arquivo da foto. A foto de um id nunca muda (trocar cria outra), então pode ficar no cache do aparelho. */
export const verFotoDoProduto = seguroComId(async (req, p) => {
  const f = await arquivoDaFoto(obterBanco(), await ator(req), p.id);
  return respostaDeFoto(f.conteudo, f.tipo, fotoQueNaoMuda(f.sha256));
});

// ---------- cardápio para lançar pedido (tela Novo pedido; só leitura, pedidos.lancar) ----------
export const verCardapio = seguro(async (req) => json(await cardapioParaLancar(obterBanco(), await ator(req))));

// ---------- disponibilidade (E12, decisão 0033) ----------
/** O que está à venda agora, para a produção (producao.ver). */
/** Produção ao vivo na gestão (só para ver: o supervisor não muda situação). */
export const verPainelDaProducao = seguro(async (req) => json(await painelDaProducao(obterBanco(), await ator(req))));
/** A tela de cada estação e a escolha dela (quem cuida das estações). */
export const verTelasDasEstacoes = seguro(async (req) => json(await telasDasEstacoes(obterBanco(), await ator(req))));
export const escolherTela = seguro(async (req) => json(await escolherTelaDaEstacao(obterBanco(), await ator(req), await corpoJson(req))));
export const verPainelDeVenda = seguro(async (req) => json(await painelDeVenda(obterBanco(), await ator(req))));
/** Botão "acabou" e "voltou" (producao.sensivel: só a cozinheira; o domínio confere antes de ler). */
export const marcarProdutoAcabou = seguro(async (req) => json(await marcarAcabou(obterBanco(), await ator(req), await corpoJson(req))));
export const marcarProdutoVoltou = seguro(async (req) => json(await marcarVoltou(obterBanco(), await ator(req), await corpoJson(req))));

// ---------- tipos de produção (E07 parte 2, decisão 0017) ----------
export const verTiposDeProducao = seguro(async (req) => json(await listarTiposDeProducao(obterBanco(), await ator(req))));
export const gravarTipoDeProducao = seguro(async (req) => json(await salvarTipoDeProducao(obterBanco(), await ator(req), await corpoJson(req))));

// ---------- categorias e horários de venda (E07 parte 2, decisão 0016) ----------
export const verCategorias = seguro(async (req) => json(await listarCategorias(obterBanco(), await ator(req))));
export const gravarCategoria = seguro(async (req) => json(await salvarCategoria(obterBanco(), await ator(req), await corpoJson(req))));
export const verHorariosDeVenda = seguro(async (req) => json(await verHorarios(obterBanco(), await ator(req))));
export const gravarSemanaDaUnidade = seguro(async (req) => json(await salvarSemanaDaUnidade(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarSemanaDeVenda = seguro(async (req) => json(await salvarSemanaDeVenda(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarDataDaUnidade = seguro(async (req) => json(await salvarDataDaUnidade(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarDataDeVenda = seguro(async (req) => json(await salvarDataDeVenda(obterBanco(), await ator(req), await corpoJson(req))));
export const cancelarData = seguro(async (req) => json(await cancelarDataEspecial(obterBanco(), await ator(req), await corpoJson(req))));
export const pausar = seguro(async (req) => json(await pausarVenda(obterBanco(), await ator(req), await corpoJson(req))));
export const retomar = seguro(async (req) => json(await retomarVenda(obterBanco(), await ator(req), await corpoJson(req))));

export const verEmbalagens = seguro(async (req) => json(await listarModelosDeEmbalagem(obterBanco(), await ator(req))));
export const gravarEmbalagem = seguro(async (req) => {
  const db = obterBanco();
  return json(await salvarModeloDeEmbalagem(db, await ator(req), await corpoJson(req)));
});
export const verFornecedores = seguro(async (req) => json(await listarFornecedores(obterBanco(), await ator(req))));
export const gravarFornecedor = seguro(async (req) => {
  const db = obterBanco();
  return json(await salvarFornecedor(db, await ator(req), await corpoJson(req)));
});
export const verIngredientes = seguro(async (req) => json(await listarIngredientes(obterBanco(), await ator(req))));
export const gravarIngrediente = seguro(async (req) => {
  const db = obterBanco();
  return json(await salvarIngrediente(db, await ator(req), await corpoJson(req)));
});
export const gravarConversao = seguroComId(async (req, p) => {
  const db = obterBanco();
  return json(await salvarConversao(db, await ator(req), idDe(p), await corpoJson(req)));
});

// Alergênicos (S1, decisão 0026): catálogo e marcação do ingrediente. A permissão é do domínio.
export const verAlergenicos = seguro(async (req) => json(await listarAlergenicos(obterBanco(), await ator(req))));
export const gravarAlergenico = seguro(async (req) => json(await salvarAlergenico(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarAlergenicosDoIngrediente = seguroComId(async (req, p) => {
  const corpo = await corpoJson(req);
  // O id do endereço manda; o domínio valida tudo depois de conferir a permissão.
  const dados = corpo && typeof corpo === "object" && !Array.isArray(corpo) ? { ...corpo, ingredienteId: Number(p.id) } : corpo;
  return json(await salvarAlergenicosDoIngrediente(obterBanco(), await ator(req), dados));
});

// ---------- cadastro rápido (ideia nº 4) ----------

export const verCatalogo = seguro(async (req) => json(await catalogoParaCadastrar(obterBanco(), await ator(req))));
/**
 * O lote tem até 300 ingredientes, cada um com até 10 embalagens: cabe em 512 KB com folga. A lista colada tem até 60 mil
 * letras (com acentos e quebras de linha, até ~180 KB no JSON): 256 KB. A permissão é conferida ANTES de ler (Portão 3, A2).
 */
const LIMITE_DO_LOTE = 512 * 1024;
const LIMITE_DA_LISTA_COLADA = 256 * 1024;
export const gravarLote = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "cadastros.gerenciar", { tipo: "ingrediente" });
  return json(await cadastrarEmLote(db, a, await corpoJsonLimitado(req, LIMITE_DO_LOTE, "Lista grande demais: no máximo 300 itens por vez.")), 201);
});
/** Lê a lista colada e devolve a prévia (não grava). */
export const lerLista = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  const cat = await catalogoParaCadastrar(db, a);
  const corpo = (await corpoJsonLimitado(req, LIMITE_DA_LISTA_COLADA, "Cole a lista (até 300 linhas).")) as { texto?: unknown };
  if (typeof corpo?.texto !== "string" || corpo.texto.length > 60000)
    throw new ErroDeRegra("dados_invalidos", "Cole a lista (até 300 linhas).");
  return json({ linhas: lerListaColada(corpo.texto, cat.jaCadastrados) });
});
export const verCnpj = seguroComId(async (req, p) => json(await consultarCnpj(obterBanco(), await ator(req), p.cnpj ?? "")));
