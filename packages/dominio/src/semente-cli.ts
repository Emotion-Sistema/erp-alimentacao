/**
 * `pnpm banco:semente`: os dados fictícios (`semear`) e, só aqui, o movimento de exemplo da tela Hoje
 * (decisão 0042, parte 2). Os testes automáticos chamam só `semear`. Nunca roda em produção.
 */
import { banco, criarBanco } from "@erp/banco";
import { semear, SENHA_DE_TESTE, CODIGO_DE_TESTE } from "./index";
import { semearMovimentoDeExemplo } from "./semente-movimento";

const db = process.env.DATABASE_URL ? criarBanco() : banco();
await semear(db);
await semearMovimentoDeExemplo(db);
console.log(`dados fictícios prontos. Logins: um por cargo (ex.: administrador, gerente.geral, gerente, caixa). Senha: ${SENHA_DE_TESTE}`);
console.log(`Cozinha: código pessoal ${CODIGO_DE_TESTE}. Sócios (dono e gerente.geral) e administrador configuram o segundo fator no primeiro acesso.`);
console.log("Tela Hoje: vendas de exemplo de hoje e da semana passada, um fechamento para conferir, um caixa aberto e um item abaixo do mínimo.");
await db.destroy();
