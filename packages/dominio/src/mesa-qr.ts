/**
 * Comanda pela mesa com o QR Code (E13 parte 3; RC-20; decisão 0034).
 *
 * - A gestão gera o QR de cada mesa (código longo e aleatório; guardamos só o resumo SHA-256).
 *   Gerar de novo troca o código: o antigo e os celulares que entraram por ele param de valer.
 * - Com a comanda da mesa aberta pelo atendente, cada celular que entra vira um cliente ("Cliente 2"
 *   ou o nome que digitar), com um segredo próprio no cookie. Sem comanda aberta: só ver o cardápio e
 *   chamar o atendente.
 * - O cliente marca, muda e tira só o que ELE marcou, na rodada aberta, até tocar Encerrei. Só o
 *   atendente envia para a cozinha (RC-01 inalterado: a baixa e o ticket nascem só no envio).
 * - A página nunca mostra nome de funcionário, custo, estoque nem outra mesa.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAviso } from "./avisos";
import { cardapioDaUnidade } from "./cardapio";
import type { ItemDoCardapio } from "./cardapio-comum";
import { impedimentoDeVenda } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import { aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";
import { calcularConta } from "./caixa-conta";
import { contaQuitada, esquemaLancar, inserirItem, pedidoFechado, RODADA_RESERVADA, reservaAtiva, type ItemLancado, type LinhaDoPedido } from "./pedidos";
import { NOME_DO_CHAMADO, MOTIVOS_DO_CHAMADO, rotuloDoCliente, type MotivoDoChamado } from "./pedidos-comum";
import { montarComanda } from "./pedidos-consulta";
import { calcularPrecoDoItem } from "./preco-do-item";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
/** Celulares por comanda (inclui os tirados): uma mesa grande cabe; uma foto do QR espalhada, não. */
const CELULARES_POR_COMANDA = 30;
/** Contando os tirados pelo atendente (o banco aceita "Cliente" 1 a 50). */
const CELULARES_NO_TOTAL = 50;
const FORMATO_DO_CODIGO = /^[A-Za-z0-9_-]{32}$/;

const resumo = (texto: string) => createHash("sha256").update(texto, "utf8").digest();
const segredoNovo = () => randomBytes(24).toString("base64url");

function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}

// ---------------------------------------------------------------- gestão: gerar o QR

/**
 * Gera (ou troca) o QR da mesa. Devolve o código uma vez só: o banco guarda o resumo. Quem cuida das
 * mesas (`mesas.numerar`: supervisor e acima). Fica na auditoria.
 */
export async function gerarQrDaMesa(db: Banco, ator: Ator | null, dados: unknown): Promise<{ mesa: string; nome: string; codigo: string }> {
  const quem = await exigir(db, ator, "mesas.numerar", { tipo: "mesa_qr" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = validar(z.object({ mesa: z.string({ error: "Mesa inválida." }).regex(/^[a-z0-9_]{1,20}$/, "Mesa inválida.") }).strict(), dados);
  const mesa = aplicarNumeros(await numerosGravados(db, quem.unidadeId)).find((m) => m.codigo === d.mesa);
  if (!mesa) throw new ErroDeRegra("nao_encontrado", "Mesa não encontrada.");
  const codigo = segredoNovo();
  const r = await sql<{ id: number }>`
    INSERT INTO mesa_qr (unidade_id, mesa, resumo, criado_por) VALUES (${quem.unidadeId}, ${d.mesa}, ${resumo(codigo)}, ${quem.usuarioId}) RETURNING id`.execute(db);
  await auditar(db, { usuarioId: quem.usuarioId, acao: "mesas.numerar", resultado: "permitido", alvoTipo: "mesa_qr", alvoId: r.rows[0]!.id, detalhes: { operacao: "gerar_qr", mesa: d.mesa }, ip: quem.ip });
  return { mesa: d.mesa, nome: nomeDaMesa(mesa), codigo };
}

// ---------------------------------------------------------------- gestão: o atendente e os celulares

const esquemaDoCelular = z.object({ pedidoId: z.number().int().positive().max(MAIOR_ID), sessaoId: z.number().int().positive().max(MAIOR_ID) }).strict();

/** Ação do atendente sobre um celular da comanda: Voltar ao cardápio, chamado atendido, tirar da mesa. */
export async function cuidarDoCelular(db: Banco, ator: Ator | null, acao: "voltou" | "atendido" | "removida", dados: unknown): Promise<{ ok: true }> {
  const quem = await exigir(db, ator, "pedidos.lancar", { tipo: "mesa_sessao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = esquemaDoCelular.safeParse(dados);
  if (!d.success) throw new ErroDeRegra("nao_encontrado", "Cliente não encontrado na mesa.");
  await db.transaction().execute(async (trx) => {
    const p = (await sql<{ id: number; unidade_id: number }>`SELECT id, unidade_id FROM pedido WHERE id = ${d.data.pedidoId} FOR UPDATE`.execute(trx)).rows[0];
    if (!p || p.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    if (await pedidoFechado(trx, p.id)) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    const s = (await sql<{ id: number }>`SELECT id FROM mesa_sessao WHERE id = ${d.data.sessaoId} AND pedido_id = ${p.id}`.execute(trx)).rows[0];
    if (!s || (await removida(trx, s.id))) throw new ErroDeRegra("nao_encontrado", "Cliente não encontrado na mesa.");
    if (acao === "removida") {
      // Os itens dele que ainda não foram para a cozinha saem junto (fica o registro: tirado pelo atendente).
      const rodadas = await sql<{ rodada_id: number }>`
        SELECT DISTINCT i.rodada_id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
        WHERE r.pedido_id = ${p.id} AND r.estado <> 'enviada' AND i.sessao_id = ${s.id} AND i.removido_em IS NULL`.execute(trx);
      for (const r of rodadas.rows) if (await reservaAtiva(trx, r.rodada_id)) throw new ErroDeRegra("conflito", RODADA_RESERVADA);
      await sql`
        UPDATE pedido_item SET removido_por = ${quem.usuarioId}, removido_em = clock_timestamp()
        WHERE sessao_id = ${s.id} AND removido_em IS NULL
          AND rodada_id IN (SELECT id FROM pedido_rodada WHERE pedido_id = ${p.id} AND estado <> 'enviada')`.execute(trx);
    }
    await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${s.id}, ${acao}, ${quem.usuarioId})`.execute(trx);
  });
  return { ok: true };
}

// ---------------------------------------------------------------- página pública

/** A mesa do código (o QR vigente), ou erro com o que fazer. */
async function mesaDoCodigo(db: Banco, codigo: unknown): Promise<{ qrId: number; unidadeId: number; mesa: string; nome: string }> {
  if (typeof codigo !== "string" || !FORMATO_DO_CODIGO.test(codigo)) throw new ErroDeRegra("nao_encontrado", QR_INVALIDO);
  const q = (
    await sql<{ id: number; unidade_id: number; mesa: string; vigente: boolean }>`
      SELECT q.id, q.unidade_id, q.mesa,
        NOT EXISTS (SELECT 1 FROM mesa_qr n WHERE n.unidade_id = q.unidade_id AND n.mesa = q.mesa AND n.id > q.id) AS vigente
      FROM mesa_qr q WHERE q.resumo = ${resumo(codigo)}`.execute(db)
  ).rows[0];
  if (!q || !q.vigente) throw new ErroDeRegra("nao_encontrado", QR_INVALIDO);
  const m = aplicarNumeros(await numerosGravados(db, q.unidade_id)).find((x) => x.codigo === q.mesa);
  return { qrId: q.id, unidadeId: q.unidade_id, mesa: q.mesa, nome: m ? nomeDaMesa(m) : "Mesa" };
}

const QR_INVALIDO = "Este QR Code não vale mais. Peça ao atendente.";
const SAIU_DA_MESA = "Você não está mais nesta comanda. Mire o QR Code da mesa de novo.";

async function comandaAbertaDaMesa(db: Banco, unidadeId: number, mesa: string): Promise<number | null> {
  const r = await sql<{ id: number }>`
    SELECT p.id FROM pedido p WHERE p.unidade_id = ${unidadeId} AND p.mesa = ${mesa} AND p.canal = 'loja'
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) ORDER BY p.id LIMIT 1`.execute(db);
  return r.rows[0]?.id ?? null;
}

async function removida(db: Banco, sessaoId: number): Promise<boolean> {
  return (await sql`SELECT 1 FROM mesa_sessao_evento WHERE sessao_id = ${sessaoId} AND tipo = 'removida'`.execute(db)).rows.length > 0;
}

async function encerrouAgora(db: Banco, sessaoId: number): Promise<boolean> {
  const r = await sql<{ tipo: string }>`
    SELECT tipo FROM mesa_sessao_evento WHERE sessao_id = ${sessaoId} AND tipo IN ('encerrou', 'voltou', 'enviado') ORDER BY id DESC LIMIT 1`.execute(db);
  return r.rows[0]?.tipo === "encerrou";
}

type Sessao = { id: number; numero: number; nome: string | null; pedidoId: number };

/**
 * O celular (pelo segredo do cookie) nesta mesa, com a comanda ainda aberta. Nulo: não entrou, ou a
 * sessão acabou (mesa fechada, QR trocado, tirado pelo atendente).
 */
async function sessaoDoCelular(db: Banco, qrId: number, segredo: unknown): Promise<Sessao | null> {
  if (typeof segredo !== "string" || !FORMATO_DO_CODIGO.test(segredo)) return null;
  const s = (
    await sql<{ id: number; numero: number; nome: string | null; pedido_id: number }>`
      SELECT s.id, s.numero, s.nome, s.pedido_id FROM mesa_sessao s
      WHERE s.resumo = ${resumo(segredo)} AND s.mesa_qr_id = ${qrId}
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = s.pedido_id)
        -- Conta paga (RC-21): o celular sai da mesa na hora (o estorno do caixa traz de volta).
        AND coalesce((SELECT c.tipo FROM pedido_conta_evento c WHERE c.pedido_id = s.pedido_id ORDER BY c.id DESC LIMIT 1), '') <> 'quitada'
        AND NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'removida')`.execute(db)
  ).rows[0];
  return s ? { id: s.id, numero: s.numero, nome: s.nome, pedidoId: s.pedido_id } : null;
}

/** Item da comanda como o cliente vê: sem nome de funcionário. */
export type ItemNaMesa = {
  /** Só no item do próprio celular. */
  id: number | null;
  nome: string;
  quantidade: number;
  detalhe: string[];
  observacao: string | null;
  /** "Você", o rótulo de outro cliente ("Ana", "Cliente 2") ou "Atendente". */
  de: string;
  meu: boolean;
  totalCentavos: number | null;
  /** O que impede ir para a cozinha agora (acabou, fora do horário). */
  problema: string | null;
};

export type MesaPublica = {
  mesa: string;
  /** Há comanda aberta pelo atendente (só então dá para marcar). */
  aberta: boolean;
  /** A conta da mesa acabou de ser paga (o celular sai da mesa; RC-21). */
  contaPaga?: boolean;
  /** Este celular na comanda (nulo: ainda não entrou). */
  eu: { numero: number; rotulo: string; encerrou: boolean; chamou: MotivoDoChamado | null } | null;
  cardapio: ItemDoCardapio[];
  /** Rodada aberta (o que ainda não foi para a cozinha). */
  naComanda: ItemNaMesa[];
  /** Já na cozinha: o cliente não muda (chama o atendente). */
  naCozinha: (Omit<ItemNaMesa, "problema" | "id"> & { desde: string; rodadaId: number; etapa: string | null })[];
  /** Previsão de cada envio ainda na produção (E16): faixa, horário, pedidos na frente. Sem nomes. */
  previsoes: { rodadaId: number; desde: string; texto: string; previstoPara: string; pedidosAFrente: number; pronta: boolean; mudou: boolean }[];
  /** Taxa de serviço da mesa (0 = não cobra) e a conta da mesa inteira até agora (estimativa no aberto). */
  servicoPorcento: number;
  totalDaMesaCentavos: number;
  meuTotalCentavos: number;
};

/** O que o celular vê: cardápio, a comanda e o estado dele. Sem sessão: cardápio e "chame o atendente". */
export async function verMesaPublica(db: Banco, codigo: unknown, segredo: unknown): Promise<MesaPublica> {
  const m = await mesaDoCodigo(db, codigo);
  const cardapio = (await cardapioDaUnidade(db, m.unidadeId)).map((i) => ({ ...i, fotoId: null }));
  const pedidoId = await comandaAbertaDaMesa(db, m.unidadeId, m.mesa);
  const vazio = { mesa: m.nome, aberta: pedidoId !== null, eu: null, cardapio, naComanda: [], naCozinha: [], previsoes: [], servicoPorcento: 0, totalDaMesaCentavos: 0, meuTotalCentavos: 0 };
  if (pedidoId === null) return vazio;
  // Conta paga (RC-21): para o celular, a mesa já fechou.
  if (await contaQuitada(db, pedidoId)) return { ...vazio, aberta: false, contaPaga: true };
  const s = await sessaoDoCelular(db, m.qrId, segredo);
  if (!s || s.pedidoId !== pedidoId) return vazio;
  const c = await montarComanda(db, null, pedidoId, { semAberta: true });
  const eu = c.clientes.find((x) => x.sessaoId === s.id);
  const rotulo = (i: { sessaoId: number | null; origem: string }) =>
    i.sessaoId === s.id ? "Você" : i.sessaoId ? (c.clientes.find((x) => x.sessaoId === i.sessaoId)?.rotulo ?? "Outro cliente") : "Atendente";
  const aberta = c.rodadas.find((r) => r.estado !== "enviada");
  const naComanda = (aberta?.itens ?? []).map((i) => ({
    // O id só vai no item do próprio celular (é o único em que ele mexe).
    id: i.sessaoId === s.id ? i.id : null,
    nome: i.nome,
    quantidade: i.quantidade,
    detalhe: i.detalhe,
    observacao: i.observacao,
    de: rotulo(i),
    meu: i.sessaoId === s.id,
    totalCentavos: i.totalCentavos,
    problema: i.problema,
  }));
  const naCozinha = c.rodadas
    .filter((r) => r.estado === "enviada")
    .flatMap((r) =>
      r.itens
        .filter((i) => i.quantidade > i.cancelados)
        .map((i) => ({
          nome: i.nome,
          quantidade: i.quantidade - i.cancelados,
          detalhe: i.detalhe,
          observacao: i.observacao,
          de: rotulo(i),
          meu: i.sessaoId === s.id,
          totalCentavos: (i.unitarioCentavos ?? 0) * (i.quantidade - i.cancelados),
          desde: r.enviadaEm!,
          rodadaId: r.id,
          // A etapa do preparo (Na fila, Em preparo, Pronto); entregue na mesa: "Entregue".
          etapa: r.entregue ? "Entregue" : (i.producao?.texto ?? null),
        })),
    );
  const previsoes = c.rodadas
    .filter((r) => r.estado === "enviada" && r.previsao)
    .map((r) => ({
      rodadaId: r.id,
      desde: r.enviadaEm!,
      texto: r.previsao!.texto,
      previstoPara: r.previsao!.previstoPara,
      pedidosAFrente: r.previsao!.pedidosAFrente,
      pronta: r.previsao!.pronta,
      // A previsão passou do prometido no envio: o cliente vê que mudou (não se esconde atraso).
      mudou: r.previsao!.piorou,
    }));
  let meuTotal = [...naComanda, ...naCozinha].filter((i) => i.meu).reduce((t, i) => t + (i.totalCentavos ?? 0), 0);
  // Conta dividida (RC-20 §5b): o celular mostra a parte dele na divisão do que foi para a cozinha, mais o
  // que ele marcou e ainda não foi. Uma consulta só quando não há divisão (o celular pergunta a cada 2 s).
  const dividida = (await sql`SELECT 1 FROM pedido_divisao WHERE pedido_id = ${pedidoId} LIMIT 1`.execute(db)).rows.length > 0;
  if (dividida) {
    const conta = await calcularConta(db, pedidoId, { semPessoaDoConvenio: true });
    const rotuloEu = (eu?.rotulo ?? rotuloDoCliente(s)).toLowerCase();
    const minhaParte = conta.pagadores.find((x) => x.pagador.toLowerCase() === rotuloEu);
    // Quem não está na divisão (o caixa usou outro nome) continua vendo os próprios itens.
    if (minhaParte) meuTotal = minhaParte.totalCentavos + naComanda.filter((i) => i.meu).reduce((t, i) => t + (i.totalCentavos ?? 0), 0);
  }
  return {
    mesa: m.nome,
    aberta: true,
    eu: { numero: s.numero, rotulo: eu?.rotulo ?? rotuloDoCliente(s), encerrou: eu?.encerrou ?? false, chamou: eu?.chamou ?? null },
    cardapio,
    naComanda,
    naCozinha,
    previsoes,
    servicoPorcento: c.servicoPorcento,
    totalDaMesaCentavos: c.contas.total,
    meuTotalCentavos: meuTotal,
  };
}

const textoDoNome = z
  .string({ error: "Nome inválido." })
  .trim()
  .min(1, "Nome inválido.")
  .max(30, "Nome com no máximo 30 letras.")
  .refine((v) => !/\p{Cc}/u.test(v), "Nome com caractere inválido.");

/**
 * O celular entra na comanda aberta da mesa. Devolve o segredo (vai para o cookie; o banco guarda o
 * resumo). Celular que já está na comanda (cookie válido) continua o mesmo: repetir não cria outro.
 */
export async function entrarNaMesa(db: Banco, codigo: unknown, dados: unknown, segredoAtual: unknown = null): Promise<{ segredo: string; numero: number }> {
  const m = await mesaDoCodigo(db, codigo);
  const d = validar(z.object({ nome: textoDoNome.optional() }).strict(), dados ?? {});
  const segredo = segredoNovo();
  return db.transaction().execute(async (trx) => {
    // A trava da mesa (a mesma do abrir pedido): a numeração "Cliente N" não repete.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`pedido_mesa:${m.unidadeId}:${m.mesa}`}))`.execute(trx);
    const pedidoId = await comandaAbertaDaMesa(trx, m.unidadeId, m.mesa);
    if (pedidoId === null) throw new ErroDeRegra("conflito", "A mesa ainda não foi aberta. Chame o atendente.");
    if (await contaQuitada(trx, pedidoId)) throw new ErroDeRegra("conflito", "A conta desta mesa já foi paga. Chame o atendente.");
    const ja = await sessaoDoCelular(trx, m.qrId, segredoAtual);
    if (ja && ja.pedidoId === pedidoId) return { segredo: segredoAtual as string, numero: ja.numero };
    const c = (
      await sql<{ total: number; ativos: number }>`
        SELECT count(*)::int AS total,
          count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'removida'))::int AS ativos
        FROM mesa_sessao s WHERE s.pedido_id = ${pedidoId}`.execute(trx)
    ).rows[0]!;
    // Ativos: o atendente libera vaga com "Tirar da mesa". Total (com os tirados): teto da comanda.
    if (c.ativos >= CELULARES_POR_COMANDA || c.total >= CELULARES_NO_TOTAL) throw new ErroDeRegra("conflito", "Muitos celulares nesta mesa. Peça ao atendente.");
    const r = await sql<{ numero: number }>`
      INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome)
      VALUES (${pedidoId}, ${m.qrId}, ${resumo(segredo)}, ${c.total + 1}, ${d.nome ?? null}) RETURNING numero`.execute(trx);
    return { segredo, numero: r.rows[0]!.numero };
  });
}

/** Trava o pedido do celular e confere tudo de novo depois da trava (mesa ainda aberta, celular ativo). */
async function travarDoCelular(trx: Banco, codigo: unknown, segredo: unknown): Promise<{ s: Sessao; p: LinhaDoPedido; unidadeId: number; mesa: string }> {
  const m = await mesaDoCodigo(trx, codigo);
  const s0 = await sessaoDoCelular(trx, m.qrId, segredo);
  if (!s0) throw new ErroDeRegra("nao_autenticado", SAIU_DA_MESA);
  const p = (await sql<Omit<LinhaDoPedido, "fechado">>`SELECT id, unidade_id, canal FROM pedido WHERE id = ${s0.pedidoId} FOR UPDATE`.execute(trx)).rows[0]!;
  // Conta paga (RC-21): os celulares saem da mesa na hora.
  if ((await pedidoFechado(trx, p.id)) || (await contaQuitada(trx, p.id)) || (await removida(trx, s0.id))) throw new ErroDeRegra("nao_autenticado", SAIU_DA_MESA);
  return { s: s0, p: { ...p, fechado: false }, unidadeId: m.unidadeId, mesa: m.nome };
}

const ENCERROU = "Você tocou Encerrei: o atendente vai conferir com você. Para mudar, peça a ele para voltar ao cardápio.";

const esquemaDoCliente = esquemaLancar.extend({ chave: z.string({ error: "Chave inválida." }).regex(/^[A-Za-z0-9_-]{8,100}$/, "Chave inválida.") }).omit({ cliente: true, pedidoId: true });

/** O cliente marca um item (mesma conferência do atendente). A chave faz o toque repetido valer uma vez. */
export async function lancarPelaMesa(db: Banco, codigo: unknown, segredo: unknown, dados: unknown): Promise<ItemLancado> {
  const d = validar(esquemaDoCliente, dados);
  return db.transaction().execute(async (trx) => {
    const { s, p, unidadeId } = await travarDoCelular(trx, codigo, segredo);
    if (await encerrouAgora(trx, s.id)) {
      // Repetição de um toque que chegou antes do Encerrei: devolve o que foi gravado.
      const ja = await sql<{ id: number; rodada_id: number }>`SELECT id, rodada_id FROM pedido_item WHERE chave = ${d.chave} AND sessao_id = ${s.id}`.execute(trx);
      if (ja.rows[0]) return { itemId: ja.rows[0].id, rodadaId: ja.rows[0].rodada_id, repetido: true };
      throw new ErroDeRegra("conflito", ENCERROU);
    }
    return inserirItem(trx, unidadeId, p, { ...d, pedidoId: p.id }, { sessaoId: s.id, cliente: rotuloDoCliente(s) });
  });
}

/** O item do próprio celular na rodada aberta, antes do Encerrei. */
async function itemDoCelular(trx: Banco, s: Sessao, itemId: unknown) {
  const id = z.number().int().positive().max(MAIOR_ID).safeParse(itemId);
  if (!id.success) throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
  const i = (
    await sql<{ id: number; rodada_id: number; estado: string; removido: boolean; quantidade: number; observacao: string | null; produto_id: number; escolha: Record<string, unknown>; sessao_id: number | null }>`
      SELECT i.id, i.rodada_id, r.estado, i.removido_em IS NOT NULL AS removido, i.quantidade, i.observacao, i.produto_id, i.escolha, i.sessao_id
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.id = ${id.data} AND r.pedido_id = ${s.pedidoId}`.execute(trx)
  ).rows[0];
  // Item de outro (cliente ou atendente) responde igual a "não existe".
  if (!i || i.sessao_id !== s.id) throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
  if (i.estado === "enviada") throw new ErroDeRegra("conflito", "Este item já foi para a cozinha. Para mudar, chame o atendente.");
  return i;
}

/** Muda quantidade (valor final) ou observação do próprio item. Aumentar passa pela conferência de venda. */
export async function mudarPelaMesa(db: Banco, codigo: unknown, segredo: unknown, dados: unknown): Promise<{ itemId: number; quantidade: number; observacao: string | null }> {
  const d = validar(
    z
      .object({
        itemId: z.number({ error: "Item não encontrado." }),
        quantidade: z.number({ error: "Quantidade inválida." }).int().min(1, "Quantidade de 1 a 99.").max(99, "Quantidade de 1 a 99.").optional(),
        de: z.number().int().min(1).max(99).optional(),
        observacao: z.string().trim().min(1).max(200).refine((v) => !/\p{Cc}/u.test(v), "Observação com caractere inválido.").nullable().optional(),
      })
      .strict()
      .refine((x) => x.quantidade !== undefined || x.observacao !== undefined, "Diga o que muda no item."),
    dados,
  );
  return db.transaction().execute(async (trx) => {
    const { s, p, unidadeId } = await travarDoCelular(trx, codigo, segredo);
    const i = await itemDoCelular(trx, s, d.itemId);
    if (i.removido) throw new ErroDeRegra("conflito", "Este item já foi tirado.");
    const quantidade = d.quantidade ?? i.quantidade;
    const observacao = d.observacao === undefined ? i.observacao : d.observacao;
    if (quantidade === i.quantidade && observacao === i.observacao) return { itemId: i.id, quantidade, observacao };
    if (await encerrouAgora(trx, s.id)) throw new ErroDeRegra("conflito", ENCERROU);
    if (await reservaAtiva(trx, i.rodada_id)) throw new ErroDeRegra("conflito", RODADA_RESERVADA);
    if (d.de !== undefined && i.quantidade !== d.de) throw new ErroDeRegra("conflito", "A quantidade mudou agora. Confira e toque de novo.");
    if (quantidade > i.quantidade) {
      const preco = await calcularPrecoDoItem(trx, i.produto_id, p.canal, i.escolha ?? {});
      const impede = await impedimentoDeVenda(trx, unidadeId, p.canal, [i.produto_id, ...preco.combo.map((c) => c.produtoId)]);
      if (impede) throw new ErroDeRegra("conflito", impede);
    }
    await sql`UPDATE pedido_item SET quantidade = ${quantidade}, observacao = ${observacao} WHERE id = ${i.id}`.execute(trx);
    return { itemId: i.id, quantidade, observacao };
  });
}

/** Tira o próprio item da rodada aberta (fica o registro: tirado pelo celular). Repetir dá o mesmo. */
export async function tirarPelaMesa(db: Banco, codigo: unknown, segredo: unknown, dados: unknown): Promise<{ itemId: number }> {
  const d = validar(z.object({ itemId: z.number({ error: "Item não encontrado." }) }).strict(), dados);
  return db.transaction().execute(async (trx) => {
    const { s } = await travarDoCelular(trx, codigo, segredo);
    const i = await itemDoCelular(trx, s, d.itemId);
    if (i.removido) return { itemId: i.id };
    if (await encerrouAgora(trx, s.id)) throw new ErroDeRegra("conflito", ENCERROU);
    if (await reservaAtiva(trx, i.rodada_id)) throw new ErroDeRegra("conflito", RODADA_RESERVADA);
    await sql`UPDATE pedido_item SET removido_sessao = ${s.id}, removido_em = clock_timestamp() WHERE id = ${i.id}`.execute(trx);
    return { itemId: i.id };
  });
}

/** Encerrei: a parte do celular trava e o atendente é avisado para conferir. Repetir dá o mesmo. */
export async function encerrarPelaMesa(db: Banco, codigo: unknown, segredo: unknown): Promise<{ encerrou: true }> {
  return db.transaction().execute(async (trx) => {
    const { s, unidadeId, mesa } = await travarDoCelular(trx, codigo, segredo);
    if (await encerrouAgora(trx, s.id)) return { encerrou: true };
    const meus = await sql`
      SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      WHERE r.pedido_id = ${s.pedidoId} AND r.estado <> 'enviada' AND i.sessao_id = ${s.id} AND i.removido_em IS NULL LIMIT 1`.execute(trx);
    if (!meus.rows.length) throw new ErroDeRegra("dados_invalidos", "Marque pelo menos um item antes de tocar Encerrei.");
    await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo) VALUES (${s.id}, 'encerrou')`.execute(trx);
    await criarAviso(trx, {
      unidadeId,
      paraCargos: ["atendente", "supervisor"],
      tipo: "mesa.cliente_encerrou",
      texto: `${mesa}: ${rotuloDoCliente(s)} encerrou. Confira o pedido com o cliente.`,
      dados: { pedidoId: s.pedidoId, sessaoId: s.id },
    });
    return { encerrou: true };
  });
}

/**
 * Chamar o atendente (ajustar o pedido, pedir a conta, outra coisa). Funciona também sem ter entrado
 * (mesa ainda não aberta). O mesmo motivo de novo, sem ter sido atendido, não repete o aviso.
 */
export async function chamarPelaMesa(db: Banco, codigo: unknown, segredo: unknown, dados: unknown): Promise<{ chamou: true }> {
  const d = validar(z.object({ motivo: z.enum(MOTIVOS_DO_CHAMADO, { error: "Escolha o motivo." }) }).strict(), dados);
  const m = await mesaDoCodigo(db, codigo);
  return db.transaction().execute(async (trx) => {
    const s = await sessaoDoCelular(trx, m.qrId, segredo);
    if (s) {
      const ultimo = (
        await sql<{ tipo: string; motivo: string | null }>`
          SELECT tipo, motivo FROM mesa_sessao_evento WHERE sessao_id = ${s.id} AND tipo IN ('chamou', 'atendido') ORDER BY id DESC LIMIT 1`.execute(trx)
      ).rows[0];
      if (ultimo?.tipo === "chamou" && ultimo.motivo === d.motivo) return { chamou: true };
      await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, motivo) VALUES (${s.id}, 'chamou', ${d.motivo})`.execute(trx);
    } else {
      // Sem ter entrado (ou foto do QR): um aviso por mesa e motivo a cada 5 minutos.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`mesa_chamado:${m.unidadeId}:${m.mesa}`}))`.execute(trx);
      const recente = await sql`
        SELECT 1 FROM aviso WHERE unidade_id = ${m.unidadeId} AND tipo = 'mesa.chamado' AND dados->>'mesa' = ${m.mesa}
          AND dados->>'motivo' = ${d.motivo} AND NOT (dados ? 'sessaoId') AND criado_em > now() - interval '5 minutes' LIMIT 1`.execute(trx);
      if (recente.rows.length) return { chamou: true };
    }
    await criarAviso(trx, {
      unidadeId: m.unidadeId,
      paraCargos: ["atendente", "supervisor"],
      tipo: "mesa.chamado",
      prioridade: "urgente",
      texto: `${m.nome}: ${s ? rotuloDoCliente(s) : "um cliente"} chamou o atendente (${NOME_DO_CHAMADO[d.motivo].toLocaleLowerCase("pt-BR")}).`,
      dados: { mesa: m.mesa, motivo: d.motivo, ...(s ? { pedidoId: s.pedidoId, sessaoId: s.id } : {}) },
    });
    return { chamou: true };
  });
}

// ---------------------------------------------------------------- limite de requisições

/**
 * Conta a requisição na janela do minuto e recusa (429) acima do máximo. Chaves: por celular, por mesa
 * e por IP. Linhas de janelas antigas são limpas aos poucos.
 */
export async function limitarRequisicoes(db: Banco, chaves: { chave: string; maximo: number }[]): Promise<void> {
  for (const { chave, maximo } of chaves) {
    const r = await sql<{ contagem: number }>`
      INSERT INTO limite_publico (chave, janela, contagem) VALUES (${chave.slice(0, 120)}, date_trunc('minute', now()), 1)
      ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_publico.contagem + 1
      RETURNING contagem`.execute(db);
    if (r.rows[0]!.contagem > maximo) throw new ErroDeRegra("bloqueado", "Muitos toques seguidos. Espere um minuto e tente de novo.");
  }
  if (Math.random() < 0.01) await sql`DELETE FROM limite_publico WHERE janela < now() - interval '10 minutes'`.execute(db);
}

/** Resumo curto do segredo/código para a chave do limite (sem guardar o segredo em texto). */
export const chaveDoLimite = (prefixo: string, texto: string) => `${prefixo}:${createHash("sha256").update(texto).digest("base64url").slice(0, 22)}`;
