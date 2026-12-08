"use client";

/**
 * Alterações de pedidos (E13 parte 2; decisões 0011 e 0034) na LISTA PADRÃO (decisão 0042, parte 11b): cada item tirado
 * depois de enviado para a cozinha, com quem tirou, quando, o motivo, se voltou ao estoque ou virou perda e o valor.
 * Só leitura (não há gaveta: a linha já mostra tudo o que o servidor manda).
 * - Visões pelo motivo (Todas, Lançado errado, Cliente trocou, Outro motivo), com a contagem já com a busca e os filtros.
 * - Chips: Período (7, 30 ou 90 dias; a mesma rota, `?dias=`) e Estoque (voltou ou virou perda). Busca sem acento.
 * - Colunas guardadas neste aparelho, por pessoa; ordem por coluna. No celular, cartões.
 * A página confere `auditoria.ver` no servidor e a rota confere de novo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { NOME_DO_MOTIVO, type AlteracaoDePedido, type TipoDeMotivo } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";

const ID_DA_LISTA = "lista-de-alteracoes";
const POR_PAGINA = 50;
const VISOES = ["todas", "lancado_errado", "cliente_trocou", "outro"] as const;
type VisaoDeAlteracoes = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDeAlteracoes, string> = { todas: "Todas", lancado_errado: "Lançado errado", cliente_trocou: "Cliente trocou", outro: "Outro motivo" };
const PADRAO: PreferenciasDaLista<VisaoDeAlteracoes> = { visao: "todas", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const tipoDe = (a: AlteracaoDePedido): TipoDeMotivo => a.motivoTipo ?? "outro";
const naVisao = (a: AlteracaoDePedido, v: VisaoDeAlteracoes) => v === "todas" || tipoDe(a) === v;
/** Período: "" é o padrão (7 dias); os outros vão na rota como `?dias=`. */
const PERIODOS = [
  { valor: "30", texto: "Últimos 30 dias" },
  { valor: "90", texto: "Últimos 90 dias" },
];

export function Alteracoes({ usuarioId }: { usuarioId: number }) {
  const [periodo, setPeriodo] = useState("");
  const dias = Number(periodo || 7);
  const [lista, setLista] = useState<AlteracaoDePedido[] | null>(null);
  const [cortado, setCortado] = useState(false);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [estoque, setEstoque] = useState("");
  const [pagina, setPagina] = useState(1);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`alteracoes.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();

  const carregar = useCallback(async (d: number, vivo: () => boolean = () => true) => {
    setLista(null);
    setErro("");
    const r = await chamar<{ alteracoes: AlteracaoDePedido[]; cortado: boolean }>(`/api/pedidos/alteracoes?dias=${d}`);
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setLista(r.dados.alteracoes);
      setCortado(r.dados.cortado);
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void carregar(dias, () => vivo);
    return () => {
      vivo = false;
    };
  }, [dias, carregar]);

  const todos = lista ?? [];
  const filtrados = todos.filter(
    (a) => (!estoque || (estoque === "voltou") === a.materialServe) && achaNaBusca(busca, a.produto, a.pedido, String(a.pedidoId), a.por, a.motivo, NOME_DO_MOTIVO[tipoDe(a)]),
  );
  const visao = prefs.visao;
  const naAba = filtrados.filter((a) => naVisao(a, visao));
  const soma = (l: AlteracaoDePedido[]) => l.reduce((s, a) => s + a.valorCentavos, 0);
  const perda = soma(naAba.filter((a) => !a.materialServe));

  const motivo = (a: AlteracaoDePedido) => (
    <SeloDeSituacao situacao={tipoDe(a) === "lancado_errado" ? "atencao" : "info"}>{NOME_DO_MOTIVO[tipoDe(a)]}</SeloDeSituacao>
  );
  const destino = (a: AlteracaoDePedido) => (
    <SeloDeSituacao situacao={a.materialServe ? "ok" : "urgente"}>{a.materialServe ? "Voltou ao estoque" : "Virou perda"}</SeloDeSituacao>
  );
  const valor = (a: AlteracaoDePedido) => <span className="lp-numero">{textoDosCentavos(a.valorCentavos)}</span>;
  // Nome e, embaixo, a data (antes ficavam grudados: "Teste caixa07/12/2026").
  const quem = (a: AlteracaoDePedido) => (
    <span className="lp-nome__texto">
      <span>{a.por}</span>
      <span className="lp-nome__detalhe">{formatarDataHora(a.em)}</span>
    </span>
  );
  const nomeDoItem = (a: AlteracaoDePedido) => `${a.quantidade}x ${a.produto}`;
  const comanda = (a: AlteracaoDePedido) => `${a.pedido} (comanda ${a.pedidoId})`;

  const todasAsColunas: ColunaDaLista<AlteracaoDePedido>[] = [
    { id: "item", titulo: "Item tirado", fixa: true, celula: (a) => <NomeQueAbre nome={nomeDoItem(a)} rotulo={nomeDoItem(a)} detalhe={comanda(a)} />, ordenar: (a) => a.produto },
    { id: "motivo", titulo: "Motivo", celula: motivo, ordenar: (a) => NOME_DO_MOTIVO[tipoDe(a)] },
    { id: "estoque", titulo: "Estoque", celula: destino, ordenar: (a) => (a.materialServe ? 0 : 1) },
    { id: "valor", titulo: "Valor", alinhar: "fim", celula: valor, ordenar: (a) => a.valorCentavos },
    { id: "quem", titulo: "Quem tirou e quando", celula: quem, ordenar: (a) => String(a.em) },
    { id: "explicacao", titulo: "Motivo escrito", celula: (a) => <span className="cad-texto-curto">{a.motivo}</span>, ordenar: (a) => a.motivo },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  // Padrão: as mais recentes primeiro (a ordem do servidor).
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  // Mudou a busca, um filtro, a visão, a ordem ou o período: volta à página 1.
  const chaveDoFiltro = JSON.stringify([busca, estoque, periodo, visao, prefs.ordem]);
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
  }
  const paginaValida = Math.min(pagina, Math.max(1, Math.ceil(linhas.length / POR_PAGINA)));
  const daPagina = linhas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (a: AlteracaoDePedido) => ({ "data-testid": `alteracao-${a.id}` });

  const filtrando = !!(busca.trim() || estoque);
  const vazio = !lista
    ? null
    : todos.length === 0
      ? dias < 90
        ? `Nenhum item foi tirado depois de enviado nos últimos ${dias} dias. Veja um período maior:`
        : "Nenhum item foi tirado depois de enviado nos últimos 90 dias. Quando alguém tirar um item já enviado para a cozinha, ele aparece aqui."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : filtrando
            ? "Nenhuma alteração com esses filtros."
            : "Nenhuma alteração nesta visão."
        : null;

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista titulo="Alterações de pedidos" intro="Cada item tirado depois de ir para a cozinha: quem tirou, por quê e se voltou ao estoque ou virou perda." />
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
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar alteração" exemplo="Buscar, ex.: Mesa 5" />
        <ChipDeFiltro rotulo="Período" todosTexto="Últimos 7 dias" opcoes={PERIODOS} valor={periodo} aoMudar={setPeriodo} />
        <ChipDeFiltro
          rotulo="Estoque"
          todosTexto="Voltou ou virou perda"
          opcoes={[
            { valor: "voltou", texto: "Voltou ao estoque" },
            { valor: "perda", texto: "Virou perda" },
          ]}
          valor={estoque}
          aoMudar={setEstoque}
        />
      </BarraDaLista>
      <AbasDeVisoes
        rotulo="Visões das alterações"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeAlteracoes })}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((a) => naVisao(a, v)).length }))}
      />
      {cortado && <Aviso tipo="atencao">Mostrando só as {todos.length} mais recentes: escolha um período menor para ver todas e somar certo.</Aviso>}
      {lista && linhas.length > 0 && (
        <p className="hor-tela__intro" data-testid="alteracoes-resumo">
          {linhas.length === 1 ? "1 alteração" : `${linhas.length} alterações`} nos últimos {dias} dias, {textoDosCentavos(soma(linhas))} em itens tirados
          {perda ? `; ${textoDosCentavos(perda)} viraram perda` : "; nada virou perda"}.
        </p>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={erro}
        textoCarregando="Carregando as alterações…"
        aoTentarDeNovo={() => void carregar(dias)}
        vazio={vazio}
        acao={
          filtrando ? (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setEstoque("");
              }}
            >
              Limpar a busca e os filtros
            </Botao>
          ) : (
            // Nada no período: o próximo passo é olhar um período maior (a mesma rota, com ?dias=).
            todos.length === 0 &&
            dias < 90 && (
              <span className="cad-selos">
                {dias < 30 && (
                  <Botao variante="secundario" onClick={() => setPeriodo("30")}>
                    Ver os últimos 30 dias
                  </Botao>
                )}
                <Botao variante="secundario" onClick={() => setPeriodo("90")}>
                  Ver os últimos 90 dias
                </Botao>
              </span>
            )
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Alterações de pedidos"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(a) => a.id}
            propsDaLinha={propsDaLinha}
            cartao={(a) => (
              <CartaoQueAbre titulo={nomeDoItem(a)} rotulo={nomeDoItem(a)} lado={valor(a)}>
                <span className="lp-suave">{comanda(a)}</span>
                <span className="cad-selos">
                  {motivo(a)}
                  {destino(a)}
                </span>
                <span className="lp-suave">
                  {a.por}, {formatarDataHora(a.em)}. Motivo: {a.motivo}
                </span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao rotulo="Alterações de pedidos" id={ID_DA_LISTA} colunas={colunas} linhas={daPagina} chave={(a) => a.id} ordem={prefs.ordem} aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })} propsDaLinha={propsDaLinha} />
            <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["alteração", "alterações"]} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
    </div>
  );
}
