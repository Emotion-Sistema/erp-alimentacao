"use client";

/**
 * Tela de Ingredientes na LISTA PADRÃO (decisão 0042, parte 11a; o exemplo é Produtos).
 * - Visões: Todos, Ativos, Sem embalagem (ativos sem embalagem de compra) e Desativados, com a contagem já com a busca
 *   e os filtros. Busca sem acento (nome e código da etiqueta); chips Área e Fornecedor.
 * - Colunas: ingrediente (com o código da etiqueta), unidade do estoque, área, fornecedor, embalagens de compra (com a
 *   conta "1 saco 25 kg = 25 kg"), validade mínima e alergênicos (começam escondidas), situação e "Duplicar". Colunas,
 *   visão e ordem ficam neste aparelho, por pessoa.
 * - Quem tem cadastros.gerenciar vê "Adicionar ingrediente" (atalho: tecla A), que abre a GAVETA com as abas Rápido
 *   (catálogo pronto e lista colada, vários de uma vez) e Comum (um por vez). A linha abre a gaveta de editar, com as
 *   abas Dados, Embalagens e Alergênicos (S1). Duplicar e "Adicionar embalagem" abrem a mesma gaveta.
 * - Ao gravar, a lista atualiza e os ingredientes novos ou salvos ficam em destaque.
 * - "?ingrediente=ID" (link "Conferir" das fichas) abre direto a gaveta daquele ingrediente, na aba Alergênicos.
 * - No celular: cartões e o "+" flutuante; a gaveta vira a folha de baixo.
 * A tela só esconde botões: o servidor confere a permissão em cada chamada. Rotas e regras de antes, sem mudança.
 */
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type MutableRefObject } from "react";
import { Aviso, Botao, Cartao, ChipDeEmbalagem, GrupoDeChips, Icone, SeloDeSituacao } from "@erp/interface";
import { chaveDeBusca, type ItemDoCatalogo } from "@erp/dominio/catalogo";
import { AjudaRecolhida, Campo, Marcador, Selecao } from "../Campo";
import { chamar } from "../chamar";
import { baseDaUnidade } from "@erp/dominio/unidades";
import {
  AbasDaGaveta,
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  Paginacao,
  PainelDaAba,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";
import { equivalenciaNaUnidade, unidadePorExtenso, type UnidadeBase, type UnidadePadrao } from "./auxiliares";
import { CadastroRapido } from "./CadastroRapido";
import { CampoNomeComSugestao } from "./CampoNomeComSugestao";
import { OPCOES_DA_UNIDADE, EXEMPLO_DA_UNIDADE, EXPLICACAO_DA_UNIDADE, opcoesDaFamilia, embalagensDe, faltaNasEmbalagens, itemParaServidor, type LinhaDeEmbalagem } from "./Embalagens";
import { ajustarLinhasParaBase } from "./embalagens/contas";
import { EmbalagensDoIngrediente } from "./embalagens/EmbalagensDoIngrediente";
import { ProvedorDoCatalogo, usarCatalogo } from "./embalagens/usarCatalogo";
import { JanelaModal, usarPedirFechar } from "./JanelaModal";
import { AlergenicosDoIngrediente } from "./AlergenicosDoIngrediente";
import { CamposDaEtiqueta, gravarEtiqueta, mudancasDaEtiqueta, type EtiquetaDoCadastro } from "./CodigoDaEtiqueta";
import { TEXTOS_DA_ETIQUETA } from "./textos-da-etiqueta";

type Opcao = { valor: string; texto: string };
type Conversao = { id: number; nome: string; quantidadeBase: string; ativo: boolean; modeloId?: number | null };
type Ingrediente = {
  id: number;
  nome: string;
  unidadeBase: string;
  unidadeExibicao: string;
  area: string;
  fornecedorId: number | null;
  fornecedor: string | null;
  ativo: boolean;
  /** Validade mínima na entrada, em dias (D4a). Nulo = sem alerta. */
  validadeMinimaDias: number | null;
  /** Código da etiqueta do lote (BAC; ideia nº 16) e se o produto usa etiqueta. */
  codigoEtiqueta: string | null;
  usaEtiqueta: boolean;
  conversoes: Conversao[];
  alergenicos: { codigo: string; tipo: "contem" | "tracos" }[];
  alergenicosConferidosEm: string | null;
  alergenicosConferidosPor: string | null;
  alergenicosNovosNaLista: string[];
};
type Lista = { ingredientes: Ingrediente[]; unidades: UnidadePadrao[] };
type Fornecedor = { id: number; nome: string; ativo: boolean };
type Mensagem = { tipo: "sucesso" | "perigo"; texto: string } | null;

/** Valores com que o formulário de novo ingrediente abre (ao duplicar). */
type Modelo = { nome: string; unidadeExibicao: string; area: string; fornecedorId: number | null; embalagens: (readonly [string, string])[] };

type Aba = "rapido" | "comum";
type AbaDeEditar = "dados" | "embalagens" | "alergenicos";
/** O que a gaveta mostra: adicionar (abas Rápido e Comum) ou editar um ingrediente que já existe. */
type Janela = { modo: "novo"; aba: Aba; modelo?: Modelo } | { modo: "editar"; id: number; aba: AbaDeEditar };

type Props = { areas: Opcao[]; podeGerenciar: boolean; usuarioId: number };

const BASE_DA_GRANDEZA: Record<string, string> = { massa: "g", volume: "ml", contagem: "un" };
/** Última aba usada na gaveta de adicionar (só uma comodidade deste aparelho). */
const CHAVE_DA_ABA = "erp.ingredientes.aba";
const ABAS: { id: Aba; nome: string; texto: string }[] = [
  { id: "rapido", nome: "Rápido", texto: "Vários de uma vez, do catálogo pronto ou de uma lista colada." },
  { id: "comum", nome: "Comum", texto: "Um ingrediente por vez, digitando cada campo." },
];
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const POR_PAGINA = 50;
const ID_DA_LISTA = "lista-ingredientes";
const VISOES = ["todos", "ativos", "sem-embalagem", "desativados"] as const;
type VisaoDeIngredientes = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDeIngredientes, string> = { todos: "Todos", ativos: "Ativos", "sem-embalagem": "Sem embalagem", desativados: "Desativados" };
const PADRAO: PreferenciasDaLista<VisaoDeIngredientes> = { visao: "todos", escondidas: ["validade", "alergenicos"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const ativasDe = (i: Ingrediente) => i.conversoes.filter((c) => c.ativo);
function naVisao(i: Ingrediente, v: VisaoDeIngredientes): boolean {
  if (v === "ativos") return i.ativo;
  if (v === "desativados") return !i.ativo;
  if (v === "sem-embalagem") return i.ativo && ativasDe(i).length === 0;
  return true;
}

function lerAbaGuardada(): Aba {
  try {
    return window.localStorage.getItem(CHAVE_DA_ABA) === "comum" ? "comum" : "rapido";
  } catch {
    return "rapido";
  }
}
function guardarAba(aba: Aba) {
  try {
    window.localStorage.setItem(CHAVE_DA_ABA, aba);
  } catch {
    /* sem armazenamento: só não lembra */
  }
}

/** Tecla de atalho só vale fora de campo de texto, sem modificador e sem janela aberta. */
function atalhoLivre(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (document.querySelector("dialog[open]")) return false;
  const alvo = e.target as HTMLElement | null;
  if (!alvo) return true;
  return !(alvo.isContentEditable || alvo instanceof HTMLInputElement || alvo instanceof HTMLTextAreaElement || alvo instanceof HTMLSelectElement);
}

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** As embalagens ativas na lista: "caixa = 30 un", uma por linha. */
function EmbalagensNaLista({ i }: { i: Ingrediente }) {
  const ativas = ativasDe(i);
  if (ativas.length === 0) return null;
  return (
    <ul className="cad-lista-curta" aria-label={`Embalagens de ${i.nome}`}>
      {ativas.map((c) => (
        <li key={c.id}>
          {c.nome} = {equivalenciaNaUnidade(c.quantidadeBase, i.unidadeBase, i.unidadeExibicao) ?? c.quantidadeBase}
        </li>
      ))}
    </ul>
  );
}

export function Ingredientes({ areas, podeGerenciar, usuarioId }: Props) {
  const [dados, setDados] = useState<Lista | null>(null);
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [erroDaLista, setErroDaLista] = useState("");
  const [busca, setBusca] = useState("");
  const [areaFiltro, setAreaFiltro] = useState("");
  const [fornecedorFiltro, setFornecedorFiltro] = useState("");
  const [pagina, setPagina] = useState(1);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`ingredientes.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const [mensagem, setMensagem] = useState<Mensagem>(null);
  const [janela, setJanela] = useState<Janela | null>(null);
  /** Abas da gaveta de adicionar já abertas desta vez: continuam montadas (escondidas) para não perder o que foi digitado. */
  const [visitadas, setVisitadas] = useState<ReadonlySet<Aba>>(new Set());
  /** Há algo digitado na gaveta e ainda não gravado (fechar pergunta antes). */
  const [sujo, setSujo] = useState(false);
  /** O bloco de alergênicos mudou e ainda não foi conferido (fechar pergunta antes). */
  const [sujoAlergenicos, setSujoAlergenicos] = useState(false);
  /** O formulário está gravando (os botões do rodapé esperam). */
  const [enviando, setEnviando] = useState(false);
  /** "Salvar e cadastrar o próximo" do rodapé chama o envio do formulário. */
  const enviarDoFormulario = useRef<((proximo: boolean) => void) | null>(null);
  /** "?ingrediente=ID" já foi atendido (abre a gaveta uma vez só). */
  const pedidoDoEndereco = useRef(false);
  /** Aviso dentro da gaveta (ex.: "salvar e cadastrar o próximo"). */
  const [avisoDaJanela, setAvisoDaJanela] = useState<Mensagem>(null);
  /** Ingredientes em destaque na lista (os novos ou o que acabou de ser salvo). */
  const [realce, setRealce] = useState<ReadonlySet<number>>(new Set());
  const conhecidos = useRef<Set<number> | null>(null);
  const novosNaJanela = useRef(0);
  const prefixo = useId().replace(/:/g, "");
  /** Catálogo de embalagens, compartilhado por todos os blocos desta tela (formulário e cadastro rápido). */
  const catalogo = usarCatalogo();
  const recarregarCatalogo = catalogo.recarregar;
  const nomeDaArea = useCallback((a: string) => areas.find((x) => x.valor === a)?.texto ?? a, [areas]);

  const carregar = useCallback(async () => {
    const [i, f] = await Promise.all([chamar<Lista>("/api/cadastros/ingredientes"), chamar<Fornecedor[]>("/api/cadastros/fornecedores")]);
    if (i.ok && i.dados) {
      // Quem apareceu agora (cadastrado na gaveta) fica em destaque na lista.
      const ids = i.dados.ingredientes.map((x) => x.id);
      const antes = conhecidos.current;
      const novos = antes ? ids.filter((id) => !antes.has(id)) : [];
      conhecidos.current = new Set(ids);
      setDados(i.dados);
      setErroDaLista("");
      if (novos.length) {
        setRealce(new Set(novos));
        novosNaJanela.current += novos.length;
      }
    } else setErroDaLista(i.mensagem);
    if (f.ok && f.dados) setFornecedores(f.dados);
  }, []);
  /** Depois de mexer nas embalagens de um ingrediente: a lista e o "em uso" do catálogo mudam. */
  const carregarTudo = useCallback(async () => {
    await Promise.all([carregar(), recarregarCatalogo()]);
  }, [carregar, recarregarCatalogo]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const abrir = useCallback((nova: Janela) => {
    setMensagem(null);
    setAvisoDaJanela(null);
    setSujo(false);
    setSujoAlergenicos(false);
    setEnviando(false);
    setRealce(new Set());
    novosNaJanela.current = 0;
    setVisitadas(new Set(nova.modo === "novo" ? [nova.aba] : []));
    setJanela(nova);
  }, []);
  const abrirNovo = useCallback(() => abrir({ modo: "novo", aba: lerAbaGuardada() }), [abrir]);
  const abrirEditar = useCallback((id: number, aba: AbaDeEditar = "dados") => abrir({ modo: "editar", id, aba }), [abrir]);

  /** Fecha a gaveta de vez. Sem texto próprio, avisa quantos ingredientes novos entraram na lista. */
  const fechar = useCallback((texto?: string) => {
    const novos = novosNaJanela.current;
    novosNaJanela.current = 0;
    setJanela(null);
    setSujo(false);
    setSujoAlergenicos(false);
    setAvisoDaJanela(null);
    if (texto) setMensagem({ tipo: "sucesso", texto });
    else if (novos > 0) setMensagem({ tipo: "sucesso", texto: `${plural(novos, "ingrediente novo", "ingredientes novos")} na lista, em destaque.` });
  }, []);

  function trocarAba(aba: Aba) {
    guardarAba(aba);
    setVisitadas((v) => new Set([...v, aba]));
    setJanela((j) => (j?.modo === "novo" ? { ...j, aba } : j));
  }

  // Atalho: tecla A abre a gaveta de adicionar (só quem pode gerenciar).
  useEffect(() => {
    if (!podeGerenciar) return;
    function aoTeclar(e: KeyboardEvent) {
      if (!atalhoLivre(e) || (e.key !== "a" && e.key !== "A")) return;
      e.preventDefault();
      abrirNovo();
    }
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [podeGerenciar, abrirNovo]);

  // "?ingrediente=ID" (vindo de "Conferir" numa ficha): abre a gaveta dele na aba Alergênicos.
  // Quem só vê cadastros ganha o ingrediente em destaque na lista.
  useEffect(() => {
    if (!dados || pedidoDoEndereco.current) return;
    pedidoDoEndereco.current = true;
    let pedido: number;
    try {
      pedido = Number(new URLSearchParams(window.location.search).get("ingrediente"));
    } catch {
      return;
    }
    if (!Number.isSafeInteger(pedido) || pedido <= 0 || !dados.ingredientes.some((i) => i.id === pedido)) return;
    if (podeGerenciar) {
      abrirEditar(pedido, "alergenicos");
      window.setTimeout(() => document.getElementById("alergenicos-do-ingrediente")?.querySelector<HTMLElement>("h3")?.focus(), 50);
    } else setRealce(new Set([pedido]));
  }, [dados, podeGerenciar, abrirEditar]);

  // Com a gaveta fechada, o primeiro destacado aparece na tela (e na página certa da lista).
  useEffect(() => {
    if (janela || realce.size === 0) return;
    const primeiro = document.querySelector<HTMLElement>('[data-realce="sim"]');
    const calmo = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    primeiro?.scrollIntoView({ block: "nearest", behavior: calmo ? "auto" : "smooth" });
  }, [janela, realce]);

  const todos = useMemo(() => dados?.ingredientes ?? [], [dados]);
  const filtrados = todos.filter(
    (i) => (!areaFiltro || i.area === areaFiltro) && (!fornecedorFiltro || String(i.fornecedorId ?? "sem") === fornecedorFiltro) && achaNaBusca(busca, i.nome, i.usaEtiqueta ? i.codigoEtiqueta : null),
  );
  const visao = prefs.visao;
  const naAba = filtrados.filter((i) => naVisao(i, visao));

  // Mudou filtro, busca ou visão: volta à página 1.
  const chaveDoFiltro = `${visao}|${areaFiltro}|${fornecedorFiltro}|${busca.trim()}`;
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
  }

  const dica = (dados?.unidades ?? [])
    .filter((u) => u.fator !== "1")
    .map((u) => ({ codigo: u.codigo, fator: u.fator, base: BASE_DA_GRANDEZA[u.grandeza] ?? "" }));

  const nomesExistentes = useMemo(() => new Set(todos.filter((i) => i.ativo).map((i) => chaveDeBusca(i.nome))), [todos]);
  const emEdicao = janela?.modo === "editar" ? todos.find((i) => i.id === janela.id) : undefined;

  const duplicar = (i: Ingrediente) =>
    abrir({
      modo: "novo",
      aba: "comum",
      modelo: {
        nome: `${i.nome} (cópia)`,
        unidadeExibicao: i.unidadeExibicao,
        area: i.area,
        fornecedorId: i.fornecedorId,
        embalagens: ativasDe(i).map((c) => [c.nome, c.quantidadeBase] as const),
      },
    });

  // ---------------------------------------------------------------- colunas
  const abrirLinha = podeGerenciar ? (i: Ingrediente) => abrirEditar(i.id) : undefined;
  const codigo = (i: Ingrediente) =>
    i.codigoEtiqueta && i.usaEtiqueta ? (
      <span className="ingredientes__codigo" data-testid="codigo-da-etiqueta">
        <span className="ajuda__so-leitor">{TEXTOS_DA_ETIQUETA.codigoNaLista} </span>
        {i.codigoEtiqueta}
      </span>
    ) : undefined;
  const unidade = (i: Ingrediente) => unidadePorExtenso(i.unidadeExibicao || i.unidadeBase);
  const embalagens = (i: Ingrediente) =>
    ativasDe(i).length > 0 ? (
      <EmbalagensNaLista i={i} />
    ) : podeGerenciar && i.ativo ? (
      <Botao variante="secundario" className="cad-acao-da-linha" aria-label={`Adicionar embalagem a ${i.nome}`} onClick={() => abrirEditar(i.id, "embalagens")}>
        Adicionar embalagem
      </Botao>
    ) : (
      <span className="lp-suave">Nenhuma</span>
    );
  const alergenicos = (i: Ingrediente) =>
    !i.alergenicosConferidosEm ? (
      <SeloDeSituacao situacao="atencao">A conferir</SeloDeSituacao>
    ) : i.alergenicosNovosNaLista.length > 0 ? (
      <SeloDeSituacao situacao="atencao">Conferir de novo</SeloDeSituacao>
    ) : (
      <SeloDeSituacao situacao="ok">Conferidos</SeloDeSituacao>
    );
  const situacao = (i: Ingrediente) => <SeloDeSituacao situacao={i.ativo ? "ok" : "inativo"}>{i.ativo ? "Ativo" : "Desativado"}</SeloDeSituacao>;
  const botaoDuplicar = (i: Ingrediente) => (
    <Botao variante="secundario" className="cad-acao-da-linha" aria-label={`Duplicar ${i.nome}`} onClick={() => duplicar(i)}>
      Duplicar
    </Botao>
  );
  const todasAsColunas: ColunaDaLista<Ingrediente>[] = [
    { id: "ingrediente", titulo: "Ingrediente", fixa: true, celula: (i) => <NomeQueAbre nome={i.nome} rotulo={`Editar ${i.nome}`} aoAbrir={abrirLinha && (() => abrirLinha(i))} detalhe={codigo(i)} />, ordenar: (i) => i.nome },
    { id: "unidade", titulo: "Unidade do estoque", celula: (i) => <span className="lp-suave">{unidade(i)}</span>, ordenar: unidade },
    { id: "area", titulo: "Área", celula: (i) => <span className="lp-suave">{nomeDaArea(i.area)}</span>, ordenar: (i) => nomeDaArea(i.area) },
    { id: "fornecedor", titulo: "Fornecedor", celula: (i) => (i.fornecedor ? <span className="lp-suave">{i.fornecedor}</span> : <span className="lp-suave">Sem fornecedor</span>), ordenar: (i) => i.fornecedor },
    { id: "embalagens", titulo: "Embalagens de compra", celula: embalagens, ordenar: (i) => ativasDe(i).length },
    { id: "validade", titulo: "Validade mínima", escondidaPorPadrao: true, celula: (i) => <span className="lp-numero">{i.validadeMinimaDias === null ? "—" : plural(i.validadeMinimaDias, "dia", "dias")}</span>, ordenar: (i) => i.validadeMinimaDias },
    { id: "alergenicos", titulo: "Alergênicos", escondidaPorPadrao: true, celula: alergenicos, ordenar: (i) => (i.alergenicosConferidosEm ? 1 : 0) },
    { id: "situacao", titulo: "Situação", celula: situacao, ordenar: (i) => (i.ativo ? 0 : 1) },
    ...(podeGerenciar ? [{ id: "acoes", titulo: "Ações", tituloOculto: true, fixa: true, alinhar: "fim", celula: botaoDuplicar } satisfies ColunaDaLista<Ingrediente>] : []),
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenadas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const paginas = Math.max(1, Math.ceil(ordenadas.length / POR_PAGINA));
  // O destacado aparece mesmo se estiver em outra página.
  const paginaDoRealce = realce.size ? Math.floor(ordenadas.findIndex((i) => realce.has(i.id)) / POR_PAGINA) + 1 : 0;
  const paginaValida = Math.min(paginaDoRealce > 0 && !janela ? paginaDoRealce : pagina, paginas);
  const daPagina = celular ? ordenadas : ordenadas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (i: Ingrediente) => ({
    "data-testid": `ingrediente-${i.nome}`,
    "data-realce": realce.has(i.id) ? "sim" : undefined,
    className: [realce.has(i.id) && "cad-realce", !i.ativo && "lp-linha--desligada"].filter(Boolean).join(" ") || undefined,
  });

  const opcoesDeFornecedor = [
    ...fornecedores.filter((f) => f.ativo || todos.some((i) => i.fornecedorId === f.id)).map((f) => ({ valor: String(f.id), texto: f.nome })),
    { valor: "sem", texto: "Sem fornecedor" },
  ];
  const filtrando = !!(busca.trim() || areaFiltro || fornecedorFiltro);
  const vazio = !dados
    ? null
    : todos.length === 0
      ? podeGerenciar
        ? "Nenhum ingrediente cadastrado. Toque em Adicionar ingrediente: o Rápido cadastra vários de uma vez, do catálogo pronto."
        : "Nenhum ingrediente cadastrado."
      : ordenadas.length === 0
        ? busca.trim()
          ? `Nenhum ingrediente com "${busca.trim()}".`
          : filtrando
            ? "Nenhum ingrediente encontrado com estes filtros."
            : "Nenhum ingrediente nesta visão."
        : null;

  const formulario = (ingrediente?: Ingrediente, modelo?: Modelo, aba?: AbaDeEditar) => (
    <FormularioIngrediente
      ingrediente={ingrediente}
      modelo={modelo}
      areas={areas}
      unidades={dados?.unidades ?? []}
      fornecedores={fornecedores}
      nomesExistentes={nomesExistentes}
      idDoForm={`${prefixo}-form`}
      prefixo={prefixo}
      aba={aba}
      aoIrParaAba={(a) => setJanela((j) => (j?.modo === "editar" ? { ...j, aba: a } : j))}
      aoMudarEnviando={setEnviando}
      enviarRef={enviarDoFormulario}
      aoSalvar={async (id, texto) => {
        await carregar();
        setRealce(new Set([id]));
        fechar(texto);
      }}
      aoSalvarEProximo={async (texto) => {
        await carregar();
        setSujo(false);
        setAvisoDaJanela({ tipo: "sucesso", texto });
      }}
      aoMudarConversao={carregarTudo}
      aoGravarAlergenicos={async (texto) => {
        await carregar();
        setAvisoDaJanela({ tipo: "sucesso", texto });
      }}
      aoSujoAlergenicos={setSujoAlergenicos}
      unidadeDoEstoque={ingrediente ? { base: ingrediente.unidadeBase, exibicao: ingrediente.unidadeExibicao } : undefined}
    />
  );
  const avisoNaGaveta = <div aria-live="polite">{avisoDaJanela && <Aviso tipo={avisoDaJanela.tipo}>{avisoDaJanela.texto}</Aviso>}</div>;

  return (
    <ProvedorDoCatalogo catalogo={catalogo}>
      <div className="hor-tela lp-tela">
        <TopoDaLista
          titulo="Ingredientes"
          intro="Tudo que entra nas receitas, com a unidade, a área da casa, o fornecedor e as embalagens de compra."
          acoes={
            podeGerenciar && (
              <>
                <Link className="erp-botao erp-botao--secundario" href="/cadastros/importar?tipo=ingredientes">
                  <Icone nome="documento" />
                  Importar planilha
                </Link>
                {/* Um laranja só: com a gaveta aberta, o forte é o dela. */}
                <Botao variante={janela ? "secundario" : "primario"} className="ingredientes__adicionar" aria-keyshortcuts="A" title="Atalho: tecla A" onClick={abrirNovo}>
                  <Icone nome="mais" />
                  Adicionar ingrediente
                </Botao>
              </>
            )
          }
        />
        {todos.length > 0 && (
          <>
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
              <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar por nome" exemplo="Buscar ingrediente (ex.: fari acha Farinha; acucar acha Açúcar)" />
              <ChipDeFiltro rotulo="Área" todosTexto="Todas as áreas" opcoes={areas} valor={areaFiltro} aoMudar={setAreaFiltro} />
              <ChipDeFiltro rotulo="Fornecedor" todosTexto="Todos os fornecedores" opcoes={opcoesDeFornecedor} valor={fornecedorFiltro} aoMudar={setFornecedorFiltro} />
            </BarraDaLista>
            <AbasDeVisoes
              rotulo="Visões dos ingredientes"
              controla={ID_DA_LISTA}
              atual={visao}
              aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeIngredientes })}
              visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((i) => naVisao(i, v)).length }))}
            />
          </>
        )}
        <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
        <EstadoDaLista
          carregando={!dados && !erroDaLista}
          erro={dados ? "" : erroDaLista}
          textoCarregando="Carregando os ingredientes..."
          aoTentarDeNovo={() => void carregar()}
          vazio={vazio}
          acao={
            filtrando && (
              <Botao
                variante="secundario"
                onClick={() => {
                  setBusca("");
                  setAreaFiltro("");
                  setFornecedorFiltro("");
                }}
              >
                Limpar a busca e os filtros
              </Botao>
            )
          }
        >
          {dados && erroDaLista && <Aviso tipo="perigo">{erroDaLista}</Aviso>}
          {celular ? (
            <CartoesDaLista
              rotulo="Ingredientes"
              id={ID_DA_LISTA}
              linhas={daPagina}
              chave={(i) => i.id}
              propsDaLinha={propsDaLinha}
              cartao={(i) => (
                <CartaoQueAbre
                  titulo={i.nome}
                  rotulo={`Editar ${i.nome}`}
                  aoAbrir={abrirLinha && (() => abrirLinha(i))}
                  lado={situacao(i)}
                  depois={
                    podeGerenciar && (
                      <>
                        {ativasDe(i).length === 0 && i.ativo && embalagens(i)}
                        {botaoDuplicar(i)}
                      </>
                    )
                  }
                >
                  {codigo(i)}
                  <span>
                    {unidade(i)}, {nomeDaArea(i.area)}
                  </span>
                  <EmbalagensNaLista i={i} />
                </CartaoQueAbre>
              )}
            />
          ) : (
            <div className="lp-lista">
              <TabelaPadrao
                rotulo="Ingredientes"
                id={ID_DA_LISTA}
                colunas={colunas}
                linhas={daPagina}
                chave={(i) => i.id}
                ordem={prefs.ordem}
                aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
                aoAbrir={abrirLinha}
                linhaAberta={janela?.modo === "editar" ? janela.id : null}
                propsDaLinha={propsDaLinha}
              />
              <Paginacao pagina={paginaValida} total={ordenadas.length} porPagina={POR_PAGINA} nome={["ingrediente", "ingredientes"]} aoMudar={(p) => {
                setRealce(new Set());
                setPagina(p);
              }} />
            </div>
          )}
        </EstadoDaLista>
        {dica.length > 0 && (
          <Cartao>
            <div className="cadastros__dica">
              <p>Estas unidades já convertem sozinhas, não precisa cadastrar:</p>
              <GrupoDeChips rotulo="Unidades que já convertem sozinhas">
                {dica.map((u) => (
                  <ChipDeEmbalagem key={u.codigo} nome={`1 ${u.codigo}`} quantidade={u.fator} unidade={u.base} />
                ))}
              </GrupoDeChips>
              <p>Para caixa, saco, pacote e outras embalagens de compra, use a aba Embalagens do ingrediente (o catálogo fica em Cadastros, Embalagens).</p>
            </div>
          </Cartao>
        )}
        {celular && podeGerenciar && !janela && <BotaoFlutuante rotulo="Adicionar ingrediente" aoClicar={abrirNovo} />}
      </div>

      {podeGerenciar && janela?.modo === "novo" && (
        <JanelaModal
          titulo="Adicionar ingrediente"
          className="lp-gaveta cad-gaveta--larga"
          tituloVisivel={<span className="cad-gaveta__titulo">Adicionar ingrediente</span>}
          sujo={sujo}
          aoMexer={() => setSujo(true)}
          aoFechar={() => fechar()}
          data-testid="janela-ingrediente"
          topo={<AbasDaGaveta abas={ABAS} atual={janela.aba} aoEscolher={(a) => trocarAba(a as Aba)} prefixo={`${prefixo}-novo`} />}
          rodape={
            janela.aba === "comum" ? (
              <>
                <BotaoCancelar />
                <Botao variante="secundario" disabled={enviando} onClick={() => enviarDoFormulario.current?.(true)}>
                  Salvar e cadastrar o próximo
                </Botao>
                <Botao type="submit" form={`${prefixo}-form`} disabled={enviando}>
                  <Icone nome="ok" />
                  Criar ingrediente
                </Botao>
              </>
            ) : undefined
          }
        >
          <PainelDaAba id="rapido" atual={janela.aba} prefixo={`${prefixo}-novo`}>
            <p className="cad-gaveta__intro">{ABAS[0]!.texto}</p>
            {visitadas.has("rapido") && (
              <CadastroRapido
                areas={areas}
                unidades={dados?.unidades ?? []}
                aoGravar={async () => {
                  await carregarTudo();
                  setSujo(false);
                }}
              />
            )}
          </PainelDaAba>
          <PainelDaAba id="comum" atual={janela.aba} prefixo={`${prefixo}-novo`}>
            <p className="cad-gaveta__intro">{ABAS[1]!.texto}</p>
            {avisoNaGaveta}
            {visitadas.has("comum") && formulario(undefined, janela.modelo)}
          </PainelDaAba>
        </JanelaModal>
      )}
      {podeGerenciar && janela?.modo === "editar" && emEdicao && (
        <JanelaModal
          titulo={`Editar ${emEdicao.nome}`}
          className="lp-gaveta cad-gaveta--larga"
          tituloVisivel={
            <>
              <span className="cad-gaveta__olho">Editar ingrediente</span>
              <span className="cad-gaveta__nome">
                <span className="cad-gaveta__titulo">{emEdicao.nome}</span>
                <span className="cad-gaveta__sub">
                  {unidade(emEdicao)}, {nomeDaArea(emEdicao.area)}
                  {emEdicao.ativo ? "" : ", desativado"}
                </span>
              </span>
            </>
          }
          topo={
            <AbasDaGaveta
              abas={[
                { id: "dados", nome: "Dados" },
                { id: "embalagens", nome: `Embalagens (${ativasDe(emEdicao).length})` },
                { id: "alergenicos", nome: "Alergênicos" },
              ]}
              atual={janela.aba}
              aoEscolher={(a) => setJanela({ ...janela, aba: a as AbaDeEditar })}
              prefixo={prefixo}
            />
          }
          rodape={
            <>
              <BotaoCancelar />
              {janela.aba === "dados" && (
                <Botao type="submit" form={`${prefixo}-form`} disabled={enviando}>
                  <Icone nome="ok" />
                  Salvar ingrediente
                </Botao>
              )}
            </>
          }
          sujo={sujo || sujoAlergenicos}
          aoMexer={() => setSujo(true)}
          aoFechar={() => fechar()}
          data-testid="janela-ingrediente"
        >
          {avisoNaGaveta}
          {formulario(emEdicao, undefined, janela.aba)}
        </JanelaModal>
      )}
    </ProvedorDoCatalogo>
  );
}

const ID_NOME = "ingrediente-nome";

function FormularioIngrediente({
  ingrediente,
  modelo,
  areas,
  unidades,
  fornecedores,
  nomesExistentes,
  unidadeDoEstoque,
  aoSalvar,
  aoSalvarEProximo,
  aoMudarConversao,
  aoGravarAlergenicos,
  aoSujoAlergenicos,
  idDoForm,
  prefixo,
  aba,
  aoIrParaAba,
  aoMudarEnviando,
  enviarRef,
}: {
  ingrediente?: Ingrediente;
  modelo?: Modelo;
  areas: Opcao[];
  unidades: UnidadePadrao[];
  fornecedores: Fornecedor[];
  nomesExistentes: ReadonlySet<string>;
  unidadeDoEstoque?: { base: string; exibicao: string };
  /** Gravou: a janela fecha e a lista mostra o texto. */
  aoSalvar: (id: number, texto: string) => Promise<void>;
  /** Gravou e a janela continua aberta para o próximo. */
  aoSalvarEProximo: (texto: string) => Promise<void>;
  aoMudarConversao: () => Promise<void>;
  aoGravarAlergenicos: (texto: string) => Promise<void>;
  aoSujoAlergenicos: (sujo: boolean) => void;
  /** O formulário (os botões do rodapé da gaveta apontam para ele). */
  idDoForm: string;
  /** Prefixo das abas da gaveta de editar (Dados, Embalagens, Alergênicos). */
  prefixo: string;
  /** Aba aberta na gaveta de editar (sem ela, é o ingrediente novo: só o formulário). */
  aba?: AbaDeEditar;
  aoIrParaAba: (a: AbaDeEditar) => void;
  aoMudarEnviando: (v: boolean) => void;
  /** Onde o rodapé acha o envio ("Salvar e cadastrar o próximo"). */
  enviarRef: MutableRefObject<((proximo: boolean) => void) | null>;
}) {
  /** "Adicionar embalagem" da lista abre a gaveta já na aba Embalagens, com o bloco aberto. */
  const [abrirEmbalagens] = useState(aba === "embalagens");
  // O rodapé da gaveta ("Salvar e cadastrar o próximo") chama o envio daqui.
  useEffect(() => {
    enviarRef.current = (p: boolean) => void enviar(p);
  });
  const [nome, setNome] = useState(ingrediente?.nome ?? modelo?.nome ?? "");
  /** Como a pessoa vê a quantidade (kg, g, l, ml, un, dz); a unidade de dentro sai dela. */
  const [unidadeExibicao, setUnidadeExibicao] = useState(ingrediente?.unidadeExibicao ?? modelo?.unidadeExibicao ?? "kg");
  const unidadeBase = ingrediente?.unidadeBase ?? baseDaUnidade(unidadeExibicao) ?? "g";
  const [area, setArea] = useState(ingrediente?.area ?? modelo?.area ?? areas[0]?.valor ?? "cozinha");
  const [fornecedorId, setFornecedorId] = useState(String(ingrediente?.fornecedorId ?? modelo?.fornecedorId ?? ""));
  const [ativo, setAtivo] = useState(ingrediente?.ativo ?? true);
  /** D4a: começa com o valor gravado; ao salvar sem mexer, vai o mesmo valor (nunca apaga sem querer). */
  const [validadeMinima, setValidadeMinima] = useState(ingrediente?.validadeMinimaDias == null ? "" : String(ingrediente.validadeMinimaDias));
  /** Embalagens do ingrediente NOVO (no que já existe, as conversões são salvas uma a uma, abaixo). */
  const [embalagens, setEmbalagens] = useState<LinhaDeEmbalagem[]>(() => embalagensDe(modelo?.embalagens ?? []));
  /** Ideia nº 16: código da etiqueta e se usa etiqueta (só na edição; no novo, o banco gera pelo nome). */
  const [etiqueta, setEtiqueta] = useState<EtiquetaDoCadastro>({ codigo: ingrediente?.codigoEtiqueta ?? "", usaEtiqueta: ingrediente?.usaEtiqueta ?? true });
  const [sugerido, setSugerido] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviandoAqui] = useState(false);
  const setEnviando = (v: boolean) => {
    setEnviandoAqui(v);
    aoMudarEnviando(v);
  };
  /** Erro de um campo dos Dados: volta para a aba Dados, onde o erro aparece. */
  const mostrarErro = (texto: string) => {
    setErro(texto);
    if (aba && aba !== "dados") aoIrParaAba("dados");
  };

  // Cópia de outro ingrediente: o nome já vem selecionado para a pessoa só digitar por cima.
  useEffect(() => {
    if (!modelo) return;
    // Espera a janela abrir (o campo só pega o foco com ela aberta).
    const espera = window.setTimeout(() => {
      const campo = document.getElementById(ID_NOME) as HTMLInputElement | null;
      campo?.focus();
      campo?.select();
    }, 0);
    return () => window.clearTimeout(espera);
  }, [modelo]);

  // Só fornecedores ativos; o do próprio ingrediente continua aparecendo se foi desativado depois.
  const opcoesFornecedor: Opcao[] = [
    { valor: "", texto: "Sem fornecedor" },
    ...fornecedores
      .filter((f) => f.ativo || f.id === ingrediente?.fornecedorId)
      .map((f) => ({ valor: String(f.id), texto: f.ativo ? f.nome : `${f.nome} (inativo)` })),
  ];
  const nomeDaArea = (a: string) => areas.find((x) => x.valor === a)?.texto ?? a;

  function aplicarSugestao(i: ItemDoCatalogo) {
    setNome(i.nome);
    // Sugestão do catálogo não traz escolha: a exibição é a unidade de dentro (a pessoa pode trocar).
    setUnidadeExibicao(i.unidadeBase);
    setArea(i.area);
    setEmbalagens(embalagensDe(i.embalagens));
    setSugerido(`Sugestão aplicada: ${i.nome}, estoque em ${unidadePorExtenso(i.unidadeBase)}, ${nomeDaArea(i.area)}. Confira a unidade, a área e as embalagens antes de gravar.`);
  }

  async function enviar(proximo: boolean) {
    if (enviando) return;
    setErro("");
    if (ingrediente) {
      // Vazio = não avisar (null). Só número inteiro; o servidor confere de 1 a 365.
      const minimo = validadeMinima.trim();
      if (minimo && !/^\d+$/.test(minimo)) return mostrarErro("Validade mínima: um número inteiro de dias, de 1 a 365. Deixe vazio para não avisar.");
      const mudouEtiqueta = mudancasDaEtiqueta({ codigo: ingrediente.codigoEtiqueta, usaEtiqueta: ingrediente.usaEtiqueta }, etiqueta);
      if (mudouEtiqueta.erro) return mostrarErro(mudouEtiqueta.erro);
      setEnviando(true);
      const r = await chamar<{ id: number }>("/api/cadastros/ingredientes", "POST", {
        id: ingrediente.id,
        unidadeExibicao,
        nome,
        area,
        fornecedorId: fornecedorId ? Number(fornecedorId) : null,
        ativo,
        validadeMinimaDias: minimo ? Number(minimo) : null,
      });
      if (!r.ok || !r.dados) {
        setEnviando(false);
        return mostrarErro(r.mensagem);
      }
      // A etiqueta grava à parte (uma chamada a mais, só se mudou).
      const falha = await gravarEtiqueta({ ingredienteId: ingrediente.id }, mudouEtiqueta.corpo);
      setEnviando(false);
      if (falha) {
        // O ingrediente já foi salvo: a janela fica aberta para acertar o código.
        await aoMudarConversao();
        return mostrarErro(TEXTOS_DA_ETIQUETA.ingredienteSemEtiqueta(falha));
      }
      return aoSalvar(r.dados.id, "Ingrediente salvo.");
    }
    const faltas = faltaNasEmbalagens({ nome, unidadeBase: unidadeBase as UnidadeBase, unidadeExibicao, area, embalagens });
    if (faltas.length) return mostrarErro(faltas[0]!);
    setEnviando(true);
    // Criação sempre pelo cadastro em lote (um item): grava o ingrediente e as embalagens de uma vez, tudo ou nada.
    const r = await chamar<{ criados: number; ids: number[] }>("/api/cadastros/ingredientes/lote", "POST", [
      itemParaServidor({ nome, unidadeBase: unidadeBase as UnidadeBase, unidadeExibicao, area, embalagens }, fornecedorId ? Number(fornecedorId) : null),
    ]);
    setEnviando(false);
    const id = r.dados?.ids?.[0];
    if (!r.ok || id === undefined) return mostrarErro(r.mensagem);
    const gravado = nome.trim();
    if (!proximo) return aoSalvar(id, `Ingrediente criado: ${gravado}. Ele está em destaque na lista.`);
    // Salvar e cadastrar o próximo: limpa o que é de cada ingrediente, mantém unidade e área.
    setNome("");
    setEmbalagens([]);
    setFornecedorId("");
    setSugerido("");
    await aoSalvarEProximo(`Ingrediente "${gravado}" criado. Pode cadastrar o próximo.`);
    document.getElementById(ID_NOME)?.focus();
  }

  const campos = (
    <div className="ingredientes__form">
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {sugerido && !ingrediente && (
        <div aria-live="polite">
          <Aviso tipo="info">{sugerido}</Aviso>
        </div>
      )}
      <AjudaRecolhida>
        <form
          id={idDoForm}
          className="hor-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void enviar(false);
          }}
          noValidate
        >
          <div className="cadastros__form-linha">
            <CampoNomeComSugestao
              id={ID_NOME}
              valor={nome}
              aoMudar={(v) => {
                setNome(v);
                setSugerido("");
              }}
              aoEscolher={aplicarSugestao}
              jaCadastrados={nomesExistentes}
              nomeDaArea={nomeDaArea}
              ativa={!ingrediente}
            />
            <Selecao
              rotulo="Unidade do estoque"
              explicacao={EXPLICACAO_DA_UNIDADE}
              exemplo={EXEMPLO_DA_UNIDADE}
              value={unidadeExibicao}
              onChange={(e) => {
                const codigo = e.target.value;
                const novaBase = baseDaUnidade(codigo);
                if (!ingrediente && novaBase) setEmbalagens((l) => ajustarLinhasParaBase(l, unidadeBase as UnidadeBase, novaBase, unidades));
                setUnidadeExibicao(codigo);
              }}
              opcoes={unidadeDoEstoque ? opcoesDaFamilia(unidadeDoEstoque.base) : OPCOES_DA_UNIDADE}
            />
            <Selecao
              rotulo="Área"
              explicacao="O setor onde o ingrediente é usado e guardado."
              exemplo="Cozinha para farinha e ovo. Bar para café em grão."
              value={area}
              onChange={(e) => setArea(e.target.value)}
              opcoes={areas}
            />
            <Selecao
              rotulo="Fornecedor"
              explicacao="De quem você costuma comprar. Pode deixar sem fornecedor e escolher depois."
              exemplo="Distribuidora Boa Safra (nome inventado). Cadastre antes em Fornecedores."
              value={fornecedorId}
              onChange={(e) => setFornecedorId(e.target.value)}
              opcoes={opcoesFornecedor}
            />
          </div>
          {!ingrediente && (
            <EmbalagensDoIngrediente
              modo="local"
              linhas={embalagens}
              aoMudar={setEmbalagens}
              base={unidadeBase as UnidadeBase}
              exibicao={unidadeExibicao}
              unidades={unidades}
              fornecedorId={fornecedorId ? Number(fornecedorId) : null}
            />
          )}
          {ingrediente && (
            <Campo
              rotulo="Validade mínima na entrada (dias)"
              explicacao="Se a compra chegar com menos dias de validade que isto, o sistema avisa. Deixe vazio para não avisar."
              exemplo="5 para o requeijão: se chegar vencendo em 3 dias, aparece o aviso para falar com o fornecedor."
              inputMode="numeric"
              maxLength={3}
              value={validadeMinima}
              onChange={(e) => setValidadeMinima(e.target.value)}
            />
          )}
          {ingrediente && <CamposDaEtiqueta valor={etiqueta} aoMudar={setEtiqueta} />}
          {ingrediente && (
            <Marcador
              rotulo="Ativo (desmarque para tirar de uso; nada é apagado)"
              explicacao="Marcado, o ingrediente aparece para uso. Desmarcado, deixa de ser usado, mas o histórico fica guardado."
              exemplo="Desmarque um ingrediente que a casa parou de comprar."
              checked={ativo}
              onChange={(e) => setAtivo(e.target.checked)}
            />
          )}
        </form>
      </AjudaRecolhida>
    </div>
  );
  if (!ingrediente || !aba) return campos;
  return (
    <>
      <PainelDaAba id="dados" atual={aba} prefixo={prefixo}>
        {campos}
      </PainelDaAba>
      <PainelDaAba id="embalagens" atual={aba} prefixo={prefixo}>
        <EmbalagensDoIngrediente
          modo="servidor"
          ingredienteId={ingrediente.id}
          conversoes={ingrediente.conversoes}
          aoMudar={aoMudarConversao}
          base={ingrediente.unidadeBase as UnidadeBase}
          exibicao={unidadeExibicao}
          unidades={unidades}
          fornecedorId={fornecedorId ? Number(fornecedorId) : null}
          abertoNoInicio={abrirEmbalagens}
        />
      </PainelDaAba>
      <PainelDaAba id="alergenicos" atual={aba} prefixo={prefixo}>
        <AlergenicosDoIngrediente key={ingrediente.alergenicosConferidosEm ?? "nao"} ingrediente={ingrediente} aoGravado={aoGravarAlergenicos} aoSujo={aoSujoAlergenicos} />
      </PainelDaAba>
    </>
  );
}
