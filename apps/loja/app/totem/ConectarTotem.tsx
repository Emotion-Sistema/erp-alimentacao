"use client";

/**
 * Conectar a conta do app ao totem (PR T3b, decisão 0066: H11 a H16). A pessoa aponta a câmera para o QR do totem; esta
 * página lê o código (depois do "#"), guarda por 2 minutos só nesta aba (para voltar depois de entrar na conta) e tira o
 * código do endereço. Logada, vê "Conectar ao Totem X?" com o próprio primeiro nome e confirma. O totem recebe só o primeiro
 * nome e os pontos. Depois: "Desconectar do totem" aqui mesmo.
 */
import { useCallback, useEffect, useState } from "react";
import { chamar } from "../entrar/chamar";

const GUARDADO = "erp_totem_codigo";
const VALE_MS = 2 * 60 * 1000;
const FORMATO = /^[A-Za-z0-9_-]{43}$/;

type Situacao = { conta: { nome?: string } | null; entrarDisponivel: boolean };
type Previa = { totem: { id: number; nome: string }; primeiroNome: string };
type Conexao = { totem: { nome: string }; desde: string } | null;

/** O código do endereço (e tira do endereço) ou o guardado nesta aba há menos de 2 minutos. */
function lerCodigo(): string | null {
  try {
    const doEndereco = window.location.hash.replace(/^#/, "");
    if (doEndereco) {
      window.history.replaceState(null, "", window.location.pathname);
      if (FORMATO.test(doEndereco)) {
        sessionStorage.setItem(GUARDADO, JSON.stringify({ codigo: doEndereco, em: Date.now() }));
        return doEndereco;
      }
    }
    const g = JSON.parse(sessionStorage.getItem(GUARDADO) ?? "null") as { codigo?: unknown; em?: unknown } | null;
    if (g && typeof g.codigo === "string" && FORMATO.test(g.codigo) && typeof g.em === "number" && Date.now() - g.em < VALE_MS) return g.codigo;
    sessionStorage.removeItem(GUARDADO);
  } catch {
    // Sem acesso ao armazenamento da aba: segue sem código guardado.
  }
  return null;
}
const esquecerCodigo = () => {
  try {
    sessionStorage.removeItem(GUARDADO);
  } catch {
    // nada a fazer
  }
};

export function ConectarTotem() {
  const [codigo, setCodigo] = useState<string | null>(null);
  const [situacao, setSituacao] = useState<Situacao | null>(null);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [conexao, setConexao] = useState<Conexao>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const verConexao = useCallback(async () => {
    const r = await chamar<{ conexao: Conexao }>("/api/loja/conta/totem-ver", {});
    if (r.ok && r.dados) setConexao(r.dados.conexao);
  }, []);

  useEffect(() => {
    const c = lerCodigo();
    setCodigo(c);
    void (async () => {
      const s = await chamar<Situacao>("/api/loja/conta");
      if (!s.ok || !s.dados) return setErro(s.mensagem);
      setSituacao(s.dados);
      if (!s.dados.conta) return;
      if (!c) return verConexao();
      const p = await chamar<Previa>("/api/loja/conta/totem-previa", { codigo: c });
      if (p.ok && p.dados) setPrevia(p.dados);
      else {
        esquecerCodigo();
        setCodigo(null);
        setErro(p.mensagem);
      }
    })();
  }, [verConexao]);

  async function conectar() {
    if (!codigo || !previa) return;
    setOcupado(true);
    setErro("");
    const r = await chamar<{ conectado: true; totem: { nome: string } }>("/api/loja/conta/totem-conectar", { codigo, totemId: previa.totem.id });
    setOcupado(false);
    esquecerCodigo();
    setCodigo(null);
    setPrevia(null);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setOk(`Pronto! Você está conectado ao ${r.dados.totem.nome}. Continue no totem: escolha onde vai comer.`);
    await verConexao();
  }

  async function desconectar() {
    setOcupado(true);
    setErro("");
    const r = await chamar<{ desconectou: boolean }>("/api/loja/conta/totem-sair", {});
    setOcupado(false);
    if (!r.ok) return setErro(r.mensagem);
    setOk("Você saiu do totem. O pedido continua lá, sem a sua conta.");
    setConexao(null);
  }

  if (!situacao)
    return erro ? (
      <p className="lo-erro" role="alert">
        {erro}
      </p>
    ) : (
      <p className="lo-suave">Carregando…</p>
    );

  return (
    <div className="lo lo-conta">
      <div aria-live="polite">
        {erro && (
          <p className="lo-erro" role="alert">
            {erro}
          </p>
        )}
        {ok && (
          <p className="lo-ok" role="status">
            {ok}
          </p>
        )}
      </div>
      {!situacao.conta ? (
        <section className="lo-cartao" aria-label="Entrar para conectar">
          {situacao.entrarDisponivel ? (
            <>
              <p>Para usar sua conta no totem, entre nela (o código chega no seu e-mail). Depois, volte aqui em até 2 minutos.</p>
              <a className="lo-botao lo-botao--link" href="/entrar?volta=/totem">
                Entrar na minha conta
              </a>
            </>
          ) : (
            <p>A conta ainda não está disponível. Você pode pedir no totem sem conta.</p>
          )}
        </section>
      ) : previa ? (
        <section className="lo-cartao" aria-label="Conectar ao totem">
          <h2>Conectar ao {previa.totem.nome}?</h2>
          <p>
            Você vai entrar como <b>{previa.primeiroNome}</b>. O totem mostra só seu primeiro nome e seus pontos.
          </p>
          <button type="button" className="lo-botao lo-botao--largo" onClick={conectar} disabled={ocupado}>
            Conectar
          </button>
          <a className="lo-botao lo-botao--secundario lo-botao--link" href="/entrar">
            Não sou eu
          </a>
        </section>
      ) : conexao ? (
        <section className="lo-cartao" aria-label="Conectado ao totem">
          <h2>Conectado ao {conexao.totem.nome}</h2>
          <p>O totem mostra só seu primeiro nome e seus pontos. Ele desconecta sozinho ao pagar, ao cancelar ou depois de 90 segundos sem toque.</p>
          <button type="button" className="lo-botao lo-botao--secundario lo-botao--largo" onClick={desconectar} disabled={ocupado}>
            Desconectar do totem
          </button>
        </section>
      ) : (
        !erro &&
        !ok && (
          <section className="lo-cartao">
            <p>Para conectar, toque em &ldquo;Tenho o app&rdquo; no totem e aponte a câmera do celular para o código que aparecer.</p>
          </section>
        )
      )}
    </div>
  );
}
