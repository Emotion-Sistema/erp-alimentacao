"use client";

/**
 * A gaveta do movimento dos sócios (E30 PR 9b; decisão 0079): o tipo, o sócio, o valor, o dia, por onde o dinheiro passou (a
 * conta do financeiro ou a conta a pagar que o sócio pagou, com o link para ela), a descrição, quem lançou e, se houver, o
 * estorno. Nada muda nem se apaga (RC-17): desfazer é o Estornar, com motivo, uma vez só (o servidor devolve o movimento como
 * está se ele já foi estornado; a tela diz que nada mudou). O botão fica desligado enquanto o estorno vai e volta (duplo
 * toque); a resposta que chega depois de a gaveta fechar só relê a lista.
 */
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { LIMITES_DA_CONTA_A_PAGAR as L } from "@erp/dominio/contas-a-pagar";
import { NOME_DO_MOVIMENTO_DO_SOCIO, type MovimentoDoSocio } from "@erp/dominio/socios";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos } from "../../Campo";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";

export const dataCurta = (d: string) => d.split("-").reverse().join("/");

/** Em vigor ou estornado, sempre com a palavra (decisão 0042). */
export function SeloDoMovimento({ estornado }: { estornado: boolean }) {
  return <SeloDeSituacao situacao={estornado ? "inativo" : "ok"}>{estornado ? "Estornado" : "Em vigor"}</SeloDeSituacao>;
}

/** Por onde o dinheiro passou, em texto. */
export const porOnde = (m: MovimentoDoSocio) =>
  m.contaPagarId !== null ? `Pagou a conta a pagar nº ${m.contaPagarId}` : (m.contaFinanceira ?? "-");

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

export function GavetaDoMovimento({ movimento, aoFechar, aoMudar }: { movimento: MovimentoDoSocio; aoFechar: () => void; aoMudar: () => void }) {
  const [m, setM] = useState(movimento);
  const [estornando, setEstornando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  // A lista lida de novo traz o movimento como está agora (ex.: o estorno que entrou com a resposta perdida). Já estornado, a
  // gaveta sai do modo de estornar e limpa o erro (revisão do PR 782, L2): não há mais o que estornar.
  useEffect(() => {
    setM(movimento);
    if (movimento.estorno) {
      setEstornando(false);
      setMotivo("");
      setErro("");
    }
  }, [movimento]);
  const [aviso, setAviso] = useState("");
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const idDoEstorno = useId();
  const aberta = useRef(true);
  useEffect(() => {
    aberta.current = true;
    return () => {
      aberta.current = false;
    };
  }, []);

  async function estornar(e: FormEvent) {
    e.preventDefault();
    if (enviandoAgora.current) return;
    const texto = motivo.trim();
    if (texto.length < L.motivoMinimo) return setErro("Escreva o motivo do estorno.");
    setErro("");
    enviandoAgora.current = true;
    setEnviando(true);
    const r = await chamar<MovimentoDoSocio>("/api/financeiro/socios/estornar", "POST", { id: m.id, motivo: texto });
    enviandoAgora.current = false;
    // A resposta atrasada (a gaveta já fechou ou é de outro movimento): só relê a lista.
    if (!aberta.current) return aoMudar();
    setEnviando(false);
    if (r.ok && r.dados) {
      setM(r.dados);
      setEstornando(false);
      setMotivo("");
      setAviso(
        r.dados.estorno && r.dados.estorno.motivo !== texto
          ? `Este movimento já tinha sido estornado por ${r.dados.estorno.por}: nada mudou.`
          : "Movimento estornado. Ele saiu dos totais.",
      );
    } else setErro(r.mensagem);
    aoMudar();
  }

  const nome = NOME_DO_MOVIMENTO_DO_SOCIO[m.tipo];
  return (
    <JanelaModal
      titulo={`${nome} de ${m.socio}`}
      className="lp-gaveta"
      sujo={estornando && motivo.trim() !== ""}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-movimento"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Movimento dos sócios nº {m.id}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">
              {nome} de {m.socio}
            </span>
            <span className="cad-gaveta__sub">
              {reais(m.valorCentavos)} em {dataCurta(m.dia)}
            </span>
          </span>
        </>
      }
      rodape={
        estornando ? (
          <>
            <div className="lp-gaveta-erro" aria-live="polite">
              {erro && <Aviso tipo="perigo">{erro}</Aviso>}
            </div>
            <Botao type="button" variante="secundario" onClick={() => (setEstornando(false), setErro(""))}>
              Voltar
            </Botao>
            <Botao type="submit" form={idDoEstorno} variante="perigo" disabled={enviando} data-testid="confirmar-estorno">
              Estornar o movimento
            </Botao>
          </>
        ) : (
          <>
            <div className="lp-gaveta-erro" aria-live="polite">
              {erro && <Aviso tipo="perigo">{erro}</Aviso>}
            </div>
            <Fechar />
          </>
        )
      }
    >
      <div className="pn-detalhe">
        {aviso && (
          <Aviso tipo={m.estorno && aviso.startsWith("Movimento estornado") ? "sucesso" : "info"} data-testid="aviso-do-movimento">
            {aviso}
          </Aviso>
        )}
        <div className="cad-form">
          <span className="ct-selos">
            <SeloDoMovimento estornado={m.estorno !== null} />
          </span>
          <dl className="ct-dados" data-testid="dados-do-movimento">
            <div>
              <dt>Tipo</dt>
              <dd>{nome}</dd>
            </div>
            <div>
              <dt>Sócio</dt>
              <dd>{m.socio}</dd>
            </div>
            <div>
              <dt>Valor</dt>
              <dd className="lp-numero">{reais(m.valorCentavos)}</dd>
            </div>
            <div>
              <dt>Dia</dt>
              <dd>{dataCurta(m.dia)}</dd>
            </div>
            <div data-testid="por-onde">
              <dt>{m.contaPagarId !== null ? "Conta a pagar que o sócio pagou" : m.tipo === "aporte" ? "Conta em que entrou" : "Conta de onde saiu"}</dt>
              <dd>
                {m.contaPagarId !== null ? (
                  <Link href={`/financeiro/contas-a-pagar?conta=${m.contaPagarId}`} data-testid="link-da-conta-a-pagar">
                    Abrir a conta a pagar nº {m.contaPagarId}
                  </Link>
                ) : (
                  m.contaFinanceira
                )}
              </dd>
            </div>
            <div>
              <dt>Descrição</dt>
              <dd>{m.descricao}</dd>
            </div>
            <div>
              <dt>Lançado por</dt>
              <dd>
                {m.por}, {formatarDataHora(m.em)}
              </dd>
            </div>
            {m.estorno && (
              <div data-testid="estorno-do-movimento">
                <dt>Estorno</dt>
                <dd>
                  {m.estorno.por}, {formatarDataHora(m.estorno.em)}: {m.estorno.motivo}
                </dd>
              </div>
            )}
          </dl>
          {m.contaPagarId !== null && !m.estorno && (
            <p className="lp-suave">
              Este aporte conta como o pagamento da conta a pagar nº {m.contaPagarId}: a conta não recebe outro pagamento, não muda e não
              é cancelada até o aporte ser estornado.
            </p>
          )}
          {!m.estorno && !estornando && (
            <div className="cp-acoes">
              <Botao variante="secundario" onClick={() => (setEstornando(true), setAviso(""))} data-testid="estornar-movimento">
                Estornar este movimento
              </Botao>
            </div>
          )}
          {estornando && !m.estorno && (
            <AjudaRecolhida>
              <form id={idDoEstorno} className="cad-form cp-parcela" onSubmit={(e) => void estornar(e)} noValidate data-testid="form-estornar-movimento">
                <p>
                  <strong>Estornar o movimento.</strong> Ele continua na lista, marcado como estornado, e sai dos totais. Vale uma vez
                  só.
                  {m.contaPagarId !== null && ` A conta a pagar nº ${m.contaPagarId} volta a ficar em aberto (para pagar pela empresa ou cancelar).`}
                </p>
                <BotaoExemplos />
                <AreaDeTexto
                  rotulo="Motivo"
                  explicacao="Por que o movimento está sendo desfeito. Fica no histórico, com o seu nome; nada se apaga."
                  exemplo="Lançado com o valor errado"
                  value={motivo}
                  maxLength={L.motivoMaximo}
                  onChange={(e) => setMotivo(e.target.value)}
                  data-testid="campo-motivo"
                />
              </form>
            </AjudaRecolhida>
          )}
        </div>
      </div>
    </JanelaModal>
  );
}
