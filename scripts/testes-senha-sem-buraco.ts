// Depois de CADA arquivo de teste (setupFiles do vitest.config.ts): a senha do dia do banco de teste da rodada continua
// inteira. Na loja isso é garantido pelo banco (o miolo pedido_senha_dar conta o dia uma vez e avança o contador na mesma
// transação da senha; a chave estrangeira (unidade, dia) da senha para o contador; pedido_senha imutável). Só um teste que
// passa por fora dos gatilhos (session_replication_role = replica, que também desliga as chaves estrangeiras) consegue
// quebrar isso. Quando quebrava, quem caía eram OUTROS arquivos, mais tarde e em cascata: o "sem buraco" do
// senha-do-balcao.teste.ts e do senha-do-dia.teste.ts (falha solta de 29/12/2026; o acompanhe-avisos.teste.ts empurrava uma
// senha de hoje para ontem, corrigido no PR 716). Esta conferência faz cair o PRÓPRIO arquivo que quebrou a sequência.
//   - senha sem contador do seu dia, ou com número acima dele;
//   - dia com contador e quantidade de senhas diferente (um buraco: os números são únicos por unidade e dia). O teto de
//     99.999 fica de fora: passado dele o pedido fica sem senha de propósito (H62), e os testes do teto põem o contador lá.
// Arquivo com banco só dele (abrirBancoSoDoTeste) não é conferido aqui: o que ele faz não chega aos outros.
import { afterAll, beforeAll } from "vitest";
import { criarBanco, sql } from "../packages/banco/src/index";

/** O que está quebrado na senha do dia do banco de teste agora (até 5 linhas; vazio: tudo inteiro). */
async function problemas(): Promise<string[]> {
  const url = process.env.DATABASE_URL_TESTE;
  if (!url) return [];
  const db = criarBanco(url, 1);
  try {
    const r = await sql<{ problema: string }>`
      SELECT format('unidade %s, dia %s: senha %s %s', s.unidade_id, s.dia, s.numero,
                    CASE WHEN c.ultima IS NULL THEN 'sem contador do dia' ELSE format('acima do contador (%s)', c.ultima) END) AS problema
        FROM pedido_senha s LEFT JOIN pedido_senha_dia c USING (unidade_id, dia)
       WHERE c.ultima IS NULL OR s.numero > c.ultima
      UNION ALL
      SELECT format('unidade %s, dia %s: contador em %s e %s senhas (buraco na sequência)', c.unidade_id, c.dia, c.ultima, count(s.pedido_id))
        FROM pedido_senha_dia c LEFT JOIN pedido_senha s USING (unidade_id, dia)
       WHERE c.ultima < 99999
       GROUP BY c.unidade_id, c.dia, c.ultima
      HAVING count(s.pedido_id) <> c.ultima
      LIMIT 5`.execute(db);
    return r.rows.map((x) => x.problema);
  } catch (e) {
    // Banco ainda sem as tabelas da senha (antes da 0123): nada a conferir.
    if ((e as { code?: string }).code === "42P01") return [];
    throw e;
  } finally {
    await db.destroy();
  }
}

// Já chegou quebrada (um arquivo de antes, que já caiu por isto): este não leva a culpa.
let chegouQuebrada = false;
beforeAll(async () => {
  chegouQuebrada = (await problemas()).length > 0;
});
afterAll(async () => {
  if (chegouQuebrada) return;
  const p = await problemas();
  if (p.length)
    throw new Error(
      `Este arquivo de teste deixou a senha do dia quebrada no banco de teste da rodada (os outros arquivos caem depois, em cascata): ${p.join("; ")}. ` +
        "Não mexa em pedido_senha nem em pedido_senha_dia por fora dos gatilhos; para outro dia, ande o relógio da loja (o fuso da unidade) ou use um banco só do arquivo.",
    );
});
