/**
 * Lógica das rotas da API, separada dos arquivos do Next para poder ser testada
 * chamando o servidor diretamente (sem tela). Toda rota protegida confere a
 * permissão no domínio (exigir), nunca só na tela.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { banco, bancoDoEnvio, sql, type Banco } from "@erp/banco";
import {
  arquivoDaFotoDoSite,
  cancelarAgendamentoDoSite,
  catalogoDoSite,
  escolherAlmocoDoDia,
  fotoDaEquipe,
  registrarAutorizacaoDaEquipe,
  retirarAutorizacaoDaEquipe,
  salvarModeloDaAutorizacao,
  verEquipeDoSite,
  verMedicaoDoSite,
  verAlmocoDaSemana,
  conferirVersaoDoSite,
  criarPaginaDoSite,
  criarPreviaDoSite,
  devolverPedidoDoSite,
  enviarFotoDoSite,
  listarFotosDoSite,
  listarPaginasDoSite,
  pedirPublicacaoDoSite,
  publicarVersaoDoSite,
  restaurarVersaoDoSite,
  salvarRascunhoDoSite,
  tirarPaginaDoSiteDoAr,
  verPaginaDoSite,
  verVersaoDoSite,
} from "@erp/dominio";
import {
  ACOES,
  atorDaEstacao,
  atorDaSessao,
  ativarNaEstacao,
  cadastrarEmLote,
  catalogoParaCadastrar,
  cardapioParaLancar,
  abrirPedido,
  lancarItem,
  mudarItem,
  tirarItem,
  enviarRodada,
  verPedido,
  pedidoDaMesa,
  listarPedidosAbertos,
  mesasOcupadas,
  verTaxaDeServico,
  definirTaxaDeServico,
  desistirDoPedido,
  cancelarItemEnviado,
  listarAlteracoes,
  definirMargemOnline,
  marcarAcabou,
  marcarVoltou,
  painelDeVenda,
  verMargemOnline,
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
  FOTO_BYTES_MAXIMO,
  listarGruposDeAdicionais,
  verClube,
  verLojaOnline,
  pedidosDeVinculo,
  decidirPedidoDeVinculo,
  desfazerVinculo,
  salvarConfigDaLojaOnline,
  salvarPagarNaEntrega,
  salvarBairroDaLojaOnline,
  painelDeFichas,
  importarFichas,
  verFicha,
  verVersaoDaFicha,
  salvarFicha,
  previaDaFicha,
  salvarCustoDeReferencia,
  salvarLimiteDeCusto,
  listarAlergenicos,
  salvarAlergenico,
  salvarAlergenicosDoIngrediente,
  salvarRegrasDoClube,
  cancelarTrocaAgendada,
  salvarPremio,
  salvarReferenciaDoPonto,
  criarPresenteDeDesconto,
  enviarCampanha,
  mudarChaveDoClube,
  previaDaCampanha,
  encerrarPresenteDeDesconto,
  alteracoesDoClube,
  listaDeMembrosDoClube,
  comandasDoClube,
  fichaDoMembro,
  entradasDoClube,
  liberarEntradaDoClube,
  marcarAlteracaoCerta,
  recusarEntradaDoClube,
  tirarDoClubePelaAlteracao,
  salvarPresente,
  agendarCampanha,
  cancelarCampanha,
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
  mudarCodigoDaEtiqueta,
  acharPelaEtiqueta,
  caixaDeAvisos,
  continuarNoTurno,
  mudarMargemDeTroca,
  verTurnos,
  situacaoDoTurno,
  enviarComunicado,
  listarComunicados,
  marcarVistos,
  resolverAviso,
  desfazerResolucao,
  darCiencia,
  centralDeAlertas,
  buscarNaGestao,
  cadastrarEstacao,
  confirmarSegundoFator,
  consultarAuditoria,
  criarUsuario,
  darCargo,
  definirCpfDoUsuario,
  verCpfDoUsuario,
  definirCodigo,
  desbloquearCodigo,
  desligarUsuario,
  entrar,
  entrarNaEstacao,
  estenderTurno,
  ErroDeRegra,
  iniciarSegundoFator,
  listarEstacoes,
  listarUsuarios,
  NOME_DO_CARGO,
  pode,
  reiniciarSegundoFator,
  definirNovaSenha,
  revogarEstacao,
  sair,
  sairDaEstacao,
  telaDaEstacao,
  filaDaEstacao,
  confirmarTicketsRecebidos,
  tirarCargo,
  trocarCargoAtivo,
  mudarPreferencias,
  verPreferenciasDoMenu,
  mudarPreferenciasDoMenu,
  conferirSessaoDoMenu,
  numerarMesas,
  conferirPlanilha,
  exigir,
  gravarPlanilha,
  LIMITE_DE_BYTES,
  LIMITE_DE_CORRECOES,
  modeloDePlanilha,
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
  itensParaRepor,
  reposicao,
  linhasDoItem,
  sugerirLinhas,
  recebimentosPendentes,
  confirmarRecebimento,
  recusarRecebimento,
  type Ator,
} from "@erp/dominio";
import QRCode from "qrcode";
import { listarAutorizacoes, pedirAutorizacao, responderAutorizacao, verMinhaAutorizacao, verValorDaAutorizacao } from "@erp/dominio";
import { desbloquearCaixa, iniciarContagemSurpresa, resumoDoDia } from "@erp/dominio";
import { mudarPrecoNoSite, verPrecosNoSite } from "@erp/dominio";
import { anularRetiradaDoIfood, avisosNoCelularDaEquipe, ligarAvisosNoCelular, meuDia, pararAvisosNoCelular, problemaNaEntrega, registrarRetiradaDoIfood, retiradasDoIfood } from "@erp/dominio";
import { saudeDoBanco, saudePublica } from "@erp/dominio";
import { contarPotes, historicoDeConsumo, movimentosDoSabor, painelDosPotes, pedidoAFranquia, perderPotes, poteAcabou, receberPotes, salvarSabor, trocarPote } from "@erp/dominio";
import { listarOrcamentos, mudarSituacaoDoOrcamento, verOrcamento } from "@erp/dominio";
import { lancarDiaDaSorveteria, telaDoDiaDaSorveteria } from "@erp/dominio";
import { mudarChaveDoDesconto } from "@erp/dominio";
import { acompanhamentoDoTreino, marcarTarefaDoTreino, meuTreino } from "@erp/dominio";
import { descartarConferidoNoPortal, descartarNota, emissorFiscalDoAmbiente, emitirNotaDeNovo, listarNotas, pedirCancelamentoDaNota, reenviarNota, salvarConfigFiscal, salvarFiscalDoProduto, verConfigFiscal, verFiscalDoProduto, verNota, type EmissorFiscal } from "@erp/dominio";
import { acrescentarPessoasEmLote, aplicarConvenio, conveniosNoCaixa, listarConvenios, salvarConvenio, salvarPessoaDoConvenio, verConvenio } from "@erp/dominio";
import { estornarQuitacaoDaFatura, extratoDaFatura, faturasDoMes, fecharFatura, quitarFatura } from "@erp/dominio";
import { caixasAbertos, contagemSurpresa, estornarQuitacao, quitacoesDoMeuCaixa } from "@erp/dominio";
import { conferirFechamento, listarEnvelopes, listarFechamentos, recontarEnvelope, relatorioDoFechamento } from "@erp/dominio";
import { contasAReceberDosFuncionarios, extratoParaOFinanceiro, faturamentoDoPeriodo, mudarAvisoDaConta, origemDoFaturamento, verAvisoDaConta } from "@erp/dominio";
import { gerarMeuCodigoDaLoja, situacaoDoMeuCodigoDaLoja } from "@erp/dominio";
import { cadastrarTotem, gerarCodigoDoTotem, listarTotens, revogarTotem } from "@erp/dominio";
import {
  CAMINHO_DA_LEITURA_DO_QR,
  cancelarQrDoAparelho,
  gerarQrDoAparelho,
  liberarAparelhoPeloQr,
  liberarEsteAparelho,
  listarAparelhos,
  mudarPortaoDosAparelhos,
  revogarAparelho,
  situacaoDoAparelho,
  situacaoDoQrDoAparelho,
} from "@erp/dominio";
import { aplicarDescontoFuncionario, extratoDoFuncionario, meuExtrato, mudarDescontoDoFuncionario, quitarContaDoFuncionario, relatorioDeConsumo, verDescontoDoFuncionario } from "@erp/dominio";
import { aplicarDesconto, dividirConta, estornarPagamento, painelDeContas, pedirConta, quitarSemValor, receberPagamento, verConta } from "@erp/dominio";
import { identificarNaComanda, marcarParaOutraPessoa, membrosDoClubeNaMesa, pedirCortesiaNaComanda, tirarDaComanda, trocarPontosNaComanda, verClubeNaComanda } from "@erp/dominio";
import {
  AVISO_SEM_RESPOSTA_DO_BANCO,
  cancelarCobrancaPix,
  chaveDoLimite,
  conferirPixAntesDeFechar,
  gerarCobrancaPix,
  limitarRequisicoes,
  DIAS_DO_APARELHO,
  registrarAparelhoConhecido,
  pixNoCaixa,
  provedorPixDoAmbiente,
  simularPagamentoPix,
  tratarAvisoPix,
  verCobrancaPix,
  type CobrancaPix,
  type ProvedorPix,
} from "@erp/dominio";
import {
  cancelarPedidoOnlinePago,
  listarDevolucoesOnline,
  provedorCartaoDoAmbiente,
  resolverDevolucaoAMao,
  tentarDeNovoDevolucao,
  verDevolucaoOnline,
  verPedidoOnlineParaCancelar,
  type ProvedorCartao,
} from "@erp/dominio";
import { abrirCaixa, ativarTerminal, criarTerminal, fecharCaixa, lancarMovimentoDoCaixa, lerAjustesDoCaixa, salvarAjustesDoCaixa, situacaoDoCaixa } from "@erp/dominio";
import { relatorioDosTempos, filaDaTelaComGargalo, acompanharEstimativas, definirCapacidadeDoTurno, marcarPrioridade, salvarConfigDaEstimativa, verCapacidadesPorTurno, verConfigDaEstimativa, verEstimativaDoPedido, verFilaAgora } from "@erp/dominio";
import { aceitarSaida, liberarCodigo, minhasEntregas, montarSaida, passoNaEntrega, sairComASaida, tirarDoMotoboy, verExpedicao } from "@erp/dominio";
import { aPagarAosMotoboys, fecharPrestacao, previaDaPrestacao, registrarAjusteDaPrestacao, salvarRegraDoMotoboy, verPrestacoes, verRegraDoMotoboy } from "@erp/dominio";
import { decidirPagarNaEntrega, dinheiroDosClientes, liberarPagarNaEntrega, paraDecidirDoPagarNaEntrega, receberDoMotoboy, registrarFaltaDoMotoboy, suspensoesDoPagarNaEntrega } from "@erp/dominio";
import { abrirRetiradas, pedidosDosToques, revisarRetiradas, cuidarDoCelular, desfazerToque, entregarRetirada, escolherComoReceber, marcarRodadaEntregue, minhasRetiradas, pegarRetirada, enviarPeloElevador, escolherTelaDaEstacao, gerarQrDaMesa, painelDaProducao, telasDasEstacoes, tocarItens } from "@erp/dominio";
import {
  conferirOrigem,
  cookieApagado,
  cookieAparelho,
  cookieEstacao,
  cookieSessao,
  corpoJson,
  corpoJsonLimitado,
  corpoTextoLimitado,
  CORPO_GRANDE_DEMAIS,
  ipDaRequisicao,
  json,
  respostaDeErro,
  tokenDaEstacao,
  tokenDaRequisicao,
  tokenDoAparelho,
} from "./http";
import { enderecoConfiguradoDaGestao } from "./endereco-da-gestao";
import { fusivelGeral, limitarEntrada, limitarEstacao, limitarLeituraDoQr, limitarSegundoFator } from "./limites";

export type Parametros = Record<string, string>;
type Manipulador = (req: Request) => Promise<Response>;
type ManipuladorComParametros = (req: Request, p: Parametros) => Promise<Response>;

/** Permite trocar o banco nos testes (a fila do envio vai junto: o mesmo banco, até `usarBancoDoEnvio`). */
let obterBanco: () => Banco = banco;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
  obterBancoDoEnvio = fn;
}
/**
 * A fila própria do envio (plano G3, PR 2; decisão 0027): poucas conexões, só para a transação do envio da comanda, que
 * trava o estoque. Na disputa pelo mesmo item, quem espera a trava ocupa só esta fila; as outras rotas seguem na geral.
 */
let obterBancoDoEnvio: () => Banco = bancoDoEnvio;
export function usarBancoDoEnvio(fn: () => Banco) {
  obterBancoDoEnvio = fn;
}

const ator = (req: Request) => atorDaSessao(obterBanco(), tokenDaRequisicao(req), ipDaRequisicao(req));

async function protegido(req: Request, fn: () => Promise<Response>): Promise<Response> {
  try {
    if (req.method !== "GET") conferirOrigem(req);
    // Fusível largo por endereço em todas as rotas (Portão 3, A1), antes de qualquer trabalho.
    // Quem entrou conta pela sessão, estação ou aparelho; só quem não entrou conta pelo endereço (revisão do PR 467, ALTO).
    await fusivelGeral(obterBanco(), ipDaRequisicao(req), { sessao: tokenDaRequisicao(req), estacao: tokenDaEstacao(req), aparelho: tokenDoAparelho(req) });
    return await fn();
  } catch (e) {
    return respostaDeErro(e);
  }
}

const seguro =
  (fn: Manipulador) =>
  (req: Request): Promise<Response> =>
    protegido(req, () => fn(req));

/** Rotas com parâmetro no caminho (ex.: /api/usuarios/[id]/...). */
const seguroComId =
  (fn: ManipuladorComParametros) =>
  (req: Request, p: Parametros): Promise<Response> =>
    protegido(req, () => fn(req, p));

function idDe(p: Parametros): number {
  const n = Number(p.id);
  if (!Number.isSafeInteger(n) || n <= 0) throw new ErroDeRegra("dados_invalidos", "Identificador inválido.");
  return n;
}

/** Id que vem no endereço (?id=). Ausente ou torto vira -1, que o domínio recusa depois de conferir quem pede. */
function idDaUrl(req: Request, nome: string): number {
  const v = new URL(req.url).searchParams.get(nome) ?? "";
  return /^[0-9]{1,10}$/.test(v) ? Number(v) : -1;
}

/** Consulta que também grava (ou conta num limite): só vale vinda do próprio aplicativo, nunca aberta por outro site. */
function recusarOutroSite(req: Request): void {
  if (req.headers.get("sec-fetch-site") === "cross-site") throw new ErroDeRegra("sem_permissao", "Origem não permitida.");
}

/** Uma foto guardada pelo sistema: só imagem, sem o navegador adivinhar o tipo nem executar nada. */
function respostaDeFoto(conteudo: Uint8Array, tipo: string, guardar: { "cache-control": string; etag?: string }): Response {
  return new Response(new Uint8Array(conteudo), {
    status: 200,
    headers: {
      "content-type": tipo,
      "content-length": String(conteudo.length),
      ...guardar,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": "inline",
    },
  });
}
/** Foto que nunca muda (trocar cria outra): fica guardada no aparelho da pessoa, nunca em cache compartilhado. */
const fotoQueNaoMuda = (marca: string) => ({ "cache-control": "private, max-age=31536000, immutable", etag: `"${marca}"` });

/** O que a tela precisa saber de quem entrou (nunca hash nem segredo). */
function resumo(a: Ator) {
  return {
    id: a.usuarioId,
    nome: a.nome,
    login: a.login,
    // Matrícula (decisão 0063): identifica, não autoriza.
    matricula: a.matricula ?? null,
    cargos: a.cargos.map((c) => ({ codigo: c, nome: NOME_DO_CARGO[c as keyof typeof NOME_DO_CARGO] ?? c })),
    cargoAtivo: a.cargoAtivo,
    segundoFator: a.segundoFator,
    segundoFatorConfigurado: a.segundoFatorConfigurado,
    // Só para montar o menu. O servidor confere de novo em cada ação.
    acoes: a.segundoFator === "pendente" ? [] : ACOES.filter((x) => pode(a.cargoAtivo, x)),
  };
}

// ---------- sessão ----------

/**
 * Liga o aparelho à pessoa e grava (ou renova) o cookie. Acima do teto de aparelhos novos por dia (revisão do PR 467, 3ª
 * rodada), nada é gravado: a entrada funciona, e o cookie que veio (se veio) continua como estava.
 */
async function gravarAparelho(resposta: Response, db: Banco, usuarioId: number, aparelhoVindo: string | null): Promise<void> {
  const token = await registrarAparelhoConhecido(db, usuarioId, aparelhoVindo);
  if (token) resposta.headers.append("set-cookie", cookieAparelho(token, DIAS_DO_APARELHO));
}

/** Corpo da entrada: login (100), senha (200) e, na troca da provisória, a senha nova (200), com folga para acentos. */
export const CORPO_DA_ENTRADA_BYTES = 4 * 1024;
/**
 * Entrar (a porta pública da gestão; Portão 3, A1 e A2): o limite por endereço (ou por aparelho conhecido) é contado ANTES
 * de ler o corpo e de conferir a senha; o corpo tem teto pequeno. A entrada COMPLETA (sem segundo fator pendente) liga o
 * aparelho à pessoa e grava (ou renova) o cookie do aparelho conhecido: nele, um estranho de fora não tranca a pessoa. Com
 * segundo fator, o cookie só sai depois do código certo (revisão do PR 467, MÉDIO 2).
 */
export const entrarNaSessao = seguro(async (req) => {
  const db = obterBanco();
  const ip = ipDaRequisicao(req);
  const aparelho = tokenDoAparelho(req);
  await limitarEntrada(db, ip, aparelho);
  const r = await entrar(db, await corpoJson(req, CORPO_DA_ENTRADA_BYTES), { ip, agente: req.headers.get("user-agent"), aparelho, portaPublica: true });
  const resposta = json(resumo(r.ator), 200);
  resposta.headers.append("set-cookie", cookieSessao(r.token, r.expiraEm));
  if (r.ator.segundoFator !== "pendente") await gravarAparelho(resposta, db, r.ator.usuarioId, aparelho);
  return resposta;
});

export const sairDaSessao = seguro(async (req) => {
  const a = await ator(req);
  if (a) await sair(obterBanco(), a);
  return json({ ok: true }, 200, { "set-cookie": cookieApagado() });
});

export const quemSouEu = seguro(async (req) => {
  const a = await ator(req);
  if (!a) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  return json(resumo(a));
});

/** A pessoa muda o próprio tema ou letra (decisão 0030). Qualquer cargo; só precisa estar dentro. */
export const mudarMinhasPreferencias = seguro(async (req) => json(await mudarPreferencias(obterBanco(), await ator(req), await corpoJson(req))));
/**
 * Menu da pessoa (decisão 0042): favoritos, escondidos e visitados por último. Qualquer cargo; só as
 * próprias (o servidor usa o usuário da sessão; o corpo nunca diz de quem é).
 */
export const verMeuMenu = seguro(async (req) => json(await verPreferenciasDoMenu(obterBanco(), await ator(req))));
export const mudarMeuMenu = seguro(async (req) => {
  // Confere quem está dentro antes de ler o corpo; o corpo é pequeno (uma mudança por vez).
  const a = await ator(req);
  conferirSessaoDoMenu(a);
  return json(await mudarPreferenciasDoMenu(obterBanco(), a, await corpoJsonLimitado(req, 2 * 1024, "Escolha um item do menu para marcar, esconder ou abrir.")));
});
/** Supervisor e acima escolhem o número das mesas (25/11/2026). Corpo: { numeros: { codigo: número } }. */
export const gravarNumerosDasMesas = seguro(async (req) => json(await numerarMesas(obterBanco(), await ator(req), await corpoJson(req))));
export const trocarCargo = seguro(async (req) => json(resumo(await trocarCargoAtivo(obterBanco(), await ator(req), await corpoJson(req)))));

// ---------- ambiente de treino (E24, decisão 0050): só existe no servidor de treino ----------
/** O roteiro do cargo ativo, com o que a pessoa já marcou. */
export const verMeuTreino = seguro(async (req) => json(await meuTreino(obterBanco(), await ator(req))));
/** Marca ou desmarca uma tarefa do roteiro. Corpo: { tarefa, feita }. Cada toque é uma linha nova (RC-17). */
export const marcarMeuTreino = seguro(async (req) => {
  const a = await ator(req);
  return json(await marcarTarefaDoTreino(obterBanco(), a, await corpoJsonLimitado(req, 512, "Escolha uma tarefa do seu roteiro.")));
});
/** Quem já fez o roteiro de cada cargo (usuarios.ver). */
export const verAcompanhamentoDoTreino = seguro(async (req) => json(await acompanhamentoDoTreino(obterBanco(), await ator(req))));

export const meuCodigo = seguro(async (req) => {
  const a = await ator(req);
  if (!a) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  await definirCodigo(obterBanco(), a, a.usuarioId, await corpoJson(req));
  return json({ ok: true });
});

// ---------- segundo fator ----------

export const novoSegundoFator = seguro(async (req) => {
  const r = await iniciarSegundoFator(obterBanco(), await ator(req));
  const qr = await QRCode.toString(r.uri, { type: "svg", margin: 1, width: 220 });
  return json({ segredo: r.segredo, qrSvg: qr });
});

/**
 * O código do segundo fator: limite por PESSOA (a sessão já passou da senha certa; sem sessão, por endereço) antes de tudo;
 * o domínio ainda conta os erros por pessoa. Corpo pequeno (6 números). O código certo conclui a entrada: o aparelho fica
 * conhecido para a pessoa (revisão do PR 467, MÉDIO 2).
 */
export const confirmarSegundo = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await limitarSegundoFator(db, ipDaRequisicao(req), a?.usuarioId ?? null);
  const ok = await confirmarSegundoFator(db, a, await corpoJson(req, 1024));
  const resposta = json(resumo(ok));
  await gravarAparelho(resposta, db, ok.usuarioId, tokenDoAparelho(req));
  return resposta;
});

// ---------- funcionários ----------

export const verUsuarios = seguro(async (req) => json(await listarUsuarios(obterBanco(), await ator(req))));

export const novoUsuario = seguro(async (req) => {
  const db = obterBanco();
  return json(await criarUsuario(db, await ator(req), await corpoJson(req)), 201);
});

export const darCargoAoUsuario = seguroComId(async (req, p) => {
  await darCargo(obterBanco(), await ator(req), idDe(p), await corpoJson(req));
  return json({ ok: true });
});

export const tirarCargoDoUsuario = seguroComId(async (req, p) => {
  await tirarCargo(obterBanco(), await ator(req), idDe(p), await corpoJson(req));
  return json({ ok: true });
});

export const desligar = seguroComId(async (req, p) => {
  await desligarUsuario(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/** A chave "Desconto de funcionário" da pessoa (decisão 0062): só sócios e administrador (funcionarios.desconto). */
export const descontoDoUsuario = seguroComId(async (req, p) => json(await mudarChaveDoDesconto(obterBanco(), await ator(req), idDe(p), await corpoJson(req))));

export const codigoDoUsuario = seguroComId(async (req, p) => {
  await definirCodigo(obterBanco(), await ator(req), idDe(p), await corpoJson(req));
  return json({ ok: true });
});

/**
 * CPF da pessoa (decisão 0063). "Mostrar CPF" (/cpf/ver) mostra inteiro para conferir e grava na auditoria que foi visto:
 * por gravar, é POST (com a conferência de origem de toda rota que não é GET; o cookie Lax iria num GET vindo de outro
 * site). POST em /cpf informa ou corrige. Só quem cadastra funcionários e alcança a pessoa (cargos e unidade); o próprio
 * CPF, pela mesma regra (o administrador e os sócios veem e corrigem o deles; o gerente não, porque não dá o cargo dele).
 */
export const verCpfDoFuncionario = seguroComId(async (req, p) => {
  // Só POST: assim a conferência de origem (protegido) sempre roda antes de gravar a auditoria.
  if (req.method !== "POST") throw new ErroDeRegra("dados_invalidos", "Use o botão Mostrar CPF.");
  return json(await verCpfDoUsuario(obterBanco(), await ator(req), idDe(p)));
});
export const definirCpfDoFuncionario = seguroComId(async (req, p) => json(await definirCpfDoUsuario(obterBanco(), await ator(req), idDe(p), await corpoJson(req))));

export const desbloquearCodigoDoUsuario = seguroComId(async (req, p) => {
  await desbloquearCodigo(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

export const reiniciarSegundoFatorDoUsuario = seguroComId(async (req, p) => {
  await reiniciarSegundoFator(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/**
 * "Definir nova senha" de outra pessoa (decisão 0011, 19/12/2026): a senha provisória vai só nesta resposta (sem cache),
 * uma vez. O domínio confere a ação (`usuarios.nova_senha`), o alcance, as travas e avisa os sócios investidores.
 */
export const definirNovaSenhaDoUsuario = seguroComId(async (req, p) => json(await definirNovaSenha(obterBanco(), await ator(req), idDe(p))));

// ---------- auditoria e avisos ----------

export const verAuditoria = seguro(async (req) => {
  const filtros = Object.fromEntries(new URL(req.url).searchParams);
  return json(await consultarAuditoria(obterBanco(), await ator(req), filtros));
});

// A consulta também entrega os avisos novos (grava "recebeu"): só vale vinda do próprio aplicativo.
export const verAvisos = seguro(async (req) => {
  recusarOutroSite(req);
  const filtro = Object.fromEntries(new URL(req.url).searchParams);
  return json(await caixaDeAvisos(obterBanco(), await ator(req), filtro));
});

export const marcarAvisosVistos = seguro(async (req) => json({ marcados: await marcarVistos(obterBanco(), await ator(req), await corpoJson(req)) }));

export const resolverUmAviso = seguroComId(async (req, p) => {
  await resolverAviso(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/**
 * Central de alertas (decisão 0042, parte 3): os cartões da pessoa no cargo ativo, cada um só com a tela que o
 * cargo abre. Também entrega os avisos novos (grava "recebeu"): só vale vinda do próprio aplicativo.
 */
export const verCentralDeAlertas = seguro(async (req) => {
  recusarOutroSite(req);
  // ?antesDe=<id>: "Ver mais antigos" (os 100 avisos anteriores).
  return json(await centralDeAlertas(obterBanco(), await ator(req), Object.fromEntries(new URL(req.url).searchParams)));
});

/**
 * "Dar ciência" num alerta de dinheiro sem ação no sistema: só com caixa.conferir (conferido no domínio antes de
 * ler o corpo), com justificativa de 10 a 500 letras. Fica na auditoria.
 */
export const darCienciaNoAviso = seguroComId(async (req, p) => {
  // O domínio confere a permissão (e registra a recusa uma vez) antes de ler o corpo.
  await darCiencia(obterBanco(), await ator(req), idDe(p), () => corpoJsonLimitado(req, 4 * 1024, "Justificativa longa demais."));
  return json({ ok: true });
});

/** "Desfazer" logo depois de resolver: só o aviso simples da própria pessoa, até 10 minutos depois. */
export const desfazerUmAviso = seguroComId(async (req, p) => {
  await desfazerResolucao(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

/** Busca geral (Ctrl+K): ?q=termo. Cada grupo de resultado com a permissão dele, no domínio. */
export const buscarGeral = seguro(async (req) => {
  // Conta no limite de buscas por minuto: só vale vinda do próprio aplicativo.
  recusarOutroSite(req);
  const q = new URL(req.url).searchParams.get("q");
  return json(await buscarNaGestao(obterBanco(), await ator(req), { q: q ?? "" }));
});

export const verMeuTurno = seguro(async (req) => json(await situacaoDoTurno(obterBanco(), await ator(req))));

export const continuarMeuTurno = seguro(async (req) => {
  const r = await continuarNoTurno(obterBanco(), await ator(req), await corpoJson(req), { ip: ipDaRequisicao(req), agente: req.headers.get("user-agent") });
  return json(await situacaoDoTurno(obterBanco(), r.ator), 200, { "set-cookie": cookieSessao(r.token, r.expiraEm) });
});

export const verTurnosDaUnidade = seguro(async (req) => json(await verTurnos(obterBanco(), await ator(req))));

export const mudarMargem = seguro(async (req) => json(await mudarMargemDeTroca(obterBanco(), await ator(req), await corpoJson(req))));

export const verComunicados = seguro(async (req) => json(await listarComunicados(obterBanco(), await ator(req))));

export const novoComunicado = seguro(async (req) => json(await enviarComunicado(obterBanco(), await ator(req), await corpoJson(req)), 201));

// ---------- estações (gestor) ----------

export const verEstacoes = seguro(async (req) => json(await listarEstacoes(obterBanco(), await ator(req))));

/** Cadastra ESTE aparelho como estação: o token vai só no cookie dele. */
export const cadastrarEsteAparelho = seguro(async (req) => {
  const db = obterBanco();
  const gestor = await ator(req);
  const r = await cadastrarEstacao(db, gestor, await corpoJson(req));
  // O tablet fica na cozinha: a sessão do gestor nele é encerrada na mesma hora.
  if (gestor) await sair(db, gestor);
  const resposta = json({ id: r.id, nome: r.nome }, 201);
  resposta.headers.append("set-cookie", cookieEstacao(r.token));
  resposta.headers.append("set-cookie", cookieApagado());
  return resposta;
});

export const revogar = seguroComId(async (req, p) => {
  await revogarEstacao(obterBanco(), await ator(req), idDe(p));
  return json({ ok: true });
});

// ---------- totens de autoatendimento (gestor; decisão 0066, PR T1a) ----------
// O código de pareamento vai só na resposta de quem gerou (sem cache). O pareamento em si é do app do totem (PR T3a).

export const verTotens = seguro(async (req) => json(await listarTotens(obterBanco(), await ator(req))));

export const novoTotem = seguro(async (req) => json(await cadastrarTotem(obterBanco(), await ator(req), await corpoJsonLimitado(req, 512, "Dados inválidos.")), 201));

/** Corpo pequeno e opcional (os botões mandam `{}`); o domínio recusa qualquer campo. */
const corpoPequeno = async (req: Request) => (req.body ? corpoJsonLimitado(req, 256, "Dados inválidos.") : {});

export const novoCodigoDoTotem = seguroComId(async (req, p) => json(await gerarCodigoDoTotem(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

export const revogarOTotem = seguroComId(async (req, p) => json(await revogarTotem(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

// ---------- aparelho liberado pelo QR do sócio (decisão 0075; migração 0152) ----------
// O código do QR vai só na resposta de quem gerou (sem cache). A leitura é pública (o aparelho novo ainda não entrou): limite
// por minuto antes de tudo, corpo pequeno, a mesma recusa para todo erro, e a resposta só com o nome e o cookie novo.

/**
 * O endereço da gestão que o QR abre: o configurado no servidor (ENDERECO_DA_GESTAO, no compose da homologação e do treino;
 * revisão do PR 574, L8) ou, sem ele (desenvolvimento), o que o navegador de quem gerou pediu.
 */
function enderecoDaGestao(req: Request): string {
  // Torto: erro (a gestão nem sobe assim; instrumentation.ts). Sem a variável: o Host pedido.
  const fixo = enderecoConfiguradoDaGestao();
  if (fixo) return fixo;
  const url = new URL(req.url);
  const host = req.headers.get("host") || url.host;
  return `${process.env.NODE_ENV === "production" ? "https:" : url.protocol}//${host}`;
}

/** A tela de entrada pergunta: este aparelho está liberado, e "Exigir aparelho liberado" está ligado? Sem sessão. */
export const verSituacaoDoAparelho = seguro(async (req) => json(await situacaoDoAparelho(obterBanco(), tokenDoAparelho(req), (await ator(req)) !== null)));

/** O aparelho novo lê o QR (ou digita o código). Pública: o limite por minuto vem antes de ler o corpo. */
export const lerQrDoAparelho = seguro(async (req) => {
  const db = obterBanco();
  const ip = ipDaRequisicao(req);
  await limitarLeituraDoQr(db, ip);
  const r = await liberarAparelhoPeloQr(db, await corpoJsonLimitado(req, 512, "Leia o QR ou digite o código."), { ip, agente: req.headers.get("user-agent"), aparelho: tokenDoAparelho(req) });
  const resposta = json({ liberado: true, nome: r.nome, jaEstava: r.jaEstava });
  resposta.headers.append("set-cookie", cookieAparelho(r.token, DIAS_DO_APARELHO));
  return resposta;
});

/** "Liberar este aparelho" (só em preparação; aparelhos.liberar). */
export const liberarOEsteAparelho = seguro(async (req) => {
  const a = await ator(req);
  const r = await liberarEsteAparelho(obterBanco(), a, await corpoJsonLimitado(req, 512, "Dados inválidos."), { aparelho: tokenDoAparelho(req), agente: req.headers.get("user-agent") });
  const resposta = json({ liberado: true, nome: r.nome, id: r.aparelhoId });
  resposta.headers.append("set-cookie", cookieAparelho(r.token, DIAS_DO_APARELHO));
  return resposta;
});

/** Configurações, Aparelhos: a lista e o portão (aparelhos.gerenciar). */
export const verAparelhos = seguro(async (req) => json(await listarAparelhos(obterBanco(), await ator(req), { aparelho: tokenDoAparelho(req) })));

/** Gera o QR de liberação (aparelhos.liberar): o código, o desenho do QR e o endereço que ele abre. */
export const novoQrDeAparelho = seguro(async (req) => {
  const qr = await gerarQrDoAparelho(obterBanco(), await ator(req), await corpoJsonLimitado(req, 512, "Dados inválidos."));
  const endereco = `${enderecoDaGestao(req)}${CAMINHO_DA_LEITURA_DO_QR}#${qr.codigoNaTela}`;
  const qrSvg = await QRCode.toString(endereco, { type: "svg", margin: 1, width: 260, errorCorrectionLevel: "M" });
  return json({ ...qr, endereco, qrSvg }, 201);
});

/** A gaveta pergunta se o QR já foi lido (aparelhos.liberar; só o QR da própria pessoa). */
export const verOQrDeAparelho = seguroComId(async (req, p) => json(await situacaoDoQrDoAparelho(obterBanco(), await ator(req), idDe(p))));

export const cancelarOQrDeAparelho = seguroComId(async (req, p) => json(await cancelarQrDoAparelho(obterBanco(), await ator(req), idDe(p), await corpoPequeno(req))));

export const revogarOAparelho = seguroComId(async (req, p) =>
  json(await revogarAparelho(obterBanco(), await ator(req), idDe(p), await corpoJsonLimitado(req, 1024, "Dados inválidos."), { aparelho: tokenDoAparelho(req) })),
);

export const mudarOPortaoDosAparelhos = seguro(async (req) =>
  json(await mudarPortaoDosAparelhos(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), { aparelho: tokenDoAparelho(req) })),
);

// ---------- tablet da estação (cookie da estação) ----------

export const telaEstacao = seguro(async (req) => {
  const tela = await telaDaEstacao(obterBanco(), tokenDaEstacao(req));
  const a = await atorDaEstacao(obterBanco(), tokenDaEstacao(req));
  // Só o que o tablet usa: se a pessoa ativa opera ESTA tela (na da cafeteria, producao.cafeteria; nas outras,
  // producao.operar; decisão 0064). A lista de permissões do cargo não vai ao aparelho. Serve só para mostrar os botões:
  // cada toque confere de novo no servidor.
  const podeOperar = !!a && pode(a.cargoAtivo, tela.cafeteria ? "producao.cafeteria" : "producao.operar");
  return json({ ...tela, podeOperar });
});

/** Entrar, ativar e sair na estação: limite por estação (ou, sem ela, por endereço) antes de tudo; corpo pequeno. */
const CORPO_DA_ESTACAO_BYTES = 1024;
export const entrarEstacao = seguro(async (req) => {
  const db = obterBanco();
  await limitarEstacao(db, ipDaRequisicao(req), tokenDaEstacao(req));
  await entrarNaEstacao(db, tokenDaEstacao(req), await corpoJson(req, CORPO_DA_ESTACAO_BYTES));
  return json({ ok: true });
});

export const ativarEstacao = seguro(async (req) => {
  const db = obterBanco();
  await limitarEstacao(db, ipDaRequisicao(req), tokenDaEstacao(req));
  await ativarNaEstacao(db, tokenDaEstacao(req), await corpoJson(req, CORPO_DA_ESTACAO_BYTES));
  return json({ ok: true });
});

export const estenderTurnoEstacao = seguro(async (req) => json({ fimEm: await estenderTurno(obterBanco(), tokenDaEstacao(req)) }));

/** Tickets que esta tela ainda não confirmou (ao abrir e ao voltar a conectar). E11 parte 2. */
export const filaEstacao = seguro(async (req) => json({ tickets: await filaDaEstacao(obterBanco(), tokenDaEstacao(req)) }));

/** A tela confirma que recebeu ("entregue ao terminal"); confirmar de novo não muda nada. */
export const ticketsRecebidosEstacao = seguro(async (req) =>
  json(await confirmarTicketsRecebidos(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 8 * 1024, "Lista de tickets inválida."))),
);

// ---------- telas da produção (E14, decisão 0035) ----------

/** O que este tablet mostra: cartões, situação de cada item e o relógio do servidor. */
export const producaoDaEstacao = seguro(async (req) => json(await filaDaTelaComGargalo(obterBanco(), tokenDaEstacao(req))));
/** Fila, Iniciar ou Pronto (um item ou "tudo pronto"), em nome de quem está ativo no tablet. */
export const tocarNaProducao = seguro(async (req) => {
  const r = await tocarItens(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 8 * 1024, "Itens inválidos."), { ip: ipDaRequisicao(req) });
  // Ficou pronto: o aviso ao atendente sai na hora, só deste pedido (o worker também confere a cada segundo).
  if (r.mudados.length) await avisarRetiradasSemFalhar({ ticketItemIds: r.mudados });
  return json(r);
});
/** Elevador: Enviar o que está pronto do pedido. */
export const enviarNoElevador = seguro(async (req) => {
  const r = await enviarPeloElevador(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 1024, "Pedido inválido."), { ip: ipDaRequisicao(req) });
  if (r.enviados.length) await avisarRetiradasSemFalhar({ ticketItemIds: r.enviados });
  return json(r);
});

/**
 * O toque já foi gravado; se o aviso falhar aqui, fica registrado no log e o worker confere no próximo
 * segundo. Desfazer revisa os avisos (o que deixou de estar pronto sai da faixa) antes de abrir.
 */
async function avisarRetiradasSemFalhar(de: { ticketItemIds?: number[]; eventoIds?: number[] }) {
  try {
    const db = obterBanco();
    const pedidoIds = await pedidosDosToques(db, de);
    if (!pedidoIds.length) return;
    if (de.eventoIds?.length) await revisarRetiradas(db, { pedidoIds });
    await abrirRetiradas(db, { pedidoIds });
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "aviso de retirada depois do toque", detalhe: (e as Error)?.message }));
  }
}

// ---------- aviso ao atendente, Peguei e Entregue (E15, decisão 0036) ----------

export const comoReceber = seguro(async (req) => json(await escolherComoReceber(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Escolha inválida."))));
export const verRetiradas = seguro(async (req) => json(await minhasRetiradas(obterBanco(), await ator(req))));
export const pegueiRetirada = seguro(async (req) => json(await pegarRetirada(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Aviso inválido."))));
export const entregueRetirada = seguro(async (req) => json(await entregarRetirada(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Aviso inválido."))));
export const rodadaEntregue = seguro(async (req) => json(await marcarRodadaEntregue(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Pedido inválido."))));
// ---------- entregas: a expedição no caixa, o aplicativo do motoboy e o código (E29 partes 1 e 2, decisão 0073) ----------

export const verAExpedicao = seguro(async (req) => json(await verExpedicao(obterBanco(), await ator(req))));
export const montarSaidaDaExpedicao = seguro(async (req) => json(await montarSaida(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Saída inválida."))));
export const tirarDaSaida = seguro(async (req) => json(await tirarDoMotoboy(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Entrega inválida."))));
// O caixa libera o código da entrega na rua (E29 parte 2): mais 3 tentativas ou entregar sem o código, com o motivo.
export const liberarCodigoDaEntrega = seguro(async (req) => json(await liberarCodigo(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Liberação inválida."))));
export const verMinhasEntregas = seguro(async (req) => json(await minhasEntregas(obterBanco(), await ator(req))));
export const aceitarMinhaSaida = seguro(async (req) => json(await aceitarSaida(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Saída inválida."))));
export const sairComMinhaSaida = seguro(async (req) => json(await sairComASaida(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Saída inválida."))));
export const passoDaEntrega = seguro(async (req) => json(await passoNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Entrega inválida."))));
// E29 parte 4 (decisão 0073): o "Problema na entrega", o "Meu dia" e o aviso no celular do motoboy; a retirada do iFood no caixa.
export const problemaDaEntrega = seguro(async (req) => json(await problemaNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Aviso inválido."))));
export const verMeuDia = seguro(async (req) => json(await meuDia(obterBanco(), await ator(req))));
export const verAvisosNoCelular = seguro(async (req) => json(await avisosNoCelularDaEquipe(obterBanco(), await ator(req))));
export const conferirAvisosNoCelular = seguro(async (req) => {
  const corpo = (await corpoJsonLimitado(req, 2048, "Aparelho inválido.")) as { endpoint?: unknown } | null;
  return json(await avisosNoCelularDaEquipe(obterBanco(), await ator(req), corpo?.endpoint));
});
export const ligarAvisosNoCelularDaEquipe = seguro(async (req) => json(await ligarAvisosNoCelular(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Aparelho inválido."))));
export const pararAvisosNoCelularDaEquipe = seguro(async (req) => json(await pararAvisosNoCelular(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Aparelho inválido."))));
export const verRetiradasDoIfood = seguro(async (req) => json(await retiradasDoIfood(obterBanco(), await ator(req))));
export const registrarRetiradaIfood = seguro(async (req) => json(await registrarRetiradaDoIfood(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Registro inválido."))));
export const anularRetiradaIfood = seguro(async (req) => json(await anularRetiradaDoIfood(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Registro inválido."))));

// ---------- prestação de contas do motoboy e a regra de quanto ele recebe (E29 parte 3, decisão 0073) ----------

export const verAPrestacao = seguro(async (req) => json(await verPrestacoes(obterBanco(), await ator(req))));
export const previaDaPrestacaoDeContas = seguro(async (req) => json(await previaDaPrestacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Prestação inválida."))));
export const fecharAPrestacao = seguro(async (req) => json(await fecharPrestacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8 * 1024, "Prestação inválida."))));
// Pagar na entrega (E29 parte 5, decisão 0073): o dinheiro dos clientes com os motoboys, o Pago do caixa e a falta.
export const verDinheiroDosClientes = seguro(async (req) => json(await dinheiroDosClientes(obterBanco(), await ator(req))));
export const receberDoMotoboyEMarcarPago = seguro(async (req) => json(await receberDoMotoboy(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Recebimento inválido."))));
export const registrarFaltaNoRecebimento = seguro(async (req) => json(await registrarFaltaDoMotoboy(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Falta inválida."))));
export const verARegraDoMotoboy = seguro(async (req) => json(await verRegraDoMotoboy(obterBanco(), await ator(req))));
export const salvarARegraDoMotoboy = seguro(async (req) => json(await salvarRegraDoMotoboy(obterBanco(), await ator(req), await corpoJsonLimitado(req, 16 * 1024, "Regra inválida."))));

/** Desfazer o último toque (mesmo tablet, até 30 s). */
export const desfazerNaProducao = seguro(async (req) => {
  const r = await desfazerToque(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 1024, "Toque inválido."), { ip: ipDaRequisicao(req) });
  // Desfez um Pronto ou um Enviar: o aviso ao atendente sai da faixa na hora.
  await avisarRetiradasSemFalhar({ eventoIds: [r.desfeito] });
  return json(r);
});

export const sairEstacao = seguro(async (req) => {
  const db = obterBanco();
  await limitarEstacao(db, ipDaRequisicao(req), tokenDaEstacao(req));
  await sairDaEstacao(db, tokenDaEstacao(req), await corpoJson(req, CORPO_DA_ESTACAO_BYTES));
  return json({ ok: true });
});

/**
 * Saúde (pública: a implantação, o Caddy e quem estiver de fora podem chamar). Para todos: só "ok" (este aplicativo e o
 * banco respondem) e a versão no ar (a implantação confere que é o commit que acabou de implantar, ERP_VERSAO).
 * Só para quem entrou (sessão confirmada): worker ("ok" | "parado" | "sem_sinal") e outbox ("ok" | "atrasada"), em
 * palavras (E22, decisão 0049). O vigia do servidor não passa por aqui: lê o banco direto. A conta é guardada por 5 s
 * e cada endereço pode pedir 60 vezes por minuto (chamada interna, sem endereço do proxy: 600).
 */
const SAUDE_GUARDADA_MS = 5_000;
export const SAUDE_POR_MINUTO = 60;
const SAUDE_POR_MINUTO_INTERNA = 600;
let saudeGuardada: { em: number; operacao: { worker: string; outbox: string } } | null = null;
const pedidosDaSaude = new Map<string, { minuto: number; n: number }>();
function saudeDentroDoLimite(req: Request): boolean {
  const ip = ipDaRequisicao(req);
  const minuto = Math.floor(Date.now() / 60_000);
  const chave = ip ?? "interno";
  const c = pedidosDaSaude.get(chave);
  if (!c || c.minuto !== minuto) {
    if (pedidosDaSaude.size > 10_000) pedidosDaSaude.clear();
    pedidosDaSaude.set(chave, { minuto, n: 1 });
    return true;
  }
  return ++c.n <= (ip ? SAUDE_POR_MINUTO : SAUDE_POR_MINUTO_INTERNA);
}
/** Só para os testes: esquece a conta guardada e os contadores. */
export function esquecerSaudeGuardada() {
  saudeGuardada = null;
  pedidosDaSaude.clear();
}
export const saude = async (req: Request): Promise<Response> => {
  if (!saudeDentroDoLimite(req)) return json({ erro: "muitas_requisicoes" }, 429);
  return protegido(req, async () => {
    const db = obterBanco();
    if (!saudeGuardada || Date.now() - saudeGuardada.em > SAUDE_GUARDADA_MS) {
      await sql`SELECT 1`.execute(db);
      const operacao = await saudeDoBanco(db)
        .then((s) => saudePublica(s))
        .catch(() => ({ worker: "desconhecido", outbox: "desconhecido" }));
      saudeGuardada = { em: Date.now(), operacao };
    }
    const versao = process.env.ERP_VERSAO;
    const corpo = { ok: true, versao: versao && /^[0-9a-f]{40}$/.test(versao) ? versao : "desenvolvimento" };
    const quem = await ator(req).catch(() => null);
    return json(quem && quem.segundoFator !== "pendente" ? { ...corpo, ...saudeGuardada.operacao } : corpo);
  });
};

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

// Clube E-MOTION (RC-21, decisão 0024): só as regras; nada de dado de cliente.
export const verPainelDoClube = seguro(async (req) => json(await verClube(obterBanco(), await ator(req))));
export const gravarRegrasDoClube = seguro(async (req) => json(await salvarRegrasDoClube(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarPremioDoClube = seguro(async (req) => json(await salvarPremio(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarPresenteDoClube = seguro(async (req) => json(await salvarPresente(obterBanco(), await ator(req), await corpoJson(req))));
export const gravarCampanhaDoClube = seguro(async (req) => json(await agendarCampanha(obterBanco(), await ator(req), await corpoJson(req))));
export const cancelarCampanhaDoClube = seguro(async (req) => json(await cancelarCampanha(obterBanco(), await ator(req), await corpoJson(req))));
// A troca das regras agendada para depois (decisão 0072, parte 2): cancelar antes de valer.
export const cancelarTrocaDoClube = seguro(async (req) => json(await cancelarTrocaAgendada(obterBanco(), await ator(req), await corpoJson(req))));
// O valor de referência do ponto (decisão 0072, parte 4, H14): só para a gestão (sugestão de preço dos prêmios).
export const gravarReferenciaDoPonto = seguro(async (req) => json(await salvarReferenciaDoPonto(obterBanco(), await ator(req), await corpoJson(req))));
// O presente de desconto em produto (decisão 0072, parte 6a; clube.gerenciar): criar e encerrar. A lista vem no painel.
export const criarPresenteDeDescontoDoClube = seguro(async (req) => json(await criarPresenteDeDesconto(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const encerrarPresenteDeDescontoDoClube = seguro(async (req) =>
  json(await encerrarPresenteDeDesconto(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))),
);
// As campanhas por notificação (decisão 0072, parte 6b; clube.enviar_campanhas: sócios e programador): a chave geral, a
// prévia (só números) e o "Enviar agora". Mandar mensagem a clientes é decisão dos sócios: nada sai sem este toque.
export const mudarChaveDasCampanhas = seguro(async (req) => json(await mudarChaveDoClube(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verPreviaDaCampanha = seguro(async (req) => json(await previaDaCampanha(obterBanco(), await ator(req), await corpoJsonLimitado(req, 256, "Campanha não encontrada."))));
export const enviarCampanhaDoClube = seguro(async (req) => json(await enviarCampanha(obterBanco(), await ator(req), await corpoJsonLimitado(req, 256, "Campanha não encontrada."))));
// Entradas no Clube para conferir (decisão 0072, H44): a lista e liberar ou recusar (clube.conferir_entradas).
export const verEntradasDoClube = seguro(async (req) => json(await entradasDoClube(obterBanco(), await ator(req))));
export const liberarEntradaNoClube = seguro(async (req) => json(await liberarEntradaDoClube(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const recusarEntradaNoClube = seguro(async (req) => json(await recusarEntradaDoClube(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// Alterações do Clube para conferir (decisão 0072, 24/12/2026; migração 0098): a lista, "Está certo" e "Tirar do Clube"
// (a mesma permissão clube.conferir_entradas).
export const verAlteracoesDoClube = seguro(async (req) => json(await alteracoesDoClube(obterBanco(), await ator(req))));
export const marcarAlteracaoDoClubeCerta = seguro(async (req) => json(await marcarAlteracaoCerta(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const tirarDoClubePorAlteracao = seguro(async (req) => json(await tirarDoClubePelaAlteracao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// A aba dos sócios (decisão 0072, parte 7; clube.ver_membros: sócios e programador): a lista dos membros e a ficha de cada
// um. Só consulta; o domínio registra cada abertura na auditoria. A ficha por POST (o número da conta vai no corpo).
export const verMembrosDoClube = seguro(async (req) => json(await listaDeMembrosDoClube(obterBanco(), await ator(req))));
export const verFichaDoMembro = seguro(async (req) => json(await fichaDoMembro(obterBanco(), await ator(req), await corpoJsonLimitado(req, 256, "Membro não encontrado."))));
// As comandas do Clube (ajuste 5c, H153): o registro de cada comanda identificada de um dia, com o filtro por quem digitou.
export const verComandasDoClube = seguro(async (req) => json(await comandasDoClube(obterBanco(), await ator(req), await corpoJsonLimitado(req, 256, "Dados inválidos."))));

// Foto do produto (decisão 0022). Confere a permissão ANTES de ler o arquivo.
const LIMITE_DA_FOTO = Math.ceil(FOTO_BYTES_MAXIMO / 3) * 4 + 16 * 1024;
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

// ---------- comanda do atendente (E13 parte 1, decisão 0034) ----------
// O domínio confere a permissão antes de ler o corpo. Toda ação que grava aceita uma chave (o aparelho
// repete a mesma chave se a internet cair) ou usa valores absolutos: o toque repetido vale uma vez.
export const abrirUmPedido = seguro(async (req) => json(await abrirPedido(obterBanco(), await ator(req), await corpoJson(req))));
export const lancarItemNoPedido = seguro(async (req) => json(await lancarItem(obterBanco(), await ator(req), await corpoJson(req))));
export const mudarItemDoPedido = seguro(async (req) => json(await mudarItem(obterBanco(), await ator(req), await corpoJson(req))));
export const tirarItemDoPedido = seguro(async (req) => json(await tirarItem(obterBanco(), await ator(req), await corpoJson(req))));
export const enviarParaAProducao = seguro(async (req) => {
  const r = await enviarRodada(obterBanco(), await ator(req), await corpoJson(req), { filaDoEnvio: obterBancoDoEnvio() });
  // O prometido ao cliente sai na hora (o worker também grava, se isto falhar).
  if (!r.repetido && r.tickets.length) await gravarPrometidoSemFalhar(r.rodadaId);
  return json(r);
});
async function gravarPrometidoSemFalhar(rodadaId: number) {
  try {
    await acompanharEstimativas(obterBanco(), { rodadaIds: [rodadaId], soPrometido: true });
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "prometido da rodada depois do envio", detalhe: (e as Error)?.message }));
  }
}
// ---------- estimativa de tempo (E16, decisão 0037) ----------
export const verEstimativa = seguro(async (req) => json(await verEstimativaDoPedido(obterBanco(), await ator(req), { pedidoId: idDaUrl(req, "id") })));
export const verRelatorioDosTempos = seguro(async (req) => {
  const dias = new URL(req.url).searchParams.get("dias") ?? "7";
  return json(await relatorioDosTempos(obterBanco(), await ator(req), { dias: /^[0-9]{1,3}$/.test(dias) ? Number(dias) : -1 }));
});
export const verFila = seguro(async (req) => json(await verFilaAgora(obterBanco(), await ator(req))));
export const prioridadeNaProducao = seguro(async (req) =>
  json(await marcarPrioridade(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 1024, "Pedido inválido."), { ip: ipDaRequisicao(req) })),
);
export const verCapacidades = seguro(async (req) => json(await verCapacidadesPorTurno(obterBanco(), await ator(req))));
export const gravarCapacidadeDoTurno = seguro(async (req) => json(await definirCapacidadeDoTurno(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verAjustesDaEstimativa = seguro(async (req) => json(await verConfigDaEstimativa(obterBanco(), await ator(req))));
export const gravarAjustesDaEstimativa = seguro(async (req) => json(await salvarConfigDaEstimativa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verComanda = seguro(async (req) => json(await verPedido(obterBanco(), await ator(req), idDaUrl(req, "id"))));
export const verPedidoDaMesa = seguro(async (req) => json(await pedidoDaMesa(obterBanco(), await ator(req), new URL(req.url).searchParams.get("codigo"))));
export const verPedidosAbertos = seguro(async (req) => json(await listarPedidosAbertos(obterBanco(), await ator(req))));
export const verMesasOcupadas = seguro(async (req) => json(await mesasOcupadas(obterBanco(), await ator(req))));
export const verTaxaDeServicoDaUnidade = seguro(async (req) => json(await verTaxaDeServico(obterBanco(), await ator(req))));
export const gravarTaxaDeServico = seguro(async (req) => json(await definirTaxaDeServico(obterBanco(), await ator(req), await corpoJson(req))));
/** Alterar item já enviado (decisão 0011): motivo, estoque ou perda, aviso aos supervisores. */
export const alterarItemEnviado = seguro(async (req) => json(await cancelarItemEnviado(obterBanco(), await ator(req), await corpoJson(req))));
// ---------- comanda pelo QR da mesa (E13 parte 3) ----------

/** Endereço da loja para o QR: ENDERECO_DA_LOJA ou, sem ele, o da gestão com "loja." / porta + 1. */
function enderecoDaLoja(req: Request): string {
  const fixo = process.env.ENDERECO_DA_LOJA;
  if (fixo && URL.canParse(fixo)) return new URL(fixo).origin;
  const u = new URL(req.url);
  const host = req.headers.get("host") ?? u.host;
  const [nome, porta] = host.split(":");
  const proto = req.headers.get("x-forwarded-proto") === "https" || u.protocol === "https:" ? "https:" : "http:";
  if (nome!.startsWith("gestao.")) return `${proto}//loja.${nome!.slice(7)}${porta ? `:${porta}` : ""}`;
  return `${proto}//${nome}${porta ? `:${Number(porta) + 1}` : ""}`;
}

export const gerarQrCodeDaMesa = seguro(async (req) => {
  const r = await gerarQrDaMesa(obterBanco(), await ator(req), await corpoJson(req));
  const link = `${enderecoDaLoja(req)}/mesa/${r.codigo}`;
  const qrSvg = await QRCode.toString(link, { type: "svg", margin: 2, width: 320, errorCorrectionLevel: "M" });
  return json({ mesa: r.mesa, nome: r.nome, link, qrSvg });
});
export const clienteVoltaAoCardapio = seguro(async (req) => json(await cuidarDoCelular(obterBanco(), await ator(req), "voltou", await corpoJson(req))));
export const chamadoAtendido = seguro(async (req) => json(await cuidarDoCelular(obterBanco(), await ator(req), "atendido", await corpoJson(req))));
export const tirarClienteDaMesa = seguro(async (req) => json(await cuidarDoCelular(obterBanco(), await ator(req), "removida", await corpoJson(req))));

/** Desistir da comanda que não mandou nada para a cozinha. */
export const desistirDaComanda = seguro(async (req) => json(await desistirDoPedido(obterBanco(), await ator(req), await corpoJson(req))));
/** Aba Alterações de pedidos (auditoria.ver): ?dias=7&motivo=lancado_errado. */
export const verAlteracoesDePedidos = seguro(async (req) => {
  const q = new URL(req.url).searchParams;
  const filtro: Record<string, string> = {};
  for (const k of ["dias", "motivo"]) {
    const v = q.get(k);
    if (v !== null) filtro[k] = v;
  }
  return json(await listarAlteracoes(obterBanco(), await ator(req), filtro));
});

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

// ---------- importar planilha (E07 parte 3, decisão 0020) ----------

/**
 * O arquivo vai em base64 dentro do JSON: 2 MB viram cerca de 2,7 MB, mais folga para o resto e para
 * as correções do painel (até 2.000, cada uma com até 500 letras: cerca de 520 bytes no JSON).
 */
const TAMANHO_DO_ARQUIVO_NO_PEDIDO = Math.ceil(LIMITE_DE_BYTES / 3) * 4;
const LIMITE_DO_PEDIDO = TAMANHO_DO_ARQUIVO_NO_PEDIDO + 64 * 1024 + LIMITE_DE_CORRECOES * 520;
const MENSAGEM_DO_LIMITE = `Arquivo grande demais: o máximo é ${LIMITE_DE_BYTES / 1024 / 1024} MB. Divida a planilha em partes.`;
const MENSAGEM_DAS_CORRECOES = `Correções demais de uma vez (máximo ${LIMITE_DE_CORRECOES.toLocaleString("pt-BR")}). Grave uma parte e importe o resto depois.`;
/** Passou do limite: foi o arquivo (o "conteudo" passa do tamanho dele) ou as correções? */
function mensagemDoPedidoGrande(lido: Uint8Array): string {
  const texto = new TextDecoder().decode(lido);
  const inicio = texto.search(/"conteudo"\s*:\s*"/);
  if (inicio < 0) return MENSAGEM_DAS_CORRECOES;
  const comeco = texto.indexOf('"', texto.indexOf(":", inicio) + 1) + 1;
  const fim = texto.indexOf('"', comeco);
  return (fim < 0 ? texto.length : fim) - comeco > TAMANHO_DO_ARQUIVO_NO_PEDIDO ? MENSAGEM_DO_LIMITE : MENSAGEM_DAS_CORRECOES;
}
/** Confere a permissão ANTES de ler o arquivo (não lê 2 MB de quem não pode importar). */
async function pedidoDeImportacao(req: Request) {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "cadastros.gerenciar", { tipo: "importacao_planilha" });
  return { db, a, corpo: await corpoJsonLimitado(req, LIMITE_DO_PEDIDO, mensagemDoPedidoGrande) };
}
/** Passo 1: lê e confere; não grava nada. */
export const conferirImportacao = seguro(async (req) => {
  const { db, a, corpo } = await pedidoDeImportacao(req);
  return json(await conferirPlanilha(db, a, corpo));
});
/** Passo 2: grava tudo ou nada (a mesma chave não importa duas vezes). */
export const gravarImportacao = seguro(async (req) => {
  const { db, a, corpo } = await pedidoDeImportacao(req);
  const r = await gravarPlanilha(db, a, corpo);
  return json(r, r.repetida ? 200 : 201);
});
/** Fichas técnicas por planilha (E08): conferir (aplicar falso) ou gravar tudo de uma vez. */
export const importarFichasDaPlanilha = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "cadastros.gerenciar", { tipo: "importacao_fichas" });
  const corpo = await corpoJsonLimitado(req, LIMITE_DO_PEDIDO, mensagemDoPedidoGrande);
  return json(await importarFichas(db, a, corpo));
});
/** Modelo de planilha para baixar (?tipo=ingredientes|produtos&formato=xlsx|csv). */
export const baixarModeloDePlanilha = seguro(async (req) => {
  const u = new URL(req.url);
  const m = await modeloDePlanilha(obterBanco(), await ator(req), u.searchParams.get("tipo"), u.searchParams.get("formato"));
  return new Response(Buffer.from(m.bytes), {
    status: 200,
    headers: {
      "content-type": m.tipoDeConteudo,
      "content-disposition": `attachment; filename="${m.nome}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
});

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
export const verItensParaRepor = seguro(async (req) => json(await itensParaRepor(obterBanco(), await ator(req), filtroDaUrl(req))));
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

// ---------- caixa: sessão (E17 parte 1, decisão 0038) ----------
export const verCaixa = seguro(async (req) => json(await situacaoDoCaixa(obterBanco(), await ator(req))));
export const abrirOCaixa = seguro(async (req) => json(await abrirCaixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos."))));
export const lancarNoCaixa = seguro(async (req) => json(await lancarMovimentoDoCaixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
/**
 * Fechar: antes, pergunta ao banco pelos Pix deste caixa ainda esperando (pago entra agora, neste caixa); o fechamento
 * cancela o resto (decisão 0043). A resposta diz quantos entraram e quantos foram cancelados.
 */
export const fecharOCaixa = seguro(async (req) => {
  const a = await ator(req);
  const corpo = await corpoJsonLimitado(req, 4096, "Dados inválidos.");
  const pix = await conferirPixAntesDeFechar(obterBanco(), a, obterProvedorPix());
  const fim = await fecharCaixa(obterBanco(), a, corpo);
  // O banco não respondeu sobre algum Pix cancelado agora: a tela pede para perguntar ao cliente.
  return json({ ...fim, pixPagos: pix.pagos, ...(pix.semResposta > 0 && fim.pixCancelados > 0 ? { pixAviso: AVISO_SEM_RESPOSTA_DO_BANCO } : {}) });
});
export const verAjustesDoCaixa = seguro(async (req) => json(await lerAjustesDoCaixa(obterBanco(), await ator(req))));
export const gravarAjustesDoCaixa = seguro(async (req) => json(await salvarAjustesDoCaixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos."))));
export const criarTerminalDoCaixa = seguro(async (req) => json(await criarTerminal(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const ativarTerminalDoCaixa = seguro(async (req) => json(await ativarTerminal(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));

// ---------- caixa: conta e recebimento (E17 parte 2, decisão 0038) ----------
export const verContasDoCaixa = seguro(async (req) => json(await painelDeContas(obterBanco(), await ator(req))));
export const verContaDoPedido = seguro(async (req) => json(await verConta(obterBanco(), await ator(req), { pedidoId: idDaUrl(req, "id") })));
export const receberNoCaixa = seguro(async (req) => json(await receberPagamento(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const quitarContaZerada = seguro(async (req) => json(await quitarSemValor(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const estornarNoCaixa = seguro(async (req) => json(await estornarPagamento(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const descontoNoCaixa = seguro(async (req) => json(await aplicarDesconto(obterBanco(), await ator(req), await corpoJsonLimitado(req, 16384, "Dados inválidos."))));
// ---------- o Clube na comanda (decisão 0072, parte 5b) ----------
export const verClubeDaComanda = seguro(async (req) => json(await verClubeNaComanda(obterBanco(), await ator(req), idDaUrl(req, "id"))));
// O Clube pelo QR da mesa (decisão 0072, parte 5e): o membro de cada celular da comanda (nome, alerta, pontos de hoje).
export const verClubeDosCelularesDaMesa = seguro(async (req) => json(await membrosDoClubeNaMesa(obterBanco(), await ator(req), idDaUrl(req, "id"))));
export const identificarClubeNaComanda = seguro(async (req) => json(await identificarNaComanda(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const tirarClubeDaComanda = seguro(async (req) => json(await tirarDaComanda(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const marcarItemParaOutraPessoa = seguro(async (req) => json(await marcarParaOutraPessoa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const pedirCortesiaDoClubeNaComanda = seguro(async (req) => json(await pedirCortesiaNaComanda(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const trocarPontosDoClubeNaComanda = seguro(async (req) => json(await trocarPontosNaComanda(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const pedirAConta = seguro(async (req) => json(await pedirConta(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const dividirAConta = seguro(async (req) => json(await dividirConta(obterBanco(), await ator(req), await corpoJsonLimitado(req, 64 * 1024, "Dados inválidos."))));

// ---------- caixa: Pix integrado (E19 parte 1, decisão 0043) ----------
/** O provedor Pix pela configuração do servidor (simulador nunca em produção). Os testes trocam. */
let obterProvedorPix: () => ProvedorPix | null = () => provedorPixDoAmbiente(obterBanco()).provedor;
export function usarProvedorPix(fn: () => ProvedorPix | null) {
  obterProvedorPix = fn;
}
/** A cobrança com a imagem do QR (SVG feito aqui, com a mesma biblioteca do segundo fator), só enquanto aguarda. */
async function comQr(c: CobrancaPix): Promise<CobrancaPix> {
  if (c.estado !== "aguardando") return c;
  return { ...c, qrSvg: await QRCode.toString(c.copiaECola, { type: "svg", margin: 1, width: 240, errorCorrectionLevel: "M" }) };
}
/** GET sem nada: o Pix integrado está ligado? Com ?id=: a situação da cobrança (a tela consulta a cada 2 s). */
export const verPixDoCaixa = seguro(async (req) => {
  if (!new URL(req.url).searchParams.has("id")) return json(await pixNoCaixa(obterBanco(), await ator(req), obterProvedorPix()));
  return json(await comQr(await verCobrancaPix(obterBanco(), await ator(req), { id: idDaUrl(req, "id") })));
});
export const gerarPixNoCaixa = seguro(async (req) =>
  json(await comQr(await gerarCobrancaPix(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), obterProvedorPix()))),
);
export const cancelarPixNoCaixa = seguro(async (req) =>
  json(await cancelarCobrancaPix(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), obterProvedorPix())),
);
/** Só com o provedor de simulação (homologação e testes); em qualquer outro, 404. */
export const simularPixNoCaixa = seguro(async (req) =>
  json(await comQr(await simularPagamentoPix(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), obterProvedorPix()))),
);

/** O provedor de cartão da loja online (E27 parte 2, decisão 0058; simulador nunca em produção). Os testes trocam. */
let obterProvedorCartao: () => ProvedorCartao | null = () => provedorCartaoDoAmbiente(obterBanco()).provedor;
export function usarProvedorCartao(fn: () => ProvedorCartao | null) {
  obterProvedorCartao = fn;
}
const provedoresOnline = () => ({ pix: obterProvedorPix(), cartao: obterProvedorCartao() });

// ---------- devoluções online e cancelamento do pedido online pago (E27 parte 2, decisão 0058) ----------
/** GET: a lista (?dias=7|30|90). Ver: gerência e financeiro (pagamento_online.ver_devolucoes). */
export const verDevolucoesOnline = seguro(async (req) => {
  const dias = new URL(req.url).searchParams.get("dias");
  return json(await listarDevolucoesOnline(obterBanco(), await ator(req), dias === null ? {} : { dias: /^[0-9]{1,3}$/.test(dias) ? Number(dias) : -1 }));
});
/** GET ?id=: uma devolução, com os passos. */
export const verUmaDevolucaoOnline = seguro(async (req) => json(await verDevolucaoOnline(obterBanco(), await ator(req), { id: idDaUrl(req, "id") })));
/** POST: "Tentar de novo" (pagamento_online.devolver): pede ao provedor na hora. */
export const tentarDeNovoDevolucaoOnline = seguro(async (req) =>
  json(await tentarDeNovoDevolucao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), provedoresOnline())),
);
/** POST: encerrar à mão ("Já devolvido à mão" / "Resolvido no painel do provedor"), com motivo (pagamento_online.devolver). */
export const resolverDevolucaoOnlineAMao = seguro(async (req) => json(await resolverDevolucaoAMao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
/** GET ?pedido=: o pedido online pago, para conferir antes de cancelar (pagamento_online.devolver). */
export const verPedidoOnlineDaDevolucao = seguro(async (req) => json(await verPedidoOnlineParaCancelar(obterBanco(), await ator(req), { pedidoId: idDaUrl(req, "pedido") })));
/** POST: cancelar o pedido online pago e devolver pelo provedor (pagamento_online.devolver). */
export const cancelarPedidoOnline = seguro(async (req) =>
  json(await cancelarPedidoOnlinePago(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), provedoresOnline())),
);

/** Aviso do provedor: no máximo 16 KB; 120 por minuto por endereço e 600 por minuto ao todo (hipóteses). */
export const AVISO_PIX_BYTES = 16 * 1024;
export const AVISOS_PIX_POR_MINUTO_POR_ENDERECO = 120;
export const AVISOS_PIX_POR_MINUTO = 600;
/**
 * Rota PÚBLICA do aviso de pagamento do provedor (sem login: quem chama é o banco). A autenticidade é do
 * provedor (assinatura conferida pela porta); limite de requisições, corpo com tamanho máximo e resposta
 * sem nada interno (nem o porquê da recusa: isso fica no registro pix_aviso).
 */
export const receberAvisoPix = async (req: Request, p: Parametros): Promise<Response> => {
  try {
    // Só um provedor ligado neste servidor (o Pix ou, desde a E27 parte 2, o cartão da loja online, pelo nome no endereço);
    // qualquer outro nome (ou nenhum ligado): 404, sem dizer por quê.
    const provedor = [obterProvedorPix(), obterProvedorCartao()].find((x) => x !== null && x.nome === p.provedor) ?? null;
    if (!provedor) return json({ erro: "nao_encontrado" }, 404);
    const db = obterBanco();
    await limitarRequisicoes(db, [
      { chave: chaveDoLimite("pix-ip", ipDaRequisicao(req) ?? "sem-endereco"), maximo: AVISOS_PIX_POR_MINUTO_POR_ENDERECO },
      { chave: `pix-aviso:${provedor.nome}`, maximo: AVISOS_PIX_POR_MINUTO },
    ]);
    const corpo = await corpoTextoLimitado(req, AVISO_PIX_BYTES);
    const cabecalhos: Record<string, string> = {};
    for (const [k, v] of req.headers) if (k !== "cookie" && k !== "authorization") cabecalhos[k] = v;
    const r = await tratarAvisoPix(db, provedor, { corpo, cabecalhos });
    return r.autentico ? json({ ok: true }) : json({ erro: "recusado" }, 401);
  } catch (e) {
    if (e instanceof ErroDeRegra && e.codigo === "bloqueado") return json({ erro: "muitas_requisicoes" }, 429);
    // Grande demais: 413; corpo que nem é texto UTF-8: 400. Sem dizer mais nada.
    if (e instanceof ErroDeRegra && e.codigo === "dados_invalidos") return json({ erro: "recusado" }, e.message === CORPO_GRANDE_DEMAIS ? 413 : 400);
    console.error(JSON.stringify({ nivel: "erro", mensagem: "falha no aviso do Pix", erro: (e as Error)?.message }));
    // Erro nosso: o provedor manda de novo (e o aviso repetido não paga duas vezes).
    return json({ erro: "interno" }, 500);
  }
};

// ---------- funcionário: desconto e conta (E17 parte 4, decisão 0038) ----------
export const descontoDeFuncionario = seguro(async (req) => json(await aplicarDescontoFuncionario(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const verPorcentoDoFuncionario = seguro(async (req) => json(await verDescontoDoFuncionario(obterBanco(), await ator(req))));
export const gravarPorcentoDoFuncionario = seguro(async (req) => json(await mudarDescontoDoFuncionario(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verContaDoFuncionario = seguro(async (req) => json(await extratoDoFuncionario(obterBanco(), await ator(req), { login: new URL(req.url).searchParams.get("login") ?? "" })));
export const quitarFuncionario = seguro(async (req) => json(await quitarContaDoFuncionario(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const verMeuExtrato = seguro(async (req) => json(await meuExtrato(obterBanco(), await ator(req))));

// ---------- "Ligar minha conta da loja online" (decisão 0061; loja_online.ligar_minha_conta) ----------
/** GET: se há código aberto (até quando; o código não aparece de novo) e se a conta da loja já está ligada. */
export const verMeuCodigoDaLoja = seguro(async (req) => json(await situacaoDoMeuCodigoDaLoja(obterBanco(), await ator(req))));
/** POST (corpo vazio): gera o código da própria pessoa; o anterior acaba. Sem cache, como toda resposta (o código aparece uma vez). */
export const gerarCodigoDaLoja = seguro(async (req) =>
  json(await gerarMeuCodigoDaLoja(obterBanco(), await ator(req), await corpoJsonLimitado(req, 256, "Dados inválidos."))),
);
// ---------- caixa: fechamentos para o gerente (E18 parte 1, decisão 0039) ----------
export const verFechamentosDoCaixa = seguro(async (req) => {
  const q = new URL(req.url).searchParams;
  return json(await listarFechamentos(obterBanco(), await ator(req), { situacao: q.get("situacao") ?? "todos", ...(q.get("dia") ? { dia: q.get("dia") } : {}) }));
});
export const verRelatorioDoFechamento = seguro(async (req) => json(await relatorioDoFechamento(obterBanco(), await ator(req), { sessaoId: idDaUrl(req, "id") })));
export const conferirOFechamento = seguro(async (req) => json(await conferirFechamento(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const verEnvelopesDoCofre = seguro(async (req) =>
  json(await listarEnvelopes(obterBanco(), await ator(req), { situacao: new URL(req.url).searchParams.get("situacao") ?? "para_recontar" })),
);
export const recontarOEnvelope = seguro(async (req) => json(await recontarEnvelope(obterBanco(), await ator(req), await corpoJsonLimitado(req, 4096, "Dados inválidos."))));
// ---------- caixa: autorização pelo celular do gerente (E18 parte 3, decisão 0039) ----------
export const pedirAutorizacaoDoCaixa = seguro(async (req) => json(await pedirAutorizacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos."))));
export const verAutorizacaoDoCaixa = seguro(async (req) => json(await verMinhaAutorizacao(obterBanco(), await ator(req), { id: idDaUrl(req, "id") })));
export const verAutorizacoesPendentes = seguro(async (req) => json(await listarAutorizacoes(obterBanco(), await ator(req))));
export const responderAutorizacaoDoCaixa = seguro(async (req) => json(await responderAutorizacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// "Ver o valor" de uma sangria para aprovar (decisão 0069): fica gravado quem viu, e essa pessoa não reconta o envelope.
export const verValorDaAutorizacaoDoCaixa = seguro(async (req) => json(await verValorDaAutorizacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// ---------- caixa: parte 4 da E18 (surpresa e estorno de quitação) ----------
export const desbloquearOCaixa = seguro(async (req) => json(await desbloquearCaixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verResumoDoDia = seguro(async (req) => {
  const dia = new URL(req.url).searchParams.get("dia");
  return json(await resumoDoDia(obterBanco(), await ator(req), dia ? { dia } : {}));
});
export const iniciarSurpresa = seguro(async (req) => json(await iniciarContagemSurpresa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verCaixasAbertos = seguro(async (req) => json(await caixasAbertos(obterBanco(), await ator(req))));
export const fazerContagemSurpresa = seguro(async (req) => json(await contagemSurpresa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 4096, "Dados inválidos."))));
export const verQuitacoesDoCaixa = seguro(async (req) => json(await quitacoesDoMeuCaixa(obterBanco(), await ator(req))));
export const estornarQuitacaoDoFuncionario = seguro(async (req) => json(await estornarQuitacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const verConsumoDosFuncionarios = seguro(async (req) => json(await relatorioDeConsumo(obterBanco(), await ator(req), { mes: new URL(req.url).searchParams.get("mes") ?? "" })));
// ---------- site: preço por página (E25.2, decisão 0040 item 4) ----------
export const verPrecosDoSite = seguro(async (req) => json(await verPrecosNoSite(obterBanco(), await ator(req))));
export const mudarPrecoDoSite = seguro(async (req) => json(await mudarPrecoNoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// ---------- loja online (E26 parte 1, decisão 0051): regras e área de entrega (delivery.configurar) ----------
export const verLojaOnlineNaGestao = seguro(async (req) => json(await verLojaOnline(obterBanco(), await ator(req))));
export const gravarRegrasDaLojaOnline = seguro(async (req) => json(await salvarConfigDaLojaOnline(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// Pagar na entrega (E29 parte 5, decisão 0073, H60): só os sócios e o programador ligam e mudam os limites.
// As contas suspensas do pagar na entrega (revisão do PR 414, M2): só os sócios veem e liberam, com o motivo.
export const verSuspensoesDoPagarNaEntrega = seguro(async (req) => json(await suspensoesDoPagarNaEntrega(obterBanco(), await ator(req))));
export const liberarOPagarNaEntrega = seguro(async (req) => json(await liberarPagarNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Liberação inválida."))));
// O Não entregue com "Outro motivo" (H79): os sócios decidem se suspendem a conta e o telefone.
export const verParaDecidirDoPagarNaEntrega = seguro(async (req) => json(await paraDecidirDoPagarNaEntrega(obterBanco(), await ator(req))));
export const decidirOPagarNaEntrega = seguro(async (req) => json(await decidirPagarNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Decisão inválida."))));
export const gravarPagarNaEntrega = seguro(async (req) => json(await salvarPagarNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const gravarBairroDaLojaOnline = seguro(async (req) => json(await salvarBairroDaLojaOnline(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// ---------- Para empresas: pedidos de orçamento do site (E25.3, RC-07 §3.3) ----------
export const verOrcamentosDeEmpresas = seguro(async (req) => json(await listarOrcamentos(obterBanco(), await ator(req), { situacao: new URL(req.url).searchParams.get("situacao") ?? "todos" })));
export const verOrcamentoDeEmpresa = seguro(async (req) => json(await verOrcamento(obterBanco(), await ator(req), { id: new URL(req.url).searchParams.get("id") ?? "" })));
export const mudarSituacaoDeOrcamento = seguro(async (req) => json(await mudarSituacaoDoOrcamento(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// ---------- financeiro básico (E21 parte 1, decisão 0044) ----------
/** Só os parâmetros que vieram (o domínio recusa o que sobrar ou faltar). */
function parametros(req: Request, nomes: readonly string[]): Record<string, string> {
  const q = new URL(req.url).searchParams;
  const saida: Record<string, string> = {};
  for (const n of nomes) {
    const v = q.get(n);
    if (v !== null) saida[n] = v.slice(0, 60);
  }
  return saida;
}
export const verFaturamento = seguro(async (req) => json(await faturamentoDoPeriodo(obterBanco(), await ator(req), parametros(req, ["de", "ate"]))));
export const verOrigemDoFaturamento = seguro(async (req) => {
  const { sessao, ...resto } = parametros(req, ["de", "ate", "grupo", "dia", "forma", "bandeira", "canal", "sessao"]);
  return json(await origemDoFaturamento(obterBanco(), await ator(req), { ...resto, ...(sessao !== undefined ? { sessaoId: idDaUrl(req, "sessao") } : {}) }));
});
/** A pagar aos motoboys (E29 parte 3, decisão 0073): as prestações fechadas e o devido de cada motoboy, só para o financeiro. */
export const verAPagarAosMotoboys = seguro(async (req) => {
  const { dias } = parametros(req, ["dias"]);
  return json(await aPagarAosMotoboys(obterBanco(), await ator(req), dias !== undefined ? { dias: /^[0-9]{1,3}$/.test(dias) ? Number(dias) : -1 } : {}));
});
/** A diferença em dinheiro de uma prestação do motoboy (E29 parte 3; revisão do PR 409, M1): quem cuida do financeiro. */
export const ajustarPrestacaoDoMotoboy = seguro(async (req) => json(await registrarAjusteDaPrestacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Diferença inválida."))));
export const verContasAReceber = seguro(async (req) => json(await contasAReceberDosFuncionarios(obterBanco(), await ator(req), parametros(req, ["mes"]))));
export const verExtratoParaOFinanceiro = seguro(async (req) => json(await extratoParaOFinanceiro(obterBanco(), await ator(req), { funcionarioId: idDaUrl(req, "id") })));
export const verAvisoDaContaDoFuncionario = seguro(async (req) => json(await verAvisoDaConta(obterBanco(), await ator(req))));
export const gravarAvisoDaContaDoFuncionario = seguro(async (req) => json(await mudarAvisoDaConta(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// ---------- sorveteria 60 Sabores: o fechamento do dia (E21 parte 3, decisão 0046) ----------
// Lançar = sorveteria.lancar (supervisor e gerência): a rota confere a permissão ANTES de ler o corpo (quem não pode
// nem tem o corpo lido) e o domínio confere de novo; os números de volta só para quem vê o faturamento. Nunca escreve no
// sistema da franquia.
export const verDiaDaSorveteria = seguro(async (req) => json(await telaDoDiaDaSorveteria(obterBanco(), await ator(req), parametros(req, ["dia"]))));
export const lancarODiaDaSorveteria = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "sorveteria.lancar", { tipo: "sorveteria_dia" });
  return json(await lancarDiaDaSorveteria(db, a, await corpoJsonLimitado(req, 4096, "Dados inválidos.")));
});
// ---------- convênio de almoço para empresas (E21 parte 4, S9, decisão 0047) ----------
export const verConvenios = seguro(async (req) => json(await listarConvenios(obterBanco(), await ator(req))));
export const gravarConvenio = seguro(async (req) => json(await salvarConvenio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos."))));
export const verUmConvenio = seguro(async (req) => json(await verConvenio(obterBanco(), await ator(req), { id: idDaUrl(req, "id") })));
export const gravarPessoaDoConvenio = seguro(async (req) => json(await salvarPessoaDoConvenio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
/** A lista colada vai até 128 KB: a permissão é conferida ANTES de ler (Portão 3, A2); o domínio confere de novo, com a unidade. */
export const gravarPessoasDoConvenio = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "convenios.gerenciar", { tipo: "convenio" });
  return json(await acrescentarPessoasEmLote(db, a, await corpoJsonLimitado(req, 131072, "Lista grande demais.")));
});
export const verConveniosNoCaixa = seguro(async (req) => json(await conveniosNoCaixa(obterBanco(), await ator(req))));
export const aplicarConvenioNoCaixa = seguro(async (req) => json(await aplicarConvenio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const verFaturasDasEmpresas = seguro(async (req) => json(await faturasDoMes(obterBanco(), await ator(req), parametros(req, ["mes"]))));
export const verExtratoDaFatura = seguro(async (req) => {
  const { mes, pagina } = parametros(req, ["mes", "pagina"]);
  return json(await extratoDaFatura(obterBanco(), await ator(req), { convenioId: idDaUrl(req, "convenio"), mes: mes ?? "", ...(pagina ? { pagina } : {}) }));
});
export const fecharFaturaDaEmpresa = seguro(async (req) => json(await fecharFatura(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const quitarFaturaDaEmpresa = seguro(async (req) => json(await quitarFatura(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const estornarQuitacaoDaFaturaDaEmpresa = seguro(async (req) => json(await estornarQuitacaoDaFatura(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// Pedidos de vínculo da loja online com os convênios (E26 parte 2, decisão 0053): convenios.gerenciar aprova, recusa e desfaz.
export const verPedidosDeVinculo = seguro(async (req) => json(await pedidosDeVinculo(obterBanco(), await ator(req))));
export const decidirVinculoDoConvenio = seguro(async (req) => json(await decidirPedidoDeVinculo(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const desfazerVinculoDoConvenio = seguro(async (req) => json(await desfazerVinculo(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// ---------- núcleo fiscal com emissor simulado (E20 parte 1, decisão 0048) ----------
/** O emissor fiscal pela configuração do servidor (simulador nunca em produção). Os testes trocam. */
let obterEmissorFiscal: () => EmissorFiscal | null = () => emissorFiscalDoAmbiente(obterBanco()).emissor;
export function usarEmissorFiscal(fn: () => EmissorFiscal | null) {
  obterEmissorFiscal = fn;
}
export const verNotasFiscais = seguro(async (req) => json(await listarNotas(obterBanco(), await ator(req), { situacao: new URL(req.url).searchParams.get("situacao") ?? "todas" })));
export const verNotaFiscal = seguro(async (req) => json(await verNota(obterBanco(), await ator(req), { id: idDaUrl(req, "id") }, obterEmissorFiscal())));
export const reenviarNotaFiscal = seguro(async (req) => json(await reenviarNota(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), obterEmissorFiscal())));
export const cancelarNotaFiscal = seguro(async (req) =>
  json(await pedirCancelamentoDaNota(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), obterEmissorFiscal())),
);
export const descartarNotaFiscal = seguro(async (req) => json(await descartarNota(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), obterEmissorFiscal())));
export const descartarNotaConferidaNoPortal = seguro(async (req) =>
  json(await descartarConferidoNoPortal(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), obterEmissorFiscal())),
);
export const emitirNotaFiscalDeNovo = seguro(async (req) => json(await emitirNotaDeNovo(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), obterEmissorFiscal())));
export const verConfiguracaoFiscal = seguro(async (req) => json(await verConfigFiscal(obterBanco(), await ator(req), obterEmissorFiscal())));
export const gravarConfiguracaoFiscal = seguro(async (req) => json(await salvarConfigFiscal(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), obterEmissorFiscal())));
export const verFiscalDeProduto = seguro(async (req) => json(await verFiscalDoProduto(obterBanco(), await ator(req), { produtoId: idDaUrl(req, "id") })));
export const gravarFiscalDeProduto = seguro(async (req) => json(await salvarFiscalDoProduto(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// ---------- painel do site, o CMS base (E25.4, decisão 0052; migração 0069) ----------
// Ler e gravar rascunho: site.editar. Publicar, agendar, tirar do ar, cancelar e devolver: site.publicar (no domínio).
const chaveDaUrl = (req: Request) => (new URL(req.url).searchParams.get("chave") ?? "").slice(0, 80);
/** Uma página de conteúdo cabe em 200 mil letras (o domínio confere de novo); o resto do corpo é pouco. */
const LIMITE_DO_RASCUNHO = 300 * 1024;
export const verPaginasDoSite = seguro(async (req) => json(await listarPaginasDoSite(obterBanco(), await ator(req))));
export const criarPaginaNoSite = seguro(async (req) => json(await criarPaginaDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos.")), 201));
export const verUmaPaginaDoSite = seguro(async (req) => json(await verPaginaDoSite(obterBanco(), await ator(req), { chave: chaveDaUrl(req) })));
export const verUmaVersaoDoSite = seguro(async (req) => {
  const v = new URL(req.url).searchParams.get("versao") ?? "";
  return json(await verVersaoDoSite(obterBanco(), await ator(req), { chave: chaveDaUrl(req), versao: /^[0-9]{1,9}$/.test(v) ? Number(v) : -1 }));
});
export const salvarRascunhoNoSite = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  // Permissão antes de ler o corpo (o conteúdo de uma página pode ser grande).
  await exigir(db, a, "site.editar", { tipo: "site_pagina" });
  return json(await salvarRascunhoDoSite(db, a, await corpoJsonLimitado(req, LIMITE_DO_RASCUNHO, "Conteúdo grande demais para uma página.")));
});
export const restaurarVersaoNoSite = seguro(async (req) => json(await restaurarVersaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const conferirVersaoNoSite = seguro(async (req) => json(await conferirVersaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const pedirPublicacaoNoSite = seguro(async (req) => json(await pedirPublicacaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const devolverPedidoNoSite = seguro(async (req) => json(await devolverPedidoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const publicarVersaoNoSite = seguro(async (req) => json(await publicarVersaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const tirarPaginaDoAr = seguro(async (req) => json(await tirarPaginaDoSiteDoAr(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const cancelarAgendamentoNoSite = seguro(async (req) => json(await cancelarAgendamentoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));

// E25.5 (decisão 0054): as categorias e os produtos que o site mostra (para escolher no editor) e o almoço da semana.
export const verCatalogoDoSite = seguro(async (req) => json(await catalogoDoSite(obterBanco(), await ator(req))));
export const verAlmocoDoSite = seguro(async (req) => json(await verAlmocoDaSemana(obterBanco(), await ator(req))));
export const escolherAlmocoNoSite = seguro(async (req) => json(await escolherAlmocoDoDia(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));

// E25.7 (decisão 0056): as visitas do site (medição própria, só contagens) no período pedido (7, 30 ou 90 dias).
export const verVisitasDoSite = seguro(async (req) => {
  const d = new URL(req.url).searchParams.get("dias");
  return json(await verMedicaoDoSite(obterBanco(), await ator(req), { dias: d && /^[0-9]{1,3}$/.test(d) ? Number(d) : d === null ? undefined : -1 }));
});

// E25.6 (decisão 0055): equipe no site, com a autorização de imagem de cada pessoa. Tudo com `equipe.site` (no domínio);
// a permissão é conferida ANTES de ler o corpo (a foto vem junto, até 8 MB em base64).
export const verEquipeNoSite = seguro(async (req) => json(await verEquipeDoSite(obterBanco(), await ator(req))));
export const registrarAutorizacaoNoSite = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "equipe.site", { tipo: "equipe_autorizacao" });
  return json(await registrarAutorizacaoDaEquipe(db, a, await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Foto grande demais: o máximo é 8 MB.")), 201);
});
export const retirarAutorizacaoNoSite = seguro(async (req) => json(await retirarAutorizacaoDaEquipe(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const salvarModeloDaAutorizacaoNoSite = seguro(async (req) => json(await salvarModeloDaAutorizacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 40 * 1024, "Texto grande demais."))));
/** Miniatura de um cartão da equipe (só para quem cuida da equipe no site; nunca em cache compartilhado). */
export const verFotoDaEquipe = seguro(async (req) => {
  const conteudo = await fotoDaEquipe(obterBanco(), await ator(req), new URL(req.url).searchParams.get("codigo"));
  return respostaDeFoto(conteudo, "image/webp", { "cache-control": "private, no-store" });
});

/** Endereço do site para o link da prévia: ENDERECO_DO_SITE ou, sem ele, o da gestão com "site." / porta + 2. */
function enderecoDoSite(req: Request): string {
  const fixo = process.env.ENDERECO_DO_SITE;
  if (fixo && URL.canParse(fixo)) return new URL(fixo).origin;
  const u = new URL(req.url);
  const host = req.headers.get("host") ?? u.host;
  const [nome, porta] = host.split(":");
  const proto = req.headers.get("x-forwarded-proto") === "https" || u.protocol === "https:" ? "https:" : "http:";
  if (nome!.startsWith("gestao.")) return `${proto}//site.${nome!.slice(7)}${porta ? `:${porta}` : ""}`;
  return `${proto}//${nome}${porta ? `:${Number(porta) + 2}` : ""}`;
}
/** Link da prévia (30 minutos), já com o endereço do site. */
export const criarPreviaNoSite = seguro(async (req) => {
  const r = await criarPreviaDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."));
  return json({ url: `${enderecoDoSite(req)}${r.caminho}`, expiraEm: r.expiraEm });
});

export const verFotosDoSite = seguro(async (req) => json(await listarFotosDoSite(obterBanco(), await ator(req))));
/** Foto nova para a biblioteca: a permissão é conferida ANTES de ler o arquivo (até 8 MB em base64). */
export const enviarFotoNoSite = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "site.editar", { tipo: "site_foto" });
  return json(await enviarFotoDoSite(db, a, await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Foto grande demais: o máximo é 8 MB.")), 201);
});

/** A pasta das fotos que vieram com o site (apps/site/public/fotos), achada a partir da raiz do repositório. */
function pastaDasFotosDaCasa(): string | null {
  let d = process.cwd();
  for (let i = 0; i < 6; i++) {
    const p = join(d, "apps", "site", "public", "fotos");
    if (existsSync(p)) return p;
    d = dirname(d);
  }
  return null;
}
/** O arquivo de uma foto da biblioteca (para a miniatura no painel). A foto de um código nunca muda. */
export const verFotoDoSite = seguro(async (req) => {
  const f = await arquivoDaFotoDoSite(obterBanco(), await ator(req), new URL(req.url).searchParams.get("codigo"));
  let conteudo = f.conteudo;
  if (!conteudo && f.arquivo) {
    const pasta = pastaDasFotosDaCasa();
    // O nome vem do banco e o banco só aceita letras minúsculas, números e "-" (sem barra nem ponto).
    conteudo = pasta && /^[a-z0-9-]+$/.test(f.arquivo) ? await readFile(join(pasta, `${f.arquivo}.webp`)).catch(() => null) : null;
  }
  if (!conteudo) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  return respostaDeFoto(conteudo, "image/webp", fotoQueNaoMuda(f.codigo));
});
