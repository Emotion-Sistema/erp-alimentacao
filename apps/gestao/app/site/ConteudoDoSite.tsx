"use client";

/**
 * Conteúdo do site (E25.4, decisão 0052) na LISTA PADRÃO (decisão 0042): as páginas do site com a situação de cada uma
 * (no ar, rascunho, esperando publicação, agendada, fora do ar) e a aba Fotos (a biblioteca). A linha abre a página
 * para editar (/site/<chave>). "Nova página" (página livre) abre a gaveta com o título e o endereço.
 * O servidor confere tudo de novo: site.editar para ver e gravar; site.publicar para publicar.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { enderecoSugerido, NOME_DA_SITUACAO_DA_PAGINA, SITUACOES_DA_PAGINA, type SituacaoDaPagina } from "@erp/dominio/site-cms";
import type { PaginaDoSiteNaLista } from "@erp/dominio";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, Campo } from "../Campo";
import { Abas } from "../estoque/Abas";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";
import { BibliotecaDeFotos } from "./BibliotecaDeFotos";

const VISOES = ["todas", ...SITUACOES_DA_PAGINA] as const;
type VisaoDoSite = (typeof VISOES)[number];
const PADRAO: PreferenciasDaLista<VisaoDoSite> = { visao: "todas", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const NOME_DA_VISAO: Record<VisaoDoSite, string> = {
  todas: "Todas",
  no_ar: "No ar",
  rascunho: "Com rascunho",
  esperando: "Esperando publicação",
  agendada: "Agendadas",
  fora_do_ar: "Fora do ar",
};
/** Situação com a palavra: esperando e rascunho pedem atenção; agendada é informação; fora do ar, cinza. */
export const COR_DA_SITUACAO: Record<SituacaoDaPagina, "ok" | "atencao" | "info" | "inativo"> = {
  no_ar: "ok",
  rascunho: "atencao",
  esperando: "atencao",
  agendada: "info",
  fora_do_ar: "inativo",
};
const naVisao = (p: PaginaDoSiteNaLista, v: VisaoDoSite) => v === "todas" || p.situacao === v || (v === "rascunho" && p.temRascunho);

export function SelosDaPagina({ p }: { p: Pick<PaginaDoSiteNaLista, "situacao" | "provisorias" | "agendada"> }) {
  return (
    <span className="cad-selos">
      <SeloDeSituacao situacao={COR_DA_SITUACAO[p.situacao]}>
        {p.situacao === "agendada" && p.agendada ? `${p.agendada.acao === "tirar" ? "Sai do ar" : "Entra no ar"} ${formatarDataHora(p.agendada.entraEm)}` : NOME_DA_SITUACAO_DA_PAGINA[p.situacao]}
      </SeloDeSituacao>
      {p.provisorias > 0 && <SeloDeSituacao situacao="info">{p.provisorias === 1 ? "1 parte provisória" : `${p.provisorias} partes provisórias`}</SeloDeSituacao>}
    </span>
  );
}

type Props = { usuarioId: number; abaInicial: "paginas" | "fotos"; podePublicar: boolean };

export function ConteudoDoSite({ usuarioId, abaInicial, podePublicar }: Props) {
  const router = useRouter();
  const [aba, setAba] = useState(abaInicial);
  const [lista, setLista] = useState<PaginaDoSiteNaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [nova, setNova] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`site.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<PaginaDoSiteNaLista[]>("/api/site/paginas");
    if (!vivo()) return;
    if (r.ok && r.dados) setLista(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  function trocarAba(a: "paginas" | "fotos") {
    setAba(a);
    try {
      const url = new URL(window.location.href);
      if (a === "fotos") url.searchParams.set("aba", "fotos");
      else url.searchParams.delete("aba");
      window.history.replaceState(null, "", url);
    } catch {
      /* sem history: só não lembra no endereço */
    }
  }

  const abrir = (p: PaginaDoSiteNaLista) => router.push(`/site/${p.chave}`);
  const todas = lista ?? [];
  const filtradas = todas.filter((p) => achaNaBusca(busca, p.nome, p.endereco ?? ""));
  const naAba = filtradas.filter((p) => naVisao(p, visao));
  const colunas: ColunaDaLista<PaginaDoSiteNaLista>[] = [
    {
      id: "pagina",
      titulo: "Página",
      fixa: true,
      celula: (p) => <NomeQueAbre nome={p.nome} rotulo={`Abrir a página ${p.nome}`} aoAbrir={() => abrir(p)} detalhe={p.endereco ?? "Topo, rodapé e contatos de todas as páginas"} />,
      ordenar: (p) => p.nome,
    },
    { id: "situacao", titulo: "Situação", celula: (p) => <SelosDaPagina p={p} />, ordenar: (p) => SITUACOES_DA_PAGINA.indexOf(p.situacao) },
    { id: "noar", titulo: "No ar", celula: (p) => <span className="lp-numero">{p.noAr ? `Versão ${p.noAr.versao}` : "—"}</span>, ordenar: (p) => p.noAr?.versao ?? 0 },
    {
      id: "mudanca",
      titulo: "Última mudança",
      celula: (p) => (
        <span className="lp-nome__texto">
          <span className="lp-numero">{formatarDataHora(p.maisNova.em)}</span>
          <span className="lp-suave">{p.maisNova.por ?? "Conteúdo inicial"}</span>
        </span>
      ),
      ordenar: (p) => p.maisNova.em,
    },
  ];
  const linhas = ordenarLinhas(naAba, colunas, prefs.ordem);
  const contagem = (v: VisaoDoSite) => (lista ? filtradas.filter((p) => naVisao(p, v)).length : undefined);
  const vazio = !lista ? null : linhas.length === 0 ? (busca.trim() ? `Nada encontrado para "${busca.trim()}".` : `Nenhuma página em "${NOME_DA_VISAO[visao]}".`) : null;

  return (
    <div className="hor-tela lp-tela cms-tela" data-testid="conteudo-do-site">
      <TopoDaLista
        titulo="Conteúdo do site"
        intro={
          podePublicar
            ? "Textos, fotos e páginas do site. Mude, veja a prévia no celular e no computador e publique ou agende."
            : "Textos, fotos e páginas do site. Mude, veja a prévia e peça a publicação: um sócio ou o administrador publica."
        }
        acoes={
          aba === "paginas" ? (
            <Botao variante={nova ? "secundario" : "primario"} onClick={() => setNova(true)}>
              <Icone nome="mais" />
              Nova página
            </Botao>
          ) : undefined
        }
      />
      <Abas
        rotulo="Partes da tela Conteúdo do site"
        abas={[
          { valor: "paginas", texto: "Páginas" },
          { valor: "fotos", texto: "Fotos" },
        ]}
        atual={aba}
        aoTrocar={trocarAba}
      >
        {aba === "fotos" ? (
          <BibliotecaDeFotos />
        ) : (
          <div className="lp-tela">
            {todas.length > 0 && (
              <>
                <BarraDaLista>
                  <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar página" exemplo="Buscar, ex.: visite" />
                </BarraDaLista>
                <AbasDeVisoes
                  rotulo="Visões das páginas"
                  visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: contagem(v) }))}
                  atual={visao}
                  aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDoSite })}
                  controla="lista-do-site"
                />
              </>
            )}
            <EstadoDaLista id="lista-do-site" carregando={!lista && !erro} erro={erro} vazio={vazio} textoCarregando="Carregando as páginas do site..." aoTentarDeNovo={() => void carregar()}>
              <div className="lp-lista">
                {celular ? (
                  <CartoesDaLista
                    rotulo="Páginas do site"
                    id="lista-do-site"
                    linhas={linhas}
                    chave={(p) => p.chave}
                    cartao={(p) => (
                      <CartaoQueAbre titulo={p.nome} rotulo={`Abrir a página ${p.nome}`} aoAbrir={() => abrir(p)}>
                        <span className="lp-suave">{p.endereco ?? "Topo, rodapé e contatos"}</span>
                        <SelosDaPagina p={p} />
                      </CartaoQueAbre>
                    )}
                    propsDaLinha={(p) => ({ "data-testid": `pagina-${p.chave}` })}
                  />
                ) : (
                  <TabelaPadrao
                    rotulo="Páginas do site"
                    id="lista-do-site"
                    colunas={colunas}
                    linhas={linhas}
                    chave={(p) => p.chave}
                    ordem={prefs.ordem}
                    aoOrdenar={(ordem) => setPrefs({ ...prefs, ordem })}
                    aoAbrir={abrir}
                    propsDaLinha={(p) => ({ "data-testid": `pagina-${p.chave}` })}
                  />
                )}
              </div>
            </EstadoDaLista>
            {celular && <BotaoFlutuante rotulo="Nova página" aoClicar={() => setNova(true)} />}
          </div>
        )}
      </Abas>
      {nova && (
        <GavetaDaNovaPagina
          enviando={enviando}
          aoFechar={() => setNova(false)}
          aoCriar={async (titulo, endereco) => {
            setEnviando(true);
            const r = await chamar<{ chave: string }>("/api/site/paginas", "POST", { titulo, endereco });
            setEnviando(false);
            if (r.ok && r.dados) {
              router.push(`/site/${r.dados.chave}`);
              return "";
            }
            return r.mensagem;
          }}
        />
      )}
    </div>
  );
}

function RodapeDaNova({ enviando }: { enviando: boolean }) {
  const pedirFechar = usarPedirFechar();
  return (
    <>
      <Botao variante="secundario" onClick={pedirFechar}>
        Cancelar
      </Botao>
      <Botao type="submit" form="nova-pagina-do-site" disabled={enviando}>
        {enviando ? "Criando..." : "Criar e editar"}
      </Botao>
    </>
  );
}

/** Gaveta "Nova página": título e endereço (sugerido pelo título; não muda depois). A página nasce fora do ar. */
function GavetaDaNovaPagina({ enviando, aoFechar, aoCriar }: { enviando: boolean; aoFechar: () => void; aoCriar: (titulo: string, endereco: string) => Promise<string> }) {
  const [titulo, setTitulo] = useState("");
  const [endereco, setEndereco] = useState("");
  const [mexeuNoEndereco, setMexeuNoEndereco] = useState(false);
  const [sujo, setSujo] = useState(false);
  const [erro, setErro] = useState("");
  const enderecoFinal = mexeuNoEndereco ? endereco : titulo.trim() ? enderecoSugerido(titulo) : "";
  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(await aoCriar(titulo, enderecoFinal));
  }
  return (
    <JanelaModal titulo="Nova página do site" className="lp-gaveta" sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} rodape={<RodapeDaNova enviando={enviando} />} data-testid="gaveta-nova-pagina">
      <form id="nova-pagina-do-site" onSubmit={(e) => void enviar(e)} className="cms-form">
        <p className="cms-nota">Uma página livre para um evento, uma campanha ou um aviso, montada com blocos. Ela nasce fora do ar: você monta, vê a prévia e publica.</p>
        <AjudaRecolhida>
          <Campo
            rotulo="Título da página"
            value={titulo}
            maxLength={80}
            required
            onChange={(e) => setTitulo(e.target.value)}
            explicacao="O título grande da página e o nome dela na lista."
            exemplo="Festival do hambúrguer"
          />
          <Campo
            rotulo="Endereço no site"
            value={enderecoFinal}
            maxLength={61}
            required
            onChange={(e) => {
              setMexeuNoEndereco(true);
              setEndereco(e.target.value);
            }}
            explicacao='Começa com "/" e usa só letras minúsculas sem acento, números e "-". Não muda depois de criado (o link compartilhado não quebra).'
            exemplo="/festival-do-hamburguer"
          />
        </AjudaRecolhida>
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      </form>
    </JanelaModal>
  );
}
