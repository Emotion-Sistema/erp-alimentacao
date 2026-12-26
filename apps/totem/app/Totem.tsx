"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { escolherFonte, type FonteDaTela } from "../fonte";
import { iniciarBatimento } from "../fonte/batimento";
import { EsperandoACobrancaDeAntes, FimDaCobrancaDeAntes } from "../fonte/retomada";
import { ErroDoServidor } from "../fonte/servidor";
import type {
  CardapioDoTotem,
  CobrancaPix,
  ContaNoTotem,
  Descanso as DadosDoDescanso,
  SituacaoDaConta,
  SituacaoDoPagamento,
  LugarNaLoja,
  MesaDoTotem,
  ModoDeComer,
  MotivoParaDesconectar,
  PedidoDoTotem,
  RevisaoDoPedido,
  SituacaoDoTotem,
} from "../fonte/tipos";
import {
  Contexto,
  PREMIOS_POR_PEDIDO,
  type Acessibilidade,
  type CartaoDoApp,
  type ConfirmacaoNaTela,
  type ContextoDoTotem,
  type Janela,
  type LinhaDoCarrinho,
  type Montagem,
  type Pago,
  type FimDeAntes,
  type PedidoFeito,
  type Tela,
} from "./contexto";
import { reais } from "./comum";
import { useEscala } from "./escala";
import { Icone } from "./icones";
import { TelaCardapio } from "./telas/Cardapio";
import { TelaDescanso } from "./telas/Descanso";
import { TelaInicio } from "./telas/Inicio";
import { TelaConfirmarMesa, TelaMesa } from "./telas/Mesa";
import { Janelas } from "./telas/Janelas";
import { TelaNome } from "./telas/Nome";
import { TelaPagamento, TelaPix, TelaVencido } from "./telas/Pagar";
import { TelaPedido } from "./telas/Pedido";
import { TelaCancelado, TelaDevolucao, TelaSemRede } from "./telas/Problemas";
import { TelaProduto } from "./telas/Produto";
import { TelaPronto } from "./telas/Pronto";

/** H8: aviso aos 75 s sem toque; o pedido é apagado 15 s depois (90 s). */
export const AVISO_DE_INATIVIDADE_MS = 75_000;
/**
 * Telas sem contagem de inatividade: descanso, confirmado, fora do ar e cancelado (como no protótipo) e a tela do Pix
 * (H36, responsável 25/12/2026: quem está pagando no app do banco não perde o pedido; a tela espera os 15 min do
 * próprio Pix, com "Cancelar pedido" sempre à mão).
 */
const SEM_INATIVIDADE = new Set<Tela>(["descanso", "pronto", "semrede", "cancelado", "pix"]);
/** O fim de quem pagou: a senha ou a devolução. Nada tira esta tela antes da hora, nem a internet cair. */
const FIM_DO_PAGAMENTO = new Set<Tela>(["pronto", "devolucao"]);
/** Fora do ar, menos para quem está vendo a senha ou a devolução. */
const semRede = (t: Tela): Tela => (FIM_DO_PAGAMENTO.has(t) ? t : "semrede");
/** Confirmado e cancelado voltam sozinhos ao descanso em 20 s. */
export const VOLTA_AO_DESCANSO_MS = 20_000;
/** De quanto em quanto tempo a tela pergunta à fonte se o Pix foi pago. */
const CONSULTA_DO_PAGAMENTO_MS = 2_000;
/** Conta do app (PR T3b): enquanto o QR aparece, pergunta a cada 2 s se o celular conectou; conectada, a cada 5 s (o celular
 * pode desconectar, o totem pode ser revogado). */
const CONSULTA_DO_QR_MS = 2_000;
const VIGIA_DA_CONTA_MS = 5_000;
/** PR T3b parte 2b: enquanto a tela mostra os 2 números, pergunta se o celular já confirmou. */
const VIGIA_DA_CONFIRMACAO_MS = 2_000;
/** A cobrança de antes que não deu para resolver: tenta de novo logo, com espaço crescente; depois, a cada 30 s. */
const RETOMAR_DE_NOVO_MS = [5_000, 10_000, 20_000, 30_000];
/** Pagando, com a cobrança de antes paga e sem confirmar: de quanto em quanto tempo passa pela porta de novo. */
const ESPERAR_A_DE_ANTES_MS = 5_000;
/** Fora do ar (loja fechada, servidor ou rede): de quanto em quanto tempo tenta voltar sozinho (DF4). */
const TENTAR_VOLTAR_MS = 15_000;
/** Descanso parado: de quanto em quanto tempo lê de novo o turno, o cardápio e se a loja está aberta (DF5). */
const ATUALIZAR_O_DESCANSO_MS = 120_000;
/** Revisão que falhou: "muitos toques" espera mais; sem resposta ou erro do servidor, 3 vezes seguidas e aí é fora do ar. */
const REVISAR_DE_NOVO_MS = { muitosToques: 10_000, semResposta: 3_000 } as const;
const FALHAS_DA_REVISAO = 3;
const QR_FECHADO: CartaoDoApp = { estado: "fechado" };
const ACESS_DESLIGADA: Acessibilidade = { letra: false, contraste: false, alcance: false };

const montagemInicial = (produto: Montagem["produto"]): Montagem => ({
  produto,
  escolhas: Object.fromEntries(produto.grupos.map((g) => [g.id, [...g.padrao]])),
  sem: [],
  observacao: "",
  quantidade: 1,
});

export function Totem() {
  const [fonte, setFonte] = useState<FonteDaTela | null>(null);
  const [tela, setTela] = useState<Tela>("descanso");
  const [situacao, setSituacao] = useState<SituacaoDoTotem | null>(null);
  const [descanso, setDescanso] = useState<DadosDoDescanso | null>(null);
  const [cardapio, setCardapio] = useState<CardapioDoTotem | null>(null);
  const [modo, setModo] = useState<ModoDeComer>("aqui");
  /** H90: as mesas da unidade e a escolhida. `mesaDepois`: para onde a grade de mesas segue depois da escolha. */
  const [mesas, setMesas] = useState<MesaDoTotem[]>([]);
  /** H97: a bancada entra na escolha como um lugar só. */
  const [bancada, setBancada] = useState(false);
  const [mesa, setMesa] = useState<LugarNaLoja | null>(null);
  const [mesaDepois, setMesaDepois] = useState<"cardapio" | "pagamento">("cardapio");
  const [carrinho, setCarrinho] = useState<LinhaDoCarrinho[]>([]);
  const [revisao, setRevisao] = useState<RevisaoDoPedido | null>(null);
  /** A revisão ainda não respondeu (vai de novo sozinha) ou foi recusada: o que dizer ao cliente. */
  const [avisoDaRevisao, setAvisoDaRevisao] = useState<string | null>(null);
  /** Muda quando o servidor recusa o Pagar, ou o Pagar velho é cancelado: o que a revisão mostrou (preço, saldo) já não vale. */
  const [recusas, setRecusas] = useState(0);
  /** O último total que apareceu numa tela, e se era com a conta do app: é o único que o Pagar pode cobrar. */
  const totalVistoRef = useRef<{ centavos: number; comConta: boolean } | null>(null);
  const [nome, setNome] = useState("");
  /** D7: "Mostrar meu primeiro nome na TV" (padrão: não). */
  const [nomeNaTv, setNomeNaTv] = useState(false);
  const [talheres, setTalheres] = useState(false);
  const [montagem, setMontagem] = useState<Montagem | null>(null);
  const [folha, setFolha] = useState<Montagem | null>(null);
  const [cobranca, setCobranca] = useState<CobrancaPix | null>(null);
  const [pago, setPago] = useState<Pago | null>(null);
  const [pedidoPago, setPedidoPago] = useState<RevisaoDoPedido | null>(null);
  /** Como foi feito o pedido desta cobrança: é o que a senha mostra, mesmo que o cliente mexa no resto da tela depois. */
  const [feito, setFeito] = useState<PedidoFeito | null>(null);
  /** O fim da cobrança de um pedido de antes, por cima do pedido que está sendo montado (que continua guardado). */
  const [fimDeAntes, setFimDeAntes] = useState<FimDeAntes | null>(null);
  const fimDeAntesRef = useRef<FimDeAntes | null>(null);
  const mostrarFimDeAntes = useCallback((f: FimDeAntes | null) => {
    fimDeAntesRef.current = f;
    setFimDeAntes(f);
  }, []);
  /** Pagar esperando a confirmação da cobrança de antes. */
  const [esperandoADeAntes, setEsperandoADeAntes] = useState(false);
  const [devolucao, setDevolucao] = useState<string | null>(null);
  const [acess, setAcess] = useState<Acessibilidade>(ACESS_DESLIGADA);
  const [janela, setJanela] = useState<Janela | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const escala = useEscala(1080, 1920);
  const [conta, setConta] = useState<ContaNoTotem | null>(null);
  const [cartaoDoApp, setCartaoDoApp] = useState<CartaoDoApp>(QR_FECHADO);
  /** H78: a conta que chegou pelo QR e espera o "Sou eu" (só o primeiro nome). Até lá, não vale. */
  const [porConfirmar, setPorConfirmar] = useState<string | null>(null);
  /** PR T3b parte 2b: os prêmios do Clube escolhidos e a confirmação no celular (os 2 números na tela). */
  const [premios, setPremios] = useState<number[]>([]);
  const [confirmacao, setConfirmacao] = useState<ConfirmacaoNaTela | null>(null);
  /** Muda quando a confirmação deixa de valer: os 2 números pedidos antes disso, se chegarem depois, não aparecem. */
  const pedidaRef = useRef(0);
  const esquecerConfirmacao = useCallback(() => {
    pedidaRef.current += 1;
    setConfirmacao(null);
  }, []);
  /** Sem a conta (ou com outra), nada de desconto nem troca (PR T3b parte 2b). */
  const esquecerBeneficios = useCallback(() => {
    setPremios([]);
    esquecerConfirmacao();
  }, [esquecerConfirmacao]);
  const chave = useRef(0);
  const telaRef = useRef<Tela>("descanso");
  telaRef.current = tela;
  /** A cobrança que ainda pode ser paga. Só sai daqui quando a fonte diz como ela acabou (DF1 e DF3 da faxina). */
  const cobrancaRef = useRef<CobrancaPix | null>(null);
  const guardarCobranca = useCallback((c: CobrancaPix | null) => {
    cobrancaRef.current = c;
    setCobranca(c);
  }, []);
  const [encerrando, setEncerrando] = useState(false);
  const encerrandoRef = useRef(false);
  /** Muda a cada pedido zerado: a resposta de um "Pagar" do pedido anterior não vale para o seguinte (DF10). */
  const vezRef = useRef(1);
  /** A vez que está gerando o Pix (0: nenhuma). */
  const pagandoRef = useRef(0);
  /** O cancelamento de uma cobrança que chegou tarde (o cliente já tinha saído do pagamento). */
  const descarteRef = useRef<Promise<void>>(Promise.resolve());
  const contaRef = useRef<ContaNoTotem | null>(null);
  contaRef.current = conta;
  const cartaoRef = useRef<CartaoDoApp>(QR_FECHADO);
  cartaoRef.current = cartaoDoApp;
  const porConfirmarRef = useRef<string | null>(null);
  porConfirmarRef.current = porConfirmar;
  /** Qual pergunta "Você é Ana?" está valendo: a resposta de uma anterior não serve para a de agora. */
  const perguntaRef = useRef(0);

  // A fonte só existe no navegador (a fictícia lê o endereço da página).
  useEffect(() => setFonte(escolherFonte(window.location.search)), []);
  // A batida do aparelho (PR T1b): só com a fonte de verdade; com a fictícia não liga.
  useEffect(() => (fonte ? iniciarBatimento(fonte) : undefined), [fonte]);

  /** Resolve a cobrança que ficou guardada no aparelho (veja o corpo, mais abaixo). */
  const retomarRef = useRef<(f: FonteDaTela) => Promise<void>>(async () => undefined);
  /** A senha ou a devolução está (ou esteve) na tela cheia: ao sair dela, o aparelho esquece a cobrança. */
  const fimNaTelaRef = useRef(false);
  const esquecerOFimVisto = useCallback(() => {
    if (fimNaTelaRef.current) fonte?.fimVisto?.();
    fimNaTelaRef.current = false;
  }, [fonte]);

  /** `soNoDescanso`: a leitura de tempos em tempos; quem começou um pedido neste meio-tempo não é tirado da tela. */
  const carregar = useCallback(async (f: FonteDaTela, { soNoDescanso = false } = {}) => {
    const foraDoAr = () => {
      if (!soNoDescanso || telaRef.current === "descanso") setTela(semRede);
    };
    void retomarRef.current(f);
    try {
      const s = await f.situacao();
      setSituacao(s);
      if (!s.noAr || navigator.onLine === false) return foraDoAr();
      const [d, c, m] = await Promise.all([f.descanso(s.turno), f.cardapio(s.turno), f.mesasDaUnidade()]);
      setDescanso(d);
      setCardapio(c);
      setMesas(m.mesas);
      setBancada(m.bancada);
    } catch {
      foraDoAr();
    }
  }, []);

  const zerarPedido = useCallback(() => {
    vezRef.current += 1;
    totalVistoRef.current = null;
    esquecerOFimVisto();
    setEsperandoADeAntes(false);
    setCarrinho([]);
    setRevisao(null);
    setNome("");
    setNomeNaTv(false);
    setTalheres(false);
    setModo("aqui");
    setMesa(null);
    setMesaDepois("cardapio");
    setMontagem(null);
    setFolha(null);
    guardarCobranca(null);
    setPago(null);
    setPedidoPago(null);
    setFeito(null);
    setDevolucao(null);
    setJanela(null);
    setErro("");
    esquecerBeneficios();
  }, [esquecerOFimVisto, guardarCobranca, esquecerBeneficios]);

  /**
   * H16: a conta sai do totem (e o QR aberto deixa de valer) ao tocar "Sair", por inatividade, ao cancelar e ao pagar. A
   * tela esquece na hora; a fonte avisa o servidor (sem rede, o servidor desconecta sozinho quando o totem para de perguntar).
   */
  const desconectar = useCallback(
    (motivo: MotivoParaDesconectar) => {
      const havia = contaRef.current !== null || porConfirmarRef.current !== null || cartaoRef.current.estado === "qr";
      contaRef.current = null;
      porConfirmarRef.current = null;
      cartaoRef.current = QR_FECHADO;
      setConta(null);
      setPorConfirmar(null);
      setCartaoDoApp(QR_FECHADO);
      esquecerBeneficios();
      if (havia && fonte) void fonte.desconectarConta(motivo).catch(() => undefined);
    },
    [fonte, esquecerBeneficios],
  );

  const voltarAoDescanso = useCallback((motivo: MotivoParaDesconectar = "cancelar") => {
    desconectar(motivo);
    zerarPedido();
    setAcess(ACESS_DESLIGADA);
    setTela("descanso");
    if (fonte) void carregar(fonte);
  }, [fonte, carregar, zerarPedido, desconectar]);

  /** A cobrança acabou, e a fonte disse como: paga (a senha), devolvida ou sem pagamento (só esquece). */
  const concluirCobranca = useCallback(
    (s: Exclude<SituacaoDoPagamento, { estado: "aguardando" }>) => {
      guardarCobranca(null);
      setErro("");
      if (s.estado === "vencido") return;
      // O servidor ficou muito tempo fora com o Pix aberto: quem está aqui pode ser outro. Só o aviso, sem a senha.
      if (s.antiga) {
        voltarAoDescanso("reinicio");
        // (O aviso não usa o modo.)
        return mostrarFimDeAntes({ modo: "aqui", fim: s, antiga: true });
      }
      setJanela(null);
      setFolha(null);
      fimNaTelaRef.current = true;
      if (s.estado === "pago") {
        setPago(s);
        desconectar("pagar");
        setTela("pronto");
      } else {
        setDevolucao(s.numero);
        setTela("devolucao");
      }
    },
    [guardarCobranca, desconectar, voltarAoDescanso, mostrarFimDeAntes],
  );

  /**
   * Antes de cancelar, recomeçar, trocar a forma ou gerar outro Pix: cancela a cobrança e pergunta como ela ficou. Verdadeiro
   * só quando não há cobrança ou a fonte confirmou que ela acabou SEM pagamento. Já paga: a tela da senha. Paga mas ainda sem
   * confirmar, ou sem resposta: fica no Pix, com o aviso (nunca "nada foi cobrado" sem saber; nunca duas cobranças).
   */
  const encerrarCobranca = useCallback(async (): Promise<boolean> => {
    const c = cobrancaRef.current;
    if (!c || !fonte) return true;
    if (encerrandoRef.current) return false;
    encerrandoRef.current = true;
    setEncerrando(true);
    setErro("");
    let aviso = "Não deu para cancelar agora. Tente de novo. Se você já pagou, espere a senha aqui.";
    try {
      await fonte.cancelar(c.id).catch((e) => {
        // O servidor recusou cancelar: o Pix já foi pago e falta só a confirmação chegar.
        if (e instanceof ErroDoServidor && e.status === 409) aviso = e.message;
      });
      const s = await fonte.situacaoDoPagamento(c.id).catch(() => null);
      // A consulta de 2 em 2 segundos já tratou (pagou neste meio-tempo).
      if (cobrancaRef.current !== c) return false;
      if (s && s.estado !== "aguardando") {
        concluirCobranca(s);
        return s.estado === "vencido";
      }
      setErro(aviso);
      setJanela(null);
      setFolha(null);
      if (telaRef.current !== "semrede") setTela("pix");
      return false;
    } finally {
      encerrandoRef.current = false;
      setEncerrando(false);
    }
  }, [fonte, concluirCobranca]);

  /**
   * O totem reiniciou com uma cobrança sem fim conhecido. Ninguém montando pedido: volta para o Pix, a senha ou a devolução
   * dela, na tela cheia. Já há um pedido começado: o fim aparece por cima, por pouco tempo, e o pedido continua embaixo; a que
   * ainda está aberta fica para a porta do Pagar (porta-do-pagar.ts), que não gera outra sem resolver esta.
   */
  retomarRef.current = async (f) => {
    const ocupado = () => cobrancaRef.current !== null || fimNaTelaRef.current || fimDeAntesRef.current !== null || pagandoRef.current !== 0;
    // Uma conta do app entrando ou ligada já é alguém usando o totem: o fim de antes não pode derrubar a conta dele.
    const comConta = () => contaRef.current !== null || porConfirmarRef.current !== null || cartaoRef.current.estado === "qr";
    const semPedido = () => pedidoRef.current.itens.length === 0 && !comConta() && ["descanso", "inicio", "semrede"].includes(telaRef.current);
    if (!f.retomar || !f.pendente?.()) return;
    // Quem chamou pode ter acabado de zerar o pedido: espera a tela ficar como vai ficar.
    await new Promise((ok) => window.setTimeout(ok, 0));
    if (ocupado()) return;
    const r = await f.retomar({ soNaTela: !semPedido() }).catch(() => null);
    if (!r || ocupado()) return;
    if (!semPedido()) return "fim" in r ? mostrarFimDeAntes(r) : undefined;
    setModo(r.modo);
    setFeito({ modo: r.modo, nome: "", talheres: false });
    if ("fim" in r) return concluirCobranca(r.fim);
    setJanela(null);
    guardarCobranca(r.cobranca);
    setTela("pix");
  };
  useEffect(() => {
    if (fonte) void carregar(fonte);
  }, [fonte, carregar]);

  // Enquanto houver cobrança guardada por resolver, tenta de novo, em qualquer tela antes do Pagar: em 5, 10, 20 e a cada 30 s.
  useEffect(() => {
    if (!fonte?.retomar) return;
    let vezes = 0;
    let t: number;
    const marcar = () => {
      const espera = RETOMAR_DE_NOVO_MS[Math.min(vezes, RETOMAR_DE_NOVO_MS.length - 1)]!;
      t = window.setTimeout(async () => {
        // Com uma cobrança na tela, quem pergunta é a consulta do pagamento: a conta recomeça.
        const porResolver = fonte.pendente?.() && !cobrancaRef.current;
        vezes = porResolver ? vezes + 1 : 0;
        if (porResolver) await retomarRef.current(fonte);
        if (!parado) marcar();
      }, espera);
    };
    let parado = false;
    marcar();
    return () => {
      parado = true;
      window.clearTimeout(t);
    };
  }, [fonte]);

  // O fim da cobrança de antes sai sozinho no mesmo tempo da senha.
  const fecharFimDeAntes = useCallback(() => {
    if (!fimDeAntesRef.current) return;
    fonte?.fimVisto?.();
    mostrarFimDeAntes(null);
  }, [fonte, mostrarFimDeAntes]);
  useEffect(() => {
    if (!fimDeAntes) return;
    // Saiu sozinho no descanso (ou fora do ar, ou com a loja fechada): pode ser que ninguém tenha lido. O aparelho não esquece, e o próximo Pagar avisa de novo.
    const semNinguem = () => fimDeAntes.antiga === true && ["descanso", "semrede"].includes(telaRef.current);
    const t = window.setTimeout(() => (semNinguem() ? mostrarFimDeAntes(null) : fecharFimDeAntes()), VOLTA_AO_DESCANSO_MS);
    return () => window.clearTimeout(t);
  }, [fimDeAntes, fecharFimDeAntes, mostrarFimDeAntes]);

  // Pagando, com a cobrança de antes por confirmar: tenta de novo sozinho, enquanto o cliente fica na tela de pagar.
  const pagarRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    if (!esperandoADeAntes) return;
    if (tela !== "pagamento" && tela !== "vencido") return setEsperandoADeAntes(false);
    const t = window.setInterval(() => void pagarRef.current(), ESPERAR_A_DE_ANTES_MS);
    return () => window.clearInterval(t);
  }, [esperandoADeAntes, tela]);

  // Parado no descanso, o turno e o cardápio não envelhecem (DF5).
  useEffect(() => {
    if (!fonte || tela !== "descanso") return;
    const t = window.setInterval(() => void carregar(fonte, { soNoDescanso: true }), ATUALIZAR_O_DESCANSO_MS);
    return () => window.clearInterval(t);
  }, [fonte, tela, carregar]);

  // Fora do ar: tenta de novo sozinho, sem ninguém reiniciar o totem (DF4). Com um Pix aberto, quem traz de volta é a consulta
  // do pagamento.
  useEffect(() => {
    if (!fonte || tela !== "semrede") return;
    const t = window.setInterval(async () => {
      if (cobrancaRef.current || navigator.onLine === false) return;
      const s = await fonte.situacao().catch(() => null);
      if (s?.noAr && telaRef.current === "semrede" && !cobrancaRef.current) voltarAoDescanso();
    }, TENTAR_VOLTAR_MS);
    return () => window.clearInterval(t);
  }, [fonte, tela, voltarAoDescanso]);

  // O totem abriu (ou reabriu): nenhuma conta fica ligada de antes (H16).
  useEffect(() => {
    if (fonte) void fonte.desconectarConta("reinicio").catch(() => undefined);
  }, [fonte]);

  // H6: sem internet não vende. Volta sozinho quando a rede voltar. Com um Pix aberto (DF2), não zera: a consulta do pagamento,
  // logo abaixo, volta para a tela certa (a senha, o Pix ou o vencido).
  useEffect(() => {
    // A senha ou a devolução na tela: fica, e a volta ao descanso segue a conta dela (sem rede, daí vai ao fora do ar).
    const caiu = () => setTela(semRede);
    const voltou = () => {
      if (!cobrancaRef.current && !FIM_DO_PAGAMENTO.has(telaRef.current)) voltarAoDescanso();
    };
    window.addEventListener("offline", caiu);
    window.addEventListener("online", voltou);
    return () => {
      window.removeEventListener("offline", caiu);
      window.removeEventListener("online", voltou);
    };
  }, [voltarAoDescanso]);

  // Revisão do pedido pela fonte (o servidor confere preço, horário e o que está à venda).
  const pedido = useMemo<PedidoDoTotem>(
    () => ({
      modo,
      nome: nome.trim(),
      nomeNaTv: nomeNaTv && nome.trim() !== "",
      talheres: modo === "levar" && talheres,
      itens: carrinho.map(({ chave: _c, ...it }) => it),
      // H90: a mesa só vai no Comer aqui.
      mesa: modo === "aqui" ? mesa : null,
      // PR T3b parte 2b: os prêmios e, só depois de confirmada no celular, a confirmação.
      premios,
      autorizacaoId: confirmacao?.estado === "autorizada" ? confirmacao.autorizacaoId : null,
    }),
    [modo, nome, nomeNaTv, talheres, carrinho, mesa, premios, confirmacao],
  );
  // O pedido mudou (itens, modo, prêmios) depois de pedir a confirmação: ela não vale mais (o valor é outro); pede de novo.
  const pedidoDaConfirmacao = JSON.stringify([modo, carrinho.map(({ chave: _c, ...it }) => it), premios]);
  const pedidoDaConfirmacaoRef = useRef(pedidoDaConfirmacao);
  useEffect(() => {
    if (pedidoDaConfirmacaoRef.current !== pedidoDaConfirmacao) esquecerConfirmacao();
    pedidoDaConfirmacaoRef.current = pedidoDaConfirmacao;
  }, [pedidoDaConfirmacao, esquecerConfirmacao]);
  // Esperando o celular: pergunta a cada 2 s. Autorizada: o pedido revisa de novo com ela (o total cai). Vencida ou encerrada
  // (3 números errados, a conta saiu): a tela avisa e oferece pedir de novo.
  const esperandoCelular = confirmacao?.estado === "aguardando" ? confirmacao.autorizacaoId : null;
  useEffect(() => {
    if (!fonte || !esperandoCelular) return;
    const id = window.setInterval(() => {
      fonte
        .situacaoDaConfirmacao(esperandoCelular)
        .then((estado) => {
          if (estado === "aguardando") return;
          setConfirmacao((c) => (c && c.autorizacaoId === esperandoCelular ? (estado === "autorizada" ? { ...c, estado } : null) : c));
          if (estado === "autorizada") setToast("Confirmado no seu celular");
          else setToast("A confirmação não vale mais. Toque em Confirmar no celular de novo.");
        })
        .catch(() => undefined);
    }, VIGIA_DA_CONFIRMACAO_MS);
    return () => window.clearInterval(id);
  }, [fonte, esperandoCelular]);
  // A conta que entra ou sai muda os pontos do pedido (PR T3b parte 2a): revisa de novo.
  const temConta = conta !== null;
  const pedidoRef = useRef(pedido);
  pedidoRef.current = pedido;
  useEffect(() => {
    setAvisoDaRevisao(null);
    if (!fonte || !pedido.itens.length) return setRevisao(null);
    let valendo = true;
    let falhas = 0;
    let espera: number | undefined;
    const revisar = async () => {
      try {
        const r = await fonte.revisar(pedido);
        if (!valendo) return;
        setRevisao(r);
        setAvisoDaRevisao(null);
      } catch (e) {
        if (!valendo) return;
        const status = e instanceof ErroDoServidor ? e.status : 0;
        const muitosToques = status === 429;
        // Sem revisão não há total: nada segue para o pagamento.
        setRevisao(null);
        if (status === 401 || status === 403) return setTela(semRede);
        // O servidor recusou este pedido: tentar de novo dá na mesma; a frase dele diz o motivo.
        if (status >= 400 && status < 500 && !muitosToques) return setAvisoDaRevisao((e as Error).message);
        if (!muitosToques && ++falhas >= FALHAS_DA_REVISAO) return setTela(semRede);
        setAvisoDaRevisao(muitosToques ? "Muitos toques seguidos. Espere um pouco: seu pedido está guardado." : "Estamos conferindo seu pedido. Um instante.");
        espera = window.setTimeout(revisar, muitosToques ? REVISAR_DE_NOVO_MS.muitosToques : REVISAR_DE_NOVO_MS.semResposta);
      }
    };
    void revisar();
    return () => {
      valendo = false;
      window.clearTimeout(espera);
    };
  }, [fonte, pedido, temConta, recusas]);

  // H8: inatividade. Qualquer toque recomeça a conta.
  useEffect(() => {
    if (!fonte || SEM_INATIVIDADE.has(tela) || janela === "inativo") return;
    let t = window.setTimeout(() => setJanela("inativo"), AVISO_DE_INATIVIDADE_MS);
    const tocar = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setJanela("inativo"), AVISO_DE_INATIVIDADE_MS);
    };
    window.addEventListener("pointerdown", tocar);
    window.addEventListener("keydown", tocar);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointerdown", tocar);
      window.removeEventListener("keydown", tocar);
    };
  }, [fonte, tela, janela]);

  // Confirmado e cancelado: voltam ao descanso em 20 s.
  useEffect(() => {
    if (tela !== "pronto" && tela !== "cancelado") return;
    const t = window.setTimeout(() => voltarAoDescanso(), VOLTA_AO_DESCANSO_MS);
    return () => window.clearTimeout(t);
  }, [tela, voltarAoDescanso]);

  // Pix: só a fonte (o provedor, na real) diz que foi pago. Nunca a tela. Pergunta enquanto houver cobrança aberta, mesmo que
  // o cliente tenha saído da tela do Pix (ex.: tocou em "Tenho o app"): quem pagou sempre vê a senha.
  useEffect(() => {
    if (!cobranca || !fonte) return;
    let parar = false;
    const consultar = async () => {
      // Sem internet, a tela não volta (nem com a resposta de uma pergunta feita antes de cair).
      const semInternet = () => telaRef.current === "semrede" && navigator.onLine === false;
      if (semInternet()) return;
      try {
        const s = await fonte.situacaoDoPagamento(cobranca.id);
        if (parar || semInternet()) return;
        const estavaSemRede = telaRef.current === "semrede";
        if (s.estado === "aguardando") {
          if (estavaSemRede) setTela("pix");
          return;
        }
        // Cancelando: quem trata o fim sem pagamento é o próprio cancelar.
        if (s.estado === "vencido" && encerrandoRef.current) return;
        concluirCobranca(s);
        // Sem carrinho (o totem reiniciou no meio), não há pedido para gerar outro Pix: diz que nada foi cobrado e recomeça.
        if (s.estado === "vencido" && (estavaSemRede || telaRef.current === "pix")) setTela(pedidoRef.current.itens.length ? "vencido" : "cancelado");
      } catch (e) {
        // O servidor não reconhece mais este totem (revogado): não adianta esperar por esta cobrança.
        if (!parar && e instanceof ErroDoServidor && [401, 403, 404].includes(e.status)) return voltarAoDescanso("reinicio");
        // Sem resposta agora: tenta de novo na próxima volta.
      }
    };
    const t = window.setInterval(consultar, CONSULTA_DO_PAGAMENTO_MS);
    return () => {
      parar = true;
      window.clearInterval(t);
    };
  }, [cobranca, fonte, concluirCobranca, voltarAoDescanso]);

  // O QR da conta na tela: o celular conectou? Conectou: volta para "Onde você vai comer?" (H11), nunca pula a escolha.
  useEffect(() => {
    if (!fonte || cartaoDoApp.estado !== "qr") return;
    const id = cartaoDoApp.qr.codigoId;
    let parar = false;
    const t = window.setInterval(async () => {
      try {
        const s = await fonte.situacaoDaConta(id);
        if (parar) return;
        if (s.estado === "confirmar" || s.estado === "conectado") {
          parar = true;
          assumirConta(s);
        } else if (s.estado === "livre") {
          parar = true;
          setCartaoDoApp({ estado: "vencido" });
        }
      } catch {
        // Sem resposta agora: tenta de novo na próxima volta.
      }
    }, CONSULTA_DO_QR_MS);
    return () => {
      parar = true;
      window.clearInterval(t);
    };
  }, [fonte, cartaoDoApp]);

  // Conta conectada (ou esperando o "Sou eu"): continua? (o celular pode ter desconectado; o totem pode ter sido revogado; sem
  // o "Sou eu" em 2 minutos, ela acaba sozinha)
  const conectada = conta !== null || porConfirmar !== null;
  useEffect(() => {
    if (!fonte || !conectada) return;
    let parar = false;
    const t = window.setInterval(async () => {
      try {
        const s = await fonte.situacaoDaConta(null);
        if (parar) return;
        if (s.estado === "conectado") {
          if (porConfirmarRef.current === null)
            setConta((c) => (c && c.primeiroNome === s.conta.primeiroNome && c.pontos === s.conta.pontos ? c : s.conta));
        } else if (s.estado !== "confirmar") {
          const eraConta = contaRef.current !== null;
          contaRef.current = null;
          porConfirmarRef.current = null;
          setConta(null);
          setPorConfirmar(null);
          // O que era da conta que saiu não fica no pedido: sem conta, o prêmio nem aparece para tirar, e seria da próxima.
          esquecerBeneficios();
          if (eraConta) setToast("Sua conta saiu deste totem. O pedido continua aqui.");
        }
      } catch {
        // Sem resposta agora: tenta de novo na próxima volta.
      }
    }, VIGIA_DA_CONTA_MS);
    return () => {
      parar = true;
      window.clearInterval(t);
    };
  }, [fonte, conectada, esquecerBeneficios]);

  // Quem espera a cobrança de antes já tocou em Pagar: vale o total daquele toque.
  const comConta = conta !== null;
  useEffect(() => {
    if (revisao && !esperandoADeAntes && (tela === "pedido" || tela === "pagamento")) totalVistoRef.current = { centavos: revisao.totalCentavos, comConta };
  }, [revisao, tela, esperandoADeAntes, comConta]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2_200);
    return () => window.clearTimeout(t);
  }, [toast]);

  /**
   * A conta chegou (pelo QR ou já estava ligada, B4 da revisão do PR 442). H78: se ainda não confirmou, o totem pergunta
   * "Você é Ana?" e nada mais muda; confirmada, aparece no topo. Sempre em "Onde você vai comer?" (H11): nunca pula a escolha.
   */
  function assumirConta(s: Extract<SituacaoDaConta, { estado: "confirmar" | "conectado" }>) {
    setCartaoDoApp(QR_FECHADO);
    setJanela(null);
    setFolha(null);
    setTela("inicio");
    if (s.estado === "confirmar") {
      perguntaRef.current += 1;
      porConfirmarRef.current = s.primeiroNome;
      setPorConfirmar(s.primeiroNome);
      return;
    }
    porConfirmarRef.current = null;
    setPorConfirmar(null);
    contaRef.current = s.conta;
    setConta(s.conta);
    setToast(`Olá${s.conta.primeiroNome ? `, ${s.conta.primeiroNome}` : ""}! Agora escolha onde vai comer`);
  }

  const ir = useCallback(
    (t: Tela) => {
      setJanela(null);
      setFolha(null);
      // "Fazer outro pedido", na devolução: já foi vista.
      if (FIM_DO_PAGAMENTO.has(telaRef.current)) esquecerOFimVisto();
      if (t === "descanso") return void encerrarCobranca().then((livre) => livre && voltarAoDescanso());
      setTela(t);
    },
    [voltarAoDescanso, encerrarCobranca, esquecerOFimVisto],
  );

  if (!fonte)
    return (
      <div className="palco">
        <div className="totem" style={{ ["--escala" as string]: escala }} />
      </div>
    );

  /** H90/H97: a unidade tem onde escolher (mesas ou bancada) e o lugar escolhido ainda existe. */
  const temLugares = mesas.length > 0 || bancada;
  const lugarExiste = (l: LugarNaLoja | null) => (l === "bancada" ? bancada : l !== null && mesas.some((m) => m.numero === l));

  const ctx: ContextoDoTotem = {
    fonte,
    tela,
    ir,
    situacao,
    descanso,
    cardapio,
    modo,
    escolherModo: (m) => {
      setModo(m);
      // H90: Comer aqui pergunta a mesa (se a unidade tem mesas cadastradas); Levar não pergunta.
      if (m === "aqui" && temLugares) {
        setMesaDepois("cardapio");
        setTela("mesa");
        return;
      }
      setTela("cardapio");
    },
    trocarModo: () => {
      // O pedido desta cobrança já foi gravado como "comer aqui" ou "levar": para mudar, primeiro sai do Pix (que a cancela).
      if (cobrancaRef.current) return;
      const novo = modo === "aqui" ? "levar" : "aqui";
      setModo(novo);
      setToast(novo === "aqui" ? "Agora é para comer aqui" : "Agora é para levar");
    },
    mesas,
    bancada,
    mesa,
    escolherMesa: (lugar) => {
      if (!lugarExiste(lugar)) return;
      setMesa(lugar);
      setErro("");
      setTela(mesaDepois);
      setMesaDepois("cardapio");
    },
    trocarMesa: () => {
      setMesaDepois("pagamento");
      setTela("mesa");
    },
    voltarDaMesa: () => {
      const veioDaConfirmacao = mesaDepois === "pagamento";
      setMesaDepois("cardapio");
      setTela(veioDaConfirmacao ? (mesa !== null ? "confirmarMesa" : "nome") : "inicio");
    },
    seguirParaPagar: () => {
      if (modo !== "aqui" || !temLugares) return setTela("pagamento");
      // Sem lugar (trocou para Comer aqui depois do início): escolhe agora; com lugar, confirma.
      if (!lugarExiste(mesa)) {
        setMesaDepois("pagamento");
        return setTela("mesa");
      }
      setTela("confirmarMesa");
    },
    voltarDoPagamento: () => setTela(modo === "aqui" && temLugares && mesa !== null ? "confirmarMesa" : "nome"),
    carrinho,
    mudarQuantidade: (c, delta) =>
      setCarrinho((lista) => lista.flatMap((l) => (l.chave !== c ? [l] : l.quantidade + delta > 0 ? [{ ...l, quantidade: Math.min(20, l.quantidade + delta) }] : []))),
    revisao,
    avisoDaRevisao,
    nome,
    setNome,
    nomeNaTv,
    setNomeNaTv,
    talheres,
    setTalheres,
    montagem,
    setMontagem,
    abrirProduto: (id) => {
      const p = cardapio?.produtos.find((x) => x.id === id);
      if (!p || p.situacao !== "a_venda") return;
      setMontagem(montagemInicial(p));
      setTela("produto");
    },
    adicionarMontagem: (m, comoSugestao) => {
      chave.current += 1;
      const linha: LinhaDoCarrinho = {
        chave: chave.current,
        produtoId: m.produto.id,
        quantidade: m.quantidade,
        opcoes: Object.values(m.escolhas).flat(),
        sem: m.sem,
        observacao: m.observacao.trim(),
      };
      setCarrinho((lista) => [...lista, linha]);
      if (comoSugestao) {
        setFolha(null);
        setToast(tela === "produto" ? `${m.produto.nome} foi para o pedido. Continue escolhendo.` : `${m.quantidade}× ${m.produto.nome} no pedido`);
        return;
      }
      setToast(`${m.quantidade}× ${m.produto.nome} no pedido`);
      setTela("cardapio");
    },
    folha,
    abrirFolha: (id) => {
      const p = cardapio?.produtos.find((x) => x.id === id);
      if (p && p.situacao === "a_venda") setFolha(montagemInicial(p));
    },
    fecharFolha: () => setFolha(null),
    cobranca,
    encerrando,
    pagarComPix: async () => {
      const vez = vezRef.current;
      if (!revisao?.podePagar || pagandoRef.current === vez) return;
      // Nunca cobrar um valor diferente do último total que a pessoa viu ("O tempo do Pix acabou" não mostra total, e quem espera
      // a cobrança de antes não toca de novo): se mudou, volta ao pedido com o valor novo e o motivo, e ela decide.
      const visto = totalVistoRef.current;
      if (visto && visto.centavos !== revisao.totalCentavos) {
        setEsperandoADeAntes(false);
        // A confirmação já usada (num Pix que não foi pago) sai junto.
        if (pedido.autorizacaoId && !revisao.beneficios?.autorizada) esquecerConfirmacao();
        setErro(`${visto.comConta && !contaRef.current ? "Sua conta do app saiu deste totem, e o" : "O"} total mudou para ${reais(revisao.totalCentavos)}. Confira o pedido antes de pagar. Nada foi cobrado.`);
        return setTela("pedido");
      }
      pagandoRef.current = vez;
      // Esperando a cobrança de antes, a frase fica na tela entre uma tentativa e outra.
      if (!esperandoADeAntes) setErro("");
      try {
        // Uma cobrança por vez: a que ficou aberta (o cliente saiu da tela do Pix) acaba antes, ou a tela mostra que foi paga.
        if (!(await encerrarCobranca())) return;
        await descarteRef.current;
        const comConta = contaRef.current !== null;
        const c = await fonte.pagarComPix(pedido, revisao.totalCentavos, comConta);
        // O Pix demorou e o cliente recomeçou, voltou ou mudou o pedido (DF10): não aparece, e a cobrança é cancelada (ninguém
        // viu o QR). A rede caiu nesse meio-tempo: a cobrança fica guardada e a tela volta com ela.
        if (vezRef.current !== vez || pedidoRef.current !== pedido || !["pagamento", "vencido", "semrede"].includes(telaRef.current)) {
          // Cancelada, o ponto da troca volta: revisa de novo, para a tela mostrar o saldo certo.
          descarteRef.current = fonte.cancelar(c.id).then(() => undefined, () => undefined).finally(() => setRecusas((n) => n + 1));
          return;
        }
        setEsperandoADeAntes(false);
        guardarCobranca(c);
        fonte.mostrada?.(c, pedido.modo);
        setPedidoPago(revisao);
        setFeito({ modo: pedido.modo, nome: pedido.nome, talheres: pedido.talheres });
        if (telaRef.current !== "semrede") setTela("pix");
      } catch (e) {
        if (vezRef.current !== vez) return;
        if (e instanceof FimDaCobrancaDeAntes) {
          setEsperandoADeAntes(false);
          setErro("");
          return mostrarFimDeAntes(e);
        }
        const naTelaDePagar = () => ["pagamento", "vencido"].includes(telaRef.current);
        // O pedido mudou enquanto o Pagar ia: esta resposta é do pedido velho. Não mexe na confirmação nem na tela do novo; só
        // revisa de novo (o ponto que o Pagar velho segurava pode ter voltado).
        const doPedidoVelho = () => {
          if (pedidoRef.current === pedido) return false;
          setEsperandoADeAntes(false);
          setRecusas((n) => n + 1);
          if (naTelaDePagar()) setErro((e as Error).message);
          return true;
        };
        if (doPedidoVelho()) return;
        // Recusado: o servidor viu outra coisa (o preço mudou, um item acabou). Sem revisar de novo, a recusa se repetiria.
        if (e instanceof ErroDoServidor && e.status === 409) {
          // A confirmação do celular ainda serve? (Não: o pedido mudou, venceu, já foi usada num Pix que não saiu ou não foi pago.
          // Sim: o estoque estava ocupado, por exemplo, e nada foi gasto.) Sem servir, a tela esquece, e a pessoa confirma de novo
          // em vez de pagar o preço cheio sem perceber.
          const id = pedido.autorizacaoId;
          const perdeu = !!id && (/Confirmar no celular/.test(e.message) || (await fonte.situacaoDaConfirmacao(id).catch(() => null)) !== "autorizada");
          if (vezRef.current !== vez || doPedidoVelho()) return;
          setRecusas((n) => n + 1);
          if (perdeu) esquecerConfirmacao();
          // "Confira o pedido" (e o botão de confirmar) é em "Seu pedido", com o total certo: a pessoa vê antes de pagar de novo.
          if ((perdeu || /Confira o pedido/.test(e.message)) && naTelaDePagar()) setTela("pedido");
        }
        setEsperandoADeAntes(e instanceof EsperandoACobrancaDeAntes);
        setErro(e instanceof Error ? e.message : "Não deu para gerar o Pix agora. Tente de novo ou pague no caixa.");
      } finally {
        if (pagandoRef.current === vez) pagandoRef.current = 0;
      }
    },
    trocarFormaDePagar: async () => {
      if (await encerrarCobranca()) setTela(pedido.itens.length ? "pagamento" : "cancelado");
    },
    // "Cancelar pedido" (Pix) e "Recomeçar" (topo): a mesma coisa.
    cancelarPedido: async () => {
      if (!(await encerrarCobranca())) return;
      desconectar("cancelar");
      zerarPedido();
      setTela("cancelado");
    },
    pago,
    pedidoPago,
    feito,
    fimDeAntes,
    fecharFimDeAntes,
    devolucao,
    acess,
    alternarAcess: (k) => setAcess((a) => ({ ...a, [k]: !a[k] })),
    janela,
    abrirJanela: setJanela,
    fecharJanela: () => setJanela(null),
    chamarAtendente: () => {
      fonte
        .chamarAtendente(tela)
        .then(() => setJanela("chamar"))
        .catch(() => setToast("Não conseguimos avisar a equipe. Peça ajuda no caixa."));
    },
    avisar: setToast,
    erro,
    conta,
    cartaoDoApp,
    pedirQrDaConta: () => {
      if (contaRef.current || porConfirmarRef.current) return;
      setJanela(null);
      setFolha(null);
      setTela("inicio");
      fonte
        .qrDaConta()
        .then((qr) => setCartaoDoApp({ estado: "qr", qr }))
        .catch(async (e) => {
          // B4: o servidor diz que já há conta ligada (o celular conectou enquanto a tela não via): assume, com o "Sou eu".
          const s = await fonte.situacaoDaConta(null).catch(() => null);
          if (s && (s.estado === "confirmar" || s.estado === "conectado")) return assumirConta(s);
          setCartaoDoApp({ estado: "erro", mensagem: e instanceof Error ? e.message : "Não deu para mostrar o código agora. Peça sem a conta ou tente de novo." });
        });
    },
    porConfirmar,
    souEu: () => {
      const vez = vezRef.current;
      const pergunta = perguntaRef.current;
      // O pedido foi zerado (ou a conta saiu, ou já é outra) antes da resposta: ela não vale para quem estiver na tela agora.
      const passou = () => vezRef.current !== vez || perguntaRef.current !== pergunta || porConfirmarRef.current === null;
      fonte
        .confirmarConta()
        .then((s) => {
          if (passou()) return;
          if (s.estado === "conectado") assumirConta(s);
          else {
            desconectar("nao_sou_eu");
            setToast("A conexão não vale mais. Toque em Tenho o app de novo.");
          }
        })
        .catch(() => {
          if (!passou()) setToast("Não conseguimos confirmar agora. Tente de novo.");
        });
    },
    naoSouEu: () => {
      desconectar("nao_sou_eu");
      setToast("Pronto: essa conta saiu. Se você tem o app, aponte a câmera para o código novo.");
      // Um QR novo na hora (o anterior já foi usado pela outra pessoa).
      fonte
        .qrDaConta()
        .then((qr) => setCartaoDoApp({ estado: "qr", qr }))
        .catch(() => undefined);
    },
    fecharQrDaConta: () => desconectar("cancelar"),
    premios,
    alternarPremio: (premioId) =>
      setPremios((p) => (p.includes(premioId) ? p.filter((x) => x !== premioId) : p.length >= PREMIOS_POR_PEDIDO ? p : [...p, premioId])),
    confirmacao,
    pedirConfirmacao: () => {
      setErro("");
      const pedida = (pedidaRef.current += 1);
      const vale = () => pedidaRef.current === pedida;
      fonte
        .pedirConfirmacao({ ...pedido, autorizacaoId: null })
        .then((c) => vale() && setConfirmacao({ ...c, estado: "aguardando" }))
        .catch((e) => vale() && setErro(e instanceof Error ? e.message : "Não deu para pedir a confirmação agora. Tente de novo."));
    },
    cancelarConfirmacao: esquecerConfirmacao,
    sairDaConta: () => {
      desconectar("sair");
      setJanela(null);
      setToast("Você saiu da sua conta");
    },
  };

  pagarRef.current = ctx.pagarComPix;

  const classes = ["totem", acess.letra && "letra-maior", acess.contraste && "contraste", acess.alcance && "alcance"].filter(Boolean).join(" ");

  return (
    <Contexto.Provider value={ctx}>
      <div className="palco">
        <div className={classes} style={{ ["--escala" as string]: escala }} data-tela={tela}>
          {tela === "descanso" && <TelaDescanso />}
          {tela === "inicio" && <TelaInicio />}
          {tela === "cardapio" && <TelaCardapio />}
          {tela === "produto" && <TelaProduto />}
          {tela === "observacao" && <TelaNome observacao />}
          {tela === "pedido" && <TelaPedido />}
          {tela === "mesa" && <TelaMesa />}
          {tela === "confirmarMesa" && <TelaConfirmarMesa />}
          {tela === "nome" && <TelaNome />}
          {tela === "pagamento" && <TelaPagamento />}
          {tela === "pix" && <TelaPix />}
          {tela === "vencido" && <TelaVencido />}
          {tela === "pronto" && <TelaPronto />}
          {tela === "devolucao" && <TelaDevolucao />}
          {tela === "cancelado" && <TelaCancelado />}
          {tela === "semrede" && <TelaSemRede />}
          <Janelas
            aoAcabarOTempo={async () => {
              if (await encerrarCobranca()) voltarAoDescanso("inatividade");
            }}
          />
          {toast && (
            <div className="toast" role="status">
              <Icone nome="check" traco={3} />
              {toast}
            </div>
          )}
          {fonte.ficticia && tela !== "descanso" && <span className="marca-exemplo">Dados de exemplo</span>}
        </div>
      </div>
    </Contexto.Provider>
  );
}
