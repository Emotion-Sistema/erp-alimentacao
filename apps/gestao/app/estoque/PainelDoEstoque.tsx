"use client";

/**
 * Painel do estoque (E09, decisão 0027), com a aba Itens na LISTA PADRÃO (decisão 0042, parte 6): cada item das
 * áreas da pessoa nesta tela (Cozinha ou Salão), com em uso, guardado e livre (e, nas colunas que se ligam,
 * bloqueado, vencido e a receber); "vence logo"; valor e custo médio só quando o servidor manda (custos.ver).
 * Visões Todos, Para repor e Vence logo; busca, chip de área e colunas. A linha abre a gaveta do item (lotes,
 * histórico e lançamentos). A aba Contagem tem a contagem rápida, o inventário e a lista. Nenhuma regra de saldo
 * mudou: os números vêm somados do servidor por área (os dois locais, em uso e guardado).
 * Reposição (E10, decisão 0029): selo da pior situação nas áreas vistas (Repor, Emergência,
 * Esgotou) e "Trazer do guardado"; a visão "Para repor" mostra só o que não está saudável.
 * Lê tudo de GET /api/estoque, que confere a área no servidor.
 * Etiqueta do lote (ideia nº 16): a busca acha também pelo código do produto (BAC) e pela etiqueta
 * do pacote (BAC-002, "bac 2", "bac2"). Etiqueta que não está na lista carregada vai a GET
 * /api/estoque/etiqueta (o servidor decide e a mensagem dele aparece como veio), que abre a gaveta
 * do item com o lote marcado.
 * Estados (conferência final do layout novo, decisão 0042): carregando com o esqueleto, erro com "Tentar de novo" e o
 * vazio com o próximo passo (cadastrar os ingredientes da área), as peças da lista padrão.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Aviso, Botao, Selo, varianteDaArea } from "@erp/interface";
import type { ItemDoPainel } from "@erp/dominio";
import { nomeComparavel } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import {
  AbasDeVisoes,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  type ColunaDaLista,
  type Ordem,
} from "../lista-padrao";
import { Abas } from "./Abas";
import { consulta, custoMedio, podeTentarDeNovo, dia, hojeNaLoja, leiturasDaBusca, q4, qtd, reais, somarDias, textoQ4 } from "./comum";
import type { ContextoDoEstoque } from "./contexto";
import { Contagens } from "./Contagens";
import { DetalheDoItem, type LoteEmDestaque } from "./DetalheDoItem";
import { DinheiroEmRisco } from "./DinheiroEmRisco";
import { EntradaDeMercadoria } from "./compras/EntradaDeMercadoria";
import { Recebimentos } from "./Recebimentos";
import { TE } from "./textos";

type Aba = "itens" | "contagem" | "entrada";
const ID_DA_LISTA = "itens-do-estoque-lista";
const DIAS_DO_VENCE_LOGO = 3;

/** Soma das áreas visíveis nesta tela (o servidor já manda só as áreas da pessoa). */
export function somaDasAreas(i: ItemDoPainel, areas: readonly string[]) {
  const s = { emUso: 0n, guardado: 0n, bloqueado: 0n, vencido: 0n, livre: 0n, aReceber: 0n, valor: null as bigint | null, emContagem: false };
  for (const a of i.areas) {
    if (!areas.includes(a.area)) continue;
    // Contagem cega: com contagem aberta do item nesta área, o servidor não manda os números.
    if (a.emContagem || a.livre === null) {
      s.emContagem = true;
      continue;
    }
    s.emUso += q4(a.emUso ?? "0");
    s.guardado += q4(a.guardado ?? "0");
    s.bloqueado += q4(a.bloqueado ?? "0");
    s.vencido += q4(a.vencido ?? "0");
    s.livre += q4(a.livre);
    s.aReceber += q4(a.aReceber ?? "0");
    if (a.valorCentavos !== null) s.valor = (s.valor ?? 0n) + BigInt(a.valorCentavos);
  }
  return s;
}

/** Gravidade da situação de reposição (quanto pior, maior), para mostrar só a pior das áreas vistas. */
const GRAVIDADE: Record<string, number> = { saudavel: 0, repor: 1, emergencia: 2, esgotado: 3 };

/** A pior situação de reposição nas áreas vistas e se alguma precisa trazer do guardado. Contagem cega: o servidor não manda. */
export function reposicaoDasAreas(i: Pick<ItemDoPainel, "reposicao">, areas: readonly string[]) {
  let pior: string = "saudavel";
  let abastecer = false;
  for (const r of i.reposicao ?? []) {
    if (!areas.includes(r.area)) continue;
    if ((GRAVIDADE[r.situacao] ?? 0) > (GRAVIDADE[pior] ?? 0)) pior = r.situacao;
    if (r.abastecer) abastecer = true;
  }
  return { pior, abastecer };
}

export const chaveDoItem = (i: Pick<ItemDoPainel, "ingredienteId" | "preparoId">) => (i.ingredienteId !== null ? `i${i.ingredienteId}` : `p${i.preparoId}`);

type VisaoDoEstoque = "todos" | "repor" | "vence";
const VISOES: VisaoDoEstoque[] = ["todos", "repor", "vence"];
type Preferencias = { visao: VisaoDoEstoque; escondidas: string[]; ordem: Ordem };
const PADRAO: Preferencias = { visao: "todos", escondidas: ["bloqueado", "vencido", "aReceber", "custoMedio"], ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const visao = VISOES.includes(x.visao as VisaoDoEstoque) ? (x.visao as VisaoDoEstoque) : "todos";
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : PADRAO.escondidas;
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { visao, escondidas, ordem };
}

export function PainelDoEstoque({ contexto, areasDaPagina, titulo, usuarioId }: { contexto: ContextoDoEstoque; areasDaPagina: readonly string[]; titulo: string; usuarioId: number }) {
  const minhas = useMemo(() => contexto.areas.filter((a) => areasDaPagina.includes(a.valor)), [contexto.areas, areasDaPagina]);
  const codigos = useMemo(() => minhas.map((a) => a.valor), [minhas]);
  const [itens, setItens] = useState<ItemDoPainel[] | null>(null);
  const [erro, setErro] = useState("");
  /** "Tentar de novo" só quando ler de novo pode dar certo (não numa recusa por permissão ou pedido inválido). */
  const [repetir, setRepetir] = useState(false);
  const [aba, setAba] = useState<Aba>("itens");
  const [busca, setBusca] = useState("");
  const [area, setArea] = useState("");
  // Na cozinha (uma área só) a coluna Área começa escondida; no salão (bebidas, cafeteria e sorvete), à vista.
  const padrao = useMemo<Preferencias>(() => ({ ...PADRAO, escondidas: areasDaPagina.length <= 1 ? [...PADRAO.escondidas, "area"] : PADRAO.escondidas }), [areasDaPagina]);
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`estoque.${areasDaPagina.join("-")}.${usuarioId}`, padrao, validarPreferencias);
  const celular = usarCelular();
  const [aberto, setAberto] = useState<string | null>(null);
  /** Lote achado pela etiqueta (marcado na gaveta). */
  const [destaque, setDestaque] = useState<LoteEmDestaque | null>(null);
  /** Busca de etiqueta no servidor: procurando ou a mensagem de "não achou". */
  const [buscaNoServidor, setBuscaNoServidor] = useState<{ etiqueta: string; mensagem: string } | null>(null);
  /** Última etiqueta perguntada ao servidor (a recarga da lista não pergunta de novo nem reabre a gaveta). */
  const procurada = useRef<string | null>(null);
  /** Muda a cada recarga: o bloco "Dinheiro em risco" busca de novo. */
  const [versao, setVersao] = useState(0);

  const recarregar = useCallback(async () => {
    setVersao((v) => v + 1);
    const r = await chamar<ItemDoPainel[]>("/api/estoque");
    if (r.ok && r.dados) {
      setItens(r.dados);
      setErro("");
    } else {
      setErro(r.mensagem);
      setRepetir(podeTentarDeNovo(r.status));
    }
  }, []);

  useEffect(() => {
    void recarregar();
  }, [recarregar]);

  /** "Tentar de novo": tira o erro (sem lista, volta ao esqueleto) e lê de novo. */
  const tentarDeNovo = () => {
    setErro("");
    void recarregar();
  };

  const daPagina = useMemo(
    () => (itens ?? []).filter((i) => codigos.includes(i.areaPadrao) || i.areas.some((a) => codigos.includes(a.area))),
    [itens, codigos],
  );
  const hoje = hojeNaLoja();
  const limite = somarDias(hoje, DIAS_DO_VENCE_LOGO);
  const termo = nomeComparavel(busca);
  const leituras = useMemo(() => leiturasDaBusca(busca), [busca]);
  /** O texto que vai ao servidor quando parece etiqueta (nulo se não parece). */
  const etiquetaBuscada = leituras.length > 0 ? busca.trim().toUpperCase() : null;
  const etiquetaDoItem = (i: ItemDoPainel) => i.etiquetas.find((e) => leituras.includes(e)) ?? null;
  const codigoBuscado = busca.trim().toUpperCase();
  const areasVistas = area ? [area] : codigos;
  const achaNaBusca = (i: ItemDoPainel) =>
    nomeComparavel(i.nome).includes(termo) || (i.codigo !== null && i.codigo === codigoBuscado) || etiquetaDoItem(i) !== null;
  const venceLogoOuVencido = (i: ItemDoPainel) => {
    const soma = somaDasAreas(i, areasVistas);
    return soma.vencido > 0n || (i.proximaValidade !== null && i.proximaValidade <= limite);
  };
  const naVisao = (i: ItemDoPainel, v: VisaoDoEstoque) => (v === "repor" ? reposicaoDasAreas(i, areasVistas).pior !== "saudavel" : v === "vence" ? venceLogoOuVencido(i) : true);
  // Busca e área (as contagens das visões já levam em conta), depois a visão.
  const buscados = daPagina.filter((i) => {
    if (termo && !achaNaBusca(i)) return false;
    if (area && i.areaPadrao !== area && !i.areas.some((a) => a.area === area)) return false;
    return true;
  });
  const visao = prefs.visao;
  const filtrados = buscados.filter((i) => naVisao(i, visao));
  // A gaveta pode abrir um item achado pela etiqueta que não está nesta tela (está em outra área da pessoa).
  const itemAberto = aberto ? (daPagina.find((i) => chaveDoItem(i) === aberto) ?? itens?.find((i) => chaveDoItem(i) === aberto)) : undefined;
  const etiquetaNaLista = leituras.length > 0 && daPagina.some((i) => etiquetaDoItem(i) !== null);

  // Parece etiqueta e não está na lista carregada: pergunta ao servidor (que confere as áreas da
  // pessoa) e abre a gaveta do item com o lote marcado. Espera a pessoa parar de digitar.
  useEffect(() => {
    if (etiquetaBuscada === null || etiquetaNaLista || !itens) {
      procurada.current = null;
      setBuscaNoServidor(null);
      return;
    }
    if (procurada.current === etiquetaBuscada) return;
    let vivo = true;
    setBuscaNoServidor({ etiqueta: etiquetaBuscada, mensagem: TE.etiqueta.procurando(etiquetaBuscada) });
    const espera = window.setTimeout(async () => {
      const r = await chamar<{ itemId: number; ingredienteId: number | null; preparoId: number | null; loteId: number; etiqueta: string }>(`/api/estoque/etiqueta${consulta({ etiqueta: etiquetaBuscada })}`);
      if (!vivo) return;
      procurada.current = etiquetaBuscada;
      if (!r.ok || !r.dados) return setBuscaNoServidor({ etiqueta: etiquetaBuscada, mensagem: r.mensagem });
      setBuscaNoServidor(null);
      setDestaque({ loteId: r.dados.loteId, etiqueta: r.dados.etiqueta });
      setAberto(chaveDoItem(r.dados));
    }, 400);
    return () => {
      vivo = false;
      window.clearTimeout(espera);
    };
  }, [etiquetaBuscada, etiquetaNaLista, itens]);

  /** Tocar num item: se a busca é uma etiqueta dele, o lote fica marcado na gaveta. */
  const abrirItem = (i: ItemDoPainel) => {
    const etiqueta = etiquetaDoItem(i);
    setDestaque(etiqueta !== null ? { loteId: null, etiqueta } : null);
    setAberto(chaveDoItem(i));
  };

  // ---------------------------------------------------------------- colunas (a soma das áreas vistas, por item)
  const somaDe = (i: ItemDoPainel) => somaDasAreas(i, areasVistas);
  const cegoDe = (i: ItemDoPainel) => estaCego(i, areasVistas);
  const n = (i: ItemDoPainel, v: bigint) => (cegoDe(i) ? TE.painel.emContagem : qtd(textoQ4(v), i.unidade));
  const ordemQtd = (f: (s: ReturnType<typeof somaDasAreas>) => bigint) => (i: ItemDoPainel) => (cegoDe(i) ? null : Number(f(somaDe(i))));
  const numero = (i: ItemDoPainel, v: bigint, destaque = false, testid?: string) => (
    <span className={`est-qtd${destaque && v > 0n ? " est-qtd--destaque" : ""}`} data-testid={testid}>
      {n(i, v)}
    </span>
  );
  const todasAsColunas: ColunaDaLista<ItemDoPainel>[] = [
    { id: "item", titulo: TE.painel.colItem, fixa: true, celula: (i) => <NomeDoItem item={i} aoAbrir={() => abrirItem(i)} />, ordenar: (i) => i.nome },
    {
      id: "area",
      titulo: TE.painel.area,
      escondidaPorPadrao: areasDaPagina.length <= 1,
      celula: (i) => <Selo variante={varianteDaArea(i.areaPadrao)}>{contexto.nomeDaArea[i.areaPadrao] ?? i.areaPadrao}</Selo>,
      ordenar: (i) => contexto.nomeDaArea[i.areaPadrao] ?? i.areaPadrao,
    },
    { id: "emUso", titulo: TE.painel.emUso, alinhar: "fim", celula: (i) => numero(i, somaDe(i).emUso), ordenar: ordemQtd((x) => x.emUso) },
    { id: "guardado", titulo: TE.painel.guardado, alinhar: "fim", celula: (i) => numero(i, somaDe(i).guardado), ordenar: ordemQtd((x) => x.guardado) },
    { id: "livre", titulo: TE.painel.livre, alinhar: "fim", celula: (i) => <strong>{numero(i, somaDe(i).livre, false, "livre")}</strong>, ordenar: ordemQtd((x) => x.livre) },
    { id: "bloqueado", titulo: TE.painel.bloqueado, alinhar: "fim", escondidaPorPadrao: true, celula: (i) => numero(i, somaDe(i).bloqueado, true), ordenar: ordemQtd((x) => x.bloqueado) },
    { id: "vencido", titulo: TE.painel.vencido, alinhar: "fim", escondidaPorPadrao: true, celula: (i) => numero(i, somaDe(i).vencido, true), ordenar: ordemQtd((x) => x.vencido) },
    { id: "aReceber", titulo: TE.painel.aReceber, alinhar: "fim", escondidaPorPadrao: true, celula: (i) => numero(i, somaDe(i).aReceber, true), ordenar: ordemQtd((x) => x.aReceber) },
    { id: "situacao", titulo: TE.painel.colSituacao, celula: (i) => <SelosDoItem item={i} areas={areasVistas} limite={limite} />, ordenar: (i) => -GRAVIDADE[reposicaoDasAreas(i, areasVistas).pior]! },
    { id: "validade", titulo: TE.painel.colValidade, celula: (i) => <span className="est-suave">{i.proximaValidade ? dia(i.proximaValidade) : "—"}</span>, ordenar: (i) => i.proximaValidade },
    ...(contexto.podeVerCusto
      ? ([
          { id: "valor", titulo: TE.painel.valor, alinhar: "fim", celula: (i) => <span className="est-qtd">{somaDe(i).valor === null ? "—" : reais(somaDe(i).valor!.toString())}</span>, ordenar: (i) => (somaDe(i).valor === null ? null : Number(somaDe(i).valor)) },
          { id: "custoMedio", titulo: TE.painel.custoMedio, alinhar: "fim", escondidaPorPadrao: true, celula: (i) => <span className="est-suave">{custoMedio(i.custoMedioCentavos, i.unidade) || "—"}</span> },
        ] satisfies ColunaDaLista<ItemDoPainel>[])
      : []),
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenados = ordenarLinhas(filtrados, todasAsColunas, prefs.ordem);

  return (
    <div className="hor-tela est-tela">
      <header className="hor-tela__cabeca">
        <h1>{titulo}</h1>
        <p className="hor-tela__intro">{TE.painel.intro}</p>
      </header>
      {minhas.length === 0 && <Aviso tipo="atencao">{TE.painel.semArea}</Aviso>}
      {/* Carregando (esqueleto) e erro com "Tentar de novo", como na lista padrão. Se uma recarga falha com a lista já
          na tela (depois de um lançamento), o erro fica em cima e o resto continua (nada do que foi digitado se perde). */}
      {(!itens || erro) && (
        <EstadoDaLista carregando={!itens} erro={erro} vazio={null} textoCarregando={TE.painel.carregando} aoTentarDeNovo={repetir ? tentarDeNovo : undefined}>
          {null}
        </EstadoDaLista>
      )}
      {/* Veio de outra área para esta tela: quem recebe confirma ou recusa (25/11/2026). */}
      {itens && minhas.length > 0 && <Recebimentos contexto={contexto} areas={codigos} aoMudar={() => void recarregar()} />}
      {/* D1 (ideia nº 15): só quem vê custos; sem custos.ver a rota nem é chamada. */}
      {itens && minhas.length > 0 && contexto.podeVerCusto && (
        <DinheiroEmRisco
          contexto={contexto}
          areas={codigos}
          versao={versao}
          aoAbrirItem={(itemId) => {
            const i = daPagina.find((x) => x.itemId === itemId);
            if (i) {
              setDestaque(null);
              setAberto(chaveDoItem(i));
            }
          }}
        />
      )}
      {itens && minhas.length > 0 && (
        <Abas
          rotulo={TE.painel.abas}
          abas={[
            { valor: "itens", texto: TE.painel.abaItens },
            { valor: "contagem", texto: TE.painel.abaContagem },
            { valor: "entrada", texto: TE.painel.abaEntrada },
          ]}
          atual={aba}
          aoTrocar={setAba}
        >
          {aba === "itens" && (
            <div className="lp-tela">
              <AbasDeVisoes
                rotulo={TE.painel.visoes}
                controla={ID_DA_LISTA}
                atual={visao}
                aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDoEstoque })}
                visoes={VISOES.map((v) => ({ id: v, nome: TE.painel.visao[v], contagem: buscados.filter((i) => naVisao(i, v)).length }))}
              />
              <BarraDaLista
                direita={
                  !celular && (
                    <BotaoColunas
                      colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))}
                      aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })}
                    />
                  )
                }
              >
                <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={TE.painel.busca} exemplo={TE.painel.buscaPlaceholder} />
                {minhas.length > 1 && <ChipDeFiltro rotulo={TE.painel.area} todosTexto={TE.painel.todas} opcoes={minhas} valor={area} aoMudar={setArea} />}
              </BarraDaLista>
              {buscaNoServidor && (
                <p className="est-busca__aviso" aria-live="polite" data-testid="busca-da-etiqueta">
                  {buscaNoServidor.mensagem}
                </p>
              )}
              {/* Vazio com o próximo passo: sem item no cadastro, o caminho para cadastrar (quem cadastra) ou a quem pedir;
                  com busca ou área, limpar. */}
              <EstadoDaLista
                id={ID_DA_LISTA}
                carregando={false}
                erro=""
                textoCarregando={TE.painel.carregando}
                vazio={
                  daPagina.length === 0
                    ? contexto.podeCadastrar
                      ? TE.painel.vazio
                      : TE.painel.vazioSemCadastro
                    : ordenados.length === 0
                      ? termo || area
                        ? TE.painel.nenhum
                        : TE.painel.nadaNaVisao
                      : null
                }
                acao={
                  daPagina.length === 0
                    ? contexto.podeCadastrar && (
                        <Link className="erp-botao erp-botao--secundario" href="/cadastros">
                          {TE.painel.abrirIngredientes}
                        </Link>
                      )
                    : (termo || area) && (
                        <Botao
                          variante="secundario"
                          onClick={() => {
                            setBusca("");
                            setArea("");
                          }}
                        >
                          {TE.painel.limpar}
                        </Botao>
                      )
                }
              >
                {celular ? (
                  <div data-testid="itens-do-estoque">
                    <CartoesDaLista
                      rotulo={TE.painel.rotuloLista}
                      id={ID_DA_LISTA}
                      linhas={ordenados}
                      chave={chaveDoItem}
                      propsDaLinha={(i) => ({ "data-testid": `item-${i.nome}` })}
                      cartao={(i) => <CartaoDoItem item={i} areas={areasVistas} contexto={contexto} limite={limite} aoAbrir={() => abrirItem(i)} />}
                    />
                  </div>
                ) : (
                  <div className="lp-lista" data-testid="itens-do-estoque">
                    <TabelaPadrao
                      rotulo={TE.painel.rotuloLista}
                      id={ID_DA_LISTA}
                      colunas={colunas}
                      linhas={ordenados}
                      chave={chaveDoItem}
                      ordem={prefs.ordem}
                      aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
                      aoAbrir={abrirItem}
                      linhaAberta={aberto}
                      propsDaLinha={(i) => ({ "data-testid": `item-${i.nome}` })}
                    />
                  </div>
                )}
              </EstadoDaLista>
            </div>
          )}
          {/* Quem recebe a mercadoria (cozinha ou salão) dá entrada aqui, nas áreas desta tela. Valor só com custos.ver. */}
          {aba === "entrada" && <EntradaDeMercadoria contexto={{ ...contexto, areas: minhas }} aoGravar={() => void recarregar()} />}
          {aba === "contagem" && <Contagens contexto={contexto} areas={minhas} itens={daPagina} aoMudar={() => void recarregar()} />}
        </Abas>
      )}
      {itemAberto && (
        <DetalheDoItem
          resumo={itemAberto}
          contexto={contexto}
          areas={minhas}
          destaque={destaque}
          aoFechar={() => {
            setAberto(null);
            setDestaque(null);
          }}
          aoMudar={() => void recarregar()}
        />
      )}
    </div>
  );
}

/** Contagem cega: com contagem aberta do item nas áreas vistas, no lugar dos números, "Em contagem". */
function estaCego(item: ItemDoPainel, areas: readonly string[]) {
  const s = somaDasAreas(item, areas);
  return s.emContagem || (item.emContagem && areas.includes(item.areaPadrao) && item.areas.every((a) => !areas.includes(a.area) || a.emContagem));
}

/** Nome (botão que abre a gaveta, pelo teclado) e o código do produto para a etiqueta. */
function NomeDoItem({ item, aoAbrir }: { item: ItemDoPainel; aoAbrir: () => void }) {
  return (
    <span className="est-nome">
      <button type="button" className="est-nome__botao" onClick={aoAbrir} aria-label={TE.painel.abrir(item.nome)}>
        {item.nome}
      </button>
      {item.codigo && item.usaEtiqueta && (
        <span className="est-item__codigo" data-testid="codigo-do-item">
          <span className="ajuda__so-leitor">{TE.etiqueta.codigoDoItem} </span>
          {item.codigo}
        </span>
      )}
      {item.preparoId !== null && <span className="est-suave">{TE.painel.preparo}</span>}
    </span>
  );
}

/** Selos do item: reposição (pior situação nas áreas vistas), validade, contagem e "trazer do guardado". Sempre com a palavra. */
function SelosDoItem({ item, areas, limite }: { item: ItemDoPainel; areas: readonly string[]; limite: string }) {
  const s = somaDasAreas(item, areas);
  const cego = estaCego(item, areas);
  const total = s.emUso + s.guardado + s.aReceber;
  const venceLogo = item.proximaValidade !== null && item.proximaValidade <= limite;
  const rep = reposicaoDasAreas(item, areas);
  return (
    <span className="est-item__selos">
      {rep.pior === "esgotado" && (
        <Selo variante="perigo" icone="alerta" data-testid="situacao">
          {TE.painel.esgotou}
        </Selo>
      )}
      {rep.pior === "emergencia" && (
        <Selo variante="perigo" data-testid="situacao">
          {TE.painel.emergencia}
        </Selo>
      )}
      {rep.pior === "repor" && (
        <Selo variante="alerta" data-testid="situacao">
          {TE.painel.repor}
        </Selo>
      )}
      {s.vencido > 0n && (
        <Selo variante="perigo" icone="alerta">
          {TE.painel.venceu}
        </Selo>
      )}
      {venceLogo && s.vencido === 0n && (
        <Selo variante="alerta" icone="relogio">
          {TE.painel.venceLogo(dia(item.proximaValidade))}
        </Selo>
      )}
      {cego && <Selo variante="info">{TE.painel.emContagem}</Selo>}
      {rep.abastecer && <Selo variante="info">{TE.painel.trazerDoGuardado}</Selo>}
      {total === 0n && !cego && rep.pior !== "esgotado" && <Selo>{TE.painel.zerado}</Selo>}
    </span>
  );
}

/** O item no celular (cartão): nome, livre, selos e os números. Tocar abre a gaveta. */
function CartaoDoItem({ item, areas, contexto, limite, aoAbrir }: { item: ItemDoPainel; areas: readonly string[]; contexto: ContextoDoEstoque; limite: string; aoAbrir: () => void }) {
  const s = somaDasAreas(item, areas);
  const cego = estaCego(item, areas);
  const n = (v: bigint) => (cego ? TE.painel.emContagem : qtd(textoQ4(v), item.unidade));
  const venceLogo = item.proximaValidade !== null && item.proximaValidade <= limite;
  return (
    <button type="button" className="est-item__botao" onClick={aoAbrir} aria-label={TE.painel.abrir(item.nome)}>
      <span className="est-item__cabeca">
        <span className="est-item__nome">
          {item.nome}
          {item.codigo && item.usaEtiqueta && (
            <>
              {" "}
              <span className="est-item__codigo" data-testid="codigo-do-item">
                <span className="ajuda__so-leitor">{TE.etiqueta.codigoDoItem} </span>
                {item.codigo}
              </span>
            </>
          )}
        </span>
        <span className="est-item__livre" data-testid="livre">
          <span className="est-item__rotulo">{TE.painel.livre}</span> {n(s.livre)}
        </span>
      </span>
      <span className="est-item__selos">
        <Selo variante={varianteDaArea(item.areaPadrao)}>{contexto.nomeDaArea[item.areaPadrao] ?? item.areaPadrao}</Selo>
        {item.preparoId !== null && <Selo variante="info">{TE.painel.preparo}</Selo>}
        <SelosDoItem item={item} areas={areas} limite={limite} />
      </span>
      <span className="est-item__numeros">
        <Numero rotulo={TE.painel.emUso} valor={n(s.emUso)} />
        <Numero rotulo={TE.painel.guardado} valor={n(s.guardado)} />
        <Numero rotulo={TE.painel.bloqueado} valor={n(s.bloqueado)} destaque={s.bloqueado > 0n} />
        <Numero rotulo={TE.painel.vencido} valor={n(s.vencido)} destaque={s.vencido > 0n} />
        {s.aReceber > 0n && <Numero rotulo={TE.painel.aReceber} valor={n(s.aReceber)} destaque />}
      </span>
      {(item.proximaValidade || s.valor !== null || item.custoMedioCentavos) && (
        <span className="est-item__rodape">
          {item.proximaValidade && !venceLogo && <span>{TE.painel.proxima(dia(item.proximaValidade))}</span>}
          {s.valor !== null && (
            <span>
              {TE.painel.valor}: {reais(s.valor.toString())}
            </span>
          )}
          {item.custoMedioCentavos && (
            <span>
              {TE.painel.custoMedio}: {custoMedio(item.custoMedioCentavos, item.unidade)}
            </span>
          )}
        </span>
      )}
    </button>
  );
}

function Numero({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <span className={`est-numero${destaque ? " est-numero--destaque" : ""}`}>
      <span className="est-numero__rotulo">{rotulo}</span>
      <span className="est-numero__valor">{valor}</span>
    </span>
  );
}
