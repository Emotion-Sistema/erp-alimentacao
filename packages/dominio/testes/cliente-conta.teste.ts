/**
 * Conta do cliente da loja online e descontos no delivery (E26 parte 2, decisão 0053; RC-21, RC-13 §3a, decisão 0047).
 * Contra PostgreSQL real, só dados fictícios. Login sem senha com código (simulador), dados mínimos, aceite com versão,
 * exclusão a pedido (o que fica guardado: nada que identifique a pessoa, conferido no banco INTEIRO), desconto de
 * funcionário (produtos + entrega; a loja confere a senha sem tocar no login da gestão) e de convênio (o pedido nasce
 * pendente e a gestão decide; a resposta é sempre a mesma), sem acumular (vale o maior). Rajadas em paralelo.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  CODIGOS_POR_DIA,
  CODIGOS_POR_HORA,
  contaDaSessao,
  criarUsuario,
  decidirPedidoDeVinculo,
  desfazerVinculo,
  desligarContaDoFuncionario,
  ENDERECO_DA_PRIVACIDADE,
  enviadorDoAmbiente,
  enviadorSimulado,
  entrarComCodigo,
  ENTRADAS_POR_EMAIL,
  ENTRADAS_POR_EMAIL_E_IP,
  ErroDeRegra,
  FUNCIONARIO_NAO_LIGOU,
  guardarNaContaDoCliente,
  ligarContaAoConvenio,
  ligarContaAoFuncionario,
  LIMITES_DO_CONVENIO_NA_LOJA,
  mudarDadosDoCliente,
  PEDIDO_DE_CONVENIO_ENVIADO,
  pedidosDeVinculo,
  pedirCodigoDeEntrada,
  resumoCurtoDoEmail,
  revisarPedidoOnline,
  sairDaContaDoCliente,
  sairDeTodosOsAparelhos,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  TEXTO_DO_ACEITE,
  VERSAO_DO_ACEITE,
  verContaDoCliente,
  verLojaOnline,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
/** Outra conexão para as rajadas em paralelo. */
let outroDb: Banco;
let gerente: Ator;
let dono: Ator;
let almoco: number;
let bebidas: number;
let prato: number;
let suco: number;
let bairro: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const email = () => `cliente.${s}.${++n}@exemplo.com`;
/** CPF válido sorteado (o banco de teste é dividido com outros arquivos, que usam os CPFs de exemplo conhecidos). */
function cpfSorteado(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (new Set(d).size === 1) d[0] = (d[0]! + 1) % 10;
  for (const tamanho of [9, 10]) {
    const soma = d.slice(0, tamanho).reduce((t, x, i) => t + x * (tamanho + 1 - i), 0);
    const resto = (soma * 10) % 11;
    d.push(resto === 10 ? 0 : resto);
  }
  return d.join("");
}
/** Resumo do texto do aceite da versão 2026-12-10: mudou o texto, mude a versão e este resumo. */
const RESUMO_DO_ACEITE = "66150e88cd04df385a939d1388faad5ef4d120c0b937f60d8607bfd6f07862aa";
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Cria a conta pelo caminho de verdade (código pelo simulador) e devolve o segredo do aparelho. */
async function novaConta(dados: { email?: string; nome?: string; telefone?: string } = {}) {
  const e = dados.email ?? email();
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email: e, codigo: codigoDeTeste, cadastro: { nome: dados.nome ?? `Cliente ${s}`, telefone: dados.telefone ?? telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email: e, segredo: r.segredo, contaId: (await contaDaSessao(db, r.segredo))!.contaId };
}

const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const revisar = (contaId: number | null, extra: Record<string, unknown> = {}) =>
  revisarPedidoOnline(
    db,
    { chave: `c-${randomUUID()}`, receber: "entrega", bairroId: bairro, endereco: { rua: "Rua A", numero: "1" }, itens: [{ produtoId: prato, quantidade: 2 }, { produtoId: suco, quantidade: 1 }], ...extra },
    { contaId },
  );

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  almoco = (await salvarCategoria(db, gerente, { nome: `Almoço CC ${s}` })).id;
  bebidas = (await salvarCategoria(db, gerente, { nome: `Bebidas CC ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa CC ${s}`, area: "cozinha" })).id;
  // Prato R$ 30,00 (almoço) e suco R$ 10,00 (bebidas). Entrega R$ 6,00.
  prato = (await salvarProduto(db, gerente, { nome: `Prato CC ${s}`, categoriaId: almoco, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, gerente, { nome: `Suco CC ${s}`, categoriaId: bebidas, precoCentavos: 1000, tipoProducaoId: tipo, tempoPreparoMin: 2 })).id;
  bairro = (await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro CC ${s}`, taxaCentavos: 600, minutosEntrega: 10 })).bairros.find((b) => b.nome === `Bairro CC ${s}`)!.id;
  await salvarConfigDaLojaOnline(db, gerente, REGRAS);
});
afterAll(async () => {
  await outroDb.destroy();
  await db.destroy();
});

describe("entrar sem senha (código no e-mail, pelo simulador)", () => {
  it("primeira vez: pede o cadastro sem gastar o código; com nome, telefone e aceite cria a conta e entra", async () => {
    const e = email();
    const pedido = await pedirCodigoDeEntrada(db, { email: `  ${e.toUpperCase()} ` }, enviadorSimulado);
    expect(pedido).toEqual({ enviado: true, valeMinutos: 10, codigoDeTeste: expect.stringMatching(/^\d{6}$/) });
    expect(await entrarComCodigo(db, { email: e, codigo: pedido.codigoDeTeste })).toEqual({ entrou: false, precisaCadastro: true });
    // Sem o aceite, não cria.
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: pedido.codigoDeTeste, cadastro: { nome: "Ana", telefone: "(32) 99999-0000", aceite: false, versaoDoAceite: VERSAO_DO_ACEITE } }))).message).toMatch(/aceite/);
    const r = await entrarComCodigo(db, { email: e, codigo: pedido.codigoDeTeste, cadastro: { nome: "  Ana  Lima ", telefone: "(32) 99999-0000", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
    expect(r).toMatchObject({ entrou: true, criada: true, segredo: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    const segredo = (r as { segredo: string }).segredo;
    expect(await verContaDoCliente(db, segredo)).toEqual({
      nome: "Ana Lima",
      email: e,
      telefone: "32999990000",
      endereco: null,
      carrinho: null,
      funcionario: false,
      convenios: { empresas: [], aguardando: false },
    });
    const contaId = (await contaDaSessao(db, segredo))!.contaId;
    expect((await sql<{ versao: string }>`SELECT versao FROM cliente_aceite WHERE conta_id = ${contaId}`.execute(db)).rows).toEqual([{ versao: VERSAO_DO_ACEITE }]);
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: pedido.codigoDeTeste }))).codigo).toBe("nao_autenticado");
    // Da segunda vez, entra direto (sem cadastro); entrar encerra a sessão que o aparelho já tinha.
    const de2 = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    const r2 = await entrarComCodigo(db, { email: e, codigo: de2.codigoDeTeste }, { ip: null }, segredo);
    expect(r2).toMatchObject({ entrou: true, criada: false });
    expect(await contaDaSessao(db, segredo)).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados WHERE email = ${e}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("o texto do aceite está preso à versão (mudou o texto, mude a versão) e cita a privacidade, os vínculos e o que fica", () => {
    expect(VERSAO_DO_ACEITE).toBe("2026-12-10");
    expect(createHash("sha256").update(TEXTO_DO_ACEITE).digest("hex")).toBe(RESUMO_DO_ACEITE);
    expect(TEXTO_DO_ACEITE).toMatch(/política de privacidade/);
    expect(TEXTO_DO_ACEITE).toMatch(/funcionário/);
    expect(TEXTO_DO_ACEITE).toMatch(/convênio/);
    expect(TEXTO_DO_ACEITE).toMatch(/fica só o registro, sem me identificar/);
    expect(ENDERECO_DA_PRIVACIDADE).toBe("https://emotionjf.com.br/privacidade");
  });

  it("a resposta do código é a mesma com ou sem conta; sem envio ligado, a conta não está disponível", async () => {
    const { email: comConta } = await novaConta();
    const a = await pedirCodigoDeEntrada(db, { email: comConta }, enviadorSimulado);
    const b = await pedirCodigoDeEntrada(db, { email: email() }, enviadorSimulado);
    expect({ ...a, codigoDeTeste: "" }).toEqual({ ...b, codigoDeTeste: "" });
    const e = await erroDe(pedirCodigoDeEntrada(db, { email: email() }, null));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/pedir sem conta/);
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "producao", ERP_CODIGO_ENVIO: "simulador" }).enviador).toBeNull();
    expect(enviadorDoAmbiente({ NODE_ENV: "production" }).enviador).toBeNull();
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "homologacao" }).enviador).toBeNull();
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "homologacao", ERP_CODIGO_ENVIO: "simulador" }).enviador?.simulacao).toBe(true);
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "treino" }).enviador?.simulacao).toBe(true);
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "homologacao", ERP_CODIGO_ENVIO: "um_servico" })).toEqual({ enviador: null, motivo: 'envio "um_servico" ainda não existe' });
  });

  it("um código novo NÃO derruba o anterior que ainda vale; 5 por hora e 10 por dia por e-mail; vencido não entra", async () => {
    const e = email();
    const velho = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    // Pedir códigos para o e-mail de alguém não tira a entrada dele: o código anterior continua valendo.
    expect(await entrarComCodigo(db, { email: e, codigo: velho.codigoDeTeste })).toEqual({ entrou: false, precisaCadastro: true });
    for (let i = 2; i < CODIGOS_POR_HORA; i++) await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    expect((await erroDe(pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado))).codigo).toBe("bloqueado");
    // O teto do dia (10): passa a hora, sobra o do dia.
    const h = resumoCurtoDoEmail(e);
    await sql`UPDATE limite_tentativa SET contagem = 0 WHERE chave = ${`codigo:em:${h}`}`.execute(db);
    await sql`UPDATE limite_tentativa SET contagem = ${CODIGOS_POR_DIA} WHERE chave = ${`codigo:em-dia:${h}`}`.execute(db);
    expect((await erroDe(pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado))).codigo).toBe("bloqueado");
    // Vencido não entra.
    const outro = email();
    const c = await pedirCodigoDeEntrada(db, { email: outro }, enviadorSimulado);
    await sql`UPDATE cliente_codigo SET criado_em = now() - interval '20 minutes', expira_em = now() - interval '10 minutes'
      WHERE email_resumo = sha256(convert_to(${`email:${outro}`}, 'UTF8'))`.execute(db);
    expect((await erroDe(entrarComCodigo(db, { email: outro, codigo: c.codigoDeTeste }))).message).toMatch(/vencido/);
  });

  it("força bruta em paralelo: do mesmo IP, só 5 tentativas chegam a conferir; de muitos IPs, só 30 no total", async () => {
    const e = email();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    const errados = Array.from({ length: 40 }, (_, i) => String((Number(codigoDeTeste) + 1 + i) % 1_000_000).padStart(6, "0"));
    const doMesmoIp = await Promise.all(errados.map((codigo) => erroDe(entrarComCodigo(outroDb, { email: e, codigo }, { ip: "203.0.113.7" }))));
    expect(doMesmoIp.filter((x) => x.codigo === "nao_autenticado")).toHaveLength(ENTRADAS_POR_EMAIL_E_IP);
    expect(doMesmoIp.filter((x) => x.codigo === "bloqueado")).toHaveLength(40 - ENTRADAS_POR_EMAIL_E_IP);
    // De 40 IPs diferentes (já são 5 tentativas do e-mail): só 25 a mais chegam a conferir (30 por hora no total).
    const deMuitos = await Promise.all(errados.map((codigo, i) => erroDe(entrarComCodigo(outroDb, { email: e, codigo }, { ip: `198.51.100.${i + 1}` }))));
    expect(deMuitos.filter((x) => x.codigo === "nao_autenticado")).toHaveLength(ENTRADAS_POR_EMAIL - ENTRADAS_POR_EMAIL_E_IP);
    // Passou do teto do e-mail: nem o código certo entra nesta hora (o risco registrado na decisão 0053).
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: codigoDeTeste }, { ip: "192.0.2.1" }))).codigo).toBe("bloqueado");
  });

  it("formato: e-mail, telefone e nome conferidos no servidor; campo a mais recusado", async () => {
    const casos: [unknown, RegExp][] = [
      [{ email: "sem-arroba" }, /E-mail inválido/],
      [{ email: "a b@c.com" }, /E-mail inválido/],
      [{ email: "x@y.com", extra: 1 }, /.+/],
    ];
    for (const [d, m] of casos) expect((await erroDe(pedirCodigoDeEntrada(db, d, enviadorSimulado))).message).toMatch(m);
    const e = email();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: codigoDeTeste, cadastro: { nome: "Ana", telefone: "123", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } }))).message).toMatch(/Telefone/);
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: codigoDeTeste, cadastro: { nome: "A", telefone: "32999990000", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } }))).message).toMatch(/Nome/);
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: codigoDeTeste, cadastro: { nome: "Ana", telefone: "32999990000", aceite: true, versaoDoAceite: "velha" } }))).message).toMatch(/aceite mudou/);
  });
});

describe("a conta: dados, endereço, carrinho e aparelhos", () => {
  it("guarda o último endereço e o carrinho (pedir de novo); muda nome e telefone; o evento não guarda o dado", async () => {
    const c = await novaConta();
    const endereco = { bairroId: bairro, rua: "Rua das Flores", numero: "120", complemento: "apto 2" };
    const carrinho = [{ produtoId: prato, quantidade: 2, observacao: "sem cebola" }];
    await guardarNaContaDoCliente(db, c.segredo, { endereco, carrinho });
    await guardarNaContaDoCliente(db, c.segredo, { endereco });
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ endereco, carrinho });
    await mudarDadosDoCliente(db, c.segredo, { nome: "Novo Nome", telefone: "(32) 98888-7777" });
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ nome: "Novo Nome", telefone: "32988887777" });
    const eventos = (await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${c.contaId} ORDER BY id`.execute(db)).rows.map((x) => x.tipo);
    expect(eventos).toEqual(["criada", "entrou", "endereco_mudou", "dados_mudaram"]);
    expect((await erroDe(guardarNaContaDoCliente(db, c.segredo, { carrinho: [{ produtoId: prato, quantidade: 1, precoCentavos: 1 }] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(guardarNaContaDoCliente(db, "x".repeat(43), { endereco }))).codigo).toBe("nao_autenticado");
  });

  it("sair deste aparelho e sair de todos", async () => {
    const c = await novaConta();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: c.email }, enviadorSimulado);
    const outro = (await entrarComCodigo(db, { email: c.email, codigo: codigoDeTeste })) as { segredo: string };
    await sairDaContaDoCliente(db, c.segredo);
    expect(await contaDaSessao(db, c.segredo)).toBeNull();
    expect(await contaDaSessao(db, outro.segredo)).not.toBeNull();
    await sairDeTodosOsAparelhos(db, outro.segredo);
    expect(await contaDaSessao(db, outro.segredo)).toBeNull();
  });
});

describe("desconto de funcionário no delivery (RC-13 §3a)", () => {
  it("liga com usuário e senha; 15% sobre produtos + entrega; desligar vira registro; desligado do cadastro perde na hora", async () => {
    const login = `func.cc.${s}`;
    await criarUsuario(db, gerente, { nome: `Funcionário CC ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const c = await novaConta();
    expect(await revisar(c.contaId)).toMatchObject({ subtotalCentavos: 7000, taxaEntregaCentavos: 600, descontoCentavos: 0, totalCentavos: 7600, desconto: null, identificacao: "conta" });
    expect((await erroDe(ligarContaAoFuncionario(db, c.segredo, { login, senha: "errada-123" }, { ip: null }))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    expect(await ligarContaAoFuncionario(db, c.segredo, { login, senha: SENHA_DE_TESTE }, { ip: null })).toMatchObject({ funcionario: true });
    // 15% de (70,00 + 6,00) = 11,40.
    expect(await revisar(c.contaId)).toMatchObject({ descontoCentavos: 1140, totalCentavos: 6460, desconto: { tipo: "funcionario", texto: expect.stringMatching(/15%/) } });
    expect((await revisar(null, { cliente: { nome: "Convidado", telefone: "32999990000" } })).descontoCentavos).toBe(0);
    // Desligar: o vínculo ganha o fim (quem e quando); nada é apagado.
    await desligarContaDoFuncionario(db, c.segredo);
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ funcionario: false });
    expect((await sql<{ motivo: string; por: number | null }>`SELECT x.motivo, x.por FROM cliente_funcionario f JOIN cliente_funcionario_fim x ON x.vinculo_id = f.id WHERE f.conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ motivo: "cliente", por: null }]);
    await expect(sql`DELETE FROM cliente_funcionario WHERE conta_id = ${c.contaId}`.execute(db)).rejects.toThrow(/só de inserção/);
    // Liga de novo e o cadastro é desligado: o desconto some sozinho, com o aviso.
    await ligarContaAoFuncionario(db, c.segredo, { login, senha: SENHA_DE_TESTE }, { ip: null });
    await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE login = ${login}`.execute(db);
    const depois = await revisar(c.contaId);
    expect(depois).toMatchObject({ descontoCentavos: 0, desconto: null });
    expect(depois.avisos).toContain("O desconto de funcionário não vale: o cadastro de funcionário não está ativo.");
  });

  it("mensagem única (senha, login, sócio, outra conta); a loja nunca soma erro no login da gestão; limite por login antes de conferir", async () => {
    const login = `func.lim.${s}`;
    await criarUsuario(db, gerente, { nome: `Funcionário Lim ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const a = await novaConta();
    await ligarContaAoFuncionario(db, a.segredo, { login, senha: SENHA_DE_TESTE }, { ip: null });
    // Outra conta com a senha certa (já ligado a outra), sócio e login que não existe: a mesma mensagem.
    const b = await novaConta();
    for (const dados of [{ login, senha: SENHA_DE_TESTE }, { login: dono.login, senha: SENHA_DE_TESTE }, { login: `nao.existe.${s}`, senha: "x" }]) {
      const e = await erroDe(ligarContaAoFuncionario(db, b.segredo, dados, { ip: null }));
      expect(e.message).toBe(FUNCIONARIO_NAO_LIGOU);
    }
    // O contador de erros do login da gestão não mudou.
    const erros = async () => (await sql<{ senha_erros: number }>`SELECT senha_erros FROM usuario WHERE login = ${dono.login}`.execute(db)).rows[0]!.senha_erros;
    const antes = await erros();
    const c = await novaConta();
    const resultados: string[] = [];
    for (let i = 0; i < 4; i++) resultados.push((await erroDe(ligarContaAoFuncionario(db, c.segredo, { login: dono.login, senha: `errada-${i}` }, { ip: null }))).codigo);
    // O sócio já teve 1 tentativa (acima): mais 2 conferidas e a 3ª da hora é recusada ANTES de conferir.
    expect(resultados).toEqual(["sem_permissao", "sem_permissao", "bloqueado", "bloqueado"]);
    expect(await erros()).toBe(antes);
    // A auditoria registra a tentativa sem nada da conta do cliente.
    const aud = (await sql<{ detalhes: Record<string, unknown> }>`SELECT detalhes FROM auditoria WHERE alvo_tipo = 'loja_online_funcionario' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
    expect(Object.keys(aud.detalhes).sort()).toEqual(["motivo", "operacao"]);
  });
});

describe("convênio no delivery: pedido pendente, a gestão decide (decisão 0047)", () => {
  const CPF = cpfSorteado();
  const OUTRO_CPF = cpfSorteado();
  const CODIGO = `CRACHA${s.toUpperCase()}`;
  let convenioId: number;
  let porCodigo: number;

  const regras = (mudar: Record<string, unknown> = {}) => ({
    empresa: `Empresa CC ${s}`,
    cnpj: null,
    contato: null,
    ativo: true,
    vigenciaInicio: "2026-01-01",
    vigenciaFim: null,
    desconto: { tipo: "porcento", porcento: 20 },
    categorias: [almoco],
    dias: [0, 1, 2, 3, 4, 5, 6],
    horario: null,
    identificacao: "cpf",
    quemPaga: "pessoa",
    limite: null,
    canais: ["salao", "delivery"],
    ...mudar,
  });
  const pedidoDe = async (contaId: number) => (await sql<{ id: number }>`SELECT id FROM cliente_convenio_pedido WHERE conta_id = ${contaId} AND pessoa_id IS NOT NULL ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;

  beforeAll(async () => {
    convenioId = (await salvarConvenio(db, dono, { regras: regras() })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: `Pessoa CC ${s}`, cpf: CPF });
    porCodigo = (await salvarConvenio(db, dono, { regras: regras({ empresa: `Empresa Código ${s}`, identificacao: "codigo", desconto: { tipo: "porcento", porcento: 30 } }) })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId: porCodigo, nome: `Pessoa Código ${s}`, codigo: CODIGO });
  });

  it("a resposta é sempre a mesma (achou, não achou, já pendente); a empresa só aparece depois de aprovar; pendente não dá desconto", async () => {
    const c = await novaConta();
    const naoAchou = await ligarContaAoConvenio(db, c.segredo, { cpf: OUTRO_CPF });
    const achou = await ligarContaAoConvenio(db, c.segredo, { cpf: CPF });
    const deNovo = await ligarContaAoConvenio(db, c.segredo, { cpf: CPF });
    expect(naoAchou).toEqual({ enviado: true, mensagem: PEDIDO_DE_CONVENIO_ENVIADO });
    expect(achou).toEqual(naoAchou);
    expect(deNovo).toEqual(naoAchou);
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ convenios: { empresas: [], aguardando: true } });
    // Pendente: sem desconto.
    expect(await revisar(c.contaId)).toMatchObject({ descontoCentavos: 0, desconto: null });
    // Quem não achou ninguém vê o mesmo "aguardando".
    const outra = await novaConta();
    await ligarContaAoConvenio(db, outra.segredo, { cpf: cpfSorteado() });
    expect(await verContaDoCliente(db, outra.segredo)).toMatchObject({ convenios: { empresas: [], aguardando: true } });
    // A gestão aprova: aparece a empresa e vale o desconto (20% do almoço: 12,00).
    const lista = await pedidosDeVinculo(db, dono);
    const meu = lista.find((p) => p.pessoa === `Pessoa CC ${s}` && p.situacao === "pendente")!;
    expect(meu).toMatchObject({ situacao: "pendente", empresa: `Empresa CC ${s}`, emailMascarado: expect.stringMatching(/^cl\*\*\*@exemplo\.com$/) });
    expect(JSON.stringify(lista)).not.toContain(c.email);
    await decidirPedidoDeVinculo(db, dono, { pedidoId: meu.id, aprovar: true });
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ convenios: { empresas: [`Empresa CC ${s}`] } });
    expect(await revisar(c.contaId)).toMatchObject({ descontoCentavos: 1200, totalCentavos: 6400, desconto: { tipo: "convenio" } });
    // Decidido não se decide de novo; quem não cuida dos convênios não vê nem decide.
    expect((await erroDe(decidirPedidoDeVinculo(db, dono, { pedidoId: meu.id, aprovar: false }))).codigo).toBe("conflito");
    expect((await erroDe(pedidosDeVinculo(db, await atorDoCargo(db, "gerente")))).codigo).toBe("sem_permissao");
  });

  it("o dono verdadeiro pede quando outra conta já está ligada: fica pendente; a gestão desfaz a indevida (com registro) e aprova", async () => {
    const indevida = (await pedidosDeVinculo(db, dono)).find((p) => p.pessoa === `Pessoa CC ${s}` && p.situacao === "ligado")!;
    const verdadeira = await novaConta();
    expect(await ligarContaAoConvenio(db, verdadeira.segredo, { cpf: CPF })).toEqual({ enviado: true, mensagem: PEDIDO_DE_CONVENIO_ENVIADO });
    const pedido = await pedidoDe(verdadeira.contaId);
    expect((await pedidosDeVinculo(db, dono)).find((p) => p.id === pedido)).toMatchObject({ situacao: "pendente", outraLigada: true });
    expect((await erroDe(decidirPedidoDeVinculo(db, dono, { pedidoId: pedido, aprovar: true }))).message).toMatch(/Desfaça aquele vínculo/);
    await desfazerVinculo(db, dono, { pedidoId: indevida.id });
    expect((await sql<{ motivo: string; por: number }>`SELECT motivo, por FROM cliente_convenio_fim WHERE pedido_id = ${indevida.id}`.execute(db)).rows).toEqual([{ motivo: "gestao", por: dono.usuarioId }]);
    await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido, aprovar: true });
    expect(await revisar(verdadeira.contaId)).toMatchObject({ descontoCentavos: 1200 });
    // Auditoria da gestão sem dado do cliente.
    const aud = (await sql<{ detalhes: Record<string, unknown> }>`SELECT detalhes FROM auditoria WHERE alvo_tipo = 'convenio_vinculo' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
    expect(Object.keys(aud.detalhes).sort()).toEqual(["convenioId", "operacao", "pessoaId"]);
  });

  it("por código do crachá; o mesmo CPF em dois convênios: um pedido para cada, e com os dois aprovados vale o maior", async () => {
    const c = await novaConta();
    await ligarContaAoConvenio(db, c.segredo, { codigo: CODIGO.toLowerCase() });
    const p1 = await pedidoDe(c.contaId);
    await decidirPedidoDeVinculo(db, dono, { pedidoId: p1, aprovar: true });
    // 30% do almoço (60,00) = 18,00.
    expect(await revisar(c.contaId)).toMatchObject({ descontoCentavos: 1800, desconto: { texto: `Convênio de empresa (Empresa Código ${s})` } });
    // A pessoa do CPF também está num segundo convênio (10%, todos os produtos e a entrega fora).
    const DOIS = cpfSorteado();
    const a = (await salvarConvenio(db, dono, { regras: regras({ empresa: `Dois A ${s}`, desconto: { tipo: "porcento", porcento: 10 }, categorias: null }) })).id;
    const b = (await salvarConvenio(db, dono, { regras: regras({ empresa: `Dois B ${s}`, desconto: { tipo: "porcento", porcento: 25 } }) })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId: a, nome: `Pessoa Dois A ${s}`, cpf: DOIS });
    await salvarPessoaDoConvenio(db, dono, { convenioId: b, nome: `Pessoa Dois B ${s}`, cpf: DOIS });
    const d = await novaConta();
    await ligarContaAoConvenio(db, d.segredo, { cpf: DOIS });
    const pedidos = (await sql<{ id: number; convenio_id: number }>`SELECT id, convenio_id FROM cliente_convenio_pedido WHERE conta_id = ${d.contaId} ORDER BY id`.execute(db)).rows;
    expect(pedidos.map((x) => x.convenio_id).sort()).toEqual([a, b].sort());
    for (const x of pedidos) await decidirPedidoDeVinculo(db, dono, { pedidoId: x.id, aprovar: true });
    // A: 10% de 70,00 = 7,00; B: 25% do almoço (60,00) = 15,00. Vale o maior, sem somar.
    expect(await revisar(d.contaId)).toMatchObject({ descontoCentavos: 1500, desconto: { texto: `Convênio de empresa (Dois B ${s})` } });
    expect((await verContaDoCliente(db, d.segredo))!.convenios.empresas.sort()).toEqual([`Dois A ${s}`, `Dois B ${s}`].sort());
  });

  it("toda tentativa conta: 20 em paralelo na mesma conta, só 5 chegam à busca; o CPF nunca é guardado", async () => {
    const c = await novaConta();
    const r = await Promise.allSettled(Array.from({ length: 20 }, () => ligarContaAoConvenio(outroDb, c.segredo, { cpf: cpfSorteado() }, { ip: "203.0.113.50" })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(LIMITES_DO_CONVENIO_NA_LOJA.conta10min);
    expect(r.filter((x) => x.status === "rejected" && (x.reason as ErroDeRegra).codigo === "bloqueado")).toHaveLength(20 - LIMITES_DO_CONVENIO_NA_LOJA.conta10min);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${c.contaId} AND tipo = 'convenio_pedido'`.execute(db)).rows[0]!.n).toBe(LIMITES_DO_CONVENIO_NA_LOJA.conta10min);
    // Nenhum CPF em texto no banco (pedidos, eventos, auditoria, limites).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_convenio_pedido p WHERE p::text LIKE ${`%${CPF}%`}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_tentativa t WHERE t::text LIKE ${`%${CPF}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("exclusão a pedido (LGPD): o que fica guardado", () => {
  it("apaga dados, vínculos (com decisões e fins), códigos e contadores; nada da pessoa sobra no banco, inclusive na auditoria", async () => {
    const nome = `Pessoa Apagar ${s}`;
    const tel = telefone();
    const c = await novaConta({ nome, telefone: tel });
    await guardarNaContaDoCliente(db, c.segredo, { endereco: { bairroId: bairro, rua: `Rua Secreta ${s}`, numero: "7" }, carrinho: [{ produtoId: prato, quantidade: 1 }] });
    await pedirCodigoDeEntrada(db, { email: c.email }, enviadorSimulado);
    // Vínculos: funcionário (com tentativa errada na auditoria) e convênio (aprovado e depois desligado).
    const login = `func.apagar.${s}`;
    await criarUsuario(db, gerente, { nome: `Funcionário Apagar ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    await erroDe(ligarContaAoFuncionario(db, c.segredo, { login, senha: "errada-1" }, { ip: "203.0.113.99" }));
    await ligarContaAoFuncionario(db, c.segredo, { login, senha: SENHA_DE_TESTE }, { ip: "203.0.113.99" });
    const cpf = cpfSorteado();
    const conv = (await salvarConvenio(db, dono, {
      regras: { empresa: `Apagar ${s}`, cnpj: null, contato: null, ativo: true, vigenciaInicio: "2026-01-01", vigenciaFim: null, desconto: { tipo: "porcento", porcento: 5 }, categorias: null, dias: [0, 1, 2, 3, 4, 5, 6], horario: null, identificacao: "cpf", quemPaga: "pessoa", limite: null, canais: ["delivery"] },
    })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId: conv, nome: `Pessoa Lista ${s}`, cpf });
    await ligarContaAoConvenio(db, c.segredo, { cpf });
    const pedido = (await sql<{ id: number }>`SELECT id FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!.id;
    await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido, aprovar: true });
    expect((await erroDe(apagarContaDoCliente(db, c.segredo, {}))).message).toMatch(/Confirme/);
    await apagarContaDoCliente(db, c.segredo, { confirmar: true });
    expect(await contaDaSessao(db, c.segredo)).toBeNull();
    // Varredura do banco inteiro (todas as tabelas, inclusive a auditoria, os vínculos e os limites).
    const h = resumoCurtoDoEmail(c.email);
    const tabelas = (await sql<{ t: string }>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`.execute(db)).rows.map((r) => r.t);
    for (const procurado of [c.email, nome, tel, `Rua Secreta ${s}`, h]) {
      for (const t of tabelas) {
        const achou = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} x WHERE x::text ILIKE ${`%${procurado}%`}`.execute(db)).rows[0]!.n;
        expect(achou, `${procurado} em ${t}`).toBe(0);
      }
    }
    // Nenhum vínculo da conta sobrou; nenhuma linha da auditoria liga a conta a uma pessoa.
    for (const t of ["cliente_funcionario", "cliente_convenio_pedido"])
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n, t).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_tentativa WHERE chave LIKE ${`%:conta:${c.contaId}`}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE detalhes::text ILIKE '%conta%' AND detalhes::text LIKE ${`%${c.contaId}%`} AND alvo_tipo IN ('loja_online_funcionario', 'convenio_vinculo')`.execute(db)).rows[0]!.n).toBe(0);
    // O que fica: o número e a data da conta, a hora da exclusão, o aceite (versão e hora) e os eventos.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_conta_fim WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await sql<{ versao: string }>`SELECT versao FROM cliente_aceite WHERE conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ versao: VERSAO_DO_ACEITE }]);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${c.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("apagada");
    // Fora da exclusão, os vínculos continuam só de inserção.
    await expect(sql`DELETE FROM cliente_convenio_pedido WHERE id = -1`.execute(db)).resolves.toBeDefined();
    const qualquer = (await sql<{ id: number }>`SELECT id FROM cliente_convenio_pedido ORDER BY id LIMIT 1`.execute(db)).rows[0];
    if (qualquer) await expect(sql`DELETE FROM cliente_convenio_pedido WHERE id = ${qualquer.id}`.execute(db)).rejects.toThrow(/só de inserção/);
    // O mesmo e-mail pode criar uma conta nova (outra, do zero).
    const de2 = await novaConta({ email: c.email });
    expect(de2.contaId).not.toBe(c.contaId);
  });

  it("a gestão só vê quantas contas existem: nenhum nome, e-mail ou telefone", async () => {
    const tel = telefone();
    const c = await novaConta({ nome: `Visível Não ${s}`, telefone: tel });
    const g = await verLojaOnline(db, gerente);
    expect(g.contasDeClientes).toBeGreaterThanOrEqual(1);
    const texto = JSON.stringify(g);
    for (const x of [c.email, tel, `Visível Não ${s}`]) expect(texto).not.toContain(x);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria a WHERE a::text ILIKE ${`%${tel}%`} OR a::text ILIKE ${`%${c.email}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("identificação leve (convidado)", () => {
  it("sem conta e sem nome e telefone, o pedido não fecha; com eles, sim (e nada fica guardado)", async () => {
    const sem = await revisar(null);
    expect(sem.identificacao).toBeNull();
    expect(sem.impedimentos).toContain("Informe seu nome e telefone (ou entre na sua conta).");
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados`.execute(db)).rows[0]!.n;
    const com = await revisar(null, { cliente: { nome: "Convidado Teste", telefone: "(32) 3222-1111" } });
    expect(com).toMatchObject({ identificacao: "convidado", pronto: true });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados`.execute(db)).rows[0]!.n).toBe(antes);
    expect((await erroDe(revisar(null, { cliente: { nome: "X", telefone: "1" } }))).codigo).toBe("dados_invalidos");
  });
});
