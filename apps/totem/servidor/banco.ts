/**
 * A conexão do totem com o banco (decisão 0066): pelo papel restrito `erp_totem`, que só tem o que o cardápio, o pedido e o
 * pagamento do totem usam (packages/banco/src/papeis-regras.ts, permissoesDoTotem). Na homologação, o compose dá ao contêiner
 * do totem um DATABASE_URL já com esse papel (senha ERP_SENHA_TOTEM, só no servidor); no desenvolvimento (scripts/dev.sh),
 * DATABASE_URL_TOTEM (os outros aplicativos continuam no DATABASE_URL). Sem nenhum, o totem fica fora do ar (H6). Uma conexão
 * por processo (o Next recarrega módulos em desenvolvimento).
 */
import { criarBanco, type Banco } from "@erp/banco";

const global = globalThis as unknown as { __erpBancoDoTotem?: Banco };

export function bancoDoTotem(): Banco | null {
  const url = process.env.DATABASE_URL_TOTEM || process.env.DATABASE_URL;
  if (!url) return null;
  global.__erpBancoDoTotem ??= criarBanco(url);
  return global.__erpBancoDoTotem;
}
