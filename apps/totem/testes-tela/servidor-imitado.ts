import { expect, type Page, type Route } from "@playwright/test";
import { precoDoCartao } from "@erp/dominio/cardapio";
import { QUANDO } from "./ajudas";

/**
 * As telas com a fonte REAL (`?fonte=servidor`) e as respostas do servidor imitadas, com as mesmas regras do servidor de
 * verdade no que a tela depende: a mesma chave devolve a mesma cobrança aberta e é recusada depois que ela acaba; cancelar
 * uma cobrança já paga é recusado. (As regras de verdade estão nos testes com o PostgreSQL.)
 */
type Cobranca = {
  id: number;
  chave: string;
  estado: "aguardando" | "pago" | "vencido" | "cancelado" | "devolvido" | "recusado" | "sem_confirmacao";
  noBanco: "aberta" | "paga";
  valor: number;
  pontos: number;
  modo: "aqui" | "levar";
  /** T5-2c: o cartão na maquininha (sem ela, o Pix). */
  forma?: "cartao";
};
const QR = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
const VENCE_EM = new Date(Date.parse(QUANDO.noite) + 15 * 60_000).toISOString();
const pedidoDe = (corpo: Record<string, unknown>) => JSON.stringify([corpo.modo, corpo.itens, corpo.premios ?? []]);
export class ServidorImitado {
  aberta = true;
  foraDoAr = false;
  /** O relógio do servidor (o do aparelho é o da página e pode estar errado). */
  agora = Date.parse(QUANDO.noite);
  /** O totem foi revogado: toda rota recusa. */
  revogado = false;
  /** A conta do app no servidor: o celular "conecta" quando o teste muda aqui; o "Sou eu" confirma e o sair apaga. */
  /** O banco não gera o Pix: o pedido foi gravado e cancelado, e a confirmação do celular já foi usada. */
  semPix = false;
  /** O estoque ocupado além da espera: recusado sem gastar nada, uma vez. */
  estoqueOcupado = false;
  /** Segura o "pagar" antes de o servidor conferir, até soltar. */
  segurarChegada: Promise<void> | null = null;
  /** O preço do Cheddar agora (o cardápio que a tela já leu não muda). */
  preco = 3000;
  conta: { primeiroNome: string; pontos: number; confirmada: boolean } | null = null;
  /**
   * O Clube da conta (só quando o teste liga): desconto de R$ 1,50 e um prêmio de 100 pontos. A confirmação do celular vale uma vez
   * só e só para o pedido em que foi pedida, como no servidor.
   */
  clube = false;
  confirmacoes: { id: string; pedido: string; subtotal: number; estado: "aguardando" | "autorizada" | "usada" | "encerrada" }[] = [];
  /** Segura a resposta do "Confirmar no celular" até soltar. */
  segurarConfirmacao: Promise<void> | null = null;
  /** Erros que o próximo "revisar" devolve, um por vez. */
  errosDaRevisao: { status: number; mensagem: string }[] = [];
  /** O cancelar não chega ao servidor. */
  cancelarSemRede = false;
  /** As próximas perguntas da situação do pagamento que ficam sem resposta. */
  falhasDaSituacao = 0;
  /** As próximas perguntas da situação do cartão (sem cancelar) que ficam sem resposta. */
  falhasDoCartao = 0;
  /** O QR do "Acompanhe" do pedido pago (decisão 0076): nulo, o servidor não dá link (sem chave, vencido). */
  acompanheQr: string | null = null;
  /** O "pagar" chega e grava, mas a resposta se perde. */
  perderPagar = false;
  /** Segura a resposta do "pagar" até soltar. */
  segurarPagar: Promise<void> | null = null;
  /** Segura a resposta do próximo "Sou eu" até soltar (a resposta é a de quem tocou). */
  segurarSouEu: Promise<void> | null = null;
  cobrancas: Cobranca[] = [];
  /** T5-2c: a maquininha ligada a este totem (o "Cartão" aparece no Pagar). */
  cartao = false;
  /** L13: o proxy responde 504 ao "Pagar com cartão" (o pedido não chegou ao servidor, ou ainda vai chegar: nada gravado agora). */
  cartao504 = false;
  /** A pessoa está pagando na maquininha: o cancelar não vale (409). */
  maquininhaSegura = false;
  /** A maquininha não reconhece mais a cobrança: o cancelar a deixa "sem confirmação" (incerta). */
  maquininhaEsquece = false;
  pedidos: { rota: string; corpo: Record<string, unknown> | null }[] = [];
  /** As batidas do totem ("estou vivo"), à parte dos outros pedidos. */
  batidas: { corpo: Record<string, unknown> | null }[] = [];

  item = {
    id: 1,
    nome: "Cheddar",
    categoria: { id: 1, nome: "Lanches", ordem: 1 },
    precoCentavos: 3000,
    situacao: "disponivel",
    voltaAs: null,
    escolhas: {
      tamanhos: [],
      combo: null,
      grupos: [{ id: 5, nome: "Extra", minimo: 0, maximo: 1, itens: [{ id: 9, nome: "Bacon", precoCentavos: 500, maximoPorItem: 1, esgotado: false }] }],
    },
    alergenicos: { conferido: true, contem: [] as string[], tracos: [] as string[], opcionais: ["leite", "gluten"] },
  };

  /** Outros itens do cardápio (A4: o "Combina com" sugere entre eles). */
  extras: Record<string, unknown>[] = [];
  /** A resposta do "Combina com" (os ids, na ordem); `null`: a rota falha (500). */
  combina: number[] | null = [];

  constructor(readonly page: Page) {}

  private beneficios(corpo: Record<string, unknown>, subtotal: number) {
    const PREMIO = { premioId: 3, nome: "Café do Clube", pontos: 100, valorCentavos: 800, disponivel: true, motivo: null };
    const premios = this.conta?.confirmada ? ((corpo.premios as unknown[] | undefined) ?? []).map(() => PREMIO) : [];
    const c = this.confirmacoes.find((x) => x.id === corpo.autorizacaoId);
    const autorizada = c?.estado === "autorizada" && c.pedido === pedidoDe(corpo);
    const semConta = !this.conta?.confirmada && !!(corpo.premios as unknown[] | undefined)?.length;
    return {
      total: subtotal - (autorizada ? 150 : 0),
      impedimentos: semConta ? ["Para trocar pontos, conecte a sua conta do Clube pelo \"Tenho o app\"."] : premios.length && !autorizada ? ["Para trocar pontos, confirme no seu celular (ou tire o prêmio do pedido)."] : [],
      // Os pontos da troca saem no Pagar e voltam se a cobrança acabar sem pagamento.
      conta: { saldo: 300 - this.cobrancas.reduce((t, c) => t + (c.estado === "aguardando" || c.estado === "pago" ? c.pontos : 0), 0), desconto: { tipo: "clube", texto: "Clube (5% no app)", centavos: 150 }, premios, disponiveis: [PREMIO], resgatePontos: premios.length * 100, autorizada, precisaConfirmar: !autorizada },
    };
  }

  chamadas = (rota: string) => this.pedidos.filter((p) => p.rota === rota).length;
  abertas = () => this.cobrancas.filter((c) => c.estado === "aguardando");
  /** O cliente paga no aplicativo do banco. `confirmar`: o aviso do provedor já chegou ao servidor. */
  pagarNoBanco({ confirmar = true } = {}) {
    const c = this.cobrancas.at(-1)!;
    c.noBanco = "paga";
    if (confirmar) c.estado = "pago";
  }

  /** `erroDoRelogio`: quanto o relógio do aparelho está à frente do servidor, em milissegundos. */
  async abrir({ erroDoRelogio = 0 } = {}) {
    await this.page.route("**/api/totem/**", (r) => this.responder(r));
    await this.page.clock.install({ time: new Date(this.agora + erroDoRelogio) });
    await this.page.goto("/?fonte=servidor");
  }

  private async responder(r: Route): Promise<void> {
    const rota = new URL(r.request().url()).pathname.replace("/api/totem/", "");
    const corpo = r.request().postData() ? (r.request().postDataJSON() as Record<string, unknown>) : null;
    // A batida (a cada 30 s) fica numa lista separada: não entra nas conferências de `pedidos` (ex.: `pedidos.at(-1)`).
    if (rota === "batimento") this.batidas.push({ corpo });
    else this.pedidos.push({ rota: rota.replace(/\d+/, "N"), corpo });
    const ok = (json: object) => r.fulfill({ json: { ...json, agora: new Date(this.agora).toISOString() } });
    const erro = (status: number, mensagem: string) => r.fulfill({ status, json: { erro: status === 429 ? "bloqueado" : "conflito", mensagem } });
    if (this.revogado) return r.fulfill({ status: 401, json: { erro: "nao_autenticado", mensagem: "Este aparelho não está pareado como totem." } });
    if (this.foraDoAr) return erro(500, "Algo deu errado. Chame o atendente, por favor.");
    if (rota === "cardapio") {
      // O preço do cartão pela mesma conta do servidor (`precoDoCartao`, decisão 0080).
      const itens = [this.item, ...this.extras].map((i) => ({ ...i, cartao: precoDoCartao(i as unknown as Parameters<typeof precoDoCartao>[0]) }));
      return ok({ loja: { aberta: this.aberta, texto: "", pagamento: true, cartao: this.cartao }, itens, nomesDosAlergenicos: { leite: "Leite", gluten: "Glúten", soja: "Soja" } });
    }
    if (rota.startsWith("combina/")) return this.combina === null ? erro(500, "Algo deu errado. Chame o atendente, por favor.") : ok({ ids: this.combina });
    if (rota === "revisar") {
      const e = this.errosDaRevisao.shift();
      if (e) return erro(e.status, e.mensagem);
      const itens = (corpo!.itens as { quantidade: number }[]).map((i) => ({ nome: "Cheddar", detalhe: [], quantidade: i.quantidade, totalCentavos: this.preco * i.quantidade, problema: null }));
      const subtotalCentavos = itens.reduce((s, i) => s + i.totalCentavos, 0);
      const doClube = this.clube ? this.beneficios(corpo!, subtotalCentavos) : null;
      const totalCentavos = doClube?.total ?? subtotalCentavos;
      return ok({
        itens,
        subtotalCentavos,
        descontoCentavos: subtotalCentavos - totalCentavos,
        totalCentavos,
        unidades: itens.length,
        previsao: { texto: "15 a 20 min", previstoPara: new Date(this.agora + 20 * 60_000).toISOString() },
        impedimentos: doClube?.impedimentos ?? [],
        podePagar: !doClube?.impedimentos.length,
        conta: this.conta?.confirmada ? { pontos: Math.floor(totalCentavos / 100), ...doClube?.conta } : null,
      });
    }
    if (rota === "pagar") {
      await this.segurarChegada;
      if (this.estoqueOcupado) {
        this.estoqueOcupado = false;
        return erro(409, "Muitos pedidos ao mesmo tempo com este item. Toque em Pagar de novo.");
      }
      let c = this.cobrancas.find((x) => x.chave === corpo!.chave);
      if (c && c.estado !== "aguardando") return erro(409, "Este pedido já foi feito. Recomece o pedido.");
      const conf = this.confirmacoes.find((x) => x.id === corpo!.autorizacaoId);
      if (!c && conf && conf.estado !== "autorizada") return erro(409, 'Esta confirmação do celular já foi usada. Toque em "Confirmar no celular" de novo. Nada foi cobrado.');
      // O servidor calcula de novo: outro preço desfaz a confirmação e recusa o total que a tela mostrou.
      const subtotal = (corpo!.itens as { quantidade: number }[]).reduce((t, i) => t + i.quantidade * this.preco, 0);
      if (!c && conf && conf.subtotal !== subtotal) return erro(409, 'A confirmação do celular não vale mais para este pedido (o pedido ou o desconto mudou). Toque em "Confirmar no celular" de novo. Nada foi cobrado.');
      const total = this.clube ? this.beneficios(corpo!, subtotal).total : subtotal;
      if (!c && total !== corpo!.totalVistoCentavos) return erro(409, `O total mudou para R$ ${(total / 100).toFixed(2).replace(".", ",")}. Confira o pedido e toque em Pagar de novo.`);
      if (!c && conf) conf.estado = "usada";
      if (!c && this.semPix) return erro(409, "Não deu para gerar o Pix agora e nada foi cobrado. Tente de novo em instantes.");
      if (!c) this.cobrancas.push((c = { id: this.cobrancas.length + 1, chave: String(corpo!.chave), estado: "aguardando", noBanco: "aberta", valor: Number(corpo!.totalVistoCentavos), pontos: 100 * ((corpo!.premios as unknown[] | undefined) ?? []).length, modo: corpo!.modo === "aqui" ? "aqui" : "levar" }));
      await this.segurarPagar;
      if (this.perderPagar) return r.abort();
      return ok({ cobrancaId: c.id, valorCentavos: corpo!.totalVistoCentavos, venceEm: VENCE_EM, qrImagem: QR });
    }
    // O cartão na maquininha (T5-2c, rotas-cartao.ts), com as mesmas regras de chave e de total do Pix.
    if (rota === "cartao/pagar") {
      if (this.cartao504) return erro(504, "Algo deu errado. Chame o atendente, por favor.");
      await this.segurarChegada;
      let c = this.cobrancas.find((x) => x.chave === corpo!.chave);
      const total = (corpo!.itens as { quantidade: number }[]).reduce((t, i) => t + i.quantidade * this.preco, 0);
      if (!c && total !== corpo!.totalVistoCentavos) return erro(409, `O total mudou para R$ ${(total / 100).toFixed(2).replace(".", ",")}. Confira o pedido e toque em Pagar de novo.`);
      if (!c) this.cobrancas.push((c = { id: this.cobrancas.length + 1, chave: String(corpo!.chave), estado: "aguardando", noBanco: "aberta", valor: total, pontos: 0, modo: corpo!.modo === "aqui" ? "aqui" : "levar", forma: "cartao" }));
      if (this.perderPagar) return r.abort();
      return ok({ forma: "cartao_presencial", cobrancaId: c.id, pedidoId: 700 + c.id, valorCentavos: c.valor, situacao: { estado: "na_maquininha", valorCentavos: c.valor, venceEm: VENCE_EM } });
    }
    const doCartao = /^cartao\/(\d+)(\/cancelar)?$/.exec(rota);
    if (doCartao) {
      const c = this.cobrancas.find((x) => x.id === Number(doCartao[1]) && x.forma === "cartao");
      if (!c) return r.fulfill({ status: 404, json: { erro: "nao_encontrado", mensagem: "Pagamento não encontrado." } });
      if (!doCartao[2] && this.falhasDoCartao > 0) {
        this.falhasDoCartao -= 1;
        return r.abort();
      }
      if (doCartao[2]) {
        if (c.estado === "pago") return erro(409, "O cartão já foi aprovado. O pedido vai para a cozinha.");
        if (c.estado === "aguardando" && this.maquininhaSegura) return erro(409, "A maquininha está terminando o pagamento e não deu para cancelar agora. Se ela cobrar, o valor volta sozinho.");
        if (c.estado === "aguardando") c.estado = this.maquininhaEsquece ? "sem_confirmacao" : "cancelado";
      }
      if (c.estado === "aguardando") return ok({ estado: "na_maquininha", valorCentavos: c.valor, venceEm: VENCE_EM });
      if (c.estado === "pago") return ok({ estado: "pago", pedidoId: 700 + c.id, senha: "048", pagoEm: QUANDO.noite, previsao: null });
      if (c.estado === "devolvido") return ok({ estado: "devolvido", pedidoId: 700 + c.id });
      return ok({ estado: c.estado });
    }
    // O "estou vivo" a cada 30 s (servidor/rotas-batimento.ts).
    if (rota === "batimento") return ok({ proximaEmSegundos: 30 });
    if (rota === "conta/confirmacao") {
      for (const x of this.confirmacoes) if (x.estado === "aguardando") x.estado = "encerrada";
      const c = { id: String(this.confirmacoes.length + 1), pedido: pedidoDe(corpo!), subtotal: (corpo!.itens as { quantidade: number }[]).reduce((t, i) => t + i.quantidade * this.preco, 0), estado: "aguardando" as const };
      this.confirmacoes.push(c);
      await this.segurarConfirmacao;
      return ok({ autorizacaoId: c.id, digitos: "47", venceEm: VENCE_EM, descontoCentavos: 150, resgatePontos: 0, totalCentavos: 0 });
    }
    if (rota.startsWith("conta/confirmacao/")) return ok({ estado: this.confirmacoes.find((x) => x.id === rota.split("/")[2])?.estado ?? "nao_existe" });
    // "Repetir o último pedido" (PR T3b parte 2c): a conta imitada não tem pedido pago anterior (o cartão não aparece).
    if (rota === "conta/repetir") return ok({ itens: [] });
    if (rota === "conta/qr") return ok({ codigoId: "7", endereco: "https://loja.exemplo/totem#x", expiraEm: VENCE_EM, qrImagem: QR });
    if (rota === "conta/sair") {
      this.conta = null;
      return ok({ desconectou: true });
    }
    if (rota === "conta/confirmar" && this.conta) {
      this.conta.confirmada = true;
      const { primeiroNome, pontos } = this.conta;
      const espera = this.segurarSouEu;
      this.segurarSouEu = null;
      if (espera) {
        await espera;
        return ok({ estado: "conectado", conta: { primeiroNome, pontos } });
      }
    }
    if (rota === "conta" || rota === "conta/confirmar") {
      const c = this.conta;
      if (!c) return ok(new URL(r.request().url()).searchParams.get("codigo") ? { estado: "aguardando", expiraEm: VENCE_EM } : { estado: "livre", fim: null });
      return ok(c.confirmada ? { estado: "conectado", conta: { primeiroNome: c.primeiroNome, pontos: c.pontos } } : { estado: "confirmar", primeiroNome: c.primeiroNome });
    }
    // A última cobrança do totem (H275), como o servidor: a aberta mais recente; senão a última de todas, se acabou com pagamento.
    if (rota === "ultima") {
      const ultima = this.cobrancas.at(-1);
      const c = this.cobrancas.findLast((x) => x.estado === "aguardando") ?? (ultima && (ultima.estado === "pago" || ultima.estado === "devolvido") ? ultima : undefined);
      // A forma vem junto (T5-2c), e o cartão na maquininha com o bloqueio.
      const forma = c?.forma ?? "pix";
      const bloqueio = c?.forma === "cartao" && c.estado === "aguardando" ? "Há um pagamento no cartão em andamento neste totem: termine na maquininha ou chame o atendente." : null;
      return ok(c ? { cobrancaId: c.id, modo: c.modo, venceEm: VENCE_EM, forma, bloqueio } : { cobrancaId: null, modo: null, venceEm: null, forma: null, bloqueio: null });
    }
    if (rota === "pagamento/procurar") {
      const achada = this.cobrancas.find((x) => x.chave === corpo!.chave);
      return ok(achada ? { cobrancaId: achada.id, forma: achada.forma ?? "pix", modo: achada.modo, venceEm: VENCE_EM } : { cobrancaId: null, forma: null, modo: null, venceEm: null });
    }
    // O QR do "Acompanhe" (decisão 0076, adendo do totem): só da cobrança paga, como o servidor.
    const acompanhe = /^pagamento\/(\d+)\/acompanhe$/.exec(rota);
    if (acompanhe) return ok({ qrImagem: this.cobrancas.find((x) => x.id === Number(acompanhe[1]))?.estado === "pago" ? this.acompanheQr : null });
    const [, id, acao] = /^pagamento\/(\d+)(\/cancelar)?$/.exec(rota)!;
    const c = this.cobrancas.find((x) => x.id === Number(id))!;
    // As rotas do Pix não respondem pela cobrança do cartão (L2).
    if (c.forma === "cartao") return r.fulfill({ status: 404, json: { erro: "nao_encontrado", mensagem: "Cobrança não encontrada." } });
    if (acao) {
      if (this.cancelarSemRede) return r.abort();
      if (c.noBanco === "paga") return erro(409, "O Pix deste pedido já foi pago: o pedido vai para a cozinha. Aguarde a confirmação na tela.");
      if (c.estado === "aguardando") c.estado = "cancelado";
    }
    if (!acao && this.falhasDaSituacao > 0) {
      this.falhasDaSituacao -= 1;
      return r.abort();
    }
    if (c.estado === "pago") return ok({ estado: "pago", pedidoId: 700 + c.id, senha: "047", pagoEm: QUANDO.noite, previsao: null });
    if (c.estado === "devolvido") return ok({ estado: "devolvido", pedidoId: 700 + c.id });
    if (c.estado === "aguardando")
      return ok({ estado: "aguardando", valorCentavos: c.valor, copiaECola: "PIX", venceEm: VENCE_EM, ...(new URL(r.request().url()).searchParams.get("qr") === "1" ? { qrImagem: QR } : {}) });
    return ok({ estado: c.estado });
  }

  /** O modo quiosque reinicia e apaga o armazenamento da página (o cookie do pareamento fica; H275). */
  async apagarEReiniciar() {
    await this.page.evaluate(() => window.localStorage.clear());
    await this.reiniciar();
  }
  /** O totem reinicia: a página abre de novo, e do aparelho só fica o que ele guardou. */
  async reiniciar() {
    await this.page.goto("/?fonte=servidor");
    await expect(this.page.locator(".totem[data-tela]")).toBeVisible();
  }

  /** Do descanso até a tela do Pix (para levar). */
  async irAoPix() {
    await this.irAoPagamento();
    await this.page.getByRole("button", { name: /^Pix/ }).click();
    if (!this.segurarPagar) await expect(this.tela("Pague com Pix")).toBeVisible();
  }
  async irAoPagamento() {
    const { page } = this;
    await this.irAoProduto();
    await page.getByRole("button", { name: /^Adicionar · / }).click();
    await page.getByRole("button", { name: /Ver pedido/ }).click();
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByRole("button", { name: "Pular, só a senha" }).click();
    await expect(this.tela("Como você quer pagar?")).toBeVisible();
  }
  async irAoProduto() {
    const { page } = this;
    await page.getByRole("button", { name: "Toque para começar o seu pedido" }).click();
    await page.getByRole("button", { name: /^Levar/ }).click();
    await page.locator(".produto", { hasText: "Cheddar" }).first().click();
    await expect(this.tela("Cheddar")).toBeVisible();
  }
  tela = (titulo: string) => this.page.getByRole("heading", { level: 1, name: titulo });
  /** Passa o tempo da tela (consultas de 2 em 2 s), esperando as respostas de verdade no caminho. */
  async passar(ms: number) {
    for (let t = 0; t < ms; t += 1_000) {
      await this.page.clock.runFor(1_000);
      await this.page.waitForTimeout(20);
    }
  }
}
