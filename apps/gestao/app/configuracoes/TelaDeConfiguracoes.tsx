"use client";

/**
 * Configurações num lugar só (decisão 0042, parte 8; imagem aprovada `configuracoes-caixa-v1.png`). À esquerda, a
 * busca e as seções; à direita, os blocos da seção (título e explicação à esquerda, o campo à direita). No celular, uma
 * coluna só: as seções viram abas que rolam e a barra "Alterações não salvas" fica fixa embaixo.
 *
 * As seções que chegam aqui já foram filtradas no servidor pela ação da matriz de cada tela antiga
 * (`secoesDoCargo`); cada bloco grava pela rota de sempre, que confere a permissão de novo.
 *
 * Todas as seções ficam montadas (as outras escondidas): trocar de seção ou buscar não perde o que não foi salvo.
 * Mesmo assim, sair de uma seção com mudança pendente pergunta antes (Salvar e ir, Descartar e ir, Continuar
 * aqui), e sair da página também (link do menu: a mesma pergunta; fechar ou recarregar: o aviso do navegador).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Aviso, Botao, Icone } from "@erp/interface";
import type { CodigoDaSecao, CodigoDaTela, SecaoDeConfiguracoes } from "@erp/dominio/configuracoes";
import { blocoCombina, SECOES_DE_CONFIGURACOES } from "@erp/dominio/configuracoes";
import { BotaoExemplos } from "../Campo";
import { ICONES_DO_MENU } from "../icones-do-menu";
import { BuscaDaLista } from "../lista-padrao";
import { AvisoComDesfazer, type AvisoRapido } from "../pecas/AvisoComDesfazer";
import { ContextoDasConfiguracoes, ContextoDoLugar, emFrase, type AvisoDaTela, type InfoDoBloco, type Pendencia } from "./contexto";
import { SecaoCaixa } from "./SecaoCaixa";
import { SecaoFiscal } from "./SecaoFiscal";
import { SecaoEmpresa } from "./SecaoEmpresa";
import { PrecosNoSite } from "./SecaoCardapio";
import { LojaOnline } from "./SecaoLojaOnline";
import { PagamentoDosMotoboys } from "./SecaoMotoboys";
import { Totens } from "./SecaoTotens";
import { Maquininhas } from "./SecaoMaquininhas";
import { PixDosTotens } from "./SecaoPixDosTotens";
import { Tvs } from "./SecaoTvs";
import { VideoDoPendrive } from "./SecaoPendrive";
import { Aparelhos } from "./SecaoAparelhos";
import { Estacoes, TiposDeProducao } from "./SecaoCozinha";
import { HorariosDeVenda, Turnos } from "./SecaoLoja";

export type PermissoesDaTela = { tiposGerenciar: boolean; estacoesGerenciar: boolean };
type Confirmacao = { tipo: "secao"; destino: CodigoDaSecao } | { tipo: "sair"; href: string };

function conteudoDaTela(tela: CodigoDaTela, p: PermissoesDaTela): ReactNode {
  switch (tela) {
    case "caixa":
      return <SecaoCaixa />;
    case "horarios":
      return <HorariosDeVenda />;
    case "turnos":
      return <Turnos />;
    case "tipos-producao":
      return <TiposDeProducao podeGerenciar={p.tiposGerenciar} />;
    case "estacoes":
      return <Estacoes podeGerenciar={p.estacoesGerenciar} />;
    case "precos-site":
      return <PrecosNoSite />;
    case "loja-online":
      return <LojaOnline />;
    case "motoboys":
      return <PagamentoDosMotoboys />;
    case "totens":
      return (
        <>
          <Totens />
          <Maquininhas />
          <PixDosTotens />
        </>
      );
    case "tvs":
      return <Tvs />;
    case "tvs-pendrive":
      return <VideoDoPendrive />;
    case "aparelhos":
      return <Aparelhos />;
    case "fiscal":
      return <SecaoFiscal />;
    case "empresa":
      return <SecaoEmpresa />;
  }
}

function Desenho({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="cfg-nav__icone">
      <path d={d} />
    </svg>
  );
}

/** O lugar (seção, tela e nível do título) de cada bloco. */
function Lugar({ secao, tela, nivel, children }: { secao: CodigoDaSecao; tela: CodigoDaTela; nivel: 3 | 4; children: ReactNode }) {
  const valor = useMemo(() => ({ secao, tela, nivel }), [secao, tela, nivel]);
  return <ContextoDoLugar.Provider value={valor}>{children}</ContextoDoLugar.Provider>;
}

export function TelaDeConfiguracoes({
  secoes,
  inicial,
  telaPedida,
  telaNegada,
  permissoes,
}: {
  secoes: SecaoDeConfiguracoes[];
  inicial: CodigoDaSecao;
  /** Endereço antigo: a tela a mostrar (rola até ela). */
  telaPedida: CodigoDaTela | null;
  /** Endereço antigo de uma tela que o cargo não abre: o nome dela, para a frase. */
  telaNegada: string | null;
  permissoes: PermissoesDaTela;
}) {
  const router = useRouter();
  const [secao, setSecao] = useState<CodigoDaSecao>(inicial);
  const [busca, setBusca] = useState("");
  const [pendencias, setPendencias] = useState<Pendencia[]>([]);
  const [blocos, setBlocos] = useState<Map<string, InfoDoBloco>>(new Map());
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [falha, setFalha] = useState("");
  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null);
  const liberado = useRef(false);
  const [aviso, setAviso] = useState<AvisoRapido | null>(null);
  const numeroDoAviso = useRef(0);
  const avisar = useCallback((a: AvisoDaTela) => setAviso({ id: ++numeroDoAviso.current, ...a }), []);

  const marcarPendencia = useCallback((id: string, p: Pendencia | null) => {
    setPendencias((lista) => {
      const sem = lista.filter((x) => x.id !== id);
      return p ? [...sem, p] : sem;
    });
  }, []);
  const registrarBloco = useCallback((id: string, info: InfoDoBloco | null) => {
    setBlocos((m) => {
      const novo = new Map(m);
      if (info) novo.set(id, info);
      else novo.delete(id);
      return novo;
    });
  }, []);
  const contexto = useMemo(() => ({ busca, avisar, marcarPendencia, registrarBloco }), [busca, avisar, marcarPendencia, registrarBloco]);

  // Endereço antigo: rola até a tela pedida (de novo depois que os dados chegam e a página cresce).
  useEffect(() => {
    if (!telaPedida) return;
    const rolar = () => document.getElementById(`tela-${telaPedida}`)?.scrollIntoView({ block: "start" });
    rolar();
    const t = window.setTimeout(rolar, 700);
    return () => window.clearTimeout(t);
  }, [telaPedida]);

  // Mensagem de "salvo" some sozinha.
  useEffect(() => {
    if (!mensagem) return;
    const t = window.setTimeout(() => setMensagem(""), 6000);
    return () => window.clearTimeout(t);
  }, [mensagem]);

  const temPendencia = pendencias.length > 0;
  useEffect(() => {
    if (!temPendencia) {
      setFalha("");
      setConfirmacao(null);
      return;
    }
    setMensagem("");
    // Fechar a aba ou recarregar: o aviso do navegador.
    const antesDeSair = (e: BeforeUnloadEvent) => {
      if (liberado.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    // Link para outra tela (menu, topo, busca): pergunta antes, na própria barra.
    const aoClicar = (e: MouseEvent) => {
      if (liberado.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      setConfirmacao({ tipo: "sair", href: url.pathname + url.search });
    };
    window.addEventListener("beforeunload", antesDeSair);
    document.addEventListener("click", aoClicar, true);
    return () => {
      window.removeEventListener("beforeunload", antesDeSair);
      document.removeEventListener("click", aoClicar, true);
    };
  }, [temPendencia]);

  const salvarLista = useCallback(async (lista: Pendencia[]): Promise<boolean> => {
    if (lista.length === 0) return true;
    // Onde estava o foco ao pedir para salvar (o botão Salvar da barra), para saber depois se a pessoa já foi adiante.
    const focoAoSalvar = document.activeElement;
    setSalvando(true);
    setFalha("");
    setMensagem("");
    const salvas: string[] = [];
    const falhas: string[] = [];
    for (const p of lista) {
      const ok = await p.salvar().catch(() => false);
      (ok ? salvas : falhas).push(p.titulo);
    }
    setSalvando(false);
    if (salvas.length) setMensagem(`Salvo: ${emFrase(salvas)}.`);
    if (falhas.length) {
      setFalha(`Não deu para salvar: ${emFrase(falhas)}. Veja o aviso no bloco.`);
      // Leva até o primeiro bloco com erro (depois de a tela mostrar o erro). Só se a pessoa ainda não foi para outro
      // campo: num aparelho lento este passo pode chegar quando ela já está digitando, e tirar o foco dali perde o que
      // ela digita (o campo fica vazio).
      window.setTimeout(() => {
        const foco = document.activeElement;
        if (foco && foco !== focoAoSalvar && foco !== document.body) return;
        const bloco = document.querySelector<HTMLElement>(".cfg-secao:not([hidden]) .cfg-bloco--erro:not([hidden]), .cfg-secao:not([hidden]) .cfg-bloco:not([hidden]):has(.erp-aviso--perigo)");
        bloco?.scrollIntoView({ block: "center" });
        bloco?.focus({ preventScroll: true });
      }, 50);
    }
    return falhas.length === 0;
  }, []);

  function ir(destino: CodigoDaSecao) {
    setSecao(destino);
    setBusca("");
    setConfirmacao(null);
    try {
      window.history.replaceState(null, "", `/configuracoes?secao=${destino}`);
    } catch {
      /* sem histórico: só não muda o endereço */
    }
    window.scrollTo({ top: 0 });
  }
  function escolher(destino: CodigoDaSecao) {
    if (destino === secao && !busca) return;
    if (pendencias.some((p) => p.secao === secao) && destino !== secao) return setConfirmacao({ tipo: "secao", destino });
    ir(destino);
  }
  async function confirmar(acao: "salvar" | "descartar") {
    if (!confirmacao) return;
    const daqui = confirmacao.tipo === "secao" ? pendencias.filter((p) => p.secao === secao) : pendencias;
    if (acao === "salvar") {
      if (!(await salvarLista(daqui))) return setConfirmacao(null);
    } else daqui.forEach((p) => p.descartar());
    if (confirmacao.tipo === "secao") return ir(confirmacao.destino);
    liberado.current = true;
    router.push(confirmacao.href);
  }

  // Busca: quantos blocos de cada seção e de cada tela combinam.
  const buscando = busca.trim().length > 0;
  const contagem = useMemo(() => {
    const porSecao = new Map<string, number>();
    const porTela = new Map<string, number>();
    for (const b of blocos.values()) {
      if (!blocoCombina(busca, b.titulo, b.explicacao)) continue;
      porSecao.set(b.secao, (porSecao.get(b.secao) ?? 0) + 1);
      porTela.set(b.tela, (porTela.get(b.tela) ?? 0) + 1);
    }
    return { porSecao, porTela };
  }, [blocos, busca]);
  const achados = [...contagem.porSecao.values()].reduce((a, b) => a + b, 0);
  const nomeDaSecao = (c: CodigoDaSecao) => secoes.find((s) => s.codigo === c)?.nome ?? "";

  return (
    <ContextoDasConfiguracoes.Provider value={contexto}>
      <div className="cfg" data-testid="configuracoes">
        <h1 className="cfg__titulo-pagina">Configurações</h1>
        <aside className="cfg__lado">
          <p className="cfg__lado-titulo" aria-hidden="true">
            Configurações
          </p>
          <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar configuração" exemplo="ex.: tolerância" />
          <nav aria-label="Seções das configurações" className="cfg-nav">
            <ul className="cfg-nav__lista">
              {secoes.map((s) => {
                const n = contagem.porSecao.get(s.codigo) ?? 0;
                return (
                  <li key={s.codigo}>
                    <button
                      type="button"
                      className="cfg-nav__item"
                      aria-current={!buscando && s.codigo === secao ? "page" : undefined}
                      data-vazia={buscando && n === 0 ? "true" : undefined}
                      onClick={() => escolher(s.codigo)}
                      data-testid={`secao-${s.codigo}`}
                    >
                      <Desenho d={ICONES_DO_MENU[s.icone]} />
                      <span className="cfg-nav__nome">{s.nome}</span>
                      {buscando ? <span className="cfg-nav__contagem">{n}</span> : s.codigo === secao && <Icone nome="enviar" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>
        <div className="cfg__conteudo">
          <p className="hor-tela__intro cfg__intro">Os ajustes da loja num lugar só. Cada seção mostra só o que o seu cargo pode ver ou mudar.</p>
          <BotaoExemplos />
          {telaNegada && (
            <Aviso tipo="atencao" data-testid="tela-negada">
              Seu cargo não permite {telaNegada}. Abaixo, as configurações que você pode ver.
            </Aviso>
          )}
          <div aria-live="polite" className="cfg__avisos">
            {mensagem && (
              <Aviso tipo="sucesso" data-testid="configuracoes-salvas">
                {mensagem}
              </Aviso>
            )}
          </div>
          {buscando && achados === 0 && (
            <p className="hor-vazio" data-testid="busca-vazia">
              Nada encontrado para &quot;{busca.trim()}&quot;. Tente outra palavra, como limite, horário ou estação.
            </p>
          )}
          {secoes.map((s) => {
            const visivel = buscando ? (contagem.porSecao.get(s.codigo) ?? 0) > 0 : s.codigo === secao;
            // O nome da tela antiga aparece quando a seção junta mais de uma (mesmo que o cargo veja só uma).
            const varias = (SECOES_DE_CONFIGURACOES.find((x) => x.codigo === s.codigo)?.telas.length ?? 0) > 1;
            return (
              <section key={s.codigo} className="cfg-secao" aria-labelledby={`cfg-secao-${s.codigo}`} hidden={!visivel} data-testid={`conteudo-${s.codigo}`}>
                {!buscando && (
                  <p className="cfg-caminho" aria-hidden="true">
                    Configurações <span>›</span> {s.nome}
                  </p>
                )}
                <h2 id={`cfg-secao-${s.codigo}`} className="cfg-secao__titulo">
                  {s.nome}
                </h2>
                {s.telas.map((t) => (
                  <div
                    key={t.codigo}
                    id={`tela-${t.codigo}`}
                    className="cfg-tela"
                    data-testid={`tela-${t.codigo}`}
                    hidden={buscando && (contagem.porTela.get(t.codigo) ?? 0) === 0}
                  >
                    {varias && <h3 className="cfg-tela__titulo">{t.nome}</h3>}
                    <div className="cfg-cartao">
                      <Lugar secao={s.codigo} tela={t.codigo} nivel={varias ? 4 : 3}>
                        {conteudoDaTela(t.codigo, permissoes)}
                      </Lugar>
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </div>
        <AvisoComDesfazer aviso={aviso} aoFechar={() => setAviso(null)} />
        {temPendencia && (
          <div className="cfg-barra" role="region" aria-label="Alterações não salvas" data-testid="barra-nao-salvas">
            {confirmacao ? (
              <div className="cfg-barra__pergunta" role="alertdialog" aria-label="Alterações não salvas" data-testid="confirmar-saida">
                <p className="cfg-barra__texto">
                  {confirmacao.tipo === "secao"
                    ? `Há alterações não salvas em ${nomeDaSecao(secao)}. Antes de ir para ${nomeDaSecao(confirmacao.destino)}:`
                    : "Há alterações não salvas. Antes de sair desta tela:"}
                </p>
                <div className="cfg-barra__botoes">
                  <Botao variante="secundario" onClick={() => setConfirmacao(null)}>
                    Continuar aqui
                  </Botao>
                  <Botao variante="secundario" disabled={salvando} onClick={() => void confirmar("descartar")}>
                    {confirmacao.tipo === "secao" ? "Descartar e ir" : "Sair sem salvar"}
                  </Botao>
                  <Botao disabled={salvando} onClick={() => void confirmar("salvar")}>
                    {confirmacao.tipo === "secao" ? "Salvar e ir" : "Salvar e sair"}
                  </Botao>
                </div>
              </div>
            ) : (
              <>
                <p className="cfg-barra__texto">
                  <span className="cfg-barra__sinal" aria-hidden="true">
                    !
                  </span>
                  <span>
                    <strong>Alterações não salvas</strong>
                    <span className="cfg-barra__detalhe" data-testid="pendencias">
                      {emFrase(pendencias.map((p) => p.titulo))}
                    </span>
                  </span>
                </p>
                {falha && (
                  <p className="cfg-barra__falha" role="alert">
                    {falha}
                  </p>
                )}
                <div className="cfg-barra__botoes">
                  <Botao variante="secundario" disabled={salvando} onClick={() => pendencias.forEach((p) => p.descartar())}>
                    Descartar
                  </Botao>
                  <Botao disabled={salvando} onClick={() => void salvarLista(pendencias)} data-testid="salvar-configuracoes">
                    <Icone nome="ok" />
                    {salvando ? "Salvando..." : "Salvar"}
                  </Botao>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </ContextoDasConfiguracoes.Provider>
  );
}
