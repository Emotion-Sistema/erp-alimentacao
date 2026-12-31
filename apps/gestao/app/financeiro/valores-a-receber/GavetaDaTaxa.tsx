"use client";

/**
 * A gaveta da taxa do cartão (E30 PR 12; decisão 0079, D71 a D85): a regra (maquininha, forma, bandeira), a versão que vale hoje
 * (ou quando começa), a última gravada e a aba Versões com o histórico inteiro, da mais nova para a mais antiga (nada se apaga:
 * D85). "Mudar a taxa" (só com `financeiro.gerenciar`) abre o formulário: uma versão nova, com motivo. O envio da mudança que pode
 * ter entrado aparece aqui, fora do formulário, com "Conferir".
 */
import { useId, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { nomeDaRegra, percentualDaTaxa, type TaxaCadastrada, type VersaoDaTaxa } from "@erp/dominio/valores-a-receber";
import { formatarDataHora, horaNaLoja } from "../../formatar";
import { AbasDaGaveta, PainelDaAba } from "../../lista-padrao";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { alvoDeMudarTaxa, FormularioDaTaxa } from "./FormularioDaTaxa";

export const dataCurta = (d: string) => d.split("-").reverse().join("/");
const ABAS = [
  { id: "taxa", nome: "Taxa" },
  { id: "versoes", nome: "Versões" },
];

/** A situação da regra, sempre com a palavra: vale hoje, ou começa num dia que ainda não chegou. */
export function SeloDaTaxa({ taxa }: { taxa: TaxaCadastrada }) {
  if (taxa.valeHoje) return <SeloDeSituacao situacao="ok">Vale hoje</SeloDeSituacao>;
  const comeca = [...taxa.versoes].sort((a, b) => (a.vigenteDesde < b.vigenteDesde ? -1 : 1))[0]!.vigenteDesde;
  return <SeloDeSituacao situacao="info">Começa em {dataCurta(comeca)}</SeloDeSituacao>;
}
export const textoDaVersao = (v: VersaoDaTaxa) => `${percentualDaTaxa(v.taxaMilesimos)}, cai em ${v.prazoDias === 1 ? "1 dia" : `${v.prazoDias} dias`}`;

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

export function GavetaDaTaxa({
  taxa,
  usuarioId,
  podeGerenciar,
  aoFechar,
  aoMudar,
}: {
  taxa: TaxaCadastrada;
  usuarioId: number;
  podeGerenciar: boolean;
  aoFechar: () => void;
  /** Depois de gravar (ou de uma falha): a tela lê de novo. */
  aoMudar: (t?: TaxaCadastrada) => void;
}) {
  const [aba, setAba] = useState("taxa");
  const [mudando, setMudando] = useState(false);
  const [aviso, setAviso] = useState("");
  const prefixo = useId();
  const pendente = mudando ? null : pendenciasDasContas.ler(usuarioId, alvoDeMudarTaxa(taxa.id));

  if (mudando)
    return (
      <FormularioDaTaxa
        usuarioId={usuarioId}
        taxa={taxa}
        aoFechar={() => setMudando(false)}
        aoFalhar={() => aoMudar()}
        aoGravar={(t) => {
          setMudando(false);
          setAviso(
            t.ultima.versao > taxa.ultima.versao
              ? `Versão ${t.ultima.versao} gravada. As vendas que ela atinge são calculadas de novo sozinhas, em alguns minutos.`
              : "Nada mudou: a versão nova era igual à anterior.",
          );
          aoMudar(t);
        }}
      />
    );

  const vale = taxa.valeHoje;
  return (
    <JanelaModal
      titulo={`Taxa ${nomeDaRegra(taxa)}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-taxa"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Taxa do cartão</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{nomeDaRegra(taxa)}</span>
            <span className="cad-gaveta__sub">{vale ? `Hoje: ${textoDaVersao(vale)}` : "Ainda não vale hoje"}</span>
          </span>
        </>
      }
      topo={<AbasDaGaveta abas={ABAS} atual={aba} aoEscolher={setAba} prefixo={prefixo} />}
      rodape={<Fechar />}
    >
      <div className="pn-detalhe">
        {aviso && (
          <Aviso tipo="sucesso" data-testid="aviso-da-taxa">
            {aviso}
          </Aviso>
        )}
        <PainelDaAba id="taxa" atual={aba} prefixo={prefixo}>
          <div className="cad-form">
            <span className="ct-selos">
              <SeloDaTaxa taxa={taxa} />
            </span>
            {pendente && (
              <Aviso tipo="atencao" data-testid="aviso-mudanca-pendente-na-gaveta">
                A mudança enviada às {horaNaLoja(new Date(pendente.em))} pode ter entrado.{" "}
                <Botao variante="secundario" onClick={() => setMudando(true)} data-testid="conferir-mudanca-pendente">
                  Conferir
                </Botao>
              </Aviso>
            )}
            <dl className="ct-dados" data-testid="dados-da-taxa">
              <div>
                <dt>Empresa</dt>
                <dd>{(vale ?? taxa.ultima).empresa}</dd>
              </div>
              <div>
                <dt>Taxa que vale hoje</dt>
                <dd data-testid="taxa-de-hoje">{vale ? textoDaVersao(vale) : "Nenhuma ainda: a versão cadastrada começa num dia que não chegou"}</dd>
              </div>
              {vale && (
                <div>
                  <dt>Vale a partir de</dt>
                  <dd>{dataCurta(vale.vigenteDesde)}</dd>
                </div>
              )}
              {taxa.ultima.versao !== vale?.versao && (
                <div data-testid="ultima-versao">
                  <dt>Última versão gravada</dt>
                  <dd>
                    {textoDaVersao(taxa.ultima)}, a partir de {dataCurta(taxa.ultima.vigenteDesde)}
                  </dd>
                </div>
              )}
              <div>
                <dt>Versões</dt>
                <dd>{taxa.versoes.length}</dd>
              </div>
            </dl>
            {podeGerenciar && (
              <div className="cp-acoes">
                <Botao variante="secundario" onClick={() => (setAviso(""), setMudando(true))} data-testid="mudar-taxa">
                  Mudar a taxa
                </Botao>
              </div>
            )}
          </div>
        </PainelDaAba>
        <PainelDaAba id="versoes" atual={aba} prefixo={prefixo}>
          <ul className="cp-lista-simples" aria-label="Versões da taxa" data-testid="versoes-da-taxa">
            {taxa.versoes.map((v) => (
              <li key={v.versao} data-testid={`versao-${v.versao}`}>
                <span>
                  <strong>
                    Versão {v.versao}: {textoDaVersao(v)}
                  </strong>
                  , a partir de {dataCurta(v.vigenteDesde)} ({v.empresa})
                  <br />
                  <span className="lp-suave">
                    {v.versao === 1 ? "Cadastrada" : "Mudada"} por {v.por}, {formatarDataHora(v.em)}
                    {v.motivo ? `. Motivo: ${v.motivo}` : ""}
                  </span>
                </span>
                {vale?.versao === v.versao && <SeloDeSituacao situacao="ok">Vale hoje</SeloDeSituacao>}
              </li>
            ))}
          </ul>
        </PainelDaAba>
      </div>
    </JanelaModal>
  );
}
