import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { ErroDeRegra } from "./erros";
import { CARGOS, CARGOS_COM_SEGUNDO_FATOR, NOME_DO_CARGO, pode, podeAtribuir, type Cargo } from "./permissoes";
import { hashSenha, SENHA_MINIMO } from "./senha";
import { ajustarAtivas, naOrdemDosTablets } from "./estacao";
import { cpfDoCadastro, cpfsVigentes, decifrarCpf, donoDoCpf, gravarCpf, resumoDoCpf } from "./funcionario-cpf";
import { cpfFormatado, cpfMascarado, formatarMatricula } from "./matricula-comum";
import { cargosVigentes, exigir, type Ator } from "./sessao";
import { LOGINS_TECNICOS } from "./usuarios-tecnicos";
import { chaveDoDesconto, chavesDoDesconto, travarChaveDoDesconto, type ChaveDoDesconto } from "./funcionario-desconto";

/** Unidade do cargo ATIVO de quem age: só mexe em gente dessa unidade. */
function unidadesDe(quem: Ator): Set<number> {
  return new Set(quem.unidadeId === null ? [] : [quem.unidadeId]);
}

/** O login é de um usuário técnico (não é pessoa: nunca entra, nunca tem cargo nem CPF; o banco também garante, 0081). */
export function ehLoginTecnico(login: string): boolean {
  return (LOGINS_TECNICOS as readonly string[]).includes(login.trim().toLowerCase());
}

/** Por que quem age NÃO alcança uma pessoa (não pode mexer nela, ver o CPF dela nem saber quem ela é). */
type SemAlcance = "tecnico" | "sem_cargo" | "cargo_acima" | "outra_unidade";

/**
 * A regra única de alcance (decisão 0063, revisão do PR 320): quem age alcança a pessoa se ela NÃO é um usuário técnico,
 * tem pelo menos um cargo vigente, quem age dá TODOS esses cargos (e o cargo mexido, se houver) e todos são da unidade
 * de quem age. Sem cargo não há como provar a unidade: não alcança (antes, a lista vazia passava nas duas conferências).
 * Vale para mexer na pessoa, para ver e mudar o CPF dela, para a lista mostrar o CPF mascarado e para dizer de quem é
 * um CPF repetido.
 */
function semAlcance(quem: Ator, login: string, vigentes: { cargo: string; unidadeId: number }[], cargoMexido?: string): SemAlcance | null {
  if (ehLoginTecnico(login)) return "tecnico";
  if (vigentes.length === 0) return "sem_cargo";
  if (!podeAtribuir(quem.cargoAtivo, [...vigentes.map((c) => c.cargo), ...(cargoMexido ? [cargoMexido] : [])])) return "cargo_acima";
  const unidades = unidadesDe(quem);
  if (!vigentes.every((c) => unidades.has(c.unidadeId))) return "outra_unidade";
  return null;
}

const MENSAGEM_SEM_ALCANCE: Record<SemAlcance, string> = {
  tecnico: "Esta conta é do sistema (não é uma pessoa) e não pode ser mexida.",
  sem_cargo: "Esta conta não tem cargo em nenhuma unidade. Peça ajuda a um sócio.",
  cargo_acima: "Seu cargo não pode mexer nesse usuário ou nesse cargo.",
  outra_unidade: "Essa pessoa não é da sua unidade.",
};

/** A resposta para um CPF que já é de alguém que quem age não alcança: a mesma para pessoa ativa ou desligada, sem nome. */
const CPF_DE_QUEM_NAO_ALCANCA = "Este CPF já está no cadastro de outra pessoa, que o seu cargo não pode ver. Confira o número; se estiver certo, peça a um sócio.";

/**
 * Aviso, de DENTRO da transação, de que o CPF é de alguém que quem age não alcança. A transação só lança este aviso
 * (desfazendo tudo); a auditoria e a resposta vêm DEPOIS, fora dela (`recusarCpfDeQuemNaoAlcanca`). Nunca gravar pela
 * conexão comum (`db`) com a transação aberta (2ª rodada da revisão do PR 320): a transação já travou a linha da pessoa
 * (FOR UPDATE) e, quando a pessoa é quem age (o próprio CPF), a auditoria espera essa linha pela chave estrangeira
 * enquanto a transação espera a auditoria. O PostgreSQL não percebe (são duas conexões) e a gestão ficava parada; cada
 * recusa ainda prendia duas conexões, e poucos cliques esgotavam todas.
 */
class CpfDeQuemNaoAlcanca extends Error {
  constructor(readonly operacao: string) {
    super("CPF de quem não alcança (a recusa é registrada fora da transação)");
  }
}

/**
 * Recusa um CPF repetido de quem quem age não alcança, já FORA da transação: registra a tentativa e responde sempre a
 * mesma mensagem genérica. A auditoria não guarda o número, o alvo nem o porquê: quem tem `auditoria.ver`, como o
 * gerente, vê a auditoria de todas as unidades, e o alvo ou o motivo (outra unidade, cargo acima, sem cargo) diriam de
 * quem é o CPF ou que tipo de pessoa é. Motivo único: `sem_alcance`.
 */
async function recusarCpfDeQuemNaoAlcanca(db: Banco, quem: Ator, operacao: string): Promise<never> {
  await auditar(db, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "recusado", alvoTipo: "usuario", detalhes: { operacao, motivo: "sem_alcance", cpf: "de_outra_pessoa" }, ip: quem.ip });
  throw new ErroDeRegra("conflito", CPF_DE_QUEM_NAO_ALCANCA);
}

export interface UsuarioResumo {
  id: number;
  nome: string;
  login: string;
  /** Matrícula (decisão 0063): para todos os cargos que veem funcionários. */
  matricula: number | null;
  ativo: boolean;
  cargos: string[];
  codigoDefinido: boolean;
  codigoBloqueado: boolean;
  segundoFatorConfigurado: boolean;
  /**
   * Última vez que a pessoa entrou (decisão 0042, parte 9): a entrada mais recente com usuário e senha (`sessao`; para
   * quem exige segundo fator, só a que passou dele) ou com o código no tablet da cozinha (`estacao_presenca`). Só lê o que
   * já é gravado. ISO. `null` = nunca entrou, ou quem consulta não tem `auditoria.ver` (não pode saber).
   */
  ultimoAcesso: string | null;
  /**
   * CPF (decisão 0063): SÓ para quem cadastra funcionários (`usuarios.gerenciar`) e alcança esta pessoa (a mesma regra de
   * "Mostrar CPF": dá todos os cargos dela, em todas as unidades, e todos são da unidade de quem consulta). Para os outros
   * o campo nem vai. Nunca inteiro: mascarado (***.456.789-**). "pendente" = cadastrada antes
   * da matrícula, sem CPF ainda; "ilegivel" = guardado com outra chave (banco copiado de outro ambiente).
   */
  cpf?: { situacao: "informado" | "pendente" | "ilegivel"; mascarado: string | null };
  /** Na criação: a pessoa desligada voltou com a mesma matrícula (o CPF é o vínculo). */
  readmitida?: boolean;
  /** A chave "Desconto de funcionário" (decisão 0062): sim ou não, e quem mudou por último. */
  desconto: ChaveDoDesconto;
}

/** O CPF como a lista mostra (mascarado), a partir do guardado cifrado. */
function cpfDaLista(cifrado: string | undefined): NonNullable<UsuarioResumo["cpf"]> {
  if (!cifrado) return { situacao: "pendente", mascarado: null };
  const d = decifrarCpf(cifrado);
  return d ? { situacao: "informado", mascarado: cpfMascarado(d) } : { situacao: "ilegivel", mascarado: null };
}

export async function listarUsuarios(db: Banco, ator: Ator | null): Promise<UsuarioResumo[]> {
  const quem = await exigir(db, ator, "usuarios.ver", { tipo: "usuario" });
  const unidades = [...unidadesDe(quem)];
  if (unidades.length === 0) return [];
  // Só gente que tem ou teve cargo numa unidade de quem consulta.
  const usuarios = await db
    .selectFrom("usuario")
    .select(["id", "nome", "login", "matricula", "ativo", "codigo_hash", "codigo_bloqueado_em", "totp_segredo"])
    .where("id", "in", db.selectFrom("usuario_perfil").select("usuario_id").where("unidade_id", "in", unidades))
    .orderBy("nome")
    .execute();
  const perfis = await db.selectFrom("usuario_perfil").select(["usuario_id", "perfil_codigo"]).where("removido_em", "is", null).where("unidade_id", "in", unidades).execute();
  // Último acesso é dado de auditoria (quem entrou e quando): só para quem tem `auditoria.ver` (decisão 0042, parte 9).
  // Para os outros (ex.: o supervisor) nem é consultado e vai `null`.
  const acessos = pode(quem.cargoAtivo, "auditoria.ver") ? await ultimosAcessos(db, usuarios.map((u) => u.id)) : new Map<number, string>();
  // CPF (decisão 0063): só quem cadastra funcionários, e só de quem ele alcança (semAlcance: a mesma regra de "Mostrar
  // CPF", com os cargos da pessoa em TODAS as unidades, não só os desta). O supervisor, que só vê, nem recebe o campo.
  const cadastra = pode(quem.cargoAtivo, "usuarios.gerenciar");
  const ids = usuarios.map((u) => u.id);
  const cpfs = cadastra ? await cpfsVigentes(db, ids) : new Map<number, string>();
  const todosOsCargos =
    cadastra && ids.length > 0
      ? await db.selectFrom("usuario_perfil").select(["usuario_id", "perfil_codigo", "unidade_id"]).where("removido_em", "is", null).where("usuario_id", "in", ids).execute()
      : [];
  const alcanca = (u: { id: number; login: string }) =>
    cadastra &&
    semAlcance(
      quem,
      u.login,
      todosOsCargos.filter((p) => p.usuario_id === u.id).map((p) => ({ cargo: p.perfil_codigo, unidadeId: p.unidade_id })),
    ) === null;
  // A chave do desconto (decisão 0062): de todos da lista, para todos os cargos que veem funcionários.
  const chaves = await chavesDoDesconto(db, ids);
  // Nenhum hash ou segredo sai daqui: só se existe ou não.
  return usuarios.map((u) => {
    const cargos = perfis.filter((p) => p.usuario_id === u.id).map((p) => p.perfil_codigo);
    return {
      id: u.id,
      nome: u.nome,
      login: u.login,
      matricula: u.matricula,
      ativo: u.ativo,
      cargos,
      codigoDefinido: !!u.codigo_hash,
      codigoBloqueado: !!u.codigo_bloqueado_em,
      segundoFatorConfigurado: !!u.totp_segredo,
      ultimoAcesso: acessos.get(u.id) ?? null,
      ...(alcanca(u) ? { cpf: cpfDaLista(cpfs.get(u.id)) } : {}),
      desconto: chaves.get(u.id) ?? { ligado: false, origem: null, mudadoEm: null, mudadoPor: null, contadorExterno: false },
    };
  });
}

/**
 * A entrada mais recente de cada pessoa (sessão da gestão ou tablet da cozinha). Nada de IP nem aparelho. Quem tem cargo
 * que exige segundo fator só conta a sessão que passou dele (`segundo_fator_ok`): senha certa sem o código não é acesso.
 */
async function ultimosAcessos(db: Banco, ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const r = await sql<{ usuario_id: number; quando: Date }>`
    SELECT usuario_id, max(quando) AS quando FROM (
      SELECT s.usuario_id, max(s.criada_em) AS quando FROM sessao s
      WHERE s.usuario_id = ANY(${ids}::int[])
        AND (s.segundo_fator_ok OR NOT EXISTS (
          SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = s.usuario_id AND p.removido_em IS NULL
            AND p.perfil_codigo = ANY(${[...CARGOS_COM_SEGUNDO_FATOR]}::text[])))
      GROUP BY s.usuario_id
      UNION ALL
      SELECT usuario_id, max(entrou_em) AS quando FROM estacao_presenca WHERE usuario_id = ANY(${ids}::int[]) GROUP BY usuario_id
    ) x GROUP BY usuario_id`.execute(db);
  return new Map(r.rows.map((l) => [l.usuario_id, new Date(l.quando).toISOString()]));
}

export const dadosNovoUsuario = z.object({
  nome: z.string().trim().min(2).max(120),
  login: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,40}$/, "Use de 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.")
    // Só números é matrícula no campo de entrada (decisão 0063): o usuário precisa de uma letra.
    .regex(/[a-z]/, "O usuário precisa ter pelo menos uma letra (só números é a matrícula).")
    // "sistema." é dos usuários técnicos (LOGINS_TECNICOS): nenhuma pessoa nasce nem volta com esse usuário.
    .refine((l) => !l.startsWith("sistema."), "Usuários que começam com \"sistema.\" são reservados ao sistema."),
  senha: z.string().min(SENHA_MINIMO, `A senha precisa de pelo menos ${SENHA_MINIMO} caracteres.`).max(200),
  cargo: z.enum(CARGOS),
  unidadeId: z.number().int().positive().optional(),
  /** CPF (decisão 0063): obrigatório para quem é cadastrado agora. Só os números contam. */
  cpf: z.string({ error: "Informe o CPF (11 números)." }).max(40),
  /** A gestão confirmou que é a mesma pessoa, desligada, que volta com a matrícula dela. */
  readmitir: z.boolean().optional(),
});

const dataDoDesligamento = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" });

/** Recusa registrada na auditoria, com a mesma forma para todas as operações de pessoas. */
async function recusar(db: Banco, quem: Ator, operacao: string, alvoId: number | undefined, motivo: string, mensagem: string): Promise<never> {
  await auditar(db, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "recusado", alvoTipo: "usuario", alvoId, detalhes: { operacao, motivo }, ip: quem.ip });
  throw new ErroDeRegra("sem_permissao", mensagem);
}

/**
 * Recusa decidida DENTRO da transação (as travas de segurança abaixo). A transação só lança este aviso (desfazendo tudo);
 * a auditoria e o 403 vêm depois, fora dela, pela conexão comum (`recusar`), como em `CpfDeQuemNaoAlcanca`: nunca gravar
 * por `db` com a transação aberta e travas presas.
 */
class RecusaNaTransacao extends Error {
  constructor(
    readonly operacao: string,
    readonly alvoId: number | undefined,
    readonly motivo: string,
    readonly mensagem: string,
    /** A recusa é de uma tentativa contra um sócio investidor (H1, H2, H5): os sócios investidores são avisados (H5). */
    readonly avisoAosSocios: { cargo?: string } | null = null,
  ) {
    super(mensagem);
  }
}

/**
 * Se a transação foi desfeita por uma `RecusaNaTransacao`, registra a recusa e responde 403; senão, segue o erro. A
 * tentativa recusada contra um sócio investidor também vai ao sino dos sócios investidores (H5), já fora da transação.
 */
async function registrarSeRecusa(db: Banco, quem: Ator, e: unknown): Promise<void> {
  if (!(e instanceof RecusaNaTransacao)) return;
  try {
    // Primeiro a auditoria (sempre); `recusar` termina lançando o 403.
    await recusar(db, quem, e.operacao, e.alvoId, e.motivo, e.mensagem);
  } catch (resposta) {
    if (e.avisoAosSocios && e.alvoId !== undefined) await avisarSociosInvestidores(db, quem, { operacao: e.operacao, alvoId: e.alvoId, cargo: e.avisoAosSocios.cargo, recusada: true });
    throw resposta;
  }
}

// ---------------------------------------------------------------- H5: aviso e quarentena do sócio investidor

/** Padrão da quarentena do sócio investidor (H5 da decisão 0011), em horas. */
export const QUARENTENA_DO_SOCIO_PADRAO_HORAS = 24;

/**
 * Horas da quarentena do sócio investidor (H5 da decisão 0011): `ERP_QUARENTENA_SOCIO_HORAS`, configuração do SERVIDOR
 * (não é uma tela do sistema: nem o programador a muda por dentro). Vazio, inválido, menor que 1 ou maior que 720 (30
 * dias): o padrão de 24 h, o lado seguro.
 */
export function horasDaQuarentenaDoSocio(env: { ERP_QUARENTENA_SOCIO_HORAS?: string } = process.env as { ERP_QUARENTENA_SOCIO_HORAS?: string }): number {
  const valor = env.ERP_QUARENTENA_SOCIO_HORAS?.trim();
  if (!valor || !/^\d+$/.test(valor)) return QUARENTENA_DO_SOCIO_PADRAO_HORAS;
  const n = Number(valor);
  return n >= 1 && n <= 720 ? n : QUARENTENA_DO_SOCIO_PADRAO_HORAS;
}

/**
 * O cargo de sócio investidor (`p`, uma linha de `usuario_perfil`) já passou da quarentena: foi dado há pelo menos
 * `horas` horas, ou nasceu fora do sistema, sem autor (`criado_por` vazio: o primeiro acesso pelo terminal do servidor e os
 * dados fictícios). Todo cargo dado pelo sistema (criar, dar cargo, readmitir) grava quem deu, então sempre passa pela
 * quarentena. `now()` é a hora do começo da transação.
 */
const foraDaQuarentena = (horas: number) => sql<boolean>`(p.criado_por IS NULL OR p.criado_em <= now() - make_interval(hours => ${horas}::int))`;

/** Quem age é sócio investidor fora da quarentena (algum cargo de sócio investidor vigente dele já passou dela). */
async function socioForaDaQuarentena(trx: Banco, usuarioId: number, horas: number): Promise<boolean> {
  const r = await sql<{ ok: boolean }>`
    SELECT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = ${usuarioId} AND p.perfil_codigo = 'dono'
      AND p.removido_em IS NULL AND ${foraDaQuarentena(horas)}) AS ok`.execute(trx);
  return r.rows[0]!.ok;
}

/** Tipo do aviso dos sócios investidores (catálogo em `central-de-alertas-comum.ts`). */
export const TIPO_DO_AVISO_DO_SOCIO = "usuarios.socio_investidor";

const quandoDoAviso = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const nomeDoCargo = (c: string | null | undefined) => (c && c in NOME_DO_CARGO ? NOME_DO_CARGO[c as Cargo] : (c ?? "sem cargo"));

/** O que aconteceu, no texto do aviso (feito; ou, recusado, o que tentou). */
function oQueFoiFeito(operacao: string, alvo: string, cargo: string | undefined, recusada: boolean): string {
  const c = cargo ? nomeDoCargo(cargo) : null;
  const feito: Record<string, [string, string]> = {
    criar: [`cadastrou ${alvo}${c ? ` com o cargo de ${c}` : ""}`, `tentou cadastrar ou trazer de volta ${alvo}`],
    readmitir: [`readmitiu ${alvo}${c ? ` com o cargo de ${c}` : ""}`, `tentou readmitir ${alvo}`],
    dar_cargo: [`deu o cargo de ${c} a ${alvo}`, `tentou dar o cargo de ${c} a ${alvo}`],
    tirar_cargo: [`tirou o cargo de ${c} de ${alvo}`, `tentou tirar o cargo de ${c} de ${alvo}`],
    desligar: [`desligou ${alvo}`, `tentou desligar ${alvo}`],
  };
  const [sim, nao] = feito[operacao] ?? [`mexeu em ${alvo}`, `tentou mexer em ${alvo}`];
  return recusada ? `${nao}, e o sistema recusou` : sim;
}

/**
 * Aviso imediato aos sócios investidores (H5 da decisão 0011): criar alguém como sócio investidor, dar esse cargo, dar ou
 * tirar cargo de um sócio investidor, desligá-lo e readmitir quem é ou foi sócio investidor (e cada tentativa dessas
 * recusada por H1, H2 ou a quarentena) avisa, no sino, TODOS os sócios investidores ativos, de qualquer unidade, e também a
 * pessoa mexida (o sócio investidor desligado ou que perdeu o cargo), com quem fez, o quê e quando. Um aviso por pessoa,
 * na primeira unidade em que ela tem o cargo de sócio investidor (a pessoa mexida: a primeira unidade em que tem cargo),
 * para qualquer cargo com que ela entre, por 7 dias (os alertas da loja). Feito: na mesma transação da mudança (o aviso
 * só existe se a mudança existe). Recusado: depois, pela conexão comum. Não há envio de e-mail no sistema (nenhum serviço
 * contratado; o código do cliente usa só o simulador): o aviso é só o do sino.
 */
async function avisarSociosInvestidores(exec: Banco, quem: Ator, ev: { operacao: string; alvoId: number; cargo?: string; recusada?: boolean }): Promise<void> {
  const alvo = await exec.selectFrom("usuario").select(["nome", "login", "matricula"]).where("id", "=", ev.alvoId).executeTakeFirst();
  if (!alvo) return;
  const destinos = (
    await sql<{ usuario_id: number; unidade_id: number }>`
      WITH socios AS (
        SELECT p.usuario_id, min(p.unidade_id) AS unidade_id FROM usuario_perfil p JOIN usuario u ON u.id = p.usuario_id
        WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL GROUP BY p.usuario_id)
      SELECT usuario_id, unidade_id FROM socios
      UNION ALL
      SELECT p.usuario_id, min(p.unidade_id) FROM usuario_perfil p
      WHERE p.usuario_id = ${ev.alvoId} AND p.removido_em IS NULL AND p.usuario_id NOT IN (SELECT usuario_id FROM socios)
      GROUP BY p.usuario_id
      ORDER BY usuario_id`.execute(exec)
  ).rows;
  const quando = new Date();
  const nomeDoAlvo = `${alvo.nome} (matrícula ${formatarMatricula(alvo.matricula)})`;
  const texto =
    `Sócio investidor: ${quem.nome} (usuário ${quem.login}, cargo ${nomeDoCargo(quem.cargoAtivo)}) ${oQueFoiFeito(ev.operacao, nomeDoAlvo, ev.cargo, !!ev.recusada)} ` +
    `em ${quandoDoAviso.format(quando)}. Se você não reconhece isso, fale com os outros sócios agora.`;
  for (const d of destinos) {
    await criarAlerta(exec, {
      unidadeId: d.unidade_id,
      paraUsuarioId: d.usuario_id,
      paraCargos: CARGOS,
      tipo: TIPO_DO_AVISO_DO_SOCIO,
      prioridade: "urgente",
      texto,
      dados: { operacao: ev.operacao, alvoId: ev.alvoId, autorId: quem.usuarioId, cargoDoAutor: quem.cargoAtivo, cargo: ev.cargo ?? null, recusada: !!ev.recusada, quando: quando.toISOString() },
    });
  }
}

/**
 * Trava das mudanças de cargo (decisão 0011, seção 2, hipótese H4): criar, readmitir, dar cargo, tirar cargo e desligar
 * tomam esta trava da empresa inteira logo no começo da transação, antes de qualquer outra, e a soltam no fim dela. Assim
 * duas dessas mudanças nunca correm juntas: a segunda espera a primeira terminar e já vê o que ela fez. É o que segura
 * as duas travas de baixo quando dois pedidos chegam no mesmo instante (dois programadores que se desligam um ao outro;
 * dois sócios investidores que se desligam e deixariam a empresa sem nenhum). Só quem muda cargo toma esta trava, e
 * sempre antes das outras: não há impasse com o caixa, a cozinha nem a chave do desconto.
 */
const TRAVA_DAS_MUDANCAS_DE_CARGO = "usuarios:mudancas_de_cargo";

/**
 * Toma a trava das mudanças de cargo e confere, já com ela, que quem age ainda pode agir (hipótese H3): continua ativo,
 * continua com o cargo com que está agindo e a sessão dele ainda vale (não foi encerrada nem venceu; o segundo fator
 * confirmado nunca volta a "pendente" numa sessão aberta: zerá-lo encerra as sessões, e é isso que se confere). A sessão foi conferida no começo do pedido, mas, entre a conferência e a
 * escrita, outra pessoa pode ter desligado quem age, tirado o cargo dele ou zerado o segundo fator dele (o que encerra as
 * sessões). (A unidade não entra aqui: o alcance já exige que a pessoa mexida seja da unidade de quem age.) Sem sessão:
 * a estação da cozinha nunca muda cargo (recusa); só quem chama o domínio direto, sem a API (testes e scripts do
 * servidor), não tem sessão nem estação.
 */
async function travarMudancaDeCargo(trx: Banco, quem: Ator, operacao: string, alvoId: number | undefined): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DAS_MUDANCAS_DE_CARGO}))`.execute(trx);
  const eu = await trx.selectFrom("usuario").select("ativo").where("id", "=", quem.usuarioId).executeTakeFirst();
  const cargos = await cargosVigentes(trx, quem.usuarioId);
  const aindaTem = cargos.some((c) => c.cargo === quem.cargoAtivo);
  if (!eu?.ativo || !aindaTem)
    throw new RecusaNaTransacao(operacao, alvoId, "quem_age_saiu", "Seu acesso mudou agora há pouco (você foi desligado ou perdeu este cargo). Nada foi feito.");
  if (quem.sessaoId) {
    const s = await sql<{ ok: boolean }>`
      SELECT EXISTS (SELECT 1 FROM sessao WHERE id = ${quem.sessaoId} AND usuario_id = ${quem.usuarioId} AND revogada_em IS NULL
        AND expira_em > clock_timestamp()) AS ok`.execute(trx);
    if (!s.rows[0]!.ok) throw new RecusaNaTransacao(operacao, alvoId, "sessao_encerrada", "Sua sessão foi encerrada agora há pouco. Entre de novo. Nada foi feito.");
  } else if (quem.estacaoId !== null) {
    throw new RecusaNaTransacao(operacao, alvoId, "sem_sessao", "A estação da cozinha não muda cargos. Entre com seu usuário. Nada foi feito.");
  }
}

/**
 * As travas do sócio investidor (decisão 0011, seção 2, hipóteses H1, H2 e H5), conferidas DENTRO da transação, já com a
 * trava das mudanças de cargo e a pessoa travada. Só valem quando a mudança mexe em quem é (ou, na volta, foi) sócio
 * investidor (`ehOuFoi`):
 * - H5, a quarentena: o sócio investidor que recebeu o cargo há menos de `horasDaQuarentenaDoSocio()` horas (24 h) ainda
 *   não é "outro sócio investidor": não desliga, não dá nem tira cargo e não readmite outro sócio investidor, e não conta
 *   para H1. Assim uma conta de sócio investidor criada agora (por exemplo, pelo programador) espera 24 h antes de mexer
 *   no sócio investidor de verdade, que já foi avisado no sino quando ela nasceu.
 * - H1, o último: ninguém desliga nem tira o cargo de sócio investidor do ÚLTIMO sócio investidor ativo e fora da
 *   quarentena da empresa (de qualquer unidade), nem o programador. A empresa nunca fica sem quem dá todos os cargos.
 * - H2, quem mexe nele: só outro sócio investidor (agindo como sócio investidor, fora da quarentena) desliga, dá ou tira
 *   cargo ou readmite quem é ou foi sócio investidor. O programador continua dando o cargo de sócio investidor a outra
 *   pessoa e mexendo no sócio gerente; mas não tira do ar o sócio investidor (nem fica com a conta dele readmitindo-o com
 *   usuário e senha seus), nem muda os cargos dele (o cargo de contador, por exemplo, tiraria o desconto dele).
 * `tiraSocio`: a mudança tira a pessoa da conta dos sócios investidores ativos (desligar quem é, ou tirar o cargo dele).
 * Cada recusa daqui também vai ao sino dos sócios investidores (`avisoAosSocios`). `cargo`: o cargo dado ou tirado.
 */
async function conferirSocioInvestidor(trx: Banco, quem: Ator, operacao: string, alvoId: number, ehOuFoi: boolean, tiraSocio: boolean, cargo?: string): Promise<void> {
  if (!ehOuFoi && !tiraSocio) return;
  const horas = horasDaQuarentenaDoSocio();
  const aviso = { cargo };
  if (quem.cargoAtivo === "dono" && !(await socioForaDaQuarentena(trx, quem.usuarioId, horas)))
    throw new RecusaNaTransacao(
      operacao,
      alvoId,
      "socio_investidor_em_quarentena",
      `Você recebeu o cargo de sócio investidor há menos de ${horas} horas. Até completar ${horas} horas, você não desliga, não dá nem tira cargo e não readmite outro sócio investidor.`,
      aviso,
    );
  if (tiraSocio) {
    const outros = await sql<{ n: number }>`
      SELECT count(DISTINCT u.id)::int AS n FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
      WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL AND u.id <> ${alvoId} AND ${foraDaQuarentena(horas)}`.execute(trx);
    if (outros.rows[0]!.n === 0)
      throw new RecusaNaTransacao(
        operacao,
        alvoId,
        "ultimo_socio_investidor",
        `Esta pessoa é o único sócio investidor ativo da empresa (quem recebeu o cargo há menos de ${horas} horas ainda não conta). Ninguém desliga nem tira o cargo dele.`,
        aviso,
      );
  }
  if (quem.cargoAtivo !== "dono")
    throw new RecusaNaTransacao(operacao, alvoId, "socio_investidor", "Só outro sócio investidor desliga, dá ou tira cargo ou readmite quem é ou foi sócio investidor.", aviso);
}

/** A pessoa já teve o cargo de sócio investidor alguma vez (vigente ou no histórico). */
async function foiSocioInvestidor(trx: Banco, usuarioId: number): Promise<boolean> {
  const r = await sql<{ foi: boolean }>`SELECT EXISTS (SELECT 1 FROM usuario_perfil WHERE usuario_id = ${usuarioId} AND perfil_codigo = 'dono') AS foi`.execute(trx);
  return r.rows[0]!.foi;
}

/**
 * Cadastra uma pessoa (decisão 0063: com CPF; o banco dá a matrícula). Se o CPF já é de alguém:
 * - que quem cadastra NÃO alcança (outro cargo acima, outra unidade, usuário técnico, conta sem cargo): recusa com a
 *   mesma resposta genérica, sem nome nem matrícula, ativa ou desligada;
 * - pessoa ATIVA: recusa (uma pessoa, um CPF);
 * - pessoa DESLIGADA: é a mesma pessoa voltando. Sem `readmitir`, recusa com a matrícula e o nome dela (a gestão é avisada
 *   de que a pessoa já existe); com `readmitir`, a MESMA linha volta: mesma matrícula e mesmo histórico, com o nome, o
 *   usuário, a senha e o cargo novos; os cargos antigos ficam no histórico; o código da cozinha, o segundo fator e os
 *   bloqueios recomeçam.
 */
export async function criarUsuario(db: Banco, ator: Ator | null, dados: unknown): Promise<UsuarioResumo> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario" });
  const parse = dadosNovoUsuario.safeParse(dados);
  if (!parse.success) {
    throw new ErroDeRegra("dados_invalidos", parse.error.issues.map((i) => i.message).join(" "));
  }
  const d = parse.data;
  const cpf = cpfDoCadastro(d.cpf);
  // Cada cargo só pode ser dado por quem está na lista QUEM_ATRIBUI (ex.: o gerente não cria financeiro nem
  // administrador; só o sócio investidor cria alguém com cargo de sócio, decisão 0011, seção 2). Vale também para readmitir.
  if (!podeAtribuir(quem.cargoAtivo, [d.cargo])) await recusar(db, quem, "criar", undefined, `cargo_${d.cargo}`, "Seu cargo não pode criar um usuário com esse cargo.");
  const unidadeId = d.unidadeId ?? quem.unidadeId;
  if (!unidadeId) throw new ErroDeRegra("dados_invalidos", "Informe a unidade.");
  if (!unidadesDe(quem).has(unidadeId)) await recusar(db, quem, "criar", undefined, "outra_unidade", "Você só cadastra gente da sua unidade.");
  const senhaHash = await hashSenha(d.senha);
  try {
    return await db.transaction().execute(async (trx) => {
      await travarMudancaDeCargo(trx, quem, d.readmitir ? "readmitir" : "criar", undefined);
      const dono = await donoDoCpf(trx, resumoDoCpf(cpf));
      if (dono) return readmitir(trx, quem, dono.usuarioId, { ...d, unidadeId, senhaHash });
      const u = await trx
        .insertInto("usuario")
        .values({ nome: d.nome, login: d.login, senha_hash: senhaHash })
        .returning(["id", "nome", "login", "matricula", "ativo"])
        .executeTakeFirstOrThrow();
      await trx.insertInto("usuario_perfil").values({ usuario_id: u.id, perfil_codigo: d.cargo, unidade_id: unidadeId, criado_por: quem.usuarioId }).execute();
      await gravarCpf(trx, u.id, cpf, quem.usuarioId);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "usuarios.gerenciar",
        resultado: "permitido",
        alvoTipo: "usuario",
        alvoId: u.id,
        // O CPF não vai (nem mascarado): só que foi informado.
        detalhes: { operacao: "criar", login: d.login, cargo: d.cargo, matricula: u.matricula, cpf: "informado" },
        ip: quem.ip,
      });
      // H5 (decisão 0011): nasceu um sócio investidor; todos os sócios investidores sabem na hora.
      if (d.cargo === "dono") await avisarSociosInvestidores(trx, quem, { operacao: "criar", alvoId: u.id, cargo: d.cargo });
      return {
        ...u,
        cargos: [d.cargo],
        codigoDefinido: false,
        codigoBloqueado: false,
        segundoFatorConfigurado: false,
        ultimoAcesso: null,
        cpf: { situacao: "informado", mascarado: cpfMascarado(cpf) },
        // A chave do desconto nasce com o primeiro cargo, pelo padrão do banco (decisão 0062: "sim", menos o contador; o
        // contador nunca tem, migração 0084).
        // Lida pela `trx` (nada por `db` dentro da transação).
        desconto: await chaveDoDesconto(trx, u.id),
      };
    });
  } catch (e) {
    // A transação já foi desfeita: agora sim a recusa é registrada (pela conexão comum, sem trava nenhuma presa).
    if (e instanceof CpfDeQuemNaoAlcanca) await recusarCpfDeQuemNaoAlcanca(db, quem, e.operacao);
    await registrarSeRecusa(db, quem, e);
    const codigo = (e as { code?: string }).code;
    const restricao = (e as { constraint?: string }).constraint;
    if (codigo === "23505" && restricao === "usuario_cpf_vigente_unico") throw new ErroDeRegra("conflito", "Este CPF acabou de ser cadastrado para outra pessoa. Atualize a lista e confira.");
    if (codigo === "23505") throw new ErroDeRegra("conflito", "Já existe um usuário com esse login.");
    if (codigo === "23503") throw new ErroDeRegra("dados_invalidos", "Unidade não encontrada.");
    throw e;
  }
}

/**
 * Dentro da transação da criação: o CPF é de alguém que já existe (veja `criarUsuario`). Só usa `trx`: a recusa por falta
 * de alcance sai como `CpfDeQuemNaoAlcanca` e é registrada por `criarUsuario` depois do desfazer.
 */
async function readmitir(
  trx: Banco,
  quem: Ator,
  usuarioId: number,
  d: z.infer<typeof dadosNovoUsuario> & { unidadeId: number; senhaHash: string },
): Promise<UsuarioResumo> {
  // A chave do desconto antes da pessoa (decisão 0062, item 4: a mesma ordem de quem muda cargo ou desliga).
  await travarChaveDoDesconto(trx, usuarioId);
  const alvo = (
    await sql<{ id: number; nome: string; login: string; matricula: number | null; ativo: boolean; desligado_em: Date | null }>`
      SELECT id, nome, login, matricula, ativo, desligado_em FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx)
  ).rows[0]!;
  const matricula = formatarMatricula(alvo.matricula);
  // Os cargos de antes viram histórico: quem traz de volta precisa alcançar a pessoa (como no desligar: dá todos os cargos
  // dela, todos da sua unidade; nunca um usuário técnico nem uma conta sem cargo). A conferência vem ANTES de qualquer
  // mensagem com nome: quem não alcança a dona do CPF recebe a mesma resposta genérica, ativa ou desligada (o CPF não vira
  // consulta de quem é quem, nem de outra unidade).
  const antigos = await cargosVigentes(trx, usuarioId);
  if (semAlcance(quem, alvo.login, antigos)) throw new CpfDeQuemNaoAlcanca(d.readmitir ? "readmitir" : "criar");
  if (alvo.ativo) throw new ErroDeRegra("conflito", `Este CPF já é de ${alvo.nome} (matrícula ${matricula}), que está ativo(a). Cada pessoa tem um CPF só.`);
  // H2 (decisão 0011): quem é ou foi sócio investidor só volta pelas mãos de outro sócio investidor. Antes do aviso com o
  // nome, para nem o aviso nem a volta passarem (a volta troca o usuário e a senha e zera o segundo fator). Quem nem dá o
  // cargo de sócio investidor (o sócio gerente, o administrador, o gerente) recebe a resposta genérica do CPF (decisão
  // 0063, sem nome), como para quem não alcança: a recusa específica diria que a pessoa foi sócia. A específica fica para
  // quem já poderia saber (quem dá o cargo: o programador e o sócio investidor em quarentena).
  const foi = await foiSocioInvestidor(trx, usuarioId);
  if (foi && !podeAtribuir(quem.cargoAtivo, ["dono"])) throw new CpfDeQuemNaoAlcanca(d.readmitir ? "readmitir" : "criar");
  await conferirSocioInvestidor(trx, quem, d.readmitir ? "readmitir" : "criar", usuarioId, foi, false, d.cargo);
  const desligadoEm = alvo.desligado_em ? dataDoDesligamento.format(alvo.desligado_em) : null;
  if (!d.readmitir) {
    // Hipótese H11 (decisão 0063): antes de confirmar, a gestão vê como a chave "Desconto de funcionário" fica na volta
    // (a mesma regra do gatilho do banco, conferida pelo teste: quem tem linha volta como estava; quem não tem ganha o
    // padrão do cargo novo). Só para quem vê a chave na lista (`usuarios.ver`); para os outros o campo nem vai.
    const desconto = pode(quem.cargoAtivo, "usuarios.ver") ? await descontoNaVolta(trx, usuarioId, d.cargo) : undefined;
    throw new ErroDeRegra(
      "conflito",
      `Esta pessoa já trabalhou aqui: ${alvo.nome}, matrícula ${matricula}${desligadoEm ? `, desligada em ${desligadoEm}` : ""}. Se for a mesma pessoa, confirme a volta: ela volta com a mesma matrícula.`,
      { readmitir: { matricula: alvo.matricula, nome: alvo.nome, desligadoEm, ...(desconto === undefined ? {} : { desconto }) } },
    );
  }
  await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${quem.usuarioId} WHERE usuario_id = ${usuarioId} AND removido_em IS NULL`.execute(trx);
  await trx.insertInto("usuario_perfil").values({ usuario_id: usuarioId, perfil_codigo: d.cargo, unidade_id: d.unidadeId, criado_por: quem.usuarioId }).execute();
  const u = await trx
    .updateTable("usuario")
    .set({
      nome: d.nome,
      login: d.login,
      senha_hash: d.senhaHash,
      ativo: true,
      desligado_em: null,
      senha_erros: 0,
      senha_bloqueada_ate: null,
      codigo_hash: null,
      codigo_erros: 0,
      codigo_bloqueado_em: null,
      totp_segredo: null,
      totp_pendente: null,
      totp_ultimo_passo: null,
      totp_erros: 0,
      totp_bloqueado_ate: null,
    })
    .where("id", "=", usuarioId)
    .returning(["id", "nome", "login", "matricula", "ativo"])
    .executeTakeFirstOrThrow();
  await auditar(trx, {
    usuarioId: quem.usuarioId,
    acao: "usuarios.gerenciar",
    resultado: "permitido",
    alvoTipo: "usuario",
    alvoId: usuarioId,
    // O nome e o usuário de antes também (a volta troca os dois): o histórico diz quem era e quem ficou.
    detalhes: {
      operacao: "readmitir",
      login: d.login,
      loginAntes: alvo.login,
      nomeAntes: alvo.nome,
      cargo: d.cargo,
      matricula: alvo.matricula,
      desligadoEm: alvo.desligado_em?.toISOString() ?? null,
      cargosAntes: antigos.map((c) => c.cargo),
    },
    ip: quem.ip,
  });
  // H5 (decisão 0011): voltou quem foi sócio investidor, ou alguém voltou como sócio investidor.
  if (foi || d.cargo === "dono") await avisarSociosInvestidores(trx, quem, { operacao: "readmitir", alvoId: usuarioId, cargo: d.cargo });
  const cifrado = (await cpfsVigentes(trx, [usuarioId])).get(usuarioId);
  // A chave do desconto (decisão 0062; H11 da 0063, respondida em 17/12/2026): dar o cargo não mexe nela. Quem já tinha
  // chave volta com ela como estava (a gerência muda, se quiser); quem não tinha (desligado antes da 0080) ganha o padrão
  // do cadastro pelo gatilho do cargo, com quem trouxe de volta como autor. Quem volta como contador fica SEM o desconto
  // mesmo com a chave "sim" gravada: a regra do banco (migração 0084) anula, e a chave não é regravada aqui (ninguém da
  // gerência escolheu "não"; a chave dela só volta a valer se o cargo de contador sair). Aqui só se lê.
  const desconto = await chaveDoDesconto(trx, usuarioId);
  return { ...u, cargos: [d.cargo], codigoDefinido: false, codigoBloqueado: false, segundoFatorConfigurado: false, ultimoAcesso: null, cpf: cpfDaLista(cifrado), readmitida: true, desconto };
}

/**
 * Se a pessoa vai ter o desconto ao voltar com `cargo` (H11 da decisão 0063): como contador, nunca (migração 0084: na
 * volta, o contador é o único cargo vigente). Com outro cargo: com linha, a chave GRAVADA (não o valor que vale hoje: a
 * pessoa desligada ainda tem os cargos de antes, e um ex-contador com "sim" que volta como atendente volta com "sim");
 * sem linha (desligada antes da 0080), o padrão do cadastro do gatilho do banco ("sim").
 */
async function descontoNaVolta(trx: Banco, usuarioId: number, cargo: string): Promise<boolean> {
  if (cargo === "contador") return false;
  const k = (await sql<{ ligado: boolean }>`SELECT ligado FROM funcionario_desconto_chave WHERE usuario_id = ${usuarioId}`.execute(trx)).rows[0];
  return k?.ligado ?? true;
}

/**
 * Para mexer em alguém, quem age precisa alcançar a pessoa (`semAlcance`): atribuir TODOS os cargos atuais dela (e o
 * cargo mexido), todos da sua unidade; nunca um usuário técnico nem uma conta sem cargo. Ninguém mexe nos próprios cargos.
 */
async function conferirAlvo(db: Banco, quem: Ator, usuarioId: number, operacao: string, cargoMexido?: string) {
  if (usuarioId === quem.usuarioId) await recusar(db, quem, operacao, usuarioId, "proprio_usuario", "Você não pode mexer nos seus próprios cargos nem se desligar.");
  const alvo = await db.selectFrom("usuario").select(["id", "ativo", "login"]).where("id", "=", usuarioId).executeTakeFirst();
  if (!alvo) throw new ErroDeRegra("nao_encontrado", "Usuário não encontrado.");
  const vigentes = await cargosVigentes(db, usuarioId);
  const motivo = semAlcance(quem, alvo.login, vigentes, cargoMexido);
  if (motivo) await recusar(db, quem, operacao, usuarioId, motivo, MENSAGEM_SEM_ALCANCE[motivo]);
  return { ativo: alvo.ativo, cargosAlvo: vigentes.map((c) => c.cargo) };
}

/**
 * Dentro da transação da escrita: trava a pessoa e confere de novo os cargos, para duas
 * mudanças ao mesmo tempo não furarem a regra (ex.: alguém promovido no mesmo instante,
 * ou duas retiradas deixando a pessoa sem cargo).
 */
async function travarEConferir(trx: Banco, quem: Ator, usuarioId: number, cargosVistos: string[], cargoMexido?: string) {
  await sql`SELECT id FROM usuario WHERE id = ${usuarioId} FOR UPDATE`.execute(trx);
  const agora = (await cargosVigentes(trx, usuarioId)).map((c) => c.cargo);
  const mudou = agora.length !== cargosVistos.length || agora.some((c) => !cargosVistos.includes(c));
  if (mudou || !podeAtribuir(quem.cargoAtivo, [...agora, ...(cargoMexido ? [cargoMexido] : [])])) {
    throw new ErroDeRegra("conflito", "Os cargos dessa pessoa mudaram agora há pouco. Atualize a tela e tente de novo.");
  }
  return agora;
}

const dadosCargo = z.object({ cargo: z.enum(CARGOS), unidadeId: z.number().int().positive().optional() });

/** Dá mais um cargo a alguém (uma pessoa pode ter mais de um). */
export async function darCargo(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCargo.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Cargo inválido.");
  const { cargo } = parse.data;
  const unidadeId = parse.data.unidadeId ?? quem.unidadeId;
  if (!unidadeId) throw new ErroDeRegra("dados_invalidos", "Informe a unidade.");
  const alvo = await conferirAlvo(db, quem, usuarioId, "dar_cargo", cargo);
  if (!alvo.ativo) throw new ErroDeRegra("conflito", "Este usuário está desligado.");
  if (!unidadesDe(quem).has(unidadeId)) await recusar(db, quem, "dar_cargo", usuarioId, "outra_unidade", "Você só dá cargo na sua unidade.");
  try {
    await db.transaction().execute(async (trx) => {
      await travarMudancaDeCargo(trx, quem, "dar_cargo", usuarioId);
      // A chave do desconto antes da pessoa (decisão 0062, item 4): dar o cargo de contador tira o desconto (migração
      // 0084), então espera o "Pagar" e o caixa que já conferiram a chave.
      await travarChaveDoDesconto(trx, usuarioId);
      const atuais = await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo, cargo);
      // H2 (decisão 0011): dar cargo a quem é sócio investidor só outro sócio investidor (o programador daria, por
      // exemplo, o cargo de contador, que tira o desconto dele). Dar o cargo de sócio investidor a quem não é, o
      // programador continua dando.
      const ehSocio = atuais.includes("dono");
      await conferirSocioInvestidor(trx, quem, "dar_cargo", usuarioId, ehSocio, false, cargo);
      await trx.insertInto("usuario_perfil").values({ usuario_id: usuarioId, perfil_codigo: cargo, unidade_id: unidadeId, criado_por: quem.usuarioId }).execute();
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "dar_cargo", cargo }, ip: quem.ip });
      if (ehSocio || cargo === "dono") await avisarSociosInvestidores(trx, quem, { operacao: "dar_cargo", alvoId: usuarioId, cargo });
    });
  } catch (e) {
    await registrarSeRecusa(db, quem, e);
    const codigo = (e as { code?: string }).code;
    if (codigo === "23505") throw new ErroDeRegra("conflito", "Essa pessoa já tem esse cargo.");
    if (codigo === "23503") throw new ErroDeRegra("dados_invalidos", "Unidade não encontrada.");
    throw e;
  }
}

/** Tira um cargo (fica no histórico com data e autor). O último cargo não sai: use desligar. */
export async function tirarCargo(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCargo.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Cargo inválido.");
  const { cargo } = parse.data;
  const alvo = await conferirAlvo(db, quem, usuarioId, "tirar_cargo", cargo);
  if (!alvo.cargosAlvo.includes(cargo)) throw new ErroDeRegra("conflito", "Essa pessoa não tem esse cargo.");
  if (alvo.cargosAlvo.length === 1) throw new ErroDeRegra("conflito", "Este é o único cargo da pessoa. Para tirar o acesso, desligue o usuário.");
  // Tablets dela, depois a chave do desconto, depois a linha dela, depois as presenças (decisões 0064, item e, e 0062,
  // item 4). Desde a 0084, tirar um cargo não tira o desconto de ninguém (o último cargo não sai, e quem tem o cargo de
  // contador já está sem); a trava fica para toda mudança de cargo seguir a mesma ordem e esperar quem já conferiu.
  await naOrdemDosTablets(
    db,
    usuarioId,
    async (trx) => {
      const atuais = await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo, cargo);
      if (atuais.length <= 1) throw new ErroDeRegra("conflito", "Este é o único cargo da pessoa. Para tirar o acesso, desligue o usuário.");
      const ehSocio = atuais.includes("dono");
      await conferirSocioInvestidor(trx, quem, "tirar_cargo", usuarioId, ehSocio, cargo === "dono", cargo);
      const agora = new Date();
      await trx
        .updateTable("usuario_perfil")
        .set({ removido_em: agora, removido_por: quem.usuarioId })
        .where("usuario_id", "=", usuarioId)
        .where("perfil_codigo", "=", cargo)
        .where("removido_em", "is", null)
        .execute();
      // Se ela estava na estação com esse cargo, sai na hora.
      const saidas = await trx
        .updateTable("estacao_presenca")
        .set({ saiu_em: agora, motivo_saida: "saiu", ativa_desde: null })
        .where("usuario_id", "=", usuarioId)
        .where("cargo", "=", cargo)
        .where("saiu_em", "is", null)
        .returning("estacao_id")
        .execute();
      await ajustarAtivas(trx, saidas.map((x) => x.estacao_id));
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "tirar_cargo", cargo }, ip: quem.ip });
      if (ehSocio) await avisarSociosInvestidores(trx, quem, { operacao: "tirar_cargo", alvoId: usuarioId, cargo });
    },
    [],
    { primeiro: (trx) => travarMudancaDeCargo(trx, quem, "tirar_cargo", usuarioId), antesDaPessoa: (trx) => travarChaveDoDesconto(trx, usuarioId) },
  ).catch(async (e) => {
    await registrarSeRecusa(db, quem, e);
    throw e;
  });
}

/**
 * Desliga o funcionário: corta o acesso na hora (sessões abertas revogadas e saída de
 * qualquer estação) e registra. Nada é apagado.
 */
export async function desligarUsuario(db: Banco, ator: Ator | null, usuarioId: number): Promise<void> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const alvo = await conferirAlvo(db, quem, usuarioId, "desligar");
  // Tablets dela, depois a chave do desconto, depois a linha dela, depois as sessões e as presenças (decisões 0064, item e,
  // e 0062, item 4): desligar tira o desconto, então espera o "Pagar" e o caixa que já conferiram a chave.
  await naOrdemDosTablets(
    db,
    usuarioId,
    async (trx) => {
      const atuais = await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo);
      const ehSocio = atuais.includes("dono");
      await conferirSocioInvestidor(trx, quem, "desligar", usuarioId, ehSocio, ehSocio);
      const agora = new Date();
      const r = await trx.updateTable("usuario").set({ ativo: false, desligado_em: agora }).where("id", "=", usuarioId).where("ativo", "=", true).executeTakeFirst();
      if (r.numUpdatedRows === 0n) throw new ErroDeRegra("conflito", "Este usuário já está desligado.");
      await trx.updateTable("sessao").set({ revogada_em: agora }).where("usuario_id", "=", usuarioId).where("revogada_em", "is", null).execute();
      const saidas = await trx
        .updateTable("estacao_presenca")
        .set({ saiu_em: agora, motivo_saida: "desligado", ativa_desde: null })
        .where("usuario_id", "=", usuarioId)
        .where("saiu_em", "is", null)
        .returning("estacao_id")
        .execute();
      await ajustarAtivas(trx, saidas.map((x) => x.estacao_id));
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "desligar" }, ip: quem.ip });
      if (ehSocio) await avisarSociosInvestidores(trx, quem, { operacao: "desligar", alvoId: usuarioId });
    },
    [],
    { primeiro: (trx) => travarMudancaDeCargo(trx, quem, "desligar", usuarioId), antesDaPessoa: (trx) => travarChaveDoDesconto(trx, usuarioId) },
  ).catch(async (e) => {
    await registrarSeRecusa(db, quem, e);
    throw e;
  });
}

// ---------------------------------------------------------------- CPF da pessoa (decisão 0063)

const dadosCpf = z.object({ cpf: z.string({ error: "Informe o CPF (11 números)." }).max(40) }).strict();

/**
 * Quem pode ver e mudar o CPF de alguém: quem cadastra funcionários e alcança a pessoa (`semAlcance`, como para mexer nos
 * cargos: todos os cargos dela, todos da sua unidade; nunca um usuário técnico nem uma conta sem cargo). O próprio CPF
 * também, com a mesma regra (o sócio investidor informa o dele; o gerente, que não dá o cargo de gerente, não).
 */
async function conferirAlvoDoCpf(db: Banco, quem: Ator, usuarioId: number, operacao: string) {
  if (usuarioId !== quem.usuarioId) return conferirAlvo(db, quem, usuarioId, operacao);
  const vigentes = await cargosVigentes(db, usuarioId);
  const motivo = semAlcance(quem, quem.login, vigentes);
  if (motivo) await recusar(db, quem, operacao, usuarioId, motivo, motivo === "cargo_acima" ? "Seu cargo não mexe no CPF de quem tem o seu cargo. Peça ao sócio investidor." : MENSAGEM_SEM_ALCANCE[motivo]);
  return { ativo: true, cargosAlvo: vigentes.map((c) => c.cargo) };
}

/**
 * Informa ou corrige o CPF de uma pessoa (quem cadastra funcionários e pode mexer nela, `conferirAlvoDoCpf`; também
 * desligada, para a volta achar a matrícula). A linha anterior fica no histórico, encerrada com quem e quando. A auditoria diz só que mudou.
 */
export async function definirCpfDoUsuario(db: Banco, ator: Ator | null, usuarioId: number, dados: unknown): Promise<{ cpf: NonNullable<UsuarioResumo["cpf"]> }> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  const parse = dadosCpf.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Informe o CPF (11 números).");
  const cpf = cpfDoCadastro(parse.data.cpf);
  const alvo = await conferirAlvoDoCpf(db, quem, usuarioId, "cpf");
  try {
    await db.transaction().execute(async (trx) => {
      await travarEConferir(trx, quem, usuarioId, alvo.cargosAlvo);
      const dono = await donoDoCpf(trx, resumoDoCpf(cpf));
      if (dono && dono.usuarioId !== usuarioId) {
        const outro = await trx.selectFrom("usuario").select(["nome", "login", "matricula", "ativo"]).where("id", "=", dono.usuarioId).executeTakeFirstOrThrow();
        // Só diz quem é para quem alcança a dona do CPF (cargo E unidade, semAlcance); para os outros, a resposta genérica
        // (o CPF não vira consulta de quem é quem, nem de outra unidade). A recusa é registrada fora da transação.
        if (semAlcance(quem, outro.login, await cargosVigentes(trx, dono.usuarioId))) throw new CpfDeQuemNaoAlcanca("cpf");
        throw new ErroDeRegra("conflito", `Este CPF já é de ${outro.nome} (matrícula ${formatarMatricula(outro.matricula)}${outro.ativo ? "" : ", desligada"}). Cada pessoa tem um CPF só.`);
      }
      const tinha = (await cpfsVigentes(trx, [usuarioId])).has(usuarioId);
      if (!(await gravarCpf(trx, usuarioId, cpf, quem.usuarioId))) return;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "usuarios.gerenciar",
        resultado: "permitido",
        alvoTipo: "usuario",
        alvoId: usuarioId,
        detalhes: { operacao: "cpf", mudanca: tinha ? "corrigido" : "informado" },
        ip: quem.ip,
      });
    });
  } catch (e) {
    if (e instanceof CpfDeQuemNaoAlcanca) await recusarCpfDeQuemNaoAlcanca(db, quem, e.operacao);
    if ((e as { code?: string }).code === "23505") throw new ErroDeRegra("conflito", "Este CPF acabou de ser cadastrado para outra pessoa. Atualize a lista e confira.");
    throw e;
  }
  return { cpf: { situacao: "informado", mascarado: cpfMascarado(cpf) } };
}

/**
 * O CPF inteiro de uma pessoa, para conferir ("Mostrar CPF"). Fica na auditoria que alguém viu (sem o número). Por gravar
 * auditoria, a rota é POST (com a conferência de origem), não GET.
 */
export async function verCpfDoUsuario(db: Banco, ator: Ator | null, usuarioId: number): Promise<{ cpf: string }> {
  const quem = await exigir(db, ator, "usuarios.gerenciar", { tipo: "usuario", id: usuarioId });
  await conferirAlvoDoCpf(db, quem, usuarioId, "ver_cpf");
  const cifrado = (await cpfsVigentes(db, [usuarioId])).get(usuarioId);
  if (!cifrado) throw new ErroDeRegra("nao_encontrado", "Esta pessoa ainda não tem CPF no cadastro.");
  const d = decifrarCpf(cifrado);
  if (!d) throw new ErroDeRegra("conflito", "Não deu para ler o CPF guardado (ele foi gravado em outro ambiente). Informe o CPF de novo.");
  await auditar(db, { usuarioId: quem.usuarioId, acao: "usuarios.gerenciar", resultado: "permitido", alvoTipo: "usuario", alvoId: usuarioId, detalhes: { operacao: "ver_cpf" }, ip: quem.ip });
  return { cpf: cpfFormatado(d) };
}
