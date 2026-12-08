"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Aviso, Botao } from "@erp/interface";
import { Campo } from "./Campo";
import { chamar } from "./chamar";
import { LUGAR_DO_AVISO_DO_TURNO } from "./lugares-da-casca";

/** Um aviso da caixa da pessoa (GET /api/avisos), como o servidor devolve. */
export type AvisoDaCaixa = {
  id: string;
  criadoEm: string;
  tipo: string;
  texto: string;
  prioridade: "urgente" | "normal" | "informativo";
  natureza: "operacional" | "comunicado" | "alerta";
  autorNome: string | null;
  situacao: "novo" | "visto" | "resolvido";
  vistoEm: string | null;
  resolvidoEm: string | null;
};

/** A central de alertas avisa o sino quando marca vistos ou resolve (o número do sino muda na hora). */
export const EVENTO_AVISOS_MUDARAM = "erp:avisos-mudaram";

const A_CADA_MS = 15_000;
const A_CADA_ESCONDIDA_MS = 30_000;

/** Bipe curto (dois se urgente), vibração e notificação do sistema. Tudo opcional: nada aqui pode quebrar a central. */
async function avisarNoAparelho(novos: AvisoDaCaixa[], audio: { current: AudioContext | null }) {
  const urgente = novos.some((n) => n.prioridade === "urgente");
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      audio.current ??= new Ctx();
      const ctx = audio.current;
      if (ctx.state === "suspended") await ctx.resume();
      for (let i = 0; i < (urgente ? 2 : 1); i++) {
        const osc = ctx.createOscillator();
        const ganho = ctx.createGain();
        osc.frequency.value = 880;
        ganho.gain.value = 0.15;
        osc.connect(ganho).connect(ctx.destination);
        const ini = ctx.currentTime + i * 0.3;
        osc.start(ini);
        osc.stop(ini + 0.15);
      }
    }
  } catch {
    /* sem som: segue */
  }
  try {
    navigator.vibrate?.(urgente ? [200, 100, 200] : 200);
  } catch {
    /* sem vibração */
  }
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const titulo = novos.length > 1 ? `${novos.length} avisos novos` : "Aviso novo";
      // Na tela bloqueada outros podem ver: o texto só aparece dentro do aplicativo.
      const urgentes = novos.filter((a) => a.prioridade === "urgente").length;
      const corpo = urgentes > 0 ? "Há aviso urgente. Abra o aplicativo para ver." : "Abra o aplicativo para ver.";
      const registro = await navigator.serviceWorker?.getRegistration();
      if (registro) await registro.showNotification(titulo, { body: corpo, tag: "avisos" });
      else new Notification(titulo, { body: corpo, tag: "avisos" });
    }
  } catch {
    /* sem notificação */
  }
}

type Turno = { noTurno: boolean; turnoAcabou: boolean; podeContinuar: boolean; recebeAte: string | null; turnoAtual: { nome: string; fim: string } | null };
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

const CHAVE_CONHECIDOS = "erp-avisos-conhecidos";
function lerConhecidos(): Set<string> | null {
  try {
    const v = sessionStorage.getItem(CHAVE_CONHECIDOS);
    return v ? new Set(JSON.parse(v) as string[]) : null;
  } catch {
    return null;
  }
}
function gravarConhecidos(ids: Set<string>) {
  try {
    sessionStorage.setItem(CHAVE_CONHECIDOS, JSON.stringify([...ids]));
  } catch {
    /* sem armazenamento: só perde o bipe ao trocar de página */
  }
}

export function CentralDeAvisos() {
  const [avisos, setAvisos] = useState<AvisoDaCaixa[]>([]);
  const [erro, setErro] = useState("");
  const [turno, setTurno] = useState<Turno | null>(null);
  const [senha, setSenha] = useState("");
  const conhecidos = useRef<Set<string> | null>(null);
  const parou = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const atual = usePathname();
  // O aviso do fim do turno vai para o começo do conteúdo (o lugar fica na Casca), não para o topo: no topo ele
  // esticava a fileira de ícones e a página passava da tela no celular (conferência final da decisão 0042).
  const [lugarDoAvisoDoTurno, setLugarDoAvisoDoTurno] = useState<HTMLElement | null>(null);
  useEffect(() => setLugarDoAvisoDoTurno(document.getElementById(LUGAR_DO_AVISO_DO_TURNO)), [atual]);

  const consultar = useCallback(async () => {
    if (parou.current) return;
    const r = await chamar<AvisoDaCaixa[]>("/api/avisos");
    if (r.status === 401) {
      parou.current = true;
      return;
    }
    if (!r.ok || !r.dados) return;
    const lista = r.dados;
    // Guardado na aba: trocar de página monta a central de novo e não pode perder o bipe.
    const antes = conhecidos.current ?? lerConhecidos();
    conhecidos.current = new Set(lista.map((a) => a.id));
    gravarConhecidos(conhecidos.current);
    if (antes) {
      const novos = lista.filter((a) => a.situacao === "novo" && !antes.has(a.id) && a.prioridade !== "informativo");
      if (novos.length > 0) void avisarNoAparelho(novos, audio);
    }
    setAvisos(lista);
    const t = await chamar<Turno>("/api/eu/turno");
    if (t.ok && t.dados) setTurno(t.dados);
  }, []);

  // Consulta ao montar, a cada 15 s (30 s com a aba escondida) e quando a janela volta ao foco.
  useEffect(() => {
    let tempo: ReturnType<typeof setTimeout>;
    let vivo = true;
    const agendar = () => {
      tempo = setTimeout(
        async () => {
          await consultar();
          if (vivo && !parou.current) agendar();
        },
        document.hidden ? A_CADA_ESCONDIDA_MS : A_CADA_MS,
      );
    };
    void consultar().then(() => vivo && !parou.current && agendar());
    const aoVoltar = () => {
      if (!document.hidden) void consultar();
    };
    window.addEventListener("focus", aoVoltar);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      vivo = false;
      clearTimeout(tempo);
      window.removeEventListener("focus", aoVoltar);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [consultar]);

  // Notificação já permitida: registra o service worker (pedir a permissão fica na central de alertas).
  useEffect(() => {
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "granted") void navigator.serviceWorker?.register("/sw.js").catch(() => undefined);
    } catch {
      /* sem notificação */
    }
  }, []);

  // Ao trocar de tela, e quando a central de alertas marca vistos ou resolve, o número do sino é conferido de novo.
  const telaAnterior = useRef(atual);
  useEffect(() => {
    if (telaAnterior.current === atual) return;
    telaAnterior.current = atual;
    void consultar();
  }, [atual, consultar]);
  useEffect(() => {
    const mudou = () => void consultar();
    window.addEventListener(EVENTO_AVISOS_MUDARAM, mudou);
    return () => window.removeEventListener(EVENTO_AVISOS_MUDARAM, mudou);
  }, [consultar]);

  async function continuar() {
    const r = await chamar<Turno>("/api/eu/turno", "POST", { senha });
    setSenha("");
    if (r.ok && r.dados) setTurno(r.dados);
    else setErro(r.mensagem);
  }

  // O servidor já manda só os avisos que o cargo abre (a regra da central). Os itens em reposição contam como
  // um só, como o cartão da central ("avisos mais calmos", E10).
  const juntaveis = (a: AvisoDaCaixa) => a.tipo === "estoque.repor" && a.prioridade !== "urgente" && a.situacao !== "resolvido";
  const novos = avisos.filter((a) => a.situacao === "novo" && !juntaveis(a)).length + (avisos.some((a) => a.situacao === "novo" && juntaveis(a)) ? 1 : 0);
  const rotulo = novos > 0 ? `Alertas: ${novos} ${novos === 1 ? "alerta novo" : "alertas novos"}` : "Alertas: nenhum alerta novo";
  return (
    <div className="avisos">
      {turno?.turnoAcabou &&
        lugarDoAvisoDoTurno &&
        createPortal(
          <Aviso tipo="atencao" data-testid="turno-acabou">
            {turno.noTurno && turno.recebeAte
              ? `Seu turno acabou. Você ainda recebe avisos até ${hora(turno.recebeAte)} para passar o turno; depois, saia para a próxima pessoa entrar.`
              : "Você está fora do seu turno: os avisos do turno não chegam mais para você. Saia para a próxima pessoa entrar."}
            {turno.podeContinuar && turno.turnoAtual && (
              <form
                className="avisos__continuar"
                onSubmit={(e) => {
                  e.preventDefault();
                  void continuar();
                }}
              >
                <Campo
                  rotulo="Precisa ficar? Digite sua senha"
                  explicacao="Só quem precisa continuar depois do fim do turno digita a própria senha. Serve para confirmar que é você."
                  exemplo="A mesma senha que você usa para entrar no sistema."
                  type="password"
                  autoComplete="current-password"
                  value={senha}
                  onChange={(e) => setSenha(e.target.value)}
                  required
                />
                <Botao type="submit" variante="secundario">
                  Continuo no {turno.turnoAtual.nome}
                </Botao>
                {erro && <span role="alert">{erro}</span>}
              </form>
            )}
          </Aviso>,
          lugarDoAvisoDoTurno,
        )}
      {/* O sino abre a central de alertas (decisão 0042, parte 3). */}
      <Link href="/avisos" className="avisos__sino" aria-label={rotulo} aria-current={atual === "/avisos" ? "page" : undefined} data-testid="sino">
        <span aria-hidden="true">Alertas</span>
        {novos > 0 && (
          <span className="avisos__contador" data-testid="avisos-contador" aria-hidden="true">
            {novos}
          </span>
        )}
      </Link>
    </div>
  );
}
