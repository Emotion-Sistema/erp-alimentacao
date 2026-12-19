"use client";

/**
 * Aplicativo instalável (E26 parte 2, decisão 0053; E28 parte 2, decisão 0070; RC-08 e RC-21 §1.4). Registra o service
 * worker (`/sw.js`, que guarda o cardápio para ver sem internet), avisa quando o aparelho está sem internet ("o cardápio
 * pode estar desatualizado; para pedir, conecte-se"; também quando o cardápio veio guardado porque a rede não respondeu) e,
 * no cardápio, oferece instalar: no Android, o botão Instalar; no iPhone, o passo a passo (Compartilhar, Adicionar à Tela
 * de Início). "Agora não" fica guardado neste aparelho. Instalado, não oferece de novo.
 */
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { AVISO_SEM_INTERNET, useSemInternet } from "./rede";

type PedidoDeInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const NAO_AGORA = "emotion-loja-instalar-nao";

export function Aplicativo() {
  const caminho = usePathname();
  const semInternet = useSemInternet();
  const [pedido, setPedido] = useState<PedidoDeInstalar | null>(null);
  const [iphone, setIphone] = useState(false);
  const [dispensado, setDispensado] = useState(true);

  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const aoPedir = (e: Event) => {
      e.preventDefault();
      setPedido(e as PedidoDeInstalar);
    };
    // Instalou agora: o convite some.
    const aoInstalar = () => setPedido(null);
    window.addEventListener("beforeinstallprompt", aoPedir);
    window.addEventListener("appinstalled", aoInstalar);
    const instalado = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIphone(!instalado && /iPhone|iPad|iPod/.test(navigator.userAgent));
    try {
      setDispensado(localStorage.getItem(NAO_AGORA) === "1");
    } catch {
      setDispensado(false);
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", aoPedir);
      window.removeEventListener("appinstalled", aoInstalar);
    };
  }, []);

  function naoAgora() {
    setDispensado(true);
    try {
      localStorage.setItem(NAO_AGORA, "1");
    } catch {
      /* sem memória: só some nesta visita */
    }
  }

  const noCardapio = caminho === "/cardapio";
  return (
    <>
      {semInternet && (
        <p className="lo-offline" role="status" data-testid="sem-conexao">
          {AVISO_SEM_INTERNET}
        </p>
      )}
      {noCardapio && !dispensado && (pedido || iphone) && (
        <div className="lo-instalar" data-testid="instalar-app">
          {pedido ? (
            <>
              <span>Instale o app E-MOTION: abre direto no cardápio, em tela cheia.</span>
              <button
                type="button"
                className="lo-botao-instalar"
                onClick={() => {
                  void pedido.prompt();
                  setPedido(null);
                }}
              >
                Instalar
              </button>
            </>
          ) : (
            <span>Para instalar no iPhone: toque em Compartilhar e depois em Adicionar à Tela de Início.</span>
          )}
          <button type="button" className="lo-botao--secundario" onClick={naoAgora}>
            Agora não
          </button>
        </div>
      )}
    </>
  );
}
