/**
 * Alertas de padrão do caixa (E18 parte 3; RC-13 §6; decisão 0039). Cada fato alerta uma vez só (tabela
 * caixa_vigia_alerta), para gerente geral, dono e administrador. Os limites são hipóteses, fáceis de mudar:
 * - diferença acima da tolerância 3 vezes em 30 dias do mesmo operador;
 * - 5 descontos ou estornos no dia do mesmo operador;
 * - 20 descontos de convênio de empresa no dia do mesmo operador, contados à parte (decisão 0047; hipótese: no almoço do
 *   convênio é normal haver muitos, cada um com a pessoa identificada);
 * - estorno até 10 minutos depois do pagamento;
 * - caixa aberto há mais de 12 horas (fechamento esquecido);
 * - conta pedida e não paga há mais de 30 minutos (só desde "conta pedida": na mesa, comer depois de entregue
 *   é o normal);
 * - fechamento esperando o caixa seguinte do terminal fechar há mais de 12 horas (decisão 0069, H12; só para os sócios).
 * Os três primeiros nascem na hora do fato; os outros, numa volta do worker a cada 5 minutos.
 */
import { sql, type Banco } from "@erp/banco";
import { criarAlerta } from "./avisos";
import { calcularConta } from "./caixa-conta";
import { reais } from "./caixa-comum";
import { PARA_A_GERENCIA, paraQuemNaoVeTudo, paraQuemVeTudo } from "./caixa-cego";
import { ItensComErro } from "./itens-com-erro";

export const LIMITES_DA_VIGIA = {
  diferencasEm30Dias: 3,
  descontosEEstornosNoDia: 5,
  conveniosNoDia: 20,
  minutosEstornoRapido: 10,
  horasCaixaAberto: 12,
  minutosContaSemPagar: 30,
} as const;

/** As contas pedidas e não pagas são lidas em páginas deste tamanho, até este número de páginas por volta. */
const CONTAS_POR_PAGINA = 100;
const PAGINAS_NO_MAXIMO = 20;

/** Alerta uma vez por fato (tipo + chave). Devolve se alertou agora. */
async function alertarUmaVez(trx: Banco, unidadeId: number, tipo: string, chave: string, texto: string, dados: Record<string, unknown>): Promise<boolean> {
  const r = await sql`INSERT INTO caixa_vigia_alerta (tipo, chave) VALUES (${tipo}, ${chave}) ON CONFLICT DO NOTHING RETURNING tipo`.execute(trx);
  if (!r.rows.length) return false;
  await criarAlerta(trx, { unidadeId, paraCargos: PARA_A_GERENCIA, tipo: `caixa.${tipo}`, prioridade: "normal", texto, dados });
  return true;
}

const hojeNaLoja = sql`(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date`;
/**
 * O lançamento é de hoje, no dia da loja. A folga de 2 dias não decide nada: é ela que deixa o banco usar o índice por
 * operador e hora (migração 0138), em vez de ler todos os lançamentos já feitos.
 */
const deHoje = (em: string) => sql`(${sql.ref(em)} >= now() - interval '2 days' AND (${sql.ref(em)} AT TIME ZONE 'America/Sao_Paulo')::date = ${hojeNaLoja})`;

/** Depois de uma apuração acima da tolerância (já com os envelopes recontados, decisão 0069): o mesmo operador de novo? */
export async function vigiarDiferenca(trx: Banco, sessaoId: number): Promise<void> {
  const s = (
    await sql<{ unidade_id: number; operador_id: number; nome: string; n: number }>`
      SELECT s.unidade_id, s.operador_id, u.nome,
        (SELECT count(*)::int FROM caixa_sessao s2 JOIN caixa_apuracao a ON a.sessao_id = s2.id
          WHERE s2.operador_id = s.operador_id AND s2.fechada_em > clock_timestamp() - interval '30 days'
            AND abs(a.diferenca_centavos) > a.tolerancia_centavos
            -- Decisão 0069: fechamento com envelope esperando a recontagem não conta (a contagem diria que ele passou).
            AND NOT caixa_cego(s2.id)) AS n
      FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id WHERE s.id = ${sessaoId}`.execute(trx)
  ).rows[0];
  if (!s || s.n < LIMITES_DA_VIGIA.diferencasEm30Dias) return;
  await alertarUmaVez(
    trx,
    s.unidade_id,
    "diferenca_repetida",
    `${s.operador_id}:${sessaoId}`,
    `${s.nome} teve ${s.n} fechamentos com diferença acima da tolerância nos últimos 30 dias.`,
    { operadorId: s.operador_id, sessaoId },
  );
}

/** Depois de um desconto ou estorno do operador: muitos hoje? Estorno logo depois do pagamento? */
export async function vigiarDescontoOuEstorno(trx: Banco, unidadeId: number, operadorId: number, estorno?: { pagamentoId: number }): Promise<void> {
  const nome = (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${operadorId}`.execute(trx)).rows[0]?.nome ?? "Operador";
  if (estorno) {
    const p = (
      await sql<{ minutos: number; valor: number; pedido_id: number; forma: string }>`
        SELECT extract(epoch FROM (e.em - p.em)) / 60 AS minutos, p.valor_centavos AS valor, p.pedido_id, p.forma
        FROM pedido_pagamento p JOIN pedido_pagamento_estorno e ON e.pagamento_id = p.id WHERE p.id = ${estorno.pagamentoId}`.execute(trx)
    ).rows[0];
    if (p && Number(p.minutos) <= LIMITES_DA_VIGIA.minutosEstornoRapido) {
      const minutos = Math.max(0, Math.round(Number(p.minutos)));
      const dados = { operadorId, pagamentoId: estorno.pagamentoId };
      if (p.forma !== "dinheiro")
        await alertarUmaVez(trx, unidadeId, "estorno_rapido", String(estorno.pagamentoId), `${nome} estornou ${reais(p.valor)} da comanda ${p.pedido_id} ${minutos} minuto(s) depois de receber.`, dados);
      else {
        // Decisão 0069: estorno em dinheiro sai da gaveta (o caixa está aberto, e cego): o valor só para os sócios.
        const r = await sql`INSERT INTO caixa_vigia_alerta (tipo, chave) VALUES ('estorno_rapido', ${String(estorno.pagamentoId)}) ON CONFLICT DO NOTHING RETURNING tipo`.execute(trx);
        if (r.rows.length) {
          const base = { unidadeId, tipo: "caixa.estorno_rapido", prioridade: "normal" as const, dados };
          await criarAlerta(trx, { ...base, paraCargos: paraQuemVeTudo, texto: `${nome} estornou ${reais(p.valor)} em dinheiro da comanda ${p.pedido_id} ${minutos} minuto(s) depois de receber.` });
          await criarAlerta(trx, { ...base, paraCargos: paraQuemNaoVeTudo, texto: `${nome} estornou um pagamento em dinheiro da comanda ${p.pedido_id} ${minutos} minuto(s) depois de receber.` });
        }
      }
    }
  }
  const n = (
    await sql<{ n: number }>`
      SELECT ((SELECT count(*) FROM pedido_desconto d WHERE d.por = ${operadorId} AND d.tipo IN ('porcento', 'valor', 'cortesia') AND ${deHoje("d.em")})
        + (SELECT count(*) FROM pedido_pagamento_estorno e WHERE e.por = ${operadorId} AND ${deHoje("e.em")}))::int AS n`.execute(trx)
  ).rows[0]!.n;
  if (n >= LIMITES_DA_VIGIA.descontosEEstornosNoDia) {
    const dia = (await sql<{ dia: string }>`SELECT ${hojeNaLoja}::text AS dia`.execute(trx)).rows[0]!.dia;
    await alertarUmaVez(trx, unidadeId, "muitos_descontos", `${operadorId}:${dia}`, `${nome} já lançou ${n} descontos ou estornos hoje.`, { operadorId, dia });
  }
  // Convênio de empresa (decisão 0047), contado à parte. O texto não diz a empresa nem a pessoa (o gerente recebe).
  const conv = (
    await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_desconto d WHERE d.por = ${operadorId} AND d.tipo = 'convenio' AND ${deHoje("d.em")}`.execute(trx)
  ).rows[0]!.n;
  if (conv >= LIMITES_DA_VIGIA.conveniosNoDia) {
    const dia = (await sql<{ dia: string }>`SELECT ${hojeNaLoja}::text AS dia`.execute(trx)).rows[0]!.dia;
    await alertarUmaVez(trx, unidadeId, "muitos_convenios", `${operadorId}:${dia}`, `${nome} já lançou ${conv} descontos de convênio de empresa hoje.`, { operadorId, dia });
  }
}

/**
 * Volta do worker: caixa aberto há horas demais, fechamento esperando o seguinte e conta pedida e não paga. O erro de um
 * item não segura os outros nem as outras duas buscas: sobe no fim (o que saiu fica gravado e não alerta de novo).
 */
export async function vigiarCaixa(db: Banco, limites: { minutosContaSemPagar?: number; contasPorPagina?: number } = {}): Promise<{ caixas: number; contas: number; esperando: number }> {
  const minutosConta = limites.minutosContaSemPagar ?? LIMITES_DA_VIGIA.minutosContaSemPagar;
  const porPagina = limites.contasPorPagina ?? CONTAS_POR_PAGINA;
  let caixas = 0;
  let contas = 0;
  const erros = new ItensComErro();
  const abertos = (
    await sql<{ id: number; unidade_id: number; terminal: string; nome: string; horas: number }>`
      SELECT s.id, s.unidade_id, t.nome AS terminal, u.nome, extract(epoch FROM clock_timestamp() - s.aberta_em) / 3600 AS horas
      FROM caixa_sessao s JOIN caixa_terminal t ON t.id = s.terminal_id JOIN usuario u ON u.id = s.operador_id
      WHERE s.fechada_em IS NULL AND s.aberta_em < clock_timestamp() - make_interval(hours => ${LIMITES_DA_VIGIA.horasCaixaAberto})`.execute(db)
  ).rows;
  for (const s of abertos)
    await erros.tentar(`caixa ${s.id}`, async () => {
      const texto = `O ${s.terminal} (${s.nome}) está aberto há ${Math.floor(Number(s.horas))} horas. O fechamento foi esquecido?`;
      if (await db.transaction().execute((trx) => alertarUmaVez(trx, s.unidade_id, "caixa_aberto_demais", String(s.id), texto, { sessaoId: s.id }))) caixas++;
    });
  const esperando = await avisarFechamentosParados(db, erros);
  // Só a partir de "conta pedida" (na mesa, comer depois de entregue é o normal; decisão 0039). O SQL já
  // filtra: conta pedida há mais de 30 minutos, pedido aberto, ainda sem alerta; os mais recentes primeiro.
  // Em páginas (revisão das filas, PR 461): o pedido que a conta mostra que não precisa de alerta (pago e ainda não
  // entregue, ou de valor zero) continua na busca e antes ocupava a vez; com 100 deles mais novos, a conta sem pagar mais
  // antiga nunca alertava. Agora a busca segue para a página seguinte (até PAGINAS_NO_MAXIMO, a janela é de 2 dias).
  let antesDe: number | null = null;
  for (let pagina = 0; pagina < PAGINAS_NO_MAXIMO; pagina++) {
    const pedidos: { id: number; unidade_id: number }[] = (
      await sql<{ id: number; unidade_id: number }>`
        SELECT p.id, p.unidade_id FROM pedido p
        WHERE p.canal = 'loja' AND p.aberto_em > clock_timestamp() - interval '2 days'
          AND (${antesDe}::int IS NULL OR p.id < ${antesDe}::int)
          AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
          -- Conta pedida há mais de 30 minutos e nada foi para a cozinha depois (a mesma regra do Pedir a conta).
          AND EXISTS (SELECT 1 FROM pedido_conta_pedida cp WHERE cp.pedido_id = p.id
            AND cp.em <= clock_timestamp() - make_interval(mins => ${minutosConta})
            AND NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.enviada_em > cp.em))
          AND NOT EXISTS (SELECT 1 FROM caixa_vigia_alerta v WHERE v.tipo = 'conta_sem_pagar' AND v.chave = p.id::text)
        ORDER BY p.id DESC LIMIT ${porPagina}`.execute(db)
    ).rows;
    const alertarConta = async (p: { id: number; unidade_id: number }) => {
      const c = await calcularConta(db, p.id);
      if (c.quitada || c.totalCentavos === 0 || !c.contaPedidaEm) return;
      if (Date.now() - new Date(c.contaPedidaEm).getTime() < minutosConta * 60_000) return;
      const texto = `${c.rotulo}: conta pedida há mais de ${minutosConta} minutos e ainda sem pagar (${reais(c.saldoCentavos)}).`;
      if (await db.transaction().execute((trx) => alertarUmaVez(trx, p.unidade_id, "conta_sem_pagar", String(p.id), texto, { pedidoId: p.id }))) contas++;
    };
    for (const p of pedidos) await erros.tentar(`pedido ${p.id}`, () => alertarConta(p));
    if (pedidos.length < porPagina) break;
    antesDe = pedidos.at(-1)!.id;
  }
  erros.conferir();
  return { caixas, contas, esperando };
}

/**
 * Decisão 0069, H12 (rodada 4 da revisão): um fechamento sem conferência que está cego só porque o caixa seguinte do
 * terminal (ou, pela cadeia, um depois de uma passagem de caixa) continua aberto há mais de 12 horas. A conferência do
 * sistema e o alerta à gerência esperam esse caixa fechar; os sócios recebem um aviso (uma vez por fechamento) e podem
 * conferir já. Devolve quantos avisos saíram agora.
 */
async function avisarFechamentosParados(db: Banco, erros: ItensComErro): Promise<number> {
  const parados = (
    await sql<{ id: number; unidade_id: number; terminal: string; operador: string; fechado: string; seguinte: number; horas: number }>`
      SELECT x.id, x.unidade_id, t.nome AS terminal, u.nome AS operador,
        to_char(x.fechada_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM "às" HH24:MI') AS fechado,
        y.id AS seguinte, extract(epoch FROM clock_timestamp() - y.aberta_em) / 3600 AS horas
      FROM caixa_sessao y
      JOIN caixa_sessao x ON x.terminal_id = y.terminal_id AND x.id <> y.id AND x.fechada_em IS NOT NULL AND x.fechada_em <= y.aberta_em
      JOIN caixa_terminal t ON t.id = x.terminal_id JOIN usuario u ON u.id = x.operador_id
      WHERE y.fechada_em IS NULL AND y.aberta_em < clock_timestamp() - make_interval(hours => ${LIMITES_DA_VIGIA.horasCaixaAberto})
        AND NOT EXISTS (SELECT 1 FROM caixa_conferencia c WHERE c.sessao_id = x.id)
        AND NOT EXISTS (SELECT 1 FROM caixa_vigia_alerta v WHERE v.tipo = 'esperando_seguinte' AND v.chave = x.id::text)
        AND y.id IN (SELECT caixa_cadeia_frente(x.id))
        AND caixa_motivo_cego(x.id) = 'seguinte_aberto'
      ORDER BY x.id LIMIT 100`.execute(db)
  ).rows;
  let n = 0;
  const avisarUm = async (x: (typeof parados)[number]) => {
    const saiu = await db.transaction().execute(async (trx) => {
      const r = await sql`INSERT INTO caixa_vigia_alerta (tipo, chave) VALUES ('esperando_seguinte', ${String(x.id)}) ON CONFLICT DO NOTHING RETURNING tipo`.execute(trx);
      if (!r.rows.length) return false;
      await criarAlerta(trx, {
        unidadeId: x.unidade_id,
        paraCargos: paraQuemVeTudo,
        tipo: "caixa.esperando_seguinte",
        prioridade: "normal",
        texto: `Fechamento do caixa ${x.terminal} (${x.operador}, fechado em ${x.fechado}) esperando o caixa seguinte fechar: o seguinte está aberto há ${Math.floor(Number(x.horas))} horas. A conferência pelo sistema e o alerta à gerência esperam; um sócio pode conferir já, em Gestão, Fechamentos do caixa.`,
        dados: { sessaoId: x.id, seguinteId: x.seguinte },
      });
      return true;
    });
    if (saiu) n++;
  };
  for (const x of parados) await erros.tentar(`fechamento ${x.id}`, () => avisarUm(x));
  return n;
}
