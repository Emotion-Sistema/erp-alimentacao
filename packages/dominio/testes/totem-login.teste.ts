/**
 * O login do papel do totem (`erp_totem`, decisão 0066) no desenvolvimento e nos testes: `ligarPapelDoSite`, como o da loja
 * (o `pnpm dev`, pelo `papel-do-totem`, e os testes de tela da gestão usam). Com a senha local, entra como `erp_totem`, com
 * as MESMAS permissões da implantação (permissoesDoTotem): pareia pelo domínio (as funções do aparelho) e não lê nem grava
 * tabela nenhuma. Senha errada não entra. Na homologação quem liga o login é o papeis.ts, com a senha do servidor
 * (ERP_SENHA_TOTEM; o ensaio-local.sh confere lá). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, ligarPapelDoSite, senhaLocalDoTotem, sql, type Banco } from "@erp/banco";
import { cadastrarTotem, parearTotem, type Ator } from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados, zerarJanelaDoTotem } from "./apoio";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const negado = /permission denied|permissão negada/;
const s = randomUUID().slice(0, 6);

let db: Banco;
let totem: Banco;
let urlDoTotem: string;
let socio: Ator;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // O sócio investidor: o teste dos totens usa o sócio gerente e o administrador, e o limite de códigos por hora é por pessoa.
  socio = await atorDoCargo(db, "dono");
  urlDoTotem = await ligarPapelDoSite(URL_TESTE, senhaLocalDoTotem(), "erp_totem");
  totem = criarBanco(urlDoTotem, 2);
});
afterAll(async () => {
  await totem?.destroy();
  await db?.destroy();
});
beforeEach(async () => {
  await zerarJanelaDoTotem(db);
});

describe("o login do papel do totem (erp_totem) no desenvolvimento e nos testes", () => {
  it("entra com a senha local como erp_totem (login próprio, sem SET ROLE) e ligar de novo não muda nada", async () => {
    const u = new URL(urlDoTotem);
    expect(u.username).toBe("erp_totem");
    expect(u.password).toBe(senhaLocalDoTotem());
    const quem = (await sql<{ u: string; sessao: string }>`SELECT current_user AS u, session_user AS sessao`.execute(totem)).rows[0]!;
    expect(quem).toEqual({ u: "erp_totem", sessao: "erp_totem" });
    expect(await ligarPapelDoSite(URL_TESTE, senhaLocalDoTotem(), "erp_totem")).toBe(urlDoTotem);
  });

  it("senha errada não entra", async () => {
    const u = new URL(urlDoTotem);
    u.password = "senha-errada-do-teste-do-totem";
    const errado = criarBanco(u.href, 1);
    try {
      await expect(sql`SELECT 1`.execute(errado)).rejects.toThrow(/password authentication failed|autenticação/);
    } finally {
      await errado.destroy();
    }
  });

  it("pareia pelo domínio com o login dele (as funções do aparelho)", async () => {
    const g = await cadastrarTotem(db, socio, { nome: `Totem login ${s}` });
    // IP fictício (documentação, RFC 5737).
    const p = await parearTotem(totem, { codigo: g.codigo }, { ip: "198.51.100.91" });
    expect(p.totem).toMatchObject({ id: g.totemId, nome: `Totem login ${s}` });
  });

  // Desde o PR T2a (migração 0120) o totem lê o cardápio e grava o próprio pedido (totem-pedido.teste.ts); o resto continua
  // fechado, também para quem entra com a senha.
  it("não lê nem grava o que não é dele, nem cria tabela temporária", async () => {
    for (const consulta of [
      "SELECT count(*) FROM totem",
      "SELECT count(*) FROM totem_codigo",
      "SELECT count(*) FROM totem_tentativa",
      "SELECT chave FROM loja_pedido LIMIT 1",
      "SELECT login FROM usuario LIMIT 1",
      "SELECT count(*) FROM pedido_pagamento",
      "SELECT count(*) FROM auditoria",
      "UPDATE totem SET nome = nome WHERE false",
      "DELETE FROM limite_tentativa WHERE false",
      "CREATE TEMP TABLE intrusa_do_totem (x int)",
    ]) {
      await expect(sql.raw(consulta).execute(totem), consulta).rejects.toThrow(negado);
    }
  });

  it("recusa senha fora do formato e papel desconhecido", async () => {
    await expect(ligarPapelDoSite(URL_TESTE, "curta", "erp_totem")).rejects.toThrow(/de 16 a 128/);
    await expect(ligarPapelDoSite(URL_TESTE, senhaLocalDoTotem(), "erp_app" as never)).rejects.toThrow(/desconhecido/);
  });

  it("revisão do PR 439 (B2): nome herdado de objeto (constructor, toString, __proto__...) não é papel", async () => {
    for (const papel of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      await expect(ligarPapelDoSite(URL_TESTE, senhaLocalDoTotem(), papel as never), papel).rejects.toThrow(/desconhecido/);
    }
    // Nenhum papel com esses nomes nasceu no servidor.
    const criados = await sql<{ n: string }>`SELECT count(*) AS n FROM pg_roles WHERE rolname IN ('constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf')`.execute(db);
    expect(Number(criados.rows[0]!.n)).toBe(0);
  });
});
