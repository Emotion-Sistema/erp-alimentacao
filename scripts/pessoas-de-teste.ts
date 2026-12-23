// Pessoas de teste da homologação (uma por cargo, menos o sócio investidor), todas com a senha que quem roda digita aqui
// (duas vezes, sem aparecer na tela; a senha nunca fica no código, que é público). Pode rodar de novo: quem já existe não
// é duplicado. Só na homologação (recusa na produção). Regras em packages/dominio/src/pessoas-de-teste.ts.
// Uso (no servidor): erp pessoas-de-teste   (chama este arquivo no contêiner, com o terminal)
// Sem terminal (o ensaio da homologação), lê a senha e a confirmação das duas primeiras linhas da entrada.
import { createInterface } from "node:readline";
import { criarBanco } from "../packages/banco/src/index";
import { ErroDeRegra, motivoParaRecusarPessoasDeTeste, motivoParaRecusarSenhaDeTeste, NOME_DO_CARGO, prepararPessoasDeTeste, SENHA_MINIMO, situacaoEscrita } from "../packages/dominio/src/index";

/** A senha, digitada duas vezes. No terminal, sem eco e repetindo até dar certo; sem terminal, uma tentativa só. */
async function lerSenha(): Promise<string> {
  const pedido = `Senha das pessoas de teste (pelo menos ${SENHA_MINIMO} caracteres; não aparece na tela): `;
  if (!process.stdin.isTTY) {
    let texto = "";
    for await (const parte of process.stdin) texto += String(parte);
    const [senha = "", confirma = ""] = texto.split(/\r?\n/);
    const motivo = motivoParaRecusarSenhaDeTeste(senha);
    if (motivo) throw new ErroDeRegra("dados_invalidos", motivo);
    if (senha !== confirma) throw new ErroDeRegra("dados_invalidos", "As duas senhas não são iguais.");
    return senha;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let calado = false;
  // Enquanto `calado`, o que a pessoa digita não aparece (como no primeiro acesso).
  const escrever = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput.bind(rl);
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (!calado || s.includes("\n")) escrever(calado ? "\n" : s);
  };
  const perguntar = (texto: string) =>
    new Promise<string>((ok) => {
      rl.question(texto, (r) => {
        calado = false;
        ok(r);
      });
      calado = true;
    });
  try {
    for (;;) {
      const senha = await perguntar(pedido);
      const motivo = motivoParaRecusarSenhaDeTeste(senha);
      if (motivo) {
        console.log(motivo);
        continue;
      }
      if ((await perguntar("Digite a senha de novo: ")) === senha) return senha;
      console.log("As duas senhas não são iguais. Vamos de novo.");
    }
  } finally {
    rl.close();
  }
}

const db = criarBanco(undefined, 2);
try {
  // A trava do ambiente antes de pedir a senha (prepararPessoasDeTeste confere de novo).
  const recusa = motivoParaRecusarPessoasDeTeste(process.env);
  if (recusa) throw new ErroDeRegra("sem_permissao", `Recusado: ${recusa}.`);
  console.log("\nPessoas de teste: uma por cargo (menos o sócio investidor), todas com a mesma senha.\n");
  const r = await prepararPessoasDeTeste(db, await lerSenha());
  const linhas = [
    ["Nome", "Usuário", "Cargo", "Matrícula", "Código da cozinha", "Situação"],
    ...r.pessoas.map((p) => [p.nome, p.login, p.nomeDoCargo, p.matricula, p.codigo ?? "", situacaoEscrita(p)]),
  ];
  const largura = linhas[0]!.map((_, i) => Math.max(...linhas.map((l) => l[i]!.length)));
  const linha = (l: string[]) => l.map((c, i) => c.padEnd(largura[i]!)).join("  ").trimEnd();
  console.log(`\nPessoas de teste (homologação, loja "${r.unidade}"):\n`);
  console.log(linha(linhas[0]!));
  console.log(largura.map((n) => "-".repeat(n)).join("  "));
  for (const l of linhas.slice(1)) console.log(linha(l));
  console.log("\nSenha de todos: a que você digitou (não pede troca no primeiro acesso).");
  console.log("Entre com o usuário (ex.: teste.caixa) ou com a matrícula.");
  const comAutenticador = r.pessoas.filter((p) => p.pedeAutenticador && p.situacao !== "pulado").map((p) => p.login);
  if (comAutenticador.length > 0) {
    console.log(`\nPedem o aplicativo autenticador no primeiro acesso: ${comAutenticador.join(", ")}.`);
    console.log("A homologação está na internet: entre AGORA com esses usuários e configure o autenticador você mesmo");
    console.log("(quem configura primeiro fica com a conta). O Programador de teste começa na quarentena de 24 h.");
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
