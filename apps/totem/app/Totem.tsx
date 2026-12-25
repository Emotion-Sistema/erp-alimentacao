"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { escolherFonte } from "../fonte";
import { iniciarBatimento } from "../fonte/batimento";
import type {
  CardapioDoTotem,
  CobrancaPix,
  Descanso as DadosDoDescanso,
  FonteDoTotem,
  ModoDeComer,
  PedidoDoTotem,
  RevisaoDoPedido,
  SituacaoDoTotem,
} from "../fonte/tipos";
import {
  Contexto,
  type Acessibilidade,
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
  const chave = useRef(0);
  const cobrancaRef = useRef<CobrancaPix | null>(null);
  cobrancaRef.current = cobranca;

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
      const [d, c] = await Promise.all([f.descanso(s.turno), f.cardapio(s.turno)]);
      setDescanso(d);
      setCardapio(c);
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
    setMontagem(null);
    setFolha(null);
    setCobranca(null);
    setPago(null);
    setPedidoPago(null);
    setDevolucao(null);
    setJanela(null);
    setErro("");
  }, []);

  const voltarAoDescanso = useCallback(() => {
    zerarPedido();
    setAcess(ACESS_DESLIGADA);
    setTela("descanso");
    if (fonte) void carregar(fonte);
  }, [fonte, carregar, zerarPedido]);

  const soltarCobranca = useCallback(() => {
    const c = cobrancaRef.current;
    if (c && fonte) void fonte.cancelar(c.id).catch(() => undefined);
    setCobranca(null);
  }, [fonte]);

  useEffect(() => {
    if (fonte) void carregar(fonte);
  }, [fonte, carregar]);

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
    () => ({ modo, nome: nome.trim(), talheres: modo === "levar" && talheres, itens: carrinho.map(({ chave: _c, ...it }) => it) }),
    [modo, nome, talheres, carrinho],
  );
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
  }, [fonte, pedido]);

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
    const t = window.setTimeout(voltarAoDescanso, VOLTA_AO_DESCANSO_MS);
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
  }, [tela, cobranca, fonte]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2_200);
    return () => window.clearTimeout(t);
  }, [toast]);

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
      setTela("cardapio");
    },
    trocarModo: () => {
      const novo = modo === "aqui" ? "levar" : "aqui";
      setModo(novo);
      setToast(novo === "aqui" ? "Agora é para comer aqui" : "Agora é para levar");
    },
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
        const c = await fonte.pagarComPix(pedido, revisao.totalCentavos);
        setCobranca(c);
        setPedidoPago(revisao);
        setTela("pix");
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Não deu para gerar o Pix agora. Tente de novo ou pague no caixa.");
      }
    },
    trocarFormaDePagar: () => {
      soltarCobranca();
      setTela("pagamento");
    },
    cancelarPedido: () => {
      soltarCobranca();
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
      zerarPedido();
      setTela("cancelado");
    },
    avisar: setToast,
    erro,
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
              voltarAoDescanso();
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
