/**
 * A biblioteca de mídia das TVs (E34, PR 1; decisão 0081; RC-02; migração 0184). Vídeos e imagens autorizados, guardados no
 * PostgreSQL em pedaços de 1 MB, com tetos (50 MB por vídeo, 2 GB no total; H1 do plano da E34).
 *
 * - Imagem: um envio só (até 8 MB, como as fotos). O servidor confere pelos primeiros bytes que é JPEG, PNG ou WebP e REFAZ a
 *   imagem (molde da 0022: endireita, reduz para no máximo 1920 px, WebP novo sem localização nem dados escondidos), com a
 *   miniatura feita aqui.
 * - Vídeo: MP4, SEM conversão (o RC-02 proíbe converter no servidor). Em três passos: abrir o envio (o tamanho e a impressão
 *   sha256 do arquivo, contados no aparelho de quem envia), mandar os pedaços (na ordem que for; o mesmo pedaço de novo não
 *   muda nada) e concluir. Na conclusão o servidor monta o arquivo, confere a impressão e lê do próprio MP4 a duração, o
 *   tamanho, a codificação e se tem som (midia-mp4.ts); o banco confere de novo os pedaços e a impressão. A miniatura do vídeo
 *   vem do aparelho de quem envia (um quadro tirado pelo navegador) e é refeita aqui como imagem: o servidor não abre vídeo.
 * - "Tenho autorização de uso" (H8) é obrigatório, com quem marcou e quando. Validade por dia (de, até), opcional.
 * - Nada se apaga (RC-17): tirar deixa inativo. Só os BYTES do envio que não terminou saem (o registro fica).
 *
 * Quem pode: `midia.editar` (H5), com a sessão da própria pessoa (não o tablet da cozinha), na unidade do cargo ativo. Os
 * pedaços, a conclusão e a desistência de um envio são só de quem o abriu.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { refazerFoto, decodificarFoto } from "./fotos";
import { semControle } from "./loja-online-esquemas";
import { lerMp4, pareceMp4, type InfoDoMp4 } from "./midia-mp4";
import {
  CODIFICACOES_TESTADAS_NA_TV,
  MIDIA_DURACAO_MAXIMA_MS,
  MIDIA_DURACAO_MINIMA_MS,
  MIDIA_ENVIO_VALE_MINUTOS,
  MIDIA_IMAGEM_GRAVADA_MAXIMO,
  MIDIA_IMAGEM_LADO_MAXIMO,
  MIDIA_IMAGEM_LADO_MINIMO,
  MIDIA_MINIATURA_BYTES_MAXIMO,
  MIDIA_MINIATURA_LADO,
  MIDIA_PEDACO_BYTES,
  MIDIA_TETO_TOTAL_BYTES,
  MIDIA_VIDEO_BYTES_MAXIMO,
  type ArquivoDaMidia,
  type BibliotecaDaMidia,
  type EnvioDeVideoAberto,
  type SituacaoDaMidia,
  type TipoDaMidia,
} from "./midia-comum";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./midia-comum";
export { lerMp4, pareceMp4, type InfoDoMp4 } from "./midia-mp4";

const ACAO = "midia.editar" as const;
const ALVO = "midia_arquivo";
const MAIOR_ID = 2_147_483_647;
const iso = (d: Date | string) => new Date(d).toISOString();
/** O pedaço em base64 (1 MB vira cerca de 1,4 MB de texto). */
const PEDACO_BASE64_MAXIMO = Math.ceil(MIDIA_PEDACO_BYTES / 3) * 4;
/** A miniatura enviada (o quadro do vídeo, antes de refeito): até 1 MB. */
const MINIATURA_ENVIADA_MAXIMO = 1024 * 1024;
const MINIATURA_BASE64_MAXIMO = Math.ceil(MINIATURA_ENVIADA_MAXIMO / 3) * 4;

// ---------------------------------------------------------------- vez (memória)

// Montar e conferir um vídeo segura até 50 MB na memória: uma conclusão por vez neste processo, e poucas esperando.
const ESPERA_MAXIMA = 3;
let ocupada = false;
const fila: (() => void)[] = [];
async function naVez<T>(trabalho: () => Promise<T>): Promise<T> {
  if (ocupada) {
    if (fila.length >= ESPERA_MAXIMA) throw new ErroDeRegra("conflito", "Muitos vídeos sendo conferidos agora. Tente concluir de novo em instantes.");
    await new Promise<void>((r) => fila.push(r));
  } else ocupada = true;
  try {
    return await trabalho();
  } finally {
    const proximo = fila.shift();
    if (proximo) proximo();
    else ocupada = false;
  }
}

// ---------------------------------------------------------------- quem pode

type Editor = Ator & { unidadeId: number };

/** A permissão no cargo ativo, com a sessão da própria pessoa (não o tablet da cozinha) e com unidade. */
async function exigirEditor(db: Banco, ator: Ator | null, id?: number): Promise<Editor> {
  const a = await exigir(db, ator, ACAO, { tipo: ALVO, id });
  if (!a.sessaoId || a.estacaoId !== null) {
    await auditar(db, { usuarioId: a.usuarioId, acao: ACAO, resultado: "recusado", alvoTipo: ALVO, alvoId: id, detalhes: { motivo: "sem_sessao_propria" }, ip: a.ip });
    throw new ErroDeRegra("sem_permissao", "Cuide da mídia das TVs entrando com o seu usuário, no seu aparelho (não no tablet da cozinha).");
  }
  if (a.unidadeId === null) throw new ErroDeRegra("dados_invalidos", "Seu usuário não tem unidade.");
  return a as Editor;
}

/** O id que vem no endereço: só dígitos, sem zero à esquerda, até o maior id do banco. Conferido depois da permissão. */
function idDoArquivo(valor: unknown): number {
  const texto = typeof valor === "number" ? String(valor) : valor;
  const id = typeof texto === "string" && /^[1-9][0-9]{0,9}$/.test(texto) ? Number(texto) : 0;
  if (!id || id > MAIOR_ID) throw new ErroDeRegra("nao_encontrado", "Arquivo não encontrado.");
  return id;
}

// ---------------------------------------------------------------- formatos

const nome = z
  .string({ error: "Dê um nome ao arquivo (ex.: Hambúrguer da casa)." })
  .trim()
  .transform((v) => v.replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(2, "O nome do arquivo precisa de pelo menos 2 letras.")
      .max(80, "O nome do arquivo tem no máximo 80 letras.")
      .refine(semControle, "O nome do arquivo tem caracteres inválidos."),
  );
const dia = (rotulo: string) =>
  z
    .string({ error: `${rotulo}: use o dia no formato AAAA-MM-DD.` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${rotulo}: use o dia no formato AAAA-MM-DD.`)
    .refine((v) => {
      const d = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "2020-01-01" && v <= "2100-12-31";
    }, `${rotulo}: dia inválido.`)
    .nullable();
const validade = { validoDe: dia("Válido de").default(null), validoAte: dia("Válido até").default(null) };
const autorizacao = z.literal(true, { error: 'Marque "Tenho autorização de uso" para enviar o arquivo.' });

const esquemaImagem = z
  .object(
    {
      nome,
      /** O arquivo em base64 (sem o prefixo data:). */
      arquivo: z.string({ error: "Envie o arquivo da imagem." }).min(1, "Envie o arquivo da imagem."),
      autorizacao,
      ...validade,
    },
    { error: "Dados da imagem em formato inválido." },
  )
  .strict();
const esquemaVideo = z
  .object(
    {
      nome,
      bytes: z
        .number({ error: "Tamanho do vídeo inválido." })
        .int("Tamanho do vídeo inválido.")
        .min(1, "Tamanho do vídeo inválido.")
        .max(MIDIA_VIDEO_BYTES_MAXIMO, "Vídeo grande demais: o máximo é 50 MB."),
      sha256: z.string({ error: "Impressão do vídeo inválida." }).regex(/^[0-9a-f]{64}$/, "Impressão do vídeo inválida."),
      autorizacao,
      ...validade,
    },
    { error: "Dados do vídeo em formato inválido." },
  )
  .strict();
const esquemaPedaco = z
  .object(
    {
      ordem: z.number({ error: "Pedaço inválido." }).int("Pedaço inválido.").min(0, "Pedaço inválido.").max(49, "Pedaço inválido."),
      conteudo: z.string({ error: "Pedaço inválido." }).min(1, "Pedaço inválido.").max(PEDACO_BASE64_MAXIMO, "Pedaço grande demais."),
    },
    { error: "Pedaço inválido." },
  )
  .strict();
const esquemaConcluir = z
  .object(
    { miniatura: z.string({ error: "Miniatura inválida." }).min(1, "Miniatura inválida.").max(MINIATURA_BASE64_MAXIMO, "Miniatura grande demais: o máximo é 1 MB.").optional() },
    { error: "Dados inválidos." },
  )
  .strict();
const esquemaAlterar = z.object({ nome, ...validade }, { error: "Dados do arquivo em formato inválido." }).strict();
const esquemaVazio = z.object({}, { error: "Dados inválidos." }).strict();

/** Base64 estrito (só o alfabeto, com o tamanho certo). */
function decodificar(base64: string, rotulo: string): Buffer {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) throw new ErroDeRegra("dados_invalidos", `${rotulo} inválido.`);
  return Buffer.from(base64, "base64");
}

/** A validade de pé: o fim não antes do começo e não já passado (pelo dia de hoje na unidade). */
async function conferirValidade(db: Banco, unidadeId: number, de: string | null, ate: string | null) {
  if (de && ate && ate < de) throw new ErroDeRegra("dados_invalidos", "A validade termina antes de começar.");
  if (!ate) return;
  const hoje = (await sql<{ hoje: string }>`SELECT to_char((now() AT TIME ZONE u.fuso_horario)::date, 'YYYY-MM-DD') AS hoje FROM unidade u WHERE u.id = ${unidadeId}`.execute(db)).rows[0]
    ?.hoje;
  if (hoje && ate < hoje) throw new ErroDeRegra("dados_invalidos", "A validade já passou. Escolha um dia de hoje em diante.");
}

/** A recusa do banco em palavras simples (ou nula para outro erro). */
function recusaDoBanco(e: unknown): ErroDeRegra | null {
  const x = e as { code?: string; constraint?: string };
  if (x.code === "23505" && x.constraint === "midia_arquivo_sem_repetir") return new ErroDeRegra("conflito", "Este arquivo já está na biblioteca.");
  if (x.code !== "23514") return null;
  switch (x.constraint) {
    case "midia_teto_total":
      return new ErroDeRegra("conflito", "A biblioteca de mídia está cheia (2 GB). Tire arquivos que não usa mais ou fale com o programador.");
    case "midia_envio_vencido":
      return new ErroDeRegra("conflito", "O envio passou do prazo de 1 hora. Envie o vídeo de novo.");
    case "midia_envio_fechado":
      return new ErroDeRegra("conflito", "O envio deste vídeo não está mais aberto.");
    case "midia_pedaco_tamanho":
      return new ErroDeRegra("dados_invalidos", "Pedaço do vídeo com tamanho errado.");
    case "midia_arquivo_inteiro":
      return new ErroDeRegra("conflito", "O vídeo não chegou inteiro. Envie os pedaços que faltam.");
    default:
      return null;
  }
}
async function traduzir<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw recusaDoBanco(e) ?? e;
  }
}

const resumo = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const pedacosDe = (bytes: number) => Math.ceil(bytes / MIDIA_PEDACO_BYTES);

/** A miniatura feita de uma imagem já refeita: WebP de no máximo 320 px e 64 KB. */
async function miniaturaDaImagem(conteudo: Buffer): Promise<Buffer> {
  for (const qualidade of [70, 55, 40]) {
    const m = await sharp(conteudo, { failOn: "error", limitInputPixels: 40_000_000 })
      .resize({ width: MIDIA_MINIATURA_LADO, height: MIDIA_MINIATURA_LADO, fit: "inside", withoutEnlargement: true })
      .webp({ quality: qualidade, effort: 4 })
      .toBuffer();
    if (m.length <= MIDIA_MINIATURA_BYTES_MAXIMO) return m;
  }
  throw new ErroDeRegra("dados_invalidos", "Não foi possível fazer a miniatura da imagem.");
}

/** A miniatura enviada para o vídeo (um quadro tirado pelo navegador), refeita como imagem, pequena e sem metadados. */
async function miniaturaEnviada(base64: string): Promise<Buffer> {
  const original = decodificar(base64.replace(/\s+/g, ""), "Miniatura");
  if (original.length > MINIATURA_ENVIADA_MAXIMO) throw new ErroDeRegra("dados_invalidos", "Miniatura grande demais: o máximo é 1 MB.");
  const r = await refazerFoto(original, [70, 55, 40], {
    ladoMaximo: MIDIA_MINIATURA_LADO,
    ladoMinimo: 64,
    proporcaoMaxima: 4,
    gravadaMaxima: MIDIA_MINIATURA_BYTES_MAXIMO,
    detalheDemais: "Miniatura com detalhe demais. Tente outro quadro do vídeo.",
  });
  return r.conteudo;
}

// ---------------------------------------------------------------- envios que não terminaram

/**
 * Os envios abertos que passaram do prazo viram "abandonado (venceu)" e os bytes deles saem (o registro fica). Dentro da
 * transação de quem vai guardar algo novo (assim o teto conta só o que vale).
 */
async function vencerEnvios(trx: Banco, a: Editor): Promise<void> {
  const vencidos = (
    await sql<{ id: number }>`UPDATE midia_arquivo SET situacao = 'abandonado', abandono = 'venceu'
      WHERE situacao = 'enviando' AND envio_expira_em < clock_timestamp() RETURNING id`.execute(trx)
  ).rows;
  if (!vencidos.length) return;
  const ids = vencidos.map((v) => v.id);
  await sql`DELETE FROM midia_pedaco WHERE arquivo_id = ANY(${ids}::integer[])`.execute(trx);
  for (const id of ids) await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: ALVO, alvoId: id, detalhes: { operacao: "envio_vencido" }, ip: a.ip });
}

/** Abandona o envio (desistiu ou recusado na conferência) e tira os bytes dele. Dentro da transação, com a linha travada. */
async function abandonar(trx: Banco, id: number, como: "desistiu" | "recusado"): Promise<void> {
  await sql`UPDATE midia_arquivo SET situacao = 'abandonado', abandono = ${como} WHERE id = ${id}`.execute(trx);
  await sql`DELETE FROM midia_pedaco WHERE arquivo_id = ${id}`.execute(trx);
}

// ---------------------------------------------------------------- imagem

/** Envia uma imagem: conferida pelos bytes, refeita em WebP (até 1920 px), com miniatura. Nasce pronta. */
export async function enviarImagemDaMidia(db: Banco, ator: Ator | null, dados: unknown): Promise<ArquivoDaMidia> {
  const a = await exigirEditor(db, ator);
  const d = validar(esquemaImagem, dados);
  await conferirValidade(db, a.unidadeId, d.validoDe, d.validoAte);
  // Refaz fora da transação (trabalho pesado não segura trava do banco). decodificarFoto: o mesmo teto de 8 MB das fotos.
  const imagem = await refazerFoto(decodificarFoto(d.arquivo), undefined, {
    ladoMaximo: MIDIA_IMAGEM_LADO_MAXIMO,
    ladoMinimo: MIDIA_IMAGEM_LADO_MINIMO,
    proporcaoMaxima: 4,
    gravadaMaxima: MIDIA_IMAGEM_GRAVADA_MAXIMO,
    detalheDemais: "Imagem com detalhe demais para a TV. Tente outra imagem.",
  });
  const miniatura = await miniaturaDaImagem(imagem.conteudo);
  const sha256 = resumo(imagem.conteudo);
  const id = await traduzir(() =>
    db.transaction().execute(async (trx) => {
      await vencerEnvios(trx, a);
      const novo = (
        await sql<{ id: number }>`
          INSERT INTO midia_arquivo (unidade_id, tipo, nome, bytes, sha256, criado_por, uso_autorizado_por, valido_de, valido_ate)
          VALUES (${a.unidadeId}, 'imagem', ${d.nome}, ${imagem.conteudo.length}, ${sha256}, ${a.usuarioId}, ${a.usuarioId}, ${d.validoDe}::date, ${d.validoAte}::date)
          RETURNING id`.execute(trx)
      ).rows[0]!;
      for (let ordem = 0; ordem * MIDIA_PEDACO_BYTES < imagem.conteudo.length; ordem++)
        await sql`INSERT INTO midia_pedaco (arquivo_id, ordem, conteudo)
          VALUES (${novo.id}, ${ordem}, ${imagem.conteudo.subarray(ordem * MIDIA_PEDACO_BYTES, (ordem + 1) * MIDIA_PEDACO_BYTES)})`.execute(trx);
      await sql`UPDATE midia_arquivo SET situacao = 'pronto', largura = ${imagem.largura}, altura = ${imagem.altura}, miniatura = ${miniatura}
        WHERE id = ${novo.id}`.execute(trx);
      await auditar(trx, {
        usuarioId: a.usuarioId,
        acao: ACAO,
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: novo.id,
        detalhes: {
          operacao: "enviar_imagem",
          nome: d.nome,
          bytes: imagem.conteudo.length,
          sha256,
          largura: imagem.largura,
          altura: imagem.altura,
          validoDe: d.validoDe,
          validoAte: d.validoAte,
          usoAutorizado: true,
        },
        ip: a.ip,
      });
      return novo.id;
    }),
  );
  return (await lerArquivos(db, a.unidadeId, id))[0]!;
}

// ---------------------------------------------------------------- vídeo

/** Abre o envio de um vídeo: o tamanho e a impressão do arquivo; o teto é conferido já aqui (pelo banco). */
export async function iniciarVideoDaMidia(db: Banco, ator: Ator | null, dados: unknown): Promise<EnvioDeVideoAberto> {
  const a = await exigirEditor(db, ator);
  const d = validar(esquemaVideo, dados);
  await conferirValidade(db, a.unidadeId, d.validoDe, d.validoAte);
  return traduzir(() =>
    db.transaction().execute(async (trx) => {
      await vencerEnvios(trx, a);
      const novo = (
        await sql<{ id: number; envio_expira_em: Date }>`
          INSERT INTO midia_arquivo (unidade_id, tipo, nome, bytes, sha256, criado_por, uso_autorizado_por, valido_de, valido_ate)
          VALUES (${a.unidadeId}, 'video', ${d.nome}, ${d.bytes}, ${d.sha256}, ${a.usuarioId}, ${a.usuarioId}, ${d.validoDe}::date, ${d.validoAte}::date)
          RETURNING id, envio_expira_em`.execute(trx)
      ).rows[0]!;
      await auditar(trx, {
        usuarioId: a.usuarioId,
        acao: ACAO,
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: novo.id,
        detalhes: { operacao: "iniciar_video", nome: d.nome, bytes: d.bytes, sha256: d.sha256, validoDe: d.validoDe, validoAte: d.validoAte, usoAutorizado: true },
        ip: a.ip,
      });
      return { id: novo.id, pedacos: pedacosDe(d.bytes), pedacoBytes: MIDIA_PEDACO_BYTES, expiraEm: iso(novo.envio_expira_em) };
    }),
  );
}

type EnvioDoBanco = { id: number; bytes: string; sha256: string; situacao: string; criado_por: number; vencido: boolean };

/** O envio aberto do vídeo, da unidade de quem age e aberto por ela (senão, "não encontrado"). */
async function envioDe(db: Banco, a: Editor, id: number, travar: boolean): Promise<EnvioDoBanco & { bytesN: number }> {
  const r = (
    await sql<EnvioDoBanco>`
      SELECT id, bytes, sha256, situacao, criado_por, envio_expira_em < clock_timestamp() AS vencido
      FROM midia_arquivo WHERE id = ${id} AND unidade_id = ${a.unidadeId} AND tipo = 'video'
      ${travar ? sql`FOR UPDATE` : sql``}`.execute(db)
  ).rows[0];
  if (!r || r.criado_por !== a.usuarioId) throw new ErroDeRegra("nao_encontrado", "Envio de vídeo não encontrado.");
  if (r.situacao !== "enviando") throw new ErroDeRegra("conflito", "O envio deste vídeo não está mais aberto.");
  if (r.vencido) throw new ErroDeRegra("conflito", "O envio passou do prazo de 1 hora. Envie o vídeo de novo.");
  return { ...r, bytesN: Number(r.bytes) };
}

/** Um pedaço do vídeo. O mesmo pedaço de novo (o aparelho tentou de novo) não muda nada; com outro conteúdo, é recusado. */
export async function enviarPedacoDaMidia(db: Banco, ator: Ator | null, idDoEnvio: unknown, dados: unknown): Promise<{ ordem: number; recebidos: number; pedacos: number }> {
  const a = await exigirEditor(db, ator);
  const id = idDoArquivo(idDoEnvio);
  const d = validar(esquemaPedaco, dados);
  const conteudo = decodificar(d.conteudo, "Pedaço");
  const envio = await envioDe(db, a, id, false);
  const total = pedacosDe(envio.bytesN);
  const esperado = d.ordem < total - 1 ? MIDIA_PEDACO_BYTES : envio.bytesN - (total - 1) * MIDIA_PEDACO_BYTES;
  if (d.ordem >= total || conteudo.length !== esperado) throw new ErroDeRegra("dados_invalidos", "Pedaço do vídeo com tamanho errado.");
  return traduzir(async () => {
    const entrou = (
      await sql<{ ordem: number }>`INSERT INTO midia_pedaco (arquivo_id, ordem, conteudo) VALUES (${id}, ${d.ordem}, ${conteudo})
        ON CONFLICT (arquivo_id, ordem) DO NOTHING RETURNING ordem`.execute(db)
    ).rows.length;
    if (!entrou) {
      const igual = (await sql<{ igual: boolean }>`SELECT conteudo = ${conteudo} AS igual FROM midia_pedaco WHERE arquivo_id = ${id} AND ordem = ${d.ordem}`.execute(db)).rows[0]?.igual;
      if (!igual) throw new ErroDeRegra("conflito", "Este pedaço do vídeo já chegou com outro conteúdo. Envie o vídeo de novo.");
    }
    const recebidos = Number((await sql<{ n: string }>`SELECT count(*) AS n FROM midia_pedaco WHERE arquivo_id = ${id}`.execute(db)).rows[0]!.n);
    return { ordem: d.ordem, recebidos, pedacos: total };
  });
}

/** Os pedaços do arquivo, na ordem (um por vez, para não pedir os 50 MB ao banco de uma vez só). */
async function lerPedacos(db: Banco, id: number, total: number): Promise<Buffer[]> {
  const pedacos: Buffer[] = [];
  for (let ordem = 0; ordem < total; ordem++) {
    const p = (await sql<{ conteudo: Buffer }>`SELECT conteudo FROM midia_pedaco WHERE arquivo_id = ${id} AND ordem = ${ordem}`.execute(db)).rows[0];
    if (!p) throw new ErroDeRegra("conflito", `O vídeo não chegou inteiro: falta o pedaço ${ordem + 1} de ${total}. Envie os pedaços que faltam.`);
    pedacos.push(p.conteudo);
  }
  return pedacos;
}

/**
 * Conclui o envio do vídeo: monta, confere a impressão e lê o MP4. Arquivo que não é MP4 legível, com a impressão errada ou
 * fora da duração aceita é RECUSADO: o envio fica abandonado e os bytes saem (o registro fica, com o motivo na auditoria).
 * Faltando pedaço, só avisa (o aparelho manda o que falta e conclui de novo).
 */
export async function concluirVideoDaMidia(db: Banco, ator: Ator | null, idDoEnvio: unknown, dados: unknown = {}): Promise<ArquivoDaMidia> {
  const a = await exigirEditor(db, ator);
  const id = idDoArquivo(idDoEnvio);
  const d = validar(esquemaConcluir, dados);
  const miniatura = d.miniatura ? await miniaturaEnviada(d.miniatura) : null;
  return naVez(async () => {
    const envio = await envioDe(db, a, id, false);
    const total = pedacosDe(envio.bytesN);
    const arquivo = Buffer.concat(await lerPedacos(db, id, total));
    let info: InfoDoMp4 | null = null;
    let motivo: string | null = null;
    let erro: ErroDeRegra | null = null;
    if (arquivo.length !== envio.bytesN || resumo(arquivo) !== envio.sha256) {
      motivo = "impressao_diferente";
      erro = new ErroDeRegra("dados_invalidos", "O vídeo chegou diferente do que saiu do aparelho. Envie o vídeo de novo.");
    } else if (!pareceMp4(arquivo)) {
      motivo = "nao_e_mp4";
      erro = new ErroDeRegra("dados_invalidos", "Envie o vídeo em MP4.");
    } else {
      try {
        info = lerMp4(arquivo);
        if (info.duracaoMs < MIDIA_DURACAO_MINIMA_MS || info.duracaoMs > MIDIA_DURACAO_MAXIMA_MS) {
          motivo = "duracao";
          erro = new ErroDeRegra("dados_invalidos", "O vídeo precisa ter de 1 segundo a 30 minutos.");
        }
      } catch (e) {
        if (!(e instanceof ErroDeRegra)) throw e;
        motivo = "mp4_ilegivel";
        erro = e;
      }
    }
    return traduzir(() =>
      db.transaction().execute(async (trx) => {
        await envioDe(trx, a, id, true);
        if (erro || !info) {
          await abandonar(trx, id, "recusado");
          await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "falhou", alvoTipo: ALVO, alvoId: id, detalhes: { operacao: "recusar_video", motivo, mensagem: erro?.message }, ip: a.ip });
          return { recusado: erro ?? new ErroDeRegra("dados_invalidos", "Envie o vídeo em MP4.") };
        }
        await sql`UPDATE midia_arquivo SET situacao = 'pronto', largura = ${info.largura}, altura = ${info.altura}, duracao_ms = ${info.duracaoMs},
            codificacao = ${info.codificacao}, tem_audio = ${info.temAudio}, miniatura = ${miniatura}
          WHERE id = ${id}`.execute(trx);
        await auditar(trx, {
          usuarioId: a.usuarioId,
          acao: ACAO,
          resultado: "permitido",
          alvoTipo: ALVO,
          alvoId: id,
          detalhes: { operacao: "concluir_video", bytes: envio.bytesN, pedacos: total, ...info, miniatura: miniatura !== null },
          ip: a.ip,
        });
        return { recusado: null };
      }),
    ).then(async (r) => {
      // A recusa foi gravada (a transação terminou); agora avisa quem enviou.
      if (r.recusado) throw r.recusado;
      return (await lerArquivos(db, a.unidadeId, id))[0]!;
    });
  });
}

/** Desiste do envio aberto: fica abandonado e os bytes saem. */
export async function desistirDoEnvioDaMidia(db: Banco, ator: Ator | null, idDoEnvio: unknown, dados: unknown = {}): Promise<{ id: number; desistiu: true }> {
  const a = await exigirEditor(db, ator);
  const id = idDoArquivo(idDoEnvio);
  validar(esquemaVazio, dados);
  return db.transaction().execute(async (trx) => {
    await envioDe(trx, a, id, true);
    await abandonar(trx, id, "desistiu");
    await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: ALVO, alvoId: id, detalhes: { operacao: "desistir_do_envio" }, ip: a.ip });
    return { id, desistiu: true as const };
  });
}

// ---------------------------------------------------------------- mudar e tirar

/** Trava o arquivo pronto da unidade de quem age. */
async function travarPronto(trx: Banco, a: Editor, id: number) {
  const r = (
    await sql<{ id: number; nome: string; situacao: string; valido_de: string | null; valido_ate: string | null }>`
      SELECT id, nome, situacao, to_char(valido_de, 'YYYY-MM-DD') AS valido_de, to_char(valido_ate, 'YYYY-MM-DD') AS valido_ate
      FROM midia_arquivo WHERE id = ${id} AND unidade_id = ${a.unidadeId} AND situacao IN ('pronto', 'inativo') FOR UPDATE`.execute(trx)
  ).rows[0];
  if (!r) throw new ErroDeRegra("nao_encontrado", "Arquivo não encontrado.");
  if (r.situacao !== "pronto") throw new ErroDeRegra("conflito", "Este arquivo já foi tirado da biblioteca.");
  return r;
}

/** Muda o nome e a validade do arquivo pronto (com o antes e o depois na auditoria). */
export async function alterarArquivoDaMidia(db: Banco, ator: Ator | null, alvo: unknown, dados: unknown): Promise<ArquivoDaMidia> {
  const a = await exigirEditor(db, ator);
  const id = idDoArquivo(alvo);
  const d = validar(esquemaAlterar, dados);
  await traduzir(() =>
    db.transaction().execute(async (trx) => {
      const antes = await travarPronto(trx, a, id);
      if (antes.nome === d.nome && antes.valido_de === d.validoDe && antes.valido_ate === d.validoAte) return;
      if (antes.valido_ate !== d.validoAte || antes.valido_de !== d.validoDe) await conferirValidade(trx, a.unidadeId, d.validoDe, d.validoAte);
      await sql`UPDATE midia_arquivo SET nome = ${d.nome}, valido_de = ${d.validoDe}::date, valido_ate = ${d.validoAte}::date WHERE id = ${id}`.execute(trx);
      await auditar(trx, {
        usuarioId: a.usuarioId,
        acao: ACAO,
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: id,
        detalhes: { operacao: "alterar", antes: { nome: antes.nome, validoDe: antes.valido_de, validoAte: antes.valido_ate }, depois: d },
        ip: a.ip,
      });
    }),
  );
  return (await lerArquivos(db, a.unidadeId, id))[0]!;
}

/** Tira o arquivo da biblioteca: fica inativo (nada se apaga; RC-17). */
export async function tirarArquivoDaMidia(db: Banco, ator: Ator | null, alvo: unknown, dados: unknown = {}): Promise<ArquivoDaMidia> {
  const a = await exigirEditor(db, ator);
  const id = idDoArquivo(alvo);
  validar(esquemaVazio, dados);
  await db.transaction().execute(async (trx) => {
    const antes = await travarPronto(trx, a, id);
    await sql`UPDATE midia_arquivo SET situacao = 'inativo', inativado_por = ${a.usuarioId} WHERE id = ${id}`.execute(trx);
    await auditar(trx, { usuarioId: a.usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: ALVO, alvoId: id, detalhes: { operacao: "tirar", nome: antes.nome }, ip: a.ip });
  });
  return (await lerArquivos(db, a.unidadeId, id))[0]!;
}

// ---------------------------------------------------------------- ler

type Linha = {
  id: number;
  tipo: TipoDaMidia;
  nome: string;
  situacao: SituacaoDaMidia;
  bytes: string;
  sha256: string;
  largura: number | null;
  altura: number | null;
  orientacao: "deitada" | "em_pe" | null;
  duracao_ms: number | null;
  codificacao: string | null;
  tem_audio: boolean | null;
  valido_de: string | null;
  valido_ate: string | null;
  vencido: boolean;
  tem_miniatura: boolean;
  criado_em: Date;
  criado_por: string;
  uso_autorizado_por: string;
  uso_autorizado_em: Date;
  pronto_em: Date | null;
  inativado_em: Date | null;
  inativado_por: string | null;
  envio_expira_em: Date;
  recebidos: string | null;
};

/** Os arquivos da unidade (pronto, inativo e os envios abertos que ainda valem), ou só um. Nunca os abandonados. */
async function lerArquivos(db: Banco, unidadeId: number, so?: number): Promise<ArquivoDaMidia[]> {
  const linhas = (
    await sql<Linha>`
      SELECT m.id, m.tipo, m.nome, m.situacao, m.bytes, m.sha256, m.largura, m.altura, m.orientacao, m.duracao_ms, m.codificacao, m.tem_audio,
        to_char(m.valido_de, 'YYYY-MM-DD') AS valido_de, to_char(m.valido_ate, 'YYYY-MM-DD') AS valido_ate,
        coalesce(m.valido_ate < (now() AT TIME ZONE un.fuso_horario)::date, false) AS vencido,
        m.miniatura IS NOT NULL AS tem_miniatura, m.criado_em, uc.nome AS criado_por, ua.nome AS uso_autorizado_por, m.uso_autorizado_em,
        m.pronto_em, m.inativado_em, ui.nome AS inativado_por, m.envio_expira_em,
        CASE WHEN m.situacao = 'enviando' THEN (SELECT count(*) FROM midia_pedaco p WHERE p.arquivo_id = m.id) END AS recebidos
      FROM midia_arquivo m
      JOIN unidade un ON un.id = m.unidade_id
      JOIN usuario uc ON uc.id = m.criado_por
      JOIN usuario ua ON ua.id = m.uso_autorizado_por
      LEFT JOIN usuario ui ON ui.id = m.inativado_por
      WHERE m.unidade_id = ${unidadeId}
        AND (m.situacao IN ('pronto', 'inativo') OR (m.situacao = 'enviando' AND m.envio_expira_em >= clock_timestamp()))
        ${so === undefined ? sql`` : sql`AND m.id = ${so}`}
      ORDER BY CASE m.situacao WHEN 'enviando' THEN 0 WHEN 'pronto' THEN 1 ELSE 2 END, lower(m.nome), m.id`.execute(db)
  ).rows;
  return linhas.map((l) => ({
    id: l.id,
    tipo: l.tipo,
    nome: l.nome,
    situacao: l.situacao,
    bytes: Number(l.bytes),
    impressao: l.sha256.slice(0, 12),
    largura: l.largura,
    altura: l.altura,
    orientacao: l.orientacao,
    duracaoMs: l.duracao_ms,
    codificacao: l.codificacao,
    testadaNaTv: l.tipo === "video" && l.codificacao ? CODIFICACOES_TESTADAS_NA_TV.includes(l.codificacao) : null,
    temAudio: l.tem_audio,
    validoDe: l.valido_de,
    validoAte: l.valido_ate,
    vencido: l.vencido,
    temMiniatura: l.tem_miniatura,
    criadoEm: iso(l.criado_em),
    criadoPor: l.criado_por,
    usoAutorizadoPor: l.uso_autorizado_por,
    usoAutorizadoEm: iso(l.uso_autorizado_em),
    prontoEm: l.pronto_em ? iso(l.pronto_em) : null,
    inativadoEm: l.inativado_em ? iso(l.inativado_em) : null,
    inativadoPor: l.inativado_por,
    envio: l.situacao === "enviando" ? { pedacos: pedacosDe(Number(l.bytes)), recebidos: Number(l.recebidos ?? 0), expiraEm: iso(l.envio_expira_em) } : null,
  }));
}

/** A biblioteca da unidade de quem está logado, com quanto já está guardado (de todas as unidades) e o teto. */
export async function listarMidia(db: Banco, ator: Ator | null): Promise<BibliotecaDaMidia> {
  const a = await exigirEditor(db, ator);
  const arquivos = await lerArquivos(db, a.unidadeId);
  const guardado = (await sql<{ n: string }>`SELECT coalesce(sum(bytes), 0) AS n FROM midia_arquivo WHERE situacao <> 'abandonado'`.execute(db)).rows[0]!.n;
  return { arquivos, guardadoBytes: Number(guardado), tetoBytes: MIDIA_TETO_TOTAL_BYTES };
}

/** A miniatura de um arquivo da unidade (para a lista). */
export async function miniaturaDaMidia(db: Banco, ator: Ator | null, alvo: unknown): Promise<{ conteudo: Buffer; tipo: "image/webp"; sha256: string }> {
  const a = await exigirEditor(db, ator);
  const id = idDoArquivo(alvo);
  const r = (
    await sql<{ miniatura: Buffer | null }>`SELECT miniatura FROM midia_arquivo WHERE id = ${id} AND unidade_id = ${a.unidadeId} AND situacao IN ('pronto', 'inativo')`.execute(db)
  ).rows[0];
  if (!r?.miniatura) throw new ErroDeRegra("nao_encontrado", "Miniatura não encontrada.");
  return { conteudo: r.miniatura, tipo: "image/webp", sha256: resumo(r.miniatura) };
}

export type ArquivoParaVer = {
  tipo: "video/mp4" | "image/webp";
  bytes: number;
  sha256: string;
  pedacos: number;
  /** Um pedaço por vez, na ordem (a rota manda aos poucos, sem montar os 50 MB). */
  pedaco: (ordem: number) => Promise<Buffer>;
};

/** O arquivo inteiro (pronto ou inativo) da unidade, para a pessoa ver na gestão, um pedaço por vez. */
export async function arquivoDaMidia(db: Banco, ator: Ator | null, alvo: unknown): Promise<ArquivoParaVer> {
  const a = await exigirEditor(db, ator);
  const id = idDoArquivo(alvo);
  const r = (
    await sql<{ tipo: TipoDaMidia; bytes: string; sha256: string }>`
      SELECT tipo, bytes, sha256 FROM midia_arquivo WHERE id = ${id} AND unidade_id = ${a.unidadeId} AND situacao IN ('pronto', 'inativo')`.execute(db)
  ).rows[0];
  if (!r) throw new ErroDeRegra("nao_encontrado", "Arquivo não encontrado.");
  const bytes = Number(r.bytes);
  return {
    tipo: r.tipo === "video" ? "video/mp4" : "image/webp",
    bytes,
    sha256: r.sha256,
    pedacos: pedacosDe(bytes),
    pedaco: async (ordem) => {
      // O arquivo pronto nunca perde pedaço (o banco só apaga de envio abandonado).
      const p = (await sql<{ conteudo: Buffer }>`SELECT conteudo FROM midia_pedaco WHERE arquivo_id = ${id} AND ordem = ${ordem}`.execute(db)).rows[0];
      if (!p) throw new ErroDeRegra("nao_encontrado", "Arquivo não encontrado.");
      return p.conteudo;
    },
  };
}
