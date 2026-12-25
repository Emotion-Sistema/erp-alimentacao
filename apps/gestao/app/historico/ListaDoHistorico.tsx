"use client";

/**
 * Histórico de pedidos na LISTA PADRÃO (decisão 0042, parte 3; "Telas faltantes"; E15 parte 2, RC-17, decisão 0036). A busca
 * continua no servidor, com os mesmos filtros no endereço; a tela só troca o endereço (o Next pede a página de novo, sem
 * recarregar) e mostra "carregando" enquanto isso. 50 pedidos por página, como antes.
 * - Abas pela situação (Todos, Abertos, Entregues, Fechados, Cancelados): o filtro `situacao` de antes. Com o número quando a
 *   busca tem até 200 pedidos (a página lê todos e as páginas de 50 passam aqui mesmo); com mais, as páginas vêm do servidor,
 *   como antes, e só a aba aberta mostra quantos achou (se couberem numa página), como em Empresas.
 * - Chips no lugar do formulário: "Período" e "Mais filtros" abrem a gaveta com os campos de antes (de, até, número,
 *   cliente, mesa, produto, horário e valor); Canal, Atendente e Cozinha escolhem na hora; "Tirar os filtros" volta a hoje.
 * - A busca da barra (sem acento) procura nos pedidos carregados; sem achar, oferece procurar o número em todos os dias ou o
 *   nome do cliente (os filtros de sempre, no servidor).
 * - O pedido abre na gaveta (a linha do tempo, imprimir e baixar a planilha), com `?pedido=` no endereço: o topo e o menu
 *   mostram o Histórico. Fechar (e abrir de novo o mesmo pedido) só troca o endereço, sem ler a página de novo. As páginas
 *   de 50 da busca que coube na tela também vão no endereço (`?pagina=`) sem nova leitura: "voltar" e o link guardado valem.
 *   Colunas e ordem ficam neste aparelho, por pessoa; a aba fica no endereço.
 * Quem vê o quê é do domínio (quem vê todos vê a loja, o supervisor só o salão; o atendente, só os dele): nenhum dado a mais.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  CANAIS_DO_HISTORICO,
  NOME_DA_SITUACAO_DO_HISTORICO,
  NOME_DO_CANAL_DO_HISTORICO,
  SITUACOES_DO_HISTORICO,
  type OpcoesDaBusca,
  type PedidoDoHistorico,
  type SituacaoDoHistorico,
} from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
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
import { dataBr, FILTROS_DO_HISTORICO, quando, SITUACAO_DO_PEDIDO, type FiltroDaGaveta, type ListaLida, type PedidoLido } from "./comum";
import { FiltrosDoHistorico } from "./FiltrosDoHistorico";
import { GavetaDoPedido } from "./GavetaDoPedido";

const ID_DA_LISTA = "lista-do-historico";
const POR_PAGINA = 50;
const VISOES = ["todos", ...SITUACOES_DO_HISTORICO] as const;
type Visao = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<Visao, string> = { todos: "Todos", aberto: "Abertos", entregue: "Entregues", fechado: "Fechados", cancelado: "Cancelados" };
const NO_VAZIO: Record<SituacaoDoHistorico, string> = { aberto: "aberto", entregue: "entregue", fechado: "fechado", cancelado: "cancelado" };
// A aba fica no endereço (`situacao`); no aparelho ficam só as colunas e a ordem.
const PADRAO: PreferenciasDaLista<"todos"> = { visao: "todos", escondidas: [], ordem: null };
const validar = validadorDePreferencias(["todos"] as const, PADRAO);
/** Os filtros que "Tirar os filtros" tira (a aba fica). */
const FILTROS_SEM_ABA = FILTROS_DO_HISTORICO.filter((k) => k !== "situacao");
const SEM_FILTROS: Record<string, null> = Object.fromEntries(FILTROS_SEM_ABA.map((k) => [k, null]));
/** O resumo do chip "Mais filtros" (o período tem o chip dele). */
const RESUMO: [FiltroDaGaveta, (v: string) => string][] = [
  ["numero", (v) => `número ${v}`],
  ["cliente", (v) => `cliente ${v}`],
  ["mesa", (v) => `mesa ${v}`],
  ["produto", (v) => `produto ${v}`],
  ["horaDe", (v) => `a partir das ${v}`],
  ["horaAte", (v) => `até as ${v}`],
  ["valorDe", (v) => `a partir de R$ ${v}`],
  ["valorAte", (v) => `até R$ ${v}`],
];

const selo = (p: { situacao: SituacaoDoHistorico }) => (
  <SeloDeSituacao situacao={SITUACAO_DO_PEDIDO[p.situacao]}>{NOME_DA_SITUACAO_DO_HISTORICO[p.situacao]}</SeloDeSituacao>
);
const itensEnviados = (n: number) => (n === 1 ? "1 item enviado" : `${n} itens enviados`);

function textoDoPeriodo(lista: ListaLida | null): string {
  if (!lista) return "Período";
  if (!lista.periodo) return "Período: todos os dias";
  const { de, ate } = lista.periodo;
  if (de === ate) return de === lista.hoje ? "Período: hoje" : `Período: ${dataBr(de)}`;
  return `Período: ${dataBr(de)} a ${dataBr(ate)}`;
}

type Props = {
  usuarioId: number;
  /** Vê todos os pedidos da loja (o atendente vê só os dele): muda só a frase do topo. */
  todos: boolean;
  /** Os filtros do endereço, como vieram. */
  parametros: Record<string, string>;
  lista: ListaLida | null;
  opcoes: OpcoesDaBusca;
  /** A recusa do domínio (ex.: "Data inválida."). */
  erro: string;
  /** A leitura falhou: "Tentar de novo". */
  falhou: boolean;
  /** O pedido do endereço (`?pedido=`), já lido no servidor. */
  pedido: PedidoLido | null;
};

export function ListaDoHistorico({ usuarioId, todos, parametros, lista, opcoes, erro, falhou, pedido }: Props) {
  const router = useRouter();
  const celular = usarCelular();
  const [prefs, setPrefs] = usarPreferenciaDaLista(`historico.${usuarioId}`, PADRAO, validar);
  const [busca, setBusca] = useState("");
  const [navegando, comecarNavegacao] = useTransition();
  const [abrindo, comecarGaveta] = useTransition();
  const [filtrando, setFiltrando] = useState<"periodo" | "mais" | null>(null);

  // O endereço de agora. Fechar a gaveta e trocar a página de 50 mudam o endereço sem pedir a página de novo ao servidor
  // (o histórico do navegador do Next acompanha); o resto (abas, filtros, abrir outro pedido) pede a página de novo.
  const atual = useSearchParams();
  const daRota = (k: string) => atual.get(k) ?? "";
  const endereco = (mudar: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const k of [...FILTROS_DO_HISTORICO, "pagina", "pedido"]) if (daRota(k)) p.set(k, daRota(k));
    for (const [k, v] of Object.entries(mudar)) if (v) p.set(k, v);
    else p.delete(k);
    const q = p.toString();
    return q ? `/historico?${q}` : "/historico";
  };
  const trocarEndereco = (url: string, novaEntrada: boolean) => (novaEntrada ? window.history.pushState(null, "", url) : window.history.replaceState(null, "", url));

  // A gaveta do pedido segue o endereço (?pedido=): abre na hora do clique (carregando) e o servidor manda a linha do tempo.
  // Se o endereço muda por fora (voltar do navegador, a busca geral), a gaveta acompanha.
  const naRota = daRota("pedido") || null;
  const [aberto, setAberto] = useState<string | null>(naRota);
  const [rotaVista, setRotaVista] = useState<string | null>(naRota);
  if (naRota !== rotaVista) {
    setRotaVista(naRota);
    setAberto(naRota);
  }

  const visao: Visao = (VISOES as readonly string[]).includes(parametros.situacao ?? "") ? (parametros.situacao as Visao) : "todos";
  const comFiltro = FILTROS_SEM_ABA.some((k) => !!parametros[k]);

  /** Troca os filtros do endereço (volta à primeira página e fecha a gaveta); o servidor busca de novo. */
  function ir(mudar: Record<string, string | null>, { rolar = false, limparBusca = false } = {}) {
    if (limparBusca) setBusca("");
    comecarNavegacao(() => router.push(endereco({ pagina: null, pedido: null, ...mudar }), { scroll: rolar }));
  }
  const recarregar = () => comecarNavegacao(() => router.refresh());
  function abrir(p: PedidoDoHistorico) {
    const id = String(p.id);
    setAberto(id);
    // O mesmo pedido que o servidor já mandou (fechou e abriu de novo): só o endereço muda.
    if (pedido?.id === id) trocarEndereco(endereco({ pedido: id }), false);
    else comecarGaveta(() => router.replace(endereco({ pedido: id }), { scroll: false }));
  }
  function fechar() {
    setAberto(null);
    trocarEndereco(endereco({ pedido: null }), false);
  }
  // A busca e a ordem são da tela: mudar uma delas volta à primeira página (tira a página do endereço, sem nova leitura).
  function mudarBusca(v: string) {
    setBusca(v);
    if (daRota("pagina")) trocarEndereco(endereco({ pagina: null }), false);
  }

  const fuso = lista?.fuso ?? "America/Sao_Paulo";
  const carregados = lista?.pedidos ?? [];
  const termo = busca.trim();
  const achados = carregados.filter((p) => achaNaBusca(termo, p.rotulo, String(p.id), p.abertoPor, NOME_DO_CANAL_DO_HISTORICO[p.canal]));
  // Com a busca inteira na página, a aba filtra aqui; sem isso, o servidor já mandou só a aba pedida.
  const daVisao = lista?.completo && visao !== "todos" ? achados.filter((p) => p.situacao === visao) : achados;
  const contagem = (v: Visao): number | undefined => {
    if (!lista) return undefined;
    if (lista.completo) return v === "todos" ? achados.length : achados.filter((p) => p.situacao === v).length;
    return v === visao && lista.pagina === 0 && !lista.temMais ? achados.length : undefined;
  };

  const todasAsColunas: ColunaDaLista<PedidoDoHistorico>[] = [
    {
      id: "pedido",
      titulo: "Pedido",
      fixa: true,
      celula: (p) => <NomeQueAbre nome={p.rotulo} detalhe={`Pedido ${p.id}`} rotulo={`Ver o pedido ${p.id}: ${p.rotulo}`} aoAbrir={() => abrir(p)} />,
      ordenar: (p) => p.id,
    },
    { id: "canal", titulo: "Canal", celula: (p) => NOME_DO_CANAL_DO_HISTORICO[p.canal], ordenar: (p) => NOME_DO_CANAL_DO_HISTORICO[p.canal] },
    { id: "senha", titulo: "Senha", celula: (p) => (p.senha ? <span className="lp-numero">{p.senha}</span> : "—"), ordenar: (p) => p.senha ?? "" },
    { id: "aberto", titulo: "Aberto em", celula: (p) => <span className="lp-numero">{quando(p.abertoEm, fuso)}</span>, ordenar: (p) => p.abertoEm },
    { id: "por", titulo: "Aberto por", celula: (p) => p.abertoPor, ordenar: (p) => p.abertoPor },
    { id: "itens", titulo: "Itens", alinhar: "fim", celula: (p) => <span className="lp-numero">{p.itens}</span>, ordenar: (p) => p.itens },
    { id: "situacao", titulo: "Situação", celula: selo, ordenar: (p) => NOME_DA_SITUACAO_DO_HISTORICO[p.situacao] },
    { id: "valor", titulo: "Valor", alinhar: "fim", celula: (p) => <strong className="lp-numero">{textoDosCentavos(p.totalCentavos)}</strong>, ordenar: (p) => p.totalCentavos },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(daVisao, todasAsColunas, prefs.ordem);
  const propsDaLinha = (p: PedidoDoHistorico) => ({ "data-testid": `historico-${p.id}`, "data-situacao": p.situacao });

  // Com a busca inteira na tela, as páginas de 50 passam aqui (a ordem e a busca valem para todas) e a página vai no endereço
  // (`?pagina=`, como antes), sem ler de novo: "voltar" e o link guardado caem na mesma página. Mudar a aba, um filtro, a
  // busca ou a ordem volta à primeira.
  const daPagina = Number(daRota("pagina"));
  const paginaNaTela = Number.isInteger(daPagina) && daPagina > 0 ? daPagina : 0;
  const ultimaPagina = Math.max(0, Math.ceil(linhas.length / POR_PAGINA) - 1);
  const pagina = Math.min(paginaNaTela, ultimaPagina);
  const linhasDaPagina = lista?.completo ? linhas.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA) : linhas;
  const irParaPagina = (n: number) => {
    if (lista?.completo) {
      trocarEndereco(endereco({ pagina: n > 0 ? String(n) : null, pedido: null }), true);
      document.getElementById(ID_DA_LISTA)?.scrollIntoView({ block: "start" });
    } else ir({ pagina: n > 0 ? String(n) : null }, { rolar: true });
  };
  const paginas =
    lista &&
    (lista.completo ? (
      <Paginacao pagina={pagina + 1} total={linhas.length} porPagina={POR_PAGINA} nome={["pedido", "pedidos"]} aoMudar={(p) => irParaPagina(p - 1)} />
    ) : (
      <PaginasDoServidor lista={lista} aoIr={irParaPagina} />
    ));

  const resumoDaGaveta = RESUMO.filter(([k]) => parametros[k]).map(([k, texto]) => texto(parametros[k]!)).join(", ");
  const vazio = (() => {
    if (!lista || linhas.length > 0) return null;
    if (termo) return `Nada encontrado para "${termo}" nos pedidos ${lista.completo ? "desta busca" : "desta página"}.`;
    if (visao !== "todos") return `Nenhum pedido ${NO_VAZIO[visao]} ${comFiltro ? "com esses filtros" : "hoje"}.`;
    return comFiltro ? "Nenhum pedido com esses filtros. Tire um filtro ou mude a data." : "Nenhum pedido hoje ainda. Mude a data para ver os de outros dias.";
  })();
  // Sem achar na lista: a busca vira o filtro de sempre (o número em todos os dias, sem os outros filtros, para achar aquele
  // pedido; o nome do cliente, nos filtros de agora). O domínio aceita até 40 letras no nome do cliente.
  const ofertaDaBusca = termo && (
    <div className="hist-vazio__acoes">
      {/^\d{1,10}$/.test(termo) ? (
        <Botao variante="secundario" onClick={() => ir({ ...SEM_FILTROS, situacao: null, numero: termo }, { limparBusca: true })}>
          Procurar o pedido {termo} em todos os dias
        </Botao>
      ) : (
        termo.length <= 40 && (
          <Botao variante="secundario" onClick={() => ir({ cliente: termo }, { limparBusca: true })}>
            Procurar &quot;{termo}&quot; no nome do cliente
          </Botao>
        )
      )}
      <Botao variante="secundario" onClick={() => mudarBusca("")}>
        Limpar a busca
      </Botao>
    </div>
  );

  return (
    <div className="lp-tela hist-tela" data-testid="tela-do-historico">
      <TopoDaLista
        titulo="Histórico de pedidos"
        intro={todos ? "Procure qualquer pedido da loja e veja o caminho dele, do atendimento à entrega." : "Os pedidos que você atendeu. Toque num pedido para ver o caminho dele."}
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
        <BuscaDaLista valor={busca} aoMudar={mudarBusca} rotulo="Buscar nos pedidos da lista" exemplo="Buscar, ex.: Ana, Mesa 4 ou 1234" />
        <button type="button" className="lp-chip" data-ativo={parametros.de || parametros.ate ? "true" : undefined} onClick={() => setFiltrando("periodo")} data-testid="chip-periodo">
          <Icone nome="calendario" className="lp-chip__icone" />
          {textoDoPeriodo(lista)}
        </button>
        <ChipDeFiltro
          rotulo="Canal"
          opcoes={CANAIS_DO_HISTORICO.map((c) => ({ valor: c, texto: NOME_DO_CANAL_DO_HISTORICO[c] }))}
          valor={parametros.canal ?? ""}
          aoMudar={(v) => ir({ canal: v || null })}
          todosTexto="Todos os canais"
        />
        {opcoes.atendentes.length > 0 && (
          <ChipDeFiltro
            rotulo="Atendente"
            opcoes={opcoes.atendentes.map((a) => ({ valor: String(a.id), texto: a.nome }))}
            valor={parametros.atendente ?? ""}
            aoMudar={(v) => ir({ atendente: v || null })}
            todosTexto="Todos"
          />
        )}
        {opcoes.cozinha.length > 0 && (
          <ChipDeFiltro
            rotulo="Cozinha"
            opcoes={opcoes.cozinha.map((a) => ({ valor: String(a.id), texto: a.nome }))}
            valor={parametros.cozinha ?? ""}
            aoMudar={(v) => ir({ cozinha: v || null })}
            todosTexto="Todos"
          />
        )}
        <button type="button" className="lp-chip" data-ativo={resumoDaGaveta ? "true" : undefined} onClick={() => setFiltrando("mais")} data-testid="chip-mais-filtros">
          {resumoDaGaveta ? `Mais filtros: ${resumoDaGaveta}` : "Mais filtros"}
        </button>
        {comFiltro && (
          <button type="button" className="lp-chip" onClick={() => ir(SEM_FILTROS)}>
            Tirar os filtros
          </button>
        )}
      </BarraDaLista>
      <AbasDeVisoes
        rotulo="Situação dos pedidos"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => ir({ situacao: v === "todos" ? null : v })}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: contagem(v) }))}
      />
      {erro && !navegando ? (
        // A recusa do domínio (ex.: "Data inválida."): a mensagem de sempre e o caminho para mudar o filtro.
        <div className="lp-estado" id={ID_DA_LISTA} data-testid="historico-recusa">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => setFiltrando("mais")}>
            Mudar os filtros
          </Botao>
        </div>
      ) : (
        <EstadoDaLista
          id={ID_DA_LISTA}
          carregando={navegando || (!lista && !falhou)}
          erro={falhou && !navegando ? "Não deu para ler os pedidos agora. Confira a conexão e tente de novo." : ""}
          aoTentarDeNovo={recarregar}
          textoCarregando="Carregando os pedidos…"
          vazio={vazio}
          acao={ofertaDaBusca}
        >
          {celular ? (
            <CartoesDaLista
              rotulo="Pedidos"
              id={ID_DA_LISTA}
              linhas={linhasDaPagina}
              chave={(p) => p.id}
              propsDaLinha={propsDaLinha}
              cartao={(p) => (
                <CartaoQueAbre titulo={p.rotulo} rotulo={`Ver o pedido ${p.id}: ${p.rotulo}`} aoAbrir={() => abrir(p)} lado={selo(p)}>
                  <span>
                    Pedido {p.id}
                    {p.senha ? `, senha ${p.senha}` : ""}, {NOME_DO_CANAL_DO_HISTORICO[p.canal]}, {itensEnviados(p.itens)}
                  </span>
                  <span>
                    Aberto por {p.abertoPor}, {quando(p.abertoEm, fuso)}
                  </span>
                  <strong className="hist-cartao__valor lp-numero">{textoDosCentavos(p.totalCentavos)}</strong>
                </CartaoQueAbre>
              )}
            />
          ) : (
            <div className="lp-lista">
              <TabelaPadrao
                rotulo="Pedidos"
                id={ID_DA_LISTA}
                colunas={colunas}
                linhas={linhasDaPagina}
                chave={(p) => p.id}
                ordem={prefs.ordem}
                aoOrdenar={(o) => {
                  setPrefs({ ...prefs, ordem: o });
                  if (daRota("pagina")) trocarEndereco(endereco({ pagina: null }), false);
                }}
                aoAbrir={abrir}
                linhaAberta={aberto !== null && /^\d+$/.test(aberto) ? Number(aberto) : null}
                propsDaLinha={propsDaLinha}
              />
              {paginas}
            </div>
          )}
          {celular && paginas}
        </EstadoDaLista>
      )}
      {aberto !== null && (
        <GavetaDoPedido
          id={aberto}
          lido={pedido && pedido.id === aberto && !abrindo ? pedido : null}
          aoFechar={fechar}
          aoTentarDeNovo={() => comecarGaveta(() => router.refresh())}
        />
      )}
      {filtrando && (
        <FiltrosDoHistorico
          valores={parametros}
          foco={filtrando}
          aoFechar={() => setFiltrando(null)}
          aoFiltrar={(campos) => {
            setFiltrando(null);
            ir(campos);
          }}
        />
      )}
    </div>
  );
}

/**
 * As páginas quando a busca passa de 200 pedidos: vêm do servidor, 50 por página, como antes (`?pagina=`). O servidor diz se
 * há mais; o total não é contado.
 */
function PaginasDoServidor({ lista, aoIr }: { lista: ListaLida; aoIr: (pagina: number) => void }) {
  const de = lista.pagina * POR_PAGINA + 1;
  const ate = lista.pagina * POR_PAGINA + lista.pedidos.length;
  return (
    <nav className="lp-paginacao" aria-label="Páginas da lista">
      <span>{lista.pedidos.length === 0 ? "Nenhum pedido nesta página" : `Pedidos ${de} a ${ate}${lista.temMais ? " (há mais)" : ""}`}</span>
      {(lista.pagina > 0 || lista.temMais) && (
        <span className="lp-paginacao__botoes">
          <span>Página {lista.pagina + 1}</span>
          <button type="button" className="lp-paginacao__botao" aria-label="Página anterior" disabled={lista.pagina === 0} onClick={() => aoIr(lista.pagina - 1)}>
            ‹
          </button>
          <button type="button" className="lp-paginacao__botao" aria-label="Próxima página" disabled={!lista.temMais} onClick={() => aoIr(lista.pagina + 1)}>
            ›
          </button>
        </span>
      )}
    </nav>
  );
}
