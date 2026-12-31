"use client";

/**
 * As divergências da conciliação (E30 PR 15; decisão 0079, D135, D144 e D148), como o servidor manda:
 * - sem par no sistema: a linha do extrato sem conciliação há mais de 5 dias úteis (até hoje);
 * - sem par no extrato: o pagamento, o valor a receber ou o aporte sem par num dia coberto pelo extrato importado;
 * - valor diferente: a conciliação em vigor com diferença, com a observação e o "Desfazer" à mão (D136);
 * - sem extrato para conferir: por janela de dias sem extrato importado, com o `avisoDeExtrato`. A janela que começa depois de
 *   hoje diz "aguardando o próximo extrato", não "importe" (L7 da revisão do PR 802).
 */
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { VisaoDaConciliacao } from "@erp/dominio/conciliacao";
import { BlocoDoPainel } from "../../painel/Painel";
import { aguardandoExtrato, dataCurta, textoDaJanela, textoDoItem, valorComSinal } from "./comum";

const NOME_DO_ITEM = { baixa: "Pagamento", recebivel: "Valor a receber", aporte_socio: "Aporte de sócio" } as const;

export const totalDeDivergencias = (v: VisaoDaConciliacao) =>
  v.divergencias.semParNoSistema.length + v.divergencias.semParNoExtrato.length + v.divergencias.valorDiferente.length + v.divergencias.semExtratoParaConferir.reduce((t, j) => t + j.itens.length, 0);

export function Divergencias({
  v,
  aoAbrirLinha,
  aoDesfazer,
  aoImportar,
}: {
  v: VisaoDaConciliacao;
  aoAbrirLinha: (linhaId: number) => void;
  aoDesfazer: (linhaId: number) => void;
  aoImportar: (() => void) | null;
}) {
  const d = v.divergencias;
  const linha = (id: number) => v.linhas.find((l) => l.id === id);
  const precisaImportar = d.semExtratoParaConferir.some((j) => !aguardandoExtrato(j, v.hoje));
  return (
    <div className="hor-tela" data-testid="divergencias">
      {totalDeDivergencias(v) === 0 && (
        <p className="hor-vazio" data-testid="sem-divergencias">
          Nenhuma divergência de {dataCurta(v.de)} a {dataCurta(v.ate)}.
        </p>
      )}

      {d.semExtratoParaConferir.length > 0 && (
        <BlocoDoPainel
          id="sem-extrato"
          titulo="Sem extrato para conferir"
          testid="sem-extrato-para-conferir"
          acao={
            precisaImportar &&
            aoImportar && (
              <Botao variante="secundario" onClick={aoImportar} data-testid="importar-da-divergencia">
                Importar extrato
              </Botao>
            )
          }
        >
          {precisaImportar ? (
            v.avisoDeExtrato && (
              <Aviso tipo="atencao" data-testid="aviso-de-extrato">
                {v.avisoDeExtrato}
              </Aviso>
            )
          ) : (
            <Aviso tipo="info" data-testid="aviso-aguardando-extrato">
              Aguardando o próximo extrato: estes itens são recentes e o banco ainda não pode ter mandado o extrato desses dias.
            </Aviso>
          )}
          {d.semExtratoParaConferir.map((j) => (
            <section key={`${j.de ?? ""}|${j.ate ?? ""}`} className="cc-grupo" data-testid={`janela-${j.de ?? "inicio"}-${j.ate ?? "fim"}`}>
              <h3 className="cc-titulo">
                {aguardandoExtrato(j, v.hoje) ? <SeloDeSituacao situacao="info">Aguardando</SeloDeSituacao> : <SeloDeSituacao situacao="atencao">Falta extrato</SeloDeSituacao>}{" "}
                {textoDaJanela(j, v.hoje)}
              </h3>
              <ul className="cp-lista-simples">
                {j.itens.map((i) => (
                  <li key={`${i.tipo}${i.id}`}>
                    <span>
                      {NOME_DO_ITEM[i.tipo]}: {textoDoItem(v, i.tipo, i.id)}
                    </span>
                    <span className="lp-numero">{valorComSinal(i.valorCentavos)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </BlocoDoPainel>
      )}

      {d.semParNoSistema.length > 0 && (
        <BlocoDoPainel id="sem-par-no-sistema" titulo={`Sem par no sistema (${d.semParNoSistema.length})`} testid="sem-par-no-sistema">
          <p className="lp-suave">Linhas do extrato sem conciliação há mais de 5 dias úteis: confira com o que elas batem (ou se falta lançar algo).</p>
          <ul className="cp-lista-simples">
            {d.semParNoSistema.map((x) => {
              const l = linha(x.linhaId);
              return (
                <li key={x.linhaId} data-testid={`sem-par-sistema-${x.linhaId}`}>
                  <span>
                    <strong>{l?.descricao ?? `Linha nº ${x.linhaId}`}</strong>
                    <span className="fat-apoio">
                      {dataCurta(x.dia)}, há {x.diasUteis} dias úteis
                    </span>
                  </span>
                  <span className="cc-linha__lado">
                    <span className="lp-numero">{valorComSinal(x.valorCentavos)}</span>
                    <Botao variante="secundario" onClick={() => aoAbrirLinha(x.linhaId)}>
                      Abrir a linha
                    </Botao>
                  </span>
                </li>
              );
            })}
          </ul>
        </BlocoDoPainel>
      )}

      {d.semParNoExtrato.length > 0 && (
        <BlocoDoPainel id="sem-par-no-extrato" titulo={`Sem par no extrato (${d.semParNoExtrato.length})`} testid="sem-par-no-extrato">
          <p className="lp-suave">O que o sistema registrou e não apareceu no extrato importado (há mais de 5 dias úteis de extrato depois do dia dele).</p>
          <ul className="cp-lista-simples">
            {d.semParNoExtrato.map((x) => (
              <li key={`${x.tipo}${x.id}`} data-testid={`sem-par-extrato-${x.tipo}-${x.id}`}>
                <span>
                  <strong>{NOME_DO_ITEM[x.tipo]}</strong>
                  <span className="fat-apoio">
                    {textoDoItem(v, x.tipo, x.id)}, {x.diasUteis} dias úteis de extrato depois
                  </span>
                </span>
                <span className="lp-numero">{valorComSinal(x.valorCentavos)}</span>
              </li>
            ))}
          </ul>
        </BlocoDoPainel>
      )}

      {d.valorDiferente.length > 0 && (
        <BlocoDoPainel id="valor-diferente" titulo={`Valor diferente (${d.valorDiferente.length})`} testid="valor-diferente">
          <p className="lp-suave">Conciliações em vigor com o valor do extrato diferente do sistema, com a observação de quem conciliou.</p>
          <ul className="cp-lista-simples">
            {d.valorDiferente.map((x) => {
              const l = linha(x.linhaId);
              return (
                <li key={x.conciliacaoId} data-testid={`valor-diferente-${x.conciliacaoId}`}>
                  <span>
                    <strong>{l ? `${dataCurta(l.dia)}, ${l.descricao}` : `Linha nº ${x.linhaId}`}</strong>
                    <span className="fat-apoio">
                      Extrato {valorComSinal(x.valorExtratoCentavos)}, sistema {valorComSinal(x.valorSistemaCentavos)}, diferença {valorComSinal(x.diferencaCentavos)}
                      {x.observacao ? `, ${x.observacao}` : ""}
                    </span>
                  </span>
                  <span className="cp-acoes">
                    <Botao variante="secundario" onClick={() => aoAbrirLinha(x.linhaId)}>
                      Abrir a linha
                    </Botao>
                    {v.podeConciliar && (
                      <Botao variante="secundario" onClick={() => aoDesfazer(x.linhaId)} data-testid={`desfazer-diferente-${x.conciliacaoId}`}>
                        Desfazer
                      </Botao>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </BlocoDoPainel>
      )}
    </div>
  );
}
