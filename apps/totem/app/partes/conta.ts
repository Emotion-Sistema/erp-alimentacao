import { useCallback, useEffect, useRef, useState } from "react";
import type { FonteDaTela } from "../../fonte";
import type { ContaNoTotem, ItemDoPedido, MotivoParaDesconectar, SituacaoDaConta } from "../../fonte/tipos";
import type { CartaoDoApp, ContextoDoTotem, Janela, Montagem, Tela } from "../contexto";
import { CONSULTA_DO_QR_MS, VIGIA_DA_CONTA_MS } from "./tempos";

const QR_FECHADO: CartaoDoApp = { estado: "fechado" };

/** A conta do app no totem (PR T3b): a que está conectada, a que espera o "Sou eu", o cartão do QR e como ela sai. */
export function useContaDoApp({ fonte, esquecerBeneficios }: { fonte: FonteDaTela | null; esquecerBeneficios: () => void }) {
  const [conta, setConta] = useState<ContaNoTotem | null>(null);
  const [cartaoDoApp, setCartaoDoApp] = useState<CartaoDoApp>(QR_FECHADO);
  /** H78: a conta que chegou pelo QR e espera o "Sou eu" (só o primeiro nome). Até lá, não vale. */
  const [porConfirmar, setPorConfirmar] = useState<string | null>(null);
  const contaRef = useRef<ContaNoTotem | null>(null);
  contaRef.current = conta;
  const cartaoRef = useRef<CartaoDoApp>(QR_FECHADO);
  cartaoRef.current = cartaoDoApp;
  const porConfirmarRef = useRef<string | null>(null);
  porConfirmarRef.current = porConfirmar;
  /** Qual pergunta "Você é Ana?" está valendo: a resposta de uma anterior não serve para a de agora. */
  const perguntaRef = useRef(0);
  /**
   * "Repetir o último pedido" (PR T3b parte 2c): a vez da conta muda a cada conta que entra ou sai (a resposta pedida por uma
   * conta não vale para a seguinte, nem se ela também se chamar Ana); `repetido`: já repetiu neste pedido, com esta conta.
   */
  const [vezDaConta, setVezDaConta] = useState(0);
  const [repetido, setRepetido] = useState(false);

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
      // Outra conta que entrar depois pode repetir o pedido dela (o que já está no carrinho fica: o pedido é do totem, H12).
      setRepetido(false);
      setVezDaConta((v) => v + 1);
      if (havia && fonte) void fonte.desconectarConta(motivo).catch(() => undefined);
    },
    [fonte, esquecerBeneficios],
  );
  return {
    conta,
    setConta,
    contaRef,
    cartaoDoApp,
    setCartaoDoApp,
    cartaoRef,
    porConfirmar,
    setPorConfirmar,
    porConfirmarRef,
    perguntaRef,
    desconectar,
    vezDaConta,
    setVezDaConta,
    repetido,
    setRepetido,
  };
}
export type DaConta = ReturnType<typeof useContaDoApp>;
type SetTela = (t: Tela) => void;
type AssumirConta = (s: Extract<SituacaoDaConta, { estado: "confirmar" | "conectado" }>) => void;

/**
 * A conta chegou (pelo QR ou já estava ligada, B4 da revisão do PR 442). H78: se ainda não confirmou, o totem pergunta
 * "Você é Ana?" e nada mais muda; confirmada, aparece no topo. Sempre em "Onde você vai comer?" (H11): nunca pula a escolha.
 */
export function criarAssumirConta({
  daConta: { setCartaoDoApp, setPorConfirmar, porConfirmarRef, perguntaRef, contaRef, setConta, setVezDaConta },
  setTela,
  setJanela,
  setFolha,
  setToast,
}: {
  daConta: DaConta;
  setTela: SetTela;
  setJanela: (j: Janela | null) => void;
  setFolha: (m: Montagem | null) => void;
  setToast: (texto: string) => void;
}): AssumirConta {
  return function assumirConta(s) {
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
    setVezDaConta((v) => v + 1);
    setToast(`Olá${s.conta.primeiroNome ? `, ${s.conta.primeiroNome}` : ""}! Agora escolha onde vai comer`);
  };
}

/** As duas perguntas de tempos em tempos: o celular conectou pelo QR? A conta ligada continua? */
export function useVigiaDaConta({
  fonte,
  daConta: { conta, setConta, contaRef, cartaoDoApp, setCartaoDoApp, porConfirmar, setPorConfirmar, porConfirmarRef, setVezDaConta, setRepetido },
  assumirConta,
  esquecerBeneficios,
  setToast,
}: {
  fonte: FonteDaTela | null;
  daConta: DaConta;
  assumirConta: AssumirConta;
  esquecerBeneficios: () => void;
  setToast: (texto: string) => void;
}) {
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
          setRepetido(false);
          setVezDaConta((v) => v + 1);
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
}

export function acoesDaConta({
  fonte,
  daConta: { conta, cartaoDoApp, setCartaoDoApp, contaRef, porConfirmar, porConfirmarRef, perguntaRef, desconectar, vezDaConta, repetido, setRepetido },
  vezRef,
  adicionarAoCarrinho,
  assumirConta,
  setTela,
  setJanela,
  setFolha,
  setToast,
}: {
  fonte: FonteDaTela;
  daConta: DaConta;
  /** Muda a cada pedido zerado (pix.ts). */
  vezRef: { readonly current: number };
  /** Põe as linhas no carrinho (Totem.tsx, que dá a chave de cada uma). */
  adicionarAoCarrinho: (itens: ItemDoPedido[]) => void;
  assumirConta: AssumirConta;
  setTela: SetTela;
  setJanela: (j: Janela | null) => void;
  setFolha: (m: Montagem | null) => void;
  setToast: (texto: string) => void;
}): Pick<
  ContextoDoTotem,
  "conta" | "cartaoDoApp" | "pedirQrDaConta" | "porConfirmar" | "souEu" | "naoSouEu" | "fecharQrDaConta" | "sairDaConta" | "jaRepetiu" | "vezDaConta" | "repetirItens"
> {
  return {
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
    sairDaConta: () => {
      desconectar("sair");
      setJanela(null);
      setToast("Você saiu da sua conta");
    },
    // "Repetir o último pedido" (PR T3b parte 2c): uma vez por pedido e por conta. Os itens passam pelo "Revisar" normal (o
    // preço de hoje), e o "Pagar" só cobra o último total que a pessoa viu (porta única, pix.ts).
    jaRepetiu: repetido,
    vezDaConta,
    repetirItens: (itens) => {
      setRepetido(true);
      if (itens.length) adicionarAoCarrinho(itens);
    },
  };
}
