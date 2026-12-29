/**
 * O que o aparelho do atendente lê dos pedidos (E13 parte 1; decisão 0034): a comanda de um pedido,
 * a lista de pedidos abertos e as mesas ocupadas. E a taxa de serviço da unidade.
 *
 * Quem vê: quem lança pedido (pedidos.lancar) vê qualquer comanda ABERTA da sua unidade (qualquer
 * atendente atende qualquer mesa); quem vê todos (pedidos.ver_todos: supervisor, caixa) vê também as
 * fechadas. A lista "Pedidos" do atendente traz só os dele (pedidos.ver_proprios). Nunca custo,
 * ficha nem estoque: só o que a comanda mostra.
 */
import { estimativasDoPedido, type Estimativa } from "./estimativa";
import { situacoesDoPedido } from "./producao-telas";
import { entregasDoPedido, modoDaRodada } from "./retiradas";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { contasDaComanda } from "./cardapio-comum";
import { impedimentosDeVenda, primeiroImpedimento } from "./disponibilidade";
import { ErroDeRegra } from "./erros";
import { aplicarNumeros, nomeDaMesa } from "./mesas";
import { numerosGravados } from "./mesas-numeros";
import { rotuloDoCliente, textoDaSenha, type ClienteNaMesa, type ComandaDaGestao, type ComandaDoPedido, type ItemDaComanda, type MesaOcupada, type MotivoDoChamado, type PedidoAbertoDaLista, type PrevisaoNaTela, type RodadaDaComanda } from "./pedidos-comum";
import { SENHA_DO_PEDIDO, senhaDoPedido } from "./pedido-origem";
import { servicoPorcentoDaUnidade } from "./pedidos";
import { pode, type Acao } from "./permissoes";
import { calcularPrecosDosItens, type PrecoCalculado } from "./preco-do-item";
import { exigir, type Ator } from "./sessao";

/** Exige a primeira ação da lista que o cargo tem (sem nenhuma, recusa e registra pela primeira). */
export async function exigirUma(db: Banco, ator: Ator | null, acoes: Acao[], alvo: { tipo: string; id?: number }): Promise<Ator & { unidadeId: number }> {
  const acao = acoes.find((a) => pode(ator?.cargoAtivo, a)) ?? acoes[0]!;
  const quem = await exigir(db, ator, acao, alvo);
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

async function mesasPorCodigo(db: Banco, unidadeId: number) {
  const mesas = aplicarNumeros(await numerosGravados(db, unidadeId));
  return new Map(mesas.map((m) => [m.codigo, { codigo: m.codigo, numero: m.numero, nome: nomeDaMesa(m) }]));
}

/** Tamanho, partes do combo e adicionais em texto, na ordem em que a cozinha lê. */
export function detalheDoPreco(p: Pick<PrecoCalculado, "tamanho" | "adicionais" | "combo">): string[] {
  return [
    ...(p.tamanho ? [p.tamanho.nome] : []),
    ...p.combo.map((c) => `${c.parte}: ${c.produto}${c.tamanho ? ` (${c.tamanho})` : ""}`),
    ...p.adicionais.map((a) => `+ ${a.quantidade > 1 ? `${a.quantidade}x ` : ""}${a.nome}`),
  ];
}

type LinhaDoItem = {
  id: number;
  rodada_id: number;
  produto_id: number;
  nome: string;
  quantidade: number;
  escolha: ItemDaComanda["escolha"];
  observacao: string | null;
  cliente: string | null;
  origem: "atendente" | "cliente";
  lancado_por: string | null;
  sessao_id: number | null;
  unitario_centavos: number | null;
  total_centavos: number | null;
  preco: PrecoCalculado | null;
  cancelados: number;
};

/** A comanda inteira de um pedido: rodadas enviadas e a aberta, com a conta. */
export async function verPedido(db: Banco, ator: Ator | null, pedidoId: unknown): Promise<ComandaDaGestao> {
  const quem = await exigirUma(db, ator, ["pedidos.lancar", "pedidos.ver_todos"], { tipo: "pedido" });
  const comanda = await montarComanda(db, quem, pedidoId);
  // A senha do dia só depois de conferir quem pede e o pedido (montarComanda); a página da mesa não a recebe.
  return { ...comanda, senha: (await senhaDoPedido(db, comanda.id))?.texto ?? null };
}

/**
 * A comanda montada. Com `quem`, confere unidade e pedido fechado; sem (página da mesa, RC-20),
 * quem chama já conferiu o código da mesa e a sessão do celular.
 */
export async function montarComanda(db: Banco, quem: (Ator & { unidadeId: number | null }) | null, pedidoId: unknown, opcoes: { semAberta?: boolean } = {}): Promise<ComandaDoPedido> {
  const pid = z.number().int().positive().max(2_147_483_647).safeParse(pedidoId);
  if (!pid.success) throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");
  const p = (
    await sql<{ id: number; unidade_id: number; tipo: ComandaDoPedido["tipo"]; mesa: string | null; nome: string | null; canal: "loja" | "delivery"; aberto_em: Date; aberto_por: string; fechado: boolean; servico_porcento: number }>`
      SELECT p.id, p.unidade_id, p.tipo, p.mesa, p.nome, p.canal, p.aberto_em, u.nome AS aberto_por, p.servico_porcento,
             EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AS fechado
      FROM pedido p JOIN usuario u ON u.id = p.aberto_por WHERE p.id = ${pid.data}`.execute(db)
  ).rows[0];
  // Outra unidade, ou pedido fechado para quem só lança: responde igual a "não existe".
  if (!p || (quem && (p.unidade_id !== quem.unidadeId || (p.fechado && !pode(quem.cargoAtivo, "pedidos.ver_todos")))))
    throw new ErroDeRegra("nao_encontrado", "Pedido não encontrado.");

  const rodadas = (
    await sql<{ id: number; numero: number; estado: RodadaDaComanda["estado"]; enviada_em: Date | null; enviada_por: string | null }>`
      SELECT r.id, r.numero, r.estado, r.enviada_em, u.nome AS enviada_por FROM pedido_rodada r LEFT JOIN usuario u ON u.id = r.enviada_por
      WHERE r.pedido_id = ${p.id} ORDER BY (r.estado <> 'enviada'), r.numero`.execute(db)
  ).rows;
  const itens = (
    await sql<LinhaDoItem>`
      SELECT i.id, i.rodada_id, i.produto_id, pr.nome, i.quantidade, i.escolha, i.observacao, i.cliente, i.origem, u.nome AS lancado_por, i.sessao_id,
             i.unitario_centavos, i.total_centavos, i.preco,
             coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)::int AS cancelados
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id LEFT JOIN usuario u ON u.id = i.lancado_por
      WHERE r.pedido_id = ${p.id} AND i.removido_em IS NULL ORDER BY i.id`.execute(db)
  ).rows;

  const linhasDaConta: { precoCentavos: number; quantidade: number }[] = [];
  const saida: RodadaDaComanda[] = [];
  const naProducao = rodadas.some((r) => r.estado === "enviada") ? await situacoesDoPedido(db, p.unidade_id, p.id) : new Map();
  const entregas = rodadas.some((r) => r.estado === "enviada") ? await entregasDoPedido(db, p.id) : new Map();
  // Estimativa de preço do que ainda não foi (o preço que vale é o do envio) e o que impediria o envio agora: tudo lido de
  // uma vez, e cada item com a sua resposta (o item recusado não derruba os outros).
  const enviadas = new Set(rodadas.filter((r) => r.estado === "enviada").map((r) => r.id));
  const abertos = itens.filter((i) => !enviadas.has(i.rodada_id));
  const calculados = await calcularPrecosDosItens(db, p.canal, abertos.map((i) => ({ produtoId: i.produto_id, escolha: i.escolha })));
  const precos = new Map(abertos.map((i, k) => [i.id, calculados[k]!]));
  const produtosDo = (produtoId: number, preco: PrecoCalculado) => [produtoId, ...preco.combo.map((c) => c.produtoId)];
  const aConferir = abertos.flatMap((i) => {
    const preco = precos.get(i.id)!;
    return preco instanceof ErroDeRegra ? [] : produtosDo(i.produto_id, preco);
  });
  const impedimentos = await impedimentosDeVenda(db, p.unidade_id, p.canal, aConferir);
  const areaDoProduto = await areasDosProdutos(db, [...itens.map((i) => i.produto_id), ...aConferir]);
  // Previsão de tempo (E16): de cada rodada na produção e de enviar a aberta agora.
  const estimativas = p.fechado ? null : await estimativasDoPedido(db, p.unidade_id, p.id, { ...opcoes, precos });
  for (const r of rodadas) {
    const lista: ItemDaComanda[] = [];
    for (const i of itens.filter((x) => x.rodada_id === r.id)) {
      let unitario = i.unitario_centavos;
      let detalhe = i.preco ? detalheDoPreco(i.preco) : [];
      let problema: string | null = null;
      const areas = new Set<"cozinha" | "cafeteria">();
      const area = areaDoProduto.get(i.produto_id);
      if (area) areas.add(area);
      const preco = precos.get(i.id);
      if (preco instanceof ErroDeRegra) {
        unitario = null;
        problema = preco.message;
      } else if (preco) {
        const produtos = produtosDo(i.produto_id, preco);
        unitario = preco.unitarioCentavos;
        detalhe = detalheDoPreco(preco);
        problema = primeiroImpedimento(impedimentos, produtos);
        for (const id of produtos) if (areaDoProduto.has(id)) areas.add(areaDoProduto.get(id)!);
      }
      const vale = i.quantidade - i.cancelados;
      if (unitario !== null && vale > 0) linhasDaConta.push({ precoCentavos: unitario, quantidade: vale });
      lista.push({
        id: i.id,
        produtoId: i.produto_id,
        nome: i.nome,
        quantidade: i.quantidade,
        cancelados: i.cancelados,
        escolha: i.escolha,
        detalhe,
        observacao: i.observacao,
        cliente: i.cliente,
        origem: i.origem,
        lancadoPor: i.lancado_por ?? i.cliente ?? "Cliente",
        sessaoId: i.sessao_id,
        unitarioCentavos: unitario,
        totalCentavos: r.estado === "enviada" ? i.total_centavos : unitario === null ? null : unitario * i.quantidade,
        problema,
        producao: r.estado === "enviada" ? (naProducao.get(i.id) ?? null) : null,
        areas: [...areas].sort(),
      });
    }
    const entrega = entregas.get(r.id);
    saida.push({
      id: r.id,
      numero: r.numero,
      estado: r.estado,
      enviadaEm: r.enviada_em?.toISOString() ?? null,
      enviadaPor: r.enviada_por,
      itens: lista,
      receber: entrega?.modo ?? (r.estado === "enviada" ? "junto" : await modoDaRodada(db, r.id)),
      entregue: entrega?.entregue ?? false,
      entregueEm: entrega?.entregueEm ?? null,
      entreguePor: entrega?.entreguePor ?? null,
      previsao: r.estado === "enviada" && estimativas?.rodadas[r.id] && !entrega?.entregue ? previsaoNaTela(estimativas.rodadas[r.id]!, estimativas.prometido[r.id] ?? null, estimativas.pioraS) : null,
    });
  }
  const mesas = p.mesa ? await mesasPorCodigo(db, p.unidade_id) : null;
  return {
    id: p.id,
    tipo: p.tipo,
    mesa: p.mesa ? (mesas!.get(p.mesa) ?? { codigo: p.mesa, numero: 0, nome: "Mesa" }) : null,
    nome: p.nome,
    abertoEm: p.aberto_em.toISOString(),
    abertoPor: p.aberto_por,
    fechado: p.fechado,
    servicoPorcento: p.servico_porcento,
    rodadas: saida,
    contas: contasDaComanda(linhasDaConta, p.servico_porcento),
    clientes: await clientesDaComanda(db, p.id),
    seEnviarAgora: estimativas?.seEnviarAgora ? previsaoNaTela(estimativas.seEnviarAgora, null, estimativas.pioraS) : null,
  };
}

/** Só o que a tela mostra (sem a conta interna por tipo). */
export function previsaoNaTela(e: Estimativa, prometido: { previstoPara: string; prontaEm: string } | null, pioraS: number): PrevisaoNaTela {
  const pronta = Date.parse(e.calculadaEm) + e.prontoS * 1000;
  return {
    texto: e.texto,
    previstoPara: e.previstoPara,
    pedidosAFrente: e.pedidosAFrente,
    pronta: e.pronta,
    areas: e.areas.map((a) => ({ area: a.area, texto: a.texto, previstoPara: a.previstoPara, pronta: a.pronta })),
    prometidoPara: prometido?.previstoPara ?? null,
    piorou: !!prometido && !e.pronta && pronta - Date.parse(prometido.prontaEm) >= pioraS * 1000,
  };
}

/** O pedido aberto de uma mesa (pelo código do mapa), ou nulo se a mesa está livre. */
export async function pedidoDaMesa(db: Banco, ator: Ator | null, codigo: unknown): Promise<{ pedidoId: number | null }> {
  const quem = await exigirUma(db, ator, ["pedidos.lancar", "pedidos.ver_todos"], { tipo: "mesa" });
  if (typeof codigo !== "string" || !/^[a-z0-9_]{1,20}$/.test(codigo)) throw new ErroDeRegra("dados_invalidos", "Mesa inválida.");
  const r = await sql<{ id: number }>`
    SELECT p.id FROM pedido p WHERE p.unidade_id = ${quem.unidadeId} AND p.mesa = ${codigo}
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) ORDER BY p.id LIMIT 1`.execute(db);
  return { pedidoId: r.rows[0]?.id ?? null };
}

type LinhaAberta = { id: number; tipo: PedidoAbertoDaLista["tipo"]; mesa: string | null; nome: string | null; aberto_em: Date; aberto_por: string; enviados: number; esperando: number; enviado_centavos: number; senha: number | null };

/**
 * Contagens de um conjunto de pedidos abertos da unidade (enviados, esperando, total enviado).
 * Os abertos vêm da lista curta que o banco mantém (pedido_aberto, migração 0149), sem percorrer o histórico; quem diz se o
 * pedido terminou continua sendo o pedido_fim.
 * Primeiro os abertos (poucos), depois o filtro de quem pede: numa consulta só, o "abriu ou lançou item" fazia o banco
 * juntar os itens de todos os pedidos já feitos. O limite de 300 fica DEPOIS do filtro: antes dele, com mais de 300
 * abertos, a pessoa perdia os seus (o teste pedidos-abertos-limite fotografa).
 */
async function abertosDaUnidade(db: Banco, unidadeId: number, filtro: ReturnType<typeof sql>) {
  return (
    await sql<LinhaAberta>`
      WITH abertos AS MATERIALIZED (
        SELECT a.id, a.tipo, a.mesa, a.nome, a.aberto_em, a.aberto_por FROM pedido_aberto l JOIN pedido a ON a.id = l.pedido_id
        WHERE a.unidade_id = ${unidadeId} AND a.canal = 'loja' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = a.id)
      )
      SELECT p.id, p.tipo, p.mesa, p.nome, p.aberto_em, u.nome AS aberto_por,
        coalesce((SELECT sum(i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))
                  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
                  WHERE r.pedido_id = p.id AND r.estado = 'enviada' AND i.removido_em IS NULL), 0)::int AS enviados,
        coalesce((SELECT sum(i.quantidade) FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
                  WHERE r.pedido_id = p.id AND r.estado <> 'enviada' AND i.removido_em IS NULL), 0)::int AS esperando,
        coalesce((SELECT sum(i.unitario_centavos * (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0)))
                  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
                  WHERE r.pedido_id = p.id AND r.estado = 'enviada' AND i.removido_em IS NULL), 0)::int AS enviado_centavos,
        -- A senha do dia na mesma consulta da lista (plano da senha para todos, PR 2), pela chave do pedido_senha: nada de pedir à parte por pedido.
        ${SENHA_DO_PEDIDO} AS senha
      FROM abertos p JOIN usuario u ON u.id = p.aberto_por
      WHERE ${filtro}
        -- O pedido do totem esperando o Pix não é da equipe (revisão do PR T2a, L1): só aparece depois de pago (na cozinha).
        AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id AND o.ponto_de_venda = 'totem'
                          AND NOT EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.estado = 'enviada'))
      ORDER BY p.aberto_em, p.id LIMIT 300`.execute(db)
  ).rows;
}

/**
 * Pedidos abertos da loja. Quem vê todos (supervisor, caixa) recebe todos; quem lança recebe os que
 * abriu ou em que lançou algum item.
 */
export async function listarPedidosAbertos(db: Banco, ator: Ator | null): Promise<PedidoAbertoDaLista[]> {
  const quem = await exigirUma(db, ator, ["pedidos.ver_todos", "pedidos.ver_proprios"], { tipo: "pedido" });
  const todos = pode(quem.cargoAtivo, "pedidos.ver_todos");
  const filtro = todos
    ? sql`true`
    : sql`(p.aberto_por = ${quem.usuarioId} OR EXISTS (SELECT 1 FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = p.id AND i.lancado_por = ${quem.usuarioId}))`;
  const linhas = await abertosDaUnidade(db, quem.unidadeId, filtro);
  const mesas = await mesasPorCodigo(db, quem.unidadeId);
  return linhas.map((l) => ({
    id: l.id,
    tipo: l.tipo,
    mesa: l.mesa ? (mesas.get(l.mesa) ?? { codigo: l.mesa, numero: 0, nome: "Mesa" }) : null,
    nome: l.nome,
    abertoEm: l.aberto_em.toISOString(),
    abertoPor: l.aberto_por,
    enviados: l.enviados,
    esperando: l.esperando,
    enviadoCentavos: l.enviado_centavos,
    senha: l.senha === null ? null : textoDaSenha(l.senha),
  }));
}

/** Mesas com comanda aberta (para o mapa): só a situação, sem valores. */
export async function mesasOcupadas(db: Banco, ator: Ator | null): Promise<MesaOcupada[]> {
  const quem = await exigirUma(db, ator, ["pedidos.lancar", "pedidos.ver_todos"], { tipo: "mesa" });
  const linhas = await abertosDaUnidade(db, quem.unidadeId, sql`p.mesa IS NOT NULL`);
  const vistas = new Set<string>();
  const saida: MesaOcupada[] = [];
  const pedidos = linhas.filter((l) => l.mesa).map((l) => l.id);
  // Quem pediu para confirmar com o atendente pelo QR (RC-20; responsável, 25/12/2026): o último entre "pediu para
  // confirmar", "voltar ao cardápio" e "enviado" é o pedido de confirmar. A faixa do atendente e o contador da mesa leem daqui.
  const confirmar = pedidos.length
    ? (
        await sql<{ pedido_id: number; id: number; numero: number; nome: string | null; desde: Date }>`
          SELECT s.pedido_id, s.id, s.numero, s.nome, e.em AS desde FROM mesa_sessao s
          JOIN LATERAL (SELECT x.tipo, x.em FROM mesa_sessao_evento x WHERE x.sessao_id = s.id AND x.tipo IN ('encerrou', 'voltou', 'enviado') ORDER BY x.id DESC LIMIT 1) e ON true
          WHERE s.pedido_id = ANY(${pedidos}::int[]) AND e.tipo = 'encerrou'
            AND NOT EXISTS (SELECT 1 FROM mesa_sessao_evento r WHERE r.sessao_id = s.id AND r.tipo = 'removida')
          ORDER BY e.em, s.id`.execute(db)
      ).rows
    : [];
  const nomes = await mesasPorCodigo(db, quem.unidadeId);
  for (const l of linhas) {
    if (!l.mesa || vistas.has(l.mesa)) continue;
    vistas.add(l.mesa);
    saida.push({
      codigo: l.mesa,
      nome: nomes.get(l.mesa)?.nome ?? "Mesa",
      pedidoId: l.id,
      abertoEm: l.aberto_em.toISOString(),
      enviados: l.enviados,
      esperando: l.esperando,
      paraConfirmar: confirmar.filter((c) => c.pedido_id === l.id).map((c) => ({ sessaoId: c.id, rotulo: rotuloDoCliente(c), desde: c.desde.toISOString() })),
    });
  }
  return saida;
}

// ---------------------------------------------------------------- taxa de serviço

/** Taxa de serviço da unidade (qualquer pessoa que lança pedido ou cuida da configuração vê). */
export async function verTaxaDeServico(db: Banco, ator: Ator | null): Promise<{ porcento: number; podeMudar: boolean }> {
  const quem = await exigirUma(db, ator, ["pedidos.lancar", "configuracao.gerenciar"], { tipo: "servico" });
  return { porcento: await servicoPorcentoDaUnidade(db, quem.unidadeId), podeMudar: pode(quem.cargoAtivo, "configuracao.gerenciar") };
}

const esquemaServico = z.object({ porcento: z.number({ error: "Taxa de 0 a 20%." }).int("Taxa em porcentagem inteira.").min(0, "Taxa de 0 a 20%.").max(20, "Taxa de 0 a 20%.") }, { error: "Taxa em formato inválido." }).strict();

/**
 * Liga, muda ou desliga (0) a taxa de serviço da mesa. Vale para os pedidos abertos daqui em diante; o
 * pedido já aberto guarda a taxa que valia quando abriu. Hipótese (decisão 0034): só dono e
 * administrador (configuracao.gerenciar).
 */
export async function definirTaxaDeServico(db: Banco, ator: Ator | null, dados: unknown): Promise<{ porcento: number }> {
  const quem = await exigirUma(db, ator, ["configuracao.gerenciar"], { tipo: "servico" });
  const p = esquemaServico.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", p.error.issues[0]!.message);
  const antes = await servicoPorcentoDaUnidade(db, quem.unidadeId);
  if (antes !== p.data.porcento) {
    await db.transaction().execute(async (trx) => {
      await sql`INSERT INTO pedido_servico_config (unidade_id, porcento, por) VALUES (${quem.unidadeId}, ${p.data.porcento}, ${quem.usuarioId})`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "configuracao.gerenciar",
        resultado: "permitido",
        alvoTipo: "servico",
        alvoId: quem.unidadeId,
        detalhes: { antes, depois: p.data.porcento },
        ip: quem.ip,
      });
    });
  }
  return { porcento: p.data.porcento };
}

/**
 * Os celulares na comanda (RC-20) e o estado de cada um: encerrou (o último entre Encerrei, Voltar e
 * enviado é o Encerrei) e chamou (o último chamado ainda sem "atendido").
 */
export async function clientesDaComanda(db: Banco, pedidoId: number): Promise<ClienteNaMesa[]> {
  const r = await sql<{ id: number; numero: number; nome: string | null; criada_em: Date; ultimo: string | null; chamado: MotivoDoChamado | null }>`
    SELECT s.id, s.numero, s.nome, s.criada_em,
      (SELECT e.tipo FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo IN ('encerrou', 'voltou', 'enviado') ORDER BY e.id DESC LIMIT 1) AS ultimo,
      (SELECT CASE WHEN e.tipo = 'chamou' THEN e.motivo END FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo IN ('chamou', 'atendido') ORDER BY e.id DESC LIMIT 1) AS chamado
    FROM mesa_sessao s
    WHERE s.pedido_id = ${pedidoId} AND NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'removida')
    ORDER BY s.numero`.execute(db);
  return r.rows.map((x) => ({
    sessaoId: x.id,
    numero: x.numero,
    rotulo: rotuloDoCliente(x),
    entrouEm: x.criada_em.toISOString(),
    encerrou: x.ultimo === "encerrou",
    chamou: x.chamado,
  }));
}

/** Área da produção de cada produto (sem tipo de produção: não passa pela produção). */
async function areasDosProdutos(db: Banco, ids: number[]): Promise<Map<number, "cozinha" | "cafeteria">> {
  if (!ids.length) return new Map();
  const r = await sql<{ id: number; area: "cozinha" | "cafeteria" }>`
    SELECT p.id, t.area FROM produto p JOIN tipo_producao t ON t.id = p.tipo_producao_id WHERE p.id = ANY(${[...new Set(ids)]}::int[])`.execute(db);
  return new Map(r.rows.map((x) => [x.id, x.area]));
}
