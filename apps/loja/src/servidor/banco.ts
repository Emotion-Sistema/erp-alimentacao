/**
 * A conexão da loja pública com o banco (E27 parte 3, decisão 0059): pelo papel restrito `erp_loja`, que só tem o que a
 * loja online e a mesa usam (packages/banco/src/papeis-regras.ts). Na homologação e no treino, o compose dá à loja um
 * DATABASE_URL já com esse papel; no desenvolvimento (scripts/dev.sh), DATABASE_URL_LOJA (os outros aplicativos continuam
 * no DATABASE_URL). Três filas de conexões por processo, todas no mesmo papel e criadas uma vez só (o Next recarrega módulos
 * em desenvolvimento): a geral (`bancoDaLoja`, ERP_BANCO_CONEXOES, padrão 10), a das fotos (`bancoDasFotosDaLoja`, 1) e a do
 * envio (`bancoDoEnvioDaLoja`, ERP_BANCO_CONEXOES_ENVIO, padrão 4; plano G3, PR 2). Somadas, cabem no limite do papel
 * erp_loja (`conexoesDaLoja`).
 */
import { conexoesDoBanco, criarBanco, ESPERA_DA_FILA_DO_ENVIO_MS, LIMITE_DE_CONEXOES_DA_LOJA, urlDoBanco, type Banco } from "@erp/banco";

const global = globalThis as unknown as { __erpBancoDaLoja?: Banco; __erpBancoDasFotosDaLoja?: Banco; __erpBancoDoEnvioDaLoja?: Banco };

export const urlDaLoja = () => process.env.DATABASE_URL_LOJA || urlDoBanco();

/** A fila das fotos: 1 conexão (bancoDasFotosDaLoja). */
const CONEXOES_DAS_FOTOS = 1;

/**
 * Quantas conexões cada fila da loja abre (ERP_BANCO_CONEXOES e ERP_BANCO_CONEXOES_ENVIO; plano G3, PR 2). As três filas
 * juntas (a geral, a das fotos e a do envio) têm de caber no limite do papel erp_loja (LIMITE_DE_CONEXOES_DA_LOJA, 20):
 * passando, o PostgreSQL recusaria conexões no meio do pico ("too many connections for role"). Valor inválido ou soma
 * acima do limite: erro com a frase do que fazer; o instrumentation.ts não deixa a loja subir.
 */
export function conexoesDaLoja(env: Record<string, string | undefined> = process.env): { geral: number; fotos: number; envio: number } {
  const c = { ...conexoesDoBanco(env), fotos: CONEXOES_DAS_FOTOS };
  const soma = c.geral + c.fotos + c.envio;
  if (soma > LIMITE_DE_CONEXOES_DA_LOJA)
    throw new Error(
      `As conexões da loja somam ${soma} (ERP_BANCO_CONEXOES ${c.geral} + fotos ${c.fotos} + ERP_BANCO_CONEXOES_ENVIO ${c.envio}), acima das ${LIMITE_DE_CONEXOES_DA_LOJA} do papel erp_loja. Diminua uma delas.`,
    );
  return c;
}

export function bancoDaLoja(): Banco {
  global.__erpBancoDaLoja ??= criarBanco(urlDaLoja(), conexoesDaLoja().geral);
  return global.__erpBancoDaLoja;
}

/**
 * A fila própria do envio da loja (plano G3, PR 2; decisão 0027): poucas conexões, no mesmo papel erp_loja, só para a
 * transação do "Pagar" (que reserva o estoque). Espera no máximo 5 s por uma conexão livre; passou disso, "Muitos pedidos
 * ao mesmo tempo. Toque em Pagar de novo.", sem nada gravado. Na disputa pelo mesmo item, o cardápio, a mesa pelo QR e o
 * acompanhamento seguem na fila geral.
 */
export function bancoDoEnvioDaLoja(): Banco {
  global.__erpBancoDoEnvioDaLoja ??= criarBanco(urlDaLoja(), conexoesDaLoja().envio, { esperaPorConexaoMs: ESPERA_DA_FILA_DO_ENVIO_MS });
  return global.__erpBancoDoEnvioDaLoja;
}

/**
 * A fila própria das fotos do cardápio (ideia 27, revisão do PR 394), como a do site: 1 conexão só, no mesmo papel erp_loja.
 * As fotos fazem fila nela e nunca tomam a vez do carrinho, do pedido e do pagamento (a fila geral, ERP_BANCO_CONEXOES).
 */
export function bancoDasFotosDaLoja(): Banco {
  global.__erpBancoDasFotosDaLoja ??= criarBanco(urlDaLoja(), CONEXOES_DAS_FOTOS);
  return global.__erpBancoDasFotosDaLoja;
}
