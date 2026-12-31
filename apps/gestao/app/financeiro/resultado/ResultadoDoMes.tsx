"use client";

/**
 * Resultado do mês (E30 PR 18, decisão 0079), no modelo Painel (decisão 0042): quanto a casa ganhou ou perdeu no mês, por
 * competência ou por caixa, separado por frente (cozinha, cafeteria, delivery e comum). Os números vêm prontos do servidor; a
 * tela não soma nada. Todo número abre a origem numa gaveta: a lista dos registros que formam o número (a mesma do servidor), e a
 * tela confere que a soma da lista é o número que está na tela (se não for, avisa e atualiza).
 * O pró-labore: o nome de cada sócio só para quem tem `financeiro.socios` (o servidor nem manda para os outros).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { nomeDoMes } from "@erp/dominio/financeiro";
import {
  FRENTES_DO_RESULTADO,
  NOME_DA_FRENTE_DO_RESULTADO,
  NOME_DA_SECAO,
  NOME_DO_REGIME_DO_RESULTADO,
  NOME_DO_TIPO_DA_ORIGEM,
  outroMes,
  REGIMES_DO_RESULTADO,
  TEXTO_DE_COMO_REPARTE,
  type FrenteDoResultado,
  type LinhaDoResultadoDoMes,
  type OrigemDoResultado,
  type PorFrente,
  type RegimeDoResultado,
  type ResultadoDoMes as Dados,
  type SecaoDoResultado,
} from "@erp/dominio/resultado";
import { chamar } from "../../chamar";
import { JanelaModal } from "../../pecas/JanelaModal";
import { EstadoDaLista } from "../../lista-padrao";
import { BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel, TopoDaGaveta } from "../../painel/Painel";
import "./resultado.css";

const dataCurta = (dia: string) => dia.split("-").reverse().join("/");
const plural = (n: number, um: string, varios: string) => (n === 1 ? `1 ${um}` : `${n.toLocaleString("pt-BR")} ${varios}`);

/** O número aberto na gaveta: a linha (ou a sorveteria), a frente (ou a linha inteira) e o valor que a lista tem de somar. */
type Aberto = { linha: string; nome: string; frente: FrenteDoResultado | null; esperado: number };

export function ResultadoDoMes() {
  // Sem mês escolhido, o servidor responde o mês de hoje no fuso da loja (e ele vira o limite do "Mês seguinte").
  const [mes, setMes] = useState<string | null>(null);
  const [mesDeHoje, setMesDeHoje] = useState<string | null>(null);
  const [regime, setRegime] = useState<RegimeDoResultado>("competencia");
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [aberto, setAberto] = useState<Aberto | null>(null);

  const carregar = useCallback(async (m: string | null, r: RegimeDoResultado) => {
    setErro("");
    setDados(null);
    const resp = await chamar<Dados>(`/api/financeiro/resultado?${m ? `mes=${encodeURIComponent(m)}&` : ""}regime=${r}`);
    if (resp.ok && resp.dados) {
      setDados(resp.dados);
      if (m === null) setMesDeHoje(resp.dados.mes);
    } else setErro(resp.mensagem);
  }, []);
  const mesMostrado = mes ?? mesDeHoje;
  useEffect(() => {
    void carregar(mes, regime);
  }, [carregar, mes, regime]);

  const abrir = (linha: string, nome: string, frente: FrenteDoResultado | null, esperado: number) => setAberto({ linha, nome, frente, esperado });
  const vazio = dados !== null && dados.linhas.every((l) => l.registros === 0) && dados.sorveteria.dias === 0;

  return (
    <div className="hor-tela pn res" data-testid="resultado-do-mes">
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Resultado do mês</h1>
          <p className="hor-tela__intro">
            Quanto a casa ganhou ou perdeu no mês, por frente. Vem sozinho do Faturamento, das contas a pagar, do estoque e do movimento dos sócios. Toque num número
            para ver de onde ele vem.
          </p>
        </div>
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel rotulo="Como contar" atual={regime} opcoes={REGIMES_DO_RESULTADO.map((r) => ({ id: r, texto: NOME_DO_REGIME_DO_RESULTADO[r], aoEscolher: () => setRegime(r) }))} />
        {mesMostrado && mesDeHoje && (
          <nav className="res-mes" aria-label="Mês">
            <Botao variante="secundario" onClick={() => setMes(outroMes(mesMostrado, -1))} disabled={mesMostrado <= "2020-01"} data-testid="mes-anterior">
              Mês anterior
            </Botao>
            <strong className="res-mes__nome" data-testid="mes" aria-live="polite">
              {nomeDoMes(mesMostrado)}
            </strong>
            <Botao variante="secundario" onClick={() => setMes(outroMes(mesMostrado, 1))} disabled={mesMostrado >= mesDeHoje} data-testid="mes-seguinte">
              Mês seguinte
            </Botao>
          </nav>
        )}
      </div>

      {(!dados || erro) && (
        <EstadoDaLista carregando={!dados && !erro} erro={erro} vazio={null} textoCarregando="Somando o resultado do mês..." aoTentarDeNovo={() => void carregar(mes, regime)}>
          {null}
        </EstadoDaLista>
      )}

      {dados && (
        <>
          <NumerosDoPainel rotulo="Números do mês">
            <NumeroDoPainel id="receitas" rotulo="Receitas" icone="recibo" valor={reais(dados.secoes.receitas.totalCentavos)} />
            <NumeroDoPainel id="custo" rotulo="Custo das vendas" icone="caixa" valor={reais(dados.secoes.custo.totalCentavos)} />
            <NumeroDoPainel id="despesas" rotulo="Despesas da operação" icone="dinheiro" valor={reais(dados.secoes.despesas.totalCentavos)} />
            <NumeroDoPainel id="operacao" rotulo="Resultado da operação" icone="grafico" valor={reais(dados.operacao.totalCentavos)} />
            {dados.resultado && <NumeroDoPainel id="resultado" rotulo="Resultado do mês" icone="moeda" valor={reais(dados.resultado.totalCentavos)} apoio="Depois do pró-labore e dos investimentos" />}
          </NumerosDoPainel>
          <Pendencias dados={dados} />
          <p className="pn__nota res-nota" data-testid="como-conta">
            {dados.regime === "competencia"
              ? "Por competência: cada coisa no mês em que aconteceu. A venda no dia dela, a conta a pagar no mês de referência, o custo no dia da baixa do estoque pela ficha técnica. A compra do estoque entra no custo quando a mercadoria é vendida."
              : "Por caixa: o dinheiro no mês em que entrou ou saiu. O cartão no dia em que cai, a conta no dia do pagamento, a conta do funcionário e a fatura da empresa quando são pagas. A baixa do estoque não entra: conta o pagamento das compras."}{" "}
            Aportes e retiradas dos sócios ficam fora. É um resultado gerencial, não o balanço do contador.
          </p>
          {vazio && (
            <p className="hor-vazio" data-testid="vazio">
              Nada deste mês entrou no financeiro ainda. As vendas aparecem quando o fechamento do caixa é conferido; as contas, quando são lançadas em Contas a pagar.
            </p>
          )}
          <BlocoDoPainel id="por-frente" titulo="Por frente">
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes res-tabela" data-testid="tabela-do-resultado">
                <caption className="res-tabela__legenda">O resultado de {nomeDoMes(dados.mes)}, por {dados.regime === "competencia" ? "competência" : "caixa"}, em reais. Cada valor abre a lista que o forma.</caption>
                <thead>
                  <tr>
                    <th scope="col">Linha</th>
                    {FRENTES_DO_RESULTADO.map((f) => (
                      <th key={f} scope="col">
                        {NOME_DA_FRENTE_DO_RESULTADO[f]}
                      </th>
                    ))}
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {(["receitas", "custo", "despesas"] as const).map((s) => (
                    <Secao key={s} secao={s} dados={dados} abrir={abrir} />
                  ))}
                  <Total nome="Resultado da operação" valores={dados.operacao.porFrente} total={dados.operacao.totalCentavos} forte testid="total-operacao" />
                  {dados.resultado ? (
                    <>
                      <Secao secao="abaixo" dados={dados} abrir={abrir} />
                      <Total nome="Resultado do mês" valores={dados.resultado.porFrente} total={dados.resultado.totalCentavos} forte testid="total-resultado" />
                    </>
                  ) : (
                    <tr className="res-secao" data-testid="so-para-os-socios">
                      <th scope="row" colSpan={FRENTES_DO_RESULTADO.length + 2}>
                        As linhas dos sócios aparecem só para os sócios.
                      </th>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </BlocoDoPainel>
          <div className="pn__meio res-apoio">
            <BlocoDoPainel id="sorveteria" titulo="Sorveteria 60 Sabores (à parte)">
              <p className="res-apoio__texto">É franquia com sistema próprio: o fechamento do dia, copiado do sistema dela, fica fora de todos os números acima.</p>
              <ValorQueAbre
                valor={dados.sorveteria.totalCentavos}
                registros={dados.sorveteria.dias}
                rotulo="Sorveteria 60 Sabores"
                aoAbrir={() => abrir("sorveteria", "Sorveteria 60 Sabores (à parte)", null, dados.sorveteria.totalCentavos)}
                testid="sorveteria"
              />
              <span className="res-apoio__texto">{plural(dados.sorveteria.dias, "dia lançado", "dias lançados")}</span>
            </BlocoDoPainel>
            {dados.comprasDoEstoque && (
              <BlocoDoPainel id="compras" titulo="Compras do estoque (fora da soma)">
                <p className="res-apoio__texto" data-testid="compras-do-estoque">
                  {reais(dados.comprasDoEstoque.totalCentavos)} em {plural(dados.comprasDoEstoque.contas, "conta", "contas")} de compras recebidas no estoque com competência neste mês.
                  Elas entram no custo quando a mercadoria sai do estoque (a baixa da ficha técnica ou a perda); no resultado por caixa, entra o
                  pagamento delas.
                </p>
                <p className="res-apoio__texto" data-testid="aviso-fora-de-ficha">
                  Item fora de ficha técnica (limpeza, embalagem) só entra no resultado quando a saída dele é registrada no estoque (perda ou
                  consumo).
                </p>
              </BlocoDoPainel>
            )}
          </div>
        </>
      )}

      {aberto && dados && <GavetaDaOrigem dados={dados} aberto={aberto} aoFechar={() => setAberto(null)} aoAtualizar={() => void carregar(mes, regime)} />}
    </div>
  );
}

function Pendencias({ dados }: { dados: Dados }) {
  const p = dados.pendencias;
  return (
    <div className="res-avisos" data-testid="pendencias">
      {dados.mesAberto && (
        <Aviso tipo="info">
          {dados.regime === "caixa"
            ? "O mês ainda não terminou: os números são até agora, e incluem o que ainda vai cair dos cartões até o fim do mês."
            : "O mês ainda não terminou: os números são até agora."}
        </Aviso>
      )}
      {dados.contaNaTaxaDeCartao && (
        <Aviso tipo="atencao">
          Há conta lançada à mão na categoria Taxas de cartão neste mês: ela pode somar com a taxa calculada nas vendas. Confira se não é a mesma
          taxa contada duas vezes.
        </Aviso>
      )}
      {p.fechamentosEsperando > 0 && (
        <Aviso tipo="atencao">
          {p.fechamentosEsperando === 1 ? "1 fechamento de caixa deste mês ainda não entrou" : `${p.fechamentosEsperando} fechamentos de caixa deste mês ainda não entraram`} no financeiro (esperam a conferência). As vendas
          deles aparecem aqui quando entrarem.
        </Aviso>
      )}
      {p.cartaoSemTaxa.quantidade > 0 && (
        <Aviso tipo="atencao">
          {plural(p.cartaoSemTaxa.quantidade, "venda no cartão", "vendas no cartão")} ({reais(p.cartaoSemTaxa.brutoCentavos)}) {p.cartaoSemTaxa.quantidade === 1 ? "está" : "estão"} sem
          taxa cadastrada: a taxa {p.cartaoSemTaxa.quantidade === 1 ? "dela" : "delas"} não entrou
          {dados.regime === "caixa" ? " e, no resultado por caixa, a venda também não, porque sem taxa não há o dia em que o dinheiro cai" : ""}. Cadastre a taxa em Valores a
          receber.
        </Aviso>
      )}
      {p.cartaoCalculando > 0 && <Aviso tipo="info">{`O sistema ainda está calculando ${plural(p.cartaoCalculando, "venda no cartão", "vendas no cartão")} em Valores a receber: a taxa entra em alguns minutos.`}</Aviso>}
    </div>
  );
}

/** Um valor que abre a origem (só quando há registro); sem registro, o valor puro. */
function ValorQueAbre({ valor, registros, rotulo, aoAbrir, testid }: { valor: number; registros: number; rotulo: string; aoAbrir: () => void; testid?: string }) {
  if (registros === 0 && valor === 0)
    return (
      <span className="res-valor res-valor--puro res-valor--zero" data-testid={testid}>
        {reais(0)}
      </span>
    );
  return (
    <button type="button" className="res-valor" onClick={aoAbrir} aria-haspopup="dialog" aria-label={`De onde vem: ${rotulo}, ${reais(valor)}`} data-testid={testid}>
      {reais(valor)}
    </button>
  );
}

function Secao({ secao, dados, abrir }: { secao: SecaoDoResultado; dados: Dados; abrir: (linha: string, nome: string, frente: FrenteDoResultado | null, esperado: number) => void }) {
  const linhas = dados.linhas.filter((l) => l.secao === secao);
  const totalDaSecao = dados.secoes[secao];
  if (!totalDaSecao || (secao === "abaixo" && linhas.length === 0)) return null;
  return (
    <>
      <tr className="res-secao">
        <th scope="rowgroup" colSpan={FRENTES_DO_RESULTADO.length + 2}>
          {NOME_DA_SECAO[secao]}
        </th>
      </tr>
      {linhas.map((l) => (
        <Linha key={l.chave} linha={l} dados={dados} abrir={abrir} />
      ))}
      <Total nome={secao === "abaixo" ? "Total do pró-labore e dos investimentos" : `Total de ${NOME_DA_SECAO[secao].toLocaleLowerCase("pt-BR")}`} valores={totalDaSecao.porFrente} total={totalDaSecao.totalCentavos} testid={`total-${secao}`} />
    </>
  );
}

function Linha({ linha: l, dados, abrir }: { linha: LinhaDoResultadoDoMes; dados: Dados; abrir: (linha: string, nome: string, frente: FrenteDoResultado | null, esperado: number) => void }) {
  // O pró-labore abre só para os sócios (R6); para os outros, o número somado, sem a lista.
  const abre = l.chave !== "pro_labore" || dados.veSocios;
  const celula = (frente: FrenteDoResultado | null, valor: number) =>
    abre && valor !== 0 ? (
      <ValorQueAbre valor={valor} registros={l.registros} rotulo={`${l.nome}${frente ? `, ${NOME_DA_FRENTE_DO_RESULTADO[frente]}` : ""}`} aoAbrir={() => abrir(l.chave, l.nome, frente, valor)} />
    ) : (
      <span className={`res-valor res-valor--puro${valor === 0 ? " res-valor--zero" : ""}`}>{reais(valor)}</span>
    );
  return (
    <>
      <tr className="res-linha" data-linha={l.chave}>
        <th scope="row">
          <span className="res-linha__nome">{l.nome}</span>
          {/* O grupo do plano de contas, quando não é o nome da seção nem o da linha. */}
          {l.grupo !== l.nome && l.grupo !== NOME_DA_SECAO[l.secao] && <span className="res-linha__grupo">{l.grupo}</span>}
        </th>
        {FRENTES_DO_RESULTADO.map((f) => (
          <td key={f} data-rotulo={NOME_DA_FRENTE_DO_RESULTADO[f]} className={l.porFrente[f] === 0 ? "res-celula--zero" : undefined}>
            {celula(f, l.porFrente[f])}
          </td>
        ))}
        <td data-rotulo="Total" className="res-linha__total">
          {celula(null, l.totalCentavos)}
        </td>
      </tr>
      {l.chave === "pro_labore" &&
        dados.proLaborePorSocio?.map((p) => (
          <tr key={p.socioId} className="res-linha res-linha--socio" data-testid="pro-labore-do-socio">
            <th scope="row">
              <span className="res-linha__nome">{p.socio}</span>
            </th>
            {FRENTES_DO_RESULTADO.map((f) => (
              <td key={f} data-rotulo={NOME_DA_FRENTE_DO_RESULTADO[f]} className={f !== "comum" || p.totalCentavos === 0 ? "res-celula--zero" : undefined}>
                <span className="res-valor res-valor--puro">{reais(f === "comum" ? p.totalCentavos : 0)}</span>
              </td>
            ))}
            <td data-rotulo="Total">
              <span className="res-valor res-valor--puro">{reais(p.totalCentavos)}</span>
            </td>
          </tr>
        ))}
    </>
  );
}

function Total({ nome, valores, total, forte, testid }: { nome: string; valores: PorFrente; total: number; forte?: boolean; testid: string }) {
  return (
    <tr className={`res-total${forte ? " res-total--forte" : ""}`} data-testid={testid}>
      <th scope="row">{nome}</th>
      {FRENTES_DO_RESULTADO.map((f) => (
        <td key={f} data-rotulo={NOME_DA_FRENTE_DO_RESULTADO[f]} className={valores[f] === 0 ? "res-celula--zero" : undefined}>
          {reais(valores[f])}
        </td>
      ))}
      <td data-rotulo="Total">{reais(total)}</td>
    </tr>
  );
}

/** A gaveta "de onde vem este número": a lista do servidor, com a soma conferida contra o número da tela. */
function GavetaDaOrigem({ dados, aberto, aoFechar, aoAtualizar }: { dados: Dados; aberto: Aberto; aoFechar: () => void; aoAtualizar: () => void }) {
  const [origem, setOrigem] = useState<OrigemDoResultado | null>(null);
  const [erro, setErro] = useState("");
  const ler = useCallback(async () => {
    setErro("");
    setOrigem(null);
    const q = new URLSearchParams({ mes: dados.mes, regime: dados.regime, linha: aberto.linha });
    if (aberto.frente) q.set("frente", aberto.frente);
    const r = await chamar<OrigemDoResultado>(`/api/financeiro/resultado/origem?${q.toString()}`);
    if (r.ok && r.dados) setOrigem(r.dados);
    else setErro(r.mensagem);
  }, [dados.mes, dados.regime, aberto.linha, aberto.frente]);
  useEffect(() => {
    void ler();
  }, [ler]);
  const titulo = `${aberto.nome}${aberto.frente ? ` (${NOME_DA_FRENTE_DO_RESULTADO[aberto.frente]})` : ""}`;
  // A tela não afirma que a soma bate sem conferir: a soma da lista tem de ser o número que está na tela.
  const mudou = origem !== null && origem.totalCentavos !== aberto.esperado;
  return (
    <JanelaModal
      titulo={`De onde vem: ${titulo}`}
      tituloVisivel={<TopoDaGaveta olho={`Resultado de ${nomeDoMes(dados.mes)}, por ${dados.regime === "competencia" ? "competência" : "caixa"}`} titulo={titulo} />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="origem"
    >
      <div className="pn-detalhe pn-origem">
        {!origem && <EstadoDaLista carregando={!erro} erro={erro} vazio={null} textoCarregando="Lendo os registros..." aoTentarDeNovo={() => void ler()}>{null}</EstadoDaLista>}
        {origem && (
          <>
            <p className="pn-detalhe__valor" data-testid="origem-soma">
              {reais(origem.totalCentavos)}
            </p>
            <p data-testid="origem-registros">
              {plural(origem.registros, "registro", "registros")}
              {aberto.frente ? ` com parte em ${NOME_DA_FRENTE_DO_RESULTADO[aberto.frente]}: cada um mostra o valor inteiro e a parte desta frente` : ""}. A soma da lista é o número
              da tela.
            </p>
            {mudou && (
              <Aviso tipo="atencao">
                <span role="status">Os números mudaram enquanto você olhava. </span>
                <Botao
                  variante="secundario"
                  onClick={() => {
                    aoAtualizar();
                    aoFechar();
                  }}
                >
                  Atualizar o resultado
                </Botao>
              </Aviso>
            )}
            {origem.cortado && <Aviso tipo="info">{`A lista mostra os ${origem.itens.length} primeiros registros; a soma acima é de todos os ${origem.registros.toLocaleString("pt-BR")}.`}</Aviso>}
            {origem.itens.length === 0 ? (
              <p className="hor-vazio">Nenhum registro neste mês.</p>
            ) : (
              <div className="pn-tabela__rolagem">
                <table className="pn-tabela pn-tabela--cartoes res-origem" data-testid="origem-lista">
                  <thead>
                    <tr>
                      <th scope="col">O que é</th>
                      <th scope="col">Dia</th>
                      <th scope="col">Frente</th>
                      <th scope="col">Valor</th>
                      {aberto.frente && <th scope="col">Parte de {NOME_DA_FRENTE_DO_RESULTADO[aberto.frente]}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {origem.itens.map((i, k) => (
                      <tr key={k}>
                        <th scope="row">
                          <span className="res-linha__nome">{NOME_DO_TIPO_DA_ORIGEM[i.tipo]}</span>
                          <span className="res-linha__grupo">{i.descricao}</span>
                        </th>
                        <td data-rotulo="Dia">{dataCurta(i.dia)}</td>
                        <td data-rotulo="Frente">{TEXTO_DE_COMO_REPARTE[i.reparte]}</td>
                        <td data-rotulo="Valor">{reais(i.valorCentavos)}</td>
                        {aberto.frente && <td data-rotulo={`Parte de ${NOME_DA_FRENTE_DO_RESULTADO[aberto.frente]}`}>{reais(i.porFrente[aberto.frente])}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </JanelaModal>
  );
}
