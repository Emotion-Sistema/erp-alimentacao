"use client";

/**
 * Aba "Embalagens" de Cadastros na LISTA PADRÃO (decisão 0042, parte 11a; o exemplo é Produtos): o catálogo das
 * embalagens de compra.
 * - Visões: Ativas, Desativadas e Todas, com a contagem já com a busca e os filtros.
 * - Busca instantânea sem acento (realça o trecho; nome, tamanho e fornecedor) e chips Tipo, Fornecedor e Medida (os
 *   mesmos filtros de antes, `filtrarModelos`).
 * - Colunas: embalagem, tipo, medida, fornecedor ("Padrão de X" ou "Qualquer fornecedor"), em quais ingredientes é
 *   usada, situação e o interruptor "Ativa" (o mesmo Desativar/Reativar de antes, com "Desfazer"). Nada se apaga.
 * - "Nova embalagem" e a linha abrem o painel lateral (`PainelDoModelo`, a gaveta; no celular, folha de baixo), o mesmo
 *   que o ingrediente usa em "Criar nova embalagem". Busca sem resultado oferece criar o que foi digitado.
 * - Atalhos (só fora de campos de texto e sem painel aberto): "/" foca a busca; "N" abre uma nova embalagem (só quem
 *   gerencia). Esc fecha o painel. No celular: cartões e o "+" flutuante.
 * Colunas, visão e ordem ficam neste aparelho, por pessoa. O servidor confere tudo de novo.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import {
  AbasDeVisoes,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  Interruptor,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";
import {
  FILTROS_VAZIOS,
  filtrarModelos,
  filtrosAtivos,
  MEDIDAS,
  medidaDoModelo,
  nomeDoModeloParaMostrar,
  nomeDoRascunho,
  ordenarTipos,
  plural,
  rascunhoDaBusca,
  type FiltroDeFornecedor,
  type Filtros,
  type Medida,
  type ModeloDeEmbalagem,
} from "./contas";
import { AvisoComDesfazer, type AvisoRapido } from "./AvisoComDesfazer";
import type { UsoDoModelo } from "./CartaoDoModelo";
import { PainelDoModelo, type InicioDoPainel } from "./PainelDoModelo";
import { Realce } from "./Realce";
import { usarCatalogo, type CorpoDoModelo } from "./usarCatalogo";
import { T } from "./textos";

const ID_BUSCA = "emb-busca";
const ID_DA_LISTA = "catalogo-de-embalagens";
const VISOES = ["ativas", "desativadas", "todas"] as const;
type VisaoDoCatalogo = (typeof VISOES)[number];
const PADRAO: PreferenciasDaLista<VisaoDoCatalogo> = { visao: "ativas", escondidas: ["medida"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (m: ModeloDeEmbalagem, v: VisaoDoCatalogo) => v === "todas" || (v === "ativas" ? m.ativo : !m.ativo);
const capitalizar = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

let numeroDoAviso = 0;

/** Tecla de atalho só vale fora de campo de texto, sem modificador e sem painel aberto. */
function atalhoLivre(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (document.querySelector("dialog[open]")) return false;
  const alvo = e.target as HTMLElement | null;
  if (!alvo) return true;
  return !(alvo.isContentEditable || alvo instanceof HTMLInputElement || alvo instanceof HTMLTextAreaElement || alvo instanceof HTMLSelectElement);
}

const corpoDe = (m: ModeloDeEmbalagem, ativo: boolean): CorpoDoModelo => ({
  id: m.id,
  tipo: m.tipo,
  tamanho: m.tamanho,
  unidade: m.unidade,
  fornecedorId: m.fornecedorId,
  ativo,
});

/** Valor do chip de fornecedor: "" = todos, "qualquer" ou o id. */
const chipDoFornecedor = (f: FiltroDeFornecedor) => (f === "todos" ? "" : String(f));
const fornecedorDoChip = (v: string): FiltroDeFornecedor => (v === "" ? "todos" : v === "qualquer" ? "qualquer" : Number(v));

export function CatalogoDeEmbalagens({ podeGerenciar, usuarioId }: { podeGerenciar: boolean; usuarioId: number }) {
  const catalogo = usarCatalogo({ comIngredientes: true });
  const { modelos, ingredientes, unidades, carregado, erro, salvarModelo, recarregar } = catalogo;
  const [termo, setTermo] = useState("");
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_VAZIOS);
  const [painel, setPainel] = useState<InicioDoPainel | null>(null);
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const [destaque, setDestaque] = useState<number | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [mudando, setMudando] = useState<number | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`embalagens.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();

  const avisar = useCallback((texto: string, extra: Partial<AvisoRapido> = {}) => setAviso({ id: ++numeroDoAviso, texto, ...extra }), []);

  // Quais ingredientes usam cada modelo (mesma regra do "em uso" do servidor: conversão ativa).
  const usoPorModelo = useMemo(() => {
    const mapa = new Map<number, UsoDoModelo>();
    for (const i of ingredientes)
      for (const c of i.conversoes)
        if (c.ativo && c.modeloId) {
          const lista = mapa.get(c.modeloId) ?? [];
          if (!lista.some((x) => x.nome === i.nome)) lista.push({ nome: i.nome, ativo: i.ativo });
          mapa.set(c.modeloId, lista);
        }
    return mapa;
  }, [ingredientes]);

  const achados = useMemo(() => filtrarModelos(modelos, filtros, termo, unidades), [modelos, filtros, termo, unidades]);
  const tipos = useMemo(() => ordenarTipos(modelos.filter((m) => m.ativo).map((m) => m.tipo)), [modelos]);
  const fornecedoresDosModelos = useMemo(() => {
    const vistos = new Map<number, string>();
    for (const m of modelos) if (m.fornecedorId && m.fornecedor) vistos.set(m.fornecedorId, m.fornecedor);
    return [...vistos].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [modelos]);
  const procurando = !!termo.trim() || filtrosAtivos(filtros);
  const visao = prefs.visao;
  const naAba = achados.filter((m) => naVisao(m, visao));
  const sugestaoDeCriar = naAba.length === 0 && termo.trim() ? rascunhoDaBusca(termo, unidades) : null;

  // Atalhos do teclado.
  useEffect(() => {
    function aoTeclar(e: KeyboardEvent) {
      if (!atalhoLivre(e)) return;
      if (e.key === "/") {
        e.preventDefault();
        document.getElementById(ID_BUSCA)?.focus();
      } else if ((e.key === "n" || e.key === "N") && podeGerenciar) {
        e.preventDefault();
        setPainel({ inicial: {} });
      }
    }
    document.addEventListener("keydown", aoTeclar);
    return () => document.removeEventListener("keydown", aoTeclar);
  }, [podeGerenciar]);

  // A linha recém-criada ou salva aparece na tela e fica em destaque por um instante.
  useEffect(() => {
    if (destaque === null) return;
    const el = document.querySelector<HTMLElement>(`[data-modelo-id="${destaque}"]`);
    const calmo = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ block: "nearest", behavior: calmo ? "auto" : "smooth" });
    const t = window.setTimeout(() => setDestaque(null), 2500);
    return () => window.clearTimeout(t);
  }, [destaque]);

  async function mudarAtivo(m: ModeloDeEmbalagem, ativo: boolean, desfazendo = false) {
    setErroAcao("");
    const nome = nomeDoModeloParaMostrar(m);
    setMudando(m.id);
    const r = await salvarModelo(corpoDe(m, ativo));
    setMudando(null);
    if (!r.ok) {
      setErroAcao(r.mensagem);
      return;
    }
    if (desfazendo) return avisar(T.avisos.desfeito(nome));
    if (ativo) {
      avisar(T.avisos.reativada(nome));
      setDestaque(m.id);
      return;
    }
    // A linha some das ativas: o foco vai para o "Desfazer" (não se perde no fim da página).
    avisar(T.avisos.desativada(nome), { desfazer: () => void mudarAtivo(m, true, true), focar: true });
  }

  // ---------------------------------------------------------------- colunas
  const abrir = podeGerenciar ? (m: ModeloDeEmbalagem) => setPainel({ modelo: m }) : undefined;
  const nomeDe = (m: ModeloDeEmbalagem) => nomeDoModeloParaMostrar(m);
  const medida = (m: ModeloDeEmbalagem) => T.medidaDoCartao[medidaDoModelo(m, unidades)];
  const fornecedor = (m: ModeloDeEmbalagem) => (m.fornecedor ? <Realce texto={T.cartao.padraoDe(m.fornecedor)} termo={termo} /> : T.cartao.qualquer);
  const uso = (m: ModeloDeEmbalagem) => {
    const lista = usoPorModelo.get(m.id) ?? [];
    if (m.emUso === 0) return <span className="lp-suave">{T.cartao.naoUsada}</span>;
    return (
      <span className="lp-nome__texto">
        <span data-testid="uso-do-modelo">{T.cartao.usadaEm(m.emUso)}</span>
        {lista.length > 0 && (
          <span className="lp-nome__detalhe" role="list" aria-label={T.cartao.usadaEmRotulo(nomeDe(m))}>
            {lista.map((u, k) => (
              <span role="listitem" key={u.nome}>
                {k > 0 && ", "}
                {u.nome}
                {!u.ativo && ` ${T.cartao.ingredienteDesativado}`}
              </span>
            ))}
          </span>
        )}
      </span>
    );
  };
  const situacao = (m: ModeloDeEmbalagem) => <SeloDeSituacao situacao={m.ativo ? "ok" : "inativo"}>{m.ativo ? T.lista.ativa : T.lista.desativada}</SeloDeSituacao>;
  const interruptor = (m: ModeloDeEmbalagem) => (
    <Interruptor ligado={m.ativo} rotulo={T.lista.interruptor(nomeDe(m))} ocupado={mudando === m.id} aoMudar={podeGerenciar ? (v) => void mudarAtivo(m, v) : undefined} testid="ativa-da-embalagem" />
  );
  const todasAsColunas: ColunaDaLista<ModeloDeEmbalagem>[] = [
    {
      id: "embalagem",
      titulo: T.lista.colEmbalagem,
      fixa: true,
      celula: (m) => (
        <NomeQueAbre
          inicio={
            <span className="emb-cartao__icone" aria-hidden="true">
              <Icone nome="caixa" />
            </span>
          }
          nome={<Realce texto={nomeDe(m)} termo={termo} />}
          rotulo={T.cartao.editar(nomeDe(m))}
          aoAbrir={abrir && (() => abrir(m))}
          detalhe={medida(m)}
        />
      ),
      ordenar: nomeDe,
    },
    { id: "tipo", titulo: T.lista.colTipo, celula: (m) => <span className="lp-suave">{capitalizar(plural(m.tipo))}</span>, ordenar: (m) => plural(m.tipo) },
    { id: "medida", titulo: T.lista.colMedida, celula: (m) => <span className="lp-suave">{medida(m)}</span>, ordenar: medida },
    { id: "fornecedor", titulo: T.lista.colFornecedor, celula: (m) => <span className="lp-suave">{fornecedor(m)}</span>, ordenar: (m) => m.fornecedor },
    { id: "uso", titulo: T.lista.colUso, celula: uso, ordenar: (m) => m.emUso },
    { id: "situacao", titulo: T.lista.colSituacao, celula: situacao, ordenar: (m) => (m.ativo ? 0 : 1) },
    ...(podeGerenciar ? [{ id: "ativa", titulo: T.lista.colAtiva, fixa: true, alinhar: "centro", largura: "5.5rem", celula: interruptor } satisfies ColunaDaLista<ModeloDeEmbalagem>] : []),
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = (m: ModeloDeEmbalagem) => ({
    "data-testid": `modelo-${nomeDe(m)}${m.fornecedor ? ` (${m.fornecedor})` : ""}`,
    "data-modelo-id": m.id,
    className: [destaque === m.id && "cad-realce", !m.ativo && "lp-linha--desligada"].filter(Boolean).join(" ") || undefined,
  });

  const limpar = () => {
    setTermo("");
    setFiltros(FILTROS_VAZIOS);
    document.getElementById(ID_BUSCA)?.focus();
  };
  const vazio = !carregado
    ? null
    : modelos.length === 0
      ? podeGerenciar
        ? T.aba.nenhuma
        : T.aba.nenhumaSemPermissao
      : linhas.length === 0
        ? procurando
          ? `${T.aba.nadaAchado} ${!podeGerenciar || !sugestaoDeCriar ? T.aba.vazioSemPermissao : ""}`.trim()
          : T.aba.nadaNaVisao
        : null;
  const abrirNova = () => setPainel({ inicial: {} });

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo={T.aba.titulo}
        intro={T.aba.intro}
        acoes={
          podeGerenciar && (
            <Botao variante={painel ? "secundario" : "primario"} onClick={abrirNova} aria-keyshortcuts="N">
              <Icone nome="mais" />
              {T.aba.nova}
            </Botao>
          )
        }
      />
      {modelos.length > 0 && (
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
            <BuscaDaLista id={ID_BUSCA} atalho="/" valor={termo} aoMudar={setTermo} rotulo={T.busca.rotulo} exemplo={T.busca.exemploDaBarra} />
            <ChipDeFiltro
              rotulo={T.filtros.tipo}
              todosTexto={T.lista.todosTipos}
              opcoes={tipos.map((t) => ({ valor: t, texto: capitalizar(plural(t)) }))}
              valor={filtros.tipo ?? ""}
              aoMudar={(v) => setFiltros({ ...filtros, tipo: v || null })}
            />
            <ChipDeFiltro
              rotulo={T.filtros.fornecedor}
              todosTexto={T.lista.todosFornecedores}
              opcoes={[{ valor: "qualquer", texto: T.filtros.qualquer }, ...fornecedoresDosModelos.map((f) => ({ valor: String(f.id), texto: f.nome }))]}
              valor={chipDoFornecedor(filtros.fornecedor)}
              aoMudar={(v) => setFiltros({ ...filtros, fornecedor: fornecedorDoChip(v) })}
            />
            <ChipDeFiltro
              rotulo={T.filtros.medida}
              todosTexto={T.lista.todasMedidas}
              opcoes={MEDIDAS.map((m) => ({ valor: m, texto: T.filtros.medidas[m] }))}
              valor={filtros.medida ?? ""}
              aoMudar={(v) => setFiltros({ ...filtros, medida: (v || null) as Medida | null })}
            />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo={T.lista.visoes}
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDoCatalogo })}
            visoes={VISOES.map((v) => ({ id: v, nome: T.lista.visao[v], contagem: achados.filter((m) => naVisao(m, v)).length }))}
          />
          {!celular && <p className="lp-suave cad-dica">{podeGerenciar ? T.aba.atalhos : T.aba.atalhosSoBusca}</p>}
        </>
      )}
      <div aria-live="polite">{erroAcao && <Aviso tipo="perigo">{erroAcao}</Aviso>}</div>
      <EstadoDaLista
        carregando={!carregado && !erro}
        erro={modelos.length === 0 ? erro : ""}
        textoCarregando={T.aba.carregando}
        aoTentarDeNovo={() => void recarregar()}
        vazio={vazio}
        acao={
          modelos.length > 0 &&
          procurando && (
            <span className="cadastros__botoes">
              {podeGerenciar && sugestaoDeCriar && (
                <Botao onClick={() => setPainel({ inicial: { ...sugestaoDeCriar, fornecedorId: typeof filtros.fornecedor === "number" ? filtros.fornecedor : null } })}>
                  <Icone nome="mais" />
                  {T.aba.criarDaBusca(nomeDoRascunho(sugestaoDeCriar))}
                </Botao>
              )}
              <Botao variante="secundario" onClick={limpar}>
                {T.aba.limpar}
              </Botao>
            </span>
          )
        }
      >
        {modelos.length > 0 && erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {celular ? (
          <CartoesDaLista
            rotulo={T.lista.rotulo}
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(m) => m.id}
            propsDaLinha={propsDaLinha}
            cartao={(m) => (
              <CartaoQueAbre titulo={<Realce texto={nomeDe(m)} termo={termo} />} rotulo={T.cartao.editar(nomeDe(m))} aoAbrir={abrir && (() => abrir(m))} lado={podeGerenciar ? interruptor(m) : situacao(m)}>
                <span>{fornecedor(m)}</span>
                {uso(m)}
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo={T.lista.rotulo}
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(m) => m.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={painel?.modelo?.id ?? null}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
      {celular && podeGerenciar && !painel && <BotaoFlutuante rotulo={T.aba.nova} aoClicar={abrirNova} />}

      {painel && (
        <PainelDoModelo
          catalogo={catalogo}
          inicio={painel}
          uso={painel.modelo ? usoPorModelo.get(painel.modelo.id) : undefined}
          aoFechar={() => setPainel(null)}
          aoSalvo={(m, criado) => {
            setPainel(null);
            const nome = nomeDoModeloParaMostrar(m);
            avisar(criado ? T.avisos.criada(nome) : m.ativo ? T.avisos.salva(nome) : T.avisos.desativada(nome));
            // O que acabou de ser gravado aparece: a visão acompanha (ativa ou desativada).
            if (!naVisao(m, visao)) setPrefs({ ...prefs, visao: m.ativo ? "ativas" : "desativadas" });
            setDestaque(m.id);
          }}
        />
      )}
      <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
    </div>
  );
}
