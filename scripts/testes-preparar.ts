// Prepara o banco de TESTE antes da suíte: apaga tudo, aplica as migrações e cria os dados
// fictícios com turnos cobrindo o dia todo (os testes rodam a qualquer hora).
// Qual banco pode ser apagado: packages/banco/src/banco-de-teste.ts (sem DATABASE_URL_TESTE para com erro, fora do CI;
// o erp_teste compartilhado só com ERP_TESTE_COMPARTILHADO=1, que o `pnpm teste` liga sozinho).
// O molde dos bancos de teste (packages/banco/src/molde-de-teste.ts) é apagado no começo e no fim da rodada: cada rodada
// que precisa de cópia faz o seu.
import { criarBanco, urlDoBancoDeTesteParaPreparar } from "../packages/banco/src/index";
import { apagarMolde } from "../packages/banco/src/molde-de-teste";
import { recriarBancoDeTeste } from "../packages/banco/src/migrar";
import { semear, turnosDoDiaTodo } from "../packages/dominio/src/semente";
import { gerenteDaGuarda, resumoDosVazamentos, vazamentosDaAuditoria } from "../packages/dominio/testes/guarda-auditoria";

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
  return async () => {
    await apagarMolde(url);
    await guardaDaAuditoria(url);
  };
}

/**
 * Guarda da auditoria sem o financeiro (decisão 0011): no fim da rodada, a auditoria que os testes gravaram é lida como o
 * gerente (sem `financeiro.ver`); dinheiro num par ação e alvo fora da lista aprovada (packages/dominio/testes/
 * guarda-auditoria.ts) faz a rodada falhar, com a lista do que vazou. Falha no fim não aparece como teste vermelho: por
 * isso a mensagem começa com "GUARDA DA AUDITORIA" e a saída do vitest vira 1.
 * Limite: lê só este banco (o principal da rodada). Os arquivos com banco só deles (comBancoSoDoTeste, abrirBancoSoDoTeste:
 * cerca de 36 hoje) não são lidos.
 */
async function guardaDaAuditoria(url: string) {
  const db = criarBanco(url, 2);
  try {
    const gerente = await gerenteDaGuarda(db);
    if (!gerente) throw new Error("sem o gerente da semente no banco de teste");
    const vazou = await vazamentosDaAuditoria(db, gerente);
    if (vazou.length) {
      console.error(
        `\nGUARDA DA AUDITORIA: o gerente (sem financeiro.ver) vê dinheiro em ${vazou.length} registro(s) fora da lista aprovada.\n` +
          "Esconda na auditoria (packages/dominio/src/consultas.ts) ou aprove o par em packages/dominio/testes/guarda-auditoria.ts, com a decisão:\n  " +
          resumoDosVazamentos(vazou).join("\n  "),
      );
      process.exitCode = 1;
    }
  } catch (e) {
    console.error(`\nGUARDA DA AUDITORIA: não rodou (${e instanceof Error ? e.message : String(e)}).`);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}
