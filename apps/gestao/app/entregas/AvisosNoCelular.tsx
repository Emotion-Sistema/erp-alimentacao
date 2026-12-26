"use client";

/**
 * "Aviso no celular" do motoboy (E29 parte 4, decisão 0073; RC-18): a saída nova chega como notificação mesmo com a tela
 * apagada ou o aplicativo fechado (Web Push, o mesmo par de chaves da loja online, decisão 0071). A permissão do navegador
 * só é pedida no TOQUE em "Avisar neste celular". O aviso sai com a sessão ("Sair" para os avisos deste aparelho).
 * Sem suporte no navegador ou com os avisos desligados no servidor: o cartão explica e o aplicativo continua tocando com a
 * tela aberta.
 */
import { useEffect, useState } from "react";
import { Botao } from "@erp/interface";
import { inscrever, inscricaoDaChave, inscricaoDoNavegador, pedirPermissao, suporteDosAvisos } from "@erp/interface/avisos-do-navegador";
import { chamar } from "../chamar";

type Estado = "carregando" | "sem_suporte" | "desligado_no_servidor" | "desligado" | "ligando" | "ligado";

export const AVISOS_DA_EQUIPE_LIGADOS = "Pronto: a saída nova chega como aviso neste celular, mesmo com a tela apagada.";
export const AVISOS_DA_EQUIPE_BLOQUEADOS = "Os avisos estão bloqueados neste celular. Permita as notificações deste aplicativo nas configurações do navegador.";

export function AvisosNoCelular() {
  const [estado, setEstado] = useState<Estado>("carregando");
  const [chave, setChave] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");

  useEffect(() => {
    let parado = false;
    void (async () => {
      if (suporteDosAvisos() !== "tem") return setEstado("sem_suporte");
      const r = await chamar<{ chave: string | null }>("/api/entregas/avisos");
      if (parado) return;
      if (!r.ok || !r.dados?.chave) return setEstado("desligado_no_servidor");
      setChave(r.dados.chave);
      let ligado = false;
      try {
        const inscricao = await inscricaoDaChave(r.dados.chave);
        if (inscricao) {
          const c = await chamar<{ ligado: boolean }>("/api/entregas/avisos/conferir", "POST", { endpoint: inscricao.endpoint });
          ligado = !!c.dados?.ligado;
        }
      } catch {
        ligado = false;
      }
      if (!parado) setEstado(ligado ? "ligado" : "desligado");
    })();
    return () => {
      parado = true;
    };
  }, []);

  async function ligar() {
    setMensagem("");
    if (!chave) return;
    if (Notification.permission === "denied") return setMensagem(AVISOS_DA_EQUIPE_BLOQUEADOS);
    setEstado("ligando");
    try {
      const permissao = await pedirPermissao();
      if (permissao !== "granted") {
        setEstado("desligado");
        return setMensagem(AVISOS_DA_EQUIPE_BLOQUEADOS);
      }
      const r = await chamar("/api/entregas/avisos", "POST", (await inscrever(chave)).toJSON());
      if (!r.ok) {
        setEstado("desligado");
        return setMensagem(r.mensagem);
      }
      setEstado("ligado");
      setMensagem(AVISOS_DA_EQUIPE_LIGADOS);
    } catch {
      setEstado("desligado");
      setMensagem("Não deu para ligar os avisos agora. Tente de novo daqui a pouco.");
    }
  }

  async function parar() {
    setMensagem("");
    const inscricao = await inscricaoDoNavegador();
    if (inscricao) {
      const r = await chamar("/api/entregas/avisos/parar", "POST", { endpoint: inscricao.endpoint });
      if (!r.ok) return setMensagem(r.mensagem);
    }
    setEstado("desligado");
    setMensagem("Os avisos deste celular foram desligados.");
  }

  if (estado === "carregando") return null;
  return (
    <section className="en-feitas" aria-labelledby="en-avisos-titulo" data-testid="avisos-no-celular">
      <h2 id="en-avisos-titulo">Aviso no celular</h2>
      {estado === "sem_suporte" && <p className="en-suave">Este navegador não recebe avisos com a tela apagada. Deixe o aplicativo aberto: a saída nova toca dois bipes.</p>}
      {estado === "desligado_no_servidor" && <p className="en-suave">Os avisos no celular estão desligados neste servidor. Deixe o aplicativo aberto: a saída nova toca dois bipes.</p>}
      {estado === "ligado" && (
        <>
          <p data-testid="avisos-ligados">Avisos ligados neste celular: a saída nova chega mesmo com a tela apagada. Ao sair do aplicativo, os avisos param.</p>
          <Botao variante="secundario" onClick={() => void parar()}>
            Parar os avisos
          </Botao>
        </>
      )}
      {(estado === "desligado" || estado === "ligando") && (
        <>
          <p className="en-suave">Receba a saída nova como aviso neste celular, mesmo com a tela apagada. O aviso não mostra nome nem endereço do cliente.</p>
          <Botao variante="secundario" disabled={estado === "ligando"} onClick={() => void ligar()}>
            {estado === "ligando" ? "Ligando…" : "Avisar neste celular"}
          </Botao>
        </>
      )}
      {mensagem && (
        <p role="status" className="en-suave" data-testid="avisos-mensagem">
          {mensagem}
        </p>
      )}
    </section>
  );
}
