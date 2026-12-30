/**
 * O Pix do totem pago e ainda sem confirmação (decisão 0066, "Para o T3a, da faxina", item 2; H270 a H274; migração 0167),
 * contra o PostgreSQL de verdade e com os papéis de verdade (o totem no `erp_totem`, o aviso do Pix na gestão `erp_app`, a
 * conferência e a vigia no `erp_worker`). A falha da confirmação é de verdade: outra transação segura a cobrança e a conexão do
 * worker desiste da trava em 300 ms. Cobre: o caminho normal (confirmado na hora: nenhum aviso; pelo aviso do provedor, nem o
 * fato); a confirmação que dá erro (pela conferência e pelo aviso) e a que fica PRESA numa trava longa (da cobrança ou do estoque),
 * sem erro nenhum: o fato fica, e depois de 2 minutos sai UM aviso, mesmo com duas vigias e a conferência ao mesmo tempo; a vigia
 * que espera uma confirmação em andamento que termina paga não avisa; a resposta do provedor sem os dados do pagamento; a gravação
 * do fato que falha não muda a confirmação; vencer ou cancelar não resolve o aviso; o aviso vai à unidade do totem, para atendente
 * e supervisor, com o nome do totem e a hora do pagamento, sem valor nem dado pessoal; some (resolvido pelo sistema) quando
 * confirma; cobrança não paga não avisa; o pedido online (não do totem) não entra; o fato não muda nem se apaga. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  avisarPagoSemConfirmacaoNoTotem,
  caixaDeAvisos,
  cadastrarTotem,
  conferirPagamentosOnline,
  encerrarSemPagamento,
  hashSenha,
  hashToken,
  marcarPagoVistoNoTotem,
  pagarNoTotem,
  parearTotem,
  PARA_O_PAGO_SEM_CONFIRMACAO,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  TIPO_DO_PAGO_SEM_CONFIRMACAO,
  tratarAvisoPix,
  tratarPagamentoOnlineNaTrx,
  tratarPagamentoPix,
  situacaoNoTotem,
  MINUTOS_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA,
  PRAZO_DO_PAGO_VISTO_MINUTOS,
  TOTEM_COM_PIX_ABERTO,
  cancelarNoTotem,
  TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA,
  type Ator,
  type ProvedorPix,
  type TotemNoServidor,
} from "../src/index";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let totemDb: Banco;
let gestao: Banco;
/** A conferência que esbarra na cobrança segura e falha (trava curta). */
let curto: Banco;
let pixDoCurto: ProvedorPixSimulado;
/** Os workers de sempre (a vigia e a conferência que confirma). */
const workers: Banco[] = [];
/** Duas vigias com nome na conexão (para o teste saber quando as duas estão esperando a trava). */
const vigias: Banco[] = [];
let gerente: Ator;
let cat: number;
let chapa: number;
let totem: TotemNoServidor;
let pixDoTotem: ProvedorPixSimulado;
let pixDoBanco: ProvedorPixSimulado;
const pixDoWorker: ProvedorPixSimulado[] = [];
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const TODAS = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } };

/** O worker com a trava curta: a confirmação que esbarra na cobrança segura desiste e falha, como num erro de verdade. */
function workerComTravaCurta(): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_worker -c plan_cache_mode=force_generic_plan -c lock_timeout=300");
  return criarBanco(u.href, 3);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  totemDb = await bancoDoTotem(db);
  gestao = await bancoDoPapel(db, "erp_app");
  for (let i = 0; i < 2; i++) workers.push(await bancoDoPapel(db, "erp_worker"));
  curto = workerComTravaCurta();
  for (let i = 0; i < 2; i++) {
    const u = new URL(urlDoBancoDeTeste());
    u.searchParams.set("options", "-c role=erp_worker -c plan_cache_mode=force_generic_plan -c application_name=pvisto_vigia");
    vigias.push(criarBanco(u.href, 1));
  }
  gerente = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria pago visto") })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa pago visto"), area: "cozinha" })).id;
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  pixDoBanco = new ProvedorPixSimulado(db);
  for (const w of workers) pixDoWorker.push(new ProvedorPixSimulado(w));
  pixDoCurto = new ProvedorPixSimulado(curto);
}, 120_000);

/** Cadastra e pareia um totem (o da cobrança seguinte). */
async function novoTotem() {
  await zerarJanelaDoTotem(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem da entrada") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: `10.91.0.${(n % 200) + 1}` });
  totem = { ...r.totem, tokenResumo: hashToken(r.token) };
}

afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  for (const w of [...workers, ...vigias]) await w.destroy();
  await curto?.destroy();
  await gestao?.destroy();
  await totemDb?.destroy();
  await db?.destroy();
});

/** O ingrediente do último prato (para segurar a trava do estoque). */
let carneDoPrato = 0;
/** Um prato com ficha e um ingrediente só dele. */
async function prato(): Promise<number> {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne pago visto"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  carneDoPrato = carne;
  const id = (await salvarProduto(db, gerente, { nome: nome("Burger pago visto"), categoriaId: cat, precoCentavos: 2590, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return id;
}

/** Um pedido do totem com o Pix aguardando (o "Pagar" de verdade, pelo papel do totem). */
async function cobrancaDoTotem(quem = "Zuleica Cliente Fictícia"): Promise<{ id: number; txid: string; pedidoId: number; carne: number }> {
  // Um totem novo para cada cobrança: o teste que falhou no meio não segura os limites do aparelho dos outros (2 Pix abertos).
  await novoTotem();
  const cob = await pagarNoTotem(totemDb, totem, { chave: `pvisto-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: await prato(), quantidade: 1 }], nome: quem, totalVistoCentavos: 2590 }, pixDoTotem);
  const x = (await sql<{ txid: string; pedido_id: number }>`SELECT lp.txid, o.pedido_id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(db)).rows[0]!;
  return { id: cob.cobrancaId, txid: x.txid, pedidoId: x.pedido_id, carne: carneDoPrato };
}

/**
 * Outra transação segura, por TEMPO LONGO, a cobrança (FOR UPDATE, como uma confirmação presa) ou a linha do estoque do prato (a
 * confirmação fica esperando a trava dos itens no envio). Nada desiste: sem `lock_timeout`, a confirmação só espera.
 */
async function segurarDeVerdade<T>(o: { cobranca?: number; ingrediente?: number }, fn: () => Promise<T>): Promise<T> {
  let soltar!: () => void;
  const solta = new Promise<void>((ok) => (soltar = ok));
  let pronto!: () => void;
  const presa = new Promise<void>((ok) => (pronto = ok));
  const t = db.transaction().execute(async (trx) => {
    if (o.cobranca) await sql`SELECT id FROM loja_pagamento WHERE id = ${o.cobranca} FOR UPDATE`.execute(trx);
    if (o.ingrediente) await sql`SELECT id FROM estoque_item WHERE ingrediente_id = ${o.ingrediente} FOR UPDATE`.execute(trx);
    pronto();
    await solta;
  });
  await presa;
  try {
    return await fn();
  } finally {
    soltar();
    await t;
  }
}

/** Espera o fato aparecer (a conferência presa já o gravou antes de travar). */
async function esperarFato(id: number) {
  for (let i = 0; i < 100 && !(await visto(id)); i++) await new Promise((ok) => setTimeout(ok, 50));
  expect(await visto(id)).toBeDefined();
}

/**
 * Outra transação segura a cobrança em modo de chave (como uma confirmação presa): a consulta ao provedor e o fato passam, e a
 * trava da confirmação (FOR UPDATE da cobrança) desiste em 300 ms no worker de trava curta.
 */
async function segurarCobranca<T>(id: number, fn: () => Promise<T>): Promise<T> {
  let soltar!: () => void;
  const solta = new Promise<void>((ok) => (soltar = ok));
  let pronto!: () => void;
  const presa = new Promise<void>((ok) => (pronto = ok));
  const t = db.transaction().execute(async (trx) => {
    await sql`SELECT id FROM loja_pagamento WHERE id = ${id} FOR KEY SHARE`.execute(trx);
    pronto();
    await solta;
  });
  await presa;
  try {
    return await fn();
  } finally {
    soltar();
    await t;
  }
}

const estado = async (id: number) => (await sql<{ estado: string }>`SELECT estado FROM loja_pagamento WHERE id = ${id}`.execute(db)).rows[0]!.estado;
const visto = async (id: number) => (await sql<{ origem: string; aviso_id: string | null }>`SELECT origem, aviso_id FROM totem_pago_visto WHERE loja_pagamento_id = ${id}`.execute(db)).rows[0];
const pagoEmDoFato = async (id: number) => (await sql<{ pago_em: Date | null }>`SELECT pago_em FROM totem_pago_visto WHERE loja_pagamento_id = ${id}`.execute(db)).rows[0]?.pago_em ?? null;
/** O fato fica "antigo" (como dono, sem os gatilhos, só no teste): passaram `min` minutos desde que o provedor disse pago. */
const passar = (id: number, min: number) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE totem_pago_visto SET visto_em = visto_em - make_interval(mins => ${min}) WHERE loja_pagamento_id = ${id}`.execute(trx);
  });
const avisosDe = async (id: number) =>
  (
    await sql<{ id: string; unidade_id: number; para_cargos: string[]; texto: string; prioridade: string; natureza: string; resolvido: Date | null }>`
      SELECT a.id::text AS id, a.unidade_id, a.para_cargos, a.texto, a.prioridade, a.natureza, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido
      FROM aviso a WHERE a.tipo = ${TIPO_DO_PAGO_SEM_CONFIRMACAO} AND a.dados->>'lojaPagamentoId' = ${String(id)} ORDER BY a.id`.execute(db)
  ).rows;
/** A conferência que confirma (worker de sempre). */
const conferir = (i = 0) => conferirPagamentosOnline(workers[i]!, pixDoWorker[i]!, TODAS);
/** A conferência que esbarra na cobrança segura e falha. */
const conferirCurto = () => conferirPagamentosOnline(curto, pixDoCurto, TODAS);

describe("Pix do totem pago e sem confirmação (H270 a H274)", () => {
  /** Um Pix do totem que o banco disse pago com dados inválidos (o fato fica) e continua aguardando. */
  async function pagoVisto() {
    const c = await cobrancaDoTotem();
    const doTotem = totem;
    await pixDoBanco.pagarNoBanco(c.txid);
    await conferirPagamentosOnline(workers[0]!, comResposta({ situacao: "paga" }), TODAS);
    expect((await visto(c.id))?.origem).toBe("conferencia");
    return { c, doTotem };
  }
  /** Um provedor que responde sempre o mesmo (ou não responde), com o resto do simulado. */
  function comResposta(r: unknown | Error): ProvedorPix {
    const p = Object.create(pixDoWorker[0]!) as ProvedorPix;
    p.consultarCobranca = async () => {
      if (r instanceof Error) throw r;
      return r as Awaited<ReturnType<ProvedorPix["consultarCobranca"]>>;
    };
    return p;
  }
  /** "Vencido": a margem uma hora no futuro. */
  const VENCIDO = { ...TODAS, conferencia: { ...TODAS.conferencia, margemDeExpiracaoSegundos: -3600 } };
  const efeitosDoPedido = async (pedidoId: number) =>
    (
      await sql<{ tickets: number; baixas: number; cancelado: number; reservas: number }>`SELECT
        (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM pedido_fim WHERE pedido_id = ${pedidoId} AND situacao = 'cancelado') AS cancelado,
        (SELECT count(*)::int FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ${pedidoId}
           AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)) AS reservas`.execute(db)
    ).rows[0]!;
  const motivo = async (id: number) => (await sql<{ estado: string; motivo: string | null }>`SELECT estado, motivo FROM loja_pagamento WHERE id = ${id}`.execute(db)).rows[0]!;

  it("R3 com prazo (revisão do PR 744): no prazo, o Pix do totem que o banco disse pago fica aguardando, mesmo vencido e sem resposta", async () => {
    const { c, doTotem } = await pagoVisto();
    await conferirPagamentosOnline(workers[0]!, comResposta(new Error("o banco não respondeu (teste)")), VENCIDO);
    await conferirPagamentosOnline(workers[0]!, comResposta({ situacao: "ativa" }), VENCIDO);
    expect(await estado(c.id)).toBe("aguardando");
    expect((await situacaoNoTotem(totemDb, doTotem, c.id)).estado).toBe("aguardando");
    expect((await efeitosDoPedido(c.pedidoId)).cancelado).toBe(0);
    // O banco volta com os dados certos, ainda no prazo: confirmado.
    await conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, TODAS);
    expect(await estado(c.id)).toBe("pago");
  });

  it("revisão do PR 744, B1: o banco volta 3 h depois com dados certos: já encerrado sem confirmação, vai para a devolução, sem ticket e sem baixa", async () => {
    const { c, doTotem } = await pagoVisto();
    await passar(c.id, PRAZO_DO_PAGO_VISTO_MINUTOS + 1);
    expect(await conferirPagamentosOnline(workers[0]!, comResposta(new Error("o banco não respondeu (teste)")), VENCIDO)).toMatchObject({ semConfirmacao: 1 });
    expect(await motivo(c.id)).toEqual({ estado: "falhou", motivo: "sem_confirmacao" });
    // O totem mostra "Não conseguimos confirmar o pagamento" (nunca "vencido": "nada foi cobrado", "Gerar novo Pix").
    expect(await situacaoNoTotem(totemDb, doTotem, c.id)).toEqual({ estado: "sem_confirmacao" });
    expect(await efeitosDoPedido(c.pedidoId)).toEqual({ tickets: 0, baixas: 0, cancelado: 1, reservas: 0 });
    // Horas depois, o banco responde com os dados certos (a janela das encerradas): devolução, nada na cozinha.
    // (Toda a fila das encerradas: as dos outros testes deste arquivo não tiram a vez desta.)
    await conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, { ...TODAS, conferencia: { ...TODAS.conferencia, encerradasIntervaloSegundos: -1, encerradasPorVolta: 10_000 } });
    expect(await estado(c.id)).toBe("estorno_pendente");
    expect(await efeitosDoPedido(c.pedidoId)).toEqual({ tickets: 0, baixas: 0, cancelado: 1, reservas: 0 });
    expect((await situacaoNoTotem(totemDb, doTotem, c.id)).estado).toBe("devolvido");
  });

  it("revisão do PR 744, B2: 'expirada' repetida depois do 'paga': aguarda no prazo; depois encerra sem confirmação e libera o totem", async () => {
    const { c, doTotem } = await pagoVisto();
    const expirada = comResposta({ situacao: "expirada" });
    await conferirPagamentosOnline(workers[0]!, expirada, VENCIDO);
    expect(await estado(c.id)).toBe("aguardando");
    // O Pix preso ocupa uma das vagas do totem (ABERTOS_POR_TOTEM): com mais um aberto, o seguinte é recusado.
    const produto = await prato();
    const outro = () => pagarNoTotem(totemDb, doTotem, { chave: `pvisto-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: produto, quantidade: 1 }], nome: "Outra Cliente Fictícia", totalVistoCentavos: 2590 }, pixDoTotem);
    await outro();
    await expect(outro()).rejects.toThrow(TOTEM_COM_PIX_ABERTO);
    await passar(c.id, PRAZO_DO_PAGO_VISTO_MINUTOS + 1);
    await conferirPagamentosOnline(workers[0]!, expirada, VENCIDO);
    expect(await motivo(c.id)).toEqual({ estado: "falhou", motivo: "sem_confirmacao" });
    expect(await situacaoNoTotem(totemDb, doTotem, c.id)).toEqual({ estado: "sem_confirmacao" });
    // A vaga voltou (o outro aberto também venceu nesta volta): dois "Pagar" seguidos passam de novo.
    await outro();
    expect((await outro()).cobrancaId).toBeGreaterThan(c.id);
  });

  /** O banco mudo para o papel do totem (o cancelar pergunta ao provedor antes; sem resposta, cancela). */
  function mudoNoTotem(): ProvedorPix {
    const p = Object.create(pixDoTotem) as ProvedorPix;
    p.consultarCobranca = async () => {
      throw new Error("o banco não respondeu (teste)");
    };
    return p;
  }

  it("restos do PR 744, L1: o 'Cancelar pedido' com o pago visto encerra sem confirmação ('Não conseguimos confirmar'); sem ele, cancelado", async () => {
    const { c, doTotem } = await pagoVisto();
    expect(await cancelarNoTotem(totemDb, doTotem, c.id, mudoNoTotem())).toEqual({ estado: "sem_confirmacao" });
    expect(await motivo(c.id)).toEqual({ estado: "falhou", motivo: "sem_confirmacao" });
    expect((await efeitosDoPedido(c.pedidoId)).cancelado).toBe(1);
    // Sem o pago visto: o cancelado de sempre ("nada foi cobrado").
    const d = await cobrancaDoTotem();
    expect(await cancelarNoTotem(totemDb, totem, d.id, mudoNoTotem())).toEqual({ estado: "cancelado" });
    expect(await motivo(d.id)).toEqual({ estado: "falhou", motivo: "cobranca_encerrada" });
  });

  it("restos do PR 744, L1: a função do pago visto responde só sim ou não, só da cobrança do próprio totem, e só o papel do totem a executa", async () => {
    const { c, doTotem } = await pagoVisto();
    const d = await cobrancaDoTotem();
    const pergunta = async (token: string, id: number) => (await sql<{ v: boolean }>`SELECT totem_cobranca_pago_visto(${token}, ${id}) AS v`.execute(totemDb)).rows[0]!.v;
    expect(await pergunta(doTotem.tokenResumo, c.id)).toBe(true);
    expect(await pergunta(totem.tokenResumo, d.id)).toBe(false);
    // A cobrança de OUTRO totem: não diz nada.
    expect(await pergunta(totem.tokenResumo, c.id)).toBe(false);
    expect(await pergunta(hashToken("inventado"), c.id)).toBe(false);
    const p = (
      await sql<Record<string, boolean>>`SELECT
        has_function_privilege('erp_totem', 'totem_cobranca_pago_visto(text, integer)', 'EXECUTE') AS totem,
        has_function_privilege('erp_app', 'totem_cobranca_pago_visto(text, integer)', 'EXECUTE') AS app,
        has_function_privilege('erp_worker', 'totem_cobranca_pago_visto(text, integer)', 'EXECUTE') AS worker,
        has_function_privilege('erp_loja', 'totem_cobranca_pago_visto(text, integer)', 'EXECUTE') AS loja,
        has_table_privilege('erp_totem', 'totem_pago_visto', 'SELECT') AS totem_le_a_tabela,
        (SELECT prosecdef AND proconfig = ARRAY['search_path=pg_catalog, public, pg_temp'] FROM pg_proc WHERE proname = 'totem_cobranca_pago_visto') AS estreita`.execute(db)
    ).rows[0]!;
    expect(p).toEqual({ totem: true, app: false, worker: false, loja: false, totem_le_a_tabela: false, estreita: true });
  });

  it("restos do PR 744, L3: o pago visto que confirma DEPOIS do prazo, na primeira consulta, vai para a devolução, sem cozinha e sem baixa", async () => {
    const { c } = await pagoVisto();
    await passar(c.id, PRAZO_DO_PAGO_VISTO_MINUTOS + 1);
    // A primeira consulta depois do prazo já acha "paga" com os dados certos (nenhuma volta encerrou antes).
    // (Outras cobranças deste arquivo podem ser confirmadas na mesma volta: a conta é só desta.)
    await conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, TODAS);
    expect(await motivo(c.id)).toEqual({ estado: "estorno_pendente", motivo: "cobrado_apos_conferencia" });
    expect(await efeitosDoPedido(c.pedidoId)).toEqual({ tickets: 0, baixas: 0, cancelado: 1, reservas: 0 });
  });

  it("restos do PR 744, L4: o Pix pago visto de um provedor trocado também tem o prazo: aguarda; depois encerra sem confirmação", async () => {
    const { c, doTotem } = await pagoVisto();
    // O worker com OUTRO provedor ligado; o do Pix do totem ("simulador") é conhecido.
    const outro = Object.create(pixDoWorker[0]!) as ProvedorPix;
    Object.defineProperty(outro, "nome", { value: "outro_banco" });
    const opcoes = { ...VENCIDO, provedoresPixConhecidos: [pixDoWorker[0]!.nome, "outro_banco"] };
    await conferirPagamentosOnline(workers[0]!, outro, opcoes);
    expect(await estado(c.id)).toBe("aguardando");
    await passar(c.id, PRAZO_DO_PAGO_VISTO_MINUTOS + 1);
    await conferirPagamentosOnline(workers[0]!, outro, opcoes);
    expect(await motivo(c.id)).toEqual({ estado: "falhou", motivo: "sem_confirmacao" });
    expect(await situacaoNoTotem(totemDb, doTotem, c.id)).toEqual({ estado: "sem_confirmacao" });
  });

  it("restos do PR 744: o encerramento pelo prazo resolve sozinho o aviso ao salão; o da gerência continua aberto", async () => {
    const { c } = await pagoVisto();
    await passar(c.id, 3);
    await avisarPagoSemConfirmacaoNoTotem(workers[0]!);
    await passar(c.id, PRAZO_DO_PAGO_VISTO_MINUTOS);
    await avisarPagoSemConfirmacaoNoTotem(workers[0]!);
    const doTipo = async (tipo: string) =>
      (await sql<{ resolvido: Date | null; texto: string }>`SELECT ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido, a.texto FROM aviso a WHERE a.tipo = ${tipo} AND a.dados->>'lojaPagamentoId' = ${String(c.id)}`.execute(db)).rows;
    expect((await doTipo(TIPO_DO_PAGO_SEM_CONFIRMACAO))[0]!.resolvido).toBeNull();
    const [g] = await doTipo(TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA);
    // O pedido ainda estava aguardando quando a gerência foi avisada (revisão do PR 753, L3): nada de "foi cancelado".
    expect(g!.texto).toMatch(/O pedido não vai mais para a cozinha; se o banco confirmar, o valor volta ao cliente\. Confira no banco: se foi pago, veja em Devoluções online se já voltou; se não, devolva pelo banco\.$/);
    expect(g!.texto).not.toMatch(/foi cancelado/);
    await conferirPagamentosOnline(workers[0]!, comResposta(new Error("o banco não respondeu (teste)")), VENCIDO);
    expect(await motivo(c.id)).toEqual({ estado: "falhou", motivo: "sem_confirmacao" });
    expect((await doTipo(TIPO_DO_PAGO_SEM_CONFIRMACAO))[0]!.resolvido).not.toBeNull();
    expect((await doTipo(TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA))[0]!.resolvido).toBeNull();
  });

  it("revisão do PR 753, L3: o pedido já cancelado quando a gerência é avisada: 'O pedido foi cancelado.'", async () => {
    const { c } = await pagoVisto();
    await passar(c.id, 3);
    await avisarPagoSemConfirmacaoNoTotem(workers[0]!);
    await passar(c.id, PRAZO_DO_PAGO_VISTO_MINUTOS);
    // A conferência encerra primeiro (sem confirmação: o pedido é cancelado); a vigia avisa a gerência depois.
    await conferirPagamentosOnline(workers[0]!, comResposta(new Error("o banco não respondeu (teste)")), VENCIDO);
    expect((await efeitosDoPedido(c.pedidoId)).cancelado).toBe(1);
    await avisarPagoSemConfirmacaoNoTotem(workers[0]!);
    const [g] = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = ${TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA} AND dados->>'lojaPagamentoId' = ${String(c.id)}`.execute(db)).rows;
    expect(g!.texto).toMatch(/O pedido foi cancelado\. Confira no banco: se foi pago, veja em Devoluções online se já voltou; se não, devolva pelo banco\.$/);
    expect(g!.texto).not.toMatch(/não vai mais para a cozinha/);
  });

  it("revisão do PR 753, L2: o cancelar do totem lê o pago visto dentro da transação: o fato gravado no meio do caminho também é visto", async () => {
    const c = await cobrancaDoTotem();
    const doTotem = totem;
    await pixDoBanco.pagarNoBanco(c.txid);
    // Outra transação segura a cobrança (modo de chave, como uma confirmação em andamento): o cancelar espera a trava para encerrar.
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const presa = new Promise<void>((ok) => (pronto = ok));
    const t = db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM loja_pagamento WHERE id = ${c.id} FOR NO KEY UPDATE`.execute(trx);
      pronto();
      await solta;
    });
    await presa;
    const cancelando = cancelarNoTotem(totemDb, doTotem, c.id, mudoNoTotem());
    const esperando = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database() AND query ILIKE '%FOR UPDATE OF lp%'`.execute(db)).rows[0]!.n;
    for (let i = 0; i < 300 && (await esperando()) < 1; i++) await new Promise((ok) => setTimeout(ok, 20));
    expect(await esperando()).toBe(1);
    // No meio do caminho, o banco diz "paga" (a conferência grava o fato; a trava de modo de chave deixa).
    await marcarPagoVistoNoTotem(workers[0]!, pixDoWorker[0]!.nome, c.txid, "conferencia");
    expect((await visto(c.id))?.origem).toBe("conferencia");
    soltar();
    await t;
    expect(await cancelando).toEqual({ estado: "sem_confirmacao" });
    expect(await motivo(c.id)).toEqual({ estado: "falhou", motivo: "sem_confirmacao" });
  });

  it("revisão do PR 753, L1: na janela (o fato chega depois da busca do provedor trocado), o Pix fica aguardando: nem vencido, nem sem confirmação", async () => {
    // A (primeiro na busca) e B, os dois de um provedor trocado ("simulador"; o ligado é outro), vencidos e sem o fato.
    const a = await cobrancaDoTotem();
    const b = await cobrancaDoTotem();
    const doB = totem;
    const outro = Object.create(pixDoWorker[0]!) as ProvedorPix;
    Object.defineProperty(outro, "nome", { value: "outro_banco" });
    const opcoes = { ...VENCIDO, provedoresPixConhecidos: [pixDoWorker[0]!.nome, "outro_banco"] };
    // A fica preso na trava (o encerramento dele espera) enquanto o banco diz "paga" para B: B já estava na busca, sem o fato.
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const presa = new Promise<void>((ok) => (pronto = ok));
    const t = db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM loja_pagamento WHERE id = ${a.id} FOR NO KEY UPDATE`.execute(trx);
      pronto();
      await solta;
    });
    await presa;
    const volta = conferirPagamentosOnline(workers[1]!, outro, opcoes);
    const esperando = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database() AND query ILIKE '%FOR UPDATE OF lp%'`.execute(db)).rows[0]!.n;
    for (let i = 0; i < 500 && (await esperando()) < 1; i++) await new Promise((ok) => setTimeout(ok, 20));
    expect(await esperando()).toBe(1);
    await marcarPagoVistoNoTotem(workers[0]!, pixDoWorker[0]!.nome, b.txid, "conferencia");
    soltar();
    await t;
    await volta;
    expect(await estado(a.id)).toBe("expirado");
    // B: o fato está no prazo: continua aguardando (H270), nada de "vencido" nem de "sem confirmação".
    expect(await motivo(b.id)).toEqual({ estado: "aguardando", motivo: null });
    expect((await situacaoNoTotem(totemDb, doB, b.id)).estado).toBe("aguardando");
  });

  it("revisão do PR 744: 'paga' com dados inválidos para sempre: aguarda no prazo; depois encerra sem confirmação", async () => {
    const { c } = await pagoVisto();
    const incompleto = comResposta({ situacao: "paga" });
    await conferirPagamentosOnline(workers[0]!, incompleto, { ...VENCIDO, errosAteDesistir: 2, conferencia: { ...VENCIDO.conferencia, contagemMinimaSegundos: -1 } });
    expect(await estado(c.id)).toBe("aguardando");
    await passar(c.id, PRAZO_DO_PAGO_VISTO_MINUTOS + 1);
    await conferirPagamentosOnline(workers[0]!, incompleto, VENCIDO);
    expect(await motivo(c.id)).toEqual({ estado: "falhou", motivo: "sem_confirmacao" });
    expect((await efeitosDoPedido(c.pedidoId)).tickets).toBe(0);
  });

  it("revisão do PR 719, N3: o Pix do totem que continua sem confirmar além do aviso ao salão avisa também a gerência, uma vez, sem dado do cliente", async () => {
    const c = await cobrancaDoTotem("Zuleica Cliente Fictícia");
    await pixDoBanco.pagarNoBanco(c.txid);
    const incompleto = Object.create(pixDoWorker[0]!) as ProvedorPix;
    incompleto.consultarCobranca = async () => ({ situacao: "paga" }) as Awaited<ReturnType<ProvedorPix["consultarCobranca"]>>;
    await conferirPagamentosOnline(workers[0]!, incompleto, TODAS);
    const daGerencia = async () =>
      (
        await sql<{ texto: string; para_cargos: string[]; dados: Record<string, unknown>; resolvido: Date | null }>`
          SELECT a.texto, a.para_cargos, a.dados, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM aviso a
          WHERE a.tipo = ${TIPO_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA} AND a.dados->>'lojaPagamentoId' = ${String(c.id)}`.execute(db)
      ).rows;
    // Aos 3 minutos: só o salão.
    await passar(c.id, 3);
    // (As cobranças dos outros testes deste arquivo também podem ser avisadas nesta volta: a conta é só desta.)
    await avisarPagoSemConfirmacaoNoTotem(workers[0]!);
    expect(await avisosDe(c.id)).toHaveLength(1);
    expect(await daGerencia()).toEqual([]);
    // Passou da meia hora sem confirmar: a gerência também, uma vez só (mesmo com as duas vigias ao mesmo tempo).
    await passar(c.id, MINUTOS_DO_PAGO_SEM_CONFIRMACAO_PARA_A_GERENCIA);
    // A corrida certa: o fato fica preso por outra transação até as DUAS vigias o terem escolhido e estarem esperando a trava.
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const presa = new Promise<void>((ok) => (pronto = ok));
    const t = db.transaction().execute(async (trx) => {
      await sql`SELECT 1 FROM totem_pago_visto WHERE loja_pagamento_id = ${c.id} FOR UPDATE`.execute(trx);
      pronto();
      await solta;
    });
    await presa;
    const duas = Promise.all([avisarPagoSemConfirmacaoNoTotem(workers[0]!), avisarPagoSemConfirmacaoNoTotem(workers[1]!)]);
    const esperando = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database() AND query ILIKE '%totem_pago_visto%FOR UPDATE%'`.execute(db)).rows[0]!.n;
    for (let i = 0; i < 300 && (await esperando()) < 2; i++) await new Promise((ok) => setTimeout(ok, 20));
    expect(await esperando()).toBe(2);
    soltar();
    await t;
    await duas;
    await avisarPagoSemConfirmacaoNoTotem(workers[0]!);
    const [a, ...outros] = await daGerencia();
    expect(outros).toEqual([]);
    expect(a!.para_cargos).toEqual(expect.arrayContaining(["gerente_geral"]));
    expect(a!.texto).toMatch(/^Pix do totem sem confirmação: no .+, o banco avisou às \d{2}:\d{2} que o Pix de R\$ 25,90 foi pago \(pedido do totem \d+\)/);
    expect(a!.texto).not.toContain("Zuleica");
    expect(a!.dados).toMatchObject({ lojaPagamentoId: c.id, pedidoId: c.pedidoId, valorCentavos: 2590 });
    expect(a!.resolvido).toBeNull();
    // O banco confirma (depois do prazo: vai para a devolução, L3): o aviso da gerência fica resolvido pelo sistema, como o do salão.
    await conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, TODAS);
    expect(await estado(c.id)).toBe("estorno_pendente");
    expect((await daGerencia())[0]!.resolvido).not.toBeNull();
  });

  it("revisão do PR 719, B1: a conferência que dá erro até o limite NÃO desiste do Pix do totem: continua aguardando (sem 'Gerar novo Pix' nem o alerta de pedido não feito)", async () => {
    const c = await cobrancaDoTotem();
    const doTotem = totem;
    await pixDoBanco.pagarNoBanco(c.txid);
    // O banco diz "paga" sem os dados do pagamento, em toda volta (o erro do provedor que conta).
    const incompleto = Object.create(pixDoWorker[0]!) as ProvedorPix;
    incompleto.consultarCobranca = async () => ({ situacao: "paga" }) as Awaited<ReturnType<ProvedorPix["consultarCobranca"]>>;
    // Muito além do limite, e também "vencido" (a margem uma hora no futuro).
    for (let i = 0; i < 6; i++) {
      // (Os Pix online que outros arquivos deixaram abertos no banco de teste também recebem esta resposta: a conta é só deste.)
      await conferirPagamentosOnline(workers[0]!, incompleto, { ...TODAS, errosAteDesistir: 2, conferencia: { ...TODAS.conferencia, margemDeExpiracaoSegundos: -3600, contagemMinimaSegundos: -1 } });
    }
    // Contou os erros seguidos, mas não desistiu.
    expect((await sql<{ seguidos: number; desistiu: boolean }>`SELECT seguidos, desistiu_em IS NOT NULL AS desistiu FROM loja_pagamento_erro WHERE loja_pagamento_id = ${c.id}`.execute(db)).rows[0]).toEqual({ seguidos: 6, desistiu: false });
    expect(await estado(c.id)).toBe("aguardando");
    // O totem continua na tela do Pix (o "Gerar novo Pix" e o "Nada foi cobrado" só aparecem com "vencido").
    expect((await situacaoNoTotem(totemDb, doTotem, c.id)).estado).toBe("aguardando");
    // Nenhum alerta de "pedido não feito"; o pedido não foi cancelado e a reserva continua.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.pagamento_sem_conferir' AND (dados ->> 'lojaPagamentoId')::int = ${c.id}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_fim WHERE pedido_id = ${c.pedidoId}`.execute(db)).rows[0]!.n).toBe(0);
    // O aviso ao salão (H270) continua sendo o que vale: "não cobre de novo".
    expect((await visto(c.id))?.origem).toBe("conferencia");
    // O banco volta a responder com os dados certos: confirmado pelo caminho de verdade.
    await conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, TODAS);
    expect(await estado(c.id)).toBe("pago");
  });


  it("o caminho normal: a conferência grava o fato e confirma na hora (nenhum aviso); pelo aviso do provedor, nem o fato", async () => {
    const c = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(c.txid);
    await conferir();
    expect(await estado(c.id)).toBe("pago");
    expect((await visto(c.id))?.origem).toBe("conferencia");
    await passar(c.id, 10);
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(0);
    expect(await avisosDe(c.id)).toEqual([]);
    // Pelo aviso autenticado do provedor, que confirma na hora: nada é gravado a mais.
    const d = await cobrancaDoTotem();
    const { aviso } = await pixDoBanco.pagar(d.txid);
    expect((await tratarAvisoPix(gestao, pixDoBanco, aviso)).resultados).toEqual(["pago"]);
    expect(await estado(d.id)).toBe("pago");
    expect(await visto(d.id)).toBeUndefined();
  });

  it("a confirmação PRESA numa trava longa do estoque (sem erro): o fato já está lá, e depois de 2 minutos sai UM aviso; some quando confirma", { timeout: 60_000 }, async () => {
    const c = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(c.txid);
    let conferencia: Promise<unknown> | null = null;
    await segurarDeVerdade({ ingrediente: c.carne }, async () => {
      conferencia = conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, TODAS);
      await esperarFato(c.id);
      expect(await estado(c.id)).toBe("aguardando");
      await passar(c.id, 3);
      // A vigia (outra conexão, ciclo próprio): espera a confirmação um pouco, ela continua presa, e o aviso sai.
      const r = await avisarPagoSemConfirmacaoNoTotem(workers[1]!);
      expect(r).toEqual({ avisos: 1, falhas: 0, gerencia: 0 });
      const a = await avisosDe(c.id);
      expect(a).toHaveLength(1);
      expect(a[0]!.resolvido).toBeNull();
      // A hora do PAGAMENTO, como o banco informou (H272).
      expect(await pagoEmDoFato(c.id)).not.toBeNull();
      expect(a[0]!.texto).toMatch(/o Pix foi pago às \d{2}:\d{2}/);
    });
    await conferencia;
    expect(await estado(c.id)).toBe("pago");
    expect((await avisosDe(c.id))[0]!.resolvido).not.toBeNull();
  });

  it("a confirmação PRESA porque outra transação segura a cobrança: a conferência não espera para consultar, o fato fica, e o aviso sai", { timeout: 60_000 }, async () => {
    const c = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(c.txid);
    let conferencia: Promise<unknown> | null = null;
    await segurarDeVerdade({ cobranca: c.id }, async () => {
      conferencia = conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, TODAS);
      await esperarFato(c.id);
      await passar(c.id, 3);
      expect((await avisarPagoSemConfirmacaoNoTotem(workers[1]!)).avisos).toBe(1);
    });
    await conferencia;
    expect(await estado(c.id)).toBe("pago");
    expect((await avisosDe(c.id))[0]!.resolvido).not.toBeNull();
  });

  it("com a cobrança travada, a marca da conferência é pulada, e a hora da resposta é a da PERGUNTA (antes da consulta lenta)", { timeout: 60_000 }, async () => {
    const c = await cobrancaDoTotem();
    const antes = (await sql<{ conferida_em: Date | null }>`SELECT conferida_em FROM loja_pagamento WHERE id = ${c.id}`.execute(db)).rows[0]!.conferida_em;
    // O provedor demora 1,5 s para responder sobre esta cobrança (não paga: "ativa"); as outras, na hora.
    const base = pixDoWorker[0]!;
    const lento = Object.create(base) as ProvedorPix;
    lento.consultarCobranca = async (txid: string) => {
      if (txid === c.txid) await new Promise((ok) => setTimeout(ok, 1_500));
      return base.consultarCobranca(txid);
    };
    let inicio = 0;
    let conferencia: Promise<unknown> | null = null;
    await segurarDeVerdade({ cobranca: c.id }, async () => {
      inicio = Date.now();
      conferencia = conferirPagamentosOnline(workers[0]!, lento, { ...TODAS, esperaDoProvedorMs: 10_000 });
      await new Promise((ok) => setTimeout(ok, 2_500));
    });
    await conferencia;
    const x = (await sql<{ conferida_em: Date | null; respondida_em: Date | null }>`SELECT conferida_em, respondida_em FROM loja_pagamento WHERE id = ${c.id}`.execute(db)).rows[0]!;
    // A marca foi pulada (a cobrança estava travada); a hora da resposta é a de ANTES da consulta, não a de depois dela.
    expect(x.conferida_em?.getTime() ?? null).toBe(antes?.getTime() ?? null);
    expect(x.respondida_em).not.toBeNull();
    expect(x.respondida_em!.getTime()).toBeGreaterThanOrEqual(inicio - 1_000);
    expect(x.respondida_em!.getTime()).toBeLessThan(inicio + 1_000);
    expect(await estado(c.id)).toBe("aguardando");
  });

  it("a vigia espera a confirmação em andamento que termina paga: nenhum aviso", { timeout: 60_000 }, async () => {
    const c = await cobrancaDoTotem();
    const pago = await pixDoBanco.pagarNoBanco(c.txid);
    await sql`INSERT INTO totem_pago_visto (loja_pagamento_id, origem) VALUES (${c.id}, 'conferencia')`.execute(db);
    await passar(c.id, 3);
    let vigia: Promise<{ avisos: number; falhas: number }> | null = null;
    await db.transaction().execute(async (trx) => {
      // A confirmação de verdade, no meio (a cobrança travada); a vigia começa e espera; a confirmação termina em 500 ms.
      expect((await tratarPagamentoOnlineNaTrx(trx, c.id, pago)).desfecho).toBe("pago");
      vigia = avisarPagoSemConfirmacaoNoTotem(workers[1]!);
      await new Promise((ok) => setTimeout(ok, 500));
    });
    expect(await vigia!).toEqual({ avisos: 0, falhas: 0, gerencia: 0 });
    expect(await estado(c.id)).toBe("pago");
    expect(await avisosDe(c.id)).toEqual([]);
  });

  it("o provedor diz pago sem os dados do pagamento (conferência), ou com dados inválidos (aviso): o fato fica, sem a hora do pagamento", async () => {
    const c = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(c.txid);
    const incompleto = Object.create(pixDoWorker[0]!) as ProvedorPix;
    incompleto.consultarCobranca = async () => ({ situacao: "paga" }) as Awaited<ReturnType<ProvedorPix["consultarCobranca"]>>;
    const r = await conferirPagamentosOnline(workers[0]!, incompleto, TODAS);
    expect(r.falhas).toBeGreaterThanOrEqual(1);
    expect(await estado(c.id)).toBe("aguardando");
    expect((await visto(c.id))?.origem).toBe("conferencia");
    expect(await pagoEmDoFato(c.id)).toBeNull();
    await passar(c.id, 3);
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(1);
    expect((await avisosDe(c.id))[0]!.texto).toMatch(/o banco avisou às \d{2}:\d{2} que o Pix foi pago/);
    await conferir();
    expect(await estado(c.id)).toBe("pago");
    // Pelo caminho do aviso, com o pagamento inválido (mas com o txid): o erro é o mesmo, e o fato fica.
    const d = await cobrancaDoTotem();
    await expect(tratarPagamentoPix(gestao, pixDoBanco.nome, { txid: d.txid, idPagamento: "com espaço", valorCentavos: 2590, pagoEm: new Date() }, "aviso")).rejects.toThrow(
      "Pagamento Pix com dados inválidos.",
    );
    expect((await visto(d.id))?.origem).toBe("aviso");
    await pixDoBanco.pagarNoBanco(d.txid);
    await conferir();
    expect(await estado(d.id)).toBe("pago");
  });

  it("a gravação do fato que falha não muda nada da confirmação: o resultado e o erro continuam os mesmos", { timeout: 60_000 }, async () => {
    await sql`REVOKE INSERT ON totem_pago_visto FROM erp_app, erp_worker`.execute(db);
    try {
      // A conferência: o fato não grava (vai para o log) e a confirmação segue, paga.
      const c = await cobrancaDoTotem();
      await pixDoBanco.pagarNoBanco(c.txid);
      await conferir();
      expect(await estado(c.id)).toBe("pago");
      expect(await visto(c.id)).toBeUndefined();
      // O aviso do provedor com a confirmação que falha: o mesmo erro (a trava), com o fato sem gravar.
      const d = await cobrancaDoTotem();
      const { aviso } = await pixDoBanco.pagar(d.txid);
      const u = new URL(urlDoBancoDeTeste());
      u.searchParams.set("options", "-c role=erp_app -c plan_cache_mode=force_generic_plan -c lock_timeout=300");
      const gestaoCurta = criarBanco(u.href, 2);
      try {
        await segurarCobranca(d.id, async () => {
          await expect(tratarAvisoPix(gestaoCurta, pixDoBanco, aviso)).rejects.toThrow(/lock timeout|canceling statement due to lock timeout/);
        });
      } finally {
        await gestaoCurta.destroy();
      }
      expect(await visto(d.id)).toBeUndefined();
      expect(await estado(d.id)).toBe("aguardando");
      expect((await tratarAvisoPix(gestao, pixDoBanco, aviso)).resultados).toEqual(["pago"]);
    } finally {
      await sql`GRANT INSERT (loja_pagamento_id, pago_em, origem) ON totem_pago_visto TO erp_app, erp_worker`.execute(db);
    }
  });

  it("vencer ou cancelar NÃO resolve o aviso (o dinheiro pode estar pago e sem confirmação); a vigia avisa mesmo assim", { timeout: 60_000 }, async () => {
    const c = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(c.txid);
    await segurarCobranca(c.id, () => conferirCurto());
    await passar(c.id, 3);
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(1);
    expect(await encerrarSemPagamento(db, c.id, "expirado")).toBe(true);
    expect(await estado(c.id)).toBe("expirado");
    expect((await avisosDe(c.id))[0]!.resolvido).toBeNull();
    // Outra cobrança: o fato e o cancelamento antes da vigia. O aviso sai assim mesmo.
    const d = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(d.txid);
    await segurarCobranca(d.id, () => conferirCurto());
    expect(await encerrarSemPagamento(db, d.id, "falhou", "cobranca_encerrada")).toBe(true);
    await passar(d.id, 3);
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(1);
    expect((await avisosDe(d.id))[0]!.resolvido).toBeNull();
    // A conferência das encerradas acha o pagamento depois: vai para devolver, e aí o aviso fica resolvido.
    await conferirPagamentosOnline(workers[0]!, pixDoWorker[0]!, { conferencia: { ...TODAS.conferencia, encerradasIntervaloSegundos: -1, encerradasPorVolta: 10_000 } });
    for (const x of [c, d]) {
      expect(["estorno_pendente", "estornado"]).toContain(await estado(x.id));
      expect((await avisosDe(x.id))[0]!.resolvido).not.toBeNull();
    }
  });

  it("a confirmação falhou: depois de 2 minutos, UM aviso, mesmo com duas vigias e a conferência ao mesmo tempo; some ao confirmar", { timeout: 60_000 }, async () => {
    const c = await cobrancaDoTotem("Zuleica Cliente Fictícia");
    await pixDoBanco.pagarNoBanco(c.txid);
    await segurarCobranca(c.id, async () => {
      const r = await conferirCurto();
      expect(r.falhas).toBeGreaterThanOrEqual(1);
    });
    // O provedor disse pago; a confirmação não terminou: o fato ficou, a cobrança continua aberta, nada foi para a cozinha.
    expect(await estado(c.id)).toBe("aguardando");
    expect(await visto(c.id)).toEqual({ origem: "conferencia", aviso_id: null });
    expect((await sql`SELECT 1 FROM pedido_rodada WHERE pedido_id = ${c.pedidoId} AND estado = 'enviada'`.execute(db)).rows).toEqual([]);
    // Antes dos 2 minutos: nada.
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(0);
    await passar(c.id, 3);
    // Duas vigias e uma conferência (que ainda falha) ao mesmo tempo: um aviso só. Para as duas vigias passarem juntas da
    // escolha das candidatas, a gravação de avisos fica parada (trava da tabela) até as duas estarem esperando: uma na gravação do
    // aviso, a outra na trava da linha do fato. Solta: a primeira grava e marca; a segunda confere de novo e não repete.
    const r = await segurarCobranca(c.id, async () => {
      let soltar!: () => void;
      const solta = new Promise<void>((ok) => (soltar = ok));
      let parada!: () => void;
      const estaParada = new Promise<void>((ok) => (parada = ok));
      const trava = db.transaction().execute(async (trx) => {
        await sql`LOCK TABLE aviso IN SHARE MODE`.execute(trx);
        parada();
        await solta;
      });
      await estaParada;
      try {
        const juntas = Promise.all([avisarPagoSemConfirmacaoNoTotem(vigias[0]!), avisarPagoSemConfirmacaoNoTotem(vigias[1]!), conferirCurto()]);
        for (let i = 0; i < 100; i++) {
          const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'pvisto_vigia' AND wait_event_type = 'Lock'`.execute(db)).rows[0]!.n;
          if (esperando === 2) break;
          await new Promise((ok) => setTimeout(ok, 50));
        }
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'pvisto_vigia' AND wait_event_type = 'Lock'`.execute(db)).rows[0]!.n).toBe(2);
        soltar();
        await trava;
        return await juntas;
      } finally {
        soltar();
        await trava;
      }
    });
    expect(r[0].avisos + r[1].avisos).toBe(1);
    const a = await avisosDe(c.id);
    expect(a).toHaveLength(1);
    expect((await visto(c.id))!.aviso_id).toBe(a[0]!.id);
    // A unidade do totem; atendente e supervisor; urgente; o nome do totem e a hora; sem valor nem dado pessoal.
    expect(a[0]).toMatchObject({ unidade_id: totem.unidadeId, prioridade: "urgente", natureza: "alerta", resolvido: null });
    expect(a[0]!.para_cargos.sort()).toEqual([...PARA_O_PAGO_SEM_CONFIRMACAO].sort());
    expect(a[0]!.texto).toContain(totem.nome);
    expect(a[0]!.texto).toMatch(/às \d{2}:\d{2}/);
    for (const proibido of ["R$", "25,90", "2590", "Zuleica", "Fictícia"]) expect(a[0]!.texto).not.toContain(proibido);
    expect(a[0]!.texto).not.toMatch(new RegExp(`(pedido|n[ºo]) ${c.pedidoId}\\b`));
    // Outra volta da vigia: não repete.
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(0);
    // A cobrança solta, a conferência confirma: o aviso fica resolvido pelo sistema, e o pedido vai para a cozinha.
    await conferir();
    expect(await estado(c.id)).toBe("pago");
    const depois = await avisosDe(c.id);
    expect(depois).toHaveLength(1);
    expect(depois[0]!.resolvido).not.toBeNull();
    expect((await sql`SELECT 1 FROM pedido_rodada WHERE pedido_id = ${c.pedidoId} AND estado = 'enviada'`.execute(db)).rows).toHaveLength(1);
  });

  it("pelo aviso autenticado do provedor (a gestão): o fato fica com a origem 'aviso' quando a confirmação falha", async () => {
    const c = await cobrancaDoTotem();
    const { aviso } = await pixDoBanco.pagar(c.txid);
    const gestaoCurta = (() => {
      const u = new URL(urlDoBancoDeTeste());
      u.searchParams.set("options", "-c role=erp_app -c plan_cache_mode=force_generic_plan -c lock_timeout=300");
      return criarBanco(u.href, 2);
    })();
    try {
      await segurarCobranca(c.id, async () => {
        await expect(tratarAvisoPix(gestaoCurta, pixDoBanco, aviso)).rejects.toThrow(/lock|trava/i);
      });
    } finally {
      await gestaoCurta.destroy();
    }
    expect(await estado(c.id)).toBe("aguardando");
    expect(await visto(c.id)).toEqual({ origem: "aviso", aviso_id: null });
    await passar(c.id, 3);
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(1);
    // O aviso de novo, agora sem nada segurando: confirma, e o aviso fica resolvido.
    await tratarAvisoPix(gestao, pixDoBanco, aviso);
    expect(await estado(c.id)).toBe("pago");
    expect((await avisosDe(c.id))[0]!.resolvido).not.toBeNull();
  });

  it("cobrança não paga não avisa; o fato não nasce para o pedido online nem para cobrança já encerrada", async () => {
    const c = await cobrancaDoTotem();
    await conferir();
    expect(await estado(c.id)).toBe("aguardando");
    expect(await visto(c.id)).toBeUndefined();
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(0);
    expect(await avisosDe(c.id)).toEqual([]);
    // Txid desconhecido, ou de outro provedor: nada.
    await marcarPagoVistoNoTotem(workers[0]!, "outro_provedor", c.txid, "conferencia");
    await marcarPagoVistoNoTotem(workers[0]!, pixDoWorker[0]!.nome, "TXIDQUENAOEXISTE", "conferencia");
    expect(await visto(c.id)).toBeUndefined();
    // Uma cobrança online (não do totem): o banco recusa o fato.
    const online = (
      await sql<{ id: number }>`SELECT lp.id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.ponto_de_venda = 'online' ORDER BY lp.id DESC LIMIT 1`.execute(db)
    ).rows[0];
    if (online) await expect(sql`INSERT INTO totem_pago_visto (loja_pagamento_id, origem) VALUES (${online.id}, 'aviso')`.execute(db)).rejects.toThrow(/só de cobrança Pix do totem/);
  });

  it("o aviso chega à caixa do atendente e do supervisor da unidade do totem; nem ao de outra unidade, nem ao caixa; some ao confirmar", { timeout: 60_000 }, async () => {
    const empresa = (await sql<{ empresa_id: number }>`SELECT empresa_id FROM unidade WHERE id = ${gerente.unidadeId}`.execute(db)).rows[0]!.empresa_id;
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${empresa}, ${nome("Filial do pago visto")}) RETURNING id`.execute(db)).rows[0]!.id;
    const login = `atendente.filial.${s}`;
    const u = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES (${nome("Atendente da filial")}, ${login}, ${await hashSenha(SENHA_DE_TESTE)}) RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${u}, 'atendente', ${outra})`.execute(db);
    const daFilial = await atorDoCargo(db, "atendente", login);
    const atendente = await atorDoCargo(db, "atendente");
    const supervisor = await atorDoCargo(db, "supervisor");
    const caixa = await atorDoCargo(db, "caixa");
    const c = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(c.txid);
    await segurarCobranca(c.id, () => conferirCurto());
    await passar(c.id, 3);
    expect((await avisarPagoSemConfirmacaoNoTotem(workers[0]!)).avisos).toBe(1);
    const a = (await avisosDe(c.id))[0]!;
    const naCaixa = async (quem: Ator) => (await caixaDeAvisos(gestao, quem)).find((x) => x.id === a.id);
    for (const quem of [atendente, supervisor]) expect(await naCaixa(quem), quem.cargoAtivo ?? "").toMatchObject({ tipo: TIPO_DO_PAGO_SEM_CONFIRMACAO, resolvidoEm: null });
    expect(await naCaixa(daFilial)).toBeUndefined();
    expect(await naCaixa(caixa)).toBeUndefined();
    await conferir();
    expect(await estado(c.id)).toBe("pago");
    expect((await naCaixa(atendente))!.resolvidoEm).not.toBeNull();
  });

  it("o fato não muda nem se apaga; o aviso é marcado uma vez; os papéis só têm o que usam", async () => {
    const c = await cobrancaDoTotem();
    await pixDoBanco.pagarNoBanco(c.txid);
    await segurarCobranca(c.id, () => conferirCurto());
    await expect(sql`UPDATE totem_pago_visto SET visto_em = now() - interval '1 hour' WHERE loja_pagamento_id = ${c.id}`.execute(db)).rejects.toThrow(/não muda/);
    await expect(sql`DELETE FROM totem_pago_visto WHERE loja_pagamento_id = ${c.id}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`TRUNCATE totem_pago_visto`.execute(db)).rejects.toThrow();
    // A hora é do banco: o que vier no INSERT é ignorado (o ON CONFLICT não muda o que já está).
    await marcarPagoVistoNoTotem(workers[0]!, pixDoWorker[0]!.nome, c.txid, "aviso");
    expect((await visto(c.id))!.origem).toBe("conferencia");
    for (const [papel, priv, ok] of [
      ["erp_app", "UPDATE", false],
      ["erp_app", "DELETE", false],
      ["erp_worker", "DELETE", false],
      ["erp_loja", "SELECT", false],
      ["erp_totem", "SELECT", false],
    ] as const)
      expect((await sql<{ ok: boolean }>`SELECT has_table_privilege(${papel}, 'totem_pago_visto', ${priv}) AS ok`.execute(db)).rows[0]!.ok, `${papel} ${priv}`).toBe(ok);
    expect((await sql<{ ok: boolean }>`SELECT has_column_privilege('erp_worker', 'totem_pago_visto', 'aviso_id', 'UPDATE') AS ok`.execute(db)).rows[0]!.ok).toBe(true);
    expect((await sql<{ ok: boolean }>`SELECT has_column_privilege('erp_worker', 'totem_pago_visto', 'visto_em', 'UPDATE') AS ok`.execute(db)).rows[0]!.ok).toBe(false);
    // O worker lê só o número e o nome do totem (nunca o token).
    expect((await sql<{ ok: boolean }>`SELECT has_column_privilege('erp_worker', 'totem', 'nome', 'SELECT') AS ok`.execute(db)).rows[0]!.ok).toBe(true);
    expect((await sql<{ ok: boolean }>`SELECT has_column_privilege('erp_worker', 'totem', 'token_resumo', 'SELECT') AS ok`.execute(db)).rows[0]!.ok).toBe(false);
    await conferir();
    expect(await estado(c.id)).toBe("pago");
  });
});
