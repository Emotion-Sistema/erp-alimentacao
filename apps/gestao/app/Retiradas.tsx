"use client";

/**
 * Aviso de pedido pronto no aparelho do atendente (E15; RC-10 §6; decisão 0036).
 *
 * - Faixa fixa no topo: o que está pronto esperando alguém buscar e o que eu peguei e falta entregar.
 * - Aviso novo para mim (ou que subiu para todos): bipe, vibração e a janela com a mesa, os itens e
 *   onde buscar, com "Peguei". Depois de pegar, "Entregue" na mesa. No pedido de entrega da loja online (E29, decisão
 *   0073), o botão diz "Levei ao caixa": quem entrega ao cliente é o motoboy.
 * - Consulta a cada 3 s (10 s com a aba escondida). Quem decide tudo é o servidor: tocar duas vezes
 *   não avisa nem pega em dobro.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { NOME_DO_LOCAL_DE_RETIRADA, type MinhasRetiradas, type RetiradaNaTela } from "@erp/dominio/producao";
import { chamar } from "./chamar";
import "./retiradas.css";

const A_CADA_MS = 3_000;
const A_CADA_ESCONDIDA_MS = 10_000;
const CHAVE_CONHECIDAS = "erp-retiradas-conhecidas";

declare global {
  interface Window {
    __sons?: string[];
  }
}

function lerConhecidas(): Set<number> | null {
  try {
    const v = sessionStorage.getItem(CHAVE_CONHECIDAS);
    return v ? new Set(JSON.parse(v) as number[]) : null;
  } catch {
    return null;
  }
}
function gravarConhecidas(ids: Set<number>) {
  try {
    sessionStorage.setItem(CHAVE_CONHECIDAS, JSON.stringify([...ids]));
  } catch {
    /* sem armazenamento: só perde o bipe ao trocar de página */
  }
}

/** Dois bipes e vibração. Nada aqui pode quebrar a tela. */
async function tocarAviso(audio: { current: AudioContext | null }) {
  window.__sons = [...(window.__sons ?? []), "retirada"];
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      audio.current ??= new Ctx();
      const ctx = audio.current;
      if (ctx.state === "suspended") await ctx.resume();
      for (let i = 0; i < 2; i++) {
        const osc = ctx.createOscillator();
        const ganho = ctx.createGain();
        osc.frequency.value = i === 0 ? 660 : 990;
        ganho.gain.value = 0.18;
        osc.connect(ganho).connect(ctx.destination);
        const ini = ctx.currentTime + i * 0.22;
        osc.start(ini);
        osc.stop(ini + 0.18);
      }
    }
  } catch {
    /* sem som */
  }
  try {
    navigator.vibrate?.([250, 120, 250]);
  } catch {
    /* sem vibração */
  }
}

const juntar = (lista: string[]) => (lista.length <= 1 ? (lista[0] ?? "") : `${lista.slice(0, -1).join(", ")} e ${lista[lista.length - 1]}`);
export const ondeBuscar = (r: RetiradaNaTela) => juntar(r.locais.map((l) => NOME_DO_LOCAL_DE_RETIRADA[l]));
const titulo = (r: RetiradaNaTela) => (r.parte === "tudo" ? `Pronto: ${r.rotulo}` : `Pronto: ${r.rotulo}, parte da ${r.parte}`);

export function Retiradas() {
  const [dados, setDados] = useState<MinhasRetiradas | null>(null);
  const [aberta, setAberta] = useState<number | null>(null);
  const [erro, setErro] = useState("");
  /** Recado que fica na faixa por alguns segundos (ex.: "Fulano já pegou"), mesmo se a janela fechar. */
  const [recado, setRecado] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const conhecidas = useRef<Set<number> | null>(null);
  const parou = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const janela = useRef<HTMLDialogElement>(null);

  const consultar = useCallback(async () => {
    if (parou.current) return;
    const r = await chamar<MinhasRetiradas>("/api/retiradas");
    if (r.status === 401 || r.status === 403) {
      parou.current = true;
      return;
    }
    if (!r.ok || !r.dados) return;
    const d = r.dados;
    // Guardado na aba: trocar de página monta de novo e não pode perder (nem repetir) o bipe.
    const antes = conhecidas.current ?? lerConhecidas();
    const paraMim = d.aguardando.filter((x) => x.paraMim);
    conhecidas.current = new Set(paraMim.map((x) => x.id));
    gravarConhecidas(conhecidas.current);
    const novas = paraMim.filter((x) => !antes?.has(x.id));
    if (novas.length > 0) {
      void tocarAviso(audio);
      if (d.podePegar) setAberta((atual) => atual ?? novas[0]!.id);
    }
    setDados(d);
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

  const atual = aberta === null ? null : (dados?.aguardando.find((x) => x.id === aberta) ?? dados?.aEntregar.find((x) => x.id === aberta) ?? null);
  const paraEntregar = atual !== null && (dados?.aEntregar.some((x) => x.id === atual.id) ?? false);

  // A janela abre e fecha junto com o estado (e fecha sozinha quando o aviso some).
  useEffect(() => {
    const d = janela.current;
    if (!d) return;
    if (atual && !d.open) d.showModal();
    if (!atual && d.open) d.close();
  }, [atual]);

  async function agir(caminho: "peguei" | "entregue", r: RetiradaNaTela) {
    setErro("");
    setOcupado(true);
    const resp = await chamar(`/api/retiradas/${caminho}`, "POST", { retiradaId: r.id });
    setOcupado(false);
    if (!resp.ok) {
      setErro(resp.mensagem);
      // O aviso pode sumir na consulta (outra pessoa pegou): o recado fica na faixa.
      setRecado(resp.mensagem);
      await consultar();
      return;
    }
    if (caminho === "entregue") setAberta(null);
    await consultar();
  }

  useEffect(() => {
    if (!recado) return;
    const t = setTimeout(() => setRecado(""), 8_000);
    return () => clearTimeout(t);
  }, [recado]);

  function fechar() {
    setErro("");
    setAberta(null);
  }

  const aguardando = dados?.aguardando ?? [];
  const aEntregar = dados?.aEntregar ?? [];
  const temAlgo = aguardando.length > 0 || aEntregar.length > 0;

  return (
    <>
      {recado && !atual && (
        <div className="retiradas retiradas--recado" role="alert" data-testid="recado-retirada">
          {recado}
        </div>
      )}
      {temAlgo && (
        <div className="retiradas" role="region" aria-label="Pedidos prontos" data-testid="faixa-retiradas">
          {aguardando.length > 0 && (
            <div className="retiradas__grupo">
              <span className="retiradas__rotulo">Pronto para buscar</span>
              {aguardando.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="retiradas__chip"
                  data-subiu={r.subiu ? "sim" : undefined}
                  onClick={() => setAberta(r.id)}
                  aria-label={`${titulo(r)}. Buscar em ${ondeBuscar(r)}`}
                >
                  {r.rotulo}
                </button>
              ))}
            </div>
          )}
          {aEntregar.length > 0 && (
            <div className="retiradas__grupo">
              <span className="retiradas__rotulo">A entregar</span>
              {aEntregar.map((r) => (
                <button key={r.id} type="button" className="retiradas__chip retiradas__chip--meu" onClick={() => setAberta(r.id)} aria-label={`Entregar ${r.rotulo}`}>
                  {r.rotulo}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <dialog ref={janela} className="retiradas__janela" aria-labelledby="retirada-titulo" onClose={fechar} data-testid="aviso-retirada">
        {atual && (
          <>
            <h2 id="retirada-titulo" className="retiradas__titulo">
              {titulo(atual)}
            </h2>
            <div className="retiradas__corpo">
              <p className="retiradas__onde">
                Buscar em: <strong>{ondeBuscar(atual)}</strong>
              </p>
              <ul className="retiradas__itens">
                {atual.itens.map((i, k) => (
                  <li key={k}>
                    <strong>{i.quantidade}x</strong> {i.descricao}
                  </li>
                ))}
              </ul>
              {atual.subiu && !paraEntregar && <p className="retiradas__nota">Aviso para todos (era de {atual.paraQuem}). Quem puder, busque.</p>}
              {atual.entrega && <p className="retiradas__nota">Pedido de entrega: leve ao caixa, que entrega ao motoboy.</p>}
              {erro && <Aviso tipo="perigo">{erro}</Aviso>}
              <div className="retiradas__acoes">
                {paraEntregar ? (
                  <Botao onClick={() => void agir("entregue", atual)} disabled={ocupado}>
                    {atual.entrega ? "Levei ao caixa" : "Entregue"}
                  </Botao>
                ) : (
                  dados?.podePegar && (
                    <Botao onClick={() => void agir("peguei", atual)} disabled={ocupado}>
                      Peguei
                    </Botao>
                  )
                )}
                <Botao variante="secundario" onClick={fechar}>
                  {paraEntregar || dados?.podePegar ? "Depois" : "Fechar"}
                </Botao>
              </div>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
