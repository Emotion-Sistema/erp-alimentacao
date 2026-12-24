/**
 * Entradas no Clube para conferir (decisão 0072, H44, respostas do responsável de 23/12/2026; migração 0097). Quando a
 * entrada no Clube bate com outra conta do Clube (o CPF, ou 2 entre nascimento, endereço e telefone), ela fica aqui: quem
 * tem `clube.conferir_entradas` (sócios, gerente e programador) vê o critério e a outra conta, com o mínimo de dado pessoal
 * (nome e e-mail mascarado), e libera ou recusa, com motivo opcional. Fica a decisão com autor e horário (RC-17) e a
 * auditoria; nada se apaga, só o cadastro guardado para a conferência (dado pessoal).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { PRAZO_DA_CONFERENCIA_DIAS } from "./clube-membro-comum";
import type { AlteracaoParaConferir, CriterioDaEntrada, EntradaParaConferir, OQueMudou, SituacaoDaAlteracao, SituacaoDaEntrada } from "./clube-entradas-comum";
import { emailMascarado } from "./convenios";
import { ErroDeRegra } from "./erros";
import { validar } from "./loja-online-esquemas";
import { exigir, type Ator } from "./sessao";

export * from "./clube-entradas-comum";

/** Quantas entradas a lista traz: todas as que esperam e as decididas mais recentes, até este total. */
export const ENTRADAS_NA_LISTA = 500;

type Linha = {
  id: number;
  pedida_em: Date;
  conta_id: number;
  nome: string | null;
  email: string | null;
  decisao: Exclude<SituacaoDaEntrada, "para_conferir"> | null;
  decidida_em: Date | null;
  decidida_por: string | null;
  motivo: string | null;
  batidas: { conta_id: number; nome: string | null; email: string | null; criterios: CriterioDaEntrada[]; no_clube: boolean }[];
};

/** A lista "Entradas no Clube para conferir": as que esperam primeiro (as mais antigas antes), depois as decididas. */
export async function entradasDoClube(db: Banco, ator: Ator | null): Promise<EntradaParaConferir[]> {
  await exigir(db, ator, "clube.conferir_entradas", { tipo: "clube_entrada" });
  return lerEntradas(db, null);
}

async function lerEntradas(db: Banco, id: number | null): Promise<EntradaParaConferir[]> {
  const r = await sql<Linha>`
    SELECT e.id::int AS id, e.pedida_em, e.conta_id, c.nome, c.email, x.decisao, x.em AS decidida_em, u.nome AS decidida_por, x.motivo,
      coalesce((SELECT jsonb_agg(jsonb_build_object('conta_id', b.conta_id, 'nome', bc.nome, 'email', bc.email, 'criterios', b.criterios,
                       'no_clube', EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = b.conta_id
                                           AND NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)))
                       ORDER BY b.conta_id)
                FROM clube_entrada_conferencia_conta b LEFT JOIN cliente_dados bc ON bc.conta_id = b.conta_id
                WHERE b.conferencia_id = e.id), '[]'::jsonb) AS batidas
    FROM clube_entrada_conferencia e
    LEFT JOIN cliente_dados c ON c.conta_id = e.conta_id
    LEFT JOIN clube_entrada_decisao x ON x.conferencia_id = e.id
    LEFT JOIN usuario u ON u.id = x.por
    WHERE ${id === null ? sql`true` : sql`e.id = ${id}`}
    ORDER BY (x.conferencia_id IS NULL) DESC, CASE WHEN x.conferencia_id IS NULL THEN e.id END ASC, x.em DESC, e.id DESC
    LIMIT ${ENTRADAS_NA_LISTA}`.execute(db);
  const conta = (contaId: number, nome: string | null, email: string | null) => ({ contaId, nome, emailMascarado: email ? emailMascarado(email) : null });
  return r.rows.map((x) => {
    const batidas = x.batidas.map((b) => ({ ...conta(b.conta_id, b.nome, b.email), criterios: b.criterios, aindaNoClube: b.no_clube }));
    return {
      id: x.id,
      pedidaEm: new Date(x.pedida_em).toISOString(),
      situacao: x.decisao ?? "para_conferir",
      quem: conta(x.conta_id, x.nome, x.email),
      batidas,
      decisao: x.decisao ? { em: new Date(x.decidida_em!).toISOString(), por: x.decidida_por, motivo: x.motivo } : null,
      cpfAindaEmOutraConta: batidas.some((b) => b.criterios.includes("cpf") && b.aindaNoClube),
    };
  });
}

/** O motivo da decisão: curto (texto livre; a ajuda pede para não escrever dado pessoal). O banco tem o mesmo teto. */
export const MOTIVO_MAXIMO = 120;

const esquemaDecidir = z
  .object(
    {
      id: z.number({ error: "Escolha da lista." }).int("Escolha da lista.").positive("Escolha da lista.").max(2_147_483_647, "Escolha da lista."),
      motivo: z
        .string({ error: "Motivo inválido." })
        .trim()
        .max(MOTIVO_MAXIMO, `Motivo: no máximo ${MOTIVO_MAXIMO} letras.`)
        .refine((v) => !/\p{Cc}/u.test(v), "Motivo: sem quebra de linha nem caracteres especiais.")
        .optional()
        .transform((v) => (v ? v : null))
        .refine((v) => v === null || v.length >= 2, "Motivo: pelo menos 2 letras (ou deixe em branco)."),
    },
    { error: "Escolha a entrada." },
  )
  .strict();

export const CLUBE_DESLIGADO_NA_LIBERACAO = "O Clube está desligado: ninguém entra agora. Ligue o Clube (sócios) antes de liberar, ou recuse a entrada.";
export const CPF_AINDA_EM_OUTRA_CONTA =
  "O CPF desta entrada ainda está no Clube em outra conta (um CPF por conta). Só dá para liberar depois que a outra conta sair do Clube.";
export const ENTRADA_JA_CONFERIDA = "Esta entrada já foi conferida. Recarregue a lista.";

async function decidir(db: Banco, ator: Ator | null, dados: unknown, operacao: "liberar" | "recusar"): Promise<EntradaParaConferir> {
  const quem = await exigir(db, ator, "clube.conferir_entradas", { tipo: "clube_entrada" });
  const d = validar(esquemaDecidir, dados);
  try {
    await db.transaction().execute(async (trx) => {
      const contaId = (
        await sql<{ c: number }>`SELECT ${operacao === "liberar" ? sql`clube_entrada_liberar` : sql`clube_entrada_recusar`}(${d.id}, ${quem.usuarioId}, ${d.motivo}) AS c`.execute(trx)
      ).rows[0]!.c;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.conferir_entradas",
        resultado: "permitido",
        alvoTipo: "clube_entrada",
        alvoId: d.id,
        detalhes: { operacao, contaId, motivo: d.motivo },
        ip: quem.ip,
      });
    });
  } catch (e) {
    const x = e as { code?: string; hint?: string; message?: string };
    if (x.code === "P0002") throw new ErroDeRegra("nao_encontrado", "Entrada não encontrada.");
    if (x.code === "23514" && x.hint === "clube_desligado") throw new ErroDeRegra("conflito", CLUBE_DESLIGADO_NA_LIBERACAO);
    if (x.code === "23505" && x.hint === "cpf_em_outra_conta") throw new ErroDeRegra("conflito", CPF_AINDA_EM_OUTRA_CONTA);
    if (x.code === "23505" && /já foi conferida/.test(x.message ?? "")) throw new ErroDeRegra("conflito", ENTRADA_JA_CONFERIDA);
    if (x.code === "23505" && /já está no Clube/.test(x.message ?? "")) throw new ErroDeRegra("conflito", "A conta desta entrada já está no Clube.");
    if (x.code === "23514" && /apagada/.test(x.message ?? "")) throw new ErroDeRegra("conflito", "A conta desta entrada foi apagada: recuse a entrada.");
    if (x.code === "23514" && /18 anos/.test(x.message ?? "")) throw new ErroDeRegra("conflito", "O Clube é para quem tem 18 anos ou mais: recuse a entrada.");
    throw e;
  }
  return (await lerEntradas(db, d.id))[0]!;
}

/** Libera a entrada: a pessoa entra no Clube com o cadastro que mandou e recebe as boas-vindas normalmente. */
export const liberarEntradaDoClube = (db: Banco, ator: Ator | null, dados: unknown) => decidir(db, ator, dados, "liberar");
/** Recusa a entrada: a conta continua sem o Clube (comprando normalmente) e pode pedir de novo. */
export const recusarEntradaDoClube = (db: Banco, ator: Ator | null, dados: unknown) => decidir(db, ator, dados, "recusar");

/** O worker, de hora em hora: as entradas sem conferência há mais de 30 dias vencem (o cadastro guardado sai). */
export async function vencerEntradasDoClube(db: Banco, dias = PRAZO_DA_CONFERENCIA_DIAS): Promise<number> {
  return (await sql<{ n: number }>`SELECT clube_entradas_vencer(${dias}) AS n`.execute(db)).rows[0]!.n;
}

// ---------------------------------------------------------------- alterações para conferir (0098)

type LinhaDaAlteracao = {
  id: number;
  em: Date;
  mudou: OQueMudou;
  conta_id: number;
  nome: string | null;
  email: string | null;
  no_clube: boolean;
  decisao: Exclude<SituacaoDaAlteracao, "para_conferir"> | null;
  decidida_em: Date | null;
  decidida_por: string | null;
  motivo: string | null;
  batidas: { conta_id: number; nome: string | null; email: string | null; criterios: CriterioDaEntrada[]; no_clube: boolean }[];
};

/**
 * A lista das alterações para conferir (responsável, 24/12/2026): o membro trocou o endereço ou o telefone e bateu 2 entre
 * 3 com outra conta do Clube. As que esperam primeiro (as mais antigas antes), depois as decididas.
 */
export async function alteracoesDoClube(db: Banco, ator: Ator | null): Promise<AlteracaoParaConferir[]> {
  await exigir(db, ator, "clube.conferir_entradas", { tipo: "clube_alteracao" });
  return lerAlteracoes(db, null);
}

const noClube = (conta: ReturnType<typeof sql.ref>) => sql<boolean>`EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = ${conta}
  AND NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id))`;

async function lerAlteracoes(db: Banco, id: number | null): Promise<AlteracaoParaConferir[]> {
  const r = await sql<LinhaDaAlteracao>`
    SELECT a.id::int AS id, a.em, a.mudou, a.conta_id, c.nome, c.email, ${noClube(sql.ref("a.conta_id"))} AS no_clube,
      x.decisao, x.em AS decidida_em, u.nome AS decidida_por, x.motivo,
      coalesce((SELECT jsonb_agg(jsonb_build_object('conta_id', b.conta_id, 'nome', bc.nome, 'email', bc.email, 'criterios', b.criterios,
                       'no_clube', ${noClube(sql.ref("b.conta_id"))}) ORDER BY b.conta_id)
                FROM clube_alteracao_conferencia_conta b LEFT JOIN cliente_dados bc ON bc.conta_id = b.conta_id
                WHERE b.alteracao_id = a.id), '[]'::jsonb) AS batidas
    FROM clube_alteracao_conferencia a
    LEFT JOIN cliente_dados c ON c.conta_id = a.conta_id
    LEFT JOIN clube_alteracao_decisao x ON x.alteracao_id = a.id
    LEFT JOIN usuario u ON u.id = x.por
    WHERE ${id === null ? sql`true` : sql`a.id = ${id}`}
    ORDER BY (x.alteracao_id IS NULL) DESC, CASE WHEN x.alteracao_id IS NULL THEN a.id END ASC, x.em DESC, a.id DESC
    LIMIT ${ENTRADAS_NA_LISTA}`.execute(db);
  const conta = (contaId: number, nome: string | null, email: string | null) => ({ contaId, nome, emailMascarado: email ? emailMascarado(email) : null });
  return r.rows.map((x) => ({
    id: x.id,
    em: new Date(x.em).toISOString(),
    mudou: x.mudou,
    situacao: x.decisao ?? "para_conferir",
    quem: conta(x.conta_id, x.nome, x.email),
    noClube: x.no_clube,
    batidas: x.batidas.map((b) => ({ ...conta(b.conta_id, b.nome, b.email), criterios: b.criterios, aindaNoClube: b.no_clube })),
    decisao: x.decisao ? { em: new Date(x.decidida_em!).toISOString(), por: x.decidida_por, motivo: x.motivo } : null,
  }));
}

export const ALTERACAO_JA_CONFERIDA = "Esta alteração já foi conferida. Recarregue a lista.";
export const ALTERACAO_JA_SAIU = "Esta conta já não está no Clube. Marque \"Está certo\" para fechar a alteração.";

async function decidirAlteracao(db: Banco, ator: Ator | null, dados: unknown, operacao: "certo" | "tirar"): Promise<AlteracaoParaConferir> {
  const quem = await exigir(db, ator, "clube.conferir_entradas", { tipo: "clube_alteracao" });
  const d = validar(esquemaDecidir, dados);
  try {
    await db.transaction().execute(async (trx) => {
      const contaId = (
        await sql<{ c: number }>`SELECT ${operacao === "certo" ? sql`clube_alteracao_certo` : sql`clube_alteracao_tirar`}(${d.id}, ${quem.usuarioId}, ${d.motivo}) AS c`.execute(trx)
      ).rows[0]!.c;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "clube.conferir_entradas",
        resultado: "permitido",
        alvoTipo: "clube_alteracao",
        alvoId: d.id,
        detalhes: { operacao, contaId, motivo: d.motivo },
        ip: quem.ip,
      });
    });
  } catch (e) {
    const x = e as { code?: string; hint?: string; message?: string };
    if (x.code === "P0002") throw new ErroDeRegra("nao_encontrado", "Alteração não encontrada.");
    if (x.code === "23505" && /já foi conferida/.test(x.message ?? "")) throw new ErroDeRegra("conflito", ALTERACAO_JA_CONFERIDA);
    if (x.code === "23514" && x.hint === "ja_saiu") throw new ErroDeRegra("conflito", ALTERACAO_JA_SAIU);
    throw e;
  }
  return (await lerAlteracoes(db, d.id))[0]!;
}

/** "Está certo": a pessoa continua no Clube como está. */
export const marcarAlteracaoCerta = (db: Banco, ator: Ator | null, dados: unknown) => decidirAlteracao(db, ator, dados, "certo");
/** "Tirar do Clube": o mesmo caminho do "Sair do Clube" (a conta continua; os pontos ficam parados). */
export const tirarDoClubePelaAlteracao = (db: Banco, ator: Ator | null, dados: unknown) => decidirAlteracao(db, ator, dados, "tirar");
