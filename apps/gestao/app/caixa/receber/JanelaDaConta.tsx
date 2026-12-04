"use client";

/**
 * A conta de um pedido no caixa (E17 parte 2; decisão 0038): itens, desconto, serviço, pagamentos e o
 * formulário de receber. Pagamento misto: cada pagamento abate o que falta; o que quita marca Pago.
 * Desconto, cortesia e estorno pedem o usuário e a senha do supervisor ou do gerente.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import {
  BANDEIRAS,
  FORMAS_DA_MAQUININHA,
  FORMAS_DE_PAGAMENTO,
  NOME_DA_FORMA,
  reais,
  type ContaNoCaixa,
  type FormaDePagamento,
  type PagamentoDaConta,
} from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { BotaoExemplos, Campo, Selecao } from "../../Campo";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { chamarComRepeticao, novaChave } from "../../atendimento/acoes-do-pedido";

const emTexto = (c: number) => reais(c).replace("R$ ", "");
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function JanelaDaConta({ pedidoId, aoFechar, aoPago }: { pedidoId: number; aoFechar: () => void; aoPago: (texto: string) => void }) {
  const [conta, setConta] = useState<ContaNoCaixa | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [modo, setModo] = useState<"receber" | "desconto" | { estorno: PagamentoDaConta }>("receber");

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
    if (c.quitada && !conta?.quitada) {
      aoPago(c.fechado ? `${c.rotulo}: conta paga e pedido fechado.` : `${c.rotulo}: conta paga. O pedido fecha quando tudo for entregue.`);
      return;
    }
    setAviso(texto);
  }

  return (
    <JanelaModal titulo={conta ? `Conta: ${conta.rotulo}` : "Conta"} sujo={false} aoMexer={() => undefined} aoFechar={aoFechar} data-testid="janela-conta">
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {aviso && <Aviso tipo="sucesso">{aviso}</Aviso>}
      {!conta && !erro && <p>Carregando...</p>}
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
                    {conta.desconto.tipo === "cortesia" ? "Cortesia" : conta.desconto.tipo === "porcento" ? `Desconto de ${conta.desconto.porcento}%` : "Desconto"}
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
              <tr>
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
          {conta.pagamentos.length > 0 && (
            <section aria-labelledby="cx-pagos">
              <h3 id="cx-pagos">Pagamentos</h3>
              <ul className="hor-cats" data-testid="pagamentos">
                {conta.pagamentos.map((p) => (
                  <li key={p.id} className="hor-cats__item">
                    <div className={p.estorno ? "hor-cat hor-cat--inativa" : "hor-cat"}>
                      <span className="hor-cat__nome">
                        {NOME_DA_FORMA[p.forma]}
                        {p.bandeira ? ` ${p.bandeira}` : ""}: {reais(p.valorCentavos)}
                        {p.trocoCentavos > 0 ? `, troco ${reais(p.trocoCentavos)}` : ""}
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
          {typeof modo === "object" ? (
            <FormularioDeEstorno pagamento={modo.estorno} aoMudar={depois} aoVoltar={() => setModo("receber")} />
          ) : conta.quitada ? (
            <Aviso tipo="sucesso">{conta.fechado ? "Conta paga e pedido fechado." : "Conta paga. O pedido fecha sozinho quando tudo for entregue."}</Aviso>
          ) : modo === "receber" ? (
            <FormularioDeReceber conta={conta} aoMudar={depois} aoDesconto={() => setModo("desconto")} />
          ) : (
            <FormularioDeDesconto conta={conta} aoMudar={depois} aoVoltar={() => setModo("receber")} />
          )}
        </>
      )}
    </JanelaModal>
  );
}

function FormularioDeReceber({ conta, aoMudar, aoDesconto }: { conta: ContaNoCaixa; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoDesconto: () => void }) {
  const [forma, setForma] = useState<FormaDePagamento>("dinheiro");
  const [valor, setValor] = useState(emTexto(conta.saldoCentavos));
  const [recebido, setRecebido] = useState("");
  const [bandeira, setBandeira] = useState("");
  const [comprovante, setComprovante] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => novaChave("caixa-receber"));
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
      chave,
    });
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

  async function quitarZerada() {
    setErro("");
    const r = await chamar<ContaNoCaixa>("/api/caixa/quitar", "POST", { pedidoId: conta.pedidoId });
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, "Conta fechada sem valor.");
  }

  if (conta.linhas.length > 0 && conta.saldoCentavos === 0)
    return (
      <div className="cadastros__botoes">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <Botao onClick={() => void quitarZerada()}>Marcar Pago (conta zerada)</Botao>
        <Botao variante="secundario" onClick={aoDesconto}>
          Desconto ou cortesia
        </Botao>
      </div>
    );

  return (
    <form className="hor-form" onSubmit={(e) => void receber(e)} data-testid="receber">
      <h3>Receber</h3>
      <BotaoExemplos />
      <div className="balcao-chips" role="group" aria-label="Forma de pagamento">
        {FORMAS_DE_PAGAMENTO.map((f) => (
          <button key={f} type="button" className="balcao-chip" aria-pressed={forma === f} onClick={() => setForma(f)}>
            {NOME_DA_FORMA[f]}
          </button>
        ))}
      </div>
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
          Troco: <strong>{reais(troco)}</strong>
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
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <div className="cadastros__botoes">
        <Botao type="submit" disabled={gravando} data-testid="confirmar-receber">
          {gravando ? "Recebendo..." : "Receber"}
        </Botao>
        <Botao variante="secundario" onClick={aoDesconto}>
          Desconto ou cortesia
        </Botao>
      </div>
    </form>
  );
}

function Autorizacao({ login, senha, setLogin, setSenha }: { login: string; senha: string; setLogin: (v: string) => void; setSenha: (v: string) => void }) {
  return (
    <fieldset className="cx-autoriza">
      <legend>Quem autoriza (supervisor ou gerente)</legend>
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
  const [tipo, setTipo] = useState<"porcento" | "valor" | "cortesia" | "nenhum">("porcento");
  const [porcento, setPorcento] = useState("");
  const [valor, setValor] = useState("");
  const [itens, setItens] = useState<Record<number, number>>({});
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [chave, setChave] = useState(() => novaChave("caixa-desconto"));

  async function aplicar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const extra: Record<string, unknown> = {};
    if (tipo === "porcento") {
      if (!/^\d{1,3}$/.test(porcento.trim()) || Number(porcento) < 1 || Number(porcento) > 100) return setErro("Porcentagem inteira, de 1 a 100.");
      extra.porcento = Number(porcento);
    } else if (tipo === "valor") {
      const c = centavosDoTexto(valor);
      if (!c) return setErro("Digite o valor do desconto em reais, como 5,00.");
      extra.valorCentavos = c;
    } else if (tipo === "cortesia") {
      const lista = Object.entries(itens)
        .filter(([, q]) => q > 0)
        .map(([itemId, quantidade]) => ({ itemId: Number(itemId), quantidade }));
      if (lista.length === 0) return setErro("Marque os itens da cortesia.");
      extra.itens = lista;
    }
    const r = await chamar<ContaNoCaixa>("/api/caixa/desconto", "POST", { pedidoId: conta.pedidoId, tipo, ...extra, motivo, autorizacao: { login, senha }, chave });
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-desconto"));
    setSenha("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, tipo === "nenhum" ? "Desconto retirado." : "Desconto aplicado.");
  }

  return (
    <form className="hor-form" onSubmit={(e) => void aplicar(e)} data-testid="desconto">
      <h3>Desconto ou cortesia</h3>
      <p className="hor-secao__intro">Um por conta: o novo substitui o anterior.</p>
      <div className="balcao-chips" role="group" aria-label="Tipo de desconto">
        {(
          [
            ["porcento", "Porcentagem"],
            ["valor", "Valor"],
            ["cortesia", "Cortesia de itens"],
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
      <Autorizacao login={login} senha={senha} setLogin={setLogin} setSenha={setSenha} />
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <div className="cadastros__botoes">
        <Botao type="submit">Aplicar</Botao>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
      </div>
    </form>
  );
}

function FormularioDeEstorno({ pagamento, aoMudar, aoVoltar }: { pagamento: PagamentoDaConta; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoVoltar: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");

  async function estornar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const r = await chamar<ContaNoCaixa>("/api/caixa/estorno", "POST", { pagamentoId: pagamento.id, motivo, autorizacao: { login, senha } });
    setSenha("");
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados, `${NOME_DA_FORMA[pagamento.forma]} de ${reais(pagamento.valorCentavos)} estornado.`);
  }

  return (
    <form className="hor-form" onSubmit={(e) => void estornar(e)} data-testid="estorno">
      <h3>
        Estornar {NOME_DA_FORMA[pagamento.forma]} de {reais(pagamento.valorCentavos)}
      </h3>
      <p className="hor-secao__intro">
        {pagamento.forma === "dinheiro" ? "Devolva o dinheiro ao cliente: ele sai da sua gaveta." : "Faça o estorno também na maquininha ou no banco."} O registro do pagamento fica.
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
      <Autorizacao login={login} senha={senha} setLogin={setLogin} setSenha={setSenha} />
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <div className="cadastros__botoes">
        <Botao type="submit">Estornar</Botao>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
      </div>
    </form>
  );
}
