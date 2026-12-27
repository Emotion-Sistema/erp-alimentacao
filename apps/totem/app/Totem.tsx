"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { escolherFonte, type FonteDaTela } from "../fonte";
import { iniciarBatimento } from "../fonte/batimento";
import type {
  CardapioDoTotem,
  Descanso as DadosDoDescanso,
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
  type Acessibilidade,
  type ContextoDoTotem,
  type Janela,
  type LinhaDoCarrinho,
  type Montagem,
  type Tela,
} from "./contexto";
import { useEscala } from "./escala";
import { Icone } from "./icones";
import { acoesDaConta, criarAssumirConta, useContaDoApp, useVigiaDaConta } from "./partes/conta";
import { acoesDoDesconto, useBeneficios, useConfirmacaoNoCelular } from "./partes/desconto";
import { useInatividade } from "./partes/inatividade";
import { acoesDoPix, useCobranca, useConsultaDoPix, useFimDaCobranca, useRetomada } from "./partes/pix";
import { useRede } from "./partes/rede";
import { useRevisao } from "./partes/revisao";
import { FIM_DO_PAGAMENTO, semRede } from "./partes/tempos";
import { TelaCardapio } from "./telas/Cardapio";
import { TelaDescanso } from "./telas/Descanso";
import { TelaInicio } from "./telas/Inicio";
import { TelaConfirmarMesa, TelaMesa } from "./telas/Mesa";
import { Janelas } from "./telas/Janelas";
import { TelaNome } from "./telas/Nome";
import { TelaCartao, TelaFimDoCartao } from "./telas/Cartao";
import { TelaPagamento, TelaPix, TelaVencido } from "./telas/Pagar";
import { TelaPedido } from "./telas/Pedido";
import { TelaCancelado, TelaDevolucao, TelaSemRede } from "./telas/Problemas";
import { TelaProduto } from "./telas/Produto";
import { TelaPronto } from "./telas/Pronto";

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
  const [acess, setAcess] = useState<Acessibilidade>(ACESS_DESLIGADA);
  const [janela, setJanela] = useState<Janela | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** Um aviso de alerta em qualquer tela (L6, L10), por mais tempo que o toast. */
  const [alerta, setAlerta] = useState<string | null>(null);
  /** "Conferindo o pagamento…" (L9). */
  const [conferindo, setConferindo] = useState(false);
  const [erro, setErro] = useState("");
  const escala = useEscala(1080, 1920);
  const chave = useRef(0);
  const telaRef = useRef<Tela>("descanso");
  telaRef.current = tela;
  const daCobranca = useCobranca(fonte);
  const { cobranca, cobrancaRef, guardarCobranca, setPago, setPedidoPago, setFeito, setDevolucao, esperandoADeAntes, setEsperandoADeAntes, esquecerOFimVisto, retomarRef, vezRef } = daCobranca;
  const beneficios = useBeneficios();
  const { premios, confirmacao, esquecerBeneficios, esquecerConfirmacao } = beneficios;
  const daConta = useContaDoApp({ fonte, esquecerBeneficios });
  const { conta, desconectar, setRepetido } = daConta;

  // A fonte só existe no navegador (a fictícia lê o endereço da página).
  useEffect(() => setFonte(escolherFonte(window.location.search)), []);
  // A batida do aparelho (PR T1b): só com a fonte de verdade; com a fictícia não liga.
  useEffect(() => (fonte ? iniciarBatimento(fonte) : undefined), [fonte]);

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
    fonte?.novoPedido();
    daCobranca.sincronizarSemConfirmacao();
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
    setRepetido(false);
  }, [esquecerOFimVisto, guardarCobranca, esquecerBeneficios, setRepetido]);

  const voltarAoDescanso = useCallback((motivo: MotivoParaDesconectar = "cancelar") => {
    desconectar(motivo);
    zerarPedido();
    setAcess(ACESS_DESLIGADA);
    setTela("descanso");
    if (fonte) void carregar(fonte);
  }, [fonte, carregar, zerarPedido, desconectar]);

  const { concluirCobranca, encerrarCobranca } = useFimDaCobranca({ fonte, daCobranca, desconectar, voltarAoDescanso, telaRef, setTela, setJanela, setFolha, setErro });

  /** O pedido como vai para a fonte. */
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
  const pedidoRef = useRef(pedido);
  pedidoRef.current = pedido;

  // A ordem dos ganchos abaixo é a ordem em que os efeitos rodam: não troque sem refazer a conferência da faxina (item 58).
  useEffect(() => {
    if (fonte) void carregar(fonte);
  }, [fonte, carregar]);

  const { fecharFimDeAntes } = useRetomada({ fonte, daCobranca, daConta, concluirCobranca, pedidoRef, tela, telaRef, setTela, setJanela, setModo });
  useRede({ fonte, tela, telaRef, setTela, cobrancaRef, carregar, voltarAoDescanso });
  useConfirmacaoNoCelular({ fonte, modo, carrinho, beneficios, setToast });
  useRevisao({ fonte, pedido, temConta: conta !== null, recusas, setRevisao, setAvisoDaRevisao, setTela });
  useInatividade({ fonte, tela, janela, setJanela, voltarAoDescanso });
  useConsultaDoPix({ fonte, daCobranca, concluirCobranca, voltarAoDescanso, pedidoRef, telaRef, setTela });
  const assumirConta = criarAssumirConta({ daConta, setTela, setJanela, setFolha, setToast });
  useVigiaDaConta({ fonte, daConta, assumirConta, esquecerBeneficios, setToast });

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
  useEffect(() => {
    if (!alerta) return;
    const t = window.setTimeout(() => setAlerta(null), 6_000);
    return () => window.clearTimeout(t);
  }, [alerta]);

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
    encerrando: daCobranca.encerrando,
    fimDoCartao: daCobranca.fimDoCartao,
    formaDoFim: daCobranca.formaDoFim,
    semConfirmacaoNoPedido: daCobranca.semConfirmacao,
    ...acoesDoPix({ fonte, daCobranca, daConta, encerrarCobranca, avisar: setAlerta, avisarConferindo: setConferindo, concluirCobranca, esquecerConfirmacao, setRecusas, totalVistoRef, zerarPedido, revisao, pedido, pedidoRef, telaRef, setTela, setErro }),
    pago: daCobranca.pago,
    pedidoPago: daCobranca.pedidoPago,
    feito: daCobranca.feito,
    fimDeAntes: daCobranca.fimDeAntes,
    fecharFimDeAntes,
    devolucao: daCobranca.devolucao,
    acess,
    alternarAcess: (k) => setAcess((a) => ({ ...a, [k]: !a[k] })),
    janela,
    abrirJanela: setJanela,
    fecharJanela: () => setJanela(null),
    chamarAtendente: () => {
      fonte
        .chamarAtendente(tela)
        .then((r) => setJanela(r === "ja_chamado" ? "jaChamado" : "chamar"))
        .catch(() => setToast("Não conseguimos avisar a equipe. Peça ajuda no caixa."));
    },
    avisar: setToast,
    erro,
    ...acoesDaConta({
      fonte,
      daConta,
      vezRef,
      adicionarAoCarrinho: (itens) => setCarrinho((lista) => [...lista, ...itens.map((i) => ({ ...i, chave: (chave.current += 1) }))]),
      assumirConta,
      setTela,
      setJanela,
      setFolha,
      setToast,
    }),
    ...acoesDoDesconto({ fonte, pedido, beneficios, setErro }),
  };

  // O Pagar que espera a cobrança de antes tenta de novo com a forma que a pessoa escolheu.
  daCobranca.pagarRef.current = daCobranca.formaRef.current === "cartao" ? ctx.pagarComCartao : ctx.pagarComPix;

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
          {tela === "cartao" && <TelaCartao />}
          {tela === "cartaoFim" && <TelaFimDoCartao />}
          {tela === "pronto" && <TelaPronto />}
          {tela === "devolucao" && <TelaDevolucao />}
          {tela === "cancelado" && <TelaCancelado />}
          {tela === "semrede" && <TelaSemRede />}
          <Janelas
            aoAcabarOTempo={async () => {
              if (await encerrarCobranca()) voltarAoDescanso("inatividade");
            }}
          />
          {conferindo && (
            <div className="toast" role="status">
              <span className="giro" aria-hidden="true" />
              Conferindo o pagamento…
            </div>
          )}
          {!conferindo && alerta && (
            <div className="toast toast--alerta" role="alert">
              <Icone nome="alerta" traco={2.4} />
              {alerta}
            </div>
          )}
          {!conferindo && !alerta && toast && (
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
