"use client";

/**
 * A gaveta de uma importação do extrato (E30 PR 15; o servidor é o do PR 13 e o estorno da revisão do PR 787, D106):
 * - o resumo (a conta, o período, o formato, os lançamentos novos, os já importados, os ignorados, as divergências e o saldo que
 *   o banco informou);
 * - "Baixar o original", com o aviso do L3 da revisão do PR 787: o CSV original é guardado como veio e pode ter fórmula de
 *   planilha; abra com cuidado (como texto, ou importando sem fórmulas). O download vai como anexo, com a política própria;
 * - "Estornar esta importação", com motivo: as linhas dela deixam de valer (nada se apaga). Com linha conciliada, o servidor
 *   recusa ("desfaça as conciliações antes"); a tela mostra a mensagem como veio. Depois do estorno, o aviso das importações que
 *   ficaram incompletas (`aviso`, `incompletas`, `naoConferidas`): envie de novo esses arquivos para completar.
 * A proteção do envio é a das outras telas do financeiro (com `responderAqui`: o estorno repetido volta 409 "já foi estornada").
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import type { ImportacaoDoExtrato } from "@erp/dominio/extrato";
import { AjudaRecolhida, AreaDeTexto, BotaoExemplos } from "../../Campo";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { AvisoDoEnvio } from "./AvisoDoEnvio";
import { alvoDoEstorno, dataCurta, novaChave, responderAqui } from "./comum";
import { DivergenciasDaImportacao, ResumoDaImportacao } from "./FormularioDeImportar";

type Estornada = ImportacaoDoExtrato & { incompletas: number[]; naoConferidas: number[]; aviso: string | null };

export const AVISO_DO_ORIGINAL = "O CSV original pode ter fórmulas: abra com cuidado numa planilha (como texto, ou importando sem fórmulas).";

export function SeloDaImportacao({ i }: { i: ImportacaoDoExtrato }) {
  return i.estorno ? <SeloDeSituacao situacao="inativo">Estornada</SeloDeSituacao> : <SeloDeSituacao situacao="ok">Em vigor</SeloDeSituacao>;
}

/** "Baixar o original" e, ao lado, o aviso das fórmulas (L3 da revisão do PR 787). */
export function BaixarOriginal({ i }: { i: ImportacaoDoExtrato }) {
  return (
    <span className="cc-baixar">
      <a className="erp-botao erp-botao--secundario" href={`/api/financeiro/extratos/arquivo?id=${i.id}`} download data-testid={`baixar-original-${i.id}`}>
        <Icone nome="descer" />
        Baixar o original
      </a>
      <span className="lp-suave" data-testid={`aviso-do-original-${i.id}`}>
        {AVISO_DO_ORIGINAL}
      </span>
    </span>
  );
}

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

export function GavetaDaImportacao({
  importacao,
  usuarioId,
  podeEstornar,
  aoFechar,
  aoMudar,
}: {
  importacao: ImportacaoDoExtrato;
  usuarioId: number;
  podeEstornar: boolean;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const [i, setI] = useState(importacao);
  useEffect(() => setI(importacao), [importacao]);
  const alvo = alvoDoEstorno(importacao.id);
  const [pendente, setPendente] = useState(() => pendenciasDasContas.ler<{ motivo: string }>(usuarioId, alvo));
  const [estornando, setEstornando] = useState(false);
  const [motivo, setMotivo] = useState(() => pendente?.campos.motivo ?? "");
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState<{ texto: string; incompletas: string | null } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const idDoForm = useId();
  const aberta = useRef(true);
  useEffect(() => {
    aberta.current = true;
    return () => {
      aberta.current = false;
    };
  }, []);
  // A lista lida de novo mostra a importação como está (o estorno que entrou com a resposta perdida): a pendência sai.
  useEffect(() => {
    if (importacao.estorno) {
      pendenciasDasContas.descartar(usuarioId, alvo);
      setPendente(null);
      setEstornando(false);
    }
  }, [importacao, usuarioId, alvo]);

  async function estornar(e: FormEvent) {
    e.preventDefault();
    if (enviandoAgora.current) return;
    const texto = motivo.trim();
    if (texto.length < 3) return setErro("Escreva o motivo do estorno.");
    setErro("");
    setAviso(null);
    enviandoAgora.current = true;
    setEnviando(true);
    const chaveUsada = chave;
    pendenciasDasContas.guardar(usuarioId, alvo, chaveUsada, { motivo: texto });
    const r = await chamar<Estornada>("/api/financeiro/extratos/estornar", "POST", { importacaoId: i.id, motivo: texto });
    responderAqui(usuarioId, alvo, chaveUsada, r);
    enviandoAgora.current = false;
    if (!aberta.current) return aoMudar();
    setEnviando(false);
    setPendente(pendenciasDasContas.ler(usuarioId, alvo));
    if (r.ok && r.dados) {
      setChave(novaChave());
      setI(r.dados);
      setEstornando(false);
      setMotivo("");
      setAviso({ texto: "Importação estornada: as linhas dela não valem mais (continuam guardadas). O arquivo certo pode ser enviado de novo.", incompletas: r.dados.aviso });
    } else setErro(r.mensagem);
    aoMudar();
  }

  return (
    <JanelaModal
      titulo={`Importação nº ${i.id} do extrato`}
      className="lp-gaveta"
      sujo={estornando && motivo.trim() !== "" && !enviando}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-importacao"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Importação nº {i.id}, {i.conta}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">
              {dataCurta(i.inicio)} a {dataCurta(i.fim)}
            </span>
            <span className="cad-gaveta__sub">{i.nome ?? (i.formato === "ofx" ? "Arquivo OFX" : "Arquivo CSV")}</span>
          </span>
        </>
      }
      rodape={
        estornando ? (
          <>
            <div className="lp-gaveta-erro" aria-live="polite">
              {erro && (
                <Aviso tipo="perigo" data-testid="erro-da-importacao">
                  {erro}
                </Aviso>
              )}
            </div>
            <Botao type="button" variante="secundario" onClick={() => (setEstornando(false), setErro(""))} disabled={enviando}>
              Voltar
            </Botao>
            <Botao type="submit" form={idDoForm} variante="perigo" disabled={enviando} data-testid="confirmar-estorno-importacao">
              Estornar a importação
            </Botao>
          </>
        ) : (
          <>
            <div className="lp-gaveta-erro" aria-live="polite">
              {erro && (
                <Aviso tipo="perigo" data-testid="erro-da-importacao">
                  {erro}
                </Aviso>
              )}
            </div>
            <Fechar />
          </>
        )
      }
    >
      <div className="pn-detalhe">
        {aviso && (
          <>
            <Aviso tipo="sucesso" data-testid="aviso-do-estorno">
              {aviso.texto}
            </Aviso>
            {aviso.incompletas && (
              <Aviso tipo="atencao" data-testid="aviso-das-incompletas">
                {aviso.incompletas}
              </Aviso>
            )}
          </>
        )}
        <span className="ct-selos">
          <SeloDaImportacao i={i} />
        </span>
        <ResumoDaImportacao i={i} />
        <p className="lp-suave">
          Importada por {i.por}, {formatarDataHora(i.em)}.{i.estorno ? ` Estornada por ${i.estorno.por}, ${formatarDataHora(i.estorno.em)}: ${i.estorno.motivo}` : ""}
        </p>
        <BaixarOriginal i={i} />
        <DivergenciasDaImportacao i={i} />
        {pendente && !i.estorno && (
          <AvisoDoEnvio
            em={pendente.em}
            aoDescartar={() => {
              pendenciasDasContas.descartar(usuarioId, alvo);
              setPendente(null);
              setChave(novaChave());
            }}
          >
            Estornar de novo confere sem gravar duas vezes.
          </AvisoDoEnvio>
        )}
        {podeEstornar && !i.estorno && !estornando && (
          <div className="cp-acoes">
            <Botao variante="secundario" onClick={() => (setEstornando(true), setAviso(null), setErro(""))} data-testid="estornar-importacao">
              Estornar esta importação
            </Botao>
          </div>
        )}
        {estornando && !i.estorno && (
          <AjudaRecolhida>
            <form id={idDoForm} className="cad-form cp-parcela" onSubmit={(e) => void estornar(e)} noValidate data-testid="form-estornar-importacao">
              <fieldset className="cc-campos" disabled={enviando}>
                <p>
                  <strong>Estornar a importação.</strong> As linhas dela deixam de valer na conciliação (continuam guardadas; nada se apaga), e o arquivo
                  certo pode ser enviado de novo. Se alguma linha dela estiver conciliada, desfaça a conciliação antes.
                </p>
                <BotaoExemplos />
                <AreaDeTexto
                  rotulo="Motivo"
                  explicacao="Por que a importação está sendo desfeita. Fica no histórico, com o seu nome."
                  exemplo="Enviei o extrato da conta errada"
                  value={motivo}
                  maxLength={300}
                  onChange={(e) => setMotivo(e.target.value)}
                  data-testid="campo-motivo-estorno"
                />
              </fieldset>
            </form>
          </AjudaRecolhida>
        )}
      </div>
    </JanelaModal>
  );
}
