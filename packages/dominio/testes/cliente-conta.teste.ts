/**
 * Conta do cliente da loja online e descontos no delivery (E26 parte 2, decisão 0053; RC-21, RC-13 §3a, decisão 0047).
 * Contra PostgreSQL real, só dados fictícios. Login sem senha com código (simulador), dados mínimos, aceite com versão,
 * exclusão a pedido (o que fica guardado: nada que identifique a pessoa, conferido no banco INTEIRO), desconto de
 * funcionário (produtos + entrega; ligado com o código de uso único gerado na gestão, decisão 0061) e de convênio (o pedido nasce
 * pendente e a gestão decide; a resposta é sempre a mesma), sem acumular (vale o maior). Rajadas em paralelo.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  CODIGOS_POR_DIA,
  CODIGOS_POR_HORA,
  contaDaSessao,
  CONTADOR_SEM_DESCONTO,
  CONTADOR_SEM_OUTRO_CARGO,
  cpfFicticio, criarUsuario,
  darCargo,
  decidirPedidoDeVinculo,
  desfazerVinculo,
  desligarContaDoFuncionario,
  ENDERECO_DA_PRIVACIDADE,
  enviadorDoAmbiente,
  enviadorSimulado,
  entrarComCodigo,
  CODIGO_DO_VINCULO_NAO_CONFERE,
  ENTRADAS_NO_APARELHO_HORA,
  ENTRADAS_POR_EMAIL,
  ENTRADAS_POR_EMAIL_DIA,
  ENTRADAS_POR_EMAIL_E_IP,
  limparDadosCurtosDaLoja,
  ErroDeRegra,
  FUNCIONARIO_NAO_LIGOU,
  DESCONTO_DE_FUNCIONARIO_NAO_VALE,
  mudarChaveDoDesconto,
  SEM_DESCONTO_DE_FUNCIONARIO,
  guardarNaContaDoCliente,
  ligarContaAoConvenio,
  gerarMeuCodigoDaLoja,
  ligarContaAoFuncionario,
  LIMITES_DO_CONVENIO_NA_LOJA,
  LIMITES_DO_FUNCIONARIO,
  mudarDadosDoCliente,
  PARAMETROS_DO_RESUMO,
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
import { abrirSempre, atorDoCargo, bancoDeTeste, cargoDeDadoAntigo, naMesmaJanela, prepararDados, zerarJanelaDoCodigoDaLoja } from "./apoio";
import { anotarConvenios } from "./apoio-convenios";

// O scrypt e o banco de verdade, só observados: o teste do cálculo que falha (convênio no delivery) anota cada convênio
// pego, cada resumo que começa e a falha, na ordem (revisão do PR 374). Fora daquele teste, nada é anotado.
const resumos = vi.hoisted(() => ({ anotar: false, eventos: [] as string[] }));
vi.mock("node:crypto", async (original) => {
  const m = await original<typeof import("node:crypto")>();
  const scrypt = ((...args: Parameters<typeof m.scrypt>) => {
    if (resumos.anotar) resumos.eventos.push("começou");
    try {
      return m.scrypt(...args);
    } catch (e) {
      if (resumos.anotar) resumos.eventos.push("falhou");
      throw e;
    }
  }) as typeof m.scrypt;
  return { ...m, default: { ...m, scrypt }, scrypt };
});
// E cada convênio que a busca do delivery PEGA (a consulta do sal), na mesma lista: depois da falha, nenhum.
vi.mock("@erp/banco", async (original) => {
  const m = await original<typeof import("@erp/banco")>();
  const sql = Object.assign((partes: TemplateStringsArray, ...valores: unknown[]) => {
    if (resumos.anotar && partes.join("").includes("loja_convenio_para_conferir")) resumos.eventos.push("pegou");
    return m.sql(partes, ...valores);
  }, m.sql) as typeof m.sql;
  return { ...m, sql };
});

/** Desliga os convênios que o teste criou (apoio-convenios). */
let desligarConvenios: () => Promise<void>;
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
  desligarConvenios = await anotarConvenios(db, dono);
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
  await desligarConvenios();
  await outroDb.destroy();
  await db.destroy();
});

describe("entrar sem senha (código no e-mail, pelo simulador)", () => {
  it("primeira vez: pede o cadastro sem gastar o código; com nome, telefone e aceite cria a conta e entra", async () => {
    const e = email();
    const pedido = await pedirCodigoDeEntrada(db, { email: `  ${e.toUpperCase()} ` }, enviadorSimulado);
    expect(pedido).toEqual({ enviado: true, valeMinutos: 10, codigoDeTeste: expect.stringMatching(/^\d{6}$/), aparelho: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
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
      convenios: { empresas: [], codigosAguardando: [] },
      // Os pedidos online da conta (E28, decisão 0068): nenhum ainda.
      pedidos: [],
      // O Clube E-MOTION (decisão 0072): a conta nova não é membro.
      clube: expect.objectContaining({ membro: null }),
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
    expect({ ...a, codigoDeTeste: "", aparelho: "" }).toEqual({ ...b, codigoDeTeste: "", aparelho: "" });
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

  it("um código novo NÃO derruba o anterior; só os 2 últimos valem; 5 por hora e 10 por dia por e-mail; vencido não entra", async () => {
    // Os tetos por hora e por dia são janelas fixas (pelo relógio do banco): a rajada fica numa só (e-mail novo a cada vez).
    await naMesmaJanela(db, ["hora", "dia"], async () => {
      const e = email();
      const velho = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
      const segundo = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
      // Pedir um código novo não tira a entrada pelo anterior: os 2 últimos valem.
      expect(await entrarComCodigo(db, { email: e, codigo: velho.codigoDeTeste })).toEqual({ entrou: false, precisaCadastro: true });
      // O terceiro tira o primeiro (só os 2 últimos); o segundo continua valendo.
      const terceiro = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
      if (velho.codigoDeTeste !== segundo.codigoDeTeste && velho.codigoDeTeste !== terceiro.codigoDeTeste)
        expect((await erroDe(entrarComCodigo(db, { email: e, codigo: velho.codigoDeTeste }))).codigo).toBe("nao_autenticado");
      expect(await entrarComCodigo(db, { email: e, codigo: segundo.codigoDeTeste })).toEqual({ entrou: false, precisaCadastro: true });
      for (let i = 3; i < CODIGOS_POR_HORA; i++) await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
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
  });

  it("força bruta em paralelo: do mesmo IP, só 5 tentativas chegam a conferir; de muitos IPs, só 30 no total", async () => {
    // Os tetos por hora e por dia são janelas fixas (pelo relógio do banco): a rajada fica numa só (e-mail novo a cada vez).
    await naMesmaJanela(db, ["hora", "dia"], async () => {
      const e = email();
      const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
      const errados = Array.from({ length: 40 }, (_, i) => String((Number(codigoDeTeste) + 1 + i) % 1_000_000).padStart(6, "0"));
      const doMesmoIp = await Promise.all(errados.map((codigo) => erroDe(entrarComCodigo(outroDb, { email: e, codigo }, { ip: "203.0.113.7" }))));
      expect(doMesmoIp.filter((x) => x.codigo === "nao_autenticado")).toHaveLength(ENTRADAS_POR_EMAIL_E_IP);
      expect(doMesmoIp.filter((x) => x.codigo === "bloqueado")).toHaveLength(40 - ENTRADAS_POR_EMAIL_E_IP);
      // De 40 IPs diferentes (já são 5 tentativas do e-mail): só 25 a mais chegam a conferir (30 por hora no total).
      const deMuitos = await Promise.all(errados.map((codigo, i) => erroDe(entrarComCodigo(outroDb, { email: e, codigo }, { ip: `198.51.100.${i + 1}` }))));
      expect(deMuitos.filter((x) => x.codigo === "nao_autenticado")).toHaveLength(ENTRADAS_POR_EMAIL - ENTRADAS_POR_EMAIL_E_IP);
      // Passou do teto do e-mail: fora do aparelho que pediu o código, nem o código certo entra nesta hora.
      expect((await erroDe(entrarComCodigo(db, { email: e, codigo: codigoDeTeste }, { ip: "192.0.2.1" }))).codigo).toBe("bloqueado");
      // O teto do dia por e-mail (fora do aparelho que pediu): passa a hora, sobra o do dia.
      const h = resumoCurtoDoEmail(e);
      await sql`UPDATE limite_tentativa SET contagem = 0 WHERE chave = ${`entrar:em:${h}`}`.execute(db);
      await sql`UPDATE limite_tentativa SET contagem = ${ENTRADAS_POR_EMAIL_DIA} WHERE chave = ${`entrar:em-dia:${h}`}`.execute(db);
      expect((await erroDe(entrarComCodigo(db, { email: e, codigo: codigoDeTeste }, { ip: "192.0.2.2" }))).codigo).toBe("bloqueado");
    });
  });

  it("caso do revisor: 30 erros de 6 IPs esgotam o e-mail, mas a dona entra de outro IP pelo aparelho onde pediu o código", async () => {
    // Os tetos por hora e por dia são janelas fixas (pelo relógio do banco): a rajada fica numa só (e-mail novo a cada vez).
    await naMesmaJanela(db, ["hora", "dia"], async () => {
      const e = email();
      const dona = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
      // O atacante também pede códigos (para empurrar o da dona para fora dos 2 últimos do e-mail).
      const atacante = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
      await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado, atacante.aparelho);
      const errados = Array.from({ length: 30 }, (_, i) => String((Number(dona.codigoDeTeste) + 1 + i) % 1_000_000).padStart(6, "0"));
      const r = await Promise.all(errados.map((codigo, i) => erroDe(entrarComCodigo(outroDb, { email: e, codigo }, { ip: `203.0.113.${10 + (i % 6)}` }))));
      expect(r.filter((x) => x.codigo === "nao_autenticado")).toHaveLength(ENTRADAS_POR_EMAIL);
      // O e-mail está esgotado para quem não pediu o código neste aparelho.
      expect((await erroDe(entrarComCodigo(db, { email: e, codigo: dona.codigoDeTeste }, { ip: "203.0.113.99" }))).codigo).toBe("bloqueado");
      // A dona, de outro IP, no aparelho onde pediu: entra (o limite dela é só dela).
      const entrou = await entrarComCodigo(
        db,
        { email: e, codigo: dona.codigoDeTeste, cadastro: { nome: `Dona ${s}`, telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } },
        { ip: "198.51.100.200", aparelho: dona.aparelho },
      );
      expect(entrou).toMatchObject({ entrou: true, criada: true });
      // No aparelho, também há teto (5 por hora): força bruta por ali para em 5.
      const outro = email();
      const meu = await pedirCodigoDeEntrada(db, { email: outro }, enviadorSimulado);
      const noAparelho = await Promise.all(
        errados.slice(0, 12).map((codigo) => erroDe(entrarComCodigo(outroDb, { email: outro, codigo: codigo === meu.codigoDeTeste ? "000000" : codigo }, { ip: null, aparelho: meu.aparelho }))),
      );
      expect(noAparelho.filter((x) => x.codigo === "nao_autenticado")).toHaveLength(ENTRADAS_NO_APARELHO_HORA);
      // Os 2 últimos códigos do aparelho: o terceiro pedido no mesmo aparelho tira o primeiro.
      const x = email();
      const a1 = await pedirCodigoDeEntrada(db, { email: x }, enviadorSimulado);
      const a2 = await pedirCodigoDeEntrada(db, { email: x }, enviadorSimulado, a1.aparelho);
      const a3 = await pedirCodigoDeEntrada(db, { email: x }, enviadorSimulado, a1.aparelho);
      expect(a2.aparelho).toBe(a1.aparelho);
      expect(a3.aparelho).toBe(a1.aparelho);
      if (a1.codigoDeTeste !== a2.codigoDeTeste && a1.codigoDeTeste !== a3.codigoDeTeste)
        expect((await erroDe(entrarComCodigo(db, { email: x, codigo: a1.codigoDeTeste }, { ip: null, aparelho: a1.aparelho }))).codigo).toBe("nao_autenticado");
      expect(await entrarComCodigo(db, { email: x, codigo: a2.codigoDeTeste }, { ip: null, aparelho: a1.aparelho })).toEqual({ entrou: false, precisaCadastro: true });
    });
  });

  it("limpeza curta (o worker roda de hora em hora): códigos com mais de um dia e contagens com mais de 2 dias somem", async () => {
    const e = email();
    await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
    await sql`UPDATE cliente_codigo SET criado_em = now() - interval '25 hours', expira_em = now() - interval '24 hours'
      WHERE email_resumo = sha256(convert_to(${`email:${e}`}, 'UTF8'))`.execute(db);
    await sql`UPDATE limite_tentativa SET janela = now() - interval '3 days' WHERE chave = ${`codigo:em:${resumoCurtoDoEmail(e)}`}`.execute(db);
    const r = await limparDadosCurtosDaLoja(db);
    expect(r.codigos).toBeGreaterThanOrEqual(1);
    expect(r.tentativas).toBeGreaterThanOrEqual(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_codigo WHERE email_resumo = sha256(convert_to(${`email:${e}`}, 'UTF8'))`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_tentativa WHERE chave = ${`codigo:em:${resumoCurtoDoEmail(e)}`}`.execute(db)).rows[0]!.n).toBe(0);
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
  // A janela de 15 minutos do limite de tentativas do código só para cada teste (o banco é dividido com outros arquivos).
  beforeEach(() => zerarJanelaDoCodigoDaLoja(db));
  /** O código de uso único que o próprio funcionário gera na gestão (decisão 0061). */
  const codigoDe = async (login: string, cargo = "atendente") => (await gerarMeuCodigoDaLoja(db, await atorDoCargo(db, cargo, login), {})).codigo;

  it("liga com o código gerado na gestão; 15% sobre produtos + entrega; desligar vira registro; desligado do cadastro perde na hora", async () => {
    const login = `func.cc.${s}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Funcionário CC ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const c = await novaConta();
    expect(await revisar(c.contaId)).toMatchObject({ subtotalCentavos: 7000, taxaEntregaCentavos: 600, descontoCentavos: 0, totalCentavos: 7600, desconto: null, identificacao: "conta" });
    // A senha do sistema não serve mais na loja (decisão 0061): o corpo antigo é recusado.
    expect((await erroDe(ligarContaAoFuncionario(db, c.segredo, { login, senha: SENHA_DE_TESTE }, { ip: null }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(ligarContaAoFuncionario(db, c.segredo, { codigo: "ABCDE23456" }, { ip: null }))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    expect(await ligarContaAoFuncionario(db, c.segredo, { codigo: await codigoDe(login) }, { ip: null })).toMatchObject({ funcionario: true });
    // 15% de (70,00 + 6,00) = 11,40.
    expect(await revisar(c.contaId)).toMatchObject({ descontoCentavos: 1140, totalCentavos: 6460, desconto: { tipo: "funcionario", texto: expect.stringMatching(/15%/) } });
    expect((await revisar(null, { cliente: { nome: "Convidado", telefone: "32999990000" } })).descontoCentavos).toBe(0);
    // Desligar: o vínculo ganha o fim (quem e quando); nada é apagado.
    await desligarContaDoFuncionario(db, c.segredo);
    expect(await verContaDoCliente(db, c.segredo)).toMatchObject({ funcionario: false });
    expect((await sql<{ motivo: string; por: number | null }>`SELECT x.motivo, x.por FROM cliente_funcionario f JOIN cliente_funcionario_fim x ON x.vinculo_id = f.id WHERE f.conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ motivo: "cliente", por: null }]);
    await expect(sql`DELETE FROM cliente_funcionario WHERE conta_id = ${c.contaId}`.execute(db)).rejects.toThrow(/só de inserção/);
    // Liga de novo (outro código) e o cadastro é desligado: o desconto some sozinho, com o aviso.
    await ligarContaAoFuncionario(db, c.segredo, { codigo: await codigoDe(login) }, { ip: null });
    await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE login = ${login}`.execute(db);
    const depois = await revisar(c.contaId);
    expect(depois).toMatchObject({ descontoCentavos: 0, desconto: null });
    expect(depois.avisos).toContain(DESCONTO_DE_FUNCIONARIO_NAO_VALE);
  });

  it("decisão 0062: sócio e gerente têm o desconto pela loja (padrão \"sim\"); o contador externo nunca (item 9, migração 0084)", async () => {
    for (const cargo of ["gerente_geral", "gerente", "contador"] as const) {
      const login = `func.socio.${cargo.replace("_", ".")}.${s}`;
      const u = await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Funcionário ${cargo} ${s}`, login, senha: SENHA_DE_TESTE, cargo });
      expect(u.desconto.ligado, cargo).toBe(cargo !== "contador");
      if (cargo === "contador") {
        // O contador nem tem a ação de gerar o código (0062 H7, 17/12/2026).
        expect((await erroDe(codigoDe(login, cargo))).codigo).toBe("sem_permissao");
        // Ninguém liga a chave dele, e ele continua sem gerar o código.
        expect((await erroDe(mudarChaveDoDesconto(db, dono, u.id, { ligado: true }))).message).toBe(CONTADOR_SEM_DESCONTO);
        expect((await erroDe(codigoDe(login, cargo))).codigo).toBe("sem_permissao");
        // Desde 26/12/2026 o contador não ganha outro cargo (decisão 0041, item 9). Com outro cargo de dado antigo
        // (atendente), ele tem a ação pelo atendente, mas a regra estrita (0084) recusa o código.
        expect((await erroDe(darCargo(db, dono, u.id, { cargo: "atendente" }))).message).toBe(CONTADOR_SEM_OUTRO_CARGO);
        await cargoDeDadoAntigo(db, u.id, "atendente", dono.usuarioId);
        expect((await erroDe(codigoDe(login, "atendente"))).message).toBe(SEM_DESCONTO_DE_FUNCIONARIO);
        continue;
      }
      const c = await novaConta();
      await ligarContaAoFuncionario(db, c.segredo, { codigo: await codigoDe(login, cargo) }, { ip: null });
      expect(await revisar(c.contaId), cargo).toMatchObject({ descontoCentavos: 1140, desconto: { tipo: "funcionario" } });
    }
  });

  it("mensagem única (errado, já usado); a loja nunca soma erro no login da gestão; limite da rota por conta antes do banco", async () => {
    const login = `func.lim.${s}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Funcionário Lim ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const codigo = await codigoDe(login, "caixa");
    const a = await novaConta();
    await ligarContaAoFuncionario(db, a.segredo, { codigo }, { ip: null });
    // Outra conta com o mesmo código (já usado) e um código que não existe: a mesma mensagem.
    const b = await novaConta();
    for (const dados of [{ codigo }, { codigo: "WXYZA23456" }]) expect((await erroDe(ligarContaAoFuncionario(db, b.segredo, dados, { ip: null }))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    // O contador de erros do login da gestão não muda (a loja nem sabe o login).
    const erros = async () => (await sql<{ senha_erros: number }>`SELECT senha_erros FROM usuario WHERE login = ${login}`.execute(db)).rows[0]!.senha_erros;
    const antes = await erros();
    // O teto de 10 minutos da rota é janela fixa (pelo relógio do banco): a rajada fica numa só (conta nova a cada vez).
    const { c, resultados } = await naMesmaJanela(db, ["10min", "dia"], async () => {
      const c = await novaConta();
      const resultados: string[] = [];
      for (let i = 0; i < LIMITES_DO_FUNCIONARIO.conta10min + 1; i++) resultados.push((await erroDe(ligarContaAoFuncionario(db, c.segredo, { codigo: `ABCDEFGHJ${"23456789"[i]}` }, { ip: null }))).codigo);
      return { c, resultados };
    });
    // As 5 primeiras chegam ao banco e erram; a 6ª é recusada pela rota ANTES do banco (nenhuma tentativa a mais).
    expect(resultados).toEqual(["sem_permissao", "sem_permissao", "sem_permissao", "sem_permissao", "sem_permissao", "bloqueado"]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(5);
    expect(await erros()).toBe(antes);
  });
});

// Tempo maior (60 s) só aqui, e é lentidão de propósito: cada pedido por CPF ou código calcula um resumo lento (scrypt,
// ~0,1 s, contra adivinhação) para CADA convênio vigente no delivery do banco, e o banco da suíte inteira junta os
// convênios de todos os arquivos (51 na suíte de 22/12/2026). Um depois do outro, cada pedido levava 5,3 s e o primeiro
// teste daqui (5 pedidos) estourou os 20 s; agora os resumos saem 3 de cada vez (1,8 s por pedido; convenios.ts), e a
// folga cobre a máquina carregada. O segundo teste usa a conta ligada no primeiro: quando o primeiro cai, ele cai junto.
describe("convênio no delivery: pedido pendente, a gestão decide (decisão 0047)", { timeout: 60_000 }, () => {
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
    // A compra da pessoa pela loja (H13 da 0059): duas unidades (o carrinho destes testes tem dois pratos).
    unidadesOnline: 2,
    ...mudar,
  });
  const codigoDe = async (pedidoId: number) => (await sql<{ codigo: string }>`SELECT codigo FROM cliente_convenio_pedido WHERE id = ${pedidoId}`.execute(db)).rows[0]!.codigo;
  const aprovar = async (pedidoId: number) => decidirPedidoDeVinculo(db, dono, { pedidoId, aprovar: true, codigo: await codigoDe(pedidoId) });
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
    // A conta vê o código de cada pedido (o que achou e o que não achou: iguais para ela), nunca a empresa.
    const vendo = (await verContaDoCliente(db, c.segredo))!.convenios;
    expect(vendo.empresas).toEqual([]);
    expect(vendo.codigosAguardando).toHaveLength(2);
    for (const k of vendo.codigosAguardando) expect(k).toMatch(/^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/);
    // Pendente: sem desconto.
    expect(await revisar(c.contaId)).toMatchObject({ descontoCentavos: 0, desconto: null });
    // Quem não achou ninguém vê o mesmo "aguardando".
    const outra = await novaConta();
    await ligarContaAoConvenio(db, outra.segredo, { cpf: cpfSorteado() });
    expect((await verContaDoCliente(db, outra.segredo))!.convenios).toMatchObject({ empresas: [], codigosAguardando: [expect.any(String)] });
    // A gestão aprova: aparece a empresa e vale o desconto (20% do almoço: 12,00).
    const lista = await pedidosDeVinculo(db, dono);
    const meu = lista.find((p) => p.pessoa === `Pessoa CC ${s}` && p.situacao === "pendente")!;
    expect(meu).toMatchObject({ situacao: "pendente", empresa: `Empresa CC ${s}`, emailMascarado: expect.stringMatching(/^cl\*\*\*@exemplo\.com$/) });
    expect(JSON.stringify(lista)).not.toContain(c.email);
    // Aprovar exige o código que a pessoa informou: sem ele ou errado, recusa; a lista da gestão não mostra o código.
    const codigo = await codigoDe(meu.id);
    expect(vendo.codigosAguardando).toContain(codigo);
    expect(JSON.stringify(lista)).not.toContain(codigo);
    expect((await erroDe(decidirPedidoDeVinculo(db, dono, { pedidoId: meu.id, aprovar: true }))).message).toBe(CODIGO_DO_VINCULO_NAO_CONFERE);
    expect((await erroDe(decidirPedidoDeVinculo(db, dono, { pedidoId: meu.id, aprovar: true, codigo: "AAA-AAA" === codigo ? "BBB-BBB" : "AAA-AAA" }))).codigo).toBe("dados_invalidos");
    // Digitado de qualquer jeito (minúsculas, sem o traço): confere.
    await decidirPedidoDeVinculo(db, dono, { pedidoId: meu.id, aprovar: true, codigo: ` ${codigo.replace("-", "").toLowerCase()} ` });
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
    // Dois pedidos com o mesmo CPF (o indevido e o verdadeiro): códigos diferentes; a gestão sabe qual é qual.
    expect(await codigoDe(pedido)).not.toBe(await codigoDe(indevida.id));
    expect((await erroDe(aprovar(pedido))).message).toMatch(/Desfaça aquele vínculo/);
    await desfazerVinculo(db, dono, { pedidoId: indevida.id });
    expect((await sql<{ motivo: string; por: number }>`SELECT motivo, por FROM cliente_convenio_fim WHERE pedido_id = ${indevida.id}`.execute(db)).rows).toEqual([{ motivo: "gestao", por: dono.usuarioId }]);
    await aprovar(pedido);
    expect(await revisar(verdadeira.contaId)).toMatchObject({ descontoCentavos: 1200 });
    // Auditoria da gestão sem dado do cliente.
    const aud = (await sql<{ detalhes: Record<string, unknown> }>`SELECT detalhes FROM auditoria WHERE alvo_tipo = 'convenio_vinculo' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
    expect(Object.keys(aud.detalhes).sort()).toEqual(["convenioId", "operacao", "pessoaId"]);
  });

  it("por código do crachá; o mesmo CPF em dois convênios: um pedido para cada, e com os dois aprovados vale o maior", async () => {
    const c = await novaConta();
    await ligarContaAoConvenio(db, c.segredo, { codigo: CODIGO.toLowerCase() });
    const p1 = await pedidoDe(c.contaId);
    await aprovar(p1);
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
    // Um pedido só (um código) mesmo com o documento em dois convênios: a conta não descobre em quantos ele está.
    expect(new Set(await Promise.all(pedidos.map((x) => codigoDe(x.id)))).size).toBe(1);
    expect((await verContaDoCliente(db, d.segredo))!.convenios.codigosAguardando).toHaveLength(1);
    for (const x of pedidos) await aprovar(x.id);
    // A: 10% de 70,00 = 7,00; B: 25% do almoço (60,00) = 15,00. Vale o maior, sem somar.
    expect(await revisar(d.contaId)).toMatchObject({ descontoCentavos: 1500, desconto: { texto: `Convênio de empresa (Dois B ${s})` } });
    expect((await verContaDoCliente(db, d.segredo))!.convenios.empresas.sort()).toEqual([`Dois A ${s}`, `Dois B ${s}`].sort());
  });

  it("erros de digitação não tiram a vez: 5 pedidos que não acharam ninguém e depois o crachá certo chegam à gestão", async () => {
    const c = await novaConta();
    for (let i = 0; i < 5; i++) await ligarContaAoConvenio(db, c.segredo, { codigo: `ERRADO${s}${i}` });
    // Passam os 10 minutos (o teto de 5 tentativas em 10 minutos é outro limite).
    await sql`UPDATE limite_tentativa SET janela = janela - interval '10 minutes' WHERE chave = ${`conv:10min:conta:${c.contaId}`}`.execute(db);
    await ligarContaAoConvenio(db, c.segredo, { codigo: CODIGO });
    const certo = await pedidoDe(c.contaId);
    expect((await pedidosDeVinculo(db, dono)).find((p) => p.id === certo)).toMatchObject({ situacao: "pendente", pessoa: `Pessoa Código ${s}` });
    expect((await verContaDoCliente(db, c.segredo))!.convenios.codigosAguardando).toHaveLength(6);
  });

  it("um cálculo que falha (parâmetro gravado inválido): o erro sobe, nada é gravado e, depois da falha, nenhum convênio novo é pego nem resumo novo começa (revisão do PR 374)", async () => {
    // O convênio com o parâmetro estragado é o PRIMEIRO da busca (a ordem é pelo nome da empresa) e há mais 6 depois dele:
    // sem a marca de parar, os outros trabalhadores seguiam calculando os 6.
    const quebrado = (await salvarConvenio(db, dono, { regras: regras({ empresa: `AAAA Quebrado ${s}` }) })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId: quebrado, nome: `Pessoa Quebrada ${s}`, cpf: cpfSorteado() });
    const outros: number[] = [];
    for (let i = 0; i < 6; i++) {
      const id = (await salvarConvenio(db, dono, { regras: regras({ empresa: `AAAB Depois ${i} ${s}` }) })).id;
      await salvarPessoaDoConvenio(db, dono, { convenioId: id, nome: `Pessoa Depois ${i} ${s}`, cpf: cpfSorteado() });
      outros.push(id);
    }
    // N=3 (não é potência de 2): o formato passa, o scrypt recusa. Gravado por fora (as versões não mudam pelo sistema).
    const estragar = (parametros: string) =>
      db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE convenio_pessoa_versao v SET resumo_parametros = ${parametros} FROM convenio_pessoa p WHERE p.id = v.pessoa_id AND p.convenio_id = ${quebrado}`.execute(trx);
      });
    await estragar("scrypt:N=3,r=8,p=1");
    try {
      const c = await novaConta();
      resumos.eventos = [];
      resumos.anotar = true;
      let erro: unknown = null;
      try {
        await ligarContaAoConvenio(db, c.segredo, { cpf: CPF });
      } catch (e) {
        erro = e;
      }
      // Espera os trabalhadores que já estavam no meio terminarem (nada novo começa depois).
      await new Promise((ok) => setTimeout(ok, 1500));
      resumos.anotar = false;
      expect(erro).toBeInstanceOf(Error);
      expect(erro).not.toBeInstanceOf(ErroDeRegra);
      // Nada gravado: nem pedido de vínculo, nem evento da conta.
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${c.contaId} AND tipo = 'convenio_pedido'`.execute(db)).rows[0]!.n).toBe(0);
      // A falha foi anotada e, depois dela, nenhum convênio foi pego e nenhum resumo começou.
      const falha = resumos.eventos.indexOf("falhou");
      expect(falha).toBeGreaterThanOrEqual(0);
      expect(resumos.eventos.slice(0, falha)).toContain("pegou");
      expect(resumos.eventos.slice(falha + 1)).toEqual([]);
    } finally {
      resumos.anotar = false;
      // Os outros testes (e os outros arquivos) não podem esbarrar no convênio estragado.
      await estragar(PARAMETROS_DO_RESUMO);
      for (const id of [quebrado, ...outros]) await salvarConvenio(db, dono, { id, regras: regras({ empresa: `Desligado ${id} ${s}`, ativo: false }), motivo: "Fim do teste do cálculo que falha" });
    }
  });

  it("toda tentativa conta: 20 em paralelo na mesma conta, só 5 chegam à busca; o CPF nunca é guardado", async () => {
    // O teto de 10 minutos e o do dia são janelas fixas (pelo relógio do banco): a rajada fica numa só (conta e IP novos a cada vez).
    await naMesmaJanela(db, ["10min", "dia"], async () => {
      const c = await novaConta();
      const ip = `203.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
      const r = await Promise.allSettled(Array.from({ length: 20 }, () => ligarContaAoConvenio(outroDb, c.segredo, { cpf: cpfSorteado() }, { ip })));
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(LIMITES_DO_CONVENIO_NA_LOJA.conta10min);
      expect(r.filter((x) => x.status === "rejected" && (x.reason as ErroDeRegra).codigo === "bloqueado")).toHaveLength(20 - LIMITES_DO_CONVENIO_NA_LOJA.conta10min);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${c.contaId} AND tipo = 'convenio_pedido'`.execute(db)).rows[0]!.n).toBe(LIMITES_DO_CONVENIO_NA_LOJA.conta10min);
      // Nenhum CPF em texto no banco (pedidos, eventos, auditoria, limites).
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_convenio_pedido p WHERE p::text LIKE ${`%${CPF}%`}`.execute(db)).rows[0]!.n).toBe(0);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_tentativa t WHERE t::text LIKE ${`%${CPF}%`}`.execute(db)).rows[0]!.n).toBe(0);
    });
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
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Funcionário Apagar ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    await erroDe(ligarContaAoFuncionario(db, c.segredo, { codigo: "ABCDE23456" }, { ip: "203.0.113.99" }));
    await ligarContaAoFuncionario(db, c.segredo, { codigo: (await gerarMeuCodigoDaLoja(db, await atorDoCargo(db, "atendente", login), {})).codigo }, { ip: "203.0.113.99" });
    const cpf = cpfSorteado();
    const conv = (await salvarConvenio(db, dono, {
      regras: { empresa: `Apagar ${s}`, cnpj: null, contato: null, ativo: true, vigenciaInicio: "2026-01-01", vigenciaFim: null, desconto: { tipo: "porcento", porcento: 5 }, categorias: null, dias: [0, 1, 2, 3, 4, 5, 6], horario: null, identificacao: "cpf", quemPaga: "pessoa", limite: null, canais: ["delivery"] },
    })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId: conv, nome: `Pessoa Lista ${s}`, cpf });
    await ligarContaAoConvenio(db, c.segredo, { cpf });
    const pedido = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
    await decidirPedidoDeVinculo(db, dono, { pedidoId: pedido.id, aprovar: true, codigo: pedido.codigo });
    expect((await erroDe(apagarContaDoCliente(db, c.segredo, {}))).message).toMatch(/Confirme/);
    await apagarContaDoCliente(db, c.segredo, { confirmar: true });
    expect(await contaDaSessao(db, c.segredo)).toBeNull();
    // Varredura do banco inteiro (todas as tabelas, inclusive a auditoria, os vínculos e os limites).
    const h = resumoCurtoDoEmail(c.email);
    const tabelas = (await sql<{ t: string }>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`.execute(db)).rows.map((r) => r.t);
    // Uma leitura por tabela, com os 5 textos de uma vez (cada linha vira texto uma vez só): eram 5 leituras de cada
    // tabela, e no banco da suíte inteira (100 mil linhas só em producao_item_evento) isto chegava a 10 s.
    const procurados = [c.email, nome, tel, `Rua Secreta ${s}`, h];
    const padroes = procurados.map((x) => `%${x}%`);
    for (const t of tabelas) {
      const n = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} x WHERE x::text ILIKE ANY (${sql.val(padroes)}::text[])`.execute(db)).rows[0]!.n;
      if (n === 0) continue;
      // Achou: diz qual (só no caso de falha).
      for (const procurado of procurados)
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} x WHERE x::text ILIKE ${`%${procurado}%`}`.execute(db)).rows[0]!.n, `${procurado} em ${t}`).toBe(0);
    }
    // Nenhum vínculo da conta sobrou; nenhuma linha da auditoria liga a conta a uma pessoa.
    for (const t of ["cliente_funcionario", "cliente_convenio_pedido"])
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n, t).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_tentativa WHERE chave LIKE ${`%:conta:${c.contaId}`}`.execute(db)).rows[0]!.n).toBe(0);
    // As tentativas do código de funcionário (decisão 0061) ficam, sem o número da conta.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE id IN (SELECT tentativa_id FROM loja_codigo_funcionario WHERE usuario_id = (SELECT id FROM usuario WHERE login = ${login}))`.execute(db)).rows[0]!.n).toBe(1);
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
