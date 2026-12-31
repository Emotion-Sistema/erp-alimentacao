/**
 * Migração 0224 (os pagamentos sem caixa no financeiro; E30 PR 10, a T6a; decisão 0079), com o executor de verdade, num banco
 * só deste arquivo, apagado no fim. Ida e volta sem dados, com a volta EXATA (o retrato do banco inteiro igual ao de antes); as
 * regras por SQL direto, nos papéis de verdade (`erp_worker` e `erp_app`, com as permissões da implantação): o fato só uma vez,
 * só do dia, do canal e da loja do lançamento e com o valor dele; o lançamento nasce com os fatos e as linhas batem com eles (também
 * com SET CONSTRAINTS ALL IMMEDIATE); nada se acrescenta depois; a devolução só confirmada; o dia sem caixa só pelo worker e o
 * worker só no que é dele; por coluna; nada muda nem se apaga; a volta recusada com dados (também com um lançamento gravado ao
 * mesmo tempo). Só dados fictícios (gravados com os gatilhos desligados, só neste banco).
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0224");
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
/** Uma transação inteira na conexão `x` (desfeita se der erro, para a conexão seguir usável). */
async function numaTransacao<T>(x: Pick<pg.Client, "query">, fn: () => Promise<T>): Promise<T> {
  await x.query("BEGIN");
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
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M224') RETURNING id", [`Empresa M224 ${s} ${randomUUID()}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M224 ${s}`]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m224.${s}.${randomUUID().slice(0, 6)}`]))[0]!.id;
  return { unidade, pessoa };
}
type Base = Awaited<ReturnType<typeof base>>;

/**
 * Um pagamento sem caixa fictício (o cartão pelo provedor), no instante `em`, no online (delivery) ou no totem. Só neste banco,
 * com os gatilhos desligados: aqui importa a regra do financeiro, não o caminho do pagamento (este está no teste do domínio).
 */
async function pagamento(b: Base, o: { em: string; valor: number; ponto?: "online" | "totem" }): Promise<number> {
  const ponto = o.ponto ?? "online";
  let id: number;
  await c.query("BEGIN");
  try {
    await c.query("SET LOCAL session_replication_role = replica");
    const pedido = (await c.query<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES ($1, 'retirada', $2, $3) RETURNING id", [b.unidade, ponto === "online" ? "delivery" : "loja", b.pessoa])).rows[0]!.id;
    const lojaPedido = (
      await c.query<{ id: number }>(
        `INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
         VALUES ($1, $2, 'retirada', $3, 0, 0, $3, $4, $5) RETURNING id`,
        [pedido, `m224-${randomUUID()}`, o.valor, ponto, ponto === "totem" ? 1 : null],
      )
    ).rows[0]!.id;
    const lp = (
      await c.query<{ id: number }>(
        `INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
         VALUES ($1, $2, 'simulador', $3, 'pago', $4, $4, $3, $5, $5, 'pago') RETURNING id`,
        [lojaPedido, ponto === "totem" ? "cartao_presencial" : "cartao", o.valor, `M224${randomUUID().replace(/-/g, "").slice(0, 20)}`, o.em],
      )
    ).rows[0]!.id;
    id = (
      await c.query<{ id: number }>("INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em) VALUES ($1, NULL, 'credito', $2, $3, NULL, $4, $5) RETURNING id", [
        pedido,
        o.valor,
        `loja-pagamento-m224-${lp}`,
        lp,
        o.em,
      ])
    ).rows[0]!.id;
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
  return id;
}
/** A devolução do pagamento pelo provedor: pedida (pendente) ou confirmada no instante `em`. */
async function devolucao(b: Base, pagamentoId: number, o: { em: string; confirmada: boolean }) {
  await c.query("BEGIN");
  try {
    await c.query("SET LOCAL session_replication_role = replica");
    const p = (await c.query<{ lp: number; valor: number; idp: string }>("SELECT p.loja_pagamento_id AS lp, p.valor_centavos AS valor, l.id_pagamento AS idp FROM pedido_pagamento p JOIN loja_pagamento l ON l.id = p.loja_pagamento_id WHERE p.id = $1", [pagamentoId])).rows[0]!;
    await c.query("UPDATE loja_pagamento SET estado = $2 WHERE id = $1", [p.lp, o.confirmada ? "estornado" : "estorno_pendente"]);
    await c.query("INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por, em) VALUES ($1, NULL, 'Cancelado no teste', $2, $2, $3)", [pagamentoId, b.pessoa, o.em]);
    await c.query(
      `INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos, estado, id_devolucao, estornado_em)
       SELECT $1, 'simulador', forma, $2, $3, $4, $5, $6 FROM loja_pagamento WHERE id = $1`,
      [p.lp, p.idp, p.valor, o.confirmada ? "estornado" : "pendente", o.confirmada ? `DEV${pagamentoId}` : null, o.confirmada ? o.em : null],
    );
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
}

const ONTEM = "(now() AT TIME ZONE 'America/Sao_Paulo')::date - 1";
/** Um instante no dia de ontem da loja (São Paulo), às `hora`. */
const ontemAs = async (hora: string) => (await q<{ t: string }>(`SELECT ((${ONTEM})::timestamp + $1::time) AT TIME ZONE 'America/Sao_Paulo' AS t`, [hora]))[0]!.t;
const diaDeOntem = async () => (await q<{ d: string }>(`SELECT to_char(${ONTEM}, 'YYYY-MM-DD') AS d`))[0]!.d;

/** O lançamento do dia sem caixa como o worker grava: o lançamento, as linhas e os fatos, numa transação. */
async function lancar(
  x: Pick<pg.Client, "query">,
  b: Base,
  o: { origem: string; versao?: number; linhas: { tipo: string; quantidade: number; valor: number; canal?: string }[]; fatos: { tipo: string; pagamento: number; valor: number; canal?: string }[]; imediato?: boolean; depois?: () => Promise<void> },
) {
  return numaTransacao(x, async () => {
    const versao = o.versao ?? 1;
    const l = (
      await x.query<{ id: string }>("INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza, motivo) VALUES ($1, 'sem_caixa_dia', $2, $3, $4, $5) RETURNING id", [
        b.unidade,
        o.origem,
        versao,
        versao === 1 ? "original" : "compensacao",
        versao === 1 ? null : "Entrou depois do lançamento do dia.",
      ])
    ).rows[0]!.id;
    const dia = o.origem.split("-").slice(1, 4).join("-");
    for (const li of o.linhas)
      await x.query("INSERT INTO fin_lancamento_linha (lancamento_id, competencia, tipo, forma, canal, quantidade, valor_centavos) VALUES ($1, $2, $3, 'credito', $4, $5, $6)", [l, dia, li.tipo, li.canal ?? "delivery", li.quantidade, li.valor]);
    for (const f of o.fatos)
      await x.query("INSERT INTO fin_lancamento_sem_caixa (tipo, pagamento_id, lancamento_id, forma, canal, valor_centavos) VALUES ($1, $2, $3, 'credito', $4, $5)", [f.tipo, f.pagamento, l, f.canal ?? "delivery", f.valor]);
    if (o.imediato) await x.query("SET CONSTRAINTS ALL IMMEDIATE");
    await o.depois?.();
    return Number(l);
  });
}

describe("migração 0224: os pagamentos sem caixa no financeiro", () => {
  it("ida e volta sem dados: a volta deixa o banco exatamente como antes", { timeout: 180_000 }, async () => {
    expect(await existe("fin_lancamento_sem_caixa")).toBe(false);
    const antes = await retratoDoBanco(URL);
    await ida();
    for (const t of ["fin_lancamento_sem_caixa", "fin_sem_caixa_inicio", "fin_sem_caixa_fato"]) expect(await existe(t), t).toBe(true);
    expect(await q("SELECT count(*)::int AS n FROM fin_sem_caixa_inicio")).toEqual([{ n: 1 }]);
    expect(await reverterUltima(URL, calado)).toBe("0224");
    expect(await retratoDoBanco(URL)).toEqual(antes);
    await expect(q("INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza) VALUES (1, 'sem_caixa_dia', '1-2026-01-01-online', 1, 'original')")).rejects.toThrow(
      /fin_lancamento_origem_tipo_check/,
    );
    await ida();
  });

  it("a chave do dia, o número nas tentativas e a volta dele", async () => {
    expect(await q("SELECT fin_sem_caixa_origem(7, '2026-12-30', 'totem') AS o, fin_sem_caixa_alvo(7, '2026-12-30', 'totem')::text AS a")).toEqual([
      { o: "7-2026-12-30-totem", a: String(7n * 1_000_000_000n + 2555n * 10n + 2n) },
    ]);
    expect(await q("SELECT fin_sem_caixa_origem_do_alvo(fin_sem_caixa_alvo(2147483647, '2099-02-28', 'online')) AS o")).toEqual([{ o: "2147483647-2099-02-28-online" }]);
  });

  it("regras por SQL direto, nos papéis de verdade", { timeout: 120_000 }, async () => {
    const b = await base();
    const outra = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const dia = await diaDeOntem();
    const origem = `${b.unidade}-${dia}-online`;
    // Perto da virada do dia na loja: 23h59 de ontem é de ontem; meia-noite de hoje já é de hoje.
    const p1 = await pagamento(b, { em: await ontemAs("23:59:59.999"), valor: 2500 });
    const p2 = await pagamento(b, { em: await ontemAs("10:00"), valor: 1300 });
    const deHoje = await pagamento(b, { em: (await q<{ t: string }>(`SELECT ((${ONTEM})::timestamp + interval '1 day') AT TIME ZONE 'America/Sao_Paulo' AS t`))[0]!.t, valor: 900 });
    const doTotem = await pagamento(b, { em: await ontemAs("12:00"), valor: 700, ponto: "totem" });
    const deOutraLoja = await pagamento(outra, { em: await ontemAs("12:00"), valor: 800 });
    expect(await q("SELECT tipo, pagamento_id, to_char(dia, 'YYYY-MM-DD') AS dia, canal_do_dia, canal, valor_centavos::int AS v FROM fin_sem_caixa_fato WHERE pagamento_id = ANY($1) ORDER BY pagamento_id", [[p1, deHoje, doTotem]])).toEqual([
      { tipo: "pagamento", pagamento_id: p1, dia, canal_do_dia: "online", canal: "delivery", v: 2500 },
      { tipo: "pagamento", pagamento_id: deHoje, dia: (await q<{ d: string }>(`SELECT to_char(${ONTEM} + 1, 'YYYY-MM-DD') AS d`))[0]!.d, canal_do_dia: "online", canal: "delivery", v: 900 },
      { tipo: "pagamento", pagamento_id: doTotem, dia, canal_do_dia: "totem", canal: "totem", v: 700 },
    ]);
    const certo = { origem, linhas: [{ tipo: "venda", quantidade: 1, valor: 2500 }], fatos: [{ tipo: "pagamento", pagamento: p1, valor: 2500 }] };

    await comoPapel("erp_worker", async (x) => {
      // O lançamento sem fatos, as linhas que não batem e o fato errado: recusados.
      await expect(lancar(x, b, { ...certo, fatos: [] })).rejects.toThrow(/nasce com os pagamentos e as devoluções dele/);
      await expect(lancar(x, b, { ...certo, linhas: [{ tipo: "venda", quantidade: 1, valor: 2400 }] })).rejects.toThrow(/não batem com os pagamentos/);
      await expect(lancar(x, b, { ...certo, linhas: [{ tipo: "venda", quantidade: 2, valor: 2500 }] })).rejects.toThrow(/não batem com os pagamentos/);
      await expect(lancar(x, b, { ...certo, fatos: [{ tipo: "pagamento", pagamento: p1, valor: 2400 }], linhas: [{ tipo: "venda", quantidade: 1, valor: 2400 }] })).rejects.toThrow(/com a forma, o canal e o valor dele/);
      await expect(lancar(x, b, { ...certo, fatos: [{ tipo: "pagamento", pagamento: deHoje, valor: 900 }], linhas: [{ tipo: "venda", quantidade: 1, valor: 900 }] })).rejects.toThrow(/de outro dia, canal ou loja/);
      await expect(lancar(x, b, { ...certo, fatos: [{ tipo: "pagamento", pagamento: doTotem, valor: 700, canal: "totem" }], linhas: [{ tipo: "venda", quantidade: 1, valor: 700, canal: "totem" }] })).rejects.toThrow(
        /de outro dia, canal ou loja/,
      );
      await expect(lancar(x, b, { ...certo, fatos: [{ tipo: "pagamento", pagamento: deOutraLoja, valor: 800 }], linhas: [{ tipo: "venda", quantidade: 1, valor: 800 }] })).rejects.toThrow(/de outro dia, canal ou loja/);
      await expect(lancar(x, b, { ...certo, fatos: [{ tipo: "devolucao", pagamento: p1, valor: -2500 }], linhas: [{ tipo: "estorno_venda", quantidade: 1, valor: -2500 }] })).rejects.toThrow(/nem uma devolução já confirmada/);
      // A chave do dia: a loja, um dia de verdade que não está no futuro, o canal.
      for (const [o, erro] of [
        [`${outra.unidade}-${dia}-online`, /a loja, o dia e o canal/],
        [`${b.unidade}-${dia}-caixa`, /a loja, o dia e o canal/],
        [`${b.unidade}-2026-02-30-online`, /dia inválido/],
        [`${b.unidade}-2099-01-01-online`, /dia inválido ou no futuro/],
      ] as const)
        await expect(lancar(x, b, { ...certo, origem: o })).rejects.toThrow(erro);
      // Antecipar a conferência (SET CONSTRAINTS ALL IMMEDIATE) não deixa pôr linha nem fato fora da soma depois.
      await expect(
        lancar(x, b, { ...certo, imediato: true, depois: () => x.query("INSERT INTO fin_lancamento_linha (lancamento_id, competencia, tipo, forma, canal, quantidade, valor_centavos) SELECT max(id), $1, 'venda', 'credito', 'delivery', 1, 100 FROM fin_lancamento", [dia]).then(() => undefined) }),
      ).rejects.toThrow(/não batem com os pagamentos/);
      await expect(
        lancar(x, b, {
          ...certo,
          imediato: true,
          depois: () => x.query("INSERT INTO fin_lancamento_sem_caixa (tipo, pagamento_id, lancamento_id, forma, canal, valor_centavos) SELECT 'pagamento', $1, max(id), 'credito', 'delivery', 1300 FROM fin_lancamento", [p2]).then(() => undefined),
        }),
      ).rejects.toThrow(/não batem com os pagamentos/);
      // O certo entra; o mesmo fato de novo (outra versão), não.
      const l1 = await lancar(x, b, certo);
      await expect(lancar(x, b, { ...certo, versao: 2 })).rejects.toThrow(/fin_lancamento_sem_caixa_pkey/);
      // Linha e fato depois, noutra transação: recusados.
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_lancamento_linha (lancamento_id, competencia, tipo, forma, canal, quantidade, valor_centavos) VALUES ($1, $2, 'venda', 'credito', 'delivery', 1, 1300)", [l1, dia]))).rejects.toThrow(
        /entra só junto do lançamento dela/,
      );
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_lancamento_sem_caixa (tipo, pagamento_id, lancamento_id, forma, canal, valor_centavos) VALUES ('pagamento', $1, $2, 'credito', 'delivery', 1300)", [p2, l1]))).rejects.toThrow(
        /entra junto do lançamento do dia dele/,
      );
      // A compensação: só o que faltava.
      await lancar(x, b, { origem, versao: 2, linhas: [{ tipo: "venda", quantidade: 1, valor: 1300 }], fatos: [{ tipo: "pagamento", pagamento: p2, valor: 1300 }] });
      // O worker grava por coluna (sem o número nem a hora) e só o que é dele.
      await expect(x.query("INSERT INTO fin_lancamento (id, unidade_id, origem_tipo, origem_id, versao, natureza) OVERRIDING SYSTEM VALUE VALUES (999999, $1, 'sem_caixa_dia', $2, 3, 'compensacao')", [b.unidade, origem])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza, criado_em) VALUES ($1, 'sem_caixa_dia', $2, 3, 'compensacao', now())", [b.unidade, origem])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza) VALUES ($1, 'sorveteria_dia', $2, 1, 'original')", [b.unidade, `${b.unidade}-${dia}`])).rejects.toThrow(
        /O worker só lança o fechamento do caixa e o dia sem caixa/,
      );
      await expect(x.query("INSERT INTO fin_sem_caixa_inicio (desde) VALUES (now())")).rejects.toThrow(/permission denied/);
      // As tentativas e os avisos aceitam a origem nova.
      await x.query("INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES ('sem_caixa_dia', fin_sem_caixa_alvo($1, $2, 'online'), 'erro de teste')", [b.unidade, dia]);
    });
    // A gestão não lança o dia sem caixa nem grava o fato; lê.
    await comoPapel("erp_app", async (x) => {
      await expect(x.query("INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza) VALUES ($1, 'sem_caixa_dia', $2, 1, 'original')", [b.unidade, `${b.unidade}-${dia}-totem`])).rejects.toThrow(
        /só o worker lança/,
      );
      await expect(x.query("INSERT INTO fin_lancamento_sem_caixa (tipo, pagamento_id, lancamento_id, forma, canal, valor_centavos) VALUES ('pagamento', $1, 1, 'credito', 'totem', 700)", [doTotem])).rejects.toThrow(/permission denied/);
      expect((await x.query("SELECT count(*)::int AS n FROM fin_lancamento_sem_caixa WHERE pagamento_id = ANY($1)", [[p1, p2]])).rows[0]).toEqual({ n: 2 });
      // A sorveteria continua da gestão (por coluna).
      await x.query("INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza) VALUES ($1, 'sorveteria_dia', $2, 1, 'original')", [b.unidade, `${b.unidade}-${dia}`]);
    });
    // O worker não põe linha no lançamento da sorveteria.
    await comoPapel("erp_worker", async (x) => {
      await expect(
        x.query(
          "INSERT INTO fin_lancamento_linha (lancamento_id, competencia, tipo, forma, canal, quantidade, valor_centavos) SELECT id, $2, 'venda', 'pix', 'sorveteria', 1, 100 FROM fin_lancamento WHERE origem_tipo = 'sorveteria_dia' AND origem_id = $1",
          [`${b.unidade}-${dia}`, dia],
        ),
      ).rejects.toThrow(/O worker só lança o fechamento do caixa e o dia sem caixa/);
    });
    // A devolução só entra depois de confirmada pelo provedor, no dia da confirmação.
    await devolucao(b, p2, { em: await ontemAs("23:00"), confirmada: false });
    expect(await q("SELECT count(*)::int AS n FROM fin_sem_caixa_fato WHERE tipo = 'devolucao' AND pagamento_id = $1", [p2])).toEqual([{ n: 0 }]);
    await devolucao(b, p1, { em: await ontemAs("23:30"), confirmada: true });
    await comoPapel("erp_worker", (x) =>
      lancar(x, b, { origem, versao: 3, linhas: [{ tipo: "estorno_venda", quantidade: 1, valor: -2500 }], fatos: [{ tipo: "devolucao", pagamento: p1, valor: -2500 }] }),
    );
    // O total do dia: o lançado é igual aos fatos.
    expect(
      await q(
        `SELECT (SELECT sum(li.valor_centavos)::int FROM fin_lancamento f JOIN fin_lancamento_linha li ON li.lancamento_id = f.id WHERE f.origem_tipo = 'sem_caixa_dia' AND f.origem_id = $1) AS lancado,
           (SELECT sum(valor_centavos)::int FROM fin_sem_caixa_fato WHERE unidade_id = $2 AND to_char(dia, 'YYYY-MM-DD') = $3 AND canal_do_dia = 'online') AS fatos`,
        [origem, b.unidade, dia],
      ),
    ).toEqual([{ lancado: 1300, fatos: 1300 }]);
    // Nada muda nem se apaga.
    for (const t of ["fin_lancamento_sem_caixa", "fin_sem_caixa_inicio"]) {
      await expect(q(`DELETE FROM ${t}`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`UPDATE ${t} SET ${t === "fin_sem_caixa_inicio" ? "desde = now()" : "valor_centavos = 1"}`), t).rejects.toThrow(/não pode ser alterado nem apagado/);
    }
  });

  it("os avisos saem sozinhos quando o dia entra", { timeout: 60_000 }, async () => {
    const b = await base();
    const dia = await diaDeOntem();
    const p = await pagamento(b, { em: await ontemAs("09:00"), valor: 4100, ponto: "totem" });
    const aviso = async (tipo: string) => {
      const id = (await q<{ id: string }>("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, expira_em) VALUES ($1, '{dono}', $2, 'teste', 'alerta', now() + interval '1 day') RETURNING id::text AS id", [b.unidade, `fin.sem_caixa.${tipo}`]))[0]!.id;
      await q("INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('sem_caixa_dia', fin_sem_caixa_alvo($1, $2, 'totem'), $3, $4)", [b.unidade, dia, tipo, id]);
      return id;
    };
    const demora = await aviso("demora");
    const resolvido = async (id: string) => (await q<{ r: Date | null }>("SELECT fin_sem_caixa_aviso_resolvido_em($1) AS r", [id]))[0]!.r;
    expect(await resolvido(demora)).toBeNull();
    // Vem o das 3 falhas: o de demora sai; o das falhas fica até o dia entrar.
    const falha = await aviso("falha");
    expect(await resolvido(demora)).not.toBeNull();
    expect(await resolvido(falha)).toBeNull();
    await lancar(c, b, { origem: `${b.unidade}-${dia}-totem`, linhas: [{ tipo: "venda", quantidade: 1, valor: 4100, canal: "totem" }], fatos: [{ tipo: "pagamento", pagamento: p, valor: 4100, canal: "totem" }] });
    expect(await resolvido(falha)).not.toBeNull();
  });

  it("a volta é recusada com dados", { timeout: 60_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0224 não volta/);
    expect(await existe("fin_lancamento_sem_caixa")).toBe(true);
  });

  it("num banco sem dados, uma tentativa gravada ao mesmo tempo faz a volta esperar e ser recusada", { timeout: 120_000 }, async () => {
    await recomecar();
    const b = await base();
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES ('sem_caixa_dia', fin_sem_caixa_alvo($1, current_date, 'online'), 'gravando')", [b.unidade]);
      const volta = reverterUltima(URL, calado);
      await new Promise((r) => setTimeout(r, 700));
      await outra.query("COMMIT");
      await expect(volta).rejects.toThrow(/A 0224 não volta/);
    } finally {
      await outra.end();
    }
    expect(await existe("fin_lancamento_sem_caixa")).toBe(true);
  });
});
