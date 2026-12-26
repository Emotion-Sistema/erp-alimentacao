/**
 * Tela Hoje (decisão 0042, parte 2): os números do dia com comparação, "Precisa de você", a cozinha
 * agora, os caixas abertos, quem está trabalhando e a sorveteria 60 Sabores (decisão 0046, só com o faturamento).
 * Tudo vem do banco; nada é digitado aqui.
 *
 * Permissão (RC-12, decisões 0039, 0041 e 0042): cada bloco só é lido se o cargo ATIVO tem a ação da
 * matriz que já protege aquele dado na tela de origem. O bloco que o cargo não pode ver nem é
 * consultado: volta nulo. O dinheiro do dia (vendas, tíquete, gráfico) é de `caixa.fechamentos_ver`,
 * como o movimento do dia nos Fechamentos do caixa; o do mês é de `faturamento.ver`. Pedir o "Mês" sem
 * o faturamento é recusado e fica na auditoria.
 *
 * Vendas = o valor dos itens enviados à produção no período, pelo preço aplicado no envio (o mesmo que
 * a conta do caixa soma), já sem os itens cancelados; sem a taxa de serviço e antes de descontos.
 * Pedido cancelado não conta. A hora da venda é a do envio, no fuso da loja.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { auditarSemQuem } from "./entrada-limite";
import { caixaDeAvisos } from "./avisos";
import { listarAutorizacoes } from "./caixa-autorizacao";
import { CEGO_SO_PELO_SEGUINTE } from "./caixa-cego";
import { caixasAbertos, listarEnvelopes, listarFechamentos } from "./caixa-fechamento";
import { reais } from "./caixa-comum";
import { vendavel } from "./cardapio-comum";
import { painelDeVenda } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import { itensParaRepor } from "./estoque-reposicao";
import { filaNoCenario, lerCenario } from "./estimativa";
import { usaMenuAgrupado } from "./menu-da-gestao";
import { itensVendidos } from "./vendas-itens";
import {
  NOME_DA_ORIGEM_DO_PAINEL,
  ORIGENS_DO_PAINEL,
  acaoDoDinheiro,
  acoesRapidasDoCargo,
  ehPeriodoDoPainel,
  periodosDoCargo,
  ticketMedio,
  type BarraDoPainel,
  type LinhaDaOrigem,
  type NumeroComparado,
  type OrigemDoPainel,
  type PainelDeHoje,
  type PendenciaDoPainel,
  type PeriodoDoPainel,
} from "./painel-hoje-comum";
import { CARGOS_QUE_LIBERAM } from "./pedidos";
import { NOME_DO_CARGO, pode, type Acao, type Cargo } from "./permissoes";
import { resultadoDaSorveteria } from "./sorveteria-leitura";
import { exigir, type Ator } from "./sessao";

export * from "./painel-hoje-comum";

/** Quantas linhas de cada tipo entram no "Precisa de você" (o resto vira uma linha "e mais N"). */
const LINHAS_POR_TIPO = 3;

/** Alertas que já têm a própria linha no "Precisa de você" (não repetem como alerta solto). */
const ALERTA_COBERTO: Readonly<Record<string, "fechamentos" | "autorizacoes" | "estoque">> = {
  "caixa.diferenca": "fechamentos",
  "caixa.autorizacao": "autorizacoes",
  "estoque.esgotado": "estoque",
  "estoque.emergencia": "estoque",
  "estoque.repor": "estoque",
};

const DIAS_DA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;
const DIA_CURTO = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

/** "sábado passado", "segunda passada". */
const diaPassado = (dow: number) => `${DIAS_DA_SEMANA[dow]} ${dow === 0 || dow === 6 ? "passado" : "passada"}`;

export type IntervalosDoPainel = {
  fuso: string;
  de: Date;
  ate: Date;
  antDe: Date;
  antAte: Date;
  /** Fim do anterior no gráfico: em Hoje, o dia comparado inteiro (as horas que ainda vão chegar mostram só a barra dele). */
  antAteGrafico: Date;
  /** Primeiro dia do período e do anterior, no fuso da loja (AAAA-MM-DD). */
  diaDe: string;
  /** Dia da semana do dia comparado (Hoje e Ontem). */
  dowAnterior: number;
  /** Hora de agora no fuso da loja (0 a 23). */
  horaAgora: number;
  /** Quantos dias o período cobre (7 dias e Mês). */
  dias: number;
  /** Último dia do período e o primeiro e o último do anterior, no fuso da loja (AAAA-MM-DD). */
  diaAte: string;
  antDiaDe: string;
  antDiaAte: string;
};

/**
 * Os limites do período e do anterior equivalente, calculados no banco no fuso da loja. Também usados pelo
 * Relatório de vendas (parte 10): os mesmos períodos dão os mesmos números.
 */
export async function intervalosDoPainel(db: Banco, unidadeId: number, periodo: PeriodoDoPainel, agora: Date): Promise<IntervalosDoPainel> {
  // Em hora local (timestamp sem fuso): o começo e o fim do período e do anterior.
  const limites = {
    hoje: sql`dia, local, dia - interval '7 days', local - interval '7 days'`,
    ontem: sql`dia - interval '1 day', dia, dia - interval '8 days', dia - interval '7 days'`,
    "7dias": sql`dia - interval '6 days', local, dia - interval '13 days', local - interval '7 days'`,
    mes: sql`mes, local, mes - interval '1 month', least(local - interval '1 month', mes)`,
  }[periodo];
  const r = await sql<{ fuso: string; de: Date; ate: Date; ant_de: Date; ant_ate: Date; ant_ate_g: Date; dia_de: string; dia_ate: string; ant_dia_de: string; ant_dia_ate: string; dow: number; hora: number; dias: number }>`
    WITH b AS (
      SELECT u.fuso_horario AS fuso, (${agora}::timestamptz AT TIME ZONE u.fuso_horario) AS local FROM unidade u WHERE u.id = ${unidadeId}
    ), d AS (
      SELECT fuso, local, date_trunc('day', local) AS dia, date_trunc('month', local) AS mes FROM b
    ), l AS (
      SELECT fuso, local, dia, x.de, x.ate, x.ant_de, x.ant_ate FROM d CROSS JOIN LATERAL (SELECT ${limites}) AS x(de, ate, ant_de, ant_ate)
    )
    SELECT fuso, de AT TIME ZONE fuso AS de, ate AT TIME ZONE fuso AS ate, ant_de AT TIME ZONE fuso AS ant_de, ant_ate AT TIME ZONE fuso AS ant_ate,
      ${periodo === "hoje" ? sql`(ant_de + interval '1 day')` : sql`ant_ate`} AT TIME ZONE fuso AS ant_ate_g,
      to_char(de, 'YYYY-MM-DD') AS dia_de, to_char(ate - interval '1 microsecond', 'YYYY-MM-DD') AS dia_ate,
      to_char(ant_de, 'YYYY-MM-DD') AS ant_dia_de, to_char(ant_ate - interval '1 microsecond', 'YYYY-MM-DD') AS ant_dia_ate, extract(dow FROM ant_de)::int AS dow, extract(hour FROM local)::int AS hora,
      greatest(1, date_trunc('day', ate - interval '1 microsecond')::date - de::date + 1)::int AS dias
    FROM l`.execute(db);
  const x = r.rows[0];
  if (!x) throw new ErroDeRegra("nao_encontrado", "Loja não encontrada.");
  return { fuso: x.fuso, de: x.de, ate: x.ate, antDe: x.ant_de, antAte: x.ant_ate, antAteGrafico: x.ant_ate_g, diaDe: x.dia_de, dowAnterior: x.dow, horaAgora: x.hora, dias: x.dias, diaAte: x.dia_ate, antDiaDe: x.ant_dia_de, antDiaAte: x.ant_dia_ate };
}

/**
 * As duas séries: o período e o anterior equivalente. `ate` fecha os números; `ate_g` fecha o gráfico (em
 * Hoje, o dia comparado inteiro; nos outros períodos, o mesmo `ate`).
 */
const series = (i: IntervalosDoPainel) =>
  sql`(VALUES ('atual', ${i.de}::timestamptz, ${i.ate}::timestamptz, ${i.ate}::timestamptz),
    ('anterior', ${i.antDe}::timestamptz, ${i.antAte}::timestamptz, ${i.antAteGrafico}::timestamptz)) AS s(serie, de, ate, ate_g)`;

type Totais = { centavos: NumeroComparado; pedidos: NumeroComparado; pedidosSalao: NumeroComparado };
type DaOrigem = { origem: OrigemDoPainel; centavos: number; pedidos: number };

/**
 * Vendas do período e do anterior numa consulta só: os totais (valor, pedidos, pedidos do salão) e as somas
 * do gráfico, por hora (Hoje, Ontem) ou por dia (7 dias, Mês), no fuso da loja. Cada item vendido: rodada
 * enviada no intervalo, preço aplicado, menos o que foi cancelado (somado uma vez por item; as mesmas linhas
 * que a conta do caixa soma). Pedido cancelado não entra.
 */
async function vendasDoPeriodo(
  db: Banco,
  unidadeId: number,
  periodo: PeriodoDoPainel,
  i: IntervalosDoPainel,
): Promise<{ totais: Totais; origens: DaOrigem[]; grafico: NonNullable<PainelDeHoje["grafico"]> }> {
  const porHora = periodo === "hoje" || periodo === "ontem";
  const balde = porHora
    ? sql`extract(hour FROM v.enviada_em AT TIME ZONE ${i.fuso})::int`
    : sql`((v.enviada_em AT TIME ZONE ${i.fuso})::date - (v.de AT TIME ZONE ${i.fuso})::date)::int`;
  const r = await sql<{ serie: "atual" | "anterior"; b: number | null; origem: OrigemDoPainel | null; centavos: string; pedidos: number; pedidos_salao: number }>`
    WITH v AS (
      SELECT s.serie, s.de, s.ate, x.pedido_id, x.canal, x.origem, x.enviada_em, x.valor
      FROM ${series(i)} JOIN LATERAL (${itensVendidos(unidadeId, sql`s.de`, sql`s.ate_g`)}) x ON true
    )
    SELECT t.serie, NULL::int AS b, NULL::text AS origem,
      coalesce(sum(v.valor) FILTER (WHERE v.enviada_em < v.ate), 0)::text AS centavos,
      count(DISTINCT v.pedido_id) FILTER (WHERE v.enviada_em < v.ate)::int AS pedidos,
      -- O salão: o que a equipe lança no canal da loja; o totem, à parte (bloco "Por origem").
      count(DISTINCT v.pedido_id) FILTER (WHERE v.enviada_em < v.ate AND v.canal = 'loja' AND v.origem <> 'totem')::int AS pedidos_salao
    FROM (VALUES ('atual'), ('anterior')) AS t(serie) LEFT JOIN v ON v.serie = t.serie
    GROUP BY t.serie
    UNION ALL
    SELECT v.serie, ${balde}, NULL, sum(v.valor)::text, 0, 0 FROM v GROUP BY 1, 2
    UNION ALL
    -- Por origem (só o período): o totem e o delivery à parte; mesa, balcão e retirada da equipe juntos.
    SELECT v.serie, NULL, CASE WHEN v.origem IN ('totem', 'delivery') THEN v.origem ELSE 'loja' END, sum(v.valor)::text, count(DISTINCT v.pedido_id)::int, 0
    FROM v WHERE v.serie = 'atual' AND v.enviada_em < v.ate GROUP BY 1, 3`.execute(db);
  const total = (serie: "atual" | "anterior") => r.rows.find((x) => x.serie === serie && x.b === null && x.origem === null) ?? { centavos: "0", pedidos: 0, pedidos_salao: 0 };
  const origens: DaOrigem[] = ORIGENS_DO_PAINEL.flatMap((o) => {
    const x = r.rows.find((y) => y.origem === o);
    return x ? [{ origem: o, centavos: Number(x.centavos), pedidos: x.pedidos }] : [];
  });
  const a = total("atual");
  const b = total("anterior");
  const totais: Totais = {
    centavos: { atual: Number(a.centavos), anterior: Number(b.centavos) },
    pedidos: { atual: a.pedidos, anterior: b.pedidos },
    pedidosSalao: { atual: a.pedidos_salao, anterior: b.pedidos_salao },
  };
  const baldes = r.rows.filter((x) => x.b !== null);
  const valor = (serie: "atual" | "anterior", k: number) => Number(baldes.find((x) => x.serie === serie && x.b === k)?.centavos ?? 0);
  if (porHora) {
    // Das horas com venda (do período ou da comparação, mais a hora de agora); sem nenhuma venda, das 9h às 22h.
    const horas = baldes.map((x) => x.b!);
    if (horas.length && periodo === "hoje") horas.push(i.horaAgora);
    const de = horas.length ? Math.min(...horas) : 9;
    const ate = horas.length ? Math.max(...horas) : 22;
    const barras: BarraDoPainel[] = [];
    for (let h = de; h <= ate; h++)
      barras.push({ rotulo: `${h}h`, atual: periodo === "hoje" && h > i.horaAgora ? null : valor("atual", h), anterior: valor("anterior", h) });
    return { totais, origens, grafico: { tipo: "hora", barras, ate: periodo === "hoje" ? i.ate.toISOString() : null } };
  }
  const [ano, mes, dia] = i.diaDe.split("-").map(Number) as [number, number, number];
  const barras: BarraDoPainel[] = [];
  for (let k = 0; k < i.dias; k++) {
    const d = new Date(Date.UTC(ano, mes - 1, dia + k));
    barras.push({ rotulo: periodo === "mes" ? String(d.getUTCDate()) : `${DIA_CURTO[d.getUTCDay()]} ${d.getUTCDate()}`, atual: valor("atual", k), anterior: valor("anterior", k) });
  }
  return { totais, origens, grafico: { tipo: "dia", barras, ate: i.ate.toISOString() } };
}

/**
 * Tempo médio de preparo: de cada envio à cozinha (ticket) até o último item dele ficar pronto (o
 * primeiro "Pronto" que não foi desfeito), só dos tickets com tudo pronto. Item cancelado por inteiro
 * não conta (como no relatório dos tempos).
 */
async function tempoDePreparo(db: Banco, unidadeId: number, i: IntervalosDoPainel) {
  const r = await sql<{ serie: "atual" | "anterior"; segundos: number | null; medidos: number }>`
    SELECT s.serie, round(avg(extract(epoch FROM t.pronto_em - t.enviada_em)))::int AS segundos, count(t.ticket_id)::int AS medidos
    FROM ${series(i)} LEFT JOIN LATERAL (
      SELECT x.ticket_id, x.enviada_em, max(x.pronto_em) AS pronto_em
      FROM (
        SELECT t.id AS ticket_id, r.enviada_em,
          (SELECT min(e.em) FROM producao_item_evento e WHERE e.ticket_item_id = ti.id AND e.situacao = 'pronto'
             AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = e.id)) AS pronto_em
        FROM producao_ticket t
        JOIN pedido_rodada r ON r.id = t.rodada_id
        JOIN pedido p ON p.id = r.pedido_id
        JOIN producao_ticket_item ti ON ti.ticket_id = t.id
        JOIN pedido_item pi ON pi.id = ti.pedido_item_id
        CROSS JOIN LATERAL (SELECT coalesce(sum(c.quantidade), 0) AS cancelado FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id) c
        WHERE r.estado = 'enviada' AND r.enviada_em >= s.de AND r.enviada_em < s.ate AND p.unidade_id = ${unidadeId}
          AND pi.quantidade > c.cancelado
          AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id AND f.situacao = 'cancelado')
      ) x
      GROUP BY x.ticket_id, x.enviada_em
      HAVING bool_and(x.pronto_em IS NOT NULL)
    ) t ON true
    GROUP BY s.serie`.execute(db);
  const de = (serie: "atual" | "anterior") => r.rows.find((x) => x.serie === serie);
  return { atual: de("atual")?.segundos ?? null, anterior: de("anterior")?.segundos ?? null, medidos: de("atual")?.medidos ?? 0 };
}

/** Quem está no turno agora na loja: com o aplicativo aberto (sessão no turno) ou no tablet da cozinha. */
async function equipeAgora(db: Banco, unidadeId: number, agora: Date): Promise<NonNullable<PainelDeHoje["equipe"]>> {
  const r = await sql<{ usuario_id: number; nome: string; cargo: string; onde: "aparelho" | "estacao" }>`
    SELECT * FROM (
      SELECT DISTINCT ON (u.id) u.id AS usuario_id, u.nome, s.cargo_ativo AS cargo, 'aparelho' AS onde
      FROM sessao s JOIN usuario u ON u.id = s.usuario_id
      WHERE s.revogada_em IS NULL AND s.expira_em > ${agora}::timestamptz AND u.ativo AND s.cargo_ativo IS NOT NULL
        AND EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = u.id AND up.perfil_codigo = s.cargo_ativo
                      AND up.unidade_id = ${unidadeId} AND up.removido_em IS NULL)
        AND pessoa_no_turno(${unidadeId}, s.criada_em, s.turno_ate, ${agora}::timestamptz)
      ORDER BY u.id, s.criada_em DESC
    ) a
    UNION ALL
    SELECT u.id, u.nome, ep.cargo, 'estacao'
    FROM estacao_presenca ep JOIN estacao e ON e.id = ep.estacao_id JOIN usuario u ON u.id = ep.usuario_id
    WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND ep.saiu_em IS NULL AND ep.expira_em > ${agora}::timestamptz AND u.ativo`.execute(db);
  const vistos = new Set<number>();
  return r.rows
    .filter((x) => !vistos.has(x.usuario_id) && vistos.add(x.usuario_id))
    .map((x) => ({ usuarioId: x.usuario_id, nome: x.nome, cargo: NOME_DO_CARGO[x.cargo as Cargo] ?? x.cargo, onde: x.onde }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/**
 * Produtos ativos (fora os combos, como no painel de venda) sem nenhuma ficha técnica ativa: nem a do produto
 * nem a de um tamanho dele. Sem ficha o estoque não limita a venda e o sistema não sabe quando vai acabar.
 */
async function produtosSemFicha(db: Banco): Promise<Set<number>> {
  const r = await sql<{ id: number }>`
    SELECT p.id FROM produto p JOIN categoria c ON c.id = p.categoria_id
    WHERE p.ativo AND c.ativo AND NOT p.combo
      AND NOT EXISTS (SELECT 1 FROM ficha f WHERE f.ativo AND f.tipo = 'produto' AND f.produto_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM ficha f JOIN produto_tamanho t ON t.id = f.tamanho_id WHERE f.ativo AND f.tipo = 'tamanho' AND t.produto_id = p.id)`.execute(db);
  return new Set(r.rows.map((x) => x.id));
}

/** As pendências de quem está vendo, cada uma só com a ação que a tela de destino pede. */
async function pendencias(db: Banco, quem: Ator & { unidadeId: number }): Promise<PendenciaDoPainel[]> {
  const p = (a: Acao) => pode(quem.cargoAtivo, a);
  const lista: PendenciaDoPainel[] = [];
  const mais = (chave: string, n: number, texto: string, botao: string, caminho: string, situacao: PendenciaDoPainel["situacao"]) => {
    if (n > 0) lista.push({ chave, situacao, selo: situacao === "urgente" ? "Urgente" : "Atenção", texto, botao, caminho });
  };
  const verFechamentos = p("caixa.fechamentos_ver") && p("caixa.conferir");
  const verAutorizacoes = p("caixa.autorizar");
  const verEstoque = p("compras.gerenciar");

  if (verFechamentos) {
    // Fechamento com envelope esperando a recontagem (decisão 0069): sem a diferença, e a linha dos envelopes já pede a recontagem.
    // Os sócios (que veem a diferença) veem na hora o que passou da tolerância (H12), mesmo esperando a recontagem, mas só
    // quando já podem conferir: o caixa cego só pelo seguinte do terminal. Com o envelope do próprio caixa ou do anterior no
    // cofre, nem o sócio confere (a linha dos envelopes leva ao Cofre).
    const f = (await listarFechamentos(db, quem, { situacao: "para_conferir" })).filter(
      (x) =>
        x.diferencaCentavos !== null &&
        (x.situacao !== "esperando_recontagem" ||
          (Math.abs(x.diferencaCentavos) > x.toleranciaCentavos && x.motivoDaEspera !== null && CEGO_SO_PELO_SEGUINTE.includes(x.motivoDaEspera))),
    );
    for (const x of f.slice(0, LINHAS_POR_TIPO))
      lista.push({
        chave: `fechamento-${x.sessaoId}`,
        situacao: "urgente",
        selo: "Urgente",
        texto: `Fechamento do ${x.terminal} com ${x.diferencaCentavos! < 0 ? "falta" : "sobra"} de ${reais(Math.abs(x.diferencaCentavos!))}`,
        botao: "Conferir",
        caminho: "/fechamentos-do-caixa",
      });
    mais("fechamentos-mais", f.length - LINHAS_POR_TIPO, `Mais ${f.length - LINHAS_POR_TIPO} fechamento(s) para conferir`, "Conferir", "/fechamentos-do-caixa", "urgente");
  }

  if (verEstoque) {
    const itens = await itensParaRepor(db, quem);
    const graves = itens.filter((x) => x.situacao === "esgotado" || x.situacao === "emergencia");
    for (const x of graves.slice(0, LINHAS_POR_TIPO))
      lista.push({
        chave: `estoque-${x.itemId}-${x.area}`,
        situacao: x.situacao === "esgotado" ? "urgente" : "atencao",
        selo: x.situacao === "esgotado" ? "Urgente" : "Atenção",
        texto: x.situacao === "esgotado" ? `${x.nome}: acabou no estoque` : `${x.nome}: abaixo do mínimo`,
        botao: "Repor",
        caminho: "/estoque/compras",
      });
    const resto = itens.length - Math.min(graves.length, LINHAS_POR_TIPO);
    mais("estoque-mais", resto, `${resto} ${resto === 1 ? "item" : "itens"} do estoque para repor`, "Repor", "/estoque/compras", "atencao");
  }

  if (verFechamentos) {
    // Só a quantidade: a recontagem é cega (o valor do envelope nunca aparece aqui).
    const n = (await listarEnvelopes(db, quem, { situacao: "para_recontar" })).length;
    mais("envelopes", n, n === 1 ? "1 envelope para recontar" : `${n} envelopes para recontar`, "Recontar", "/cofre", "atencao");
  }

  if (verAutorizacoes) {
    const esperando = (await listarAutorizacoes(db, quem)).filter((x) => x.situacao === "esperando");
    const aprova = (CARGOS_QUE_LIBERAM as readonly string[]).includes(quem.cargoAtivo ?? "");
    for (const x of esperando.slice(0, LINHAS_POR_TIPO))
      lista.push({ chave: `autorizacao-${x.id}`, situacao: "atencao", selo: "Atenção", texto: `Autorização: ${x.resumo} (${x.terminal})`, botao: aprova ? "Aprovar" : "Ver", caminho: "/autorizacoes" });
    mais("autorizacoes-mais", esperando.length - LINHAS_POR_TIPO, `Mais ${esperando.length - LINHAS_POR_TIPO} autorização(ões) esperando`, aprova ? "Aprovar" : "Ver", "/autorizacoes", "atencao");
  }

  // Alertas urgentes ainda não vistos (os que já têm linha acima não se repetem).
  const linhaPropria = { fechamentos: verFechamentos, autorizacoes: verAutorizacoes, estoque: verEstoque };
  const coberto = (tipo: string) => !!ALERTA_COBERTO[tipo] && linhaPropria[ALERTA_COBERTO[tipo]!];
  // A caixa de avisos já vem só com o que o cargo abre (a mesma regra da central de alertas, parte 3).
  const alertas = (await caixaDeAvisos(db, quem)).filter((a) => a.prioridade === "urgente" && a.situacao === "novo" && !coberto(a.tipo));
  // O texto vem com o contador das vezes agrupadas no fim (TEXTO_DO_AVISO): encurta só o texto gravado e mantém o contador
  // (4ª rodada da revisão do PR 357: o aviso de sócio investidor passa de 140 letras e o corte levava o contador junto).
  const curto = (a: (typeof alertas)[number]) => {
    const gravado = a.texto.slice(0, a.texto.length - a.contador.length);
    return (gravado.length > 140 ? `${gravado.slice(0, 137)}...` : gravado) + a.contador;
  };
  for (const a of alertas.slice(0, LINHAS_POR_TIPO))
    lista.push({ chave: `aviso-${a.id}`, situacao: "urgente", selo: "Urgente", texto: curto(a), botao: "Ver", caminho: "/avisos" });
  mais("avisos-mais", alertas.length - LINHAS_POR_TIPO, `Mais ${alertas.length - LINHAS_POR_TIPO} alerta(s) urgente(s)`, "Ver", "/avisos", "urgente");

  const peso = { urgente: 0, atencao: 1, info: 2 } as const;
  return lista.map((x, k) => ({ x, k })).sort((a, b) => peso[a.x.situacao] - peso[b.x.situacao] || a.k - b.k).map(({ x }) => x);
}

const esquema = z.object({ periodo: z.string().optional() }).strict();

/**
 * Monta a tela Hoje para quem usa a gestão inteira (sócios, administrador, gerente e supervisor).
 * `opcoes.agora` só para testes (o instante de "agora"; sem ele, o relógio do banco).
 */
export async function painelDeHoje(db: Banco, ator: Ator | null, dados: unknown = {}, opcoes: { agora?: Date } = {}): Promise<PainelDeHoje> {
  const recusar = async (motivo: string) => {
    await auditar(db, { usuarioId: ator?.usuarioId ?? null, acao: "painel.hoje", resultado: "recusado", detalhes: { motivo, cargoAtivo: ator?.cargoAtivo ?? null }, ip: ator?.ip ?? null });
  };
  if (!ator) {
    // Sem sessão: até 20 recusas a cada 10 minutos (Portão 3).
    await auditarSemQuem(db, { usuarioId: null, acao: "painel.hoje", resultado: "recusado", detalhes: { motivo: "sem_sessao", cargoAtivo: null }, ip: null });
    throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  }
  if (ator.segundoFator === "pendente") {
    await recusar("segundo_fator_pendente");
    throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
  }
  if (!usaMenuAgrupado(ator.cargoAtivo)) {
    await recusar("cargo");
    throw new ErroDeRegra("sem_permissao", "Seu cargo não permite esta tela.");
  }
  if (!ator.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const quem = { ...ator, unidadeId: ator.unidadeId };
  const d = esquema.safeParse(dados ?? {});
  if (!d.success || (d.data.periodo !== undefined && !ehPeriodoDoPainel(d.data.periodo))) throw new ErroDeRegra("dados_invalidos", "Período inválido.");
  const periodo: PeriodoDoPainel = (d.data.periodo as PeriodoDoPainel | undefined) ?? "hoje";
  // O mês é faturamento: quem não tem é recusado (e fica na auditoria), como na tela de Faturamento.
  if (periodo === "mes") await exigir(db, quem, acaoDoDinheiro("mes"), { tipo: "painel" });

  const p = (a: Acao) => pode(quem.cargoAtivo, a);
  const agora = opcoes.agora ?? (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  const i = await intervalosDoPainel(db, quem.unidadeId, periodo, agora);
  const verDinheiro = p(acaoDoDinheiro(periodo));
  const verPedidos = p("pedidos.ver_todos");
  const soSalao = quem.cargoAtivo === "supervisor";
  const verProducao = p("producao.ver");

  // Os blocos não dependem uns dos outros: lidos ao mesmo tempo (cada um só se o cargo pode ver).
  const [vendasLidas, linhasDeVenda, semFicha, preparo, precisa, fila, caixas, equipe, sorveteria] = await Promise.all([
    verDinheiro || verPedidos ? vendasDoPeriodo(db, quem.unidadeId, periodo, i) : null,
    verProducao ? painelDeVenda(db, quem) : null,
    verProducao ? produtosSemFicha(db) : null,
    verProducao ? tempoDePreparo(db, quem.unidadeId, i) : null,
    pendencias(db, quem),
    verProducao ? lerCenario(db, quem.unidadeId) : null,
    p("caixa.fechamentos_ver") ? caixasAbertos(db, quem) : null,
    p("usuarios.ver") ? equipeAgora(db, quem.unidadeId, agora) : null,
    // A sorveteria (decisão 0046): resultado é financeiro, só para quem vê o faturamento (o gerente não sócio, não).
    p("faturamento.ver") ? resultadoDaSorveteria(db, quem, { de: i.diaDe, ate: i.diaAte }) : null,
  ]);
  const totais = vendasLidas?.totais ?? null;
  const vendas =
    verDinheiro && totais
      ? {
          totalCentavos: totais.centavos,
          ticketMedioCentavos: { atual: ticketMedio(totais.centavos.atual, totais.pedidos.atual), anterior: ticketMedio(totais.centavos.anterior, totais.pedidos.anterior) },
        }
      : null;
  const pedidos = verPedidos && totais ? { ...(soSalao ? totais.pedidosSalao : totais.pedidos), soSalao } : null;
  const origens =
    vendasLidas && (verDinheiro || verPedidos)
      ? vendasLidas.origens
          .filter((o) => !soSalao || o.origem !== "delivery")
          .map((o): LinhaDaOrigem => ({ origem: o.origem, nome: NOME_DA_ORIGEM_DO_PAINEL[o.origem], pedidos: verPedidos ? o.pedidos : null, valorCentavos: verDinheiro ? o.centavos : null }))
      : null;
  const aVenda = linhasDeVenda
    ? {
        aVenda: linhasDeVenda.filter((l) => vendavel(l.situacao)).length,
        total: linhasDeVenda.length,
        acabando: linhasDeVenda.filter((l) => l.situacao === "ultimas").length,
        semFicha: linhasDeVenda.filter((l) => semFicha?.has(l.produtoId)).length,
        foraDoHorario: linhasDeVenda.filter((l) => l.situacao === "fora_do_horario").length,
        esgotados: linhasDeVenda.filter((l) => l.situacao === "esgotado" || l.situacao === "acabou").length,
      }
    : null;

  return {
    periodo,
    periodos: periodosDoCargo(quem.cargoAtivo),
    agora: agora.toISOString(),
    fuso: i.fuso,
    comparacao: periodo === "hoje" || periodo === "ontem" ? diaPassado(i.dowAnterior) : periodo === "7dias" ? "7 dias antes" : "mês passado",
    vendas,
    pedidos,
    origens,
    preparo,
    aVenda,
    grafico: verDinheiro && vendasLidas ? vendasLidas.grafico : null,
    precisa,
    cozinha: fila ? filaNoCenario(fila).tipos.map((t) => ({ tipoId: t.tipoId, nome: t.nome, area: t.area, pedidos: t.pedidos, esperaS: t.esperaS })) : null,
    caixas: caixas ? caixas.map((c) => ({ sessaoId: c.sessaoId, terminal: c.terminal, operador: c.operador, abertaEm: c.abertaEm })) : null,
    equipe,
    acoesRapidas: acoesRapidasDoCargo(quem.cargoAtivo),
    sorveteria: sorveteria
      ? {
          totalCentavos: sorveteria.totalCentavos,
          atendimentos: sorveteria.atendimentos,
          ticketMedioCentavos: sorveteria.ticketMedioCentavos,
          diasLancados: sorveteria.dias.filter((x) => x.versoes.length > 0).length,
          faltam: sorveteria.faltam,
          ultimo: sorveteria.ultimo,
          podeLancar: p("sorveteria.lancar"),
        }
      : null,
  };
}
