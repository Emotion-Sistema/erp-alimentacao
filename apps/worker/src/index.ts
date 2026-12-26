/**
 * Worker: processo separado das telas (decisão 0003). Usa fila durável dentro do
 * PostgreSQL (pg-boss), sem Redis.
 * Tarefa agendada (pg-boss `schedule`, que também mora no PostgreSQL): a reavaliação
 * da reposição na virada do dia (E10; decisão 0029), de hora em hora no fuso da loja,
 * com a primeira logo depois da meia-noite dela; e, a cada 5 minutos, o aviso urgente do
 * estoque que ninguém viu sobe para o superior (E10 parte 2, migração 0028); e, de hora em hora, os
 * avisos de validade por lote: "perto do vencimento" e "vencido sem perda" (ideia nº 15, migração 0029); e, de hora
 * em hora, os potes de sorvete da 60 Sabores (reavaliação e validade; E21 parte 2, migração 0061).
 * Entrega à produção (E11 parte 2, decisão 0031): a cada segundo, trata a outbox (oferece os tickets
 * novos às telas) e repete ou alerta os que nenhuma tela confirmou. Ao subir, entrega o que ficou
 * pendente enquanto ele estava fora (RC-01 critério 5).
 * Estimativa de tempo (E16, decisão 0037): a cada 5 s grava o prometido de cada rodada enviada, avisa a
 * piora, a parte pronta esperando a outra e a fila longa; a cada minuto confere se é hora de recalcular
 * os tempos medidos de cada produto (no máximo a cada 6 horas).
 * Vitrine do site (E25.2, migração 0052): a cada 15 s (e ao subir), num temporizador próprio, recalcula
 * o "acabou" pelo estoque, os alergênicos e os ingredientes que o site mostra. Fica fora do laço da
 * entrega: nunca atrasa ticket.
 * Financeiro (E21 parte 1, decisão 0044): a cada 10 s (e ao subir), num temporizador próprio, lança no financeiro os
 * fechamentos de caixa conferidos (evento `caixa.fechamento_conferido` da outbox), um lançamento só por fechamento. A
 * cada 5 minutos, avisa a gerência e o financeiro quando a conta de um funcionário passa do limite.
 * Pix integrado (E19, decisão 0043): a cada 30 s, num temporizador próprio, a conferência de segurança consulta
 * no provedor as cobranças aguardando (aviso perdido) e expira as vencidas. Sem provedor ligado, não roda.
 * Núcleo fiscal (E20 parte 1, decisão 0048): a cada 5 s, num temporizador próprio, cria as notas pedidas pelo Pago
 * (evento `fiscal.emissao_pedida` da outbox, uma vez só), envia as pendentes ao emissor, consulta as sem resposta e as em
 * contingência e pede os cancelamentos. Sem emissor ligado, só cria as notas (ficam pendentes).
 * Batimento (E22, decisão 0049, migração 0066): a cada 15 s, DENTRO do laço da entrega à produção, grava que o laço está
 * girando. A saúde (/api/saude) e o vigia do servidor avisam os sócios se a batida ficar velha (worker parado ou travado).
 * Loja online (E26 parte 2, decisão 0053): a cada hora (e ao subir), a limpeza curta dos códigos de entrada e das
 * contagens de tentativas (LGPD), mesmo sem movimento na loja.
 * Avisos no celular da loja online (E28 parte 3, decisão 0071): a cada 5 s, num temporizador próprio (fora do laço da
 * entrega: nunca atrasa ticket), lê a etapa dos pedidos com aparelho inscrito, cria um aviso por etapa e por inscrição
 * (chave única: reinício e duas voltas juntas não repetem), manda pelo Web Push (cifrado para o aparelho, assinado com a
 * chave do servidor) e limpa as inscrições que terminaram. Sem as chaves, só limpa. RC-01: só as tabelas dos avisos.
 * Na mesma volta, o aviso no celular da equipe (E29 parte 4, decisão 0073): a saída nova chega ao celular do motoboy que
 * ligou "Avisar neste celular", mesmo com a tela apagada (um por aviso e por aparelho; sai com a sessão).
 * Totem sem sinal (decisão 0066, PR T1b, migração 0121): a cada minuto (e ao subir), num temporizador próprio, a vigia do
 * sinal dos totens: sem batida há 3 minutos com a loja aberta, UM alerta por episódio aos gerentes e a quem gerencia os
 * totens; a batida de volta encerra o episódio com o aviso "voltou". Só pela função do banco (nenhuma tabela do totem).
 */
import { PgBoss } from "pg-boss";
import { criarBanco, urlDoBanco } from "@erp/banco";
import { acompanharEstimativas, calcularTemposMedidos, abrirRetiradas, avisarParados, avisarPotes, avisarValidades, entregarOutbox, reavaliarReposicao, repetirEAlertar, revisarRetiradas, subirAvisosNaoVistos, subirRetiradas, vigiarCaixa, enviarResumosDoDia, atualizarVitrine, lancarFechamentosConferidos, avisarContasDosFuncionarios, lembrarDoGoogleDasAgendadas } from "@erp/dominio";
import { conferirCobrancasPix, provedorPixDoAmbiente } from "@erp/dominio";
import { emissorFiscalDoAmbiente, rodarFiscal } from "@erp/dominio";
import { BATIDA_A_CADA_MS, baterCoracao, PROCESSO_WORKER } from "@erp/dominio";
import { diaDoResumoDevido } from "@erp/dominio";
import { conferirTreinoAoLigar } from "@erp/dominio";
import { vigiarSinalDosTotens } from "@erp/dominio";
import { anonimizarPedidosDaLoja, conferirPagamentosOnline, conferirPagamentosPedidos, limparDadosCurtosDaLoja, limparTetoDoOrcamento, marcarCodigosDaLojaVencidos, processarDevolucoesOnline, provedorCartaoDoAmbiente, rodarCadaTarefa, tarefasDoClubeNoWorker } from "@erp/dominio";
import { chavesDoWebPush } from "@erp/dominio";
import { rodarOfertasDoClube } from "@erp/dominio/clube-avisos-envio";
import { rodarAvisosDaLoja } from "@erp/dominio/loja-avisos-envio";
import { rodarAvisosDaEquipe } from "@erp/dominio/equipe-avisos-envio";
import { agendarTarefas } from "./agendadas";
import { criarTemporizadores, registradorDeErro } from "./temporizador";

const log = (nivel: string, mensagem: string, extra: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ quando: new Date().toISOString(), processo: "worker", nivel, mensagem, ...extra }));

// No servidor o esquema "fila" já vem criado pela implantação (dono: erp_worker; decisão
// 0014) e o worker não tem permissão de criar esquemas. No desenvolvimento ele cria.
// Ambiente de treino (E24, decisão 0050): com ERP_AMBIENTE=treino, só liga num banco de treino (nome e marca).
await conferirTreinoAoLigar("worker", () => criarBanco(urlDoBanco(), 1));

const boss = new PgBoss({ connectionString: urlDoBanco(), schema: "fila", createSchema: process.env.NODE_ENV !== "production" });
boss.on("error", (e) => log("erro", e.message));

await boss.start();
const db = criarBanco(urlDoBanco(), 2);
const unidade = await db.selectFrom("unidade").select("fuso_horario").orderBy("id").limit(1).executeTakeFirst();
const fuso = unidade?.fuso_horario ?? "America/Sao_Paulo";
await agendarTarefas(boss, fuso, [
  // Reposição: lote que vence sem movimento muda a situação do item (decisão 0029). Minuto 1 de toda hora, no fuso da loja:
  // 00:01 é logo depois da virada; as outras horas cobrem o worker que estava fora. Duas execuções juntas não repetem aviso
  // (a avaliação trava o item).
  {
    fila: "estoque-reposicao-virada",
    horario: "1 * * * *",
    aoSubir: true,
    recuperarPerdida: true,
    fazer: async () => {
      const r = await reavaliarReposicao(db);
      log("info", "reposição reavaliada (virada do dia)", r);
    },
  },
  // Urgente do estoque não visto em 15 minutos sobe para o superior (RC-18). Cada aviso sobe uma vez só (chave primária de
  // aviso_subida, sob uma trava).
  {
    fila: "estoque-avisos-subir",
    horario: "*/5 * * * *",
    fazer: async () => {
      const r = await subirAvisosNaoVistos(db);
      if (r.subiram > 0) log("info", "avisos urgentes subiram para o superior", r);
    },
  },
  // Tempos reais medidos (E16): de hora em hora tenta; o próprio cálculo só refaz a cada 6 horas.
  {
    fila: "estimativa-tempos-medidos",
    horario: "20 * * * *",
    fazer: async () => {
      const tm = await calcularTemposMedidos(db);
      if (tm.calculou) log("info", "tempos medidos recalculados", tm);
    },
  },
  // Caixa (E18 parte 3): caixa aberto há horas demais e conta entregue ou pedida e não paga. Cada fato alerta uma vez só
  // (chave primária de caixa_vigia_alerta).
  {
    fila: "caixa-vigia",
    horario: "*/5 * * * *",
    fazer: async () => {
      const r = await vigiarCaixa(db);
      if (r.caixas + r.contas + r.esperando > 0) log("info", "alertas do caixa", r);
    },
  },
  // Resumo do caixa do dia para gerente e dono (E18 parte 4): uma vez por dia e loja (chave primária de caixa_vigia_alerta).
  // Com o worker fora às 23h40, sai quando ele volta, com o dia certo (diaDoResumoDevido).
  {
    fila: "caixa-resumo-do-dia",
    horario: "40 23 * * *",
    recuperarPerdida: true,
    fazer: async () => {
      const n = await enviarResumosDoDia(db, diaDoResumoDevido());
      if (n > 0) log("info", "resumo do caixa enviado", { lojas: n });
    },
  },
  // Conta do funcionário acima do limite (E21, RC-13 §3a): cada aviso uma vez só por funcionário até a próxima quitação
  // (chave primária de funcionario_conta_aviso, sob uma trava).
  {
    fila: "financeiro-conta-funcionario",
    horario: "*/5 * * * *",
    fazer: async () => {
      const r = await avisarContasDosFuncionarios(db);
      if (r.avisados > 0) log("info", "contas de funcionário acima do limite avisadas", r);
    },
  },
  // Validade por lote (D1 e D7). Só avisa com a loja em turno (o aviso vale até o fim do turno); cada lote avisa uma vez por
  // área e tipo (chave primária de estoque_lote_aviso, sob uma trava).
  {
    fila: "estoque-avisos-validade",
    horario: "10 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await avisarValidades(db);
      if (r.perto + r.vencidos > 0) log("info", "avisos de validade enviados", r);
    },
  },
  // Potes de sorvete da 60 Sabores (E21 parte 2, decisão 0045). Reavalia os sabores (pote guardado que venceu sai da conta
  // das linhas) e, com a loja em turno, avisa os potes perto do vencimento ou vencidos; cada pote avisa uma vez só (chave
  // primária de sorvete_pote_aviso, sob uma trava).
  {
    fila: "sorvete-potes",
    horario: "15 * * * *",
    aoSubir: true,
    recuperarPerdida: true,
    fazer: async () => {
      const r = await avisarPotes(db);
      if (r.avisos > 0) log("info", "avisos dos potes de sorvete enviados", r);
    },
  },
], log);

// Entrega à produção: laço próprio de 1 s (o agendador do pg-boss vai de minuto em minuto e a meta do
// RC-01 é o ticket chegar em 3 s). Uma volta por vez; erro numa volta não para o laço.
let saindo = false;
/** As voltas que mandam para fora (avisos no celular, Pix, devoluções e notas) param entre um item e outro quando chega o pedido de encerrar. */
const parar = () => saindo;
let voltaEmAndamento: Promise<void> = Promise.resolve();
const ENTREGA_A_CADA_MS = 1000;
// O mesmo erro (ex.: banco fora) vai ao log no máximo uma vez por minuto.
let ultimoErro = { texto: "", em: 0 };
let volta = 0;
const iniciadoEm = new Date();
let ultimaBatida = 0;
let erroDaBatida = { texto: "", em: 0 };
const falhaDosParados = registradorDeErro(log, "falha ao avisar os pedidos parados");
const falhaAoRever = registradorDeErro(log, "falha ao rever os avisos de retirada");
const falhaAoAbrir = registradorDeErro(log, "falha ao abrir os avisos de retirada");
const falhaAoSubir = registradorDeErro(log, "falha ao subir os avisos de retirada");
async function voltaDaEntrega() {
  // Batimento: no próprio laço, para que um laço travado pare de bater. Erro aqui não atrapalha a entrega.
  if (Date.now() - ultimaBatida >= BATIDA_A_CADA_MS) {
    try {
      await baterCoracao(db, PROCESSO_WORKER, iniciadoEm, process.env.ERP_VERSAO);
      ultimaBatida = Date.now();
    } catch (erro) {
      const texto = erro instanceof Error ? erro.message : String(erro);
      if (texto !== erroDaBatida.texto || Date.now() - erroDaBatida.em > 60_000) {
        log("erro", "falha ao gravar o batimento", { erro: texto });
        erroDaBatida = { texto, em: Date.now() };
      }
    }
  }
  try {
    const e = await entregarOutbox(db);
    if (e.entregues + e.falhas > 0) log(e.falhas > 0 ? "erro" : "info", "outbox tratada", e);
    const r = await repetirEAlertar(db);
    if (r.repetidos + r.alertados > 0) log("info", "tickets sem confirmação da tela", r);
  } catch (erro) {
    const texto = erro instanceof Error ? erro.message : String(erro);
    if (texto !== ultimoErro.texto || Date.now() - ultimoErro.em > 60_000) {
      log("erro", "falha na entrega à produção", { erro: texto });
      ultimoErro = { texto, em: Date.now() };
    }
  }
  // Os avisos do salão, depois dos tickets e cada um com o seu tratamento de erro: o erro de um não pula os seguintes.
  const p = await avisarParados(db).catch(falhaDosParados);
  if (p && p.avisados > 0) log("info", "pedidos parados avisados ao supervisor", p);
  // Desfeito na produção sai da faixa; pronto vira aviso; sem Peguei em 60 s sobe para todos.
  const re = await revisarRetiradas(db).catch(falhaAoRever);
  const ab = await abrirRetiradas(db).catch(falhaAoAbrir);
  const su = await subirRetiradas(db).catch(falhaAoSubir);
  if ((re?.desfeitas ?? 0) + (ab?.abertas ?? 0) + (su?.subiram ?? 0) > 0) log("info", "avisos de retirada", { ...re, ...ab, ...su });
  // Estimativa (E16) fora do caminho da entrega: um erro aqui não atrasa ticket nem se confunde com ele.
  if (++volta % 5 === 0) {
    try {
      const es = await acompanharEstimativas(db);
      if (es.pioras + es.areasAtrasadas + es.filasLongas > 0) log("info", "avisos da estimativa", es);
    } catch (erro) {
      log("erro", "falha ao acompanhar a estimativa de tempo", { erro: erro instanceof Error ? erro.message : String(erro) });
    }
  }
  setTimeout(() => {
    if (!saindo) voltaEmAndamento = voltaDaEntrega();
  }, ENTREGA_A_CADA_MS);
}
voltaEmAndamento = voltaDaEntrega();

// As outras tarefas repetidas, cada uma no seu temporizador (temporizador.ts): nunca duas voltas juntas, erro não para o
// worker, e o encerramento espera a volta em andamento de todas.
const { repetir, encerrar: encerrarTemporizadores } = criarTemporizadores(log);

// Vitrine do site (E25.2): temporizador próprio, fora do laço da entrega à produção (RC-01). A cada 15 s
// e ao subir; se a volta anterior ainda não terminou, pula a vez (nunca duas ao mesmo tempo).
repetir({ aCadaMs: 15_000, aoSubir: true, aoFalhar: "falha ao atualizar a vitrine do site", fazer: () => atualizarVitrine(db) });

// Lembrete do Google (S4, E25.5, decisão 0054): Dados da casa agendados que entraram no ar ganham o lembrete na hora em
// que entram. A cada 60 s e ao subir; nunca duas voltas juntas; o mesmo lembrete não sai duas vezes (trava por publicação).
repetir({
  aCadaMs: 60_000,
  aoSubir: true,
  aoFalhar: "falha nos lembretes do Google do site",
  fazer: async () => {
    const n = await lembrarDoGoogleDasAgendadas(db);
    if (n > 0) log("info", "lembretes do Google das mudanças agendadas do site", { lembretes: n });
  },
});

// Financeiro (E21): temporizador próprio, fora do laço da entrega (RC-01). A cada 10 s e ao subir; se a volta anterior
// ainda não terminou, pula a vez. Dois workers juntos não duplicam (trava do evento e chave única do lançamento).
const FINANCEIRO_A_CADA_MS = 10_000;
let financeiroEmAndamento: Promise<void> | null = null;
let erroDoFinanceiro = { texto: "", em: 0 };
function voltaDoFinanceiro() {
  if (saindo || financeiroEmAndamento) return;
  financeiroEmAndamento = lancarFechamentosConferidos(db)
    .then((r) => {
      if (r.lancados + r.falhas > 0) log(r.falhas > 0 ? "erro" : "info", "fechamentos lançados no financeiro", r);
    })
    .catch((erro: unknown) => {
      const texto = erro instanceof Error ? erro.message : String(erro);
      if (texto !== erroDoFinanceiro.texto || Date.now() - erroDoFinanceiro.em > 60_000) {
        log("erro", "falha ao lançar os fechamentos no financeiro", { erro: texto });
        erroDoFinanceiro = { texto, em: Date.now() };
      }
    })
    .finally(() => (financeiroEmAndamento = null));
}
voltaDoFinanceiro();
const relogioDoFinanceiro = setInterval(voltaDoFinanceiro, FINANCEIRO_A_CADA_MS);

// Pix integrado (E19, decisão 0043): conferência de segurança a cada 30 s (no máximo 20 cobranças por volta,
// cada uma no máximo a cada 60 s). Temporizador próprio, nunca duas voltas juntas; erro não para o worker.
const pix = provedorPixDoAmbiente(db);
log("info", pix.provedor ? "Pix integrado ligado" : "Pix integrado desligado", { provedor: pix.provedor?.nome ?? null, motivo: pix.motivo });
// Cartão da loja online (E27 parte 2, decisão 0058): a conferência e a devolução usam o provedor do ambiente (nenhum em produção ainda).
const cartao = provedorCartaoDoAmbiente(db);
log("info", cartao.provedor ? "cartão online ligado" : "cartão online desligado", { provedor: cartao.provedor?.nome ?? null, motivo: cartao.motivo });
const PIX_A_CADA_MS = 30_000;
let pixEmAndamento: Promise<void> | null = null;
let erroDoPix = { texto: "", em: 0 };
function voltaDoPix() {
  if (saindo || pixEmAndamento || !pix.provedor) return;
  pixEmAndamento = conferirCobrancasPix(db, pix.provedor, { parar })
    .then((r) => {
      if (r.pagas + r.alertas + r.expiradas + r.falhas > 0) log(r.falhas > 0 ? "erro" : "info", "conferência do Pix", r);
    })
    .catch((erro: unknown) => {
      const texto = erro instanceof Error ? erro.message : String(erro);
      if (texto !== erroDoPix.texto || Date.now() - erroDoPix.em > 60_000) {
        log("erro", "falha na conferência do Pix", { erro: texto });
        erroDoPix = { texto, em: Date.now() };
      }
    })
    .finally(() => (pixEmAndamento = null));
}
const relogioDoPix = setInterval(voltaDoPix, PIX_A_CADA_MS);

// Pagamento online da loja (E27, decisão 0057): a cada 30 s, num temporizador próprio, a conferência dos pedidos online
// (aviso perdido: consulta o provedor; vencido: solta a reserva; "gerando" preso: encerra). Nunca duas voltas juntas.
const ONLINE_A_CADA_MS = 30_000;
let onlineEmAndamento: Promise<void> | null = null;
let erroDoOnline = { texto: "", em: 0 };
function voltaDoOnline() {
  if (saindo || onlineEmAndamento) return;
  onlineEmAndamento = conferirPagamentosOnline(db, pix.provedor, { cartao: cartao.provedor })
    .then((r) => {
      if (r.pagos + r.expirados + r.falhas > 0) log("info", "conferência dos pagamentos online", r);
    })
    .catch((erro: unknown) => {
      const texto = erro instanceof Error ? erro.message : String(erro);
      if (texto !== erroDoOnline.texto || Date.now() - erroDoOnline.em > 60_000) {
        log("erro", "falha na conferência dos pagamentos online", { erro: texto });
        erroDoOnline = { texto, em: Date.now() };
      }
    })
    .finally(() => (onlineEmAndamento = null));
}
const relogioDoOnline = setInterval(voltaDoOnline, ONLINE_A_CADA_MS);

// A conferência PEDIDA pela loja (Portão 3, M2): o cartão logo depois de cobrar e o "Simular pagamento" da homologação. A
// loja não confirma pagamento (o banco recusa o "pago" gravado por ela): ela pede, e o worker consulta o provedor e confirma
// pelo mesmo caminho da conferência de cima. A cada segundo (a loja espera a resposta para mostrar o pedido pago), num
// temporizador próprio; nunca duas voltas juntas.
const PEDIDAS_A_CADA_MS = 1_000;
let pedidasEmAndamento: Promise<void> | null = null;
let erroDasPedidas = { texto: "", em: 0 };
/** Os provedores sem ligar neste worker já avisados (um aviso por nome, não um a cada segundo; revisão do PR 468). */
const provedoresJaAvisados = new Set<string>();
function voltaDasPedidas() {
  if (saindo || pedidasEmAndamento) return;
  pedidasEmAndamento = conferirPagamentosPedidos(db, pix.provedor, { cartao: cartao.provedor })
    .then((r) => {
      for (const nome of r.provedoresSemLigar)
        if (!provedoresJaAvisados.has(nome)) {
          provedoresJaAvisados.add(nome);
          log("aviso", "conferência pedida de um provedor que este worker não tem: limpa sem consultar (a conferência normal não a confirma)", { provedor: nome });
        }
      if (r.pagas > 0) log("info", "conferências pedidas pela loja", { conferidas: r.conferidas, pagas: r.pagas });
    })
    .catch((erro: unknown) => {
      const texto = erro instanceof Error ? erro.message : String(erro);
      if (texto !== erroDasPedidas.texto || Date.now() - erroDasPedidas.em > 60_000) {
        log("erro", "falha nas conferências pedidas pela loja", { erro: texto });
        erroDasPedidas = { texto, em: Date.now() };
      }
    })
    .finally(() => (pedidasEmAndamento = null));
}
const relogioDasPedidas = setInterval(voltaDasPedidas, PEDIDAS_A_CADA_MS);

// Devolução automática dos pagamentos online (E27 parte 2, decisão 0058): a cada 30 s, num temporizador próprio, as
// devoluções na hora marcada são pedidas ao provedor (Pix e cartão), uma de cada vez. Nunca duas voltas juntas neste
// worker; dois workers juntos não devolvem duas vezes (a devolução fica "ocupada" e a chave de idempotência do provedor).
const DEVOLUCOES_A_CADA_MS = 30_000;
let devolucoesEmAndamento: Promise<void> | null = null;
let erroDasDevolucoes = { texto: "", em: 0 };
function voltaDasDevolucoes() {
  if (saindo || devolucoesEmAndamento) return;
  devolucoesEmAndamento = processarDevolucoesOnline(db, { pix: pix.provedor, cartao: cartao.provedor }, { parar })
    .then((r) => {
      if (r.devolvidas + r.emProcessamento + r.falhas + r.paradas > 0) log(r.paradas > 0 ? "erro" : "info", "devoluções dos pagamentos online", r);
    })
    .catch((erro: unknown) => {
      const texto = erro instanceof Error ? erro.message : String(erro);
      if (texto !== erroDasDevolucoes.texto || Date.now() - erroDasDevolucoes.em > 60_000) {
        log("erro", "falha nas devoluções dos pagamentos online", { erro: texto });
        erroDasDevolucoes = { texto, em: Date.now() };
      }
    })
    .finally(() => (devolucoesEmAndamento = null));
}
const relogioDasDevolucoes = setInterval(voltaDasDevolucoes, DEVOLUCOES_A_CADA_MS);

// Núcleo fiscal (E20 parte 1, decisão 0048): a cada 5 s, num temporizador próprio, fora do laço da entrega (RC-01); nunca
// duas voltas juntas neste worker. Dois workers juntos não duplicam nota (trava do documento e referência única).
const fiscal = emissorFiscalDoAmbiente(db);
log("info", fiscal.emissor ? "emissor fiscal ligado" : "emissor fiscal desligado", { emissor: fiscal.emissor?.nome ?? null, motivo: fiscal.motivo });
const FISCAL_A_CADA_MS = 5_000;
let fiscalEmAndamento: Promise<void> | null = null;
let erroDoFiscal = { texto: "", em: 0 };
function voltaDoFiscal() {
  if (saindo || fiscalEmAndamento) return;
  fiscalEmAndamento = rodarFiscal(db, fiscal.emissor, { parar })
    .then((r) => {
      const n = r.pedidos.criados + r.pedidos.falhas + r.envio.autorizadas + r.envio.rejeitadas + r.envio.semResposta + r.consulta.autorizadas + r.consulta.rejeitadas + r.cancelamento.canceladas + r.cancelamento.recusados;
      if (n > 0) log(r.pedidos.falhas > 0 ? "erro" : "info", "notas fiscais", r);
    })
    .catch((erro: unknown) => {
      const texto = erro instanceof Error ? erro.message : String(erro);
      if (texto !== erroDoFiscal.texto || Date.now() - erroDoFiscal.em > 60_000) {
        log("erro", "falha nas notas fiscais", { erro: texto });
        erroDoFiscal = { texto, em: Date.now() };
      }
    })
    .finally(() => (fiscalEmAndamento = null));
}
voltaDoFiscal();
const relogioDoFiscal = setInterval(voltaDoFiscal, FISCAL_A_CADA_MS);

// Loja online (E26 parte 2, decisão 0053, LGPD): limpeza curta a cada hora (e ao subir), mesmo sem movimento na loja:
// códigos de entrada com mais de um dia e contagens de tentativas com mais de 2 dias; e o contato dos pedidos que já podem
// ficar sem ele (conta apagada, ou sem conta e concluído há 90 dias). Erro não para o worker.
repetir({
  aCadaMs: 60 * 60 * 1000,
  aoSubir: true,
  aoFalhar: "falha na limpeza curta da loja online",
  todoErro: true,
  fazer: async () => {
    const r = await limparDadosCurtosDaLoja(db);
    if (r.codigos + r.tentativas > 0) log("info", "limpeza curta da loja online", r);
  },
});

// LGPD (decisão do responsável, 26/12/2026; migração 0137): de hora em hora (e ao subir), os pedidos online da conta apagada
// que concluíram e os sem conta (loja online e totem) concluídos há 90 dias ficam com o nome "Cliente", sem telefone e sem
// endereço. Volta própria (revisão do PR 493, B3): se a limpeza curta falhar, esta roda, e o contrário também. A função do
// banco pula o contato em uso por outra transação, mas o nome do pedido pode esperar quem segura a linha do pedido. Só o
// número no registro. Erro não para o worker.
repetir({
  aCadaMs: 60 * 60 * 1000,
  aoSubir: true,
  aoFalhar: "falha ao tirar o contato dos pedidos online (LGPD)",
  todoErro: true,
  fazer: async () => {
    const n = await anonimizarPedidosDaLoja(db);
    if (n > 0) log("info", "pedidos online sem o contato (LGPD)", { pedidos: n });
  },
});

// Formulário Para empresas (migração 0134; revisão do PR 469, M1): a cada 10 minutos (e ao subir), mesmo sem pedido novo,
// saem as contagens por endereço e os sais das horas que acabaram. Assim o apelido de um IP vive no máximo 2 horas. Erro
// não para o worker.
repetir({
  aCadaMs: 10 * 60 * 1000,
  aoSubir: true,
  aoFalhar: "falha na limpeza do teto do formulário Para empresas",
  todoErro: true,
  fazer: async () => {
    const n = await limparTetoDoOrcamento(db);
    if (n > 0) log("info", "limpeza do teto do formulário Para empresas", { linhas: n });
  },
});

// Código de uso único do funcionário na loja online (decisão 0061): a cada minuto (e ao subir), o código que venceu sem
// uso fica marcado "vencido" com a hora em que venceu, e a auditoria registra. A validade não depende disto (o banco nunca
// aceita código vencido). Erro não para o worker.
repetir({
  aCadaMs: 60 * 1000,
  aoSubir: true,
  aoFalhar: "falha ao marcar os códigos da loja vencidos",
  todoErro: true,
  fazer: async () => {
    const n = await marcarCodigosDaLojaVencidos(db);
    if (n > 0) log("info", "códigos da loja vencidos", { n });
  },
});

// Totem sem sinal (decisão 0066, PR T1b): a cada minuto (e ao subir), nunca duas voltas juntas neste worker; dois workers
// juntos não repetem alerta (trava e índice único do banco). Erro não para o worker.
repetir({
  aCadaMs: 60 * 1000,
  aoSubir: true,
  aoFalhar: "falha na vigia do sinal dos totens",
  fazer: async () => {
    const r = await vigiarSinalDosTotens(db);
    if (r.semSinal + r.voltaram + r.lembretes > 0) log("info", "sinal dos totens", r);
  },
});

// Avisos no celular da loja online (E28 parte 3, decisão 0071): a cada 5 s (e ao subir), nunca duas voltas juntas. O motivo
// de estar desligado vai ao log; a chave, nunca.
const webPush = chavesDoWebPush();
log("info", webPush.chaves ? "avisos no celular ligados" : "avisos no celular desligados", { motivo: webPush.motivo });
// O aviso no celular da equipe (E29 parte 4, decisão 0073: a saída nova do motoboy), com o MESMO par de chaves, vai na mesma
// volta mas INDEPENDENTE dos avisos da loja: a falha de um não atrasa nem cala o outro, cada um com o seu registro de erro
// (revisão do PR 415, B5).
async function avisosDaLoja() {
  const r = await rodarAvisosDaLoja(db, webPush.chaves, { parar });
  if (r.criados + r.enviados + r.falhas + r.recusados + r.chaveRecusada + r.chaveEmEspera + r.chaveSemProva + r.voltaram + r.desistiu + r.encerradas > 0)
    // A chave recusada (401/403) é erro de operação: o par do servidor não é o das inscrições (kit de recuperação?).
    // Sem a prova de que a chave funciona, nenhuma inscrição é encerrada e a operação recebe o alerta.
    log(r.desistiu + r.chaveRecusada + r.chaveEmEspera + r.chaveSemProva > 0 ? "erro" : "info", "avisos no celular", r);
  // Um pedido com erro não segura os outros (já saíram); o erro vai ao registro como os da volta inteira.
  if (r.comErro > 0) throw new Error(`${r.comErro} com erro (os outros seguiram). O primeiro, ${r.erro}`);
}
async function avisosDaEquipe() {
  const r = await rodarAvisosDaEquipe(db, webPush.chaves, { parar });
  if (r.criados + r.enviados + r.falhas + r.recusados + r.desistiu + r.vencidos + r.encerradas > 0) log(r.desistiu > 0 ? "erro" : "info", "avisos no celular da equipe", r);
}
const falhaDaLoja = registradorDeErro(log, "falha nos avisos no celular");
const falhaDaEquipe = registradorDeErro(log, "falha nos avisos no celular da equipe");
repetir({
  aCadaMs: 5_000,
  aoSubir: true,
  aoFalhar: "falha nos avisos no celular",
  // Cada um trata o próprio erro AQUI: a volta só acaba quando os DOIS acabam. Se o erro de um encerrasse a volta, a próxima
  // começaria com o outro ainda mandando.
  fazer: () => Promise.all([avisosDaEquipe().catch(falhaDaEquipe), avisosDaLoja().catch(falhaDaLoja)]),
});

// As ofertas do Clube (decisão 0072, parte 6b): as campanhas que um sócio enviou (com a chave geral ligada) e o aviso antes
// de vencer (travado até o jurídico). A cada 5 s (e ao subir), num temporizador próprio: uma campanha são até 100 envios, um
// por vez, e na mesma volta ela segurava o "pedido pronto" e a saída do motoboy. Nunca duas voltas juntas (o mesmo aviso não
// sai duas vezes). Só números no registro; nada do aparelho, do código ou do texto.
repetir({
  aCadaMs: 5_000,
  aoSubir: true,
  aoFalhar: "falha nas ofertas do Clube no celular",
  fazer: async () => {
    const o = await rodarOfertasDoClube(db, webPush.chaves, { parar });
    if (o.enviados + o.falhas + o.recusados + o.desistiu + o.canceladas + o.vencimento > 0) log(o.desistiu > 0 ? "erro" : "info", "ofertas do Clube no celular", o);
  },
});

// Pontos do Clube (decisão 0072, parte 3): de hora em hora (e ao subir), cada lote vencido ganha o movimento de vencimento
// (o banco confere e grava; a conta da pessoa também confere ao abrir). Erro não para o worker.
// Cada tarefa do Clube sozinha (revisão do PR 396, item 1): vencer os pontos, dar os presentes e vencer as entradas para
// conferir (o prazo de 30 dias que o aceite promete). A falha de uma fica no registro e não impede as outras.
repetir({ aCadaMs: 60 * 60 * 1000, aoSubir: true, aoFalhar: "falha nas tarefas do Clube", todoErro: true, fazer: () => rodarCadaTarefa(tarefasDoClubeNoWorker(db), log) });

log("info", "worker no ar", { fuso });

for (const sinal of ["SIGINT", "SIGTERM"] as const) {
  process.on(sinal, async () => {
    if (saindo) return;
    saindo = true;
    log("info", `encerrando (${sinal}); terminando o que está em andamento`);
    clearInterval(relogioDoFinanceiro);
    clearInterval(relogioDoPix);
    clearInterval(relogioDoOnline);
    clearInterval(relogioDasPedidas);
    clearInterval(relogioDasDevolucoes);
    clearInterval(relogioDoFiscal);
    await Promise.all([
      boss.stop({ graceful: true, timeout: 20000 }),
      encerrarTemporizadores(),
      voltaEmAndamento,
      financeiroEmAndamento,
      pixEmAndamento,
      onlineEmAndamento,
      pedidasEmAndamento,
      devolucoesEmAndamento,
      fiscalEmAndamento,
    ]);
    await db.destroy();
    process.exit(0);
  });
}
