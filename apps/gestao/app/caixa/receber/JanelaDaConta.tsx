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
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { NOME_DA_FORMA, reais, type ContaNoCaixa, type PagamentoDaConta } from "@erp/dominio/caixa";
import type { CobrancaPix, PixNoCaixa } from "@erp/dominio/pix";
import { NOME_DA_SITUACAO_DA_NOTA, SELO_DA_SITUACAO_DA_NOTA } from "@erp/dominio/fiscal";
import { chamar } from "../../chamar";
import { AjudaRecolhida } from "../../Campo";
import { horaNaLoja } from "../../formatar";
import { abrirPapelDaSenha } from "../../imprimir-senha/abrir-papel";
import { JanelaModal } from "../../pecas/JanelaModal";
import { PainelDoPix } from "./PainelDoPix";
import { ClubeNaComanda } from "../../atendimento/novo-pedido/ClubeNaComanda";
import { ContextoDoRodape } from "./rodape-da-gaveta";
import { FormularioDeDesconto } from "./FormularioDeDesconto";
import { FormularioDeDividir } from "./FormularioDeDividir";
import { FormularioDeEstorno } from "./FormularioDeEstorno";
import { FormularioDeReceber } from "./FormularioDeReceber";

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

  // A senha do balcão vem só na leitura da conta (verConta); as contas que voltam do receber, do desconto, da divisão e do
  // estorno não a trazem. Fica guardada à parte: a senha do pedido não muda, e o botão "Imprimir senha" não some.
  const [senha, setSenha] = useState<string | null>(null);
  const recarregar = useCallback(async () => {
    const r = await chamar<ContaNoCaixa>(`/api/caixa/conta?id=${pedidoId}`);
    if (r.ok && r.dados) {
      setConta(r.dados);
      if (r.dados.senha) setSenha(r.dados.senha);
    } else setErro(r.mensagem);
  }, [pedidoId]);
  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  function depois(c: ContaNoCaixa, texto: string) {
    setConta(c);
    if (c.senha) setSenha(c.senha);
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
              {/* A senha do balcão e o papel dela (PR 9 do plano da senha): imprimir de novo não manda nada à cozinha. */}
              {senha && (
                <p className="cx-senha" data-testid="senha-da-conta">
                  <span>
                    Senha <b>{senha}</b>
                  </span>
                  <Botao variante="secundario" data-testid="imprimir-senha" onClick={() => abrirPapelDaSenha(conta.pedidoId)}>
                    Imprimir senha
                  </Botao>
                </p>
              )}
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
                            {horaNaLoja(p.em)}, {p.por}
                            {p.comprovante ? `, comprovante ${p.comprovante}` : ""}
                            {p.estorno ? `. Estornado às ${horaNaLoja(p.estorno.em)} (${p.estorno.motivo}; autorizou ${p.estorno.autorizadoPor})` : ""}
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
