/**
 * Clube E-MOTION, parte 5b (decisão 0072; H20, H43, H71, H73, H78 e H98 a H109; migração 0106): o Clube na mesa e no balcão.
 * Ajuste 5c (migração 0111; H109 aprovada pelo responsável em 25/12/2026 com o teto de 2; H150 a H155): só 2 comandas por dia
 * por conta ganham pontos; da 3ª em diante o membro fica identificado sem pontos e os sócios são avisados.
 *
 * - Identificar (H98): o membro abre "Sua conta" no app e toca "Mostrar meu código do Clube": 6 números, que valem 5
 *   minutos e servem uma vez. O atendente (ou o caixa) digita o código na comanda. Nada de CPF, telefone ou nome digitado:
 *   o código é a única porta (a lista de membros nunca aparece na tela). Sem celular, não identifica (H103).
 * - Na comanda identificada: o primeiro nome e o alerta de alergia (só os nomes, RC-21 §5a); os pontos entram quando o caixa
 *   marca a conta paga (o mesmo extrato, H43; o banco confere; reaberta, sai por compensatório); a troca de pontos por prêmio
 *   e a cortesia de aniversário lançadas pelo atendente a pedido do cliente (H73, consumo na loja, H78); "para outra pessoa"
 *   num item (H100). O desconto do Clube não entra: é o desconto do aplicativo (H99).
 * - "Só o caixa marca Pago" continua: nada aqui recebe ou marca pagamento.
 * - Cada ação confere a permissão (`clube.identificar_na_comanda` ou `clube.atender_na_comanda`), a unidade do pedido e fica
 *   na auditoria. O banco confere de novo (funções da 0106).
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { contaDaSessao } from "./cliente-conta";
import { textoDoAlertaDeAlergia } from "./clube-membro-comum";
import { COMANDAS_COM_PONTOS_POR_DIA, TEXTO_DO_CLUBE_COM_O_ATENDENTE } from "./clube-membros-comum";
import { premiosVigentes } from "./clube-premios";
import { CORTESIA_FORA_DA_SEMANA, CORTESIA_INDISPONIVEL, CORTESIA_JA_PEDIDA, CORTESIA_SEM_PEDIDO_PAGO } from "./clube-premios-comum";
import { ErroDeRegra } from "./erros";
import { criarAlerta } from "./avisos";
import { reservarParaDevolver, reservarTentativa } from "./limite-tentativa";
import { validar } from "./loja-online-esquemas";
import { inserirItem, travarPedido } from "./pedidos";
import { CARGOS, pode, type Acao } from "./permissoes";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
const id = (rotulo: string) => z.number({ error: `${rotulo} não encontrado.` }).int(`${rotulo} não encontrado.`).positive(`${rotulo} não encontrado.`).max(MAIOR_ID, `${rotulo} não encontrado.`);

/** Minutos que o código do Clube vale (o banco põe o prazo; aqui só para a tela). */
export const MINUTOS_DO_CODIGO = 5;
/** Tetos (H104): o membro pede até 10 códigos por hora; quem digita erra até 10 vezes em 10 minutos, e a unidade 60 por hora. */
export const LIMITES_DA_COMANDA = { codigosPorHora: 10, errosPorPessoa10min: 10, errosPorUnidadeHora: 60 } as const;

export const CODIGO_INVALIDO = "Código do Clube inválido ou vencido. Peça ao cliente para abrir \"Sua conta\" no app e mostrar o código de novo.";
export const COMANDA_JA_IDENTIFICADA = "Esta comanda já tem um membro do Clube.";
export const COMANDA_FECHADA_PARA_O_CLUBE = "A conta desta comanda já foi paga ou fechada: o Clube não entra mais nela.";
export const CLUBE_DESLIGADO_NA_COMANDA = "O Clube E-MOTION está desligado agora.";
export const ERROS_DEMAIS = "Muitos códigos errados seguidos. Espere alguns minutos e tente de novo.";
export const SEM_MEMBRO_NA_COMANDA = "Esta comanda não tem membro do Clube.";
export const PREMIO_NA_COMANDA = "Esta comanda tem prêmio do Clube: outro desconto não entra junto. Para dar o desconto, tire o prêmio antes.";
export const DESCONTO_NA_COMANDA = "Esta comanda já tem desconto: o prêmio do Clube não entra junto. Tire o desconto antes (no caixa).";
/** Decisão do responsável (25/12/2026): a troca de pontos por prêmio é só no pedido pelo app (o atendente não troca). */
export const TROCA_SO_PELO_APP = "A troca de pontos por prêmio é só nos pedidos pelo app da Emotion (inclusive pelo QR Code da mesa). Com o atendente, o código do Clube vale para o alerta de alergia e a cortesia de aniversário.";
export const PREMIO_FICA_NA_RODADA = "O prêmio do Clube vai na rodada em que foi trocado: envie com ele.";
/** H109 (revisão do PR 408, M4): quem da equipe é ligado à conta não identifica a própria conta. */
export const PROPRIA_CONTA_DO_FUNCIONARIO = "Esta conta do Clube é sua (ligada ao seu usuário): peça a outra pessoa da equipe para digitar o código.";


/** O código digitado: só os 6 números (espaços e traço são ignorados). */
const esquemaCodigo = z
  .string({ error: "Digite o código do Clube (6 números)." })
  .max(20, "Digite o código do Clube (6 números).")
  .transform((v) => v.replace(/[\s.-]/g, ""))
  .refine((v) => /^\d{6}$/.test(v), "Digite o código do Clube (6 números).");

/** O resumo do código no banco (nunca o código). */
export const resumoDoCodigoDoClube = (codigo: string) => createHash("sha256").update(`clube-comanda:${codigo}`, "utf8").digest("hex");

/** O que a comanda mostra do Clube. Nunca CPF, telefone, e-mail ou o saldo em número (só se os pontos dão para cada prêmio). */
export type ClubeNaComanda = {
  /** O primeiro nome da conta (para o atendente chamar); nulo se o membro saiu do Clube ou apagou a conta. */
  nome: string | null;
  /** O membro saiu do Clube ou apagou a conta depois de identificado (revisão do PR 408, BAIXO 9): só dá para tirar. */
  saiu: boolean;
  /** "ALERGIA: glúten, ovos" (só os nomes), ou nulo. */
  alerta: string | null;
  /** Itens marcados "para outra pessoa" (sem o alerta na cozinha). */
  itensParaOutra: number[];
  /** Só para quem atende (troca e cortesia); nulo para o caixa. */
  premios: { premioId: number; nome: string; pontos: number; alcanca: boolean }[] | null;
  /** A cortesia de aniversário que dá para pedir agora (H73), ou nula. */
  cortesia: { pontos: number; ate: string } | null;
  /** Prêmios do Clube valendo nesta comanda (a troca não soma com outro desconto, H102). */
  premiosNaComanda: number;
  /** Se esta comanda ganha pontos quando paga (H109, teto 2; decidido pelo banco na identificação; o atendente, nunca). */
  ganhaPontos: boolean;
  /**
   * De onde veio a identificação: "atendente" (o código digitado; só o alerta de alergia e a cortesia, decisão de 25/12/2026)
   * ou "app" (o pedido pelo app na mesa, QR Code; pontos e troca).
   */
  origem: "atendente" | "app";
  /** O que a comanda diz ao atendente sobre o pedido com ele (nulo no pedido pelo app). */
  aviso: string | null;
};

async function exigirUma(db: Banco, ator: Ator | null, acoes: Acao[], pedidoId?: number): Promise<Ator & { unidadeId: number }> {
  const acao = acoes.find((a) => pode(ator?.cargoAtivo, a)) ?? acoes[0]!;
  const quem = await exigir(db, ator, acao, { tipo: "pedido", ...(pedidoId ? { id: pedidoId } : {}) });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

async function pedidoDaUnidade(db: Banco, unidadeId: number, pedidoId: number): Promise<void> {
  const p = (await sql<{ unidade_id: number; canal: string }>`SELECT unidade_id, canal FROM pedido WHERE id = ${pedidoId}`.execute(db)).rows[0];
  if (!p || p.unidade_id !== unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido da loja online: o Clube já vem pela conta do cliente.");
}

// ---------------------------------------------------------------- o código, no app (loja)

const esquemaPedirCodigo = z.object({}, { error: "Dados inválidos." }).strict();

/**
 * "Mostrar meu código do Clube" (loja, conta logada, membro ativo): um código novo de 6 números, sorteado aqui, que vale 5
 * minutos e serve uma vez. No banco, só o resumo.
 */
export async function codigoDoClubeParaComanda(db: Banco, segredo: unknown, dados: unknown): Promise<{ codigo: string; minutos: number }> {
  validar(esquemaPedirCodigo, dados ?? {});
  const c = await contaDaSessao(db, segredo);
  if (!c) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  const membro = (await sql<{ m: number | null }>`SELECT clube_membro_ativo(${c.contaId}) AS m`.execute(db)).rows[0]!.m;
  if (membro === null) throw new ErroDeRegra("conflito", "O código é só para quem está no Clube E-MOTION.");
  if (!(await reservarTentativa(db, [{ chave: `clube-codigo:hora:conta:${c.contaId}`, maximo: LIMITES_DA_COMANDA.codigosPorHora, janela: "hora" }])))
    throw new ErroDeRegra("bloqueado", "Você já pediu muitos códigos agora. Espere um pouco e tente de novo.");
  // O banco sorteia o código, amarrado à sessão do aparelho (revisão do PR 408, BAIXOS 5 e 7): a loja não grava a tabela.
  const codigo = (await sql<{ c: string | null }>`SELECT clube_codigo_comanda_novo(${segredo as string}) AS c`.execute(db)).rows[0]!.c;
  if (!codigo) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  return { codigo, minutos: MINUTOS_DO_CODIGO };
}

// ---------------------------------------------------------------- a comanda (gestão)

/** O Clube da comanda (nulo sem membro identificado). O caixa vê o nome e o alerta; quem atende, também os prêmios. */
export async function verClubeNaComanda(db: Banco, ator: Ator | null, pedidoId: unknown): Promise<ClubeNaComanda | null> {
  const p = id("Pedido").safeParse(pedidoId);
  const quem = await exigirUma(db, ator, ["clube.atender_na_comanda", "clube.identificar_na_comanda"], p.success ? p.data : undefined);
  if (!p.success) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  await pedidoDaUnidade(db, quem.unidadeId, p.data);
  const pc = (
    await sql<{ conta_id: number; nome: string | null; ativo: boolean; aberta: boolean; premios: number; ganha_pontos: boolean; origem: "atendente" | "app" }>`
      SELECT a.conta_id, (SELECT c.ganha_pontos FROM pedido_clube c WHERE c.id = a.id) AS ganha_pontos, (SELECT c.origem FROM pedido_clube c WHERE c.id = a.id) AS origem, (SELECT d.nome FROM cliente_dados d WHERE d.conta_id = a.conta_id) AS nome, EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = a.conta_id
          AND NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = m.id)) AS ativo,
        clube_comanda_aberta(${p.data}) AS aberta, clube_premios_da_comanda(${p.data}) AS premios
      FROM clube_comanda_ativa(${p.data}) a`.execute(db)
  ).rows[0];
  if (!pc) return null;
  // Saiu do Clube ou apagou a conta depois de identificado: a comanda não fica presa (dá para tirar o Clube dela).
  if (!pc.nome || !pc.ativo)
    return { nome: null, saiu: true, alerta: null, itensParaOutra: [], premios: null, cortesia: null, premiosNaComanda: pc.premios, ganhaPontos: pc.ganha_pontos, origem: pc.origem, aviso: null };
  const al = (await sql<{ nomes: string[]; outra: boolean; itens_para_outra: number[] }>`SELECT nomes, outra, itens_para_outra FROM clube_comanda_alerta(${p.data})`.execute(db)).rows[0];
  const atende = pode(quem.cargoAtivo, "clube.atender_na_comanda");
  let premios: ClubeNaComanda["premios"] = null;
  let cortesia: ClubeNaComanda["cortesia"] = null;
  // Os prêmios (a troca) só no pedido pelo app; a cortesia, nos dois (decisão de 25/12/2026).
  if (atende && pc.aberta && pc.origem === "app") {
    await sql`SELECT clube_pontos_vencer(${pc.conta_id})`.execute(db);
    const saldo = (await sql<{ s: number }>`SELECT coalesce(sum(pontos), 0)::int AS s FROM clube_ponto_movimento WHERE conta_id = ${pc.conta_id}`.execute(db)).rows[0]!.s;
    premios = (await premiosVigentes(db))
      .filter((v) => v.ativo && v.produtoId !== null)
      .sort((a, b) => a.pontos - b.pontos || a.nome.localeCompare(b.nome, "pt-BR"))
      .map((v) => ({ premioId: v.premioId, nome: v.nome, pontos: v.pontos, alcanca: saldo > 0 && saldo >= v.pontos }));
  }
  if (atende && pc.aberta) cortesia = await cortesiaDaComanda(db, p.data);
  return {
    nome: pc.nome.split(" ")[0]!,
    saiu: false,
    alerta: al ? textoDoAlertaDeAlergia(al.nomes, al.outra) : null,
    itensParaOutra: al?.itens_para_outra ?? [],
    premios,
    cortesia,
    premiosNaComanda: pc.premios,
    ganhaPontos: pc.ganha_pontos,
    origem: pc.origem,
    aviso: pc.origem === "atendente" ? TEXTO_DO_CLUBE_COM_O_ATENDENTE : null,
  };
}

/** A cortesia de aniversário que dá para pedir agora na comanda (H73), ou nula. */
async function cortesiaDaComanda(db: Banco, pedidoId: number): Promise<ClubeNaComanda["cortesia"]> {
  const c = (
    await sql<{ ate: string | null; pontos: number | null }>`
      SELECT to_char(clube_comanda_cortesia_disponivel(${pedidoId}), 'YYYY-MM-DD') AS ate, (SELECT x.valor FROM clube_presente x WHERE x.tipo = 'aniversario') AS pontos`.execute(db)
  ).rows[0]!;
  return c.ate && c.pontos ? { pontos: Number(c.pontos), ate: c.ate } : null;
}

const esquemaIdentificar = z.object({ pedidoId: id("Pedido"), codigo: esquemaCodigo }, { error: "Dados inválidos." }).strict();

/** Identifica o membro na comanda pelo código do app (H98). Os erros contam (por pessoa e por unidade, H104). */
export async function identificarNaComanda(db: Banco, ator: Ator | null, dados: unknown): Promise<ClubeNaComanda | null> {
  const quem = await exigirUma(db, ator, ["clube.identificar_na_comanda"]);
  const d = validar(esquemaIdentificar, dados);
  await pedidoDaUnidade(db, quem.unidadeId, d.pedidoId);
  const tetos = [
    { chave: `clube-comanda:erro:pessoa:${quem.usuarioId}`, maximo: LIMITES_DA_COMANDA.errosPorPessoa10min, janela: "10min" as const },
    { chave: `clube-comanda:erro:unidade:${quem.unidadeId}`, maximo: LIMITES_DA_COMANDA.errosPorUnidadeHora, janela: "hora" as const },
  ];
  // Cada tentativa reserva antes de conferir (revisão do PR 408, M2): rajada em paralelo não passa do teto; só o código
  // errado fica contado (o resto devolve a reserva). Passou do teto: nem confere o código.
  const reserva = await reservarParaDevolver(db, tetos);
  if (!reserva.ok) throw new ErroDeRegra("bloqueado", ERROS_DEMAIS);
  const r = await db.transaction().execute(
    async (trx) =>
      (await sql<{ r: string }>`SELECT clube_comanda_identificar(${d.pedidoId}, ${resumoDoCodigoDoClube(d.codigo)}, ${quem.usuarioId}) AS r`.execute(trx)).rows[0]!.r,
  );
  await auditar(db, {
    usuarioId: quem.usuarioId,
    acao: "clube.identificar_na_comanda",
    resultado: r === "identificado" ? "permitido" : "recusado",
    alvoTipo: "pedido",
    alvoId: d.pedidoId,
    detalhes: { operacao: "identificar", resultado: r },
    ip: quem.ip,
  });
  if (r === "codigo_invalido") throw new ErroDeRegra("conflito", CODIGO_INVALIDO);
  await reserva.devolver();
  if (r === "proprio_funcionario") throw new ErroDeRegra("conflito", PROPRIA_CONTA_DO_FUNCIONARIO);
  if (r === "ja_identificada") throw new ErroDeRegra("conflito", COMANDA_JA_IDENTIFICADA);
  if (r === "fechada") throw new ErroDeRegra("conflito", COMANDA_FECHADA_PARA_O_CLUBE);
  if (r === "clube_desligado") throw new ErroDeRegra("conflito", CLUBE_DESLIGADO_NA_COMANDA);
  return verClubeNaComanda(db, ator, d.pedidoId);
}

/**
 * H109 (teto 2) e H154: a conta já ganha pontos em 2 comandas hoje e foi identificada em mais uma, sem pontos. Pronto para o
 * pedido pelo app na mesa (H161; o pedido com o atendente não ganha pontos e não chama isto). Os sócios
 * (quem vê a aba dos sócios) recebem um alerta por comanda, uma vez por comanda, com o número da conta e do pedido (sem nome:
 * a visão "Comandas do Clube", na aba dos sócios, mostra quem identificou, a hora, o desconto, o valor pago e os pontos).
 */
export async function avisarSociosDaComandaSemPontos(db: Banco, unidadeId: number, pedidoId: number, contaId: number, origem: "app" | "mesa" = "app"): Promise<void> {
  // Uma vez por comanda e conta (na mesa pelo QR, vários membros podem estar na mesma comanda; parte 5e).
  const ja = await sql`SELECT 1 FROM aviso WHERE tipo = 'clube_comanda_sem_pontos' AND dados ->> 'pedidoId' = ${String(pedidoId)}
    AND dados ->> 'contaId' = ${String(contaId)} AND criado_em > now() - interval '1 day'`.execute(db);
  if (ja.rows.length > 0) return;
  await criarAlerta(db, {
    unidadeId,
    paraCargos: CARGOS.filter((c) => pode(c, "clube.ver_membros")),
    tipo: "clube_comanda_sem_pontos",
    texto:
      origem === "mesa"
        ? `Clube E-MOTION: a conta nº ${contaId} já ganha pontos em ${COMANDAS_COM_PONTOS_POR_DIA} comandas hoje e usou o Clube pelo QR Code da mesa em mais uma (pedido ${pedidoId}), sem pontos. Veja em "Clube: membros" a ficha da conta.`
        : `Clube E-MOTION: a conta nº ${contaId} já ganha pontos em ${COMANDAS_COM_PONTOS_POR_DIA} comandas hoje e foi identificada em mais uma (pedido ${pedidoId}), sem pontos. Veja em "Clube: membros", na visão "Comandas do Clube", quem digitou o código, a hora, o desconto e o valor pago.`,
    prioridade: "normal",
    dados: { pedidoId: String(pedidoId), contaId, origem },
  });
}

const esquemaPedido = z.object({ pedidoId: id("Pedido") }, { error: "Dados inválidos." }).strict();

/** Erro do banco com a dica (HINT) da 0106. */
const dicaDoBanco = (e: unknown, dica: string) => !!e && typeof e === "object" && (e as { hint?: string }).hint === dica;

/** Tira o membro da comanda (engano): só com a comanda aberta e sem prêmio valendo. */
export async function tirarDaComanda(db: Banco, ator: Ator | null, dados: unknown): Promise<null> {
  const quem = await exigirUma(db, ator, ["clube.identificar_na_comanda"]);
  const d = validar(esquemaPedido, dados);
  await pedidoDaUnidade(db, quem.unidadeId, d.pedidoId);
  const tirou = await db
    .transaction()
    .execute(async (trx) => (await sql<{ r: boolean }>`SELECT clube_comanda_tirar(${d.pedidoId}, ${quem.usuarioId}) AS r`.execute(trx)).rows[0]!.r)
    .catch((e: unknown) => {
      if (dicaDoBanco(e, "premio_na_comanda")) throw new ErroDeRegra("conflito", "Esta comanda tem prêmio do Clube: tire o prêmio antes.");
      if (dicaDoBanco(e, "comanda_fechada")) throw new ErroDeRegra("conflito", COMANDA_FECHADA_PARA_O_CLUBE);
      throw e;
    });
  if (tirou)
    await auditar(db, { usuarioId: quem.usuarioId, acao: "clube.identificar_na_comanda", resultado: "permitido", alvoTipo: "pedido", alvoId: d.pedidoId, detalhes: { operacao: "tirar" }, ip: quem.ip });
  return null;
}

const esquemaParaOutra = z.object({ pedidoId: id("Pedido"), itemId: id("Item") }, { error: "Dados inválidos." }).strict();

/** "Para outra pessoa" num item da comanda identificada (H100): o item não leva o alerta de alergia; não volta atrás. */
export async function marcarParaOutraPessoa(db: Banco, ator: Ator | null, dados: unknown): Promise<ClubeNaComanda | null> {
  const quem = await exigirUma(db, ator, ["clube.atender_na_comanda"]);
  const d = validar(esquemaParaOutra, dados);
  await pedidoDaUnidade(db, quem.unidadeId, d.pedidoId);
  await db
    .transaction()
    .execute(async (trx) => {
      await travarPedido(trx, quem, d.pedidoId);
      await sql`SELECT clube_comanda_para_outra(${d.pedidoId}, ${d.itemId}, ${quem.usuarioId})`.execute(trx);
    })
    .catch((e: unknown) => {
      if (dicaDoBanco(e, "para_quem_depois_do_envio")) throw new ErroDeRegra("conflito", "O item já foi para a cozinha: a escolha não muda mais.");
      if (e && typeof e === "object" && (e as { code?: string }).code === "P0002") throw new ErroDeRegra("nao_encontrado", "Item não encontrado nesta comanda do Clube.");
      throw e;
    });
  await auditar(db, { usuarioId: quem.usuarioId, acao: "clube.atender_na_comanda", resultado: "permitido", alvoTipo: "pedido", alvoId: d.pedidoId, detalhes: { operacao: "para_outra", itemId: d.itemId }, ip: quem.ip });
  return verClubeNaComanda(db, ator, d.pedidoId);
}

/** A cortesia de aniversário pedida pelo cliente ao atendente (H73): a mesma regra da loja (na semana, uma vez por ano). */
export async function pedirCortesiaNaComanda(db: Banco, ator: Ator | null, dados: unknown): Promise<ClubeNaComanda | null> {
  const quem = await exigirUma(db, ator, ["clube.atender_na_comanda"]);
  const d = validar(esquemaPedido, dados);
  await pedidoDaUnidade(db, quem.unidadeId, d.pedidoId);
  const r = await db.transaction().execute(async (trx) => (await sql<{ r: string }>`SELECT clube_comanda_cortesia(${d.pedidoId}, ${quem.usuarioId}) AS r`.execute(trx)).rows[0]!.r);
  await auditar(db, {
    usuarioId: quem.usuarioId,
    acao: "clube.atender_na_comanda",
    resultado: r === "dada" ? "permitido" : "recusado",
    alvoTipo: "pedido",
    alvoId: d.pedidoId,
    detalhes: { operacao: "cortesia", resultado: r },
    ip: quem.ip,
  });
  if (r === "sem_membro") throw new ErroDeRegra("conflito", SEM_MEMBRO_NA_COMANDA);
  if (r === "fora_da_semana") throw new ErroDeRegra("conflito", CORTESIA_FORA_DA_SEMANA);
  if (r === "sem_pedido_pago") throw new ErroDeRegra("conflito", CORTESIA_SEM_PEDIDO_PAGO);
  if (r === "ja_pediu") throw new ErroDeRegra("conflito", CORTESIA_JA_PEDIDA);
  if (r !== "dada") throw new ErroDeRegra("conflito", CORTESIA_INDISPONIVEL);
  return verClubeNaComanda(db, ator, d.pedidoId);
}

const esquemaTrocar = z
  .object(
    {
      pedidoId: id("Pedido"),
      premioId: id("Prêmio"),
      /** Os pontos que a tela mostrou ("preço do dia"): diferente do de agora, recusa sem trocar. */
      pontosVistos: z.number({ error: "Pontos inválidos." }).int("Pontos inválidos.").min(1, "Pontos inválidos.").max(100_000, "Pontos inválidos."),
      chave: z.string({ error: "Chave inválida." }).regex(/^[A-Za-z0-9_-]{8,100}$/, "Chave inválida."),
    },
    { error: "Dados inválidos." },
  )
  .strict();

/**
 * Troca de pontos por prêmio lançada pelo atendente a pedido do cliente (consumo na loja, H78): o produto do prêmio entra na
 * rodada aberta (1 unidade, sem escolha, com a mesma conferência de venda de qualquer item) e os pontos saem na hora. A
 * mesma chave não troca duas vezes. Sem desconto na conta (H102). Na cozinha e no estoque, um item comum (RC-01: a mesma
 * baixa da ficha, uma vez, no envio).
 */
export async function trocarPontosNaComanda(db: Banco, ator: Ator | null, dados: unknown): Promise<ClubeNaComanda | null> {
  const quem = await exigirUma(db, ator, ["clube.atender_na_comanda"]);
  const d = validar(esquemaTrocar, dados);
  await pedidoDaUnidade(db, quem.unidadeId, d.pedidoId);
  // Decisão do responsável (25/12/2026): o atendente não troca pontos (só no pedido pelo app). O banco confere de novo.
  const origem = (await sql<{ o: string }>`SELECT c.origem AS o FROM clube_comanda_ativa(${d.pedidoId}) a JOIN pedido_clube c ON c.id = a.id`.execute(db)).rows[0]?.o;
  if (!origem) throw new ErroDeRegra("conflito", SEM_MEMBRO_NA_COMANDA);
  if (origem !== "app") throw new ErroDeRegra("conflito", TROCA_SO_PELO_APP);
  const v = (await premiosVigentes(db)).find((x) => x.premioId === d.premioId);
  if (!v || !v.ativo || v.produtoId === null) throw new ErroDeRegra("nao_encontrado", "Este prêmio não está disponível agora.");
  if (v.pontos !== d.pontosVistos) throw new ErroDeRegra("conflito", `A troca agora pede ${v.pontos} pontos. Confira e toque de novo.`);
  const feita = await db
    .transaction()
    .execute(async (trx) => {
      const p = await travarPedido(trx, quem, d.pedidoId);
      const ja = await inserirItem(trx, quem.unidadeId, p, { pedidoId: d.pedidoId, produtoId: v.produtoId!, quantidade: 1, escolha: {}, chave: d.chave }, { usuarioId: quem.usuarioId });
      if (ja.repetido) return false;
      const pontos = (await sql<{ p: number }>`SELECT clube_comanda_trocar(${ja.itemId}, ${d.premioId}, ${quem.usuarioId}) AS p`.execute(trx)).rows[0]!.p;
      if (pontos !== d.pontosVistos) throw new ErroDeRegra("conflito", `A troca agora pede ${pontos} pontos. Confira e toque de novo.`);
      return true;
    })
    .catch((e: unknown) => {
      if (e instanceof ErroDeRegra) throw e;
      if (dicaDoBanco(e, "troca_so_pelo_app")) throw new ErroDeRegra("conflito", TROCA_SO_PELO_APP);
      const m = e && typeof e === "object" ? String((e as { message?: string }).message ?? "") : "";
      if (/Troca de pontos do Clube que não confere/.test(m)) throw new ErroDeRegra("conflito", "Os pontos do cliente não dão para esta troca agora.");
      if (/Prêmio do Clube na comanda que não confere/.test(m)) throw new ErroDeRegra("conflito", "Este prêmio não entra nesta comanda agora (sem membro, com desconto, a conta paga ou já são 3 prêmios).");
      if (/sem o item, o prêmio ou o membro/.test(m)) throw new ErroDeRegra("conflito", SEM_MEMBRO_NA_COMANDA);
      throw e;
    });
  if (feita)
    await auditar(db, {
      usuarioId: quem.usuarioId,
      acao: "clube.atender_na_comanda",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: d.pedidoId,
      detalhes: { operacao: "troca", premioId: d.premioId, pontos: v.pontos },
      ip: quem.ip,
    });
  return verClubeNaComanda(db, ator, d.pedidoId);
}

/** Itens de prêmio do Clube da comanda (para o envio por partes recusar deixar um para depois). */
export async function itensDePremioDaComanda(trx: Banco, pedidoId: number): Promise<number[]> {
  return (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM clube_resgate_item WHERE pedido_id = ${pedidoId}`.execute(trx)).rows.map((x) => x.id);
}

/** Quantos prêmios do Clube valem na comanda (a troca não soma com outro desconto, H102). */
export async function premiosValendoNaComanda(trx: Banco, pedidoId: number): Promise<number> {
  return (await sql<{ n: number }>`SELECT clube_premios_da_comanda(${pedidoId}) AS n`.execute(trx)).rows[0]!.n;
}
