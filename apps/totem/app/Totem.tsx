"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { escolherFonte } from "../fonte";
import { iniciarBatimento } from "../fonte/batimento";
import type {
  CardapioDoTotem,
  CobrancaPix,
  ContaNoTotem,
  Descanso as DadosDoDescanso,
  SituacaoDaConta,
  FonteDoTotem,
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
  type Tela,
} from "./contexto";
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
  const [fonte, setFonte] = useState<FonteDoTotem | null>(null);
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
  const [nome, setNome] = useState("");
  const [talheres, setTalheres] = useState(false);
  const [montagem, setMontagem] = useState<Montagem | null>(null);
  const [folha, setFolha] = useState<Montagem | null>(null);
  const [cobranca, setCobranca] = useState<CobrancaPix | null>(null);
  const [pago, setPago] = useState<Pago | null>(null);
  const [pedidoPago, setPedidoPago] = useState<RevisaoDoPedido | null>(null);
  const [devolucao, setDevolucao] = useState<string | null>(null);
  const [acess, setAcess] = useState<Acessibilidade>(ACESS_DESLIGADA);
  const [janela, setJanela] = useState<Janela | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [escala, setEscala] = useState(1);
  const [conta, setConta] = useState<ContaNoTotem | null>(null);
  const [cartaoDoApp, setCartaoDoApp] = useState<CartaoDoApp>(QR_FECHADO);
  /** H78: a conta que chegou pelo QR e espera o "Sou eu" (só o primeiro nome). Até lá, não vale. */
  const [porConfirmar, setPorConfirmar] = useState<string | null>(null);
  /** PR T3b parte 2b: os prêmios do Clube escolhidos e a confirmação no celular (os 2 números na tela). */
  const [premios, setPremios] = useState<number[]>([]);
  const [confirmacao, setConfirmacao] = useState<ConfirmacaoNaTela | null>(null);
  const chave = useRef(0);
  const cobrancaRef = useRef<CobrancaPix | null>(null);
  cobrancaRef.current = cobranca;
  const contaRef = useRef<ContaNoTotem | null>(null);
  contaRef.current = conta;
  const cartaoRef = useRef<CartaoDoApp>(QR_FECHADO);
  cartaoRef.current = cartaoDoApp;
  const porConfirmarRef = useRef<string | null>(null);
  porConfirmarRef.current = porConfirmar;

  // A fonte só existe no navegador (a fictícia lê o endereço da página).
  useEffect(() => setFonte(escolherFonte(window.location.search)), []);
  // A batida do aparelho (PR T1b): só com a fonte de verdade; com a fictícia não liga.
  useEffect(() => (fonte ? iniciarBatimento(fonte) : undefined), [fonte]);

  // A tela é desenhada em 1080 x 1920 e encaixada no aparelho.
  useEffect(() => {
    const ajustar = () => setEscala(Math.min(window.innerWidth / 1080, window.innerHeight / 1920));
    ajustar();
    window.addEventListener("resize", ajustar);
    return () => window.removeEventListener("resize", ajustar);
  }, []);

  const carregar = useCallback(async (f: FonteDoTotem) => {
    try {
      const s = await f.situacao();
      setSituacao(s);
      if (!s.noAr) return setTela("semrede");
      const [d, c, m] = await Promise.all([f.descanso(s.turno), f.cardapio(s.turno), f.mesasDaUnidade()]);
      setDescanso(d);
      setCardapio(c);
      setMesas(m.mesas);
      setBancada(m.bancada);
    } catch {
      setTela("semrede");
    }
  }, []);

  const zerarPedido = useCallback(() => {
    setCarrinho([]);
    setRevisao(null);
    setNome("");
    setTalheres(false);
    setModo("aqui");
    setMesa(null);
    setMesaDepois("cardapio");
    setMontagem(null);
    setFolha(null);
    setCobranca(null);
    setPago(null);
    setPedidoPago(null);
    setDevolucao(null);
    setJanela(null);
    setErro("");
    setPremios([]);
    setConfirmacao(null);
  }, []);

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
      // Sem a conta, nada de desconto nem troca (PR T3b parte 2b).
      setPremios([]);
      setConfirmacao(null);
      if (havia && fonte) void fonte.desconectarConta(motivo).catch(() => undefined);
    },
    [fonte],
  );

  const voltarAoDescanso = useCallback((motivo: MotivoParaDesconectar = "cancelar") => {
    desconectar(motivo);
    zerarPedido();
    setAcess(ACESS_DESLIGADA);
    setTela("descanso");
    if (fonte) void carregar(fonte);
  }, [fonte, carregar, zerarPedido, desconectar]);

  const soltarCobranca = useCallback(() => {
    const c = cobrancaRef.current;
    if (c && fonte) void fonte.cancelar(c.id).catch(() => undefined);
    setCobranca(null);
  }, [fonte]);

  useEffect(() => {
    if (fonte) void carregar(fonte);
  }, [fonte, carregar]);

  // O totem abriu (ou reabriu): nenhuma conta fica ligada de antes (H16).
  useEffect(() => {
    if (fonte) void fonte.desconectarConta("reinicio").catch(() => undefined);
  }, [fonte]);

  // H6: sem internet não vende. Volta sozinho quando a rede voltar.
  useEffect(() => {
    const caiu = () => setTela("semrede");
    const voltou = () => voltarAoDescanso();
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
      talheres: modo === "levar" && talheres,
      itens: carrinho.map(({ chave: _c, ...it }) => it),
      // H90: a mesa só vai no Comer aqui.
      mesa: modo === "aqui" ? mesa : null,
      // PR T3b parte 2b: os prêmios e, só depois de confirmada no celular, a confirmação.
      premios,
      autorizacaoId: confirmacao?.estado === "autorizada" ? confirmacao.autorizacaoId : null,
    }),
    [modo, nome, talheres, carrinho, mesa, premios, confirmacao],
  );
  // O pedido mudou (itens, modo, prêmios) depois de pedir a confirmação: ela não vale mais (o valor é outro); pede de novo.
  const pedidoDaConfirmacao = JSON.stringify([modo, carrinho.map(({ chave: _c, ...it }) => it), premios]);
  const pedidoDaConfirmacaoRef = useRef(pedidoDaConfirmacao);
  useEffect(() => {
    if (pedidoDaConfirmacaoRef.current !== pedidoDaConfirmacao) setConfirmacao(null);
    pedidoDaConfirmacaoRef.current = pedidoDaConfirmacao;
  }, [pedidoDaConfirmacao]);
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
  useEffect(() => {
    if (!fonte || !pedido.itens.length) return setRevisao(null);
    let valendo = true;
    fonte
      .revisar(pedido)
      .then((r) => valendo && setRevisao(r))
      .catch(() => valendo && setTela("semrede"));
    return () => {
      valendo = false;
    };
  }, [fonte, pedido, temConta]);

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

  // Pix: só a fonte (o provedor, na real) diz que foi pago. Nunca a tela.
  useEffect(() => {
    if (tela !== "pix" || !cobranca || !fonte) return;
    let parar = false;
    const consultar = async () => {
      try {
        const s = await fonte.situacaoDoPagamento(cobranca.id);
        if (parar) return;
        if (s.estado === "pago") {
          setPago(s);
          desconectar("pagar");
          setTela("pronto");
        } else if (s.estado === "vencido") setTela("vencido");
        else if (s.estado === "devolvido") {
          setDevolucao(s.numero);
          setTela("devolucao");
        }
      } catch {
        // Sem resposta agora: tenta de novo na próxima volta.
      }
    };
    const t = window.setInterval(consultar, CONSULTA_DO_PAGAMENTO_MS);
    return () => {
      parar = true;
      window.clearInterval(t);
    };
  }, [tela, cobranca, fonte, desconectar]);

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
  }, [fonte, conectada]);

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
      if (t === "descanso") return voltarAoDescanso();
      setTela(t);
    },
    [voltarAoDescanso],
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
    nome,
    setNome,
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
    pagarComPix: async () => {
      if (!revisao?.podePagar) return;
      setErro("");
      try {
        const c = await fonte.pagarComPix(pedido, revisao.totalCentavos, contaRef.current !== null);
        setCobranca(c);
        setPedidoPago(revisao);
        setTela("pix");
      } catch (e) {
        // A confirmação do celular não vale mais (o pedido mudou, venceu, já foi usada): a tela esquece e oferece pedir de novo.
        if (e instanceof Error && /Confirmar no celular/.test(e.message)) setConfirmacao(null);
        setErro(e instanceof Error ? e.message : "Não deu para gerar o Pix agora. Tente de novo ou pague no caixa.");
      }
    },
    trocarFormaDePagar: () => {
      soltarCobranca();
      setTela("pagamento");
    },
    cancelarPedido: () => {
      soltarCobranca();
      desconectar("cancelar");
      zerarPedido();
      setTela("cancelado");
    },
    pago,
    pedidoPago,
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
    recomecar: () => {
      soltarCobranca();
      desconectar("cancelar");
      zerarPedido();
      setTela("cancelado");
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
      fonte
        .confirmarConta()
        .then((s) => {
          if (s.estado === "conectado") assumirConta(s);
          else {
            desconectar("nao_sou_eu");
            setToast("A conexão não vale mais. Toque em Tenho o app de novo.");
          }
        })
        .catch(() => setToast("Não conseguimos confirmar agora. Tente de novo."));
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
      fonte
        .pedirConfirmacao({ ...pedido, autorizacaoId: null })
        .then((c) => setConfirmacao({ ...c, estado: "aguardando" }))
        .catch((e) => setErro(e instanceof Error ? e.message : "Não deu para pedir a confirmação agora. Tente de novo."));
    },
    cancelarConfirmacao: () => setConfirmacao(null),
    sairDaConta: () => {
      desconectar("sair");
      setJanela(null);
      setToast("Você saiu da sua conta");
    },
  };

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
            aoAcabarOTempo={() => {
              soltarCobranca();
              voltarAoDescanso("inatividade");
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
