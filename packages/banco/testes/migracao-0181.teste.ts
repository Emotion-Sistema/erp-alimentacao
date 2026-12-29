/**
 * Migração 0181 (o pacote contábil do mês, E31 PR 1; decisão 0082), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. A ida cria os dados da empresa (com histórico), o pacote do mês, as versões com a fotografia e a entrega;
 * o banco confere o CNPJ, só aceita mês que já acabou, numera as versões sem pular, recusa uma versão igual à última (gerar
 * de novo sem mudança é a mesma versão), exige os dados da empresa de agora na fotografia, calcula a impressão, põe a própria
 * hora, deixa duas gerações ao mesmo tempo uma depois da outra, e confere o envio e o recebido. Nada se muda nem se apaga.
 * A volta sem dados tira tudo; com dados, é recusada (RC-17). Só dados fictícios (o CNPJ é inventado, com os dígitos certos).
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0181");

const TABELAS = ["contabil_pacote", "contabil_pacote_entrega", "contabil_pacote_versao", "empresa_cadastro"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);

/** Um CNPJ inventado com os dois dígitos verificadores certos (a mesma conta da empresa_cnpj_valido, migração 0053). */
function cnpjFicticio(base12: string): string {
  const dv = (numeros: string, pesos: number[]) => {
    const r = [...numeros].reduce((s, d, i) => s + Number(d) * pesos[i]!, 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = dv(base12 + d1, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base12}${d1}${d2}`;
}
const CNPJ_A = cnpjFicticio("123456780001");
const CNPJ_B = cnpjFicticio("987654320001");
const RAZAO = "EMPRESA FICTICIA 0181 LTDA";

type Base = { unidade: number; outra: number; pessoa: number };
let quantas = 0;
async function base(): Promise<Base> {
  quantas += 1;
  const [e] = await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0181', 'Fictícia') RETURNING id");
  const [u] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja Fictícia 0181') RETURNING id", [e!.id]);
  const [o] = await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Outra Loja Fictícia 0181') RETURNING id", [e!.id]);
  const [p] = await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia 0181', $1, 'x') RETURNING id", [`pessoa.ficticia.m181.${quantas}`]);
  return { unidade: u!.id, outra: o!.id, pessoa: p!.id };
}
const cadastro = async (unidade: number, pessoa: number, razao = RAZAO, cnpj = CNPJ_A, fantasia: string | null = "Casa Fictícia") =>
  (await q<{ id: number }>("INSERT INTO empresa_cadastro (unidade_id, razao_social, cnpj, nome_fantasia, por) VALUES ($1, $2, $3, $4, $5) RETURNING id", [unidade, razao, cnpj, fantasia, pessoa]))[0]!.id;
const pacote = async (unidade: number, pessoa: number, competencia: string) =>
  (await q<{ id: number }>("INSERT INTO contabil_pacote (unidade_id, competencia, criado_por) VALUES ($1, $2, $3) RETURNING id", [unidade, competencia, pessoa]))[0]!.id;
/** A fotografia de um mês, com os dados da empresa e as seções (o número de exemplo muda o conteúdo). */
const fotografia = (competencia: string, faturado: number, empresa: { razaoSocial: string; cnpj: string; nomeFantasia?: string | null } = { razaoSocial: RAZAO, cnpj: CNPJ_A, nomeFantasia: "Casa Fictícia" }) => ({
  formato: 1,
  competencia,
  simulacao: true,
  empresa,
  secoes: { faturamento: { totalCentavos: faturado, origem: [{ sessao: 1, centavos: faturado }] }, notas: { autorizadas: [] } },
});
const versao = (pacoteId: number, n: number, cadastroId: number, foto: object, pessoa: number, mudancas: unknown[] | null = null, c: { query: pg.Client["query"] } | null = null) => {
  const texto =
    "INSERT INTO contabil_pacote_versao (pacote_id, versao, empresa_cadastro_id, fotografia, impressao, mudancas, gerada_por) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, impressao, fotografia::text AS texto";
  const valores = [pacoteId, n, cadastroId, JSON.stringify(foto), "0".repeat(64), mudancas === null ? null : JSON.stringify(mudancas), pessoa];
  return c ? c.query<{ id: number; impressao: string; texto: string }>(texto, valores).then((r) => r.rows[0]!) : q<{ id: number; impressao: string; texto: string }>(texto, valores).then((r) => r[0]!);
};
const entrega = (versaoId: number, tipo: string, meio: string, dia: string, pessoa: number, observacao: string | null = null) =>
  q("INSERT INTO contabil_pacote_entrega (versao_id, tipo, meio, dia, observacao, por) VALUES ($1, $2, $3, $4, $5, $6)", [versaoId, tipo, meio, dia, observacao, pessoa]);
const hojeNaLoja = async (desloca = 0) =>
  (await q<{ d: string }>("SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date + $1::integer, 'YYYY-MM-DD') AS d", [desloca]))[0]!.d;
const mesDeHojeNaLoja = async () => (await q<{ d: string }>("SELECT to_char(date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD') AS d"))[0]!.d;
const NAO_MUDA = /não pode ser alterado nem apagado/;
/** A recusa do TRUNCATE pelo gatilho DA PRÓPRIA tabela (com CASCADE, o gatilho de uma tabela que aponta para ela também recusa). */
const SEM_TRUNCATE = (tabela: string) => new RegExp(`Registro de ${tabela} não pode ser alterado nem apagado`);
/** Uma conexão no papel (erp_app ou erp_worker), com as permissões que a implantação aplica. */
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

describe("migração 0181: o pacote contábil do mês", () => {
  it("ida e volta sem dados; ida de novo", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await reverterUltima(URL, calado)).toBe("0181");
    expect(await tabelas()).toEqual([]);
    const sobras = await q("SELECT proname FROM pg_proc WHERE proname IN ('contabil_pacote_regra', 'contabil_pacote_versao_regra', 'contabil_pacote_entrega_regra', 'empresa_cadastro_hora_do_banco')");
    expect(sobras).toEqual([]);
    await ida();
  });

  it("dados da empresa: CNPJ com os dígitos certos, razão social sem espaço sobrando; a hora é a do banco; nada muda nem se apaga", { timeout: 60_000 }, async () => {
    const b = await base();
    await expect(cadastro(b.unidade, b.pessoa, RAZAO, "12345678000100")).rejects.toThrow(/empresa_cadastro_cnpj_check/);
    await expect(cadastro(b.unidade, b.pessoa, RAZAO, "12.345.678/0001-95")).rejects.toThrow(/empresa_cadastro_cnpj_check/);
    await expect(cadastro(b.unidade, b.pessoa, ` ${RAZAO}`)).rejects.toThrow(/empresa_cadastro_razao_social_check/);
    await expect(cadastro(b.unidade, b.pessoa, "AB")).rejects.toThrow(/empresa_cadastro_razao_social_check/);
    const id = await cadastro(b.unidade, b.pessoa);
    const [antiga] = await q<{ id: number }>("INSERT INTO empresa_cadastro (unidade_id, razao_social, cnpj, por, em) VALUES ($1, $2, $3, $4, '2020-01-01') RETURNING id", [b.unidade, RAZAO, CNPJ_B, b.pessoa]);
    const [hora] = await q<{ agora: boolean }>("SELECT em > now() - interval '1 hour' AS agora FROM empresa_cadastro WHERE id = $1", [antiga!.id]);
    expect(hora!.agora).toBe(true);
    await expect(q("UPDATE empresa_cadastro SET razao_social = 'OUTRA' WHERE id = $1", [id])).rejects.toThrow(NAO_MUDA);
    await expect(q("DELETE FROM empresa_cadastro WHERE id = $1", [id])).rejects.toThrow(NAO_MUDA);
    await expect(q("TRUNCATE empresa_cadastro CASCADE")).rejects.toThrow(SEM_TRUNCATE("empresa_cadastro"));
    // Caractere invisível (espaço de largura zero, troca de direção) não entra: a empresa_texto_limpo da 0053.
    await expect(cadastro(b.unidade, b.pessoa, "EMPRESA\u200bFICTICIA LTDA")).rejects.toThrow(/empresa_cadastro_razao_social_check/);
    await expect(cadastro(b.unidade, b.pessoa, "EMPRESA FICTICIA\u202e LTDA")).rejects.toThrow(/empresa_cadastro_razao_social_check/);
    await expect(cadastro(b.unidade, b.pessoa, RAZAO, CNPJ_A, "Casa\u200bFictícia")).rejects.toThrow(/empresa_cadastro_nome_fantasia_check/);
  });

  it("o pacote é de um mês que já acabou na loja, um por loja e mês, no 1º dia do mês; nada muda", { timeout: 60_000 }, async () => {
    const b = await base();
    await expect(pacote(b.unidade, b.pessoa, await mesDeHojeNaLoja())).rejects.toThrow(/ainda não terminou na loja/);
    await expect(pacote(b.unidade, b.pessoa, "2026-03-15")).rejects.toThrow(/contabil_pacote_competencia_check/);
    await expect(pacote(b.unidade, b.pessoa, "2025-12-01")).rejects.toThrow(/contabil_pacote_competencia_check/);
    const id = await pacote(b.unidade, b.pessoa, "2026-03-01");
    await expect(pacote(b.unidade, b.pessoa, "2026-03-01")).rejects.toThrow(/contabil_pacote_um_por_mes/);
    await pacote(b.outra, b.pessoa, "2026-03-01"); // outra loja, o mesmo mês: outro pacote
    await expect(q("UPDATE contabil_pacote SET competencia = '2026-04-01' WHERE id = $1", [id])).rejects.toThrow(NAO_MUDA);
    await expect(q("DELETE FROM contabil_pacote WHERE id = $1", [id])).rejects.toThrow(NAO_MUDA);
    await expect(q("TRUNCATE contabil_pacote CASCADE")).rejects.toThrow(SEM_TRUNCATE("contabil_pacote"));
  });

  it("versões: a 1, depois só com mudança (a mesma fotografia é a mesma versão), em ordem, com a lista do que mudou; a impressão é o sha256 da fotografia", { timeout: 60_000 }, async () => {
    const b = await base();
    const cad = await cadastro(b.unidade, b.pessoa);
    const p = await pacote(b.unidade, b.pessoa, "2026-04-01");
    // A versão 1 não tem "o que mudou"; e não começa na 2.
    await expect(versao(p, 1, cad, fotografia("2026-04", 1000), b.pessoa, ["x"])).rejects.toThrow(/contabil_pacote_versao_mudancas/);
    await expect(versao(p, 2, cad, fotografia("2026-04", 1000), b.pessoa, ["x"])).rejects.toThrow(/fora de ordem: a próxima é a 1/);
    const v1 = await versao(p, 1, cad, fotografia("2026-04", 1000), b.pessoa);
    // O banco calcula a impressão (a informada, de zeros, não vale): o sha256 do texto da fotografia.
    expect(v1.impressao).toBe(createHash("sha256").update(v1.texto, "utf8").digest("hex"));
    // Gerar de novo sem mudança: a mesma fotografia é recusada (o domínio devolve a versão 1). A ordem das chaves não conta.
    await expect(versao(p, 2, cad, fotografia("2026-04", 1000), b.pessoa, ["nada"])).rejects.toThrow(/Nada mudou desde a versão 1/);
    const mesmaEmOutraOrdem = { secoes: fotografia("2026-04", 1000).secoes, empresa: { cnpj: CNPJ_A, nomeFantasia: "Casa Fictícia", razaoSocial: RAZAO }, simulacao: true, competencia: "2026-04", formato: 1 };
    await expect(versao(p, 2, cad, mesmaEmOutraOrdem, b.pessoa, ["nada"])).rejects.toThrow(/Nada mudou desde a versão 1/);
    // Com mudança: a 2 pede a lista do que mudou e não pula número.
    await expect(versao(p, 2, cad, fotografia("2026-04", 1500), b.pessoa)).rejects.toThrow(/contabil_pacote_versao_mudancas/);
    await expect(versao(p, 2, cad, fotografia("2026-04", 1500), b.pessoa, [])).rejects.toThrow(/contabil_pacote_versao_mudancas_check/);
    await expect(versao(p, 3, cad, fotografia("2026-04", 1500), b.pessoa, ["faturamento"])).rejects.toThrow(/fora de ordem: a próxima é a 2/);
    const v2 = await versao(p, 2, cad, fotografia("2026-04", 1500), b.pessoa, [{ secao: "faturamento", antes: 1000, depois: 1500 }]);
    expect(v2.impressao).not.toBe(v1.impressao);
    // Voltar ao que era na 1 é uma mudança em relação à 2 (compara com a última): nasce a 3, igual à 1 nos números.
    const v3 = await versao(p, 3, cad, fotografia("2026-04", 1000), b.pessoa, [{ secao: "faturamento", antes: 1500, depois: 1000 }]);
    expect(v3.impressao).toBe(v1.impressao);
    // Nada muda nem se apaga: a versão 1 continua lá, "substituída" pelas de depois.
    await expect(q("UPDATE contabil_pacote_versao SET fotografia = '{}' WHERE id = $1", [v1.id])).rejects.toThrow(NAO_MUDA);
    await expect(q("DELETE FROM contabil_pacote_versao WHERE id = $1", [v1.id])).rejects.toThrow(NAO_MUDA);
    await expect(q("TRUNCATE contabil_pacote_versao CASCADE")).rejects.toThrow(SEM_TRUNCATE("contabil_pacote_versao"));
    expect((await q<{ versao: number }>("SELECT versao FROM contabil_pacote_versao WHERE pacote_id = $1 ORDER BY versao", [p])).map((r) => r.versao)).toEqual([1, 2, 3]);
    // A hora é a do banco.
    const [v4] = await q<{ agora: boolean }>(
      "INSERT INTO contabil_pacote_versao (pacote_id, versao, empresa_cadastro_id, fotografia, impressao, mudancas, gerada_por, gerada_em) VALUES ($1, 4, $2, $3, $4, '[\"x\"]', $5, '2020-01-01') RETURNING gerada_em > now() - interval '1 hour' AS agora",
      [p, cad, JSON.stringify(fotografia("2026-04", 2000)), "0".repeat(64), b.pessoa],
    );
    expect(v4!.agora).toBe(true);
  });

  it("a fotografia bate com o mês e com os dados da empresa de agora, da mesma loja", { timeout: 60_000 }, async () => {
    const b = await base();
    const antigo = await cadastro(b.unidade, b.pessoa);
    const daOutra = await cadastro(b.outra, b.pessoa, "OUTRA EMPRESA FICTICIA LTDA", CNPJ_B);
    const p = await pacote(b.unidade, b.pessoa, "2026-05-01");
    await expect(versao(p, 1, daOutra, fotografia("2026-05", 1, { razaoSocial: "OUTRA EMPRESA FICTICIA LTDA", cnpj: CNPJ_B, nomeFantasia: "Casa Fictícia" }), b.pessoa)).rejects.toThrow(/dados da empresa de agora/);
    await expect(versao(p, 1, antigo, fotografia("2026-06", 1), b.pessoa)).rejects.toThrow(/não bate com o mês ou com os dados da empresa/);
    await expect(versao(p, 1, antigo, fotografia("2026-05", 1, { razaoSocial: RAZAO, cnpj: CNPJ_B, nomeFantasia: "Casa Fictícia" }), b.pessoa)).rejects.toThrow(/não bate/);
    await expect(versao(p, 1, antigo, fotografia("2026-05", 1, { razaoSocial: "OUTRA LTDA", cnpj: CNPJ_A, nomeFantasia: "Casa Fictícia" }), b.pessoa)).rejects.toThrow(/não bate/);
    await expect(versao(p, 1, antigo, { ...fotografia("2026-05", 1), formato: "1" }, b.pessoa)).rejects.toThrow(/não bate/);
    await expect(versao(p, 1, antigo, { ...fotografia("2026-05", 1), simulacao: "sim" }, b.pessoa)).rejects.toThrow(/não bate/);
    await expect(versao(p, 1, antigo, { ...fotografia("2026-05", 1), secoes: [] }, b.pessoa)).rejects.toThrow(/não bate/);
    // Os dados da empresa mudaram (nova linha, sem nome fantasia): a versão usa a nova, e a antiga não vale mais.
    const novo = await cadastro(b.unidade, b.pessoa, "EMPRESA FICTICIA 0181 NOVA LTDA", CNPJ_A, null);
    const nova = { razaoSocial: "EMPRESA FICTICIA 0181 NOVA LTDA", cnpj: CNPJ_A, nomeFantasia: null };
    await expect(versao(p, 1, antigo, fotografia("2026-05", 1), b.pessoa)).rejects.toThrow(/dados da empresa de agora/);
    await expect(versao(p, 1, novo, fotografia("2026-05", 1, { ...nova, nomeFantasia: "Casa Fictícia" }), b.pessoa)).rejects.toThrow(/não bate/);
    // Sem nome fantasia: a chave vai com null. Ausente ou com uma chave a mais é recusado (senão ausente e null seriam duas
    // fotografias diferentes da mesma empresa, e "gerar de novo" faria uma versão nova sem nada mudar).
    await expect(versao(p, 1, novo, fotografia("2026-05", 1, { razaoSocial: nova.razaoSocial, cnpj: CNPJ_A }), b.pessoa)).rejects.toThrow(/não bate/);
    await expect(versao(p, 1, novo, fotografia("2026-05", 1, { ...nova, apelido: "x" } as typeof nova), b.pessoa)).rejects.toThrow(/não bate/);
    await versao(p, 1, novo, fotografia("2026-05", 1, nova), b.pessoa);
    await expect(versao(p, 2, novo, fotografia("2026-05", 1, { razaoSocial: nova.razaoSocial, cnpj: CNPJ_A }), b.pessoa, ["nada"])).rejects.toThrow(/não bate/);
    await expect(versao(p, 2, novo, fotografia("2026-05", 1, nova), b.pessoa, ["nada"])).rejects.toThrow(/Nada mudou desde a versão 1/);
  });

  it("duas gerações ao mesmo tempo: a segunda espera a primeira e vê a versão dela (não grava duas versões 2)", { timeout: 60_000 }, async () => {
    const b = await base();
    const cad = await cadastro(b.unidade, b.pessoa);
    const p = await pacote(b.unidade, b.pessoa, "2026-06-01");
    await versao(p, 1, cad, fotografia("2026-06", 100), b.pessoa);
    const um = new pg.Client({ connectionString: URL });
    const dois = new pg.Client({ connectionString: URL });
    await um.connect();
    await dois.connect();
    try {
      await um.query("BEGIN");
      await dois.query("BEGIN");
      await versao(p, 2, cad, fotografia("2026-06", 200), b.pessoa, ["faturamento"], um);
      // A segunda fica parada na trava do pacote até a primeira terminar.
      let terminou = false;
      const segunda = versao(p, 2, cad, fotografia("2026-06", 300), b.pessoa, ["faturamento"], dois).finally(() => (terminou = true));
      segunda.catch(() => undefined);
      await new Promise((r) => setTimeout(r, 700));
      expect(terminou).toBe(false);
      await um.query("COMMIT");
      // Depois da trava ela vê a versão 2 da primeira: é recusada pela regra (não pela chave única no fim).
      await expect(segunda).rejects.toThrow(/fora de ordem: a próxima é a 3/);
      await dois.query("ROLLBACK");
    } finally {
      await um.end();
      await dois.end();
    }
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM contabil_pacote_versao WHERE pacote_id = $1", [p]))[0]!.n).toBe(2);
  });

  it("entrega: Enviado de hoje para trás (até o dia da versão), por onde foi; Recebido depois do envio, uma vez; nada muda", { timeout: 60_000 }, async () => {
    const b = await base();
    const cad = await cadastro(b.unidade, b.pessoa);
    const p = await pacote(b.unidade, b.pessoa, "2026-07-01");
    const v = (await versao(p, 1, cad, fotografia("2026-07", 100), b.pessoa)).id;
    const hoje = await hojeNaLoja();
    await expect(entrega(v, "enviado", "email", await hojeNaLoja(1), b.pessoa)).rejects.toThrow(/até hoje/);
    await expect(entrega(v, "enviado", "email", await hojeNaLoja(-1), b.pessoa)).rejects.toThrow(/quando a versão foi gerada/);
    await expect(entrega(v, "recebido", "whatsapp", hoje, b.pessoa)).rejects.toThrow(/depois do envio/);
    await expect(entrega(v, "enviado", "outro", hoje, b.pessoa)).rejects.toThrow(/contabil_pacote_entrega_outro/);
    await expect(entrega(v, "enviado", "pombo", hoje, b.pessoa)).rejects.toThrow(/contabil_pacote_entrega_meio_check/);
    await entrega(v, "enviado", "email", hoje, b.pessoa);
    // Dois toques no "Enviado": um envio só. Reenviar por outro meio é outro envio.
    await expect(entrega(v, "enviado", "email", hoje, b.pessoa)).rejects.toThrow(/contabil_pacote_entrega_envio_unico/);
    await entrega(v, "enviado", "outro", hoje, b.pessoa, "Pen drive entregue no escritório");
    await entrega(v, "recebido", "whatsapp", hoje, b.pessoa);
    await expect(entrega(v, "recebido", "email", hoje, b.pessoa)).rejects.toThrow(/contabil_pacote_entrega_um_recebido/);
    await expect(q("UPDATE contabil_pacote_entrega SET dia = dia WHERE versao_id = $1", [v])).rejects.toThrow(NAO_MUDA);
    await expect(q("DELETE FROM contabil_pacote_entrega WHERE versao_id = $1", [v])).rejects.toThrow(NAO_MUDA);
    await expect(q("TRUNCATE contabil_pacote_entrega")).rejects.toThrow(SEM_TRUNCATE("contabil_pacote_entrega"));
    await expect(entrega(v, "enviado", "whatsapp", hoje, b.pessoa, "Mandei\u200b de novo")).rejects.toThrow(/contabil_pacote_entrega_observacao_check/);
    const [hora] = await q<{ agora: boolean }>("SELECT bool_and(em > now() - interval '1 hour') AS agora FROM contabil_pacote_entrega WHERE versao_id = $1", [v]);
    expect(hora!.agora).toBe(true);
  });

  it("o mês acabou e o dia são os da LOJA, no fuso dela: virada de setembro para outubro com o relógio fixado, com a sessão em UTC e em outro fuso", { timeout: 60_000 }, async () => {
    const b = await base();
    await q("UPDATE unidade SET fuso_horario = 'Asia/Tokyo' WHERE id = $1", [b.outra]);
    const acabou = async (unidade: number, em: string) =>
      (await q<{ r: boolean }>("SELECT contabil_mes_acabou($1, '2026-09-01', $2::timestamptz) AS r", [unidade, em]))[0]!.r;
    const dia = async (unidade: number, em: string) => (await q<{ d: string }>("SELECT to_char(contabil_dia_da_loja($1, $2::timestamptz), 'YYYY-MM-DD') AS d", [unidade, em]))[0]!.d;
    try {
      for (const fusoDaSessao of ["UTC", "Asia/Tokyo", "America/Sao_Paulo"]) {
        await q(`SET TIME ZONE '${fusoDaSessao}'`);
        // Loja em São Paulo (UTC-3): setembro só acaba às 03:00 UTC de 01/10.
        expect(await acabou(b.unidade, "2026-10-01 02:59:59+00"), fusoDaSessao).toBe(false);
        expect(await acabou(b.unidade, "2026-10-01 03:00:00+00"), fusoDaSessao).toBe(true);
        expect(await dia(b.unidade, "2026-10-01 02:59:59+00"), fusoDaSessao).toBe("2026-09-30");
        expect(await dia(b.unidade, "2026-10-01 03:00:00+00"), fusoDaSessao).toBe("2026-10-01");
        // Loja em Tóquio (UTC+9): setembro acaba às 15:00 UTC de 30/09.
        expect(await acabou(b.outra, "2026-09-30 14:59:59+00"), fusoDaSessao).toBe(false);
        expect(await acabou(b.outra, "2026-09-30 15:00:00+00"), fusoDaSessao).toBe(true);
        expect(await dia(b.outra, "2026-09-30 15:00:00+00"), fusoDaSessao).toBe("2026-10-01");
      }
    } finally {
      await q("RESET TIME ZONE");
    }
    // Loja que não existe: o mês não "acabou" (o pacote não nasce).
    expect((await q<{ r: boolean }>("SELECT contabil_mes_acabou(-1, '2026-09-01', now()) AS r"))[0]!.r).toBe(false);
  });

  it("papéis: o worker só lê as quatro tabelas; a gestão grava (e trava a linha com FOR UPDATE nos gatilhos)", { timeout: 60_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    for (const t of TABELAS) {
      const [p] = await q<{ ler: boolean; inserir: boolean; mudar: boolean; apagar: boolean }>(
        "SELECT has_table_privilege('erp_worker', $1, 'SELECT') AS ler, has_table_privilege('erp_worker', $1, 'INSERT') AS inserir, has_table_privilege('erp_worker', $1, 'UPDATE') AS mudar, has_table_privilege('erp_worker', $1, 'DELETE') AS apagar",
        [t],
      );
      expect(p, t).toEqual({ ler: true, inserir: false, mudar: false, apagar: false });
    }
    // A gestão: o caminho inteiro (cadastro, pacote, versão e envio), com as travas dos gatilhos.
    const ids = await comoPapel("erp_app", async (x) => {
      const cad = (await x.query<{ id: number }>("INSERT INTO empresa_cadastro (unidade_id, razao_social, cnpj, nome_fantasia, por) VALUES ($1, $2, $3, 'Casa Fictícia', $4) RETURNING id", [b.unidade, RAZAO, CNPJ_A, b.pessoa])).rows[0]!.id;
      const pac = (await x.query<{ id: number }>("INSERT INTO contabil_pacote (unidade_id, competencia, criado_por) VALUES ($1, '2026-08-01', $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
      const v = (await versao(pac, 1, cad, fotografia("2026-08", 10), b.pessoa, null, x)).id;
      await x.query("INSERT INTO contabil_pacote_entrega (versao_id, tipo, meio, dia, por) VALUES ($1, 'enviado', 'email', (now() AT TIME ZONE 'America/Sao_Paulo')::date, $2)", [v, b.pessoa]);
      await expect(x.query("DELETE FROM contabil_pacote_entrega WHERE versao_id = $1", [v])).rejects.toThrow(/permission denied/);
      return { cad, pac, v };
    });
    // O worker lê, e nenhuma gravação passa.
    await comoPapel("erp_worker", async (x) => {
      expect((await x.query("SELECT 1 FROM contabil_pacote_versao WHERE id = $1", [ids.v])).rows).toHaveLength(1);
      const negado = /permission denied/;
      await expect(x.query("INSERT INTO empresa_cadastro (unidade_id, razao_social, cnpj, por) VALUES ($1, $2, $3, $4)", [b.unidade, RAZAO, CNPJ_B, b.pessoa])).rejects.toThrow(negado);
      await expect(x.query("INSERT INTO contabil_pacote (unidade_id, competencia, criado_por) VALUES ($1, '2026-02-01', $2)", [b.unidade, b.pessoa])).rejects.toThrow(negado);
      await expect(versao(ids.pac, 2, ids.cad, fotografia("2026-08", 20), b.pessoa, ["faturamento"], x)).rejects.toThrow(negado);
      await expect(x.query("INSERT INTO contabil_pacote_entrega (versao_id, tipo, meio, dia, por) VALUES ($1, 'recebido', 'email', (now() AT TIME ZONE 'America/Sao_Paulo')::date, $2)", [ids.v, b.pessoa])).rejects.toThrow(negado);
      await expect(x.query("SELECT 1 FROM contabil_pacote WHERE id = $1 FOR UPDATE", [ids.pac])).rejects.toThrow(negado);
    });
  });

  it("com dados, a volta é recusada (o histórico não se apaga); num banco novo sem dados, volta", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0181 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0181");
    expect(await tabelas()).toEqual([]);
    await ida();
  });
});
