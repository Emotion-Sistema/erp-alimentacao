/**
 * Comanda pela mesa com o QR Code (E13 parte 3; RC-20; decisão 0034). Contra PostgreSQL real, só
 * dados fictícios. Critérios: o celular só marca com a comanda aberta, só mexe no que é dele, trava
 * no "Confirmar com o atendente" (antes "Encerrei"), nunca envia; o envio do atendente baixa uma vez; código ou sessão inválidos não gravam.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  avisarChamadoCaladoDoCelular,
  CHAMADO_REFORCO_MINUTOS,
  CHAMADO_URGENTE_MINUTOS,
  CONTA_SEM_ENTRAR_SEGUNDOS,
  estadoDaMesaPublica,
  reforcarChamadoDoAviso,
  reforcarChamados,
  avisarChamadosCalados,
  caixaDeAvisos,
  chamarPelaMesa,
  desfazerResolucao,
  CHAMADO_DO_CELULAR_MINUTOS,
  resolverAviso,
  situacaoNaMesa,
  conferirEstoque,
  cuidarDoCelular,
  encerrarPelaMesa,
  ENTRADAS_POR_MINUTO_NA_COMANDA,
  entrarNaMesa,
  enviarRodada,
  estoqueDoItem,
  gerarQrDaMesa,
  lancarItem,
  lancarPelaMesa,
  limitarRequisicoes,
  marcarAcabou,
  mesasOcupadas,
  mudarPelaMesa,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tirarPelaMesa,
  verMesaPublica,
  verPedido,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, dadosPessoaisNaResposta, naMesmaJanela, prepararDados } from "./apoio";
import { comboComOLanche, produtoComDoisMolhos } from "./caso-dois-molhos";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
let cozinheira: Ator;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `qr-${randomUUID()}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  cozinheira = await atorDoCargo(db, "cozinheira");
  cat = (await salvarCategoria(db, gerente, { nome: `QR ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa QR ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

const produto = async (preco: number) =>
  (await salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: preco, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;

async function pratoComEstoque(preco: number, estoque: string) {
  const ing = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ing, quantidade: estoque, local: "em_uso", valorCentavos: 1000 }] });
  const id = await produto(preco);
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: ing, quantidade: "100" }] } });
  return { id, ing };
}

/** Mesa livre (fecha o que estiver aberto, como o caixa faria) com QR novo. */
/** Um minuto do futuro para o relógio das entradas por minuto da comanda (o mesmo `agora` dos testes do limite). */
const minutoDoFuturo = (n: number) => new Date(Date.UTC(2097, 0, 1, 0, 0, 30) + n * 60_000);

async function mesaComQr(mesa: string) {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${mesa} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  return (await gerarQrDaMesa(db, supervisor, { mesa })).codigo;
}

describe("QR da mesa", () => {
  it("supervisor gera; atendente não; gerar de novo troca o código e derruba o antigo e seus celulares", async () => {
    expect((await erroDe(gerarQrDaMesa(db, atendente, { mesa: "m3" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(gerarQrDaMesa(db, supervisor, { mesa: "m999" }))).codigo).toBe("nao_encontrado");
    const codigo = await mesaComQr("m3");
    expect(codigo).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const guardado = await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_qr WHERE resumo = convert_to(${codigo}, 'UTF8')`.execute(db);
    expect(guardado.rows[0]!.n).toBe(0); // só o resumo fica no banco
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m3" });
    const { segredo } = await entrarNaMesa(db, codigo, {});
    expect((await verMesaPublica(db, codigo, segredo)).eu).not.toBeNull();
    const novo = (await gerarQrDaMesa(db, supervisor, { mesa: "m3" })).codigo;
    expect((await erroDe(verMesaPublica(db, codigo, segredo))).codigo).toBe("nao_encontrado");
    expect((await verMesaPublica(db, novo, segredo)).eu).toBeNull();
    expect((await erroDe(lancarPelaMesa(db, novo, segredo, { chave: chave(), produtoId: await produto(100), quantidade: 1 }))).codigo).toBe("nao_autenticado");
    expect(pedidoId).toBeGreaterThan(0);
  });

  it("código errado, mesa sem comanda: nada é gravado e a página diz o que fazer", async () => {
    for (const c of ["", "abc", "x".repeat(32), null, 5]) expect((await erroDe(verMesaPublica(db, c, null))).codigo).toBe("nao_encontrado");
    const codigo = await mesaComQr("m5");
    const v = await verMesaPublica(db, codigo, null);
    expect(v).toMatchObject({ mesa: "Mesa 5", aberta: false, eu: null, naComanda: [] });
    expect(v.cardapio.length).toBeGreaterThan(0);
    expect((await erroDe(entrarNaMesa(db, codigo, {}))).message).toMatch(/Chame o atendente/);
    // Chamar funciona sem comanda (avisa o atendente).
    await chamarPelaMesa(db, codigo, null, { motivo: "outro" });
    const a = await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'mesa.chamado' ORDER BY id DESC LIMIT 1`.execute(db);
    expect(a.rows[0]!.texto).toMatch(/Mesa 5: um cliente chamou o atendente/);
  });
});

describe("cada celular é um cliente", () => {
  it("marca, muda e tira só o que é dele; toque repetido grava uma vez; a página não mostra funcionário", async () => {
    const codigo = await mesaComQr("m6");
    const prato = await produto(1500);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m6" });
    const ana = await entrarNaMesa(db, codigo, { nome: "Ana" });
    const outro = await entrarNaMesa(db, codigo, {});
    expect([ana.numero, outro.numero]).toEqual([1, 2]);
    const k = chave();
    const r = await Promise.all([1, 2, 3].map(() => lancarPelaMesa(db, codigo, ana.segredo, { chave: k, produtoId: prato, quantidade: 2 })));
    expect(new Set(r.map((x) => x.itemId)).size).toBe(1);
    const item = r[0]!.itemId;
    const g = await sql<{ origem: string; lancado_por: number | null; cliente: string }>`SELECT origem, lancado_por, cliente FROM pedido_item WHERE id = ${item}`.execute(db);
    expect(g.rows[0]).toEqual({ origem: "cliente", lancado_por: null, cliente: "Ana" });
    await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
    // O outro celular não mexe no item da Ana (responde como se não existisse).
    expect((await erroDe(mudarPelaMesa(db, codigo, outro.segredo, { itemId: item, quantidade: 5 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(tirarPelaMesa(db, codigo, outro.segredo, { itemId: item }))).codigo).toBe("nao_encontrado");
    expect((await mudarPelaMesa(db, codigo, ana.segredo, { itemId: item, quantidade: 3, observacao: "Sem cebola" })).quantidade).toBe(3);
    const vista = await verMesaPublica(db, codigo, outro.segredo);
    expect(vista.eu).toMatchObject({ rotulo: "Cliente 2", encerrou: false });
    expect(vista.naComanda.map((i) => [i.de, i.quantidade, i.meu])).toEqual([["Ana", 3, false], ["Atendente", 1, false]]);
    const json = JSON.stringify(vista);
    // O nome e o login do atendente: valor por valor, não texto na resposta inteira (o cardápio traz nomes de produtos criados
    // por outros arquivos de teste, como o "Entregue atendente" do PR 426); fora do cardápio, nem dentro de outro texto.
    expect(dadosPessoaisNaResposta(vista, { iguais: [atendente.nome, atendente.login] })).toEqual([]);
    expect(dadosPessoaisNaResposta({ ...vista, cardapio: [] }, { contem: [atendente.nome] })).toEqual([]);
    // Pelos nomes dos campos (nomes de produtos de outros testes podem ter qualquer palavra).
    const campos = new Set(json.match(/"[A-Za-z_]+":/g));
    for (const proibido of ["custo", "ficha", "porcoes", "lancadoPor", "usuario"]) expect([...campos].some((c) => c.toLowerCase().includes(proibido.toLowerCase()))).toBe(false);
    // A comanda do atendente mostra o celular e de quem é o item.
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes.map((x) => x.rotulo)).toEqual(["Ana", "Cliente 2"]);
    expect(c.rodadas[0]!.itens.find((i) => i.id === item)).toMatchObject({ origem: "cliente", lancadoPor: "Ana" });
    await tirarPelaMesa(db, codigo, ana.segredo, { itemId: item });
    expect(await tirarPelaMesa(db, codigo, ana.segredo, { itemId: item })).toEqual({ itemId: item });
  });

  it("\"Confirmar com o atendente\" (antes Encerrei) trava o celular e avisa (informativo, sem bipe); Voltar destrava; o envio do atendente baixa uma vez e libera para pedir mais", async () => {
    const codigo = await mesaComQr("m9");
    const prato = await pratoComEstoque(2000, "1000");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m9" });
    const cel = await entrarNaMesa(db, codigo, {});
    const out = await entrarNaMesa(db, codigo, { nome: "Bia" });
    expect((await erroDe(encerrarPelaMesa(db, codigo, cel.segredo))).codigo).toBe("dados_invalidos");
    const { itemId, rodadaId } = await lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato.id, quantidade: 1 });
    const dela = await lancarPelaMesa(db, codigo, out.segredo, { chave: chave(), produtoId: prato.id, quantidade: 2 });
    await Promise.all([encerrarPelaMesa(db, codigo, cel.segredo), encerrarPelaMesa(db, codigo, cel.segredo)]);
    const avisos = await sql<{ prioridade: string; texto: string }>`SELECT prioridade, texto FROM aviso WHERE tipo = 'mesa.cliente_encerrou' AND (dados->>'pedidoId')::int = ${pedidoId}`.execute(db);
    expect(avisos.rows).toEqual([{ prioridade: "informativo", texto: expect.stringMatching(/^Mesa 9( \(.*\))?: Cliente 1 pediu para confirmar o pedido com o atendente\.$/) }]);
    // A faixa do atendente e o mapa leem quem pediu para confirmar.
    const ocupada = (await mesasOcupadas(db, atendente)).find((m) => m.pedidoId === pedidoId)!;
    expect(ocupada).toMatchObject({ nome: expect.stringMatching(/^Mesa 9/), paraConfirmar: [{ sessaoId: expect.any(Number), rotulo: "Cliente 1", desde: expect.any(String) }] });
    expect((await erroDe(lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato.id, quantidade: 1 }))).message).toMatch(/pediu para confirmar com o atendente/);
    expect((await erroDe(mudarPelaMesa(db, codigo, cel.segredo, { itemId, quantidade: 4 }))).message).toMatch(/pediu para confirmar com o atendente/);
    expect((await erroDe(tirarPelaMesa(db, codigo, cel.segredo, { itemId }))).message).toMatch(/pediu para confirmar com o atendente/);
    let c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes.map((x) => [x.rotulo, x.encerrou])).toEqual([["Cliente 1", true], ["Bia", false]]);
    // Voltar ao cardápio: destrava só este celular.
    const s1 = c.clientes[0]!.sessaoId;
    await cuidarDoCelular(db, atendente, "voltou", { pedidoId, sessaoId: s1 });
    expect((await mudarPelaMesa(db, codigo, cel.segredo, { itemId, quantidade: 2 })).quantidade).toBe(2);
    await encerrarPelaMesa(db, codigo, cel.segredo);
    // O atendente envia só o cliente conferido (por partes), duas vezes: uma baixa.
    const envio = { pedidoId, rodadaId, itens: [itemId] };
    await Promise.all([enviarRodada(db, atendente, envio), enviarRodada(db, atendente, envio)]);
    expect((await estoqueDoItem(db, gerente, { ingredienteId: prato.ing })).total).toBe("800");
    c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes.map((x) => x.encerrou)).toEqual([false, false]);
    // O item da Bia ficou para depois e continua sendo dela.
    const copia = c.rodadas[1]!.itens[0]!;
    expect(copia).toMatchObject({ sessaoId: c.clientes[1]!.sessaoId, quantidade: 2 });
    expect((await mudarPelaMesa(db, codigo, out.segredo, { itemId: copia.id, quantidade: 1 })).quantidade).toBe(1);
    expect(dela.itemId).not.toBe(copia.id);
    // Enviado: o celular não muda mais (recusado no servidor).
    expect((await erroDe(mudarPelaMesa(db, codigo, cel.segredo, { itemId, quantidade: 1 }))).message).toMatch(/já foi para a cozinha/);
    const v = await verMesaPublica(db, codigo, cel.segredo);
    expect(v.naCozinha).toMatchObject([{ quantidade: 2, de: "Você", meu: true, totalCentavos: 4000 }]);
    expect(v.meuTotalCentavos).toBe(4000);
    // Pode pedir mais (nova rodada).
    await lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato.id, quantidade: 1 });
  });

  it("item que acabou não entra; mesa fechada, celular tirado ou fora da mesa: recusado", async () => {
    const codigo = await mesaComQr("m3");
    const prato = await produto(900);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m3" });
    const cel = await entrarNaMesa(db, codigo, {});
    const out = await entrarNaMesa(db, codigo, {});
    await marcarAcabou(db, cozinheira, { produtoId: prato });
    expect((await erroDe(lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato, quantidade: 1 }))).codigo).toBe("conflito");
    const outro = await produto(500);
    for (const ruim of [null, "", "y".repeat(32)]) expect((await erroDe(lancarPelaMesa(db, codigo, ruim, { chave: chave(), produtoId: outro, quantidade: 1 }))).codigo).toBe("nao_autenticado");
    // Atendente tira um celular da mesa.
    const c = await verPedido(db, atendente, pedidoId);
    await cuidarDoCelular(db, atendente, "removida", { pedidoId, sessaoId: c.clientes[1]!.sessaoId });
    expect((await erroDe(lancarPelaMesa(db, codigo, out.segredo, { chave: chave(), produtoId: outro, quantidade: 1 }))).codigo).toBe("nao_autenticado");
    expect((await verPedido(db, atendente, pedidoId)).clientes).toHaveLength(1);
    // Caixa fecha a mesa: o celular sai.
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db);
    expect((await erroDe(lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: outro, quantidade: 1 }))).codigo).toBe("nao_autenticado");
    expect((await verMesaPublica(db, codigo, cel.segredo)).aberta).toBe(false);
    // Quem não lança pedido não cuida de celular.
    expect((await erroDe(cuidarDoCelular(db, cozinheira, "voltou", { pedidoId, sessaoId: c.clientes[0]!.sessaoId }))).codigo).toBe("sem_permissao");
  });

  it("chamar o atendente: um aviso por motivo até ser atendido", async () => {
    const codigo = await mesaComQr("m5");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m5" });
    const cel = await entrarNaMesa(db, codigo, { nome: "Caio" });
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado'`.execute(db)).rows[0]!.n;
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" });
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" });
    let c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes[0]!.chamou).toBe("conta");
    await cuidarDoCelular(db, atendente, "atendido", { pedidoId, sessaoId: c.clientes[0]!.sessaoId });
    c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes[0]!.chamou).toBeNull();
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" });
    const depois = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado'`.execute(db)).rows[0]!.n;
    expect(depois - antes).toBe(2);
    expect((await erroDe(chamarPelaMesa(db, codigo, cel.segredo, { motivo: "x" }))).codigo).toBe("dados_invalidos");
  });

  it("G4, item 20: trocar o motivo antes de ser atendido avisa no máximo 1 vez por celular a cada CHAMADO_DO_CELULAR_MINUTOS; o motivo novo fica na comanda", async () => {
    expect(CHAMADO_DO_CELULAR_MINUTOS).toBe(2);
    const codigo = await mesaComQr("m5");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m5" });
    const cel = await entrarNaMesa(db, codigo, { nome: "Duda" });
    const outro = await entrarNaMesa(db, codigo, { nome: "Enzo" });
    const sessaoDe = async (rotulo: string) => (await verPedido(db, atendente, pedidoId)).clientes.find((c) => c.rotulo === rotulo)!;
    const sessaoId = (await sessaoDe("Duda")).sessaoId;
    const avisos = async (id: number) =>
      (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'sessaoId' = ${String(id)} ORDER BY id`.execute(db)).rows.map((r) => r.texto);
    const agora = new Date((await sql<{ t: Date }>`SELECT now() AS t`.execute(db)).rows[0]!.t);
    const depoisDe = (min: number) => new Date(agora.getTime() + min * 60_000);
    // conta, ajustar, outro, conta de novo: um aviso só (o primeiro); as trocas ficam gravadas.
    for (const motivo of ["conta", "ajustar", "outro", "conta"] as const) await chamarPelaMesa(db, codigo, cel.segredo, { motivo });
    expect(await avisos(sessaoId)).toHaveLength(1);
    // A última "conta" é só a repetição do motivo com aviso em aberto (a): não é gravada; a comanda mostra "outro", o último
    // chamado ainda sem aviso (que a volta dos calados avisa, regra d).
    expect((await sessaoDe("Duda")).chamou).toBe("outro");
    const eventos = await sql<{ motivo: string }>`SELECT motivo FROM mesa_sessao_evento WHERE sessao_id = ${sessaoId} AND tipo = 'chamou' ORDER BY id`.execute(db);
    expect(eventos.rows.map((e) => e.motivo)).toEqual(["conta", "ajustar", "outro"]);
    // Outro celular da mesma mesa tem a própria conta: o chamado dele avisa.
    await chamarPelaMesa(db, codigo, outro.segredo, { motivo: "ajustar" });
    expect(await avisos((await sessaoDe("Enzo")).sessaoId)).toHaveLength(1);
    // Ainda dentro dos 2 minutos: outro motivo não avisa.
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "outro" }, depoisDe(1.5));
    expect(await avisos(sessaoId)).toHaveLength(1);
    // Passados os 2 minutos do último aviso: o motivo novo avisa de novo.
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "ajustar" }, depoisDe(2.5));
    expect(await avisos(sessaoId)).toHaveLength(2);
    expect((await avisos(sessaoId)).at(-1)).toMatch(/ajustar/);
    // Depois do "Atendi", o próximo chamado avisa na hora, mesmo dentro dos 2 minutos.
    await cuidarDoCelular(db, atendente, "atendido", { pedidoId, sessaoId });
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" });
    expect(await avisos(sessaoId)).toHaveLength(3);
    // O mesmo motivo repetido continua sem aviso novo, por mais tempo que passe (até alguém tocar "Atendi").
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" }, depoisDe(30));
    expect(await avisos(sessaoId)).toHaveLength(3);
  });

  describe("G4, item 20, revisão do PR 710 (B1, L1): o pedido de conta sempre chega ao atendente", () => {
    // Um celular numa mesa aberta, e o que o atendente vê: os avisos dele e o motivo na comanda.
    async function celularNaMesa(mesa: string, nome: string) {
      const codigo = await mesaComQr(mesa);
      const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa });
      const cel = await entrarNaMesa(db, codigo, { nome });
      const sessaoId = (await verPedido(db, atendente, pedidoId)).clientes.find((c) => c.rotulo === nome)!.sessaoId;
      const avisos = async () =>
        (await sql<{ id: string; texto: string }>`SELECT a.id::text AS id, a.texto FROM aviso a WHERE a.tipo = 'mesa.chamado' AND a.dados->>'sessaoId' = ${String(sessaoId)} ORDER BY a.id`.execute(db)).rows;
      const agora = new Date((await sql<{ t: Date }>`SELECT now() AS t`.execute(db)).rows[0]!.t);
      const aos = (min: number) => new Date(agora.getTime() + min * 60_000);
      const chamar = (motivo: "ajustar" | "conta" | "outro", min?: number) => chamarPelaMesa(db, codigo, cel.segredo, { motivo }, min === undefined ? undefined : aos(min));
      // "Li e entendi" na central de alertas do atendente (não o "Atendi" da comanda).
      const liEEntendi = async (id: string) => {
        await caixaDeAvisos(db, atendente);
        await resolverAviso(db, atendente, Number(id));
      };
      return { codigo, cel, pedidoId, sessaoId, avisos, chamar, liEEntendi, aos };
    }

    it("roteiro 1: ajustar, o atendente toca 'Li e entendi', e o 'Pedir a conta' logo depois avisa (c); as insistências não repetem enquanto a conta está em aberto", async () => {
      const m = await celularNaMesa("m7", "Gina");
      expect(await m.chamar("ajustar")).toEqual({ chamou: true });
      expect(await m.avisos()).toHaveLength(1);
      await m.liEEntendi((await m.avisos())[0]!.id);
      await m.chamar("conta", 1);
      expect((await m.avisos()).map((a) => a.texto)).toEqual([expect.stringMatching(/ajustar o pedido/), expect.stringMatching(/pedir a conta/)]);
      for (const min of [1.5, 3, 10, 30]) await m.chamar("conta", min);
      expect(await m.avisos()).toHaveLength(2);
      expect((await verPedido(db, atendente, m.pedidoId)).clientes.find((c) => c.rotulo === "Gina")!.chamou).toBe("conta");
      // Resolvido o da conta também, a próxima insistência avisa de novo.
      await m.liEEntendi((await m.avisos())[1]!.id);
      await m.chamar("conta", 31);
      expect(await m.avisos()).toHaveLength(3);
    });

    it("roteiro 2 (com 'outra coisa', porque a conta agora sai sempre na hora): ajustar, outro aos 30 s (calado) e outro aos 10 min: sai um aviso com os motivos juntos", async () => {
      const m = await celularNaMesa("m8", "Hana");
      await m.chamar("ajustar");
      await m.chamar("outro", 0.5);
      expect(await m.avisos()).toHaveLength(1);
      expect((await verPedido(db, atendente, m.pedidoId)).clientes.find((c) => c.rotulo === "Hana")!.chamou).toBe("outro");
      await m.chamar("outro", 10);
      // O ajustar ainda está em aberto (ninguém tocou "Li e entendi"): vai junto (regra 3 do responsável).
      expect((await m.avisos()).map((a) => a.texto)).toEqual([expect.stringMatching(/\(ajustar o pedido\)/), expect.stringMatching(/Hana chamou o atendente \(ajustar o pedido \+ outra coisa\)/)]);
      // O outro agora tem aviso em aberto: repetir não avisa (regra 6: um chamado só).
      await m.chamar("outro", 20);
      expect(await m.avisos()).toHaveLength(2);
      // Visto só o primeiro aviso (o do ajustar sozinho), o aviso junto continua em aberto, e ele também tem o ajustar.
      await m.liEEntendi((await m.avisos())[0]!.id);
      await m.chamar("ajustar", 21);
      expect(await m.avisos()).toHaveLength(2);
    });

    it("regra 2 do responsável: 'Pedir a conta' sai SEMPRE na hora, mesmo dentro dos 2 minutos de outro aviso; repetida, um chamado só", async () => {
      const m = await celularNaMesa("m8", "Ivo");
      await m.chamar("ajustar");
      await m.chamar("outro", 0.3);
      await m.chamar("conta", 0.5);
      // A conta leva também o que estava pendente (o ajustar em aberto e o outro calado), na ordem dos toques.
      expect((await m.avisos()).map((a) => a.texto)).toEqual([expect.stringMatching(/\(ajustar o pedido\)/), expect.stringMatching(/\(ajustar o pedido \+ outra coisa \+ pedir a conta\)/)]);
      await m.chamar("conta", 0.7);
      await m.chamar("conta", 5);
      // O outro foi coberto pelo aviso da conta: a volta dos calados não o repete.
      await avisarChamadosCalados(db, m.aos(6));
      expect(await m.avisos()).toHaveLength(2);
    });

    it("(c) o aviso já resolvido não segura o próximo: o mesmo motivo depois do 'Li e entendi' avisa na hora", async () => {
      const m = await celularNaMesa("m9", "Iago");
      await m.chamar("outro");
      await m.chamar("outro");
      expect(await m.avisos()).toHaveLength(1);
      await m.liEEntendi((await m.avisos())[0]!.id);
      await m.chamar("outro");
      expect(await m.avisos()).toHaveLength(2);
      // E motivo diferente com o único aviso resolvido, dentro dos 2 minutos: também avisa.
      await m.liEEntendi((await m.avisos())[1]!.id);
      await m.chamar("ajustar", 0.5);
      expect(await m.avisos()).toHaveLength(3);
    });

    // A regra (d), revisão do PR 710, 2ª rodada: ninguém fica calado sem aviso. A volta do worker (avisarChamadosCalados).
    it("(d) roteiro do revisor (com 'outra coisa'; a conta agora sai na hora): ajustar, outro aos 30 s (calado), 'Li e entendi' no ajustar: a volta avisa o outro, uma vez", async () => {
      const m = await celularNaMesa("m7", "Lia");
      await m.chamar("ajustar");
      await m.chamar("outro", 0.5);
      expect(await m.avisos()).toHaveLength(1);
      // Com o ajustar ainda em aberto e recente, a volta não avisa (a regra b segura).
      await avisarChamadosCalados(db);
      expect(await m.avisos()).toHaveLength(1);
      await m.liEEntendi((await m.avisos())[0]!.id);
      await avisarChamadosCalados(db);
      // O ajustar já foi visto ("Li e entendi"): sai só o outro.
      expect((await m.avisos()).map((a) => a.texto)).toEqual([expect.stringMatching(/\(ajustar o pedido\)/), expect.stringMatching(/Lia chamou o atendente \(outra coisa\)/)]);
      // Idempotente: as voltas seguintes não repetem, e o toque de novo no outro também não (ele tem aviso em aberto).
      await avisarChamadosCalados(db);
      await m.chamar("outro", 5);
      await avisarChamadosCalados(db, m.aos(10));
      expect(await m.avisos()).toHaveLength(2);
      // Resolvido o aviso da conta, a volta não avisa de novo o mesmo chamado (ele já foi avisado; só um toque novo avisa).
      await m.liEEntendi((await m.avisos())[1]!.id);
      await avisarChamadosCalados(db, m.aos(11));
      expect(await m.avisos()).toHaveLength(2);
      // A corrida: uma volta que escolheu este celular antes de outra avisar (e de o atendente resolver) confere de novo sob a
      // trava e não repete.
      expect(await avisarChamadoCaladoDoCelular(db, m.sessaoId, m.aos(12))).toBe(false);
      expect(await m.avisos()).toHaveLength(2);
    });

    it("(d) o cliente não toca de novo: passados os 2 minutos do ajustar (ainda em aberto), a volta avisa o calado, com os motivos juntos", async () => {
      const m = await celularNaMesa("m8", "Malu");
      await m.chamar("ajustar");
      await m.chamar("outro", 0.5);
      await avisarChamadosCalados(db, m.aos(1.5));
      expect(await m.avisos()).toHaveLength(1);
      await avisarChamadosCalados(db, m.aos(2.5));
      expect((await m.avisos()).map((a) => a.texto)).toEqual([expect.stringMatching(/\(ajustar o pedido\)/), expect.stringMatching(/\(ajustar o pedido \+ outra coisa\)/)]);
      await avisarChamadosCalados(db, m.aos(30));
      expect(await m.avisos()).toHaveLength(2);
    });

    it("(d) o chamado calado que o atendente já atendeu na comanda, ou de celular tirado da mesa, não avisa", async () => {
      const m = await celularNaMesa("m9", "Nara");
      await m.chamar("ajustar");
      await m.chamar("outro", 0.5);
      await cuidarDoCelular(db, atendente, "atendido", { pedidoId: m.pedidoId, sessaoId: m.sessaoId });
      await avisarChamadosCalados(db, m.aos(5));
      expect(await m.avisos()).toHaveLength(1);
      // Outro celular: calado e depois tirado da mesa.
      const outro = await entrarNaMesa(db, m.codigo, { nome: "Otto" });
      await chamarPelaMesa(db, m.codigo, outro.segredo, { motivo: "ajustar" });
      await chamarPelaMesa(db, m.codigo, outro.segredo, { motivo: "outro" });
      const sessaoOtto = (await verPedido(db, atendente, m.pedidoId)).clientes.find((c) => c.rotulo === "Otto")!.sessaoId;
      await cuidarDoCelular(db, atendente, "removida", { pedidoId: m.pedidoId, sessaoId: sessaoOtto });
      await avisarChamadosCalados(db, m.aos(5));
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'sessaoId' = ${String(sessaoOtto)}`.execute(db)).rows[0]!.n).toBe(1);
    });

    it("(d) duas voltas ao mesmo tempo (dois workers) e um toque junto: 1 aviso só para o chamado calado", async () => {
      const m = await celularNaMesa("m10", "Pia");
      await m.chamar("ajustar");
      await m.chamar("outro", 0.5);
      await m.liEEntendi((await m.avisos())[0]!.id);
      await Promise.all([avisarChamadosCalados(db), avisarChamadosCalados(db), avisarChamadosCalados(db), m.chamar("outro")]);
      expect(await m.avisos()).toHaveLength(2);
    });

    it("L2: a função da 0196 conta o 'Desfazer' (o aviso volta a ficar em aberto) e o vencimento (o vencido não segura)", async () => {
      const m = await celularNaMesa("m11", "Quim");
      const abertos = async () => (await sql<{ motivo: string }>`SELECT motivo FROM mesa_chamados_em_aberto(${m.sessaoId})`.execute(db)).rows.map((r) => r.motivo);
      await m.chamar("ajustar");
      expect(await abertos()).toEqual(["ajustar"]);
      const id = (await m.avisos())[0]!.id;
      await m.liEEntendi(id);
      expect(await abertos()).toEqual([]);
      // "Desfazer" logo depois: o aviso volta a ficar em aberto (resolvido_em continua gravado; vale a última resolução).
      await desfazerResolucao(db, atendente, Number(id));
      expect(await abertos()).toEqual(["ajustar"]);
      // Um aviso do celular que já venceu não conta; um que ainda vale, conta.
      const unidade = (await sql<{ u: number }>`SELECT unidade_id AS u FROM pedido WHERE id = ${m.pedidoId}`.execute(db)).rows[0]!.u;
      const avisoDireto = (motivo: string, expira: string) =>
        sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados)
          VALUES (${unidade}, ARRAY['atendente'], 'mesa.chamado', 'teste', 'operacional', 'urgente', now() + ${expira}::interval,
            ${JSON.stringify({ mesa: "m11", motivo, pedidoId: m.pedidoId, sessaoId: m.sessaoId, chamadoId: 0 })}::jsonb)`.execute(db);
      await avisoDireto("conta", "-1 minute");
      await avisoDireto("outro", "1 hour");
      expect((await abertos()).sort()).toEqual(["ajustar", "outro"]);
    });

    // Revisão do PR 710, 3ª rodada (L1, L2, L3).
    /** Um celular com um chamado calado pronto para a volta avisar: ajustar (visto com "Li e entendi") e outro aos 30 s. */
    async function comCalado(mesa: string, nome: string) {
      const m = await celularNaMesa(mesa, nome);
      await m.chamar("ajustar");
      await m.chamar("outro", 0.5);
      await m.liEEntendi((await m.avisos())[0]!.id);
      return m;
    }

    it("L1 (3ª rodada): o chamado de antes desta versão (aviso sem chamadoId), já visto, não avisa de novo ao subir o worker novo", async () => {
      const m = await celularNaMesa("m7", "Sara");
      const unidade = (await sql<{ u: number }>`SELECT unidade_id AS u FROM pedido WHERE id = ${m.pedidoId}`.execute(db)).rows[0]!.u;
      // Como a versão de antes gravava: o chamado e o aviso na mesma transação, o aviso sem chamadoId.
      await db.transaction().execute(async (trx) => {
        await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, motivo) VALUES (${m.sessaoId}, 'chamou', 'conta')`.execute(trx);
        await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados)
          VALUES (${unidade}, ARRAY['atendente', 'supervisor'], 'mesa.chamado', 'Mesa 7: Sara chamou o atendente (pedir a conta).', 'operacional', 'urgente',
            fim_do_aviso(${unidade}, now()), ${JSON.stringify({ mesa: "m7", motivo: "conta", pedidoId: m.pedidoId, sessaoId: m.sessaoId })}::jsonb)`.execute(trx);
      });
      await m.liEEntendi((await m.avisos())[0]!.id);
      expect(await avisarChamadoCaladoDoCelular(db, m.sessaoId, m.aos(10))).toBe(false);
      await avisarChamadosCalados(db, m.aos(10));
      expect(await m.avisos()).toHaveLength(1);
    });

    it("L2 (3ª rodada): um celular vivo atrás de mais de 200 celulares mortos (comanda fechada) recebe o aviso", async () => {
      // Os mortos: 201 celulares com chamado calado numa comanda que já fechou, numa loja só deste teste.
      const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja L2 ${sufixo}`} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
      await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00')`.execute(db);
      await gerarQrDaMesa(db, { ...supervisor, unidadeId: u }, { mesa: "m1" });
      const { pedidoId } = await abrirPedido(db, { ...atendente, unidadeId: u }, { tipo: "mesa", mesa: "m1" });
      await sql`
        WITH s AS (
          INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero)
          SELECT ${pedidoId}, (SELECT max(id) FROM mesa_qr WHERE unidade_id = ${u}), decode(md5(${randomBytes(8).toString("hex")} || i) || md5(i::text), 'hex'), i
          FROM generate_series(1, 201) i RETURNING id)
        INSERT INTO mesa_sessao_evento (sessao_id, tipo, motivo) SELECT id, 'chamou', 'outro' FROM s ORDER BY id`.execute(db);
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db);
      const m = await comCalado("m8", "Tais");
      await avisarChamadosCalados(db, m.aos(1));
      expect((await m.avisos()).map((a) => a.texto)).toEqual([expect.stringMatching(/\(ajustar o pedido\)/), expect.stringMatching(/Tais chamou o atendente \(outra coisa\)/)]);
    });

    it("L3 (3ª rodada): comanda fechada, conta paga e QR trocado não avisam o chamado calado", async () => {
      const casos: [string, string, (m: Awaited<ReturnType<typeof comCalado>>) => Promise<unknown>][] = [
        ["m9", "Ugo", (m) => sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${m.pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db)],
        ["m10", "Vera", (m) => sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${m.pedidoId}, 'quitada', 0, ${gerente.usuarioId})`.execute(db)],
        ["m11", "Wil", () => gerarQrDaMesa(db, supervisor, { mesa: "m11" })],
      ];
      for (const [mesa, nome, matar] of casos) {
        const m = await comCalado(mesa, nome);
        await matar(m);
        expect(await avisarChamadoCaladoDoCelular(db, m.sessaoId, m.aos(5)), nome).toBe(false);
        expect(await m.avisos(), nome).toHaveLength(1);
      }
    });

    // O escalonamento (regras 4, 5 e 7 do responsável, 29/12/2026; migração 0199).
    const reforcosDe = async (sessaoId: number) =>
      (
        await sql<{ id: string; texto: string; prioridade: string; para_cargos: string[]; degrau: number }>`
          SELECT a.id::text AS id, a.texto, a.prioridade, a.para_cargos, (a.dados->>'degrau')::int AS degrau FROM aviso a
          WHERE a.tipo = 'mesa.chamado_reforco' AND a.dados->>'sessaoId' = ${String(sessaoId)} ORDER BY a.id`.execute(db)
      ).rows;
    const situacao = async (m: { codigo: string; cel: { segredo: string } }) => (await estadoDaMesaPublica(db, m.codigo, m.cel.segredo)).eu?.chamado ?? null;

    it("regras 4 e 5: sem resposta, aos 3 min o reforço (atendente, supervisor e gerente), aos 6 min o urgente; cada degrau uma vez só", async () => {
      expect([CHAMADO_REFORCO_MINUTOS, CHAMADO_URGENTE_MINUTOS]).toEqual([3, 6]);
      const m = await celularNaMesa("m7", "Ana R");
      await m.chamar("conta");
      const [aviso] = await sql<{ prioridade: string }>`SELECT prioridade FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'sessaoId' = ${String(m.sessaoId)}`.execute(db).then((r) => r.rows);
      // O primeiro aviso sai na hora, "normal" (bipe e notificação; H-G4-3): o urgente é o degrau 2.
      expect(aviso!.prioridade).toBe("normal");
      expect(await situacao(m)).toEqual({ situacao: "enviado", as: expect.stringMatching(/^\d\d:\d\d$/), motivos: ["conta"] });
      await reforcarChamados(db, m.aos(2.5));
      expect(await reforcosDe(m.sessaoId)).toEqual([]);
      await reforcarChamados(db, m.aos(3.5));
      await reforcarChamados(db, m.aos(4));
      let r = await reforcosDe(m.sessaoId);
      expect(r).toEqual([{ id: expect.any(String), texto: expect.stringMatching(/Ana R espera há 3 min sem resposta \(pedir a conta\)/), prioridade: "normal", para_cargos: ["atendente", "supervisor", "gerente"], degrau: 1 }]);
      expect(await situacao(m)).toMatchObject({ situacao: "reforcado" });
      await reforcarChamados(db, m.aos(6.5));
      await reforcarChamados(db, m.aos(20));
      r = await reforcosDe(m.sessaoId);
      expect(r.map((x) => [x.degrau, x.prioridade])).toEqual([[1, "normal"], [2, "urgente"]]);
      expect(r[1]!.texto).toMatch(/espera há 6 min sem resposta/);
      // A volta dos calados continua calada (o reforço não é um chamado novo).
      await avisarChamadosCalados(db, m.aos(21));
      expect(await m.avisos()).toHaveLength(1);
    });

    it("a resposta para o escalonamento: 'Li e entendi' no reforço vale para a cadeia (o cartão do chamado sai, a tela mostra 'a equipe viu')", async () => {
      const m = await celularNaMesa("m8", "Beto R");
      await m.chamar("ajustar");
      await reforcarChamados(db, m.aos(3.5));
      const [reforco] = await reforcosDe(m.sessaoId);
      await caixaDeAvisos(db, atendente);
      await resolverAviso(db, atendente, Number(reforco!.id));
      expect(await situacao(m)).toMatchObject({ situacao: "visto" });
      // Nada de degrau 2, e o aviso do chamado já não segura o próximo chamado (regra c pela cadeia).
      await reforcarChamados(db, m.aos(7));
      expect(await reforcosDe(m.sessaoId)).toHaveLength(1);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_chamados_em_aberto(${m.sessaoId})`.execute(db)).rows[0]!.n).toBe(0);
      // Para o supervisor, que não tocou em nada, o cartão do chamado aparece resolvido (pelo sistema).
      const doSupervisor = await caixaDeAvisos(db, supervisor);
      const idDoChamado = (await m.avisos())[0]!.id;
      expect(doSupervisor.find((v) => v.id === idDoChamado)?.situacao).toBe("resolvido");
    });

    it("'Li e entendi' no próprio chamado antes dos 3 min, ou 'Atendi' na comanda: nenhum reforço; depois do 'Atendi', a tela não mostra mais o chamado", async () => {
      const m = await celularNaMesa("m9", "Caio R");
      await m.chamar("outro");
      await m.liEEntendi((await m.avisos())[0]!.id);
      await reforcarChamados(db, m.aos(10));
      expect(await reforcosDe(m.sessaoId)).toEqual([]);
      const n = await celularNaMesa("m10", "Duda R");
      await n.chamar("outro");
      await cuidarDoCelular(db, atendente, "atendido", { pedidoId: n.pedidoId, sessaoId: n.sessaoId });
      await reforcarChamados(db, n.aos(10));
      expect(await reforcosDe(n.sessaoId)).toEqual([]);
      expect(await situacao(n)).toBeNull();
    });

    it("a âncora: ajustar e, passados 2 min, outro (aviso junto): um reforço só, aos 3 min do primeiro, com os motivos juntos", async () => {
      const m = await celularNaMesa("m11", "Edu R");
      await m.chamar("ajustar");
      await m.chamar("outro", 2.5);
      expect(await m.avisos()).toHaveLength(2);
      await reforcarChamados(db, m.aos(3.5));
      await reforcarChamados(db, m.aos(4));
      const r = await reforcosDe(m.sessaoId);
      expect(r.map((x) => x.texto)).toEqual([expect.stringMatching(/\(ajustar o pedido \+ outra coisa\)/)]);
    });

    it("corridas: duas voltas ao mesmo tempo (dois workers) dão um reforço só; um 'Li e entendi' no mesmo instante vem antes (nada sai)", async () => {
      const m = await celularNaMesa("m7", "Fabi R");
      await m.chamar("conta");
      await Promise.all([reforcarChamados(db, m.aos(3.5)), reforcarChamados(db, m.aos(3.5)), reforcarChamados(db, m.aos(3.5))]);
      expect(await reforcosDe(m.sessaoId)).toHaveLength(1);
      // O "Li e entendi" segurando a linha dele (como o resolverAviso faz) enquanto a volta chega: a volta espera e não manda.
      const n = await celularNaMesa("m8", "Gil R");
      await n.chamar("conta");
      const id = (await n.avisos())[0]!.id;
      await caixaDeAvisos(db, atendente);
      let soltar!: () => void;
      const solto = new Promise<void>((ok) => (soltar = ok));
      let travou!: () => void;
      const travado = new Promise<void>((ok) => (travou = ok));
      const resolver = db.transaction().execute(async (trx) => {
        await sql`SELECT 1 FROM aviso_destino WHERE aviso_id = ${id}::bigint AND usuario_id = ${atendente.usuarioId} FOR UPDATE`.execute(trx);
        travou();
        await solto;
        await sql`INSERT INTO aviso_resolucao (aviso_id, usuario_id, resolvido) VALUES (${id}::bigint, ${atendente.usuarioId}, true)`.execute(trx);
        await sql`UPDATE aviso_destino SET visto_em = coalesce(visto_em, now()), resolvido_em = coalesce(resolvido_em, greatest(now(), visto_em))
          WHERE aviso_id = ${id}::bigint AND usuario_id = ${atendente.usuarioId}`.execute(trx);
      });
      await travado;
      let terminou = false;
      const volta = reforcarChamadoDoAviso(db, id, n.aos(3.5)).then((x) => ((terminou = true), x));
      await new Promise((ok) => setTimeout(ok, 300));
      expect(terminou).toBe(false);
      soltar();
      await resolver;
      expect(await volta).toBe(false);
      expect(await reforcosDe(n.sessaoId)).toEqual([]);
    });

    it("celular tirado da mesa não é reforçado; sem ter entrado, o chamado também é (com 'um cliente')", async () => {
      const m = await celularNaMesa("m9", "Hugo R");
      await m.chamar("ajustar");
      await cuidarDoCelular(db, atendente, "removida", { pedidoId: m.pedidoId, sessaoId: m.sessaoId });
      await reforcarChamados(db, m.aos(5));
      expect(await reforcosDe(m.sessaoId)).toEqual([]);
      const codigo = await mesaComQr("m6");
      await chamarPelaMesa(db, codigo, null, { motivo: "outro" });
      // O aviso deste chamado: o da loja do teste (outros arquivos têm uma "m6" na loja deles), nascido agora.
      const id = (
        await sql<{ id: string }>`SELECT id::text FROM aviso WHERE tipo = 'mesa.chamado' AND unidade_id = ${supervisor.unidadeId} AND dados->>'mesa' = 'm6'
          AND NOT (dados ? 'sessaoId') AND criado_em > now() - interval '1 minute' ORDER BY id DESC LIMIT 1`.execute(db)
      ).rows[0]!.id;
      expect(await reforcarChamadoDoAviso(db, id, m.aos(5))).toBe(true);
      expect(await reforcarChamadoDoAviso(db, id, m.aos(5.5))).toBe(false);
      const r = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'mesa.chamado_reforco' AND (dados->>'ancoraId')::bigint = ${id}::bigint`.execute(db)).rows;
      expect(r.map((x) => x.texto)).toEqual([expect.stringMatching(/um cliente espera há 3 min sem resposta \(outra coisa\)/)]);
    });

    it("L4: sem ter entrado, 'Pedir a conta' sai na hora depois de o aviso da conta da mesma mesa (há 1 min) ser respondido; só junta os toques de 30 s", async () => {
      expect(CONTA_SEM_ENTRAR_SEGUNDOS).toBe(30);
      const codigo = await mesaComQr("m10");
      // A loja do teste (o QR é gerado pelo supervisor dela; outros arquivos têm uma "m10" na loja deles).
      const unidade = supervisor.unidadeId!;
      const conta = async (motivo: string) =>
        (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado' AND unidade_id = ${unidade} AND dados->>'mesa' = 'm10' AND dados->>'motivo' = ${motivo} AND NOT (dados ? 'sessaoId')`.execute(db)).rows[0]!.n;
      // Um aviso da conta e um de outra coisa de 1 min atrás, sem celular (como se outra pessoa tivesse chamado).
      for (const motivo of ["conta", "outro"])
        await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados, criado_em)
          VALUES (${unidade}, ARRAY['atendente'], 'mesa.chamado', 'teste', 'operacional', 'normal', now() + interval '1 hour', ${JSON.stringify({ mesa: "m10", motivo })}::jsonb, now() - interval '1 minute')`.execute(db);
      // Os avisos de antes já foram respondidos (revisão do PR 735, B2 e L3: um chamado da mesa em aberto, de qualquer motivo,
      // faria do toque novo o mesmo chamado).
      await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, visto_em, resolvido_em)
        SELECT id, ${atendente.usuarioId}, 'atendente', now(), now() FROM aviso
        WHERE tipo = 'mesa.chamado' AND unidade_id = ${unidade} AND dados->>'mesa' = 'm10' AND NOT (dados ? 'sessaoId') ON CONFLICT DO NOTHING`.execute(db);
      const antes = { conta: await conta("conta"), outro: await conta("outro") };
      // A conta sai de novo (o de antes tem mais de 30 s e foi respondido); repetida logo depois, um aviso só; outra coisa espera os 5 min.
      await chamarPelaMesa(db, codigo, null, { motivo: "conta" });
      await chamarPelaMesa(db, codigo, null, { motivo: "conta" });
      await chamarPelaMesa(db, codigo, null, { motivo: "outro" });
      expect({ conta: (await conta("conta")) - antes.conta, outro: (await conta("outro")) - antes.outro }).toEqual({ conta: 1, outro: 0 });
    });

    // Revisão do PR 735.
    it("B1: depois do urgente sem resposta, o chamado novo do mesmo celular vira a âncora e ganha os degraus dele", async () => {
      const m = await celularNaMesa("m7", "Iara R");
      await m.chamar("ajustar");
      await reforcarChamados(db, m.aos(3.5));
      await reforcarChamados(db, m.aos(6.5));
      expect((await reforcosDe(m.sessaoId)).map((r) => r.degrau)).toEqual([1, 2]);
      // Aos 10 min, sem resposta, o cliente pede a conta: o aviso dela sai na hora (regra 2)...
      await m.chamar("conta", 10);
      expect(await m.avisos()).toHaveLength(2);
      // ...e, sem resposta, ganha o reforço e o urgente dela (o ajustar, que já recebeu o urgente, não segura mais).
      await reforcarChamados(db, m.aos(4));
      await reforcarChamados(db, m.aos(7));
      await reforcarChamados(db, m.aos(20));
      const r = await reforcosDe(m.sessaoId);
      expect(r.map((x) => x.degrau)).toEqual([1, 2, 1, 2]);
      expect(r[2]!.texto).toMatch(/\(ajustar o pedido \+ pedir a conta\)/);
    });

    it("B2: sem ter entrado, 'Pedir a conta' com o aviso da conta ainda sem resposta é o mesmo chamado: 1 aviso, 1 reforço, 1 urgente; respondido, avisa de novo", async () => {
      const codigo = await mesaComQr("m9");
      const unidade = supervisor.unidadeId!;
      const contas = async () =>
        (await sql<{ id: string }>`SELECT id::text FROM aviso WHERE tipo = 'mesa.chamado' AND unidade_id = ${unidade} AND dados->>'mesa' = 'm9' AND dados->>'motivo' = 'conta' AND NOT (dados ? 'sessaoId') ORDER BY id`.execute(db)).rows.map((r) => r.id);
      // O primeiro toque há 31 s (fora da janela dos toques seguidos), como o aviso de verdade grava.
      await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados, criado_em)
        VALUES (${unidade}, ARRAY['atendente', 'supervisor'], 'mesa.chamado', 'Mesa 9: um cliente chamou o atendente (pedir a conta).', 'operacional', 'normal',
          now() + interval '1 hour', ${JSON.stringify({ mesa: "m9", motivo: "conta" })}::jsonb, now() - interval '31 seconds')`.execute(db);
      const [primeiro] = await contas();
      const agora = new Date((await sql<{ t: Date }>`SELECT now() AS t`.execute(db)).rows[0]!.t);
      const aos = (min: number) => new Date(agora.getTime() + min * 60_000);
      for (let i = 0; i < 10; i++) await chamarPelaMesa(db, codigo, null, { motivo: "conta" });
      await reforcarChamados(db, aos(3.5));
      for (let i = 0; i < 5; i++) await chamarPelaMesa(db, codigo, null, { motivo: "conta" });
      await reforcarChamados(db, aos(6.5));
      await reforcarChamados(db, aos(9));
      expect(await contas()).toEqual([primeiro]);
      const reforcos = (await sql<{ degrau: number }>`SELECT (dados->>'degrau')::int AS degrau FROM aviso WHERE tipo = 'mesa.chamado_reforco' AND (dados->>'ancoraId')::bigint = ${primeiro}::bigint ORDER BY id`.execute(db)).rows;
      expect(reforcos.map((r) => r.degrau)).toEqual([1, 2]);
      // Respondido ("Li e entendi"), o próximo toque avisa na hora.
      await caixaDeAvisos(db, atendente);
      await resolverAviso(db, atendente, Number(primeiro));
      await chamarPelaMesa(db, codigo, null, { motivo: "conta" });
      expect(await contas()).toHaveLength(2);
    });

    it("L1: o que o cliente lê é sempre de um mesmo chamado: 'registrado' com a hora e o motivo do guardado; depois o do aviso que saiu", async () => {
      const m = await celularNaMesa("m10", "Jade R");
      await m.chamar("ajustar");
      expect(await situacao(m)).toMatchObject({ situacao: "enviado", motivos: ["ajustar"] });
      await m.chamar("outro", 0.5);
      expect(await situacao(m)).toEqual({ situacao: "registrado", as: expect.stringMatching(/^\d\d:\d\d$/), motivos: ["outro"] });
      await m.liEEntendi((await m.avisos())[0]!.id);
      await avisarChamadosCalados(db, m.aos(1));
      expect(await situacao(m)).toMatchObject({ situacao: "enviado", motivos: ["outro"] });
    });

    it("L2 e L4: a resposta antiga gravada só em aviso_destino conta, e o cartão resolvido continua resolvido depois de 12 h", async () => {
      const unidade = supervisor.unidadeId!;
      const avisoCom = async (horas: number) =>
        (
          await sql<{ id: string }>`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados, criado_em)
            VALUES (${unidade}, ARRAY['atendente'], 'mesa.chamado', 'teste', 'operacional', 'normal', now() + interval '1 hour',
              ${JSON.stringify({ mesa: "m11", motivo: "outro" })}::jsonb, now() - make_interval(hours => ${horas})) RETURNING id::text AS id`.execute(db)
        ).rows[0]!.id;
      for (const horas of [0, 13]) {
        const id = await avisoCom(horas);
        // Resolvido como antes da central de alertas gravava: só a data em aviso_destino, sem aviso_resolucao.
        await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, entregue_em, visto_em, resolvido_em)
          VALUES (${id}::bigint, ${atendente.usuarioId}, 'atendente', now() - make_interval(hours => ${horas}), now() - make_interval(hours => ${horas}), now() - make_interval(hours => ${horas}))`.execute(db);
        expect((await sql<{ em: Date | null }>`SELECT mesa_chamado_respondido_em(${id}::bigint) AS em`.execute(db)).rows[0]!.em, `${horas} h`).not.toBeNull();
      }
    });

    it("L4: o aviso do chamado que já venceu não é reforçado", async () => {
      const unidade = supervisor.unidadeId!;
      const id = (
        await sql<{ id: string }>`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados, criado_em)
          VALUES (${unidade}, ARRAY['atendente'], 'mesa.chamado', 'teste', 'operacional', 'normal', now() - interval '1 minute',
            ${JSON.stringify({ mesa: "m11", motivo: "ajustar" })}::jsonb, now() - interval '5 minutes') RETURNING id::text AS id`.execute(db)
      ).rows[0]!.id;
      expect(await reforcarChamadoDoAviso(db, id)).toBe(false);
    });

    it("L5: o aviso que já passou dos 6 min sem nenhum degrau (worker parado, atualização) recebe só o urgente, uma vez", async () => {
      const m = await celularNaMesa("m11", "Kel R");
      await m.chamar("ajustar");
      await reforcarChamados(db, m.aos(7));
      await reforcarChamados(db, m.aos(8));
      const r = await reforcosDe(m.sessaoId);
      expect(r.map((x) => [x.degrau, x.prioridade])).toEqual([[2, "urgente"]]);
      expect(r[0]!.texto).toMatch(/espera há 6 min sem resposta/);
    });

    // Revisão do PR 735, 2ª rodada.
    it("L2 (2ª rodada): ajustar e outra coisa junto: um reforço só e um urgente só (o aviso junto, que já existia, fica coberto pelo urgente)", async () => {
      const m = await celularNaMesa("m7", "Lu R");
      await m.chamar("ajustar");
      await m.chamar("outro", 0.5);
      await avisarChamadosCalados(db, m.aos(2.5));
      expect(await m.avisos()).toHaveLength(2);
      for (const min of [3.5, 6.5, 9, 12, 20]) await reforcarChamados(db, m.aos(min));
      expect((await reforcosDe(m.sessaoId)).map((r) => r.degrau)).toEqual([1, 2]);
    });

    it("L3 (2ª rodada): sem ter entrado, 30 min de insistência em todos os motivos com o chamado da mesa em aberto: 1 aviso, 1 reforço e 1 urgente", async () => {
      const codigo = await mesaComQr("m8");
      const unidade = supervisor.unidadeId!;
      const daMesa = async () =>
        (await sql<{ id: string }>`SELECT id::text FROM aviso WHERE tipo = 'mesa.chamado' AND unidade_id = ${unidade} AND dados->>'mesa' = 'm8' AND NOT (dados ? 'sessaoId') AND criado_em > now() - interval '1 hour' ORDER BY id`.execute(db)).rows.map((r) => r.id);
      // O primeiro toque há 31 s (fora da janela de 30 s da conta), como o aviso de verdade grava.
      await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados, criado_em)
        VALUES (${unidade}, ARRAY['atendente', 'supervisor'], 'mesa.chamado', 'Mesa 8: um cliente chamou o atendente (pedir a conta).', 'operacional', 'normal',
          now() + interval '1 hour', ${JSON.stringify({ mesa: "m8", motivo: "conta" })}::jsonb, now() - interval '31 seconds')`.execute(db);
      const [primeiro] = await daMesa();
      const agora = new Date((await sql<{ t: Date }>`SELECT now() AS t`.execute(db)).rows[0]!.t);
      const aos = (min: number) => new Date(agora.getTime() + min * 60_000);
      const motivos = ["conta", "ajustar", "outro"] as const;
      for (const min of [1, 3.5, 5, 6.5, 10, 20, 30]) {
        for (const motivo of motivos) await chamarPelaMesa(db, codigo, null, { motivo });
        await reforcarChamados(db, aos(min));
      }
      expect(await daMesa()).toEqual([primeiro]);
      const r = (await sql<{ degrau: number }>`SELECT (dados->>'degrau')::int AS degrau FROM aviso WHERE tipo = 'mesa.chamado_reforco' AND (dados->>'ancoraId')::bigint = ${primeiro}::bigint ORDER BY id`.execute(db)).rows;
      expect(r.map((x) => x.degrau)).toEqual([1, 2]);
    });

    it("L1: 9 chamados ao mesmo tempo do mesmo celular dão 1 aviso só (a trava do celular)", async () => {
      const m = await celularNaMesa("m10", "Jonas");
      // Sem a conta (ela sai sempre na hora, regra 2): ajustar e outro, misturados.
      const motivos = ["ajustar", "outro", "ajustar"] as const;
      const r = await Promise.all(Array.from({ length: 9 }, (_, i) => chamarPelaMesa(db, m.codigo, m.cel.segredo, { motivo: motivos[i % 3]! })));
      expect(r.every((x) => x.chamou)).toBe(true);
      expect(await m.avisos()).toHaveLength(1);
    });
  });

  it("G4, item 17: situacaoNaMesa diz se o código não vale (não existe, foi trocado, fora do formato), se o celular está na mesa ou não", async () => {
    const antigo = await mesaComQr("m9");
    const codigo = await mesaComQr("m9");
    await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m9" });
    const cel = await entrarNaMesa(db, codigo, { nome: "Fabi" });
    expect(await situacaoNaMesa(db, codigo, cel.segredo)).toBe("na_mesa");
    expect(await situacaoNaMesa(db, codigo, null)).toBe("fora");
    expect(await situacaoNaMesa(db, codigo, "x".repeat(32))).toBe("fora");
    for (const c of [antigo, "a".repeat(32), "curto", null]) expect(await situacaoNaMesa(db, c, cel.segredo), String(c)).toBe("qr_invalido");
  });
});

describe("limite de requisições", () => {
  it("acima do máximo na janela do minuto: bloqueado", async () => {
    // Janela fixa (o minuto do relógio do banco): as 3 chamadas numa janela só, com uma chave nova a cada vez.
    const terceira = await naMesmaJanela(db, ["minuto"], async () => {
      const k = `teste:${randomUUID()}`;
      await limitarRequisicoes(db, [{ chave: k, maximo: 2 }]);
      await limitarRequisicoes(db, [{ chave: k, maximo: 2 }]);
      return (await erroDe(limitarRequisicoes(db, [{ chave: k, maximo: 2 }]))).codigo;
    });
    expect(terceira).toBe("bloqueado");
  });

  it("tirar da mesa leva junto os itens não enviados do celular; o envio da mesa não os leva", async () => {
    const codigo = await mesaComQr("m9");
    const { id: pratoId } = await pratoComEstoque(1000, "5000");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m9" });
    const ze = await entrarNaMesa(db, codigo, { nome: "Ze" });
    const bia = await entrarNaMesa(db, codigo, { nome: "Bia" });
    await lancarPelaMesa(db, codigo, ze.segredo, { chave: chave(), produtoId: pratoId, quantidade: 3 });
    await lancarPelaMesa(db, codigo, bia.segredo, { chave: chave(), produtoId: pratoId, quantidade: 1 });
    let c = await verPedido(db, atendente, pedidoId);
    const sessaoZe = c.clientes.find((x) => x.rotulo === "Ze")!.sessaoId;
    // Bia não vê o id do item do Ze (só o dela).
    const vBia = await verMesaPublica(db, codigo, bia.segredo);
    expect(vBia.naComanda.find((i) => !i.meu)!.id).toBeNull();
    expect(vBia.naComanda.find((i) => i.meu)!.id).toEqual(expect.any(Number));
    await cuidarDoCelular(db, atendente, "removida", { pedidoId, sessaoId: sessaoZe });
    c = await verPedido(db, atendente, pedidoId);
    const aberta = c.rodadas.find((r) => r.estado !== "enviada")!;
    expect(aberta.itens.map((i) => i.quantidade)).toEqual([1]);
    const tirado = await sql<{ removido_por: number }>`SELECT removido_por FROM pedido_item WHERE sessao_id = ${sessaoZe}`.execute(db);
    expect(tirado.rows).toEqual([{ removido_por: atendente.usuarioId }]);
    await enviarRodada(db, atendente, { pedidoId, rodadaId: aberta.id });
    const t = await sql<{ q: string }>`
      SELECT sum(i.quantidade)::text AS q FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      WHERE r.pedido_id = ${pedidoId} AND r.estado = 'enviada' AND i.removido_em IS NULL`.execute(db);
    expect(t.rows[0]!.q).toBe("1");
  });

  it("entrar de novo com o mesmo cookie não cria outro cliente; tirar da mesa libera vaga", async () => {
    const codigo = await mesaComQr("m6");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m6" });
    const a = await entrarNaMesa(db, codigo, { nome: "Ana" });
    const deNovo = await entrarNaMesa(db, codigo, {}, a.segredo);
    expect(deNovo).toEqual(a);
    // Cada um num minuto diferente do relógio das entradas (B2: no máximo ENTRADAS_POR_MINUTO_NA_COMANDA por minuto).
    for (let i = 1; i < 30; i++) await entrarNaMesa(db, codigo, {}, null, null, minutoDoFuturo(i));
    expect((await erroDe(entrarNaMesa(db, codigo, {}, null, null, minutoDoFuturo(30)))).message).toMatch(/Muitos celulares/);
    const c = await verPedido(db, atendente, pedidoId);
    await cuidarDoCelular(db, atendente, "removida", { pedidoId, sessaoId: c.clientes[5]!.sessaoId });
    // Num minuto sem entradas (desde a 0228, o código conta o minuto pelos celulares gravados; todos acima são deste minuto).
    expect((await entrarNaMesa(db, codigo, {}, null, null, minutoDoFuturo(31))).numero).toBe(31);
  });

  it("B2 (Portão 3, parte A): os celulares tirados não contam no teto da comanda; a foto do QR não fecha a mesa para sempre", async () => {
    const codigo = await mesaComQr("m6");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m6" });
    // 50 entradas (o teto antigo, contando os tirados), cada uma tirada pelo atendente logo depois.
    for (let i = 1; i <= 50; i++) {
      const e = await entrarNaMesa(db, codigo, {}, null, null, minutoDoFuturo(100 + Math.floor(i / 10)));
      const s = (await sql<{ id: number }>`SELECT id FROM mesa_sessao WHERE pedido_id = ${pedidoId} AND numero = ${e.numero}`.execute(db)).rows[0]!.id;
      await cuidarDoCelular(db, atendente, "removida", { pedidoId, sessaoId: s });
    }
    // A pessoa real da mesa ainda entra (antes: "Muitos celulares nesta mesa").
    const real = await entrarNaMesa(db, codigo, { nome: "Real" }, null, null, minutoDoFuturo(200));
    expect(real.numero).toBe(51);
    // Os ativos continuam no teto de 30.
    for (let i = 1; i < 30; i++) await entrarNaMesa(db, codigo, {}, null, null, minutoDoFuturo(300 + Math.floor(i / 10)));
    expect((await erroDe(entrarNaMesa(db, codigo, {}, null, null, minutoDoFuturo(400)))).message).toMatch(/Muitos celulares/);
  });

  it("B2 (Portão 3, parte A): no máximo ENTRADAS_POR_MINUTO_NA_COMANDA entradas por minuto na comanda; a recusada e a repetida não contam", { timeout: 60_000 }, async () => {
    expect(ENTRADAS_POR_MINUTO_NA_COMANDA).toBe(12);
    const codigo = await mesaComQr("m9");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m9" });
    // O minuto do relógio do banco, pelos celulares gravados (desde a 0228, a mesma conta do banco): longe da virada.
    const seg = (await sql<{ s: number }>`SELECT extract(second FROM clock_timestamp())::int AS s`.execute(db)).rows[0]!.s;
    if (seg > 40) await new Promise((ok) => setTimeout(ok, (61 - seg) * 1000));
    const primeiro = await entrarNaMesa(db, codigo, { nome: "Primeiro" });
    for (let i = 1; i < ENTRADAS_POR_MINUTO_NA_COMANDA; i++) await entrarNaMesa(db, codigo, {});
    const e = await erroDe(entrarNaMesa(db, codigo, {}));
    expect(e.codigo).toBe("bloqueado");
    expect(e.message).toBe("Muitas entradas seguidas nesta mesa. Espere um minuto e tente de novo.");
    // Quem já está na mesa continua: entrar de novo com o mesmo cookie não conta nem é barrado.
    expect(await entrarNaMesa(db, codigo, {}, primeiro.segredo)).toEqual(primeiro);
    const noMinuto = await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_sessao WHERE pedido_id = ${pedidoId} AND criada_em >= date_trunc('minute', now())`.execute(db);
    expect(noMinuto.rows).toEqual([{ n: ENTRADAS_POR_MINUTO_NA_COMANDA }]);
    // No minuto seguinte (o relógio do código um minuto à frente), entra.
    expect((await entrarNaMesa(db, codigo, {}, null, null, new Date(Date.now() + 60_000))).numero).toBe(ENTRADAS_POR_MINUTO_NA_COMANDA + 1);
  });

  it("chamado sem ter entrado: com o chamado da mesa em aberto, qualquer toque é o mesmo chamado; respondido, a conta sai na hora", async () => {
    const codigo = await mesaComQr("m3");
    const conta = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'mesa' = 'm3' AND NOT (dados ? 'sessaoId')`.execute(db)).rows[0]!.n;
    const responder = () =>
      sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, visto_em, resolvido_em)
        SELECT id, ${atendente.usuarioId}, 'atendente', now(), now() FROM aviso WHERE tipo = 'mesa.chamado' AND dados->>'mesa' = 'm3' AND NOT (dados ? 'sessaoId')
        ON CONFLICT DO NOTHING`.execute(db);
    await responder();
    const antes = await conta();
    for (let i = 0; i < 5; i++) await chamarPelaMesa(db, codigo, null, { motivo: "outro" });
    // A conta com o "outro" ainda em aberto: o mesmo chamado (revisão do PR 735, 2ª rodada, L3).
    await chamarPelaMesa(db, codigo, null, { motivo: "conta" });
    expect((await conta()) - antes).toBe(1);
    await responder();
    await chamarPelaMesa(db, codigo, null, { motivo: "conta" });
    expect((await conta()) - antes).toBe(2);
  });
});

describe("o caso 1 da revisão do PR 758 na mesa (cada adicional uma vez)", () => {
  it("mínimo 2 e só o Molho A ('até 2 vezes') à venda: a página da mesa não monta, o produto está esgotado", async () => {
    const p = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    const codigo = await mesaComQr("m6");
    expect((await verMesaPublica(db, codigo, null)).cardapio.find((i) => i.id === p.id)?.situacao).toBe("esgotado");
  });
});

describe("2ª revisão do PR 758: o lanche dos 2 molhos dentro de um combo, na mesa", () => {
  it("o combo e a opção à venda na página da mesa", async () => {
    const lanche = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    const combo = await comboComOLanche(db, gerente, lanche.id, { categoriaId: cat });
    const codigo = await mesaComQr("m7");
    const item = (await verMesaPublica(db, codigo, null)).cardapio.find((i) => i.id === combo.id)!;
    expect(item.situacao).toBe("disponivel");
    expect(item.escolhas?.combo?.[0]?.opcoes[0]?.vendavel).toBe(true);
  });
});
