/**
 * Dados do teste de tela do "Acompanhe" público sem conta (decisão 0076), pelo caminho de verdade (o domínio, como o
 * atendente faria). Modo:
 *   novo [quantos]   pedidos de balcão (um tipo de produção novo, só deles: a posição na fila é exata), enviados à cozinha,
 *                    com a senha do dia e o link do Acompanhe. A senha do balcão nasce pelo gatilho do PR 1 (0155), que ainda
 *                    não está na main: aqui, pelo miolo (pedido_senha_dar, a mesma função que os gatilhos chamam).
 * Saída: [{ pedidoId, senha, segredo }]. Os outros passos (a cozinha, Peguei e Entregue) estão em loja-acompanhar-dados.ts.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/acompanhe-dados.ts novo 2
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import { abrirPedido, entrar, enviarRodada, lancarItem, linkDoAcompanhe, salvarCategoria, salvarProduto, salvarTipoDeProducao, SENHA_DE_TESTE, type Ator } from "@erp/dominio";
import { textoDaSenha } from "@erp/dominio/pedidos";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const [modo, quantos] = process.argv.slice(2);
const quem = async (login: string): Promise<Ator> => ({ ...(await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" });

try {
  if (modo !== "novo") throw new Error("uso: novo [quantos]");
  const gerente = await quem("gerente.geral");
  const atendente = await quem("atendente");
  const s = randomUUID().slice(0, 6);
  const cat = (await salvarCategoria(db, gerente, { nome: `Acompanhe tela ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa Acompanhe tela ${s}`, area: "cozinha" })).id;
  const produtoId = (await salvarProduto(db, gerente, { nome: `Café Acompanhe tela ${s}`, categoriaId: cat, precoCentavos: 1590, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
  const saida: { pedidoId: number; senha: string; segredo: string }[] = [];
  for (let i = 0; i < Math.max(1, Number(quantos ?? 1)); i++) {
    const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Escondido Tela" })).pedidoId;
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1, observacao: "Observação escondida da tela" });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const n = (await sql<{ n: number }>`SELECT pedido_senha_dar(${pedidoId}, (SELECT enviada_em FROM pedido_rodada WHERE id = ${rodadaId})) AS n`.execute(db)).rows[0]!.n;
    saida.push({ pedidoId, senha: textoDaSenha(n), segredo: (await linkDoAcompanhe(db, pedidoId))! });
  }
  console.log(JSON.stringify(saida));
} finally {
  await db.destroy();
}
