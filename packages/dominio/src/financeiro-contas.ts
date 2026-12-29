/**
 * Base do financeiro completo (E30 PR 1; RC-15; decisão 0079; migração 0185).
 *
 * Contas onde o dinheiro fica (H9, ajustada pelas respostas R1, R7 e R9):
 * - Conta no banco (Itaú, Unicred, Mercado Pago), cartão de crédito da empresa (a fatura vira conta a pagar num próximo PR)
 *   e o cofre da loja (um por loja). O tipo nunca muda; o resto muda com autor e hora, e a auditoria guarda o antes e o
 *   depois. Conta nunca se apaga: só se desativa.
 * - Saldo inicial: lançamento manual (R7: "deixe manual"), com data, valor em centavos, motivo, autor e hora. Só inserção:
 *   corrigir é lançar outro, e vale o último. O mesmo saldo (dia, valor e motivo) mandado duas vezes (clique duplo, a tela
 *   que reenvia) grava uma vez só: a trava da conta põe os dois em fila e o segundo vê que já está lançado.
 *
 * Plano de contas gerencial (H1): dois níveis (grupo e categoria), com o plano inicial na migração. O nome muda; o grupo, o
 * tipo e a chave, não. Nada se apaga: só se desativa. As que o sistema vai usar sozinho (juros, taxas de cartão, aporte...)
 * são "fixas" e não se desativam. O banco confere as mesmas regras (gatilho da 0185), sob a mesma trava.
 *
 * Permissões: ver com `financeiro.ver`. Cadastrar e mudar as contas e lançar o saldo inicial com `financeiro.contas_gerenciar`
 * (D1 da 0079, decidida pelo responsável em 29/12/2026: "Administrador e sócios"; o programador também, decisão 0011; o
 * cargo Financeiro não). O plano de contas segue com `financeiro.gerenciar` (H1 do plano: "editável pelos sócios e pelo
 * financeiro"), com o financeiro e o programador. Gerente que não é sócio, caixa, supervisor e
 * contador: recusados (RC-12, decisão 0041).
 */
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { auditar } from "./auditoria";
import { reais } from "./dinheiro-comum";
import { ErroDeRegra } from "./erros";
import {
  LIMITES_DO_FINANCEIRO_BASE as L,
  TIPOS_DE_CATEGORIA,
  TIPOS_DE_CONTA,
  type CategoriaDoPlano,
  type ContaFinanceira,
  type ContasFinanceiras,
  type GrupoDoPlano,
  type PlanoDeContas,
  type SaldoInicial,
  type TipoDeCategoria,
  type TipoDeConta,
} from "./financeiro-contas-comum";
import { pode } from "./permissoes";
import { exigir, type Ator } from "./sessao";
import { validar } from "./validar";

export * from "./financeiro-contas-comum";

const MAIOR_ID = 2_147_483_647;
/** A trava do plano de contas: a mesma do gatilho da 0185 (hashtext('fin_categoria')). */
const TRAVA_DO_PLANO = "fin_categoria";

// ---------------------------------------------------------------- campos

const texto = (oQue: string, min: number, max: number) =>
  z
    .string({ error: `${oQue} inválido.` })
    .trim()
    .min(min, `${oQue}: pelo menos ${min} letras.`)
    .max(max, `${oQue}: no máximo ${max} letras.`)
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), `${oQue} com caractere inválido.`);
const nome = (oQue: string) => texto(oQue, L.nomeMinimo, L.nomeMaximo);
const motivo = texto("Motivo", L.motivoMinimo, L.motivoMaximo);
const id = (oQue: string) => z.number({ error: `${oQue} inválido.` }).int(`${oQue} inválido.`).min(1, `${oQue} inválido.`).max(MAIOR_ID, `${oQue} inválido.`);
const dia = z.number({ error: "Dia inválido." }).int("Dia inválido.").min(1, "O dia vai de 1 a 31.").max(31, "O dia vai de 1 a 31.");
const data = z
  .string({ error: "Data inválida." })
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Data inválida.");

/** Chave repetida e regra do gatilho viram mensagem para a pessoa; o resto sobe como está. */
function traduzir(e: unknown, repetidos: Readonly<Record<string, string>>): never {
  const erro = e as { code?: string; message?: string; constraint?: string };
  if (erro.code === "23505") throw new ErroDeRegra("conflito", (erro.constraint && repetidos[erro.constraint]) || "Já existe um cadastro igual.");
  // Gatilho (sem nome de restrição): a mensagem dele é para a pessoa. Restrição do esquema: mensagem genérica.
  if (erro.code === "23514" && erro.message && !erro.constraint) throw new ErroDeRegra("dados_invalidos", erro.message);
  if (erro.code === "23514") throw new ErroDeRegra("dados_invalidos", "Algum valor está fora do permitido. Confira os campos.");
  throw e;
}

async function daUnidade(db: Banco, ator: Ator | null, acao: "financeiro.ver" | "financeiro.contas_gerenciar", alvo: string) {
  const quem = await exigir(db, ator, acao, { tipo: alvo });
  if (!quem.unidadeId) throw new ErroDeRegra("sem_permissao", "Escolha a unidade em que está trabalhando.");
  return { ...quem, unidadeId: quem.unidadeId };
}

// ---------------------------------------------------------------- contas

type LinhaDaConta = {
  id: number;
  tipo: TipoDeConta;
  nome: string;
  instituicao: string | null;
  dia_fechamento: number | null;
  dia_vencimento: number | null;
  ativa: boolean;
  atualizado_por: string;
  atualizado_em: string;
};
type LinhaDoSaldo = { id: string; conta_id: number; data: string; valor: string; motivo: string; por: string; em: string };

const doSaldo = (s: LinhaDoSaldo): SaldoInicial => ({ id: Number(s.id), data: s.data, valorCentavos: Number(s.valor), motivo: s.motivo, por: s.por, em: s.em });

async function contasDaLoja(db: Banco, unidadeId: number): Promise<ContaFinanceira[]> {
  const contas = (
    await sql<LinhaDaConta>`
      SELECT c.id, c.tipo, c.nome, c.instituicao, c.dia_fechamento, c.dia_vencimento, c.ativa, u.nome AS atualizado_por,
        to_char(c.atualizado_em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS atualizado_em
      FROM fin_conta c JOIN usuario u ON u.id = c.atualizado_por
      WHERE c.unidade_id = ${unidadeId}
      ORDER BY c.ativa DESC, CASE c.tipo WHEN 'banco' THEN 1 WHEN 'cartao_credito' THEN 2 ELSE 3 END, lower(c.nome), c.id`.execute(db)
  ).rows;
  if (contas.length === 0) return [];
  const saldos = (
    await sql<LinhaDoSaldo>`
      SELECT s.id, s.conta_id, to_char(s.data, 'YYYY-MM-DD') AS data, s.valor_centavos AS valor, s.motivo, u.nome AS por,
        to_char(s.em AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS em
      FROM fin_conta_saldo_inicial s JOIN usuario u ON u.id = s.por
      WHERE s.conta_id = ANY(${contas.map((c) => c.id)}::int[])
      ORDER BY s.conta_id, s.id DESC`.execute(db)
  ).rows;
  return contas.map((c) => {
    const daConta = saldos.filter((s) => s.conta_id === c.id).map(doSaldo);
    return {
      id: c.id,
      tipo: c.tipo,
      nome: c.nome,
      instituicao: c.instituicao,
      diaFechamento: c.dia_fechamento,
      diaVencimento: c.dia_vencimento,
      ativa: c.ativa,
      saldoInicial: daConta[0] ?? null,
      saldosAnteriores: daConta.slice(1),
      atualizadoPor: c.atualizado_por,
      atualizadoEm: c.atualizado_em,
    };
  });
}

/** As contas da loja, com o saldo inicial que vale e os anteriores. */
export async function listarContasFinanceiras(db: Banco, ator: Ator | null): Promise<ContasFinanceiras> {
  const quem = await daUnidade(db, ator, "financeiro.ver", "fin_conta");
  return { contas: await contasDaLoja(db, quem.unidadeId), podeMudar: pode(quem.cargoAtivo, "financeiro.contas_gerenciar") };
}

const esquemaConta = z
  .object({
    id: id("Conta").optional(),
    /** Só ao criar: o tipo nunca muda. */
    tipo: z.enum(TIPOS_DE_CONTA, { error: "Escolha o tipo da conta." }).optional(),
    nome: nome("Nome da conta").optional(),
    instituicao: nome("Banco ou instituição").nullable().optional(),
    diaFechamento: dia.nullable().optional(),
    diaVencimento: dia.nullable().optional(),
    ativa: z.boolean({ error: "Diga se a conta está ativa." }).optional(),
  })
  .strict();

const REPETIDOS_DA_CONTA = {
  fin_conta_nome: "Já existe uma conta com esse nome (se estiver desativada, reative).",
  fin_conta_um_cofre: "A loja já tem o cofre cadastrado.",
} as const;

type CamposDaConta = { nome: string; instituicao: string | null; diaFechamento: number | null; diaVencimento: number | null; ativa: boolean };

function conferirCampos(tipo: TipoDeConta, c: CamposDaConta) {
  if (tipo === "cofre" && c.instituicao !== null) throw new ErroDeRegra("dados_invalidos", "O cofre da loja não tem banco.");
  if (tipo !== "cartao_credito" && (c.diaFechamento !== null || c.diaVencimento !== null))
    throw new ErroDeRegra("dados_invalidos", "Dia de fechamento e de vencimento são só do cartão de crédito.");
}

/**
 * Cria (sem id; com o tipo) ou muda (com id) uma conta. Na mudança, só os campos que vieram mudam (null limpa); nada
 * diferente, nada gravado. Desativar não apaga: a conta e o histórico continuam.
 */
export async function salvarContaFinanceira(db: Banco, ator: Ator | null, dados: unknown): Promise<ContasFinanceiras> {
  const quem = await daUnidade(db, ator, "financeiro.contas_gerenciar", "fin_conta");
  const d = validar(esquemaConta, dados);
  try {
    await db.transaction().execute(async (trx) => {
      if (d.id === undefined) {
        if (!d.tipo) throw new ErroDeRegra("dados_invalidos", "Escolha o tipo da conta.");
        if (!d.nome) throw new ErroDeRegra("dados_invalidos", "Escreva o nome da conta.");
        if (d.ativa === false) throw new ErroDeRegra("dados_invalidos", "A conta nasce ativa.");
        const campos: CamposDaConta = { nome: d.nome, instituicao: d.instituicao ?? null, diaFechamento: d.diaFechamento ?? null, diaVencimento: d.diaVencimento ?? null, ativa: true };
        conferirCampos(d.tipo, campos);
        const nova = (
          await sql<{ id: number }>`
            INSERT INTO fin_conta (unidade_id, tipo, nome, instituicao, dia_fechamento, dia_vencimento, criado_por, atualizado_por)
            VALUES (${quem.unidadeId}, ${d.tipo}, ${campos.nome}, ${campos.instituicao}, ${campos.diaFechamento}, ${campos.diaVencimento}, ${quem.usuarioId}, ${quem.usuarioId})
            RETURNING id`.execute(trx)
        ).rows[0]!;
        await auditar(trx, { usuarioId: quem.usuarioId, acao: "financeiro.contas_gerenciar", resultado: "permitido", alvoTipo: "fin_conta", alvoId: nova.id, detalhes: { operacao: "criar_conta", tipo: d.tipo, ...campos }, ip: quem.ip });
        return;
      }
      if (d.tipo !== undefined) throw new ErroDeRegra("dados_invalidos", "O tipo da conta não muda: cadastre outra conta.");
      const atual = (
        await sql<{ tipo: TipoDeConta; nome: string; instituicao: string | null; dia_fechamento: number | null; dia_vencimento: number | null; ativa: boolean }>`
          SELECT tipo, nome, instituicao, dia_fechamento, dia_vencimento, ativa FROM fin_conta
          WHERE id = ${d.id} AND unidade_id = ${quem.unidadeId} FOR UPDATE`.execute(trx)
      ).rows[0];
      if (!atual) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      const antes: CamposDaConta = { nome: atual.nome, instituicao: atual.instituicao, diaFechamento: atual.dia_fechamento, diaVencimento: atual.dia_vencimento, ativa: atual.ativa };
      const depois: CamposDaConta = {
        nome: d.nome ?? antes.nome,
        instituicao: d.instituicao === undefined ? antes.instituicao : d.instituicao,
        diaFechamento: d.diaFechamento === undefined ? antes.diaFechamento : d.diaFechamento,
        diaVencimento: d.diaVencimento === undefined ? antes.diaVencimento : d.diaVencimento,
        ativa: d.ativa ?? antes.ativa,
      };
      conferirCampos(atual.tipo, depois);
      const mudou = (Object.keys(depois) as (keyof CamposDaConta)[]).filter((k) => depois[k] !== antes[k]);
      if (mudou.length === 0) return;
      await sql`
        UPDATE fin_conta SET nome = ${depois.nome}, instituicao = ${depois.instituicao}, dia_fechamento = ${depois.diaFechamento},
          dia_vencimento = ${depois.diaVencimento}, ativa = ${depois.ativa}, atualizado_por = ${quem.usuarioId}
        WHERE id = ${d.id}`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.contas_gerenciar",
        resultado: "permitido",
        alvoTipo: "fin_conta",
        alvoId: d.id,
        detalhes: { operacao: "mudar_conta", antes: Object.fromEntries(mudou.map((k) => [k, antes[k]])), depois: Object.fromEntries(mudou.map((k) => [k, depois[k]])) },
        ip: quem.ip,
      });
    });
  } catch (e) {
    if (e instanceof ErroDeRegra) throw e;
    traduzir(e, REPETIDOS_DA_CONTA);
  }
  return { contas: await contasDaLoja(db, quem.unidadeId), podeMudar: true };
}

const esquemaSaldo = z
  .object({
    contaId: id("Conta"),
    data,
    valorCentavos: z
      .number({ error: "Valor inválido." })
      .int("Valor em centavos, sem vírgula.")
      .min(-L.saldoMaximoCentavos, "Valor grande demais.")
      .max(L.saldoMaximoCentavos, "Valor grande demais."),
    motivo,
  })
  .strict();

/**
 * Lança o saldo inicial de uma conta (R7: manual). Vale o último; o anterior fica no histórico. O mesmo dia, valor e motivo
 * do que já vale não grava de novo (clique duplo): a trava da conta (FOR UPDATE) põe dois envios iguais em fila. Motivo novo
 * grava outra linha. O banco também recusa o dia que ainda não chegou e a conta desativada.
 */
export async function lancarSaldoInicial(db: Banco, ator: Ator | null, dados: unknown): Promise<ContasFinanceiras> {
  const quem = await daUnidade(db, ator, "financeiro.contas_gerenciar", "fin_conta_saldo_inicial");
  const d = validar(esquemaSaldo, dados);
  if (d.data < L.dataMinima) throw new ErroDeRegra("dados_invalidos", "Data antiga demais.");
  try {
    await db.transaction().execute(async (trx) => {
      const conta = (
        await sql<{ ativa: boolean; nome: string; hoje: string }>`
          SELECT c.ativa, c.nome, to_char(clock_timestamp() AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD') AS hoje
          FROM fin_conta c JOIN unidade u ON u.id = c.unidade_id
          WHERE c.id = ${d.contaId} AND c.unidade_id = ${quem.unidadeId} FOR UPDATE OF c`.execute(trx)
      ).rows[0];
      if (!conta) throw new ErroDeRegra("nao_encontrado", "Conta não encontrada.");
      if (!conta.ativa) throw new ErroDeRegra("dados_invalidos", "A conta está desativada: reative antes de lançar o saldo inicial.");
      if (d.data > conta.hoje) throw new ErroDeRegra("dados_invalidos", "O saldo inicial é de hoje ou de um dia que já passou.");
      const ultimo = (
        await sql<{ data: string; valor: string; motivo: string }>`
          SELECT to_char(data, 'YYYY-MM-DD') AS data, valor_centavos AS valor, motivo FROM fin_conta_saldo_inicial
          WHERE conta_id = ${d.contaId} ORDER BY id DESC LIMIT 1`.execute(trx)
      ).rows[0];
      // O mesmo envio de novo (dia, valor e motivo iguais ao que vale): nada a gravar. Motivo novo grava outra linha.
      if (ultimo && ultimo.data === d.data && Number(ultimo.valor) === d.valorCentavos && ultimo.motivo === d.motivo) return;
      const novo = (
        await sql<{ id: string }>`
          INSERT INTO fin_conta_saldo_inicial (conta_id, data, valor_centavos, motivo, por)
          VALUES (${d.contaId}, ${d.data}::date, ${d.valorCentavos}, ${d.motivo}, ${quem.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!;
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.contas_gerenciar",
        resultado: "permitido",
        alvoTipo: "fin_conta_saldo_inicial",
        alvoId: novo.id,
        detalhes: {
          operacao: "saldo_inicial",
          contaId: d.contaId,
          data: d.data,
          valorCentavos: d.valorCentavos,
          motivo: d.motivo,
          antes: ultimo ? { data: ultimo.data, valorCentavos: Number(ultimo.valor) } : null,
          texto: `Saldo inicial de ${conta.nome} em ${d.data}: ${reais(d.valorCentavos)}.`,
        },
        ip: quem.ip,
      });
    });
  } catch (e) {
    if (e instanceof ErroDeRegra) throw e;
    traduzir(e, {});
  }
  return { contas: await contasDaLoja(db, quem.unidadeId), podeMudar: true };
}

// ---------------------------------------------------------------- plano de contas

type LinhaDaCategoria = { id: number; pai_id: number | null; tipo: TipoDeCategoria; nome: string; chave: string | null; fixa: boolean; ativa: boolean };

const daCategoria = (c: LinhaDaCategoria): CategoriaDoPlano => ({ id: c.id, nome: c.nome, tipo: c.tipo, chave: c.chave, fixa: c.fixa, ativa: c.ativa });

async function montarPlano(db: Banco): Promise<GrupoDoPlano[]> {
  const linhas = (await sql<LinhaDaCategoria>`SELECT id, pai_id, tipo, nome, chave, fixa, ativa FROM fin_categoria ORDER BY ordem, id`.execute(db)).rows;
  return linhas
    .filter((g) => g.pai_id === null)
    .map((g) => ({ ...daCategoria(g), categorias: linhas.filter((c) => c.pai_id === g.id).map(daCategoria) }));
}

/** O plano de contas: os grupos na ordem, cada um com as categorias (ativas e desativadas). */
export async function verPlanoDeContas(db: Banco, ator: Ator | null): Promise<PlanoDeContas> {
  const quem = await exigir(db, ator, "financeiro.ver", { tipo: "fin_categoria" });
  return { grupos: await montarPlano(db), podeMudar: pode(quem.cargoAtivo, "financeiro.gerenciar") };
}

const esquemaCategoria = z
  .object({
    id: id("Categoria").optional(),
    /** Ao criar uma categoria: o grupo dela. Sem grupo (e com o tipo), cria um grupo. */
    grupoId: id("Grupo").optional(),
    /** Só ao criar um grupo: o tipo nunca muda (a categoria tem o tipo do grupo). */
    tipo: z.enum(TIPOS_DE_CATEGORIA, { error: "Escolha o tipo do grupo." }).optional(),
    nome: nome("Nome").optional(),
    ativa: z.boolean({ error: "Diga se está ativa." }).optional(),
  })
  .strict();

const REPETIDOS_DO_PLANO = { fin_categoria_nome: "Já existe uma com esse nome neste nível (se estiver desativada, reative)." } as const;

/**
 * Cria um grupo (sem id, sem grupo, com o tipo), cria uma categoria (sem id, com o grupo) ou muda uma (com id: o nome e o
 * "ativa"). Nada diferente, nada gravado. Desativar não apaga; a fixa (usada pelo sistema) não se desativa; o grupo só se
 * desativa sem categoria ativa; categoria só fica ativa com o grupo ativo.
 */
export async function salvarCategoriaDoPlano(db: Banco, ator: Ator | null, dados: unknown): Promise<PlanoDeContas> {
  const quem = await exigir(db, ator, "financeiro.gerenciar", { tipo: "fin_categoria" });
  const d = validar(esquemaCategoria, dados);
  try {
    await db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${TRAVA_DO_PLANO}))`.execute(trx);
      if (d.id === undefined) {
        if (!d.nome) throw new ErroDeRegra("dados_invalidos", "Escreva o nome.");
        if (d.ativa === false) throw new ErroDeRegra("dados_invalidos", "A categoria nasce ativa.");
        let pai: LinhaDaCategoria | null = null;
        if (d.grupoId !== undefined) {
          if (d.tipo !== undefined) throw new ErroDeRegra("dados_invalidos", "A categoria tem o tipo do grupo.");
          pai = (await sql<LinhaDaCategoria>`SELECT id, pai_id, tipo, nome, chave, fixa, ativa FROM fin_categoria WHERE id = ${d.grupoId}`.execute(trx)).rows[0] ?? null;
          if (!pai) throw new ErroDeRegra("nao_encontrado", "Grupo não encontrado.");
          if (pai.pai_id !== null) throw new ErroDeRegra("dados_invalidos", "O plano tem só dois níveis: escolha um grupo.");
          if (!pai.ativa) throw new ErroDeRegra("dados_invalidos", "O grupo está desativado: reative o grupo antes.");
        } else if (d.tipo === undefined) throw new ErroDeRegra("dados_invalidos", "Escolha o grupo da categoria (ou o tipo, para criar um grupo).");
        const tipo = pai?.tipo ?? d.tipo!;
        const nova = (
          await sql<{ id: number }>`
            INSERT INTO fin_categoria (pai_id, tipo, nome, ordem, criado_por, atualizado_por)
            SELECT ${pai?.id ?? null}::int, ${tipo}, ${d.nome}, coalesce(max(ordem), 0) + 1, ${quem.usuarioId}, ${quem.usuarioId}
            FROM fin_categoria WHERE pai_id IS NOT DISTINCT FROM ${pai?.id ?? null}::int
            RETURNING id`.execute(trx)
        ).rows[0]!;
        await auditar(trx, {
          usuarioId: quem.usuarioId,
          acao: "financeiro.gerenciar",
          resultado: "permitido",
          alvoTipo: "fin_categoria",
          alvoId: nova.id,
          detalhes: { operacao: pai ? "criar_categoria" : "criar_grupo", grupoId: pai?.id ?? null, tipo, nome: d.nome },
          ip: quem.ip,
        });
        return;
      }
      if (d.grupoId !== undefined || d.tipo !== undefined) throw new ErroDeRegra("dados_invalidos", "O grupo e o tipo não mudam: crie outra categoria.");
      const atual = (await sql<LinhaDaCategoria>`SELECT id, pai_id, tipo, nome, chave, fixa, ativa FROM fin_categoria WHERE id = ${d.id} FOR UPDATE`.execute(trx)).rows[0];
      if (!atual) throw new ErroDeRegra("nao_encontrado", "Categoria não encontrada.");
      const depois = { nome: d.nome ?? atual.nome, ativa: d.ativa ?? atual.ativa };
      if (depois.nome === atual.nome && depois.ativa === atual.ativa) return;
      if (atual.ativa && !depois.ativa) {
        if (atual.fixa) throw new ErroDeRegra("dados_invalidos", "Esta categoria é usada pelo sistema: não se desativa (o nome pode mudar).");
        if (atual.pai_id === null) {
          const ativas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_categoria WHERE pai_id = ${atual.id} AND ativa`.execute(trx)).rows[0]!.n;
          if (ativas > 0) throw new ErroDeRegra("dados_invalidos", "O grupo tem categorias ativas: desative-as antes.");
        }
      }
      if (!atual.ativa && depois.ativa && atual.pai_id !== null) {
        const grupoAtivo = (await sql<{ ativa: boolean }>`SELECT ativa FROM fin_categoria WHERE id = ${atual.pai_id}`.execute(trx)).rows[0]!.ativa;
        if (!grupoAtivo) throw new ErroDeRegra("dados_invalidos", "O grupo está desativado: reative o grupo antes.");
      }
      await sql`UPDATE fin_categoria SET nome = ${depois.nome}, ativa = ${depois.ativa}, atualizado_por = ${quem.usuarioId} WHERE id = ${atual.id}`.execute(trx);
      await auditar(trx, {
        usuarioId: quem.usuarioId,
        acao: "financeiro.gerenciar",
        resultado: "permitido",
        alvoTipo: "fin_categoria",
        alvoId: atual.id,
        detalhes: { operacao: "mudar_categoria", antes: { nome: atual.nome, ativa: atual.ativa }, depois },
        ip: quem.ip,
      });
    });
  } catch (e) {
    if (e instanceof ErroDeRegra) throw e;
    traduzir(e, REPETIDOS_DO_PLANO);
  }
  return { grupos: await montarPlano(db), podeMudar: true };
}
