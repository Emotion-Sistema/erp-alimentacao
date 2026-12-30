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
import { reais } from "./caixa-comum";
import { NOME_DO_MOVIMENTO, type TipoDeMovimentoDePontos } from "./clube-pontos-comum";
import { NOME_DO_PRESENTE_NO_EXTRATO } from "./clube-premios-comum";
import {
  PRAZO_DOS_CARRINHOS_MESES,
  type CarrinhoNaFicha,
  type ComandaDoClube,
  type ComandasDoClube,
  type CompraNaFicha,
  type FichaDoMembro,
  type ItemNaFicha,
  type MembroNaLista,
  type MotivoDaSaida,
  type MovimentoNaFicha,
} from "./clube-membros-comum";
import { ErroDeRegra } from "./erros";
import { nomesDasMesas, rotuloDoPedido } from "./producao-telas";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./clube-membros-comum";

/** Quantos membros a lista traz (os mais recentes primeiro). Bem acima do esperado; a tela avisa se cortar. */
export const MEMBROS_NA_LISTA = 5000;
/** Quantas compras e quantos movimentos de pontos a ficha traz (os mais recentes). */
export const COMPRAS_NA_FICHA = 200;
export const MOVIMENTOS_NA_FICHA = 200;
/** Quantas comandas a visão "Comandas do Clube" traz por dia, e a ficha por membro (as mais recentes). */
export const COMANDAS_NA_LISTA = 1000;
export const COMANDAS_NA_FICHA = 200;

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
const CARRINHO_SEM_COMPRA = sql`NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = loja_chave_resumo(k.chave) AND o.conta_id = k.conta_id AND ${COMPRA_CONFIRMADA})`;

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
        na_entrega: boolean;
        pago_na_entrega: boolean;
        cancelado: boolean;
        itens: ItemNaFicha[];
      }>`
        SELECT o.id, o.pedido_id, o.criado_em, o.receber, o.total_centavos AS total, o.desconto_centavos AS desconto, o.desconto_tipo,
          o.resgate_pontos AS usados,
          -- Os pontos que o pedido de fato deu, como no extrato e na cópia dos dados (cliente-copia.ts): o ganho dele menos o
          -- estorno desse ganho. O pedido cancelado depois do ganho mostra 0 se nada tinha vencido; com parte vencida, mostra o
          -- que venceu (o estorno tira só o que ainda não tinha vencido, H40).
          (SELECT coalesce(sum(m.pontos), 0)::int FROM clube_ponto_movimento g JOIN clube_ponto_movimento m ON m.id = g.id OR (m.lote_id = g.id AND m.tipo = 'estorno')
             WHERE g.loja_pedido_id = o.id AND g.tipo = 'ganho') AS ganhos,
          (SELECT lp.estado FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id ORDER BY lp.id DESC LIMIT 1) AS estado,
          -- Pagar na entrega (decisão 0073, parte 5): sem cobrança online; pago quando o caixa marca Pago (migração 0190).
          EXISTS (SELECT 1 FROM loja_pedido_na_entrega n WHERE n.loja_pedido_id = o.id) AS na_entrega,
          loja_na_entrega_pago_do_caixa(o.id) IS NOT NULL AS pago_na_entrega,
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
          EXISTS (SELECT 1 FROM loja_pedido o WHERE o.chave = loja_chave_resumo(k.chave) AND o.conta_id = k.conta_id) AS chegou,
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
    const registro = await linhasDeComandas(trx, sql`c.conta_id = ${contaId}`, COMANDAS_NA_FICHA + 1);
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
        situacao: c.cancelado
          ? "Cancelado"
          : c.na_entrega
            ? c.pago_na_entrega
              ? "Pago na entrega"
              : "A pagar na entrega"
            : c.estado === null
              ? "Na fatura do convênio"
              : c.estado === "pago"
                ? "Pago"
                : c.estado === "estorno_pendente"
                  ? "Pagamento a devolver"
                  : "Devolvido",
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
      registroDeComandas: registro.slice(0, COMANDAS_NA_FICHA),
      registroCortado: registro.length > COMANDAS_NA_FICHA,
    };
  });
}

// ---------------------------------------------------------------- as comandas do Clube (ajuste 5c)

type LinhaDaComanda = {
  id: number;
  pedido_id: number;
  conta_id: number;
  membro: string | null;
  unidade_id: number;
  tipo: "mesa" | "balcao" | "retirada";
  mesa: string | null;
  nome_do_pedido: string | null;
  em: Date;
  por_quem: string | null;
  por: number | null;
  celular: string | null;
  desconto_clube: number;
  ganha_pontos: boolean;
  origem: "atendente" | "app" | "mesa";
  tirada_em: Date | null;
  tirada_por: string | null;
  desconto_tipo: string | null;
  porcento: number | null;
  valor: number | null;
  funcionario: string | null;
  empresa: string | null;
  premios: number;
  trocados: number;
  evento: "quitada" | "reaberta" | null;
  total: number | null;
  ganho: number;
  teve_ganho: boolean;
  cancelada: boolean;
  na_conta_de: string | null;
  conta_de_funcionario: boolean;
};

/** O desconto que valeu na conta (o último que o caixa lançou; "nenhum" tira), em texto. */
function textoDoDesconto(l: Pick<LinhaDaComanda, "desconto_tipo" | "porcento" | "valor" | "funcionario" | "empresa">): string | null {
  switch (l.desconto_tipo) {
    case "funcionario":
      return `Funcionário (${l.funcionario ?? "?"}), ${l.porcento}%`;
    case "porcento":
      return `${l.porcento}% na conta`;
    case "valor":
      return `${reais(l.valor ?? 0)} na conta`;
    case "cortesia":
      return "Cortesia de itens";
    case "convenio":
      return `Convênio${l.empresa ? ` (${l.empresa})` : ""}`;
    default:
      return null;
  }
}

/**
 * As comandas em que um membro foi identificado (o registro dos sócios; H109 com teto 2, H153): uma linha por código
 * digitado, com a hora do banco, quem digitou, se foi tirado, o desconto que valeu, o valor pago e os pontos. Desde a parte 5e,
 * também uma linha por celular da mesa ligado ao Clube (as comandas que ganham pontos pelo app): o nome do celular, o
 * desconto do Clube nos itens dele, a troca de prêmios dele e os pontos dele. Só leitura das tabelas que a gestão já lê;
 * nada do cadastro do Clube (CPF, alergias).
 */
async function linhasDeComandas(db: Banco, filtro: ReturnType<typeof sql>, limite: number): Promise<ComandaDoClube[]> {
  const r = await sql<LinhaDaComanda>`
    SELECT c.id, c.pedido_id, c.conta_id,
      CASE WHEN EXISTS (SELECT 1 FROM cliente_conta_fim cf WHERE cf.conta_id = c.conta_id) THEN NULL ELSE d.nome END AS membro,
      p.unidade_id, p.tipo, p.mesa, p.nome AS nome_do_pedido, c.em, u.nome AS por_quem, c.por, c.celular, c.ganha_pontos, c.origem,
      c.tirada_em, uf.nome AS tirada_por,
      CASE WHEN c.origem = 'mesa' THEN coalesce((SELECT sum(x.desconto_centavos)::int FROM clube_mesa_descontos_por_conta(p.id) x WHERE x.conta_id = c.conta_id), 0)
           ELSE 0 END AS desconto_clube,
      dd.tipo AS desconto_tipo, dd.porcento, dd.valor_centavos AS valor, ufu.nome AS funcionario, cv.empresa,
      CASE WHEN c.origem = 'mesa' THEN clube_premios_do_dono(p.id, c.conta_id) ELSE clube_premios_da_comanda(p.id) END AS premios,
      -- B8 da revisão do PR 419: o código e o celular da mesma conta na mesma comanda: a troca e os pontos ficam só na linha
      -- do celular (de quem eles são), sem repetir na do código.
      CASE WHEN c.duplicada THEN 0 ELSE
      coalesce((SELECT -sum(m.pontos)::int FROM clube_ponto_movimento m JOIN clube_resgate_item ri ON ri.pedido_item_id = m.pedido_item_id
                WHERE ri.pedido_id = p.id AND m.conta_id = c.conta_id AND m.tipo IN ('resgate', 'resgate_desfeito')), 0) END AS trocados,
      ev.tipo AS evento, ev.total_centavos AS total,
      CASE WHEN c.duplicada THEN 0 ELSE
      coalesce((SELECT sum(m.pontos)::int FROM clube_ponto_movimento m JOIN pedido_conta_evento e ON e.id = m.conta_evento_id
                WHERE e.pedido_id = p.id AND m.conta_id = c.conta_id AND m.tipo IN ('ganho', 'estorno')), 0) END AS ganho,
      NOT c.duplicada AND EXISTS (SELECT 1 FROM clube_ponto_movimento m JOIN pedido_conta_evento e ON e.id = m.conta_evento_id
              WHERE e.pedido_id = p.id AND m.conta_id = c.conta_id AND m.tipo = 'ganho') AS teve_ganho,
      EXISTS (SELECT 1 FROM cliente_funcionario cf WHERE cf.conta_id = c.conta_id) AS conta_de_funcionario,
      EXISTS (SELECT 1 FROM pedido_fim pf WHERE pf.pedido_id = p.id AND pf.situacao = 'cancelado') AS cancelada,
      (SELECT string_agg(DISTINCT uu.nome, ', ') FROM pedido_pagamento g JOIN usuario uu ON uu.id = g.funcionario_id
       WHERE g.pedido_id = p.id AND g.forma = 'conta_funcionario' AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno s WHERE s.pagamento_id = g.id)) AS na_conta_de
    FROM (
      -- O código digitado na comanda (o atendente) e o pedido pelo app identificado na comanda.
      SELECT x.id, x.pedido_id, x.conta_id, x.em, x.por, x.ganha_pontos, x.origem, fim.em AS tirada_em, fim.por AS tirada_por_id, NULL::text AS celular,
        EXISTS (SELECT 1 FROM mesa_sessao_clube y WHERE y.pedido_id = x.pedido_id AND y.conta_id = x.conta_id) AS duplicada
      FROM pedido_clube x LEFT JOIN pedido_clube_fim fim ON fim.pedido_clube_id = x.id
      UNION ALL
      -- O celular da mesa ligado ao Clube (parte 5e): "tirado" quando o atendente tirou o celular da mesa sem nada dele ter ido
      -- para a cozinha (o engano não gasta a vez, H174). Se ganha pontos: a marca do primeiro envio (B3); antes dele, "a definir".
      SELECT l.id, l.pedido_id, l.conta_id, l.em, NULL::integer, coalesce(mp.ganha_pontos, true), 'mesa', rem.em, rem.por, coalesce(ms.nome, 'Cliente ' || ms.numero),
        false
      FROM mesa_sessao_clube l JOIN mesa_sessao ms ON ms.id = l.sessao_id
      LEFT JOIN mesa_sessao_clube_pontos mp ON mp.link_id = l.id
      LEFT JOIN LATERAL (SELECT e.em, e.por FROM mesa_sessao_evento e WHERE e.sessao_id = l.sessao_id AND e.tipo = 'removida'
                           AND NOT EXISTS (SELECT 1 FROM pedido_item_clube k WHERE k.link_id = l.id) ORDER BY e.id LIMIT 1) rem ON true
    ) c
    JOIN pedido p ON p.id = c.pedido_id
    LEFT JOIN usuario u ON u.id = c.por
    LEFT JOIN cliente_dados d ON d.conta_id = c.conta_id
    LEFT JOIN usuario uf ON uf.id = c.tirada_por_id
    LEFT JOIN LATERAL (SELECT x.tipo, x.porcento, x.valor_centavos, x.funcionario_id, x.convenio_versao_id FROM pedido_desconto x
                       WHERE x.pedido_id = p.id ORDER BY x.id DESC LIMIT 1) dd ON true
    LEFT JOIN usuario ufu ON ufu.id = dd.funcionario_id
    LEFT JOIN convenio_versao cv ON cv.id = dd.convenio_versao_id
    LEFT JOIN LATERAL (SELECT e.tipo, e.total_centavos FROM pedido_conta_evento e WHERE e.pedido_id = p.id ORDER BY e.id DESC LIMIT 1) ev ON true
    WHERE ${filtro}
    ORDER BY c.em DESC, c.origem = 'mesa', c.id DESC
    LIMIT ${limite}`.execute(db);
  const mesas = new Map<number, Map<string, string>>();
  for (const u of new Set(r.rows.map((l) => l.unidade_id))) mesas.set(u, await nomesDasMesas(db, u));
  const iso = (d: Date) => new Date(d).toISOString();
  return r.rows.map((l): ComandaDoClube => {
    const paga = l.evento === "quitada";
    // O pedido com o atendente não dá pontos (decisão de 25/12/2026); as comandas de antes que já ganharam ficam como estão.
    const situacaoDosPontos = l.tirada_em
      ? "tirado"
      : l.origem === "atendente" && !l.teve_ganho
        ? "pelo_atendente"
        : !l.ganha_pontos
          ? "limite_do_dia"
          : paga
            ? "recebidos"
            : l.cancelada
              ? "cancelada"
              : "a_definir";
    return {
      id: l.id,
      chave: l.origem === "mesa" ? `mesa-${l.id}` : String(l.id),
      pedidoId: l.pedido_id,
      contaId: l.conta_id,
      membro: l.membro,
      onde: rotuloDoPedido({ tipo_pedido: l.tipo, mesa: l.mesa, nome: l.nome_do_pedido, pedido_id: l.pedido_id }, mesas.get(l.unidade_id)!),
      identificadaEm: iso(l.em),
      porQuem: l.origem === "mesa" ? PELO_CELULAR_DA_MESA : (l.por_quem ?? "?"),
      porUsuarioId: l.por,
      celular: l.celular,
      tiradaEm: l.tirada_em ? iso(l.tirada_em) : null,
      tiradaPor: l.tirada_por,
      ganhaPontos: l.ganha_pontos,
      origem: l.origem,
      contaDeFuncionario: l.conta_de_funcionario,
      descontoDoClubeCentavos: l.desconto_clube,
      desconto: textoDoDesconto(l),
      descontoDeFuncionario: l.desconto_tipo === "funcionario",
      premios: l.premios,
      pontosTrocados: l.trocados,
      valorPagoCentavos: paga ? l.total : null,
      naContaDe: l.na_conta_de,
      situacaoDosPontos,
      pontos: situacaoDosPontos === "recebidos" ? l.ganho : 0,
    };
  });
}

/** Quem "digitou" no celular da mesa: ninguém da equipe, o próprio membro pelo app (parte 5e). */
export const PELO_CELULAR_DA_MESA = "Pelo app no celular (QR Code da mesa)";

const MAIOR_ID = 2_147_483_647;
const esquemaDasComandas = z
  .object(
    {
      /** O dia (no relógio da loja), AAAA-MM-DD; sem ele, hoje. */
      dia: z
        .string({ error: "Dia inválido." })
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Dia inválido.")
        .refine((v) => !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v, "Dia inválido.")
        .optional(),
      /** Só as comandas identificadas por esta pessoa da equipe. */
      porUsuarioId: z.number({ error: "Pessoa inválida." }).int("Pessoa inválida.").positive("Pessoa inválida.").max(MAIOR_ID, "Pessoa inválida.").optional(),
    },
    { error: "Dados inválidos." },
  )
  .strict();

/**
 * "Comandas do Clube" (a aba dos sócios; ajuste 5c, H153): as comandas de um dia em que um membro foi identificado, com o
 * filtro por quem da equipe digitou o código. Cada abertura vai para a auditoria ANTES de ler (quem, quando, o dia e o
 * filtro; nenhum dado de cliente).
 */
export async function comandasDoClube(db: Banco, ator: Ator | null, dados: unknown): Promise<ComandasDoClube> {
  const quem = await exigir(db, ator, "clube.ver_membros", { tipo: "clube_comandas" });
  const d = validar(esquemaDasComandas, dados ?? {});
  // Sem dia, hoje no relógio da unidade de quem consulta (revisão do PR 416); sem unidade, o de São Paulo.
  const dia =
    d.dia ??
    (
      await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE coalesce((SELECT u.fuso_horario FROM unidade u WHERE u.id = ${quem.unidadeId ?? null}::int), 'America/Sao_Paulo'), 'YYYY-MM-DD') AS d`.execute(db)
    ).rows[0]!.d;
  await auditar(db, {
    usuarioId: quem.usuarioId,
    acao: "clube.ver_membros",
    resultado: "permitido",
    alvoTipo: "clube_comandas",
    detalhes: { operacao: "abrir_comandas", dia, ...(d.porUsuarioId ? { porUsuarioId: d.porUsuarioId } : {}) },
    ip: quem.ip,
  });
  return db.transaction().execute(async (trx) => {
    await sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`.execute(trx);
    // O dia no fuso da unidade de cada comanda; a faixa larga em volta usa o índice da hora.
    const doDia = sql`c.em >= ${dia}::date - 1 AND c.em < ${dia}::date + 2
      AND (c.em AT TIME ZONE (SELECT coalesce(un.fuso_horario, 'America/Sao_Paulo') FROM unidade un WHERE un.id = p.unidade_id))::date = ${dia}::date`;
    const filtro = d.porUsuarioId ? sql`${doDia} AND c.por = ${d.porUsuarioId}` : doDia;
    const linhas = await linhasDeComandas(trx, filtro, COMANDAS_NA_LISTA + 1);
    const pessoas = (
      await sql<{ usuario_id: number; nome: string }>`
        SELECT u.id AS usuario_id, u.nome FROM usuario u WHERE u.id IN (SELECT DISTINCT c.por FROM pedido_clube c) ORDER BY u.nome, u.id`.execute(trx)
    ).rows.map((x) => ({ usuarioId: x.usuario_id, nome: x.nome }));
    return { dia, comandas: linhas.slice(0, COMANDAS_NA_LISTA), cortada: linhas.length > COMANDAS_NA_LISTA, pessoas };
  });
}

/** O worker, de hora em hora: apaga de vez os carrinhos sem mudança há mais de 6 meses (H28). O prazo é do banco. */
export async function vencerCarrinhosDoClube(db: Banco): Promise<number> {
  return (await sql<{ n: number }>`SELECT clube_carrinhos_vencer() AS n`.execute(db)).rows[0]!.n;
}
