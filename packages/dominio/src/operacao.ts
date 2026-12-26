/**
 * Saúde da operação (E22, decisão 0049): o que mantém o sistema de pé e recuperável.
 *
 * - Batimento: o worker grava a cada 15 s que o laço da entrega à produção está girando (migração 0066).
 * - Saúde do banco: idade da última batida, o evento da outbox esperando há mais tempo e o arquivamento do WAL
 *   (pg_stat_archiver). A rota /api/saude mostra só "ok/parado/atrasada", sem números (é pública).
 * - Fatos do servidor: o vigia (infra/backup/vigia.sh, timer do systemd a cada 5 min) junta o que só o servidor sabe
 *   (backup no destino, WAL esperando para sair, disco, contêiner do worker) e chama `vigiarOperacao`.
 * - Alertas: para os sócios, o gerente geral, o administrador e o programador (CARGOS_DA_OPERACAO), pela central de alertas da gestão (o que o sistema já tem). Cada
 *   problema alerta uma vez e repete a cada 6 h enquanto durar; quando volta ao normal, um aviso informativo.
 *
 * Limites são hipóteses da decisão 0049 (H6), em LIMITES_DA_OPERACAO.
 */
import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { criarAlerta, type Prioridade } from "./avisos";
import { CONSUMIDOR_DA_PRODUCAO, JANELA_HORAS } from "./producao-entrega";
import type { Cargo } from "./permissoes";

export const PROCESSO_WORKER = "worker";
/** De quanto em quanto tempo o worker grava o batimento. */
export const BATIDA_A_CADA_MS = 15_000;

/** Hipóteses da decisão 0049 (H6). */
export const LIMITES_DA_OPERACAO = {
  /** Sem batida do worker há mais que isto: parado ou travado (8 batidas perdidas). */
  workerParadoSegundos: 120,
  /** Evento da outbox esperando há mais que isto (a meta do RC-01 é 3 s; 2 min é travado, não lento). */
  outboxAtrasadaSegundos: 120,
  /** Último backup (completo ou diferencial) terminado há mais que isto: o diário falhou. */
  backupHoras: 26,
  /** Último backup completo há mais que isto: o semanal falhou. */
  completoDias: 8,
  /** WAL esperando para ir ao destino há mais que isto (a meta de perda é 15 min). */
  walMinutos: 10,
  discoAtencaoPorcento: 85,
  discoUrgentePorcento: 95,
  /** Problema que continua alerta de novo depois deste tempo. */
  repetirHoras: 6,
} as const;
export type LimitesDaOperacao = { [K in keyof typeof LIMITES_DA_OPERACAO]: number };

/**
 * Quem recebe os alertas da operação: os sócios (dono), o gerente geral e o administrador (decisão 0049, H7) e o
 * programador, o responsável técnico pelo sistema (HIPÓTESE de 18/12/2026, decisão 0011: worker parado, backup e disco
 * são o trabalho dele).
 */
export const CARGOS_DA_OPERACAO: readonly Cargo[] = ["dono", "gerente_geral", "administrador", "programador"];

export async function baterCoracao(db: Banco, processo: string, iniciadoEm: Date, versao?: string | null): Promise<void> {
  const v = versao && /^[0-9a-f]{40}$/.test(versao) ? versao : null;
  await sql`
    INSERT INTO processo_batimento (processo, iniciado_em, batida_em, versao) VALUES (${processo}, ${iniciadoEm}, clock_timestamp(), ${v})
    ON CONFLICT (processo) DO UPDATE SET iniciado_em = excluded.iniciado_em, batida_em = excluded.batida_em, versao = excluded.versao`.execute(db);
}

export type SaudeDoBanco = {
  /** Segundos desde a última batida do worker; nulo = nunca bateu. */
  workerBatidaSegundos: number | null;
  /** Idade (s) do evento da outbox esperando há mais tempo; nulo = nada esperando. */
  outboxAtrasoSegundos: number | null;
  /** Arquivamento do WAL visto pelo próprio PostgreSQL (pg_stat_archiver). */
  arquivador: { ligado: boolean; falhas: number; ultimoOkSegundos: number | null; ultimaFalhaSegundos: number | null };
};

const segundos = (v: string | number | null): number | null => (v === null ? null : Math.max(0, Math.round(Number(v))));

export async function saudeDoBanco(db: Banco): Promise<SaudeDoBanco> {
  const r = (
    await sql<{ batida: string | null; outbox: string | null; arquivo_ligado: boolean; falhas: string; ok: string | null; falha: string | null }>`
      SELECT
        (SELECT extract(epoch FROM clock_timestamp() - batida_em) FROM processo_batimento WHERE processo = ${PROCESSO_WORKER}) AS batida,
        extract(epoch FROM clock_timestamp() - least(
          -- O mesmo que a entrega à produção procura (producao-entrega.ts): ticket criado na janela e não tratado.
          (SELECT min(e.criado_em) FROM outbox_evento e
            WHERE e.tipo = 'producao.ticket_criado' AND e.criado_em > now() - make_interval(hours => ${JANELA_HORAS})
              AND (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = ${CONSUMIDOR_DA_PRODUCAO} AND t.evento_id = e.id LIMIT 1) IS NULL),
          -- O mesmo que o financeiro procura (financeiro.ts): fechamento conferido sem lançamento e sem desistência.
          (SELECT min(e.criado_em) FROM outbox_evento e
            WHERE e.tipo = 'caixa.fechamento_conferido' AND e.agregado = 'caixa_sessao'
              AND NOT EXISTS (SELECT 1 FROM fin_lancamento l WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = e.agregado_id)
              AND NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = 'financeiro' AND t.evento_id = e.id))
        )) AS outbox,
        current_setting('archive_mode') <> 'off' AS arquivo_ligado,
        a.failed_count::text AS falhas,
        extract(epoch FROM clock_timestamp() - a.last_archived_time) AS ok,
        extract(epoch FROM clock_timestamp() - a.last_failed_time) AS falha
      FROM pg_stat_archiver a`.execute(db)
  ).rows[0]!;
  return {
    workerBatidaSegundos: segundos(r.batida),
    outboxAtrasoSegundos: segundos(r.outbox),
    arquivador: { ligado: r.arquivo_ligado, falhas: Number(r.falhas), ultimoOkSegundos: segundos(r.ok), ultimaFalhaSegundos: segundos(r.falha) },
  };
}

/** O que a rota pública de saúde mostra: só a palavra, sem números nem detalhes internos. */
export function saudePublica(s: SaudeDoBanco, limites: LimitesDaOperacao = LIMITES_DA_OPERACAO) {
  return {
    worker: s.workerBatidaSegundos === null ? "sem_sinal" : s.workerBatidaSegundos > limites.workerParadoSegundos ? "parado" : "ok",
    outbox: s.outboxAtrasoSegundos !== null && s.outboxAtrasoSegundos > limites.outboxAtrasadaSegundos ? "atrasada" : "ok",
  } as const;
}

// ---------- fatos do servidor (vigia) ----------

const ESQUEMA_DOS_FATOS = z.object({
  /** Quando o vigia juntou os fatos (relógio do servidor). */
  coletadoEm: z.string().datetime({ offset: true }),
  backup: z.object({
    ligado: z.boolean(),
    /** Saída de `pgbackrest info --output=json` (lista de repositórios por "stanza"). */
    info: z.unknown().optional(),
    /** Erro ao ler o backup (destino fora do ar, chave errada...). */
    erro: z.string().max(4000).optional(),
    /** Resultado da última execução de cada tarefa do backup.sh (estado/backup-<tipo>.json no servidor). */
    execucoes: z
      .array(z.object({ tipo: z.string().max(20), ok: z.boolean(), em: z.string().datetime({ offset: true }), mensagem: z.string().max(500), aviso: z.boolean().optional(), chave: z.string().max(100).optional() }))
      .max(10)
      .optional(),
  }),
  wal: z.object({ prontosParaEnviar: z.number().int().min(0), maisAntigoSegundos: z.number().min(0).nullable() }).optional(),
  discos: z.array(z.object({ ponto: z.string().max(200), usoPorcento: z.number().min(0).max(100), livreMb: z.number().min(0) })).max(20),
  worker: z.object({ conteiner: z.enum(["rodando", "parado", "desconhecido"]), reinicios: z.number().int().min(0).optional() }),
  /** Restauração feita e ainda não protegida (estado/restauracao-pendente): só o "erp backup proteger" tira. */
  restauracaoPendente: z.object({ desde: z.string().max(60), detalhe: z.string().max(300) }).nullable().optional(),
});
export type FatosDoServidor = z.infer<typeof ESQUEMA_DOS_FATOS>;
export const lerFatosDoServidor = (dados: unknown): FatosDoServidor => ESQUEMA_DOS_FATOS.parse(dados);

export const CODIGOS_DA_OPERACAO = ["restauracao", "backup", "historico", "wal", "disco", "worker", "outbox"] as const;
export type CodigoDaOperacao = (typeof CODIGOS_DA_OPERACAO)[number];
/**
 * `chave`: qual é o problema (ex.: "verificar@2026-12-09T11:39" ou "atrasado"). O mesmo problema só alerta de novo depois
 * de 6 h; um problema NOVO do mesmo código (outra chave) alerta na hora. Sem chave = o próprio código.
 */
export type ProblemaDaOperacao = { codigo: CodigoDaOperacao | "banco"; prioridade: Prioridade; texto: string; chave?: string };

export const TITULO_DA_OPERACAO: Readonly<Record<CodigoDaOperacao, string>> = {
  restauracao: "Restauração do banco",
  historico: "Janela do backup",
  backup: "Backup do banco",
  wal: "Cópia contínua do banco",
  disco: "Disco do servidor",
  worker: "Serviço de fundo (worker)",
  outbox: "Pedidos a caminho da cozinha",
};

const horas = (s: number) => (s >= 5400 ? `${Math.round(s / 3600)} h` : `${Math.max(1, Math.round(s / 60))} min`);
const curto = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, 200);
const NOME_DA_TAREFA: Readonly<Record<string, string>> = {
  completo: "O backup completo",
  diferencial: "O backup diferencial",
  verificar: "A verificação semanal do backup",
  proteger: "O \"erp backup proteger\"",
};

type BackupDoInfo = { type?: string; error?: boolean; timestamp?: { stop?: number } };
type StanzaDoInfo = { name?: string; status?: { code?: number; message?: string }; backup?: BackupDoInfo[] };

/** Compara os fatos com os limites. Puro (testado sem servidor). `saude` nulo = o banco não respondeu. */
export function avaliarOperacao(fatos: FatosDoServidor, saude: SaudeDoBanco | null, limites: LimitesDaOperacao = LIMITES_DA_OPERACAO): ProblemaDaOperacao[] {
  const agora = new Date(fatos.coletadoEm).getTime() / 1000;
  const p: ProblemaDaOperacao[] = [];
  if (!saude) p.push({ codigo: "banco", prioridade: "urgente", texto: "O banco de dados não respondeu ao vigia." });
  const pendente = fatos.restauracaoPendente ?? null;
  if (pendente) {
    p.push({
      codigo: "restauracao",
      prioridade: "urgente",
      texto: `Há uma restauração do banco esperando conferência desde ${curto(pendente.desde)} (${curto(pendente.detalhe)}). Até rodar "erp backup proteger", o servidor fica sem atualização automática e sem backup novo.`,
    });
  }

  if (fatos.worker.conteiner === "parado") {
    p.push({ codigo: "worker", prioridade: "urgente", texto: "O worker está parado: pedidos não chegam às telas da cozinha e os avisos automáticos param. Rode no servidor: erp situacao." });
  } else if (saude && (saude.workerBatidaSegundos === null || saude.workerBatidaSegundos > limites.workerParadoSegundos)) {
    const ha = saude.workerBatidaSegundos === null ? "nunca deu sinal" : `não dá sinal há ${horas(saude.workerBatidaSegundos)}`;
    p.push({ codigo: "worker", prioridade: "urgente", texto: `O worker ${ha}: pode estar travado. Pedidos podem não chegar às telas da cozinha. Rode no servidor: erp situacao.` });
  }
  if (saude && saude.outboxAtrasoSegundos !== null && saude.outboxAtrasoSegundos > limites.outboxAtrasadaSegundos) {
    p.push({ codigo: "outbox", prioridade: "urgente", texto: `Há pedido esperando há ${horas(saude.outboxAtrasoSegundos)} para chegar à cozinha (ou fechamento para entrar no financeiro).` });
  }

  if (fatos.backup.ligado) {
    const doBackup = [avaliarBackup(fatos, agora, limites), ...execucoesQueFalharam(fatos, false)].filter((x): x is { texto: string; chave: string } => !!x);
    if (doBackup.length)
      p.push({ codigo: "backup", prioridade: "urgente", texto: doBackup.map((x) => x.texto).join(" "), chave: doBackup.map((x) => x.chave).sort().join("|") });
    // Buraco ANTES do último backup completo: não impede restaurar nem proteger; só encurta a janela de "voltar a qualquer
    // minuto". Aviso de atenção, uma vez por buraco (não repete a cada 6 h; some quando a retenção o tira do destino).
    const historico = execucoesQueFalharam(fatos, true);
    if (historico.length)
      p.push({ codigo: "historico", prioridade: "normal", texto: historico.map((x) => x.texto).join(" "), chave: historico.map((x) => x.chave).sort().join("|") });
    const wal = fatos.wal;
    const walParado = wal && wal.maisAntigoSegundos !== null && wal.maisAntigoSegundos > limites.walMinutos * 60;
    if (saude && !saude.arquivador.ligado && !pendente) {
      // Backup ligado no servidor, mas o banco não manda o registro (subiu sem a peça do backup ou com o envio desligado).
      p.push({
        codigo: "wal",
        prioridade: "urgente",
        texto: "O envio contínuo do registro do banco está DESLIGADO: se o servidor cair, perde-se tudo desde o último backup diário. Rode no servidor: erp backup proteger.",
        chave: "desligado",
      });
    } else if (walParado) {
      const falhando =
        saude &&
        saude.arquivador.falhas > 0 &&
        saude.arquivador.ultimaFalhaSegundos !== null &&
        (saude.arquivador.ultimoOkSegundos === null || saude.arquivador.ultimaFalhaSegundos < saude.arquivador.ultimoOkSegundos);
      p.push({
        codigo: "wal",
        prioridade: "urgente",
        texto:
          `${wal.prontosParaEnviar} parte(s) do registro do banco esperando há ${horas(wal.maisAntigoSegundos!)} para ir ao destino do backup` +
          `${falhando ? " (o envio está falhando: o destino pode estar fora do ar ou com a senha trocada)" : ""}. Se o servidor cair agora, perde-se esse tempo de dados.`,
        chave: "parado",
      });
    }
  }

  const cheios = fatos.discos.filter((d) => d.usoPorcento >= limites.discoAtencaoPorcento).sort((a, b) => b.usoPorcento - a.usoPorcento);
  if (cheios.length) {
    const pior = cheios[0]!;
    const livre = pior.livreMb >= 1024 ? `${(Math.round(pior.livreMb / 102.4) / 10).toFixed(1).replace(".", ",")} GB` : `${Math.round(pior.livreMb)} MB`;
    p.push({
      codigo: "disco",
      prioridade: pior.usoPorcento >= limites.discoUrgentePorcento ? "urgente" : "normal",
      texto: `Disco do servidor (${curto(pior.ponto)}) com ${Math.round(pior.usoPorcento)}% usado, ${livre} livre. Disco cheio para o banco e o sistema.`,
    });
  }
  return p;
}

/** A última execução de cada tarefa do backup que falhou (backup, verificação com arquivo estragado ou buraco no registro). */
function execucoesQueFalharam(fatos: FatosDoServidor, avisos: boolean): { texto: string; chave: string; mensagem: string }[] {
  return (fatos.backup.execucoes ?? [])
    .filter((e) => !e.ok && !!e.aviso === avisos)
    .map((e) => {
      const quando = new Date(e.em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(", ", " ");
      // Chave do aviso da janela: só o buraco (o pedaço que falta), nunca a data do backup completo, que muda toda semana.
      if (avisos) return { texto: `${curto(e.mensagem)}.`, chave: e.chave ?? curto(e.mensagem), mensagem: curto(e.mensagem) };
      return { texto: `${NOME_DA_TAREFA[e.tipo] ?? `A tarefa ${curto(e.tipo)} do backup`} de ${quando} falhou: ${curto(e.mensagem)}.`, chave: `${e.tipo}@${e.em}`, mensagem: curto(e.mensagem) };
    });
}

function avaliarBackup(fatos: FatosDoServidor, agora: number, limites: LimitesDaOperacao): { texto: string; chave: string } | null {
  if (fatos.backup.erro) return { texto: `Não consegui ler o backup no destino: ${curto(fatos.backup.erro)}. Confira o destino (fora do ar?) e a chave do backup.`, chave: "leitura" };
  const lista = Array.isArray(fatos.backup.info) ? (fatos.backup.info as StanzaDoInfo[]) : [];
  const st = lista[0];
  if (!st) return { texto: "O destino do backup não respondeu com nenhuma cópia do banco.", chave: "vazio" };
  if (st.status?.code !== 0 && st.status?.code !== undefined && st.status.code !== 2) {
    // Código 2 = "sem backup" (tratado abaixo); outros = repositório com problema.
    return { texto: `O backup está com problema: ${curto(st.status.message ?? "sem detalhe")}.`, chave: "repositorio" };
  }
  const feitos = (st.backup ?? []).filter((b) => !b.error && typeof b.timestamp?.stop === "number");
  if (!feitos.length) return { texto: "Ainda não há nenhum backup completo no destino.", chave: "sem_backup" };
  const ultimo = Math.max(...feitos.map((b) => b.timestamp!.stop!));
  const completos = feitos.filter((b) => b.type === "full").map((b) => b.timestamp!.stop!);
  if (agora - ultimo > limites.backupHoras * 3600) return { texto: `O último backup terminou há ${horas(agora - ultimo)} (o diário deveria ter rodado).`, chave: "atrasado" };
  if (!completos.length || agora - Math.max(...completos) > limites.completoDias * 86400) {
    const dias = completos.length ? Math.floor((agora - Math.max(...completos)) / 86400) : null;
    return { texto: dias === null ? "Não há backup completo no destino." : `O último backup completo foi há ${dias} dias (o semanal deveria ter rodado).`, chave: "sem_completo" };
  }
  return null;
}

/**
 * Quem recebe: cada pessoa com um dos cargos da operação, UMA vez (na primeira unidade em que tem o cargo), mesmo que veja
 * várias unidades. Sem repetir: cada código alerta uma vez por pessoa e de novo só depois de `repetirHoras` enquanto
 * continuar, ou na hora se a prioridade subir (disco de "atenção" para "urgente"); quando some, um aviso informativo
 * "voltou ao normal". Numa transação com trava: dois vigias juntos não duplicam.
 */
export async function alertarOperacao(
  db: Banco,
  problemas: readonly ProblemaDaOperacao[],
  limites: LimitesDaOperacao = LIMITES_DA_OPERACAO,
): Promise<{ alertados: CodigoDaOperacao[]; normalizados: CodigoDaOperacao[] }> {
  const r = { alertados: [] as CodigoDaOperacao[], normalizados: [] as CodigoDaOperacao[] };
  const peso = (p: string) => (p === "urgente" ? 2 : p === "normal" ? 1 : 0);
  // Dentro de uma transação já aberta (testes), usa a mesma; senão abre a sua.
  const emTransacao = (fn: (trx: Banco) => Promise<void>) => (db.isTransaction ? fn(db) : db.transaction().execute(fn));
  await emTransacao(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(4922000049)`.execute(trx);
    const pessoas = (
      await sql<{ usuario: number; unidade: number }>`
        SELECT up.usuario_id AS usuario, min(up.unidade_id) AS unidade FROM usuario_perfil up
        WHERE up.removido_em IS NULL AND up.perfil_codigo = ANY(${sql.val([...CARGOS_DA_OPERACAO])}::text[])
        GROUP BY up.usuario_id ORDER BY up.usuario_id`.execute(trx)
    ).rows;
    for (const codigo of CODIGOS_DA_OPERACAO) {
      const problema = problemas.find((x) => x.codigo === codigo);
      let alertou = false;
      let normalizou = false;
      for (const { usuario, unidade } of pessoas) {
        const ultimo = (
          await sql<{ tipo: string; prioridade: string; horas: number; chave: string | null }>`
            SELECT tipo, prioridade, extract(epoch FROM clock_timestamp() - criado_em) / 3600 AS horas, dados->>'chave' AS chave FROM aviso
            WHERE para_usuario_id = ${usuario} AND (tipo = ${`operacao.${codigo}`} OR (tipo = 'operacao.normal' AND dados->>'codigo' = ${codigo}))
            ORDER BY id DESC LIMIT 1`.execute(trx)
        ).rows[0];
        if (problema) {
          const jaAvisado = ultimo && ultimo.tipo !== "operacao.normal";
          const chave = problema.chave ?? codigo;
          const mesmo = (ultimo?.chave ?? codigo) === chave;
          // O aviso da janela do backup não repete: só um buraco novo (outra chave) avisa de novo.
          if (jaAvisado && mesmo && codigo === "historico") continue;
          if (jaAvisado && mesmo && Number(ultimo.horas) < limites.repetirHoras && peso(problema.prioridade) <= peso(ultimo.prioridade)) continue;
          await criarAlerta(trx, {
            unidadeId: unidade,
            paraUsuarioId: usuario,
            paraCargos: CARGOS_DA_OPERACAO,
            tipo: `operacao.${codigo}`,
            texto: `${TITULO_DA_OPERACAO[codigo]}: ${problema.texto}`,
            prioridade: problema.prioridade,
            dados: { codigo, chave },
          });
          alertou = true;
        } else if (ultimo && ultimo.tipo !== "operacao.normal") {
          await criarAlerta(trx, {
            unidadeId: unidade,
            paraUsuarioId: usuario,
            paraCargos: CARGOS_DA_OPERACAO,
            tipo: "operacao.normal",
            texto: `${TITULO_DA_OPERACAO[codigo]}: voltou ao normal.`,
            prioridade: "informativo",
            dados: { codigo },
          });
          normalizou = true;
        }
      }
      if (alertou) r.alertados.push(codigo);
      if (normalizou) r.normalizados.push(codigo);
    }
  });
  return r;
}

/**
 * O worker desistiu de um registro da fila interna com dados inválidos (financeiro ou fiscal). Cada registro alerta, com o seu
 * número, até 3 por pessoa a cada `repetirHoras`: um ou dois são casos soltos e precisam aparecer; o terceiro já mostra que o
 * problema se repete, e daí para a frente seria uma enxurrada (um por venda). Todos ficam em `outbox_tratado`, "falhou".
 */
export const REGISTROS_INVALIDOS_EM_SEGUIDA = 3;
export function alertarRegistroInvalido(trx: Banco, a: { tipo: "operacao.evento_financeiro" | "operacao.evento_fiscal"; oQue: string; eventoId: string }): Promise<number> {
  return alertarOperacaoAvulsa(trx, {
    tipo: a.tipo,
    prioridade: "urgente",
    texto: `${a.oQue}: o registro interno ${a.eventoId} veio com dados inválidos. Pode haver outros. Chame o suporte.`,
    dados: { eventoId: a.eventoId },
    ateEmSeguida: REGISTROS_INVALIDOS_EM_SEGUIDA,
  });
}

/**
 * Um alerta da operação que nasce fora do vigia (ex.: o worker dos avisos no celular, quando o servidor de push recusa a
 * chave deste servidor sem a prova de que ela funciona; decisão 0071). As mesmas pessoas (sócios, gerente geral, administrador e programador, uma
 * vez cada) e sem repetir antes de `repetirHoras`. Não tem "voltou ao normal" (o vigia não sabe dele). Devolve quantas
 * pessoas foram alertadas agora.
 * `ateEmSeguida` (padrão 1): quantos alertas deste tipo cada pessoa recebe dentro de `repetirHoras`. Para o tipo em que cada
 * alerta é um fato diferente (um registro que se perdeu), o segundo não pode ficar calado pelo primeiro.
 */
export async function alertarOperacaoAvulsa(
  db: Banco,
  a: { tipo: `operacao.${string}`; texto: string; prioridade: Prioridade; dados?: Record<string, unknown>; ateEmSeguida?: number },
  limites: LimitesDaOperacao = LIMITES_DA_OPERACAO,
): Promise<number> {
  let alertadas = 0;
  const emTransacao = (fn: (trx: Banco) => Promise<void>) => (db.isTransaction ? fn(db) : db.transaction().execute(fn));
  await emTransacao(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(4922000049)`.execute(trx);
    const pessoas = (
      await sql<{ usuario: number; unidade: number }>`
        SELECT up.usuario_id AS usuario, min(up.unidade_id) AS unidade FROM usuario_perfil up
        WHERE up.removido_em IS NULL AND up.perfil_codigo = ANY(${sql.val([...CARGOS_DA_OPERACAO])}::text[])
          AND (SELECT count(*) FROM aviso x WHERE x.para_usuario_id = up.usuario_id AND x.tipo = ${a.tipo}
                 AND x.criado_em > clock_timestamp() - make_interval(hours => ${limites.repetirHoras})) < ${a.ateEmSeguida ?? 1}
        GROUP BY up.usuario_id ORDER BY up.usuario_id`.execute(trx)
    ).rows;
    for (const { usuario, unidade } of pessoas) {
      await criarAlerta(trx, { unidadeId: unidade, paraUsuarioId: usuario, paraCargos: CARGOS_DA_OPERACAO, tipo: a.tipo, texto: a.texto, prioridade: a.prioridade, dados: a.dados ?? {} });
      alertadas++;
    }
  });
  return alertadas;
}

/**
 * O vigia inteiro: saúde do banco + fatos do servidor -> problemas -> alertas. "Worker parado" pela batida só vale se a
 * segunda leitura, `confirmarMs` depois, confirmar (um laço lento num instante não vira alarme).
 */
export async function vigiarOperacao(
  db: Banco,
  fatos: FatosDoServidor,
  limites: LimitesDaOperacao = LIMITES_DA_OPERACAO,
  opcoes: { confirmarMs?: number } = {},
) {
  let saude = await saudeDoBanco(db);
  let problemas = avaliarOperacao(fatos, saude, limites);
  if (fatos.worker.conteiner !== "parado" && problemas.some((x) => x.codigo === "worker")) {
    await new Promise((ok) => setTimeout(ok, opcoes.confirmarMs ?? 10_000));
    saude = await saudeDoBanco(db);
    problemas = avaliarOperacao(fatos, saude, limites);
  }
  const alertas = await alertarOperacao(db, problemas, limites);
  return { saude, problemas, ...alertas };
}
