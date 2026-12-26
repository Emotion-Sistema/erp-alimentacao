/**
 * Lista de Produtos da gestão (decisão 0042, parte 4: a lista padrão). Contra PostgreSQL real; só dados
 * fictícios. Visões e contagens (situação de venda calculada do estoque, RC-09), custo e margem escondidos
 * de quem não tem `custos.ver`, ação em massa numa transação com auditoria, "Desfazer" (só a última, só a
 * própria, uma vez, sem passar por cima de outra mudança), permissão e limite de itens por pedido.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  acaoEmMassaNosProdutos,
  contarVisoes,
  desfazerAcaoEmMassa,
  ErroDeRegra,
  LIMITE_EM_MASSA,
  listaDeProdutosDaGestao,
  listarProdutos,
  motivoForaDeVenda,
  naVisao,
  registrarEntrada,
  salvarCategoria,
  salvarCustoDeReferencia,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  seloDaMargem,
  visoesDisponiveis,
  type Ator,
  type LinhaDaListaDeProdutos,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, nomesDoCadastro, prepararDados, procurarNaResposta } from "./apoio";

let db: Banco;
let socio: Ator; // sócio gerente: cadastros e custos
let gerente: Ator; // gerente (não sócio): cadastros e custos
let supervisor: Ator; // só vê os cadastros, sem custo
let cozinheira: Ator; // só vê os cadastros, sem custo
let atendente: Ator; // não vê cadastros
let catA: number;
let catB: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
const ids: Record<string, number> = {};

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** As linhas só dos produtos deste arquivo (outros arquivos usam o mesmo banco). */
async function minhas(ator: Ator) {
  const r = await listaDeProdutosDaGestao(db, ator);
  return { ...r, linhas: r.linhas.filter((l) => l.produto.categoriaId === catA || l.produto.categoriaId === catB) };
}
const linha = (ls: LinhaDaListaDeProdutos[], chave: string) => ls.find((l) => l.produto.id === ids[chave])!;
/** Nomes dos ativos da categoria, na ordem do cardápio. */
const ordemDa = async (categoriaId: number) => (await listarProdutos(db, socio)).filter((p) => p.ativo && p.categoriaId === categoriaId).map((p) => p.id);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  cozinheira = await atorDoCargo(db, "cozinheira");
  atendente = await atorDoCargo(db, "atendente");
  catA = (await salvarCategoria(db, socio, { nome: `Lista A ${sufixo}` })).id;
  catB = (await salvarCategoria(db, socio, { nome: `Lista B ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa L ${sufixo}`, area: "cozinha" })).id;
  // Carne: R$ 10,00 o quilo = 1 centavo por grama (custo de referência, como na tela de fichas).
  const carne = (await salvarIngrediente(db, socio, { nome: `Carne L ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await salvarCustoDeReferencia(db, socio, { ingredienteId: carne, custoCentavos: 1000, quantidade: "1000" });
  // Queijo sem estoque nenhum: o prato que usa ele fica "Sem estoque".
  const queijo = (await salvarIngrediente(db, socio, { nome: `Queijo L ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await salvarCustoDeReferencia(db, socio, { ingredienteId: queijo, custoCentavos: 1000, quantidade: "1000" });
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "5000", local: "em_uso", valorCentavos: 5000 }] });
  const produto = async (chave: string, extra: Record<string, unknown>) =>
    (ids[chave] = (await salvarProduto(db, socio, { nome: `${chave} ${sufixo}`, categoriaId: catA, tipoProducaoId: chapa, tempoPreparoMin: 10, ...extra })).id);
  // Barato: R$ 20,00, 100 g de carne = R$ 1,00 de custo (5%): margem 95%, à venda.
  await produto("Barato", { precoCentavos: 2000 });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: ids.Barato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
  // Caro: R$ 10,00, 500 g de queijo = R$ 5,00 (50%, acima do limite): margem baixa e sem estoque.
  await produto("Caro", { precoCentavos: 1000 });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: ids.Caro, receita: { rende: "1", itens: [{ ingredienteId: queijo, quantidade: "500" }] } });
  // Sem ficha: à venda (ficha ausente não limita) e na visão "Sem ficha técnica"; sem custo.
  await produto("SemFicha", { precoCentavos: 1500 });
  // Tamanhos P e G, ficha só no P: "a partir de", custo do P, mas ainda "sem ficha" (falta o G).
  await produto("Tamanhos", { precoCentavos: 1800, tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }] });
  const p = (await listarProdutos(db, socio)).find((x) => x.id === ids.Tamanhos)!;
  await salvarFicha(db, socio, { tipo: "tamanho", tamanhoId: p.tamanhos[0]!.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "90" }] } });
  // Desligado: "Vende" desligado (produto desativado).
  await produto("Desligado", { precoCentavos: 1200 });
  await salvarProduto(db, socio, { id: ids.Desligado, ativo: false });
});
afterAll(() => db.destroy());

describe("lista: visões, contagens e situação de venda (RC-09)", () => {
  it("cada produto com o preço, a ficha, a situação de cada canal e o custo da ficha", async () => {
    const { linhas, limiteCustoPb, podeVerCusto, podeGerenciar } = await minhas(socio);
    expect(podeVerCusto).toBe(true);
    expect(podeGerenciar).toBe(true);
    expect(limiteCustoPb).toBeGreaterThanOrEqual(100);
    expect(linhas).toHaveLength(5);
    const barato = linha(linhas, "Barato");
    expect(barato.preco).toEqual({ loja: 2000, delivery: 2000, aPartirNaLoja: false, aPartirNoDelivery: false });
    expect(barato.venda?.loja.situacao).toBe("disponivel");
    expect(barato.ficha).toMatchObject({ tem: true, completa: true });
    expect(barato.custo).toEqual({ custoCentavos: 100, custoParcial: false, custoPb: 500 });
    expect(seloDaMargem(barato.custo!, limiteCustoPb)).toEqual({ situacao: "ok", texto: "95%, boa" });
    const caro = linha(linhas, "Caro");
    expect(caro.venda?.loja.situacao).toBe("esgotado");
    expect(caro.venda?.delivery.situacao).toBe("esgotado");
    expect(caro.custo).toMatchObject({ custoCentavos: 500, custoPb: 5000 });
    expect(seloDaMargem(caro.custo!, limiteCustoPb)).toEqual({ situacao: "atencao", texto: "50%, baixa" });
    // Ligado e sem estoque: a lista diz o motivo; o "Vende" (ativo) continua ligado.
    expect(caro.produto.ativo).toBe(true);
    expect(motivoForaDeVenda(caro)).toBe("Não está à venda: o estoque não dá para mais nenhuma porção.");
    const tamanhos = linha(linhas, "Tamanhos");
    expect(tamanhos.preco).toMatchObject({ loja: 1800, aPartirNaLoja: true });
    expect(tamanhos.ficha).toMatchObject({ tem: false, tamanhosComFicha: 1 });
    expect(tamanhos.custo).toMatchObject({ custoCentavos: 90, custoPb: 500 });
    expect(linha(linhas, "SemFicha").custo).toEqual({ custoCentavos: null, custoParcial: false, custoPb: null });
    expect(linha(linhas, "Desligado").venda?.loja.situacao).toBe("desligado");
    expect(motivoForaDeVenda(linha(linhas, "Desligado"))).toBeNull();
  });

  it("contagem de cada visão: À venda + Fora de venda = Todos; Sem ficha e Margem baixa", async () => {
    const { linhas, limiteCustoPb } = await minhas(socio);
    expect(contarVisoes(linhas, "todos", limiteCustoPb, true)).toEqual({ todos: 5, a_venda: 3, fora_de_venda: 2, sem_ficha: 2, margem_baixa: 1 });
    expect(contarVisoes(linhas, "loja", limiteCustoPb, true)).toEqual({ todos: 5, a_venda: 3, fora_de_venda: 2, sem_ficha: 2, margem_baixa: 1 });
    const fora = linhas.filter((l) => naVisao(l, "fora_de_venda", "todos", limiteCustoPb)).map((l) => l.produto.id);
    expect(fora.sort()).toEqual([ids.Caro!, ids.Desligado!].sort());
    const semFicha = linhas.filter((l) => naVisao(l, "sem_ficha", "todos", limiteCustoPb)).map((l) => l.produto.id);
    expect(semFicha.sort()).toEqual([ids.SemFicha!, ids.Tamanhos!].sort());
    // Desligado sem ficha não entra em "Sem ficha técnica" (a tela de fichas só pede ficha dos ativos).
    expect(linha(linhas, "Desligado").ficha.tem).toBe(false);
  });

  it("o gerente (não sócio) também vê custo: a mesma ação da tela de custos (custos.ver)", async () => {
    const { linhas, podeVerCusto } = await minhas(gerente);
    expect(podeVerCusto).toBe(true);
    expect(linha(linhas, "Barato").custo?.custoCentavos).toBe(100);
  });

  it("supervisor e cozinheira: sem custo, sem margem e sem a visão Margem baixa (o servidor nem manda)", async () => {
    for (const ator of [supervisor, cozinheira]) {
      const r = await minhas(ator);
      expect(r.podeVerCusto).toBe(false);
      expect(r.podeGerenciar).toBe(false);
      expect("limiteCustoPb" in r).toBe(false);
      expect(r.linhas).toHaveLength(5);
      for (const l of r.linhas) expect("custo" in l).toBe(false);
      // Chave por chave e texto por texto (um alerta "margem_baixa" também vaza): a lista traz os produtos de outros
      // arquivos ("Na margem" do carrinho-nos-dois-canais), e os nomes do cadastro passam.
      const proibido = /^custo|custoCentavos|custoPb|limiteCustoPb|margem/i;
      expect(procurarNaResposta(await listaDeProdutosDaGestao(db, ator), proibido, { textos: true, nomesDoCadastro: await nomesDoCadastro(db) })).toEqual([]);
      expect(visoesDisponiveis(false)).not.toContain("margem_baixa");
      expect(contarVisoes(r.linhas, "todos", undefined, false)).toEqual({ todos: 5, a_venda: 3, fora_de_venda: 2, sem_ficha: 2 });
    }
  });

  it("quem não vê cadastros é recusado e fica na auditoria", async () => {
    expect((await erroDe(listaDeProdutosDaGestao(db, atendente))).codigo).toBe("sem_permissao");
    expect((await erroDe(listaDeProdutosDaGestao(db, null))).codigo).toBe("nao_autenticado");
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${atendente.usuarioId} AND acao = 'cadastros.ver' AND resultado = 'recusado'`.execute(db);
    expect(r.rows[0]!.n).toBeGreaterThan(0);
  });
});

describe("ação em massa e Desfazer", () => {
  it("tirar de venda: numa transação, cada produto auditado com autor, lote e antes/depois; desfazer volta ao lugar", async () => {
    const ordemAntes = await ordemDa(catA);
    const r = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.Barato, ids.SemFicha, ids.Desligado] });
    expect(r.acao).toBe("tirar_de_venda");
    expect(r.alterados.map((x) => x.id).sort()).toEqual([ids.Barato!, ids.SemFicha!].sort());
    expect(r.semMudanca).toBe(1); // o Desligado já estava fora
    expect(r.lote).toMatch(/^[0-9a-f-]{36}$/);
    const aud = await sql<{ alvo_id: string; usuario_id: number; ocorrido_em: Date; detalhes: Record<string, unknown> }>`
      SELECT alvo_id, usuario_id, ocorrido_em, detalhes FROM auditoria WHERE detalhes->>'lote' = ${r.lote} ORDER BY id`.execute(db);
    expect(aud.rows).toHaveLength(2);
    for (const a of aud.rows) {
      expect(a.usuario_id).toBe(socio.usuarioId);
      expect(a.ocorrido_em).toBeInstanceOf(Date);
      expect(a.detalhes).toMatchObject({ operacao: "em_massa", acaoEmMassa: "tirar_de_venda", antes: { ativo: true }, depois: { ativo: false } });
    }
    const depois = await minhas(socio);
    expect(linha(depois.linhas, "Barato").venda?.loja.situacao).toBe("desligado");

    const d = await desfazerAcaoEmMassa(db, socio, { lote: r.lote });
    expect(d.desfeitos.map((x) => x.id).sort()).toEqual([ids.Barato!, ids.SemFicha!].sort());
    // Voltaram ligados e no mesmo lugar da categoria (o reativar comum iria para o fim).
    expect(await ordemDa(catA)).toEqual(ordemAntes);
    const desf = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE detalhes->>'desfazLote' = ${r.lote} AND detalhes->>'operacao' = 'em_massa_desfazer' AND usuario_id = ${socio.usuarioId}`.execute(db);
    expect(desf.rows[0]!.n).toBe(2);
    // Uma vez só.
    expect((await erroDe(desfazerAcaoEmMassa(db, socio, { lote: r.lote }))).codigo).toBe("conflito");
  });

  it("mudar de categoria e desfazer: volta para a categoria e o lugar de antes", async () => {
    const ordemAntes = await ordemDa(catA);
    const r = await acaoEmMassaNosProdutos(db, socio, { acao: "mudar_categoria", ids: [ids.Barato, ids.Tamanhos], categoriaId: catB });
    expect(r.alterados).toHaveLength(2);
    expect((await ordemDa(catB)).sort()).toEqual([ids.Barato!, ids.Tamanhos!].sort());
    await desfazerAcaoEmMassa(db, socio, { lote: r.lote });
    expect(await ordemDa(catA)).toEqual(ordemAntes);
    expect(await ordemDa(catB)).toEqual([]);
  });

  it("pôr à venda o que já está: nada muda, sem lote para desfazer", async () => {
    const r = await acaoEmMassaNosProdutos(db, socio, { acao: "por_a_venda", ids: [ids.Barato] });
    expect(r).toMatchObject({ lote: null, alterados: [], semMudanca: 1 });
  });

  it("tudo ou nada: um produto recusado (categoria desativada) não deixa o outro mudar", async () => {
    const catC = (await salvarCategoria(db, socio, { nome: `Lista C ${sufixo}` })).id;
    const x = (await salvarProduto(db, socio, { nome: `Volta ${sufixo}`, categoriaId: catC, precoCentavos: 900, tipoProducaoId: null })).id;
    await salvarProduto(db, socio, { id: x, ativo: false });
    await salvarCategoria(db, socio, { id: catC, nome: `Lista C ${sufixo}`, ativo: false });
    const e = await erroDe(acaoEmMassaNosProdutos(db, socio, { acao: "por_a_venda", ids: [ids.Desligado, x] }));
    expect(e.codigo).toBe("dados_invalidos");
    expect(e.message).toContain(`Volta ${sufixo}`);
    expect(e.message).toContain("Nada foi alterado.");
    const linhas = (await minhas(socio)).linhas;
    expect(linha(linhas, "Desligado").produto.ativo).toBe(false);
  });

  it("desfazer: só a última ação, só a da própria pessoa, e não passa por cima de outra mudança", async () => {
    const a = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.SemFicha] });
    const b = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.Barato] });
    // A anterior não: só a última.
    expect((await erroDe(desfazerAcaoEmMassa(db, socio, { lote: a.lote }))).codigo).toBe("conflito");
    // De outra pessoa (o gerente) não acha.
    expect((await erroDe(desfazerAcaoEmMassa(db, gerente, { lote: b.lote }))).codigo).toBe("nao_encontrado");
    // Lote que não existe.
    expect((await erroDe(desfazerAcaoEmMassa(db, socio, { lote: randomUUID() }))).codigo).toBe("nao_encontrado");
    // Outra pessoa religou o Barato depois: o Desfazer recusa e nada muda.
    await salvarProduto(db, gerente, { id: ids.Barato, ativo: true });
    const c = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.Barato, ids.Tamanhos] });
    await salvarProduto(db, gerente, { id: ids.Tamanhos, ativo: true });
    const e = await erroDe(desfazerAcaoEmMassa(db, socio, { lote: c.lote }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toContain(`Tamanhos ${sufixo}`);
    expect(linha((await minhas(socio)).linhas, "Barato").produto.ativo).toBe(false);
    // Arruma para os próximos testes.
    await acaoEmMassaNosProdutos(db, socio, { acao: "por_a_venda", ids: [ids.Barato, ids.SemFicha] });
  });

  it("desfazer: a última é a de número maior, mesmo quando o número ganha uma casa (9999 antes de 10000)", async () => {
    // Pula a numeração da auditoria para depois de uma casa nova (p = 10, 100, 1000...) e grava, com o número
    // p - 1 (livre, porque a numeração pulou por cima dele), uma ação em massa de agora. A ação seguinte recebe
    // um número maior que p: em texto, "p - 1" viria depois dela e o Desfazer recusaria a última de verdade.
    const seq = (await sql<{ s: string }>`SELECT pg_get_serial_sequence('auditoria', 'id') AS s`.execute(db)).rows[0]!.s;
    const atual = Number((await sql<{ n: string }>`SELECT last_value::text AS n FROM pg_sequences WHERE schemaname || '.' || sequencename = ${seq}`.execute(db)).rows[0]!.n ?? 0);
    let p = 10;
    while (p <= atual + 1000) p *= 10;
    await sql`SELECT setval(${seq}::regclass, ${p + 5})`.execute(db);
    const anterior = randomUUID();
    const s = (await listarProdutos(db, socio)).find((x) => x.id === ids.SemFicha)!;
    await sql`INSERT INTO auditoria (id, usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes) OVERRIDING SYSTEM VALUE
      VALUES (${p - 1}, ${socio.usuarioId}, 'cadastros.gerenciar', 'permitido', 'produto', ${String(ids.SemFicha)},
        ${JSON.stringify({ operacao: "em_massa", lote: anterior, acaoEmMassa: "tirar_de_venda", lugarAntes: 1, antes: s, depois: s })}::jsonb)`.execute(db);
    const r = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.Barato] });
    const n = (await sql<{ id: string }>`SELECT id::text AS id FROM auditoria WHERE detalhes->>'lote' = ${r.lote}`.execute(db)).rows[0]!.id;
    expect(Number(n)).toBeGreaterThan(p);
    expect(String(p - 1) > n).toBe(true); // em texto, a anterior "viria depois"
    expect((await erroDe(desfazerAcaoEmMassa(db, socio, { lote: anterior }))).codigo).toBe("conflito");
    await desfazerAcaoEmMassa(db, socio, { lote: r.lote! });
    expect(linha((await minhas(socio)).linhas, "Barato").produto.ativo).toBe(true);
  });

  it("desfazer: a janela é de 10 minutos (uma ação em massa de 11 minutos atrás é recusada)", async () => {
    const antiga = randomUUID();
    const p = (await listarProdutos(db, socio)).find((x) => x.id === ids.Barato)!;
    await sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes, ocorrido_em)
      VALUES (${socio.usuarioId}, 'cadastros.gerenciar', 'permitido', 'produto', ${String(ids.Barato)},
        ${JSON.stringify({ operacao: "em_massa", lote: antiga, acaoEmMassa: "tirar_de_venda", lugarAntes: 1, antes: p, depois: { ...p, ativo: false } })}::jsonb,
        now() - interval '11 minutes')`.execute(db);
    const e = await erroDe(desfazerAcaoEmMassa(db, socio, { lote: antiga }));
    expect(e.codigo).toBe("nao_encontrado");
    expect(e.message).toContain("10 minutos");
    expect(linha((await minhas(socio)).linhas, "Barato").produto.ativo).toBe(true);
  });

  it("dois Desfazer ao mesmo tempo: um desfaz e o outro dá conflito (uma volta só, auditada uma vez)", async () => {
    const r = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.SemFicha, ids.Barato] });
    const [a, b] = await Promise.allSettled([desfazerAcaoEmMassa(db, socio, { lote: r.lote }), desfazerAcaoEmMassa(db, socio, { lote: r.lote })]);
    const certos = [a, b].filter((x) => x.status === "fulfilled");
    const recusados = [a, b].filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(certos).toHaveLength(1);
    expect(recusados).toHaveLength(1);
    expect(recusados[0]!.reason).toBeInstanceOf(ErroDeRegra);
    expect((recusados[0]!.reason as ErroDeRegra).codigo).toBe("conflito");
    const n = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE detalhes->>'desfazLote' = ${r.lote}`.execute(db);
    expect(n.rows[0]!.n).toBe(2); // um registro por produto, de um Desfazer só
    const ls = (await minhas(socio)).linhas;
    expect(linha(ls, "Barato").produto.ativo).toBe(true);
    expect(linha(ls, "SemFicha").produto.ativo).toBe(true);
  });

  it("desfazer: alguém desligou e religou depois (o valor é o mesmo, mas há gravação depois do lote): conflito", async () => {
    const r = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.Barato] });
    await salvarProduto(db, gerente, { id: ids.Barato, ativo: true });
    await salvarProduto(db, gerente, { id: ids.Barato, ativo: false });
    const e = await erroDe(desfazerAcaoEmMassa(db, socio, { lote: r.lote }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toContain(`Barato ${sufixo}`);
    expect(e.message).toContain("nada foi desfeito");
    expect(linha((await minhas(socio)).linhas, "Barato").produto.ativo).toBe(false);
    const desf = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE detalhes->>'desfazLote' = ${r.lote}`.execute(db);
    expect(desf.rows[0]!.n).toBe(0);
    await salvarProduto(db, socio, { id: ids.Barato, ativo: true });
  });

  it("desfazer Tirar de venda depois de mudar de categoria: conflito, e o produto fica onde está (sem o lugar da categoria antiga)", async () => {
    const r = await acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [ids.Barato] });
    await salvarProduto(db, gerente, { id: ids.Barato, categoriaId: catB });
    const ordemB = await ordemDa(catB);
    const e = await erroDe(desfazerAcaoEmMassa(db, socio, { lote: r.lote }));
    expect(e.codigo).toBe("conflito");
    const p = linha((await minhas(socio)).linhas, "Barato").produto;
    expect(p).toMatchObject({ ativo: false, categoriaId: catB });
    expect(await ordemDa(catB)).toEqual(ordemB);
    // Arruma para os próximos testes: volta à categoria A e à venda.
    await salvarProduto(db, socio, { id: ids.Barato, categoriaId: catA });
    await salvarProduto(db, socio, { id: ids.Barato, ativo: true });
  });

  it("permissão: quem só vê não faz nem desfaz; a recusa fica na auditoria", async () => {
    for (const ator of [supervisor, cozinheira, atendente]) {
      expect((await erroDe(acaoEmMassaNosProdutos(db, ator, { acao: "tirar_de_venda", ids: [ids.Barato] }))).codigo).toBe("sem_permissao");
      expect((await erroDe(desfazerAcaoEmMassa(db, ator, { lote: randomUUID() }))).codigo).toBe("sem_permissao");
    }
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${supervisor.usuarioId} AND acao = 'cadastros.gerenciar' AND resultado = 'recusado'`.execute(db);
    expect(r.rows[0]!.n).toBeGreaterThanOrEqual(2);
    expect(linha((await minhas(socio)).linhas, "Barato").produto.ativo).toBe(true);
  });

  it("limite e formato: até 100 produtos, sem repetir, categoria só para mudar de categoria, nada a mais", async () => {
    const muitos = Array.from({ length: LIMITE_EM_MASSA + 1 }, (_, i) => i + 1);
    expect(LIMITE_EM_MASSA).toBe(100);
    for (const dados of [
      { acao: "tirar_de_venda", ids: muitos },
      { acao: "tirar_de_venda", ids: [] },
      { acao: "tirar_de_venda", ids: [ids.Barato, ids.Barato] },
      { acao: "mudar_categoria", ids: [ids.Barato] },
      { acao: "tirar_de_venda", ids: [ids.Barato], categoriaId: catB },
      { acao: "ajustar_preco", ids: [ids.Barato] },
      { acao: "tirar_de_venda", ids: [ids.Barato], precoCentavos: 1 },
      { acao: "tirar_de_venda", ids: [1.5] },
      null,
    ])
      expect((await erroDe(acaoEmMassaNosProdutos(db, socio, dados))).codigo).toBe("dados_invalidos");
    expect((await erroDe(desfazerAcaoEmMassa(db, socio, { lote: "nada" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(acaoEmMassaNosProdutos(db, socio, { acao: "tirar_de_venda", ids: [2_000_000_000] }))).codigo).toBe("nao_encontrado");
    expect(linha((await minhas(socio)).linhas, "Barato").produto.ativo).toBe(true);
  });
});
