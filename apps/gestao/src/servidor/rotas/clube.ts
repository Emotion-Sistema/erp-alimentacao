/** Rotas do Clube E-MOTION: regras, prêmios, campanhas, entradas, membros e o Clube na comanda. */
import {
  verClube,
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
  dividirConta,
  pedirConta,
  identificarNaComanda,
  marcarParaOutraPessoa,
  membrosDoClubeNaMesa,
  pedirCortesiaNaComanda,
  tirarDaComanda,
  trocarPontosNaComanda,
  verClubeNaComanda,
} from "@erp/dominio";
import { corpoJson, corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, idDaUrl } from "./base";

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
