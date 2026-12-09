/**
 * Conta do cliente da loja online (E26 parte 2, decisão 0053; RC-21, RC-08, RC-13 §3a, decisão 0047).
 *
 * - Conta OPCIONAL, sem senha: a pessoa recebe um código de 6 números no e-mail (porta + simulador: nenhum serviço de
 *   e-mail contratado ainda) e entra. Na primeira vez, nome, telefone e o aceite. O aparelho fica logado (segredo no
 *   cookie; aqui, só o resumo). "Sair de todos os aparelhos" e "Apagar a conta" na própria conta.
 * - Dados mínimos: nome, e-mail, telefone, o último endereço e o último carrinho ("pedir de novo"). Nada de CPF aqui (o
 *   Clube, depois da E26, é que pede mais). Na exclusão, os dados pessoais são APAGADOS; ficam só a identidade da conta,
 *   os aceites (texto e hora) e os eventos, sem nenhum dado pessoal (RC-21 §5a).
 * - Ninguém na gestão vê estes dados nesta etapa (nem o telefone): a gestão só conta quantas contas existem. O telefone
 *   vai para quem prepara e entrega junto com o pedido pago (E27 a E29).
 * - Descontos no delivery (calculados aqui, aplicados na revisão do pedido): o de FUNCIONÁRIO (a pessoa liga a conta ao
 *   cadastro dela uma vez, com o usuário e a senha do sistema; vale sobre produtos + entrega, RC-13 §3a) e o de CONVÊNIO
 *   (a pessoa liga a conta ao convênio com o CPF ou o código da lista; vale sobre os produtos do convênio). Não
 *   acumulam: vale o maior.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import { parteEmCentavos } from "./caixa-comum";
import { porcentoDoFuncionario } from "./caixa-conta";
import type { EnviadorDeCodigo } from "./cliente-codigo-envio";
import {
  CODIGO_TENTATIVAS,
  CODIGO_VALE_MINUTOS,
  CODIGOS_POR_HORA,
  LIGAR_TENTATIVAS,
  SESSAO_DIAS,
  VERSAO_DO_ACEITE,
  type ContaDoCliente,
} from "./cliente-conta-comum";
import { convenioNoDeliveryAgora, pessoaDoConvenioNoDelivery } from "./convenios";
import { descontoDoConvenio } from "./convenios-comum";
import { ErroDeRegra } from "./erros";
import { LINHAS_NO_CARRINHO, type EnderecoDeEntrega, type ItemNoCarrinho } from "./loja-online-comum";
import { esquemaEmail, esquemaEndereco, esquemaItem, esquemaTelefone, id, texto, validar } from "./loja-online-esquemas";
import { exigeSegundoFator } from "./permissoes";
import { cargosVigentes, conferirLoginESenha } from "./sessao";

export * from "./cliente-conta-comum";
export * from "./cliente-codigo-envio";

const sha = (t: string) => createHash("sha256").update(t, "utf8").digest();
const resumoDoEmail = (email: string) => sha(`email:${email}`);
const resumoDoCodigo = (email: string, codigo: string) => sha(`codigo:${email}:${codigo}`);
const FORMATO_DO_SEGREDO = /^[A-Za-z0-9_-]{43}$/;

type TipoDeEvento =
  | "criada"
  | "entrou"
  | "saiu"
  | "saiu_de_todos"
  | "dados_mudaram"
  | "endereco_mudou"
  | "funcionario_ligado"
  | "funcionario_desligado"
  | "funcionario_errou"
  | "convenio_ligado"
  | "convenio_desligado"
  | "convenio_errou"
  | "apagada";

const evento = (db: Banco, contaId: number, tipo: TipoDeEvento) => sql`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${contaId}, ${tipo})`.execute(db);

async function unidadeDaLoja(db: Banco): Promise<number> {
  const u = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "A loja online ainda não está pronta.");
  return u.id;
}

// ---------------------------------------------------------------- código de entrada

const esquemaPedirCodigo = z.object({ email: esquemaEmail }, { error: "E-mail inválido." }).strict();

/**
 * Manda um código de entrada para o e-mail. A resposta é a MESMA com ou sem conta (ninguém descobre quem tem conta).
 * No máximo CODIGOS_POR_HORA códigos por e-mail em uma hora. Com o simulador, o código volta na resposta (só em
 * ambiente de teste; o servidor de verdade não tem simulador).
 */
export async function pedirCodigoDeEntrada(db: Banco, dados: unknown, enviador: EnviadorDeCodigo | null): Promise<{ enviado: true; valeMinutos: number; codigoDeTeste?: string }> {
  const d = validar(esquemaPedirCodigo, dados);
  if (!enviador) throw new ErroDeRegra("conflito", "A conta do cliente ainda não está disponível. Você pode pedir sem conta, só com nome e telefone.");
  const er = resumoDoEmail(d.email);
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`cliente_codigo:${er.toString("hex")}`}))`.execute(trx);
    const n = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_codigo WHERE email_resumo = ${er} AND criado_em > now() - interval '1 hour'`.execute(trx)).rows[0]!.n;
    if (n >= CODIGOS_POR_HORA) throw new ErroDeRegra("bloqueado", "Muitos códigos pedidos para este e-mail. Espere uma hora ou use o último código que chegou.");
    // Um código novo derruba os anteriores ainda não usados (vale só o último).
    await sql`UPDATE cliente_codigo SET usado_em = now() WHERE email_resumo = ${er} AND usado_em IS NULL`.execute(trx);
    await sql`INSERT INTO cliente_codigo (email_resumo, codigo_resumo, expira_em)
      VALUES (${er}, ${resumoDoCodigo(d.email, codigo)}, now() + make_interval(mins => ${CODIGO_VALE_MINUTOS}))`.execute(trx);
  });
  await enviador.enviar(d.email, codigo);
  // Limpeza aos poucos: códigos com mais de um dia não servem para nada.
  if (Math.random() < 0.05) await sql`DELETE FROM cliente_codigo WHERE criado_em < now() - interval '1 day'`.execute(db);
  return { enviado: true, valeMinutos: CODIGO_VALE_MINUTOS, ...(enviador.simulacao ? { codigoDeTeste: codigo } : {}) };
}

const esquemaEntrar = z
  .object(
    {
      email: esquemaEmail,
      codigo: z.string({ error: "Código inválido." }).regex(/^\d{6}$/, "O código tem 6 números."),
      /** Só na primeira vez (a conta ainda não existe). */
      cadastro: z
        .object(
          {
            nome: texto("Nome", 2, 80),
            telefone: esquemaTelefone,
            aceite: z.literal(true, { error: "Para criar a conta, marque o aceite." }),
            versaoDoAceite: z.literal(VERSAO_DO_ACEITE, { error: "O texto do aceite mudou: recarregue a página." }),
          },
          { error: "Cadastro em formato inválido." },
        )
        .strict()
        .optional(),
    },
    { error: "Dados de entrada inválidos." },
  )
  .strict();

export type EntradaDoCliente = { entrou: true; segredo: string; expiraEm: Date; criada: boolean } | { entrou: false; precisaCadastro: true };

/**
 * Confere o código e entra. Conta nova: precisa do cadastro (sem ele, devolve `precisaCadastro` e o código continua
 * valendo). Código errado conta uma tentativa (no máximo CODIGO_TENTATIVAS por código); vencido ou já usado não entra.
 */
export async function entrarComCodigo(db: Banco, dados: unknown): Promise<EntradaDoCliente> {
  const d = validar(esquemaEntrar, dados);
  const er = resumoDoEmail(d.email);
  const segredo = randomBytes(32).toString("base64url");
  const r = await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`cliente_codigo:${er.toString("hex")}`}))`.execute(trx);
    const c = (
      await sql<{ id: string; codigo_resumo: Buffer; tentativas: number }>`
        SELECT id, codigo_resumo, tentativas FROM cliente_codigo
        WHERE email_resumo = ${er} AND usado_em IS NULL AND expira_em > now() ORDER BY id DESC LIMIT 1 FOR UPDATE`.execute(trx)
    ).rows[0];
    if (!c) return { erro: new ErroDeRegra("nao_autenticado", "Código vencido ou não pedido. Peça um código novo.") };
    if (c.tentativas >= CODIGO_TENTATIVAS) return { erro: new ErroDeRegra("bloqueado", "Muitas tentativas erradas com este código. Peça um código novo.") };
    if (!timingSafeEqual(Buffer.from(c.codigo_resumo), resumoDoCodigo(d.email, d.codigo))) {
      await sql`UPDATE cliente_codigo SET tentativas = tentativas + 1 WHERE id = ${c.id}`.execute(trx);
      const restam = CODIGO_TENTATIVAS - c.tentativas - 1;
      return { erro: new ErroDeRegra(restam > 0 ? "nao_autenticado" : "bloqueado", restam > 0 ? "Código errado. Confira e tente de novo." : "Muitas tentativas erradas com este código. Peça um código novo.") };
    }
    let contaId = (await sql<{ conta_id: number }>`SELECT conta_id FROM cliente_dados WHERE email = ${d.email}`.execute(trx)).rows[0]?.conta_id;
    const criada = contaId === undefined;
    if (criada) {
      if (!d.cadastro) return { precisaCadastro: true as const };
      contaId = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${contaId}, ${d.cadastro.nome}, ${d.email}, ${d.cadastro.telefone})`.execute(trx);
      await sql`INSERT INTO cliente_aceite (conta_id, tipo, versao) VALUES (${contaId}, 'conta', ${VERSAO_DO_ACEITE})`.execute(trx);
      await evento(trx, contaId, "criada");
    }
    await sql`UPDATE cliente_codigo SET usado_em = now() WHERE id = ${c.id}`.execute(trx);
    const s = (
      await sql<{ expira_em: Date }>`
        INSERT INTO cliente_sessao (conta_id, resumo, expira_em) VALUES (${contaId!}, ${sha(segredo)}, now() + make_interval(days => ${SESSAO_DIAS}))
        RETURNING expira_em`.execute(trx)
    ).rows[0]!;
    await evento(trx, contaId!, "entrou");
    return { expiraEm: new Date(s.expira_em), criada };
  });
  if ("erro" in r) throw r.erro;
  if ("precisaCadastro" in r) return { entrou: false, precisaCadastro: true };
  return { entrou: true, segredo, expiraEm: r.expiraEm, criada: r.criada };
}

// ---------------------------------------------------------------- sessão do aparelho

/** A conta do aparelho (segredo do cookie), ou nulo: sem cookie, vencida, encerrada ou conta apagada. */
export async function contaDaSessao(db: Banco, segredo: unknown): Promise<{ contaId: number; sessaoId: string } | null> {
  if (typeof segredo !== "string" || !FORMATO_DO_SEGREDO.test(segredo)) return null;
  const r = await sql<{ conta_id: number; id: string }>`
    SELECT s.conta_id, s.id FROM cliente_sessao s
    WHERE s.resumo = ${sha(segredo)} AND s.encerrada_em IS NULL AND s.expira_em > now()
      AND EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = s.conta_id)`.execute(db);
  return r.rows[0] ? { contaId: r.rows[0].conta_id, sessaoId: r.rows[0].id } : null;
}

async function exigirConta(db: Banco, segredo: unknown): Promise<{ contaId: number; sessaoId: string }> {
  const c = await contaDaSessao(db, segredo);
  if (!c) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  return c;
}

/** A conta, como a própria pessoa vê (só ela, pelo cookie do aparelho). */
export async function verContaDoCliente(db: Banco, segredo: unknown): Promise<ContaDoCliente | null> {
  const c = await contaDaSessao(db, segredo);
  if (!c) return null;
  const d = (
    await sql<{ nome: string; email: string; telefone: string; endereco: EnderecoDeEntrega | null; carrinho: ItemNoCarrinho[] | null; funcionario: boolean; convenio_id: number | null; pessoa_id: number | null }>`
      SELECT d.nome, d.email, d.telefone, d.endereco, d.carrinho,
        EXISTS (SELECT 1 FROM cliente_funcionario f WHERE f.conta_id = d.conta_id) AS funcionario,
        cv.convenio_id, cv.pessoa_id
      FROM cliente_dados d LEFT JOIN cliente_convenio cv ON cv.conta_id = d.conta_id
      WHERE d.conta_id = ${c.contaId}`.execute(db)
  ).rows[0]!;
  let convenio: ContaDoCliente["convenio"] = null;
  if (d.convenio_id !== null && d.pessoa_id !== null) {
    const r = await convenioNoDeliveryAgora(db, await unidadeDaLoja(db), d.convenio_id, d.pessoa_id);
    convenio = r ? { empresa: r.regras.empresa } : null;
  }
  return { nome: d.nome, email: d.email, telefone: d.telefone, endereco: d.endereco, carrinho: d.carrinho, funcionario: d.funcionario, convenio };
}

const esquemaDados = z.object({ nome: texto("Nome", 2, 80), telefone: esquemaTelefone }, { error: "Dados em formato inválido." }).strict();

/** Muda o nome e o telefone. O evento fica sem o dado. Trocar o e-mail: apague e crie outra (pendência, RC-21 §5a). */
export async function mudarDadosDoCliente(db: Banco, segredo: unknown, dados: unknown): Promise<ContaDoCliente> {
  const d = validar(esquemaDados, dados);
  const { contaId } = await exigirConta(db, segredo);
  await db.transaction().execute(async (trx) => {
    const r = await sql`UPDATE cliente_dados SET nome = ${d.nome}, telefone = ${d.telefone}, atualizado_em = now()
      WHERE conta_id = ${contaId} AND (nome <> ${d.nome} OR telefone <> ${d.telefone})`.execute(trx);
    if (Number(r.numAffectedRows ?? 0) > 0) await evento(trx, contaId, "dados_mudaram");
  });
  return (await verContaDoCliente(db, segredo))!;
}

const esquemaGuardar = z
  .object(
    {
      endereco: esquemaEndereco.extend({ bairroId: id("Bairro não encontrado.") }).strict().nullable().optional(),
      carrinho: z.array(esquemaItem, { error: "Carrinho em formato inválido." }).max(LINHAS_NO_CARRINHO, `No máximo ${LINHAS_NO_CARRINHO} itens.`).nullable().optional(),
    },
    { error: "Dados em formato inválido." },
  )
  .strict();

/**
 * Guarda na conta o último endereço e o último carrinho (para "pedir de novo" e a próxima entrega). Nulo apaga; ausente
 * fica como está. Só o formato é conferido (o preço e a disponibilidade são da revisão, na hora).
 */
export async function guardarNaContaDoCliente(db: Banco, segredo: unknown, dados: unknown): Promise<{ ok: true }> {
  const d = validar(esquemaGuardar, dados);
  const { contaId } = await exigirConta(db, segredo);
  await db.transaction().execute(async (trx) => {
    if (d.endereco !== undefined) {
      const r = await sql`UPDATE cliente_dados SET endereco = ${d.endereco === null ? null : JSON.stringify(d.endereco)}::jsonb, atualizado_em = now()
        WHERE conta_id = ${contaId} AND endereco IS DISTINCT FROM ${d.endereco === null ? null : JSON.stringify(d.endereco)}::jsonb`.execute(trx);
      if (Number(r.numAffectedRows ?? 0) > 0) await evento(trx, contaId, "endereco_mudou");
    }
    if (d.carrinho !== undefined)
      await sql`UPDATE cliente_dados SET carrinho = ${d.carrinho === null ? null : JSON.stringify(d.carrinho)}::jsonb WHERE conta_id = ${contaId}`.execute(trx);
  });
  return { ok: true };
}

/** Sai só deste aparelho. Sem conta logada: nada a fazer. */
export async function sairDaContaDoCliente(db: Banco, segredo: unknown): Promise<{ ok: true }> {
  const c = await contaDaSessao(db, segredo);
  if (c) {
    await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE id = ${c.sessaoId} AND encerrada_em IS NULL`.execute(db);
    await evento(db, c.contaId, "saiu");
  }
  return { ok: true };
}

/** Sai de todos os aparelhos (inclusive este). */
export async function sairDeTodosOsAparelhos(db: Banco, segredo: unknown): Promise<{ ok: true }> {
  const { contaId } = await exigirConta(db, segredo);
  await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${contaId} AND encerrada_em IS NULL`.execute(db);
  await evento(db, contaId, "saiu_de_todos");
  return { ok: true };
}

const esquemaApagar = z.object({ confirmar: z.literal(true, { error: "Confirme que quer apagar a conta." }) }, { error: "Confirme que quer apagar a conta." }).strict();

/**
 * Apaga a conta a pedido da própria pessoa (LGPD; RC-21 §5a): APAGA nome, e-mail, telefone, endereço, carrinho, os
 * vínculos com funcionário e convênio e os códigos de entrada; encerra todos os aparelhos. Ficam só a identidade da conta
 * (número e data), os aceites (texto e hora) e os eventos, sem nenhum dado pessoal. Não dá para desfazer.
 */
export async function apagarContaDoCliente(db: Banco, segredo: unknown, dados: unknown): Promise<{ apagada: true }> {
  validar(esquemaApagar, dados);
  const { contaId } = await exigirConta(db, segredo);
  await db.transaction().execute(async (trx) => {
    const d = (await sql<{ email: string }>`SELECT email FROM cliente_dados WHERE conta_id = ${contaId} FOR UPDATE`.execute(trx)).rows[0];
    if (!d) return;
    await sql`DELETE FROM cliente_codigo WHERE email_resumo = ${resumoDoEmail(d.email)}`.execute(trx);
    await sql`DELETE FROM cliente_funcionario WHERE conta_id = ${contaId}`.execute(trx);
    await sql`DELETE FROM cliente_convenio WHERE conta_id = ${contaId}`.execute(trx);
    await sql`DELETE FROM cliente_dados WHERE conta_id = ${contaId}`.execute(trx);
    await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${contaId} AND encerrada_em IS NULL`.execute(trx);
    await sql`INSERT INTO cliente_conta_fim (conta_id) VALUES (${contaId}) ON CONFLICT DO NOTHING`.execute(trx);
    await evento(trx, contaId, "apagada");
  });
  return { apagada: true };
}

// ---------------------------------------------------------------- ligar a conta: funcionário e convênio

/** Tentativas erradas de ligar (funcionário ou convênio) desta conta nos últimos 10 minutos. */
async function errosRecentes(db: Banco, contaId: number, tipo: "funcionario_errou" | "convenio_errou"): Promise<number> {
  return (await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${contaId} AND tipo = ${tipo} AND em > now() - interval '10 minutes'`.execute(db)).rows[0]!.n;
}
const BLOQUEADO = "Muitas tentativas erradas. Espere 10 minutos e tente de novo.";

const esquemaFuncionario = z.object({ login: z.string().max(80), senha: z.string().max(200) }, { error: "Informe usuário e senha." }).strict();

/**
 * O funcionário liga a conta de cliente ao cadastro dele UMA vez, com o usuário e a senha do sistema (o mesmo controle de
 * tentativas do login, e mais o limite da conta). Precisa estar ativo e com cargo; sócios e administrador ainda não usam
 * o desconto (a senha sozinha não basta para eles, decisão 0038). Uma conta por funcionário.
 */
export async function ligarContaAoFuncionario(db: Banco, segredo: unknown, dados: unknown, origem: { ip: string | null }): Promise<ContaDoCliente> {
  const d = validar(esquemaFuncionario, dados);
  const { contaId } = await exigirConta(db, segredo);
  if ((await errosRecentes(db, contaId, "funcionario_errou")) >= LIGAR_TENTATIVAS) throw new ErroDeRegra("bloqueado", BLOQUEADO);
  let u: { id: number };
  try {
    u = await conferirLoginESenha(db, d, origem, "sessao.entrar", { operacao: "loja_online_funcionario", contaDoCliente: contaId });
  } catch (e) {
    if (!(e instanceof ErroDeRegra)) throw e;
    await evento(db, contaId, "funcionario_errou");
    throw e.codigo === "nao_autenticado" ? new ErroDeRegra("sem_permissao", "Usuário ou senha do funcionário incorretos.") : e;
  }
  const cargos = await cargosVigentes(db, u.id);
  if (cargos.length === 0) throw new ErroDeRegra("sem_permissao", "Funcionário sem cargo ativo: o desconto de funcionário não vale.");
  if (exigeSegundoFator(cargos.map((c) => c.cargo)))
    throw new ErroDeRegra("sem_permissao", "Sócios e administrador ainda não usam o desconto de funcionário (a senha sozinha não basta para eles).");
  await db.transaction().execute(async (trx) => {
    const outra = (await sql<{ conta_id: number }>`SELECT conta_id FROM cliente_funcionario WHERE usuario_id = ${u.id} FOR UPDATE`.execute(trx)).rows[0];
    if (outra && outra.conta_id !== contaId) throw new ErroDeRegra("conflito", "Este funcionário já está ligado a outra conta. Desligue lá antes.");
    if (outra) return;
    await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${contaId}, ${u.id})
      ON CONFLICT (conta_id) DO UPDATE SET usuario_id = excluded.usuario_id, ligado_em = now()`.execute(trx);
    await evento(trx, contaId, "funcionario_ligado");
  });
  return (await verContaDoCliente(db, segredo))!;
}

export async function desligarContaDoFuncionario(db: Banco, segredo: unknown): Promise<ContaDoCliente> {
  const { contaId } = await exigirConta(db, segredo);
  const r = await sql`DELETE FROM cliente_funcionario WHERE conta_id = ${contaId}`.execute(db);
  if (Number(r.numAffectedRows ?? 0) > 0) await evento(db, contaId, "funcionario_desligado");
  return (await verContaDoCliente(db, segredo))!;
}

const esquemaConvenio = z
  .union([z.object({ cpf: z.string().max(40) }).strict(), z.object({ codigo: z.string().max(40) }).strict()], { error: "Informe o CPF ou o código do convênio." });

/**
 * Liga a conta a um convênio de empresa (decisão 0047, canal delivery) pelo CPF ou pelo código da lista. A busca passa
 * por todos os convênios vigentes que valem no delivery; errar conta uma tentativa (o evento não guarda o que foi
 * digitado) e LIGAR_TENTATIVAS em 10 minutos bloqueiam. A resposta do erro é a mesma para qualquer motivo.
 */
export async function ligarContaAoConvenio(db: Banco, segredo: unknown, dados: unknown): Promise<ContaDoCliente> {
  const d = validar(esquemaConvenio, dados);
  const { contaId } = await exigirConta(db, segredo);
  const unidadeId = await unidadeDaLoja(db);
  const achou = await db.transaction().execute(async (trx) => {
    // Uma tentativa por vez por conta: rajada em paralelo não passa do limite.
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`cliente_convenio:${contaId}`}))`.execute(trx);
    if ((await errosRecentes(trx, contaId, "convenio_errou")) >= LIGAR_TENTATIVAS) return { bloqueado: true as const };
    const p = await pessoaDoConvenioNoDelivery(trx, unidadeId, d);
    if (!p) {
      await evento(trx, contaId, "convenio_errou");
      return { p: null };
    }
    const outra = (await sql<{ conta_id: number }>`SELECT conta_id FROM cliente_convenio WHERE pessoa_id = ${p.pessoaId} FOR UPDATE`.execute(trx)).rows[0];
    if (outra && outra.conta_id !== contaId) return { emOutra: true as const };
    if (!outra) {
      await sql`INSERT INTO cliente_convenio (conta_id, convenio_id, pessoa_id) VALUES (${contaId}, ${p.convenioId}, ${p.pessoaId})
        ON CONFLICT (conta_id) DO UPDATE SET convenio_id = excluded.convenio_id, pessoa_id = excluded.pessoa_id, ligado_em = now()`.execute(trx);
      await evento(trx, contaId, "convenio_ligado");
    }
    return { p };
  });
  if ("bloqueado" in achou) throw new ErroDeRegra("bloqueado", BLOQUEADO);
  if ("emOutra" in achou) throw new ErroDeRegra("conflito", "Este convênio já está ligado a outra conta. Desligue lá antes.");
  if (!achou.p) throw new ErroDeRegra("sem_permissao", "Não encontramos um convênio para este documento no delivery. Confira e tente de novo.");
  return (await verContaDoCliente(db, segredo))!;
}

export async function desligarContaDoConvenio(db: Banco, segredo: unknown): Promise<ContaDoCliente> {
  const { contaId } = await exigirConta(db, segredo);
  const r = await sql`DELETE FROM cliente_convenio WHERE conta_id = ${contaId}`.execute(db);
  if (Number(r.numAffectedRows ?? 0) > 0) await evento(db, contaId, "convenio_desligado");
  return (await verContaDoCliente(db, segredo))!;
}

// ---------------------------------------------------------------- desconto na revisão do pedido

export type DescontoDaContaDoCliente = { tipo: "funcionario" | "convenio"; texto: string; centavos: number };

/**
 * Os descontos que a conta tem direito agora, e qual vale (o maior; não acumulam, RC-13 §3a). Funcionário: o
 * percentual de hoje sobre produtos + entrega, só com o cadastro ativo e com cargo (desligado perde no mesmo dia,
 * sozinho). Convênio: a regra de agora (dia, horário, canal delivery, categorias), sobre os produtos que entram nele.
 * `avisos`: por que um desconto ligado não vale agora (o cliente entende o total).
 */
export async function descontoDaConta(
  db: Banco,
  unidadeId: number,
  contaId: number,
  a: { itens: { categoriaId: number; totalCentavos: number }[]; subtotalCentavos: number; taxaCentavos: number },
): Promise<{ desconto: DescontoDaContaDoCliente | null; avisos: string[] }> {
  const avisos: string[] = [];
  const candidatos: DescontoDaContaDoCliente[] = [];
  const f = (await sql<{ usuario_id: number; ativo: boolean }>`
    SELECT f.usuario_id, u.ativo FROM cliente_funcionario f JOIN usuario u ON u.id = f.usuario_id WHERE f.conta_id = ${contaId}`.execute(db)).rows[0];
  if (f) {
    const cargos = f.ativo ? await cargosVigentes(db, f.usuario_id) : [];
    if (cargos.length === 0 || exigeSegundoFator(cargos.map((c) => c.cargo))) avisos.push("O desconto de funcionário não vale: o cadastro de funcionário não está ativo.");
    else {
      const porcento = await porcentoDoFuncionario(db);
      const base = a.subtotalCentavos + a.taxaCentavos;
      candidatos.push({ tipo: "funcionario", texto: `Desconto de funcionário (${porcento}%) sobre os produtos e a entrega`, centavos: Math.min(base, parteEmCentavos(base, porcento)) });
    }
  }
  const cv = (await sql<{ convenio_id: number; pessoa_id: number }>`SELECT convenio_id, pessoa_id FROM cliente_convenio WHERE conta_id = ${contaId}`.execute(db)).rows[0];
  if (cv) {
    const r = await convenioNoDeliveryAgora(db, unidadeId, cv.convenio_id, cv.pessoa_id);
    if (!r) avisos.push("O convênio não vale mais (a empresa encerrou ou a lista mudou).");
    else if (r.foraAgora) avisos.push(`O convênio não vale agora: ${r.foraAgora.charAt(0).toLowerCase()}${r.foraAgora.slice(1)}`);
    else {
      const elegivel = a.itens.filter((i) => r.regras.categorias === null || r.regras.categorias.includes(i.categoriaId)).reduce((t, i) => t + i.totalCentavos, 0);
      const centavos = descontoDoConvenio(elegivel, r.regras.desconto);
      if (centavos > 0) candidatos.push({ tipo: "convenio", texto: `Convênio de empresa (${r.regras.empresa})`, centavos });
      if (r.regras.quemPaga === "empresa") avisos.push("Neste convênio a empresa paga na fatura do mês: isso entra junto com o pagamento online.");
      if (r.regras.limite) avisos.push("O limite do convênio é conferido na hora de pagar.");
    }
  }
  const desconto = candidatos.sort((x, y) => y.centavos - x.centavos)[0] ?? null;
  return { desconto: desconto && desconto.centavos > 0 ? desconto : null, avisos };
}

/** Quantas contas de clientes existem (para a gestão: só o número, nunca a lista nem os dados). */
export async function contasDeClientes(db: Banco): Promise<number> {
  return (await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados`.execute(db)).rows[0]!.n;
}
