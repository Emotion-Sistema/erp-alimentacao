"use client";

import { useState, type FormEvent } from "react";
import { parearATv } from "../../../fonte/painel-servidor";

/**
 * A tela de parear a TV: simples, só para alguém da casa (com o controle ou um teclado ligado à TV). O código tem 10 caracteres
 * (sem 0, O, 1, I nem L) e aceita hífen, espaço e minúsculas (o servidor confere). Pareada, vai para o painel; o endereço da
 * página (a escolha da fonte, nos testes) vai junto.
 */
export function ParearTv() {
  const [codigo, setCodigo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pareada, setPareada] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      const t = await parearATv(codigo);
      setPareada(t.nome);
      setTimeout(() => window.location.assign(`/painel${window.location.search}`), 1500);
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não deu para parear agora. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="parear parear--tv" aria-label="Parear esta TV">
      <img className="parear__logo" src="/marca/logo-completa.webp" alt="E-MOTION" />
      {pareada ? (
        <p className="parear__ok" role="status">
          Pronto: esta TV é a {pareada}. Abrindo o painel de senhas…
        </p>
      ) : (
        <form className="parear__form" onSubmit={(e) => void enviar(e)} noValidate>
          <h1 className="titulo">Parear esta TV</h1>
          <p>Digite o código que apareceu na gestão (Configurações, Totens e TVs). Ele vale 10 minutos e serve uma vez só.</p>
          <label className="parear__campo">
            <span>Código da TV</span>
            <input
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              maxLength={40}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              placeholder="ABCDE-FGHJK"
              aria-describedby={erro ? "parear-tv-erro" : undefined}
              required
            />
          </label>
          {erro && (
            <p className="parear__erro" role="alert" id="parear-tv-erro">
              {erro}
            </p>
          )}
          <button type="submit" className="botao botao--largo" disabled={enviando || codigo.trim().length < 10}>
            {enviando ? "Pareando..." : "Parear"}
          </button>
        </form>
      )}
    </main>
  );
}
