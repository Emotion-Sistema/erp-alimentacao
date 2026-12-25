/**
 * Migração 0109 (E29 parte 4, decisão 0073: avisos e o dia do motoboy), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: ida (o problema na entrega, a retirada do iFood, a inscrição e o envio do aviso no celular da
 * equipe, a saída no aviso "saiu para entrega" do cliente, e os gatilhos de "nada muda nem se apaga"); volta RECUSADA com
 * histórico (revisão do PR 415, M1); volta sem histórico (tudo some; o aviso pendente da 2ª saída em diante fica superado
 * para a chave única de antes voltar); e ida de novo. As regras estão em
 * packages/dominio/testes/entregas-p4.teste.ts e loja-avisos.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0109_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0109", ...[...depois].reverse()]);
/** Só no banco de teste, com os gatilhos desligados: tira as linhas fictícias para a volta passar. */
const semGatilhos = async (texto: string) => {
  await c.query("BEGIN");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(texto);
  await c.query("COMMIT");
};

beforeAll(async () => {
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0109"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0109").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
}, 120_000);

afterAll(async () => {
  await c?.end();
  const admin = new globalThis.URL(URL);
  const nome = decodeURIComponent(admin.pathname.slice(1));
  admin.pathname = "/postgres";
  const a = new pg.Client({ connectionString: admin.href });
  await a.connect();
  try {
    await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  } finally {
    await a.end();
  }
});

const TABELAS = ["entrega_ifood_retirada", "entrega_ifood_retirada_anulada", "entrega_problema", "equipe_aviso_envio", "equipe_aviso_inscricao"];
const tabelas = async () =>
  (await q<{ t: string }>("SELECT tablename::text AS t FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1) ORDER BY 1", [TABELAS])).map((r) => r.t);
const temSaida = async () => (await q("SELECT 1 FROM information_schema.columns WHERE table_name = 'loja_aviso_envio' AND column_name = 'saida'")).length > 0;

describe("migração 0109: avisos e o dia do motoboy; ida, volta e ida", () => {
  it("a ida cria as tabelas e a saída no aviso do cliente; nada muda nem se apaga; a volta tira tudo; a ida de novo devolve", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await temSaida()).toBe(false);
    // Dados fictícios de antes: uma entrega na rua (parte 1 e 2) e um aviso "saiu para entrega" já enviado ao cliente.
    const [emp] = await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M109', 'M109') RETURNING id");
    const [uni] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Unidade M109') RETURNING id", [emp!.id]);
    const [moto] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m109.moto', 'Motoboy M109', 'x') RETURNING id");
    const [cx] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m109.caixa', 'Caixa M109', 'x') RETURNING id");
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'motoboy', $2)", [moto!.id, uni!.id]);
    const [p] = await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES ($1, 'balcao', $2) RETURNING id", [uni!.id, cx!.id]);
    await q("BEGIN");
    await q("SET LOCAL session_replication_role = replica");
    const [s] = await q<{ id: number }>("INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por) VALUES ($1, $2, $3) RETURNING id", [uni!.id, moto!.id, cx!.id]);
    const [e] = await q<{ id: number }>("INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES ($1, $2, 1, 1) RETURNING id", [s!.id, p!.id]);
    await q("INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES ($1, 'aceita', $2), ($1, 'saiu', $2)", [e!.id, moto!.id]);
    // O aviso do cliente (só a linha do envio; a inscrição e o pedido online de mentira, com os gatilhos desligados).
    const [lp] = await q<{ id: number }>(
      "INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos) VALUES ($1, 'm109chave', 'retirada', 100, 0, 0, 100) RETURNING id",
      [p!.id],
    );
    const [ins] = await q<{ id: number }>(
      "INSERT INTO loja_aviso_inscricao (loja_pedido_id, endpoint, p256dh, auth, endpoint_resumo, etapa_inicial) VALUES ($1, 'https://fcm.googleapis.com/fcm/send/m109', $2, $3, decode(repeat('ab', 32), 'hex'), 'pago') RETURNING id",
      [lp!.id, "A".repeat(87), "B".repeat(22)],
    );
    await q("INSERT INTO loja_aviso_envio (inscricao_id, etapa, situacao, terminado_em) VALUES ($1, 'saiu_para_entrega', 'enviado', now())", [ins!.id]);
    await q("COMMIT");

    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await temSaida()).toBe(true);
    // O aviso de antes é da 1ª saída; a 2ª saída é outro aviso (a chave única conta a saída); a mesma saída de novo, não.
    expect((await q<{ saida: number }>("SELECT saida FROM loja_aviso_envio WHERE inscricao_id = $1", [ins!.id]))[0]!.saida).toBe(1);
    await q("INSERT INTO loja_aviso_envio (inscricao_id, etapa, saida) VALUES ($1, 'saiu_para_entrega', 2)", [ins!.id]);
    await expect(q("INSERT INTO loja_aviso_envio (inscricao_id, etapa, saida) VALUES ($1, 'saiu_para_entrega', 2)", [ins!.id])).rejects.toThrow(/loja_aviso_envio_uma_vez/);
    await expect(q("INSERT INTO loja_aviso_envio (inscricao_id, etapa, saida) VALUES ($1, 'pronto', 2)", [ins!.id])).rejects.toThrow(/loja_aviso_envio_saida/);
    await expect(q("UPDATE loja_aviso_envio SET saida = 3 WHERE inscricao_id = $1 AND saida = 2", [ins!.id])).rejects.toThrow(/só anda para a frente/);
    // O problema na entrega: só o motoboy da saída; nada muda nem se apaga.
    await expect(q("INSERT INTO entrega_problema (entrega_id, motivo, chave, por) VALUES ($1, 'moto', gen_random_uuid(), $2)", [e!.id, cx!.id])).rejects.toThrow(/só o motoboy/);
    await q("INSERT INTO entrega_problema (entrega_id, motivo, chave, por) VALUES ($1, 'moto', gen_random_uuid(), $2)", [e!.id, moto!.id]);
    await expect(q("INSERT INTO entrega_problema (entrega_id, motivo, chave, por) VALUES ($1, 'outro', gen_random_uuid(), $2)", [e!.id, moto!.id])).rejects.toThrow(/entrega_problema_outro/);
    await expect(q("UPDATE entrega_problema SET motivo = 'acidente'")).rejects.toThrow(/RC-17/);
    await expect(q("DELETE FROM entrega_problema")).rejects.toThrow(/RC-17/);
    // A retirada do iFood e a anulação: só de inserção.
    const [r] = await q<{ id: number }>("INSERT INTO entrega_ifood_retirada (unidade_id, codigo, entregador, chave, por) VALUES ($1, 'IF-1', 'Fulano', gen_random_uuid(), $2) RETURNING id", [uni!.id, cx!.id]);
    await expect(q("INSERT INTO entrega_ifood_retirada (unidade_id, codigo, entregador, chave, por) VALUES ($1, 'IF 1; --', 'Fulano', gen_random_uuid(), $2)", [uni!.id, cx!.id])).rejects.toThrow();
    await q("INSERT INTO entrega_ifood_retirada_anulada (retirada_id, motivo, por) VALUES ($1, 'Engano', $2)", [r!.id, cx!.id]);
    await expect(q("INSERT INTO entrega_ifood_retirada_anulada (retirada_id, motivo, por) VALUES ($1, 'De novo', $2)", [r!.id, cx!.id])).rejects.toThrow();
    await expect(q("TRUNCATE entrega_ifood_retirada_anulada")).rejects.toThrow(/RC-17/);
    // A inscrição da equipe: só termina e esvazia; um aparelho, uma ativa.
    await q("INSERT INTO sessao (id, usuario_id, expira_em) VALUES ('m109-sessao', $1, now() + interval '1 hour')", [moto!.id]);
    const [i] = await q<{ id: number }>(
      "INSERT INTO equipe_aviso_inscricao (usuario_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo) VALUES ($1, 'm109-sessao', 'https://fcm.googleapis.com/x', 'a', 'b', decode(repeat('cd', 32), 'hex')) RETURNING id",
      [moto!.id],
    );
    await expect(
      q("INSERT INTO equipe_aviso_inscricao (usuario_id, sessao_id, endpoint, p256dh, auth, endpoint_resumo) VALUES ($1, 'm109-sessao', 'https://fcm.googleapis.com/x', 'a', 'b', decode(repeat('cd', 32), 'hex'))", [moto!.id]),
    ).rejects.toThrow(/equipe_aviso_inscricao_aparelho/);
    await expect(q("UPDATE equipe_aviso_inscricao SET endpoint = 'https://fcm.googleapis.com/y' WHERE id = $1", [i!.id])).rejects.toThrow(/só termina/);
    await expect(q("UPDATE equipe_aviso_inscricao SET endpoint = NULL, p256dh = NULL, auth = NULL, limpa_em = now() WHERE id = $1", [i!.id])).rejects.toThrow();
    await q("UPDATE equipe_aviso_inscricao SET fim_em = now(), fim_motivo = 'parou' WHERE id = $1", [i!.id]);
    await q("UPDATE equipe_aviso_inscricao SET endpoint = NULL, p256dh = NULL, auth = NULL, limpa_em = now() WHERE id = $1", [i!.id]);
    await expect(q("UPDATE equipe_aviso_inscricao SET fim_motivo = 'sessao_terminou' WHERE id = $1", [i!.id])).rejects.toThrow(/só termina/);
    await expect(q("DELETE FROM equipe_aviso_inscricao")).rejects.toThrow(/RC-17/);
    const [av] = await q<{ id: string }>("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, expira_em) VALUES ($1, ARRAY['motoboy'], 'entrega.saida_nova', 'Saída nova', now() + interval '1 hour') RETURNING id", [uni!.id]);
    await q("INSERT INTO equipe_aviso_envio (inscricao_id, aviso_id) VALUES ($1, $2)", [i!.id, av!.id]);
    await expect(q("INSERT INTO equipe_aviso_envio (inscricao_id, aviso_id) VALUES ($1, $2)", [i!.id, av!.id])).rejects.toThrow(/equipe_aviso_envio_uma_vez/);
    await q("UPDATE equipe_aviso_envio SET situacao = 'enviado', terminado_em = now()");
    await expect(q("UPDATE equipe_aviso_envio SET situacao = 'desistiu'")).rejects.toThrow(/só anda para a frente/);

    // A volta é RECUSADA com histórico (RC-17; revisão do PR 415, M1): problema, retirada do iFood, inscrição da equipe ou aviso
    // da 2ª saída que já saiu. As migrações de depois da 0109 voltam antes, para a volta chegar à 0109.
    for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
    const recusada = () => expect(reverterUltima(URL, calado)).rejects.toThrow(/Volta da 0109 recusada/);
    await recusada();
    expect(await tabelas()).toEqual(TABELAS);
    await semGatilhos("DELETE FROM equipe_aviso_envio; DELETE FROM equipe_aviso_inscricao; DELETE FROM entrega_ifood_retirada_anulada; DELETE FROM entrega_ifood_retirada; DELETE FROM entrega_problema");
    // Só o aviso da 2ª saída que já saiu: recusada do mesmo jeito (não reescreve o "enviado" como "superado").
    await q("UPDATE loja_aviso_envio SET situacao = 'enviado', terminado_em = now() WHERE inscricao_id = $1 AND saida = 2", [ins!.id]);
    await recusada();
    expect((await q<{ situacao: string }>("SELECT situacao FROM loja_aviso_envio WHERE inscricao_id = $1 AND saida = 2", [ins!.id]))[0]!.situacao).toBe("enviado");
    await semGatilhos(`DELETE FROM loja_aviso_envio WHERE inscricao_id = ${Number(ins!.id)} AND saida = 2`);
    // O aviso da 3ª saída ainda pendente (nunca saiu) não impede: vira "superado".
    await q("INSERT INTO loja_aviso_envio (inscricao_id, etapa, saida) VALUES ($1, 'saiu_para_entrega', 3)", [ins!.id]);

    // A volta (destrutiva, só em teste e sem histórico): as tabelas somem; o pendente da 3ª saída fica superado e a chave de antes volta.
    expect(await reverterUltima(URL, calado)).toBe("0109");
    expect(await tabelas()).toEqual([]);
    expect(await temSaida()).toBe(false);
    expect((await q<{ situacao: string }>("SELECT situacao FROM loja_aviso_envio WHERE inscricao_id = $1 ORDER BY id", [ins!.id])).map((x) => x.situacao)).toEqual(["enviado", "superado"]);
    await expect(q("INSERT INTO loja_aviso_envio (inscricao_id, etapa) VALUES ($1, 'saiu_para_entrega')", [ins!.id])).rejects.toThrow(/loja_aviso_envio_uma_vez/);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect((await q<{ saida: number }>("SELECT saida FROM loja_aviso_envio WHERE inscricao_id = $1 ORDER BY id", [ins!.id])).map((x) => x.saida)).toEqual([1, 1]);
  });
});
