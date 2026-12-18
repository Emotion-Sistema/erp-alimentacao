/**
 * "Ligar minha conta da loja online" (decisão 0061; condição da 0059 antes do "Publique tudo"): o lado da gestão.
 *
 * O próprio funcionário, logado na gestão, gera um código de 10 caracteres que vale 10 minutos e serve uma vez só, e digita
 * na conta dele da loja online. Assim a loja não recebe nenhum dado de senha da equipe. A gestão guarda só o sal e o
 * resumo (SHA-256 de sal + código); o código aparece uma vez, na resposta de quem gerou, e não vai para registro nenhum.
 * Um código novo encerra o anterior ("Gerar outro"). O uso fica no banco (funções loja_codigo_tentar e loja_codigo_usar,
 * migração 0079), com o limite de tentativas.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { ErroDeRegra } from "./erros";
import { reservarTentativa } from "./limite-tentativa";
import {
  ALFABETO_DO_CODIGO_DA_LOJA,
  SEM_DESCONTO_DE_FUNCIONARIO,
  CARACTERES_DO_CODIGO_DA_LOJA,
  CODIGO_DA_LOJA_VALE_MINUTOS,
  CODIGOS_DA_LOJA_POR_HORA,
  type CodigoDaLojaGerado,
  type SituacaoDoCodigoDaLoja,
} from "./loja-codigo-comum";
import { validar } from "./loja-online-esquemas";
import { temDescontoDeFuncionario } from "./funcionario-desconto";
import { exigir, type Ator } from "./sessao";

export * from "./loja-codigo-comum";

const ACAO = "loja_online.ligar_minha_conta" as const;

/** O resumo guardado: SHA-256 de sal + código (o mesmo que a função loja_codigo_tentar calcula no banco). */
export const resumoDoCodigoDaLoja = (sal: Buffer, codigo: string) => createHash("sha256").update(Buffer.concat([sal, Buffer.from(codigo, "utf8")])).digest();

/** Sorteado com o gerador seguro do sistema, caractere por caractere. */
export function sortearCodigoDaLoja(): string {
  let c = "";
  for (let i = 0; i < CARACTERES_DO_CODIGO_DA_LOJA; i++) c += ALFABETO_DO_CODIGO_DA_LOJA[randomInt(ALFABETO_DO_CODIGO_DA_LOJA.length)];
  return c;
}

/** A permissão no cargo ativo (exigir; todos os cargos têm a ação, menos o contador externo: decisão 0062, H7) e uma sessão da própria pessoa (não o tablet da cozinha). */
async function exigirSessaoPropria(db: Banco, ator: Ator | null): Promise<Ator> {
  const a = await exigir(db, ator, ACAO, { tipo: "loja_online_codigo" });
  if (!a.sessaoId || a.estacaoId !== null) throw new ErroDeRegra("sem_permissao", "Gere o código entrando com o seu usuário, no seu aparelho (não no tablet da cozinha).");
  return a;
}

/**
 * Quem pode gerar (depois de exigirSessaoPropria): além disso, com o desconto de funcionário valendo (decisão 0062: cadastro ativo, algum cargo vigente,
 * não o autor técnico da loja e a chave "Desconto de funcionário" em "sim"; a mesma regra do banco).
 */
async function exigirQuemGera(db: Banco, a: Ator): Promise<Ator> {
  if (!(await temDescontoDeFuncionario(db, a.usuarioId))) {
    await auditar(db, { usuarioId: a.usuarioId, acao: ACAO, resultado: "recusado", alvoTipo: "loja_online_codigo", detalhes: { operacao: "gerar", motivo: "sem_desconto" }, ip: a.ip });
    throw new ErroDeRegra("sem_permissao", SEM_DESCONTO_DE_FUNCIONARIO);
  }
  return a;
}

const iso = (d: Date | string) => new Date(d).toISOString();

/** A situação de quem está na tela: se há um código aberto (até quando) e se a conta da loja já está ligada. */
export async function situacaoDoMeuCodigoDaLoja(db: Banco, ator: Ator | null): Promise<SituacaoDoCodigoDaLoja> {
  const a = await exigirSessaoPropria(db, ator);
  const r = (
    await sql<{ agora: Date; aberto_ate: Date | null; ligada_desde: Date | null }>`
      SELECT now() AS agora,
        (SELECT c.expira_em FROM loja_codigo_funcionario c WHERE c.usuario_id = ${a.usuarioId} AND c.encerrado_em IS NULL AND c.expira_em > now()) AS aberto_ate,
        (SELECT max(f.ligado_em) FROM cliente_funcionario f WHERE f.usuario_id = ${a.usuarioId}
           AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)) AS ligada_desde`.execute(db)
  ).rows[0]!;
  return {
    agora: iso(r.agora),
    abertoAte: r.aberto_ate ? iso(r.aberto_ate) : null,
    ligadaDesde: r.ligada_desde ? iso(r.ligada_desde) : null,
    semDesconto: !(await temDescontoDeFuncionario(db, a.usuarioId)),
  };
}

const esquemaGerar = z.object({}, { error: "Dados inválidos." }).strict();

/**
 * Gera o código da própria pessoa (corpo vazio: nunca de outra). Numa transação, sob a trava da pessoa: o código aberto
 * de antes é encerrado ("substituído", ou "vencido" na hora em que venceu) e o novo nasce valendo 10 minutos. Na
 * auditoria, o número do código (nunca o código). Devolve o código uma vez, para a tela mostrar.
 */
export async function gerarMeuCodigoDaLoja(db: Banco, ator: Ator | null, dados: unknown): Promise<CodigoDaLojaGerado> {
  const a = await exigirSessaoPropria(db, ator);
  validar(esquemaGerar, dados);
  await exigirQuemGera(db, a);
  if (!(await reservarTentativa(db, [{ chave: `loja_codigo:gerar:${a.usuarioId}`, maximo: CODIGOS_DA_LOJA_POR_HORA, janela: "hora" }])))
    throw new ErroDeRegra("bloqueado", "Muitos códigos nesta hora. Use o último que você gerou ou espere um pouco.");
  const codigo = sortearCodigoDaLoja();
  const sal = randomBytes(16);
  const r = await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_codigo:${a.usuarioId}`}))`.execute(trx);
    await encerrarAbertos(trx, a.usuarioId);
    const novo = (
      // A mesma hora para o início e o fim (a regra do banco: no máximo 10 minutos).
      await sql<{ id: string; expira_em: Date; agora: Date }>`
        WITH h AS (SELECT clock_timestamp() AS agora)
        INSERT INTO loja_codigo_funcionario (usuario_id, sal, resumo, criado_em, expira_em)
        SELECT ${a.usuarioId}, ${sal}, ${resumoDoCodigoDaLoja(sal, codigo)}, h.agora, h.agora + make_interval(mins => ${CODIGO_DA_LOJA_VALE_MINUTOS}) FROM h
        RETURNING id, expira_em, criado_em AS agora`.execute(trx)
    ).rows[0]!;
    await auditar(trx, {
      usuarioId: a.usuarioId,
      acao: ACAO,
      resultado: "permitido",
      alvoTipo: "loja_online_codigo",
      alvoId: novo.id,
      detalhes: { operacao: "gerar", cargoAtivo: a.cargoAtivo },
      ip: a.ip,
    });
    return novo;
  });
  return { codigo, expiraEm: iso(r.expira_em), agora: iso(r.agora), valeMinutos: CODIGO_DA_LOJA_VALE_MINUTOS };
}

/** O código aberto da pessoa acaba: "vencido" (na hora em que venceu) ou "substituido" (agora). Dentro da transação. */
async function encerrarAbertos(trx: Banco, usuarioId: number) {
  await sql`UPDATE loja_codigo_funcionario SET encerrado_em = expira_em, encerramento = 'vencido'
    WHERE usuario_id = ${usuarioId} AND encerrado_em IS NULL AND expira_em <= now()`.execute(trx);
  const trocados = (
    await sql<{ id: string }>`UPDATE loja_codigo_funcionario SET encerrado_em = now(), encerramento = 'substituido'
      WHERE usuario_id = ${usuarioId} AND encerrado_em IS NULL RETURNING id`.execute(trx)
  ).rows;
  for (const t of trocados)
    await auditar(trx, { usuarioId, acao: ACAO, resultado: "permitido", alvoTipo: "loja_online_codigo", alvoId: t.id, detalhes: { operacao: "substituido" } });
}

/**
 * O worker marca os códigos que venceram sem uso (o registro diz "vencido", com a hora em que venceu; nada se apaga). A
 * validade não depende disto: o banco nunca aceita código vencido. Cada um fica na auditoria, com o dono do código.
 */
export async function marcarCodigosDaLojaVencidos(db: Banco): Promise<number> {
  // A marca e a auditoria na mesma transação (revisão da 0061): nunca uma sem a outra.
  return db.transaction().execute(async (trx) => {
    const r = (
      await sql<{ id: string; usuario_id: number }>`
        UPDATE loja_codigo_funcionario SET encerrado_em = expira_em, encerramento = 'vencido'
        WHERE encerrado_em IS NULL AND expira_em <= now() RETURNING id, usuario_id`.execute(trx)
    ).rows;
    for (const c of r)
      await auditar(trx, { usuarioId: c.usuario_id, acao: ACAO, resultado: "permitido", alvoTipo: "loja_online_codigo", alvoId: c.id, detalhes: { operacao: "vencido" } });
    return r.length;
  });
}
