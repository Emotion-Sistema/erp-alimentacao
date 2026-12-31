"use client";

/**
 * Conectar a conta do app ao totem (PR T3b, decisão 0066: H11 a H16). A pessoa aponta a câmera para o QR do totem; esta
 * página lê o código (depois do "#"), guarda por 2 minutos só nesta aba (para voltar depois de entrar na conta) e tira o
 * código do endereço. Logada, vê "Conectar ao Totem X?" com o próprio primeiro nome e confirma. O totem recebe só o primeiro
 * nome e os pontos. Depois: "Desconectar do totem" aqui mesmo.
 * PR T3b parte 2b (H113): com a conta conectada, quando o totem pede para usar o desconto ou trocar pontos, esta página mostra
 * o que vai ser usado (o tipo de verdade do desconto, o valor, o total e os prêmios) e pede os 2 números que aparecem na tela do
 * totem. Sem os 2 números, nada é usado. A página pergunta ao servidor a cada 3 segundos enquanto está conectada.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { chamar } from "../entrar/chamar";

const GUARDADO = "erp_totem_codigo";
const VALE_MS = 2 * 60 * 1000;
const FORMATO = /^[A-Za-z0-9_-]{43}$/;

type Situacao = { conta: { nome?: string } | null; entrarDisponivel: boolean };
type Previa = { totem: { ref: string; nome: string }; primeiroNome: string };
type Conexao = { totem: { nome: string }; desde: string; confirmada: boolean } | null;
type Confirmacao = {
  ref: string;
  totem: { nome: string };
  desconto: { tipo: "funcionario" | "clube"; texto: string; centavos: number } | null;
  subtotalCentavos: number;
  totalCentavos: number;
  premios: string[];
  resgatePontos: number;
  venceEm: string;
  autorizada: boolean;
  tentativasRestantes: number;
} | null;

const reais = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const VER_A_CADA_MS = 3_000;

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
  const [confirmacao, setConfirmacao] = useState<Confirmacao>(null);
  const [digitos, setDigitos] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const verConexao = useCallback(async () => {
    const r = await chamar<{ conexao: Conexao; confirmacao: Confirmacao }>("/api/loja/conta/totem-ver", {});
    if (r.ok && r.dados) {
      setConexao(r.dados.conexao);
      setConfirmacao(r.dados.confirmacao ?? null);
    }
  }, []);

  // Conectada: pergunta de novo a cada 3 s (o "Sou eu" no totem e a confirmação que o totem pedir).
  useEffect(() => {
    if (!conexao) return;
    const id = window.setInterval(() => void verConexao(), VER_A_CADA_MS);
    return () => window.clearInterval(id);
  }, [conexao, verConexao]);

  /** A conta deste aparelho e, logada com o código do totem, a prévia. Sem resposta: o aviso com "Tentar de novo". */
  const carregar = useCallback(
    async (c: string | null) => {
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
    },
    [verConexao],
  );
  useEffect(() => {
    const c = lerCodigo();
    setCodigo(c);
    void carregar(c);
  }, [carregar]);
  // Depois de "Tentar de novo": o foco vai para o aviso (se falhou de novo) ou para o título do que apareceu (L1 da revisão do
  // PR 814).
  const [foco, setFoco] = useState(0);
  const topo = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!foco) return;
    const alvo = topo.current?.querySelector<HTMLElement>("[role=alert], section, p");
    if (!alvo) return;
    alvo.setAttribute("tabindex", "-1");
    alvo.focus();
  }, [foco]);

  async function conectar() {
    if (!codigo || !previa) return;
    setOcupado(true);
    setErro("");
    const r = await chamar<{ conectado: true; totem: { nome: string } }>("/api/loja/conta/totem-conectar", { codigo, totemRef: previa.totem.ref });
    setOcupado(false);
    esquecerCodigo();
    setCodigo(null);
    setPrevia(null);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setOk(`Quase lá: no ${r.dados.totem.nome}, toque em "Sou eu" para confirmar. Depois, escolha onde vai comer.`);
    await verConexao();
  }

  async function usar() {
    if (!confirmacao) return;
    setOcupado(true);
    setErro("");
    const r = await chamar<{ autorizada: true }>("/api/loja/conta/totem-autorizar", { ref: confirmacao.ref, digitos: digitos.trim() });
    setOcupado(false);
    setDigitos("");
    if (!r.ok) {
      setErro(r.mensagem);
      return verConexao();
    }
    setOk(`Pronto: confirmado. Volte ao ${confirmacao.totem.nome} e toque em Continuar.`);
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
      <div className="lo lo-conta" data-testid="totem-sem-carregar" ref={topo}>
        <p className="lo-erro" role="alert">
          {erro}
        </p>
        <button
          type="button"
          className="lo-botao"
          onClick={() => {
            setErro("");
            void carregar(codigo).then(() => setFoco((n) => n + 1));
          }}
        >
          Tentar de novo
        </button>
      </div>
    ) : (
      <p className="lo-suave" role="status">
        Carregando…
      </p>
    );

  return (
    <div className="lo lo-conta" ref={topo}>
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
          <p className="lo-aviso-forte" role="note" data-testid="aviso-na-frente-do-totem">
            Só conecte se você está na frente do totem agora.
          </p>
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
          {!conexao.confirmada && <p className="lo-ok">Falta confirmar no totem: toque em &ldquo;Sou eu&rdquo;.</p>}
          <p>O totem mostra só seu primeiro nome e seus pontos. Ele desconecta sozinho ao pagar, ao cancelar ou depois de 90 segundos sem toque.</p>
          {confirmacao && !confirmacao.autorizada && (
            <div className="lo-cartao" aria-label="Confirmar no celular" data-testid="confirmar-no-celular">
              <h3>O {confirmacao.totem.nome} pede para usar:</h3>
              <ul>
                {confirmacao.desconto && (
                  <li>
                    {confirmacao.desconto.texto}: <b>−{reais(confirmacao.desconto.centavos)}</b>
                  </li>
                )}
                {confirmacao.premios.map((p, i) => (
                  <li key={`${p}-${i}`}>Troca de pontos: {p}</li>
                ))}
                {confirmacao.resgatePontos > 0 && <li>Saem {confirmacao.resgatePontos} pontos da sua conta.</li>}
              </ul>
              <p>
                Pedido de {reais(confirmacao.subtotalCentavos)}: você paga <b>{reais(confirmacao.totalCentavos)}</b>.
              </p>
              <p className="lo-aviso-forte" role="note">
                Só confirme se você está na frente do totem agora.
              </p>
              <label>
                Digite os 2 números que aparecem na tela do totem
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{2}"
                  maxLength={2}
                  value={digitos}
                  onChange={(e) => setDigitos(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
                  aria-describedby="tentativas-do-totem"
                />
              </label>
              <p id="tentativas-do-totem" className="lo-suave">
                {confirmacao.tentativasRestantes === 1 ? "Resta 1 tentativa." : `Restam ${confirmacao.tentativasRestantes} tentativas.`}
              </p>
              <button type="button" className="lo-botao lo-botao--largo" onClick={usar} disabled={ocupado || digitos.length !== 2}>
                Usar
              </button>
            </div>
          )}
          {confirmacao?.autorizada && <p className="lo-ok">Confirmado no celular. No totem, toque em Continuar para pagar.</p>}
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
