"use client";

/**
 * "Confirmar os exatos" (E30 PR 15; decisão 0079, D137 e D146): a gaveta mostra os pares exatos que a tela leu (valor e dia
 * iguais, a única sugestão da linha, nenhum item disputado: `confirmavel` do servidor), para a pessoa revisar antes, e confirma
 * todos de uma vez (até 200). O servidor confere cada um de novo, sob a trava: o que outra pessoa conciliou ou deixou de ser exato
 * volta pulado, com o motivo; o par que ganhou outro candidato igual volta em `ambiguas` (a pessoa confirma um a um, pela linha); o
 * que já estava conciliado volta em `jaConciliadas` (o clique repetido não grava de novo).
 * A proteção do envio é a das outras telas do financeiro: a pendência por operador e conta, a resposta atrasada que só relê e o
 * botão travado durante o envio.
 */
import { useEffect, useRef, useState } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { LIMITES_DA_CONCILIACAO as L, type ConciliacaoResumida, type SugestaoDePar, type VisaoDaConciliacao } from "@erp/dominio/conciliacao";
import { chamar } from "../../chamar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { AvisoDoEnvio } from "./AvisoDoEnvio";
import { alvoDosExatos, corpoDoPar, dataCurta, novaChave, parDaSugestao, responderAqui, textoDaSugestao, valorComSinal } from "./comum";

export type Resultado = { conciliadas: ConciliacaoResumida[]; jaConciliadas: number[]; puladas: { linhaId: number; motivo: string }[]; ambiguas: number[] };
type Guardado = { pares: Record<string, unknown>[] };

function Fechar({ texto }: { texto: string }) {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      {texto}
    </Botao>
  );
}

export function GavetaDosExatos({
  v,
  exatos,
  usuarioId,
  aoFechar,
  aoMudar,
  aoAbrirLinha,
}: {
  v: VisaoDaConciliacao;
  exatos: SugestaoDePar[];
  usuarioId: number;
  aoFechar: () => void;
  aoMudar: () => void;
  aoAbrirLinha: (linhaId: number) => void;
}) {
  const alvo = alvoDosExatos(v.conta.id);
  const [pendente, setPendente] = useState(() => pendenciasDasContas.ler<Guardado>(usuarioId, alvo));
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const aberta = useRef(true);
  useEffect(() => {
    aberta.current = true;
    return () => {
      aberta.current = false;
    };
  }, []);
  const lote = exatos.slice(0, L.exatosPorVez);
  const linhaDe = (id: number) => v.linhas.find((l) => l.id === id);

  async function confirmar() {
    if (enviandoAgora.current || lote.length === 0) return;
    setErro("");
    enviandoAgora.current = true;
    setEnviando(true);
    const chaveUsada = chave;
    const pares = lote.map((s) => corpoDoPar(parDaSugestao(s)));
    pendenciasDasContas.guardar<Guardado>(usuarioId, alvo, chaveUsada, { pares });
    const r = await chamar<Resultado>("/api/financeiro/conciliacao/exatos", "POST", { pares });
    responderAqui(usuarioId, alvo, chaveUsada, r);
    enviandoAgora.current = false;
    if (!aberta.current) return aoMudar();
    setEnviando(false);
    setPendente(pendenciasDasContas.ler<Guardado>(usuarioId, alvo));
    if (r.ok && r.dados) {
      setChave(novaChave());
      setResultado(r.dados);
    } else setErro(r.mensagem);
    aoMudar();
  }

  return (
    <JanelaModal
      titulo="Confirmar os exatos"
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-exatos"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Conciliação, {v.conta.nome}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">Confirmar os exatos</span>
            <span className="cad-gaveta__sub">{resultado ? "Resultado" : `${lote.length} par${lote.length === 1 ? "" : "es"} com o valor e o dia iguais`}</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && (
              <Aviso tipo="perigo" data-testid="erro-dos-exatos">
                {erro}
              </Aviso>
            )}
          </div>
          <Fechar texto={resultado ? "Fechar" : "Cancelar"} />
          {!resultado && (
            <Botao type="button" onClick={() => void confirmar()} disabled={enviando || lote.length === 0} data-testid="confirmar-exatos">
              <Icone nome="ok" />
              Confirmar {lote.length} par{lote.length === 1 ? "" : "es"}
            </Botao>
          )}
        </>
      }
    >
      <div className="pn-detalhe">
        {pendente && !resultado && (
          <AvisoDoEnvio
            em={pendente.em}
            aoDescartar={() => {
              pendenciasDasContas.descartar(usuarioId, alvo);
              setPendente(null);
              setChave(novaChave());
            }}
          >
            Confirmar de novo confere sem gravar duas vezes: o que já entrou volta como já conciliado.
          </AvisoDoEnvio>
        )}
        {resultado ? (
          <div className="cc-resultado" data-testid="resultado-dos-exatos">
            <Aviso tipo={resultado.conciliadas.length ? "sucesso" : "info"} data-testid="exatos-conciliados">
              {resultado.conciliadas.length === 1 ? "1 par conciliado." : `${resultado.conciliadas.length} pares conciliados.`}
              {resultado.jaConciliadas.length ? ` ${resultado.jaConciliadas.length} já estava${resultado.jaConciliadas.length === 1 ? "" : "m"} conciliado${resultado.jaConciliadas.length === 1 ? "" : "s"} (nada mudou).` : ""}
            </Aviso>
            {resultado.ambiguas.length > 0 && (
              <Aviso tipo="atencao" data-testid="exatos-ambiguos">
                {resultado.ambiguas.length === 1 ? "1 par ficou de fora" : `${resultado.ambiguas.length} pares ficaram de fora`}: apareceu outro par igual (o mesmo
                valor e o mesmo dia). Confirme um a um, pela linha.
              </Aviso>
            )}
            {resultado.puladas.length > 0 && (
              <ul className="cp-lista-simples" data-testid="exatos-pulados">
                {resultado.puladas.map((p) => {
                  const l = linhaDe(p.linhaId);
                  return (
                    <li key={p.linhaId} data-testid={`pulada-${p.linhaId}`}>
                      <span>
                        <strong>{l ? `${dataCurta(l.dia)}, ${l.descricao}, ${valorComSinal(l.valorCentavos)}` : `Linha nº ${p.linhaId}`}</strong>
                        <span className="fat-apoio">{p.motivo}</span>
                      </span>
                      <Botao variante="secundario" onClick={() => aoAbrirLinha(p.linhaId)} data-testid={`abrir-pulada-${p.linhaId}`}>
                        Abrir a linha
                      </Botao>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <>
            <p>
              Cada par abaixo tem o mesmo valor e o mesmo dia, é a única sugestão da linha e nenhum item dele aparece em outra sugestão.
              Confira antes de confirmar: o sistema confere cada um de novo e deixa de fora o que mudou desde a leitura.
            </p>
            {exatos.length > lote.length && <Aviso tipo="info">Vão os primeiros {lote.length}; os outros ficam para a próxima vez.</Aviso>}
            <ul className="cp-lista-simples" data-testid="lista-dos-exatos">
              {lote.map((s) => {
                const l = linhaDe(s.linhaId);
                return (
                  <li key={s.linhaId} data-testid={`exato-${s.linhaId}`}>
                    <span>
                      <strong>{l ? `${dataCurta(l.dia)}, ${l.descricao}` : `Linha nº ${s.linhaId}`}</strong>
                      <span className="fat-apoio">{textoDaSugestao(v, s)}</span>
                    </span>
                    <span className="lp-numero">{valorComSinal(s.valorSistemaCentavos)}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </JanelaModal>
  );
}
