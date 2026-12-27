/**
 * "Simular pagamento (teste)" do Pix do totem (decisão 0066, H310 a H314; revisão do PR 639, M1): a lista dos Pix dos totens
 * esperando o pagamento e o simular, só com o provedor de simulação, num ambiente de teste (nunca a produção). A regra (e a permissão,
 * `totens.gerenciar`) fica no domínio (`totem-pix-simulado.ts`); quem confirma o pagamento é o worker, nunca esta rota.
 */
import { pixDosTotensParaSimular, provedorPixDoAmbiente, simularPagamentoPixDoTotem, type ProvedorPix } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { ator, idDe, obterBanco, seguro, seguroComId } from "./base";

/**
 * O provedor Pix pela configuração do servidor (o simulador nunca liga em produção). Sem troca para os testes: eles chamam o domínio
 * com o provedor deles, e a tela roda com o simulador da configuração. (Nada exportado aqui que não seja rota: o teste do teto
 * do corpo, limites-portao3-api.teste.ts, chama toda função exportada como rota.)
 */
const obterProvedorPix = (): ProvedorPix | null => provedorPixDoAmbiente(obterBanco()).provedor;

/** GET /api/totens/pix: os Pix dos totens da unidade esperando o pagamento (só com a simulação ligada). */
export const verPixDosTotens = seguro(async (req) => json(await pixDosTotensParaSimular(obterBanco(), await ator(req), obterProvedorPix())));

/** POST /api/totens/pix/[id]/simular: paga no banco simulado e pede a conferência ao worker (que confirma). */
export const simularPixDoTotem = seguroComId(async (req, p) => {
  await corpoJsonLimitado(req, 256, "Dados inválidos.");
  return json(await simularPagamentoPixDoTotem(obterBanco(), await ator(req), { cobrancaId: idDe(p) }, obterProvedorPix()));
});
