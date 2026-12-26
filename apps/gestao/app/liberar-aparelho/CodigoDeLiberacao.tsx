"use client";

/**
 * O aparelho novo usa o código de liberação (decisão 0075, seção 4, item 2): lido do QR (o código vem depois do # do
 * endereço, que o navegador não manda ao servidor) ou digitado (o computador sem câmera e o código do terminal do
 * servidor). Sem sessão: a rota pública confere o código, uma vez só e dentro do prazo, e grava o cookie do aparelho.
 */
import { useEffect, useRef, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { normalizarCodigoDoAparelho } from "@erp/dominio/aparelhos";
import { Campo } from "../Campo";
import { chamar } from "../chamar";
import "./liberar-aparelho.css";

type Resultado = { liberado: boolean; nome: string; jaEstava: boolean };

/**
 * O código depois do # do endereço (ABCDE-FGHJK), ou nada. Tira o # do endereço ANTES de ler (não fica no histórico, nem
 * quando o que veio está torto), e um # torto (ex.: "%E0") só vira "sem código", sem quebrar a página.
 */
function codigoDoEndereco(): string | null {
  const cru = window.location.hash.replace(/^#/, "");
  if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!cru) return null;
  let bruto: string;
  try {
    bruto = decodeURIComponent(cru);
  } catch {
    return null;
  }
  return normalizarCodigoDoAparelho(bruto) ? bruto : null;
}

export function CodigoDeLiberacao({ lerDoEndereco = false, aoLiberar }: { lerDoEndereco?: boolean; aoLiberar?: (r: Resultado) => void }) {
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [pronto, setPronto] = useState<Resultado | null>(null);

  async function liberar(valor: string) {
    setErro("");
    if (!normalizarCodigoDoAparelho(valor)) return setErro("O código tem 10 letras e números (não tem 0, O, 1, I nem L). Confira e digite de novo.");
    setEnviando(true);
    const r = await chamar<Resultado>("/api/aparelho/liberar", "POST", { codigo: valor });
    setEnviando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setPronto(r.dados);
    aoLiberar?.(r.dados);
  }

  const lido = useRef(false);
  useEffect(() => {
    if (!lerDoEndereco || lido.current) return;
    lido.current = true;
    const c = codigoDoEndereco();
    if (c) {
      setCodigo(c);
      void liberar(c);
    }
  }, [lerDoEndereco]);

  if (pronto)
    return (
      <Aviso tipo="sucesso" data-testid="aparelho-liberado">
        {pronto.jaEstava ? `Este aparelho já estava liberado ("${pronto.nome}").` : `Pronto: este aparelho foi liberado como "${pronto.nome}".`} Agora entre com a sua matrícula (ou
        usuário) e a senha.
      </Aviso>
    );

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void liberar(codigo);
      }}
      data-testid="form-codigo-de-liberacao"
    >
      {erro && (
        <Aviso tipo="perigo" data-testid="erro-codigo-de-liberacao">
          {erro}
        </Aviso>
      )}
      <Campo
        rotulo="Código de liberação"
        explicacao="O código que aparece embaixo do QR, na conta de um sócio, do administrador ou do programador (ou pelo código do servidor). Ele vale 2 minutos e serve uma vez só."
        exemplo="ABCDE-FGHJK (o hífen não precisa)."
        name="codigo"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={20}
        required
        value={codigo}
        onChange={(e) => setCodigo(e.target.value)}
        data-testid="codigo-de-liberacao"
      />
      <Botao type="submit" variante="primario" disabled={enviando} data-testid="enviar-codigo-de-liberacao">
        {enviando ? "Liberando..." : "Liberar este aparelho"}
      </Botao>
    </form>
  );
}
