"use client";

/**
 * Pix gerado pelo sistema (E19 parte 1; decisão 0043), dentro da gaveta da conta: o QR Code, o "copia e cola", o
 * valor, o tempo que falta e "Esperando o pagamento…". A tela consulta o servidor a cada 2 segundos (sem recarregar
 * a página) e vira "Pago" sozinha quando o aviso do banco chega. "Gerar outro" troca o Pix (o anterior é cancelado);
 * "Receber de outro jeito" cancela e volta ao Receber. Com o provedor de simulação (homologação e testes), um botão
 * discreto "Simular pagamento (teste)" faz o papel do cliente.
 */
import { useEffect, useRef, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { MSG_TURNO_OUTRO, reais } from "@erp/dominio/caixa";
import { usarTurnoDaTela } from "../turno-da-tela";
import { textoDoFimPix, type CobrancaPix } from "@erp/dominio/pix";
import { chamar } from "../../chamar";
import { novaChave } from "../../atendimento/acoes-do-pedido";
import { NoRodape, usarEnvioUnico } from "./rodape-da-gaveta";

const CONSULTA_A_CADA_MS = 2000;

function tempo(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function PainelDoPix({ inicial, aoPago, aoVoltar }: { inicial: CobrancaPix; aoPago: (c: CobrancaPix) => void; aoVoltar: (aviso?: string) => void }) {
  const [c, setC] = useState(inicial);
  // "O banco não respondeu: pergunte ao cliente" (fica à vista até a próxima ação).
  const [avisoDoBanco, setAvisoDoBanco] = useState(inicial.aviso ?? "");
  const [erro, setErro] = useState("");
  const [copiado, setCopiado] = useState(false);
  const [agora, setAgora] = useState(() => Date.now());
  // Diferença entre o relógio do servidor e o do aparelho (o tempo que falta é o do servidor).
  const desvio = useRef(Date.parse(inicial.agora) - Date.now());
  const pagoAvisado = useRef(false);
  const aoPagoRef = useRef(aoPago);
  useEffect(() => {
    aoPagoRef.current = aoPago;
  }, [aoPago]);
  const envio = usarEnvioUnico();

  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Consulta curta enquanto espera: vira "Pago" sozinha.
  useEffect(() => {
    if (c.estado !== "aguardando") return;
    let vivo = true;
    const t = setInterval(async () => {
      const r = await chamar<CobrancaPix>(`/api/caixa/pix?id=${c.id}`);
      if (!vivo || !r.ok || !r.dados) return;
      const novo = r.dados;
      desvio.current = Date.parse(novo.agora) - Date.now();
      setC((antes) => (antes.id === novo.id ? { ...novo, qrSvg: novo.qrSvg ?? antes.qrSvg } : antes));
    }, CONSULTA_A_CADA_MS);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [c.id, c.estado]);

  useEffect(() => {
    if (c.estado === "paga" && !pagoAvisado.current) {
      pagoAvisado.current = true;
      aoPagoRef.current(c);
    }
  }, [c]);

  const restante = Date.parse(c.expiraEm) - (agora + desvio.current);
  const esperando = c.estado === "aguardando";
  const venceu = esperando && restante <= 0;

  const turnoDaTela = usarTurnoDaTela();
  const gerarOutro = () =>
    envio.enviar(async () => {
      setErro("");
      // O turno desta aba, como no receber (revisão do PR 784).
      const turno = await turnoDaTela.turnoParaEnviar();
      if (turno === "antiga") return setErro(MSG_TURNO_OUTRO);
      const r = await chamar<CobrancaPix>("/api/caixa/pix", "POST", {
        pedidoId: c.pedidoId,
        ...(c.pagador ? { pagador: c.pagador } : {}),
        chave: novaChave("caixa-pix"),
        ...(turno !== null ? { turno } : {}),
      });
      turnoDaTela.verResposta(r);
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      desvio.current = Date.parse(r.dados.agora) - Date.now();
      setCopiado(false);
      setAvisoDoBanco(r.dados.aviso ?? "");
      setC(r.dados);
    });
  const outroJeito = () =>
    envio.enviar(async () => {
      setErro("");
      if (c.estado === "aguardando") {
        const r = await chamar<CobrancaPix>("/api/caixa/pix/cancelar", "POST", { id: c.id });
        if (!r.ok || !r.dados) return setErro(r.mensagem);
        // Pago no meio do caminho: fica pago (o banco confirmou).
        if (r.dados.estado === "paga") return setC(r.dados);
        return aoVoltar(r.dados.aviso);
      }
      aoVoltar();
    });
  const simular = () =>
    envio.enviar(async () => {
      setErro("");
      const r = await chamar<CobrancaPix>("/api/caixa/pix/simular", "POST", { id: c.id });
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      setC(r.dados);
    });
  async function copiar() {
    try {
      await navigator.clipboard.writeText(c.copiaECola);
      setCopiado(true);
    } catch {
      setErro("Não deu para copiar aqui: selecione o código e copie.");
    }
  }

  return (
    <section className="cx-parte cx-pix" aria-labelledby="cx-pix-titulo" data-testid="painel-pix">
      <h3 id="cx-pix-titulo">
        Pix de {reais(c.valorCentavos)}
        {c.pagador ? ` de ${c.pagador}` : ""}
      </h3>
      {c.simulacao && <Aviso tipo="atencao">Pix de teste: este código não vale em banco nenhum.</Aviso>}
      {avisoDoBanco && (
        <Aviso tipo="atencao">
          <span data-testid="pix-aviso-banco">{avisoDoBanco}</span>
        </Aviso>
      )}
      {esperando && (
        <div className="cx-pix__corpo">
          {c.qrSvg && <div className="cx-pix__qr" role="img" aria-label={`QR Code do Pix de ${reais(c.valorCentavos)}`} dangerouslySetInnerHTML={{ __html: c.qrSvg }} />}
          <div className="cx-pix__lado">
            <p className="cx-pix__situacao" role="status" aria-live="polite" data-testid="pix-situacao">
              {venceu ? (
                <SeloDeSituacao situacao="urgente">Tempo esgotado</SeloDeSituacao>
              ) : (
                <>
                  <SeloDeSituacao situacao="atencao">Esperando</SeloDeSituacao> Esperando o pagamento…
                </>
              )}
            </p>
            <dl className="cx-pix__dados">
              <div>
                <dt>Valor</dt>
                <dd data-testid="pix-valor">{reais(c.valorCentavos)}</dd>
              </div>
              <div>
                <dt>Falta</dt>
                <dd data-testid="pix-tempo">{venceu ? "0:00" : tempo(restante)}</dd>
              </div>
            </dl>
            <label className="cx-pix__rotulo" htmlFor={`pix-codigo-${c.id}`}>
              Pix copia e cola
            </label>
            <textarea id={`pix-codigo-${c.id}`} className="cx-pix__codigo" readOnly rows={3} value={c.copiaECola} onFocus={(e) => e.currentTarget.select()} data-testid="pix-copia-e-cola" />
            <div className="cx-mais-acoes">
              <Botao variante="secundario" onClick={() => void copiar()}>
                {copiado ? "Copiado" : "Copiar o código"}
              </Botao>
            </div>
            {venceu && <p className="cx-nota">O tempo deste Pix acabou. Se o cliente já pagou, a confirmação ainda chega; senão, gere outro.</p>}
          </div>
        </div>
      )}
      {c.estado === "paga" && (
        <p role="status" data-testid="pix-situacao">
          <SeloDeSituacao situacao="ok">Pago</SeloDeSituacao> Pix recebido.
        </p>
      )}
      {(c.estado === "expirada" || c.estado === "cancelada") && (
        <Aviso tipo={c.motivoFim === "pagamento_para_conferir" ? "perigo" : "atencao"}>
          <span role="status" data-testid="pix-situacao">
            {textoDoFimPix(c)}
          </span>
        </Aviso>
      )}
      {esperando && c.simulacao && (
        <button type="button" className="cx-pix__simular" onClick={() => void simular()} disabled={envio.ocupado} data-testid="simular-pix">
          Simular pagamento (teste)
        </button>
      )}
      {c.estado !== "paga" && (
        <NoRodape erro={erro}>
          <Botao variante="secundario" onClick={() => void outroJeito()} disabled={envio.ocupado} data-testid="pix-outro-jeito">
            Receber de outro jeito
          </Botao>
          <Botao variante={esperando && !venceu ? "secundario" : "primario"} onClick={() => void gerarOutro()} disabled={envio.ocupado} data-testid="pix-gerar-outro">
            Gerar outro
          </Botao>
        </NoRodape>
      )}
    </section>
  );
}
