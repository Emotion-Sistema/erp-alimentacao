"use client";

/** Imprimir e baixar a linha do tempo em planilha (CSV, abre no Excel e no Google Planilhas). */
import { Botao } from "@erp/interface";
import { textoDaDuracao, type LinhaDoTempo } from "@erp/dominio/pedidos";

const celula = (v: string) => {
  // Texto que começa com = + - @ (ou tabulação e retorno) vira fórmula na planilha: vai com apóstrofo na frente.
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${t.replace(/"/g, '""')}"`;
};

export function AcoesDaLinha({ linha }: { linha: LinhaDoTempo }) {
  function baixar() {
    const quando = (iso: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: linha.fuso }).format(new Date(iso));
    const linhas = [
      ["Quando", "O que", "Quem", "Onde", "Parte", "Desde o anterior", "Atraso"],
      ...linha.eventos.map((e) => [
        quando(e.em),
        e.texto,
        e.quem ?? "",
        e.onde ?? "",
        e.parte === null ? "" : String(e.parte),
        e.desdeAnteriorS === null ? "" : textoDaDuracao(e.desdeAnteriorS),
        e.atraso ? "sim" : "",
      ]),
    ];
    const csv = "﻿" + linhas.map((l) => l.map(celula).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `pedido-${linha.id}-linha-do-tempo.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="balcao-acoes historico__acoes">
      <Botao variante="secundario" onClick={() => window.print()}>
        Imprimir
      </Botao>
      <Botao variante="secundario" onClick={baixar}>
        Baixar planilha
      </Botao>
    </div>
  );
}
