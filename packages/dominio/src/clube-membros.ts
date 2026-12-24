/**
 * A aba dos sócios do Clube E-MOTION (decisão 0072, parte 7; H25 mudada pelo responsável em 22/12/2026: "Sócios poderão ver
 * quem são as pessoas e um relatório com toda a movimentação delas: compras, uso de pontos, itens que estavam no carrinho e
 * não viraram compra. Com uma aba só para isso"; H28 a H31 aprovadas pela autorização de 24/12/2026, noite; migração 0100).
 *
 * - Só quem tem `clube.ver_membros` (sócio investidor, sócio gerente e programador; H30), conferido em cada chamada.
 * - Só consulta: nada aqui grava, a não ser a auditoria. Cada abertura da lista e de cada ficha vai para a auditoria (quem,
 *   quando, de quem), SEM o dado (H30).
 * - Membros: as contas que entraram no Clube alguma vez, com a conta ainda existindo. Quem saiu aparece como "saiu", só com o
 *   que continua existindo (conta, compras, pontos, carrinhos; H35 continua com o jurídico). Quem apagou a conta não aparece
 *   (H29: os dados da conta e os carrinhos já foram apagados; as compras ficam só como pedidos sem nome).
 * - Nunca o CPF, as alergias, o nascimento nem o endereço do cadastro do Clube (a gestão nem lê essas tabelas, revisão do PR
 *   365). O endereço que aparece é o último endereço de entrega da conta (H81).
 * - Compras: os pedidos online da conta com o pagamento confirmado (ou na fatura do convênio), feitos enquanto ela estava no
 *   Clube (H83). Carrinhos sem compra: os guardados (só de membro ativo, H80) cuja chave não virou pedido confirmado.
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { NOME_DO_MOVIMENTO, type TipoDeMovimentoDePontos } from "./clube-pontos-comum";
import { NOME_DO_PRESENTE_NO_EXTRATO } from "./clube-premios-comum";
import {
  PRAZO_DOS_CARRINHOS_MESES,
  type CarrinhoNaFicha,
  type CompraNaFicha,
  type FichaDoMembro,
  type ItemNaFicha,
  type MembroNaLista,
  type MotivoDaSaida,
  type MovimentoNaFicha,
} from "./clube-membros-comum";
import { ErroDeRegra } from "./erros";
import { validar } from "./loja-online-esquemas";
import { exigir, type Ator } from "./sessao";

export * from "./clube-membros-comum";

/** Quantos membros a lista traz (os mais recentes primeiro). Bem acima do esperado; a tela avisa se cortar. */
export const MEMBROS_NA_LISTA = 5000;
/** Quantas compras e quantos movimentos de pontos a ficha traz (os mais recentes). */
export const COMPRAS_NA_FICHA = 200;
export const MOVIMENTOS_NA_FICHA = 200;

/**
 * Pedido online "virou compra" (revisão do PR 401, item 2): o pagamento PASSOU por "pago" (o Pago do pedido gravado com o
 * pagamento online; mesmo que depois devolvido) ou, sem cobrança online, ficou na fatura do convênio; e o pedido não foi
 * cancelado antes de ir para a cozinha. O "a devolver" de um pagamento que chegou depois do prazo (o pedido nunca foi feito)
 * não é compra: ele não tem o Pago gravado.
 */
const COMPRA_CONFIRMADA = sql`((NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)
    OR EXISTS (SELECT 1 FROM loja_pagamento lp JOIN pedido_pagamento pp ON pp.loja_pagamento_id = lp.id WHERE lp.loja_pedido_id = o.id))
  AND NOT (EXISTS (SELECT 1 FROM pedido_fim pf WHERE pf.pedido_id = o.pedido_id AND pf.situacao = 'cancelado')
           AND NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada')))`;
/** O pedido foi feito enquanto a conta estava no Clube (num dos períodos). */
const ENQUANTO_NO_CLUBE = sql`EXISTS (SELECT 1 FROM clube_membro m LEFT JOIN clube_membro_fim f ON f.membro_id = m.id
  WHERE m.conta_id = o.conta_id AND o.criado_em >= m.entrou_em AND (f.em IS NULL OR o.criado_em <= f.em))`;
/** O carrinho guardado não virou compra (nenhum pedido confirmado da conta com a chave dele). */
const CARRINHO_SEM_COMPRA = sql`NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = k.chave AND o.conta_id = k.conta_id AND ${COMPRA_CONFIRMADA})`;

type LinhaDaLista = {
  conta_id: number;
  nome: string;
  email: string;
  telefone: string;
  entrou_em: Date;
  ativo: boolean;
  saiu_em: Date | null;
  motivo: MotivoDaSaida | "conta_apagada" | null;
  compras: number;
  carrinhos: number;
  saldo: number;
};

/** A lista dos membros (quem está no Clube e quem saiu), a mais recente entrada primeiro. Vai para a auditoria. */
export async function listaDeMembrosDoClube(db: Banco, ator: Ator | null): Promise<{ membros: MembroNaLista[]; cortada: boolean }> {
  const quem = await exigir(db, ator, "clube.ver_membros", { tipo: "clube_membros" });
  await auditar(db, { usuarioId: quem.usuarioId, acao: "clube.ver_membros", resultado: "permitido", alvoTipo: "clube_membros", detalhes: { operacao: "abrir_lista" }, ip: quem.ip });
  const r = await sql<LinhaDaLista>`
    WITH contas AS (
      SELECT m.conta_id, min(m.entrou_em) AS entrou_em, max(m.id) AS ultimo FROM clube_membro m GROUP BY m.conta_id
    )
    SELECT x.conta_id, d.nome, d.email, d.telefone, x.entrou_em,
      f.membro_id IS NULL AS ativo, f.em AS saiu_em, f.motivo,
      (SELECT count(*)::int FROM loja_pedido o WHERE o.conta_id = x.conta_id AND ${COMPRA_CONFIRMADA} AND ${ENQUANTO_NO_CLUBE}) AS compras,
      (SELECT count(*)::int FROM clube_carrinho k WHERE k.conta_id = x.conta_id AND ${CARRINHO_SEM_COMPRA}) AS carrinhos,
      clube_pontos_saldo(x.conta_id) AS saldo
    FROM contas x
    JOIN cliente_dados d ON d.conta_id = x.conta_id
    LEFT JOIN clube_membro_fim f ON f.membro_id = x.ultimo
    WHERE NOT EXISTS (SELECT 1 FROM cliente_conta_fim cf WHERE cf.conta_id = x.conta_id)
    ORDER BY x.entrou_em DESC, x.conta_id DESC
    LIMIT ${MEMBROS_NA_LISTA + 1}`.execute(db);
  const membros = r.rows.slice(0, MEMBROS_NA_LISTA).map(
    (x): MembroNaLista => ({
      contaId: x.conta_id,
      nome: x.nome,
      email: x.email,
      telefone: x.telefone,
      situacao: x.ativo ? "no_clube" : "saiu",
      motivoDaSaida: x.ativo || x.motivo === "conta_apagada" ? null : x.motivo,
      entrouEm: new Date(x.entrou_em).toISOString(),
      saiuEm: x.saiu_em ? new Date(x.saiu_em).toISOString() : null,
      compras: x.compras,
      carrinhosSemCompra: x.carrinhos,
      saldoDePontos: x.saldo,
    }),
  );
  return { membros, cortada: r.rows.length > MEMBROS_NA_LISTA };
}

const esquemaDaFicha = z
  .object({ contaId: z.number({ error: "Membro não encontrado." }).int("Membro não encontrado.").positive("Membro não encontrado.").max(2_147_483_647, "Membro não encontrado.") }, { error: "Membro não encontrado." })
  .strict();

const MEMBRO_NAO_ENCONTRADO = "Membro não encontrado. A conta pode ter sido apagada: recarregue a lista.";

const NOME_DO_DESCONTO: Record<string, string> = { clube: "Clube", presente: "Presente do Clube", funcionario: "Funcionário", convenio: "Convênio" };

function textoDoMovimento(tipo: TipoDeMovimentoDePontos, presente: keyof typeof NOME_DO_PRESENTE_NO_EXTRATO | null): string {
  if (tipo === "presente" && presente) return NOME_DO_PRESENTE_NO_EXTRATO[presente];
  return NOME_DO_MOVIMENTO[tipo] ?? tipo;
}

/**
 * A ficha de um membro (ou de quem saiu). Cada abertura vai para a auditoria ANTES de ler (quem, quando e de qual conta; sem
 * nenhum dado da pessoa), inclusive a de uma conta que não existe mais.
 */
export async function fichaDoMembro(db: Banco, ator: Ator | null, dados: unknown): Promise<FichaDoMembro> {
  const quem = await exigir(db, ator, "clube.ver_membros", { tipo: "clube_membro" });
  const { contaId } = validar(esquemaDaFicha, dados);
  await auditar(db, { usuarioId: quem.usuarioId, acao: "clube.ver_membros", resultado: "permitido", alvoTipo: "clube_membro", alvoId: contaId, detalhes: { operacao: "abrir_ficha" }, ip: quem.ip });
  return db.transaction().execute(async (trx) => {
    // Uma foto só do banco para a ficha inteira (as partes batem entre si).
    await sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`.execute(trx);
    const conta = (
      await sql<{ nome: string; email: string; telefone: string; endereco: { bairroId?: number; rua?: string; numero?: string; complemento?: string } | null; bairro: string | null }>`
        SELECT d.nome, d.email, d.telefone, d.endereco,
          (SELECT v.nome FROM loja_online_bairro_versao v
           WHERE v.bairro_id = CASE WHEN (d.endereco ->> 'bairroId') ~ '^[0-9]{1,9}$' THEN (d.endereco ->> 'bairroId')::integer END
           ORDER BY v.id DESC LIMIT 1) AS bairro
        FROM cliente_dados d
        WHERE d.conta_id = ${contaId}
          AND EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = d.conta_id)
          AND NOT EXISTS (SELECT 1 FROM cliente_conta_fim cf WHERE cf.conta_id = d.conta_id)`.execute(trx)
    ).rows[0];
    if (!conta) throw new ErroDeRegra("nao_encontrado", MEMBRO_NAO_ENCONTRADO);

    const periodos = (
      await sql<{ entrou: Date; saiu: Date | null; motivo: MotivoDaSaida | "conta_apagada" | null }>`
        SELECT m.entrou_em AS entrou, f.em AS saiu, f.motivo FROM clube_membro m LEFT JOIN clube_membro_fim f ON f.membro_id = m.id
        WHERE m.conta_id = ${contaId} ORDER BY m.id`.execute(trx)
    ).rows.map((p) => ({ entrou: new Date(p.entrou).toISOString(), saiu: p.saiu ? new Date(p.saiu).toISOString() : null, motivo: p.motivo === "conta_apagada" ? null : p.motivo }));
    const ultimo = periodos.at(-1)!;

    const compras = (
      await sql<{
        id: number;
        pedido_id: number;
        criado_em: Date;
        receber: "entrega" | "retirada";
        total: number;
        desconto: number;
        desconto_tipo: string | null;
        usados: number;
        ganhos: number;
        estado: string | null;
        cancelado: boolean;
        itens: ItemNaFicha[];
      }>`
        SELECT o.id, o.pedido_id, o.criado_em, o.receber, o.total_centavos AS total, o.desconto_centavos AS desconto, o.desconto_tipo,
          o.resgate_pontos AS usados,
          coalesce((SELECT sum(g.pontos)::int FROM clube_ponto_movimento g WHERE g.loja_pedido_id = o.id AND g.tipo = 'ganho'), 0) AS ganhos,
          (SELECT lp.estado FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id ORDER BY lp.id DESC LIMIT 1) AS estado,
          EXISTS (SELECT 1 FROM pedido_fim pf WHERE pf.pedido_id = o.pedido_id AND pf.situacao = 'cancelado') AS cancelado,
          coalesce((SELECT jsonb_agg(jsonb_build_object('nome', p.nome, 'quantidade', i.quantidade) ORDER BY i.id)
                    FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id JOIN produto p ON p.id = i.produto_id
                    WHERE r.pedido_id = o.pedido_id AND i.removido_em IS NULL), '[]'::jsonb) AS itens
        FROM loja_pedido o
        WHERE o.conta_id = ${contaId} AND ${COMPRA_CONFIRMADA} AND ${ENQUANTO_NO_CLUBE}
        ORDER BY o.id DESC LIMIT ${COMPRAS_NA_FICHA + 1}`.execute(trx)
    ).rows;

    const saldo = (await sql<{ s: number }>`SELECT clube_pontos_saldo(${contaId}) AS s`.execute(trx)).rows[0]!.s;
    const movimentos = (
      await sql<{ tipo: TipoDeMovimentoDePontos; presente: keyof typeof NOME_DO_PRESENTE_NO_EXTRATO | null; pontos: number; em: Date; pedido_id: number | null }>`
        SELECT m.tipo, m.presente, m.pontos, m.em, o.pedido_id
        FROM clube_ponto_movimento m LEFT JOIN loja_pedido o ON o.id = m.loja_pedido_id
        WHERE m.conta_id = ${contaId} ORDER BY m.id DESC LIMIT ${MOVIMENTOS_NA_FICHA + 1}`.execute(trx)
    ).rows;

    const carrinhos = (
      await sql<{ id: number; comecou_em: Date; mudou_em: Date; apaga_em: Date; chegou: boolean; itens: ItemNaFicha[] }>`
        SELECT k.id::int AS id, k.comecou_em, k.mudou_em, k.mudou_em + make_interval(months => ${PRAZO_DOS_CARRINHOS_MESES}) AS apaga_em,
          EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = k.chave AND o.conta_id = k.conta_id) AS chegou,
          coalesce((SELECT jsonb_agg(jsonb_build_object('nome', coalesce(p.nome, 'Produto que não existe mais'), 'quantidade', (e ->> 'quantidade')::int) ORDER BY n)
                    FROM jsonb_array_elements(k.itens) WITH ORDINALITY AS x(e, n) LEFT JOIN produto p ON p.id = (e ->> 'produtoId')::int), '[]'::jsonb) AS itens
        FROM clube_carrinho k
        WHERE k.conta_id = ${contaId} AND ${CARRINHO_SEM_COMPRA}
        ORDER BY k.mudou_em DESC, k.id DESC`.execute(trx)
    ).rows;

    // H109 (revisão do PR 408, M4): as comandas identificadas com esta conta, por quem digitou o código.
    const comandas = (
      await sql<{ por_quem: string; total: number; hoje: number; ultima: Date }>`
        SELECT u.nome AS por_quem, count(*)::int AS total,
          count(*) FILTER (WHERE c.em >= date_trunc('day', clock_timestamp() AT TIME ZONE coalesce(un.fuso_horario, 'America/Sao_Paulo'))
                                       AT TIME ZONE coalesce(un.fuso_horario, 'America/Sao_Paulo'))::int AS hoje,
          max(c.em) AS ultima
        FROM pedido_clube c JOIN usuario u ON u.id = c.por JOIN pedido p ON p.id = c.pedido_id JOIN unidade un ON un.id = p.unidade_id
        WHERE c.conta_id = ${contaId}
        GROUP BY u.id, u.nome ORDER BY max(c.em) DESC`.execute(trx)
    ).rows;
    const iso = (d: Date) => new Date(d).toISOString();
    const linhasDeCompra = compras.slice(0, COMPRAS_NA_FICHA).map(
      (c): CompraNaFicha => ({
        pedidoId: c.pedido_id,
        em: iso(c.criado_em),
        receber: c.receber,
        totalCentavos: c.total,
        descontoCentavos: c.desconto,
        desconto: c.desconto_tipo ? (NOME_DO_DESCONTO[c.desconto_tipo] ?? c.desconto_tipo) : null,
        pontosUsados: c.usados,
        pontosGanhos: c.ganhos,
        situacao: c.cancelado ? "Cancelado" : c.estado === null ? "Na fatura do convênio" : c.estado === "pago" ? "Pago" : c.estado === "estorno_pendente" ? "Pagamento a devolver" : "Devolvido",
        itens: c.itens,
      }),
    );
    const linhasDeMovimento = movimentos
      .slice(0, MOVIMENTOS_NA_FICHA)
      .map((m): MovimentoNaFicha => ({ em: iso(m.em), texto: textoDoMovimento(m.tipo, m.presente), pontos: m.pontos, pedidoId: m.pedido_id }));
    const linhasDeCarrinho = carrinhos.map(
      (k): CarrinhoNaFicha => ({ id: k.id, comecouEm: iso(k.comecou_em), mudouEm: iso(k.mudou_em), apagaEm: iso(k.apaga_em), chegouAoPagar: k.chegou, itens: k.itens }),
    );
    const e = conta.endereco;
    const endereco = e && e.rua ? [e.rua, e.numero, e.complemento, conta.bairro].filter((p) => typeof p === "string" && p.trim()).join(", ") : null;
    return {
      contaId,
      nome: conta.nome,
      email: conta.email,
      telefone: conta.telefone,
      endereco,
      situacao: ultimo.saiu ? "saiu" : "no_clube",
      motivoDaSaida: ultimo.saiu ? ultimo.motivo : null,
      periodos,
      compras: linhasDeCompra,
      comprasCortadas: compras.length > COMPRAS_NA_FICHA,
      saldoDePontos: saldo,
      movimentos: linhasDeMovimento,
      movimentosCortados: movimentos.length > MOVIMENTOS_NA_FICHA,
      carrinhos: linhasDeCarrinho,
      comandas: comandas.map((c) => ({ porQuem: c.por_quem, total: c.total, hoje: c.hoje, ultima: iso(c.ultima) })),
    };
  });
}

/** O worker, de hora em hora: apaga de vez os carrinhos sem mudança há mais de 6 meses (H28). O prazo é do banco. */
export async function vencerCarrinhosDoClube(db: Banco): Promise<number> {
  return (await sql<{ n: number }>`SELECT clube_carrinhos_vencer() AS n`.execute(db)).rows[0]!.n;
}
