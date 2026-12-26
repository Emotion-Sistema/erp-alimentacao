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
import { observacaoParaACozinha } from "./observacao";
import { portaDoPagar, type CobrancaGuardada } from "./porta-do-pagar";
import { criarGaveta, EsperandoACobrancaDeAntes, FimDaCobrancaDeAntes, fimAntigo, gavetaDoNavegador, type FimDaCobranca, type Gaveta, type Guardada, type Retomada, type RetomaCobranca } from "./retomada";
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
  ItemParaRepetir,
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
type CardapioNoServidor = ComHora & { loja: { aberta: boolean; texto: string; pagamento: boolean }; itens: ItemNoServidor[]; nomesDosAlergenicos: Record<string, string> };
type PrevisaoNoServidor = { texto: string; previstoPara: string | null };
type RevisaoNoServidor = ComHora & {
  itens: { nome: string; detalhe: string[]; quantidade: number; totalCentavos: number; problema: string | null }[];
  totalCentavos: number;
  unidades: number;
  previsao: PrevisaoNoServidor | null;
  impedimentos: string[];
  podePagar: boolean;
  subtotalCentavos?: number;
  descontoCentavos?: number;
  /** A conta conectada e confirmada (PR T3b partes 2a e 2b): os pontos, o desconto e os prêmios. Nula sem conta. */
  conta: {
    pontos: number;
    saldo?: number | null;
    desconto?: { tipo: string; texto: string; centavos: number } | null;
    premios?: PremioNoServidor[];
    disponiveis?: PremioNoServidor[];
    resgatePontos?: number;
    autorizada?: boolean;
    precisaConfirmar?: boolean;
  } | null;
};
type PremioNoServidor = { premioId: number; nome: string; pontos: number; valorCentavos: number; disponivel: boolean; motivo: string | null };
/** A hora do servidor quando ele respondeu. As horas que ele manda só se comparam com ela, nunca com o relógio do aparelho. */
type ComHora = { agora?: string };
type CobrancaNoServidor = ComHora & { cobrancaId: number; valorCentavos: number; venceEm: string; qrImagem: string };
type SituacaoNoServidorDoPix = ComHora &
  (
    | { estado: "aguardando"; valorCentavos?: number; venceEm?: string | null; qrImagem?: string }
    | { estado: "pago"; pedidoId: number; senha: string; pagoEm: string; previsao: PrevisaoNoServidor | null }
    | { estado: "vencido" }
    | { estado: "cancelado" }
    | { estado: "devolvido"; pedidoId: number }
  );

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
      const obs = observacaoParaACozinha(i);
      const escolha = escolhaDasOpcoes(i.opcoes);
      return { produtoId: i.produtoId, quantidade: i.quantidade, ...(Object.keys(escolha).length ? { escolha } : {}), ...(obs ? { observacao: obs } : {}) };
    }),
    ...(p.nome.trim() ? { nome: p.nome.trim() } : {}),
    // PR T3b parte 2b: os prêmios escolhidos e a confirmação do celular (só quando há).
    ...(p.premios?.length ? { premios: p.premios.map((premioId) => ({ premioId })) } : {}),
    ...(p.autorizacaoId ? { autorizacaoId: p.autorizacaoId } : {}),
  };
}

/** `agora`: a hora do servidor na mesma resposta da previsão. */
function previsaoNaTela(p: PrevisaoNoServidor | null, agora: number): PrevisaoDaCozinha {
  if (!p) return { faixa: "", minutos: 0 };
  const minutos = p.previstoPara ? Math.max(0, Math.round((new Date(p.previstoPara).getTime() - agora) / 60_000)) : 0;
  return { faixa: p.texto, minutos, agora: new Date(agora).toISOString() };
}

const alergenosNaTela = (a: ItemNoServidor["alergenicos"], nomes: Record<string, string>): AlergenosDoProduto => ({
  conferido: a.conferido,
  contem: a.contem.map((c) => nomes[c] ?? c),
  tracos: a.tracos.map((c) => nomes[c] ?? c),
  // O servidor diz quais podem vir, não com qual escolha: `itens` vazio (a tela diz "pode conter ..., conforme a escolha").
  opcionais: a.opcionais.map((c) => ({ nome: nomes[c] ?? c, itens: [] })),
  vegetariano: false,
});

// ---------------------------------------------------------------- a fonte

export type OpcoesDaFonteDoServidor = {
  /** Os testes trocam o `fetch` e o relógio. */
  buscar?: typeof fetch;
  agora?: () => number;
  /** A chave do carrinho (o "Pagar" repetido do mesmo pedido usa a mesma). */
  chave?: () => string;
  /** Onde o aparelho guarda a cobrança que está na tela (retomada.ts); padrão: o armazenamento do navegador. */
  gaveta?: Gaveta | null;
};

/** Sem resposta nesse tempo, conta como sem rede (o "Pagar" espera o banco gerar o Pix: alguns segundos). */
const ESPERA_DA_RESPOSTA_MS = 20_000;

/**
 * O servidor não reconhece o aparelho (revogado, sem parear): cada pergunta vira uma recusa registrada (a auditoria não se apaga).
 * Por este tempo a fonte responde a mesma recusa sem perguntar. Parear abre a página de novo e recomeça a conta.
 */
const RECUSADO_ESPERA_MS = 60_000;
const chaveSorteada = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `totem-${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
};

export function criarFonteDoServidor(o: OpcoesDaFonteDoServidor = {}): FonteDoTotem & RetomaCobranca {
  const buscar = o.buscar ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const agora = o.agora ?? (() => Date.now());
  /** Quanto o relógio do servidor está à frente do relógio do aparelho (a última resposta diz). */
  let desvio = 0;
  /** O relógio do aparelho pode ser acertado para trás no meio: aí o prazo acabou, em vez de durar horas. */
  const aindaDentroDe = (em: number, ms: number) => agora() >= em && agora() - em < ms;
  const novaChave = o.chave ?? chaveSorteada;
  /**
   * Uma chave por pedido da tela: o toque duplo e o "Pagar" repetido devolvem a mesma cobrança. A chave só é trocada
   * (`acabou`) depois de o SERVIDOR dizer que a cobrança dela não cobra mais (acabou sem pagamento: "vencido" ou "cancelado";
   * ou o valor voltou: "devolvido"), ou recusar o "Pagar" (409) sem que esta tela tenha recebido cobrança nenhuma: nada foi
   * gravado, ou o Pix não foi gerado; sem QR na tela, ninguém pagou. Sem resposta (rede, erro interno) ou já paga: a chave
   * continua a mesma, e o servidor não cobra de novo.
   */
  type Tentativa = { chave: string; comConta: boolean; entrada: number; cobrancaId: string | null; acabou: boolean };
  const tentativas = new WeakMap<PedidoDoTotem, Tentativa>();
  const porCobranca = new Map<string, Tentativa>();
  /** A cobrança que está (ou estava) na tela. */
  const naTela = criarGaveta(o.gaveta === undefined ? gavetaDoNavegador() : o.gaveta);
  /** O vencimento do Pix de cada cobrança desta página, na hora do servidor. */
  const vencimentos = new Map<string, string>();
  /** A guardada acabou há muito tempo: não adianta perguntar mais; o próximo Pagar avisa. */
  let avisarNaPorta: Guardada | null = null;
  /** A tentativa cujo "Pagar" ainda não teve resposta (a chave dela é `naTela.pagando`). */
  let semResposta: Tentativa | null = null;
  function anotar(cobrancaId: string, s: SituacaoNoServidorDoPix) {
    if (naTela.atual?.cobrancaId === cobrancaId && (s.estado === "vencido" || s.estado === "cancelado")) naTela.guardar(null);
    const t = porCobranca.get(cobrancaId);
    if (!t || (s.estado !== "vencido" && s.estado !== "cancelado" && s.estado !== "devolvido")) return;
    t.acabou = true;
    porCobranca.delete(cobrancaId);
    if (naTela.pagando === t.chave) naTela.guardarPagando(null);
  }
  const NADA_SEI = () => new ErroDoServidor("sem_resposta", "Sem resposta agora. Tente de novo.", 0);
  /** Pede para cancelar e diz se o servidor respondeu. Recusado (409) é resposta: já está paga, falta a confirmação. */
  const tentarCancelar = (id: string) =>
    chamar(`pagamento/${encodeURIComponent(id)}/cancelar`, {}).then(
      () => true,
      (e) => e instanceof ErroDoServidor && e.status === 409,
    );
  /**
   * O "Pagar" que ficou sem resposta (ou chegou tarde e não apareceu): acha a cobrança pela chave e a cancela, senão ela
   * prende o estoque e uma das vagas do totem por 15 minutos. Sem conseguir, fica para a próxima (e ninguém paga antes).
   */
  async function acertarSemResposta(menos?: string): Promise<void> {
    const chave = naTela.pagando;
    if (!chave || chave === menos) return;
    const dela = semResposta;
    const { cobrancaId } = await chamar<{ cobrancaId: number | null }>("pagamento/procurar", { chave });
    if (cobrancaId !== null) {
      if (!(await tentarCancelar(String(cobrancaId)))) throw NADA_SEI();
      if ((await perguntar(String(cobrancaId))).estado === "aguardando") throw NADA_SEI();
      // O mesmo pedido, se voltar a pagar, precisa de outra chave.
      if (dela?.chave === chave) dela.acabou = true;
    }
    if (naTela.pagando === chave) naTela.guardarPagando(null);
  }

  /** Como está a cobrança guardada, com o que a porta do Pagar precisa saber. */
  async function verGuardada({ comQr = false } = {}): Promise<{ situacao: CobrancaGuardada; antiga: boolean; s: SituacaoNoServidorDoPix | null; g: Guardada | null }> {
    const g = naTela.atual;
    if (!g) return { situacao: "nenhuma", antiga: false, s: null, g };
    try {
      const s = await perguntar(g.cobrancaId, { comQr });
      return { situacao: s.estado, antiga: fimAntigo(g, s), s, g };
    } catch (e) {
      // Não é deste totem (o aparelho foi pareado de novo): esquece. Sem resposta: fica guardada para a próxima.
      if (!(e instanceof ErroDoServidor && e.status === 404)) return { situacao: "sem_resposta", antiga: false, s: null, g };
      if (naTela.atual === g) naTela.guardar(null);
      return { situacao: "nenhuma", antiga: false, s: null, g: null };
    }
  }

  /** Aplica a regra de porta-do-pagar.ts: volta só quando este pedido pode gerar o Pix dele; senão, erro com o que mostrar. */
  async function passarPelaPorta(t: Tentativa): Promise<void> {
    await acertarSemResposta(t.chave);
    for (let jaTentouCancelar = false; ; ) {
      const { situacao, antiga, s, g } = await verGuardada();
      const decisao = portaDoPagar({ situacao, antiga, jaTentouCancelar, doMesmoPedido: g !== null && g.cobrancaId === t.cobrancaId });
      if (decisao === "gerar") return;
      if (decisao === "mostrar_o_fim" || decisao === "avisar") throw new FimDaCobrancaDeAntes(g!.modo, pagamentoNaTela(s!) as FimDaCobranca, decisao === "avisar");
      if (decisao === "esperar") throw new EsperandoACobrancaDeAntes();
      if (decisao === "nao_gerar" || !(await tentarCancelar(g!.cobrancaId))) throw NADA_SEI();
      jaTentouCancelar = true;
    }
  }
  let ultimoCardapio: { em: number; dados: CardapioNoServidor } | null = null;
  let ultimaPrevisao: PrevisaoDaCozinha = { faixa: "", minutos: 0 };

  let recusado: { em: number; erro: ErroDoServidor } | null = null;
  async function chamar<T>(caminho: string, corpo?: unknown): Promise<T> {
    if (recusado && aindaDentroDe(recusado.em, RECUSADO_ESPERA_MS)) throw recusado.erro;
    recusado = null;
    const r = await buscar(`/api/totem/${caminho}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: corpo === undefined ? {} : { "content-type": "application/json" },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(ESPERA_DA_RESPOSTA_MS),
    }).catch(() => {
      throw new ErroDoServidor("sem_resposta", "Sem resposta agora. Tente de novo.", 0);
    });
    const dados = (await r.json().catch(() => null)) as (T & ComHora & { erro?: string; mensagem?: string }) | null;
    const hora = Date.parse(dados?.agora ?? "");
    if (Number.isFinite(hora)) desvio = hora - agora();
    if (!r.ok || !dados) {
      const erro = new ErroDoServidor(dados?.erro ?? "interno", dados?.mensagem ?? "Algo deu errado. Chame o atendente, por favor.", r.status);
      if (r.status === 401 || r.status === 403) recusado = { em: agora(), erro };
      throw erro;
    }
    return dados;
  }

  /**
   * A conta do app de um cliente nunca passa para o próximo: o "sair" que não chegou ao servidor (rede, totem reiniciado) vai de
   * novo ANTES de qualquer coisa que dependa da conta (outro QR, a situação, o "Sou eu", os pontos da revisão, o Pagar). Sem
   * conseguir, nada disso segue. Os pedidos de sair vão um atrás do outro: um atrasado nunca encerra o QR do cliente seguinte.
   */
  /**
   * Conta cada conta que entra ou sai (QR pedido, "Sou eu", sair): é o que separa a cobrança de uma pessoa da de outra. Só um
   * número na memória da página; nada de quem é.
   */
  let entrada = 0;
  let porSair: { motivo: MotivoParaDesconectar } | null = null;
  let saida: Promise<unknown> = Promise.resolve();
  function sairDaConta(motivo: MotivoParaDesconectar): Promise<void> {
    entrada += 1;
    const esta = { motivo };
    porSair = esta;
    const p = saida.then(async () => {
      await chamar("conta/sair", { motivo });
      if (porSair === esta) porSair = null;
    });
    saida = p.catch(() => undefined);
    return p;
  }
  async function acertarConta(): Promise<void> {
    await saida;
    if (porSair) await sairDaConta(porSair.motivo);
  }

  /** Uma hora do servidor escrita no relógio do aparelho (a contagem do Pix na tela usa o relógio daqui). */
  const noRelogioDaqui = (iso: string) => new Date(Date.parse(iso) - desvio).toISOString();

  async function perguntar(cobrancaId: string, { comQr = false } = {}): Promise<SituacaoNoServidorDoPix> {
    const s = await chamar<SituacaoNoServidorDoPix>(`pagamento/${encodeURIComponent(cobrancaId)}${comQr ? "?qr=1" : ""}`);
    anotar(cobrancaId, s);
    return s;
  }

  function pagamentoNaTela(s: SituacaoNoServidorDoPix): SituacaoDoPagamento {
    switch (s.estado) {
      case "pago":
        return { estado: "pago", senha: s.senha, previsao: previsaoNaTela(s.previsao, agora() + desvio), pagoEm: s.pagoEm, comprovante: { notaQr: null, acompanharQr: null }, mesa: null };
      case "devolvido":
        return { estado: "devolvido", numero: String(s.pedidoId) };
      case "aguardando":
        return { estado: "aguardando" };
      default:
        return { estado: "vencido" };
    }
  }

  async function cardapioDoServidor(): Promise<CardapioNoServidor> {
    if (!ultimoCardapio || !aindaDentroDe(ultimoCardapio.em, 5_000)) ultimoCardapio = { em: agora(), dados: await chamar<CardapioNoServidor>("cardapio") };
    return ultimoCardapio.dados;
  }

  return {
    ficticia: false,

    async batimento(): Promise<void> {
      // A rota da batida (POST /api/totem/batimento, com limite por totem e por IP; revisão do PR 440, B2) entra no T3a, com a
      // ligação das telas a esta fonte. Até lá a batida não sai daqui (o relógio da batida só liga com esta fonte).
    },

    async situacao(): Promise<SituacaoDoTotem> {
      const turnoAgora = () => turnoDoRelogio(new Date(agora() + desvio));
      try {
        const c = await cardapioDoServidor();
        const turno = turnoAgora();
        return { noAr: c.loja.aberta && c.loja.pagamento, turno, cozinhaCheia: false, previsao: ultimaPrevisao, formasDePagar: ["pix"] };
      } catch {
        // H6: sem servidor (ou totem não pareado), o totem não vende.
        return { noAr: false, turno: turnoAgora(), cozinhaCheia: false, previsao: ultimaPrevisao, formasDePagar: ["pix"] };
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
      await acertarConta();
      const r = await chamar<RevisaoNoServidor>("revisar", pedidoParaOServidor(pedido));
      ultimaPrevisao = previsaoNaTela(r.previsao, agora() + desvio);
      return {
        linhas: r.itens.map((i) => ({ nome: i.nome, detalhe: [...i.detalhe, ...(i.problema ? [i.problema] : [])].join(" · "), foto: null, quantidade: i.quantidade, totalCentavos: i.totalCentavos })),
        avisos: r.impedimentos,
        totalCentavos: r.totalCentavos,
        quantidadeDeItens: r.unidades,
        previsao: ultimaPrevisao,
        podePagar: r.podePagar,
        pontos: r.conta ? r.conta.pontos : null,
        // Sem os campos da parte 2b (um servidor de antes): sem desconto nem troca, nada quebra na tela.
        subtotalCentavos: r.subtotalCentavos ?? r.totalCentavos,
        descontoCentavos: r.descontoCentavos ?? 0,
        beneficios: r.conta
          ? {
              desconto: r.conta.desconto ? { texto: r.conta.desconto.texto, centavos: r.conta.desconto.centavos } : null,
              premios: r.conta.premios ?? [],
              disponiveis: r.conta.disponiveis ?? [],
              saldo: r.conta.saldo ?? null,
              resgatePontos: r.conta.resgatePontos ?? 0,
              autorizada: r.conta.autorizada ?? false,
              precisaConfirmar: r.conta.precisaConfirmar ?? false,
            }
          : null,
      };
    },

    async pagarComPix(pedido: PedidoDoTotem, totalVistoCentavos: number, comConta = false): Promise<CobrancaPix> {
      // A cobrança deste pedido ficou aberta para a tela (a resposta do cancelar pode ter se perdido): pergunta como ela está.
      const antes = tentativas.get(pedido);
      if (antes?.cobrancaId && !antes.acabou) await perguntar(antes.cobrancaId);
      let t = tentativas.get(pedido);
      // Uma conta do app entrou ou saiu depois da última tentativa, com o mesmo carrinho: a cobrança de antes pode ser de outra
      // pessoa, e o servidor a devolveria pela chave. Outra chave; a porta, abaixo, acaba com a de antes primeiro.
      if (!t || t.acabou || t.comConta !== comConta || t.entrada !== entrada) tentativas.set(pedido, (t = { chave: novaChave(), comConta, entrada, cobrancaId: null, acabou: false }));
      await acertarConta();
      await passarPelaPorta(t);
      naTela.guardarPagando(t.chave);
      semResposta = t;
      let c: CobrancaNoServidor;
      try {
        c = await chamar<CobrancaNoServidor>("pagar", { ...pedidoParaOServidor(pedido), chave: t.chave, totalVistoCentavos, comConta });
      } catch (e) {
        if (t.cobrancaId === null && e instanceof ErroDoServidor && e.status === 409) t.acabou = true;
        throw e;
      }
      const id = String(c.cobrancaId);
      t.cobrancaId = id;
      t.acabou = false;
      porCobranca.set(id, t);
      vencimentos.set(id, c.venceEm);
      return { id, valorCentavos: c.valorCentavos, venceEm: noRelogioDaqui(c.venceEm), qrImagem: c.qrImagem };
    },

    async situacaoDoPagamento(cobrancaId: string): Promise<SituacaoDoPagamento> {
      const s = await perguntar(cobrancaId);
      const r = pagamentoNaTela(s);
      const g = naTela.atual;
      if ((r.estado !== "pago" && r.estado !== "devolvido") || g?.cobrancaId !== cobrancaId || !fimAntigo(g, s)) return r;
      // A página ficou aberta, mas quem pagou já foi (como no retomar): a senha não aparece, e o próximo Pagar avisa.
      avisarNaPorta = g;
      return { ...r, antiga: true };
    },

    mostrada({ id }, modo) {
      avisarNaPorta = null;
      naTela.guardar({ cobrancaId: id, modo, venceEm: vencimentos.get(id) ?? null });
      naTela.guardarPagando(null);
    },

    pendente: () => (naTela.atual !== null && naTela.atual !== avisarNaPorta) || naTela.pagando !== null,

    fimVisto() {
      naTela.guardar(null);
    },

    async retomar({ soNaTela = false } = {}): Promise<Retomada | null> {
      if (!soNaTela) await acertarSemResposta();
      const { situacao, antiga, s, g } = await verGuardada({ comQr: true });
      if (situacao === "sem_resposta") throw NADA_SEI();
      if (!g || !s) return null;
      if (s.estado === "aguardando")
        return s.qrImagem && s.venceEm ? { modo: g.modo, cobranca: { id: g.cobrancaId, valorCentavos: s.valorCentavos ?? 0, venceEm: noRelogioDaqui(s.venceEm), qrImagem: s.qrImagem } } : null;
      if (s.estado !== "pago" && s.estado !== "devolvido") return null;
      if (!antiga) return { modo: g.modo, fim: pagamentoNaTela(s) as FimDaCobranca };
      // Quem pagou já foi: não mostra no descanso, mas não esquece (o próximo Pagar avisa antes de gerar outra).
      avisarNaPorta = g;
      return null;
    },

    async cancelar(cobrancaId: string | null): Promise<void> {
      if (cobrancaId) anotar(cobrancaId, await chamar<SituacaoNoServidorDoPix>(`pagamento/${encodeURIComponent(cobrancaId)}/cancelar`, {}));
    },

    async chamarAtendente(): Promise<void> {
      // H25: a rota que avisa a equipe entra no PR que liga as telas (T3a).
    },

    // A conta do app no totem (PR T3b; rotas ligadas na parte 2a): o QR de uso único, a situação, o "Sou eu" e desconectar.
    async qrDaConta(): Promise<QrDaConta> {
      await acertarConta();
      entrada += 1;
      const q = await chamar<QrDaContaNoServidor>("conta/qr", {});
      return { codigoId: q.codigoId, endereco: q.endereco, qrImagem: q.qrImagem, venceEm: q.expiraEm };
    },
    async situacaoDaConta(codigoId: string | null): Promise<SituacaoDaConta> {
      await acertarConta();
      return situacaoDaContaNaTela(await chamar<SituacaoDaContaNoServidor>(`conta${codigoId ? `?codigo=${encodeURIComponent(codigoId)}` : ""}`));
    },
    async confirmarConta(): Promise<SituacaoDaConta> {
      await acertarConta();
      entrada += 1;
      return situacaoDaContaNaTela(await chamar<SituacaoDaContaNoServidor>("conta/confirmar", {}));
    },
    desconectarConta: (motivo: MotivoParaDesconectar) => sairDaConta(motivo),
    // O desconto e a troca (PR T3b parte 2b): pedir a confirmação no celular (sem a confirmação antiga) e a situação dela.
    async pedirConfirmacao(pedido: PedidoDoTotem): Promise<ConfirmacaoNoTotem> {
      const corpo = pedidoParaOServidor({ ...pedido, autorizacaoId: null });
      const c = await chamar<{ autorizacaoId: string; digitos: string; venceEm: string; totalCentavos: number }>("conta/confirmacao", corpo);
      return { autorizacaoId: c.autorizacaoId, digitos: c.digitos, venceEm: c.venceEm, totalCentavos: c.totalCentavos };
    },
    async situacaoDaConfirmacao(autorizacaoId: string): Promise<EstadoDaConfirmacao> {
      return (await chamar<{ estado: EstadoDaConfirmacao }>(`conta/confirmacao/${encodeURIComponent(autorizacaoId)}`)).estado;
    },
    // "Repetir o último pedido" (PR T3b parte 2c): o servidor confere a conta (pelo token do aparelho) e o que está à venda; a
    // resposta não tem valor nenhum. A escolha do servidor volta para os ids das telas (`t`, `a<grupo>-`, `c`), com o grupo de
    // cada adicional tirado do cardápio; adicional que o cardápio não tem mais: o item não entra (nunca vai sem o grupo).
    async ultimoPedido(): Promise<ItemParaRepetir[]> {
      await acertarConta();
      type EscolhaNoServidor = { tamanhoId?: number | null; adicionais?: { id: number; quantidade: number }[]; combo?: { parteId: number; opcaoId: number }[] };
      type ItemNoServidor =
        | { situacao: "entra"; produtoId: number; nome: string; quantidade: number; escolha?: EscolhaNoServidor }
        | { situacao: "nao_entra"; nome: string; quantidade: number; aviso: string };
      const r = await chamar<{ itens: ItemNoServidor[] }>("conta/repetir", {});
      const cardapio = await cardapioDoServidor();
      const grupoDoAdicional = (produtoId: number, adicional: number) =>
        cardapio.itens.find((i) => i.id === produtoId)?.escolhas?.grupos.find((g) => g.itens.some((x) => x.id === adicional))?.id ?? null;
      return r.itens.map((i): ItemParaRepetir => {
        if (i.situacao !== "entra") return { nome: i.nome, quantidade: i.quantidade, item: null, aviso: i.aviso };
        const e = i.escolha ?? {};
        const adicionais = (e.adicionais ?? []).map((a) => ({ ...a, grupo: grupoDoAdicional(i.produtoId, a.id) }));
        if (adicionais.some((a) => a.grupo === null)) return { nome: i.nome, quantidade: i.quantidade, item: null, aviso: "Esta escolha não existe mais. Escolha de novo no cardápio." };
        const opcoes = [
          ...(e.tamanhoId ? [`t${e.tamanhoId}`] : []),
          ...adicionais.flatMap((a) => Array.from({ length: a.quantidade }, () => `a${a.grupo}-${a.id}`)),
          ...(e.combo ?? []).map((c) => `c${c.parteId}-${c.opcaoId}`),
        ];
        return { nome: i.nome, quantidade: i.quantidade, item: { produtoId: i.produtoId, quantidade: i.quantidade, opcoes, sem: [], observacao: "" }, aviso: null };
      });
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
