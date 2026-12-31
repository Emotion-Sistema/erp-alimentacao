/**
 * Migração 0232 (importar o extrato do banco; E30 PR 13; decisão 0079), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Ida e volta sem dados, com a volta EXATA (o retrato do banco inteiro igual ao de antes); as regras por SQL
 * direto, nos papéis de verdade (`erp_app` e `erp_worker`, com as permissões da implantação): o resumo do arquivo e a chave da
 * linha são do banco; a conta é de banco, ativa e da loja; o mesmo arquivo e a mesma conta no banco não entram em outra conta;
 * a linha só junto da importação, da conta dela e dentro do período; as linhas batem com as "novas" (também com SET
 * CONSTRAINTS ALL IMMEDIATE); a mesma linha não entra duas vezes; só READ COMMITTED; por coluna; o worker não grava; nada muda
 * nem se apaga; a volta recusada com dados (também com uma importação gravada ao mesmo tempo). Só dados fictícios.
 */
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0232");
const existe = async (nome: string) => (await q<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [nome]))[0]!.t !== null;

async function comoPapel<T>(papel: string, fn: (x: pg.Client) => Promise<T>): Promise<T> {
  const u = new globalThis.URL(URL);
  u.searchParams.set("options", `-c role=${papel}`);
  const x = new pg.Client({ connectionString: u.href });
  await x.connect();
  try {
    return await fn(x);
  } finally {
    await x.end();
  }
}
async function numaTransacao<T>(x: Pick<pg.Client, "query">, fn: () => Promise<T>, inicio = "BEGIN"): Promise<T> {
  await x.query(inicio);
  try {
    const r = await fn();
    await x.query("COMMIT");
    return r;
  } catch (e) {
    await x.query("ROLLBACK");
    throw e;
  }
}

let n = 0;
async function base() {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M232') RETURNING id", [`Empresa M232 ${s} ${randomUUID()}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M232 ${s}`]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m232.${s}.${randomUUID().slice(0, 6)}`]))[0]!.id;
  const conta = async (tipo = "banco", ativa = true) =>
    (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, ativa, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id", [unidade, tipo, `Conta ${tipo} ${++n}`, ativa, pessoa]))[0]!.id;
  return { unidade, pessoa, conta };
}
type Base = Awaited<ReturnType<typeof base>>;

const HOJE = "(now() AT TIME ZONE 'America/Sao_Paulo')::date";
const dia = async (menos: number) => (await q<{ d: string }>(`SELECT to_char(${HOJE} - $1::int, 'YYYY-MM-DD') AS d`, [menos]))[0]!.d;

type Linha = { dia: string; valor: number; descricao?: string; identificador?: string | null; ordem?: number | null };
/** Uma importação como a gestão grava: a importação e as linhas novas, numa transação. */
async function importar(
  x: Pick<pg.Client, "query">,
  b: Base,
  o: { conta: number; arquivo?: string; linhas: Linha[]; novas?: number; contaNoBanco?: string | null; inicio?: string; fim?: string; imediato?: boolean; depois?: (id: number) => Promise<void>; inicioDaTransacao?: string },
): Promise<number> {
  return numaTransacao(
    x,
    async () => {
      const dias = o.linhas.map((l) => l.dia).sort();
      const id = (
        await x.query<{ id: number }>(
          `INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, arquivo, conta_no_banco, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por)
           VALUES ($1, $2, 'ofx', $3, $4, $5, $6, $7, $8, 0, 0, 0, $9) RETURNING id`,
          [b.unidade, o.conta, Buffer.from(o.arquivo ?? `OFX ${randomUUID()}`), o.contaNoBanco ?? null, o.inicio ?? dias[0], o.fim ?? dias[dias.length - 1], Math.max(o.linhas.length, o.novas ?? 0, 1), o.novas ?? o.linhas.length, b.pessoa],
        )
      ).rows[0]!.id;
      if (o.imediato) await x.query("SET CONSTRAINTS ALL IMMEDIATE");
      let i = 0;
      for (const l of o.linhas)
        await x.query("INSERT INTO fin_extrato_linha (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, identificador, ordem) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)", [
          id,
          o.conta,
          ++i,
          l.dia,
          l.valor,
          l.descricao ?? "LANCAMENTO",
          l.identificador === undefined ? `F${randomUUID()}` : l.identificador,
          l.identificador === null ? (l.ordem ?? 1) : (l.ordem ?? null),
        ]);
      await o.depois?.(id);
      return id;
    },
    o.inicioDaTransacao,
  );
}

describe("migração 0232: importar o extrato do banco", () => {
  it("ida e volta sem dados: a volta deixa o banco exatamente como antes", { timeout: 180_000 }, async () => {
    expect(await existe("fin_extrato_importacao")).toBe(false);
    const antes = await retratoDoBanco(URL);
    await ida();
    for (const t of ["fin_extrato_modelo", "fin_extrato_importacao", "fin_extrato_linha"]) expect(await existe(t), t).toBe(true);
    expect(await reverterUltima(URL, calado)).toBe("0232");
    expect(await retratoDoBanco(URL)).toEqual(antes);
    await ida();
  });

  it("a chave da linha: o identificador do banco; sem ele, dia, valor, ordem e descrição", async () => {
    expect(await q("SELECT fin_extrato_chave('ABC', '2026-03-02', -100, 'X', NULL) AS a, fin_extrato_chave(NULL, '2026-03-02', -100, 'TARIFA X', 2) AS b")).toEqual([{ a: "id|ABC", b: "sem|9557|-100|2|TARIFA X" }]);
  });

  it("regras por SQL direto, nos papéis de verdade", { timeout: 120_000 }, async () => {
    const b = await base();
    const outra = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const banco = await b.conta();
    const cofre = await b.conta("cofre");
    const cartao = await b.conta("cartao_credito");
    const desativada = await b.conta("banco", false);
    const daOutra = await outra.conta();
    const [ontem, anteontem] = [await dia(1), await dia(2)];
    const certo = { conta: banco, linhas: [{ dia: ontem, valor: 1500 }, { dia: anteontem, valor: -320 }] };

    await comoPapel("erp_app", async (x) => {
      // A conta: de banco, ativa e da loja.
      await expect(importar(x, b, { ...certo, conta: cofre })).rejects.toThrow(/só em conta de banco/);
      await expect(importar(x, b, { ...certo, conta: cartao })).rejects.toThrow(/só em conta de banco/);
      await expect(importar(x, b, { ...certo, conta: desativada })).rejects.toThrow(/desativada/);
      await expect(importar(x, b, { ...certo, conta: daOutra })).rejects.toThrow(/Conta não encontrada/);
      // As datas: de 2020 até amanhã.
      await expect(importar(x, b, { ...certo, inicio: "2019-12-31" })).rejects.toThrow(/fora do permitido/);
      await expect(importar(x, b, { ...certo, fim: await dia(-2) })).rejects.toThrow(/fora do permitido/);
      // As linhas batem com as novas: a mais (também antecipando a conferência), a menos; fora do período; de outra conta.
      await expect(importar(x, b, { ...certo, novas: 1 })).rejects.toThrow(/não batem com a importação/);
      await expect(importar(x, b, { ...certo, novas: 1, imediato: true })).rejects.toThrow(/não batem com a importação/);
      // Antecipar a conferência DEPOIS das linhas certas e acrescentar mais uma: recusada pelo comando (não só no fim).
      await expect(
        importar(x, b, {
          ...certo,
          depois: async (id) => {
            await x.query("SET CONSTRAINTS ALL IMMEDIATE");
            await x.query("INSERT INTO fin_extrato_linha (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, identificador) VALUES ($1, $2, 9, $3, 7, 'A MAIS', 'EXTRA')", [id, banco, ontem]);
          },
        }),
      ).rejects.toThrow(/não batem com a importação/);
      await expect(importar(x, b, { ...certo, novas: 3 })).rejects.toThrow(/não batem com a importação/);
      await expect(importar(x, b, { ...certo, inicio: ontem })).rejects.toThrow(/fora do período da importação/);
      const outraConta = await b.conta();
      await expect(
        importar(x, b, { ...certo, novas: 3, depois: (id) => x.query("INSERT INTO fin_extrato_linha (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, identificador) VALUES ($1, $2, 9, $3, 1, 'X', 'Y')", [id, outraConta, ontem]).then(() => undefined) }),
      ).rejects.toThrow(/da conta da importação/);
      // Só READ COMMITTED.
      await expect(importar(x, b, { ...certo, inicioDaTransacao: "BEGIN ISOLATION LEVEL SERIALIZABLE" })).rejects.toThrow(/só é importado em READ COMMITTED/);
      // O certo entra; o resumo e a chave são do banco.
      const arquivo = `OFX fictício ${randomUUID()}`;
      const doI1 = [{ dia: ontem, valor: 1500, identificador: "I1A" }, { dia: anteontem, valor: -320, identificador: "I1B" }];
      const i1 = await importar(x, b, { ...certo, linhas: doI1, arquivo, contaNoBanco: "999/0001/1" });
      expect((await x.query("SELECT sha256 FROM fin_extrato_importacao WHERE id = $1", [i1])).rows[0]).toEqual({ sha256: createHash("sha256").update(arquivo).digest("hex") });
      // A linha depois, noutra transação: recusada.
      await expect(
        numaTransacao(x, () => x.query("INSERT INTO fin_extrato_linha (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, identificador) VALUES ($1, $2, 3, $3, 5, 'DEPOIS', 'Z1')", [i1, banco, ontem])),
      ).rejects.toThrow(/entram junto da importação/);
      // O mesmo arquivo de novo na mesma conta; em outra conta da loja; a outra conta no banco aqui; esta conta no banco em outra.
      // O mesmo arquivo de novo sem nenhuma linha que falte: recusado no fim da transação (D106).
      await expect(importar(x, b, { conta: banco, arquivo, linhas: [], inicio: ontem, fim: ontem })).rejects.toThrow(/Este arquivo já foi importado nesta conta/);
      const segunda = await b.conta();
      await expect(importar(x, b, { ...certo, conta: segunda, arquivo })).rejects.toThrow(/já foi importado na conta/);
      await expect(importar(x, b, { ...certo, contaNoBanco: "999/0001/2" })).rejects.toThrow(/é de outra conta no banco/);
      await expect(importar(x, b, { ...certo, conta: segunda, contaNoBanco: "999/0001/1" })).rejects.toThrow(/já entra na conta/);
      // A mesma linha (o mesmo identificador; sem ele, o mesmo dia, valor, ordem e descrição) não entra duas vezes.
      await importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: -10, identificador: "DUP" }, { dia: ontem, valor: -10, identificador: null, descricao: "TARIFA" }] });
      await expect(importar(x, b, { conta: banco, linhas: [{ dia: anteontem, valor: 99, identificador: "DUP" }] })).rejects.toThrow(/A linha 1 do arquivo já está nesta conta/);
      await expect(importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: -10, identificador: null, descricao: "TARIFA" }] })).rejects.toThrow(/já está nesta conta/);
      // Duas vezes no mesmo comando: a segunda vê a primeira.
      await expect(importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: 5, identificador: "DOIS" }, { dia: ontem, valor: 5, identificador: "DOIS" }] })).rejects.toThrow(/A linha 2 do arquivo já está nesta conta/);
      await importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: -10, identificador: null, descricao: "TARIFA", ordem: 2 }] });
      // A descrição sem espaço sobrando e sem caractere de controle (a chave usa o texto como está); a ordem só sem identificador.
      for (const descricao of [" X", "X ", "A  B", "A\tB"]) await expect(importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: 1, descricao }] }), JSON.stringify(descricao)).rejects.toThrow(/fin_extrato_linha_descricao_check/);
      await expect(importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: 1, identificador: "I", ordem: 1 }] })).rejects.toThrow(/fin_extrato_linha_ordem/);
      await expect(importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: 0 }] })).rejects.toThrow(/fin_extrato_linha_valor_centavos_check/);
      // Por coluna: ninguém escolhe o número, a hora, o resumo nem a chave.
      await expect(
        x.query("INSERT INTO fin_extrato_importacao (id, unidade_id, conta_id, formato, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por) OVERRIDING SYSTEM VALUE VALUES (99999, $1, $2, 'ofx', 'x', $3, $3, 1, 0, 0, 0, 0, $4)", [b.unidade, banco, ontem, b.pessoa]),
      ).rejects.toThrow(/permission denied/);
      await expect(
        x.query("INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por, em) VALUES ($1, $2, 'ofx', 'x', $3, $3, 1, 0, 0, 0, 0, $4, now())", [b.unidade, banco, ontem, b.pessoa]),
      ).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_extrato_linha (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, chave) VALUES (1, 1, 1, now(), 1, 'x', 'x')")).rejects.toThrow(/permission denied|non-DEFAULT value into column "chave"/);
      await expect(x.query("INSERT INTO fin_extrato_linha (id, importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao) OVERRIDING SYSTEM VALUE VALUES (99999, 1, 1, 1, now(), 1, 'x')")).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_extrato_modelo (unidade_id, nome, separador, codificacao, linhas_antes, formato_data, decimal, coluna_data, coluna_descricao, coluna_valor, por, em) VALUES ($1, 'M', ';', 'utf-8', 0, 'dd/mm/aaaa', ',', 'D', 'H', 'V', $2, now())", [b.unidade, b.pessoa])).rejects.toThrow(/permission denied/);
      // O modelo: valor numa coluna OU entrada e saída; o CSV precisa dele; o de outra loja, não (numa conta sem OFX no período).
      const contaCsv = await b.conta();
      await expect(x.query("INSERT INTO fin_extrato_modelo (unidade_id, nome, separador, codificacao, linhas_antes, formato_data, decimal, coluna_data, coluna_descricao, coluna_valor, coluna_entrada, por) VALUES ($1, 'M1', ';', 'utf-8', 0, 'dd/mm/aaaa', ',', 'D', 'H', 'V', 'E', $2)", [b.unidade, b.pessoa])).rejects.toThrow(/fin_extrato_modelo_valor/);
      const modeloDeFora = (await x.query<{ id: number }>("INSERT INTO fin_extrato_modelo (unidade_id, nome, separador, codificacao, linhas_antes, formato_data, decimal, coluna_data, coluna_descricao, coluna_valor, por) VALUES ($1, 'Fora', ';', 'utf-8', 0, 'dd/mm/aaaa', ',', 'D', 'H', 'V', $2) RETURNING id", [outra.unidade, outra.pessoa])).rows[0]!.id;
      await expect(x.query("INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por) VALUES ($1, $2, 'csv', 'x', $3, $3, 1, 0, 0, 0, 0, $4)", [b.unidade, contaCsv, ontem, b.pessoa])).rejects.toThrow(/fin_extrato_importacao_modelo/);
      await expect(x.query("INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, modelo_id, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por) VALUES ($1, $2, 'csv', $5, 'y', $3, $3, 1, 0, 0, 0, 0, $4)", [b.unidade, contaCsv, ontem, b.pessoa, modeloDeFora])).rejects.toThrow(/Modelo de colunas não encontrado/);
      // OFX e CSV do mesmo período na mesma conta (M1): recusado, com o período e o formato do que já está.
      const modelo = (await x.query<{ id: number }>("INSERT INTO fin_extrato_modelo (unidade_id, nome, separador, codificacao, linhas_antes, formato_data, decimal, coluna_data, coluna_descricao, coluna_valor, por) VALUES ($1, 'Daqui', ';', 'utf-8', 0, 'dd/mm/aaaa', ',', 'D', 'H', 'V', $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
      const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
      await expect(x.query("INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, modelo_id, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por) VALUES ($1, $2, 'csv', $5, 'z', $3, $3, 1, 0, 1, 0, 0, $4)", [b.unidade, banco, ontem, b.pessoa, modelo])).rejects.toThrow(
        `Esta conta já tem extrato de ${ddmm(anteontem)} a ${ddmm(ontem)} em OFX. Importe no mesmo formato.`,
      );
      // O estorno: por coluna, uma vez, com motivo; a importação estornada solta o arquivo e as chaves (a geração seguinte).
      await expect(x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por, em) VALUES ($1, 'Errado', $2, now())", [i1, b.pessoa])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, '', $2)", [i1, b.pessoa])).rejects.toThrow(/fin_extrato_estorno_motivo_check/);
      await numaTransacao(x, () => x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, 'Arquivo errado', $2)", [i1, b.pessoa]));
      await expect(x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, 'De novo', $2)", [i1, b.pessoa])).rejects.toThrow(/fin_extrato_estorno_pkey/);
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES (999999, 'Nada', $1)", [b.pessoa]), "BEGIN ISOLATION LEVEL SERIALIZABLE")).rejects.toThrow(/READ COMMITTED/);
      const i2 = await importar(x, b, { ...certo, linhas: doI1, arquivo, contaNoBanco: "999/0001/1" });
      expect((await x.query("SELECT geracao FROM fin_extrato_importacao WHERE id = $1", [i2])).rows[0]).toEqual({ geracao: 1 });
      expect((await x.query("SELECT identificador, geracao FROM fin_extrato_linha WHERE identificador IN ('I1A', 'I1B') ORDER BY id")).rows).toEqual([
        { identificador: "I1A", geracao: 0 },
        { identificador: "I1B", geracao: 0 },
        { identificador: "I1A", geracao: 1 },
        { identificador: "I1B", geracao: 1 },
      ]);
      // Com a de agora valendo, a mesma chave não entra de novo.
      await expect(importar(x, b, { conta: banco, linhas: [{ dia: ontem, valor: 1500, identificador: "I1A" }] })).rejects.toThrow(/já está nesta conta/);
      await expect(x.query("INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por, geracao) VALUES ($1, $2, 'ofx', 'g', $3, $3, 1, 0, 1, 0, 0, $4, 5)", [b.unidade, banco, ontem, b.pessoa])).rejects.toThrow(/permission denied/);
    });
    // As linhas que valem: sem as da importação estornada (as duas do i1 continuam gravadas).
    expect(await q("SELECT (SELECT count(*)::int FROM fin_extrato_linha WHERE conta_id = $1) AS todas, (SELECT count(*)::int FROM fin_extrato_linha_valida WHERE conta_id = $1) AS valem", [banco])).toEqual([{ todas: 7, valem: 5 }]);
    // O worker não lê nem grava nada do extrato (L6).
    await comoPapel("erp_worker", async (x) => {
      for (const t of ["fin_extrato_modelo", "fin_extrato_importacao", "fin_extrato_estorno", "fin_extrato_linha", "fin_extrato_linha_valida"])
        await expect(x.query(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(/permission denied/);
      await expect(importar(x, b, { ...certo, arquivo: "do worker" })).rejects.toThrow(/permission denied/);
    });
    // E nenhum privilégio de gravar, em nenhuma coluna (a recusa acima viria também da leitura que o gatilho faz).
    expect(
      await q(
        "SELECT t, has_any_column_privilege('erp_worker', t, 'INSERT') AS insere, has_any_column_privilege('erp_worker', t, 'UPDATE') AS muda, has_any_column_privilege('erp_worker', t, 'SELECT') AS le FROM unnest($1::text[]) AS t",
        [["fin_extrato_modelo", "fin_extrato_importacao", "fin_extrato_estorno", "fin_extrato_linha", "fin_extrato_linha_valida"]],
      ),
    ).toEqual(["fin_extrato_modelo", "fin_extrato_importacao", "fin_extrato_estorno", "fin_extrato_linha", "fin_extrato_linha_valida"].map((t) => ({ t, insere: false, muda: false, le: false })));
    // Até 20 importações por dia na loja (L7): a loja nova recebe 20; a 21ª é recusada.
    const l7 = await base();
    const contaL7 = await l7.conta();
    await comoPapel("erp_app", async (x) => {
      for (let k = 0; k < 20; k++) await importar(x, l7, { conta: contaL7, linhas: [{ dia: ontem, valor: k + 1 }] });
      await expect(importar(x, l7, { conta: contaL7, linhas: [{ dia: ontem, valor: 99 }] })).rejects.toThrow(/Limite de 20 importações de extrato por dia/);
    });
    // Nada muda nem se apaga.
    for (const [t, set] of [
      ["fin_extrato_modelo", "nome = 'Outro'"],
      ["fin_extrato_importacao", "linhas_novas = 0"],
      ["fin_extrato_estorno", "motivo = 'Outro'"],
      ["fin_extrato_linha", "descricao = 'Outra'"],
    ] as const) {
      await expect(q(`UPDATE ${t} SET ${set}`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`DELETE FROM ${t}`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`TRUNCATE ${t} CASCADE`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
    }
  });

  it("a volta é recusada com dados", { timeout: 60_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0232 não volta/);
    expect(await existe("fin_extrato_importacao")).toBe(true);
  });

  it("num banco sem dados, uma importação gravada ao mesmo tempo faz a volta esperar e ser recusada", { timeout: 120_000 }, async () => {
    await recomecar();
    const b = await base();
    const banco = await b.conta();
    const ontem = await dia(1);
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query(
        "INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por) VALUES ($1, $2, 'ofx', 'x', $3, $3, 1, 0, 1, 0, 0, $4)",
        [b.unidade, banco, ontem, b.pessoa],
      );
      const volta = reverterUltima(URL, calado);
      await new Promise((r) => setTimeout(r, 700));
      await outra.query("COMMIT");
      await expect(volta).rejects.toThrow(/A 0232 não volta/);
    } finally {
      await outra.end();
    }
    expect(await existe("fin_extrato_importacao")).toBe(true);
  });
});
