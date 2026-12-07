"use client";

/**
 * Partes de cima da LISTA PADRÃO (decisão 0042, parte 4; guia em docs/visual-balcao.md):
 * - `TopoDaLista`: título (h1, que o topo da casca esconde quando repete o nome da tela), a frase curta e os
 *   botões (o secundário primeiro, o principal por último).
 * - `AbasDeVisoes`: visões salvas em abas com a contagem; no celular rolam para o lado. Setas, Home e End.
 * - `BuscaDaLista`, `ChipDeFiltro` e `BotaoColunas`, na `BarraDaLista`.
 * Nada aqui tem regra: quem usa diz o que cada visão, filtro e coluna é.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

// ---------------------------------------------------------------- topo

export function TopoDaLista({ titulo, intro, acoes }: { titulo: string; intro: string; acoes?: ReactNode }) {
  return (
    <header className="lp-topo">
      <div className="lp-topo__texto">
        <h1>{titulo}</h1>
        <p className="hor-tela__intro">{intro}</p>
      </div>
      {acoes && <div className="lp-topo__acoes">{acoes}</div>}
    </header>
  );
}

// ---------------------------------------------------------------- visões

export type Visao = { id: string; nome: string; contagem?: number };

/**
 * Abas das visões salvas. `controla` é o id da lista que elas filtram (aria-controls). A aba escolhida
 * fica guardada pela tela (ex.: `usarPreferenciaDaLista`).
 */
export function AbasDeVisoes({ rotulo, visoes, atual, aoEscolher, controla }: { rotulo: string; visoes: Visao[]; atual: string; aoEscolher: (id: string) => void; controla: string }) {
  const lista = useRef<HTMLDivElement>(null);
  function teclas(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const ir = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: visoes.length - 1 }[e.key];
    if (ir === undefined) return;
    e.preventDefault();
    const destino = visoes[(ir + visoes.length) % visoes.length]!;
    aoEscolher(destino.id);
    lista.current?.querySelector<HTMLButtonElement>(`[data-visao="${destino.id}"]`)?.focus();
  }
  return (
    <div ref={lista} className="lp-visoes" role="tablist" aria-label={rotulo}>
      {visoes.map((v, i) => (
        <button
          key={v.id}
          type="button"
          role="tab"
          data-visao={v.id}
          className="lp-visoes__aba"
          aria-selected={v.id === atual}
          aria-controls={controla}
          tabIndex={v.id === atual ? 0 : -1}
          onClick={() => aoEscolher(v.id)}
          onKeyDown={(e) => teclas(e, i)}
        >
          {v.nome}
          {v.contagem !== undefined && <span className="lp-contagem">{v.contagem}</span>}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- barra

/** Linha com a busca, os chips de filtro e, à direita, o botão Colunas. */
export function BarraDaLista({ children, direita }: { children: ReactNode; direita?: ReactNode }) {
  return (
    <div className="lp-barra">
      <div className="lp-barra__filtros">{children}</div>
      {direita && <div className="lp-barra__direita">{direita}</div>}
    </div>
  );
}

/**
 * Busca da lista (a mesma `balcao-busca`: lupa, nome acessível e o exemplo no texto de dentro). `id` e `atalho`
 * (aria-keyshortcuts) são opcionais, para a tela que leva o foco até a busca por uma tecla (ex.: "/" em Embalagens).
 */
export function BuscaDaLista({ valor, aoMudar, rotulo, exemplo, id, atalho }: { valor: string; aoMudar: (v: string) => void; rotulo: string; exemplo: string; id?: string; atalho?: string }) {
  return (
    <label className="balcao-busca lp-busca">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />
      </svg>
      <input id={id} type="search" value={valor} onChange={(e) => aoMudar(e.target.value)} placeholder={exemplo} aria-label={rotulo} aria-keyshortcuts={atalho} autoComplete="off" />
    </label>
  );
}

// ---------------------------------------------------------------- menu suspenso (filtros e colunas)

/**
 * Botão que abre um menu pequeno logo abaixo (filtro ou colunas). Esc fecha e volta o foco ao botão; clicar
 * fora também fecha. Os itens são botões com papel de menu (nada de <input>, que pediria ajuda de campo).
 */
function Suspenso({ rotulo, ativo, conteudo, classe }: { rotulo: ReactNode; ativo?: boolean; conteudo: (fechar: () => void) => ReactNode; classe?: string }) {
  const [aberto, setAberto] = useState(false);
  const id = useId();
  const caixa = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => {
      if (!caixa.current?.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener("pointerdown", fora);
    // Ao abrir, o foco vai para o item marcado (ou o primeiro).
    const menu = document.getElementById(id);
    (menu?.querySelector<HTMLElement>('[aria-checked="true"]:not([aria-disabled="true"])') ?? menu?.querySelector<HTMLElement>('[role^="menuitem"]'))?.focus();
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto, id]);
  const fechar = () => {
    setAberto(false);
    botao.current?.focus();
  };
  function teclas(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return fechar();
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const itens = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
    const i = itens.indexOf(document.activeElement as HTMLElement);
    const ir = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: itens.length - 1 }[e.key]!;
    itens[(ir + itens.length) % itens.length]?.focus();
  }
  return (
    <div className={["lp-suspenso", classe].filter(Boolean).join(" ")} ref={caixa}>
      <button
        ref={botao}
        type="button"
        className="lp-chip"
        data-ativo={ativo ? "true" : undefined}
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? id : undefined}
        onClick={() => setAberto((a) => !a)}
      >
        {rotulo}
        <svg viewBox="0 0 24 24" aria-hidden="true" className="lp-chip__seta">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {aberto && (
        <div id={id} className="lp-suspenso__menu" role="menu" onKeyDown={teclas}>
          {conteudo(fechar)}
        </div>
      )}
    </div>
  );
}

function ItemDoMenu({ tipo, marcado, desabilitado, aoEscolher, children }: { tipo: "radio" | "checkbox"; marcado: boolean; desabilitado?: boolean; aoEscolher: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role={tipo === "radio" ? "menuitemradio" : "menuitemcheckbox"}
      aria-checked={marcado}
      aria-disabled={desabilitado || undefined}
      className="lp-suspenso__item"
      tabIndex={-1}
      onClick={() => !desabilitado && aoEscolher()}
    >
      <span className="lp-suspenso__marca" aria-hidden="true">
        {marcado ? "✓" : ""}
      </span>
      {children}
    </button>
  );
}

export type OpcaoDoFiltro = { valor: string; texto: string };

/**
 * Chip de filtro: "Categoria ▾" abre as opções; escolhido, vira "Categoria: Bebidas" (destacado). A primeira
 * opção (`todosTexto`, valor "") tira o filtro.
 */
export function ChipDeFiltro({ rotulo, opcoes, valor, aoMudar, todosTexto }: { rotulo: string; opcoes: OpcaoDoFiltro[]; valor: string; aoMudar: (v: string) => void; todosTexto: string }) {
  const escolhida = opcoes.find((o) => o.valor === valor);
  return (
    <Suspenso
      ativo={!!escolhida}
      rotulo={escolhida ? `${rotulo}: ${escolhida.texto}` : rotulo}
      conteudo={(fechar) =>
        [{ valor: "", texto: todosTexto }, ...opcoes].map((o) => (
          <ItemDoMenu
            key={o.valor || "todos"}
            tipo="radio"
            marcado={o.valor === (escolhida ? valor : "")}
            aoEscolher={() => {
              aoMudar(o.valor);
              fechar();
            }}
          >
            {o.texto}
          </ItemDoMenu>
        ))
      }
    />
  );
}

export type ColunaEscolhivel = { id: string; titulo: string; visivel: boolean; fixa?: boolean };

/** Botão "Colunas": marca e desmarca as colunas que aparecem (as fixas ficam sempre). */
export function BotaoColunas({ colunas, aoMudar }: { colunas: ColunaEscolhivel[]; aoMudar: (id: string, visivel: boolean) => void }) {
  return (
    <Suspenso
      classe="lp-suspenso--fim"
      rotulo={
        <>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="lp-chip__icone">
            <path d="M4 5h16v14H4zM9.5 5v14M14.5 5v14" />
          </svg>
          Colunas
        </>
      }
      conteudo={() =>
        colunas.map((c) => (
          <ItemDoMenu key={c.id} tipo="checkbox" marcado={c.visivel} desabilitado={c.fixa} aoEscolher={() => aoMudar(c.id, !c.visivel)}>
            {c.titulo}
            {c.fixa && <span className="lp-suspenso__nota"> (sempre)</span>}
          </ItemDoMenu>
        ))
      }
    />
  );
}

/** Botão de ação que abre um menu de escolha (ex.: "Mudar categoria" na barra de seleção). */
export function MenuDeEscolha({ rotulo, opcoes, aoEscolher, desabilitado }: { rotulo: ReactNode; opcoes: OpcaoDoFiltro[]; aoEscolher: (valor: string) => void; desabilitado?: boolean }) {
  if (desabilitado)
    return (
      <button type="button" className="lp-chip" disabled>
        {rotulo}
      </button>
    );
  return (
    <Suspenso
      rotulo={rotulo}
      conteudo={(fechar) =>
        opcoes.map((o) => (
          <ItemDoMenu
            key={o.valor}
            tipo="radio"
            marcado={false}
            aoEscolher={() => {
              fechar();
              aoEscolher(o.valor);
            }}
          >
            {o.texto}
          </ItemDoMenu>
        ))
      }
    />
  );
}
