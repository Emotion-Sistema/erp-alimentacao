/**
 * Clube E-MOTION, parte 1 (S12, RC-21; decisão 0072; migração 0090): o membro do Clube e o desconto do aplicativo.
 *
 * - Membro = conta do cliente (0053) com o cadastro completo e o aceite do Clube: CPF (dígitos conferidos; um por conta;
 *   cifrado e com resumo pela chave PRÓPRIA do Clube, `ERP_CHAVE_CLUBE`, que fica no cofre e só na loja), nascimento (18
 *   anos ou mais pela data da loja), CEP e endereço, alergias (opcional, dado sensível, aceite próprio) e ofertas
 *   (opcional, aceite próprio). Sair do Clube apaga tudo isso; fica só a marca de que foi membro, sem dado pessoal.
 * - Desconto do aplicativo: a versão das regras que vale agora (gravada no pedido), só sobre os produtos que participam,
 *   no horário do desconto, arredondado para baixo e com o teto. Entra no "vale o maior" de `descontoDaConta`.
 * - Nada aqui vai para a gestão: a gestão vê só quantos membros existem.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { CepIndisponivel, type BuscadorDeCep, type EnderecoDoCep } from "./cep";
import { contaDaSessao, sessaoTerminouNoMeio } from "./cliente-conta";
import { descontoDoClube, textoDoPercentual, type HorarioDoDesconto, type ResultadoDoDesconto } from "./clube-comum";
import {
  ENTRADA_PARA_CONFERIR,
  IDADE_MINIMA_DO_CLUBE,
  idadeEm,
  UFS,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DAS_OFERTAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type AlergiasDoMembro,
  type ClubeDaConta,
  type EnderecoDoMembro,
} from "./clube-membro-comum";
import {
  CORTESIA_FORA_DA_SEMANA,
  CORTESIA_INDISPONIVEL,
  CORTESIA_SEM_PEDIDO_PAGO,
  CORTESIA_JA_PEDIDA,
  premiosDaConta,
  type CortesiaDeAniversario,
} from "./clube-premios";
import { presentesDaConta } from "./clube-presentes";
import { pontosDaConta, regrasDosPontos, regrasDosPontosAgora } from "./clube-pontos";
import { cpfValido, somenteDigitos } from "./convenios-comum";
import { ErroDeRegra } from "./erros";
import { CODIGO_DE_ALERGENICO } from "./fichas-comum";
import { reservarTentativa, resumoCurto } from "./limite-tentativa";
import { texto, textoOpcional } from "./loja-online-esquemas";
import { cpfMascarado } from "./matricula-comum";
import { cifrarCom, decifrarCom, resumoComChaveDe } from "./segredos";
import { validar } from "./validar";

export * from "./clube-membro-comum";
export * from "./cep";

// ---------------------------------------------------------------- a chave do Clube

const ROTULO_DO_CPF = "cpf-cliente-clube";
/** Mensagem única quando o Clube não pode guardar o CPF neste servidor (sem a chave no cofre). */
export const CLUBE_INDISPONIVEL = "O Clube não está disponível agora. Você pode pedir normalmente.";

/**
 * Onde a chave de MENTIRA do Clube pode valer (revisão do PR 365, item 3): só nos testes automáticos (NODE_ENV=test sem
 * ERP_AMBIENTE) e no desenvolvimento local (ERP_AMBIENTE=desenvolvimento, fora de NODE_ENV=production). Nunca na
 * produção, na homologação nem no treino: lá a chave vem do cofre (segredos do servidor). O mesmo modelo de
 * `ambientePermiteSimulador`, mais estreito (a homologação e o treino têm chave própria).
 */
export function ambientePermiteChaveDeMentiraDoClube(env: Partial<Record<"ERP_AMBIENTE" | "NODE_ENV", string>> = process.env): boolean {
  if (env.ERP_AMBIENTE === "producao" || env.NODE_ENV === "production") return false;
  if (env.ERP_AMBIENTE === "desenvolvimento") return true;
  return env.NODE_ENV === "test" && env.ERP_AMBIENTE === undefined;
}

/**
 * A chave própria do Clube (H9 da 0072): 32 bytes em base64 em ERP_CHAVE_CLUBE, no cofre, só na loja (a loja pública não
 * recebe a chave geral, decisão 0059). Sem a chave, só nos testes e no desenvolvimento, uma chave fixa de mentira. Em
 * qualquer outro ambiente sem a chave, ou com uma chave que não tem 32 bytes, nulo: o Clube fica indisponível, sem
 * derrubar a loja.
 */
export function chaveDoClube(env: Partial<Record<"ERP_CHAVE_CLUBE" | "ERP_AMBIENTE" | "NODE_ENV", string>> = process.env): Buffer | null {
  const t = env.ERP_CHAVE_CLUBE?.trim();
  if (t) {
    const k = Buffer.from(t, "base64");
    if (k.length === 32) return k;
    console.error(JSON.stringify({ nivel: "erro", mensagem: "ERP_CHAVE_CLUBE precisa ter 32 bytes em base64: o Clube fica indisponível." }));
    return null;
  }
  if (!ambientePermiteChaveDeMentiraDoClube(env)) {
    // Fora dos testes e do desenvolvimento, sem a chave: o Clube fica indisponível, e o registro diz por quê (revisão do PR
    // 365, rodada 2). Nunca o valor da chave.
    console.error(JSON.stringify({ nivel: "erro", mensagem: "ERP_CHAVE_CLUBE vazia: o Clube fica indisponível (a chave vem do cofre)." }));
    return null;
  }
  return createHash("sha256").update("chave-do-clube-de-desenvolvimento-nao-usar-em-producao").digest();
}
function exigirChave(): Buffer {
  const k = chaveDoClube();
  if (!k) throw new ErroDeRegra("conflito", CLUBE_INDISPONIVEL);
  return k;
}
/** O resumo do CPF (o "um por conta"): HMAC com a chave do Clube. Sem a chave, ninguém testa os CPFs pela tabela. */
export const resumoDoCpfDoClube = (digitos: string, k: Buffer = exigirChave()) => resumoComChaveDe(k, ROTULO_DO_CPF, digitos);

// ---------------------------------------------------------------- formatos

/** Teto do endereço do membro, em bytes (o JSON gravado). */
export const ENDERECO_BYTES_MAXIMO = 1000;
export const ENDERECO_LONGO = "Endereço longo demais: encurte a rua, o bairro, a cidade ou o complemento.";

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const esquemaNascimento = z
  .string({ error: "Data de nascimento inválida." })
  .regex(DATA, "Data de nascimento: dia, mês e ano.")
  .refine((v) => {
    const [a, m, d] = v.split("-").map(Number) as [number, number, number];
    const x = new Date(Date.UTC(a, m - 1, d));
    return a >= 1900 && x.getUTCFullYear() === a && x.getUTCMonth() === m - 1 && x.getUTCDate() === d;
  }, "Data de nascimento inválida: confira o dia, o mês e o ano.");
const esquemaCep = z
  .string({ error: "CEP inválido." })
  .max(12, "CEP: 8 números (ex.: 36010-000).")
  .transform((v) => v.replace(/[\s.-]/g, ""))
  .refine((v) => /^\d{8}$/.test(v), "CEP: 8 números (ex.: 36010-000).");
const esquemaEnderecoDoMembro = z
  .object(
    {
      rua: texto("Rua", 2, 120),
      numero: z
        .string({ error: "Número inválido." })
        .trim()
        .min(1, "Preencha o número (ou S/N).")
        .max(10, "Número: no máximo 10 letras.")
        .regex(/^[0-9A-Za-z /-]+$/, "Número: só números, letras, espaço, / e -."),
      complemento: textoOpcional("Complemento", 60),
      bairro: texto("Bairro", 2, 80),
      cidade: texto("Cidade", 2, 80),
      uf: z.enum(UFS, { error: "Estado (UF) inválido." }),
    },
    { error: "Endereço em formato inválido." },
  )
  .strict()
  // Em BYTES, como o banco guarda (revisão do PR 365, item 1): letras acentuadas e símbolos ocupam 2 a 4 bytes cada. O banco
  // aceita até 2000 (acima do máximo que estes campos permitem); aqui o teto é menor e a resposta é amigável: a linha
  // nunca chega ao banco recusada (o que gravaria o endereço inteiro no registro do banco).
  .refine((e) => Buffer.byteLength(JSON.stringify(e), "utf8") <= ENDERECO_BYTES_MAXIMO, ENDERECO_LONGO);
const esquemaAlergias = z
  .object(
    {
      alergenicos: z
        .array(z.string({ error: "Alergia inválida." }).regex(CODIGO_DE_ALERGENICO, "Alergia inválida."), { error: "Alergias em formato inválido." })
        .max(30, "Alergias demais.")
        .refine((l) => new Set(l).size === l.length, "A mesma alergia veio duas vezes."),
      outra: z.boolean({ error: "Outra alergia: sim ou não." }),
    },
    { error: "Alergias em formato inválido." },
  )
  .strict()
  .refine((a) => a.alergenicos.length > 0 || a.outra, "Marque pelo menos uma alergia (ou não mande a lista).");

const esquemaEntrar = z
  .object(
    {
      cpf: z.string({ error: "Informe o CPF (11 números)." }).max(20, "Informe o CPF (11 números)."),
      nascimento: esquemaNascimento,
      cep: esquemaCep,
      endereco: esquemaEnderecoDoMembro,
      alergias: esquemaAlergias.nullable().optional(),
      /** As versões dos textos que a pessoa aceitou: o do Clube é obrigatório; alergias e ofertas, só se marcou. */
      aceites: z
        .object(
          {
            clube: z.literal(VERSAO_DO_ACEITE_DO_CLUBE, { error: "Para entrar no Clube, marque o aceite (o texto pode ter mudado: recarregue a página)." }),
            alergias: z.literal(VERSAO_DO_ACEITE_DAS_ALERGIAS, { error: "O texto do aceite das alergias mudou: recarregue a página." }).optional(),
            ofertas: z.literal(VERSAO_DO_ACEITE_DAS_OFERTAS, { error: "O texto do aceite das ofertas mudou: recarregue a página." }).optional(),
          },
          { error: "Para entrar no Clube, marque o aceite." },
        )
        .strict(),
    },
    { error: "Cadastro do Clube em formato inválido." },
  )
  .strict()
  .refine((d) => !d.alergias || d.aceites.alergias !== undefined, "Para guardar as alergias, marque o aceite das alergias (é informação de saúde).");

/** Tetos de entrar no Clube (H21 da 0072): por conta em 10 minutos e no dia, e por IP no dia. Contados antes de conferir. */
export const LIMITES_DO_CLUBE = { conta10min: 5, contaDia: 10, ipDia: 20, cepContaHora: 60 } as const;

const BLOQUEADO = "Muitas tentativas. Espere um pouco e tente de novo.";
/**
 * O tempo mínimo da resposta de uma entrada que ficou para conferir (H44): o mesmo para qualquer motivo (CPF, dois dados
 * iguais, uma entrada já esperando), bem acima do que a conferência leva, para o tempo não dizer o motivo.
 */
export const PISO_DA_ENTRADA_PARA_CONFERIR_MS = 1000;
const esperarOPiso = (inicio: number) => new Promise<void>((ok) => setTimeout(ok, Math.max(0, inicio + PISO_DA_ENTRADA_PARA_CONFERIR_MS - performance.now())));
export const CLUBE_FECHADO = "O Clube E-MOTION ainda não começou. Você pode pedir normalmente.";
export const MENOR_DE_IDADE = `O Clube é para quem tem ${IDADE_MINIMA_DO_CLUBE} anos ou mais. Você pode pedir normalmente, sem o Clube.`;

type TipoDeEvento = "clube_entrou" | "clube_saiu" | "clube_endereco_mudou" | "clube_ofertas_mudaram" | "alergias_mudaram" | "alergias_retiradas" | "clube_recusado";
/** O segredo da sessão nesta transação (Segurança S8e, migração 0227): a loja só grava o registro e o aceite do cliente dela. */
const comASessao = (trx: Banco, segredo: unknown) => sql`SELECT set_config('erp.loja_sessao', ${segredo as string}, true)`.execute(trx);
const evento = async (trx: Banco, contaId: number, tipo: TipoDeEvento, segredo: unknown) => {
  await comASessao(trx, segredo);
  await sql`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${contaId}, ${tipo})`.execute(trx);
};
const aceite = async (trx: Banco, contaId: number, tipo: "clube" | "alergias" | "ofertas", versao: string, segredo: unknown) => {
  await comASessao(trx, segredo);
  await sql`INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (${contaId}, ${tipo}, ${versao})`.execute(trx);
};
const travarConta = (trx: Banco, contaId: number) => sql`SELECT pg_advisory_xact_lock(hashtext(${`clube_membro:${contaId}`}))`.execute(trx);
const membroAtivo = async (db: Banco, contaId: number) =>
  (await sql<{ id: number | null }>`SELECT clube_membro_ativo(${contaId}) AS id`.execute(db)).rows[0]?.id ?? null;

/**
 * A conta logada no aparelho: o número e o segredo da sessão. O cadastro do Clube e as alergias (Portão 3, M1) a loja só lê e
 * muda pelas funções do banco que recebem o segredo e mexem só na conta daquela sessão.
 */
export type SessaoDaConta = { contaId: number; segredo: string };
const SAIU_DA_CONTA = "Entre na sua conta de novo (o código chega no e-mail).";
async function exigirConta(db: Banco, segredo: unknown): Promise<SessaoDaConta> {
  const c = await contaDaSessao(db, segredo);
  if (!c) throw new ErroDeRegra("nao_autenticado", SAIU_DA_CONTA);
  return { contaId: c.contaId, segredo: segredo as string };
}
async function exigirMembro(db: Banco, contaId: number): Promise<number> {
  const m = await membroAtivo(db, contaId);
  if (!m) throw new ErroDeRegra("conflito", "Você não está no Clube. Entre no Clube primeiro.");
  return m;
}

/** Os alergênicos ativos da casa (o mesmo catálogo do cardápio). */
const alergenicosDaCasa = async (db: Banco) =>
  (await sql<{ codigo: string; nome: string }>`SELECT codigo, nome FROM alergenico WHERE ativo ORDER BY ordem, nome`.execute(db)).rows;
async function conferirAlergias(db: Banco, a: AlergiasDoMembro) {
  const casa = new Set((await alergenicosDaCasa(db)).map((x) => x.codigo));
  if (a.alergenicos.some((c) => !casa.has(c))) throw new ErroDeRegra("dados_invalidos", "Alergia fora da lista. Recarregue a página e marque de novo.");
}

// ---------------------------------------------------------------- as regras que valem agora

type VersaoDoClube = {
  id: number;
  ligado: boolean;
  descontoPb: number;
  todasAsCategorias: boolean;
  categorias: number[];
  tetoDescontoCentavos: number | null;
  pontosPorReal: number;
  horarios: HorarioDoDesconto[];
};

/** A versão das regras que vale agora (a mais nova já começada). */
export async function versaoDoClubeAgora(db: Banco): Promise<VersaoDoClube | null> {
  const v = (
    await sql<{ id: number; ligado: boolean; desconto_pb: number; todas_as_categorias: boolean; categorias: number[]; teto_desconto_centavos: number | null; pontos_por_real: number; horarios: HorarioDoDesconto[] }>`
      SELECT v.id, v.ligado, v.desconto_pb, v.todas_as_categorias, v.categorias, v.teto_desconto_centavos, v.pontos_por_real, v.horarios
      FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)
  ).rows[0];
  if (!v) return null;
  return {
    id: v.id,
    ligado: v.ligado,
    descontoPb: v.desconto_pb,
    todasAsCategorias: v.todas_as_categorias,
    categorias: v.categorias,
    tetoDescontoCentavos: v.teto_desconto_centavos,
    pontosPorReal: v.pontos_por_real,
    horarios: v.horarios,
  };
}
const aberto = (v: VersaoDoClube | null): v is VersaoDoClube => !!v && v.ligado;
const textoDoDesconto = (v: VersaoDoClube | null) => (aberto(v) && v.descontoPb > 0 ? `${textoDoPercentual(v.descontoPb)} no app` : null);

/**
 * O desconto do Clube de uma conta neste pedido (`itens`: categoria e total de cada linha que entra), ou nulo se a conta
 * não é membro ativo. Com `motivo`, por que não deu desconto (o Clube pausado, fora do horário, nenhum item que participa).
 */
export async function descontoDoClubeDaConta(
  db: Banco,
  unidadeId: number,
  contaId: number,
  itens: readonly { categoriaId: number | null; totalCentavos: number }[],
): Promise<{ versaoId: number; texto: string; resultado: ResultadoDoDesconto } | null> {
  if (!(await membroAtivo(db, contaId))) return null;
  const v = await versaoDoClubeAgora(db);
  if (!v) return null;
  const m = (
    await sql<{ dia: number; hora: string }>`
      SELECT extract(isodow FROM now() AT TIME ZONE u.fuso_horario)::int AS dia, to_char(now() AT TIME ZONE u.fuso_horario, 'HH24:MI') AS hora
      FROM unidade u WHERE u.id = ${unidadeId}`.execute(db)
  ).rows[0];
  if (!m) return null;
  // Uma categoria desativada no cadastro sai do Clube sozinha (como na tela da gestão), mesmo que a versão a tenha
  // guardado (revisão do PR 365, item 7). O banco confere o mesmo no "Pagar".
  const categorias = v.todasAsCategorias || v.categorias.length === 0
    ? v.categorias
    : (await sql<{ id: number }>`SELECT id FROM categoria WHERE id = ANY(${v.categorias}::int[]) AND ativo`.execute(db)).rows.map((c) => c.id);
  return { versaoId: v.id, texto: `Clube E-MOTION (${textoDoPercentual(v.descontoPb)} no app)`, resultado: descontoDoClube({ ...v, categorias }, itens, m) };
}

/** Por que o desconto do Clube de um membro não vale agora (aviso da revisão do pedido). */
export function avisoDoClube(r: ResultadoDoDesconto): string | null {
  switch (r.motivo) {
    case "clube_desligado":
      return "O Clube E-MOTION está pausado: o desconto do app não vale agora.";
    case "sem_desconto_no_dia":
      return "O desconto do Clube não vale hoje.";
    case "fora_do_horario":
      return "O desconto do Clube não vale neste horário.";
    case "sem_itens_do_clube":
      return "Nenhum item deste pedido tem o desconto do Clube.";
    default:
      return null;
  }
}

// ---------------------------------------------------------------- o Clube na conta

/** O Clube como a própria pessoa vê (só ela). O CPF só mascarado. */
export async function clubeDaConta(db: Banco, sessao: SessaoDaConta, buscaDeCep = false): Promise<ClubeDaConta> {
  const contaId = sessao.contaId;
  const [v, casa] = await Promise.all([versaoDoClubeAgora(db), alergenicosDaCasa(db)]);
  const m = await membroAtivo(db, contaId);
  const pontos = await pontosDaConta(db, contaId, m !== null);
  const base = {
    aberto: aberto(v),
    desconto: textoDoDesconto(v),
    alergenicosDaCasa: casa,
    buscaDeCep,
    pontos,
    regrasDosPontos: pontos?.regras ?? regrasDosPontos(await regrasDosPontosAgora(db)),
    // Os prêmios para trocar (parte 4 da 0072): só para membro ativo.
    premios: await premiosDaConta(db, m !== null),
    cortesia: m === null ? null : await cortesiaDaConta(db, contaId),
    // Os presentes de desconto (parte 6a da 0072): só para membro ativo, os que valem e que a conta ainda não usou.
    presentes: await presentesDaConta(db, contaId, m !== null),
    conferencia: false,
  };
  if (!m) return { ...base, conferencia: await entradaEsperando(db, contaId), membro: null };
  // O cadastro e as alergias só da conta desta sessão (função do banco, Portão 3, M1). A sessão acabou no meio: sem membro.
  const d = (
    await sql<{ entrou_em: Date; cpf_cifrado: string; nascimento: string; cep: string; endereco: EnderecoDoMembro; ofertas: boolean; alergenicos: string[] | null; outra: boolean | null }>`
      SELECT entrou_em, cpf_cifrado, to_char(nascimento, 'YYYY-MM-DD') AS nascimento, cep, endereco, ofertas, alergenicos, outra
      FROM loja_clube_cadastro(${sessao.segredo})`.execute(db)
  ).rows[0];
  if (!d) return { ...base, membro: null };
  const k = chaveDoClube();
  let cpf = "***.***.***-**";
  if (k)
    try {
      cpf = cpfMascarado(decifrarCom(k, d.cpf_cifrado));
    } catch {
      /* banco de outro ambiente, com outra chave: fica todo mascarado */
    }
  return {
    ...base,
    membro: {
      entrouEm: new Date(d.entrou_em).toISOString(),
      cpf,
      nascimento: d.nascimento,
      cep: d.cep,
      endereco: d.endereco,
      alergias: d.alergenicos ? { alergenicos: d.alergenicos, outra: !!d.outra } : null,
      ofertas: d.ofertas,
    },
  };
}

/** A cortesia de aniversário que a conta pode pedir agora (o banco decide a semana, o ano e se está ligada). */
async function cortesiaDaConta(db: Banco, contaId: number): Promise<CortesiaDeAniversario | null> {
  const r = (
    await sql<{ ate: string | null; pontos: number | null }>`
      SELECT to_char(clube_cortesia_disponivel(${contaId}), 'YYYY-MM-DD') AS ate,
             (SELECT p.valor FROM clube_presente p WHERE p.tipo = 'aniversario') AS pontos`.execute(db)
  ).rows[0]!;
  return r.ate && r.pontos ? { pontos: Number(r.pontos), ate: r.ate } : null;
}

/** A conta tem uma entrada no Clube esperando a conferência do gerente (H44). */
const entradaEsperando = async (db: Banco, contaId: number) =>
  (await sql<{ x: boolean }>`SELECT clube_conta_em_conferencia(${contaId}) AS x`.execute(db)).rows[0]!.x;

const hojeNaLoja = async (db: Banco) => (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;

/**
 * Entra no Clube (RC-21 §5a). As tentativas contam antes de conferir o CPF (por conta: 10 minutos e dia; por IP: dia).
 * Recusa: Clube desligado, sem a chave do Clube, CPF inválido, menor de 18 anos (pela data da loja), já membro.
 *
 * Cadastro repetido (H44, responsável, 23/12/2026): o banco (`clube_entrada_conferir`, com as travas dos critérios até o
 * fim desta transação) compara com as outras contas que estão no Clube agora. O CPF igual, ou 2 entre nascimento, endereço
 * e telefone iguais na mesma conta, deixam a entrada PARA CONFERIR na gestão (a conta continua comprando normalmente); com
 * uma entrada já esperando, nada é conferido de novo. Nos três casos a resposta é a mesma (`ENTRADA_PARA_CONFERIR`), no
 * mesmo tempo (`PISO_DA_ENTRADA_PARA_CONFERIR_MS`): não diz qual dado bateu nem que outra pessoa existe.
 *
 * Sem coincidência: grava o membro, os aceites (com a versão), o cadastro (CPF cifrado e o resumo), as alergias (só com o
 * aceite próprio) e o evento sem o dado. Na semana do aniversário, a pessoa ganha o DIREITO de pedir a cortesia (H71, 24/12/2026).
 */
export async function entrarNoClube(db: Banco, segredo: unknown, dados: unknown, origem: { ip: string | null } = { ip: null }): Promise<ClubeDaConta> {
  const inicio = performance.now();
  const d = validar(esquemaEntrar, dados);
  const sessao = await exigirConta(db, segredo);
  const contaId = sessao.contaId;
  const L = LIMITES_DO_CLUBE;
  if (
    !(await reservarTentativa(db, [
      ...(origem.ip ? [{ chave: `clube:ip:${resumoCurto("ip", origem.ip)}`, maximo: L.ipDia, janela: "dia" as const }] : []),
      { chave: `clube:10min:conta:${contaId}`, maximo: L.conta10min, janela: "10min" },
      { chave: `clube:dia:conta:${contaId}`, maximo: L.contaDia, janela: "dia" },
    ]))
  )
    throw new ErroDeRegra("bloqueado", BLOQUEADO);
  if (!aberto(await versaoDoClubeAgora(db))) throw new ErroDeRegra("conflito", CLUBE_FECHADO);
  const k = exigirChave();
  const cpf = somenteDigitos(d.cpf);
  if (cpf.length !== 11 || !cpfValido(cpf)) throw new ErroDeRegra("dados_invalidos", "CPF inválido: confira os 11 números.");
  if (idadeEm(d.nascimento, await hojeNaLoja(db)) < IDADE_MINIMA_DO_CLUBE) throw new ErroDeRegra("conflito", MENOR_DE_IDADE);
  if (d.alergias) await conferirAlergias(db, d.alergias);
  const resumo = resumoDoCpfDoClube(cpf, k);
  const cifrado = cifrarCom(k, cpf);
  const ofertas = d.aceites.ofertas !== undefined;
  let resultado: "livre" | "conferir" | "em_conferencia";
  try {
    resultado = await db.transaction().execute(async (trx) => {
      await travarConta(trx, contaId);
      if (await membroAtivo(trx, contaId)) throw new ErroDeRegra("conflito", "Você já está no Clube.");
      // Tudo pelo banco, numa função só (revisão do PR 396, item 2): os aceites, a conferência e, sem coincidência, o membro,
      // o cadastro, as alergias e o evento. A loja não insere direto no Clube. A função exige o segredo da sessão da conta nesta
      // transação (Segurança S8e, B1 da revisão do PR 797).
      await comASessao(trx, segredo);
      return (
        await sql<{ r: "livre" | "conferir" | "em_conferencia" }>`
          SELECT clube_entrada_conferir(${contaId}, ${resumo}, ${cifrado}, ${d.nascimento}::date, ${d.cep}, ${JSON.stringify(d.endereco)}::jsonb, ${ofertas},
            ${d.alergias ? d.alergias.alergenicos : null}::text[], ${d.alergias ? d.alergias.outra : null}::boolean,
            ${d.aceites.clube}, ${d.aceites.ofertas ?? null}::text, ${d.alergias ? d.aceites.alergias! : null}::text) AS r`.execute(trx)
      ).rows[0]!.r;
    });
  } catch (e) {
    if (sessaoTerminouNoMeio(e)) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
    // O CPF único do cadastro do Clube (clube_membro_dados_cpf) não chega aqui (revisão do PR 396, item 6): só a função da
    // entrada e a liberação gravam o cadastro, as duas com a trava do CPF e a comparação antes; o mesmo CPF de outra conta
    // vira "para conferir" lá dentro. Se um dia chegar, é erro do sistema (500), não uma resposta ao cliente.
    const x = e as { code?: string; hint?: string; message?: string };
    if (x.code === "23514" && /18 anos/.test(String(x.message))) throw new ErroDeRegra("conflito", MENOR_DE_IDADE);
    // O banco confere de novo (revisão 2 do PR 396, itens 1 e 2): o Clube desligado no meio da entrada e o aceite de outra
    // versão (o texto mudou depois que a tela abriu).
    if (x.code === "23514" && x.hint === "clube_desligado") throw new ErroDeRegra("conflito", CLUBE_FECHADO);
    if (x.code === "23514" && x.hint === "aceite_antigo") throw new ErroDeRegra("dados_invalidos", "O texto do aceite mudou: recarregue a página.");
    throw e;
  }
  if (resultado !== "livre") {
    await esperarOPiso(inicio);
    throw new ErroDeRegra("conflito", ENTRADA_PARA_CONFERIR);
  }
  return clubeDaConta(db, sessao);
}

const esquemaEndereco = z.object({ cep: esquemaCep, endereco: esquemaEnderecoDoMembro }, { error: "Endereço em formato inválido." }).strict();

/** Corrige o CEP e o endereço do membro (o CPF e o nascimento não mudam, H7). O evento fica sem o dado. */
export async function mudarEnderecoDoClube(db: Banco, segredo: unknown, dados: unknown): Promise<ClubeDaConta> {
  const d = validar(esquemaEndereco, dados);
  const sessao = await exigirConta(db, segredo);
  const contaId = sessao.contaId;
  await db.transaction().execute(async (trx) => {
    await travarConta(trx, contaId);
    await exigirMembro(trx, contaId);
    const mudou = (
      await sql<{ m: boolean | null }>`SELECT loja_clube_mudar_endereco(${sessao.segredo}, ${d.cep}, ${JSON.stringify(d.endereco)}::jsonb) AS m`.execute(trx)
    ).rows[0]!.m;
    if (mudou === null) throw new ErroDeRegra("nao_autenticado", SAIU_DA_CONTA);
    if (mudou) await evento(trx, contaId, "clube_endereco_mudou", segredo);
  });
  return clubeDaConta(db, sessao);
}

const esquemaOfertas = z
  .union([
    z.object({ ofertas: z.literal(true), versao: z.literal(VERSAO_DO_ACEITE_DAS_OFERTAS, { error: "O texto do aceite das ofertas mudou: recarregue a página." }) }).strict(),
    z.object({ ofertas: z.literal(false) }).strict(),
  ], { error: "Ofertas: sim ou não." });

/** Liga (com o aceite, versão e hora) ou desliga as ofertas por notificação, em um toque. */
export async function mudarOfertasDoClube(db: Banco, segredo: unknown, dados: unknown): Promise<ClubeDaConta> {
  const d = validar(esquemaOfertas, dados);
  const sessao = await exigirConta(db, segredo);
  const contaId = sessao.contaId;
  await db.transaction().execute(async (trx) => {
    await travarConta(trx, contaId);
    await exigirMembro(trx, contaId);
    const mudou = (await sql<{ m: boolean | null }>`SELECT loja_clube_mudar_ofertas(${sessao.segredo}, ${d.ofertas}) AS m`.execute(trx)).rows[0]!.m;
    if (mudou === null) throw new ErroDeRegra("nao_autenticado", SAIU_DA_CONTA);
    if (!mudou) return;
    if (d.ofertas) await aceite(trx, contaId, "ofertas", d.versao, segredo);
    await evento(trx, contaId, "clube_ofertas_mudaram", segredo);
  });
  return clubeDaConta(db, sessao);
}

const esquemaMudarAlergias = z.union(
  [
    z.object({ alergias: esquemaAlergias, versao: z.literal(VERSAO_DO_ACEITE_DAS_ALERGIAS, { error: "Para guardar as alergias, marque o aceite das alergias." }) }).strict(),
    z.object({ alergias: z.null() }).strict(),
  ],
  { error: "Para guardar as alergias, marque o aceite das alergias (é informação de saúde)." },
);

/**
 * Guarda as alergias (cada vez com o aceite próprio, versão e hora) ou, com `alergias: null`, TIRA: apaga na hora (dado
 * sensível). O evento fica sem o dado.
 */
export async function mudarAlergiasDoClube(db: Banco, segredo: unknown, dados: unknown): Promise<ClubeDaConta> {
  const d = validar(esquemaMudarAlergias, dados);
  const sessao = await exigirConta(db, segredo);
  const contaId = sessao.contaId;
  if (d.alergias) await conferirAlergias(db, d.alergias);
  await db.transaction().execute(async (trx) => {
    await travarConta(trx, contaId);
    await exigirMembro(trx, contaId);
    // As alergias (dado de saúde) só da conta desta sessão, pelas funções do banco (Portão 3, M1).
    if (!d.alergias) {
      const tirou = (await sql<{ m: boolean | null }>`SELECT loja_clube_tirar_alergias(${sessao.segredo}) AS m`.execute(trx)).rows[0]!.m;
      if (tirou === null) throw new ErroDeRegra("nao_autenticado", SAIU_DA_CONTA);
      if (tirou) await evento(trx, contaId, "alergias_retiradas", segredo);
      return;
    }
    await aceite(trx, contaId, "alergias", d.versao, segredo);
    const guardou = (
      await sql<{ m: boolean | null }>`SELECT loja_clube_guardar_alergias(${sessao.segredo}, ${d.alergias.alergenicos}::text[], ${d.alergias.outra}) AS m`.execute(trx)
    ).rows[0]!.m;
    if (guardou === null) throw new ErroDeRegra("nao_autenticado", SAIU_DA_CONTA);
    await evento(trx, contaId, "alergias_mudaram", segredo);
  });
  return clubeDaConta(db, sessao);
}

/**
 * Sai do Clube (dentro da transação de quem chama): apaga as alergias, o CPF, o nascimento e o endereço e grava o fim do
 * membro. Sem membro ativo: nada. Na exclusão da conta, quem apaga é a função do banco loja_conta_apagar_clube.
 */
async function apagarClubeDaConta(trx: Banco, sessao: SessaoDaConta, motivo: "cliente"): Promise<boolean> {
  const contaId = sessao.contaId;
  await travarConta(trx, contaId);
  const ativo = (
    await sql<{ id: number }>`SELECT m.id FROM clube_membro m WHERE m.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id)`.execute(trx)
  ).rows[0];
  // O cadastro e as alergias só da conta desta sessão, pela função do banco (Portão 3, M1).
  if (!(await sql<{ ok: boolean }>`SELECT loja_clube_apagar_cadastro(${sessao.segredo}) AS ok`.execute(trx)).rows[0]!.ok)
    throw new ErroDeRegra("nao_autenticado", SAIU_DA_CONTA);
  if (!ativo) return false;
  // O fim só da conta da sessão desta transação (Segurança S8b, migração 0222).
  await sql`SELECT set_config('erp.loja_sessao', ${sessao.segredo}, true)`.execute(trx);
  await sql`INSERT INTO clube_membro_fim (membro_id, motivo) VALUES (${ativo.id}, ${motivo})`.execute(trx);
  return true;
}

const esquemaSair = z.object({ confirmar: z.literal(true, { error: "Confirme que quer sair do Clube." }) }, { error: "Confirme que quer sair do Clube." }).strict();

/** Sai do Clube: o cadastro do Clube e as alergias são apagados; fica só a marca (quando entrou e saiu). */
export async function sairDoClube(db: Banco, segredo: unknown, dados: unknown): Promise<ClubeDaConta> {
  validar(esquemaSair, dados);
  const sessao = await exigirConta(db, segredo);
  const contaId = sessao.contaId;
  await db.transaction().execute(async (trx) => {
    if (!(await apagarClubeDaConta(trx, sessao, "cliente"))) throw new ErroDeRegra("conflito", "Você não está no Clube.");
    await evento(trx, contaId, "clube_saiu", segredo);
  });
  return clubeDaConta(db, sessao);
}

// ---------------------------------------------------------------- cortesia de aniversário

const esquemaCortesia = z.object({}, { error: "Dados inválidos." }).strict();

/**
 * "Quero minha cortesia de aniversário" (H73 da 0072; responsável, 24/12/2026: "Pessoa tem que pedir ao atendente, senão
 * não ganha", e a cortesia, como os pontos, só para consumo na loja ou retirada). Pelo app, o botão só aparece no carrinho de
 * retirada, na semana do aniversário; uma vez por ano. O banco confere tudo (clube_cortesia_pedir) e grava os pontos do
 * presente, que valem até o fim do 6º dia depois do aniversário. A garantia "nunca na entrega" é a da troca: esses pontos,
 * como todos, só se trocam em pedido de retirada (o banco recusa a entrega; revisão do PR 398, item 1: a forma de receber
 * vinha do navegador, e a cortesia não fica ligada a um pedido). Na parte 5, o atendente lança na mesa ou no balcão.
 */
export async function pedirCortesiaDeAniversario(db: Banco, segredo: unknown, dados: unknown): Promise<ClubeDaConta> {
  validar(esquemaCortesia, dados ?? {});
  const sessao = await exigirConta(db, segredo);
  const contaId = sessao.contaId;
  // Com o segredo da sessão nesta transação (Segurança S8g, migração 0237).
  const r = await db
    .transaction()
    .execute(async (trx) => {
      await comASessao(trx, segredo);
      return (await sql<{ r: "dada" | "fora_da_semana" | "sem_pedido_pago" | "ja_pediu" | "indisponivel" }>`SELECT clube_cortesia_pedir(${contaId}) AS r`.execute(trx)).rows[0]!.r;
    })
    .catch((e: unknown) => {
      if (sessaoTerminouNoMeio(e)) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
      throw e;
    });
  if (r === "fora_da_semana") throw new ErroDeRegra("conflito", CORTESIA_FORA_DA_SEMANA);
  if (r === "sem_pedido_pago") throw new ErroDeRegra("conflito", CORTESIA_SEM_PEDIDO_PAGO);
  if (r === "ja_pediu") throw new ErroDeRegra("conflito", CORTESIA_JA_PEDIDA);
  if (r !== "dada") throw new ErroDeRegra("conflito", CORTESIA_INDISPONIVEL);
  return clubeDaConta(db, sessao);
}

// ---------------------------------------------------------------- CEP

const esquemaBuscarCep = z.object({ cep: esquemaCep }, { error: "CEP: 8 números (ex.: 36010-000)." }).strict();
export const CEP_NAO_ENCONTRADO = "Não achamos este CEP. Confira os números ou digite o endereço.";
export const CEP_SEM_RESPOSTA = "A busca do CEP não respondeu agora. Digite o endereço.";

/**
 * Busca o endereço do CEP para a conta logada (a loja não vira um buscador aberto: só com conta, e com teto por conta por
 * hora, H21). Só o CEP sai do servidor.
 */
export async function buscarCepDaConta(db: Banco, segredo: unknown, dados: unknown, buscador: BuscadorDeCep | null): Promise<EnderecoDoCep> {
  const d = validar(esquemaBuscarCep, dados);
  const { contaId } = await exigirConta(db, segredo);
  if (!(await reservarTentativa(db, [{ chave: `cep:hora:conta:${contaId}`, maximo: LIMITES_DO_CLUBE.cepContaHora, janela: "hora" }])))
    throw new ErroDeRegra("bloqueado", BLOQUEADO);
  if (!buscador) throw new ErroDeRegra("conflito", CEP_SEM_RESPOSTA);
  try {
    const r = await buscador.buscar(d.cep);
    if (!r) throw new ErroDeRegra("nao_encontrado", CEP_NAO_ENCONTRADO);
    return r;
  } catch (e) {
    if (e instanceof ErroDeRegra) throw e;
    if (!(e instanceof CepIndisponivel)) console.error(JSON.stringify({ nivel: "erro", mensagem: "falha na busca do CEP", erro: (e as Error)?.message }));
    throw new ErroDeRegra("conflito", CEP_SEM_RESPOSTA);
  }
}

/**
 * Quantos membros ativos existem (para a gestão: só o número, nunca a lista, H25). Pela marca do membro sem fim: a gestão
 * (`erp_app`) não lê o cadastro do Clube (revisão do PR 365, item 5).
 */
export async function membrosDoClube(db: Banco): Promise<number> {
  return (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_membro m WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id)`.execute(db)).rows[0]!.n;
}
