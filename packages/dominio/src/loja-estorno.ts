/**
 * Devolução automática dos pagamentos online pela porta do provedor (E27 parte 2, decisão 0058), para o Pix e o cartão,
 * e o cancelamento do pedido online pago pela gerência (fim da H10 da 0057).
 *
 * - Todo pagamento online que vai para "a devolver" ganha UMA devolução (`loja_estorno`, criada pelo banco na mesma
 *   transação). O valor é sempre o valor pago (o banco confere).
 * - O worker devolve: pega a devolução (uma pessoa ou um worker de cada vez: `ocupado_ate`), pede ao provedor com a chave
 *   de idempotência `DEV<id>R<rodada>` e grava a resposta numa transação, com a linha travada. A mesma chave nunca devolve
 *   duas vezes no provedor; a rodada só muda depois de uma recusa do provedor (nada foi devolvido). Falha de rede ou de
 *   tempo repete a MESMA chave.
 * - Falhou: tenta de novo com espera crescente (1, 2, 4, 8 minutos...). Depois de 5 falhas seguidas, para e avisa a
 *   gerência ("Tentar de novo" na tela Devoluções online, ou a devolução pelo banco). Também contam como falha (mesma
 *   chave, mesma espera, alerta na 5ª): o provedor informar OUTRA devolução para a nossa chave e o erro ao gravar a resposta
 *   (decisão 0058, complemento do ajuste 8).
 * - O pagamento só fica "estornado" com a confirmação do provedor (a resposta dele ao pedido ou à consulta, ou o aviso
 *   assinado). A confirmação repetida, em sequência ou ao mesmo tempo, não faz nada (a linha travada decide).
 * - A devolução nunca mexe no estoque: a reserva já foi solta quando o pagamento foi para "a devolver", e o que voltou da
 *   cozinha é do cancelamento (movimento compensatório), nunca da devolução.
 * - Tudo com autor e hora (RC-17): o autor técnico da loja nos passos automáticos, a pessoa no "Tentar de novo".
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { PARA_A_GERENCIA } from "./caixa-cego";
import { reais } from "./caixa-comum";
import { ErroDeRegra } from "./erros";
import {
  esperaDaTentativa,
  FALHAS_ATE_PARAR,
  NOME_DA_FORMA_ONLINE,
  type DetalheDaDevolucao,
  type DevolucaoOnline,
  type PassoDaDevolucao,
  type PedidoOnlineParaCancelar,
  type SituacaoDaDevolucao,
} from "./loja-estorno-comum";
import { atorDaLojaOnline, desfazerFaturaDoPedidoOnline, travarFaturaDoPedidoOnline } from "./loja-pagamento";
import { contaQuitada } from "./pedidos";
import { NA_ENTREGA_NA_RUA, naEntregaNaRua } from "./entregas-na-entrega";
import { motorDoEstoque } from "./estoque";
import { cancelarItemNaTrx } from "./pedidos-cancelar";
import { entreguePeloAtendente } from "./retiradas";
import { pode } from "./permissoes";
import { codigoDoErro, comLimite, devolucaoValida, ESPERA_DO_PROVEDOR_MS, type DevolucaoDoProvedor, type ProvedorDePagamento } from "./pix-provedor";
import { exigir, type Ator } from "./sessao";
import { naoDesfeito } from "./toque-que-vale";
import { validar } from "./validar";

export * from "./loja-estorno-comum";

/** Quanto tempo uma pessoa ou um worker "segura" a devolução enquanto fala com o provedor (o provedor tem até 10 s). */
export const OCUPADO_SEGUNDOS = 60;
/** "Pedida ao provedor": de quanto em quanto tempo o worker consulta até a confirmação. */
export const CONSULTA_DA_DEVOLUCAO_SEGUNDOS = 60;
/** Devoluções por volta do worker. */
export const DEVOLUCOES_POR_VOLTA = 20;
const MAIOR_ID = 2_147_483_647;

/** Os provedores do servidor (pela configuração; nunca o que a tela diz). */
export type ProvedoresOnline = {
  pix: ProvedorDePagamento | null;
  cartao: ProvedorDePagamento | null;
  /** O cartão presencial do totem (Totem T5-2a): só a devolução e a consulta dela. */
  cartaoPresencial?: Pick<ProvedorDePagamento, "nome" | "simulacao" | "devolver" | "consultarDevolucao"> | null;
};
/**
 * O provedor da devolução pela FORMA do pagamento (e o nome tem de bater): o cartão online e o presencial podem ter o mesmo
 * nome de provedor (a mesma adquirente; revisão do PR 633, L2), e cada um devolve pela porta dele.
 */
const provedorDe = (p: ProvedoresOnline, forma: "pix" | "cartao" | "cartao_presencial", nome: string) => {
  const x = forma === "pix" ? p.pix : forma === "cartao" ? p.cartao : (p.cartaoPresencial ?? null);
  return x && x.nome === nome ? x : null;
};
const ehSimulador = (nome: string) => nome === "simulador" || nome === "simulador_cartao" || nome === "simulador_cartao_presencial";

/** A chave de idempotência da devolução no provedor: uma por rodada (letras e números, como o Pix pede). */
export const chaveDaDevolucao = (id: number, rodada: number) => `DEV${id}R${rodada}`;
function rodadaDaChave(chave: string, id: number): number | null {
  const m = /^DEV([0-9]{1,10})R([0-9]{1,3})$/.exec(chave);
  return m && Number(m[1]) === id ? Number(m[2]) : null;
}

type LinhaDoEstorno = {
  id: number;
  loja_pagamento_id: number;
  provedor: string;
  forma: "pix" | "cartao" | "cartao_presencial";
  id_pagamento: string;
  valor_centavos: number;
  estado: SituacaoDaDevolucao;
  rodada: number;
  tentativas: number;
  proxima_em: Date;
  id_devolucao: string | null;
  erro: string | null;
  criado_em: Date;
  estornado_em: Date | null;
  pedido_id: number;
  unidade_id: number;
  motivo: string | null;
};

async function lerEstorno(db: Banco, id: number, travar = false): Promise<LinhaDoEstorno | undefined> {
  return (
    await sql<LinhaDoEstorno>`
      SELECT e.id, e.loja_pagamento_id, e.provedor, e.forma, e.id_pagamento, e.valor_centavos, e.estado, e.rodada, e.tentativas, e.proxima_em,
        e.id_devolucao, e.erro, e.criado_em, e.estornado_em, o.pedido_id, p.unidade_id, lp.motivo
      FROM loja_estorno e JOIN loja_pagamento lp ON lp.id = e.loja_pagamento_id JOIN loja_pedido o ON o.id = lp.loja_pedido_id
      JOIN pedido p ON p.id = o.pedido_id WHERE e.id = ${id} ${travar ? sql`FOR UPDATE OF e` : sql``}`.execute(db)
  ).rows[0];
}

/** A resposta do provedor (ou a falta dela) a um pedido ou a uma consulta de devolução. */
type Resposta = { tipo: "devolucao"; d: DevolucaoDoProvedor } | { tipo: "sem_resposta"; detalhe: "sem_resposta" | "tempo_esgotado" | "resposta_invalida" | "provedor_desligado" };
export type ResultadoDaDevolucao = "devolvido" | "em_processamento" | "tentar_depois" | "falhou" | "repetido" | "valor_diferente" | "desconhecida" | "ocupado";

// ---------------------------------------------------------------- o pedido ao provedor (worker e "Tentar de novo")

/**
 * Uma devolução: pega (só se ninguém estiver com ela e, sem `forcar`, só na hora marcada), pede ao provedor e grava a
 * resposta. Nunca duas pessoas ou dois workers falando com o provedor sobre a mesma devolução ao mesmo tempo; e, mesmo se
 * o tempo de "ocupado" vencer no meio, a chave de idempotência garante uma devolução só no provedor.
 */
export async function processarUmaDevolucao(
  db: Banco,
  estornoId: number,
  provedores: ProvedoresOnline,
  opcoes: { forcar?: boolean; esperaDoProvedorMs?: number; origem?: "worker" | "pessoa"; por?: number } = {},
): Promise<ResultadoDaDevolucao> {
  const pego = (
    await sql<{ id: number; provedor: string; forma: "pix" | "cartao" | "cartao_presencial"; id_pagamento: string; valor_centavos: number; estado: SituacaoDaDevolucao; rodada: number; ocupado: string }>`
      UPDATE loja_estorno SET ocupado_ate = clock_timestamp() + make_interval(secs => ${OCUPADO_SEGUNDOS})
      WHERE id = ${estornoId} AND estado IN ('pendente', 'enviado') AND (ocupado_ate IS NULL OR ocupado_ate < clock_timestamp())
        ${opcoes.forcar ? sql`` : sql`AND proxima_em <= clock_timestamp()`}
      RETURNING id, provedor, forma, id_pagamento, valor_centavos, estado, rodada, ocupado_ate::text AS ocupado`.execute(db)
  ).rows[0];
  if (!pego) return "ocupado";
  const prov = provedorDe(provedores, pego.forma, pego.provedor);
  const chave = chaveDaDevolucao(pego.id, pego.rodada);
  const espera = opcoes.esperaDoProvedorMs ?? ESPERA_DO_PROVEDOR_MS;
  let resposta: Resposta;
  if (!prov) resposta = { tipo: "sem_resposta", detalhe: "provedor_desligado" };
  else {
    try {
      // Já pedida: consulta primeiro; o provedor não conhece: pede de novo com a MESMA chave (nunca devolve duas vezes).
      let d = pego.estado === "enviado" ? await comLimite(prov.consultarDevolucao(chave), espera) : null;
      if (!d) d = await comLimite(prov.devolver({ idPagamento: pego.id_pagamento, valorCentavos: pego.valor_centavos, chave }), espera);
      resposta = devolucaoValida(d) && d.chave === chave && d.idPagamento === pego.id_pagamento ? { tipo: "devolucao", d } : { tipo: "sem_resposta", detalhe: "resposta_invalida" };
    } catch (e) {
      // Sem dado pessoal nem segredo no log: só a devolução, o provedor e o CÓDIGO do erro (nunca a mensagem crua).
      const codigo = codigoDoErro(e);
      console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao devolver pelo provedor", estornoId: pego.id, provedor: pego.provedor, erro: codigo }));
      resposta = { tipo: "sem_resposta", detalhe: codigo === "tempo_esgotado" ? "tempo_esgotado" : "sem_resposta" };
    }
  }
  try {
    return await aplicarResposta(db, pego.id, resposta, opcoes.origem ?? "worker", opcoes.por ?? null, pego.ocupado);
  } catch (e) {
    // A resposta do provedor não foi gravada (nada mudou: a transação voltou). Conta como falha, em outra transação, com a
    // mesma espera crescente e sem mudar a rodada nem a chave (a próxima tentativa consulta a mesma); na 5ª seguida, para e
    // avisa a gerência. Sem isso ela voltava para a frente da fila a cada minuto, para sempre e sem aviso.
    await erroAoGravar(db, pego.id, pego.ocupado, opcoes.origem ?? "worker", opcoes.por ?? null).catch((x) =>
      console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao contar o erro da devolução online", estornoId: pego.id, erro: codigoDoErro(x) })),
    );
    throw e;
  }
}

/** Erro ao gravar a resposta do provedor: uma falha (espera crescente; na 5ª seguida, para com o alerta). */
async function erroAoGravar(db: Banco, estornoId: number, ocupado: string, origem: "worker" | "pessoa", porPessoa: number | null): Promise<void> {
  await db.transaction().execute(async (trx) => {
    const e = await lerEstorno(trx, estornoId, true);
    if (!e || (e.estado !== "pendente" && e.estado !== "enviado")) return;
    // Só quem ainda está com ela conta o erro (o tempo de "ocupado" pode ter vencido e outro worker a pegado).
    const meu = (await sql<{ meu: boolean }>`SELECT ocupado_ate = ${ocupado}::timestamptz AS meu FROM loja_estorno WHERE id = ${e.id}`.execute(trx)).rows[0]?.meu;
    if (!meu) return;
    const por = porPessoa ?? (await atorDaLojaOnline(trx, e.unidade_id)).usuarioId;
    const passo = (tipo: PassoDaDevolucao["tipo"], extra: { detalhe?: string | null } = {}) =>
      sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, detalhe, por) VALUES (${e.id}, ${tipo}, ${origem}, ${e.rodada}, ${extra.detalhe ?? null}, ${por})`.execute(trx);
    await falhar(trx, e, "erro_ao_gravar", por, passo, ocupado);
  });
}

/** Solta a devolução só se quem a pegou foi este mesmo worker (ou botão): outro pode tê-la pegado depois que o tempo venceu. */
const soltaSeFoiEste = (ocupado: string | null) => (ocupado ? sql`CASE WHEN ocupado_ate = ${ocupado}::timestamptz THEN NULL ELSE ocupado_ate END` : sql`ocupado_ate`);

/**
 * Grava a resposta do provedor numa transação, com a devolução travada (o aviso, o worker e o botão passam por aqui).
 * Confirmada: a devolução e o pagamento ficam "estornado" (uma vez só: a repetida vira "repetido", sem efeito).
 */
async function aplicarResposta(
  db: Banco,
  estornoId: number,
  r: Resposta,
  origem: "worker" | "aviso" | "pessoa",
  porPessoa: number | null,
  /** O `ocupado_ate` que o worker (ou o botão) gravou ao pegar a devolução; nulo no aviso, que não a pega. */
  ocupado: string | null,
): Promise<ResultadoDaDevolucao> {
  return db.transaction().execute(async (trx) => {
    const e = (await lerEstorno(trx, estornoId, true))!;
    const por = porPessoa ?? (await atorDaLojaOnline(trx, e.unidade_id)).usuarioId;
    const passo = (tipo: PassoDaDevolucao["tipo"], extra: { rodada?: number; idDevolucao?: string | null; valor?: number | null; detalhe?: string | null } = {}) =>
      sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, id_devolucao, valor_centavos, detalhe, por)
        VALUES (${e.id}, ${tipo}, ${origem}, ${extra.rodada ?? e.rodada}, ${extra.idDevolucao ?? null}, ${extra.valor ?? null}, ${extra.detalhe ?? null}, ${por})`.execute(trx);
    // Resposta sem efeito (de outra devolução ou de uma rodada antiga) ao worker ou ao botão: solta a devolução e a põe no
    // fim da fila (a próxima consulta daqui a CONSULTA_DA_DEVOLUCAO_SEGUNDOS). Sem isso ela ficava com a hora marcada antiga,
    // era a primeira de toda volta e, com DEVOLUCOES_POR_VOLTA delas assim, as outras nunca eram devolvidas.
    const soltarParaDepois = () =>
      sql`UPDATE loja_estorno SET ocupado_ate = ${soltaSeFoiEste(ocupado)},
        proxima_em = greatest(proxima_em, clock_timestamp() + make_interval(secs => ${CONSULTA_DA_DEVOLUCAO_SEGUNDOS})) WHERE id = ${e.id}`.execute(trx);
    if (e.estado === "estornado" || e.estado === "resolvido_a_mao") {
      if (r.tipo === "devolucao" && r.d.situacao === "devolvida") await passo("repetido", { idDevolucao: r.d.idDevolucao, valor: r.d.valorCentavos });
      return "repetido";
    }
    if (r.tipo === "devolucao") {
      const rodada = rodadaDaChave(r.d.chave, e.id);
      if (rodada === null || r.d.idPagamento !== e.id_pagamento) {
        // Resposta que não é desta devolução (outra chave ou outro pagamento): sem efeito, mas fica no histórico.
        await passo("desconhecida", { idDevolucao: r.d.idDevolucao, valor: r.d.valorCentavos, detalhe: rodada === null ? "chave_de_outra_devolucao" : "outro_pagamento" });
        if (ocupado) await soltarParaDepois();
        return "desconhecida";
      }
      if (r.d.situacao === "devolvida") {
        // Valor devolvido = valor pago, nunca outro: diferente, não marca como devolvido e para para a gerência conferir.
        if (r.d.valorCentavos !== e.valor_centavos) {
          await passo("valor_diferente", { rodada, idDevolucao: r.d.idDevolucao, valor: r.d.valorCentavos });
          await parar(trx, e, "valor_diferente", por, `O provedor informou a devolução de ${reais(r.d.valorCentavos)} no pedido online ${e.pedido_id}, mas o pago foi ${reais(e.valor_centavos)}. Confira no provedor antes de tentar de novo.`, ocupado);
          return "valor_diferente";
        }
        // A confirmação tem de ser da devolução pedida nesta rodada (revisão da 0059): com o identificador que o provedor deu
        // ao pedido, quando gravado; sem ele, só a resposta direta ao pedido (o aviso que chega antes fica no histórico, e o
        // worker confirma pela mesma chave na próxima volta). O banco confere de novo.
        const gravado =
          (
            await sql<{ id: string }>`SELECT id_devolucao AS id FROM loja_estorno_evento WHERE estorno_id = ${e.id} AND rodada = ${rodada}
              AND tipo = 'em_processamento' AND id_devolucao IS NOT NULL ORDER BY id DESC LIMIT 1`.execute(trx)
          ).rows[0]?.id ?? (rodada === e.rodada ? e.id_devolucao : null);
        if (gravado ? gravado !== r.d.idDevolucao : origem === "aviso") {
          await passo("desconhecida", { rodada, idDevolucao: r.d.idDevolucao, valor: r.d.valorCentavos, detalhe: gravado ? "outra_devolucao" : "aviso_antes_do_pedido" });
          // O provedor confirmou OUTRA devolução para a nossa chave (na resposta ao worker ou ao botão): é falha, com a espera
          // crescente e, na 5ª seguida, para e avisa a gerência. Nunca muda a rodada nem a chave: a próxima tentativa (e o
          // "Tentar de novo") consulta a mesma, e o aviso assinado com a devolução pedida ainda confirma, mesmo parada.
          if (gravado && ocupado) return falhar(trx, e, "outra_devolucao", por, passo, ocupado, false);
          if (ocupado) await soltarParaDepois();
          return "desconhecida";
        }
        // Só a função do sistema confirma (gatilho da 0077, decisão 0059): ela grava o passo "devolvido" com o identificador
        // vindo do provedor e marca a devolução e o pagamento. Um UPDATE direto é recusado pelo banco.
        await sql`SELECT loja_estorno_confirmar(${e.id}, ${r.d.idDevolucao}, ${r.d.valorCentavos}, ${rodada}, ${origem}, ${por})`.execute(trx);
        await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('loja_online.devolvido', 'loja_estorno', ${String(e.id)},
          ${JSON.stringify({ pedidoId: e.pedido_id, valorCentavos: e.valor_centavos, forma: e.forma, provedor: e.provedor })}::jsonb)`.execute(trx);
        return "devolvido";
      }
      // Resposta de uma rodada antiga (já recusada): não muda nada.
      if (rodada !== e.rodada) {
        if (ocupado) await soltarParaDepois();
        return "repetido";
      }
      if (r.d.situacao === "em_processamento") {
        await sql`UPDATE loja_estorno SET estado = 'enviado', id_devolucao = coalesce(id_devolucao, ${r.d.idDevolucao}), ocupado_ate = ${soltaSeFoiEste(ocupado)}, erro = NULL,
          proxima_em = clock_timestamp() + make_interval(secs => ${CONSULTA_DA_DEVOLUCAO_SEGUNDOS}) WHERE id = ${e.id}`.execute(trx);
        // Um passo só quando foi pedida agora (a consulta repetida enquanto o provedor processa não enche o histórico).
        if (e.estado !== "enviado") await passo("em_processamento", { idDevolucao: r.d.idDevolucao, valor: r.d.valorCentavos });
        return "em_processamento";
      }
      return falhar(trx, e, "recusada", por, passo, ocupado);
    }
    return falhar(trx, e, r.detalhe, por, passo, ocupado);
  });
}

/**
 * Uma falha: conta, espera mais a cada vez e, na 5ª seguida, para e avisa a gerência. Recusada pelo provedor (nada
 * voltou): a próxima tentativa usa uma rodada nova (outra chave); sem resposta: a MESMA chave.
 */
async function falhar(
  trx: Banco,
  e: LinhaDoEstorno,
  detalhe: string,
  por: number,
  passo: (tipo: PassoDaDevolucao["tipo"], extra?: { detalhe?: string | null }) => Promise<unknown>,
  /** O `ocupado_ate` de quem pegou a devolução: só ele a solta (nulo: o aviso, que não a pega). */
  ocupado: string | null,
  /** Grava o passo da falha (o "outra devolução" já gravou o dele, com o identificador que o provedor informou). */
  comPasso = true,
): Promise<ResultadoDaDevolucao> {
  const nova = detalhe === "recusada";
  const falhas = e.tentativas + 1;
  if (comPasso) await passo(nova ? "recusado" : "sem_resposta", { detalhe });
  if (falhas >= FALHAS_ATE_PARAR) {
    await sql`UPDATE loja_estorno SET tentativas = ${falhas}, rodada = rodada + ${nova ? 1 : 0}, id_devolucao = ${nova ? null : e.id_devolucao} WHERE id = ${e.id}`.execute(trx);
    await parar(trx, e, detalhe, por, textoDaParada(e, detalhe, falhas), ocupado);
    return "falhou";
  }
  await sql`UPDATE loja_estorno SET tentativas = ${falhas}, erro = ${detalhe}, ocupado_ate = ${soltaSeFoiEste(ocupado)}, rodada = rodada + ${nova ? 1 : 0},
    id_devolucao = ${nova ? null : e.id_devolucao}, estado = ${nova ? "pendente" : e.estado},
    proxima_em = clock_timestamp() + make_interval(secs => ${esperaDaTentativa(falhas)}) WHERE id = ${e.id}`.execute(trx);
  return "tentar_depois";
}

/** O alerta da parada: o que a gerência confere antes do "Tentar de novo". */
function textoDaParada(e: LinhaDoEstorno, detalhe: string, falhas: number): string {
  const qual = `A devolução de ${reais(e.valor_centavos)} do pedido online ${e.pedido_id} (${NOME_DA_FORMA_ONLINE[e.forma]})`;
  if (detalhe === "outra_devolucao")
    return `${qual} parou depois de ${falhas} tentativas: o provedor informou outra devolução; confira no painel antes de tentar de novo.`;
  if (detalhe === "erro_ao_gravar")
    return `${qual} parou depois de ${falhas} erros seguidos ao gravar a resposta do provedor no sistema. Confira no painel do provedor se o dinheiro voltou antes de tentar de novo.`;
  return `${qual} falhou ${falhas} vezes seguidas no provedor. Toque em Tentar de novo em Devoluções online ou devolva pelo provedor, à mão.`;
}

/** Para a devolução (só o "Tentar de novo" a põe de volta na fila) e avisa a gerência, uma vez. */
async function parar(trx: Banco, e: LinhaDoEstorno, erro: string, por: number, texto: string, ocupado: string | null) {
  await sql`UPDATE loja_estorno SET estado = 'falhou', erro = ${erro}, ocupado_ate = ${soltaSeFoiEste(ocupado)} WHERE id = ${e.id}`.execute(trx);
  await sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, detalhe, por)
    SELECT ${e.id}, 'falhou', 'sistema', rodada, ${erro}, ${por} FROM loja_estorno WHERE id = ${e.id}`.execute(trx);
  await criarAlerta(trx, {
    unidadeId: e.unidade_id,
    paraCargos: PARA_A_GERENCIA,
    tipo: "loja_online.devolucao_falhou",
    texto,
    dados: { estornoId: e.id, pedidoId: e.pedido_id, valorCentavos: e.valor_centavos, erro },
  });
}

/**
 * A volta do worker (a cada 30 s, num temporizador próprio): as devoluções na hora marcada, no máximo 20 por volta, uma
 * de cada vez. Erro numa não para as outras. `parar`: o worker está encerrando; para entre uma devolução e outra.
 */
export async function processarDevolucoesOnline(
  db: Banco,
  provedores: ProvedoresOnline,
  opcoes: { porVolta?: number; esperaDoProvedorMs?: number; parar?: () => boolean } = {},
): Promise<Record<"devolvidas" | "emProcessamento" | "falhas" | "paradas" | "ocupadas", number>> {
  const r = { devolvidas: 0, emProcessamento: 0, falhas: 0, paradas: 0, ocupadas: 0 };
  const lista = (
    await sql<{ id: number }>`SELECT id FROM loja_estorno WHERE estado IN ('pendente', 'enviado') AND proxima_em <= clock_timestamp()
      AND (ocupado_ate IS NULL OR ocupado_ate < clock_timestamp()) ORDER BY proxima_em, id LIMIT ${opcoes.porVolta ?? DEVOLUCOES_POR_VOLTA}`.execute(db)
  ).rows;
  for (const x of lista) {
    if (opcoes.parar?.()) break;
    let res: ResultadoDaDevolucao;
    try {
      res = await processarUmaDevolucao(db, x.id, provedores, { esperaDoProvedorMs: opcoes.esperaDoProvedorMs });
    } catch (e) {
      console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao gravar a devolução online", estornoId: x.id, erro: codigoDoErro(e) }));
      r.falhas++;
      continue;
    }
    if (res === "devolvido") r.devolvidas++;
    else if (res === "em_processamento") r.emProcessamento++;
    else if (res === "tentar_depois") r.falhas++;
    else if (res === "falhou" || res === "valor_diferente") r.paradas++;
    else if (res === "ocupado") r.ocupadas++;
  }
  return r;
}

/**
 * As devoluções de um aviso AUTÊNTICO do provedor (a rota do aviso já conferiu a assinatura). Cada uma é achada pelo
 * pagamento no provedor e gravada como a resposta do worker: a confirmada vira "estornado" uma vez; a repetida, nada.
 */
export async function tratarDevolucoesDoAviso(db: Banco, provedorNome: string, devolucoes: DevolucaoDoProvedor[]): Promise<ResultadoDaDevolucao[]> {
  const res: ResultadoDaDevolucao[] = [];
  for (const d of devolucoes) {
    if (!devolucaoValida(d)) {
      res.push("desconhecida");
      continue;
    }
    const e = (await sql<{ id: number }>`SELECT id FROM loja_estorno WHERE provedor = ${provedorNome} AND id_pagamento = ${d.idPagamento}`.execute(db)).rows[0];
    if (!e) {
      console.error(JSON.stringify({ nivel: "erro", mensagem: "aviso de devolução sem devolução no sistema", provedor: provedorNome }));
      res.push("desconhecida");
      continue;
    }
    res.push(await aplicarResposta(db, e.id, { tipo: "devolucao", d }, "aviso", null, null));
  }
  return res;
}

// ---------------------------------------------------------------- gestão: a lista e o "Tentar de novo"

const id = (rotulo: string) => z.number({ error: `${rotulo} inválido.` }).int(`${rotulo} inválido.`).positive(`${rotulo} inválido.`).max(MAIOR_ID, `${rotulo} inválido.`);

async function daUnidade(db: Banco, ator: Ator | null, acao: "pagamento_online.ver_devolucoes" | "pagamento_online.devolver", alvo: string) {
  const quem = await exigir(db, ator, acao, { tipo: alvo });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

const paraLista = (e: LinhaDoEstorno): DevolucaoOnline => ({
  id: e.id,
  pedidoId: e.pedido_id,
  forma: e.forma,
  valorCentavos: e.valor_centavos,
  motivo: e.motivo,
  situacao: e.estado,
  falhas: e.tentativas,
  erro: e.erro,
  proximaEm: e.estado === "pendente" || e.estado === "enviado" ? new Date(e.proxima_em).toISOString() : null,
  criadaEm: new Date(e.criado_em).toISOString(),
  devolvidaEm: e.estornado_em ? new Date(e.estornado_em).toISOString() : null,
  simulacao: ehSimulador(e.provedor),
});

const esquemaLista = z.object({ dias: z.union([z.literal(7), z.literal(30), z.literal(90)], { error: "Período inválido." }).optional() }).strict();
const NO_MAXIMO = 500;

/**
 * "Devoluções online": as que estão na fila, pedidas ao provedor ou com falha (todas) e as devolvidas nos últimos `dias`
 * (30 por padrão). Sem dado pessoal do cliente.
 */
export async function listarDevolucoesOnline(db: Banco, ator: Ator | null, dados: unknown = {}): Promise<{ devolucoes: DevolucaoOnline[]; cortado: boolean; podeDevolver: boolean }> {
  const quem = await daUnidade(db, ator, "pagamento_online.ver_devolucoes", "loja_estorno");
  const d = validar(esquemaLista, dados);
  const linhas = (
    await sql<LinhaDoEstorno>`
      SELECT e.id, e.loja_pagamento_id, e.provedor, e.forma, e.id_pagamento, e.valor_centavos, e.estado, e.rodada, e.tentativas, e.proxima_em,
        e.id_devolucao, e.erro, e.criado_em, e.estornado_em, o.pedido_id, p.unidade_id, lp.motivo
      FROM loja_estorno e JOIN loja_pagamento lp ON lp.id = e.loja_pagamento_id JOIN loja_pedido o ON o.id = lp.loja_pedido_id
      JOIN pedido p ON p.id = o.pedido_id
      WHERE p.unidade_id = ${quem.unidadeId}
        AND (e.estado <> 'estornado' OR e.estornado_em >= clock_timestamp() - make_interval(days => ${d.dias ?? 30}))
      ORDER BY (e.estado = 'estornado'), e.criado_em DESC, e.id DESC LIMIT ${NO_MAXIMO + 1}`.execute(db)
  ).rows;
  return { devolucoes: linhas.slice(0, NO_MAXIMO).map(paraLista), cortado: linhas.length > NO_MAXIMO, podeDevolver: pode(quem.cargoAtivo, "pagamento_online.devolver") };
}

/** Uma devolução, com os passos (quem e quando) e o cancelamento da gerência que a gerou. */
export async function verDevolucaoOnline(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaDevolucao> {
  const quem = await daUnidade(db, ator, "pagamento_online.ver_devolucoes", "loja_estorno");
  const d = validar(z.object({ id: id("Devolução") }).strict(), dados);
  return detalhe(db, quem, d.id);
}

async function detalhe(db: Banco, quem: Ator & { unidadeId: number }, estornoId: number): Promise<DetalheDaDevolucao> {
  const e = await lerEstorno(db, estornoId);
  if (!e || e.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Devolução não encontrada.");
  const passos = (
    await sql<{ tipo: PassoDaDevolucao["tipo"]; origem: PassoDaDevolucao["origem"]; por: string; em: Date; detalhe: string | null; motivo: string | null }>`
      SELECT v.tipo, v.origem, u.nome AS por, v.em, v.detalhe, v.motivo FROM loja_estorno_evento v JOIN usuario u ON u.id = v.por WHERE v.estorno_id = ${e.id} ORDER BY v.id`.execute(db)
  ).rows;
  const c = (
    await sql<{ motivo: string; por: string; em: Date; material_serve: boolean; producao: "antes" | "depois" }>`
      SELECT c.motivo, u.nome AS por, c.em, c.material_serve, c.producao FROM loja_pedido_cancelamento c JOIN usuario u ON u.id = c.por
      JOIN loja_pagamento lp ON lp.loja_pedido_id = c.loja_pedido_id WHERE lp.id = ${e.loja_pagamento_id}`.execute(db)
  ).rows[0];
  return {
    ...paraLista(e),
    passos: passos.map((p) => ({ tipo: p.tipo, origem: p.origem, por: p.por, em: new Date(p.em).toISOString(), detalhe: p.detalhe, motivo: p.motivo })),
    cancelamento: c ? { motivo: c.motivo, por: c.por, em: new Date(c.em).toISOString(), materialServe: c.material_serve, producao: c.producao } : null,
    podeTentarDeNovo:
      pode(quem.cargoAtivo, "pagamento_online.devolver") &&
      (e.estado === "falhou" || e.estado === "a_conferir" || ((e.estado === "pendente" || e.estado === "enviado") && e.tentativas > 0)),
    podeResolverAMao: pode(quem.cargoAtivo, "pagamento_online.devolver") && (e.estado === "falhou" || e.estado === "a_conferir"),
  };
}

/**
 * "Tentar de novo" (gerência): a devolução com falha volta para a fila, com as falhas zeradas, e é pedida ao provedor
 * agora. Na fila (esperando a próxima tentativa): só adianta. Devolvida: recusa. Dois toques juntos: um pedido ao
 * provedor (o outro encontra a devolução ocupada).
 */
export async function tentarDeNovoDevolucao(db: Banco, ator: Ator | null, dados: unknown, provedores: ProvedoresOnline | null, opcoes: { esperaDoProvedorMs?: number } = {}): Promise<DetalheDaDevolucao> {
  const quem = await daUnidade(db, ator, "pagamento_online.devolver", "loja_estorno");
  const d = validar(z.object({ id: id("Devolução") }).strict(), dados);
  await db.transaction().execute(async (trx) => {
    const e = await lerEstorno(trx, d.id, true);
    if (!e || e.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Devolução não encontrada.");
    if (e.estado === "estornado") throw new ErroDeRegra("conflito", "Esta devolução já foi confirmada pelo provedor.");
    if (e.estado === "resolvido_a_mao") throw new ErroDeRegra("conflito", "Esta devolução já foi resolvida à mão.");
    // "A conferir" (de antes da parte 2): "Devolver pelo provedor" põe na fila pela primeira vez.
    await sql`UPDATE loja_estorno SET estado = CASE WHEN estado IN ('falhou', 'a_conferir') THEN 'pendente' ELSE estado END, tentativas = 0, erro = NULL,
      proxima_em = clock_timestamp() WHERE id = ${e.id}`.execute(trx);
    await sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, por) VALUES (${e.id}, 'tentar_de_novo', 'pessoa', ${e.rodada}, ${quem.usuarioId})`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pagamento_online.devolver",
      resultado: "permitido",
      alvoTipo: "loja_estorno",
      alvoId: e.id,
      detalhes: { operacao: "tentar_de_novo", pedidoId: e.pedido_id, estadoAntes: e.estado, falhasAntes: e.tentativas },
      ip: quem.ip,
    });
  });
  if (provedores) await processarUmaDevolucao(db, d.id, provedores, { forcar: true, origem: "pessoa", por: quem.usuarioId, esperaDoProvedorMs: opcoes.esperaDoProvedorMs });
  return detalhe(db, quem, d.id);
}

/**
 * Encerrar à mão (gerência), sem o sistema mexer no dinheiro: "Já devolvido à mão" (a devolução "a conferir" de antes da
 * parte 2) ou "Resolvido no painel do provedor" (a que parou com falha ou com valor diferente). Só nessas duas situações
 * (o worker não está com elas). Motivo, autor e hora no histórico; o pagamento fica devolvido.
 */
export async function resolverDevolucaoAMao(db: Banco, ator: Ator | null, dados: unknown): Promise<DetalheDaDevolucao> {
  const quem = await daUnidade(db, ator, "pagamento_online.devolver", "loja_estorno");
  const d = validar(
    z
      .object({
        id: id("Devolução"),
        motivo: z.string({ error: "Escreva o motivo." }).trim().min(3, "Escreva o motivo.").max(200, "Motivo com no máximo 200 letras.").refine((v) => !/\p{Cc}/u.test(v), "Motivo com caractere inválido."),
      })
      .strict(),
    dados,
  );
  await db.transaction().execute(async (trx) => {
    const e = await lerEstorno(trx, d.id, true);
    if (!e || e.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Devolução não encontrada.");
    if (e.estado !== "falhou" && e.estado !== "a_conferir")
      throw new ErroDeRegra("conflito", e.estado === "estornado" || e.estado === "resolvido_a_mao" ? "Esta devolução já foi encerrada." : "Esta devolução está com o provedor agora: espere ela parar ou ser confirmada.");
    await sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, valor_centavos, detalhe, motivo, por)
      VALUES (${e.id}, 'resolvido_a_mao', 'pessoa', ${e.rodada}, ${e.valor_centavos}, ${e.estado === "a_conferir" ? "ja_devolvido_a_mao" : "resolvido_no_painel"}, ${d.motivo}, ${quem.usuarioId})`.execute(trx);
    await sql`UPDATE loja_estorno SET estado = 'resolvido_a_mao', estornado_em = clock_timestamp(), ocupado_ate = NULL WHERE id = ${e.id}`.execute(trx);
    await sql`UPDATE loja_pagamento SET estado = 'estornado' WHERE id = ${e.loja_pagamento_id} AND estado = 'estorno_pendente'`.execute(trx);
    await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('loja_online.resolvido_a_mao', 'loja_estorno', ${String(e.id)},
      ${JSON.stringify({ pedidoId: e.pedido_id, valorCentavos: e.valor_centavos, forma: e.forma })}::jsonb)`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pagamento_online.devolver",
      resultado: "permitido",
      alvoTipo: "loja_estorno",
      alvoId: e.id,
      detalhes: { operacao: "resolver_a_mao", pedidoId: e.pedido_id, estadoAntes: e.estado, erro: e.erro, motivo: d.motivo },
      ip: quem.ip,
    });
  });
  return detalhe(db, quem, d.id);
}

// ---------------------------------------------------------------- gestão: cancelar o pedido online pago (fim da H10)

/** A cozinha já começou algum item do pedido (um "Em preparo", "Pronto" ou "Enviado" que não foi desfeito)? */
async function producaoDoPedido(db: Banco, pedidoId: number): Promise<"antes" | "depois"> {
  const r = (
    await sql<{ comecou: boolean }>`
      SELECT EXISTS (
        SELECT 1 FROM producao_item_evento v JOIN producao_ticket_item ti ON ti.id = v.ticket_item_id JOIN producao_ticket t ON t.id = ti.ticket_id
        JOIN pedido_rodada r ON r.id = t.rodada_id
        WHERE r.pedido_id = ${pedidoId} AND v.situacao IN ('preparo', 'pronto', 'enviado')
          AND ${naoDesfeito("v")}) AS comecou`.execute(db)
  ).rows[0]!;
  return r.comecou ? "depois" : "antes";
}

/**
 * O pedido online para cancelar. Sem cobrança online (a empresa do convênio paga tudo; decisão 0059), `pagamento_id` e
 * `estado` vêm nulos e o valor é zero.
 */
type LinhaDoOnline = {
  pagamento_id: number | null;
  loja_pedido_id: number;
  unidade_id: number;
  estado: string | null;
  forma: "pix" | "cartao" | "cartao_presencial" | null;
  valor_centavos: number;
  fatura_centavos: number;
  pago_em: Date | null;
  fechado: boolean;
  enviada: boolean;
  cancelado_por: string | null;
};

async function lerOnline(db: Banco, pedidoId: number, travar = false): Promise<LinhaDoOnline | undefined> {
  const ler = () =>
    sql<LinhaDoOnline>`
      SELECT lp.id AS pagamento_id, o.id AS loja_pedido_id, p.unidade_id, lp.estado, lp.forma, coalesce(lp.valor_centavos, 0) AS valor_centavos,
        o.fatura_centavos, lp.pago_em,
        EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) AS fechado,
        EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.estado = 'enviada') AS enviada,
        (SELECT u.nome FROM loja_pedido_cancelamento c JOIN usuario u ON u.id = c.por WHERE c.loja_pedido_id = o.id) AS cancelado_por
      FROM loja_pedido o LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id JOIN pedido p ON p.id = o.pedido_id
      WHERE o.pedido_id = ${pedidoId}`.execute(db);
  const o = (await ler()).rows[0];
  if (!o || !travar) return o;
  // A cobrança online primeiro (a ordem da confirmação do provedor), depois o pedido; sem cobrança, só o pedido.
  if (o.pagamento_id !== null) await sql`SELECT id FROM loja_pagamento WHERE id = ${o.pagamento_id} FOR UPDATE`.execute(db);
  await sql`SELECT id FROM pedido WHERE id = ${pedidoId} FOR UPDATE`.execute(db);
  return (await ler()).rows[0];
}

function porqueNaoCancela(o: LinhaDoOnline): string | null {
  if (o.cancelado_por) return `Este pedido já foi cancelado por ${o.cancelado_por}.`;
  // Sem cobrança online (convênio pago pela empresa): confirmado no "Pagar"; cancela enquanto não estiver encerrado.
  if (o.estado === null) return o.fechado ? "Este pedido já foi encerrado." : o.enviada ? null : "Este pedido não foi para a cozinha.";
  switch (o.estado) {
    case "pago":
      return o.fechado ? "Este pedido já foi encerrado." : null;
    case "criando":
    case "aguardando":
      return "O pedido ainda espera o pagamento: se não for pago, ele vence sozinho e nada é cobrado.";
    case "expirado":
    case "falhou":
      return "Este pedido não foi pago: não há o que devolver.";
    case "estorno_pendente":
      return "O pagamento deste pedido já está sendo devolvido (veja na lista).";
    default:
      return "O pagamento deste pedido já foi devolvido.";
  }
}

/**
 * O atendente já entregou ao cliente (retirada no balcão; correção do mesmo M1 da revisão do PR 399): não cancela por aqui,
 * como no motoboy; devolver o dinheiro de pedido entregue é estorno à mão, com o financeiro. Vem antes do "já encerrado" (o
 * pedido entregue e pago fecha no mesmo toque), para a pessoa saber o porquê; o "já cancelado" continua primeiro.
 */
async function porqueNaoCancelaOuEntregue(db: Banco, o: LinhaDoOnline, pedidoId: number): Promise<string | null> {
  if (!o.cancelado_por && (await entreguePeloAtendente(db, pedidoId))) return ATENDENTE_JA_ENTREGOU;
  return porqueNaoCancela(o);
}

const esquemaPedido = z.object({ pedidoId: id("Pedido") }).strict();

/** O pedido online, para a gerência conferir antes de cancelar (sem dado pessoal do cliente). */
/** E29 (revisão do PR 399, M1): pedido entregue pelo motoboy não se cancela por aqui. */
const MOTOBOY_JA_ENTREGOU = "O motoboy já entregou este pedido: ele não pode ser cancelado aqui. Se precisar devolver o dinheiro, fale com o financeiro.";
/** O mesmo para o Entregue do atendente (retirada no balcão): a comida já está com o cliente. */
export const ATENDENTE_JA_ENTREGOU = "Este pedido já foi entregue ao cliente: ele não pode ser cancelado aqui. Se precisar devolver o dinheiro, fale com o financeiro.";

export async function verPedidoOnlineParaCancelar(db: Banco, ator: Ator | null, dados: unknown): Promise<PedidoOnlineParaCancelar> {
  const quem = await daUnidade(db, ator, "pagamento_online.devolver", "pedido");
  const d = validar(esquemaPedido, dados);
  const o = await lerOnline(db, d.pedidoId);
  if (!o || o.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido online não encontrado. Confira o número do pedido.");
  const itens = (
    await sql<{ nome: string; quantidade: number; total: number }>`
      SELECT pr.nome, i.quantidade, coalesce(i.total_centavos, 0) AS total FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
      JOIN produto pr ON pr.id = i.produto_id WHERE r.pedido_id = ${d.pedidoId} AND i.removido_em IS NULL ORDER BY i.id`.execute(db)
  ).rows;
  const entreguePeloMotoboy = (await sql`SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'entregue' WHERE e.pedido_id = ${d.pedidoId}`.execute(db)).rows.length > 0;
  const porque = (await porqueNaoCancelaOuEntregue(db, o, d.pedidoId)) ?? (entreguePeloMotoboy ? MOTOBOY_JA_ENTREGOU : (await naEntregaNaRua(db, d.pedidoId)) ? NA_ENTREGA_NA_RUA : null);
  return {
    pedidoId: d.pedidoId,
    forma: o.forma,
    valorCentavos: o.valor_centavos,
    faturaCentavos: o.fatura_centavos,
    pagoEm: o.pago_em ? new Date(o.pago_em).toISOString() : null,
    itens: itens.map((i) => ({ nome: i.nome, quantidade: i.quantidade, totalCentavos: i.total })),
    producao: await producaoDoPedido(db, d.pedidoId),
    podeCancelar: porque === null,
    porqueNao: porque,
    naEntrega: (await sql`SELECT 1 FROM loja_pedido_na_entrega WHERE loja_pedido_id = ${o.loja_pedido_id}`.execute(db)).rows.length > 0,
  };
}

const semControle = (v: string) => !/\p{Cc}/u.test(v);
const esquemaCancelar = z
  .object(
    {
      pedidoId: id("Pedido"),
      motivo: z.string({ error: "Escreva o motivo do cancelamento." }).trim().min(3, "Escreva o motivo do cancelamento.").max(200, "Motivo com no máximo 200 letras.").refine(semControle, "Motivo com caractere inválido."),
      materialServe: z.boolean({ error: "Diga se o material ainda serve (volta ao estoque) ou não (vira perda)." }),
      /**
       * Pagar na entrega (E29 parte 5, H78): o cliente pediu o cancelamento (suspende o pagar na entrega da conta e do telefone
       * até um sócio liberar) ou foi motivo da loja (falta de item, loja fechou: não suspende). Obrigatório nesse pedido.
       */
      aPedidoDoCliente: z.boolean({ error: "Diga se o cancelamento foi a pedido do cliente ou por motivo da loja." }).optional(),
      chave: z.string({ error: "Chave do cancelamento inválida." }).min(8, "Chave do cancelamento inválida.").max(100, "Chave do cancelamento inválida.").refine(semControle, "Chave do cancelamento inválida."),
    },
    { error: "Cancelamento em formato inválido." },
  )
  .strict();

/**
 * O cancelamento feito. `estornoId` e `devolucao`: a devolução do pago online; nulos sem cobrança online (convênio pago
 * pela empresa: só a fatura é desfeita). `faturaDesfeitaCentavos`: a parte da empresa que saiu da fatura.
 */
export type ResultadoDoCancelamentoOnline = {
  pedidoId: number;
  estornoId: number | null;
  repetido: boolean;
  devolucao: DetalheDaDevolucao | null;
  faturaDesfeitaCentavos: number;
};

/**
 * Trava, de uma vez e em ordem de id, os itens do estoque que a devolução do material do pedido pode mexer: os do consumo
 * gravado no envio (o que `devolver`, em pedidos-cancelar.ts, trava item por item) e os das linhas da baixa das rodadas
 * enviadas. Para o cancelamento travar o estoque ANTES da conta do Clube (a ordem de todos os caminhos; ver o comentário
 * "ORDEM DAS TRAVAS" no cancelamento). Depois, as travas de cada item já são desta transação: não esperam ninguém.
 */
async function travarEstoqueDaDevolucao(trx: Banco, pedidoId: number): Promise<void> {
  const consumo = (
    await sql<{ ingrediente_id: number | null; preparo_id: number | null }>`
      SELECT DISTINCT c.ingrediente_id, c.preparo_id FROM pedido_item_consumo c
      JOIN pedido_item i ON i.id = c.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id
      WHERE r.pedido_id = ${pedidoId} AND r.estado = 'enviada' AND c.sem_baixa IS NULL AND c.exata IS NOT NULL`.execute(trx)
  ).rows;
  const doConsumo = consumo.length
    ? await motorDoEstoque.garantirItens(trx, consumo.map((c) => (c.ingrediente_id !== null ? { ingredienteId: c.ingrediente_id } : { preparoId: c.preparo_id! })))
    : [];
  const daBaixa = (
    await sql<{ item_id: number }>`
      SELECT DISTINCT l.item_id FROM estoque_movimento_linha l JOIN pedido_rodada r ON r.movimento_id = l.movimento_id
      WHERE r.pedido_id = ${pedidoId} AND r.estado = 'enviada'`.execute(trx)
  ).rows.map((x) => x.item_id);
  const ids = [...new Set([...doConsumo, ...daBaixa])];
  if (ids.length) await motorDoEstoque.travarItens(trx, ids);
}

/**
 * Cancelar o pedido online PAGO (gerência; fim da H10 da 0057), numa transação, com as travas na ordem da confirmação do
 * provedor (a cobrança online, depois o pedido): a confirmação e o cancelamento ao mesmo tempo nunca se cruzam.
 * - O cancelamento fica gravado (quem, por quê, se o material serve, se a cozinha já tinha começado);
 * - o pagamento vai para "a devolver" (o banco cria a devolução, com o valor pago);
 * - o Pago é estornado sem caixa (o dinheiro não passou por gaveta nenhuma) e a conta reabre (a nota fiscal segue a regra
 *   da conta reaberta, decisão 0048);
 * - cada item enviado é cancelado pela regra de sempre (decisão 0031): o material que serve volta ao estoque num
 *   movimento compensatório; o que não serve vira perda. A cozinha recebe o cancelamento pela outbox;
 * - o pedido fica cancelado.
 * Depois, fora da transação, a devolução é pedida ao provedor na hora (se falhar, o worker tenta de novo).
 * A mesma chave de novo devolve o mesmo cancelamento (dois toques, reenvio).
 */
export async function cancelarPedidoOnlinePago(
  db: Banco,
  ator: Ator | null,
  dados: unknown,
  provedores: ProvedoresOnline | null,
  opcoes: { esperaDoProvedorMs?: number } = {},
): Promise<ResultadoDoCancelamentoOnline> {
  const quem = await daUnidade(db, ator, "pagamento_online.devolver", "pedido");
  const d = validar(esquemaCancelar, dados);
  const feito = await db.transaction().execute(async (trx): Promise<{ estornoId: number | null; repetido: boolean; fatura: number }> => {
    const repetido = async () => {
      const ja = (
        await sql<{ pedido_id: number; estorno: number | null; fatura: number }>`
          SELECT o.pedido_id, e.id AS estorno, o.fatura_centavos AS fatura FROM loja_pedido_cancelamento c JOIN loja_pedido o ON o.id = c.loja_pedido_id
          LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id LEFT JOIN loja_estorno e ON e.loja_pagamento_id = lp.id WHERE c.chave = ${d.chave}`.execute(trx)
      ).rows[0];
      if (ja && ja.pedido_id !== d.pedidoId) throw new ErroDeRegra("conflito", "Esta chave já foi usada em outro cancelamento.");
      return ja ? { estornoId: ja.estorno, repetido: true, fatura: ja.fatura } : null;
    };
    const antes = await repetido();
    if (antes) return antes;
    // 1. A cobrança online primeiro (a mesma ordem da confirmação do provedor), depois o pedido.
    const o = await lerOnline(trx, d.pedidoId, true);
    if (!o || o.unidade_id !== quem.unidadeId) throw new ErroDeRegra("nao_encontrado", "Pedido online não encontrado. Confira o número do pedido.");
    const junto = await repetido();
    if (junto) return junto;
    // Com o pedido travado acima: o Entregue do atendente (que trava o pedido antes e fecha na mesma transação) está gravado
    // por inteiro ou ainda não começou.
    const porque = await porqueNaoCancelaOuEntregue(trx, o, d.pedidoId);
    if (porque) throw new ErroDeRegra("conflito", porque);
    if ((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${d.pedidoId}`.execute(trx)).rows.length) throw new ErroDeRegra("conflito", "Este pedido já foi encerrado.");
    // O motoboy já entregou (E29, revisão do PR 399, M1; o pedido está travado acima): não cancela por aqui. Devolver o dinheiro
    // de um pedido entregue é estorno feito à mão, fora deste caminho.
    if ((await sql`SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'entregue' WHERE e.pedido_id = ${d.pedidoId}`.execute(trx)).rows.length)
      throw new ErroDeRegra("conflito", MOTOBOY_JA_ENTREGOU);
    // Pagar na entrega (E29 parte 5, H70): com o motoboy na rua, não cancela (ele pode já ter recebido sem sinal).
    if (await naEntregaNaRua(trx, d.pedidoId)) throw new ErroDeRegra("conflito", NA_ENTREGA_NA_RUA);
    const producao = await producaoDoPedido(trx, d.pedidoId);
    // Pagar na entrega (H78): quem pediu o cancelamento (o banco exige; a pedido do cliente, a conta fica suspensa).
    const naEntrega = (await sql`SELECT 1 FROM loja_pedido_na_entrega WHERE loja_pedido_id = ${o.loja_pedido_id}`.execute(trx)).rows.length > 0;
    if (naEntrega && d.aPedidoDoCliente === undefined) throw new ErroDeRegra("dados_invalidos", "Diga se o cancelamento foi a pedido do cliente ou por motivo da loja.");
    if (naEntrega)
      await sql`INSERT INTO loja_na_entrega_cancelamento (loja_pedido_id, a_pedido_do_cliente, por) VALUES (${o.loja_pedido_id}, ${d.aPedidoDoCliente!}, ${quem.usuarioId})`.execute(trx);
    // ORDEM DAS TRAVAS (a única de todos os caminhos; revisões dos PRs 737 e 752): a cobrança online, o pedido, os itens do
    // estoque, a fatura do convênio e, por último, a conta do Clube. É a da confirmação do pagamento (tratarPagamentoOnlineNaTrx:
    // a baixa no envio, os pontos no fim) e a do "Pagar" pelo convênio (a reserva, a fatura, e a conta pelos gatilhos). O
    // cancelamento gravado logo abaixo trava a conta (o gatilho que tira os pontos e o presente do pedido); a devolução do
    // material (passo 5) trava os itens do estoque, e a fatura sai depois (passo 7). Com a ordem invertida, este cancelamento e
    // a confirmação ou o "Pagar" de outro pedido da mesma conta se esperavam (impasse 40P01). Por isso, AQUI, antes da conta:
    // os itens do estoque que a devolução vai mexer (de uma vez, em ordem de id, a mesma de todos os caminhos do estoque) e a
    // fatura do convênio (também quando o material não serve).
    if (d.materialServe) await travarEstoqueDaDevolucao(trx, d.pedidoId);
    await travarFaturaDoPedidoOnline(trx, d.pedidoId);
    // 2. O cancelamento gravado (o banco só deixa o pagamento pago ir para a devolução com ele).
    await sql`INSERT INTO loja_pedido_cancelamento (loja_pedido_id, chave, motivo, material_serve, producao, por)
      VALUES (${o.loja_pedido_id}, ${d.chave}, ${d.motivo}, ${d.materialServe}, ${producao}, ${quem.usuarioId})`.execute(trx);
    // 3. O pagamento vai para a devolução (o gatilho cria a devolução com o valor pago). Sem cobrança online (convênio pago
    // pela empresa): não há o que devolver ao cliente.
    if (o.pagamento_id !== null)
      await sql`UPDATE loja_pagamento SET estado = 'estorno_pendente', motivo = 'cancelado_pela_equipe' WHERE id = ${o.pagamento_id} AND estado = 'pago'`.execute(trx);
    // 4. O Pago estornado sem caixa, e a conta reaberta.
    const pago = o.pagamento_id === null ? undefined : (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE loja_pagamento_id = ${o.pagamento_id}`.execute(trx)).rows[0];
    if (pago)
      await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
        VALUES (${pago.id}, NULL, ${d.motivo}, ${quem.usuarioId}, ${quem.usuarioId})`.execute(trx);
    if (await contaQuitada(trx, d.pedidoId))
      await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por)
        VALUES (${d.pedidoId}, 'reaberta', (SELECT total_centavos FROM pedido_conta_evento WHERE pedido_id = ${d.pedidoId} ORDER BY id DESC LIMIT 1), ${quem.usuarioId})`.execute(trx);
    // 5. Cada item enviado, pelo cancelamento de sempre (movimento compensatório quando o material serve). Os Painéis (decisão
    // 0081, seção 5) reconhecem estes cancelamentos como UM "pedido inteiro cancelado" pela chave `loja-online-<pedido
    // online>-<item>` (paineis.ts, `linhasCanceladas`): mudar a chave muda lá também.
    const itens = (
      await sql<{ id: number; quantidade: number; rodada_id: number; movimento_id: string | null; produto: string; cancelado: number; devolvido: number }>`
        SELECT i.id, i.quantidade, i.rodada_id, r.movimento_id::text AS movimento_id, pr.nome AS produto,
          (SELECT coalesce(sum(c.quantidade), 0)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id) AS cancelado,
          (SELECT coalesce(sum(c.quantidade), 0)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id AND c.material_serve) AS devolvido
        FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto pr ON pr.id = i.produto_id
        WHERE r.pedido_id = ${d.pedidoId} AND r.estado = 'enviada' AND i.removido_em IS NULL ORDER BY i.id`.execute(trx)
    ).rows;
    for (const i of itens) {
      const resta = i.quantidade - i.cancelado;
      if (resta <= 0) continue;
      await cancelarItemNaTrx(trx, quem, quem.unidadeId, d.pedidoId, i, resta, { materialServe: d.materialServe, motivo: d.motivo, motivoTipo: "outro", chave: `loja-online-${o.loja_pedido_id}-${i.id}` }, "pagamento_online.devolver");
    }
    // 6. Reserva que ainda exista (não deveria: o pago já converteu) é solta; o pedido fica cancelado.
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
      SELECT r.id, 'solta', ${quem.usuarioId}::int FROM estoque_reserva r JOIN pedido_rodada x ON x.id = r.rodada_id
      WHERE x.pedido_id = ${d.pedidoId} AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(trx);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${d.pedidoId}, 'cancelado', ${quem.usuarioId})`.execute(trx);
    // 7. A parte da empresa sai da fatura (convênio; decisão 0059): estorno sem caixa, por quem cancelou, com o motivo.
    const fatura = (await desfazerFaturaDoPedidoOnline(trx, d.pedidoId, quem.usuarioId, d.motivo)) ? o.fatura_centavos : 0;
    const estornoId = o.pagamento_id === null ? null : (await sql<{ id: number }>`SELECT id FROM loja_estorno WHERE loja_pagamento_id = ${o.pagamento_id}`.execute(trx)).rows[0]!.id;
    await sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('loja_online.cancelado', 'loja_pedido', ${String(o.loja_pedido_id)},
      ${JSON.stringify({ pedidoId: d.pedidoId, estornoId, valorCentavos: o.valor_centavos, faturaCentavos: fatura, producao, materialServe: d.materialServe })}::jsonb)`.execute(trx);
    await auditar(trx, {
      usuarioId: quem.usuarioId,
      acao: "pagamento_online.devolver",
      resultado: "permitido",
      alvoTipo: "pedido",
      alvoId: d.pedidoId,
      detalhes: {
        operacao: "cancelar_pedido_online",
        estornoId,
        valorCentavos: o.valor_centavos,
        faturaCentavos: fatura,
        forma: o.forma,
        motivo: d.motivo,
        materialServe: d.materialServe,
        producao,
        // Pagar na entrega (H78; revisão do PR 414, 3ª rodada): quem pediu o cancelamento fica também na auditoria.
        ...(naEntrega ? { aPedidoDoCliente: d.aPedidoDoCliente } : {}),
      },
      ip: quem.ip,
    });
    return { estornoId, repetido: false, fatura };
  });
  // Fora da transação: pede a devolução ao provedor agora (falhou: o worker tenta de novo, com espera crescente).
  if (provedores && !feito.repetido && feito.estornoId !== null)
    await processarUmaDevolucao(db, feito.estornoId, provedores, { forcar: true, origem: "pessoa", por: quem.usuarioId, esperaDoProvedorMs: opcoes.esperaDoProvedorMs }).catch((e: unknown) =>
      console.error(JSON.stringify({ nivel: "erro", mensagem: "falha ao pedir a devolução logo depois do cancelamento", estornoId: feito.estornoId, erro: codigoDoErro(e) })),
    );
  return {
    pedidoId: d.pedidoId,
    estornoId: feito.estornoId,
    repetido: feito.repetido,
    devolucao: feito.estornoId === null ? null : await detalhe(db, quem, feito.estornoId),
    faturaDesfeitaCentavos: feito.fatura,
  };
}
