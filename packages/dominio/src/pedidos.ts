/**
 * Pedido e baixa única (E11 parte 1; decisão 0031; RC-01 e RC-20).
 *
 * Pedido = a comanda (mesa, balcão, retirada). Rodada = um envio para a produção. O item na rodada
 * não enviada é rascunho: não reserva nem baixa. `enviarRodada` é a ÚNICA passagem para a produção,
 * numa transação só: relê o preço no servidor e grava o aplicado; monta o consumo pela ficha (do
 * tamanho ou do produto, mais a de cada adicional; no combo, a do produto de cada opção) em fração
 * exata; baixa o estoque uma vez (chave da rodada); grava o detalhamento; cria um ticket por tipo de
 * produção e um evento na outbox por ticket. Enviar de novo devolve o mesmo resultado, sem nova baixa
 * nem novo ticket. Se algo falha, nada é gravado.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { type AreaEstoque } from "./cadastros";
import { ErroDeRegra } from "./erros";
import { auditar } from "./auditoria";
import { transacaoNaFilaDoEnvio } from "./fila-do-envio";
import { esperaDoEstoqueEstourou, esperaDoEstoqueMs, traduzirEsperaDoEstoque } from "./estoque-espera";
import { consumirNaTransacao, motorDoEstoque, quantoHaParaVenda, type ItemDoConsumo } from "./estoque";
import { q4DaFracao, textoQ4 } from "./estoque-comum";
import { fotoParaVenda } from "./estoque-reserva-saldo";
import { impedimentoDeVenda } from "./disponibilidade";
import { criarAlerta, criarAviso } from "./avisos";
import { quemCuidaDaArea } from "./estoque-reposicao-estado";
import { MESAS_DA_LOJA } from "./mesas";
import { Fracao } from "./fichas-comum";
import { consumoDaFicha } from "./fichas";
import type { RecusaPorFalta } from "./pedidos-comum";
import { CARGOS, exigeSegundoFator, pode, QUEM_TEM_SEGUNDO_FATOR } from "./permissoes";
import { calcularPrecoDoItem } from "./preco-do-item";
import { cargosVigentes, conferirLoginESenha, exigir, type Ator } from "./sessao";
import { semInvisiveis } from "./texto-invisivel";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
const id = (msg: string) => z.number({ error: msg }).int(msg).positive(msg).max(MAIOR_ID, msg);
const chave = z
  .string({ error: "Chave do pedido em formato inválido." })
  .min(8, "Chave do pedido em formato inválido.")
  .max(100, "Chave do pedido em formato inválido.")
  .refine((v) => !/\p{Cc}/u.test(v), "Chave do pedido em formato inválido.");
const textoCurto = (rotulo: string, max: number) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .min(1, `${rotulo} vazio.`)
    .max(max, `${rotulo} com no máximo ${max} letras.`)
    .refine(semInvisiveis, `${rotulo} com caractere inválido.`);

/** Itens numa rodada (o maior pedido de uma mesa cabe com folga). */
export const ITENS_POR_RODADA = 100;

export const TIPOS_DE_PEDIDO = ["mesa", "balcao", "retirada"] as const;
export type TipoDePedido = (typeof TIPOS_DE_PEDIDO)[number];

async function quemLanca(db: Banco, ator: Ator | null): Promise<Ator & { unidadeId: number }> {
  const quem = await exigir(db, ator, "pedidos.lancar", { tipo: "pedido" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

/** Taxa de serviço da unidade agora (a última configuração; sem nenhuma, 0 = a casa não cobra). */
export async function servicoPorcentoDaUnidade(db: Banco, unidadeId: number): Promise<number> {
  const r = await sql<{ porcento: number }>`SELECT porcento FROM pedido_servico_config WHERE unidade_id = ${unidadeId} ORDER BY id DESC LIMIT 1`.execute(db);
  return r.rows[0]?.porcento ?? 0;
}

// ---------------------------------------------------------------- abrir

const esquemaAbrir = z
  .object(
    {
      chave: chave.optional(),
      tipo: z.enum(TIPOS_DE_PEDIDO, { error: "Tipo do pedido: mesa, balcão ou retirada." }),
      mesa: z.string({ error: "Mesa inválida." }).regex(/^[a-z0-9_]{1,20}$/, "Mesa inválida.").optional(),
      /** Nome para chamar (balcão e retirada; obrigatório na retirada). */
      nome: textoCurto("Nome para chamar", 40).optional(),
    },
    { error: "Pedido em formato inválido." },
  )
  .strict()
  .refine((p) => (p.tipo === "mesa") === (p.mesa !== undefined), "Pedido de mesa precisa da mesa (e só ele).")
  .refine((p) => p.tipo !== "mesa" || p.nome === undefined, "Pedido de mesa não leva nome: a mesa já diz quem é.")
  .refine((p) => p.tipo !== "retirada" || p.nome !== undefined, "Retirada: diga o nome para chamar o cliente.")
  .refine((p) => p.mesa === undefined || MESAS_DA_LOJA.some((m) => m.codigo === p.mesa), "Mesa não encontrada no mapa da loja.");

export type PedidoAberto = { pedidoId: number; jaAberto: boolean };

/**
 * Abre o pedido (a comanda). Mesa com pedido aberto devolve o mesmo pedido (duas pessoas abrindo a
 * mesma mesa caem na mesma comanda). A chave faz o toque duplo devolver o mesmo pedido.
 */
export async function abrirPedido(db: Banco, ator: Ator | null, dados: unknown): Promise<PedidoAberto> {
  const quem = await quemLanca(db, ator);
  const d = validar(esquemaAbrir, dados);
  return db.transaction().execute(async (trx) => {
    if (d.chave) {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${"pedido_chave:" + d.chave}))`.execute(trx);
      const ja = await sql<{ id: number; aberto_por: number }>`SELECT id, aberto_por FROM pedido WHERE chave = ${d.chave}`.execute(trx);
      if (ja.rows[0]) {
        if (ja.rows[0].aberto_por !== quem.usuarioId) throw new ErroDeRegra("conflito", "Esta chave já foi usada por outra pessoa.");
        return { pedidoId: ja.rows[0].id, jaAberto: true };
      }
    }
    if (d.mesa) {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`pedido_mesa:${quem.unidadeId}:${d.mesa}`}))`.execute(trx);
      const aberto = await sql<{ id: number }>`
        SELECT p.id FROM pedido p WHERE p.unidade_id = ${quem.unidadeId} AND p.mesa = ${d.mesa}
          AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) ORDER BY p.id LIMIT 1`.execute(trx);
      if (aberto.rows[0]) return { pedidoId: aberto.rows[0].id, jaAberto: true };
    }
    // Taxa de serviço que vale agora (só na mesa; decisão 0034), gravada no pedido.
    const servico = d.tipo === "mesa" ? await servicoPorcentoDaUnidade(trx, quem.unidadeId) : 0;
    const r = await sql<{ id: number }>`
      INSERT INTO pedido (unidade_id, tipo, mesa, nome, chave, aberto_por, servico_porcento)
      VALUES (${quem.unidadeId}, ${d.tipo}, ${d.mesa ?? null}, ${d.nome ?? null}, ${d.chave ?? null}, ${quem.usuarioId}, ${servico}) RETURNING id`.execute(trx);
    return { pedidoId: r.rows[0]!.id, jaAberto: false };
  });
}

// ---------------------------------------------------------------- lançar e tirar

export const esquemaEscolha = z
  .object(
    {
      tamanhoId: id("Tamanho não encontrado.").nullable().optional(),
      adicionais: z
        .array(z.object({ id: id("Adicional não encontrado."), quantidade: z.number({ error: "Quantidade do adicional inválida." }).int("Quantidade do adicional inválida.").min(1, "Quantidade do adicional inválida.").max(20, "Adicional: no máximo 20.") }, { error: "Adicional em formato inválido." }).strict(), { error: "Adicionais em formato inválido." })
        .max(30, "Adicionais demais.")
        .optional(),
      combo: z
        .array(z.object({ parteId: id("Parte do combo não encontrada."), opcaoId: id("Opção do combo não encontrada.") }, { error: "Combo em formato inválido." }).strict(), { error: "Combo em formato inválido." })
        .max(6, "Combo com partes demais.")
        .optional(),
    },
    { error: "Escolhas em formato inválido." },
  )
  .strict();

export const esquemaLancar = z
  .object(
    {
      chave: chave.optional(),
      pedidoId: id("Pedido não encontrado."),
      produtoId: id("Produto não encontrado."),
      quantidade: z.number({ error: "Quantidade inválida." }).int("Quantidade inteira.").min(1, "Quantidade de 1 a 99.").max(99, "Quantidade de 1 a 99."),
      escolha: esquemaEscolha.optional(),
      observacao: textoCurto("Observação", 200).optional(),
      /** Nome do cliente na mesa (RC-20: cada celular é um cliente; quem fala com o atendente também). */
      cliente: textoCurto("Cliente", 40).optional(),
    },
    { error: "Item em formato inválido." },
  )
  .strict();

export type LinhaDoPedido = { id: number; unidade_id: number; canal: "loja" | "delivery"; fechado: boolean };

export const PEDIDO_DA_LOJA_ONLINE =
  "Pedido da loja online: ele só vai para a cozinha com o pagamento confirmado pelo banco, e a equipe não muda os itens nem o pagamento dele.";
/** O mesmo para o pedido feito no totem (decisão 0066): pago antes, pelo Pix da tela do totem. */
export const PEDIDO_DO_TOTEM =
  "Pedido do totem: ele só vai para a cozinha com o pagamento confirmado pelo banco, e a equipe não muda os itens nem o pagamento dele.";

/**
 * Pedido da loja online (E27, decisão 0057): só o fluxo do pagamento (o autor técnico) mexe nele. A equipe não lança, não
 * tira, não envia para a cozinha, não solta a reserva, não cancela nem mexe na conta (o pedido não pago iria para a
 * cozinha; o pago mudaria sem devolver o dinheiro). `usuarioId` ausente: ninguém pode.
 */
export async function recusarPedidoOnline(trx: Banco, pedidoId: number, usuarioId?: number): Promise<void> {
  const o = (await sql<{ ponto: "online" | "totem" }>`SELECT ponto_de_venda AS ponto FROM loja_pedido WHERE pedido_id = ${pedidoId}`.execute(trx)).rows[0];
  if (!o) return;
  // O motor é o mesmo para o online e o totem (decisão 0066): cada um com o seu autor técnico (H39). Duas consultas: a loja
  // pública (erp_loja) nunca chega a um pedido do totem e não executa a função do autor do totem.
  const tecnico =
    o.ponto === "totem"
      ? (await sql<{ id: number }>`SELECT t.id FROM totem_autor_tecnico() t`.execute(trx)).rows[0]?.id
      : (await sql<{ id: number }>`SELECT t.id FROM loja_autor_tecnico() t`.execute(trx)).rows[0]?.id;
  if (usuarioId === undefined || usuarioId !== tecnico) throw new ErroDeRegra("conflito", o.ponto === "totem" ? PEDIDO_DO_TOTEM : PEDIDO_DA_LOJA_ONLINE);
}

/** Trava o pedido (toda mudança do pedido passa por aqui, em ordem: pedido, depois rodada). */
export async function travarPedido(
  trx: Banco,
  quem: { unidadeId: number; usuarioId?: number },
  pedidoId: number,
  /**
   * `contaPaga` (PR T2c): a sobremesa guardada do pedido do totem vai para a cozinha DEPOIS do Pago (a conta já está quitada desde a
   * confirmação do Pix). Só o envio dela (`enviarRodadaNaTrx` com `sobremesaGuardada`) passa isto; nada mais muda num pedido pago.
   */
  opcoes: { contaPaga?: boolean } = {},
): Promise<LinhaDoPedido> {
  const r = await sql<Omit<LinhaDoPedido, "fechado">>`SELECT p.id, p.unidade_id, p.canal FROM pedido p WHERE p.id = ${pedidoId} FOR UPDATE`.execute(trx);
  const p = r.rows[0];
  // Outra unidade responde igual a "não existe".
  if (!p || p.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  await recusarPedidoOnline(trx, p.id, quem.usuarioId);
  // Fechado conferido DEPOIS da trava, em outra consulta: quem esperou a trava (ex.: o envio enquanto
  // outro aparelho desistia da comanda) vê o fechamento que acabou de ser gravado.
  if (await pedidoFechado(trx, p.id)) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
  // Conta paga não muda (o caixa estorna, com autorização, se precisar).
  if (!opcoes.contaPaga && (await contaQuitada(trx, p.id))) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga. Para outro pedido, abra outra comanda.");
  return { ...p, fechado: false };
}

/** A conta do pedido está paga (só o caixa ou o programador marca; o estorno reabre)? Chamar com o pedido travado. */
export async function contaQuitada(trx: Banco, pedidoId: number): Promise<boolean> {
  const r = await sql<{ tipo: string }>`SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(trx);
  return r.rows[0]?.tipo === "quitada";
}

/** O pedido já tem fim (fechado ou cancelado)? Chamar com o pedido travado. */
export async function pedidoFechado(trx: Banco, pedidoId: number): Promise<boolean> {
  return (await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(trx)).rows.length > 0;
}

export type ItemLancado = { itemId: number; rodadaId: number; repetido: boolean };

/**
 * Põe um item na rodada aberta do pedido (cria a rodada se não houver). Confere o produto e as
 * escolhas agora (o preço só é gravado no envio). A chave faz o toque duplo lançar uma vez só.
 */
export async function lancarItem(db: Banco, ator: Ator | null, dados: unknown): Promise<ItemLancado> {
  const quem = await quemLanca(db, ator);
  const d = validar(esquemaLancar, dados);
  return comSobremesaPagaTraduzida(db.transaction().execute(async (trx) => {
    const p = await travarPedido(trx, quem, d.pedidoId);
    return inserirItem(trx, quem.unidadeId, p, d, { usuarioId: quem.usuarioId });
  }));
}

/** Quem marcou o item: um funcionário, ou o celular de um cliente na mesa (RC-20). */
export type AutorDoItem = { usuarioId: number } | { sessaoId: number; cliente: string };

/**
 * Põe o item na rodada aberta (cria a rodada se não houver), com o pedido já travado. Mesma
 * conferência para o atendente e para o cliente pela mesa: produto, escolhas, horário e "acabou".
 */
export async function inserirItem(
  trx: Banco,
  unidadeId: number,
  p: LinhaDoPedido,
  d: z.infer<typeof esquemaLancar>,
  autor: AutorDoItem,
  /**
   * `paraDepois` (PR T2c, migração 0154): o item vai na rodada PARA DEPOIS do pedido do totem (a sobremesa que a pessoa marcou
   * "depois de comer"), criada aqui se ainda não houver. O banco só aceita essa rodada no pedido do totem de comer aqui, antes do
   * pedido do totem (loja_pedido) ser gravado.
   */
  opcoes: { paraDepois?: boolean } = {},
): Promise<ItemLancado> {
  const doCliente = "sessaoId" in autor;
  const paraDepois = opcoes.paraDepois === true;
  if (d.chave) {
    const ja = await sql<{ id: number; rodada_id: number; dono: boolean }>`
      SELECT i.id, i.rodada_id, (r.pedido_id = ${p.id} AND ${doCliente ? sql`i.sessao_id = ${autor.sessaoId}` : sql`i.lancado_por = ${autor.usuarioId}`}) AS dono
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.chave = ${d.chave}`.execute(trx);
    if (ja.rows[0]) {
      if (!ja.rows[0].dono) throw new ErroDeRegra("conflito", "Esta chave já foi usada em outro lançamento.");
      return { itemId: ja.rows[0].id, rodadaId: ja.rows[0].rodada_id, repetido: true };
    }
  }
  // Produto e escolhas válidos agora (fora de venda, tamanho ou adicional que não existe: recusa já).
  const preco = await calcularPrecoDoItem(trx, d.produtoId, p.canal, d.escolha ?? {});
  // Horário de venda do canal e da categoria, e o "acabou" da produção (RC-09; decisão 0033).
  const impede = await impedimentoDeVenda(trx, unidadeId, p.canal, [d.produtoId, ...preco.combo.map((c) => c.produtoId)]);
  if (impede) throw new ErroDeRegra("conflito", impede);
  // A rodada aberta do pedido (a sobremesa guardada para depois nunca é "a rodada aberta": ela tem a dela; PR T2c).
  let rodada = (
    await sql<{ id: number; estado: string }>`SELECT id, estado FROM pedido_rodada WHERE pedido_id = ${p.id} AND estado <> 'enviada' AND para_depois = ${paraDepois}`.execute(trx)
  ).rows[0];
  if (!rodada) {
    // O evento da rodada pede um funcionário: aberta pelo cliente, fica com quem abriu o pedido.
    const por = doCliente ? sql`(SELECT aberto_por FROM pedido WHERE id = ${p.id})` : sql`${autor.usuarioId}`;
    const n = await sql<{ id: number; estado: string }>`
      INSERT INTO pedido_rodada (pedido_id, numero, criada_por${paraDepois ? sql`, para_depois` : sql``})
      VALUES (${p.id}, (SELECT coalesce(max(numero), 0) + 1 FROM pedido_rodada WHERE pedido_id = ${p.id}), ${por}${paraDepois ? sql`, true` : sql``})
      RETURNING id, estado`.execute(trx);
    rodada = n.rows[0]!;
    await sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${rodada.id}, NULL, 'aberta', ${por})`.execute(trx);
  }
  if (await reservaAtiva(trx, rodada.id)) throw new ErroDeRegra("conflito", RODADA_RESERVADA);
  const quantos = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item WHERE rodada_id = ${rodada.id} AND removido_em IS NULL`.execute(trx);
  if (quantos.rows[0]!.n >= ITENS_POR_RODADA) throw new ErroDeRegra("dados_invalidos", `Uma rodada tem no máximo ${ITENS_POR_RODADA} itens: envie esta e comece outra.`);
  const r = await sql<{ id: number }>`
    INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, observacao, origem, cliente, lancado_por, sessao_id, chave)
    VALUES (${rodada.id}, ${d.produtoId}, ${d.quantidade}, ${JSON.stringify(d.escolha ?? {})}::jsonb, ${d.observacao ?? null}, ${doCliente ? "cliente" : "atendente"},
            ${doCliente ? autor.cliente : (d.cliente ?? null)}, ${doCliente ? null : autor.usuarioId}, ${doCliente ? autor.sessaoId : null}, ${d.chave ?? null})
    RETURNING id`.execute(trx);
  return { itemId: r.rows[0]!.id, rodadaId: rodada.id, repetido: false };
}

/** A sobremesa guardada do pedido do totem já está paga (revisão do PR 611, L6): a recusa do banco vira esta frase. */
export const SOBREMESA_PAGA_NAO_MUDA =
  "Esta é a sobremesa guardada de um pedido do totem: ela já está paga e os itens dela não mudam. Na comanda, use \"Enviar agora\" ou \"A sobremesa acabou: encerrar\".";

/** Troca a recusa do banco do item da sobremesa paga (gatilho da 0154, `sobremesa_paga`) pela frase para a pessoa. */
export async function comSobremesaPagaTraduzida<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if ((e as { hint?: string }).hint === "sobremesa_paga") throw new ErroDeRegra("conflito", SOBREMESA_PAGA_NAO_MUDA);
    throw e;
  }
}

export const RODADA_RESERVADA = "A rodada está reservada aguardando o pagamento: solte a reserva antes de mudar os itens.";

type ItemAtual = { id: number; rodada_id: number; estado: string; removido: boolean; quantidade: number; observacao: string | null; produto_id: number; escolha: Record<string, unknown> };

/**
 * O item como está agora. No envio por partes o item que ficou para depois vira uma cópia na rodada
 * seguinte (`veio_de`); quem mexe pelo id antigo (tela de outro aparelho ainda sem atualizar) mexe na
 * cópia, que é o mesmo item para quem atende. Segue a corrente até a última cópia.
 */
async function itemAtual(trx: Banco, pedidoId: number, itemId: number): Promise<ItemAtual | undefined> {
  const r = await sql<ItemAtual>`
    WITH RECURSIVE corrente AS (
      SELECT i.id, 0 AS passo FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.id = ${itemId} AND r.pedido_id = ${pedidoId}
      UNION ALL
      SELECT c.id, k.passo + 1 FROM pedido_item c JOIN corrente k ON c.veio_de = k.id WHERE k.passo < 100
    )
    SELECT i.id, i.rodada_id, r.estado, i.removido_em IS NOT NULL AS removido, i.quantidade, i.observacao, i.produto_id, i.escolha
    FROM corrente k JOIN pedido_item i ON i.id = k.id JOIN pedido_rodada r ON r.id = i.rodada_id
    ORDER BY k.passo DESC LIMIT 1`.execute(trx);
  return r.rows[0];
}

/** Tira um item da rodada ainda não enviada (fica o registro de quem tirou). */
export async function tirarItem(db: Banco, ator: Ator | null, dados: unknown): Promise<{ itemId: number }> {
  const quem = await quemLanca(db, ator);
  const d = validar(
    z
      .object(
        {
          pedidoId: id("Pedido não encontrado."),
          itemId: id("Item não encontrado."),
          /** A quantidade que a tela via ao tocar "–" no último (opcional): mudou no meio, recusa. */
          de: z.number({ error: "Quantidade inválida." }).int().min(1).max(99).optional(),
        },
        { error: "Item em formato inválido." },
      )
      .strict(),
    dados,
  );
  return comSobremesaPagaTraduzida(db.transaction().execute(async (trx) => {
    const p = await travarPedido(trx, quem, d.pedidoId);
    const i = await itemAtual(trx, p.id, d.itemId);
    if (!i) throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
    // Já tirado (antes ou depois de a rodada ir): repetir o toque dá o mesmo resultado.
    if (i.removido) return { itemId: i.id };
    if (i.estado === "enviada") throw new ErroDeRegra("conflito", "O item já foi para a produção: para mudar, altere o pedido.");
    // Outro aparelho aumentou enquanto esta tela via menos: não some com o que o cliente pediu.
    if (d.de !== undefined && i.quantidade !== d.de) throw new ErroDeRegra("conflito", "Outro aparelho mudou este item agora. Confira a quantidade e toque de novo.");
    if (await reservaAtiva(trx, i.rodada_id)) throw new ErroDeRegra("conflito", RODADA_RESERVADA);
    await sql`UPDATE pedido_item SET removido_por = ${quem.usuarioId}, removido_em = clock_timestamp() WHERE id = ${i.id}`.execute(trx);
    return { itemId: i.id };
  }));
}

const esquemaMudar = z
  .object(
    {
      pedidoId: id("Pedido não encontrado."),
      itemId: id("Item não encontrado."),
      quantidade: z.number({ error: "Quantidade inválida." }).int("Quantidade inteira.").min(1, "Quantidade de 1 a 99.").max(99, "Quantidade de 1 a 99.").optional(),
      /** A quantidade que a tela via ao tocar (opcional): mudou no meio, recusa em vez de perder um toque. */
      de: z.number({ error: "Quantidade inválida." }).int().min(1).max(99).optional(),
      /** Nulo apaga a observação. */
      observacao: textoCurto("Observação", 200).nullable().optional(),
    },
    { error: "Item em formato inválido." },
  )
  .strict()
  .refine((d) => d.quantidade !== undefined || d.observacao !== undefined, "Diga o que muda no item.");

/**
 * Muda a quantidade ou a observação de um item da rodada ainda não enviada. Valores absolutos (não
 * "mais um"): repetir o mesmo pedido dá o mesmo resultado, então o toque repetido não soma duas vezes.
 */
export async function mudarItem(db: Banco, ator: Ator | null, dados: unknown): Promise<{ itemId: number; quantidade: number; observacao: string | null }> {
  const quem = await quemLanca(db, ator);
  const d = validar(esquemaMudar, dados);
  return comSobremesaPagaTraduzida(db.transaction().execute(async (trx) => {
    const p = await travarPedido(trx, quem, d.pedidoId);
    const i = await itemAtual(trx, p.id, d.itemId);
    if (!i) throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
    if (i.removido) throw new ErroDeRegra("conflito", "Este item já foi tirado da comanda.");
    if (i.estado === "enviada") throw new ErroDeRegra("conflito", "O item já foi para a produção: para mudar, altere o pedido.");
    if (await reservaAtiva(trx, i.rodada_id)) throw new ErroDeRegra("conflito", RODADA_RESERVADA);
    const quantidade = d.quantidade ?? i.quantidade;
    const observacao = d.observacao === undefined ? i.observacao : d.observacao;
    // Dois aparelhos tocando "+" juntos: cada um diz de quanto partiu; se o item já mudou (e não para o
    // valor pedido, que é a repetição do mesmo toque), recusa para a pessoa conferir.
    if (d.de !== undefined && i.quantidade !== d.de && i.quantidade !== quantidade)
      throw new ErroDeRegra("conflito", "Outro aparelho mudou este item agora. Confira a quantidade e toque de novo.");
    // Aumentar é vender mais: passa pela mesma conferência do lançamento (horário de venda, "acabou").
    if (quantidade > i.quantidade) {
      const preco = await calcularPrecoDoItem(trx, i.produto_id, p.canal, i.escolha ?? {});
      const impede = await impedimentoDeVenda(trx, quem.unidadeId, p.canal, [i.produto_id, ...preco.combo.map((c) => c.produtoId)]);
      if (impede) throw new ErroDeRegra("conflito", impede);
    }
    if (quantidade !== i.quantidade || observacao !== i.observacao)
      await sql`UPDATE pedido_item SET quantidade = ${quantidade}, observacao = ${observacao} WHERE id = ${i.id}`.execute(trx);
    return { itemId: i.id, quantidade, observacao };
  }));
}

// ---------------------------------------------------------------- enviar para a produção

export type TicketDoEnvio = { ticketId: number; tipoProducaoId: number; tipoProducao: string; itens: { pedidoItemId: number; produtoId: number; quantidade: number; descricao: string }[] };

export type ResultadoDoEnvio = {
  pedidoId: number;
  rodadaId: number;
  /** Já estava enviada: nada novo foi gravado (mesmo resultado do primeiro envio). */
  repetido: boolean;
  totalCentavos: number;
  /** Consumo de estoque do envio (nulo se nada baixou: tudo sem ficha). */
  movimentoId: string | null;
  tickets: TicketDoEnvio[];
  /** Itens que foram para a produção sem baixar estoque (sem ficha ou ficha com pendência). */
  /** O nome é o do produto (no combo, o da opção) ou o do adicional. */
  semBaixa: { pedidoItemId: number; produtoId: number; adicionalId: number | null; produto: string; motivo: "sem_ficha" | "ficha_pendente" }[];
  /**
   * Venda sem saldo liberada: quem liberou e o que faltou (só os nomes: quanto faltou fica no
   * movimento de estoque para a contagem; dizer aqui revelaria o saldo a quem conta às cegas).
   */
  liberacao: { usuarioId: number; nome: string; faltaram: string[] } | null;
};

const esquemaEnviar = z
  .object(
    {
      pedidoId: id("Pedido não encontrado."),
      rodadaId: id("Rodada não encontrada."),
      // Envio por partes: só estes itens vão agora; os outros passam para a rodada seguinte.
      itens: z.array(id("Item não encontrado."), { error: "Itens em formato inválido." }).min(1, "Escolha pelo menos um item para enviar.").max(ITENS_POR_RODADA, "Itens demais.").optional(),
      // Venda sem saldo liberada na hora: login e senha de quem libera (supervisor ou gerente).
      liberacao: z.object({ login: z.string(), senha: z.string() }, { error: "Liberação em formato inválido." }).strict().optional(),
    },
    { error: "Envio em formato inválido." },
  )
  .strict();

type ItemDaRodada = { id: number; produto_id: number; quantidade: number; escolha: Record<string, unknown>; observacao: string | null; cliente: string | null };

/** Uma parte do item que passa pela produção e baixa pela sua ficha (no combo, cada opção). */
type Parte = { produtoId: number; tamanhoId: number | null; nome: string; tamanho: string | null; quantidade: number };

/**
 * Envia a rodada para a produção (RC-01). A única passagem: preço aplicado, baixa pela ficha (uma
 * vez), tickets por tipo de produção e outbox, tudo numa transação. A rodada enviada não muda; enviar
 * de novo devolve o mesmo resultado. Falta de saldo: não envia e diz o que falta.
 */
export async function enviarRodada(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
  /**
   * `filaDoEnvio` (plano G3, PR 2): a fila própria do envio (`bancoDoEnvio`), só para a transação que trava o estoque. As
   * conferências de antes e a auditoria da recusa continuam em `db`. Sem ela, tudo em `db`, como sempre.
   */
  opcoes: { filaDoEnvio?: Banco } = {},
): Promise<ResultadoDoEnvio> {
  const quem = await quemLanca(db, ator);
  const d = validar(esquemaEnviar, dados);
  // Rodada já enviada: a liberação não importa (devolve o gravado) e a senha nem é conferida.
  const liberadoPor = d.liberacao && !(await jaEnviada(db, quem, d)) ? await conferirQuemLibera(db, quem, d) : null;
  try {
    return await enviarNaTransacao(opcoes.filaDoEnvio ?? db, quem, d, liberadoPor);
  } catch (e) {
    // A trava do estoque passou da espera máxima (55P03): a transação inteira voltou. Só aqui, fora da transação, vira a
    // recusa "Toque em Enviar de novo" (decisão 0027, "espera máxima do estoque").
    if (esperaDoEstoqueEstourou(e)) throw traduzirEsperaDoEstoque(e, "enviar");
    // Falta de insumo fica rastreável (RC-01 critério 7): a recusa vai para a auditoria.
    if (e instanceof ErroDeRegra && e.dados?.recusaPorFalta === true)
      // Se a auditoria falhar, quem lança ainda vê o motivo da recusa.
      await auditar(db, {
        usuarioId: quem.usuarioId,
        acao: "pedidos.lancar",
        resultado: "recusado",
        alvoTipo: "pedido_rodada",
        alvoId: d.rodadaId,
        detalhes: { motivo: "sem_saldo", pedidoId: d.pedidoId, mensagem: e.message.slice(0, 1000) },
        ip: quem.ip,
      }).catch(() => undefined);
    throw e;
  }
}

/** Faltou saldo ou o produto acabou: o sinal em `dados` decide a auditoria e, na tela, se dá para liberar com a senha. */
function recusaPorFalta(texto: string, podeLiberar: boolean): ErroDeRegra {
  const dados: RecusaPorFalta = { recusaPorFalta: true, podeLiberar };
  return new ErroDeRegra("conflito", `Não dá para enviar: ${texto}`, dados);
}

async function jaEnviada(db: Banco, quem: Ator & { unidadeId: number }, d: z.infer<typeof esquemaEnviar>): Promise<boolean> {
  const r = await sql<{ estado: string }>`SELECT r.estado FROM pedido_rodada r JOIN pedido p ON p.id = r.pedido_id
    WHERE r.id = ${d.rodadaId} AND p.id = ${d.pedidoId} AND p.unidade_id = ${quem.unidadeId}`.execute(db);
  return r.rows[0]?.estado === "enviada";
}

/**
 * Quem libera venda sem saldo e aprova as autorizações do caixa (decisão do responsável, 03/12/2026):
 * supervisor ou gerência (sócio gerente e gerente, decisão 0041). O programador entrou na revisão do PR 366 ("Programador
 * pode fazer tudo!!!", decisão 0011); a separação de funções continua por PESSOA: quem opera o caixa nunca autoriza a si
 * mesmo, e quem tem segundo fator (o programador tem) só libera na própria sessão.
 */
export const CARGOS_QUE_LIBERAM = ["supervisor", "gerente_geral", "gerente", "programador"] as const;

/**
 * Quem libera a venda sem saldo digita login e senha (mesmo controle de tentativas do login) e tem de
 * ter, na unidade do pedido, cargo vigente de supervisor, sócio gerente ou gerente. Pode ser a própria
 * pessoa que lança, se tiver o cargo: digita a senha do mesmo jeito. Quem tem cargo com segundo fator
 * (sócios e administrador, decisão 0041) só libera na própria sessão, já com o segundo fator confirmado:
 * no aparelho de outra pessoa a senha sozinha não vale. Toda tentativa fica na auditoria com quem pediu
 * e qual rodada.
 */
async function conferirQuemLibera(
  db: Banco,
  quem: Ator & { unidadeId: number },
  d: z.infer<typeof esquemaEnviar>,
): Promise<{ id: number; nome: string; cargo: string }> {
  let u: { id: number; nome: string; login: string };
  const contexto = { operacao: "venda_sem_saldo", pedidoPor: quem.usuarioId, pedidoId: d.pedidoId, rodadaId: d.rodadaId };
  try {
    u = await conferirLoginESenha(db, d.liberacao, { ip: quem.ip }, "caixa.autorizar", contexto, { tipo: "pedido_rodada", id: d.rodadaId });
  } catch (e) {
    // Senha errada não desconecta quem está lançando (não é a sessão dele).
    if (e instanceof ErroDeRegra && e.codigo === "nao_autenticado") throw new ErroDeRegra("sem_permissao", "Login ou senha de quem libera incorretos.");
    throw e;
  }
  const vigentes = await cargosVigentes(db, u.id);
  const cargo = vigentes.find((c) => c.unidadeId === quem.unidadeId && (CARGOS_QUE_LIBERAM as readonly string[]).includes(c.cargo));
  const recusar = async (motivo: string, mensagem: string): Promise<never> => {
    await auditar(db, {
      usuarioId: u.id,
      acao: "caixa.autorizar",
      resultado: "recusado",
      alvoTipo: "pedido_rodada",
      alvoId: d.rodadaId,
      detalhes: { motivo, ...contexto },
      ip: quem.ip,
    });
    throw new ErroDeRegra("sem_permissao", mensagem);
  };
  if (!cargo) return recusar("sem_cargo", "Só o supervisor ou o gerente desta loja libera venda sem saldo.");
  // Decisão 0041: para quem tem segundo fator, a senha só vale na própria sessão, com o segundo fator
  // confirmado (a sessão guarda isso). Assim a senha nunca substitui o segundo fator.
  const naPropriaSessao = u.id === quem.usuarioId && quem.segundoFator === "ok";
  if (exigeSegundoFator(vigentes.map((c) => c.cargo)) && !naPropriaSessao)
    return recusar("segundo_fator", `Quem entra com segundo fator, o código do celular (${QUEM_TEM_SEGUNDO_FATOR}), só libera no próprio aparelho, com o login dele. Chame o supervisor ou o gerente.`);
  return { id: u.id, nome: u.nome, cargo: cargo.cargo };
}

/**
 * Rodada já enviada: é repetição só se o que se pede agora foi junto naquele envio. Dois aparelhos
 * enviando partes diferentes ao mesmo tempo (ou um com a tela antiga): o segundo NÃO pode ouvir
 * "enviado" se o item dele ficou para depois; recebe conflito para conferir e enviar de novo.
 */
async function repetirEnvio(trx: Banco, d: z.infer<typeof esquemaEnviar>, pedidoId: number, rodadaId: number): Promise<ResultadoDoEnvio> {
  if (d.itens) {
    const foram = new Set(
      (await sql<{ id: number }>`SELECT id FROM pedido_item WHERE rodada_id = ${rodadaId} AND removido_em IS NULL`.execute(trx)).rows.map((x) => x.id),
    );
    if (d.itens.some((x) => !foram.has(x))) throw new ErroDeRegra("conflito", COMANDA_MUDOU);
  }
  return resultadoGravado(trx, pedidoId, rodadaId);
}

const COMANDA_MUDOU = "A comanda mudou em outro aparelho (alguém enviou ou mexeu nos itens). Confira e envie de novo.";

async function enviarNaTransacao(
  db: Banco,
  quem: Ator & { unidadeId: number },
  d: z.infer<typeof esquemaEnviar>,
  liberadoPor: { id: number; nome: string; cargo: string } | null,
): Promise<ResultadoDoEnvio> {
  // Só o envio da comanda recusa cedo, sem travar, quando não há saldo (decisão 0027, "recusa cedo do estoque"), e espera
  // a trava do estoque no máximo ERP_ESPERA_ESTOQUE_MS ("espera máxima do estoque"; lida antes de abrir a transação). A
  // conexão vem da fila do envio quando há (sem conexão livre em 5 s: "Muitos pedidos ao mesmo tempo", nada gravado).
  const esperaMaximaDoEstoqueMs = esperaDoEstoqueMs();
  return transacaoNaFilaDoEnvio(db, "enviar", (trx) => enviarRodadaNaTrx(trx, quem, d, liberadoPor, { recusarSemTravar: true, esperaMaximaDoEstoqueMs }));
}

export type DadosDoEnvio = z.infer<typeof esquemaEnviar>;

/**
 * O envio da rodada dentro de uma transação já aberta: a confirmação do pagamento online (decisão 0057) libera o pedido
 * na MESMA transação do Pago. Quem chama trava o que precisar antes (na mesma ordem: pedido primeiro).
 * `recusarSemTravar` (só o envio da comanda liga): sem saldo, recusa antes de esperar a trava do estoque. Nunca vale
 * com liberação do supervisor nem com reserva própria da rodada; a confirmação do pagamento online NÃO liga (ali uma
 * recusa vira devolução do dinheiro de um pedido já pago).
 * `esperaMaximaDoEstoqueMs` (só o envio da comanda liga): cada espera por uma trava de linha de item dura no máximo isso
 * (por linha: N itens disputados podem somar N vezes); passou, sai o
 * erro 55P03 cru (a transação inteira volta) e só `enviarRodada` o traduz. A confirmação do pagamento online e o "Pagar"
 * NÃO ligam (esperam a trava como sempre).
 */
export async function enviarRodadaNaTrx(
  trx: Banco,
  quem: Ator & { unidadeId: number },
  d: DadosDoEnvio,
  liberadoPor: { id: number; nome: string; cargo: string } | null,
  /**
   * `sobremesaGuardada` (PR T2c): o envio da sobremesa guardada do pedido do totem, já pago (a conta quitada não impede; só a rodada
   * para depois, inteira, sem envio por partes). Quem chama trava a cobrança antes (`enviarSobremesaNaTrx`).
   */
  opcoes: { recusarSemTravar?: boolean; esperaMaximaDoEstoqueMs?: number; sobremesaGuardada?: boolean } = {},
): Promise<ResultadoDoEnvio> {
  {
    const p = await travarPedido(trx, quem, d.pedidoId, { contaPaga: opcoes.sobremesaGuardada === true }).catch(async (e: unknown) => {
      // Pedido fechado depois do envio: o reenvio ainda devolve o que foi enviado.
      if (e instanceof ErroDeRegra && e.codigo === "conflito") {
        const r = await sql<{ id: number; estado: string }>`SELECT r.id, r.estado FROM pedido_rodada r JOIN pedido p ON p.id = r.pedido_id WHERE r.id = ${d.rodadaId} AND p.id = ${d.pedidoId} AND p.unidade_id = ${quem.unidadeId}`.execute(trx);
        if (r.rows[0]?.estado === "enviada") return null;
      }
      throw e;
    });
    if (p === null) return repetirEnvio(trx, d, d.pedidoId, d.rodadaId);
    const rodada = (
      await sql<{ id: number; estado: string; criada: string; para_depois: boolean }>`
        SELECT id, estado, (extract(epoch FROM criada_em) * 1000000)::bigint::text AS criada, para_depois FROM pedido_rodada
        WHERE id = ${d.rodadaId} AND pedido_id = ${p.id} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!rodada) throw new ErroDeRegra("nao_encontrado", "Rodada não encontrada.");
    if (rodada.estado === "enviada") return repetirEnvio(trx, d, p.id, rodada.id);
    // A conta paga só deixa passar a sobremesa guardada, inteira (PR T2c).
    if (opcoes.sobremesaGuardada && (d.itens || !rodada.para_depois)) throw new ErroDeRegra("conflito", "A conta deste pedido já foi paga. Para outro pedido, abra outra comanda.");

    // Envio por partes (decisão 0034): o que não foi escolhido sai desta rodada agora e volta, igual,
    // na rodada seguinte (criada no fim, depois de esta virar enviada). Falhou o envio, nada muda.
    let paraDepois: number[] = [];
    if (d.itens) {
      const ativos = (await sql<{ id: number }>`SELECT id FROM pedido_item WHERE rodada_id = ${rodada.id} AND removido_em IS NULL`.execute(trx)).rows.map((x) => x.id);
      const escolhidos = new Set(d.itens);
      if (escolhidos.size !== d.itens.length) throw new ErroDeRegra("dados_invalidos", "O mesmo item veio duas vezes.");
      if (d.itens.some((x) => !ativos.includes(x))) throw new ErroDeRegra("conflito", COMANDA_MUDOU);
      paraDepois = ativos.filter((x) => !escolhidos.has(x));
      // O prêmio do Clube vai na rodada em que foi trocado (parte 5b da 0072; o banco também recusa copiá-lo).
      if (paraDepois.length && (await sql`SELECT 1 FROM clube_resgate_item WHERE pedido_item_id = ANY(${paraDepois}::int[]) LIMIT 1`.execute(trx)).rows.length)
        throw new ErroDeRegra("conflito", "O prêmio do Clube vai na rodada em que foi trocado: envie com ele.");
      if (paraDepois.length) {
        if (await reservaAtiva(trx, rodada.id)) throw new ErroDeRegra("conflito", RODADA_RESERVADA);
        await sql`UPDATE pedido_item SET removido_por = ${quem.usuarioId}, removido_em = clock_timestamp() WHERE id = ANY(${paraDepois}::int[])`.execute(trx);
      }
    }

    const itens = (
      await sql<ItemDaRodada>`
        SELECT id, produto_id, quantidade, escolha, observacao, cliente FROM pedido_item
        WHERE rodada_id = ${rodada.id} AND removido_em IS NULL ORDER BY id`.execute(trx)
    ).rows;
    if (itens.length === 0) throw new ErroDeRegra("dados_invalidos", "A rodada não tem itens para enviar.");
    // Delivery é rígido (decisão 0006): só a loja física vende sem saldo com liberação.
    if (liberadoPor && p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery não pode ser liberado sem saldo.");

    // 1 e 2. Preço aplicado (relido e gravado), partes da produção e consumo pela ficha.
    const { partesDoItem, tipos, linhas, paraBaixar, areaPadrao } = await montarConsumo(trx, p.canal, itens, true);
    // "Acabou" marcado depois do lançamento: não vai para a produção (nem com liberação).
    // O próprio item (o combo também pode ser marcado) e cada parte que vai para a produção.
    const produtosDaRodada = [...itens.map((i) => i.produto_id), ...[...partesDoItem.values()].flatMap((x) => x.partes.map((pt) => pt.produtoId))];
    const acabou = await impedimentoDeVenda(trx, quem.unidadeId, p.canal, produtosDaRodada, { soAcabou: true });
    if (acabou) throw recusaPorFalta(`${acabou} Tire o item da rodada.`, false);
    // A reserva da rodada (pagamento online aguardando): convertida nesta baixa, não disputa com ela mesma.
    const reserva = await reservaAtiva(trx, rodada.id);

    // 3 e 4. Detalhamento do consumo, tickets por tipo de produção (combo: cada opção na tela do seu tipo) e o evento de cada
    // ticket na outbox: na MESMA transação, mas ANTES da trava do estoque (decisão 0027, "trava do estoque mais curta"; plano
    // G3, PR 4). Nada disso depende da baixa; a linha do item fica presa só do `FOR UPDATE` ao COMMIT, então o que roda
    // depois dela é espera para os outros envios do mesmo item. Recusou (sem saldo, trava ocupada), a transação volta inteira.
    const porTipo = new Map<number, { pedidoItemId: number; produtoId: number; quantidade: number; descricao: string }[]>();
    for (const i of itens) {
      const x = partesDoItem.get(i.id)!;
      for (const pt of x.partes) {
        const t = tipos.get(pt.produtoId);
        if (!t?.tipoId) continue; // não passa pela produção (ex.: bebida pronta)
        const pedacos = [
          pt.tamanho ? `${pt.nome} (${pt.tamanho})` : pt.nome,
          x.combo ? `do combo ${x.produtoNome}` : null,
          ...x.adicionais.map((a) => `+ ${a.quantidade > 1 ? `${a.quantidade}x ` : ""}${a.nome}`),
          i.observacao ? `Obs.: ${i.observacao}` : null,
          i.cliente ? `Cliente: ${i.cliente}` : null,
        ].filter(Boolean);
        const lista = porTipo.get(t.tipoId) ?? [];
        lista.push({ pedidoItemId: i.id, produtoId: pt.produtoId, quantidade: pt.quantidade, descricao: pedacos.join(" · ").slice(0, 500) });
        porTipo.set(t.tipoId, lista);
      }
    }
    let gravouAntes = false;
    const gravarAntesDaTrava = async () => {
      if (gravouAntes) return;
      gravouAntes = true;
      await gravarConsumo(trx, linhas, areaPadrao);
      for (const [tipoId, lista] of [...porTipo.entries()].sort((a, b) => a[0] - b[0])) {
        const t = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodada.id}, ${tipoId}) RETURNING id`.execute(trx)).rows[0]!;
        // Num comando só, na ordem da lista (o id segue o ordinal). A lista nunca é vazia: o tipo só entra no mapa com um item.
        await sql`
          INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao)
          SELECT ${t.id}::int, x.pedido_item_id, x.produto_id, x.quantidade, x.descricao
          FROM unnest(${lista.map((it) => it.pedidoItemId)}::int[], ${lista.map((it) => it.produtoId)}::int[], ${lista.map((it) => it.quantidade)}::int[], ${lista.map((it) => it.descricao)}::text[])
            WITH ORDINALITY AS x(pedido_item_id, produto_id, quantidade, descricao, ordem) ORDER BY x.ordem`.execute(trx);
        await sql`
          INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
          VALUES ('producao.ticket_criado', 'producao_ticket', ${String(t.id)}, ${JSON.stringify({ ticketId: t.id, rodadaId: rodada.id, pedidoId: p.id, tipoProducaoId: tipoId })}::jsonb)`.execute(trx);
      }
    };
    let movimentoId: string | null = null;
    if (paraBaixar.length) {
      try {
        const r = await consumirNaTransacao(trx, {
          autorId: quem.usuarioId,
          // Com o instante em que a rodada nasceu: o id sozinho poderia repetir se o banco de
          // homologação fosse refeito com o estoque guardado.
          chave: `pedido_rodada:${rodada.id}:${rodada.criada}`,
          itens: paraBaixar,
          origemTipo: "pedido",
          origemId: String(p.id),
          motivo: "venda",
          mostrarSaldo: pode(quem.cargoAtivo, "estoque.desfazer"),
          permitirFalta: liberadoPor !== null,
          // Recusa cedo só sem liberação e sem reserva própria (a reserva já segura o saldo desta rodada).
          recusarSemTravar: opcoes.recusarSemTravar === true && liberadoPor === null && !reserva,
          // Espera máxima pela trava (decisão 0027, "espera máxima do estoque"): vale também com liberação e com reserva
          // própria, porque quem envia aqui é o atendente, que toca de novo; a confirmação do Pix nunca passa isto.
          ...(opcoes.esperaMaximaDoEstoqueMs === undefined ? {} : { esperaMaximaMs: opcoes.esperaMaximaDoEstoqueMs }),
          // Detalhamento, tickets e outbox do ticket: depois da recusa cedo, logo antes da trava (PR 4 do plano G3).
          antesDaTrava: gravarAntesDaTrava,
          // Delivery sem reserva própria (expirou, ou pagamento na entrega): a margem vale aqui também.
          reservas: { exceto: reserva?.id ?? null, margemOnline: p.canal === "delivery" && !reserva },
        });
        movimentoId = r.movimentoId;
        if (liberadoPor && r.faltas.length) {
          await sql`INSERT INTO pedido_rodada_liberacao (rodada_id, autorizado_por, cargo, faltas)
            VALUES (${rodada.id}, ${liberadoPor.id}, ${liberadoPor.cargo}, ${JSON.stringify(r.faltas)}::jsonb)`.execute(trx);
          await auditar(trx, {
            usuarioId: liberadoPor.id,
            acao: "caixa.autorizar",
            resultado: "permitido",
            alvoTipo: "pedido_rodada",
            alvoId: rodada.id,
            detalhes: { operacao: "venda_sem_saldo", pedidoId: p.id, pedidoPor: quem.usuarioId, cargo: liberadoPor.cargo, movimentoId: r.movimentoId, faltas: r.faltas },
            ip: quem.ip,
          });
          // RC-09: a venda autorizada sem saldo pede a contagem do item (o físico pode estar certo e o
          // sistema errado). Um aviso para quem cuida de cada área.
          const refs = (
            await sql<{ id: number; ingrediente_id: number | null; preparo_id: number | null }>`
              SELECT id, ingrediente_id, preparo_id FROM estoque_item WHERE id = ANY(${r.faltas.map((f) => f.itemId)}::int[])`.execute(trx)
          ).rows;
          const porArea = new Map<AreaEstoque, string[]>();
          for (const f of r.faltas) {
            const e = refs.find((x) => x.id === f.itemId);
            const alvo = paraBaixar.find((b) => (e?.ingrediente_id != null ? b.ingredienteId === e.ingrediente_id : b.preparoId === e?.preparo_id));
            const area: AreaEstoque = f.area ?? alvo?.area ?? "cozinha";
            porArea.set(area, [...(porArea.get(area) ?? []), f.nome]);
          }
          for (const [area, nomes] of porArea)
            await criarAviso(trx, {
              unidadeId: quem.unidadeId,
              paraCargos: quemCuidaDaArea(area),
              tipo: "estoque.contar_venda_sem_saldo",
              texto: `${liberadoPor.nome} liberou venda sem saldo no pedido ${p.id}. Conte: ${[...new Set(nomes)].join(", ")}.`.slice(0, 500),
              dados: { pedidoId: p.id, rodadaId: rodada.id },
            });
        }
      } catch (e) {
        if (e instanceof ErroDeRegra && e.dados?.semSaldo === true) {
          const podeLiberar = p.canal === "loja" && !liberadoPor;
          throw recusaPorFalta(`${e.message.charAt(0).toLowerCase()}${e.message.slice(1)}${podeLiberar ? " O supervisor ou o gerente pode liberar com a senha." : ""}`, podeLiberar);
        }
        throw e;
      }
    }
    // Sem baixa (nada com ficha), ou se a baixa não chamou o gancho: grava aqui (o gancho grava uma vez só).
    await gravarAntesDaTrava();

    // A reserva vira a baixa (na mesma transação): o livre para venda não cai de novo.
    if (reserva)
      await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por, movimento_id) VALUES (${reserva.id}, 'convertida', ${quem.usuarioId}, ${movimentoId}::bigint)`.execute(trx);

    // Um evento por rodada, mesmo sem ticket (rodada só de bebida pronta): o resto do sistema sabe do envio.
    await sql`
      INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
      VALUES ('pedido.rodada_enviada', 'pedido_rodada', ${String(rodada.id)}, ${JSON.stringify({ rodadaId: rodada.id, pedidoId: p.id, movimentoId })}::jsonb)`.execute(trx);

    // 5. A rodada vira enviada (depois disso, nada dela muda).
    await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${quem.usuarioId}, enviada_em = clock_timestamp(), movimento_id = ${movimentoId}::bigint WHERE id = ${rodada.id}`.execute(trx);
    await sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${rodada.id}, ${rodada.estado}, 'enviada', ${quem.usuarioId})`.execute(trx);
    // O Clube pelo QR da mesa (decisão 0072, parte 5e; B3 da revisão do PR 419): o banco decidiu agora, no primeiro envio com
    // item de cada membro, se a comanda dele ganha pontos (o teto de 2 por dia). Os sócios recebem um alerta por comanda e
    // conta que ficou sem pontos, só com o número da conta e do pedido. Só na loja física, e só no pedido de MESA (o único que
    // tem o Clube pelo QR): o pedido do totem (canal loja, sem mesa) vai para a cozinha pelo worker, que não lê o Clube da mesa
    // (revisão do PR T2a, B1).
    if (p.canal === "loja" && (await sql<{ m: boolean }>`SELECT mesa IS NOT NULL AS m FROM pedido WHERE id = ${p.id}`.execute(trx)).rows[0]!.m) {
      const semPontos = await sql<{ conta_id: number }>`
        SELECT l.conta_id FROM mesa_sessao_clube_pontos mp JOIN mesa_sessao_clube l ON l.id = mp.link_id
        WHERE mp.rodada_id = ${rodada.id} AND NOT mp.ganha_pontos ORDER BY l.conta_id`.execute(trx);
      for (const x of semPontos.rows)
        await criarAlerta(trx, {
          unidadeId: quem.unidadeId,
          paraCargos: CARGOS.filter((c) => pode(c, "clube.ver_membros")),
          tipo: "clube_comanda_sem_pontos",
          texto: `Clube E-MOTION: a conta nº ${x.conta_id} já ganha pontos em 2 comandas hoje e usou o Clube pelo QR Code da mesa em mais uma (pedido ${p.id}), sem pontos. Veja em "Clube: membros", na visão "Comandas do Clube".`,
          prioridade: "normal",
          dados: { pedidoId: String(p.id), contaId: x.conta_id, origem: "mesa" },
        });
    }
    if (paraDepois.length) {
      // Os que ficaram para depois: a mesma escolha, de quem lançou, na rodada seguinte (aberta).
      const nova = (
        await sql<{ id: number }>`
          INSERT INTO pedido_rodada (pedido_id, numero, criada_por)
          VALUES (${p.id}, (SELECT max(numero) + 1 FROM pedido_rodada WHERE pedido_id = ${p.id}), ${quem.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!;
      await sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${nova.id}, NULL, 'aberta', ${quem.usuarioId})`.execute(trx);
      await sql`
        INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, observacao, origem, cliente, lancado_por, sessao_id, lancado_em, veio_de)
        SELECT ${nova.id}, produto_id, quantidade, escolha, observacao, origem, cliente, lancado_por, sessao_id, lancado_em, id
        FROM pedido_item WHERE id = ANY(${paraDepois}::int[]) ORDER BY id`.execute(trx);
    }
    // RC-20: o celular cuja parte foi para a cozinha sai do "Encerrei" e pode pedir mais.
    await sql`
      INSERT INTO mesa_sessao_evento (sessao_id, tipo, por)
      SELECT DISTINCT sessao_id, 'enviado', ${quem.usuarioId}::int FROM pedido_item
      WHERE rodada_id = ${rodada.id} AND removido_em IS NULL AND sessao_id IS NOT NULL ORDER BY sessao_id`.execute(trx);
    const r = await resultadoGravado(trx, p.id, rodada.id);
    return { ...r, repetido: false };
  }
}

type LinhaDeConsumo = { pedidoItemId: number; produtoId: number; adicionalId: number | null; fichaId: number | null; versaoId: number | null; ref: ItemDoConsumo | null; f: Fracao | null; semBaixa: "sem_ficha" | "ficha_pendente" | null; motivo: string | null };

/**
 * Grava o detalhamento do consumo num comando só, na ordem das linhas (o id segue o ordinal), na transação do envio. Os gatilhos
 * e as conferências do banco continuam por linha: uma linha recusada desfaz o envio inteiro.
 */
async function gravarConsumo(trx: Banco, linhas: LinhaDeConsumo[], areaPadrao: Map<string, AreaEstoque>): Promise<void> {
  if (!linhas.length) return;
  const coluna = <T>(valor: (l: LinhaDeConsumo) => T) => linhas.map(valor);
  await sql`
    INSERT INTO pedido_item_consumo (pedido_item_id, produto_id, adicional_id, ficha_id, ficha_versao_id, ingrediente_id, preparo_id, area, quantidade, exata, sem_baixa, motivo)
    SELECT x.pedido_item_id, x.produto_id, x.adicional_id, x.ficha_id, x.ficha_versao_id, x.ingrediente_id, x.preparo_id, x.area, x.quantidade, x.exata, x.sem_baixa, x.motivo
    FROM unnest(
      ${coluna((l) => l.pedidoItemId)}::int[], ${coluna((l) => l.produtoId)}::int[], ${coluna((l) => l.adicionalId)}::int[],
      ${coluna((l) => l.fichaId)}::int[], ${coluna((l) => l.versaoId)}::int[],
      ${coluna((l) => l.ref?.ingredienteId ?? null)}::int[], ${coluna((l) => l.ref?.preparoId ?? null)}::int[],
      ${coluna((l) => (l.ref ? (l.ref.area ?? areaPadrao.get(chaveDaRef(l.ref))!) : null))}::text[],
      ${coluna((l) => (l.f ? l.f.texto(4) : null))}::numeric[], ${coluna((l) => (l.f ? `${l.f.n}/${l.f.d}` : null))}::text[],
      ${coluna((l) => l.semBaixa)}::text[], ${coluna((l) => l.motivo)}::text[]
    ) WITH ORDINALITY AS x(pedido_item_id, produto_id, adicional_id, ficha_id, ficha_versao_id, ingrediente_id, preparo_id, area, quantidade, exata, sem_baixa, motivo, ordem)
    ORDER BY x.ordem`.execute(trx);
}

/**
 * O que a rodada vai consumir (o mesmo para enviar e para reservar): preço relido no servidor (gravado
 * no item só no envio), partes que vão para a produção e consumo pela ficha em fração exata, somado
 * por item do estoque e área.
 */
async function montarConsumo(trx: Banco, canal: "loja" | "delivery", itens: ItemDaRodada[], gravarPreco: boolean) {
  // 1. Preço aplicado (relido do banco) e as partes que vão para a produção.
  const partesDoItem = new Map<number, { partes: Parte[]; adicionais: { id: number; nome: string; quantidade: number }[]; produtoNome: string; combo: boolean }>();
  for (const i of itens) {
    const preco = await calcularPrecoDoItem(trx, i.produto_id, canal, i.escolha);
    const unitario = preco.unitarioCentavos;
    const totalItem = unitario * i.quantidade;
    // O preço do item do pedido online já vem gravado do "Pagar" (o que o cliente pagou; decisão 0057): não muda no envio.
    if (gravarPreco)
      await sql`UPDATE pedido_item SET unitario_centavos = ${unitario}, total_centavos = ${totalItem}, preco = ${JSON.stringify(preco)}::jsonb
        WHERE id = ${i.id} AND unitario_centavos IS NULL`.execute(trx);
    const produto = (await sql<{ nome: string }>`SELECT nome FROM produto WHERE id = ${i.produto_id}`.execute(trx)).rows[0]!;
    const partes: Parte[] = preco.combo.length
      ? preco.combo.map((c) => ({ produtoId: c.produtoId, tamanhoId: c.tamanhoId, nome: c.produto, tamanho: c.tamanho, quantidade: i.quantidade }))
      : [{ produtoId: i.produto_id, tamanhoId: preco.tamanho?.id ?? null, nome: produto.nome, tamanho: preco.tamanho?.nome ?? null, quantidade: i.quantidade }];
    partesDoItem.set(i.id, { partes, adicionais: preco.adicionais.map((a) => ({ id: a.id, nome: a.nome, quantidade: a.quantidade })), produtoNome: produto.nome, combo: preco.combo.length > 0 });
  }

  // 2. Consumo pela ficha, em fração exata (multiplica e só depois arredonda).
  const tipos = await tiposDosProdutos(trx, [...new Set([...partesDoItem.values()].flatMap((x) => x.partes.map((pt) => pt.produtoId)))]);
  const linhas: LinhaDeConsumo[] = [];
  const semBaixa: ResultadoDoEnvio["semBaixa"] = [];
  for (const i of itens) {
    const x = partesDoItem.get(i.id)!;
    const alvos: { produtoId: number; adicionalId: number | null; nome: string; tipo: "tamanho" | "produto" | "adicional"; alvoId: number; vezes: number; area: AreaEstoque | undefined }[] = [];
    for (const pt of x.partes) {
      const area = tipos.get(pt.produtoId)?.area;
      if (pt.tamanhoId !== null && (await fichaAtiva(trx, "tamanho", pt.tamanhoId)) !== null) alvos.push({ produtoId: pt.produtoId, adicionalId: null, nome: pt.nome, tipo: "tamanho", alvoId: pt.tamanhoId, vezes: pt.quantidade, area });
      else alvos.push({ produtoId: pt.produtoId, adicionalId: null, nome: pt.nome, tipo: "produto", alvoId: pt.produtoId, vezes: pt.quantidade, area });
    }
    // Adicional: a ficha dele, vezes a quantidade dele em cada unidade do item. Sai da área do item
    // (no combo, da área do item do estoque, que não tem tipo).
    const areaDoItem = x.combo ? undefined : tipos.get(i.produto_id)?.area;
    for (const a of x.adicionais) alvos.push({ produtoId: i.produto_id, adicionalId: a.id, nome: a.nome, tipo: "adicional", alvoId: a.id, vezes: a.quantidade * i.quantidade, area: areaDoItem });
    for (const al of alvos) {
      const fichaId = await fichaAtiva(trx, al.tipo, al.alvoId);
      if (fichaId === null) {
        // Sem ficha (produto ou adicional): vai sem baixa e fica registrado (decisão 0031, item 6).
        linhas.push({ pedidoItemId: i.id, produtoId: al.produtoId, adicionalId: al.adicionalId, fichaId: null, versaoId: null, ref: null, f: null, semBaixa: "sem_ficha", motivo: null });
        semBaixa.push({ pedidoItemId: i.id, produtoId: al.produtoId, adicionalId: al.adicionalId, produto: al.nome, motivo: "sem_ficha" });
        continue;
      }
      let ficha;
      try {
        ficha = await consumoDaFicha(trx, fichaId);
      } catch (e) {
        if (!(e instanceof ErroDeRegra) || e.codigo !== "conflito") throw e;
        linhas.push({ pedidoItemId: i.id, produtoId: al.produtoId, adicionalId: al.adicionalId, fichaId, versaoId: null, ref: null, f: null, semBaixa: "ficha_pendente", motivo: e.message.slice(0, 500) });
        semBaixa.push({ pedidoItemId: i.id, produtoId: al.produtoId, adicionalId: al.adicionalId, produto: al.nome, motivo: "ficha_pendente" });
        continue;
      }
      for (const c of ficha.consumo) {
        const [n, dd] = c.exata.split("/");
        const f = new Fracao(BigInt(n!), BigInt(dd!)).vezes(Fracao.inteiro(al.vezes));
        const ref: ItemDoConsumo = c.ingredienteId !== null ? { ingredienteId: c.ingredienteId, quantidade: f, area: al.area } : { preparoId: c.preparoId!, quantidade: f, area: al.area };
        linhas.push({ pedidoItemId: i.id, produtoId: al.produtoId, adicionalId: al.adicionalId, fichaId, versaoId: ficha.versaoId, ref, f, semBaixa: null, motivo: null });
      }
    }
  }

  // 3. Baixa única (RC-01): soma por item do estoque e área em fração exata (uma mesa grande não
  // passa do limite de linhas do lançamento), arredonda uma vez e baixa numa chamada só. O que
  // arredonda para zero (ficha que rende muito) fica só no detalhamento.
  // A área de cada linha já resolvida (sem tipo de produção: a do item), para somar o que é igual.
  const areaPadrao = await areasDosItens(trx, linhas.flatMap((l) => (l.ref ? [l.ref] : [])));
  for (const l of linhas) if (l.ref && l.ref.area === undefined) l.ref = { ...l.ref, area: areaPadrao.get(chaveDaRef(l.ref))! };
  const somas = new Map<string, ItemDoConsumo & { quantidade: Fracao }>();
  for (const l of linhas) {
    if (!l.ref || l.f!.ehZero()) continue;
    const k = `${chaveDaRef(l.ref)}:${l.ref.area ?? ""}`;
    const atual = somas.get(k);
    if (atual) atual.quantidade = atual.quantidade.mais(l.f!);
    else somas.set(k, { ...l.ref, quantidade: l.f! });
  }
  const paraBaixar = [...somas.values()].filter((x) => q4DaFracao(x.quantidade) > 0n);
  return { partesDoItem, tipos, linhas, semBaixa, paraBaixar, areaPadrao };
}

/** A reserva ativa da rodada (trava a linha: converter, soltar e reservar não correm juntos). */
export async function reservaAtiva(trx: Banco, rodadaId: number): Promise<{ id: number; expiraEm: Date } | null> {
  const r = await sql<{ id: number; expira_em: Date }>`
    SELECT r.id, r.expira_em FROM estoque_reserva r
    WHERE r.rodada_id = ${rodadaId} AND r.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)
    ORDER BY r.id DESC LIMIT 1 FOR UPDATE OF r`.execute(trx);
  return r.rows[0] ? { id: r.rows[0].id, expiraEm: r.rows[0].expira_em } : null;
}

const esquemaReservar = z
  .object(
    {
      pedidoId: id("Pedido não encontrado."),
      rodadaId: id("Rodada não encontrada."),
      /** Prazo da reserva em minutos (padrão 15; até 60). */
      minutos: z.number({ error: "Prazo da reserva inválido." }).int("Prazo da reserva inválido.").min(1, "Prazo da reserva inválido.").max(60, "Prazo da reserva de no máximo 60 minutos.").optional(),
    },
    { error: "Reserva em formato inválido." },
  )
  .strict();

export type ResultadoDaReserva = { reservaId: number; rodadaId: number; expiraEm: Date; repetido: boolean };

/** Prazo padrão da reserva (hipótese da decisão 0031: o tempo de pagar online). */
export const MINUTOS_DA_RESERVA = 15;

/**
 * Reserva o que a rodada vai consumir (RC-01, L = F - B - R): pedido que espera confirmação
 * (pagamento online, E26) segura os ingredientes por um prazo, sem baixar. O físico não muda; o livre
 * para venda dos outros pedidos cai. Sem saldo livre (descontado o que outros reservaram), recusa e
 * diz o que falta. A rodada já reservada devolve a reserva ativa. No envio a reserva vira a baixa.
 * Item sem ficha completa não reserva (como não baixa).
 */
export async function reservarRodada(db: Banco, ator: Ator | null, dados: unknown): Promise<ResultadoDaReserva> {
  const quem = await quemLanca(db, ator);
  const d = validar(esquemaReservar, dados);
  return db.transaction().execute(async (trx) => {
    const p = await travarPedido(trx, quem, d.pedidoId);
    const rodada = (await sql<{ id: number; estado: string }>`SELECT id, estado FROM pedido_rodada WHERE id = ${d.rodadaId} AND pedido_id = ${p.id} FOR UPDATE`.execute(trx)).rows[0];
    if (!rodada) throw new ErroDeRegra("nao_encontrado", "Rodada não encontrada.");
    if (rodada.estado === "enviada") throw new ErroDeRegra("conflito", "Esta rodada já foi enviada: não precisa de reserva.");
    const ja = await reservaAtiva(trx, rodada.id);
    if (ja) return { reservaId: ja.id, rodadaId: rodada.id, expiraEm: ja.expiraEm, repetido: true };
    const r = await reservarRodadaNaTrx(trx, quem, p, rodada.id, d.minutos ?? MINUTOS_DA_RESERVA);
    if ("faltam" in r) {
      const msg = `Não dá para reservar: sem saldo de ${r.faltam.join("; ")}.`;
      // Recusa fica na auditoria (fora da transação que vai ser desfeita), como no envio.
      await auditar(db, {
        usuarioId: quem.usuarioId,
        acao: "pedidos.lancar",
        resultado: "recusado",
        alvoTipo: "pedido_rodada",
        alvoId: rodada.id,
        detalhes: { motivo: "sem_saldo", operacao: "reservar", pedidoId: p.id, mensagem: msg.slice(0, 1000) },
        ip: quem.ip,
      }).catch(() => undefined);
      throw new ErroDeRegra("conflito", msg);
    }
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pedidos.lancar",
      resultado: "permitido",
      alvoTipo: "pedido_rodada",
      alvoId: rodada.id,
      detalhes: { operacao: "reservar", pedidoId: p.id, reservaId: r.reservaId, minutos: d.minutos ?? MINUTOS_DA_RESERVA },
      ip: quem.ip,
    });
    return { reservaId: r.reservaId, rodadaId: rodada.id, expiraEm: r.expiraEm, repetido: false };
  });
}

/** O que a reserva fez: a reserva gravada, ou o que falta (nada gravado). */
export type ReservaNaTrx = { reservaId: number; expiraEm: Date } | { faltam: string[] };

/**
 * A reserva dentro de uma transação já aberta (o "Pagar" da loja online, decisão 0057), com o pedido e a rodada já
 * travados e sem reserva ativa. Confere o livre para venda (descontado o que outros reservaram e, no delivery, a margem de
 * segurança) de cada item do estoque somado na rodada inteira: adicionais e ingredientes divididos entre produtos disputam
 * o mesmo saldo. Sem saldo: devolve o que falta e não grava nada. Produto que não pode ser vendido agora: recusa.
 */
export async function reservarRodadaNaTrx(
  trx: Banco,
  quem: Ator & { unidadeId: number },
  p: LinhaDoPedido,
  rodadaId: number,
  minutos: number,
  /**
   * `porcentoDoLivre`: o pedido online reserva no máximo esta parte do livre de cada item (decisão 0057).
   * `porcentoGeralDoLivre`: somados, os pedidos online esperando o pagamento nunca reservam mais do que esta parte do livre
   * (o livre contado como se nenhum pedido online reservasse; decisão 0059). Conferido sob a trava dos itens do estoque:
   * dois "Pagar" ao mesmo tempo nunca passam do teto.
   */
  opcoes: { porcentoDoLivre?: number; porcentoGeralDoLivre?: number } = {},
): Promise<ReservaNaTrx> {
  const r = await reservarRodadasNaTrx(trx, quem, p, [rodadaId], minutos, opcoes);
  return "faltam" in r ? r : { reservaId: r.reservas[0]!.reservaId, expiraEm: r.reservas[0]!.expiraEm };
}

/**
 * A reserva de VÁRIAS rodadas do mesmo pedido de uma vez (PR T2c: a principal e a sobremesa guardada para depois, no "Pagar" do
 * totem), com os tetos SOMADOS: o que as rodadas consomem juntas é conferido contra o livre e os tetos, como se fosse uma rodada
 * só (o pedido não reserva mais por ter sido dividido). Cada rodada ganha a sua reserva, com as próprias linhas: cada uma vira
 * baixa no envio dela. Sem saldo: devolve o que falta e não grava nada.
 */
export async function reservarRodadasNaTrx(
  trx: Banco,
  quem: Ator & { unidadeId: number },
  p: LinhaDoPedido,
  rodadaIds: readonly number[],
  minutos: number,
  opcoes: { porcentoDoLivre?: number; porcentoGeralDoLivre?: number } = {},
): Promise<{ reservas: { rodadaId: number; reservaId: number; expiraEm: Date }[] } | { faltam: string[] }> {
  const porRodada: { rodadaId: number; paraBaixar: Awaited<ReturnType<typeof montarConsumo>>["paraBaixar"]; inicio: number }[] = [];
  const produtos: number[] = [];
  let inicio = 0;
  for (const rodadaId of rodadaIds) {
    const itens = (
      // A reserva só precisa do produto, da escolha e da quantidade (o papel do totem não lê observação nem cliente; PR T2a).
      await sql<ItemDaRodada>`SELECT id, produto_id, quantidade, escolha, NULL::text AS observacao, NULL::text AS cliente FROM pedido_item WHERE rodada_id = ${rodadaId} AND removido_em IS NULL ORDER BY id`.execute(trx)
    ).rows;
    if (itens.length === 0) throw new ErroDeRegra("dados_invalidos", "A rodada não tem itens para reservar.");
    const { paraBaixar, partesDoItem } = await montarConsumo(trx, p.canal, itens, false);
    produtos.push(...itens.map((i) => i.produto_id), ...[...partesDoItem.values()].flatMap((x) => x.partes.map((pt) => pt.produtoId)));
    porRodada.push({ rodadaId, paraBaixar, inicio });
    inicio += paraBaixar.length;
  }
  const impede = await impedimentoDeVenda(trx, quem.unidadeId, p.canal, produtos);
  if (impede) throw new ErroDeRegra("conflito", `Não dá para reservar: ${impede}`);
  const m = motorDoEstoque;
  const todos = porRodada.flatMap((x) => x.paraBaixar);
  const ids = await m.garantirItens(trx, todos);
  const mostrar = pode(quem.cargoAtivo, "estoque.desfazer");
  type ItensDoEstoque = Map<number, { areaPadrao: AreaEstoque; nome: string; unidade: string }>;
  /** O que um pedaço da lista consome, somado por item do estoque e área (na ordem de id: a mesma ordem das travas). */
  const somar = (lista: typeof todos, desde: number, itensDoEstoque: ItensDoEstoque) => {
    const somas = new Map<string, { itemId: number; area: AreaEstoque; q: bigint }>();
    lista.forEach((x, k) => {
      const id = ids[desde + k]!;
      const area = x.area ?? itensDoEstoque.get(id)!.areaPadrao;
      const ch = `${id}:${area}`;
      const q = q4DaFracao(x.quantidade as Fracao);
      const atual = somas.get(ch);
      if (atual) atual.q += q;
      else somas.set(ch, { itemId: id, area, q });
    });
    return [...somas.values()].filter((x) => x.q > 0n).sort((a, b) => a.itemId - b.itemId || a.area.localeCompare(b.area));
  };
  // O que falta, com os itens lidos (sem trava) ou travados: a MESMA conta nas duas vezes, com as rodadas somadas.
  const conferir = async (itensDoEstoque: ItensDoEstoque, cedo: boolean) => {
    const faltam: string[] = [];
    for (const x of somar(todos, 0, itensDoEstoque)) {
      // Uma leitura só por item e área (o livre, o reservado, a margem e o reservado online no mesmo instante): sem a
      // trava, leituras separadas podiam juntar o antes e o depois de uma gravação de outra conexão.
      // Delivery segura a margem de segurança do item (RC-09; decisão 0033).
      const f = await fotoParaVenda(trx, x.itemId, x.area, { margem: p.canal === "delivery", online: opcoes.porcentoGeralDoLivre !== undefined, cedo });
      const margem = f.margem;
      // Livre para venda (L = F - B - R): em uso + guardado sem bloqueio nem vencido, menos o reservado ativo.
      const bruto = quantoHaParaVenda(f.livre, f.reservado, 0n);
      const livre = quantoHaParaVenda(bruto, 0n, margem);
      let teto = opcoes.porcentoDoLivre !== undefined ? (livre * BigInt(opcoes.porcentoDoLivre)) / 100n : livre;
      if (opcoes.porcentoGeralDoLivre !== undefined) {
        const online = f.reservadoOnline;
        const semOnline = quantoHaParaVenda(bruto + online, 0n, margem);
        const geral = (semOnline * BigInt(opcoes.porcentoGeralDoLivre)) / 100n - online;
        if (geral < teto) teto = geral > 0n ? geral : 0n;
      }
      if (teto < x.q) {
        const it = itensDoEstoque.get(x.itemId)!;
        faltam.push(mostrar ? `"${it.nome}" (precisa ${textoQ4(x.q)} ${it.unidade}, há ${textoQ4(teto)} ${it.unidade} livre)` : `"${it.nome}" (precisa ${textoQ4(x.q)} ${it.unidade})`);
      }
    }
    return faltam;
  };
  // Recusa cedo, sem travar (decisão 0027, "recusa cedo do estoque"): sem saldo, não entra na fila da trava dos itens.
  // A reserva nunca roda na confirmação do pagamento online, e quem chama já conferiu que a rodada não tem reserva ativa.
  const cedo = await conferir(await m.lerItens(trx, ids), true);
  if (cedo.length) return { faltam: cedo };
  // Mesma ordem de travas da baixa (pedido, rodada, itens do estoque por id): sem impasse. Com a trava, confere de novo
  // (a que vale: outro pedido pode ter levado o saldo entre a leitura e a trava).
  const travados = await m.travarItens(trx, ids);
  const faltam = await conferir(travados, false);
  if (faltam.length) return { faltam };
  const reservas: { rodadaId: number; reservaId: number; expiraEm: Date }[] = [];
  for (const x of porRodada) {
    const r = (
      await sql<{ id: number; expira_em: Date }>`
        INSERT INTO estoque_reserva (rodada_id, expira_em, por)
        VALUES (${x.rodadaId}, clock_timestamp() + make_interval(mins => ${minutos}), ${quem.usuarioId}) RETURNING id, expira_em`.execute(trx)
    ).rows[0]!;
    for (const l of somar(x.paraBaixar, x.inicio, travados))
      await sql`INSERT INTO estoque_reserva_linha (reserva_id, item_id, area, quantidade) VALUES (${r.id}, ${l.itemId}, ${l.area}, ${textoQ4(l.q)}::numeric)`.execute(trx);
    reservas.push({ rodadaId: x.rodadaId, reservaId: r.id, expiraEm: r.expira_em });
  }
  return { reservas };
}

/** Quanto vale a reserva da sobremesa guardada depois da confirmação do pagamento (PR T2c): o prazo de 45 minutos e a folga. */
export const RESERVA_DA_SOBREMESA_MINUTOS = 55;

/**
 * A sobremesa guardada para depois do pedido do totem (PR T2c, H19 e H21), na transação da confirmação do pagamento, com o
 * pedido já travado: a reserva do "Pagar" (o Pix e a folga) é trocada por uma de 55 minutos, com as MESMAS linhas (nada novo é
 * tirado do livre). Se a do "Pagar" já tinha vencido (a confirmação chegou tarde), reserva de novo, conferindo o saldo; sem saldo,
 * recusa (o pedido inteiro não é feito e o dinheiro volta). Sem sobremesa guardada: nada.
 */
export async function renovarReservaDaSobremesa(trx: Banco, quem: Ator & { unidadeId: number }, pedidoId: number): Promise<void> {
  const r = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND para_depois AND estado <> 'enviada' FOR UPDATE`.execute(trx)).rows[0];
  if (!r) return;
  const ativa = await reservaAtiva(trx, r.id);
  if (ativa) {
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${ativa.id}, 'solta', ${quem.usuarioId})`.execute(trx);
    const nova = (
      await sql<{ id: number }>`INSERT INTO estoque_reserva (rodada_id, expira_em, por)
        VALUES (${r.id}, clock_timestamp() + make_interval(mins => ${RESERVA_DA_SOBREMESA_MINUTOS}), ${quem.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    await sql`INSERT INTO estoque_reserva_linha (reserva_id, item_id, area, quantidade)
      SELECT ${nova}::int, item_id, area, quantidade FROM estoque_reserva_linha WHERE reserva_id = ${ativa.id} ORDER BY item_id, area`.execute(trx);
    return;
  }
  const p = await travarPedido(trx, quem, pedidoId);
  const x = await reservarRodadasNaTrx(trx, quem, p, [r.id], RESERVA_DA_SOBREMESA_MINUTOS);
  if ("faltam" in x) throw new ErroDeRegra("conflito", `Não dá para guardar a sobremesa: sem saldo de ${x.faltam.join("; ")}.`);
}

/** Solta a reserva ativa da rodada (desistiu, pagamento recusado). Sem reserva ativa: nada muda. */
export async function soltarReserva(db: Banco, ator: Ator | null, dados: unknown): Promise<{ reservaId: number | null }> {
  const quem = await quemLanca(db, ator);
  const d = validar(esquemaReservar.omit({ minutos: true }), dados);
  return db.transaction().execute(async (trx) => {
    const p = await travarPedido(trx, quem, d.pedidoId);
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE id = ${d.rodadaId} AND pedido_id = ${p.id} FOR UPDATE`.execute(trx)).rows[0];
    if (!rodada) throw new ErroDeRegra("nao_encontrado", "Rodada não encontrada.");
    const r = await reservaAtiva(trx, rodada.id);
    if (!r) return { reservaId: null };
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${r.id}, 'solta', ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pedidos.lancar",
      resultado: "permitido",
      alvoTipo: "pedido_rodada",
      alvoId: rodada.id,
      detalhes: { operacao: "soltar_reserva", pedidoId: p.id, reservaId: r.id },
      ip: quem.ip,
    });
    return { reservaId: r.id };
  });
}

const chaveDaRef = (r: { ingredienteId?: number; preparoId?: number }) => (r.ingredienteId !== undefined ? `i${r.ingredienteId}` : `p${r.preparoId}`);

/**
 * A área de cada item do estoque (a do ingrediente, ou a do preparo). Preparo que nunca foi produzido ainda não tem linha no
 * estoque: "cozinha", a área em que ela nasce (como `areasPadrao` do estoque).
 */
async function areasDosItens(trx: Banco, refs: ItemDoConsumo[]): Promise<Map<string, AreaEstoque>> {
  const ings = refs.flatMap((r) => (r.ingredienteId !== undefined ? [r.ingredienteId] : []));
  const preps = refs.flatMap((r) => (r.preparoId !== undefined ? [r.preparoId] : []));
  const m = new Map<string, AreaEstoque>(preps.map((p) => [`p${p}`, "cozinha"]));
  if (ings.length) {
    const r = await sql<{ id: number; area: AreaEstoque }>`SELECT id, area_estoque AS area FROM ingrediente WHERE id = ANY(${ings}::int[])`.execute(trx);
    for (const x of r.rows) m.set(`i${x.id}`, x.area);
  }
  if (preps.length) {
    const r = await sql<{ id: number; area: AreaEstoque }>`SELECT preparo_id AS id, coalesce(area_preparo, 'cozinha') AS area FROM estoque_item WHERE preparo_id = ANY(${preps}::int[])`.execute(trx);
    for (const x of r.rows) m.set(`p${x.id}`, x.area);
  }
  return m;
}

/** A ficha ativa de um alvo (produto, tamanho ou adicional), ou nula. */
async function fichaAtiva(trx: Banco, tipo: "produto" | "tamanho" | "adicional", alvoId: number): Promise<number | null> {
  const coluna = tipo === "produto" ? sql.ref("produto_id") : tipo === "tamanho" ? sql.ref("tamanho_id") : sql.ref("adicional_id");
  const r = await sql<{ id: number }>`SELECT id FROM ficha WHERE tipo = ${tipo} AND ${coluna} = ${alvoId} AND ativo ORDER BY id LIMIT 1`.execute(trx);
  return r.rows[0]?.id ?? null;
}

/** Tipo de produção de cada produto e a área de onde a produção dele tira o estoque. */
async function tiposDosProdutos(trx: Banco, ids: number[]): Promise<Map<number, { tipoId: number | null; area: AreaEstoque | undefined }>> {
  const r = await sql<{ id: number; tipo_id: number | null; area: AreaEstoque | null }>`
    SELECT p.id, p.tipo_producao_id AS tipo_id, t.area FROM produto p LEFT JOIN tipo_producao t ON t.id = p.tipo_producao_id
    WHERE p.id = ANY(${ids}::int[])`.execute(trx);
  return new Map(r.rows.map((x) => [x.id, { tipoId: x.tipo_id, area: x.area ?? undefined }]));
}

/** O que o envio gravou (para o reenvio devolver o mesmo, venha de quem vier). */
async function resultadoGravado(trx: Banco, pedidoId: number, rodadaId: number): Promise<ResultadoDoEnvio> {
  const rod = (await sql<{ movimento_id: string | null }>`SELECT movimento_id::text AS movimento_id FROM pedido_rodada WHERE id = ${rodadaId}`.execute(trx)).rows[0]!;
  const total = (await sql<{ t: number }>`SELECT coalesce(sum(total_centavos), 0)::int AS t FROM pedido_item WHERE rodada_id = ${rodadaId} AND removido_em IS NULL`.execute(trx)).rows[0]!.t;
  const tk = await sql<{ ticket_id: number; tipo_id: number; tipo: string; item_id: number; produto_id: number; quantidade: number; descricao: string }>`
    SELECT t.id AS ticket_id, t.tipo_producao_id AS tipo_id, tp.nome AS tipo, ti.pedido_item_id AS item_id, ti.produto_id, ti.quantidade, ti.descricao
    FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id JOIN producao_ticket_item ti ON ti.ticket_id = t.id
    WHERE t.rodada_id = ${rodadaId} ORDER BY t.id, ti.id`.execute(trx);
  const tickets: TicketDoEnvio[] = [];
  for (const x of tk.rows) {
    let t = tickets.find((y) => y.ticketId === x.ticket_id);
    if (!t) tickets.push((t = { ticketId: x.ticket_id, tipoProducaoId: x.tipo_id, tipoProducao: x.tipo, itens: [] }));
    t.itens.push({ pedidoItemId: x.item_id, produtoId: x.produto_id, quantidade: x.quantidade, descricao: x.descricao });
  }
  const sb = await sql<{ item_id: number; produto_id: number; adicional_id: number | null; produto: string; motivo: "sem_ficha" | "ficha_pendente" }>`
    SELECT c.pedido_item_id AS item_id, c.produto_id, c.adicional_id, coalesce(a.nome, pr.nome) AS produto, c.sem_baixa AS motivo FROM pedido_item_consumo c
    JOIN pedido_item i ON i.id = c.pedido_item_id JOIN produto pr ON pr.id = c.produto_id LEFT JOIN adicional a ON a.id = c.adicional_id
    WHERE i.rodada_id = ${rodadaId} AND c.sem_baixa IS NOT NULL ORDER BY c.id`.execute(trx);
  const lib = await sql<{ usuario_id: number; nome: string; faltaram: string[] }>`
    SELECT l.autorizado_por AS usuario_id, u.nome,
      (SELECT coalesce(jsonb_agg(DISTINCT f->>'nome' ORDER BY f->>'nome'), '[]') FROM jsonb_array_elements(l.faltas) f) AS faltaram
    FROM pedido_rodada_liberacao l JOIN usuario u ON u.id = l.autorizado_por WHERE l.rodada_id = ${rodadaId}`.execute(trx);
  return {
    pedidoId,
    rodadaId,
    repetido: true,
    totalCentavos: total,
    movimentoId: rod.movimento_id,
    tickets,
    semBaixa: sb.rows.map((x) => ({ pedidoItemId: x.item_id, produtoId: x.produto_id, adicionalId: x.adicional_id, produto: x.produto, motivo: x.motivo })),
    liberacao: lib.rows[0] ? { usuarioId: lib.rows[0].usuario_id, nome: lib.rows[0].nome, faltaram: lib.rows[0].faltaram } : null,
  };
}

