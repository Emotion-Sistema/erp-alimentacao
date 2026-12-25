/**
 * Painel do site, o CMS base (E25.4, decisão 0052, migração 0069). Contra PostgreSQL real, só dados fictícios.
 * Permissão cargo por cargo; versão e conflito (duas pessoas editando, também ao mesmo tempo); publicar, agendar,
 * cancelar e voltar para uma versão antiga; a vitrine (papel erp_site) só vê o que está no ar; prévia só com o link;
 * fotos conferidas (formato, tamanho, sem EXIF/GPS); selo de provisório; pedido de publicação com aviso.
 * Os testes mexem em páginas livres criadas aqui (as páginas fixas ficam como a migração deixou).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  arquivoDaFotoDoSite,
  arrumarConteudo,
  caixaDeAvisos,
  cancelarAgendamentoDoSite,
  CARGOS,
  conferirVersaoDoSite,
  CONTEUDO_INICIAL,
  criarPaginaDoSite,
  CULTURA_OFICIAL,
  CULTURA_PROVISORIA_DA_0071,
  criarPreviaDoSite,
  devolverPedidoDoSite,
  enviarFotoDoSite,
  ErroDeRegra,
  FOTOS_DA_CASA,
  listarFotosDoSite,
  listarPaginasDoSite,
  pedirPublicacaoDoSite,
  pode,
  publicarVersaoDoSite,
  restaurarVersaoDoSite,
  salvarRascunhoDoSite,
  tirarPaginaDoSiteDoAr,
  verPaginaDoSite,
  verVersaoDoSite,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator; // sócio investidor: edita e publica
let gerente: Ator; // gerente (não sócio): edita, não publica
let adm: Ator;
const sufixo = randomUUID().slice(0, 8).replace(/[0-9]/g, (c) => "abcdefghij"[Number(c)]!);
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  adm = await atorDoCargo(db, "administrador");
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

/** Uma página livre nova, só deste teste. */
async function paginaLivre(quem: Ator = gerente): Promise<string> {
  const endereco = `/teste-${sufixo}-${++n}`;
  return (await criarPaginaDoSite(db, quem, { titulo: `Página de teste ${n}`, endereco })).chave;
}

/** Conteúdo completo de página livre, com um bloco de texto. */
const livre = (texto: string, extra: Record<string, unknown>[] = []) => ({
  google: { titulo: "Festival de teste na casa", descricao: "Uma página de teste do painel do site, com texto suficiente para a descrição do Google." },
  titulo: "Festival de teste",
  blocos: [{ tipo: "texto", titulo: "", texto }, ...extra],
});

const comoSite = <T>(consulta: string, params: unknown[] = []): Promise<T[]> =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL ROLE erp_site`.execute(trx);
    const r = await sql.raw<T>(params.length ? consulta.replace(/\$(\d+)/g, (_, i) => `'${String(params[Number(i) - 1]).replace(/'/g, "''")}'`) : consulta).execute(trx);
    return r.rows;
  });
const noArComoSite = async (chave: string) =>
  (await comoSite<{ versao: number; conteudo: { blocos?: { texto?: string }[] } }>(`SELECT versao, conteudo FROM vitrine_site_pagina WHERE chave = $1`, [chave]))[0];

const imagem = (w: number, h: number, formato: "jpeg" | "png" | "webp" | "gif" = "jpeg", cor = "#b05020") =>
  sharp({ create: { width: w, height: h, channels: 3, background: cor } }).toFormat(formato).toBuffer();

describe("conteúdo inicial (migração 0069)", () => {
  it("a versão 1 de cada página fixa é o conteúdo de site-cms-inicial.ts, no ar, sem autor e com os provisórios", async () => {
    const r = await sql<{ chave: string; numero: number; conteudo: unknown; provisorios: string[]; origem: string; feita_por: number | null }>`
      SELECT g.chave, v.numero, v.conteudo, v.provisorios, v.origem, v.feita_por
      FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id WHERE v.numero = 1 AND g.fixa`.execute(db);
    expect(r.rows.map((x) => x.chave).sort()).toEqual(CONTEUDO_INICIAL.map((c) => c.chave).sort());
    for (const c of CONTEUDO_INICIAL) {
      const v = r.rows.find((x) => x.chave === c.chave)!;
      if (c.chave === "quem-somos") {
        // A versão 1 do Quem somos (0071) tinha a missão, a visão e os valores provisórios, com o selo; a 0119 trocou.
        expect(v.conteudo, c.chave).toEqual({ ...c.conteudo, ...CULTURA_PROVISORIA_DA_0071 });
        expect(v.provisorios, c.chave).toEqual(["google", "abertura", "historia", "missao", "visao", "valores", "valoresDaCasa"]);
      } else {
        expect(v.conteudo, c.chave).toEqual(c.conteudo);
        expect(v.provisorios, c.chave).toEqual(c.provisorios);
      }
      expect([v.origem, v.feita_por]).toEqual(["arquivo", null]);
      // O conteúdo inicial é completo (passa na conferência de publicar).
      expect(arrumarConteudo(c.modelo, c.conteudo).ok, c.chave).toBe(true);
    }
    // Só as versões 1 (a 0075 e a 0119 publicam também versões novas da Privacidade e do Quem somos, de origem "arquivo").
    const publicadas = await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM site_publicacao p JOIN site_versao v ON v.id = p.versao_id
      WHERE p.origem = 'arquivo' AND p.acao = 'publicar' AND v.numero = 1`.execute(db);
    expect(publicadas.rows[0]!.n).toBe(CONTEUDO_INICIAL.length);
  });

  it("a 0119 publicou a cultura oficial no Quem somos: a versão 2 é o conteúdo de site-cms-inicial.ts, com as mesmas fotos", async () => {
    const r = await sql<{ id: number; numero: number; conteudo: unknown; provisorios: string[]; origem: string; feita_por: number | null; nota: string; publicada: boolean }>`
      SELECT v.id, v.numero, v.conteudo, v.provisorios, v.origem, v.feita_por, v.nota,
        EXISTS (SELECT 1 FROM site_publicacao p WHERE p.versao_id = v.id AND p.origem = 'arquivo' AND p.acao = 'publicar') AS publicada
      FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id
      WHERE g.chave = 'quem-somos' AND v.origem = 'arquivo' AND v.numero > 1`.execute(db);
    expect(r.rows).toHaveLength(1);
    const v = r.rows[0]!;
    const c = CONTEUDO_INICIAL.find((x) => x.chave === "quem-somos")!;
    expect(v).toMatchObject({ numero: 2, origem: "arquivo", feita_por: null, publicada: true });
    expect(v.nota).toMatch(/^Cultura oficial \(migração 0119\):/);
    expect(v.conteudo).toEqual(c.conteudo);
    expect(v.provisorios).toEqual(c.provisorios);
    expect((v.conteudo as typeof c.conteudo & typeof CULTURA_OFICIAL).valores).toEqual(CULTURA_OFICIAL.valores);
    expect(arrumarConteudo("quem-somos", v.conteudo).ok).toBe(true);
    const fotos = await sql<{ v: number; foto_id: number }>`
      SELECT x.numero AS v, vf.foto_id FROM site_versao_foto vf JOIN site_versao x ON x.id = vf.versao_id JOIN site_pagina g ON g.id = x.pagina_id
      WHERE g.chave = 'quem-somos' AND x.numero IN (1, 2) ORDER BY vf.foto_id`.execute(db);
    const de = (n: number) => fotos.rows.filter((f) => f.v === n).map((f) => f.foto_id);
    expect(de(1).length).toBeGreaterThan(0);
    expect(de(2)).toEqual(de(1));
  });

  it("as fotos que vieram com o site batem com os arquivos (sha256) e estão na biblioteca", async () => {
    const pasta = join(import.meta.dirname, "../../../apps/site/public/fotos");
    for (const f of FOTOS_DA_CASA) {
      const sha = createHash("sha256").update(readFileSync(join(pasta, `${f.arquivo}.webp`))).digest("hex");
      expect(sha, f.arquivo).toBe(f.sha256);
      expect(f.codigo).toBe(sha.slice(0, 20));
    }
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM site_foto WHERE origem = 'arquivo'`.execute(db);
    expect(r.rows[0]!.n).toBe(FOTOS_DA_CASA.length);
  });

  it("as tabelas do painel não se alteram nem se apagam (RC-17)", async () => {
    for (const t of ["site_pagina", "site_versao", "site_publicacao", "site_foto"]) {
      await expect(sql.raw(`UPDATE ${t} SET id = id WHERE false OR true`).execute(db), t).rejects.toThrow();
      await expect(sql.raw(`DELETE FROM ${t}`).execute(db), t).rejects.toThrow();
    }
  });
});

describe("permissão cargo por cargo (site.editar e site.publicar)", () => {
  it.each(CARGOS)("%s", async (cargo) => {
    const login = cargo.replace("_", ".");
    const ator = await atorDoCargo(db, cargo, login);
    const ver = await listarPaginasDoSite(db, ator).then(
      () => "ok",
      (e: ErroDeRegra) => e.codigo,
    );
    expect(ver).toBe(pode(cargo, "site.editar") ? "ok" : "sem_permissao");
    // Publicar uma página que não existe: quem pode passa pela permissão e cai no "não encontrada".
    const publicar = await erroDe(publicarVersaoDoSite(db, ator, { chave: "nao-existe", versao: 1 }));
    expect(publicar.codigo).toBe(pode(cargo, "site.publicar") ? "nao_encontrado" : "sem_permissao");
    const salvar = await erroDe(salvarRascunhoDoSite(db, ator, { chave: "nao-existe", base: 1, conteudo: {}, provisorios: [] }));
    expect(salvar.codigo).toBe(pode(cargo, "site.editar") ? "nao_encontrado" : "sem_permissao");
    const foto = await erroDe(enviarFotoDoSite(db, ator, { descricao: "x", arquivo: "" }));
    expect(foto.codigo).toBe(pode(cargo, "site.editar") ? "dados_invalidos" : "sem_permissao");
  });

  it("a matriz: editam sócios, administrador e gerente; publicam só sócios e administrador", () => {
    // O programador tem o mesmo que o administrador (18/12/2026).
    expect(CARGOS.filter((c) => pode(c, "site.editar"))).toEqual(["dono", "administrador", "gerente_geral", "gerente", "programador"]);
    expect(CARGOS.filter((c) => pode(c, "site.publicar"))).toEqual(["dono", "administrador", "gerente_geral", "programador"]);
  });

  it("a recusa fica na auditoria", async () => {
    const caixa = await atorDoCargo(db, "caixa");
    await erroDe(listarPaginasDoSite(db, caixa));
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${caixa.usuarioId} AND acao = 'site.editar' AND resultado = 'recusado'`.execute(db);
    expect(r.rows[0]!.n).toBeGreaterThan(0);
  });
});

describe("versões e conflito (duas pessoas editando)", () => {
  it("cada gravação é uma versão nova; quem partiu de uma versão velha é recusado com o nome de quem salvou", async () => {
    const chave = await paginaLivre();
    const aberta = await verPaginaDoSite(db, socio, { chave });
    expect(aberta.atual.versao).toBe(1);
    // As duas pessoas abrem a versão 1.
    const a = await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Texto do gerente."), provisorios: [] });
    expect(a.versao).toBe(2);
    const e = await erroDe(salvarRascunhoDoSite(db, socio, { chave, base: 1, conteudo: livre("Texto do sócio."), provisorios: [] }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toContain(gerente.nome);
    expect(e.message).toContain("versão 2");
    // Nada se perdeu: a versão 2 é a do gerente.
    expect((await verVersaoDoSite(db, socio, { chave, versao: 2 })).conteudo).toMatchObject({ blocos: [{ texto: "Texto do gerente." }] });
    expect((await verPaginaDoSite(db, socio, { chave })).versoes.map((v) => v.versao)).toEqual([2, 1]);
  });

  it("ao mesmo tempo: das duas gravações da mesma versão, só uma passa", async () => {
    const chave = await paginaLivre();
    const r = await Promise.allSettled([
      salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Primeira."), provisorios: [] }),
      salvarRascunhoDoSite(db, socio, { chave, base: 1, conteudo: livre("Segunda."), provisorios: [] }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect((recusa.reason as ErroDeRegra).codigo).toBe("conflito");
    const versoes = await sql<{ n: number }>`SELECT count(*)::int AS n FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id WHERE g.chave = ${chave}`.execute(db);
    expect(versoes.rows[0]!.n).toBe(2);
  });

  it("nada mudou: não grava versão nova", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Igual."), provisorios: [] });
    const e = await erroDe(salvarRascunhoDoSite(db, gerente, { chave, base: 2, conteudo: livre("Igual."), provisorios: [] }));
    expect(e.message).toMatch(/Nada mudou/);
  });

  it("conteúdo fora do modelo é recusado (campo desconhecido, marca que não existe, link solto, letra invisível)", async () => {
    const chave = await paginaLivre();
    const casos: unknown[] = [
      { ...livre("x"), extra: 1 },
      livre("Olá {senha}"),
      livre("ok", [{ tipo: "botao", texto: "Ir", link: "javascript:alert(1)" }]),
      livre(`invisível ${String.fromCharCode(0x200b)} aqui`),
      livre("x".repeat(2001)),
      { ...livre("x"), blocos: [{ tipo: "script", texto: "x" }] },
    ];
    for (const conteudo of casos) {
      const e = await erroDe(salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo, provisorios: [] }));
      expect(e.codigo, JSON.stringify(conteudo).slice(0, 80)).toBe("dados_invalidos");
    }
  });
});

describe("publicar, agendar, voltar para uma versão", () => {
  it("rascunho não vai ao site; publicar põe no ar; voltar para a versão 2 grava a versão 4 igual e publica", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Versão dois."), provisorios: [] });
    expect(await noArComoSite(chave)).toBeUndefined();
    // Gerente não publica.
    expect((await erroDe(publicarVersaoDoSite(db, gerente, { chave, versao: 2 }))).codigo).toBe("sem_permissao");
    await publicarVersaoDoSite(db, socio, { chave, versao: 2 });
    expect((await noArComoSite(chave))!.conteudo.blocos![0]!.texto).toBe("Versão dois.");
    await salvarRascunhoDoSite(db, gerente, { chave, base: 2, conteudo: livre("Versão três."), provisorios: [] });
    // Rascunho da 3: o site continua na 2.
    expect((await noArComoSite(chave))!.versao).toBe(2);
    await publicarVersaoDoSite(db, adm, { chave, versao: 3 });
    expect((await noArComoSite(chave))!.versao).toBe(3);
    // Voltar para a 2 (quem edita pode), publicar (quem publica).
    const r = await restaurarVersaoDoSite(db, gerente, { chave, base: 3, versao: 2 });
    expect(r.versao).toBe(4);
    await publicarVersaoDoSite(db, socio, { chave, versao: 4 });
    const noAr = (await noArComoSite(chave))!;
    expect(noAr.versao).toBe(4);
    expect(noAr.conteudo.blocos![0]!.texto).toBe("Versão dois.");
    const aberta = await verPaginaDoSite(db, socio, { chave });
    expect(aberta.versoes.map((v) => [v.versao, v.restauradaDe])).toEqual([[4, 2], [3, null], [2, null], [1, null]]);
    expect(aberta.publicacoes.filter((p) => p.acao === "publicar").map((p) => p.versao)).toEqual([4, 3, 2]);
    // Publicar de novo a que já está no ar: recusado.
    expect((await erroDe(publicarVersaoDoSite(db, socio, { chave, versao: 4 }))).message).toMatch(/já está no ar/);
  });

  it("agendada não aparece antes da hora; cancelar só antes de entrar; a agendada entra sozinha", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Agendada."), provisorios: [] });
    const entraEm = new Date(Date.now() + 3600_000).toISOString();
    const ag = await publicarVersaoDoSite(db, socio, { chave, versao: 2, entraEm });
    expect(await noArComoSite(chave)).toBeUndefined();
    expect((await listarPaginasDoSite(db, socio)).find((p) => p.chave === chave)!.situacao).toBe("agendada");
    // Quem for publicar outra coisa antes é avisado: o agendado entra depois e passa a valer.
    expect((await conferirVersaoDoSite(db, socio, { chave, versao: 2 })).avisos.join(" ")).toMatch(/agendada para .* passa a valer/);
    // Hora no passado ou longe demais: recusado.
    expect((await erroDe(publicarVersaoDoSite(db, socio, { chave, versao: 2, entraEm: new Date(Date.now() - 60_000).toISOString() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(publicarVersaoDoSite(db, socio, { chave, versao: 2, entraEm: new Date(Date.now() + 200 * 86_400_000).toISOString() }))).codigo).toBe("dados_invalidos");
    // Gerente não cancela; sócio cancela; não cancela duas vezes.
    expect((await erroDe(cancelarAgendamentoDoSite(db, gerente, { publicacao: ag.publicacao }))).codigo).toBe("sem_permissao");
    await cancelarAgendamentoDoSite(db, socio, { publicacao: ag.publicacao });
    expect((await erroDe(cancelarAgendamentoDoSite(db, socio, { publicacao: ag.publicacao }))).message).toMatch(/já foi cancelado/);
    // A agendada entra sozinha na hora, sem nenhum processo: a vitrine compara com o relógio do banco.
    const pagina = (await sql<{ id: number; versao: number }>`
      SELECT g.id, v.id AS versao FROM site_pagina g JOIN site_versao v ON v.pagina_id = g.id AND v.numero = 2 WHERE g.chave = ${chave}`.execute(db)).rows[0]!;
    await sql`INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem, feita_por)
      VALUES (${pagina.id}, ${pagina.versao}, 'publicar', now() + interval '1.5 seconds', 'pessoa', ${socio.usuarioId})`.execute(db);
    expect(await noArComoSite(chave)).toBeUndefined();
    await new Promise((r) => setTimeout(r, 2000));
    expect((await noArComoSite(chave))!.versao).toBe(2);
    // Já entrou: não cancela mais (o banco também recusa).
    const entrou = (await sql<{ id: number }>`SELECT id FROM site_publicacao WHERE pagina_id = ${pagina.id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    expect((await erroDe(cancelarAgendamentoDoSite(db, socio, { publicacao: entrou }))).message).toMatch(/já entrou/);
    await expect(sql`INSERT INTO site_publicacao_cancelada (publicacao_id, por) VALUES (${entrou}, ${socio.usuarioId})`.execute(db)).rejects.toThrow(/já entrou/);
  });

  it("página livre sai do ar e volta; página fixa não sai do ar", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Livre."), provisorios: [] });
    await publicarVersaoDoSite(db, socio, { chave, versao: 2 });
    expect(await noArComoSite(chave)).toBeDefined();
    await tirarPaginaDoSiteDoAr(db, socio, { chave });
    expect(await noArComoSite(chave)).toBeUndefined();
    expect((await listarPaginasDoSite(db, socio)).find((p) => p.chave === chave)!.situacao).toBe("fora_do_ar");
    expect((await erroDe(tirarPaginaDoSiteDoAr(db, socio, { chave: "visite" }))).message).toMatch(/não sai do ar/);
    await expect(sql`INSERT INTO site_publicacao (pagina_id, acao, entra_em, origem, feita_por) SELECT id, 'tirar', now(), 'pessoa', ${socio.usuarioId} FROM site_pagina WHERE chave = 'visite'`.execute(db)).rejects.toThrow(/não sai do ar/);
  });

  it("conferência: foto sem texto alternativo, link para página que não existe e campo vazio impedem publicar", async () => {
    const chave = await paginaLivre();
    const foto = FOTOS_DA_CASA[0]!.codigo;
    await salvarRascunhoDoSite(db, gerente, {
      chave,
      base: 1,
      conteudo: livre("Com foto.", [
        { tipo: "foto", foto: { codigo: foto, alt: "" }, legenda: "" },
        { tipo: "botao", texto: "Ver", link: "/nao-existe-esta" },
        { tipo: "botao", texto: "", link: "" },
      ]),
      provisorios: [],
    });
    const c = await conferirVersaoDoSite(db, gerente, { chave, versao: 2 });
    expect(c.bloqueios.join(" | ")).toMatch(/texto alternativo/);
    expect(c.bloqueios.join(" | ")).toMatch(/nao-existe-esta/);
    expect(c.bloqueios.join(" | ")).toMatch(/Texto do botão: preencha/);
    const e = await erroDe(publicarVersaoDoSite(db, socio, { chave, versao: 2 }));
    expect(e.message).toMatch(/Não dá para publicar/);
    // A prévia também pede a versão completa.
    expect((await erroDe(criarPreviaDoSite(db, gerente, { chave, versao: 2 }))).message).toMatch(/complete a versão/);
  });

  it("endereço de página livre: reservado, repetido ou fora do padrão é recusado", async () => {
    for (const endereco of ["/cardapio", "/visite", "/Com-Maiuscula", "/com espaço", "sem-barra", "/a/b", "/x--y"])
      expect((await erroDe(criarPaginaDoSite(db, gerente, { titulo: "Página", endereco }))).codigo, endereco).toBe("dados_invalidos");
    const endereco = `/unica-${sufixo}`;
    await criarPaginaDoSite(db, gerente, { titulo: "Página única", endereco });
    expect((await erroDe(criarPaginaDoSite(db, gerente, { titulo: "Outra", endereco }))).codigo).toBe("conflito");
  });
});

describe("a vitrine do site (papel erp_site) e a prévia", () => {
  it("o site não lê as tabelas do painel; só as visões do que está no ar", async () => {
    for (const t of ["site_pagina", "site_versao", "site_publicacao", "site_foto", "site_versao_foto", "site_previa", "site_pedido_publicacao", "site_versao_no_ar", "site_publicacao_vigente"])
      await expect(comoSite(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(/permission denied|permissão negada/i);
    await expect(comoSite("SELECT site_previa_valida('x')")).rejects.toThrow(/permission denied|permissão negada/i);
    const fixas = await comoSite<{ chave: string }>("SELECT chave FROM vitrine_site_pagina WHERE chave NOT LIKE 'livre-%' ORDER BY chave");
    expect(fixas.map((x) => x.chave)).toEqual(CONTEUDO_INICIAL.map((c) => c.chave).sort());
  });

  it("foto só aparece na vitrine depois de publicada numa página no ar", async () => {
    const enviada = await enviarFotoDoSite(db, gerente, { descricao: "Foto de teste do painel", arquivo: (await imagem(640, 480, "jpeg", "#2a6f3a")).toString("base64") });
    const naVitrine = async () => (await comoSite<{ codigo: string }>("SELECT codigo FROM vitrine_site_foto WHERE codigo = $1", [enviada.codigo])).length;
    expect(await naVitrine()).toBe(0);
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Com foto.", [{ tipo: "foto", foto: { codigo: enviada.codigo, alt: "Foto verde" }, legenda: "" }]), provisorios: [] });
    expect(await naVitrine()).toBe(0); // só no rascunho
    await publicarVersaoDoSite(db, socio, { chave, versao: 2 });
    expect(await naVitrine()).toBe(1);
    await tirarPaginaDoSiteDoAr(db, socio, { chave });
    expect(await naVitrine()).toBe(0);
  });

  it("prévia: o rascunho só sai com o link certo e válido; o link não fica no banco", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Rascunho secreto."), provisorios: [] });
    const p = await criarPreviaDoSite(db, gerente, { chave, versao: 2 });
    expect(p.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.caminho).toBe(`/previa/${p.token}`);
    const lida = await comoSite<{ chave: string; conteudo: { blocos: { texto: string }[] } }>("SELECT * FROM site_ler_previa($1)", [p.token]);
    expect(lida[0]!.chave).toBe(chave);
    expect(lida[0]!.conteudo.blocos[0]!.texto).toBe("Rascunho secreto.");
    // Link errado, mudado numa letra ou vazio: nada.
    const outro = p.token.slice(0, -1) + (p.token.endsWith("A") ? "B" : "A");
    for (const t of [outro, "", "x", `${p.token}' OR '1'='1`]) expect(await comoSite(`SELECT * FROM site_ler_previa($1)`, [t]), t).toEqual([]);
    // O banco guarda só o resumo.
    const guardado = await sql<{ n: number }>`SELECT count(*)::int AS n FROM site_previa WHERE token_sha256 = ${p.token}`.execute(db);
    expect(guardado.rows[0]!.n).toBe(0);
    // Vencido: nada (o link vale 30 minutos).
    const resumo = createHash("sha256").update(p.token).digest("hex");
    const vence = await sql<{ expira_em: Date; criada_em: Date }>`SELECT expira_em, criada_em FROM site_previa WHERE token_sha256 = ${resumo}`.execute(db);
    expect(new Date(vence.rows[0]!.expira_em).getTime() - new Date(vence.rows[0]!.criada_em).getTime()).toBe(30 * 60_000);
  });

  it("as funções da prévia não executam para todos (PUBLIC)", async () => {
    const acl = (await sql<{ nome: string; acl: string | null }>`
      SELECT proname AS nome, proacl::text AS acl FROM pg_proc WHERE proname IN ('site_ler_previa', 'site_fotos_da_previa', 'site_foto_da_previa', 'site_previa_valida')`.execute(db)).rows;
    expect(acl).toHaveLength(4);
    for (const f of acl) expect(f.acl ?? "=X", f.nome).not.toMatch(/(^|[{,])=X/);
  });
});

describe("fotos da biblioteca", () => {
  it("JPEG com EXIF e GPS vira WebP sem nada disso, no banco", async () => {
    const original = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: "#7a3d10" } })
      .withExif({ IFD0: { Make: "Celular do teste", Model: "Z" }, IFD3: { GPSLatitudeRef: "S", GPSLatitude: "21/1 45/1 0/1" } })
      .jpeg()
      .toBuffer();
    expect((await sharp(original).metadata()).exif).toBeDefined();
    const f = await enviarFotoDoSite(db, gerente, { descricao: "Foto com localização", arquivo: original.toString("base64") });
    expect([f.largura, f.altura]).toEqual([1200, 800]);
    const a = await arquivoDaFotoDoSite(db, gerente, f.codigo);
    const m = await sharp(a.conteudo!).metadata();
    expect(m.format).toBe("webp");
    expect(m.exif).toBeUndefined();
    expect(a.conteudo!.includes(Buffer.from("Celular do teste"))).toBe(false);
    expect(createHash("sha256").update(a.conteudo!).digest("hex").slice(0, 20)).toBe(f.codigo);
    // A mesma foto de novo: a mesma da biblioteca.
    expect((await enviarFotoDoSite(db, gerente, { descricao: "De novo", arquivo: original.toString("base64") })).codigo).toBe(f.codigo);
    expect((await listarFotosDoSite(db, gerente)).some((x) => x.codigo === f.codigo)).toBe(true);
  });

  it("recusa o que não é JPEG, PNG ou WebP, foto pequena, comprida, grande demais e sem descrição", async () => {
    const casos: [string, unknown][] = [
      ["GIF", { descricao: "Animada", arquivo: (await imagem(400, 400, "gif")).toString("base64") }],
      ["SVG", { descricao: "Desenho", arquivo: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString("base64") }],
      ["texto", { descricao: "Texto", arquivo: Buffer.from("não é foto").toString("base64") }],
      ["pequena", { descricao: "Pequena", arquivo: (await imagem(200, 200)).toString("base64") }],
      ["comprida", { descricao: "Comprida", arquivo: (await imagem(2000, 400)).toString("base64") }],
      ["sem descrição", { descricao: "", arquivo: (await imagem(400, 400)).toString("base64") }],
      ["grande", { descricao: "Grande", arquivo: "A".repeat(12 * 1024 * 1024) }],
      ["base64 quebrado", { descricao: "Quebrado", arquivo: "@@@@" }],
    ];
    for (const [nome, dados] of casos) expect((await erroDe(enviarFotoDoSite(db, gerente, dados))).codigo, nome).toBe("dados_invalidos");
  });

  it("foto que não está na biblioteca não entra no conteúdo", async () => {
    const chave = await paginaLivre();
    const e = await erroDe(salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("x", [{ tipo: "foto", foto: { codigo: "0123456789abcdef0123", alt: "x" }, legenda: "" }]), provisorios: [] }));
    expect(e.message).toMatch(/não está na biblioteca/);
  });
});

describe("selo de provisório e pedido de publicação", () => {
  it("quem edita põe o selo; só quem publica tira; a página com selo avisa ao publicar", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Texto a confirmar."), provisorios: ["blocos"] });
    const e = await erroDe(salvarRascunhoDoSite(db, gerente, { chave, base: 2, conteudo: livre("Texto confirmado?"), provisorios: [] }));
    expect(e.codigo).toBe("sem_permissao");
    const c = await conferirVersaoDoSite(db, socio, { chave, versao: 2 });
    expect(c.avisos.join(" ")).toMatch(/provisórias/);
    expect((await listarPaginasDoSite(db, socio)).find((p) => p.chave === chave)!.provisorias).toBe(1);
    await salvarRascunhoDoSite(db, socio, { chave, base: 2, conteudo: livre("Texto confirmado."), provisorios: [] });
    expect((await verPaginaDoSite(db, socio, { chave })).atual.provisorios).toEqual([]);
    // Parte que não existe no modelo: recusada.
    expect((await erroDe(salvarRascunhoDoSite(db, socio, { chave, base: 3, conteudo: livre("y"), provisorios: ["nao_existe"] }))).codigo).toBe("dados_invalidos");
  });

  it("a página inicial migrada continua com as partes provisórias marcadas", async () => {
    const inicio = (await listarPaginasDoSite(db, gerente)).find((p) => p.chave === "inicio")!;
    expect(inicio.provisorias).toBeGreaterThan(0);
    expect(inicio.noAr).not.toBeNull();
    const vitrine = await comoSite<{ tem_provisorio: boolean }>("SELECT tem_provisorio FROM vitrine_site_pagina WHERE chave = 'inicio'");
    expect(vitrine[0]!.tem_provisorio).toBe(true);
  });

  it("gerente pede; o sino avisa quem publica; o sócio devolve com motivo; o gerente é avisado; publicar fecha o pedido", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Pedido."), provisorios: [] });
    const { pedido } = await pedirPublicacaoDoSite(db, gerente, { chave, versao: 2, nota: "Festival de sábado" });
    // Pedir de novo a mesma versão não repete.
    expect((await pedirPublicacaoDoSite(db, gerente, { chave, versao: 2 })).pedido).toBe(pedido);
    expect((await listarPaginasDoSite(db, socio)).find((p) => p.chave === chave)!.situacao).toBe("esperando");
    const doPedido = (a: { texto: string }) => a.texto.includes(`(versão 2)`) && a.texto.includes("pediu para publicar") && a.texto.includes("Página de teste");
    expect((await caixaDeAvisos(db, socio)).some(doPedido)).toBe(true);
    expect((await caixaDeAvisos(db, gerente)).some(doPedido)).toBe(false);
    expect((await erroDe(devolverPedidoDoSite(db, gerente, { pedido, motivo: "não" }))).codigo).toBe("sem_permissao");
    await devolverPedidoDoSite(db, socio, { pedido, motivo: "Falta a foto do festival." });
    expect((await caixaDeAvisos(db, gerente)).some((a) => a.texto.includes("Falta a foto do festival."))).toBe(true);
    const aberta = await verPaginaDoSite(db, gerente, { chave });
    expect(aberta.pedidos[0]).toMatchObject({ situacao: "devolvido", devolvido: { motivo: "Falta a foto do festival." } });
    // Pede de novo e o sócio publica: o pedido fecha.
    await pedirPublicacaoDoSite(db, gerente, { chave, versao: 2 });
    await publicarVersaoDoSite(db, socio, { chave, versao: 2 });
    const depois = await verPaginaDoSite(db, gerente, { chave });
    expect(depois.pedidos[0]!.situacao).toBe("publicado");
    expect((await listarPaginasDoSite(db, socio)).find((p) => p.chave === chave)!.situacao).toBe("no_ar");
  });
});

describe("ajustes da revisão (E25.4)", () => {
  it("o gerente não volta para uma versão sem o selo de provisório por cima de uma com selo", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Sem selo."), provisorios: [] });
    await salvarRascunhoDoSite(db, gerente, { chave, base: 2, conteudo: livre("Com selo."), provisorios: ["blocos"] });
    const e = await erroDe(restaurarVersaoDoSite(db, gerente, { chave, base: 3, versao: 2 }));
    expect(e.codigo).toBe("sem_permissao");
    expect((await verPaginaDoSite(db, socio, { chave })).atual.versao).toBe(3);
    // Quem publica pode.
    expect((await restaurarVersaoDoSite(db, socio, { chave, base: 3, versao: 2 })).versao).toBe(4);
  });

  it("prévia vencida: o link não abre mais nada", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Rascunho vencido."), provisorios: [] });
    const token = randomBytes(32).toString("base64url");
    const resumo = createHash("sha256").update(token).digest("hex");
    await sql`INSERT INTO site_previa (token_sha256, versao_id, criada_por, criada_em, expira_em)
      SELECT ${resumo}, v.id, ${gerente.usuarioId}, now() - interval '2 hours', now() - interval '90 minutes'
      FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id WHERE g.chave = ${chave} AND v.numero = 2`.execute(db);
    expect(await comoSite("SELECT * FROM site_ler_previa($1)", [token])).toEqual([]);
    expect(await comoSite("SELECT * FROM site_fotos_da_previa($1)", [token])).toEqual([]);
    // O mesmo rascunho, com um link válido, abre (o vazio acima é só pela validade).
    const valido = await criarPreviaDoSite(db, gerente, { chave, versao: 2 });
    expect(await comoSite("SELECT chave FROM site_ler_previa($1)", [valido.token])).toEqual([{ chave }]);
  });

  it("em produção (ERP_AMBIENTE=producao) versão com selo de provisório não é publicada nem agendada; fora dela, só avisa", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("A confirmar."), provisorios: ["blocos"] });
    const antes = process.env.ERP_AMBIENTE;
    try {
      process.env.ERP_AMBIENTE = "producao";
      const agora = await erroDe(publicarVersaoDoSite(db, socio, { chave, versao: 2 }));
      expect(agora.message).toMatch(/produção não vai texto a confirmar/);
      const agendada = await erroDe(publicarVersaoDoSite(db, socio, { chave, versao: 2, entraEm: new Date(Date.now() + 3600_000).toISOString() }));
      expect(agendada.message).toMatch(/produção não vai texto a confirmar/);
      expect((await conferirVersaoDoSite(db, socio, { chave, versao: 2 })).bloqueios.join(" ")).toMatch(/Partes provisórias/);
      // Confirmado (sem selo): publica.
      await salvarRascunhoDoSite(db, socio, { chave, base: 2, conteudo: livre("Confirmado."), provisorios: [] });
      await publicarVersaoDoSite(db, socio, { chave, versao: 3 });
      process.env.ERP_AMBIENTE = "homologacao";
      const c = await conferirVersaoDoSite(db, socio, { chave, versao: 2 });
      expect(c.bloqueios).toEqual([]);
      expect(c.avisos.join(" ")).toMatch(/provisórias/);
    } finally {
      if (antes === undefined) delete process.env.ERP_AMBIENTE;
      else process.env.ERP_AMBIENTE = antes;
    }
  });

  it("dois cancelamentos ao mesmo tempo: um cancela, o outro recebe a mensagem simples", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Agendada."), provisorios: [] });
    const ag = await publicarVersaoDoSite(db, socio, { chave, versao: 2, entraEm: new Date(Date.now() + 3600_000).toISOString() });
    const r = await Promise.allSettled([cancelarAgendamentoDoSite(db, socio, { publicacao: ag.publicacao }), cancelarAgendamentoDoSite(db, adm, { publicacao: ag.publicacao })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusa = (r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as ErroDeRegra;
    expect(recusa).toBeInstanceOf(ErroDeRegra);
    expect(recusa.message).toMatch(/já foi cancelado/);
  });

  it("duas devoluções ao mesmo tempo: uma devolve, a outra recebe a mensagem simples; pedido publicado não se devolve", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Pedido."), provisorios: [] });
    const { pedido } = await pedirPublicacaoDoSite(db, gerente, { chave, versao: 2 });
    const r = await Promise.allSettled([devolverPedidoDoSite(db, socio, { pedido, motivo: "Falta a foto." }), devolverPedidoDoSite(db, adm, { pedido, motivo: "Falta o texto." })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const recusa = (r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as ErroDeRegra;
    expect(recusa).toBeInstanceOf(ErroDeRegra);
    expect(recusa.message).toMatch(/já foi devolvido/);
    // Pede de novo, o sócio publica, e o pedido publicado não é devolvido.
    const segundo = await pedirPublicacaoDoSite(db, gerente, { chave, versao: 2 });
    await publicarVersaoDoSite(db, socio, { chave, versao: 2 });
    expect((await erroDe(devolverPedidoDoSite(db, socio, { pedido: segundo.pedido, motivo: "Tarde demais." }))).message).toMatch(/já foi publicado/);
  });

  it("a hora digitada vale no fuso da unidade (Juiz de Fora), não no do aparelho", async () => {
    const chave = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Na hora da loja."), provisorios: [] });
    const dia = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const r = await publicarVersaoDoSite(db, socio, { chave, versao: 2, entraEmLocal: `${dia}T18:00` });
    // America/Sao_Paulo é UTC-3 (sem horário de verão): 18h na loja = 21h UTC.
    expect(r.entraEm).toBe(`${dia}T21:00:00.000Z`);
    for (const errada of ["2027-02-30T18:00", "2027-01-10T25:00", "amanhã", "2027-01-10 18:00"])
      expect((await erroDe(publicarVersaoDoSite(db, socio, { chave, versao: 2, entraEmLocal: errada }))).codigo, errada).toBe("dados_invalidos");
  });

  it("tirar do ar: recusa enquanto houver link no ar ou numa versão agendada; publicar não leva link para página que vai sair", async () => {
    const alvo = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave: alvo, base: 1, conteudo: livre("Alvo."), provisorios: [] });
    await publicarVersaoDoSite(db, socio, { chave: alvo, versao: 2 });
    const endereco = (await verPaginaDoSite(db, socio, { chave: alvo })).pagina.endereco!;
    const comLink = await paginaLivre();
    await salvarRascunhoDoSite(db, gerente, { chave: comLink, base: 1, conteudo: livre("Veja.", [{ tipo: "botao", texto: "Ir", link: `${endereco}#topo` }]), provisorios: [] });
    await publicarVersaoDoSite(db, socio, { chave: comLink, versao: 2 });
    const nomeComLink = (await verPaginaDoSite(db, socio, { chave: comLink })).pagina.nome;
    expect((await erroDe(tirarPaginaDoSiteDoAr(db, socio, { chave: alvo }))).message).toContain(`Ainda há links para ${endereco} em: ${nomeComLink}`);
    // Tira o link da versão no ar, mas agenda uma versão com o link de volta: ainda recusa.
    await salvarRascunhoDoSite(db, gerente, { chave: comLink, base: 2, conteudo: livre("Sem link."), provisorios: [] });
    await publicarVersaoDoSite(db, socio, { chave: comLink, versao: 3 });
    await publicarVersaoDoSite(db, socio, { chave: comLink, versao: 2, entraEm: new Date(Date.now() + 3600_000).toISOString() });
    expect((await erroDe(tirarPaginaDoSiteDoAr(db, socio, { chave: alvo }))).message).toContain("(versão agendada)");
    const agendada = (await verPaginaDoSite(db, socio, { chave: comLink })).publicacoes.find((p) => !p.entrou && !p.cancelada)!;
    await cancelarAgendamentoDoSite(db, socio, { publicacao: agendada.id });
    // Sem nenhum link: sai do ar (agendado para daqui a 1 hora).
    await tirarPaginaDoSiteDoAr(db, socio, { chave: alvo, entraEm: new Date(Date.now() + 3600_000).toISOString() });
    // Enquanto a saída está agendada, publicar um link para ela é recusado.
    const c = await conferirVersaoDoSite(db, socio, { chave: comLink, versao: 2 });
    expect(c.bloqueios.join(" ")).toContain(endereco);
  });

  it("as 9 tabelas do painel recusam TRUNCATE", async () => {
    const tabelas = ["site_pagina", "site_foto", "site_versao", "site_versao_foto", "site_publicacao", "site_publicacao_cancelada", "site_pedido_publicacao", "site_pedido_devolvido", "site_previa"];
    for (const t of tabelas)
      await expect(
        db.transaction().execute(async (trx) => {
          await sql.raw(`TRUNCATE ${t} CASCADE`).execute(trx);
          throw new Error(`${t} aceitou TRUNCATE`);
        }),
        t,
      ).rejects.toThrow(/não pode ser alterado/);
  });
});
