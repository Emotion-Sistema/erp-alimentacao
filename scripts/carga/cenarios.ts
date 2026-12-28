/**
 * Os cenários do teste de carga (Portão 3). Cada um roda por SEGUNDOS no ritmo da hipótese x nível e depois escoa (espera
 * a cozinha, a entrega e o caixa terminarem o que ficou no meio). Os números de cada cenário vão para o relatório; a
 * CONSISTÊNCIA é conferida no banco depois (conferir.ts).
 */
import { MESAS_DA_LOJA } from "../../packages/dominio/src/mesas";
import { createHash } from "node:crypto";
import { ProvedorPixSimulado } from "../../packages/dominio/src/pix-simulador";
import { cadastrarTotem } from "../../packages/dominio/src/totens";
import { atorDoCargo } from "../../packages/dominio/testes/apoio";
import { criarBanco, sql } from "../../packages/banco/src/index";
import { ENDERECOS, HIPOTESES, SEGUNDOS, SEGUNDOS_PARA_ESCOAR, urlDoBancoDeCarga } from "./config";
import { atendenteDeFundo, caixa, entrar, entregarQuandoPronta, esperarFechar, gerenteDeFundo, tablet, type Comanda, type Contexto } from "./equipe";
import { Aparelho, chave, chegadas, emLaco, esperar, ipFicticio, sorteio, umDe, type Medidas } from "./medidas";
import type { Estado } from "./preparar";

/** O que cada cenário conta (vai para o relatório ao lado da conferência do banco). */
export type Contagem = Record<string, number>;

const comuns = (e: Estado) => e.produtos.filter((p) => p.tipo !== "sem produção" || p.nome.startsWith("Refrigerante"));

/** A equipe do turno (escala com o nível: no 5x, 5 conjuntos de tablets, 15 atendentes, 5 caixas). */
async function montarEquipe(ctx: Contexto, ate: () => number, parar: () => boolean, pagos: Map<number, number>) {
  const paraPagar = new Set<number>();
  const { estado: e, medidas: m, nivel } = ctx;
  const atendentes = await Promise.all(e.atendentes.slice(0, HIPOTESES.equipe.atendentes * nivel).map((l) => entrar(m, l)));
  const caixas = await Promise.all(e.caixas.slice(0, HIPOTESES.equipe.caixas * nivel).map((l) => entrar(m, l)));
  const gerente = await entrar(m, e.gerente);
  const fundo: Promise<void>[] = [
    ...e.estacoes.filter((t) => t.conjunto <= nivel).map((t) => tablet(m, t, ate, parar, sorteio(3_000, 6_000))),
    ...atendentes.flatMap((a) => atendenteDeFundo(a, ate, parar)),
    ...caixas.map((c, i) => caixa(c, i, caixas.length, ate, parar, pagos, paraPagar)),
    gerenteDeFundo(gerente, ate, parar),
  ];
  return { atendentes, caixas, gerente, fundo, paraPagar };
}

/** Mesas livres (o pedido de mesa só abre uma comanda por mesa). */
class Mesas {
  private livres = new Set(MESAS_DA_LOJA.map((x) => x.codigo));
  pegar(): string | null {
    const [m] = this.livres;
    if (!m) return null;
    this.livres.delete(m);
    return m;
  }
  soltar(m: string) {
    this.livres.add(m);
  }
}

/** Uma rodada lançada pelo atendente: os itens (com chave, repetidos às vezes) e o envio (repetido às vezes). */
async function rodadaDoAtendente(a: Aparelho, e: Estado, pedidoId: number, itens: number, c: Contagem): Promise<number | null> {
  let rodadaId: number | null = null;
  for (let i = 0; i < itens; i++) {
    const p = umDe(comuns(e));
    const corpo = { chave: chave("carga-item"), pedidoId, produtoId: p.id, quantidade: Math.random() < 0.3 ? 2 : 1 };
    const r = await a.pedir<{ rodadaId: number }>("gestao POST /api/pedidos/itens", "/api/pedidos/itens", { corpo });
    if (r.dados?.rodadaId) rodadaId = r.dados.rodadaId;
    // O aparelho repete o mesmo toque (internet caiu): a chave faz valer uma vez só.
    if (Math.random() < 0.1) {
      await a.pedir("gestao POST /api/pedidos/itens (repetido)", "/api/pedidos/itens", { corpo });
      c.itensRepetidos = (c.itensRepetidos ?? 0) + 1;
    }
  }
  if (!rodadaId) return null;
  await a.pedir("gestao GET /api/pedidos/comanda", `/api/pedidos/comanda?id=${pedidoId}`);
  const env = await a.pedir<{ repetido: boolean }>("gestao POST /api/pedidos/enviar", "/api/pedidos/enviar", { corpo: { pedidoId, rodadaId }, esperados: [200, 409] });
  if (env.status !== 200) {
    // Recusado (faltou insumo): o atendente tira o que não foi e segue com a comanda.
    c.envioRecusado = (c.envioRecusado ?? 0) + 1;
    await tirarRodadaAberta(a, pedidoId);
    return null;
  }
  c.rodadasEnviadas = (c.rodadasEnviadas ?? 0) + 1;
  // Envio repetido (toque duplo, reenvio): mesmo resultado, nenhuma baixa nova, nenhum ticket novo.
  if (Math.random() < 0.15) {
    const de2 = await a.pedir<{ repetido: boolean }>("gestao POST /api/pedidos/enviar (repetido)", "/api/pedidos/enviar", { corpo: { pedidoId, rodadaId } });
    c.enviosRepetidos = (c.enviosRepetidos ?? 0) + 1;
    if (de2.dados && de2.dados.repetido !== true) c.envioRepetidoNaoReconhecido = (c.envioRepetidoNaoReconhecido ?? 0) + 1;
  }
  return rodadaId;
}

/** Tira da comanda os itens da rodada que não foi para a cozinha (o envio foi recusado). */
async function tirarRodadaAberta(a: Aparelho, pedidoId: number): Promise<void> {
  const cm = await a.pedir<Comanda>("gestao GET /api/pedidos/comanda", `/api/pedidos/comanda?id=${pedidoId}`);
  for (const r of cm.dados?.rodadas.filter((x) => x.estado !== "enviada") ?? [])
    for (const it of r.itens) await a.pedir("gestao POST /api/pedidos/itens/tirar", "/api/pedidos/itens/tirar", { corpo: { pedidoId, itemId: it.id }, esperados: [200, 404, 409] });
}

/** Comanda sem nada enviado: o atendente desiste dela (a mesa fica livre). Devolve se desistiu. */
async function desistirSeVazia(a: Aparelho, pedidoId: number): Promise<boolean> {
  const cm = await a.pedir<Comanda>("gestao GET /api/pedidos/comanda", `/api/pedidos/comanda?id=${pedidoId}`);
  if (!cm.dados || cm.dados.rodadas.some((r) => r.estado === "enviada")) return false;
  const d = await a.pedir("gestao POST /api/pedidos/desistir", "/api/pedidos/desistir", { corpo: { pedidoId } });
  return d.status === 200;
}

// ------------------------------------------------------------------------------------------- (a) almoço no salão

export async function almoco(ctx: Contexto): Promise<Contagem> {
  const c: Contagem = {};
  const fimDaChegada = Date.now() + SEGUNDOS * 1000;
  let fim = fimDaChegada + SEGUNDOS_PARA_ESCOAR * 1000;
  let parar = false;
  const pagos = new Map<number, number>();
  const equipe = await montarEquipe(ctx, () => fim, () => parar, pagos);
  const mesas = new Mesas();
  const h = HIPOTESES.almoco;
  await chegadas(h.comandasPorMinuto * ctx.nivel, () => fimDaChegada, async (n) => {
    const a = equipe.atendentes[n % equipe.atendentes.length]!;
    const mesa = n % 3 === 2 ? null : mesas.pegar();
    const corpo = mesa ? { chave: chave("carga-abrir"), tipo: "mesa", mesa } : { chave: chave("carga-abrir"), tipo: "balcao", nome: `Cliente ${n}` };
    const ab = await a.pedir<{ pedidoId: number; jaAberto: boolean }>("gestao POST /api/pedidos", "/api/pedidos", { corpo });
    if (!ab.dados) {
      if (mesa) mesas.soltar(mesa);
      return;
    }
    const pedidoId = ab.dados.pedidoId;
    c.comandas = (c.comandas ?? 0) + 1;
    try {
      for (let r = 0; r < h.rodadasPorComanda; r++) {
        const rodadaId = await rodadaDoAtendente(a, ctx.estado, pedidoId, h.itensPorRodada, c);
        if (rodadaId && (await entregarQuandoPronta(a, pedidoId, rodadaId, () => fim))) c.rodadasEntregues = (c.rodadasEntregues ?? 0) + 1;
        await esperar(sorteio(2_000, 8_000));
      }
      if (await desistirSeVazia(a, pedidoId)) {
        c.comandasDesistidas = (c.comandasDesistidas ?? 0) + 1;
        return;
      }
      if (mesa) await a.pedir("gestao POST /api/pedidos/pedir-conta", "/api/pedidos/pedir-conta", { corpo: { pedidoId } });
      equipe.paraPagar.add(pedidoId);
      if (await esperarFechar(a, pedidoId, () => fim)) c.comandasFechadas = (c.comandasFechadas ?? 0) + 1;
      else c.comandasNaoFechadas = (c.comandasNaoFechadas ?? 0) + 1;
    } finally {
      if (mesa) mesas.soltar(mesa);
    }
  });
  // Tudo que chegou já terminou ou passou do prazo de escoar: para os aparelhos de fundo.
  fim = Date.now();
  parar = true;
  await Promise.all(equipe.fundo);
  c.pagosPeloCaixa = [...pagos.values()].reduce((s, x) => s + x, 0);
  return c;
}

// ------------------------------------------------------------------------------------------- (b) loja online

type Revisao = { totalCentavos: number; podePagar: boolean };
type Pedido = { acompanhar: string; pedido: { situacao: string; totalCentavos: number } };

/** O resumo do link de acompanhamento como o banco guarda (o link nunca vai para o banco). */
const resumoDoLink = (link: string) => createHash("sha256").update(`loja-acompanhar:${link}`, "utf8").digest();

/** Um cliente da loja online: olha o cardápio, revisa, paga com Pix simulado e acompanha pelo link. */
async function clienteDaLoja(
  m: Medidas,
  e: Estado,
  ate: () => number,
  c: Contagem,
  db: ReturnType<typeof criarBanco>,
  gestao: Aparelho,
  produtoId?: number,
  /** Disputa (f): o cliente já revisou o carrinho e espera o disparo para tocar em Pagar junto com os outros canais. */
  disparo?: Promise<void>,
): Promise<"pago" | "recusado" | "falhou"> {
  const a = new Aparelho(ENDERECOS.loja, ipFicticio(), m, "cliente da loja");
  await a.pedir("loja GET /api/loja/cardapio", "/api/loja/cardapio");
  const itens = produtoId ? [{ produtoId, quantidade: 1 }] : [{ produtoId: umDe(comuns(e)).id, quantidade: 1 }, { produtoId: umDe(comuns(e)).id, quantidade: Math.random() < 0.5 ? 2 : 1 }];
  const entrega = Math.random() < 0.7;
  const base = {
    chave: chave("carga-loja"),
    receber: entrega ? "entrega" : "retirada",
    ...(entrega ? { bairroId: e.bairroId, endereco: { rua: "Rua Fictícia", numero: String(Math.floor(sorteio(1, 999))) } } : {}),
    cliente: { nome: "Cliente Carga", telefone: `3299${String(Math.floor(sorteio(0, 9_999_999))).padStart(7, "0")}` },
    itens,
  };
  const rev = await a.pedir<Revisao>("loja POST /api/loja/revisar", "/api/loja/revisar", { corpo: base });
  if (!rev.dados) return "falhou";
  if (disparo) await disparo;
  // "Pagar": cria o pedido aguardando pagamento, a reserva do estoque e o Pix (409 = faltou estoque ou o total mudou).
  // Recebeu "Toque em Pagar de novo" (trava do estoque ocupada, PR 5 do plano G3, ou fila do envio cheia, PR 2; a rota não
  // mostra motivo, só a frase): toca de novo com o MESMO carrinho, como a pessoa faria (até 5 vezes; o limite da rota é 10 por minuto).
  let pag = await a.pedir<Pedido>("loja POST /api/loja/pedir", "/api/loja/pedir", { corpo: { ...base, forma: "pix", totalVistoCentavos: rev.dados.totalCentavos }, esperados: produtoId ? [200, 409] : [200] });
  for (let toque = 0; pag.status === 409 && /Toque em Pagar de novo\.$/.test((pag.dados as { mensagem?: string } | null)?.mensagem ?? "") && toque < TOQUES_DE_NOVO; toque++) {
    c.toquesDeNovoPagar = (c.toquesDeNovoPagar ?? 0) + 1;
    await esperar(PAUSA_ENTRE_TOQUES_MS);
    pag = await a.pedir<Pedido>("loja POST /api/loja/pedir (toque de novo)", "/api/loja/pedir", { corpo: { ...base, forma: "pix", totalVistoCentavos: rev.dados.totalCentavos }, esperados: [200, 409] });
  }
  if (pag.status === 409) return "recusado";
  if (!pag.dados) return "falhou";
  c.pedidosOnline = (c.pedidosOnline ?? 0) + 1;
  // Clique duplo no Pagar: o mesmo pedido (a chave), sem outra cobrança.
  if (Math.random() < 0.1) await a.pedir("loja POST /api/loja/pedir (repetido)", "/api/loja/pedir", { corpo: { ...base, forma: "pix", totalVistoCentavos: rev.dados.totalCentavos } });
  const link = pag.dados.acompanhar;
  // O link na tela de pagamento (a cada 3 s) enquanto o cliente "paga".
  await a.pedir("loja GET /api/loja/pedido/[link]", `/api/loja/pedido/${link}`);
  await esperar(sorteio(1_000, 4_000));
  // Três caminhos do pagamento: (1) o botão do simulador (o banco paga e o aviso chega na hora); (2) o banco paga e o aviso
  // chega pela rota pública da gestão (às vezes repetido, como provedor de verdade faz); (3) o aviso se perde e só a
  // conferência do worker (a cada 30 s) descobre o pagamento.
  const caminho = Math.random();
  if (caminho < 0.5) {
    const s = await a.pedir("loja POST /api/loja/pedido/[link]/simular", `/api/loja/pedido/${link}/simular`, { corpo: {} });
    if (s.status === 200) c.pagosPeloSimulador = (c.pagosPeloSimulador ?? 0) + 1;
  } else {
    // O "banco" paga sem avisar a loja: o mesmo simulador, chamado direto no banco de dados (é o lado do banco).
    const pix = new ProvedorPixSimulado(db);
    const txid = (
      await sql<{ txid: string }>`SELECT lp.txid FROM loja_pagamento lp JOIN loja_pedido_link l ON l.loja_pedido_id = lp.loja_pedido_id
        WHERE l.resumo = ${resumoDoLink(link)} LIMIT 1`.execute(db)
    ).rows[0]?.txid;
    if (!txid) return "falhou";
    const { aviso } = await pix.pagar(txid);
    if (caminho < 0.85) {
      // O provedor de verdade repete o aviso quando não tem certeza de que chegou: 30% das vezes, 3 vezes.
      const vezes = Math.random() < 0.3 ? 3 : 1;
      for (let i = 0; i < vezes; i++) {
        await gestao.pedir(i ? "gestao POST /api/pix/aviso/simulador (repetido)" : "gestao POST /api/pix/aviso/simulador", "/api/pix/aviso/simulador", { corpo: aviso.corpo, cabecalhos: aviso.cabecalhos });
      }
      c.avisosDoBanco = (c.avisosDoBanco ?? 0) + vezes;
    } else c.avisosPerdidos = (c.avisosPerdidos ?? 0) + 1;
  }
  // Acompanha pelo link (a cada 5 s) até ser confirmado e sair da cozinha, ou o tempo acabar.
  let situacao = "";
  const t0 = Date.now();
  while (Date.now() < ate()) {
    const v = await a.pedir<{ situacao: string }>("loja GET /api/loja/pedido/[link]", `/api/loja/pedido/${link}`);
    situacao = v.dados?.situacao ?? situacao;
    if (situacao && situacao !== "aguardando_pagamento") break;
    await esperar(5_000);
  }
  if (situacao === "pago" || (situacao && situacao !== "aguardando_pagamento")) {
    c.confirmados = (c.confirmados ?? 0) + 1;
    c.msAteConfirmar = (c.msAteConfirmar ?? 0) + (Date.now() - t0);
    return "pago";
  }
  c.naoConfirmados = (c.naoConfirmados ?? 0) + 1;
  return "falhou";
}

export async function lojaOnline(ctx: Contexto): Promise<Contagem> {
  const c: Contagem = {};
  const fimDaChegada = Date.now() + SEGUNDOS * 1000;
  let fim = fimDaChegada + SEGUNDOS_PARA_ESCOAR * 1000;
  let parar = false;
  const db = criarBanco(urlDoBancoDeCarga(), 2);
  try {
    // A cozinha precisa estar de pé para o pedido pago andar (e o painel da loja contar a fila).
    const pagos = new Map<number, number>();
    const equipe = await montarEquipe({ ...ctx, nivel: Math.min(ctx.nivel, 2) }, () => fim, () => parar, pagos);
    const gestao = new Aparelho(ENDERECOS.gestao, "198.18.250.1", ctx.medidas, "provedor pix");
    // Quem só olha o cardápio (a página relê o cardápio de vez em quando).
    const olhando = Array.from({ length: HIPOTESES.loja.olhandoOCardapio * ctx.nivel }, () => {
      const a = new Aparelho(ENDERECOS.loja, ipFicticio(), ctx.medidas, "olhando o cardápio");
      return emLaco(() => fimDaChegada, 10_000, () => a.pedir("loja GET /api/loja/cardapio", "/api/loja/cardapio"));
    });
    await chegadas(HIPOTESES.loja.pedidosPorMinuto * ctx.nivel, () => fimDaChegada, () => clienteDaLoja(ctx.medidas, ctx.estado, () => fim, c, db, gestao));
    await Promise.all(olhando);
    fim = Date.now();
    parar = true;
    await Promise.all(equipe.fundo);
  } finally {
    await db.destroy();
  }
  return c;
}

// ------------------------------------------------------------------------------------------- (c) QR da mesa e Clube

export async function qrDaMesa(ctx: Contexto): Promise<Contagem> {
  const c: Contagem = {};
  const fimDaChegada = Date.now() + SEGUNDOS * 1000;
  let fim = fimDaChegada + SEGUNDOS_PARA_ESCOAR * 1000;
  let parar = false;
  const pagos = new Map<number, number>();
  const equipe = await montarEquipe(ctx, () => fim, () => parar, pagos);
  const e = ctx.estado;
  const celularesPorMesa = Math.max(1, Math.round((HIPOTESES.mesaQr.celulares * ctx.nivel) / MESAS_DA_LOJA.length));
  let clubeUsado = 0;
  const mesas = MESAS_DA_LOJA.map(async (mesa, k) => {
    const codigo = e.qr[mesa.codigo]!;
    const a = equipe.atendentes[k % equipe.atendentes.length]!;
    await esperar(sorteio(0, 10_000));
    // Grupos seguidos na mesma mesa até o fim da chegada. Entre o começo de um grupo e o do seguinte, pelo menos 30 s (a mesa
    // é limpa e outro grupo senta; no máximo 2 grupos por minuto): sem isso, com a leitura rápida (G2 no 5x, 28/12/2026),
    // três grupos de 12 entravam na mesma mesa no mesmo minuto e o limite de entradas por mesa (30 por minuto, decisão 0034)
    // barrava, como deve.
    let grupoEm = 0;
    while (Date.now() < fimDaChegada) {
      await esperar(Math.max(0, grupoEm + 30_000 - Date.now()));
      if (Date.now() >= fimDaChegada) break;
      grupoEm = Date.now();
      const ab = await a.pedir<{ pedidoId: number }>("gestao POST /api/pedidos", "/api/pedidos", { corpo: { chave: chave("carga-abrir"), tipo: "mesa", mesa: mesa.codigo } });
      if (!ab.dados) return;
      const pedidoId = ab.dados.pedidoId;
      c.comandas = (c.comandas ?? 0) + 1;
      let grupoAcabou = false;
      const celulares = Array.from({ length: celularesPorMesa }, (_, i) => new Aparelho(ENDERECOS.loja, ipFicticio(), ctx.medidas, `celular mesa ${mesa.numero}.${i}`));
      for (const [i, cel] of celulares.entries()) {
        const en = await cel.pedir("loja POST /api/mesa/[codigo]/entrar", `/api/mesa/${codigo}/entrar`, { corpo: { nome: `Pessoa ${i + 1}` } });
        if (en.status === 200) c.celularesNaMesa = (c.celularesNaMesa ?? 0) + 1;
        // 30% ligam o Clube (a conta fictícia logada no celular).
        if (Math.random() < 0.3 && clubeUsado < e.clube.length) {
          const s = e.clube[clubeUsado++]!;
          cel.cookie("__Host-erp_cliente", s);
          cel.cookie("erp_cliente", s);
          const l = await cel.pedir("loja POST /api/mesa/[codigo]/clube/ligar", `/api/mesa/${codigo}/clube/ligar`, { corpo: {}, esperados: [200, 409] });
          if (l.status === 200) c.clubeLigado = (c.clubeLigado ?? 0) + 1;
        }
      }
      // Cada página do celular lê a mesa a cada 2 s enquanto o grupo está na mesa: como a página, o estado (`?cardapio=0`)
      // e o cardápio inteiro ao abrir e a cada 30 s (Portão 3, G2 no 5x).
      const leituras = celulares.map((cel) => {
        let cardapioEm = 0;
        const ler = async () => {
          if (Date.now() - cardapioEm < 30_000) return cel.pedir("loja GET /api/mesa/[codigo]", `/api/mesa/${codigo}?cardapio=0`);
          const r = await cel.pedir("loja GET /api/mesa/[codigo] (com cardápio)", `/api/mesa/${codigo}`);
          if (r.status === 200) cardapioEm = Date.now();
          return r;
        };
        return emLaco(() => fim, 2_000, ler, () => grupoAcabou);
      });
      try {
        for (let r = 0; r < 2 && Date.now() < fim; r++) {
          // Cada celular marca 1 ou 2 itens (com chave), e um deles pede para confirmar com o atendente.
          for (const cel of celulares) {
            const n = Math.random() < 0.5 ? 1 : 2;
            for (let i = 0; i < n; i++) {
              const corpo = { chave: chave("carga-qr"), produtoId: umDe(comuns(e)).id, quantidade: 1 };
              await cel.pedir("loja POST /api/mesa/[codigo]/itens", `/api/mesa/${codigo}/itens`, { corpo });
              if (Math.random() < 0.1) await cel.pedir("loja POST /api/mesa/[codigo]/itens (repetido)", `/api/mesa/${codigo}/itens`, { corpo });
            }
          }
          await celulares[0]!.pedir("loja POST /api/mesa/[codigo]/encerrei", `/api/mesa/${codigo}/encerrei`, { corpo: {}, esperados: [200, 400] });
          // O atendente vê "Para confirmar" na comanda (a cada 2 s com clientes) e envia a rodada aberta.
          let enviada: number | null = null;
          for (let t = 0; t < 5 && !enviada; t++) {
            const cm = await a.pedir<Comanda>("gestao GET /api/pedidos/comanda", `/api/pedidos/comanda?id=${pedidoId}`);
            const aberta = cm.dados?.rodadas.find((x) => x.estado !== "enviada" && x.itens.length > 0);
            if (aberta) {
              const env = await a.pedir("gestao POST /api/pedidos/enviar", "/api/pedidos/enviar", { corpo: { pedidoId, rodadaId: aberta.id }, esperados: [200, 409] });
              if (env.status === 200) {
                enviada = aberta.id;
                c.rodadasEnviadas = (c.rodadasEnviadas ?? 0) + 1;
                if (Math.random() < 0.15) await a.pedir("gestao POST /api/pedidos/enviar (repetido)", "/api/pedidos/enviar", { corpo: { pedidoId, rodadaId: aberta.id } });
              } else {
                c.envioRecusado = (c.envioRecusado ?? 0) + 1;
                await tirarRodadaAberta(a, pedidoId);
                break;
              }
            } else await esperar(2_000);
          }
          if (enviada && (await entregarQuandoPronta(a, pedidoId, enviada, () => fim))) c.rodadasEntregues = (c.rodadasEntregues ?? 0) + 1;
        }
        if (await desistirSeVazia(a, pedidoId)) {
          c.comandasDesistidas = (c.comandasDesistidas ?? 0) + 1;
          continue;
        }
        await a.pedir("gestao POST /api/pedidos/pedir-conta", "/api/pedidos/pedir-conta", { corpo: { pedidoId } });
        equipe.paraPagar.add(pedidoId);
        if (await esperarFechar(a, pedidoId, () => fim)) c.comandasFechadas = (c.comandasFechadas ?? 0) + 1;
        else {
          c.comandasNaoFechadas = (c.comandasNaoFechadas ?? 0) + 1;
          return;
        }
      } finally {
        grupoAcabou = true;
        await Promise.all(leituras);
      }
    }
  });
  await Promise.all(mesas);
  fim = Date.now();
  parar = true;
  await Promise.all(equipe.fundo);
  c.pagosPeloCaixa = [...pagos.values()].reduce((s, x) => s + x, 0);
  return c;
}

// ------------------------------------------------------------------------------------------- (d) site institucional

const PAGINAS = ["/", "/", "/", "/cardapio", "/cardapio", "/cardapio", "/para-empresas", "/para-empresas/coffee-break", "/quem-somos", "/visite", "/perguntas"];

/** Os campos escondidos que o Next põe no formulário sem JavaScript (a ação do servidor). */
function camposDaAcao(html: string): [string, string][] {
  const campos: [string, string][] = [];
  for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
    const nome = /name="([^"]*)"/.exec(m[0])?.[1];
    const valor = /value="([^"]*)"/.exec(m[0])?.[1] ?? "";
    if (nome && nome.startsWith("$ACTION")) campos.push([nome, valor.replace(/&quot;/g, '"').replace(/&amp;/g, "&")]);
  }
  return campos;
}

function dataDaqui(dias: number): string {
  const d = new Date(Date.now() + dias * 86_400_000);
  return d.toISOString().slice(0, 10);
}

async function pedirOrcamento(a: Aparelho, acao: [string, string][], rotulo: string): Promise<"recebido" | "limite" | "outro"> {
  const f = new FormData();
  for (const [k, v] of acao) f.append(k, v);
  const campos: Record<string, string> = {
    servico: "coffee_break",
    data: dataDaqui(30),
    horario: "10:00",
    pessoas: "30",
    onde: "na_empresa",
    pacote: "",
    detalhes: "Pedido fictício do teste de carga.",
    empresa: "Empresa Fictícia de Carga",
    nome: "Pessoa Fictícia",
    email: "carga@exemplo.com",
    whatsapp: "32999990000",
    consentimento: "sim",
    chave: crypto.randomUUID(),
  };
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  const r = await a.pedir(rotulo, "/para-empresas", { formulario: f, texto: true, esperados: [200, 303] });
  if (/Muitos envios em pouco tempo/.test(r.texto)) return "limite";
  if (/Recebemos/.test(r.texto)) return "recebido";
  return "outro";
}

export async function site(ctx: Contexto): Promise<Contagem> {
  const c: Contagem = {};
  const fim = Date.now() + SEGUNDOS * 1000;
  // Visitantes: cada um com o seu endereço (o Caddy põe o de verdade), abrindo páginas no ritmo da hipótese.
  const porMinuto = HIPOTESES.site.paginasPorMinuto * ctx.nivel;
  await chegadas(porMinuto / 3, () => fim, async () => {
    const a = new Aparelho(ENDERECOS.site, ipFicticio(), ctx.medidas, "visitante");
    for (let i = 0; i < 3; i++) {
      const p = umDe(PAGINAS);
      await a.pedir(`site GET ${p}`, p, { texto: true });
      c.paginas = (c.paginas ?? 0) + 1;
      await esperar(sorteio(2_000, 6_000));
    }
  });
  // O formulário de orçamento: uma pessoa de verdade (recebido) e uma rajada de um endereço só (o limite de 5/min barra).
  const pagina = await new Aparelho(ENDERECOS.site, ipFicticio(), ctx.medidas, "orçamento").pedir("site GET /para-empresas", "/para-empresas", { texto: true });
  const acao = camposDaAcao(pagina.texto);
  if (!acao.length) c.formularioSemAcao = 1;
  else {
    const um = new Aparelho(ENDERECOS.site, ipFicticio(), ctx.medidas, "orçamento");
    for (let i = 0; i < 8; i++) {
      const r = await pedirOrcamento(um, acao, "site POST /para-empresas (orçamento)");
      c[`orcamento_${r}`] = (c[`orcamento_${r}`] ?? 0) + 1;
    }
  }
  // O limite geral do site (300 por minuto por endereço): um endereço só, rápido demais, tem de receber 429.
  const robo = new Aparelho(ENDERECOS.site, ipFicticio(), ctx.medidas, "robô");
  const rajada = await Promise.all(Array.from({ length: 330 }, () => robo.pedir("site GET / (rajada de um endereço)", "/", { texto: true, esperados: [200, 429] })));
  c.rajada429 = rajada.filter((r) => r.status === 429).length;
  c.rajada200 = rajada.filter((r) => r.status === 200).length;
  return c;
}

// ------------------------------------------------------------------------------------------- (f) disputa pelo insumo escasso

/** Quantas vezes o atendente toca em "Enviar" de novo depois de "Toque em Enviar de novo", e a pausa entre os toques. */
const TOQUES_DE_NOVO = 5;
const PAUSA_ENTRE_TOQUES_MS = 300;
/** As recusas que pedem "Toque em Enviar de novo" (nada gravado): a trava do estoque ocupada (PR 3) e a fila do envio cheia (PR 2). */
const MOTIVOS_DE_TOCAR_DE_NOVO = ["estoque_ocupado", "fila_do_envio"];

/**
 * O "Enviar" da disputa como a pessoa faz (plano G3, PR 3): recebeu "Muitos pedidos ao mesmo tempo... Toque em Enviar de
 * novo." (409 com o motivo `estoque_ocupado` ou `fila_do_envio`), toca de novo depois de uma pausa curta, até
 * TOQUES_DE_NOVO vezes. Outro 409 (sem saldo, a comanda mudou) é a resposta final. Conta os toques de novo por motivo.
 */
async function enviarTocandoDeNovo(a: Aparelho, corpo: { pedidoId: number; rodadaId: number }, c: Contagem): Promise<number> {
  for (let toque = 0; ; toque++) {
    const r = await a.pedir<{ dados?: { motivo?: string } }>("gestao POST /api/pedidos/enviar (disputa)", "/api/pedidos/enviar", { corpo, esperados: [200, 409] });
    const motivo = r.status === 409 ? r.dados?.dados?.motivo : undefined;
    if (motivo === undefined || !MOTIVOS_DE_TOCAR_DE_NOVO.includes(motivo)) return r.status;
    const chaveDoMotivo = motivo === "estoque_ocupado" ? "toquesDeNovoEstoqueOcupado" : "toquesDeNovoFilaDoEnvio";
    if (toque >= TOQUES_DE_NOVO) {
      c.desistiuDeTocarDeNovo = (c.desistiuDeTocarDeNovo ?? 0) + 1;
      return r.status;
    }
    c[chaveDoMotivo] = (c[chaveDoMotivo] ?? 0) + 1;
    await esperar(PAUSA_ENTRE_TOQUES_MS);
  }
}

/**
 * Muitos pedidos do mesmo produto (o "Lanche do molho especial", 1 molho por unidade) ao MESMO TEMPO, por todos os canais:
 * atendente (mesa e balcão), celular da mesa e loja online. O estoque tem N unidades (metade em uso, metade guardada):
 * no máximo N saem; o resto é recusado com 409 (nunca 500), e nada fica negativo. O "Enviar" recusado com "Toque em
 * Enviar de novo" (trava do estoque ocupada ou fila do envio cheia) é tocado de novo, como a pessoa faria.
 */
export async function disputa(ctx: Contexto): Promise<Contagem> {
  const c: Contagem = {};
  const e = ctx.estado;
  const n = HIPOTESES.disputa.unidadesDoInsumo * ctx.nivel;
  const tentativas = n * HIPOTESES.disputa.tentativasPorUnidade;
  c.estoqueInicial = n;
  c.tentativas = tentativas;
  const db = criarBanco(urlDoBancoDeCarga(), 2);
  let fim = Date.now() + (SEGUNDOS + SEGUNDOS_PARA_ESCOAR) * 1000;
  let parar = false;
  try {
    // O que sobrou do insumo de um nível anterior entra na conta (o certo é zero: tudo vendido).
    const saldo = async () =>
      Number(
        (await sql<{ q: string }>`SELECT coalesce(sum(s.quantidade), 0)::text AS q FROM estoque_saldo s JOIN estoque_item i ON i.id = s.item_id
          WHERE i.ingrediente_id = ${e.escasso.ingredienteId} AND s.local IN ('em_uso', 'guardado')`.execute(db)).rows[0]!.q,
      );
    const enviadas = async () =>
      Number(
        (await sql<{ q: string }>`SELECT coalesce(sum(i.quantidade), 0)::text AS q FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
          WHERE r.estado = 'enviada' AND i.removido_em IS NULL AND i.produto_id = ${e.escasso.produtoId}`.execute(db)).rows[0]!.q,
      );
    c.saldoAntes = await saldo();
    const enviadasAntes = await enviadas();
    // Entrada do insumo escasso: metade em uso, metade guardada (o consumo usa o guardado sozinho quando o em uso acaba).
    const { registrarEntrada } = await import("../../packages/dominio/src/index");
    const { atorDoCargo } = await import("../../packages/dominio/testes/apoio");
    const g = await atorDoCargo(db, "gerente_geral");
    await registrarEntrada(db, g, {
      itens: [
        { ingredienteId: e.escasso.ingredienteId, quantidade: String(Math.floor(n / 2)), local: "em_uso", valorCentavos: 1000 },
        { ingredienteId: e.escasso.ingredienteId, quantidade: String(n - Math.floor(n / 2)), local: "guardado", valorCentavos: 1000 },
      ],
    });
    const pagos = new Map<number, number>();
    const equipe = await montarEquipe(ctx, () => fim, () => parar, pagos);
    const gestao = new Aparelho(ENDERECOS.gestao, "198.18.250.2", ctx.medidas, "provedor pix");
    // Prepara cada tentativa (comanda aberta, celular na mesa) e solta todas juntas no mesmo instante.
    type Tentativa = () => Promise<"ok" | "recusado" | "erro">;
    const lista: Tentativa[] = [];
    const comandas = new Map<number, { a: Aparelho; mesa: boolean }>();
    let soltar = () => {};
    const disparo = new Promise<void>((ok) => (soltar = ok));
    const porCanal = { atendente: 0, celular: 0, online: 0 };
    for (let i = 0; i < tentativas; i++) {
      const canal = i % 3 === 0 ? "online" : i % 3 === 1 && i % 2 === 1 ? "celular" : "atendente";
      const a = equipe.atendentes[i % equipe.atendentes.length]!;
      if (canal === "atendente") {
        // Balcão: abre a comanda e marca o item antes; o "Enviar" é o disparo.
        const ab = await a.pedir<{ pedidoId: number }>("gestao POST /api/pedidos", "/api/pedidos", { corpo: { chave: chave("carga-abrir"), tipo: "balcao", nome: `Disputa ${i}` } });
        if (!ab.dados) continue;
        const pedidoId = ab.dados.pedidoId;
        comandas.set(pedidoId, { a, mesa: false });
        const it = await a.pedir<{ rodadaId: number }>("gestao POST /api/pedidos/itens", "/api/pedidos/itens", { corpo: { chave: chave("carga-item"), pedidoId, produtoId: e.escasso.produtoId, quantidade: 1 }, esperados: [200, 409] });
        if (!it.dados) continue;
        const rodadaId = it.dados.rodadaId;
        porCanal.atendente++;
        lista.push(async () => {
          const status = await enviarTocandoDeNovo(a, { pedidoId, rodadaId }, c);
          return status === 200 ? "ok" : status === 409 ? "recusado" : "erro";
        });
      } else if (canal === "celular") {
        // Celular da mesa: a mesa já tem comanda; no disparo o celular marca e o atendente envia na hora.
        const mesa = MESAS_DA_LOJA[porCanal.celular % MESAS_DA_LOJA.length]!;
        const codigo = e.qr[mesa.codigo]!;
        const ab = await a.pedir<{ pedidoId: number }>("gestao POST /api/pedidos", "/api/pedidos", { corpo: { chave: chave("carga-abrir"), tipo: "mesa", mesa: mesa.codigo } });
        if (!ab.dados) continue;
        const pedidoId = ab.dados.pedidoId;
        if (!comandas.has(pedidoId)) comandas.set(pedidoId, { a, mesa: true });
        const dono = comandas.get(pedidoId)!.a;
        const cel = new Aparelho(ENDERECOS.loja, ipFicticio(), ctx.medidas, "celular disputa");
        const en = await cel.pedir("loja POST /api/mesa/[codigo]/entrar", `/api/mesa/${codigo}/entrar`, { corpo: { nome: `Disputa ${i}` } });
        if (en.status !== 200) continue;
        porCanal.celular++;
        lista.push(async () => {
          const it = await cel.pedir<{ rodadaId: number }>("loja POST /api/mesa/[codigo]/itens (disputa)", `/api/mesa/${codigo}/itens`, { corpo: { chave: chave("carga-qr"), produtoId: e.escasso.produtoId, quantidade: 1 }, esperados: [200, 409] });
          if (!it.dados) return it.status === 409 ? "recusado" : "erro";
          const status = await enviarTocandoDeNovo(dono, { pedidoId, rodadaId: it.dados.rodadaId }, c);
          return status === 200 ? "ok" : status === 409 ? "recusado" : "erro";
        });
      } else {
        // Loja online: cardápio e revisão já feitos; no disparo, só o "Pagar" (que reserva o estoque) e o pagamento.
        porCanal.online++;
        const cliente = clienteDaLoja(ctx.medidas, e, () => fim, c, db, gestao, e.escasso.produtoId, disparo);
        lista.push(async () => {
          const r = await cliente;
          return r === "pago" ? "ok" : r === "recusado" ? "recusado" : "erro";
        });
      }
    }
    c.tentativasAtendente = porCanal.atendente;
    c.tentativasCelular = porCanal.celular;
    c.tentativasOnline = porCanal.online;
    // Dá tempo de os clientes online terminarem a revisão e solta todos juntos.
    await esperar(3_000);
    soltar();
    const resultados = await Promise.all(lista.map((t) => t()));
    c.respostasOk = resultados.filter((r) => r === "ok").length;
    c.respostasRecusado = resultados.filter((r) => r === "recusado").length;
    c.respostasErro = resultados.filter((r) => r === "erro").length;
    // O que de fato foi para a cozinha (no banco): no máximo o estoque; com 3 pedidos por unidade, tudo vendido.
    c.unidadesEnviadas = (await enviadas()) - enviadasAntes;
    c.saldoDepois = await saldo();
    c.esperadoSaldoDepois = c.saldoAntes + n - c.unidadesEnviadas;

    // Fecha as comandas da disputa: o que foi para a cozinha é entregue e pago; o que não foi sai da comanda.
    await Promise.all(
      [...comandas.entries()].map(async ([pedidoId, { a, mesa }]) => {
        const cm = await a.pedir<Comanda>("gestao GET /api/pedidos/comanda", `/api/pedidos/comanda?id=${pedidoId}`);
        if (!cm.dados) return;
        const enviadasDaComanda = cm.dados.rodadas.filter((r) => r.estado === "enviada");
        if (!enviadasDaComanda.length) {
          await a.pedir("gestao POST /api/pedidos/desistir", "/api/pedidos/desistir", { corpo: { pedidoId } });
          return;
        }
        for (const r of cm.dados.rodadas.filter((x) => x.estado !== "enviada"))
          for (const it of r.itens) await a.pedir("gestao POST /api/pedidos/itens/tirar", "/api/pedidos/itens/tirar", { corpo: { pedidoId, itemId: it.id }, esperados: [200, 404, 409] });
        for (const r of enviadasDaComanda) if (!r.entregue) await entregarQuandoPronta(a, pedidoId, r.id, () => fim);
        if (mesa) await a.pedir("gestao POST /api/pedidos/pedir-conta", "/api/pedidos/pedir-conta", { corpo: { pedidoId } });
        equipe.paraPagar.add(pedidoId);
        if (await esperarFechar(a, pedidoId, () => fim)) c.comandasFechadas = (c.comandasFechadas ?? 0) + 1;
        else c.comandasNaoFechadas = (c.comandasNaoFechadas ?? 0) + 1;
      }),
    );
    parar = true;
    fim = Date.now();
    await Promise.all(equipe.fundo);
  } finally {
    await db.destroy();
  }
  return c;
}

// ------------------------------------------------------------------------------------------- (e) totem

/** O IP da loja: os totens e a TV saem todos pelo mesmo (decisão 0066, item 5). */
const IP_DA_LOJA = "198.18.240.1";
const COOKIE_DO_TOTEM = "__Host-erp_totem";
const COOKIE_DA_TV = "__Host-erp_tv";

type CobrancaDoTotem = { cobrancaId: number; pedidoId: number; valorCentavos: number };
type SituacaoDoTotem = { estado: string; senha?: string };

/**
 * Uma pessoa no totem, no ritmo da tela real (apps/totem): o cardápio (guardado 5 s na fonte), o "Combina com" de cada item
 * que entra, a revisão, o Pagar com Pix (às vezes toque duplo, com a mesma chave), a tela do Pix perguntando a cada 2 s, o
 * pagamento no "banco" (o aviso chega à gestão, às vezes repetido 3 vezes; ou se perde e só a conferência do worker acha) e,
 * pago, a senha e o QR do Acompanhe. Às vezes a pessoa desiste antes de pagar (Cancelar).
 */
async function pessoaNoTotem(a: Aparelho, e: Estado, ate: () => number, c: Contagem, db: ReturnType<typeof criarBanco>, gestao: Aparelho, senhas: Set<string>): Promise<void> {
  const produtos = comuns(e).filter((p) => p.id !== e.escasso.produtoId);
  await a.pedir("totem GET /api/totem/cardapio", "/api/totem/cardapio");
  const itens: { produtoId: number; quantidade: number }[] = [];
  for (let i = 0, n = Math.random() < 0.6 ? 2 : Math.random() < 0.5 ? 1 : 3; i < n; i++) {
    await esperar(sorteio(5_000, 15_000));
    const p = umDe(produtos);
    await a.pedir("totem GET /api/totem/combina/[produto]", `/api/totem/combina/${p.id}`);
    const ja = itens.find((x) => x.produtoId === p.id);
    if (ja) ja.quantidade++;
    else itens.push({ produtoId: p.id, quantidade: 1 });
  }
  const pedido = { modo: Math.random() < 0.6 ? "aqui" : "levar", itens, ...(Math.random() < 0.5 ? { nome: "Cliente Carga" } : {}) };
  const rev = await a.pedir<{ totalCentavos: number; podePagar: boolean }>("totem POST /api/totem/revisar", "/api/totem/revisar", { corpo: pedido });
  if (!rev.dados?.podePagar) {
    c.revisaoSemPagar = (c.revisaoSemPagar ?? 0) + 1;
    return;
  }
  await esperar(sorteio(2_000, 6_000));
  const corpo = { ...pedido, chave: chave("carga-totem"), totalVistoCentavos: rev.dados.totalCentavos };
  const pag = await a.pedir<CobrancaDoTotem>("totem POST /api/totem/pagar", "/api/totem/pagar", { corpo, esperados: [200, 409] });
  if (pag.status === 409) {
    c.pagarRecusado = (c.pagarRecusado ?? 0) + 1;
    return;
  }
  if (!pag.dados) return;
  c.pedidosNoTotem = (c.pedidosNoTotem ?? 0) + 1;
  const id = pag.dados.cobrancaId;
  // Toque duplo no Pagar (a mesma chave): a mesma cobrança, nenhuma outra.
  if (Math.random() < 0.1) {
    const de2 = await a.pedir<CobrancaDoTotem>("totem POST /api/totem/pagar (repetido)", "/api/totem/pagar", { corpo });
    c.pagarRepetido = (c.pagarRepetido ?? 0) + 1;
    if (de2.dados && de2.dados.cobrancaId !== id) c.pagarRepetidoOutraCobranca = (c.pagarRepetidoOutraCobranca ?? 0) + 1;
  }
  const t0 = Date.now();
  // A tela do Pix pergunta a cada 2 s; a pessoa paga no celular depois de 5 a 15 s (ou desiste).
  const pagaEm = Date.now() + sorteio(5_000, 15_000);
  const desiste = Math.random() < 0.05;
  let pagou = false;
  let situacao: SituacaoDoTotem | null = null;
  while (Date.now() < ate()) {
    const s = await a.pedir<SituacaoDoTotem>("totem GET /api/totem/pagamento/[id]", `/api/totem/pagamento/${id}`);
    situacao = s.dados;
    if (situacao && situacao.estado !== "aguardando") break;
    if (!pagou && Date.now() >= pagaEm) {
      if (desiste) {
        const x = await a.pedir<SituacaoDoTotem>("totem POST /api/totem/pagamento/[id]/cancelar", `/api/totem/pagamento/${id}/cancelar`, { corpo: {} });
        c.desistiram = (c.desistiram ?? 0) + 1;
        situacao = x.dados;
        break;
      }
      pagou = true;
      // O "banco" paga (o mesmo simulador do ambiente, do lado do banco) e avisa a gestão, ou o aviso se perde.
      const txid = (await sql<{ txid: string | null }>`SELECT txid FROM loja_pagamento WHERE id = ${id}`.execute(db)).rows[0]?.txid;
      if (!txid) {
        c.semTxid = (c.semTxid ?? 0) + 1;
        break;
      }
      const { aviso } = await new ProvedorPixSimulado(db).pagar(txid);
      if (Math.random() < 0.85) {
        const vezes = Math.random() < 0.3 ? 3 : 1;
        for (let i = 0; i < vezes; i++) {
          await gestao.pedir(i ? "gestao POST /api/pix/aviso/simulador (repetido)" : "gestao POST /api/pix/aviso/simulador", "/api/pix/aviso/simulador", { corpo: aviso.corpo, cabecalhos: aviso.cabecalhos });
        }
        c.avisosDoBanco = (c.avisosDoBanco ?? 0) + vezes;
      } else c.avisosPerdidos = (c.avisosPerdidos ?? 0) + 1;
    }
    await esperar(2_000);
  }
  if (situacao?.estado === "pago") {
    c.pagos = (c.pagos ?? 0) + 1;
    c.msAteConfirmar = (c.msAteConfirmar ?? 0) + (Date.now() - t0);
    if (situacao.senha) {
      if (senhas.has(situacao.senha)) c.senhaRepetida = (c.senhaRepetida ?? 0) + 1;
      senhas.add(situacao.senha);
    } else c.pagoSemSenha = (c.pagoSemSenha ?? 0) + 1;
    await a.pedir("totem GET /api/totem/pagamento/[id]/acompanhe", `/api/totem/pagamento/${id}/acompanhe`);
    // A tela final fica uns segundos e o totem volta ao descanso (relê o cardápio).
    await esperar(sorteio(5_000, 10_000));
  } else if (situacao?.estado && situacao.estado !== "cancelado") c[`terminou_${situacao.estado}`] = (c[`terminou_${situacao.estado}`] ?? 0) + 1;
  else if (!situacao || situacao.estado === "aguardando") c.naoConfirmados = (c.naoConfirmados ?? 0) + 1;
}

/** Um totem: a batida a cada 30 s e, parado, o cardápio a cada 2 min; uma pessoa de cada vez. */
async function umTotem(m: Medidas, e: Estado, token: string, porMinuto: number, fimDaChegada: () => number, ate: () => number, c: Contagem, db: ReturnType<typeof criarBanco>, gestao: Aparelho, senhas: Set<string>) {
  const a = new Aparelho(ENDERECOS.totem, IP_DA_LOJA, m, "totem");
  a.cookie(COOKIE_DO_TOTEM, token);
  let ocupado = false;
  const batida = emLaco(ate, 30_000, () => a.pedir("totem POST /api/totem/batimento", "/api/totem/batimento", { corpo: {} }));
  const descanso = emLaco(fimDaChegada, 120_000, async () => {
    if (!ocupado) await a.pedir("totem GET /api/totem/cardapio", "/api/totem/cardapio");
  });
  // Chegadas: em média `porMinuto` pessoas por minuto neste totem; quem chega com o totem ocupado espera na fila.
  await esperar(sorteio(0, 60_000 / porMinuto));
  while (Date.now() < fimDaChegada()) {
    ocupado = true;
    try {
      await pessoaNoTotem(a, e, ate, c, db, gestao, senhas);
    } catch (x) {
      console.error(`totem: ${(x as Error).message}`);
    }
    ocupado = false;
    // Entre uma pessoa e outra (a pessoa leva ~45 s): em média ~1 por minuto por totem na hipótese.
    await esperar(sorteio(0, 30_000 / porMinuto));
  }
  await Promise.all([batida, descanso]);
}

/** A TV de retirada: lê a fila a cada 5 s (PAINEL_PERGUNTA_A_CADA_SEGUNDOS) e anota as senhas que aparecem prontas. */
async function umaTv(m: Medidas, token: string, ate: () => number, prontas: Set<string>) {
  const a = new Aparelho(ENDERECOS.totem, IP_DA_LOJA, m, "tv de retirada");
  a.cookie(COOKIE_DA_TV, token);
  await emLaco(ate, 5_000, async () => {
    const r = await a.pedir<{ prontos?: { senha: string }[] }>("totem GET /api/painel/fila", "/api/painel/fila");
    for (const p of r.dados?.prontos ?? []) prontas.add(p.senha);
  });
}

/**
 * (e) Totem: `HIPOTESES.totem.totens` totens e `tvs` TVs por nível, com os tokens do preparo; e um totem novo pareado PELA
 * ROTA no começo (o gerente gera o código, o aparelho troca pelo token). Com `semEquipe` (CARGA_TOTEM_JUNTO), a cozinha é a
 * do cenário que roda junto.
 */
export async function totem(ctx: Contexto, opcoes: { semEquipe?: boolean } = {}): Promise<Contagem> {
  const c: Contagem = {};
  const { estado: e, medidas: m, nivel } = ctx;
  const fimDaChegada = Date.now() + SEGUNDOS * 1000;
  let fim = fimDaChegada + SEGUNDOS_PARA_ESCOAR * 1000;
  let parar = false;
  const db = criarBanco(urlDoBancoDeCarga(), 2);
  try {
    const equipe = opcoes.semEquipe ? null : await montarEquipe({ ...ctx, nivel: Math.min(nivel, 2) }, () => fim, () => parar, new Map());
    const gestao = new Aparelho(ENDERECOS.gestao, "198.18.250.2", m, "provedor pix");
    // O pareamento pela rota (um por nível): o gerente gera o código na gestão, o aparelho manda o código. Junto com outro
    // cenário, não: o login do gerente (o segundo fator) ao mesmo tempo que o do outro cenário daria "código já usado".
    if (!opcoes.semEquipe) {
      const gerente = await atorDoCargo(db, "gerente_geral");
      const codigo = (await cadastrarTotem(db, gerente, { nome: `Totem carga rota ${nivel}x ${Date.now()}` })).codigo;
      const novo = new Aparelho(ENDERECOS.totem, IP_DA_LOJA, m, "totem novo");
      const p = await novo.pedir("totem POST /api/totem/parear", "/api/totem/parear", { corpo: { codigo } });
      c.pareadosPelaRota = p.status === 200 && novo.temCookie(COOKIE_DO_TOTEM) ? 1 : 0;
    }
    const tokens = e.totens.slice(0, HIPOTESES.totem.totens * nivel).map((t) => t.token);
    const porMinuto = HIPOTESES.totem.pedidosPorMinuto / HIPOTESES.totem.totens;
    const senhas = new Set<string>();
    const prontas = new Set<string>();
    const tvs = e.tvs.slice(0, HIPOTESES.totem.tvs * nivel).map((t) => umaTv(m, t.token, () => fim, prontas));
    await Promise.all(tokens.map((t) => umTotem(m, e, t, porMinuto, () => fimDaChegada, () => fim, c, db, gestao, senhas)));
    // Escoar: a TV continua até a cozinha terminar o que é do totem (ou o tempo de escoar acabar).
    const ate = Date.now() + SEGUNDOS_PARA_ESCOAR * 1000;
    while (Date.now() < ate && [...senhas].some((s) => !prontas.has(s))) await esperar(2_000);
    fim = Date.now();
    parar = true;
    await Promise.all(tvs);
    if (equipe) await Promise.all(equipe.fundo);
    c.totens = tokens.length;
    c.tvs = tvs.length;
    c.senhasDadas = senhas.size;
    c.senhasProntasNaTv = [...senhas].filter((s) => prontas.has(s)).length;
  } finally {
    await db.destroy();
  }
  return c;
}
