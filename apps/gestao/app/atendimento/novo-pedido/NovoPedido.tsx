"use client";

/**
 * Novo pedido (igual à tela do protótipo A, decisão 0028): à esquerda o cardápio (chips de
 * categoria, busca e cartões de produto); à direita a comanda. No celular, um resumo fixo embaixo.
 *
 * Desde a E13 (decisão 0034) a comanda é GRAVADA no servidor a cada toque: o pedido nasce no primeiro
 * item (mesa, balcão ou retirada), cada item vai com uma chave (toque repetido ou internet que cai
 * lançam uma vez só) e a quantidade vai pelo valor final. O que está na comanda e ainda não foi para a
 * cozinha fica guardado; "Enviar para a cozinha" manda tudo, ou só os itens marcados (o resto fica
 * para depois). Faltou saldo: o supervisor ou o gerente libera com a senha. O preço da comanda aberta
 * é estimativa; o que vale é o que o servidor grava no envio (RC-01).
 *
 * Visual novo (decisão 0042, parte 12b): busca sem acento, carregando com esqueleto e erro com "Tentar de novo", selo de
 * situação com a palavra, gavetas (à direita; no celular, folha de baixo) para escolher, alterar e conferir, e no celular
 * o resumo fixo some quando o total da comanda está à vista (um botão forte por vez).
 *
 * Comanda que ainda não chegou (falha intermitente do CI de 06/12/2026): enquanto a comanda da mesa (ou do pedido aberto
 * pela lista) não chega, o cardápio fica travado. Antes, um toque nesse meio tempo não achava a linha que já estava na
 * comanda e lançava outra linha do mesmo produto, em vez de somar (o servidor reaproveita o pedido aberto da mesa). Se a
 * primeira leitura falha, o cardápio continua travado, com o erro e "Tentar de novo": sem a comanda, não se lança no escuro.
 * Na mesa, se o pedido fecha com a tela aberta (o caixa recebeu e foi entregue, ou desistiram em outro aparelho), a leitura
 * volta a procurar a comanda aberta da mesa (outra, ou a mesa livre) em vez de travar no pedido fechado; "Tentar de novo"
 * também procura de novo pela mesa.
 *
 * Disponibilidade (E12, decisão 0033): cada cartão mostra o selo da situação. Esgotado, acabou e fora
 * do horário ficam visíveis mas não lançam. O cardápio se atualiza a cada 30 s; a comanda, a cada 10 s
 * (outra pessoa pode lançar na mesma mesa).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao, type Situacao } from "@erp/interface";
import { vendavel, type ItemDoCardapio } from "@erp/dominio/cardapio";
import { tituloDoPedido, type ClienteNaMesa, type ComandaDoPedido, type ItemDaComanda, type PrevisaoNaTela, type RecusaPorFalta } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import { horaNaLoja } from "../../formatar";
import { achaNaBusca, BuscaDaLista, EstadoDaLista } from "../../lista-padrao";
import { chamarComRepeticao, novaChave } from "../acoes-do-pedido";
import { AlterarItem, type Alteracao } from "./AlterarItem";
import { ClientesDaMesa, ConferirCliente } from "./ClientesDaMesa";
import { ClubeNaComanda } from "./ClubeNaComanda";
import type { MembroNaMesa } from "@erp/dominio";
import { EscolherItem, type ItemEscolhido } from "./EscolherItem";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

/** Texto do selo de cada situação (nulo = sem selo). */
export function textoDaSituacao(p: Pick<ItemDoCardapio, "situacao" | "voltaAs">): string | null {
  if (p.situacao === "ultimas") return "Últimas unidades";
  if (p.situacao === "esgotado") return "Esgotado";
  if (p.situacao === "acabou") return "Acabou";
  if (p.situacao === "fora_do_horario") return p.voltaAs ? `Volta às ${p.voltaAs}` : "Fora do horário";
  return null;
}

/** Cor do selo (sempre com a palavra): últimas = atenção; esgotado e acabou = urgente; fora do horário = inativo. */
function corDaSituacao(p: Pick<ItemDoCardapio, "situacao">): Situacao {
  if (p.situacao === "ultimas") return "atencao";
  if (p.situacao === "fora_do_horario") return "inativo";
  return "urgente";
}

const ATUALIZAR_CARDAPIO_MS = 30_000;
const ATUALIZAR_COMANDA_MS = 10_000;
/** Com clientes pelo QR na mesa, a comanda muda sozinha: olha mais vezes. */
const ATUALIZAR_COM_CLIENTES_MS = 2_000;

const itensTexto = (n: number) => (n === 1 ? "1 item" : `${n} itens`);

type Janela = { produto: ItemDoCardapio; item?: ItemDaComanda } | null;
type Envio = { totalCentavos: number; liberacao: { nome: string; faltaram: string[] } | null };

export function NovoPedido({
  mesa,
  pedidoInicial,
  podeVerFoto,
  podeEntregar = false,
}: {
  mesa: { numero: number; nome: string; codigo: string } | null;
  /** Pedido aberto vindo da lista (?pedido=N). */
  pedidoInicial: number | null;
  podeVerFoto: boolean;
  /** O cargo marca Entregue (atendente; o supervisor só lança). */
  podeEntregar?: boolean;
}) {
  const [cardapio, setCardapio] = useState<ItemDoCardapio[] | null>(null);
  const [erroCardapio, setErroCardapio] = useState("");
  const [categoria, setCategoria] = useState<number | "todas">("todas");
  const [busca, setBusca] = useState("");

  const [pedidoId, setPedidoId] = useState<number | null>(pedidoInicial);
  /** O pedido que a tela está mostrando agora (para ignorar a resposta atrasada de um pedido que já não é o da tela). */
  const pedidoAtual = useRef<number | null>(pedidoInicial);
  const usarPedido = useCallback((id: number | null) => {
    pedidoAtual.current = id;
    setPedidoId(id);
  }, []);
  /** A comanda anterior da mesa fechou com a tela aberta e a tela voltou à mesa (aviso até o próximo toque). */
  const [anteriorFechada, setAnteriorFechada] = useState(false);
  const [comanda, setComanda] = useState<ComandaDoPedido | null>(null);
  const [carregandoComanda, setCarregandoComanda] = useState(pedidoInicial !== null || mesa !== null);
  /** A primeira leitura da comanda (ou do pedido da mesa) falhou: sem ela, um toque lançaria uma linha repetida. */
  const [erroDaComanda, setErroDaComanda] = useState("");
  /** A comanda já chegou uma vez (as releituras que falham depois só avisam: a última comanda lida continua valendo). */
  const comandaLida = useRef(false);
  const [tipo, setTipo] = useState<"balcao" | "retirada">("balcao");
  const [nome, setNome] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [enviado, setEnviado] = useState<Envio | null>(null);
  /** Itens da comanda aberta que ficam para depois (não vão no próximo envio). */
  const [depois, setDepois] = useState<Set<number>>(new Set());
  const [janela, setJanela] = useState<Janela>(null);
  const [erroJanela, setErroJanela] = useState("");
  const [liberar, setLiberar] = useState<{ login: string; senha: string } | null>(null);
  /** Item já na cozinha sendo alterado (decisão 0011) e a chave dessa alteração (uma por janela). */
  const [alterando, setAlterando] = useState<{ item: ItemDaComanda; chave: string } | null>(null);
  const [erroAlterar, setErroAlterar] = useState("");
  const [desistindo, setDesistindo] = useState(false);
  const [contaPedida, setContaPedida] = useState(false);
  /** Rodada em que o atendente tocou "Marcar entregue" e falta confirmar (um toque por engano cancela o aviso). */
  const [confirmandoEntrega, setConfirmandoEntrega] = useState<number | null>(null);
  /** Itens de cliente que ainda está marcando pelo QR que o atendente marcou para ir agora. */
  const [agoraMesmo, setAgoraMesmo] = useState<Set<number>>(new Set());
  const [conferindo, setConferindo] = useState<number | null>(null);
  /** O que o último Enviar tentou mandar (para "Liberar e enviar" repetir o mesmo). */
  const ultimoEnvio = useRef<number[]>([]);
  const router = useRouter();
  /** A chave do "abrir" é criada uma vez por tela: repetir cai no mesmo pedido. */
  const chaveAbrir = useRef(novaChave("abrir"));

  const telaViva = useRef(true);
  const carregarCardapio = useCallback(async () => {
    const r = await chamar<ItemDoCardapio[]>("/api/cardapio");
    if (!telaViva.current) return;
    if (r.ok && r.dados) {
      setCardapio(r.dados);
      setErroCardapio("");
    } else setErroCardapio(r.mensagem);
  }, []);
  useEffect(() => {
    telaViva.current = true;
    void carregarCardapio();
    const relogio = setInterval(() => void carregarCardapio(), ATUALIZAR_CARDAPIO_MS);
    return () => {
      telaViva.current = false;
      clearInterval(relogio);
    };
  }, [carregarCardapio]);

  // Celular: com o total da comanda à vista, o resumo fixo some (o "Enviar" forte é o da comanda).
  const totalDaComanda = useRef<HTMLDivElement>(null);
  const [totalAVista, setTotalAVista] = useState(false);
  useEffect(() => {
    const alvo = totalDaComanda.current;
    if (!alvo || typeof IntersectionObserver === "undefined") return;
    const olho = new IntersectionObserver((e) => setTotalAVista(e.some((x) => x.isIntersecting)), { threshold: 0.35 });
    olho.observe(alvo);
    return () => olho.disconnect();
  }, []);

  const temClientes = (comanda?.clientes.length ?? 0) > 0;

  // A fila de agora (E16): o atendente já informa o cliente antes de lançar.
  const [filaAgora, setFilaAgora] = useState<{ areas: { area: string; esperaS: number; texto: string }[] } | null>(null);
  useEffect(() => {
    let vivo = true;
    const carregar = () =>
      void chamar<{ areas: { area: string; esperaS: number; texto: string }[] }>("/api/producao/fila").then((r) => {
        if (vivo && r.ok && r.dados) setFilaAgora(r.dados);
      });
    carregar();
    const relogio = setInterval(carregar, 15_000);
    return () => {
      vivo = false;
      clearInterval(relogio);
    };
  }, []);

  /** Na mesa (e não num pedido aberto pela lista): a tela sabe procurar a comanda aberta dela. */
  const daMesa = mesa !== null && pedidoInicial === null;

  /** Mesa: a comanda aberta dela, se houver (com ela, a leitura da comanda continua pelo efeito do pedido). */
  const buscarDaMesa = useCallback(
    async (vivo: () => boolean = () => true) => {
      if (!mesa) return;
      const r = await chamar<{ pedidoId: number | null }>(`/api/pedidos/mesa?codigo=${encodeURIComponent(mesa.codigo)}`);
      if (!vivo()) return;
      if (r.ok && r.dados?.pedidoId) {
        usarPedido(r.dados.pedidoId);
        return;
      }
      // Sem resposta, não se sabe se a mesa já tem comanda: trava o cardápio até ler de novo.
      setErroDaComanda(r.ok ? "" : r.mensagem);
      setCarregandoComanda(false);
    },
    [mesa, usarPedido],
  );

  /**
   * Procura de novo a comanda aberta da mesa, do zero: o pedido que a tela tinha fechou (ou a leitura falhou). O próximo
   * item abre outro pedido com uma chave nova (a de antes é do pedido fechado e cairia nele).
   */
  const procurarNaMesa = useCallback(
    (fechou: boolean) => {
      comandaLida.current = false;
      chaveAbrir.current = novaChave("abrir");
      usarPedido(null);
      setComanda(null);
      setDepois(new Set());
      setAgoraMesmo(new Set());
      // Nada do pedido de antes fica aberto na tela: uma pergunta ("Desistir da comanda?", "Já entregou?"), a liberação sem
      // saldo, uma gaveta ou um aviso de antes valeria, num toque, para o pedido novo da mesa.
      setDesistindo(false);
      setContaPedida(false);
      setLiberar(null);
      setEnviado(null);
      setErro("");
      setConfirmandoEntrega(null);
      setConferindo(null);
      setAlterando(null);
      setJanela(null);
      setErroDaComanda("");
      setAnteriorFechada(fechou);
      setCarregandoComanda(true);
      void buscarDaMesa();
    },
    [buscarDaMesa, usarPedido],
  );

  const novaLeitura = usarOrdemDasLeituras();
  const recarregar = useCallback(
    async (id: number) => {
      const vale = novaLeitura();
      const r = await chamar<ComandaDoPedido>(`/api/pedidos/comanda?id=${id}`);
      // Resposta de um pedido que já não é o da tela (a tela voltou à mesa, ou abriu outro): não vale mais.
      if (id !== pedidoAtual.current) return;
      // Lançar o primeiro item faz duas leituras juntas: a mais antiga (a comanda ainda vazia) pode chegar por último.
      if (!vale()) return;
      // Mesa: o pedido fechou (ou não existe mais para quem só lança): volta a procurar a comanda aberta da mesa.
      if (daMesa && (r.status === 404 || (r.ok && r.dados?.fechado))) return procurarNaMesa(true);
      if (r.ok && r.dados) {
        comandaLida.current = true;
        setComanda(r.dados);
        setErroDaComanda("");
      } else if (!comandaLida.current) setErroDaComanda(r.mensagem);
      else if (r.status !== 0) setErro(r.mensagem);
      setCarregandoComanda(false);
    },
    [daMesa, procurarNaMesa, novaLeitura],
  );

  useEffect(() => {
    if (pedidoInicial !== null || !mesa) return;
    let vivo = true;
    void buscarDaMesa(() => vivo);
    return () => {
      vivo = false;
    };
  }, [mesa, pedidoInicial, buscarDaMesa]);

  /** "Tentar de novo" da comanda que não chegou: na mesa, procura a comanda aberta dela de novo; fora dela, lê o pedido. */
  function lerComandaDeNovo() {
    if (daMesa) return procurarNaMesa(false);
    setErroDaComanda("");
    setCarregandoComanda(true);
    if (pedidoId !== null) void recarregar(pedidoId);
  }

  useEffect(() => {
    if (pedidoId === null) return;
    void recarregar(pedidoId);
    const relogio = setInterval(() => void recarregar(pedidoId), temClientes ? ATUALIZAR_COM_CLIENTES_MS : ATUALIZAR_COMANDA_MS);
    return () => clearInterval(relogio);
  }, [pedidoId, recarregar, temClientes]);

  const produtos = cardapio ?? [];
  const categorias = produtos.map((p) => p.categoria).filter((c, i, l) => l.findIndex((x) => x.id === c.id) === i);
  const visiveis = produtos.filter((p) => (categoria === "todas" || p.categoria.id === categoria) && achaNaBusca(busca, p.nome));

  const fechado = comanda?.fechado ?? false;
  // A sobremesa guardada para depois do pedido do totem (PR T2c) não é a rodada aberta: tem o "Enviar agora" dela.
  const aberta = comanda?.rodadas.find((r) => r.estado !== "enviada" && !r.guardada) ?? null;
  const guardada = comanda?.rodadas.find((r) => r.guardada) ?? null;
  const enviadas = comanda?.rodadas.filter((r) => r.estado === "enviada") ?? [];
  const naComanda = aberta?.itens ?? [];
  const clientes = comanda?.clientes ?? [];
  // O Clube pelo QR da mesa (decisão 0072, parte 5e): o membro de cada celular (nome, alerta de alergia, pontos de hoje). Lido
  // junto com a comanda, só quando há celulares; sem a permissão do Clube (403), fica vazio.
  const [membros, setMembros] = useState<MembroNaMesa[]>([]);
  const comClientes = clientes.length > 0;
  useEffect(() => {
    if (pedidoId === null || !comClientes) return setMembros([]);
    let vivo = true;
    void chamar<MembroNaMesa[]>(`/api/pedidos/clube/mesa?id=${pedidoId}`).then((r) => {
      if (vivo && r.ok && r.dados) setMembros(r.dados);
    });
    return () => {
      vivo = false;
    };
  }, [pedidoId, comClientes, comanda]);
  const clienteDe = (i: ItemDaComanda): ClienteNaMesa | null => (i.sessaoId === null ? null : (clientes.find((c) => c.sessaoId === i.sessaoId) ?? null));
  /** Item de cliente que ainda está marcando (não tocou Encerrei): por padrão fica para depois. */
  const marcando = (i: ItemDaComanda) => {
    const c = clienteDe(i);
    return !!c && !c.encerrou;
  };
  const comCaixa = naComanda.length > 1 || naComanda.some(marcando);
  const vaiAgora = (i: ItemDaComanda) => (marcando(i) ? agoraMesmo.has(i.id) : !depois.has(i.id));
  // Com um item só (que não é de cliente marcando) não há caixa "Enviar agora": ele vai.
  const vaoAgora = comCaixa ? naComanda.filter(vaiAgora) : naComanda;
  const comProblema = vaoAgora.find((i) => i.problema);
  // Com um item só não há caixa: a marcação antiga não pode voltar sozinha quando entrar outro item.
  useEffect(() => {
    if (!comCaixa) setDepois((d) => (d.size ? new Set() : d));
  }, [comCaixa]);
  /** Sem a comanda (chegando ou com erro), o cardápio fica travado: o toque não sabe o que já está lançado. */
  const comandaDesconhecida = carregandoComanda || !!erroDaComanda;
  const titulo = comanda ? tituloDoPedido(comanda) : mesa ? mesa.nome : "Novo pedido";
  const contas = comanda?.contas ?? { itens: 0, servico: 0, total: 0, quantidade: 0 };
  const precisaDoTipo = !mesa && pedidoId === null;

  /** Garante o pedido (cria no primeiro item). */
  async function garantirPedido(): Promise<number | null> {
    if (pedidoId !== null) return pedidoId;
    const corpo = mesa
      ? { chave: chaveAbrir.current, tipo: "mesa", mesa: mesa.codigo }
      : { chave: chaveAbrir.current, tipo, ...(nome.trim() ? { nome: nome.trim() } : {}) };
    const r = await chamarComRepeticao<{ pedidoId: number }>("/api/pedidos", corpo);
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return null;
    }
    usarPedido(r.dados.pedidoId);
    return r.dados.pedidoId;
  }

  async function executar(acao: () => Promise<string | null>) {
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    setEnviado(null);
    setAnteriorFechada(false);
    try {
      const falha = await acao();
      if (falha) setErro(falha);
    } finally {
      setOcupado(false);
    }
  }

  /** Lança um item (com a chave nova desta ação). */
  async function lancar(p: ItemDoCardapio, e: ItemEscolhido): Promise<string | null> {
    const id = await garantirPedido();
    if (id === null) return null;
    const r = await chamarComRepeticao("/api/pedidos/itens", {
      chave: novaChave("item"),
      pedidoId: id,
      produtoId: p.id,
      quantidade: e.quantidade,
      ...(Object.keys(e.escolha).length ? { escolha: e.escolha } : {}),
      ...(e.observacao ? { observacao: e.observacao } : {}),
    });
    await recarregar(id);
    return r.ok ? null : r.mensagem;
  }

  function tocarProduto(p: ItemDoCardapio) {
    if (!vendavel(p.situacao) || fechado || comandaDesconhecida) return;
    if (p.escolhas) {
      setErroJanela("");
      setJanela({ produto: p });
      return;
    }
    // Produto simples já na comanda (sem escolha nem observação): soma na mesma linha.
    const igual = naComanda.find((i) => i.produtoId === p.id && !i.observacao && !i.cliente && i.detalhe.length === 0);
    if (igual) return void executar(() => mudarQuantidade(igual, igual.quantidade + 1));
    void executar(() => lancar(p, { escolha: {}, quantidade: 1, observacao: "" }));
  }

  async function mudarQuantidade(i: ItemDaComanda, quantidade: number): Promise<string | null> {
    if (pedidoId === null) return null;
    const r =
      quantidade <= 0
        ? await chamarComRepeticao("/api/pedidos/itens/tirar", { pedidoId, itemId: i.id, de: i.quantidade })
        : await chamarComRepeticao("/api/pedidos/itens/mudar", { pedidoId, itemId: i.id, quantidade: Math.min(99, quantidade), de: i.quantidade });
    await recarregar(pedidoId);
    return r.ok ? null : r.mensagem;
  }

  async function confirmarJanela(e: ItemEscolhido) {
    if (!janela || ocupado) return;
    setOcupado(true);
    setErroJanela("");
    try {
      let falha: string | null;
      if (janela.item) {
        const r = await chamarComRepeticao("/api/pedidos/itens/mudar", { pedidoId, itemId: janela.item.id, observacao: e.observacao || null });
        if (pedidoId !== null) await recarregar(pedidoId);
        falha = r.ok ? null : r.mensagem;
      } else falha = await lancar(janela.produto, e);
      if (falha) setErroJanela(falha);
      else setJanela(null);
    } finally {
      setOcupado(false);
    }
  }

  async function confirmarAlteracao(a: Alteracao) {
    if (!alterando || pedidoId === null || ocupado) return;
    setOcupado(true);
    setErroAlterar("");
    try {
      const r = await chamarComRepeticao("/api/pedidos/itens/alterar", { pedidoId, pedidoItemId: alterando.item.id, chave: alterando.chave, ...a });
      await recarregar(pedidoId);
      if (r.ok) setAlterando(null);
      else setErroAlterar(r.mensagem);
    } finally {
      setOcupado(false);
    }
  }

  async function pedirAConta() {
    if (pedidoId === null) return;
    await executar(async () => {
      const r = await chamarComRepeticao("/api/pedidos/pedir-conta", { pedidoId });
      if (!r.ok) return r.mensagem;
      setContaPedida(true);
      return null;
    });
  }

  async function desistir() {
    if (pedidoId === null) return;
    await executar(async () => {
      const r = await chamarComRepeticao("/api/pedidos/desistir", { pedidoId });
      if (!r.ok) {
        setDesistindo(false);
        await recarregar(pedidoId);
        return r.mensagem;
      }
      router.push(mesa ? "/atendimento" : "/atendimento/pedidos");
      return null;
    });
  }

  async function enviar(comLiberacao?: { login: string; senha: string }, so?: number[]) {
    if (!aberta || pedidoId === null) return;
    const ids = comLiberacao ? ultimoEnvio.current : (so ?? vaoAgora.map((i) => i.id));
    if (!ids.length) return;
    ultimoEnvio.current = ids;
    await executar(async () => {
      const r = await chamarComRepeticao<Envio & { dados?: Partial<RecusaPorFalta> }>("/api/pedidos/enviar", {
        pedidoId,
        rodadaId: aberta.id,
        // Sempre a lista do que a tela mostra: item que outro aparelho lançou depois não vai sem ser visto,
        // e se outro aparelho enviou antes o servidor avisa em vez de dizer "enviado".
        itens: ids,
        ...(comLiberacao ? { liberacao: comLiberacao } : {}),
      });
      await recarregar(pedidoId);
      if (r.ok && r.dados) {
        setEnviado(r.dados);
        setDepois(new Set());
        setAgoraMesmo(new Set());
        setLiberar(null);
        setConferindo(null);
        return null;
      }
      // Recusou (qualquer motivo: senha errada, estoque ocupado, fila do envio cheia, sem saldo): com a liberação aberta, o
      // login fica e a SENHA do supervisor sai, para ele digitar de novo (decisão 0027, "espera máxima do estoque"). A
      // liberação abre só com o sinal do servidor.
      setLiberar((l) => (l ? { ...l, senha: "" } : r.dados?.dados?.podeLiberar ? { login: "", senha: "" } : null));
      return r.mensagem;
    });
  }

  /** Como o cliente quer receber (E15): a pergunta só aparece quando o envio vai para mais de uma área. */
  const variasAreas = new Set(vaoAgora.flatMap((i) => i.areas)).size > 1;
  async function comoReceber(modo: "junto" | "partes") {
    if (!aberta || pedidoId === null || aberta.receber === modo) return;
    await executar(async () => {
      const r = await chamar("/api/pedidos/receber", "POST", { pedidoId, rodadaId: aberta.id, modo });
      await recarregar(pedidoId);
      return r.ok ? null : r.mensagem;
    });
  }
  /** "A sobremesa acabou: encerrar" (revisão do PR 611, B1): com o motivo; o financeiro devolve a parte dela à mão. */
  const [encerrando, setEncerrando] = useState<string | null>(null);
  async function encerrarSobremesa() {
    if (pedidoId === null || encerrando === null) return;
    await executar(async () => {
      const r = await chamar("/api/pedidos/sobremesa/encerrar", "POST", { pedidoId, motivo: encerrando.trim() });
      await recarregar(pedidoId);
      if (r.ok) setEncerrando(null);
      return r.ok ? null : r.mensagem;
    });
  }
  /** "Enviar agora" a sobremesa guardada do pedido do totem (o cliente pediu ao atendente, ou a mesa terminou). */
  async function enviarSobremesa() {
    if (pedidoId === null) return;
    await executar(async () => {
      const r = await chamar("/api/pedidos/sobremesa", "POST", { pedidoId });
      await recarregar(pedidoId);
      return r.ok ? null : r.mensagem;
    });
  }
  async function marcarEntregue(rodadaId: number) {
    if (pedidoId === null) return;
    await executar(async () => {
      const r = await chamar("/api/pedidos/entregue", "POST", { pedidoId, rodadaId });
      setConfirmandoEntrega(null);
      await recarregar(pedidoId);
      return r.ok ? null : r.mensagem;
    });
  }

  const totalAgora = vaoAgora.reduce((s, i) => s + (i.totalCentavos ?? 0), 0);
  const quantosAgora = vaoAgora.reduce((s, i) => s + i.quantidade, 0);
  const parcial = vaoAgora.length > 0 && vaoAgora.length < naComanda.length;
  const textoEnviar = parcial ? `Enviar ${itensTexto(quantosAgora)} agora` : "Enviar para a cozinha";
  const podeEnviar = !ocupado && !fechado && vaoAgora.length > 0 && !comProblema;

  return (
    <div className="np">
      <div className="np-cardapio">
        <h1>Novo pedido</h1>
        <p className="hor-tela__intro">Toque no item para lançar na comanda.</p>
        {filaAgora && (
          <p className="np-fila" data-testid="fila-agora">
            <Icone nome="relogio" />
            <span>{filaAgora.areas.map((a) => `${a.area === "cozinha" ? "Cozinha" : "Cafeteria"}: ${a.texto}`).join(". ")}.</span>
          </p>
        )}
        {erroDaComanda && (
          <div className="lp-estado" data-testid="comanda-erro">
            <Aviso tipo="perigo">
              A comanda não carregou: {erroDaComanda} O cardápio fica travado até ela chegar, para não lançar de novo o que já está nela.
            </Aviso>
            <Botao variante="secundario" onClick={lerComandaDeNovo}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {cardapio && erroCardapio && (
          <div className="lp-estado" data-testid="releitura-erro">
            <Aviso tipo="perigo">{erroCardapio}</Aviso>
            <Botao variante="secundario" onClick={() => void carregarCardapio()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        <EstadoDaLista
          id="cardapio-do-pedido"
          carregando={!cardapio && !erroCardapio}
          erro={cardapio ? "" : erroCardapio}
          textoCarregando="Carregando o cardápio…"
          aoTentarDeNovo={() => {
            setErroCardapio("");
            void carregarCardapio();
          }}
          vazio={cardapio && produtos.length === 0 ? "Nenhum produto à venda no cardápio. Quem cuida dos cadastros ativa os produtos em Cadastros, Produtos." : null}
        >
          <div className="np-barra">
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar produto" exemplo="Buscar, ex.: café" />
            <div className="balcao-chips np-categorias" role="group" aria-label="Categorias do cardápio">
              <button type="button" className="balcao-chip" aria-pressed={categoria === "todas"} onClick={() => setCategoria("todas")}>
                Todas <em>{produtos.length}</em>
              </button>
              {categorias.map((c) => (
                <button key={c.id} type="button" className="balcao-chip" aria-pressed={categoria === c.id} onClick={() => setCategoria(c.id)}>
                  {c.nome} <em>{produtos.filter((p) => p.categoria.id === c.id).length}</em>
                </button>
              ))}
            </div>
          </div>
          {visiveis.length === 0 ? (
            <div className="hor-vazio lp-estado">
              <p>Nenhum produto com &quot;{busca.trim()}&quot; nesta categoria.</p>
              <Botao variante="secundario" onClick={() => setBusca("")}>
                Limpar a busca
              </Botao>
            </div>
          ) : (
            // Sem a comanda, os cartões ficam travados (claros) até ela chegar; nenhuma linha entra ou sai em cima da grade, para o
            // toque não cair noutro produto quando a comanda chega.
            <div className="np-grade" id="cardapio-do-pedido" aria-busy={carregandoComanda || undefined}>
              {visiveis.map((p) => {
                const selo = textoDaSituacao(p);
                const pode = vendavel(p.situacao) && !fechado;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="np-prod"
                    disabled={!pode || ocupado || comandaDesconhecida}
                    data-situacao={p.situacao}
                    aria-label={
                      pode
                        ? `${p.escolhas ? "Escolher" : "Lançar"} ${p.nome}, ${textoDosCentavos(p.precoCentavos)}${selo ? `, ${selo.toLocaleLowerCase("pt-BR")}` : ""}`
                        : `${p.nome}: ${selo ?? "pedido fechado"}`
                    }
                    onClick={() => tocarProduto(p)}
                  >
                    {podeVerFoto && p.fotoId ? (
                      <img className="np-prod__foto" src={`/api/cadastros/produtos/foto/${p.fotoId}`} alt="" loading="lazy" />
                    ) : (
                      <span className="np-prod__foto np-prod__inicial" aria-hidden="true">
                        {p.nome.trim().charAt(0).toLocaleUpperCase("pt-BR")}
                      </span>
                    )}
                    <span className="np-prod__txt">
                      <b>{p.nome}</b>
                      {selo && (
                        <SeloDeSituacao situacao={corDaSituacao(p)} className="np-prod__selo" data-testid="selo-da-situacao">
                          {selo}
                        </SeloDeSituacao>
                      )}
                      <span className="np-prod__linha">
                        <span className="np-prod__preco">{p.escolhas ? `a partir de ${textoDosCentavos(p.precoCentavos)}` : textoDosCentavos(p.precoCentavos)}</span>
                        {pode && <span className="np-prod__add">{p.escolhas ? "+ escolher" : "+ lançar"}</span>}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </EstadoDaLista>
      </div>

      <aside className="np-comanda" id="comanda" aria-label="Comanda" aria-busy={ocupado}>
        <div className="np-comanda__cab">
          <div>
            <small>Comanda{comanda ? ` ${comanda.id}` : ""}</small>
            <b data-testid="comanda-mesa">{titulo}</b>
          </div>
          <span className="np-comanda__qtd">{itensTexto(contas.quantidade)}</span>
        </div>
        {precisaDoTipo && (
          <div className="np-tipo">
            <div className="balcao-chips" role="group" aria-label="Tipo do pedido">
              <button type="button" className="balcao-chip" aria-pressed={tipo === "balcao"} onClick={() => setTipo("balcao")}>
                Balcão
              </button>
              <button type="button" className="balcao-chip" aria-pressed={tipo === "retirada"} onClick={() => setTipo("retirada")}>
                Retirada
              </button>
            </div>
            <Campo
              rotulo={tipo === "retirada" ? "Nome para chamar" : "Nome para chamar (opcional)"}
              explicacao="O nome que aparece no pedido para chamar o cliente."
              exemplo="Ana"
              value={nome}
              maxLength={40}
              onChange={(e) => setNome(e.target.value)}
            />
            <p className="np-comanda__sem-mesa">
              É de mesa? <Link href="/atendimento">Escolher a mesa no mapa</Link>
            </p>
          </div>
        )}
        {pedidoId !== null && clientes.length > 0 && !fechado && (
          <ClientesDaMesa pedidoId={pedidoId} clientes={clientes} membros={membros} itens={naComanda} ocupado={ocupado} aoConferir={setConferindo} aoMudar={() => void recarregar(pedidoId)} />
        )}
        {pedidoId !== null && !fechado && <ClubeNaComanda pedidoId={pedidoId} itensAbertos={naComanda} aoMudar={() => void recarregar(pedidoId)} />}
        <div className="np-itens" data-testid="comanda-itens">
          {anteriorFechada && (
            <p className="np-aviso np-itens__aviso" data-testid="comanda-anterior-fechada">
              A comanda anterior desta mesa foi fechada. Esta é a mesa agora.
            </p>
          )}
          {carregandoComanda && <p className="np-vazio">Carregando a comanda…</p>}
          {guardada?.guardada && (
            <section className="np-rodada" aria-label="Sobremesa guardada para depois" data-testid="sobremesa-guardada">
              <h2 className="np-rodada__titulo">
                <Icone nome="relogio" />
                Sobremesa guardada para depois
              </h2>
              <p className="np-item__detalhe">
                {guardada.guardada.pedida
                  ? "O cliente pediu no app: vai para a cozinha agora."
                  : guardada.guardada.vaiAs
                    ? `Paga. Vai sozinha para a cozinha às ${horaNaLoja(guardada.guardada.vaiAs)}, ou quando o cliente pedir no app.`
                    : "Esperando o pagamento."}
              </p>
              {guardada.guardada.faltou && (
                <p className="np-aviso" data-testid="sobremesa-faltou">
                  {guardada.guardada.desistiu
                    ? "A sobremesa acabou e o sistema parou de tentar. Fale com o cliente: reponha e toque em Enviar agora, ou encerre (a parte dela é devolvida à mão)."
                    : "Faltou estoque para a sobremesa. O sistema tenta de novo por alguns minutos; se repor, toque em Enviar agora."}
                </p>
              )}
              {guardada.itens.map((i) => (
                <div key={i.id} className="np-item np-item--enviado">
                  <b>
                    {i.quantidade}x {i.nome}
                  </b>
                </div>
              ))}
              {!fechado && guardada.guardada.vaiAs && (
                <div className="cadastros__botoes">
                  <Botao variante="secundario" disabled={ocupado} onClick={() => void enviarSobremesa()} data-testid="enviar-sobremesa">
                    Enviar agora
                  </Botao>
                  {guardada.guardada.faltou && encerrando === null && (
                    <Botao variante="secundario" disabled={ocupado} onClick={() => setEncerrando("")} data-testid="encerrar-sobremesa">
                      A sobremesa acabou: encerrar
                    </Botao>
                  )}
                </div>
              )}
              {!fechado && encerrando !== null && (
                <div className="np-rodada__confirmar" role="group" aria-label="Encerrar a sobremesa">
                  <Campo
                    rotulo="Motivo"
                    explicacao="Por que a sobremesa não vai (fica registrado). O financeiro recebe um aviso para devolver a parte dela à mão."
                    exemplo="Acabou o brownie; cliente avisado."
                    value={encerrando}
                    maxLength={200}
                    onChange={(e) => setEncerrando(e.target.value)}
                    autoComplete="off"
                    data-testid="motivo-encerrar-sobremesa"
                  />
                  <div className="cadastros__botoes">
                    <Botao type="button" variante="secundario" onClick={() => setEncerrando(null)}>
                      Não
                    </Botao>
                    <Botao type="button" disabled={ocupado || encerrando.trim().length < 3} onClick={() => void encerrarSobremesa()} data-testid="confirmar-encerrar-sobremesa">
                      Encerrar a sobremesa
                    </Botao>
                  </div>
                </div>
              )}
            </section>
          )}
          {enviadas.map((r) => (
            <section key={r.id} className="np-rodada" aria-label={`Enviado às ${horaNaLoja(r.enviadaEm!)}`}>
              <h2 className="np-rodada__titulo">
                <Icone nome="ok" />
                Na cozinha desde {horaNaLoja(r.enviadaEm!)}
              </h2>
              {r.previsao && <LinhaDaPrevisao previsao={r.previsao} />}
              {r.entregue ? (
                <p className="np-rodada__entregue" data-testid="rodada-entregue">
                  Entregue às {horaNaLoja(r.entregueEm!)}
                  {r.entreguePor ? ` por ${r.entreguePor}` : ""}
                </p>
              ) : (
                <div className="np-rodada__entrega">
                  {r.receber === "partes" && <span className="np-item__detalhe">O que ficar pronto, pode trazer</span>}
                  {podeEntregar && !fechado && confirmandoEntrega !== r.id && (
                    <Botao variante="secundario" disabled={ocupado} onClick={() => setConfirmandoEntrega(r.id)} data-testid="marcar-entregue">
                      Marcar entregue
                    </Botao>
                  )}
                  {podeEntregar && !fechado && confirmandoEntrega === r.id && (
                    <div className="np-rodada__confirmar" role="group" aria-label="Confirmar entrega">
                      <span className="np-aviso">Já entregou tudo desta parte na mesa? Depois disso não sai aviso de pronto.</span>
                      <div className="cadastros__botoes">
                        <Botao type="button" variante="secundario" onClick={() => setConfirmandoEntrega(null)}>
                          Não
                        </Botao>
                        <Botao type="button" disabled={ocupado} onClick={() => void marcarEntregue(r.id)} data-testid="confirmar-entregue">
                          Sim, entregue
                        </Botao>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {r.itens.map((i) => (
                <div key={i.id} className="np-item np-item--enviado" data-testid="item-enviado">
                  <b>
                    {i.quantidade}x {i.nome}
                  </b>
                  <span className="np-item__valor">{textoDosCentavos(((i.unitarioCentavos ?? 0) * (i.quantidade - i.cancelados)))}</span>
                  {i.producao && i.quantidade > i.cancelados && (
                    <span className={`np-item__producao np-item__producao--${i.producao.situacao}`} data-testid="situacao-na-producao">
                      {i.producao.texto}
                    </span>
                  )}
                  {(i.detalhe.length > 0 || i.observacao || i.cancelados > 0) && (
                    <span className="np-item__detalhe">
                      {[...i.detalhe, i.observacao ? `Obs.: ${i.observacao}` : null, i.cancelados ? `${i.cancelados} tirado${i.cancelados > 1 ? "s" : ""}` : null]
                        .filter(Boolean)
                        .join(". ")}
                    </span>
                  )}
                  {!fechado && i.quantidade > i.cancelados && (
                    <span className="np-item__acoes">
                      <button
                        type="button"
                        className="np-item__link"
                        aria-label={`Alterar ${i.nome}`}
                        onClick={() => {
                          setErroAlterar("");
                          setAlterando({ item: i, chave: novaChave("alterar") });
                        }}
                      >
                        Alterar
                      </button>
                    </span>
                  )}
                </div>
              ))}
            </section>
          ))}
          {erroDaComanda && <p className="np-vazio">A comanda não carregou.</p>}
          {!carregandoComanda && !erroDaComanda && naComanda.length === 0 && enviadas.length === 0 && <p className="np-vazio">Toque num item do cardápio para lançar.</p>}
          {naComanda.length > 0 && (
            <section className="np-rodada" aria-label="Ainda não enviado">
              {enviadas.length > 0 && <h2 className="np-rodada__titulo">Ainda não enviado</h2>}
              {naComanda.map((i) => (
                <div key={i.id} className="np-item" data-testid="item-na-comanda">
                  <b>{i.nome}</b>
                  <span className="np-item__valor">{i.totalCentavos === null ? "" : textoDosCentavos(i.totalCentavos)}</span>
                  <span className="np-qtd">
                    <button type="button" aria-label={`Tirar um ${i.nome}`} disabled={ocupado} onClick={() => void executar(() => mudarQuantidade(i, i.quantidade - 1))}>
                      <Icone nome="menos" />
                    </button>
                    <span aria-label={`Quantidade de ${i.nome}`}>{i.quantidade}</span>
                    <button type="button" aria-label={`Pôr mais um ${i.nome}`} disabled={ocupado || !!i.problema} onClick={() => void executar(() => mudarQuantidade(i, i.quantidade + 1))}>
                      <Icone nome="mais" />
                    </button>
                  </span>
                  <span className="np-item__cada">{i.unitarioCentavos === null ? "" : `${textoDosCentavos(i.unitarioCentavos)} cada`}</span>
                  {(i.detalhe.length > 0 || i.observacao || i.sessaoId !== null) && (
                    <span className="np-item__detalhe">
                      {[i.sessaoId !== null ? `Do cliente: ${clienteDe(i)?.rotulo ?? "saiu da mesa"}` : null, ...i.detalhe, i.observacao ? `Obs.: ${i.observacao}` : null].filter(Boolean).join(". ")}
                    </span>
                  )}
                  {i.problema && <span className="np-item__aviso">{i.problema} Tire da comanda.</span>}
                  <span className="np-item__acoes">
                    <button
                      type="button"
                      className="np-item__link"
                      onClick={() => {
                        const produto = produtos.find((p) => p.id === i.produtoId);
                        if (produto) {
                          setErroJanela("");
                          setJanela({ produto, item: i });
                        }
                      }}
                    >
                      {i.observacao ? "Mudar observação" : "Observação"}
                    </button>
                    {comCaixa && (
                      <label className="np-item__agora">
                        <input
                          type="checkbox"
                          checked={vaiAgora(i)}
                          onChange={(e) => {
                            const mexer = (d: Set<number>, tirar: boolean) => {
                              const n = new Set(d);
                              if (tirar) n.delete(i.id);
                              else n.add(i.id);
                              return n;
                            };
                            if (marcando(i)) setAgoraMesmo((d) => mexer(d, !e.target.checked));
                            else setDepois((d) => mexer(d, e.target.checked));
                          }}
                        />
                        Enviar agora
                      </label>
                    )}
                  </span>
                </div>
              ))}
            </section>
          )}
        </div>
        <div className="np-total" ref={totalDaComanda}>
          <div className="np-total__l">
            <span>Itens</span>
            <span data-testid="comanda-itens-valor">{textoDosCentavos(contas.itens)}</span>
          </div>
          {(comanda?.servicoPorcento ?? 0) > 0 && (
            <div className="np-total__l">
              <span>Serviço {comanda!.servicoPorcento}%</span>
              <span data-testid="comanda-servico">{textoDosCentavos(contas.servico)}</span>
            </div>
          )}
          <div className="np-total__l np-total__l--total">
            <span>Total</span>
            <span data-testid="comanda-total">{textoDosCentavos(contas.total)}</span>
          </div>
          {erro && (
            <p className="np-erro" role="alert">
              {erro}
            </p>
          )}
          {enviado && (
            <p className="np-ok" role="status">
              Enviado para a cozinha ({textoDosCentavos(enviado.totalCentavos)}).
              {enviado.liberacao ? ` Liberado sem saldo por ${enviado.liberacao.nome}: a contagem foi pedida.` : ""}
            </p>
          )}
          {liberar && (
            <form
              className="np-liberar"
              aria-label="Liberar venda sem saldo"
              onSubmit={(e) => {
                e.preventDefault();
                void enviar(liberar);
              }}
            >
              <p className="np-liberar__texto">Supervisor ou gerente: digite seu login e senha para liberar.</p>
              <Campo rotulo="Login de quem libera" explicacao="O login do supervisor ou do gerente desta loja." exemplo="maria.silva" autoComplete="off" value={liberar.login} onChange={(e) => setLiberar({ ...liberar, login: e.target.value })} />
              <Campo rotulo="Senha de quem libera" explicacao="A senha de entrar no sistema. Fica registrado quem liberou." exemplo="(a senha não aparece)" type="password" autoComplete="off" value={liberar.senha} onChange={(e) => setLiberar({ ...liberar, senha: e.target.value })} />
              <div className="cadastros__botoes">
                <Botao type="button" variante="secundario" onClick={() => setLiberar(null)}>
                  Cancelar
                </Botao>
                <Botao type="submit" disabled={ocupado || !liberar.login || !liberar.senha}>
                  Liberar e enviar
                </Botao>
              </div>
            </form>
          )}
          {!liberar && !fechado && aberta && variasAreas && (
            <div className="np-receber" role="group" aria-label="Como o cliente quer receber">
              <span className="np-receber__texto">Vai para a cozinha e a cafeteria. Como o cliente quer receber?</span>
              <div className="balcao-chips">
                <button type="button" className="balcao-chip" aria-pressed={aberta.receber === "junto"} disabled={ocupado} onClick={() => void comoReceber("junto")}>
                  Tudo junto
                </button>
                <button type="button" className="balcao-chip" aria-pressed={aberta.receber === "partes"} disabled={ocupado} onClick={() => void comoReceber("partes")}>
                  O que ficar pronto, pode trazer
                </button>
              </div>
            </div>
          )}
          {!liberar && !fechado && comanda?.seEnviarAgora && vaoAgora.length > 0 && (
            <p className="np-previsao" data-testid="se-enviar-agora">
              Se enviar agora: <b>{comanda.seEnviarAgora.texto}</b>, pronto por volta de {horaNaLoja(comanda.seEnviarAgora.previstoPara)}.
            </p>
          )}
          {!liberar && (
            <Botao disabled={!podeEnviar} onClick={() => void enviar()} data-testid="enviar-cozinha">
              <Icone nome="enviar" />
              {textoEnviar}
            </Botao>
          )}
          {parcial && <p className="np-aviso">Os desmarcados ficam guardados na comanda para enviar depois ({textoDosCentavos(totalAgora)} agora).</p>}
          {fechado && <p className="np-aviso">Este pedido já foi fechado.</p>}
          {!fechado && pedidoId !== null && comanda && enviadas.length === 0 && (
            <div className="np-desistir">
              {desistindo ? (
                <>
                  <p className="np-aviso">Desistir da comanda? Nada foi para a cozinha; os itens saem e a comanda fecha.</p>
                  <div className="cadastros__botoes">
                    <Botao type="button" variante="secundario" onClick={() => setDesistindo(false)}>
                      Não
                    </Botao>
                    <Botao type="button" variante="perigo" disabled={ocupado} onClick={() => void desistir()}>
                      Sim, desistir
                    </Botao>
                  </div>
                </>
              ) : (
                <button type="button" className="np-item__link" onClick={() => setDesistindo(true)}>
                  Desistir da comanda
                </button>
              )}
            </div>
          )}
          {!fechado && pedidoId !== null && enviadas.length > 0 && (
            <div className="np-desistir">
              {contaPedida ? (
                <p className="np-aviso" data-testid="conta-pedida">
                  Conta pedida: o caixa já vê esta comanda em destaque.
                </p>
              ) : (
                <Botao type="button" variante="secundario" disabled={ocupado} onClick={() => void pedirAConta()} data-testid="pedir-conta">
                  Pedir a conta
                </Botao>
              )}
            </div>
          )}
        </div>
      </aside>

      <div className={`np-resumo${totalAVista ? " np-resumo--escondido" : ""}`} aria-hidden={totalAVista || undefined}>
        <a href="#comanda" className="np-resumo__texto">
          <b>
            {titulo}, {itensTexto(contas.quantidade)}
          </b>
          <small>Total {textoDosCentavos(contas.total)}. Toque para ver a comanda.</small>
        </a>
        <Botao disabled={!podeEnviar || !!liberar} onClick={() => void enviar()}>
          <Icone nome="enviar" />
          Enviar
        </Botao>
      </div>

      {conferindo !== null && clientes.some((c) => c.sessaoId === conferindo) && (
        <ConferirCliente
          cliente={clientes.find((c) => c.sessaoId === conferindo)!}
          pedidoId={pedidoId!}
          membro={membros.find((m) => m.sessaoId === conferindo) ?? null}
          aoMudar={() => pedidoId !== null && void recarregar(pedidoId)}
          itens={naComanda.filter((i) => i.sessaoId === conferindo)}
          comOutros={vaoAgora.filter((i) => i.sessaoId !== conferindo).length}
          ocupado={ocupado}
          outrosComProblema={vaoAgora.some((i) => i.sessaoId !== conferindo && !!i.problema)}
          erro={erro}
          aoEnviarDele={(ids) => void enviar(undefined, ids)}
          // Junto: os dele mais o que já está marcado para ir (quem ainda marca fica fora, salvo se marcado).
          aoEnviarTudo={(ids) => void enviar(undefined, [...new Set([...ids, ...vaoAgora.map((i) => i.id)])])}
          aoFechar={() => setConferindo(null)}
        />
      )}
      {alterando && (
        <AlterarItem item={alterando.item} ocupado={ocupado} erro={erroAlterar} aoConfirmar={(a) => void confirmarAlteracao(a)} aoFechar={() => setAlterando(null)} />
      )}
      {janela && (
        <EscolherItem
          produto={janela.produto}
          soObservacao={!!janela.item}
          observacaoInicial={janela.item?.observacao ?? ""}
          ocupado={ocupado}
          erro={erroJanela}
          aoConfirmar={(e) => void confirmarJanela(e)}
          aoFechar={() => setJanela(null)}
        />
      )}
    </div>
  );
}

/** A previsão da rodada na produção (E16): faixa, horário e, se piorou, o que foi prometido. */
function LinhaDaPrevisao({ previsao }: { previsao: PrevisaoNaTela }) {
  if (previsao.pronta) return null;
  const piorou = previsao.piorou;
  return (
    <p className={`np-previsao${piorou ? " np-previsao--piorou" : ""}`} data-testid="previsao-da-rodada">
      Previsto: <b>{previsao.texto}</b>, por volta de {horaNaLoja(previsao.previstoPara)}
      {piorou ? ` (prometido para ${horaNaLoja(previsao.prometidoPara!)}: avise o cliente)` : ""}
      {previsao.areas.length > 1 ? `. ${previsao.areas.map((a) => `${a.area === "cozinha" ? "Cozinha" : "Cafeteria"}: ${a.pronta ? "pronta" : a.texto}`).join(", ")}` : ""}.
    </p>
  );
}
