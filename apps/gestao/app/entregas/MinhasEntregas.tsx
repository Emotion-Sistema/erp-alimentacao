"use client";

/**
 * Minhas entregas, o aplicativo do motoboy (E29 parte 1, decisão 0073; RC-14), no celular Android da empresa.
 *
 * - Só as saídas dele (o servidor filtra; a de outro motoboy responde "não encontrada").
 * - Saída recebida: "Aceitar a saída". Aceita: "Saí" (a saída inteira). Na rua, em cada pedido: Abrir no mapa (o aplicativo
 *   de navegação do celular), Ligar e WhatsApp (o telefone só vem do servidor durante a entrega), Cheguei, Entregue e Não
 *   entregue (com o motivo).
 * - Pergunta ao servidor a cada 5 s (15 s com a tela escondida); saída nova toca dois bipes e vibra. Repetir um toque não
 *   duplica nada (o servidor grava cada passo uma vez só).
 * - Sem código de confirmação (parte 2) e sem dinheiro (pagar na entrega está desligado; parte 3 e 5).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao, SeloDeSituacao, type Situacao } from "@erp/interface";
import {
  enderecoNoMapa,
  MOTIVOS_NAO_ENTREGUE,
  NOME_DA_SITUACAO_DA_ENTREGA,
  NOME_DO_MOTIVO,
  TERMINOU,
  whatsappDo,
  type EntregaDoMotoboy,
  type MinhasEntregas as Dados,
  type MotivoNaoEntregue,
  type SaidaDoMotoboy,
  type SituacaoDaEntrega,
} from "@erp/dominio/entregas";
import { reais } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { AreaDeTexto, BotaoExemplos, Selecao } from "../Campo";
import "./entregas.css";

const A_CADA_MS = 5_000;
const A_CADA_ESCONDIDA_MS = 15_000;
const CHAVE_CONHECIDAS = "erp-saidas-conhecidas";

const COR: Record<SituacaoDaEntrega, Situacao> = {
  recebida: "atencao",
  aceita: "info",
  saiu: "info",
  cheguei: "info",
  entregue: "ok",
  nao_entregue: "urgente",
  tirada: "inativo",
  cancelada: "urgente",
};
const NOME_DA_SAIDA: Record<SaidaDoMotoboy["situacao"], string> = { recebida: "Nova", aceita: "Aceita", na_rua: "Na rua", terminada: "Terminada" };
const COR_DA_SAIDA: Record<SaidaDoMotoboy["situacao"], Situacao> = { recebida: "atencao", aceita: "info", na_rua: "info", terminada: "inativo" };
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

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

/** Dois bipes e vibração (como o aviso do atendente). Nada aqui pode quebrar a tela. */
async function tocarAviso(audio: { current: AudioContext | null }) {
  window.__sons = [...(window.__sons ?? []), "saida"];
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

export function MinhasEntregas() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ocupado, setOcupado] = useState(false);
  /** A entrega com o "Não entregue" aberto (escolher o motivo). */
  const [naoEntregue, setNaoEntregue] = useState<number | null>(null);
  const [motivo, setMotivo] = useState<MotivoNaoEntregue | "">("");
  const [observacao, setObservacao] = useState("");
  const conhecidas = useRef<Set<number> | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const parou = useRef(false);

  const consultar = useCallback(async () => {
    if (parou.current) return;
    const r = await chamar<Dados>("/api/entregas");
    if (r.status === 401 || r.status === 403) {
      parou.current = true;
      setErro(r.mensagem);
      return;
    }
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return;
    }
    const d = r.dados;
    const antes = conhecidas.current ?? lerConhecidas();
    const novas = d.saidas.filter((x) => x.situacao === "recebida");
    conhecidas.current = new Set([...(antes ?? []), ...d.saidas.map((x) => x.saidaId)]);
    gravarConhecidas(conhecidas.current);
    if (antes && novas.some((x) => !antes.has(x.saidaId))) void tocarAviso(audio);
    // A primeira leitura (abrir o aplicativo com uma saída esperando) também avisa.
    if (!antes && novas.length) void tocarAviso(audio);
    setDados(d);
    setErro("");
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

  async function enviar(caminho: string, corpo: Record<string, unknown>, feito: string) {
    setErro("");
    setOk("");
    setOcupado(true);
    const r = await chamar(caminho, "POST", corpo);
    setOcupado(false);
    if (!r.ok) setErro(r.mensagem);
    else setOk(feito);
    await consultar();
    return r.ok;
  }

  const saidas = dados?.saidas ?? [];
  const andando = saidas.filter((s) => s.situacao !== "terminada");
  const feitas = saidas.filter((s) => s.situacao === "terminada");
  // Um laranja só: o próximo passo da saída mais antiga em andamento.
  const primeira = andando[0]?.saidaId ?? null;

  // Função comum (não componente): assim o campo do motivo não é recriado a cada leitura e não perde o foco.
  function entrega(e: EntregaDoMotoboy, proxima: boolean) {
    const naRua = e.situacao === "saiu" || e.situacao === "cheguei";
    const terminou = TERMINOU.includes(e.situacao);
    const endereco = `${e.endereco.rua}, ${e.endereco.numero}${e.endereco.complemento ? `, ${e.endereco.complemento}` : ""}`;
    return (
      <li key={e.entregaId} className="en-entrega" data-testid={`entrega-${e.entregaId}`}>
        <div className="en-entrega__topo">
          <strong>
            {e.ordem}ª entrega: {e.cliente}
          </strong>
          <SeloDeSituacao situacao={COR[e.situacao]}>{NOME_DA_SITUACAO_DA_ENTREGA[e.situacao]}</SeloDeSituacao>
        </div>
        {e.situacao === "cancelada" && <Aviso tipo="perigo">A loja cancelou este pedido: traga de volta.</Aviso>}
        {!terminou && (
          <>
            <p className="en-endereco">
              {endereco}
              <br />
              <span className="en-suave">{e.endereco.bairro}</span>
              {e.endereco.referencia && (
                <>
                  <br />
                  <span className="en-suave">Referência: {e.endereco.referencia}</span>
                </>
              )}
            </p>
            <ul className="en-itens" aria-label={`Itens de ${e.cliente}`}>
              {e.itens.map((i, k) => (
                <li key={k}>
                  <strong>{i.quantidade}x</strong> {i.descricao}
                </li>
              ))}
            </ul>
            <p className="en-receber">{e.aReceberCentavos === 0 ? "Pago online: nada a receber." : `Receber: ${reais(e.aReceberCentavos)}`}</p>
          </>
        )}
        {terminou && (
          <p className="en-suave">
            {e.endereco.bairro}
            {e.em.fim ? `, às ${hora(e.em.fim)}` : ""}
            {e.motivo ? `. ${e.motivo}` : ""}
          </p>
        )}
        {naRua && (
          <div className="en-acoes" role="group" aria-label={`Contato e mapa de ${e.cliente}`}>
            <a className="erp-botao erp-botao--secundario" href={enderecoNoMapa(e.endereco)}>
              Abrir no mapa
            </a>
            {e.telefone && (
              <>
                <a className="erp-botao erp-botao--secundario" href={`tel:${e.telefone}`}>
                  Ligar
                </a>
                <a className="erp-botao erp-botao--secundario" href={whatsappDo(e.telefone)} target="_blank" rel="noopener noreferrer">
                  WhatsApp
                </a>
              </>
            )}
          </div>
        )}
        {naRua && naoEntregue !== e.entregaId && (
          <div className="en-acoes">
            {e.situacao === "saiu" && (
              <Botao variante="secundario" disabled={ocupado} onClick={() => void enviar("/api/entregas/passo", { entregaId: e.entregaId, passo: "cheguei" }, `Cheguei: ${e.cliente}.`)}>
                Cheguei
              </Botao>
            )}
            <Botao
              variante={proxima ? "primario" : "secundario"}
              disabled={ocupado}
              onClick={() => void enviar("/api/entregas/passo", { entregaId: e.entregaId, passo: "entregue" }, `Entregue: ${e.cliente}.`)}
            >
              Entregue
            </Botao>
            <Botao variante="secundario" disabled={ocupado} onClick={() => (setNaoEntregue(e.entregaId), setMotivo(""), setObservacao(""))}>
              Não entregue
            </Botao>
          </div>
        )}
        {naRua && naoEntregue === e.entregaId && (
          <form
            className="en-motivo"
            aria-label={`Por que não entregou para ${e.cliente}`}
            onSubmit={(ev) => {
              ev.preventDefault();
              void enviar(
                "/api/entregas/passo",
                { entregaId: e.entregaId, passo: "nao_entregue", motivo, ...(motivo === "outro" ? { observacao } : {}) },
                `Não entregue: ${e.cliente}. O pedido volta para o caixa.`,
              ).then((foi) => foi && setNaoEntregue(null));
            }}
          >
            <BotaoExemplos />
            <Selecao
              rotulo="Motivo"
              explicacao="O caixa vê este motivo quando o pedido voltar."
              exemplo="Cliente ausente"
              value={motivo}
              onChange={(ev) => setMotivo(ev.target.value as MotivoNaoEntregue | "")}
              opcoes={[{ valor: "", texto: "Escolha o motivo" }, ...MOTIVOS_NAO_ENTREGUE.map((m) => ({ valor: m, texto: NOME_DO_MOTIVO[m] }))]}
            />
            {motivo === "outro" && (
              <AreaDeTexto rotulo="O que aconteceu" explicacao="Curto, até 200 letras. Sem dados do cliente." exemplo="Portão trancado e ninguém atende" value={observacao} onChange={(ev) => setObservacao(ev.target.value)} maxLength={200} />
            )}
            <div className="en-acoes">
              <Botao type="submit" disabled={ocupado || !motivo || (motivo === "outro" && !observacao.trim())}>
                Confirmar
              </Botao>
              <Botao variante="secundario" type="button" onClick={() => setNaoEntregue(null)}>
                Voltar
              </Botao>
            </div>
          </form>
        )}
      </li>
    );
  }

  return (
    <div className="cx-tela en-tela">
      <header className="lp-topo">
        <div className="lp-topo__texto">
          <h1>Minhas entregas</h1>
          <p className="hor-tela__intro">Aceite a saída, confira os itens e toque em Saí. Na porta do cliente, toque em Entregue.</p>
        </div>
      </header>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {!dados && !erro && <p className="en-suave">Carregando as suas entregas...</p>}
      {dados && andando.length === 0 && (
        <section className="hor-vazio lp-estado" data-testid="sem-entregas">
          <p>Nenhuma entrega com você agora. Quando o caixa montar uma saída para você, ela aparece aqui com som.</p>
        </section>
      )}
      {andando.map((s) => {
        const proximaEntrega = s.entregas.find((e) => e.situacao === "saiu" || e.situacao === "cheguei")?.entregaId ?? null;
        return (
          <section key={s.saidaId} className="en-saida" aria-label={`Saída das ${hora(s.criadaEm)}`} data-testid={`saida-${s.saidaId}`}>
            <div className="en-saida__topo">
              <h2>Saída das {hora(s.criadaEm)}</h2>
              <SeloDeSituacao situacao={COR_DA_SAIDA[s.situacao]}>{NOME_DA_SAIDA[s.situacao]}</SeloDeSituacao>
            </div>
            <ol className="en-lista">
              {s.entregas.map((e) => (
                entrega(e, s.saidaId === primeira && e.entregaId === proximaEntrega)
              ))}
            </ol>
            {s.situacao === "recebida" && (
              <Botao variante={s.saidaId === primeira ? "primario" : "secundario"} disabled={ocupado} onClick={() => void enviar("/api/entregas/aceitar", { saidaId: s.saidaId }, "Saída aceita. Confira os itens e toque em Saí.")}>
                Aceitar a saída
              </Botao>
            )}
            {s.situacao === "aceita" && (
              <Botao variante={s.saidaId === primeira ? "primario" : "secundario"} disabled={ocupado} onClick={() => void enviar("/api/entregas/sair", { saidaId: s.saidaId }, "Boa entrega! O cliente já vê que o pedido saiu.")}>
                Saí
              </Botao>
            )}
          </section>
        );
      })}
      {feitas.length > 0 && (
        <section className="en-feitas" aria-label="Feitas nas últimas horas">
          <h2>Feitas nas últimas horas</h2>
          {feitas.map((s) => (
            <ol key={s.saidaId} className="en-lista">
              {s.entregas.map((e) => (
                entrega(e, false)
              ))}
            </ol>
          ))}
        </section>
      )}
    </div>
  );
}
