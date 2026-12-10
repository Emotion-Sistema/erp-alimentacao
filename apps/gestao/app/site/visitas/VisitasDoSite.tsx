"use client";

/**
 * Visitas do site (E25.7, decisão 0056), no visual Balcão (decisão 0042): o período (7, 30 ou 90 dias) e as tabelas do
 * que a medição própria somou. Sem gráfico e sem dado de pessoa nenhuma: só contagens.
 */
import { useCallback, useEffect, useState } from "react";
import type { MedicaoDoSite } from "@erp/dominio";
import { chamar } from "../../chamar";
import { Abas } from "../../estoque/Abas";
import { EstadoDaLista, TabelaPadrao, TopoDaLista, type ColunaDaLista } from "../../lista-padrao";

type Periodo = "7" | "30" | "90";
const numero = new Intl.NumberFormat("pt-BR");
const dataBr = (d: string) => d.split("-").reverse().join("/");
const diaCurto = (d: string) => {
  const nome = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`)).replace(".", "");
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}, ${d.slice(8, 10)}/${d.slice(5, 7)}`;
};

function Tabela<T>({ titulo, id, colunas, linhas, chave, vazio }: { titulo: string; id: string; colunas: ColunaDaLista<T>[]; linhas: T[]; chave: (x: T) => string; vazio: string }) {
  return (
    <section className="cms-grupo" aria-labelledby={`${id}-titulo`} data-testid={id}>
      <h2 id={`${id}-titulo`} className="cms-subtitulo">
        {titulo}
      </h2>
      {linhas.length ? (
        <div className="lp-lista">
          <TabelaPadrao rotulo={titulo} id={id} colunas={colunas} linhas={linhas} chave={chave} ordem={null} aoOrdenar={() => undefined} />
        </div>
      ) : (
        <p className="hor-vazio">{vazio}</p>
      )}
    </section>
  );
}

export function VisitasDoSite() {
  const [periodo, setPeriodo] = useState<Periodo>("30");
  const [dados, setDados] = useState<MedicaoDoSite | null>(null);
  const [erro, setErro] = useState("");

  const carregar = useCallback(async (p: Periodo, vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<MedicaoDoSite>(`/api/site/visitas?dias=${p}`);
    if (!vivo()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(periodo, () => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar, periodo]);

  const cliquesWhatsapp = dados?.cliques.find((c) => c.alvo === "whatsapp")?.cliques ?? 0;
  return (
    <div className="hor-tela lp-tela cms-tela" data-testid="visitas-do-site">
      <TopoDaLista
        titulo="Visitas do site"
        intro="Medição própria do site: sem cookies, sem serviço de fora e sem guardar dado de ninguém (só contagens por dia). Quem pede para não ser acompanhado no navegador não é contado; robôs também não."
      />
      <Abas
        rotulo="Período"
        abas={[
          { valor: "7", texto: "7 dias" },
          { valor: "30", texto: "30 dias" },
          { valor: "90", texto: "90 dias" },
        ]}
        atual={periodo}
        aoTrocar={(p) => setPeriodo(p as Periodo)}
      >
        <EstadoDaLista id="medicao" carregando={!dados && !erro} erro={erro} vazio={null} textoCarregando="Somando as visitas..." aoTentarDeNovo={() => void carregar(periodo)}>
          {dados && (
            <div className="lp-tela">
              <p className="cms-nota" data-testid="resumo-das-visitas">
                De {dataBr(dados.de)} a {dataBr(dados.ate)}: {numero.format(dados.visitas)} {dados.visitas === 1 ? "visita" : "visitas"}, {numero.format(cliquesWhatsapp)}{" "}
                {cliquesWhatsapp === 1 ? "toque" : "toques"} no WhatsApp e {numero.format(dados.orcamentos.total)} {dados.orcamentos.total === 1 ? "pedido" : "pedidos"} de orçamento pelo site. Hoje conta até agora
                (o site grava a cada minuto).
              </p>
              <Tabela
                titulo="Páginas mais vistas"
                id="paginas-mais-vistas"
                linhas={dados.paginas}
                chave={(x) => x.caminho}
                vazio="Nenhuma visita contada no período."
                colunas={[
                  { id: "pagina", titulo: "Página", fixa: true, celula: (x) => <span>{x.caminho}</span> },
                  { id: "visitas", titulo: "Visitas", celula: (x) => <span className="lp-numero">{numero.format(x.visitas)}</span> },
                ]}
              />
              <Tabela
                titulo="De onde vieram"
                id="de-onde-vieram"
                linhas={dados.origens}
                chave={(x) => x.origem}
                vazio="Nenhuma visita contada no período."
                colunas={[
                  { id: "origem", titulo: "Origem", fixa: true, celula: (x) => <span>{x.nome}</span> },
                  { id: "visitas", titulo: "Visitas", celula: (x) => <span className="lp-numero">{numero.format(x.visitas)}</span> },
                ]}
              />
              <Tabela
                titulo="Toques nos contatos"
                id="toques-nos-contatos"
                linhas={dados.cliques}
                chave={(x) => x.alvo}
                vazio="Nenhum toque em WhatsApp, Instagram, mapa, e-mail ou telefone no período."
                colunas={[
                  { id: "alvo", titulo: "Onde tocou", fixa: true, celula: (x) => <span>{x.nome}</span> },
                  { id: "cliques", titulo: "Toques", celula: (x) => <span className="lp-numero">{numero.format(x.cliques)}</span> },
                ]}
              />
              <Tabela
                titulo="Pedidos de orçamento pelo site"
                id="orcamentos-pelo-site"
                linhas={dados.orcamentos.porServico}
                chave={(x) => x.servico}
                vazio="Nenhum pedido de orçamento no período."
                colunas={[
                  { id: "servico", titulo: "Serviço", fixa: true, celula: (x) => <span>{x.nome}</span> },
                  { id: "pedidos", titulo: "Pedidos", celula: (x) => <span className="lp-numero">{numero.format(x.pedidos)}</span> },
                ]}
              />
              <Tabela
                titulo="Visitas por dia"
                id="visitas-por-dia"
                linhas={[...dados.porDia].reverse()}
                chave={(x) => x.dia}
                vazio="Nenhum dia no período."
                colunas={[
                  { id: "dia", titulo: "Dia", fixa: true, celula: (x) => <span>{diaCurto(x.dia)}</span> },
                  { id: "visitas", titulo: "Visitas", celula: (x) => <span className="lp-numero">{numero.format(x.visitas)}</span> },
                ]}
              />
            </div>
          )}
        </EstadoDaLista>
      </Abas>
    </div>
  );
}
