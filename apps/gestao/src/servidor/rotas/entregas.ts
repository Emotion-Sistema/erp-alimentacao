/** Rotas das entregas: a expedição no caixa, o aplicativo do motoboy, o código e a prestação de contas. */
import {
  anularRetiradaDoIfood,
  avisosNoCelularDaEquipe,
  ligarAvisosNoCelular,
  meuDia,
  pararAvisosNoCelular,
  problemaNaEntrega,
  registrarRetiradaDoIfood,
  retiradasDoIfood,
  aceitarSaida,
  liberarCodigo,
  minhasEntregas,
  montarSaida,
  passoNaEntrega,
  sairComASaida,
  tirarDoMotoboy,
  verExpedicao,
  fecharPrestacao,
  previaDaPrestacao,
  salvarRegraDoMotoboy,
  verPrestacoes,
  verRegraDoMotoboy,
  dinheiroDosClientes,
  receberDoMotoboy,
  registrarFaltaDoMotoboy,
} from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro } from "./base";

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
export const receberDoMotoboyEMarcarPago = seguro(async (req) => json(await receberDoMotoboy(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Recebimento inválido."), { exigirTurno: true })));
export const registrarFaltaNoRecebimento = seguro(async (req) => json(await registrarFaltaDoMotoboy(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Falta inválida."))));
export const verARegraDoMotoboy = seguro(async (req) => json(await verRegraDoMotoboy(obterBanco(), await ator(req))));
export const salvarARegraDoMotoboy = seguro(async (req) => json(await salvarRegraDoMotoboy(obterBanco(), await ator(req), await corpoJsonLimitado(req, 16 * 1024, "Regra inválida."))));
