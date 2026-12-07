/**
 * `pnpm banco:semente`: os dados fictícios (`semear`) e, só aqui, o movimento de exemplo da tela Hoje
 * (decisão 0042, parte 2). Os testes automáticos chamam só `semear`. Nunca roda em produção nem em banco
 * com gente de verdade: a trava (nome do banco e usuários fora da semente) vem antes do `semear`; se ela
 * recusa, o comando avisa e pula tudo, sem parar o `pnpm dev` (em produção, para com erro).
 */
import { banco, criarBanco } from "@erp/banco";
import { SENHA_DE_TESTE, CODIGO_DE_TESTE } from "./index";
import { semearComTrava } from "./semente-movimento";

const db = process.env.DATABASE_URL ? criarBanco() : banco();
// Trava antes de qualquer dado: só banco de teste, ou de desenvolvimento só com os usuários da semente. Se
// recusar, avisa e segue (o `pnpm dev` não para); com NODE_ENV de produção, para com erro.
let feito: { semente: boolean; movimento: boolean };
try {
  feito = await semearComTrava(db);
} finally {
  await db.destroy();
}
if (feito.semente) {
  console.log(`dados fictícios prontos. Logins: um por cargo (ex.: administrador, gerente.geral, gerente, caixa). Senha: ${SENHA_DE_TESTE}`);
  console.log(`Cozinha: código pessoal ${CODIGO_DE_TESTE}. Sócios (dono e gerente.geral) e administrador configuram o segundo fator no primeiro acesso.`);
}
if (feito.movimento) console.log("Tela Hoje e Relatório de vendas: vendas de exemplo de hoje e das 5 semanas antes, um fechamento para conferir, um caixa aberto e um item abaixo do mínimo.");
