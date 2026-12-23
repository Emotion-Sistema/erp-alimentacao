// Pessoas de teste da homologação (uma por cargo, menos o sócio investidor), todas com a senha de teste. Pode rodar de
// novo: quem já existe não é duplicado. Só na homologação ou no treino (recusa na produção). Regras em
// packages/dominio/src/pessoas-de-teste.ts. Uso (no servidor): erp pessoas-de-teste   (chama este arquivo no contêiner)
import { criarBanco } from "../packages/banco/src/index";
import { ErroDeRegra, NOME_DO_CARGO, prepararPessoasDeTeste, SENHA_DAS_PESSOAS_DE_TESTE, situacaoEscrita } from "../packages/dominio/src/index";

const db = criarBanco(undefined, 2);
try {
  const r = await prepararPessoasDeTeste(db);
  const linhas = [
    ["Nome", "Usuário", "Cargo", "Matrícula", "Código da cozinha", "Situação"],
    ...r.pessoas.map((p) => [p.nome, p.login, p.nomeDoCargo, p.matricula, p.codigo ?? "", situacaoEscrita(p)]),
  ];
  const largura = linhas[0]!.map((_, i) => Math.max(...linhas.map((l) => l[i]!.length)));
  const linha = (l: string[]) => l.map((c, i) => c.padEnd(largura[i]!)).join("  ").trimEnd();
  console.log(`\nPessoas de teste (${r.ambiente === "treino" ? "treino" : "homologação"}, loja "${r.unidade}"):\n`);
  console.log(linha(linhas[0]!));
  console.log(largura.map((n) => "-".repeat(n)).join("  "));
  for (const l of linhas.slice(1)) console.log(linha(l));
  console.log(`\nSenha de todos: ${SENHA_DAS_PESSOAS_DE_TESTE} (não pede troca no primeiro acesso).`);
  console.log("Entre com o usuário (ex.: teste.caixa) ou com a matrícula.");
  const comAutenticador = r.pessoas.filter((p) => p.pedeAutenticador && p.situacao !== "pulado").map((p) => p.login);
  if (comAutenticador.length > 0) {
    console.log(`\nPedem o aplicativo autenticador no primeiro acesso: ${comAutenticador.join(", ")}.`);
    console.log("A homologação está na internet e a senha é conhecida: entre AGORA com esses usuários e configure o autenticador");
    console.log("você mesmo (quem configura primeiro fica com a conta).");
  }
  for (const s of r.semPessoa) console.log(`\nSem pessoa de teste: ${NOME_DO_CARGO[s.cargo]}, porque ${s.motivo}.`);
  const pulados = r.pessoas.filter((p) => p.situacao === "pulado");
  if (pulados.length > 0) console.log(`\nNão mexidos: ${pulados.map((p) => `${p.login} (${p.detalhes.join("; ")})`).join("; ")}.`);
  console.log("\nTudo ficou na auditoria (pelo terminal do servidor). Nada foi apagado.\n");
} catch (e) {
  console.error(`\nNão foi possível: ${e instanceof ErroDeRegra ? e.message : (e as Error).message}\n`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
