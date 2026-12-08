"use client";

/**
 * Consumo dos funcionários no mês (E17 parte 4; RC-13 §3a; decisão 0038), no modelo Painel (decisão 0042,
 * parte 10): compras com desconto de funcionário, o desconto, o que foi para a conta, o que foi quitado e o
 * saldo de hoje. O mês sai das pílulas (Este mês, Mês passado ou Outro mês); a comparação é o mesmo relatório
 * do mês anterior (a mesma rota, a mesma regra e a mesma permissão). Gestor e financeiro.
 */
import { useCallback, useEffect, useState } from "react";
import { Botao } from "@erp/interface";
import { reais, type ConsumoDoFuncionario } from "@erp/dominio/caixa";
import { textoDecimos, variacaoEmDecimos } from "@erp/dominio/relatorio-vendas";
import { chamar } from "../chamar";
import { BotaoExemplos, Campo } from "../Campo";
import { JanelaModal } from "../cadastros/JanelaModal";
import { EstadoDaLista } from "../lista-padrao";
import { BarrasDoPainel, BlocoDoPainel, LinhaDoDetalhe, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel, TopoDaGaveta, type Variacao } from "../painel/Painel";

const mesAtual = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
/** "2026-12" e -1 viram "2026-11". */
function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const NOMES_DOS_MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const nomeDoMes = (mes: string) => `${NOMES_DOS_MESES[Number(mes.slice(5, 7)) - 1]} de ${mes.slice(0, 4)}`;

type Metrica = "consumoCentavos" | "descontoCentavos" | "naContaCentavos" | "saldoCentavos";
const METRICAS: { id: Metrica; rotulo: string; icone: "recibo" | "moeda" | "dinheiro"; explicacao: string; comparar: boolean }[] = [
  { id: "consumoCentavos", rotulo: "Consumo", icone: "recibo", explicacao: "O que os funcionários consumiram no mês, antes do desconto.", comparar: true },
  { id: "descontoCentavos", rotulo: "Desconto", icone: "moeda", explicacao: "Quanto de desconto de funcionário foi dado no mês.", comparar: true },
  { id: "naContaCentavos", rotulo: "Na conta", icone: "dinheiro", explicacao: "O que foi para a conta do funcionário no mês (para pagar depois).", comparar: true },
  { id: "saldoCentavos", rotulo: "Deve hoje", icone: "dinheiro", explicacao: "O saldo de cada conta hoje: o que ainda falta pagar.", comparar: false },
];
type Periodo = "este" | "passado" | "outro";

const soma = (linhas: ConsumoDoFuncionario[] | null, f: (x: ConsumoDoFuncionario) => number) => (linhas ?? []).reduce((t, x) => t + f(x), 0);

function variacao(atual: number, anterior: number | null): Variacao | null {
  if (anterior === null) return null;
  const d = variacaoEmDecimos({ atual, anterior });
  if (d === null) return { texto: atual === 0 ? "nada, como no mês anterior" : "nada no mês anterior", bom: null };
  // Consumo, desconto e conta: subir não é bom nem ruim; o selo só informa (azul).
  return { texto: textoDecimos(d, true), bom: "neutro" };
}

export function ConsumoDosFuncionarios() {
  const [mes, setMes] = useState(mesAtual);
  const [periodo, setPeriodo] = useState<Periodo>("este");
  const [outro, setOutro] = useState(mesAtual);
  const [linhas, setLinhas] = useState<ConsumoDoFuncionario[] | null>(null);
  const [anterior, setAnterior] = useState<ConsumoDoFuncionario[] | null>(null);
  const [erro, setErro] = useState("");
  const [detalhe, setDetalhe] = useState<Metrica | "outro" | null>(null);
  const carregar = useCallback(async (m: string) => {
    setErro("");
    const [r, a] = await Promise.all([
      chamar<ConsumoDoFuncionario[]>(`/api/funcionarios/consumo?mes=${encodeURIComponent(m)}`),
      chamar<ConsumoDoFuncionario[]>(`/api/funcionarios/consumo?mes=${encodeURIComponent(somarMeses(m, -1))}`),
    ]);
    if (r.ok && r.dados) {
      setLinhas(r.dados);
      setAnterior(a.ok && a.dados ? a.dados : null);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    if (/^\d{4}-\d{2}$/.test(mes)) void carregar(mes);
  }, [mes, carregar]);

  const metrica = detalhe && detalhe !== "outro" ? METRICAS.find((x) => x.id === detalhe)! : null;
  const ordenadas = (m: Metrica) => [...(linhas ?? [])].sort((a, b) => b[m] - a[m] || a.nome.localeCompare(b.nome, "pt-BR"));

  return (
    <div className="hor-tela pn" data-testid="consumo-dos-funcionarios">
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Consumo dos funcionários</h1>
          <span className="pn__intervalo" data-testid="mes">
            {nomeDoMes(mes)}
          </span>
          <p className="hor-tela__intro">O que cada funcionário consumiu com desconto no mês, o que ficou na conta dele e o que já pagou. Toque num número para ver por pessoa.</p>
        </div>
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel
          rotulo="Mês"
          atual={periodo}
          opcoes={[
            { id: "este", texto: "Este mês", aoEscolher: () => (setPeriodo("este"), setMes(mesAtual())) },
            { id: "passado", texto: "Mês passado", aoEscolher: () => (setPeriodo("passado"), setMes(somarMeses(mesAtual(), -1))) },
            { id: "outro", texto: "Outro mês", icone: "calendario", aoEscolher: () => setDetalhe("outro") },
          ]}
        />
      </div>
      {/* Carregando com o esqueleto e erro com "Tentar de novo" (as peças da lista padrão; conferência final da 0042). */}
      {(!linhas || erro) && (
        <EstadoDaLista carregando={!linhas && !erro} erro={erro} vazio={null} textoCarregando="Carregando o consumo do mês..." aoTentarDeNovo={() => void carregar(mes)}>
          {null}
        </EstadoDaLista>
      )}
      {linhas && (
        <NumerosDoPainel rotulo="Números do mês">
          {METRICAS.map((m) => (
            <NumeroDoPainel
              key={m.id}
              id={m.id}
              rotulo={m.rotulo}
              icone={m.icone}
              valor={reais(soma(linhas, (x) => x[m.id]))}
              variacao={m.comparar ? variacao(soma(linhas, (x) => x[m.id]), anterior ? soma(anterior, (x) => x[m.id]) : null) : null}
              comparacao="vs. mês anterior"
              apoio={m.comparar ? (anterior ? `mês anterior: ${reais(soma(anterior, (x) => x[m.id]))}` : undefined) : "de todas as contas, hoje"}
              aoAbrir={linhas.length ? () => setDetalhe(m.id) : undefined}
            />
          ))}
        </NumerosDoPainel>
      )}
      {linhas && linhas.length === 0 && <p className="hor-vazio">Nenhum consumo de funcionário neste mês.</p>}
      {linhas && linhas.length > 0 && (
        <div className="pn__meio">
          <BlocoDoPainel id="por-pessoa" titulo="Consumo por funcionário">
            <BarrasDoPainel
              rotulo="Consumo por funcionário"
              linhas={ordenadas("consumoCentavos")
                .slice(0, 8)
                .map((x) => ({ chave: String(x.funcionarioId), nome: `${x.nome} (${x.compras} ${x.compras === 1 ? "compra" : "compras"})`, valor: x.consumoCentavos, texto: reais(x.consumoCentavos) }))}
            />
          </BlocoDoPainel>
          <BlocoDoPainel id="contas" titulo="Quem deve hoje">
            {linhas.every((x) => x.saldoCentavos === 0) ? (
              <p className="hor-vazio">Ninguém deve nada hoje.</p>
            ) : (
              <BarrasDoPainel
                rotulo="Saldo das contas hoje"
                cor="neutra"
                linhas={ordenadas("saldoCentavos")
                  .filter((x) => x.saldoCentavos > 0)
                  .slice(0, 8)
                  .map((x) => ({ chave: String(x.funcionarioId), nome: x.nome, valor: x.saldoCentavos, texto: reais(x.saldoCentavos) }))}
              />
            )}
          </BlocoDoPainel>
        </div>
      )}
      {linhas && linhas.length > 0 && (
        <BlocoDoPainel id="tabela" titulo="Por funcionário">
          <div className="pn-tabela__rolagem">
            <table className="pn-tabela pn-tabela--cartoes" data-testid="consumo">
              <thead>
                <tr>
                  <th scope="col">Funcionário</th>
                  <th scope="col">Compras</th>
                  <th scope="col">Consumo</th>
                  <th scope="col">Desconto</th>
                  <th scope="col">Na conta</th>
                  <th scope="col">Pagou da conta</th>
                  <th scope="col">Deve hoje</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((x) => (
                  <tr key={x.funcionarioId}>
                    <th scope="row">{x.nome}</th>
                    <td data-rotulo="Compras">{x.compras}</td>
                    <td data-rotulo="Consumo">{reais(x.consumoCentavos)}</td>
                    <td data-rotulo="Desconto">{reais(x.descontoCentavos)}</td>
                    <td data-rotulo="Na conta">{reais(x.naContaCentavos)}</td>
                    <td data-rotulo="Pagou da conta">{reais(x.quitadoCentavos)}</td>
                    <td data-rotulo="Deve hoje">{reais(x.saldoCentavos)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  <td data-rotulo="Compras">{soma(linhas, (x) => x.compras)}</td>
                  <td data-rotulo="Consumo">{reais(soma(linhas, (x) => x.consumoCentavos))}</td>
                  <td data-rotulo="Desconto">{reais(soma(linhas, (x) => x.descontoCentavos))}</td>
                  <td data-rotulo="Na conta">{reais(soma(linhas, (x) => x.naContaCentavos))}</td>
                  <td data-rotulo="Pagou da conta">{reais(soma(linhas, (x) => x.quitadoCentavos))}</td>
                  <td data-rotulo="Deve hoje">{reais(soma(linhas, (x) => x.saldoCentavos))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </BlocoDoPainel>
      )}

      {metrica && linhas && (
        <JanelaModal
          titulo={metrica.rotulo}
          tituloVisivel={<TopoDaGaveta olho={`Consumo dos funcionários, ${nomeDoMes(mes)}`} titulo={metrica.rotulo} />}
          sujo={false}
          aoMexer={() => undefined}
          aoFechar={() => setDetalhe(null)}
          className="lp-gaveta pn-gaveta"
          data-testid="detalhe"
        >
          <div className="pn-detalhe">
            <p className="pn-detalhe__valor">{reais(soma(linhas, (x) => x[metrica.id]))}</p>
            <p>{metrica.explicacao}</p>
            {metrica.comparar && anterior && (
              <div className="pn-detalhe__parte">
                <h3>Mês anterior</h3>
                <LinhaDoDetalhe nome={nomeDoMes(somarMeses(mes, -1))} valor={reais(soma(anterior, (x) => x[metrica.id]))} />
              </div>
            )}
            <div className="pn-detalhe__parte">
              <h3>Por funcionário</h3>
              {ordenadas(metrica.id).map((x) => (
                <LinhaDoDetalhe key={x.funcionarioId} nome={x.nome} valor={reais(x[metrica.id])} />
              ))}
            </div>
          </div>
        </JanelaModal>
      )}

      {detalhe === "outro" && (
        <JanelaModal
          titulo="Outro mês"
          tituloVisivel={<TopoDaGaveta olho="Consumo dos funcionários" titulo="Outro mês" />}
          sujo={false}
          aoMexer={() => undefined}
          aoFechar={() => setDetalhe(null)}
          className="lp-gaveta pn-gaveta"
          data-testid="janela-mes"
          rodape={
            <Botao
              onClick={() => {
                if (!/^\d{4}-\d{2}$/.test(outro)) return;
                setPeriodo(outro === mesAtual() ? "este" : outro === somarMeses(mesAtual(), -1) ? "passado" : "outro");
                setMes(outro);
                setDetalhe(null);
              }}
            >
              Ver o mês
            </Botao>
          }
        >
          <div className="pn-detalhe">
            <BotaoExemplos />
            <Campo rotulo="Mês" explicacao="Escolha o mês do relatório." exemplo="2026-12" type="month" value={outro} max={mesAtual()} onChange={(e) => setOutro(e.target.value)} />
          </div>
        </JanelaModal>
      )}
    </div>
  );
}
