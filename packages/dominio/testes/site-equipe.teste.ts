/**
 * Equipe no site (E25.6, decisão 0055, migração 0072). Contra PostgreSQL real, só pessoas fictícias criadas aqui.
 * Permissão cargo por cargo; ninguém vai ao site sem autorização registrada (autor, data e o texto assinado); só o que
 * foi autorizado chega ao papel erp_site (nome de exibição, função e foto, sem id nem dado do cadastro); retirar,
 * desligar ou tirar o cargo tira a pessoa do site na hora (também a foto); nada se apaga; texto provisório barra em
 * produção. O contador externo (empresa contratada, não é da equipe) nunca vai ao site (adendo de 28/12/2026, migração
 * 0142).
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  cpfFicticio, criarUsuario,
  desligarUsuario,
  ErroDeRegra,
  fotoDaEquipe,
  fraseDaRecusaDoGatilho,
  pode,
  registrarAutorizacaoDaEquipe,
  retirarAutorizacaoDaEquipe,
  salvarModeloDaAutorizacao,
  verEquipeDoSite,
  type Ator,
  type Cargo,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let adm: Ator;
let socio: Ator;
let unidadeId: number;
const marca = randomUUID().slice(0, 6).replace(/[0-9]/g, (c) => "abcdefghij"[Number(c)]!);
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  adm = await atorDoCargo(db, "administrador");
  socio = await atorDoCargo(db, "dono");
  unidadeId = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Uma pessoa fictícia nova, atendente na unidade do site. */
async function pessoa(): Promise<number> {
  n++;
  return (await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa Ficticia ${marca} ${n}`, login: `equipe.${marca}.${n}`, senha: "uma-senha-longa-de-teste", cargo: "atendente", unidadeId })).id;
}

/** Uma foto fictícia diferente a cada chamada (pessoas diferentes não têm a mesma foto). */
const foto = (cor = `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`) =>
  sharp({ create: { width: 600, height: 750, channels: 3, background: cor } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Copyright: "Teste com EXIF" } } })
    .toBuffer()
    .then((b) => b.toString("base64"));

const hoje = async () => (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE u.fuso_horario)::date, 'YYYY-MM-DD') AS d FROM site_unidade u`.execute(db)).rows[0]!.d;
const versaoAtual = async () => (await verEquipeDoSite(db, socio)).modelo.versao;

async function autorizar(usuarioId: number, extra: Record<string, unknown> = {}) {
  return registrarAutorizacaoDaEquipe(db, socio, {
    usuarioId,
    nomeExibicao: `Ana ${marca}`,
    funcao: "Atendente",
    assinadaEm: await hoje(),
    confirmo: true,
    modeloVersao: await versaoAtual(),
    foto: await foto(),
    ...extra,
  });
}

const comoSite = <T>(consulta: string): Promise<T[]> =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL ROLE erp_site`.execute(trx);
    return (await sql.raw<T>(consulta).execute(trx)).rows;
  });
const noSite = () => comoSite<{ nome: string; funcao: string; foto: string; largura: number; altura: number }>("SELECT * FROM vitrine_equipe");
const fotosNoSite = () => comoSite<{ codigo: string }>("SELECT codigo FROM vitrine_equipe_foto");
const situacao = async (usuarioId: number) => (await verEquipeDoSite(db, socio)).pessoas.find((p) => p.usuarioId === usuarioId)?.situacao;

describe("permissão (equipe.site)", () => {
  it("cargo por cargo: só sócios e administrador veem e registram; a recusa fica na auditoria", async () => {
    const alvo = await pessoa();
    for (const c of CARGOS) {
      const ator = await atorDoCargo(db, c);
      if (pode(c, "equipe.site")) {
        expect((await verEquipeDoSite(db, ator)).pessoas.some((p) => p.usuarioId === alvo), c).toBe(true);
      } else {
        expect((await erroDe(verEquipeDoSite(db, ator))).codigo, c).toBe("sem_permissao");
        expect((await erroDe(registrarAutorizacaoDaEquipe(db, ator, { usuarioId: alvo }))).codigo, c).toBe("sem_permissao");
        expect((await erroDe(retirarAutorizacaoDaEquipe(db, ator, { usuarioId: alvo, motivo: "gestao" }))).codigo, c).toBe("sem_permissao");
        expect((await erroDe(salvarModeloDaAutorizacao(db, ator, { texto: "x".repeat(60) }))).codigo, c).toBe("sem_permissao");
        expect((await erroDe(fotoDaEquipe(db, ator, "0000000000000000000a"))).codigo, c).toBe("sem_permissao");
      }
    }
    expect(CARGOS.filter((c) => pode(c, "equipe.site")).sort()).toEqual(["administrador", "dono", "gerente_geral", "programador"]);
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'equipe.site' AND resultado = 'recusado'`.execute(db);
    expect(r.rows[0]!.n).toBeGreaterThan(0);
  });
});

describe("autorização registrada", () => {
  it("o texto da autorização da migração é a versão 1, PROVISÓRIA", async () => {
    const r = await sql<{ versao: number; provisorio: boolean; texto: string }>`SELECT versao, provisorio, texto FROM equipe_modelo_autorizacao WHERE versao = 1`.execute(db);
    expect(r.rows[0]).toMatchObject({ versao: 1, provisorio: true });
    expect(r.rows[0]!.texto).toMatch(/^TEXTO PROVISÓRIO/);
  });

  it("sem autorização ninguém aparece; com ela, só nome de exibição, função e foto (WebP sem EXIF), sem id nem cadastro", async () => {
    const id = await pessoa();
    expect(await situacao(id)).toBe("sem_autorizacao");
    expect((await noSite()).some((m) => m.nome.includes(marca) && m.nome.endsWith(String(n)))).toBe(false);
    const nome = `Bia ${marca}`;
    await autorizar(id, { nomeExibicao: `  ${nome}  `, funcao: "Barista" });
    const linha = (await noSite()).find((m) => m.nome === nome)!;
    expect(linha).toMatchObject({ nome, funcao: "Barista" });
    expect(Object.keys(linha).sort()).toEqual(["altura", "foto", "funcao", "largura", "nome"]);
    const colunas = await comoSite<{ column_name: string }>("SELECT column_name FROM information_schema.columns WHERE table_name IN ('vitrine_equipe', 'vitrine_equipe_foto') ORDER BY table_name, ordinal_position");
    expect(colunas.map((c) => c.column_name)).toEqual(["nome", "funcao", "foto", "largura", "altura", "codigo", "conteudo"]);
    // O nome do cadastro, o login e o cargo nunca chegam ao site.
    expect(JSON.stringify(await noSite())).not.toMatch(new RegExp(`Pessoa Ficticia ${marca}|equipe\\.${marca}|atendente`));
    const bytes = await fotoDaEquipe(db, socio, linha.foto);
    expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
    expect((await sharp(bytes).metadata()).exif).toBeUndefined();
    expect((await fotosNoSite()).map((f) => f.codigo)).toContain(linha.foto);
    // Quem, quando e qual texto ficam guardados.
    const a = await sql<{ registrada_por: number; versao: number; assinada_em: string }>`
      SELECT a.registrada_por, m.versao, to_char(a.assinada_em, 'YYYY-MM-DD') AS assinada_em
      FROM equipe_autorizacao a JOIN equipe_modelo_autorizacao m ON m.id = a.modelo_id WHERE a.usuario_id = ${id}`.execute(db);
    expect(a.rows).toEqual([{ registrada_por: socio.usuarioId, versao: await versaoAtual(), assinada_em: await hoje() }]);
    expect(await situacao(id)).toBe("no_site");
  });

  it("recusa sem a confirmação, com texto de outra versão, dia futuro, nome com letra invisível, sem foto na primeira vez e quem não está na casa", async () => {
    const id = await pessoa();
    expect((await erroDe(autorizar(id, { confirmo: false }))).message).toMatch(/leu e assinou/);
    expect((await erroDe(autorizar(id, { modeloVersao: 999 }))).codigo).toBe("conflito");
    expect((await erroDe(autorizar(id, { assinadaEm: "2999-01-01" }))).message).toMatch(/depois de hoje/);
    expect((await erroDe(autorizar(id, { assinadaEm: "31/12/2026" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(autorizar(id, { nomeExibicao: "Ana​" }))).message).toMatch(/invisível/);
    expect((await erroDe(autorizar(id, { nomeExibicao: "A" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(autorizar(id, { foto: undefined }))).message).toMatch(/foto/);
    expect((await erroDe(autorizar(id, { foto: undefined, manterFoto: true }))).message).toMatch(/ainda não tem foto/);
    expect((await erroDe(autorizar(id, { foto: Buffer.from("não é foto").toString("base64") }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(autorizar(2_000_000_000))).codigo).toBe("nao_encontrado");
    // Quem não tem cargo na loja do site não vai ao site.
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${adm.usuarioId} WHERE usuario_id = ${id} AND removido_em IS NULL`.execute(db);
    expect((await erroDe(autorizar(id))).message).toMatch(/não está ativa na casa/);
    expect(await sql<{ n: number }>`SELECT count(*)::int AS n FROM equipe_autorizacao WHERE usuario_id = ${id}`.execute(db).then((r) => r.rows[0]!.n)).toBe(0);
  });
});

describe("sai do site na hora", () => {
  it("retirada pela pessoa: some da vitrine e a foto deixa de sair; o histórico fica; autorização nova traz de volta (pode manter a foto)", async () => {
    const id = await pessoa();
    const nome = `Caio ${marca}`;
    await autorizar(id, { nomeExibicao: nome });
    const codigo = (await noSite()).find((m) => m.nome === nome)!.foto;
    await retirarAutorizacaoDaEquipe(db, socio, { usuarioId: id, motivo: "pessoa" });
    expect((await noSite()).some((m) => m.nome === nome)).toBe(false);
    expect((await fotosNoSite()).some((f) => f.codigo === codigo)).toBe(false);
    expect(await situacao(id)).toBe("retirada");
    expect((await erroDe(retirarAutorizacaoDaEquipe(db, socio, { usuarioId: id, motivo: "pessoa" }))).codigo).toBe("conflito");
    // Nova autorização (a mesma foto): volta, e a antiga segue retirada no histórico.
    await autorizar(id, { nomeExibicao: nome, foto: undefined, manterFoto: true });
    expect((await noSite()).find((m) => m.nome === nome)?.foto).toBe(codigo);
    const historico = (await verEquipeDoSite(db, socio)).pessoas.find((p) => p.usuarioId === id)!.historico;
    expect(historico.map((h) => h.retirada?.motivo ?? null)).toEqual([null, "pessoa"]);
  });

  it("cartão novo substitui o anterior; retirar o novo não faz o anterior voltar", async () => {
    const id = await pessoa();
    await autorizar(id, { nomeExibicao: `Duda ${marca}`, funcao: "Caixa" });
    await autorizar(id, { nomeExibicao: `Duda ${marca}`, funcao: "Barista", foto: await foto("#3060a0") });
    expect((await noSite()).filter((m) => m.nome === `Duda ${marca}`).map((m) => m.funcao)).toEqual(["Barista"]);
    await retirarAutorizacaoDaEquipe(db, socio, { usuarioId: id, motivo: "gestao" });
    expect((await noSite()).some((m) => m.nome === `Duda ${marca}`)).toBe(false);
  });

  it("desligar o funcionário tira do site na mesma hora (retirada sem autor, motivo desligamento); religado, não volta sozinho", async () => {
    const id = await pessoa();
    const nome = `Edu ${marca}`;
    await autorizar(id, { nomeExibicao: nome });
    const codigo = (await noSite()).find((m) => m.nome === nome)!.foto;
    await desligarUsuario(db, adm, id);
    expect((await noSite()).some((m) => m.nome === nome)).toBe(false);
    expect((await fotosNoSite()).some((f) => f.codigo === codigo)).toBe(false);
    const r = await sql<{ motivo: string; por: number | null }>`
      SELECT r.motivo, r.por FROM equipe_autorizacao_retirada r JOIN equipe_autorizacao a ON a.id = r.autorizacao_id WHERE a.usuario_id = ${id}`.execute(db);
    expect(r.rows).toEqual([{ motivo: "desligamento", por: null }]);
    // Desligado nem aparece na lista da gestão (só quem está ativo na casa).
    expect((await verEquipeDoSite(db, socio)).pessoas.some((p) => p.usuarioId === id)).toBe(false);
    // Readmitido: o cartão antigo continua retirado; só volta com autorização nova.
    await sql`UPDATE usuario SET ativo = true WHERE id = ${id}`.execute(db);
    expect((await noSite()).some((m) => m.nome === nome)).toBe(false);
    expect(await situacao(id)).toBe("retirada");
  });

  it("ficar sem cargo na loja retira a autorização (gatilho); devolver o cargo não traz o cartão antigo de volta", async () => {
    const id = await pessoa();
    await autorizar(id, { nomeExibicao: `Fabi ${marca}` });
    expect((await noSite()).some((m) => m.nome === `Fabi ${marca}`)).toBe(true);
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${adm.usuarioId} WHERE usuario_id = ${id} AND removido_em IS NULL`.execute(db);
    expect((await noSite()).some((m) => m.nome === `Fabi ${marca}`)).toBe(false);
    const r = await sql<{ motivo: string; por: number | null }>`
      SELECT r.motivo, r.por FROM equipe_autorizacao_retirada r JOIN equipe_autorizacao a ON a.id = r.autorizacao_id WHERE a.usuario_id = ${id}`.execute(db);
    expect(r.rows).toEqual([{ motivo: "sem_cargo", por: null }]);
    // O cargo volta (ou a pessoa volta para a loja): o cartão antigo continua retirado; só volta com autorização nova.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${id}, 'atendente', ${unidadeId}, ${adm.usuarioId})`.execute(db);
    expect((await noSite()).some((m) => m.nome === `Fabi ${marca}`)).toBe(false);
    expect(await situacao(id)).toBe("retirada");
    await autorizar(id, { nomeExibicao: `Fabi ${marca}` });
    expect((await noSite()).some((m) => m.nome === `Fabi ${marca}`)).toBe(true);
  });

  it("trocar de unidade (o cargo vai para outra loja) também retira", async () => {
    const id = await pessoa();
    await autorizar(id, { nomeExibicao: `Gui ${marca}` });
    const outra = (await sql<{ id: number }>`
      INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja de teste ${marca} ${n}`} FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sql`UPDATE usuario_perfil SET unidade_id = ${outra} WHERE usuario_id = ${id} AND removido_em IS NULL`.execute(db);
    expect((await noSite()).some((m) => m.nome === `Gui ${marca}`)).toBe(false);
    expect(await situacao(id)).toBeUndefined(); // sem cargo na loja do site, nem aparece na lista da gestão
    const r = await sql<{ motivo: string }>`
      SELECT r.motivo FROM equipe_autorizacao_retirada r JOIN equipe_autorizacao a ON a.id = r.autorizacao_id WHERE a.usuario_id = ${id}`.execute(db);
    expect(r.rows.map((x) => x.motivo)).toEqual(["sem_cargo"]);
  });
});

describe("corrida entre registrar e desligar", () => {
  it("desligamento em andamento: o registro espera, vê a pessoa desligada e é recusado (nada é gravado)", async () => {
    const id = await pessoa();
    const foto64 = await foto();
    const versao = await versaoAtual();
    const dia = await hoje();
    let registro: Promise<unknown> | null = null;
    // A transação do desligamento segura a linha do funcionário; o registro começa no meio dela.
    await db.transaction().execute(async (trx) => {
      await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE id = ${id}`.execute(trx);
      registro = registrarAutorizacaoDaEquipe(db, socio, { usuarioId: id, nomeExibicao: `Ivo ${marca}`, funcao: "Atendente", assinadaEm: dia, confirmo: true, modeloVersao: versao, foto: foto64 });
      // O registro chega na trava e fica esperando o desligamento terminar (conferido no PostgreSQL).
      let esperando = 0;
      for (let t = 0; t < 50 && !esperando; t++) {
        await new Promise((ok) => setTimeout(ok, 100));
        esperando = (await sql<{ n: number }>`
          SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%FROM usuario WHERE id%FOR SHARE%'`.execute(db)).rows[0]!.n;
      }
      expect(esperando).toBe(1);
    });
    expect((await erroDe(registro!)).message).toMatch(/não está ativa/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM equipe_autorizacao WHERE usuario_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("os dois ao mesmo tempo, várias vezes: quem foi desligado nunca fica no site", async () => {
    for (let i = 0; i < 6; i++) {
      const id = await pessoa();
      const nome = `Jo${i} ${marca}`;
      const [foto64, versao, dia] = await Promise.all([foto(), versaoAtual(), hoje()]);
      await Promise.allSettled([
        registrarAutorizacaoDaEquipe(db, socio, { usuarioId: id, nomeExibicao: nome, funcao: "Atendente", assinadaEm: dia, confirmo: true, modeloVersao: versao, foto: foto64 }),
        desligarUsuario(db, adm, id),
      ]);
      expect((await noSite()).some((m) => m.nome === nome), nome).toBe(false);
      // Se a autorização chegou a ser gravada, ela foi retirada pelo desligamento.
      const soltas = await sql<{ n: number }>`
        SELECT count(*)::int AS n FROM equipe_autorizacao a
        WHERE a.usuario_id = ${id} AND NOT EXISTS (SELECT 1 FROM equipe_autorizacao_retirada r WHERE r.autorizacao_id = a.id)`.execute(db);
      expect(soltas.rows[0]!.n, nome).toBe(0);
    }
  });

  it("o banco também recusa direto (gatilho): pessoa desligada ou assinatura antes do texto", async () => {
    const id = await pessoa();
    await autorizar(id, { nomeExibicao: `Kai ${marca}` });
    const a = (await sql<{ modelo_id: number; foto_id: number }>`SELECT modelo_id, foto_id FROM equipe_autorizacao WHERE usuario_id = ${id}`.execute(db)).rows[0]!;
    await expect(
      sql`INSERT INTO equipe_autorizacao (usuario_id, modelo_id, nome_exibicao, funcao, foto_id, assinada_em, registrada_por)
          VALUES (${id}, ${a.modelo_id}, 'Kai', 'Atendente', ${a.foto_id}, date '2020-01-02', ${socio.usuarioId})`.execute(db),
    ).rejects.toThrow(/anterior ao texto/);
    await desligarUsuario(db, adm, id);
    await expect(
      sql`INSERT INTO equipe_autorizacao (usuario_id, modelo_id, nome_exibicao, funcao, foto_id, assinada_em, registrada_por)
          VALUES (${id}, ${a.modelo_id}, 'Kai', 'Atendente', ${a.foto_id}, current_date, ${socio.usuarioId})`.execute(db),
    ).rejects.toThrow(/desligada ou sem cargo/);
  });
});

describe("o contador externo não vai ao site (decisão 0055, adendo de 28/12/2026; migração 0142)", () => {
  /** Uma pessoa fictícia nova com `cargo` na unidade do site (o sócio dá qualquer cargo). */
  async function comCargo(cargo: Cargo): Promise<number> {
    n++;
    return (await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Pessoa Ficticia ${marca} ${n}`, login: `equipe.${marca}.${n}`, senha: "uma-senha-longa-de-teste", cargo, unidadeId })).id;
  }

  it("o contador não aparece na lista da gestão e não pode ser registrado; o banco também recusa direto (gatilho)", async () => {
    const id = await comCargo("contador");
    expect((await verEquipeDoSite(db, socio)).pessoas.some((p) => p.usuarioId === id)).toBe(false);
    expect((await erroDe(autorizar(id, { nomeExibicao: `Lia ${marca}` }))).message).toMatch(/contador é de uma empresa contratada/);
    const outro = await pessoa();
    await autorizar(outro, { nomeExibicao: `Leo ${marca}` });
    const a = (await sql<{ modelo_id: number; foto_id: number }>`SELECT modelo_id, foto_id FROM equipe_autorizacao WHERE usuario_id = ${outro}`.execute(db)).rows[0]!;
    await expect(
      sql`INSERT INTO equipe_autorizacao (usuario_id, modelo_id, nome_exibicao, funcao, foto_id, assinada_em, registrada_por)
          VALUES (${id}, ${a.modelo_id}, 'Lia', 'Contador', ${a.foto_id}, current_date, ${socio.usuarioId})`.execute(db),
    ).rejects.toThrow(/contador externo/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM equipe_autorizacao WHERE usuario_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("contador em OUTRA unidade (com cargo na loja do site, dado de antes): fora do site, da foto e da lista; a gestão e o banco recusam", async () => {
    const id = await pessoa();
    const nome = `Tea ${marca}`;
    await autorizar(id, { nomeExibicao: nome });
    const codigo = (await noSite()).find((m) => m.nome === nome)!.foto;
    const outra = (await sql<{ id: number }>`
      INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Escritório de teste ${marca} ${n}`} FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    // O cadastro recusa juntar o contador com outro cargo (decisão 0041, item 9); aqui é o dado antigo, gravado direto.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${id}, 'contador', ${outra}, ${adm.usuarioId})`.execute(db);
    // A pessoa continua com o cargo de atendente na loja do site, mas é contador (em outra unidade): não vai ao site.
    expect((await noSite()).some((m) => m.nome === nome)).toBe(false);
    expect((await fotosNoSite()).some((f) => f.codigo === codigo)).toBe(false);
    expect((await verEquipeDoSite(db, socio)).pessoas.some((p) => p.usuarioId === id)).toBe(false);
    expect((await erroDe(autorizar(id, { nomeExibicao: nome }))).message).toMatch(/contador é de uma empresa contratada/);
    const a = (await sql<{ modelo_id: number; foto_id: number }>`SELECT modelo_id, foto_id FROM equipe_autorizacao WHERE usuario_id = ${id}`.execute(db)).rows[0]!;
    await expect(
      sql`INSERT INTO equipe_autorizacao (usuario_id, modelo_id, nome_exibicao, funcao, foto_id, assinada_em, registrada_por)
          VALUES (${id}, ${a.modelo_id}, 'Tea', 'Atendente', ${a.foto_id}, current_date, ${socio.usuarioId})`.execute(db),
    ).rejects.toThrow(/contador externo/);
  });

  it("a recusa do gatilho vira a frase certa: a do contador quando é por ser contador; a de fora da casa nas outras", async () => {
    const erroDoBanco = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        return e;
      }
      throw new Error("o banco aceitou");
    };
    const outro = await pessoa();
    await autorizar(outro, { nomeExibicao: `Ugo ${marca}` });
    const a = (await sql<{ modelo_id: number; foto_id: number }>`SELECT modelo_id, foto_id FROM equipe_autorizacao WHERE usuario_id = ${outro}`.execute(db)).rows[0]!;
    const inserir = (usuarioId: number) =>
      sql`INSERT INTO equipe_autorizacao (usuario_id, modelo_id, nome_exibicao, funcao, foto_id, assinada_em, registrada_por)
          VALUES (${usuarioId}, ${a.modelo_id}, 'Ugo', 'Atendente', ${a.foto_id}, current_date, ${socio.usuarioId})`.execute(db);
    const contador = await comCargo("contador");
    expect(fraseDaRecusaDoGatilho(await erroDoBanco(inserir(contador)))).toMatch(/contador é de uma empresa contratada/);
    const desligado = await pessoa();
    await desligarUsuario(db, adm, desligado);
    expect(fraseDaRecusaDoGatilho(await erroDoBanco(inserir(desligado)))).toMatch(/não está ativa na casa/);
    expect(fraseDaRecusaDoGatilho(new Error("outra coisa"))).toBeNull();
  });

  it("autorização de antes (a pessoa virou contador): o cartão e a foto saem do site, nada é apagado; os outros cargos continuam no site", async () => {
    // Os outros cargos: cada um com o seu cartão, todos no site.
    const outros = CARGOS.filter((c) => c !== "contador");
    const nomes = new Map<Cargo, string>();
    for (const c of outros) {
      const id = await comCargo(c);
      const nome = `Car ${marca} ${c}`.slice(0, 40);
      nomes.set(c, nome);
      await autorizar(id, { nomeExibicao: nome, funcao: "Equipe" });
    }
    // Uma pessoa com cartão no site que passa a ser só contador (dado de antes desta regra): o cargo de contador entra
    // antes de o de atendente sair, então o gatilho do "sem cargo" não retira a autorização.
    const id = await pessoa();
    const nome = `Rui ${marca}`;
    await autorizar(id, { nomeExibicao: nome });
    const codigo = (await noSite()).find((m) => m.nome === nome)!.foto;
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${id}, 'contador', ${unidadeId}, ${adm.usuarioId})`.execute(db);
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${adm.usuarioId} WHERE usuario_id = ${id} AND perfil_codigo = 'atendente' AND removido_em IS NULL`.execute(db);
    const site = await noSite();
    expect(site.some((m) => m.nome === nome)).toBe(false);
    expect((await fotosNoSite()).some((f) => f.codigo === codigo)).toBe(false);
    for (const c of outros) expect(site.some((m) => m.nome === nomes.get(c)), c).toBe(true);
    expect((await verEquipeDoSite(db, socio)).pessoas.some((p) => p.usuarioId === id)).toBe(false);
    // Nada foi apagado nem retirado: a autorização continua gravada; só não vai ao site.
    const r = await sql<{ n: number; retiradas: number }>`
      SELECT count(*)::int AS n, count(r.autorizacao_id)::int AS retiradas FROM equipe_autorizacao a
      LEFT JOIN equipe_autorizacao_retirada r ON r.autorizacao_id = a.id WHERE a.usuario_id = ${id}`.execute(db);
    expect(r.rows[0]).toEqual({ n: 1, retiradas: 0 });
    // O que tira do site é o cargo de contador: com ele tirado (e o de atendente de volta), o cartão volta.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${id}, 'atendente', ${unidadeId}, ${adm.usuarioId})`.execute(db);
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${adm.usuarioId} WHERE usuario_id = ${id} AND perfil_codigo = 'contador' AND removido_em IS NULL`.execute(db);
    expect((await noSite()).some((m) => m.nome === nome)).toBe(true);
  });
});

describe("data da assinatura", () => {
  it("não pode ser antes de o texto assinado existir", async () => {
    const id = await pessoa();
    const ontem = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date - 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    // Um texto novo (de hoje): quem "assinou ontem" não pode ter assinado este texto.
    const { versao } = await salvarModeloDaAutorizacao(db, socio, { texto: `Texto de hoje ${marca} ${n}: autorizo o uso do meu nome de exibição, função e foto no site.`, validado: false });
    expect((await erroDe(autorizar(id, { assinadaEm: ontem, modeloVersao: versao }))).message).toMatch(/não pode ter data anterior/);
    await autorizar(id, { modeloVersao: versao });
  });
});

describe("texto da autorização e histórico", () => {
  it("em produção o texto provisório barra; o texto validado vira versão nova; a autorização antiga fica ligada ao texto que a pessoa assinou", async () => {
    const id = await pessoa();
    await autorizar(id, { nomeExibicao: `Gil ${marca}` });
    const antes = await versaoAtual();
    const anterior = process.env.ERP_AMBIENTE;
    process.env.ERP_AMBIENTE = "producao";
    try {
      const outra = await pessoa();
      expect((await erroDe(autorizar(outra))).message).toMatch(/provisório/);
      const { versao } = await salvarModeloDaAutorizacao(db, socio, { texto: `Modelo de teste ${marca}: autorizo o uso do meu nome de exibição, função e foto no site da empresa.`, validado: true });
      expect(versao).toBe(antes + 1);
      await autorizar(outra, { nomeExibicao: `Hugo ${marca}`, modeloVersao: versao });
      expect((await noSite()).some((m) => m.nome === `Hugo ${marca}`)).toBe(true);
    } finally {
      if (anterior === undefined) delete process.env.ERP_AMBIENTE;
      else process.env.ERP_AMBIENTE = anterior;
    }
    // A de antes continua ligada ao texto que ela assinou; o texto mais novo não muda nada dela.
    const ligada = (await verEquipeDoSite(db, socio)).pessoas.find((p) => p.usuarioId === id)!.atual!;
    expect(ligada.modeloVersao).toBe(antes);
    expect((await erroDe(salvarModeloDaAutorizacao(db, socio, { texto: "curto" }))).codigo).toBe("dados_invalidos");
    // Volta a deixar o texto mais novo como provisório (os outros testes contam com isso fora de produção).
    await salvarModeloDaAutorizacao(db, socio, { texto: `Modelo de teste ${marca}: autorizo o uso do meu nome de exibição, função e foto no site da empresa.`, validado: false });
  });

  it("as 4 tabelas da equipe não se alteram nem se apagam (RC-17), nem com TRUNCATE", async () => {
    for (const t of ["equipe_modelo_autorizacao", "equipe_foto", "equipe_autorizacao", "equipe_autorizacao_retirada"]) {
      await expect(sql.raw(`UPDATE ${t} SET ${t === "equipe_autorizacao_retirada" ? "em" : "id"} = ${t === "equipe_autorizacao_retirada" ? "now()" : "id"}`).execute(db), t).rejects.toThrow();
      await expect(sql.raw(`DELETE FROM ${t}`).execute(db), t).rejects.toThrow();
      await expect(sql.raw(`TRUNCATE ${t} CASCADE`).execute(db), t).rejects.toThrow();
    }
  });

  it("o site (erp_site) não lê nenhuma tabela da equipe, só as duas visões", async () => {
    for (const t of ["equipe_autorizacao", "equipe_foto", "equipe_modelo_autorizacao", "equipe_autorizacao_retirada", "equipe_no_site"]) {
      await expect(comoSite(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(/permission denied/);
    }
  });
});
