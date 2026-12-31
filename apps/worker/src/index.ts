/**
 * Worker: processo separado das telas (decisão 0003). Usa fila durável dentro do PostgreSQL (pg-boss), sem Redis. Três jeitos
 * de rodar, nesta ordem no arquivo (o porquê de cada tarefa está junto dela):
 * 1. As tarefas agendadas (agendadas.ts): com hora marcada no fuso da loja, como a reposição na virada e o resumo do caixa.
 * 2. O laço da entrega à produção (E11 parte 2, decisão 0031; RC-01): a cada segundo, oferece os tickets novos às telas e
 *    repete ou alerta os que nenhuma confirmou; ao subir, entrega o que ficou pendente. Nada lento entra nele. É dele também o
 *    batimento (E22, decisão 0049): /api/saude e o vigia do servidor avisam os sócios se a batida ficar velha.
 * 3. Os temporizadores (temporizador.ts): as outras tarefas repetidas, cada uma no seu, para nunca atrasar ticket.
 */
import { PgBoss } from "pg-boss";
import { criarBanco, urlDoBanco } from "@erp/banco";
import {
  abrirRetiradas,
  acompanharEstimativas,
  anonimizarPedidosDaLoja,
  vencerResumosDoTelefone,
  atualizarVitrine,
  avisarChamadosCalados,
  reforcarChamados,
  avisarContasDosFuncionarios,
  lancarComprasRecebidas,
  fecharFaturasDoCartao,
  lancarPrestacoesDosMotoboys,
  lancarPagamentosSemCaixa,
  lancarValoresAReceber,
  gerarContasDasDespesasFixas,
  avisarVencimentosDasContasAPagar,
  avisarParados,
  avisarPotes,
  avisarValidades,
  baterCoracao,
  BATIDA_A_CADA_MS,
  calcularTemposMedidos,
  chavesDoWebPush,
  conferirCobrancasPix,
  conferirCartoesDoTotem,
  conferirPagamentosOnline,
  avisarPagoSemConfirmacaoNoTotem,
  conferirPagamentosPedidos,
  conferirTreinoAoLigar,
  diaDoResumoDevido,
  emissorFiscalDoAmbiente,
  entregarOutbox,
  enviarResumosDoDia,
  lancarFechamentosConferidos,
  lembrarDoGoogleDasAgendadas,
  limparDadosCurtosDaLoja,
  limparTetoDoOrcamento,
  marcarCodigosDaLojaVencidos,
  processarDevolucoesOnline,
  PROCESSO_WORKER,
  provedorCartaoDoAmbiente,
  provedorCartaoPresencialDoAmbiente,
  provedorPixDoAmbiente,
  reavaliarReposicao,
  registrarSemVenda,
  repetirEAlertar,
  revisarRetiradas,
  rodarCadaTarefa,
  rodarFiscal,
  subirAvisosNaoVistos,
  subirRetiradas,
  tarefasDoClubeNoWorker,
  vigiarCaixa,
  vigiarSinalDosTotens,
} from "@erp/dominio";
import { rodarOfertasDoClube } from "@erp/dominio/clube-avisos-envio";
import { rodarAvisosDaLoja } from "@erp/dominio/loja-avisos-envio";
import { rodarAvisosDaEquipe } from "@erp/dominio/equipe-avisos-envio";
import { rodarAvisosDaSenha } from "@erp/dominio/acompanhe-avisos-envio";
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
  // Venda perdida (E33 PR 4, decisão 0081): de 5 em 5 minutos, o que está sem venda em cada canal (esgotado ou "acabou", no
  // horário de venda); grava só o começo e o fim de cada período. Duas rondas juntas não abrem o mesmo período (trava da unidade).
  {
    fila: "paineis-sem-venda",
    horario: "*/5 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await registrarSemVenda(db);
      if (r.abertos + r.fechados + r.semRonda > 0) log("info", "venda perdida: produtos sem venda atualizados", r);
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
  // Vencimento das contas a pagar (E30 PR 5b, H23, decisão 0079): a atrasada, a que vence hoje e a que vence amanhã avisam
  // os sócios, o administrador, o financeiro e o programador, uma vez por conta por dia (chave primária de
  // fin_conta_pagar_aviso, sob uma trava). De hora em hora: a conta lançada à tarde que vence amanhã também avisa no mesmo dia.
  // E o resumo do dia, um por loja (migração 0230): quantas atrasadas, quantas vencem hoje e o total que falta.
  {
    fila: "financeiro-contas-a-pagar-vencimento",
    horario: "20 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await avisarVencimentosDasContasAPagar(db);
      if (r.atrasadas + r.venceHoje + r.venceAmanha + r.resumos > 0) log("info", "avisos de vencimento das contas a pagar enviados", r);
    },
  },
  // A compra recebida vira conta a pagar (E30 PR 6, critério 1 do RC-15, H11): a entrada de mercadoria com fornecedor e custo
  // gera a conta dela uma vez só (a entrada é a chave, sob uma trava); a entrada desfeita cancela a conta sem pagamento e o custo
  // corrigido dá a versão nova (ou avisa o financeiro). De 5 em 5 minutos e ao subir.
  {
    fila: "financeiro-compras-recebidas",
    horario: "*/5 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await lancarComprasRecebidas(db);
      // A compra com valor há mais de 24 horas sem virar conta é alerta no registro, não linha comum (3ª rodada do PR 768, L1).
      if (r.atrasadas > 0) log("aviso", "compra com valor há mais de 24 horas sem virar conta a pagar: o financeiro foi avisado (ela continua na fila)", r);
      else if (r.criadas + r.canceladas + r.versoes + r.avisos + r.falhas + r.passageiras + r.semValor + r.pagasDesfeitas > 0) log("info", "compras recebidas lançadas no financeiro", r);
    },
  },
  // A fatura do cartão de crédito da empresa (E30 PR 6b, D25 e R9): no dia do fechamento (no dia da loja), a fatura vira UMA conta
  // a pagar com o total (a trava do cartão e o fechamento gravado uma vez só; dois workers dão uma conta). De hora em hora e ao
  // subir.
  {
    fila: "financeiro-faturas-do-cartao",
    horario: "20 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await fecharFaturasDoCartao(db);
      if (r.fechadas + r.falhas + r.passageiras > 0) log("info", "faturas do cartão fechadas", r);
    },
  },
  // Despesas fixas, "repetir todo mês" (E30 PR 7, H13 com a resposta R5): a conta de cada mês de cada modelo com o "repetir"
  // ligado, no dia 1 ou 10 dias antes do vencimento (o que vier primeiro), uma vez só (o modelo e o mês são a chave, sob uma
  // trava); a do modelo aprovado já nasce aprovada (H3). De hora em hora e ao subir.
  {
    fila: "financeiro-despesas-fixas",
    horario: "40 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await gerarContasDasDespesasFixas(db);
      if (r.criadas + r.falhas + r.passageiras > 0) log("info", "contas das despesas fixas geradas", r);
    },
  },
  // A prestação do motoboy vira conta a pagar (E30 PR 8, H35 da 0073): a prestação fechada com valor gera a conta dela uma vez
  // só (a prestação é a chave, sob uma trava); a diferença registrada depois dá a versão nova (ou avisa). De 5 em 5 minutos.
  {
    fila: "financeiro-motoboys",
    horario: "*/5 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await lancarPrestacoesDosMotoboys(db);
      if (r.atrasadas > 0) log("aviso", "prestação do motoboy com valor há mais de 24 horas sem virar conta a pagar: o financeiro foi avisado (ela continua na fila)", r);
      else if (r.criadas + r.versoes + r.canceladas + r.avisos + r.falhas + r.passageiras > 0) log("info", "prestações dos motoboys lançadas no financeiro", r);
    },
  },
  // Os pagamentos sem caixa no financeiro (E30 PR 10, a T6a; H17): o que a loja online e o totem receberam pelo provedor entra no
  // Faturamento por dia da loja e canal, depois que o dia termina, uma vez só (a chave é o próprio pagamento ou devolução, sob a
  // trava do dia); o que aparece depois entra só pela diferença (compensação). De 5 em 5 minutos e ao subir.
  {
    fila: "financeiro-sem-caixa",
    horario: "*/5 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await lancarPagamentosSemCaixa(db);
      if (r.atrasados > 0) log("aviso", "dia do online ou do totem há mais de 24 horas sem entrar no Faturamento: o financeiro foi avisado (o sistema continua tentando)", r);
      else if (r.lancados + r.compensacoes + r.falhas + r.passageiras > 0) log("info", "pagamentos sem caixa lançados no financeiro", r);
    },
  },
  // Os valores a receber do cartão (E30 PR 11, H16 com a resposta R4): cada venda no cartão (débito, crédito e vales, no caixa e
  // sem caixa) que entrou no financeiro vira um valor a receber uma vez só (a chave é o próprio fato, sob a trava do lançamento),
  // com o previsto pela taxa cadastrada (sem cadastro: "taxa não cadastrada"); quando o cadastro muda, o previsto é calculado
  // de novo. De 5 em 5 minutos e ao subir.
  {
    fila: "financeiro-valores-a-receber",
    horario: "*/5 * * * *",
    aoSubir: true,
    fazer: async () => {
      const r = await lancarValoresAReceber(db);
      if (r.atrasados > 0) log("aviso", "venda no cartão há mais de 24 horas sem virar valor a receber: o financeiro foi avisado (o sistema continua tentando)", r);
      else if (r.criados + r.recalculados + r.falhas + r.passageiras > 0) log("info", "valores a receber do cartão calculados", r);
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
/**
 * As voltas que mandam para fora (avisos no celular, Pix, pagamento online, devoluções e notas) param entre um item e outro
 * quando chega o pedido de encerrar.
 */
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

// As outras tarefas repetidas, cada uma no seu temporizador (temporizador.ts): fora do laço da entrega, nunca duas voltas
// juntas, erro não para o worker, e o encerramento espera a volta em andamento de todas.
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
repetir({
  aCadaMs: 10_000,
  aoSubir: true,
  aoFalhar: "falha ao lançar os fechamentos no financeiro",
  fazer: async () => {
    const r = await lancarFechamentosConferidos(db);
    if (r.lancados + r.falhas > 0) log(r.falhas > 0 ? "erro" : "info", "fechamentos lançados no financeiro", r);
  },
});

// Pix integrado (E19, decisão 0043): conferência de segurança a cada 30 s (no máximo 20 cobranças por volta,
// cada uma no máximo a cada 60 s). Temporizador próprio, nunca duas voltas juntas; erro não para o worker.
const pix = provedorPixDoAmbiente(db);
log("info", pix.provedor ? "Pix integrado ligado" : "Pix integrado desligado", { provedor: pix.provedor?.nome ?? null, motivo: pix.motivo });
// Cartão da loja online (E27 parte 2, decisão 0058): a conferência e a devolução usam o provedor do ambiente (nenhum em produção ainda).
const cartao = provedorCartaoDoAmbiente(db);
log("info", cartao.provedor ? "cartão online ligado" : "cartão online desligado", { provedor: cartao.provedor?.nome ?? null, motivo: cartao.motivo });
// O cartão presencial do totem (Totem T5-2a, decisão 0066): a maquininha ao lado do totem. Só o simulador hoje (nunca em produção).
const cartaoPresencial = provedorCartaoPresencialDoAmbiente(db);
log("info", cartaoPresencial.provedor ? "cartão presencial do totem ligado" : "cartão presencial do totem desligado", {
  provedor: cartaoPresencial.provedor?.nome ?? null,
  motivo: cartaoPresencial.motivo,
});
const provedorPix = pix.provedor;
if (provedorPix)
  repetir({
    aCadaMs: 30_000,
    aoSubir: false,
    aoFalhar: "falha na conferência do Pix",
    fazer: async () => {
      const r = await conferirCobrancasPix(db, provedorPix, { parar });
      if (r.pagas + r.alertas + r.expiradas + r.falhas > 0) log(r.falhas > 0 ? "erro" : "info", "conferência do Pix", r);
    },
  });

// Pagamento online da loja (E27, decisão 0057): a cada 30 s, num temporizador próprio, a conferência dos pedidos online
// (aviso perdido: consulta o provedor; vencido: solta a reserva; "gerando" preso: encerra). Nunca duas voltas juntas.
repetir({
  aCadaMs: 30_000,
  aoSubir: false,
  aoFalhar: "falha na conferência dos pagamentos online",
  fazer: async () => {
    const r = await conferirPagamentosOnline(db, pix.provedor, { cartao: cartao.provedor, parar });
    if (r.pagos + r.expirados + r.falhas + r.desistidos + r.deOutroProvedor > 0) log("info", "conferência dos pagamentos online", r);
  },
});

// O Pix do totem que o banco disse pago e o sistema ainda não confirmou (decisão 0066, H270 a H274): a equipe é avisada, uma vez
// por cobrança. Num temporizador PRÓPRIO, a cada 30 s: a conferência acima pode ficar presa numa confirmação travada, e é
// justamente aí que o aviso precisa sair. Só aviso: nada é liberado nem confirmado por aqui.
repetir({
  aCadaMs: 30_000,
  aoSubir: false,
  aoFalhar: "falha no aviso do Pix do totem pago sem confirmação",
  fazer: async () => {
    const p = await avisarPagoSemConfirmacaoNoTotem(db);
    if (p.avisos + p.falhas + p.gerencia > 0) log(p.falhas > 0 ? "erro" : "aviso", "Pix do totem pago e sem confirmação: equipe avisada", p);
  },
});

// O cartão presencial do totem (Totem T5-2a): a cada 5 s, num temporizador próprio, a conferência das cobranças na maquininha
// (o aviso perdido, a que venceu, a que a maquininha não respondeu: o pedido não é feito e a gerência é avisada). Nunca duas
// voltas juntas.
const provedorCartaoPresencial = cartaoPresencial.provedor;
if (provedorCartaoPresencial)
  repetir({
    aCadaMs: 5_000,
    aoSubir: false,
    aoFalhar: "falha na conferência do cartão do totem",
    fazer: async () => {
      const r = await conferirCartoesDoTotem(db, provedorCartaoPresencial, { parar });
      if (r.pagos + r.encerrados + r.incertos + r.falhas > 0) log(r.falhas > 0 ? "erro" : "info", "conferência do cartão do totem", r);
    },
  });

// A conferência PEDIDA pela loja (Portão 3, M2): o cartão logo depois de cobrar e o "Simular pagamento" da homologação. A
// loja não confirma pagamento (o banco recusa o "pago" gravado por ela): ela pede, e o worker consulta o provedor e confirma
// pelo mesmo caminho da conferência de cima. A cada segundo (a loja espera a resposta para mostrar o pedido pago), num
// temporizador próprio; nunca duas voltas juntas.
/** Os provedores sem ligar neste worker já avisados (um aviso por nome, não um a cada segundo; revisão do PR 468). */
const provedoresJaAvisados = new Set<string>();
repetir({
  aCadaMs: 1_000,
  aoSubir: false,
  aoFalhar: "falha nas conferências pedidas pela loja",
  fazer: async () => {
    const r = await conferirPagamentosPedidos(db, pix.provedor, { cartao: cartao.provedor, parar });
    for (const nome of r.provedoresSemLigar)
      if (!provedoresJaAvisados.has(nome)) {
        provedoresJaAvisados.add(nome);
        log("aviso", "conferência pedida de um provedor que este worker não tem: limpa sem consultar (a conferência normal não a confirma)", { provedor: nome });
      }
    if (r.pagas > 0) log("info", "conferências pedidas pela loja", { conferidas: r.conferidas, pagas: r.pagas });
  },
});

// Devolução automática dos pagamentos online (E27 parte 2, decisão 0058): a cada 30 s, num temporizador próprio, as
// devoluções na hora marcada são pedidas ao provedor (Pix e cartão), uma de cada vez. Nunca duas voltas juntas neste
// worker; dois workers juntos não devolvem duas vezes (a devolução fica "ocupada" e a chave de idempotência do provedor).
repetir({
  aCadaMs: 30_000,
  aoSubir: false,
  aoFalhar: "falha nas devoluções dos pagamentos online",
  fazer: async () => {
    const r = await processarDevolucoesOnline(db, { pix: pix.provedor, cartao: cartao.provedor, cartaoPresencial: cartaoPresencial.provedor }, { parar });
    if (r.devolvidas + r.emProcessamento + r.falhas + r.paradas > 0) log(r.paradas > 0 ? "erro" : "info", "devoluções dos pagamentos online", r);
  },
});

// Núcleo fiscal (E20 parte 1, decisão 0048): a cada 5 s, num temporizador próprio, fora do laço da entrega (RC-01); nunca
// duas voltas juntas neste worker. Dois workers juntos não duplicam nota (trava do documento e referência única).
const fiscal = emissorFiscalDoAmbiente(db);
log("info", fiscal.emissor ? "emissor fiscal ligado" : "emissor fiscal desligado", { emissor: fiscal.emissor?.nome ?? null, motivo: fiscal.motivo });
repetir({
  aCadaMs: 5_000,
  aoSubir: true,
  aoFalhar: "falha nas notas fiscais",
  fazer: async () => {
    const r = await rodarFiscal(db, fiscal.emissor, { parar });
    const n = r.pedidos.criados + r.pedidos.falhas + r.envio.autorizadas + r.envio.rejeitadas + r.envio.semResposta + r.consulta.autorizadas + r.consulta.rejeitadas + r.cancelamento.canceladas + r.cancelamento.recusados;
    if (n > 0) log(r.pedidos.falhas > 0 ? "erro" : "info", "notas fiscais", r);
  },
});

// Loja online (E26 parte 2, decisão 0053, LGPD): limpeza curta a cada hora (e ao subir), mesmo sem movimento na loja:
// códigos de entrada com mais de um dia e contagens de tentativas com mais de 2 dias. Erro não para o worker.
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
// endereço; desde a 0177, também sem a observação dos itens, e o pedido parado há 90 dias sem pagamento em aberto. Volta própria (revisão do PR 493, B3): se a limpeza curta falhar, esta roda, e o contrário também. A função do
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

// LGPD, prazo máximo do resumo do telefone do pagar na entrega (H32 da decisão 0053; migração 0143): de hora em hora (e ao
// subir), o resumo com mais de 2 anos sai, mesmo com o problema ainda aberto (a suspensão pela conta continua). Volta própria:
// uma falha numa não para a outra. Só o número no registro (nunca o pedido, o telefone ou o resumo). Erro não para o worker.
repetir({
  aCadaMs: 60 * 60 * 1000,
  aoSubir: true,
  aoFalhar: "falha ao tirar os resumos de telefone vencidos (LGPD)",
  todoErro: true,
  fazer: async () => {
    const n = await vencerResumosDoTelefone(db);
    if (n > 0) log("info", "resumos de telefone vencidos (LGPD)", { resumos: n });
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

// Os chamados do garçom pela mesa que ficaram gravados sem aviso (decisão 0034, H-G4-2, regra d; revisão do PR 710): a cada
// 30 s (e ao subir), nunca duas voltas juntas neste worker; dois workers, ou a volta e um toque do cliente ao mesmo tempo, não
// avisam duas vezes (a trava do celular e o chamado que o aviso cobre). Só o número no registro. Erro não para o worker.
repetir({
  aCadaMs: 30_000,
  aoSubir: true,
  aoFalhar: "falha ao avisar os chamados da mesa sem aviso",
  // Na mesma volta, o escalonamento (regras 4 e 5 do responsável; migração 0199): o chamado sem resposta em 3 min ganha o
  // reforço (com o supervisor e o gerente), em 6 min o urgente. Um passo não segura o outro: o erro do primeiro só sobe depois
  // de o segundo rodar.
  fazer: async () => {
    let erro: unknown = null;
    try {
      const r = await avisarChamadosCalados(db);
      if (r.avisados > 0) log("info", "chamados da mesa avisados depois", r);
    } catch (e) {
      erro = e;
    }
    const f = await reforcarChamados(db);
    if (f.reforcados > 0) log("info", "chamados da mesa reforçados", f);
    if (erro) throw erro;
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
// O aviso "Senha 047 pronta" pelo Acompanhe (plano da senha, PR 10; migração 0173), também com o mesmo par e independente dos
// outros dois.
async function avisosDaSenha() {
  const r = await rodarAvisosDaSenha(db, webPush.chaves, { parar });
  if (r.criados + r.enviados + r.falhas + r.recusados + r.desistiu + r.vencidos + r.encerradas > 0) log(r.desistiu > 0 ? "erro" : "info", "avisos da senha no celular", r);
}
const falhaDaLoja = registradorDeErro(log, "falha nos avisos no celular");
const falhaDaEquipe = registradorDeErro(log, "falha nos avisos no celular da equipe");
const falhaDaSenha = registradorDeErro(log, "falha nos avisos da senha no celular");
repetir({
  aCadaMs: 5_000,
  aoSubir: true,
  aoFalhar: "falha nos avisos no celular",
  // Cada um trata o próprio erro AQUI: a volta só acaba quando TODOS acabam. Se o erro de um encerrasse a volta, a próxima
  // começaria com o outro ainda mandando.
  fazer: () => Promise.all([avisosDaEquipe().catch(falhaDaEquipe), avisosDaLoja().catch(falhaDaLoja), avisosDaSenha().catch(falhaDaSenha)]),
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
    await Promise.all([
      boss.stop({ graceful: true, timeout: 20000 }),
      encerrarTemporizadores(),
      voltaEmAndamento,
    ]);
    await db.destroy();
    process.exit(0);
  });
}
