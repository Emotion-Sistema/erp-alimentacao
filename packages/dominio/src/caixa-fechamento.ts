/**
 * Fechamentos do caixa para o gerente (E18 parte 1; RC-13 §5; decisão 0039).
 *
 * - O operador fecha às cegas (caixa.ts); a apuração (esperado e diferença) é gravada no mesmo instante.
 * - Gerente geral, dono, administrador e financeiro veem a lista e o relatório de cada fechamento:
 *   abertura, recebido por forma e bandeira, estornos, descontos, sangrias e suprimentos, esperado,
 *   contado e diferença. O caixa não vê nada disso.
 * - Diferença acima da tolerância espera a conferência: gerente para cima (`caixa.conferir`), nunca quem
 *   fechou, com justificativa. Conferido (pelo sistema ou pelo gerente) gera um evento único para o
 *   financeiro (E21); repetir não duplica.
 * - Sangria cega (decisão 0069): enquanto algum envelope do caixa espera a recontagem, esperado, contado e diferença
 *   não saem do servidor e a conferência (do sistema ou do gerente) espera; quem já viu o valor não reconta.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { configDaUnidade, decidirConferencia, dinheiroEsperado, registrarConferido } from "./caixa";
import { caixaCego, CEGO_SO_PELO_SEGUINTE, leitorDoCaixa, PARA_A_GERENCIA, paraQuemNaoVeTudo, paraQuemVeTudo, type LeitorDoCaixa } from "./caixa-cego";
import { DINHEIRO, MAX_POR_CEDULA, MOTIVO_DO_CAIXA_CEGO, NOME_DA_FORMA, reais, somarContagem, type MotivoDoCaixaCego, type CaixaAberto, type EnvelopeDoCofre, type ResumoDoDia, type RecontagemDoEnvelope, type ResultadoDaSurpresa } from "./caixa-comum";
import type { FechamentoNaLista, FormaDePagamento, RelatorioDoFechamento, SituacaoDoFechamento, TotalPorForma } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
/** "2026-12-05" que existe no calendário (2026-02-30 não; texto qualquer também não, sem erro). */
const diaQueExiste = (v: string) => {
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

async function daUnidade(db: Banco, ator: Ator | null, acao: "caixa.fechamentos_ver" | "caixa.conferir") {
  const quem = await exigir(db, ator, acao, { tipo: "caixa_fechamento" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

type LinhaFechamento = {
  sessao_id: number;
  terminal: string;
  operador: string;
  operador_id: number;
  aberta_em: Date;
  fechada_em: Date;
  esperado: number;
  contado: number;
  diferenca: number;
  tolerancia: number;
  automatica: boolean | null;
  /** Algum envelope deste caixa espera a recontagem (decisão 0069). */
  esperando: boolean;
  /** Os números de dinheiro esperam (H8); o motivo (regra do banco, `caixa_motivo_cego`). */
  cego: boolean;
  motivo: MotivoDoCaixaCego | null;
  /** O evento do financeiro já saiu (a conferência vale para todos; decisão 0069, H12). */
  lancado: boolean;
};

/**
 * A conferência que esta pessoa vê (decisão 0069, H12): a de um sócio feita com o caixa ainda cego pelo seguinte do
 * terminal fica guardada (sem o evento do financeiro) até o caixa deixar de estar cego. Até lá, para quem não é sócio, é
 * como se não houvesse: "conferido pelo gerente" diria que a diferença passou da tolerância, e a justificativa pode citar
 * o valor. Uma conferência de antes de o caixa ficar cego (por exemplo, antes de o seguinte do terminal abrir) já tem o
 * evento e continua à vista.
 */
const conferenciaVisivel = (l: { automatica: boolean | null; lancado: boolean }, leitor: LeitorDoCaixa) => l.automatica !== null && (leitor.socio || l.lancado);

/**
 * Conferido continua conferido. Sem conferência (à vista desta pessoa), o caixa cego espera a recontagem (decisão 0069): a
 * conferência, também a do sistema, só vem depois.
 */
const situacao = (l: LinhaFechamento, leitor: LeitorDoCaixa): SituacaoDoFechamento =>
  conferenciaVisivel(l, leitor) ? (l.automatica ? "conferido" : "conferido_pelo_gerente") : l.esperando ? "esperando_recontagem" : "para_conferir";

/** Para esta pessoa, os números de dinheiro deste caixa ficam escondidos agora (decisão 0069; os sócios veem tudo). */
const escondeDe = (l: { cego: boolean }, leitor: LeitorDoCaixa) => l.cego && !leitor.socio;

/**
 * Decisão 0069 (sangria cega): enquanto algum envelope do caixa espera a recontagem, esperado, contado e diferença não
 * saem do servidor para quem não é sócio. Contado menos o troco é o envelope do fechamento; o esperado desconta as
 * sangrias; a diferença junta os dois. Depois da recontagem de todos, voltam.
 */
const naLista = (l: LinhaFechamento, leitor: LeitorDoCaixa): FechamentoNaLista => {
  const esconde = escondeDe(l, leitor);
  return {
    sessaoId: l.sessao_id,
    terminal: l.terminal,
    operador: l.operador,
    abertaEm: l.aberta_em.toISOString(),
    fechadaEm: l.fechada_em.toISOString(),
    esperadoCentavos: esconde ? null : l.esperado,
    contadoCentavos: esconde ? null : l.contado,
    diferencaCentavos: esconde ? null : l.diferenca,
    toleranciaCentavos: l.tolerancia,
    situacao: situacao(l, leitor),
    motivoDaEspera: l.motivo,
  };
};

/** A linha como sai do banco: o motivo (uma chamada da regra por linha; rodada 5 da revisão), e daí o resto. */
type LinhaDoBanco = Omit<LinhaFechamento, "esperando" | "cego">;
const comMotivo = (l: LinhaDoBanco): LinhaFechamento => ({ ...l, esperando: l.motivo !== null, cego: l.motivo !== null });

const consultaBase = (unidadeId: number) => sql`
  SELECT s.id AS sessao_id, t.nome AS terminal, u.nome AS operador, s.operador_id, s.aberta_em, s.fechada_em,
    a.esperado_centavos AS esperado, f.contado_centavos AS contado, a.diferenca_centavos AS diferenca,
    a.tolerancia_centavos AS tolerancia, c.automatica, caixa_motivo_cego(s.id) AS motivo,
    EXISTS (SELECT 1 FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao' AND e.agregado_id = s.id::text) AS lancado
  FROM caixa_sessao s
  JOIN caixa_terminal t ON t.id = s.terminal_id
  JOIN usuario u ON u.id = s.operador_id
  JOIN caixa_fechamento f ON f.sessao_id = s.id
  JOIN caixa_apuracao a ON a.sessao_id = s.id
  LEFT JOIN caixa_conferencia c ON c.sessao_id = s.id
  WHERE s.unidade_id = ${unidadeId}`;

const esquemaFiltro = z
  .object({
    situacao: z.enum(["para_conferir", "todos"], { error: "Filtro inválido." }).default("todos"),
    dia: z
      .string({ error: "Dia inválido." })
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Dia inválido.")
      // Data que existe de verdade (2026-02-30 não).
      .refine((v) => diaQueExiste(v), "Dia inválido.")
      .optional(),
  })
  .strict();

/**
 * Fechamentos da loja, mais novos primeiro (até 100). Filtro: só os que esperam o gerente (conferência ou, antes dela, a
 * recontagem dos envelopes), ou um dia.
 */
export async function listarFechamentos(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<FechamentoNaLista[]> {
  const quem = await daUnidade(db, ator, "caixa.fechamentos_ver");
  const p = esquemaFiltro.safeParse(filtro);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const f = p.data;
  const leitor = await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId);
  // A conferência guardada do sócio (H12) não tira o fechamento de "Para conferir" para quem não é sócio.
  const semConferencia = leitor.socio
    ? sql`c.sessao_id IS NULL`
    : sql`(c.sessao_id IS NULL OR NOT EXISTS (SELECT 1 FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao' AND e.agregado_id = s.id::text))`;
  const r = await sql<LinhaDoBanco>`${consultaBase(quem.unidadeId)}
    ${f.situacao === "para_conferir" ? sql`AND ${semConferencia}` : sql``}
    ${f.dia ? sql`AND (s.fechada_em AT TIME ZONE 'America/Sao_Paulo')::date = ${f.dia}::date` : sql``}
    ORDER BY s.fechada_em DESC, s.id DESC LIMIT 100`.execute(db);
  return r.rows.map((l) => naLista(comMotivo(l), leitor));
}

/** Relatório de um fechamento (RC-13 §5). A leitura fica na auditoria. */
export async function relatorioDoFechamento(db: Banco, ator: Ator | null, dados: unknown): Promise<RelatorioDoFechamento> {
  const quem = await daUnidade(db, ator, "caixa.fechamentos_ver");
  const p = z.object({ sessaoId: z.number().int().positive().max(MAIOR_ID) }).strict().safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Fechamento inválido.");
  const id = p.data.sessaoId;
  const linha = (await sql<LinhaDoBanco>`${consultaBase(quem.unidadeId)} AND s.id = ${id}`.execute(db)).rows[0];
  if (!linha) throw new ErroDeRegra("nao_encontrado", "Fechamento não encontrado.");
  const l = comMotivo(linha);
  const leitor = await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId);
  // Decisão 0069 (H8): para quem não é sócio, nenhum número de dinheiro em espécie deste caixa até todos os envelopes
  // (dele e do caixa anterior do terminal) serem recontados. Pix e cartão continuam.
  const esconde = escondeDe(l, leitor);
  const emEspecie = (forma: string, centavos: number) => (esconde && forma === "dinheiro" ? null : centavos);
  const s = (
    await sql<{
      fundo: number;
      fundo_detalhe: Record<string, number>;
      anterior: number | null;
      justificativa: string | null;
      contado_detalhe: Record<string, number>;
      deixado: number;
      deixado_detalhe: Record<string, number>;
    }>`SELECT s.fundo_centavos AS fundo, s.fundo_detalhe, s.anterior_centavos AS anterior, s.justificativa,
         f.contado_detalhe, f.deixado_centavos AS deixado, f.deixado_detalhe
       FROM caixa_sessao s JOIN caixa_fechamento f ON f.sessao_id = s.id WHERE s.id = ${id}`.execute(db)
  ).rows[0]!;
  const totais = (rows: { forma: FormaDePagamento; bandeira: string | null; quantidade: string; centavos: string }[]): TotalPorForma[] =>
    rows.map((x) => ({ forma: x.forma, bandeira: x.bandeira, quantidade: Number(x.quantidade), centavos: emEspecie(x.forma, Number(x.centavos)) }));
  const recebido = totais(
    (
      await sql<{ forma: FormaDePagamento; bandeira: string | null; quantidade: string; centavos: string }>`
        SELECT p.forma, p.bandeira, count(*)::text AS quantidade, sum(p.valor_centavos)::text AS centavos
        FROM pedido_pagamento p WHERE p.sessao_id = ${id}
        GROUP BY p.forma, p.bandeira ORDER BY p.forma, p.bandeira NULLS FIRST`.execute(db)
    ).rows,
  );
  const quitacoes = totais(
    (
      await sql<{ forma: FormaDePagamento; bandeira: string | null; quantidade: string; centavos: string }>`
        SELECT q.forma, q.bandeira, count(*)::text AS quantidade, sum(q.valor_centavos)::text AS centavos
        FROM funcionario_conta_quitacao q WHERE q.sessao_id = ${id}
        GROUP BY q.forma, q.bandeira ORDER BY q.forma, q.bandeira NULLS FIRST`.execute(db)
    ).rows,
  );
  const estornos = (
    await sql<{ pedido_id: number; forma: FormaDePagamento; centavos: number; motivo: string; autorizou: string; em: Date }>`
      SELECT p.pedido_id, p.forma, p.valor_centavos AS centavos, e.motivo, u.nome AS autorizou, e.em
      FROM pedido_pagamento_estorno e JOIN pedido_pagamento p ON p.id = e.pagamento_id JOIN usuario u ON u.id = e.autorizado_por
      WHERE e.sessao_id = ${id} ORDER BY e.em`.execute(db)
  ).rows;
  const veConvenio = pode(quem.cargoAtivo, "financeiro.ver") || pode(quem.cargoAtivo, "convenios.gerenciar");
  // Descontos não têm sessão: os lançados pelo operador enquanto o caixa dele estava aberto.
  const descontos = (
    await sql<{ pedido_id: number; tipo: string; motivo: string; autorizou: string; em: Date }>`
      SELECT d.pedido_id, d.tipo, d.motivo, u.nome AS autorizou, d.em
      FROM pedido_desconto d JOIN usuario u ON u.id = d.autorizado_por
      JOIN caixa_sessao s ON s.id = ${id}
      WHERE d.por = s.operador_id AND d.em BETWEEN s.aberta_em AND s.fechada_em ORDER BY d.em`.execute(db)
  ).rows;
  const movimentos = (
    await sql<{ tipo: "sangria" | "suprimento"; valor: number; motivo: string; autorizou: string; em: Date; envelope: string | null; para_recontar: boolean }>`
      SELECT m.tipo, m.valor_centavos AS valor, m.motivo, u.nome AS autorizou, m.em, en.numero AS envelope,
        (en.id IS NOT NULL AND r.envelope_id IS NULL) AS para_recontar
      FROM caixa_movimento m JOIN usuario u ON u.id = m.autorizado_por
      LEFT JOIN caixa_envelope en ON en.movimento_id = m.id
      LEFT JOIN caixa_envelope_recontagem r ON r.envelope_id = en.id
      WHERE m.sessao_id = ${id} ORDER BY m.id`.execute(db)
  ).rows;
  const conf = (
    await sql<{ automatica: boolean; justificativa: string | null; por: string | null; em: Date }>`
      SELECT c.automatica, c.justificativa, u.nome AS por, c.em FROM caixa_conferencia c LEFT JOIN usuario u ON u.id = c.por
      WHERE c.sessao_id = ${id}`.execute(db)
  ).rows[0];
  const surpresas = (
    await sql<{ contado: number; esperado: number; diferenca: number; por: string; em: Date }>`
      SELECT c.contado_centavos AS contado, c.esperado_centavos AS esperado, c.diferenca_centavos AS diferenca, u.nome AS por, c.em
      FROM caixa_contagem_surpresa c JOIN usuario u ON u.id = c.por WHERE c.sessao_id = ${id} ORDER BY c.id`.execute(db)
    // Decisão 0069: o esperado de uma contagem surpresa desconta as sangrias feitas antes dela.
  ).rows.map((c) => (esconde ? { contadoCentavos: null, esperadoCentavos: null, diferencaCentavos: null, por: c.por, em: c.em.toISOString() } : { contadoCentavos: c.contado, esperadoCentavos: c.esperado, diferencaCentavos: c.diferenca, por: c.por, em: c.em.toISOString() }));
  const pend = (await sql<{ pedidos: number[]; motivo: string }>`SELECT pedidos, motivo FROM caixa_fechamento_pendencia WHERE sessao_id = ${id}`.execute(db)).rows[0];
  const estornosDeQuitacao = (
    await sql<{ funcionario: string; forma: string; centavos: number; motivo: string; autorizou: string; em: Date }>`
      SELECT f.nome AS funcionario, q.forma, q.valor_centavos AS centavos, e.motivo, a.nome AS autorizou, e.em
      FROM funcionario_quitacao_estorno e JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id
      JOIN usuario f ON f.id = q.funcionario_id JOIN usuario a ON a.id = e.autorizado_por
      WHERE e.sessao_id = ${id} ORDER BY e.em`.execute(db)
  ).rows.map((x) => ({ funcionario: pode(quem.cargoAtivo, "funcionarios.consumo") ? x.funcionario : "Funcionário", forma: x.forma, centavos: emEspecie(x.forma, x.centavos), motivo: x.motivo, autorizadoPor: x.autorizou, em: x.em.toISOString() }));
  const envelopes = (await lerEnvelopes(db, sql`en.sessao_id = ${id}`))
    .reverse()
    // Recontagem cega (decisão 0039; revisão da parte 7 da 0042): sem a recontagem, o relatório não traz o valor declarado.
    // Decisão 0069 (H8): nem o de um envelope já recontado enquanto outro do caixa espera (a não ser para os sócios).
    .map((e) => ({
      numero: e.numero,
      origem: e.origem,
      declaradoCentavos: leitor.socio || (e.recontagem && !esconde) ? e.valor : null,
      recontagem: e.recontagem && esconde ? semNumeros(e.recontagem) : e.recontagem,
    }));
  await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.fechamentos_ver", resultado: "permitido", alvoTipo: "caixa_sessao", alvoId: id, ip: quem.ip });
  return {
    ...naLista(l, leitor),
    fundoCentavos: esconde ? null : s.fundo,
    fundoDetalhe: esconde ? null : s.fundo_detalhe,
    anteriorCentavos: esconde ? null : s.anterior,
    // O motivo da abertura pode citar o valor do fundo.
    justificativaDaAbertura: esconde && s.justificativa ? "Escondido até a recontagem dos envelopes." : s.justificativa,
    contadoDetalhe: esconde ? null : s.contado_detalhe,
    deixadoCentavos: esconde ? null : s.deixado,
    deixadoDetalhe: esconde ? null : s.deixado_detalhe,
    recebido,
    quitacoes,
    estornos: estornos.map((e) => ({ pedidoId: e.pedido_id, forma: e.forma, centavos: emEspecie(e.forma, e.centavos), motivo: e.motivo, autorizadoPor: e.autorizou, em: e.em.toISOString() })),
    // Convênio de empresa (decisão 0047): empresa, pessoa e limite são do financeiro e dos sócios; o gerente vê só que houve.
    descontos: descontos.map((d) => ({
      pedidoId: d.pedido_id,
      tipo: d.tipo,
      motivo: d.tipo === "convenio" && !veConvenio ? "Convênio de empresa" : d.motivo,
      autorizadoPor: d.autorizou,
      em: d.em.toISOString(),
    })),
    // Sangria com o envelope ainda no cofre: nem o número nem o valor (quem confere também reconta, às cegas). Decisão 0069
    // (H8): nenhum valor (sangria ou suprimento) enquanto o caixa está cego. Os sócios veem tudo.
    movimentos: movimentos.map((m) => ({
      tipo: m.tipo,
      valorCentavos: leitor.socio ? m.valor : m.para_recontar || esconde ? null : m.valor,
      motivo: m.motivo,
      autorizadoPor: m.autorizou,
      em: m.em.toISOString(),
      envelope: leitor.socio ? m.envelope : m.para_recontar ? null : m.envelope,
      paraRecontar: m.para_recontar,
    })),
    envelopes,
    surpresas,
    pendencia: pend ? { pedidos: pend.pedidos, motivo: pend.motivo } : null,
    estornosDeQuitacao,
    conferencia: conf && conferenciaVisivel(l, leitor) ? { automatica: conf.automatica, justificativa: conf.justificativa, por: conf.por, em: conf.em.toISOString() } : null,
    // Sem os números (a diferença), não confere: espera a recontagem deste caixa, do anterior ou do seguinte do terminal.
    // O sócio (vê tudo) confere quando só o seguinte do terminal segura (H12).
    podeConferir:
      !conf &&
      (!l.esperando || (leitor.socio && l.motivo !== null && CEGO_SO_PELO_SEGUINTE.includes(l.motivo))) &&
      !esconde &&
      pode(quem.cargoAtivo, "caixa.conferir") &&
      l.operador_id !== quem.usuarioId,
    esperandoRecontagem: l.esperando,
    numerosEscondidos: esconde,
    motivoDaEspera: l.motivo,
  };
}

const esquemaConferir = z
  .object({
    sessaoId: z.number({ error: "Fechamento inválido." }).int().positive().max(MAIOR_ID),
    justificativa: z
      .string({ error: "Escreva a justificativa." })
      .transform((v) => v.trim())
      .pipe(
        z
          .string()
          // Conta letras como o banco (um emoji é uma letra só).
          .refine((v) => [...v].length >= 3, "Justificativa: escreva pelo menos 3 letras.")
          .refine((v) => [...v].length <= 500, "Justificativa: no máximo 500 letras.")
          .refine((v) => !/\p{Cc}/u.test(v), "Justificativa com caractere inválido."),
      ),
  })
  .strict();

/**
 * O gerente confere um fechamento com diferença acima da tolerância e escreve a justificativa. Quem
 * fechou não confere o próprio. Repetir (toque duplo) devolve o mesmo resultado.
 */
export async function conferirFechamento(db: Banco, ator: Ator | null, dados: unknown): Promise<RelatorioDoFechamento> {
  const quem = await daUnidade(db, ator, "caixa.conferir");
  const p = esquemaConferir.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const d = p.data;
  const leitor = await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId);
  await db.transaction().execute(async (trx) => {
    const s = (
      await sql<{ unidade_id: number; operador_id: number }>`SELECT s.unidade_id, s.operador_id FROM caixa_sessao s
        JOIN caixa_apuracao a ON a.sessao_id = s.id WHERE s.id = ${d.sessaoId} FOR UPDATE OF s`.execute(trx)
    ).rows[0];
    if (!s || s.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Fechamento não encontrado.");
    if (s.operador_id === quem.usuarioId) {
      // Na conexão de fora (não na transação): a recusa fica registrada mesmo com o desfazer.
      await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.conferir", resultado: "recusado", alvoTipo: "caixa_sessao", alvoId: d.sessaoId, detalhes: { motivo: "proprio_fechamento" }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", "Quem fechou o caixa não confere o próprio fechamento.");
    }
    const ja = (await sql<{ por: number | null; justificativa: string | null }>`SELECT por, justificativa FROM caixa_conferencia WHERE sessao_id = ${d.sessaoId}`.execute(trx)).rows[0];
    if (ja && ja.por === quem.usuarioId && ja.justificativa === d.justificativa) return; // toque duplo
    // Decisão 0069: enquanto o caixa está cego (envelope dele ou do anterior no cofre, ou o seguinte do terminal aberto ou
    // com envelope no cofre), não confere: a conferência do sistema também espera. Exceção (H12): o sócio, que vê tudo,
    // confere quando só o seguinte segura. O banco também recusa. Antes de dizer "já conferido": para quem não é sócio, a
    // conferência guardada de um sócio não aparece.
    const motivo = (await sql<{ m: MotivoDoCaixaCego | null }>`SELECT caixa_motivo_cego(${d.sessaoId}::int) AS m`.execute(trx)).rows[0]!.m;
    const socioAntes = motivo !== null && leitor.socio && CEGO_SO_PELO_SEGUINTE.includes(motivo);
    if (motivo && !socioAntes) throw new ErroDeRegra("conflito", `${MOTIVO_DO_CAIXA_CEGO[motivo]} Depois confira o fechamento.`);
    if (ja) throw new ErroDeRegra("conflito", "Este fechamento já foi conferido.");
    await sql`INSERT INTO caixa_conferencia (sessao_id, automatica, justificativa, por)
      VALUES (${d.sessaoId}, false, ${d.justificativa}, ${quem.usuarioId})`.execute(trx);
    // Conferido pelo sócio com o caixa ainda cego: o evento do financeiro sai quando o caixa deixar de estar cego
    // (decidirConferencia), senão o faturamento mostraria a diferença a quem não é sócio.
    if (!socioAntes) await registrarConferido(trx, d.sessaoId);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.conferir",
      resultado: "permitido",
      alvoTipo: "caixa_sessao",
      alvoId: d.sessaoId,
      detalhes: { justificativa: d.justificativa, ...(socioAntes ? { antesDoSeguinte: motivo } : {}) },
      ip: quem.ip,
    });
  });
  return relatorioDoFechamento(db, ator, { sessaoId: d.sessaoId });
}

// ---------------------------------------------------------------- cofre e envelopes (E18 parte 2)

type LinhaEnvelope = Omit<EnvelopeDoCofre, "recontagem"> & {
  valor: number;
  /** O caixa do envelope está cego (H8): outro envelope dele, ou do anterior do terminal, espera a recontagem. */
  cego: boolean;
  movimentoId: number | null;
  operadorId: number;
  porId: number;
  autorizadoPorId: number | null;
  recontagem: RecontagemDoEnvelope | null;
};

async function lerEnvelopes(db: Banco, filtro: ReturnType<typeof sql>, maisAntigosPrimeiro = false): Promise<LinhaEnvelope[]> {
  const r = await sql<{
    id: number;
    numero: string;
    origem: "sangria" | "fechamento";
    sessao_id: number;
    movimento_id: number | null;
    terminal: string;
    operador: string;
    operador_id: number;
    por_id: number;
    autorizado_por: number | null;
    em: Date;
    valor: number;
    encontrado: boolean | null;
    contado: number | null;
    diferenca: number | null;
    observacao: string | null;
    recontou: string | null;
    recontado_em: Date | null;
    cego: boolean;
  }>`
    SELECT en.id, en.numero, en.origem, en.sessao_id, en.movimento_id, t.nome AS terminal, u.nome AS operador, s.operador_id, en.por AS por_id, m.autorizado_por, en.em,
      en.valor_centavos AS valor, r.encontrado, r.contado_centavos AS contado, r.diferenca_centavos AS diferenca, r.observacao,
      ur.nome AS recontou, r.em AS recontado_em, ${caixaCego(sql`en.sessao_id`)} AS cego
    FROM caixa_envelope en
    JOIN caixa_sessao s ON s.id = en.sessao_id
    JOIN caixa_terminal t ON t.id = s.terminal_id
    JOIN usuario u ON u.id = s.operador_id
    LEFT JOIN caixa_movimento m ON m.id = en.movimento_id
    LEFT JOIN caixa_envelope_recontagem r ON r.envelope_id = en.id
    LEFT JOIN usuario ur ON ur.id = r.por
    WHERE ${filtro} ORDER BY ${maisAntigosPrimeiro ? sql`en.em, en.id` : sql`en.em DESC, en.id DESC`} LIMIT 200`.execute(db);
  return r.rows.map((x) => ({
    id: x.id,
    numero: x.numero,
    origem: x.origem,
    sessaoId: x.sessao_id,
    movimentoId: x.movimento_id,
    terminal: x.terminal,
    operador: x.operador,
    operadorId: x.operador_id,
    porId: x.por_id,
    autorizadoPorId: x.autorizado_por,
    em: x.em.toISOString(),
    valor: x.valor,
    cego: x.cego,
    recontagem:
      x.encontrado === null
        ? null
        : {
            encontrado: x.encontrado,
            declaradoCentavos: x.valor,
            contadoCentavos: x.contado!,
            diferencaCentavos: x.diferenca!,
            observacao: x.observacao,
            por: x.recontou!,
            em: x.recontado_em!.toISOString(),
          },
  }));
}

/** A recontagem sem os números e sem a observação (que pode citar valores). */
const semNumeros = (r: RecontagemDoEnvelope): RecontagemDoEnvelope => ({ ...r, declaradoCentavos: null, contadoCentavos: null, diferencaCentavos: null, observacao: null });

/**
 * Sem a recontagem, o envelope vai sem valor: o gerente conta sem saber quanto deveria ter. Decisão 0069 (H8): o resultado
 * de uma recontagem também espera (sem números) enquanto outro envelope do caixa espera. Os sócios veem tudo, inclusive o
 * declarado antes da recontagem.
 */
const paraOCofre = (e: LinhaEnvelope, leitor: LeitorDoCaixa): EnvelopeDoCofre => ({
  id: e.id,
  numero: e.numero,
  origem: e.origem,
  sessaoId: e.sessaoId,
  terminal: e.terminal,
  operador: e.operador,
  em: e.em,
  recontagem: e.recontagem && e.cego && !leitor.socio ? semNumeros(e.recontagem) : e.recontagem,
  ...(leitor.socio ? { declaradoCentavos: e.valor } : {}),
});

/** Envelopes da loja: os que esperam a recontagem (mais antigos primeiro) ou todos. */
export async function listarEnvelopes(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<EnvelopeDoCofre[]> {
  const quem = await daUnidade(db, ator, "caixa.fechamentos_ver");
  const p = z.object({ situacao: z.enum(["para_recontar", "todos"]).default("para_recontar") }).strict().safeParse(filtro);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Filtro inválido.");
  const pendentes = p.data.situacao === "para_recontar";
  // Pendentes: os mais antigos primeiro já na consulta (os 200 mais urgentes nunca somem da lista).
  const lista = await lerEnvelopes(db, pendentes ? sql`en.unidade_id = ${quem.unidadeId} AND r.envelope_id IS NULL` : sql`en.unidade_id = ${quem.unidadeId}`, pendentes);
  const leitor = await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId);
  return lista.map((e) => paraOCofre(e, leitor));
}

/** Tentativas sem observação antes de exigir a observação sempre. */
const TENTATIVAS_SEM_OBSERVACAO = 2;

const esquemaRecontar = z
  .object({
    envelopeId: z.number({ error: "Envelope inválido." }).int().positive().max(MAIOR_ID),
    encontrado: z.boolean({ error: "Diga se o envelope foi encontrado." }),
    contado: z
      .record(z.string(), z.number({ error: "Quantidade inválida." }).int("Quantidade inválida.").min(0, "Quantidade inválida.").max(MAX_POR_CEDULA, "Quantidade grande demais."))
      .refine((c) => Object.keys(c).every((k) => (DINHEIRO as readonly number[]).some((v) => String(v) === k)), "Use só cédulas e moedas do real."),
    observacao: z
      .string()
      .transform((v) => v.trim())
      .pipe(z.string().refine((v) => v === "" || ([...v].length >= 3 && [...v].length <= 500 && !/\p{Cc}/u.test(v)), "Observação: de 3 a 500 letras."))
      .optional(),
  })
  .strict();

/**
 * O gerente reconta um envelope às cegas (ou diz que não o encontrou). Gravado, o sistema mostra o valor
 * declarado e a diferença. Diferença ou envelope sumido pedem observação e alertam gerente, dono e
 * administrador. Quem fez a sangria ou fechou o caixa não reconta. Uma recontagem por envelope.
 */
export async function recontarEnvelope(db: Banco, ator: Ator | null, dados: unknown): Promise<EnvelopeDoCofre> {
  const quem = await daUnidade(db, ator, "caixa.conferir");
  const p = esquemaRecontar.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const d = p.data;
  const detalhe = d.encontrado ? Object.fromEntries(Object.entries(d.contado).filter(([, q]) => q > 0)) : {};
  const contado = somarContagem(detalhe);
  if (contado > 100_000_000) throw new ErroDeRegra("dados_invalidos", "Valor contado grande demais.");
  const observacao = d.observacao || null;
  await db.transaction().execute(async (trx) => {
    // Trava o envelope antes de ler: duas recontagens ao mesmo tempo viram uma só.
    await sql`SELECT 1 FROM caixa_envelope WHERE id = ${d.envelopeId} FOR UPDATE`.execute(trx);
    const e = (await lerEnvelopes(trx, sql`en.id = ${d.envelopeId} AND en.unidade_id = ${quem.unidadeId}`))[0];
    if (!e) throw new ErroDeRegra("nao_encontrado", "Envelope não encontrado.");
    if (e.operadorId === quem.usuarioId || e.porId === quem.usuarioId) {
      // Na conexão de fora (não na transação): a recusa fica registrada mesmo com o desfazer.
      await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.conferir", resultado: "recusado", alvoTipo: "caixa_envelope", alvoId: e.id, detalhes: { motivo: "proprio_envelope" }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", "Quem fechou o caixa não reconta o próprio envelope.");
    }
    if (e.autorizadoPorId === quem.usuarioId) {
      await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.conferir", resultado: "recusado", alvoTipo: "caixa_envelope", alvoId: e.id, detalhes: { motivo: "autorizou_a_sangria" }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", "Quem autorizou a sangria não reconta o envelope dela. Peça a outro gerente.");
    }
    // Decisão 0069: quem viu o valor da sangria (ao aprovar pelo celular, em "Ver o valor") ou o esperado da gaveta (na
    // contagem surpresa deste caixa ou do seguinte do terminal) já sabe quanto deveria ter. A mesma regra do banco
    // (caixa_conhece_o_envelope); os sócios não entram.
    if ((await sql<{ c: boolean }>`SELECT caixa_conhece_o_envelope(${quem.usuarioId}, ${e.id}) AS c`.execute(trx)).rows[0]!.c) {
      await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.conferir", resultado: "recusado", alvoTipo: "caixa_envelope", alvoId: e.id, detalhes: { motivo: "conhece_o_valor" }, ip: quem.ip });
      throw new ErroDeRegra("sem_permissao", "Você já viu o valor deste envelope (no pedido de autorização ou no esperado de uma contagem surpresa): não reconta este envelope. Peça a outro gerente.");
    }
    if (e.recontagem) throw new ErroDeRegra("conflito", "Este envelope já foi recontado.");
    const diferenca = contado - e.valor;
    // Sem observação, a resposta só diz "não bate" (nunca o valor), fica na auditoria e vale por 2 tentativas:
    // depois, só grava com observação, batendo ou não (assim ninguém acha o valor por tentativa).
    const tentativas = Number(
      (
        await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'caixa.conferir' AND resultado = 'recusado'
          AND alvo_tipo = 'caixa_envelope' AND alvo_id = ${String(e.id)} AND detalhes->>'motivo' = 'nao_bate'`.execute(trx)
      ).rows[0]!.n,
    );
    if (!observacao && (diferenca !== 0 || tentativas >= TENTATIVAS_SEM_OBSERVACAO)) {
      if (diferenca !== 0)
        await auditar(db, { usuarioId: quem.usuarioId, acao: "caixa.conferir", resultado: "recusado", alvoTipo: "caixa_envelope", alvoId: e.id, detalhes: { motivo: "nao_bate", contadoCentavos: contado }, ip: quem.ip });
      throw new ErroDeRegra(
        "dados_invalidos",
        tentativas + (diferenca !== 0 ? 1 : 0) >= TENTATIVAS_SEM_OBSERVACAO
          ? "Escreva a observação para gravar esta recontagem (o que viu e o que foi feito)."
          : "A contagem não bate com o envelope. Conte de novo; se continuar, escreva a observação.",
      );
    }
    // Trava o caixa e os vizinhos da cadeia do terminal que podem esperar por este envelope (decisão 0069): os de antes que
    // têm este na cadeia para frente (menos os que já saíram para o financeiro) e os de depois que o têm na cadeia para
    // trás, ou depois do corte dela (caixa_esperam_atras e caixa_esperam_frente). Em ordem de número, a mesma do
    // fechamento: a última recontagem decide a conferência de cada fechamento uma vez só.
    const vizinhos = (
      await sql<{ id: number }>`SELECT a.id FROM caixa_esperam_atras(${e.sessaoId}) AS a(id)
          WHERE NOT EXISTS (SELECT 1 FROM outbox_evento ev WHERE ev.tipo = 'caixa.fechamento_conferido' AND ev.agregado = 'caixa_sessao' AND ev.agregado_id = a.id::text)
        UNION SELECT f.id FROM caixa_esperam_frente(${e.sessaoId}) AS f(id)`.execute(trx)
    ).rows.map((x) => x.id);
    const emOrdem = [...new Set([e.sessaoId, ...vizinhos])].sort((a, b) => a - b);
    for (const id of emOrdem) await sql`SELECT 1 FROM caixa_sessao WHERE id = ${id} FOR UPDATE`.execute(trx);
    await sql`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, observacao, por)
      VALUES (${e.id}, ${d.encontrado}, ${contado}, ${JSON.stringify(detalhe)}::jsonb, ${diferenca}, ${observacao}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.conferir",
      resultado: "permitido",
      alvoTipo: "caixa_envelope",
      alvoId: e.id,
      detalhes: { encontrado: d.encontrado, contadoCentavos: contado, diferencaCentavos: diferenca },
      ip: quem.ip,
    });
    if (diferenca !== 0)
      await criarAlerta(trx, {
        unidadeId: quem.unidadeId,
        paraCargos: PARA_A_GERENCIA,
        tipo: "caixa.envelope",
        prioridade: "urgente",
        texto: d.encontrado
          ? `Envelope ${e.numero} (${e.terminal}, ${e.operador}) recontado por ${quem.nome} com ${diferenca > 0 ? "sobra" : "falta"} de ${reais(Math.abs(diferenca))}.`
          : `Envelope ${e.numero} (${e.terminal}, ${e.operador}) não foi encontrado no cofre por ${quem.nome}.`,
        dados: { envelopeId: e.id, sessaoId: e.sessaoId },
      });
    // Caixa já fechado e este era o último envelope: agora sai a conferência (do sistema) ou o alerta da diferença. Os
    // vizinhos também podem estar esperando só por este (também os de depois do corte da cadeia, que conferem nesta mesma
    // recontagem). Na ordem das travas.
    for (const id of emOrdem) await decidirConferencia(trx, id);
  });
  return paraOCofre((await lerEnvelopes(db, sql`en.id = ${d.envelopeId}`))[0]!, await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId));
}

// ---------------------------------------------------------------- conferência surpresa (E18 parte 4)

/** Caixas abertos da loja agora (o gerente escolhe um para a contagem surpresa). */
export async function caixasAbertos(db: Banco, ator: Ator | null): Promise<CaixaAberto[]> {
  const quem = await daUnidade(db, ator, "caixa.fechamentos_ver");
  const r = await sql<{ id: number; terminal: string; operador: string; aberta_em: Date; surpresas: number; agora: Date }>`
    SELECT s.id, t.nome AS terminal, u.nome AS operador, s.aberta_em, clock_timestamp() AS agora,
      (SELECT count(*)::int FROM caixa_contagem_surpresa c WHERE c.sessao_id = s.id) AS surpresas
    FROM caixa_sessao s JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id
    WHERE s.unidade_id = ${quem.unidadeId} AND s.fechada_em IS NULL ORDER BY s.aberta_em`.execute(db);
  return r.rows.map((x) => ({ sessaoId: x.id, terminal: x.terminal, operador: x.operador, abertaEm: x.aberta_em.toISOString(), surpresas: x.surpresas, consultadoEm: x.agora.toISOString() }));
}

/** Máximo entre abrir a contagem e gravar. */
const MINUTOS_DA_SURPRESA = 30;

async function caixaDaSurpresa(trx: Banco, quem: Ator & { unidadeId: number }, sessaoId: number) {
  const s = (
    await sql<{ unidade_id: number; operador_id: number; fechada_em: Date | null; terminal: string; operador: string }>`
      SELECT s.unidade_id, s.operador_id, s.fechada_em, t.nome AS terminal, u.nome AS operador FROM caixa_sessao s
      JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id WHERE s.id = ${sessaoId} FOR UPDATE OF s`.execute(trx)
  ).rows[0];
  if (!s || s.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Caixa não encontrado.");
  if (s.fechada_em) throw new ErroDeRegra("conflito", "Este caixa já foi fechado.");
  if (s.operador_id === quem.usuarioId) throw new ErroDeRegra("sem_permissao", "O operador não faz a contagem surpresa do próprio caixa.");
  return s;
}

/** O gerente abre a contagem: o servidor grava a hora (o esperado será o deste instante) e devolve o número. */
export async function iniciarContagemSurpresa(db: Banco, ator: Ator | null, dados: unknown): Promise<{ inicioId: number }> {
  const quem = await daUnidade(db, ator, "caixa.conferir");
  const p = z.object({ sessaoId: z.number().int().positive().max(MAIOR_ID) }).strict().safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Caixa inválido.");
  return db.transaction().execute(async (trx) => {
    await caixaDaSurpresa(trx, quem, p.data.sessaoId);
    const r = await sql<{ id: number }>`INSERT INTO caixa_contagem_surpresa_inicio (sessao_id, por) VALUES (${p.data.sessaoId}, ${quem.usuarioId}) RETURNING id`.execute(trx);
    return { inicioId: r.rows[0]!.id };
  });
}

const esquemaSurpresa = z
  .object({
    inicioId: z.number({ error: "Contagem inválida." }).int().positive().max(MAIOR_ID),
    contado: z
      .record(z.string(), z.number({ error: "Quantidade inválida." }).int("Quantidade inválida.").min(0, "Quantidade inválida.").max(MAX_POR_CEDULA, "Quantidade grande demais."))
      .refine((c) => Object.keys(c).every((k) => (DINHEIRO as readonly number[]).some((v) => String(v) === k)), "Use só cédulas e moedas do real."),
  })
  .strict();

/**
 * Conferência surpresa (RC-13, sugestão 5): o gerente conta a gaveta de um caixa aberto. O sistema compara com
 * o esperado do instante em que a contagem foi aberta (gravado pelo servidor), com a sessão travada, e mostra a
 * diferença só ao gerente. Acima da tolerância, alerta. O operador não faz a do próprio caixa. Gravar de novo
 * a mesma contagem (mesmo início) devolve a mesma, sem gravar nem alertar outra vez.
 */
export async function contagemSurpresa(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaSurpresa> {
  const quem = await daUnidade(db, ator, "caixa.conferir");
  const p = esquemaSurpresa.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const d = p.data;
  const detalhe = Object.fromEntries(Object.entries(d.contado).filter(([, q]) => q > 0));
  const contado = somarContagem(detalhe);
  if (contado > 100_000_000) throw new ErroDeRegra("dados_invalidos", "Valor contado grande demais.");
  return db.transaction().execute(async (trx) => {
    const ini = (
      await sql<{ sessao_id: number; por: number; em: string; vencido: boolean }>`
        SELECT sessao_id, por, em::text AS em, em < clock_timestamp() - make_interval(mins => ${MINUTOS_DA_SURPRESA}) AS vencido
        FROM caixa_contagem_surpresa_inicio WHERE id = ${d.inicioId}`.execute(trx)
    ).rows[0];
    if (!ini || ini.por !== quem.usuarioId) throw new ErroDeRegra("nao_encontrado", "Contagem não encontrada. Abra a contagem de novo.");
    const s = await caixaDaSurpresa(trx, quem, ini.sessao_id);
    // Depois da trava: a mesma contagem enviada duas vezes devolve a gravada.
    const ja = (
      await sql<{ contado: number; esperado: number; diferenca: number }>`
        SELECT contado_centavos AS contado, esperado_centavos AS esperado, diferenca_centavos AS diferenca FROM caixa_contagem_surpresa WHERE inicio_id = ${d.inicioId}`.execute(trx)
    ).rows[0];
    const t = (await configDaUnidade(trx, quem.unidadeId)).toleranciaCentavos;
    if (ja) return { sessaoId: ini.sessao_id, contadoCentavos: ja.contado, esperadoCentavos: ja.esperado, diferencaCentavos: ja.diferenca, toleranciaCentavos: t };
    if (ini.vencido) throw new ErroDeRegra("dados_invalidos", `A contagem ficou aberta mais de ${MINUTOS_DA_SURPRESA} minutos. Feche e comece de novo.`);
    // O esperado do instante em que a contagem foi aberta: o que o caixa recebeu ou devolveu depois não entra.
    const esperado = await dinheiroEsperado(trx, ini.sessao_id, ini.em);
    const diferenca = contado - esperado;
    await sql`INSERT INTO caixa_contagem_surpresa (sessao_id, contado_centavos, contado_detalhe, esperado_centavos, diferenca_centavos, inicio_id, inicio, por)
      VALUES (${ini.sessao_id}, ${contado}, ${JSON.stringify(detalhe)}::jsonb, ${esperado}, ${diferenca}, ${d.inicioId}, ${ini.em}::timestamptz, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, { usuarioId: quem.usuarioId, acao: "caixa.conferir", resultado: "permitido", alvoTipo: "caixa_sessao", alvoId: ini.sessao_id, detalhes: { operacao: "contagem_surpresa", contadoCentavos: contado, esperadoCentavos: esperado, inicioId: d.inicioId }, ip: quem.ip });
    if (Math.abs(diferenca) > t) {
      // Decisão 0069: o valor vai só aos sócios (veem tudo); a gerência e o administrador, que recontam os envelopes deste
      // caixa, recebem sem o valor (a diferença da contagem, com o que foi contado, diria o esperado).
      const base = `Contagem surpresa no ${s.terminal} (${s.operador}) por ${quem.nome}: ${diferenca > 0 ? "sobra" : "falta"}`;
      const alerta = { unidadeId: quem.unidadeId, tipo: "caixa.surpresa", prioridade: "urgente" as const, dados: { sessaoId: ini.sessao_id } };
      await criarAlerta(trx, { ...alerta, paraCargos: paraQuemVeTudo, texto: `${base} de ${reais(Math.abs(diferenca))}.` });
      await criarAlerta(trx, { ...alerta, paraCargos: paraQuemNaoVeTudo, texto: `${base} acima da tolerância. O valor aparece no relatório do fechamento.` });
    }
    return { sessaoId: ini.sessao_id, contadoCentavos: contado, esperadoCentavos: esperado, diferencaCentavos: diferenca, toleranciaCentavos: t };
  });
}

// ---------------------------------------------------------------- resumo do dia (E18 parte 4)

/**
 * Os números do caixa de um dia na loja (dia no fuso da loja; hoje todas no de São Paulo). Sem permissão: uso
 * interno (worker). "Recebido" é o que entrou de verdade: pagamentos não estornados (sem a venda na conta do
 * funcionário, que é fiado) mais as quitações da conta do funcionário não estornadas.
 */
export async function montarResumoDoDia(db: Banco, unidadeId: number, dia: string, opcoes: { esconder?: boolean } = {}): Promise<ResumoDoDia> {
  // Intervalo do dia: da meia-noite à meia-noite seguinte, no fuso da loja.
  const ini = sql`(${dia}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'`;
  const fim = sql`(${dia}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'`;
  const noDia = (coluna: ReturnType<typeof sql>) => sql`${coluna} >= ${ini} AND ${coluna} < ${fim}`;
  // Não há índice por data nos pagamentos: lê só os dos caixas que estiveram abertos no dia (índice por caixa), e não os da
  // história toda. Só se recebe, estorna e quita com o caixa aberto (o banco recusa); a folga de um dia cobre uma linha gravada
  // rente à abertura ou ao fechamento. Quem decide o que é do dia continua sendo `noDia`. Em lista (ARRAY), o banco usa o
  // índice também num dia antigo; com JOIN, ele superestimava os caixas e lia a tabela inteira.
  const nosCaixasDoDia = (sessao: ReturnType<typeof sql>) => sql`${sessao} = ANY (ARRAY(SELECT s.id FROM caixa_sessao s WHERE s.unidade_id = ${unidadeId}
    AND s.aberta_em < ${fim} + interval '1 day' AND (s.fechada_em IS NULL OR s.fechada_em >= ${ini} - interval '1 day')))`;
  const recebido = (
    await sql<{ forma: FormaDePagamento; quantidade: string; centavos: string }>`
      SELECT forma, count(*)::text AS quantidade, sum(valor)::text AS centavos FROM (
        SELECT p.forma, p.valor_centavos AS valor FROM pedido_pagamento p
        WHERE ${nosCaixasDoDia(sql`p.sessao_id`)} AND ${noDia(sql`p.em`)} AND p.forma NOT IN ('conta_funcionario', 'fatura_empresa')
          AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)
        UNION ALL
        SELECT q.forma, q.valor_centavos FROM funcionario_conta_quitacao q
        WHERE ${nosCaixasDoDia(sql`q.sessao_id`)} AND ${noDia(sql`q.em`)}
          AND NOT EXISTS (SELECT 1 FROM funcionario_quitacao_estorno e WHERE e.quitacao_id = q.id)
      ) x GROUP BY forma ORDER BY forma`.execute(db)
  ).rows.map((x) => ({ forma: x.forma, bandeira: null, quantidade: Number(x.quantidade), centavos: Number(x.centavos) }));
  const n = (
    await sql<{ fiado: string; estornos: string; estornado: string; descontos: string; fechamentos: string; diferenca: string; cego: boolean; para_conferir: string; envelopes: string }>`
      SELECT
        (SELECT coalesce(sum(p.valor_centavos), 0) FROM pedido_pagamento p
          WHERE ${nosCaixasDoDia(sql`p.sessao_id`)} AND ${noDia(sql`p.em`)} AND p.forma = 'conta_funcionario'
            AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id))::text AS fiado,
        ((SELECT count(*) FROM pedido_pagamento_estorno e WHERE ${nosCaixasDoDia(sql`e.sessao_id`)} AND ${noDia(sql`e.em`)})
          + (SELECT count(*) FROM funcionario_quitacao_estorno e WHERE ${nosCaixasDoDia(sql`e.sessao_id`)} AND ${noDia(sql`e.em`)}))::text AS estornos,
        ((SELECT coalesce(sum(p.valor_centavos), 0) FROM pedido_pagamento_estorno e
          JOIN pedido_pagamento p ON p.id = e.pagamento_id WHERE ${nosCaixasDoDia(sql`e.sessao_id`)} AND ${noDia(sql`e.em`)})
          + (SELECT coalesce(sum(q.valor_centavos), 0) FROM funcionario_quitacao_estorno e
          JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id WHERE ${nosCaixasDoDia(sql`e.sessao_id`)} AND ${noDia(sql`e.em`)}))::text AS estornado,
        (SELECT count(*) FROM pedido_desconto d JOIN pedido p ON p.id = d.pedido_id
          WHERE p.unidade_id = ${unidadeId} AND d.tipo IN ('porcento', 'valor', 'cortesia', 'funcionario', 'convenio') AND ${noDia(sql`d.em`)})::text AS descontos,
        (SELECT count(*) FROM caixa_sessao s WHERE s.unidade_id = ${unidadeId} AND ${noDia(sql`s.fechada_em`)})::text AS fechamentos,
        (SELECT coalesce(sum(a.diferenca_centavos), 0) FROM caixa_apuracao a JOIN caixa_sessao s ON s.id = a.sessao_id
          WHERE s.unidade_id = ${unidadeId} AND ${noDia(sql`s.fechada_em`)})::text AS diferenca,
        -- Decisão 0069 (H8): algum caixa que esteve aberto em algum momento do dia (também o aberto por mais de um dia) cego.
        EXISTS (SELECT 1 FROM caixa_sessao s WHERE s.unidade_id = ${unidadeId}
          AND s.aberta_em < ${fim} AND (s.fechada_em IS NULL OR s.fechada_em >= ${ini}) AND ${caixaCego(sql`s.id`)}) AS cego,
        -- Para quem não é sócio, a conferência guardada de um sócio (H12, sem o evento do financeiro) não conta.
        (SELECT count(*) FROM caixa_apuracao a JOIN caixa_sessao s ON s.id = a.sessao_id
          WHERE s.unidade_id = ${unidadeId} AND NOT EXISTS (SELECT 1 FROM caixa_conferencia c WHERE c.sessao_id = a.sessao_id
            ${opcoes.esconder ? sql`AND EXISTS (SELECT 1 FROM outbox_evento e WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao' AND e.agregado_id = a.sessao_id::text)` : sql``}))::text AS para_conferir,
        (SELECT count(*) FROM caixa_envelope en WHERE en.unidade_id = ${unidadeId}
          AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id))::text AS envelopes`.execute(db)
  ).rows[0]!;
  // Decisão 0069 (H8): para quem não é sócio, com algum caixa do dia esperando a recontagem, o dinheiro em espécie, o total
  // recebido (o total menos Pix e cartão é o dinheiro), o estornado e a diferença somada ficam escondidos.
  const esconde = !!opcoes.esconder && n.cego;
  return {
    dia,
    recebido: recebido.map((x) => (esconde && x.forma === "dinheiro" ? { ...x, centavos: null } : x)),
    recebidoCentavos: esconde ? null : recebido.reduce((t, x) => t + (x.centavos ?? 0), 0),
    naContaDoFuncionarioCentavos: Number(n.fiado),
    estornos: Number(n.estornos),
    estornadoCentavos: esconde ? null : Number(n.estornado),
    descontos: Number(n.descontos),
    fechamentos: Number(n.fechamentos),
    diferencaCentavos: esconde ? null : Number(n.diferenca),
    paraConferir: Number(n.para_conferir),
    envelopesParaRecontar: Number(n.envelopes),
  };
}

const diaNaLoja = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const hojeNaLoja = () => diaNaLoja(new Date());

/** Resumo do dia na tela dos fechamentos (gerente para cima e financeiro). */
export async function resumoDoDia(db: Banco, ator: Ator | null, dados: unknown): Promise<ResumoDoDia> {
  const quem = await daUnidade(db, ator, "caixa.fechamentos_ver");
  const p = z
    .object({
      dia: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .refine((v) => diaQueExiste(v))
        .optional(),
    })
    .strict()
    .safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Dia inválido.");
  const leitor = await leitorDoCaixa(db, quem.usuarioId, quem.unidadeId);
  return montarResumoDoDia(db, quem.unidadeId, p.data.dia ?? hojeNaLoja(), { esconder: !leitor.socio });
}

const DEPOIS_DA_RECONTAGEM = "depois da recontagem dos envelopes";
const valorOu = (c: number | null) => (c === null ? DEPOIS_DA_RECONTAGEM : reais(c));
function textoDoResumo(r: ResumoDoDia, hoje: boolean): string {
  const formas = r.recebido.map((x) => `${NOME_DA_FORMA[x.forma]} ${valorOu(x.centavos)}`).join(", ") || "nada recebido";
  const quando = hoje ? "hoje" : `${r.dia.slice(8)}/${r.dia.slice(5, 7)}`;
  return `Resumo do caixa de ${quando}: recebido ${valorOu(r.recebidoCentavos)} (${formas}); na conta do funcionário ${reais(r.naContaDoFuncionarioCentavos)}; ${r.descontos} desconto(s); ${r.estornos} estorno(s); ${r.fechamentos} fechamento(s), diferença somada ${valorOu(r.diferencaCentavos)}; ${r.paraConferir} para conferir; ${r.envelopesParaRecontar} envelope(s) para recontar.`;
}

/**
 * O dia do resumo que o worker deve agora: o da última 23h40 (o horário da tarefa). Às 23h40 é o próprio dia; se o worker
 * estava fora e a tarefa só rodou depois da meia-noite, é o dia anterior, e não o que acabou de começar. Os 5 minutos de
 * folga cobrem o relógio deste processo um pouco atrás do relógio do banco, que dispara a tarefa.
 */
export const diaDoResumoDevido = (agora = new Date()): string => diaNaLoja(new Date(agora.getTime() - (23 * 60 + 35) * 60_000));

/**
 * Worker, no fim do dia: o resumo vai como alerta informativo à gerência (sócio gerente e gerente), ao sócio investidor e ao
 * administrador (uma vez por dia e loja). `dia`: o do resumo (padrão: hoje); entra a loja com algum caixa aberto nele.
 */
export async function enviarResumosDoDia(db: Banco, dia: string = hojeNaLoja()): Promise<number> {
  const hoje = dia === hojeNaLoja();
  const unidades = (
    await sql<{ unidade_id: number }>`SELECT DISTINCT unidade_id FROM caixa_sessao WHERE aberta_em < (${dia}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'
      AND (fechada_em IS NULL OR fechada_em >= (${dia}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo')`.execute(db)
  ).rows;
  let enviados = 0;
  for (const { unidade_id } of unidades) {
    // Decisão 0069: os sócios recebem tudo; a gerência e o administrador, sem o dinheiro em espécie enquanto algum caixa
    // do dia espera a recontagem dos envelopes (H8).
    const completo = textoDoResumo(await montarResumoDoDia(db, unidade_id, dia), hoje);
    const semEspecie = textoDoResumo(await montarResumoDoDia(db, unidade_id, dia, { esconder: true }), hoje);
    const ok = await db.transaction().execute(async (trx) => {
      const v = await sql`INSERT INTO caixa_vigia_alerta (tipo, chave) VALUES ('resumo_do_dia', ${`${unidade_id}:${dia}`}) ON CONFLICT DO NOTHING RETURNING tipo`.execute(trx);
      if (!v.rows.length) return false;
      const alerta = { unidadeId: unidade_id, tipo: "caixa.resumo_do_dia", prioridade: "informativo" as const, dados: { dia } };
      if (completo === semEspecie) await criarAlerta(trx, { ...alerta, paraCargos: PARA_A_GERENCIA, texto: completo });
      else {
        await criarAlerta(trx, { ...alerta, paraCargos: paraQuemVeTudo, texto: completo });
        await criarAlerta(trx, { ...alerta, paraCargos: paraQuemNaoVeTudo, texto: semEspecie });
      }
      return true;
    });
    if (ok) enviados++;
  }
  return enviados;
}
