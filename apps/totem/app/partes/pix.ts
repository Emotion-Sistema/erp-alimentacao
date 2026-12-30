import { useCallback, useEffect, useRef, useState } from "react";
import type { FonteDaTela } from "../../fonte";
import { CartaoSemConfirmacao, EsperandoACobrancaDeAntes, FimDaCobrancaDeAntes } from "../../fonte/retomada";
import { ConferindoOCartao, ErroDoServidor } from "../../fonte/servidor";
import { ehDoCartao, type CobrancaNaTela, type FormaDePagar, type ModoDeComer, type MotivoParaDesconectar, type PedidoDoTotem, type RevisaoDoPedido, type SituacaoDoPagamento } from "../../fonte/tipos";
import type { ContextoDoTotem, FimDeAntes, FimDoCartao, Janela, Montagem, Pago, PedidoFeito, Tela } from "../contexto";
import { reais } from "../comum";
import type { DaConta } from "./conta";
import { CONSULTA_DO_PAGAMENTO_MS, ESPERAR_A_DE_ANTES_MS, RETOMAR_DE_NOVO_MS, VOLTA_AO_DESCANSO_MS } from "./tempos";

/**
 * O que a tela sabe da cobrança: a que está aberta (o Pix ou o cartão na maquininha, T5-2c), como ela acabou e a que ficou de um
 * pedido de antes. As duas formas passam pelos mesmos caminhos daqui: o Pagar (pela porta única da fonte), a consulta de 2 em 2 s,
 * o encerrar antes de seguir e a retomada. Só a fonte (o provedor, na real) diz como acabou; nunca a tela.
 */
export function useCobranca(fonte: FonteDaTela | null) {
  const [cobranca, setCobranca] = useState<CobrancaNaTela | null>(null);
  /** O cartão acabou sem pagamento ou sem confirmação: a tela do fim do cartão diz qual. */
  const [fimDoCartao, setFimDoCartao] = useState<FimDoCartao | null>(null);
  /** A forma do último Pagar (o Pagar que espera a cobrança de antes tenta de novo com a mesma). */
  const formaRef = useRef<FormaDePagar>("pix");
  /** Como foi pago (ou devolvido) o pedido da senha ou da devolução na tela: "Pago com Pix" ou "Pago no cartão". */
  const [formaDoFim, setFormaDoFim] = useState<FormaDePagar>("pix");
  /**
   * Este pedido teve um cartão "sem confirmação" (B2 da revisão do PR 660): ao cancelar ou recomeçar, a tela NUNCA diz "nada foi
   * cobrado" (a maquininha não disse); mostra a frase da H303. Quem sabe é a FONTE, num lugar só (3ª revisão): ela marca quando
   * a maquininha não confirma, de qualquer caminho, e só zerar o pedido apaga. Aqui fica só a cópia para desenhar a tela (L7).
   */
  const [semConfirmacao, setSemConfirmacao] = useState(false);
  const sincronizarSemConfirmacao = useCallback((): boolean => {
    const v = !!fonte?.semConfirmacaoNoPedido();
    setSemConfirmacao(v);
    return v;
  }, [fonte]);
  /** O "Pagar" que está no caminho agora (o Recomeçar espera por ele antes de decidir; B4 da re-revisão do PR 660). */
  const pagarEmCursoRef = useRef<Promise<void>>(Promise.resolve());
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
  /** A cobrança que ainda pode ser paga. Só sai daqui quando a fonte diz como ela acabou (DF1 e DF3 da faxina). */
  const cobrancaRef = useRef<CobrancaNaTela | null>(null);
  const guardarCobranca = useCallback((c: CobrancaNaTela | null) => {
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

  /** Resolve a cobrança que ficou guardada no aparelho (o corpo está em useRetomada). */
  const retomarRef = useRef<(f: FonteDaTela) => Promise<void>>(async () => undefined);
  /** A senha ou a devolução está (ou esteve) na tela cheia: ao sair dela, o aparelho esquece a cobrança. */
  const fimNaTelaRef = useRef(false);
  const esquecerOFimVisto = useCallback(() => {
    if (fimNaTelaRef.current) fonte?.fimVisto?.();
    fimNaTelaRef.current = false;
  }, [fonte]);
  /** O "Pagar" da tela de agora, para quem espera a confirmação da cobrança de antes. */
  const pagarRef = useRef<() => Promise<void>>(async () => undefined);
  return {
    cobranca, cobrancaRef, guardarCobranca, fimDoCartao, setFimDoCartao, formaRef, formaDoFim, setFormaDoFim, semConfirmacao, sincronizarSemConfirmacao, pagarEmCursoRef, pago, setPago, pedidoPago, setPedidoPago, feito, setFeito, devolucao, setDevolucao,
    fimDeAntes, fimDeAntesRef, mostrarFimDeAntes, esperandoADeAntes, setEsperandoADeAntes, encerrando, setEncerrando, encerrandoRef,
    vezRef, pagandoRef, descarteRef, retomarRef, fimNaTelaRef, esquecerOFimVisto, pagarRef,
  };
}
export type Cobranca = ReturnType<typeof useCobranca>;

type NaTela = {
  fonte: FonteDaTela | null;
  daCobranca: Cobranca;
  telaRef: { readonly current: Tela };
  setTela: (t: Tela | ((t: Tela) => Tela)) => void;
  setJanela: (j: Janela | null) => void;
};

/** Concluir (a fonte disse como a cobrança acabou) e encerrar (cancelar antes de seguir): toda saída do Pix passa por aqui. */
export function useFimDaCobranca({
  fonte,
  daCobranca: { cobrancaRef, guardarCobranca, setPago, setDevolucao, setFimDoCartao, setFormaDoFim, sincronizarSemConfirmacao, mostrarFimDeAntes, fimNaTelaRef, encerrandoRef, setEncerrando },
  desconectar,
  voltarAoDescanso,
  telaRef,
  setTela,
  setJanela,
  setFolha,
  setErro,
}: NaTela & {
  desconectar: DaConta["desconectar"];
  voltarAoDescanso: (motivo?: MotivoParaDesconectar) => void;
  setFolha: (m: Montagem | null) => void;
  setErro: (texto: string) => void;
}) {
  /**
   * A cobrança acabou, e a fonte disse como: paga (a senha), devolvida ou sem pagamento (só esquece). No cartão também recusado e
   * sem confirmação (T5-2c): a tela do fim do cartão, que nunca diz "nada foi cobrado" sem o provedor dizer e nunca mostra a senha.
   */
  const concluirCobranca = useCallback(
    (s: Exclude<SituacaoDoPagamento, { estado: "aguardando" }>) => {
      guardarCobranca(null);
      setErro("");
      if (s.estado === "vencido") return;
      if (s.estado === "recusado" || s.estado === "sem_confirmacao") {
        if (s.estado === "sem_confirmacao") sincronizarSemConfirmacao();
        setJanela(null);
        setFolha(null);
        setFimDoCartao(s.estado === "sem_confirmacao" && s.forma === "pix" ? "pix_sem_confirmacao" : s.estado);
        return setTela("cartaoFim");
      }
      // O servidor ficou muito tempo fora com o Pix aberto: quem está aqui pode ser outro. Só o aviso, sem a senha.
      if (s.antiga) {
        voltarAoDescanso("reinicio");
        // (O aviso não usa o modo.)
        return mostrarFimDeAntes({ modo: "aqui", fim: s, antiga: true });
      }
      setJanela(null);
      setFolha(null);
      fimNaTelaRef.current = true;
      setFormaDoFim(s.forma ?? "pix");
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
    const doCartao = ehDoCartao(c);
    let aviso = doCartao
      ? "Não deu para cancelar na maquininha agora. Tente de novo. Se você já pagou, espere a senha aqui."
      : "Não deu para cancelar agora. Tente de novo. Se você já pagou, espere a senha aqui.";
    try {
      // O cartão: pergunta à maquininha (T5-2c, H243). Ela pode não deixar (o cliente está pagando nela, ou já aprovou).
      await (doCartao ? fonte.cancelarCartao(c.id) : fonte.cancelar(c.id)).catch((e) => {
        // O servidor recusou cancelar: o Pix já foi pago e falta só a confirmação chegar; ou a maquininha não deixou.
        if (e instanceof ErroDoServidor && e.status === 409) aviso = e.message;
      });
      const s = await (doCartao ? fonte.situacaoDoCartao(c.id) : fonte.situacaoDoPagamento(c.id)).catch(() => null);
      // A consulta de 2 em 2 segundos já tratou (pagou neste meio-tempo).
      if (cobrancaRef.current !== c) return false;
      // O cartão recusado bem na hora de cancelar: nada foi cobrado, como o cancelado.
      if (s?.estado === "recusado") {
        concluirCobranca({ estado: "vencido" });
        return true;
      }
      if (s && s.estado !== "aguardando") {
        concluirCobranca(s);
        return s.estado === "vencido";
      }
      setErro(aviso);
      setJanela(null);
      setFolha(null);
      if (telaRef.current !== "semrede") setTela(doCartao ? "cartao" : "pix");
      return false;
    } finally {
      encerrandoRef.current = false;
      setEncerrando(false);
    }
  }, [fonte, concluirCobranca]);

  return { concluirCobranca, encerrarCobranca };
}

/** A cobrança que ficou de antes: volta para a tela dela, mostra o fim por cima do pedido novo ou espera a confirmação. */
export function useRetomada({
  fonte,
  daCobranca: {
    cobrancaRef, guardarCobranca, setFeito, fimDeAntes, fimDeAntesRef, mostrarFimDeAntes, esperandoADeAntes, setEsperandoADeAntes,
    pagandoRef, retomarRef, fimNaTelaRef, pagarRef,
  },
  daConta: { contaRef, porConfirmarRef, cartaoRef },
  concluirCobranca,
  pedidoRef,
  tela,
  telaRef,
  setTela,
  setJanela,
  setModo,
}: NaTela & {
  daConta: DaConta;
  concluirCobranca: (s: Exclude<SituacaoDoPagamento, { estado: "aguardando" }>) => void;
  pedidoRef: { readonly current: PedidoDoTotem };
  tela: Tela;
  setModo: (m: ModoDeComer) => void;
}) {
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
    // Na tela, ela é do pedido de agora (L14): o "sem confirmação" dela marca este pedido.
    f.assumida?.(r.cobranca.id);
    // O cartão na maquininha volta para a tela do cartão (T5-2c, H302): o Cancelar dela pergunta à maquininha.
    setTela(ehDoCartao(r.cobranca) ? "cartao" : "pix");
  };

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
  useEffect(() => {
    if (!esperandoADeAntes) return;
    if (tela !== "pagamento" && tela !== "vencido" && tela !== "cartaoFim") return setEsperandoADeAntes(false);
    const t = window.setInterval(() => void pagarRef.current(), ESPERAR_A_DE_ANTES_MS);
    return () => window.clearInterval(t);
  }, [esperandoADeAntes, tela]);
  return { fecharFimDeAntes };
}

/** A pergunta de 2 em 2 segundos enquanto houver cobrança aberta (o Pix ou o cartão, cada um pela rota dele). */
export function useConsultaDoPix({
  fonte,
  daCobranca: { cobranca, encerrandoRef, setFimDoCartao },
  concluirCobranca,
  voltarAoDescanso,
  pedidoRef,
  telaRef,
  setTela,
}: Omit<NaTela, "setJanela"> & {
  concluirCobranca: (s: Exclude<SituacaoDoPagamento, { estado: "aguardando" }>) => void;
  voltarAoDescanso: (motivo?: MotivoParaDesconectar) => void;
  pedidoRef: { readonly current: PedidoDoTotem };
}) {
  // Pix: só a fonte (o provedor, na real) diz que foi pago. Nunca a tela. Pergunta enquanto houver cobrança aberta, mesmo que
  // o cliente tenha saído da tela do Pix (ex.: tocou em "Tenho o app"): quem pagou sempre vê a senha.
  useEffect(() => {
    if (!cobranca || !fonte) return;
    let parar = false;
    const consultar = async () => {
      // Sem internet, a tela não volta (nem com a resposta de uma pergunta feita antes de cair).
      const semInternet = () => telaRef.current === "semrede" && navigator.onLine === false;
      if (semInternet()) return;
      const doCartao = ehDoCartao(cobranca);
      const telaDela: Tela = doCartao ? "cartao" : "pix";
      try {
        const s = await (doCartao ? fonte.situacaoDoCartao(cobranca.id) : fonte.situacaoDoPagamento(cobranca.id));
        if (parar || semInternet()) return;
        const estavaSemRede = telaRef.current === "semrede";
        if (s.estado === "aguardando") {
          if (estavaSemRede) setTela(telaDela);
          return;
        }
        // Cancelando: quem trata o fim sem pagamento é o próprio cancelar.
        if ((s.estado === "vencido" || s.estado === "recusado") && encerrandoRef.current) return;
        concluirCobranca(s);
        // Sem carrinho (o totem reiniciou no meio), não há pedido para gerar outra cobrança: diz que nada foi cobrado e recomeça.
        if (s.estado === "vencido" && (estavaSemRede || telaRef.current === telaDela)) {
          if (doCartao && pedidoRef.current.itens.length) setFimDoCartao("vencido");
          setTela(pedidoRef.current.itens.length ? (doCartao ? "cartaoFim" : "vencido") : "cancelado");
        }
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
}

/**
 * Pagar (Pix ou cartão), trocar a forma e cancelar. O "Pagar" é o único lugar da tela que pede cobrança (a porta única fica na
 * fonte), e as duas formas passam pela mesma conferência do último total visto.
 */
export function acoesDoPix({
  fonte,
  daCobranca: {
    guardarCobranca, cobrancaRef, setPedidoPago, setFeito, setFimDoCartao, formaRef, sincronizarSemConfirmacao, pagarEmCursoRef, mostrarFimDeAntes,
    esperandoADeAntes, setEsperandoADeAntes, vezRef, pagandoRef, descarteRef,
  },
  daConta: { contaRef, desconectar },
  encerrarCobranca,
  avisar,
  avisarConferindo,
  concluirCobranca,
  esquecerConfirmacao,
  setRecusas,
  totalVistoRef,
  zerarPedido,
  revisao,
  pedido,
  pedidoRef,
  telaRef,
  setTela,
  setErro,
}: Omit<NaTela, "fonte" | "setJanela"> & {
  fonte: FonteDaTela;
  daConta: DaConta;
  encerrarCobranca: () => Promise<boolean>;
  /** Um aviso de alerta que aparece em qualquer tela (L6, L10). */
  avisar: (texto: string) => void;
  /** "Conferindo o pagamento…" enquanto o Recomeçar espera o Pagar (L9). */
  avisarConferindo: (ligado: boolean) => void;
  concluirCobranca: (s: Exclude<SituacaoDoPagamento, { estado: "aguardando" }>) => void;
  esquecerConfirmacao: () => void;
  /** O último total que apareceu numa tela, e se era com a conta do app: é o único que o Pagar pode cobrar. */
  totalVistoRef: { readonly current: { centavos: number; comConta: boolean } | null };
  /** O servidor recusou o Pagar, ou o Pagar velho foi cancelado: a revisão (revisao.ts) vai de novo. */
  setRecusas: (f: (n: number) => number) => void;
  zerarPedido: () => void;
  revisao: RevisaoDoPedido | null;
  pedido: PedidoDoTotem;
  pedidoRef: { readonly current: PedidoDoTotem };
  setErro: (texto: string) => void;
}): Pick<ContextoDoTotem, "trocarFormaDePagar" | "cancelarPedido" | "voltarAoInicio"> & { pagarComPix: () => Promise<void>; pagarComCartao: () => Promise<void> } {
  /** As telas de onde se paga (e onde a resposta do Pagar ainda vale): escolher a forma, o Pix vencido e o fim do cartão. */
  const DE_PAGAR: Tela[] = ["pagamento", "vencido", "cartaoFim"];
  /**
   * Antes de dizer "nada foi cobrado" (B2 da revisão do PR 660): o "Pagar" que ficou sem resposta (o cartão pode estar na
   * maquininha) é resolvido pela fonte, que pergunta ao servidor e cancela pela rota da forma (o cartão, perguntando à maquininha).
   * Pago: a senha. Ainda esperando: volta para a tela dele. Sem resposta: fica, com o aviso. "segue": nada por resolver;
   * "sem_confirmacao": segue, mas com a frase da H303 (o cartão perdido pode ter cobrado).
   */
  const resolverOPerdido = async (): Promise<"segue" | "sem_confirmacao" | false> => {
    if (!fonte.resolverSemResposta) return "segue";
    try {
      // O pedido como está agora: o fim só é do "Pagar" desta tela se a cobrança for deste pedido, com este total (B1 da 5ª revisão).
      const r = await fonte.resolverSemResposta({ pedido, totalCentavos: revisao?.totalCentavos ?? null, comConta: contaRef.current !== null });
      if (!r) return "segue";
      // O cartão perdido acabou sem confirmação: segue, mas com a frase da H303, nunca "nada foi cobrado" (B2 da re-revisão). Vale o
      // que o Recomeçar descobriu, seja de quem for a cobrança (B1 da revisão do PR 696: depois de a página reabrir ou de o pedido
      // zerar, a mesma pessoa pode estar aqui).
      if ("semConfirmacao" in r) {
        sincronizarSemConfirmacao();
        return "sem_confirmacao";
      }
      // O fim de uma cobrança de antes (a guardada no aparelho, ou o "Pagar" perdido de outro pedido; B1 da 4ª revisão do PR 696): a
      // senha de antes por cima, com o modo DELA, como na porta do Pagar e na retomada. O pedido de agora continua; a revisão e o modo
      // dele nunca vão para a senha de outra cobrança.
      if ("fim" in r && r.deAntes) {
        mostrarFimDeAntes({ modo: r.modo, fim: r.fim, ...(r.antiga ? { antiga: true } : {}) });
        return false;
      }
      // O fim é do "Pagar" desta tela (a fonte diz, pela chave e pelo número do pedido): a senha com o pedido de agora.
      if (revisao) setPedidoPago(revisao);
      setFeito({ modo: pedido.modo, nome: pedido.nome, talheres: pedido.talheres });
      if ("fim" in r) {
        concluirCobranca(r.fim);
        return false;
      }
      guardarCobranca(r.cobranca);
      fonte.assumida?.(r.cobranca.id);
      setTela(ehDoCartao(r.cobranca) ? "cartao" : "pix");
      return false;
    } catch (e) {
      // Em qualquer tela (L6): o Recomeçar fica no topo de todas, e nem todas mostram o erro. Na espera da H305 (o "Pagar com
      // cartão" sem resposta ainda pode chegar à maquininha), a frase diz que está conferindo o cartão e quanto falta (L13).
      const aviso = e instanceof ConferindoOCartao ? e.message : "Não deu para conferir o pagamento agora. Tente de novo. Se você já pagou, espere a senha aqui.";
      setErro(aviso);
      avisar(aviso);
      return false;
    }
  };
  /** Sai do pedido: "Pedido cancelado" (que diz "nada foi cobrado") só sem cartão sem confirmação neste pedido (H303). */
  const sair = async (para: "cancelado" | "descanso") => {
    // Um "Pagar" ainda no caminho (B4 da re-revisão): espera ele acabar. Se a cobrança dele aparecer, ela é encerrada abaixo como
    // qualquer outra (o cartão perguntando à maquininha); se ficar sem resposta, o "Pagar" perdido é resolvido depois.
    // L9: enquanto espera, a tela diz que está conferindo. O cancelamento da cobrança que chegou tarde também conta (B2 a). Só o
    // cartão: o Pix atrasado nunca teve o QR na tela (ninguém paga), e é cancelado quando chega; o Recomeçar segue na hora (H305).
    if (formaRef.current === "cartao") {
      if (pagandoRef.current !== 0) avisarConferindo(true);
      try {
        await pagarEmCursoRef.current;
        await descarteRef.current;
      } finally {
        avisarConferindo(false);
      }
    }
    if (!(await encerrarCobranca())) return;
    const perdido = await resolverOPerdido();
    if (!perdido) return;
    // Por segurança (B6): uma cobrança que apareceu enquanto isso também é encerrada antes de sair (o cartão, na maquininha).
    if (cobrancaRef.current && !(await encerrarCobranca())) return;
    const semConfirmacao = sincronizarSemConfirmacao() || perdido === "sem_confirmacao";
    desconectar("cancelar");
    zerarPedido();
    if (semConfirmacao && para === "cancelado") {
      setFimDoCartao("sem_confirmacao");
      return setTela("cartaoFim");
    }
    setTela(para);
  };
  /**
   * Há alguém no totem agora (um pedido em montagem, ou fora do descanso): a resposta do "Pagar com cartão" que chega depois de o
   * pedido zerar marca o "sem confirmação" (pode ser a mesma pessoa); no descanso vazio, não (B1 e L2 das revisões do PR 696).
   */
  const alguemAli = () => !(telaRef.current === "descanso" && pedidoRef.current.itens.length === 0);
  /** Este toque começou um Pagar de verdade (marcado de forma síncrona, logo depois da checagem abaixo). */
  let comecou = false;
  const pagar = async (forma: FormaDePagar) => {
      const vez = vezRef.current;
      if (!revisao?.podePagar || pagandoRef.current === vez) return;
      comecou = true;
      formaRef.current = forma;
      // Nunca cobrar um valor diferente do último total que a pessoa viu ("O tempo do Pix acabou" não mostra total, e quem espera
      // a cobrança de antes não toca de novo): se mudou, volta ao pedido com o valor novo e o motivo, e ela decide.
      const visto = totalVistoRef.current;
      if (visto && visto.centavos !== revisao.totalCentavos) {
        setEsperandoADeAntes(false);
        // A confirmação já usada (num Pix que não foi pago) sai junto.
        if (pedido.autorizacaoId && !revisao.beneficios?.autorizada) esquecerConfirmacao();
        // A marca lida da fonte agora (L1 da 3ª revisão do PR 696): a revisão pode ter achado um cartão sem confirmação.
        const semConfirmacaoAgora = sincronizarSemConfirmacao();
        setErro(`${visto.comConta && !contaRef.current ? "Sua conta do app saiu deste totem, e o" : "O"} total mudou para ${reais(revisao.totalCentavos)}. Confira o pedido antes de pagar. ${semConfirmacaoAgora ? "Nada foi cobrado nesta tentativa." : "Nada foi cobrado."}`);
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
        // O mesmo total visto nas duas formas (o servidor recusa se não for o dele).
        const c = forma === "cartao" ? await fonte.pagarComCartao(pedido, revisao.totalCentavos, comConta, { alguemAli }) : await fonte.pagarComPix(pedido, revisao.totalCentavos, comConta);
        // O Pix demorou e o cliente recomeçou, voltou ou mudou o pedido (DF10): não aparece, e a cobrança é cancelada (ninguém
        // viu o QR; no cartão, pergunta à maquininha). A rede caiu nesse meio-tempo: a cobrança fica guardada e a tela volta com ela.
        if (vezRef.current !== vez || pedidoRef.current !== pedido || ![...DE_PAGAR, "semrede"].includes(telaRef.current)) {
          // Cancelada, o ponto da troca volta: revisa de novo, para a tela mostrar o saldo certo.
          // No cartão, a fonte decide a marca de "sem confirmação" com quem está ali na hora da resposta (B1 da 2ª revisão do PR 696):
          // um pedido em montagem marca (pode ser a mesma pessoa); o descanso vazio não (a retomada resolve a cobrança).
          descarteRef.current = (ehDoCartao(c) ? fonte.cancelarCartao(c.id, { descarte: { alguemAli } }) : fonte.cancelar(c.id))
            .then(() => undefined, () => undefined)
            .finally(() => {
              setRecusas((n) => n + 1);
              sincronizarSemConfirmacao();
            });
          return;
        }
        setEsperandoADeAntes(false);
        setFimDoCartao(null);
        guardarCobranca(c);
        fonte.mostrada?.(c, pedido.modo);
        setPedidoPago(revisao);
        setFeito({ modo: pedido.modo, nome: pedido.nome, talheres: pedido.talheres });
        if (telaRef.current !== "semrede") setTela(ehDoCartao(c) ? "cartao" : "pix");
      } catch (e) {
        if (vezRef.current !== vez) return;
        if (e instanceof FimDaCobrancaDeAntes) {
          setEsperandoADeAntes(false);
          setErro("");
          return mostrarFimDeAntes(e);
        }
        // O cartão do "Pagar" perdido acabou sem confirmação (B2 da re-revisão): a tela da H303 antes de cobrar de novo.
        if (e instanceof CartaoSemConfirmacao) {
          setEsperandoADeAntes(false);
          setErro("");
          sincronizarSemConfirmacao();
          setFimDoCartao("sem_confirmacao");
          return setTela("cartaoFim");
        }
        const naTelaDePagar = () => DE_PAGAR.includes(telaRef.current);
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
        setErro(e instanceof Error ? e.message : forma === "cartao" ? "Não deu para mandar à maquininha agora. Tente de novo ou pague no caixa." : "Não deu para gerar o Pix agora. Tente de novo ou pague no caixa.");
      } finally {
        if (pagandoRef.current === vez) pagandoRef.current = 0;
        // A porta do Pagar pode ter achado um cartão sem confirmação guardado no aparelho e seguido (L4 da 2ª revisão do PR 696): a
        // marca está na fonte, e a tela passa a saber antes de mostrar o fim (o Pix vencido nunca diz só "Nada foi cobrado.").
        if (vezRef.current === vez) sincronizarSemConfirmacao();
      }
  };
  return {
    // Só o toque que começa um Pagar troca o "Pagar em curso" (B6): o segundo toque, que não faz nada, não apaga a espera do primeiro.
    pagarComPix: () => {
      comecou = false;
      const p = pagar("pix");
      if (comecou) pagarEmCursoRef.current = p;
      return p;
    },
    pagarComCartao: () => {
      comecou = false;
      const p = pagar("cartao");
      if (comecou) pagarEmCursoRef.current = p;
      return p;
    },
    trocarFormaDePagar: async () => {
      if (await encerrarCobranca()) setTela(pedido.itens.length ? "pagamento" : "cancelado");
    },
    // "Cancelar pedido" (Pix) e "Recomeçar" (topo): a mesma coisa.
    cancelarPedido: () => sair("cancelado"),
    // O fim do cartão sem confirmação (T5-2c): o pedido sai, direto para o início, sem "Pedido cancelado" (que diz "nada foi cobrado").
    voltarAoInicio: () => sair("descanso"),
  };
}
