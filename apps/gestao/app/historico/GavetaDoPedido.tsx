"use client";

/**
 * O pedido aberto na gaveta do Histórico (decisão 0042, "Telas faltantes"; antes, a página `/historico/N`; E15 parte 2,
 * RC-17): a linha do tempo de cima para baixo, com hora, autor, lugar e o tempo desde o anterior; os tempos de cada parte
 * enviada; atrasos em destaque; imprimir e baixar a planilha. Só leitura: o domínio confere no servidor quem pode ver o
 * pedido e a página manda tudo pronto (nada é pedido daqui).
 */
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { NOME_DA_SITUACAO_DO_HISTORICO, NOME_DO_CANAL_DO_HISTORICO, textoDaDuracao, type LinhaDoTempo } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { AcoesDaLinha } from "./AcoesDaLinha";
import { hora, quando, SITUACAO_DO_PEDIDO, type PedidoLido } from "./comum";

function BotaoFechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

/** `lido` nulo: carregando (o servidor ainda está lendo o pedido). */
export function GavetaDoPedido({ id, lido, aoFechar, aoTentarDeNovo }: { id: string; lido: PedidoLido | null; aoFechar: () => void; aoTentarDeNovo: () => void }) {
  const linha = lido?.linha ?? null;
  return (
    <JanelaModal
      titulo={linha ? `${linha.rotulo} (pedido ${linha.id})` : `Pedido ${id}`}
      className="lp-gaveta hist-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="gaveta-do-pedido"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Pedido {linha?.id ?? id}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{linha ? linha.rotulo : lido ? "Linha do tempo" : "Carregando o pedido…"}</span>
            {linha && (
              <span className="cad-gaveta__sub">
                {NOME_DO_CANAL_DO_HISTORICO[linha.canal]}
                {linha.senha ? `, senha ${linha.senha}` : ""}, aberto por {linha.abertoPor}
              </span>
            )}
          </span>
        </>
      }
      rodape={<BotaoFechar />}
    >
      {!lido ? (
        <div className="lp-estado lp-estado--carregando" aria-busy="true" data-testid="pedido-carregando">
          <p>Carregando o pedido…</p>
          <span className="lp-esqueleto" aria-hidden="true" />
          <span className="lp-esqueleto" aria-hidden="true" />
          <span className="lp-esqueleto" aria-hidden="true" />
        </div>
      ) : lido.falhou ? (
        <div className="lp-estado" data-testid="pedido-erro">
          <Aviso tipo="perigo">Não deu para abrir o pedido agora. Confira a conexão e tente de novo.</Aviso>
          <Botao variante="secundario" onClick={aoTentarDeNovo}>
            Tentar de novo
          </Botao>
        </div>
      ) : linha ? (
        <LinhaDoPedido linha={linha} />
      ) : (
        <Aviso tipo="perigo">{lido.erro || "Pedido não encontrado."}</Aviso>
      )}
    </JanelaModal>
  );
}

function LinhaDoPedido({ linha }: { linha: LinhaDoTempo }) {
  const tempos = linha.tempos.filter((t) => t.etapas.length > 0);
  return (
    <>
      <p className="hist-pedido__resumo">
        {NOME_DO_CANAL_DO_HISTORICO[linha.canal]}
        {linha.senha ? `, senha do dia ${linha.senha}` : ""}. Aberto por {linha.abertoPor} em {quando(linha.abertoEm, linha.fuso, true)}. Valor enviado:{" "}
        <span className="lp-numero">{textoDosCentavos(linha.totalCentavos)}</span>.{" "}
        <SeloDeSituacao situacao={SITUACAO_DO_PEDIDO[linha.situacao]}>{NOME_DA_SITUACAO_DO_HISTORICO[linha.situacao]}</SeloDeSituacao>
      </p>
      <AcoesDaLinha linha={linha} />
      {tempos.length > 0 && (
        <section className="cad-gaveta__bloco historico__tempos" aria-label="Tempos">
          <h3 className="hist-subtitulo">Tempos</h3>
          {tempos.map((t) => (
            <div key={t.parte} className="historico__parte">
              {linha.tempos.length > 1 && <h4>Parte {t.parte}</h4>}
              <ul className="historico__etapas">
                {t.etapas.map((e, i) => (
                  <li key={i} className="historico__etapa" data-atraso={e.atraso ? "sim" : undefined}>
                    <span>{e.rotulo}</span>
                    <strong>
                      {textoDaDuracao(e.segundos)}
                      {e.padraoS ? ` (padrão ${textoDaDuracao(e.padraoS)})` : ""}
                    </strong>
                    {e.atraso && <SeloDeSituacao situacao="atencao">Atraso</SeloDeSituacao>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
      <section className="cad-gaveta__bloco" aria-label="Linha do tempo">
        <h3 className="hist-subtitulo">Linha do tempo</h3>
        <ol className="historico__eventos" data-testid="linha-do-tempo">
          {linha.eventos.map((e) => (
            <li key={e.id} className="historico__evento" data-tipo={e.tipo} data-atraso={e.atraso ? "sim" : undefined}>
              <time dateTime={e.em} className="historico__hora">
                {hora(e.em, linha.fuso)}
              </time>
              <div className="historico__oque">
                <p className="historico__texto">
                  {e.texto}
                  {e.atraso && (
                    <>
                      {" "}
                      <SeloDeSituacao situacao="atencao">Atraso</SeloDeSituacao>
                    </>
                  )}
                </p>
                <p className="historico__quem">
                  {[e.quem, e.onde ? `em ${e.onde}` : null, e.parte !== null && linha.tempos.length > 1 ? `parte ${e.parte}` : null].filter(Boolean).join(", ")}
                  {e.desdeAnteriorS !== null && e.desdeAnteriorS > 0 ? `${e.quem || e.onde ? ". " : ""}+${textoDaDuracao(e.desdeAnteriorS)}` : ""}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
