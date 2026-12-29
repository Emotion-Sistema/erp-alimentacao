/**
 * Financeiro e contador no desconto, na conta e no cadastro de funcionário (decisão 0041, item 9; resposta do responsável
 * de 26/12/2026: "Contador não pode ser funcionário pois é uma empresa terceirizada contratada. Ok quanto a 6 números do
 * celular além da senha. Contador não tem desconto de nada."), contra PostgreSQL real, só com dados fictícios.
 * - Financeiro (funcionário): desconto E conta de funcionário com a senha e os 6 números do celular; sem o código ou com
 *   o código errado, recusa e nada é gravado.
 * - Contador: sem desconto, sem conta, e o cargo de contador não fica junto com outro cargo (nem para um lado, nem para o
 *   outro). O dado antigo (contador com outro cargo, de antes desta regra) também fica sem desconto e sem conta.
 * - Sócios e administrador: como antes (desconto com o código; conta de funcionário, não).
 * - Trava no banco (migração 0176): o cargo de contador não fica junto com outro cargo nem gravado direto no banco (INSERT
 *   ou UPDATE, em qualquer unidade, também na corrida); tirar cargo e o dado antigo continuam como estão.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  aplicarDescontoFuncionario,
  calcularConta,
  CONTADOR_NAO_E_FUNCIONARIO,
  CONTADOR_SEM_OUTRO_CARGO,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  darCargo,
  enviarRodada,
  extratoDoFuncionario,
  lancarItem,
  QUEM_DIGITA_O_CODIGO_NA_CONTA,
  QUEM_DIGITA_O_CODIGO_NO_DESCONTO,
  QUEM_NAO_USA_A_CONTA,
  receberPagamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  type Ator,
  type Cargo,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, cargoDeDadoAntigo, codigoAgora, prepararDados, segredoDoTeste } from "./apoio";

let db: Banco;
let adm: Ator;
let dono: Ator;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-finc-${sufixo}-${++n}`;

async function pedidoEnviado(preco = 4000) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const p = await salvarProduto(db, gerente, { nome: `Finc ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}

/**
 * Uma pessoa nova com o cargo, já com o segundo fator configurado (quando o cargo exige): ela entra uma vez, como faria.
 * `junto`: outro cargo gravado direto no banco (o dado antigo de antes de 26/12/2026; hoje o darCargo recusa com o contador).
 */
async function pessoa(cargo: Cargo, junto?: Cargo) {
  const login = `finc.${cargo.replace("_", ".")}.${sufixo}.${++n}`;
  // O sócio investidor cadastra (ele dá todos os cargos, inclusive o de sócio gerente).
  const u = await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo });
  if (junto) await cargoDeDadoAntigo(db, u.id, junto, adm.usuarioId);
  await atorDoCargo(db, cargo, login);
  return { id: u.id, login, nome: u.nome };
}

/** O código de agora da pessoa (o teste libera o "último código usado": ela acabou de entrar no mesmo intervalo de 30 s). */
async function codigoDe(usuarioId: number) {
  await sql`UPDATE usuario SET totp_ultimo_passo = NULL, totp_erros = 0, totp_bloqueado_ate = NULL WHERE id = ${usuarioId}`.execute(db);
  return codigoAgora(segredoDoTeste(usuarioId)!);
}

const desconto = (pedidoId: number, p: { login: string }, codigo?: string) =>
  aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: p.login, senha: SENHA_DE_TESTE, ...(codigo === undefined ? {} : { codigo }) }, chave: ch() });
const naConta = (pedidoId: number, p: { login: string }, codigo?: string) =>
  receberPagamento(db, caixa, {
    pedidoId,
    forma: "conta_funcionario",
    valorCentavos: 4000,
    funcionario: { login: p.login, senha: SENHA_DE_TESTE, ...(codigo === undefined ? {} : { codigo }) },
    chave: ch(),
  });
const nadaGravado = async (pedidoId: number) => {
  const c = await calcularConta(db, pedidoId);
  expect([c.desconto, c.pagamentos.length, c.totalCentavos]).toEqual([null, 0, 4000]);
};
const recusasDoCaixa = async (alvoId: number, motivo: string) =>
  (
    await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${caixa.usuarioId} AND acao = 'caixa.operar' AND resultado = 'recusado'
      AND alvo_id = ${String(alvoId)} AND detalhes->>'motivo' = ${motivo}`.execute(db)
  ).rows[0]!.n;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  adm = await atorDoCargo(db, "administrador");
  dono = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: `Finc ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa finc ${sufixo}`, area: "cozinha" })).id;
  const login = `finc.cx.${sufixo}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa finc ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Finc ${sufixo}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
});
afterAll(async () => {
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-finc-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await db.destroy();
});

describe("financeiro: desconto e conta de funcionário com a senha e os 6 números do celular", () => {
  it("desconto: sem o código e com o código errado, recusa e nada é gravado; com o código certo, os 15%", async () => {
    const f = await pessoa("financeiro");
    const pedidoId = await pedidoEnviado();
    const sem = await erroDe(desconto(pedidoId, f));
    // A frase cita só quem digita o código no desconto (sem o contador; revisão do PR 504, B1).
    expect([sem.codigo, sem.message]).toEqual(["dados_invalidos", `Quem entra com o código do celular (${QUEM_DIGITA_O_CODIGO_NO_DESCONTO}): digite também os 6 números do aplicativo autenticador.`]);
    expect((await erroDe(desconto(pedidoId, f, "000000"))).codigo).toBe("sem_permissao");
    await nadaGravado(pedidoId);
    const c = await desconto(pedidoId, f, await codigoDe(f.id));
    expect(c).toMatchObject({ desconto: { tipo: "funcionario", porcento: 15, centavos: 600 }, totalCentavos: 3400 });
  });

  it("conta: sem o código e com o código errado, recusa e nada é gravado; com o código certo, o valor vai para a conta dele", async () => {
    const f = await pessoa("financeiro");
    const pedidoId = await pedidoEnviado();
    const sem = await erroDe(naConta(pedidoId, f));
    // A frase cita só quem usa o código na conta: o financeiro (revisão do PR 504, B1).
    expect([sem.codigo, sem.message]).toEqual(["dados_invalidos", "Quem entra com o código do celular (financeiro): digite também os 6 números do aplicativo autenticador."]);
    const errado = await erroDe(naConta(pedidoId, f, "000000"));
    expect([errado.codigo, errado.message]).toEqual(["sem_permissao", expect.stringMatching(/errado ou já usado/)]);
    await nadaGravado(pedidoId);
    const codigo = await codigoDe(f.id);
    const c = await naConta(pedidoId, f, codigo);
    expect(c.quitada).toBe(true);
    expect(c.pagamentos).toMatchObject([{ forma: "conta_funcionario", valorCentavos: 4000 }]);
    expect((await sql<{ funcionario_id: number }>`SELECT funcionario_id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toEqual([{ funcionario_id: f.id }]);
    expect((await extratoDoFuncionario(db, adm, { login: f.login })).saldoCentavos).toBe(4000);
    // O mesmo código não serve de novo (nem aqui, nem para entrar).
    const outro = await pedidoEnviado();
    expect((await erroDe(naConta(outro, f, codigo))).message).toMatch(/já usado/);
    await nadaGravado(outro);
  });

  it("financeiro que também é sócio gerente: a conta continua recusada (sócios como antes), mesmo com o código", async () => {
    const f = await pessoa("financeiro", "gerente_geral");
    const pedidoId = await pedidoEnviado();
    const e = await erroDe(naConta(pedidoId, f, await codigoDe(f.id)));
    expect([e.codigo, e.message]).toEqual(["sem_permissao", `Quem entra com o código do celular como ${QUEM_NAO_USA_A_CONTA} ainda não usa a conta de funcionário.`]);
    await nadaGravado(pedidoId);
  });
});

describe("contador: empresa terceirizada, não é funcionário", () => {
  for (const junto of [undefined, "caixa", "financeiro"] as const) {
    const nomeDoCaso = junto ? `contador com o cargo de ${junto} junto (dado antigo)` : "só contador";
    it(`${nomeDoCaso}: desconto e conta recusados, mesmo com a senha e o código certos; a recusa fica na auditoria`, async () => {
      const c = await pessoa("contador", junto);
      const pedidoId = await pedidoEnviado();
      const d = await erroDe(desconto(pedidoId, c, await codigoDe(c.id)));
      expect([d.codigo, d.message]).toEqual(["sem_permissao", CONTADOR_NAO_E_FUNCIONARIO(c.nome)]);
      const k = await erroDe(naConta(pedidoId, c, await codigoDe(c.id)));
      expect([k.codigo, k.message]).toEqual(["sem_permissao", CONTADOR_NAO_E_FUNCIONARIO(c.nome)]);
      // Sem o código, a mesma frase (o contador nem chega a digitar).
      expect((await erroDe(naConta(pedidoId, c))).message).toBe(CONTADOR_NAO_E_FUNCIONARIO(c.nome));
      await nadaGravado(pedidoId);
      expect(await recusasDoCaixa(c.id, "contador_externo")).toBe(3);
      // O código não foi conferido (nem gasto): a recusa vem antes.
      expect((await sql<{ p: string | null }>`SELECT totp_ultimo_passo AS p FROM usuario WHERE id = ${c.id}`.execute(db)).rows[0]!.p).toBeNull();
    });
  }

  it("cadastro: o contador não ganha outro cargo, e quem tem outro cargo não ganha o de contador (recusa na auditoria, nada gravado)", async () => {
    const cargosDe = async (id: number) =>
      (await sql<{ c: string }>`SELECT perfil_codigo AS c FROM usuario_perfil WHERE usuario_id = ${id} AND removido_em IS NULL ORDER BY perfil_codigo`.execute(db)).rows.map((r) => r.c);
    const recusas = async (id: number) =>
      (
        await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${adm.usuarioId} AND acao = 'usuarios.gerenciar' AND resultado = 'recusado'
          AND alvo_id = ${String(id)} AND detalhes->>'operacao' = 'dar_cargo' AND detalhes->>'motivo' = 'contador_externo'`.execute(db)
      ).rows[0]!.n;
    // O contador se cadastra só com o cargo de contador (o acesso dele ao sistema): sem desconto.
    const login = `finc.cad.contador.${sufixo}`;
    const c = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Contador ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "contador" });
    expect(c.desconto).toMatchObject({ ligado: false, contadorExterno: true });
    for (const cargo of ["caixa", "atendente", "financeiro", "gerente"] as const) {
      const e = await erroDe(darCargo(db, adm, c.id, { cargo }));
      expect([e.codigo, e.message], cargo).toEqual(["sem_permissao", CONTADOR_SEM_OUTRO_CARGO]);
    }
    expect(await cargosDe(c.id)).toEqual(["contador"]);
    expect(await recusas(c.id)).toBe(4);
    // O outro lado: funcionário (inclusive o financeiro) não ganha o cargo de contador.
    for (const cargo of ["atendente", "financeiro"] as const) {
      const f = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Func ${cargo} ${sufixo}`, login: `finc.cad.${cargo}.${sufixo}`, senha: SENHA_DE_TESTE, cargo });
      const e = await erroDe(darCargo(db, adm, f.id, { cargo: "contador" }));
      expect([e.codigo, e.message], cargo).toEqual(["sem_permissao", CONTADOR_SEM_OUTRO_CARGO]);
      expect(await cargosDe(f.id), cargo).toEqual([cargo]);
      expect(await recusas(f.id), cargo).toBe(1);
    }
    // Dois cargos de funcionário juntos continuam como antes.
    const g = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Func dois ${sufixo}`, login: `finc.cad.dois.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "atendente" });
    await darCargo(db, adm, g.id, { cargo: "caixa" });
    expect(await cargosDe(g.id)).toEqual(["atendente", "caixa"]);
  });
});

describe("contador: a trava no banco (migração 0176), além da do servidor", () => {
  /** O código do PostgreSQL da recusa ("23514" é a do gatilho), ou "aceito". */
  const doBanco = (p: Promise<unknown>) => p.then(
    () => "aceito",
    (e: { code?: string }) => e.code ?? String(e),
  );
  const cargosDe = async (id: number) =>
    (await sql<{ c: string }>`SELECT perfil_codigo AS c FROM usuario_perfil WHERE usuario_id = ${id} AND removido_em IS NULL ORDER BY perfil_codigo`.execute(db)).rows.map((r) => r.c);
  const unidadeDe = async (id: number) => (await sql<{ u: number }>`SELECT unidade_id AS u FROM usuario_perfil WHERE usuario_id = ${id} ORDER BY id LIMIT 1`.execute(db)).rows[0]!.u;
  /** Grava o cargo direto no banco, por fora do `darCargo` (como faria um erro no código ou um comando à mão). */
  const direto = async (id: number, cargo: string, unidade?: number) =>
    doBanco(sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${id}, ${cargo}, ${unidade ?? (await unidadeDe(id))}, ${adm.usuarioId})`.execute(db));
  const nova = (cargo: Cargo, nome: string) =>
    criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Trava ${nome} ${sufixo}`, login: `finc.trava.${nome}.${sufixo}.${++n}`, senha: SENHA_DE_TESTE, cargo });
  const tirarDireto = (linhaId: number) => sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${adm.usuarioId} WHERE id = ${linhaId}`.execute(db);
  const linha = async (id: number, cargo: string) =>
    (await sql<{ id: number }>`SELECT id FROM usuario_perfil WHERE usuario_id = ${id} AND perfil_codigo = ${cargo} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;

  it("cargo novo gravado direto no banco: recusado pelos dois lados, até em outra unidade; dois cargos de funcionário, como antes", async () => {
    const c = await nova("contador", "contador");
    for (const cargo of ["caixa", "financeiro", "dono"]) expect(await direto(c.id, cargo), cargo).toBe("23514");
    expect(await cargosDe(c.id)).toEqual(["contador"]);
    const f = await nova("atendente", "atendente");
    expect(await direto(f.id, "contador")).toBe("23514");
    // Outra unidade (criada só dentro da transação, que volta inteira com a recusa: ninguém de fora a vê).
    const emOutra = await doBanco(
      db.transaction().execute(async (trx) => {
        const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Trava ${sufixo}`} FROM unidade ORDER BY id LIMIT 1 RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${f.id}, 'contador', ${u}, ${adm.usuarioId})`.execute(trx);
      }),
    );
    expect(emOutra).toBe("23514");
    expect(await cargosDe(f.id)).toEqual(["atendente"]);
    expect(await direto(f.id, "caixa")).toBe("aceito");
    expect(await cargosDe(f.id)).toEqual(["atendente", "caixa"]);
  });

  it("UPDATE: trazer de volta o cargo de contador ou trocar um cargo por ele é recusado; tirar cargo, nunca; o dado antigo fica", async () => {
    // O dado antigo (atendente e contador, de antes de 26/12/2026) continua gravado e o cargo sai normalmente.
    const p = await nova("atendente", "antigo");
    await cargoDeDadoAntigo(db, p.id, "contador", adm.usuarioId);
    expect(await cargosDe(p.id)).toEqual(["atendente", "contador"]);
    // Nem um terceiro cargo entra (como no servidor: quem tem o de contador não ganha outro).
    expect(await direto(p.id, "caixa")).toBe("23514");
    const contador = await linha(p.id, "contador");
    await tirarDireto(contador);
    expect(await cargosDe(p.id)).toEqual(["atendente"]);
    // De volta (removido_em nulo outra vez): recusado.
    expect(await doBanco(sql`UPDATE usuario_perfil SET removido_em = NULL, removido_por = NULL WHERE id = ${contador}`.execute(db))).toBe("23514");
    // Trocar o cargo de uma linha pelo de contador, com outro cargo junto: recusado.
    const g = await nova("atendente", "troca");
    expect(await direto(g.id, "caixa")).toBe("aceito");
    expect(await doBanco(sql`UPDATE usuario_perfil SET perfil_codigo = 'contador' WHERE id = ${await linha(g.id, "caixa")}`.execute(db))).toBe("23514");
    expect(await cargosDe(g.id)).toEqual(["atendente", "caixa"]);
    // Tirar o outro cargo de quem é dado antigo: pode, e fica só o de contador.
    const q = await nova("caixa", "antigo.dois");
    await cargoDeDadoAntigo(db, q.id, "contador", adm.usuarioId);
    await tirarDireto(await linha(q.id, "caixa"));
    expect(await cargosDe(q.id)).toEqual(["contador"]);
  });

  it("cargo tirado (no histórico) não conta: sem cargo vigente, o de contador entra", async () => {
    const p = await nova("atendente", "historico");
    await tirarDireto(await linha(p.id, "atendente"));
    expect(await direto(p.id, "contador")).toBe("aceito");
    expect(await cargosDe(p.id)).toEqual(["contador"]);
  });

  it("corrida: o cargo de contador e outro gravados ao mesmo tempo na mesma pessoa; o segundo espera o primeiro e é recusado", { timeout: 30_000 }, async () => {
    for (const [primeiro, segundo] of [["contador", "caixa"], ["caixa", "contador"]] as const) {
      const p = await nova("atendente", `corrida.${primeiro}`);
      await tirarDireto(await linha(p.id, "atendente"));
      const unidade = await unidadeDe(p.id);
      const marca = `corrida-${sufixo}-${++n}`;
      let soltar!: () => void;
      const segura = new Promise<void>((r) => (soltar = r));
      let avisar!: () => void;
      const gravou = new Promise<void>((r) => (avisar = r));
      const um = db.transaction().execute(async (trx) => {
        await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${p.id}, ${primeiro}, ${unidade}, ${adm.usuarioId})`.execute(trx);
        avisar();
        await segura;
      });
      await gravou;
      const dois = doBanco(
        sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) SELECT ${p.id}, ${segundo}, ${unidade}, ${adm.usuarioId} WHERE ${marca}::text IS NOT NULL`.execute(db),
      );
      // Espera o segundo ficar parado na trava da pessoa (no máximo 3 s; sem a trava ele nem para).
      for (let i = 0; i < 30; i++) {
        const esperando = (
          await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${`%${marca}%`} AND pid <> pg_backend_pid()`.execute(db)
        ).rows[0]!.n;
        if (esperando > 0) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      soltar();
      await um;
      expect(await dois, `${primeiro} e depois ${segundo}`).toBe("23514");
      expect(await cargosDe(p.id), `${primeiro} e depois ${segundo}`).toEqual([primeiro]);
    }
  });
});

describe("sócios e administrador: como antes", () => {
  it("desconto com a senha e o código; conta de funcionário recusada, mesmo com o código", async () => {
    // Todos os cargos com segundo fator que não são o financeiro nem o contador (revisão do PR 504, M1).
    for (const cargo of ["dono", "gerente_geral", "administrador", "programador"] as const) {
      const s = await pessoa(cargo);
      const pedidoId = await pedidoEnviado();
      expect((await erroDe(desconto(pedidoId, s))).codigo, cargo).toBe("dados_invalidos");
      const k = await erroDe(naConta(pedidoId, s, await codigoDe(s.id)));
      expect([k.codigo, k.message], cargo).toEqual(["sem_permissao", `Quem entra com o código do celular como ${QUEM_NAO_USA_A_CONTA} ainda não usa a conta de funcionário.`]);
      await nadaGravado(pedidoId);
      expect((await desconto(pedidoId, s, await codigoDe(s.id))).totalCentavos, cargo).toBe(3400);
    }
  });

  it("as frases saem das listas (nunca escritas à mão): quem digita o código no desconto e na conta, e quem fica sem a conta", () => {
    expect(QUEM_DIGITA_O_CODIGO_NA_CONTA).toBe("financeiro");
    expect(QUEM_DIGITA_O_CODIGO_NO_DESCONTO).toContain("financeiro");
    expect(QUEM_DIGITA_O_CODIGO_NO_DESCONTO).toContain("administrador");
    expect(QUEM_DIGITA_O_CODIGO_NO_DESCONTO).not.toMatch(/contador/);
    expect(QUEM_NAO_USA_A_CONTA).toContain("administrador");
    expect(QUEM_NAO_USA_A_CONTA).not.toMatch(/financeiro|contador/);
  });
});
