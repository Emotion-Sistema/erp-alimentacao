/**
 * Segurança S3 (migração 0203; decisão 0059, adendo S3): os papéis públicos não escolhem o id nem a hora em tabela nenhuma.
 * Condição: alguém executar SQL como a loja (`erp_loja`) ou o totem (`erp_totem`), com o processo invadido. Com o INSERT na
 * tabela inteira, `OVERRIDING SYSTEM VALUE` gravava o PRÓXIMO id sem a sequência andar e o INSERT verdadeiro seguinte caía na
 * chave primária (23505): o revisor provou na auditoria e no estoque_movimento (a baixa do balcão e toda ação auditada
 * paravam). Aqui, com os papéis REAIS (as permissões da implantação, bancoDaLoja e bancoDoTotem), contra PostgreSQL real e só
 * com dados fictícios:
 *   - pelo catálogo: nenhum dos 4 papéis públicos (loja, totem, site e o formulário do site) insere em tabela inteira, nem na
 *     coluna de identidade, nem na hora que o banco preenche, nem tem permissão em sequência (nextval, setval);
 *   - de verdade, em CADA tabela em que a loja e o totem inserem: o id com OVERRIDING SYSTEM VALUE, a hora informada e o
 *     nextval/setval das sequências dão "permission denied" (a linha inteira, sem as colunas, o catálogo já recusa);
 *   - o ataque do revisor (o próximo id da auditoria e do estoque_movimento) é recusado e o caminho verdadeiro (a baixa do
 *     balcão, a ação auditada, o "Pagar" da loja com o RETURNING id) continua.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  auditar,
  enviarRodada,
  lancarItem,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "../src/index";
import { TABELAS_DA_LOJA, TABELAS_DO_TOTEM } from "../../banco/src/papeis-regras";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let totem: Banco;
let socio: Ator;
let atendente: Ator;
let prato: number;
const s = randomUUID().slice(0, 6);
const negado = /permission denied|permissão negada/;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const PUBLICOS = ["erp_loja", "erp_totem", "erp_site", "erp_site_orcamento"] as const;
/** A hora que o banco preenche: a coluna de data e hora com o padrão now(), clock_timestamp() e afins. */
const HORA_DO_BANCO = "(now\\(|clock_timestamp|current_timestamp|statement_timestamp|transaction_timestamp|localtimestamp|current_date)";

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, socio, { nome: `Seg S3 ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, socio, { nome: `Chapa seg S3 ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: `Carne seg S3 ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: `Prato seg S3 ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  loja = await bancoDaLoja(db);
  totem = await bancoDoTotem(db);
});
afterAll(async () => {
  await loja?.destroy();
  await totem?.destroy();
  await db?.destroy();
});

type Coluna = { tabela: string; coluna: string };
/** As tabelas (do esquema public) em que o papel insere alguma coluna. */
const tabelasQueInsere = async (papel: string) =>
  (
    await sql<{ tabela: string }>`SELECT c.relname AS tabela FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND has_any_column_privilege(${papel}, c.oid, 'INSERT') ORDER BY 1`.execute(db)
  ).rows.map((r) => r.tabela);
/** As colunas de identidade e as de hora preenchida pelo banco das tabelas dadas. */
const idEHora = async (tabelas: string[]) =>
  (
    await sql<Coluna & { id: boolean }>`SELECT c.relname AS tabela, a.attname AS coluna, a.attidentity <> '' AS id
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY(${tabelas}::text[])
        AND (a.attidentity <> '' OR (format_type(a.atttypid, a.atttypmod) ~ '^(timestamp|date)' AND pg_get_expr(d.adbin, d.adrelid) ~* ${HORA_DO_BANCO}))
      ORDER BY 1, 2`.execute(db)
  ).rows;

describe("pelo catálogo: nenhum papel público escolhe o id nem a hora", () => {
  it("nem INSERT na tabela inteira, nem na identidade, nem na hora do banco, nem permissão em sequência (loja, totem e site)", async () => {
    for (const papel of PUBLICOS) {
      const r = (
        await sql<{ inteiras: string[]; colunas: string[]; sequencias: string[] }>`SELECT
          ARRAY(SELECT c.relname::text FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
            AND has_table_privilege(${papel}, c.oid, 'INSERT') ORDER BY 1) AS inteiras,
          ARRAY(SELECT c.relname || '.' || a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
            LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
              AND (a.attidentity <> '' OR pg_get_expr(d.adbin, d.adrelid) ~* ('nextval|' || ${HORA_DO_BANCO}))
              AND has_column_privilege(${papel}, c.oid, a.attnum, 'INSERT') ORDER BY 1) AS colunas,
          ARRAY(SELECT c.relname::text FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
            AND (has_sequence_privilege(${papel}, c.oid, 'USAGE') OR has_sequence_privilege(${papel}, c.oid, 'UPDATE') OR has_sequence_privilege(${papel}, c.oid, 'SELECT'))
            ORDER BY 1) AS sequencias`.execute(db)
      ).rows[0]!;
      expect(r, papel).toEqual({ inteiras: [], colunas: [], sequencias: [] });
    }
  });

  it("as listas do código: toda tabela em que a loja insere tem as colunas, sem o id e sem a hora; o totem também", async () => {
    const t = TABELAS_DA_LOJA;
    for (const n of new Set([...t.inserir, ...t.mudar, ...t.soInserir])) expect(Object.hasOwn(t.inserirColunas, n), n).toBe(true);
    const daLoja = Object.entries(t.inserirColunas).filter(([, c]) => c.length);
    const proibidas = await idEHora(daLoja.map(([n]) => n));
    for (const [n, c] of daLoja) for (const p of proibidas.filter((x) => x.tabela === n)) expect(c, `${n}.${p.coluna}`).not.toContain(p.coluna);
    const doTotem = Object.entries(TABELAS_DO_TOTEM.gravar).filter(([, g]) => g.inserir !== undefined);
    for (const [n, g] of doTotem) expect(g.inserir, `${n} (o totem insere pelas colunas)`).not.toBeNull();
    const doTotemProibidas = await idEHora(doTotem.map(([n]) => n));
    for (const [n, g] of doTotem) for (const p of doTotemProibidas.filter((x) => x.tabela === n)) expect(g.inserir, `${n}.${p.coluna}`).not.toContain(p.coluna);
    // As listas do código são as que o banco tem (as do papeis.ts; o catálogo confere a falta e a sobra).
    expect(await tabelasQueInsere("erp_loja")).toEqual(Object.keys(t.inserirColunas).filter((n) => t.inserirColunas[n]!.length).sort());
    expect(await tabelasQueInsere("erp_totem")).toEqual(doTotem.map(([n]) => n).sort());
  });
});

describe("de verdade, com o papel real: o id, a hora e as sequências recusados em cada tabela", () => {
  for (const [papel, banco] of [
    ["erp_loja", () => loja],
    ["erp_totem", () => totem],
  ] as const) {
    it(`${papel}: o id com OVERRIDING SYSTEM VALUE e a hora informada dão permission denied em toda tabela em que ele insere`, async () => {
      const tabelas = await tabelasQueInsere(papel);
      expect(tabelas.length).toBeGreaterThan(papel === "erp_loja" ? 40 : 10);
      const proibidas = await idEHora(tabelas);
      // Pelo menos as tabelas do ataque do revisor (e as do pedido) estão na conta.
      if (papel === "erp_loja")
        for (const x of ["auditoria.id", "estoque_movimento.id", "pedido.id", "pedido_rodada.id", "pedido_item.id", "producao_ticket.id", "pedido_pagamento.id", "auditoria.ocorrido_em", "pedido_item.lancado_em"])
          expect(proibidas.map((p) => `${p.tabela}.${p.coluna}`)).toContain(x);
      expect(proibidas.length).toBeGreaterThan(papel === "erp_loja" ? 80 : 10);
      for (const p of proibidas) {
        // "WHERE false": nem com a permissão (a sabotagem) nada seria gravado; a recusa vem antes, da permissão.
        const comando = p.id
          ? `INSERT INTO "${p.tabela}" ("${p.coluna}") OVERRIDING SYSTEM VALUE SELECT 2147483000 WHERE false`
          : `INSERT INTO "${p.tabela}" ("${p.coluna}") SELECT now() - interval '1 day' WHERE false`;
        await expect(sql.raw(comando).execute(banco()), comando).rejects.toThrow(negado);
      }
    });

    it(`${papel}: nextval e setval das sequências dão permission denied (nem gastar números, nem mudar o próximo)`, async () => {
      const seqs = (await sql<{ s: string }>`SELECT c.oid::regclass::text AS s FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S' ORDER BY 1`.execute(db)).rows.map(
        (r) => r.s,
      );
      expect(seqs).toContain("pedido_id_seq");
      for (const q of seqs) {
        await expect(sql`SELECT nextval(${q}::regclass)`.execute(banco()), `nextval ${q}`).rejects.toThrow(negado);
        await expect(sql`SELECT setval(${q}::regclass, 2147483000)`.execute(banco()), `setval ${q}`).rejects.toThrow(negado);
      }
    });
  }
});

describe("o ataque do revisor: o próximo id da auditoria e do estoque_movimento", () => {
  const proximo = async (t: "auditoria" | "estoque_movimento") => (await sql<{ v: string }>`SELECT (coalesce(max(id), 0) + 1)::text AS v FROM ${sql.table(t)}`.execute(db)).rows[0]!.v;

  it("a loja não planta o próximo id; a baixa do balcão e a ação auditada seguem, cada uma com o número da sequência", async () => {
    const sistema = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(db)).rows[0]!.id;
    await expect(
      sql`INSERT INTO auditoria (id, usuario_id, acao, resultado) OVERRIDING SYSTEM VALUE VALUES (${await proximo("auditoria")}::bigint, ${sistema}, 'loja.ataque', 'recusado')`.execute(loja),
    ).rejects.toThrow(negado);
    await expect(
      sql`INSERT INTO estoque_movimento (id, tipo, autor_id) OVERRIDING SYSTEM VALUE VALUES (${await proximo("estoque_movimento")}::bigint, 'consumo', ${sistema})`.execute(loja),
    ).rejects.toThrow(negado);
    // A hora inventada no histórico também não.
    await expect(sql`INSERT INTO auditoria (usuario_id, acao, resultado, ocorrido_em) VALUES (${sistema}, 'loja.ataque', 'recusado', now() - interval '1 year')`.execute(loja)).rejects.toThrow(negado);

    // Sem o id e sem a hora, a loja audita como sempre (o que o código grava).
    await auditar(loja, { usuarioId: sistema, acao: `loja.teste_s3_${s}`, resultado: "recusado", alvoTipo: "teste", alvoId: 1, detalhes: { s }, ip: null });
    const aud = (await sql<{ n: number; hora_do_banco: boolean }>`SELECT count(*)::int AS n, bool_and(ocorrido_em > now() - interval '1 minute') AS hora_do_banco
      FROM auditoria WHERE acao = ${`loja.teste_s3_${s}`}`.execute(db)).rows[0]!;
    expect(aud).toEqual({ n: 1, hora_do_banco: true });

    // A baixa do balcão (o envio da gestão): um movimento novo, com o número da sequência, e o ticket.
    const antes = await proximo("estoque_movimento");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const r = (await sql<{ movimento: string; tickets: number }>`SELECT r.movimento_id::text AS movimento, (SELECT count(*)::int FROM producao_ticket t WHERE t.rodada_id = r.id) AS tickets
      FROM pedido_rodada r WHERE r.id = ${rodadaId}`.execute(db)).rows[0]!;
    expect(r.tickets).toBe(1);
    expect(BigInt(r.movimento)).toBeGreaterThanOrEqual(BigInt(antes));
  });

  it("o \"Pagar\" da loja (pedido, rodada, item, reserva e cobrança) continua, com o RETURNING id e a hora do banco", async () => {
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    try {
      const chave = `seg-s3-${randomUUID()}`;
      await pagarPedidoOnline(
        loja,
        { chave, receber: "retirada", itens: [{ produtoId: prato, quantidade: 1 }], cliente: { nome: "Cliente Seg S3", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 },
        { contaId: null },
        new ProvedorPixSimulado(db),
      );
      const p = (
        await sql<{ pedido: number; rodada: number; item: number; cobranca: number; horas: boolean }>`
          SELECT o.pedido_id AS pedido, r.id AS rodada, i.id AS item, lp.id AS cobranca,
            (o.criado_em > now() - interval '1 minute' AND r.criada_em > now() - interval '1 minute' AND i.lancado_em > now() - interval '1 minute'
              AND lp.criado_em > now() - interval '1 minute') AS horas
          FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id JOIN pedido_item i ON i.rodada_id = r.id
          JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
      ).rows;
      expect(p).toHaveLength(1);
      expect(p[0]!.horas).toBe(true);
    } finally {
      // Os outros arquivos contam com o pagamento online desligado (como o loja-convenio deixa).
      await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
    }
  });
});
