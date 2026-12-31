"use client";

/**
 * O dinheiro dos clientes com os motoboys (E29 parte 5, decisão 0073, H66 a H68; RC-14), na tela Motoboys do caixa.
 *
 * - Cada pedido para pagar na entrega que o motoboy entregou: a forma que ele registrou, o valor e o troco que devolveu.
 * - "Receber e marcar Pago": o caixa recebe o dinheiro (ou confere o comprovante da maquininha: débito ou crédito, bandeira e
 *   número) e marca Pago, no caixa aberto dele. Só o caixa marca Pago (o servidor confere o cargo, o caixa aberto e que não foi
 *   ele quem entregou). Com o Pago e o Entregue, o pedido fecha.
 * - "Registrar falta": o dinheiro não veio ou não bate; com a justificativa, a gerência e o financeiro são avisados. O pedido
 *   continua esperando o Pago.
 * - Aqui só o dinheiro DOS CLIENTES. O que a casa deve ao motoboy fica com o financeiro ("A pagar aos motoboys").
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { BANDEIRAS, MSG_TURNO_OUTRO, reais } from "@erp/dominio/caixa";
import { usarTurnoDaTela } from "../turno-da-tela";
import {
  FORMA_DO_CAIXA_SUGERIDA,
  FORMAS_DO_CAIXA_NA_ENTREGA,
  NOME_DA_FORMA_NA_ENTREGA,
  NOME_DA_SITUACAO_DO_RECEBIMENTO,
  type FormaDoCaixaNaEntrega,
  type RecebimentoNoCaixa,
} from "@erp/dominio/entregas-na-entrega";
import { chamar } from "../../chamar";
import { AreaDeTexto, BotaoExemplos, Campo, Selecao } from "../../Campo";
import { horaNaLoja } from "../../formatar";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

const A_CADA_MS = 10_000;
const NOME_DA_FORMA_DO_CAIXA: Record<FormaDoCaixaNaEntrega, string> = { dinheiro: "Dinheiro", pix: "Pix", debito: "Cartão de débito", credito: "Cartão de crédito" };
const SITUACAO = { a_receber: "atencao", pago: "ok", falta: "urgente" } as const;

/** Um recebimento, com o "Receber e marcar Pago" e o "Registrar falta". `aoMudar`: depois de gravar (a tela lê de novo). */
export function LinhaDoRecebimento({ r, aoMudar }: { r: RecebimentoNoCaixa; aoMudar: (texto: string) => void }) {
  // O turno desta aba (revisão do PR 784, L-a): o Pago do dinheiro do motoboy não entra no caixa de outra pessoa.
  const turnoDaTela = usarTurnoDaTela();
  const [aberto, setAberto] = useState<"receber" | "falta" | null>(null);
  const [forma, setForma] = useState<FormaDoCaixaNaEntrega>(FORMA_DO_CAIXA_SUGERIDA[r.forma]);
  const [bandeira, setBandeira] = useState("");
  const [comprovante, setComprovante] = useState("");
  const [justificativa, setJustificativa] = useState("");
  /** A forma do caixa diferente da que o motoboy registrou: o porquê (revisão do PR 414, M1). */
  const [porque, setPorque] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  // A mesma chave enquanto o formulário está aberto: o toque repetido (ou reenviado) devolve o mesmo Pago.
  const [chave, setChave] = useState(() => crypto.randomUUID());
  const cartao = forma === "debito" || forma === "credito";
  const maquininha = forma !== "dinheiro";
  const diferente = !(r.forma === "cartao" ? cartao : r.forma === forma);

  async function receber(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setGravando(true);
    const turno = await turnoDaTela.turnoParaEnviar();
    if (turno === "antiga") {
      setGravando(false);
      return setErro(MSG_TURNO_OUTRO);
    }
    const resp = await chamar<{ fechado: boolean }>("/api/caixa/prestacao/receber", "POST", {
      chave,
      entregaId: r.entregaId,
      forma,
      ...(cartao ? { bandeira } : {}),
      ...(maquininha ? { comprovante: comprovante.trim() } : {}),
      ...(diferente ? { justificativa: porque.trim() } : {}),
      valorVistoCentavos: r.valorCentavos,
      ...(turno !== null ? { turno } : {}),
    });
    turnoDaTela.verResposta(resp);
    setGravando(false);
    if (!resp.ok) return setErro(resp.mensagem);
    setAberto(null);
    setChave(crypto.randomUUID());
    aoMudar(`${r.rotulo}: ${reais(r.valorCentavos)} recebido de ${r.motoboy} e marcado Pago.${resp.dados?.fechado ? " Pedido fechado." : ""}`);
  }
  async function falta(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setGravando(true);
    const resp = await chamar("/api/caixa/prestacao/falta", "POST", { entregaId: r.entregaId, justificativa: justificativa.trim() });
    setGravando(false);
    if (!resp.ok) return setErro(resp.mensagem);
    setAberto(null);
    aoMudar(`${r.rotulo}: falta registrada. A gerência e o financeiro foram avisados.`);
  }

  return (
    <li className="mb-dinheiro__linha" data-testid={`recebimento-${r.entregaId}`}>
      <span className="mb-dinheiro__quem">
        <strong>{r.rotulo}</strong>
        <span className="lp-suave">{` com ${r.motoboy}, entregue às ${horaNaLoja(r.entregueEm)}`}</span>
      </span>
      <span className="mb-dinheiro__valor">
        {`${reais(r.valorCentavos)} em ${NOME_DA_FORMA_NA_ENTREGA[r.forma].toLocaleLowerCase("pt-BR")}`}
        {r.recebidoCentavos !== null && r.trocoCentavos > 0 ? <span className="lp-suave">{` (o cliente deu ${reais(r.recebidoCentavos)}; troco de ${reais(r.trocoCentavos)})`}</span> : null}
      </span>
      <SeloDeSituacao situacao={SITUACAO[r.situacao]}>{NOME_DA_SITUACAO_DO_RECEBIMENTO[r.situacao]}</SeloDeSituacao>
      {r.pago && <span className="lp-suave">{`${NOME_DA_FORMA_DO_CAIXA[r.pago.forma]}, por ${r.pago.por} às ${horaNaLoja(r.pago.em)}`}</span>}
      {r.falta && <span className="lp-suave">{`Falta: "${r.falta.justificativa}" (${r.falta.por}, ${horaNaLoja(r.falta.em)})`}</span>}
      {r.situacao !== "pago" && aberto === null && (
        <span className="mb-dinheiro__botoes">
          <Botao variante="secundario" onClick={() => (setAberto("receber"), setErro(""))} aria-label={`Receber e marcar Pago: ${r.rotulo}`}>
            Receber e marcar Pago
          </Botao>
          {r.situacao === "a_receber" && (
            <Botao variante="secundario" onClick={() => (setAberto("falta"), setErro(""))} aria-label={`Registrar falta: ${r.rotulo}`}>
              Registrar falta
            </Botao>
          )}
        </span>
      )}
      {aberto === "receber" && (
        <form className="hor-form mb-dinheiro__form" onSubmit={(e) => void receber(e)} aria-label={`Receber ${r.rotulo}`}>
          <BotaoExemplos />
          <Selecao
            rotulo="Como o dinheiro chegou"
            explicacao="Confira com o motoboy: o dinheiro na mão ou o comprovante da maquininha. Se o cliente mudou a forma na porta, escolha a de verdade."
            exemplo="Dinheiro"
            value={forma}
            onChange={(e) => setForma(e.target.value as FormaDoCaixaNaEntrega)}
            opcoes={FORMAS_DO_CAIXA_NA_ENTREGA.map((f) => ({ valor: f, texto: NOME_DA_FORMA_DO_CAIXA[f] }))}
          />
          {cartao && (
            <Selecao
              rotulo="Bandeira"
              explicacao="A bandeira impressa no comprovante da maquininha."
              exemplo="Visa"
              value={bandeira}
              onChange={(e) => setBandeira(e.target.value)}
              opcoes={[{ valor: "", texto: "Escolha a bandeira" }, ...BANDEIRAS.map((b) => ({ valor: b, texto: b }))]}
            />
          )}
          {maquininha && (
            <Campo
              rotulo="Número do comprovante"
              explicacao="O número (NSU ou autorização) do comprovante da maquininha, no cartão e no Pix. Nunca o número do cartão do cliente."
              exemplo="123456"
              autoComplete="off"
              maxLength={40}
              value={comprovante}
              onChange={(e) => setComprovante(e.target.value)}
            />
          )}
          {diferente && (
            <AreaDeTexto
              rotulo="Por que a forma é outra"
              explicacao={`O motoboy registrou ${NOME_DA_FORMA_NA_ENTREGA[r.forma].toLocaleLowerCase("pt-BR")}. Ao menos 10 letras; a gerência e o financeiro são avisados.`}
              exemplo="O cliente pagou no Pix na hora, o motoboy marcou dinheiro"
              value={porque}
              onChange={(e) => setPorque(e.target.value)}
              maxLength={300}
            />
          )}
          <p className="lp-suave">{`Valor a receber: ${reais(r.valorCentavos)}. Só marque Pago com o dinheiro (ou o comprovante) na mão.`}</p>
          {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          <span className="mb-dinheiro__botoes">
            <Botao type="submit" disabled={gravando || (cartao && !bandeira) || (maquininha && comprovante.trim().length < 4) || (diferente && porque.trim().length < 10)}>
              {gravando ? "Marcando Pago…" : `Recebi ${reais(r.valorCentavos)}: marcar Pago`}
            </Botao>
            <Botao variante="secundario" type="button" onClick={() => setAberto(null)}>
              Voltar
            </Botao>
          </span>
        </form>
      )}
      {aberto === "falta" && (
        <form className="hor-form mb-dinheiro__form" onSubmit={(e) => void falta(e)} aria-label={`Falta de ${r.rotulo}`}>
          <BotaoExemplos />
          <AreaDeTexto
            rotulo="O que aconteceu"
            explicacao="Ao menos 10 letras. A gerência e o financeiro são avisados; o pedido continua esperando o Pago."
            exemplo="O motoboy trouxe R$ 20,00 a menos"
            value={justificativa}
            onChange={(e) => setJustificativa(e.target.value)}
            maxLength={300}
          />
          {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          <span className="mb-dinheiro__botoes">
            <Botao type="submit" disabled={gravando || justificativa.trim().length < 10}>
              Registrar a falta
            </Botao>
            <Botao variante="secundario" type="button" onClick={() => setAberto(null)}>
              Voltar
            </Botao>
          </span>
        </form>
      )}
    </li>
  );
}

/** A lista do caixa: o dinheiro dos clientes ainda com os motoboys (a receber e com falta registrada). */
export function DinheiroDosClientes({ aoMudar }: { aoMudar: () => void }) {
  const [lista, setLista] = useState<RecebimentoNoCaixa[] | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const novaLeitura = usarOrdemDasLeituras();
  const recarregar = useCallback(async () => {
    const vale = novaLeitura();
    const r = await chamar<RecebimentoNoCaixa[]>("/api/caixa/prestacao/dinheiro");
    if (!vale()) return;
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, [novaLeitura]);
  useEffect(() => {
    void recarregar();
    const t = setInterval(() => void recarregar(), A_CADA_MS);
    return () => clearInterval(t);
  }, [recarregar]);
  if (!lista?.length && !erro && !ok) return null;
  const total = (lista ?? []).reduce((t, r) => t + r.valorCentavos, 0);
  return (
    <div className="mb-dinheiro" data-testid="dinheiro-dos-clientes">
      <h3 className="mb-subtitulo">Dinheiro dos clientes com os motoboys</h3>
      <p className="lp-suave">{lista?.length ? `Pagar na entrega: ${reais(total)} a receber. Receba, confira e marque Pago cada pedido.` : "Nenhum dinheiro de cliente a receber."}</p>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <ul className="mb-dinheiro__lista">
        {lista?.map((r) => (
          <LinhaDoRecebimento
            key={r.entregaId}
            r={r}
            aoMudar={(texto) => {
              setOk(texto);
              void recarregar();
              aoMudar();
            }}
          />
        ))}
      </ul>
    </div>
  );
}
