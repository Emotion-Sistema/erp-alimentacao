/**
 * Importar o extrato do banco (E30 PR 13; RC-15; decisão 0079, adendo do PR 13; H7 do plano, ajustada pela resposta R2;
 * migração 0232).
 *
 * - O financeiro envia o arquivo do extrato (OFX, ou CSV num "modelo de colunas" cadastrado) de UMA conta de banco do
 *   financeiro. O arquivo é lido como texto (`financeiro-extrato-ler.ts`), nunca executado, e guardado como veio, só para
 *   baixar. As linhas (dia, valor em centavos, descrição e o identificador do banco) ficam gravadas.
 * - Reimportar o mesmo arquivo devolve a importação que já existe (nada novo). Um arquivo que se sobrepõe a outro grava só as
 *   linhas novas: a chave é o identificador do banco (FITID); sem ele, o dia, o valor, a descrição e a ordem entre as linhas
 *   iguais daquele dia (D90; o banco calcula a chave). O mesmo identificador já gravado com outro dia ou valor não entra (nada se
 *   troca, RC-17) e fica listado como divergência.
 * - Uma importação por vez na loja (trava no banco): duas ao mesmo tempo entram uma depois da outra, e a segunda vê a primeira.
 * - Nada concilia: a conciliação é o PR 14.
 *
 * Permissões (H26 do plano): ver as importações, as linhas e baixar o arquivo com `financeiro.ver`; importar e cadastrar o modelo
 * de colunas com `financeiro.gerenciar` (sócios, administrador, financeiro e programador). Caixa, gerente que não é sócio e
 * supervisor não veem nada (decisão 0041). A auditoria usa os alvos `fin_extrato_importacao` e `fin_extrato_modelo` (regra
 * `fin_` da 0079: quem não tem `financeiro.ver` não vê os detalhes).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import {
  CODIFICACOES_DO_CSV,
  DECIMAIS_DO_CSV,
  EXTRATO_BYTES_MAXIMO,
  EXTRATO_DIVERGENCIAS_MAXIMO,
  EXTRATO_IMPORTACOES_POR_LISTA,
  EXTRATO_LINHAS_POR_CONSULTA,
  FORMATOS_DE_DATA_DO_CSV,
  SEPARADORES_DO_CSV,
  type DivergenciaDoExtrato,
  type ExtratoLido,
  type ImportacaoDoExtrato,
  type LinhaDoExtrato,
  type ModeloDeColunas,
  type ModeloDeExtrato,
} from "./financeiro-extrato-comum";
import { lerCsvDoExtrato, lerOfx, pareceBinario, pareceOfx } from "./financeiro-extrato-ler";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./financeiro-extrato-comum";

const MAIOR_ID = 2_147_483_647;
const ALVO = "fin_extrato_importacao";
const ALVO_DO_MODELO = "fin_extrato_modelo";

async function daUnidade(db: Banco, ator: Ator | null, acao: "financeiro.ver" | "financeiro.gerenciar", alvo = ALVO) {
  const quem = await exigir(db, ator, acao, { tipo: alvo });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** Sem metade de caractere (uma metade de emoji sozinha): o banco não aceita e daria erro interno. */
const bemFormado = (v: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v);
const id = (oQue: string) => z.number({ error: `${oQue} inválido.` }).int(`${oQue} inválido.`).min(1, `${oQue} inválido.`).max(MAIOR_ID, `${oQue} inválido.`);
const texto = (oQue: string, min: number, max: number) =>
  z
    .string({ error: `${oQue} inválido.` })
    .trim()
    .min(min, `${oQue}: pelo menos ${min} letra${min > 1 ? "s" : ""}.`)
    .max(max, `${oQue}: no máximo ${max} letras.`)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), `${oQue} com caractere inválido.`)
    .refine(bemFormado, `${oQue} com caractere quebrado. Apague e digite de novo.`);

/** Chave do banco que vira mensagem para a pessoa; o resto sobe como está. */
function traduzir(e: unknown): never {
  const erro = e as { code?: string; message?: string; constraint?: string };
  if (e instanceof ErroDeRegra) throw e;
  if (erro.code === "23505" && erro.constraint === "fin_extrato_modelo_nome") throw new ErroDeRegra("conflito", "Já existe um modelo de colunas com este nome.");
  if (erro.code === "23505" && erro.constraint === "fin_extrato_importacao_repetida") throw new ErroDeRegra("conflito", "Este arquivo já foi importado nesta conta.");
  if (erro.code === "23505" && erro.constraint === "fin_extrato_estorno_pkey") throw new ErroDeRegra("conflito", "Esta importação já foi estornada.");
  if (erro.code === "23514" && erro.message && !erro.constraint) throw new ErroDeRegra("dados_invalidos", erro.message);
  if (erro.code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum valor está fora do permitido. Confira o arquivo.");
  if (erro.code === "23503") throw new ErroDeRegra("dados_invalidos", "Conta ou modelo de colunas não encontrados.");
  throw e;
}

async function amanhaNaLoja(db: Banco, unidadeId: number): Promise<string> {
  return (await sql<{ d: string }>`SELECT to_char((clock_timestamp() AT TIME ZONE fuso_horario)::date + 1, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
}

/** A conta da loja, de banco e ativa (o banco confere de novo, com a trava). */
async function contaDoExtrato(db: Banco, unidadeId: number, contaId: number): Promise<{ id: number; nome: string }> {
  const c = (await sql<{ id: number; nome: string; tipo: string; ativa: boolean }>`SELECT id, nome, tipo, ativa FROM fin_conta WHERE id = ${contaId} AND unidade_id = ${unidadeId}`.execute(db)).rows[0];
  if (!c) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
  if (c.tipo !== "banco") throw new ErroDeRegra("dados_invalidos", "O extrato é importado só em conta de banco (não no cofre nem no cartão de crédito).");
  if (!c.ativa) throw new ErroDeRegra("dados_invalidos", "A conta está desativada: reative a conta para importar o extrato.");
  return { id: c.id, nome: c.nome };
}

// ---------------------------------------------------------------- modelo de colunas do CSV

const nomeDeColuna = (oQue: string) => texto(`Coluna "${oQue}"`, 1, 60);
const esquemaModelo = z
  .object({
    nome: texto("Nome do modelo", 2, 60),
    separador: z.enum(SEPARADORES_DO_CSV, { error: "Separador inválido: use ponto e vírgula, vírgula, tabulação ou barra vertical." }),
    codificacao: z.enum(CODIFICACOES_DO_CSV, { error: "Codificação inválida: utf-8 ou windows-1252." }),
    linhasAntes: z.number({ error: "Linhas antes do cabeçalho inválidas." }).int("Linhas antes do cabeçalho inválidas.").min(0, "Linhas antes do cabeçalho inválidas.").max(50, "No máximo 50 linhas antes do cabeçalho."),
    formatoData: z.enum(FORMATOS_DE_DATA_DO_CSV, { error: "Formato da data inválido: dd/mm/aaaa, aaaa-mm-dd ou dd-mm-aaaa." }),
    decimal: z.enum(DECIMAIS_DO_CSV, { error: "Separador dos centavos inválido: vírgula ou ponto." }),
    colunaData: nomeDeColuna("data"),
    colunaDescricao: nomeDeColuna("descrição"),
    colunaValor: nomeDeColuna("valor").nullable().optional(),
    colunaEntrada: nomeDeColuna("entrada").nullable().optional(),
    colunaSaida: nomeDeColuna("saída").nullable().optional(),
    colunaIdentificador: nomeDeColuna("identificador").nullable().optional(),
  })
  .strict();

const COLUNAS_DO_MODELO = `m.id, m.nome, m.separador, m.codificacao, m.linhas_antes AS "linhasAntes", m.formato_data AS "formatoData", m.decimal,
  m.coluna_data AS "colunaData", m.coluna_descricao AS "colunaDescricao", m.coluna_valor AS "colunaValor", m.coluna_entrada AS "colunaEntrada",
  m.coluna_saida AS "colunaSaida", m.coluna_identificador AS "colunaIdentificador", u.nome AS por, to_char(m.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em`;

async function modelosDaLoja(db: Banco, unidadeId: number, modeloId?: number): Promise<ModeloDeExtrato[]> {
  return (
    await sql<ModeloDeExtrato>`
      SELECT ${sql.raw(COLUNAS_DO_MODELO)} FROM fin_extrato_modelo m JOIN usuario u ON u.id = m.por
      WHERE m.unidade_id = ${unidadeId} ${modeloId ? sql`AND m.id = ${modeloId}` : sql``} ORDER BY lower(m.nome), m.id`.execute(db)
  ).rows;
}

/**
 * Cadastra o modelo de colunas do CSV de um banco (depois de ver um exemplo de verdade, pergunta R2). O modelo não muda: quem
 * errou cadastra outro, com outro nome.
 */
export async function cadastrarModeloDeExtrato(db: Banco, ator: Ator | null, dados: unknown): Promise<ModeloDeExtrato> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar", ALVO_DO_MODELO);
  const d = validar(esquemaModelo, dados);
  const valor = d.colunaValor ?? null;
  const entrada = d.colunaEntrada ?? null;
  const saida = d.colunaSaida ?? null;
  const umaColuna = valor !== null && entrada === null && saida === null;
  const duasColunas = valor === null && entrada !== null && saida !== null;
  if (!umaColuna && !duasColunas)
    throw new ErroDeRegra("dados_invalidos", "Diga a coluna do valor (negativo = saída) OU as duas colunas, de entrada e de saída.");
  const colunas = [d.colunaData, d.colunaDescricao, valor, entrada, saida, d.colunaIdentificador ?? null].filter((c): c is string => c !== null).map((c) => c.replace(/\s+/g, " ").toLowerCase());
  if (new Set(colunas).size !== colunas.length) throw new ErroDeRegra("dados_invalidos", "Cada coisa numa coluna diferente: há duas com o mesmo nome no modelo.");
  try {
    return await db.transaction().execute(async (trx) => {
      const novo = (
        await sql<{ id: number }>`
          INSERT INTO fin_extrato_modelo (unidade_id, nome, separador, codificacao, linhas_antes, formato_data, decimal, coluna_data, coluna_descricao,
            coluna_valor, coluna_entrada, coluna_saida, coluna_identificador, por)
          VALUES (${quem.unidadeId}, ${d.nome}, ${d.separador}, ${d.codificacao}, ${d.linhasAntes}, ${d.formatoData}, ${d.decimal}, ${d.colunaData}, ${d.colunaDescricao},
            ${valor}, ${entrada}, ${saida}, ${d.colunaIdentificador ?? null}, ${quem.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO_DO_MODELO,
        alvoId: novo,
        detalhes: { operacao: "cadastrar_modelo_de_extrato", nome: d.nome },
        ip: quem.ip,
      });
      return (await modelosDaLoja(trx, quem.unidadeId, novo))[0]!;
    });
  } catch (e) {
    traduzir(e);
  }
}

// ---------------------------------------------------------------- importar

const nomeDoArquivo = z
  .string({ error: "Nome do arquivo inválido." })
  .trim()
  .min(1, "Nome do arquivo inválido.")
  .max(120, "Nome do arquivo comprido demais.")
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\u0000-\u001f\u007f/\\]/.test(v), "Nome do arquivo inválido.")
  .refine(bemFormado, "Nome do arquivo com caractere quebrado. Mude o nome do arquivo e envie de novo.")
  .nullable()
  .optional();

const esquemaImportar = z
  .object({
    contaId: id("Conta"),
    modeloId: id("Modelo de colunas").nullable().optional(),
    arquivo: z.string({ error: "Envie o arquivo do extrato." }).min(1, "Envie o arquivo do extrato."),
    nome: nomeDoArquivo,
  })
  .strict();

const EXTENSOES = ["ofx", "qfx", "csv", "txt"];

function decodificarBase64(base64: string): Buffer {
  const limpo = base64.replace(/\s+/g, "");
  if (limpo.length > Math.ceil(EXTRATO_BYTES_MAXIMO / 3) * 4) throw new ErroDeRegra("dados_invalidos", "Arquivo grande demais: o extrato vai até 5 MB. Baixe um período menor.");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(limpo) || limpo.length % 4 !== 0) throw new ErroDeRegra("dados_invalidos", "Arquivo inválido.");
  const b = Buffer.from(limpo, "base64");
  if (b.length > EXTRATO_BYTES_MAXIMO) throw new ErroDeRegra("dados_invalidos", "Arquivo grande demais: o extrato vai até 5 MB. Baixe um período menor.");
  return b;
}

/** Lê o arquivo: OFX pelo conteúdo; o resto só como CSV, com o modelo escolhido. O nome do arquivo só confirma. */
async function lerArquivo(db: Banco, unidadeId: number, bytes: Buffer, nome: string | null, modeloId: number | null, amanha: string): Promise<{ lido: ExtratoLido; modeloId: number | null }> {
  const extensao = nome && /\.([a-z0-9]{1,5})$/i.exec(nome)?.[1]?.toLowerCase();
  if (extensao && !EXTENSOES.includes(extensao)) throw new ErroDeRegra("dados_invalidos", "Envie o extrato em OFX ou CSV (o arquivo que o banco oferece para baixar).");
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
    throw new ErroDeRegra("dados_invalidos", "Codificação do arquivo não aceita (UTF-16). Baixe o extrato de novo do banco, em UTF-8 ou no padrão do Windows.");
  if (pareceBinario(bytes)) throw new ErroDeRegra("dados_invalidos", "Este arquivo não é um extrato OFX nem CSV (parece PDF, imagem ou planilha). Baixe o extrato em OFX ou CSV.");
  if (pareceOfx(bytes)) {
    if (extensao === "csv") throw new ErroDeRegra("dados_invalidos", "O arquivo diz ser .csv, mas por dentro é OFX. Confira o arquivo.");
    return { lido: lerOfx(bytes, amanha), modeloId: null };
  }
  if (extensao === "ofx" || extensao === "qfx") throw new ErroDeRegra("dados_invalidos", "O arquivo diz ser .ofx, mas por dentro não é um extrato OFX. Baixe o extrato de novo do banco.");
  if (!modeloId) throw new ErroDeRegra("dados_invalidos", "O arquivo não é OFX. Para importar um CSV, escolha o modelo de colunas do banco.");
  const modelo = (await modelosDaLoja(db, unidadeId, modeloId))[0];
  if (!modelo) throw new ErroDeRegra("nao_encontrado", "Modelo de colunas não encontrado.");
  return { lido: lerCsvDoExtrato(bytes, modelo satisfies ModeloDeColunas, amanha), modeloId: modelo.id };
}

const COLUNAS_DA_IMPORTACAO = `i.id, i.conta_id AS "contaId", c.nome AS conta, i.formato, m.nome AS modelo, i.nome, octet_length(i.arquivo) AS bytes,
  i.conta_no_banco AS "contaNoBanco", to_char(i.inicio, 'YYYY-MM-DD') AS inicio, to_char(i.fim, 'YYYY-MM-DD') AS fim,
  i.saldo_centavos::text AS "saldoCentavos", to_char(i.saldo_dia, 'YYYY-MM-DD') AS "saldoDia", i.linhas_no_arquivo AS "linhasNoArquivo",
  i.linhas_novas AS novas, i.linhas_ja_importadas AS "jaImportadas", i.linhas_ignoradas AS ignoradas, i.linhas_divergentes AS divergentes,
  i.divergencias, u.nome AS por, to_char(i.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em,
  (SELECT json_build_object('motivo', e.motivo, 'por', ue.nome, 'em', to_char(e.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
     FROM fin_extrato_estorno e JOIN usuario ue ON ue.id = e.por WHERE e.importacao_id = i.id) AS estorno`;

async function importacoes(db: Banco, unidadeId: number, filtro: { id?: number; contaId?: number }): Promise<ImportacaoDoExtrato[]> {
  // O valor vem do banco como texto (bigint) e vira número aqui: até 1 bilhão de reais em centavos cabe exato.
  return (
    await sql<Omit<ImportacaoDoExtrato, "saldoCentavos"> & { saldoCentavos: string | null }>`
      SELECT ${sql.raw(COLUNAS_DA_IMPORTACAO)}
      FROM fin_extrato_importacao i JOIN fin_conta c ON c.id = i.conta_id JOIN usuario u ON u.id = i.por LEFT JOIN fin_extrato_modelo m ON m.id = i.modelo_id
      WHERE i.unidade_id = ${unidadeId} ${filtro.id ? sql`AND i.id = ${filtro.id}` : sql``} ${filtro.contaId ? sql`AND i.conta_id = ${filtro.contaId}` : sql``}
      ORDER BY i.id DESC LIMIT ${EXTRATO_IMPORTACOES_POR_LISTA}`.execute(db)
  ).rows.map((i) => ({ ...i, saldoCentavos: i.saldoCentavos === null ? null : Number(i.saldoCentavos) }));
}

/**
 * Importa o extrato de uma conta. O mesmo arquivo de novo devolve a importação que já existe (`repetida`); um que se sobrepõe
 * grava só as linhas novas. Uma importação por vez na loja.
 */
export async function importarExtrato(db: Banco, ator: Ator | null, dados: unknown): Promise<{ importacao: ImportacaoDoExtrato; repetida: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaImportar, dados);
  const bytes = decodificarBase64(d.arquivo);
  if (!bytes.length) throw new ErroDeRegra("dados_invalidos", "O arquivo está vazio.");
  const conta = await contaDoExtrato(db, quem.unidadeId, d.contaId);
  const { lido, modeloId } = await lerArquivo(db, quem.unidadeId, bytes, d.nome ?? null, d.modeloId ?? null, await amanhaNaLoja(db, quem.unidadeId));
  if (!lido.linhas.length) throw new ErroDeRegra("dados_invalidos", "O extrato não tem nenhum lançamento (só linhas sem valor ou sem data). Confira o período baixado.");
  // O nome termina com a extensão do que foi lido (como nos anexos, revisão do PR 727, L4).
  const extensao = lido.formato === "ofx" ? ".ofx" : ".csv";
  const nome = d.nome ? `${[...(d.nome.replace(/\.[^.]*$/, "").trim() || "extrato")].slice(0, 120 - extensao.length).join("")}${extensao}` : null;
  try {
    return await db.transaction().execute(async (trx) => {
      // A mesma trava do gatilho da importação: uma por vez na loja; a segunda espera e vê a primeira.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_extrato:${quem.unidadeId}`}))`.execute(trx);
      // O mesmo arquivo já importado (e não estornado) nesta conta: devolve o que já existe, SE todas as linhas dele já têm uma
      // linha que vale. Se a importação de alguma delas foi estornada, o reenvio completa: entra uma importação nova só com as que
      // faltam, na geração seguinte (decisão do coordenador na 2ª rodada do PR 787; D106).
      const ja = (
        await sql<{ id: number }>`
          SELECT i.id FROM fin_extrato_importacao i WHERE i.conta_id = ${conta.id} AND i.sha256 = encode(sha256(${bytes}::bytea), 'hex')
            AND NOT EXISTS (SELECT 1 FROM fin_extrato_estorno e WHERE e.importacao_id = i.id) ORDER BY i.id DESC LIMIT 1`.execute(trx)
      ).rows[0];
      const L = lido.linhas;
      const { novas, divergencias, jaImportadas: jaNaConta } = await classificar(trx, conta.id, L);
      if (ja && !novas.length) return { importacao: (await importacoes(trx, quem.unidadeId, { id: ja.id }))[0]!, repetida: true };
      const jaImportadas = jaNaConta + lido.repetidasNoArquivo;
      const dias = L.map((l) => l.dia).sort();
      const importacaoId = (
        await sql<{ id: number }>`
          INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, modelo_id, arquivo, nome, conta_no_banco, inicio, fim, saldo_centavos, saldo_dia,
            linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, divergencias, por)
          VALUES (${quem.unidadeId}, ${conta.id}, ${lido.formato}, ${modeloId}, ${bytes}, ${nome}, ${lido.contaNoBanco}, ${dias[0]!}, ${dias[dias.length - 1]!},
            ${lido.saldo ? String(lido.saldo.centavos) : null}::bigint, ${lido.saldo?.dia ?? null}::date, ${lido.noArquivo}, ${novas.length}, ${jaImportadas}, ${lido.ignoradas},
            ${divergencias.length}, ${JSON.stringify(divergencias.slice(0, EXTRATO_DIVERGENCIAS_MAXIMO))}::jsonb, ${quem.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      // Em blocos (um comando por bloco; o banco confere a soma a cada comando e no fim).
      for (let k = 0; k < novas.length; k += 5000) {
        const b = novas.slice(k, k + 5000);
        await sql`
          INSERT INTO fin_extrato_linha (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, identificador, ordem, tipo_no_banco)
          SELECT ${importacaoId}, ${conta.id}, x.linha, x.dia, x.valor, x.descricao, x.identificador, x.ordem, x.tipo
          FROM unnest(${b.map((l) => l.linha)}::int[], ${b.map((l) => l.dia)}::date[], ${b.map((l) => String(l.valorCentavos))}::bigint[], ${b.map((l) => l.descricao)}::text[],
                      ${b.map((l) => l.identificador)}::text[], ${b.map((l) => l.ordem)}::int[], ${b.map((l) => l.tipoNoBanco)}::text[]) AS x(linha, dia, valor, descricao, identificador, ordem, tipo)
          ORDER BY x.dia, x.linha`.execute(trx);
      }
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: importacaoId,
        detalhes: {
          operacao: "importar_extrato",
          contaId: conta.id,
          formato: lido.formato,
          nome,
          bytes: bytes.length,
          linhasNoArquivo: lido.noArquivo,
          novas: novas.length,
          jaImportadas,
          ignoradas: lido.ignoradas,
          divergentes: divergencias.length,
        },
        ip: quem.ip,
      });
      return { importacao: (await importacoes(trx, quem.unidadeId, { id: importacaoId }))[0]!, repetida: false };
    });
  } catch (e) {
    traduzir(e);
  }
}

/**
 * Quais linhas do arquivo a conta ainda não tem (nenhuma linha que vale com a mesma chave), quais já tem, e das que têm
 * identificador, quais divergem (o dia ou o valor da que vale é outro).
 */
async function classificar(trx: Banco, contaId: number, L: ExtratoLido["linhas"]) {
  const gravadas = (
    await sql<{ i: number; dia: string; valor: string }>`
      SELECT x.i::int AS i, to_char(l.dia, 'YYYY-MM-DD') AS dia, l.valor_centavos::text AS valor
      FROM unnest(${L.map((l) => l.identificador)}::text[], ${L.map((l) => l.dia)}::date[], ${L.map((l) => String(l.valorCentavos))}::bigint[],
                  ${L.map((l) => l.descricao)}::text[], ${L.map((l) => l.ordem)}::int[]) WITH ORDINALITY AS x(identificador, dia, valor, descricao, ordem, i)
      JOIN fin_extrato_linha_valida l ON l.conta_id = ${contaId} AND l.chave = fin_extrato_chave(x.identificador, x.dia, x.valor, x.descricao, x.ordem)`.execute(trx)
  ).rows;
  const jaTem = new Map(gravadas.map((g) => [g.i - 1, g]));
  const divergencias: DivergenciaDoExtrato[] = [];
  const novas: typeof L = [];
  let jaImportadas = 0;
  L.forEach((l, i) => {
    const g = jaTem.get(i);
    if (!g) novas.push(l);
    else if (l.identificador !== null && (g.dia !== l.dia || Number(g.valor) !== l.valorCentavos))
      divergencias.push({ linha: l.linha, identificador: l.identificador, dia: l.dia, valorCentavos: l.valorCentavos, diaGravado: g.dia, valorGravadoCentavos: Number(g.valor) });
    else jaImportadas++;
  });
  return { novas, divergencias, jaImportadas };
}

// ---------------------------------------------------------------- ver

const idDeTexto = (v: unknown) => (typeof v === "string" && /^[1-9][0-9]{0,9}$/.test(v) && Number(v) <= MAIOR_ID ? Number(v) : null);
const diaDeTexto = (v: unknown, oQue: string): string | null => {
  if (v === undefined || v === "") return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v)
    throw new ErroDeRegra("dados_invalidos", `${oQue} inválido.`);
  return v;
};

/** As contas de banco (para escolher onde importar), os modelos de colunas e as importações mais recentes (de uma conta, ou todas). */
export async function verExtratos(
  db: Banco,
  ator: Ator | null,
  filtro: { contaId?: string } = {},
): Promise<{ contas: { id: number; nome: string; instituicao: string | null; ativa: boolean }[]; modelos: ModeloDeExtrato[]; importacoes: ImportacaoDoExtrato[]; podeImportar: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const contaId = filtro.contaId === undefined ? undefined : idDeTexto(filtro.contaId);
  if (contaId === null) throw new ErroDeRegra("dados_invalidos", "Conta inválida.");
  const contas = (
    await sql<{ id: number; nome: string; instituicao: string | null; ativa: boolean }>`
      SELECT id, nome, instituicao, ativa FROM fin_conta WHERE unidade_id = ${quem.unidadeId} AND tipo = 'banco' ORDER BY NOT ativa, lower(nome), id`.execute(db)
  ).rows;
  return {
    contas,
    modelos: await modelosDaLoja(db, quem.unidadeId),
    importacoes: await importacoes(db, quem.unidadeId, { contaId }),
    podeImportar: pode(quem.cargoAtivo, "financeiro.gerenciar"),
  };
}

/** As linhas do extrato de uma conta, por dia (de um período, ou de uma importação), até 500 por vez. */
export async function verLinhasDoExtrato(
  db: Banco,
  ator: Ator | null,
  filtro: { contaId?: string; de?: string; ate?: string; importacaoId?: string },
): Promise<{ linhas: LinhaDoExtrato[]; maisLinhas: boolean }> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const contaId = idDeTexto(filtro.contaId);
  if (!contaId) throw new ErroDeRegra("dados_invalidos", "Escolha a conta.");
  const de = diaDeTexto(filtro.de, "Dia inicial");
  const ate = diaDeTexto(filtro.ate, "Dia final");
  const importacaoId = filtro.importacaoId === undefined || filtro.importacaoId === "" ? null : idDeTexto(filtro.importacaoId);
  if (importacaoId === null && filtro.importacaoId) throw new ErroDeRegra("dados_invalidos", "Importação inválida.");
  const linhas = (
    await sql<Omit<LinhaDoExtrato, "valorCentavos"> & { valorCentavos: string }>`
      SELECT l.id::int AS id, l.importacao_id AS "importacaoId", l.linha_no_arquivo AS "linhaNoArquivo", to_char(l.dia, 'YYYY-MM-DD') AS dia,
        l.valor_centavos::text AS "valorCentavos", l.descricao, l.identificador, l.tipo_no_banco AS "tipoNoBanco"
      FROM fin_extrato_linha_valida l JOIN fin_conta c ON c.id = l.conta_id
      WHERE l.conta_id = ${contaId} AND c.unidade_id = ${quem.unidadeId}
        ${de ? sql`AND l.dia >= ${de}::date` : sql``} ${ate ? sql`AND l.dia <= ${ate}::date` : sql``} ${importacaoId ? sql`AND l.importacao_id = ${importacaoId}` : sql``}
      ORDER BY l.dia, l.id LIMIT ${EXTRATO_LINHAS_POR_CONSULTA + 1}`.execute(db)
  ).rows.map((l) => ({ ...l, valorCentavos: Number(l.valorCentavos) }));
  return { linhas: linhas.slice(0, EXTRATO_LINHAS_POR_CONSULTA), maisLinhas: linhas.length > EXTRATO_LINHAS_POR_CONSULTA };
}

/** O arquivo original de uma importação, só para baixar (nunca aberto dentro da gestão). */
export async function arquivoDoExtrato(db: Banco, ator: Ator | null, texto: string | null): Promise<{ conteudo: Buffer; tipo: string; nome: string }> {
  const quem = await daUnidade(db, ator, "financeiro.ver");
  const importacaoId = idDeTexto(texto);
  const a = importacaoId
    ? (await sql<{ arquivo: Buffer; formato: string; nome: string | null }>`SELECT arquivo, formato, nome FROM fin_extrato_importacao WHERE id = ${importacaoId} AND unidade_id = ${quem.unidadeId}`.execute(db)).rows[0]
    : undefined;
  if (!a) throw new ErroDeRegra("nao_encontrado", "Extrato não encontrado.");
  return { conteudo: a.arquivo, tipo: a.formato === "ofx" ? "application/x-ofx" : "text/csv", nome: a.nome ?? `extrato-${importacaoId}.${a.formato}` };
}

// ---------------------------------------------------------------- estornar (desfazer uma importação errada)

const esquemaEstornar = z.object({ importacaoId: id("Importação"), motivo: texto("Motivo", 3, 300) }).strict();

/**
 * Desfaz uma importação errada (o arquivo da conta errada, o período errado): um registro novo, uma vez, com motivo, quem e
 * quando (M2 da revisão do PR 787; D106). Nada se apaga: as linhas continuam gravadas, mas deixam de valer para tudo (a
 * conciliação do PR 14 inclusive) e não ocupam mais o identificador, para o arquivo certo entrar depois.
 */
export async function estornarImportacaoDoExtrato(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
): Promise<ImportacaoDoExtrato & { incompletas: number[]; naoConferidas: number[]; aviso: string | null }> {
  const quem = await daUnidade(db, ator, "financeiro.gerenciar");
  const d = validar(esquemaEstornar, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_extrato:${quem.unidadeId}`}))`.execute(trx);
      const i = (await sql<{ id: number; estornada: boolean }>`
        SELECT i.id, EXISTS (SELECT 1 FROM fin_extrato_estorno e WHERE e.importacao_id = i.id) AS estornada
        FROM fin_extrato_importacao i WHERE i.id = ${d.importacaoId} AND i.unidade_id = ${quem.unidadeId}`.execute(trx)).rows[0];
      if (!i) throw new ErroDeRegra("nao_encontrado", "Importação não encontrada.");
      if (i.estornada) throw new ErroDeRegra("conflito", "Esta importação já foi estornada.");
      // Linha conciliada em vigor (PR 14, migração 0239): desfaça a conciliação antes. Sob a mesma trava da conciliação; o banco
      // confere de novo no gatilho do estorno.
      const conc = (
        await sql<{ n: number; aportes: number }>`
          SELECT count(*)::int AS n, count(*) FILTER (WHERE v.tipo = 'aporte_socio')::int AS aportes
          FROM fin_extrato_linha l JOIN fin_conciliacao_linha cl ON cl.linha_id = l.id JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id
          WHERE l.importacao_id = ${i.id}`.execute(trx)
      ).rows[0]!;
      const conciliadas = conc.n;
      if (conciliadas) {
        const quantas = conciliadas === 1 ? "1 linha conciliada" : `${conciliadas} linhas conciliadas`;
        // A conciliação do aporte do sócio só um sócio desfaz; para quem não vê o movimento dos sócios, sem dizer o que é (L4 da
        // revisão do PR 802).
        if (conc.aportes && !pode(quem.cargoAtivo, "financeiro.socios"))
          throw new ErroDeRegra("conflito", `A importação tem ${quantas}: um sócio precisa desfazer a conciliação antes de estornar.`);
        throw new ErroDeRegra("conflito", `A importação tem ${quantas}: desfaça ${conciliadas === 1 ? "a conciliação" : "as conciliações"} antes de estornar.`);
      }
      await sql`INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES (${i.id}, ${d.motivo}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: ALVO,
        alvoId: i.id,
        detalhes: { operacao: "estornar_importacao_do_extrato", motivo: d.motivo },
        ip: quem.ip,
      });
      // As outras importações da conta que tinham linhas desta (contadas como "já importadas" ou divergentes): o arquivo delas é
      // lido de novo e, se alguma linha ficou sem uma que vale, a pessoa é avisada para enviar de novo (o reenvio completa). A que
      // não deu para ler de novo também entra no aviso (L3 da revisão do PR 787: nada pula em silêncio).
      const { incompletas, naoConferidas } = await incompletasDepoisDoEstorno(trx, quem.unidadeId, i.id);
      const lista = (x: number[]) => (x.length === 1 ? `${x[0]}` : `${x.slice(0, -1).join(", ")} e ${x[x.length - 1]}`);
      const partes = [
        incompletas.length === 0
          ? null
          : incompletas.length === 1
            ? `A importação ${incompletas[0]} tinha linhas desta. Envie de novo esse arquivo para completar.`
            : `As importações ${lista(incompletas)} tinham linhas desta. Envie de novo esses arquivos para completar.`,
        naoConferidas.length === 0
          ? null
          : naoConferidas.length === 1
            ? `Não deu para ler de novo o arquivo da importação ${naoConferidas[0]}: confira se ela ficou incompleta e, se ficou, envie o arquivo de novo.`
            : `Não deu para ler de novo os arquivos das importações ${lista(naoConferidas)}: confira se elas ficaram incompletas e, se ficaram, envie os arquivos de novo.`,
      ].filter((x): x is string => x !== null);
      const aviso = partes.length ? partes.join(" ") : null;
      return { ...(await importacoes(trx, quem.unidadeId, { id: i.id }))[0]!, incompletas, naoConferidas, aviso };
    });
  } catch (e) {
    traduzir(e);
  }
}

/**
 * As outras importações da conta que tinham linhas da estornada e ficaram incompletas (o arquivo delas tem linha que não tem mais
 * uma linha que vale). Leves da revisão do PR 787: L1, a que tinha divergência entra mesmo sem o período cruzar (a linha divergente
 * tem outro dia); L2, o arquivo de cada uma é trazido à parte, uma de cada vez (até 5 MB cada, nunca todos juntos na memória); L3,
 * a que não dá para ler de novo (o modelo de colunas sumiu, o leitor mudou) não pula em silêncio: vai em `naoConferidas`.
 */
async function incompletasDepoisDoEstorno(trx: Banco, unidadeId: number, estornadaId: number): Promise<{ incompletas: number[]; naoConferidas: number[] }> {
  const candidatas = (
    await sql<{ id: number; formato: string; modelo_id: number | null; conta_id: number }>`
      SELECT o.id, o.formato, o.modelo_id, o.conta_id
      FROM fin_extrato_importacao e JOIN fin_extrato_importacao o ON o.conta_id = e.conta_id AND o.id <> e.id
      WHERE e.id = ${estornadaId}
        AND ((o.inicio <= e.fim AND o.fim >= e.inicio AND o.linhas_ja_importadas > 0) OR o.linhas_divergentes > 0)
        AND NOT EXISTS (SELECT 1 FROM fin_extrato_estorno x WHERE x.importacao_id = o.id)
      ORDER BY o.id`.execute(trx)
  ).rows;
  const saida = { incompletas: [] as number[], naoConferidas: [] as number[] };
  if (!candidatas.length) return saida;
  const amanha = await amanhaNaLoja(trx, unidadeId);
  for (const c of candidatas) {
    let lido: ExtratoLido;
    try {
      const arquivo = (await sql<{ arquivo: Buffer }>`SELECT arquivo FROM fin_extrato_importacao WHERE id = ${c.id}`.execute(trx)).rows[0]!.arquivo;
      if (c.formato === "ofx") lido = lerOfx(arquivo, amanha);
      else {
        const modelo = (await modelosDaLoja(trx, unidadeId, c.modelo_id!))[0];
        if (!modelo) throw new Error("modelo de colunas não encontrado");
        lido = lerCsvDoExtrato(arquivo, modelo, amanha);
      }
    } catch (e) {
      // Um erro do banco (a conexão, a trava) sobe; o arquivo que não lê mais (regra nova do leitor, o modelo sumiu) vai no aviso.
      if ((e as { code?: string }).code) throw e;
      saida.naoConferidas.push(c.id);
      continue;
    }
    if ((await classificar(trx, c.conta_id, lido.linhas)).novas.length) saida.incompletas.push(c.id);
  }
  return saida;
}
