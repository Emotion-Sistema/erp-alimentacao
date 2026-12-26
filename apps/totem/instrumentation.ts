/**
 * Roda uma vez quando o servidor do totem liga (Next.js). Confere a unidade deste servidor (ERP_TOTEM_UNIDADE; 3ª revisão do
 * PR T2a, BAIXO 7): valor inválido, obrigatória e ausente na produção, ou unidade que não existe no banco, e o servidor NÃO
 * sobe (a mensagem diz o que fazer). Sem banco configurado (só a tela com a fonte fictícia), nada a conferir.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { bancoDoTotem } = await import("./servidor/banco");
  const { conferirUnidadeAoLigar, unidadeDoServidor } = await import("./servidor/rotas");
  try {
    const db = bancoDoTotem();
    if (db) await conferirUnidadeAoLigar(db);
    else unidadeDoServidor();
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: `totem: o servidor não sobe. ${(e as Error).message}` }));
    process.exit(1);
  }
}
