/**
 * Totem T3b (primeira parte): a conta do app ligada ao totem (decisão 0066, H11 a H16; H70 a H77; migração 0124), contra o
 * PostgreSQL de verdade e com os papéis de verdade: o totem como `erp_totem`, o celular (a loja) como `erp_loja` e a gestão
 * (revogar) como `erp_app`. Cobre: o QR de uso único (só o resumo no banco; o novo encerra o anterior; dois celulares ao
 * mesmo tempo: um só conecta), o prazo de 2 minutos, código de outro totem, totem revogado, os limites (por totem, por
 * conta e por IP), o que o totem recebe (SÓ o primeiro nome e os pontos), a desconexão em todos os casos (sair,
 * inatividade, cancelar, pagar e os automáticos), o registro com hora (RC-17) e os papéis sem acesso ao que não devem.
 * Só dados fictícios.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  apagarContaDoCliente,
  cadastrarTotem,
  conectarContaAoTotem,
  contaDaSessao,
  cpfFicticio,
  desconectarContaDoTotem,
  desconectarDoTotemPeloCelular,
  ENTRE_PARA_CONECTAR,
  enderecoDoQrDaConta,
  enviadorSimulado,
  entrarComCodigo,
  entrarNoClube,
  LIMITES_DA_CONTA_NO_TOTEM,
  MUITAS_CONEXOES,
  MUITOS_CODIGOS_NO_TOTEM,
  parearTotem,
  pedirCodigoDeEntrada,
  previaDoTotemNoCelular,
  qrDaContaNoTotem,
  QR_DO_TOTEM_NAO_SERVIU,
  revogarTotem,
  sairDaContaDoCliente,
  salvarRegrasDoClube,
  situacaoDaContaNoTotem,
  TOTEM_JA_CONECTADO,
  totemDoCelular,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, complementoDeTeste, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let loja: Banco;
let totemDb: Banco;
let socio: Ator;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
let ips = 0;
const ip = () => `10.77.${(ips >> 8) & 255}.${ips++ & 255}`;
const negado = /permission denied|permissão negada/;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua do Totem", numero: "3", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };

function bancoDoApp(): Banco {
  const u = new URL(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste");
  u.searchParams.set("options", "-c role=erp_app -c plan_cache_mode=force_generic_plan");
  return criarBanco(u.href, 4);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  loja = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  socio = await atorDoCargo(db, "gerente_geral");
  await salvarRegrasDoClube(db, socio, REGRAS);
});

/** O teto de códigos de pareamento por pessoa e por hora (H37) é do banco inteiro: os totens daqui não gastam o dos outros arquivos. */
const zerarCodigosDoSocio = () => sql`DELETE FROM limite_tentativa WHERE chave = ${`totem_codigo:gerar:${socio.usuarioId}`}`.execute(db);

afterAll(async () => {
  if (socio) await zerarCodigosDoSocio();
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  for (const b of [app, loja, totemDb]) await b?.destroy();
  await db?.destroy();
});

beforeEach(async () => {
  await zerarJanelaDoTotem(db);
  // Os totens daqui são muitos: o teto de códigos de pareamento por pessoa e por hora (H37) não é o assunto.
  await zerarCodigosDoSocio();
});

/** Um totem cadastrado pelo sócio e pareado (papel do totem). */
async function totemPareado() {
  const g = await cadastrarTotem(app, socio, { nome: `Totem ${s} ${++n}` });
  const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() });
  return { id: g.totemId, nome: g.nome, token: p.token };
}
type Totem = Awaited<ReturnType<typeof totemPareado>>;

/** Uma conta da loja logada num celular (nome completo, telefone e e-mail fictícios). */
async function novaConta(nome = `Maria Clara Souza ${s}`) {
  const email = `totem.${s}.${++n}@exemplo.com`;
  const telefone = telefoneDeTeste();
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome, telefone, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, telefone, nome, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;

async function membroComPontos(pontos: number) {
  const c = await novaConta(`Joana Pereira ${s}`);
  await entrarNoClube(
    loja,
    c.segredo,
    { cpf: cpfFicticio(), nascimento: "1990-03-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
    { ip: `198.51.100.${++n % 250}` },
  );
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
      VALUES (${c.contaId}, 'presente', ${pontos}, now() + interval '30 days', 'sentimos_falta', ${`membro:${c.contaId}`}, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`.execute(trx);
  });
  return c;
}

/** O totem pede o QR e o celular conecta. */
async function conectar(t: Totem, c: Conta) {
  const qr = await qrDaContaNoTotem(totemDb, t.token);
  await conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemId: t.id }, { ip: ip() });
  return qr;
}

async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; message: string };
  }
  throw new Error("era esperado um erro");
}

const conexoes = async (totemId: number) =>
  (
    await sql<{ id: string; conta_id: number; codigo_id: string; conectada_em: Date; encerrada_em: Date | null; encerramento: string | null }>`
      SELECT id, conta_id, codigo_id, conectada_em, encerrada_em, encerramento FROM totem_conta_conexao WHERE totem_id = ${totemId} ORDER BY id`.execute(db)
  ).rows;
const codigos = async (totemId: number) =>
  (
    await sql<{ id: string; criado_em: Date; expira_em: Date; encerrado_em: Date | null; encerramento: string | null }>`
      SELECT id, criado_em, expira_em, encerrado_em, encerramento FROM totem_conta_codigo WHERE totem_id = ${totemId} ORDER BY id`.execute(db)
  ).rows;
/** Volta o relógio de uma linha (só no banco de teste, com os gatilhos desligados nesta transação). */
async function voltarNoTempo(tabela: "totem_conta_codigo" | "totem_conta_conexao", id: string, segundos: number, so?: "visto_em") {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const i = sql.raw(`interval '${segundos} seconds'`);
    if (tabela === "totem_conta_codigo") await sql`UPDATE totem_conta_codigo SET criado_em = criado_em - ${i}, expira_em = expira_em - ${i} WHERE id = ${id}`.execute(trx);
    else if (so === "visto_em")
      await sql`UPDATE totem_conta_conexao SET conectada_em = conectada_em - ${i}, expira_em = expira_em - ${i}, visto_em = visto_em - ${i} WHERE id = ${id}`.execute(trx);
    else await sql`UPDATE totem_conta_conexao SET conectada_em = conectada_em - ${i}, expira_em = expira_em - ${i} WHERE id = ${id}`.execute(trx);
  });
}

describe("o QR do totem: uso único, só o resumo no banco, muda a cada uso", () => {
  it("o totem recebe o código uma vez; o banco guarda só o resumo, com a hora e o prazo do banco (2 minutos)", async () => {
    const t = await totemPareado();
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    expect(qr.codigo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Date(qr.expiraEm).getTime() - new Date(qr.agora).getTime()).toBeLessThanOrEqual(120_000);
    expect(new Date(qr.expiraEm).getTime() - new Date(qr.agora).getTime()).toBeGreaterThan(119_000);
    expect(enderecoDoQrDaConta("https://loja.exemplo/", qr.codigo)).toBe(`https://loja.exemplo/totem#${qr.codigo}`);
    const [linha] = (await sql<{ resumo: Buffer; texto: string }>`SELECT resumo, row_to_json(c)::text AS texto FROM totem_conta_codigo c WHERE id = ${qr.codigoId}`.execute(db)).rows;
    expect(linha!.resumo.equals(createHash("sha256").update(qr.codigo).digest())).toBe(true);
    expect(linha!.texto).not.toContain(qr.codigo);
    // A hora vem do banco: o que vier no INSERT é ignorado (ninguém grava um código "do futuro").
    await desconectarContaDoTotem(totemDb, t.token, { motivo: "cancelar" });
    const forjado = (
      await sql<{ criado_em: Date; expira_em: Date }>`INSERT INTO totem_conta_codigo (totem_id, resumo, criado_em, expira_em)
        VALUES (${t.id}, ${createHash("sha256").update(randomUUID()).digest()}, now() + interval '1 day', now() + interval '2 days') RETURNING criado_em, expira_em`.execute(db)
    ).rows[0]!;
    expect(Math.abs(forjado.criado_em.getTime() - Date.now())).toBeLessThan(60_000);
    expect(forjado.expira_em.getTime() - forjado.criado_em.getTime()).toBe(120_000);
  });

  it("pedir outro QR encerra o anterior (substituído): o código velho não conecta", async () => {
    const t = await totemPareado();
    const c = await novaConta();
    const velho = await qrDaContaNoTotem(totemDb, t.token);
    const novo = await qrDaContaNoTotem(totemDb, t.token);
    expect(novo.codigo).not.toBe(velho.codigo);
    expect((await codigos(t.id)).map((x) => x.encerramento)).toEqual(["substituido", null]);
    await expect(previaDoTotemNoCelular(loja, c.segredo, { codigo: velho.codigo })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    await expect(conectarContaAoTotem(loja, c.segredo, { codigo: velho.codigo, totemId: t.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    expect(await situacaoDaContaNoTotem(totemDb, t.token, velho.codigoId)).toEqual({ estado: "livre", fim: "vencido" });
    expect(await situacaoDaContaNoTotem(totemDb, t.token, novo.codigoId)).toEqual({ estado: "aguardando", expiraEm: novo.expiraEm });
  });

  it("o celular vê \"Conectar ao Totem X\" com o próprio primeiro nome; conecta; o MESMO código de novo é recusado, mesmo depois de sair", async () => {
    const t = await totemPareado();
    const ana = await novaConta();
    const outra = await novaConta(`Beatriz Lima ${s}`);
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    expect(await previaDoTotemNoCelular(loja, ana.segredo, { codigo: qr.codigo })).toEqual({ totem: { id: t.id, nome: t.nome }, primeiroNome: "Maria" });
    expect(await conectarContaAoTotem(loja, ana.segredo, { codigo: qr.codigo, totemId: t.id }, { ip: ip() })).toEqual({ conectado: true, totem: { nome: t.nome } });
    expect(await totemDoCelular(loja, ana.segredo)).toEqual({ totem: { nome: t.nome }, desde: expect.any(String) });
    // De novo: o mesmo celular, outro celular e, depois de o totem desconectar, os dois: sempre a mesma mensagem.
    await expect(conectarContaAoTotem(loja, ana.segredo, { codigo: qr.codigo, totemId: t.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    await expect(conectarContaAoTotem(loja, outra.segredo, { codigo: qr.codigo, totemId: t.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    await desconectarContaDoTotem(totemDb, t.token, { motivo: "sair" });
    await expect(previaDoTotemNoCelular(loja, outra.segredo, { codigo: qr.codigo })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    await expect(conectarContaAoTotem(loja, outra.segredo, { codigo: qr.codigo, totemId: t.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    await expect(conectarContaAoTotem(loja, ana.segredo, { codigo: qr.codigo, totemId: t.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    const lista = await conexoes(t.id);
    expect(lista.map((x) => [x.conta_id, x.codigo_id, x.encerramento])).toEqual([[ana.contaId, qr.codigoId, "sair"]]);
    // O esquema também não deixa: uma conexão por código.
    await expect(
      sql`INSERT INTO totem_conta_conexao (totem_id, conta_id, codigo_id, cliente_sessao_id) VALUES (${t.id}, ${outra.contaId}, ${qr.codigoId}, (SELECT max(id) FROM cliente_sessao WHERE conta_id = ${outra.contaId}))`.execute(db),
    ).rejects.toThrow(/totem_conta_conexao_codigo_id_key|duplicate key|duplicada/);
  });

  it("dois celulares com o mesmo código AO MESMO TEMPO: um só conecta", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const t = await totemPareado();
      const a = await novaConta();
      const b = await novaConta(`Carla Dias ${s}`);
      const qr = await qrDaContaNoTotem(totemDb, t.token);
      const r = await Promise.allSettled([
        conectarContaAoTotem(loja, a.segredo, { codigo: qr.codigo, totemId: t.id }, { ip: ip() }),
        conectarContaAoTotem(loja, b.segredo, { codigo: qr.codigo, totemId: t.id }, { ip: ip() }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const recusa = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect((recusa.reason as Error).message).toBe(QR_DO_TOTEM_NAO_SERVIU);
      expect(await conexoes(t.id)).toHaveLength(1);
    }
  });

  it("já conectado, o totem não gera outro QR (Sair antes); o código sem formato ou sem conta logada é recusado", async () => {
    const t = await totemPareado();
    const c = await novaConta();
    await conectar(t, c);
    await expect(qrDaContaNoTotem(totemDb, t.token)).rejects.toThrow(TOTEM_JA_CONECTADO);
    const t2 = await totemPareado();
    const qr = await qrDaContaNoTotem(totemDb, t2.token);
    expect((await erroDe(previaDoTotemNoCelular(loja, "segredo-que-nao-existe", { codigo: qr.codigo }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(conectarContaAoTotem(loja, null, { codigo: qr.codigo, totemId: t2.id }))).message).toBe(ENTRE_PARA_CONECTAR);
    expect((await erroDe(conectarContaAoTotem(loja, c.segredo, { codigo: "curto", totemId: t2.id }))).message).toBe(QR_DO_TOTEM_NAO_SERVIU);
    expect((await erroDe(conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemId: t2.id, extra: 1 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(previaDoTotemNoCelular(loja, c.segredo, { codigo: "x".repeat(43) }))).message).toBe(QR_DO_TOTEM_NAO_SERVIU);
    // O QR do totem 2 continua valendo.
    expect(await situacaoDaContaNoTotem(totemDb, t2.token, qr.codigoId)).toMatchObject({ estado: "aguardando" });
  });
});

describe("prazo, outro totem e totem revogado", () => {
  it("o QR vale 2 minutos: vencido, o celular não vê nem conecta, e o código fica marcado com a hora em que venceu", async () => {
    const t = await totemPareado();
    const c = await novaConta();
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    await voltarNoTempo("totem_conta_codigo", qr.codigoId, 119);
    // Ainda dentro dos 2 minutos.
    expect(await previaDoTotemNoCelular(loja, c.segredo, { codigo: qr.codigo })).toMatchObject({ totem: { id: t.id } });
    await voltarNoTempo("totem_conta_codigo", qr.codigoId, 2);
    await expect(previaDoTotemNoCelular(loja, c.segredo, { codigo: qr.codigo })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    await expect(conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemId: t.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    expect(await conexoes(t.id)).toEqual([]);
    const [k] = await codigos(t.id);
    expect(k!.encerramento).toBe("vencido");
    expect(k!.encerrado_em!.getTime()).toBe(k!.expira_em.getTime());
    expect(await situacaoDaContaNoTotem(totemDb, t.token, qr.codigoId)).toEqual({ estado: "livre", fim: "vencido" });
  });

  it("código de outro totem: o celular que confirmou o Totem A não conecta no B, e o totem B não sabe nada do QR do A", async () => {
    const a = await totemPareado();
    const b = await totemPareado();
    const c = await novaConta();
    const qrA = await qrDaContaNoTotem(totemDb, a.token);
    await expect(conectarContaAoTotem(loja, c.segredo, { codigo: qrA.codigo, totemId: b.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    expect(await conexoes(b.id)).toEqual([]);
    expect(await situacaoDaContaNoTotem(totemDb, b.token, qrA.codigoId)).toEqual({ estado: "livre", fim: null });
    // O QR do A continua valendo para o A.
    await conectarContaAoTotem(loja, c.segredo, { codigo: qrA.codigo, totemId: a.id });
    expect(await situacaoDaContaNoTotem(totemDb, b.token, qrA.codigoId)).toEqual({ estado: "livre", fim: null });
    expect(await situacaoDaContaNoTotem(totemDb, a.token, null)).toMatchObject({ estado: "conectado" });
  });

  it("revogar o totem desconecta na hora (mesma transação) e encerra o QR aberto; o aparelho revogado não pergunta mais nada", async () => {
    const t = await totemPareado();
    const c = await novaConta();
    await conectar(t, c);
    await revogarTotem(app, socio, t.id);
    const [x] = await conexoes(t.id);
    expect(x!.encerramento).toBe("revogado");
    expect(x!.encerrada_em).not.toBeNull();
    expect(await totemDoCelular(loja, c.segredo)).toBeNull();
    for (const f of [() => situacaoDaContaNoTotem(totemDb, t.token, null), () => qrDaContaNoTotem(totemDb, t.token), () => desconectarContaDoTotem(totemDb, t.token, { motivo: "sair" })])
      expect((await erroDe(f())).codigo).toBe("nao_autenticado");
    // A função do banco direto, com o resumo do token revogado: nada.
    const direto = (await sql<{ estado: string }>`SELECT estado FROM totem_conta_situacao(${createHash("sha256").update(t.token).digest("hex")}, NULL)`.execute(totemDb)).rows;
    expect(direto).toEqual([{ estado: "sem_totem" }]);

    // QR aberto e o totem revogado: o código acaba ("revogado") e não conecta.
    const t2 = await totemPareado();
    const qr = await qrDaContaNoTotem(totemDb, t2.token);
    await revogarTotem(app, socio, t2.id);
    expect((await codigos(t2.id)).map((k) => k.encerramento)).toEqual(["revogado"]);
    await expect(conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemId: t2.id })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
  });
});

describe("limites (H73)", () => {
  it(`por totem: ${LIMITES_DA_CONTA_NO_TOTEM.codigosPorTotem} QRs a cada 10 minutos`, async () => {
    const t = await totemPareado();
    for (let i = 0; i < LIMITES_DA_CONTA_NO_TOTEM.codigosPorTotem; i++) await qrDaContaNoTotem(totemDb, t.token);
    await expect(qrDaContaNoTotem(totemDb, t.token)).rejects.toThrow(MUITOS_CODIGOS_NO_TOTEM);
    // Outro totem não é afetado.
    const outro = await totemPareado();
    await expect(qrDaContaNoTotem(totemDb, outro.token)).resolves.toMatchObject({ valeSegundos: 120 });
  });

  it(`por conta: ${LIMITES_DA_CONTA_NO_TOTEM.conectarPorContaPorHora} tentativas de conectar por hora (as erradas contam)`, async () => {
    const t = await totemPareado();
    const c = await novaConta();
    for (let i = 0; i < LIMITES_DA_CONTA_NO_TOTEM.conectarPorContaPorHora; i++)
      await expect(conectarContaAoTotem(loja, c.segredo, { codigo: "A".repeat(42) + String(i % 10), totemId: t.id }, { ip: ip() })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    // Mesmo com um código bom, a conta passou do teto.
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    await expect(conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemId: t.id }, { ip: ip() })).rejects.toThrow(MUITAS_CONEXOES);
    // Outra conta conecta.
    await expect(conectarContaAoTotem(loja, (await novaConta()).segredo, { codigo: qr.codigo, totemId: t.id }, { ip: ip() })).resolves.toMatchObject({ conectado: true });
  });

  it(`por IP: ${LIMITES_DA_CONTA_NO_TOTEM.conectarPorIpPorHora} tentativas de conectar por hora, somando as contas`, async () => {
    const t = await totemPareado();
    const mesmoIp = ip();
    const contas = await Promise.all([1, 2, 3, 4].map(() => novaConta()));
    for (let i = 0; i < LIMITES_DA_CONTA_NO_TOTEM.conectarPorIpPorHora; i++)
      await expect(conectarContaAoTotem(loja, contas[i % 4]!.segredo, { codigo: "B".repeat(43), totemId: t.id }, { ip: mesmoIp })).rejects.toThrow(QR_DO_TOTEM_NAO_SERVIU);
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    const nova = await novaConta();
    await expect(conectarContaAoTotem(loja, nova.segredo, { codigo: qr.codigo, totemId: t.id }, { ip: mesmoIp })).rejects.toThrow(MUITAS_CONEXOES);
    await expect(conectarContaAoTotem(loja, nova.segredo, { codigo: qr.codigo, totemId: t.id }, { ip: ip() })).resolves.toMatchObject({ conectado: true });
  });
});

describe("o que o totem fica sabendo: só o primeiro nome e os pontos (H15)", () => {
  it("conta sem Clube: só o primeiro nome, sem pontos; nada de telefone, e-mail, sobrenome ou número da conta", async () => {
    const t = await totemPareado();
    const c = await novaConta();
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    expect(await situacaoDaContaNoTotem(totemDb, t.token, qr.codigoId)).toEqual({ estado: "aguardando", expiraEm: qr.expiraEm });
    await conectarContaAoTotem(loja, c.segredo, { codigo: qr.codigo, totemId: t.id });
    const visto = await situacaoDaContaNoTotem(totemDb, t.token, qr.codigoId);
    expect(visto).toEqual({ estado: "conectado", conta: { primeiroNome: "Maria", pontos: null } });
    // A função do banco, como o papel do totem a vê: as colunas e os valores.
    const linha = (await sql<Record<string, unknown>>`SELECT * FROM totem_conta_situacao(${createHash("sha256").update(t.token).digest("hex")}, NULL)`.execute(totemDb)).rows[0]!;
    expect(Object.keys(linha).sort()).toEqual(["estado", "expira_em", "fim", "membro", "pontos", "primeiro_nome"]);
    expect(linha).toEqual({ estado: "conectado", fim: null, expira_em: null, primeiro_nome: "Maria", membro: false, pontos: null });
    const tudo = JSON.stringify([visto, linha]);
    for (const segredo of [c.telefone, c.email, "Clara", "Souza", s, String(c.contaId)]) expect(tudo, segredo).not.toContain(segredo);
  });

  it("conta do Clube: o primeiro nome e os pontos para trocar agora (sem os vencidos; nunca negativos)", async () => {
    const t = await totemPareado();
    const c = await membroComPontos(150);
    await conectar(t, c);
    const visto = await situacaoDaContaNoTotem(totemDb, t.token, null);
    expect(visto).toEqual({ estado: "conectado", conta: { primeiroNome: "Joana", pontos: 150 } });
    const tudo = JSON.stringify(visto);
    for (const segredo of [c.telefone, c.email, "Pereira", String(c.contaId)]) expect(tudo, segredo).not.toContain(segredo);
    // Um lote já vencido, que o banco ainda não gravou como vencido: não aparece.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (${c.contaId}, 'presente', 40, now() - interval '1 day', 'aniversario', ${`membro:${c.contaId}`}, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`.execute(trx);
    });
    expect(await situacaoDaContaNoTotem(totemDb, t.token, null)).toEqual({ estado: "conectado", conta: { primeiroNome: "Joana", pontos: 150 } });
  });

  it("os papéis: o totem não lê tabela nenhuma nem chama as funções do celular; a loja não chama as do totem; a gestão e o worker, nenhuma", async () => {
    for (const tabela of ["totem_conta_codigo", "totem_conta_conexao", "cliente_dados", "cliente_sessao", "clube_ponto_movimento"])
      await expect(sql.raw(`SELECT 1 FROM ${tabela} LIMIT 1`).execute(totemDb), tabela).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_conta_previa('x', 'y')`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_conta_conectar('x', 'y', 1)`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_conta_arrumar(1, now())`.execute(totemDb)).rejects.toThrow(negado);
    for (const tabela of ["totem_conta_codigo", "totem_conta_conexao"]) {
      await expect(sql.raw(`SELECT 1 FROM ${tabela} LIMIT 1`).execute(loja), tabela).rejects.toThrow(negado);
      await expect(sql.raw(`SELECT 1 FROM ${tabela} LIMIT 1`).execute(app), tabela).rejects.toThrow(negado);
    }
    await expect(sql`SELECT * FROM totem_conta_situacao('x', NULL)`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_conta_codigo_novo('x', ${Buffer.alloc(32)})`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT totem_conta_encerrar('x', 'sair')`.execute(loja)).rejects.toThrow(negado);
    for (const f of [sql`SELECT * FROM totem_conta_situacao('x', NULL)`, sql`SELECT * FROM totem_conta_previa('x', 'y')`, sql`SELECT totem_conta_sair_celular('y')`])
      await expect(f.execute(app)).rejects.toThrow(negado);
  });
});

describe("desconectar (H16) e o registro com hora (RC-17)", () => {
  for (const motivo of ["sair", "inatividade", "cancelar", "pagar", "reinicio"] as const)
    it(`o totem desconecta: ${motivo}`, async () => {
      const t = await totemPareado();
      const c = await novaConta();
      const antes = Date.now() - 2_000;
      await conectar(t, c);
      expect(await desconectarContaDoTotem(totemDb, t.token, { motivo })).toEqual({ desconectou: true });
      expect(await situacaoDaContaNoTotem(totemDb, t.token, null)).toEqual({ estado: "livre", fim: null });
      expect(await totemDoCelular(loja, c.segredo)).toBeNull();
      const [x] = await conexoes(t.id);
      expect(x!.encerramento).toBe(motivo);
      expect(x!.conectada_em.getTime()).toBeGreaterThan(antes);
      expect(x!.encerrada_em!.getTime()).toBeGreaterThanOrEqual(x!.conectada_em.getTime());
      // De novo: nada aberto, não é erro.
      expect(await desconectarContaDoTotem(totemDb, t.token, { motivo })).toEqual({ desconectou: false });
    });

  it("desconectar com QR na tela encerra o código (cancelado); motivo desconhecido é recusado", async () => {
    const t = await totemPareado();
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    expect(await desconectarContaDoTotem(totemDb, t.token, { motivo: "cancelar" })).toEqual({ desconectou: false });
    expect((await codigos(t.id)).map((k) => k.encerramento)).toEqual(["cancelado"]);
    expect(await situacaoDaContaNoTotem(totemDb, t.token, qr.codigoId)).toEqual({ estado: "livre", fim: "vencido" });
    expect((await erroDe(desconectarContaDoTotem(totemDb, t.token, { motivo: "revogado" }))).codigo).toBe("dados_invalidos");
    await expect(sql`SELECT totem_conta_encerrar(${createHash("sha256").update(t.token).digest("hex")}, 'celular')`.execute(totemDb)).rejects.toThrow(/Motivo de desconectar/);
  });

  it("pelo celular: \"Desconectar do totem\"; o totem fica sabendo (livre, desconectado)", async () => {
    const t = await totemPareado();
    const c = await novaConta();
    const qr = await conectar(t, c);
    expect(await desconectarDoTotemPeloCelular(loja, c.segredo)).toEqual({ desconectou: true });
    expect(await situacaoDaContaNoTotem(totemDb, t.token, qr.codigoId)).toEqual({ estado: "livre", fim: "desconectado" });
    expect((await conexoes(t.id)).map((x) => x.encerramento)).toEqual(["celular"]);
    expect(await desconectarDoTotemPeloCelular(loja, c.segredo)).toEqual({ desconectou: false });
    await expect(desconectarDoTotemPeloCelular(loja, "sem-conta")).rejects.toThrow(ENTRE_PARA_CONECTAR);
  });

  it("a conta que conecta em outro totem sai do primeiro (uma conexão por conta)", async () => {
    const a = await totemPareado();
    const b = await totemPareado();
    const c = await novaConta();
    await conectar(a, c);
    await conectar(b, c);
    expect((await conexoes(a.id)).map((x) => x.encerramento)).toEqual(["outro_totem"]);
    expect(await situacaoDaContaNoTotem(totemDb, a.token, null)).toEqual({ estado: "livre", fim: null });
    expect(await situacaoDaContaNoTotem(totemDb, b.token, null)).toMatchObject({ estado: "conectado" });
    expect(await totemDoCelular(loja, c.segredo)).toMatchObject({ totem: { nome: b.nome } });
  });

  it("automáticos: o totem que para de perguntar por 90 s, 30 minutos, a conta que sai do celular e a conta apagada", async () => {
    // 90 s sem o totem perguntar (desligou ou travou): sem_sinal, com a hora de 90 s depois do último contato.
    const t1 = await totemPareado();
    const c1 = await novaConta();
    await conectar(t1, c1);
    let [x] = await conexoes(t1.id);
    await voltarNoTempo("totem_conta_conexao", x!.id, 89, "visto_em");
    expect(await situacaoDaContaNoTotem(totemDb, t1.token, null)).toMatchObject({ estado: "conectado" });
    // A pergunta gravou o contato de novo: mais 89 s não bastam; 91 s sem perguntar, sim.
    [x] = await conexoes(t1.id);
    await voltarNoTempo("totem_conta_conexao", x!.id, 91, "visto_em");
    expect(await totemDoCelular(loja, c1.segredo)).toBeNull();
    expect(await situacaoDaContaNoTotem(totemDb, t1.token, null)).toEqual({ estado: "livre", fim: null });
    const visto = (await sql<{ e: Date; v: Date }>`SELECT encerrada_em AS e, visto_em AS v FROM totem_conta_conexao WHERE id = ${x!.id}`.execute(db)).rows[0]!;
    expect((await conexoes(t1.id))[0]!.encerramento).toBe("sem_sinal");
    expect(visto.e.getTime() - visto.v.getTime()).toBe(90_000);

    // 30 minutos: vencida, na hora em que venceu (o totem perguntando o tempo todo).
    const t2 = await totemPareado();
    const c2 = await novaConta();
    await conectar(t2, c2);
    [x] = await conexoes(t2.id);
    await voltarNoTempo("totem_conta_conexao", x!.id, 30 * 60 + 1);
    expect(await situacaoDaContaNoTotem(totemDb, t2.token, null)).toEqual({ estado: "livre", fim: null });
    const v2 = (await sql<{ e: Date; x: Date; m: string }>`SELECT encerrada_em AS e, expira_em AS x, encerramento AS m FROM totem_conta_conexao WHERE id = ${x!.id}`.execute(db)).rows[0]!;
    expect([v2.m, v2.e.getTime()]).toEqual(["vencida", v2.x.getTime()]);

    // A conta sai do celular (ou a sessão vence): o totem não mostra mais o nome.
    const t3 = await totemPareado();
    const c3 = await novaConta();
    await conectar(t3, c3);
    await sairDaContaDoCliente(loja, c3.segredo);
    expect(await situacaoDaContaNoTotem(totemDb, t3.token, null)).toEqual({ estado: "livre", fim: null });
    expect((await conexoes(t3.id))[0]!.encerramento).toBe("conta_saiu");

    // A conta apagada a pedido (LGPD): idem.
    const t4 = await totemPareado();
    const c4 = await novaConta();
    await conectar(t4, c4);
    await apagarContaDoCliente(loja, c4.segredo, { confirmar: true });
    expect(await situacaoDaContaNoTotem(totemDb, t4.token, null)).toEqual({ estado: "livre", fim: null });
    expect((await conexoes(t4.id))[0]!.encerramento).toBe("conta_saiu");
  });

  it("nada se apaga e nada muda fora dos passos (RC-17)", async () => {
    const t = await totemPareado();
    const c = await novaConta();
    const qr = await conectar(t, c);
    const [x] = await conexoes(t.id);
    for (const q of [
      sql`DELETE FROM totem_conta_conexao WHERE id = ${x!.id}`,
      sql`DELETE FROM totem_conta_codigo WHERE id = ${qr.codigoId}`,
      sql`UPDATE totem_conta_conexao SET conectada_em = now() - interval '1 hour' WHERE id = ${x!.id}`,
      sql`UPDATE totem_conta_codigo SET encerramento = 'substituido' WHERE id = ${qr.codigoId}`,
      sql`TRUNCATE totem_conta_conexao`,
      sql`TRUNCATE totem_conta_codigo CASCADE`,
    ])
      await expect(q.execute(db)).rejects.toThrow(/só de inserção|só anda|só é encerrado|não pode ser alterado|RC-17/);
    await desconectarContaDoTotem(totemDb, t.token, { motivo: "sair" });
    // Encerrada não muda mais (nem o motivo, nem o último contato).
    await expect(sql`UPDATE totem_conta_conexao SET encerramento = 'pagar' WHERE id = ${x!.id}`.execute(db)).rejects.toThrow(/só anda/);
    await expect(sql`UPDATE totem_conta_conexao SET visto_em = now() + interval '1 minute' WHERE id = ${x!.id}`.execute(db)).rejects.toThrow(/só anda/);
  });
});
