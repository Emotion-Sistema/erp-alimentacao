"use client";

/**
 * A conta de um pedido no caixa (E17 parte 2; decisão 0038): itens, desconto, serviço, pagamentos e o
 * formulário de receber. Pagamento misto: cada pagamento abate o que falta; o que quita marca Pago.
 * Desconto, cortesia e estorno pedem o usuário e a senha do supervisor ou do gerente.
 *
 * Layout novo (decisão 0042, parte 12a): a conta abre na gaveta da lista padrão (no celular, folha de baixo), com o
 * nome e o selo no alto ("Paga" ou "Falta pagar"), a conta em linhas e o "Falta pagar" em destaque. O botão forte de
 * cada passo (Receber, Dividir, Aplicar, Estornar, Marcar Pago) fica no rodapé fixo, sempre à vista; Desconto e Dividir
 * ficam no corpo, como botões claros. A ajuda dos campos fica no "?" (recolhida). Só layout: os mesmos envios.
 *
 * Pix integrado (E19 parte 1, decisão 0043): com o Pix ligado no servidor, a forma Pix ganha "Gerar Pix" (o QR, o
 * copia e cola e a espera do aviso do banco, no PainelDoPix). O Pix manual, conferindo o comprovante, continua.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import {
  BANDEIRAS,
  FORMAS_DA_MAQUININHA,
  FORMAS_DE_PAGAMENTO,
  NOME_DA_FORMA,
  partesPorPagador,
  reais,
  type ContaNoCaixa,
  type FormaDePagamento,
  type PagamentoDaConta,
} from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { QUEM_DIGITA_O_CODIGO_NA_CONTA, QUEM_DIGITA_O_CODIGO_NO_DESCONTO } from "@erp/dominio/permissoes";
import type { CobrancaPix, PixNoCaixa } from "@erp/dominio/pix";
import { NOME_DA_SITUACAO_DA_NOTA, SELO_DA_SITUACAO_DA_NOTA } from "@erp/dominio/fiscal";
import { NOME_DA_IDENTIFICACAO, type ConvenioNoCaixa } from "@erp/dominio/convenios";
import { chamar } from "../../chamar";
import { AjudaRecolhida, Campo, Selecao } from "../../Campo";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { chamarComRepeticao, novaChave } from "../../atendimento/acoes-do-pedido";
import { PedirAoGerente } from "../PedirAoGerente";
import { PainelDoPix } from "./PainelDoPix";
import { ClubeNaComanda } from "../../atendimento/novo-pedido/ClubeNaComanda";
import { ContextoDoRodape, NoRodape, usarEnvioUnico } from "./rodape-da-gaveta";

const emTexto = (c: number) => reais(c).replace("R$ ", "");

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function JanelaDaConta({ pedidoId, aoFechar, aoPago }: { pedidoId: number; aoFechar: () => void; aoPago: (texto: string) => void }) {
  const [conta, setConta] = useState<ContaNoCaixa | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  // Atenção que não é erro (ex.: o banco não respondeu ao cancelar o Pix: pergunte ao cliente).
  const [alerta, setAlerta] = useState("");
  const [modo, setModo] = useState<"receber" | "desconto" | "dividir" | { estorno: PagamentoDaConta } | { pix: CobrancaPix }>("receber");
  const [pagador, setPagador] = useState<string | null>(null);
  // Pix integrado ligado neste servidor? (Sem provedor: só o Pix manual.)
  const [pix, setPix] = useState<PixNoCaixa | null>(null);
  useEffect(() => {
    void chamar<PixNoCaixa>("/api/caixa/pix").then((r) => r.ok && r.dados && setPix(r.dados));
  }, []);

  const recarregar = useCallback(async () => {
    const r = await chamar<ContaNoCaixa>(`/api/caixa/conta?id=${pedidoId}`);
    if (r.ok && r.dados) setConta(r.dados);
    else setErro(r.mensagem);
  }, [pedidoId]);
  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  function depois(c: ContaNoCaixa, texto: string) {
    setConta(c);
    setModo("receber");
    setErro("");
    setAlerta("");
    if (c.quitada && !conta?.quitada) {
      aoPago(c.fechado ? `${c.rotulo}: conta paga e pedido fechado.` : `${c.rotulo}: conta paga. O pedido fecha quando tudo for entregue.`);
      return;
    }
    setAviso(texto);
  }

  const [rodape, setRodape] = useState<HTMLDivElement | null>(null);
  return (
    <JanelaModal
      titulo={conta ? `Conta: ${conta.rotulo}` : "Conta"}
      className="lp-gaveta cx-gaveta cx-gaveta--conta"
      tituloVisivel={
        <>
          <span className="cx-gaveta__olho">Conta</span>
          <span className="cx-gaveta__heroi">
            <span className="cx-gaveta__titulo">{conta ? conta.rotulo : "Carregando..."}</span>
            {conta && (conta.quitada ? <SeloDeSituacao situacao="ok">Paga</SeloDeSituacao> : <SeloDeSituacao situacao="atencao">Falta pagar</SeloDeSituacao>)}
          </span>
        </>
      }
      rodape={<div ref={setRodape} className="cx-rodape" />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-conta"
    >
      <ContextoDoRodape.Provider value={rodape}>
        <AjudaRecolhida>
          {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          {alerta && (
            <Aviso tipo="atencao">
              <span role="status" data-testid="conta-alerta">
                {alerta}
              </span>
            </Aviso>
          )}
          {aviso && (
            <Aviso tipo="sucesso">
              <span role="status">{aviso}</span>
            </Aviso>
          )}
          {!conta && !erro && (
            <div className="lp-estado lp-estado--carregando" aria-busy="true">
              <p>Carregando a conta...</p>
              <span className="lp-esqueleto" aria-hidden="true" />
              <span className="lp-esqueleto" aria-hidden="true" />
            </div>
          )}
          {conta && (
            <>
              <table className="cx-conta" data-testid="itens-da-conta">
                <caption className="ajuda__so-leitor">Itens da conta</caption>
                <tbody>
                  {conta.linhas.map((l) => (
                    <tr key={l.itemId}>
                      <td>
                        {l.quantidade}x {l.produto}
                        {l.cliente ? <small> ({l.cliente})</small> : null}
                      </td>
                      <td>{reais(l.totalCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Itens</th>
                    <td>{reais(conta.itensCentavos)}</td>
                  </tr>
                  {conta.desconto && (
                    <tr>
                      <th scope="row">
                        {conta.desconto.tipo === "cortesia"
                          ? "Cortesia"
                          : conta.desconto.tipo === "convenio"
                            ? `Convênio ${conta.desconto.convenio.empresa} (${conta.desconto.porcento !== null ? `${conta.desconto.porcento}%` : `${reais(conta.desconto.valorFixoCentavos ?? 0)} fixo`})`
                            : conta.desconto.tipo === "funcionario"
                            ? `Desconto de funcionário (${conta.desconto.porcento}%)`
                            : conta.desconto.tipo === "porcento"
                              ? `Desconto de ${conta.desconto.porcento}%`
                              : "Desconto"}
                        <small> ({conta.desconto.motivo}; autorizou {conta.desconto.autorizadoPor})</small>
                      </th>
                      <td>− {reais(conta.desconto.centavos)}</td>
                    </tr>
                  )}
                  {conta.servicoPorcento > 0 && (
                    <tr>
                      <th scope="row">Serviço ({conta.servicoPorcento}%)</th>
                      <td>{reais(conta.servicoCentavos)}</td>
                    </tr>
                  )}
                  <tr>
                    <th scope="row">Total</th>
                    <td data-testid="total-da-conta">
                      <strong>{reais(conta.totalCentavos)}</strong>
                    </td>
                  </tr>
                  {conta.pagoCentavos > 0 && (
                    <tr>
                      <th scope="row">Já pago</th>
                      <td>{reais(conta.pagoCentavos)}</td>
                    </tr>
                  )}
                  <tr className="cx-conta__falta">
                    <th scope="row">Falta pagar</th>
                    <td data-testid="falta-pagar">
                      <strong>{reais(conta.saldoCentavos)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
              {conta.naoEnviados > 0 && (
                <Aviso tipo="atencao">
                  {conta.naoEnviados === 1 ? "Há 1 item marcado que não foi para a cozinha" : `Há ${conta.naoEnviados} itens marcados que não foram para a cozinha`}: não entra na conta. Para
                  fechar, o atendente envia ou tira.
                </Aviso>
              )}
              {/* O Clube na comanda (decisão 0072, parte 5b): o caixa identifica o membro; os pontos entram quando a conta é paga. */}
              {!conta.quitada && !conta.fechado && <ClubeNaComanda pedidoId={conta.pedidoId} itensAbertos={[]} aoMudar={() => undefined} />}
              {conta.pagadores.length > 1 && (
                <section className="cx-parte" aria-labelledby="cx-quem">
                  <h3 id="cx-quem">Quem paga</h3>
                  {conta.divisaoParaRevisar && <Aviso tipo="atencao">Um item mudou depois da divisão: confira e divida de novo.</Aviso>}
                  {conta.pagoSemDonoCentavos > 0 && (
                    <Aviso tipo="atencao">
                      {reais(conta.pagoSemDonoCentavos)} foram pagos sem dizer de quem: a mesa deve {reais(conta.saldoCentavos)} no total. Ajuste a divisão para quem pagou.
                    </Aviso>
                  )}
                  <ul className="hor-cats" data-testid="quem-paga">
                    {conta.pagadores.map((p) => (
                      <li key={p.pagador} className="hor-cats__item">
                        <div className="hor-cat">
                          <span className="hor-cat__nome">
                            <strong>{p.pagador}</strong>: {reais(p.totalCentavos)}
                          </span>
                          <span className="hor-cat__descricao">
                            {p.pagoCentavos > 0 ? `Pagou ${reais(p.pagoCentavos)}. ` : ""}
                            {p.saldoCentavos > 0 ? `Falta ${reais(p.saldoCentavos)}.` : "Parte paga."}
                          </span>
                          {!conta.quitada && p.saldoCentavos > 0 && (
                            <span className="hor-cat__acoes">
                              <Botao variante="secundario" aria-label={`Receber de ${p.pagador}`} onClick={() => (setModo("receber"), setPagador(p.pagador))}>
                                Receber
                              </Botao>
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {conta.pagamentos.length > 0 && (
                <section className="cx-parte" aria-labelledby="cx-pagos">
                  <h3 id="cx-pagos">Pagamentos</h3>
                  <ul className="hor-cats" data-testid="pagamentos">
                    {conta.pagamentos.map((p) => (
                      <li key={p.id} className="hor-cats__item">
                        <div className={p.estorno ? "hor-cat hor-cat--inativa" : "hor-cat"}>
                          <span className="hor-cat__nome">
                            {NOME_DA_FORMA[p.forma]}
                            {p.bandeira ? ` ${p.bandeira}` : ""}: {reais(p.valorCentavos)}
                            {p.trocoCentavos > 0 ? `, troco ${reais(p.trocoCentavos)}` : ""}
                            {p.estorno && (
                              <>
                                {" "}
                                <SeloDeSituacao situacao="inativo">Estornado</SeloDeSituacao>
                              </>
                            )}
                          </span>
                          <span className="hor-cat__descricao">
                            {hora(p.em)}, {p.por}
                            {p.comprovante ? `, comprovante ${p.comprovante}` : ""}
                            {p.estorno ? `. Estornado às ${hora(p.estorno.em)} (${p.estorno.motivo}; autorizou ${p.estorno.autorizadoPor})` : ""}
                          </span>
                          {!p.estorno && !conta.fechado && (
                            <span className="hor-cat__acoes">
                              <Botao variante="secundario" aria-label={`Estornar ${NOME_DA_FORMA[p.forma]} de ${reais(p.valorCentavos)}`} onClick={() => setModo({ estorno: p })}>
                                Estornar
                              </Botao>
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {typeof modo === "object" && "pix" in modo ? (
                <PainelDoPix
                  key={modo.pix.id}
                  inicial={modo.pix}
                  aoVoltar={(avisoDoBanco) => (setModo("receber"), setAlerta(avisoDoBanco ?? ""))}
                  aoPago={async (c) => {
                    const r = await chamar<ContaNoCaixa>(`/api/caixa/conta?id=${pedidoId}`);
                    if (r.ok && r.dados) depois(r.dados, `Pix de ${reais(c.valorCentavos)}${c.pagador ? ` de ${c.pagador}` : ""} recebido (confirmado pelo banco).`);
                  }}
                />
              ) : typeof modo === "object" ? (
                <FormularioDeEstorno pagamento={modo.estorno} aoMudar={depois} aoVoltar={() => setModo("receber")} />
              ) : conta.quitada ? (
                <>
                  <Aviso tipo="sucesso">{conta.fechado ? "Conta paga e pedido fechado." : "Conta paga. O pedido fecha sozinho quando tudo for entregue."}</Aviso>
                  {/* A nota fiscal do pedido (E20, decisão 0048): a situação e o motivo. Reenviar fica em Notas fiscais (H2,
                      18/12/2026: o caixa emite); cancelar é da gerência, que recebe o alerta. */}
                  {conta.notaFiscal && (
                    <p className="cx-nota" data-testid="nota-da-conta">
                      Nota fiscal: <SeloDeSituacao situacao={SELO_DA_SITUACAO_DA_NOTA[conta.notaFiscal.situacao]}>{NOME_DA_SITUACAO_DA_NOTA[conta.notaFiscal.situacao]}</SeloDeSituacao>{" "}
                      {conta.notaFiscal.motivo
                        ? `${conta.notaFiscal.motivo} A gerência foi avisada.${conta.notaFiscal.situacao === "rejeitada" ? " Para reenviar, abra Notas fiscais." : ""}`
                        : conta.notaFiscal.texto}
                    </p>
                  )}
                </>
              ) : modo === "receber" ? (
                <FormularioDeReceber
                  key={pagador ?? ""}
                  conta={conta}
                  pagador={pagador}
                  pix={pix}
                  aoGerarPix={(c) => (setPagador(null), setAviso(""), setModo({ pix: c }))}
                  aoMudar={(c, t) => (setPagador(null), depois(c, t))}
                  aoDesconto={() => setModo("desconto")}
                  aoDividir={() => setModo("dividir")}
                  aoTirarPagador={() => setPagador(null)}
                />
              ) : modo === "dividir" ? (
                <FormularioDeDividir conta={conta} aoMudar={depois} aoVoltar={() => setModo("receber")} />
              ) : (
                <FormularioDeDesconto conta={conta} aoMudar={depois} aoVoltar={() => setModo("receber")} />
              )}
            </>
          )}
        </AjudaRecolhida>
      </ContextoDoRodape.Provider>
    </JanelaModal>
  );
}

function FormularioDeReceber({
  conta,
  pagador,
  pix,
  aoGerarPix,
  aoMudar,
  aoDesconto,
  aoDividir,
  aoTirarPagador,
}: {
  conta: ContaNoCaixa;
  pagador: string | null;
  pix: PixNoCaixa | null;
  aoGerarPix: (c: CobrancaPix) => void;
  aoMudar: (c: ContaNoCaixa, texto: string) => void;
  aoDesconto: () => void;
  aoDividir: () => void;
  aoTirarPagador: () => void;
}) {
  const parte = pagador ? conta.pagadores.find((p) => p.pagador === pagador) : undefined;
  // Convênio pago pela empresa (decisão 0047): a forma "Fatura da empresa" aparece e já vem escolhida, no valor que cabe nela.
  const naFatura = conta.desconto?.tipo === "convenio" && conta.desconto.convenio.quemPaga === "empresa" ? conta.desconto.convenio : null;
  const cabeNaFatura = naFatura ? Math.min(naFatura.faturaDisponivelCentavos, conta.saldoCentavos) : 0;
  const formas = FORMAS_DE_PAGAMENTO.filter((f) => f !== "fatura_empresa" || cabeNaFatura > 0);
  const [forma, setForma] = useState<FormaDePagamento>(cabeNaFatura > 0 ? "fatura_empresa" : "dinheiro");
  const [valor, setValor] = useState(emTexto(cabeNaFatura > 0 ? cabeNaFatura : parte ? Math.min(parte.saldoCentavos, conta.saldoCentavos) : conta.saldoCentavos));
  // Depois de lançar na fatura o que cabia, o resto vai em outra forma.
  useEffect(() => {
    if (forma === "fatura_empresa" && cabeNaFatura === 0) setForma("dinheiro");
  }, [forma, cabeNaFatura]);
  const [recebido, setRecebido] = useState("");
  const [bandeira, setBandeira] = useState("");
  const [comprovante, setComprovante] = useState("");
  const [funcLogin, setFuncLogin] = useState("");
  const [funcSenha, setFuncSenha] = useState("");
  /** Decisão 0041, item 9: o financeiro digita também o código do celular (a senha sozinha não basta). */
  const [funcCodigo, setFuncCodigo] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => novaChave("caixa-receber"));
  const idDoForm = useId();
  const maquininha = FORMAS_DA_MAQUININHA.includes(forma);
  const v = centavosDoTexto(valor);
  const rec = centavosDoTexto(recebido);
  const troco = forma === "dinheiro" && v !== null && rec !== null && rec >= v ? rec - v : null;

  async function receber(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (!v) return setErro("Digite o valor em reais, como 25,90.");
    if (forma === "dinheiro" && (rec === null || rec < v)) return setErro("Digite quanto o cliente deu (igual ou maior do que o valor).");
    if (maquininha && (!bandeira || !comprovante.trim())) return setErro("Escolha a bandeira e digite o número do comprovante da maquininha.");
    setGravando(true);
    const r = await chamarComRepeticao<ContaNoCaixa>("/api/caixa/receber", {
      pedidoId: conta.pedidoId,
      forma,
      valorCentavos: v,
      ...(forma === "dinheiro" ? { recebidoCentavos: rec } : {}),
      ...(maquininha ? { bandeira, comprovante: comprovante.trim() } : {}),
      ...(pagador ? { pagador } : {}),
      ...(forma === "conta_funcionario" ? { funcionario: { login: funcLogin, senha: funcSenha, ...(funcCodigo.trim() ? { codigo: funcCodigo.trim() } : {}) } } : {}),
      chave,
    });
    setFuncSenha("");
    setFuncCodigo("");
    setGravando(false);
    // Chave nova só quando o servidor respondeu (gravou ou recusou pela regra). Sem resposta ou erro do
    // servidor, a próxima tentativa usa a mesma chave: se ele tinha gravado, não cobra de novo.
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-receber"));
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setValor(emTexto(r.dados.saldoCentavos));
    setRecebido("");
    setComprovante("");
    aoMudar(r.dados, `${NOME_DA_FORMA[forma]} de ${reais(v)} recebido${troco ? `. Troco: ${reais(troco)}` : ""}.`);
  }

  // Pix gerado pelo sistema: do que falta (da conta ou da parte de quem paga). Chave nova só depois da resposta.
  const pixGerado = usarEnvioUnico();
  const [chavePix, setChavePix] = useState(() => novaChave("caixa-pix"));
  const comPix = forma === "pix" && pix?.disponivel === true;
  const faltaPix = parte ? Math.min(parte.saldoCentavos, conta.saldoCentavos) : conta.saldoCentavos;
  const gerarPix = () =>
    pixGerado.enviar(async () => {
      setErro("");
      const r = await chamar<CobrancaPix>("/api/caixa/pix", "POST", { pedidoId: conta.pedidoId, ...(pagador ? { pagador } : {}), chave: chavePix });
      if (r.ok || (r.status >= 400 && r.status < 500)) setChavePix(novaChave("caixa-pix"));
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      aoGerarPix(r.dados);
    });

  const zerada = usarEnvioUnico();
  const quitarZerada = () =>
    zerada.enviar(async () => {
      setErro("");
      const r = await chamar<ContaNoCaixa>("/api/caixa/quitar", "POST", { pedidoId: conta.pedidoId });
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      aoMudar(r.dados, "Conta fechada sem valor.");
    });

  if (conta.divisao && !pagador && conta.saldoCentavos > 0)
    return (
      <div className="cx-mais-acoes" data-testid="escolha-quem-paga">
        <p className="hor-secao__intro">A conta está dividida: toque em Receber ao lado de quem vai pagar.</p>
        <Botao variante="secundario" onClick={aoDesconto}>
          Desconto ou cortesia
        </Botao>
        <Botao variante="secundario" onClick={aoDividir} data-testid="dividir">
          Dividir de novo
        </Botao>
      </div>
    );

  if (conta.linhas.length > 0 && conta.saldoCentavos === 0)
    return (
      <div className="cx-mais-acoes">
        <Botao variante="secundario" onClick={aoDesconto}>
          Desconto ou cortesia
        </Botao>
        <NoRodape erro={erro}>
          <Botao onClick={() => void quitarZerada()} disabled={zerada.ocupado} data-testid="marcar-pago-zerada">
            {zerada.ocupado ? "Marcando..." : "Marcar Pago (conta zerada)"}
          </Botao>
        </NoRodape>
      </div>
    );

  return (
    <form id={idDoForm} className="hor-form cx-parte" onSubmit={(e) => void receber(e)} data-testid="receber">
      <div className="cx-mais-acoes">
        <Botao variante="secundario" onClick={aoDesconto}>
          Desconto ou cortesia
        </Botao>
        <Botao variante="secundario" onClick={aoDividir} data-testid="dividir">
          Dividir a conta
        </Botao>
      </div>
      <h3>{pagador ? `Receber de ${pagador}` : "Receber"}</h3>
      {pagador && (
        <button type="button" className="np-item__link" onClick={aoTirarPagador}>
          Receber da mesa toda
        </button>
      )}
      <div className="balcao-chips cx-formas" role="group" aria-label="Forma de pagamento">
        {formas.map((f) => (
          <button key={f} type="button" className="balcao-chip" aria-pressed={forma === f} onClick={() => setForma(f)}>
            {NOME_DA_FORMA[f]}
          </button>
        ))}
      </div>
      {forma === "fatura_empresa" && naFatura && (
        <p className="cx-nota" data-testid="fatura-explica">
          Vai para a fatura de {naFatura.empresa} no fim do mês ({naFatura.pessoa}). Cabem {reais(cabeNaFatura)}: os itens do convênio com o desconto. O resto, se houver, a pessoa paga na
          hora.
        </p>
      )}
      {comPix && (
        <p className="cx-nota" data-testid="pix-explica">
          Gerar Pix: o cliente lê o QR Code e a confirmação do banco chega sozinha, no valor do que falta ({reais(faltaPix)}). Para receber à mão, confira o
          comprovante do cliente e toque em Receber.
        </p>
      )}
      <Campo
        rotulo="Valor a pagar nesta forma (R$)"
        explicacao="Já vem com o que falta. Para pagar parte em cada forma, diminua."
        exemplo="Conta de 80,00: 50,00 no Pix e depois 30,00 no cartão."
        inputMode="decimal"
        required
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        data-testid="valor-pagar"
      />
      {forma === "dinheiro" && (
        <Campo
          rotulo="O cliente deu (R$)"
          explicacao="Quanto o cliente entregou em dinheiro. O sistema calcula o troco."
          exemplo="Conta de 37,50 e o cliente deu 50,00: troco de 12,50."
          inputMode="decimal"
          required
          value={recebido}
          onChange={(e) => setRecebido(e.target.value)}
          data-testid="valor-recebido"
        />
      )}
      {troco !== null && (
        <p className="cx-troco" data-testid="troco">
          <span>Troco:</span> <strong>{reais(troco)}</strong>
        </p>
      )}
      {maquininha && (
        <>
          <Selecao
            rotulo="Bandeira"
            explicacao="A bandeira que aparece no comprovante da maquininha."
            exemplo="Visa, Mastercard, Elo, Alelo."
            opcoes={[{ valor: "", texto: "Escolha" }, ...BANDEIRAS.map((b) => ({ valor: b, texto: b }))]}
            value={bandeira}
            onChange={(e) => setBandeira(e.target.value)}
            data-testid="bandeira"
          />
          <Campo
            rotulo="Número do comprovante"
            explicacao="O número de autorização impresso no comprovante (de 4 a 40 letras ou números)."
            exemplo="NSU 123456 ou AUT 0A1B2C."
            maxLength={40}
            required
            value={comprovante}
            onChange={(e) => setComprovante(e.target.value)}
            data-testid="comprovante"
          />
        </>
      )}
      {forma === "conta_funcionario" && (
        <fieldset className="cx-autoriza">
          <legend>O funcionário se identifica (o valor vai para a conta dele)</legend>
          <Campo rotulo="Usuário do funcionário" explicacao="O próprio funcionário digita, na sua frente." exemplo="maria.atendente" autoComplete="off" required value={funcLogin} onChange={(e) => setFuncLogin(e.target.value)} data-testid="login-funcionario" />
          <Campo rotulo="Senha do funcionário" explicacao="A senha não fica guardada neste aparelho." exemplo="A senha de entrar no sistema." type="password" autoComplete="off" required value={funcSenha} onChange={(e) => setFuncSenha(e.target.value)} data-testid="senha-funcionario" />
          <Campo
            rotulo={`Código do celular (só ${QUEM_DIGITA_O_CODIGO_NA_CONTA})`}
            explicacao="Os 6 números do aplicativo autenticador da pessoa. Os outros cargos deixam em branco. O contador externo não tem conta de funcionário."
            exemplo="482913"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={funcCodigo}
            onChange={(e) => setFuncCodigo(e.target.value.replace(/\D/g, ""))}
            data-testid="codigo-autenticador-conta"
          />
        </fieldset>
      )}
      <NoRodape erro={erro}>
        <Botao type="submit" form={idDoForm} variante={comPix ? "secundario" : "primario"} disabled={gravando || pixGerado.ocupado} data-testid="confirmar-receber">
          {gravando ? "Recebendo..." : "Receber"}
        </Botao>
        {comPix && (
          <Botao onClick={() => void gerarPix()} disabled={gravando || pixGerado.ocupado} data-testid="gerar-pix">
            {pixGerado.ocupado ? "Gerando..." : "Gerar Pix"}
          </Botao>
        )}
      </NoRodape>
    </form>
  );
}

/**
 * Dividir (RC-20 §5b): a conta inteira em partes iguais entre as pessoas da lista, ou cada item entre
 * quem o caixa marcar (partes iguais). Por porcentagem ou valor: o servidor aceita; a tela mostra a
 * divisão em partes iguais (o caso do dia a dia).
 */
function FormularioDeDividir({ conta, aoMudar, aoVoltar }: { conta: ContaNoCaixa; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoVoltar: () => void }) {
  const iniciais = conta.pagadores.map((p) => p.pagador).filter((p) => p !== "Mesa");
  const [pessoas, setPessoas] = useState<string[]>(iniciais.length >= 2 ? iniciais : ["Pessoa 1", "Pessoa 2"]);
  const [novo, setNovo] = useState("");
  const [modo, setModo] = useState<"iguais" | "itens">("iguais");
  const [porItem, setPorItem] = useState<Record<number, string[]>>(() =>
    Object.fromEntries(conta.linhas.map((l) => [l.itemId, l.cliente && l.cliente !== "Mesa" ? [l.cliente] : []])),
  );
  const [erro, setErro] = useState("");
  const [chave, setChave] = useState(() => novaChave("caixa-dividir"));
  const idDoForm = useId();

  /** As regras como estão na tela (para a prévia; incompletas ficam de fora). */
  function regrasDaTela(): { itemId: number | null; modo: "iguais"; pagadores: string[]; pesos: null }[] {
    if (pessoas.length === 0) return [];
    if (modo === "iguais") return [{ itemId: null, modo: "iguais", pagadores: pessoas, pesos: null }];
    return conta.linhas
      .map((l) => ({ itemId: l.itemId, modo: "iguais" as const, pagadores: pessoas.filter((p) => (porItem[l.itemId] ?? []).includes(p)), pesos: null }))
      .filter((r) => r.pagadores.length > 0);
  }

  function acrescentar() {
    const n = novo.trim();
    if (!n || pessoas.some((p) => p.toLowerCase() === n.toLowerCase())) return;
    setPessoas([...pessoas, n]);
    setNovo("");
  }

  async function dividir(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (pessoas.length < 1) return setErro("Diga quem paga.");
    let regras: { itemId: number | null; modo: "iguais"; pagadores: string[]; pesos: null }[];
    if (modo === "iguais") regras = [{ itemId: null, modo: "iguais", pagadores: pessoas, pesos: null }];
    else {
      const faltando = conta.linhas.find((l) => pessoas.filter((p) => (porItem[l.itemId] ?? []).includes(p)).length === 0);
      if (faltando) return setErro(`Marque quem paga ${faltando.produto}.`);
      regras = conta.linhas.map((l) => ({ itemId: l.itemId, modo: "iguais", pagadores: pessoas.filter((p) => (porItem[l.itemId] ?? []).includes(p)), pesos: null }));
    }
    const r = await chamar<ContaNoCaixa>("/api/caixa/dividir", "POST", { pedidoId: conta.pedidoId, regras, chave });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-dividir"));
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, "Conta dividida.");
  }

  return (
    <form id={idDoForm} className="hor-form cx-parte" onSubmit={(e) => void dividir(e)} data-testid="formulario-dividir">
      <h3>Dividir a conta</h3>
      <p className="hor-secao__intro">Os centavos que sobram vão um de cada vez para os primeiros da lista. Quem já pagou não fica com parte menor.</p>
      <div className="balcao-chips" role="group" aria-label="Como dividir">
        <button type="button" className="balcao-chip" aria-pressed={modo === "iguais"} onClick={() => setModo("iguais")}>
          A conta em partes iguais
        </button>
        <button type="button" className="balcao-chip" aria-pressed={modo === "itens"} onClick={() => setModo("itens")}>
          Cada item entre quem consumiu
        </button>
      </div>
      <ul className="cx-lista" data-testid="pessoas">
        {pessoas.map((p) => (
          <li key={p}>
            {p}{" "}
            <button type="button" className="np-item__link" aria-label={`Tirar ${p}`} onClick={() => setPessoas(pessoas.filter((x) => x !== p))}>
              Tirar
            </button>
          </li>
        ))}
      </ul>
      <Campo
        rotulo="Acrescentar pessoa"
        explicacao="Um nome para cada pessoa que vai pagar."
        exemplo="Ana"
        maxLength={40}
        value={novo}
        onChange={(e) => setNovo(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            acrescentar();
          }
        }}
        data-testid="nova-pessoa"
      />
      <Botao variante="secundario" onClick={acrescentar}>
        Acrescentar
      </Botao>
      {modo === "itens" && (
        <table className="cx-conta" data-testid="dividir-itens">
          <tbody>
            {conta.linhas.map((l) => (
              <tr key={l.itemId}>
                <td>
                  {l.quantidade}x {l.produto} ({reais(l.totalCentavos)})
                </td>
                <td>
                  {pessoas.map((p) => (
                    <label key={p} className="cx-marca">
                      <input
                        type="checkbox"
                        checked={(porItem[l.itemId] ?? []).includes(p)}
                        onChange={(e) =>
                          setPorItem({ ...porItem, [l.itemId]: e.target.checked ? [...(porItem[l.itemId] ?? []), p] : (porItem[l.itemId] ?? []).filter((x) => x !== p) })
                        }
                      />{" "}
                      {p}
                    </label>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Previa conta={conta} regras={regrasDaTela()} />
      <NoRodape erro={erro}>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
        <Botao type="submit" form={idDoForm} data-testid="confirmar-dividir">
          Dividir
        </Botao>
      </NoRodape>
    </form>
  );
}

function Autorizacao({ login, senha, setLogin, setSenha }: { login: string; senha: string; setLogin: (v: string) => void; setSenha: (v: string) => void }) {
  return (
    <fieldset className="cx-autoriza">
      <legend>Ou quem está ao lado autoriza (supervisor ou gerente)</legend>
      <Campo
        rotulo="Usuário de quem autoriza"
        explicacao="A pessoa digita o próprio usuário e a senha aqui, na sua frente."
        exemplo="maria.supervisora"
        autoComplete="off"
        required
        value={login}
        onChange={(e) => setLogin(e.target.value)}
        data-testid="login-autoriza"
      />
      <Campo
        rotulo="Senha de quem autoriza"
        explicacao="A senha não fica guardada neste aparelho."
        exemplo="A senha de entrar no sistema."
        type="password"
        autoComplete="off"
        required
        value={senha}
        onChange={(e) => setSenha(e.target.value)}
        data-testid="senha-autoriza"
      />
    </fieldset>
  );
}

function FormularioDeDesconto({ conta, aoMudar, aoVoltar }: { conta: ContaNoCaixa; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoVoltar: () => void }) {
  const [tipo, setTipo] = useState<"porcento" | "valor" | "cortesia" | "nenhum" | "funcionario" | "convenio">("porcento");
  const [convenios, setConvenios] = useState<ConvenioNoCaixa[] | null>(null);
  const [convenioId, setConvenioId] = useState("");
  const [quem, setQuem] = useState("");
  /** Itens da pessoa do convênio (itemId -> quantidade). */
  const [daPessoa, setDaPessoa] = useState<Record<number, number>>({});
  const [porcento, setPorcento] = useState("");
  const [valor, setValor] = useState("");
  const [itens, setItens] = useState<Record<number, number>>({});
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  /** Decisão 0062: quem entra com o código do celular (CARGOS_COM_SEGUNDO_FATOR) digita também o código (a senha sozinha não basta). */
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState("");
  const [chave, setChave] = useState(() => novaChave("caixa-desconto"));
  const idDoForm = useId();
  const envio = usarEnvioUnico();

  /** O que o desconto leva (o mesmo que o pedido pelo celular leva): erro em texto se faltar algo. */
  function extraDoDesconto(): Record<string, unknown> | string {
    const extra: Record<string, unknown> = {};
    if (tipo === "porcento") {
      if (!/^\d{1,3}$/.test(porcento.trim()) || Number(porcento) < 1 || Number(porcento) > 100) return "Porcentagem inteira, de 1 a 100.";
      extra.porcento = Number(porcento);
    } else if (tipo === "valor") {
      const c = centavosDoTexto(valor);
      if (!c) return "Digite o valor do desconto em reais, como 5,00.";
      extra.valorCentavos = c;
    } else if (tipo === "cortesia") {
      const lista = Object.entries(itens)
        .filter(([, q]) => q > 0)
        .map(([itemId, quantidade]) => ({ itemId: Number(itemId), quantidade }));
      if (lista.length === 0) return "Marque os itens da cortesia.";
      extra.itens = lista;
    }
    return extra;
  }
  const extraAgora = tipo === "funcionario" || tipo === "convenio" ? "" : extraDoDesconto();
  useEffect(() => {
    if (tipo !== "convenio" || convenios) return;
    void chamar<ConvenioNoCaixa[]>("/api/caixa/convenios").then((r) => {
      if (r.ok && r.dados) {
        setConvenios(r.dados);
        if (r.dados.length === 1) setConvenioId(String(r.dados[0]!.id));
      } else setErro(r.mensagem);
    });
  }, [tipo, convenios]);
  const convenio = convenios?.find((c) => String(c.id) === convenioId) ?? null;
  // Os itens que valem no convênio escolhido; com um só (uma unidade), ele já vem marcado (B1 da revisão da 0047).
  const valemNoConvenio = convenio ? conta.linhas.filter((l) => convenio.categorias === null || convenio.categorias.includes(l.categoriaId ?? -1)) : [];
  useEffect(() => {
    setDaPessoa(valemNoConvenio.length === 1 && valemNoConvenio[0]!.quantidade === 1 ? { [valemNoConvenio[0]!.itemId]: 1 } : {});
  }, [convenioId]);
  const contextoDoCelular = typeof extraAgora === "string" ? null : { operacao: `desconto_${tipo}`, pedidoId: conta.pedidoId, ...extraAgora };

  async function aplicar(e: FormEvent) {
    e.preventDefault();
    if (tipo === "convenio") return envio.enviar(() => aplicarConvenio());
    await enviar({ login, senha });
  }

  /** Convênio (decisão 0047): a pessoa se identifica e o servidor confere tudo e calcula (vale o maior). */
  async function aplicarConvenio() {
    setErro("");
    if (!convenio) return setErro("Escolha a empresa do convênio.");
    if (!quem.trim()) return setErro(`Digite ${convenio.identificacao === "cpf" ? "o CPF" : convenio.identificacao === "codigo" ? "o código" : "o nome completo"} da pessoa.`);
    const identificacao = convenio.identificacao === "cpf" ? { cpf: quem } : convenio.identificacao === "codigo" ? { codigo: quem } : { nome: quem };
    const itens = Object.entries(daPessoa)
      .filter(([, q]) => q > 0)
      .map(([itemId, quantidade]) => ({ itemId: Number(itemId), quantidade }));
    if (itens.length === 0) return setErro("Marque os itens da pessoa do convênio (só a compra dela entra).");
    const r = await chamar<ContaNoCaixa & { limiteTexto: string | null }>("/api/caixa/convenio", "POST", { pedidoId: conta.pedidoId, convenioId: convenio.id, identificacao, itens, chave });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-desconto"));
    setQuem("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, `Convênio de ${convenio.empresa} aplicado.${r.dados.limiteTexto ? ` ${r.dados.limiteTexto}` : ""}`);
  }

  const enviar = (autorizacao: { login: string; senha: string } | { autorizacaoId: number }) => envio.enviar(() => enviarDesconto(autorizacao));
  async function enviarDesconto(autorizacao: { login: string; senha: string } | { autorizacaoId: number }) {
    setErro("");
    const extra = extraDoDesconto();
    if (typeof extra === "string") return setErro(extra);
    const r =
      tipo === "funcionario"
        ? await chamar<ContaNoCaixa>("/api/caixa/desconto-funcionario", "POST", {
            pedidoId: conta.pedidoId,
            identificacao: { login, senha, ...(codigo.trim() ? { codigo: codigo.trim() } : {}) },
            chave,
          })
        : await chamar<ContaNoCaixa>("/api/caixa/desconto", "POST", { pedidoId: conta.pedidoId, tipo, ...extra, motivo, autorizacao, chave });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-desconto"));
    setSenha("");
    setCodigo("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, tipo === "nenhum" ? "Desconto retirado." : tipo === "funcionario" ? "Desconto de funcionário aplicado." : "Desconto aplicado.");
  }

  return (
    <form id={idDoForm} className="hor-form cx-parte" onSubmit={(e) => void aplicar(e)} data-testid="desconto">
      <h3>Desconto ou cortesia</h3>
      <p className="hor-secao__intro">Um por conta: o novo substitui o anterior.</p>
      <div className="balcao-chips" role="group" aria-label="Tipo de desconto">
        {(
          [
            ["porcento", "Porcentagem"],
            ["valor", "Valor"],
            ["cortesia", "Cortesia de itens"],
            ["funcionario", "Funcionário"],
            ["convenio", "Convênio"],
            ...(conta.desconto ? [["nenhum", "Tirar o desconto"]] : []),
          ] as [typeof tipo, string][]
        ).map(([t, texto]) => (
          <button key={t} type="button" className="balcao-chip" aria-pressed={tipo === t} onClick={() => setTipo(t)}>
            {texto}
          </button>
        ))}
      </div>
      {tipo === "porcento" && (
        <Campo rotulo="Porcentagem (%)" explicacao="Sobre os itens da conta." exemplo="10" inputMode="numeric" maxLength={3} value={porcento} onChange={(e) => setPorcento(e.target.value)} data-testid="porcento" />
      )}
      {tipo === "valor" && (
        <Campo rotulo="Valor do desconto (R$)" explicacao="Sai do valor dos itens." exemplo="5,00" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} data-testid="valor-desconto" />
      )}
      {tipo === "cortesia" && (
        <ul className="cx-lista" data-testid="itens-cortesia">
          {conta.linhas.map((l) => (
            <li key={l.itemId}>
              <label>
                <input
                  type="checkbox"
                  checked={(itens[l.itemId] ?? 0) > 0}
                  onChange={(e) => setItens({ ...itens, [l.itemId]: e.target.checked ? l.quantidade : 0 })}
                />{" "}
                {l.quantidade}x {l.produto} ({reais(l.totalCentavos)})
              </label>
            </li>
          ))}
        </ul>
      )}
      {tipo === "convenio" ? (
        <fieldset className="cx-autoriza" data-testid="convenio">
          <legend>A pessoa se identifica (o servidor confere a lista, o dia, o horário e o limite; vale o maior)</legend>
          {!convenios ? (
            <p className="cx-nota">Carregando os convênios...</p>
          ) : convenios.length === 0 ? (
            <p className="cx-nota">Nenhum convênio vigente. Os sócios cadastram em Convênios de empresas.</p>
          ) : (
            <>
              <Selecao
                rotulo="Empresa"
                explicacao="O convênio da empresa onde a pessoa trabalha."
                exemplo="Construtora Horizonte"
                opcoes={[{ valor: "", texto: "Escolha" }, ...convenios.map((c) => ({ valor: String(c.id), texto: c.empresa }))]}
                value={convenioId}
                onChange={(e) => setConvenioId(e.target.value)}
                data-testid="convenio-empresa"
              />
              {convenio && (
                <>
                  <p className="cx-nota" data-testid="convenio-regra">
                    {convenio.descontoTexto}; {convenio.quemPaga === "empresa" ? "a empresa paga na fatura do mês" : "a pessoa paga na hora"}; {convenio.limiteTexto.toLowerCase()}.
                  </p>
                  {convenio.foraAgora && (
                    <Aviso tipo="atencao">
                      <span data-testid="convenio-fora">{convenio.foraAgora}</span>
                    </Aviso>
                  )}
                  <fieldset className="cx-autoriza" data-testid="itens-do-convenio">
                    <legend>Itens de quem se identifica (o convênio vale só para eles)</legend>
                    {valemNoConvenio.length === 0 ? (
                      <p className="cx-nota">Nenhum item desta conta está no convênio.</p>
                    ) : (
                      <ul className="cx-lista">
                        {valemNoConvenio.map((l) => (
                          <li key={l.itemId}>
                            <label>
                              <input
                                type="checkbox"
                                checked={(daPessoa[l.itemId] ?? 0) > 0}
                                onChange={(e) => setDaPessoa({ ...daPessoa, [l.itemId]: e.target.checked ? 1 : 0 })}
                              />{" "}
                              {l.produto} ({reais(l.unitarioCentavos)} cada)
                            </label>
                            {l.quantidade > 1 && (daPessoa[l.itemId] ?? 0) > 0 && (
                              <Campo
                                rotulo={`Quantos de ${l.produto} são dela (de ${l.quantidade})`}
                                explicacao="Só o que é da pessoa do convênio."
                                exemplo="1"
                                inputMode="numeric"
                                maxLength={2}
                                value={String(daPessoa[l.itemId] ?? 1)}
                                onChange={(e) => setDaPessoa({ ...daPessoa, [l.itemId]: Math.max(0, Math.min(l.quantidade, Number(e.target.value.replace(/\D/g, "")) || 0)) })}
                              />
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </fieldset>
                  <Campo
                    rotulo={NOME_DA_IDENTIFICACAO[convenio.identificacao]}
                    explicacao={convenio.identificacao === "lista" ? "O nome completo, como está na lista da empresa." : "A própria pessoa diz ou mostra. Não fica guardado neste aparelho."}
                    exemplo={convenio.identificacao === "cpf" ? "529.982.247-25" : convenio.identificacao === "codigo" ? "CR-0042" : "Maria Aparecida Souza"}
                    inputMode={convenio.identificacao === "cpf" ? "numeric" : "text"}
                    autoComplete="off"
                    maxLength={convenio.identificacao === "lista" ? 120 : 40}
                    value={quem}
                    onChange={(e) => setQuem(e.target.value)}
                    data-testid="convenio-identificacao"
                  />
                </>
              )}
            </>
          )}
        </fieldset>
      ) : tipo === "funcionario" ? (
        <fieldset className="cx-autoriza">
          <legend>O próprio funcionário se identifica (o servidor calcula o desconto; vale o maior)</legend>
          <Campo rotulo="Usuário do funcionário" explicacao="Ninguém aplica na própria compra: outro caixa lança." exemplo="maria.atendente" autoComplete="off" required value={login} onChange={(e) => setLogin(e.target.value)} data-testid="login-autoriza" />
          <Campo rotulo="Senha do funcionário" explicacao="A senha não fica guardada neste aparelho." exemplo="A senha de entrar no sistema." type="password" autoComplete="off" required value={senha} onChange={(e) => setSenha(e.target.value)} data-testid="senha-autoriza" />
          <Campo
            rotulo="Código do celular (só quem entra com ele)"
            explicacao={`Os 6 números do aplicativo autenticador da pessoa (${QUEM_DIGITA_O_CODIGO_NO_DESCONTO}). Os outros cargos deixam em branco. Quem tem o desconto é a gerência que escolhe, no cadastro de funcionários. O contador externo não tem desconto.`}
            exemplo="482913"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
            data-testid="codigo-autenticador-funcionario"
          />
        </fieldset>
      ) : (
        <>
          <Campo
            rotulo="Motivo"
            explicacao="Por que a casa dá o desconto ou a cortesia."
            exemplo="Pedido demorou; aniversário do cliente."
            required
            maxLength={200}
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            data-testid="motivo-desconto"
          />
          <PedirAoGerente contexto={contextoDoCelular} falta={motivo.trim().length < 3 ? "Escreva o motivo antes de pedir." : undefined} aoAprovar={(id) => void enviar({ autorizacaoId: id })} />
          <Autorizacao login={login} senha={senha} setLogin={setLogin} setSenha={setSenha} />
        </>
      )}
      <NoRodape erro={erro}>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
        <Botao type="submit" form={idDoForm} disabled={envio.ocupado} data-testid="aplicar-desconto">
          {envio.ocupado ? "Aplicando..." : "Aplicar"}
        </Botao>
      </NoRodape>
    </form>
  );
}

function FormularioDeEstorno({ pagamento, aoMudar, aoVoltar }: { pagamento: PagamentoDaConta; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoVoltar: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const idDoForm = useId();
  const envio = usarEnvioUnico();

  async function estornar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    await enviar({ login, senha });
  }

  const enviar = (autorizacao: { login: string; senha: string } | { autorizacaoId: number }) =>
    envio.enviar(async () => {
      setErro("");
      const r = await chamar<ContaNoCaixa>("/api/caixa/estorno", "POST", { pagamentoId: pagamento.id, motivo, autorizacao });
      setSenha("");
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      aoMudar(r.dados, `${NOME_DA_FORMA[pagamento.forma]} de ${reais(pagamento.valorCentavos)} estornado.`);
    });

  return (
    <form id={idDoForm} className="hor-form cx-parte" onSubmit={(e) => void estornar(e)} data-testid="estorno">
      <h3>
        Estornar {NOME_DA_FORMA[pagamento.forma]} de {reais(pagamento.valorCentavos)}
      </h3>
      <p className="hor-secao__intro" data-testid="estorno-explica">
        {pagamento.forma === "dinheiro"
          ? "Devolva o dinheiro ao cliente: ele sai da sua gaveta."
          : pagamento.doBanco
            ? "Este Pix foi confirmado pelo banco: estornar aqui só desfaz o Pago no sistema. A devolução do dinheiro ao cliente é feita no banco (por enquanto, à mão)."
            : "Faça o estorno também na maquininha ou no banco."}{" "}
        O registro do pagamento fica.
      </p>
      <Campo
        rotulo="Motivo"
        explicacao="Por que o pagamento é desfeito."
        exemplo="Cliente pagou no cartão errado."
        required
        maxLength={200}
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        data-testid="motivo-estorno"
      />
      <PedirAoGerente contexto={{ operacao: "estorno", pagamentoId: pagamento.id }} falta={motivo.trim().length < 3 ? "Escreva o motivo antes de pedir." : undefined} aoAprovar={(id) => void enviar({ autorizacaoId: id })} />
      <Autorizacao login={login} senha={senha} setLogin={setLogin} setSenha={setSenha} />
      <NoRodape erro={erro}>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
        <Botao type="submit" form={idDoForm} disabled={envio.ocupado} data-testid="confirmar-estorno">
          {envio.ocupado ? "Estornando..." : "Estornar"}
        </Botao>
      </NoRodape>
    </form>
  );
}

/** Cada parte antes de confirmar (RC-20 §5b), pela mesma conta do servidor. */
function Previa({ conta, regras }: { conta: ContaNoCaixa; regras: { itemId: number | null; modo: "iguais"; pagadores: string[]; pesos: null }[] }) {
  if (regras.length === 0) return null;
  const r = partesPorPagador(conta.linhas, regras, conta.desconto?.centavos ?? 0, conta.servicoCentavos, conta.pagamentos);
  return (
    <div className="cx-previa" data-testid="previa-divisao" aria-live="polite">
      <strong>Fica assim:</strong>{" "}
      {r.pagadores.map((p, i) => (
        <span key={p.pagador}>
          {i > 0 ? "; " : ""}
          {p.pagador} {reais(p.totalCentavos)}
        </span>
      ))}
    </div>
  );
}
