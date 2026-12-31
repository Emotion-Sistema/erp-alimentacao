/** Rotas do caixa: sessão, contas e recebimento, Pix, devoluções online, conta do funcionário, fechamentos, cofre e autorizações. */
import {
  ErroDeRegra,
  listarAutorizacoes,
  pedirAutorizacao,
  responderAutorizacao,
  verMinhaAutorizacao,
  verValorDaAutorizacao,
  desbloquearCaixa,
  iniciarContagemSurpresa,
  resumoDoDia,
  caixasAbertos,
  contagemSurpresa,
  estornarQuitacao,
  quitacoesDoMeuCaixa,
  conferirFechamento,
  listarEnvelopes,
  listarFechamentos,
  recontarEnvelope,
  relatorioDoFechamento,
  aplicarDescontoFuncionario,
  extratoDoFuncionario,
  meuExtrato,
  mudarDescontoDoFuncionario,
  quitarContaDoFuncionario,
  relatorioDeConsumo,
  verDescontoDoFuncionario,
  aplicarDesconto,
  estornarPagamento,
  painelDeContas,
  quitarSemValor,
  receberPagamento,
  verConta,
  AVISO_SEM_RESPOSTA_DO_BANCO,
  cancelarCobrancaPix,
  chaveDoLimite,
  conferirPixAntesDeFechar,
  gerarCobrancaPix,
  limitarRequisicoes,
  pixNoCaixa,
  provedorPixDoAmbiente,
  simularPagamentoPix,
  tratarAvisoPix,
  verCobrancaPix,
  type CobrancaPix,
  type ProvedorPix,
  cancelarPedidoOnlinePago,
  listarDevolucoesOnline,
  provedorCartaoDoAmbiente,
  resolverDevolucaoAMao,
  tentarDeNovoDevolucao,
  verDevolucaoOnline,
  verPedidoOnlineParaCancelar,
  type ProvedorCartao,
  abrirCaixa,
  ativarTerminal,
  criarTerminal,
  fecharCaixa,
  lancarMovimentoDoCaixa,
  lerAjustesDoCaixa,
  salvarAjustesDoCaixa,
  situacaoDoCaixa,
} from "@erp/dominio";
import QRCode from "qrcode";
import { corpoJsonLimitado, corpoTextoLimitado, CORPO_GRANDE_DEMAIS, ipDaRequisicao, json } from "../http";
import { type Parametros, obterBanco, ator, seguro, idDaUrl } from "./base";

// ---------- caixa: sessão (E17 parte 1, decisão 0038) ----------
export const verCaixa = seguro(async (req) => json(await situacaoDoCaixa(obterBanco(), await ator(req))));
// "Abrir o caixa" manda o operador que a tela viu (revisão do PR 784, L-b): sem ele ou com outro, 409 `operador_outro`.
export const abrirOCaixa = seguro(async (req) => json(await abrirCaixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos."), { exigirOperador: true })));
/**
 * Pela API, as ações do caixa que mexem no dinheiro do turno exigem o turno da tela (revisão do PR 784): a aba antiga, com o
 * JavaScript de antes em cache, não o manda e recebe o 409 `turno_outro` (fica bloqueada). A permissão e os dados são
 * conferidos antes.
 */
const COM_TURNO = { exigirTurno: true } as const;
export const lancarNoCaixa = seguro(async (req) => json(await lancarMovimentoDoCaixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), COM_TURNO)));
/**
 * Fechar: antes, pergunta ao banco pelos Pix deste caixa ainda esperando (pago entra agora, neste caixa); o fechamento
 * cancela o resto (decisão 0043). A resposta diz quantos entraram e quantos foram cancelados.
 */
export const fecharOCaixa = seguro(async (req) => {
  const a = await ator(req);
  const corpo = await corpoJsonLimitado(req, 4096, "Dados inválidos.");
  // O turno da tela (aba antiga, revisão do PR 784): com outro turno, não pergunta ao banco pelos Pix; o fechamento recusa.
  // Sem o turno (aba antiga), também não pergunta: o fechamento recusa com `turno_outro`.
  const turnoDaTela = corpo && typeof corpo === "object" && "turno" in corpo ? (corpo as { turno: unknown }).turno : null;
  const pix = await conferirPixAntesDeFechar(obterBanco(), a, obterProvedorPix(), { turnoDaTela });
  const fim = await fecharCaixa(obterBanco(), a, corpo, COM_TURNO);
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
export const receberNoCaixa = seguro(async (req) => json(await receberPagamento(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), COM_TURNO)));
export const quitarContaZerada = seguro(async (req) => json(await quitarSemValor(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), COM_TURNO)));
export const estornarNoCaixa = seguro(async (req) => json(await estornarPagamento(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), COM_TURNO)));
export const descontoNoCaixa = seguro(async (req) => json(await aplicarDesconto(obterBanco(), await ator(req), await corpoJsonLimitado(req, 16384, "Dados inválidos."))));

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
  json(await comQr(await gerarCobrancaPix(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."), obterProvedorPix(), COM_TURNO))),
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
export const quitarFuncionario = seguro(async (req) => json(await quitarContaDoFuncionario(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."), COM_TURNO)));
export const verMeuExtrato = seguro(async (req) => json(await meuExtrato(obterBanco(), await ator(req))));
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
