/**
 * Aparelho liberado pelo QR do sócio (ideia aprovada pelo responsável em 25/12/2026; decisão 0075; migração 0152).
 *
 * "Todo aparelho, para entrar na gestão, lê um QR. O QR vale 2 minutos, serve uma vez só e aparece na conta de um sócio, ou
 * de um administrador ou programador. Depois disso, o aparelho fica liberado até alguém revogar. Há uma lista dos
 * aparelhos em Configurações. Senha vazada sozinha não entra."
 *
 * - O aparelho é o mesmo "aparelho conhecido" do Portão 3 (decisão 0014; entrada-limite.ts): um cookie ASSINADO pelo
 *   servidor, guardado no banco só pelo resumo. A liberação cria um aparelho NOVO (cookie novo, sorteado na hora), com
 *   nome, quem liberou e quando; o cookie que o navegador tinha antes, se havia, é revogado.
 * - O QR leva um código de 10 caracteres (o mesmo alfabeto do totem), mostrado também em texto para o computador sem
 *   câmera. O banco guarda só o HMAC do código (chave dos segredos), põe a hora e o prazo e não deixa usar duas vezes, usar
 *   vencido nem mudar nada depois (gatilho aparelho_qr_passos). Dois aparelhos lendo o mesmo QR ao mesmo tempo: a linha do
 *   QR é travada (FOR UPDATE) e só o primeiro libera.
 * - O portão ("Exigir aparelho liberado") nasce desligado (em preparação, H4): com ele ligado, a entrada (usuário e senha)
 *   num aparelho não liberado é recusada ANTES de conferir a senha (H9). A sessão guarda de que aparelho veio; revogar o
 *   aparelho encerra as sessões abertas nele, e ligar o portão encerra as sessões de aparelhos não liberados.
 * - Quem gera o QR: `aparelhos.liberar`; quem vê a lista, revoga e liga o portão: `aparelhos.gerenciar` (os sócios, o
 *   administrador e o programador; H2). Sempre com a sessão própria (não no tablet da cozinha).
 * - Tudo vai para a auditoria com autor, hora e endereço; nada se apaga (RC-17). Cada liberação avisa os sócios e o
 *   programador no sino (H10).
 */
import { randomInt } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta, type Prioridade } from "./avisos";
import {
  aparelhoConhecido,
  aparelhoDaLoja,
  auditarUmaVezNaJanela,
  emitirAparelho,
  resumoDoAparelho,
  resumoDoEndereco,
  resumoGuardadoDoAparelho,
} from "./entrada-limite";
import { ErroDeRegra } from "./erros";
import { reservarParaDevolver, reservarTentativa } from "./limite-tentativa";
import { semControle } from "./loja-online-esquemas";
import { CARGOS, NOME_DO_CARGO, pode, type Cargo } from "./permissoes";
import { cargosVigentes, exigir, type Ator } from "./sessao";
import { conferirCodigoDoAutenticador } from "./segundo-fator";
import { horasDaQuarentenaDoSocio } from "./socio-investidor";
import { resumoComChave } from "./segredos";
import { validar } from "./validar";
import {
  ALFABETO_DO_CODIGO_DO_APARELHO,
  APARELHO_NAO_LIBERADO,
  CARACTERES_DO_CODIGO_DO_APARELHO,
  codigoDoAparelhoNaTela,
  LEITURA_DO_QR_BLOQUEADA,
  LIMITE_DA_LEITURA_DO_QR,
  normalizarCodigoDoAparelho,
  QR_DO_APARELHO_NAO_SERVIU,
  QR_DO_SERVIDOR_VALE_MINUTOS,
  QRS_DO_APARELHO_POR_HORA,
  type AparelhoDaLista,
  type PortaoDosAparelhos,
  type QrDoAparelhoGerado,
  type SituacaoDoAparelho,
  type SituacaoDoQr,
} from "./aparelho-liberado-comum";

export * from "./aparelho-liberado-comum";

const LIBERAR = "aparelhos.liberar" as const;
const GERENCIAR = "aparelhos.gerenciar" as const;
/** Trava do portão: ligar ou desligar (exclusiva) e abrir sessão (compartilhada) não se cruzam. */
const TRAVA_DO_PORTAO = "aparelho-portao";
/**
 * Quem recebe os avisos dos aparelhos no sino (H10): os sócios, o administrador (decisão da sessão principal, 26/12/2026,
 * revisão do PR 574) e o programador.
 */
const QUEM_E_AVISADO: readonly Cargo[] = ["dono", "gerente_geral", "administrador", "programador"];
/** Os cargos que liberam aparelho (os que têm `aparelhos.liberar`): para "o último aparelho de quem pode liberar". */
const CARGOS_QUE_LIBERAM: readonly string[] = CARGOS.filter((c) => pode(c, LIBERAR));
const iso = (d: Date | string) => new Date(d).toISOString();

/** O resumo guardado do código: HMAC com a chave dos segredos (sem a chave, o banco não devolve o código). */
export const resumoDoCodigoDoAparelho = (codigo: string) => resumoComChave("aparelho-qr", codigo);

/** Sorteado com o gerador seguro do sistema, caractere por caractere. */
export function sortearCodigoDoAparelho(): string {
  let c = "";
  for (let i = 0; i < CARACTERES_DO_CODIGO_DO_APARELHO; i++) c += ALFABETO_DO_CODIGO_DO_APARELHO[randomInt(ALFABETO_DO_CODIGO_DO_APARELHO.length)];
  return c;
}

// ---------------------------------------------------------------- portão e situação

/** O portão de agora (a última linha). */
export async function portaoDosAparelhos(db: Banco): Promise<PortaoDosAparelhos> {
  const r = (
    await sql<{ exigir: boolean; mudado_em: Date; nome: string | null; motivo: string }>`
      SELECT p.exigir, p.mudado_em, u.nome, p.motivo FROM aparelho_portao p LEFT JOIN usuario u ON u.id = p.mudado_por
      ORDER BY p.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  // Sem linha (impossível depois da 0152): o mais seguro é exigir.
  if (!r) return { exigir: true, mudadoEm: iso(new Date()), mudadoPor: null, motivo: "" };
  return { exigir: r.exigir, mudadoEm: iso(r.mudado_em), mudadoPor: r.nome, motivo: r.motivo };
}

/** O aparelho do cookie, se está liberado (assinatura certa, liberado e não revogado). */
export async function aparelhoLiberado(db: Banco, token: string | null | undefined): Promise<{ id: string; nome: string } | null> {
  if (!aparelhoConhecido(token)) return null;
  const r = await sql<{ id: string; nome: string }>`
    SELECT id::text AS id, nome FROM aparelho_conhecido
    WHERE resumo = ${resumoGuardadoDoAparelho(token!)} AND liberado_em IS NOT NULL AND revogado_em IS NULL`.execute(db);
  return r.rows[0] ?? null;
}

/**
 * O que a tela de entrada pergunta (sem sessão): este aparelho está liberado? Se o portão está ligado, só diz a quem já é
 * conhecido (sessão válida ou cookie de um aparelho do banco, não revogado); a um estranho, `exigido` vem nulo, com o mesmo
 * formato (revisão do PR 574, L8). A tela de entrada mostra o login e o campo do código nos dois casos.
 */
export async function situacaoDoAparelho(db: Banco, token: string | null | undefined, temSessao = false): Promise<SituacaoDoAparelho> {
  const liberado = await aparelhoLiberado(db, token);
  const conhecido =
    temSessao ||
    !!liberado ||
    (aparelhoConhecido(token) &&
      (await sql`SELECT 1 FROM aparelho_conhecido WHERE resumo = ${resumoGuardadoDoAparelho(token!)} AND revogado_em IS NULL`.execute(db)).rows.length > 0);
  return { liberado: !!liberado, nome: liberado?.nome ?? null, exigido: conhecido ? (await portaoDosAparelhos(db)).exigir : null };
}

/** A recusa da entrada num aparelho não liberado: na auditoria até 20 vezes a cada 10 minutos por origem; 403 com a marca. */
async function recusarAparelhoNaoLiberado(db: Banco, origem: { ip: string | null; aparelho?: string | null }): Promise<never> {
  const fonte = await fonteDe(db, origem);
  await auditarUmaVezNaJanela(
    db,
    `aparelho-nao-liberado:${fonte}`,
    { usuarioId: null, acao: "sessao.entrar", resultado: "recusado", detalhes: { motivo: "aparelho_nao_liberado" }, ip: origem.ip },
    { maximo: 20 },
  );
  throw new ErroDeRegra("sem_permissao", APARELHO_NAO_LIBERADO, { aparelhoNaoLiberado: true });
}

/**
 * Antes de tudo na entrada (usuário e senha): com o portão ligado, só aparelho liberado passa. A recusa vem ANTES de ler
 * quem é e de conferir a senha (H9): a resposta é a mesma para todos, não diz se a senha está certa, não gasta o argon2 e
 * não deixa um estranho travar ninguém.
 */
export async function conferirAparelhoAntesDaEntrada(db: Banco, origem: { ip: string | null; aparelho?: string | null }): Promise<void> {
  if (!(await portaoDosAparelhos(db)).exigir) return;
  if (await aparelhoLiberado(db, origem.aparelho)) return;
  await recusarAparelhoNaoLiberado(db, origem);
}

/**
 * Dentro da transação que abre a sessão: o aparelho de onde ela vem, conferido de novo com as travas (o portão,
 * compartilhada; a linha do aparelho, FOR SHARE). Assim, ligar o portão ou revogar o aparelho no meio da entrada não deixa
 * sessão aberta em aparelho não liberado: ou a sessão nasce antes (e a mudança a encerra), ou a mudança vem antes (e a
 * entrada é recusada).
 */
export async function aparelhoParaASessao(trx: Banco, token: string | null | undefined): Promise<{ aparelhoId: string | null; liberado: boolean; exigir: boolean }> {
  await sql`SELECT pg_advisory_xact_lock_shared(hashtext(${TRAVA_DO_PORTAO}))`.execute(trx);
  const { exigir } = await portaoDosAparelhos(trx);
  if (!aparelhoConhecido(token)) return { aparelhoId: null, liberado: false, exigir };
  const r = (
    await sql<{ id: string; liberado: boolean }>`
      SELECT id::text AS id, liberado_em IS NOT NULL AS liberado FROM aparelho_conhecido
      WHERE resumo = ${resumoGuardadoDoAparelho(token!)} AND revogado_em IS NULL FOR SHARE`.execute(trx)
  ).rows[0];
  return { aparelhoId: r?.id ?? null, liberado: !!r?.liberado, exigir };
}

/** A mensagem e a marca da recusa (para a entrada que perdeu a corrida com o portão ou a revogação). */
export function erroDoAparelhoNaoLiberado(): ErroDeRegra {
  return new ErroDeRegra("sem_permissao", APARELHO_NAO_LIBERADO, { aparelhoNaoLiberado: true });
}

// ---------------------------------------------------------------- quem age

/** A permissão no cargo ativo (exigir) e a sessão da própria pessoa (não o tablet da cozinha). */
async function exigirNaConta(db: Banco, ator: Ator | null, acao: typeof LIBERAR | typeof GERENCIAR, alvo?: { tipo: string; id?: number }): Promise<Ator> {
  const a = await exigir(db, ator, acao, alvo);
  if (!a.sessaoId || a.estacaoId !== null) {
    await auditar(db, { usuarioId: a.usuarioId, acao, resultado: "recusado", alvoTipo: alvo?.tipo, alvoId: alvo?.id, detalhes: { motivo: "sem_sessao_propria" }, ip: a.ip });
    throw new ErroDeRegra("sem_permissao", "Faça isso entrando com o seu usuário, no seu aparelho (não no tablet da cozinha).");
  }
  return a;
}

/**
 * A quarentena dos aparelhos (decisão da sessão principal, 26/12/2026, revisão do PR 574, rodada 2, L-b): gerar o QR,
 * revogar aparelho e desligar o portão pedem que o cargo ATIVO (um dos que liberam: sócios, administrador, programador)
 * tenha sido dado há pelo menos 24 h (ERP_QUARENTENA_SOCIO_HORAS, a mesma das decisões 0011, H5 e H7). Uma conta criada há
 * menos de 24 h ganhou o cargo junto, então também fica de fora; quem ganhou o cargo agora, também. O cargo sem autor (o
 * primeiro acesso pelo terminal do servidor e os dados fictícios) não tem quarentena, como nas outras. Fora da transação: a
 * recusa fica na auditoria.
 */
async function conferirQuarentena(db: Banco, a: Ator, acao: typeof LIBERAR | typeof GERENCIAR, operacao: string): Promise<void> {
  if (!a.cargoAtivo || !CARGOS_QUE_LIBERAM.includes(a.cargoAtivo)) return;
  const horas = horasDaQuarentenaDoSocio();
  const fora = (
    await sql<{ ok: boolean }>`
      SELECT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = ${a.usuarioId} AND p.perfil_codigo = ${a.cargoAtivo}
        AND p.removido_em IS NULL AND (p.criado_por IS NULL OR p.criado_em <= now() - make_interval(hours => ${horas}::int))) AS ok`.execute(db)
  ).rows[0]!.ok;
  if (fora) return;
  await auditar(db, { usuarioId: a.usuarioId, acao, resultado: "recusado", detalhes: { operacao, motivo: "cargo_em_quarentena", cargoAtivo: a.cargoAtivo }, ip: a.ip });
  throw new ErroDeRegra(
    "sem_permissao",
    `Você recebeu o cargo de ${NOME_DO_CARGO[a.cargoAtivo as Cargo]} há menos de ${horas} horas. Até completar ${horas} horas, você não gera QR de liberação, não revoga aparelho nem desliga "Exigir aparelho liberado".`,
  );
}

/**
 * A trava da pessoa e depois a do QR dela, nesta ordem em todo lugar (revisão do PR 574, L6). Dentro da transação. FOR NO
 * KEY UPDATE, e não FOR UPDATE (rodada 2, B1): a leitura do QR trava o QR e depois grava o aparelho e a auditoria em nome
 * de quem gerou (a chave estrangeira pede FOR KEY SHARE na linha da pessoa). Com FOR UPDATE, "Gerar outro" ou "Cancelar" ao
 * mesmo tempo faziam um impasse (40P01); FOR NO KEY UPDATE não briga com FOR KEY SHARE.
 */
async function travarQrDaPessoa(trx: Banco, usuarioId: number): Promise<{ nome: string; ativo: boolean } | undefined> {
  const u = (await sql<{ nome: string; ativo: boolean }>`SELECT nome, ativo FROM usuario WHERE id = ${usuarioId} FOR NO KEY UPDATE`.execute(trx)).rows[0];
  await sql`SELECT pg_advisory_xact_lock(hashtext(${`aparelho-qr:${usuarioId}`}))`.execute(trx);
  return u;
}

/** De onde vem a tentativa, para os limites e a auditoria: o aparelho da loja (cookie válido) ou o endereço. */
async function fonteDe(db: Banco, origem: { ip: string | null; aparelho?: string | null }): Promise<string> {
  if (await aparelhoDaLoja(db, origem.aparelho)) return `a:${resumoDoAparelho(origem.aparelho!)}`;
  return origem.ip ? `e:${resumoDoEndereco(origem.ip)}` : "e:sem-endereco";
}

async function avisar(trx: Banco, texto: string, prioridade: Prioridade, dados: Record<string, unknown>): Promise<void> {
  const unidades = await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id`.execute(trx);
  for (const u of unidades.rows) await criarAlerta(trx, { unidadeId: u.id, paraCargos: QUEM_E_AVISADO, tipo: "aparelhos.seguranca", prioridade, texto, dados });
}

const quando = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

// ---------------------------------------------------------------- o QR (conta do sócio)

const textoDoNome = z
  .string({ error: "Dê um nome ao aparelho (ex.: Tablet do caixa)." })
  .trim()
  .min(2, "O nome do aparelho precisa de pelo menos 2 letras.")
  .max(40, "O nome do aparelho tem no máximo 40 letras.")
  .refine(semControle, "O nome do aparelho tem caracteres inválidos.");
const esquemaNome = z.object({ nome: textoDoNome }, { error: "Dados inválidos." }).strict();
const esquemaVazio = z.object({}, { error: "Dados inválidos." }).strict();

/** Encerra os QR abertos da pessoa: os que passaram do prazo, "vencido"; os outros, `como`. Dentro da transação. */
async function encerrarAbertos(trx: Banco, usuarioId: number, como: "substituido" | "cancelado", porId: number | null): Promise<string[]> {
  await sql`
    UPDATE aparelho_qr SET encerrado_em = expira_em, encerramento = 'vencido'
    WHERE criado_por = ${usuarioId} AND usado_em IS NULL AND encerrado_em IS NULL AND expira_em <= clock_timestamp()`.execute(trx);
  return (
    await sql<{ id: string }>`
      UPDATE aparelho_qr SET encerrado_em = now(), encerramento = ${como}, encerrado_por = ${porId}
      WHERE criado_por = ${usuarioId} AND usado_em IS NULL AND encerrado_em IS NULL RETURNING id::text AS id`.execute(trx)
  ).rows.map((r) => r.id);
}

async function novoQr(trx: Banco, usuarioId: number, nome: string, via: "conta" | "servidor"): Promise<QrDoAparelhoGerado> {
  const codigo = sortearCodigoDoAparelho();
  const r = (
    await sql<{ id: string; expira_em: Date; criado_em: Date }>`
      INSERT INTO aparelho_qr (resumo, nome, via, criado_por, expira_em)
      VALUES (${resumoDoCodigoDoAparelho(codigo)}, ${nome}, ${via}, ${usuarioId}, clock_timestamp())
      RETURNING id::text AS id, expira_em, criado_em`.execute(trx)
  ).rows[0]!;
  return {
    id: Number(r.id),
    nome,
    codigo,
    codigoNaTela: codigoDoAparelhoNaTela(codigo),
    expiraEm: iso(r.expira_em),
    agora: iso(r.criado_em),
    valeSegundos: Math.round((r.expira_em.getTime() - r.criado_em.getTime()) / 1000),
  };
}

/**
 * "Liberar um aparelho novo": o QR de 2 minutos, na conta de quem tem `aparelhos.liberar`. Um aberto por pessoa: gerar outro
 * encerra o de antes ("trocado"). O código aparece uma vez, na resposta; a auditoria guarda só o número do QR.
 */
export async function gerarQrDoAparelho(db: Banco, ator: Ator | null, dados: unknown): Promise<QrDoAparelhoGerado> {
  const a = await exigirNaConta(db, ator, LIBERAR);
  const d = validar(esquemaNome, dados);
  await conferirQuarentena(db, a, LIBERAR, "gerar_qr");
  return db.transaction().execute(async (trx) => {
    await travarQrDaPessoa(trx, a.usuarioId);
    if (!(await reservarTentativa(trx, [{ chave: `aqr:gerar:${a.usuarioId}`, maximo: QRS_DO_APARELHO_POR_HORA, janela: "hora" }])))
      throw new ErroDeRegra("bloqueado", "Muitos QR de liberação nesta hora. Use o último que você gerou ou espere um pouco.");
    const trocados = await encerrarAbertos(trx, a.usuarioId, "substituido", a.usuarioId);
    const qr = await novoQr(trx, a.usuarioId, d.nome, "conta");
    await auditar(trx, {
      usuarioId: a.usuarioId,
      acao: LIBERAR,
      resultado: "permitido",
      alvoTipo: "aparelho_qr",
      alvoId: qr.id,
      detalhes: { operacao: "gerar_qr", nome: qr.nome, trocados, cargoAtivo: a.cargoAtivo },
      ip: a.ip,
    });
    return qr;
  });
}

/**
 * A situação do QR que a própria pessoa gerou, para a gaveta perceber que o aparelho leu (revisão do PR 616, L2): "aberto",
 * "usado" (com o nome do aparelho que nasceu dele), "vencido" ou encerrado ("substituido", "cancelado"). Nunca o código.
 */
export async function situacaoDoQrDoAparelho(db: Banco, ator: Ator | null, qrId: number): Promise<SituacaoDoQr> {
  const a = await exigirNaConta(db, ator, LIBERAR, { tipo: "aparelho_qr", id: qrId });
  const q = (
    await sql<{ usado: boolean; encerramento: string | null; vencido: boolean; aparelho: string | null }>`
      SELECT q.usado_em IS NOT NULL AS usado, q.encerramento, q.expira_em <= clock_timestamp() AS vencido, x.nome AS aparelho
      FROM aparelho_qr q LEFT JOIN aparelho_conhecido x ON x.id = q.aparelho_id
      WHERE q.id = ${qrId} AND q.criado_por = ${a.usuarioId}`.execute(db)
  ).rows[0];
  if (!q) throw new ErroDeRegra("nao_encontrado", "QR não encontrado.");
  if (q.usado) return { situacao: "usado", aparelho: q.aparelho };
  if (q.encerramento) return { situacao: q.encerramento as SituacaoDoQr["situacao"], aparelho: null };
  return { situacao: q.vencido ? "vencido" : "aberto", aparelho: null };
}

/** "Cancelar" o QR que a própria pessoa gerou e ainda não foi usado. */
export async function cancelarQrDoAparelho(db: Banco, ator: Ator | null, qrId: number, dados: unknown = {}): Promise<{ id: number; encerrado: true }> {
  const a = await exigirNaConta(db, ator, LIBERAR, { tipo: "aparelho_qr", id: qrId });
  validar(esquemaVazio, dados);
  return db.transaction().execute(async (trx) => {
    await travarQrDaPessoa(trx, a.usuarioId);
    const q = (
      await sql<{ id: string; aberto: boolean }>`
        SELECT id::text AS id, (usado_em IS NULL AND encerrado_em IS NULL) AS aberto FROM aparelho_qr
        WHERE id = ${qrId} AND criado_por = ${a.usuarioId} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!q) throw new ErroDeRegra("nao_encontrado", "QR não encontrado.");
    if (!q.aberto) throw new ErroDeRegra("conflito", "Este QR já foi usado ou encerrado.");
    const vencido = (await sql<{ v: boolean }>`SELECT expira_em <= clock_timestamp() AS v FROM aparelho_qr WHERE id = ${qrId}`.execute(trx)).rows[0]!.v;
    await sql`UPDATE aparelho_qr SET encerrado_em = now(), encerramento = ${vencido ? "vencido" : "cancelado"}, encerrado_por = ${vencido ? null : a.usuarioId} WHERE id = ${qrId}`.execute(trx);
    await auditar(trx, { usuarioId: a.usuarioId, acao: LIBERAR, resultado: "permitido", alvoTipo: "aparelho_qr", alvoId: qrId, detalhes: { operacao: "cancelar_qr", vencido }, ip: a.ip });
    return { id: qrId, encerrado: true as const };
  });
}

// ---------------------------------------------------------------- a leitura (o aparelho novo, sem sessão)

const esquemaLeitura = z.object({ codigo: z.string({ error: "Leia o QR ou digite o código." }).max(40, "Código inválido.") }, { error: "Leia o QR ou digite o código." }).strict();

/** Insere o aparelho liberado (cookie novo) e revoga o cookie que este navegador tinha, se era de um aparelho não liberado. */
async function criarAparelhoLiberado(
  trx: Banco,
  l: { porId: number; nome: string; via: "qr" | "este_aparelho" | "servidor"; agente: string | null; tokenVindo: string | null | undefined },
): Promise<{ id: string; token: string; trocado: string | null }> {
  const token = emitirAparelho();
  const id = (
    await sql<{ id: string }>`
      INSERT INTO aparelho_conhecido (resumo, liberado_por, liberado_em, nome, via, agente)
      VALUES (${resumoGuardadoDoAparelho(token)}, ${l.porId}, now(), ${l.nome}, ${l.via}, ${l.agente?.slice(0, 300) || null})
      RETURNING id::text AS id`.execute(trx)
  ).rows[0]!.id;
  let trocado: string | null = null;
  if (aparelhoConhecido(l.tokenVindo)) {
    trocado =
      (
        await sql<{ id: string }>`
          UPDATE aparelho_conhecido SET revogado_em = now(), revogado_por = ${l.porId}, motivo = ${`Trocado pelo aparelho liberado nº ${id}.`}
          WHERE resumo = ${resumoGuardadoDoAparelho(l.tokenVindo!)} AND revogado_em IS NULL AND liberado_em IS NULL RETURNING id::text AS id`.execute(trx)
      ).rows[0]?.id ?? null;
  }
  return { id, token, trocado };
}

type MotivoDaLeitura = "formato" | "errado" | "usado" | "encerrado" | "vencido" | "autor_sem_permissao";

/**
 * O aparelho novo lê o QR (ou digita o código): sem sessão. Se o QR vale (existe, aberto, dentro do prazo, e quem gerou
 * ainda pode liberar), nasce o aparelho liberado e a resposta leva o cookie novo; o QR fica usado, com o aparelho. A mesma
 * recusa para qualquer erro (H12), com o motivo na auditoria. Limite de erros por aparelho da loja ou endereço, contado
 * antes de conferir. O aparelho que já está liberado não gasta o QR (lido de novo, devolve o mesmo: idempotente).
 */
export async function liberarAparelhoPeloQr(
  db: Banco,
  dados: unknown,
  origem: { ip: string | null; agente: string | null; aparelho: string | null },
): Promise<{ token: string; nome: string; aparelhoId: number; jaEstava: boolean }> {
  const ja = await aparelhoLiberado(db, origem.aparelho);
  if (ja) return { token: origem.aparelho!, nome: ja.nome, aparelhoId: Number(ja.id), jaEstava: true };

  const fonte = await fonteDe(db, origem);
  const reserva = await reservarParaDevolver(db, [
    { chave: `aqr:f:${fonte}`, maximo: LIMITE_DA_LEITURA_DO_QR.fonte10min, janela: "10min" },
    { chave: `aqr:fd:${fonte}`, maximo: LIMITE_DA_LEITURA_DO_QR.fonteDia, janela: "dia" },
  ]);
  if (!reserva.ok) {
    await auditarUmaVezNaJanela(db, `aparelho-qr-limite:${fonte}`, { usuarioId: null, acao: LIBERAR, resultado: "recusado", detalhes: { operacao: "ler_qr", motivo: "limite" }, ip: origem.ip });
    throw new ErroDeRegra("bloqueado", LEITURA_DO_QR_BLOQUEADA);
  }

  const parse = esquemaLeitura.safeParse(dados);
  const codigo = parse.success ? normalizarCodigoDoAparelho(parse.data.codigo) : null;
  const recusar = async (motivo: MotivoDaLeitura, qr?: { id: string; criado_por: number }): Promise<never> => {
    const registro = { usuarioId: qr?.criado_por ?? null, acao: LIBERAR, resultado: "recusado" as const, alvoTipo: qr ? "aparelho_qr" : undefined, alvoId: qr?.id, detalhes: { operacao: "ler_qr", motivo }, ip: origem.ip };
    // O QR de verdade (usado, vencido, encerrado): sempre na auditoria, em nome de quem gerou. O código que não existe: até 20
    // vezes a cada 10 minutos por origem (o resto só no contador).
    if (qr) await auditar(db, registro);
    else await auditarUmaVezNaJanela(db, `aparelho-qr-errado:${fonte}`, registro, { maximo: 20 });
    throw new ErroDeRegra("dados_invalidos", QR_DO_APARELHO_NAO_SERVIU);
  };
  if (!codigo) return recusar("formato");

  const r = await db.transaction().execute(async (trx) => {
    const q = (
      await sql<{ id: string; nome: string; via: "conta" | "servidor"; criado_por: number; usado: boolean; encerrado: boolean; valendo: boolean }>`
        SELECT id::text AS id, nome, via, criado_por, usado_em IS NOT NULL AS usado, encerrado_em IS NOT NULL AS encerrado,
          clock_timestamp() < expira_em AS valendo
        FROM aparelho_qr WHERE resumo = ${resumoDoCodigoDoAparelho(codigo)} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!q) return { motivo: "errado" as const };
    const qr = { id: q.id, criado_por: q.criado_por };
    if (q.usado) return { motivo: "usado" as const, qr };
    if (q.encerrado) return { motivo: "encerrado" as const, qr };
    if (!q.valendo) return { motivo: "vencido" as const, qr };
    // Quem gerou ainda pode liberar (não foi desligado nem perdeu o cargo nos 2 minutos).
    const autor = (await sql<{ ativo: boolean }>`SELECT ativo FROM usuario WHERE id = ${q.criado_por}`.execute(trx)).rows[0];
    const cargos = autor?.ativo ? await cargosVigentes(trx, q.criado_por) : [];
    if (!cargos.some((c) => pode(c.cargo, LIBERAR))) return { motivo: "autor_sem_permissao" as const, qr };

    const novo = await criarAparelhoLiberado(trx, { porId: q.criado_por, nome: q.nome, via: q.via === "servidor" ? "servidor" : "qr", agente: origem.agente, tokenVindo: origem.aparelho });
    await sql`UPDATE aparelho_qr SET usado_em = now(), aparelho_id = ${novo.id}::bigint WHERE id = ${q.id}::bigint`.execute(trx);
    await auditar(trx, {
      usuarioId: q.criado_por,
      acao: LIBERAR,
      resultado: "permitido",
      alvoTipo: "aparelho",
      alvoId: novo.id,
      detalhes: { operacao: "ler_qr", qr: Number(q.id), nome: q.nome, via: q.via, trocado: novo.trocado },
      ip: origem.ip,
    });
    const autorNome = (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${q.criado_por}`.execute(trx)).rows[0]!.nome;
    await avisar(
      trx,
      q.via === "servidor"
        ? `Aparelhos: o aparelho "${q.nome}" foi liberado com o código do terminal do servidor, em nome de ${autorNome}, em ${quando.format(new Date())}. ` +
            "Se você não reconhece, revogue em Configurações, Aparelhos, e fale com os outros sócios."
        : `Aparelhos: ${autorNome} liberou o aparelho "${q.nome}" para entrar na gestão, em ${quando.format(new Date())}. ` +
            "Se você não reconhece, revogue em Configurações, Aparelhos.",
      q.via === "servidor" ? "urgente" : "normal",
      { operacao: "liberado", aparelhoId: Number(novo.id), autorId: q.criado_por },
    );
    return { motivo: null, novo, nome: q.nome };
  });
  if (r.motivo !== null) return recusar(r.motivo, "qr" in r ? r.qr : undefined);
  await reserva.devolver();
  return { token: r.novo.token, nome: r.nome, aparelhoId: Number(r.novo.id), jaEstava: false };
}

// ---------------------------------------------------------------- liberar este aparelho (em preparação)

/**
 * "Liberar este aparelho", sem QR, só com o portão desligado (a primeira instalação, H5): quem pode liberar libera o
 * aparelho em que está (o celular do sócio não lê a própria tela). Com o portão ligado, quem está dentro já está num
 * aparelho liberado. A sessão passa a ser deste aparelho, e a pessoa fica ligada a ele (aparelho conhecido).
 */
export async function liberarEsteAparelho(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
  origem: { aparelho: string | null; agente: string | null },
): Promise<{ token: string; nome: string; aparelhoId: number }> {
  const a = await exigirNaConta(db, ator, LIBERAR);
  const d = validar(esquemaNome, dados);
  return db.transaction().execute(async (trx) => {
    // As travas primeiro (o portão e a linha da sessão), e só então as conferências: dois toques ao mesmo tempo (o cookie
    // ainda não chegou ao navegador) fazem UM aparelho; o segundo recebe a recusa (revisão do PR 574, L7).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DO_PORTAO}))`.execute(trx);
    const sessao = (await sql<{ liberado: string | null }>`SELECT aparelho_liberado_id::text AS liberado FROM sessao WHERE id = ${a.sessaoId} FOR UPDATE`.execute(trx)).rows[0];
    const ja = await aparelhoLiberado(trx, origem.aparelho);
    if (ja) throw new ErroDeRegra("conflito", `Este aparelho já está liberado ("${ja.nome}").`);
    if ((await portaoDosAparelhos(trx)).exigir)
      throw new ErroDeRegra("conflito", "Com \"Exigir aparelho liberado\" ligado, um aparelho novo é liberado só pelo QR mostrado na conta de um sócio.");
    if (sessao?.liberado) throw new ErroDeRegra("conflito", "Este aparelho acabou de ser liberado. Atualize a tela.");
    const novo = await criarAparelhoLiberado(trx, { porId: a.usuarioId, nome: d.nome, via: "este_aparelho", agente: origem.agente, tokenVindo: origem.aparelho });
    // A origem da sessão fica como nasceu (RC-17); só se marca, uma vez, o aparelho liberado em que ela está (L5).
    await sql`UPDATE sessao SET aparelho_liberado_id = ${novo.id}::bigint WHERE id = ${a.sessaoId} AND revogada_em IS NULL AND aparelho_liberado_id IS NULL`.execute(trx);
    await sql`INSERT INTO aparelho_conhecido_pessoa (aparelho_id, usuario_id) VALUES (${novo.id}::bigint, ${a.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: a.usuarioId, acao: LIBERAR, resultado: "permitido", alvoTipo: "aparelho", alvoId: novo.id, detalhes: { operacao: "liberar_este", nome: d.nome, trocado: novo.trocado }, ip: a.ip });
    await avisar(trx, `Aparelhos: ${a.nome} liberou o próprio aparelho "${d.nome}" (sem QR, em preparação), em ${quando.format(new Date())}. Se você não reconhece, revogue em Configurações, Aparelhos.`, "normal", {
      operacao: "liberado",
      aparelhoId: Number(novo.id),
      autorId: a.usuarioId,
    });
    return { token: novo.token, nome: d.nome, aparelhoId: Number(novo.id) };
  });
}

// ---------------------------------------------------------------- Configurações: lista, revogar, portão

/** A lista de Configurações: os aparelhos liberados (os ativos primeiro), o portão e quem está vendo. */
export async function listarAparelhos(db: Banco, ator: Ator | null, origem: { aparelho: string | null }): Promise<{ portao: PortaoDosAparelhos; aparelhos: AparelhoDaLista[] }> {
  await exigirNaConta(db, ator, GERENCIAR);
  const meu = aparelhoConhecido(origem.aparelho) ? resumoGuardadoDoAparelho(origem.aparelho!) : "";
  const linhas = await sql<{
    id: string;
    nome: string;
    via: AparelhoDaLista["via"];
    liberado_em: Date;
    liberado_por: string;
    agente: string | null;
    ultima_em: Date | null;
    ultima_pessoa: string | null;
    abertas: number;
    este: boolean;
    revogado_em: Date | null;
    revogado_por: string | null;
    motivo: string | null;
  }>`
    SELECT a.id::text AS id, a.nome, a.via, a.liberado_em, lp.nome AS liberado_por, a.agente,
      u.criada_em AS ultima_em, u.nome AS ultima_pessoa,
      (SELECT count(*)::int FROM sessao s WHERE s.aparelho_liberado_id = a.id AND s.revogada_em IS NULL AND s.expira_em > now()) AS abertas,
      a.resumo = ${meu} AS este, a.revogado_em, rp.nome AS revogado_por, a.motivo
    FROM aparelho_conhecido a
    JOIN usuario lp ON lp.id = a.liberado_por
    LEFT JOIN usuario rp ON rp.id = a.revogado_por
    LEFT JOIN LATERAL (
      SELECT s.criada_em, x.nome FROM sessao s JOIN usuario x ON x.id = s.usuario_id WHERE s.aparelho_liberado_id = a.id ORDER BY s.criada_em DESC LIMIT 1
    ) u ON true
    WHERE a.liberado_em IS NOT NULL
    ORDER BY (a.revogado_em IS NULL) DESC, a.liberado_em DESC
    LIMIT 500`.execute(db);
  return {
    portao: await portaoDosAparelhos(db),
    aparelhos: linhas.rows.map((l) => ({
      id: Number(l.id),
      nome: l.nome,
      via: l.via,
      liberadoEm: iso(l.liberado_em),
      liberadoPor: l.liberado_por,
      navegador: l.agente ? l.agente.slice(0, 120) : null,
      ultimaEntradaEm: l.ultima_em ? iso(l.ultima_em) : null,
      ultimaPessoa: l.ultima_pessoa,
      sessoesAbertas: l.abertas,
      esteAparelho: l.este,
      revogadoEm: l.revogado_em ? iso(l.revogado_em) : null,
      revogadoPor: l.revogado_por,
      motivo: l.motivo,
    })),
  };
}

const esquemaRevogar = z
  .object(
    {
      motivo: z.string({ error: "Diga por que está revogando (ex.: celular perdido)." }).trim().min(3, "Diga por que está revogando (ex.: celular perdido).").max(200, "O motivo tem no máximo 200 letras."),
      confirmado: z.boolean().optional(),
    },
    { error: "Dados inválidos." },
  )
  .strict();

/** Quantos dias uma entrada antiga ainda conta para "o aparelho em que quem libera entra" (rodada 2, L-a). */
export const DIAS_DO_APARELHO_DE_QUEM_LIBERA = 30;
/**
 * O aparelho liberado em que entra alguém que pode liberar (sócio, administrador, programador, ativo e com o cargo): uma
 * sessão dele naquele aparelho que ainda vale (não encerrada nem vencida) ou que começou nos últimos 30 dias, ou o "Liberar
 * este aparelho" que ele mesmo fez nos últimos 30 dias (revisão do PR 574, rodada 2, L-a: a sessão de meses atrás não conta
 * como "outro aparelho"). `a` é o aparelho da consulta.
 */
const deQuemLibera = sql`(
  EXISTS (SELECT 1 FROM sessao s JOIN usuario u ON u.id = s.usuario_id AND u.ativo
          JOIN usuario_perfil p ON p.usuario_id = u.id AND p.removido_em IS NULL AND p.perfil_codigo = ANY(${[...CARGOS_QUE_LIBERAM]}::text[])
          WHERE s.aparelho_liberado_id = a.id
            AND ((s.revogada_em IS NULL AND s.expira_em > now()) OR s.criada_em > now() - make_interval(days => ${DIAS_DO_APARELHO_DE_QUEM_LIBERA})))
  OR (a.via = 'este_aparelho' AND a.liberado_em > now() - make_interval(days => ${DIAS_DO_APARELHO_DE_QUEM_LIBERA})
      AND EXISTS (SELECT 1 FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id AND p.removido_em IS NULL
          AND p.perfil_codigo = ANY(${[...CARGOS_QUE_LIBERAM]}::text[]) WHERE u.id = a.liberado_por AND u.ativo)))`;

export const ULTIMO_APARELHO_DE_QUEM_LIBERA =
  'Este é o último aparelho liberado em que entra um sócio, o administrador ou o programador. Revogar agora deixaria todos de fora. Antes, libere outro aparelho seu com o QR (Configurações, Aparelhos), ou entre por outro aparelho liberado da loja (um tablet) e revogue por lá. Se este aparelho foi perdido, desligue "Exigir aparelho liberado" ou use o comando erp liberar-aparelho no servidor.';
export const REVOGAR_O_PROPRIO_APARELHO =
  "Este é o aparelho em que você está agora. Revogar encerra a sua sessão na hora e este aparelho não entra mais. Confirme para revogar.";

/**
 * Revoga o aparelho liberado: na hora, as sessões abertas nele acabam e ele não entra mais. Nada se apaga; revogado não volta
 * (para usar de novo, outro QR: é outro aparelho na lista). Revisão do PR 574, L3: com o portão ligado, o ÚLTIMO aparelho de
 * quem pode liberar não é revogado (ninguém mais conseguiria liberar pela tela); revogar o próprio aparelho pede
 * `confirmado: true`. A quarentena de sócio e programador novos vale aqui.
 */
export async function revogarAparelho(
  db: Banco,
  ator: Ator | null,
  aparelhoId: number,
  dados: unknown,
  origem: { aparelho: string | null } = { aparelho: null },
): Promise<{ id: number; revogadoEm: string; sessoesEncerradas: number }> {
  const a = await exigirNaConta(db, ator, GERENCIAR, { tipo: "aparelho", id: aparelhoId });
  const d = validar(esquemaRevogar, dados);
  await conferirQuarentena(db, a, GERENCIAR, "revogar");
  return db.transaction().execute(async (trx) => {
    // A trava do portão: duas revogações ao mesmo tempo não deixam, juntas, ninguém de fora.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DO_PORTAO}))`.execute(trx);
    const alvo = (
      await sql<{ nome: string; resumo: string; de_quem_libera: boolean }>`
        SELECT a.nome, a.resumo, ${deQuemLibera} AS de_quem_libera FROM aparelho_conhecido a
        WHERE a.id = ${aparelhoId} AND a.liberado_em IS NOT NULL AND a.revogado_em IS NULL FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!alvo) throw new ErroDeRegra("nao_encontrado", "Aparelho não encontrado ou já revogado.");
    const daSessao = (await sql<{ liberado: string | null }>`SELECT aparelho_liberado_id::text AS liberado FROM sessao WHERE id = ${a.sessaoId}`.execute(trx)).rows[0]?.liberado;
    const proprio = daSessao === String(aparelhoId) || (aparelhoConhecido(origem.aparelho) && resumoGuardadoDoAparelho(origem.aparelho!) === alvo.resumo);
    if (proprio && d.confirmado !== true) throw new ErroDeRegra("conflito", REVOGAR_O_PROPRIO_APARELHO, { confirmar: true });
    if (alvo.de_quem_libera && (await portaoDosAparelhos(trx)).exigir) {
      const outro = await sql`
        SELECT 1 FROM aparelho_conhecido a WHERE a.id <> ${aparelhoId} AND a.liberado_em IS NOT NULL AND a.revogado_em IS NULL AND ${deQuemLibera} LIMIT 1`.execute(trx);
      if (outro.rows.length === 0) throw new ErroDeRegra("conflito", ULTIMO_APARELHO_DE_QUEM_LIBERA, { ultimoAparelho: true });
    }
    const r = (
      await sql<{ revogado_em: Date }>`
        UPDATE aparelho_conhecido SET revogado_em = now(), revogado_por = ${a.usuarioId}, motivo = ${d.motivo}
        WHERE id = ${aparelhoId} RETURNING revogado_em`.execute(trx)
    ).rows[0]!;
    const encerradas = (await sql`UPDATE sessao SET revogada_em = now() WHERE aparelho_liberado_id = ${aparelhoId} AND revogada_em IS NULL RETURNING 1`.execute(trx)).rows.length;
    await auditar(trx, {
      usuarioId: a.usuarioId,
      acao: GERENCIAR,
      resultado: "permitido",
      alvoTipo: "aparelho",
      alvoId: aparelhoId,
      detalhes: { operacao: "revogar", nome: alvo.nome, motivo: d.motivo, sessoesEncerradas: encerradas, proprio },
      ip: a.ip,
    });
    await avisar(trx, `Aparelhos: ${a.nome} revogou o aparelho "${alvo.nome}" em ${quando.format(new Date())} (motivo: ${d.motivo}).`, "informativo", {
      operacao: "revogado",
      aparelhoId,
      autorId: a.usuarioId,
    });
    return { id: aparelhoId, revogadoEm: iso(r.revogado_em), sessoesEncerradas: encerradas };
  });
}

const esquemaPortao = z
  .object(
    {
      exigir: z.boolean({ error: "Diga se é para exigir aparelho liberado (sim ou não)." }),
      motivo: z.string().trim().max(200, "O motivo tem no máximo 200 letras.").optional(),
      /** Desligar: os 6 números do aplicativo autenticador de quem desliga, na hora. */
      codigo: z.string().max(12).optional(),
    },
    { error: "Dados inválidos." },
  )
  .strict();

/**
 * Liga ou desliga "Exigir aparelho liberado". Ligar: só de um aparelho liberado (quem liga não se tranca para fora); a sessão
 * de quem liga fica marcada neste aparelho, e as sessões abertas fora de aparelho liberado acabam na hora. Desligar
 * (decisão da sessão principal, 26/12/2026, revisão do PR 574): com o motivo, o código do aplicativo autenticador de quem
 * desliga, conferido de novo na hora, fora da quarentena de sócio e programador novos; os sócios, o administrador e o
 * programador recebem um aviso urgente.
 */
export async function mudarPortaoDosAparelhos(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
  origem: { aparelho: string | null },
): Promise<{ exigir: boolean; sessoesEncerradas: number }> {
  const a = await exigirNaConta(db, ator, GERENCIAR);
  const d = validar(esquemaPortao, dados);
  if (!d.exigir) {
    if (!d.motivo || d.motivo.length < 3) throw new ErroDeRegra("dados_invalidos", "Diga por que está desligando (ex.: troca de todos os aparelhos).");
    await conferirQuarentena(db, a, GERENCIAR, "desligar_portao");
    if (d.codigo === undefined) throw new ErroDeRegra("dados_invalidos", "Para desligar, digite também os 6 números do aplicativo autenticador.", { pedirCodigo: true });
    // Fora da transação: os erros do código contam e ficam na auditoria mesmo quando a mudança não acontece.
    await conferirCodigoDoAutenticador(db, a.usuarioId, d.codigo, { contexto: { acao: "aparelhos.desligar_portao" }, ip: a.ip, pedidoPor: a.usuarioId });
  }
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DO_PORTAO}))`.execute(trx);
    const atual = await portaoDosAparelhos(trx);
    if (atual.exigir === d.exigir) throw new ErroDeRegra("conflito", d.exigir ? "\"Exigir aparelho liberado\" já está ligado." : "\"Exigir aparelho liberado\" já está desligado.");
    let encerradas = 0;
    if (d.exigir) {
      const este = await aparelhoLiberado(trx, origem.aparelho);
      if (!este) throw new ErroDeRegra("conflito", "Libere este aparelho antes de ligar (senão você fica de fora).");
      // A sessão de quem liga fica marcada neste aparelho (uma vez; a origem dela não muda: L5).
      await sql`UPDATE sessao SET aparelho_liberado_id = ${este.id}::bigint WHERE id = ${a.sessaoId} AND revogada_em IS NULL AND aparelho_liberado_id IS NULL`.execute(trx);
      encerradas = (
        await sql`
          UPDATE sessao s SET revogada_em = now()
          WHERE s.revogada_em IS NULL AND s.expira_em > now()
            AND NOT EXISTS (SELECT 1 FROM aparelho_conhecido x WHERE x.id = s.aparelho_liberado_id AND x.liberado_em IS NOT NULL AND x.revogado_em IS NULL)
          RETURNING 1`.execute(trx)
      ).rows.length;
    }
    const motivo = d.motivo && d.motivo.length > 0 ? d.motivo : `Ligado por ${a.nome}.`;
    await sql`INSERT INTO aparelho_portao (exigir, mudado_por, motivo, sessoes_encerradas) VALUES (${d.exigir}, ${a.usuarioId}, ${motivo}, ${encerradas})`.execute(trx);
    await auditar(trx, { usuarioId: a.usuarioId, acao: GERENCIAR, resultado: "permitido", alvoTipo: "aparelho_portao", detalhes: { operacao: d.exigir ? "ligar" : "desligar", motivo, sessoesEncerradas: encerradas }, ip: a.ip });
    await avisar(
      trx,
      d.exigir
        ? `Aparelhos: ${a.nome} ligou "Exigir aparelho liberado" em ${quando.format(new Date())}. Agora só entra na gestão quem está num aparelho liberado.`
        : `Aparelhos: ${a.nome} DESLIGOU "Exigir aparelho liberado" em ${quando.format(new Date())} (motivo: ${motivo}). Qualquer aparelho volta a entrar só com a senha. Se você não reconhece, fale com os outros sócios agora.`,
      d.exigir ? "normal" : "urgente",
      { operacao: d.exigir ? "portao_ligado" : "portao_desligado", autorId: a.usuarioId },
    );
    return { exigir: d.exigir, sessoesEncerradas: encerradas };
  });
}

// ---------------------------------------------------------------- terminal do servidor

/**
 * `erp liberar-aparelho <login> [nome]` (H6): quem ficou sem nenhum aparelho liberado (perdeu o celular, revogou todos) gera,
 * pelo terminal do servidor, um código de 10 minutos em nome de uma pessoa que pode liberar. Só quem tem acesso ao servidor
 * faz isso. Fica na auditoria (sem autor: o terminal) e os sócios recebem um aviso urgente.
 */
export async function gerarQrPeloServidor(db: Banco, login: string, nome = "Liberado pelo servidor"): Promise<QrDoAparelhoGerado & { pessoa: string }> {
  const digitado = login.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(digitado) || !/[a-z]/.test(digitado)) throw new ErroDeRegra("dados_invalidos", "Informe o nome de usuário (login) da pessoa, por exemplo maria.silva.");
  const n = validar(textoDoNome, nome);
  return db.transaction().execute(async (trx) => {
    const achado = (await sql<{ id: number }>`SELECT id FROM usuario WHERE lower(login) = ${digitado}`.execute(trx)).rows[0];
    if (!achado) throw new ErroDeRegra("nao_encontrado", `Não há ninguém com o login "${digitado}".`);
    const u = { id: achado.id, ...(await travarQrDaPessoa(trx, achado.id))! };
    if (!u.ativo) throw new ErroDeRegra("conflito", `"${digitado}" está desligado.`);
    if (!(await cargosVigentes(trx, u.id)).some((c) => pode(c.cargo, LIBERAR)))
      throw new ErroDeRegra("conflito", `"${digitado}" não tem um cargo que libera aparelhos (sócio, administrador ou programador).`);
    const trocados = await encerrarAbertos(trx, u.id, "substituido", null);
    const qr = await novoQr(trx, u.id, n, "servidor");
    await auditar(trx, {
      usuarioId: null,
      acao: LIBERAR,
      resultado: "permitido",
      alvoTipo: "aparelho_qr",
      alvoId: qr.id,
      detalhes: { operacao: "gerar_qr", via: "terminal_do_servidor", emNomeDe: u.id, nome: n, trocados },
    });
    await avisar(
      trx,
      `Aparelhos: pelo terminal do servidor (comando erp liberar-aparelho), foi gerado um código de liberação de aparelho em nome de ${u.nome}, ` +
        `válido por ${QR_DO_SERVIDOR_VALE_MINUTOS} minutos, em ${quando.format(new Date())}. Só quem tem acesso ao servidor faz isso. Se você não reconhece, fale com os outros sócios agora.`,
      "urgente",
      { operacao: "codigo_do_servidor", alvoId: u.id },
    );
    return { ...qr, pessoa: u.nome };
  });
}
