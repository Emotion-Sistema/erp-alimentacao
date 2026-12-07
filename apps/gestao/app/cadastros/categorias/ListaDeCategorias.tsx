"use client";

/**
 * Tela "Categorias" na LISTA PADRÃO (decisão 0042, parte 11a; o exemplo é Produtos):
 * - Visões: Todas, No cardápio (ativas) e Desativadas, com a contagem já com a busca.
 * - Busca sem acento no nome e na descrição. Colunas: ordem no cardápio, categoria (com a descrição), situação agora
 *   (loja e delivery), situação (Ativa ou Desativada) e o interruptor "Ativa". A ordem padrão é a do cardápio; o
 *   cabeçalho ordena por coluna. Colunas, visão e ordem ficam neste aparelho, por pessoa.
 * - O interruptor é o mesmo "Desativar/Reativar" de antes (`POST /api/cadastros/categorias { id, nome, ativo }`), com
 *   "Desfazer". Nada se apaga. A posição no cardápio continua na gaveta (Dados), como antes.
 * - A linha abre a gaveta (`JanelaDaCategoria`): Dados e Horário. Quem só vê também abre, para ler o horário.
 * - No celular: cartões e o "+" flutuante.
 * `podeGerenciar` (cadastros.gerenciar) vem da página; o horário usa `podeMudar` de /api/horarios. O servidor confere
 * tudo de novo.
 */
import { useCallback, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { NOME_DO_CANAL, textoDaSituacao } from "@erp/dominio/horarios";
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
import type { Categoria } from "../horarios/contas";
import { usarHorarios } from "../horarios/usarHorarios";
import { JanelaDaCategoria } from "./JanelaDaCategoria";
import { TC } from "./textos";

let numeroDoAviso = 0;
const ID_DA_LISTA = "lista-categorias";
const VISOES = ["todas", "ativas", "desativadas"] as const;
type VisaoDeCategorias = (typeof VISOES)[number];
const PADRAO: PreferenciasDaLista<VisaoDeCategorias> = { visao: "todas", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (c: Categoria, v: VisaoDeCategorias) => v === "todas" || (v === "ativas" ? c.ativo : !c.ativo);

export function ListaDeCategorias({ podeGerenciar, usuarioId }: { podeGerenciar: boolean; usuarioId: number }) {
  const { horarios, categorias, erro, erroDasCategorias, categoriasLidas, gravar, recarregar } = usarHorarios();
  const [janela, setJanela] = useState<{ categoria?: Categoria } | null>(null);
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [busca, setBusca] = useState("");
  const [mudando, setMudando] = useState<number | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`categorias.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const avisar = useCallback((texto: string, extra: Partial<AvisoRapido> = {}) => setAviso({ id: ++numeroDoAviso, texto, ...extra }), []);

  const ativas = categorias.filter((c) => c.ativo);
  const ordemDe = (c: Categoria) => (c.ativo ? ativas.indexOf(c) + 1 : null);

  async function mudarAtivo(c: Categoria, ativo: boolean, desfazendo = false) {
    setErroAcao("");
    setMudando(c.id);
    const r = await chamar<Categoria>("/api/cadastros/categorias", "POST", { id: c.id, nome: c.nome, ativo });
    setMudando(null);
    if (!r.ok) return setErroAcao(r.mensagem);
    await recarregar();
    if (desfazendo) return avisar(TC.avisos.desfeito(c.nome));
    if (ativo) return avisar(TC.avisos.reativada(c.nome));
    avisar(TC.avisos.desativada(c.nome), { desfazer: () => void mudarAtivo(c, true, true), focar: true });
  }

  // A busca entra nas contagens das visões.
  const achadas = categorias.filter((c) => achaNaBusca(busca, c.nome, c.descricao));
  const visao = prefs.visao;
  const naAba = achadas.filter((c) => naVisao(c, visao));
  const abrir = (c: Categoria) => setJanela({ categoria: c });
  const rotuloDe = (c: Categoria) => (podeGerenciar ? TC.lista.editar(c.nome) : TC.lista.ver(c.nome));
  const agoraDe = (c: Categoria) => horarios?.agora.categorias.find((x) => x.categoriaId === c.id);

  const selosDeAgora = (c: Categoria) => {
    const agora = agoraDe(c);
    if (!c.ativo || !agora) return <span className="lp-suave">—</span>;
    return (
      <span className="cad-selos" data-testid="situacao-da-categoria">
        {(["loja", "delivery"] as const).map((k) => (
          <SeloDeSituacao key={k} situacao={agora[k].aberta ? "ok" : "inativo"}>
            {TC.cartao.situacao(NOME_DO_CANAL[k], textoDaSituacao(agora[k], k))}
          </SeloDeSituacao>
        ))}
      </span>
    );
  };
  const situacao = (c: Categoria) => <SeloDeSituacao situacao={c.ativo ? "ok" : "inativo"}>{c.ativo ? TC.lista.ativa : TC.lista.desativada}</SeloDeSituacao>;
  const interruptor = (c: Categoria) => (
    <Interruptor ligado={c.ativo} rotulo={TC.lista.interruptor(c.nome)} ocupado={mudando === c.id} aoMudar={podeGerenciar ? (v) => void mudarAtivo(c, v) : undefined} testid="ativa-da-categoria" />
  );

  const todasAsColunas: ColunaDaLista<Categoria>[] = [
    {
      id: "ordem",
      titulo: TC.lista.colOrdem,
      largura: "6rem",
      celula: (c) => {
        const n = ordemDe(c);
        return n ? <span className="lp-numero" data-testid="ordem-da-categoria">{TC.lista.ordem(n)}</span> : <span className="lp-suave">—</span>;
      },
      ordenar: (c) => ordemDe(c),
    },
    {
      id: "categoria",
      titulo: TC.lista.colCategoria,
      fixa: true,
      celula: (c) => <NomeQueAbre nome={c.nome} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)} detalhe={c.descricao ?? TC.lista.semDescricao} />,
      ordenar: (c) => c.nome,
    },
    { id: "agora", titulo: TC.lista.colAgora, celula: selosDeAgora },
    { id: "situacao", titulo: TC.lista.colSituacao, celula: situacao, ordenar: (c) => (c.ativo ? 0 : 1) },
    ...(podeGerenciar ? [{ id: "ativa", titulo: TC.lista.colAtiva, fixa: true, alinhar: "centro", largura: "5.5rem", celula: interruptor } satisfies ColunaDaLista<Categoria>] : []),
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const propsDaLinha = (c: Categoria) => ({ "data-testid": `categoria-${c.nome}`, className: c.ativo ? undefined : "lp-linha--desligada" });

  const carregado = categoriasLidas || !!erroDasCategorias;
  const vazio = !carregado
    ? null
    : categorias.length === 0
      ? podeGerenciar
        ? TC.pagina.nenhuma
        : TC.pagina.nenhumaSemPermissao
      : linhas.length === 0
        ? busca.trim()
          ? TC.pagina.nadaNaBusca(busca.trim())
          : TC.pagina.nadaNaVisao
        : null;
  const abrirNova = () => setJanela({});

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo={TC.pagina.titulo}
        intro={TC.pagina.intro}
        acoes={
          podeGerenciar && (
            <Botao variante={janela ? "secundario" : "primario"} onClick={abrirNova}>
              <Icone nome="mais" />
              {TC.pagina.nova}
            </Botao>
          )
        }
      />
      {categorias.length > 0 && (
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={TC.pagina.buscar} exemplo={TC.pagina.buscarExemplo} />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo={TC.lista.visoes}
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDeCategorias })}
            visoes={VISOES.map((v) => ({ id: v, nome: TC.lista.visao[v], contagem: achadas.filter((c) => naVisao(c, v)).length }))}
          />
        </>
      )}
      <div aria-live="polite">{erroAcao && <Aviso tipo="perigo">{erroAcao}</Aviso>}</div>
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!carregado}
        erro={categorias.length === 0 ? erroDasCategorias || erro : ""}
        textoCarregando={TC.pagina.carregando}
        aoTentarDeNovo={() => void recarregar()}
        vazio={vazio}
        acao={
          busca.trim() && (
            <Botao variante="secundario" onClick={() => setBusca("")}>
              {TC.pagina.limparBusca}
            </Botao>
          )
        }
      >
        {/* Releitura que falhou com a lista já na tela: a lista fica, com o aviso e o "Tentar de novo". */}
        {(erroDasCategorias || erro) && (
          <div className="lp-estado" data-testid="erro-da-releitura">
            <Aviso tipo="perigo">{erroDasCategorias || erro}</Aviso>
            <Botao variante="secundario" onClick={() => void recarregar()}>
              {TC.pagina.tentarDeNovo}
            </Botao>
          </div>
        )}
        {celular ? (
          <CartoesDaLista
            rotulo={TC.lista.rotuloCartoes}
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(c) => c.id}
            propsDaLinha={propsDaLinha}
            cartao={(c) => {
              const n = ordemDe(c);
              return (
                <CartaoQueAbre titulo={c.nome} rotulo={rotuloDe(c)} aoAbrir={() => abrir(c)} lado={podeGerenciar ? interruptor(c) : situacao(c)}>
                  <span>{n ? TC.cartao.posicao(n) : TC.lista.desativada}</span>
                  {selosDeAgora(c)}
                </CartaoQueAbre>
              );
            }}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo={TC.lista.rotuloTabela}
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(c) => c.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={janela?.categoria?.id ?? null}
              propsDaLinha={propsDaLinha}
            />
          </div>
        )}
      </EstadoDaLista>
      {celular && podeGerenciar && !janela && <BotaoFlutuante rotulo={TC.pagina.nova} aoClicar={abrirNova} />}
      {janela && (
        <JanelaDaCategoria
          categoria={janela.categoria ? (categorias.find((c) => c.id === janela.categoria!.id) ?? janela.categoria) : undefined}
          itens={ativas.map((c) => ({ id: c.id, nome: c.nome }))}
          podeGerenciar={podeGerenciar}
          horarios={horarios}
          gravar={gravar}
          avisar={(t) => avisar(t)}
          aoFechar={() => setJanela(null)}
          aoSalvo={(c, criada) => {
            setJanela(null);
            setBusca("");
            void recarregar();
            avisar(criada ? TC.avisos.criada(c.nome) : TC.avisos.salva(c.nome));
          }}
        />
      )}
      <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
    </div>
  );
}
