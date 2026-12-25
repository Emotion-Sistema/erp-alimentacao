/**
 * A conexão do totem com o banco (decisão 0066): pelo papel restrito `erp_totem`, que só tem o que o cardápio, o pedido e o
 * pagamento do totem usam (packages/banco/src/papeis-regras.ts, permissoesDoTotem). No servidor, DATABASE_URL_TOTEM (com a
 * senha de ERP_SENHA_TOTEM, só no cofre). Sem ela, o totem fica fora do ar (H6: sem servidor, não vende). Uma conexão por
 * processo (o Next recarrega módulos em desenvolvimento).
 */
import { criarBanco, type Banco } from "@erp/banco";

const global = globalThis as unknown as { __erpBancoDoTotem?: Banco };

export function bancoDoTotem(): Banco | null {
  const url = process.env.DATABASE_URL_TOTEM;
  if (!url) return null;
  global.__erpBancoDoTotem ??= criarBanco(url);
  return global.__erpBancoDoTotem;
}
