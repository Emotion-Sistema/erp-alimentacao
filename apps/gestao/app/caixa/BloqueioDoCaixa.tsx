"use client";

/**
 * Bloqueio por inatividade (E18 parte 4; RC-13 §6; decisão 0039): parado por 5 minutos, a tela do caixa fica
 * coberta e só volta com a senha do próprio operador (conferida no servidor, com o limite de tentativas do
 * login). Recarregar a página não tira o bloqueio (fica guardado na aba). É uma camada própria sobre a tela
 * (não um <dialog>): Esc e o voltar do Android não a fecham.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Aviso, Botao } from "@erp/interface";
import { MINUTOS_PARA_BLOQUEAR_O_CAIXA } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { Campo } from "../Campo";

const CHAVE = "erp-caixa-bloqueado";
const lerBloqueio = () => {
  try {
    return sessionStorage.getItem(CHAVE) === "1";
  } catch {
    return false;
  }
};
const gravarBloqueio = (v: boolean) => {
  try {
    if (v) sessionStorage.setItem(CHAVE, "1");
    else sessionStorage.removeItem(CHAVE);
  } catch {
    /* sem armazenamento: o bloqueio vale até recarregar */
  }
};

export function BloqueioDoCaixa({ minutos = MINUTOS_PARA_BLOQUEAR_O_CAIXA }: { minutos?: number }) {
  const [bloqueado, setBloqueado] = useState(false);
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const ultimo = useRef(Date.now());

  const bloquear = useCallback(() => {
    // Janela aberta (ex.: a de fechar o caixa) fica numa camada acima de tudo: fecha antes de bloquear.
    for (const d of Array.from(document.querySelectorAll("dialog[open]"))) (d as HTMLDialogElement).close();
    gravarBloqueio(true);
    setBloqueado(true);
  }, []);

  useEffect(() => {
    if (lerBloqueio()) setBloqueado(true);
    const mexeu = () => (ultimo.current = Date.now());
    const eventos = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const ev of eventos) window.addEventListener(ev, mexeu, { passive: true });
    const t = setInterval(() => {
      if (Date.now() - ultimo.current >= minutos * 60_000) bloquear();
    }, 5000);
    return () => {
      for (const ev of eventos) window.removeEventListener(ev, mexeu);
      clearInterval(t);
    };
  }, [minutos, bloquear]);

  // Bloqueada: o resto da página fica inerte (sem foco nem clique) e o foco vai para a senha.
  useEffect(() => {
    const irmaos = Array.from(document.body.children).filter((el) => !el.hasAttribute("data-bloqueio-do-caixa")) as HTMLElement[];
    for (const el of irmaos) el.inert = bloqueado;
    return () => {
      for (const el of irmaos) el.inert = false;
    };
  }, [bloqueado]);

  async function desbloquear(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const r = await chamar("/api/caixa/desbloquear", "POST", { senha });
    setSenha("");
    if (!r.ok) return setErro(r.mensagem);
    gravarBloqueio(false);
    ultimo.current = Date.now();
    setBloqueado(false);
  }

  if (!bloqueado) return null;
  return createPortal(
    <div className="cx-bloqueio" role="dialog" aria-modal="true" aria-labelledby="cx-bloqueio-titulo" data-testid="caixa-bloqueado" data-bloqueio-do-caixa="">
      <form className="hor-form" onSubmit={(e) => void desbloquear(e)}>
        <h2 id="cx-bloqueio-titulo">Tela bloqueada</h2>
        <p>O caixa ficou {minutos} minutos parado. Digite a sua senha para voltar.</p>
        <Campo
          rotulo="Sua senha"
          explicacao="A mesma de entrar no sistema. Outra pessoa precisa sair e entrar com o próprio usuário."
          exemplo="A senha de entrar no sistema."
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          data-testid="senha-desbloquear"
        />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <div className="cadastros__botoes">
          <Botao type="submit">Desbloquear</Botao>
        </div>
      </form>
    </div>,
    document.body,
  );
}
