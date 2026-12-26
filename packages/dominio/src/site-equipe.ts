/**
 * Equipe no site (E25.6, decisão 0055; RC-07 §3.4; migração 0072). Ligada ao cadastro de funcionários: ninguém digita a
 * equipe duas vezes. Uma pessoa só aparece no site com a autorização de imagem registrada (quem registrou, quando, a
 * data em que ela assinou e QUAL texto ela assinou) e só com o que autorizou: nome de exibição, função e foto. Retirar a
 * autorização ou desligar o funcionário tira a pessoa do site na hora (gatilho no banco). Nada se apaga (RC-17).
 *
 * Quem cuida: `equipe.site` (hipótese: sócios e administrador, os mesmos que publicam o site). O texto do modelo vem do
 * jurídico ou do contador; até lá fica PROVISÓRIO e, em produção, não deixa registrar autorização nova.
 */
import { createHash } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { decodificarFoto, refazerFoto } from "./fotos";
import { dataValida, temLetraDeControle } from "./site-cms-comum";
import { LIMITES_DA_FOTO_DO_SITE } from "./site-cms";
import { CARGO_DO_CONTADOR_EXTERNO, NOME_DO_CARGO, type Cargo } from "./permissoes";
import { exigir, type Ator } from "./sessao";

const ALVO = { tipo: "equipe_autorizacao" } as const;
/**
 * A pessoa `u` não tem o cargo de contador valendo, em nenhuma unidade (o contador externo não é da equipe e não vai ao
 * site; decisão 0055, adendo de 28/12/2026). A visão do site (equipe_no_site, migração 0142) e o gatilho da autorização
 * conferem o mesmo no banco.
 */
const SEM_CONTADOR = sql<boolean>`NOT EXISTS (SELECT 1 FROM usuario_perfil c WHERE c.usuario_id = u.id AND c.removido_em IS NULL AND c.perfil_codigo = ${CARGO_DO_CONTADOR_EXTERNO})`;
const emProducao = () => process.env.ERP_AMBIENTE === "producao";
const iso = (d: Date | string) => new Date(d).toISOString();

export type ModeloDaAutorizacao = { versao: number; texto: string; provisorio: boolean; em: string; por: string | null };
export type CartaoDaEquipe = {
  autorizacao: number;
  nomeExibicao: string;
  funcao: string;
  foto: { codigo: string; largura: number; altura: number };
  /** Dia em que a pessoa assinou ("AAAA-MM-DD"). */
  assinadaEm: string;
  registradaPor: string;
  registradaEm: string;
  modeloVersao: number;
  retirada: { motivo: "pessoa" | "gestao" | "desligamento" | "sem_cargo"; por: string | null; em: string } | null;
};
export type SituacaoNaEquipe = "no_site" | "sem_autorizacao" | "retirada";
/** `cargos`: os nomes dos cargos (só para a gestão; nunca vão ao site). */
export type PessoaDaEquipe = { usuarioId: number; nome: string; cargos: string[]; situacao: SituacaoNaEquipe; atual: CartaoDaEquipe | null; historico: CartaoDaEquipe[] };
export type EquipeDoSite = { modelo: ModeloDaAutorizacao; modelos: ModeloDaAutorizacao[]; pessoas: PessoaDaEquipe[] };

function erroDeDados(mensagem: string): never {
  throw new ErroDeRegra("dados_invalidos", mensagem);
}
function objeto(dados: unknown): Record<string, unknown> {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) erroDeDados("Dados em formato inválido.");
  return dados as Record<string, unknown>;
}
function id(v: unknown, nome: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 2_147_483_647) erroDeDados(`Diga ${nome}.`);
  return v;
}
/** Texto curto de uma linha (nome de exibição, função): sem letra invisível, de 2 a 40 letras. */
function textoCurto(v: unknown, rotulo: string): string {
  if (typeof v !== "string") erroDeDados(`Escreva ${rotulo}.`);
  if (temLetraDeControle(v)) erroDeDados(`${rotulo.charAt(0).toUpperCase()}${rotulo.slice(1)} tem uma letra invisível ou de controle.`);
  const t = v.replace(/\s+/g, " ").trim();
  if (t.length < 2 || t.length > 40) erroDeDados(`Escreva ${rotulo} com 2 a 40 letras.`);
  return t;
}

async function modelos(db: Banco): Promise<ModeloDaAutorizacao[]> {
  const r = await sql<{ versao: number; texto: string; provisorio: boolean; feita_em: Date; por: string | null }>`
    SELECT m.versao, m.texto, m.provisorio, m.feita_em, u.nome AS por
    FROM equipe_modelo_autorizacao m LEFT JOIN usuario u ON u.id = m.feita_por ORDER BY m.versao DESC`.execute(db);
  return r.rows.map((m) => ({ versao: m.versao, texto: m.texto, provisorio: m.provisorio, em: iso(m.feita_em), por: m.por }));
}

/**
 * A equipe para a gestão: quem está ativo na unidade do site, com a autorização de cada um e o histórico. O contador
 * externo fica de fora (é de uma empresa contratada, não é da equipe; decisão 0055, adendo de 28/12/2026).
 */
export async function verEquipeDoSite(db: Banco, ator: Ator | null): Promise<EquipeDoSite> {
  await exigir(db, ator, "equipe.site", ALVO);
  const lista = await modelos(db);
  const pessoas = await sql<{ id: number; nome: string; cargos: string[] }>`
    SELECT u.id, u.nome, array_agg(DISTINCT p.perfil_codigo ORDER BY p.perfil_codigo) AS cargos
    FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id AND p.removido_em IS NULL AND p.unidade_id = (SELECT id FROM site_unidade)
    WHERE u.ativo AND ${SEM_CONTADOR}
    GROUP BY u.id, u.nome ORDER BY u.nome`.execute(db);
  const ids = pessoas.rows.map((p) => p.id);
  const cartoes = ids.length
    ? await sql<{
        id: number;
        usuario_id: number;
        nome_exibicao: string;
        funcao: string;
        codigo: string;
        largura: number;
        altura: number;
        assinada_em: string;
        por: string;
        registrada_em: Date;
        versao: number;
        motivo: "pessoa" | "gestao" | "desligamento" | "sem_cargo" | null;
        retirada_por: string | null;
        retirada_em: Date | null;
      }>`
        SELECT a.id, a.usuario_id, a.nome_exibicao, a.funcao, f.codigo, f.largura, f.altura, to_char(a.assinada_em, 'YYYY-MM-DD') AS assinada_em,
          ur.nome AS por, a.registrada_em, m.versao, r.motivo, uq.nome AS retirada_por, r.em AS retirada_em
        FROM equipe_autorizacao a
        JOIN equipe_foto f ON f.id = a.foto_id
        JOIN equipe_modelo_autorizacao m ON m.id = a.modelo_id
        JOIN usuario ur ON ur.id = a.registrada_por
        LEFT JOIN equipe_autorizacao_retirada r ON r.autorizacao_id = a.id
        LEFT JOIN usuario uq ON uq.id = r.por
        WHERE a.usuario_id = ANY(${ids}::int[])
        ORDER BY a.usuario_id, a.id DESC`.execute(db)
    : { rows: [] };
  const porPessoa = new Map<number, CartaoDaEquipe[]>();
  for (const c of cartoes.rows) {
    const cartao: CartaoDaEquipe = {
      autorizacao: c.id,
      nomeExibicao: c.nome_exibicao,
      funcao: c.funcao,
      foto: { codigo: c.codigo, largura: c.largura, altura: c.altura },
      assinadaEm: c.assinada_em,
      registradaPor: c.por,
      registradaEm: iso(c.registrada_em),
      modeloVersao: c.versao,
      retirada: c.motivo && c.retirada_em ? { motivo: c.motivo, por: c.retirada_por, em: iso(c.retirada_em) } : null,
    };
    porPessoa.set(c.usuario_id, [...(porPessoa.get(c.usuario_id) ?? []), cartao]);
  }
  return {
    modelo: lista[0]!,
    modelos: lista,
    pessoas: pessoas.rows.map((p) => {
      const historico = porPessoa.get(p.id) ?? [];
      const atual = historico[0] ?? null;
      return { usuarioId: p.id, nome: p.nome, cargos: p.cargos.map((c) => NOME_DO_CARGO[c as Cargo] ?? c), situacao: !atual ? "sem_autorizacao" : atual.retirada ? "retirada" : "no_site", atual, historico };
    }),
  };
}

const FRASE_FORA_DA_CASA = "Esta pessoa não está ativa na casa (desligada ou sem cargo na loja): não vai ao site.";
const FRASE_DO_CONTADOR = "O contador é de uma empresa contratada, não é da equipe: não vai ao site.";

/**
 * A frase simples para a recusa do gatilho equipe_conferir_autorizacao (código 23514), ou nula para outro erro. A recusa
 * por ser contador (migração 0142) tem a frase do contador; as outras (desligada, sem cargo na loja), a de fora da casa.
 * Exportada só para o teste conferir com o erro de verdade do banco.
 */
export function fraseDaRecusaDoGatilho(e: unknown): string | null {
  if (!e || typeof e !== "object" || (e as { code?: string }).code !== "23514") return null;
  const mensagem = String((e as { message?: unknown }).message ?? "");
  return mensagem.startsWith("equipe: o contador externo") ? FRASE_DO_CONTADOR : FRASE_FORA_DA_CASA;
}

/**
 * A pessoa existe, está ativa e tem cargo na unidade do site (quem não está na casa não vai ao site). Dentro da
 * transação da gravação e com a linha do funcionário travada (FOR SHARE): um desligamento que já começou termina antes,
 * e um que começa depois espera esta gravação (o gatilho do desligamento retira então a autorização nova). O gatilho
 * equipe_conferir_autorizacao confere de novo no banco.
 */
async function conferirPessoa(db: Banco, usuarioId: number): Promise<void> {
  const trava = await sql<{ id: number }>`SELECT id FROM usuario WHERE id = ${usuarioId} FOR SHARE`.execute(db);
  if (!trava.rows[0]) throw new ErroDeRegra("nao_encontrado", "Funcionário não encontrado.");
  const r = await sql<{ ok: boolean; contador: boolean }>`
    SELECT u.ativo AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL AND p.unidade_id = (SELECT id FROM site_unidade)) AS ok,
      NOT ${SEM_CONTADOR} AS contador
    FROM usuario u WHERE u.id = ${usuarioId}`.execute(db);
  if (!r.rows[0]) throw new ErroDeRegra("nao_encontrado", "Funcionário não encontrado.");
  if (!r.rows[0].ok) erroDeDados(FRASE_FORA_DA_CASA);
  if (r.rows[0].contador) erroDeDados(FRASE_DO_CONTADOR);
}

/**
 * Registra a autorização assinada pela pessoa: o cartão (nome de exibição, função e foto) entra no site na hora.
 * `foto`: arquivo novo (base64); ou `manterFoto: true` para usar a do cartão anterior. `modeloVersao` tem de ser a do
 * texto atual (o que foi mostrado à pessoa); `confirmo: true` diz que ela leu e assinou esse texto.
 */
export async function registrarAutorizacaoDaEquipe(db: Banco, ator: Ator | null, dados: unknown): Promise<{ autorizacao: number }> {
  const quem = await exigir(db, ator, "equipe.site", ALVO);
  const d = objeto(dados);
  const usuarioId = id(d.usuarioId, "o funcionário");
  const nomeExibicao = textoCurto(d.nomeExibicao, "o nome que aparece no site");
  const funcao = textoCurto(d.funcao, "a função");
  const versao = id(d.modeloVersao, "a versão do texto da autorização");
  if (d.confirmo !== true) erroDeDados("Confirme que a pessoa leu e assinou este texto da autorização.");
  if (typeof d.assinadaEm !== "string" || !dataValida(d.assinadaEm)) erroDeDados("Diga o dia em que a pessoa assinou.");
  const assinadaEm = d.assinadaEm;
  // Foto nova: refeita fora da transação (trabalho pesado não segura trava), sem EXIF nem GPS.
  const novaFoto = typeof d.foto === "string" && d.foto ? await refazerFoto(decodificarFoto(d.foto), undefined, LIMITES_DA_FOTO_DO_SITE) : null;
  if (!novaFoto && d.manterFoto !== true) erroDeDados("Envie a foto que a pessoa aprovou.");
  return db.transaction().execute(async (trx) => {
    // Uma pessoa por vez (dois registros juntos da mesma pessoa ficam em fila).
    await sql`SELECT pg_advisory_xact_lock(hashtext('equipe_autorizacao'), ${usuarioId})`.execute(trx);
    await conferirPessoa(trx, usuarioId);
    const modelo = (await sql<{ id: number; versao: number; provisorio: boolean; criado_em: string }>`
      SELECT id, versao, provisorio, to_char((feita_em AT TIME ZONE coalesce((SELECT fuso_horario FROM site_unidade), 'America/Sao_Paulo'))::date, 'YYYY-MM-DD') AS criado_em
      FROM equipe_modelo_autorizacao ORDER BY versao DESC LIMIT 1`.execute(trx)).rows[0]!;
    if (modelo.versao !== versao) throw new ErroDeRegra("conflito", `O texto da autorização mudou (agora é a versão ${modelo.versao}). Mostre o texto novo à pessoa antes de registrar.`);
    if (modelo.provisorio && emProducao()) erroDeDados("O texto da autorização ainda é provisório: em produção, só com o modelo do jurídico ou do contador.");
    const fora = (await sql<{ futuro: boolean; antigo: boolean }>`
      SELECT ${assinadaEm}::date > (now() AT TIME ZONE coalesce((SELECT fuso_horario FROM site_unidade), 'America/Sao_Paulo'))::date AS futuro,
        ${assinadaEm}::date < date '2020-01-01' AS antigo`.execute(trx)).rows[0]!;
    if (fora.futuro) erroDeDados("O dia da assinatura não pode ser depois de hoje.");
    if (fora.antigo) erroDeDados("Confira o dia da assinatura.");
    // A pessoa só pode ter assinado este texto depois de ele existir.
    if (assinadaEm < modelo.criado_em) erroDeDados(`Este texto da autorização é de ${modelo.criado_em.split("-").reverse().join("/")}: a assinatura não pode ter data anterior.`);
    let fotoId: number;
    if (novaFoto) {
      const sha256 = createHash("sha256").update(novaFoto.conteudo).digest("hex");
      await sql`
        INSERT INTO equipe_foto (codigo, sha256, conteudo, largura, altura, enviada_por)
        VALUES (${sha256.slice(0, 20)}, ${sha256}, ${novaFoto.conteudo}, ${novaFoto.largura}, ${novaFoto.altura}, ${quem.usuarioId})
        ON CONFLICT (sha256) DO NOTHING`.execute(trx);
      fotoId = (await sql<{ id: number }>`SELECT id FROM equipe_foto WHERE sha256 = ${sha256}`.execute(trx)).rows[0]!.id;
    } else {
      const anterior = (await sql<{ foto_id: number }>`SELECT foto_id FROM equipe_autorizacao WHERE usuario_id = ${usuarioId} ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0];
      if (!anterior) erroDeDados("Esta pessoa ainda não tem foto: envie a foto que ela aprovou.");
      fotoId = anterior.foto_id;
    }
    const nova = (
      await sql<{ id: number }>`
        INSERT INTO equipe_autorizacao (usuario_id, modelo_id, nome_exibicao, funcao, foto_id, assinada_em, registrada_por)
        VALUES (${usuarioId}, ${modelo.id}, ${nomeExibicao}, ${funcao}, ${fotoId}, ${assinadaEm}::date, ${quem.usuarioId}) RETURNING id`
        .execute(trx)
        .catch((e: unknown) => {
          // O gatilho do banco recusou (algo mudou entre a conferência e a gravação): mensagem simples.
          const frase = fraseDaRecusaDoGatilho(e);
          if (frase) erroDeDados(frase);
          throw e;
        })
    ).rows[0]!;
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "equipe.site",
      resultado: "permitido",
      alvoTipo: ALVO.tipo,
      alvoId: nova.id,
      detalhes: { operacao: "registrar", funcionario: usuarioId, modelo: modelo.versao, provisorio: modelo.provisorio, fotoNova: !!novaFoto },
      ip: quem.ip,
    });
    return { autorizacao: nova.id };
  });
}

/** Retira a autorização que vale (pedido da pessoa ou decisão da gestão): sai do site na hora. */
export async function retirarAutorizacaoDaEquipe(db: Banco, ator: Ator | null, dados: unknown): Promise<{ ok: true }> {
  const quem = await exigir(db, ator, "equipe.site", ALVO);
  const d = objeto(dados);
  const usuarioId = id(d.usuarioId, "o funcionário");
  const motivo = d.motivo === "pessoa" || d.motivo === "gestao" ? d.motivo : erroDeDados("Diga quem pediu: a própria pessoa ou a gestão.");
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('equipe_autorizacao'), ${usuarioId})`.execute(trx);
    const atual = (await sql<{ id: number; retirada: boolean }>`
      SELECT a.id, EXISTS (SELECT 1 FROM equipe_autorizacao_retirada r WHERE r.autorizacao_id = a.id) AS retirada
      FROM equipe_autorizacao a WHERE a.usuario_id = ${usuarioId} ORDER BY a.id DESC LIMIT 1`.execute(trx)).rows[0];
    if (!atual || atual.retirada) throw new ErroDeRegra("conflito", "Esta pessoa já não está no site.");
    await sql`INSERT INTO equipe_autorizacao_retirada (autorizacao_id, motivo, por) VALUES (${atual.id}, ${motivo}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "equipe.site", resultado: "permitido", alvoTipo: ALVO.tipo, alvoId: atual.id, detalhes: { operacao: "retirar", funcionario: usuarioId, motivo }, ip: quem.ip });
    return { ok: true as const };
  });
}

/**
 * Texto novo do modelo da autorização (versão seguinte). `validado: true` só quando o texto é o do jurídico ou do
 * contador; senão fica provisório. As autorizações já registradas continuam ligadas ao texto que a pessoa assinou.
 */
export async function salvarModeloDaAutorizacao(db: Banco, ator: Ator | null, dados: unknown): Promise<{ versao: number }> {
  const quem = await exigir(db, ator, "equipe.site", ALVO);
  const d = objeto(dados);
  if (typeof d.texto !== "string") erroDeDados("Escreva o texto da autorização.");
  if (temLetraDeControle(d.texto.replace(/\n/g, " "))) erroDeDados("O texto tem uma letra invisível ou de controle.");
  const texto = d.texto.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  if (texto.length < 50 || texto.length > 8000) erroDeDados("O texto da autorização precisa ter de 50 a 8000 letras.");
  const validado = d.validado === true;
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('equipe_modelo_autorizacao'))`.execute(trx);
    const atual = (await sql<{ versao: number; texto: string; provisorio: boolean }>`SELECT versao, texto, provisorio FROM equipe_modelo_autorizacao ORDER BY versao DESC LIMIT 1`.execute(trx)).rows[0]!;
    if (atual.texto === texto && atual.provisorio === !validado) erroDeDados("Nada mudou no texto da autorização.");
    const versao = atual.versao + 1;
    await sql`INSERT INTO equipe_modelo_autorizacao (versao, texto, provisorio, origem, feita_por) VALUES (${versao}, ${texto}, ${!validado}, 'pessoa', ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "equipe.site", resultado: "permitido", alvoTipo: "equipe_modelo_autorizacao", alvoId: versao, detalhes: { operacao: "modelo", validado }, ip: quem.ip });
    return { versao };
  });
}

/** A foto de um cartão (miniatura na gestão; inclusive de cartão retirado, para o histórico). */
export async function fotoDaEquipe(db: Banco, ator: Ator | null, codigo: unknown): Promise<Buffer> {
  await exigir(db, ator, "equipe.site", ALVO);
  if (typeof codigo !== "string" || !/^[0-9a-f]{20}$/.test(codigo)) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  const r = await sql<{ conteudo: Buffer }>`SELECT conteudo FROM equipe_foto WHERE codigo = ${codigo}`.execute(db);
  if (!r.rows[0]) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  return r.rows[0].conteudo;
}
