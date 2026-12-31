/**
 * Dados FICTÍCIOS do teste de tela das pendências de outro operador (L3 da revisão do PR 818): uma conta de banco inventada (o
 * administrador cadastra pelo domínio), para o formulário do Movimento dos sócios ter onde escolher. Nada de conta a pagar.
 * Escreve o resultado em JSON na última linha.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/pendencias-dados.ts
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import { entrar, salvarContaFinanceira, SENHA_DE_TESTE } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
try {
  const adm = { ...(await entrar(db, { login: "administrador", senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, segundoFator: "ok" as const };
  const banco = `Banco das pendências ${randomUUID().slice(0, 5)}`;
  await salvarContaFinanceira(db, adm, { tipo: "banco", nome: banco, instituicao: "Banco fictício" });
  const ids = (await sql<{ login: string; id: number }>`SELECT login, id FROM usuario WHERE login IN ('financeiro', 'gerente.geral', 'dono')`.execute(db)).rows;
  console.log(JSON.stringify({ banco, usuarios: Object.fromEntries(ids.map((u) => [u.login, u.id])) }));
} finally {
  await db.destroy();
}
