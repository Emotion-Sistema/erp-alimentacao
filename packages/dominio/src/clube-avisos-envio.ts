// Os tipos da biblioteca (ela não traz): referência direta, porque o worker compila este arquivo sem a pasta inteira.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./web-push.d.ts" />
/**
 * O envio das notificações do Clube (parte 6b da decisão 0072; migração 0108): as campanhas que um sócio enviou e, quando o
 * jurídico liberar, o aviso antes de vencer os pontos. Só o WORKER usa (fora do `index.ts`, como `loja-avisos-envio.ts`:
 * a loja e a gestão não carregam a biblioteca nem recebem a chave privada). O mesmo Web Push da decisão 0071: cifra e
 * assinatura da biblioteca `web-push`; o envio é nosso, sem redirecionamento, com tempo máximo, só para os servidores de push
 * conhecidos.
 * - A cada volta: encerra as inscrições cuja sessão acabou ou cuja conta não recebe mais ofertas, cancela os avisos que não
 *   valem mais (chave geral desligada, aparelho que parou, a pessoa desligou as ofertas), limpa os dados dos aparelhos que
 *   pararam, cria os avisos de vencimento (só com a chave ligada, travada até o jurídico) e manda os pendentes.
 * - Respostas: 2xx, enviado; 404/410, a inscrição terminou ("servidor_recusou"); o resto, nova tentativa (15 s, 1 min, 5 min)
 *   até 3; depois, "desistiu". Sem a lógica da prova da chave da 0071: quem alerta a operação sobre a chave recusada são os
 *   avisos do pedido (o mesmo par de chaves).
 * - Nada do endereço, das chaves, do código de descadastro ou do texto vai para o log.
 */
import { createHash } from "node:crypto";
import { generateRequestDetails } from "web-push";
import { sql, type Banco } from "@erp/banco";
import { PROCESSO_DAS_OFERTAS, textoDoVencimento, TITULO_DAS_OFERTAS, type ConteudoDaOferta } from "./clube-campanhas-comum";
import { FUSO_DA_LOJA } from "./fuso-da-loja";
import { endpointPermitido, type ChavesDoWebPush } from "./loja-avisos";
import type { Enviar, Parar } from "./loja-avisos-envio";

export const TENTATIVAS_DAS_OFERTAS = 3;
export const ESPERA_DAS_OFERTAS_S = [15, 60, 300] as const;
/** A campanha vale 24 horas no servidor de push (o aparelho desligado mais que isso não recebe oferta velha). */
export const VALIDADE_DA_OFERTA_S = 24 * 3600;
const PEGO_POR_S = 120;
const TEMPO_DO_ENVIO_MS = 10_000;

const enviarDeVerdade: Enviar = async (url, init) => {
  const r = await fetch(url, init);
  await r.body?.cancel().catch(() => undefined);
  return { status: r.status };
};

/** O "topic" do Web Push, fixo por aviso: até 32 letras do alfabeto da base64 para endereço (RFC 8030). */
export const topicoDoAviso = (id: string) => createHash("sha256").update(`clube-aviso:${id}`).digest("base64url").slice(0, 32);

/** O dia (DD/MM) no relógio da loja. */
const diaNaLoja = (d: Date, fuso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, day: "2-digit", month: "2-digit" }).format(d);

/** O conteúdo cifrado para o aparelho: o título e o texto (nada da pessoa), a etiqueta e o código do descadastro. */
export function conteudoDaOferta(a: { id: string; tipo: "campanha" | "vencimento"; titulo: string | null; texto: string | null; pontos: number | null; vence_em: Date | null; descadastro: string }, fuso: string): ConteudoDaOferta {
  if (a.tipo === "campanha") return { tipo: "clube", titulo: a.titulo ?? TITULO_DAS_OFERTAS, texto: a.texto ?? "", etiqueta: `clube:${a.id}`, parar: a.descadastro };
  return { tipo: "clube", titulo: TITULO_DAS_OFERTAS, texto: textoDoVencimento(a.pontos ?? 0, diaNaLoja(a.vence_em ?? new Date(), fuso)), etiqueta: `clube:vencimento:${a.id}`, parar: a.descadastro };
}

/** Encerra o que não vale mais e limpa os dados dos aparelhos que pararam (só relê quem ainda tem os dados: a já limpa tem fim). */
export async function limparOfertasDoClube(db: Banco): Promise<{ encerradas: number; canceladas: number; limpas: number }> {
  const encerradas = await sql`
    INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo)
    SELECT i.id, CASE WHEN EXISTS (SELECT 1 FROM cliente_sessao s WHERE s.id = i.sessao_id AND s.encerrada_em IS NULL AND s.expira_em > now()) THEN 'ofertas_desligadas' ELSE 'saiu_da_conta' END
    FROM clube_ofertas_inscricao i
    WHERE i.limpa_em IS NULL AND NOT EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)
      AND (NOT clube_ofertas_inscricao_ativa(i.id) OR NOT clube_recebe_ofertas(i.conta_id))
    ON CONFLICT DO NOTHING`.execute(db);
  const canceladas = await sql`
    UPDATE clube_aviso_envio e SET situacao = 'cancelado', terminado_em = clock_timestamp()
    WHERE e.situacao = 'pendente'
      AND (EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = e.inscricao_id)
           OR (e.tipo = 'campanha' AND NOT clube_chave_ligada('campanhas'))
           -- O Clube desligado não manda nada (revisão do PR 412, B5).
           OR NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false)
           -- Aviso velho não sai (revisão do PR 412, M1): o que não saiu em 24 horas (a mesma validade no servidor de push)
           -- é cancelado, nunca enviado dias depois.
           OR e.criado_em < now() - make_interval(secs => ${VALIDADE_DA_OFERTA_S})
           -- A campanha é do dia (H148): a que ainda não saiu quando o dia da loja virou é cancelada ("Hoje..." não chega na
           -- manhã seguinte).
           OR (e.tipo = 'campanha' AND NOT clube_campanha_do_dia(e.campanha_id, e.criado_em))
           OR (e.tipo = 'vencimento' AND NOT clube_chave_ligada('aviso_vencimento')))`.execute(db);
  const limpas = await sql`
    UPDATE clube_ofertas_inscricao i SET endpoint = NULL, p256dh = NULL, auth = NULL, limpa_em = clock_timestamp()
    WHERE i.limpa_em IS NULL AND EXISTS (SELECT 1 FROM clube_ofertas_inscricao_fim f WHERE f.inscricao_id = i.id)`.execute(db);
  return { encerradas: Number(encerradas.numAffectedRows ?? 0), canceladas: Number(canceladas.numAffectedRows ?? 0), limpas: Number(limpas.numAffectedRows ?? 0) };
}

type Pego = {
  id: string;
  tipo: "campanha" | "vencimento";
  tentativas: number;
  titulo: string | null;
  texto: string | null;
  pontos: number | null;
  vence_em: Date | null;
  descadastro: string;
  inscricao_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

/** Manda os avisos pendentes do Clube que chegaram na hora (no máximo `limite` por volta). */
export async function enviarOfertasPendentes(db: Banco, chaves: ChavesDoWebPush, opcoes: { enviar?: Enviar; limite?: number; parar?: Parar } = {}) {
  const enviar = opcoes.enviar ?? enviarDeVerdade;
  const r = { enviados: 0, falhas: 0, recusados: 0, desistiu: 0 };
  const fuso = (await sql<{ f: string }>`SELECT ${FUSO_DA_LOJA} AS f`.execute(db)).rows[0]!.f;
  // Pega (mais uma tentativa e a próxima vez daqui a 2 min): só o que vale agora (o aparelho ativo, quem recebe ofertas, a
  // chave do tipo ligada). Dois workers não pegam o mesmo (SKIP LOCKED).
  const pegos = (
    await sql<Pego>`
      WITH pegos AS (
        UPDATE clube_aviso_envio e SET tentativas = e.tentativas + 1, proxima_em = clock_timestamp() + make_interval(secs => ${PEGO_POR_S})
        WHERE e.id IN (
          SELECT x.id FROM clube_aviso_envio x
          WHERE x.situacao = 'pendente' AND x.proxima_em <= clock_timestamp() AND x.tentativas < 20
            AND x.criado_em >= now() - make_interval(secs => ${VALIDADE_DA_OFERTA_S})
            AND clube_ofertas_inscricao_ativa(x.inscricao_id) AND clube_recebe_ofertas(x.conta_id)
            AND clube_chave_ligada(CASE x.tipo WHEN 'campanha' THEN 'campanhas' ELSE 'aviso_vencimento' END)
            -- O Clube ligado (B5) e, na campanha, a casa aberta agora (M1): com a casa fechada o aviso espera (e vence em 24 h).
            AND coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false)
            AND (x.tipo <> 'campanha' OR unidade_aberta_em((SELECT c.unidade_id FROM clube_campanha c WHERE c.id = x.campanha_id), clock_timestamp()))
            AND (x.tipo <> 'campanha' OR clube_campanha_do_dia(x.campanha_id, x.criado_em))
          ORDER BY x.proxima_em, x.id LIMIT ${opcoes.limite ?? 100}
          FOR UPDATE OF x SKIP LOCKED)
        RETURNING e.id, e.tipo, e.tentativas, e.campanha_id, e.pontos, e.vence_em, e.descadastro, e.inscricao_id)
      SELECT pg.id, pg.tipo, pg.tentativas, c.titulo, c.texto, pg.pontos, pg.vence_em, pg.descadastro, pg.inscricao_id, i.endpoint, i.p256dh, i.auth
      FROM pegos pg JOIN clube_ofertas_inscricao i ON i.id = pg.inscricao_id LEFT JOIN clube_campanha c ON c.id = pg.campanha_id
      ORDER BY pg.id`.execute(db)
  ).rows;
  for (const a of pegos) {
    if (opcoes.parar?.()) break;
    const terminar = (situacao: "enviado" | "sem_inscricao" | "desistiu", resposta: number) =>
      sql`UPDATE clube_aviso_envio SET situacao = ${situacao}, resposta = ${resposta}, terminado_em = clock_timestamp() WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
    // Já tentou o bastante (um worker que caiu no meio, B1): desiste sem mandar de novo.
    if (a.tentativas > TENTATIVAS_DAS_OFERTAS) {
      await terminar("desistiu", 0);
      r.desistiu++;
      continue;
    }
    if (!endpointPermitido(a.endpoint)) {
      await sql`INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo) VALUES (${a.inscricao_id}, 'servidor_recusou') ON CONFLICT DO NOTHING`.execute(db);
      await terminar("desistiu", 0);
      r.desistiu++;
      continue;
    }
    let status: number;
    try {
      const conteudo = conteudoDaOferta(a, fuso);
      const pedido = generateRequestDetails({ endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } }, JSON.stringify(conteudo), {
        vapidDetails: { subject: chaves.contato, publicKey: chaves.publica, privateKey: chaves.privada },
        TTL: VALIDADE_DA_OFERTA_S,
        urgency: "low",
        // Fixo por aviso (B1): se o mesmo aviso sair duas vezes, o servidor de push troca o primeiro pelo segundo.
        topic: topicoDoAviso(a.id),
        contentEncoding: "aes128gcm",
      });
      const headers = Object.fromEntries(Object.entries(pedido.headers).map(([k, v]) => [k, String(v)]));
      status = (await enviar(pedido.endpoint, { method: "POST", headers, body: pedido.body ? new Uint8Array(pedido.body) : null, redirect: "manual", signal: AbortSignal.timeout(TEMPO_DO_ENVIO_MS) })).status;
    } catch {
      status = 0;
    }
    if (status >= 200 && status < 300) {
      await terminar("enviado", status);
      r.enviados++;
    } else if (status === 404 || status === 410) {
      await sql`INSERT INTO clube_ofertas_inscricao_fim (inscricao_id, motivo) VALUES (${a.inscricao_id}, 'servidor_recusou') ON CONFLICT DO NOTHING`.execute(db);
      await terminar("sem_inscricao", status);
      r.recusados++;
    } else if (a.tentativas >= TENTATIVAS_DAS_OFERTAS) {
      await terminar("desistiu", status);
      r.desistiu++;
    } else {
      const espera = ESPERA_DAS_OFERTAS_S[Math.min(a.tentativas, ESPERA_DAS_OFERTAS_S.length) - 1] ?? ESPERA_DAS_OFERTAS_S[0];
      await sql`UPDATE clube_aviso_envio SET resposta = ${status}, proxima_em = clock_timestamp() + make_interval(secs => ${espera}) WHERE id = ${a.id} AND situacao = 'pendente'`.execute(db);
      r.falhas++;
    }
  }
  return r;
}

/**
 * Uma volta do worker para o Clube (a cada 5 s, num temporizador só dela): limpa, cria os avisos de vencimento (só com a
 * chave, travada até o jurídico) e manda os pendentes. Sem as chaves do Web Push, só limpa.
 */
export async function rodarOfertasDoClube(db: Banco, chaves: ChavesDoWebPush | null, opcoes: { enviar?: Enviar; parar?: Parar } = {}) {
  const limpeza = await limparOfertasDoClube(db);
  if (!chaves) return { ...limpeza, vencimento: 0, enviados: 0, falhas: 0, recusados: 0, desistiu: 0 };
  // As chaves estão aqui: a gestão pode deixar o sócio enviar (revisão do PR 412, M1).
  await sql`
    INSERT INTO processo_batimento (processo, iniciado_em, batida_em) VALUES (${PROCESSO_DAS_OFERTAS}, clock_timestamp(), clock_timestamp())
    ON CONFLICT (processo) DO UPDATE SET batida_em = excluded.batida_em`.execute(db);
  const vencimento = (await sql<{ n: number }>`SELECT clube_avisos_de_vencimento() AS n`.execute(db)).rows[0]!.n;
  const envio = await enviarOfertasPendentes(db, chaves, opcoes);
  const depois = await limparOfertasDoClube(db);
  return { encerradas: limpeza.encerradas + depois.encerradas, canceladas: limpeza.canceladas + depois.canceladas, limpas: limpeza.limpas + depois.limpas, vencimento, ...envio };
}
