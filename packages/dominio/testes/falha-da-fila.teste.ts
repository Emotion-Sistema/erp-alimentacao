/**
 * O que acontece quando um evento da fila interna (outbox) dá erro, nas três filas que desistem na 5ª vez: produção (telas da
 * cozinha), financeiro e fiscal. O que cada uma grava (o erro, cortado em 500 letras; no fiscal, sem segredo), a hora (na
 * produção, a que o teste manda), quem é avisado, e que um evento largado por outro worker não avisa de novo.
 * Banco só deste teste; o erro é provocado por um gatilho.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { entregarOutbox, lancarFechamentosConferidos, tratarPedidosDeNota } from "../src/index";
import { CARGOS_DO_FISCAL } from "../src/fiscal";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const TOKEN = "abc123segredo";
const MENSAGEM = `erro do teste token=${TOKEN} ${"longo ".repeat(100)}`;

const FILAS = [
  {
    fila: "producao",
    rodar: (banco: Banco) => entregarOutbox(banco),
    tipo: "producao.ticket_criado",
    agregado: "producao_ticket",
    id: "900001",
    erro: MENSAGEM.slice(0, 500),
    aviso: { tipo: "producao.entrega_falhou", texto: "O pedido 900001 não pôde ser mandado à tela da produção (5 tentativas com erro). Avise a cozinha de viva voz e chame o suporte." },
    dados: { pedidoId: 900001 },
    cargos: ["gerente", "gerente_geral", "supervisor"],
  },
  {
    fila: "financeiro",
    rodar: (banco: Banco) => lancarFechamentosConferidos(banco),
    tipo: "caixa.fechamento_conferido",
    agregado: "caixa_sessao",
    id: "900001",
    erro: MENSAGEM.slice(0, 500),
    aviso: { tipo: "financeiro.lancamento_falhou", texto: "O fechamento 900001 não entrou no financeiro (5 tentativas com erro). Chame o suporte." },
    dados: { sessaoId: 900001 },
    cargos: ["administrador", "dono", "financeiro", "gerente_geral"],
  },
  {
    fila: "fiscal",
    rodar: (banco: Banco) => tratarPedidosDeNota(banco),
    tipo: "fiscal.emissao_pedida",
    agregado: "pedido_conta_evento",
    // O Pago do pedido de mentira (o fiscal confere que o evento é o Pago daquele pedido, sondagem do papel da loja, B3).
    id: "900001",
    erro: MENSAGEM.replace(TOKEN, "[removido]"),
    aviso: { tipo: "fiscal.falhou", texto: "A nota do pedido 900001 não foi criada (5 tentativas com erro). Chame o suporte." },
    dados: { pedidoId: 900001 },
    cargos: [...CARGOS_DO_FISCAL].sort(),
  },
] as const;

/** Um pedido e um caixa conferido de mentira, um evento da fila e o gatilho que faz o tratamento dele falhar. */
async function preparar(banco: Banco, f: (typeof FILAS)[number]): Promise<string> {
  await banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (900001, 1, 'retirada', 'loja', 1)`.execute(trx);
    await sql`INSERT INTO caixa_sessao (id, unidade_id, terminal_id, operador_id, fundo_centavos, fundo_detalhe, checklist, chave) OVERRIDING SYSTEM VALUE
      VALUES (900001, 1, 1, 1, 0, '{}', '[]', 'chave-do-teste-da-falha')`.execute(trx);
    await sql`INSERT INTO caixa_conferencia (sessao_id, automatica) VALUES (900001, true)`.execute(trx);
    await sql`INSERT INTO pedido_conta_evento (id, pedido_id, tipo, total_centavos, por) OVERRIDING SYSTEM VALUE VALUES (900001, 900001, 'quitada', 1000, 1)`.execute(trx);
  });
  await sql.raw(`CREATE FUNCTION teste_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '${MENSAGEM}'; END $$;
    CREATE TRIGGER zz_teste_falha BEFORE INSERT ON outbox_tratado FOR EACH ROW WHEN (NEW.resultado = 'entregue') EXECUTE FUNCTION teste_falha();
    CREATE TRIGGER aa_teste_falha BEFORE INSERT ON fin_lancamento FOR EACH ROW EXECUTE FUNCTION teste_falha();`).execute(banco);
  const e = await sql<{ id: string }>`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES (${f.tipo}, ${f.agregado}, ${f.id}, '{"pedidoId": 900001, "unidadeId": 1}') RETURNING id::text AS id`.execute(banco);
  return e.rows[0]!.id;
}
const jaErrou4 = (banco: Banco, fila: string, evento: string) =>
  sql`INSERT INTO outbox_falha (consumidor, evento_id, em, erro) SELECT ${fila}, ${evento}::bigint, now() - interval '1 hour', 'antigo' FROM generate_series(1, 4)`.execute(banco);
const falhas = async (banco: Banco) => (await sql<{ consumidor: string; erro: string; em: Date }>`SELECT consumidor, erro, em FROM outbox_falha WHERE erro <> 'antigo' ORDER BY id`.execute(banco)).rows;
const tratados = async (banco: Banco) => (await sql<{ consumidor: string; resultado: string; em: Date }>`SELECT consumidor, resultado, em FROM outbox_tratado`.execute(banco)).rows;
const avisos = async (banco: Banco, evento: string) =>
  (await sql<{ tipo: string; texto: string; prioridade: string; unidade_id: number; dados: Record<string, unknown> }>`SELECT DISTINCT tipo, texto, prioridade, unidade_id, dados FROM aviso WHERE dados->>'eventoId' = ${evento}`.execute(banco)).rows;

describe.each(FILAS)("$fila", { timeout: 60_000 }, (f) => {
  it("guarda o erro como sempre e só avisa na 5ª vez, a quem cuida daquilo", () =>
    comBancoSoDoTeste(db, `falha${f.fila}`, async (banco) => {
      const evento = await preparar(banco, f);
      expect(await f.rodar(banco)).toMatchObject({ falhas: 1, desistidos: 0 });
      const primeira = await falhas(banco);
      expect(primeira.map(({ consumidor, erro }) => ({ consumidor, erro }))).toEqual([{ consumidor: f.fila, erro: f.erro.slice(0, 500) }]);
      expect(primeira[0]!.erro).toHaveLength(500);
      expect(await tratados(banco)).toEqual([]);
      expect(await avisos(banco, evento)).toEqual([]);

      // Mais duas falhas antigas (a espera passou): a próxima é a 4ª e ainda não desiste.
      const passarEspera = () =>
        banco.transaction().execute(async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          await sql`UPDATE outbox_falha SET em = em - interval '1 hour'`.execute(trx);
        });
      await sql`INSERT INTO outbox_falha (consumidor, evento_id, erro) SELECT ${f.fila}, ${evento}::bigint, 'antigo' FROM generate_series(1, 2)`.execute(banco);
      await passarEspera();
      expect(await f.rodar(banco)).toMatchObject({ falhas: 1, desistidos: 0 });
      expect(await avisos(banco, evento)).toEqual([]);
      await passarEspera();
      expect(await f.rodar(banco)).toMatchObject({ falhas: 1, desistidos: 1 });
      expect((await tratados(banco)).map(({ consumidor, resultado }) => ({ consumidor, resultado }))).toEqual([{ consumidor: f.fila, resultado: "falhou" }]);
      expect(await avisos(banco, evento)).toEqual([{ ...f.aviso, prioridade: "urgente", unidade_id: 1, dados: { eventoId: evento, ...f.dados } }]);
      expect((await sql<{ c: string }>`SELECT DISTINCT unnest(para_cargos) AS c FROM aviso WHERE dados->>'eventoId' = ${evento} ORDER BY 1`.execute(banco)).rows.map((x) => x.c)).toEqual(f.cargos);
    }));

  it("outro worker desistiu do mesmo evento no mesmo instante: não conta nem avisa de novo", () =>
    comBancoSoDoTeste(db, `dois${f.fila}`, async (banco) => {
      const evento = await preparar(banco, f);
      await jaErrou4(banco, f.fila, evento);
      await sql.raw(`CREATE FUNCTION teste_outro() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          INSERT INTO outbox_tratado (consumidor, evento_id, resultado) VALUES (NEW.consumidor, NEW.evento_id, 'falhou'); RETURN NEW; END $$;
        CREATE TRIGGER zz_teste_outro AFTER INSERT ON outbox_falha FOR EACH ROW EXECUTE FUNCTION teste_outro();`).execute(banco);
      expect(await f.rodar(banco)).toMatchObject({ falhas: 1, desistidos: 0 });
      expect(await avisos(banco, evento)).toEqual([]);
    }));

  it("conta só as falhas desta fila: as de outra fila com o mesmo evento não fazem desistir antes", () =>
    comBancoSoDoTeste(db, `outra${f.fila}`, async (banco) => {
      const evento = await preparar(banco, f);
      await jaErrou4(banco, FILAS.find((x) => x.fila !== f.fila)!.fila, evento);
      expect(await f.rodar(banco)).toMatchObject({ falhas: 1, desistidos: 0 });
      expect(await tratados(banco)).toEqual([]);
      expect(await avisos(banco, evento)).toEqual([]);
    }));

  it("se o aviso não puder ser gravado, nada fica pela metade: a tentativa volta inteira", () =>
    comBancoSoDoTeste(db, `aviso${f.fila}`, async (banco) => {
      const evento = await preparar(banco, f);
      await jaErrou4(banco, f.fila, evento);
      await sql.raw("CREATE TRIGGER zz_teste_aviso BEFORE INSERT ON aviso FOR EACH ROW EXECUTE FUNCTION teste_falha()").execute(banco);
      await expect(f.rodar(banco)).rejects.toThrow("erro do teste");
      expect(await falhas(banco)).toEqual([]);
      expect(await tratados(banco)).toEqual([]);
    }));

  it("se a desistência não ficar gravada, o aviso também não sai (é a mesma transação)", () =>
    comBancoSoDoTeste(db, `junto${f.fila}`, async (banco) => {
      const evento = await preparar(banco, f);
      await jaErrou4(banco, f.fila, evento);
      await sql.raw("CREATE CONSTRAINT TRIGGER zz_teste_fim AFTER INSERT ON outbox_tratado DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION teste_falha()").execute(banco);
      await expect(f.rodar(banco)).rejects.toThrow("erro do teste");
      expect(await avisos(banco, evento)).toEqual([]);
      expect(await falhas(banco)).toEqual([]);
    }));
});

it("produção: a hora do teste vale para a falha e para a desistência", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "falhahora", async (banco) => {
    const evento = await preparar(banco, FILAS[0]);
    await jaErrou4(banco, "producao", evento);
    const agora = new Date(Date.now() + 3 * 3_600_000);
    expect(await entregarOutbox(banco, { agora })).toMatchObject({ falhas: 1, desistidos: 1 });
    expect((await falhas(banco)).map((x) => x.em)).toEqual([agora]);
    expect((await tratados(banco)).map((x) => x.em)).toEqual([agora]);
  }));
