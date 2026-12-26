/**
 * E29 parte 4 (decisão 0073; RC-14, RC-18): o "Problema na entrega" do motoboy, o "Meu dia" dele e o registro da retirada
 * pelos motoboys do iFood. Sem dinheiro.
 *
 * - **Problema na entrega** (`entregas.proprias`): o motoboy escolhe o motivo e o caixa e o supervisor no turno recebem um
 *   aviso URGENTE na hora (central de avisos da E05; urgente não visto sobe para o superior). Fica registrado
 *   (`entrega_problema`, só de inserção, com quem e quando) e aparece na linha do tempo do pedido. O mesmo toque (a chave
 *   sorteada pelo aparelho) grava uma vez só; o mesmo motivo na mesma entrega em menos de `PROBLEMA_REPETIDO_MIN` minutos
 *   não avisa de novo (o caixa já sabe). A ordem de travas: pedido, depois a entrega.
 * - **Meu dia** (`entregas.proprias`): as entregas do dia da loja (fuso da unidade), entregues e não entregues, e o tempo
 *   médio do Saí ao Entregue, SEMPRE pela hora do servidor (`entrega_evento.em`), nunca pela hora do aparelho (`tocado_em`,
 *   0073 §2b item 9). Só as próprias.
 * - **Retirada do iFood** (`motoboys.organizar`): o caixa registra o código do pedido no iFood, quem retirou e a hora (a do
 *   servidor). Sem integração com o iFood. Registrado por engano: "Anular", com o motivo (um registro novo; nada se apaga).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { criarAviso } from "./avisos";
import { MOTIVOS_DO_PROBLEMA, NOME_DO_PROBLEMA, PROBLEMA_REPETIDO_MIN, type MeuDia, type MotivoDoProblema, type RetiradaDoIfood } from "./entregas-comum";
import { ErroDeRegra } from "./erros";
import { pedidoNoTextoGravado } from "./producao-telas";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}
async function daUnidade(db: Banco, ator: Ator | null, acao: "motoboys.organizar" | "entregas.proprias") {
  const quem = await exigir(db, ator, acao, { tipo: "entrega" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}
const textoCurto = (max: number, msg: string) =>
  z
    .string({ error: msg })
    .trim()
    .max(max, `No máximo ${max} letras.`)
    .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido.");

// ---------------------------------------------------------------- Problema na entrega

const esquemaProblema = z
  .object({
    entregaId: z.number({ error: "Entrega inválida." }).int().positive().max(MAIOR_ID),
    motivo: z.enum(MOTIVOS_DO_PROBLEMA, { error: "Escolha o problema." }),
    observacao: textoCurto(200, "Texto inválido.")
      .optional()
      .transform((v) => (v ? v : undefined)),
    chave: z.uuid({ error: "Toque inválido. Atualize a tela." }),
  })
  .strict()
  .superRefine((d, c) => {
    if (d.motivo === "outro" && !d.observacao) c.addIssue({ code: "custom", message: "Escreva o problema." });
  });

export type ResultadoDoProblema = { problemaId: number; avisou: boolean };

/**
 * "Problema na entrega": avisa o caixa e o supervisor no turno, na hora (urgente), e registra. Só o motoboy da saída, com a
 * entrega em andamento (de outro motoboy: "não encontrada"). `avisou` falso: o mesmo toque reenviado, ou o mesmo problema
 * avisado há menos de `PROBLEMA_REPETIDO_MIN` minutos (nada novo é gravado).
 */
export async function problemaNaEntrega(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDoProblema> {
  const quem = await daUnidade(db, ator, "entregas.proprias");
  const d = validar(esquemaProblema, dados);
  try {
    return await db.transaction().execute(async (trx) => {
      const e = (
        await sql<{ pedido_id: number; saida_id: number }>`
          SELECT e.pedido_id, e.saida_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id
          WHERE e.id = ${d.entregaId} AND s.unidade_id = ${quem.unidadeId} AND s.motoboy_id = ${quem.usuarioId}`.execute(trx)
      ).rows[0];
      if (!e) throw new ErroDeRegra("nao_encontrado", "Entrega não encontrada.");
      // A ordem de travas do projeto: o pedido, depois a entrega (a mesma do gatilho entrega_problema_confere).
      await sql`SELECT id FROM pedido WHERE id = ${e.pedido_id} FOR UPDATE`.execute(trx);
      await sql`SELECT id FROM entrega WHERE id = ${d.entregaId} FOR UPDATE`.execute(trx);
      const mesmoToque = (
        await sql<{ id: number; entrega_id: number; motivo: string; observacao: string | null }>`
          SELECT id, entrega_id, motivo, observacao FROM entrega_problema WHERE chave = ${d.chave}::uuid`.execute(trx)
      ).rows[0];
      if (mesmoToque) {
        // A chave é de UM toque: com outro pedido, motivo ou texto não é o mesmo toque (o aparelho sorteia chave nova quando o
        // motoboy muda o que escolheu; revisão do PR 415, B3). Recusa em vez de devolver o problema antigo como se fosse o novo.
        if (mesmoToque.entrega_id !== d.entregaId || mesmoToque.motivo !== d.motivo || (mesmoToque.observacao ?? null) !== (d.observacao ?? null))
          throw new ErroDeRegra("conflito", "Toque inválido. Atualize a tela e avise de novo.");
        return { problemaId: Number(mesmoToque.id), avisou: false };
      }
      const terminou = (
        await sql<{ x: number }>`
          SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = ${d.entregaId} AND x.tipo IN ('entregue', 'nao_entregue', 'tirada'))
             OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = ${e.pedido_id})`.execute(trx)
      ).rows.length;
      if (terminou) throw new ErroDeRegra("conflito", "Esta entrega já terminou. Se precisar, ligue para o caixa.");
      const recente = (
        await sql<{ id: number }>`
          SELECT id FROM entrega_problema WHERE entrega_id = ${d.entregaId} AND motivo = ${d.motivo}
            AND em > clock_timestamp() - make_interval(mins => ${PROBLEMA_REPETIDO_MIN}) ORDER BY id DESC LIMIT 1`.execute(trx)
      ).rows[0];
      if (recente) return { problemaId: Number(recente.id), avisou: false };
      const id = (
        await sql<{ id: number }>`
          INSERT INTO entrega_problema (entrega_id, motivo, observacao, chave, por)
          VALUES (${d.entregaId}, ${d.motivo}, ${d.observacao ?? null}, ${d.chave}::uuid, ${quem.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      // O aviso fica gravado: o pedido, nunca o nome de quem pediu online (LGPD; revisão do PR 493, 2ª rodada).
      const pedido = await pedidoNoTextoGravado(trx, e.pedido_id, (await sql<{ nome: string | null }>`SELECT nome FROM pedido WHERE id = ${e.pedido_id}`.execute(trx)).rows[0]?.nome ?? null);
      const motoboy = (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${quem.usuarioId}`.execute(trx)).rows[0]!.nome;
      const oQue = d.motivo === "outro" ? (d.observacao ?? NOME_DO_PROBLEMA.outro) : NOME_DO_PROBLEMA[d.motivo as MotivoDoProblema];
      await criarAviso(trx, {
        unidadeId: quem.unidadeId,
        paraCargos: ["caixa", "supervisor"],
        tipo: "entrega.problema",
        prioridade: "urgente",
        texto: `Problema na entrega do ${pedido} com ${motoboy}: ${oQue}. Ligue para o motoboy (veja em Motoboys).`,
        dados: { pedidoId: e.pedido_id, entregaId: d.entregaId, problemaId: Number(id) },
      });
      return { problemaId: Number(id), avisou: true };
    });
  } catch (x) {
    const codigo = (x as { code?: string }).code;
    if (codigo === "40P01") throw new ErroDeRegra("conflito", "Esta entrega mudou agora mesmo. Atualize a tela.");
    if (codigo === "23505" && /entrega_problema_chave/.test(String((x as Error).message))) throw new ErroDeRegra("conflito", "Este aviso já foi enviado. Atualize a tela.");
    if (codigo === "23514" && /entrega/.test(String((x as Error).message))) throw new ErroDeRegra("conflito", "Esta entrega já terminou. Se precisar, ligue para o caixa.");
    throw x;
  }
}

// ---------------------------------------------------------------- Meu dia

/** "Meu dia" do motoboy: as entregas do dia da loja e o tempo médio do Saí ao Entregue (hora do servidor). Só as próprias. */
export async function meuDia(db: Banco, ator: Ator | null): Promise<MeuDia> {
  const quem = await daUnidade(db, ator, "entregas.proprias");
  const r = await sql<{ dia: string; entrega_id: number; fim_tipo: "entregue" | "nao_entregue"; saiu: Date | null; fim: Date; bairro: string | null; saida_id: number }>`
    WITH u AS (SELECT fuso_horario AS fuso FROM unidade WHERE id = ${quem.unidadeId}),
    hoje AS (SELECT (now() AT TIME ZONE (SELECT fuso FROM u))::date AS dia)
    SELECT to_char((SELECT dia FROM hoje), 'YYYY-MM-DD') AS dia, e.id AS entrega_id, f.tipo AS fim_tipo, s.em AS saiu, f.em AS fim, e.saida_id,
      (SELECT v.nome FROM loja_online_bairro_versao v WHERE v.bairro_id = o.bairro_id ORDER BY v.id DESC LIMIT 1) AS bairro
    FROM entrega e
    JOIN entrega_saida es ON es.id = e.saida_id
    JOIN entrega_evento f ON f.entrega_id = e.id AND f.tipo IN ('entregue', 'nao_entregue')
    LEFT JOIN entrega_evento s ON s.entrega_id = e.id AND s.tipo = 'saiu'
    LEFT JOIN loja_pedido o ON o.pedido_id = e.pedido_id
    WHERE es.motoboy_id = ${quem.usuarioId} AND es.unidade_id = ${quem.unidadeId}
      AND (f.em AT TIME ZONE (SELECT fuso FROM u))::date = (SELECT dia FROM hoje)
    ORDER BY f.em DESC, e.id DESC`.execute(db);
  const extra = (
    await sql<{ dia: string; problemas: number }>`
      WITH u AS (SELECT fuso_horario AS fuso FROM unidade WHERE id = ${quem.unidadeId})
      SELECT to_char((now() AT TIME ZONE (SELECT fuso FROM u))::date, 'YYYY-MM-DD') AS dia,
        (SELECT count(*)::int FROM entrega_problema p JOIN entrega e ON e.id = p.entrega_id JOIN entrega_saida es ON es.id = e.saida_id
          WHERE p.por = ${quem.usuarioId} AND es.unidade_id = ${quem.unidadeId}
            AND (p.em AT TIME ZONE (SELECT fuso FROM u))::date = (now() AT TIME ZONE (SELECT fuso FROM u))::date) AS problemas`.execute(db)
  ).rows[0]!;
  const minutos = (l: (typeof r.rows)[number]) => (l.saiu ? Math.max(0, Math.round((l.fim.getTime() - l.saiu.getTime()) / 60_000)) : null);
  const entregues = r.rows.filter((l) => l.fim_tipo === "entregue");
  const tempos = entregues.map(minutos).filter((m): m is number => m !== null);
  return {
    dia: extra.dia,
    saidas: new Set(r.rows.map((l) => l.saida_id)).size,
    entregues: entregues.length,
    naoEntregues: r.rows.length - entregues.length,
    tempoMedioMin: tempos.length ? Math.round(tempos.reduce((a, b) => a + b, 0) / tempos.length) : null,
    problemas: extra.problemas,
    entregas: r.rows.map((l) => ({ entregaId: l.entrega_id, fimEm: l.fim.toISOString(), bairro: l.bairro ?? "", situacao: l.fim_tipo, minutos: minutos(l) })),
  };
}

// ---------------------------------------------------------------- retirada pelos motoboys do iFood

const esquemaRetirada = z
  .object({
    codigo: z
      .string({ error: "Escreva o código do pedido no iFood." })
      .trim()
      .regex(/^[A-Za-z0-9#-]{2,30}$/, "O código do pedido no iFood: de 2 a 30 letras e números (pode ter # e -)."),
    entregador: z
      .string({ error: "Escreva quem retirou." })
      .trim()
      .min(2, "Escreva quem retirou (ao menos 2 letras).")
      .max(60, "No máximo 60 letras.")
      .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido."),
    observacao: textoCurto(200, "Texto inválido.")
      .optional()
      .transform((v) => (v ? v : undefined)),
    chave: z.uuid({ error: "Toque inválido. Atualize a tela." }),
  })
  .strict();

const esquemaAnular = z
  .object({
    retiradaId: z.number({ error: "Registro inválido." }).int().positive().max(MAIOR_ID),
    motivo: z
      .string({ error: "Escreva o motivo." })
      .trim()
      .min(3, "Escreva o motivo (ao menos 3 letras).")
      .max(200, "No máximo 200 letras.")
      .regex(/^[^\p{Cc}]*$/u, "Texto com caractere inválido."),
  })
  .strict();

/** As retiradas do iFood do dia da loja (as mais novas em cima), com as anuladas marcadas. */
export async function retiradasDoIfood(db: Banco, ator: Ator | null): Promise<{ retiradas: RetiradaDoIfood[] }> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  const r = await sql<{ id: number; codigo: string; entregador: string; observacao: string | null; por: string; em: Date; a_motivo: string | null; a_por: string | null; a_em: Date | null }>`
    WITH u AS (SELECT fuso_horario AS fuso FROM unidade WHERE id = ${quem.unidadeId})
    SELECT r.id, r.codigo, r.entregador, r.observacao, u1.nome AS por, r.em, a.motivo AS a_motivo, u2.nome AS a_por, a.em AS a_em
    FROM entrega_ifood_retirada r JOIN usuario u1 ON u1.id = r.por
    LEFT JOIN entrega_ifood_retirada_anulada a ON a.retirada_id = r.id LEFT JOIN usuario u2 ON u2.id = a.por
    WHERE r.unidade_id = ${quem.unidadeId}
      AND (r.em AT TIME ZONE (SELECT fuso FROM u))::date = (now() AT TIME ZONE (SELECT fuso FROM u))::date
    ORDER BY r.em DESC, r.id DESC LIMIT 200`.execute(db);
  return {
    retiradas: r.rows.map((x) => ({
      id: x.id,
      codigo: x.codigo,
      entregador: x.entregador,
      observacao: x.observacao,
      por: x.por,
      em: x.em.toISOString(),
      anulada: x.a_motivo && x.a_por && x.a_em ? { motivo: x.a_motivo, por: x.a_por, em: x.a_em.toISOString() } : null,
    })),
  };
}

/** Registra a retirada (o mesmo toque, pela chave, grava uma vez só). */
export async function registrarRetiradaDoIfood(db: Banco, ator: Ator | null, dados: unknown): Promise<{ retiradaId: number }> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  const d = validar(esquemaRetirada, dados);
  const r = await sql<{ id: number }>`
    INSERT INTO entrega_ifood_retirada (unidade_id, codigo, entregador, observacao, chave, por)
    VALUES (${quem.unidadeId}, ${d.codigo}, ${d.entregador}, ${d.observacao ?? null}, ${d.chave}::uuid, ${quem.usuarioId})
    ON CONFLICT (chave) DO NOTHING RETURNING id`.execute(db);
  if (r.rows[0]) return { retiradaId: r.rows[0].id };
  const ja = (await sql<{ id: number }>`SELECT id FROM entrega_ifood_retirada WHERE chave = ${d.chave}::uuid AND unidade_id = ${quem.unidadeId}`.execute(db)).rows[0];
  if (!ja) throw new ErroDeRegra("conflito", "Toque inválido. Atualize a tela.");
  return { retiradaId: ja.id };
}

/** Anula um registro feito por engano (com o motivo; uma vez só: repetir devolve o mesmo). */
export async function anularRetiradaDoIfood(db: Banco, ator: Ator | null, dados: unknown): Promise<{ retiradaId: number }> {
  const quem = await daUnidade(db, ator, "motoboys.organizar");
  const d = validar(esquemaAnular, dados);
  const existe = (await sql<{ id: number }>`SELECT id FROM entrega_ifood_retirada WHERE id = ${d.retiradaId} AND unidade_id = ${quem.unidadeId}`.execute(db)).rows[0];
  if (!existe) throw new ErroDeRegra("nao_encontrado", "Registro não encontrado.");
  await sql`INSERT INTO entrega_ifood_retirada_anulada (retirada_id, motivo, por) VALUES (${d.retiradaId}, ${d.motivo}, ${quem.usuarioId}) ON CONFLICT (retirada_id) DO NOTHING`.execute(db);
  return { retiradaId: d.retiradaId };
}
