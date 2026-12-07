"use client";

/**
 * Tela "Adicionais" na LISTA PADRÃO (decisão 0042, parte 11a; o exemplo é Produtos):
 * - Visões: Todos, Em uso e Fora de uso (desativados), com a contagem já com a busca e o filtro.
 * - Busca sem acento no nome do grupo e dos itens; chip "Escolha" (obrigatória ou opcional).
 * - Colunas: grupo, escolha ("Opcional, até 3"), itens com preço ("grátis" quando 0), em quantos produtos ativos é
 *   usado (pela lista de produtos), situação e o interruptor "Em uso" (o mesmo Desativar/Reativar de antes,
 *   `POST /api/cadastros/adicionais { id, ativo }`, com "Desfazer"). Nada se apaga.
 * - A linha abre a gaveta (`JanelaDoGrupo`: Grupo e Produtos). Quem só vê não abre nem muda (como antes).
 * - No celular: cartões e o "+" flutuante. Colunas, visão e ordem ficam neste aparelho, por pessoa.
 * `podeGerenciar` (cadastros.gerenciar) vem da página; o servidor confere tudo de novo.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import type { GrupoDeAdicionais, Produto } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import {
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
import { AvisoComDesfazer, type AvisoRapido } from "../embalagens/AvisoComDesfazer";
import { JanelaDoGrupo } from "./JanelaDoGrupo";
import { precoDoAdicional, regraDoGrupo, TA } from "./textos";

let numeroDoAviso = 0;
const ID_DA_LISTA = "lista-de-grupos";
const VISOES = ["todos", "ativos", "inativos"] as const;
type VisaoDeGrupos = (typeof VISOES)[number];
const PADRAO: PreferenciasDaLista<VisaoDeGrupos> = { visao: "todos", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (g: GrupoDeAdicionais, v: VisaoDeGrupos) => v === "todos" || (v === "ativos" ? g.ativo : !g.ativo);

type Dados = { grupos: GrupoDeAdicionais[]; produtos: Produto[] };

function ItensDoGrupo({ g }: { g: GrupoDeAdicionais }) {
  const itens = g.itens.filter((i) => i.ativo);
  if (itens.length === 0) return <span className="lp-suave">{TA.cartao.semItens}</span>;
  return (
    <ul className="adic-itens" aria-label={TA.cartao.itens(g.nome)}>
      {itens.map((i) => (
        <li key={i.id} className="adic-itens__item">
          <span className="adic-itens__nome">{i.nome}</span>
          <span className="adic-itens__preco">
            {precoDoAdicional(i.precoCentavos)}
            {i.precoDeliveryCentavos !== null && i.precoDeliveryCentavos !== i.precoCentavos && (
              <span className="adic-itens__extra"> ({TA.cartao.delivery(precoDoAdicional(i.precoDeliveryCentavos))})</span>
            )}
            {i.maximoPorItem > 1 && <span className="adic-itens__extra">, {TA.cartao.vezes(i.maximoPorItem)}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ListaDeGrupos({ podeGerenciar, usuarioId }: { podeGerenciar: boolean; usuarioId: number }) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [janela, setJanela] = useState<{ grupo?: GrupoDeAdicionais } | null>(null);
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [busca, setBusca] = useState("");
  const [escolha, setEscolha] = useState("");
  const [mudando, setMudando] = useState<number | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`adicionais.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const avisar = useCallback((texto: string, extra: Partial<AvisoRapido> = {}) => setAviso({ id: ++numeroDoAviso, texto, ...extra }), []);

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const [g, p] = await Promise.all([chamar<GrupoDeAdicionais[]>("/api/cadastros/adicionais"), chamar<Produto[]>("/api/cadastros/produtos")]);
    if (!vivo()) return;
    if (g.ok && g.dados && p.ok && p.dados) {
      setDados({ grupos: g.dados, produtos: p.dados });
      setErro("");
    } else setErro([g, p].find((r) => !r.ok || !r.dados)!.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  const grupos = dados?.grupos ?? [];
  const produtosCom = (id: number) => (dados?.produtos ?? []).filter((p) => p.ativo && p.gruposAdicionais.includes(id));
  const usadoEm = (id: number) => produtosCom(id).length;

  async function mudarAtivo(g: GrupoDeAdicionais, ativo: boolean, desfazendo = false) {
    setErroAcao("");
    setMudando(g.id);
    const r = await chamar<GrupoDeAdicionais>("/api/cadastros/adicionais", "POST", { id: g.id, ativo });
    setMudando(null);
    if (!r.ok) return setErroAcao(r.mensagem);
    await recarregar();
    if (desfazendo) return avisar(TA.avisos.desfeito(g.nome));
    if (ativo) return avisar(TA.avisos.reativado(g.nome));
    avisar(TA.avisos.desativado(g.nome), { desfazer: () => void mudarAtivo(g, true, true), focar: true });
  }

  // Filtro e busca entram nas contagens das visões.
  const filtrados = grupos.filter(
    (g) =>
      (!escolha || (escolha === "obrigatoria" ? g.minimo > 0 : g.minimo === 0)) &&
      achaNaBusca(busca, g.nome, ...g.itens.filter((i) => i.ativo).map((i) => i.nome)),
  );
  const visao = prefs.visao;
  const naAba = filtrados.filter((g) => naVisao(g, visao));
  const abrir = podeGerenciar ? (g: GrupoDeAdicionais) => setJanela({ grupo: g }) : undefined;

  const regra = (g: GrupoDeAdicionais) => (
    <span className="lp-suave" data-testid="regra-do-grupo">
      {regraDoGrupo(g.minimo, g.maximo)}
    </span>
  );
  const uso = (g: GrupoDeAdicionais) => <span data-testid="uso-do-grupo">{TA.cartao.usadoEm(usadoEm(g.id))}</span>;
  const situacao = (g: GrupoDeAdicionais) => <SeloDeSituacao situacao={g.ativo ? "ok" : "inativo"}>{g.ativo ? TA.lista.emUso : TA.lista.foraDeUso}</SeloDeSituacao>;
  const interruptor = (g: GrupoDeAdicionais) => (
    <Interruptor ligado={g.ativo} rotulo={TA.lista.interruptor(g.nome)} ocupado={mudando === g.id} aoMudar={podeGerenciar ? (v) => void mudarAtivo(g, v) : undefined} testid="ativo-do-grupo" />
  );

  const todasAsColunas: ColunaDaLista<GrupoDeAdicionais>[] = [
    {
      id: "grupo",
      titulo: TA.lista.colGrupo,
      fixa: true,
      celula: (g) => <NomeQueAbre nome={g.nome} rotulo={TA.cartao.editar(g.nome)} aoAbrir={abrir && (() => abrir(g))} detalhe={TA.lista.nItens(g.itens.filter((i) => i.ativo).length)} />,
      ordenar: (g) => g.nome,
    },
    { id: "regra", titulo: TA.lista.colRegra, celula: regra, ordenar: (g) => regraDoGrupo(g.minimo, g.maximo) },
    { id: "itens", titulo: TA.lista.colItens, celula: (g) => <ItensDoGrupo g={g} /> },
    { id: "uso", titulo: TA.lista.colUso, celula: uso, ordenar: (g) => usadoEm(g.id) },
    { id: "situacao", titulo: TA.lista.colSituacao, celula: situacao, ordenar: (g) => (g.ativo ? 0 : 1) },
    ...(podeGerenciar ? [{ id: "ativo", titulo: TA.lista.colAtivo, fixa: true, alinhar: "centro", largura: "5.5rem", celula: interruptor } satisfies ColunaDaLista<GrupoDeAdicionais>] : []),
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = (g: GrupoDeAdicionais) => ({ "data-testid": `grupo-${g.nome}`, className: g.ativo ? undefined : "lp-linha--desligada" });

  const filtrando = !!(busca.trim() || escolha);
  const vazio = !dados
    ? null
    : grupos.length === 0
      ? podeGerenciar
        ? TA.pagina.nenhum
        : TA.pagina.nenhumSemPermissao
      : linhas.length === 0
        ? busca.trim()
          ? TA.pagina.nadaNaBusca(busca.trim())
          : escolha
            ? TA.pagina.nadaNosFiltros
            : TA.pagina.nadaNaVisao
        : null;
  const abrirNovo = () => setJanela({});

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo={TA.pagina.titulo}
        intro={TA.pagina.intro}
        acoes={
          <>
            <Link className="erp-botao erp-botao--secundario" href="/cadastros/produtos">
              {TA.pagina.irParaProdutos}
            </Link>
            {podeGerenciar && (
              <Botao variante={janela ? "secundario" : "primario"} onClick={abrirNovo}>
                <Icone nome="mais" />
                {TA.pagina.novo}
              </Botao>
            )}
          </>
        }
      />
      {grupos.length > 0 && (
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={TA.pagina.buscar} exemplo={TA.pagina.buscarExemplo} />
            <ChipDeFiltro
              rotulo={TA.lista.escolha}
              todosTexto={TA.lista.todasEscolhas}
              opcoes={[
                { valor: "obrigatoria", texto: TA.lista.obrigatoria },
                { valor: "opcional", texto: TA.lista.opcional },
              ]}
              valor={escolha}
              aoMudar={setEscolha}
            />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo={TA.lista.visoes}
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeGrupos })}
            visoes={VISOES.map((v) => ({ id: v, nome: TA.lista.visao[v], contagem: filtrados.filter((g) => naVisao(g, v)).length }))}
          />
        </>
      )}
      <div aria-live="polite">{erroAcao && <Aviso tipo="perigo">{erroAcao}</Aviso>}</div>
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!dados && !erro}
        erro={erro}
        textoCarregando={TA.pagina.carregando}
        aoTentarDeNovo={() => void recarregar()}
        vazio={vazio}
        acao={
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setEscolha("");
              }}
            >
              {TA.pagina.limparFiltros}
            </Botao>
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo={TA.lista.rotuloTabela}
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(g) => g.id}
            propsDaLinha={propsDaLinha}
            cartao={(g) => (
              <CartaoQueAbre titulo={g.nome} rotulo={TA.cartao.editar(g.nome)} aoAbrir={abrir && (() => abrir(g))} lado={podeGerenciar ? interruptor(g) : situacao(g)}>
                {regra(g)}
                <ItensDoGrupo g={g} />
                {uso(g)}
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo={TA.lista.rotuloTabela}
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(g) => g.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={janela?.grupo?.id ?? null}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
      {celular && podeGerenciar && !janela && <BotaoFlutuante rotulo={TA.pagina.novo} aoClicar={abrirNovo} />}
      {janela && (
        <JanelaDoGrupo
          grupo={janela.grupo}
          produtos={janela.grupo ? produtosCom(janela.grupo.id) : []}
          aoFechar={() => setJanela(null)}
          aoSalvo={(g, criado) => {
            setJanela(null);
            setBusca("");
            setEscolha("");
            void recarregar();
            avisar(criado ? TA.avisos.criado(g.nome) : TA.avisos.salvo(g.nome));
          }}
        />
      )}
      <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
    </div>
  );
}
