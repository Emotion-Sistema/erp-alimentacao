"use client";

/**
 * Custos da área (E09 parte 5, decisão 0027), no modelo Painel (decisão 0042, parte 10): perdas, diferenças
 * das contagens e valor do estoque por área, num período escolhido nas pílulas (Este mês, Mês passado, 30 dias
 * ou Personalizado), com a comparação com o período anterior de mesmo tamanho. Os números são os mesmos
 * relatórios de antes (as mesmas rotas, a mesma regra e a mesma permissão); a comparação é o mesmo relatório
 * pedido para o período anterior. Cada parte tem "Baixar planilha (.csv)". Quem não pode ver uma parte recebe
 * a mensagem do servidor no lugar dela.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Selo } from "@erp/interface";
import type { LinhaDeDiferenca, RelatorioDePerdas } from "@erp/dominio";
import { linhasParaCsv } from "@erp/dominio/importar";
import { textoDecimos, textoDoIntervalo, variacaoEmDecimos } from "@erp/dominio/relatorio-vendas";
import { chamar } from "../../chamar";
import { BotaoExemplos, Campo, Selecao } from "../../Campo";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { formatarDataHora } from "../../formatar";
import { BarrasDoPainel, BlocoDoPainel, LinhaDoDetalhe, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel, TopoDaGaveta, type Variacao } from "../../painel/Painel";
import { baixarArquivo, consulta, dia, hojeNaLoja, qtd, qtdComSinal, reais, somarDias } from "../comum";
import type { ContextoDoEstoque } from "../contexto";
import { NOME_DO_LOCAL, NOME_DO_TIPO_DE_CONTAGEM, TE } from "../textos";

const T = TE.relatorios;
type Diferencas = { linhas: LinhaDeDiferenca[]; cortado: boolean; faltaCentavos: string | null; sobraCentavos: string | null };
type Valor = { areas: { area: string; valorCentavos: string; itens: number }[]; totalCentavos: string };
type Parte<X> = { dados: X | null; erro: string };
type Filtro = { desde: string; ate: string; area: string };
type Periodo = "mes" | "mes-passado" | "30dias" | "personalizado";
type Detalhe = "perdas" | "faltou" | "sobrou" | "valor" | "personalizado" | null;

/** "R$ 12,50" vira "12,50" na planilha (o Excel brasileiro lê como número). */
const reaisNaPlanilha = (c: string | null) => (c === null ? "" : reais(c).replace("R$ ", ""));
const qtdNaPlanilha = (v: string) => v.replace(".", ",");

/** Os dias do período de cada pílula (no fuso da loja). */
function diasDoPeriodo(p: Exclude<Periodo, "personalizado">, hoje: string): { desde: string; ate: string } {
  if (p === "mes") return { desde: `${hoje.slice(0, 8)}01`, ate: hoje };
  if (p === "30dias") return { desde: somarDias(hoje, -29), ate: hoje };
  const fimDoPassado = somarDias(`${hoje.slice(0, 8)}01`, -1);
  return { desde: `${fimDoPassado.slice(0, 8)}01`, ate: fimDoPassado };
}

/** O período anterior de mesmo tamanho, logo antes (o mesmo pedido ao servidor, só com outras datas). */
function anteriorDe(f: Filtro): Filtro {
  const dias = Math.round((Date.parse(f.ate) - Date.parse(f.desde)) / 86_400_000) + 1;
  return { ...f, desde: somarDias(f.desde, -dias), ate: somarDias(f.desde, -1) };
}

/** Variação de um valor em que subir é ruim (perda, falta): verde quando cai. */
function variacaoRuimSeSobe(atual: number | null, anterior: number | null): Variacao | null {
  if (atual === null || anterior === null) return null;
  const d = variacaoEmDecimos({ atual, anterior });
  if (d === null) return { texto: atual === 0 ? "nada, como no período anterior" : "nada no período anterior", bom: null };
  return { texto: textoDecimos(d, true), bom: d <= 0 };
}

const numeroOuNulo = (c: string | null | undefined) => (c === null || c === undefined ? null : Number(c));

export function Relatorios({ contexto }: { contexto: ContextoDoEstoque }) {
  const hoje = hojeNaLoja();
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [filtro, setFiltro] = useState<Filtro>({ ...diasDoPeriodo("mes", hoje), area: "" });
  const [desde, setDesde] = useState(filtro.desde);
  const [ate, setAte] = useState(filtro.ate);
  const [erroDoPeriodo, setErroDoPeriodo] = useState("");
  const [perdas, setPerdas] = useState<Parte<RelatorioDePerdas>>({ dados: null, erro: "" });
  const [difs, setDifs] = useState<Parte<Diferencas>>({ dados: null, erro: "" });
  const [antes, setAntes] = useState<{ perdas: RelatorioDePerdas | null; difs: Diferencas | null }>({ perdas: null, difs: null });
  const [valor, setValor] = useState<Parte<Valor>>({ dados: null, erro: "" });
  const [ocupado, setOcupado] = useState(false);
  const [detalhe, setDetalhe] = useState<Detalhe>(null);
  const nomeDoMotivo = (m: string) => contexto.motivosDePerda.find((x) => x.valor === m)?.texto ?? m;

  const carregar = useCallback(async (f: Filtro) => {
    setOcupado(true);
    const q = consulta(f);
    const qa = consulta(anteriorDe(f));
    const [p, d, pa, da] = await Promise.all([
      chamar<RelatorioDePerdas>(`/api/estoque/relatorios/perdas${q}`),
      chamar<Diferencas>(`/api/estoque/relatorios/contagens${q}`),
      chamar<RelatorioDePerdas>(`/api/estoque/relatorios/perdas${qa}`),
      chamar<Diferencas>(`/api/estoque/relatorios/contagens${qa}`),
    ]);
    setOcupado(false);
    setPerdas({ dados: p.ok ? p.dados : null, erro: p.ok ? "" : p.mensagem });
    setDifs({ dados: d.ok ? d.dados : null, erro: d.ok ? "" : d.mensagem });
    setAntes({ perdas: pa.ok ? pa.dados : null, difs: da.ok ? da.dados : null });
  }, []);

  useEffect(() => {
    void carregar(filtro);
  }, [carregar, filtro]);
  useEffect(() => {
    if (contexto.podeVerCusto) void chamar<Valor>("/api/estoque/relatorios/valor").then((r) => setValor({ dados: r.ok ? r.dados : null, erro: r.ok ? "" : r.mensagem }));
  }, [contexto.podeVerCusto]);

  const escolher = (p: Exclude<Periodo, "personalizado">) => {
    setPeriodo(p);
    setFiltro((f) => ({ ...f, ...diasDoPeriodo(p, hoje) }));
  };
  const verPersonalizado = () => {
    if (!desde || !ate) return setErroDoPeriodo("Escolha a data inicial e a final.");
    if (desde > ate) return setErroDoPeriodo("A data inicial vem antes da final.");
    setErroDoPeriodo("");
    setPeriodo("personalizado");
    setFiltro((f) => ({ ...f, desde, ate }));
    setDetalhe(null);
  };

  const periodoTexto = `${filtro.desde}-a-${filtro.ate}`;
  const intervalo = textoDoIntervalo(filtro.desde, filtro.ate);
  const anterior = anteriorDe(filtro);
  const vsAnterior = `vs. ${textoDoIntervalo(anterior.desde, anterior.ate)}`;
  const totalVezes = (r: RelatorioDePerdas | null) => (r ? r.porMotivo.reduce((t, m) => t + m.vezes, 0) : null);
  const p = perdas.dados;
  const comValor = p?.totalCentavos !== null && p?.totalCentavos !== undefined;
  const faltou = difs.dados?.faltaCentavos ?? null;
  const sobrou = difs.dados?.sobraCentavos ?? null;

  const baixarPerdas = () =>
    baixarArquivo(
      `perdas-${periodoTexto}.csv`,
      linhasParaCsv([
        ["Motivo", "Item", "Vezes", "Quantidade", "Unidade", ...(contexto.podeVerCusto ? ["Valor (R$)"] : [])],
        ...p!.itens.map((i) => [nomeDoMotivo(i.motivo), i.nome, String(i.vezes), qtdNaPlanilha(i.quantidade), i.unidade, ...(contexto.podeVerCusto ? [reaisNaPlanilha(i.valorCentavos)] : [])]),
      ]),
    );

  return (
    <div className="hor-tela pn est-tela" data-testid="custos-do-estoque">
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>{T.titulo}</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {intervalo}
          </span>
          <p className="hor-tela__intro">Perdas, diferenças das contagens e quanto vale o estoque, comparados com o período anterior. Toque num número para ver o detalhe.</p>
        </div>
      </div>

      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={periodo}
          opcoes={[
            { id: "mes", texto: "Este mês", aoEscolher: () => escolher("mes") },
            { id: "mes-passado", texto: "Mês passado", aoEscolher: () => escolher("mes-passado") },
            { id: "30dias", texto: "30 dias", aoEscolher: () => escolher("30dias") },
            { id: "personalizado", texto: "Personalizado", icone: "calendario", aoEscolher: () => setDetalhe("personalizado") },
          ]}
        />
        {contexto.areas.length > 1 && (
          <div className="pn-area">
            <Selecao
              rotulo={T.area}
              explicacao={T.areaAjuda}
              exemplo={T.areaExemplo}
              value={filtro.area}
              onChange={(e) => setFiltro((f) => ({ ...f, area: e.target.value }))}
              opcoes={[{ valor: "", texto: TE.painel.todas }, ...contexto.areas]}
            />
          </div>
        )}
      </div>
      {ocupado && <p className="pn__nota" aria-live="polite">Carregando o período...</p>}

      <NumerosDoPainel rotulo="Números do período">
        <NumeroDoPainel
          id="perdas"
          rotulo={T.perdas}
          icone="moeda"
          valor={p ? (comValor ? reais(p.totalCentavos) : T.vezes(totalVezes(p) ?? 0)) : "—"}
          variacao={
            p
              ? comValor
                ? variacaoRuimSeSobe(numeroOuNulo(p.totalCentavos), numeroOuNulo(antes.perdas?.totalCentavos))
                : variacaoRuimSeSobe(totalVezes(p), totalVezes(antes.perdas))
              : null
          }
          comparacao={vsAnterior}
          apoio={p ? `${T.itens(new Set(p.itens.map((i) => i.itemId)).size)} com perda` : undefined}
          aoAbrir={p ? () => setDetalhe("perdas") : undefined}
        />
        {difs.dados && faltou !== null && (
          <NumeroDoPainel
            id="faltou"
            rotulo="Faltou nas contagens"
            icone="caixa"
            valor={reais(faltou)}
            variacao={variacaoRuimSeSobe(numeroOuNulo(faltou), numeroOuNulo(antes.difs?.faltaCentavos))}
            comparacao={vsAnterior}
            aoAbrir={() => setDetalhe("faltou")}
          />
        )}
        {difs.dados && sobrou !== null && (
          <NumeroDoPainel id="sobrou" rotulo="Sobrou nas contagens" icone="caixa" valor={reais(sobrou)} apoio={`no período anterior: ${reais(antes.difs?.sobraCentavos ?? "0")}`} aoAbrir={() => setDetalhe("sobrou")} />
        )}
        {difs.dados && faltou === null && (
          <NumeroDoPainel id="diferencas" rotulo={T.diferencas} icone="caixa" valor={T.itens(difs.dados.linhas.length)} apoio="sem valor: você não cuida de todas as áreas" aoAbrir={() => setDetalhe("faltou")} />
        )}
        {contexto.podeVerCusto && valor.dados && (
          <NumeroDoPainel id="valor" rotulo="Valor do estoque" icone="caixa" valor={reais(valor.dados.totalCentavos)} apoio="agora, pelo custo médio" aoAbrir={() => setDetalhe("valor")} />
        )}
      </NumerosDoPainel>

      <BlocoDoPainel
        id="perdas"
        titulo={T.perdas}
        testid="relatorio-perdas"
        acao={
          p && p.itens.length > 0 ? (
            <Botao variante="secundario" onClick={baixarPerdas}>
              {T.baixar}
            </Botao>
          ) : undefined
        }
      >
        <div>
          <p className="pn__nota pn__nota--bloco">{T.perdasIntro}</p>
          {perdas.erro && <Aviso tipo="perigo">{perdas.erro}</Aviso>}
          {p && p.itens.length === 0 && <p className="hor-vazio">{T.semPerdas}</p>}
          {p && p.itens.length > 0 && (
            <div className="pn__meio">
              <div>
                <h3 className="pn-subtitulo">{T.porMotivo}</h3>
                <BarrasDoPainel
                  rotulo="Perdas por motivo"
                  linhas={p.porMotivo.map((m) => ({
                    chave: m.motivo,
                    nome: `${nomeDoMotivo(m.motivo)} (${T.vezes(m.vezes)})`,
                    valor: m.valorCentavos !== null ? Number(m.valorCentavos) : m.vezes,
                    texto: m.valorCentavos !== null ? reais(m.valorCentavos) : T.vezes(m.vezes),
                  }))}
                />
                {p.totalCentavos !== null && <p className="est-total pn-total">{T.total(reais(p.totalCentavos))}</p>}
              </div>
              <div>
                <h3 className="pn-subtitulo">{T.porItem}</h3>
                <div className="pn-linhas">
                  {p.itens.slice(0, 8).map((i) => (
                    <LinhaDoDetalhe
                      key={`${i.motivo}-${i.itemId}`}
                      nome={`${i.nome}: ${qtd(i.quantidade, i.unidade)} (${nomeDoMotivo(i.motivo)})`}
                      valor={i.valorCentavos !== null ? reais(i.valorCentavos) : T.vezes(i.vezes)}
                    />
                  ))}
                </div>
                {p.itens.length > 8 && (
                  <button type="button" className="pn-bloco__mais" onClick={() => setDetalhe("perdas")} aria-haspopup="dialog">
                    Ver todos ({p.itens.length})
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </BlocoDoPainel>

      <BlocoDoPainel
        id="diferencas"
        titulo={T.diferencas}
        testid="relatorio-diferencas"
        acao={
          difs.dados && difs.dados.linhas.length > 0 ? (
            <Botao
              variante="secundario"
              onClick={() =>
                baixarArquivo(
                  `diferencas-${periodoTexto}.csv`,
                  linhasParaCsv([
                    ["Contagem", "Tipo", "Área", "Fechada em", "Item", "Local", "Esperado", "Contado", "Diferença", "Unidade", ...(contexto.podeVerCusto ? ["Valor (R$)"] : [])],
                    ...difs.dados!.linhas.map((l) => [
                      String(l.contagemId),
                      NOME_DO_TIPO_DE_CONTAGEM[l.tipo] ?? l.tipo,
                      contexto.nomeDaArea[l.area] ?? l.area,
                      formatarDataHora(l.fechadaEm),
                      l.nome,
                      NOME_DO_LOCAL[l.local] ?? l.local,
                      qtdNaPlanilha(l.esperado),
                      qtdNaPlanilha(l.contado),
                      qtdNaPlanilha(l.diferenca),
                      l.unidade,
                      ...(contexto.podeVerCusto ? [reaisNaPlanilha(l.valorCentavos)] : []),
                    ]),
                  ]),
                )
              }
            >
              {T.baixar}
            </Botao>
          ) : undefined
        }
      >
        <div>
          <p className="pn__nota pn__nota--bloco">{T.diferencasIntro}</p>
          {difs.erro && <Aviso tipo="perigo">{difs.erro}</Aviso>}
          {difs.dados && difs.dados.linhas.length === 0 && <p className="hor-vazio">{T.semDiferencas}</p>}
          {difs.dados?.cortado && <Aviso tipo="info">{T.cortado}</Aviso>}
          {difs.dados && difs.dados.linhas.length > 0 && (
            <>
              {(faltou !== null || sobrou !== null) && (
                <p className="est-total pn-total">
                  {T.faltou(reais(faltou ?? "0"))}. {T.sobrou(reais(sobrou ?? "0"))}.
                </p>
              )}
              <ListaDeDiferencas linhas={difs.dados.linhas.slice(0, 8)} contexto={contexto} />
              {difs.dados.linhas.length > 8 && (
                <button type="button" className="pn-bloco__mais" onClick={() => setDetalhe("faltou")} aria-haspopup="dialog">
                  Ver todas ({difs.dados.linhas.length})
                </button>
              )}
            </>
          )}
        </div>
      </BlocoDoPainel>

      {contexto.podeVerCusto && (
        <BlocoDoPainel
          id="valor"
          titulo={T.valor}
          testid="relatorio-valor"
          acao={
            valor.dados && valor.dados.areas.length > 0 ? (
              <Botao
                variante="secundario"
                onClick={() =>
                  baixarArquivo(
                    `valor-do-estoque-${hoje}.csv`,
                    linhasParaCsv([["Área", "Itens", "Valor (R$)"], ...valor.dados!.areas.map((a) => [contexto.nomeDaArea[a.area] ?? a.area, String(a.itens), reaisNaPlanilha(a.valorCentavos)]), ["Total", "", reaisNaPlanilha(valor.dados!.totalCentavos)]]),
                  )
                }
              >
                {T.baixar}
              </Botao>
            ) : undefined
          }
        >
          <div>
            <p className="pn__nota pn__nota--bloco">{T.valorIntro}</p>
            {valor.erro && <Aviso tipo="perigo">{valor.erro}</Aviso>}
            {valor.dados && valor.dados.areas.length === 0 && <p className="hor-vazio">{T.semValor}</p>}
            {valor.dados && valor.dados.areas.length > 0 && (
              <>
                <BarrasDoPainel
                  rotulo="Valor do estoque por área"
                  cor="neutra"
                  linhas={valor.dados.areas.map((a) => ({ chave: a.area, nome: `${contexto.nomeDaArea[a.area] ?? a.area} (${T.itens(a.itens)})`, valor: Number(a.valorCentavos), texto: reais(a.valorCentavos) }))}
                />
                <p className="est-total pn-total">{T.totalGeral(reais(valor.dados.totalCentavos))}</p>
              </>
            )}
          </div>
        </BlocoDoPainel>
      )}

      {(detalhe === "perdas" || detalhe === "faltou" || detalhe === "sobrou" || detalhe === "valor") && (
        <JanelaModal
          titulo={detalhe === "perdas" ? T.perdas : detalhe === "valor" ? T.valor : T.diferencas}
          tituloVisivel={<TopoDaGaveta olho={`Custos da área, ${detalhe === "valor" ? "agora" : intervalo}`} titulo={detalhe === "perdas" ? T.perdas : detalhe === "valor" ? T.valor : T.diferencas} />}
          sujo={false}
          aoMexer={() => undefined}
          aoFechar={() => setDetalhe(null)}
          className="lp-gaveta pn-gaveta"
          data-testid="detalhe"
        >
          <div className="pn-detalhe">
            {detalhe === "perdas" && p && (
              <>
                <p className="pn-detalhe__valor">{comValor ? reais(p.totalCentavos) : T.vezes(totalVezes(p) ?? 0)}</p>
                <p>{T.perdasIntro}</p>
                <div className="pn-detalhe__parte">
                  <h3>Período anterior</h3>
                  <LinhaDoDetalhe
                    nome={textoDoIntervalo(anterior.desde, anterior.ate)}
                    valor={antes.perdas ? (antes.perdas.totalCentavos !== null ? reais(antes.perdas.totalCentavos) : T.vezes(totalVezes(antes.perdas) ?? 0)) : "—"}
                  />
                </div>
                <div className="pn-detalhe__parte">
                  <h3>{T.porMotivo}</h3>
                  {p.porMotivo.map((m) => (
                    <LinhaDoDetalhe key={m.motivo} nome={`${nomeDoMotivo(m.motivo)}, ${T.vezes(m.vezes)}`} valor={m.valorCentavos !== null ? reais(m.valorCentavos) : ""} />
                  ))}
                </div>
                <div className="pn-detalhe__parte">
                  <h3>{T.porItem}</h3>
                  {p.itens.map((i) => (
                    <LinhaDoDetalhe
                      key={`${i.motivo}-${i.itemId}`}
                      nome={`${i.nome}: ${qtd(i.quantidade, i.unidade)}, ${nomeDoMotivo(i.motivo)}, ${T.vezes(i.vezes)}`}
                      valor={i.valorCentavos !== null ? reais(i.valorCentavos) : ""}
                    />
                  ))}
                </div>
              </>
            )}
            {(detalhe === "faltou" || detalhe === "sobrou") && difs.dados && (
              <>
                <p className="pn-detalhe__valor">{detalhe === "faltou" ? T.faltou(reais(faltou ?? "0")) : T.sobrou(reais(sobrou ?? "0"))}</p>
                <p>{T.diferencasIntro}</p>
                <div className="pn-detalhe__parte">
                  <h3>{detalhe === "faltou" ? "O que faltou" : "O que sobrou"}</h3>
                  <ListaDeDiferencas linhas={difs.dados.linhas.filter((l) => (detalhe === "faltou" ? l.diferenca.startsWith("-") : !l.diferenca.startsWith("-")))} contexto={contexto} />
                </div>
              </>
            )}
            {detalhe === "valor" && valor.dados && (
              <>
                <p className="pn-detalhe__valor">{reais(valor.dados.totalCentavos)}</p>
                <p>{T.valorIntro}</p>
                <div className="pn-detalhe__parte">
                  <h3>Por área</h3>
                  {valor.dados.areas.map((a) => (
                    <LinhaDoDetalhe key={a.area} nome={`${contexto.nomeDaArea[a.area] ?? a.area} (${T.itens(a.itens)})`} valor={reais(a.valorCentavos)} />
                  ))}
                  <LinhaDoDetalhe nome="Total" valor={reais(valor.dados.totalCentavos)} forte />
                </div>
              </>
            )}
          </div>
        </JanelaModal>
      )}

      {detalhe === "personalizado" && (
        <JanelaModal
          titulo="Período personalizado"
          tituloVisivel={<TopoDaGaveta olho="Custos da área" titulo="Período personalizado" />}
          sujo={false}
          aoMexer={() => undefined}
          aoFechar={() => setDetalhe(null)}
          className="lp-gaveta pn-gaveta"
          data-testid="janela-personalizado"
          rodape={<Botao onClick={verPersonalizado}>{T.ver}</Botao>}
        >
          <div className="pn-detalhe">
            <p>Escolha o primeiro e o último dia (até 1 ano). A comparação é com os mesmos tantos dias logo antes.</p>
            <BotaoExemplos />
            <Campo rotulo={T.desde} explicacao={T.desdeAjuda} exemplo={T.desdeExemplo} type="date" value={desde} max={hoje} onChange={(e) => setDesde(e.target.value)} />
            <Campo rotulo={T.ate} explicacao={T.ateAjuda} exemplo={T.ateExemplo} type="date" value={ate} max={hoje} onChange={(e) => setAte(e.target.value)} />
            {erroDoPeriodo && <Aviso tipo="perigo">{erroDoPeriodo}</Aviso>}
          </div>
        </JanelaModal>
      )}
    </div>
  );
}

function ListaDeDiferencas({ linhas, contexto }: { linhas: LinhaDeDiferenca[]; contexto: ContextoDoEstoque }) {
  return (
    <ul className="pn-lista">
      {linhas.map((l) => (
        <li key={`${l.contagemId}-${l.itemId}-${l.local}`} className="pn-lista__item">
          <span className="pn-lista__cabeca">
            <strong>{l.nome}</strong>
            <span>{NOME_DO_LOCAL[l.local]}</span>
            <Selo variante={l.diferenca.startsWith("-") ? "perigo" : "info"}>{qtdComSinal(l.diferenca, l.unidade)}</Selo>
            {l.valorCentavos !== null && <strong className="pn-lista__valor">{reais(l.valorCentavos)}</strong>}
          </span>
          <span className="pn-lista__texto">
            {T.linhaDif(qtd(l.esperado, l.unidade), qtd(l.contado, l.unidade), qtdComSinal(l.diferenca, l.unidade))}. {contexto.nomeDaArea[l.area]}, {dia(l.fechadaEm.slice(0, 10))}
          </span>
        </li>
      ))}
    </ul>
  );
}
