/**
 * Conta do cliente da loja online (E26 parte 2, decisão 0053; RC-21, RC-08, RC-13 §3a, decisão 0047).
 *
 * - Conta OPCIONAL, sem senha: a pessoa recebe um código de 6 números no e-mail (porta + simulador: nenhum serviço de
 *   e-mail contratado ainda) e entra. Na primeira vez, nome, telefone e o aceite. O aparelho fica logado (segredo no
 *   cookie; aqui, só o resumo). "Sair de todos os aparelhos" e "Apagar a conta" na própria conta.
 * - Dados mínimos: nome, e-mail, telefone, o último endereço e o último carrinho ("pedir de novo"). Na exclusão, os dados
 *   pessoais, os vínculos, os códigos e os contadores da conta são APAGADOS; ficam só a identidade da conta, os aceites
 *   (texto e hora) e os eventos, sem nenhum dado pessoal (RC-21 §5a).
 * - Ninguém na gestão vê estes dados nesta etapa (nem o telefone). Quem cuida dos convênios vê, num pedido de vínculo,
 *   só o e-mail mascarado.
 * - Desconto de FUNCIONÁRIO: a pessoa liga a conta ao cadastro dela com o código de uso único que ela gera na gestão
 *   (decisão 0061). A loja não recebe nenhum dado de senha da equipe; o limite de tentativas fica no banco.
 * - Desconto de CONVÊNIO: o pedido de vínculo nasce PENDENTE e só vale depois que a gestão aprova. A resposta ao cliente
 *   é sempre a mesma, ache ou não a pessoa; toda tentativa conta (teto por 10 minutos e por dia, por conta e por IP).
 * - Não acumulam: vale o maior.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql, type Banco } from "@erp/banco";
import type { EnviadorDeCodigo } from "./cliente-codigo-envio";
import { clubeDaConta } from "./clube-membro";
import type { PresenteNoPedido } from "./clube-presentes";
import {
  CODIGO_VALE_MINUTOS,
  CODIGOS_ACEITOS,
  CODIGOS_POR_DIA,
  CODIGOS_POR_HORA,
  ENTRADAS_NO_APARELHO_DIA,
  ENTRADAS_NO_APARELHO_HORA,
  ENTRADAS_POR_EMAIL,
  ENTRADAS_POR_EMAIL_DIA,
  ENTRADAS_POR_EMAIL_E_IP,
  FUNCIONARIO_NAO_LIGOU,
  PEDIDO_DE_CONVENIO_ENVIADO,
  SESSAO_DIAS,
  VERSAO_DO_ACEITE,
  type ContaDoCliente,
} from "./cliente-conta-comum";
import { entradasDaConta, escolherDescontoDaConta, type ConvenioCandidato } from "./desconto-da-conta";
import { codigoDoPedidoDeVinculo, convenioNoDeliveryAgora, passaDoLimiteDoConvenio, PEDIDO_DE_VINCULO_VALE_DIAS, pessoasDoConvenioNoDelivery } from "./convenios";
import { convenioForaDaLojaOnline, descontoDoConvenio, type RegrasDoConvenio } from "./convenios-comum";
import { ErroDeRegra } from "./erros";
import { reservarParaDevolver, reservarTentativa, resumoCurto, type ChaveDaTentativa } from "./limite-tentativa";
import { novoLinkDoPedidoDaConta, pedidosDaConta } from "./loja-acompanhar";
import { encerrarAvisosDaConta } from "./loja-avisos";
import { LINHAS_NO_CARRINHO, type EnderecoDeEntrega, type ItemNoCarrinho } from "./loja-online-comum";
import { esquemaEmail, esquemaEndereco, esquemaItem, esquemaTelefone, id, texto } from "./loja-online-esquemas";
import { FORMATO_DO_CODIGO_DA_LOJA, normalizarCodigoDaLoja } from "./loja-codigo-comum";
import { validar } from "./validar";

export * from "./cliente-conta-comum";
export * from "./cliente-codigo-envio";

const sha = (t: string) => createHash("sha256").update(t, "utf8").digest();
const resumoDoEmail = (email: string) => sha(`email:${email}`);
const resumoDoCodigo = (email: string, codigo: string) => sha(`codigo:${email}:${codigo}`);
/** O resumo curto do e-mail usado nas chaves dos limites (aqui e na rota HTTP): a exclusão apaga as chaves com ele. */
export const resumoCurtoDoEmail = (email: string) => resumoCurto("email", email.trim().toLowerCase());
const FORMATO_DO_SEGREDO = /^[A-Za-z0-9_-]{43}$/;
const BLOQUEADO = "Muitas tentativas. Espere um pouco e tente de novo.";

type Origem = { ip: string | null };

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
  | "convenio_pedido"
  | "convenio_desligado"
  | "apagada";

/**
 * O registro da conta, com o segredo da sessão dela nesta transação (Segurança S8e, migração 0227: a loja só grava em nome do
 * cliente da sessão). Fora de uma transação, abre uma só para isto.
 */
async function evento(db: Banco, contaId: number, tipo: TipoDeEvento, segredo: unknown): Promise<void> {
  const gravar = async (trx: Banco) => {
    await comASessaoDaConta(trx, segredo as string);
    await sql`INSERT INTO cliente_evento (conta_id, tipo) VALUES (${contaId}, ${tipo})`.execute(trx);
  };
  if (db.isTransaction) await gravar(db);
  else await db.transaction().execute(gravar);
}

async function unidadeDaLoja(db: Banco): Promise<number> {
  const u = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0];
  if (!u) throw new ErroDeRegra("nao_encontrado", "A loja online ainda não está pronta.");
  return u.id;
}

/** Reserva a tentativa em todas as chaves; passou de algum teto: bloqueado (antes de qualquer trabalho). */
async function exigirTentativa(db: Banco, chaves: ChaveDaTentativa[], mensagem = BLOQUEADO) {
  if (!(await reservarTentativa(db, chaves))) throw new ErroDeRegra("bloqueado", mensagem);
}

// ---------------------------------------------------------------- código de entrada

/**
 * O código cujo e-mail saiu (revisão do PR 486): o que não saiu vence 1 ms depois de criado (o prazo normal é de minutos) e
 * fica fora das CODIGOS_ACEITOS vagas, para dois pedidos barrados não tirarem da lista o código que a pessoa recebeu.
 */
const CODIGO_QUE_SAIU = sql`expira_em > criado_em + interval '1 second'`;

const esquemaPedirCodigo = z.object({ email: esquemaEmail }, { error: "E-mail inválido." }).strict();

/**
 * Manda um código de entrada para o e-mail. A resposta é a MESMA com ou sem conta (ninguém descobre quem tem conta).
 * No máximo CODIGOS_POR_HORA e CODIGOS_POR_DIA por e-mail. Um código novo NÃO derruba o anterior que ainda vale: pedir
 * códigos para o e-mail de alguém não tira a entrada dessa pessoa. Com o simulador, o código volta na resposta (só em
 * ambiente de teste; o servidor de verdade não tem simulador).
 */
export async function pedirCodigoDeEntrada(
  db: Banco,
  dados: unknown,
  enviador: EnviadorDeCodigo | null,
  aparelhoAtual: unknown = null,
): Promise<{ enviado: true; valeMinutos: number; codigoDeTeste?: string; aparelho: string }> {
  const d = validar(esquemaPedirCodigo, dados);
  if (!enviador) throw new ErroDeRegra("conflito", "A conta do cliente ainda não está disponível. Você pode pedir sem conta, só com nome e telefone.");
  const h = resumoCurtoDoEmail(d.email);
  // Os tetos do e-mail, devolvidos se o envio não sair (barrado pelos tetos da loja ou com falha; Portão 3, B5).
  const doEmail = await reservarParaDevolver(db, [
    { chave: `codigo:em:${h}`, maximo: CODIGOS_POR_HORA, janela: "hora" },
    { chave: `codigo:em-dia:${h}`, maximo: CODIGOS_POR_DIA, janela: "dia" },
  ]);
  if (!doEmail.ok) throw new ErroDeRegra("bloqueado", "Muitos códigos pedidos para este e-mail. Use o último código que chegou ou espere um pouco.");
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  // O aparelho que pede: o mesmo segredo curto se já tinha (pedir dois códigos no mesmo aparelho), ou um novo.
  const aparelho = typeof aparelhoAtual === "string" && FORMATO_DO_SEGREDO.test(aparelhoAtual) ? aparelhoAtual : randomBytes(32).toString("base64url");
  // Limpeza certa também aqui (o worker garante a mesma limpeza sem movimento): código com mais de um dia não serve.
  await sql`DELETE FROM cliente_codigo WHERE criado_em < now() - interval '1 day'`.execute(db);
  const gravado = await sql<{ id: string }>`INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, expira_em)
    VALUES (${resumoDoEmail(d.email)}, ${resumoDoCodigo(d.email, codigo)}, ${sha(`aparelho:${aparelho}`)}, now() + make_interval(mins => ${CODIGO_VALE_MINUTOS}))
    RETURNING id`.execute(db);
  try {
    await enviador.enviar(d.email, codigo);
  } catch (e) {
    // O e-mail não saiu (Portão 3, B5, revisão do PR 486): o código vence na hora (UPDATE, sem apagar) e não ocupa uma das
    // CODIGOS_ACEITOS vagas (ver CODIGO_QUE_NAO_SAIU); os tetos do e-mail voltam. Assim o código de verdade que a pessoa
    // recebeu antes continua valendo.
    await sql`UPDATE cliente_codigo SET expira_em = criado_em + interval '1 millisecond' WHERE id = ${gravado.rows[0]!.id}`.execute(db);
    await doEmail.devolver();
    throw e;
  }
  return { enviado: true, valeMinutos: CODIGO_VALE_MINUTOS, ...(enviador.simulacao ? { codigoDeTeste: codigo } : {}), aparelho };
}

/** Quantos pedidos o worker anonimiza por volta (o resto fica para a próxima). */
export const PEDIDOS_ANONIMIZADOS_POR_VOLTA = 500;

/**
 * Os pedidos online que já podem perder o contato (decisão do responsável, 26/12/2026; Portão 3, M3): os da conta apagada
 * que concluíram depois da exclusão e os SEM conta concluídos há 90 dias ficam com o nome "Cliente", sem telefone e sem
 * endereço. Desde a 0177 (B4 e B5), também sem a observação dos itens (e o pedaço dela no ticket), e o pedido parado (sem
 * fim) há 90 dias, sem pagamento em aberto, também entra. Roda no worker de hora em hora; o banco decide quais
 * (loja_pedidos_anonimizar). Devolve quantos.
 */
export async function anonimizarPedidosDaLoja(db: Banco, limite = PEDIDOS_ANONIMIZADOS_POR_VOLTA): Promise<number> {
  return (await sql<{ n: number }>`SELECT loja_pedidos_anonimizar(${limite}) AS n`.execute(db)).rows[0]!.n;
}

/**
 * Limpeza curta (decisão 0053, LGPD): códigos de entrada com mais de um dia e contagens de tentativas com mais de 2 dias.
 * Roda no worker de tempos em tempos (mesmo sem movimento na loja) e também quando alguém tenta algo.
 */
export async function limparDadosCurtosDaLoja(db: Banco): Promise<{ codigos: number; tentativas: number }> {
  const c = await sql`DELETE FROM cliente_codigo WHERE criado_em < now() - interval '1 day'`.execute(db);
  const t = await sql`DELETE FROM limite_tentativa WHERE janela < now() - interval '2 days'`.execute(db);
  return { codigos: Number(c.numAffectedRows ?? 0), tentativas: Number(t.numAffectedRows ?? 0) };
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
 * Confere o código e entra. Só os CODIGOS_ACEITOS últimos códigos servem. Toda tentativa (certa ou errada) é reservada
 * ANTES de conferir (rajada em paralelo não passa):
 * - no aparelho que pediu o código (`origem.aparelho`, cookie curto): ENTRADAS_NO_APARELHO por hora e por dia, só dele;
 *   servem os últimos códigos pedidos NESSE aparelho. Assim, tentativas de outros IPs e aparelhos (um ataque ao e-mail)
 *   não bloqueiam a dona do e-mail, que digita o código no aparelho onde o pediu;
 * - fora dele: ENTRADAS_POR_EMAIL_E_IP por hora do mesmo e-mail no mesmo IP, e ENTRADAS_POR_EMAIL por hora e
 *   ENTRADAS_POR_EMAIL_DIA por dia do e-mail no total; servem os últimos códigos do e-mail.
 * Conta nova: precisa do cadastro (sem ele, devolve `precisaCadastro` e o código continua valendo). Entrar encerra a
 * sessão que o aparelho já tinha (`segredoAtual`).
 */
export async function entrarComCodigo(db: Banco, dados: unknown, origem: Origem & { aparelho?: unknown } = { ip: null }, segredoAtual: unknown = null): Promise<EntradaDoCliente> {
  const d = validar(esquemaEntrar, dados);
  const h = resumoCurtoDoEmail(d.email);
  const er = resumoDoEmail(d.email);
  const aparelho = typeof origem.aparelho === "string" && FORMATO_DO_SEGREDO.test(origem.aparelho) ? sha(`aparelho:${origem.aparelho}`) : null;
  // O aparelho pediu um código que ainda vale? Então a tentativa conta só no limite dele.
  const doAparelho =
    aparelho !== null &&
    (
      await sql`SELECT 1 FROM cliente_codigo WHERE email_resumo = ${er} AND aparelho_resumo = ${aparelho} AND usado_em IS NULL AND expira_em > now() LIMIT 1`.execute(
        db,
      )
    ).rows.length > 0;
  const ap = aparelho ? resumoCurto("aparelho", aparelho.toString("hex")) : "";
  await exigirTentativa(
    db,
    doAparelho
      ? [
          { chave: `entrar:em-ap:${h}:${ap}:hora`, maximo: ENTRADAS_NO_APARELHO_HORA, janela: "hora" },
          { chave: `entrar:em-ap:${h}:${ap}:dia`, maximo: ENTRADAS_NO_APARELHO_DIA, janela: "dia" },
        ]
      : [
          ...(origem.ip ? [{ chave: `entrar:em-ip:${h}:${resumoCurto("ip", origem.ip)}`, maximo: ENTRADAS_POR_EMAIL_E_IP, janela: "hora" as const }] : []),
          { chave: `entrar:em:${h}`, maximo: ENTRADAS_POR_EMAIL, janela: "hora" },
          { chave: `entrar:em-dia:${h}`, maximo: ENTRADAS_POR_EMAIL_DIA, janela: "dia" },
        ],
    "Muitas tentativas com este e-mail. Espere um pouco e peça um código novo.",
  );
  const segredo = randomBytes(32).toString("base64url");
  const anterior = await contaDaSessao(db, segredoAtual);
  const r = await db.transaction().execute(async (trx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`cliente_codigo:${er.toString("hex")}`}))`.execute(trx);
    const validos = (
      doAparelho
        ? await sql<{ id: string; codigo_resumo: Buffer }>`
            SELECT id, codigo_resumo FROM (
              SELECT id, codigo_resumo, usado_em, expira_em FROM cliente_codigo
              WHERE email_resumo = ${er} AND aparelho_resumo = ${aparelho} AND ${CODIGO_QUE_SAIU} ORDER BY id DESC LIMIT ${CODIGOS_ACEITOS}) c
            WHERE usado_em IS NULL AND expira_em > now()`.execute(trx)
        : await sql<{ id: string; codigo_resumo: Buffer }>`
            SELECT id, codigo_resumo FROM (
              SELECT id, codigo_resumo, usado_em, expira_em FROM cliente_codigo
              WHERE email_resumo = ${er} AND ${CODIGO_QUE_SAIU} ORDER BY id DESC LIMIT ${CODIGOS_ACEITOS}) c
            WHERE usado_em IS NULL AND expira_em > now()`.execute(trx)
    ).rows;
    const esperado = resumoDoCodigo(d.email, d.codigo);
    const c = validos.find((x) => timingSafeEqual(Buffer.from(x.codigo_resumo), esperado));
    if (!c) return { erro: new ErroDeRegra("nao_autenticado", validos.length ? "Código errado. Confira e tente de novo." : "Código vencido ou não pedido. Peça um código novo.") };
    // A conta (achada pelo e-mail ou criada, com o cadastro e o aceite), o uso do código e a sessão nascem só pela função do
    // banco (Portão 3, M1): a loja não lê os dados das contas nem insere sessão. O banco também confere que o código é deste
    // e-mail, vale e não foi usado: isso pega erro de programação, não uma loja comprometida (ela grava cliente_codigo; ver a
    // decisão 0059, M1 da revisão do PR 470).
    const e = (
      await sql<{ situacao: "entrou" | "precisa_cadastro"; conta_id: number | null; expira_em: Date | null; criada: boolean }>`
        SELECT situacao, conta_id, expira_em, criada FROM loja_conta_entrar(${d.email}, ${c.id}, ${segredo}, ${SESSAO_DIAS},
          ${d.cadastro?.nome ?? null}::text, ${d.cadastro?.telefone ?? null}::text, ${d.cadastro ? VERSAO_DO_ACEITE : null}::text)`.execute(trx)
    ).rows[0]!;
    if (e.situacao === "precisa_cadastro") return { precisaCadastro: true as const };
    // O aparelho tinha outra sessão (outra conta ou a mesma): ela acaba aqui.
    if (anterior) {
      // A sessão anterior do aparelho, com o segredo dela nesta transação (Segurança S8d, migração 0226).
      await comASessaoDaConta(trx, segredoAtual as string);
      await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE id = ${anterior.sessaoId} AND encerrada_em IS NULL`.execute(trx);
    }
    await evento(trx, e.conta_id!, "entrou", segredo);
    return { expiraEm: new Date(e.expira_em!), criada: e.criada };
  });
  if ("erro" in r) throw r.erro;
  if ("precisaCadastro" in r) return { entrou: false, precisaCadastro: true };
  return { entrou: true, segredo, expiraEm: r.expiraEm, criada: r.criada };
}

// ---------------------------------------------------------------- sessão do aparelho

/** A conta do aparelho (segredo do cookie), ou nulo: sem cookie, vencida, encerrada ou conta apagada. */
export async function contaDaSessao(db: Banco, segredo: unknown): Promise<{ contaId: number; sessaoId: string } | null> {
  if (typeof segredo !== "string" || !FORMATO_DO_SEGREDO.test(segredo)) return null;
  // Pela função do banco (Portão 3, M1): o resumo é calculado lá dentro, e a loja não lê os dados das contas.
  const r = await sql<{ conta_id: number; sessao_id: string }>`SELECT conta_id, sessao_id FROM loja_sessao_da_conta(${segredo})`.execute(db);
  return r.rows[0] ? { contaId: r.rows[0].conta_id, sessaoId: r.rows[0].sessao_id } : null;
}

async function exigirConta(db: Banco, segredo: unknown): Promise<{ contaId: number; sessaoId: string }> {
  const c = await contaDaSessao(db, segredo);
  if (!c) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  return c;
}

/**
 * Vínculos ATIVOS (sem fim) de funcionário e de convênio APROVADO da conta. O de funcionário vem da função estreita do
 * banco (decisão 0062): o vínculo e se o desconto vale AGORA (a chave "Desconto de funcionário" do cadastro, que a loja não
 * lê). A função trava a chave para leitura até o fim da transação de quem chamou (no "Pagar", desligar espera o pedido).
 */
const funcionarioAtivo = (db: Banco, contaId: number) =>
  sql<{ vinculo_id: number; usuario_id: number; vale: boolean }>`SELECT vinculo_id, usuario_id, vale FROM loja_funcionario_da_conta(${contaId})`.execute(db);
const conveniosAprovados = (db: Banco, contaId: number) =>
  sql<{ id: number; convenio_id: number; pessoa_id: number }>`
    SELECT p.id, p.convenio_id, p.pessoa_id FROM cliente_convenio_pedido p
    JOIN cliente_convenio_decisao d ON d.pedido_id = p.id AND d.aprovado
    WHERE p.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM cliente_convenio_fim x WHERE x.pedido_id = p.id)
    ORDER BY p.id`.execute(db);
/** Pedidos de convênio ainda sem decisão (inclusive os que não acharam ninguém: para o cliente, iguais). */
const pedidosAguardando = (db: Banco, contaId: number) =>
  sql<{ codigo: string }>`
    SELECT p.codigo FROM cliente_convenio_pedido p
    WHERE p.conta_id = ${contaId} AND p.pedido_em > now() - make_interval(days => ${PEDIDO_DE_VINCULO_VALE_DIAS})
      AND NOT EXISTS (SELECT 1 FROM cliente_convenio_decisao x WHERE x.pedido_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM cliente_convenio_fim x WHERE x.pedido_id = p.id)
    GROUP BY p.codigo ORDER BY max(p.id) DESC`.execute(db);

/** A conta, como a própria pessoa vê (só ela, pelo cookie do aparelho). */
export async function verContaDoCliente(db: Banco, segredo: unknown, opcoes: { buscaDeCep?: boolean } = {}): Promise<ContaDoCliente | null> {
  const c = await contaDaSessao(db, segredo);
  if (!c) return null;
  // Só os dados da conta desta sessão (função do banco, Portão 3, M1). A sessão acabou entre as duas consultas: sem conta.
  const d = (
    await sql<{ nome: string; email: string; telefone: string; endereco: EnderecoDeEntrega | null; carrinho: ItemNoCarrinho[] | null }>`
      SELECT nome, email, telefone, endereco, carrinho FROM loja_conta_dados(${segredo as string}) WHERE conta_id = ${c.contaId}`.execute(db)
  ).rows[0];
  if (!d) return null;
  const unidadeId = await unidadeDaLoja(db);
  const empresas: string[] = [];
  for (const v of (await conveniosAprovados(db, c.contaId)).rows) {
    const r = await convenioNoDeliveryAgora(db, unidadeId, v.convenio_id, v.pessoa_id);
    if (r && !empresas.includes(r.regras.empresa)) empresas.push(r.regras.empresa);
  }
  return {
    ...d,
    funcionario: (await funcionarioAtivo(db, c.contaId)).rows.length > 0,
    convenios: { empresas, codigosAguardando: (await pedidosAguardando(db, c.contaId)).rows.map((p) => p.codigo) },
    pedidos: await pedidosDaConta(db, c.contaId),
    clube: await clubeDaConta(db, { contaId: c.contaId, segredo: segredo as string }, opcoes.buscaDeCep ?? false),
  };
}

/**
 * "Acompanhar" um pedido da lista da conta (E28, decisão 0068): um link NOVO (o banco só tem o resumo dos antigos). Só
 * pedido desta conta, com o link ainda valendo; o de outra conta ou de convidado responde "não encontrado".
 */
export async function linkDoPedidoDaConta(db: Banco, segredo: unknown, dados: unknown): Promise<{ acompanhar: string }> {
  const { contaId } = await exigirConta(db, segredo);
  return novoLinkDoPedidoDaConta(db, contaId, dados, segredo as string);
}

const esquemaDados = z.object({ nome: texto("Nome", 2, 80), telefone: esquemaTelefone }, { error: "Dados em formato inválido." }).strict();

/** Muda o nome e o telefone. O evento fica sem o dado. Trocar o e-mail: apague e crie outra (pendência, RC-21 §5a). */
export async function mudarDadosDoCliente(db: Banco, segredo: unknown, dados: unknown): Promise<ContaDoCliente> {
  const d = validar(esquemaDados, dados);
  const { contaId } = await exigirConta(db, segredo);
  // A resposta (a conta como ficou) sai DENTRO da transação: se a sessão terminar no meio (o "Sair" de outra aba), nada fica
  // gravado e a pessoa entra de novo; nunca "mudou" com a resposta vazia, nem o erro cru do banco (revisão do PR 803).
  return db
    .transaction()
    .execute(async (trx) => {
      const mudou = (await sql<{ m: boolean | null }>`SELECT loja_conta_mudar_dados(${segredo as string}, ${d.nome}, ${d.telefone}) AS m`.execute(trx)).rows[0]!.m;
      if (mudou === null) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
      if (mudou) await evento(trx, contaId, "dados_mudaram", segredo);
      const conta = await verContaDoCliente(trx, segredo);
      if (!conta) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
      return conta;
    })
    .catch(traduzirSessaoTerminada);
}

const esquemaGuardar = z
  .object(
    {
      endereco: esquemaEndereco.extend({ bairroId: id("Bairro não encontrado.") }).strict().nullable().optional(),
      carrinho: z.array(esquemaItem, { error: "Carrinho em formato inválido." }).max(LINHAS_NO_CARRINHO, `No máximo ${LINHAS_NO_CARRINHO} itens.`).nullable().optional(),
      // A chave do carrinho (a mesma do "Pagar"): com ela, o carrinho do membro do Clube fica guardado para a aba dos sócios.
      chave: z.string({ error: "Chave inválida." }).regex(/^[A-Za-z0-9_-]{8,100}$/, "Chave inválida.").optional(),
    },
    { error: "Dados em formato inválido." },
  )
  .strict();

/**
 * Guarda na conta o último endereço e o último carrinho (para "pedir de novo" e a próxima entrega). Nulo apaga; ausente
 * fica como está. Só o formato é conferido (o preço e a disponibilidade são da revisão, na hora).
 * Clube E-MOTION, parte 7 (decisão 0072; H28, H29 e H80): com a chave do carrinho, o carrinho de quem é MEMBRO ATIVO do Clube
 * também fica guardado no servidor (só o produto e a quantidade) para a aba dos sócios: "itens que estavam no carrinho e não
 * viraram compra". O banco decide (clube_carrinho_guardar): só membro ativo, só a própria conta, o carrinho que já foi ao
 * "Pagar" não muda; apagado de vez em 6 meses (o worker) ou na hora, se a conta for apagada. Quem não é membro: nada.
 */
export async function guardarNaContaDoCliente(db: Banco, segredo: unknown, dados: unknown): Promise<{ ok: true }> {
  const d = validar(esquemaGuardar, dados);
  const { contaId } = await exigirConta(db, segredo);
  // A sessão terminou no meio (outra aba saiu): "Entre na sua conta de novo", nunca o erro cru (revisão do PR 806, L2).
  await db
    .transaction()
    .execute(async (trx) => {
    if (d.endereco !== undefined) {
      const mudou = (
        await sql<{ m: boolean | null }>`SELECT loja_conta_guardar_endereco(${segredo as string}, ${d.endereco === null ? null : JSON.stringify(d.endereco)}::jsonb) AS m`.execute(trx)
      ).rows[0]!.m;
      if (mudou === null) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
      if (mudou) await evento(trx, contaId, "endereco_mudou", segredo);
    }
    // "Para quem" (Clube, parte 5 da 0072) não fica guardado no carrinho: diria que a conta tem alergia (e o carrinho guardado
    // aparece para os sócios, parte 7). Vale só no pedido.
    const carrinho = d.carrinho ? d.carrinho.map(({ para: _para, ...i }) => i) : d.carrinho;
    if (carrinho !== undefined) {
      // Nulo: a sessão terminou no meio (o "Sair" de outra aba) e nada foi guardado; nunca "ok" sem ter guardado (revisão do PR 803).
      const guardou = (await sql<{ g: boolean | null }>`SELECT loja_conta_guardar_carrinho(${segredo as string}, ${carrinho === null ? null : JSON.stringify(carrinho)}::jsonb) AS g`.execute(trx)).rows[0]!.g;
      if (guardou === null) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
    }
    if (d.chave !== undefined && carrinho && carrinho.length > 0) {
      const itens = carrinho.map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade }));
      // Com o segredo da sessão nesta transação (Segurança S8g, migração 0237).
      await comASessaoDaConta(trx, segredo as string);
      await sql`SELECT clube_carrinho_guardar(${contaId}, ${d.chave}, ${JSON.stringify(itens)}::jsonb)`.execute(trx);
    }
    })
    .catch(traduzirSessaoTerminada);
  return { ok: true };
}

/** Sai só deste aparelho. Sem conta logada: nada a fazer. */
export async function sairDaContaDoCliente(db: Banco, segredo: unknown): Promise<{ ok: true }> {
  const c = await contaDaSessao(db, segredo);
  if (c) {
    // Numa transação só, com o segredo da sessão (Segurança S8d e S8e, migrações 0226 e 0227): o fim da sessão, o dos avisos e o
    // registro. Dois "Sair" ao mesmo tempo (revisão do PR 797, B2): o segundo acha a sessão já terminada e sai sem gravar nada
    // (a resposta é a mesma: o cookie sai e os dados da conta somem do aparelho).
    await db.transaction().execute(async (trx) => {
      await comASessaoDaConta(trx, segredo as string);
      const fim = await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE id = ${c.sessaoId} AND encerrada_em IS NULL`.execute(trx);
      if (Number(fim.numAffectedRows ?? 0) === 0) return;
      // Os avisos no celular dos pedidos da conta neste aparelho param na hora (decisão 0071).
      await encerrarAvisosDaConta(trx, { sessaoId: c.sessaoId });
      await evento(trx, c.contaId, "saiu", segredo);
    });
  }
  return { ok: true };
}

/** Sai de todos os aparelhos (inclusive este). */
export async function sairDeTodosOsAparelhos(db: Banco, segredo: unknown): Promise<{ ok: true }> {
  const { contaId } = await exigirConta(db, segredo);
  // Com o segredo da sessão nesta transação (Segurança S8d, migração 0226).
  await db
    .transaction()
    .execute(async (trx) => {
      await comASessaoDaConta(trx, segredo as string);
      await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${contaId} AND encerrada_em IS NULL`.execute(trx);
      // Os avisos no celular dos pedidos da conta, em todos os aparelhos, param na hora (decisão 0071).
      await encerrarAvisosDaConta(trx, { contaId });
      await evento(trx, contaId, "saiu_de_todos", segredo);
    })
    .catch((e: unknown) => {
      // Esta sessão terminou no meio (o "Sair" de outra aba): o banco recusa sem ela. A pessoa entra de novo para sair de todos
      // (revisão do PR 788, L1); nada foi gravado.
      if (sessaoTerminouNoMeio(e)) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
      throw e;
    });
  return { ok: true };
}

/** A recusa do banco quando a sessão desta transação terminou no meio do caminho (migrações 0226 e 0227). */
export function sessaoTerminouNoMeio(e: unknown): boolean {
  const x = e as { code?: string; message?: string };
  return (
    !!x &&
    x.code === "42501" &&
    /^A loja pública só (encerra (a sessão da conta|vínculo) do próprio cliente|grava em nome do próprio cliente)/.test(String(x.message))
  );
}

/** A sessão terminou no meio (outra aba saiu): "Entre na sua conta de novo", nunca o erro cru do banco (revisão do PR 797, L1). */
export function traduzirSessaoTerminada(e: unknown): never {
  if (sessaoTerminouNoMeio(e)) throw new ErroDeRegra("nao_autenticado", "Entre na sua conta de novo (o código chega no e-mail).");
  throw e;
}

const esquemaApagar = z.object({ confirmar: z.literal(true, { error: "Confirme que quer apagar a conta." }) }, { error: "Confirme que quer apagar a conta." }).strict();

/**
 * A sessão da conta nesta transação (Segurança S8b, migração 0222): a loja só encerra vínculo (a conta, o funcionário, o Clube,
 * o convênio) do cliente da sessão cujo segredo ela tem. O banco confere o resumo; o valor vale só até o fim da transação.
 */
export async function comASessaoDaConta(trx: Banco, segredo: string): Promise<void> {
  await sql`SELECT set_config('erp.loja_sessao', ${segredo}, true)`.execute(trx);
}

/**
 * Apaga a conta a pedido da própria pessoa (LGPD; RC-21 §5a): APAGA nome, e-mail, telefone, endereço, carrinho, os
 * vínculos (funcionário e convênio, com as decisões e os fins), os códigos de entrada e os contadores de tentativas da
 * conta e do e-mail; encerra todos os aparelhos. Ficam só a identidade da conta (número e data), a hora da exclusão, os
 * aceites (versão e hora) e os eventos, sem nenhum dado pessoal. Os vínculos se apagam pela função do banco
 * `loja_conta_apagar_vinculos`, que só age com a conta já apagada (revisão da 0061). Não dá para desfazer.
 */
export async function apagarContaDoCliente(db: Banco, segredo: unknown, dados: unknown): Promise<{ apagada: true }> {
  validar(esquemaApagar, dados);
  const { contaId } = await exigirConta(db, segredo);
  const apagouAqui = await db.transaction().execute(async (trx) => {
    // O fim da conta só da sessão desta transação (Segurança S8b, migração 0222).
    await comASessaoDaConta(trx, segredo as string);
    // Os dados pessoais saem pela função do banco (Portão 3, M1), que só apaga os da conta desta sessão e devolve o e-mail,
    // para limpar os códigos e os contadores dele. Já apagada (outra aba): nada.
    const email = (await sql<{ email: string | null }>`SELECT loja_conta_apagar_dados(${segredo as string}) AS email`.execute(trx)).rows[0]!.email;
    // Sem e-mail: nada foi apagado aqui. Ou a sessão terminou no meio (o "Sair" de outra aba) e os dados continuam, ou outra aba
    // já apagou. O banco diz qual é, depois da transação (achado da revisão de 31/12/2026: antes, isto respondia "apagada" sem conferir).
    if (!email) return false;
    const h = resumoCurtoDoEmail(email);
    await sql`DELETE FROM cliente_codigo WHERE email_resumo = ${resumoDoEmail(email)}`.execute(trx);
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE ${`%${h}%`} OR chave LIKE ${`%:conta:${contaId}`}`.execute(trx);
    await sql`DELETE FROM limite_publico WHERE chave LIKE ${`%${h}%`}`.execute(trx);
    await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${contaId} AND encerrada_em IS NULL`.execute(trx);
    // Os avisos no celular dos pedidos da conta param (o worker apaga o endereço e as chaves dos aparelhos; decisão 0071).
    await encerrarAvisosDaConta(trx, { contaId });
    await sql`INSERT INTO cliente_conta_fim (conta_id) VALUES (${contaId}) ON CONFLICT DO NOTHING`.execute(trx);
    // Com a conta já apagada (dados fora, fim gravado): os vínculos (funcionário e convênio, com as decisões e os fins) e,
    // nas tentativas do código de funcionário, o número da conta (o resto fica; o limite total continua contando).
    await sql`SELECT loja_conta_apagar_vinculos(${contaId})`.execute(trx);
    // O cadastro do Clube (CPF, nascimento, endereço) e as alergias (decisão 0072): apagados pela função do banco, que só
    // age com a conta já apagada; o membro ganha o fim "conta_apagada".
    await sql`SELECT loja_conta_apagar_clube(${contaId})`.execute(trx);
    // Os pedidos da conta (decisão do responsável, 26/12/2026; Portão 3, M3): os já concluídos ficam na hora com o nome
    // "Cliente", sem telefone e sem endereço; os em andamento (a cozinha e o motoboy precisam do contato), quando concluírem
    // (o worker, anonimizarPedidosDaLoja). Pela função do banco, que só age com a conta já apagada.
    await sql`SELECT loja_conta_anonimizar_pedidos(${contaId})`.execute(trx);
    await evento(trx, contaId, "apagada", segredo);
    return true;
  }).catch((e: unknown) => {
    // A sessão terminou no meio (outra aba saiu): o banco recusa e nada fica gravado. Nunca o erro cru do banco.
    if (sessaoTerminouNoMeio(e)) throw new ErroDeRegra("nao_autenticado", ENTRE_DE_NOVO_PARA_APAGAR);
    throw e;
  });
  // A transação de apagar terminou bem: o banco já conferiu tudo dentro dela (as funções do Clube, dos vínculos e dos pedidos
  // só agem com o fim gravado e sem dados). Sem o e-mail (nada apagado aqui), "apagada" só se outra aba já apagou de verdade,
  // conferido no banco; a sessão que terminou no meio, com os dados ainda lá, pede para entrar de novo.
  if (!apagouAqui && !(await contaApagadaNoBanco(db, contaId))) throw new ErroDeRegra("nao_autenticado", ENTRE_DE_NOVO_PARA_APAGAR);
  return { apagada: true };
}

/** A resposta do "Apagar minha conta" quando nada foi apagado (a sessão terminou no meio, em outra aba). */
const ENTRE_DE_NOVO_PARA_APAGAR = "Entre na sua conta de novo para apagar (o código chega no e-mail).";

/**
 * A conta está apagada no banco? O fim gravado e nenhum dado pessoal: nem os da conta, nem o cadastro do Clube, nem as alergias,
 * nem participação no Clube sem o fim. A loja não lê essas tabelas (Portão 3, M1): pergunta à função do banco
 * `loja_conta_esta_apagada` (migração 0240), só de leitura, que devolve só sim ou não.
 */
async function contaApagadaNoBanco(db: Banco, contaId: number): Promise<boolean> {
  return (await sql<{ apagada: boolean }>`SELECT loja_conta_esta_apagada(${contaId}) AS apagada`.execute(db)).rows[0]!.apagada;
}

// ---------------------------------------------------------------- vínculo de funcionário

/**
 * Limites da rota para o vínculo de funcionário (hipótese H7 da decisão 0053), por conta e por IP, contados antes de ir ao
 * banco. O limite que vale contra uma loja comprometida fica no próprio banco (loja_codigo_tentar, decisão 0061).
 */
export const LIMITES_DO_FUNCIONARIO = { conta10min: 5, contaDia: 10, ipDia: 20 } as const;

const esquemaFuncionario = z.object({ codigo: z.string({ error: "Digite o código gerado na gestão." }).max(40, FORMATO_DO_CODIGO_DA_LOJA) }, { error: "Digite o código gerado na gestão." }).strict();

/**
 * O funcionário liga a conta de cliente ao cadastro dele com o CÓDIGO DE USO ÚNICO que ele mesmo gerou na gestão ("Ligar
 * minha conta da loja online", decisão 0061). A loja não recebe nenhum dado de senha da equipe. Em duas etapas no banco,
 * cada uma na sua transação (por isso `db` tem de ser o banco, nunca uma transação):
 *   1. loja_codigo_tentar: registra a tentativa (o limite de tentativas é contado ali) e confere o código, sem dizer;
 *   2. loja_codigo_usar: dá o resultado (sim ou não), consome o código e grava o vínculo.
 * Qualquer falha (errado, vencido, já usado, trocado por outro, cadastro sem cargo) dá a MESMA mensagem. Antes, os limites
 * da rota (por conta e por IP).
 */
export async function ligarContaAoFuncionario(db: Banco, segredo: unknown, dados: unknown, origem: Origem): Promise<ContaDoCliente> {
  // As duas etapas precisam de transações próprias: dentro de uma transação a tentativa seria gasta e a resposta seria
  // sempre "não" (revisão da 0061).
  if (db.isTransaction) throw new Error("ligarContaAoFuncionario não roda dentro de transação: as duas etapas do código precisam de transações próprias.");
  const d = validar(esquemaFuncionario, dados);
  const codigo = normalizarCodigoDaLoja(d.codigo);
  if (!codigo) throw new ErroDeRegra("dados_invalidos", FORMATO_DO_CODIGO_DA_LOJA);
  const { contaId } = await exigirConta(db, segredo);
  const L = LIMITES_DO_FUNCIONARIO;
  await exigirTentativa(db, [
    ...(origem.ip ? [{ chave: `func:ip:${resumoCurto("ip", origem.ip)}`, maximo: L.ipDia, janela: "dia" as const }] : []),
    { chave: `func:10min:conta:${contaId}`, maximo: L.conta10min, janela: "10min" },
    { chave: `func:dia:conta:${contaId}`, maximo: L.contaDia, janela: "dia" },
  ]);
  // Cada etapa na transação dela, com o segredo da sessão (Segurança S8g, migração 0237: o número da conta sozinho não basta).
  const tentar = async (trx: Banco) => {
    await comASessaoDaConta(trx, segredo as string);
    return (await sql<{ id: string | null }>`SELECT loja_codigo_tentar(${contaId}, ${codigo}) AS id`.execute(trx)).rows[0]!.id;
  };
  const tentativa = await db.transaction().execute(tentar).catch(traduzirSessaoTerminada);
  if (tentativa === null) throw new ErroDeRegra("bloqueado", BLOQUEADO);
  // O uso do código e o registro na mesma transação (revisão do PR 797, L2); a tentativa, antes, na dela.
  const usar = async (trx: Banco) => {
    await comASessaoDaConta(trx, segredo as string);
    const u = (await sql<{ ligou: boolean }>`SELECT ligou FROM loja_codigo_usar(${tentativa}, ${contaId})`.execute(trx)).rows[0]!;
    await evento(trx, contaId, u.ligou ? "funcionario_ligado" : "funcionario_errou", segredo);
    return u;
  };
  const r = await db.transaction().execute(usar).catch(traduzirSessaoTerminada);
  if (!r.ligou) throw new ErroDeRegra("sem_permissao", FUNCIONARIO_NAO_LIGOU);
  return (await verContaDoCliente(db, segredo))!;
}

/** Desliga o desconto de funcionário: o vínculo ganha o fim (quem e quando); nada se apaga. */
export async function desligarContaDoFuncionario(db: Banco, segredo: unknown): Promise<ContaDoCliente> {
  const { contaId } = await exigirConta(db, segredo);
  // O fim e o registro na mesma transação (revisão do PR 797, L2): nunca um sem o outro.
  const desligar = async (trx: Banco) => {
    await comASessaoDaConta(trx, segredo as string);
    const r = await sql`INSERT INTO cliente_funcionario_fim (vinculo_id, motivo)
      SELECT f.id, 'cliente' FROM cliente_funcionario f
      WHERE f.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)`.execute(trx);
    if (Number(r.numAffectedRows ?? 0) > 0) await evento(trx, contaId, "funcionario_desligado", segredo);
  };
  await db.transaction().execute(desligar).catch(traduzirSessaoTerminada);
  return (await verContaDoCliente(db, segredo))!;
}

// ---------------------------------------------------------------- pedido de vínculo com convênio

/** Tetos do pedido de convênio (hipótese H9 da decisão 0053): toda tentativa conta, ache ou não. */
export const LIMITES_DO_CONVENIO_NA_LOJA = { conta10min: 5, contaDia: 10, ipDia: 30, abertosPorConta: 5 } as const;

const esquemaConvenio = z.union([z.object({ cpf: z.string().max(40) }).strict(), z.object({ codigo: z.string().max(40) }).strict()], {
  error: "Informe o CPF ou o código do convênio.",
});

/**
 * Pede o vínculo com o convênio da empresa pelo CPF ou pelo código da lista (decisão 0047, canal delivery). O pedido nasce
 * PENDENTE: só a gestão (convenios.gerenciar) aprova, e até lá não há desconto. A resposta é SEMPRE a mesma
 * (PEDIDO_DE_CONVENIO_ENVIADO), ache ou não a pessoa, já ligada a outra conta ou não: ninguém descobre por aqui onde uma
 * pessoa trabalha. Toda tentativa é reservada antes da busca (por conta: 10 minutos e dia; por IP: dia). A busca lenta
 * (scrypt) roda fora de transação. O mesmo documento em mais de um convênio: um pedido para cada (a gestão decide; com
 * mais de um aprovado, vale o maior desconto).
 */
export async function ligarContaAoConvenio(db: Banco, segredo: unknown, dados: unknown, origem: Origem = { ip: null }): Promise<{ enviado: true; mensagem: string }> {
  const d = validar(esquemaConvenio, dados);
  const { contaId } = await exigirConta(db, segredo);
  const L = LIMITES_DO_CONVENIO_NA_LOJA;
  await exigirTentativa(db, [
    ...(origem.ip ? [{ chave: `conv:ip:${resumoCurto("ip", origem.ip)}`, maximo: L.ipDia, janela: "dia" as const }] : []),
    { chave: `conv:10min:conta:${contaId}`, maximo: L.conta10min, janela: "10min" },
    { chave: `conv:dia:conta:${contaId}`, maximo: L.contaDia, janela: "dia" },
  ]);
  const unidadeId = await unidadeDaLoja(db);
  const achadas = await pessoasDoConvenioNoDelivery(db, unidadeId, d);
  const pedir = async (trx: Banco) => {
    await sql`SELECT pg_advisory_xact_lock(hashtext(${`cliente_convenio:${contaId}`}))`.execute(trx);
    // O pedido de vínculo só em nome do cliente desta sessão (Segurança S8e, migração 0227).
    await comASessaoDaConta(trx, segredo as string);
    // Só contam no teto os pedidos que acharam uma pessoa: erros de digitação não tiram a vez do pedido certo.
    const abertos = (
      await sql<{ pessoa_id: number }>`
        SELECT p.pessoa_id FROM cliente_convenio_pedido p
        WHERE p.conta_id = ${contaId} AND p.pessoa_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM cliente_convenio_fim x WHERE x.pedido_id = p.id)
          AND (EXISTS (SELECT 1 FROM cliente_convenio_decisao x WHERE x.pedido_id = p.id AND x.aprovado)
            OR (NOT EXISTS (SELECT 1 FROM cliente_convenio_decisao x WHERE x.pedido_id = p.id) AND p.pedido_em > now() - make_interval(days => ${PEDIDO_DE_VINCULO_VALE_DIAS})))`.execute(trx)
    ).rows;
    // Um código sorteado por pedido (o mesmo para as linhas deste pedido, se o documento está em mais de um convênio):
    // a conta mostra só códigos, nunca quantos convênios acharam a pessoa.
    const codigo = codigoDoPedidoDeVinculo();
    if (achadas.length === 0) await sql`INSERT INTO cliente_convenio_pedido (conta_id, codigo) VALUES (${contaId}, ${codigo})`.execute(trx);
    // Pedidos achados em aberto demais: não grava mais (a resposta continua a mesma; os erros já têm o teto de tentativas).
    else if (abertos.length < L.abertosPorConta) {
      const novas = achadas.filter((a) => !abertos.some((x) => x.pessoa_id === a.pessoaId));
      for (const a of novas)
        await sql`INSERT INTO cliente_convenio_pedido (conta_id, convenio_id, pessoa_id, codigo) VALUES (${contaId}, ${a.convenioId}, ${a.pessoaId}, ${codigo})`.execute(trx);
    }
    await evento(trx, contaId, "convenio_pedido", segredo);
  };
  // Sessão terminada no meio: "Entre na sua conta de novo" (revisão do PR 797, L1).
  await db.transaction().execute(pedir).catch(traduzirSessaoTerminada);
  return { enviado: true, mensagem: PEDIDO_DE_CONVENIO_ENVIADO };
}

/** O cliente desiste dos pedidos e desliga os convênios da conta: cada um ganha o fim (quem e quando); nada se apaga. */
export async function desligarContaDoConvenio(db: Banco, segredo: unknown): Promise<ContaDoCliente> {
  const { contaId } = await exigirConta(db, segredo);
  // O fim e o registro na mesma transação (revisão do PR 797, L2): nunca um sem o outro.
  const desligar = async (trx: Banco) => {
    await comASessaoDaConta(trx, segredo as string);
    const r = await sql`INSERT INTO cliente_convenio_fim (pedido_id, motivo)
      SELECT p.id, 'cliente' FROM cliente_convenio_pedido p
      WHERE p.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM cliente_convenio_fim x WHERE x.pedido_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM cliente_convenio_decisao x WHERE x.pedido_id = p.id AND NOT x.aprovado)`.execute(trx);
    if (Number(r.numAffectedRows ?? 0) > 0) await evento(trx, contaId, "convenio_desligado", segredo);
  };
  await db.transaction().execute(desligar).catch(traduzirSessaoTerminada);
  return (await verContaDoCliente(db, segredo))!;
}

// ---------------------------------------------------------------- desconto na revisão do pedido

/**
 * O convênio que vale nesta compra (E27 parte 3, decisão 0059): o acordo e a pessoa, a versão, os itens que entram (pela
 * posição na lista recebida), o valor da compra no convênio (os itens que valem menos o desconto: o que conta no limite) e
 * a parte que a EMPRESA paga na fatura do mês (zero quando a pessoa paga).
 */
export type ConvenioNaCompra = {
  convenioId: number;
  pessoaId: number;
  versaoId: number;
  /** O dia da loja (o dia do limite). */
  dia: string;
  regras: RegrasDoConvenio;
  /** As unidades do carrinho que entram no convênio (posição na lista e quantidade): só "a compra da própria pessoa" (H13). */
  unidades: { indice: number; quantidade: number }[];
  elegivelCentavos: number;
  noConvenioCentavos: number;
  faturaCentavos: number;
};

// Os avisos da escolha do desconto moram com a regra única (desconto-da-conta.ts, PR T3b parte 2b); continuam exportados daqui.
export { CLUBE_FICA_COM_O_CONVENIO, DESCONTO_DE_FUNCIONARIO_NAO_VALE } from "./desconto-da-conta";

export type DescontoDaContaDoCliente = {
  tipo: "funcionario" | "convenio" | "clube" | "presente";
  texto: string;
  centavos: number;
  convenio?: ConvenioNaCompra;
  /** O desconto do Clube (decisão 0072): a versão das regras usada, gravada no pedido. */
  clube?: { versaoId: number };
  /** O presente de desconto do Clube (parte 6a da 0072, migração 0107): o presente (a própria versão), gravado no pedido. */
  presente?: { presenteId: number };
};

/**
 * As travas dos convênios aprovados da conta, na ordem (o convênio compartilhado, como no caixa, e a pessoa exclusiva):
 * dois "Pagar" da mesma pessoa, ou um "Pagar" e o caixa, nunca passam juntos do limite. Dentro da transação do "Pagar".
 */
export async function travarConveniosDaConta(trx: Banco, contaId: number): Promise<void> {
  const v = (await conveniosAprovados(trx, contaId)).rows;
  for (const c of [...new Set(v.map((x) => x.convenio_id))].sort((a, b) => a - b)) await sql`SELECT pg_advisory_xact_lock_shared(hashtext(${`convenio:${c}`}))`.execute(trx);
  for (const p of [...new Set(v.map((x) => x.pessoa_id))].sort((a, b) => a - b)) await sql`SELECT pg_advisory_xact_lock(hashtext(${`convenio_pessoa:${p}`}))`.execute(trx);
}

/**
 * Os descontos que a conta tem direito agora, e qual vale (o maior; não acumulam, RC-13 §3a). Funcionário: o
 * percentual de hoje sobre produtos + entrega, só com o vínculo ativo e o cadastro ativo e com cargo (desligado perde no
 * mesmo dia, sozinho). Convênio: só os vínculos APROVADOS pela gestão; a regra de agora (dia, horário, canal delivery,
 * categorias), sobre os produtos que entram nele; com mais de um, vale o de maior desconto. O frete grátis e o pedido
 * mínimo são calculados ANTES do desconto (sobre os produtos). `avisos`: por que um desconto ligado não vale agora.
 * Convênio no pagamento online (E27 parte 3, decisão 0059): o LIMITE da pessoa é conferido aqui (no "Pagar", sob a trava
 * da pessoa); passou do limite, o convênio não vale nesta compra (a pessoa paga normal, como no caixa). Quando a empresa
 * paga, a parte dela (os itens do convênio com o desconto) vai para a fatura do mês e não é cobrada online.
 */
export async function descontoDaConta(
  db: Banco,
  unidadeId: number,
  contaId: number,
  a: { itens: { indice: number; categoriaId: number; quantidade: number; unitarioCentavos: number }[]; subtotalCentavos: number; taxaCentavos: number },
  opcoes: { convenio: boolean; clube?: boolean; presente?: PresenteNoPedido["candidato"] } = { convenio: true },
): Promise<{ desconto: DescontoDaContaDoCliente | null; avisos: string[] }> {
  // H107 (PR T3b parte 2b): a escolha é a regra única, pura, de desconto-da-conta.ts (a mesma do totem); aqui só as leituras.
  // Primeiro as entradas (o vínculo de funcionário pela função estreita, que trava a chave para leitura até o fim da transação,
  // o membro, as regras do Clube e o momento da unidade), depois os convênios (só o online: o limite e as unidades dependem do
  // banco), cada um com o aviso do que não entrou, na ordem de sempre.
  const entradas = await entradasDaConta(db, unidadeId, contaId);
  const avisos: string[] = [];
  const candidatos: ConvenioCandidato<ConvenioNaCompra>[] = [];
  const aprovados = (await conveniosAprovados(db, contaId)).rows;
  for (const cv of opcoes.convenio ? aprovados : []) {
    const r = await convenioNoDeliveryAgora(db, unidadeId, cv.convenio_id, cv.pessoa_id);
    if (!r) avisos.push("Um convênio não vale mais (a empresa encerrou ou a lista mudou).");
    else if (r.foraAgora) avisos.push(`O convênio de ${r.regras.empresa} não vale agora: ${r.foraAgora.charAt(0).toLowerCase()}${r.foraAgora.slice(1)}`);
    else if (convenioForaDaLojaOnline(r.regras)) avisos.push(`O convênio de ${r.regras.empresa} não vale na loja online: o acordo da empresa não tem limite.`);
    else {
      // Só "a compra da própria pessoa" (H13 da 0059): as N unidades de maior preço entre as que valem (empate: a que vem
      // antes no carrinho). O resto do carrinho vai com o preço normal.
      const unidades = escolherUnidadesDoConvenio(
        a.itens.filter((i) => r.regras.categorias === null || r.regras.categorias.includes(i.categoriaId)),
        r.regras.unidadesOnline,
      );
      const elegivel = unidades.reduce((t, u) => t + u.unitarioCentavos * u.quantidade, 0);
      const centavos = descontoDoConvenio(elegivel, r.regras.desconto);
      if (centavos <= 0) continue;
      const noConvenio = elegivel - centavos;
      const passa = await passaDoLimiteDoConvenio(db, r.regras, cv.pessoa_id, r.agora.data, noConvenio);
      if (passa) {
        avisos.push(`O convênio de ${r.regras.empresa} não vale nesta compra: ${passa}`);
        continue;
      }
      candidatos.push({
        texto: `Convênio de empresa (${r.regras.empresa})`,
        centavos,
        // H27 da 0072: vencendo o convênio PAGO PELA EMPRESA, o Clube e o presente não entram (a escolha cuida).
        pagoPelaEmpresa: r.regras.quemPaga === "empresa",
        dados: {
          convenioId: cv.convenio_id,
          pessoaId: cv.pessoa_id,
          versaoId: r.versaoId,
          dia: r.agora.data,
          regras: r.regras,
          unidades: unidades.map((u) => ({ indice: u.indice, quantidade: u.quantidade })),
          elegivelCentavos: elegivel,
          noConvenioCentavos: noConvenio,
          faturaCentavos: r.regras.quemPaga === "empresa" ? noConvenio : 0,
        },
      });
    }
  }
  // Vale o maior (funcionário, convênio, Clube e presente; no empate, nessa ordem), com os avisos do que não entrou.
  return escolherDescontoDaConta<ConvenioNaCompra>(entradas, a, {
    ...(opcoes.clube !== undefined ? { clube: opcoes.clube } : {}),
    convenios: { candidatos, avisos },
    ...(opcoes.presente ? { presente: opcoes.presente } : {}),
  });
}

/**
 * As unidades do convênio num pedido online (H13 da 0059): até `maximo` unidades entre os itens que valem, as de maior
 * preço unitário primeiro; no empate, a linha que vem antes no carrinho. Determinístico: a mesma revisão e o mesmo "Pagar"
 * escolhem as mesmas unidades.
 */
export function escolherUnidadesDoConvenio<T extends { indice: number; quantidade: number; unitarioCentavos: number }>(
  itens: T[],
  maximo: number,
): (T & { quantidade: number })[] {
  const ordem = [...itens].sort((x, y) => y.unitarioCentavos - x.unitarioCentavos || x.indice - y.indice);
  const saida: (T & { quantidade: number })[] = [];
  let resta = maximo;
  for (const i of ordem) {
    if (resta <= 0) break;
    const q = Math.min(i.quantidade, resta);
    if (q > 0) saida.push({ ...i, quantidade: q });
    resta -= q;
  }
  return saida;
}

/** Quantas contas de clientes existem (para a gestão: só o número, nunca a lista nem os dados). */
export async function contasDeClientes(db: Banco): Promise<number> {
  return (await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados`.execute(db)).rows[0]!.n;
}
