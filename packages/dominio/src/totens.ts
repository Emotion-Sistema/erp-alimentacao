/**
 * Totens de autoatendimento: o aparelho (decisão 0066, item 5; PR T1a). No molde da estação da cozinha (token do aparelho
 * só pelo resumo no banco, revogação) e do código de uso único da loja online (decisão 0061: sal e resumo, duas etapas no
 * banco, limite de tentativas no banco).
 *
 * Lado da gestão (Configurações, Totens; ação `totens.gerenciar`, hipótese H35: sócios, administrador e programador):
 *   - cadastrarTotem: o gerente logado dá o nome e recebe o código de pareamento (10 caracteres, 10 minutos, uma vez só);
 *   - gerarCodigoDoTotem: "Gerar outro código" para um totem ainda não pareado (o anterior é encerrado);
 *   - revogarTotem: desliga o totem de vez (o aparelho perde o acesso na hora; outro aparelho é outro cadastro);
 *   - listarTotens: os totens da unidade, com a situação, quem e quando.
 * A gestão guarda só o sal e o resumo do código; o código aparece uma vez, na resposta de quem gerou.
 *
 * Lado do aparelho (o app do totem, PR T3a, com o papel de banco `erp_totem`; sem pessoa logada):
 *   - parearTotem(db, { codigo }, { ip }): troca o código por um token novo (sem o IP, recusado). Devolve o token UMA vez; o app grava no
 *     cookie `COOKIE_DO_TOTEM` (`__Host-`, HttpOnly, Secure, SameSite=Strict, caminho "/") e o banco fica só com o resumo.
 *     O app do totem vai expor isso numa rota própria, por exemplo `POST /api/totem/parear` com `{ "codigo": "ABCDE-FGHJK" }`,
 *     com conferirOrigem, corpo pequeno e o limite de requisições (como a loja), e responder só `{ id, nome }` e o cookie;
 *   - exigirTotem(db, token, { unidadeId }): o totem do cookie, pareado e não revogado (e da unidade pedida); senão recusa
 *     e registra. Toda rota do totem começa por aqui.
 *   - registrarBatimentoDoTotem(db, token, { unidadeId, estado }): o "estou vivo" (PR T1b, H50), a cada 30 s; o banco grava
 *     no máximo uma batida a cada 20 s. O estado do papel, da impressora e da maquininha (H29) é aceito e ignorado (H53).
 *
 * Lado do worker (PR T1b): vigiarSinalDosTotens, a cada minuto: o alerta "totem sem sinal" (um por episódio) e o "voltou".
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { CARGOS, pode, type Cargo } from "./permissoes";
import { ErroDeRegra } from "./erros";
import { LimitePorMinuto } from "./limite-por-minuto";
import { reservarTentativa } from "./limite-tentativa";
import { semControle } from "./loja-online-esquemas";
import { exigir, hashToken, novoToken, type Ator } from "./sessao";
import {
  ALFABETO_DO_CODIGO_DO_TOTEM,
  BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS,
  CARACTERES_DO_CODIGO_DO_TOTEM,
  CODIGO_DO_TOTEM_NAO_SERVIU,
  CODIGO_DO_TOTEM_VALE_MINUTOS,
  CODIGOS_DO_TOTEM_POR_HORA,
  FORMATO_DO_CODIGO_DO_TOTEM,
  normalizarCodigoDoTotem,
  ORIGEM_DESCONHECIDA,
  PAREAMENTO_BLOQUEADO,
  TOTEM_NAO_PAREADO,
  TOTEM_SEM_SINAL_MINUTOS,
  type BatimentoDoTotem,
  type CodigoDoTotemGerado,
  type EstadoDoAparelhoDoTotem,
  type SinalDoTotem,
  type SituacaoDoTotem,
  type TotemDaLista,
  type TotemDoAparelho,
} from "./totens-comum";
import { validar } from "./validar";
import { desligarMaquininhaNaTrx } from "./totem-maquininha";

/** Revogar o totem com um pagamento aberto na maquininha dele (H296). */
export const TOTEM_COM_PAGAMENTO_NA_MAQUININHA = "A maquininha deste totem tem um pagamento aberto agora (o cliente pode estar pagando). Espere terminar e revogue de novo.";

export * from "./totens-comum";
export * from "./totem-cobranca";

const ACAO = "totens.gerenciar" as const;
const iso = (d: Date | string) => new Date(d).toISOString();

/** O resumo guardado: SHA-256 de sal + código (o mesmo que a função totem_pareamento_tentar calcula no banco). */
export const resumoDoCodigoDoTotem = (sal: Buffer, codigo: string) => createHash("sha256").update(Buffer.concat([sal, Buffer.from(codigo, "utf8")])).digest();

/** Sorteado com o gerador seguro do sistema, caractere por caractere. */
export function sortearCodigoDoTotem(): string {
  let c = "";
  for (let i = 0; i < CARACTERES_DO_CODIGO_DO_TOTEM; i++) c += ALFABETO_DO_CODIGO_DO_TOTEM[randomInt(ALFABETO_DO_CODIGO_DO_TOTEM.length)];
  return c;
}

// ---------------------------------------------------------------- gestão

/**
 * A permissão no cargo ativo (exigir) e uma sessão da própria pessoa, num aparelho dela (não o tablet da cozinha), com
 * unidade: o totem é da unidade do cargo ativo.
 */
async function exigirGestor(db: Banco, ator: Ator | null, id?: number): Promise<Ator & { unidadeId: number }> {
  const a = await exigir(db, ator, ACAO, { tipo: "totem", id });
  if (!a.sessaoId || a.estacaoId !== null) {
    await auditar(db, { usuarioId: a.usuarioId, acao: ACAO, resultado: "recusado", alvoTipo: "totem", alvoId: id, detalhes: { motivo: "sem_sessao_propria" }, ip: a.ip });
    throw new ErroDeRegra("sem_permissao", "Cuide dos totens entrando com o seu usuário, no seu aparelho (não no tablet da cozinha).");
  }
  if (a.unidadeId === null) throw new ErroDeRegra("dados_invalidos", "Seu usuário não tem unidade.");
  return a as Ator & { unidadeId: number };
}

/** Contra clique repetido sem fim: quantos códigos a mesma pessoa gera por hora (na transação: o que falha não conta). */
async function reservarGeracao(db: Banco, a: Ator) {
  if (!(await reservarTentativa(db, [{ chave: `totem_codigo:gerar:${a.usuarioId}`, maximo: CODIGOS_DO_TOTEM_POR_HORA, janela: "hora" }])))
    throw new ErroDeRegra("bloqueado", "Muitos códigos de totem nesta hora. Use o último que você gerou ou espere um pouco.");
}

/** Os códigos abertos do totem acabam: "vencido" (na hora em que venceu) ou `como` (agora). Dentro da transação. */
async function encerrarAbertos(trx: Banco, a: Ator, totemId: number, como: "substituido" | "revogado") {
  const vencidos = (
    await sql<{ id: string }>`UPDATE totem_codigo SET encerrado_em = expira_em, encerramento = 'vencido'
      WHERE totem_id = ${totemId} AND encerrado_em IS NULL AND expira_em <= now() RETURNING id`.execute(trx)
  ).rows;
  const outros = (
    await sql<{ id: string }>`UPDATE totem_codigo SET encerrado_em = now(), encerramento = ${como}
      WHERE totem_id = ${totemId} AND encerrado_em IS NULL RETURNING id`.execute(trx)
  ).rows;
  for (const [lista, operacao] of [
    [vencidos, "codigo_vencido"],
    [outros, como === "substituido" ? "codigo_substituido" : "codigo_revogado"],
  ] as const)
    for (const c of lista)
      await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "totem", alvoId: totemId, detalhes: { operacao, codigo: c.id }, ip: a.ip });
}

/** Um código novo para o totem, valendo 10 minutos pelo relógio do banco. Dentro da transação. */
async function novoCodigo(trx: Banco, a: Ator, totemId: number): Promise<CodigoDoTotemGerado> {
  const codigo = sortearCodigoDoTotem();
  const sal = randomBytes(16);
  // A hora e o prazo são do banco (gatilho totem_codigo_hora_do_banco): agora e mais 10 minutos.
  const novo = (
    await sql<{ id: string; expira_em: Date; agora: Date }>`
      INSERT INTO totem_codigo (totem_id, sal, resumo, criado_por)
      VALUES (${totemId}, ${sal}, ${resumoDoCodigoDoTotem(sal, codigo)}, ${a.usuarioId})
      RETURNING id, expira_em, criado_em AS agora`.execute(trx)
  ).rows[0]!;
  // Na auditoria, o número do código (nunca o código).
  await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "totem", alvoId: totemId, detalhes: { operacao: "gerar_codigo", codigo: novo.id, cargoAtivo: a.cargoAtivo }, ip: a.ip });
  return { totemId, codigo, expiraEm: iso(novo.expira_em), agora: iso(novo.agora), valeMinutos: CODIGO_DO_TOTEM_VALE_MINUTOS };
}

const esquemaCadastro = z
  .object(
    {
      nome: z
        .string({ error: "Dê um nome ao totem (ex.: Totem da entrada)." })
        .trim()
        .min(2, "O nome do totem precisa de pelo menos 2 letras.")
        .max(40, "O nome do totem tem no máximo 40 letras.")
        .refine(semControle, "O nome do totem tem caracteres inválidos."),
    },
    { error: "Dados inválidos." },
  )
  .strict();
const esquemaVazio = z.object({}, { error: "Dados inválidos." }).strict();

/**
 * Cadastra o totem na unidade de quem está logado e gera o primeiro código de pareamento, numa transação só. Devolve o
 * código uma vez, para a tela mostrar.
 */
export async function cadastrarTotem(db: Banco, ator: Ator | null, dados: unknown): Promise<CodigoDoTotemGerado & { nome: string }> {
  const a = await exigirGestor(db, ator);
  const d = validar(esquemaCadastro, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await reservarGeracao(trx, a);
      const t = (
        await sql<{ id: number; nome: string }>`INSERT INTO totem (unidade_id, nome, criado_por) VALUES (${a.unidadeId}, ${d.nome}, ${a.usuarioId}) RETURNING id, nome`.execute(trx)
      ).rows[0]!;
      await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "totem", alvoId: t.id, detalhes: { operacao: "cadastrar", nome: t.nome }, ip: a.ip });
      return { ...(await novoCodigo(trx, a, t.id)), nome: t.nome };
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new ErroDeRegra("conflito", "Já existe um totem com esse nome. Escolha outro nome.");
    throw e;
  }
}

/** Trava o totem da unidade de quem age (sempre antes dos códigos, a mesma ordem do banco). */
async function travarTotem(trx: Banco, a: Ator & { unidadeId: number }, totemId: number) {
  return (
    await sql<{ id: number; nome: string; pareado_em: Date | null; revogado_em: Date | null }>`
      SELECT id, nome, pareado_em, revogado_em FROM totem WHERE id = ${totemId} AND unidade_id = ${a.unidadeId} FOR UPDATE`.execute(trx)
  ).rows[0];
}

/** "Gerar outro código": só para totem ainda não pareado e não revogado. O código aberto de antes acaba. */
export async function gerarCodigoDoTotem(db: Banco, ator: Ator | null, totemId: number, dados: unknown = {}): Promise<CodigoDoTotemGerado> {
  const a = await exigirGestor(db, ator, totemId);
  validar(esquemaVazio, dados);
  return db.transaction().execute(async (trx) => {
    const t = await travarTotem(trx, a, totemId);
    if (!t) throw new ErroDeRegra("nao_encontrado", "Totem não encontrado.");
    if (t.revogado_em) throw new ErroDeRegra("conflito", "Este totem foi revogado. Para usar o aparelho de novo, cadastre outro totem.");
    if (t.pareado_em) throw new ErroDeRegra("conflito", "Este totem já está pareado. Para trocar o aparelho, revogue e cadastre outro totem.");
    await reservarGeracao(trx, a);
    await encerrarAbertos(trx, a, totemId, "substituido");
    return novoCodigo(trx, a, totemId);
  });
}

/**
 * Revoga o totem: o aparelho perde o acesso na hora (o token deixa de valer em toda rota do totem) e o código aberto, se
 * houver, acaba. Nada se apaga; revogado não volta.
 */
export async function revogarTotem(db: Banco, ator: Ator | null, totemId: number, dados: unknown = {}): Promise<{ id: number; revogadoEm: string }> {
  const a = await exigirGestor(db, ator, totemId);
  validar(esquemaVazio, dados);
  return db.transaction().execute(async (trx) => {
    const t = await travarTotem(trx, a, totemId);
    if (!t || t.revogado_em) throw new ErroDeRegra("nao_encontrado", "Totem não encontrado ou já revogado.");
    // A maquininha ligada a ele é desligada junto (revisão do PR 656, B1; H296): senão ficaria presa a um totem que não volta.
    // Com um pagamento aberto nela, a revogação é recusada (o cliente pode estar pagando).
    await desligarMaquininhaNaTrx(trx, { totemId, por: a.usuarioId, ip: a.ip, motivo: "totem_revogado" }).catch((e: unknown) => {
      if (e instanceof ErroDeRegra) throw new ErroDeRegra("conflito", TOTEM_COM_PAGAMENTO_NA_MAQUININHA);
      throw e;
    });
    await encerrarAbertos(trx, a, totemId, "revogado");
    const r = (await sql<{ revogado_em: Date }>`UPDATE totem SET revogado_em = now(), revogado_por = ${a.usuarioId} WHERE id = ${totemId} RETURNING revogado_em`.execute(trx)).rows[0]!;
    await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "totem", alvoId: totemId, detalhes: { operacao: "revogar", nome: t.nome, estavaPareado: !!t.pareado_em }, ip: a.ip });
    return { id: totemId, revogadoEm: iso(r.revogado_em) };
  });
}

/** Os totens da unidade de quem está logado: os que valem primeiro (pelo nome), depois os revogados (o mais recente antes). */
export async function listarTotens(db: Banco, ator: Ator | null): Promise<TotemDaLista[]> {
  const a = await exigirGestor(db, ator);
  const linhas = (
    await sql<{
      id: number;
      nome: string;
      criado_em: Date;
      criado_por: string;
      pareado_em: Date | null;
      pareado_por: string | null;
      revogado_em: Date | null;
      revogado_por: string | null;
      codigo_ate: Date | null;
      ultima_em: Date | null;
      ha_minutos: number | null;
      sem_sinal: boolean;
    }>`
      SELECT t.id, t.nome, t.criado_em, uc.nome AS criado_por, t.pareado_em, up.nome AS pareado_por, t.revogado_em, ur.nome AS revogado_por,
        (SELECT c.expira_em FROM totem_codigo c WHERE c.totem_id = t.id AND c.encerrado_em IS NULL AND c.expira_em > now()) AS codigo_ate,
        -- A última batida (PR T1b) e o sinal pela regra dos 3 minutos, no relógio do banco (o totem que nunca bateu conta do pareamento).
        b.ultima_em, floor(extract(epoch FROM now() - b.ultima_em) / 60)::int AS ha_minutos,
        coalesce(coalesce(b.ultima_em, t.pareado_em) < now() - make_interval(mins => ${TOTEM_SEM_SINAL_MINUTOS}), false) AS sem_sinal
      FROM totem t
      LEFT JOIN totem_conexao b ON b.totem_id = t.id
      JOIN usuario uc ON uc.id = t.criado_por
      LEFT JOIN usuario up ON up.id = t.pareado_por
      LEFT JOIN usuario ur ON ur.id = t.revogado_por
      WHERE t.unidade_id = ${a.unidadeId}
      ORDER BY (t.revogado_em IS NOT NULL), CASE WHEN t.revogado_em IS NULL THEN lower(t.nome) END, t.revogado_em DESC, t.id`.execute(db)
  ).rows;
  return linhas.map((t) => {
    const situacao: SituacaoDoTotem = t.revogado_em ? "revogado" : t.pareado_em ? "pareado" : t.codigo_ate ? "aguardando" : "sem_codigo";
    const sinal: SinalDoTotem | null = situacao !== "pareado" ? null : t.sem_sinal ? "sem_sinal" : t.ultima_em ? "conectado" : "esperando";
    return {
      id: t.id,
      nome: t.nome,
      situacao,
      criadoEm: iso(t.criado_em),
      criadoPor: t.criado_por,
      pareadoEm: t.pareado_em ? iso(t.pareado_em) : null,
      pareadoPor: t.pareado_por,
      revogadoEm: t.revogado_em ? iso(t.revogado_em) : null,
      revogadoPor: t.revogado_por,
      codigoAte: situacao === "aguardando" && t.codigo_ate ? iso(t.codigo_ate) : null,
      sinal,
      ultimaConexaoEm: t.ultima_em ? iso(t.ultima_em) : null,
      ultimaConexaoHaMinutos: t.ultima_em ? Math.max(0, Number(t.ha_minutos)) : null,
    };
  });
}

// ---------------------------------------------------------------- aparelho (papel erp_totem)

const esquemaParear = z.object({ codigo: z.string({ error: FORMATO_DO_CODIGO_DO_TOTEM }).max(40, FORMATO_DO_CODIGO_DO_TOTEM) }, { error: FORMATO_DO_CODIGO_DO_TOTEM }).strict();

/** O resumo do IP para o limite por IP (no banco fica só o resumo, nunca o IP). */
export const resumoDaOrigemDoTotem = (ip: string) => createHash("sha256").update(`totem-ip:${ip}`, "utf8").digest("hex");

/**
 * O aparelho troca o código de pareamento por um token novo. Sem o IP, recusado (H37: o limite é por IP). Depois, as duas
 * etapas do banco, cada uma na sua transação (por isso `db` tem de ser o banco, nunca uma transação):
 *   1. totem_pareamento_tentar: registra a tentativa (com o resumo do token e o do IP) e confere o código, sem dizer; os
 *      limites (10 por IP a cada 10 minutos; teto de 500 em 15 minutos, somando todas) são contados ali;
 *   2. totem_pareamento_usar, com o mesmo resumo do token: dá o resultado e, se bateu, devolve o totem pareado.
 * Qualquer falha (errado, vencido, já usado, trocado por outro, totem revogado) dá a MESMA mensagem. Devolve o token uma
 * vez, para o cookie do aparelho; o banco fica só com o resumo.
 */
export async function parearTotem(db: Banco, dados: unknown, origem: { ip: string | null }): Promise<{ token: string; totem: TotemDoAparelho }> {
  if (db.isTransaction) throw new Error("parearTotem não roda dentro de transação: as duas etapas do código precisam de transações próprias.");
  const d = validar(esquemaParear, dados);
  const codigo = normalizarCodigoDoTotem(d.codigo);
  if (!codigo) throw new ErroDeRegra("dados_invalidos", FORMATO_DO_CODIGO_DO_TOTEM);
  if (!origem.ip || !origem.ip.trim()) throw new ErroDeRegra("sem_permissao", ORIGEM_DESCONHECIDA);
  const token = novoToken();
  const resumo = hashToken(token);
  const tentativa = (await sql<{ id: string | null }>`SELECT totem_pareamento_tentar(${codigo}, ${resumo}, ${resumoDaOrigemDoTotem(origem.ip.trim())}) AS id`.execute(db)).rows[0]!.id;
  if (tentativa === null) throw new ErroDeRegra("bloqueado", PAREAMENTO_BLOQUEADO);
  const t = (await sql<{ id: number; unidade_id: number; nome: string }>`SELECT id, unidade_id, nome FROM totem_pareamento_usar(${tentativa}, ${resumo})`.execute(db)).rows[0];
  if (!t) throw new ErroDeRegra("sem_permissao", CODIGO_DO_TOTEM_NAO_SERVIU);
  return { token, totem: { id: t.id, nome: t.nome, unidadeId: t.unidade_id } };
}

/**
 * As recusas de acesso do totem que vão para a auditoria: as 20 primeiras de cada motivo a cada 10 minutos, como na
 * gestão (Portão 3). A auditoria não se apaga (RC-17): sem isso, um estranho na internet a encheria só chamando as rotas sem
 * ser um totem. O uso normal (um aparelho despareado, um totem revogado) aparece; numa enxurrada, fica o começo dela em cada
 * janela. O totem revogado divide a conta com os tokens inventados (os dois são "token_invalido"): no meio de uma enxurrada, a
 * tentativa dele pode não ser gravada. A conta é na memória do servidor do totem (um processo só).
 */
export const RECUSAS_DO_TOTEM_NA_AUDITORIA = { porJanela: 20, janelaMinutos: 10 } as const;
const novaContaDasRecusas = () => new LimitePorMinuto(RECUSAS_DO_TOTEM_NA_AUDITORIA.porJanela, 1_000, RECUSAS_DO_TOTEM_NA_AUDITORIA.janelaMinutos * 60_000);
let recusasNaAuditoria = novaContaDasRecusas();
/** Só para os testes: começa a conta das recusas do zero. */
export function zerarRecusasDoTotem() {
  recusasNaAuditoria = novaContaDasRecusas();
}

/** A recusa de acesso do totem na auditoria, pela função do banco (sempre com o autor técnico do totem), até o teto da janela. */
async function recusarAcessoDoTotem(db: Banco, motivo: "sem_token" | "token_invalido" | "outra_unidade", totemId: number | undefined, ip: string | null | undefined): Promise<void> {
  if (!recusasNaAuditoria.permitir(`${motivo}:${totemId ?? ""}`)) return;
  await sql`SELECT totem_acesso_recusado(${motivo}, ${totemId ?? null}::integer, ${ip ?? null}::text)`.execute(db);
}

/**
 * O totem do token (cookie do aparelho): pareado e não revogado e, se pedida, da unidade certa. Senão recusa e registra na
 * auditoria, pela função do banco, com o autor técnico do totem (até o teto por janela, RECUSAS_DO_TOTEM_NA_AUDITORIA: não
 * vira enchente de registros). Toda rota do totem começa aqui.
 */
export async function exigirTotem(db: Banco, token: unknown, opcoes: { unidadeId?: number; ip?: string | null } = {}): Promise<TotemDoAparelho> {
  const recusar = (motivo: "sem_token" | "token_invalido" | "outra_unidade", totemId?: number) => recusarAcessoDoTotem(db, motivo, totemId, opcoes.ip);
  if (typeof token !== "string" || token.length === 0) {
    await recusar("sem_token");
    throw new ErroDeRegra("nao_autenticado", TOTEM_NAO_PAREADO);
  }
  const t =
    token.length > 200 ? undefined : (await sql<{ id: number; unidade_id: number; nome: string }>`SELECT id, unidade_id, nome FROM totem_do_token(${hashToken(token)})`.execute(db)).rows[0];
  if (!t) {
    // Token que não é de nenhum totem pareado: inventado, de totem revogado ou de antes de parear.
    await recusar("token_invalido");
    throw new ErroDeRegra("nao_autenticado", TOTEM_NAO_PAREADO);
  }
  if (opcoes.unidadeId !== undefined && t.unidade_id !== opcoes.unidadeId) {
    await recusar("outra_unidade", t.id);
    throw new ErroDeRegra("sem_permissao", "Este totem é de outra unidade.");
  }
  return { id: t.id, nome: t.nome, unidadeId: t.unidade_id };
}

// ---------------------------------------------------------------- batimento (PR T1b, migração 0121)

/**
 * O "estou vivo" do totem (H50). Começa por exigirTotem (totem revogado, token inventado ou de outra unidade: recusado e
 * registrado); depois a função estreita do banco, com o resumo do token, confere de novo (a revogação no meio do caminho
 * também recusa) e grava a última conexão, no máximo uma vez a cada 20 segundos: a batida mais cedo responde `gravado: false`
 * e não grava nada. O estado do aparelho (H29, tipo EstadoDoAparelhoDoTotem) é opcional e IGNORADO (H53): nem lido, nem
 * gravado, nem registrado, nem motivo para recusar a batida. Quando houver aparelho escolhido e testado na loja (RC-04), um PR
 * próprio passa a conferir, gravar e avisar.
 */
export async function registrarBatimentoDoTotem(
  db: Banco,
  token: unknown,
  opcoes: { unidadeId?: number; ip?: string | null; estado?: EstadoDoAparelhoDoTotem } = {},
): Promise<BatimentoDoTotem> {
  const t = await exigirTotem(db, token, { unidadeId: opcoes.unidadeId, ip: opcoes.ip });
  const r = (
    await sql<{ totem_id: number; gravado: boolean; ultima_em: Date }>`SELECT totem_id, gravado, ultima_em FROM totem_batimento(${hashToken(token as string)})`.execute(db)
  ).rows[0];
  if (!r || r.totem_id !== t.id) {
    // Revogado entre a conferência e a batida.
    await recusarAcessoDoTotem(db, "token_invalido", undefined, opcoes.ip);
    throw new ErroDeRegra("nao_autenticado", TOTEM_NAO_PAREADO);
  }
  return { gravado: r.gravado, ultimaEm: iso(r.ultima_em), proximaEmSegundos: BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS };
}

// ---------------------------------------------------------------- "totem sem sinal" (worker, PR T1b)

/**
 * Quem recebe os alertas de sinal do totem (H51): os gerentes (sócio gerente e gerente) e quem gerencia os totens (a ação
 * `totens.gerenciar`, H35: sócios, administrador e programador). Tirado da matriz: se a H35 mudar, muda junto.
 */
export const PARA_O_SINAL_DO_TOTEM: readonly Cargo[] = [...new Set<Cargo>(["gerente_geral", "gerente", ...CARGOS.filter((c) => pode(c, "totens.gerenciar"))])];

export const TIPOS_DE_AVISO_DO_SINAL_DO_TOTEM = { semSinal: "totem.sem_sinal", voltou: "totem.voltou" } as const;

/** Por quanto tempo o alerta de sinal fica na caixa de quem ainda não o recebeu (H51): 12 horas. */
const ALERTA_DO_SINAL_VALE_MINUTOS = 12 * 60;

/** O dia (AAAA-MM-DD) de um instante no fuso da loja. */
const diaNaLoja = (d: Date, fuso: string) => d.toLocaleDateString("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * Quando, para o texto do alerta, pelo dia da loja (revisão do PR 440, B4): "às 22:15" no mesmo dia da vigia, "ontem às
 * 22:15" no dia anterior, "24/12 às 22:15" antes disso.
 */
export function quandoNaLoja(d: Date, agora: Date, fuso: string): string {
  const hora = d.toLocaleTimeString("pt-BR", { timeZone: fuso, hour: "2-digit", minute: "2-digit" });
  const dia = diaNaLoja(d, fuso);
  if (dia === diaNaLoja(agora, fuso)) return `às ${hora}`;
  const ontem = new Date(`${diaNaLoja(agora, fuso)}T12:00:00Z`);
  ontem.setUTCDate(ontem.getUTCDate() - 1);
  if (dia === ontem.toISOString().slice(0, 10)) return `ontem às ${hora}`;
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)} às ${hora}`;
}

/**
 * A vigia do sinal dos totens, a cada minuto (worker). Numa transação: a função do banco abre os episódios "sem sinal" (um
 * por totem, só com a loja aberta há 3 minutos), encerra os que voltaram e marca os lembretes do dia (H55); aqui sai um
 * alerta por fato, na MESMA transação (o alerta e o fato nascem juntos ou nenhum dos dois). Duas vigias juntas não repetem
 * (trava e índice único no banco). O worker chama a vigia sem instante (a hora do banco); `agora` só nos testes, que rodam
 * como dono do banco (a regra com o instante não é de nenhum papel: revisão do PR 440, B1).
 */
export async function vigiarSinalDosTotens(db: Banco, opcoes: { agora?: Date } = {}): Promise<{ semSinal: number; voltaram: number; lembretes: number }> {
  const emTransacao = <T>(fn: (trx: Banco) => Promise<T>) => (db.isTransaction ? fn(db) : db.transaction().execute(fn));
  return emTransacao(async (trx) => {
    type Fato = { evento: "sem_sinal" | "voltou" | "lembrete"; episodio: string; totem_id: number; unidade_id: number; nome: string; sinal_em: Date; nunca_bateu: boolean; agora: Date };
    const fatos = (
      opcoes.agora
        ? await sql<Fato>`SELECT evento, episodio, totem_id, unidade_id, nome, sinal_em, nunca_bateu, agora FROM totem_sinal_vigiar_em(${opcoes.agora}::timestamptz)`.execute(trx)
        : await sql<Fato>`SELECT evento, episodio, totem_id, unidade_id, nome, sinal_em, nunca_bateu, agora FROM totem_sinal_vigiar()`.execute(trx)
    ).rows;
    const r = { semSinal: 0, voltaram: 0, lembretes: 0 };
    if (fatos.length === 0) return r;
    const fusos = new Map(
      (await sql<{ id: number; fuso_horario: string }>`SELECT id, fuso_horario FROM unidade WHERE id = ANY(${sql.val([...new Set(fatos.map((f) => f.unidade_id))])}::int[])`.execute(trx)).rows.map(
        (u) => [u.id, u.fuso_horario],
      ),
    );
    for (const f of fatos) {
      const quando = quandoNaLoja(new Date(f.sinal_em), new Date(f.agora), fusos.get(f.unidade_id) ?? "America/Sao_Paulo");
      const ultimo = f.nunca_bateu ? `não se conectou nenhuma vez desde o pareamento, ${quando}` : `o último contato foi ${quando}`;
      const dados = { totemId: f.totem_id, episodio: Number(f.episodio), sinalEm: iso(f.sinal_em) };
      const base = { unidadeId: f.unidade_id, paraCargos: PARA_O_SINAL_DO_TOTEM, validadeMinutos: ALERTA_DO_SINAL_VALE_MINUTOS };
      if (f.evento === "voltou") {
        await criarAlerta(trx, { ...base, tipo: TIPOS_DE_AVISO_DO_SINAL_DO_TOTEM.voltou, prioridade: "informativo", texto: `${f.nome} voltou a ter sinal ${quando}.`, dados });
        r.voltaram++;
      } else {
        const lembrete = f.evento === "lembrete";
        await criarAlerta(trx, {
          ...base,
          tipo: TIPOS_DE_AVISO_DO_SINAL_DO_TOTEM.semSinal,
          prioridade: "urgente",
          texto: `${f.nome} ${lembrete ? "continua" : "está"} sem sinal: ${ultimo}. Confira se o aparelho está ligado e com internet. Enquanto isso, os clientes podem pedir no caixa.`,
          dados: lembrete ? { ...dados, lembrete: diaNaLoja(new Date(f.agora), fusos.get(f.unidade_id) ?? "America/Sao_Paulo") } : dados,
        });
        if (lembrete) r.lembretes++;
        else r.semSinal++;
      }
    }
    return r;
  });
}
