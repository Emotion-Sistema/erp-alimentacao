/**
 * `pnpm banco:semente`: os dados fictícios (`semear`) e, só aqui, o movimento de exemplo da tela Hoje
 * (decisão 0042, parte 2). Os testes automáticos chamam só `semear`. Nunca roda em produção nem em banco
 * com gente de verdade: a trava (nome do banco e usuários fora da semente) vem antes do `semear`.
 */
import { banco, criarBanco } from "@erp/banco";
import { semear, SENHA_DE_TESTE, CODIGO_DE_TESTE } from "./index";
import { exigirBancoDaSemente, semearMovimentoDeExemplo } from "./semente-movimento";

const db = process.env.DATABASE_URL ? criarBanco() : banco();
// Trava antes de qualquer dado: só banco de teste, ou de desenvolvimento só com os usuários da semente.
try {
  await exigirBancoDaSemente(db);
} catch (e) {
  await db.destroy();
  throw e;
}
await semear(db);
let comMovimento = false;
try {
  await semearMovimentoDeExemplo(db);
  comMovimento = true;
} catch (e) {
  // Banco que não é só de desenvolvimento: não cria o movimento e avisa (o `pnpm dev` continua).
  if (!(e instanceof Error) || !e.message.startsWith("Movimento de exemplo recusado")) throw e;
  console.warn(e.message);
}
console.log(`dados fictícios prontos. Logins: um por cargo (ex.: administrador, gerente.geral, gerente, caixa). Senha: ${SENHA_DE_TESTE}`);
console.log(`Cozinha: código pessoal ${CODIGO_DE_TESTE}. Sócios (dono e gerente.geral) e administrador configuram o segundo fator no primeiro acesso.`);
if (comMovimento) console.log("Tela Hoje: vendas de exemplo de hoje e da semana passada, um fechamento para conferir, um caixa aberto e um item abaixo do mínimo.");
await db.destroy();
