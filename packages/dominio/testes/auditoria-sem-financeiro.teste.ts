/**
 * A auditoria sem o financeiro (decisões 0011, 0041, 0044, 0047, 0073), contra PostgreSQL real: o gerente (tem
 * `auditoria.ver`, não tem `financeiro.ver`) lê o registro (quem, o quê, quando), sem o dinheiro, de:
 * 1. a regra de pagamento do motoboy (ação `motoboys.regra_pagamento`, entre as financeiras);
 * 2. o ajuste da prestação do motoboy (ação `financeiro.gerenciar`: a diferença em dinheiro);
 * 3. o pedido de autorização do estorno na conta do funcionário e na fatura da empresa (a forma vai junto; os resumos
 *    antigos, sem a forma, também), na auditoria, na tela Autorizações e no alerta;
 * 4. o valor de referência do ponto do Clube (alvo `clube_ponto_referencia`, a mesma regra da tela do Clube).
 * E a guarda: nada do que este arquivo gravou mostra dinheiro ao gerente fora da lista aprovada (guarda-auditoria.ts).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  aplicarConvenio,
  auditar,
  caixaDeAvisos,
  centralDeAlertas,
  consultarAuditoria,
  cpfFicticio,
  criarAlerta,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  lancarItem,
  listarAutorizacoes,
  painelDeHoje,
  pedirAutorizacao,
  receberPagamento,
  responderAutorizacao,
  salvarCategoria,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarReferenciaDoPonto,
  salvarRegraDoMotoboy,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  verClube,
  verMinhaAutorizacao,
  verRegraDoMotoboy,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";
import { anotarConvenios } from "./apoio-convenios";
import { dinheiroNoRegistro, dinheiroSempreProibido, PARES_APROVADOS, resumoDosVazamentos, vazamentosDaAuditoria } from "./guarda-auditoria";

let db: Banco;
let gerente: Ator;
let socio: Ator; // gerente_geral (sócio gerente)
let dono: Ator; // sócio investidor
let administrador: Ator;
let supervisor: Ator;
let atendente: Ator;
let caixa: Ator;
let cat: number;
let tipo: number;
let desdeId: number;
let desligarConvenios: () => Promise<void>;
let referenciaAntes: number | null;
const s = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-audfin-${s}-${++n}`;
const CPF_DO_CONVENIO = "529.982.247-25";

type Linha = Awaited<ReturnType<typeof consultarAuditoria>>[number];
const auditoria = async (quem: Ator, filtro: (l: Linha) => boolean) => (await consultarAuditoria(db, quem, { limite: 200 })).filter(filtro);
/**
 * O registro sem o que é número da própria linha (o número do registro, a hora, quem, a matrícula e o número do alvo), para conferir
 * que o VALOR escondido não aparece: um número de registro igual ao valor (o registro 731 e a regra de R$ 7,31) não é vazamento e
 * deixava o teste vermelho por acaso, conforme a ordem dos arquivos (CI do PR 802).
 */
const semNumerosDoRegistro = (linhas: Linha[]) => JSON.stringify(linhas.map(({ id: _id, ocorridoEm: _em, usuarioId: _u, usuarioMatricula: _m, alvoId: _a, ...resto }) => resto));
const ocultos = (linhas: Linha[]) => linhas.every((l) => Object.keys(l.detalhes as object).sort().join() === "oculto,operacao");

async function pedidoEnviado(preco: number): Promise<{ pedidoId: number; itemId: number }> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  const p = await salvarProduto(db, gerente, { nome: `Prod audfin ${s} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId: r.rodadaId });
  return { pedidoId, itemId: r.itemId };
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  desdeId = Number((await sql<{ id: string }>`SELECT coalesce(max(id), 0)::text AS id FROM auditoria`.execute(db)).rows[0]!.id) + 1;
  gerente = await atorDoCargo(db, "gerente");
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  administrador = await atorDoCargo(db, "administrador");
  atendente = await atorDoCargo(db, "atendente");
  desligarConvenios = await anotarConvenios(db, dono);
  referenciaAntes = (await verClube(db, socio)).pontos.referencia;
  const sup = `audfin.sup.${s}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup audfin ${s}`, login: sup, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  supervisor = await atorDoCargo(db, "supervisor", sup);
  const cx = `audfin.cx.${s}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa audfin ${s}`, login: cx, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", cx);
  const terminalId = (await criarTerminal(db, gerente, { nome: `Audfin ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  cat = (await salvarCategoria(db, gerente, { nome: `Audfin ${s}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa audfin ${s}`, area: "cozinha" })).id;
}, 120_000);

afterAll(async () => {
  await salvarRegraDoMotoboy(db, socio, { formato: "a_definir" });
  await salvarReferenciaDoPonto(db, socio, { referencia: referenciaAntes });
  await desligarConvenios();
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'fim-audfin-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await db.destroy();
});

describe("ações do dinheiro da empresa (ACOES_FINANCEIRAS)", () => {
  it("regra de pagamento do motoboy: o gerente e o administrador sem a descrição; o sócio com; a recusa com o cargo", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 731, contaNaoEntregue: false });
    const daRegra = (l: Linha) => l.acao === "motoboys.regra_pagamento" && l.alvoTipo === "entrega_regra" && l.resultado === "permitido" && Number(l.id) >= desdeId;
    const doSocio = await auditoria(socio, daRegra);
    expect(JSON.stringify(doSocio)).toMatch(/R\$\s?7,31/);
    for (const quem of [gerente, administrador]) {
      const vistos = await auditoria(quem, daRegra);
      expect(vistos.length).toBe(doSocio.length);
      expect(ocultos(vistos), quem.cargoAtivo!).toBe(true);
      // O administrador tem o financeiro, mas a regra do motoboy é só dos sócios e do programador (0011): a frase diz isso.
      const frase = quem === administrador ? "Financeiro: só os sócios e o programador veem os detalhes." : "Financeiro: só os sócios e o financeiro veem os detalhes.";
      for (const l of vistos) expect((l.detalhes as { oculto: string }).oculto, quem.cargoAtivo!).toBe(frase);
      expect(semNumerosDoRegistro(vistos)).not.toMatch(/R\$|7,31|731/);
      // Quem, o quê e quando continuam.
      expect(vistos[0]).toMatchObject({ usuarioId: socio.usuarioId, acao: "motoboys.regra_pagamento", resultado: "permitido" });
    }
    // A recusa (o gerente tentou abrir a regra): continua com o cargo e o motivo para todos.
    await expect(verRegraDoMotoboy(db, gerente)).rejects.toThrow();
    const recusa = (l: Linha) => l.acao === "motoboys.regra_pagamento" && l.resultado === "recusado" && l.usuarioId === gerente.usuarioId && Number(l.id) >= desdeId;
    const r = (await auditoria(gerente, recusa))[0]!;
    expect(r.detalhes).toMatchObject({ motivo: "cargo", cargoAtivo: "gerente" });
  });

  it("ajuste da prestação do motoboy (financeiro.gerenciar): o gerente sem a diferença; o sócio com", async () => {
    // O registro exato que registrarAjusteDaPrestacao grava (entregas-prestacao.ts): a prestação real pede uma saída com
    // entregas (o banco recusa prestação sem entrega); o caminho inteiro está em entregas-prestacao.teste.ts.
    const prestacaoId = 2_000_000_000 + Math.floor(Math.random() * 100_000_000);
    await auditar(db, {
      usuarioId: socio.usuarioId,
      acao: "financeiro.gerenciar",
      resultado: "permitido",
      alvoTipo: "entrega_prestacao",
      alvoId: prestacaoId,
      detalhes: { operacao: "ajuste_da_prestacao", ajusteId: 1, diferencaCentavos: -437 },
      ip: null,
    });
    const doAjuste = (l: Linha) => l.acao === "financeiro.gerenciar" && l.alvoTipo === "entrega_prestacao" && l.alvoId === String(prestacaoId);
    const doSocio = await auditoria(socio, doAjuste);
    expect(doSocio).toHaveLength(1);
    expect(doSocio[0]!.detalhes).toMatchObject({ operacao: "ajuste_da_prestacao", diferencaCentavos: -437 });
    const doGerente = await auditoria(gerente, doAjuste);
    expect(doGerente).toHaveLength(1);
    expect(doGerente[0]!.detalhes).toEqual({ operacao: "ajuste_da_prestacao", oculto: expect.stringMatching(/^Financeiro/) });
    // O administrador tem o financeiro e a ação: vê.
    expect((await auditoria(administrador, doAjuste))[0]!.detalhes).toMatchObject({ diferencaCentavos: -437 });
  });
});

describe("estorno na conta do funcionário e na fatura da empresa (pedido de autorização)", () => {
  it("conta do funcionário: tela, alerta e auditoria sem o valor para quem não tem o financeiro; aprovar continua", async () => {
    const login = `audfin.func.${s}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Func audfin ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const { pedidoId } = await pedidoEnviado(1987);
    const pago = await receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 1987, funcionario: { login, senha: SENHA_DE_TESTE }, chave: ch() });
    const pagamentoId = pago.pagamentos[0]!.id;
    const p = await pedirAutorizacao(db, caixa, { contexto: { operacao: "estorno", pagamentoId }, chave: ch() });
    const comValor = new RegExp(`^Estorno de Conta do funcionário R\\$\\s?19,87 da comanda ${pedidoId}$`);
    const semValor = `Estorno de conta do funcionário da comanda ${pedidoId} (valor só para o financeiro)`;
    // Quem pediu (o caixa) acompanha o próprio pedido como digitou.
    expect((await verMinhaAutorizacao(db, caixa, { id: p.id })).resumo).toMatch(comValor);
    // Tela Autorizações: o gerente e o supervisor sem o valor; o sócio com.
    for (const quem of [gerente, supervisor]) expect((await listarAutorizacoes(db, quem)).find((x) => x.id === p.id)!.resumo, quem.cargoAtivo!).toBe(semValor);
    expect((await listarAutorizacoes(db, socio)).find((x) => x.id === p.id)!.resumo).toMatch(comValor);
    // O alerta (sino e central): o mesmo.
    for (const quem of [gerente, supervisor]) {
      const doPedido = (await caixaDeAvisos(db, quem)).filter((a) => a.tipo === "caixa.autorizacao" && a.texto.includes(`comanda ${pedidoId}`));
      expect(doPedido.length, quem.cargoAtivo!).toBeGreaterThan(0);
      for (const a of doPedido) expect(a.texto).toContain(semValor);
      expect(JSON.stringify(await centralDeAlertas(db, quem, {}))).not.toMatch(/19,87/);
    }
    expect((await caixaDeAvisos(db, socio)).some((a) => a.tipo === "caixa.autorizacao" && /R\$\s?19,87/.test(a.texto))).toBe(true);
    expect(JSON.stringify(await centralDeAlertas(db, socio, {}))).toMatch(/R\$\s?19,87/);
    // A tela Hoje (a linha da autorização esperando): o gerente sem o valor; o sócio com.
    const hojeDoGerente = JSON.stringify(await painelDeHoje(db, gerente));
    expect(hojeDoGerente).toContain(`Autorização: ${semValor}`);
    expect(hojeDoGerente).not.toMatch(/19,87/);
    expect(JSON.stringify(await painelDeHoje(db, socio))).toMatch(/Autorização: Estorno de Conta do funcionário R\$\s?19,87/);
    // O gerente aprova como antes (sem ver o valor).
    const respondido = await responderAutorizacao(db, gerente, { id: p.id, aprovado: true });
    expect(respondido).toMatchObject({ situacao: "aprovada", resumo: semValor });
    // Auditoria: o pedido e a resposta levam a forma; o gerente lê sem os detalhes, o sócio com o resumo.
    const doPedido = (l: Linha) => l.alvoTipo === "caixa_autorizacao" && l.alvoId === String(p.id);
    const doGerente = await auditoria(gerente, doPedido);
    expect(doGerente.length).toBeGreaterThanOrEqual(2);
    expect(ocultos(doGerente)).toBe(true);
    expect(semNumerosDoRegistro(doGerente)).not.toMatch(/19,87|1987/);
    const doSocio = await auditoria(socio, doPedido);
    expect(doSocio.find((l) => l.acao === "caixa.autorizar")!.detalhes).toMatchObject({ aprovado: true, forma: "conta_funcionario", resumo: expect.stringMatching(comValor) });
    expect(doSocio.find((l) => l.acao === "caixa.operar")!.detalhes).toMatchObject({ forma: "conta_funcionario" });
  });

  it("fatura da empresa: o mesmo, pela regra do convênio", async () => {
    const convenioId = (
      await salvarConvenio(db, dono, {
        regras: {
          empresa: `Empresa audfin ${s}`,
          cnpj: null,
          contato: null,
          ativo: true,
          vigenciaInicio: "2026-01-01",
          vigenciaFim: null,
          desconto: { tipo: "porcento", porcento: 50 },
          categorias: null,
          dias: [0, 1, 2, 3, 4, 5, 6],
          horario: null,
          identificacao: "cpf",
          quemPaga: "empresa",
          limite: null,
          canais: ["salao", "balcao", "retirada"],
          unidadesOnline: 1,
        },
      })
    ).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: "Maria Souza", cpf: CPF_DO_CONVENIO });
    const { pedidoId, itemId } = await pedidoEnviado(3600);
    await aplicarConvenio(db, caixa, { pedidoId, convenioId, identificacao: { cpf: CPF_DO_CONVENIO }, itens: [{ itemId, quantidade: 1 }], chave: ch() });
    const pago = await receberPagamento(db, caixa, { pedidoId, forma: "fatura_empresa", valorCentavos: 1800, chave: ch() });
    const pagamentoId = pago.pagamentos.find((x) => x.forma === "fatura_empresa")!.id;
    const p = await pedirAutorizacao(db, caixa, { contexto: { operacao: "estorno", pagamentoId }, chave: ch() });
    const semValor = `Estorno de fatura da empresa da comanda ${pedidoId} (valor só para o financeiro)`;
    for (const quem of [gerente, supervisor]) {
      expect((await listarAutorizacoes(db, quem)).find((x) => x.id === p.id)!.resumo).toBe(semValor);
      expect((await caixaDeAvisos(db, quem)).filter((a) => a.tipo === "caixa.autorizacao" && a.texto.includes(`comanda ${pedidoId}`)).every((a) => a.texto.includes(semValor))).toBe(true);
    }
    expect((await listarAutorizacoes(db, socio)).find((x) => x.id === p.id)!.resumo).toMatch(/^Estorno de Fatura da empresa R\$\s?18,00/);
    const hojeDoGerente = JSON.stringify(await painelDeHoje(db, gerente));
    expect(hojeDoGerente).toContain(`Autorização: ${semValor}`);
    expect(hojeDoGerente).not.toMatch(/18,00/);
    expect(JSON.stringify(await painelDeHoje(db, socio))).toMatch(/Autorização: Estorno de Fatura da empresa R\$\s?18,00/);
    await responderAutorizacao(db, supervisor, { id: p.id, aprovado: false });
    const doPedido = (l: Linha) => l.alvoTipo === "caixa_autorizacao" && l.alvoId === String(p.id);
    const doGerente = await auditoria(gerente, doPedido);
    expect(ocultos(doGerente)).toBe(true);
    expect((await auditoria(socio, doPedido)).find((l) => l.acao === "caixa.autorizar")!.detalhes).toMatchObject({ aprovado: false, forma: "fatura_empresa" });
  });

  it("registro e alerta antigos (sem a forma): o resumo com o valor também some para o gerente", async () => {
    const id = 2_000_000_000 + Math.floor(Math.random() * 100_000_000);
    for (const resumo of ["Estorno de Conta do funcionário R$ 19,87 da comanda 2", "Estorno de Fatura da empresa R$ 18,00 da comanda 3"])
      await auditar(db, { usuarioId: socio.usuarioId, acao: "caixa.autorizar", resultado: "permitido", alvoTipo: "caixa_autorizacao", alvoId: id, detalhes: { aprovado: true, resumo, pedidoPor: caixa.usuarioId }, ip: null });
    const antigos = (l: Linha) => l.alvoTipo === "caixa_autorizacao" && l.alvoId === String(id);
    const doGerente = await auditoria(gerente, antigos);
    expect(doGerente).toHaveLength(2);
    expect(ocultos(doGerente)).toBe(true);
    expect(JSON.stringify(await auditoria(socio, antigos))).toMatch(/19,87.*|18,00/);
    // O alerta antigo, sem o texto pronto: o valor sai pelo próprio texto.
    const pedidoAntigo = 1_999_999_000 + Math.floor(Math.random() * 999);
    const texto = `Caixa antigo (T1) pede autorização: Estorno de Conta do funcionário R$ 1.234,56 da comanda ${pedidoAntigo}. Abra Atendimento, Autorizações.`;
    // A central mostra o alerta enquanto o pedido de autorização espera: um pedido de verdade (de um Pix), com o texto antigo.
    const { pedidoId: comanda } = await pedidoEnviado(1000);
    const pix = await receberPagamento(db, caixa, { pedidoId: comanda, forma: "pix", valorCentavos: 1000, chave: ch() });
    const esperando = await pedirAutorizacao(db, caixa, { contexto: { operacao: "estorno", pagamentoId: pix.pagamentos[0]!.id }, chave: ch() });
    await criarAlerta(db, { unidadeId: gerente.unidadeId!, paraCargos: ["supervisor", "gerente_geral", "gerente"], tipo: "caixa.autorizacao", texto, dados: { pedidoId: esperando.id } });
    const doAlerta = (await caixaDeAvisos(db, gerente)).filter((a) => a.texto.includes(`comanda ${pedidoAntigo}`));
    expect(doAlerta.map((a) => a.texto)).toEqual([
      `Caixa antigo (T1) pede autorização: Estorno de conta do funcionário da comanda ${pedidoAntigo} (valor só para o financeiro). Abra Atendimento, Autorizações.`,
    ]);
    expect((await caixaDeAvisos(db, socio)).some((a) => a.texto === texto)).toBe(true);
    // Na central de alertas também.
    const naCentral = (c: Awaited<ReturnType<typeof centralDeAlertas>>) => JSON.stringify(c).includes(`comanda ${pedidoAntigo}`);
    const centralDoGerente = await centralDeAlertas(db, gerente, {});
    expect(naCentral(centralDoGerente)).toBe(true);
    expect(JSON.stringify(centralDoGerente)).toContain(`Estorno de conta do funcionário da comanda ${pedidoAntigo} (valor só para o financeiro)`);
    expect(JSON.stringify(centralDoGerente)).not.toMatch(/1\.234,56/);
    expect(JSON.stringify(await centralDeAlertas(db, socio, {}))).toMatch(/R\$\s?1\.234,56/);
  });
});

describe("valor de referência do ponto do Clube", () => {
  it("o gerente e o administrador (sem clube.gerenciar, como na tela do Clube) sem o antes e o depois; o sócio com", async () => {
    await salvarReferenciaDoPonto(db, socio, { referencia: 777 });
    const daReferencia = (l: Linha) => l.alvoTipo === "clube_ponto_referencia" && l.resultado === "permitido" && Number(l.id) >= desdeId;
    expect((await auditoria(socio, daReferencia)).some((l) => (l.detalhes as { depois?: number }).depois === 777)).toBe(true);
    expect((await auditoria(dono, daReferencia)).some((l) => (l.detalhes as { depois?: number }).depois === 777)).toBe(true);
    for (const quem of [gerente, administrador]) {
      // A tela do Clube já esconde dele; a auditoria agora também.
      expect((await verClube(db, quem)).pontos.referencia).toBeNull();
      const vistos = await auditoria(quem, daReferencia);
      expect(vistos.length).toBeGreaterThan(0);
      expect(ocultos(vistos), quem.cargoAtivo!).toBe(true);
      expect(semNumerosDoRegistro(vistos)).not.toMatch(/777/);
    }
  });
});

describe("guarda: dinheiro que o gerente vê na auditoria", () => {
  it("acha campo em centavos, campo de valor e texto com R$ (nada vazio, falso ou nulo conta)", () => {
    expect(dinheiroNoRegistro({ operacao: "x", valorCentavos: 10, a: { b: [{ totalCentavos: 1 }] }, resumo: "Sangria de R$ 1,00" }).sort()).toEqual(
      ["a.b[0].totalCentavos", "resumo", "valorCentavos"].sort(),
    );
    expect(dinheiroNoRegistro({ valor: 5 })).toEqual(["valor"]);
    expect(dinheiroNoRegistro({ valorCentavos: null, diferencaCentavos: undefined, oculto: "Financeiro: só os sócios." })).toEqual([]);
    expect(dinheiroNoRegistro(null)).toEqual([]);
    // A conta do funcionário e a fatura da empresa: proibidas mesmo num par aprovado.
    expect(dinheiroSempreProibido({ resumo: "Estorno de Conta do funcionário R$ 19,87 da comanda 2" })).toBe(true);
    expect(dinheiroSempreProibido({ forma: "fatura_empresa", valorCentavos: 100 })).toBe(true);
    expect(dinheiroSempreProibido({ resumo: "Estorno de Pix R$ 35,00 da comanda 2", forma: "pix" })).toBe(false);
  });

  it("alvo sempre oculto: com o valor em {antes, depois} o gerente não lê nada além da operação e do aviso", async () => {
    // Um registro do valor de referência sem esconder (como se a regra do Clube faltasse), lido como o sócio (que vê tudo).
    const vazou = await vazamentosDaAuditoria(db, socio, { desde: desdeId });
    expect(vazou.some((v) => v.alvo === "clube_ponto_referencia" && v.campos.some((c) => c.includes("alvo sempre oculto")))).toBe(true);
    expect(vazou.some((v) => v.alvo === "entrega_regra")).toBe(true);
  });

  it("cada par aprovado tem o motivo e não se repete", () => {
    const chaves = PARES_APROVADOS.map((p) => `${p.acao}|${p.alvo}`);
    expect(new Set(chaves).size).toBe(chaves.length);
    for (const p of PARES_APROVADOS) expect(p.porque.length, `${p.acao} ${p.alvo}`).toBeGreaterThan(10);
  });

  it("nada do que este arquivo gravou mostra dinheiro ao gerente fora da lista; para o sócio, a mesma varredura acha", async () => {
    const vazou = await vazamentosDaAuditoria(db, gerente, { desde: desdeId });
    expect(resumoDosVazamentos(vazou)).toEqual([]);
    // A varredura acha de verdade: lida como o sócio (que vê tudo), os mesmos registros mostram o dinheiro.
    const doSocio = resumoDosVazamentos(await vazamentosDaAuditoria(db, socio, { desde: desdeId }));
    for (const par of ["motoboys.regra_pagamento / entrega_regra", "financeiro.gerenciar / entrega_prestacao", "caixa.autorizar / caixa_autorizacao"])
      expect(doSocio.some((l) => l.startsWith(par)), par).toBe(true);
  });
});
