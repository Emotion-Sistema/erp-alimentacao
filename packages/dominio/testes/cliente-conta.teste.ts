/**
 * Conta do cliente da loja online e descontos no delivery (E26 parte 2, decisão 0053; RC-21, RC-13 §3a, decisão 0047).
 * Contra PostgreSQL real, só dados fictícios. Login sem senha com código (simulador), dados mínimos, aceite com versão,
 * exclusão a pedido (o que fica guardado: nada que identifique a pessoa, conferido no banco INTEIRO), desconto de
 * funcionário (produtos + entrega) e de convênio, sem acumular (vale o maior).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  CODIGOS_POR_HORA,
  contaDaSessao,
  criarUsuario,
  desligarContaDoFuncionario,
  enviadorDoAmbiente,
  enviadorSimulado,
  entrarComCodigo,
  ErroDeRegra,
  guardarNaContaDoCliente,
  ligarContaAoConvenio,
  ligarContaAoFuncionario,
  mudarDadosDoCliente,
  pedirCodigoDeEntrada,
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
  VERSAO_DO_ACEITE,
  verContaDoCliente,
  verLojaOnline,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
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
afterAll(() => db.destroy());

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
    expect(await verContaDoCliente(db, segredo)).toEqual({ nome: "Ana Lima", email: e, telefone: "32999990000", endereco: null, carrinho: null, funcionario: false, convenio: null });
    // O aceite fica com a versão e a hora; o código não entra de novo.
    const contaId = (await contaDaSessao(db, segredo))!.contaId;
    expect((await sql<{ versao: string }>`SELECT versao FROM cliente_aceite WHERE conta_id = ${contaId}`.execute(db)).rows).toEqual([{ versao: VERSAO_DO_ACEITE }]);
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: pedido.codigoDeTeste }))).codigo).toBe("nao_autenticado");
    // Da segunda vez, entra direto (sem cadastro) e não cria outra conta.
    const de2 = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    expect(await entrarComCodigo(db, { email: e, codigo: de2.codigoDeTeste })).toMatchObject({ entrou: true, criada: false });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados WHERE email = ${e}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("a resposta do código é a mesma com ou sem conta; sem envio ligado, a conta não está disponível", async () => {
    const { email: comConta } = await novaConta();
    const a = await pedirCodigoDeEntrada(db, { email: comConta }, enviadorSimulado);
    const b = await pedirCodigoDeEntrada(db, { email: email() }, enviadorSimulado);
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    expect({ ...a, codigoDeTeste: "" }).toEqual({ ...b, codigoDeTeste: "" });
    // Sem o simulador (e sem serviço de verdade), o código nem é gerado: o cliente pede como convidado.
    const e = await erroDe(pedirCodigoDeEntrada(db, { email: email() }, null));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/pedir sem conta/);
    // O simulador nunca liga em produção nem sem estar declarado fora dos testes.
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "producao", ERP_CODIGO_ENVIO: "simulador" }).enviador).toBeNull();
    expect(enviadorDoAmbiente({ NODE_ENV: "production" }).enviador).toBeNull();
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "homologacao" }).enviador).toBeNull();
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "homologacao", ERP_CODIGO_ENVIO: "simulador" }).enviador?.simulacao).toBe(true);
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "treino" }).enviador?.simulacao).toBe(true);
    expect(enviadorDoAmbiente({ ERP_AMBIENTE: "homologacao", ERP_CODIGO_ENVIO: "um_servico" })).toEqual({ enviador: null, motivo: 'envio "um_servico" ainda não existe' });
  });

  it("código errado: 5 tentativas e bloqueia; código vencido não entra; o novo derruba o anterior; 5 por hora", async () => {
    const e = email();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    const errado = codigoDeTeste === "000000" ? "000001" : "000000";
    const codigos: string[] = [];
    for (let i = 0; i < 5; i++) codigos.push((await erroDe(entrarComCodigo(db, { email: e, codigo: errado }))).codigo);
    expect(codigos).toEqual(["nao_autenticado", "nao_autenticado", "nao_autenticado", "nao_autenticado", "bloqueado"]);
    // Nem o certo entra depois do bloqueio.
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: codigoDeTeste }))).codigo).toBe("bloqueado");
    // O novo vale; o anterior não.
    const velho = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    const novo = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    if (velho.codigoDeTeste !== novo.codigoDeTeste) expect((await erroDe(entrarComCodigo(db, { email: e, codigo: velho.codigoDeTeste! }))).codigo).toBe("nao_autenticado");
    await sql`UPDATE cliente_codigo SET criado_em = now() - interval '20 minutes', expira_em = now() - interval '10 minutes' WHERE id = (SELECT max(id) FROM cliente_codigo)`.execute(db);
    expect((await erroDe(entrarComCodigo(db, { email: e, codigo: novo.codigoDeTeste! }))).message).toMatch(/vencido/);
    // 3 já foram pedidos nesta hora; o limite é por e-mail.
    for (let i = 3; i < CODIGOS_POR_HORA; i++) await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    expect((await erroDe(pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado))).codigo).toBe("bloqueado");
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
    const v = await verContaDoCliente(db, c.segredo);
    expect(v).toMatchObject({ endereco, carrinho });
    await mudarDadosDoCliente(db, c.segredo, { nome: "Novo Nome", telefone: "(32) 98888-7777" });
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ nome: "Novo Nome", telefone: "32988887777" });
    const eventos = (await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${c.contaId} ORDER BY id`.execute(db)).rows.map((x) => x.tipo);
    expect(eventos).toEqual(["criada", "entrou", "endereco_mudou", "dados_mudaram"]);
    // Preço no carrinho guardado: recusado (o preço é sempre da revisão).
    expect((await erroDe(guardarNaContaDoCliente(db, c.segredo, { carrinho: [{ produtoId: prato, quantidade: 1, precoCentavos: 1 }] }))).codigo).toBe("dados_invalidos");
    // Sem conta logada: nada.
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

describe("exclusão a pedido (LGPD): o que fica guardado", () => {
  it("apagar tira nome, e-mail, telefone, endereço, carrinho, vínculos e códigos de TODO o banco; ficam só número, aceite e eventos", async () => {
    const nome = `Pessoa Apagar ${s}`;
    const tel = telefone();
    const c = await novaConta({ nome, telefone: tel });
    await guardarNaContaDoCliente(db, c.segredo, { endereco: { bairroId: bairro, rua: `Rua Secreta ${s}`, numero: "7" }, carrinho: [{ produtoId: prato, quantidade: 1 }] });
    await pedirCodigoDeEntrada(db, { email: c.email }, enviadorSimulado);
    expect((await erroDe(apagarContaDoCliente(db, c.segredo, {}))).message).toMatch(/Confirme/);
    await apagarContaDoCliente(db, c.segredo, { confirmar: true });
    expect(await contaDaSessao(db, c.segredo)).toBeNull();
    expect(await verContaDoCliente(db, c.segredo)).toBeNull();
    // Varredura do banco inteiro (todas as tabelas, inclusive a auditoria): nenhum dado da pessoa sobrou.
    const tabelas = (await sql<{ t: string }>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`.execute(db)).rows.map((r) => r.t);
    for (const procurado of [c.email, nome, tel, `Rua Secreta ${s}`]) {
      for (const t of tabelas) {
        const achou = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} x WHERE x::text ILIKE ${`%${procurado}%`}`.execute(db)).rows[0]!.n;
        expect(achou, `${procurado} em ${t}`).toBe(0);
      }
    }
    // O que fica: o número e a data da conta, a hora da exclusão, o aceite (versão e hora) e os eventos.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_conta_fim WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await sql<{ versao: string }>`SELECT versao FROM cliente_aceite WHERE conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ versao: VERSAO_DO_ACEITE }]);
    expect((await sql<{ tipo: string }>`SELECT tipo FROM cliente_evento WHERE conta_id = ${c.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.tipo).toBe("apagada");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_codigo WHERE email_resumo = sha256(convert_to(${`email:${c.email}`}, 'UTF8'))`.execute(db)).rows[0]!.n).toBe(0);
    // O mesmo e-mail pode criar uma conta nova (outra, do zero).
    const de2 = await novaConta({ email: c.email });
    expect(de2.contaId).not.toBe(c.contaId);
    expect(await verContaDoCliente(db, de2.segredo)).toMatchObject({ endereco: null, carrinho: null });
  });

  it("a gestão só vê quantas contas existem: nenhum nome, e-mail ou telefone", async () => {
    const tel = telefone();
    const c = await novaConta({ nome: `Visível Não ${s}`, telefone: tel });
    const g = await verLojaOnline(db, gerente);
    expect(g.contasDeClientes).toBeGreaterThanOrEqual(1);
    const texto = JSON.stringify(g);
    for (const x of [c.email, tel, `Visível Não ${s}`]) expect(texto).not.toContain(x);
    // A auditoria também não guarda o dado do cliente.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria a WHERE a::text ILIKE ${`%${tel}%`} OR a::text ILIKE ${`%${c.email}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("desconto de funcionário no delivery (RC-13 §3a)", () => {
  it("liga com usuário e senha; 15% sobre produtos + entrega; desligado do cadastro, perde na hora", async () => {
    const login = `func.cc.${s}`;
    await criarUsuario(db, gerente, { nome: `Funcionário CC ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const c = await novaConta();
    // Sem ligar: sem desconto.
    expect(await revisar(c.contaId)).toMatchObject({ subtotalCentavos: 7000, taxaEntregaCentavos: 600, descontoCentavos: 0, totalCentavos: 7600, desconto: null, identificacao: "conta" });
    expect((await erroDe(ligarContaAoFuncionario(db, c.segredo, { login, senha: "errada-123" }, { ip: null }))).message).toBe("Usuário ou senha do funcionário incorretos.");
    expect(await ligarContaAoFuncionario(db, c.segredo, { login, senha: SENHA_DE_TESTE }, { ip: null })).toMatchObject({ funcionario: true });
    // 15% de (70,00 + 6,00) = 11,40.
    const r = await revisar(c.contaId);
    expect(r).toMatchObject({ descontoCentavos: 1140, totalCentavos: 6460, desconto: { tipo: "funcionario", texto: expect.stringMatching(/15%/) } });
    // Convidado com o mesmo carrinho: sem desconto.
    expect((await revisar(null, { cliente: { nome: "Convidado", telefone: "32999990000" } })).descontoCentavos).toBe(0);
    // Uma conta por funcionário.
    const outra = await novaConta();
    expect((await erroDe(ligarContaAoFuncionario(db, outra.segredo, { login, senha: SENHA_DE_TESTE }, { ip: null }))).codigo).toBe("conflito");
    // Desligado do cadastro: o desconto some sozinho, com o aviso.
    await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE login = ${login}`.execute(db);
    const depois = await revisar(c.contaId);
    expect(depois).toMatchObject({ descontoCentavos: 0, desconto: null });
    expect(depois.avisos).toContain("O desconto de funcionário não vale: o cadastro de funcionário não está ativo.");
    await desligarContaDoFuncionario(db, c.segredo);
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ funcionario: false });
  });

  it("sócio não liga (a senha sozinha não basta); 5 erros seguidos bloqueiam a conta", async () => {
    const c = await novaConta();
    expect((await erroDe(ligarContaAoFuncionario(db, c.segredo, { login: dono.login, senha: SENHA_DE_TESTE }, { ip: null }))).message).toMatch(/Sócios e administrador/);
    const outra = await novaConta();
    const codigos: string[] = [];
    for (let i = 0; i < 6; i++) codigos.push((await erroDe(ligarContaAoFuncionario(db, outra.segredo, { login: `nao.existe.${s}`, senha: "qualquer-123" }, { ip: null }))).codigo);
    expect(codigos.slice(0, 5).every((x) => x === "sem_permissao")).toBe(true);
    expect(codigos[5]).toBe("bloqueado");
  });
});

describe("convênio no delivery (decisão 0047) e vale o maior", () => {
  const CPF = cpfSorteado();
  const OUTRO_CPF = cpfSorteado();
  let convenioId: number;

  beforeAll(async () => {
    const c = await salvarConvenio(db, dono, {
      regras: {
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
      },
    });
    convenioId = c.id;
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: `Pessoa CC ${s}`, cpf: CPF });
  });

  it("liga pelo CPF (errado conta tentativa, sem guardar o CPF); 20% só no almoço; vale o maior com o de funcionário", async () => {
    const c = await novaConta();
    const errado = await erroDe(ligarContaAoConvenio(db, c.segredo, { cpf: OUTRO_CPF }));
    expect(errado.codigo).toBe("sem_permissao");
    expect((await erroDe(ligarContaAoConvenio(db, c.segredo, { cpf: "123" }))).message).toMatch(/CPF inválido/);
    expect(await ligarContaAoConvenio(db, c.segredo, { cpf: CPF })).toMatchObject({ convenio: { empresa: `Empresa CC ${s}` } });
    // 20% do almoço (2 x 30,00 = 60,00): 12,00; o suco e a entrega ficam de fora.
    expect(await revisar(c.contaId)).toMatchObject({ descontoCentavos: 1200, totalCentavos: 6400, desconto: { tipo: "convenio" } });
    // A mesma conta também é de funcionário: 15% de 76,00 = 11,40 < 12,00 -> fica o convênio; com mais suco, vira o funcionário.
    const login = `func.cv.${s}`;
    await criarUsuario(db, gerente, { nome: `Funcionário CV ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    await ligarContaAoFuncionario(db, c.segredo, { login, senha: SENHA_DE_TESTE }, { ip: null });
    expect((await revisar(c.contaId)).desconto?.tipo).toBe("convenio");
    const maisSuco = await revisar(c.contaId, { itens: [{ produtoId: prato, quantidade: 2 }, { produtoId: suco, quantidade: 10 }] });
    // Funcionário: 15% de (60 + 100 + 6) = 24,90; convênio: 12,00. Vale o maior, sem somar.
    expect(maisSuco).toMatchObject({ descontoCentavos: 2490, desconto: { tipo: "funcionario" } });
    // Nenhum CPF em texto no banco.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento e WHERE e::text LIKE ${`%${CPF}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("convênio fora do canal delivery não é achado; pessoa já ligada em outra conta: recusado", async () => {
    const c = await novaConta();
    expect((await erroDe(ligarContaAoConvenio(db, c.segredo, { cpf: CPF }))).codigo).toBe("conflito");
    const soSalao = await salvarConvenio(db, dono, {
      regras: { empresa: `Só salão ${s}`, cnpj: null, contato: null, ativo: true, vigenciaInicio: "2026-01-01", vigenciaFim: null, desconto: { tipo: "porcento", porcento: 50 }, categorias: null, dias: [0, 1, 2, 3, 4, 5, 6], horario: null, identificacao: "cpf", quemPaga: "pessoa", limite: null, canais: ["salao"] },
    });
    await salvarPessoaDoConvenio(db, dono, { convenioId: soSalao.id, nome: `Pessoa Salão ${s}`, cpf: OUTRO_CPF });
    const outra = await novaConta();
    expect((await erroDe(ligarContaAoConvenio(db, outra.segredo, { cpf: OUTRO_CPF }))).codigo).toBe("sem_permissao");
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
