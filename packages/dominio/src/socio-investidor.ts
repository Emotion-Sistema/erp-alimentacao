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

/**
 * Quem age já passou da quarentena no cargo `cargo` (algum cargo vigente dele com esse código já passou dela). Vale para o
 * sócio investidor (H5) e, desde a revisão do PR 366, para o programador (H7 da decisão 0011): o mesmo `criado_em`, a
 * mesma isenção do cargo sem autor (o programador da semente e o que nasceu fora do sistema) e as mesmas horas.
 */
export async function cargoForaDaQuarentena(trx: Banco, usuarioId: number, cargo: "dono" | "programador", horas: number): Promise<boolean> {
  const r = await sql<{ ok: boolean }>`
    SELECT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = ${usuarioId} AND p.perfil_codigo = ${cargo}
      AND p.removido_em IS NULL AND ${foraDaQuarentena(horas)}) AS ok`.execute(trx);
  return r.rows[0]!.ok;
}
/** Quem age é sócio investidor fora da quarentena (algum cargo de sócio investidor vigente dele já passou dela). */
const socioForaDaQuarentena = (trx: Banco, usuarioId: number, horas: number) => cargoForaDaQuarentena(trx, usuarioId, "dono", horas);

/** Tipo do aviso dos sócios investidores (catálogo em `central-de-alertas-comum.ts`). */
export const TIPO_DO_AVISO_DO_SOCIO = "usuarios.socio_investidor";

/** Janela do agrupamento dos avisos de recusa (item 2 da 3ª rodada da revisão do PR 357). */
export const MINUTOS_DO_AGRUPAMENTO_DA_RECUSA = 10;

/**
 * Janela do agrupamento dos avisos de login bloqueado (4ª rodada da revisão do PR 357): 24 h. O bloqueio dura 15 minutos;
 * com a janela de 10 minutos das recusas, quem repete as 5 senhas erradas a cada 15 minutos faria um aviso urgente novo a
 * cada bloqueio (96 por dia) e enterraria o resto. Enquanto o aviso não é visto, os bloqueios seguintes entram nele.
 */
export const MINUTOS_DO_AGRUPAMENTO_DO_BLOQUEIO = 24 * 60;

/** Operação do aviso de login bloqueado (sem autor: quem errou a senha não entrou). */
export const OPERACAO_LOGIN_BLOQUEADO = "login_bloqueado";
/** Tentativas de fora dos aparelhos conhecidos trancadas para um login (Portão 3, A1). */
export const OPERACAO_LOGIN_BLOQUEADO_DE_FORA = "login_bloqueado_de_fora";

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
    definir_senha: [
      `definiu uma senha provisória nova para ${alvo}: as sessões abertas dele foram encerradas e ele cria a senha dele no próximo login`,
      `tentou definir uma senha nova para ${alvo}`,
    ],
    // Pessoas de teste da homologação (comando erp pessoas-de-teste): a senha conhecida de teste, sem troca no 1º acesso.
    senha_de_teste: [
      `definiu a senha de teste de ${alvo}${c ? `, com o cargo de ${c}` : ""} (a senha conhecida dos testes, sem troca no primeiro acesso)`,
      `tentou definir a senha de teste de ${alvo}`,
    ],
  };
  const [sim, nao] = feito[operacao] ?? [`mexeu em ${alvo}`, `tentou mexer em ${alvo}`];
  return recusada ? `${nao}, e o sistema recusou` : sim;
}

type EventoDoSocio = { operacao: string; alvoId: number; cargo?: string };
type Destino = { usuario_id: number; unidade_id: number };
type Aviso = { texto: string; dados: Record<string, unknown> };

/**
 * Quem recebe o aviso (H5 da decisão 0011): TODOS os sócios investidores ativos, de qualquer unidade, e a pessoa mexida
 * (o sócio investidor desligado ou que perdeu o cargo). Uma linha por pessoa e por unidade em que ela tem algum cargo
 * vigente: a caixa de avisos é a da unidade com que a pessoa entra, e o aviso aparece qualquer que seja essa unidade
 * (item 3 da 3ª rodada da revisão do PR 357; antes ia só à primeira unidade, e quem entrava pela outra não via).
 */
async function destinosDoAviso(exec: Banco, alvoId: number): Promise<Destino[]> {
  return (
    await sql<Destino>`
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

/** Nome e matrícula de quem foi mexido, para o texto do aviso (ou nulo, se a pessoa não existe). */
async function nomeDoAlvo(exec: Banco, alvoId: number): Promise<string | null> {
  const alvo = await exec.selectFrom("usuario").select(["nome", "matricula"]).where("id", "=", alvoId).executeTakeFirst();
  return alvo ? `${alvo.nome} (matrícula ${formatarMatricula(alvo.matricula)})` : null;
}

const SE_NAO_RECONHECE = "Se você não reconhece isso, fale com os outros sócios agora.";

/** O texto e os dados do aviso. */
async function montarAviso(exec: Banco, quem: Ator, ev: EventoDoSocio, recusada: boolean): Promise<Aviso | null> {
  const alvo = await nomeDoAlvo(exec, ev.alvoId);
  if (!alvo) return null;
  const quando = new Date();
  const texto =
    `Sócio investidor: ${quem.nome} (usuário ${quem.login}, cargo ${nomeDoCargo(quem.cargoAtivo)}) ${oQueFoiFeito(ev.operacao, alvo, ev.cargo, recusada)} ` +
    `em ${quandoDoAviso.format(quando)}. ${SE_NAO_RECONHECE}`;
  const dados = { operacao: ev.operacao, alvoId: ev.alvoId, autorId: quem.usuarioId, cargoDoAutor: quem.cargoAtivo, cargo: ev.cargo ?? null, recusada, quando: quando.toISOString() };
  return { texto, dados };
}

const novoAviso = (exec: Banco, d: Destino, aviso: Aviso) =>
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
 * Entrega um aviso agrupável (recusa ou login bloqueado) a cada destinatário: se ele tem um aviso da MESMA chave (mesma
 * operação, mesmo autor e a MESMA pessoa mexida) criado dentro da janela e que ele AINDA NÃO VIU, a vez entra nele como
 * uma repetição (`aviso_repeticao`, só inserção; o aviso não muda) e a caixa mostra o contador. Senão, um aviso novo, que
 * acende o sino de novo (4ª rodada da revisão do PR 357):
 * - já visto: o aviso visto não esconde as tentativas seguintes; vem outro aviso, não lido;
 * - a pessoa mexida faz parte da chave: a tentativa contra outra pessoa tem o seu aviso, e quem é o alvo sempre recebe
 *   um aviso que diz que o alvo é ele (antes caía no aviso da primeira pessoa, com outro nome no texto).
 * Quem chama segura a trava do agrupamento (duas vezes ao mesmo tempo viram um aviso e uma repetição).
 */
async function entregarAgrupado(trx: Banco, aviso: Aviso, chave: { operacao: string; autorId: number | null; alvoId: number }, minutos: number): Promise<void> {
  for (const d of await destinosDoAviso(trx, chave.alvoId)) {
    const aberto = (
      await sql<{ id: string }>`
        SELECT a.id::text AS id FROM aviso a
        WHERE a.unidade_id = ${d.unidade_id} AND a.para_usuario_id = ${d.usuario_id} AND a.tipo = ${TIPO_DO_AVISO_DO_SOCIO}
          AND a.dados->>'recusada' = 'true' AND a.dados->>'operacao' = ${chave.operacao}
          AND a.dados->'autorId' = ${JSON.stringify(chave.autorId)}::jsonb AND a.dados->'alvoId' = ${JSON.stringify(chave.alvoId)}::jsonb
          AND a.criado_em > clock_timestamp() - make_interval(mins => ${minutos})
          AND NOT EXISTS (SELECT 1 FROM aviso_destino v WHERE v.aviso_id = a.id AND v.usuario_id = ${d.usuario_id} AND v.visto_em IS NOT NULL)
        ORDER BY a.id DESC LIMIT 1`.execute(trx)
    ).rows[0];
    if (aberto)
      await sql`INSERT INTO aviso_repeticao (aviso_id, dados) VALUES (${aberto.id}::bigint, ${JSON.stringify({ alvoId: chave.alvoId, cargo: aviso.dados.cargo ?? null })}::jsonb)`.execute(trx);
    else await novoAviso(trx, d, aviso);
  }
}

/**
 * Aviso de uma tentativa RECUSADA (H1, H2 ou a quarentena), depois de desfeita a transação, pela conexão comum. Agrupado
 * (3ª rodada da revisão do PR 357: trinta tentativas geravam trinta avisos urgentes e enterravam o que importa): para cada
 * destinatário (e unidade), no máximo um aviso de recusa NÃO VISTO por autor, por tipo de operação e por pessoa mexida a
 * cada 10 minutos, contados do primeiro (`entregarAgrupado`). Passados os 10 minutos, ou depois de visto, a próxima
 * tentativa abre outro aviso. A trava por autor e operação faz duas tentativas ao mesmo tempo virarem um aviso e uma
 * repetição, não dois avisos.
 */
async function avisarRecusaAosSocios(db: Banco, quem: Ator, ev: EventoDoSocio): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`aviso_do_socio:recusa:${quem.usuarioId}:${ev.operacao}`}))`.execute(trx);
    const aviso = await montarAviso(trx, quem, ev, true);
    if (!aviso) return;
    await entregarAgrupado(trx, aviso, { operacao: ev.operacao, autorId: quem.usuarioId, alvoId: ev.alvoId }, MINUTOS_DO_AGRUPAMENTO_DA_RECUSA);
  });
}

/**
 * Aviso urgente de login BLOQUEADO (4ª rodada da revisão do PR 357; H6 da decisão 0011): quando 5 senhas erradas
 * seguidas bloqueiam por 15 minutos o login de um sócio investidor ou de um programador, os sócios investidores (e a
 * própria pessoa) ficam sabendo: alguém pode estar tentando a senha, ou mantendo a conta bloqueada de propósito
 * (repetindo as 5 senhas erradas a cada 15 minutos). Sem autor (quem errou não entrou; o endereço dele fica na
 * auditoria). Agrupado como as recusas (`entregarAgrupado`), mas com a janela de 24 h: enquanto o aviso não é visto, os
 * bloqueios seguintes entram nele ("bloqueado 5 vezes desde..."); visto, o próximo bloqueio abre outro. Pela conexão
 * comum, numa transação própria, depois de gravado o bloqueio. Para os outros cargos, nada.
 */
export async function avisarBloqueioDoLogin(db: Banco, usuarioId: number, minutosDoBloqueio: number, de: "aparelho" | "fora" = "aparelho"): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`aviso_do_socio:bloqueio:${usuarioId}`}))`.execute(trx);
    const cargos = await sql<{ perfil_codigo: string }>`
      SELECT DISTINCT perfil_codigo FROM usuario_perfil WHERE usuario_id = ${usuarioId} AND removido_em IS NULL AND perfil_codigo IN ('dono', 'programador')
      ORDER BY perfil_codigo`.execute(trx);
    if (cargos.rows.length === 0) return;
    const alvo = await nomeDoAlvo(trx, usuarioId);
    if (!alvo) return;
    const cargo = cargos.rows.some((c) => c.perfil_codigo === "dono") ? "dono" : "programador";
    const quando = new Date();
    // De fora (Portão 3): quem errou não estava num aparelho conhecido; só a porta de fora fica trancada para a pessoa.
    const texto =
      de === "fora"
        ? `Sócio investidor: alguém fora dos aparelhos conhecidos errou a senha de ${alvo}, com o cargo de ${nomeDoCargo(cargo)}, ` +
          `muitas vezes seguidas (até ${quandoDoAviso.format(quando)}), e as tentativas de fora para esse login estão trancadas por um tempo. Nos ` +
          `aparelhos onde ele já entrou, o login continua funcionando. Se não foi ele, alguém está tentando a senha; o endereço de quem tentou fica ` +
          `na auditoria. ${SE_NAO_RECONHECE}`
        : `Sócio investidor: o login de ${alvo}, com o cargo de ${nomeDoCargo(cargo)}, foi bloqueado por ${minutosDoBloqueio} minutos depois de 5 senhas ` +
          `erradas seguidas, em ${quandoDoAviso.format(quando)}. Se não foi ele, alguém está tentando a senha ou mantendo a conta bloqueada; o endereço de ` +
          `quem tentou fica na auditoria. ${SE_NAO_RECONHECE}`;
    // De fora tem a sua própria chave de agrupamento: não entra no aviso de um bloqueio do aparelho (outro texto).
    const operacao = de === "fora" ? OPERACAO_LOGIN_BLOQUEADO_DE_FORA : OPERACAO_LOGIN_BLOQUEADO;
    const dados = { operacao, alvoId: usuarioId, autorId: null, cargoDoAutor: null, cargo, recusada: true, quando: quando.toISOString() };
    await entregarAgrupado(trx, { texto, dados }, { operacao, autorId: null, alvoId: usuarioId }, MINUTOS_DO_AGRUPAMENTO_DO_BLOQUEIO);
  });
}

/** Operação do aviso de segundo fator bloqueado (sem autor: quem errou o código não terminou de entrar). */
export const OPERACAO_SEGUNDO_FATOR_BLOQUEADO = "segundo_fator_bloqueado";
/** O teto do dia do segundo fator (Portão 3, M5). */
export const OPERACAO_SEGUNDO_FATOR_TETO_DO_DIA = "segundo_fator_teto_do_dia";

/**
 * Aviso urgente de SEGUNDO FATOR bloqueado (Portão 3, M5): quem erra o código do aplicativo autenticador já acertou a senha,
 * então a senha da pessoa pode ter vazado. Vai aos sócios investidores e à própria pessoa, qualquer que seja o cargo (só os
 * cargos de confiança usam o segundo fator). `motivo`: "bloqueio" (5 códigos errados, 15 minutos) ou "teto_do_dia" (o
 * teto do dia: só amanhã ou depois que um sócio zerar o segundo fator). Agrupado como o login bloqueado (24 h enquanto
 * não visto). Pela conexão comum, numa transação própria, depois de gravado o bloqueio.
 */
export async function avisarBloqueioDoSegundoFator(db: Banco, usuarioId: number, motivo: "bloqueio" | "teto_do_dia", numeros: { minutos: number; erros: number }): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`aviso_do_socio:segundo_fator:${usuarioId}`}))`.execute(trx);
    const cargos = (
      await sql<{ perfil_codigo: string }>`
        SELECT DISTINCT perfil_codigo FROM usuario_perfil WHERE usuario_id = ${usuarioId} AND removido_em IS NULL ORDER BY perfil_codigo`.execute(trx)
    ).rows.map((c) => c.perfil_codigo);
    const alvo = await nomeDoAlvo(trx, usuarioId);
    if (!alvo) return;
    const cargo = cargos.includes("dono") ? "dono" : (cargos[0] ?? null);
    const quando = new Date();
    const oQue =
      motivo === "bloqueio"
        ? `foi bloqueado por ${numeros.minutos} minutos depois de 5 códigos errados seguidos`
        : `chegou a ${numeros.erros} códigos errados hoje e ficou bloqueado até amanhã (ou até um sócio zerar o segundo fator dele)`;
    const texto =
      `Sócio investidor: o segundo fator (o código do aplicativo autenticador) de ${alvo}${cargo ? `, com o cargo de ${nomeDoCargo(cargo)},` : ""} ${oQue}, ` +
      `em ${quandoDoAviso.format(quando)}. Quem digita o código já acertou a senha: se não foi ele, a senha dele vazou e precisa ser trocada agora; o ` +
      `endereço de quem tentou fica na auditoria. ${SE_NAO_RECONHECE}`;
    // O teto do dia tem a sua própria chave: não some como mais uma repetição dentro do aviso dos bloqueios de 15 minutos.
    const operacao = motivo === "teto_do_dia" ? OPERACAO_SEGUNDO_FATOR_TETO_DO_DIA : OPERACAO_SEGUNDO_FATOR_BLOQUEADO;
    const dados = { operacao, alvoId: usuarioId, autorId: null, cargoDoAutor: null, cargo, recusada: true, motivo, quando: quando.toISOString() };
    await entregarAgrupado(trx, { texto, dados }, { operacao, autorId: null, alvoId: usuarioId }, MINUTOS_DO_AGRUPAMENTO_DO_BLOQUEIO);
  });
}

/**
 * Zera o segundo fator de alguém PELO TERMINAL DO SERVIDOR (`erp zerar-segundo-fator <login>`, H6 da decisão 0011): o
 * caminho do sócio investidor único que perdeu o celular sem programador no sistema (H2: pelo sistema, só outro sócio
 * investidor ou o programador zera, desde 19/12/2026). Só quem tem
 * acesso ao servidor chega aqui, como no primeiro acesso: não há rota nem tela. Faz o mesmo que o zerar pela tela (o
 * segredo sai, as sessões abertas caem), na trava das mudanças de cargo, registra na auditoria (sem autor, com
 * `via: "terminal_do_servidor"`) e avisa na hora, sem agrupar, todos os sócios investidores ativos e a própria pessoa.
 * `login`: o nome de usuário (só a pessoa ativa).
 */
export async function zerarSegundoFatorPeloServidor(db: Banco, login: string): Promise<{ id: number; nome: string; login: string }> {
  const digitado = login.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(digitado) || !/[a-z]/.test(digitado)) throw new ErroDeRegra("dados_invalidos", "Informe o nome de usuário (login) da pessoa, por exemplo maria.silva.");
  return db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DAS_MUDANCAS_DE_CARGO}))`.execute(trx);
    const u = (
      await sql<{ id: number; nome: string; login: string; ativo: boolean }>`
        SELECT id, nome, login, ativo FROM usuario WHERE lower(login) = ${digitado} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!u) throw new ErroDeRegra("nao_encontrado", `Não há ninguém com o login "${digitado}".`);
    if (!u.ativo) throw new ErroDeRegra("conflito", `"${u.login}" está desligado. Readmita a pessoa antes (pela tela Funcionários).`);
    await trx
      .updateTable("usuario")
      .set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null, totp_erros: 0, totp_bloqueado_ate: null })
      .where("id", "=", u.id)
      .execute();
    // O teto do dia do segundo fator (Portão 3, M5) também volta a zero.
    await sql`DELETE FROM limite_tentativa WHERE chave = ${`2f:dia:${u.id}`}`.execute(trx);
    await trx.updateTable("sessao").set({ revogada_em: new Date() }).where("usuario_id", "=", u.id).where("revogada_em", "is", null).execute();
    await auditar(trx, {
      usuarioId: null,
      acao: "segundo_fator.reiniciar",
      resultado: "permitido",
      alvoTipo: "usuario",
      alvoId: u.id,
      detalhes: { operacao: "reiniciar_segundo_fator", via: "terminal_do_servidor" },
      ip: null,
    });
    const alvo = (await nomeDoAlvo(trx, u.id))!;
    const quando = new Date();
    const texto =
      `Sócio investidor: pelo terminal do servidor (comando erp zerar-segundo-fator), o segundo fator (o aplicativo autenticador) de ${alvo} foi ` +
      `zerado e as sessões abertas dele foram encerradas, em ${quandoDoAviso.format(quando)}. Só quem tem acesso ao servidor faz isso. ${SE_NAO_RECONHECE}`;
    const dados = { operacao: "reiniciar_segundo_fator", alvoId: u.id, autorId: null, cargoDoAutor: null, cargo: null, recusada: false, via: "terminal_do_servidor", quando: quando.toISOString() };
    for (const d of await destinosDoAviso(trx, u.id)) await novoAviso(trx, d, { texto, dados });
    return { id: u.id, nome: u.nome, login: u.login };
  });
}

/**
 * Aviso imediato aos sócios investidores (H5 da decisão 0011) de uma mudança feita PELO TERMINAL DO SERVIDOR, sem autor
 * (como `zerarSegundoFatorPeloServidor`): o texto diz o comando. Na mesma transação da mudança, nunca agrupado.
 */
export async function avisarSociosPeloTerminal(trx: Banco, comando: string, ev: EventoDoSocio): Promise<void> {
  const alvo = await nomeDoAlvo(trx, ev.alvoId);
  if (!alvo) return;
  const quando = new Date();
  const texto =
    `Sócio investidor: pelo terminal do servidor (comando ${comando}), quem tem acesso ao servidor ${oQueFoiFeito(ev.operacao, alvo, ev.cargo, false)} ` +
    `em ${quandoDoAviso.format(quando)}. Só quem tem acesso ao servidor faz isso. ${SE_NAO_RECONHECE}`;
  const dados = { operacao: ev.operacao, alvoId: ev.alvoId, autorId: null, cargoDoAutor: null, cargo: ev.cargo ?? null, recusada: false, via: "terminal_do_servidor", quando: quando.toISOString() };
  for (const d of await destinosDoAviso(trx, ev.alvoId)) await novoAviso(trx, d, { texto, dados });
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

const mensagemDaQuarentena = (horas: number) =>
  `Você recebeu o cargo de sócio investidor há menos de ${horas} horas. Até completar ${horas} horas, você não desliga, não dá nem tira cargo, não readmite, não zera o segundo fator, não troca o código nem define senha nova de outro sócio investidor.`;

/**
 * Os cargos que a quarentena protege (H7 da decisão 0011, 2ª rodada da revisão do PR 366): os de sócio (investidor e
 * gerente) e o de Programador. Quem está em quarentena não mexe em quem tem (ou, na volta, teve) um deles: tomar a conta de
 * um Programador antigo (zerando o segundo fator e definindo a senha dele) era o caminho para mexer no sócio investidor na
 * hora, e a quarentena não servia para nada.
 */
export const CARGOS_PROTEGIDOS_PELA_QUARENTENA: readonly string[] = ["dono", "gerente_geral", "programador"];

/**
 * Em que quarentena quem age está agora, pelo cargo ATIVO: "dono" (recebeu o cargo de sócio investidor há menos de
 * `horas`), "programador" (recebeu o de Programador há menos de `horas`) ou nenhuma. O cargo sem autor (primeiro acesso e
 * dados fictícios) nunca está em quarentena.
 */
async function quarentenaDeQuemAge(trx: Banco, quem: Ator, horas: number): Promise<"dono" | "programador" | null> {
  if (quem.cargoAtivo !== "dono" && quem.cargoAtivo !== "programador") return null;
  return (await cargoForaDaQuarentena(trx, quem.usuarioId, quem.cargoAtivo, horas)) ? null : quem.cargoAtivo;
}
const motivoDaQuarentena = (q: "dono" | "programador") => (q === "dono" ? "socio_investidor_em_quarentena" : "programador_em_quarentena");
const nomeNaQuarentena = (q: "dono" | "programador") => (q === "dono" ? "sócio investidor" : "Programador");

/**
 * A quarentena de quem VÊ a tela Funcionários (decisão 0011, H5 e H7): o cargo ativo em quarentena ("dono" ou
 * "programador") e as horas dela, ou nulo. Só para a tela esconder o que o servidor recusaria (dar ou tirar cargo,
 * desligar, código e segundo fator de quem é sócio ou Programador; senha nova de qualquer pessoa; dar o cargo de
 * Programador, para o sócio investidor em quarentena). Cada ação continua conferida de novo na API, na transação.
 */
export async function quarentenaDeQuemVe(db: Banco, quem: Ator): Promise<{ cargo: "dono" | "programador"; horas: number } | null> {
  const horas = horasDaQuarentenaDoSocio();
  const cargo = await quarentenaDeQuemAge(db, quem, horas);
  return cargo ? { cargo, horas } : null;
}

/**
 * A quarentena de quem AGE (sócio investidor ou Programador novo; H5 e H7 da decisão 0011) para "Definir nova senha", que
 * vale sobre QUALQUER pessoa: a senha nova entrega a conta de quem a recebe a quem define. O programador e o sócio
 * investidor que já passaram da quarentena definem.
 */
export async function conferirQuarentenaDeQuemAge(trx: Banco, quem: Ator, operacao: string, alvoId: number): Promise<void> {
  const horas = horasDaQuarentenaDoSocio();
  const q = await quarentenaDeQuemAge(trx, quem, horas);
  if (q)
    throw new RecusaNaTransacao(
      operacao,
      alvoId,
      motivoDaQuarentena(q),
      `Você recebeu o cargo de ${nomeNaQuarentena(q)} há menos de ${horas} horas. Até completar ${horas} horas, você não define senha nova para ninguém.`,
      {},
    );
}

/**
 * H7 (2ª rodada da revisão do PR 366): quem está em quarentena (sócio investidor ou Programador novo) não desliga, não dá
 * nem tira cargo, não readmite, não zera o segundo fator e não troca o código de quem tem cargo de sócio (investidor ou
 * gerente) ou de Programador (`cargosDoAlvo`: os cargos de agora; na volta, também os que a pessoa já teve). Nas outras
 * pessoas, age normalmente. A recusa vai à auditoria e ao sino dos sócios investidores.
 */
export async function conferirQuarentenaSobreProtegido(trx: Banco, quem: Ator, operacao: string, alvoId: number, cargosDoAlvo: readonly string[], cargo?: string): Promise<void> {
  if (!cargosDoAlvo.some((c) => CARGOS_PROTEGIDOS_PELA_QUARENTENA.includes(c))) return;
  const horas = horasDaQuarentenaDoSocio();
  const q = await quarentenaDeQuemAge(trx, quem, horas);
  if (q)
    throw new RecusaNaTransacao(
      operacao,
      alvoId,
      motivoDaQuarentena(q),
      `Você recebeu o cargo de ${nomeNaQuarentena(q)} há menos de ${horas} horas. Até completar ${horas} horas, você não desliga, não dá nem tira cargo, não readmite, não zera o segundo fator, não troca o código nem define senha nova de quem é sócio ou Programador.`,
      { cargo },
    );
}

/** Os cargos que a pessoa tem ou já teve (vigentes e no histórico), para a volta (readmitir). */
export async function cargosQueJaTeve(trx: Banco, usuarioId: number): Promise<string[]> {
  const r = await sql<{ perfil_codigo: string }>`SELECT DISTINCT perfil_codigo FROM usuario_perfil WHERE usuario_id = ${usuarioId}`.execute(trx);
  return r.rows.map((x) => x.perfil_codigo);
}

/** Merecem o aviso urgente aos sócios investidores quando alguém zera o segundo fator ou define a senha (H7). */
export const avisaAoMexerNoAcesso = (cargos: readonly string[]) => cargos.some((c) => CARGOS_PROTEGIDOS_PELA_QUARENTENA.includes(c));

const mensagemDaQuarentenaDoProgramador = (horas: number) =>
  `Você recebeu o cargo de Programador há menos de ${horas} horas. Até completar ${horas} horas, você não desliga, não dá nem tira cargo, não readmite, não zera o segundo fator, não troca o código nem define senha nova de quem é sócio investidor.`;

/**
 * Quem pode DAR o cargo de Programador agora (revisão do PR 366; H7 da decisão 0011): o sócio investidor em quarentena
 * (recebeu o cargo há menos de 24 h) não cria, não dá e não readmite ninguém com o cargo de Programador. Sem isso, a conta
 * de sócio investidor em quarentena criava um Programador, que (fora da H2) mexia no sócio investidor de verdade na hora.
 * O programador novo pode dar o cargo (quem ele cria também nasce em quarentena, e todos os sócios são avisados); o que ele
 * não faz, até passar a quarentena, é mexer em quem é sócio investidor (`conferirSocioInvestidor`). A recusa vai à
 * auditoria e, quando há pessoa mexida, ao sino dos sócios.
 */
export async function conferirQuemDaProgramador(trx: Banco, quem: Ator, operacao: string, alvoId: number | undefined): Promise<void> {
  if (quem.cargoAtivo !== "dono") return;
  const horas = horasDaQuarentenaDoSocio();
  if (await socioForaDaQuarentena(trx, quem.usuarioId, horas)) return;
  throw new RecusaNaTransacao(
    operacao,
    alvoId,
    "socio_investidor_em_quarentena",
    `Você recebeu o cargo de sócio investidor há menos de ${horas} horas. Até completar ${horas} horas, você não dá o cargo de Programador a ninguém.`,
    { cargo: "programador" },
  );
}

/**
 * As travas do sócio investidor (decisão 0011, seção 2, hipóteses H1, H2 e H5), conferidas DENTRO da transação, já com a
 * trava das mudanças de cargo e a pessoa travada. Só valem quando a mudança mexe em quem é (ou, na volta, foi) sócio
 * investidor (`ehOuFoi`):
 * - H5, a quarentena: o sócio investidor que recebeu o cargo há menos de `horasDaQuarentenaDoSocio()` horas (24 h) ainda
 *   não é "outro sócio investidor": não mexe em outro sócio investidor e não conta para H1. Assim uma conta de sócio
 *   investidor criada agora (por exemplo, pelo programador) espera 24 h antes de mexer no sócio investidor de verdade, que
 *   já foi avisado no sino quando ela nasceu. Desde a revisão do PR 366 (H7), o programador NOVO também espera as mesmas
 *   horas para mexer em quem é sócio investidor (motivo `programador_em_quarentena`); passadas elas, ele age sem esperar.
 * - H1, o último: ninguém desliga nem tira o cargo de sócio investidor do ÚLTIMO sócio investidor ativo e fora da
 *   quarentena da empresa (de qualquer unidade), nem o programador. A empresa nunca fica sem quem dá todos os cargos.
 * - H2, quem mexe nele: só outro sócio investidor (agindo como sócio investidor, fora da quarentena) ou o PROGRAMADOR
 *   desliga, dá ou tira cargo, readmite, zera o segundo fator, troca o código do tablet ou define senha nova de quem é
 *   (ou, na volta, foi) sócio investidor. O programador ficou fora da H2 com a resposta do responsável de 19/12/2026:
 *   "Programador mexe em tudo! Ok para o que falou. Programador pode conseguir excluir qualquer um, inclusive em casos de
 *   perda de celular ou senha." ("Ok para o que falou": H1, a trava única, H3, o aviso e ninguém mexer em si mesmo
 *   continuam valendo para ele.)
 * `tiraSocio`: a mudança tira a pessoa da conta dos sócios investidores ativos (desligar quem é, ou tirar o cargo dele).
 * Cada recusa daqui também vai ao sino dos sócios investidores (`avisoAosSocios`). `cargo`: o cargo dado ou tirado.
 */
export async function conferirSocioInvestidor(trx: Banco, quem: Ator, operacao: string, alvoId: number, ehOuFoi: boolean, tiraSocio: boolean, cargo?: string): Promise<void> {
  if (!ehOuFoi && !tiraSocio) return;
  const horas = horasDaQuarentenaDoSocio();
  const aviso = { cargo };
  if (quem.cargoAtivo === "dono" && !(await socioForaDaQuarentena(trx, quem.usuarioId, horas)))
    throw new RecusaNaTransacao(operacao, alvoId, "socio_investidor_em_quarentena", mensagemDaQuarentena(horas), aviso);
  // H7 (revisão do PR 366): o programador novo também espera a quarentena para mexer em quem é sócio investidor. O
  // programador que já passou dela (e o que nasceu sem autor) segue fora da H2.
  if (quem.cargoAtivo === "programador" && !(await cargoForaDaQuarentena(trx, quem.usuarioId, "programador", horas)))
    throw new RecusaNaTransacao(operacao, alvoId, "programador_em_quarentena", mensagemDaQuarentenaDoProgramador(horas), aviso);
  if (tiraSocio) {
    const outros = await sql<{ n: number }>`
      SELECT count(DISTINCT u.id)::int AS n FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
      WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL AND u.id <> ${alvoId} AND ${foraDaQuarentena(horas)}`.execute(trx);
    if (outros.rows[0]!.n === 0)
      throw new RecusaNaTransacao(
        operacao,
        alvoId,
        "ultimo_socio_investidor",
        `Esta pessoa é o único sócio investidor ativo da empresa (quem recebeu o cargo há menos de ${horas} horas ainda não conta). Ninguém desliga nem tira o cargo dele, nem o programador.`,
        aviso,
      );
  }
  if (quem.cargoAtivo !== "dono" && quem.cargoAtivo !== "programador")
    throw new RecusaNaTransacao(
      operacao,
      alvoId,
      "socio_investidor",
      "Só outro sócio investidor ou o programador desliga, dá ou tira cargo, readmite, zera o segundo fator, troca o código ou define senha nova de quem é ou foi sócio investidor.",
      aviso,
    );
}

/** A pessoa já teve o cargo de sócio investidor alguma vez (vigente ou no histórico). */
export async function foiSocioInvestidor(trx: Banco, usuarioId: number): Promise<boolean> {
  const r = await sql<{ foi: boolean }>`SELECT EXISTS (SELECT 1 FROM usuario_perfil WHERE usuario_id = ${usuarioId} AND perfil_codigo = 'dono') AS foi`.execute(trx);
  return r.rows[0]!.foi;
}
