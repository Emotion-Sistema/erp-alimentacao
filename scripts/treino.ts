/**
 * Ambiente de treino (E24, decisão 0050): zerar e recriar o banco de treino com os dados fictícios.
 *
 *   tsx scripts/treino.ts zerar                 máquina local (`pnpm treino` e `pnpm treino:zerar`): apaga e recria o
 *                                               banco de DATABASE_URL_TREINO, aplica as migrações, os dados do treino e
 *                                               devolve quem já fez o quê.
 *   tsx scripts/treino.ts guardar -             servidor (`erp treino zerar`): escreve quem já fez o quê (JSON) na
 *                                               saída; o servidor guarda num arquivo dele.
 *   tsx scripts/treino.ts semear [-]            servidor: o banco acabou de nascer (migrações já aplicadas): dados do
 *                                               treino e, com "-", devolve o que foi guardado (JSON lido da entrada).
 *   tsx scripts/treino.ts conferir              confere a trava sem mudar nada (a gestão e o worker conferem ao ligar).
 *
 * A trava vem antes de qualquer mudança: ERP_AMBIENTE=treino (nunca producao), banco com nome de treino e, para
 * apagar, a marca de treino gravada no próprio banco (ou um banco sem ninguém). Não lê nenhum segredo de arquivo.
 */
import { readFileSync } from "node:fs";
import { bancoDeTreinoExiste, criarBanco, recriarBancoDeTreino } from "../packages/banco/src/index";
import { devolverProgressoDoTreino, exigirBancoDoTreino, guardarProgressoDoTreino, LOGINS_DO_TREINO, motivoParaRecusarTreino, SENHA_DO_TREINO, CODIGO_DO_TREINO, type ProgressoGuardado } from "../packages/dominio/src/treino";
import { semearTreino } from "../packages/dominio/src/semente-treino";

const url = process.env.DATABASE_URL_TREINO ?? process.env.DATABASE_URL ?? "";
const [comando, arquivo] = process.argv.slice(2);

function nomeDoBanco(u: string): string {
  if (!URL.canParse(u)) throw new Error("Treino recusado: informe DATABASE_URL_TREINO (ex.: postgres://erp:erp@localhost:5432/erp_treino).");
  return decodeURIComponent(new URL(u).pathname.slice(1));
}

/** Conexão curta (o banco pode nem ter as tabelas ainda). */
async function comBanco<T>(fn: (db: ReturnType<typeof criarBanco>) => Promise<T>): Promise<T> {
  const db = criarBanco(url, 2);
  try {
    return await fn(db);
  } finally {
    await db.destroy();
  }
}

/** O progresso guardado vem pela entrada ("-"); vazio é "nada a devolver". */
function lerGuardado(origem: string | undefined): ProgressoGuardado {
  if (origem !== "-") return [];
  const texto = readFileSync(0, "utf8").trim();
  if (!texto) return [];
  const dados = JSON.parse(texto) as unknown;
  if (!Array.isArray(dados)) throw new Error("A entrada não é o progresso do treino.");
  return dados as ProgressoGuardado;
}

async function semearEDevolver(guardado: ProgressoGuardado): Promise<void> {
  const r = await comBanco(async (db) => {
    const resumo = await semearTreino(db);
    const devolvidas = await devolverProgressoDoTreino(db, guardado);
    return { ...resumo, devolvidas };
  });
  console.log(`treino pronto: ${r.pessoas} pessoas fictícias, ${r.produtosComFicha} produtos com ficha técnica, ${r.pedidos} pedidos em andamento e ${r.entregas} pedidos de entrega para sair.`);
  if (r.devolvidas) console.log(`quem já fez o roteiro continua registrado (${r.devolvidas} marcação(ões) devolvidas).`);
  console.log(`Entre com o login do cargo (ex.: caixa, atendente, cozinheira, gerente). Senha de todos: ${SENHA_DO_TREINO}. Código da cozinha: ${CODIGO_DO_TREINO}.`);
  console.log(`Logins do treino: ${LOGINS_DO_TREINO.join(", ")}.`);
}

/**
 * A semente do treino cifra os CPFs fictícios (decisão 0063) com ERP_CHAVE_SEGREDOS: tem de ser a MESMA chave da gestão
 * do treino. Sem chave, o código usaria a de desenvolvimento e a gestão mostraria todos os CPFs como ilegíveis. Por isso
 * zerar e semear recusam sem a chave, antes de mexer no banco.
 */
function exigirChaveDoTreino(): void {
  if (!process.env.ERP_CHAVE_SEGREDOS)
    throw new Error("Treino recusado: falta ERP_CHAVE_SEGREDOS (a mesma chave da gestão do treino; sem ela os CPFs da semente ficam ilegíveis).");
}

async function principal(): Promise<void> {
  const nome = nomeDoBanco(url);
  if (comando === "zerar" || comando === "semear") exigirChaveDoTreino();
  switch (comando) {
    case "zerar": {
      // Antes de apagar: o ambiente e o nome; se o banco já existe, a marca (ou nenhum usuário).
      const doAmbiente = motivoParaRecusarTreino(process.env, { nome, marcado: true, usuarios: 0 }, "zerar");
      if (doAmbiente) throw new Error(`Treino recusado: ${doAmbiente}.`);
      let guardado: ProgressoGuardado = [];
      if (await bancoDeTreinoExiste(url))
        guardado = await comBanco(async (db) => {
          await exigirBancoDoTreino(db, "zerar");
          return guardarProgressoDoTreino(db);
        });
      await recriarBancoDeTreino(url);
      await semearEDevolver(guardado);
      return;
    }
    case "guardar": {
      if (arquivo !== "-") throw new Error("uso: tsx scripts/treino.ts guardar -");
      const guardado = await comBanco(async (db) => {
        await exigirBancoDoTreino(db, "zerar");
        return guardarProgressoDoTreino(db);
      });
      // Só o JSON na saída (o servidor redireciona para o arquivo); o recado vai para o erro padrão.
      process.stdout.write(JSON.stringify(guardado));
      console.error(`progresso do treino guardado: ${guardado.length} marcação(ões).`);
      return;
    }
    case "semear":
      await semearEDevolver(lerGuardado(arquivo));
      return;
    case "conferir": {
      const b = await comBanco((db) => exigirBancoDoTreino(db, "ligar"));
      console.log(`treino conferido: banco ${b.nome} com a marca de treino.`);
      return;
    }
    default:
      console.error("uso: tsx scripts/treino.ts zerar | guardar - | semear [-] | conferir");
      process.exit(2);
  }
}

try {
  await principal();
} catch (e) {
  // A recusa da trava (e qualquer erro) sai como uma frase, sem a pilha: quem lê é quem cuida do servidor.
  console.error((e as Error).message);
  process.exit(1);
}
