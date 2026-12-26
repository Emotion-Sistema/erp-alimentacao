// Prepara o banco de TESTE antes da suíte: apaga tudo, aplica as migrações e cria os dados
// fictícios com turnos cobrindo o dia todo (os testes rodam a qualquer hora).
// Qual banco pode ser apagado: packages/banco/src/banco-de-teste.ts (sem DATABASE_URL_TESTE para com erro, fora do CI;
// o erp_teste compartilhado só com ERP_TESTE_COMPARTILHADO=1, que o `pnpm teste` liga sozinho).
// O molde dos testes de migração (packages/banco/src/molde-de-teste.ts) é apagado no começo e no fim da rodada: cada rodada
// que testa migração faz o seu.
import { criarBanco, urlDoBancoDeTesteParaPreparar } from "../packages/banco/src/index";
import { apagarMolde } from "../packages/banco/src/molde-de-teste";
import { recriarBancoDeTeste } from "../packages/banco/src/migrar";
import { semear, turnosDoDiaTodo } from "../packages/dominio/src/semente";

export default async function preparar() {
  const url = urlDoBancoDeTesteParaPreparar(process.env);
  process.env.DATABASE_URL_TESTE = url;
  await apagarMolde(url);
  await recriarBancoDeTeste(url);
  const db = criarBanco(url, 2);
  try {
    const { unidadeId } = await semear(db);
    await turnosDoDiaTodo(db, unidadeId);
  } finally {
    await db.destroy();
  }
  return () => apagarMolde(url);
}
