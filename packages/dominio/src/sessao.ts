import { createHash, randomBytes } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
import { z } from "zod";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { conferirSenha, hashParaTempoConstante, hashSenha, SENHA_MINIMO } from "./senha";
import { CARGOS, exigeSegundoFator, pode, type Acao } from "./permissoes";
import { matriculaDigitada } from "./matricula-comum";
import { aparelhoConhecidoDaPessoa, aparelhoDaLoja, auditarSemQuem, contagemNaJanela, auditarUmaVezNaJanela, reservarNaEntrada, resumoDoAparelho, resumoDoEndereco, zerarChaves, type ChaveDaEntrada } from "./entrada-limite";
import { resumoCurto } from "./limite-tentativa";

export const DURACAO_SESSAO_MS = 12 * 60 * 60 * 1000; // um turno longo
export const SENHA_MAX_ERROS = 5;
export const SENHA_BLOQUEIO_MIN = 15;

/**
 * Tetos das tentativas DE FORA (sem o cookie de aparelho conhecido), pela porta pública da gestão (Portão 3, A1; decisão
 * 0014, H-P3-1 a H-P3-6). Só erros contam (a entrada certa devolve a reserva dela). `alvo` é a pessoa achada ou, se não
 * existe, o que foi digitado (resumido): o comportamento é o mesmo e não revela quem existe.
 */
export const LIMITE_DE_FORA = {
  /** Do mesmo endereço para a mesma pessoa: 5 em 10 minutos (o mesmo do bloqueio de sempre) e 20 por dia. */
  alvoEndereco10min: SENHA_MAX_ERROS,
  alvoEnderecoDia: 20,
  /** Do mesmo endereço, somando todas as pessoas (uma senha comum testada em muitas contas): 20 em 10 minutos e 100 por dia. */
  endereco10min: 20,
  enderecoDia: 100,
  /** De fora, para a mesma pessoa, somando todos os endereços: 20 por hora e 50 por dia. */
  alvoHora: 20,
  alvoDia: 50,
  /**
   * Num aparelho da loja (revisão do PR 467, 3ª rodada): a mesma pessoa, somando TODOS os aparelhos, 20 por hora e 50 por
   * dia. Quem junta cookies de vários aparelhos não ganha cotas novas contra a mesma pessoa.
   */
  alvoNaLojaHora: 20,
  alvoNaLojaDia: 50,
  /**
   * Login que NÃO existe, somando todos os endereços: 1.000 em 10 minutos (o processador do argon2 de mentira). Só para quem
   * não existe (revisão do PR 467, MÉDIO 3): um teto geral para todos travaria o primeiro acesso e o sócio fora da loja.
   */
  inexistente10min: 1000,
} as const;
/** Login que não existe: no máximo 200 registros por hora na auditoria (o resto fica só no contador). */
export const AUDITORIA_DE_LOGIN_INEXISTENTE_POR_HORA = 200;

/** Ações que, feitas na estação da cozinha, pedem o código pessoal de novo (RC-12, item 7). */
export const ACOES_QUE_PEDEM_CODIGO: readonly Acao[] = ["producao.sensivel"];

/** Quem está fazendo a ação, sempre obtido no servidor (sessão ou estação). */
export interface Ator {
  usuarioId: number;
  nome: string;
  login: string;
  /** Matrícula (decisão 0063): só para mostrar (topo, Minha conta). Nunca autoriza nada. Fora da sessão, pode faltar. */
  matricula?: number | null;
  /** Todos os cargos vigentes da pessoa. */
  cargos: string[];
  /** O cargo com que ela está agindo agora. A permissão vem SÓ dele. */
  cargoAtivo: string | null;
  unidadeId: number | null;
  sessaoId: string | null;
  estacaoId: number | null;
  segundoFator: "nao_exige" | "pendente" | "ok";
  segundoFatorConfigurado: boolean;
  /** Na estação: a pessoa redigitou o código nesta ação. */
  codigoConfirmado: boolean;
  ip: string | null;
}

/** `login`: o nome de usuário OU a matrícula (decisão 0063: só números é matrícula, com ou sem os zeros da frente). */
export const dadosEntrada = z.object({
  login: z.string().trim().min(1).max(100),
  senha: z.string().min(1).max(200),
});

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const novoToken = () => randomBytes(32).toString("base64url");

/** Cargos vigentes (não removidos), na ordem do catálogo, com a unidade de cada um. */
export async function cargosVigentes(db: Banco, usuarioId: number): Promise<{ cargo: string; unidadeId: number }[]> {
  const linhas = await db
    .selectFrom("usuario_perfil")
    .select(["perfil_codigo", "unidade_id"])
    .where("usuario_id", "=", usuarioId)
    .where("removido_em", "is", null)
    .execute();
  const ordem = (c: string) => {
    const i = (CARGOS as readonly string[]).indexOf(c);
    return i < 0 ? 999 : i;
  };
  return linhas.map((l) => ({ cargo: l.perfil_codigo, unidadeId: l.unidade_id })).sort((a, b) => ordem(a.cargo) - ordem(b.cargo));
}

/**
 * Acha a pessoa pelo que foi digitado no campo de entrada (decisão 0063): só números é SEMPRE a MATRÍCULA (nunca o nome
 * de usuário); com letra, é o nome de usuário. Não há login só de números: a migração 0081 renomeou os antigos (com
 * registro na auditoria) e o banco recusa novos (usuario_login_com_letra). Antes, "1234" sem matrícula 1234 caía no login
 * "1234", e um login antigo "N" igual à matrícula de outra pessoa gastava as tentativas DELA. Os dois caminhos levam à
 * MESMA linha da pessoa: a contagem de erros e o bloqueio (na linha) são por pessoa. `via` só vai para a auditoria.
 */
async function acharParaEntrar(db: Banco, digitado: string) {
  const colunas = ["id", "nome", "login", "senha_hash", "ativo", "senha_bloqueada_ate", "senha_provisoria"] as const;
  if (/^[0-9]+$/.test(digitado.trim())) {
    const matricula = matriculaDigitada(digitado);
    const u = matricula === null ? undefined : await db.selectFrom("usuario").select(colunas).where("matricula", "=", matricula).executeTakeFirst();
    return { usuario: u, via: "matricula" as const };
  }
  const u = await db
    .selectFrom("usuario")
    .select(colunas)
    .where((eb) => eb(eb.fn("lower", ["login"]), "=", digitado.trim().toLowerCase()))
    .executeTakeFirst();
  return { usuario: u, via: "usuario" as const };
}

/**
 * O login acaba de ser bloqueado por senhas erradas: se é de um sócio investidor ou de um programador, os sócios
 * investidores ficam sabendo (4ª rodada da revisão do PR 357; H6 da decisão 0011). Chamado por quem marcou o bloqueio
 * (só um pedido marca cada bloqueio). `de`: "fora" quando quem errou estava fora dos aparelhos conhecidos (Portão 3): a
 * pessoa continua entrando nos aparelhos dela. Import tardio: socio-investidor.ts importa este arquivo.
 */
async function avisarDoBloqueio(db: Banco, usuarioId: number, de: "aparelho" | "fora" = "aparelho"): Promise<void> {
  const { avisarBloqueioDoLogin } = await import("./socio-investidor");
  await avisarBloqueioDoLogin(db, usuarioId, SENHA_BLOQUEIO_MIN, de);
}

/** De onde veio a conferência da senha. */
export type OrigemDaEntrada = {
  ip: string | null;
  /** O cookie de aparelho conhecido que veio no pedido (o servidor confere a assinatura), ou nada. */
  aparelho?: string | null;
  /**
   * Pedido pela porta pública (a tela de entrada da gestão, que está na internet). Sem isso: um caminho de quem já está
   * dentro (a liberação na hora, o desbloqueio da tela do caixa, o "continuar no turno"), com o controle de sempre.
   */
  portaPublica?: boolean;
};

/** O teto geral dos logins que não existem (veja LIMITE_DE_FORA.inexistente10min). */
const CHAVE_DOS_INEXISTENTES = "ent:inexistente";

/**
 * As chaves das tentativas de fora (veja LIMITE_DE_FORA), da mais específica para a mais geral. `fonte`: o endereço (`e:`)
 * ou, num aparelho da loja ainda não ligado à pessoa, o aparelho (`a:`; revisão do PR 467, 2ª rodada, MÉDIO B): um
 * estranho no wi-fi aberto, no mesmo endereço, não fecha o login dos aparelhos da loja. Os totais da pessoa contam à parte:
 * pelos endereços (`ent:a`) ou pelos aparelhos da loja (`ent:al`, somando todos; revisão do PR 467, 3ª rodada).
 */
const chavesDeFora = (alvo: string, fonte: string, totaisDaPessoa: boolean): ChaveDaEntrada[] => [
  { rotulo: "alvo_endereco", chave: `ent:ae:${alvo}:${fonte}`, maximo: LIMITE_DE_FORA.alvoEndereco10min, janela: "10min" },
  { rotulo: "alvo_endereco_dia", chave: `ent:aed:${alvo}:${fonte}`, maximo: LIMITE_DE_FORA.alvoEnderecoDia, janela: "dia" },
  { rotulo: "endereco", chave: `ent:e:${fonte}`, maximo: LIMITE_DE_FORA.endereco10min, janela: "10min" },
  { rotulo: "endereco_dia", chave: `ent:ed:${fonte}`, maximo: LIMITE_DE_FORA.enderecoDia, janela: "dia" },
  ...(totaisDaPessoa
    ? [
        { rotulo: "alvo", chave: `ent:a:${alvo}`, maximo: LIMITE_DE_FORA.alvoHora, janela: "hora" as const },
        { rotulo: "alvo_dia", chave: `ent:ad:${alvo}`, maximo: LIMITE_DE_FORA.alvoDia, janela: "dia" as const },
      ]
    : [
        // Aparelho da loja: o teto da pessoa somando todos os aparelhos, numa chave própria (o wi-fi da loja não o gasta).
        { rotulo: "alvo_loja", chave: `ent:al:${alvo}`, maximo: LIMITE_DE_FORA.alvoNaLojaHora, janela: "hora" as const },
        { rotulo: "alvo_loja_dia", chave: `ent:ald:${alvo}`, maximo: LIMITE_DE_FORA.alvoNaLojaDia, janela: "dia" as const },
      ]),
];

/**
 * Confere login (ou matrícula) e senha com o controle de tentativas do login. Usada para entrar e para a liberação na hora
 * (supervisor ou gerente digita a própria senha no aparelho de outra pessoa). A auditoria vai com `acao`.
 *
 * - **Aparelho conhecido** (o cookie assinado de uma entrada certa), os caminhos de quem já está dentro e, sem o endereço
 *   de quem pede (fora do nosso proxy), o controle de sempre: 5 erros bloqueiam a PESSOA por 15 minutos; a contagem é por
 *   pessoa, pelos dois caminhos (usuário e matrícula).
 * - **De fora** pela porta pública (sem o cookie; Portão 3, A1): as tentativas contam por pessoa e endereço, por endereço e
 *   por pessoa somando os endereços (LIMITE_DE_FORA), reservadas antes de conferir a senha. Esgotar essas contas tranca só
 *   a porta de fora: a pessoa continua entrando nos aparelhos conhecidos. O bloqueio da pessoa (de um aparelho conhecido)
 *   vale também de fora.
 * - Pela porta pública, a recusa repetida (bloqueado, limite) vai para a auditoria uma vez por janela de 10 minutos, por
 *   pessoa (ou login digitado), por origem e por motivo; o login que não existe, de fora, no máximo 200 por hora.
 */
export async function conferirLoginESenha(
  db: Banco,
  dados: unknown,
  origem: OrigemDaEntrada,
  acao: "sessao.entrar" | "caixa.autorizar",
  /** Vai junto em toda auditoria desta conferência (ex.: quem pediu a liberação e qual pedido). */
  contexto: Record<string, unknown> = {},
  alvo?: { tipo: string; id: number },
  /**
   * Senha provisória (migração 0089, "Definir nova senha"): só a entrada (`entrar`) aceita, para a pessoa criar a dela.
   * Nos outros usos (a liberação no aparelho de outra pessoa, o desbloqueio da tela do caixa) é recusada: quem definiu a
   * senha provisória sabe qual é, e ela não autoriza nada em nome da pessoa.
   */
  opcoes: { aceitarSenhaProvisoria?: boolean } = {},
): Promise<{
  id: number;
  nome: string;
  login: string;
  via: "matricula" | "usuario";
  senhaProvisoria: boolean;
  /** O hash que a senha digitada conferiu (só para `entrar` conferir de novo, com a pessoa travada; nunca sai do servidor). */
  hashConferido: string;
}> {
  const parse = dadosEntrada.safeParse(dados);
  if (!parse.success) throw new ErroDeRegra("dados_invalidos", "Informe usuário e senha.");
  const { login, senha } = parse.data;
  const { usuario, via } = await acharParaEntrar(db, login);

  const mensagemBloqueio = `Muitas tentativas erradas. Tente de novo em ${SENHA_BLOQUEIO_MIN} minutos ou peça ajuda ao gerente.`;
  const contavel = !!(usuario?.ativo && usuario.senha_hash);
  // Revisão do PR 467 (MÉDIO 2): conhecido só para quem já entrou com sucesso naquele aparelho (não basta a assinatura).
  const conhecido = usuario ? await aparelhoConhecidoDaPessoa(db, origem.aparelho, usuario.id) : false;
  const deFora = !!origem.portaPublica && origem.ip !== null && !conhecido;
  // De fora, num aparelho da loja (cookie válido de qualquer pessoa, não revogado): conta pelo aparelho, não pelo endereço.
  const daLoja = deFora && (await aparelhoDaLoja(db, origem.aparelho));
  const fonteDeFora = !deFora ? "" : daLoja ? `a:${resumoDoAparelho(origem.aparelho!)}` : `e:${resumoDoEndereco(origem.ip!)}`;
  // A pessoa achada ou, sem ela, o que foi digitado (resumido: pode ser uma senha no campo errado).
  const alvoDaConta = usuario
    ? `u:${usuario.id}`
    : `d:${resumoCurto("login-digitado", via === "matricula" ? `m:${matriculaDigitada(login) ?? 0}` : login.trim().toLowerCase())}`;
  const fonte = deFora ? fonteDeFora : conhecido ? `a:${resumoDoAparelho(origem.aparelho!)}` : `i:${origem.ip ?? "-"}`;

  /**
   * A recusa sem conferir a senha: pela porta pública, uma por janela na auditoria (a chave segue o que foi esgotado: o
   * endereço, a pessoa ou os dois); pelos caminhos de dentro, todas.
   */
  const recusarSemConferir = async (motivo: string, chave: "alvo_fonte" | "fonte" | "alvo" | "global" = "alvo_fonte"): Promise<never> => {
    const registro = {
      usuarioId: usuario?.id ?? null,
      acao,
      resultado: "recusado" as const,
      alvoTipo: alvo?.tipo,
      alvoId: alvo?.id,
      detalhes: usuario ? { ...contexto, login: usuario.login, via, motivo } : { ...contexto, via, motivo },
      ip: origem.ip,
    };
    const quem = chave === "global" ? "todos" : chave === "fonte" ? fonte : chave === "alvo" ? alvoDaConta : `${alvoDaConta}:${fonte}`;
    if (origem.portaPublica) await auditarUmaVezNaJanela(db, `entrada-recusa:${acao}:${quem}:${motivo}`, registro);
    else await auditar(db, registro);
    throw new ErroDeRegra("bloqueado", mensagemBloqueio);
  };

  let deForaReserva: Awaited<ReturnType<typeof reservarNaEntrada>> | null = null;
  if (deFora) {
    // O bloqueio da pessoa (marcado por erros num aparelho conhecido) vale também de fora.
    if (contavel) {
      const travada = await sql<{ id: number }>`SELECT id FROM usuario WHERE id = ${usuario!.id} AND senha_bloqueada_ate > now()`.execute(db);
      if (travada.rows.length > 0) await recusarSemConferir("bloqueado");
    }
    // Revisão do PR 467, 2ª rodada (MÉDIO A): com o teto geral dos logins inexistentes cheio, TODA tentativa pelo endereço
    // (exista o login ou não) recebe a mesma recusa, sem conferir a senha: o código e o tempo não revelam quem existe. Quem
    // tem aparelho ligado à pessoa, ou está num aparelho da loja, continua.
    if (!daLoja && (await contagemNaJanela(db, CHAVE_DOS_INEXISTENTES, "10min")) >= LIMITE_DE_FORA.inexistente10min) await recusarSemConferir("limite_inexistente", "global");
    const chaves = chavesDeFora(alvoDaConta, fonteDeFora, !daLoja);
    if (!usuario && !daLoja) chaves.push({ rotulo: "inexistente", chave: CHAVE_DOS_INEXISTENTES, maximo: LIMITE_DE_FORA.inexistente10min, janela: "10min" });
    deForaReserva = await reservarNaEntrada(db, chaves);
    if (deForaReserva.recusada) {
      const rotulo = deForaReserva.recusada.rotulo;
      await recusarSemConferir(`limite_${rotulo}`, rotulo === "inexistente" ? "global" : rotulo.startsWith("alvo_endereco") ? "alvo_fonte" : rotulo.startsWith("endereco") ? "fonte" : "alvo");
    }
  } else if (contavel) {
    // Reserva a tentativa ANTES de conferir a senha, de forma atômica: com rajada de pedidos
    // simultâneos, no máximo SENHA_MAX_ERROS conferências acontecem até o bloqueio.
    // Contagem presa no limite sem bloqueio marcado (pedido que caiu no meio, ou o 5º erro de uma rajada que ainda não
    // marcou o bloqueio): bloqueia agora, e avisa como o bloqueio do fim (um dos dois marca; nunca os dois).
    const presa = await sql<{ id: number }>`
      UPDATE usuario SET senha_erros = 0, senha_bloqueada_ate = now() + make_interval(mins => ${SENHA_BLOQUEIO_MIN})
      WHERE id = ${usuario!.id} AND senha_erros >= ${SENHA_MAX_ERROS}
        AND (senha_bloqueada_ate IS NULL OR senha_bloqueada_ate <= now())
      RETURNING id`.execute(db);
    if (presa.rows.length > 0) await avisarDoBloqueio(db, usuario!.id);
    const reserva = await sql<{ id: number }>`
      UPDATE usuario SET senha_erros = senha_erros + 1
      WHERE id = ${usuario!.id} AND senha_erros < ${SENHA_MAX_ERROS}
        AND (senha_bloqueada_ate IS NULL OR senha_bloqueada_ate <= now())
      RETURNING id`.execute(db);
    if (reserva.rows.length === 0) await recusarSemConferir("bloqueado");
  }

  const hashGravado = usuario?.senha_hash ?? (await hashParaTempoConstante());
  const senhaCerta = await conferirSenha(hashGravado, senha);

  if (!usuario || !usuario.senha_hash || !usuario.ativo || !senhaCerta) {
    let bloqueou = false;
    let avisar: "aparelho" | "fora" | null = null;
    if (deForaReserva) {
      // O erro que chegou ao teto do endereço para esta pessoa tranca este endereço (como o 5º erro de sempre); o teto da
      // pessoa somando os endereços tranca a porta de fora para ela. Os aparelhos conhecidos continuam entrando.
      const chegou = (rotulo: string) => deForaReserva!.feitas.some((f) => f.rotulo === rotulo && f.contagem >= f.maximo);
      bloqueou = chegou("alvo_endereco") || chegou("alvo_endereco_dia");
      if (usuario && (bloqueou || chegou("alvo") || chegou("alvo_dia") || chegou("alvo_loja") || chegou("alvo_loja_dia"))) avisar = "fora";
    } else if (contavel) {
      // Chegou ao limite: bloqueia por 15 minutos (uma vez só, mesmo com rajada).
      const r = await sql<{ id: number }>`
        UPDATE usuario SET senha_erros = 0, senha_bloqueada_ate = now() + make_interval(mins => ${SENHA_BLOQUEIO_MIN})
        WHERE id = ${usuario!.id} AND senha_erros >= ${SENHA_MAX_ERROS}
        RETURNING id`.execute(db);
      bloqueou = r.rows.length > 0;
      if (bloqueou) avisar = "aparelho";
    }
    const registro = {
      usuarioId: usuario?.id ?? null,
      acao,
      resultado: "falhou" as const,
      alvoTipo: alvo?.tipo,
      alvoId: alvo?.id,
      // Login inexistente: não grava o texto digitado (pode ser uma senha no campo errado).
      detalhes: usuario
        ? { ...contexto, login: usuario.login, via, motivo: !usuario.ativo ? "desligado" : "senha", bloqueou, ...(deFora ? { de: "fora" } : {}) }
        : { ...contexto, via, motivo: "login_inexistente", tamanho: login.length, ...(deFora ? { de: "fora" } : {}) },
      ip: origem.ip,
    };
    // De fora, o login que não existe fica na auditoria até 200 vezes por hora (somando tudo); o resto, só no contador.
    if (deFora && !usuario) await auditarUmaVezNaJanela(db, "entrada-login-inexistente", registro, { janela: "hora", maximo: AUDITORIA_DE_LOGIN_INEXISTENTE_POR_HORA });
    else await auditar(db, registro);
    if (avisar) await avisarDoBloqueio(db, usuario!.id, avisar);
    if (bloqueou) throw new ErroDeRegra("bloqueado", mensagemBloqueio);
    // Mesma mensagem nos outros casos: não revela se o usuário existe.
    throw new ErroDeRegra("nao_autenticado", "Usuário ou senha incorretos.");
  }

  if (deForaReserva) {
    // Senha certa de fora: esta tentativa não conta, e os erros deste endereço para esta pessoa somem (ela acertou daqui).
    // O que outros endereços erraram contra ela continua contando.
    await deForaReserva.devolver();
    await zerarChaves(db, chavesDeFora(alvoDaConta, fonteDeFora, false).filter((c) => c.rotulo.startsWith("alvo_endereco")).map((c) => c.chave));
  }

  // Senha certa: zera a contagem, mas só se ninguém bloqueou no meio do caminho.
  const liberado = await sql<{ id: number }>`
    UPDATE usuario SET senha_erros = 0
    WHERE id = ${usuario.id} AND (senha_bloqueada_ate IS NULL OR senha_bloqueada_ate <= now())
    RETURNING id`.execute(db);
  if (liberado.rows.length === 0) await recusarSemConferir("bloqueado");
  if (usuario.senha_provisoria && !opcoes.aceitarSenhaProvisoria) {
    await auditar(db, { usuarioId: usuario.id, acao, resultado: "recusado", alvoTipo: alvo?.tipo, alvoId: alvo?.id, detalhes: { ...contexto, login: usuario.login, via, motivo: "senha_provisoria" }, ip: origem.ip });
    throw new ErroDeRegra("sem_permissao", "Esta pessoa está com uma senha provisória. Ela entra no sistema, cria a senha dela e então pode autorizar.");
  }

  return { id: usuario.id, nome: usuario.nome, login: usuario.login, via, senhaProvisoria: usuario.senha_provisoria, hashConferido: usuario.senha_hash };
}

/** A senha nova que a pessoa cria no lugar da provisória (no mesmo pedido da entrada). */
const dadosSenhaNova = z.object({
  novaSenha: z
    .string({ error: `Crie a sua senha nova, com pelo menos ${SENHA_MINIMO} caracteres.` })
    .min(SENHA_MINIMO, `A senha nova precisa de pelo menos ${SENHA_MINIMO} caracteres.`)
    .max(200, "A senha nova pode ter até 200 caracteres."),
});

/**
 * A pessoa entrou com a senha PROVISÓRIA ("Definir nova senha", decisão 0011): nenhuma sessão é aberta com ela. Sem
 * `novaSenha` no pedido, a resposta pede a senha nova (`trocar_senha`; a tela de entrada mostra os campos). Com ela, a
 * senha nova (diferente da provisória, com o tamanho mínimo) entra no lugar, a marca desliga e a entrada segue. Tudo com a
 * pessoa travada e a provisória conferida de novo: se, no meio, alguém definiu outra provisória (ou a pessoa foi
 * desligada), nada muda.
 */
async function trocarSenhaProvisoria(db: Banco, usuario: { id: number; login: string; via: string }, dados: unknown, ip: string | null): Promise<string> {
  const senha = (dados as { senha?: unknown }).senha as string;
  const novaSenha = (dados as { novaSenha?: unknown } | null)?.novaSenha;
  if (novaSenha === undefined || novaSenha === null || novaSenha === "") {
    await auditar(db, { usuarioId: usuario.id, acao: "sessao.entrar", resultado: "recusado", detalhes: { login: usuario.login, via: usuario.via, motivo: "trocar_senha" }, ip });
    throw new ErroDeRegra("trocar_senha", "Esta senha é provisória (outra pessoa definiu para você). Crie agora a sua senha nova para entrar.", { trocarSenha: true });
  }
  // RC-17 (revisão do PR 366, rodada 3): a senha nova recusada fica na auditoria, com o motivo; nenhuma senha vai junto.
  const recusarSenhaNova = async (motivo: string, mensagem: string): Promise<never> => {
    await auditar(db, { usuarioId: usuario.id, acao: "sessao.trocar_senha", resultado: "recusado", detalhes: { via: usuario.via, motivo }, ip });
    throw new ErroDeRegra("dados_invalidos", mensagem, { trocarSenha: true });
  };
  const parse = dadosSenhaNova.safeParse({ novaSenha });
  if (!parse.success) return recusarSenhaNova("senha_nova_invalida", parse.error.issues.map((i) => i.message).join(" "));
  if (parse.data.novaSenha === senha) return recusarSenhaNova("senha_nova_igual_a_provisoria", "A senha nova precisa ser diferente da provisória.");
  const hash = await hashSenha(parse.data.novaSenha);
  const motivo = await db.transaction().execute(async (trx) => {
    const u = (
      await sql<{ senha_hash: string | null; senha_provisoria: boolean; ativo: boolean }>`
        SELECT senha_hash, senha_provisoria, ativo FROM usuario WHERE id = ${usuario.id} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!u?.ativo) return "desligado";
    if (!u.senha_provisoria) return "senha_ja_trocada";
    if (!u.senha_hash || !(await conferirSenha(u.senha_hash, senha))) return "provisoria_mudou";
    await trx.updateTable("usuario").set({ senha_hash: hash, senha_provisoria: false }).where("id", "=", usuario.id).execute();
    // A senha (nem a provisória nem a nova) nunca vai para a auditoria.
    await auditar(trx, { usuarioId: usuario.id, acao: "sessao.trocar_senha", resultado: "permitido", detalhes: { via: usuario.via }, ip });
    return null;
  });
  if (motivo) {
    // Revisão do PR 366: a recusa fica na auditoria, com o motivo (fora da transação, já desfeita).
    await auditar(db, { usuarioId: usuario.id, acao: "sessao.trocar_senha", resultado: "recusado", detalhes: { via: usuario.via, motivo }, ip });
    throw new ErroDeRegra("nao_autenticado", "Usuário ou senha incorretos.");
  }
  return hash;
}

export async function entrar(
  db: Banco,
  dados: unknown,
  origem: OrigemDaEntrada & { agente: string | null },
): Promise<{ token: string; expiraEm: Date; ator: Ator }> {
  // Aparelho liberado pelo QR (decisão 0075): com "Exigir aparelho liberado" ligado, o aparelho não liberado é recusado
  // ANTES de ler quem é e de conferir a senha (H9). Import tardio: aparelho-liberado.ts importa este arquivo.
  const aparelhos = await import("./aparelho-liberado");
  await aparelhos.conferirAparelhoAntesDaEntrada(db, origem);
  const usuario = await conferirLoginESenha(db, dados, origem, "sessao.entrar", {}, undefined, { aceitarSenhaProvisoria: true });
  // O hash que tem de estar gravado na hora de abrir a sessão: o que a senha conferiu, ou o da senha nova que a pessoa
  // acabou de criar no lugar da provisória.
  const hashEsperado = usuario.senhaProvisoria ? await trocarSenhaProvisoria(db, usuario, dados, origem.ip) : usuario.hashConferido;

  const cargos = await cargosVigentes(db, usuario.id);
  const token = novoToken();
  const expiraEm = new Date(Date.now() + DURACAO_SESSAO_MS);
  // Revisão do PR 366: entre conferir a senha e gravar a sessão, alguém pode ter definido uma senha nova (que encerra as
  // sessões), desligado a pessoa ou trocado a senha dela. A sessão só nasce com a pessoa TRAVADA e, já com a trava, ainda
  // ativa, sem senha provisória e com o mesmo hash que a senha conferiu. "Definir nova senha" e "desligar" travam a mesma
  // linha: ou a sessão nasce antes (e eles a encerram), ou eles vêm antes (e a sessão não nasce).
  const recusa = await db.transaction().execute(async (trx) => {
    const u = (
      await sql<{ senha_hash: string | null; senha_provisoria: boolean; ativo: boolean }>`
        SELECT senha_hash, senha_provisoria, ativo FROM usuario WHERE id = ${usuario.id} FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!u?.ativo) return "desligado";
    if (u.senha_provisoria || u.senha_hash !== hashEsperado) return "senha_mudou";
    // O aparelho de novo, já com as travas do portão e da linha do aparelho (decisão 0075): a sessão guarda de onde veio.
    const aparelho = await aparelhos.aparelhoParaASessao(trx, origem.aparelho);
    if (aparelho.exigir && !aparelho.liberado) return "aparelho_nao_liberado";
    await trx
      .insertInto("sessao")
      .values({
        id: hashToken(token),
        usuario_id: usuario.id,
        expira_em: expiraEm,
        ip: origem.ip,
        agente: origem.agente?.slice(0, 300) ?? null,
        cargo_ativo: cargos[0]?.cargo ?? null,
        aparelho_id: aparelho.aparelhoId,
        aparelho_liberado_id: aparelho.liberado ? aparelho.aparelhoId : null,
      })
      .execute();
    await auditar(trx, { usuarioId: usuario.id, acao: "sessao.entrar", resultado: "permitido", detalhes: { cargoAtivo: cargos[0]?.cargo ?? null, via: usuario.via }, ip: origem.ip });
    return null;
  });
  if (recusa) {
    await auditar(db, { usuarioId: usuario.id, acao: "sessao.entrar", resultado: "recusado", detalhes: { login: usuario.login, via: usuario.via, motivo: recusa }, ip: origem.ip });
    if (recusa === "aparelho_nao_liberado") throw aparelhos.erroDoAparelhoNaoLiberado();
    throw new ErroDeRegra("nao_autenticado", "Usuário ou senha incorretos.");
  }

  const ator = await atorDaSessao(db, token, origem.ip);
  if (!ator) throw new Error("Sessão recém-criada não encontrada.");
  return { token, expiraEm, ator };
}

/** Devolve o ator de um token válido, ou null (expirado, revogado, usuário desligado). */
export async function atorDaSessao(db: Banco, token: string | undefined | null, ip: string | null = null): Promise<Ator | null> {
  if (!token || token.length > 200) return null;
  const linha = await db
    .selectFrom("sessao")
    .innerJoin("usuario", "usuario.id", "sessao.usuario_id")
    .select([
      "sessao.id as sessaoId",
      "sessao.cargo_ativo",
      "sessao.segundo_fator_ok",
      "usuario.id as usuarioId",
      "usuario.nome",
      "usuario.login",
      "usuario.matricula",
      "usuario.totp_segredo",
    ])
    .where("sessao.id", "=", hashToken(token))
    .where("sessao.revogada_em", "is", null)
    .where("sessao.expira_em", ">", new Date())
    .where("usuario.ativo", "=", true)
    // Senha provisória (revisão do PR 366): nenhuma sessão vale enquanto ela não for trocada (a troca acontece na entrada,
    // antes de a sessão nascer).
    .where("usuario.senha_provisoria", "=", false)
    .executeTakeFirst();
  if (!linha) return null;
  const vigentes = await cargosVigentes(db, linha.usuarioId);
  const cargos = vigentes.map((c) => c.cargo);
  // Cargo tirado enquanto a pessoa estava dentro: fica sem poder até escolher outro.
  const ativo = vigentes.find((c) => c.cargo === linha.cargo_ativo) ?? null;
  return {
    usuarioId: linha.usuarioId,
    nome: linha.nome,
    login: linha.login,
    matricula: linha.matricula,
    cargos,
    cargoAtivo: ativo?.cargo ?? null,
    unidadeId: ativo?.unidadeId ?? vigentes[0]?.unidadeId ?? null,
    sessaoId: linha.sessaoId,
    estacaoId: null,
    segundoFator: exigeSegundoFator(cargos) ? (linha.segundo_fator_ok ? "ok" : "pendente") : "nao_exige",
    segundoFatorConfigurado: !!linha.totp_segredo,
    codigoConfirmado: false,
    ip,
  };
}

export async function sair(db: Banco, ator: Ator): Promise<void> {
  if (!ator.sessaoId) return;
  await db.updateTable("sessao").set({ revogada_em: new Date() }).where("id", "=", ator.sessaoId).execute();
  await auditar(db, { usuarioId: ator.usuarioId, acao: "sessao.sair", resultado: "permitido", ip: ator.ip });
}

/** Troca o cargo com que a pessoa está agindo (só entre os cargos dela). Fica registrado. */
export async function trocarCargoAtivo(db: Banco, ator: Ator | null, dados: unknown): Promise<Ator> {
  if (!ator?.sessaoId) throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  const cargo = z.object({ cargo: z.string().max(40) }).safeParse(dados);
  if (!cargo.success) throw new ErroDeRegra("dados_invalidos", "Informe o cargo.");
  if (ator.segundoFator === "pendente") throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
  if (!ator.cargos.includes(cargo.data.cargo)) {
    await auditar(db, { usuarioId: ator.usuarioId, acao: "sessao.trocar_cargo", resultado: "recusado", detalhes: { cargo: cargo.data.cargo }, ip: ator.ip });
    throw new ErroDeRegra("sem_permissao", "Você não tem esse cargo.");
  }
  await db.updateTable("sessao").set({ cargo_ativo: cargo.data.cargo }).where("id", "=", ator.sessaoId).execute();
  await auditar(db, { usuarioId: ator.usuarioId, acao: "sessao.trocar_cargo", resultado: "permitido", detalhes: { de: ator.cargoAtivo, para: cargo.data.cargo }, ip: ator.ip });
  return { ...ator, cargoAtivo: cargo.data.cargo };
}

/**
 * Confere a permissão no servidor. Sem permissão: registra a recusa na auditoria e lança erro.
 * Toda ação protegida começa por aqui. Ordem: tem sessão -> segundo fator -> cargo ativo
 * permite -> (na estação) código redigitado, se a ação pedir.
 */
export async function exigir(db: Banco, ator: Ator | null, acao: Acao, alvo?: { tipo: string; id?: string | number }): Promise<Ator> {
  const recusar = async (motivo: string, detalhes: Record<string, unknown> = {}) =>
    auditar(db, {
      usuarioId: ator?.usuarioId ?? null,
      acao,
      resultado: "recusado",
      alvoTipo: alvo?.tipo,
      alvoId: alvo?.id,
      detalhes: { motivo, ...detalhes },
      ip: ator?.ip ?? null,
    });
  if (!ator) {
    // Sem sessão não há autor nem endereço: até 20 recusas por ação a cada 10 minutos (auditarSemQuem) (Portão 3; antes, cada pedido de um
    // estranho na internet virava uma linha da auditoria, que nunca se apaga).
    await auditarSemQuem(db, { usuarioId: null, acao, resultado: "recusado", alvoTipo: alvo?.tipo, alvoId: alvo?.id, detalhes: { motivo: "sem_sessao" }, ip: null });
    throw new ErroDeRegra("nao_autenticado", "Entre com seu usuário para continuar.");
  }
  if (ator.segundoFator === "pendente") {
    await recusar("segundo_fator_pendente");
    throw new ErroDeRegra("segundo_fator", "Confirme o código do aplicativo autenticador.");
  }
  if (!pode(ator.cargoAtivo, acao)) {
    await recusar("cargo", { cargoAtivo: ator.cargoAtivo, cargos: ator.cargos, estacaoId: ator.estacaoId });
    throw new ErroDeRegra("sem_permissao", "Seu cargo não permite esta ação.");
  }
  if (ator.estacaoId !== null && ACOES_QUE_PEDEM_CODIGO.includes(acao) && !ator.codigoConfirmado) {
    await recusar("codigo_nao_confirmado", { estacaoId: ator.estacaoId });
    throw new ErroDeRegra("confirmar_codigo", "Digite seu código para confirmar.");
  }
  return ator;
}
