"use client";

/**
 * Aba "Fichas" na LISTA PADRÃO (decisão 0042, parte 5; o exemplo das peças é Produtos).
 * - Visões: Todas, Sem custo ou incompletas (sem `custos.ver`: Incompletas), Custo acima do limite (só quem vê
 *   custo), Alergênicos em conferência e Desativadas ou fora do cardápio. A regra de cada uma está no domínio
 *   (`fichaNaVisao`, `@erp/dominio/fichas`), testada contra o banco.
 * - Filtro: Tipo. Busca pelo nome. Colunas: ficha, tipo, situação, versão, alergênicos, custo da porção e margem na
 *   loja e no delivery (custo e margem só com `custos.ver`: o servidor nem manda para os outros).
 * - A linha abre a ficha (`/cadastros/fichas/[id]`), onde fica a edição com revisão antes de salvar.
 * - No celular, cartões. Visão, colunas e ordem ficam neste aparelho, por pessoa (`usarPreferenciaDaLista`).
 * Sem ação em massa: não existe gravação de várias fichas de uma vez (fora a importação de planilha).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Botao, SeloDeSituacao } from "@erp/interface";
import type { ResumoDaFicha } from "@erp/dominio";
import {
  contarVisoesDeFichas,
  fichaForaDeUso,
  fichaNaVisao,
  NOME_DO_TIPO_DE_FICHA,
  nomeDaVisaoDeFichas,
  TIPOS_DE_FICHA,
  VISOES_DE_FICHAS,
  visoesDeFichas,
  type VisaoDeFichas,
} from "@erp/dominio/fichas";
import { margemPb, seloDaMargem } from "@erp/dominio/lista-de-produtos";
import {
  AbasDeVisoes,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  type ColunaDaLista,
  type Ordem,
} from "../../lista-padrao";
import { SelosDeAlergenicos } from "./AlergenicosDaFicha";
import { quando, textoDoCusto } from "./contas";
import { TF } from "./textos";

const L = TF.lista;
const POR_PAGINA = 50;
const ID_DA_LISTA = "lista-de-fichas";

type Preferencias = { visao: VisaoDeFichas; escondidas: string[]; ordem: Ordem };
const PADRAO: Preferencias = { visao: "todas", escondidas: ["alergenicos", "margemDelivery", "atualizada"], ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const visao = VISOES_DE_FICHAS.includes(x.visao as VisaoDeFichas) ? (x.visao as VisaoDeFichas) : "todas";
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : PADRAO.escondidas;
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { visao, escondidas, ordem };
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

/** Situação com a palavra (decisão 0042): Completa, Incompleta (n pendências), Desativada ou Fora do cardápio. */
export function SituacaoDaFicha({ f }: { f: ResumoDaFicha }) {
  if (!f.ativo) return <SeloDeSituacao situacao="inativo" data-testid="situacao-da-ficha">{TF.cartao.desativada}</SeloDeSituacao>;
  if (f.foraDoCardapio) return <SeloDeSituacao situacao="inativo" data-testid="situacao-da-ficha">{TF.cartao.foraDoCardapio}</SeloDeSituacao>;
  return f.completa ? (
    <SeloDeSituacao situacao="ok" data-testid="situacao-da-ficha">
      {TF.cartao.completa}
    </SeloDeSituacao>
  ) : (
    <SeloDeSituacao situacao="atencao" data-testid="situacao-da-ficha">
      {TF.cartao.incompleta(f.pendencias)}
    </SeloDeSituacao>
  );
}

/** Margem com a palavra ("62%, boa" ou "39%, baixa"), pela mesma regra da lista de Produtos. */
function SeloDaMargemDaFicha({ pb, parcial, limite, testid }: { pb: number | null; parcial: boolean; limite: number | null; testid: string }) {
  const s = pb === null || limite === null ? null : seloDaMargem({ custoCentavos: null, custoParcial: parcial, custoPb: pb }, limite);
  if (!s) return <span className="fl-sem">—</span>;
  return (
    <SeloDeSituacao situacao={s.situacao} data-testid={testid} data-acima={pb !== null && limite !== null && pb > limite ? "sim" : "nao"}>
      {s.texto}
    </SeloDeSituacao>
  );
}

/** Custo da porção (ou de 1 un do preparo); preparo em g ou ml não mostra (o centavo por grama não diz nada). */
function CustoDaLinha({ f }: { f: ResumoDaFicha }) {
  if (f.custoCentavos === null || (f.tipo === "preparo" && f.unidadeRendimento !== "un"))
    return (
      <span className="fl-sem" title={L.semCustoTitulo}>
        —
      </span>
    );
  return (
    <span className="fl-numero" data-testid="custo-da-ficha">
      {textoDoCusto(f.custoCentavos)}
      {f.custoParcial && (
        <span className="fl-asterisco" title={L.custoParcial} aria-label={L.custoParcial}>
          *
        </span>
      )}
    </span>
  );
}

export function ListaDeFichas({
  fichas,
  limiteCustoPb,
  podeVerCusto,
  usuarioId,
  visaoInicial,
}: {
  fichas: ResumoDaFicha[];
  /** Nulo para quem não vê custo (o servidor não manda o limite). */
  limiteCustoPb: number | null;
  podeVerCusto: boolean;
  usuarioId: number;
  /** Do endereço (`?situacao=alergenicos`): vale só ao abrir, sem mudar a preferência guardada. */
  visaoInicial?: VisaoDeFichas;
}) {
  const router = useRouter();
  const celular = usarCelular();
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`fichas.${usuarioId}`, PADRAO, validarPreferencias);
  const [visaoDoEndereco, setVisaoDoEndereco] = useState(visaoInicial);
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState("");
  const [pagina, setPagina] = useState(1);

  const visoes = visoesDeFichas(podeVerCusto);
  const pedida = visaoDoEndereco ?? prefs.visao;
  const visao: VisaoDeFichas = visoes.includes(pedida) ? pedida : "todas";
  const escolherVisao = (v: VisaoDeFichas) => {
    setVisaoDoEndereco(undefined);
    setPrefs({ ...prefs, visao: v });
  };

  // As fichas em uso primeiro; as desativadas e fora do cardápio no fim (a ordem do painel dentro de cada parte).
  const emOrdem = [...fichas.filter((f) => !fichaForaDeUso(f)), ...fichas.filter(fichaForaDeUso)];
  const termo = semAcento(busca.trim());
  const filtradas = emOrdem.filter((f) => (!tipo || f.tipo === tipo) && (!termo || semAcento(f.nome).includes(termo)));
  const contagens = contarVisoesDeFichas(filtradas, limiteCustoPb, podeVerCusto);
  const naAba = filtradas.filter((f) => fichaNaVisao(f, visao, limiteCustoPb, podeVerCusto));

  const chaveDoFiltro = `${visao}|${tipo}|${termo}`;
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
  }

  const abrir = (f: ResumoDaFicha) => router.push(`/cadastros/fichas/${f.id}`);
  const nomeDaFicha = (f: ResumoDaFicha) => (
    <Link href={`/cadastros/fichas/${f.id}`} className="fl-nome" aria-label={L.abrir(f.nome)}>
      {f.nome}
    </Link>
  );

  const todasAsColunas: ColunaDaLista<ResumoDaFicha>[] = [
    { id: "ficha", titulo: L.colFicha, fixa: true, celula: nomeDaFicha, ordenar: (f) => f.nome },
    { id: "tipo", titulo: L.colTipo, celula: (f) => <span className="fl-suave">{NOME_DO_TIPO_DE_FICHA[f.tipo]}</span>, ordenar: (f) => NOME_DO_TIPO_DE_FICHA[f.tipo] },
    { id: "situacao", titulo: L.colSituacao, celula: (f) => <SituacaoDaFicha f={f} />, ordenar: (f) => (fichaForaDeUso(f) ? 2 : f.completa ? 0 : 1) },
    {
      id: "versao",
      titulo: L.colVersao,
      largura: "7rem",
      celula: (f) => (
        <span className="fl-suave" data-testid="versao-da-ficha">
          {f.versao === null ? TF.cartao.semReceita : TF.cartao.versao(f.versao)}
        </span>
      ),
      ordenar: (f) => f.versao,
    },
    { id: "atualizada", titulo: L.colAtualizada, escondidaPorPadrao: true, celula: (f) => <span className="fl-suave fl-numero">{f.atualizadaEm ? quando(f.atualizadaEm) : "—"}</span>, ordenar: (f) => f.atualizadaEm },
    {
      id: "alergenicos",
      titulo: L.colAlergenicos,
      escondidaPorPadrao: true,
      celula: (f) => <SelosDeAlergenicos alergenicos={f.alergenicos} compacto />,
      ordenar: (f) => (f.alergenicos.situacao === "em_conferencia" ? 0 : 1),
    },
    ...(podeVerCusto
      ? ([
          { id: "custo", titulo: L.colCusto, alinhar: "fim", celula: (f) => <CustoDaLinha f={f} />, ordenar: (f) => (f.tipo === "preparo" && f.unidadeRendimento !== "un" ? null : f.custoCentavos) },
          {
            id: "margem",
            titulo: L.colMargem,
            celula: (f) => <SeloDaMargemDaFicha pb={f.custoPbLoja} parcial={f.custoParcial} limite={limiteCustoPb} testid="margem-loja" />,
            ordenar: (f) => margemPb(f.custoPbLoja),
          },
          {
            id: "margemDelivery",
            titulo: L.colMargemDelivery,
            escondidaPorPadrao: true,
            celula: (f) => <SeloDaMargemDaFicha pb={f.custoPbDelivery} parcial={f.custoParcial} limite={limiteCustoPb} testid="margem-delivery" />,
            ordenar: (f) => margemPb(f.custoPbDelivery),
          },
        ] satisfies ColunaDaLista<ResumoDaFicha>[])
      : []),
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenadas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const paginas = Math.max(1, Math.ceil(ordenadas.length / POR_PAGINA));
  const paginaValida = Math.min(pagina, paginas);
  const daPagina = celular ? ordenadas : ordenadas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (f: ResumoDaFicha) => ({ "data-testid": `ficha-${f.nome}`, className: fichaForaDeUso(f) ? "fl-linha--fora" : undefined });

  const filtrando = !!(tipo || termo);
  const vazio =
    fichas.length === 0 ? TF.filtros.nenhumaCadastrada : ordenadas.length === 0 ? (termo ? L.nadaNaBusca(busca.trim()) : filtrando ? L.nadaNosFiltros : L.nadaNaVisao) : null;

  return (
    <div className="lp-tela">
      {fichas.length > 0 && (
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo={TF.filtros.busca} exemplo={L.buscaExemplo} />
            <ChipDeFiltro rotulo={L.tipo} todosTexto={L.todosTipos} opcoes={TIPOS_DE_FICHA.map((t) => ({ valor: t, texto: NOME_DO_TIPO_DE_FICHA[t] }))} valor={tipo} aoMudar={setTipo} />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo={L.visoes}
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => escolherVisao(v as VisaoDeFichas)}
            visoes={visoes.map((v) => ({ id: v, nome: nomeDaVisaoDeFichas(v, podeVerCusto), contagem: contagens[v] }))}
          />
        </>
      )}
      <EstadoDaLista
        carregando={false}
        erro=""
        textoCarregando={TF.pagina.carregando}
        vazio={vazio}
        acao={
          fichas.length > 0 &&
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setTipo("");
                setBusca("");
              }}
            >
              {L.limparFiltros}
            </Botao>
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo={L.rotuloCartoes}
            id={ID_DA_LISTA}
            linhas={daPagina}
            chave={(f) => f.id}
            propsDaLinha={propsDaLinha}
            cartao={(f) => {
              const s = podeVerCusto && f.custoPbLoja !== null ? seloDaMargem({ custoCentavos: f.custoCentavos, custoParcial: f.custoParcial, custoPb: f.custoPbLoja }, limiteCustoPb ?? undefined) : null;
              return (
                <Link href={`/cadastros/fichas/${f.id}`} className="fl-cartao" aria-label={L.abrir(f.nome)}>
                  <strong className="fl-cartao__nome">{f.nome}</strong>
                  <span className="fl-suave">
                    {NOME_DO_TIPO_DE_FICHA[f.tipo]}, {f.versao === null ? TF.cartao.semReceita.toLowerCase() : TF.cartao.versao(f.versao).toLowerCase()}
                  </span>
                  <span className="fl-cartao__selos">
                    <SituacaoDaFicha f={f} />
                    {f.alergenicos.situacao === "em_conferencia" && <SeloDeSituacao situacao="atencao">{TF.alergenicos.emConferencia}</SeloDeSituacao>}
                  </span>
                  {podeVerCusto && f.custoCentavos !== null && (
                    <span className="fl-cartao__custo">
                      <CustoDaLinha f={f} />
                      {s && <SeloDeSituacao situacao={s.situacao}>{L.margem(s.texto)}</SeloDeSituacao>}
                    </span>
                  )}
                </Link>
              );
            }}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo={L.rotuloTabela}
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(f) => f.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              propsDaLinha={propsDaLinha}
            />
            <Paginacao pagina={paginaValida} total={ordenadas.length} porPagina={POR_PAGINA} nome={L.nome} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
    </div>
  );
}
