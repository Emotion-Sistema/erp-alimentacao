"use client";

/**
 * Tela "Fichas técnicas": lê tudo de GET /api/fichas (`cadastros.ver`). Abas:
 * - Fichas: a LISTA PADRÃO (decisão 0042, parte 5; `ListaDeFichas.tsx`): busca, tipo, visões (Todas, Sem custo
 *   ou incompletas, Custo acima do limite, Alergênicos em conferência, Desativadas ou fora do cardápio), colunas.
 * - No cardápio sem ficha: produtos à venda sem ficha, com "Criar ficha" (quem gerencia).
 * - Nomes parecidos: pares de ingredientes que podem ser o mesmo.
 * - Alergênicos: o catálogo (adicionar, editar, desativar e reativar só quem gerencia).
 * - Custos (só quem vê custo): limite do alerta e custo de referência dos ingredientes.
 * `podeGerenciar` e `podeVerCusto` vêm do servidor no painel; o servidor confere tudo de novo.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { Aviso, Botao, Icone, Selo } from "@erp/interface";
import type { PainelDeFichas } from "@erp/dominio";
import type { VisaoDeFichas } from "@erp/dominio/fichas";
import { chamar } from "../../chamar";
import { BotaoExemplos } from "../../Campo";
import { EstadoDaLista, TopoDaLista } from "../../lista-padrao";
import { AvisoComDesfazer, type AvisoRapido } from "../embalagens/AvisoComDesfazer";
import { CatalogoDeAlergenicos } from "./CatalogoDeAlergenicos";
import { CustosDeReferencia } from "./CustosDeReferencia";
import { ImportarFichas } from "./ImportarFichas";
import { EditorDaFicha, type AlvoInicial } from "./EditorDaFicha";
import { ListaDeFichas } from "./ListaDeFichas";
import { TF } from "./textos";

let numeroDoAviso = 0;

type Aba = "fichas" | "sem-ficha" | "parecidos" | "alergenicos" | "custos";

export function PainelDasFichas({ usuarioId }: { usuarioId: number }) {
  const base = useId();
  const router = useRouter();
  const [painel, setPainel] = useState<PainelDeFichas | null>(null);
  const [erro, setErro] = useState("");
  const [aba, setAba] = useState<Aba>("fichas");
  const [visaoInicial, setVisaoInicial] = useState<VisaoDeFichas | undefined>(undefined);
  const [editor, setEditor] = useState<{ alvo?: AlvoInicial } | null>(null);
  const [importando, setImportando] = useState(false);
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const avisar = useCallback((texto: string) => setAviso({ id: ++numeroDoAviso, texto }), []);

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<PainelDeFichas>("/api/fichas");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setPainel(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);

  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    // "?aba=custos" (link da ficha aberta para pôr os preços que faltam).
    try {
      const pedida = new URLSearchParams(window.location.search).get("aba");
      if (pedida === "custos" || pedida === "sem-ficha" || pedida === "parecidos" || pedida === "alergenicos") setAba(pedida);
      if (new URLSearchParams(window.location.search).get("situacao") === "alergenicos") setVisaoInicial("alergenicos");
    } catch {
      /* sem endereço: fica na primeira aba */
    }
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  const abas: Aba[] = painel ? ["fichas", "sem-ficha", "parecidos", "alergenicos", ...(painel.podeVerCusto ? (["custos"] as const) : [])] : [];
  const abaVisivel: Aba = abas.includes(aba) ? aba : "fichas";
  const nomeDaAba = (a: Aba) =>
    a === "fichas"
      ? TF.pagina.aba.fichas(painel?.fichas.length ?? 0)
      : a === "sem-ficha"
        ? TF.pagina.aba.semFicha(painel?.semFicha.length ?? 0)
        : a === "parecidos"
          ? TF.pagina.aba.parecidos(painel?.nomesParecidos.length ?? 0)
          : a === "alergenicos"
            ? TF.pagina.aba.alergenicos(painel?.alergenicos.filter((x) => x.ativo).length ?? 0)
            : TF.pagina.aba.custos;

  return (
    <div className="hor-tela lp-tela fichas">
      <TopoDaLista
        titulo={TF.pagina.titulo}
        intro={TF.pagina.intro}
        acoes={
          painel?.podeGerenciar && (
            <>
              <Botao variante="secundario" onClick={() => setImportando(true)}>
                <Icone nome="documento" />
                {TF.importar.botao}
              </Botao>
              {/* Um laranja só: com a janela da ficha nova aberta, o forte é o dela. */}
              <Botao variante={editor || importando ? "secundario" : "primario"} onClick={() => setEditor({})}>
                <Icone nome="mais" />
                {TF.pagina.nova}
              </Botao>
            </>
          )
        }
      />
      {!painel && (
        <EstadoDaLista carregando={!erro} erro={erro} textoCarregando={TF.pagina.carregando} aoTentarDeNovo={() => void recarregar()} vazio={null}>
          {null}
        </EstadoDaLista>
      )}
      {painel && erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {painel && (
        <>
          {!painel.podeGerenciar && (
            <Aviso tipo="info" data-testid="so-ler">
              {TF.pagina.soLer}
            </Aviso>
          )}
          <div className="hor-abas">
            <div role="tablist" aria-label={TF.pagina.abas} className="hor-abas__lista fichas__abas">
              {abas.map((a, i) => (
                <button
                  key={a}
                  type="button"
                  role="tab"
                  id={`${base}-aba-${a}`}
                  aria-selected={abaVisivel === a}
                  aria-controls={`${base}-painel`}
                  tabIndex={abaVisivel === a ? 0 : -1}
                  className="hor-abas__aba"
                  onClick={() => setAba(a)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                    const outra = abas[(i + (e.key === "ArrowRight" ? 1 : abas.length - 1)) % abas.length]!;
                    setAba(outra);
                    document.getElementById(`${base}-aba-${outra}`)?.focus();
                  }}
                >
                  {nomeDaAba(a)}
                </button>
              ))}
            </div>
            <div role="tabpanel" id={`${base}-painel`} aria-labelledby={`${base}-aba-${abaVisivel}`} className="hor-abas__painel">
              {abaVisivel === "fichas" && (
                <ListaDeFichas fichas={painel.fichas} limiteCustoPb={painel.limiteCustoPb} podeVerCusto={painel.podeVerCusto} usuarioId={usuarioId} visaoInicial={visaoInicial} />
              )}
              {abaVisivel === "sem-ficha" && (
                <>
                  <p className="hor-secao__intro">{TF.semFicha.intro}</p>
                  {painel.semFicha.length === 0 ? (
                    <p className="hor-vazio">{TF.semFicha.nenhum}</p>
                  ) : (
                    <ul className="fichas-lista" data-testid="sem-ficha">
                      {painel.semFicha.map((p) => (
                        <li key={p.id} className="fichas-lista__item">
                          <span className="fichas-lista__nome">{p.nome}</span>
                          <Selo>{p.categoria}</Selo>
                          {painel.podeGerenciar && (
                            <Botao variante="secundario" aria-label={TF.semFicha.criarDe(p.nome)} onClick={() => setEditor({ alvo: { tipo: "produto", produtoId: p.id } })}>
                              {TF.semFicha.criar}
                            </Botao>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {abaVisivel === "parecidos" && (
                <>
                  <p className="hor-secao__intro">
                    {TF.parecidos.intro} <Link href="/cadastros">{TF.parecidos.irParaIngredientes}</Link>
                  </p>
                  {painel.nomesParecidos.length === 0 ? (
                    <p className="hor-vazio">{TF.parecidos.nenhum}</p>
                  ) : (
                    <ul className="fichas-lista" data-testid="nomes-parecidos">
                      {painel.nomesParecidos.map((p) => (
                        <li key={`${p.a.id}-${p.b.id}`} className="fichas-lista__item">
                          <span className="fichas-lista__nome">{TF.parecidos.par(p.a.nome, p.b.nome)}</span>
                          <Selo variante="alerta" icone="alerta">
                            {TF.parecidos.aviso}
                          </Selo>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
              {abaVisivel === "alergenicos" && (
                <>
                  <BotaoExemplos />
                  <CatalogoDeAlergenicos
                    catalogo={painel.alergenicos}
                    podeGerenciar={painel.podeGerenciar}
                    aoMudar={(t) => {
                      void recarregar();
                      avisar(t);
                    }}
                  />
                </>
              )}
              {abaVisivel === "custos" && (
                <>
                  <BotaoExemplos />
                  <CustosDeReferencia
                    painel={painel}
                    podeGerenciar={painel.podeGerenciar}
                    aoMudar={(t) => {
                      void recarregar();
                      avisar(t);
                    }}
                  />
                </>
              )}
            </div>
          </div>
        </>
      )}
      {editor && painel && (
        <EditorDaFicha
          painel={painel}
          alvoInicial={editor.alvo}
          aoFechar={() => setEditor(null)}
          aoSalvo={(f) => {
            setEditor(null);
            router.push(`/cadastros/fichas/${f.resumo.id}`);
          }}
        />
      )}
      {importando && (
        <ImportarFichas
          aoFechar={() => setImportando(false)}
          aoGravado={(r) => {
            setImportando(false);
            void recarregar();
            avisar(TF.importar.gravado(r.fichas.filter((f) => f.acao === "criar" || f.acao === "nova_versao").length));
          }}
        />
      )}
      <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
    </div>
  );
}
