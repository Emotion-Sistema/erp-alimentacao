/**
 * Dados dos testes de tela da conta a pagar do motoboy (E30 PR 8), pelo caminho de verdade (o domínio), no banco de teste:
 * - `regra <centavos>`: o sócio gerente salva a regra "valor fixo por entrega" (a não entregue não conta);
 * - sem argumento: uma volta do worker (`lancarPrestacoesDosMotoboys`), como ele faria de 5 em 5 minutos.
 * Escreve o resultado em JSON. Só dados fictícios.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/motoboys-contas-dados.ts [regra 700]
 */
import { criarBanco } from "@erp/banco";
import { entrar, lancarPrestacoesDosMotoboys, salvarRegraDoMotoboy, SENHA_DE_TESTE } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const [modo, valor] = process.argv.slice(2);
try {
  if (modo === "regra") {
    // Só aqui (dados de teste) o segundo fator conta como confirmado: a tela o pede de verdade.
    const socio = { ...(await entrar(db, { login: "gerente.geral", senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" as const };
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: Number(valor), contaNaoEntregue: false });
    console.log(JSON.stringify({ regra: Number(valor) }));
  } else console.log(JSON.stringify(await lancarPrestacoesDosMotoboys(db)));
} finally {
  await db.destroy();
}
