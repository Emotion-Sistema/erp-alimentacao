/**
 * "Definir nova senha" de outra pessoa (decisão 0011, seção 2; responsável, 19/12/2026: "Programador pode conseguir
 * excluir qualquer um, inclusive em casos de perda de celular ou senha"; migração 0089). Pela API, chamando as mesmas
 * funções que o Next usa, contra o PostgreSQL de teste:
 * - o programador e o sócio investidor fora da quarentena definem a senha nova de qualquer pessoa da unidade (inclusive de
 *   um sócio investidor, e do último: H1 só vale para desligar e tirar o cargo); a senha provisória volta uma vez só, na
 *   resposta, e não vai para a auditoria nem para o aviso;
 * - a pessoa perde as sessões abertas, o bloqueio por senhas erradas sai e o login com a provisória não abre sessão: pede a
 *   senha nova (409 `trocar_senha`), que precisa ter o tamanho mínimo e ser diferente da provisória; criada, entra;
 * - a provisória não autoriza nada no aparelho de outra pessoa (a liberação do caixa);
 * - aviso urgente aos sócios investidores e à pessoa; auditoria de cada passo;
 * - os outros cargos recebem 403 (nada muda, recusa na auditoria); ninguém define a própria; o sócio investidor em
 *   quarentena também não (com aviso da recusa); desligado e de outra unidade, não;
 * - dentro da trava única (H4): quem perde o cargo enquanto o pedido espera não age (H3).
 */
import { randomUUID } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { CARGOS, conferirLoginESenha, cpfFicticio, ErroDeRegra, gerarSenhaProvisoria, semear, SENHA_DE_TESTE } from "@erp/dominio";
import * as r from "../src/servidor/rotas";

const BASE = "http://gestao.teste";
const TIPO_DO_AVISO = "usuarios.socio_investidor";
const SENHA_DO_CADASTRO = "uma-senha-longa-nova-senha";
let db: Banco;
let unidadeId: number;
const s = randomUUID().slice(0, 6);
let n = 0;

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

/** Entra pela API (com o segundo fator, para quem exige). */
async function entrarComo(login: string, senha = SENHA_DE_TESTE): Promise<{ cookie: string; id: number }> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator === "pendente") {
    await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
    const { segredo } = (await (await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}))).json()) as { segredo: string };
    const ok = await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo: TOTP.generate({ secret: new TOTP({ secret: segredo }).secret }) }));
    expect(ok.status).toBe(200);
  }
  return { cookie, id: corpo.id };
}

let dono: { cookie: string; id: number };
let prog: { cookie: string; id: number };

/** Uma pessoa nova com estes cargos (criada e completada pelo sócio investidor da semente). */
async function pessoaCom(...cargos: string[]) {
  const login = `senha.${s}.${++n}`;
  const resp = await r.novoUsuario(req("/api/usuarios", "POST", dono.cookie, { nome: `Pessoa Senha ${s} ${n}`, login, senha: SENHA_DO_CADASTRO, cargo: cargos[0], unidadeId, cpf: cpfFicticio() }));
  expect(resp.status).toBe(201);
  const { id } = (await resp.json()) as { id: number };
  for (const c of cargos.slice(1)) expect((await r.darCargoAoUsuario(req(`/api/usuarios/${id}/cargos`, "POST", dono.cookie, { cargo: c }), { id: String(id) })).status, c).toBe(200);
  return { id, login };
}
const novaSenha = (cookie: string, id: number) => r.definirNovaSenhaDoUsuario(req(`/api/usuarios/${id}/nova-senha`, "POST", cookie, {}), { id: String(id) });
const entrar = (login: string, senha: string, extra: Record<string, unknown> = {}) => r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha, ...extra }));
const sessaoVale = async (cookie: string) => (await r.quemSouEu(req("/api/eu", "GET", cookie))).status === 200;
async function linha(id: number) {
  return db.selectFrom("usuario").select(["senha_hash", "senha_provisoria", "senha_erros", "senha_bloqueada_ate", "totp_segredo"]).where("id", "=", id).executeTakeFirstOrThrow();
}
async function ultimoId(tabela: "auditoria" | "aviso") {
  return (await sql<{ max: string | null }>`SELECT max(id)::text AS max FROM ${sql.table(tabela)}`.execute(db)).rows[0]!.max ?? "0";
}
async function auditoriaDesde(desde: string, acao: string) {
  const l = await db.selectFrom("auditoria").select(["usuario_id", "alvo_id", "resultado", "detalhes"]).where("id", ">", desde).where("acao", "=", acao).orderBy("id").execute();
  return l.map((x) => ({ quem: x.usuario_id, alvo: x.alvo_id === null ? null : String(x.alvo_id), resultado: x.resultado, ...((x.detalhes as { motivo?: string; [k: string]: unknown } | null) ?? {}) }));
}
type Aviso = { para: number; texto: string; prioridade: string; operacao: string; recusada: boolean; autorId: number; alvoId: number };
async function avisosDesde(desde: string): Promise<Aviso[]> {
  const l = await sql<{ para_usuario_id: number; texto: string; prioridade: string; dados: Omit<Aviso, "para" | "texto" | "prioridade"> }>`
    SELECT para_usuario_id, texto, prioridade, dados FROM aviso WHERE id > ${desde}::bigint AND tipo = ${TIPO_DO_AVISO} ORDER BY id`.execute(db);
  return l.rows.map((x) => ({ para: x.para_usuario_id, texto: x.texto, prioridade: x.prioridade, ...x.dados }));
}
/** Os sócios investidores ativos agora (os destinatários do aviso, além da pessoa). */
async function sociosAtivos(): Promise<number[]> {
  return (
    await sql<{ id: number }>`SELECT DISTINCT u.id FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
      WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL ORDER BY u.id`.execute(db)
  ).rows.map((x) => x.id);
}

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  r.usarBanco(() => db);
  ({ unidadeId } = await semear(db));
  dono = await entrarComo("dono");
  prog = await entrarComo("programador");
});
afterAll(() => db.destroy());

describe("Definir nova senha (decisão 0011, 19/12/2026)", () => {
  it("a senha provisória: 12 sorteados, sem letra que confunde, em três grupos de 4", () => {
    const vistas = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = gerarSenhaProvisoria();
      expect(p).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
      vistas.add(p);
    }
    expect(vistas.size).toBe(200);
  });

  it("o programador define a senha nova de um caixa: provisória uma vez, sessões encerradas, bloqueio sai, auditoria sem a senha, aviso urgente aos sócios investidores e à pessoa", async () => {
    const c = await pessoaCom("caixa");
    const ec = await entrarComo(c.login, SENHA_DO_CADASTRO);
    await db.updateTable("usuario").set({ senha_erros: 3, senha_bloqueada_ate: new Date(Date.now() + 10 * 60_000) }).where("id", "=", c.id).execute();
    const antes = await linha(c.id);
    const desde = await ultimoId("auditoria");
    const desdeAviso = await ultimoId("aviso");
    const resp = await novaSenha(prog.cookie, c.id);
    expect(resp.status).toBe(200);
    expect(resp.headers.get("cache-control")).toBe("no-store");
    const { senhaProvisoria } = (await resp.json()) as { senhaProvisoria: string };
    expect(senhaProvisoria).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    const depois = await linha(c.id);
    expect(depois.senha_hash).not.toBe(antes.senha_hash);
    expect(depois.senha_hash).not.toContain(senhaProvisoria);
    expect({ provisoria: depois.senha_provisoria, erros: depois.senha_erros, bloqueio: depois.senha_bloqueada_ate }).toEqual({ provisoria: true, erros: 0, bloqueio: null });
    expect(await sessaoVale(ec.cookie)).toBe(false);
    const aud = await auditoriaDesde(desde, "usuarios.nova_senha");
    expect(aud).toEqual([{ quem: prog.id, alvo: String(c.id), resultado: "permitido", operacao: "definir_senha", sessoesEncerradas: 1 }]);
    expect(JSON.stringify(await sql`SELECT * FROM auditoria WHERE id > ${desde}::bigint`.execute(db))).not.toContain(senhaProvisoria);
    // Aviso urgente: a cada sócio investidor ativo e à pessoa, com quem fez; nunca a senha.
    const avisos = await avisosDesde(desdeAviso);
    expect([...new Set(avisos.map((a) => a.para))].sort((a, b) => a - b)).toEqual([...(await sociosAtivos()), c.id].sort((a, b) => a - b));
    for (const a of avisos) {
      expect([a.operacao, a.recusada, a.autorId, a.alvoId, a.prioridade]).toEqual(["definir_senha", false, prog.id, c.id, "urgente"]);
      expect(a.texto).toContain("definiu uma senha provisória nova para ");
      expect(a.texto).toContain("(usuário programador, cargo Programador)");
      expect(a.texto).not.toContain(senhaProvisoria);
    }
    // A senha de antes não entra mais.
    expect((await entrar(c.login, SENHA_DO_CADASTRO)).status).toBe(401);
  });

  it("o login com a provisória não abre sessão: pede a senha nova (mínimo, diferente da provisória); criada, entra; a provisória deixa de valer", async () => {
    const c = await pessoaCom("caixa");
    const { senhaProvisoria } = (await (await novaSenha(prog.cookie, c.id)).json()) as { senhaProvisoria: string };
    const desde = await ultimoId("auditoria");
    const sessoesAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM sessao WHERE usuario_id = ${c.id}`.execute(db)).rows[0]!.n;

    // Só a provisória: 409, sem cookie de sessão, a tela pede a senha nova.
    const t = await entrar(c.login, senhaProvisoria);
    expect(t.status).toBe(409);
    expect(t.headers.get("set-cookie")).toBeNull();
    expect(await t.json()).toMatchObject({ erro: "trocar_senha", dados: { trocarSenha: true } });
    // Pela matrícula também.
    const matricula = (await db.selectFrom("usuario").select("matricula").where("id", "=", c.id).executeTakeFirstOrThrow()).matricula;
    expect((await entrar(String(matricula), senhaProvisoria)).status).toBe(409);
    // Senha nova curta ou igual à provisória: 400, nada muda.
    expect((await entrar(c.login, senhaProvisoria, { novaSenha: "curta" })).status).toBe(400);
    expect((await entrar(c.login, senhaProvisoria, { novaSenha: senhaProvisoria })).status).toBe(400);
    // Senha nova com a provisória errada: 401 (conta como erro de senha), nada muda.
    expect((await entrar(c.login, "nao-e-a-provisoria", { novaSenha: "minha-senha-nova-de-verdade" })).status).toBe(401);
    expect((await linha(c.id)).senha_provisoria).toBe(true);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM sessao WHERE usuario_id = ${c.id}`.execute(db)).rows[0]!.n).toBe(sessoesAntes);

    // Com a provisória certa e a senha nova: entra, a marca desliga.
    const ok = await entrar(c.login, senhaProvisoria, { novaSenha: "minha-senha-nova-de-verdade" });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain("erp_sessao=");
    expect((await linha(c.id)).senha_provisoria).toBe(false);
    expect((await entrar(c.login, senhaProvisoria)).status).toBe(401);
    expect((await entrar(c.login, "minha-senha-nova-de-verdade")).status).toBe(200);
    // Auditoria: as recusas por "trocar_senha", a troca (sem senha nenhuma) e as entradas.
    const entradas = await auditoriaDesde(desde, "sessao.entrar");
    expect(entradas.filter((a) => a.resultado === "recusado").map((a) => a.motivo)).toEqual(["trocar_senha", "trocar_senha"]);
    // As duas senhas novas recusadas (curta e igual à provisória) também ficam, com o motivo (RC-17; revisão do PR 366).
    expect(await auditoriaDesde(desde, "sessao.trocar_senha")).toEqual([
      { quem: c.id, alvo: null, resultado: "recusado", via: "usuario", motivo: "senha_nova_invalida" },
      { quem: c.id, alvo: null, resultado: "recusado", via: "usuario", motivo: "senha_nova_igual_a_provisoria" },
      { quem: c.id, alvo: null, resultado: "permitido", via: "usuario" },
    ]);
    expect(JSON.stringify(await sql`SELECT * FROM auditoria WHERE id > ${desde}::bigint`.execute(db))).not.toMatch(new RegExp(`${senhaProvisoria}|minha-senha-nova`));
  });

  it("quem tem segundo fator cria a senha e depois confirma o segundo fator, como sempre", async () => {
    const a = await pessoaCom("administrador");
    await entrarComo(a.login, SENHA_DO_CADASTRO);
    const { senhaProvisoria } = (await (await novaSenha(prog.cookie, a.id)).json()) as { senhaProvisoria: string };
    // O segundo fator não muda com a senha nova (celular perdido é o "zerar segundo fator", à parte).
    expect((await linha(a.id)).totp_segredo).not.toBeNull();
    const ok = await entrar(a.login, senhaProvisoria, { novaSenha: "outra-senha-nova-adm" });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { segundoFator: string }).segundoFator).toBe("pendente");
  });

  it("defini outra provisória no meio: a de antes não troca a senha (401)", async () => {
    const c = await pessoaCom("atendente");
    const p1 = ((await (await novaSenha(prog.cookie, c.id)).json()) as { senhaProvisoria: string }).senhaProvisoria;
    const p2 = ((await (await novaSenha(dono.cookie, c.id)).json()) as { senhaProvisoria: string }).senhaProvisoria;
    expect(p1).not.toBe(p2);
    expect((await entrar(c.login, p1, { novaSenha: "senha-nova-depois-de-p1" })).status).toBe(401);
    expect((await entrar(c.login, p2, { novaSenha: "senha-nova-depois-de-p2" })).status).toBe(200);
  });

  it("a provisória não autoriza nada no aparelho de outra pessoa (a liberação do caixa): recusa e auditoria", async () => {
    const sup = await pessoaCom("supervisor");
    const { senhaProvisoria } = (await (await novaSenha(prog.cookie, sup.id)).json()) as { senhaProvisoria: string };
    const desde = await ultimoId("auditoria");
    const tentativa = conferirLoginESenha(db, { login: sup.login, senha: senhaProvisoria }, { ip: null }, "caixa.autorizar", { pedidoPor: dono.id });
    await expect(tentativa).rejects.toBeInstanceOf(ErroDeRegra);
    await expect(conferirLoginESenha(db, { login: sup.login, senha: senhaProvisoria }, { ip: null }, "caixa.autorizar")).rejects.toMatchObject({ codigo: "sem_permissao" });
    expect((await auditoriaDesde(desde, "caixa.autorizar")).map((a) => [a.quem, a.resultado, a.motivo])).toEqual([
      [sup.id, "recusado", "senha_provisoria"],
      [sup.id, "recusado", "senha_provisoria"],
    ]);
  });

  it("o programador define a senha de um sócio investidor, também do ÚLTIMO (H1 vale só para desligar e tirar o cargo), com aviso a ele", async () => {
    const x = await pessoaCom("dono");
    const outros = (await sociosAtivos()).filter((id) => id !== x.id);
    try {
      await db.updateTable("usuario").set({ ativo: false, desligado_em: new Date() }).where("id", "in", outros).execute();
      const desdeAviso = await ultimoId("aviso");
      expect((await novaSenha(prog.cookie, x.id)).status).toBe(200);
      expect((await linha(x.id)).senha_provisoria).toBe(true);
      const avisos = await avisosDesde(desdeAviso);
      expect(avisos.map((a) => [a.para, a.operacao, a.autorId])).toEqual([[x.id, "definir_senha", prog.id]]);
    } finally {
      await db.updateTable("usuario").set({ ativo: true, desligado_em: null }).where("id", "in", outros).execute();
    }
  });

  it("o sócio investidor fora da quarentena define; o que está na quarentena não (403, com aviso da recusa); passadas as 24 h, define", async () => {
    const c = await pessoaCom("atendente");
    expect((await novaSenha(dono.cookie, c.id)).status).toBe(200);
    const f = await pessoaCom("dono");
    const ef = await entrarComo(f.login, SENHA_DO_CADASTRO);
    const desde = await ultimoId("auditoria");
    const desdeAviso = await ultimoId("aviso");
    const antes = await linha(c.id);
    const t = await novaSenha(ef.cookie, c.id);
    expect(t.status).toBe(403);
    expect(((await t.json()) as { mensagem: string }).mensagem).toContain("há menos de 24 horas");
    expect((await linha(c.id)).senha_hash).toBe(antes.senha_hash);
    expect(await auditoriaDesde(desde, "usuarios.nova_senha")).toEqual([
      { quem: f.id, alvo: String(c.id), resultado: "recusado", operacao: "definir_senha", motivo: "socio_investidor_em_quarentena" },
    ]);
    const avisos = await avisosDesde(desdeAviso);
    expect(avisos.some((a) => a.para === dono.id && a.operacao === "definir_senha" && a.recusada && a.autorId === f.id)).toBe(true);
    expect(avisos.find((a) => a.recusada)!.texto).toContain("tentou definir uma senha nova para ");
    await sql`UPDATE usuario_perfil SET criado_em = now() - interval '25 hours' WHERE usuario_id = ${f.id} AND perfil_codigo = 'dono'`.execute(db);
    expect((await novaSenha(ef.cookie, c.id)).status).toBe(200);
  });

  it("os outros cargos recebem 403, nada muda e a recusa fica na auditoria", async () => {
    const alvo = await pessoaCom("caixa");
    const antes = await linha(alvo.id);
    for (const cargo of CARGOS.filter((c) => c !== "dono" && c !== "programador")) {
      const quem = await entrarComo(cargo.replace("_", "."));
      const desde = await ultimoId("auditoria");
      const t = await novaSenha(quem.cookie, alvo.id);
      expect(t.status, cargo).toBe(403);
      expect((await auditoriaDesde(desde, "usuarios.nova_senha")).map((a) => [a.quem, a.resultado]), cargo).toEqual([[quem.id, "recusado"]]);
    }
    expect(await linha(alvo.id)).toEqual(antes);
  });

  it("ninguém define a própria; desligado e de outra unidade, não; sem nada mudar", async () => {
    const desde = await ultimoId("auditoria");
    expect((await novaSenha(prog.cookie, prog.id)).status).toBe(403);
    expect((await novaSenha(dono.cookie, dono.id)).status).toBe(403);
    expect((await auditoriaDesde(desde, "usuarios.nova_senha")).map((a) => [a.quem, a.motivo])).toEqual([
      [prog.id, "proprio_usuario"],
      [dono.id, "proprio_usuario"],
    ]);
    const d = await pessoaCom("caixa");
    expect((await r.desligar(req(`/api/usuarios/${d.id}/desligar`, "POST", dono.cookie, {}), { id: String(d.id) })).status).toBe(200);
    const antesD = await linha(d.id);
    const desdeD = await ultimoId("auditoria");
    expect((await novaSenha(prog.cookie, d.id)).status).toBe(409);
    // A recusa da desligada fica na auditoria (RC-17; revisão do PR 366).
    expect(await auditoriaDesde(desdeD, "usuarios.nova_senha")).toEqual([{ quem: prog.id, alvo: String(d.id), resultado: "recusado", operacao: "definir_senha", motivo: "desligado" }]);
    expect(await linha(d.id)).toEqual(antesD);
    // Outra unidade (direto no banco: ninguém daqui cria gente lá).
    const empresa = await db.selectFrom("unidade").select("empresa_id").where("id", "=", unidadeId).executeTakeFirstOrThrow();
    const filial = (await db.insertInto("unidade").values({ empresa_id: empresa.empresa_id, nome: `Filial senha ${s}` }).returning("id").executeTakeFirstOrThrow()).id;
    const w = (await db.insertInto("usuario").values({ nome: `Caixa da filial ${s}`, login: `filial.senha.${s}`, senha_hash: "x" }).returning("id").executeTakeFirstOrThrow()).id;
    await db.insertInto("usuario_perfil").values({ usuario_id: w, perfil_codigo: "caixa", unidade_id: filial }).execute();
    expect((await novaSenha(prog.cookie, w)).status).toBe(403);
    expect((await linha(w)).senha_hash).toBe("x");
    expect((await novaSenha(prog.cookie, 999_999)).status).toBe(404);
  });

  it("a readmissão apaga a marca da provisória: quem volta entra com a senha que a gestão digitou", async () => {
    const login = `senha.volta.${s}`;
    const cpf = cpfFicticio();
    const criada = await r.novoUsuario(req("/api/usuarios", "POST", dono.cookie, { nome: `Pessoa Volta ${s}`, login, senha: SENHA_DO_CADASTRO, cargo: "caixa", unidadeId, cpf }));
    const { id } = (await criada.json()) as { id: number };
    expect((await novaSenha(prog.cookie, id)).status).toBe(200);
    expect((await r.desligar(req(`/api/usuarios/${id}/desligar`, "POST", dono.cookie, {}), { id: String(id) })).status).toBe(200);
    const volta = await r.novoUsuario(req("/api/usuarios", "POST", dono.cookie, { nome: `Pessoa Volta ${s}`, login: `${login}.2`, senha: "senha-da-volta-digitada", cargo: "caixa", unidadeId, cpf, readmitir: true }));
    expect(volta.status).toBe(201);
    expect((await linha(id)).senha_provisoria).toBe(false);
    expect((await entrar(`${login}.2`, "senha-da-volta-digitada")).status).toBe(200);
  });

  it("H3 e H4: o programador que perde o cargo enquanto o pedido espera a trava única não define (403, nada muda)", async () => {
    const p = await pessoaCom("programador");
    const ep = await entrarComo(p.login, SENHA_DO_CADASTRO);
    const c = await pessoaCom("caixa");
    const antes = await linha(c.id);
    const desde = await ultimoId("auditoria");
    const resposta = await db.connection().execute(async (conexao) => {
      await sql`SELECT pg_advisory_lock(hashtext('usuarios:mudancas_de_cargo'))`.execute(conexao);
      let pedido: Promise<Response> | undefined;
      try {
        pedido = novaSenha(ep.cookie, c.id);
        for (let i = 0; ; i++) {
          const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`.execute(conexao)).rows[0]!.n;
          if (esperando >= 1) break;
          if (i > 200) throw new Error("o pedido devia estar esperando a trava das mudanças de cargo");
          await new Promise((ok) => setTimeout(ok, 25));
        }
        // Enquanto espera, o cargo de programador sai (direto no banco: a trava está com o teste).
        await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${dono.id} WHERE usuario_id = ${p.id} AND perfil_codigo = 'programador'`.execute(db);
      } finally {
        await sql`SELECT pg_advisory_unlock(hashtext('usuarios:mudancas_de_cargo'))`.execute(conexao);
      }
      return pedido;
    });
    expect(resposta!.status).toBe(403);
    expect(await linha(c.id)).toEqual(antes);
    expect(await auditoriaDesde(desde, "usuarios.nova_senha")).toEqual([{ quem: p.id, alvo: String(c.id), resultado: "recusado", operacao: "definir_senha", motivo: "quem_age_saiu" }]);
  });

  it("revisão do PR 366: login no mesmo instante de \"Definir nova senha\": a sessão não nasce (401, recusa na auditoria)", async () => {
    const c = await pessoaCom("caixa");
    const desde = await ultimoId("auditoria");
    const [def, login] = await comAPessoaTravada(c.id, [() => novaSenha(prog.cookie, c.id), () => entrar(c.login, SENHA_DO_CADASTRO)]);
    expect(def!.status).toBe(200);
    expect(login!.status).toBe(401);
    expect(login!.headers.get("set-cookie")).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM sessao WHERE usuario_id = ${c.id} AND revogada_em IS NULL`.execute(db)).rows[0]!.n).toBe(0);
    expect((await auditoriaDesde(desde, "sessao.entrar")).map((a) => [a.quem, a.resultado, a.motivo])).toEqual([[c.id, "recusado", "senha_mudou"]]);
  });

  it("revisão do PR 366: a sessão só nasce com a pessoa travada, e confere de novo a senha depois da trava (a senha mudou enquanto esperava: 401)", async () => {
    const c = await pessoaCom("caixa");
    // FOR KEY SHARE: a conferência da senha (que só muda a contagem de erros) passa; a abertura da sessão (FOR UPDATE)
    // espera. Enquanto ela espera, a senha muda (como "Definir nova senha"); solta, e a sessão não pode nascer.
    const [login] = await comAPessoaTravada(
      c.id,
      [() => entrar(c.login, SENHA_DO_CADASTRO)],
      (conexao) => sql`UPDATE usuario SET senha_hash = ${"hash-de-uma-provisoria"}, senha_provisoria = true WHERE id = ${c.id}`.execute(conexao).then(() => undefined),
      "FOR KEY SHARE",
    );
    expect(login!.status).toBe(401);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM sessao WHERE usuario_id = ${c.id}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("revisão do PR 366: a sessão de quem está com a senha provisória não vale (nem a que já estava aberta)", async () => {
    const c = await pessoaCom("caixa");
    const ec = await entrarComo(c.login, SENHA_DO_CADASTRO);
    expect(await sessaoVale(ec.cookie)).toBe(true);
    await db.updateTable("usuario").set({ senha_provisoria: true }).where("id", "=", c.id).execute();
    expect(await sessaoVale(ec.cookie)).toBe(false);
  });

  it("revisão do PR 366: a provisória que muda no meio da troca: 401 e a recusa na auditoria com o motivo", async () => {
    const c = await pessoaCom("caixa");
    const { senhaProvisoria } = (await (await novaSenha(prog.cookie, c.id)).json()) as { senhaProvisoria: string };
    const desde = await ultimoId("auditoria");
    const [login] = await comAPessoaTravada(
      c.id,
      [() => entrar(c.login, senhaProvisoria, { novaSenha: "senha-nova-que-nao-entra" })],
      (conexao) => sql`UPDATE usuario SET senha_hash = ${"hash-de-outra-provisoria"} WHERE id = ${c.id}`.execute(conexao).then(() => undefined),
    );
    expect(login!.status).toBe(401);
    expect((await linha(c.id)).senha_provisoria).toBe(true);
    expect(await auditoriaDesde(desde, "sessao.trocar_senha")).toEqual([{ quem: c.id, alvo: null, resultado: "recusado", via: "usuario", motivo: "provisoria_mudou" }]);
  });
});

/**
 * A linha da pessoa fica travada por uma conexão do teste (como um pedido que chegou antes); os pedidos chegam um depois do
 * outro e ficam esperando por ela; `noMeio` roda com a trava ainda presa (na mesma conexão); solta, e os pedidos seguem
 * na ordem de chegada.
 */
async function comAPessoaTravada(
  id: number,
  pedidos: (() => Promise<Response>)[],
  noMeio?: (conexao: Banco) => Promise<void>,
  modo: "FOR UPDATE" | "FOR KEY SHARE" = "FOR UPDATE",
): Promise<(Response | undefined)[]> {
  return db.connection().execute(async (conexao) => {
    await sql`BEGIN`.execute(conexao);
    const feitos: Promise<Response>[] = [];
    try {
      await sql`SELECT id FROM usuario WHERE id = ${id} ${sql.raw(modo)}`.execute(conexao);
      // Só as esperas por ESTA trava (revisão do PR 366): a linha da tabela usuario neste banco, ou a transação do teste
      // que a segura. Outros bancos (outros testes ao lado) e outras tabelas não contam.
      const xid = (await sql<{ x: string }>`SELECT pg_current_xact_id()::text AS x`.execute(conexao)).rows[0]!.x;
      for (const [i, pedido] of pedidos.entries()) {
        feitos.push(pedido());
        for (let k = 0; ; k++) {
          const n = (
            await sql<{ n: number }>`
              SELECT count(DISTINCT l.pid)::int AS n FROM pg_locks l
              WHERE NOT l.granted AND (
                (l.locktype = 'tuple' AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
                  AND l.relation = 'usuario'::regclass)
                OR (l.locktype = 'transactionid' AND l.transactionid::text = ${xid}))`.execute(db)
          ).rows[0]!.n;
          if (n >= i + 1) break;
          if (k > 400) throw new Error(`o pedido ${i + 1} devia estar esperando a pessoa travada`);
          await new Promise((ok) => setTimeout(ok, 25));
        }
      }
      if (noMeio) await noMeio(conexao);
    } finally {
      await sql`COMMIT`.execute(conexao);
    }
    return Promise.all(feitos);
  });
}

