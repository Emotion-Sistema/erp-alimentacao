/**
 * Convênio de almoço para empresas (E21 parte 4; sugestão S9; decisão 0047; migração 0064).
 *
 * Cadastro (sócios e administrador, `convenios.gerenciar`; hipótese da 0047):
 * - Um convênio por empresa, com as 6 escolhas do acordo (`RegrasDoConvenio`). Cada mudança grava uma VERSÃO nova (com
 *   motivo); a que vale é a última. O pedido guarda a versão que valeu: mudar depois não muda pedido antigo.
 * - A lista de pessoas da empresa: nome e, conforme o modo, CPF ou código. CPF e código ficam só como resumo (sha-256 com o
 *   sal do convênio) e os 2 últimos caracteres: depois de gravado, ninguém lê o documento inteiro (LGPD). Ver a lista fica na
 *   auditoria. Cada mudança de uma pessoa é uma versão nova; quem sai da lista fica registrado (nada se apaga).
 *
 * No caixa (`caixa.operar`): o caixa escolhe "Convênio", a pessoa é identificada pelo modo do convênio e o SERVIDOR confere
 * vigência, dia, horário, canal, categorias e limite, calcula o desconto em centavos sobre os itens que valem e aplica "vale
 * o maior" junto com os outros descontos (sem acumular; o pedido guarda qual venceu e por quê). Identificação errada é
 * recusada e registrada (sem o que foi digitado), com limite de tentativas. O limite por pessoa é conferido com uma trava por
 * pessoa: duas compras ao mesmo tempo, em caixas diferentes, não passam do limite.
 *
 * O pagamento na "fatura da empresa" fica em `caixa-conta.ts` (receberPagamento); a fatura mensal, em
 * `convenios-fatura.ts`.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { reais, type ContaNoCaixa } from "./caixa-comum";
import { calcularConta, semPagamentoNaFatura, travar } from "./caixa-conta";
import {
  CANAIS_DO_CONVENIO,
  IDENTIFICACOES,
  LIMITES_DO_CONVENIO,
  NOME_DA_IDENTIFICACAO,
  QUEM_PAGA,
  canalDoPedido,
  cnpjValido,
  cpfValido,
  descontoDoConvenio,
  foraDaRegra,
  normalizarCodigo,
  normalizarNome,
  resumoDasRegras,
  situacaoDoConvenio,
  somenteDigitos,
  textoDoDesconto,
  textoDoLimite,
  type CanalDoConvenio,
  type ConvenioNaLista,
  type ConvenioNoCaixa,
  type DetalheDoConvenio,
  type IdentificacaoDoConvenio,
  type PessoaDoConvenio,
  type QuemPaga,
  type RegrasDoConvenio,
  type VersaoDoConvenio,
} from "./convenios-comum";
import { ErroDeRegra } from "./erros";
import { exigir, type Ator } from "./sessao";

export * from "./convenios-comum";

const MAIOR_ID = 2_147_483_647;
/** Identificações erradas seguidas do mesmo caixa, em 10 minutos, antes de bloquear (protege a lista de tentativa e erro). */
export const TENTATIVAS_DE_IDENTIFICACAO = 5;

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}
const semControle = (v: string) => !/\p{Cc}/u.test(v);
const id = (rotulo: string) => z.number({ error: `${rotulo} inválido.` }).int(`${rotulo} inválido.`).positive(`${rotulo} inválido.`).max(MAIOR_ID, `${rotulo} inválido.`);
const chave = z.string({ error: "Chave inválida." }).min(8, "Chave inválida.").max(100, "Chave inválida.").regex(/^[\x20-\x7e]+$/, "Chave inválida.");
const hora = z.string({ error: "Horário inválido." }).regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/, "Horário no formato 11:30.");
const textoOpcional = (max: number, rotulo: string) =>
  z
    .string()
    .trim()
    .max(max, `${rotulo}: no máximo ${max} letras.`)
    .refine(semControle, `${rotulo} com caractere inválido.`)
    .nullable()
    .transform((v) => (v ? v : null));

const esquemaRegras = z
  .object({
    empresa: z
      .string({ error: "Digite o nome da empresa." })
      .trim()
      .min(2, "Digite o nome da empresa.")
      .max(LIMITES_DO_CONVENIO.empresa, `Nome da empresa: no máximo ${LIMITES_DO_CONVENIO.empresa} letras.`)
      .refine(semControle, "Nome da empresa com caractere inválido."),
    cnpj: z
      .string()
      .nullable()
      .transform((v) => (v ? somenteDigitos(v) : null))
      .refine((v) => v === null || v === "" || cnpjValido(v), "CNPJ inválido: confira os 14 números.")
      .transform((v) => (v ? v : null)),
    contato: textoOpcional(LIMITES_DO_CONVENIO.contato, "Contato"),
    ativo: z.boolean({ error: "Diga se o convênio está ativo." }),
    vigenciaInicio: z.iso.date({ error: "Data de início inválida." }).refine((v) => v >= "2020-01-01", "Data de início inválida."),
    vigenciaFim: z.iso.date({ error: "Data do fim inválida." }).nullable(),
    desconto: z.discriminatedUnion(
      "tipo",
      [
        z.object({ tipo: z.literal("porcento"), porcento: z.number({ error: "Percentual inválido." }).int("Percentual inteiro, de 1 a 100.").min(1, "Percentual de 1 a 100.").max(100, "Percentual de 1 a 100.") }).strict(),
        z
          .object({ tipo: z.literal("valor"), valorCentavos: z.number({ error: "Valor do desconto inválido." }).int("Valor inválido.").min(1, "Digite o valor do desconto.").max(100_000_000, "Valor grande demais.") })
          .strict(),
      ],
      { error: "Escolha o desconto: percentual ou valor fixo." },
    ),
    categorias: z.array(id("Categoria"), { error: "Categorias inválidas." }).min(1, "Escolha pelo menos uma categoria (ou todos os produtos).").max(200).nullable(),
    dias: z.array(z.number().int().min(0).max(6), { error: "Dias inválidos." }).min(1, "Escolha pelo menos um dia da semana.").max(7),
    horario: z.object({ inicio: hora, fim: hora }).strict().nullable(),
    identificacao: z.enum(IDENTIFICACOES, { error: "Escolha como a pessoa se identifica no caixa." }),
    quemPaga: z.enum(QUEM_PAGA, { error: "Escolha quem paga." }),
    limite: z
      .object({
        periodo: z.enum(["dia", "mes"], { error: "Limite: por dia ou por mês." }),
        tipo: z.enum(["valor", "quantidade"], { error: "Limite: em valor ou em quantidade." }),
        valor: z.number({ error: "Limite inválido." }).int("Limite inválido.").min(1, "Digite o limite.").max(100_000_000, "Limite grande demais."),
      })
      .strict()
      .nullable(),
    canais: z.array(z.enum(CANAIS_DO_CONVENIO), { error: "Canais inválidos." }).min(1, "Escolha pelo menos um canal.").max(4),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.vigenciaFim !== null && r.vigenciaFim < r.vigenciaInicio) ctx.addIssue({ code: "custom", message: "O fim da vigência vem depois do início." });
    if (new Set(r.dias).size !== r.dias.length) ctx.addIssue({ code: "custom", message: "Dia repetido." });
    if (new Set(r.canais).size !== r.canais.length) ctx.addIssue({ code: "custom", message: "Canal repetido." });
    if (r.categorias && new Set(r.categorias).size !== r.categorias.length) ctx.addIssue({ code: "custom", message: "Categoria repetida." });
    if (r.horario && !(r.horario.inicio < r.horario.fim)) ctx.addIssue({ code: "custom", message: "O horário termina depois de começar." });
  });

const motivo = z
  .string({ error: "Escreva o motivo da mudança." })
  .trim()
  .min(3, "Motivo: escreva pelo menos 3 letras.")
  .max(200, "Motivo: no máximo 200 letras.")
  .refine(semControle, "Motivo com caractere inválido.");

// ---------------------------------------------------------------- leitura

type LinhaDaVersao = {
  id: number;
  convenio_id: number;
  versao: number;
  empresa: string;
  cnpj: string | null;
  contato: string | null;
  ativo: boolean;
  vigencia_inicio: string;
  vigencia_fim: string | null;
  desconto_tipo: "porcento" | "valor";
  desconto_porcento: number | null;
  desconto_valor_centavos: number | null;
  categorias: number[] | null;
  dias: number[];
  hora_inicio: string | null;
  hora_fim: string | null;
  identificacao: IdentificacaoDoConvenio;
  quem_paga: QuemPaga;
  limite_periodo: "dia" | "mes" | null;
  limite_tipo: "valor" | "quantidade" | null;
  limite_valor: number | null;
  canais: CanalDoConvenio[];
  motivo: string | null;
  por: string;
  em: Date;
};

const colunasDaVersao = sql`v.id, v.convenio_id, v.versao, v.empresa, v.cnpj, v.contato, v.ativo,
  to_char(v.vigencia_inicio, 'YYYY-MM-DD') AS vigencia_inicio, to_char(v.vigencia_fim, 'YYYY-MM-DD') AS vigencia_fim,
  v.desconto_tipo, v.desconto_porcento, v.desconto_valor_centavos, v.categorias, v.dias::int[] AS dias,
  to_char(v.hora_inicio, 'HH24:MI') AS hora_inicio, to_char(v.hora_fim, 'HH24:MI') AS hora_fim,
  v.identificacao, v.quem_paga, v.limite_periodo, v.limite_tipo, v.limite_valor, v.canais, v.motivo, u.nome AS por, v.em`;

/** A hora "24:00" volta do banco como "24:00" (to_char). */
export function regrasDaVersao(v: LinhaDaVersao): RegrasDoConvenio {
  return {
    empresa: v.empresa,
    cnpj: v.cnpj,
    contato: v.contato,
    ativo: v.ativo,
    vigenciaInicio: v.vigencia_inicio,
    vigenciaFim: v.vigencia_fim,
    desconto: v.desconto_tipo === "porcento" ? { tipo: "porcento", porcento: v.desconto_porcento! } : { tipo: "valor", valorCentavos: v.desconto_valor_centavos! },
    categorias: v.categorias,
    dias: [...v.dias].sort((a, b) => a - b),
    horario: v.hora_inicio && v.hora_fim ? { inicio: v.hora_inicio, fim: v.hora_fim } : null,
    identificacao: v.identificacao,
    quemPaga: v.quem_paga,
    limite: v.limite_periodo && v.limite_tipo && v.limite_valor ? { periodo: v.limite_periodo, tipo: v.limite_tipo, valor: v.limite_valor } : null,
    canais: CANAIS_DO_CONVENIO.filter((c) => v.canais.includes(c)),
  };
}

/** As versões atuais (a última de cada convênio) da unidade, ou só a de um convênio. */
async function versoesAtuais(db: Banco, unidadeId: number, convenioId?: number): Promise<LinhaDaVersao[]> {
  return (
    await sql<LinhaDaVersao>`
      SELECT ${colunasDaVersao}
      FROM convenio c
      JOIN LATERAL (SELECT * FROM convenio_versao x WHERE x.convenio_id = c.id ORDER BY x.versao DESC LIMIT 1) v ON true
      JOIN usuario u ON u.id = v.por
      WHERE c.unidade_id = ${unidadeId} ${convenioId ? sql`AND c.id = ${convenioId}` : sql``}
      ORDER BY v.empresa, c.id`.execute(db)
  ).rows;
}

/** Dia, dia da semana e hora de agora na loja (fuso da unidade). */
export async function agoraNaLoja(db: Banco, unidadeId: number): Promise<{ data: string; diaDaSemana: number; hora: string; mes: string }> {
  const r = (
    await sql<{ data: string; dow: number; hora: string; mes: string }>`
      SELECT to_char(clock_timestamp() AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD') AS data,
        extract(dow FROM clock_timestamp() AT TIME ZONE u.fuso_horario)::int AS dow,
        to_char(clock_timestamp() AT TIME ZONE u.fuso_horario, 'HH24:MI') AS hora,
        to_char(clock_timestamp() AT TIME ZONE u.fuso_horario, 'YYYY-MM') AS mes
      FROM unidade u WHERE u.id = ${unidadeId}`.execute(db)
  ).rows[0]!;
  return { data: r.data, diaDaSemana: r.dow, hora: r.hora, mes: r.mes };
}

async function nomesDasCategorias(db: Banco, ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const r = await sql<{ id: number; nome: string }>`SELECT id, nome FROM categoria WHERE id = ANY(${ids}::int[])`.execute(db);
  return new Map(r.rows.map((x) => [x.id, x.nome]));
}

async function naLista(db: Banco, versoes: LinhaDaVersao[], hoje: string): Promise<ConvenioNaLista[]> {
  const nomes = await nomesDasCategorias(db, [...new Set(versoes.flatMap((v) => v.categorias ?? []))]);
  const ids = versoes.map((v) => v.convenio_id);
  const pessoas = ids.length
    ? (
        await sql<{ convenio_id: number; n: number }>`
          SELECT p.convenio_id, count(*)::int AS n FROM convenio_pessoa p
          JOIN LATERAL (SELECT ativa FROM convenio_pessoa_versao x WHERE x.pessoa_id = p.id ORDER BY x.id DESC LIMIT 1) a ON a.ativa
          WHERE p.convenio_id = ANY(${ids}::int[]) GROUP BY p.convenio_id`.execute(db)
      ).rows
    : [];
  return versoes.map((v) => {
    const regras = regrasDaVersao(v);
    return {
      ...regras,
      id: v.convenio_id,
      versao: v.versao,
      situacao: situacaoDoConvenio(regras, hoje),
      pessoasAtivas: pessoas.find((p) => p.convenio_id === v.convenio_id)?.n ?? 0,
      atualizadoEm: v.em.toISOString(),
      atualizadoPor: v.por,
      nomesDasCategorias: (regras.categorias ?? []).map((c) => nomes.get(c) ?? `Categoria ${c}`),
    };
  });
}

async function daUnidade(db: Banco, ator: Ator | null, acao: "convenios.gerenciar" | "caixa.operar") {
  const quem = await exigir(db, ator, acao, { tipo: "convenio" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** Os convênios da loja, com a situação de hoje (cadastro). */
export async function listarConvenios(db: Banco, ator: Ator | null): Promise<ConvenioNaLista[]> {
  const quem = await daUnidade(db, ator, "convenios.gerenciar");
  return naLista(db, await versoesAtuais(db, quem.unidadeId), (await agoraNaLoja(db, quem.unidadeId)).data);
}

type LinhaDaPessoa = { id: number; nome: string; nome_busca: string; cpf_resumo: string | null; cpf_final: string | null; codigo_resumo: string | null; codigo_final: string | null; ativa: boolean; desde: Date };

async function pessoasAtuais(db: Banco, convenioId: number): Promise<LinhaDaPessoa[]> {
  return (
    await sql<LinhaDaPessoa>`
      SELECT p.id, a.nome, a.nome_busca, a.cpf_resumo, a.cpf_final, a.codigo_resumo, a.codigo_final, a.ativa, p.em AS desde
      FROM convenio_pessoa p
      JOIN LATERAL (SELECT * FROM convenio_pessoa_versao x WHERE x.pessoa_id = p.id ORDER BY x.id DESC LIMIT 1) a ON true
      WHERE p.convenio_id = ${convenioId}
      ORDER BY a.ativa DESC, a.nome_busca, p.id`.execute(db)
  ).rows;
}

const paraTela = (p: LinhaDaPessoa): PessoaDoConvenio => ({ id: p.id, nome: p.nome, cpfFinal: p.cpf_final, codigoFinal: p.codigo_final, ativa: p.ativa, desde: p.desde.toISOString() });

async function montarDetalhe(db: Banco, unidadeId: number, convenioId: number): Promise<DetalheDoConvenio> {
  const atual = await versoesAtuais(db, unidadeId, convenioId);
  if (atual.length === 0) throw new ErroDeRegra("nao_encontrado", "Convênio não encontrado.");
  const [item] = await naLista(db, atual, (await agoraNaLoja(db, unidadeId)).data);
  const todas = (
    await sql<LinhaDaVersao>`SELECT ${colunasDaVersao} FROM convenio_versao v JOIN usuario u ON u.id = v.por WHERE v.convenio_id = ${convenioId} ORDER BY v.versao DESC`.execute(db)
  ).rows;
  const nomes = await nomesDasCategorias(db, [...new Set(todas.flatMap((v) => v.categorias ?? []))]);
  const historico: VersaoDoConvenio[] = todas.map((v) => {
    const r = regrasDaVersao(v);
    return { versao: v.versao, em: v.em.toISOString(), por: v.por, motivo: v.motivo, resumo: resumoDasRegras(r, (r.categorias ?? []).map((c) => nomes.get(c) ?? String(c))) };
  });
  return { ...item!, pessoas: (await pessoasAtuais(db, convenioId)).map(paraTela), historico };
}

/** Um convênio com a lista de pessoas e o histórico. Ver a lista de pessoas fica na auditoria (LGPD). */
export async function verConvenio(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDoConvenio> {
  const quem = await daUnidade(db, ator, "convenios.gerenciar");
  const d = validar(z.object({ id: id("Convênio") }).strict(), dados);
  const detalhe = await montarDetalhe(db, quem.unidadeId, d.id);
  await auditar(db, { usuarioId: quem.usuarioId, acao: "convenios.gerenciar", resultado: "permitido", alvoTipo: "convenio", alvoId: d.id, detalhes: { operacao: "ver_pessoas_convenio", pessoas: detalhe.pessoas.length }, ip: quem.ip });
  return detalhe;
}

// ---------------------------------------------------------------- cadastro

const mesmasRegras = (a: RegrasDoConvenio, b: RegrasDoConvenio) => JSON.stringify(a) === JSON.stringify(b);

function normalizarRegras(r: z.infer<typeof esquemaRegras>): RegrasDoConvenio {
  return {
    ...r,
    dias: [...r.dias].sort((a, b) => a - b),
    categorias: r.categorias ? [...r.categorias].sort((a, b) => a - b) : null,
    canais: CANAIS_DO_CONVENIO.filter((c) => r.canais.includes(c)),
  };
}

/**
 * Cria o convênio (versão 1) ou grava uma versão nova com o motivo. Sem mudança, não grava nada. A versão vale a partir de
 * agora: os pedidos que já usaram o convênio guardam a versão deles.
 */
export async function salvarConvenio(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDoConvenio> {
  const quem = await daUnidade(db, ator, "convenios.gerenciar");
  const d = validar(z.object({ id: id("Convênio").optional(), regras: esquemaRegras, motivo: motivo.optional() }).strict(), dados);
  const regras = normalizarRegras(d.regras);
  if (regras.categorias) {
    const achadas = await nomesDasCategorias(db, regras.categorias);
    if (achadas.size !== regras.categorias.length) throw new ErroDeRegra("dados_invalidos", "Categoria não encontrada.");
  }
  const convenioId = await db.transaction().execute(async (trx) => {
    if (!d.id) {
      const c = (await sql<{ id: number }>`INSERT INTO convenio (unidade_id, sal, por) VALUES (${quem.unidadeId}, ${randomBytes(16).toString("hex")}, ${quem.usuarioId}) RETURNING id`.execute(trx)).rows[0]!;
      await inserirVersao(trx, c.id, 1, regras, null, quem.usuarioId);
      await auditar(trx, { usuarioId: quem.usuarioId, acao: "convenios.gerenciar", resultado: "permitido", alvoTipo: "convenio", alvoId: c.id, detalhes: { operacao: "criar_convenio", versao: 1, regras: resumoDasRegras(regras) }, ip: quem.ip });
      return c.id;
    }
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio:${d.id}`}))`.execute(trx);
    const atual = (await versoesAtuais(trx, quem.unidadeId, d.id))[0];
    if (!atual) throw new ErroDeRegra("nao_encontrado", "Convênio não encontrado.");
    const antes = regrasDaVersao(atual);
    if (mesmasRegras(antes, regras)) return d.id;
    if (!d.motivo) throw new ErroDeRegra("dados_invalidos", "Escreva o motivo da mudança (fica no histórico do convênio).");
    await inserirVersao(trx, d.id, atual.versao + 1, regras, d.motivo, quem.usuarioId);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "convenios.gerenciar",
      resultado: "permitido",
      alvoTipo: "convenio",
      alvoId: d.id,
      detalhes: { operacao: "mudar_convenio", versao: atual.versao + 1, motivo: d.motivo, antes: resumoDasRegras(antes), depois: resumoDasRegras(regras) },
      ip: quem.ip,
    });
    return d.id;
  });
  return montarDetalhe(db, quem.unidadeId, convenioId);
}

async function inserirVersao(trx: Banco, convenioId: number, versao: number, r: RegrasDoConvenio, motivoDaMudanca: string | null, por: number) {
  await sql`
    INSERT INTO convenio_versao (convenio_id, versao, empresa, cnpj, contato, ativo, vigencia_inicio, vigencia_fim, desconto_tipo, desconto_porcento,
      desconto_valor_centavos, categorias, dias, hora_inicio, hora_fim, identificacao, quem_paga, limite_periodo, limite_tipo, limite_valor, canais, motivo, por)
    VALUES (${convenioId}, ${versao}, ${r.empresa}, ${r.cnpj}, ${r.contato}, ${r.ativo}, ${r.vigenciaInicio}::date, ${r.vigenciaFim}::date, ${r.desconto.tipo},
      ${r.desconto.tipo === "porcento" ? r.desconto.porcento : null}, ${r.desconto.tipo === "valor" ? r.desconto.valorCentavos : null},
      ${r.categorias}::int[], ${r.dias}::smallint[], ${r.horario?.inicio ?? null}::time, ${r.horario?.fim ?? null}::time, ${r.identificacao}, ${r.quemPaga},
      ${r.limite?.periodo ?? null}, ${r.limite?.tipo ?? null}, ${r.limite?.valor ?? null}, ${r.canais}::text[], ${motivoDaMudanca}, ${por})`.execute(trx);
}

// ---------------------------------------------------------------- pessoas

const resumo = (sal: string, valor: string) => createHash("sha256").update(`${sal}:${valor}`).digest("hex");

const nomeDaPessoa = z
  .string({ error: "Digite o nome da pessoa." })
  .trim()
  .min(3, "Nome: pelo menos 3 letras.")
  .max(LIMITES_DO_CONVENIO.nome, `Nome: no máximo ${LIMITES_DO_CONVENIO.nome} letras.`)
  .refine(semControle, "Nome com caractere inválido.")
  .refine((v) => normalizarNome(v).length >= 3, "Nome: pelo menos 3 letras.");
/** undefined = manter o que está; null ou "" = sem; texto = novo. */
const documento = z.string().max(40, "Documento grande demais.").nullable().optional();

type DocumentoNovo = { resumo: string; final: string } | null | undefined;

function lerCpf(sal: string, v: string | null | undefined): DocumentoNovo {
  if (v === undefined) return undefined;
  if (v === null || v.trim() === "") return null;
  const dig = somenteDigitos(v);
  if (!cpfValido(dig)) throw new ErroDeRegra("dados_invalidos", "CPF inválido: confira os 11 números.");
  return { resumo: resumo(sal, `cpf:${dig}`), final: dig.slice(-2) };
}

function lerCodigo(sal: string, v: string | null | undefined): DocumentoNovo {
  if (v === undefined) return undefined;
  if (v === null || v.trim() === "") return null;
  const c = normalizarCodigo(v);
  if (c.length < 3 || c.length > LIMITES_DO_CONVENIO.codigo) throw new ErroDeRegra("dados_invalidos", `Código ou crachá: de 3 a ${LIMITES_DO_CONVENIO.codigo} letras ou números.`);
  return { resumo: resumo(sal, `codigo:${c}`), final: c.slice(-2) };
}

const esquemaPessoa = z.object({ convenioId: id("Convênio"), pessoaId: id("Pessoa").optional(), nome: nomeDaPessoa, cpf: documento, codigo: documento, ativa: z.boolean().default(true) }).strict();

type NovaVersaoDaPessoa = { nome: string; nomeBusca: string; cpf: { resumo: string; final: string } | null; codigo: { resumo: string; final: string } | null; ativa: boolean };

/** Confere que ninguém ATIVO da lista (fora a própria pessoa) tem o mesmo nome, CPF ou código. */
function conferirRepetida(todas: LinhaDaPessoa[], pessoaId: number | null, n: NovaVersaoDaPessoa, rotulo = "") {
  if (!n.ativa) return;
  for (const o of todas) {
    if (!o.ativa || o.id === pessoaId) continue;
    if (o.nome_busca === n.nomeBusca) throw new ErroDeRegra("conflito", `${rotulo}Já há ${o.nome} na lista. Para duas pessoas com o mesmo nome, acrescente o sobrenome.`);
    if (n.cpf && o.cpf_resumo === n.cpf.resumo) throw new ErroDeRegra("conflito", `${rotulo}Este CPF já está na lista (${o.nome}).`);
    if (n.codigo && o.codigo_resumo === n.codigo.resumo) throw new ErroDeRegra("conflito", `${rotulo}Este código já está na lista (${o.nome}).`);
  }
}

async function gravarVersaoDaPessoa(trx: Banco, pessoaId: number, n: NovaVersaoDaPessoa, por: number) {
  await sql`INSERT INTO convenio_pessoa_versao (pessoa_id, nome, nome_busca, cpf_resumo, cpf_final, codigo_resumo, codigo_final, ativa, por)
    VALUES (${pessoaId}, ${n.nome}, ${n.nomeBusca}, ${n.cpf?.resumo ?? null}, ${n.cpf?.final ?? null}, ${n.codigo?.resumo ?? null}, ${n.codigo?.final ?? null}, ${n.ativa}, ${por})`.execute(trx);
}

async function convenioDaUnidade(db: Banco, unidadeId: number, convenioId: number): Promise<{ sal: string }> {
  const c = (await sql<{ sal: string }>`SELECT sal FROM convenio WHERE id = ${convenioId} AND unidade_id = ${unidadeId}`.execute(db)).rows[0];
  if (!c) throw new ErroDeRegra("nao_encontrado", "Convênio não encontrado.");
  return c;
}

/**
 * Acrescenta uma pessoa à lista ou grava a mudança dela (nome, CPF, código, saída da lista). O documento novo substitui o
 * anterior; sem documento novo, fica o que estava. O documento nunca volta inteiro: só os 2 últimos caracteres.
 */
export async function salvarPessoaDoConvenio(db: Banco, ator: Ator | null, dados: unknown): Promise<PessoaDoConvenio[]> {
  const quem = await daUnidade(db, ator, "convenios.gerenciar");
  const d = validar(esquemaPessoa, dados);
  const { sal } = await convenioDaUnidade(db, quem.unidadeId, d.convenioId);
  const cpf = lerCpf(sal, d.cpf);
  const codigo = lerCodigo(sal, d.codigo);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio:${d.convenioId}`}))`.execute(trx);
    const todas = await pessoasAtuais(trx, d.convenioId);
    const antes = d.pessoaId ? todas.find((p) => p.id === d.pessoaId) : undefined;
    if (d.pessoaId && !antes) throw new ErroDeRegra("nao_encontrado", "Pessoa não encontrada neste convênio.");
    const manter = (r: string | null | undefined, f: string | null | undefined) => (r && f ? { resumo: r, final: f } : null);
    const nova: NovaVersaoDaPessoa = {
      nome: d.nome,
      nomeBusca: normalizarNome(d.nome),
      cpf: cpf === undefined ? manter(antes?.cpf_resumo, antes?.cpf_final) : cpf,
      codigo: codigo === undefined ? manter(antes?.codigo_resumo, antes?.codigo_final) : codigo,
      ativa: d.ativa,
    };
    if (antes && antes.nome === nova.nome && antes.cpf_resumo === (nova.cpf?.resumo ?? null) && antes.codigo_resumo === (nova.codigo?.resumo ?? null) && antes.ativa === nova.ativa) return;
    conferirRepetida(todas, d.pessoaId ?? null, nova);
    const pessoaId = antes ? antes.id : (await sql<{ id: number }>`INSERT INTO convenio_pessoa (convenio_id, por) VALUES (${d.convenioId}, ${quem.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    await gravarVersaoDaPessoa(trx, pessoaId, nova, quem.usuarioId);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "convenios.gerenciar",
      resultado: "permitido",
      alvoTipo: "convenio",
      alvoId: d.convenioId,
      // Sem o documento (nem o resumo): só o que mudou.
      detalhes: {
        operacao: antes ? "mudar_pessoa_convenio" : "acrescentar_pessoa_convenio",
        pessoaId,
        nome: nova.nome,
        ativa: nova.ativa,
        cpfMudou: cpf !== undefined,
        codigoMudou: codigo !== undefined,
      },
      ip: quem.ip,
    });
  });
  return (await pessoasAtuais(db, d.convenioId)).map(paraTela);
}

const esquemaLote = z
  .object({
    convenioId: id("Convênio"),
    pessoas: z
      .array(z.object({ nome: nomeDaPessoa, cpf: documento, codigo: documento }).strict(), { error: "Lista inválida." })
      .min(1, "Cole pelo menos uma pessoa.")
      .max(500, "No máximo 500 pessoas de uma vez."),
  })
  .strict();

/** Acrescenta várias pessoas de uma vez (lista colada). Tudo ou nada: um erro diz a linha e nada é gravado. */
export async function acrescentarPessoasEmLote(db: Banco, ator: Ator | null, dados: unknown): Promise<PessoaDoConvenio[]> {
  const quem = await daUnidade(db, ator, "convenios.gerenciar");
  const d = validar(esquemaLote, dados);
  const { sal } = await convenioDaUnidade(db, quem.unidadeId, d.convenioId);
  const novas: NovaVersaoDaPessoa[] = d.pessoas.map((p, i) => {
    try {
      return { nome: p.nome, nomeBusca: normalizarNome(p.nome), cpf: lerCpf(sal, p.cpf) ?? null, codigo: lerCodigo(sal, p.codigo) ?? null, ativa: true };
    } catch (e) {
      if (e instanceof ErroDeRegra) throw new ErroDeRegra(e.codigo, `Linha ${i + 1}: ${e.message}`);
      throw e;
    }
  });
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio:${d.convenioId}`}))`.execute(trx);
    const todas = await pessoasAtuais(trx, d.convenioId);
    const vistas: LinhaDaPessoa[] = [...todas];
    for (const [i, n] of novas.entries()) {
      conferirRepetida(vistas, null, n, `Linha ${i + 1}: `);
      vistas.push({ id: -1 - i, nome: n.nome, nome_busca: n.nomeBusca, cpf_resumo: n.cpf?.resumo ?? null, cpf_final: null, codigo_resumo: n.codigo?.resumo ?? null, codigo_final: null, ativa: true, desde: new Date() });
    }
    for (const n of novas) {
      const pessoaId = (await sql<{ id: number }>`INSERT INTO convenio_pessoa (convenio_id, por) VALUES (${d.convenioId}, ${quem.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      await gravarVersaoDaPessoa(trx, pessoaId, n, quem.usuarioId);
    }
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "convenios.gerenciar", resultado: "permitido", alvoTipo: "convenio", alvoId: d.convenioId, detalhes: { operacao: "acrescentar_pessoas_convenio", quantas: novas.length }, ip: quem.ip });
  });
  return (await pessoasAtuais(db, d.convenioId)).map(paraTela);
}

// ---------------------------------------------------------------- no caixa

/** Os convênios que o caixa pode escolher agora (vigentes), com o motivo quando hoje ou agora não valem. Sem a lista de pessoas. */
export async function conveniosNoCaixa(db: Banco, ator: Ator | null): Promise<ConvenioNoCaixa[]> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const agora = await agoraNaLoja(db, quem.unidadeId);
  return (await versoesAtuais(db, quem.unidadeId))
    .map((v) => ({ v, r: regrasDaVersao(v) }))
    .filter(({ r }) => situacaoDoConvenio(r, agora.data) === "vigente")
    .map(({ v, r }) => ({
      id: v.convenio_id,
      empresa: r.empresa,
      identificacao: r.identificacao,
      quemPaga: r.quemPaga,
      descontoTexto: textoDoDesconto(r.desconto),
      limiteTexto: textoDoLimite(r.limite),
      foraAgora: foraDaRegra(r, agora, null),
    }));
}

const esquemaAplicar = z
  .object({
    pedidoId: id("Pedido"),
    convenioId: id("Convênio"),
    identificacao: z.union([z.object({ cpf: z.string().max(40) }).strict(), z.object({ codigo: z.string().max(40) }).strict(), z.object({ nome: z.string().max(120) }).strict()], {
      error: "Identificação inválida.",
    }),
    chave,
  })
  .strict();

/** Identificações erradas deste caixa nos últimos 10 minutos (auditoria). */
async function tentativasErradas(db: Banco, usuarioId: number): Promise<number> {
  const r = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM auditoria
    WHERE usuario_id = ${usuarioId} AND acao = 'caixa.operar' AND resultado = 'recusado' AND alvo_tipo = 'convenio'
      AND detalhes ->> 'operacao' = 'identificar_convenio' AND ocorrido_em > clock_timestamp() - interval '10 minutes'`.execute(db);
  return r.rows[0]!.n;
}

/** Usado no período (dia ou mês da loja) pela pessoa, sem contar este pedido: compras e valor no convênio. */
async function usadoNoPeriodo(trx: Banco, pessoaId: number, periodo: "dia" | "mes", hoje: string, pedidoId: number): Promise<{ compras: number; centavos: number }> {
  const ini = periodo === "dia" ? hoje : `${hoje.slice(0, 7)}-01`;
  const r = await sql<{ compras: number; centavos: string }>`
    WITH ult AS (
      SELECT DISTINCT ON (d.pedido_id) d.pedido_id, d.tipo, d.convenio_pessoa_id, d.convenio_valor_centavos, d.convenio_dia
      FROM pedido_desconto d
      WHERE d.pedido_id IN (SELECT x.pedido_id FROM pedido_desconto x WHERE x.convenio_pessoa_id = ${pessoaId}
                             AND x.convenio_dia BETWEEN ${ini}::date AND ${hoje}::date)
      ORDER BY d.pedido_id, d.id DESC
    )
    SELECT count(*)::int AS compras, coalesce(sum(u.convenio_valor_centavos), 0)::text AS centavos FROM ult u
    WHERE u.tipo = 'convenio' AND u.convenio_pessoa_id = ${pessoaId} AND u.convenio_dia BETWEEN ${ini}::date AND ${hoje}::date
      AND u.pedido_id <> ${pedidoId}
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = u.pedido_id AND f.situacao = 'cancelado')`.execute(trx);
  return { compras: r.rows[0]!.compras, centavos: Number(r.rows[0]!.centavos) };
}

/**
 * O caixa aplica o convênio na conta: a pessoa se identifica (CPF, código ou nome na lista, conforme o convênio) e o servidor
 * confere tudo e calcula. Não acumula com outro desconto: vale o maior (o pedido guarda qual venceu e por quê).
 */
export async function aplicarConvenio(db: Banco, ator: Ator | null, dados: unknown): Promise<ContaNoCaixa> {
  const quem = await daUnidade(db, ator, "caixa.operar");
  const d = validar(esquemaAplicar, dados);
  const repetido = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_desconto WHERE chave = ${d.chave}`.execute(db)).rows[0];
  if (repetido) {
    if (repetido.por !== quem.usuarioId || repetido.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
    return calcularConta(db, d.pedidoId);
  }
  const p0 = (await sql<{ unidade_id: number; canal: string; tipo: string }>`SELECT unidade_id, canal, tipo FROM pedido WHERE id = ${d.pedidoId}`.execute(db)).rows[0];
  if (!p0 || p0.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const versao = (await versoesAtuais(db, quem.unidadeId, d.convenioId))[0];
  if (!versao) throw new ErroDeRegra("nao_encontrado", "Convênio não encontrado.");
  const regras = regrasDaVersao(versao);
  // Delivery: o ponto de encaixe é foraDaRegra com o canal "delivery" (E26, loja online). Hoje o caixa não aplica.
  if (p0.canal === "delivery") throw new ErroDeRegra("conflito", "O convênio no delivery funciona quando a loja online existir (E26).");
  const agora = await agoraNaLoja(db, quem.unidadeId);
  const fora = foraDaRegra(regras, agora, canalDoPedido(p0));
  if (fora) throw new ErroDeRegra("conflito", `${fora} Sem desconto do convênio nesta compra.`);

  // Identificação, fora da transação (a recusa fica na auditoria mesmo sem gravar o desconto).
  const modo = "cpf" in d.identificacao ? "cpf" : "codigo" in d.identificacao ? "codigo" : "lista";
  if (modo !== regras.identificacao) throw new ErroDeRegra("dados_invalidos", `No convênio de ${regras.empresa}, a pessoa se identifica por: ${NOME_DA_IDENTIFICACAO[regras.identificacao]}.`);
  if ((await tentativasErradas(db, quem.usuarioId)) >= TENTATIVAS_DE_IDENTIFICACAO)
    throw new ErroDeRegra("bloqueado", "Muitas identificações erradas seguidas neste caixa: espere 10 minutos ou chame o gerente.");
  const { sal } = await convenioDaUnidade(db, quem.unidadeId, d.convenioId);
  const ativas = (await pessoasAtuais(db, d.convenioId)).filter((p) => p.ativa);
  let pessoa: LinhaDaPessoa | undefined;
  if ("cpf" in d.identificacao) {
    const dig = somenteDigitos(d.identificacao.cpf);
    pessoa = cpfValido(dig) ? ativas.find((p) => p.cpf_resumo === resumo(sal, `cpf:${dig}`)) : undefined;
  } else if ("codigo" in d.identificacao) {
    const c = normalizarCodigo(d.identificacao.codigo);
    pessoa = c.length >= 3 ? ativas.find((p) => p.codigo_resumo === resumo(sal, `codigo:${c}`)) : undefined;
  } else {
    const n = normalizarNome(d.identificacao.nome);
    pessoa = n.length >= 3 ? ativas.find((p) => p.nome_busca === n) : undefined;
  }
  if (!pessoa) {
    // Registrada sem o que foi digitado (LGPD): só o modo, o convênio e o pedido.
    await auditar(db, {
      usuarioId: quem.usuarioId,
      acao: "caixa.operar",
      resultado: "recusado",
      alvoTipo: "convenio",
      alvoId: d.convenioId,
      detalhes: { operacao: "identificar_convenio", modo, pedidoId: d.pedidoId, motivo: "nao_esta_na_lista" },
      ip: quem.ip,
    });
    throw new ErroDeRegra("sem_permissao", `Não encontrado na lista do convênio de ${regras.empresa}. Confira ${modo === "cpf" ? "o CPF" : modo === "codigo" ? "o código" : "o nome completo"} e tente de novo.`);
  }
  const quemE = pessoa;

  await db.transaction().execute(async (trx) => {
    const p = await travar(trx, quem.unidadeId, d.pedidoId);
    const junto = (await sql<{ por: number; pedido_id: number }>`SELECT por, pedido_id FROM pedido_desconto WHERE chave = ${d.chave}`.execute(trx)).rows[0];
    if (junto) {
      if (junto.por !== quem.usuarioId || junto.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Chave já usada.");
      return;
    }
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "O convênio no delivery funciona quando a loja online existir (E26).");
    const c = await calcularConta(trx, d.pedidoId);
    if (c.fechado) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    if (c.quitada) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga: para dar desconto, estorne o pagamento antes.");
    if (c.linhas.length === 0) throw new ErroDeRegra("conflito", "Nada deste pedido foi para a cozinha ainda.");
    if (c.divisao) throw new ErroDeRegra("conflito", "A conta está dividida: o convênio vale para a compra de uma pessoa. Receba as partes sem o convênio ou abra um pedido para ela.");
    semPagamentoNaFatura(c);
    // Os itens que valem: todos ou só os das categorias do acordo (a categoria do produto agora).
    const categoria = new Map(
      (
        await sql<{ id: number; categoria_id: number | null }>`SELECT i.id, pr.categoria_id FROM pedido_item i JOIN produto pr ON pr.id = i.produto_id WHERE i.id = ANY(${c.linhas.map((l) => l.itemId)}::int[])`.execute(trx)
      ).rows.map((x) => [x.id, x.categoria_id]),
    );
    const valem = c.linhas.filter((l) => regras.categorias === null || regras.categorias.includes(categoria.get(l.itemId) ?? -1));
    if (valem.length === 0) throw new ErroDeRegra("conflito", `Nenhum item desta conta está no convênio de ${regras.empresa}. Sem desconto do convênio.`);
    const elegivel = valem.reduce((t, l) => t + l.totalCentavos, 0);
    const desconto = Math.min(c.itensCentavos, descontoDoConvenio(elegivel, regras.desconto));
    const noConvenio = elegivel - desconto;
    // Não acumula: vale o maior.
    if (c.desconto && c.desconto.centavos >= desconto)
      throw new ErroDeRegra("conflito", `O desconto que já está na conta (${reais(c.desconto.centavos)}) é maior ou igual ao do convênio (${reais(desconto)}): vale o maior, fica o atual.`);
    const base = c.itensCentavos - desconto;
    if (base + Math.floor((base * c.servicoPorcento + 50) / 100) < c.pagoCentavos)
      throw new ErroDeRegra("conflito", `Já foram pagos ${reais(c.pagoCentavos)}: o total não pode ficar abaixo disso. Estorne um pagamento antes.`);
    // Limite por pessoa: uma aplicação por vez para a mesma pessoa (trava), lendo o que já foi usado depois da trava.
    let textoLimite = "";
    if (regras.limite) {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_pessoa:${quemE.id}`}))`.execute(trx);
      const usado = await usadoNoPeriodo(trx, quemE.id, regras.limite.periodo, agora.data, d.pedidoId);
      const quando = regras.limite.periodo === "dia" ? "do dia" : "do mês";
      if (regras.limite.tipo === "valor") {
        if (usado.centavos + noConvenio > regras.limite.valor)
          throw new ErroDeRegra(
            "conflito",
            `Passa do limite ${quando} de ${quemE.nome}: já usou ${reais(usado.centavos)} de ${reais(regras.limite.valor)} e esta compra no convênio é ${reais(noConvenio)}. Sem desconto do convênio nesta compra.`,
          );
        textoLimite = `; limite ${quando}: ${reais(usado.centavos + noConvenio)} de ${reais(regras.limite.valor)}`;
      } else {
        if (usado.compras + 1 > regras.limite.valor)
          throw new ErroDeRegra("conflito", `${quemE.nome} já usou ${usado.compras} de ${regras.limite.valor} ${regras.limite.valor === 1 ? "compra" : "compras"} do limite ${quando}. Sem desconto do convênio nesta compra.`);
        textoLimite = `; limite ${quando}: ${usado.compras + 1} de ${regras.limite.valor}`;
      }
    }
    const motivoGravado = `Convênio ${regras.empresa}: ${quemE.nome}, ${textoDoDesconto(regras.desconto)}${c.desconto ? ` (maior que o desconto anterior de ${reais(c.desconto.centavos)})` : ""}${textoLimite}`;
    await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, valor_centavos, itens, motivo, autorizado_por, chave, por,
        convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
      VALUES (${d.pedidoId}, 'convenio', ${regras.desconto.tipo === "porcento" ? regras.desconto.porcento : null}, ${regras.desconto.tipo === "valor" ? regras.desconto.valorCentavos : null},
        ${JSON.stringify(valem.map((l) => ({ itemId: l.itemId, quantidade: l.quantidade })))}::jsonb, ${motivoGravado.slice(0, 200)}, ${quem.usuarioId}, ${d.chave}, ${quem.usuarioId},
        ${versao.id}, ${quemE.id}, ${noConvenio}, ${agora.data}::date)`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.operar",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: d.pedidoId,
      detalhes: {
        operacao: "desconto_convenio",
        convenioId: d.convenioId,
        versao: versao.versao,
        pessoaId: quemE.id,
        descontoCentavos: desconto,
        anteriorCentavos: c.desconto?.centavos ?? 0,
        noConvenioCentavos: noConvenio,
      },
      ip: quem.ip,
    });
  });
  return calcularConta(db, d.pedidoId);
}
