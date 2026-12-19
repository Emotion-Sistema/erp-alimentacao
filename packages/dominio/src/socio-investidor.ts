/**
 * As travas do sócio investidor (decisão 0011, seção 2, hipóteses H1 a H5), num lugar só: as mudanças de cargo
 * (`usuarios.ts`), zerar o segundo fator (`segundo-fator.ts`) e definir o código do tablet de outra pessoa (`estacao.ts`)
 * usam as mesmas funções. Este arquivo não importa nenhum dos três (sem import circular).
 */
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { criarAlerta } from "./avisos";
import { ErroDeRegra } from "./erros";
import { formatarMatricula } from "./matricula-comum";
import { CARGOS, NOME_DO_CARGO, type Cargo } from "./permissoes";
import { cargosVigentes, type Ator } from "./sessao";

/**
 * Recusa decidida DENTRO da transação (as travas de segurança abaixo). A transação só lança este aviso (desfazendo tudo);
 * a auditoria e o 403 vêm depois, fora dela, pela conexão comum (`registrarSeRecusa`): nunca gravar por `db` com a
 * transação aberta e travas presas.
 */
export class RecusaNaTransacao extends Error {
  constructor(
    readonly operacao: string,
    readonly alvoId: number | undefined,
    readonly motivo: string,
    readonly mensagem: string,
    /** A recusa é de uma tentativa contra um sócio investidor (H1, H2, H5): os sócios investidores são avisados (H5). */
    readonly avisoAosSocios: { cargo?: string } | null = null,
  ) {
    super(mensagem);
  }
}

/**
 * Se a transação foi desfeita por uma `RecusaNaTransacao`, registra a recusa (na auditoria, com `acao`) e responde 403;
 * senão, não faz nada (quem chama segue o erro). A tentativa recusada contra um sócio investidor também vai ao sino dos
 * sócios investidores (H5), já fora da transação, agrupada (no máximo um aviso de recusa por autor e por tipo a cada 10
 * minutos para cada destinatário).
 */
export async function registrarSeRecusa(db: Banco, quem: Ator, e: unknown, acao = "usuarios.gerenciar"): Promise<void> {
  if (!(e instanceof RecusaNaTransacao)) return;
  // Primeiro a auditoria (sempre).
  await auditar(db, { usuarioId: quem.usuarioId, acao, resultado: "recusado", alvoTipo: "usuario", alvoId: e.alvoId, detalhes: { operacao: e.operacao, motivo: e.motivo }, ip: quem.ip });
  if (e.avisoAosSocios && e.alvoId !== undefined) await avisarRecusaAosSocios(db, quem, { operacao: e.operacao, alvoId: e.alvoId, cargo: e.avisoAosSocios.cargo });
  throw new ErroDeRegra("sem_permissao", e.mensagem);
}

// ---------------------------------------------------------------- H5: aviso e quarentena do sócio investidor

/** Padrão da quarentena do sócio investidor (H5 da decisão 0011), em horas. */
export const QUARENTENA_DO_SOCIO_PADRAO_HORAS = 24;

/**
 * Horas da quarentena do sócio investidor (H5 da decisão 0011): `ERP_QUARENTENA_SOCIO_HORAS`, configuração do SERVIDOR
 * (não é uma tela do sistema: nem o programador a muda por dentro; quem tem acesso ao servidor muda, H6). Vazio,
 * inválido, menor que 1 ou maior que 720 (30 dias): o padrão de 24 h, o lado seguro.
 */
export function horasDaQuarentenaDoSocio(env: { ERP_QUARENTENA_SOCIO_HORAS?: string } = process.env as { ERP_QUARENTENA_SOCIO_HORAS?: string }): number {
  const valor = env.ERP_QUARENTENA_SOCIO_HORAS?.trim();
  if (!valor || !/^\d+$/.test(valor)) return QUARENTENA_DO_SOCIO_PADRAO_HORAS;
  const n = Number(valor);
  return n >= 1 && n <= 720 ? n : QUARENTENA_DO_SOCIO_PADRAO_HORAS;
}

/**
 * O cargo de sócio investidor (`p`, uma linha de `usuario_perfil`) já passou da quarentena: foi dado há pelo menos
 * `horas` horas, ou nasceu fora do sistema, sem autor (`criado_por` vazio: o primeiro acesso pelo terminal do servidor e os
 * dados fictícios). Todo cargo dado pelo sistema (criar, dar cargo, readmitir) grava quem deu, então sempre passa pela
 * quarentena. `now()` é a hora do começo da transação.
 */
const foraDaQuarentena = (horas: number) => sql<boolean>`(p.criado_por IS NULL OR p.criado_em <= now() - make_interval(hours => ${horas}::int))`;

/** Quem age é sócio investidor fora da quarentena (algum cargo de sócio investidor vigente dele já passou dela). */
async function socioForaDaQuarentena(trx: Banco, usuarioId: number, horas: number): Promise<boolean> {
  const r = await sql<{ ok: boolean }>`
    SELECT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = ${usuarioId} AND p.perfil_codigo = 'dono'
      AND p.removido_em IS NULL AND ${foraDaQuarentena(horas)}) AS ok`.execute(trx);
  return r.rows[0]!.ok;
}

/** Tipo do aviso dos sócios investidores (catálogo em `central-de-alertas-comum.ts`). */
export const TIPO_DO_AVISO_DO_SOCIO = "usuarios.socio_investidor";

/** Janela do agrupamento dos avisos de recusa (item 2 da 3ª rodada da revisão do PR 357). */
export const MINUTOS_DO_AGRUPAMENTO_DA_RECUSA = 10;

const quandoDoAviso = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const nomeDoCargo = (c: string | null | undefined) => (c && c in NOME_DO_CARGO ? NOME_DO_CARGO[c as Cargo] : (c ?? "sem cargo"));

/** O que aconteceu, no texto do aviso (feito; ou, recusado, o que tentou). */
function oQueFoiFeito(operacao: string, alvo: string, cargo: string | undefined, recusada: boolean): string {
  const c = cargo ? nomeDoCargo(cargo) : null;
  const feito: Record<string, [string, string]> = {
    criar: [`cadastrou ${alvo}${c ? ` com o cargo de ${c}` : ""}`, `tentou cadastrar ou trazer de volta ${alvo}`],
    readmitir: [`readmitiu ${alvo}${c ? ` com o cargo de ${c}` : ""}`, `tentou readmitir ${alvo}`],
    dar_cargo: [`deu o cargo de ${c} a ${alvo}`, `tentou dar o cargo de ${c} a ${alvo}`],
    tirar_cargo: [`tirou o cargo de ${c} de ${alvo}`, `tentou tirar o cargo de ${c} de ${alvo}`],
    desligar: [`desligou ${alvo}`, `tentou desligar ${alvo}`],
    reiniciar_segundo_fator: [
      `zerou o segundo fator (o aplicativo autenticador) de ${alvo}, e as sessões abertas dele foram encerradas`,
      `tentou zerar o segundo fator (o aplicativo autenticador) de ${alvo}`,
    ],
    definir_codigo: [`trocou o código pessoal do tablet de ${alvo}`, `tentou trocar o código pessoal do tablet de ${alvo}`],
  };
  const [sim, nao] = feito[operacao] ?? [`mexeu em ${alvo}`, `tentou mexer em ${alvo}`];
  return recusada ? `${nao}, e o sistema recusou` : sim;
}

type EventoDoSocio = { operacao: string; alvoId: number; cargo?: string };

/**
 * Quem recebe o aviso (H5 da decisão 0011): TODOS os sócios investidores ativos, de qualquer unidade, e a pessoa mexida
 * (o sócio investidor desligado ou que perdeu o cargo). Uma linha por pessoa e por unidade em que ela tem algum cargo
 * vigente: a caixa de avisos é a da unidade com que a pessoa entra, e o aviso aparece qualquer que seja essa unidade
 * (item 3 da 3ª rodada da revisão do PR 357; antes ia só à primeira unidade, e quem entrava pela outra não via).
 */
async function destinosDoAviso(exec: Banco, alvoId: number): Promise<{ usuario_id: number; unidade_id: number }[]> {
  return (
    await sql<{ usuario_id: number; unidade_id: number }>`
      WITH pessoas AS (
        SELECT p.usuario_id FROM usuario_perfil p JOIN usuario u ON u.id = p.usuario_id
        WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL
        UNION
        SELECT ${alvoId}::int)
      SELECT DISTINCT p.usuario_id, p.unidade_id FROM usuario_perfil p
      WHERE p.usuario_id IN (SELECT usuario_id FROM pessoas) AND p.removido_em IS NULL
      ORDER BY p.usuario_id, p.unidade_id`.execute(exec)
  ).rows;
}

/** O texto e os dados do aviso. */
async function montarAviso(exec: Banco, quem: Ator, ev: EventoDoSocio, recusada: boolean) {
  const alvo = await exec.selectFrom("usuario").select(["nome", "matricula"]).where("id", "=", ev.alvoId).executeTakeFirst();
  if (!alvo) return null;
  const quando = new Date();
  const nomeDoAlvo = `${alvo.nome} (matrícula ${formatarMatricula(alvo.matricula)})`;
  const texto =
    `Sócio investidor: ${quem.nome} (usuário ${quem.login}, cargo ${nomeDoCargo(quem.cargoAtivo)}) ${oQueFoiFeito(ev.operacao, nomeDoAlvo, ev.cargo, recusada)} ` +
    `em ${quandoDoAviso.format(quando)}. Se você não reconhece isso, fale com os outros sócios agora.`;
  const dados = { operacao: ev.operacao, alvoId: ev.alvoId, autorId: quem.usuarioId, cargoDoAutor: quem.cargoAtivo, cargo: ev.cargo ?? null, recusada, quando: quando.toISOString() };
  return { texto, dados };
}

const novoAviso = (exec: Banco, d: { usuario_id: number; unidade_id: number }, aviso: { texto: string; dados: Record<string, unknown> }) =>
  criarAlerta(exec, { unidadeId: d.unidade_id, paraUsuarioId: d.usuario_id, paraCargos: CARGOS, tipo: TIPO_DO_AVISO_DO_SOCIO, prioridade: "urgente", texto: aviso.texto, dados: aviso.dados });

/**
 * Aviso imediato aos sócios investidores (H5 da decisão 0011) de uma mudança FEITA: criar alguém como sócio investidor,
 * dar esse cargo, dar ou tirar cargo de um sócio investidor, desligá-lo, readmitir quem é ou foi sócio investidor, zerar o
 * segundo fator dele ou trocar o código do tablet dele. Na mesma transação da mudança (o aviso só existe se a mudança
 * existe), com quem fez, o quê e quando, no sino, para qualquer cargo com que a pessoa entre, por 7 dias (os alertas da
 * loja). NUNCA é agrupado nem suprimido: cada mudança feita tem o seu aviso. Não há envio de e-mail no sistema (nenhum
 * serviço contratado): o aviso é só o do sino (H6 da decisão 0011).
 */
export async function avisarSociosInvestidores(trx: Banco, quem: Ator, ev: EventoDoSocio): Promise<void> {
  const aviso = await montarAviso(trx, quem, ev, false);
  if (!aviso) return;
  for (const d of await destinosDoAviso(trx, ev.alvoId)) await novoAviso(trx, d, aviso);
}

/**
 * Aviso de uma tentativa RECUSADA (H1, H2 ou a quarentena), depois de desfeita a transação, pela conexão comum. Agrupado
 * (3ª rodada da revisão do PR 357: trinta tentativas geravam trinta avisos urgentes e enterravam o que importa): para cada
 * destinatário (e unidade), no máximo um aviso de recusa por autor e por tipo de operação a cada 10 minutos, contados do
 * primeiro. As tentativas seguintes dentro da janela entram em `aviso_repeticao` (só inserção; o aviso não muda), e a
 * caixa mostra o contador ("Tentou 30 vezes desde as 14h02"). Passados os 10 minutos, a próxima tentativa abre outro
 * aviso. A trava por autor e operação faz duas tentativas ao mesmo tempo virarem um aviso e uma repetição, não dois avisos.
 */
async function avisarRecusaAosSocios(db: Banco, quem: Ator, ev: EventoDoSocio): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`aviso_do_socio:recusa:${quem.usuarioId}:${ev.operacao}`}))`.execute(trx);
    const aviso = await montarAviso(trx, quem, ev, true);
    if (!aviso) return;
    for (const d of await destinosDoAviso(trx, ev.alvoId)) {
      const aberto = (
        await sql<{ id: string }>`
          SELECT a.id::text AS id FROM aviso a
          WHERE a.unidade_id = ${d.unidade_id} AND a.para_usuario_id = ${d.usuario_id} AND a.tipo = ${TIPO_DO_AVISO_DO_SOCIO}
            AND a.dados->>'recusada' = 'true' AND a.dados->>'autorId' = ${String(quem.usuarioId)} AND a.dados->>'operacao' = ${ev.operacao}
            AND a.criado_em > clock_timestamp() - make_interval(mins => ${MINUTOS_DO_AGRUPAMENTO_DA_RECUSA})
          ORDER BY a.id DESC LIMIT 1`.execute(trx)
      ).rows[0];
      if (aberto)
        await sql`INSERT INTO aviso_repeticao (aviso_id, dados) VALUES (${aberto.id}::bigint, ${JSON.stringify({ alvoId: ev.alvoId, cargo: ev.cargo ?? null })}::jsonb)`.execute(trx);
      else await novoAviso(trx, d, aviso);
    }
  });
}

// ---------------------------------------------------------------- H3 e H4: a trava única e quem age ainda vale

/**
 * Trava das mudanças de cargo e de acesso (decisão 0011, seção 2, hipótese H4): criar, readmitir, dar cargo, tirar cargo,
 * desligar, zerar o segundo fator de outra pessoa e definir o código do tablet de outra pessoa tomam esta trava da
 * empresa inteira logo no começo da transação, antes de qualquer outra, e a soltam no fim dela. Assim duas dessas mudanças
 * nunca correm juntas: a segunda espera a primeira terminar e já vê o que ela fez. É o que segura as travas de baixo
 * quando dois pedidos chegam no mesmo instante (dois programadores que se desligam um ao outro; dois sócios investidores
 * que se desligam e deixariam a empresa sem nenhum; alguém que vira sócio investidor enquanto o segundo fator dele é
 * zerado). Só essas operações tomam esta trava, e sempre antes das outras: não há impasse com o caixa, a cozinha nem a
 * chave do desconto.
 */
export const TRAVA_DAS_MUDANCAS_DE_CARGO = "usuarios:mudancas_de_cargo";

/**
 * Toma a trava das mudanças de cargo e confere, já com ela, que quem age ainda pode agir (hipótese H3): continua ativo,
 * continua com o cargo com que está agindo e a sessão dele ainda vale (não foi encerrada nem venceu; o segundo fator
 * confirmado nunca volta a "pendente" numa sessão aberta: zerá-lo encerra as sessões, e é isso que se confere). A sessão
 * foi conferida no começo do pedido, mas, entre a conferência e a escrita, outra pessoa pode ter desligado quem age,
 * tirado o cargo dele ou zerado o segundo fator dele (o que encerra as sessões), ele pode ter saído em outra aba, ou a
 * sessão pode ter vencido. (A unidade não entra aqui: o alcance já exige que a pessoa mexida seja da unidade de quem age.)
 * Sem sessão: a estação da cozinha nunca muda cargo nem acesso (recusa); só quem chama o domínio direto, sem a API (testes
 * e scripts do servidor), não tem sessão nem estação.
 */
export async function travarMudancaDeCargo(trx: Banco, quem: Ator, operacao: string, alvoId: number | undefined): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DAS_MUDANCAS_DE_CARGO}))`.execute(trx);
  const eu = await trx.selectFrom("usuario").select("ativo").where("id", "=", quem.usuarioId).executeTakeFirst();
  const cargos = await cargosVigentes(trx, quem.usuarioId);
  const aindaTem = cargos.some((c) => c.cargo === quem.cargoAtivo);
  if (!eu?.ativo || !aindaTem)
    throw new RecusaNaTransacao(operacao, alvoId, "quem_age_saiu", "Seu acesso mudou agora há pouco (você foi desligado ou perdeu este cargo). Nada foi feito.");
  if (quem.sessaoId) {
    const s = await sql<{ ok: boolean }>`
      SELECT EXISTS (SELECT 1 FROM sessao WHERE id = ${quem.sessaoId} AND usuario_id = ${quem.usuarioId} AND revogada_em IS NULL
        AND expira_em > clock_timestamp()) AS ok`.execute(trx);
    if (!s.rows[0]!.ok) throw new RecusaNaTransacao(operacao, alvoId, "sessao_encerrada", "Sua sessão foi encerrada agora há pouco. Entre de novo. Nada foi feito.");
  } else if (quem.estacaoId !== null) {
    throw new RecusaNaTransacao(operacao, alvoId, "sem_sessao", "A estação da cozinha não muda cargos nem acessos. Entre com seu usuário. Nada foi feito.");
  }
}

// ---------------------------------------------------------------- H1, H2 e a quarentena

/**
 * As travas do sócio investidor (decisão 0011, seção 2, hipóteses H1, H2 e H5), conferidas DENTRO da transação, já com a
 * trava das mudanças de cargo e a pessoa travada. Só valem quando a mudança mexe em quem é (ou, na volta, foi) sócio
 * investidor (`ehOuFoi`):
 * - H5, a quarentena: o sócio investidor que recebeu o cargo há menos de `horasDaQuarentenaDoSocio()` horas (24 h) ainda
 *   não é "outro sócio investidor": não mexe em outro sócio investidor e não conta para H1. Assim uma conta de sócio
 *   investidor criada agora (por exemplo, pelo programador) espera 24 h antes de mexer no sócio investidor de verdade, que
 *   já foi avisado no sino quando ela nasceu.
 * - H1, o último: ninguém desliga nem tira o cargo de sócio investidor do ÚLTIMO sócio investidor ativo e fora da
 *   quarentena da empresa (de qualquer unidade), nem o programador. A empresa nunca fica sem quem dá todos os cargos.
 * - H2, quem mexe nele: só outro sócio investidor (agindo como sócio investidor, fora da quarentena) desliga, dá ou tira
 *   cargo, readmite, zera o segundo fator ou troca o código do tablet de quem é (ou, na volta, foi) sócio investidor. O
 *   programador continua dando o cargo de sócio investidor a outra pessoa e mexendo no sócio gerente; mas não tira do ar
 *   o sócio investidor (nem fica com a conta dele readmitindo-o com usuário e senha seus, nem zera o segundo fator dele,
 *   o que o deixaria fora até configurar de novo), nem muda os cargos dele (o cargo de contador, por exemplo, tiraria o
 *   desconto dele).
 * `tiraSocio`: a mudança tira a pessoa da conta dos sócios investidores ativos (desligar quem é, ou tirar o cargo dele).
 * Cada recusa daqui também vai ao sino dos sócios investidores (`avisoAosSocios`). `cargo`: o cargo dado ou tirado.
 */
export async function conferirSocioInvestidor(trx: Banco, quem: Ator, operacao: string, alvoId: number, ehOuFoi: boolean, tiraSocio: boolean, cargo?: string): Promise<void> {
  if (!ehOuFoi && !tiraSocio) return;
  const horas = horasDaQuarentenaDoSocio();
  const aviso = { cargo };
  if (quem.cargoAtivo === "dono" && !(await socioForaDaQuarentena(trx, quem.usuarioId, horas)))
    throw new RecusaNaTransacao(
      operacao,
      alvoId,
      "socio_investidor_em_quarentena",
      `Você recebeu o cargo de sócio investidor há menos de ${horas} horas. Até completar ${horas} horas, você não desliga, não dá nem tira cargo, não readmite, não zera o segundo fator e não troca o código de outro sócio investidor.`,
      aviso,
    );
  if (tiraSocio) {
    const outros = await sql<{ n: number }>`
      SELECT count(DISTINCT u.id)::int AS n FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
      WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL AND u.id <> ${alvoId} AND ${foraDaQuarentena(horas)}`.execute(trx);
    if (outros.rows[0]!.n === 0)
      throw new RecusaNaTransacao(
        operacao,
        alvoId,
        "ultimo_socio_investidor",
        `Esta pessoa é o único sócio investidor ativo da empresa (quem recebeu o cargo há menos de ${horas} horas ainda não conta). Ninguém desliga nem tira o cargo dele.`,
        aviso,
      );
  }
  if (quem.cargoAtivo !== "dono")
    throw new RecusaNaTransacao(
      operacao,
      alvoId,
      "socio_investidor",
      "Só outro sócio investidor desliga, dá ou tira cargo, readmite, zera o segundo fator ou troca o código de quem é ou foi sócio investidor.",
      aviso,
    );
}

/** A pessoa já teve o cargo de sócio investidor alguma vez (vigente ou no histórico). */
export async function foiSocioInvestidor(trx: Banco, usuarioId: number): Promise<boolean> {
  const r = await sql<{ foi: boolean }>`SELECT EXISTS (SELECT 1 FROM usuario_perfil WHERE usuario_id = ${usuarioId} AND perfil_codigo = 'dono') AS foi`.execute(trx);
  return r.rows[0]!.foi;
}
