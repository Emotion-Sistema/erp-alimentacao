/**
 * Usuários TÉCNICOS: criados por migração para ser o autor de registros sem pessoa (RC-17: tudo com autor e hora), já
 * desligados e sem senha, então nunca entram no sistema. Não são pessoas: não contam como "banco já tem usuários" no
 * primeiro acesso do servidor nem na trava do treino.
 *   - sistema.loja_online: o pedido da loja online (E27, migração 0074, decisão 0057).
 */
export const LOGINS_TECNICOS = ["sistema.loja_online"] as const;
