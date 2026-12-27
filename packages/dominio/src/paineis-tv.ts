/**
 * A TV de retirada: a porta (decisão 0077; ideia 28, "senha para todos", PR 4; T4 real, parte 1). No MESMO molde do totem
 * pareado (totens.ts, migração 0118): cadastro e código de uso único pela gestão, pareamento em duas etapas no banco, token
 * só pelo resumo, revogação que vale na hora. Tabelas e cookie próprios (migração 0157): o token da TV só abre a fila.
 *
 * Lado da gestão (ação `tvs.gerenciar`, hipótese H1 da 0077: sócios, administrador e programador), por enquanto só pela API
 * (`/api/tvs`); a tela entra com a TV ligada (PR 5a):
 *   - cadastrarTv: dá o nome e recebe o código de pareamento (10 caracteres, 10 minutos, uma vez só);
 *   - gerarCodigoDaTv: "Gerar outro código" para uma TV ainda não pareada (o anterior é encerrado);
 *   - revogarTv: a TV perde o acesso na hora e não volta (outro aparelho é outro cadastro);
 *   - listarTvs: as TVs da unidade, com a situação, quem e quando.
 *
 * Lado do aparelho (o app do totem, papel `erp_totem`, rotas `/api/painel/...`):
 *   - parearTv(db, { codigo }, { ip }): troca o código por um token novo, para o cookie `COOKIE_DA_TV`;
 *   - exigirTv(db, token, { unidadeId, ip }): a TV do cookie, pareada e não revogada (e da unidade do servidor); senão
 *     recusa e registra;
 *   - filaDaTv(db, token, opcoes): a fila da unidade DA TV, pela função estreita `painel_fila` (só senha, situação, hora do
 *     pronto, modo e origem).
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { LimitePorMinuto } from "./limite-por-minuto";
import { MESAS_DA_LOJA } from "./mesas";
import { reservarTentativa } from "./limite-tentativa";
import { semControle } from "./loja-online-esquemas";
import { textoDaSenha } from "./pedidos-comum";
import { exigir, hashToken, novoToken, type Ator } from "./sessao";
import {
  CODIGO_DO_TOTEM_NAO_SERVIU,
  CODIGO_DO_TOTEM_VALE_MINUTOS,
  FORMATO_DO_CODIGO_DO_TOTEM,
  normalizarCodigoDoTotem,
  ORIGEM_DESCONHECIDA,
  PAREAMENTO_BLOQUEADO,
} from "./totens-comum";
import { resumoDoCodigoDoTotem, sortearCodigoDoTotem } from "./totens";
import {
  CODIGOS_DA_TV_POR_HORA,
  TV_NAO_PAREADA,
  type CodigoDaTvGerado,
  type FilaDaTv,
  type MesaNaTv,
  type OrigemDaSenhaNaTv,
  type SenhaNaTv,
  type SituacaoDaTv,
  type TvDaLista,
  type TvDoAparelho,
} from "./paineis-tv-comum";
import { validar } from "./validar";

export * from "./paineis-tv-comum";

const ACAO = "tvs.gerenciar" as const;
const iso = (d: Date | string) => new Date(d).toISOString();

// ---------------------------------------------------------------- gestão

/** A permissão no cargo ativo e uma sessão da própria pessoa (não o tablet da cozinha), com unidade: a TV é da unidade dela. */
async function exigirGestor(db: Banco, ator: Ator | null, id?: number): Promise<Ator & { unidadeId: number }> {
  const a = await exigir(db, ator, ACAO, { tipo: "painel_tv", id });
  if (!a.sessaoId || a.estacaoId !== null) {
    await auditar(db, { usuarioId: a.usuarioId, acao: ACAO, resultado: "recusado", alvoTipo: "painel_tv", alvoId: id, detalhes: { motivo: "sem_sessao_propria" }, ip: a.ip });
    throw new ErroDeRegra("sem_permissao", "Cuide das TVs entrando com o seu usuário, no seu aparelho (não no tablet da cozinha).");
  }
  if (a.unidadeId === null) throw new ErroDeRegra("dados_invalidos", "Seu usuário não tem unidade.");
  return a as Ator & { unidadeId: number };
}

async function reservarGeracao(db: Banco, a: Ator) {
  if (!(await reservarTentativa(db, [{ chave: `painel_codigo:gerar:${a.usuarioId}`, maximo: CODIGOS_DA_TV_POR_HORA, janela: "hora" }])))
    throw new ErroDeRegra("bloqueado", "Muitos códigos de TV nesta hora. Use o último que você gerou ou espere um pouco.");
}

/** Os códigos abertos da TV acabam: "vencido" (na hora em que venceu) ou `como` (agora). Dentro da transação. */
async function encerrarAbertos(trx: Banco, a: Ator, tvId: number, como: "substituido" | "revogado") {
  const vencidos = (
    await sql<{ id: string }>`UPDATE painel_tv_codigo SET encerrado_em = expira_em, encerramento = 'vencido'
      WHERE tv_id = ${tvId} AND encerrado_em IS NULL AND expira_em <= now() RETURNING id`.execute(trx)
  ).rows;
  const outros = (
    await sql<{ id: string }>`UPDATE painel_tv_codigo SET encerrado_em = now(), encerramento = ${como}
      WHERE tv_id = ${tvId} AND encerrado_em IS NULL RETURNING id`.execute(trx)
  ).rows;
  for (const [lista, operacao] of [
    [vencidos, "codigo_vencido"],
    [outros, como === "substituido" ? "codigo_substituido" : "codigo_revogado"],
  ] as const)
    for (const c of lista)
      await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "painel_tv", alvoId: tvId, detalhes: { operacao, codigo: c.id }, ip: a.ip });
}

/** Um código novo para a TV, valendo 10 minutos pelo relógio do banco. Dentro da transação. */
async function novoCodigo(trx: Banco, a: Ator, tvId: number): Promise<CodigoDaTvGerado> {
  const codigo = sortearCodigoDoTotem();
  const sal = randomBytes(16);
  const novo = (
    await sql<{ id: string; expira_em: Date; agora: Date }>`
      INSERT INTO painel_tv_codigo (tv_id, sal, resumo, criado_por)
      VALUES (${tvId}, ${sal}, ${resumoDoCodigoDoTotem(sal, codigo)}, ${a.usuarioId})
      RETURNING id, expira_em, criado_em AS agora`.execute(trx)
  ).rows[0]!;
  await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "painel_tv", alvoId: tvId, detalhes: { operacao: "gerar_codigo", codigo: novo.id, cargoAtivo: a.cargoAtivo }, ip: a.ip });
  return { tvId, codigo, expiraEm: iso(novo.expira_em), agora: iso(novo.agora), valeMinutos: CODIGO_DO_TOTEM_VALE_MINUTOS };
}

const esquemaCadastro = z
  .object(
    {
      nome: z
        .string({ error: "Dê um nome à TV (ex.: TV da retirada)." })
        .trim()
        .min(2, "O nome da TV precisa de pelo menos 2 letras.")
        .max(40, "O nome da TV tem no máximo 40 letras.")
        .refine(semControle, "O nome da TV tem caracteres inválidos."),
    },
    { error: "Dados inválidos." },
  )
  .strict();
const esquemaVazio = z.object({}, { error: "Dados inválidos." }).strict();

/** Cadastra a TV na unidade de quem está logado e gera o primeiro código, numa transação só. O código aparece uma vez. */
export async function cadastrarTv(db: Banco, ator: Ator | null, dados: unknown): Promise<CodigoDaTvGerado & { nome: string }> {
  const a = await exigirGestor(db, ator);
  const d = validar(esquemaCadastro, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await reservarGeracao(trx, a);
      const t = (await sql<{ id: number; nome: string }>`INSERT INTO painel_tv (unidade_id, nome, criado_por) VALUES (${a.unidadeId}, ${d.nome}, ${a.usuarioId}) RETURNING id, nome`.execute(trx)).rows[0]!;
      await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "painel_tv", alvoId: t.id, detalhes: { operacao: "cadastrar", nome: t.nome }, ip: a.ip });
      return { ...(await novoCodigo(trx, a, t.id)), nome: t.nome };
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new ErroDeRegra("conflito", "Já existe uma TV com esse nome. Escolha outro nome.");
    throw e;
  }
}

/** Trava a TV da unidade de quem age (sempre antes dos códigos, a mesma ordem do banco). */
async function travarTv(trx: Banco, a: Ator & { unidadeId: number }, tvId: number) {
  return (
    await sql<{ id: number; nome: string; pareado_em: Date | null; revogado_em: Date | null }>`
      SELECT id, nome, pareado_em, revogado_em FROM painel_tv WHERE id = ${tvId} AND unidade_id = ${a.unidadeId} FOR UPDATE`.execute(trx)
  ).rows[0];
}

/** "Gerar outro código": só para TV ainda não pareada e não revogada. O código aberto de antes acaba. */
export async function gerarCodigoDaTv(db: Banco, ator: Ator | null, tvId: number, dados: unknown = {}): Promise<CodigoDaTvGerado> {
  const a = await exigirGestor(db, ator, tvId);
  validar(esquemaVazio, dados);
  return db.transaction().execute(async (trx) => {
    const t = await travarTv(trx, a, tvId);
    if (!t) throw new ErroDeRegra("nao_encontrado", "TV não encontrada.");
    if (t.revogado_em) throw new ErroDeRegra("conflito", "Esta TV foi revogada. Para usar o aparelho de novo, cadastre outra TV.");
    if (t.pareado_em) throw new ErroDeRegra("conflito", "Esta TV já está pareada. Para trocar o aparelho, revogue e cadastre outra TV.");
    await reservarGeracao(trx, a);
    await encerrarAbertos(trx, a, tvId, "substituido");
    return novoCodigo(trx, a, tvId);
  });
}

/** Revoga a TV: o aparelho perde o acesso na hora e o código aberto, se houver, acaba. Nada se apaga; revogada não volta. */
export async function revogarTv(db: Banco, ator: Ator | null, tvId: number, dados: unknown = {}): Promise<{ id: number; revogadoEm: string }> {
  const a = await exigirGestor(db, ator, tvId);
  validar(esquemaVazio, dados);
  return db.transaction().execute(async (trx) => {
    const t = await travarTv(trx, a, tvId);
    if (!t || t.revogado_em) throw new ErroDeRegra("nao_encontrado", "TV não encontrada ou já revogada.");
    await encerrarAbertos(trx, a, tvId, "revogado");
    const r = (await sql<{ revogado_em: Date }>`UPDATE painel_tv SET revogado_em = now(), revogado_por = ${a.usuarioId} WHERE id = ${tvId} RETURNING revogado_em`.execute(trx)).rows[0]!;
    await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "painel_tv", alvoId: tvId, detalhes: { operacao: "revogar", nome: t.nome, estavaPareada: !!t.pareado_em }, ip: a.ip });
    return { id: tvId, revogadoEm: iso(r.revogado_em) };
  });
}

/** As TVs da unidade de quem está logado: as que valem primeiro (pelo nome), depois as revogadas (a mais recente antes). */
export async function listarTvs(db: Banco, ator: Ator | null): Promise<TvDaLista[]> {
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
    }>`
      SELECT t.id, t.nome, t.criado_em, uc.nome AS criado_por, t.pareado_em, up.nome AS pareado_por, t.revogado_em, ur.nome AS revogado_por,
        (SELECT c.expira_em FROM painel_tv_codigo c WHERE c.tv_id = t.id AND c.encerrado_em IS NULL AND c.expira_em > now()) AS codigo_ate
      FROM painel_tv t
      JOIN usuario uc ON uc.id = t.criado_por
      LEFT JOIN usuario up ON up.id = t.pareado_por
      LEFT JOIN usuario ur ON ur.id = t.revogado_por
      WHERE t.unidade_id = ${a.unidadeId}
      ORDER BY (t.revogado_em IS NOT NULL), CASE WHEN t.revogado_em IS NULL THEN lower(t.nome) END, t.revogado_em DESC, t.id`.execute(db)
  ).rows;
  return linhas.map((t) => {
    const situacao: SituacaoDaTv = t.revogado_em ? "revogada" : t.pareado_em ? "pareada" : t.codigo_ate ? "aguardando" : "sem_codigo";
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
    };
  });
}

// ---------------------------------------------------------------- aparelho (papel erp_totem)

const esquemaParear = z.object({ codigo: z.string({ error: FORMATO_DO_CODIGO_DO_TOTEM }).max(40, FORMATO_DO_CODIGO_DO_TOTEM) }, { error: FORMATO_DO_CODIGO_DO_TOTEM }).strict();

/** O resumo do IP para o limite por IP do pareamento (no banco fica só o resumo, nunca o IP). */
export const resumoDaOrigemDaTv = (ip: string) => createHash("sha256").update(`painel-ip:${ip}`, "utf8").digest("hex");

/**
 * A TV troca o código de pareamento por um token novo, nas duas etapas do banco (cada uma na sua transação: `db` tem de ser o
 * banco, nunca uma transação), como parearTotem. Qualquer falha dá a MESMA mensagem. Devolve o token uma vez, para o cookie.
 */
export async function parearTv(db: Banco, dados: unknown, origem: { ip: string | null }): Promise<{ token: string; tv: TvDoAparelho }> {
  if (db.isTransaction) throw new Error("parearTv não roda dentro de transação: as duas etapas do código precisam de transações próprias.");
  const d = validar(esquemaParear, dados);
  const codigo = normalizarCodigoDoTotem(d.codigo);
  if (!codigo) throw new ErroDeRegra("dados_invalidos", FORMATO_DO_CODIGO_DO_TOTEM);
  if (!origem.ip || !origem.ip.trim()) throw new ErroDeRegra("sem_permissao", ORIGEM_DESCONHECIDA);
  const token = novoToken();
  const resumo = hashToken(token);
  const tentativa = (await sql<{ id: string | null }>`SELECT painel_pareamento_tentar(${codigo}, ${resumo}, ${resumoDaOrigemDaTv(origem.ip.trim())}) AS id`.execute(db)).rows[0]!.id;
  if (tentativa === null) throw new ErroDeRegra("bloqueado", PAREAMENTO_BLOQUEADO);
  const t = (await sql<{ id: number; unidade_id: number; nome: string }>`SELECT id, unidade_id, nome FROM painel_pareamento_usar(${tentativa}, ${resumo})`.execute(db)).rows[0];
  if (!t) throw new ErroDeRegra("sem_permissao", CODIGO_DO_TOTEM_NAO_SERVIU);
  return { token, tv: { id: t.id, nome: t.nome, unidadeId: t.unidade_id } };
}

/**
 * As recusas de acesso da TV que vão para a auditoria: as 20 primeiras de cada motivo a cada 10 minutos (como o totem). A
 * auditoria não se apaga: sem o teto, um estranho a encheria chamando a rota da fila. A conta é na memória do servidor.
 */
export const RECUSAS_DA_TV_NA_AUDITORIA = { porJanela: 20, janelaMinutos: 10 } as const;
const novaContaDasRecusas = () => new LimitePorMinuto(RECUSAS_DA_TV_NA_AUDITORIA.porJanela, 1_000, RECUSAS_DA_TV_NA_AUDITORIA.janelaMinutos * 60_000);
let recusasNaAuditoria = novaContaDasRecusas();
/** Só para os testes: começa a conta das recusas do zero. */
export function zerarRecusasDaTv() {
  recusasNaAuditoria = novaContaDasRecusas();
}

async function recusarAcessoDaTv(db: Banco, motivo: "sem_token" | "token_invalido" | "outra_unidade", tvId: number | undefined, ip: string | null | undefined): Promise<void> {
  if (!recusasNaAuditoria.permitir(`${motivo}:${tvId ?? ""}`)) return;
  await sql`SELECT painel_acesso_recusado(${motivo}, ${tvId ?? null}::integer, ${ip ?? null}::text)`.execute(db);
}

/** A TV do token (cookie da TV): pareada e não revogada e, se pedida, da unidade certa. Senão recusa e registra. */
export async function exigirTv(db: Banco, token: unknown, opcoes: { unidadeId?: number; ip?: string | null } = {}): Promise<TvDoAparelho> {
  const recusar = (motivo: "sem_token" | "token_invalido" | "outra_unidade", tvId?: number) => recusarAcessoDaTv(db, motivo, tvId, opcoes.ip);
  if (typeof token !== "string" || token.length === 0) {
    await recusar("sem_token");
    throw new ErroDeRegra("nao_autenticado", TV_NAO_PAREADA);
  }
  const t = token.length > 200 ? undefined : (await sql<{ id: number; unidade_id: number; nome: string }>`SELECT id, unidade_id, nome FROM painel_do_token(${hashToken(token)})`.execute(db)).rows[0];
  if (!t) {
    await recusar("token_invalido");
    throw new ErroDeRegra("nao_autenticado", TV_NAO_PAREADA);
  }
  if (opcoes.unidadeId !== undefined && t.unidade_id !== opcoes.unidadeId) {
    await recusar("outra_unidade", t.id);
    throw new ErroDeRegra("sem_permissao", "Esta TV é de outra unidade.");
  }
  return { id: t.id, nome: t.nome, unidadeId: t.unidade_id };
}

/**
 * A fila da TV. Começa por exigirTv; depois a função estreita do banco confere de novo pelo resumo do token (a TV revogada no
 * meio do caminho também é recusada) e lê só a unidade da TV. A resposta tem só a senha, a hora do pronto, o modo e a
 * origem; a hora do servidor vai junto (`lidoEm`), na mesma consulta.
 */
export async function filaDaTv(db: Banco, token: unknown, opcoes: { unidadeId?: number; ip?: string | null } = {}): Promise<FilaDaTv> {
  return filaDaTvConferida(db, await exigirTv(db, token, opcoes), token as string, opcoes);
}

/**
 * A mesma fila, para quem JÁ conferiu a TV com exigirTv (a rota, que limita por TV entre as duas coisas). O banco confere o
 * token de novo (painel_fila) e lê a unidade da própria TV do token.
 */
export async function filaDaTvConferida(db: Banco, _tv: TvDoAparelho, token: string, opcoes: { ip?: string | null } = {}): Promise<FilaDaTv> {
  type Linha = {
    senha: number | null;
    situacao: "preparando" | "pronto";
    pronto_em: string | null;
    modo: "aqui" | "levar";
    origem: OrigemDaSenhaNaTv | null;
    /** 0162: o código da mesa (só no pedido de mesa, só no Pronto) e o número gravado pela casa (nulo: o do mapa). */
    mesa: string | null;
    mesa_numero: number | null;
  };
  let r: { agora: Date; fila: Linha[] };
  try {
    r = (
      await sql<{ agora: Date; fila: Linha[] }>`
        SELECT now() AS agora, coalesce((
          SELECT json_agg(json_build_object('senha', f.senha, 'situacao', f.situacao, 'pronto_em', f.pronto_em, 'modo', f.modo, 'origem', f.origem,
            'mesa', f.mesa, 'mesa_numero', f.mesa_numero) ORDER BY f.n)
          FROM painel_fila(${hashToken(token)}) WITH ORDINALITY AS f(senha, situacao, pronto_em, modo, origem, mesa, mesa_numero, n)), '[]'::json) AS fila`.execute(db)
    ).rows[0]!;
  } catch (e) {
    if ((e as { code?: string }).code !== "42501") throw e;
    // Revogada entre a conferência e a leitura.
    await recusarAcessoDaTv(db, "token_invalido", undefined, opcoes.ip);
    throw new ErroDeRegra("nao_autenticado", TV_NAO_PAREADA);
  }
  const senhas = r.fila.filter((l): l is Linha & { senha: number; origem: OrigemDaSenhaNaTv } => l.senha !== null && l.origem !== null && l.mesa === null);
  const cartao = (l: Linha & { senha: number; origem: OrigemDaSenhaNaTv }): SenhaNaTv => ({ senha: textoDaSenha(l.senha), prontoEm: l.pronto_em ? iso(l.pronto_em) : null, modo: l.modo, origem: l.origem });
  return {
    preparando: senhas.filter((l) => l.situacao === "preparando").map(cartao),
    prontos: senhas.filter((l) => l.situacao === "pronto").map(cartao),
    mesas: mesasProntas(r.fila),
    lidoEm: iso(r.agora),
  };
}

/**
 * As mesas prontas da fila (0162; decisão 0077, H10 a H14): o código da mesa vira o número que a casa mostra (o gravado pela casa
 * ou, sem ele, o do mapa da loja, `MESAS_DA_LOJA`: a mesma regra de `aplicarNumeros`). Só as linhas de mesa no Pronto, com a hora;
 * código desconhecido sem número gravado fica de fora; o mesmo número, uma vez só (a mais recente, que vem primeiro).
 */
function mesasProntas(fila: readonly { situacao: string; pronto_em: string | null; mesa: string | null; mesa_numero: number | null }[]): MesaNaTv[] {
  const vistas = new Set<number>();
  const mesas: MesaNaTv[] = [];
  for (const l of fila) {
    if (l.mesa === null || l.situacao !== "pronto" || !l.pronto_em) continue;
    const numero = l.mesa_numero ?? MESAS_DA_LOJA.find((m) => m.codigo === l.mesa)?.numero ?? null;
    if (numero === null || !Number.isInteger(numero) || numero < 1 || numero > 999 || vistas.has(numero)) continue;
    vistas.add(numero);
    mesas.push({ mesa: numero, prontoEm: iso(l.pronto_em) });
  }
  return mesas;
}

