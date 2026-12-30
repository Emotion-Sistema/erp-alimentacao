/**
 * Fonte FICTÍCIA do totem: imita o servidor só para ver e testar as telas. Não fala com banco, provedor de pagamento nem
 * API nenhuma; não grava nada. Os preços e a conta aqui são de EXEMPLO (na fonte real, quem confere é o servidor).
 *
 * Para revisar as telas (só nesta fonte; a real ignora):
 *  - `?horario=manha|almoco|tarde|noite` troca o turno (sem isso, vale o relógio);
 *  - `?simular=cheia` liga "cozinha cheia"; `semrede` mostra o totem fora do ar; `pixvence` nunca paga (o Pix vence em
 *    15 min); `devolucao` simula "pago, mas um item acabou"; `semmesas` simula a unidade sem mesas nem bancada (o
 *    "Comer aqui" não pergunta o lugar, H90). Dá para juntar: `?simular=cheia,pixvence`.
 * Lugares de exemplo: mesas 1 a 11 (a 9 é o Mesão) e a bancada, como o mapa padrão da loja (H97).
 * O Pix de exemplo é "pago" sozinho 9 segundos depois de gerado.
 * A conta do app (PR T3b): o QR de exemplo "conecta" sozinho 6 segundos depois de gerado, como Ana, 320 pontos, e espera o
 * "Sou eu" no totem (H78; sem ele em 2 minutos, acaba sozinha). Para revisar:
 * `appvence` (ninguém aponta a câmera: o QR vence em 2 min), `semclube` (a conta não é do Clube: sem pontos) e
 * `celularsai` (a pessoa toca "Desconectar" no celular 20 s depois de conectar) e `qrperdido` (o celular conecta, mas a tela
 * não fica sabendo: para ver o totem assumir a conta quando pede outro QR, B4 da revisão do PR 442) e `soueulento` (o "Sou eu"
 * demora 5 s para responder).
 * O cartão na maquininha (T5-2c): `cartao` mostra o "Cartão" no Pagar e a maquininha de exemplo aprova 9 segundos depois;
 * `cartaorecusa` (recusa), `cartaoincerto` (não confirma nem nega: "sem confirmação") e `cartaosegura` (o Cancelar não vale,
 * como a maquininha com o cliente pagando nela). Os três também mostram o "Cartão". Sem nenhum deles, só o Pix (H10).
 * `pixincerto`: o Pix que o banco disse pago e não confirmou no prazo (revisão do PR 744): "Não conseguimos confirmar o pagamento".
 * O desconto e a troca (PR T3b parte 2b): com a conta de exemplo confirmada e do Clube, o desconto do Clube (5% no app) e um
 * prêmio de exemplo ("Café coado do Clube", 100 pontos). "Confirmar no celular" mostra os números 47, e o celular de exemplo
 * "confirma" sozinho 6 segundos depois (como o QR).
 */
import { sugestoesSemSobremesa } from "./sugestoes";
import {
  CATEGORIAS_FICTICIAS,
  COMBINA_FICTICIO,
  DESCANSO_FICTICIO,
  FOTO,
  GRUPOS_DA_TORTA,
  GRUPOS_DO_EXECUTIVO,
  MESAS_FICTICIAS,
  ORDEM_POR_TURNO,
  PRODUTOS_FICTICIOS,
  type ProdutoFicticio,
} from "./dados-ficticios";
import type {
  BeneficiosDaConta,
  CardapioDoTotem,
  ConfirmacaoNoTotem,
  EstadoDaConfirmacao,
  ContaNoTotem,
  CobrancaNoCartao,
  CobrancaPix,
  Descanso,
  FonteDoTotem,
  GrupoDeOpcoes,
  ItemParaRepetir,
  LugaresDaUnidade,
  MesaDoTotem,
  PedidoDoTotem,
  PrevisaoDaCozinha,
  ProdutoDoTotem,
  MotivoParaDesconectar,
  QrDaConta,
  RevisaoDoPedido,
  SituacaoDaConta,
  SituacaoDoPagamento,
  SituacaoDoTotem,
  Turno,
} from "./tipos";
import { turnoDoRelogio } from "./turno";

export { turnoDoRelogio } from "./turno";

export type OpcoesDaFonteFicticia = {
  turno?: Turno | null;
  cozinhaCheia?: boolean;
  semRede?: boolean;
  pixVence?: boolean;
  devolucao?: boolean;
  /** H90: a unidade sem mesas nem bancada (o totem não pergunta o lugar). */
  semMesas?: boolean;
  /** Segundos até o Pix de exemplo ser "pago". */
  segundosAtePagar?: number;
  /** Conta do app: ninguém conecta (o QR vence), a conta não é do Clube, o celular desconecta depois de 20 s. */
  appVence?: boolean;
  semClube?: boolean;
  celularSai?: boolean;
  qrPerdido?: boolean;
  souEuLento?: boolean;
  /** O Pix de exemplo acaba "sem confirmação" (revisão do PR 744). */
  pixIncerto?: boolean;
  /** T5-2c: a maquininha de exemplo (sem ela, o totem só tem o Pix). */
  cartao?: "aprova" | "recusa" | "incerto" | "segura" | null;
  /** Segundos até o QR de exemplo "conectar". */
  segundosAteConectar?: number;
  /** Relógio (os testes de tela controlam o do navegador). */
  agora?: () => number;
};

const TURNOS: Turno[] = ["manha", "almoco", "tarde", "noite"];
export const ehTurno = (v: unknown): v is Turno => typeof v === "string" && (TURNOS as string[]).includes(v);

/** Lê as opções de revisão do endereço da página (só a fonte fictícia usa). */
export function opcoesDoEndereco(busca: string): OpcoesDaFonteFicticia {
  const p = new URLSearchParams(busca);
  const horario = p.get("horario");
  const simular = new Set((p.get("simular") ?? "").split(",").map((s) => s.trim()));
  return {
    turno: ehTurno(horario) ? horario : null,
    cozinhaCheia: simular.has("cheia"),
    semRede: simular.has("semrede"),
    pixVence: simular.has("pixvence"),
    pixIncerto: simular.has("pixincerto"),
    devolucao: simular.has("devolucao"),
    semMesas: simular.has("semmesas"),
    appVence: simular.has("appvence"),
    semClube: simular.has("semclube"),
    celularSai: simular.has("celularsai"),
    qrPerdido: simular.has("qrperdido"),
    souEuLento: simular.has("soueulento"),
    cartao: simular.has("cartaorecusa") ? "recusa" : simular.has("cartaoincerto") ? "incerto" : simular.has("cartaosegura") ? "segura" : simular.has("cartao") ? "aprova" : null,
  };
}

const QUINZE_MIN_MS = 15 * 60 * 1000;
/** H245: a maquininha espera o cartão por 3 minutos (o prazo do banco, na fonte real). */
const TRES_MIN_MS = 3 * 60 * 1000;
/** H11: o QR da conta vale 2 minutos. */
const QR_VALE_MS = 2 * 60 * 1000;
const CELULAR_SAI_MS = 20_000;
/** PR T3b parte 2b: o celular de exemplo digita os 2 números 6 segundos depois de o totem pedir. */
const CONFIRMA_EM_MS = 6_000;
/** A pessoa de exemplo (protótipo): só o primeiro nome e os pontos (H15). */
const CONTA_DE_EXEMPLO: ContaNoTotem = { primeiroNome: "Ana", pontos: 320 };
/** O prêmio de exemplo (PR T3b parte 2b). */
const PREMIO_DE_EXEMPLO = { premioId: 1, nome: "Café coado do Clube", pontos: 100, valorCentavos: 700, disponivel: true, motivo: null };

/**
 * Só na fonte fictícia, para os testes de tela conferirem POR QUE a tela desconectou (H16): cada pedido de desconectar, na
 * ordem, com a conta que estava ligada ("conta") ou só o QR aberto ("qr").
 */
export type RegistroDaFonteFicticia = { desconexoes: { motivo: MotivoParaDesconectar; havia: "conta" | "qr" | "nada" }[] };
declare global {
  var __totemFicticio: RegistroDaFonteFicticia | undefined;
}

export function criarFonteFicticia(o: OpcoesDaFonteFicticia = {}): FonteDoTotem {
  const agora = o.agora ?? (() => Date.now());
  const segundosAtePagar = o.segundosAtePagar ?? 9;
  const cobrancas = new Map<string, { criadaEm: number; cancelada: boolean; mesa: PedidoDoTotem["mesa"]; pago?: SituacaoDoPagamento }>();
  /** Este pedido teve um cartão de exemplo "sem confirmação" (só zerar o pedido apaga). */
  let semConfirmacao = false;
  /** Os pagamentos no cartão de exemplo (T5-2c). */
  const cartoes = new Map<string, { criadaEm: number; cancelada: boolean; mesa: PedidoDoTotem["mesa"]; pago?: SituacaoDoPagamento }>();
  /** Como o cartão de exemplo acabou (nulo: ainda na maquininha), pela opção do endereço e pelo relógio. */
  const fimDoCartao = (id: string): "pago" | "vencido" | "recusado" | "sem_confirmacao" | null => {
    const c = cartoes.get(id);
    if (!c || c.cancelada) return "vencido";
    if (c.pago) return "pago";
    const passou = agora() - c.criadaEm;
    if (o.cartao === "segura") return passou >= TRES_MIN_MS ? "vencido" : null;
    if (passou < segundosAtePagar * 1000) return null;
    return o.cartao === "recusa" ? "recusado" : o.cartao === "incerto" ? "sem_confirmacao" : "pago";
  };
  const mesas: MesaDoTotem[] = o.semMesas ? [] : MESAS_FICTICIAS.map((m) => ({ ...m }));
  const temBancada = !o.semMesas;
  const lugarExiste = (l: PedidoDoTotem["mesa"]) => (l === "bancada" ? temBancada : mesas.some((m) => m.numero === l));
  let numero = 0;
  let senha = 46;
  let qr: { id: string; criadoEm: number } | null = null;
  let conectada: { em: number; confirmada: boolean } | null = null;
  /** O "Chamar atendente" aberto (como o do servidor, migração 0163). */
  let chamadoEm: number | null = null;
  let fimDaConta: "vencido" | "desconectado" | null = null;
  let confirmacoes = 0;
  let confirmacao: { id: string; em: number; chave: string } | null = null;
  const chaveDoPedido = (p: PedidoDoTotem) => JSON.stringify([p.itens, p.premios ?? []]);
  const segundosAteConectar = o.segundosAteConectar ?? 6;
  const registro: RegistroDaFonteFicticia = { desconexoes: [] };
  globalThis.__totemFicticio = registro;

  const turnoAgora = (): Turno => o.turno ?? turnoDoRelogio(new Date(agora()));
  const previsao = (): PrevisaoDaCozinha => (o.cozinhaCheia ? { faixa: "30 a 40 min", minutos: 35 } : { faixa: "15 a 20 min", minutos: 18 });
  const avisoDeHorario = (cat: string, turno: Turno) =>
    cat !== "almoco" || turno === "almoco" ? null : turno === "manha" ? "Começa às 11h" : "Volta amanhã às 11h";
  const grupos = (p: ProdutoFicticio): GrupoDeOpcoes[] => (p.tipo === "executivo" ? GRUPOS_DO_EXECUTIVO : p.tipo === "torta" ? GRUPOS_DA_TORTA : []);

  function produto(p: ProdutoFicticio, turno: Turno): ProdutoDoTotem {
    const aviso = avisoDeHorario(p.cat, turno);
    return {
      id: p.id,
      categoriaId: p.cat,
      nome: p.nome,
      descricao: p.desc,
      precoCentavos: p.preco,
      // Os dados de exemplo já trazem o preço do cartão como o cardápio mostra (o "a partir de" marcado à mão).
      precoNoCartaoCentavos: p.preco,
      aPartirDe: !!p.aPartir,
      foto: p.foto ? FOTO(p.foto) : null,
      situacao: aviso ? "fora_do_horario" : p.esgotado ? "esgotado" : "a_venda",
      avisoDeHorario: aviso,
      selo: p.selo ?? null,
      demoraMais: !!o.cozinhaCheia && !!p.longo,
      alergenos: { conferido: p.conferido ?? true, contem: p.contem, tracos: [], opcionais: p.opcionais ?? [], vegetariano: !!p.veg },
      grupos: grupos(p),
      podeTirar: p.tirar ?? [],
    };
  }
  const achar = (id: number) => PRODUTOS_FICTICIOS.find((p) => p.id === id);

  function revisarAgora(pedido: PedidoDoTotem): RevisaoDoPedido {
    const turno = turnoAgora();
    const linhas = pedido.itens.map((it) => {
      const p = achar(it.produtoId);
      if (!p || it.quantidade < 1) return { nome: "Item indisponível", detalhe: "", foto: null, quantidade: 0, totalCentavos: 0, aVenda: false };
      const gs = grupos(p);
      let base = p.preco;
      let extra = 0;
      const nomes: string[] = [];
      for (const g of gs)
        for (const oId of it.opcoes) {
          const opcao = g.opcoes.find((x) => x.id === oId);
          if (!opcao) continue;
          nomes.push(g.id === "acompanhar" ? `com ${opcao.nome.toLowerCase()}` : opcao.nome);
          if (g.definePreco) base = opcao.precoCentavos;
          else extra += opcao.precoCentavos;
        }
      const detalhe = [...nomes, ...it.sem.map((s) => `sem ${s.toLowerCase()}`), ...(it.observacao ? [`“${it.observacao}”`] : [])].join(" · ");
      return { nome: p.nome, detalhe, foto: p.foto ? FOTO(p.foto) : null, quantidade: it.quantidade, totalCentavos: (base + extra) * it.quantidade, aVenda: produto(p, turno).situacao === "a_venda" };
    });
    const subtotalCentavos = linhas.reduce((s, l) => s + l.totalCentavos, 0);
    const quantidadeDeItens = linhas.reduce((s, l) => s + l.quantidade, 0);
    // O desconto e a troca de exemplo (PR T3b parte 2b): só com a conta confirmada e do Clube; entram com a confirmação.
    const doClube = !!conectada?.confirmada && !o.semClube;
    const premios = doClube ? (pedido.premios ?? []).map(() => ({ ...PREMIO_DE_EXEMPLO })) : [];
    const desconto = doClube && subtotalCentavos > 0 ? { texto: "Clube E-MOTION (5% no app)", centavos: Math.floor((subtotalCentavos * 5) / 100) } : null;
    const autorizada = doClube && !!pedido.autorizacaoId && pedido.autorizacaoId === confirmacao?.id && confirmacao.chave === chaveDoPedido(pedido) && agora() - confirmacao.em >= CONFIRMA_EM_MS;
    const descontoCentavos = autorizada && desconto ? desconto.centavos : 0;
    const totalCentavos = subtotalCentavos - descontoCentavos;
    const beneficios: BeneficiosDaConta | null = conectada?.confirmada
      ? {
          desconto,
          premios,
          disponiveis: doClube ? [{ ...PREMIO_DE_EXEMPLO }] : [],
          saldo: doClube ? CONTA_DE_EXEMPLO.pontos : null,
          resgatePontos: premios.reduce((t, p) => t + p.pontos, 0),
          autorizada,
          precisaConfirmar: (!!desconto || premios.length > 0) && !autorizada,
        }
      : null;
    const avisos = premios.length && !autorizada ? ["Para trocar pontos, confirme no seu celular (ou tire o prêmio do pedido)."] : [];
    return {
      linhas: linhas.map(({ aVenda: _aVenda, ...l }) => l),
      avisos,
      totalCentavos,
      quantidadeDeItens: quantidadeDeItens + premios.length,
      previsao: previsao(),
      podePagar: quantidadeDeItens > 0 && linhas.every((l) => l.aVenda) && avisos.length === 0,
      // A conta de exemplo (H14): 1 ponto por real inteiro, só confirmada e do Clube.
      pontos: conectada?.confirmada ? (o.semClube ? 0 : Math.floor(totalCentavos / 100)) : null,
      subtotalCentavos,
      descontoCentavos,
      beneficios,
    };
  }

  return {
    ficticia: true,

    async situacao(): Promise<SituacaoDoTotem> {
      return { noAr: !o.semRede, turno: turnoAgora(), cozinhaCheia: !!o.cozinhaCheia, previsao: previsao(), formasDePagar: o.cartao ? ["pix", "cartao"] : ["pix"] };
    },

    async descanso(turno: Turno): Promise<Descanso> {
      const d = DESCANSO_FICTICIO[turno];
      const fotos = d.ids.flatMap((id) => {
        const p = achar(id);
        return p?.foto ? [{ foto: FOTO(p.foto), nome: p.nome, precoCentavos: p.preco, aPartirDe: !!p.aPartir }] : [];
      });
      return { titulo: d.titulo, fotos };
    },

    async cardapio(turno: Turno): Promise<CardapioDoTotem> {
      const categorias = ORDEM_POR_TURNO[turno].flatMap((id) => {
        const c = CATEGORIAS_FICTICIAS.find((x) => x.id === id);
        return c ? [{ ...c, avisoDeHorario: avisoDeHorario(c.id, turno) }] : [];
      });
      const produtos = PRODUTOS_FICTICIOS.map((p) => produto(p, turno));
      const atalhos =
        turno === "almoco"
          ? [
              { titulo: "Prato do dia", subtitulo: "Strogonoff de frango", produtoId: 10 },
              { titulo: "Monte seu executivo", subtitulo: "Do seu jeito", produtoId: 11 },
            ]
          : [];
      return { categorias, produtos, atalhos };
    },

    async combinaCom(produtoId: number, turno: Turno): Promise<number[]> {
      // Sobremesa nunca é sugerida, nem a mais pedida junto (adendo de 26/12/2026 da 0066): sai antes de contar as 3.
      const candidatos = COMBINA_FICTICIO.map(achar).filter((p): p is ProdutoFicticio => !!p && p.id !== produtoId && !avisoDeHorario(p.cat, turno));
      const lista = sugestoesSemSobremesa(candidatos, (p) => CATEGORIAS_FICTICIAS.find((c) => c.id === p.cat)?.nome);
      const leve = lista.filter((p) => p.leve).slice(0, 1);
      return [...lista.filter((p) => !p.leve).slice(0, 3 - leve.length), ...leve].map((p) => p.id);
    },

    async mesasDaUnidade(): Promise<LugaresDaUnidade> {
      return { mesas: mesas.map((m) => ({ ...m })), bancada: temBancada };
    },

    async revisar(pedido: PedidoDoTotem): Promise<RevisaoDoPedido> {
      return revisarAgora(pedido);
    },

    async pagarComPix(pedido: PedidoDoTotem, totalVistoCentavos: number): Promise<CobrancaPix> {
      // Como o servidor (H298): com um cartão ainda na maquininha, o Pix não sai.
      if ([...cartoes.keys()].some((id) => fimDoCartao(id) === null)) throw new Error("Há um pagamento no cartão em andamento neste totem: termine na maquininha ou chame o atendente.");
      const r = revisarAgora(pedido);
      if (!r.podePagar) throw new Error("Pedido vazio ou com item fora de venda.");
      if (r.totalCentavos !== totalVistoCentavos) throw new Error("O total mudou. Confira o pedido de novo.");
      // H90/H97 (o servidor fará o mesmo no PR do banco): no Comer aqui, a mesa ou a bancada precisa existir na unidade; no
      // Levar, não vai lugar.
      const mesa = pedido.modo === "aqui" ? pedido.mesa : null;
      const temLugares = mesas.length > 0 || temBancada;
      if (pedido.modo === "aqui" && temLugares && !lugarExiste(mesa)) throw new Error("Escolha a sua mesa de novo.");
      numero += 1;
      const id = `ficticio-${numero}`;
      const criadaEm = agora();
      cobrancas.set(id, { criadaEm, cancelada: false, mesa });
      return { id, valorCentavos: r.totalCentavos, venceEm: new Date(criadaEm + QUINZE_MIN_MS).toISOString(), qrImagem: null };
    },

    async situacaoDoPagamento(cobrancaId: string): Promise<SituacaoDoPagamento> {
      const c = cobrancas.get(cobrancaId);
      if (!c || c.cancelada) return { estado: "vencido" };
      const passou = agora() - c.criadaEm;
      if (o.pixVence) return passou >= QUINZE_MIN_MS ? { estado: "vencido" } : { estado: "aguardando" };
      if (passou < segundosAtePagar * 1000) return { estado: "aguardando" };
      if (o.pixIncerto) {
        semConfirmacao = true;
        return { estado: "sem_confirmacao", forma: "pix" };
      }
      if (o.devolucao) return { estado: "devolvido", numero: "D-1042" };
      // Uma senha por pagamento: perguntar de novo devolve a mesma resposta.
      if (!c.pago) {
        senha += 1;
        c.pago = {
          estado: "pago",
          senha: String(senha).padStart(3, "0"),
          previsao: previsao(),
          pagoEm: new Date(agora()).toISOString(),
          comprovante: { notaQr: null, acompanharQr: null },
          mesa: c.mesa,
        };
      }
      return c.pago;
    },

    async cancelar(cobrancaId: string | null): Promise<void> {
      const c = cobrancaId ? cobrancas.get(cobrancaId) : undefined;
      if (c) c.cancelada = true;
    },

    async pagarComCartao(pedido: PedidoDoTotem, totalVistoCentavos: number): Promise<CobrancaNoCartao> {
      if (!o.cartao) throw new Error("O cartão não está disponível neste totem agora. Pague com Pix ou no caixa.");
      const r = revisarAgora(pedido);
      if (!r.podePagar) throw new Error("Pedido vazio ou com item fora de venda.");
      if (r.totalCentavos !== totalVistoCentavos) throw new Error("O total mudou. Confira o pedido de novo.");
      const mesa = pedido.modo === "aqui" ? pedido.mesa : null;
      const temLugares = mesas.length > 0 || temBancada;
      if (pedido.modo === "aqui" && temLugares && !lugarExiste(mesa)) throw new Error("Escolha a sua mesa de novo.");
      numero += 1;
      const id = `cartao-ficticio-${numero}`;
      const criadaEm = agora();
      cartoes.set(id, { criadaEm, cancelada: false, mesa });
      return { forma: "cartao", id, valorCentavos: r.totalCentavos, venceEm: new Date(criadaEm + TRES_MIN_MS).toISOString() };
    },

    async situacaoDoCartao(cobrancaId: string): Promise<SituacaoDoPagamento> {
      const c = cartoes.get(cobrancaId);
      const fim = fimDoCartao(cobrancaId);
      if (!c || fim === null) return { estado: "aguardando" };
      if (fim === "sem_confirmacao") semConfirmacao = true;
      if (fim !== "pago") return { estado: fim };
      if (c.pago) return c.pago;
      senha += 1;
      c.pago = {
        estado: "pago",
        forma: "cartao",
        senha: String(senha).padStart(3, "0"),
        previsao: previsao(),
        pagoEm: new Date(agora()).toISOString(),
        comprovante: { notaQr: null, acompanharQr: null },
        mesa: c.mesa,
      };
      return c.pago;
    },

    semConfirmacaoNoPedido: () => semConfirmacao,
    novoPedido() {
      semConfirmacao = false;
    },

    async cancelarCartao(cobrancaId: string): Promise<void> {
      const c = cartoes.get(cobrancaId);
      if (!c || c.pago) return;
      // A maquininha de exemplo com o cliente "pagando nela": o cancelamento não vale (como no Mercado Pago Point, H243).
      if (o.cartao === "segura") throw new Error("A maquininha está terminando o pagamento e não deu para cancelar agora. Se ela cobrar, o valor volta sozinho.");
      c.cancelada = true;
    },

    async chamarAtendente(): Promise<"chamado" | "ja_chamado"> {
      // Como o servidor (migração 0163): um chamado vale 5 minutos; tocar de novo nesse tempo é "já chamamos".
      if (chamadoEm !== null && agora() - chamadoEm < 5 * 60_000) return "ja_chamado";
      chamadoEm = agora();
      return "chamado";
    },

    async qrDaConta(): Promise<QrDaConta> {
      if (conectada) throw new Error("Já tem uma conta conectada neste totem. Toque em Sair antes.");
      numero += 1;
      qr = { id: String(numero), criadoEm: agora() };
      fimDaConta = null;
      return {
        codigoId: qr.id,
        endereco: "https://exemplo.invalid/totem#codigo-de-exemplo",
        qrImagem: null,
        venceEm: new Date(qr.criadoEm + QR_VALE_MS).toISOString(),
      };
    },

    async situacaoDaConta(codigoId: string | null): Promise<SituacaoDaConta> {
      const t = agora();
      if (conectada && o.celularSai && t - conectada.em >= CELULAR_SAI_MS) {
        conectada = null;
        fimDaConta = "desconectado";
      }
      if (conectada && !conectada.confirmada && t - conectada.em >= QR_VALE_MS) {
        conectada = null;
        fimDaConta = "desconectado";
      }
      if (conectada && !conectada.confirmada) return { estado: "confirmar", primeiroNome: CONTA_DE_EXEMPLO.primeiroNome };
      if (conectada) return { estado: "conectado", conta: o.semClube ? { ...CONTA_DE_EXEMPLO, pontos: null } : { ...CONTA_DE_EXEMPLO } };
      if (qr && t - qr.criadoEm >= QR_VALE_MS) {
        qr = null;
        fimDaConta = "vencido";
      }
      if (qr && codigoId === qr.id) {
        if (!o.appVence && t - qr.criadoEm >= segundosAteConectar * 1000) {
          // O "celular" de exemplo confirmou: o QR vale uma vez só.
          qr = null;
          conectada = { em: t, confirmada: false };
          if (o.qrPerdido) return { estado: "livre", fim: "vencido" };
          return { estado: "confirmar", primeiroNome: CONTA_DE_EXEMPLO.primeiroNome };
        }
        return { estado: "aguardando", venceEm: new Date(qr.criadoEm + QR_VALE_MS).toISOString() };
      }
      return { estado: "livre", fim: codigoId ? fimDaConta : null };
    },

    async confirmarConta(): Promise<SituacaoDaConta> {
      if (conectada) conectada.confirmada = true;
      const resposta = await this.situacaoDaConta(null);
      if (o.souEuLento) await new Promise((ok) => setTimeout(ok, 5_000));
      return resposta;
    },

    async pedirConfirmacao(pedido: PedidoDoTotem): Promise<ConfirmacaoNoTotem> {
      const r = revisarAgora({ ...pedido, autorizacaoId: null });
      if (!r.beneficios || !r.beneficios.precisaConfirmar) throw new Error("Este pedido não tem desconto nem troca de pontos para confirmar.");
      confirmacoes += 1;
      confirmacao = { id: `confirmacao-${confirmacoes}`, em: agora(), chave: chaveDoPedido(pedido) };
      return { autorizacaoId: confirmacao.id, digitos: "47", venceEm: new Date(agora() + 10 * 60_000).toISOString(), totalCentavos: r.subtotalCentavos - (r.beneficios.desconto?.centavos ?? 0) };
    },

    async situacaoDaConfirmacao(autorizacaoId: string): Promise<EstadoDaConfirmacao> {
      if (!confirmacao || confirmacao.id !== autorizacaoId) return "encerrada";
      if (!conectada?.confirmada) return "encerrada";
      return agora() - confirmacao.em >= CONFIRMA_EM_MS ? "autorizada" : "aguardando";
    },

    async desconectarConta(motivo: MotivoParaDesconectar): Promise<void> {
      registro.desconexoes.push({ motivo, havia: conectada ? "conta" : qr ? "qr" : "nada" });
      qr = null;
      conectada = null;
      fimDaConta = null;
    },

    async batimento(): Promise<void> {
      // A fictícia não chama nada (nem o relógio da batida liga com ela: fonte/batimento.ts). Na fonte de verdade, o "estou
      // vivo" vai ao servidor (registrarBatimentoDoTotem, PR T1b).
    },

    // "Repetir o último pedido" de exemplo (PR T3b parte 2c; o do protótipo, mais o bolinho esgotado, para mostrar o que não
    // entra): só com a conta confirmada.
    async ultimoPedido(): Promise<ItemParaRepetir[]> {
      if (!conectada?.confirmada) throw new Error("Para repetir o seu último pedido, conecte a sua conta do app pelo \"Tenho o app\".");
      const turno = turnoAgora();
      return ULTIMO_PEDIDO_DE_EXEMPLO.flatMap(([id, quantidade]): ItemParaRepetir[] => {
        const p = achar(id);
        if (!p) return [];
        const x = produto(p, turno);
        if (x.situacao === "a_venda") return [{ nome: p.nome, quantidade, item: { produtoId: id, quantidade, opcoes: [], sem: [], observacao: "" }, aviso: null }];
        return [{ nome: p.nome, quantidade, item: null, aviso: x.avisoDeHorario ?? "Acabou por hoje." }];
      });
    },
  };
}

/** O último pedido da conta de exemplo: o do protótipo (o burger e a limonada) e o bolinho de feijoada, que está esgotado. */
const ULTIMO_PEDIDO_DE_EXEMPLO: [number, number][] = [
  [1, 1],
  [50, 1],
  [23, 2],
];
