/**
 * O envio do aviso "Senha 047 pronta" pelo Acompanhe (plano da senha, PR 10; S6 e D8; migração 0173). Só o WORKER usa (fora do
 * `index.ts`, como os outros envios: a loja e a gestão não carregam a biblioteca nem a chave privada). O mesmo Web Push e o
 * mesmo par de chaves VAPID dos avisos da loja (decisão 0071).
 *
 * Cada volta:
 * 1. encerra as inscrições cujo pedido terminou (fechado ou cancelado) ou cujo link venceu (o dia da senha, no fuso da unidade)
 *    e esvazia os dados do aparelho de toda inscrição terminada (endereço, chaves e o resumo do endereço: LGPD);
 * 2. para cada pedido com inscrição ativa e sem aviso, LÊ a situação com a MESMA conta da página (`situacaoNoAcompanhe`):
 *    pronto, cria o aviso de cada inscrição (UM por inscrição: chave única no banco, então o evento repetido, duas voltas,
 *    reinício e dois workers não repetem); entregue ou cancelado antes de ficar pronto, encerra sem aviso;
 * 3. manda os pendentes (pegos com SKIP LOCKED). Na hora de mandar, confere de novo a situação: a cozinha desfez o "pronto",
 *    o aviso vira "superado" (não sai; quando ficar pronto de novo, nasce outro, uma vez só); já entregue, também não sai. 2xx:
 *    enviado e a inscrição termina ("avisado"), já limpa; 404/410: a inscrição termina; outro erro: nova tentativa (15 s,
 *    1 min, 5 min), até `TENTATIVAS_DA_SENHA`; passou de 15 min, "vencido" (a pessoa já viu na TV ou foi chamada). No
 *    "desistiu" e no "vencido" a inscrição também termina ("nao_entregue") e perde os dados do aparelho.
 *    401/403 NÃO encerra (o alerta da chave recusada já vem dos avisos da loja, que usam o mesmo par): conta como falha.
 * Nunca propaganda: o conteúdo é fixo (só a senha) e nasce só do "pronto" de um pedido em que a pessoa tocou "Avisar".
 * Nada do endereço, das chaves ou do conteúdo vai para o log. RC-01: só grava nas duas tabelas dos avisos da senha.
 */
import { sql, type Banco } from "@erp/banco";
import { situacaoNoAcompanhe } from "./acompanhe";
import { textoDoAvisoDaSenha } from "./acompanhe-comum";
import { esperaDepoisDaTentativa, mandarAoCelular, montarPedidoDePush, PEGO_POR_S, type Enviar, type Parar } from "./envio-ao-celular";
import { endpointPermitido, type ChavesDoWebPush } from "./loja-avisos";
import { TITULO_DO_AVISO, type ConteudoDoAviso } from "./loja-avisos-comum";
import { textoDaSenha } from "./pedidos-comum";

export const TENTATIVAS_DA_SENHA = 4;
const ESPERAS_S = [15, 60, 300] as const;
/** O servidor de push guarda o aviso para o aparelho desligado por 15 min; depois disso o aviso perdeu a graça. */
export const VALIDADE_DO_AVISO_DA_SENHA_S = 900;

type Fim = "fechado" | "cancelado" | null;

/** O conteúdo (cifrado para o aparelho): o mesmo formato dos avisos da loja, que o service worker já mostra. Só a senha. */
export function conteudoDoAvisoDaSenha(p: { ref: string; numero: number }): ConteudoDoAviso {
  return { titulo: TITULO_DO_AVISO, texto: textoDoAvisoDaSenha(textoDaSenha(p.numero)), etapa: "pronto", ref: p.ref, conta: false, etiqueta: `${p.ref}:senha` };
}

/** O pedido HTTP do aviso (cifrado para o aparelho e assinado com a chave do servidor), urgente. */
export function montarAvisoDaSenha(chaves: ChavesDoWebPush, p: { endpoint: string; p256dh: string; auth: string }, conteudo: ConteudoDoAviso) {
  return montarPedidoDePush(chaves, p, conteudo, { validadeS: VALIDADE_DO_AVISO_DA_SENHA_S, urgencia: "high", topico: conteudo.ref.replace(/-/g, "") });
}

/** Encerra as inscrições do pedido que terminou ou do link que venceu e esvazia os dados do aparelho das terminadas. */
export async function encerrarAvisosDaSenha(db: Banco): Promise<{ encerradas: number; limpas: number }> {
  const e = await sql`
    UPDATE acompanhe_aviso_inscricao i SET fim_em = clock_timestamp(),
      fim_motivo = CASE WHEN EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = i.pedido_id) THEN 'pedido_terminou' ELSE 'venceu' END
    WHERE i.fim_em IS NULL
      AND (EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = i.pedido_id) OR NOT pedido_acompanhe_vale(i.pedido_id, now()))`.execute(db);
  // O aviso que ainda não saiu de uma inscrição terminada não sai mais.
  await sql`
    UPDATE acompanhe_aviso_envio x SET situacao = 'superado', terminado_em = clock_timestamp()
    WHERE x.situacao = 'pendente' AND EXISTS (SELECT 1 FROM acompanhe_aviso_inscricao i WHERE i.id = x.inscricao_id AND i.fim_em IS NOT NULL)`.execute(db);
  const l = await sql`
    UPDATE acompanhe_aviso_inscricao SET endpoint = NULL, p256dh = NULL, auth = NULL, endpoint_resumo = NULL, limpa_em = clock_timestamp()
    WHERE fim_em IS NOT NULL AND limpa_em IS NULL`.execute(db);
  return { encerradas: Number(e.numAffectedRows ?? 0), limpas: Number(l.numAffectedRows ?? 0) };
}

const terminarInscricoes = (db: Banco, pedidoId: number, motivo: "pedido_terminou") =>
  sql`UPDATE acompanhe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = ${motivo} WHERE pedido_id = ${pedidoId} AND fim_em IS NULL`.execute(db);

/** Cria o aviso das inscrições cujo pedido ficou pronto (um por inscrição). */
export async function prepararAvisosDaSenha(db: Banco, limite = 200): Promise<{ criados: number; terminadas: number }> {
  const r = { criados: 0, terminadas: 0 };
  const pedidos = (
    await sql<{ pedido_id: number; unidade_id: number; fim: Fim }>`
      SELECT DISTINCT i.pedido_id, p.unidade_id, f.situacao AS fim
      FROM acompanhe_aviso_inscricao i JOIN pedido p ON p.id = i.pedido_id LEFT JOIN pedido_fim f ON f.pedido_id = i.pedido_id
      WHERE i.fim_em IS NULL
        AND NOT EXISTS (SELECT 1 FROM acompanhe_aviso_envio x WHERE x.inscricao_id = i.id AND x.situacao <> 'superado')
      ORDER BY i.pedido_id LIMIT ${limite}`.execute(db)
  ).rows;
  for (const o of pedidos) {
    const { situacao } = await situacaoNoAcompanhe(db, { pedidoId: o.pedido_id, unidadeId: o.unidade_id, fim: o.fim });
    if (situacao === "pronto") {
      const c = await sql`
        INSERT INTO acompanhe_aviso_envio (inscricao_id)
        SELECT i.id FROM acompanhe_aviso_inscricao i WHERE i.pedido_id = ${o.pedido_id} AND i.fim_em IS NULL
        ON CONFLICT (inscricao_id) WHERE situacao <> 'superado' DO NOTHING`.execute(db);
      r.criados += Number(c.numAffectedRows ?? 0);
    } else if (situacao === "entregue" || situacao === "cancelado") {
      // Entregue (ou cancelado) sem ter passado pelo "pronto" nesta leitura: não há mais o que avisar.
      r.terminadas += Number((await terminarInscricoes(db, o.pedido_id, "pedido_terminou")).numAffectedRows ?? 0);
    }
  }
  return r;
}

type Pego = { id: number; inscricao_id: number; tentativas: number; ref: string; endpoint: string; p256dh: string; auth: string; pedido_id: number; unidade_id: number; fim: Fim; numero: number };

export type ResultadoDaSenha = { encerradas: number; limpas: number; criados: number; terminadas: number; enviados: number; falhas: number; recusados: number; desistiu: number; vencidos: number; voltaram: number };

/** Uma volta do worker do aviso da senha. Sem chaves (avisos desligados): só encerra e limpa. */
export async function rodarAvisosDaSenha(db: Banco, chaves: ChavesDoWebPush | null, opcoes: { enviar?: Enviar; parar?: Parar } = {}): Promise<ResultadoDaSenha> {
  const r: ResultadoDaSenha = { ...(await encerrarAvisosDaSenha(db)), criados: 0, terminadas: 0, enviados: 0, falhas: 0, recusados: 0, desistiu: 0, vencidos: 0, voltaram: 0 };
  if (!chaves) return r;
  Object.assign(r, await prepararAvisosDaSenha(db));
  // O aviso que passou da validade não sai mais. A inscrição dele termina junto ("nao_entregue", revisão do PR 684, L1): sem
  // isso, os dados do aparelho ficavam guardados até o fim do pedido, e o worker nem olhava mais o pedido.
  const vencidos = await sql<{ n: number }>`
    WITH v AS (
      UPDATE acompanhe_aviso_envio SET situacao = 'vencido', terminado_em = clock_timestamp()
      WHERE situacao = 'pendente' AND criado_em <= now() - make_interval(secs => ${VALIDADE_DO_AVISO_DA_SENHA_S})
      RETURNING inscricao_id),
    f AS (
      UPDATE acompanhe_aviso_inscricao i SET fim_em = clock_timestamp(), fim_motivo = 'nao_entregue'
      WHERE i.id IN (SELECT inscricao_id FROM v) AND i.fim_em IS NULL)
    SELECT count(*)::int AS n FROM v`.execute(db);
  r.vencidos = vencidos.rows[0]?.n ?? 0;
  // Os da vez são escolhidos antes e PEGOS um a um (mais uma tentativa, e a próxima vez daqui a PEGO_POR_S: se este worker cair,
  // outro tenta depois). Dois workers não pegam o mesmo (a trava, e a vez conferida de novo ao pegar).
  const naVez = sql`
          FROM acompanhe_aviso_envio y JOIN acompanhe_aviso_inscricao i ON i.id = y.inscricao_id
          WHERE y.situacao = 'pendente' AND y.proxima_em <= clock_timestamp() AND y.tentativas < 20 AND i.fim_em IS NULL`;
  const daVez = (await sql<{ id: number }>`SELECT v.id FROM (SELECT y.id ${naVez} ORDER BY y.proxima_em, y.id LIMIT 50) v ORDER BY v.id`.execute(db)).rows;
  const pegar = async (id: number) =>
    (
      await sql<Pego>`
        WITH pegos AS (
          UPDATE acompanhe_aviso_envio x SET tentativas = x.tentativas + 1, proxima_em = clock_timestamp() + make_interval(secs => ${PEGO_POR_S})
          WHERE x.id IN (SELECT y.id ${naVez} AND y.id = ${id} FOR UPDATE OF y SKIP LOCKED)
          RETURNING x.id, x.inscricao_id, x.tentativas)
        SELECT pg.id, pg.inscricao_id, pg.tentativas, i.ref, i.endpoint, i.p256dh, i.auth, i.pedido_id, p.unidade_id, f.situacao AS fim, s.numero
        FROM pegos pg JOIN acompanhe_aviso_inscricao i ON i.id = pg.inscricao_id JOIN pedido p ON p.id = i.pedido_id
          JOIN pedido_senha s ON s.pedido_id = i.pedido_id LEFT JOIN pedido_fim f ON f.pedido_id = i.pedido_id`.execute(db)
    ).rows[0];
  for (const { id } of daVez) {
    if (opcoes.parar?.()) break;
    const a = await pegar(id);
    if (!a) continue;
    const terminar = (situacao: "enviado" | "sem_inscricao" | "desistiu" | "superado", resposta: number | null) =>
      sql`UPDATE acompanhe_aviso_envio SET situacao = ${situacao}, resposta = ${resposta}, terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    const fimDaInscricao = (motivo: "avisado" | "servidor_recusou" | "pedido_terminou" | "nao_entregue") =>
      sql`UPDATE acompanhe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = ${motivo} WHERE id = ${a.inscricao_id} AND fim_em IS NULL`.execute(db);
    // Defesa: um endereço fora da lista (gravado por fora da loja) nunca recebe nada.
    if (!endpointPermitido(a.endpoint)) {
      await fimDaInscricao("servidor_recusou");
      await terminar("desistiu", 0);
      r.desistiu++;
      continue;
    }
    // A cozinha desfez o "pronto" (o aviso não sai; quando ficar pronto de novo, nasce outro) ou o pedido já foi entregue.
    const { situacao } = await situacaoNoAcompanhe(db, { pedidoId: a.pedido_id, unidadeId: a.unidade_id, fim: a.fim });
    if (situacao !== "pronto") {
      await terminar("superado", null);
      if (situacao === "entregue" || situacao === "cancelado") await fimDaInscricao("pedido_terminou");
      r.voltaram++;
      continue;
    }
    const status = await mandarAoCelular(() => montarAvisoDaSenha(chaves, a, conteudoDoAvisoDaSenha(a)), opcoes.enviar);
    if (status >= 200 && status < 300) {
      await terminar("enviado", status);
      // Avisado: a inscrição termina e os dados do aparelho saem (na limpeza do fim da volta).
      await fimDaInscricao("avisado");
      r.enviados++;
    } else if (status === 404 || status === 410) {
      await fimDaInscricao("servidor_recusou");
      await terminar("sem_inscricao", status);
      r.recusados++;
    } else if (a.tentativas >= TENTATIVAS_DA_SENHA) {
      await terminar("desistiu", status);
      // O aviso não vai sair mais: a inscrição termina e os dados do aparelho saem (revisão do PR 684, L1).
      await fimDaInscricao("nao_entregue");
      r.desistiu++;
    } else {
      const espera = esperaDepoisDaTentativa(ESPERAS_S, a.tentativas);
      await sql`UPDATE acompanhe_aviso_envio SET resposta = ${status}, proxima_em = clock_timestamp() + make_interval(secs => ${espera}) WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.falhas++;
    }
  }
  // As que terminaram nesta volta (avisadas, recusadas, não entregues) já saem limpas.
  const depois = await encerrarAvisosDaSenha(db);
  r.encerradas += depois.encerradas;
  r.limpas += depois.limpas;
  return r;
}
