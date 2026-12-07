"use client";

/**
 * Tela REPOSIÇÃO (decisão 0042, parte 6; imagem aprovada `reposicao-v1` em cerebro/frentes/layout-gestao/), a primeira
 * aba das Compras do estoque, na LISTA PADRÃO.
 *
 * - Só o que está abaixo do mínimo (a linha saudável, RC-09), nas abas Cozinha e Salão. A lista, o "Pedir X", os dias
 *   até acabar e o valor vêm prontos do servidor (GET /api/estoque/reposicao, `compras.gerenciar`); a tela não faz conta
 *   de estoque. O valor só vem para quem tem `custos.ver` (o servidor nem manda o campo para os outros).
 * - No topo: itens em falta, os que acabam em até 2 dias e o valor sugerido de compra (este só com custo).
 * - Marcar itens e "Gerar pedido de compra": um pedido por fornecedor (`pedidosPorFornecedor`), numa gaveta, com a
 *   planilha de cada um para mandar. Item sem fornecedor ou sem mínimo fica de fora, com aviso. Não grava nada: não
 *   existe "pedido de compra" no sistema; a mercadoria entra no estoque pela "Dar entrada" quando chegar.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao, type NomeDeIcone } from "@erp/interface";
import { linhasParaCsv } from "@erp/dominio/importar";
import {
  ABAS_DA_REPOSICAO,
  DIAS_ACABAM_LOGO,
  daAba,
  pedidosPorFornecedor,
  prazoDoItem,
  resumoDaReposicao,
  situacaoDoItem,
  type AbaDaReposicao,
  type ItemDaReposicao,
  type PedidoDoFornecedor,
  type Reposicao as DadosDaReposicao,
} from "@erp/dominio/reposicao";
import { chamar } from "../../chamar";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { formatarDataHora } from "../../formatar";
import {
  AbasDeVisoes,
  BarraDaLista,
  BarraDeSelecao,
  BotaoColunas,
  BuscaDaLista,
  CaixaDeSelecao,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  type ColunaDaLista,
  type Ordem,
} from "../../lista-padrao";
import { baixarArquivo, hojeNaLoja, q4, qtd, reais } from "../comum";
import type { ContextoDoEstoque } from "../contexto";
import { TE } from "../textos";

const T = TE.reposicao;
const ID_DA_LISTA = "lista-da-reposicao";
const SEM_FORNECEDOR = "sem";

type Linha = ItemDaReposicao;
const chaveDe = (i: Linha) => `${i.itemId}:${i.area}`;

type Preferencias = { aba: AbaDaReposicao; escondidas: string[]; ordem: Ordem };
const PADRAO: Preferencias = { aba: "cozinha", escondidas: ["area", "desde"], ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const aba = x.aba === "salao" ? "salao" : "cozinha";
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : PADRAO.escondidas;
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { aba, escondidas, ordem };
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const qtdNaPlanilha = (v: string | null) => (v === null ? "" : v.replace(".", ","));
const nomeDoArquivo = (t: string) => semAcento(t).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "fornecedor";

export function Reposicao({ contexto, usuarioId, versao }: { contexto: ContextoDoEstoque; usuarioId: number; versao: number }) {
  const [dados, setDados] = useState<DadosDaReposicao | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [fornecedor, setFornecedor] = useState("");
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [pedidos, setPedidos] = useState<Linha[] | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`reposicao.${usuarioId}`, PADRAO, validarPreferencias);
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<DadosDaReposicao>("/api/estoque/reposicao");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar, versao]);

  const itens = useMemo(() => dados?.itens ?? [], [dados]);
  const podeVerCusto = !!dados?.podeVerCusto;
  const aba = prefs.aba;
  const daAbaAtual = itens.filter((i) => daAba(i, aba));
  const nomeDaArea = (a: string) => contexto.nomeDaArea[a] ?? a;

  // Busca e fornecedor (as contagens das abas já levam em conta), depois a aba e a ordem.
  const termo = semAcento(busca.trim());
  const filtrados = itens.filter(
    (i) =>
      (!fornecedor || (fornecedor === SEM_FORNECEDOR ? i.fornecedor === null : String(i.fornecedor?.id) === fornecedor)) &&
      (!termo || semAcento(i.nome).includes(termo) || (i.fornecedor !== null && semAcento(i.fornecedor.nome).includes(termo))),
  );
  const naAba = filtrados.filter((i) => daAba(i, aba));
  const resumo = resumoDaReposicao(daAbaAtual, podeVerCusto);

  // Mudou a aba, a busca ou o fornecedor: limpa a seleção (o pedido nunca pega quem não está à vista).
  const chaveDoFiltro = `${aba}|${fornecedor}|${termo}`;
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setSelecionados(new Set());
  }

  const fornecedores = [...new Map(itens.filter((i) => i.fornecedor).map((i) => [i.fornecedor!.id, i.fornecedor!.nome])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
    .map(([id, nome]) => ({ valor: String(id), texto: nome }));
  if (itens.some((i) => i.fornecedor === null)) fornecedores.push({ valor: SEM_FORNECEDOR, texto: T.semFornecedor });

  const marcados = naAba.filter((i) => selecionados.has(chaveDe(i)));
  const totalMarcado = marcados.reduce((s, i) => (i.valorSugeridoCentavos ? s + BigInt(i.valorSugeridoCentavos) : s), 0n);
  const nPedidos = pedidosPorFornecedor(marcados).pedidos.length;

  // ---------------------------------------------------------------- colunas
  const nomeDoItem = (i: Linha) => (
    <span className="rep-item">
      <strong className="rep-item__nome">{i.nome}</strong>
      {(i.usandoGuardado || q4(i.aReceber) > 0n) && (
        <span className="rep-item__extra">{[i.usandoGuardado && T.usandoGuardado, q4(i.aReceber) > 0n && T.aReceber(qtd(i.aReceber, i.unidade))].filter(Boolean).join(". ")}</span>
      )}
    </span>
  );
  const situacao = (i: Linha) => {
    const x = situacaoDoItem(i);
    return (
      <SeloDeSituacao situacao={x.situacao} data-testid="situacao-da-reposicao">
        {x.texto}
      </SeloDeSituacao>
    );
  };
  const dias = (i: Linha) => {
    // Esgotado já diz tudo na situação: o prazo fica vazio.
    if (i.situacao === "esgotado")
      return (
        <span className="rep-suave" data-testid="dias-ate-acabar">
          —
        </span>
      );
    const p = prazoDoItem(i);
    return p.situacao ? (
      <SeloDeSituacao situacao={p.situacao} data-testid="dias-ate-acabar">
        {p.texto}
      </SeloDeSituacao>
    ) : (
      <span className="rep-suave" data-testid="dias-ate-acabar">
        {p.texto}
      </span>
    );
  };
  const sugestao = (i: Linha) =>
    i.paraRepor === null ? (
      <span className="rep-suave">{T.semQuanto}</span>
    ) : (
      <span className="rep-sugestao">
        <strong data-testid="pedir">{T.pedir(qtd(i.paraRepor, i.unidade))}</strong>
        {podeVerCusto && i.valorSugeridoCentavos != null && (
          <span className="rep-suave" data-testid="valor-sugerido">
            {reais(i.valorSugeridoCentavos)}
          </span>
        )}
      </span>
    );
  const numero = (t: string) => <span className="rep-numero">{t}</span>;
  const ordemDeDias = (i: Linha) => (i.situacao === "esgotado" ? -1 : (i.duraDias ?? Number.MAX_SAFE_INTEGER));

  const todasAsColunas: ColunaDaLista<Linha>[] = [
    { id: "ingrediente", titulo: T.colIngrediente, fixa: true, celula: nomeDoItem, ordenar: (i) => i.nome },
    { id: "area", titulo: T.colArea, escondidaPorPadrao: true, celula: (i) => <span className="rep-suave">{nomeDaArea(i.area)}</span>, ordenar: (i) => nomeDaArea(i.area) },
    { id: "emUso", titulo: T.colEmUso, alinhar: "fim", celula: (i) => numero(qtd(i.emUso, i.unidade)), ordenar: (i) => Number(q4(i.emUso)) },
    { id: "guardado", titulo: T.colGuardado, alinhar: "fim", celula: (i) => numero(qtd(i.guardado, i.unidade)), ordenar: (i) => Number(q4(i.guardado)) },
    { id: "minimo", titulo: T.colMinimo, alinhar: "fim", celula: (i) => numero(i.saudavel === null ? "—" : qtd(i.saudavel, i.unidade)), ordenar: (i) => (i.saudavel === null ? null : Number(q4(i.saudavel))) },
    { id: "situacao", titulo: T.colSituacao, celula: situacao, ordenar: (i) => ({ esgotado: 0, emergencia: 1, repor: 2 })[i.situacao] },
    { id: "dias", titulo: T.colDias, celula: dias, ordenar: ordemDeDias },
    {
      id: "fornecedor",
      titulo: T.colFornecedor,
      celula: (i) => <span className="rep-suave">{i.fornecedor?.nome ?? T.semFornecedorCadastro}</span>,
      ordenar: (i) => i.fornecedor?.nome ?? null,
    },
    { id: "sugestao", titulo: T.colSugestao, fixa: true, celula: sugestao, ordenar: (i) => (i.paraRepor === null ? null : Number(q4(i.paraRepor))) },
    { id: "desde", titulo: T.colDesde, escondidaPorPadrao: true, celula: (i) => <span className="rep-suave">{i.desde ? formatarDataHora(i.desde) : "—"}</span>, ordenar: (i) => i.desde || null },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenadas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);

  function baixarLista() {
    baixarArquivo(
      `para-repor-${hojeNaLoja()}.csv`,
      linhasParaCsv([
        ["Situação", "Dias até acabar", "Item", "Área", "Em uso", "Guardado", "A receber", "Mínimo", "Pedir", "Unidade", "Fornecedor", "Prazo de entrega (dias)", "Desde", ...(podeVerCusto ? ["Valor sugerido (R$)"] : [])],
        ...ordenadas.map((i) => [
          situacaoDoItem(i).texto,
          i.situacao === "esgotado" ? "" : prazoDoItem(i).texto,
          i.nome,
          nomeDaArea(i.area),
          qtdNaPlanilha(i.emUso),
          qtdNaPlanilha(i.guardado),
          qtdNaPlanilha(i.aReceber),
          qtdNaPlanilha(i.saudavel),
          qtdNaPlanilha(i.paraRepor),
          i.unidade,
          i.fornecedor?.nome ?? "",
          i.fornecedor?.prazoEntregaDias == null ? "" : String(i.fornecedor.prazoEntregaDias),
          i.desde ? formatarDataHora(i.desde) : "",
          ...(podeVerCusto ? [i.valorSugeridoCentavos ? reais(i.valorSugeridoCentavos).replace("R$ ", "") : ""] : []),
        ]),
      ]),
    );
  }

  const selecao = {
    selecionados,
    rotuloDaLinha: (i: Linha) => T.selecionar(i.nome),
    aoMudar: (chaves: (number | string)[], marcar: boolean) => {
      const novo = new Set(selecionados);
      for (const k of chaves) {
        if (marcar) novo.add(String(k));
        else novo.delete(String(k));
      }
      setSelecionados(novo);
    },
  };

  const filtrando = !!(fornecedor || termo);
  const vazio = !dados ? null : itens.length === 0 ? T.vazio : ordenadas.length === 0 ? (filtrando ? T.nadaNaBusca : T.nadaNaAba) : null;

  return (
    <div className="lp-tela rep-tela" data-testid="reposicao">
      <p className="hor-tela__intro">{T.intro}</p>
      {dados && (
        <AbasDeVisoes
          rotulo={T.abas}
          controla={ID_DA_LISTA}
          atual={aba}
          aoEscolher={(v) => setPrefs({ ...prefs, aba: v as AbaDaReposicao })}
          visoes={(Object.keys(ABAS_DA_REPOSICAO) as AbaDaReposicao[]).map((a) => ({ id: a, nome: a === "cozinha" ? T.cozinha : T.salao, contagem: filtrados.filter((i) => daAba(i, a)).length }))}
        />
      )}
      {dados && daAbaAtual.length > 0 && (
        <ul className="rep-numeros" aria-label={T.numeros} data-testid="numeros-da-reposicao">
          <Numero icone="caixa" rotulo={T.emFalta} valor={String(resumo.emFalta)} apoio={T.emFaltaApoio} testid="em-falta" />
          <Numero icone="relogio" rotulo={T.acabamLogo(DIAS_ACABAM_LOGO)} valor={String(resumo.acabamLogo)} apoio={T.acabamLogoApoio(DIAS_ACABAM_LOGO)} explicacao={T.acabamLogoExplicacao(dados.diasDoRitmo)} testid="acabam-logo" />
          {podeVerCusto && resumo.valorCentavos !== null && (
            <Numero icone="caminhao" rotulo={T.valor} valor={reais(resumo.valorCentavos)} apoio={resumo.semCusto > 0 ? `${T.valorApoio}. ${T.semCusto(resumo.semCusto)}` : T.valorApoio} testid="valor-sugerido-total" />
          )}
        </ul>
      )}
      {dados && daAbaAtual.length > 0 && (
        <p className="rep-nota" data-testid="nota-das-reservas">
          {T.notaReservas}
        </p>
      )}
      {dados && itens.length > 0 && (
        <BarraDaLista
          direita={
            <span className="rep-direita">
              <Botao variante="secundario" disabled={ordenadas.length === 0} onClick={baixarLista}>
                <Icone nome="documento" />
                {T.baixar}
              </Botao>
              {!celular && (
                <BotaoColunas
                  colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))}
                  aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })}
                />
              )}
            </span>
          }
        >
          <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={T.buscar} exemplo={T.buscarExemplo} />
          <ChipDeFiltro rotulo={T.fornecedor} todosTexto={T.todosFornecedores} opcoes={fornecedores} valor={fornecedor} aoMudar={setFornecedor} />
        </BarraDaLista>
      )}
      {selecionados.size > 0 && (
        <BarraDeSelecao
          quantidade={marcados.length}
          aoLimpar={() => setSelecionados(new Set())}
          mensagem={nPedidos === 0 ? T.nadaParaGerar : undefined}
          acoes={
            <span className="rep-selecao">
              {podeVerCusto && (
                <span className="rep-selecao__total" data-testid="total-marcado">
                  {T.totalEstimado} <strong>{reais(totalMarcado.toString())}</strong>
                </span>
              )}
              <Botao onClick={() => setPedidos(marcados)} disabled={nPedidos === 0}>
                <Icone nome="caminhao" />
                {T.gerar(nPedidos)}
              </Botao>
            </span>
          }
        />
      )}
      <EstadoDaLista
        carregando={!dados}
        erro={erro}
        textoCarregando={T.carregando}
        aoTentarDeNovo={() => void carregar()}
        vazio={vazio}
        acao={
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setFornecedor("");
              }}
            >
              {T.limpar}
            </Botao>
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo={T.rotuloCartoes}
            id={ID_DA_LISTA}
            linhas={ordenadas}
            chave={chaveDe}
            propsDaLinha={(i) => ({ "data-testid": `repor-${i.nome}` })}
            cartao={(i) => (
              <div className="rep-cartao">
                <CaixaDeSelecao marcada={selecionados.has(chaveDe(i))} rotulo={T.selecionar(i.nome)} aoMudar={(v) => selecao.aoMudar([chaveDe(i)], v)} />
                <div className="rep-cartao__corpo">
                  <span className="rep-cartao__cabeca">
                    {nomeDoItem(i)}
                    <span className="rep-cartao__selos">
                      {situacao(i)}
                      {i.situacao !== "esgotado" && dias(i)}
                    </span>
                  </span>
                  <span className="rep-cartao__numeros">
                    <span>
                      {T.colEmUso} {qtd(i.emUso, i.unidade)}
                    </span>
                    <span>
                      {T.colGuardado} {qtd(i.guardado, i.unidade)}
                    </span>
                    <span>
                      {T.colMinimo} {i.saudavel === null ? "—" : qtd(i.saudavel, i.unidade)}
                    </span>
                  </span>
                  <span className="rep-suave">{i.fornecedor?.nome ?? T.semFornecedorCadastro}</span>
                  {sugestao(i)}
                </div>
              </div>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo={T.rotuloTabela}
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={ordenadas}
              chave={chaveDe}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              propsDaLinha={(i) => ({ "data-testid": `repor-${i.nome}` })}
              selecao={selecao}
            />
          </div>
        )}
      </EstadoDaLista>
      {pedidos && <GavetaDosPedidos itens={pedidos} podeVerCusto={podeVerCusto} nomeDaArea={nomeDaArea} aoFechar={() => setPedidos(null)} />}
    </div>
  );
}

function Numero({ icone, rotulo, valor, apoio, explicacao, testid }: { icone: NomeDeIcone; rotulo: string; valor: string; apoio: string; explicacao?: string; testid: string }) {
  return (
    <li className="rep-numero-cartao" data-testid={testid} title={explicacao}>
      <span className="rep-numero-cartao__rotulo">
        <Icone nome={icone} />
        {rotulo}
      </span>
      <span className="rep-numero-cartao__linha">
        <strong className="rep-numero-cartao__valor">{valor}</strong>
        <span className="rep-numero-cartao__apoio">{apoio}</span>
      </span>
    </li>
  );
}

/** Gaveta com um pedido por fornecedor e a planilha de cada um. Só mostra e baixa: nada é gravado. */
function GavetaDosPedidos({ itens, podeVerCusto, nomeDaArea, aoFechar }: { itens: Linha[]; podeVerCusto: boolean; nomeDaArea: (a: string) => string; aoFechar: () => void }) {
  const { pedidos, semFornecedor, semQuantidade } = pedidosPorFornecedor(itens);
  const nomes = (l: Linha[]) => l.map((i) => i.nome).join(", ");
  function baixar(p: PedidoDoFornecedor) {
    baixarArquivo(
      `pedido-${nomeDoArquivo(p.fornecedor.nome)}-${hojeNaLoja()}.csv`,
      linhasParaCsv([
        ["Fornecedor", p.fornecedor.nome],
        ["Data", hojeNaLoja().split("-").reverse().join("/")],
        [],
        ["Item", "Quantidade", "Área", ...(podeVerCusto ? ["Valor estimado (R$)"] : [])],
        ...p.itens.map((i) => [i.nome, qtd(i.paraRepor, i.unidade), nomeDaArea(i.area), ...(podeVerCusto ? [i.valorSugeridoCentavos ? reais(i.valorSugeridoCentavos).replace("R$ ", "") : ""] : [])]),
        ...(podeVerCusto && p.totalCentavos !== null ? [[], ["Total estimado", "", "", reais(p.totalCentavos).replace("R$ ", "")]] : []),
      ]),
    );
  }
  return (
    <JanelaModal
      titulo={T.pedidosTitulo(pedidos.length)}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="pedidos-de-compra"
      rodape={
        <Botao variante="secundario" onClick={aoFechar}>
          {T.fechar}
        </Botao>
      }
    >
      <div className="rep-pedidos">
        <p className="hor-tela__intro">{T.pedidosIntro}</p>
        <Aviso tipo="info">{T.pedidosNaoGrava}</Aviso>
        {semFornecedor.length > 0 && (
          <Aviso tipo="atencao" data-testid="fora-sem-fornecedor">
            {T.ficamDeForaSemFornecedor(nomes(semFornecedor))}
          </Aviso>
        )}
        {semQuantidade.length > 0 && (
          <Aviso tipo="atencao" data-testid="fora-sem-quanto">
            {T.ficamDeForaSemQuanto(nomes(semQuantidade))}
          </Aviso>
        )}
        {pedidos.map((p) => (
          <section key={p.fornecedor.id} className="rep-pedido" aria-labelledby={`pedido-${p.fornecedor.id}`} data-testid={`pedido-${p.fornecedor.nome}`}>
            <header className="rep-pedido__cabeca">
              <h2 id={`pedido-${p.fornecedor.id}`}>{p.fornecedor.nome}</h2>
              <span className="rep-suave">
                {T.prazo(p.fornecedor.prazoEntregaDias)}. {T.itensDoPedido(p.itens.length)}
              </span>
            </header>
            <ul className="rep-pedido__itens">
              {p.itens.map((i) => (
                <li key={chaveDe(i)}>
                  <span>{i.nome}</span>
                  <strong>{qtd(i.paraRepor, i.unidade)}</strong>
                  {podeVerCusto && <span className="rep-suave">{i.valorSugeridoCentavos != null ? reais(i.valorSugeridoCentavos) : "—"}</span>}
                </li>
              ))}
            </ul>
            {podeVerCusto && (
              <p className="rep-pedido__total" data-testid="total-do-pedido">
                {p.totalCentavos !== null ? (
                  <>
                    {T.totalDoPedido} <strong>{reais(p.totalCentavos)}</strong>
                  </>
                ) : (
                  T.totalSemCusto
                )}
              </p>
            )}
            <Botao variante="secundario" onClick={() => baixar(p)}>
              <Icone nome="documento" />
              {T.baixarPedido(p.fornecedor.nome)}
            </Botao>
          </section>
        ))}
      </div>
    </JanelaModal>
  );
}
