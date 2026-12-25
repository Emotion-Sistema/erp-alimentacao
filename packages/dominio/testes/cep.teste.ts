/**
 * Busca do endereço pelo CEP (Clube E-MOTION, decisão 0072, H10). O buscador da BrasilAPI com respostas falsas (sem rede):
 * o que a BrasilAPI respondeu nesta sessão em 19/12/2026 (200 com cep, state, city, neighborhood, street; 404), os erros
 * (500, demora, lixo, campo fora do formato, outro CEP) e o simulador; e a rota da conta (só logado, com teto por hora,
 * sem buscador = digitar). Contra PostgreSQL real na parte da conta. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  buscadorBrasilApi,
  buscadorDoAmbiente,
  buscadorSimulado,
  buscarCepDaConta,
  CEP_NAO_ENCONTRADO,
  CEP_SEM_RESPOSTA,
  CepIndisponivel,
  contaDaSessao,
  entrarComCodigo,
  enviadorSimulado,
  ErroDeRegra,
  LIMITES_DO_CLUBE,
  pedirCodigoDeEntrada,
  VERSAO_DO_ACEITE,
  type BuscadorDeCep,
} from "../src/index";
import { bancoDaLoja, bancoDeTeste, naMesmaJanela, prepararDados } from "./apoio";

/** O que a BrasilAPI respondeu de verdade para um CEP de Juiz de Fora (conferido nesta sessão). */
const RESPOSTA_REAL = { cep: "36010010", state: "MG", city: "Juiz de Fora", neighborhood: "Centro", street: "Avenida Barão do Rio Branco", service: "open-cep" };

const falso = (status: number, corpo: unknown, pedidos: string[] = []) =>
  buscadorBrasilApi(async (url) => {
    pedidos.push(url);
    return { status, json: async () => (corpo instanceof Error ? Promise.reject(corpo) : corpo) };
  });

async function erroDe(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("era esperado um erro");
}

describe("BrasilAPI (respostas falsas, sem rede)", () => {
  it("200: o endereço conferido campo a campo; só o CEP vai no endereço pedido", async () => {
    const pedidos: string[] = [];
    expect(await falso(200, RESPOSTA_REAL, pedidos).buscar("36010010")).toEqual({ cep: "36010010", rua: "Avenida Barão do Rio Branco", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" });
    expect(pedidos).toEqual(["https://brasilapi.com.br/api/cep/v1/36010010"]);
  });

  it("CEP de cidade única (sem rua e bairro): vem vazio, a pessoa completa", async () => {
    expect(await falso(200, { cep: "36880000", state: "MG", city: "Muriaé" }).buscar("36880000")).toEqual({ cep: "36880000", rua: "", bairro: "", cidade: "Muriaé", uf: "MG" });
  });

  it("404 é 'não existe'; 500, lixo, outro CEP, UF desconhecida, texto longo ou com controle e demora são 'indisponível'", async () => {
    expect(await falso(404, { message: "Todos os serviços de CEP retornaram erro." }).buscar("36010999")).toBeNull();
    const ruins: [number, unknown][] = [
      [500, {}],
      [200, new Error("não é JSON")],
      [200, null],
      [200, "texto"],
      [200, { ...RESPOSTA_REAL, cep: "36010011" }],
      [200, { ...RESPOSTA_REAL, state: "XX" }],
      [200, { ...RESPOSTA_REAL, city: "" }],
      [200, { ...RESPOSTA_REAL, street: "x".repeat(121) }],
      [200, { ...RESPOSTA_REAL, neighborhood: "a\u0000b" }],
      [200, { ...RESPOSTA_REAL, street: 12 }],
    ];
    for (const [status, corpo] of ruins) expect(await erroDe(falso(status, corpo).buscar("36010010")), JSON.stringify(corpo)).toBeInstanceOf(CepIndisponivel);
    const lento = buscadorBrasilApi((_u, i) => new Promise((_ok, falha) => i.signal.addEventListener("abort", () => falha(new Error("abortado")))), 20);
    expect(await erroDe(lento.buscar("36010010"))).toBeInstanceOf(CepIndisponivel);
    expect((await erroDe(falso(200, RESPOSTA_REAL).buscar("3601"))).message).toBe("CEP fora do formato.");
  });

  it("o simulador nunca sai da máquina: CEP começando por 0 não existe; o resto, um endereço fictício", async () => {
    expect(await buscadorSimulado.buscar("01001000")).toBeNull();
    expect(await buscadorSimulado.buscar("36010123")).toEqual({ cep: "36010123", rua: "Rua do Teste", bairro: "Bairro 123", cidade: "Juiz de Fora", uf: "MG" });
  });

  it("qual buscador: brasilapi em qualquer ambiente; simulador nunca na produção; sem nada, nenhum", () => {
    expect(buscadorDoAmbiente({ ERP_CEP_PROVEDOR: "brasilapi", ERP_AMBIENTE: "producao", NODE_ENV: "production" }).buscador?.nome).toBe("brasilapi");
    expect(buscadorDoAmbiente({ ERP_CEP_PROVEDOR: "simulador", ERP_AMBIENTE: "producao", NODE_ENV: "production" }).buscador).toBeNull();
    expect(buscadorDoAmbiente({ ERP_CEP_PROVEDOR: "simulador", ERP_AMBIENTE: "homologacao", NODE_ENV: "production" }).buscador?.nome).toBe("simulador");
    expect(buscadorDoAmbiente({ NODE_ENV: "production" }).buscador).toBeNull();
    expect(buscadorDoAmbiente({ ERP_CEP_PROVEDOR: "viacep", NODE_ENV: "production" }).buscador).toBeNull();
    expect(buscadorDoAmbiente({ NODE_ENV: "test" }).buscador?.nome).toBe("simulador");
  });
});

describe("a busca pela conta", () => {
  let db: Banco;
  let loja: Banco;
  const s = randomUUID().slice(0, 6);
  let n = 0;
  beforeAll(async () => {
    db = bancoDeTeste();
    await prepararDados(db);
    loja = await bancoDaLoja(db);
  });
  afterAll(async () => {
    await loja.destroy();
    await db.destroy();
  });
  async function conta() {
    const email = `cep.${s}.${++n}@exemplo.com`;
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
    const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente CEP ${s}`, telefone: "32999994444", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
    if (!r.entrou) throw new Error("não entrou");
    return { segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
  }
  const codigo = async (p: Promise<unknown>) => {
    const e = await erroDe(p);
    return e instanceof ErroDeRegra ? [e.codigo, e.message] : [e.message];
  };

  it("só com conta logada; o CEP com traço vale; não achou e indisponível têm a mensagem certa (sem detalhe técnico)", async () => {
    expect((await codigo(buscarCepDaConta(loja, null, { cep: "36010-010" }, buscadorSimulado)))[0]).toBe("nao_autenticado");
    const c = await conta();
    expect(await buscarCepDaConta(loja, c.segredo, { cep: "36010-123" }, buscadorSimulado)).toMatchObject({ cep: "36010123", bairro: "Bairro 123" });
    expect(await codigo(buscarCepDaConta(loja, c.segredo, { cep: "01001-000" }, buscadorSimulado))).toEqual(["nao_encontrado", CEP_NAO_ENCONTRADO]);
    const quebrado: BuscadorDeCep = { nome: "x", simulacao: true, buscar: async () => Promise.reject(new CepIndisponivel("resposta 500")) };
    expect(await codigo(buscarCepDaConta(loja, c.segredo, { cep: "36010010" }, quebrado))).toEqual(["conflito", CEP_SEM_RESPOSTA]);
    expect(await codigo(buscarCepDaConta(loja, c.segredo, { cep: "36010010" }, null))).toEqual(["conflito", CEP_SEM_RESPOSTA]);
    expect((await codigo(buscarCepDaConta(loja, c.segredo, { cep: "3601", nome: "x" }, buscadorSimulado)))[0]).toBe("dados_invalidos");
  });

  it(`teto de ${LIMITES_DO_CLUBE.cepContaHora} buscas por hora por conta (a loja não vira buscador aberto)`, async () => {
    // Janela fixa (a hora do relógio do banco): a contagem montada e as duas buscas numa hora só, com uma conta nova a cada vez.
    const [ultima, passou] = await naMesmaJanela(db, ["hora"], async () => {
      const c = await conta();
      await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${`cep:hora:conta:${c.contaId}`}, date_trunc('hour', now()), ${LIMITES_DO_CLUBE.cepContaHora - 1})`.execute(db);
      return [await buscarCepDaConta(loja, c.segredo, { cep: "36010010" }, buscadorSimulado), (await codigo(buscarCepDaConta(loja, c.segredo, { cep: "36010010" }, buscadorSimulado)))[0]];
    });
    expect(ultima).toMatchObject({ cep: "36010010" });
    expect(passou).toBe("bloqueado");
  });
});
