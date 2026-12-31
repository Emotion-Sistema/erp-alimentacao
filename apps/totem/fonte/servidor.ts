/**
 * Fonte REAL do totem (PR T2a): fala só com as rotas do próprio app (`/api/totem/...`), que começam por exigirTotem e usam o
 * papel `erp_totem`. Aqui não há regra: preço, o que está à venda, horário, confirmação do pagamento e senha vêm do
 * servidor; a fonte só traduz o formato do servidor para o das telas (`tipos.ts`). Dinheiro em centavos inteiros.
 *
 * Já vêm do servidor: as fotos, os atalhos do almoço e a cozinha cheia (PR A3), a batida (A2), "Chamar atendente" (0163), a conta
 * do app e o "Repetir o último pedido" (T3b), o "Combina com" (A4, H280 a H285: os mais pedidos juntos, só do que está à venda,
 * nunca sobremesa; só ids), a última cobrança do totem (`/ultima`, de todas as formas, com o bloqueio do cartão; H275 a H279 e
 * H298) e o cartão na maquininha (T5-2c, H297 a H304; "cartao" em `formasDePagar` só com a maquininha e o provedor). O que ainda
 * não vem: o comprovante (nota e acompanhar: a tela final não mostra QR nenhum, H200) e os ingredientes para tirar.
 * A mesa ou a bancada do Comer aqui (H90 a H97) entra com o PR do banco (H94): até lá, esta fonte diz que a unidade não tem
 * onde escolher (o totem não pergunta) e não manda lugar nenhum ao servidor.
 */
import { observacaoParaACozinha } from "./observacao";
import { portaDoPagar, type CobrancaGuardada } from "./porta-do-pagar";
import {
  CartaoEmAndamento,
  CartaoSemConfirmacao,
  criarGaveta,
  EsperandoACobrancaDeAntes,
  FimDaCobrancaDeAntes,
  fimAntigo,
  gavetaDoNavegador,
  type FimDaCobranca,
  type FimNoRecomecar,
  type PedidoNaTela,
  type Gaveta,
  type Guardada,
  type Retomada,
  type RetomaCobranca,
} from "./retomada";
// O formato das respostas: SÓ os tipos, que somem na montagem (nada do servidor vai para o navegador).
import type {
  AcompanheNaResposta,
  BatimentoNaResposta,
  CancelamentoNaResposta,
  CardapioNaResposta,
  CartaoNaResposta,
  ChamadoNaResposta,
  CobrancaDoCartaoNaResposta,
  CobrancaNaResposta,
  ComHora,
  ConfirmacaoNaResposta,
  CombinaNaResposta,
  ContaNaResposta,
  ErroNaResposta,
  EscolhasDoCardapio,
  ItemDoCardapioDoTotem,
  PagamentoNaResposta,
  PareadoNaResposta,
  PrevisaoNoTotem,
  ProcuraNaResposta,
  QrDaContaNaResposta,
  RepeticaoNaResposta,
  RevisaoNaResposta,
  SituacaoDaConfirmacaoNaResposta,
  UltimaCobrancaNaResposta,
} from "../servidor/formato";
import { ehCategoriaDeSobremesa } from "./sugestoes";
import { ehDoCartao } from "./tipos";
import type {
  AlergenosDoProduto,
  CardapioDoTotem,
  CategoriaDoTotem,
  CobrancaNaTela,
  CobrancaNoCartao,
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
import { fotosDoDescansoNaTela, produtoDaLinha, vitrineNaTela } from "./vitrine";

/** A situação da conta para a tela (o servidor diz `expiraEm`; a tela, `venceEm`). */
export function situacaoDaContaNaTela(s: ContaNaResposta): SituacaoDaConta {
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

/**
 * Dentro da janela da H305 (o "Pagar com cartão" sem resposta pode ainda chegar à maquininha): o Pix e o Recomeçar esperam, e a tela
 * diz por quê (L13), com quanto falta. Continua "sem_resposta" (status 0) para quem já trata esse caso.
 */
export class ConferindoOCartao extends ErroDoServidor {
  constructor(readonly faltaMs: number) {
    const s = Math.max(1, Math.ceil(faltaMs / 1000));
    super("sem_resposta", `Estamos conferindo o pagamento no cartão. Espere ${s} s e tente de novo, ou chame o atendente.`, 0);
  }
}

// ---------------------------------------------------------------- traduções

function icone(nome: string): NomeDoIconeDeCategoria {
  const n = nome.toLocaleLowerCase("pt-BR");
  if (/hamb|burg|lanche/.test(n)) return "hamburguer";
  if (/por[cç]/.test(n)) return "porcoes";
  if (/caf[eé]|salgad/.test(n)) return "cafe";
  if (ehCategoriaDeSobremesa(n)) return "doces";
  if (/bebida|suco|refri|[aá]gua/.test(n)) return "bebidas";
  return "almoco";
}

/** O que a tela mostra de cada situação (RC-09: quem decide é o servidor). */
const situacaoNaTela = (s: ItemDoCardapioDoTotem["situacao"]): ProdutoDoTotem["situacao"] => (s === "disponivel" || s === "ultimas" ? "a_venda" : s === "fora_do_horario" ? "fora_do_horario" : "esgotado");

/**
 * O preço do cartão que o servidor manda (`cartao`, decisão 0080: o menor à venda agora, com as escolhas obrigatórias). Um servidor
 * de antes, sem ele: o preço base, com "a partir de" quando algum tamanho ou opção do combo soma ao preço (como era antes; L2 da
 * revisão do PR 751).
 */
const cartaoDoItem = (i: ItemDoCardapioDoTotem): { precoCentavos: number; aPartirDe: boolean } =>
  i.cartao ?? {
    precoCentavos: i.precoCentavos,
    aPartirDe: !!i.escolhas && (i.escolhas.tamanhos.some((t) => t.acrescimoCentavos > 0) || !!i.escolhas.combo?.some((p) => p.opcoes.some((x) => x.acrescimoCentavos > 0))),
  };

/** Os ids das opções nas telas: `t<tamanho>`, `a<grupo>-<adicional>`, `c<parte>-<opção>`. */
function gruposDoItem(e: EscolhasDoCardapio | null): GrupoDeOpcoes[] {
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
    // D7: o sim para o primeiro nome na TV, só com o nome (sem o campo, o servidor grava "não").
    ...(p.nome.trim() && p.nomeNaTv ? { nomeNaTv: true } : {}),
    // PR T3b parte 2b: os prêmios escolhidos e a confirmação do celular (só quando há).
    ...(p.premios?.length ? { premios: p.premios.map((premioId) => ({ premioId })) } : {}),
    ...(p.autorizacaoId ? { autorizacaoId: p.autorizacaoId } : {}),
  };
}

/** `agora`: a hora do servidor na mesma resposta da previsão. */
function previsaoNaTela(p: PrevisaoNoTotem | null, agora: number): PrevisaoDaCozinha {
  if (!p) return { faixa: "", minutos: 0 };
  const minutos = p.previstoPara ? Math.max(0, Math.round((new Date(p.previstoPara).getTime() - agora) / 60_000)) : 0;
  return { faixa: p.texto, minutos, agora: new Date(agora).toISOString() };
}

const alergenosNaTela = (a: ItemDoCardapioDoTotem["alergenicos"], nomes: Record<string, string>): AlergenosDoProduto => ({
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

/** A forma da cobrança: o Pix (QR na tela) ou o cartão (a maquininha ao lado do totem; T5-2c). */
type Forma = "pix" | "cartao";
/** Os fins sem pagamento (nada cobrado; no cartão, também o "sem confirmação", que nunca libera e devolve sozinho se cobrar). */
const SEM_PAGAMENTO = new Set<string>(["vencido", "cancelado", "recusado", "nao_enviado", "sem_confirmacao"]);

/**
 * O "Pagar com cartão" sem resposta e sem cobrança achada pela chave: por este tempo a chave fica (o pedido pode chegar atrasado ao
 * servidor e ir à maquininha) e a tela não diz "nada foi cobrado" (H305). Mais que a espera da resposta (20 s), com folga.
 */
const CHEGADA_TARDIA_MS = 60_000;
/** Como acabou o "Pagar" sem resposta: nenhum por resolver; achado e acabado sem cobrar (ou nunca chegou); sem confirmação; pago. */
type FimDoPerdido = "nenhum" | "nada_cobrado" | "sem_confirmacao" | "pago";

/** Sem resposta nesse tempo, conta como sem rede (o "Pagar" espera o banco gerar o Pix: alguns segundos). */
const ESPERA_DA_RESPOSTA_MS = 20_000;
/** O QR do "Acompanhe" segura a senha na tela final no máximo isto: passou, a tela sai sem o cartão (decisão 0076, adendo do totem). */
const ESPERA_DO_ACOMPANHE_MS = 3_000;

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

export function criarFonteDoServidor(o: OpcoesDaFonteDoServidor = {}): FonteDoTotem & RetomaCobranca & Required<Pick<RetomaCobranca, "assumida">> {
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
  type Tentativa = { chave: string; forma: Forma; total: number; comConta: boolean; entrada: number; cobrancaId: string | null; acabou: boolean; vez: number };
  const tentativas = new WeakMap<PedidoDoTotem, Tentativa>();
  const porCobranca = new Map<string, Tentativa>();
  /** A cobrança que está (ou estava) na tela. */
  const naTela = criarGaveta(o.gaveta === undefined ? gavetaDoNavegador() : o.gaveta);
  /** O vencimento do Pix (ou da espera da maquininha) de cada cobrança desta página, na hora do servidor. */
  const vencimentos = new Map<string, string>();
  /** A guardada acabou há muito tempo: não adianta perguntar mais; o próximo Pagar avisa. */
  let avisarNaPorta: Guardada | null = null;
  /** A tentativa cujo "Pagar" ainda não teve resposta (a chave dela é `naTela.pagando`). */
  let semResposta: Tentativa | null = null;
  /**
   * O aparelho abriu com o armazenamento novo ou apagado (o modo quiosque pode apagar ao reiniciar; H275, H277): até o servidor
   * responder qual é a última cobrança deste totem, ela pode estar aberta (ou paga, com a senha por mostrar). Enquanto isso o
   * "Pagar" não gera outra, e a retomada pergunta de novo.
   */
  let perguntarAUltima = naTela.apagada && naTela.atual === null && naTela.pagando === null;
  // Sem a marca, mas com uma cobrança guardada (um aparelho de antes da marca): o armazenamento não foi apagado; vale o que está nele.
  if (naTela.apagada && !perguntarAUltima) naTela.marcar();
  /** Pergunta uma vez; achada, ela fica guardada como a que estava na tela, e o resto segue o caminho de sempre. */
  async function acharAUltima(): Promise<void> {
    if (!perguntarAUltima) return;
    const u = await chamar<UltimaCobrancaNaResposta>("ultima");
    // Resposta fora do formato: como sem resposta (não dá para dizer que não há cobrança aberta). Sem a forma certa também: a
    // cobrança do cartão retomada como Pix seria cancelada sem perguntar à maquininha (T5-2c, H298).
    const valida = u.cobrancaId === null || (Number.isInteger(u.cobrancaId) && u.cobrancaId > 0 && (u.modo === "aqui" || u.modo === "levar") && (u.forma === "pix" || u.forma === "cartao"));
    if (!valida) throw NADA_SEI();
    if (!perguntarAUltima) return;
    perguntarAUltima = false;
    // Primeiro guarda a cobrança, depois a marca (B1 da revisão do PR 645): se a página cair entre os dois, pergunta de novo.
    // Um "Pagar" que começou enquanto a resposta vinha (`pagando`) ou uma cobrança já guardada valem mais que a resposta.
    if (u.cobrancaId !== null && naTela.atual === null && naTela.pagando === null) {
      const venceEm = typeof u.venceEm === "string" && Number.isFinite(Date.parse(u.venceEm)) ? u.venceEm : null;
      naTela.guardar({ cobrancaId: String(u.cobrancaId), modo: u.modo!, venceEm, ...(u.forma === "cartao" ? { forma: "cartao" as const } : {}) });
    }
    naTela.marcar();
  }
  /**
   * O servidor disse como a cobrança está. Acabou sem pagamento: o aparelho esquece (no cartão também recusado, não mandado e sem
   * confirmação, que nunca libera e devolve sozinho se a maquininha cobrar). Acabou (com a devolução também): a chave é trocada.
   */
  function anotar(cobrancaId: string, estado: CancelamentoNaResposta["estado"] | CartaoNaResposta["estado"], { descarte }: { descarte?: { alguemAli: () => boolean } } = {}) {
    const semPagamento = SEM_PAGAMENTO.has(estado);
    /** O "Pagar" atrasado acabou sem confirmação com o totem no descanso, sem ninguém: a chave fica para a retomada resolver. */
    let chaveParaARetomada = false;
    if (estado === "sem_confirmacao") {
      // Um cartão DO PEDIDO DE AGORA sem confirmação: anotado para o pedido inteiro (B2). O dono é o número do pedido do Pagar (ou de
      // quando a tela assumiu a cobrança); a de outra pessoa, resolvida ao mesmo tempo, não marca (L14).
      if (donos.get(cobrancaId) === vezDoPedido) semConfirmacaoNoPedido = true;
      // O cancelar do "Pagar com cartão" que respondeu depois de o pedido zerar (B1 da 2ª revisão do PR 696): com um pedido em
      // montagem, alguém está ali (pode ser a mesma pessoa, depois de a internet cair e voltar): marca. No descanso, sem pedido, não
      // marca (a próxima pessoa não herda), e a chave fica guardada para a retomada resolver.
      else if (descarte?.alguemAli()) semConfirmacaoNoPedido = true;
      else if (descarte) chaveParaARetomada = true;
    }
    if (naTela.atual?.cobrancaId === cobrancaId && semPagamento) naTela.guardar(null);
    const t = porCobranca.get(cobrancaId);
    if (!t || (!semPagamento && estado !== "devolvido")) return;
    t.acabou = true;
    porCobranca.delete(cobrancaId);
    if (naTela.pagando === t.chave && !chaveParaARetomada) naTela.guardarPagando(null);
  }
  const NADA_SEI = () => new ErroDoServidor("sem_resposta", "Sem resposta agora. Tente de novo.", 0);
  /**
   * Pede para cancelar, pela rota da forma, e diz se o servidor respondeu. Recusado (409) é resposta: no Pix, já está paga e falta a
   * confirmação; no cartão, a maquininha não deixou (o cliente está pagando nela) ou já aprovou.
   */
  const tentarCancelar = (id: string, forma: Forma) =>
    (forma === "cartao" ? chamar<CartaoNaResposta>(`cartao/${encodeURIComponent(id)}/cancelar`, {}).then((s) => anotar(id, s.estado)) : chamar(`pagamento/${encodeURIComponent(id)}/cancelar`, {})).then(
      () => true,
      (e) => e instanceof ErroDoServidor && e.status === 409,
    );
  /** Ainda pode ser paga agora (o Pix esperando, ou o cartão indo ou na maquininha)? Pela rota da forma. */
  const aindaEspera = async (id: string, forma: Forma) =>
    forma === "cartao" ? ["enviando", "na_maquininha"].includes((await perguntarCartao(id)).estado) : (await perguntar(id)).estado === "aguardando";
  /**
   * O "Pagar" que ficou sem resposta (ou chegou tarde e não apareceu): acha a cobrança pela chave e a cancela, senão ela
   * prende o estoque e uma das vagas do totem por 15 minutos. Sem conseguir, fica para a próxima (e ninguém paga antes).
   */
  async function acertarSemResposta(menos?: string, { esperar = true, daRetomada = false } = {}): Promise<FimDoPerdido> {
    // Um "Pagar" ainda no caminho (B4 da revisão do PR 660): a busca pela chave chegaria antes dele e não acharia nada. Espera
    // (menos o próprio "Pagar", que chama daqui de dentro da porta).
    if (esperar) await pagarAcabar();
    const chave = naTela.pagando;
    if (!chave || chave === menos) return "nenhum";
    const dela = semResposta;
    const achada = await chamar<ProcuraNaResposta>("pagamento/procurar", { chave });
    let fim: FimDoPerdido = "nada_cobrado";
    if (achada.cobrancaId === null) {
      // Não achou: o "Pagar com cartão" pode ainda estar a caminho do servidor (a rede segurou a ida; B4). Pouco depois dele, a
      // chave fica (a próxima pergunta acha) e a tela não diz "nada foi cobrado"; passado o tempo, ele não chega mais. Só o cartão:
      // o Pix que chegasse tarde nunca teve o QR na tela (ninguém paga), e a chave guardada o acha e cancela depois.
      // Só o "Pagar" que ficou SEM resposta (B5): um 409 do servidor zera a hora, e a busca que não acha nada solta a chave.
      const desde = naTela.desde;
      // A tela diz que está conferindo o cartão e quanto falta (L13).
      if (desde !== null && desde.forma === "cartao" && aindaDentroDe(desde.em, CHEGADA_TARDIA_MS)) throw new ConferindoOCartao(CHEGADA_TARDIA_MS - (agora() - desde.em));
    } else {
      // A forma diz a rota: o cartão é cancelado perguntando à maquininha (T5-2c, H301), nunca pelo cancelar do Pix.
      const forma: Forma = achada.forma === "pix" ? "pix" : "cartao";
      const id = String(achada.cobrancaId);
      // Já paga (no cartão, a pessoa pagou na maquininha), o cancelar responde 409: é resposta, e a pergunta abaixo diz o fim.
      if (!(await tentarCancelar(id, forma))) throw NADA_SEI();
      const estado = forma === "cartao" ? (await perguntarCartao(id)).estado : (await perguntar(id)).estado;
      if (estado === "aguardando" || estado === "enviando" || estado === "na_maquininha") throw NADA_SEI();
      // Sem confirmação (a maquininha não disse; B2 da re-revisão): NUNCA "nada foi cobrado". Nunca libera; se cobrar, volta sozinho.
      // Fica anotado para o pedido inteiro (só zerar o pedido apaga). Quem descobre é o pedido de agora (o Recomeçar, o Pagar, a
      // revisão): marca sempre, seja de quem for a cobrança (não dá para saber se é outra pessoa ou a mesma, depois de a página
      // reabrir ou de o pedido zerar; nunca "nada foi cobrado" se o cartão pode ter cobrado). Só a retomada (no descanso, ninguém
      // pediu nada) marca apenas o "Pagar" do pedido de agora (L12 e L14).
      if (estado === "sem_confirmacao") {
        fim = "sem_confirmacao";
        if (!daRetomada || (dela?.chave === chave && dela.vez === vezDoPedido)) semConfirmacaoNoPedido = true;
      }
      // Paga ou devolvida (B1 da revisão do PR 660): vira a cobrança do aparelho ANTES de a chave sair, para a porta mostrar o fim
      // (a senha) e o retomar() também. Outra cobrança guardada no aparelho: não troca uma pela outra; fica para a próxima vez.
      if (estado === "pago" || estado === "devolvido") {
        if (naTela.atual !== null && naTela.atual.cobrancaId !== id) throw NADA_SEI();
        if (naTela.atual === null) naTela.guardar({ cobrancaId: id, modo: achada.modo!, venceEm: achada.venceEm ?? null, ...(forma === "cartao" ? { forma: "cartao" as const } : {}) });
        fim = "pago";
      }
      // O mesmo pedido, se voltar a pagar, precisa de outra chave.
      if (dela?.chave === chave) dela.acabou = true;
    }
    if (naTela.pagando === chave) naTela.guardarPagando(null);
    return fim;
  }

  /** Quantos "Pagar" estão no caminho agora. */
  let pagandoAgora = 0;
  /**
   * O "Pagar com cartão" no caminho agora, do começo (antes da porta) ao fim (acaba bem ou mal: a busca pela chave espera por ele).
   * Só o cartão (B4): o Pix atrasado nunca teve o QR na tela (ninguém paga) e é cancelado quando chega; o Recomeçar não espera.
   */
  let pagarNoCaminho: Promise<unknown> = Promise.resolve();
  async function pagarAcabar(): Promise<void> {
    for (let p = pagarNoCaminho; ; p = pagarNoCaminho) {
      await p;
      if (p === pagarNoCaminho) return;
    }
  }
  /**
   * Este pedido teve um cartão "sem confirmação" (B2 da 3ª revisão do PR 660): num lugar só, aqui. `anotar` e `acertarSemResposta`
   * marcam; só zerar o pedido (`novoPedido`) apaga. A tela lê antes de dizer "nada foi cobrado".
   */
  let semConfirmacaoNoPedido = false;
  /**
   * O número do pedido de agora (L14): `novoPedido` aumenta. Cada "Pagar" guarda o dele, e só a cobrança do pedido de agora marca o
   * "sem confirmação" (a da pessoa de antes, resolvida pela retomada ao mesmo tempo, não; a de quem paga agora, sim).
   */
  let vezDoPedido = 0;
  /** De que pedido (número) é cada cobrança desta página: do Pagar que a criou, ou da tela que a mostrou depois da retomada (`assumida`). */
  const donos = new Map<string, number>();
  /**
   * O "Pagar" com a conta que ficou sem resposta já gastou os pontos da troca. A pessoa mudou o pedido (ou saiu e voltou): a
   * cobrança que ninguém viu acaba ANTES de o servidor dizer o saldo; senão o ponto só voltaria quando o Pix vencesse, e o prêmio
   * não daria para escolher. O mesmo pedido, que ainda pode repetir o "Pagar", ou um "Pagar" no caminho: não mexe. Sem conseguir,
   * segue (a porta do Pagar resolve depois).
   */
  async function soltarOsPontos(pedido: PedidoDoTotem): Promise<void> {
    if (!naTela.pagando || pagandoAgora > 0 || semResposta?.comConta === false || tentativas.get(pedido)?.chave === naTela.pagando) return;
    await acertarSemResposta().catch(() => undefined);
  }

  /**
   * Como está a cobrança guardada, com o que a porta do Pagar precisa saber, pela rota da forma dela (o cartão pelas do cartão,
   * T5-2c). `pix`/`cartao`: a resposta do servidor; `tela`: a mesma, no formato das telas.
   */
  async function verGuardada({ comQr = false, daRetomada = false } = {}): Promise<{
    situacao: CobrancaGuardada;
    antiga: boolean;
    tela: SituacaoDoPagamento | null;
    pix: PagamentoNaResposta | null;
    cartao: CartaoNaResposta | null;
    g: Guardada | null;
  }> {
    const g = naTela.atual;
    const nada = { tela: null, pix: null, cartao: null };
    if (!g) return { situacao: "nenhuma", antiga: false, ...nada, g };
    try {
      if (g.forma === "cartao") {
        const c = await perguntarCartao(g.cobrancaId);
        // A porta do Pagar (o pedido de agora) achou o cartão guardado sem confirmação: marca, seja de quem for (depois de a página
        // reabrir não dá para saber; B1 da revisão do PR 696). Só a retomada segue a regra do dono (L12 e L14).
        if (c.estado === "sem_confirmacao" && !daRetomada) semConfirmacaoNoPedido = true;
        const tela = cartaoNaTela(c);
        const situacao: CobrancaGuardada = tela.estado === "aguardando" ? "na_maquininha" : tela.estado === "pago" || tela.estado === "devolvido" ? tela.estado : "vencido";
        return { situacao, antiga: fimAntigo(g, c), tela, pix: null, cartao: c, g };
      }
      const s = await perguntar(g.cobrancaId, { comQr });
      // O Pix guardado sem confirmação (revisão do PR 744, L6): marca o pedido, como o cartão acima (a página pode ter reaberto antes
      // de saber do encerramento). Só a retomada segue a regra do dono.
      if (s.estado === "sem_confirmacao" && !daRetomada) semConfirmacaoNoPedido = true;
      // O Pix sem confirmação (revisão do PR 744) acabou sem pagamento confirmado: para a porta, como o cartão sem confirmação ("vencido").
      return { situacao: s.estado === "sem_confirmacao" ? "vencido" : s.estado, antiga: fimAntigo(g, s), tela: pagamentoNaTela(s), pix: s, cartao: null, g };
    } catch (e) {
      // Não é deste totem (o aparelho foi pareado de novo): esquece. Sem resposta: fica guardada para a próxima.
      if (!(e instanceof ErroDoServidor && e.status === 404)) return { situacao: "sem_resposta", antiga: false, ...nada, g };
      if (naTela.atual === g) naTela.guardar(null);
      return { situacao: "nenhuma", antiga: false, ...nada, g: null };
    }
  }

  /** Aplica a regra de porta-do-pagar.ts: volta só quando este pedido pode gerar o Pix dele; senão, erro com o que mostrar. */
  async function passarPelaPorta(t: Tentativa): Promise<void> {
    await acharAUltima();
    // O cartão do "Pagar" perdido acabou sem confirmação: a tela diz isso (H303) antes de cobrar de novo (B2 da re-revisão).
    if ((await acertarSemResposta(t.chave, { esperar: false })) === "sem_confirmacao") throw new CartaoSemConfirmacao();
    for (let jaTentouCancelar = false; ; ) {
      const { situacao, antiga, tela, g } = await verGuardada();
      // O mesmo pedido é a mesma chave E a mesma forma (a tentativa troca de chave ao trocar de forma).
      const doMesmoPedido = g !== null && g.cobrancaId === t.cobrancaId && (g.forma ?? "pix") === t.forma;
      const decisao = portaDoPagar({ situacao, antiga, jaTentouCancelar, doMesmoPedido });
      if (decisao === "gerar") return;
      if (decisao === "mostrar_o_fim" || decisao === "avisar") throw new FimDaCobrancaDeAntes(g!.modo, tela as FimDaCobranca, decisao === "avisar");
      // O cartão na maquininha nunca é cancelado aqui: nem Pix nem outra cobrança até ele terminar (H298).
      if (decisao === "bloquear") throw new CartaoEmAndamento();
      if (decisao === "esperar") throw new EsperandoACobrancaDeAntes();
      // Só o Pix chega aqui ("cancelar" é só da cobrança do Pix esperando).
      if (decisao === "nao_gerar" || !(await tentarCancelar(g!.cobrancaId, "pix"))) throw NADA_SEI();
      jaTentouCancelar = true;
    }
  }
  /**
   * O caminho de TODO Pagar, do Pix e do cartão: uma chave por pedido e forma, a conta acertada, a porta única (passarPelaPorta) e
   * só então o pedido ao servidor (`enviar`). O total visto vai no corpo (o servidor nunca cobra outro). Outro total, outra chave (B3
   * da revisão do PR 660): a chave de antes devolveria a cobrança com o valor de antes; a porta acaba com ela primeiro, pela rota da
   * forma dela (o cartão perguntando à maquininha, que pode não deixar: aí bloqueia).
   */
  async function pagarPelaPorta<C extends { cobrancaId: number }>(
    pedido: PedidoDoTotem,
    totalVistoCentavos: number,
    comConta: boolean,
    forma: Forma,
    enviar: (corpo: ReturnType<typeof pedidoParaOServidor> & { chave: string; comConta: boolean; totalVistoCentavos: number }) => Promise<C>,
  ): Promise<C> {
    // Do começo ao fim, este "Pagar" está no caminho: o Recomeçar (resolverSemResposta) espera por ele (B4).
    const este = pagarPelaPortaDeVez(pedido, totalVistoCentavos, comConta, forma, enviar);
    if (forma === "cartao") pagarNoCaminho = este.catch(() => undefined);
    return este;
  }
  async function pagarPelaPortaDeVez<C extends { cobrancaId: number }>(
    pedido: PedidoDoTotem,
    totalVistoCentavos: number,
    comConta: boolean,
    forma: Forma,
    enviar: (corpo: ReturnType<typeof pedidoParaOServidor> & { chave: string; comConta: boolean; totalVistoCentavos: number }) => Promise<C>,
  ): Promise<C> {
    // O número do pedido na hora do toque (L14): se o pedido for zerado no meio, a cobrança fica da pessoa de antes.
    const vez = vezDoPedido;
    // A cobrança deste pedido ficou aberta para a tela (a resposta do cancelar pode ter se perdido): pergunta como ela está.
    const antes = tentativas.get(pedido);
    if (antes?.cobrancaId && !antes.acabou) await aindaEspera(antes.cobrancaId, antes.forma);
    let t = tentativas.get(pedido);
    // Uma conta do app entrou ou saiu depois da última tentativa, com o mesmo carrinho: a cobrança de antes pode ser de outra
    // pessoa, e o servidor a devolveria pela chave. Outra chave; a porta, abaixo, acaba com a de antes primeiro. Outra forma
    // também: a chave do Pix devolveria o Pix (e a do cartão, o cartão).
    if (!t || t.acabou || t.comConta !== comConta || t.entrada !== entrada || t.forma !== forma || t.total !== totalVistoCentavos)
      tentativas.set(pedido, (t = { chave: novaChave(), forma, total: totalVistoCentavos, comConta, entrada, cobrancaId: null, acabou: false, vez }));
    t.vez = vez;
    await acertarConta();
    await passarPelaPorta(t);
    naTela.guardarPagando(t.chave);
    naTela.guardarDesde(forma === "cartao" ? { em: agora(), forma } : null); // a hora só serve ao cartão (H305)
    semResposta = t;
    let c: C;
    pagandoAgora += 1;
    try {
      c = await enviar({ ...pedidoParaOServidor(pedido), chave: t.chave, comConta, totalVistoCentavos });
    } catch (e) {
      if (t.cobrancaId === null && e instanceof ErroDoServidor && e.status === 409) t.acabou = true;
      // O servidor respondeu (B5): não é um "Pagar" sem resposta; a janela da chegada tardia não vale. A chave fica (alguns 409
      // gravam a cobrança, como a maquininha ocupada): a busca acha ou, sem nada, solta na hora.
      // Só um 4xx é resposta do NOSSO servidor (L11): um 502 ou 504 do proxy não diz se o pedido chegou; a janela continua.
      if (e instanceof ErroDoServidor && e.status >= 400 && e.status < 500 && naTela.pagando === t.chave) naTela.guardarDesde(null);
      throw e;
    } finally {
      pagandoAgora -= 1;
    }
    const id = String(c.cobrancaId);
    t.cobrancaId = id;
    t.acabou = false;
    porCobranca.set(id, t);
    donos.set(id, t.vez);
    return c;
  }

  let ultimoCardapio: { em: number; dados: CardapioNaResposta } | null = null;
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
    const dados = (await r.json().catch(() => null)) as (T & Partial<ComHora & ErroNaResposta>) | null;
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

  async function perguntar(cobrancaId: string, { comQr = false } = {}): Promise<PagamentoNaResposta> {
    const s = await chamar<PagamentoNaResposta>(`pagamento/${encodeURIComponent(cobrancaId)}${comQr ? "?qr=1" : ""}`);
    anotar(cobrancaId, s.estado);
    return s;
  }
  /** A situação do pagamento no cartão (rotas-cartao.ts; só lê: só o provedor confirma). */
  async function perguntarCartao(cobrancaId: string): Promise<CartaoNaResposta> {
    const s = await chamar<CartaoNaResposta>(`cartao/${encodeURIComponent(cobrancaId)}`);
    anotar(cobrancaId, s.estado);
    return s;
  }

  const pagoNaTela = (s: Extract<PagamentoNaResposta | CartaoNaResposta, { estado: "pago" }>, forma: Forma): SituacaoDoPagamento => ({
    estado: "pago",
    forma,
    senha: s.senha,
    previsao: previsaoNaTela(s.previsao, agora() + desvio),
    pagoEm: s.pagoEm,
    comprovante: { notaQr: null, acompanharQr: null },
    mesa: null,
  });
  function pagamentoNaTela(s: PagamentoNaResposta): SituacaoDoPagamento {
    switch (s.estado) {
      case "pago":
        return pagoNaTela(s, "pix");
      case "devolvido":
        return { estado: "devolvido", numero: String(s.pedidoId), forma: "pix" };
      case "aguardando":
        return { estado: "aguardando" };
      // O Pix que o banco disse pago e que não confirmou no prazo (revisão do PR 744): nunca "vencido" ("nada foi cobrado").
      case "sem_confirmacao":
        return { estado: "sem_confirmacao", forma: "pix" };
      default:
        return { estado: "vencido" };
    }
  }
  /**
   * O cartão no formato das telas (T5-2c). "pago" só quando o servidor diz (pela consulta ao provedor); "sem_confirmacao" nunca vira
   * "nada foi cobrado" nem a senha; recusado, cancelado, vencido e "não chegou à maquininha": nada foi cobrado.
   */
  function cartaoNaTela(s: CartaoNaResposta): SituacaoDoPagamento {
    switch (s.estado) {
      case "enviando":
      case "na_maquininha":
        return { estado: "aguardando" };
      case "pago":
        return pagoNaTela(s, "cartao");
      case "devolvido":
        return { estado: "devolvido", numero: String(s.pedidoId), forma: "cartao" };
      case "recusado":
        return { estado: "recusado" };
      case "sem_confirmacao":
        return { estado: "sem_confirmacao" };
      case "cancelado":
      case "vencido":
      case "nao_enviado":
        return { estado: "vencido" };
      default:
        // Um estado que esta tela não conhece: nunca "nada foi cobrado" nem a senha.
        return { estado: "sem_confirmacao" };
    }
  }
  /** O fim de uma cobrança que já esteve na tela, já pago há muito tempo: marca "antiga" (o próximo Pagar avisa). */
  function comAntiga(cobrancaId: string, r: SituacaoDoPagamento, s: { agora?: string; pagoEm?: string }): SituacaoDoPagamento {
    const g = naTela.atual;
    if ((r.estado !== "pago" && r.estado !== "devolvido") || g?.cobrancaId !== cobrancaId || !fimAntigo(g, s)) return r;
    // A página ficou aberta, mas quem pagou já foi (como no retomar): a senha não aparece, e o próximo Pagar avisa.
    avisarNaPorta = g;
    return { ...r, antiga: true };
  }

  /**
   * O QR do "Acompanhe" do pedido pago (decisão 0076, adendo do totem): o servidor dá a imagem do link da loja, ou nada. Uma vez
   * por cobrança (guardado nesta página); se demorar mais de 3 s ou falhar, a tela final sai sem o cartão (a senha espera no máximo 3 s).
   */
  const acompanhes = new Map<string, Promise<string | null>>();
  async function comOAcompanhe(cobrancaId: string, r: SituacaoDoPagamento): Promise<SituacaoDoPagamento> {
    if (r.estado !== "pago" || r.antiga) return r;
    let qr = acompanhes.get(cobrancaId);
    if (!qr) {
      qr = chamar<AcompanheNaResposta>(`pagamento/${encodeURIComponent(cobrancaId)}/acompanhe`).then(
        (a) => a.qrImagem,
        () => null,
      );
      acompanhes.set(cobrancaId, qr);
      // Sem resposta, pergunta de novo da próxima vez (o link é sempre o mesmo).
      void qr.then((x) => x === null && acompanhes.delete(cobrancaId));
    }
    const acompanharQr = await Promise.race([qr, new Promise<null>((ok) => setTimeout(() => ok(null), ESPERA_DO_ACOMPANHE_MS))]);
    return acompanharQr ? { ...r, comprovante: { ...r.comprovante, acompanharQr } } : r;
  }

  async function cardapioDoServidor(): Promise<CardapioNaResposta> {
    if (!ultimoCardapio || !aindaDentroDe(ultimoCardapio.em, 5_000)) ultimoCardapio = { em: agora(), dados: await chamar<CardapioNaResposta>("cardapio") };
    return ultimoCardapio.dados;
  }

  return {
    ficticia: false,

    async batimento(estado): Promise<void> {
      // POST /api/totem/batimento (servidor/rotas-batimento.ts: limite por totem e por IP; revisão do PR 440, B2). O relógio
      // da batida (fonte/batimento.ts) chama a cada 30 s. O estado do aparelho vai só se vier (o servidor o ignora, H53).
      await chamar<BatimentoNaResposta>("batimento", estado ? { estado } : {});
    },

    async situacao(): Promise<SituacaoDoTotem> {
      const turnoAgora = () => turnoDoRelogio(new Date(agora() + desvio));
      try {
        const c = await cardapioDoServidor();
        const turno = turnoAgora();
        // A cozinha cheia é a do servidor (a mesma regra da loja online, PR A3).
        // O cartão só com a maquininha ligada a este totem e o provedor no servidor (o servidor diz; H299).
        const formasDePagar: SituacaoDoTotem["formasDePagar"] = c.loja.cartao === true ? ["pix", "cartao"] : ["pix"];
        return { noAr: c.loja.aberta && c.loja.pagamento, turno, cozinhaCheia: vitrineNaTela(c).cozinhaCheia, previsao: ultimaPrevisao, formasDePagar };
      } catch {
        // H6: sem servidor (ou totem não pareado), o totem não vende.
        return { noAr: false, turno: turnoAgora(), cozinhaCheia: false, previsao: ultimaPrevisao, formasDePagar: ["pix"] };
      }
    },

    async descanso(turno: Turno): Promise<Descanso> {
      // As fotos do descanso (PR A3, H214): os produtos à venda agora com foto, na ordem do servidor. Sem servidor, sem foto.
      try {
        const c = await cardapioDoServidor();
        // O preço da foto é o do cartão: o menor à venda agora, com as escolhas obrigatórias (o servidor calcula; decisão 0080).
        const itens = c.itens.map((i) => ({ id: i.id, nome: i.nome, ...cartaoDoItem(i) }));
        return { titulo: TITULO_DO_TURNO[turno], fotos: fotosDoDescansoNaTela(vitrineNaTela(c), itens) };
      } catch {
        return { titulo: TITULO_DO_TURNO[turno], fotos: [] };
      }
    },

    async cardapio(): Promise<CardapioDoTotem> {
      const c = await cardapioDoServidor();
      // As fotos, a cozinha cheia ("Demora mais agora") e os atalhos do almoço vêm do servidor (PR A3).
      const v = vitrineNaTela(c);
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
        // O cartão: o menor preço à venda agora, com o tamanho, o combo e as escolhas obrigatórias (o servidor calcula; decisão 0080).
        precoNoCartaoCentavos: cartaoDoItem(i).precoCentavos,
        aPartirDe: cartaoDoItem(i).aPartirDe,
        foto: v.fotos.get(i.id) ?? null,
        situacao: situacaoNaTela(i.situacao),
        avisoDeHorario: i.situacao === "fora_do_horario" && i.voltaAs ? `Volta às ${i.voltaAs}` : null,
        selo: i.situacao === "ultimas" ? "Últimas unidades" : null,
        demoraMais: v.cozinhaCheia && v.demoraMais.has(i.id),
        alergenos: alergenosNaTela(i.alergenicos, c.nomesDosAlergenicos),
        grupos: gruposDoItem(i.escolhas),
        podeTirar: [],
      }));
      return { categorias: [...categorias.values()].sort((a, b) => a.ordem - b.ordem).map(({ ordem: _o, ...x }) => x), produtos, atalhos: v.atalhos };
    },

    async combinaCom(produtoId: number): Promise<number[]> {
      // A4 (H280 a H285): os mais pedidos juntos, só do que está à venda agora, nunca sobremesa (o servidor passa por
      // `sugestoesSemSobremesa`; a tela do produto tira de novo, por garantia). Só ids; o turno é o do relógio do servidor.
      if (!Number.isInteger(produtoId) || produtoId <= 0) return [];
      const r = await chamar<CombinaNaResposta>(`combina/${produtoId}`);
      return Array.isArray(r.ids) ? r.ids.filter((x) => Number.isInteger(x) && x > 0).slice(0, 3) : [];
    },

    async mesasDaUnidade(): Promise<LugaresDaUnidade> {
      // H94: a rota das mesas e a validação no servidor entram no PR do banco. Sem lugares, o Comer aqui não pergunta.
      return { mesas: [], bancada: false };
    },

    async revisar(pedido: PedidoDoTotem): Promise<RevisaoDoPedido> {
      await acertarConta();
      await soltarOsPontos(pedido);
      const r = await chamar<RevisaoNaResposta>("revisar", pedidoParaOServidor(pedido));
      ultimaPrevisao = previsaoNaTela(r.previsao, agora() + desvio);
      // A foto de cada linha: a do cardápio que a tela já tem (PR A3); sem cardápio guardado, sem foto.
      const fotos = ultimoCardapio ? vitrineNaTela(ultimoCardapio.dados).fotos : new Map<number, string>();
      const fotoDa = (linha: unknown) => fotos.get(produtoDaLinha(linha) ?? 0) ?? null;
      return {
        linhas: r.itens.map((i) => ({ nome: i.nome, detalhe: [...i.detalhe, ...(i.problema ? [i.problema] : [])].join(" · "), foto: fotoDa(i), quantidade: i.quantidade, totalCentavos: i.totalCentavos })),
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
      const c = await pagarPelaPorta(pedido, totalVistoCentavos, comConta, "pix", (corpo) => chamar<CobrancaNaResposta>("pagar", corpo));
      const id = String(c.cobrancaId);
      vencimentos.set(id, c.venceEm);
      return { id, valorCentavos: c.valorCentavos, venceEm: noRelogioDaqui(c.venceEm), qrImagem: c.qrImagem };
    },

    async pagarComCartao(pedido: PedidoDoTotem, totalVistoCentavos: number, comConta = false, { alguemAli }: { alguemAli?: () => boolean } = {}): Promise<CobrancaNoCartao> {
      // A mesma porta, a mesma chave por pedido e o mesmo total visto do Pix (T5-2c): o valor vai à maquininha deste totem.
      const c = await pagarPelaPorta(pedido, totalVistoCentavos, comConta, "cartao", (corpo) => chamar<CobrancaDoCartaoNaResposta>("cartao/pagar", corpo));
      const id = String(c.cobrancaId);
      // A resposta chegou depois de o pedido zerar e já diz "sem confirmação" (L2 da 3ª revisão): a regra do descarte. Com alguém ali,
      // marca; no descanso vazio (ou sem saber), a chave fica para a retomada (ou o Recomeçar) resolver, e nada se perde se o cancelar
      // da tela cair.
      const zerou = donos.get(id) !== vezDoPedido;
      anotar(id, c.situacao.estado, zerou ? { descarte: { alguemAli: alguemAli ?? (() => false) } } : {});
      // Já acabou na resposta (ex.: não chegou à maquininha): a tela do cartão mostra o fim na primeira pergunta, pelo servidor.
      const venceEm = "venceEm" in c.situacao ? c.situacao.venceEm : c.agora;
      vencimentos.set(id, venceEm);
      return { forma: "cartao", id, valorCentavos: c.valorCentavos, venceEm: noRelogioDaqui(venceEm) };
    },

    async situacaoDoPagamento(cobrancaId: string): Promise<SituacaoDoPagamento> {
      const s = await perguntar(cobrancaId);
      return comOAcompanhe(cobrancaId, comAntiga(cobrancaId, pagamentoNaTela(s), s));
    },

    async situacaoDoCartao(cobrancaId: string): Promise<SituacaoDoPagamento> {
      const s = await perguntarCartao(cobrancaId);
      return comAntiga(cobrancaId, cartaoNaTela(s), s);
    },

    async cancelarCartao(cobrancaId: string, { descarte }: { descarte?: { alguemAli: () => boolean } } = {}): Promise<void> {
      // Pergunta à maquininha (H243). Não valeu: o erro (409) com a frase, e o pagamento continua esperando.
      anotar(cobrancaId, (await chamar<CartaoNaResposta>(`cartao/${encodeURIComponent(cobrancaId)}/cancelar`, {})).estado, { descarte });
    },

    mostrada(c: CobrancaNaTela, modo) {
      avisarNaPorta = null;
      naTela.guardar({ cobrancaId: c.id, modo, venceEm: vencimentos.get(c.id) ?? null, ...(ehDoCartao(c) ? { forma: "cartao" as const } : {}) });
      naTela.guardarPagando(null);
    },

    pendente: () => perguntarAUltima || (naTela.atual !== null && naTela.atual !== avisarNaPorta) || naTela.pagando !== null,

    fimVisto() {
      naTela.guardar(null);
    },

    semConfirmacaoNoPedido: () => semConfirmacaoNoPedido,
    assumida(cobrancaId: string) {
      // A tela mostrou a cobrança que a retomada trouxe (L14): ela passa a ser do pedido de agora, tenha o dono que tiver antes (a
      // mesma página pode ter zerado o pedido no meio, ou a página reabriu e ela não tinha dono).
      donos.set(cobrancaId, vezDoPedido);
    },
    novoPedido() {
      semConfirmacaoNoPedido = false;
      vezDoPedido += 1;
    },

    async resolverSemResposta(atual?: PedidoNaTela): Promise<FimNoRecomecar | { semConfirmacao: true } | null> {
      await pagarAcabar();
      /**
       * A tentativa é a do pedido COMO ELE ESTÁ AGORA na tela (B1 da 5ª revisão): o mesmo pedido (cada item novo ou trocado faz outro),
       * o mesmo número, o mesmo total e a mesma conta, a regra com que a porta do Pagar reaproveita a chave. Qualquer diferença (a
       * pessoa aumentou o pedido depois do "Pagar" perdido, a página reabriu, o pedido zerou): o fim é de antes.
       */
      const doPedidoComoEstaAgora = (t: Tentativa | null | undefined) =>
        !!t && !!atual && atual.totalCentavos !== null && tentativas.get(atual.pedido) === t && t.vez === vezDoPedido && t.total === atual.totalCentavos && t.comConta === atual.comConta && t.entrada === entrada;
      if (naTela.pagando !== null) {
        // De quem é o "Pagar" perdido (B1 da 4ª e da 5ª revisão): o desta tela é a tentativa dele (a mesma chave) e do pedido como
        // ele está agora.
        const chave = naTela.pagando;
        const dela = semResposta;
        const doPagarDestaTela = dela?.chave === chave && doPedidoComoEstaAgora(dela);
        const fim = await acertarSemResposta();
        if (fim === "sem_confirmacao") return { semConfirmacao: true };
        if (fim === "pago") {
          const { tela, g, antiga } = await verGuardada();
          if (!g || !tela || (tela.estado !== "pago" && tela.estado !== "devolvido")) return null;
          // Antiga (mais de 30 min): só o aviso, como na porta do Pagar e no cartão guardado.
          return antiga ? { modo: g.modo, fim: tela as FimDaCobranca, deAntes: true, antiga: true } : { modo: g.modo, fim: tela as FimDaCobranca, deAntes: !doPagarDestaTela };
        }
      }
      // O cartão guardado no aparelho (B1 da 3ª revisão do PR 696): o Recomeçar também o resolve, como a porta do Pagar, antes de
      // dizer "nada foi cobrado". Na maquininha: cancela perguntando a ela (se ela não deixa, erro: a tela fica, com o aviso). Sem
      // confirmação: marca este pedido (seja de quem for) e diz. Pago: o fim, para a tela mostrar. O Pix guardado fica como antes.
      if (naTela.atual?.forma !== "cartao") return null;
      for (let jaTentouCancelar = false; ; jaTentouCancelar = true) {
        const { situacao, antiga, tela, g } = await verGuardada();
        if (situacao === "sem_resposta") throw NADA_SEI();
        if (!g || !tela) return null;
        if (tela.estado === "sem_confirmacao") return { semConfirmacao: true };
        // Paga ou devolvida: o fim dela, marcado como de antes se não é a cobrança do "Pagar" do pedido como ele está agora (B1 da 5ª
        // revisão; o número do pedido só não basta: ele só muda ao zerar). Antiga: só o aviso, como na porta do Pagar.
        if (tela.estado === "pago" || tela.estado === "devolvido") {
          const t = atual ? tentativas.get(atual.pedido) : undefined;
          const deAntes = !(t?.cobrancaId === g.cobrancaId && doPedidoComoEstaAgora(t));
          return antiga ? { modo: g.modo, fim: tela as FimDaCobranca, deAntes: true, antiga: true } : { modo: g.modo, fim: tela as FimDaCobranca, deAntes };
        }
        if (situacao !== "na_maquininha") return null;
        if (jaTentouCancelar) throw NADA_SEI();
        // Cancela perguntando à maquininha. Recusado (409: ela não deixou, ou já aprovou) é resposta: a volta seguinte diz o fim.
        let estado: CartaoNaResposta["estado"] | null = null;
        try {
          estado = (await chamar<CartaoNaResposta>(`cartao/${encodeURIComponent(g.cobrancaId)}/cancelar`, {})).estado;
        } catch (e) {
          if (!(e instanceof ErroDoServidor && e.status === 409)) throw NADA_SEI();
        }
        // O cancelar já diz "sem confirmação" (e o aparelho esquece a cobrança em `anotar`): marca antes, para não se perder.
        if (estado === "sem_confirmacao") semConfirmacaoNoPedido = true;
        if (estado !== null) anotar(g.cobrancaId, estado);
        if (estado === "sem_confirmacao") return { semConfirmacao: true };
      }
    },

    async retomar({ soNaTela = false } = {}): Promise<Retomada | null> {
      // L12 e L14: a retomada do descanso (ninguém pediu nada) resolve a cobrança de quem já foi: o "sem confirmação" dela não passa
      // para a próxima pessoa. Aí só marca a cobrança do número do pedido de agora (o Pagar dele, a que a tela assumiu). O Recomeçar,
      // o Pagar, a revisão e a retomada com um pedido em montagem marcam sempre o que descobrirem (B1 das revisões do PR 696).
      await acharAUltima();
      if (!soNaTela) await acertarSemResposta(undefined, { daRetomada: true });
      // A exceção (não marcar) vale só para a retomada do descanso (B1 da 3ª revisão): com um pedido em montagem (`soNaTela`), segue a
      // regra de quem está ali, e o cartão guardado sem confirmação marca este pedido antes de sair do aparelho.
      const { situacao, antiga, tela, pix: s, cartao, g } = await verGuardada({ comQr: true, daRetomada: !soNaTela });
      if (situacao === "sem_resposta") throw NADA_SEI();
      if (!g || !tela) return null;
      // O cartão ainda na maquininha (T5-2c, H302): volta para a tela do cartão, pelas rotas dele (o Cancelar pergunta à maquininha).
      if (cartao && (cartao.estado === "enviando" || cartao.estado === "na_maquininha")) {
        vencimentos.set(g.cobrancaId, cartao.venceEm);
        return { modo: g.modo, cobranca: { forma: "cartao", id: g.cobrancaId, valorCentavos: cartao.valorCentavos, venceEm: noRelogioDaqui(cartao.venceEm) } };
      }
      if (s?.estado === "aguardando")
        return s.qrImagem && s.venceEm ? { modo: g.modo, cobranca: { id: g.cobrancaId, valorCentavos: s.valorCentavos ?? 0, venceEm: noRelogioDaqui(s.venceEm), qrImagem: s.qrImagem } } : null;
      if (tela.estado !== "pago" && tela.estado !== "devolvido") return null;
      // O QR do "Acompanhe" (A7) só da cobrança do Pix; a do cartão volta como está.
      if (!antiga) return { modo: g.modo, fim: (s ? await comOAcompanhe(g.cobrancaId, tela) : tela) as FimDaCobranca };
      // Quem pagou já foi: não mostra no descanso, mas não esquece (o próximo Pagar avisa antes de gerar outra).
      avisarNaPorta = g;
      return null;
    },

    async cancelar(cobrancaId: string | null): Promise<void> {
      if (cobrancaId) anotar(cobrancaId, (await chamar<CancelamentoNaResposta>(`pagamento/${encodeURIComponent(cobrancaId)}/cancelar`, {})).estado);
    },

    async chamarAtendente(tela: string): Promise<"chamado" | "ja_chamado"> {
      // H25 (migração 0163): avisa a equipe (atendente e supervisor da unidade, pelo sino). Com o chamado aberto, "já chamamos".
      return (await chamar<ChamadoNaResposta>("chamar", { tela })).situacao === "ja_chamado" ? "ja_chamado" : "chamado";
    },

    // A conta do app no totem (PR T3b; rotas ligadas na parte 2a): o QR de uso único, a situação, o "Sou eu" e desconectar.
    async qrDaConta(): Promise<QrDaConta> {
      await acertarConta();
      entrada += 1;
      const q = await chamar<QrDaContaNaResposta>("conta/qr", {});
      return { codigoId: q.codigoId, endereco: q.endereco, qrImagem: q.qrImagem, venceEm: q.expiraEm };
    },
    async situacaoDaConta(codigoId: string | null): Promise<SituacaoDaConta> {
      await acertarConta();
      return situacaoDaContaNaTela(await chamar<ContaNaResposta>(`conta${codigoId ? `?codigo=${encodeURIComponent(codigoId)}` : ""}`));
    },
    async confirmarConta(): Promise<SituacaoDaConta> {
      await acertarConta();
      entrada += 1;
      return situacaoDaContaNaTela(await chamar<ContaNaResposta>("conta/confirmar", {}));
    },
    desconectarConta: (motivo: MotivoParaDesconectar) => sairDaConta(motivo),
    // O desconto e a troca (PR T3b parte 2b): pedir a confirmação no celular (sem a confirmação antiga) e a situação dela.
    async pedirConfirmacao(pedido: PedidoDoTotem): Promise<ConfirmacaoNoTotem> {
      await acertarConta();
      const corpo = pedidoParaOServidor({ ...pedido, autorizacaoId: null });
      const c = await chamar<ConfirmacaoNaResposta>("conta/confirmacao", corpo);
      return { autorizacaoId: c.autorizacaoId, digitos: c.digitos, venceEm: c.venceEm, totalCentavos: c.totalCentavos };
    },
    async situacaoDaConfirmacao(autorizacaoId: string): Promise<EstadoDaConfirmacao> {
      return (await chamar<SituacaoDaConfirmacaoNaResposta>(`conta/confirmacao/${encodeURIComponent(autorizacaoId)}`)).estado;
    },
    // "Repetir o último pedido" (PR T3b parte 2c): o servidor confere a conta (pelo token do aparelho) e o que está à venda; a
    // resposta não tem valor nenhum. A escolha do servidor volta para os ids das telas (`t`, `a<grupo>-`, `c`), com o grupo de
    // cada adicional tirado do cardápio; adicional que o cardápio não tem mais: o item não entra (nunca vai sem o grupo).
    async ultimoPedido(): Promise<ItemParaRepetir[]> {
      await acertarConta();
      const r = await chamar<RepeticaoNaResposta>("conta/repetir", {});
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
  const dados = (await r.json().catch(() => null)) as Partial<PareadoNaResposta & ErroNaResposta> | null;
  if (!r.ok || !dados || typeof dados.id !== "number") throw new ErroDoServidor(dados?.erro ?? "interno", dados?.mensagem ?? "Não deu para parear agora. Tente de novo.", r.status);
  return { id: dados.id, nome: dados.nome ?? "" };
}
