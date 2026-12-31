/**
 * Comanda pela mesa com o QR Code (E13 parte 3; RC-20; decisão 0034).
 *
 * - A gestão gera o QR de cada mesa (código longo e aleatório; guardamos só o resumo SHA-256).
 *   Gerar de novo troca o código: o antigo e os celulares que entraram por ele param de valer.
 * - Com a comanda da mesa aberta pelo atendente, cada celular que entra vira um cliente ("Cliente 2"
 *   ou o nome que digitar), com um segredo próprio no cookie. Sem comanda aberta: só ver o cardápio e
 *   chamar o atendente.
 * - O cliente marca, muda e tira só o que ELE marcou, na rodada aberta, até tocar "Confirmar com o atendente" (antes
 *   "Encerrei"; responsável, 25/12/2026). Só o atendente envia para a cozinha (RC-01 inalterado: a baixa e o ticket nascem
 *   só no envio).
 * - Clube E-MOTION (parte 5e da 0072): o celular fica ligado à conta do cliente da loja logada nele; o membro tem o desconto
 *   do Clube nos itens que ele marca, os pontos no Pago do caixa e a troca de pontos por prêmio (clube-mesa.ts e a 0112).
 * - A página nunca mostra nome de funcionário, custo, estoque nem outra mesa.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta, criarAviso } from "./avisos";
import { CARGOS, pode } from "./permissoes";
import { cardapioDaUnidade } from "./cardapio";
import type { ItemDoCardapio, ItemDoCardapioNaMesa } from "./cardapio-comum";
import { impedimentoDeVenda } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import { aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";
import { calcularConta } from "./caixa-conta";
import { PAGADOR_DA_MESA, type ContaNoCaixa } from "./caixa-comum";
import { parteEmCentavos } from "./dinheiro-comum";
import { contaDaSessao } from "./cliente-conta";
import {
  CLUBE_NA_MESA_DESLIGADO,
  CLUBE_NA_MESA_EM_OUTRO_CELULAR,
  CLUBE_NA_MESA_NAO_MEMBRO,
  CLUBE_NA_MESA_OUTRA_CONTA,
  CLUBE_NA_MESA_SEM_CONTA,
  CLUBE_NA_MESA_SO_SEU,
  clubeDaSessaoDaMesa,
  FUNCIONARIO_EM_SERVICO,
  clubeNoCelular,
  PARA_OUTRA_SO_ANTES,
  type ClubeNoCelular,
} from "./clube-mesa";
import { premiosVigentes } from "./clube-premios";
import { PRESENTE_NA_MESA_JA_USADO, PRESENTE_NA_MESA_SEM_CLUBE, PRESENTE_NAO_DISPONIVEL } from "./clube-presentes-comum";
import { contaQuitada, esquemaLancar, inserirItem, pedidoFechado, RODADA_RESERVADA, reservaAtiva, type ItemLancado, type LinhaDoPedido } from "./pedidos";
import { NOME_DO_CHAMADO, MOTIVOS_DO_CHAMADO, rotuloDoCliente, type ComandaDoPedido, type MotivoDoChamado } from "./pedidos-comum";
import { montarComanda } from "./pedidos-consulta";
import { calcularPrecoDoItem } from "./preco-do-item";
import { exigir, type Ator } from "./sessao";
import { semInvisiveis } from "./texto-invisivel";
import { validar } from "./validar";

const MAIOR_ID = 2_147_483_647;
/** Celulares ATIVOS por comanda: uma mesa grande cabe; uma foto do QR espalhada, não. O atendente libera vaga com "Tirar". */
export const CELULARES_POR_COMANDA = 30;
/**
 * Entradas por minuto na mesma comanda (Portão 3, parte A, B2; hipótese H-B2 da decisão 0034): uma mesa de 12 pessoas
 * entrando no mesmo minuto ainda cabe; quem tem a foto do QR entra no máximo 12 vezes por minuto, e o atendente vê cada
 * uma na lista ("Cliente N") e tira. Os tirados não contam no teto (antes contavam até 50, e a foto do QR fechava a
 * comanda para sempre).
 */
export const ENTRADAS_POR_MINUTO_NA_COMANDA = 12;
/** O teto do número "Cliente N" no banco (migração 0136): 12 por minuto levam mais de 13 horas para chegar lá. */
const CELULARES_NO_TOTAL = 9999;
const FORMATO_DO_CODIGO = /^[A-Za-z0-9_-]{32}$/;

const resumo = (texto: string) => createHash("sha256").update(texto, "utf8").digest();
const segredoNovo = () => randomBytes(24).toString("base64url");
/**
 * O segredo do celular nesta transação (Segurança S8c, migração 0223): a loja só grava o evento ("Confirmar com o atendente",
 * "Chamar o atendente") e só lança, muda ou tira o item da mesa da sessão cujo segredo ela tem. O banco confere o resumo; o valor
 * vale só até o fim da transação.
 */
async function comOSegredoDoCelular(trx: Banco, segredo: string): Promise<void> {
  await sql`SELECT set_config('erp.loja_mesa', ${segredo}, true)`.execute(trx);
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
/**
 * Recusa o código do QR fora do formato (32 letras, números, "-" ou "_") sem tocar no banco (Portão 3, parte A, B1): a rota
 * da mesa chama isto antes de contar o limite, para um código inventado não gravar linha nova no contador. A mesma
 * resposta do QR que não existe.
 */
export function exigirFormatoDoQr(codigo: unknown): asserts codigo is string {
  if (typeof codigo !== "string" || !FORMATO_DO_CODIGO.test(codigo)) throw new ErroDeRegra("nao_encontrado", QR_INVALIDO);
}

/** O QR vigente deste código (o último gerado para a mesa), ou nulo: não existe ou foi trocado. */
async function qrVigente(db: Banco, codigo: string): Promise<{ id: number; unidade_id: number; mesa: string } | null> {
  const q = (
    await sql<{ id: number; unidade_id: number; mesa: string; vigente: boolean }>`
      SELECT q.id, q.unidade_id, q.mesa,
        NOT EXISTS (SELECT 1 FROM mesa_qr n WHERE n.unidade_id = q.unidade_id AND n.mesa = q.mesa AND n.id > q.id) AS vigente
      FROM mesa_qr q WHERE q.resumo = ${resumo(codigo)}`.execute(db)
  ).rows[0];
  return q && q.vigente ? { id: q.id, unidade_id: q.unidade_id, mesa: q.mesa } : null;
}

/** O erro do QR que não existe ou não vale mais (a mesma resposta para os dois: quem tenta códigos não aprende nada). */
export const erroDoQrInvalido = () => new ErroDeRegra("nao_encontrado", QR_INVALIDO);

async function mesaDoCodigo(db: Banco, codigo: unknown): Promise<{ qrId: number; unidadeId: number; mesa: string; nome: string }> {
  exigirFormatoDoQr(codigo);
  const q = await qrVigente(db, codigo);
  if (!q) throw erroDoQrInvalido();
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
  /** Só no item do próprio celular: prêmio do Clube trocado por pontos (não entra no total). */
  premio?: boolean;
  /** Só no item do próprio celular, quando a conta tem alergia: marcado "é para outra pessoa" (sem o alerta na cozinha). */
  paraOutra?: boolean;
};

export type MesaPublica = {
  mesa: string;
  /** Há comanda aberta pelo atendente (só então dá para marcar). */
  aberta: boolean;
  /** A conta da mesa acabou de ser paga (o celular sai da mesa; RC-21). */
  contaPaga?: boolean;
  /** Este celular na comanda (nulo: ainda não entrou). */
  eu: { numero: number; rotulo: string; encerrou: boolean; chamou: MotivoDoChamado | null; chamado: SituacaoDoChamado | null } | null;
  cardapio: ItemDoCardapioNaMesa[];
  /** Rodada aberta (o que ainda não foi para a cozinha). */
  naComanda: ItemNaMesa[];
  /** Já na cozinha: o cliente não muda (chama o atendente). */
  naCozinha: (Omit<ItemNaMesa, "problema" | "id" | "paraOutra"> & { desde: string; rodadaId: number; etapa: string | null; clubeCentavos?: number })[];
  /** Previsão de cada envio ainda na produção (E16): faixa, horário, pedidos na frente. Sem nomes. */
  previsoes: { rodadaId: number; desde: string; texto: string; previstoPara: string; pedidosAFrente: number; pronta: boolean; mudou: boolean }[];
  /** Taxa de serviço da mesa (0 = não cobra) e a conta da mesa inteira até agora (estimativa no aberto). */
  servicoPorcento: number;
  totalDaMesaCentavos: number;
  meuTotalCentavos: number;
  /** O Clube E-MOTION neste celular (parte 5e da 0072); nulo antes de entrar na comanda. */
  clube: ClubeNoCelular | null;
};

/** De onde vem o cardápio da unidade na leitura da mesa (o servidor da loja passa o guardado alguns segundos na memória). */
export type CardapioDaMesa = (db: Banco, unidadeId: number) => Promise<ItemDoCardapio[]>;

/**
 * O retrato da comanda que a página da mesa mostra: a comanda montada (`montarComanda` sem ator), a CONTA DO CAIXA
 * (`calcularConta`: o total cobrado, com o Clube, os prêmios, o desconto do caixa, o serviço e a divisão) e o que falta de
 * cada item (prêmio trocado, "para outra pessoa"), tudo lido numa foto só do banco (REPEATABLE READ). Os valores da página
 * saem daqui, da mesma fonte do caixa, e nunca misturam momentos diferentes (revisão do PR 678: o "Mesa:" sem o Clube; a
 * parte dividida somada a um item ainda "não foi"). É o MESMO para todos os celulares da comanda; o que é de cada celular
 * (quem é, a prévia e o Clube dele) sai depois, na hora.
 */
export type RetratoDaComanda = {
  comanda: ComandaDoPedido;
  conta: ContaNoCaixa;
  /** Os itens com prêmio do Clube trocado (vigente), enviados ou não. */
  premios: number[];
  /** Os itens marcados "É para outra pessoa". */
  paraOutra: number[];
  /** A versão do retrato (rodadas enviadas e itens que valem): a leitura confere e, se mudou, lê um retrato novo. */
  versao: string;
};

/**
 * De onde vem o retrato na leitura da mesa (Portão 3, G2 no 5x): o servidor da loja passa o guardado por até 2 s, um por
 * comanda. `fresco`: lê agora (a versão do banco mudou: o atendente enviou, lançou ou tirou um item).
 */
export type ComandaDaMesa = (db: Banco, pedidoId: number, fresco: boolean) => Promise<RetratoDaComanda>;

/** A versão da comanda: o que muda os itens e os valores da página (enviar, lançar, tirar). Uma consulta pelos índices. */
async function versaoDaComanda(db: Banco, pedidoId: number): Promise<string> {
  // Tudo que muda os itens ou os valores da página (revisão do PR 683, item 2): rodadas enviadas; os itens que valem (quantos,
  // a soma das quantidades e o maior id: tirar um e lançar outro, ou mudar a quantidade, também muda); o último cancelamento
  // depois do envio, o último desconto do caixa, a última divisão e a taxa de serviço. Fica de fora só o que não muda valor
  // (a etapa na cozinha, a entrega, o pagamento): esse aparece em até 2 s.
  const v = (
    await sql<{ v: string }>`
      SELECT concat_ws('/',
        (SELECT count(*) FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.estado = 'enviada'),
        (SELECT concat_ws('.', count(*), coalesce(sum(i.quantidade), 0), coalesce(max(i.id), 0))
           FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND i.removido_em IS NULL),
        (SELECT coalesce(max(c.id), 0) FROM pedido_item_cancelamento c JOIN pedido_item i ON i.id = c.pedido_item_id
           JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}),
        (SELECT coalesce(max(d.id), 0) FROM pedido_desconto d WHERE d.pedido_id = ${pedidoId}),
        (SELECT coalesce(max(d.id), 0) FROM pedido_divisao d WHERE d.pedido_id = ${pedidoId}),
        (SELECT p.servico_porcento FROM pedido p WHERE p.id = ${pedidoId})) AS v`.execute(db)
  ).rows[0]!;
  return v.v;
}

/**
 * Lê o retrato da comanda numa foto só do banco, só leitura (REPEATABLE READ e READ ONLY, como o painel do caixa); dentro de
 * uma transação de quem chama, usa a dela. `entreAsLeituras`: só nos testes, roda entre a comanda e a conta (um envio no
 * meio não pode aparecer na conta e faltar na comanda).
 */
export async function retratoDaComanda(db: Banco, pedidoId: number, opcoes: { entreAsLeituras?: () => Promise<void> } = {}): Promise<RetratoDaComanda> {
  const ler = async (foto: Banco): Promise<RetratoDaComanda> => {
    const versao = await versaoDaComanda(foto, pedidoId);
    const comanda = await montarComanda(foto, null, pedidoId, { semAberta: true });
    await opcoes.entreAsLeituras?.();
    const conta = await calcularConta(foto, pedidoId, { semPessoaDoConvenio: true });
    // Os mesmos prêmios que a conta usa (clube_resgate_item sem "resgate_desfeito"), também os da rodada aberta.
    const premios = (
      await sql<{ id: number }>`SELECT ri.pedido_item_id AS id FROM clube_resgate_item ri WHERE ri.pedido_id = ${pedidoId}
        AND NOT EXISTS (SELECT 1 FROM clube_ponto_movimento x WHERE x.pedido_item_id = ri.pedido_item_id AND x.tipo = 'resgate_desfeito')`.execute(foto)
    ).rows.map((x) => x.id);
    const itens = comanda.rodadas.flatMap((r) => r.itens.map((i) => i.id));
    const paraOutra = itens.length
      ? (await sql<{ id: number }>`SELECT pedido_item_id AS id FROM pedido_item_para_quem WHERE para = 'outra' AND pedido_item_id = ANY(${itens}::int[])`.execute(foto)).rows.map((x) => x.id)
      : [];
    return { comanda, conta, premios, paraOutra, versao };
  };
  if (db.isTransaction) return ler(db);
  return db.transaction().setIsolationLevel("repeatable read").setAccessMode("read only").execute(ler);
}

/** A leitura leve (a cada 2 s): tudo da mesa menos o cardápio, que a página lê à parte, de tempos em tempos. */
export type EstadoDaMesa = Omit<MesaPublica, "cardapio">;

export type FontesDaMesa = { cardapio?: CardapioDaMesa; comanda?: ComandaDaMesa };

/**
 * O que o celular vê: cardápio, a comanda e o estado dele. Sem sessão: cardápio e "chame o atendente". `segredoConta`: o da
 * conta do cliente da loja logada no celular (o Clube na mesa, parte 5e da 0072).
 *
 * `fontes.cardapio` (Portão 3, gargalo G2): o servidor da loja guarda o cardápio da unidade por poucos segundos, em vez de
 * recalcular a disponibilidade a cada leitura de cada celular. `fontes.comanda` (G2 no 5x): a comanda montada, guardada por
 * até 2 s. Só a leitura usa o guardado: lançar e enviar conferem a venda de novo, na transação (`inserirItem` e o envio,
 * RC-01 e RC-09). Sem eles, calcula na hora.
 */
export async function verMesaPublica(db: Banco, codigo: unknown, segredo: unknown, segredoConta: unknown = null, fontes: FontesDaMesa = {}): Promise<MesaPublica> {
  const m = await mesaDoCodigo(db, codigo);
  // A página da mesa marca cada adicional uma vez (revisão do PR 758): sem a regra das 3, com a conta das telas do público.
  const cardapioDe = fontes.cardapio ?? ((d: Banco, unidadeId: number) => cardapioDaUnidade(d, unidadeId, "loja", { cadaAdicionalUmaVez: true }));
  // Só os campos públicos, um por um, como a loja online (B4): nada do cadastro (tempo de preparo, foto) vai junto.
  const cardapio: ItemDoCardapioNaMesa[] = (await cardapioDe(db, m.unidadeId)).map((i) => ({
    id: i.id,
    nome: i.nome,
    categoria: i.categoria,
    precoCentavos: i.precoCentavos,
    situacao: i.situacao,
    voltaAs: i.voltaAs,
    escolhas: i.escolhas,
  }));
  return { ...(await estadoDaMesa(db, m, segredo, segredoConta, fontes.comanda)), cardapio };
}

/**
 * A leitura leve da mesa (Portão 3, G2 no 5x): o mesmo que `verMesaPublica`, sem o cardápio. A página pergunta isto a cada
 * 2 s e o cardápio inteiro só de tempos em tempos (a tela do atendente faz igual): a resposta de 2 s fica sem a maior parte
 * do corpo. Marcar continua conferindo no banco o que impede a venda (acabou, pausa, horário); o saldo do estoque, o envio
 * do atendente, na transação (RC-01, RC-09).
 */
export async function estadoDaMesaPublica(db: Banco, codigo: unknown, segredo: unknown, segredoConta: unknown = null, fontes: Pick<FontesDaMesa, "comanda"> = {}): Promise<EstadoDaMesa> {
  return estadoDaMesa(db, await mesaDoCodigo(db, codigo), segredo, segredoConta, fontes.comanda);
}

async function estadoDaMesa(db: Banco, m: { qrId: number; unidadeId: number; mesa: string; nome: string }, segredo: unknown, segredoConta: unknown, comandaDe?: ComandaDaMesa): Promise<EstadoDaMesa> {
  const pedidoId = await comandaAbertaDaMesa(db, m.unidadeId, m.mesa);
  const vazio = { mesa: m.nome, aberta: pedidoId !== null, eu: null, naComanda: [], naCozinha: [], previsoes: [], servicoPorcento: 0, totalDaMesaCentavos: 0, meuTotalCentavos: 0, clube: null };
  if (pedidoId === null) return vazio;
  // Conta paga (RC-21): para o celular, a mesa já fechou.
  if (await contaQuitada(db, pedidoId)) return { ...vazio, aberta: false, contaPaga: true };
  const s = await sessaoDoCelular(db, m.qrId, segredo);
  if (!s || s.pedidoId !== pedidoId) return vazio;
  // O retrato só é lido depois de conferir que este celular está na comanda (o guardado também). O guardado vale enquanto a
  // versão da comanda não muda: o atendente enviou, lançou ou tirou um item, e a leitura lê um retrato novo na hora (a prévia
  // do Clube, lida agora, não desencontra dos itens; antes a linha do desconto previsto sumia por até 2 s depois do envio).
  const lerRetrato = comandaDe ?? ((d: Banco, id: number) => retratoDaComanda(d, id));
  let retrato = await lerRetrato(db, pedidoId, false);
  if (comandaDe && retrato.versao !== (await versaoDaComanda(db, pedidoId))) retrato = await lerRetrato(db, pedidoId, true);
  const c = retrato.comanda;
  const conta = retrato.conta;
  const eu = c.clientes.find((x) => x.sessaoId === s.id);
  const rotulo = (i: { sessaoId: number | null; origem: string }) =>
    i.sessaoId === s.id ? "Você" : i.sessaoId ? (c.clientes.find((x) => x.sessaoId === i.sessaoId)?.rotulo ?? "Outro cliente") : "Atendente";
  const aberta = c.rodadas.find((r) => r.estado !== "enviada");
  // O Clube (parte 5e): os prêmios trocados e o "para outra pessoa"; o desconto do envio, por item, é o da conta do caixa.
  const premios = new Set(retrato.premios);
  const paraOutra = new Set(retrato.paraOutra);
  const descontos = new Map(conta.linhas.map((l) => [l.itemId, l.clubeDescontoCentavos ?? 0]));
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
    ...(i.sessaoId === s.id ? { premio: premios.has(i.id), paraOutra: paraOutra.has(i.id) } : {}),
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
          ...(i.sessaoId === s.id ? { premio: premios.has(i.id), clubeCentavos: descontos.get(i.id) ?? 0 } : {}),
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
  // Meu total: o prêmio é coberto pelos pontos; o desconto do Clube do envio já sai (o da rodada aberta é só a prévia).
  const valorMeu = (i: { meu: boolean; premio?: boolean; totalCentavos: number | null; clubeCentavos?: number }) =>
    i.meu && !i.premio ? (i.totalCentavos ?? 0) - (i.clubeCentavos ?? 0) : 0;
  // Seu total: o que já foi para a cozinha é a PARTE do celular na conta do caixa (a de quem pediu cada item, ou a da divisão
  // gravada), com o desconto do caixa, o do Clube, os prêmios e o SERVIÇO, como o caixa cobra (hipótese de exibição da revisão
  // do PR 683: igual ao caixa); mais o que ele marcou e ainda não foi, com a estimativa do serviço pela mesma regra do caixa
  // (`parteEmCentavos` sobre os itens). Com e sem divisão, do mesmo jeito.
  const rotuloEu = (eu?.rotulo ?? rotuloDoCliente(s)).trim().toLowerCase();
  const minhaParte = conta.pagadores.find((x) => x.pagador.trim().toLowerCase() === rotuloEu);
  const comServico = (itens: number) => itens + parteEmCentavos(itens, conta.servicoPorcento);
  // O desconto do caixa por porcentagem (o comum e o de funcionário) vale também para o que for enviado depois: a estimativa
  // do que ainda não foi já sai com ele, pela mesma conta do caixa (revisão do PR 689, item 4). O de valor fixo e a cortesia
  // não mudam com itens novos; o do convênio (por categoria) fica de fora da estimativa (anotado no diário).
  const porcentoDoCaixa = conta.desconto && (conta.desconto.tipo === "porcento" || conta.desconto.tipo === "funcionario") ? conta.desconto.porcento : 0;
  const comDescontoDoCaixa = (itens: number) => itens - Math.min(itens, parteEmCentavos(itens, porcentoDoCaixa));
  const abertoMeu = comDescontoDoCaixa(naComanda.reduce((t, i) => t + valorMeu(i), 0));
  // Sem parte na conta (nada enviado ainda, ou a divisão usou outro nome): os próprios itens, como antes, com o serviço.
  const meuTotal = minhaParte ? minhaParte.totalCentavos + comServico(abertoMeu) : comServico([...naComanda, ...naCozinha].reduce((t, i) => t + valorMeu(i), 0));
  // A prévia só nos itens do membro e nas unidades dele (o banco diz: B7 e BAIXO 3 da revisão do PR 419).
  const doMembro = new Map(
    (await sql<{ pedido_item_id: number; quantidade: number }>`SELECT pedido_item_id, quantidade FROM clube_mesa_previa(${segredo as string})`.execute(db)).rows.map((x) => [
      x.pedido_item_id,
      x.quantidade,
    ]),
  );
  const clube = await clubeNoCelular(db, {
    unidadeId: m.unidadeId,
    segredoMesa: segredo as string,
    segredoConta,
    abertos: (aberta?.itens ?? [])
      .filter((i) => i.sessaoId === s.id && !premios.has(i.id) && !i.problema && doMembro.has(i.id))
      .map((i) => ({
        itemId: i.id,
        produtoId: i.produtoId,
        totalCentavos: Math.floor(((i.totalCentavos ?? 0) * doMembro.get(i.id)!) / Math.max(i.quantidade, 1)),
        unitarioCentavos: Math.floor((i.totalCentavos ?? 0) / Math.max(i.quantidade, 1)),
      })),
    jaDescontado: naCozinha.reduce((t, i) => t + (i.meu ? (i.clubeCentavos ?? 0) : 0), 0),
  });
  return {
    mesa: m.nome,
    aberta: true,
    // O estado do chamado (regra 7) é só deste celular: lido na hora, fora do retrato guardado da comanda.
    eu: { numero: s.numero, rotulo: eu?.rotulo ?? rotuloDoCliente(s), encerrou: eu?.encerrou ?? false, chamou: eu?.chamou ?? null, chamado: await situacaoDoChamado(db, s.id) },
    naComanda,
    naCozinha,
    previsoes,
    servicoPorcento: c.servicoPorcento,
    // O total da conta do caixa (o que já foi para a cozinha, com o Clube, os prêmios, o desconto e o serviço): o total visto
    // é o cobrado. O que ainda não foi não entra (o caixa também não cobra), e a página avisa.
    totalDaMesaCentavos: conta.totalCentavos,
    meuTotalCentavos: meuTotal,
    clube,
  };
}

const textoDoNome = z
  .string({ error: "Nome inválido." })
  .trim()
  .min(1, "Nome inválido.")
  .max(30, "Nome com no máximo 30 letras.")
  .refine(semInvisiveis, "Nome com caractere inválido.");

const grafemas = new Intl.Segmenter("pt-BR", { granularity: "grapheme" });
/** Corta o nome em até `maximo` posições (as mesmas do limite do nome) sem partir um caractere: nem emoji nem acento ao meio. */
const cortarNome = (nome: string, maximo: number) => {
  let r = "";
  for (const { segment } of grafemas.segment(nome)) {
    if (r.length + segment.length > maximo) break;
    r += segment;
  }
  return r;
};
/** O nome para comparar: sem maiúsculas, sem acentos e com um espaço só entre as palavras ("Ána  Paula" = "ana paula"). */
const nomeParaComparar = (nome: string) =>
  nome
    // NFKD (revisão do PR 689): também as letras de compatibilidade ("Ｍｅｓａ", "𝐌𝐞𝐬𝐚", "Cliente ２") viram as comuns.
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ")
    .trim();

/** A resposta quando a comanda já teve ENTRADAS_POR_MINUTO_NA_COMANDA entradas neste minuto (no código ou no banco, 0228). */
const MUITAS_ENTRADAS_NA_MESA = "Muitas entradas seguidas nesta mesa. Espere um minuto e tente de novo.";
/** O nome reservado pela conta do caixa: "Mesa" (o que não tem dono, PAGADOR_DA_MESA) e "Cliente N" (o celular sem nome). */
const NOME_RESERVADO_NA_MESA = "Este nome é usado pela conta da mesa. Escolha outro nome.";
const nomeReservado = (n: string) => n === nomeParaComparar(PAGADOR_DA_MESA) || /^cliente \d+$/.test(n);

/**
 * O nome do celular na comanda, sem repetir o de outra pessoa (revisão do PR 683): o caixa junta pelo nome quem paga cada
 * item ("Ana" e "ana" viravam um pagador só, e as duas viam a soma das duas partes). Ignorando maiúsculas e acentos, o nome
 * que já está na comanda (outro celular, um item lançado com esse nome, a divisão gravada ou um pagamento) ganha o número
 * seguinte: a segunda "Ana" vira "Ana 2". Roda sob a trava da mesa, na transação da entrada.
 */
async function nomeLivreNaComanda(trx: Banco, pedidoId: number, nome: string): Promise<string> {
  const usados = new Set(
    (
      await sql<{ nome: string }>`
        SELECT coalesce(s.nome, 'Cliente ' || s.numero) AS nome FROM mesa_sessao s WHERE s.pedido_id = ${pedidoId}
        UNION SELECT i.cliente FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND i.cliente IS NOT NULL
        UNION SELECT unnest(g.pagadores) FROM pedido_divisao_regra g JOIN pedido_divisao d ON d.id = g.divisao_id WHERE d.pedido_id = ${pedidoId}
        UNION SELECT p.pagador FROM pedido_pagamento p WHERE p.pedido_id = ${pedidoId} AND p.pagador IS NOT NULL`.execute(trx)
    ).rows.map((x) => nomeParaComparar(x.nome)),
  );
  if (!usados.has(nomeParaComparar(nome))) return nome;
  for (let n = 2; ; n++) {
    const fim = ` ${n}`;
    // Corta por grafema (revisão do PR 689): o slice partia o emoji ao meio, o banco gravava "�" e os nomes saíam iguais.
    const candidato = `${cortarNome(nome, 30 - fim.length).trimEnd()}${fim}`;
    if (!usados.has(nomeParaComparar(candidato))) return candidato;
  }
}

/**
 * O celular entra na comanda aberta da mesa. Devolve o segredo (vai para o cookie; o banco guarda o
 * resumo). Celular que já está na comanda (cookie válido) continua o mesmo: repetir não cria outro.
 * `agora`: só nos testes, o minuto do relógio das entradas por minuto (sem ele, o relógio do banco).
 */
export async function entrarNaMesa(
  db: Banco,
  codigo: unknown,
  dados: unknown,
  segredoAtual: unknown = null,
  segredoConta: unknown = null,
  agora?: Date,
): Promise<{ segredo: string; numero: number; clube?: ResultadoDoClubeNaMesa }> {
  const r = await entrarNaMesaSemClube(db, codigo, dados, segredoAtual, agora);
  // Com a conta do cliente logada neste celular (parte 5e da 0072): o celular fica ligado ao Clube na hora (membro ativo). Sem
  // conta, ou não membro, entra como sempre; o celular pode ligar depois ("Usar meu Clube nesta mesa").
  if (typeof segredoConta !== "string" || !(await contaDaSessao(db, segredoConta))) return r;
  const clube = await ligarClubePelaMesa(db, codigo, r.segredo, segredoConta).catch(() => undefined);
  return clube ? { ...r, clube } : r;
}

async function entrarNaMesaSemClube(db: Banco, codigo: unknown, dados: unknown, segredoAtual: unknown, agora?: Date): Promise<{ segredo: string; numero: number }> {
  const m = await mesaDoCodigo(db, codigo);
  const d = validar(z.object({ nome: textoDoNome.optional() }).strict(), dados ?? {});
  // "Mesa" e "Cliente N" são da conta do caixa: recusados (sem acento e sem maiúsculas também), no servidor.
  if (d.nome !== undefined && nomeReservado(nomeParaComparar(d.nome))) throw new ErroDeRegra("dados_invalidos", NOME_RESERVADO_NA_MESA);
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
    // Ativos: o atendente libera vaga com "Tirar da mesa" (os tirados não contam, B2). O total só bate no teto do número.
    if (c.ativos >= CELULARES_POR_COMANDA || c.total >= CELULARES_NO_TOTAL) throw new ErroDeRegra("conflito", "Muitos celulares nesta mesa. Peça ao atendente.");
    // Entradas no minuto do relógio nesta comanda (B2), pela hora da linha de cada celular: a mesma conta do banco (Segurança
    // S8f, migração 0228; L1 da revisão do PR 810). A foto do QR espalhada espera um minuto; quem já está na mesa continua.
    const noMinuto = (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_sessao
        WHERE pedido_id = ${pedidoId} AND criada_em >= date_trunc('minute', coalesce(${agora ?? null}::timestamptz, now()))`.execute(trx)
    ).rows[0]!.n;
    if (noMinuto >= ENTRADAS_POR_MINUTO_NA_COMANDA) throw new ErroDeRegra("bloqueado", MUITAS_ENTRADAS_NA_MESA);
    const nome = d.nome === undefined ? null : await nomeLivreNaComanda(trx, pedidoId, d.nome);
    const r = await sql<{ numero: number }>`
      INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome)
      VALUES (${pedidoId}, ${m.qrId}, ${resumo(segredo)}, ${c.total + 1}, ${nome}) RETURNING numero`
      .execute(trx)
      .catch((e: unknown) => {
        // A recusa dos limites no banco (a virada do minuto entre a conta daqui e a gravação): a mesma resposta (L1 do PR 810).
        const x = e as { code?: string; message?: string };
        if (x?.code === "42501" && /dentro dos limites da mesa/.test(String(x.message))) throw new ErroDeRegra("bloqueado", MUITAS_ENTRADAS_NA_MESA);
        throw e;
      });
    return { segredo, numero: r.rows[0]!.numero };
  });
}

/** Trava o pedido do celular e confere tudo de novo depois da trava (mesa ainda aberta, celular ativo). */
async function travarDoCelular(trx: Banco, codigo: unknown, segredo: unknown): Promise<{ s: Sessao; p: LinhaDoPedido; unidadeId: number; mesa: string }> {
  const m = await mesaDoCodigo(trx, codigo);
  const s0 = await sessaoDoCelular(trx, m.qrId, segredo);
  if (!s0) throw new ErroDeRegra("nao_autenticado", SAIU_DA_MESA);
  // Tudo o que o celular grava nesta transação é dele: o banco confere o segredo (Segurança S8c, migração 0223).
  await comOSegredoDoCelular(trx, segredo as string);
  const p = (await sql<Omit<LinhaDoPedido, "fechado">>`SELECT id, unidade_id, canal FROM pedido WHERE id = ${s0.pedidoId} FOR UPDATE`.execute(trx)).rows[0]!;
  // Conta paga (RC-21): os celulares saem da mesa na hora.
  if ((await pedidoFechado(trx, p.id)) || (await contaQuitada(trx, p.id)) || (await removida(trx, s0.id))) throw new ErroDeRegra("nao_autenticado", SAIU_DA_MESA);
  return { s: s0, p: { ...p, fechado: false }, unidadeId: m.unidadeId, mesa: m.nome };
}

export const ENCERROU = "Você pediu para confirmar com o atendente: ele vai conferir o pedido com você. Para mudar, peça a ele para voltar ao cardápio.";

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
        observacao: z.string().trim().min(1).max(200).refine(semInvisiveis, "Observação com caractere inválido.").nullable().optional(),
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

/**
 * "Confirmar com o atendente" (antes "Encerrei"; responsável, 25/12/2026): a parte do celular trava e o atendente é avisado
 * (vibração curta e uma faixa pequena no aparelho dele, sem tirar a tela da frente). Repetir dá o mesmo.
 */
export async function encerrarPelaMesa(db: Banco, codigo: unknown, segredo: unknown): Promise<{ encerrou: true }> {
  return db.transaction().execute(async (trx) => {
    const { s, unidadeId, mesa } = await travarDoCelular(trx, codigo, segredo);
    if (await encerrouAgora(trx, s.id)) return { encerrou: true };
    const meus = await sql`
      SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      WHERE r.pedido_id = ${s.pedidoId} AND r.estado <> 'enviada' AND i.sessao_id = ${s.id} AND i.removido_em IS NULL LIMIT 1`.execute(trx);
    if (!meus.rows.length) throw new ErroDeRegra("dados_invalidos", "Marque pelo menos um item antes de pedir para confirmar com o atendente.");
    await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo) VALUES (${s.id}, 'encerrou')`.execute(trx);
    await criarAviso(trx, {
      unidadeId,
      paraCargos: ["atendente", "supervisor"],
      tipo: "mesa.cliente_encerrou",
      // Informativo: fica na central de alertas sem bipe nem notificação do sistema; quem avisa no aparelho do atendente é a
      // faixa "Para confirmar" (vibração curta, sem janela, sem tirar o foco da tela).
      prioridade: "informativo",
      texto: `${mesa}: ${rotuloDoCliente(s)} pediu para confirmar o pedido com o atendente.`,
      dados: { pedidoId: s.pedidoId, sessaoId: s.id },
    });
    return { encerrou: true };
  });
}

/**
 * Quantos minutos entre dois avisos do mesmo celular quando ele troca o motivo com um aviso ainda em aberto (G4, item 20;
 * hipótese H-G4-2 da decisão 0034). Antes, cada troca de motivo (conta, ajustar, outro, de novo conta) era um aviso urgente
 * novo no aparelho do atendente.
 */
export const CHAMADO_DO_CELULAR_MINUTOS = 2;

/**
 * O escalonamento do chamado (regras 4 e 5 do responsável, 29/12/2026; decisão 0034): sem resposta ("Li e entendi" em qualquer
 * aviso da cadeia, ou "Atendi" na comanda) em CHAMADO_REFORCO_MINUTOS, o reforço ao atendente, ao supervisor e ao gerente da
 * loja; em CHAMADO_URGENTE_MINUTOS, o mesmo, urgente. Para ajustar, só mudar aqui.
 */
export const CHAMADO_REFORCO_MINUTOS = 3;
export const CHAMADO_URGENTE_MINUTOS = 6;
/** Sem ter entrado, "Pedir a conta" da mesma mesa junta os toques por este tempo (L4 da revisão do PR 710). */
export const CONTA_SEM_ENTRAR_SEGUNDOS = 30;

/**
 * Chamar o atendente (ajustar o pedido, pedir a conta, outra coisa). Funciona também sem ter entrado
 * (mesa ainda não aberta). Com o celular na mesa (H-G4-2, revisão do PR 710): (a) o motivo que já tem aviso em aberto (nem
 * "Li e entendi", nem "Atendi", nem vencido) não avisa de novo; (b) outro motivo até CHAMADO_DO_CELULAR_MINUTOS de um aviso em
 * aberto deste celular fica gravado sem aviso novo, e o toque seguinte depois disso avisa; (c) o aviso resolvido não segura o
 * próximo. `agora`: só nos testes, o relógio (sem ele, o do banco).
 */
export async function chamarPelaMesa(db: Banco, codigo: unknown, segredo: unknown, dados: unknown, agora?: Date): Promise<{ chamou: true }> {
  const d = validar(z.object({ motivo: z.enum(MOTIVOS_DO_CHAMADO, { error: "Escolha o motivo." }) }).strict(), dados);
  const m = await mesaDoCodigo(db, codigo);
  return db.transaction().execute(async (trx) => {
    const s = await sessaoDoCelular(trx, m.qrId, segredo);
    if (s) {
      // Um chamado por vez de cada celular (revisão do PR 710, L1): toques ao mesmo tempo esperam aqui, e o segundo já vê o aviso
      // do primeiro. Sem a trava, 9 toques juntos davam 3 avisos urgentes.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`mesa_chamado_cel:${s.id}`}))`.execute(trx);
      // Os avisos deste celular que ainda valem: depois do último "Atendi" da comanda, sem "Li e entendi" de ninguém e não
      // vencidos (migração 0196; a loja não lê quem recebeu nem quem resolveu). `recente`: nasceu há menos de 2 minutos.
      const abertos = (
        await sql<{ motivo: string; recente: boolean }>`
          SELECT motivo, criado_em > coalesce(${agora ?? null}::timestamptz, now()) - make_interval(mins => ${CHAMADO_DO_CELULAR_MINUTOS}) AS recente
          FROM mesa_chamados_em_aberto(${s.id})`.execute(trx)
      ).rows;
      // (a) Este motivo já tem aviso em aberto: é só a repetição dele, nada novo (nem gravado: o último chamado gravado, se for
      // outro motivo ainda sem aviso, continua sendo o que a volta dos calados avisa).
      if (abertos.some((a) => a.motivo === d.motivo)) return { chamou: true };
      await comOSegredoDoCelular(trx, segredo as string);
      const chamadoId = (
        await sql<{ id: string }>`INSERT INTO mesa_sessao_evento (sessao_id, tipo, motivo) VALUES (${s.id}, 'chamou', ${d.motivo}) RETURNING id::text`.execute(trx)
      ).rows[0]!.id;
      // (b) Outro motivo até 2 minutos de um aviso em aberto deste celular (H-G4-2): gravado, sem aviso urgente novo; ele sai
      // junto com os outros pendentes num aviso só (regra 3) pela volta dos calados (d, avisarChamadosCalados, no worker), se
      // ninguém o avisar antes. "Pedir a conta" sai SEMPRE na hora (regra 2 do responsável, 29/12/2026). (c) Aviso resolvido
      // ("Li e entendi"), atendido ou vencido não segura.
      if (d.motivo !== "conta" && abertos.some((a) => a.recente)) return { chamou: true };
      await criarAviso(trx, avisoDoChamado(m, s, await motivosPendentes(trx, s.id, abertos), chamadoId));
      return { chamou: true };
    } else {
      // Sem ter entrado (ou foto do QR): um aviso por mesa e motivo a cada 5 minutos; "Pedir a conta" sai sempre na hora (regra
      // 2 do responsável, também aqui: L4 da revisão do PR 710), só juntando os toques da mesma mesa por CONTA_SEM_ENTRAR_SEGUNDOS
      // (um robô não inunda a central; o limite de requisições da rota continua na frente).
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`mesa_chamado:${m.unidadeId}:${m.mesa}`}))`.execute(trx);
      // Respondido o chamado em aberto, o próximo toque avisa na hora (a conta, por L4; os outros, passados os 5 minutos).
      const janela = d.motivo === "conta" ? `${CONTA_SEM_ENTRAR_SEGUNDOS} seconds` : "5 minutes";
      const recente = await sql`
        SELECT 1 FROM aviso WHERE unidade_id = ${m.unidadeId} AND tipo = 'mesa.chamado' AND dados->>'mesa' = ${m.mesa}
          AND dados->>'motivo' = ${d.motivo} AND NOT (dados ? 'sessaoId') AND criado_em > now() - interval '12 hours'
          AND criado_em > now() - ${janela}::interval LIMIT 1`.execute(trx);
      if (recente.rows.length) return { chamou: true };
      // Com um chamado da mesa sem celular ainda em aberto (de qualquer motivo; revisão do PR 735, 2ª rodada, L3), o toque novo é
      // o mesmo chamado: sem o celular não há onde guardar o motivo novo para juntar, e quem atende vai à mesa do mesmo jeito.
      if ((await sql<{ ok: boolean }>`SELECT mesa_sem_entrar_em_aberto(${m.unidadeId}, ${m.mesa}) AS ok`.execute(trx)).rows[0]!.ok) return { chamou: true };
    }
    await criarAviso(trx, avisoDoChamado(m, null, [d.motivo], null));
    return { chamou: true };
  });
}

/**
 * Os motivos que o próximo aviso do celular leva (regra 3 do responsável, 29/12/2026: "ajustar o pedido + outra coisa"): os
 * chamados depois do último "Atendi" que ainda pedem atenção, na ordem em que o cliente tocou, sem repetir. Pedem atenção os
 * que têm aviso em aberto e os que nenhum aviso cobriu ainda (os calados e o de agora); os já resolvidos ("Li e entendi") não.
 */
async function motivosPendentes(trx: Banco, sessaoId: number, abertos: { motivo: string }[]): Promise<MotivoDoChamado[]> {
  const chamados = (
    await sql<{ motivo: MotivoDoChamado; coberto: boolean }>`
      SELECT e.motivo, EXISTS (
          SELECT 1 FROM mesa_sessao s JOIN pedido p ON p.id = s.pedido_id
          JOIN aviso a ON a.unidade_id = p.unidade_id AND a.tipo = 'mesa.chamado' AND a.criado_em > now() - interval '12 hours'
            AND a.dados->>'sessaoId' = s.id::text
          WHERE s.id = ${sessaoId} AND ${AVISO_COBRE_O_CHAMADO}) AS coberto
      FROM mesa_sessao_evento e
      WHERE e.sessao_id = ${sessaoId} AND e.tipo = 'chamou'
        AND e.id > coalesce((SELECT max(t.id) FROM mesa_sessao_evento t WHERE t.sessao_id = ${sessaoId} AND t.tipo = 'atendido'), 0)
      ORDER BY e.id`.execute(trx)
  ).rows;
  const emAberto = new Set(abertos.map((a) => a.motivo));
  const motivos: MotivoDoChamado[] = [];
  for (const c of chamados) if ((!c.coberto || emAberto.has(c.motivo)) && !motivos.includes(c.motivo)) motivos.push(c.motivo);
  return motivos;
}

/**
 * O aviso do chamado, ao atendente e ao supervisor, com os motivos juntos (regra 3); `motivo` é o último (o mais novo). Sai
 * "normal" (bipe e notificação; H-G4-3 da decisão 0034): é o degrau 2 do escalonamento, aos 6 minutos sem resposta, que vira
 * urgente (regra 5 do responsável).
 * `chamadoId`: o evento do chamado que este aviso cobre (a volta dos calados sabe que ele e os de antes já foram avisados).
 */
function avisoDoChamado(m: { unidadeId: number; mesa: string; nome: string }, s: Sessao | null, motivos: MotivoDoChamado[], chamadoId: string | null) {
  const motivo = motivos.at(-1)!;
  const nomes = motivos.map((x) => NOME_DO_CHAMADO[x].toLocaleLowerCase("pt-BR")).join(" + ");
  return {
    unidadeId: m.unidadeId,
    paraCargos: ["atendente", "supervisor"] as const,
    tipo: "mesa.chamado",
    prioridade: "normal" as const,
    texto: `${m.nome}: ${s ? rotuloDoCliente(s) : "um cliente"} chamou o atendente (${nomes}).`,
    dados: { mesa: m.mesa, motivo, ...(motivos.length > 1 ? { motivos } : {}), ...(s ? { pedidoId: s.pedidoId, sessaoId: s.id, chamadoId: Number(chamadoId) } : {}) },
  };
}

/**
 * O aviso `a` já cobre o chamado `e` (os dois de um mesmo celular): o aviso guarda o chamado que cobriu (`chamadoId`) e cobre
 * esse e os de antes. O aviso de antes desta versão (sem `chamadoId`; revisão do PR 710, 3ª rodada, L1) nascia na mesma
 * transação do chamado, com o mesmo motivo: cobre o chamado do mesmo motivo de até 10 s antes dele (o `criado_em` é o começo
 * da transação, um pouco antes da hora do evento) ou de depois. Sem isso, o chamado antigo já visto avisava de novo uma vez,
 * ao subir o worker novo.
 */
const AVISO_COBRE_O_CHAMADO = sql`(CASE WHEN a.dados ? 'chamadoId' THEN (a.dados->>'chamadoId')::bigint >= e.id
  ELSE a.dados->>'motivo' = e.motivo AND a.criado_em >= e.em - interval '10 seconds' END)`;

/**
 * O celular ainda está na mesa (com `s` a sessão, `q` o QR dela): a comanda não foi fechada nem paga, o celular não foi tirado e
 * o QR não foi trocado (revisão do PR 710, 3ª rodada, L2: o mesmo filtro na escolha e sob a trava).
 */
const CELULAR_NA_MESA = sql`NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = s.pedido_id)
  AND coalesce((SELECT k.tipo FROM pedido_conta_evento k WHERE k.pedido_id = s.pedido_id ORDER BY k.id DESC LIMIT 1), '') <> 'quitada'
  AND NOT EXISTS (SELECT 1 FROM mesa_sessao_evento r WHERE r.sessao_id = s.id AND r.tipo = 'removida')
  AND NOT EXISTS (SELECT 1 FROM mesa_qr n WHERE n.unidade_id = q.unidade_id AND n.mesa = q.mesa AND n.id > q.id)`;

/** Quantos celulares a volta dos chamados calados olha de cada vez (o resto fica para a volta seguinte, 30 s depois). */
const CALADOS_POR_VOLTA = 200;

/**
 * A volta dos chamados calados (regra d da H-G4-2, revisão do PR 710, 2ª rodada; no worker, a cada 30 s): ninguém fica calado
 * sem aviso. O último chamado de um celular que foi gravado sem aviso (regra b) e que ficou sem nenhum aviso em aberto que o
 * segure — o anterior foi resolvido ("Li e entendi"), atendido ("Atendi") ou venceu, ou passaram os 2 minutos — ganha o aviso,
 * com o motivo dele (o mais novo). As mesmas regras do toque, conferidas de novo sob a mesma trava do celular: dois workers, ou
 * a volta e um toque ao mesmo tempo, não avisam duas vezes (o aviso guarda o chamado que cobre). Celular que saiu da mesa
 * (tirado, comanda fechada ou paga, QR trocado) não avisa. `agora`: só nos testes.
 */
export async function avisarChamadosCalados(db: Banco, agora?: Date): Promise<{ avisados: number }> {
  const candidatos = (
    await sql<{ sessao_id: number }>`
      SELECT e.sessao_id FROM (
        SELECT DISTINCT ON (x.sessao_id) x.sessao_id, x.id, x.tipo, x.motivo, x.em FROM mesa_sessao_evento x
        WHERE x.tipo IN ('chamou', 'atendido') AND x.em > now() - interval '12 hours'
        ORDER BY x.sessao_id, x.id DESC) e
      JOIN mesa_sessao s ON s.id = e.sessao_id
      JOIN pedido p ON p.id = s.pedido_id
      JOIN mesa_qr q ON q.id = s.mesa_qr_id
      WHERE e.tipo = 'chamou' AND ${CELULAR_NA_MESA}
        AND NOT EXISTS (
          SELECT 1 FROM aviso a WHERE a.unidade_id = p.unidade_id AND a.tipo = 'mesa.chamado' AND a.criado_em > now() - interval '12 hours'
            AND a.dados->>'sessaoId' = s.id::text AND ${AVISO_COBRE_O_CHAMADO})
      ORDER BY e.id LIMIT ${CALADOS_POR_VOLTA}`.execute(db)
  ).rows;
  let avisados = 0;
  for (const { sessao_id } of candidatos) if (await avisarChamadoCaladoDoCelular(db, sessao_id, agora)) avisados++;
  return { avisados };
}

/**
 * Um celular da volta dos calados, sob a trava dele, tudo conferido de novo: a volta escolhe os celulares antes de travar, e
 * entre a escolha e a trava outro worker pode ter avisado o mesmo chamado (e o atendente já resolvido o aviso). Exportada para
 * o teste dessa corrida.
 */
export async function avisarChamadoCaladoDoCelular(db: Banco, sessaoId: number, agora?: Date): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`mesa_chamado_cel:${sessaoId}`}))`.execute(trx);
    // Tudo de novo, depois da trava: o último chamado, se o celular ainda está na mesa, e se alguém já o avisou.
    const c = (
      await sql<{ chamado_id: string; tipo: string; motivo: MotivoDoChamado | null; numero: number; nome: string | null; pedido_id: number; unidade_id: number; mesa: string; coberto: boolean }>`
        SELECT e.id::text AS chamado_id, e.tipo, e.motivo, s.numero, s.nome, s.pedido_id, p.unidade_id, q.mesa,
          EXISTS (
            SELECT 1 FROM aviso a WHERE a.unidade_id = p.unidade_id AND a.tipo = 'mesa.chamado' AND a.criado_em > now() - interval '12 hours'
              AND a.dados->>'sessaoId' = s.id::text AND ${AVISO_COBRE_O_CHAMADO}) AS coberto
        FROM mesa_sessao s
        JOIN pedido p ON p.id = s.pedido_id
        JOIN mesa_qr q ON q.id = s.mesa_qr_id
        CROSS JOIN LATERAL (
          SELECT x.id, x.tipo, x.motivo, x.em FROM mesa_sessao_evento x WHERE x.sessao_id = s.id AND x.tipo IN ('chamou', 'atendido') ORDER BY x.id DESC LIMIT 1) e
        WHERE s.id = ${sessaoId} AND ${CELULAR_NA_MESA}`.execute(trx)
    ).rows[0];
    if (!c || c.tipo !== "chamou" || !c.motivo || c.coberto) return false;
    const abertos = (
      await sql<{ motivo: string; recente: boolean }>`
        SELECT motivo, criado_em > coalesce(${agora ?? null}::timestamptz, now()) - make_interval(mins => ${CHAMADO_DO_CELULAR_MINUTOS}) AS recente
        FROM mesa_chamados_em_aberto(${sessaoId})`.execute(trx)
    ).rows;
    // As mesmas regras do toque: o motivo já tem aviso em aberto (a), ou um aviso em aberto de menos de 2 minutos segura (b).
    if (abertos.some((a) => a.motivo === c.motivo || a.recente)) return false;
    const numeros = aplicarNumeros(await numerosGravados(trx, c.unidade_id)).find((x) => x.codigo === c.mesa);
    const m = { unidadeId: c.unidade_id, mesa: c.mesa, nome: numeros ? nomeDaMesa(numeros) : "Mesa" };
    const motivos = await motivosPendentes(trx, sessaoId, abertos);
    await criarAviso(trx, avisoDoChamado(m, { id: sessaoId, numero: c.numero, nome: c.nome, pedidoId: c.pedido_id }, motivos.length ? motivos : [c.motivo], c.chamado_id));
    return true;
  });
}

/**
 * O aviso do chamado que precisa de um degrau do escalonamento (regras 4 e 5; migração 0199), com `a` o aviso: do chamado, nas
 * últimas 12 horas, com o tempo do degrau 1 passado, não vencido, sem resposta na cadeia (`mesa_chamado_respondido_em`), e
 * faltando o degrau 1, ou o 2 com o tempo dele passado. Com celular, só a âncora (o mais antigo em aberto dele: os mais novos
 * vêm juntos no reforço) e só se o celular ainda está na mesa. `agora`: só nos testes.
 */
const precisaDeDegrau = (agora: Date | undefined) => sql`a.tipo = 'mesa.chamado' AND a.criado_em > now() - interval '12 hours'
  AND a.criado_em <= coalesce(${agora ?? null}::timestamptz, now()) - make_interval(mins => ${CHAMADO_REFORCO_MINUTOS})
  AND (a.expira_em IS NULL OR a.expira_em > now())
  AND mesa_chamado_respondido_em(a.id) IS NULL
  -- O degrau que falta: o 1 antes dos 6 minutos; o 2 depois deles. Passado dos 6 sem nenhum (o worker parado, a atualização),
  -- só o urgente, uma vez (revisão do PR 735, L5).
  AND NOT EXISTS (SELECT 1 FROM mesa_chamado_degrau g WHERE g.aviso_id = a.id AND g.degrau = 2)
  AND (a.criado_em <= coalesce(${agora ?? null}::timestamptz, now()) - make_interval(mins => ${CHAMADO_URGENTE_MINUTOS})
       OR NOT EXISTS (SELECT 1 FROM mesa_chamado_degrau g WHERE g.aviso_id = a.id AND g.degrau = 1))
  AND (NOT (a.dados ? 'sessaoId') OR (
    EXISTS (SELECT 1 FROM mesa_sessao s JOIN mesa_qr q ON q.id = s.mesa_qr_id WHERE s.id = (a.dados->>'sessaoId')::integer AND ${CELULAR_NA_MESA})
    AND NOT EXISTS (
      SELECT 1 FROM aviso b WHERE b.tipo = 'mesa.chamado' AND b.unidade_id = a.unidade_id AND b.dados->>'sessaoId' = a.dados->>'sessaoId'
        AND b.id < a.id AND b.criado_em > now() - interval '12 hours' AND (b.expira_em IS NULL OR b.expira_em > now())
        AND mesa_chamado_respondido_em(b.id) IS NULL
        -- O que já recebeu o urgente gastou os degraus: deixa de ser a âncora, e o mais novo em aberto ganha os dele (revisão
        -- do PR 735, B1: senão, o chamado novo depois do urgente nunca era reforçado).
        AND NOT EXISTS (SELECT 1 FROM mesa_chamado_degrau g WHERE g.aviso_id = b.id AND g.degrau = 2))
    -- Mas o aviso que já existia quando o urgente de um mais antigo saiu fica coberto por ele (o urgente levou os motivos
    -- dele): não ganha degraus próprios (revisão do PR 735, 2ª rodada, L2: eram dois pares de reforço).
    AND NOT EXISTS (
      SELECT 1 FROM aviso b JOIN mesa_chamado_degrau g ON g.aviso_id = b.id AND g.degrau = 2
      WHERE b.tipo = 'mesa.chamado' AND b.unidade_id = a.unidade_id AND b.dados->>'sessaoId' = a.dados->>'sessaoId'
        AND b.id < a.id AND g.em >= a.criado_em)))`;

/**
 * A volta do escalonamento (no worker, junto com a dos calados, a cada 30 s): cada chamado sem resposta ganha o degrau que
 * falta, uma vez só. `agora`: só nos testes.
 */
export async function reforcarChamados(db: Banco, agora?: Date): Promise<{ reforcados: number }> {
  const candidatos = (await sql<{ id: string }>`SELECT a.id::text AS id FROM aviso a WHERE ${precisaDeDegrau(agora)} ORDER BY a.id LIMIT ${CALADOS_POR_VOLTA}`.execute(db)).rows;
  let reforcados = 0;
  for (const { id } of candidatos) if (await reforcarChamadoDoAviso(db, id, agora)) reforcados++;
  return { reforcados };
}

/**
 * Um chamado da volta do escalonamento, conferido de novo depois das travas: a do celular (ou a da mesa, sem celular), a mesma do
 * toque e da volta dos calados; e as linhas de quem recebeu os avisos da cadeia (as mesmas que o "Li e entendi" trava). Assim
 * dois workers não mandam o mesmo degrau (e a chave da tabela dos degraus garante), e um "Li e entendi" no mesmo instante ou
 * vem antes (e nada sai) ou depois (o reforço já saiu e fica respondido junto). Exportada para os testes das corridas.
 */
export async function reforcarChamadoDoAviso(db: Banco, avisoId: string, agora?: Date): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const a0 = (await sql<{ unidade_id: number; dados: Record<string, unknown> }>`SELECT unidade_id, dados FROM aviso WHERE id = ${avisoId}::bigint AND tipo = 'mesa.chamado'`.execute(trx)).rows[0];
    if (!a0) return false;
    const sessaoId = typeof a0.dados.sessaoId === "number" ? a0.dados.sessaoId : null;
    const mesa = String(a0.dados.mesa ?? "");
    await sql`SELECT pg_advisory_xact_lock(hashtext(${sessaoId !== null ? `mesa_chamado_cel:${sessaoId}` : `mesa_chamado:${a0.unidade_id}:${mesa}`}))`.execute(trx);
    // As linhas de quem recebeu os avisos da cadeia: o "Li e entendi" trava a dele (FOR UPDATE) antes de gravar.
    await sql`
      SELECT 1 FROM aviso_destino d JOIN aviso q ON q.id = d.aviso_id
      WHERE q.unidade_id = ${a0.unidade_id} AND q.tipo IN ('mesa.chamado', 'mesa.chamado_reforco') AND q.id >= ${avisoId}::bigint
        AND (q.id = ${avisoId}::bigint OR q.dados->>'ancoraId' = ${avisoId} OR (${sessaoId !== null} AND q.dados->>'sessaoId' = ${String(sessaoId)}))
      ORDER BY d.aviso_id, d.usuario_id
      FOR UPDATE OF d`.execute(trx);
    const a = (
      await sql<{ urgente: boolean }>`
        SELECT a.criado_em <= coalesce(${agora ?? null}::timestamptz, now()) - make_interval(mins => ${CHAMADO_URGENTE_MINUTOS}) AS urgente
        FROM aviso a WHERE a.id = ${avisoId}::bigint AND ${precisaDeDegrau(agora)}`.execute(trx)
    ).rows[0];
    if (!a) return false;
    const degrau = a.urgente ? 2 : 1;
    // Os motivos: com celular, os pendentes de agora (os da âncora e os mais novos); sem, os do próprio aviso.
    const doAviso = (Array.isArray(a0.dados.motivos) ? a0.dados.motivos : [a0.dados.motivo]).filter((x): x is MotivoDoChamado => typeof x === "string" && x in NOME_DO_CHAMADO);
    let motivos = doAviso;
    let quem = "um cliente";
    let pedidoId: number | null = null;
    if (sessaoId !== null) {
      const abertos = (await sql<{ motivo: string }>`SELECT motivo FROM mesa_chamados_em_aberto(${sessaoId})`.execute(trx)).rows;
      const pendentes = await motivosPendentes(trx, sessaoId, abertos);
      if (pendentes.length) motivos = pendentes;
      const c = (await sql<{ numero: number; nome: string | null; pedido_id: number }>`SELECT numero, nome, pedido_id FROM mesa_sessao WHERE id = ${sessaoId}`.execute(trx)).rows[0];
      if (c) {
        quem = rotuloDoCliente(c);
        pedidoId = c.pedido_id;
      }
    }
    const numeros = aplicarNumeros(await numerosGravados(trx, a0.unidade_id)).find((x) => x.codigo === mesa);
    const nomeDaMesaDoAviso = numeros ? nomeDaMesa(numeros) : "Mesa";
    const nomes = motivos.map((x) => NOME_DO_CHAMADO[x].toLocaleLowerCase("pt-BR")).join(" + ");
    const minutos = degrau === 1 ? CHAMADO_REFORCO_MINUTOS : CHAMADO_URGENTE_MINUTOS;
    const reforcoId = await criarAviso(trx, {
      unidadeId: a0.unidade_id,
      paraCargos: ["atendente", "supervisor", "gerente"],
      tipo: "mesa.chamado_reforco",
      prioridade: degrau === 1 ? "normal" : "urgente",
      texto: `${nomeDaMesaDoAviso}: ${quem} espera há ${minutos} min sem resposta (${nomes}).`,
      dados: { mesa, motivo: motivos.at(-1), ...(motivos.length > 1 ? { motivos } : {}), ancoraId: Number(avisoId), degrau, ...(sessaoId !== null ? { sessaoId, pedidoId } : {}) },
    });
    await sql`INSERT INTO mesa_chamado_degrau (aviso_id, degrau, reforco_id) VALUES (${avisoId}::bigint, ${degrau}, ${reforcoId}::bigint)`.execute(trx);
    return true;
  });
}

/**
 * O que o celular vê do último chamado dele (regra 7 do responsável): sem prometer nada, só o que aconteceu, e sempre de um
 * mesmo chamado (a situação, a hora e os motivos; revisão do PR 735, L1). "registrado": gravado, ainda sem aviso (sai junto
 * daqui a pouco, regra b); `as` é a hora do toque. Nos outros, a hora do aviso que saiu.
 */
export type SituacaoDoChamado = { situacao: "registrado" | "enviado" | "visto" | "reforcado"; as: string; motivos: MotivoDoChamado[] };

async function situacaoDoChamado(db: Banco, sessaoId: number): Promise<SituacaoDoChamado | null> {
  const r = (await sql<{ situacao: SituacaoDoChamado["situacao"]; as_hhmm: string; motivos: string[] }>`SELECT situacao, as_hhmm, motivos FROM mesa_chamado_situacao(${sessaoId})`.execute(db)).rows[0];
  if (!r) return null;
  return { situacao: r.situacao, as: r.as_hhmm, motivos: r.motivos.filter((x): x is MotivoDoChamado => x in NOME_DO_CHAMADO) };
}

// ---------------------------------------------------------------- o Clube E-MOTION na mesa (parte 5e da 0072)

/** O que deu ligar o celular ao Clube: ligado; se a comanda ganha pontos é decidido no primeiro envio (nulo até lá, B3). */
export type ResultadoDoClubeNaMesa = { ligado: true; ganhaPontos: boolean | null };

/**
 * "Usar meu Clube nesta mesa" (e, sozinho, ao entrar na mesa com a conta logada): liga o celular à conta do cliente da loja
 * logada nele, se for membro ativo. O banco confere os dois segredos, a comanda aberta e o teto de 2 comandas por dia com
 * pontos (H109; da 3ª em diante liga sem pontos e os sócios são avisados). Repetir dá o mesmo.
 */
export async function ligarClubePelaMesa(db: Banco, codigo: unknown, segredo: unknown, segredoConta: unknown): Promise<ResultadoDoClubeNaMesa> {
  const m = await mesaDoCodigo(db, codigo);
  const s0 = await sessaoDoCelular(db, m.qrId, segredo);
  if (!s0) throw new ErroDeRegra("nao_autenticado", SAIU_DA_MESA);
  if (!(await contaDaSessao(db, segredoConta))) throw new ErroDeRegra("nao_autenticado", CLUBE_NA_MESA_SEM_CONTA);
  const r = await db
    .transaction()
    .execute(async (trx) => (await sql<{ r: string }>`SELECT clube_mesa_ligar(${segredo as string}, ${segredoConta as string}) AS r`.execute(trx)).rows[0]!.r);
  if (r.startsWith("ligado_funcionario:")) {
    await avisarSociosDaContaDeFuncionarioNaMesa(db, m.unidadeId, s0.pedidoId, Number(r.slice("ligado_funcionario:".length)));
    return { ligado: true, ganhaPontos: null };
  }
  if (r === "ligado") return { ligado: true, ganhaPontos: null };
  if (r === "ja_ligado") return { ligado: true, ganhaPontos: (await clubeDaSessaoDaMesa(db, segredo as string, segredoConta))?.ganhaPontos ?? null };
  if (r === "funcionario_em_servico") throw new ErroDeRegra("conflito", FUNCIONARIO_EM_SERVICO);
  if (r === "sem_mesa") throw new ErroDeRegra("nao_autenticado", SAIU_DA_MESA);
  if (r === "sem_conta") throw new ErroDeRegra("nao_autenticado", CLUBE_NA_MESA_SEM_CONTA);
  if (r === "nao_membro") throw new ErroDeRegra("conflito", CLUBE_NA_MESA_NAO_MEMBRO);
  if (r === "outra_conta") throw new ErroDeRegra("conflito", CLUBE_NA_MESA_OUTRA_CONTA);
  if (r === "em_outro_celular") throw new ErroDeRegra("conflito", CLUBE_NA_MESA_EM_OUTRO_CELULAR);
  throw new ErroDeRegra("conflito", CLUBE_NA_MESA_DESLIGADO);
}

/** O celular travado, ligado ao Clube e com a MESMA conta logada (o saldo e o alerta são dela). */
async function travarDoMembro(trx: Banco, codigo: unknown, segredo: unknown, segredoConta: unknown) {
  const t = await travarDoCelular(trx, codigo, segredo);
  const ligado = await clubeDaSessaoDaMesa(trx, segredo as string, segredoConta);
  if (!ligado) throw new ErroDeRegra("conflito", "Use o seu Clube E-MOTION nesta mesa antes (o botão \"Usar meu Clube nesta mesa\").");
  const conta = await contaDaSessao(trx, segredoConta);
  if (!conta || conta.contaId !== ligado.contaId) throw new ErroDeRegra("conflito", CLUBE_NA_MESA_SO_SEU);
  if (!ligado.acessoValendo) throw new ErroDeRegra("conflito", "Toque \"Usar meu Clube nesta mesa\" de novo (você entrou de novo na conta).");
  return { ...t, contaId: ligado.contaId };
}

const esquemaTrocarPelaMesa = z
  .object(
    {
      premioId: z.number({ error: "Prêmio não encontrado." }).int("Prêmio não encontrado.").positive("Prêmio não encontrado.").max(MAIOR_ID, "Prêmio não encontrado."),
      /** Os pontos que a tela mostrou ("preço do dia"): diferente do de agora, recusa sem trocar. */
      pontosVistos: z.number({ error: "Pontos inválidos." }).int("Pontos inválidos.").min(1, "Pontos inválidos.").max(100_000, "Pontos inválidos."),
      chave: z.string({ error: "Chave inválida." }).regex(/^[A-Za-z0-9_-]{8,100}$/, "Chave inválida."),
    },
    { error: "Dados inválidos." },
  )
  .strict();

/** Erros do banco da troca, em frases para o cliente. */
function erroDaTroca(e: unknown): never {
  if (e instanceof ErroDeRegra) throw e;
  const m = e && typeof e === "object" ? String((e as { message?: string }).message ?? "") : "";
  if (/Troca de pontos do Clube que não confere/.test(m)) throw new ErroDeRegra("conflito", "Seus pontos não dão para esta troca agora.");
  if (/Prêmio do Clube na comanda que não confere/.test(m))
    throw new ErroDeRegra("conflito", "Este prêmio não entra nesta comanda agora (a conta já tem desconto do caixa, foi paga ou você já trocou 3 prêmios).");
  if (/sem o (celular|item)/.test(m)) throw new ErroDeRegra("conflito", "Use o seu Clube E-MOTION nesta mesa antes.");
  throw e;
}

/**
 * Troca de pontos por prêmio pelo app na mesa (consumo na loja, permitido; H78): o produto do prêmio entra na rodada aberta
 * do celular (1 unidade, sem escolha, a mesma conferência de venda) e os pontos saem na hora. A mesma chave não troca duas
 * vezes. Tirar o prêmio antes da cozinha devolve os pontos (uma vez); depois da cozinha, não (H17). Na cozinha e no estoque é
 * um item comum (RC-01: uma baixa, no envio do atendente).
 */
export async function trocarPontosPelaMesa(db: Banco, codigo: unknown, segredo: unknown, segredoConta: unknown, dados: unknown): Promise<{ trocou: boolean; pontos: number }> {
  const d = validar(esquemaTrocarPelaMesa, dados);
  const v = (await premiosVigentes(db)).find((x) => x.premioId === d.premioId);
  if (!v || !v.ativo || v.produtoId === null) throw new ErroDeRegra("nao_encontrado", "Este prêmio não está disponível agora.");
  if (v.pontos !== d.pontosVistos) throw new ErroDeRegra("conflito", `A troca agora pede ${v.pontos} pontos. Confira e toque de novo.`);
  return db
    .transaction()
    .execute(async (trx) => {
      const { s, p, unidadeId } = await travarDoMembro(trx, codigo, segredo, segredoConta);
      const ja = await sql<{ id: number }>`SELECT id FROM pedido_item WHERE chave = ${d.chave} AND sessao_id = ${s.id}`.execute(trx);
      if (ja.rows[0]) return { trocou: false, pontos: v.pontos };
      if (await encerrouAgora(trx, s.id)) throw new ErroDeRegra("conflito", ENCERROU);
      const item = await inserirItem(trx, unidadeId, p, { pedidoId: p.id, produtoId: v.produtoId!, quantidade: 1, escolha: {}, chave: d.chave }, { sessaoId: s.id, cliente: rotuloDoCliente(s) });
      const pontos = (await sql<{ p: number }>`SELECT clube_mesa_trocar(${segredo as string}, ${segredoConta as string}, ${item.itemId}, ${d.premioId}) AS p`.execute(trx)).rows[0]!.p;
      if (pontos !== d.pontosVistos) throw new ErroDeRegra("conflito", `A troca agora pede ${pontos} pontos. Confira e toque de novo.`);
      return { trocou: true, pontos };
    })
    .catch(erroDaTroca);
}

/**
 * "É para outra pessoa" num item do próprio celular (H32 a H34): o item não leva o alerta de alergia na cozinha. Só antes de
 * ir para a cozinha e antes de pedir para confirmar; não volta atrás (para desfazer, tire e marque de novo). Repetir dá o mesmo.
 */
export async function paraOutraPessoaPelaMesa(db: Banco, codigo: unknown, segredo: unknown, segredoConta: unknown, dados: unknown): Promise<{ itemId: number }> {
  const d = validar(z.object({ itemId: z.number({ error: "Item não encontrado." }) }).strict(), dados);
  return db.transaction().execute(async (trx) => {
    const { s } = await travarDoMembro(trx, codigo, segredo, segredoConta);
    const i = await itemDoCelular(trx, s, d.itemId);
    if (i.removido) throw new ErroDeRegra("conflito", "Este item já foi tirado.");
    const ja = await sql`SELECT 1 FROM pedido_item_para_quem WHERE pedido_item_id = ${i.id} AND para = 'outra'`.execute(trx);
    if (ja.rows.length) return { itemId: i.id };
    if (await encerrouAgora(trx, s.id)) throw new ErroDeRegra("conflito", ENCERROU);
    // Pela função do banco (B5 da revisão do PR 419): ela confere o celular, a sessão da conta e que o item é do membro.
    await sql`SELECT clube_mesa_para_outra(${segredo as string}, ${segredoConta as string}, ${i.id})`
      .execute(trx)
      .catch((e: unknown) => {
        if (e && typeof e === "object" && (e as { hint?: string }).hint === "para_quem_depois_do_envio") throw new ErroDeRegra("conflito", PARA_OUTRA_SO_ANTES);
        if (e && typeof e === "object" && (e as { code?: string }).code === "P0002") throw new ErroDeRegra("nao_encontrado", "Item não encontrado.");
        throw e;
      });
    return { itemId: i.id };
  });
}

/**
 * M2 da revisão do PR 419: a conta do Clube ligada a alguém da equipe usou o Clube pelo QR da mesa fora do serviço (de turno,
 * seria recusado). Os sócios recebem um alerta por comanda e conta, só com o número da conta e do pedido.
 */
/** O texto do alerta (o gatilho da loja, migração 0198, confere este mesmo texto; o teste compara). */
export const textoDoClubeDaMesaFuncionario = (contaId: number, pedidoId: number) =>
  `Clube E-MOTION: a conta nº ${contaId}, ligada a alguém da equipe, usou o Clube pelo QR Code da mesa fora do serviço (pedido ${pedidoId}). Veja em "Clube: membros", na visão "Comandas do Clube".`;

async function avisarSociosDaContaDeFuncionarioNaMesa(db: Banco, unidadeId: number, pedidoId: number, contaId: number): Promise<void> {
  const ja = await sql`SELECT 1 FROM aviso WHERE tipo = 'clube_mesa_funcionario' AND dados ->> 'pedidoId' = ${String(pedidoId)}
    AND dados ->> 'contaId' = ${String(contaId)} AND criado_em > now() - interval '1 day'`.execute(db);
  if (ja.rows.length > 0) return;
  await criarAlerta(db, {
    unidadeId,
    paraCargos: CARGOS.filter((c) => pode(c, "clube.ver_membros")),
    tipo: "clube_mesa_funcionario",
    texto: textoDoClubeDaMesaFuncionario(contaId, pedidoId),
    prioridade: "normal",
    dados: { pedidoId: String(pedidoId), contaId },
  });
}

// ---------------------------------------------------------------- limite de requisições

/**
 * Conta a requisição na janela do minuto e recusa (429) acima do máximo. Chaves: por celular, por mesa
 * e por IP. Linhas de janelas antigas são limpas aos poucos.
 */
/**
 * `agora`: só nos testes, um relógio fixo para a janela do minuto (sem ele, o relógio do banco). Assim um teste com muitas
 * chamadas não depende de começar longe da virada do minuto (revisão do PR 464, M1).
 */
export async function limitarRequisicoes(db: Banco, chaves: { chave: string; maximo: number }[], agora?: Date): Promise<void> {
  for (const { chave, maximo } of chaves) {
    const r = await sql<{ contagem: number }>`
      INSERT INTO limite_publico (chave, janela, contagem)
      VALUES (${chave.slice(0, 120)}, date_trunc('minute', coalesce(${agora ?? null}::timestamptz, now())), 1)
      ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_publico.contagem + 1
      RETURNING contagem`.execute(db);
    if (r.rows[0]!.contagem > maximo) throw new ErroDeRegra("bloqueado", "Muitos toques seguidos. Espere um minuto e tente de novo.");
  }
  if (Math.random() < 0.01) await sql`DELETE FROM limite_publico WHERE janela < now() - interval '10 minutes'`.execute(db);
}

/**
 * O celular tem sessão valendo nesta mesa (o QR vigente, a comanda aberta e não paga, o celular não tirado). O limite
 * público só conta o contador da mesa inteira para quem está nela (revisão do PR 464, M2): sem isso, alguém de fora,
 * sem cookie ou com um cookie novo a cada vez, esgotava o contador e a mesa parava de atualizar e de chamar.
 */
export async function celularEstaNaMesa(db: Banco, codigo: unknown, segredo: unknown): Promise<boolean> {
  if (typeof segredo !== "string" || !FORMATO_DO_CODIGO.test(segredo)) return false;
  let m: Awaited<ReturnType<typeof mesaDoCodigo>>;
  try {
    m = await mesaDoCodigo(db, codigo);
  } catch (e) {
    if (e instanceof ErroDeRegra && e.codigo === "nao_encontrado") return false;
    throw e;
  }
  return (await sessaoDoCelular(db, m.qrId, segredo)) !== null;
}

/**
 * Onde está quem chamou a rota da mesa (G4, item 17), numa leitura só: o código não vale (não existe ou o QR foi trocado),
 * o celular tem sessão valendo nesta mesa, ou não tem. A rota conta o código que não vale num contador separado (quem erra
 * o código não gasta o limite de entrar do salão inteiro, que pode estar todo num IP só pelo Wi-Fi da loja).
 */
export async function situacaoNaMesa(db: Banco, codigo: unknown, segredo: unknown): Promise<"qr_invalido" | "na_mesa" | "fora"> {
  if (typeof codigo !== "string" || !FORMATO_DO_CODIGO.test(codigo)) return "qr_invalido";
  const q = await qrVigente(db, codigo);
  if (!q) return "qr_invalido";
  return (await sessaoDoCelular(db, q.id, segredo)) ? "na_mesa" : "fora";
}

/** Resumo curto do segredo/código para a chave do limite (sem guardar o segredo em texto). */
export const chaveDoLimite = (prefixo: string, texto: string) => `${prefixo}:${createHash("sha256").update(texto).digest("base64url").slice(0, 22)}`;

/**
 * "Usar um presente do Clube" pelo celular da mesa (H198 a H206): o membro ligado e logado escolhe um presente de desconto (ou
 * "Não usar", com `presenteId` nulo). Escolher não gasta o presente: o banco grava o uso no envio do atendente, se for o
 * maior (vale o maior com o desconto do Clube dele). Tudo conferido pela função do banco (o celular, a sessão da conta, o
 * membro, o presente disponível para a conta, um por pessoa na comanda).
 */
export async function presenteDoClubePelaMesa(db: Banco, codigo: unknown, segredo: unknown, segredoConta: unknown, dados: unknown): Promise<{ escolhido: number | null }> {
  const d = validar(
    z
      .object({
        presenteId: z.number({ error: "Presente inválido." }).int("Presente inválido.").positive("Presente inválido.").max(2_147_483_647, "Presente inválido.").nullable(),
      })
      .strict(),
    dados,
  );
  return db.transaction().execute(async (trx) => {
    const { s } = await travarDoMembro(trx, codigo, segredo, segredoConta);
    if (await encerrouAgora(trx, s.id)) throw new ErroDeRegra("conflito", ENCERROU);
    await sql`SELECT clube_mesa_presente(${segredo as string}, ${segredoConta as string}, ${d.presenteId})`
      .execute(trx)
      .catch((e: unknown) => {
        const hint = e && typeof e === "object" ? (e as { hint?: string }).hint : undefined;
        if (hint === "presente_mudou") throw new ErroDeRegra("conflito", PRESENTE_NAO_DISPONIVEL);
        if (hint === "presente_ja_na_comanda") throw new ErroDeRegra("conflito", PRESENTE_NA_MESA_JA_USADO);
        if (hint === "presente_encerrou") throw new ErroDeRegra("conflito", ENCERROU);
        if (hint === "presente_sem_membro" || hint === "presente_sem_mesa") throw new ErroDeRegra("conflito", PRESENTE_NA_MESA_SEM_CLUBE);
        throw e;
      });
    return { escolhido: d.presenteId };
  });
}
