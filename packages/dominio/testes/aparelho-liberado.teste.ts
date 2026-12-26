/**
 * Aparelho liberado pelo QR do sócio (decisão 0075; migração 0152), contra o PostgreSQL de verdade e com os papéis de
 * verdade: a gestão como `erp_app` (as permissões de cada implantação). O QR de 2 minutos, uma vez só, guardado só pelo
 * HMAC; a leitura (vencido, trocado, cancelado, errado, de quem perdeu o cargo, o limite de erros), a corrida de vários
 * aparelhos lendo o mesmo QR, a leitura repetida pelo mesmo aparelho (idempotente), o cargo sem permissão e o tablet da
 * cozinha recusados, a revogação (as sessões caem), a lista sem dado interno, o código do terminal do servidor, e o portão
 * ligado (num banco só deste teste): senha certa em aparelho não liberado não entra, aparelho revogado não entra, e as
 * corridas da entrada com o portão e com a revogação. Auditoria com autor e hora. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  aparelhoConhecido,
  aparelhoLiberado,
  CARGOS,
  cancelarQrDoAparelho,
  cpfFicticio,
  criarUsuario,
  desligarUsuario,
  emitirAparelho,
  entrar,
  exigeSegundoFator,
  gerarQrDoAparelho,
  gerarQrPeloServidor,
  LEITURA_DO_QR_BLOQUEADA,
  LIMITE_DA_LEITURA_DO_QR,
  liberarAparelhoPeloQr,
  liberarEsteAparelho,
  listarAparelhos,
  mudarPortaoDosAparelhos,
  normalizarCodigoDoAparelho,
  pode,
  portaoDosAparelhos,
  QR_DO_APARELHO_NAO_SERVIU,
  registrarAparelhoConhecido,
  resumoDoCodigoDoAparelho,
  revogarAparelho,
  revogarAparelhosDaPessoa,
  situacaoDoQrDoAparelho,
  REVOGAR_O_PROPRIO_APARELHO,
  ULTIMO_APARELHO_DE_QUEM_LIBERA,
  SENHA_DE_TESTE,
  situacaoDoAparelho,
  sortearCodigoDoAparelho,
  APARELHO_NAO_LIBERADO,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, codigoAgora, comBancoSoDoTeste, naMesmaJanela, passarSegundoFator, prepararDados, segredoDoTeste } from "./apoio";

let db: Banco;
let app: Banco;
let socio: Ator;
let dono: Ator;
let programador: Ator;
let caixa: Ator;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b = "Aparelho") => `${b} ${s} ${++n}`;
let ips = 0;
const ip = () => `10.77.${(ips >> 8) & 255}.${ips++ & 255}`;
const origem = (o: Partial<{ ip: string | null; agente: string | null; aparelho: string | null }> = {}) => ({ ip: ip(), agente: "Navegador de teste (Android)", aparelho: null, ...o });

function bancoDoPapel(url: string, papel: "erp_app"): Banco {
  const u = new URL(url);
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 6);
}
async function aplicarPapeis(banco: Banco) {
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(banco);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(banco);
}

/** A auditoria de um alvo: o QR (`aparelho_qr`) ou o aparelho (`aparelho`); os números dos dois se repetem. */
const auditoria = async (banco: Banco, acao: string, alvoId: number | string, alvoTipo = "aparelho_qr") =>
  (
    await sql<{ usuario_id: number | null; resultado: string; detalhes: Record<string, unknown>; ocorrido_em: Date; ip: string | null }>`
      SELECT usuario_id, resultado, detalhes, ocorrido_em, ip FROM auditoria
      WHERE acao = ${acao} AND alvo_id = ${String(alvoId)} AND alvo_tipo = ${alvoTipo} ORDER BY id`.execute(banco)
  ).rows;
const qrDoBanco = async (banco: Banco, id: number) =>
  (await sql<{ resumo: string; usado_em: Date | null; aparelho_id: string | null; encerramento: string | null; minutos: number }>`
    SELECT resumo, usado_em, aparelho_id::text AS aparelho_id, encerramento, extract(epoch FROM expira_em - criado_em)::int / 60 AS minutos FROM aparelho_qr WHERE id = ${id}`.execute(banco)).rows[0]!;
/** Simula o tempo passando (só no banco de teste, com os gatilhos desligados). */
async function envelhecerQr(banco: Banco, id: number, minutos: number) {
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE aparelho_qr SET criado_em = criado_em - make_interval(mins => ${minutos}), expira_em = expira_em - make_interval(mins => ${minutos}) WHERE id = ${id}`.execute(trx);
  });
}
/** Entra como a pessoa num aparelho (o cookie), passando o segundo fator quando o cargo pede. */
async function entrarNoAparelho(banco: Banco, login: string, aparelho: string | null, senha = SENHA_DE_TESTE): Promise<Ator> {
  const r = await entrar(banco, { login, senha }, { ip: ip(), agente: "teste", aparelho, portaPublica: true });
  return exigeSegundoFator(r.ator.cargos) ? passarSegundoFator(banco, r.ator) : r.ator;
}
const loginDo = (cargo: string) => cargo.replace("_", ".");
/** Um código do autenticador que não é o de agora (o último número trocado). */
const codigoErrado = (usuarioId: number) => codigoAgora(segredoDoTeste(usuarioId)!).replace(/.$/, (c) => String((Number(c) + 5) % 10));

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await aplicarPapeis(db);
  app = bancoDoPapel(process.env.DATABASE_URL_TESTE!, "erp_app");
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  programador = await atorDoCargo(db, "programador");
  caixa = await atorDoCargo(db, "caixa");
});
afterAll(async () => {
  await app?.destroy();
  await db?.destroy();
});

describe("o código do QR", () => {
  it("10 caracteres sem 0, O, 1, I nem L; aceita digitado com hífen, espaço e minúsculas; recusa o resto", () => {
    for (let i = 0; i < 50; i++) expect(sortearCodigoDoAparelho()).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
    expect(normalizarCodigoDoAparelho("abcde-fghjk")).toBe("ABCDEFGHJK");
    expect(normalizarCodigoDoAparelho(" ABCDE FGHJK ")).toBe("ABCDEFGHJK");
    for (const torto of ["ABCDE-FGHJ0", "ABCDE", 12345, null, "A".repeat(41)]) expect(normalizarCodigoDoAparelho(torto)).toBeNull();
  });
});

describe("gerar o QR na conta do sócio (papel erp_app)", () => {
  it("o código aparece uma vez; o banco guarda só o HMAC, com 2 minutos do relógio dele; gerar outro troca o de antes", async () => {
    const a = await gerarQrDoAparelho(app, socio, { nome: nome("Tablet do caixa") });
    expect(a.codigo).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
    expect(a.codigoNaTela).toBe(`${a.codigo.slice(0, 5)}-${a.codigo.slice(5)}`);
    expect(a.valeSegundos).toBe(120);
    const guardado = await qrDoBanco(db, a.id);
    expect(guardado).toMatchObject({ resumo: resumoDoCodigoDoAparelho(a.codigo), minutos: 2, usado_em: null });
    // Nem o código nem o resumo sem chave estão no banco.
    const tudo = JSON.stringify((await sql`SELECT * FROM aparelho_qr WHERE id = ${a.id}`.execute(db)).rows);
    expect(tudo).not.toContain(a.codigo);
    const b = await gerarQrDoAparelho(app, socio, { nome: nome() });
    expect((await qrDoBanco(db, a.id)).encerramento).toBe("substituido");
    await expect(liberarAparelhoPeloQr(app, { codigo: a.codigo }, origem())).rejects.toThrow(QR_DO_APARELHO_NAO_SERVIU);
    // Auditoria: com autor e hora, o número do QR, nunca o código.
    const aud = await auditoria(db, "aparelhos.liberar", b.id);
    expect(aud).toHaveLength(1);
    expect(aud[0]).toMatchObject({ usuario_id: socio.usuarioId, resultado: "permitido", detalhes: { operacao: "gerar_qr", trocados: [String(a.id)] } });
    expect(JSON.stringify(aud)).not.toContain(b.codigo);
    await cancelarQrDoAparelho(app, socio, b.id);
  });

  it("nome obrigatório (2 a 40 letras) e nada além dele", async () => {
    await expect(gerarQrDoAparelho(app, socio, {})).rejects.toThrow(/nome ao aparelho/);
    await expect(gerarQrDoAparelho(app, socio, { nome: "x" })).rejects.toThrow(/pelo menos 2/);
    await expect(gerarQrDoAparelho(app, socio, { nome: "x".repeat(41) })).rejects.toThrow(/no máximo 40/);
    await expect(gerarQrDoAparelho(app, socio, { nome: "Tablet", criadoPor: 1 })).rejects.toThrow();
  });

  it("cargo sem permissão: só sócios, administrador e programador geram QR, veem a lista, revogam e mudam o portão; a recusa fica na auditoria", async () => {
    for (const cargo of CARGOS) {
      const a = cargo === "caixa" ? caixa : await atorDoCargo(db, cargo, loginDo(cargo));
      const deveLiberar = ["dono", "gerente_geral", "administrador", "programador"].includes(cargo);
      expect(pode(cargo, "aparelhos.liberar"), cargo).toBe(deveLiberar);
      expect(pode(cargo, "aparelhos.gerenciar"), cargo).toBe(deveLiberar);
      if (deveLiberar) continue;
      const antes = Number((await sql<{ m: string | null }>`SELECT max(id) AS m FROM auditoria`.execute(db)).rows[0]!.m ?? 0);
      await expect(gerarQrDoAparelho(app, a, { nome: nome() }), cargo).rejects.toThrow("Seu cargo não permite esta ação.");
      await expect(listarAparelhos(app, a, { aparelho: null }), cargo).rejects.toThrow("Seu cargo não permite esta ação.");
      await expect(revogarAparelho(app, a, 1, { motivo: "teste" }), cargo).rejects.toThrow("Seu cargo não permite esta ação.");
      await expect(mudarPortaoDosAparelhos(app, a, { exigir: true }, { aparelho: null }), cargo).rejects.toThrow("Seu cargo não permite esta ação.");
      await expect(liberarEsteAparelho(app, a, { nome: nome() }, { aparelho: null, agente: null }), cargo).rejects.toThrow("Seu cargo não permite esta ação.");
      const recusas = await sql<{ acao: string }>`SELECT acao FROM auditoria WHERE id > ${antes} AND usuario_id = ${a.usuarioId} AND resultado = 'recusado' ORDER BY id`.execute(db);
      expect(recusas.rows.map((x) => x.acao), cargo).toEqual(["aparelhos.liberar", "aparelhos.gerenciar", "aparelhos.gerenciar", "aparelhos.gerenciar", "aparelhos.liberar"]);
    }
    // Sem sessão e no tablet da cozinha (estação), também não.
    await expect(gerarQrDoAparelho(app, null, { nome: nome() })).rejects.toThrow(/Entre com seu usuário/);
    await expect(gerarQrDoAparelho(app, { ...programador, sessaoId: null, estacaoId: 1 }, { nome: nome() })).rejects.toThrow(/não no tablet da cozinha/);
  });
});

describe("ler o QR no aparelho novo (sem sessão)", () => {
  it("libera um aparelho novo: cookie novo, nome, quem liberou, o navegador; o QR fica usado; auditoria em nome de quem gerou; aviso no sino", async () => {
    // O navegador já tinha um aparelho conhecido (não liberado), de uma entrada de antes.
    const login = `caixa.velho.${s}.${++n}`;
    const u = await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Caixa ${login}`, login, senha: SENHA_DE_TESTE, cargo: "caixa", unidadeId: dono.unidadeId });
    const velho = (await registrarAparelhoConhecido(db, u.id, null))!;
    expect(velho).toBeTruthy();
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("Tablet do caixa") });
    const o = origem({ aparelho: velho });
    const r = await liberarAparelhoPeloQr(app, { codigo: qr.codigoNaTela.toLowerCase() }, o);
    expect(r.jaEstava).toBe(false);
    expect(r.token).not.toBe(velho);
    expect(aparelhoConhecido(r.token)).toBe(true);
    expect(await aparelhoLiberado(db, r.token)).toEqual({ id: String(r.aparelhoId), nome: qr.nome });
    expect(await situacaoDoAparelho(app, r.token)).toEqual({ liberado: true, nome: qr.nome, exigido: false });
    // O cookie trocado (revogado) é de um estranho: não diz se o portão está ligado (L8); com sessão, diz.
    expect(await situacaoDoAparelho(app, velho)).toEqual({ liberado: false, nome: null, exigido: null });
    expect(await situacaoDoAparelho(app, null)).toEqual({ liberado: false, nome: null, exigido: null });
    expect(await situacaoDoAparelho(app, emitirAparelho())).toEqual({ liberado: false, nome: null, exigido: null });
    expect(await situacaoDoAparelho(app, null, true)).toEqual({ liberado: false, nome: null, exigido: false });
    const linha = (
      await sql<{ liberado_por: number; via: string; agente: string; nome: string }>`SELECT liberado_por, via, agente, nome FROM aparelho_conhecido WHERE id = ${r.aparelhoId}`.execute(db)
    ).rows[0]!;
    expect(linha).toEqual({ liberado_por: socio.usuarioId, via: "qr", agente: "Navegador de teste (Android)", nome: qr.nome });
    expect(await qrDoBanco(db, qr.id)).toMatchObject({ aparelho_id: String(r.aparelhoId) });
    // O cookie que o navegador tinha (não liberado) foi revogado: o aparelho é um só.
    const antigo = (await sql<{ motivo: string; revogado_por: number }>`SELECT motivo, revogado_por FROM aparelho_conhecido WHERE motivo LIKE ${`%nº ${r.aparelhoId}.`}`.execute(db)).rows;
    expect(antigo).toEqual([{ motivo: `Trocado pelo aparelho liberado nº ${r.aparelhoId}.`, revogado_por: socio.usuarioId }]);
    const aud = await auditoria(db, "aparelhos.liberar", r.aparelhoId, "aparelho");
    expect(aud).toHaveLength(1);
    expect(aud[0]).toMatchObject({ usuario_id: socio.usuarioId, resultado: "permitido", ip: o.ip, detalhes: { operacao: "ler_qr", qr: qr.id, nome: qr.nome } });
    const aviso = await sql<{ texto: string; para_cargos: string[] }>`SELECT texto, para_cargos FROM aviso WHERE tipo = 'aparelhos.seguranca' AND (dados->>'aparelhoId')::bigint = ${r.aparelhoId}`.execute(db);
    expect(aviso.rows.length).toBeGreaterThan(0);
    expect(aviso.rows[0]!.para_cargos).toEqual(["dono", "gerente_geral", "administrador", "programador"]);
    expect(aviso.rows[0]!.texto).toContain(qr.nome);
  });

  it("dois aparelhos lendo o mesmo QR ao mesmo tempo: só um libera; os outros recebem a mesma recusa; a tentativa fica na auditoria", async () => {
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("Corrida") });
    const resultados = await Promise.allSettled(Array.from({ length: 5 }, () => liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem())));
    const ok = resultados.filter((x) => x.status === "fulfilled");
    const recusas = resultados.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(recusas.map((x) => (x.reason as Error).message)).toEqual(Array(4).fill(QR_DO_APARELHO_NAO_SERVIU));
    const liberados = await sql<{ id: string }>`SELECT a.id::text AS id FROM aparelho_conhecido a JOIN aparelho_qr q ON q.aparelho_id = a.id WHERE q.id = ${qr.id}`.execute(db);
    expect(liberados.rows).toHaveLength(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_conhecido WHERE nome = ${qr.nome}`.execute(db)).rows[0]!.n).toBe(1);
    const aud = await auditoria(db, "aparelhos.liberar", qr.id);
    expect(aud.filter((x) => x.resultado === "recusado").map((x) => x.detalhes.motivo)).toEqual(Array(4).fill("usado"));
  });

  it("o mesmo aparelho lê de novo (o mesmo QR ou outro): devolve o mesmo aparelho, sem gastar QR (idempotente)", async () => {
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("De novo") });
    const r = await liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem());
    const de = origem({ aparelho: r.token });
    const outra = await liberarAparelhoPeloQr(app, { codigo: qr.codigo }, de);
    expect(outra).toEqual({ token: r.token, nome: qr.nome, aparelhoId: r.aparelhoId, jaEstava: true });
    const novoQr = await gerarQrDoAparelho(app, socio, { nome: nome("Não gasta") });
    expect((await liberarAparelhoPeloQr(app, { codigo: novoQr.codigo }, de)).jaEstava).toBe(true);
    expect((await qrDoBanco(db, novoQr.id)).usado_em).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_qr WHERE aparelho_id = ${r.aparelhoId}`.execute(db)).rows[0]!.n).toBe(1);
    await cancelarQrDoAparelho(app, socio, novoQr.id);
  });

  it("QR vencido, cancelado e de quem perdeu o cargo não servem: a mesma recusa, o motivo na auditoria", async () => {
    const vencido = await gerarQrDoAparelho(app, socio, { nome: nome("Vencido") });
    await envelhecerQr(db, vencido.id, 3);
    await expect(liberarAparelhoPeloQr(app, { codigo: vencido.codigo }, origem())).rejects.toThrow(QR_DO_APARELHO_NAO_SERVIU);
    expect((await auditoria(db, "aparelhos.liberar", vencido.id)).at(-1)!.detalhes.motivo).toBe("vencido");
    // Gerar outro marca o vencido como vencido (na hora em que venceu), não como trocado.
    const cancelado = await gerarQrDoAparelho(app, socio, { nome: nome("Cancelado") });
    expect((await qrDoBanco(db, vencido.id)).encerramento).toBe("vencido");
    await cancelarQrDoAparelho(app, socio, cancelado.id);
    await expect(cancelarQrDoAparelho(app, socio, cancelado.id)).rejects.toThrow(/já foi usado ou encerrado/);
    await expect(cancelarQrDoAparelho(app, dono, cancelado.id)).rejects.toThrow(/não encontrado/);
    await expect(liberarAparelhoPeloQr(app, { codigo: cancelado.codigo }, origem())).rejects.toThrow(QR_DO_APARELHO_NAO_SERVIU);
    expect((await auditoria(db, "aparelhos.liberar", cancelado.id)).at(-1)!.detalhes.motivo).toBe("encerrado");
    // Quem gerou foi desligado antes da leitura: o QR não serve mais.
    const adm = await atorDoCargo(db, "administrador");
    const login = `adm.qr.${s}.${++n}`;
    const u = await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Administrador ${login}`, login, senha: SENHA_DE_TESTE, cargo: "administrador", unidadeId: adm.unidadeId });
    const novoAdm = await entrarNoAparelho(db, login, null);
    // Fora da quarentena dos aparelhos (o cargo dado há 25 h): só o desligamento é o que este teste olha.
    await semGatilhosNo(db, sql`UPDATE usuario_perfil SET criado_em = criado_em - interval '25 hours' WHERE usuario_id = ${u.id}`);
    const doDesligado = await gerarQrDoAparelho(app, novoAdm, { nome: nome("Desligado") });
    await desligarUsuario(db, dono, u.id);
    await expect(liberarAparelhoPeloQr(app, { codigo: doDesligado.codigo }, origem())).rejects.toThrow(QR_DO_APARELHO_NAO_SERVIU);
    expect((await auditoria(db, "aparelhos.liberar", doDesligado.id)).at(-1)!.detalhes.motivo).toBe("autor_sem_permissao");
    expect((await qrDoBanco(db, doDesligado.id)).usado_em).toBeNull();
  });

  it("limite: 10 leituras erradas a cada 10 minutos por endereço; depois nem o código certo; a leitura certa não gasta a vez", async () => {
    await naMesmaJanela(db, ["10min", "dia"], async () => {
      const deOnde = ip();
      const certo = await gerarQrDoAparelho(app, socio, { nome: nome("Limite") });
      // Uma certa no meio não conta.
      for (let i = 0; i < LIMITE_DA_LEITURA_DO_QR.fonte10min - 1; i++)
        await expect(liberarAparelhoPeloQr(app, { codigo: sortearCodigoDoAparelho() }, origem({ ip: deOnde }))).rejects.toThrow(QR_DO_APARELHO_NAO_SERVIU);
      const primeiro = await liberarAparelhoPeloQr(app, { codigo: certo.codigo }, origem({ ip: deOnde }));
      expect(primeiro.jaEstava).toBe(false);
      await expect(liberarAparelhoPeloQr(app, { codigo: "torto" }, origem({ ip: deOnde }))).rejects.toThrow(QR_DO_APARELHO_NAO_SERVIU);
      const outro = await gerarQrDoAparelho(app, socio, { nome: nome("Depois do limite") });
      await expect(liberarAparelhoPeloQr(app, { codigo: outro.codigo }, origem({ ip: deOnde }))).rejects.toThrow(LEITURA_DO_QR_BLOQUEADA);
      expect((await qrDoBanco(db, outro.id)).usado_em).toBeNull();
      // De outro endereço, o código certo serve.
      expect((await liberarAparelhoPeloQr(app, { codigo: outro.codigo }, origem())).jaEstava).toBe(false);
    });
  });
});

describe("Configurações: a lista e a revogação", () => {
  it("a lista mostra os liberados com quem e quando, marca este aparelho, e não tem resumo, cookie nem código", async () => {
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("Na lista") });
    const r = await liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem());
    const lista = await listarAparelhos(app, dono, { aparelho: r.token });
    const item = lista.aparelhos.find((x) => x.id === r.aparelhoId)!;
    expect(item).toMatchObject({ nome: qr.nome, via: "qr", liberadoPor: socio.nome, esteAparelho: true, revogadoEm: null, sessoesAbertas: 0 });
    expect(lista.aparelhos.filter((x) => x.esteAparelho)).toHaveLength(1);
    expect(lista.portao.exigir).toBe(false);
    const texto = JSON.stringify(lista);
    expect(texto).not.toContain(r.token);
    expect(texto).not.toMatch(/resumo|[0-9a-f]{64}/);
  });

  it("revogar: na hora, as sessões abertas no aparelho acabam e ele deixa de ser liberado; nada se apaga; revogar de novo não acha", async () => {
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("Perdido") });
    const r = await liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem());
    const dentro = await entrarNoAparelho(db, "caixa", r.token);
    const sessao = await sql<{ aparelho_id: string }>`SELECT aparelho_id::text AS aparelho_id FROM sessao WHERE id = ${dentro.sessaoId}`.execute(db);
    expect(sessao.rows[0]!.aparelho_id).toBe(String(r.aparelhoId));
    await expect(revogarAparelho(app, dono, r.aparelhoId, {})).rejects.toThrow(/por que está revogando/);
    const rev = await revogarAparelho(app, dono, r.aparelhoId, { motivo: "Celular perdido" });
    expect(rev.sessoesEncerradas).toBe(1);
    expect((await sql<{ ok: boolean }>`SELECT revogada_em IS NOT NULL AS ok FROM sessao WHERE id = ${dentro.sessaoId}`.execute(db)).rows[0]!.ok).toBe(true);
    expect(await aparelhoLiberado(db, r.token)).toBeNull();
    await expect(revogarAparelho(app, dono, r.aparelhoId, { motivo: "De novo" })).rejects.toThrow(/não encontrado ou já revogado/);
    const linha = (await sql<{ revogado_por: number; motivo: string; nome: string }>`SELECT revogado_por, motivo, nome FROM aparelho_conhecido WHERE id = ${r.aparelhoId}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ revogado_por: dono.usuarioId, motivo: "Celular perdido", nome: qr.nome });
    expect((await auditoria(db, "aparelhos.gerenciar", r.aparelhoId, "aparelho"))[0]).toMatchObject({ usuario_id: dono.usuarioId, detalhes: { operacao: "revogar", sessoesEncerradas: 1 } });
    // Revogado não volta: ler outro QR nele faz OUTRO aparelho.
    const outro = await gerarQrDoAparelho(app, socio, { nome: nome("Outro") });
    const r2 = await liberarAparelhoPeloQr(app, { codigo: outro.codigo }, origem({ aparelho: r.token }));
    expect(r2.aparelhoId).not.toBe(r.aparelhoId);
  });

  it("a pessoa desligada e readmitida não tira a liberação do aparelho da loja (o cookie continua o mesmo)", async () => {
    const login = `caixa.qr.${s}.${++n}`;
    const u = await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Caixa ${login}`, login, senha: SENHA_DE_TESTE, cargo: "caixa", unidadeId: dono.unidadeId });
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("Da loja") });
    const r = await liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem());
    expect(await registrarAparelhoConhecido(db, u.id, r.token)).toBe(r.token);
    await db.transaction().execute((trx) => revogarAparelhosDaPessoa(trx, u.id, dono.usuarioId, "teste: desligada"));
    expect(await registrarAparelhoConhecido(db, u.id, r.token)).toBe(r.token);
    expect(await aparelhoLiberado(db, r.token)).not.toBeNull();
  });
});

describe("o terminal do servidor (erp liberar-aparelho)", () => {
  it("só em nome de quem pode liberar; 10 minutos; auditoria sem autor; aviso urgente; o aparelho fica 'pelo servidor'", async () => {
    await expect(gerarQrPeloServidor(db, "caixa")).rejects.toThrow(/não tem um cargo que libera/);
    await expect(gerarQrPeloServidor(db, "ninguem.aqui")).rejects.toThrow(/Não há ninguém/);
    await expect(gerarQrPeloServidor(db, "'; DROP TABLE x")).rejects.toThrow(/nome de usuário/);
    const qr = await gerarQrPeloServidor(db, "programador", nome("Servidor"));
    expect(qr.valeSegundos).toBe(600);
    const aud = await auditoria(db, "aparelhos.liberar", qr.id);
    expect(aud[0]).toMatchObject({ usuario_id: null, detalhes: { via: "terminal_do_servidor", emNomeDe: programador.usuarioId } });
    const r = await liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem());
    expect((await sql<{ via: string; liberado_por: number }>`SELECT via, liberado_por FROM aparelho_conhecido WHERE id = ${r.aparelhoId}`.execute(db)).rows[0]).toEqual({ via: "servidor", liberado_por: programador.usuarioId });
    const urgente = await sql<{ prioridade: string }>`SELECT prioridade FROM aviso WHERE tipo = 'aparelhos.seguranca' AND (dados->>'aparelhoId')::bigint = ${r.aparelhoId}`.execute(db);
    expect(urgente.rows.every((x) => x.prioridade === "urgente")).toBe(true);
  });
});

describe("o portão ligado (num banco só deste teste)", () => {
  it("senha certa em aparelho não liberado não entra (sem conferir a senha); no liberado entra; revogado não entra; ligar e desligar", { timeout: 120_000 }, async () => {
    await comBancoSoDoTeste(db, "aparelhos", async (iso, url) => {
      await aplicarPapeis(iso);
      const appIso = bancoDoPapel(url, "erp_app");
      try {
        const s1 = await atorDoCargo(iso, "gerente_geral");
        // Ligar sem estar num aparelho liberado: recusado (quem liga não se tranca para fora).
        await expect(mudarPortaoDosAparelhos(appIso, s1, { exigir: true }, { aparelho: null })).rejects.toThrow(/Libere este aparelho antes/);
        // Em preparação, o sócio libera o próprio aparelho (sem QR).
        const meu = await liberarEsteAparelho(appIso, s1, { nome: "Celular do sócio" }, { aparelho: null, agente: "teste" });
        await expect(liberarEsteAparelho(appIso, s1, { nome: "De novo" }, { aparelho: meu.token, agente: "teste" })).rejects.toThrow(/já está liberado/);
        const caixaFora = await atorDoCargo(iso, "caixa"); // uma sessão de um aparelho não liberado
        const ligou = await mudarPortaoDosAparelhos(appIso, s1, { exigir: true }, { aparelho: meu.token });
        expect(ligou.exigir).toBe(true);
        expect(ligou.sessoesEncerradas).toBeGreaterThan(0);
        expect((await sql<{ ok: boolean }>`SELECT revogada_em IS NOT NULL AS ok FROM sessao WHERE id = ${caixaFora.sessaoId}`.execute(iso)).rows[0]!.ok).toBe(true);
        expect((await sql<{ ok: boolean }>`SELECT revogada_em IS NULL AS ok FROM sessao WHERE id = ${s1.sessaoId}`.execute(iso)).rows[0]!.ok).toBe(true);
        expect(await portaoDosAparelhos(appIso)).toMatchObject({ exigir: true, mudadoPor: s1.nome });
        await expect(mudarPortaoDosAparelhos(appIso, s1, { exigir: true }, { aparelho: meu.token })).rejects.toThrow(/já está ligado/);
        await expect(liberarEsteAparelho(appIso, s1, { nome: "Outro" }, { aparelho: null, agente: null })).rejects.toThrow(/só pelo QR/);

        // Senha certa, aparelho não liberado (sem cookie, cookie inventado, cookie de aparelho só conhecido): recusado ANTES
        // de conferir a senha. Nem a senha errada conta erro (um estranho não trava ninguém).
        const caixaId = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'caixa'`.execute(iso)).rows[0]!.id;
        const conhecido = emitirAparelho();
        await registrarAparelhoConhecido(iso, caixaId, conhecido);
        const sessoesAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM sessao WHERE usuario_id = ${caixaId}`.execute(iso)).rows[0]!.n;
        for (const cookie of [null, emitirAparelho(), conhecido, "inventado"])
          for (const senha of [SENHA_DE_TESTE, "senha-errada-de-teste"])
            await expect(entrar(appIso, { login: "caixa", senha }, { ip: ip(), agente: "teste", aparelho: cookie, portaPublica: true })).rejects.toThrow(APARELHO_NAO_LIBERADO);
        expect((await sql<{ senha_erros: number; bloq: boolean }>`SELECT senha_erros, senha_bloqueada_ate IS NOT NULL AS bloq FROM usuario WHERE id = ${caixaId}`.execute(iso)).rows[0]).toEqual({ senha_erros: 0, bloq: false });
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM sessao WHERE usuario_id = ${caixaId}`.execute(iso)).rows[0]!.n).toBe(sessoesAntes);
        const recusas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'sessao.entrar' AND detalhes->>'motivo' = 'aparelho_nao_liberado'`.execute(iso);
        expect(recusas.rows[0]!.n).toBeGreaterThan(0);

        // O QR do sócio libera o tablet; nele, o caixa entra com a senha, e a sessão guarda o aparelho.
        const qr = await gerarQrDoAparelho(appIso, s1, { nome: "Tablet do caixa" });
        const tablet = await liberarAparelhoPeloQr(appIso, { codigo: qr.codigo }, origem());
        const noTablet = await entrar(appIso, { login: "caixa", senha: SENHA_DE_TESTE }, { ip: ip(), agente: "teste", aparelho: tablet.token, portaPublica: true });
        expect((await sql<{ a: string }>`SELECT aparelho_id::text AS a FROM sessao WHERE id = ${noTablet.ator.sessaoId}`.execute(iso)).rows[0]!.a).toBe(String(tablet.aparelhoId));
        // Senha errada no aparelho liberado: a resposta de sempre.
        await expect(entrar(appIso, { login: "caixa", senha: "senha-errada-de-teste" }, { ip: ip(), agente: "teste", aparelho: tablet.token, portaPublica: true })).rejects.toThrow("Usuário ou senha incorretos.");
        // Revogado: a sessão cai e a entrada é recusada.
        await revogarAparelho(appIso, s1, tablet.aparelhoId, { motivo: "Tablet trocado" });
        expect((await sql<{ ok: boolean }>`SELECT revogada_em IS NOT NULL AS ok FROM sessao WHERE id = ${noTablet.ator.sessaoId}`.execute(iso)).rows[0]!.ok).toBe(true);
        await expect(entrar(appIso, { login: "caixa", senha: SENHA_DE_TESTE }, { ip: ip(), agente: "teste", aparelho: tablet.token, portaPublica: true })).rejects.toThrow(APARELHO_NAO_LIBERADO);

        // Desligar: só com motivo; aviso urgente; volta a entrar com a senha.
        await expect(mudarPortaoDosAparelhos(appIso, s1, { exigir: false }, { aparelho: meu.token })).rejects.toThrow(/por que está desligando/);
        // Desligar pede o código do autenticador de novo, na hora: sem ele ou errado, o portão continua ligado.
        await expect(mudarPortaoDosAparelhos(appIso, s1, { exigir: false, motivo: "Fim do teste" }, { aparelho: meu.token })).rejects.toThrow(/6 números do aplicativo autenticador/);
        await sql`UPDATE usuario SET totp_ultimo_passo = NULL, totp_erros = 0 WHERE id = ${s1.usuarioId}`.execute(iso);
        await expect(mudarPortaoDosAparelhos(appIso, s1, { exigir: false, motivo: "Fim do teste", codigo: codigoErrado(s1.usuarioId) }, { aparelho: meu.token })).rejects.toThrow(/errado/);
        expect((await portaoDosAparelhos(appIso)).exigir).toBe(true);
        await sql`UPDATE usuario SET totp_ultimo_passo = NULL, totp_erros = 0 WHERE id = ${s1.usuarioId}`.execute(iso);
        await mudarPortaoDosAparelhos(appIso, s1, { exigir: false, motivo: "Fim do teste", codigo: codigoAgora(segredoDoTeste(s1.usuarioId)!) }, { aparelho: meu.token });
        const urgente = await sql<{ para_cargos: string[] }>`SELECT para_cargos FROM aviso WHERE tipo = 'aparelhos.seguranca' AND dados->>'operacao' = 'portao_desligado' AND prioridade = 'urgente'`.execute(iso);
        expect(urgente.rows.length).toBeGreaterThan(0);
        expect(urgente.rows[0]!.para_cargos).toEqual(["dono", "gerente_geral", "administrador", "programador"]);
        expect((await entrar(appIso, { login: "caixa", senha: SENHA_DE_TESTE }, { ip: ip(), agente: "teste", aparelho: null, portaPublica: true })).ator.usuarioId).toBe(caixaId);
        const historico = await sql<{ exigir: boolean; autor: boolean }>`SELECT exigir, mudado_por IS NOT NULL AS autor FROM aparelho_portao ORDER BY id`.execute(iso);
        expect(historico.rows).toEqual([
          { exigir: false, autor: false },
          { exigir: true, autor: true },
          { exigir: false, autor: true },
        ]);
      } finally {
        await appIso.destroy();
      }
    });
  });

  it("corridas: ligar o portão ou revogar o aparelho no meio da entrada não deixa sessão aberta em aparelho não liberado", { timeout: 120_000 }, async () => {
    await comBancoSoDoTeste(db, "aparelhoscorr", async (iso, url) => {
      await aplicarPapeis(iso);
      const appIso = bancoDoPapel(url, "erp_app");
      const outra = new pg.Client({ connectionString: url });
      await outra.connect();
      try {
        const s1 = await atorDoCargo(iso, "gerente_geral");
        const meu = await liberarEsteAparelho(appIso, s1, { nome: "Celular do sócio" }, { aparelho: null, agente: "teste" });
        const caixaId = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'caixa'`.execute(iso)).rows[0]!.id;
        const sessoes = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM sessao WHERE usuario_id = ${caixaId} AND revogada_em IS NULL`.execute(iso)).rows[0]!.n;

        // 1. O portão liga enquanto o caixa entra sem aparelho liberado: a entrada passou do começo (portão desligado), mas
        //    espera a trava do portão para abrir a sessão; quando o portão liga, ela é recusada.
        await outra.query("BEGIN");
        await outra.query("SELECT pg_advisory_xact_lock(hashtext('aparelho-portao'))");
        await outra.query("INSERT INTO aparelho_portao (exigir, mudado_por, motivo) VALUES (true, $1, 'corrida')", [s1.usuarioId]);
        const antes = await sessoes();
        const entrando = entrar(appIso, { login: "caixa", senha: SENHA_DE_TESTE }, { ip: ip(), agente: "teste", aparelho: null, portaPublica: true });
        const resultado = entrando.then(
          () => "entrou",
          (e: Error) => e.message,
        );
        await new Promise((ok) => setTimeout(ok, 600));
        await outra.query("COMMIT");
        expect(await resultado).toBe(APARELHO_NAO_LIBERADO);
        expect(await sessoes()).toBe(antes);

        // 2. O aparelho é revogado enquanto o caixa entra nele: a entrada espera a linha do aparelho e é recusada.
        const qr = await gerarQrDoAparelho(appIso, s1, { nome: "Tablet" });
        const tablet = await liberarAparelhoPeloQr(appIso, { codigo: qr.codigo }, origem());
        await outra.query("BEGIN");
        await outra.query("UPDATE aparelho_conhecido SET revogado_em = now(), revogado_por = $2, motivo = 'corrida' WHERE id = $1", [tablet.aparelhoId, s1.usuarioId]);
        const entrando2 = entrar(appIso, { login: "caixa", senha: SENHA_DE_TESTE }, { ip: ip(), agente: "teste", aparelho: tablet.token, portaPublica: true }).then(
          () => "entrou",
          (e: Error) => e.message,
        );
        await new Promise((ok) => setTimeout(ok, 600));
        await outra.query("COMMIT");
        expect(await entrando2).toBe(APARELHO_NAO_LIBERADO);
        expect(await sessoes()).toBe(antes);
        expect(meu.token).toBeTruthy();
      } finally {
        await outra.end();
        await appIso.destroy();
      }
    });
  });
});

describe("revisão do PR 574", () => {
  it("L6: o QR da conta e o do terminal do servidor ao mesmo tempo, para a mesma pessoa: os dois saem, sem impasse, e só um fica aberto", async () => {
    for (let vez = 0; vez < 3; vez++) {
      const [daConta, doServidor] = await Promise.allSettled([gerarQrDoAparelho(app, socio, { nome: nome("Corrida da conta") }), gerarQrPeloServidor(db, "gerente.geral", nome("Corrida do servidor"))]);
      expect(daConta.status).toBe("fulfilled");
      expect(doServidor.status).toBe("fulfilled");
      const abertos = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_qr WHERE criado_por = ${socio.usuarioId} AND usado_em IS NULL AND encerrado_em IS NULL`.execute(db);
      expect(abertos.rows[0]!.n).toBe(1);
    }
  });

  it("L7 e L5: dois toques em \"Liberar este aparelho\" ao mesmo tempo fazem UM aparelho; a origem da sessão não muda; o aparelho liberado é marcado uma vez", async () => {
    const adm = await atorDoCargo(db, "administrador");
    const origemAntes = (await sql<{ a: string | null }>`SELECT aparelho_id::text AS a FROM sessao WHERE id = ${adm.sessaoId}`.execute(db)).rows[0]!.a;
    const nomeDoToque = nome("Dois toques");
    const toques = await Promise.allSettled([1, 2].map(() => liberarEsteAparelho(app, adm, { nome: nomeDoToque }, { aparelho: null, agente: "teste" })));
    expect(toques.filter((t) => t.status === "fulfilled")).toHaveLength(1);
    expect((toques.find((t) => t.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/acabou de ser liberado/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_conhecido WHERE nome = ${nomeDoToque}`.execute(db)).rows[0]!.n).toBe(1);
    const sessao = (await sql<{ a: string | null; l: string | null }>`SELECT aparelho_id::text AS a, aparelho_liberado_id::text AS l FROM sessao WHERE id = ${adm.sessaoId}`.execute(db)).rows[0]!;
    expect(sessao.a).toBe(origemAntes);
    expect(sessao.l).toBe(String((toques.find((t) => t.status === "fulfilled") as PromiseFulfilledResult<{ aparelhoId: number }>).value.aparelhoId));
    // O banco não deixa reescrever a origem nem trocar o aparelho liberado já marcado (RC-17).
    await expect(sql`UPDATE sessao SET aparelho_id = ${sessao.l}::bigint WHERE id = ${adm.sessaoId}`.execute(db)).rejects.toThrow(/aparelho de origem não muda/);
    await expect(sql`UPDATE sessao SET aparelho_liberado_id = NULL WHERE id = ${adm.sessaoId}`.execute(db)).rejects.toThrow(/marcado uma vez só/);
  });

  it("L3 e a quarentena: revogar o próprio aparelho pede confirmação; o último aparelho de quem libera não sai com o portão ligado; sócio novo não gera QR, não revoga nem desliga", { timeout: 120_000 }, async () => {
    await comBancoSoDoTeste(db, "aparelhosrev", async (iso, url) => {
      await aplicarPapeis(iso);
      const appIso = bancoDoPapel(url, "erp_app");
      try {
        const s1 = await atorDoCargo(iso, "gerente_geral");
        const meu = await liberarEsteAparelho(appIso, s1, { nome: "Celular do sócio" }, { aparelho: null, agente: "teste" });
        await mudarPortaoDosAparelhos(appIso, s1, { exigir: true }, { aparelho: meu.token });
        // O próprio aparelho: sem confirmar, recusado (nada muda).
        await expect(revogarAparelho(appIso, s1, meu.aparelhoId, { motivo: "Teste" }, { aparelho: meu.token })).rejects.toThrow(REVOGAR_O_PROPRIO_APARELHO);
        // Confirmado, mas é o último aparelho de quem libera, com o portão ligado: recusado com o caminho.
        await expect(revogarAparelho(appIso, s1, meu.aparelhoId, { motivo: "Teste", confirmado: true }, { aparelho: meu.token })).rejects.toThrow(ULTIMO_APARELHO_DE_QUEM_LIBERA);
        expect(await aparelhoLiberado(iso, meu.token)).not.toBeNull();
        // Um tablet onde só o caixa entra não conta: continua sendo o último.
        const qrTablet = await gerarQrDoAparelho(appIso, s1, { nome: "Tablet do caixa" });
        const tablet = await liberarAparelhoPeloQr(appIso, { codigo: qrTablet.codigo }, origem());
        await entrar(appIso, { login: "caixa", senha: SENHA_DE_TESTE }, { ip: ip(), agente: "teste", aparelho: tablet.token, portaPublica: true });
        await expect(revogarAparelho(appIso, s1, meu.aparelhoId, { motivo: "Teste", confirmado: true }, { aparelho: meu.token })).rejects.toThrow(ULTIMO_APARELHO_DE_QUEM_LIBERA);
        // Uma entrada ANTIGA de quem libera noutro aparelho (encerrada, de 31 dias atrás) não conta (rodada 2, L-a).
        const qrAntigo = await gerarQrDoAparelho(appIso, s1, { nome: "Computador antigo" });
        const antigo = await liberarAparelhoPeloQr(appIso, { codigo: qrAntigo.codigo }, origem());
        const admAntigo = await entrarNoAparelho(iso, "administrador", antigo.token);
        await sql`UPDATE sessao SET revogada_em = now(), criada_em = now() - interval '31 days' WHERE id = ${admAntigo.sessaoId}`.execute(iso);
        await expect(revogarAparelho(appIso, s1, meu.aparelhoId, { motivo: "Teste", confirmado: true }, { aparelho: meu.token })).rejects.toThrow(/entre por outro aparelho liberado da loja/);
        // O administrador entra num segundo aparelho: agora o sócio revoga o dele (confirmado), e a sessão dele cai.
        const qrAdm = await gerarQrDoAparelho(appIso, s1, { nome: "Computador do administrador" });
        const doAdm = await liberarAparelhoPeloQr(appIso, { codigo: qrAdm.codigo }, origem());
        const adm = await entrarNoAparelho(iso, "administrador", doAdm.token);
        const rev = await revogarAparelho(appIso, s1, meu.aparelhoId, { motivo: "Celular trocado", confirmado: true }, { aparelho: meu.token });
        expect(rev.sessoesEncerradas).toBe(1);
        expect((await sql<{ ok: boolean }>`SELECT revogada_em IS NOT NULL AS ok FROM sessao WHERE id = ${s1.sessaoId}`.execute(iso)).rows[0]!.ok).toBe(true);
        expect((await sql<{ d: Record<string, unknown> }>`SELECT detalhes AS d FROM auditoria WHERE acao = 'aparelhos.gerenciar' AND alvo_tipo = 'aparelho' AND alvo_id = ${String(meu.aparelhoId)}`.execute(iso)).rows[0]!.d).toMatchObject({ proprio: true });
        // Outro aparelho (não o próprio) sai sem confirmação.
        expect((await revogarAparelho(appIso, adm, tablet.aparelhoId, { motivo: "Tablet trocado" }, { aparelho: doAdm.token })).sessoesEncerradas).toBe(1);

        // Quarentena: um sócio investidor recém-criado (cargo dado há menos de 24 h) não gera QR, não revoga, não desliga.
        const dono = await entrarNoAparelho(iso, "dono", doAdm.token);
        const login = `dono.novo.${s}`;
        await criarUsuario(iso, dono, { cpf: cpfFicticio(), nome: `Sócio novo ${login}`, login, senha: SENHA_DE_TESTE, cargo: "dono", unidadeId: dono.unidadeId });
        const novo = await entrarNoAparelho(iso, login, doAdm.token);
        await expect(gerarQrDoAparelho(appIso, novo, { nome: "Do sócio novo" })).rejects.toThrow(/há menos de 24 horas/);
        await expect(revogarAparelho(appIso, novo, doAdm.aparelhoId, { motivo: "Teste" }, { aparelho: doAdm.token })).rejects.toThrow(/há menos de 24 horas/);
        await sql`UPDATE usuario SET totp_ultimo_passo = NULL WHERE id = ${novo.usuarioId}`.execute(iso);
        await expect(
          mudarPortaoDosAparelhos(appIso, novo, { exigir: false, motivo: "Teste", codigo: codigoAgora(segredoDoTeste(novo.usuarioId)!) }, { aparelho: doAdm.token }),
        ).rejects.toThrow(/há menos de 24 horas/);
        expect((await portaoDosAparelhos(iso)).exigir).toBe(true);
        const recusas = await sql<{ d: string }>`SELECT detalhes->>'operacao' AS d FROM auditoria WHERE usuario_id = ${novo.usuarioId} AND detalhes->>'motivo' = 'cargo_em_quarentena' ORDER BY id`.execute(iso);
        expect(recusas.rows.map((x) => x.d)).toEqual(["gerar_qr", "revogar", "desligar_portao"]);
        // A mesma quarentena para QUALQUER cargo que libera (rodada 2, L-b): um administrador e um sócio gerente novos.
        for (const cargo of ["administrador", "gerente_geral"] as const) {
          const l = `${cargo.replace("_", ".")}.novo.${s}`;
          await criarUsuario(iso, dono, { cpf: cpfFicticio(), nome: `Novo ${l}`, login: l, senha: SENHA_DE_TESTE, cargo, unidadeId: dono.unidadeId });
          const quem = await entrarNoAparelho(iso, l, doAdm.token);
          await expect(gerarQrDoAparelho(appIso, quem, { nome: "Do novo" }), cargo).rejects.toThrow(/há menos de 24 horas/);
          await expect(revogarAparelho(appIso, quem, doAdm.aparelhoId, { motivo: "Teste" }, { aparelho: doAdm.token }), cargo).rejects.toThrow(/há menos de 24 horas/);
        }
        // Fora da quarentena (o mesmo cargo, com 25 h), gera.
        await semGatilhosNo(iso, sql`UPDATE usuario_perfil SET criado_em = criado_em - interval '25 hours' WHERE usuario_id = ${novo.usuarioId}`);
        expect((await gerarQrDoAparelho(appIso, novo, { nome: "Do sócio, depois" })).codigo).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
      } finally {
        await appIso.destroy();
      }
    });
  });
});

/** Só no banco de teste: um ajuste com os gatilhos desligados (simular o tempo passando). */
async function semGatilhosNo(banco: Banco, comando: ReturnType<typeof sql>) {
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await comando.execute(trx);
  });
}

describe("revisão do PR 574, rodada 2: B1, sem impasse entre a leitura do QR e a conta de quem gerou", () => {
  /** Uma corrida: a leitura do QR ao mesmo tempo que `outra`; nenhum dos dois cai por impasse (40P01). */
  async function corrida(outra: () => Promise<unknown>) {
    // O teto de QR por hora (20) não é o que se mede aqui: zerado só no banco de teste.
    await sql`DELETE FROM limite_tentativa WHERE chave = ${`aqr:gerar:${socio.usuarioId}`}`.execute(db);
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("Corrida B1") });
    const atraso = Math.floor(Math.random() * 25);
    const [leitura, mudanca] = await Promise.allSettled([
      liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem()),
      new Promise((ok) => setTimeout(ok, atraso)).then(outra),
    ]);
    for (const r of [leitura, mudanca])
      if (r.status === "rejected") {
        const e = r.reason as { code?: string; message: string };
        expect(e.code, e.message).not.toBe("40P01");
        expect(e.message).not.toMatch(/deadlock|impasse/i);
      }
    const linha = await qrDoBanco(db, qr.id);
    // Estado coerente: ou a leitura ganhou (o QR usado, com o aparelho), ou o QR acabou antes (e a leitura foi recusada).
    if (leitura.status === "fulfilled") expect(linha.aparelho_id).toBe(String(leitura.value.aparelhoId));
    else {
      expect((leitura.reason as Error).message).toBe(QR_DO_APARELHO_NAO_SERVIU);
      expect(linha.usado_em).toBeNull();
      expect(linha.encerramento).not.toBeNull();
    }
    expect(mudanca.status === "fulfilled" || (mudanca.reason as Error).message.match(/já foi usado ou encerrado/)).toBeTruthy();
    const abertos = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_qr WHERE criado_por = ${socio.usuarioId} AND usado_em IS NULL AND encerrado_em IS NULL`.execute(db);
    expect(abertos.rows[0]!.n).toBeLessThanOrEqual(1);
    return qr;
  }

  it("leitura × Gerar outro, × Cancelar e × o comando do servidor, várias voltas", { timeout: 120_000 }, async () => {
    for (let volta = 0; volta < 8; volta++) {
      await corrida(() => gerarQrDoAparelho(app, socio, { nome: nome("Gerar outro") }));
      let id = 0;
      await corrida(async () => {
        id = Number((await sql<{ id: string }>`SELECT id::text AS id FROM aparelho_qr WHERE criado_por = ${socio.usuarioId} AND usado_em IS NULL AND encerrado_em IS NULL`.execute(db)).rows[0]?.id ?? 0);
        if (id) await cancelarQrDoAparelho(app, socio, id);
      });
      await corrida(() => gerarQrPeloServidor(db, "gerente.geral", nome("Servidor")));
    }
  });
});

describe("revisão do PR 616: a situação do QR para a gaveta de quem gerou", () => {
  it("aberto, usado (com o nome do aparelho), cancelado e vencido; o QR de outra pessoa não é achado; nunca o código", async () => {
    await sql`DELETE FROM limite_tentativa WHERE chave = ${`aqr:gerar:${socio.usuarioId}`}`.execute(db);
    const qr = await gerarQrDoAparelho(app, socio, { nome: nome("Situação") });
    expect(await situacaoDoQrDoAparelho(app, socio, qr.id)).toEqual({ situacao: "aberto", aparelho: null });
    await expect(situacaoDoQrDoAparelho(app, dono, qr.id)).rejects.toThrow("QR não encontrado.");
    await expect(situacaoDoQrDoAparelho(app, caixa, qr.id)).rejects.toThrow("Seu cargo não permite esta ação.");
    const r = await liberarAparelhoPeloQr(app, { codigo: qr.codigo }, origem());
    const usado = await situacaoDoQrDoAparelho(app, socio, qr.id);
    expect(usado).toEqual({ situacao: "usado", aparelho: qr.nome });
    expect(JSON.stringify(usado)).not.toContain(qr.codigo);
    expect(r.nome).toBe(qr.nome);
    const outro = await gerarQrDoAparelho(app, socio, { nome: nome("Cancelado") });
    await cancelarQrDoAparelho(app, socio, outro.id);
    expect((await situacaoDoQrDoAparelho(app, socio, outro.id)).situacao).toBe("cancelado");
    const vence = await gerarQrDoAparelho(app, socio, { nome: nome("Vence") });
    await envelhecerQr(db, vence.id, 3);
    expect((await situacaoDoQrDoAparelho(app, socio, vence.id)).situacao).toBe("vencido");
    await cancelarQrDoAparelho(app, socio, vence.id);
  });
});
