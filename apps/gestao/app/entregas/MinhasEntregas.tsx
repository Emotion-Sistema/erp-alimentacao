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
 * - Parte 2: o Entregue pede o código de 4 números que o cliente vê na página do pedido (o aparelho nunca recebe o código;
 *   quem confere é o servidor). 3 erros seguidos travam: o motoboy liga para o caixa, que fala com o cliente e libera.
 * - Sem sinal (RC-14, critério 3): Cheguei, Entregue (com o código digitado) e Não entregue ficam guardados no aparelho, na
 *   ordem, com a hora do toque e uma chave sorteada; são enviados sozinhos quando a conexão volta. O servidor aceita cada
 *   toque uma vez só (a chave), mesmo se o envio se repetir.
 * - Sem dinheiro (pagar na entrega está desligado; parte 3 e 5).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao, SeloDeSituacao, type Situacao } from "@erp/interface";
import {
  enderecoNoMapa,
  TENTATIVAS_DO_CODIGO,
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
import { AreaDeTexto, BotaoExemplos, Campo, Selecao } from "../Campo";
import "./entregas.css";

const A_CADA_MS = 5_000;
const A_CADA_ESCONDIDA_MS = 15_000;
const CHAVE_CONHECIDAS = "erp-saidas-conhecidas";
/** Os toques guardados sem sinal (localStorage: sobrevivem a fechar o aplicativo e a desligar o celular). */
const CHAVE_PENDENTES = "erp-entregas-pendentes";

type Passo = "cheguei" | "entregue" | "nao_entregue";
/** Um toque guardado: a chave sorteada (o servidor aceita uma vez só), a hora do toque e o que foi digitado. */
type Toque = { chave: string; entregaId: number; passo: Passo; cliente: string; tocadoEm: string; codigo?: string; motivo?: MotivoNaoEntregue; observacao?: string };

function lerPendentes(): Toque[] {
  try {
    const v = localStorage.getItem(CHAVE_PENDENTES);
    const l = v ? (JSON.parse(v) as Toque[]) : [];
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
}
function gravarPendentes(l: Toque[]) {
  try {
    if (l.length) localStorage.setItem(CHAVE_PENDENTES, JSON.stringify(l));
    else localStorage.removeItem(CHAVE_PENDENTES);
  } catch {
    /* sem armazenamento: o toque só vale com sinal */
  }
}
/** Uma chave sorteada por toque (UUID v4). */
function chaveNova(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** Sem resposta do servidor (sem sinal, servidor fora): o toque fica guardado. Qualquer outra resposta é definitiva. */
const semSinal = (status: number) => status === 0 || status >= 500;
const NOME_DO_TOQUE: Record<Passo, string> = { cheguei: "Cheguei", entregue: "Entregue", nao_entregue: "Não entregue" };
const FEITO: Record<Passo, (cliente: string) => string> = {
  cheguei: (c) => `Cheguei: ${c}.`,
  entregue: (c) => `Entregue: ${c}.`,
  nao_entregue: (c) => `Não entregue: ${c}. O pedido volta para o caixa.`,
};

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
  /** A entrega com o código aberto (o Entregue) e o que foi digitado. */
  const [codigoAberto, setCodigoAberto] = useState<number | null>(null);
  const [codigo, setCodigo] = useState("");
  const [pendentes, setPendentes] = useState<Toque[]>([]);
  const enviando = useRef(false);
  const conhecidas = useRef<Set<number> | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const parou = useRef(false);
  /** O erro na tela veio da consulta (sem sinal ao atualizar): a próxima consulta certa o apaga. O de um toque fica. */
  const erroDaConsulta = useRef(false);

  const consultar = useCallback(async () => {
    if (parou.current) return;
    const r = await chamar<Dados>("/api/entregas");
    if (r.status === 401 || r.status === 403) {
      parou.current = true;
      setErro(r.mensagem);
      return;
    }
    if (!r.ok || !r.dados) {
      erroDaConsulta.current = true;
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
    if (erroDaConsulta.current) {
      erroDaConsulta.current = false;
      setErro("");
    }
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
    erroDaConsulta.current = false;
    if (!r.ok) setErro(r.mensagem);
    else setOk(feito);
    await consultar();
    return r.ok;
  }

  /** Envia os toques guardados, um de cada vez e na ordem. Sem sinal, para e tenta de novo depois. */
  const descarregar = useCallback(async () => {
    if (enviando.current) return;
    enviando.current = true;
    try {
      let fila = lerPendentes();
      while (fila.length) {
        const t = fila[0]!;
        const corpo = {
          entregaId: t.entregaId,
          passo: t.passo,
          chave: t.chave,
          tocadoEm: t.tocadoEm,
          ...(t.codigo ? { codigo: t.codigo } : {}),
          ...(t.motivo ? { motivo: t.motivo } : {}),
          ...(t.observacao ? { observacao: t.observacao } : {}),
        };
        const r = await chamar("/api/entregas/passo", "POST", corpo, { manterAoSair: true });
        if (semSinal(r.status)) break;
        fila = lerPendentes().filter((x) => x.chave !== t.chave);
        gravarPendentes(fila);
        setPendentes(fila);
        erroDaConsulta.current = false;
        if (r.ok) {
          setErro("");
          setOk(FEITO[t.passo](t.cliente));
          if (t.passo === "entregue") setCodigoAberto((a) => (a === t.entregaId ? null : a));
          if (t.passo === "nao_entregue") setNaoEntregue((a) => (a === t.entregaId ? null : a));
        } else {
          setOk("");
          setErro(r.mensagem);
          if (t.passo === "entregue") setCodigo("");
        }
      }
      setPendentes(fila);
    } finally {
      enviando.current = false;
    }
    await consultar();
  }, [consultar]);

  // Os toques guardados de antes (o aplicativo fechou sem sinal) e a volta da conexão.
  useEffect(() => {
    setPendentes(lerPendentes());
    void descarregar();
    const aoVoltarOSinal = () => void descarregar();
    window.addEventListener("online", aoVoltarOSinal);
    const t = setInterval(() => lerPendentes().length && void descarregar(), A_CADA_MS);
    return () => {
      window.removeEventListener("online", aoVoltarOSinal);
      clearInterval(t);
    };
  }, [descarregar]);

  /** Guarda o toque no aparelho (com a hora e a chave) e tenta enviar na hora. */
  async function tocar(t: Omit<Toque, "chave" | "tocadoEm">) {
    setErro("");
    setOk("");
    const fila = [...lerPendentes(), { ...t, chave: chaveNova(), tocadoEm: new Date().toISOString() }];
    gravarPendentes(fila);
    setPendentes(fila);
    setOcupado(true);
    await descarregar();
    setOcupado(false);
  }

  const saidas = dados?.saidas ?? [];
  const andando = saidas.filter((s) => s.situacao !== "terminada");
  const feitas = saidas.filter((s) => s.situacao === "terminada");
  // Um laranja só: o próximo passo da saída mais antiga em andamento.
  const primeira = andando[0]?.saidaId ?? null;

  // Função comum (não componente): assim o campo do motivo não é recriado a cada leitura e não perde o foco.
  function entrega(e: EntregaDoMotoboy, proxima: boolean) {
    const guardados = pendentes.filter((t) => t.entregaId === e.entregaId);
    const naRua = e.situacao === "saiu" || e.situacao === "cheguei";
    // Com um Entregue ou Não entregue guardado (sem sinal), os botões somem até a resposta do servidor.
    const livre = naRua && !guardados.some((t) => t.passo !== "cheguei");
    const terminou = TERMINOU.includes(e.situacao);
    const c = e.confirmacao;
    // O campo do código só enquanto o servidor pede o código (travado ou liberado pelo caixa, ele some).
    const codigoNaTela = livre && codigoAberto === e.entregaId && c?.situacao === "pedir";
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
        {guardados.length > 0 && (
          <Aviso tipo="atencao">
            <span data-testid={`guardado-${e.entregaId}`}>
              Sem sinal: {guardados.map((t) => NOME_DO_TOQUE[t.passo]).join(", ")} guardado no aparelho. Enviamos sozinho quando a conexão voltar; não feche
              sem sinal por muito tempo.
            </span>
          </Aviso>
        )}
        {livre && c?.situacao === "travado" && (
          <Aviso tipo="perigo">Código travado: 3 erros seguidos. Ligue para o caixa: ele fala com o cliente e libera.</Aviso>
        )}
        {livre && c?.situacao === "indisponivel" && <Aviso tipo="perigo">Esta entrega saiu sem código. Ligue para o caixa: ele fala com o cliente e libera.</Aviso>}
        {livre && c?.situacao === "sem_codigo" && <Aviso tipo="info">O caixa falou com o cliente e liberou: pode tocar Entregue sem o código.</Aviso>}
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
        {livre && naoEntregue !== e.entregaId && !codigoNaTela && (
          <div className="en-acoes">
            {e.situacao === "saiu" && !guardados.length && (
              <Botao variante="secundario" disabled={ocupado} onClick={() => void tocar({ entregaId: e.entregaId, passo: "cheguei", cliente: e.cliente })}>
                Cheguei
              </Botao>
            )}
            {c?.situacao === "sem_codigo" ? (
              <Botao variante={proxima ? "primario" : "secundario"} disabled={ocupado} onClick={() => void tocar({ entregaId: e.entregaId, passo: "entregue", cliente: e.cliente })}>
                Entregue
              </Botao>
            ) : (
              c?.situacao === "pedir" && (
                <Botao variante={proxima ? "primario" : "secundario"} disabled={ocupado} onClick={() => (setCodigoAberto(e.entregaId), setCodigo(""), setErro(""), setOk(""))}>
                  Entregue
                </Botao>
              )
            )}
            <Botao variante="secundario" disabled={ocupado} onClick={() => (setNaoEntregue(e.entregaId), setMotivo(""), setObservacao(""))}>
              Não entregue
            </Botao>
          </div>
        )}
        {codigoNaTela && c && (
          <form
            className="en-motivo"
            aria-label={`Código de ${e.cliente}`}
            onSubmit={(ev) => {
              ev.preventDefault();
              void tocar({ entregaId: e.entregaId, passo: "entregue", cliente: e.cliente, codigo });
            }}
          >
            <BotaoExemplos />
            <Campo
              rotulo="Código do cliente"
              explicacao={`Os 4 números que o cliente vê na página do pedido. Peça para ele mostrar. ${
                c.restam < TENTATIVAS_DO_CODIGO ? `Restam ${c.restam} ${c.restam === 1 ? "tentativa" : "tentativas"}.` : `Com ${TENTATIVAS_DO_CODIGO} erros seguidos, trava.`
              }`}
              exemplo="4 números, como 0 4 7 2"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              pattern="[0-9]{4}"
              value={codigo}
              onChange={(ev) => setCodigo(ev.target.value.replace(/\D/g, "").slice(0, 4))}
            />
            <div className="en-acoes">
              <Botao type="submit" disabled={ocupado || codigo.length !== 4}>
                Confirmar a entrega
              </Botao>
              <Botao variante="secundario" type="button" onClick={() => setCodigoAberto(null)}>
                Voltar
              </Botao>
            </div>
          </form>
        )}
        {livre && naoEntregue === e.entregaId && (
          <form
            className="en-motivo"
            aria-label={`Por que não entregou para ${e.cliente}`}
            onSubmit={(ev) => {
              ev.preventDefault();
              if (!motivo) return;
              void tocar({ entregaId: e.entregaId, passo: "nao_entregue", cliente: e.cliente, motivo, ...(motivo === "outro" ? { observacao } : {}) });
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
          <p className="hor-tela__intro">Aceite a saída, confira os itens e toque em Saí. Na porta, peça o código de 4 números ao cliente e toque em Entregue.</p>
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
