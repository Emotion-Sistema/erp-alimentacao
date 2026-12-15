/**
 * A conexão da loja pública com o banco (E27 parte 3, decisão 0059): pelo papel restrito `erp_loja`, que só tem o que a
 * loja online e a mesa usam (packages/banco/src/papeis-regras.ts). Na homologação e no treino, o compose dá à loja um
 * DATABASE_URL já com esse papel; no desenvolvimento (scripts/dev.sh), DATABASE_URL_LOJA (os outros aplicativos continuam
 * no DATABASE_URL). Uma conexão por processo (o Next recarrega módulos em desenvolvimento).
 */
import { criarBanco, urlDoBanco, type Banco } from "@erp/banco";

const global = globalThis as unknown as { __erpBancoDaLoja?: Banco };

export const urlDaLoja = () => process.env.DATABASE_URL_LOJA || urlDoBanco();

export function bancoDaLoja(): Banco {
  global.__erpBancoDaLoja ??= criarBanco(urlDaLoja());
  return global.__erpBancoDaLoja;
}
