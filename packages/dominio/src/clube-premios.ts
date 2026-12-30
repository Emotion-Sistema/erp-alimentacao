/**
 * Prêmios, troca de pontos e presentes do Clube E-MOTION (S12, RC-21; parte 4 da decisão 0072; migração 0095). Pontos são
 * dinheiro: quem grava a troca, a troca desfeita e os presentes é o BANCO (gatilhos e funções conferidas):
 *   - no "Pagar", o prêmio entra no pedido como item comum (o produto, 1 unidade, no preço do cardápio do delivery) e os
 *     pontos da versão do prêmio que vale agora saem na mesma transação ("preço do dia"); o "vale o maior" vale só sobre os
 *     itens pagos;
 *   - o pedido que não chega a ser feito devolve os pontos; o pedido feito e depois devolvido não (H17);
 *   - os presentes em pontos (boas-vindas no primeiro pedido pago; "sentimos sua falta" pelo worker; desde 24/12/2026 a
 *     cortesia de aniversário só quando pedida, clube_cortesia_pedir), só com o presente ligado por um sócio;
 *   - a troca só em pedido de retirada (responsável, 24/12/2026: "troca só na loja"; o banco recusa a entrega, migração 0098).
 * A gestão muda prêmios, presentes e o valor de referência do ponto com `clube.gerenciar` (só sócios e programador).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { vendavel } from "./cardapio-comum";
import { saldoParaTrocar } from "./clube-pontos";
import { textoDosPontos } from "./clube-pontos-comum";
import {
  PREMIOS_POR_PEDIDO,
  PREMIOS_SO_NA_LOJA,
  regrasDosPremios,
  sugestaoDePontos,
  TEXTO_SEM_PREMIOS,
  valorDosPontos,
  type PremioNaLoja,
  type PremioNoPedido,
  type PremiosDaConta,
  type PresenteLigado,
} from "./clube-premios-comum";
import { calcularDisponibilidade, premiosAlemDaRegraDas3 } from "./disponibilidade";
import type { FormaDeReceber } from "./loja-online-comum";
import { ErroDeRegra } from "./erros";
import { calcularPrecoDoItem } from "./preco-do-item";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";

export * from "./clube-premios-comum";

/** A versão de um prêmio (a que vale agora é a última). */
type VersaoDoPremio = { versaoId: number; premioId: number; nome: string; descricao: string | null; pontos: number; produtoId: number | null; ativo: boolean };

/** As versões que valem agora de todos os prêmios (a loja lê só as versões; nunca o autor). */
export async function premiosVigentes(db: Banco): Promise<VersaoDoPremio[]> {
  return (
    await sql<{ id: number; premio_id: number; nome: string; descricao: string | null; pontos: number; produto_id: number | null; ativo: boolean }>`
      SELECT DISTINCT ON (v.premio_id) v.id, v.premio_id, v.nome, v.descricao, v.pontos, v.produto_id, v.ativo
      FROM clube_premio_versao v ORDER BY v.premio_id, v.id DESC`.execute(db)
  ).rows.map((v) => ({ versaoId: v.id, premioId: v.premio_id, nome: v.nome, descricao: v.descricao, pontos: v.pontos, produtoId: v.produto_id, ativo: v.ativo }));
}

/** Os presentes ligados em pontos agora (para as regras na loja). Com o Clube desligado, nenhum. */
export async function presentesLigados(db: Banco): Promise<PresenteLigado[]> {
  if (!(await clubeLigado(db))) return [];
  const ordem = ["boas_vindas", "aniversario", "sentimos_falta"];
  return (
    await sql<{ tipo: PresenteLigado["tipo"]; valor: number; validade_dias: number; dias_sem_pedir: number | null }>`
      SELECT tipo, valor, validade_dias, dias_sem_pedir FROM clube_presente WHERE ligado AND beneficio = 'pontos' AND valor IS NOT NULL`.execute(db)
  ).rows
    .sort((a, b) => ordem.indexOf(a.tipo) - ordem.indexOf(b.tipo))
    .map((p) => ({ tipo: p.tipo, pontos: p.valor, validadeDias: p.validade_dias, diasSemPedir: p.dias_sem_pedir }));
}

async function clubeLigado(db: Banco): Promise<boolean> {
  return (await sql<{ ligado: boolean }>`SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()`.execute(db)).rows[0]?.ligado === true;
}

const unidadeDaLoja = async (db: Banco) => {
  const u = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "A loja online ainda não está pronta.");
  return u.id;
};

/** Mensagens sem número de estoque (a mesma ideia da revisão do carrinho). */
export const PREMIO_FORA_DO_CARDAPIO = "Este prêmio não está disponível agora.";
export const PREMIO_ACABOU = "O produto deste prêmio acabou por hoje.";
export const PREMIO_NAO_EXISTE = "Este prêmio não existe mais.";

/**
 * Cada prêmio ativo com produto: o preço do produto no cardápio do delivery (sem escolha: 1 unidade do produto como ele é)
 * e se está à venda agora. Prêmio sem produto não sai na loja (H46). Os que não dão agora vêm com o motivo.
 */
async function situacaoDosPremios(db: Banco, unidadeId: number, versoes: VersaoDoPremio[]) {
  const ativos = versoes.filter((v) => v.ativo && v.produtoId !== null);
  const ids = [...new Set(ativos.map((v) => v.produtoId!))];
  const noCardapio = new Set(
    ids.length
      ? (
          await sql<{ id: number }>`SELECT p.id FROM produto p JOIN categoria c ON c.id = p.categoria_id WHERE p.id = ANY(${ids}::int[]) AND p.ativo AND c.ativo`.execute(db)
        ).rows.map((r) => r.id)
      : [],
  );
  const disp = ids.length ? await calcularDisponibilidade(db, { unidadeId, canal: "delivery", produtoIds: [...noCardapio], publico: true, cadaAdicionalUmaVez: true }) : new Map();
  const saida = new Map<number, { versao: VersaoDoPremio; valorCentavos: number | null; problema: string | null }>();
  for (const v of ativos) {
    if (!noCardapio.has(v.produtoId!)) {
      saida.set(v.premioId, { versao: v, valorCentavos: null, problema: PREMIO_FORA_DO_CARDAPIO });
      continue;
    }
    let valor: number | null = null;
    try {
      const preco = await calcularPrecoDoItem(db, v.produtoId!, "delivery", {});
      // Combo ou produto que pede escolha (tamanho obrigatório): não serve de prêmio sem escolha.
      valor = preco.combo.length || preco.adicionais.length || preco.unitarioCentavos <= 0 ? null : preco.unitarioCentavos;
    } catch (e) {
      if (!(e instanceof ErroDeRegra)) throw e;
    }
    if (valor === null) {
      saida.set(v.premioId, { versao: v, valorCentavos: null, problema: PREMIO_FORA_DO_CARDAPIO });
      continue;
    }
    const d = disp.get(v.produtoId!);
    saida.set(v.premioId, { versao: v, valorCentavos: valor, problema: d && !vendavel(d.situacao) ? PREMIO_ACABOU : null });
  }
  return saida;
}

/**
 * Os prêmios para a tela "Sua conta" (só para membro ativo; quem saiu do Clube não troca). Com o Clube desligado, sem
 * troca. Os presentes ligados entram nas regras.
 */
export async function premiosDaConta(db: Banco, membro: boolean): Promise<PremiosDaConta | null> {
  if (!membro) return null;
  const ligado = await clubeLigado(db);
  const regras = regrasDosPremios(await presentesLigados(db));
  if (!ligado) return { podeTrocar: false, premios: [], regras };
  const s = await situacaoDosPremios(db, await unidadeDaLoja(db), await premiosVigentes(db));
  const premios: PremioNaLoja[] = [...s.values()]
    .filter((x) => x.problema !== PREMIO_FORA_DO_CARDAPIO)
    .sort((a, b) => a.versao.pontos - b.versao.pontos || a.versao.nome.localeCompare(b.versao.nome, "pt-BR") || a.versao.premioId - b.versao.premioId)
    .map((x) => ({ id: x.versao.premioId, nome: x.versao.nome, descricao: x.versao.descricao, pontos: x.versao.pontos, disponivel: x.problema === null, motivo: x.problema }));
  return { podeTrocar: true, premios, regras: premios.length ? regras : [TEXTO_SEM_PREMIOS, ...regras] };
}

/** O que o carrinho manda para trocar: só o id de cada prêmio (1 unidade cada; o preço e os pontos são do servidor). */
export const esquemaPremiosDoCarrinho = z
  .array(z.object({ premioId: z.number({ error: "Prêmio inválido." }).int("Prêmio inválido.").positive("Prêmio inválido.").max(2_147_483_647, "Prêmio inválido.") }, { error: "Prêmio inválido." }).strict(), {
    error: "Prêmios em formato inválido.",
  })
  .max(PREMIOS_POR_PEDIDO, `No máximo ${PREMIOS_POR_PEDIDO} prêmios por pedido.`);

/** Um prêmio do pedido, para o "Pagar" gravar (a versão e o produto ficam só no servidor). */
export type PremioParaGravar = PremioNoPedido & { versaoId: number; produtoId: number };

/**
 * A troca na revisão do carrinho (e de novo no "Pagar", dentro da transação, sob a trava das regras): cada prêmio pedido
 * com a versão que vale agora, o preço do produto e os pontos; e o que impede trocar (sem conta, não é membro, Clube
 * desligado, saldo que não cobre). Não grava nada.
 */
export async function premiosDoPedido(
  db: Banco,
  contaId: number | null,
  pedidos: { premioId: number }[],
  unidadeId: number,
  receber: FormaDeReceber,
  /** Os itens do carrinho: a regra das 3 soma o prêmio a eles (decisão 0066, adendo de 26/12/2026). */
  itens: readonly { produtoId: number; quantidade: number }[] = [],
): Promise<{ linhas: PremioParaGravar[]; pontos: number; centavos: number; saldo: number | null; impedimentos: string[] }> {
  const vazio = { linhas: [], pontos: 0, centavos: 0, saldo: null, impedimentos: [] };
  if (!pedidos.length) return vazio;
  // Responsável, 24/12/2026: "troca só na loja". A troca nunca vai em pedido entregue pela empresa (o banco recusa também,
  // loja_pedido_confere_resgate, 0098).
  if (receber !== "retirada") return { ...vazio, impedimentos: [PREMIOS_SO_NA_LOJA] };
  const impedimentos: string[] = [];
  const membro = contaId === null ? null : ((await sql<{ id: number | null }>`SELECT clube_membro_ativo(${contaId}) AS id`.execute(db)).rows[0]?.id ?? null);
  if (contaId === null || membro === null) return { ...vazio, impedimentos: [PREMIO_SO_PARA_MEMBRO] };
  if (!(await clubeLigado(db))) return { ...vazio, impedimentos: [PREMIO_CLUBE_DESLIGADO] };
  const s = await situacaoDosPremios(db, unidadeId, await premiosVigentes(db));
  const linhas: PremioParaGravar[] = pedidos.map((p) => {
    const x = s.get(p.premioId);
    if (!x) return { premioId: p.premioId, nome: "Prêmio", pontos: 0, valorCentavos: 0, problema: PREMIO_NAO_EXISTE, versaoId: 0, produtoId: 0 };
    return {
      premioId: p.premioId,
      nome: x.versao.nome,
      pontos: x.versao.pontos,
      valorCentavos: x.valorCentavos ?? 0,
      problema: x.problema,
      versaoId: x.versao.versaoId,
      produtoId: x.versao.produtoId!,
    };
  });
  // A regra das 3: o prêmio é uma unidade a mais do produto, somada aos itens do carrinho.
  const validos = linhas.flatMap((l, k) => (l.problema ? [] : [{ produtoId: l.produtoId, k }]));
  for (const n of await premiosAlemDaRegraDas3(db, { unidadeId, canal: "delivery", itens, premios: validos })) linhas[validos[n]!.k]!.problema = PREMIO_ACABOU;
  if (linhas.some((l) => l.problema)) impedimentos.push("Tire do carrinho o prêmio que não está disponível.");
  const pontos = linhas.reduce((t, l) => t + (l.problema ? 0 : l.pontos), 0);
  const centavos = linhas.reduce((t, l) => t + (l.problema ? 0 : l.valorCentavos), 0);
  const saldo = await saldoParaTrocar(db, contaId);
  if (saldo < 0) impedimentos.push(PREMIO_SALDO_NEGATIVO);
  else if (pontos > saldo) impedimentos.push(premioSemSaldo(saldo, pontos));
  return { linhas, pontos, centavos, saldo, impedimentos };
}

export const PREMIO_SO_PARA_MEMBRO = "Para trocar pontos por prêmio, entre na sua conta do Clube E-MOTION.";
export const PREMIO_CLUBE_DESLIGADO = "A troca de pontos não está disponível agora.";
export const PREMIO_SALDO_NEGATIVO = "Seu saldo de pontos está negativo: os próximos pontos que você ganhar cobrem a diferença, e depois dá para trocar.";
export const premioSemSaldo = (saldo: number, pontos: number) => `Seus pontos não dão para esta troca: você tem ${textoDosPontos(saldo)} e a troca pede ${textoDosPontos(pontos)}.`;
/** O banco recusou a troca no "Pagar" (outro pedido gastou os pontos, ou o prêmio mudou no meio): nada gravado nem cobrado. */
export const TROCA_MUDOU_AGORA = "Seus pontos ou o prêmio mudaram agora. Confira o pedido e toque em Pagar de novo.";
/** A recusa do banco à troca (o saldo, os itens de prêmio ou a versão). */
export const trocaRecusada = (e: unknown): boolean =>
  !!e &&
  typeof e === "object" &&
  (e as { code?: unknown }).code === "23514" &&
  /^(Troca de pontos do Clube que não confere|Item de prêmio do Clube que não confere|Troca por prêmio do Clube que não confere|Item de prêmio do Clube no desconto do convênio)/.test(String((e as { message?: unknown }).message));

/** A recusa do banco ao pedido online de entrega com prêmio (loja_pedido_confere_resgate, 0098). */
export const premioNaEntregaRecusado = (e: unknown): boolean =>
  !!e && typeof e === "object" && (e as { code?: unknown }).code === "23514" && (e as { hint?: unknown }).hint === "premio_so_na_loja";

/**
 * Grava os itens de prêmio no pedido, no "Pagar" (dentro da transação, depois dos itens pagos e antes da reserva): o item
 * comum do produto (1 unidade, sem escolha) com o preço do cardápio do delivery gravado, e a linha da troca com a versão e
 * os pontos. O banco confere cada um.
 */
export async function gravarItensDePremio(
  trx: Banco,
  pedidoId: number,
  linhas: PremioParaGravar[],
  inserir: (produtoId: number) => Promise<{ itemId: number }>,
): Promise<void> {
  for (const l of linhas) {
    const { itemId } = await inserir(l.produtoId);
    const preco = await calcularPrecoDoItem(trx, l.produtoId, "delivery", {});
    if (preco.unitarioCentavos !== l.valorCentavos) throw new ErroDeRegra("conflito", "O preço mudou agora. Confira o pedido e toque em Pagar de novo.");
    await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos}, preco = ${JSON.stringify(preco)}::jsonb
      WHERE id = ${itemId}`.execute(trx);
    await sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
      VALUES (${itemId}, ${pedidoId}, ${l.premioId}, ${l.versaoId}, ${l.pontos}, ${l.valorCentavos})`.execute(trx);
  }
}

// ---------------------------------------------------------------- presentes (worker)

/** Contas por volta do worker no presente "sentimos sua falta" (o aniversário não é mais do worker desde 24/12/2026). */
export const CONTAS_POR_VOLTA_DOS_PRESENTES = 500;

/** Uma volta dos presentes que falhou em todas as contas tentadas (nenhum presente entrou): a tarefa do worker termina como falha. */
export class PresentesDoClubeFalharam extends Error {
  constructor(
    readonly falhas: number,
    readonly codigos: string[],
  ) {
    super(`Nenhum presente do Clube entrou nesta volta: ${falhas} conta(s) com erro (códigos ${codigos.join(", ")}).`);
    this.name = "PresentesDoClubeFalharam";
  }
}

/** O código do erro do banco (SQLSTATE), sem a mensagem (que pode ter dado da conta); fora do banco, "desconhecido". */
function codigoDoErro(erro: unknown): string {
  const c = (erro as { code?: unknown } | null)?.code;
  return typeof c === "string" && /^[0-9A-Z]{5}$/.test(c) ? c : "desconhecido";
}

/**
 * Os presentes do worker (de hora em hora): o banco escolhe quem pode receber (sem travar nada) e o worker dá o presente UMA
 * conta por vez, cada uma na sua transação (migração 0210; revisão do PR 752, L2). Assim a conta fica travada só o tempo do
 * próprio presente, sempre por último na ordem única das travas (a cobrança, o pedido, o estoque, a fatura do convênio e a
 * conta do Clube): um cancelamento da mesma conta espera no máximo uma conta, não a volta inteira.
 * - A lista vem em partes de `limite` contas e continua a partir da última conta tentada, até acabar (revisão do PR 762, L1):
 *   uma conta que dá erro sempre não fica na frente das outras para sempre.
 * - Um erro numa conta não para as outras. O registro leva só a quantidade e os códigos dos erros (SQLSTATE), sem dado pessoal
 *   (L2). Se houve falha e nenhum presente entrou, a volta termina como falha (`PresentesDoClubeFalharam`), para o worker
 *   registrar a tarefa como falha.
 * Devolve quantos entraram.
 */
export async function darPresentesDoClube(
  db: Banco,
  limite = CONTAS_POR_VOLTA_DOS_PRESENTES,
  registrar: (falhas: number, codigos: string[]) => void = (falhas, codigos) =>
    console.error(JSON.stringify({ nivel: "erro", mensagem: "presentes do Clube que falharam nesta volta", falhas, codigos })),
): Promise<number> {
  let n = 0;
  let falhas = 0;
  const codigos = new Set<string>();
  let depoisDe: number | null = null;
  for (;;) {
    const contas: { conta_id: number; ref: string }[] = (
      await sql<{ conta_id: number; ref: string }>`SELECT conta_id, ref FROM clube_presentes_candidatas(${limite}, NULL, ${depoisDe})`.execute(db)
    ).rows;
    if (contas.length === 0) break;
    for (const c of contas) {
      depoisDe = c.conta_id;
      try {
        // Um comando só: a sua própria transação (a trava da conta sai no fim dele).
        const r = (await sql<{ ok: boolean }>`SELECT clube_presente_sentimos_falta_dar(${c.conta_id}, ${c.ref}) AS ok`.execute(db)).rows[0]!;
        if (r.ok) n++;
      } catch (erro) {
        falhas++;
        codigos.add(codigoDoErro(erro));
      }
    }
    if (contas.length < limite) break;
  }
  if (falhas) {
    const lista = [...codigos].sort();
    registrar(falhas, lista);
    if (n === 0) throw new PresentesDoClubeFalharam(falhas, lista);
  }
  return n;
}

// ---------------------------------------------------------------- gestão

/** O que a aba "Pontos e prêmios" mostra além das regras: o valor de referência e quanto os pontos em aberto valem. */
export type PontosNaGestao = {
  /** O valor de referência de 1 ponto, em centésimos de centavo (500 = R$ 0,05); nulo: vazio (ninguém preencheu). */
  referencia: number | null;
  referenciaPor: string | null;
  referenciaEm: string | null;
  /** Pontos em aberto de todos (soma dos saldos positivos das contas não apagadas). Só o número, nunca de quem (H41). */
  pontosEmAberto: number;
  /** Quanto eles valem pelo valor de referência (centavos); nulo sem referência. */
  valorEmAbertoCentavos: number | null;
  /** O preço no delivery (centavos) e a sugestão de pontos de cada produto ativo (só sugestão; os sócios decidem). */
  precos: { produtoId: number; precoCentavos: number; sugestao: number | null }[];
  /**
   * Quem vê veio com os valores em dinheiro (só `clube.gerenciar`: sócios e programador; revisão do PR 385, item 5). Para
   * quem só tem `clube.ver` (gerente, administrador), a referência, quem gravou, o valor em aberto e os preços vêm vazios:
   * dado financeiro (como o "gerente sem financeiro" da decisão 0041). Os pontos em aberto (só o número) vêm para todos.
   */
  financeiro: boolean;
};

/**
 * Quem vê o dinheiro dos pontos (o valor de referência, o valor em aberto e os preços): só quem muda o Clube
 * (`clube.gerenciar`: sócios e programador; revisão do PR 385, item 5). A mesma regra vale na tela (verClube) e na
 * auditoria (a gravação do valor de referência, alvo `clube_ponto_referencia`).
 */
export function veDinheiroDoClube(cargoAtivo: string | null | undefined): boolean {
  return pode(cargoAtivo, "clube.gerenciar");
}

/** `financeiro`: falso para quem não tem `clube.gerenciar` (nada de dinheiro na resposta). */
export async function pontosNaGestao(db: Banco, financeiro = true): Promise<PontosNaGestao> {
  // A referência em centésimos de centavo, inteira, pelo próprio banco (decimal exato; nada de float aqui).
  const r = (
    await sql<{ centesimos: number | null; por: string | null; em: Date | null }>`
      SELECT (r.valor_centavos * 100)::int AS centesimos, u.nome AS por, r.em FROM clube_ponto_referencia r JOIN usuario u ON u.id = r.por ORDER BY r.id DESC LIMIT 1`.execute(db)
  ).rows[0];
  const referencia = r?.centesimos ?? null;
  const aberto = (
    await sql<{ n: string }>`
      SELECT coalesce(sum(s.saldo), 0)::text AS n FROM (
        SELECT m.conta_id, sum(m.pontos) AS saldo FROM clube_ponto_movimento m
        WHERE NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = m.conta_id)
        GROUP BY m.conta_id HAVING sum(m.pontos) > 0) s`.execute(db)
  ).rows[0]!;
  const pontosEmAberto = Number(aberto.n);
  // O preço do delivery de 1 unidade sem escolha (a mesma regra que o banco confere no item, loja_preco_do_item, 0078):
  // nulo quando o produto pede escolha (tamanho) ou é combo, que não servem de prêmio.
  const precos: PontosNaGestao["precos"] = (
    await sql<{ id: number; preco: string | null }>`
      SELECT p.id, loja_preco_do_item(p.id, '{}'::jsonb)::text AS preco FROM produto p JOIN categoria c ON c.id = p.categoria_id
      WHERE p.ativo AND c.ativo AND NOT p.combo ORDER BY p.id`.execute(db)
  ).rows
    .filter((p) => p.preco !== null && Number(p.preco) > 0)
    .map((p) => ({ produtoId: p.id, precoCentavos: Number(p.preco), sugestao: sugestaoDePontos(Number(p.preco), referencia) }));
  if (!financeiro) return { referencia: null, referenciaPor: null, referenciaEm: null, pontosEmAberto, valorEmAbertoCentavos: null, precos: [], financeiro: false };
  return {
    referencia,
    referenciaPor: referencia !== null ? (r?.por ?? null) : null,
    referenciaEm: referencia !== null && r?.em ? new Date(r.em).toISOString() : null,
    pontosEmAberto,
    valorEmAbertoCentavos: valorDosPontos(pontosEmAberto, referencia),
    precos,
    financeiro: true,
  };
}

const esquemaReferencia = z
  .object(
    {
      /** Centésimos de centavo (500 = R$ 0,05 por ponto); nulo: esvazia. */
      referencia: z.number({ error: "Valor de referência inválido." }).int("Valor de referência inválido.").min(1, "Valor de referência inválido.").max(10_000_000, "Valor de referência de no máximo R$ 1.000,00 por ponto.").nullable(),
    },
    { error: "Valor de referência em formato inválido." },
  )
  .strict();

/**
 * O valor de referência do ponto (H14): só os sócios e o programador (`clube.gerenciar`). Cada gravação é uma linha nova
 * (quem e quando), e vai para a auditoria com o antes e o depois. Não muda nenhum ponto nem prêmio.
 */
export async function salvarReferenciaDoPonto(db: Banco, ator: Ator | null, dados: unknown): Promise<PontosNaGestao> {
  const quem = await exigir(db, ator, "clube.gerenciar", { tipo: "clube_ponto_referencia" });
  const p = esquemaReferencia.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext('clube_ponto_referencia'))`.execute(trx);
    // Tudo em centésimos de centavo, inteiros; a divisão por 100 é do banco, em decimal exato (revisão do PR 385, item 8).
    const antes = (await sql<{ c: number | null }>`SELECT (valor_centavos * 100)::int AS c FROM clube_ponto_referencia ORDER BY id DESC LIMIT 1`.execute(trx)).rows[0]?.c ?? null;
    const depois = p.data.referencia;
    if (antes === depois) return;
    await sql`INSERT INTO clube_ponto_referencia (valor_centavos, por) VALUES (${depois}::numeric / 100, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "clube.gerenciar",
      resultado: "permitido",
      alvoTipo: "clube_ponto_referencia",
      alvoId: 1,
      detalhes: { operacao: "alterar", antes, depois },
      ip: quem.ip,
    });
  });
  return pontosNaGestao(db, true);
}
