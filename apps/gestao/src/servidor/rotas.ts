/**
 * Lógica das rotas da API, separada dos arquivos do Next para poder ser testada
 * chamando o servidor diretamente (sem tela). Toda rota protegida confere a
 * permissão no domínio (exigir), nunca só na tela.
 *
 * Dividida por assunto (faxina, item 61): a rota nova entra no arquivo do assunto, em `rotas/`, e já sai por aqui. Tudo que é
 * `export` lá vira público aqui, então o que é só ajuda fica sem `export` (ou em `rotas/base.ts`).
 */
export { type Parametros, usarBanco, usarBancoDoEnvio } from "./rotas/base";
export * from "./rotas/aparelhos";
export * from "./rotas/cadastros";
export * from "./rotas/calculadoras";
export * from "./rotas/caixa";
export * from "./rotas/cartao-presencial";
export * from "./rotas/clube";
export * from "./rotas/contabil";
export * from "./rotas/entregas";
export * from "./rotas/equipe";
export * from "./rotas/estoque";
export * from "./rotas/financeiro";
export * from "./rotas/financeiro-contas";
export * from "./rotas/financeiro-contas-a-pagar";
export * from "./rotas/financeiro-despesas-fixas";
export * from "./rotas/financeiro-socios";
export * from "./rotas/financeiro-extrato";
export * from "./rotas/financeiro-conciliacao";
export * from "./rotas/financeiro-valores-a-receber";
export * from "./rotas/financeiro-resultado";
export * from "./rotas/fiscal";
export * from "./rotas/importar";
export * from "./rotas/loja-e-site";
export * from "./rotas/paineis";
export * from "./rotas/pedidos";
export * from "./rotas/producao";
export * from "./rotas/saude";
export * from "./rotas/sessao";
export * from "./rotas/totens-pix";
export * from "./rotas/tvs-pendrive";
