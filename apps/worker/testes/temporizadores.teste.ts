/**
 * A foto dos temporizadores do worker de verdade, sem permissão no banco (toda tarefa falha, mas nenhuma derruba o worker):
 * quais rodam ao subir e quais só depois do intervalo, a mensagem de erro de cada uma, e o mesmo erro no máximo uma vez por
 * minuto. Banco e papel só deste teste.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, comBancoSoDoTeste } from "../../../packages/dominio/testes/apoio";
import { esperarAte, ligarWorker } from "./apoio";

const PAPEL = `erp_teste_sem_permissao_${randomBytes(4).toString("hex")}`;
let db: Banco;
beforeAll(async () => {
  db = bancoDeTeste();
  await sql.raw(`CREATE ROLE ${PAPEL} NOLOGIN; GRANT ${PAPEL} TO CURRENT_USER`).execute(db);
});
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
  "falha na limpeza do teto do formulário Para empresas",
  "falha ao marcar os códigos da loja vencidos",
  "falha na vigia do sinal dos totens",
  "falha nos avisos no celular da equipe",
  "falha nos avisos no celular",
  "falha nas ofertas do Clube no celular",
  "falha ao vencer os pontos do Clube",
  "falha ao dar os presentes do Clube",
  "falha ao vencer as entradas no Clube sem conferência",
  "falha ao apagar os carrinhos do Clube com mais de 6 meses",
  'falha ao apagar as escolhas "para quem" dos pedidos encerrados',
  "falha ao apagar os códigos do Clube vencidos",
];
const SO_DEPOIS_DE_30_S = ["falha na conferência do Pix", "falha na conferência dos pagamentos online", "falha nas devoluções dos pagamentos online"];

it("sem permissão no banco: cada tarefa registra o seu erro uma vez por minuto, na hora de sempre, e o worker continua e encerra", { timeout: 150_000 }, () =>
  comBancoSoDoTeste(db, "temporizador", async (isolado, url) => {
    await sql.raw(`GRANT USAGE ON SCHEMA public TO ${PAPEL}; GRANT SELECT ON unidade TO ${PAPEL}; DO $$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO ${PAPEL}', current_database()); END $$`).execute(isolado);
    const u = new URL(url);
    u.searchParams.set("options", `-c role=${PAPEL}`);
    const worker = await ligarWorker(u.href, { ERP_PIX_PROVEDOR: "simulador", ERP_FISCAL_PROVEDOR: "simulador", ERP_CARTAO_PROVEDOR: "simulador" });
    try {
      // As tarefas agendadas têm o próprio teste; a estimativa (dentro do laço da entrega) registra todo erro.
      const FORA = ["falha na tarefa agendada", "falha ao acompanhar a estimativa de tempo"];
      const erros = () => worker.linhas.filter((l) => l.nivel === "erro" && !FORA.includes(l.mensagem));
      await esperarAte("as tarefas de 30 s rodarem", () => SO_DEPOIS_DE_30_S.every((m) => erros().some((l) => l.mensagem === m)), 50_000);
      // Uma vez cada, com as de 1, 5, 10 e 15 s já tendo rodado várias vezes.
      expect(erros().map((l) => l.mensagem).sort()).toEqual([...AO_SUBIR, ...SO_DEPOIS_DE_30_S].sort());
      expect(erros().filter((l) => !String(l.erro).startsWith("permission denied"))).toEqual([]);
      const noAr = Date.parse(String(worker.linhas.find((l) => l.mensagem === "worker no ar")!.quando));
      const cedo = erros().filter((l) => Date.parse(String(l.quando)) - noAr < 25_000).map((l) => l.mensagem);
      expect(cedo.sort()).toEqual([...AO_SUBIR].sort());
    } finally {
      expect(await worker.encerrar()).toBe(0);
    }
  }));
