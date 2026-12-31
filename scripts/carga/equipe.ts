/**
 * A equipe da loja durante a carga: cada pessoa é um aparelho (Android da empresa, um login por funcionário) que entra
 * pela tela de login e consulta o servidor no ritmo da tela de verdade. Robôs simples: o tablet da cozinha inicia e marca
 * pronto, o do elevador envia, o atendente entrega, o caixa marca Pago (só o caixa marca Pago).
 */
import { ENDERECOS, SENHA } from "./config";
import { Aparelho, chave, emLaco, esperar, ipFicticio, sorteio, type Medidas } from "./medidas";
import type { Estado } from "./preparar";

export type Contexto = { estado: Estado; medidas: Medidas; nivel: number };

export async function entrar(m: Medidas, login: string): Promise<Aparelho> {
  const a = new Aparelho(ENDERECOS.gestao, ipFicticio(), m, login);
  const r = await a.pedir("gestao POST /api/sessao", "/api/sessao", { corpo: { login, senha: SENHA } });
  if (r.status !== 200) throw new Error(`login de ${login} falhou: ${r.status} ${r.texto.slice(0, 200)}`);
  return a;
}

type Cartao = { ticketId: number; pedidoId: number; area: string; itens: { id: number; situacao: string; desde: string; quantidade: number }[] };

/** Um tablet da cozinha (ou o da cafeteria, ou o do elevador), a cada 2 s, como a tela Producao.tsx. */
export function tablet(m: Medidas, e: Estado["estacoes"][number], ate: () => number, parar: () => boolean, preparoMs: number): Promise<void> {
  const a = new Aparelho(ENDERECOS.gestao, ipFicticio(), m, `tablet ${e.nome} ${e.conjunto}`);
  // Com NODE_ENV=production (next start) o cookie tem o prefixo __Host-; mandar os dois nomes serve aos dois modos.
  a.cookie("__Host-erp_estacao", e.token);
  a.cookie("erp_estacao", e.token);
  const confirmados = new Set<number>();
  return emLaco(ate, 2_000, async () => {
    const r = await a.pedir<{ tela: string; cartoes: Cartao[] }>("gestao GET /api/estacao/producao", "/api/estacao/producao");
    if (!r.dados) return;
    const cartoes = r.dados.cartoes;
    if (r.dados.tela !== "elevador") {
      const novos = [...new Set(cartoes.map((c) => c.ticketId))].filter((id) => !confirmados.has(id)).slice(0, 50);
      if (novos.length) {
        const c = await a.pedir<{ confirmados: number[] }>("gestao POST /api/estacao/tickets/recebidos", "/api/estacao/tickets/recebidos", { corpo: { ticketIds: novos } });
        for (const id of c.dados?.confirmados ?? []) confirmados.add(id);
      }
    }
    if (r.dados.tela === "geral") return; // a tela Geral só mostra (e o gargalo)
    if (r.dados.tela === "elevador") {
      // Envia pelo elevador o pedido com tudo da cozinha pronto.
      for (const c of cartoes) {
        if (c.itens.length && c.itens.every((i) => i.situacao === "pronto"))
          await a.pedir("gestao POST /api/estacao/producao/enviar", "/api/estacao/producao/enviar", { corpo: { pedidoId: c.pedidoId } });
      }
      return;
    }
    const agora = Date.now();
    const iniciar = cartoes.flatMap((c) => c.itens.filter((i) => i.situacao === "novo").map((i) => i.id)).slice(0, 20);
    const prontos = cartoes.flatMap((c) => c.itens.filter((i) => i.situacao === "preparo" && agora - Date.parse(i.desde) > preparoMs).map((i) => i.id)).slice(0, 20);
    if (iniciar.length) await a.pedir("gestao POST /api/estacao/producao/tocar", "/api/estacao/producao/tocar", { corpo: { ticketItemIds: iniciar, para: "preparo" } });
    if (prontos.length) await a.pedir("gestao POST /api/estacao/producao/tocar", "/api/estacao/producao/tocar", { corpo: { ticketItemIds: prontos, para: "pronto" } });
  }, parar);
}

/** O que o aparelho do atendente consulta sozinho: a lista "Meus pedidos" (15 s) e as retiradas prontas (3 s). */
export function atendenteDeFundo(a: Aparelho, ate: () => number, parar: () => boolean): Promise<void>[] {
  return [
    emLaco(ate, 15_000, () => a.pedir("gestao GET /api/pedidos", "/api/pedidos"), parar),
    emLaco(ate, 3_000, () => a.pedir("gestao GET /api/retiradas", "/api/retiradas"), parar),
  ];
}

/** O gerente com a central de alertas aberta (30 s). */
export function gerenteDeFundo(a: Aparelho, ate: () => number, parar: () => boolean): Promise<void> {
  return emLaco(ate, 30_000, () => a.pedir("gestao GET /api/avisos/central", "/api/avisos/central"), parar);
}

type ContaNoPainel = { pedidoId: number; situacao: string; saldoCentavos: number; totalCentavos: number };

/**
 * O caixa: o painel de contas (a tela real consulta a cada 15 s; aqui 5 s, porque a comanda inteira dura minutos e não
 * uma hora) e o Pago das contas que o cliente veio pagar (`paraPagar`). Cada caixa cuida das contas do seu "lado" (pedidoId % n). 10% das
 * vezes repete o mesmo Pago com a mesma chave (toque duplo / internet que caiu): tem de valer uma vez só.
 */
export function caixa(a: Aparelho, i: number, n: number, ate: () => number, parar: () => boolean, pagos: Map<number, number>, paraPagar: Set<number>): Promise<void> {
  const emAndamento = new Set<number>();
  // O turno do caixa, como a tela manda (a API exige; revisão do PR 784). Lido uma vez, quando ainda não se sabe.
  let turno: number | null = null;
  return emLaco(ate, 5_000, async () => {
    if (turno === null) turno = (await a.pedir<{ sessao: { id: number } | null }>("gestao GET /api/caixa", "/api/caixa")).dados?.sessao?.id ?? null;
    const r = await a.pedir<ContaNoPainel[]>("gestao GET /api/caixa/contas", "/api/caixa/contas");
    for (const c of r.dados ?? []) {
      if (c.pedidoId % n !== i || emAndamento.has(c.pedidoId)) continue;
      // Só a conta que o cliente veio pagar (o atendente pediu a conta, ou o balcão terminou de entregar).
      if (!paraPagar.has(c.pedidoId)) continue;
      if (c.situacao !== "conta_pedida" && c.situacao !== "aguardando_pagamento") continue;
      emAndamento.add(c.pedidoId);
      try {
        const conta = await a.pedir<{ saldoCentavos: number; naoEnviados: number }>("gestao GET /api/caixa/conta", `/api/caixa/conta?id=${c.pedidoId}`);
        if (!conta.dados || conta.dados.saldoCentavos <= 0 || conta.dados.naoEnviados > 0) continue;
        const corpo = { pedidoId: c.pedidoId, forma: "pix", valorCentavos: conta.dados.saldoCentavos, chave: chave("carga-pago"), ...(turno !== null ? { turno } : {}) };
        const p = await a.pedir("gestao POST /api/caixa/receber", "/api/caixa/receber", { corpo });
        if (p.status === 200) {
          pagos.set(c.pedidoId, (pagos.get(c.pedidoId) ?? 0) + 1);
          paraPagar.delete(c.pedidoId);
        }
        if (Math.random() < 0.1) await a.pedir("gestao POST /api/caixa/receber (repetido)", "/api/caixa/receber", { corpo });
      } finally {
        emAndamento.delete(c.pedidoId);
      }
    }
  }, parar);
}

type Rodada = { id: number; estado: string; entregue: boolean; previsao: { pronta: boolean } | null; itens: { id: number }[] };
export type Comanda = { id: number; fechado: boolean; rodadas: Rodada[] };

/** O atendente espera a rodada ficar pronta (olhando a comanda a cada 3 s) e marca Entregue. */
export async function entregarQuandoPronta(a: Aparelho, pedidoId: number, rodadaId: number, ate: () => number): Promise<boolean> {
  while (Date.now() < ate()) {
    const c = await a.pedir<Comanda>("gestao GET /api/pedidos/comanda", `/api/pedidos/comanda?id=${pedidoId}`, { esperados: [200, 404] });
    const r = c.dados?.rodadas?.find((x) => x.id === rodadaId);
    if (r && r.estado === "enviada" && (r.previsao === null || r.previsao.pronta)) {
      const e = await a.pedir("gestao POST /api/pedidos/entregue", "/api/pedidos/entregue", { corpo: { pedidoId, rodadaId } });
      return e.status === 200;
    }
    await esperar(3_000);
  }
  return false;
}

/** Depois do pedir a conta, o atendente acompanha até o caixa fechar (a comanda some para quem só lança). */
export async function esperarFechar(a: Aparelho, pedidoId: number, ate: () => number): Promise<boolean> {
  while (Date.now() < ate()) {
    const c = await a.pedir<Comanda>("gestao GET /api/pedidos/comanda", `/api/pedidos/comanda?id=${pedidoId}`, { esperados: [200, 404] });
    if (c.status === 404 || c.dados?.fechado) return true;
    await esperar(sorteio(3_000, 5_000));
  }
  return false;
}
