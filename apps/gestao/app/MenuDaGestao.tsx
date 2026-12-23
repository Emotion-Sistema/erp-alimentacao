"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { IconeDoMenu, PreferenciasDoMenu } from "@erp/dominio";
import { chamar } from "./chamar";
import { EVENTO_ABRIR_BUSCA } from "./BuscaGeral";
import { ICONE_MAIS, ICONE_OLHO, ICONE_OLHO_FECHADO, ICONE_SETA, ICONES_DO_MENU } from "./icones-do-menu";

export type ItemDoMenuNaTela = { caminho: string; texto: string; icone: IconeDoMenu; curto?: string };
export type GrupoNaTela = { codigo: string; nome: string; icone: IconeDoMenu; itens: ItemDoMenuNaTela[] };
type Atalho = { caminho: string; texto: string; icone: IconeDoMenu };

/**
 * Menu agrupado de quem usa a gestão inteira (decisão 0042). Computador e tablet: menu lateral com
 * Favoritos, os grupos e Visitados por último. Celular: barra de baixo fixa (Hoje, Alertas, Buscar, ★ e
 * Mais); "Buscar" abre a busca geral (parte 3) e "Mais" abre o mesmo menu em tela cheia.
 * Só mostra o que o servidor mandou (o cargo já filtrado pela matriz); cada pessoa marca favoritos e
 * esconde o que não usa, guardado no banco (/api/eu/menu). Esconder só muda o menu: a tela continua no
 * endereço e a permissão é a mesma.
 */
export function MenuDaGestao({
  grupos,
  preferencias,
  alertas,
  estrela,
  pai,
}: {
  grupos: GrupoNaTela[];
  preferencias: PreferenciasDoMenu;
  alertas: Atalho;
  /** Atalho ★ quando a pessoa ainda não tem favorito (o Estoque); sem ele, a barra fica com 4. */
  estrela?: Atalho;
  /** Tela que não é item do menu mas pertence a um (ex.: a ficha aberta): esse item fica aceso. */
  pai?: string;
}) {
  const caminho = usePathname();
  const [prefs, setPrefs] = useState(preferencias);
  const [editando, setEditando] = useState(false);
  const [erro, setErro] = useState("");
  const todos = useMemo(() => grupos.flatMap((g) => g.itens), [grupos]);
  const doCaminho = (c: string) => todos.find((i) => i.caminho === c);
  // O item aceso: o da tela; numa tela que não é item (detalhe), o item a que ela pertence.
  const atual = pai && !todos.some((i) => i.caminho === caminho) ? pai : caminho;

  // Cada mudança do menu vai ao servidor uma de cada vez, na ordem: a resposta de cada uma é o menu inteiro depois
  // dela, e assim a resposta de uma mais velha (o "visitou" da tela) nunca chega depois da de uma mais nova e apaga a
  // estrela da tela. `manterAoSair`: recarregar ou sair logo depois de tocar não cancela o envio.
  const fila = useRef<Promise<unknown>>(Promise.resolve());
  const enviar = (corpo: Record<string, unknown>) => {
    const r = fila.current.then(() => chamar<PreferenciasDoMenu>("/api/eu/menu", "POST", corpo, { manterAoSair: true }));
    fila.current = r;
    return r;
  };

  // Visitados por último: cada tela do menu aberta entra no topo da lista (guardado no servidor).
  useEffect(() => {
    if (!todos.some((i) => i.caminho === caminho) || prefs.escondidos.includes(caminho) || prefs.visitados[0] === caminho) return;
    let vivo = true;
    void enviar({ visitou: caminho }).then((r) => {
      if (vivo && r.ok && r.dados) setPrefs(r.dados);
    });
    return () => {
      vivo = false;
    };
    // Só quando a tela muda: a lista nova vem da resposta.
  }, [caminho]);

  // Estrela e esconder: a tela só muda quando o servidor confirma que guardou (não antes). Assim o que aparece é o
  // que está guardado: recarregar a página ou abrir outra logo depois mostra o mesmo. Enquanto guarda, o botão fica
  // "ocupado" (aria-busy).
  const [salvando, setSalvando] = useState<string[]>([]);
  async function mudar(item: string, corpo: Record<string, unknown>) {
    setSalvando((s) => [...s, item]);
    setErro("");
    const r = await enviar(corpo);
    setSalvando((s) => {
      const i = s.indexOf(item);
      return i < 0 ? s : [...s.slice(0, i), ...s.slice(i + 1)];
    });
    if (r.ok && r.dados) setPrefs(r.dados);
    else setErro(r.mensagem);
  }
  const favoritar = (c: string, marcar: boolean) => mudar(c, { favorito: c, marcar });
  const esconder = (c: string, escondido: boolean) => mudar(c, { esconder: c, escondido });

  const favoritos = prefs.favoritos.map(doCaminho).filter((i): i is ItemDoMenuNaTela => !!i);
  const visitados = prefs.visitados.map(doCaminho).filter((i): i is ItemDoMenuNaTela => !!i);
  const atalho = favoritos[0] ?? estrela;
  const fecharMais = () => document.getElementById("menu-mais")?.hidePopover?.();

  const conteudo = (onde: "lado" | "mais") => (
    <Conteudo
      onde={onde}
      grupos={grupos}
      favoritos={favoritos}
      visitados={visitados}
      prefs={prefs}
      salvando={salvando}
      atual={atual}
      editando={editando}
      erro={erro}
      favoritar={favoritar}
      esconder={esconder}
      aoNavegar={onde === "mais" ? fecharMais : undefined}
    />
  );

  const botao = (a: Atalho, rotulo: string, icone: string, chave: string) => (
    <Link key={chave} href={a.caminho} className="barra__item" aria-current={atual === a.caminho ? "page" : undefined} title={a.texto} data-testid={`barra-${chave}`} onClick={() => navigator.vibrate?.(8)}>
      <span className="barra__icone" aria-hidden="true">
        <Desenho d={icone} className="barra__svg" />
      </span>
      <span className="barra__texto">{rotulo}</span>
    </Link>
  );

  return (
    <div className="menu-g">
      <aside className="menu-g__lado">
        {/* Só o símbolo e o nome são o link: o resto da faixa é fundo (clicar ali não navega). */}
        <div className="menu-g__marca">
          <Link href="/" className="menu-g__marca-link" aria-label="E-MOTION: Hoje">
            <img src="/marca/simbolo.webp" alt="" width={256} height={158} />
            <span aria-hidden="true">E-MOTION</span>
          </Link>
        </div>
        {conteudo("lado")}
        <BotaoArrumar editando={editando} setEditando={setEditando} />
      </aside>

      {/* Celular: barra de baixo fixa, igual em toda tela (Hoje, Alertas, Buscar, ★, Mais). */}
      <div className="barra barra--gestao" data-itens={atalho ? 5 : 4}>
        <nav aria-label="Menu" className="barra__nav">
          {botao({ caminho: "/", texto: "Hoje", icone: "casa" }, "Hoje", ICONES_DO_MENU.casa, "hoje")}
          {botao(alertas, "Alertas", ICONES_DO_MENU.sino, "alertas")}
          <button
            type="button"
            className="barra__item"
            data-testid="barra-buscar"
            aria-keyshortcuts="Control+K"
            onClick={() => {
              navigator.vibrate?.(8);
              window.dispatchEvent(new Event(EVENTO_ABRIR_BUSCA));
            }}
          >
            <span className="barra__icone" aria-hidden="true">
              <Desenho d={ICONES_DO_MENU.lupa} className="barra__svg" />
            </span>
            <span className="barra__texto">Buscar</span>
          </button>
          {atalho && botao(atalho, favoritos[0] ? (favoritos[0].curto ?? favoritos[0].texto) : atalho.texto, ICONES_DO_MENU.estrela, "estrela")}
          <button type="button" className="barra__item" popoverTarget="menu-mais" onClick={() => navigator.vibrate?.(8)} data-testid="botao-mais">
            <span className="barra__icone" aria-hidden="true">
              <Desenho d={ICONE_MAIS} className="barra__svg" />
            </span>
            <span className="barra__texto">Mais</span>
          </button>
        </nav>
      </div>
      <div id="menu-mais" popover="auto" className="menu-g__mais" aria-label="Menu completo">
        <div className="menu-g__mais-topo">
          <p className="menu-g__mais-titulo">Menu</p>
          <button type="button" className="menu-g__fechar" onClick={fecharMais}>
            Fechar
          </button>
        </div>
        {conteudo("mais")}
        <BotaoArrumar editando={editando} setEditando={setEditando} />
      </div>
    </div>
  );
}

function BotaoArrumar({ editando, setEditando }: { editando: boolean; setEditando: (v: boolean) => void }) {
  return (
    <button type="button" className="menu-g__arrumar" aria-pressed={editando} onClick={() => setEditando(!editando)}>
      {editando ? "Pronto" : "Arrumar o menu"}
    </button>
  );
}

function Conteudo({
  onde,
  grupos,
  favoritos,
  visitados,
  prefs,
  salvando,
  atual,
  editando,
  erro,
  favoritar,
  esconder,
  aoNavegar,
}: {
  onde: "lado" | "mais";
  grupos: GrupoNaTela[];
  favoritos: ItemDoMenuNaTela[];
  visitados: ItemDoMenuNaTela[];
  prefs: PreferenciasDoMenu;
  /** Itens com uma mudança indo ao servidor (o botão fica "ocupado" até a confirmação). */
  salvando: string[];
  atual: string;
  editando: boolean;
  erro: string;
  favoritar: (c: string, marcar: boolean) => void;
  esconder: (c: string, escondido: boolean) => void;
  aoNavegar?: () => void;
}) {
  const grupoAtual = grupos.find((g) => g.itens.some((i) => i.caminho === atual))?.codigo;
  const [abertos, setAbertos] = useState<string[]>(grupoAtual ? [grupoAtual] : []);
  // Ao trocar de tela, o grupo da tela nova abre (os que a pessoa abriu continuam abertos).
  useEffect(() => {
    if (grupoAtual) setAbertos((a) => (a.includes(grupoAtual) ? a : [...a, grupoAtual]));
  }, [grupoAtual]);

  const link = (i: ItemDoMenuNaTela, icone: string, secao: string) => (
    <Link
      href={i.caminho}
      className="menu-g__link"
      title={i.texto}
      aria-current={atual === i.caminho ? "page" : undefined}
      onClick={aoNavegar}
      data-secao={secao}
      data-curto={i.curto}
    >
      <Desenho d={icone} className="menu-g__svg" />
      <span className="menu-g__texto">{i.texto}</span>
    </Link>
  );

  return (
    <nav aria-label={onde === "lado" ? "Menu" : "Menu completo"} className="menu-g__nav" data-editando={editando || undefined}>
      {erro && (
        <p className="menu-g__erro" role="alert">
          {erro}
        </p>
      )}
      {favoritos.length > 0 && (
        <section className="menu-g__secao" aria-label="Favoritos">
          <p className="menu-g__titulo">Favoritos</p>
          <ul className="menu-g__lista">
            {favoritos.map((i) => (
              <li key={i.caminho} className="menu-g__item">
                {link(i, ICONES_DO_MENU.estrela, "favoritos")}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="menu-g__titulo">Gestão</p>
      {grupos.map((g) => {
        const itens = editando ? g.itens : g.itens.filter((i) => !prefs.escondidos.includes(i.caminho));
        if (itens.length === 0) return null;
        const aberto = editando || abertos.includes(g.codigo);
        const id = `menu-${onde}-${g.codigo}`;
        return (
          <section key={g.codigo} className="menu-g__grupo" data-grupo={g.codigo}>
            <button
              type="button"
              className="menu-g__cabeca"
              aria-expanded={aberto}
              aria-controls={id}
              data-atual={g.codigo === grupoAtual || undefined}
              onClick={() => setAbertos((a) => (a.includes(g.codigo) ? a.filter((x) => x !== g.codigo) : [...a, g.codigo]))}
            >
              <Desenho d={ICONES_DO_MENU[g.icone]} className="menu-g__svg" />
              <span className="menu-g__texto">{g.nome}</span>
              <Desenho d={ICONE_SETA} className="menu-g__seta" />
            </button>
            <ul id={id} className="menu-g__lista menu-g__lista--grupo" hidden={!aberto}>
              {itens.map((i) => {
                const fav = prefs.favoritos.includes(i.caminho);
                const escondido = prefs.escondidos.includes(i.caminho);
                const ocupado = salvando.includes(i.caminho) || undefined;
                return (
                  <li key={i.caminho} className="menu-g__item" data-escondido={escondido || undefined}>
                    {link(i, ICONES_DO_MENU[i.icone], g.codigo)}
                    <button
                      type="button"
                      className="menu-g__acao menu-g__estrela"
                      aria-pressed={fav}
                      aria-busy={ocupado}
                      title={fav ? "Tirar dos favoritos" : "Marcar como favorito"}
                      onClick={() => favoritar(i.caminho, !fav)}
                    >
                      {/* Nome no texto escondido (não em aria-label): assim um campo "Fornecedor" da tela
                          não se confunde com a estrela de "Fornecedores" do menu. */}
                      <span className="menu-g__so-leitor">{fav ? `Tirar ${i.texto} dos favoritos` : `Marcar ${i.texto} como favorito`}</span>
                      <Desenho d={ICONES_DO_MENU.estrela} className="menu-g__svg" />
                    </button>
                    {editando && (
                      <button
                        type="button"
                        className="menu-g__acao menu-g__olho"
                        aria-pressed={escondido}
                        aria-busy={ocupado}
                        title={escondido ? "Mostrar no menu" : "Esconder do menu"}
                        onClick={() => esconder(i.caminho, !escondido)}
                      >
                        <span className="menu-g__so-leitor">{escondido ? `Mostrar ${i.texto} no menu` : `Esconder ${i.texto} do menu`}</span>
                        <Desenho d={escondido ? ICONE_OLHO_FECHADO : ICONE_OLHO} className="menu-g__svg" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {visitados.length > 0 && (
        <section className="menu-g__secao" aria-label="Visitados por último">
          <p className="menu-g__titulo">Visitados por último</p>
          <ul className="menu-g__lista">
            {visitados.map((i) => (
              <li key={i.caminho} className="menu-g__item">
                {link(i, ICONES_DO_MENU.relogio, "visitados")}
              </li>
            ))}
          </ul>
        </section>
      )}
      {editando && <p className="menu-g__dica">Esconder tira o item só do seu menu. A tela continua no mesmo endereço e quem pode abrir continua podendo.</p>}
    </nav>
  );
}

function Desenho({ d, className }: { d: string; className: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}
