"use client";

/**
 * "Para confirmar": o cliente que pediu pelo QR da mesa tocou "Confirmar com o atendente" (RC-20; responsável, 25/12/2026:
 * "o app do atendente vibra e notifica desse chamado, mas sem atrapalhar a tela, pois ele pode estar fazendo pedido de outra
 * pessoa no momento").
 *
 * - Uma faixa pequena e fixa no topo (como a dos pedidos prontos), com um botão por mesa que abre a comanda dela. Sem janela,
 *   sem tirar o foco do que a pessoa está digitando: a faixa só aparece (role="status", aria-live educado).
 * - Pedido novo de confirmar: uma vibração curta (sem som e sem a notificação do sistema; o aviso da central fica como
 *   informativo). O mapa de mesas mostra o mesmo número em cada mesa.
 * - Consulta a cada 4 s (12 s com a aba escondida). Quem decide é o servidor; a faixa some quando o atendente confere e envia,
 *   ou volta ao cardápio.
 */
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MesaOcupada } from "@erp/dominio/pedidos";
import { chamar } from "./chamar";
import "./chamados-da-mesa.css";

const A_CADA_MS = 4_000;
const A_CADA_ESCONDIDA_MS = 12_000;
const CHAVE_CONHECIDOS = "erp-para-confirmar-conhecidos";

declare global {
  interface Window {
    __vibracoes?: (number | number[])[];
  }
}

const chaveDe = (c: { sessaoId: number; desde: string }) => `${c.sessaoId}@${c.desde}`;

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
    /* sem armazenamento: só perde a vibração ao trocar de página */
  }
}

/** Vibração curta (nada aqui pode quebrar a tela). Os testes de tela leem window.__vibracoes. */
function vibrarCurto() {
  const padrao = 150;
  window.__vibracoes = [...(window.__vibracoes ?? []), padrao];
  try {
    navigator.vibrate?.(padrao);
  } catch {
    /* sem vibração */
  }
}

export function ChamadosDaMesa() {
  const [mesas, setMesas] = useState<MesaOcupada[]>([]);
  const conhecidos = useRef<Set<string> | null>(null);
  const parou = useRef(false);

  const consultar = useCallback(async () => {
    if (parou.current) return;
    const r = await chamar<MesaOcupada[]>("/api/pedidos/mesas");
    if (r.status === 401 || r.status === 403) {
      parou.current = true;
      return;
    }
    if (!r.ok || !r.dados) return;
    const comPedido = r.dados.filter((m) => m.paraConfirmar.length > 0);
    // Guardado na aba: trocar de página monta de novo e não pode perder (nem repetir) a vibração.
    const antes = conhecidos.current ?? lerConhecidos();
    const agora = new Set(comPedido.flatMap((m) => m.paraConfirmar.map(chaveDe)));
    conhecidos.current = agora;
    gravarConhecidos(agora);
    if (antes && [...agora].some((k) => !antes.has(k))) vibrarCurto();
    setMesas(comPedido);
  }, []);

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
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      vivo = false;
      clearTimeout(tempo);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [consultar]);

  if (mesas.length === 0) return null;
  return (
    <div className="para-confirmar" role="status" aria-live="polite" aria-label="Clientes pedindo para confirmar" data-testid="faixa-para-confirmar">
      <span className="para-confirmar__rotulo">Para confirmar</span>
      {mesas.map((m) => (
        <Link
          key={m.pedidoId}
          href={`/atendimento/novo-pedido?pedido=${m.pedidoId}`}
          className="para-confirmar__chip"
          aria-label={`${m.nome}: ${m.paraConfirmar.map((c) => c.rotulo).join(", ")} ${m.paraConfirmar.length === 1 ? "pediu" : "pediram"} para confirmar o pedido. Abrir a mesa`}
          data-testid="chip-para-confirmar"
        >
          {m.nome}
          {m.paraConfirmar.length > 1 ? ` (${m.paraConfirmar.length})` : `: ${m.paraConfirmar[0]!.rotulo}`}
        </Link>
      ))}
    </div>
  );
}
