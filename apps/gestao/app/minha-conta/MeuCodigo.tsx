"use client";

/**
 * Bloco "Meu código" de Minha conta (modelo Configurações, decisão 0042, parte 11b): o código de 4 números do tablet da
 * cozinha. É um segredo: grava na hora, pelo botão do próprio bloco (`POST /api/eu/codigo`), e não entra numa barra de
 * "Alterações não salvas". O servidor confere as regras (sem repetir, sem sequência) e a mensagem dele aparece aqui.
 */
import { useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { Bloco } from "../configuracoes/contexto";
import { Campo } from "../Campo";
import { chamar } from "../chamar";

export function MeuCodigo() {
  const [mensagem, setMensagem] = useState<{ tipo: "sucesso" | "perigo"; texto: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [gravando, setGravando] = useState(false);

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMensagem(null);
    setGravando(true);
    const r = await chamar("/api/eu/codigo", "POST", { codigo });
    setGravando(false);
    if (r.ok) {
      setMensagem({ tipo: "sucesso", texto: "Seu código foi trocado." });
      setCodigo("");
    } else setMensagem({ tipo: "perigo", texto: r.mensagem });
  }

  return (
    <Bloco
      id="codigo"
      titulo="Meu código"
      explicacao="É o código que você digita no tablet da cozinha ou da cafeteria. Regras: 4 números, sem repetir (como 1111) e sem sequência (como 1234). Ninguém mais vê o seu código."
    >
      <form className="mc-codigo" onSubmit={(e) => void enviar(e)} noValidate>
        <Campo
          rotulo="Novo código de 4 números"
          explicacao="Só números, 4 no total. Não pode repetir (1111) nem ser sequência (1234)."
          exemplo="4827 (invente o seu e não conte para ninguém)."
          inputMode="numeric"
          maxLength={4}
          autoComplete="off"
          className="mc-codigo__campo"
          value={codigo}
          onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))}
        />
        <Botao type="submit" disabled={gravando}>
          Trocar meu código
        </Botao>
      </form>
      <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
    </Bloco>
  );
}
