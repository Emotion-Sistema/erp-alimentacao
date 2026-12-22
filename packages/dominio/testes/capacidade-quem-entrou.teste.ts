/**
 * Capacidade da cozinha por quem entrou nos tablets (decisão 0065; resposta do responsável em 15/12/2026: "vai de acordo
 * com quem está logado no momento"). Contra PostgreSQL real, numa loja só deste arquivo (pessoas, tablets e turno
 * próprios: nada dos outros arquivos entra na conta). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  ACOES_EXCLUSIVAS,
  cadastrarEstacao,
  CARGOS,
  CODIGO_DE_TESTE,
  enviarRodada,
  escolherTelaDaEstacao,
  estimativasDoPedido,
  lancarItem,
  pode,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  tiposComCapacidade,
  verCapacidadesPorTurno,
  type Ator,
  type Cargo,
} from "../src/index";
import { entrarNaEstacao, sairDaEstacao } from "../src/estacao";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let u: number;
let gerente: Ator;
let atendente: Ator;
const S = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${S} ${++n}`;
/** Tipos deste arquivo: chapa e pratos (cozinha), café (cafeteria). A reserva (capacidade cadastrada) é 3, 2 e 2. */
let chapa = 0;
let pratos = 0;
let cafe = 0;
let burger = 0;
/** Tablets: só a chapa, só os pratos, só o café, a Geral da cozinha e o Elevador. */
const tablet: Record<"chapa" | "pratos" | "cafe" | "geral" | "elevador", { id: number; token: string }> = {} as never;
/** Pessoas da cozinha desta loja (com o código de teste). */
const pessoa: Record<"ana" | "bia" | "cid" | "duda", number> = {} as never;

async function novaPessoa(apelido: string, cargo: string): Promise<number> {
  const hash = (await sql<{ h: string }>`SELECT codigo_hash AS h FROM usuario WHERE login = 'cozinheira'`.execute(db)).rows[0]!.h;
  const id = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, codigo_hash) VALUES (${`${apelido} ${S}`}, ${`cap.${apelido}.${S}`}, ${hash}, ${hash}) RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${id}, ${cargo}, ${u})`.execute(db);
  return id;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  const g = await atorDoCargo(db, "gerente_geral");
  u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja capacidade")} FROM unidade WHERE id = ${g.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  // Aberta o dia todo e um turno de 24 h: o teste roda a qualquer hora.
  await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
    SELECT ${u}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
    ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00')`.execute(db);
  gerente = { ...g, unidadeId: u };
  atendente = { ...(await atorDoCargo(db, "atendente")), unidadeId: u };
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa C"), area: "cozinha", capacidade: 3 })).id;
  pratos = (await salvarTipoDeProducao(db, gerente, { nome: nome("Pratos C"), area: "cozinha", capacidade: 2 })).id;
  cafe = (await salvarTipoDeProducao(db, gerente, { nome: nome("Café C"), area: "cafeteria", capacidade: 2 })).id;
  const cat = (await salvarCategoria(db, gerente, { nome: nome("Capacidade") })).id;
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger C"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  const novo = async (tela: "tipos" | "geral" | "elevador", tipos: number[] = []) => {
    const e = await cadastrarEstacao(db, gerente, { nome: nome("Tablet C") });
    await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela, tipos });
    return e;
  };
  tablet.chapa = await novo("tipos", [chapa]);
  tablet.pratos = await novo("tipos", [pratos]);
  tablet.cafe = await novo("tipos", [cafe]);
  tablet.geral = await novo("geral");
  tablet.elevador = await novo("elevador");
  pessoa.ana = await novaPessoa("ana", "cozinheira");
  pessoa.bia = await novaPessoa("bia", "auxiliar_cozinha");
  pessoa.cid = await novaPessoa("cid", "cozinheira");
  pessoa.duda = await novaPessoa("duda", "auxiliar_cozinha");
});
afterAll(() => db.destroy());

const entra = (t: keyof typeof tablet, p: keyof typeof pessoa) => entrarNaEstacao(db, tablet[t].token, { usuarioId: pessoa[p], codigo: CODIGO_DE_TESTE });
const sai = (t: keyof typeof tablet, p: keyof typeof pessoa) => sairDaEstacao(db, tablet[t].token, { usuarioId: pessoa[p] });
/** Todo mundo sai de todos os tablets desta loja (cada teste começa sem ninguém). */
const ninguem = () =>
  sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL
    WHERE saiu_em IS NULL AND estacao_id IN (SELECT id FROM estacao WHERE unidade_id = ${u})`.execute(db);
/** [capacidade, de onde vem, pessoas] de cada tipo deste arquivo. */
async function capacidades() {
  const t = await tiposComCapacidade(db, u);
  const de = (id: number) => {
    const x = t.find((y) => y.id === id)!;
    return [x.capacidade, x.fonte, x.pessoas] as const;
  };
  return { chapa: de(chapa), pratos: de(pratos), cafe: de(cafe) };
}

describe("capacidade por quem entrou nos tablets (decisão 0065)", () => {
  it("ninguém nos tablets: vale a reserva (a capacidade cadastrada), na cozinha e na cafeteria", async () => {
    await ninguem();
    expect(await capacidades()).toEqual({ chapa: [3, "reserva", 0], pratos: [2, "reserva", 0], cafe: [2, "reserva", 0] });
    // O ajuste do turno continua sendo a reserva.
    const turno = (await sql<{ id: number }>`SELECT id FROM turno WHERE unidade_id = ${u}`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO tipo_producao_capacidade_turno (tipo_producao_id, turno_id, capacidade, por) VALUES (${chapa}, ${turno}, 4, ${gerente.usuarioId})`.execute(db);
    expect((await capacidades()).chapa).toEqual([4, "reserva", 0]);
    await sql`INSERT INTO tipo_producao_capacidade_turno (tipo_producao_id, turno_id, capacidade, por) VALUES (${chapa}, ${turno}, NULL, ${gerente.usuarioId})`.execute(db);
    expect((await capacidades()).chapa).toEqual([3, "reserva", 0]);
  });

  it("a estimativa muda quando alguém entra ou sai", async () => {
    await ninguem();
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Teste" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: burger, quantidade: 3 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const pronto = async () => (await estimativasDoPedido(db, u, pedidoId)).rodadas[rodadaId]!.prontoS;
    // Reserva 3: os 3 hambúrgueres juntos (600 s) + conferência e elevador (120 s).
    expect(await pronto()).toBe(720);
    await entra("chapa", "ana");
    expect((await capacidades()).chapa).toEqual([1, "quem_entrou", 1]);
    // Uma pessoa na chapa: um de cada vez, 3 x 600 + 120.
    expect(await pronto()).toBe(1920);
    await entra("chapa", "bia");
    expect((await capacidades()).chapa).toEqual([2, "quem_entrou", 2]);
    expect(await pronto()).toBe(1320);
    await sai("chapa", "bia");
    expect(await pronto()).toBe(1920);
    await sai("chapa", "ana");
    expect(await pronto()).toBe(720);
  });

  it("no mínimo 1: a cozinha com gente, mas ninguém no tablet do tipo; a cafeteria sem ninguém fica com a reserva", async () => {
    await ninguem();
    await entra("pratos", "ana");
    expect(await capacidades()).toEqual({ chapa: [1, "quem_entrou", 0], pratos: [1, "quem_entrou", 1], cafe: [2, "reserva", 0] });
    // A Geral da cozinha conta para todos os tipos da cozinha; o Elevador, para nenhum.
    await entra("geral", "bia");
    expect(await capacidades()).toEqual({ chapa: [1, "quem_entrou", 1], pratos: [2, "quem_entrou", 2], cafe: [2, "reserva", 0] });
    await entra("elevador", "cid");
    expect((await capacidades()).chapa).toEqual([1, "quem_entrou", 1]);
    await entra("cafe", "duda");
    expect((await capacidades()).cafe).toEqual([1, "quem_entrou", 1]);
    // A tela que mostra para quem gerencia: "Agora: 2 na cozinha (calculado por quem entrou)".
    const c = await verCapacidadesPorTurno(db, gerente);
    expect(c.agora).toEqual([
      { area: "cozinha", pessoas: 2, fonte: "quem_entrou" },
      { area: "cafeteria", pessoas: 1, fonte: "quem_entrou" },
    ]);
    expect(c.tipos.find((t) => t.id === pratos)!.agora).toEqual({ capacidade: 2, fonte: "quem_entrou", pessoas: 2 });
    // Só no Elevador: não dá para saber quem prepara; a cozinha volta à reserva.
    await sai("pratos", "ana");
    await sai("geral", "bia");
    expect((await capacidades()).chapa).toEqual([3, "reserva", 0]);
    expect((await verCapacidadesPorTurno(db, gerente)).agora[0]).toEqual({ area: "cozinha", pessoas: 0, fonte: "reserva" });
  });

  it("não contam: presença vencida (fim do turno, mesmo antes de fechar), tablet desligado, cargo tirado e pessoa desligada", async () => {
    await ninguem();
    await entra("chapa", "ana");
    await entra("chapa", "bia");
    expect((await capacidades()).chapa).toEqual([2, "quem_entrou", 2]);
    // O turno da Ana venceu e ninguém fechou a presença ainda (o fechamento é preguiçoso): não conta.
    await sql`UPDATE estacao_presenca SET entrou_em = now() - interval '9 hours', expira_em = now() - interval '1 minute'
      WHERE usuario_id = ${pessoa.ana} AND saiu_em IS NULL`.execute(db);
    expect((await capacidades()).chapa).toEqual([1, "quem_entrou", 1]);
    // Cargo tirado da Bia (sem passar pelo sistema): não conta.
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${gerente.usuarioId} WHERE usuario_id = ${pessoa.bia} AND removido_em IS NULL`.execute(db);
    expect((await capacidades()).chapa).toEqual([3, "reserva", 0]);
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${pessoa.bia}, 'auxiliar_cozinha', ${u})`.execute(db);
    expect((await capacidades()).chapa).toEqual([1, "quem_entrou", 1]);
    // Pessoa desligada (sem passar pelo sistema, que fecharia a presença): não conta. A Duda não volta (desligar é para sempre).
    await entra("chapa", "duda");
    expect((await capacidades()).chapa).toEqual([2, "quem_entrou", 2]);
    await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE id = ${pessoa.duda}`.execute(db);
    expect((await capacidades()).chapa).toEqual([1, "quem_entrou", 1]);
    // Tablet desligado: não conta.
    const outro = await cadastrarEstacao(db, gerente, { nome: nome("Tablet C") });
    await escolherTelaDaEstacao(db, gerente, { estacaoId: outro.id, tela: "tipos", tipos: [chapa] });
    await entrarNaEstacao(db, outro.token, { usuarioId: pessoa.cid, codigo: CODIGO_DE_TESTE });
    expect((await capacidades()).chapa).toEqual([2, "quem_entrou", 2]);
    await sql`UPDATE estacao SET revogada_em = now(), revogada_por = ${gerente.usuarioId} WHERE id = ${outro.id}`.execute(db);
    expect((await capacidades()).chapa).toEqual([1, "quem_entrou", 1]);
    await ninguem();
  });

  it("outra loja não conta: quem está nos tablets de uma loja não mexe na capacidade da outra", async () => {
    await ninguem();
    const principal = (await atorDoCargo(db, "gerente_geral")).unidadeId!;
    const la = async () => (await tiposComCapacidade(db, principal)).find((t) => t.id === chapa)!;
    const antes = await la();
    await entra("chapa", "ana");
    expect((await capacidades()).chapa).toEqual([1, "quem_entrou", 1]);
    expect(await la()).toEqual(antes);
    await sai("chapa", "ana");
  });

  it("a loja online (papel restrito) faz a mesma conta sem ler as presenças: a função devolve só números", async () => {
    await ninguem();
    await entra("chapa", "ana");
    await entra("geral", "bia");
    const loja = await bancoDaLoja(db);
    try {
      await expect(sql`SELECT * FROM estacao_presenca LIMIT 1`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
      const linhas = (await sql<Record<string, unknown>>`SELECT * FROM capacidade_por_quem_entrou(${u})`.execute(loja)).rows;
      // Só tipo, área e quantas pessoas: nenhum id, nome ou horário de quem entrou.
      expect(Object.keys(linhas[0]!).sort()).toEqual(["area", "pessoas", "tipo_id"]);
      expect(linhas.find((l) => l.tipo_id === chapa)).toEqual({ tipo_id: chapa, area: "cozinha", pessoas: 2 });
      expect(linhas.find((l) => l.tipo_id === null && l.area === "cozinha")).toEqual({ tipo_id: null, area: "cozinha", pessoas: 2 });
      // A previsão da loja (com o papel dela) usa a mesma capacidade que a gestão.
      expect((await tiposComCapacidade(loja, u)).find((t) => t.id === chapa)).toEqual((await tiposComCapacidade(db, u)).find((t) => t.id === chapa));
    } finally {
      await loja.destroy();
      await ninguem();
    }
  });

  it("conta só quem opera a tela do tablet: a cozinha em qualquer tela; atendente, supervisor e gerentes só na da cafeteria", async () => {
    await ninguem();
    // Uma pessoa por cargo nesta loja, posta direto no tablet (como se tivesse ficado presa: tela trocada com ela dentro).
    // Quem opera a tela é a regra de cada toque (decisão 0064): na tela da cafeteria, `producao.cafeteria`; nas outras,
    // `producao.operar`. Os cargos da cafeteria fora da cozinha (atendente, supervisor e gerentes) estão escritos na função;
    // eles têm de ser os mesmos da ação `producao.cafeteria` da matriz (decisão 0064).
    const DA_CAFETERIA: readonly string[] = ["atendente", "supervisor", "gerente", "gerente_geral"];
    // O programador opera a cozinha (e, por isso, a cafeteria) desde 19/12/2026: está nas duas listas. Mas NÃO conta na
    // capacidade (revisão do PR 366): ele entra no tablet para testar ou dar suporte, e a previsão ficaria otimista.
    expect([...(ACOES_EXCLUSIVAS["producao.cafeteria"] ?? [])].sort()).toEqual([...(ACOES_EXCLUSIVAS["producao.operar"] ?? []), ...DA_CAFETERIA].sort());
    const operaCozinha = (c: Cargo) => pode(c, "producao.operar") && c !== "programador";
    const operaCafeteria = (c: Cargo) => operaCozinha(c) || DA_CAFETERIA.includes(c);
    const misto = await cadastrarEstacao(db, gerente, { nome: nome("Tablet C") });
    await escolherTelaDaEstacao(db, gerente, { estacaoId: misto.id, tela: "tipos", tipos: [chapa, cafe] });
    const posto = async (estacaoId: number, usuarioId: number, cargo: Cargo) =>
      sql`INSERT INTO estacao_presenca (estacao_id, usuario_id, cargo, expira_em, ativa_desde) VALUES (${estacaoId}, ${usuarioId}, ${cargo}, now() + interval '1 hour', now())`.execute(db);
    for (const cargo of CARGOS) {
      const quem = await novaPessoa(`op${cargo.replace(/_/g, "")}`, cargo);
      await posto(tablet.chapa.id, quem, cargo);
      expect((await capacidades()).chapa[2], `${cargo} na chapa`).toBe(operaCozinha(cargo) ? 1 : 0);
      await ninguem();
      await posto(tablet.cafe.id, quem, cargo);
      expect((await capacidades()).cafe[2], `${cargo} na cafeteria`).toBe(operaCafeteria(cargo) ? 1 : 0);
      await ninguem();
      // Tela mista (cafeteria e cozinha juntas) é da cozinha (0064, H3): só a cozinha conta, também no café.
      await posto(misto.id, quem, cargo);
      const c = await capacidades();
      expect([c.chapa[2], c.cafe[2]], `${cargo} na tela mista`).toEqual(operaCozinha(cargo) ? [1, 1] : [0, 0]);
      await ninguem();
    }
    await sql`UPDATE estacao SET revogada_em = now(), revogada_por = ${gerente.usuarioId} WHERE id = ${misto.id}`.execute(db);
  });

  it("H6: tablet sem tela escolhida (Tudo) conta na cozinha e também na cafeteria", async () => {
    await ninguem();
    const tudo = await cadastrarEstacao(db, gerente, { nome: nome("Tablet C") });
    try {
      await entrarNaEstacao(db, tudo.token, { usuarioId: pessoa.ana, codigo: CODIGO_DE_TESTE });
      expect(await capacidades()).toEqual({ chapa: [1, "quem_entrou", 1], pratos: [1, "quem_entrou", 1], cafe: [1, "quem_entrou", 1] });
    } finally {
      await ninguem();
      await sql`UPDATE estacao SET revogada_em = now(), revogada_por = ${gerente.usuarioId} WHERE id = ${tudo.id}`.execute(db);
    }
  });

  it("corrida: quem troca de tablet ou entra enquanto a capacidade é calculada conta uma vez só (nunca em dois tablets)", async () => {
    await ninguem();
    await entra("chapa", "ana");
    await entra("pratos", "bia");
    const leituras: { chapa: number; pratos: number }[] = [];
    let parar = false;
    const ler = async () => {
      while (!parar) {
        const t = await tiposComCapacidade(db, u);
        leituras.push({ chapa: t.find((x) => x.id === chapa)!.pessoas ?? -1, pratos: t.find((x) => x.id === pratos)!.pessoas ?? -1 });
      }
    };
    const leitores = [ler(), ler(), ler()];
    // A Bia vai e volta entre os pratos e a chapa (sair de um e entrar no outro é uma transação só).
    for (let i = 0; i < 6; i++) await entra(i % 2 === 0 ? "chapa" : "pratos", "bia");
    // E o Cid entra na chapa no meio das leituras.
    await entra("chapa", "cid");
    parar = true;
    await Promise.all(leitores);
    expect(leituras.length).toBeGreaterThan(5);
    for (const l of leituras) {
      // Ana sempre na chapa; Bia em exatamente um dos dois; Cid na chapa ou ainda fora.
      expect(l.chapa + l.pratos === 2 || l.chapa + l.pratos === 3, JSON.stringify(l)).toBe(true);
      expect(l.chapa).toBeGreaterThanOrEqual(1);
      expect(l.pratos).toBeLessThanOrEqual(1);
    }
    expect((await capacidades()).chapa).toEqual([2, "quem_entrou", 2]);
    expect((await capacidades()).pratos).toEqual([1, "quem_entrou", 1]);
    await ninguem();
  });
});
