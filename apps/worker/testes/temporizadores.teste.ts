/**
 * A foto dos temporizadores do worker de verdade, sem permissão no banco (toda tarefa falha, mas nenhuma derruba o worker):
 * quais rodam ao subir e quais só depois do intervalo, a mensagem de erro de cada uma, e o mesmo erro no máximo uma vez por
 * minuto. Banco e papel só deste teste.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { aquecerWorker, comWorker, esperarAte, ligarWorker, PRAZO_PARA_AQUECER_MS, RELOGIO_RAPIDO } from "./apoio";

const PAPEL = `erp_teste_sem_permissao_${randomBytes(4).toString("hex")}`;
let db: Banco;
beforeAll(async () => {
  db = bancoDeTeste();
  await sql.raw(`CREATE ROLE ${PAPEL} NOLOGIN; GRANT ${PAPEL} TO CURRENT_USER`).execute(db);
});
// A compilação a frio fica fora do prazo do "worker no ar" (apoio.ts, PRAZO_PARA_AQUECER_MS).
beforeAll(aquecerWorker, PRAZO_PARA_AQUECER_MS);
afterAll(async () => {
  await sql.raw(`DROP ROLE ${PAPEL}`).execute(db);
  await db.destroy();
});

const AO_SUBIR = [
  "falha ao gravar o batimento",
  "falha na entrega à produção",
  // Os passos seguintes do laço: o erro de um não pula os outros.
  "falha ao avisar os pedidos parados",
  "falha ao rever os avisos de retirada",
  "falha ao abrir os avisos de retirada",
  "falha ao subir os avisos de retirada",
  "falha ao atualizar a vitrine do site",
  "falha nos lembretes do Google do site",
  "falha ao lançar os fechamentos no financeiro",
  "falha nas conferências pedidas pela loja",
  "falha nas notas fiscais",
  "falha na limpeza curta da loja online",
  "falha ao tirar o contato dos pedidos online (LGPD)",
  // O prazo máximo do resumo do telefone do pagar na entrega (H32 da 0053, migração 0143).
  "falha ao tirar os resumos de telefone vencidos (LGPD)",
  "falha na limpeza do teto do formulário Para empresas",
  "falha ao marcar os códigos da loja vencidos",
  "falha na vigia do sinal dos totens",
  // Os chamados do garçom pela mesa gravados sem aviso (decisão 0034, H-G4-2, regra d): a cada 30 s e ao subir.
  "falha ao avisar os chamados da mesa sem aviso",
  "falha nos avisos no celular da equipe",
  "falha nos avisos no celular",
  // O aviso "Senha 047 pronta" pelo Acompanhe (plano da senha, PR 10; migração 0173), na mesma volta de 5 s.
  "falha nos avisos da senha no celular",
  "falha nas ofertas do Clube no celular",
  "falha ao vencer os pontos do Clube",
  "falha ao dar os presentes do Clube",
  "falha ao vencer as entradas no Clube sem conferência",
  "falha ao apagar os carrinhos do Clube com mais de 6 meses",
  'falha ao apagar as escolhas "para quem" dos pedidos encerrados',
  "falha ao apagar os códigos do Clube vencidos",
];
/** A conferência do cartão do totem (Totem T5-2a): a cada 5 s, não ao subir (o provedor do ambiente: o simulador nos testes). */
const SO_DEPOIS_DE_5_S = ["falha na conferência do cartão do totem"];
const SO_DEPOIS_DE_30_S = [
  "falha na conferência do Pix",
  "falha na conferência dos pagamentos online",
  // O aviso do Pix do totem pago sem confirmação (decisão 0066, H270 a H274): ciclo próprio de 30 s, separado da conferência.
  "falha no aviso do Pix do totem pago sem confirmação",
  "falha nas devoluções dos pagamentos online",
];

it("sem permissão no banco: cada tarefa registra o seu erro uma vez por minuto, na hora de sempre, e o worker continua e encerra", { timeout: 150_000 }, () =>
  comBancoSoDoTeste(db, "temporizador", async (isolado, url) => {
    await sql.raw(`GRANT USAGE ON SCHEMA public TO ${PAPEL}; GRANT SELECT ON unidade TO ${PAPEL}; DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO ${PAPEL}', current_database()); END $$`).execute(isolado);
    const u = new URL(url);
    u.searchParams.set("options", `-c role=${PAPEL}`);
    const worker = await ligarWorker(u.href, { ERP_PIX_PROVEDOR: "simulador", ERP_FISCAL_PROVEDOR: "simulador", ERP_CARTAO_PROVEDOR: "simulador" });
    await comWorker(() => worker, async () => {
      // As tarefas agendadas têm o próprio teste; a estimativa (dentro do laço da entrega) registra todo erro.
      const FORA = ["falha na tarefa agendada", "falha ao acompanhar a estimativa de tempo"];
      const erros = () => worker.linhas.filter((l) => l.nivel === "erro" && !FORA.includes(l.mensagem));
      await esperarAte("as tarefas de 30 s rodarem", () => SO_DEPOIS_DE_30_S.every((m) => erros().some((l) => l.mensagem === m)), 50_000);
      // Uma vez cada, com as de 1, 5, 10 e 15 s já tendo rodado várias vezes.
      expect(erros().map((l) => l.mensagem).sort()).toEqual([...AO_SUBIR, ...SO_DEPOIS_DE_5_S, ...SO_DEPOIS_DE_30_S].sort());
      expect(erros().filter((l) => !String(l.erro).startsWith("permission denied"))).toEqual([]);
      const noAr = Date.parse(String(worker.linhas.find((l) => l.mensagem === "worker no ar")!.quando));
      const cedo = erros().filter((l) => Date.parse(String(l.quando)) - noAr < 25_000).map((l) => l.mensagem);
      expect(cedo.sort()).toEqual([...AO_SUBIR, ...SO_DEPOIS_DE_5_S].sort());
      // A de 5 s não roda ao subir: o primeiro erro dela vem depois do intervalo.
      const doCartao = erros().find((l) => l.mensagem === SO_DEPOIS_DE_5_S[0]);
      expect(Date.parse(String(doCartao!.quando)) - noAr).toBeGreaterThanOrEqual(4_000);
    });
  }));

const [SEGUNDO, MINUTO, HORA] = [1_000, 60_000, 3_600_000];
const INTERVALOS = {
  vitrine: 15 * SEGUNDO,
  lembreteDoGoogle: MINUTO,
  financeiro: 10 * SEGUNDO,
  pix: 30 * SEGUNDO,
  pagamentoOnline: 30 * SEGUNDO,
  pagoSemConfirmacao: 30 * SEGUNDO,
  cartaoDoTotem: 5 * SEGUNDO,
  conferenciaPedida: SEGUNDO,
  devolucoes: 30 * SEGUNDO,
  notasFiscais: 5 * SEGUNDO,
  limpezaDaLoja: HORA,
  contatoDosPedidos: HORA,
  resumosVencidos: HORA,
  tetoDoOrcamento: 10 * MINUTO,
  codigosDaLoja: MINUTO,
  totens: MINUTO,
  // Os chamados da mesa gravados sem aviso (decisão 0034, H-G4-2, regra d).
  chamadosDaMesa: 30 * SEGUNDO,
  avisosNoCelular: 5 * SEGUNDO,
  ofertasDoClube: 5 * SEGUNDO,
  tarefasDoClube: HORA,
};

it("dinheiro: financeiro, Pix, pagamento online, cartão do totem, conferência pedida, devolução e nota rodam com o provedor do ambiente e registram o resultado", { timeout: 150_000 }, () =>
  comBancoSoDoTeste(db, "dinheiro", async (isolado, url) => {
    // Um item para cada fila, gravado direto. Nenhum tem pagamento de verdade no banco simulado: cada um termina sem dinheiro.
    await isolado.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('caixa.fechamento_conferido', 'caixa_sessao', 'abc', '{}'), ('fiscal.emissao_pedida', 'pedido_conta_evento', 'abc', '{}')`.execute(trx);
      await sql`INSERT INTO pix_cobranca (unidade_id, pedido_id, sessao_id, valor_centavos, provedor, txid, copia_e_cola, gerada_em, expira_em, gerada_por, chave)
        VALUES (1, 900001, 1, 1000, 'simulador', 'TXDOTESTE', 'copia-e-cola', now() - interval '2 hours', now() - interval '1 hour', 1, 'chave-do-teste')`.execute(trx);
      for (const id of [900001, 900002, 900003, 900004, 900005, 900006]) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 'retirada', 'delivery', 1)`.execute(trx);
        await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${`chave-${id}`}, 'retirada', 1000, 0, 0, 1000)`.execute(trx);
      }
      // 900006: o cartão presencial do totem vencido (só o provedor do cartão presencial do ambiente o confere).
      // 900001: Pix preso em "gerando"; 900002: conferência pedida de um provedor que este worker não tem; 900003: a devolver;
      // 900004 (Pix) e 900005 (cartão): vencidos e sem pagamento (só com o provedor de cada um eles são conferidos).
      await sql`INSERT INTO loja_pagamento (id, loja_pedido_id, forma, provedor, valor_centavos, criado_em) OVERRIDING SYSTEM VALUE VALUES (900001, 900001, 'pix', 'simulador', 1000, now() - interval '1 hour')`.execute(trx);
      await sql`INSERT INTO loja_pagamento (id, loja_pedido_id, forma, provedor, valor_centavos, estado, txid, copia_e_cola, expira_em, conferir_pedido_em)
        OVERRIDING SYSTEM VALUE VALUES (900002, 900002, 'pix', 'outro_banco', 1000, 'aguardando', 'TX2', 'copia-e-cola', now() + interval '1 hour', now())`.execute(trx);
      await sql`INSERT INTO loja_pagamento (id, loja_pedido_id, forma, provedor, valor_centavos, estado, motivo, encerrado_em, txid, copia_e_cola, expira_em, id_pagamento, pago_em, valor_pago_centavos)
        OVERRIDING SYSTEM VALUE VALUES (900003, 900003, 'pix', 'simulador', 1000, 'estorno_pendente', 'sem_estoque', now(), 'TX3', 'copia-e-cola', now(), 'PAG3', now(), 1000)`.execute(trx);
      await sql`INSERT INTO loja_pagamento (id, loja_pedido_id, forma, provedor, valor_centavos, estado, txid, copia_e_cola, criado_em, expira_em)
        OVERRIDING SYSTEM VALUE VALUES (900004, 900004, 'pix', 'simulador', 1000, 'aguardando', 'TX4', 'copia-e-cola', now() - interval '2 hours', now() - interval '1 hour'),
          (900005, 900005, 'cartao', 'simulador_cartao', 1000, 'aguardando', 'TX5', NULL, now() - interval '2 hours', now() - interval '1 hour'),
          (900006, 900006, 'cartao_presencial', 'simulador_cartao_presencial', 1000, 'aguardando', 'TX6', NULL, now() - interval '2 hours', now() - interval '1 hour')`.execute(trx);
      await sql`INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos) VALUES (900003, 'simulador', 'pix', 'PAG3', 1000)`.execute(trx);
    });
    const worker = await ligarWorker(url, { ERP_PIX_PROVEDOR: "simulador", ERP_FISCAL_PROVEDOR: "simulador", ERP_CARTAO_PROVEDOR: "simulador", ...RELOGIO_RAPIDO });
    await comWorker(() => worker, async () => {
      // De quanto em quanto tempo cada tarefa roda, na ordem do index.ts.
      expect(worker.linhas.filter((l) => l.mensagem === "intervalo").map((l) => l.ms)).toEqual(Object.values(INTERVALOS));
      const PEDIDA = "conferência pedida de um provedor que este worker não tem: limpa sem consultar (a conferência normal não a confirma)";
      const esperadas = [
        { nivel: "erro", mensagem: "fechamentos lançados no financeiro", lancados: 0, falhas: 1, desistidos: 0 },
        { nivel: "erro", mensagem: "notas fiscais", pedidos: { criados: 0, semEfeito: 0, falhas: 1, desistidos: 0 } },
        { nivel: "aviso", mensagem: PEDIDA, provedor: "outro_banco" },
        { nivel: "info", mensagem: "conferência do Pix", consultadas: 1, pagas: 0, alertas: 0, expiradas: 1, falhas: 0 },
        { nivel: "info", mensagem: "conferência dos pagamentos online", pagos: 0, expirados: 1, falhas: 1, semResposta: 0, incertos: 1, desistidos: 0, deOutroProvedor: 0 },
        { nivel: "info", mensagem: "devoluções dos pagamentos online", devolvidas: 0, emProcessamento: 0, falhas: 1, paradas: 0, ocupadas: 0 },
        // 900006: o cartão do totem vencido que a maquininha (simulada) não conhece: incerto, nunca "nada cobrado" (H248).
        { nivel: "info", mensagem: "conferência do cartão do totem", pagos: 0, encerrados: 0, incertos: 1, semResposta: 1, falhas: 0 },
      ];
      const primeira = (mensagem: string) => worker.linhas.find((l) => l.mensagem === mensagem);
      await esperarAte("cada fila registrar", () => esperadas.every((e) => primeira(e.mensagem)), 60_000);
      expect(esperadas.map((e) => primeira(e.mensagem))).toMatchObject(esperadas);
      // A devolução foi ao provedor (sem ele, o erro seria "sem_provedor").
      expect((await sql<{ erro: string }>`SELECT erro FROM loja_estorno`.execute(isolado)).rows).toEqual([{ erro: "recusada" }]);
      // O cartão do totem conferido com o provedor do ambiente: incerto, e a gerência avisada uma vez.
      expect((await sql<{ estado: string }>`SELECT estado FROM loja_pagamento WHERE id = 900006`.execute(isolado)).rows).toEqual([{ estado: "incerto" }]);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'totem.maquininha_sem_resposta'`.execute(isolado)).rows[0]!.n).toBe(1);
      // Um aviso por provedor, não um a cada segundo; e nenhuma volta inteira falhou.
      expect(worker.linhas.filter((l) => l.nivel === "aviso")).toHaveLength(1);
      expect(worker.linhas.filter((l) => l.mensagem.startsWith("falha"))).toEqual([]);
    });
  }));
