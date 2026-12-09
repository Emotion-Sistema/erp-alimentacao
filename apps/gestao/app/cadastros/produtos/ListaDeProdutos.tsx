"use client";

/**
 * Tela "Produtos" na LISTA PADRÃO (decisão 0042, parte 4; imagens aprovadas `produtos-computador-v2` e
 * `produtos-celular-*` em cerebro/frentes/layout-gestao/). É o exemplo das peças de `../../lista-padrao`.
 *
 * - Visões: Todos, À venda, Fora de venda, Sem ficha técnica e Margem baixa (esta só para quem vê custo). A
 *   regra de cada uma está em `@erp/dominio/lista-de-produtos` (a mesma que o teste do domínio confere).
 * - Filtros: Categoria, Setor (tipo de produção) e Canal (loja ou delivery: a situação de venda de qual canal).
 * - Colunas: produto (foto ou inicial), categoria, setor (começa escondida), preço, custo e margem (só com
 *   `custos.ver`: o servidor nem manda para os outros), situação e o interruptor "Vende".
 * - "Vende" é o mesmo "Desativar/Reativar" de antes (`POST /api/cadastros/produtos { id, ativo }`). Ligado não
 *   passa por cima do estoque (RC-09): a situação continua dizendo "Sem estoque" e o motivo.
 * - Seleção em massa (computador, quem gerencia): Tirar de venda, Pôr à venda e Mudar categoria, e "Desfazer"
 *   da última ação (`/api/cadastros/produtos/em-massa`). "Ajustar preço" ficou de fora (ver decisão 0042).
 * - A linha abre a gaveta (`JanelaDoProduto`, abas Dados, Preço por canal, Ficha técnica e Foto).
 * - No celular: cartões, abas que rolam, busca no topo e o "+" flutuante.
 * - Colunas, visão e ordem escolhidas ficam neste aparelho, por pessoa (`usarPreferenciaDaLista`).
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  contarVisoes,
  LIMITE_EM_MASSA,
  margemPb,
  motivoForaDeVenda,
  NOME_DA_VISAO,
  naVisao,
  seloDaMargem,
  textoDaSituacaoNaLista,
  visoesDisponiveis,
  type AcaoEmMassa,
  type CanalDaLista,
  type LinhaDaListaDeProdutos,
  type ListaDeProdutosDaGestao,
  type ResultadoDoDesfazer,
  type ResultadoEmMassa,
  type VisaoDeProdutos,
  VISOES_DE_PRODUTOS,
} from "@erp/dominio/lista-de-produtos";
import { quemPode } from "@erp/dominio/configuracoes";
import { textoDosCentavos, type GrupoDeAdicionais, type Produto } from "@erp/dominio/produtos";
import { NOME_DA_AREA_DE_PRODUCAO, type TipoDeProducao } from "@erp/dominio/tipos-producao";
import { chamar } from "../../chamar";
import {
  AbasDeVisoes,
  BarraDaLista,
  BarraDeSelecao,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  Interruptor,
  MenuDeEscolha,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  type ColunaDaLista,
  type Ordem,
} from "../../lista-padrao";
import { AvisoComDesfazer, type AvisoRapido } from "../embalagens/AvisoComDesfazer";
import type { Categoria } from "../horarios/contas";
import { enderecoDaFoto } from "./FotoDoProduto";
import { JanelaDoProduto } from "./JanelaDoProduto";
import { TP } from "./textos";

let numeroDoAviso = 0;
const POR_PAGINA = 50;
const ID_DA_LISTA = "lista-de-produtos";

type Dados = { lista: ListaDeProdutosDaGestao; categorias: Categoria[]; tipos: TipoDeProducao[]; grupos: GrupoDeAdicionais[] };
type Linha = LinhaDaListaDeProdutos;

/** O que fica guardado neste aparelho, por pessoa. */
type Preferencias = { visao: VisaoDeProdutos; escondidas: string[]; ordem: Ordem };
const PADRAO: Preferencias = { visao: "todos", escondidas: ["setor"], ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const visao = VISOES_DE_PRODUTOS.includes(x.visao as VisaoDeProdutos) ? (x.visao as VisaoDeProdutos) : "todos";
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : PADRAO.escondidas;
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { visao, escondidas, ordem };
}

// Busca sem acento e sem maiúscula ("pao" acha "Pão").
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const setorDe = (p: Produto) => (p.combo ? "combo" : p.tipoProducaoId === null ? "sem" : `t:${p.tipoProducaoId}`);

/** Linha discreta embaixo do preço: delivery diferente, tamanhos e grupos (o mesmo texto do cartão de antes). */
function extrasDoPreco(l: Linha): string {
  const p = l.produto;
  return [
    l.preco.delivery !== l.preco.loja && TP.cartao.delivery(l.preco.aPartirNoDelivery ? TP.cartao.aPartirDe(textoDosCentavos(l.preco.delivery)) : textoDosCentavos(l.preco.delivery)),
    p.tamanhos.length > 0 && TP.cartao.tamanhos(p.tamanhos.length),
    p.gruposAdicionais.length > 0 && TP.cartao.grupos(p.gruposAdicionais.length),
  ]
    .filter(Boolean)
    .join(". ");
}

function Miniatura({ p }: { p: Produto }) {
  // Decorativa (alt vazio): o nome está logo ao lado. Sem foto, a inicial no lugar.
  return p.fotoId !== null ? (
    <img src={enderecoDaFoto(p.fotoId)} alt="" className="prod-miniatura" width={40} height={40} loading="lazy" decoding="async" data-testid="miniatura-do-produto" />
  ) : (
    <span className="prod-miniatura prod-miniatura--vazia" aria-hidden="true">
      {p.nome.trim().charAt(0).toUpperCase()}
    </span>
  );
}

export function ListaDeProdutos({ podeGerenciar, podeFiscal = false, usuarioId }: { podeGerenciar: boolean; podeFiscal?: boolean; usuarioId: number }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [janela, setJanela] = useState<{ produto?: Produto } | null>(null);
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState("");
  const [setor, setSetor] = useState("");
  const [canal, setCanal] = useState<"" | CanalDaLista>("");
  const [pagina, setPagina] = useState(1);
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [emMassa, setEmMassa] = useState<{ lote: string | null; mensagem: string; ocupado: boolean } | null>(null);
  const [mudandoVende, setMudandoVende] = useState<number | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`produtos.${usuarioId}`, PADRAO, validarPreferencias);
  const celular = usarCelular();
  const avisar = useCallback((texto: string, extra: Partial<AvisoRapido> = {}) => setAviso({ id: ++numeroDoAviso, texto, ...extra }), []);

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const [l, c, t, g] = await Promise.all([
      chamar<ListaDeProdutosDaGestao>("/api/cadastros/produtos/lista"),
      chamar<Categoria[]>("/api/cadastros/categorias"),
      chamar<TipoDeProducao[]>("/api/cadastros/tipos-producao"),
      chamar<GrupoDeAdicionais[]>("/api/cadastros/adicionais"),
    ]);
    if (!vivo()) return;
    if (l.ok && l.dados && c.ok && c.dados && t.ok && t.dados && g.ok && g.dados) {
      setDados({ lista: l.dados, categorias: c.dados, tipos: t.dados, grupos: g.dados });
      setErro("");
    } else setErro([l, c, t, g].find((r) => !r.ok || !r.dados)!.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  const lista = dados?.lista;
  const linhas = useMemo(() => lista?.linhas ?? [], [lista]);
  const produtos = useMemo(() => linhas.map((l) => l.produto), [linhas]);
  const categorias = dados?.categorias ?? [];
  const tipos = dados?.tipos ?? [];
  const podeVerCusto = !!lista?.podeVerCusto;
  const limite = lista?.limiteCustoPb;
  const temCategoriaAtiva = categorias.some((c) => c.ativo);
  const visoes = visoesDisponiveis(podeVerCusto);
  const visao = visoes.includes(prefs.visao) ? prefs.visao : "todos";
  const canalDaConta = canal || "todos";
  const tipoPorId = new Map(tipos.map((t) => [t.id, t]));

  // Filtros e busca (as contagens das abas já levam em conta), depois a visão, a ordem e a página.
  const termo = semAcento(busca.trim());
  const filtradas = linhas.filter(
    (l) =>
      (!categoria || String(l.produto.categoriaId) === categoria) &&
      (!setor || setorDe(l.produto) === setor) &&
      (!termo || semAcento(l.produto.nome).includes(termo)),
  );
  const contagens = contarVisoes(filtradas, canalDaConta, limite, podeVerCusto);
  const naAba = filtradas.filter((l) => naVisao(l, visao, canalDaConta, limite));

  // Mudou filtro, busca ou visão: volta à página 1 e limpa a seleção (a ação nunca pega quem não está à vista).
  const chaveDoFiltro = `${visao}|${categoria}|${setor}|${canal}|${termo}`;
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
    setSelecionados(new Set());
  }

  // ---------------------------------------------------------------- "Vende" (o mesmo ativo de antes)
  async function mudarAtivo(p: Produto, ativo: boolean, desfazendo = false) {
    setErroAcao("");
    setMudandoVende(p.id);
    const r = await chamar<Produto>("/api/cadastros/produtos", "POST", { id: p.id, ativo });
    setMudandoVende(null);
    if (!r.ok) return setErroAcao(r.mensagem);
    await recarregar();
    if (desfazendo) return avisar(TP.avisos.desfeito(p.nome));
    if (ativo) return avisar(TP.avisos.reativado(p.nome));
    avisar(TP.avisos.desativado(p.nome), { desfazer: () => void mudarAtivo(p, true, true) });
  }

  // ---------------------------------------------------------------- ação em massa
  async function fazerEmMassa(acao: AcaoEmMassa, categoriaId?: number) {
    setErroAcao("");
    const ids = [...selecionados];
    if (ids.length > LIMITE_EM_MASSA) return setErroAcao(TP.lista.limite(LIMITE_EM_MASSA));
    setEmMassa({ lote: null, mensagem: "", ocupado: true });
    const r = await chamar<ResultadoEmMassa>("/api/cadastros/produtos/em-massa", "POST", { acao, ids, ...(categoriaId ? { categoriaId } : {}) });
    if (!r.ok || !r.dados) {
      setEmMassa(null);
      return setErroAcao(r.mensagem);
    }
    await recarregar();
    setEmMassa({ lote: r.dados.lote, mensagem: r.dados.alterados.length ? TP.lista.feito[acao](r.dados.alterados.length) : TP.lista.nadaMudou, ocupado: false });
  }
  async function desfazerEmMassa() {
    if (!emMassa?.lote) return;
    setErroAcao("");
    setEmMassa({ ...emMassa, ocupado: true });
    const r = await chamar<ResultadoDoDesfazer>("/api/cadastros/produtos/em-massa/desfazer", "POST", { lote: emMassa.lote });
    if (!r.ok || !r.dados) {
      setEmMassa({ ...emMassa, ocupado: false });
      return setErroAcao(r.mensagem);
    }
    await recarregar();
    setEmMassa({ lote: null, mensagem: TP.lista.desfeito(r.dados.desfeitos.length), ocupado: false });
  }

  // ---------------------------------------------------------------- colunas
  const abrir = podeGerenciar ? (l: Linha) => setJanela({ produto: l.produto }) : undefined;
  const situacaoDe = (l: Linha) => {
    if (!l.venda) return null;
    if (canal) return [textoDaSituacaoNaLista(l.venda[canal].situacao)];
    const a = textoDaSituacaoNaLista(l.venda.loja.situacao);
    const b = textoDaSituacaoNaLista(l.venda.delivery.situacao);
    return a.texto === b.texto ? [a] : [{ ...a, texto: `${TP.lista.loja}: ${a.texto}` }, { ...b, texto: `${TP.lista.delivery}: ${b.texto}` }];
  };
  const textoDoSetor = (p: Produto) => {
    if (p.combo) return TP.cartao.combo;
    if (p.tipoProducaoId === null) return TP.cartao.semProducao;
    const t = tipoPorId.get(p.tipoProducaoId);
    const nome = t ? TP.cartao.tipo(t.nome, NOME_DA_AREA_DE_PRODUCAO[t.area]) : TP.cartao.comProducao;
    return p.tempoPreparoMin !== null ? `${nome}, ${TP.cartao.tempo(p.tempoPreparoMin)}` : nome;
  };
  const nomeDoProduto = (l: Linha) => {
    const p = l.produto;
    const partes = p.combo?.partes.filter((x) => x.opcoes.length > 0) ?? [];
    return (
      <span className="prod-celula">
        <Miniatura p={p} />
        <span className="prod-celula__texto">
          {abrir ? (
            <button type="button" className="prod-celula__nome" aria-label={TP.lista.abrir(p.nome)} onClick={() => abrir(l)}>
              {p.nome}
            </button>
          ) : (
            <strong className="prod-celula__nome">{p.nome}</strong>
          )}
          {p.combo && partes.length > 0 && (
            <span className="prod-extras" data-testid="partes-do-produto">
              {TP.cartao.partes(partes.map((x) => x.nome))}
            </span>
          )}
        </span>
      </span>
    );
  };
  const preco = (l: Linha) => {
    const extras = extrasDoPreco(l);
    return (
      <span className="prod-preco-celula">
        <span className="prod-preco" data-testid="preco-do-produto">
          {l.preco.aPartirNaLoja ? TP.cartao.aPartirDe(textoDosCentavos(l.preco.loja)) : textoDosCentavos(l.preco.loja)}
        </span>
        {extras && (
          <span className="prod-extras" data-testid="extras-do-produto">
            {extras}
          </span>
        )}
      </span>
    );
  };
  const selo = (l: Linha) => {
    const s = l.custo ? seloDaMargem(l.custo, limite) : null;
    return s ? (
      <SeloDeSituacao situacao={s.situacao} data-testid="margem-do-produto">
        {s.texto}
      </SeloDeSituacao>
    ) : (
      <span className="prod-sem" title={TP.lista.semCustoTitulo}>
        —
      </span>
    );
  };
  const vende = (l: Linha) => (
    <Interruptor
      ligado={l.produto.ativo}
      rotulo={TP.lista.vende(l.produto.nome)}
      ocupado={mudandoVende === l.produto.id}
      aoMudar={podeGerenciar ? (v) => void mudarAtivo(l.produto, v) : undefined}
      testid="vende-do-produto"
    />
  );

  const todasAsColunas: ColunaDaLista<Linha>[] = [
    { id: "produto", titulo: TP.lista.colProduto, fixa: true, celula: nomeDoProduto, ordenar: (l) => l.produto.nome },
    { id: "categoria", titulo: TP.lista.colCategoria, celula: (l) => <span className="prod-suave">{l.categoria.nome}</span>, ordenar: (l) => l.categoria.nome },
    {
      id: "setor",
      titulo: TP.lista.colSetor,
      escondidaPorPadrao: true,
      celula: (l) => (
        <span className="prod-suave" data-testid="producao-do-produto">
          {textoDoSetor(l.produto)}
        </span>
      ),
      ordenar: (l) => textoDoSetor(l.produto),
    },
    { id: "preco", titulo: TP.lista.colPreco, alinhar: "fim", celula: preco, ordenar: (l) => l.preco.loja },
    ...(podeVerCusto
      ? ([
          {
            id: "custo",
            titulo: TP.lista.colCusto,
            alinhar: "fim",
            celula: (l) =>
              l.custo?.custoCentavos != null ? (
                <span className="prod-suave prod-numero" data-testid="custo-do-produto">
                  {textoDosCentavos(l.custo.custoCentavos)}
                  {l.custo.custoParcial && <span className="prod-asterisco" title={TP.lista.custoParcial} aria-label={TP.lista.custoParcial}>*</span>}
                </span>
              ) : (
                <span className="prod-sem" title={TP.lista.semCustoTitulo}>
                  —
                </span>
              ),
            ordenar: (l) => l.custo?.custoCentavos ?? null,
          },
          { id: "margem", titulo: TP.lista.colMargem, celula: selo, ordenar: (l) => margemPb(l.custo?.custoPb ?? null) },
        ] satisfies ColunaDaLista<Linha>[])
      : []),
    {
      id: "situacao",
      titulo: TP.lista.colSituacao,
      celula: (l) => {
        const s = situacaoDe(l);
        if (!s) return <span className="prod-sem">—</span>;
        const m = motivoForaDeVenda(l);
        return (
          <span className="prod-situacao" data-testid="situacao-do-produto" title={m ?? undefined}>
            {s.map((x) => (
              <SeloDeSituacao key={x.texto} situacao={x.situacao}>
                {x.texto}
              </SeloDeSituacao>
            ))}
          </span>
        );
      },
      ordenar: (l) => (situacaoDe(l) ?? []).map((x) => x.texto).join(" "),
    },
    { id: "vende", titulo: TP.lista.colVende, fixa: true, alinhar: "centro", largura: "5.5rem", celula: vende, ordenar: (l) => (l.produto.ativo ? 0 : 1) },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenadas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const paginas = Math.max(1, Math.ceil(ordenadas.length / POR_PAGINA));
  const paginaValida = Math.min(pagina, paginas);
  const daPagina = celular ? ordenadas : ordenadas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (l: Linha) => ({ "data-testid": `produto-${l.produto.nome}`, className: l.produto.ativo ? undefined : "prod-linha--desligada" });

  const opcoesDeCategoria = categorias.filter((c) => c.ativo || linhas.some((l) => l.produto.categoriaId === c.id)).map((c) => ({ valor: String(c.id), texto: c.nome }));
  const opcoesDeSetor = [
    ...tipos.filter((t) => t.ativo || linhas.some((l) => l.produto.tipoProducaoId === t.id)).map((t) => ({ valor: `t:${t.id}`, texto: TP.cartao.tipo(t.nome, NOME_DA_AREA_DE_PRODUCAO[t.area]) })),
    { valor: "sem", texto: TP.lista.semProducao },
    { valor: "combo", texto: TP.lista.combo },
  ];
  const filtrando = !!(categoria || setor || canal || termo);
  const limparFiltros = () => {
    setCategoria("");
    setSetor("");
    setCanal("");
    setBusca("");
  };
  const novo = podeGerenciar && temCategoriaAtiva;
  const abrirNovo = () => setJanela({});

  const vazio = !dados
    ? null
    : linhas.length === 0
      ? podeGerenciar
        ? TP.pagina.nenhum
        : TP.pagina.nenhumSoLer(quemPode("cadastros.gerenciar"))
      : ordenadas.length === 0
        ? termo
          ? TP.pagina.nadaNaBusca(busca.trim())
          : filtrando
            ? TP.lista.nadaNosFiltros
            : TP.lista.nadaNaVisao
        : null;

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo={TP.pagina.titulo}
        intro={TP.pagina.intro}
        acoes={
          novo && (
            <>
              <Link className="erp-botao erp-botao--secundario" href="/cadastros/importar?tipo=produtos">
                <Icone nome="documento" />
                {TP.pagina.importar}
              </Link>
              {/* Um laranja só: com a gaveta aberta, o forte é o "Salvar" dela. */}
              <Botao variante={janela ? "secundario" : "primario"} onClick={abrirNovo}>
                <Icone nome="mais" />
                {TP.pagina.novo}
              </Botao>
            </>
          )
        }
      />
      {dados && !temCategoriaAtiva && (
        <Aviso tipo="atencao" data-testid="sem-categoria">
          {TP.pagina.semCategoria} <Link href="/cadastros/categorias">{TP.pagina.irParaCategorias}</Link>
        </Aviso>
      )}
      {dados && linhas.length > 0 && (
        <>
          <BarraDaLista
            direita={!celular && <BotaoColunas colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))} aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })} />}
          >
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={TP.pagina.buscar} exemplo={TP.pagina.buscarExemplo} />
            <ChipDeFiltro rotulo={TP.lista.categoria} todosTexto={TP.lista.todasCategorias} opcoes={opcoesDeCategoria} valor={categoria} aoMudar={setCategoria} />
            <ChipDeFiltro rotulo={TP.lista.setor} todosTexto={TP.lista.todosSetores} opcoes={opcoesDeSetor} valor={setor} aoMudar={setSetor} />
            <ChipDeFiltro
              rotulo={TP.lista.canal}
              todosTexto={TP.lista.todosCanais}
              opcoes={[
                { valor: "loja", texto: TP.lista.loja },
                { valor: "delivery", texto: TP.lista.delivery },
              ]}
              valor={canal}
              aoMudar={(v) => setCanal(v as "" | CanalDaLista)}
            />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo={TP.lista.visoes}
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeProdutos })}
            visoes={visoes.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: contagens[v] }))}
          />
        </>
      )}
      <div aria-live="polite">{erroAcao && <Aviso tipo="perigo">{erroAcao}</Aviso>}</div>
      {!celular && podeGerenciar && (selecionados.size > 0 || emMassa) && (
        <BarraDeSelecao
          quantidade={selecionados.size}
          aoLimpar={() => {
            setSelecionados(new Set());
            if (selecionados.size === 0) setEmMassa(null);
          }}
          mensagem={selecionados.size > LIMITE_EM_MASSA ? TP.lista.limite(LIMITE_EM_MASSA) : emMassa?.mensagem}
          desfazer={emMassa?.lote ? { aoDesfazer: () => void desfazerEmMassa(), ocupado: emMassa.ocupado } : null}
          acoes={
            <>
              <button type="button" className="lp-chip" disabled={emMassa?.ocupado || selecionados.size > LIMITE_EM_MASSA} onClick={() => void fazerEmMassa("tirar_de_venda")}>
                {TP.lista.tirarDeVenda}
              </button>
              <button type="button" className="lp-chip" disabled={emMassa?.ocupado || selecionados.size > LIMITE_EM_MASSA} onClick={() => void fazerEmMassa("por_a_venda")}>
                {TP.lista.porAVenda}
              </button>
              <MenuDeEscolha
                rotulo={TP.lista.mudarCategoria}
                desabilitado={emMassa?.ocupado || selecionados.size > LIMITE_EM_MASSA}
                opcoes={categorias.filter((c) => c.ativo).map((c) => ({ valor: String(c.id), texto: c.nome }))}
                aoEscolher={(v) => void fazerEmMassa("mudar_categoria", Number(v))}
              />
            </>
          }
        />
      )}
      <EstadoDaLista
        carregando={!dados}
        erro={erro}
        textoCarregando={TP.pagina.carregando}
        aoTentarDeNovo={() => void recarregar()}
        vazio={vazio}
        acao={
          // Sem produto nenhum, o próximo passo é o "Novo produto" do topo (ou o "+" no celular; um laranja só) ou trazer
          // o cardápio de uma planilha (o mesmo link do topo, que no celular fica escondido).
          linhas.length > 0
            ? filtrando && (
                <Botao variante="secundario" onClick={limparFiltros}>
                  {TP.lista.limparFiltros}
                </Botao>
              )
            : novo && (
                <Link className="erp-botao erp-botao--secundario" href="/cadastros/importar?tipo=produtos">
                  {TP.pagina.importar}
                </Link>
              )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo={TP.lista.rotuloCartoes}
            id={ID_DA_LISTA}
            linhas={daPagina}
            chave={(l) => l.produto.id}
            propsDaLinha={propsDaLinha}
            cartao={(l) => {
              const s = l.custo ? seloDaMargem(l.custo, limite) : null;
              const m = motivoForaDeVenda(l);
              const corpo = (
                <>
                  <Miniatura p={l.produto} />
                  <span className="prod-cartao__texto">
                    <strong className="prod-cartao__nome">{l.produto.nome}</strong>
                    {preco(l)}
                    {s && <SeloDeSituacao situacao={s.situacao}>{s.texto}</SeloDeSituacao>}
                    {m && <span className="prod-cartao__motivo">{m}</span>}
                  </span>
                </>
              );
              return (
                <div className="prod-cartao">
                  {abrir ? (
                    <button type="button" className="prod-cartao__abrir" aria-label={TP.lista.abrir(l.produto.nome)} onClick={() => abrir(l)}>
                      {corpo}
                    </button>
                  ) : (
                    <div className="prod-cartao__abrir">{corpo}</div>
                  )}
                  <span className="prod-cartao__vende">
                    <span aria-hidden="true">{TP.lista.colVende}</span>
                    {vende(l)}
                  </span>
                </div>
              );
            }}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo={TP.lista.rotuloTabela}
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(l) => l.produto.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={janela?.produto?.id ?? null}
              propsDaLinha={propsDaLinha}
              selecao={
                podeGerenciar
                  ? {
                      selecionados,
                      rotuloDaLinha: (l) => TP.lista.selecionar(l.produto.nome),
                      aoMudar: (chaves, marcar) => {
                        const novo = new Set(selecionados);
                        for (const k of chaves) {
                          if (marcar) novo.add(Number(k));
                          else novo.delete(Number(k));
                        }
                        setSelecionados(novo);
                        if (marcar && emMassa && !emMassa.ocupado) setEmMassa(null);
                      },
                    }
                  : undefined
              }
            />
            <Paginacao pagina={paginaValida} total={ordenadas.length} porPagina={POR_PAGINA} nome={TP.lista.nome} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
      {celular && novo && !janela && <BotaoFlutuante rotulo={TP.pagina.novo} aoClicar={abrirNovo} />}
      {janela && dados && (
        <JanelaDoProduto
          produto={janela.produto}
          linha={janela.produto ? linhas.find((l) => l.produto.id === janela.produto!.id) : undefined}
          limiteCustoPb={limite}
          produtos={produtos}
          categorias={categorias}
          tipos={tipos}
          grupos={dados.grupos}
          podeGerenciar={podeGerenciar}
          podeFiscal={podeFiscal}
          aoFechar={() => setJanela(null)}
          aoMudouSemFechar={() => void recarregar()}
          aoSalvo={(p, criado) => {
            setJanela(null);
            // O produto salvo aparece mesmo se o filtro ou a busca o esconderiam.
            if (categoria && categoria !== String(p.categoriaId)) setCategoria("");
            setBusca("");
            void recarregar();
            avisar(criado ? TP.avisos.criado(p.nome) : TP.avisos.salvo(p.nome));
          }}
        />
      )}
      <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
    </div>
  );
}
