/**
 * Migração 0239 (a conciliação do extrato; E30 PR 14; decisão 0079), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Antes da ida, um extrato, um pagamento e um valor a receber FICTÍCIOS já gravados (a ida não muda nada deles e
 * eles se conciliam depois); ida e volta sem dados com o retrato do banco inteiro igual (as regras do estorno da importação e do
 * pagamento voltam exatamente como estavam); as regras por SQL direto, nos papéis de verdade (`erp_app` e `erp_worker`, com as
 * permissões da implantação): tudo junto, na mesma transação; a linha que vale, da loja; os valores e os itens conferidos (também
 * com SET CONSTRAINTS ALL IMMEDIATE); a linha, o pagamento e o valor a receber em uma só conciliação em vigor (a geração);
 * desfazer libera; o estorno da importação e o do pagamento conciliados, recusados; só READ COMMITTED; por coluna; o worker não lê
 * nem grava; nada muda nem se apaga; a volta recusada com dados (também com uma conciliação gravada ao mesmo tempo).
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, c, q, idaSoDela: ida, recomecar, semGatilhos } = bancoDaMigracao("0239");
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
const HOJE = "(now() AT TIME ZONE 'America/Sao_Paulo')::date";
const dia = async (menos: number) => (await q<{ d: string }>(`SELECT to_char(${HOJE} - $1::int, 'YYYY-MM-DD') AS d`, [menos]))[0]!.d;

/** Uma loja com uma pessoa e as contas dela; o extrato, o pagamento e o valor a receber fictícios, como as migrações de antes gravam. */
async function base() {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M239') RETURNING id", [`Empresa M239 ${s} ${randomUUID()}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M239 ${s}`]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m239.${s}.${randomUUID().slice(0, 6)}`]))[0]!.id;
  const conta = async (tipo = "banco") =>
    (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $4) RETURNING id", [unidade, tipo, `Conta ${tipo} ${++n}`, pessoa]))[0]!.id;
  /** Uma importação com as linhas (valores em centavos), como a gestão grava (0232). Devolve a importação e os ids das linhas. */
  const extrato = async (contaId: number, valores: { dia: string; valor: number }[]) => {
    const dias = valores.map((v) => v.dia).sort();
    return numaTransacao(c, async () => {
      const id = (
        await q<{ id: number }>(
          `INSERT INTO fin_extrato_importacao (unidade_id, conta_id, formato, arquivo, inicio, fim, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, por)
           VALUES ($1, $2, 'ofx', $3, $4, $5, $6, $6, 0, 0, 0, $7) RETURNING id`,
          [unidade, contaId, Buffer.from(`OFX ${randomUUID()}`), dias[0], dias[dias.length - 1], valores.length, pessoa],
        )
      )[0]!.id;
      const linhas: number[] = [];
      let k = 0;
      for (const v of valores)
        linhas.push(
          (
            await q<{ id: number }>("INSERT INTO fin_extrato_linha (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, identificador) VALUES ($1, $2, $3, $4, $5, 'FICTICIO', $6) RETURNING id::int AS id", [
              id,
              contaId,
              ++k,
              v.dia,
              v.valor,
              `F${randomUUID()}`,
            ])
          )[0]!.id,
        );
      return { importacao: id, linhas };
    });
  };
  /** Um pagamento (baixa) de uma conta a pagar, gravado por fora das regras (só o dado fictício; a conciliação é que se testa). */
  const pagamento = async (contaFinanceira: number, d: string, total: { principal: number; juros?: number; desconto?: number }) => {
    const cat = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
    // A conta, a versão e o pagamento numa transação só, com os gatilhos desligados (as regras de antes conferem cada passo).
    const conta = await numaTransacao(c, async () => {
      await q("SET LOCAL session_replication_role = replica");
      const id = (await q<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [unidade, pessoa]))[0]!.id;
      await q(
        `INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por)
         VALUES ($1, 1, $2, 'Conta fictícia', date_trunc('month', $3::date)::date, $4, 1, $5, $6)`,
        [id, cat, d, total.principal, `m239-${randomUUID()}`, pessoa],
      );
      await q(
        `INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, juros_centavos, desconto_centavos, chave, por)
         VALUES ($1, 1, 1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, contaFinanceira, d, total.principal, total.juros ?? 0, total.desconto ?? 0, `m239-${randomUUID()}`, pessoa],
      );
      return id;
    });
    return (await q<{ id: number }>("SELECT id::int AS id FROM fin_conta_pagar_baixa WHERE conta_id = $1", [conta]))[0]!.id;
  };
  /** Um valor a receber fictício (sem taxa cadastrada: o previsto vazio), gravado por fora das regras. */
  const recebivel = async (bruto: number, d: string) => {
    const fato = 1_000_000 + ++n;
    await semGatilhos(
      `INSERT INTO fin_recebivel (unidade_id, fato, fato_id, lancamento_id, maquininha, forma, dia_da_venda, dia_do_fato, bruto_centavos)
       VALUES ($1, 'pagamento', $2, 1, 'online', 'credito', $3, $3, $4)`,
      [unidade, fato, d, bruto],
    );
    const id = (await q<{ id: number }>("SELECT id::int AS id FROM fin_recebivel WHERE fato = 'pagamento' AND fato_id = $1", [fato]))[0]!.id;
    await semGatilhos("INSERT INTO fin_recebivel_previsto (recebivel_id, versao) VALUES ($1, 1)", [id]);
    return id;
  };
  /** Um aporte do sócio que entrou nesta conta, gravado por fora das regras (a pessoa da base é sócia da loja aqui). */
  const aporte = async (contaFinanceira: number, d: string, valor: number, tipo = "aporte") => {
    const chave = `m239-${randomUUID()}`;
    await semGatilhos(
      "INSERT INTO fin_socio_movimento (unidade_id, socio_id, tipo, valor_centavos, dia, conta_financeira_id, descricao, chave, por) VALUES ($1, $2, $3, $4, $5, $6, 'Aporte fictício', $7, $2)",
      [unidade, pessoa, tipo, valor, d, contaFinanceira, chave],
    );
    return (await q<{ id: number }>("SELECT id FROM fin_socio_movimento WHERE chave = $1", [chave]))[0]!.id;
  };
  /** A pessoa vira sócia (gerente geral) da loja: o banco confere quem concilia o aporte. */
  const socia = () => q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'gerente_geral', $2)", [pessoa, unidade]);
  return { unidade, pessoa, conta, extrato, pagamento, recebivel, aporte, socia };
}
type Base = Awaited<ReturnType<typeof base>>;

/** Uma conciliação como a gestão grava: o cabeçalho, as linhas e os itens, numa transação. */
async function conciliar(
  x: Pick<pg.Client, "query">,
  b: Base,
  o: {
    tipo: string;
    linha: number;
    par?: number;
    baixas?: number[];
    recebiveis?: number[];
    aportes?: number[];
    itens?: number;
    extrato: number;
    sistema: number;
    observacao?: string | null;
    origem?: string;
    imediato?: boolean;
    depois?: (id: number) => Promise<void>;
    inicio?: string;
    semLinha?: boolean;
  },
): Promise<number> {
  return numaTransacao(
    x,
    async () => {
      const itens = [
        ...(o.baixas ?? []).map((id) => ["baixa_id", id] as const),
        ...(o.recebiveis ?? []).map((id) => ["recebivel_id", id] as const),
        ...(o.aportes ?? []).map((id) => ["socio_movimento_id", id] as const),
      ];
      const id = (
        await x.query<{ id: number }>(
          "INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::int AS id",
          [b.unidade, o.tipo, o.itens ?? itens.length, o.extrato, o.sistema, o.observacao === undefined && o.tipo === "deposito_cofre" ? "Envelopes do cofre" : (o.observacao ?? null), o.origem ?? "uma", b.pessoa],
        )
      ).rows[0]!.id;
      if (!o.semLinha) await x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'extrato')", [id, o.linha]);
      if (o.par) await x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'par')", [id, o.par]);
      if (o.imediato) await x.query("SET CONSTRAINTS ALL IMMEDIATE");
      for (const [coluna, item] of itens) await x.query(`INSERT INTO fin_conciliacao_item (conciliacao_id, ${coluna}) VALUES ($1, $2)`, [id, item]);
      await o.depois?.(id);
      return id;
    },
    o.inicio,
  );
}

describe("migração 0239: a conciliação do extrato", () => {
  it("ida e volta sem dados: a volta deixa o banco exatamente como antes", { timeout: 180_000 }, async () => {
    expect(await existe("fin_conciliacao")).toBe(false);
    const antes = await retratoDoBanco(URL);
    await ida();
    for (const t of ["fin_conciliacao", "fin_conciliacao_linha", "fin_conciliacao_item", "fin_conciliacao_desfeita", "fin_conciliacao_vigente"]) expect(await existe(t), t).toBe(true);
    expect(await reverterUltima(URL, calado)).toBe("0239");
    expect(await retratoDoBanco(URL)).toEqual(antes);
    // O "antes" pode vir do molde desfeito por esta mesma volta: confere também, por fora, que nada da 0239 ficou e que a regra do
    // estorno da importação é exatamente a da 0232 (o texto do arquivo dela).
    expect(await q("SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND (prosrc ILIKE '%conciliacao%' OR proname ILIKE '%conciliac%' OR proname LIKE 'fin_extrato_estorno_regra_%')")).toEqual([]);
    expect(await q("SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname ILIKE '%conciliac%'")).toEqual([]);
    const da0232 = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "migracoes", "0232_financeiro_importar_extrato.up.sql"), "utf8");
    const corpo = /CREATE FUNCTION fin_extrato_estorno_regra\(\)[^$]*\$\$([\s\S]*?)\$\$;/.exec(da0232)![1];
    expect((await q<{ s: string }>("SELECT prosrc AS s FROM pg_proc WHERE proname = 'fin_extrato_estorno_regra'"))[0]!.s).toBe(corpo);
  });

  it("com o extrato, o pagamento e o valor a receber gravados ANTES da ida: a ida não mexe neles, e eles se conciliam depois", { timeout: 120_000 }, async () => {
    const b = await base();
    const banco = await b.conta();
    const ontem = await dia(1);
    const e = await b.extrato(banco, [{ dia: ontem, valor: -12_000 }, { dia: ontem, valor: 500 }]);
    const baixa = await b.pagamento(banco, ontem, { principal: 12_000 });
    const rec = await b.recebivel(500, ontem);
    const retratar = () => q("SELECT (SELECT json_agg(l ORDER BY l.id) FROM fin_extrato_linha l) AS l, (SELECT json_agg(x ORDER BY x.id) FROM fin_conta_pagar_baixa x) AS b, (SELECT json_agg(r ORDER BY r.id) FROM fin_recebivel r) AS r");
    const dados = await retratar();
    await ida();
    expect(await retratar()).toEqual(dados);
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      await conciliar(x, b, { tipo: "baixa", linha: e.linhas[0]!, baixas: [baixa], extrato: -12_000, sistema: -12_000 });
      await conciliar(x, b, { tipo: "recebivel", linha: e.linhas[1]!, recebiveis: [rec], extrato: 500, sistema: 500 });
    });
    expect(await q("SELECT tipo, diferenca_centavos::int AS d FROM fin_conciliacao_vigente ORDER BY id")).toEqual([
      { tipo: "baixa", d: 0 },
      { tipo: "recebivel", d: 0 },
    ]);
  });

  it("regras por SQL direto, nos papéis de verdade", { timeout: 180_000 }, async () => {
    const b = await base();
    const outra = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const banco = await b.conta();
    const segundo = await b.conta();
    const ontem = await dia(1);
    const e = await b.extrato(banco, [
      { dia: ontem, valor: -15_200 },
      { dia: ontem, valor: 80_000 },
      { dia: ontem, valor: -50_000 },
      { dia: ontem, valor: 3_000 },
      { dia: ontem, valor: -1_000 },
    ]);
    const s = await b.extrato(segundo, [{ dia: ontem, valor: 50_000 }]);
    const deFora = await outra.extrato(await outra.conta(), [{ dia: ontem, valor: 1_000 }]);
    const estornada = await b.extrato(banco, [{ dia: await dia(2), valor: 777 }]);
    await q("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, 'Fictício', $2)", [estornada.importacao, b.pessoa]);
    const baixa = await b.pagamento(banco, ontem, { principal: 15_000, juros: 235, desconto: 35 });
    const daOutraConta = await b.pagamento(segundo, ontem, { principal: 1_000 });
    const rec = await b.recebivel(3_000, ontem);
    const [L0, L1, L2, L3, L4] = e.linhas as [number, number, number, number, number];

    await comoPapel("erp_app", async (x) => {
      // Tudo junto: sem a linha, recusada no fim; a linha noutra transação, recusada.
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: L1, extrato: 80_000, sistema: 80_000, semLinha: true })).rejects.toThrow(/não tem as linhas do extrato/);
      const id = await conciliar(x, b, { tipo: "deposito_cofre", linha: L1, extrato: 80_000, sistema: 80_000 });
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'par')", [id, s.linhas[0]]))).rejects.toThrow(/entram junto dela/);
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, baixa_id) VALUES ($1, $2)", [id, baixa]))).rejects.toThrow(/entram junto dela/);
      // A linha: que vale e da loja; a linha 'par' só na transferência.
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: deFora.linhas[0]!, extrato: 1_000, sistema: 1_000 })).rejects.toThrow(/Linha do extrato não encontrada/);
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: estornada.linhas[0]!, extrato: 777, sistema: 777 })).rejects.toThrow(/Linha do extrato não encontrada/);
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: L3, par: s.linhas[0], extrato: 3_000, sistema: 3_000 })).rejects.toThrow(/Só a transferência/);
      // O pagamento: o valor é o do banco (152,00 = 150,00 + 2,35 - 0,35); outro valor no cabeçalho, recusado.
      await expect(conciliar(x, b, { tipo: "baixa", linha: L0, baixas: [baixa], extrato: -15_200, sistema: -15_000, observacao: "Errado" })).rejects.toThrow(/Os valores não batem/);
      await expect(conciliar(x, b, { tipo: "baixa", linha: L0, baixas: [baixa], extrato: -15_000, sistema: -15_200, observacao: "Errado" })).rejects.toThrow(/Os valores não batem/);
      // Os itens: os que o cabeçalho diz (a menos, no fim; a mais, a cada comando, também depois de antecipar a conferência).
      await expect(conciliar(x, b, { tipo: "baixa", linha: L0, baixas: [baixa], itens: 2, extrato: -15_200, sistema: -15_200 })).rejects.toThrow(/Os itens não batem/);
      await expect(
        conciliar(x, b, {
          tipo: "baixa",
          linha: L4,
          baixas: [],
          itens: 1,
          extrato: -1_000,
          sistema: -1_000,
          depois: async (cid) => {
            await x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, baixa_id) VALUES ($1, $2)", [cid, daOutraConta]);
          },
        }),
      ).rejects.toThrow(/saiu de outra conta/);
      await expect(
        conciliar(x, b, {
          tipo: "baixa",
          linha: L0,
          baixas: [baixa],
          extrato: -15_200,
          sistema: -15_200,
          depois: async (cid) => {
            await x.query("SET CONSTRAINTS ALL IMMEDIATE");
            await x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, recebivel_id) VALUES ($1, $2)", [cid, rec]);
          },
        }),
      ).rejects.toThrow(/só entra numa conciliação de valores a receber|Os itens não batem/);
      await expect(
        conciliar(x, b, {
          tipo: "recebivel",
          linha: L3,
          recebiveis: [rec],
          extrato: 3_000,
          sistema: 3_000,
          depois: async () => {
            await x.query("SET CONSTRAINTS ALL IMMEDIATE");
            const outro = await b.recebivel(1, ontem);
            const cid = (await x.query<{ id: number }>("SELECT max(id)::int AS id FROM fin_conciliacao")).rows[0]!.id;
            await x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, recebivel_id) VALUES ($1, $2)", [cid, outro]);
          },
        }),
      ).rejects.toThrow(/Os itens não batem/);
      await expect(conciliar(x, b, { tipo: "recebivel", linha: L0, baixas: [baixa], extrato: -15_200, sistema: -15_200 })).rejects.toThrow(/só entra numa conciliação de pagamento/);
      // O depósito do cofre é entrada; a transferência, entre duas contas, com as pontas iguais; a diferença pede observação.
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: L2, extrato: -50_000, sistema: -50_000 })).rejects.toThrow(/é uma entrada/);
      await expect(conciliar(x, b, { tipo: "transferencia", linha: L2, par: L1, extrato: -50_000, sistema: -80_000, observacao: "Não bate" })).rejects.toThrow(/fin_conciliacao_sem_diferenca/);
      await expect(conciliar(x, b, { tipo: "transferencia", linha: L2, par: L4, extrato: -50_000, sistema: -1_000, observacao: "Não bate" })).rejects.toThrow(/fin_conciliacao_sem_diferenca/);
      // A outra ponta é a linha de verdade (o valor dela com o sinal trocado) e de outra conta.
      const outroValor = await b.extrato(segundo, [{ dia: ontem, valor: 40_000 }]);
      await expect(conciliar(x, b, { tipo: "transferencia", linha: L2, par: outroValor.linhas[0], extrato: -50_000, sistema: -50_000 })).rejects.toThrow(/Os valores não batem/);
      const mesmaConta = await b.extrato(banco, [{ dia: ontem, valor: 50_000 }]);
      await expect(conciliar(x, b, { tipo: "transferencia", linha: L2, par: mesmaConta.linhas[0], extrato: -50_000, sistema: -50_000 })).rejects.toThrow(/entre duas contas diferentes/);
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: L3, extrato: 3_000, sistema: 2_000, observacao: "Errado" })).rejects.toThrow(/fin_conciliacao_sem_diferenca/);
      await expect(conciliar(x, b, { tipo: "baixa", linha: L0, baixas: [baixa], extrato: -15_200, sistema: -15_200, origem: "exatos", depois: () => x.query("SELECT 1").then(() => undefined) })).resolves.toBeGreaterThan(0);
      await expect(conciliar(x, b, { tipo: "recebivel", linha: L3, recebiveis: [rec], extrato: 3_000, sistema: 2_900 })).rejects.toThrow(/fin_conciliacao_explica/);
      await expect(conciliar(x, b, { tipo: "recebivel", linha: L3, recebiveis: [rec], extrato: 3_000, sistema: 2_900, observacao: "Diferença", origem: "exatos" })).rejects.toThrow(/fin_conciliacao_exatos/);
      // Uma conciliação em vigor por linha, por pagamento e por valor a receber.
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: L1, extrato: 80_000, sistema: 80_000 })).rejects.toThrow(/A linha do extrato já está conciliada/);
      const novaLinha = await b.extrato(banco, [{ dia: ontem, valor: -15_200 }]);
      await expect(conciliar(x, b, { tipo: "baixa", linha: novaLinha.linhas[0]!, baixas: [baixa], extrato: -15_200, sistema: -15_200 })).rejects.toThrow(/O pagamento já está conciliado/);
      const tr = await conciliar(x, b, { tipo: "transferencia", linha: L2, par: s.linhas[0], extrato: -50_000, sistema: -50_000 });
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: s.linhas[0]!, extrato: 50_000, sistema: 50_000 })).rejects.toThrow(/A linha do extrato já está conciliada/);
      await conciliar(x, b, { tipo: "recebivel", linha: L3, recebiveis: [rec], extrato: 3_000, sistema: 3_000 });
      const outraEntrada = await b.extrato(banco, [{ dia: ontem, valor: 3_000 }]);
      await expect(conciliar(x, b, { tipo: "recebivel", linha: outraEntrada.linhas[0]!, recebiveis: [rec], extrato: 3_000, sistema: 3_000 })).rejects.toThrow(/O valor a receber já está conciliado/);
      // Desfazer: com motivo, uma vez; a linha fica livre (geração 1).
      await expect(x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES ($1, 'x', $2)", [tr, b.pessoa])).rejects.toThrow(/fin_conciliacao_desfeita_motivo_check/);
      await x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES ($1, 'Era outra coisa', $2)", [tr, b.pessoa]);
      await expect(x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES ($1, 'De novo', $2)", [tr, b.pessoa])).rejects.toThrow(/fin_conciliacao_desfeita_pkey/);
      await conciliar(x, b, { tipo: "deposito_cofre", linha: s.linhas[0]!, extrato: 50_000, sistema: 50_000 });
      expect((await x.query("SELECT geracao FROM fin_conciliacao_linha WHERE linha_id = $1 ORDER BY conciliacao_id", [s.linhas[0]])).rows).toEqual([{ geracao: 0 }, { geracao: 1 }]);
      // O estorno da importação com linha conciliada e o do pagamento conciliado: recusados.
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, 'Conta errada', $2)", [e.importacao, b.pessoa]))).rejects.toThrow(/tem linhas conciliadas/);
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, 'Conta errada', $2)", [s.importacao, b.pessoa]))).rejects.toThrow(/tem linhas conciliadas/);
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Errado', $2)", [baixa, b.pessoa]))).rejects.toThrow(/está conciliado com o extrato/);
      // O pagamento estornado não se concilia.
      await numaTransacao(x, () => x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Errado', $2)", [daOutraConta, b.pessoa]));
      const doSegundo = await b.extrato(segundo, [{ dia: ontem, valor: -1_000 }]);
      await expect(conciliar(x, b, { tipo: "baixa", linha: doSegundo.linhas[0]!, baixas: [daOutraConta], extrato: -1_000, sistema: -1_000 })).rejects.toThrow(/foi estornado/);
      // Só READ COMMITTED.
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: outraEntrada.linhas[0]!, extrato: 3_000, sistema: 3_000, inicio: "BEGIN ISOLATION LEVEL REPEATABLE READ" })).rejects.toThrow(/só se grava em READ COMMITTED/);
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES ($1, 'Outro nível', $2)", [id, b.pessoa]), "BEGIN ISOLATION LEVEL SERIALIZABLE")).rejects.toThrow(/só se desfaz em READ COMMITTED/);
      // Por coluna: ninguém escolhe o número, a hora, a diferença, o valor do item, a versão do previsto nem a geração.
      await expect(x.query("INSERT INTO fin_conciliacao (id, unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) OVERRIDING SYSTEM VALUE VALUES (999999, $1, 'deposito_cofre', 0, 1, 1, 'uma', $2)", [b.unidade, b.pessoa])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por, em) VALUES ($1, 'deposito_cofre', 0, 1, 1, 'uma', $2, now())", [b.unidade, b.pessoa])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel, geracao) VALUES (1, 1, 'extrato', 5)")).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, baixa_id, valor_centavos) VALUES (1, 1, 0)")).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, recebivel_id, previsto_versao) VALUES (1, 1, 1)")).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por, em) VALUES (1, 'Antes', 1, now())")).rejects.toThrow(/permission denied/);
      await expect(x.query("UPDATE fin_conciliacao SET observacao = 'mudou'")).rejects.toThrow(/permission denied/);
    });
    // O worker não lê nem grava nada da conciliação.
    await comoPapel("erp_worker", async (x) => {
      for (const t of ["fin_conciliacao", "fin_conciliacao_linha", "fin_conciliacao_item", "fin_conciliacao_desfeita", "fin_conciliacao_vigente"])
        await expect(x.query(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES (1, 'Worker', 1)")).rejects.toThrow(/permission denied/);
    });
    // Nada muda nem se apaga, nem pelo dono das tabelas.
    for (const [t, set] of [
      ["fin_conciliacao", "observacao = 'mudou'"],
      ["fin_conciliacao_linha", "papel = 'par'"],
      ["fin_conciliacao_item", "valor_centavos = 0"],
      ["fin_conciliacao_desfeita", "motivo = 'mudou'"],
    ] as const) {
      await expect(q(`UPDATE ${t} SET ${set}`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`DELETE FROM ${t}`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`TRUNCATE ${t} CASCADE`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
    }
  });

  it("revisão do PR 802, por SQL direto: o mesmo sinal, a observação do depósito e o aporte do sócio", { timeout: 120_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const banco = await b.conta();
    const outra = await b.conta();
    const ontem = await dia(1);
    const e = await b.extrato(banco, [{ dia: ontem, valor: 9_000 }, { dia: ontem, valor: -9_000 }, { dia: ontem, valor: 1_500 }, { dia: ontem, valor: 9_000 }]);
    const [L0, L1, L2, L3] = e.linhas as [number, number, number, number];
    const baixa = await b.pagamento(banco, ontem, { principal: 9_000 });
    const ap = await b.aporte(banco, ontem, 9_000);
    const daOutra = await b.aporte(outra, ontem, 1_500);
    const retirada = await b.aporte(banco, ontem, 9_000, "retirada");
    await comoPapel("erp_app", async (x) => {
      // O mesmo sinal: o pagamento (saída) com a entrada, mesmo com a diferença explicada.
      await expect(conciliar(x, b, { tipo: "baixa", linha: L0, baixas: [baixa], extrato: 9_000, sistema: -9_000, observacao: "Inverteu" })).rejects.toThrow(/fin_conciliacao_mesmo_sinal/);
      // O depósito do cofre sem observação.
      await expect(conciliar(x, b, { tipo: "deposito_cofre", linha: L0, extrato: 9_000, sistema: 9_000, observacao: null })).rejects.toThrow(/fin_conciliacao_deposito_explica/);
      // O aporte: só a sócia concilia.
      await expect(conciliar(x, b, { tipo: "aporte_socio", linha: L0, aportes: [ap], extrato: 9_000, sistema: 9_000 })).rejects.toThrow(/Só os sócios conciliam o aporte/);
      await b.socia();
      // O tipo certo, o aporte (não a retirada), a conta onde entrou, o mesmo sinal, sem diferença.
      await expect(conciliar(x, b, { tipo: "aporte_socio", linha: L0, baixas: [baixa], extrato: 9_000, sistema: 9_000 })).rejects.toThrow(/só entra numa conciliação de pagamento/);
      await expect(conciliar(x, b, { tipo: "baixa", linha: L1, aportes: [ap], extrato: -9_000, sistema: -9_000 })).rejects.toThrow(/só entra numa conciliação de aporte/);
      await expect(conciliar(x, b, { tipo: "aporte_socio", linha: L3, aportes: [retirada], extrato: 9_000, sistema: 9_000 })).rejects.toThrow(/Aporte do sócio não encontrado/);
      await expect(conciliar(x, b, { tipo: "aporte_socio", linha: L2, aportes: [daOutra], extrato: 1_500, sistema: 1_500 })).rejects.toThrow(/entrou em outra conta/);
      await expect(conciliar(x, b, { tipo: "aporte_socio", linha: L0, aportes: [ap], extrato: 9_000, sistema: 8_000, observacao: "Diferença" })).rejects.toThrow(/fin_conciliacao_sem_diferenca/);
      const id = await conciliar(x, b, { tipo: "aporte_socio", linha: L0, aportes: [ap], extrato: 9_000, sistema: 9_000 });
      await expect(conciliar(x, b, { tipo: "aporte_socio", linha: L3, aportes: [ap], extrato: 9_000, sistema: 9_000 })).rejects.toThrow(/O aporte já está conciliado/);
      // O estorno do aporte conciliado: recusado; desfeita a conciliação, entra; o estornado não se concilia.
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Errado', $2)", [ap, b.pessoa]))).rejects.toThrow(/está conciliado com o extrato/);
      await x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES ($1, 'Lançado errado', $2)", [id, b.pessoa]);
      await numaTransacao(x, () => x.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Errado', $2)", [ap, b.pessoa]));
      await expect(conciliar(x, b, { tipo: "aporte_socio", linha: L3, aportes: [ap], extrato: 9_000, sistema: 9_000 })).rejects.toThrow(/O aporte foi estornado/);
    });
    // Quem não é sócio não desfaz a conciliação do aporte.
    const ap2 = await b.aporte(banco, ontem, 1_500);
    const l2 = await b.extrato(banco, [{ dia: ontem, valor: 1_500 }]);
    const id2 = await comoPapel("erp_app", (x) => conciliar(x, b, { tipo: "aporte_socio", linha: l2.linhas[0]!, aportes: [ap2], extrato: 1_500, sistema: 1_500 }));
    // A pessoa deixa de ser sócia (o cargo removido, como a gestão faz: com quem removeu).
    await semGatilhos("UPDATE usuario_perfil SET removido_em = now(), removido_por = $1 WHERE usuario_id = $1 AND unidade_id = $2", [b.pessoa, b.unidade]);
    await comoPapel("erp_app", async (x) => {
      await expect(x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES ($1, 'Não sou sócia', $2)", [id2, b.pessoa])).rejects.toThrow(/Só os sócios desfazem/);
    });
  });

  it("ao mesmo tempo, por SQL direto: o segundo espera a trava (do extrato ou da conta a pagar) e vê o primeiro", { timeout: 120_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const banco = await b.conta();
    const ontem = await dia(1);
    const e = await b.extrato(banco, [{ dia: ontem, valor: -2_000 }, { dia: ontem, valor: -3_000 }, { dia: ontem, valor: 4_000 }, { dia: ontem, valor: 5_000 }]);
    const [L0, L1, L2, L3] = e.linhas as [number, number, number, number];
    const b1 = await b.pagamento(banco, ontem, { principal: 2_000 });
    const b2 = await b.pagamento(banco, ontem, { principal: 3_000 });
    /** Abre uma transação no papel da gestão, faz `primeiro`, solta `segundo` noutra conexão, espera, confere que ele esperou e termina. */
    const corrida = async (primeiro: (x: pg.Client) => Promise<unknown>, segundo: (y: pg.Client) => Promise<unknown>, esperou: () => Promise<void>) =>
      comoPapel("erp_app", (x) =>
        comoPapel("erp_app", async (y) => {
          await x.query("BEGIN");
          await primeiro(x);
          const s = segundo(y).then(
            () => "entrou",
            (err: Error) => err.message,
          );
          await new Promise((r) => setTimeout(r, 500));
          await esperou();
          await x.query("COMMIT");
          return s;
        }),
      );
    const vigentes = async (linha: number) => (await q<{ n: number }>("SELECT count(*)::int AS n FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = $1", [linha]))[0]!.n;
    const estornos = async (baixa: number) => (await q<{ n: number }>("SELECT count(*)::int AS n FROM fin_conta_pagar_baixa_estorno WHERE baixa_id = $1", [baixa]))[0]!.n;
    // O estorno do pagamento aberto: a conciliação dele espera e é recusada.
    expect(
      await corrida(
        (x) => x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Ao mesmo tempo', $2)", [b1, b.pessoa]),
        (y) => conciliar(y, b, { tipo: "baixa", linha: L0, baixas: [b1], extrato: -2_000, sistema: -2_000 }),
        async () => expect(await vigentes(L0)).toBe(0),
      ),
    ).toMatch(/foi estornado/);
    // A conciliação do pagamento aberta: o estorno dele espera e é recusado.
    expect(
      await corrida(
        async (x) => {
          const id = (await x.query<{ id: number }>("INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) VALUES ($1, 'baixa', 1, -3000, -3000, 'uma', $2) RETURNING id::int AS id", [b.unidade, b.pessoa])).rows[0]!.id;
          await x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'extrato')", [id, L1]);
          await x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, baixa_id) VALUES ($1, $2)", [id, b2]);
        },
        (y) => numaTransacao(y, () => y.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Ao mesmo tempo', $2)", [b2, b.pessoa])),
        async () => expect(await estornos(b2)).toBe(0),
      ),
    ).toMatch(/está conciliado com o extrato/);
    // A conciliação aberta: o estorno da importação espera e é recusado; a mesma linha noutra conciliação também.
    expect(
      await corrida(
        async (x) => {
          const id = (await x.query<{ id: number }>("INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por) VALUES ($1, 'deposito_cofre', 0, 4000, 4000, 'Envelopes do cofre', 'uma', $2) RETURNING id::int AS id", [b.unidade, b.pessoa])).rows[0]!.id;
          await x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'extrato')", [id, L2]);
        },
        (y) => numaTransacao(y, () => y.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, 'Ao mesmo tempo', $2)", [e.importacao, b.pessoa])),
        async () => expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM fin_extrato_estorno WHERE importacao_id = $1", [e.importacao]))[0]!.n).toBe(0),
      ),
    ).toMatch(/tem linhas conciliadas/);
    const outroEstorno = await b.extrato(banco, [{ dia: ontem, valor: 6_000 }]);
    expect(
      await corrida(
        (x) => x.query("INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES ($1, 'Ao mesmo tempo', $2)", [outroEstorno.importacao, b.pessoa]),
        (y) => conciliar(y, b, { tipo: "deposito_cofre", linha: outroEstorno.linhas[0]!, extrato: 6_000, sistema: 6_000 }),
        async () => expect(await vigentes(outroEstorno.linhas[0]!)).toBe(0),
      ),
    ).toMatch(/Linha do extrato não encontrada/);
    expect(
      await corrida(
        async (x) => {
          const id = (await x.query<{ id: number }>("INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por) VALUES ($1, 'deposito_cofre', 0, 5000, 5000, 'Envelopes do cofre', 'uma', $2) RETURNING id::int AS id", [b.unidade, b.pessoa])).rows[0]!.id;
          await x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'extrato')", [id, L3]);
        },
        (y) => conciliar(y, b, { tipo: "deposito_cofre", linha: L3, extrato: 5_000, sistema: 5_000 }),
        async () => expect(await vigentes(L3)).toBe(0),
      ),
    ).toMatch(/já está conciliada/);
    expect(await vigentes(L3)).toBe(1);
    // O aporte do sócio conciliado numa transação aberta: o estorno dele espera a trava do extrato e é recusado; e o estorno aberto
    // faz a conciliação do aporte esperar e ser recusada.
    await b.socia();
    const ap1 = await b.aporte(banco, ontem, 7_100);
    const ap2 = await b.aporte(banco, ontem, 7_200);
    const la = await b.extrato(banco, [{ dia: ontem, valor: 7_100 }, { dia: ontem, valor: 7_200 }]);
    const estornosDoAporte = async (m: number) => (await q<{ n: number }>("SELECT count(*)::int AS n FROM fin_socio_movimento_estorno WHERE movimento_id = $1", [m]))[0]!.n;
    expect(
      await corrida(
        async (x) => {
          const id = (await x.query<{ id: number }>("INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) VALUES ($1, 'aporte_socio', 1, 7100, 7100, 'uma', $2) RETURNING id::int AS id", [b.unidade, b.pessoa])).rows[0]!.id;
          await x.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'extrato')", [id, la.linhas[0]]);
          await x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, socio_movimento_id) VALUES ($1, $2)", [id, ap1]);
        },
        (y) => numaTransacao(y, () => y.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Ao mesmo tempo', $2)", [ap1, b.pessoa])),
        async () => expect(await estornosDoAporte(ap1)).toBe(0),
      ),
    ).toMatch(/está conciliado com o extrato/);
    expect(
      await corrida(
        (x) => x.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Ao mesmo tempo', $2)", [ap2, b.pessoa]),
        (y) => conciliar(y, b, { tipo: "aporte_socio", linha: la.linhas[1]!, aportes: [ap2], extrato: 7_200, sistema: 7_200 }),
        async () => expect(await vigentes(la.linhas[1]!)).toBe(0),
      ),
    ).toMatch(/O aporte foi estornado/);
    // Desfazer aberto: conciliar a mesma linha espera e, depois, entra (a linha ficou livre).
    const aDesfazer = (await q<{ id: number }>("SELECT conciliacao_id::int AS id FROM fin_conciliacao_linha WHERE linha_id = $1", [L3]))[0]!.id;
    expect(
      await corrida(
        (x) => x.query("INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES ($1, 'Ao mesmo tempo', $2)", [aDesfazer, b.pessoa]),
        (y) => conciliar(y, b, { tipo: "deposito_cofre", linha: L3, extrato: 5_000, sistema: 5_000 }),
        async () => expect(await vigentes(L3)).toBe(1),
      ),
    ).toBe("entrou");
    expect(await vigentes(L3)).toBe(1);
  });

  it("a volta é recusada com dados", { timeout: 60_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0239 não volta/);
    expect(await existe("fin_conciliacao")).toBe(true);
  });

  it("num banco sem conciliação, uma gravada ao mesmo tempo faz a volta esperar e ser recusada", { timeout: 120_000 }, async () => {
    await recomecar();
    const b = await base();
    const banco = await b.conta();
    const e = await b.extrato(banco, [{ dia: await dia(1), valor: 900 }]);
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      const id = (await outra.query<{ id: number }>("INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por) VALUES ($1, 'deposito_cofre', 0, 900, 900, 'Envelopes do cofre', 'uma', $2) RETURNING id::int AS id", [b.unidade, b.pessoa])).rows[0]!.id;
      await outra.query("INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES ($1, $2, 'extrato')", [id, e.linhas[0]]);
      const volta = reverterUltima(URL, calado);
      await new Promise((r) => setTimeout(r, 700));
      await outra.query("COMMIT");
      await expect(volta).rejects.toThrow(/A 0239 não volta/);
    } finally {
      await outra.end();
    }
    expect(await existe("fin_conciliacao")).toBe(true);
  });
});
