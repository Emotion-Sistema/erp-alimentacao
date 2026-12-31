"use client";

/**
 * A aba "Agenda" dos Valores a receber (E30 PR 12; decisão 0079, adendo do PR 11; H16 com a resposta R4; H25), no modelo painel
 * (decisão 0042): o que cai em cada dia e em cada forma de pagamento (bruto, taxa e líquido), pela data em que o dinheiro cai.
 * - O que está SEM taxa cadastrada fica à parte e em destaque, com "Taxa não cadastrada" e o botão de cadastrar (ou de abrir a
 *   taxa que existe, mas começa depois da venda): nunca como zero, e fora dos totais (sem a taxa não há data).
 * - O número `calculando` em destaque (revisão do PR 785, L2): o sistema ainda está calculando aquelas vendas (venda nova ou a
 *   taxa que mudou); os totais podem mudar nos próximos minutos (o ano inteiro leva cerca de 20 minutos).
 * - Também as faturas das empresas fechadas e em aberto e o que os funcionários devem hoje (lidos da fonte; sem data: D84).
 * - O dia da tabela abre a gaveta do dia, com cada valor a receber e a taxa usada.
 */
import Link from "next/link";
import { useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  NOME_DO_FATO_DO_RECEBIVEL,
  nomeDaRegra,
  percentualDaTaxa,
  type SemTaxaDaForma,
  type TaxaCadastrada,
  type ValoresAReceber,
} from "@erp/dominio/valores-a-receber";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";
import { dataCurta } from "./GavetaDaTaxa";
import type { RegraInicial } from "./FormularioDaTaxa";

export const PERIODOS = ["proximos7", "proximos45", "ultimos30", "ultimos365"] as const;
export type Periodo = (typeof PERIODOS)[number];
const NOME_DO_PERIODO: Record<Periodo, string> = { proximos7: "Próximos 7 dias", proximos45: "Próximos 45 dias", ultimos30: "Últimos 30 dias", ultimos365: "Últimos 12 meses" };
const maisDias = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** De e até do período, pela data em que o dinheiro cai (o servidor aceita até 366 dias). */
export function datasDoPeriodo(p: Periodo, hoje: string): { de: string; ate: string } {
  if (p === "proximos7") return { de: hoje, ate: maisDias(hoje, 7) };
  if (p === "ultimos30") return { de: maisDias(hoje, -30), ate: hoje };
  if (p === "ultimos365") return { de: maisDias(hoje, -365), ate: hoje };
  return { de: hoje, ate: maisDias(hoje, 45) };
}
const quantas = (n: number) => (n === 1 ? "1 venda" : `${n.toLocaleString("pt-BR")} vendas`);
const mesCurto = (m: string) => m.split("-").reverse().join("/");

/**
 * A regra que resolve o que está sem taxa: a da bandeira da linha ou a de todas as bandeiras da forma (para abrir), ou a regra
 * nova de todas as bandeiras (para cadastrar). Com a regra existente (revisão do PR 792, M1), a situação:
 * - "calculando": uma versão já vale desde a última venda da linha (o worker ainda não passou: os valores aparecem em minutos);
 * - "comeca_depois": nenhuma versão vale desde a última venda (a versão cadastrada começa depois dessas vendas).
 */
export function regraDoSemTaxa(
  s: SemTaxaDaForma,
  taxas: TaxaCadastrada[],
): { existente: TaxaCadastrada | null; situacao: "sem_regra" | "calculando" | "comeca_depois"; inicial: RegraInicial } {
  const inicial: RegraInicial = { maquininha: s.maquininha, forma: s.forma, bandeira: null };
  const candidatas = [
    taxas.find((t) => t.maquininha === s.maquininha && t.forma === s.forma && t.bandeira === s.bandeira),
    taxas.find((t) => t.maquininha === s.maquininha && t.forma === s.forma && t.bandeira === null),
  ].filter((t): t is TaxaCadastrada => !!t);
  if (candidatas.length === 0) return { existente: null, situacao: "sem_regra", inicial };
  const valendo = candidatas.find((t) => t.versoes.some((v) => v.vigenteDesde <= s.ultimaVenda));
  return valendo ? { existente: valendo, situacao: "calculando", inicial } : { existente: candidatas[0]!, situacao: "comeca_depois", inicial };
}

export function Agenda({
  dados,
  taxas,
  periodo,
  podeGerenciar,
  aoEscolherPeriodo,
  aoCadastrar,
  aoAbrirTaxa,
  aoLerDeNovo,
}: {
  dados: ValoresAReceber;
  taxas: TaxaCadastrada[];
  periodo: Periodo;
  podeGerenciar: boolean;
  aoEscolherPeriodo: (p: Periodo) => void;
  aoCadastrar: (inicial: RegraInicial) => void;
  aoAbrirTaxa: (id: number) => void;
  aoLerDeNovo: () => void;
}) {
  const [diaAberto, setDiaAberto] = useState<string | null>(null);
  const t = dados.totais;
  return (
    <div className="hor-tela pn" data-testid="agenda">
      <div className="pn__filtros">
        <PeriodosDoPainel atual={periodo} opcoes={PERIODOS.map((p) => ({ id: p, texto: NOME_DO_PERIODO[p], aoEscolher: () => aoEscolherPeriodo(p) }))} />
      </div>
      {dados.calculando > 0 && (
        <Aviso tipo="atencao" data-testid="aviso-calculando">
          <span role="status">
            <strong>Calculando {quantas(dados.calculando)} no cartão</strong> (vendas novas ou a taxa que mudou). Os totais podem mudar nos próximos
            minutos: mudar a taxa de um ano inteiro leva cerca de 20 minutos.
          </span>{" "}
          <Botao variante="secundario" onClick={aoLerDeNovo} data-testid="ler-de-novo">
            Ler de novo
          </Botao>
        </Aviso>
      )}
      {dados.semTaxa.quantidade > 0 && (
        <BlocoDoPainel id="sem-taxa" titulo="Taxa não cadastrada" testid="sem-taxa" className="vr-sem-taxa">
          <Aviso tipo="atencao">
            {quantas(dados.semTaxa.quantidade)} no cartão, <strong>{reais(dados.semTaxa.brutoCentavos)}</strong> brutos, ainda sem taxa cadastrada. Sem a
            taxa não dá para saber quanto vai cair nem quando: elas ficam fora dos totais até a taxa ser cadastrada.
          </Aviso>
          <div className="pn-tabela__rolagem">
            <table className="pn-tabela pn-tabela--cartoes" data-testid="tabela-sem-taxa">
              <thead>
                <tr>
                  <th scope="col">Maquininha e forma</th>
                  <th scope="col">Vendas</th>
                  <th scope="col">Bruto</th>
                  <th scope="col">Taxa</th>
                  <th scope="col">Vendas de</th>
                  <th scope="col">
                    <span className="lp-so-leitor">Ação</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {dados.semTaxa.porForma.map((s) => {
                  const { existente, situacao, inicial } = regraDoSemTaxa(s, taxas);
                  const id = `${s.maquininha}-${s.forma}-${s.bandeira ?? "todas"}`;
                  return (
                    <tr key={id} data-testid={`sem-taxa-${id}`}>
                      <th scope="row">{nomeDaRegra(s)}</th>
                      <td data-rotulo="Vendas">{s.quantidade.toLocaleString("pt-BR")}</td>
                      <td data-rotulo="Bruto">{reais(s.brutoCentavos)}</td>
                      <td data-rotulo="Taxa">
                        <SeloDeSituacao situacao="urgente">Taxa não cadastrada</SeloDeSituacao>
                      </td>
                      <td data-rotulo="Vendas de">
                        {s.primeiraVenda === s.ultimaVenda ? dataCurta(s.primeiraVenda) : `${dataCurta(s.primeiraVenda)} a ${dataCurta(s.ultimaVenda)}`}
                      </td>
                      <td data-rotulo="Ação">
                        {existente ? (
                          <>
                            <Botao variante="secundario" onClick={() => aoAbrirTaxa(existente.id)} data-testid={`abrir-taxa-${id}`}>
                              Abrir a taxa
                            </Botao>
                            <span className="lp-suave vr-situacao" data-testid={`situacao-${id}`}>
                              {situacao === "calculando"
                                ? "A taxa já foi cadastrada. Calculando: os valores aparecem em alguns minutos."
                                : "A taxa existe, mas a versão cadastrada começa depois dessas vendas: mude o \"vale a partir de\"."}
                            </span>
                          </>
                        ) : podeGerenciar ? (
                          <Botao variante="secundario" onClick={() => aoCadastrar(inicial)} data-testid={`cadastrar-taxa-${id}`}>
                            Cadastrar a taxa
                          </Botao>
                        ) : (
                          <span className="lp-suave">O financeiro cadastra</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </BlocoDoPainel>
      )}
      <NumerosDoPainel rotulo={`Valores a receber de ${dataCurta(dados.de)} a ${dataCurta(dados.ate)}`}>
        <NumeroDoPainel id="bruto" rotulo="Bruto" icone="dinheiro" valor={reais(t.brutoCentavos)} apoio={quantas(t.quantidade)} />
        <NumeroDoPainel id="taxa" rotulo="Taxa" icone="recibo" valor={reais(t.taxaCentavos)} />
        <NumeroDoPainel id="liquido" rotulo="Líquido (o que cai)" icone="moeda" valor={reais(t.liquidoCentavos)} />
      </NumerosDoPainel>
      <BlocoDoPainel id="por-dia" titulo={`O que cai em cada dia (${dataCurta(dados.de)} a ${dataCurta(dados.ate)})`} testid="por-dia">
        {dados.porDia.length === 0 ? (
          <p className="hor-vazio">Nada com taxa cadastrada cai neste período. Escolha outro período ou cadastre a taxa que falta.</p>
        ) : (
          <div className="pn-tabela__rolagem">
            <table className="pn-tabela pn-tabela--cartoes" data-testid="tabela-por-dia">
              <thead>
                <tr>
                  <th scope="col">Dia em que cai</th>
                  <th scope="col">Vendas</th>
                  <th scope="col">Bruto</th>
                  <th scope="col">Taxa</th>
                  <th scope="col">Líquido</th>
                </tr>
              </thead>
              <tbody>
                {dados.porDia.map((d) => (
                  <tr key={d.dia} data-testid={`dia-${d.dia}`}>
                    <th scope="row">
                      <button type="button" className="fat-abrir" onClick={() => setDiaAberto(d.dia)} aria-haspopup="dialog" aria-label={`Abrir o dia ${dataCurta(d.dia)}`}>
                        {dataCurta(d.dia)}
                      </button>
                    </th>
                    <td data-rotulo="Vendas">{d.quantidade.toLocaleString("pt-BR")}</td>
                    <td data-rotulo="Bruto">{reais(d.brutoCentavos)}</td>
                    <td data-rotulo="Taxa">{reais(d.taxaCentavos)}</td>
                    <td data-rotulo="Líquido">{reais(d.liquidoCentavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </BlocoDoPainel>
      {dados.porForma.length > 0 && (
        <BlocoDoPainel id="por-forma" titulo="Por forma de pagamento" testid="por-forma">
          <div className="pn-tabela__rolagem">
            <table className="pn-tabela pn-tabela--cartoes" data-testid="tabela-por-forma">
              <thead>
                <tr>
                  <th scope="col">Maquininha e forma</th>
                  <th scope="col">Vendas</th>
                  <th scope="col">Bruto</th>
                  <th scope="col">Taxa</th>
                  <th scope="col">Líquido</th>
                </tr>
              </thead>
              <tbody>
                {dados.porForma.map((f) => (
                  <tr key={`${f.maquininha}-${f.forma}-${f.bandeira ?? ""}`}>
                    <th scope="row">{nomeDaRegra(f)}</th>
                    <td data-rotulo="Vendas">{f.quantidade.toLocaleString("pt-BR")}</td>
                    <td data-rotulo="Bruto">{reais(f.brutoCentavos)}</td>
                    <td data-rotulo="Taxa">{reais(f.taxaCentavos)}</td>
                    <td data-rotulo="Líquido">{reais(f.liquidoCentavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </BlocoDoPainel>
      )}
      <BlocoDoPainel id="outros" titulo="Também a receber (sem data)" testid="outros-a-receber">
        {dados.faturasDasEmpresas.length === 0 ? (
          <p className="lp-suave">Nenhuma fatura de empresa fechada em aberto.</p>
        ) : (
          <div className="pn-tabela__rolagem">
            <table className="pn-tabela pn-tabela--cartoes" data-testid="faturas-a-receber">
              <thead>
                <tr>
                  <th scope="col">Fatura da empresa</th>
                  <th scope="col">Mês</th>
                  <th scope="col">Total</th>
                  <th scope="col">Recebido</th>
                  <th scope="col">Em aberto</th>
                </tr>
              </thead>
              <tbody>
                {dados.faturasDasEmpresas.map((f) => (
                  <tr key={`${f.convenioId}-${f.mes}`}>
                    <th scope="row">{f.empresa}</th>
                    <td data-rotulo="Mês">{mesCurto(f.mes)}</td>
                    <td data-rotulo="Total">{reais(f.totalCentavos)}</td>
                    <td data-rotulo="Recebido">{reais(f.quitadoCentavos)}</td>
                    <td data-rotulo="Em aberto">{reais(f.emAbertoCentavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p data-testid="conta-dos-funcionarios">
          {dados.contasDosFuncionarios.quantidade === 0
            ? "Nenhum funcionário deve na conta hoje."
            : `${dados.contasDosFuncionarios.quantidade === 1 ? "1 funcionário deve" : `${dados.contasDosFuncionarios.quantidade} funcionários devem`} ${reais(dados.contasDosFuncionarios.saldoCentavos)} na conta hoje.`}{" "}
          <Link href="/financeiro/faturas">Ver as faturas</Link> ou <Link href="/financeiro">as contas dos funcionários</Link>.
        </p>
      </BlocoDoPainel>
      {diaAberto && <GavetaDoDia dia={diaAberto} dados={dados} aoFechar={() => setDiaAberto(null)} />}
    </div>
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

/** A gaveta do dia: cada valor a receber que cai nele, com a taxa usada (só leitura). */
function GavetaDoDia({ dia, dados, aoFechar }: { dia: string; dados: ValoresAReceber; aoFechar: () => void }) {
  const itens = dados.itens.filter((i) => i.dataPrevista === dia);
  const soma = dados.porDia.find((d) => d.dia === dia);
  return (
    <JanelaModal
      titulo={`O que cai em ${dataCurta(dia)}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-dia"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Valores a receber</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">Cai em {dataCurta(dia)}</span>
            {soma && <span className="cad-gaveta__sub">Líquido {reais(soma.liquidoCentavos)}</span>}
          </span>
        </>
      }
      rodape={<Fechar />}
    >
      <div className="pn-detalhe">
        {dados.cortado && <Aviso tipo="info">A lista mostra os 500 primeiros valores do período; os totais do dia somam todos.</Aviso>}
        <ul className="cp-lista-simples" aria-label="Valores a receber do dia" data-testid="itens-do-dia">
          {itens.map((i) => (
            <li key={i.id}>
              <span>
                <strong>
                  {NOME_DO_FATO_DO_RECEBIVEL[i.fato]}: {reais(i.brutoCentavos)}
                </strong>{" "}
                ({nomeDaRegra(i)}), venda de {dataCurta(i.diaDaVenda)}
                <br />
                <span className="lp-suave">
                  Taxa {i.taxa ? `${percentualDaTaxa(i.taxa.taxaMilesimos)} (${i.taxa.empresa}, versão ${i.taxa.versao})` : "não cadastrada"}: {reais(i.taxaCentavos ?? 0)}; líquido{" "}
                  {reais(i.liquidoCentavos ?? 0)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </JanelaModal>
  );
}
