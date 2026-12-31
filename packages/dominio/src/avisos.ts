/**
 * Central de avisos (RC-18, decisão 0013).
 *
 * Quem recebe: a pessoa com o cargo ATIVO certo, na unidade certa e no turno (Turno 1
 * 08h-15h30, Turno 2 15h30-23h30; tabela `turno`). A entrega é feita quando a pessoa abre o
 * aplicativo (e a cada consulta da caixa de avisos):
 * - aviso operacional: só enquanto vale, até o fim do turno em que nasceu;
 * - comunicado da gerência: para quem tem o cargo, até confirmar a leitura (ou só neste
 *   turno, se quem mandou escolheu assim).
 * Cada pessoa tem a própria situação: novo, visto, resolvido. Nada é apagado.
 */
import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { auditar } from "./auditoria";
import { CONTAGEM_ABERTA } from "./contagem-aberta";
import { auditarSemQuem } from "./entrada-limite";
import { CIENCIA_MAXIMO, CIENCIA_MINIMO, comoSaiDoAviso, destinoDoAviso, MINUTOS_PARA_DESFAZER } from "./central-de-alertas-comum";
import { caixasCegos, leitorDoCaixa } from "./caixa-cego";
import { ALERTAS_COM_A_DIFERENCA, semValorDaDiferenca, semValorDaSangria, semValorDoEstornoAReceber } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import { CARGOS, NOME_DO_CARGO, pode, type Cargo } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { atenderChamadoNaTrx, CHAMADO_DO_TOTEM_VENCIDO, TIPO_DO_CHAMADO_DO_TOTEM } from "./totem-chamado";

type Executor = Banco; // uma transação também serve

export const PRIORIDADES = ["urgente", "normal", "informativo"] as const;
export type Prioridade = (typeof PRIORIDADES)[number];
export type SituacaoDoAviso = "novo" | "visto" | "resolvido";

export const TEXTO_MAX = 500;

/** Aviso operacional (nasce de um fato do sistema). Vale até o fim do turno em andamento. */
export async function criarAviso(
  db: Executor,
  a: {
    unidadeId: number;
    paraCargos: readonly Cargo[];
    tipo: string;
    texto: string;
    prioridade?: Prioridade;
    paraUsuarioId?: number;
    dados?: Record<string, unknown>;
  },
): Promise<string> {
  if (a.paraCargos.length === 0) throw new Error("Aviso sem cargo de destino.");
  const r = await db
    .insertInto("aviso")
    .values({
      unidade_id: a.unidadeId,
      para_cargos: sql<string[]>`${sql.val([...a.paraCargos])}::text[]`,
      tipo: a.tipo,
      texto: a.texto.slice(0, TEXTO_MAX),
      prioridade: a.prioridade ?? "normal",
      natureza: "operacional",
      para_usuario_id: a.paraUsuarioId ?? null,
      expira_em: sql<Date>`fim_do_aviso(${a.unidadeId}, now())`,
      dados: JSON.stringify(a.dados ?? {}),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return r.id;
}

/** Por quanto tempo um alerta fica na caixa de quem ainda não o recebeu. */
const DIAS_DO_ALERTA = 7;

/**
 * Alerta para quem cuida da loja (E18, decisão 0039): chega a quem tem um dos cargos na unidade quando
 * abre o aplicativo, mesmo fora do turno (o gerente e o dono nem sempre estão na loja), por até 7 dias.
 */
export async function criarAlerta(
  db: Executor,
  a: {
    unidadeId: number;
    paraCargos: readonly Cargo[];
    tipo: string;
    texto: string;
    prioridade?: Prioridade;
    dados?: Record<string, unknown>;
    validadeMinutos?: number;
    /** Até quando vale, num instante certo (ex.: o fim do dia da loja; tem prioridade sobre `validadeMinutos`). */
    expiraEm?: string;
    /** Só para esta pessoa (alertas da operação, E22: um por pessoa, mesmo para quem vê várias unidades). */
    paraUsuarioId?: number;
  },
): Promise<string> {
  if (a.paraCargos.length === 0) throw new Error("Alerta sem cargo de destino.");
  const r = await db
    .insertInto("aviso")
    .values({
      unidade_id: a.unidadeId,
      para_cargos: sql<string[]>`${sql.val([...a.paraCargos])}::text[]`,
      tipo: a.tipo,
      texto: a.texto.slice(0, TEXTO_MAX),
      prioridade: a.prioridade ?? "urgente",
      natureza: "alerta",
      para_usuario_id: a.paraUsuarioId ?? null,
      expira_em: a.expiraEm
        ? sql<Date>`${a.expiraEm}::timestamptz`
        : a.validadeMinutos
          ? sql<Date>`now() + make_interval(mins => ${a.validadeMinutos})`
          : sql<Date>`now() + make_interval(days => ${DIAS_DO_ALERTA})`,
      dados: JSON.stringify(a.dados ?? {}),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return r.id;
}

function exigirEntrada(ator: Ator | null): asserts ator is Ator {
  if (!ator) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  if (ator.segundoFator === "pendente") throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
}

async function recusarSemEntrada(db: Banco, ator: Ator | null, acao: string) {
  if (ator && ator.segundoFator !== "pendente") return;
  if (!ator) {
    // Sem sessão: até 20 recusas por ação a cada 10 minutos (Portão 3; a auditoria não cresce sem fim com pedidos de fora).
    await auditarSemQuem(db, { usuarioId: null, acao, resultado: "recusado", detalhes: { motivo: "sem_sessao" }, ip: null });
    exigirEntrada(ator);
  }
  await auditar(db, {
    usuarioId: ator?.usuarioId ?? null,
    acao,
    resultado: "recusado",
    detalhes: { motivo: ator ? "segundo_fator_pendente" : "sem_sessao" },
    ip: ator?.ip ?? null,
  });
  exigirEntrada(ator);
}

/**
 * Qualquer pessoa que entrou (com o segundo fator, se o cargo pede). Sem isso: recusa na auditoria e erro.
 * Para as telas de todos os cargos (central de alertas, busca geral).
 */
export async function exigirQuemEntrou(db: Banco, ator: Ator | null, acao: string): Promise<Ator> {
  await recusarSemEntrada(db, ator, acao);
  exigirEntrada(ator);
  return ator;
}

/**
 * Entrega à pessoa os avisos que valem para ela AGORA. Pode rodar muitas vezes ao mesmo
 * tempo: cada pessoa recebe cada aviso uma vez só.
 *
 * Turnos da equipe (tabela `turno`; Turno 1 08h-15h30, Turno 2 15h30-23h30). A pessoa está
 * no turno enquanto dura o turno em que ela entrou (ou o turno em que tocou "Continuo no turno";
 * veja turnos.ts). Fora disso não recebe aviso operacional nem comunicado "só
 * neste turno". Comunicado "até confirmar" chega a quem já tinha o cargo quando ele foi enviado.
 */
/**
 * Alertas da conta do funcionário (`funcionario.conta_acima`, `funcionario.conta_limite`): dado do financeiro (decisão
 * 0044). Quem não tem `funcionarios.consumo` não recebe nem vê, mesmo um alerta antigo que tenha ido ao cargo dele.
 */
export const TIPOS_DA_CONTA_DO_FUNCIONARIO = "funcionario.conta%";
/**
 * O texto do alerta `caixa.autorizacao` para quem não tem `financeiro.ver`: o estorno na conta do funcionário e na fatura da
 * empresa sem o valor (decisões 0044, item 10, e 0047, item 7). O alerta novo leva o texto pronto (`dados.textoSemValor`);
 * o gravado antes desta regra perde o valor pelo próprio texto. `contador`: o fim que a caixa de avisos põe no texto.
 */
export function textoDoAlertaSemOFinanceiro(texto: string, textoSemValor: unknown, contador = ""): string {
  return typeof textoSemValor === "string" ? textoSemValor + contador : semValorDoEstornoAReceber(texto);
}
/** O texto antigo do pedido de autorização do estorno de quitação, que trazia o nome ("Estorno da quitação de Fulana (Pix R$ ...)"). */
export const TEXTO_ANTIGO_DA_QUITACAO = "%Estorno da quitação de %";

export async function entregarAvisos(db: Banco, ator: Ator & { cargoAtivo: string; unidadeId: number }) {
  if (!ator.sessaoId) return; // estação da cozinha: avisos na tela de produção (E14)
  await sql`
    WITH turno AS (
      SELECT pessoa_no_turno(${ator.unidadeId}, s.criada_em, s.turno_ate, now()) AS dentro
      FROM sessao s WHERE s.id = ${ator.sessaoId}
    )
    INSERT INTO aviso_destino (aviso_id, usuario_id, cargo)
    SELECT a.id, ${ator.usuarioId}, ${ator.cargoAtivo}
    FROM aviso a, turno t
    WHERE a.unidade_id = ${ator.unidadeId}
      AND ${ator.cargoAtivo} = ANY (a.para_cargos)
      AND (${pode(ator.cargoAtivo, "funcionarios.consumo")} OR (a.tipo NOT LIKE ${TIPOS_DA_CONTA_DO_FUNCIONARIO} AND a.texto NOT LIKE ${TEXTO_ANTIGO_DA_QUITACAO}))
      AND (a.para_usuario_id IS NULL OR a.para_usuario_id = ${ator.usuarioId})
      AND (
        -- Do turno (operacional ou comunicado "só hoje"): ainda vale e a pessoa está no turno.
        (a.natureza <> 'alerta' AND a.expira_em IS NOT NULL AND a.expira_em > now() AND t.dentro)
        -- Alerta para quem cuida da loja: no turno ou não, enquanto vale.
        OR (a.natureza = 'alerta' AND a.expira_em > now())
        -- Comunicado "até confirmar": quem já tinha o cargo quando ele foi enviado.
        OR (a.natureza = 'comunicado' AND a.expira_em IS NULL AND EXISTS (
              SELECT 1 FROM usuario_perfil up
              WHERE up.usuario_id = ${ator.usuarioId} AND up.perfil_codigo = ${ator.cargoAtivo}
                AND up.unidade_id = a.unidade_id AND up.removido_em IS NULL AND up.criado_em <= a.criado_em))
      )
      AND NOT EXISTS (SELECT 1 FROM aviso_destino d WHERE d.aviso_id = a.id AND d.usuario_id = ${ator.usuarioId})
    ON CONFLICT (aviso_id, usuario_id) DO NOTHING`.execute(db);
}

export type AvisoDaCaixa = {
  id: string;
  criadoEm: Date;
  tipo: string;
  texto: string;
  prioridade: Prioridade;
  natureza: "operacional" | "comunicado" | "alerta";
  autorNome: string | null;
  /** O contador das vezes agrupadas, já no fim de `texto` ('' se não há): o painel Hoje encurta o texto e mantém o contador. */
  contador: string;
  situacao: SituacaoDoAviso;
  vistoEm: Date | null;
  resolvidoEm: Date | null;
};

/**
 * Caixa de avisos da pessoa, para o cargo ativo dela (o histórico fica). Fora do turno
 * (sem sessão) não há caixa. Sem cargo ativo: vazia.
 */
/** Caixa de avisos. `antesDe`: id do último aviso da página anterior (para ver mais). */
export async function caixaDeAvisos(db: Banco, ator: Ator | null, filtro: { antesDe?: unknown } = {}): Promise<AvisoDaCaixa[]> {
  await recusarSemEntrada(db, ator, "avisos.ver");
  exigirEntrada(ator);
  if (!ator.cargoAtivo || !ator.unidadeId) return [];
  const pagina = z.object({ antesDe: z.coerce.number().int().positive().optional() }).safeParse(filtro);
  if (!pagina.success) throw new ErroDeRegra("dados_invalidos", "Página inválida.");
  const antesDe = pagina.data.antesDe;
  const quem = { ...ator, cargoAtivo: ator.cargoAtivo, unidadeId: ator.unidadeId };
  if (antesDe === undefined) await entregarAvisos(db, quem);
  const linhas = await db
    .selectFrom("aviso_destino as d")
    .innerJoin("aviso as a", "a.id", "d.aviso_id")
    .leftJoin("usuario as autor", "autor.id", "a.autor_id")
    .select([
      "a.id",
      "a.criado_em as criadoEm",
      "a.tipo",
      TEXTO_DO_AVISO.as("texto"),
      CONTADOR_DO_AVISO.as("contador"),
      "a.prioridade",
      "a.natureza",
      "autor.nome as autorNome",
      "d.visto_em as vistoEm",
      sql<Date | null>`coalesce(${RESOLVIDO_EM}, ${RESOLVIDO_PELO_SISTEMA_EM})`.as("resolvidoEm"),
      sql<string | null>`a.dados->>'area'`.as("area"),
      sql<string | null>`a.dados->>'sessaoId'`.as("sessaoDoAviso"),
      sql<string | null>`a.dados->>'textoSemValor'`.as("textoSemValor"),
    ])
    .where("d.usuario_id", "=", ator.usuarioId)
    .where("a.unidade_id", "=", quem.unidadeId)
    .where((eb) => eb(eb.val(quem.cargoAtivo), "=", eb.fn.any("a.para_cargos")))
    // A conta do funcionário é dado do financeiro (decisão 0044): um alerta antigo que tenha ido ao gerente não aparece.
    .$if(!pode(quem.cargoAtivo, "funcionarios.consumo"), (q) => q.where("a.tipo", "not like", TIPOS_DA_CONTA_DO_FUNCIONARIO).where("a.texto", "not like", TEXTO_ANTIGO_DA_QUITACAO))
    .$if(antesDe !== undefined, (q) => q.where("a.id", "<", String(antesDe)))
    // Contagem cega: aviso do estoque sobre um item em contagem aberta naquela área (validade,
    // reposição, "usando o guardado") some da caixa de quem conta; volta quando a contagem fechar.
    .$if(!pode(quem.cargoAtivo, "estoque.desfazer"), (q) =>
      q.where(
        sql<boolean>`NOT EXISTS (
          SELECT 1 FROM estoque_contagem c JOIN estoque_contagem_item ci ON ci.contagem_id = c.id
          WHERE ci.item_id::text = a.dados->>'itemId' AND c.area = a.dados->>'area'
            AND ${CONTAGEM_ABERTA})`,
      ),
    )
    .orderBy("a.id", "desc")
    .limit(50)
    .execute();
  // A mesma regra da central de alertas (decisão 0042, parte 3): só o aviso cuja tela de destino o cargo
  // abre. Assim o número do sino, o bipe e o "Precisa de você" batem com a central.
  // Decisão 0069: alerta com a diferença de um caixa que ainda espera a recontagem sai sem o valor para quem não é sócio.
  const comDiferenca = linhas.filter((l) => ALERTAS_COM_A_DIFERENCA.includes(l.tipo)).map((l) => Number(l.sessaoDoAviso));
  const cegos = comDiferenca.length && !(await leitorDoCaixa(db, ator.usuarioId, quem.unidadeId)).socio ? await caixasCegos(db, comDiferenca) : new Set<number>();
  const veFinanceiro = pode(quem.cargoAtivo, "financeiro.ver");
  return linhas
    .filter((l) => destinoDoAviso(quem.cargoAtivo, l.tipo, l.natureza, { area: l.area ?? undefined }).visivel)
    .map(({ area: _area, sessaoDoAviso, textoSemValor, ...l }) => ({
      ...l,
      // Pedido de autorização antigo com o valor da sangria no texto (decisão 0069): sai sem o valor. O estorno na conta do
      // funcionário e na fatura da empresa, sem o valor para quem não tem o financeiro (decisões 0044 e 0047).
      texto:
        l.tipo === "caixa.autorizacao"
          ? semValorDaSangria(veFinanceiro ? l.texto : textoDoAlertaSemOFinanceiro(l.texto, textoSemValor, l.contador))
          : ALERTAS_COM_A_DIFERENCA.includes(l.tipo) && cegos.has(Number(sessaoDoAviso))
            ? semValorDaDiferenca(l.texto)
            : l.texto,
      situacao: l.resolvidoEm ? "resolvido" : l.vistoEm ? "visto" : "novo",
    }));
}

/**
 * Quando a pessoa resolveu o aviso, hoje (ou nulo): a última linha dela em aviso_resolucao ("Resolver" ou
 * "Desfazer" da central de alertas, migração 0057); sem linha, a data de aviso_destino (resolvido antes da
 * central). Usa o apelido `d` para aviso_destino.
 */
export const RESOLVIDO_EM = sql`(CASE
  WHEN EXISTS (SELECT 1 FROM aviso_resolucao r WHERE r.aviso_id = d.aviso_id AND r.usuario_id = d.usuario_id)
  THEN (SELECT CASE WHEN r.resolvido THEN r.em END FROM aviso_resolucao r
        WHERE r.aviso_id = d.aviso_id AND r.usuario_id = d.usuario_id ORDER BY r.id DESC LIMIT 1)
  ELSE d.resolvido_em END)`;

/**
 * Alerta que o próprio sistema resolveu (revisão do PR 440, B3): o "Totem sem sinal" (o alerta e os lembretes) cujo episódio
 * acabou, porque o totem voltou ou foi revogado. Devolve quando o episódio acabou (ou nulo). Também o "Chamar atendente" do
 * totem (migração 0163) encerrado: atendido por alguém da equipe ou fechado como "sem resposta" pelo chamado seguinte. O fato fica no episódio
 * (totem_sem_sinal, gravado uma vez pela vigia; nada se apaga, RC-17); o autor é o sistema. Usa o apelido `a` para aviso.
 */
export const RESOLVIDO_PELO_SISTEMA_EM = sql<Date | null>`(CASE WHEN a.tipo = 'totem.sem_sinal'
  THEN (SELECT e.fim_em FROM totem_sem_sinal e WHERE e.id::text = a.dados->>'episodio')
  -- O Pix do totem pago e ainda sem confirmação (decisão 0066, H273): resolvido quando a cobrança fica paga ou vai para devolver,
  -- na hora em que ela foi encerrada. Cancelar ou vencer NÃO resolve: o dinheiro pode estar pago e sem confirmação.
  -- O aviso ao SALÃO também se resolve quando a cobrança é encerrada sem confirmação (o prazo do pago visto acabou, ou o cancelar
  -- do totem com o pago visto; revisão do PR 744): o cliente já viu "Não conseguimos confirmar". O da gerência continua aberto.
  WHEN a.tipo = 'totem.pago_sem_confirmacao'
  THEN (SELECT coalesce(lp.encerrado_em, a.criado_em) FROM loja_pagamento lp
        WHERE lp.id = (a.dados->>'lojaPagamentoId')::int
          AND (lp.estado IN ('pago', 'estorno_pendente', 'estornado') OR (lp.estado = 'falhou' AND lp.motivo = 'sem_confirmacao')))
  -- O aviso à gerência da mesma cobrança (revisão do PR 719, N3): só quando fica paga ou vai para devolver.
  WHEN a.tipo = 'totem.pago_sem_confirmacao_gerencia'
  THEN (SELECT coalesce(lp.encerrado_em, a.criado_em) FROM loja_pagamento lp
        WHERE lp.id = (a.dados->>'lojaPagamentoId')::int AND lp.estado IN ('pago', 'estorno_pendente', 'estornado'))
  WHEN a.tipo = 'totem.chamado'
  THEN (SELECT c.fim_em FROM totem_chamado c WHERE c.id = (a.dados->>'chamado')::bigint AND c.unidade_id = a.unidade_id)
  -- O chamado da mesa e os reforços dele (migração 0199): respondido por qualquer aviso da cadeia ("Li e entendi" de alguém) ou
  -- pelo "Atendi" na comanda, o cartão sai para todos que o receberam.
  WHEN a.tipo IN ('mesa.chamado', 'mesa.chamado_reforco') THEN mesa_chamado_respondido_em(a.id)
  -- O vencimento da conta a pagar (migração 0205; revisão do PR 765, L1): a parcela avisada recebeu pagamento (inteiro ou em
  -- parte: o aviso do dia seguinte vem com o valor novo), a conta foi cancelada ou mudada (versão nova).
  -- E a conta paga pelo sócio (aporte em vigor; migração 0220, D58): não parece devida.
  WHEN a.tipo IN ('fin.conta_pagar.atrasada', 'fin.conta_pagar.vence_hoje', 'fin.conta_pagar.vence_amanha')
  THEN least(fin_conta_pagar_aviso_resolvido_em(a.id), fin_conta_pagar_aviso_pelo_socio_em(a.id))
  -- O resumo do dia das contas a pagar (migração 0230): no fim do dia da loja, ou quando não resta nenhuma atrasada nem vencendo hoje.
  WHEN a.tipo = 'fin.conta_pagar.resumo' THEN fin_conta_pagar_resumo_resolvido_em(a.id)
  -- A compra com valor incompleto (migração 0212; 2ª rodada da revisão do PR 768, L6): o custo ficou completo ou a conta foi cancelada.
  WHEN a.tipo = 'fin.conta_pagar.compra_incompleta' THEN fin_compra_incompleta_resolvida_em(a.id)
  -- O mês que o "repetir" da despesa fixa não gerou (migração 0214, E30 PR 7): a conta daquele mês nasceu (à mão ou pelo worker).
  WHEN a.tipo = 'fin.despesa_fixa.falhou' THEN fin_despesa_fixa_falha_resolvida_em(a.id)
  -- A compra que demora a virar conta (migração 0214; revisão do PR 771, B1): a conta nasceu (ou a entrada foi desfeita).
  WHEN a.tipo = 'fin.conta_pagar.compra_demorando' THEN fin_compra_demora_resolvida_em(a.id)
  -- O fornecedor sem prazo de pagamento (migração 0231): o financeiro mudou a conta à mão ou a cancelou.
  WHEN a.tipo = 'fin.conta_pagar.compra_sem_prazo' THEN fin_compra_sem_prazo_resolvido_em(a.id)
  -- A compra sem valor (migração 0231): a conta nasceu (o custo foi informado), a entrada foi desfeita ou veio o aviso das 3 falhas.
  WHEN a.tipo = 'fin.conta_pagar.compra_sem_valor' THEN fin_compra_sem_valor_resolvido_em(a.id)
  -- A prestação do motoboy que demora a virar conta (migração 0219, E30 PR 8): a conta nasceu, ou veio o aviso das 3 falhas.
  WHEN a.tipo = 'fin.conta_pagar.motoboy_demorando' THEN fin_motoboy_demora_resolvida_em(a.id)
  -- O dia do online ou do totem que não entrou no Faturamento (migração 0224, E30 PR 10): o lançamento daquele dia nasceu (o de
  -- demora, também quando vem o das 3 falhas).
  WHEN a.tipo IN ('fin.sem_caixa.falhou', 'fin.sem_caixa.demorando') THEN fin_sem_caixa_aviso_resolvido_em(a.id)
  -- As vendas no cartão de um lançamento que não viraram valor a receber (migração 0229, E30 PR 11): nada mais falta daquele
  -- lançamento (o de demora, também quando vem o das 3 falhas).
  WHEN a.tipo IN ('fin.recebivel.falhou', 'fin.recebivel.demorando') THEN fin_recebivel_aviso_resolvido_em(a.id) END)`;

/**
 * O contador de um aviso que agrupou vezes repetidas (migração 0088: as recusas contra um sócio investidor e os logins
 * bloqueados, H5 e H6 da decisão 0011), ou '' se não agrupou nenhuma: " Até agora: tentou 30 vezes desde as 14h02 (a
 * última às 14h09)."; no login bloqueado, " Até agora: bloqueado 5 vezes desde 19/12 às 14h02 (o último em 19/12 às
 * 15h17)." (a janela é de 24 h). Desde a 4ª rodada da revisão do PR 357 a pessoa mexida faz parte da chave do
 * agrupamento: todas as vezes de um aviso são contra a mesma pessoa (saiu o "contra 2 pessoas"). O aviso não muda (só
 * inserção); o contador sai das repetições. Usa o apelido `a` para aviso.
 */
export const CONTADOR_DO_AVISO = sql<string>`coalesce((
  SELECT CASE WHEN a.dados->>'operacao' IN ('login_bloqueado', 'login_bloqueado_de_fora', 'segundo_fator_bloqueado', 'segundo_fator_teto_do_dia')
    THEN ' Até agora: bloqueado ' || (count(*) + 1) || ' vezes desde ' || to_char(a.criado_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24"h"MI')
      || ' (o último em ' || to_char(max(r.em) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24"h"MI') || ').'
    ELSE ' Até agora: tentou ' || (count(*) + 1) || ' vezes desde as ' || to_char(a.criado_em AT TIME ZONE 'America/Sao_Paulo', 'HH24"h"MI')
      || ' (a última às ' || to_char(max(r.em) AT TIME ZONE 'America/Sao_Paulo', 'HH24"h"MI') || ').' END
  FROM aviso_repeticao r WHERE r.aviso_id = a.id HAVING count(*) > 0), '')`;

/** O texto do aviso como a caixa de avisos, o painel Hoje e a central de alertas mostram: o gravado e o contador. */
export const TEXTO_DO_AVISO = sql<string>`(a.texto || ${CONTADOR_DO_AVISO})`;

/** Compatível com a E03 (lançador e testes antigos): a mesma caixa de avisos. */
export const avisosDoCargo = (db: Banco, ator: Ator | null) => caixaDeAvisos(db, ator);

/** Avisos do cargo ativo e da unidade: a pessoa só mexe no que vê na caixa daquele cargo. */
const doCargoAtivo = (db: Banco, cargo: string, unidadeId: number) =>
  db
    .selectFrom("aviso")
    .select("id")
    .where("unidade_id", "=", unidadeId)
    .where((eb) => eb(eb.val(cargo), "=", eb.fn.any("para_cargos")));

const listaDeIds = z.object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(100) });

/** A pessoa viu estes avisos (só os dela; data gravada uma vez). */
export async function marcarVistos(db: Banco, ator: Ator | null, dados: unknown): Promise<number> {
  await recusarSemEntrada(db, ator, "avisos.ver");
  exigirEntrada(ator);
  const p = listaDeIds.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Informe os avisos.");
  if (!ator.cargoAtivo || !ator.unidadeId) return 0;
  const cargo = ator.cargoAtivo;
  const unidadeId = ator.unidadeId;
  return db.transaction().execute(async (trx) => {
    // As linhas travadas na ordem do aviso (a mesma da volta do escalonamento do chamado da mesa, que trava as de vários
    // avisos de uma vez; revisão do PR 735, L6): duas transações nunca se esperam em ordens trocadas.
    await sql`SELECT 1 FROM aviso_destino WHERE usuario_id = ${ator.usuarioId} AND aviso_id = ANY(${p.data.ids.map(String)}::bigint[]) AND visto_em IS NULL
      ORDER BY aviso_id, usuario_id FOR UPDATE`.execute(trx);
    const r = await trx
      .updateTable("aviso_destino")
      // Nunca antes da entrega (o CHECK visto_em >= entregue_em, migração 0004; revisão do PR 735, 2ª rodada, L4): a entrega
      // gravada por uma transação que começou depois desta tem a hora dela à frente do now() daqui.
      .set({ visto_em: sql<Date>`greatest(now(), entregue_em)` })
      .where("usuario_id", "=", ator.usuarioId)
      .where("aviso_id", "in", p.data.ids.map(String))
      .where("visto_em", "is", null)
      .where("aviso_id", "in", doCargoAtivo(trx, cargo, unidadeId))
      .executeTakeFirst();
    return Number(r.numUpdatedRows);
  });
}

/** O aviso que chegou à pessoa, no cargo ativo, travado para a mudança (ou nada: "não encontrado"). */
async function avisoDaPessoa(trx: Banco, ator: Ator, avisoId: number) {
  if (!ator.cargoAtivo || !ator.unidadeId) return undefined;
  const linha = (
    await sql<{ tipo: string; natureza: string; dados: Record<string, unknown> | null; expira_em: Date | null; resolvido_em: Date | null; agora: Date }>`
      SELECT a.tipo, a.natureza, a.dados, a.expira_em, ${RESOLVIDO_EM} AS resolvido_em, clock_timestamp() AS agora
      FROM aviso_destino d JOIN aviso a ON a.id = d.aviso_id
      WHERE d.usuario_id = ${ator.usuarioId} AND d.aviso_id = ${String(avisoId)}
        AND a.unidade_id = ${ator.unidadeId} AND ${ator.cargoAtivo} = ANY (a.para_cargos)
      FOR UPDATE OF d`.execute(trx)
  ).rows[0];
  // Quem não vê o alerta na central (não abre a tela de destino) também não mexe nele pela API.
  if (!linha || !destinoDoAviso(ator.cargoAtivo, linha.tipo, linha.natureza, linha.dados ?? {}).visivel) return undefined;
  return linha;
}

/**
 * Resolve um aviso da pessoa (no comunicado: "Li e entendi"). Repetir não muda nada.
 * Aviso que não é dela: "não encontrado", sem dizer se existe.
 * Alerta de dinheiro ou de autorização (decisão 0042, parte 3) não sai à mão: só quando a ação é feita
 * (conferir, recontar, responder) ou, sem ação no sistema, quando o alerta vence.
 * Grava quem e quando (aviso_resolucao) e, na primeira vez, a data em aviso_destino.
 */
export async function resolverAviso(db: Banco, ator: Ator | null, avisoId: number): Promise<void> {
  await recusarSemEntrada(db, ator, "avisos.resolver");
  exigirEntrada(ator);
  await db.transaction().execute(async (trx) => {
    const linha = await avisoDaPessoa(trx, ator, avisoId);
    if (!linha) throw new ErroDeRegra("nao_encontrado", "Aviso não encontrado.");
    const como = comoSaiDoAviso(linha.tipo, linha.natureza);
    if (como === "acao" || como === "ciencia")
      throw new ErroDeRegra(
        "conflito",
        como === "acao" ? "Este alerta só sai da lista quando a ação for feita (conferir, recontar ou responder)." : "Este alerta de dinheiro sai com \"Dar ciência\", com a justificativa.",
      );
    if (linha.resolvido_em) return;
    // "Chamar atendente" do totem (migração 0163): resolver o aviso é marcar o chamado como atendido (quem e quando), se o
    // cargo pode atender e o chamado ainda está aberto. O aviso aparece resolvido para todos que o receberam.
    // Só enquanto o aviso vale (até o fim do turno em que nasceu): depois, ninguém marca "atendido" num chamado velho.
    if (linha.tipo === TIPO_DO_CHAMADO_DO_TOTEM) {
      if (linha.expira_em && linha.expira_em <= linha.agora) throw new ErroDeRegra("conflito", CHAMADO_DO_TOTEM_VENCIDO);
      await atenderChamadoNaTrx(trx, ator, linha.dados ?? {});
    }
    await sql`INSERT INTO aviso_resolucao (aviso_id, usuario_id, resolvido) VALUES (${String(avisoId)}, ${ator.usuarioId}, true)`.execute(trx);
    // `now()` é a hora em que ESTA transação começou. Se a central marcou o aviso como visto enquanto esta esperava a trava
    // (o "visto" e o "Li e entendi" chegam juntos), o visto gravado é mais novo que o nosso `now()`: o resolvido fica no mais
    // novo dos dois, para nunca ficar antes do visto (a regra do banco recusa; CI do PR 702, avisos.spec).
    await sql`UPDATE aviso_destino SET visto_em = coalesce(visto_em, greatest(now(), entregue_em)), resolvido_em = coalesce(resolvido_em, greatest(now(), visto_em, entregue_em))
      WHERE usuario_id = ${ator.usuarioId} AND aviso_id = ${String(avisoId)} AND resolvido_em IS NULL`.execute(trx);
  });
}

/**
 * "Desfazer" logo depois de resolver (central de alertas, decisão 0042 parte 3): só o aviso simples que a
 * própria pessoa resolveu há no máximo 10 minutos. Nada é apagado: entra uma linha nova (resolvido = false).
 * Comunicado não desfaz (a leitura confirmada vale). Repetir não muda nada.
 */
export async function desfazerResolucao(db: Banco, ator: Ator | null, avisoId: number): Promise<void> {
  await recusarSemEntrada(db, ator, "avisos.resolver");
  exigirEntrada(ator);
  await db.transaction().execute(async (trx) => {
    const linha = await avisoDaPessoa(trx, ator, avisoId);
    if (!linha) throw new ErroDeRegra("nao_encontrado", "Aviso não encontrado.");
    if (comoSaiDoAviso(linha.tipo, linha.natureza) !== "mao") throw new ErroDeRegra("conflito", "Este aviso não pode ser desfeito.");
    if (!linha.resolvido_em) return;
    if (linha.agora.getTime() - linha.resolvido_em.getTime() > MINUTOS_PARA_DESFAZER * 60_000)
      throw new ErroDeRegra("conflito", `Só dá para desfazer até ${MINUTOS_PARA_DESFAZER} minutos depois de resolver.`);
    await sql`INSERT INTO aviso_resolucao (aviso_id, usuario_id, resolvido) VALUES (${String(avisoId)}, ${ator.usuarioId}, false)`.execute(trx);
  });
}

const esquemaCiencia = z
  .object({
    justificativa: z
      .string({ error: "Escreva a justificativa." })
      // Quebra de linha (o campo é de várias linhas) vira espaço antes de validar e gravar.
      .transform((v) => v.replace(/\r\n|\r|\n/g, " ").trim())
      .pipe(
        z
          .string()
          .refine((v) => [...v].length >= CIENCIA_MINIMO, `Justificativa: escreva pelo menos ${CIENCIA_MINIMO} letras.`)
          .refine((v) => [...v].length <= CIENCIA_MAXIMO, `Justificativa: no máximo ${CIENCIA_MAXIMO} letras.`)
          .refine((v) => !/\p{Cc}/u.test(v), "Justificativa com caractere inválido."),
      ),
  })
  .strict();

/**
 * "Dar ciência" num alerta de dinheiro sem ação no sistema (diferença na recontagem de um envelope, na
 * contagem surpresa e os padrões do vigia do caixa; decisão do coordenador, 07/12/2026, hipótese reversível):
 * só quem tem `caixa.conferir`, com justificativa (10 a 500 letras; quebra de linha vira espaço), enquanto o
 * alerta vale. `dados` pode ser uma função que lê o corpo da requisição: só é chamada depois da permissão. Uma ciência por
 * alerta, para todos que o recebem; grava quem, quando e o texto, e vai para a auditoria. Não se desfaz.
 * Repetir com o mesmo texto não muda nada.
 */
export async function darCiencia(db: Banco, ator: Ator | null, avisoId: number, dados: unknown | (() => Promise<unknown>)): Promise<void> {
  // A permissão primeiro (a recusa fica na auditoria uma vez só); o corpo da requisição só é lido depois.
  const quem = await exigir(db, ator, "caixa.conferir", { tipo: "aviso", id: avisoId });
  const corpo = typeof dados === "function" ? await (dados as () => Promise<unknown>)() : dados;
  const p = esquemaCiencia.safeParse(corpo ?? {});
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  const justificativa = p.data.justificativa;
  await db.transaction().execute(async (trx) => {
    const linha = await avisoDaPessoa(trx, quem, avisoId);
    if (!linha) throw new ErroDeRegra("nao_encontrado", "Aviso não encontrado.");
    if (comoSaiDoAviso(linha.tipo, linha.natureza) !== "ciencia") throw new ErroDeRegra("conflito", "Este alerta não pede ciência.");
    await sql`SELECT 1 FROM aviso WHERE id = ${String(avisoId)} FOR NO KEY UPDATE`.execute(trx); // duas ciências ao mesmo tempo viram uma só
    const ja = (await sql<{ por: number; justificativa: string }>`SELECT por, justificativa FROM aviso_ciencia WHERE aviso_id = ${String(avisoId)}`.execute(trx)).rows[0];
    if (ja) {
      if (ja.por === quem.usuarioId && ja.justificativa === justificativa) return; // toque duplo
      throw new ErroDeRegra("conflito", "Este alerta já tem ciência.");
    }
    if (linha.expira_em && linha.expira_em <= linha.agora) throw new ErroDeRegra("conflito", "Este alerta venceu sem ciência.");
    await sql`INSERT INTO aviso_ciencia (aviso_id, por, justificativa) VALUES (${String(avisoId)}, ${quem.usuarioId}, ${justificativa})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "caixa.conferir",
      resultado: "permitido",
      alvoTipo: "aviso",
      alvoId: String(avisoId),
      detalhes: { ciencia: true, tipo: linha.tipo, justificativa },
      ip: quem.ip,
    });
  });
}

// ---------- comunicados da gerência ----------

const dadosComunicado = z.object({
  texto: z.string().trim().min(3).max(TEXTO_MAX),
  cargos: z
    .array(z.enum(CARGOS))
    .min(1)
    .max(CARGOS.length)
    .refine((l) => new Set(l).size === l.length, "Cargo repetido."),
  prioridade: z.enum(PRIORIDADES).default("normal"),
  /** "turno": só para quem está neste turno, até ele acabar; "ate_ler": fica até cada um confirmar. */
  validade: z.enum(["turno", "ate_ler"]).default("ate_ler"),
});

export async function enviarComunicado(db: Banco, ator: Ator | null, dados: unknown): Promise<{ id: string }> {
  const quem = await exigir(db, ator, "comunicados.enviar", { tipo: "comunicado" });
  const p = dadosComunicado.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", "Escreva o recado (3 a 500 letras) e escolha pelo menos um cargo.");
  if (!quem.unidadeId) throw new ErroDeRegra("dados_invalidos", "Seu cargo ativo não tem unidade.");
  const unidadeId = quem.unidadeId;
  const d = p.data;
  if (d.validade === "turno") {
    const r = await sql<{ ha: boolean }>`SELECT EXISTS (SELECT 1 FROM turno_em(${unidadeId}, now())) AS ha`.execute(db);
    if (!r.rows[0]?.ha) throw new ErroDeRegra("dados_invalidos", "Agora não há turno em andamento. Escolha \"Até cada um confirmar a leitura\".");
  }
  return db.transaction().execute(async (trx) => {
    const r = await trx
      .insertInto("aviso")
      .values({
        unidade_id: unidadeId,
        para_cargos: sql<string[]>`${sql.val(d.cargos)}::text[]`,
        tipo: "comunicado",
        texto: d.texto,
        prioridade: d.prioridade,
        natureza: "comunicado",
        autor_id: quem.usuarioId,
        expira_em: d.validade === "turno" ? sql<Date>`fim_do_aviso(${unidadeId}, now())` : null,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "comunicados.enviar",
      resultado: "permitido",
      alvoTipo: "aviso",
      alvoId: r.id,
      detalhes: { cargos: d.cargos, prioridade: d.prioridade, validade: d.validade },
      ip: quem.ip,
    });
    return { id: r.id };
  });
}

export type LeituraDoComunicado = {
  usuarioId: number;
  nome: string;
  situacao: "nao_recebeu" | SituacaoDoAviso;
  quando: Date | null;
};

export type ComunicadoEnviado = {
  id: string;
  criadoEm: Date;
  texto: string;
  prioridade: Prioridade;
  cargos: { codigo: string; nome: string }[];
  validade: "turno" | "ate_ler";
  expiraEm: Date | null;
  autorNome: string | null;
  confirmaram: number;
  total: number;
  pessoas: LeituraDoComunicado[];
};

/**
 * Comunicados da unidade, com quem leu e quem ainda não leu. "Quem deve ler" é quem já
 * tinha um dos cargos na unidade quando o comunicado foi enviado e ainda tem, mais quem
 * recebeu e depois perdeu o cargo.
 */
export async function listarComunicados(db: Banco, ator: Ator | null): Promise<ComunicadoEnviado[]> {
  const quem = await exigir(db, ator, "comunicados.enviar", { tipo: "comunicado" });
  if (!quem.unidadeId) return [];
  const comunicados = await db
    .selectFrom("aviso as a")
    .leftJoin("usuario as autor", "autor.id", "a.autor_id")
    .select(["a.id", "a.criado_em as criadoEm", "a.texto", "a.prioridade", "a.para_cargos as paraCargos", "a.expira_em as expiraEm", "autor.nome as autorNome"])
    .where("a.unidade_id", "=", quem.unidadeId)
    .where("a.natureza", "=", "comunicado")
    .orderBy("a.id", "desc")
    .limit(30)
    .execute();
  if (comunicados.length === 0) return [];
  const leituras = await sql<{ avisoId: string; usuarioId: number; nome: string; vistoEm: Date | null; resolvidoEm: Date | null; recebeu: boolean }>`
    WITH c AS (
      SELECT id, para_cargos, criado_em FROM aviso WHERE id IN (${sql.join(comunicados.map((c) => c.id))})
    ),
    deve AS (
      SELECT DISTINCT c.id AS aviso_id, up.usuario_id
      FROM c
      JOIN usuario_perfil up ON up.perfil_codigo = ANY (c.para_cargos)
        AND up.unidade_id = ${quem.unidadeId} AND up.removido_em IS NULL AND up.criado_em <= c.criado_em
      JOIN usuario u ON u.id = up.usuario_id AND u.ativo
      UNION
      SELECT d.aviso_id, d.usuario_id FROM aviso_destino d JOIN c ON c.id = d.aviso_id
    )
    SELECT deve.aviso_id AS "avisoId", u.id AS "usuarioId", u.nome,
           d.visto_em AS "vistoEm", d.resolvido_em AS "resolvidoEm", (d.aviso_id IS NOT NULL) AS recebeu
    FROM deve
    JOIN usuario u ON u.id = deve.usuario_id
    LEFT JOIN aviso_destino d ON d.aviso_id = deve.aviso_id AND d.usuario_id = deve.usuario_id
    ORDER BY u.nome`.execute(db);
  const porAviso = new Map<string, LeituraDoComunicado[]>();
  for (const l of leituras.rows) {
    const lista = porAviso.get(String(l.avisoId)) ?? [];
    lista.push({
      usuarioId: l.usuarioId,
      nome: l.nome,
      situacao: l.resolvidoEm ? "resolvido" : l.vistoEm ? "visto" : l.recebeu ? "novo" : "nao_recebeu",
      quando: l.resolvidoEm ?? l.vistoEm ?? null,
    });
    porAviso.set(String(l.avisoId), lista);
  }
  return comunicados.map((c) => {
    const pessoas = porAviso.get(String(c.id)) ?? [];
    return {
      id: c.id,
      criadoEm: c.criadoEm,
      texto: c.texto,
      prioridade: c.prioridade,
      cargos: c.paraCargos.map((codigo) => ({ codigo, nome: (NOME_DO_CARGO as Record<string, string>)[codigo] ?? codigo })),
      validade: c.expiraEm ? "turno" : "ate_ler",
      expiraEm: c.expiraEm,
      autorNome: c.autorNome,
      confirmaram: pessoas.filter((p) => p.situacao === "resolvido").length,
      total: pessoas.length,
      pessoas,
    };
  });
}
