/**
 * Evento da fila interna (outbox) com dados inválidos, no financeiro e no fiscal: conta tentativa como qualquer erro, não
 * segura os eventos seguintes e, na 5ª, o worker desiste dele e alerta quem cuida da operação. Os eventos nascem
 * do próprio sistema: aqui são gravados direto, num banco só deste teste.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { lancarFechamentosConferidos, tratarPedidosDeNota } from "../src/index";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

/** A espera entre as tentativas passou. */
const passarEspera = (banco: Banco) =>
  banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE outbox_falha SET em = em - interval '1 hour'`.execute(trx);
  });

const FILAS = [
  {
    fila: "financeiro",
    rodar: (banco: Banco) => lancarFechamentosConferidos(banco),
    tipo: "caixa.fechamento_conferido",
    agregado: "caixa_sessao",
    // Sem número; com um número que não cabe no banco; de um caixa que não existe.
    eventos: [["abc", {}], ["3000000000", {}], ["999999999", {}]],
    alerta: "operacao.evento_financeiro",
    texto: /^Um fechamento de caixa conferido não entrou no financeiro: o registro interno \d+ veio com dados inválidos\. Pode haver outros\. Chame o suporte\.$/,
  },
  {
    fila: "fiscal",
    rodar: (banco: Banco) => tratarPedidosDeNota(banco),
    tipo: "fiscal.emissao_pedida",
    agregado: "pedido_conta_evento",
    // Sem número; sem o pedido e a unidade; com números que não cabem no banco.
    eventos: [["abc", { pedidoId: 1, unidadeId: 1 }], ["1", {}], ["2", { pedidoId: 3000000000, unidadeId: 3000000000 }]],
    alerta: "operacao.evento_fiscal",
    texto: /^Uma nota fiscal não foi criada: o registro interno \d+ veio com dados inválidos\. Pode haver outros\. Chame o suporte\.$/,
  },
] as const;

it.each(FILAS)("$fila: o evento inválido conta tentativa, não segura os outros e, na 5ª, sai da fila com o seu alerta", { timeout: 60_000 }, (f) =>
  comBancoSoDoTeste(db, `evento${f.fila}`, async (banco) => {
    for (const [id, dados] of f.eventos) await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES (${f.tipo}, ${f.agregado}, ${id}, ${JSON.stringify(dados)}::jsonb)`.execute(banco);
    const n = f.eventos.length;
    const alertas = async () => (await sql<{ texto: string }>`SELECT DISTINCT texto FROM aviso WHERE tipo = ${f.alerta}`.execute(banco)).rows;
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      expect(await alertas()).toEqual([]);
      // Todos os eventos têm a sua tentativa na mesma volta: um não segura o outro.
      expect(await f.rodar(banco)).toMatchObject({ falhas: n, desistidos: tentativa === 5 ? n : 0 });
      // Logo em seguida, esperam a vez (2, 4, 8, 16 s).
      expect((await f.rodar(banco)).falhas).toBe(0);
      await passarEspera(banco);
    }
    expect((await sql`SELECT 1 FROM outbox_tratado WHERE consumidor = ${f.fila} AND resultado = 'falhou'`.execute(banco)).rows).toHaveLength(n);
    // Cada registro alerta, com o seu número.
    expect(await alertas()).toEqual(Array(n).fill({ texto: expect.stringMatching(f.texto) }));
    // Saiu da fila: nada mais acontece.
    expect(await f.rodar(banco)).toMatchObject({ falhas: 0, desistidos: 0 });
  }));

it("fiscal: o evento de um pedido de verdade que falha 5 vezes alerta quem cuida do fiscal, na loja do pedido", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "eventopedido", async (banco) => {
    await banco.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (900001, 1, 'retirada', 'loja', 1)`.execute(trx);
      // O Pago do pedido (o fiscal confere que o evento é o Pago daquele pedido): o erro vem do gatilho do teste.
      await sql`INSERT INTO pedido_conta_evento (id, pedido_id, tipo, total_centavos, por) OVERRIDING SYSTEM VALUE VALUES (900001, 900001, 'quitada', 1000, 1)`.execute(trx);
    });
    await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('fiscal.emissao_pedida', 'pedido_conta_evento', '900001', '{"pedidoId": 900001, "unidadeId": 1}')`.execute(banco);
    await sql.raw(`CREATE FUNCTION teste_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'erro do teste'; END $$;
      CREATE TRIGGER zz_teste_falha BEFORE INSERT ON outbox_tratado FOR EACH ROW WHEN (NEW.resultado = 'entregue') EXECUTE FUNCTION teste_falha();`).execute(banco);
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      expect(await tratarPedidosDeNota(banco)).toMatchObject({ falhas: 1, desistidos: tentativa === 5 ? 1 : 0 });
      await passarEspera(banco);
    }
    expect(await tratarPedidosDeNota(banco)).toMatchObject({ falhas: 0 });
    const avisos = (await sql<{ tipo: string; unidade_id: number; texto: string; pedido: number }>`SELECT tipo, unidade_id, texto, (dados->>'pedidoId')::int AS pedido FROM aviso WHERE tipo LIKE 'fiscal.%' OR tipo LIKE 'operacao.%'`.execute(banco)).rows;
    expect(avisos).toEqual([{ tipo: "fiscal.falhou", unidade_id: 1, texto: "A nota do pedido 900001 não foi criada (5 tentativas com erro). Chame o suporte.", pedido: 900001 }]);
  }));

it("a nota inválida não cala o alerta do fechamento inválido (nem o contrário), e o caixa que não existe também alerta", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "eventodois", async (banco) => {
    await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('fiscal.emissao_pedida', 'pedido_conta_evento', 'abc', '{}'), ('caixa.fechamento_conferido', 'caixa_sessao', '999999999', '{}')`.execute(banco);
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      await tratarPedidosDeNota(banco);
      await lancarFechamentosConferidos(banco);
      await passarEspera(banco);
    }
    expect((await sql`SELECT DISTINCT tipo FROM aviso WHERE tipo LIKE 'operacao.%' ORDER BY tipo`.execute(banco)).rows).toEqual([{ tipo: "operacao.evento_financeiro" }, { tipo: "operacao.evento_fiscal" }]);
  }));

it("muitos registros inválidos: 3 alertas por pessoa em 6 horas, e nenhum a mais", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "eventomuitos", async (banco) => {
    for (let i = 1; i <= 5; i++) await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('fiscal.emissao_pedida', 'pedido_conta_evento', ${`abc${i}`}, '{}')`.execute(banco);
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      await tratarPedidosDeNota(banco);
      await passarEspera(banco);
    }
    const porPessoa = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'operacao.evento_fiscal' GROUP BY para_usuario_id`.execute(banco)).rows.map((x) => x.n);
    expect(new Set(await porPessoa())).toEqual(new Set([3]));
    expect((await sql`SELECT 1 FROM outbox_tratado WHERE consumidor = 'fiscal' AND resultado = 'falhou'`.execute(banco)).rows).toHaveLength(5);
  }));
