"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RespostaDaBusca, ResultadoDaBusca } from "@erp/dominio/busca";
import { TERMO_MAXIMO } from "@erp/dominio/busca";
import { chamar } from "./chamar";
import { ICONES_DO_MENU } from "./icones-do-menu";
import "./busca.css";

/** A barra de baixo do celular (botão Buscar) abre a busca com este evento. */
export const EVENTO_ABRIR_BUSCA = "erp:abrir-busca";
/** Espera a pessoa parar de digitar antes de buscar. */
const ESPERA_MS = 200;

/**
 * Busca geral (decisão 0042, parte 3; tela aprovada busca-computador-v1): Ctrl+K (ou ⌘K) no computador, a
 * lupa do topo ou o Buscar da barra do celular. Caixa no meio da tela, resultados por grupo, setas para
 * andar, Enter para abrir, Alt+1 a 9 para abrir direto e Esc para fechar. Quem decide o que cada cargo acha
 * é o servidor (/api/busca); aqui só a caixa e o teclado.
 */
export function BuscaGeral() {
  const router = useRouter();
  const janela = useRef<HTMLDialogElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const [termo, setTermo] = useState("");
  const [resposta, setResposta] = useState<RespostaDaBusca | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");
  const [ativo, setAtivo] = useState(0);
  const base = useId();
  const pedido = useRef(0);

  const itens: ResultadoDaBusca[] = resposta?.grupos.flatMap((g) => g.itens) ?? [];
  const idDoItem = (k: number) => `${base}-item-${k}`;

  const abrir = useCallback(() => {
    const d = janela.current;
    if (!d) return;
    if (!d.open) d.showModal();
    requestAnimationFrame(() => campo.current?.select());
  }, []);

  const fechar = useCallback(() => {
    janela.current?.close();
  }, []);

  // Ctrl+K / ⌘K em qualquer tela; o Buscar da barra do celular manda o evento.
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        abrir();
      }
    };
    window.addEventListener("keydown", tecla);
    window.addEventListener(EVENTO_ABRIR_BUSCA, abrir);
    return () => {
      window.removeEventListener("keydown", tecla);
      window.removeEventListener(EVENTO_ABRIR_BUSCA, abrir);
    };
  }, [abrir]);

  // Busca no servidor depois de uma pausa na digitação; a resposta velha não passa por cima da nova.
  useEffect(() => {
    const t = termo.trim();
    const meu = ++pedido.current;
    if (!t) {
      setResposta(null);
      setErro("");
      setCarregando(false);
      return;
    }
    setCarregando(true);
    const tempo = setTimeout(async () => {
      const r = await chamar<RespostaDaBusca>(`/api/busca?q=${encodeURIComponent(t)}`);
      if (meu !== pedido.current) return;
      setCarregando(false);
      if (!r.ok || !r.dados) {
        setErro(r.mensagem);
        setResposta(null);
        return;
      }
      setErro("");
      setResposta(r.dados);
      setAtivo(0);
    }, ESPERA_MS);
    return () => clearTimeout(tempo);
  }, [termo]);

  function ir(item: ResultadoDaBusca | undefined) {
    if (!item) return;
    fechar();
    router.push(item.caminho);
  }

  function aoTeclar(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!itens.length) return;
      const passo = e.key === "ArrowDown" ? 1 : -1;
      const novo = (ativo + passo + itens.length) % itens.length;
      setAtivo(novo);
      document.getElementById(idDoItem(novo))?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      ir(itens[ativo]);
    } else if (e.altKey && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      ir(itens[Number(e.key) - 1]);
    }
  }

  let k = -1;
  const vazio = termo.trim() && !carregando && !erro && resposta && itens.length === 0;
  return (
    <>
      <button type="button" className="busca__abrir" onClick={abrir} aria-label="Busca geral (Ctrl+K)" aria-keyshortcuts="Control+K" data-testid="abrir-busca">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="busca__lupa">
          <path d={ICONES_DO_MENU.lupa} />
        </svg>
        <span className="busca__abrir-texto" aria-hidden="true">
          Buscar ou digitar um comando
        </span>
        <kbd className="busca__tecla busca__abrir-tecla" aria-hidden="true">
          Ctrl+K
        </kbd>
      </button>
      <dialog
        ref={janela}
        className="busca"
        aria-labelledby={`${base}-titulo`}
        data-testid="busca"
        onClose={() => {
          setTermo("");
          setResposta(null);
          setErro("");
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) fechar();
        }}
      >
        <div className="busca__caixa">
          <div className="busca__topo">
            <p id={`${base}-titulo`} className="busca__titulo">
              Buscar ou digitar um comando
            </p>
            <button type="button" className="busca__fechar" onClick={fechar} aria-label="Fechar a busca">
              <kbd className="busca__tecla" aria-hidden="true">
                Esc
              </kbd>
            </button>
          </div>
          <div className="busca__campo">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="busca__lupa">
              <path d={ICONES_DO_MENU.lupa} />
            </svg>
            <input
              ref={campo}
              type="text"
              role="combobox"
              aria-label="Busca geral"
              aria-expanded={itens.length > 0}
              aria-controls={`${base}-lista`}
              aria-autocomplete="list"
              aria-activedescendant={itens.length ? idDoItem(ativo) : undefined}
              aria-describedby={`${base}-dica`}
              placeholder="Tela, produto, pedido, mesa, pessoa ou ação"
              autoComplete="off"
              spellCheck={false}
              maxLength={TERMO_MAXIMO}
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              onKeyDown={aoTeclar}
            />
          </div>
          {!termo.trim() && <p className="busca__vazio">Digite o nome de uma tela, um produto, o número de um pedido ou de uma mesa, uma pessoa ou uma ação.</p>}
          {erro && (
            <p className="busca__vazio" role="alert">
              {erro}
            </p>
          )}
          {vazio && (
            <p className="busca__vazio" data-testid="busca-nada" role="status">
              Nada encontrado para “{termo.trim()}”.
            </p>
          )}
          <div className="busca__resultados" id={`${base}-lista`} role="listbox" aria-labelledby={`${base}-titulo`} hidden={!itens.length}>
            {resposta?.grupos.map((g) => (
              <div key={g.codigo} role="group" aria-labelledby={`${base}-g-${g.codigo}`} className="busca__grupo" data-grupo={g.codigo}>
                <p id={`${base}-g-${g.codigo}`} className="busca__grupo-nome" role="presentation">
                  {g.nome}
                </p>
                {g.itens.map((item) => {
                  k++;
                  const n = k;
                  return (
                    <div
                      key={item.chave}
                      id={idDoItem(n)}
                      role="option"
                      aria-selected={n === ativo}
                      className="busca__item"
                      data-testid="busca-resultado"
                      data-caminho={item.caminho}
                      onMouseMove={() => n !== ativo && setAtivo(n)}
                      onClick={() => ir(item)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="busca__icone">
                        <path d={ICONES_DO_MENU[item.icone]} />
                      </svg>
                      <span className="busca__item-texto">
                        <span className="busca__item-titulo">{item.titulo}</span>
                        {item.detalhe && <span className="busca__item-detalhe">{item.detalhe}</span>}
                      </span>
                      {n < 9 && (
                        <span className="busca__atalho" aria-hidden="true">
                          <kbd className="busca__tecla">Alt</kbd>
                          <kbd className="busca__tecla">{n + 1}</kbd>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="busca__rodape" id={`${base}-dica`}>
            <span>
              <kbd className="busca__tecla">↑</kbd> <kbd className="busca__tecla">↓</kbd> Navegar
            </span>
            <span>
              <kbd className="busca__tecla">Enter</kbd> Abrir selecionado
            </span>
            <span>
              <kbd className="busca__tecla">Esc</kbd> Fechar
            </span>
          </p>
        </div>
      </dialog>
    </>
  );
}
