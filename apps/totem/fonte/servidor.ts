/**
 * Fonte REAL do totem (PR T2a): fala só com as rotas do próprio app (`/api/totem/...`), que começam por exigirTotem e usam o
 * papel `erp_totem`. Aqui não há regra: preço, o que está à venda, horário, confirmação do pagamento e senha vêm do
 * servidor; a fonte só traduz o formato do servidor para o das telas (`tipos.ts`). Dinheiro em centavos inteiros.
 *
 * O que ainda não vem do servidor (fica para o PR que liga as telas, T3a): fotos do descanso e do cardápio, "Combina com",
 * atalhos do almoço, "cozinha cheia", "Chamar atendente", o comprovante (nota e acompanhar), os ingredientes para tirar e a
 * conta do app (T3b). A mesa ou a bancada do Comer aqui (H90 a H97) entra com o PR do banco (H94): até lá, esta fonte diz que
 * a unidade não tem onde escolher (o totem não pergunta) e não manda lugar nenhum ao servidor.
 */
import type {
  AlergenosDoProduto,
  CardapioDoTotem,
  CategoriaDoTotem,
  CobrancaPix,
  ConfirmacaoNoTotem,
  Descanso,
  EstadoDaConfirmacao,
  FonteDoTotem,
  GrupoDeOpcoes,
  LugaresDaUnidade,
  MotivoParaDesconectar,
  NomeDoIconeDeCategoria,
  PedidoDoTotem,
  PrevisaoDaCozinha,
  ProdutoDoTotem,
  QrDaConta,
  SituacaoDaConta,
  RevisaoDoPedido,
  SituacaoDoPagamento,
  SituacaoDoTotem,
  Turno,
} from "./tipos";
import { TITULO_DO_TURNO, turnoDoRelogio } from "./turno";

// ---------------------------------------------------------------- o formato do servidor (totem-pedido-comum.ts)

type SituacaoNoServidor = "disponivel" | "ultimas" | "esgotado" | "acabou" | "fora_do_horario";
type EscolhasNoServidor = {
  tamanhos: { id: number; nome: string; acrescimoCentavos: number; esgotado: boolean }[];
  grupos: { id: number; nome: string; minimo: number; maximo: number; itens: { id: number; nome: string; precoCentavos: number; maximoPorItem: number; esgotado: boolean }[] }[];
  combo: { id: number; nome: string; opcoes: { id: number; nome: string; acrescimoCentavos: number; vendavel: boolean }[] }[] | null;
};
type ItemNoServidor = {
  id: number;
  nome: string;
  categoria: { id: number; nome: string; ordem: number };
  precoCentavos: number;
  situacao: SituacaoNoServidor;
  voltaAs: string | null;
  escolhas: EscolhasNoServidor | null;
  alergenicos: { conferido: boolean; contem: string[]; tracos: string[]; opcionais: string[] };
};
type CardapioNoServidor = { loja: { aberta: boolean; texto: string; pagamento: boolean }; itens: ItemNoServidor[]; nomesDosAlergenicos: Record<string, string> };
type PrevisaoNoServidor = { texto: string; previstoPara: string | null };
type RevisaoNoServidor = {
  itens: { nome: string; detalhe: string[]; quantidade: number; totalCentavos: number; problema: string | null }[];
  totalCentavos: number;
  unidades: number;
  previsao: PrevisaoNoServidor | null;
  impedimentos: string[];
  podePagar: boolean;
  subtotalCentavos: number;
  descontoCentavos: number;
  /** A conta conectada e confirmada (PR T3b partes 2a e 2b): os pontos, o desconto e os prêmios. Nula sem conta. */
  conta: {
    pontos: number;
    saldo: number | null;
    desconto: { tipo: string; texto: string; centavos: number } | null;
    premios: PremioNoServidor[];
    disponiveis: PremioNoServidor[];
    resgatePontos: number;
    autorizada: boolean;
    precisaConfirmar: boolean;
  } | null;
};
type PremioNoServidor = { premioId: number; nome: string; pontos: number; valorCentavos: number; disponivel: boolean; motivo: string | null };
type CobrancaNoServidor = { cobrancaId: number; valorCentavos: number; venceEm: string; qrImagem: string };
type SituacaoNoServidorDoPix =
  | { estado: "aguardando" }
  | { estado: "pago"; pedidoId: number; senha: string; pagoEm: string; previsao: PrevisaoNoServidor | null }
  | { estado: "vencido" }
  | { estado: "cancelado" }
  | { estado: "devolvido"; pedidoId: number };

/** A conta do app no totem (totem-conta.ts): o QR e a situação, como o servidor responde. */
type QrDaContaNoServidor = { codigoId: string; endereco: string; qrImagem: string; expiraEm: string; agora: string };
type SituacaoDaContaNoServidor =
  | { estado: "livre"; fim: "vencido" | "desconectado" | null }
  | { estado: "aguardando"; expiraEm: string }
  | { estado: "confirmar"; primeiroNome: string }
  | { estado: "conectado"; conta: { primeiroNome: string; pontos: number | null } };

/** A situação da conta para a tela (o servidor diz `expiraEm`; a tela, `venceEm`). */
export function situacaoDaContaNaTela(s: SituacaoDaContaNoServidor): SituacaoDaConta {
  switch (s.estado) {
    case "aguardando":
      return { estado: "aguardando", venceEm: s.expiraEm };
    case "confirmar":
      return { estado: "confirmar", primeiroNome: s.primeiroNome };
    case "conectado":
      return { estado: "conectado", conta: { primeiroNome: s.conta.primeiroNome, pontos: s.conta.pontos } };
    default:
      return { estado: "livre", fim: s.fim ?? null };
  }
}

/** O erro do servidor, com a frase pronta para a tela. */
export class ErroDoServidor extends Error {
  constructor(
    readonly codigo: string,
    mensagem: string,
    readonly status: number,
  ) {
    super(mensagem);
  }
}

// ---------------------------------------------------------------- traduções

function icone(nome: string): NomeDoIconeDeCategoria {
  const n = nome.toLocaleLowerCase("pt-BR");
  if (/hamb|burg|lanche/.test(n)) return "hamburguer";
  if (/por[cç]/.test(n)) return "porcoes";
  if (/caf[eé]|salgad/.test(n)) return "cafe";
  if (/doce|sobremesa|bolo|torta/.test(n)) return "doces";
  if (/bebida|suco|refri|[aá]gua/.test(n)) return "bebidas";
  return "almoco";
}

/** O que a tela mostra de cada situação (RC-09: quem decide é o servidor). */
const situacaoNaTela = (s: SituacaoNoServidor): ProdutoDoTotem["situacao"] => (s === "disponivel" || s === "ultimas" ? "a_venda" : s === "fora_do_horario" ? "fora_do_horario" : "esgotado");

/** Os ids das opções nas telas: `t<tamanho>`, `a<grupo>-<adicional>`, `c<parte>-<opção>`. */
function gruposDoItem(e: EscolhasNoServidor | null): GrupoDeOpcoes[] {
  if (!e) return [];
  const g: GrupoDeOpcoes[] = [];
  if (e.tamanhos.length) {
    const primeiro = e.tamanhos.find((t) => !t.esgotado);
    g.push({
      id: "tamanho",
      nome: "Tamanho",
      regra: "Escolha 1",
      minimo: 1,
      maximo: 1,
      definePreco: false,
      padrao: primeiro ? [`t${primeiro.id}`] : [],
      opcoes: e.tamanhos.map((t) => ({ id: `t${t.id}`, nome: t.nome, precoCentavos: t.acrescimoCentavos, esgotada: t.esgotado })),
    });
  }
  for (const x of e.grupos)
    g.push({
      id: `g${x.id}`,
      nome: x.nome,
      regra: x.minimo > 0 ? `Escolha ${x.minimo === x.maximo ? x.minimo : `de ${x.minimo} a ${x.maximo}`}` : `Opcional, até ${x.maximo}`,
      minimo: x.minimo,
      maximo: x.maximo,
      definePreco: false,
      padrao: [],
      opcoes: x.itens.map((i) => ({ id: `a${x.id}-${i.id}`, nome: i.nome, precoCentavos: i.precoCentavos, esgotada: i.esgotado })),
    });
  for (const p of e.combo ?? [])
    g.push({
      id: `p${p.id}`,
      nome: p.nome,
      regra: "Escolha 1",
      minimo: 1,
      maximo: 1,
      definePreco: false,
      padrao: [],
      opcoes: p.opcoes.map((o) => ({ id: `c${p.id}-${o.id}`, nome: o.nome, precoCentavos: o.acrescimoCentavos, esgotada: !o.vendavel })),
    });
  return g;
}

/** As opções escolhidas na tela, no formato do servidor (o servidor confere tudo de novo). */
export function escolhaDasOpcoes(opcoes: string[]): { tamanhoId?: number; adicionais?: { id: number; quantidade: number }[]; combo?: { parteId: number; opcaoId: number }[] } {
  const escolha: ReturnType<typeof escolhaDasOpcoes> = {};
  const adicionais = new Map<number, number>();
  const combo: { parteId: number; opcaoId: number }[] = [];
  for (const o of opcoes) {
    let m = /^t(\d+)$/.exec(o);
    if (m) escolha.tamanhoId = Number(m[1]);
    else if ((m = /^a\d+-(\d+)$/.exec(o))) adicionais.set(Number(m[1]), (adicionais.get(Number(m[1])) ?? 0) + 1);
    else if ((m = /^c(\d+)-(\d+)$/.exec(o))) combo.push({ parteId: Number(m[1]), opcaoId: Number(m[2]) });
  }
  if (adicionais.size) escolha.adicionais = [...adicionais].map(([id, quantidade]) => ({ id, quantidade }));
  if (combo.length) escolha.combo = combo;
  return escolha;
}

/** O pedido da tela no formato do servidor: comer aqui ou levar, os itens e o nome (H4). */
export function pedidoParaOServidor(p: PedidoDoTotem) {
  return {
    modo: p.modo,
    itens: p.itens.map((i) => {
      const obs = [i.sem.length ? `Sem: ${i.sem.join(", ")}` : "", i.observacao.trim()].filter(Boolean).join(". ").slice(0, 140);
      const escolha = escolhaDasOpcoes(i.opcoes);
      return { produtoId: i.produtoId, quantidade: i.quantidade, ...(Object.keys(escolha).length ? { escolha } : {}), ...(obs ? { observacao: obs } : {}) };
    }),
    ...(p.nome.trim() ? { nome: p.nome.trim() } : {}),
    // PR T3b parte 2b: os prêmios escolhidos e a confirmação do celular (só quando há).
    ...(p.premios?.length ? { premios: p.premios.map((premioId) => ({ premioId })) } : {}),
    ...(p.autorizacaoId ? { autorizacaoId: p.autorizacaoId } : {}),
  };
}

function previsaoNaTela(p: PrevisaoNoServidor | null, agora: number): PrevisaoDaCozinha {
  if (!p) return { faixa: "", minutos: 0 };
  const minutos = p.previstoPara ? Math.max(0, Math.round((new Date(p.previstoPara).getTime() - agora) / 60_000)) : 0;
  return { faixa: p.texto, minutos };
}

const alergenosNaTela = (a: ItemNoServidor["alergenicos"], nomes: Record<string, string>): AlergenosDoProduto => ({
  conferido: a.conferido,
  contem: a.contem.map((c) => nomes[c] ?? c),
  tracos: a.tracos.map((c) => nomes[c] ?? c),
  opcionais: a.opcionais.length ? [{ nome: "Conforme a escolha", itens: a.opcionais.map((c) => nomes[c] ?? c) }] : [],
  vegetariano: false,
});

// ---------------------------------------------------------------- a fonte

export type OpcoesDaFonteDoServidor = {
  /** Os testes trocam o `fetch` e o relógio. */
  buscar?: typeof fetch;
  agora?: () => number;
  /** A chave do carrinho (o "Pagar" repetido do mesmo pedido usa a mesma). */
  chave?: () => string;
};

const chaveSorteada = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `totem-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
};

export function criarFonteDoServidor(o: OpcoesDaFonteDoServidor = {}): FonteDoTotem {
  const buscar = o.buscar ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const agora = o.agora ?? (() => Date.now());
  const novaChave = o.chave ?? chaveSorteada;
  /** Uma chave por pedido da tela: o toque duplo e a tela recarregada no "Pagar" devolvem a mesma cobrança. */
  const chaves = new WeakMap<PedidoDoTotem, string>();
  let ultimoCardapio: { em: number; dados: CardapioNoServidor } | null = null;
  let ultimaPrevisao: PrevisaoDaCozinha = { faixa: "", minutos: 0 };

  async function chamar<T>(caminho: string, corpo?: unknown): Promise<T> {
    const r = await buscar(`/api/totem/${caminho}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: corpo === undefined ? {} : { "content-type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      credentials: "same-origin",
      cache: "no-store",
    });
    const dados = (await r.json().catch(() => null)) as (T & { erro?: string; mensagem?: string }) | null;
    if (!r.ok || !dados) throw new ErroDoServidor(dados?.erro ?? "interno", dados?.mensagem ?? "Algo deu errado. Chame o atendente, por favor.", r.status);
    return dados;
  }

  async function cardapioDoServidor(): Promise<CardapioNoServidor> {
    if (!ultimoCardapio || agora() - ultimoCardapio.em > 5_000) ultimoCardapio = { em: agora(), dados: await chamar<CardapioNoServidor>("cardapio") };
    return ultimoCardapio.dados;
  }

  return {
    ficticia: false,

    async batimento(): Promise<void> {
      // A rota da batida (POST /api/totem/batimento, com limite por totem e por IP; revisão do PR 440, B2) entra no T3a, com a
      // ligação das telas a esta fonte. Até lá a batida não sai daqui (o relógio da batida só liga com esta fonte).
    },

    async situacao(): Promise<SituacaoDoTotem> {
      const turno = turnoDoRelogio(new Date(agora()));
      try {
        const c = await cardapioDoServidor();
        return { noAr: c.loja.aberta && c.loja.pagamento, turno, cozinhaCheia: false, previsao: ultimaPrevisao, formasDePagar: ["pix"] };
      } catch {
        // H6: sem servidor (ou totem não pareado), o totem não vende.
        return { noAr: false, turno, cozinhaCheia: false, previsao: ultimaPrevisao, formasDePagar: ["pix"] };
      }
    },

    async descanso(turno: Turno): Promise<Descanso> {
      return { titulo: TITULO_DO_TURNO[turno], fotos: [] };
    },

    async cardapio(): Promise<CardapioDoTotem> {
      const c = await cardapioDoServidor();
      const categorias = new Map<number, CategoriaDoTotem & { ordem: number }>();
      for (const i of c.itens)
        if (!categorias.has(i.categoria.id))
          categorias.set(i.categoria.id, { id: String(i.categoria.id), nome: i.categoria.nome, texto: "", icone: icone(i.categoria.nome), avisoDeHorario: null, ordem: i.categoria.ordem });
      const produtos: ProdutoDoTotem[] = c.itens.map((i) => ({
        id: i.id,
        categoriaId: String(i.categoria.id),
        nome: i.nome,
        descricao: "",
        precoCentavos: i.precoCentavos,
        aPartirDe: !!i.escolhas && (i.escolhas.tamanhos.some((t) => t.acrescimoCentavos > 0) || !!i.escolhas.combo?.some((p) => p.opcoes.some((x) => x.acrescimoCentavos > 0))),
        foto: null,
        situacao: situacaoNaTela(i.situacao),
        avisoDeHorario: i.situacao === "fora_do_horario" && i.voltaAs ? `Volta às ${i.voltaAs}` : null,
        selo: i.situacao === "ultimas" ? "Últimas unidades" : null,
        demoraMais: false,
        alergenos: alergenosNaTela(i.alergenicos, c.nomesDosAlergenicos),
        grupos: gruposDoItem(i.escolhas),
        podeTirar: [],
      }));
      return { categorias: [...categorias.values()].sort((a, b) => a.ordem - b.ordem).map(({ ordem: _o, ...x }) => x), produtos, atalhos: [] };
    },

    async combinaCom(): Promise<number[]> {
      return [];
    },

    async mesasDaUnidade(): Promise<LugaresDaUnidade> {
      // H94: a rota das mesas e a validação no servidor entram no PR do banco. Sem lugares, o Comer aqui não pergunta.
      return { mesas: [], bancada: false };
    },

    async revisar(pedido: PedidoDoTotem): Promise<RevisaoDoPedido> {
      const r = await chamar<RevisaoNoServidor>("revisar", pedidoParaOServidor(pedido));
      ultimaPrevisao = previsaoNaTela(r.previsao, agora());
      return {
        linhas: r.itens.map((i) => ({ nome: i.nome, detalhe: [...i.detalhe, ...(i.problema ? [i.problema] : [])].join(" · "), foto: null, quantidade: i.quantidade, totalCentavos: i.totalCentavos })),
        avisos: r.impedimentos,
        totalCentavos: r.totalCentavos,
        quantidadeDeItens: r.unidades,
        previsao: ultimaPrevisao,
        podePagar: r.podePagar,
        pontos: r.conta ? r.conta.pontos : null,
        subtotalCentavos: r.subtotalCentavos,
        descontoCentavos: r.descontoCentavos,
        beneficios: r.conta
          ? {
              desconto: r.conta.desconto ? { texto: r.conta.desconto.texto, centavos: r.conta.desconto.centavos } : null,
              premios: r.conta.premios,
              disponiveis: r.conta.disponiveis,
              saldo: r.conta.saldo,
              resgatePontos: r.conta.resgatePontos,
              autorizada: r.conta.autorizada,
              precisaConfirmar: r.conta.precisaConfirmar,
            }
          : null,
      };
    },

    async pagarComPix(pedido: PedidoDoTotem, totalVistoCentavos: number, comConta = false): Promise<CobrancaPix> {
      let chave = chaves.get(pedido);
      if (!chave) chaves.set(pedido, (chave = novaChave()));
      const c = await chamar<CobrancaNoServidor>("pagar", { ...pedidoParaOServidor(pedido), chave, totalVistoCentavos, comConta });
      return { id: String(c.cobrancaId), valorCentavos: c.valorCentavos, venceEm: c.venceEm, qrImagem: c.qrImagem };
    },

    async situacaoDoPagamento(cobrancaId: string): Promise<SituacaoDoPagamento> {
      const s = await chamar<SituacaoNoServidorDoPix>(`pagamento/${encodeURIComponent(cobrancaId)}`);
      switch (s.estado) {
        case "pago":
          return { estado: "pago", senha: s.senha, previsao: previsaoNaTela(s.previsao, agora()), pagoEm: s.pagoEm, comprovante: { notaQr: null, acompanharQr: null }, mesa: null };
        case "devolvido":
          return { estado: "devolvido", numero: String(s.pedidoId) };
        case "aguardando":
          return { estado: "aguardando" };
        default:
          return { estado: "vencido" };
      }
    },

    async cancelar(cobrancaId: string | null): Promise<void> {
      if (cobrancaId) await chamar(`pagamento/${encodeURIComponent(cobrancaId)}/cancelar`, {});
    },

    async chamarAtendente(): Promise<void> {
      // H25: a rota que avisa a equipe entra no PR que liga as telas (T3a).
    },

    // A conta do app no totem (PR T3b; rotas ligadas na parte 2a): o QR de uso único, a situação, o "Sou eu" e desconectar.
    async qrDaConta(): Promise<QrDaConta> {
      const q = await chamar<QrDaContaNoServidor>("conta/qr", {});
      return { codigoId: q.codigoId, endereco: q.endereco, qrImagem: q.qrImagem, venceEm: q.expiraEm };
    },
    async situacaoDaConta(codigoId: string | null): Promise<SituacaoDaConta> {
      return situacaoDaContaNaTela(await chamar<SituacaoDaContaNoServidor>(`conta${codigoId ? `?codigo=${encodeURIComponent(codigoId)}` : ""}`));
    },
    async confirmarConta(): Promise<SituacaoDaConta> {
      return situacaoDaContaNaTela(await chamar<SituacaoDaContaNoServidor>("conta/confirmar", {}));
    },
    async desconectarConta(motivo: MotivoParaDesconectar): Promise<void> {
      await chamar("conta/sair", { motivo });
    },
    // O desconto e a troca (PR T3b parte 2b): pedir a confirmação no celular (sem a confirmação antiga) e a situação dela.
    async pedirConfirmacao(pedido: PedidoDoTotem): Promise<ConfirmacaoNoTotem> {
      const corpo = pedidoParaOServidor({ ...pedido, autorizacaoId: null });
      const c = await chamar<{ autorizacaoId: string; digitos: string; venceEm: string; totalCentavos: number }>("conta/confirmacao", corpo);
      return { autorizacaoId: c.autorizacaoId, digitos: c.digitos, venceEm: c.venceEm, totalCentavos: c.totalCentavos };
    },
    async situacaoDaConfirmacao(autorizacaoId: string): Promise<EstadoDaConfirmacao> {
      return (await chamar<{ estado: EstadoDaConfirmacao }>(`conta/confirmacao/${encodeURIComponent(autorizacaoId)}`)).estado;
    },
  };
}

/** O pareamento do aparelho (tela /parear): o código de uso único vira o cookie do totem. */
export async function parearOAparelho(codigo: string, buscar: typeof fetch = (...a) => fetch(...a)): Promise<{ id: number; nome: string }> {
  const r = await buscar("/api/totem/parear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codigo }), credentials: "same-origin" });
  const dados = (await r.json().catch(() => null)) as { id?: number; nome?: string; erro?: string; mensagem?: string } | null;
  if (!r.ok || !dados || typeof dados.id !== "number") throw new ErroDoServidor(dados?.erro ?? "interno", dados?.mensagem ?? "Não deu para parear agora. Tente de novo.", r.status);
  return { id: dados.id, nome: dados.nome ?? "" };
}
