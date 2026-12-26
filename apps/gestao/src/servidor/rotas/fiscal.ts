/** Rotas das notas fiscais e da configuração fiscal. */
import {
  descartarConferidoNoPortal,
  descartarNota,
  emissorFiscalDoAmbiente,
  emitirNotaDeNovo,
  listarNotas,
  pedirCancelamentoDaNota,
  reenviarNota,
  salvarConfigFiscal,
  salvarFiscalDoProduto,
  verConfigFiscal,
  verFiscalDoProduto,
  verNota,
  type EmissorFiscal,
} from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, idDaUrl } from "./base";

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
