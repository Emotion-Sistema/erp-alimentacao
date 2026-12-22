/**
 * Ambiente de treino (E24, decisão 0050). O treino é uma INSTÂNCIA SEPARADA do sistema (gestão, loja e worker
 * próprios) ligada a um BANCO SEPARADO (nome terminado em "treino", ex.: erp_treino), com dados fictícios. Nada do
 * treino chega à operação real: outro banco (outro estoque, outra cozinha, outros pedidos), Pix e nota fiscal só no
 * simulador (pix-provedor.ts e fiscal-emissor.ts recusam qualquer outro provedor com ERP_AMBIENTE=treino).
 *
 * A trava (igual à dos simuladores): o treino só liga com ERP_AMBIENTE=treino, e nunca com ERP_AMBIENTE=producao.
 * Ao ligar (gestão, loja, worker) e ao zerar, o banco é conferido: nome de banco de treino, a marca de treino gravada
 * no próprio banco (tabela treino_ambiente, migração 0067). Para zerar um banco ainda sem a marca, ele não pode ter
 * nenhum usuário (um banco com gente e sem a marca pode ser o real). Qualquer dúvida recusa: um treino apontado por
 * engano para o banco real não sobe nem apaga nada.
 */
import { sql, type Banco } from "@erp/banco";
import { ErroDeRegra } from "./erros";
import { CARGOS, NOME_DO_CARGO, pode, type Cargo } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { ROTEIROS, roteiroDoCargo } from "./treino-roteiros";
import { LOGINS_TECNICOS } from "./usuarios-tecnicos";

/** Nome do banco de treino: termina em "treino" (erp_treino) ou, nos testes automáticos, em "treino_teste". */
export const NOME_DE_BANCO_DE_TREINO = /^[a-z0-9_]*treino(_teste)?$/;

/** Senha de todas as pessoas fictícias do treino (impressa nos roteiros; o treino não tem nada de verdade). */
export const SENHA_DO_TREINO = "treino1234";
/**
 * O terminal do fechamento semeado para o gerente conferir (decisão 0069): só do treino e desativado depois da semente,
 * para nenhum aluno abrir nele (o caixa seguinte de um terminal deixa o anterior cego).
 */
export const TERMINAL_DO_FECHAMENTO_DO_TREINO = "Caixa do treino";
/** Código pessoal do tablet da cozinha no treino (cozinheiras e auxiliares). */
export const CODIGO_DO_TREINO = "2580";

export type PessoaDoTreino = { login: string; nome: string; cargo: Cargo };

/**
 * Pessoas FICTÍCIAS do treino: uma por cargo, com o login da semente (o cargo com "_" trocado por "."), e mais duas
 * para quem treina junto no mesmo cargo (caixa, atendente) e uma segunda cozinheira. O nome diz o cargo e "Treino":
 * nenhum nome de funcionário de verdade (decisão 0050, hipótese H4).
 */
export const PESSOAS_DO_TREINO: readonly PessoaDoTreino[] = [
  ...CARGOS.map((cargo) => ({ login: cargo.replace("_", "."), nome: `${NOME_DO_CARGO[cargo]} Treino`, cargo })),
  { login: "caixa2", nome: "Caixa Treino 2", cargo: "caixa" },
  { login: "caixa3", nome: "Caixa Treino 3", cargo: "caixa" },
  { login: "atendente2", nome: "Atendente Treino 2", cargo: "atendente" },
  { login: "atendente3", nome: "Atendente Treino 3", cargo: "atendente" },
  { login: "cozinheira2", nome: "Cozinheira Treino 2", cargo: "cozinheira" },
];
export const LOGINS_DO_TREINO: readonly string[] = PESSOAS_DO_TREINO.map((p) => p.login);

export type AmbienteDoTreino = Partial<Record<"ERP_AMBIENTE" | "NODE_ENV", string>>;

/** Este servidor é o do treino? Só pela configuração (nunca pelo que a tela diz). */
export function ehTreino(env: AmbienteDoTreino = process.env as AmbienteDoTreino): boolean {
  return env.ERP_AMBIENTE === "treino";
}

export type BancoConferido = { nome: string; marcado: boolean; usuarios: number };

/**
 * Motivo para RECUSAR o treino neste ambiente e neste banco; nulo quando pode. `zerar`: o comando que recria o banco
 * (ainda sem a marca, e o banco pode estar vazio); `ligar`: a gestão, a loja e o worker subindo (a marca é exigida).
 */
export function motivoParaRecusarTreino(env: AmbienteDoTreino, banco: BancoConferido, momento: "ligar" | "zerar"): string | null {
  if (env.ERP_AMBIENTE === "producao") return "ERP_AMBIENTE=producao: o treino nunca liga na produção";
  if (env.ERP_AMBIENTE !== "treino") return "o treino só liga com ERP_AMBIENTE=treino";
  if (!NOME_DE_BANCO_DE_TREINO.test(banco.nome)) return `o banco "${banco.nome}" não é de treino (o nome precisa terminar em "treino", ex.: erp_treino)`;
  if (banco.marcado) return null;
  if (momento === "ligar") return `o banco "${banco.nome}" não tem a marca de treino (rode "pnpm treino" ou "erp treino zerar")`;
  if (banco.usuarios > 0) return `o banco "${banco.nome}" tem ${banco.usuarios} usuário(s) e não tem a marca de treino (pode ser o banco real)`;
  return null;
}

/**
 * Lê do banco de verdade o que a trava confere: o nome, a marca e quantos usuários ele tem. As pessoas só são contadas
 * para zerar um banco sem a marca (é o único caso em que o número decide): ao ligar, a gestão, a loja e o worker só
 * olham a marca, e a loja (papel erp_loja, decisão 0059) nem lê o login da equipe.
 */
export async function lerBancoDoTreino(db: Banco, momento: "ligar" | "zerar" = "zerar"): Promise<BancoConferido> {
  const r = (
    await sql<{ nome: string; tem_tabela: boolean; tem_usuario: boolean }>`
      SELECT current_database() AS nome, to_regclass('public.treino_ambiente') IS NOT NULL AS tem_tabela,
        to_regclass('public.usuario') IS NOT NULL AS tem_usuario`.execute(db)
  ).rows[0]!;
  const marcado = r.tem_tabela ? (await sql<{ n: number }>`SELECT count(*)::int AS n FROM treino_ambiente`.execute(db)).rows[0]!.n > 0 : false;
  // Os usuários técnicos (migração, desligados e sem senha) não são pessoas: não contam.
  const usuarios = r.tem_usuario && !marcado && momento === "zerar"
    ? (await sql<{ n: number }>`SELECT count(*)::int AS n FROM usuario WHERE login <> ALL(${[...LOGINS_TECNICOS]}::text[])`.execute(db)).rows[0]!.n
    : 0;
  return { nome: r.nome, marcado, usuarios };
}

/** A trava: recusa com o motivo (erro) ou devolve o que conferiu. */
export async function exigirBancoDoTreino(db: Banco, momento: "ligar" | "zerar", env: AmbienteDoTreino = process.env as AmbienteDoTreino): Promise<BancoConferido> {
  // O ambiente primeiro: com ERP_AMBIENTE=producao nem consulta o banco.
  const doAmbiente = motivoParaRecusarTreino(env, { nome: "erp_treino", marcado: true, usuarios: 0 }, momento);
  if (doAmbiente) throw new Error(`Treino recusado: ${doAmbiente}.`);
  const banco = await lerBancoDoTreino(db, momento);
  const motivo = motivoParaRecusarTreino(env, banco, momento);
  if (motivo) throw new Error(`Treino recusado: ${motivo}.`);
  return banco;
}

/** Grava a marca de treino neste banco (só o comando de zerar; o gatilho da migração 0067 recusa fora do treino). */
export async function marcarBancoDeTreino(db: Banco): Promise<void> {
  await sql`INSERT INTO treino_ambiente (id, banco) VALUES (1, current_database()) ON CONFLICT (id) DO NOTHING`.execute(db);
}

// ------------------------------------------------------------------ roteiros: marcar e acompanhar

/** Toda rota do treino: só existe no servidor de treino (fora dele, responde como se não existisse). */
function exigirServidorDeTreino(): void {
  if (!ehTreino()) throw new ErroDeRegra("nao_encontrado", "O roteiro de treino só existe no ambiente de treino.");
}

function exigirDentro(ator: Ator | null): asserts ator is Ator {
  if (!ator) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  if (ator.segundoFator === "pendente") throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
}

export type TarefaMarcada = { codigo: string; titulo: string; feita: boolean; em: string | null };
export type MeuTreino = {
  cargo: string;
  nomeDoCargo: string;
  /** Nulo: o cargo ativo não tem roteiro (ex.: motoboy, contador). */
  roteiro: { titulo: string; tarefas: TarefaMarcada[]; feitas: number; total: number; completoEm: string | null } | null;
};

/** Última marcação de cada tarefa (feita ou desfeita) da pessoa no cargo. */
async function marcacoes(db: Banco, usuarioId: number, cargo: string): Promise<Map<string, { feita: boolean; em: string }>> {
  const r = await sql<{ tarefa: string; feita: boolean; em: string }>`
    SELECT DISTINCT ON (tarefa) tarefa, feita, to_char(em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS em
    FROM treino_registro WHERE usuario_id = ${usuarioId} AND cargo = ${cargo} ORDER BY tarefa, id DESC`.execute(db);
  return new Map(r.rows.map((x) => [x.tarefa, { feita: x.feita, em: x.em }]));
}

/** O roteiro do cargo ativo, com o que a pessoa já marcou. */
export async function meuTreino(db: Banco, ator: Ator | null): Promise<MeuTreino> {
  exigirServidorDeTreino();
  exigirDentro(ator);
  const cargo = ator.cargoAtivo ?? "";
  const nomeDoCargo = (NOME_DO_CARGO as Record<string, string>)[cargo] ?? cargo;
  const roteiro = roteiroDoCargo(cargo);
  if (!roteiro) return { cargo, nomeDoCargo, roteiro: null };
  const m = await marcacoes(db, ator.usuarioId, cargo);
  const tarefas = roteiro.tarefas.map((t) => ({ codigo: t.codigo, titulo: t.titulo, feita: m.get(t.codigo)?.feita ?? false, em: m.get(t.codigo)?.feita ? m.get(t.codigo)!.em : null }));
  const feitas = tarefas.filter((t) => t.feita).length;
  const completoEm = feitas === tarefas.length ? await quandoCompletou(db, ator.usuarioId, cargo, tarefas.map((t) => t.codigo)) : null;
  return { cargo, nomeDoCargo, roteiro: { titulo: roteiro.titulo, tarefas, feitas, total: tarefas.length, completoEm } };
}

/** Quando a última tarefa que ainda vale foi marcada (o roteiro ficou completo). */
async function quandoCompletou(db: Banco, usuarioId: number, cargo: string, tarefas: string[]): Promise<string | null> {
  const r = await sql<{ em: string | null }>`
    SELECT to_char(max(em) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS em FROM (
      SELECT DISTINCT ON (tarefa) tarefa, feita, em FROM treino_registro
      WHERE usuario_id = ${usuarioId} AND cargo = ${cargo} AND tarefa = ANY(${tarefas}::text[]) ORDER BY tarefa, id DESC) x
    WHERE feita`.execute(db);
  return r.rows[0]?.em ?? null;
}

/**
 * Marca (feita = true) ou desmarca uma tarefa do roteiro do cargo ATIVO. Nada se apaga: cada toque é uma linha nova,
 * com quem, o cargo e a hora (RC-17). Tocar de novo no mesmo estado não grava nada.
 */
export async function marcarTarefaDoTreino(db: Banco, ator: Ator | null, dados: unknown): Promise<MeuTreino> {
  exigirServidorDeTreino();
  exigirDentro(ator);
  const d = dados as { tarefa?: unknown; feita?: unknown } | null;
  if (!d || typeof d !== "object" || typeof d.tarefa !== "string" || typeof d.feita !== "boolean" || Object.keys(d).length !== 2)
    throw new ErroDeRegra("dados_invalidos", "Escolha uma tarefa do seu roteiro.");
  const cargo = ator.cargoAtivo ?? "";
  const roteiro = roteiroDoCargo(cargo);
  if (!roteiro || !roteiro.tarefas.some((t) => t.codigo === d.tarefa)) throw new ErroDeRegra("dados_invalidos", "Esta tarefa não é do roteiro do seu cargo.");
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`treino:${ator.usuarioId}:${cargo}:${d.tarefa}`}))`.execute(trx);
    const agora = (await marcacoes(trx, ator.usuarioId, cargo)).get(d.tarefa as string)?.feita ?? false;
    if (agora === d.feita) return;
    await sql`INSERT INTO treino_registro (usuario_id, cargo, tarefa, feita) VALUES (${ator.usuarioId}, ${cargo}, ${d.tarefa}, ${d.feita})`.execute(trx);
  });
  return meuTreino(db, ator);
}

export type PessoaNoTreino = { login: string; nome: string; feitas: number; completoEm: string | null };
export type CargoNoTreino = { cargo: string; nomeDoCargo: string; titulo: string; total: number; pessoas: PessoaNoTreino[]; completo: boolean };

/**
 * Quem já fez o roteiro, cargo por cargo ("pronto quando cada cargo fez seu roteiro"). Para quem cuida dos
 * funcionários (`usuarios.ver`: sócios, administrador, gerente e supervisor). Mostra só os logins fictícios do treino e
 * a hora: nada de dado real.
 */
export async function acompanhamentoDoTreino(db: Banco, ator: Ator | null): Promise<CargoNoTreino[]> {
  // A permissão primeiro (a recusa fica na auditoria em qualquer servidor); fora do treino, a rota não existe.
  await exigir(db, ator, "usuarios.ver", { tipo: "treino" });
  exigirServidorDeTreino();
  const linhas = (
    await sql<{ cargo: string; tarefa: string; feita: boolean; em: string; login: string; nome: string }>`
      SELECT DISTINCT ON (r.usuario_id, r.cargo, r.tarefa) r.cargo, r.tarefa, r.feita,
        to_char(r.em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS em, u.login, u.nome
      FROM treino_registro r JOIN usuario u ON u.id = r.usuario_id
      ORDER BY r.usuario_id, r.cargo, r.tarefa, r.id DESC`.execute(db)
  ).rows;
  return ROTEIROS.map((roteiro) => {
    const codigos = new Set(roteiro.tarefas.map((t) => t.codigo));
    const porPessoa = new Map<string, { nome: string; feitas: string[] }>();
    for (const l of linhas) {
      if (l.cargo !== roteiro.cargo || !codigos.has(l.tarefa)) continue;
      const p = porPessoa.get(l.login) ?? { nome: l.nome, feitas: [] };
      if (l.feita) p.feitas.push(l.em);
      porPessoa.set(l.login, p);
    }
    const pessoas = [...porPessoa.entries()]
      .map(([login, p]) => ({ login, nome: p.nome, feitas: p.feitas.length, completoEm: p.feitas.length === codigos.size ? maiorData(p.feitas) : null }))
      .sort((a, b) => b.feitas - a.feitas || a.login.localeCompare(b.login));
    return { cargo: roteiro.cargo, nomeDoCargo: NOME_DO_CARGO[roteiro.cargo], titulo: roteiro.titulo, total: codigos.size, pessoas, completo: pessoas.some((p) => p.completoEm) };
  });
}

/** A data mais recente entre "DD/MM/YYYY HH24:MI". */
function maiorData(datas: string[]): string {
  const chave = (d: string) => `${d.slice(6, 10)}${d.slice(3, 5)}${d.slice(0, 2)}${d.slice(11)}`;
  return datas.reduce((a, b) => (chave(b) > chave(a) ? b : a));
}

/** Quem vê o acompanhamento na tela do treino (o mesmo que a rota confere). */
export function podeAcompanharTreino(cargoAtivo: string | null | undefined): boolean {
  return pode(cargoAtivo, "usuarios.ver");
}

// ------------------------------------------------------------------ zerar sem perder quem já fez

/** O que foi marcado, por login (os ids mudam quando o treino é recriado). */
export type ProgressoGuardado = { login: string; cargo: string; tarefa: string; feita: boolean; em: string }[];

export async function guardarProgressoDoTreino(db: Banco): Promise<ProgressoGuardado> {
  const r = await sql<{ tem: boolean }>`SELECT to_regclass('public.treino_registro') IS NOT NULL AS tem`.execute(db);
  if (!r.rows[0]?.tem) return [];
  return (
    await sql<ProgressoGuardado[number]>`
      SELECT u.login, r.cargo, r.tarefa, r.feita, to_char(r.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS em
      FROM treino_registro r JOIN usuario u ON u.id = r.usuario_id ORDER BY r.id`.execute(db)
  ).rows;
}

/**
 * A gestão, a loja e o worker chamam ao LIGAR (instrumentation.ts dos aplicativos e o começo do worker): com
 * ERP_AMBIENTE=treino, confere o banco e, se a trava recusar, escreve o motivo e PARA o processo. Um treino apontado
 * para o banco real (ou sem a marca) nunca chega a atender ninguém. Fora do treino não faz nada.
 */
export async function conferirTreinoAoLigar(processo: string, abrir: () => Banco, sair: (codigo: number) => void = (c) => process.exit(c)): Promise<void> {
  if (!ehTreino()) return;
  const db = abrir();
  let recusado = false;
  try {
    const b = await exigirBancoDoTreino(db, "ligar");
    console.log(JSON.stringify({ processo, nivel: "info", mensagem: `ambiente de treino: banco ${b.nome} conferido` }));
  } catch (e) {
    console.error(JSON.stringify({ processo, nivel: "erro", mensagem: (e as Error).message }));
    recusado = true;
  } finally {
    await db.destroy();
  }
  if (recusado) sair(1);
}

/** Devolve o que foi marcado (com a hora de antes) às mesmas pessoas fictícias no treino recriado. */
export async function devolverProgressoDoTreino(db: Banco, guardado: ProgressoGuardado): Promise<number> {
  let n = 0;
  for (const g of guardado) {
    if (!LOGINS_DO_TREINO.includes(g.login)) continue;
    const r = await sql`
      INSERT INTO treino_registro (usuario_id, cargo, tarefa, feita, em)
      SELECT id, ${g.cargo}, ${g.tarefa}, ${g.feita}, ${g.em}::timestamptz FROM usuario WHERE login = ${g.login}`.execute(db);
    n += Number(r.numAffectedRows ?? 0);
  }
  return n;
}
