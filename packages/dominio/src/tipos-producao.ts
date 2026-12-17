/**
 * Tipos de produção (RC-10 seção 1; migração 0011; decisão 0017).
 * Cada produto terá um tipo; as telas da cozinha (E14) filtram por tipo. Cada tipo é de uma
 * área (cozinha ou cafeteria) e tem uma capacidade (itens ao mesmo tempo, para a estimativa).
 * Quem vê: `cadastros.ver`. Quem cria e altera: `cadastros.gerenciar`.
 * Tudo na auditoria com antes e depois; nada se apaga (tipo fora de uso fica inativo).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { tirarQuemNaoOpera, travarEstacoes } from "./estacao";
import { posicaoDaGravacao, reposicionar, travarLista } from "./posicao";
import { exigir, type Ator } from "./sessao";
import { AREAS_DE_PRODUCAO, CAPACIDADE_MAXIMA, type TipoDeProducao } from "./tipos-producao-comum";

export * from "./tipos-producao-comum";

const esquemaTipo = z.object({
  id: z.number().int().positive().optional(),
  nome: z
    .string({ error: "Informe o nome do tipo." })
    .trim()
    .transform((v) => v.replace(/\s+/g, " "))
    .pipe(z.string().min(2, "Nome com pelo menos 2 letras.").max(40, "Nome com no máximo 40 letras.").refine((v) => !/\p{Cc}/u.test(v), "Nome com caractere inválido."))
    .optional(),
  area: z.enum(AREAS_DE_PRODUCAO, { error: "Área: cozinha ou cafeteria." }).optional(),
  capacidade: z
    .number({ error: "Capacidade: um número inteiro." })
    .int("Capacidade: um número inteiro.")
    .min(1, "Capacidade de pelo menos 1 item ao mesmo tempo.")
    .max(CAPACIDADE_MAXIMA, `Capacidade de até ${CAPACIDADE_MAXIMA} itens ao mesmo tempo.`)
    .optional(),
  ordem: z.number().int().min(0).max(9999).optional(),
  /** Lugar na lista (1 = primeiro) entre os ativos; o sistema renumera a ordem. Vence `ordem`. */
  posicao: z.number({ error: "Posição: um número inteiro." }).int("Posição: um número inteiro.").min(1, "Posição de 1 em diante.").max(9999).optional(),
  ativo: z.boolean().optional(),
});

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const p = esquema.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  return p.data;
}

const colunas = ["id", "nome", "area", "capacidade", "ordem", "ativo"] as const;

export async function listarTiposDeProducao(db: Banco, ator: Ator | null): Promise<TipoDeProducao[]> {
  await exigir(db, ator, "cadastros.ver", { tipo: "tipo_producao" });
  return db.selectFrom("tipo_producao").select(colunas).orderBy("ativo", "desc").orderBy("ordem").orderBy("nome").orderBy("id").execute();
}

/**
 * Cria (sem id; nome e área obrigatórios) ou altera (com id). Na alteração, campo ausente
 * fica como está: desativar manda só `{ id, ativo }` e não desfaz a mudança de outra pessoa.
 */
export async function salvarTipoDeProducao(db: Banco, ator: Ator | null, dados: unknown): Promise<TipoDeProducao> {
  const quem = await exigir(db, ator, "cadastros.gerenciar", { tipo: "tipo_producao" });
  const d = validar(esquemaTipo, dados);
  if (!d.id) {
    const faltam = [d.nome === undefined ? "Informe o nome do tipo." : null, d.area === undefined ? "Área: cozinha ou cafeteria." : null].filter(Boolean);
    if (faltam.length) throw new ErroDeRegra("dados_invalidos", faltam.join(" "));
  }
  const valores = {
    ...(d.nome === undefined ? {} : { nome: d.nome }),
    ...(d.area === undefined ? {} : { area: d.area }),
    ...(d.capacidade === undefined ? {} : { capacidade: d.capacidade }),
    ...(d.ordem === undefined ? {} : { ordem: d.ordem }),
    ...(d.ativo === undefined ? {} : { ativo: d.ativo }),
  };
  try {
    return await db.transaction().execute(async (trx) => {
      await travarLista(trx, "tipo_producao");
      let antes: TipoDeProducao | undefined;
      let s: TipoDeProducao;
      if (d.id) {
        antes = await trx.selectFrom("tipo_producao").select(colunas).where("id", "=", d.id).forNoKeyUpdate().executeTakeFirst();
        if (!antes) throw new ErroDeRegra("nao_encontrado", "Tipo de produção não encontrado.");
        s = await trx.updateTable("tipo_producao").set({ ...valores, atualizado_em: sql`now()` }).where("id", "=", d.id).returning(colunas).executeTakeFirstOrThrow();
      } else {
        s = await trx.insertInto("tipo_producao").values({ ...valores, nome: d.nome!, area: d.area! }).returning(colunas).executeTakeFirstOrThrow();
      }
      const posicao = posicaoDaGravacao(d, antes, s.ativo);
      const reordenados = posicao === undefined ? [] : await reposicionar(trx, "tipo_producao", s.id, posicao);
      if (reordenados.length) s = await trx.selectFrom("tipo_producao").select(colunas).where("id", "=", s.id).executeTakeFirstOrThrow();
      // A área mudou: nos tablets que mostram este tipo, quem não opera mais a tela sai (decisão 0064).
      const sairam = antes && antes.area !== s.area ? await tirarDasTelasDoTipo(trx, s.id, quem.usuarioId) : [];
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "cadastros.gerenciar",
        resultado: "permitido",
        alvoTipo: "tipo_producao",
        alvoId: s.id,
        detalhes: { operacao: d.id ? "alterar" : "criar", antes: antes ?? null, depois: s, ...(reordenados.length ? { reordenados } : {}), ...(sairam.length ? { sairam } : {}) },
        ip: quem.ip,
      });
      return s;
    });
  } catch (e) {
    if (e instanceof ErroDeRegra) throw e;
    const code = (e as { code?: string }).code;
    if (code === "23505") throw new ErroDeRegra("conflito", "Já existe um tipo de produção ativo com esse nome.");
    if (code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum campo está fora do permitido. Confira os campos.");
    throw e;
  }
}

/**
 * Mudou a área do tipo (ex.: "Café" passou da cafeteria para a cozinha): em cada tablet cuja tela de agora mostra o tipo,
 * quem não opera mais a tela sai, com registro (decisão 0064, item 4; achado da 3ª revisão). Sem isso, o atendente ativo
 * num tablet que só mostrava o "Café" ficava preso: a tela virou da cozinha e ele não aparecia mais para sair.
 *
 * Ordem das travas: a lista de tipos (exclusiva, 1º comando da gravação), a linha do tipo e, aqui, as estações, todas de
 * uma vez e em ordem de id; depois, as presenças. A troca de tela pega a lista de tipos compartilhada antes da estação:
 * ou ela termina antes (e a lista abaixo já vê a tela nova), ou espera esta gravação (e lê a área nova). A entrada, a
 * saída e o toque não pegam a lista de tipos; travam a estação e esperam por esta gravação, ou ela espera por eles.
 */
async function tirarDasTelasDoTipo(trx: Banco, tipoId: number, por: number): Promise<{ estacaoId: number; usuarios: number[] }[]> {
  const estacoes = (
    await sql<{ id: number }>`
      SELECT e.id FROM estacao e
      CROSS JOIN LATERAL (SELECT x.tela, x.tipos FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t
      WHERE e.revogada_em IS NULL AND t.tela = 'tipos' AND ${tipoId}::int = ANY(t.tipos)
      ORDER BY e.id`.execute(trx)
  ).rows.map((r) => r.id);
  await travarEstacoes(trx, estacoes);
  const sairam: { estacaoId: number; usuarios: number[] }[] = [];
  for (const estacaoId of estacoes) {
    const usuarios = await tirarQuemNaoOpera(trx, estacaoId, { por, motivo: "area_do_tipo", tipoId });
    if (usuarios.length) sairam.push({ estacaoId, usuarios });
  }
  return sairam;
}
