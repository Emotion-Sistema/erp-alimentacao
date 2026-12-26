"use client";

import { useState, type FormEvent } from "react";
import { parearOAparelho } from "../../fonte/servidor";

/** O código tem 10 caracteres (sem 0, O, 1, I nem L); aceita digitado com hífen, espaço e minúsculas (o servidor confere). */
export function Parear() {
  const [codigo, setCodigo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [pareado, setPareado] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      const t = await parearOAparelho(codigo);
      setPareado(t.nome);
      // O totem volta para a tela de descanso, já pareado.
      setTimeout(() => window.location.assign("/"), 1500);
    } catch (x) {
      setErro(x instanceof Error ? x.message : "Não deu para parear agora. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="parear" aria-label="Parear este totem">
      <img className="parear__logo" src="/marca/logo-completa.webp" alt="E-MOTION" />
      {pareado ? (
        <p className="parear__ok" role="status">
          Pronto: este aparelho é o {pareado}.
        </p>
      ) : (
        <form className="parear__form" onSubmit={(e) => void enviar(e)} noValidate>
          <h1 className="titulo">Parear este totem</h1>
          <p>Digite o código que apareceu na gestão (Configurações, Totens). Ele vale 10 minutos e serve uma vez só.</p>
          <label className="parear__campo">
            <span>Código do totem</span>
            <input
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              maxLength={40}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              placeholder="ABCDE-FGHJK"
              required
            />
          </label>
          {erro && (
            <p className="parear__erro" role="alert">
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
