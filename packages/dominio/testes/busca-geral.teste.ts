/**
 * Busca geral (decisão 0042, parte 3), contra PostgreSQL real: permissão por grupo de resultado (telas do
 * menu do cargo, produtos e fichas com `cadastros.ver`, pessoas com `usuarios.ver`, pedidos com a regra do
 * Histórico, ações que o cargo pode fazer), nenhum valor em dinheiro, limites do termo e dos resultados e o
 * limite de buscas por minuto.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  BUSCAS_POR_MINUTO,
  MAXIMO_DE_RESULTADOS,
  POR_GRUPO,
  SENHA_DE_TESTE,
  buscarNaGestao,
  cpfFicticio, criarUsuario,
  numerosDaBusca,
  type Ator,
  type RespostaDaBusca,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, naMesmaJanela, prepararDados } from "./apoio";

let db: Banco;
let dono: Ator;
let gerente: Ator;
let supervisor: Ator;
let caixa: Ator;
let atendente: Ator;
let cozinheira: Ator;
const sufixo = randomUUID().slice(0, 6).replace(/\d/g, "x");
let pedidoSalao: number;
let pedidoDelivery: number;

const buscar = (a: Ator, q: string) => buscarNaGestao(db, a, { q });
const grupo = (r: RespostaDaBusca, codigo: string) => r.grupos.find((g) => g.codigo === codigo)?.itens ?? [];
const titulos = (r: RespostaDaBusca, codigo: string) => grupo(r, codigo).map((i) => i.titulo);

/** Todos os textos com "R$" na resposta. */
const comReais = (r: RespostaDaBusca) => JSON.stringify(r).match(/R\$/g) ?? [];

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  dono = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  caixa = await atorDoCargo(db, "caixa");
  atendente = await atorDoCargo(db, "atendente");
  cozinheira = await atorDoCargo(db, "cozinheira");
  // Uma pessoa, um preparo e dois pedidos (salão e delivery) com nome próprio deste teste.
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Zelia Busca ${sufixo}`, login: `busca.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "atendente" });
  await sql`INSERT INTO ficha (tipo, nome, unidade_rendimento) VALUES ('preparo', ${`Molho Busca ${sufixo}`}, 'g')`.execute(db);
  const produto = (await sql<{ id: number }>`SELECT id FROM produto ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  const pedido = async (canal: "loja" | "delivery") => {
    const p = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) VALUES (${gerente.unidadeId}, 'balcao', 'Cliente busca', ${canal}, ${gerente.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${p}, 1, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, unitario_centavos, total_centavos, preco)
      VALUES (${r}, ${produto}, 1, ${gerente.usuarioId}, 2590, 2590, '{}'::jsonb)`.execute(db);
    await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${gerente.usuarioId}, enviada_em = now() WHERE id = ${r}`.execute(db);
    return p;
  };
  pedidoSalao = await pedido("loja");
  pedidoDelivery = await pedido("delivery");
});
afterAll(async () => {
  await db.destroy();
});

describe("telas: só as do menu do cargo", () => {
  it("gerente acha Fechamentos do caixa e o Cofre; o supervisor e o caixa, não", async () => {
    expect(titulos(await buscar(gerente, "fechamento"), "telas")).toContain("Fechamentos do caixa");
    expect(titulos(await buscar(gerente, "cofre"), "telas")).toContain("Cofre");
    for (const a of [supervisor, caixa]) {
      const r = await buscar(a, "fechamento");
      expect(titulos(r, "telas"), a.cargoAtivo!).not.toContain("Fechamentos do caixa");
      expect(titulos(await buscar(a, "cofre"), "telas"), a.cargoAtivo!).toEqual([]);
    }
  });

  it("o gerente (não sócio) não acha Faturamento nem Contas; o sócio investidor acha", async () => {
    expect(titulos(await buscar(gerente, "faturamento"), "telas")).toEqual([]);
    expect(titulos(await buscar(dono, "faturamento"), "telas")).toContain("Faturamento");
  });

  it("cargos de função acham as telas do menu deles", async () => {
    const motoboy = await atorDoCargo(db, "motoboy");
    const caminhos = async (a: Ator, q: string) => grupo(await buscar(a, q), "telas").map((t) => t.caminho);
    expect(await caminhos(atendente, "novo pedido")).toContain("/atendimento/novo-pedido");
    expect(await caminhos(motoboy, "entregas")).toContain("/entregas");
    // "Produção" é o nome do aplicativo: a cozinheira acha a Visão geral dele.
    expect(await caminhos(cozinheira, "producao")).toContain("/producao");
    expect(await caminhos(caixa, "inicio do turno")).toContain("/caixa");
    // E só as do menu dela: o atendente não acha o Início do turno do caixa, o motoboy não acha Novo pedido.
    expect(await caminhos(atendente, "inicio do turno")).not.toContain("/caixa");
    expect(await caminhos(motoboy, "novo pedido")).not.toContain("/atendimento/novo-pedido");
  });

  it("caixa: as telas do aplicativo dele (Receber), sem acento e em qualquer ordem", async () => {
    const r = await buscar(caixa, "RECEBER");
    expect(grupo(r, "telas").map((t) => t.caminho)).toContain("/caixa/receber");
  });
});

describe("telas pelos nomes de antes (conferência final da 0042): Configurações, Cargos e Minha conta", () => {
  const caminhos = async (a: Ator, q: string) => grupo(await buscar(a, q), "telas").map((t) => t.caminho);

  it("o gerente acha cada seção de Configurações pelo nome antigo e pelo que tem nela", async () => {
    expect(await caminhos(gerente, "turnos")).toContain("/configuracoes?secao=loja&tela=turnos");
    expect(await caminhos(gerente, "estações")).toContain("/configuracoes?secao=cozinha&tela=estacoes");
    expect(await caminhos(gerente, "preços no site")).toContain("/configuracoes?secao=cardapio&tela=precos-site");
    expect(await caminhos(gerente, "ajustes do caixa")).toContain("/configuracoes?secao=caixa&tela=caixa");
    expect(await caminhos(gerente, "tolerancia")).toContain("/configuracoes?secao=caixa&tela=caixa");
    expect(await caminhos(gerente, "tipos de produção")).toContain("/configuracoes?secao=cozinha&tela=tipos-producao");
    expect(await caminhos(gerente, "feriado")).toContain("/configuracoes?secao=loja&tela=horarios");
    // Loja online (E26, decisão 0051): pela taxa e pelo bairro; o supervisor (sem delivery.configurar) não acha.
    expect(await caminhos(gerente, "taxa de entrega")).toContain("/configuracoes?secao=loja-online&tela=loja-online");
    expect(await caminhos(gerente, "bairros")).toContain("/configuracoes?secao=loja-online&tela=loja-online");
    expect(await caminhos(supervisor, "loja online")).not.toContain("/configuracoes?secao=loja-online&tela=loja-online");
  });

  it("Cargos e permissões levam à aba Cargos de Funcionários (quem tem usuarios.ver); o caixa não acha", async () => {
    expect(await caminhos(gerente, "cargos")).toContain("/funcionarios?aba=cargos");
    expect(await caminhos(gerente, "permissões")).toContain("/funcionarios?aba=cargos");
    expect(await caminhos(supervisor, "permissoes")).toContain("/funcionarios?aba=cargos");
    expect(await caminhos(caixa, "cargos")).not.toContain("/funcionarios?aba=cargos");
    expect(await caminhos(atendente, "permissoes")).not.toContain("/funcionarios?aba=cargos");
  });

  it("Minha conta: qualquer pessoa com cargo acha", async () => {
    for (const a of [gerente, caixa, atendente, cozinheira]) expect(await caminhos(a, "minha conta"), a.cargoAtivo!).toContain("/minha-conta");
  });

  it("Ligar minha conta da loja online: os funcionários acham; o contador externo, não (decisão 0062, H7)", async () => {
    for (const a of [gerente, caixa, atendente, cozinheira]) expect(await caminhos(a, "loja online"), a.cargoAtivo!).toContain("/minha-conta/loja-online");
    const contador = await atorDoCargo(db, "contador");
    expect(await caminhos(contador, "loja online")).not.toContain("/minha-conta/loja-online");
    expect(await caminhos(contador, "ligar minha conta")).not.toContain("/minha-conta/loja-online");
    // Minha conta continua.
    expect(await caminhos(contador, "minha conta")).toContain("/minha-conta");
  });

  it("a mesma permissão da tela de destino: o supervisor não acha Turnos nem Ajustes do caixa; o caixa, nenhuma Configuração", async () => {
    expect(await caminhos(supervisor, "turnos")).not.toContain("/configuracoes?secao=loja&tela=turnos");
    expect(await caminhos(supervisor, "ajustes do caixa")).not.toContain("/configuracoes?secao=caixa&tela=caixa");
    expect(await caminhos(supervisor, "estações")).toContain("/configuracoes?secao=cozinha&tela=estacoes");
    expect((await caminhos(caixa, "configuracoes")).filter((c) => c.startsWith("/configuracoes"))).toEqual([]);
    expect((await caminhos(atendente, "turnos")).filter((c) => c.startsWith("/configuracoes"))).toEqual([]);
  });

  it("a seção Nota fiscal (E20, decisão 0048): o sócio acha; o gerente (sem fiscal.configurar) não, mas acha a lista das notas", async () => {
    expect(await caminhos(dono, "nota fiscal")).toContain("/configuracoes?secao=fiscal&tela=fiscal");
    expect(await caminhos(dono, "prazo cancelamento")).toContain("/configuracoes?secao=fiscal&tela=fiscal");
    expect(await caminhos(gerente, "nota fiscal")).not.toContain("/configuracoes?secao=fiscal&tela=fiscal");
    expect(await caminhos(gerente, "notas fiscais")).toContain("/notas-fiscais");
  });

  it("a seção Empresa (E31 PR 2, decisão 0082): o sócio acha pela razão social ou pelo CNPJ; o gerente (sem configuracao.gerenciar), não", async () => {
    expect(await caminhos(dono, "cnpj")).toContain("/configuracoes?secao=empresa&tela=empresa");
    expect(await caminhos(dono, "razao social")).toContain("/configuracoes?secao=empresa&tela=empresa");
    expect(await caminhos(gerente, "cnpj")).not.toContain("/configuracoes?secao=empresa&tela=empresa");
  });
});

describe("produtos, fichas e pessoas: com a ação de cada tela", () => {
  it("produtos e fichas: quem tem cadastros.ver (cozinheira, gerente); o atendente e o caixa, não", async () => {
    expect(titulos(await buscar(cozinheira, "agua"), "produtos")).toContain("Água mineral 500 ml");
    expect(titulos(await buscar(gerente, `molho busca ${sufixo}`), "fichas")).toEqual([`Molho Busca ${sufixo}`]);
    for (const a of [atendente, caixa]) {
      const r = await buscar(a, "agua");
      expect(grupo(r, "produtos"), a.cargoAtivo!).toEqual([]);
      expect(grupo(await buscar(a, `molho busca ${sufixo}`), "fichas"), a.cargoAtivo!).toEqual([]);
    }
  });

  it("pessoas: quem tem usuarios.ver (gerente, supervisor); o caixa não acha pessoas", async () => {
    for (const a of [gerente, supervisor]) {
      const p = grupo(await buscar(a, `zelia ${sufixo}`), "pessoas");
      expect(p, a.cargoAtivo!).toEqual([expect.objectContaining({ titulo: `Zelia Busca ${sufixo}`, detalhe: "Atendente", caminho: "/funcionarios" })]);
      // Nada de login nem dado de acesso.
      expect(JSON.stringify(p)).not.toContain(`busca.${sufixo}`);
    }
    for (const a of [caixa, atendente, cozinheira]) {
      const r = await buscar(a, `zelia ${sufixo}`);
      expect(r.grupos.map((g) => g.codigo), a.cargoAtivo!).not.toContain("pessoas");
    }
  });

  it("o termo não vira curinga: % e _ não acham tudo", async () => {
    expect(grupo(await buscar(gerente, "%%"), "produtos")).toEqual([]);
    expect(grupo(await buscar(gerente, "__"), "pessoas")).toEqual([]);
  });
});

describe("pedidos: a mesma regra do Histórico, sem valor", () => {
  it("gerente acha o do salão e o do delivery pelo número", async () => {
    expect(grupo(await buscar(gerente, String(pedidoSalao)), "pedidos").map((p) => p.caminho)).toContain(`/historico/${pedidoSalao}`);
    expect(grupo(await buscar(gerente, `pedido ${pedidoDelivery}`), "pedidos").map((p) => p.caminho)).toEqual([`/historico/${pedidoDelivery}`]);
  });

  it("supervisor: só o do salão (o delivery não aparece)", async () => {
    expect(grupo(await buscar(supervisor, `comanda ${pedidoSalao}`), "pedidos").map((p) => p.titulo)).toEqual([`Pedido ${pedidoSalao}`]);
    expect(grupo(await buscar(supervisor, `pedido ${pedidoDelivery}`), "pedidos")).toEqual([]);
  });

  it("atendente: só os que ele atendeu (o do gerente não aparece); o caixa vê todos", async () => {
    expect(grupo(await buscar(atendente, `pedido ${pedidoSalao}`), "pedidos")).toEqual([]);
    expect(grupo(await buscar(caixa, `pedido ${pedidoSalao}`), "pedidos")).toHaveLength(1);
  });

  it("o supervisor não acha valores: nenhum R$ nos resultados (pedidos, produtos, telas e ações)", async () => {
    for (const q of [String(pedidoSalao), "x-salada", "caixa", "fechamento", "agua", "25,90", "novo"]) expect(comReais(await buscar(supervisor, q)), q).toEqual([]);
    // Ninguém recebe valor pela busca (a tela de destino mostra a quem pode).
    for (const q of [String(pedidoSalao), "x-salada"]) expect(comReais(await buscar(dono, q)), q).toEqual([]);
  });

  it("número e mesa no termo", () => {
    expect(numerosDaBusca("1245")).toEqual({ pedido: 1245, mesa: null });
    expect(numerosDaBusca("12")).toEqual({ pedido: 12, mesa: 12 });
    expect(numerosDaBusca("Mesa 4")).toEqual({ pedido: null, mesa: 4 });
    expect(numerosDaBusca("m7")).toEqual({ pedido: null, mesa: 7 });
    expect(numerosDaBusca("#88")).toEqual({ pedido: 88, mesa: null });
    expect(numerosDaBusca("comanda 9")).toEqual({ pedido: 9, mesa: null });
    expect(numerosDaBusca("x-salada")).toEqual({ pedido: null, mesa: null });
  });
});

describe("ações: só as que existem e que o cargo pode fazer", () => {
  it("o caixa acha Abrir o caixa; o gerente, não (só o caixa opera)", async () => {
    expect(titulos(await buscar(caixa, "abrir"), "acoes")).toContain("Abrir o caixa");
    expect(titulos(await buscar(gerente, "abrir caixa"), "acoes")).not.toContain("Abrir o caixa");
  });

  it("Novo produto: o gerente acha; o supervisor (só vê cadastros) não", async () => {
    expect(grupo(await buscar(gerente, "novo produto"), "acoes")).toEqual([expect.objectContaining({ titulo: "Novo produto", caminho: "/cadastros/produtos" })]);
    expect(titulos(await buscar(supervisor, "novo produto"), "acoes")).toEqual([]);
  });
});

describe("limites", () => {
  it("termo vazio, longo demais ou com campo a mais: recusado", async () => {
    expect((await erroDe(buscar(gerente, ""))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscar(gerente, "   "))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscar(gerente, "a".repeat(61)))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscarNaGestao(db, gerente, { q: "caixa", grupo: "pessoas" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(buscarNaGestao(db, gerente, { q: 123 }))).codigo).toBe("dados_invalidos");
    await expect(buscar(gerente, "a".repeat(60))).resolves.toBeTruthy();
  });

  it("uma letra só: telas e ações, sem ir ao banco", async () => {
    const r = await buscar(gerente, "x");
    expect(r.grupos.map((g) => g.codigo).filter((g) => !["telas", "acoes"].includes(g))).toEqual([]);
  });

  it(`até ${POR_GRUPO} por grupo e ${MAXIMO_DE_RESULTADOS} no total`, async () => {
    const r = await buscar(dono, "e");
    for (const g of r.grupos) expect(g.itens.length, g.codigo).toBeLessThanOrEqual(POR_GRUPO);
    const r2 = await buscar(dono, "a");
    expect(r2.grupos.flatMap((g) => g.itens).length).toBeLessThanOrEqual(MAXIMO_DE_RESULTADOS);
  });

  it(`até ${BUSCAS_POR_MINUTO} buscas por minuto por pessoa`, async () => {
    // Numa janela só do limite (minuto fixo, pelo relógio do BANCO, não o do processo), com uma pessoa nova a cada
    // tentativa (o limite é por pessoa).
    const barrada = await naMesmaJanela(db, ["minuto"], async () => {
      const login = `busca.limite.${sufixo}.${Math.floor(Math.random() * 1e6)}`;
      await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Limite ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
      const a = await atorDoCargo(db, "supervisor", login);
      for (let i = 0; i < BUSCAS_POR_MINUTO; i++) await buscar(a, "zz");
      return (await erroDe(buscar(a, "zz"))).codigo;
    }, 15);
    expect(barrada).toBe("bloqueado");
    // Outra pessoa não é afetada.
    await expect(buscar(supervisor, "zz")).resolves.toBeTruthy();
  }, 40_000);

  it("sem entrar ou sem o segundo fator: recusado", async () => {
    expect((await erroDe(buscarNaGestao(db, null, { q: "caixa" }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(buscarNaGestao(db, { ...dono, segundoFator: "pendente" }, { q: "caixa" }))).codigo).toBe("segundo_fator");
  });
});
