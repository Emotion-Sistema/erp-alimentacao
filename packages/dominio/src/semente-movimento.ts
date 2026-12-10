/**
 * Movimento FICTÍCIO para a tela Hoje ficar viva no desenvolvimento (`pnpm banco:semente`; decisão 0042,
 * parte 2): vendas de hoje e dos 34 dias antes (parte 10, para o Relatório de vendas ter 7 dias e mês com
 * movimento; balcão, retirada e delivery), com o tempo de preparo, um fechamento do
 * caixa para conferir (com o envelope para recontar), um caixa aberto e um item do estoque abaixo do
 * mínimo. Nada de dado real. Nunca roda em produção nem nos testes automáticos (que usam só `semear`).
 * Pode rodar de novo: o que já existe não é criado outra vez.
 *
 * Os pedidos de exemplo ficam entregues e SEM fechar (sem pagamento inventado): pedido só fecha com Pago e
 * Entregue, e só o caixa marca Pago. Eles aparecem como contas abertas no caixa de desenvolvimento.
 *
 * Trava de segurança (além do NODE_ENV): só roda em banco de teste (nome terminado em `_teste`) ou de
 * desenvolvimento (`erp` ou terminado em `_dev`) que só tenha os usuários fictícios da semente. O banco da
 * homologação e o de produção também se chamam `erp`, mas têm gente de verdade: ali é recusado.
 */
import { randomBytes } from "node:crypto";
import { sql, type Banco } from "@erp/banco";
// Pelo índice do pacote: os módulos do caixa se importam entre si numa ordem certa.
import { abrirCaixa, CARGOS, criarTerminal, definirLinhas, fecharCaixa, hashToken, registrarEntrada, semear, situacaoDoCaixa, type Ator } from "./index";
import { LOGINS_TECNICOS } from "./usuarios-tecnicos";

/** Logins dos usuários fictícios da semente (um por cargo: o código com "_" trocado por "."). */
export const LOGINS_DA_SEMENTE: readonly string[] = CARGOS.map((c) => c.replace("_", "."));

/**
 * O banco aceita o movimento de exemplo? Banco de teste (`..._teste`, apagado a cada execução): sim. Banco de
 * desenvolvimento (`erp` ou `..._dev`): só se todos os usuários forem os da semente. Qualquer outro: não.
 */
export function bancoAceitaMovimentoDeExemplo(nomeDoBanco: string, usuariosDeFora: number): { ok: boolean; motivo: string } {
  if (/^[a-z0-9_]+_teste$/.test(nomeDoBanco)) return { ok: true, motivo: "banco de teste" };
  if (nomeDoBanco !== "erp" && !/^[a-z0-9_]+_dev$/.test(nomeDoBanco))
    return { ok: false, motivo: `o banco "${nomeDoBanco}" não é de desenvolvimento (use erp, ..._dev ou ..._teste)` };
  if (usuariosDeFora > 0) return { ok: false, motivo: `o banco "${nomeDoBanco}" tem ${usuariosDeFora} usuário(s) que não são da semente (pode ser a homologação ou a produção)` };
  return { ok: true, motivo: "banco de desenvolvimento só com a semente" };
}

/** Confere no banco de verdade (nome e usuários) e recusa com o motivo. */
export async function exigirBancoDeExemplo(db: Banco, oQue: "Movimento de exemplo" | "Semente de dados fictícios" = "Movimento de exemplo"): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error(`${oQue} não roda em produção.`);
  const r = (
    await sql<{ nome: string; de_fora: number }>`
      SELECT current_database() AS nome, (SELECT count(*)::int FROM usuario WHERE NOT (login = ANY(${[...LOGINS_DA_SEMENTE, ...LOGINS_TECNICOS]}::text[]))) AS de_fora`.execute(db)
  ).rows[0]!;
  const c = bancoAceitaMovimentoDeExemplo(r.nome, r.de_fora);
  if (!c.ok) throw new Error(`${oQue === "Movimento de exemplo" ? "Movimento de exemplo recusado" : "Semente recusada"}: ${c.motivo}.`);
}

/**
 * A mesma trava antes dos dados fictícios (`semear`) no `pnpm banco:semente` (decisão 0042, parte 3): pelo
 * nome do banco e pelos usuários fora da semente. Assim o comando nunca cria os usuários de teste (com a senha
 * conhecida) num banco com gente de verdade, como o da homologação ou o de produção (os dois se chamam `erp`).
 */
export async function exigirBancoDaSemente(db: Banco): Promise<void> {
  await exigirBancoDeExemplo(db, "Semente de dados fictícios");
}

/**
 * O `pnpm banco:semente` (e o `pnpm dev`): a trava primeiro. Se ela recusa o banco (nome ou usuários de fora),
 * avisa e pula os dados fictícios e o movimento de exemplo, sem parar o comando. Com NODE_ENV de produção,
 * recusa com erro. Banco aceito: semente e, se puder, o movimento de exemplo.
 */
export async function semearComTrava(db: Banco, avisar: (texto: string) => void = console.warn): Promise<{ semente: boolean; movimento: boolean }> {
  const recusada = (e: unknown, prefixo: string) => process.env.NODE_ENV !== "production" && e instanceof Error && e.message.startsWith(prefixo);
  try {
    await exigirBancoDaSemente(db);
  } catch (e) {
    if (!recusada(e, "Semente recusada")) throw e;
    avisar(`${(e as Error).message} Os dados fictícios e o movimento de exemplo não foram criados.`);
    return { semente: false, movimento: false };
  }
  await semear(db);
  try {
    await semearMovimentoDeExemplo(db);
    return { semente: true, movimento: true };
  } catch (e) {
    if (!recusada(e, "Movimento de exemplo recusado")) throw e;
    avisar((e as Error).message);
    return { semente: true, movimento: false };
  }
}

/** Quem "fez" o movimento de exemplo: o usuário fictício do cargo, agindo com ele. */
async function atorFicticio(db: Banco, cargo: string): Promise<Ator> {
  const u = (
    await sql<{ id: number; nome: string; login: string; unidade_id: number }>`
      SELECT u.id, u.nome, u.login, p.unidade_id FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id AND p.removido_em IS NULL
      WHERE p.perfil_codigo = ${cargo} ORDER BY u.id LIMIT 1`.execute(db)
  ).rows[0];
  if (!u) throw new Error(`Semente sem usuário do cargo ${cargo}.`);
  return {
    usuarioId: u.id,
    nome: u.nome,
    login: u.login,
    cargos: [cargo],
    cargoAtivo: cargo,
    unidadeId: u.unidade_id,
    sessaoId: null,
    estacaoId: null,
    segundoFator: "nao_exige",
    segundoFatorConfigurado: false,
    codigoConfirmado: false,
    ip: null,
  };
}

/** Sequência fixa (sem sorteio): a mesma semente dá sempre o mesmo movimento. */
function* numeros(semente: number) {
  let x = semente;
  for (;;) {
    x = (x * 1103515245 + 12345) % 2147483648;
    yield x / 2147483648;
  }
}

export async function semearMovimentoDeExemplo(db: Banco): Promise<void> {
  await exigirBancoDeExemplo(db);
  const admin = await atorFicticio(db, "administrador");
  const unidadeId = admin.unidadeId!;
  await vendasDeExemplo(db, admin, unidadeId);
  await caixasDeExemplo(db, admin, unidadeId);
  await estoqueDeExemplo(db, admin);
}

/** Dias de movimento de exemplo: hoje e os 34 antes (5 semanas). */
const DIAS_DE_EXEMPLO = 35;
/** Movimento de cada dia da semana (domingo a sábado), em relação ao de hoje e ao da semana passada. */
const PESO_DO_DIA = [0.9, 0.5, 0.6, 0.65, 0.7, 0.85, 1] as const;

/**
 * Vendas das 9h até agora (hoje) e das 9h às 22h de cada um dos 34 dias antes. Hoje e o mesmo dia da semana
 * passada têm o movimento cheio (a tela Hoje compara os dois); os outros dias, um pouco menos, conforme o dia da
 * semana. Dia que já tem venda de exemplo não ganha outra (pode rodar de novo sem duplicar).
 */
async function vendasDeExemplo(db: Banco, admin: Ator, unidadeId: number) {
  const produtos = (
    await sql<{ id: number; preco: number; tipo: number | null }>`
      SELECT id, preco_centavos AS preco, tipo_producao_id AS tipo FROM produto WHERE ativo AND NOT combo ORDER BY id`.execute(db)
  ).rows;
  if (!produtos.length) return;
  // Um tablet só: o de exemplo que já existe é reaproveitado (o token nunca é usado; ninguém entra nele).
  const estacao =
    (await sql<{ id: number }>`SELECT id FROM estacao WHERE unidade_id = ${unidadeId} AND nome = 'Tablet de exemplo' AND revogada_em IS NULL`.execute(db)).rows[0]?.id ??
    (
      await sql<{ id: number }>`INSERT INTO estacao (unidade_id, nome, token_hash, criada_por)
        VALUES (${unidadeId}, 'Tablet de exemplo', ${hashToken(randomBytes(32).toString("base64url"))}, ${admin.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
  const cozinheira = (await atorFicticio(db, "cozinheira")).usuarioId;
  const atendente = (await atorFicticio(db, "atendente")).usuarioId;
  const agora = (await sql<{ agora: Date }>`SELECT now() AS agora`.execute(db)).rows[0]!.agora;
  // Movimento por hora: pouco de manhã, pico no almoço, outro à noite.
  const porHora: Record<number, number> = { 9: 3, 10: 4, 11: 7, 12: 12, 13: 10, 14: 5, 15: 3, 16: 3, 17: 4, 18: 6, 19: 8, 20: 7, 21: 4 };
  for (let dias = DIAS_DE_EXEMPLO - 1; dias >= 0; dias--) {
    const sorte = numeros(dias === 0 ? 11 : dias === 7 ? 7 : 100 + dias);
    const { d: dia, dow, ja } = (
      await sql<{ d: Date; dow: number; ja: boolean }>`
        WITH x AS (SELECT date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') - make_interval(days => ${dias}) AS l)
        SELECT l AT TIME ZONE 'America/Sao_Paulo' AS d, extract(dow FROM l)::int AS dow,
          EXISTS (SELECT 1 FROM pedido WHERE unidade_id = ${unidadeId} AND nome = 'Cliente exemplo' AND (aberto_em AT TIME ZONE 'America/Sao_Paulo')::date = l::date) AS ja
        FROM x`.execute(db)
    ).rows[0]!;
    if (ja) continue;
    const peso = dias === 0 || dias === 7 ? 1 : PESO_DO_DIA[dow]!;
    for (const [h, cheio] of Object.entries(porHora)) {
      const quantos = Math.round(cheio * peso);
      for (let k = 0; k < quantos; k++) {
        const em = new Date(dia.getTime() + Number(h) * 3600_000 + Math.floor(sorte.next().value! * 3600_000));
        if (em.getTime() >= agora.getTime() - 60_000) continue;
        const itens = Array.from({ length: 1 + Math.floor(sorte.next().value! * 3) }, () => ({
          p: produtos[Math.floor(sorte.next().value! * produtos.length)]!,
          q: 1 + Math.floor(sorte.next().value! * 2),
        }));
        const preparoMin = 6 + Math.floor(sorte.next().value! * 14);
        // Os dos últimos 20 minutos ficam na cozinha (fila de agora); os outros já saíram prontos e entregues.
        const naCozinha = dias === 0 && agora.getTime() - em.getTime() < 20 * 60_000;
        // Canal: a maioria no balcão; um pouco de retirada e de delivery (para o Relatório de vendas por canal).
        const c = sorte.next().value!;
        const canal = c < 0.7 ? "balcao" : c < 0.85 ? "retirada" : "delivery";
        await venda(db, { unidadeId, autor: admin.usuarioId, em, itens, preparoMin, estacao, cozinheira, atendente, naCozinha, canal });
      }
    }
  }
}

async function venda(
  db: Banco,
  v: {
    unidadeId: number;
    autor: number;
    em: Date;
    itens: { p: { id: number; preco: number; tipo: number | null }; q: number }[];
    preparoMin: number;
    estacao: number;
    cozinheira: number;
    atendente: number;
    naCozinha: boolean;
    canal: "balcao" | "retirada" | "delivery";
  },
) {
  await db.transaction().execute(async (trx) => {
    const pedido = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em)
        VALUES (${v.unidadeId}, ${v.canal === "balcao" ? "balcao" : "retirada"}, 'Cliente exemplo', ${v.canal === "delivery" ? "delivery" : "loja"}, ${v.autor}, ${v.em}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const rodada = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${pedido}, 1, ${v.autor}, ${v.em}) RETURNING id`.execute(trx)).rows[0]!.id;
    const ticketItens: number[] = [];
    const tickets = new Map<number, number>();
    for (const i of v.itens) {
      const item = (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
          VALUES (${rodada}, ${i.p.id}, ${i.q}, ${v.autor}, ${v.em}, ${i.p.preco}, ${i.p.preco * i.q}, '{"exemplo":true}'::jsonb) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      if (i.p.tipo === null) continue;
      let t = tickets.get(i.p.tipo);
      if (!t) {
        t = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id, criado_em) VALUES (${rodada}, ${i.p.tipo}, ${v.em}) RETURNING id`.execute(trx)).rows[0]!.id;
        tickets.set(i.p.tipo, t);
      }
      ticketItens.push(
        (
          await sql<{ id: number }>`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao)
            SELECT ${t}, ${item}, ${i.p.id}, ${i.q}, nome FROM produto WHERE id = ${i.p.id} RETURNING id`.execute(trx)
        ).rows[0]!.id,
      );
    }
    await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${v.autor}, enviada_em = ${v.em} WHERE id = ${rodada}`.execute(trx);
    if (v.naCozinha) return;
    const pronto = new Date(v.em.getTime() + v.preparoMin * 60_000);
    for (const ti of ticketItens)
      await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id, em) VALUES (${ti}, 'pronto', ${v.cozinheira}, ${v.estacao}, ${pronto})`.execute(trx);
    // Entregue pelo atendente; NÃO fecha: sem pagamento, o pedido fica aberto (só o caixa marca Pago).
    await sql`INSERT INTO pedido_rodada_entregue (rodada_id, por, em) VALUES (${rodada}, ${v.atendente}, ${new Date(pronto.getTime() + 2 * 60_000)})`.execute(trx);
  });
}

/** Um fechamento com R$ 20,00 a menos (para conferir, com o envelope) e um caixa aberto. */
async function caixasDeExemplo(db: Banco, admin: Ator, unidadeId: number) {
  const ja = await sql`SELECT 1 FROM caixa_sessao WHERE unidade_id = ${unidadeId} LIMIT 1`.execute(db);
  if (ja.rows.length) return;
  const caixa = await atorFicticio(db, "caixa");
  // O "Caixa 1" nasce sozinho quando a loja abre a tela do caixa pela primeira vez.
  await situacaoDoCaixa(db, caixa);
  const terminal = async (nome: string) => {
    const existe = (await sql<{ id: number }>`SELECT id FROM caixa_terminal WHERE unidade_id = ${unidadeId} AND nome = ${nome}`.execute(db)).rows[0];
    return existe?.id ?? (await criarTerminal(db, admin, { nome })).id;
  };
  const chave = () => `exemplo-${randomBytes(6).toString("hex")}`;
  const abrir = async (t: number) => abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: chave() });
  await abrir(await terminal("Caixa 1"));
  await fecharCaixa(db, caixa, { contado: { "5000": 1, "2000": 1, "1000": 1 }, deixado: {}, envelope: `EX${Date.now().toString(36)}`.slice(-20), chave: chave() });
  await abrir(await terminal("Caixa 2"));
}

/** Queijo abaixo do mínimo de emergência (aparece no "Precisa de você" de quem compra). */
async function estoqueDeExemplo(db: Banco, admin: Ator) {
  const q = (await sql<{ id: number }>`SELECT id FROM ingrediente WHERE lower(nome) = 'queijo mussarela'`.execute(db)).rows[0];
  if (!q) return;
  const temItem = await sql`SELECT 1 FROM estoque_item WHERE ingrediente_id = ${q.id}`.execute(db);
  if (!temItem.rows.length) await registrarEntrada(db, admin, { itens: [{ ingredienteId: q.id, quantidade: "300", local: "em_uso" }] });
  await definirLinhas(db, admin, { ingredienteId: q.id, emergencia: "500", saudavel: "3500" });
}
