/**
 * Totem de autoatendimento, PR T3b (primeira parte): a conta do app ligada ao totem (decisão 0066, adendo H11 a H16;
 * hipóteses H70 a H77; migração 0124). Parte 2a (migração 0141, H100 a H109): as entradas da conta conectada e confirmada
 * (`entradasDaContaNoTotem`) e os pontos do pedido (`pontosNoTotem`). Parte 2b (migração 0142, H113 a H124): a confirmação do
 * desconto e da troca no celular da própria conta (`confirmacaoDoTotemNoCelular` e `autorizarNoCelular`, com os 2 dígitos que o
 * totem mostra; o lado do totem fica em totem-pedido.ts). O carrinho único vem na parte 2c.
 *
 * Lado do totem (papel de banco `erp_totem`; o token do aparelho vem do cookie `COOKIE_DO_TOTEM`; toda função começa por
 * `exigirTotem`, que recusa totem revogado, token inventado e de outra unidade e registra a recusa):
 *   - qrDaContaNoTotem: "Tenho o app". Sorteia um código de uso único (32 bytes, base64url), que vale 2 minutos e só para
 *     este totem; o banco guarda só o resumo. Pedir outro encerra o anterior (H11: "muda a cada uso");
 *   - situacaoDaContaNoTotem: a cada poucos segundos. "aguardando" (o QR ainda vale), "confirmar" (a conexão chegou e espera
 *     o "Sou eu" no totem: só o primeiro nome, H78), "conectado" (SÓ o primeiro nome e, se a conta é do Clube, os pontos; H15)
 *     ou "livre";
 *   - confirmarContaNoTotem: "Sou eu" (H78). Antes disso a conexão não vale: quem fotografou o QR na fila e conectou a própria
 *     conta primeiro não entra no pedido de outra pessoa ("Não sou eu" desconecta, com o motivo gravado);
 *   - desconectarContaDoTotem: "Sair", 90 s sem toque, cancelar, pagar (H16), "Não sou eu" (H78) e o totem que reinicia.
 * Rotas do app do totem (apps/totem/servidor/rotas.ts, ligadas no PR T3b parte 2a; a fonte real as usa), todas com o
 * cookie do aparelho, conferirOrigem, corpo pequeno, sem cache e o limite de requisições POR APARELHO (todos os totens saem
 * pelo mesmo IP; H37):
 *   POST /api/totem/conta/qr          → qrDaContaNoTotem; responde { codigoId, endereco, expiraEm, agora } (o endereço do QR é
 *                                       enderecoDoQrDaConta(<endereço público da loja>, codigo); o código não volta de novo)
 *   GET  /api/totem/conta?codigo=<id> → situacaoDaContaNoTotem
 *   POST /api/totem/conta/confirmar   → confirmarContaNoTotem ("Sou eu")
 *   POST /api/totem/conta/sair        → desconectarContaDoTotem, corpo { "motivo": "sair" | "inatividade" | ... }
 *
 * Lado do celular (o app da loja, papel `erp_loja`; o segredo da sessão vem do cookie da conta; rotas
 * `POST /api/loja/conta/totem-previa`, `totem-conectar`, `totem-ver` e `totem-sair`, com o limite de requisições da conta):
 *   - previaDoTotemNoCelular: "Conectar ao Totem X?" com o primeiro nome da própria conta; o totem vem por uma referência
 *     opaca (uuid sorteado), nunca pelo número interno;
 *   - conectarContaAoTotem: confirma. O código vale uma vez (dois celulares ao mesmo tempo: só o primeiro), só dentro do
 *     prazo e só para o totem que a pessoa viu; tetos por conta e por IP;
 *   - totemDoCelular e desconectarDoTotemPeloCelular: "Conectado ao Totem X" e "Desconectar".
 * Toda falha do código (errado, vencido, já usado, trocado, de outro totem, de totem revogado) dá a MESMA mensagem.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { contaDaSessao } from "./cliente-conta";
import { pontosDoPagamentoDaConta, regrasDaLinha, type EntradasDaConta, type LinhaDasRegras } from "./desconto-da-conta";
import { ErroDeRegra } from "./erros";
import { reservarTentativa, resumoCurto } from "./limite-tentativa";
import { hashToken } from "./sessao";
import { exigirTotem } from "./totens";
import { validar } from "./validar";

/** H11: o QR vale 2 minutos (o prazo é do banco, migração 0124). */
export const QR_DA_CONTA_VALE_SEGUNDOS = 120;
/** H74: a conexão dura no máximo 30 minutos; e acaba se o totem passar 90 s sem perguntar a situação. */
export const CONEXAO_DA_CONTA_DURA_MINUTOS = 30;
export const TOTEM_SEM_SINAL_SEGUNDOS = 90;
/**
 * H73: limites. No totem, 30 códigos de QR a cada 10 minutos por totem (no banco). No celular, conectar: 20 tentativas por
 * hora por conta e 60 por hora por IP (no domínio, contadas antes de conferir e fora de transação: a que falha também conta),
 * além do limite por minuto da rota da conta.
 */
export const LIMITES_DA_CONTA_NO_TOTEM = {
  codigosPorTotem: 30,
  janelaDosCodigosMinutos: 10,
  conectarPorContaPorHora: 20,
  conectarPorIpPorHora: 60,
} as const;

/** Os motivos do totem para desconectar (H16, mais o totem que reinicia). */
export const MOTIVOS_PARA_DESCONECTAR_NO_TOTEM = ["sair", "inatividade", "cancelar", "pagar", "reinicio", "nao_sou_eu"] as const;
/** H78: sem o "Sou eu" no totem em 2 minutos, a conexão que chegou acaba sozinha. */
export const CONFIRMAR_NO_TOTEM_SEGUNDOS = 120;
export type MotivoParaDesconectarNoTotem = (typeof MOTIVOS_PARA_DESCONECTAR_NO_TOTEM)[number];

/** O código do QR: 32 bytes sorteados, em base64url (43 caracteres). */
export const FORMATO_DO_CODIGO_DO_QR = /^[A-Za-z0-9_-]{43}$/;
/** A MESMA mensagem para tudo o que não serve: o celular não descobre se era errado, vencido, usado ou de outro totem. */
export const QR_DO_TOTEM_NAO_SERVIU = "Esse código do totem não serve mais. No totem, toque em \"Tenho o app\" e aponte a câmera para o código novo.";
export const ENTRE_PARA_CONECTAR = "Entre na sua conta de novo (o código chega no e-mail) e aponte a câmera para o totem.";
export const TOTEM_JA_CONECTADO = "Já tem uma conta conectada neste totem. Toque em Sair antes.";
export const MUITOS_CODIGOS_NO_TOTEM = "Muitos códigos neste totem agora. Espere alguns minutos ou peça no caixa.";
export const MUITAS_CONEXOES = "Muitas tentativas de conectar. Espere um pouco e tente de novo.";
/** Duas operações cruzadas no mesmo instante (o banco desfez uma para não travar): tentar de novo resolve. */
export const TOTEM_OCUPADO = "O totem estava ocupado neste instante. Tente de novo.";

/** Impasse ou conflito de serialização no banco: erro claro (409), nunca 500 (revisão do PR 442, B3). */
export async function semImpasse<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const codigo = (e as { code?: string }).code;
    if (codigo === "40P01" || codigo === "40001") throw new ErroDeRegra("conflito", TOTEM_OCUPADO);
    throw e;
  }
}

/** O resumo guardado no banco: SHA-256 do código (o mesmo que as funções da 0124 calculam). */
export const resumoDoCodigoDoQr = (codigo: string) => createHash("sha256").update(codigo, "utf8").digest();

/** O código sorteado com o gerador seguro do sistema. */
export const sortearCodigoDoQr = () => randomBytes(32).toString("base64url");

/**
 * O endereço que vai no QR: a página do totem na loja, com o código DEPOIS do "#" (o navegador não manda essa parte ao
 * servidor nem a outros sites: não fica em registro de acesso nem no "de onde veio").
 */
export function enderecoDoQrDaConta(enderecoDaLoja: string, codigo: string): string {
  if (!FORMATO_DO_CODIGO_DO_QR.test(codigo)) throw new Error("Código do QR inválido.");
  return `${enderecoDaLoja.replace(/\/+$/, "")}/totem#${codigo}`;
}

const iso = (d: Date | string) => new Date(d).toISOString();

// ---------------------------------------------------------------- totem (papel erp_totem)

export type QrDaContaGerado = { codigoId: string; codigo: string; expiraEm: string; agora: string; valeSegundos: number };

/** "Tenho o app": um QR novo (o anterior deste totem acaba). Já conectado: recusa ("Sair" antes). */
export async function qrDaContaNoTotem(db: Banco, token: unknown, opcoes: { ip?: string | null } = {}): Promise<QrDaContaGerado> {
  await exigirTotem(db, token, { ip: opcoes.ip });
  const codigo = sortearCodigoDoQr();
  const r = await semImpasse(async () =>
    (
      await sql<{ resultado: "ok" | "conectado" | "limite" | "sem_totem"; codigo_id: string | null; expira_em: Date | null; agora: Date }>`
        SELECT resultado, codigo_id, expira_em, agora FROM totem_conta_codigo_novo(${hashToken(token as string)}, ${resumoDoCodigoDoQr(codigo)})`.execute(db)
    ).rows[0]!,
  );
  if (r.resultado === "conectado") throw new ErroDeRegra("conflito", TOTEM_JA_CONECTADO);
  if (r.resultado === "limite") throw new ErroDeRegra("bloqueado", MUITOS_CODIGOS_NO_TOTEM);
  if (r.resultado !== "ok") throw new ErroDeRegra("nao_autenticado", "Este aparelho não está pareado como totem.");
  return { codigoId: String(r.codigo_id), codigo, expiraEm: iso(r.expira_em!), agora: iso(r.agora), valeSegundos: QR_DA_CONTA_VALE_SEGUNDOS };
}

/** O que o totem pode saber da conta conectada: o primeiro nome e, se é do Clube, os pontos. Nada mais (H15). */
export type ContaConectadaNoTotem = { primeiroNome: string; pontos: number | null };
export type SituacaoDaContaNoTotem =
  | { estado: "livre"; fim: "vencido" | "desconectado" | null }
  | { estado: "aguardando"; expiraEm: string }
  /** H78: a conexão chegou; o totem pergunta "Você é <primeiro nome>?". Ainda não vale (sem pontos). */
  | { estado: "confirmar"; primeiroNome: string }
  | { estado: "conectado"; conta: ContaConectadaNoTotem };

const esquemaCodigoId = z.union([z.null(), z.string().regex(/^[1-9][0-9]{0,17}$/, "Código inválido.")], { error: "Código inválido." });

/** A situação da conta no totem. `codigoId`: o número do QR que a tela mostra (ou nulo). */
export async function situacaoDaContaNoTotem(db: Banco, token: unknown, codigoId: unknown, opcoes: { ip?: string | null } = {}): Promise<SituacaoDaContaNoTotem> {
  const id = validar(esquemaCodigoId, codigoId ?? null);
  await exigirTotem(db, token, { ip: opcoes.ip });
  const r = await semImpasse(async () =>
    (
      await sql<{ estado: string; fim: "vencido" | "desconectado" | null; expira_em: Date | null; primeiro_nome: string | null; membro: boolean | null; pontos: number | null }>`
        SELECT estado, fim, expira_em, primeiro_nome, membro, pontos FROM totem_conta_situacao(${hashToken(token as string)}, ${id}::bigint)`.execute(db)
    ).rows[0]!,
  );
  if (r.estado === "confirmar") return { estado: "confirmar", primeiroNome: r.primeiro_nome ?? "" };
  if (r.estado === "conectado") return { estado: "conectado", conta: { primeiroNome: r.primeiro_nome ?? "", pontos: r.membro ? (r.pontos ?? 0) : null } };
  if (r.estado === "aguardando") return { estado: "aguardando", expiraEm: iso(r.expira_em!) };
  if (r.estado === "sem_totem") throw new ErroDeRegra("nao_autenticado", "Este aparelho não está pareado como totem.");
  return { estado: "livre", fim: r.fim };
}

/** "Sou eu" (H78): a conexão que chegou passa a valer. Devolve a situação (conectado, com o primeiro nome e os pontos). */
export async function confirmarContaNoTotem(db: Banco, token: unknown, opcoes: { ip?: string | null } = {}): Promise<SituacaoDaContaNoTotem> {
  await exigirTotem(db, token, { ip: opcoes.ip });
  await semImpasse(() => sql`SELECT totem_conta_confirmar(${hashToken(token as string)})`.execute(db));
  return situacaoDaContaNoTotem(db, token, null, opcoes);
}

const esquemaDesconectar = z
  .object({ motivo: z.enum(MOTIVOS_PARA_DESCONECTAR_NO_TOTEM, { error: "Motivo inválido." }) }, { error: "Dados inválidos." })
  .strict();

/** Desconecta a conta e encerra o QR aberto (H16). Sem nada aberto: `desconectou` falso (não é erro). */
export async function desconectarContaDoTotem(db: Banco, token: unknown, dados: unknown, opcoes: { ip?: string | null } = {}): Promise<{ desconectou: boolean }> {
  const d = validar(esquemaDesconectar, dados);
  await exigirTotem(db, token, { ip: opcoes.ip });
  const r = await semImpasse(async () => (await sql<{ ok: boolean }>`SELECT totem_conta_encerrar(${hashToken(token as string)}, ${d.motivo}) AS ok`.execute(db)).rows[0]!);
  return { desconectou: r.ok };
}

// ---------------------------------------------------------------- entradas e pontos (PR T3b parte 2a, migração 0141)

/** As entradas da conta conectada e confirmada no totem, com o número da conexão (o que vai no pedido; nunca o da conta). */
export type EntradasDaContaNoTotem = EntradasDaConta & { conexaoId: string };

/**
 * O que a conta conectada tem direito agora, pela função estreita do banco (o papel do totem não lê conta, Clube nem
 * funcionário): só para a conexão aberta e confirmada ("Sou eu", H78) deste totem; sem ela, nulo. `travar` (só dentro da
 * transação do "Pagar", em READ COMMITTED): as travas na ordem do plano (a da conta, a linha do totem FOR SHARE e as regras
 * do Clube) e a releitura depois delas. Recebe o resumo do token (o totem já conferido por `exigirTotem`).
 */
export async function entradasDaContaNoTotem(db: Banco, tokenResumo: string, opcoes: { travar: boolean }): Promise<EntradasDaContaNoTotem | null> {
  const r = (
    await sql<
      LinhaDasRegras & {
        conexao_id: string;
        membro: boolean;
        em_servico: boolean;
        funcionario: boolean;
        funcionario_vale: boolean;
        funcionario_porcento: number;
        dia: number | null;
        hora: string | null;
      }
    >`SELECT conexao_id, membro, em_servico, funcionario, funcionario_vale, funcionario_porcento, versao_id, ligado, desconto_pb, todas_as_categorias,
        categorias, teto_desconto_centavos, pontos_por_real, pontos_validade_meses, horarios, dia, hora
      FROM totem_conta_entradas(${tokenResumo}, ${opcoes.travar})`.execute(db)
  ).rows[0];
  if (!r) return null;
  return {
    conexaoId: String(r.conexao_id),
    funcionario: r.funcionario ? { vale: r.funcionario_vale, porcento: r.funcionario_porcento } : null,
    membro: r.membro,
    emServico: r.em_servico,
    regras: regrasDaLinha(r),
    momento: r.dia !== null && r.hora !== null ? { dia: r.dia, hora: r.hora } : null,
  };
}

/**
 * Os pontos que o pedido do totem dá (H14): os do Clube para o membro ativo, menos para quem está em serviço (decisão do
 * responsável, 26/12/2026, item 2: funcionário de turno tem o desconto de funcionário, mas não o Clube nem os pontos). Sem
 * teto diário (item 3; acima de 3 pedidos no dia os sócios recebem um alerta, pelo banco). Nulo: não dá pontos.
 */
export function pontosNoTotem(e: EntradasDaConta, totalCentavos: number): { pontos: number; versaoId: number } | null {
  return e.emServico ? null : pontosDoPagamentoDaConta(e, totalCentavos);
}

// ---------------------------------------------------------------- celular (loja, papel erp_loja)

const esquemaPrevia = z.object({ codigo: z.string({ error: QR_DO_TOTEM_NAO_SERVIU }).max(60, QR_DO_TOTEM_NAO_SERVIU) }, { error: QR_DO_TOTEM_NAO_SERVIU }).strict();
const esquemaConectar = z
  .object(
    {
      codigo: z.string({ error: QR_DO_TOTEM_NAO_SERVIU }).max(60, QR_DO_TOTEM_NAO_SERVIU),
      totemRef: z.uuid({ error: QR_DO_TOTEM_NAO_SERVIU }),
    },
    { error: QR_DO_TOTEM_NAO_SERVIU },
  )
  .strict();

/** O totem pela referência opaca (uuid), nunca pelo número interno (revisão do PR 442, B5). */
export type PreviaDoTotem = { totem: { ref: string; nome: string }; primeiroNome: string };

/** "Conectar ao Totem X como Ana?": o código ainda vale e a conta está logada. Só lê. */
export async function previaDoTotemNoCelular(db: Banco, segredo: unknown, dados: unknown): Promise<PreviaDoTotem> {
  const d = validar(esquemaPrevia, dados);
  const r = (
    await sql<{ resultado: "ok" | "sem_conta" | "codigo_invalido"; totem_ref: string | null; totem_nome: string | null; primeiro_nome: string | null }>`
      SELECT resultado, totem_ref, totem_nome, primeiro_nome FROM totem_conta_previa(${d.codigo}, ${typeof segredo === "string" ? segredo : null}::text)`.execute(db)
  ).rows[0]!;
  if (r.resultado === "sem_conta") throw new ErroDeRegra("nao_autenticado", ENTRE_PARA_CONECTAR);
  if (r.resultado !== "ok") throw new ErroDeRegra("conflito", QR_DO_TOTEM_NAO_SERVIU);
  return { totem: { ref: r.totem_ref!, nome: r.totem_nome! }, primeiroNome: r.primeiro_nome ?? "" };
}

/**
 * Conecta a conta logada ao totem. Os tetos (por conta e por IP, por hora) são contados ANTES de conferir, fora de
 * transação (a tentativa que falha também conta). Por isso `db` tem de ser o banco, nunca uma transação.
 */
export async function conectarContaAoTotem(db: Banco, segredo: unknown, dados: unknown, origem: { ip?: string | null } = {}): Promise<{ conectado: true; totem: { nome: string } }> {
  if (db.isTransaction) throw new Error("conectarContaAoTotem não roda dentro de transação: as tentativas precisam ficar contadas.");
  const d = validar(esquemaConectar, dados);
  const conta = await contaDaSessao(db, segredo);
  if (!conta) throw new ErroDeRegra("nao_autenticado", ENTRE_PARA_CONECTAR);
  const ok = await reservarTentativa(db, [
    { chave: `totem_conta:conectar:conta:${conta.contaId}`, maximo: LIMITES_DA_CONTA_NO_TOTEM.conectarPorContaPorHora, janela: "hora" },
    ...(origem.ip ? [{ chave: `totem_conta:conectar:ip:${resumoCurto("ip", origem.ip)}`, maximo: LIMITES_DA_CONTA_NO_TOTEM.conectarPorIpPorHora, janela: "hora" as const }] : []),
  ]);
  if (!ok) throw new ErroDeRegra("bloqueado", MUITAS_CONEXOES);
  const r = await semImpasse(async () =>
    (
      await sql<{ resultado: "conectado" | "sem_conta" | "codigo_invalido"; totem_nome: string | null }>`
        SELECT resultado, totem_nome FROM totem_conta_conectar(${d.codigo}, ${segredo as string}, ${d.totemRef}::uuid)`.execute(db)
    ).rows[0]!,
  );
  if (r.resultado === "sem_conta") throw new ErroDeRegra("nao_autenticado", ENTRE_PARA_CONECTAR);
  if (r.resultado !== "conectado") throw new ErroDeRegra("conflito", QR_DO_TOTEM_NAO_SERVIU);
  return { conectado: true, totem: { nome: r.totem_nome! } };
}

/** A conexão aberta da própria conta (para o celular mostrar "Conectado ao Totem X"). Sem conta ou sem conexão: nulo. */
export async function totemDoCelular(db: Banco, segredo: unknown): Promise<{ totem: { nome: string }; desde: string; confirmada: boolean } | null> {
  if (typeof segredo !== "string") return null;
  const r = (
    await sql<{ totem_nome: string; conectada_em: Date; confirmada: boolean }>`SELECT totem_nome, conectada_em, confirmada FROM totem_conta_do_celular(${segredo})`.execute(db)
  ).rows[0];
  return r ? { totem: { nome: r.totem_nome }, desde: iso(r.conectada_em), confirmada: r.confirmada } : null;
}

/** "Desconectar do totem" pelo celular. Sem conta logada: pede para entrar. */
export async function desconectarDoTotemPeloCelular(db: Banco, segredo: unknown): Promise<{ desconectou: boolean }> {
  if (!(await contaDaSessao(db, segredo))) throw new ErroDeRegra("nao_autenticado", ENTRE_PARA_CONECTAR);
  const r = await semImpasse(async () => (await sql<{ ok: boolean }>`SELECT totem_conta_sair_celular(${segredo as string}) AS ok`.execute(db)).rows[0]!);
  return { desconectou: r.ok };
}

// ---------------------------------------------------------------- a confirmação no celular (PR T3b parte 2b, migração 0142)

/** A MESMA mensagem para a confirmação que não serve (vencida, encerrada, usada, de outra conta, de conexão que acabou). */
export const CONFIRMACAO_NAO_SERVE_NO_CELULAR = "Esta confirmação não vale mais. No totem, toque em \"Confirmar no celular\" de novo.";
export const DIGITOS_DO_TOTEM = "Digite os 2 números que aparecem na tela do totem.";
export const digitosErrados = (restam: number) =>
  `Esse não é o número do totem. Confira na tela do totem e digite de novo (${restam === 1 ? "resta 1 tentativa" : `restam ${restam} tentativas`}).`;
export const SEM_TENTATIVAS_NO_CELULAR = "Número errado 3 vezes. No totem, toque em \"Confirmar no celular\" de novo.";

/**
 * O que o totem pediu para a própria conta usar (a página /totem da loja mostra e pede os 2 dígitos): o tipo de verdade do
 * desconto (só aqui, no celular da própria pessoa; a tela do totem não diz "funcionário", H118), o valor, o subtotal e o total,
 * os prêmios e os pontos que saem. Nunca os 2 dígitos.
 */
export type ConfirmacaoNoCelular = {
  ref: string;
  totem: { nome: string };
  desconto: { tipo: "funcionario" | "clube"; texto: string; centavos: number } | null;
  subtotalCentavos: number;
  totalCentavos: number;
  premios: string[];
  resgatePontos: number;
  venceEm: string;
  autorizada: boolean;
  tentativasRestantes: number;
};

const TEXTO_DO_DESCONTO_NO_CELULAR = { funcionario: "Desconto de funcionário", clube: "Desconto do Clube E-MOTION" } as const;

/** A confirmação que o totem pediu para a conta desta sessão (só a da conexão aberta e confirmada, dentro do prazo), ou nula. */
export async function confirmacaoDoTotemNoCelular(db: Banco, segredo: unknown): Promise<ConfirmacaoNoCelular | null> {
  if (typeof segredo !== "string") return null;
  const r = (
    await sql<{
      ref: string;
      totem_nome: string;
      desconto_tipo: "funcionario" | "clube" | null;
      desconto_centavos: number;
      subtotal_centavos: number;
      resgate_pontos: number;
      premios: string[];
      expira_em: Date;
      autorizada: boolean;
      erros: number;
    }>`SELECT ref, totem_nome, desconto_tipo, desconto_centavos, subtotal_centavos, resgate_pontos, premios, expira_em, autorizada, erros
      FROM totem_conta_confirmacao_do_celular(${segredo})`.execute(db)
  ).rows[0];
  if (!r) return null;
  return {
    ref: r.ref,
    totem: { nome: r.totem_nome },
    desconto: r.desconto_tipo ? { tipo: r.desconto_tipo, texto: TEXTO_DO_DESCONTO_NO_CELULAR[r.desconto_tipo], centavos: r.desconto_centavos } : null,
    subtotalCentavos: r.subtotal_centavos,
    totalCentavos: r.subtotal_centavos - r.desconto_centavos,
    premios: r.premios,
    resgatePontos: r.resgate_pontos,
    venceEm: iso(r.expira_em),
    autorizada: r.autorizada,
    tentativasRestantes: Math.max(0, 3 - r.erros),
  };
}

const esquemaAutorizar = z
  .object(
    {
      ref: z.uuid({ error: CONFIRMACAO_NAO_SERVE_NO_CELULAR }),
      digitos: z.string({ error: DIGITOS_DO_TOTEM }).regex(/^[0-9]{2}$/, DIGITOS_DO_TOTEM),
    },
    { error: CONFIRMACAO_NAO_SERVE_NO_CELULAR },
  )
  .strict();

/**
 * "Usar" no celular, com os 2 dígitos que o totem mostra (H113). O banco trava a conta (o "Pagar" do totem e duas confirmações ao
 * mesmo tempo passam uma de cada vez), confere que a confirmação é da conexão da PRÓPRIA conta, aberta e confirmada, e conta os
 * erros (3 encerram). Repetir depois de autorizada não muda nada. Os erros ficam gravados: por isso `db` tem de ser o banco,
 * nunca uma transação.
 */
export async function autorizarNoCelular(db: Banco, segredo: unknown, dados: unknown): Promise<{ autorizada: true }> {
  if (db.isTransaction) throw new Error("autorizarNoCelular não roda dentro de transação: os erros dos 2 dígitos precisam ficar contados.");
  const d = validar(esquemaAutorizar, dados);
  if (typeof segredo !== "string") throw new ErroDeRegra("nao_autenticado", ENTRE_PARA_CONECTAR);
  const r = await semImpasse(async () =>
    (
      await sql<{ resultado: "autorizada" | "digitos_errados" | "sem_tentativas" | "nao_serve" | "sem_conta"; restam: number | null }>`
        SELECT resultado, restam FROM totem_conta_autorizar(${segredo}, ${d.ref}::uuid, ${d.digitos})`.execute(db)
    ).rows[0]!,
  );
  if (r.resultado === "autorizada") return { autorizada: true };
  if (r.resultado === "sem_conta") throw new ErroDeRegra("nao_autenticado", ENTRE_PARA_CONECTAR);
  if (r.resultado === "digitos_errados") throw new ErroDeRegra("conflito", digitosErrados(r.restam ?? 0));
  if (r.resultado === "sem_tentativas") throw new ErroDeRegra("conflito", SEM_TENTATIVAS_NO_CELULAR);
  throw new ErroDeRegra("conflito", CONFIRMACAO_NAO_SERVE_NO_CELULAR);
}
