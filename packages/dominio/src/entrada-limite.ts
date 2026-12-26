/**
 * Limites da porta de entrada da gestão (Portão 3, revisão de segurança B: A1 e M5; decisão 0014, seção "Limites da
 * gestão na internet"). A gestão está na internet: o login, o segundo fator e a estação precisam de freio por endereço,
 * e o bloqueio por pessoa não pode virar arma na mão de um estranho.
 *
 * - **Aparelho conhecido.** Toda entrada certa grava no aparelho um cookie ASSINADO pelo servidor (resumo com a chave
 *   dos segredos; sem tabela). Só quem já entrou com sucesso naquele aparelho o tem. Nele vale o bloqueio de sempre (5
 *   senhas erradas travam a pessoa por 15 minutos e avisam os sócios). Os aparelhos da loja são todos conhecidos.
 * - **De fora** (sem o cookie: outro aparelho, outro navegador, um estranho na internet), as tentativas contam em
 *   `limite_tentativa`, por pessoa e endereço, por endereço e por pessoa no total. Esgotar essas contas NUNCA trava a
 *   pessoa nos aparelhos conhecidos: o estranho só tranca a porta de fora.
 * - **A auditoria não cresce sem fim com recusas:** a recusa por limite (e a sem sessão, sem estação) é gravada uma vez
 *   por janela.
 *
 * Os contadores são reservados ANTES do trabalho caro (o argon2 da senha), numa soma atômica no banco: rajada em paralelo
 * não passa do teto. Chaves só com resumos (nunca o login digitado nem o IP em texto). A limpeza é a mesma dos outros
 * contadores (o worker apaga o que passou de dois dias).
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { auditar, type RegistroAuditoria } from "./auditoria";
import { inicioDaJanela, resumoCurto, type JanelaDaTentativa } from "./limite-tentativa";
import { resumoComChave } from "./segredos";

// ---------------------------------------------------------------- endereço

/**
 * O endereço de quem pede, para as chaves dos limites: IPv4 como veio; IPv4 escrito como IPv6 ("::ffff:203.0.113.9")
 * conta como o IPv4; IPv6 pela faixa /64 (uma pessoa recebe a faixa inteira e trocaria de endereço a cada pedido). A mesma
 * conta da loja (apps/loja/src/servidor/http.ts) e do site.
 */
export function enderecoDoLimite(ip: string): string {
  const mapeado = /^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip.trim());
  if (mapeado) return mapeado[1]!;
  return ip.includes(":") ? blocoV6(ip.trim()) : ip.trim();
}

function blocoV6(ip: string): string {
  const [esq = "", dir] = ip.toLowerCase().split("::");
  const a = esq ? esq.split(":") : [];
  const b = dir !== undefined && dir !== "" ? dir.split(":") : [];
  const meio = dir !== undefined ? Array(Math.max(0, 8 - a.length - b.length)).fill("0") : [];
  return [...a, ...meio, ...b].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/** Resumo curto do endereço para compor uma chave (nunca o IP em texto). */
export const resumoDoEndereco = (ip: string) => resumoCurto("endereco", enderecoDoLimite(ip));

// ---------------------------------------------------------------- aparelho conhecido

const VERSAO_DO_APARELHO = "a1";
/** Quanto vale o cookie do aparelho conhecido (renovado a cada entrada certa). */
export const DIAS_DO_APARELHO = 400;
const assinaturaDoAparelho = (corpo: string) => resumoComChave("aparelho-conhecido", corpo);

/**
 * Um cookie novo de aparelho conhecido: versão, hora da emissão, 128 bits sorteados e a assinatura (HMAC com a chave dos
 * segredos). Só é entregue depois de uma entrada certa: um estranho não tem como fazer um.
 */
export function emitirAparelho(agora = Date.now()): string {
  const corpo = `${VERSAO_DO_APARELHO}.${Math.floor(agora / 1000).toString(36)}.${randomBytes(16).toString("base64url")}`;
  return `${corpo}.${assinaturaDoAparelho(corpo)}`;
}

/**
 * O cookie tem a assinatura certa (e não é do futuro)? O prazo de DIAS_DO_APARELHO conta da ÚLTIMA entrada certa no
 * aparelho, guardada no banco (`aparelho_conhecido_pessoa.ultima_em`), e não da emissão: o cookie é renovado a cada
 * entrada (revisão do PR 467, 2ª rodada, BAIXO). Quem vale como conhecido é decidido pelo banco.
 */
export function aparelhoConhecido(token: string | null | undefined, agora = Date.now()): boolean {
  if (!token || token.length > 200) return false;
  const partes = token.split(".");
  if (partes.length !== 4) return false;
  const [versao, emitido, sorteado, assinatura] = partes as [string, string, string, string];
  if (versao !== VERSAO_DO_APARELHO || !/^[0-9a-z]{1,10}$/.test(emitido) || !/^[A-Za-z0-9_-]{22}$/.test(sorteado) || !/^[0-9a-f]{64}$/.test(assinatura)) return false;
  const esperado = Buffer.from(assinaturaDoAparelho(`${versao}.${emitido}.${sorteado}`), "hex");
  if (!timingSafeEqual(esperado, Buffer.from(assinatura, "hex"))) return false;
  return agora / 1000 - parseInt(emitido, 36) >= -300;
}

/** Resumo do aparelho para compor uma chave (o cookie em si nunca vai para o banco). */
export const resumoDoAparelho = (token: string) => createHash("sha256").update(`aparelho:${token}`, "utf8").digest("hex").slice(0, 32);
/** O resumo completo, guardado em `aparelho_conhecido` (migração 0130). */
export const resumoGuardadoDoAparelho = (token: string) => createHash("sha256").update(`aparelho-conhecido:${token}`, "utf8").digest("hex");
const resumoGuardado = resumoGuardadoDoAparelho;

/**
 * O aparelho é conhecido PARA ESTA PESSOA (revisão do PR 467, MÉDIO 2): a assinatura do cookie confere E a pessoa já entrou
 * com sucesso nele (com o segundo fator concluído, quando o cargo pede), nos últimos DIAS_DO_APARELHO, sem revogação do
 * aparelho nem da ligação (desligar a pessoa revoga). Um cookie de outra pessoa não vale.
 */
export async function aparelhoConhecidoDaPessoa(db: Banco, token: string | null | undefined, usuarioId: number): Promise<boolean> {
  if (!aparelhoConhecido(token)) return false;
  const r = await sql<{ ok: number }>`
    SELECT 1 AS ok FROM aparelho_conhecido a JOIN aparelho_conhecido_pessoa p ON p.aparelho_id = a.id
    WHERE a.resumo = ${resumoGuardado(token!)} AND p.usuario_id = ${usuarioId} AND a.revogado_em IS NULL AND p.revogado_em IS NULL
      AND p.ultima_em > now() - make_interval(days => ${DIAS_DO_APARELHO})`.execute(db);
  return r.rows.length > 0;
}

/**
 * Quantos aparelhos NOVOS cada pessoa gera por dia (revisão do PR 467, 3ª rodada): acima disso a entrada funciona, mas o
 * aparelho não vira conhecido (sem cookie novo). Sem isso, entrar várias vezes sem cookie juntava cookies, cada um com
 * cotas próprias. Ligar a pessoa a um aparelho que já existe (o computador da loja) não conta.
 */
export const APARELHOS_NOVOS_POR_DIA = 3;

/**
 * Liga o aparelho à pessoa depois de uma entrada certa (e do segundo fator, quando o cargo pede) e devolve o cookie a gravar:
 * o que veio, se a assinatura confere e nem o aparelho nem a ligação desta pessoa foram revogados; senão, um novo, se a
 * pessoa ainda não gerou APARELHOS_NOVOS_POR_DIA aparelhos nas últimas 24 horas (senão, null: nada é gravado). Renova a
 * última entrada (o prazo de DIAS_DO_APARELHO conta dela).
 */
export async function registrarAparelhoConhecido(db: Banco, usuarioId: number, tokenVindo: string | null | undefined): Promise<string | null> {
  return db.transaction().execute(async (trx) => {
    // Uma pessoa por vez (a contagem de aparelhos novos não fura com pedidos ao mesmo tempo).
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`aparelho-conhecido:${usuarioId}`}))`.execute(trx);
    let token = aparelhoConhecido(tokenVindo) ? tokenVindo! : null;
    if (token) {
      const r = await sql<{ revogado: boolean; liberado: boolean }>`
        SELECT (a.revogado_em IS NOT NULL OR coalesce(p.revogado_em IS NOT NULL, false)) AS revogado,
          (a.liberado_em IS NOT NULL AND a.revogado_em IS NULL) AS liberado
        FROM aparelho_conhecido a LEFT JOIN aparelho_conhecido_pessoa p ON p.aparelho_id = a.id AND p.usuario_id = ${usuarioId}
        WHERE a.resumo = ${resumoGuardado(token)}`.execute(trx);
      // Um cookie assinado que o banco não conhece (ou revogado) não vira aparelho: vale como sem cookie. O aparelho LIBERADO
      // pelo QR (decisão 0075) fica com o cookie dele mesmo quando a ligação desta pessoa foi revogada (ela foi desligada e
      // readmitida): trocar o cookie tiraria a liberação do aparelho para todos.
      if (r.rows.length === 0 || (r.rows[0]!.revogado && !r.rows[0]!.liberado)) token = null;
    }
    if (!token) {
      const novos = (
        await sql<{ n: number }>`
          SELECT count(*)::int AS n FROM aparelho_conhecido a
          WHERE a.criado_em > now() - interval '1 day'
            AND (SELECT p.usuario_id FROM aparelho_conhecido_pessoa p WHERE p.aparelho_id = a.id ORDER BY p.primeira_em, p.usuario_id LIMIT 1) = ${usuarioId}`.execute(trx)
      ).rows[0]!.n;
      if (novos >= APARELHOS_NOVOS_POR_DIA) return null;
      token = emitirAparelho();
    }
    const aparelho = (
      await sql<{ id: string }>`
        INSERT INTO aparelho_conhecido (resumo) VALUES (${resumoGuardado(token)})
        ON CONFLICT (resumo) DO UPDATE SET resumo = EXCLUDED.resumo
        RETURNING id::text AS id`.execute(trx)
    ).rows[0]!.id;
    await sql`
      INSERT INTO aparelho_conhecido_pessoa (aparelho_id, usuario_id) VALUES (${aparelho}::bigint, ${usuarioId})
      ON CONFLICT (aparelho_id, usuario_id) DO UPDATE SET ultima_em = now() WHERE aparelho_conhecido_pessoa.revogado_em IS NULL`.execute(trx);
    return token;
  });
}

/**
 * Um aparelho da loja (revisão do PR 467, 2ª rodada, MÉDIO B): cookie com a assinatura certa, aparelho não revogado e com
 * alguma pessoa que entrou nele nos últimos DIAS_DO_APARELHO. De fora, quem está nele conta pelo aparelho, não pelo
 * endereço (que a loja divide com o wi-fi aberto dos clientes).
 */
export async function aparelhoDaLoja(db: Banco, token: string | null | undefined): Promise<boolean> {
  if (!aparelhoConhecido(token)) return false;
  // O aparelho liberado pelo QR (decisão 0075) é da loja desde a liberação, antes de alguém entrar nele.
  const r = await sql`
    SELECT 1 FROM aparelho_conhecido a WHERE a.resumo = ${resumoGuardado(token!)} AND a.revogado_em IS NULL
      AND (a.liberado_em IS NOT NULL
           OR EXISTS (SELECT 1 FROM aparelho_conhecido_pessoa p WHERE p.aparelho_id = a.id AND p.revogado_em IS NULL
                        AND p.ultima_em > now() - make_interval(days => ${DIAS_DO_APARELHO})))`.execute(db);
  return r.rows.length > 0;
}

/** A contagem da chave na janela atual, sem somar nada. */
export async function contagemNaJanela(db: Banco, chave: string, janela: JanelaDaTentativa): Promise<number> {
  const r = await sql<{ n: number }>`SELECT coalesce(max(contagem), 0)::int AS n FROM limite_tentativa WHERE chave = ${chave} AND janela = ${inicioDaJanela(janela)}`.execute(db);
  return r.rows[0]?.n ?? 0;
}

/** Revoga todos os aparelhos conhecidos da pessoa (desligar). Dentro da transação de quem chama. */
export async function revogarAparelhosDaPessoa(trx: Banco, usuarioId: number, porId: number | null, motivo: string): Promise<void> {
  await sql`
    UPDATE aparelho_conhecido_pessoa SET revogado_em = now(), revogado_por = ${porId}, motivo = ${motivo.slice(0, 200)}
    WHERE usuario_id = ${usuarioId} AND revogado_em IS NULL`.execute(trx);
}

// ---------------------------------------------------------------- contadores

export type ChaveDaEntrada = { rotulo: string; chave: string; maximo: number; janela: JanelaDaTentativa };
export type ReservaDaEntrada = ChaveDaEntrada & { inicio: Date; contagem: number };

/**
 * Soma uma tentativa em cada chave, na ordem dada (as mais específicas primeiro, a mais geral por último). Na primeira que
 * passar do máximo, para: as seguintes nem são contadas e as anteriores são DEVOLVIDAS (uma tentativa recusada, sem
 * conferir nada, não gasta o teto de ninguém; só a chave que recusou continua contando). `devolver` tira a reserva das
 * que ficaram (a tentativa deu certo).
 */
export async function reservarNaEntrada(db: Banco, chaves: ChaveDaEntrada[]): Promise<{ recusada: ReservaDaEntrada | null; feitas: ReservaDaEntrada[]; devolver: () => Promise<void> }> {
  const feitas: ReservaDaEntrada[] = [];
  const devolverEstas = async (lista: ReservaDaEntrada[]) => {
    for (const f of lista) await sql`UPDATE limite_tentativa SET contagem = greatest(contagem - 1, 0) WHERE chave = ${f.chave} AND janela = ${f.inicio}`.execute(db);
  };
  for (const c of chaves) {
    const r = (
      await sql<{ contagem: number; janela: Date }>`
        INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${c.chave}, ${inicioDaJanela(c.janela)}, 1)
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_tentativa.contagem + 1
        RETURNING contagem, janela`.execute(db)
    ).rows[0]!;
    const feita = { ...c, inicio: r.janela, contagem: r.contagem };
    if (r.contagem > c.maximo) {
      await devolverEstas(feitas.splice(0));
      return { recusada: feita, feitas: [], devolver: async () => undefined };
    }
    feitas.push(feita);
  }
  return { recusada: null, feitas, devolver: () => devolverEstas(feitas.splice(0)) };
}

/** Zera chaves inteiras (todas as janelas): a entrada certa daquele endereço, o "zerar segundo fator" de um sócio. */
export async function zerarChaves(db: Banco, chaves: string[]): Promise<void> {
  if (chaves.length === 0) return;
  await sql`DELETE FROM limite_tentativa WHERE chave = ANY(${chaves}::text[])`.execute(db);
}

/**
 * Grava na auditoria no máximo `maximo` vezes por janela para a mesma chave (a recusa repetida por limite, sem sessão ou
 * sem estação: a primeira fica registrada, com o autor que houver e o endereço; as repetições da mesma janela, não; o
 * contador da chave é o resumo). Devolve se gravou.
 */
export async function auditarUmaVezNaJanela(db: Banco, chave: string, registro: RegistroAuditoria, opcoes: { janela?: JanelaDaTentativa; maximo?: number } = {}): Promise<boolean> {
  const janela = opcoes.janela ?? "10min";
  const r = (
    await sql<{ contagem: number }>`
      INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${`aud:${resumoCurto("auditoria", chave)}`}, ${inicioDaJanela(janela)}, 1)
      ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_tentativa.contagem + 1
      RETURNING contagem`.execute(db)
  ).rows[0]!;
  if (r.contagem > (opcoes.maximo ?? 1)) return false;
  await auditar(db, registro);
  return true;
}

/**
 * Recusa sem autor (sem sessão, sem estação): sem pessoa nem endereço, a auditoria guarda as primeiras 20 de cada ação e
 * motivo a cada 10 minutos; as seguintes da mesma janela, só no contador (Portão 3). O uso normal (uma sessão que venceu,
 * um tablet desligado) fica todo registrado; a enxurrada de um estranho, não.
 */
export const AUDITORIA_SEM_QUEM_POR_JANELA = 20;
export function auditarSemQuem(db: Banco, registro: RegistroAuditoria & { usuarioId: null }): Promise<boolean> {
  const motivo = String(registro.detalhes?.motivo ?? "");
  return auditarUmaVezNaJanela(db, `sem-quem:${registro.acao}:${motivo}`, registro, { maximo: AUDITORIA_SEM_QUEM_POR_JANELA });
}

// ---------------------------------------------------------------- quem pede (o fusível geral da gestão)

const hashDoToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Quem está pedindo, para o fusível geral da gestão (revisão do PR 467, ALTO): uma sessão válida, uma estação válida ou um
 * aparelho conhecido (cookie assinado e não revogado). Quem entrou conta pela sessão ou pela estação, NUNCA pelo endereço:
 * toda a loja sai pelo mesmo endereço, com o wi-fi aberto dos clientes, e uma rajada sem login de um cliente não pode
 * derrubar o caixa, a cozinha e o atendimento. Cookie inventado ou vencido: null (conta pelo endereço).
 */
export async function quemPedeNaGestao(
  db: Banco,
  tokens: { sessao: string | null; estacao: string | null; aparelho: string | null },
): Promise<{ tipo: "sessao" | "estacao" | "aparelho"; chave: string } | null> {
  if (tokens.sessao && tokens.sessao.length <= 200) {
    const h = hashDoToken(tokens.sessao);
    const r = await sql`SELECT 1 FROM sessao WHERE id = ${h} AND revogada_em IS NULL AND expira_em > now()`.execute(db);
    if (r.rows.length > 0) return { tipo: "sessao", chave: h.slice(0, 32) };
  }
  if (tokens.estacao && tokens.estacao.length <= 200) {
    const h = hashDoToken(tokens.estacao);
    const r = await sql`SELECT 1 FROM estacao WHERE token_hash = ${h} AND revogada_em IS NULL`.execute(db);
    if (r.rows.length > 0) return { tipo: "estacao", chave: h.slice(0, 32) };
  }
  if (await aparelhoDaLoja(db, tokens.aparelho)) return { tipo: "aparelho", chave: resumoDoAparelho(tokens.aparelho!) };
  return null;
}

/**
 * Produção sem o endereço de quem pede (revisão do PR 467, MÉDIO 4): sem `CONFIAR_PROXY=1` atrás do Caddy, os limites por
 * endereço somem sem ninguém perceber. Avisa os sócios investidores e o programador (urgente, uma vez por dia e unidade).
 * Quem chama registra o erro no log (uma vez por processo).
 */
export async function avisarGestaoSemEndereco(db: Banco): Promise<void> {
  const { criarAlerta } = await import("./avisos");
  const unidades = await sql<{ id: number }>`
    SELECT u.id FROM unidade u WHERE NOT EXISTS (
      SELECT 1 FROM aviso a WHERE a.unidade_id = u.id AND a.tipo = 'gestao_sem_endereco' AND a.criado_em > now() - interval '1 day')`.execute(db);
  for (const u of unidades.rows)
    await criarAlerta(db, {
      unidadeId: u.id,
      paraCargos: ["dono", "programador"],
      tipo: "gestao_sem_endereco",
      prioridade: "urgente",
      texto:
        "A gestão no ar não está recebendo o endereço de quem acessa (falta CONFIAR_PROXY=1 no servidor). Sem ele, os limites " +
        "contra quem tenta senhas pela internet ficam desligados. Avise o programador para conferir a configuração do servidor.",
    });
}
