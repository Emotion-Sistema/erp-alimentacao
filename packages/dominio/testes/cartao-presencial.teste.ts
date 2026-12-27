/**
 * Totem T5, primeira parte (decisão 0066, H80 a H87; migração 0125): a porta do cartão presencial e o simulador, contra o
 * PostgreSQL de verdade. O simulador passa no CONTRATO da porta (contrato-cartao-presencial.ts), o mesmo que cada adaptador
 * de adquirente vai precisar passar. Além do contrato, o que é só do simulador: nunca liga em produção, a assinatura de
 * outro simulador não vale aqui, o histórico não se apaga (RC-17), a loja, o site e o totem não têm acesso às tabelas, e
 * as regras puras da porta (a defesa do que o adaptador devolve e o que fazer com avisos repetidos e fora de ordem).
 * A porta AINDA NÃO está ligada à cobrança do totem (H86). Só dados fictícios.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cartaoPresencialPedido,
  combinarSituacaoPresencial,
  conferirInicioPresencial,
  NOME_DO_CARTAO_PRESENCIAL_SIMULADO,
  ProvedorCartaoPresencialSimulado,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  provedorCartaoPresencialDoAmbiente,
  situacaoPresencialValida,
  type SituacaoPresencial,
} from "../src/index";
import { bancoDaLoja, bancoDeTeste, bancoDoTotem } from "./apoio";
import { contratoDoProvedorCartaoPresencial, novaReferencia } from "./contrato-cartao-presencial";

let db: Banco;
let simulador: ProvedorCartaoPresencialSimulado;
const TERMINAL = "TOTEM-TESTE-1";
/** Os testes de fora do contrato usam outro terminal (um terminal aceita uma cobrança esperando por vez, H243). */
const TERMINAL_DOS_OUTROS = "TOTEM-TESTE-2";

beforeAll(() => {
  db = bancoDeTeste();
  simulador = new ProvedorCartaoPresencialSimulado(db);
});
afterAll(async () => {
  await db.destroy();
});

contratoDoProvedorCartaoPresencial("simulador", () => ({
  provedor: simulador,
  controles: {
    terminal: TERMINAL,
    validadeCurtaSegundos: 30,
    aprovar: (r) => simulador.aprovar(r),
    recusar: (r) => simulador.recusar(r),
    esgotarTempo: (r) => simulador.esgotarTempo(r),
    avisoDe: (r, momento) => simulador.avisoDe(r, momento),
    liberarTerminal: () => simulador.liberarTerminal(TERMINAL),
    passarDoPrazo: (r) => simulador.passarDoPrazo(r),
    chegarAoTerminal: (r) => simulador.chegarAoTerminal(r),
    deixarParaConferir: (r) => simulador.deixarParaConferir(r),
  },
}));

const iniciar = (referencia: string, valorCentavos = 1_000) =>
  simulador.iniciarCobranca({ terminal: TERMINAL_DOS_OUTROS, referencia, valorCentavos, validadeSegundos: 120, descricao: "Pedido do totem (teste)" });

describe("o simulador do cartão presencial", () => {
  beforeEach(() => simulador.liberarTerminal(TERMINAL_DOS_OUTROS));
  it("nunca liga em produção; sem configuração, só nos testes e no treino", () => {
    expect(() => new ProvedorCartaoPresencialSimulado(db, { env: { ERP_AMBIENTE: "producao" } })).toThrow(/nunca liga em produção/);
    expect(() => new ProvedorCartaoPresencialSimulado(db, { env: { NODE_ENV: "production" } })).toThrow(/nunca liga em produção/);
    expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "producao", ERP_CARTAO_PRESENCIAL_PROVEDOR: "simulador" })).toEqual({ provedor: null, motivo: "simulador_em_producao" });
    expect(provedorCartaoPresencialDoAmbiente(db, { NODE_ENV: "production" })).toEqual({ provedor: null, motivo: "nao_configurado" });
    expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "homologacao" })).toEqual({ provedor: null, motivo: "nao_configurado" });
    expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "treino", ERP_CARTAO_PRESENCIAL_PROVEDOR: "uma_adquirente" })).toEqual({ provedor: null, motivo: "treino_so_simulador" });
    // Nenhum adaptador real existe ainda: qualquer outro nome deixa o cartão presencial indisponível (o totem fica no Pix).
    expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "homologacao", ERP_CARTAO_PRESENCIAL_PROVEDOR: "uma_adquirente" })).toEqual({ provedor: null, motivo: "provedor_desconhecido" });
    expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "homologacao", ERP_CARTAO_PRESENCIAL_PROVEDOR: "simulador", ERP_CHAVE_SEGREDOS: "a" }).provedor?.nome).toBe(NOME_DO_CARTAO_PRESENCIAL_SIMULADO);
    expect(provedorCartaoPresencialDoAmbiente(db, { ERP_AMBIENTE: "treino" }).provedor?.simulacao).toBe(true);
    expect(cartaoPresencialPedido({ NODE_ENV: "test" })).toBe("simulador");
    expect(cartaoPresencialPedido({ NODE_ENV: "production", ERP_AMBIENTE: "producao" })).toBeNull();
  });

  it("a assinatura do Pix simulado, do cartão online simulado ou de outro segredo NÃO vale aqui", async () => {
    const ref = novaReferencia();
    await iniciar(ref);
    const { aviso } = await simulador.aprovar(ref);
    const corpo = JSON.parse(aviso.corpo) as unknown;
    expect(corpo).toMatchObject({ cobrancas: [{ referencia: ref, situacao: "aprovado" }] });
    const momento = Math.floor(Date.now() / 1000);
    const pix = new ProvedorPixSimulado(db).assinarAviso([{ idPagamento: "SIMPAGX", txid: ref, valorCentavos: 1_000, pagoEm: new Date() }], momento);
    const cartaoOnline = new ProvedorCartaoSimulado(db).assinarAviso([{ idPagamento: "CARPAGX", txid: ref, valorCentavos: 1_000, pagoEm: new Date() }], momento);
    // O mesmo corpo do aviso de verdade, assinado com a regra do Pix e do cartão online: a assinatura não confere.
    const outroSegredo = new ProvedorCartaoPresencialSimulado(db, { segredo: "outro-segredo-de-mentira-com-mais-de-32-letras" });
    const recusados = [pix, cartaoOnline, outroSegredo.assinarAviso([{ referencia: ref, em: new Date(), situacao: "recusado" }], momento)];
    for (const a of recusados) expect(await simulador.conferirAviso(a)).toEqual({ autentico: false, motivo: "assinatura_invalida" });
    // Assinado certo, mas com corpo fora do formato (aprovado sem pagamento): recusado também.
    const semPagamento = simulador.assinarAviso([{ referencia: ref, em: new Date(), situacao: "recusado" }], momento);
    const mexido = JSON.parse(semPagamento.corpo) as { cobrancas: { situacao: string }[] };
    mexido.cobrancas[0]!.situacao = "aprovado";
    const forjado = outroSegredo.assinarAviso([], momento);
    expect(await simulador.conferirAviso({ corpo: JSON.stringify(mexido), cabecalhos: semPagamento.cabecalhos })).toMatchObject({ autentico: false });
    expect(await outroSegredo.conferirAviso(forjado)).toEqual({ autentico: false, motivo: "corpo_invalido" });
  });

  it("aviso fora de ordem: a devolução chega antes da aprovação, e os dois valem, cada um com o seu", async () => {
    const ref = novaReferencia();
    await iniciar(ref, 4_200);
    const { situacao, aviso: daAprovacao } = await simulador.aprovar(ref);
    if (situacao.situacao !== "aprovado") throw new Error("não aprovou");
    const d = await simulador.devolver({ idPagamento: situacao.pagamento.idPagamento, valorCentavos: 4_200, chave: novaReferencia() });
    const daDevolucao = simulador.assinarAviso([], Math.floor(Date.now() / 1000), [d]);
    const primeiro = await simulador.conferirAviso(daDevolucao);
    const segundo = await simulador.conferirAviso(daAprovacao);
    expect(primeiro).toEqual({ autentico: true, cobrancas: [], devolucoes: [d] });
    expect(segundo).toMatchObject({ autentico: true, cobrancas: [{ referencia: ref, situacao: "aprovado" }], devolucoes: [] });
  });

  it("o histórico do simulador não muda nem se apaga (RC-17)", async () => {
    const ref = novaReferencia();
    await iniciar(ref);
    await simulador.recusar(ref);
    await expect(sql`UPDATE cartao_presencial_simulador_cobranca SET valor_centavos = 1 WHERE referencia = ${ref}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM cartao_presencial_simulador_cobranca WHERE referencia = ${ref}`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE cartao_presencial_simulador_fim SET situacao = 'aprovado' WHERE referencia = ${ref}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM cartao_presencial_simulador_fim WHERE referencia = ${ref}`.execute(db)).rejects.toThrow();
    // Um segundo fim para a mesma cobrança: a chave primária recusa (cancelar × aprovar nunca grava os dois).
    await expect(sql`INSERT INTO cartao_presencial_simulador_fim (referencia, situacao) VALUES (${ref}, 'cancelado')`.execute(db)).rejects.toThrow();
    expect(await simulador.consultarCobranca(ref)).toEqual({ situacao: "recusado" });
  });

  it("a loja, o totem e o site não têm acesso nenhum às tabelas do simulador", async () => {
    const loja = await bancoDaLoja(db);
    const totem = await bancoDoTotem(db);
    try {
      for (const papel of [loja, totem]) {
        await expect(sql`SELECT 1 FROM cartao_presencial_simulador_cobranca LIMIT 1`.execute(papel)).rejects.toThrow(/permission denied|permissão negada/);
        await expect(sql`SELECT 1 FROM cartao_presencial_simulador_fim LIMIT 1`.execute(papel)).rejects.toThrow(/permission denied|permissão negada/);
      }
      const privilegios = await sql<{ papel: string; algum: boolean }>`
        SELECT r.rolname AS papel, bool_or(has_table_privilege(r.rolname, t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')) AS algum
        FROM pg_roles r, unnest(ARRAY['cartao_presencial_simulador_cobranca', 'cartao_presencial_simulador_fim']) t
        WHERE r.rolname IN ('erp_loja', 'erp_totem', 'erp_site', 'erp_site_orcamento') GROUP BY r.rolname ORDER BY 1`.execute(db);
      expect(privilegios.rows.map((p) => p.papel)).toEqual(expect.arrayContaining(["erp_loja", "erp_totem"]));
      expect(privilegios.rows.filter((p) => p.algum)).toEqual([]);
    } finally {
      await loja.destroy();
      await totem.destroy();
    }
  });
});

describe("as regras puras da porta", () => {
  const aprovado = (id = "CPRPAGA", valor = 1_000, txid = "REF1"): SituacaoPresencial => ({ situacao: "aprovado", pagamento: { idPagamento: id, txid, valorCentavos: valor, pagoEm: new Date() } });

  it("combinar: repetido é 'igual'; de esperando para final é 'mudar'; esperando depois de final é 'ignorar'; finais diferentes, 'conflito'", () => {
    const aguardando: SituacaoPresencial = { situacao: "aguardando", expiraEm: new Date() };
    expect(combinarSituacaoPresencial(null, aguardando)).toBe("igual");
    expect(combinarSituacaoPresencial(null, aprovado())).toBe("mudar");
    expect(combinarSituacaoPresencial(aguardando, { situacao: "recusado" })).toBe("mudar");
    expect(combinarSituacaoPresencial(aguardando, aguardando)).toBe("igual");
    expect(combinarSituacaoPresencial(aprovado(), aprovado())).toBe("igual");
    expect(combinarSituacaoPresencial({ situacao: "expirado" }, { situacao: "expirado" })).toBe("igual");
    expect(combinarSituacaoPresencial(aprovado(), aguardando)).toBe("ignorar");
    expect(combinarSituacaoPresencial({ situacao: "cancelado" }, aguardando)).toBe("ignorar");
    // Dinheiro em jogo: outro pagamento ou outro valor na mesma referência nunca é "igual".
    expect(combinarSituacaoPresencial(aprovado(), aprovado("CPRPAGB"))).toBe("conflito");
    expect(combinarSituacaoPresencial(aprovado(), aprovado("CPRPAGA", 1_001))).toBe("conflito");
    expect(combinarSituacaoPresencial({ situacao: "cancelado" }, aprovado())).toBe("conflito");
    expect(combinarSituacaoPresencial(aprovado(), { situacao: "recusado" })).toBe("conflito");
  });

  it("a defesa: o que o adaptador devolve só passa se fizer sentido para a referência pedida", () => {
    expect(situacaoPresencialValida(aprovado("CPRPAGA", 1_000, "REF1"), "REF1")).toBe(true);
    expect(situacaoPresencialValida(aprovado("CPRPAGA", 1_000, "REF2"), "REF1")).toBe(false);
    expect(situacaoPresencialValida(aprovado("CPR-PAG", 1_000, "REF1"), "REF1")).toBe(false);
    expect(situacaoPresencialValida(aprovado("CPRPAGA", 10.5, "REF1"), "REF1")).toBe(false);
    expect(situacaoPresencialValida(aprovado("CPRPAGA", 0, "REF1"), "REF1")).toBe(false);
    expect(situacaoPresencialValida({ situacao: "aguardando", expiraEm: new Date("x") }, "REF1")).toBe(false);
    expect(situacaoPresencialValida({ situacao: "pago" } as unknown as SituacaoPresencial, "REF1")).toBe(false);
    expect(situacaoPresencialValida(null as unknown as SituacaoPresencial, "REF1")).toBe(false);
    expect(situacaoPresencialValida({ situacao: "cancelado" }, "REF1")).toBe(true);
  });

  it("o pedido ao provedor é conferido antes de sair: terminal, referência, valor inteiro em centavos, prazo e descrição", async () => {
    const base = { terminal: TERMINAL, referencia: "REF1", valorCentavos: 1_000, validadeSegundos: 120, descricao: "Pedido" };
    expect(() => conferirInicioPresencial(base)).not.toThrow();
    for (const errado of [
      { terminal: "" },
      { terminal: "com espaço" },
      { referencia: "REF-1" },
      { referencia: "R".repeat(36) },
      { valorCentavos: 10.5 },
      { valorCentavos: 0 },
      { valorCentavos: 100_000_001 },
      { validadeSegundos: 0 },
      { validadeSegundos: 29 },
      { validadeSegundos: 10_801 },
      { descricao: "linha\nquebrada" },
      { descricao: "x".repeat(141) },
    ])
      expect(() => conferirInicioPresencial({ ...base, ...errado }), JSON.stringify(errado)).toThrow();
    // O simulador confere também (nada é gravado com valor quebrado).
    await expect(simulador.iniciarCobranca({ ...base, referencia: novaReferencia(), valorCentavos: 10.5 })).rejects.toThrow(/valor inválido/);
  });
});
