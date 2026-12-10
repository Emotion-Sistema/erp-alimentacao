/**
 * Alterações de pedido (E13 parte 2; decisão 0034; decisão 0011).
 *
 * - `listarAlteracoes`: a aba do gerente com cada item tirado depois de enviado (quem, quando, o
 *   motivo, se voltou ao estoque e o valor), para ele separar "lançado errado" de "cliente trocou".
 *   Só quem vê a auditoria (dono, administrador, gerente geral), da própria loja.
 * - `desistirDoPedido`: comanda aberta por engano ou cliente que foi embora antes de pedir. Só quando
 *   nada foi para a cozinha; o pedido fecha como cancelado (fica o registro; nada se apaga).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";
import { recusarPedidoOnline } from "./pedidos";
import { tituloDoPedido, TIPOS_DE_MOTIVO, type AlteracaoDePedido, type TipoDeMotivo } from "./pedidos-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";

const MAIOR_ID = 2_147_483_647;
/** Linhas no máximo por consulta da aba (a tela avisa quando passa e pede um período menor). */
export const LIMITE_DE_ALTERACOES = 500;
const LIMITE = LIMITE_DE_ALTERACOES;

const esquemaFiltro = z
  .object({
    dias: z.coerce.number().int().min(1).max(90).optional(),
    motivo: z.enum(TIPOS_DE_MOTIVO).optional(),
  })
  .strict();

/** Alterações da loja nos últimos dias (padrão 7, até 90), da mais nova para a mais antiga (até 500). */
export async function listarAlteracoes(db: Banco, ator: Ator | null, filtro: unknown = {}): Promise<{ alteracoes: AlteracaoDePedido[]; cortado: boolean }> {
  const quem = await exigir(db, ator, "auditoria.ver", { tipo: "pedido_alteracao" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const f = esquemaFiltro.safeParse(filtro ?? {});
  if (!f.success) throw new ErroDeRegra("dados_invalidos", "Filtro inválido: dias de 1 a 90 e motivo da lista.");
  const dias = f.data.dias ?? 7;
  const linhas = (
    await sql<{
      id: number;
      em: Date;
      por: string;
      pedido_id: number;
      tipo: "mesa" | "balcao" | "retirada";
      mesa: string | null;
      nome: string | null;
      produto: string;
      quantidade: number;
      motivo_tipo: TipoDeMotivo | null;
      motivo: string;
      material_serve: boolean;
      valor: number;
    }>`
      SELECT c.id, c.em, u.nome AS por, p.id AS pedido_id, p.tipo, p.mesa, p.nome, pr.nome AS produto, c.quantidade,
             c.motivo_tipo, c.motivo, c.material_serve, (coalesce(i.unitario_centavos, 0) * c.quantidade)::int AS valor
      FROM pedido_item_cancelamento c
      JOIN pedido_item i ON i.id = c.pedido_item_id
      JOIN pedido_rodada r ON r.id = i.rodada_id
      JOIN pedido p ON p.id = r.pedido_id
      JOIN produto pr ON pr.id = i.produto_id
      JOIN usuario u ON u.id = c.por
      WHERE p.unidade_id = ${quem.unidadeId} AND c.em >= now() - make_interval(days => ${dias})
        AND (${f.data.motivo ?? null}::text IS NULL OR c.motivo_tipo = ${f.data.motivo ?? null})
      ORDER BY c.em DESC, c.id DESC LIMIT ${LIMITE + 1}`.execute(db)
  ).rows;
  const mesas = new Map(aplicarNumeros(await numerosGravados(db, quem.unidadeId)).map((m) => [m.codigo, { codigo: m.codigo, numero: m.numero, nome: nomeDaMesa(m) }]));
  const cortado = linhas.length > LIMITE;
  const alteracoes = linhas.slice(0, LIMITE).map((l) => ({
    id: l.id,
    em: l.em.toISOString(),
    por: l.por,
    pedidoId: l.pedido_id,
    pedido: tituloDoPedido({ id: l.pedido_id, tipo: l.tipo, nome: l.nome, mesa: l.mesa ? (mesas.get(l.mesa) ?? null) : null }),
    produto: l.produto,
    quantidade: l.quantidade,
    motivoTipo: l.motivo_tipo,
    motivo: l.motivo,
    materialServe: l.material_serve,
    valorCentavos: l.valor,
  }));
  return { alteracoes, cortado };
}

/**
 * Desiste da comanda (pedido aberto por engano, cliente foi embora antes de pedir). Só se nada foi
 * enviado para a cozinha: aí não há baixa, ticket nem conta. Fecha como cancelado, com autor e hora.
 * Repetir devolve o mesmo resultado.
 */
export async function desistirDoPedido(db: Banco, ator: Ator | null, dados: unknown): Promise<{ pedidoId: number; repetido: boolean }> {
  const quem = await exigir(db, ator, "pedidos.lancar", { tipo: "pedido" });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  const d = z.object({ pedidoId: z.number().int().positive().max(MAIOR_ID) }).strict().safeParse(dados);
  if (!d.success) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  return db.transaction().execute(async (trx) => {
    const p = (
      await sql<{ id: number; unidade_id: number; canal: string; aberto_por: number }>`
        SELECT p.id, p.unidade_id, p.canal, p.aberto_por FROM pedido p WHERE p.id = ${d.data.pedidoId} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!p || p.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
    await recusarPedidoOnline(trx, p.id);
    // Depois da trava, em outra consulta: vê o fim gravado por quem segurava a trava.
    const fim = (await sql<{ situacao: string; por: number }>`SELECT situacao, por FROM pedido_fim WHERE pedido_id = ${p.id}`.execute(trx)).rows[0];
    if (fim?.situacao === "cancelado" && fim.por === quem.usuarioId) return { pedidoId: p.id, repetido: true };
    if (fim) throw new ErroDeRegra("conflito", "Este pedido já foi fechado.");
    // Atendente desiste só da comanda que abriu; quem vê todos (supervisor, gerente) de qualquer uma.
    if (p.aberto_por !== quem.usuarioId && !pode(quem.cargoAtivo, "pedidos.ver_todos"))
      throw new ErroDeRegra("sem_permissao", "Só quem abriu a comanda (ou o supervisor) pode desistir dela.");
    // Delivery tem pagamento a caminho: não se desiste por aqui.
    if (p.canal !== "loja") throw new ErroDeRegra("conflito", "Pedido de delivery não se desiste por aqui.");
    // O pedido está travado e todo envio trava o pedido antes: ou o envio veio antes (e há rodada
    // enviada) ou vem depois e encontra o pedido fechado.
    const enviada = await sql`SELECT 1 FROM pedido_rodada WHERE pedido_id = ${p.id} AND estado = 'enviada' LIMIT 1`.execute(trx);
    if (enviada.rows.length) throw new ErroDeRegra("conflito", "Este pedido já tem itens na cozinha: para tirar, altere o item. Quem fecha a conta é o caixa.");
    const reserva = await sql`
      SELECT 1 FROM estoque_reserva r JOIN pedido_rodada x ON x.id = r.rodada_id
      WHERE x.pedido_id = ${p.id} AND r.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id) LIMIT 1`.execute(trx);
    if (reserva.rows.length) throw new ErroDeRegra("conflito", "A rodada está reservada aguardando o pagamento: solte a reserva antes.");
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.id}, 'cancelado', ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pedidos.lancar",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: p.id,
      detalhes: { operacao: "desistir_sem_envio" },
      ip: quem.ip,
    });
    return { pedidoId: p.id, repetido: false };
  });
}
