"use client";

/** Receber na conta: a forma, o valor, o troco e o Pix integrado. Passo da gaveta da conta (JanelaDaConta). */
import { useEffect, useId, useState, type FormEvent } from "react";
import { Botao } from "@erp/interface";
import { BANDEIRAS, FORMAS_DA_MAQUININHA, FORMAS_DE_PAGAMENTO, MSG_TURNO_OUTRO, NOME_DA_FORMA, reais, type ContaNoCaixa, type FormaDePagamento } from "@erp/dominio/caixa";
import { usarTurnoDaTela } from "../turno-da-tela";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { QUEM_DIGITA_O_CODIGO_NA_CONTA } from "@erp/dominio/permissoes";
import type { CobrancaPix, PixNoCaixa } from "@erp/dominio/pix";
import { chamar } from "../../chamar";
import { Campo, Selecao } from "../../Campo";
import { reaisNoCampo } from "../../formatar";
import { chamarComRepeticao, novaChave } from "../../atendimento/acoes-do-pedido";
import { NoRodape, usarEnvioUnico } from "./rodape-da-gaveta";

export function FormularioDeReceber({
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
  const [valor, setValor] = useState(reaisNoCampo(cabeNaFatura > 0 ? cabeNaFatura : parte ? Math.min(parte.saldoCentavos, conta.saldoCentavos) : conta.saldoCentavos));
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
  // O turno desta aba (revisão do PR 784): com outro turno aberto agora (outra pessoa entrou em outra aba), o servidor recusa.
  const turnoDaTela = usarTurnoDaTela();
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
    const turno = await turnoDaTela.turnoParaEnviar();
    if (turno === "antiga") {
      setGravando(false);
      return setErro(MSG_TURNO_OUTRO);
    }
    const r = await chamarComRepeticao<ContaNoCaixa>("/api/caixa/receber", {
      pedidoId: conta.pedidoId,
      forma,
      valorCentavos: v,
      ...(forma === "dinheiro" ? { recebidoCentavos: rec } : {}),
      ...(maquininha ? { bandeira, comprovante: comprovante.trim() } : {}),
      ...(pagador ? { pagador } : {}),
      ...(forma === "conta_funcionario" ? { funcionario: { login: funcLogin, senha: funcSenha, ...(funcCodigo.trim() ? { codigo: funcCodigo.trim() } : {}) } } : {}),
      chave,
      ...(turno !== null ? { turno } : {}),
    });
    turnoDaTela.verResposta(r);
    setFuncSenha("");
    setFuncCodigo("");
    setGravando(false);
    // Chave nova só quando o servidor respondeu (gravou ou recusou pela regra). Sem resposta ou erro do
    // servidor, a próxima tentativa usa a mesma chave: se ele tinha gravado, não cobra de novo.
    if (r.ok || (r.status >= 400 && r.status < 500)) setChave(novaChave("caixa-receber"));
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setValor(reaisNoCampo(r.dados.saldoCentavos));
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
      const turno = await turnoDaTela.turnoParaEnviar();
      if (turno === "antiga") return setErro(MSG_TURNO_OUTRO);
      const r = await chamar<CobrancaPix>("/api/caixa/pix", "POST", {
        pedidoId: conta.pedidoId,
        ...(pagador ? { pagador } : {}),
        chave: chavePix,
        ...(turno !== null ? { turno } : {}),
      });
      turnoDaTela.verResposta(r);
      if (r.ok || (r.status >= 400 && r.status < 500)) setChavePix(novaChave("caixa-pix"));
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      aoGerarPix(r.dados);
    });

  const zerada = usarEnvioUnico();
  const quitarZerada = () =>
    zerada.enviar(async () => {
      setErro("");
      const turno = await turnoDaTela.turnoParaEnviar();
      if (turno === "antiga") return setErro(MSG_TURNO_OUTRO);
      const r = await chamar<ContaNoCaixa>("/api/caixa/quitar", "POST", { pedidoId: conta.pedidoId, ...(turno !== null ? { turno } : {}) });
      turnoDaTela.verResposta(r);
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
