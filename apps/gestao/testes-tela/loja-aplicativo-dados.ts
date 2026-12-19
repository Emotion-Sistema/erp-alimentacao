/**
 * Dados do teste de tela do aplicativo da loja (E28 parte 2, decisão 0070), pelo caminho de verdade (o domínio, como a
 * gestão e a cozinha fariam). Modos:
 *   preco <nome do produto> <centavos|nulo>   o gerente muda o preço do produto no delivery (nulo: igual ao da loja);
 *   acabou <nome do produto>                  a cozinha marca "acabou";
 *   voltou <nome do produto>                  a cozinha desfaz o "acabou".
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/loja-aplicativo-dados.ts preco X-Bacon 4321
 */
import { criarBanco, sql } from "@erp/banco";
import { entrar, marcarAcabou, marcarVoltou, salvarProduto, SENHA_DE_TESTE, type Ator } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const [modo, nome, valor] = process.argv.slice(2);
const quem = async (login: string): Promise<Ator> => ({ ...(await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" });

try {
  const produto = (await sql<{ id: number }>`SELECT id FROM produto WHERE nome = ${nome ?? ""} ORDER BY id LIMIT 1`.execute(db)).rows[0];
  if (!produto) throw new Error(`Produto não encontrado: ${nome}`);
  if (modo === "preco") {
    const centavos = valor === "nulo" ? null : Number(valor);
    if (centavos !== null && (!Number.isSafeInteger(centavos) || centavos <= 0)) throw new Error("uso: preco <nome> <centavos|nulo>");
    await salvarProduto(db, await quem("gerente.geral"), { id: produto.id, precoDeliveryCentavos: centavos });
  } else if (modo === "acabou") await marcarAcabou(db, await quem("cozinheira"), { produtoId: produto.id, motivo: "Teste de tela" });
  else if (modo === "voltou") await marcarVoltou(db, await quem("cozinheira"), { produtoId: produto.id });
  else throw new Error("uso: preco <nome> <centavos|nulo> | acabou <nome> | voltou <nome>");
  console.log(JSON.stringify({ modo, produto: produto.id }));
} finally {
  await db.destroy();
}
