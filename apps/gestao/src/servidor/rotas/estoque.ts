/** Rotas do estoque: saldo, entradas, contagens, reposição, relatórios e os potes de sorvete. */
import { type Banco } from "@erp/banco";
import {
  definirMargemOnline,
  verMargemOnline,
  mudarCodigoDaEtiqueta,
  acharPelaEtiqueta,
  exigir,
  areasDoAtor,
  painelDoEstoque,
  dinheiroEmRisco,
  estoqueDoItem,
  historicoDoItem,
  registrarEntrada,
  transferir,
  registrarPerda,
  bloquear,
  desbloquear,
  produzirPreparo,
  desfazerMovimento,
  listarEntradas,
  corrigirCustoDaEntrada,
  opcoesDoJaPago,
  anexarFotoDaNota,
  arquivoDaFotoDaNota,
  importarSaldoInicial,
  abrirContagem,
  contagemRapidaDoDia,
  verContagem,
  registrarContagem,
  fecharContagem,
  cancelarContagem,
  listarContagens,
  relatorioDePerdas,
  relatorioDeContagens,
  valorDoEstoquePorArea,
  quemRecebeNaArea,
  definirLinhas,
  reposicao,
  linhasDoItem,
  sugerirLinhas,
  recebimentosPendentes,
  confirmarRecebimento,
  recusarRecebimento,
  type Ator,
  contarPotes,
  historicoDeConsumo,
  movimentosDoSabor,
  painelDosPotes,
  pedidoAFranquia,
  perderPotes,
  poteAcabou,
  receberPotes,
  salvarSabor,
  trocarPote,
} from "@erp/dominio";
import { corpoJson, corpoJsonLimitado, json } from "../http";
import {
  obterBanco,
  ator,
  seguro,
  seguroComId,
  respostaDeFoto,
  fotoQueNaoMuda,
  LIMITE_DA_FOTO,
  LIMITE_DO_PEDIDO,
  mensagemDoPedidoGrande,
} from "./base";

// ---------- estoque (E09, decisão 0027) ----------

/**
 * Quem não cuida de nenhuma área de estoque é recusado (e auditado) ANTES de o pedido ser lido: o
 * domínio confere o formato antes da área, e assim ninguém de fora descobre nada pelo erro. O domínio
 * confere de novo a área certa de cada lançamento (cozinha ou salão).
 */
async function comAlgumaArea(req: Request): Promise<{ db: Banco; a: Ator | null }> {
  const db = obterBanco();
  const a = await ator(req);
  if (!a || areasDoAtor(a).length === 0 || a.segundoFator === "pendente") await exigir(db, a, "estoque.cozinha", { tipo: "estoque" });
  return { db, a };
}

/** Filtro da consulta (?chave=valor): números e sim/não viram o tipo certo; o domínio valida tudo. */
function filtroDaUrl(req: Request, numeros: readonly string[] = [], simOuNao: readonly string[] = []): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  for (const [k, v] of new URL(req.url).searchParams) {
    if (v === "") continue;
    if (numeros.includes(k)) saida[k] = /^\d{1,10}$/.test(v) ? Number(v) : v;
    else if (simOuNao.includes(k)) saida[k] = v === "true" ? true : v === "false" ? false : v;
    else saida[k] = v;
  }
  return saida;
}

const ITEM_DA_URL = ["ingredienteId", "preparoId"] as const;

/** Lançamento do estoque: corpo lido com limite (uma entrada grande cabe com folga em 256 KB). */
const LIMITE_DO_LANCAMENTO = 256 * 1024;
const daArea = (fn: (db: Banco, a: Ator | null, dados: unknown) => Promise<unknown>, status = 200) =>
  seguro(async (req) => {
    const { db, a } = await comAlgumaArea(req);
    return json(await fn(db, a, await corpoJsonLimitado(req, LIMITE_DO_LANCAMENTO, "Pedido grande demais: divida em partes menores.")), status);
  });

// Consultas
export const verPainelDoEstoque = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await painelDoEstoque(db, a, filtroDaUrl(req)));
});
export const verItemDoEstoque = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await estoqueDoItem(db, a, filtroDaUrl(req, ITEM_DA_URL)));
});
export const verHistoricoDoItem = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await historicoDoItem(db, a, filtroDaUrl(req, [...ITEM_DA_URL, "limite"])));
});

/** Quem pode receber numa área (para mudar de lugar entre áreas: "quem recebeu"). */
export const verQuemRecebe = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await quemRecebeNaArea(db, a, filtroDaUrl(req)));
});

/** Recebimentos pendentes (mudança entre áreas esperando quem recebe), só das áreas da pessoa. */
export const verRecebimentos = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await recebimentosPendentes(db, a, filtroDaUrl(req)));
});
/** Quem recebe confirma (em uso ou guardado) ou recusa (com o motivo); o domínio confere quem pode. */
export const confirmarUmRecebimento = daArea(confirmarRecebimento);
export const recusarUmRecebimento = daArea(recusarRecebimento);

// Lançamentos (a chave contra toque duplo vem no corpo)
export const darEntrada = daArea(registrarEntrada, 201);
export const transferirNoEstoque = daArea(transferir);
export const lancarPerda = daArea(registrarPerda);
export const bloquearNoEstoque = daArea(bloquear);
export const desbloquearNoEstoque = daArea(desbloquear);
export const produzirUmPreparo = daArea(produzirPreparo, 201);
/** `estoque.desfazer` primeiro (o domínio confere antes de ler o pedido). */
export const desfazerUmMovimento = seguro(async (req) => json(await desfazerMovimento(obterBanco(), await ator(req), await corpoJson(req))));

// Compras
export const verEntradas = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await listarEntradas(db, a, filtroDaUrl(req, ["fornecedorId", "limite"], ["soEstimadas"])));
});
/** `custos.ver` primeiro (o domínio confere antes de ler o pedido). */
/** As escolhas do "já pago" na entrada (E30 PR 6b): `custos.ver`, conferido no domínio (só o número e o nome das contas). */
export const verOpcoesDoJaPago = seguro(async (req) => json(await opcoesDoJaPago(obterBanco(), await ator(req))));
export const corrigirCusto = seguro(async (req) => json(await corrigirCustoDaEntrada(obterBanco(), await ator(req), await corpoJson(req))));
/** A foto vem em base64: a área é conferida ANTES de ler o arquivo. */
export const enviarFotoDaNota = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  const corpo = await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Foto grande demais: o máximo é 8 MB.");
  return json(await anexarFotoDaNota(db, a, corpo), 201);
});
/** O arquivo da foto da nota (WebP refeito pelo servidor). A foto de um id nunca muda. */
export const verFotoDaNota = seguroComId(async (req, p) => {
  const { db, a } = await comAlgumaArea(req);
  const f = await arquivoDaFotoDaNota(db, a, p.id);
  return respostaDeFoto(f.conteudo, f.tipo, fotoQueNaoMuda(f.sha256));
});

/** Saldo inicial por planilha: conferir (aplicar falso) ou gravar. A área é conferida ANTES de ler o arquivo. */
export const saldoInicialDaPlanilha = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  const corpo = await corpoJsonLimitado(req, LIMITE_DO_PEDIDO, mensagemDoPedidoGrande);
  const r = await importarSaldoInicial(db, a, corpo);
  return json(r, r.aplicado && !r.repetido ? 201 : 200);
});

// Contagem (cega: enquanto aberta, a resposta nunca traz o esperado)
export const verContagens = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await listarContagens(db, a, filtroDaUrl(req, ["limite"])));
});
export const novaContagem = daArea(abrirContagem, 201);
export const contagemRapida = daArea(contagemRapidaDoDia);
export const verUmaContagem = seguroComId(async (req, p) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await verContagem(db, a, { contagemId: /^\d{1,10}$/.test(p.id ?? "") ? Number(p.id) : p.id }));
});
export const contarItem = daArea(registrarContagem);
export const fecharUmaContagem = daArea(fecharContagem);
export const cancelarUmaContagem = daArea(cancelarContagem);

// Relatórios (só leitura; valores só com custos.ver). Abrem para quem cuida de alguma área ou, só para ler, para quem tem
// custos.ver_estoque (o financeiro, decisão 0064): o domínio confere (`exigirAreasDosCustos`) antes de ler o filtro.
export const verRelatorioDePerdas = seguro(async (req) => json(await relatorioDePerdas(obterBanco(), await ator(req), filtroDaUrl(req))));
export const verRelatorioDeContagens = seguro(async (req) => json(await relatorioDeContagens(obterBanco(), await ator(req), filtroDaUrl(req))));
/** `custos.ver` (o domínio confere). */
export const verValorDoEstoque = seguro(async (req) => json(await valorDoEstoquePorArea(obterBanco(), await ator(req))));
/** Dinheiro em risco (D1, ideia nº 15): R$ que vence em 3 e 7 dias. `custos.ver` (o domínio confere). */
export const verDinheiroEmRisco = seguro(async (req) => json(await dinheiroEmRisco(obterBanco(), await ator(req))));

// Etiqueta do lote (ideia nº 16): trocar o código no cadastro e achar o lote pelo que está no pacote.
export const gravarCodigoDaEtiqueta = seguro(async (req) => json(await mudarCodigoDaEtiqueta(obterBanco(), await ator(req), await corpoJson(req))));
export const verLotePelaEtiqueta = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await acharPelaEtiqueta(db, a, new URL(req.url).searchParams.get("etiqueta") ?? ""));
});

// Linhas de reposição (E10 parte 1; decisão 0029). Quem cuida da área define e vê; a lista para
// repor é de quem compra (`compras.gerenciar`, conferido no domínio).
export const verLinhasDoItem = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await linhasDoItem(db, a, filtroDaUrl(req, ITEM_DA_URL)));
});
export const gravarLinhas = daArea(definirLinhas);

/** Margem de segurança do delivery do item (E12; compras.gerenciar, conferido no domínio). */
export const verMargemDoDelivery = seguro(async (req) => json(await verMargemOnline(obterBanco(), await ator(req), filtroDaUrl(req, ITEM_DA_URL))));
export const gravarMargemDoDelivery = seguro(async (req) => json(await definirMargemOnline(obterBanco(), await ator(req), await corpoJson(req))));
export const verSugestaoDeLinhas = seguro(async (req) => {
  const { db, a } = await comAlgumaArea(req);
  return json(await sugerirLinhas(db, a, filtroDaUrl(req, [...ITEM_DA_URL, "dias", "prazoDias", "folgaDias"])));
});
/** Tela Reposição (decisão 0042, parte 6): os mesmos itens, com em uso, guardado, dias até acabar e (só com custos.ver) o valor sugerido. */
export const verReposicao = seguro(async (req) => json(await reposicao(obterBanco(), await ator(req), filtroDaUrl(req))));

// ---------- potes de sorvete da 60 Sabores (E21 parte 2, decisão 0045) ----------
// Quem cuida dos potes (estoque.salao: supervisor e gerência) é conferido ANTES de ler o corpo; o domínio confere de
// novo em cada função. O pedido à franquia é só de compras.gerenciar (conferido no domínio).
const LIMITE_DOS_POTES = 64 * 1024;
const dosPotes = (fn: (db: Banco, a: Ator | null, dados: unknown) => Promise<unknown>) =>
  seguro(async (req) => {
    const db = obterBanco();
    const a = await ator(req);
    await exigir(db, a, "estoque.salao", { tipo: "estoque_area", id: "sorvete" });
    return json(await fn(db, a, await corpoJsonLimitado(req, LIMITE_DOS_POTES, "Pedido grande demais: divida em partes menores.")));
  });
export const verPotesDeSorvete = seguro(async (req) => json(await painelDosPotes(obterBanco(), await ator(req))));
export const gravarSaborDeSorvete = dosPotes(salvarSabor);
export const receberPotesDeSorvete = dosPotes(receberPotes);
export const trocarPoteDeSorvete = dosPotes(trocarPote);
export const poteDeSorveteAcabou = dosPotes(poteAcabou);
export const perderPotesDeSorvete = dosPotes(perderPotes);
export const contarPotesDeSorvete = dosPotes(contarPotes);
export const verConsumoDeSorvete = seguro(async (req) => json(await historicoDeConsumo(obterBanco(), await ator(req), filtroDaUrl(req))));
export const verMovimentosDoSabor = seguro(async (req) => json(await movimentosDoSabor(obterBanco(), await ator(req), filtroDaUrl(req))));
export const verPedidoAFranquia = seguro(async (req) => json(await pedidoAFranquia(obterBanco(), await ator(req))));
