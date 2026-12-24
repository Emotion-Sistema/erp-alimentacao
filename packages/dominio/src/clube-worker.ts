/**
 * As tarefas do Clube no worker, de hora em hora (decisão 0072): vencer os pontos (parte 3), dar os presentes (parte 4),
 * vencer as entradas para conferir que passaram do prazo (H44), apagar os carrinhos guardados há mais de 6 meses (parte 7,
 * H28), apagar as escolhas "para quem" dos pedidos encerrados há 30 dias (parte 5a, H96) e os códigos do Clube para a
 * comanda vencidos e não usados (parte 5b). Cada uma roda SOZINHA (revisão do
 * PR 396, item 1): a falha
 * de uma não impede as outras. O prazo de 30 dias da conferência é uma promessa do aceite (o cadastro guardado sai), e não
 * pode depender de os pontos ou os presentes darem certo; o mesmo vale para os 6 meses dos carrinhos.
 */
import { sql, type Banco } from "@erp/banco";
import { vencerEntradasDoClube } from "./clube-entradas";
import { vencerPontosDoClube } from "./clube-pontos";
import { darPresentesDoClube } from "./clube-premios";
import { vencerCarrinhosDoClube } from "./clube-membros";

/** Dias depois de o pedido terminar em que a escolha "para quem" (dado que diz que a conta tem alergia) sai (H96 da 0072). */
export const DIAS_DA_ESCOLHA_PARA_QUEM = 30;

export type RegistroDoWorker = (nivel: "info" | "erro", mensagem: string, extra?: Record<string, unknown>) => void;
/** Uma tarefa: o que fazer e o que registrar quando dá certo (só números, sem dado pessoal). */
export type TarefaDoWorker = { nome: string; fazer: () => Promise<Record<string, number> | null> };

/** As seis tarefas do Clube, na ordem de sempre. */
export function tarefasDoClubeNoWorker(db: Banco): TarefaDoWorker[] {
  return [
    {
      nome: "vencer os pontos do Clube",
      fazer: async () => {
        const r = await vencerPontosDoClube(db);
        return r.pontos > 0 ? r : null;
      },
    },
    {
      // Aniversário e "sentimos sua falta", só os ligados por um sócio (o banco escolhe as contas e grava).
      nome: "dar os presentes do Clube",
      fazer: async () => {
        const n = await darPresentesDoClube(db);
        return n > 0 ? { presentes: n } : null;
      },
    },
    {
      // As entradas que esperam a conferência há mais de 30 dias: o cadastro guardado sai e a pessoa pode pedir de novo.
      nome: "vencer as entradas no Clube sem conferência",
      fazer: async () => {
        const n = await vencerEntradasDoClube(db);
        return n > 0 ? { entradas: n } : null;
      },
    },
    {
      // Os carrinhos que não viraram compra, sem mudança há mais de 6 meses: apagados de vez (a promessa do aceite).
      nome: "apagar os carrinhos do Clube com mais de 6 meses",
      fazer: async () => {
        const n = await vencerCarrinhosDoClube(db);
        return n > 0 ? { carrinhos: n } : null;
      },
    },
    {
      // H96 (revisão do PR 404, item 2): a escolha "para quem" só serve até a cozinha terminar; 30 dias depois de o pedido
      // terminar, ela sai (o banco registra só quantas linhas saíram).
      nome: "apagar as escolhas \"para quem\" dos pedidos encerrados",
      fazer: async () => {
        const n = (await sql<{ n: number }>`SELECT pedido_item_para_quem_limpar(${DIAS_DA_ESCOLHA_PARA_QUEM}) AS n`.execute(db)).rows[0]!.n;
        return n > 0 ? { escolhas: n } : null;
      },
    },
    {
      // Revisão do PR 408 (BAIXO 8): os códigos do Clube para a comanda que não foram usados saem 1 dia depois de vencer
      // (o prazo é do banco; os usados ficam, presos à comanda identificada).
      nome: "apagar os códigos do Clube vencidos",
      fazer: async () => {
        const n = (await sql<{ n: number }>`SELECT clube_codigos_comanda_limpar() AS n`.execute(db)).rows[0]!.n;
        return n > 0 ? { codigos: n } : null;
      },
    },
  ];
}

/**
 * Roda cada tarefa, uma depois da outra, cada uma com o seu próprio tratamento de erro: a que falha fica no registro (só a
 * mensagem do erro) e a seguinte roda assim mesmo. Devolve o que aconteceu com cada uma.
 */
export async function rodarCadaTarefa(tarefas: readonly TarefaDoWorker[], registrar: RegistroDoWorker): Promise<{ nome: string; ok: boolean }[]> {
  const feitas: { nome: string; ok: boolean }[] = [];
  for (const t of tarefas) {
    try {
      const r = await t.fazer();
      if (r) registrar("info", `${t.nome}: feito`, r);
      feitas.push({ nome: t.nome, ok: true });
    } catch (erro) {
      registrar("erro", `falha ao ${t.nome}`, { erro: erro instanceof Error ? erro.message : String(erro) });
      feitas.push({ nome: t.nome, ok: false });
    }
  }
  return feitas;
}
