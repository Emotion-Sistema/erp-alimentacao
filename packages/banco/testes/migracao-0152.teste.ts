/**
 * Migração 0152 (aparelho liberado pelo QR do sócio; decisão 0075), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim: a ida cria o QR, o portão (nasce desligado, com uma linha), as colunas da liberação e a sessão com o
 * aparelho; o banco põe a hora e o prazo do QR, deixa usar uma vez só e antes do prazo, encerrar uma vez, e nada se apaga; a
 * liberação do aparelho nasce e não muda; a volta sem dados devolve a regra da 0130 letra por letra; com dados, a volta é
 * recusada (RC-17). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida, semGatilhos } = bancoDaMigracao("0152");

const TABELAS = ["aparelho_portao", "aparelho_qr"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const regraDaMarca = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('aparelho_conhecido_so_marca()'::regprocedure) AS d"))[0]!.d;
const R = (c: string) => c.repeat(64);

describe("migração 0152: aparelho liberado pelo QR", () => {
  it("ida e volta sem dados: a regra da 0130 volta letra por letra; ida de novo", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    const regraDa0130 = await regraDaMarca();
    expect(regraDa0130).not.toMatch(/liberado_em/);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await regraDaMarca()).toMatch(/liberado_em/);
    expect((await q("SELECT 1 FROM information_schema.columns WHERE table_name = 'sessao' AND column_name = 'aparelho_id'")).length).toBe(1);
    expect(await reverterUltima(URL, calado)).toBe("0152");
    expect(await tabelas()).toEqual([]);
    expect(await regraDaMarca()).toBe(regraDa0130);
    expect((await q("SELECT 1 FROM information_schema.columns WHERE table_name = 'sessao' AND column_name = 'aparelho_id'")).length).toBe(0);
    await ida();
  });

  it("com uma venda parada na frente (um pedido numa transação aberta), a volta desiste em 5 segundos, inteira; depois dela, passa", { timeout: 90_000 }, async () => {
    // A volta tira chaves estrangeiras para a usuario; a venda aberta segura a linha da pessoa (o cabeçalho da 0152 down).
    const u = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0152', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0152' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0152b', 'x') RETURNING id"))[0]!.id;
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES ($1, 'balcao', $2)", [u, pessoa]);
      const t = Date.now();
      await expect(reverterUltima(URL, calado)).rejects.toThrow(/lock timeout/);
      const ms = Date.now() - t;
      expect(ms).toBeGreaterThanOrEqual(4500);
      expect(ms).toBeLessThan(20_000);
      // Nada ficou pela metade: as tabelas e a regra da marca da 0152 continuam.
      expect(await tabelas()).toEqual(TABELAS);
      expect(await regraDaMarca()).toMatch(/liberado_em/);
      await outra.query("ROLLBACK");
    } finally {
      await outra.end();
    }
    // Sem a venda parada, a volta passa; e a ida de novo.
    expect(await reverterUltima(URL, calado)).toBe("0152");
    expect(await tabelas()).toEqual([]);
    await ida();
  });

  it("permissões: o worker não lê o QR nem o portão; a gestão só marca o uso e o encerramento do QR e não muda o portão", async () => {
    for (const t of TABELAS) expect((await q<{ ok: boolean }>("SELECT has_table_privilege('erp_worker', $1, 'SELECT') AS ok", [t]))[0]!.ok, t).toBe(false);
    for (const papel of ["erp_loja", "erp_totem"])
      for (const t of TABELAS) expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, 'SELECT') AS ok", [papel, t]))[0]!.ok, `${papel} ${t}`).toBe(false);
    expect((await q<{ ok: boolean }>("SELECT has_table_privilege('erp_app', 'aparelho_portao', 'UPDATE') AS ok"))[0]!.ok).toBe(false);
    expect((await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'aparelho_qr', 'resumo', 'UPDATE') AS ok"))[0]!.ok).toBe(false);
    expect((await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'aparelho_qr', 'expira_em', 'UPDATE') AS ok"))[0]!.ok).toBe(false);
    expect((await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'aparelho_qr', 'usado_em', 'UPDATE') AS ok"))[0]!.ok).toBe(true);
  });

  it("o portão nasce desligado, com uma linha sem autor; depois, só inserção e sempre com autor", async () => {
    expect(await q("SELECT exigir, mudado_por FROM aparelho_portao")).toEqual([{ exigir: false, mudado_por: null }]);
    await expect(q("INSERT INTO aparelho_portao (exigir, motivo) VALUES (true, 'sem autor')")).rejects.toThrow(/toda mudança tem autor/);
    await expect(q("UPDATE aparelho_portao SET exigir = true")).rejects.toThrow(/não pode ser alterado/);
    await expect(q("DELETE FROM aparelho_portao")).rejects.toThrow(/não pode ser alterado/);
    await expect(q("TRUNCATE aparelho_portao")).rejects.toThrow();
  });

  it("o QR: hora e prazo do banco, um aberto por pessoa, uso uma vez antes do prazo, encerramento uma vez, nada se apaga", async () => {
    const p = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Sócia Fictícia', 'socia.ficticia.0152', 'x') RETURNING id"))[0]!.id;
    const novoQr = async (resumo: string, via = "conta") =>
      (
        await q<{ id: string; minutos: number; agora: boolean }>(
          `INSERT INTO aparelho_qr (resumo, nome, via, criado_por, criado_em, expira_em) VALUES ($1, 'Tablet do caixa', $2, $3, now() - interval '1 day', now() + interval '1 year')
           RETURNING id::text AS id, extract(epoch FROM expira_em - criado_em)::int / 60 AS minutos, criado_em > now() - interval '1 minute' AS agora`,
          [resumo, via, p],
        )
      )[0]!;
    // A hora e o prazo vêm do banco, mesmo que quem grava mande outra coisa: 2 minutos (10 pelo terminal do servidor).
    const qr1 = await novoQr(R("a"));
    expect(qr1).toMatchObject({ minutos: 2, agora: true });
    await expect(novoQr(R("b"))).rejects.toThrow(/aparelho_qr_um_aberto/);
    await expect(q("INSERT INTO aparelho_qr (resumo, nome, criado_por, expira_em, usado_em) VALUES ($1, 'Já usado', $2, now(), now())", [R("c"), p])).rejects.toThrow(/nasce aberto/);
    await q("UPDATE aparelho_qr SET encerrado_em = now(), encerramento = 'substituido', encerrado_por = $2 WHERE id = $1", [qr1.id, p]);
    await expect(q("UPDATE aparelho_qr SET encerramento = 'cancelado' WHERE id = $1", [qr1.id])).rejects.toThrow(/já usado ou encerrado/);
    const qr2 = await novoQr(R("b"), "servidor");
    expect(qr2.minutos).toBe(10);
    // Encerrado não se usa; o aberto se usa uma vez, com o aparelho, e depois nada muda.
    const ap = (await q<{ id: string; ok: boolean }>("INSERT INTO aparelho_conhecido (resumo, liberado_por, liberado_em, nome, via) VALUES ($1, $2, '2000-01-01', 'Tablet do caixa', 'qr') RETURNING id::text AS id, liberado_em > now() - interval '1 minute' AS ok", [R("d"), p]))[0]!;
    expect(ap.ok).toBe(true);
    await expect(q("UPDATE aparelho_qr SET usado_em = now(), aparelho_id = $2 WHERE id = $1", [qr1.id, ap.id])).rejects.toThrow(/já usado ou encerrado/);
    await expect(q("UPDATE aparelho_qr SET usado_em = now() WHERE id = $1", [qr2.id])).rejects.toThrow(/aparelho_qr_uso_inteiro/);
    await q("UPDATE aparelho_qr SET usado_em = now(), aparelho_id = $2 WHERE id = $1", [qr2.id, ap.id]);
    await expect(q("UPDATE aparelho_qr SET usado_em = now(), aparelho_id = NULL WHERE id = $1", [qr2.id])).rejects.toThrow(/já usado ou encerrado/);
    await expect(q("UPDATE aparelho_qr SET nome = 'Outro' WHERE id = $1", [qr2.id])).rejects.toThrow(/só se marca o uso ou o encerramento/);
    // Vencido: não se usa; só vence depois do prazo, na hora em que venceu.
    const qr3 = await novoQr(R("e"));
    await expect(q("UPDATE aparelho_qr SET encerrado_em = now(), encerramento = 'vencido' WHERE id = $1", [qr3.id])).rejects.toThrow(/só vence depois do prazo/);
    await semGatilhos("UPDATE aparelho_qr SET criado_em = criado_em - interval '3 minutes', expira_em = expira_em - interval '3 minutes' WHERE id = $1", [qr3.id]);
    const ap2 = (await q<{ id: string }>("INSERT INTO aparelho_conhecido (resumo, liberado_por, liberado_em, nome, via) VALUES ($1, $2, now(), 'Outro', 'qr') RETURNING id::text AS id", [R("f"), p]))[0]!;
    await expect(q("UPDATE aparelho_qr SET usado_em = now(), aparelho_id = $2 WHERE id = $1", [qr3.id, ap2.id])).rejects.toThrow(/vencido/);
    await q("UPDATE aparelho_qr SET encerrado_em = now(), encerramento = 'vencido' WHERE id = $1", [qr3.id]);
    expect((await q<{ ok: boolean }>("SELECT encerrado_em = expira_em AS ok FROM aparelho_qr WHERE id = $1", [qr3.id]))[0]!.ok).toBe(true);
    await expect(q("DELETE FROM aparelho_qr WHERE id = $1", [qr3.id])).rejects.toThrow(/não se apaga/);
    await expect(q("TRUNCATE aparelho_qr")).rejects.toThrow();
  });

  it("a liberação do aparelho nasce inteira e não muda; revogar continua sendo marcar uma vez; a volta é recusada com dados", async () => {
    const p = (await q<{ id: number }>("SELECT id FROM usuario WHERE login = 'socia.ficticia.0152'"))[0]!.id;
    await expect(q("INSERT INTO aparelho_conhecido (resumo, liberado_por, liberado_em, via) VALUES ($1, $2, now(), 'qr')", [R("1"), p])).rejects.toThrow(/aparelho_conhecido_liberacao_inteira/);
    await expect(q("INSERT INTO aparelho_conhecido (resumo, liberado_em, nome, via) VALUES ($1, now(), 'Sem quem', 'qr')", [R("2"), p].slice(0, 1))).rejects.toThrow(/aparelho_conhecido_liberacao_inteira/);
    const ap = (await q<{ id: string }>("SELECT id::text AS id FROM aparelho_conhecido WHERE resumo = $1", [R("d")]))[0]!.id;
    for (const mudanca of ["nome = 'Outro nome'", "liberado_em = now() - interval '1 day'", "via = 'servidor'", "agente = 'outro'"])
      await expect(q(`UPDATE aparelho_conhecido SET ${mudanca} WHERE id = $1`, [ap]), mudanca).rejects.toThrow(/só se marca a revogação/);
    await q("UPDATE aparelho_conhecido SET revogado_em = now(), revogado_por = $2, motivo = 'perdido' WHERE id = $1", [ap, p]);
    await expect(q("UPDATE aparelho_conhecido SET revogado_em = NULL WHERE id = $1", [ap])).rejects.toThrow(/só se marca a revogação/);
    await expect(q("DELETE FROM aparelho_conhecido WHERE id = $1", [ap])).rejects.toThrow(/não se apaga/);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0152 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
  });
});
