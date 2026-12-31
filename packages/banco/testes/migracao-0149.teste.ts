/**
 * Migração 0149 (faxina, item 45: a lista dos pedidos abertos), com o executor de verdade, num banco só deste arquivo: a ida
 * monta a lista com os pedidos que já estavam abertos, sem perder o pedido que nasce nem o que termina enquanto ela roda; a
 * volta tira só o que ela criou; e a segunda ida acerta a lista com o que aconteceu sem ela. Só dados fictícios.
 */
import { beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { nomeDoBancoNaUrl, reverterUltima } from "../src/index";
import { migrar, migrarAteDeTeste } from "../src/migrar";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL: url, q, ida, idaSoDela, volta } = bancoDaMigracao("0149");
/** Depois de `idaSoDela` (só a 0149 aplicada, sem as migrações de depois). */
const voltaSoDela = async () => expect(await reverterUltima(url, calado)).toBe("0149");
type Consulta = (texto: string, valores?: unknown[]) => Promise<{ id: number }[]>;
const daConexao = (texto: string, valores: unknown[] = []) => q<{ id: number }>(texto, valores);
let pessoa = 0;
const abrir = async (consulta: Consulta = daConexao) => (await consulta("INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (1, 'balcao', $1) RETURNING id", [pessoa]))[0]!.id;
const terminar = (id: number, consulta: Consulta = daConexao) => consulta("INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES ($1, 'cancelado', $2)", [id, pessoa]);
const lista = async () => (await q<{ id: number }>("SELECT pedido_id AS id FROM pedido_aberto ORDER BY 1")).map((x) => x.id);
const criados = async () => ({
  tabela: (await q<{ t: string | null }>("SELECT to_regclass('public.pedido_aberto')::text AS t"))[0]!.t,
  funcoes: (await q<{ n: string }>("SELECT proname::text AS n FROM pg_proc WHERE proname IN ('pedido_abriu', 'pedido_terminou', 'pedido_aberto_confere') ORDER BY 1")).map((x) => x.n),
  gatilhos: (await q<{ n: string }>("SELECT tgname::text AS n FROM pg_trigger WHERE tgname IN ('pedido_abriu', 'pedido_terminou', 'pedido_aberto_confere', 'pedido_aberto_sem_truncate') ORDER BY 1")).map((x) => x.n),
});
const SEM = { tabela: null, funcoes: [], gatilhos: [] };

beforeAll(async () => {
  await q("INSERT INTO empresa (id, razao_social, nome_fantasia) OVERRIDING SYSTEM VALUE VALUES (1, 'Empresa Fictícia', 'Fictícia')");
  await q("INSERT INTO unidade (id, empresa_id, nome) OVERRIDING SYSTEM VALUE VALUES (1, 1, 'Loja Fictícia')");
  pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia', 'x') RETURNING id"))[0]!.id;
});

describe("migração 0149", () => {
  it("ida, volta e ida: a lista nasce certa e acerta o que aconteceu sem ela", { timeout: 60_000 }, async () => {
    const [a, b, c] = [await abrir(), await abrir(), await abrir()];
    await terminar(b);
    expect(await criados()).toEqual(SEM);
    await idaSoDela();
    expect(await lista()).toEqual([a, c]);
    const d = await abrir();
    await terminar(a);
    expect(await lista()).toEqual([c, d]);

    await voltaSoDela();
    expect(await criados()).toEqual(SEM);
    // Sem a lista, o pedido continua nascendo e terminando.
    const e = await abrir();
    await terminar(c);
    await idaSoDela();
    expect(await lista()).toEqual([d, e]);
    await voltaSoDela();
  });

  it.each(["nasce", "termina"])("um pedido que %s enquanto a migração roda: ela espera, e a lista sai certa", { timeout: 60_000 }, async (oQue) => {
    let pedidoId = await abrir();
    const outra = new pg.Client({ connectionString: url });
    await outra.connect();
    const naOutra: Consulta = async (texto, valores = []) => (await outra.query<{ id: number }>(texto, valores)).rows;
    try {
      await outra.query("BEGIN");
      if (oQue === "nasce") pedidoId = await abrir(naOutra);
      else await terminar(pedidoId, naOutra);
      let acabou = false;
      const migrando = ida().finally(() => (acabou = true));
      // A migração fica parada numa trava, esperando a transação do outro acabar.
      const esperando = async () => (await q("SELECT 1 FROM pg_locks WHERE relation IN ('pedido'::regclass, 'pedido_fim'::regclass) AND mode = 'ShareRowExclusiveLock' AND NOT granted")).length > 0;
      for (let i = 0; i < 200 && !(await esperando()); i++) await new Promise((ok) => setTimeout(ok, 25));
      expect([await esperando(), acabou]).toEqual([true, false]);
      await outra.query("COMMIT");
      await migrando;
      expect((await lista()).includes(pedidoId)).toBe(oQue === "nasce");
      expect((await q("SELECT id FROM pedido p WHERE NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) ORDER BY 1")).map((x) => x.id)).toEqual(await lista());
    } finally {
      await outra.end();
    }
    await volta();
  });

  it("com uma transação parada na frente, desiste em 5 segundos e volta inteira; depois dela, entra", { timeout: 60_000 }, async () => {
    const outra = new pg.Client({ connectionString: url });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      const parado = await abrir(async (texto, valores = []) => (await outra.query<{ id: number }>(texto, valores)).rows);
      await expect(ida()).rejects.toThrow(/0149.*lock timeout/);
      expect(await criados()).toEqual(SEM);
      // A venda parada continua valendo, e uma nova entra sem esperar.
      await outra.query("COMMIT");
      const nova = await abrir();
      await ida();
      expect(await lista()).toEqual(expect.arrayContaining([parado, nova]));
      // O limite é só da migração: a conexão que migrou volta ao normal (SET LOCAL), e a volta também o tem. As de depois não
      // estão no banco (cada uma tem o seu teste): a venda parada fica na frente da volta da própria 0149.
      await outra.query("BEGIN");
      await abrir(async (texto, valores = []) => (await outra.query<{ id: number }>(texto, valores)).rows);
      // A volta é a da 0149 (a última aplicada: as de depois não estão no banco), e é ela que desiste pela trava. O executor da volta não
      // põe a versão na mensagem (o da ida põe): a versão é conferida pela lista das aplicadas, antes e depois.
      const ultima = async () => (await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada"))[0]!.v;
      expect(await ultima()).toBe("0149");
      await expect(reverterUltima(url, calado)).rejects.toThrow(/lock timeout/);
      expect(await ultima()).toBe("0149");
      expect((await criados()).tabela).toBe("pedido_aberto");
      await outra.query("ROLLBACK");
    } finally {
      await outra.end();
    }
    await voltaSoDela();
    expect(await criados()).toEqual(SEM);
  });

  it("com um dono que não é superusuário, como no servidor (erp_dono): sobe, os gatilhos trabalham para a gestão, e desce", { timeout: 60_000 }, async () => {
    const nome = nomeDoBancoNaUrl(url).replace(/_teste$/, "_dono_teste");
    const dono = `${nome}_papel`;
    const trocar = (banco: string, papel?: string) => {
      const u = new URL(url);
      u.pathname = `/${banco}`;
      if (papel) u.searchParams.set("options", `-c role=${papel}`);
      return u.href;
    };
    const com = async <T>(endereco: string, fn: (x: pg.Client) => Promise<T>) => {
      const x = new pg.Client({ connectionString: endereco });
      await x.connect();
      try {
        return await fn(x);
      } finally {
        await x.end();
      }
    };
    const limpar = () =>
      com(trocar("postgres"), async (x) => {
        await x.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
        await x.query(`DROP ROLE IF EXISTS "${dono}"`);
      });
    await limpar();
    try {
      await com(trocar("postgres"), async (x) => {
        await x.query(`CREATE ROLE "${dono}" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
        await x.query(`CREATE DATABASE "${nome}" OWNER "${dono}"`);
      });
      const comoDono = trocar(nome, dono);
      // Aqui todas (como no servidor): as permissões da implantação (PERMISSOES_DAS_TABELAS) citam tabelas das de depois.
      await migrar(comoDono, calado);
      await com(comoDono, async (x) => {
        expect((await x.query("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")).rows).toEqual([{ rolsuper: false }]);
        expect((await x.query("SELECT DISTINCT proowner::regrole::text AS d, prosecdef AS s FROM pg_proc WHERE proname IN ('pedido_abriu', 'pedido_terminou')")).rows).toEqual([{ d: dono, s: true }]);
        await x.query("INSERT INTO empresa (id, razao_social, nome_fantasia) OVERRIDING SYSTEM VALUE VALUES (1, 'Empresa Fictícia', 'Fictícia')");
        await x.query("INSERT INTO unidade (id, empresa_id, nome) OVERRIDING SYSTEM VALUE VALUES (1, 1, 'Loja Fictícia')");
        await x.query("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia', 'x')");
      });
      await com(trocar(nome), (x) => x.query(PERMISSOES_DAS_TABELAS));
      await com(trocar(nome, "erp_app"), async (x) => {
        const dela = async () => (await x.query<{ id: number }>("SELECT pedido_id AS id FROM pedido_aberto")).rows.map((l) => l.id);
        const autor = "(SELECT id FROM usuario WHERE login = 'pessoa.ficticia')";
        const id = (await x.query<{ id: number }>(`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (1, 'balcao', ${autor}) RETURNING id`)).rows[0]!.id;
        expect(await dela()).toEqual([id]);
        await expect(x.query("INSERT INTO pedido_aberto (pedido_id) VALUES ($1)", [id])).rejects.toThrow(/só muda quando o pedido nasce ou termina/);
        await x.query(`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES ($1, 'cancelado', ${autor})`, [id]);
        expect(await dela()).toEqual([]);
      });
      for (let v = ""; v !== "0149"; ) {
        v = (await reverterUltima(comoDono, calado))!;
        expect(v >= "0149").toBe(true);
      }
      expect((await com(comoDono, (x) => x.query("SELECT to_regclass('public.pedido_aberto') AS t"))).rows).toEqual([{ t: null }]);
      // A ida de novo, só a 0149 (as de depois já foram conferidas acima).
      expect(await migrarAteDeTeste(comoDono, "0149", calado)).toEqual(["0149"]);
    } finally {
      await limpar();
    }
  });
});
