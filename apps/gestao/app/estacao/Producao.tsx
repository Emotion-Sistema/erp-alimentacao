"use client";

/**
 * Telas da produção no tablet (E14; RC-10; decisão 0035): cartões por pedido, cores e relógio, Fila,
 * Iniciar, Pronto, Desfazer, sons e a tela do Elevador. A situação vem do servidor a cada 2 s; o relógio
 * usa a hora do servidor (tablet que volta mostra o tempo certo).
 * Visual novo (decisão 0042, parte 12b): a cor do cartão (atraso, atenção, tudo pronto, prioridade) vem com a palavra num
 * selo; a maior fila do gargalo também; o erro antes da primeira fila tem "Tentar de novo".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import {
  corDoItem,
  faltaDoPreparo,
  NOME_DA_SITUACAO,
  urgenciaDoItem,
  type CartaoNaTela,
  type FilaDaTela,
  type ItemNaTela,
  type Toque,
} from "@erp/dominio/producao";
import { chamar } from "../chamar";

declare global {
  interface Window {
    /** Só para teste de tela: os sons pedidos, em ordem. */
    __sons?: string[];
  }
}

const A_CADA_MS = 2_000;
/** Sem resposta do servidor por mais que isso: faixa grande de "sem conexão". */
const SEM_CONEXAO_MS = 7_000;
/** A campainha repete enquanto houver pedido novo sem ninguém tocar Fila ou Iniciar. */
const CAMPAINHA_A_CADA_MS = 20_000;

type Som = "campainha" | "atraso" | "tirado" | "completo";
const NOTAS: Record<Som, [number, number][]> = {
  campainha: [[988, 0.18], [784, 0.3]],
  atraso: [[440, 0.15], [440, 0.15], [440, 0.15]],
  tirado: [[330, 0.4], [262, 0.5]],
  completo: [[659, 0.15], [880, 0.25]],
};

function tocar(ctx: AudioContext | null, som: Som) {
  window.__sons = [...(window.__sons ?? []), som];
  if (!ctx || ctx.state !== "running") return;
  try {
    let t = ctx.currentTime;
    for (const [freq, dur] of NOTAS[som]) {
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      ganho.gain.value = 0.35;
      osc.connect(ganho);
      ganho.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur);
      t += dur + 0.05;
    }
  } catch {
    /* sem áudio: a tela continua mostrando */
  }
}

function mmss(segundos: number): string {
  const s = Math.max(0, Math.round(Math.abs(segundos)));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function relogioDoItem(i: ItemNaTela, agora: number): string {
  const passou = (agora - Date.parse(i.desde)) / 1000;
  if (i.situacao === "preparo") {
    const falta = faltaDoPreparo(i, agora);
    return falta >= 0 ? `faltam ${mmss(falta)}` : `atrasado ${mmss(falta)}`;
  }
  if (i.situacao === "novo" || i.situacao === "fila") return `espera ${mmss(passou)}`;
  return `há ${mmss(passou)}`;
}

const ativo = (i: ItemNaTela) => !i.cancelado && (i.situacao === "novo" || i.situacao === "fila" || i.situacao === "preparo");
const urgenciaDoCartao = (c: CartaoNaTela, agora: number) => Math.max(-1, ...c.itens.filter((i) => !i.cancelado).map((i) => urgenciaDoItem(i, agora)));
/** Prioridade (E16) primeiro, depois o mais urgente. */
const ordemDoCartao = (a: CartaoNaTela, b: CartaoNaTela, agora: number) =>
  Number(b.prioridade) - Number(a.prioridade) || urgenciaDoCartao(b, agora) - urgenciaDoCartao(a, agora) || a.ticketId - b.ticketId;

export function Producao({ podeOperar }: { podeOperar: boolean }) {
  const [fila, setFila] = useState<FilaDaTela | null>(null);
  const [desvio, setDesvio] = useState(0); // hora do servidor - hora do tablet
  const [agora, setAgora] = useState(() => Date.now());
  const [ultimaResposta, setUltimaResposta] = useState(() => Date.now());
  const [erro, setErro] = useState("");
  const [erroDoServidor, setErroDoServidor] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [somLigado, setSomLigado] = useState(false);
  const ctx = useRef<AudioContext | null>(null);
  const confirmados = useRef(new Set<number>());
  const jaVistos = useRef<Map<number, { situacao: string; tiradas: number; vermelho: boolean }> | null>(null);
  const completos = useRef(new Set<number>());
  const ultimaCampainha = useRef(0);

  const buscando = useRef(false);
  const deNovo = useRef(false);
  const carregar = useCallback(async (): Promise<void> => {
    // Uma busca por vez: com o servidor lento, não empilha pedidos. Pedida no meio de outra (depois de
    // um toque), roda de novo assim que a de agora volta, para mostrar o toque.
    if (buscando.current) {
      deNovo.current = true;
      return;
    }
    buscando.current = true;
    try {
      const r = await chamar<FilaDaTela>("/api/estacao/producao");
      // Respondeu com erro (ex.: tablet desligado pelo gerente): mostra o motivo, não "sem conexão".
      if (r.status !== 0) setUltimaResposta(Date.now());
      setErroDoServidor(r.ok || r.status === 0 ? "" : r.mensagem);
      if (!r.ok || !r.dados) return;
      setDesvio(Date.parse(r.dados.agora) - Date.now());
      setFila(r.dados);
      // Avisa o servidor que a tela recebeu os tickets (o supervisor só é alertado se nenhuma recebeu).
      if (r.dados.tela !== "elevador") {
        const novos = [...new Set(r.dados.cartoes.map((c) => c.ticketId))].filter((id) => !confirmados.current.has(id)).slice(0, 50);
        if (novos.length) {
          const c = await chamar<{ confirmados: number[] }>("/api/estacao/tickets/recebidos", "POST", { ticketIds: novos });
          if (c.ok) for (const id of c.dados?.confirmados ?? []) confirmados.current.add(id);
        }
      }
    } finally {
      buscando.current = false;
    }
    if (deNovo.current) {
      deNovo.current = false;
      await carregar();
    }
  }, []);

  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), A_CADA_MS);
    const r = setInterval(() => setAgora(Date.now()), 1_000);
    return () => {
      clearInterval(t);
      clearInterval(r);
    };
  }, [carregar]);

  // O navegador só libera som depois de um toque: qualquer toque na tela liga.
  const ligarSom = useCallback(() => {
    try {
      ctx.current ??= new AudioContext();
      void ctx.current.resume().then(() => setSomLigado(ctx.current?.state === "running"));
      setSomLigado(ctx.current.state === "running");
    } catch {
      setSomLigado(false);
    }
  }, []);
  useEffect(() => {
    window.addEventListener("pointerdown", ligarSom);
    return () => window.removeEventListener("pointerdown", ligarSom);
  }, [ligarSom]);

  const agoraServidor = agora + desvio;
  const semConexao = agora - ultimaResposta > SEM_CONEXAO_MS;

  // Sons: pedido novo (repete até alguém tocar Fila ou Iniciar), atraso, item tirado, pedido completo no elevador.
  useEffect(() => {
    if (!fila) return;
    const itens = fila.cartoes.flatMap((c) => c.itens);
    const antes = jaVistos.current;
    const depois = new Map<number, { situacao: string; tiradas: number; vermelho: boolean }>();
    let novoChegou = false;
    let atrasou = false;
    let tirou = false;
    for (const i of itens) {
      const vermelho = ativo(i) && corDoItem(i, agoraServidor) === "vermelho";
      const v = antes?.get(i.id);
      if (antes && !v && i.situacao === "novo") novoChegou = true;
      if (antes && vermelho && !v?.vermelho) atrasou = true;
      if (antes && v && i.tiradas > v.tiradas) tirou = true;
      depois.set(i.id, { situacao: i.situacao, tiradas: i.tiradas, vermelho });
    }
    jaVistos.current = depois;
    const esperando = fila.tela !== "elevador" && itens.some((i) => i.situacao === "novo" && !i.cancelado);
    if (tirou) tocar(ctx.current, "tirado");
    if (esperando && (novoChegou || agora - ultimaCampainha.current > CAMPAINHA_A_CADA_MS)) {
      ultimaCampainha.current = agora;
      tocar(ctx.current, "campainha");
    } else if (atrasou) tocar(ctx.current, "atraso");
    if (fila.tela === "elevador") {
      for (const p of pedidosDoElevador(fila.cartoes)) {
        if (p.completo && !completos.current.has(p.pedidoId)) {
          completos.current.add(p.pedidoId);
          if (antes) tocar(ctx.current, "completo");
        }
      }
    }
    // Só reage quando chega fila nova ou o relógio anda.
  }, [fila, agora, agoraServidor]);

  async function enviar(url: string, corpo: unknown) {
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    const r = await chamar(url, "POST", corpo);
    if (!r.ok) setErro(r.mensagem);
    await carregar();
    setOcupado(false);
  }
  const tocarItens = (ids: number[], para: Toque) => void enviar("/api/estacao/producao/tocar", { ticketItemIds: ids, para });

  const cartoes = useMemo(
    () => (fila ? [...fila.cartoes].sort((a, b) => ordemDoCartao(a, b, agoraServidor)) : []),
    [fila, agoraServidor],
  );

  const faixaSemConexao = semConexao && (
    <div className="producao__sem-conexao" role="alert">
      <strong>Sem conexão com o servidor</strong>
      <span>Os pedidos novos não estão chegando. Avise o supervisor.</span>
    </div>
  );
  if (!fila)
    return (
      <section className="producao" aria-label="Produção">
        {faixaSemConexao}
        {erroDoServidor ? (
          <div className="lp-estado">
            <Aviso tipo="perigo">{erroDoServidor}</Aviso>
            <Botao variante="secundario" onClick={() => void carregar()}>
              Tentar de novo
            </Botao>
          </div>
        ) : (
          <p className="producao__dica" aria-busy="true">
            Carregando a fila...
          </p>
        )}
      </section>
    );
  const titulo =
    fila.tela === "elevador" ? "Elevador" : fila.tela === "geral" ? "Geral da cozinha" : fila.tela === "tipos" ? fila.tipos.map((t) => t.nome).join(", ") : "Todos os pedidos";

  return (
    <section className="producao" aria-label="Produção">
      {faixaSemConexao}
      {erroDoServidor && <Aviso tipo="perigo">{erroDoServidor}</Aviso>}
      <div className="producao__cab">
        <h2>{titulo}</h2>
        {!somLigado && (
          <div className="producao__sem-som" role="alert">
            <span>Som desligado: pedidos novos não vão tocar.</span>
            <Botao className="botao-grande" onClick={ligarSom}>
              Ativar som
            </Botao>
          </div>
        )}
      </div>
      {fila.tela === "tudo" && <p className="producao__dica">Esta tela ainda não foi escolhida: mostra tudo. O gerente escolhe em Estações.</p>}
      {!podeOperar && fila.tela !== "elevador" && <p className="producao__dica">Para mexer nos pedidos, toque na sua foto e digite seu código.</p>}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {fila.gargalo && fila.gargalo.length > 0 && <Gargalo tipos={fila.gargalo} />}
      {fila.tela === "elevador" ? (
        <Elevador cartoes={fila.cartoes} podeOperar={podeOperar} ocupado={ocupado} aoEnviar={(pedidoId) => void enviar("/api/estacao/producao/enviar", { pedidoId })} />
      ) : cartoes.length === 0 ? (
        <p className="producao__vazio">Nenhum pedido agora.</p>
      ) : (
        <ul className="producao__cartoes lista-simples">
          {cartoes.map((c) => (
            <Cartao
              key={c.ticketId}
              cartao={c}
              agora={agoraServidor}
              podeOperar={podeOperar}
              ocupado={ocupado}
              mostrarTipo={fila.tela !== "tipos" || fila.tipos.length > 1}
              podePriorizar={fila.tela === "geral" || fila.tela === "tudo"}
              aoPriorizar={(ligada) => void enviar("/api/estacao/producao/prioridade", { pedidoId: c.pedidoId, ligada })}
              aoTocar={tocarItens}
              aoDesfazer={(eventoId) => void enviar("/api/estacao/producao/desfazer", { eventoId })}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function Cartao({
  cartao,
  agora,
  podeOperar,
  ocupado,
  mostrarTipo,
  podePriorizar,
  aoPriorizar,
  aoTocar,
  aoDesfazer,
}: {
  cartao: CartaoNaTela;
  agora: number;
  podeOperar: boolean;
  ocupado: boolean;
  mostrarTipo: boolean;
  podePriorizar: boolean;
  aoPriorizar: (ligada: boolean) => void;
  aoTocar: (ids: number[], para: Toque) => void;
  aoDesfazer: (eventoId: number) => void;
}) {
  const faltam = cartao.itens.filter(ativo);
  const travado = !podeOperar || ocupado;
  const pior = cartao.itens.filter((i) => !i.cancelado).map((i) => corDoItem(i, agora));
  const corDoCartao = pior.includes("vermelho") ? "vermelho" : pior.includes("amarelo") ? "amarelo" : faltam.length === 0 ? "pronto" : "normal";
  return (
    <li
      className={`producao-cartao producao-cartao--${corDoCartao}${cartao.prioridade ? " producao-cartao--prioridade" : ""}`}
      aria-label={`${cartao.rotulo}${cartao.senha ? `, senha ${cartao.senha}` : ""}, ${cartao.tipoProducao}${cartao.prioridade ? ", com prioridade" : ""}`}
    >
      <div className="producao-cartao__cab">
        <strong className="producao-cartao__rotulo">{cartao.rotulo}</strong>
        {cartao.senha && <span className="producao-cartao__senha">Senha {cartao.senha}</span>}
        {mostrarTipo && <span className="producao-cartao__tipo">{cartao.tipoProducao}</span>}
        <span className="producao-cartao__hora">pedido há {mmss((agora - Date.parse(cartao.criadoEm)) / 1000)}</span>
      </div>
      <div className="producao-cartao__selos">
        {cartao.prioridade && (
          <SeloDeSituacao situacao="info" className="producao-cartao__prioridade">
            Prioridade
          </SeloDeSituacao>
        )}
        {corDoCartao === "vermelho" && <SeloDeSituacao situacao="urgente">Atrasado</SeloDeSituacao>}
        {corDoCartao === "amarelo" && <SeloDeSituacao situacao="atencao">Atenção ao tempo</SeloDeSituacao>}
        {corDoCartao === "pronto" && <SeloDeSituacao situacao="ok">Tudo pronto</SeloDeSituacao>}
      </div>
      <ul className="lista-simples producao-cartao__itens">
        {cartao.itens.map((i) => {
          const cor = i.cancelado ? "cancelado" : corDoItem(i, agora);
          const podeDesfazer = i.desfazer && Date.parse(i.desfazer.ate) > agora;
          return (
            <li key={i.id} className={`producao-item producao-item--${cor}`}>
              <div className="producao-item__texto">
                <span className="producao-item__nome">
                  <strong>{i.quantidade}×</strong> {i.descricao}
                </span>
                {i.alerta && (
                  <span className="producao-item__alerta" role="note">
                    {i.alerta}
                  </span>
                )}
                {i.cancelado ? (
                  <span className="producao-item__tirado">Tirado do pedido: não faça</span>
                ) : (
                  <>
                    {i.tiradas > 0 && <span className="producao-item__tirado">Mudou: {i.tiradas} a menos</span>}
                    <span className="producao-item__situacao">
                      <span>{NOME_DA_SITUACAO[i.situacao]}</span>
                      <span className="producao-item__relogio">{relogioDoItem(i, agora)}</span>
                    </span>
                  </>
                )}
              </div>
              <div className="producao-item__botoes">
                {!i.cancelado && i.situacao === "novo" && (
                  <Botao variante="secundario" className="botao-grande" disabled={travado} onClick={() => aoTocar([i.id], "fila")}>
                    Fila
                  </Botao>
                )}
                {!i.cancelado && (i.situacao === "novo" || i.situacao === "fila") && (
                  <Botao className="botao-grande" disabled={travado} onClick={() => aoTocar([i.id], "preparo")}>
                    Iniciar
                  </Botao>
                )}
                {!i.cancelado && i.situacao === "preparo" && (
                  <Botao className="botao-grande" disabled={travado} onClick={() => aoTocar([i.id], "pronto")}>
                    Pronto
                  </Botao>
                )}
                {podeDesfazer && (
                  <Botao variante="secundario" className="botao-grande" disabled={travado} onClick={() => aoDesfazer(i.desfazer!.eventoId)}>
                    Desfazer
                  </Botao>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {faltam.length > 1 && (
        <Botao variante="secundario" className="botao-grande producao-cartao__tudo" disabled={travado} onClick={() => aoTocar(faltam.map((i) => i.id), "pronto")}>
          Tudo pronto
        </Botao>
      )}
      {podePriorizar && faltam.length > 0 && (
        <Botao variante="secundario" className="producao-cartao__tudo" disabled={travado} onClick={() => aoPriorizar(!cartao.prioridade)}>
          {cartao.prioridade ? "Tirar a prioridade" : "Dar prioridade"}
        </Botao>
      )}
    </li>
  );
}

/** Gargalo à vista (RC-10 §11 item 1): a fila de cada tipo da cozinha, para remanejar gente. */
function Gargalo({ tipos }: { tipos: NonNullable<FilaDaTela["gargalo"]> }) {
  const pior = Math.max(...tipos.map((t) => t.esperaS));
  return (
    <ul className="producao__gargalo lista-simples" aria-label="Fila de cada tipo">
      {tipos.map((t) => (
        <li key={t.tipoId} className={t.esperaS > 0 && t.esperaS === pior ? "producao__gargalo-pior" : undefined}>
          <strong>{t.nome}</strong>
          {t.esperaS > 0 && t.esperaS === pior && <SeloDeSituacao situacao="atencao">Maior fila</SeloDeSituacao>}
          <span>{t.esperaS < 60 ? "sem fila" : `${Math.ceil(t.esperaS / 60)} min de fila`}</span>
          <span className="producao__dica">
            {t.pedidos} pedido{t.pedidos === 1 ? "" : "s"}, {t.capacidade} ao mesmo tempo
          </span>
        </li>
      ))}
    </ul>
  );
}

type PedidoNoElevador = { pedidoId: number; rotulo: string; senha: string | null; criadoEm: string; itens: (ItemNaTela & { tipo: string })[]; completo: boolean; prontos: number };

function pedidosDoElevador(cartoes: CartaoNaTela[]): PedidoNoElevador[] {
  const porPedido = new Map<number, PedidoNoElevador>();
  for (const c of cartoes) {
    const p = porPedido.get(c.pedidoId) ?? { pedidoId: c.pedidoId, rotulo: c.rotulo, senha: c.senha, criadoEm: c.criadoEm, itens: [], completo: false, prontos: 0 };
    p.itens.push(...c.itens.filter((i) => !i.cancelado).map((i) => ({ ...i, tipo: c.tipoProducao })));
    if (c.criadoEm < p.criadoEm) p.criadoEm = c.criadoEm;
    porPedido.set(c.pedidoId, p);
  }
  const lista = [...porPedido.values()].map((p) => {
    const faltam = p.itens.filter((i) => i.situacao !== "pronto" && i.situacao !== "enviado").length;
    const prontos = p.itens.filter((i) => i.situacao === "pronto").length;
    return { ...p, prontos, completo: faltam === 0 && prontos > 0 };
  });
  // Primeiro o que está completo para enviar, depois o que tem algo pronto, depois o mais antigo.
  return lista
    .filter((p) => p.itens.some((i) => i.situacao !== "enviado"))
    .sort((a, b) => Number(b.completo) - Number(a.completo) || Number(b.prontos > 0) - Number(a.prontos > 0) || a.criadoEm.localeCompare(b.criadoEm));
}

function Elevador({ cartoes, podeOperar, ocupado, aoEnviar }: { cartoes: CartaoNaTela[]; podeOperar: boolean; ocupado: boolean; aoEnviar: (pedidoId: number) => void }) {
  const pedidos = pedidosDoElevador(cartoes);
  if (!pedidos.length) return <p className="producao__vazio">Nenhum pedido da cozinha agora.</p>;
  return (
    <ul className="producao__cartoes lista-simples">
      {pedidos.map((p) => (
        <li key={p.pedidoId} className={`producao-cartao producao-cartao--${p.completo ? "pronto" : "normal"}`} aria-label={`${p.rotulo}${p.senha ? `, senha ${p.senha}` : ""}`}>
          <div className="producao-cartao__cab">
            <strong className="producao-cartao__rotulo">{p.rotulo}</strong>
            {p.senha && <span className="producao-cartao__senha">Senha {p.senha}</span>}
            <span className="producao-cartao__tipo">{p.completo ? "Completo: pode enviar" : `${p.prontos} de ${p.itens.filter((i) => i.situacao !== "enviado").length} prontos`}</span>
          </div>
          <ul className="lista-simples producao-cartao__itens">
            {p.itens.map((i) => (
              <li key={i.id} className={`producao-item producao-item--${i.situacao === "pronto" ? "pronto" : i.situacao === "enviado" ? "enviado" : "azul"}`}>
                <div className="producao-item__texto">
                  <span className="producao-item__nome">
                    <strong>{i.quantidade}×</strong> {i.descricao}
                  </span>
                  {i.alerta && (
                    <span className="producao-item__alerta" role="note">
                      {i.alerta}
                    </span>
                  )}
                  <span className="producao-item__situacao">
                    <span>{NOME_DA_SITUACAO[i.situacao]}</span>
                    <span className="producao-item__relogio">{i.tipo}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <Botao className="botao-grande producao-cartao__tudo" disabled={!podeOperar || ocupado || p.prontos === 0} onClick={() => aoEnviar(p.pedidoId)}>
            {p.completo ? "Enviar" : "Enviar os prontos"}
          </Botao>
        </li>
      ))}
    </ul>
  );
}
