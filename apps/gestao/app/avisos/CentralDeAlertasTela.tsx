"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type PointerEvent as EventoDePonteiro } from "react";
import { Aviso, Botao, SeloDeSituacao, type Situacao } from "@erp/interface";
import { CIENCIA_MAXIMO, CIENCIA_MINIMO, PALAVRA_DA_SITUACAO, type CartaoDeAlerta, type CentralDeAlertas, type IconeDoAlerta } from "@erp/dominio/alertas";
import { chamar } from "../chamar";
import { EVENTO_AVISOS_MUDARAM } from "../CentralDeAvisos";
import { ICONES_DO_MENU } from "../icones-do-menu";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";
import "./alertas.css";

type Aba = "urgentes" | "todos" | "resolvidos";
const ABAS: readonly { aba: Aba; nome: string }[] = [
  { aba: "urgentes", nome: "Urgentes" },
  { aba: "todos", nome: "Todos" },
  { aba: "resolvidos", nome: "Resolvidos" },
];
const A_CADA_MS = 30_000;
/** Quanto tempo o "Desfazer" fica na tela depois de resolver (o servidor aceita até 10 minutos). */
const DESFAZER_NA_TELA_MS = 8_000;

const DESENHO: Readonly<Record<IconeDoAlerta, string>> = {
  dinheiro: ICONES_DO_MENU.dinheiro,
  envelope: "M3 5h18v14H3zM3 6l9 7 9-7",
  escudo: ICONES_DO_MENU.escudo,
  caixa: ICONES_DO_MENU.caixa,
  mesa: ICONES_DO_MENU.mesa,
  relogio: ICONES_DO_MENU.relogio,
  chama: ICONES_DO_MENU.chama,
  pessoa: ICONES_DO_MENU.pessoas,
  megafone: ICONES_DO_MENU.megafone,
  sino: ICONES_DO_MENU.sino,
  recibo: ICONES_DO_MENU.recibo,
};

const FUSO = "America/Sao_Paulo";
const diaDe = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** "Hoje, 13h40", "Ontem, 16h10" ou "05/12, 09h05" (no fuso da loja). */
function quando(iso: string, agora: Date): string {
  const d = new Date(iso);
  const h = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" }).format(d).replace(":", "h");
  const ontem = new Date(agora.getTime() - 86_400_000);
  if (diaDe(d) === diaDe(agora)) return `Hoje, ${h}`;
  if (diaDe(d) === diaDe(ontem)) return `Ontem, ${h}`;
  return `${new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit" }).format(d)}, ${h}`;
}

/** "Vence em 7 min" (a autorização some da lista quando vence). */
function faltaParaVencer(iso: string, agora: Date): string {
  const min = Math.max(0, Math.ceil((new Date(iso).getTime() - agora.getTime()) / 60_000));
  return min <= 1 ? "Vence em menos de 1 minuto" : `Vence em ${min} min`;
}

function seloDoCartao(c: CartaoDeAlerta): { situacao: Situacao; texto: string } {
  if (c.estado === "resolvido") return { situacao: "ok", texto: c.comoSai === "ciencia" ? "Ciente" : "Resolvido" };
  if (c.estado === "encerrado" && c.comoSai === "ciencia") return { situacao: "urgente", texto: "Venceu sem ciência" };
  if (c.estado === "encerrado") return { situacao: "inativo", texto: "Venceu" };
  return { situacao: c.situacao, texto: PALAVRA_DA_SITUACAO[c.situacao] };
}

/** Por que o cartão não sai com "Resolver" (alertas de dinheiro e de autorização). */
function regraDoCartao(c: CartaoDeAlerta): string | null {
  if (c.estado !== "aberto") return null;
  if (c.comoSai === "acao") return c.tipo === "caixa.autorizacao" ? "Sai da lista quando alguém responder." : "Sai da lista quando a ação for feita.";
  if (c.comoSai === "ciencia") return "Alerta de dinheiro: sai com \"Dar ciência\", com a justificativa. Sem ciência, vence em 7 dias.";
  return null;
}

/**
 * Central de alertas (decisão 0042, parte 3): abas Urgentes, Todos e Resolvidos; cartões com ícone, título,
 * quando, selo e um botão de ação que leva à tela que resolve (só o primeiro em laranja). Aviso simples sai
 * com "Resolver" ou deslizando para a direita, com "Desfazer" logo depois; dinheiro e autorização só saem
 * quando a ação é feita. Quem decide o que aparece e para quem é o servidor (/api/avisos/central).
 */
export function CentralDeAlertasTela() {
  const [central, setCentral] = useState<CentralDeAlertas | null>(null);
  /** Páginas mais antigas já pedidas ("Ver mais antigos"), e de onde continuar. */
  const [antigos, setAntigos] = useState<{ cartoes: CartaoDeAlerta[]; proximo: string | null } | null>(null);
  const [carregandoAntigos, setCarregandoAntigos] = useState(false);
  const [aba, setAba] = useState<Aba>("todos");
  const [erro, setErro] = useState("");
  const [desfazer, setDesfazer] = useState<{ ids: string[]; titulo: string } | null>(null);
  const [relogio, setRelogio] = useState<{ servidor: number; local: number } | null>(null);
  const [agoraLocal, setAgoraLocal] = useState(() => Date.now());
  const [permissao, setPermissao] = useState<string | null>(null);
  const jaVistos = useRef(new Set<string>());
  const tempoDoDesfazer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    const r = await chamar<CentralDeAlertas>("/api/avisos/central");
    if (!vale()) return;
    if (!r.ok || !r.dados) {
      if (r.status !== 401) setErro(r.mensagem);
      return;
    }
    setErro("");
    setCentral(r.dados);
    setRelogio({ servidor: new Date(r.dados.agora).getTime(), local: Date.now() });
  }, [novaLeitura]);

  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), A_CADA_MS);
    const aoVoltar = () => {
      if (!document.hidden) void carregar();
    };
    document.addEventListener("visibilitychange", aoVoltar);
    try {
      if (typeof Notification !== "undefined") setPermissao(Notification.permission);
    } catch {
      /* sem notificação */
    }
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [carregar]);

  // O relógio da tela anda com o do servidor: a autorização mostra quanto falta e some quando vence.
  useEffect(() => {
    const t = setInterval(() => setAgoraLocal(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const agora = new Date(relogio ? relogio.servidor + (agoraLocal - relogio.local) : agoraLocal);

  // O que aparece em aberto como novo passa a "visto" (o mesmo do sino).
  useEffect(() => {
    if (!central) return;
    const ids = central.cartoes.filter((c) => c.estado === "aberto" && c.novo).flatMap((c) => c.ids).filter((i) => !jaVistos.current.has(i));
    if (!ids.length) return;
    ids.forEach((i) => jaVistos.current.add(i));
    void chamar("/api/avisos/vistos", "POST", { ids: ids.slice(0, 100).map(Number) }).then(() => window.dispatchEvent(new Event(EVENTO_AVISOS_MUDARAM)));
  }, [central]);

  useEffect(() => () => {
    if (tempoDoDesfazer.current) clearTimeout(tempoDoDesfazer.current);
  }, []);

  async function resolver(c: CartaoDeAlerta) {
    setErro("");
    for (const id of c.ids) {
      const r = await chamar(`/api/avisos/${id}/resolver`, "POST");
      if (!r.ok) {
        setErro(r.mensagem);
        break;
      }
    }
    await carregar();
    window.dispatchEvent(new Event(EVENTO_AVISOS_MUDARAM));
    if (c.comoSai !== "mao") return;
    setDesfazer({ ids: c.ids, titulo: c.titulo });
    if (tempoDoDesfazer.current) clearTimeout(tempoDoDesfazer.current);
    tempoDoDesfazer.current = setTimeout(() => setDesfazer(null), DESFAZER_NA_TELA_MS);
  }

  async function desfazerResolucao(ids: string[]) {
    setErro("");
    setDesfazer(null);
    for (const id of ids) {
      const r = await chamar(`/api/avisos/${id}/desfazer`, "POST");
      if (!r.ok) {
        setErro(r.mensagem);
        break;
      }
    }
    await carregar();
  }

  async function verMaisAntigos(desde: string) {
    setCarregandoAntigos(true);
    const r = await chamar<CentralDeAlertas>(`/api/avisos/central?antesDe=${encodeURIComponent(desde)}`);
    setCarregandoAntigos(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    const pagina = r.dados;
    setAntigos((a) => ({ cartoes: [...(a?.cartoes ?? []), ...pagina.cartoes], proximo: pagina.proximo }));
  }

  async function darCiencia(c: CartaoDeAlerta, justificativa: string): Promise<boolean> {
    setErro("");
    const r = await chamar(`/api/avisos/${c.ids[0]}/ciencia`, "POST", { justificativa });
    if (!r.ok) {
      setErro(r.mensagem);
      return false;
    }
    await carregar();
    setAntigos((a) => (a ? { ...a, cartoes: a.cartoes.filter((x) => x.chave !== c.chave) } : a));
    window.dispatchEvent(new Event(EVENTO_AVISOS_MUDARAM));
    return true;
  }

  async function ativarNoAparelho() {
    try {
      setPermissao(await Notification.requestPermission());
      await navigator.serviceWorker?.register("/sw.js");
    } catch {
      /* a central segue funcionando sem isso */
    }
  }

  // Autorização vencida some na hora (o servidor também não devolve mais).
  const naTela = new Set((central?.cartoes ?? []).map((c) => c.chave));
  const todosOsCartoes = [...(central?.cartoes ?? []), ...(antigos?.cartoes ?? []).filter((c) => !naTela.has(c.chave))];
  const cartoes = todosOsCartoes.filter((c) => !(c.estado === "aberto" && c.venceEm && new Date(c.venceEm) <= agora));
  const proximo = antigos ? antigos.proximo : (central?.proximo ?? null);
  const vaiParaResolvidos = (c: CartaoDeAlerta) => c.estado === "resolvido" || (c.estado === "encerrado" && c.comoSai === "ciencia");
  const abertos = cartoes.filter((c) => c.estado === "aberto");
  const contagem = {
    urgentes: abertos.filter((c) => c.situacao === "urgente").length,
    todos: abertos.length,
    resolvidos: cartoes.filter(vaiParaResolvidos).length,
  };
  const visiveis = aba === "urgentes" ? abertos.filter((c) => c.situacao === "urgente") : aba === "resolvidos" ? cartoes.filter(vaiParaResolvidos) : cartoes;
  const primeiro = visiveis[0];

  return (
    <div className="alertas" data-testid="central-de-alertas">
      <div className="alertas__cabeca">
        <p className="hor-tela__intro">O que precisa de atenção na loja. Cada alerta leva direto à tela que resolve.</p>
        <p className="alertas__abertos" data-testid="alertas-abertos" aria-live="polite">
          {central ? (contagem.todos === 1 ? "1 em aberto" : `${contagem.todos} em aberto`) : ""}
        </p>
      </div>
      <div role="tablist" aria-label="Filtrar alertas" className="alertas__abas">
        {ABAS.map((x) => (
          <button
            key={x.aba}
            type="button"
            role="tab"
            id={`aba-${x.aba}`}
            aria-selected={aba === x.aba}
            aria-controls="lista-de-alertas"
            className="alertas__aba"
            data-aba={x.aba}
            onClick={() => setAba(x.aba)}
          >
            {x.nome}
            {/* Só com a lista lida: carregando ou com erro, a aba não diz "0" (seria mentira). */}
            {central && (
              <span className="alertas__conta" data-testid={`conta-${x.aba}`}>
                {contagem[x.aba]}
              </span>
            )}
          </button>
        ))}
      </div>
      <p className="alertas__dica">
        {aba === "resolvidos" ? "Alertas já tratados, com quem resolveu e quando. Nada é apagado." : "Deslize um aviso para a direita, ou toque em Resolver, quando ele estiver resolvido."}
      </p>
      {permissao === "default" && (
        <button type="button" className="alertas__ativar" onClick={() => void ativarNoAparelho()}>
          Ativar avisos no aparelho
        </button>
      )}
      {erro && (
        <div className="alertas__erro" data-testid="alertas-erro">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      <div id="lista-de-alertas" role="tabpanel" aria-labelledby={`aba-${aba}`} className="alertas__lista" aria-busy={!central && !erro ? true : undefined}>
        {!central ? (
          !erro && <p className="hor-vazio">Carregando os alertas...</p>
        ) : visiveis.length === 0 ? (
          <p className="hor-vazio" data-testid="alertas-vazio">
            {aba === "urgentes" ? "Nenhum alerta urgente em aberto." : aba === "resolvidos" ? "Nenhum alerta resolvido nos últimos dias." : "Nenhum alerta por enquanto. Tudo em dia."}
          </p>
        ) : (
          visiveis.map((c) => (
            <CartaoDoAlerta
              key={c.chave}
              cartao={c}
              agora={agora}
              principal={c === primeiro && c.estado === "aberto"}
              aoResolver={() => void resolver(c)}
              aoDesfazer={() => void desfazerResolucao(c.ids)}
              aoDarCiencia={(texto) => darCiencia(c, texto)}
            />
          ))
        )}
      </div>
      {central && aba !== "urgentes" && proximo && (
        <button type="button" className="erp-botao erp-botao--secundario alertas__mais" disabled={carregandoAntigos} onClick={() => void verMaisAntigos(proximo)} data-testid="ver-mais-antigos">
          {carregandoAntigos ? "Carregando..." : "Ver mais antigos"}
        </button>
      )}
      {desfazer && (
        <div className="alertas__desfazer" role="status" data-testid="desfazer">
          <span>Alerta resolvido: {desfazer.titulo}</span>
          <button type="button" onClick={() => void desfazerResolucao(desfazer.ids)}>
            Desfazer
          </button>
        </div>
      )}
    </div>
  );
}

/** Distância para o deslize valer: 28% do cartão, no máximo 96 px. */
const passouDoLimite = (dx: number, dy: number, largura: number) => dx >= Math.min(96, largura * 0.28) && Math.abs(dy) < dx * 0.65;

function CartaoDoAlerta({
  cartao: c,
  agora,
  principal,
  aoResolver,
  aoDesfazer,
  aoDarCiencia,
}: {
  cartao: CartaoDeAlerta;
  agora: Date;
  principal: boolean;
  aoResolver: () => void;
  aoDesfazer: () => void;
  aoDarCiencia: (justificativa: string) => Promise<boolean>;
}) {
  const [ciencia, setCiencia] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const desliza = c.estado === "aberto" && c.comoSai === "mao";
  const [deslocamento, setDeslocamento] = useState(0);
  const [pronto, setPronto] = useState(false);
  const inicio = useRef<{ x: number; y: number; id: number; arrastando: boolean } | null>(null);
  const selo = seloDoCartao(c);
  const regra = regraDoCartao(c);
  const desfazAte = c.podeDesfazerAte && new Date(c.podeDesfazerAte) > agora;

  function aoTocar(e: EventoDePonteiro<HTMLDivElement>) {
    if (!desliza || e.button !== 0 || !e.isPrimary || (e.target as HTMLElement).closest("a, button")) return;
    inicio.current = { x: e.clientX, y: e.clientY, id: e.pointerId, arrastando: false };
  }
  function aoMover(e: EventoDePonteiro<HTMLDivElement>) {
    const i = inicio.current;
    if (!i || i.id !== e.pointerId) return;
    const dx = e.clientX - i.x;
    const dy = e.clientY - i.y;
    if (!i.arrastando) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        inicio.current = null;
        return;
      }
      if (dx < 9 || dx < Math.abs(dy) * 1.4) return;
      i.arrastando = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const largura = e.currentTarget.clientWidth;
    setDeslocamento(Math.min(largura, Math.max(0, dx)));
    setPronto(passouDoLimite(dx, dy, largura));
  }
  function aoSoltar(e: EventoDePonteiro<HTMLDivElement>, cancelou: boolean) {
    const i = inicio.current;
    if (!i || i.id !== e.pointerId) return;
    inicio.current = null;
    const vale = !cancelou && i.arrastando && passouDoLimite(e.clientX - i.x, e.clientY - i.y, e.currentTarget.clientWidth);
    setPronto(false);
    setDeslocamento(0);
    if (vale) aoResolver();
  }

  return (
    <article
      className="alerta"
      data-testid="alerta"
      data-chave={c.chave}
      data-tipo={c.tipo}
      data-estado={c.estado}
      data-situacao={c.situacao}
      data-desliza={desliza || undefined}
      data-pronto={pronto || undefined}
      aria-labelledby={`alerta-${c.chave}`}
    >
      {desliza && (
        <div className="alerta__fundo" aria-hidden="true">
          Resolver
        </div>
      )}
      <div
        className="alerta__face"
        style={deslocamento ? { transform: `translateX(${deslocamento}px)`, transition: "none" } : undefined}
        onPointerDown={aoTocar}
        onPointerMove={aoMover}
        onPointerUp={(e) => aoSoltar(e, false)}
        onPointerCancel={(e) => aoSoltar(e, true)}
      >
        <header className="alerta__cabeca">
          <span className="alerta__icone" data-situacao={c.estado === "aberto" ? c.situacao : c.estado} aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path d={c.estado === "resolvido" ? "M4 13l5 5L20 7" : DESENHO[c.icone]} />
            </svg>
          </span>
          <div className="alerta__nome">
            <h2 id={`alerta-${c.chave}`} className="alerta__titulo">
              {c.titulo}
            </h2>
            <p className="alerta__quando">{quando(c.criadoEm, agora)}</p>
          </div>
          <SeloDeSituacao situacao={selo.situacao} className="alerta__selo">
            {selo.texto}
          </SeloDeSituacao>
        </header>
        <p className="alerta__texto">{c.texto}</p>
        {c.estado === "aberto" && c.venceEm && (
          <p className="alerta__vence" data-testid="vence-em">
            {faltaParaVencer(c.venceEm, agora)}
          </p>
        )}
        {c.estado === "resolvido" && c.resolvidoEm && (
          <p className="alerta__quem" data-testid="quem-resolveu">
            {c.comoSai === "ciencia" ? "Ciência dada por" : "Resolvido por"} {c.resolvidoPor ?? "alguém da equipe"}, {quando(c.resolvidoEm, agora).toLocaleLowerCase("pt-BR")}.
          </p>
        )}
        {c.justificativa && (
          <p className="alerta__quem" data-testid="justificativa">
            Justificativa: {c.justificativa}
          </p>
        )}
        {c.estado === "encerrado" && c.resolvidoEm && (
          <p className={c.comoSai === "ciencia" ? "alerta__vence" : "alerta__quem"}>
            {c.comoSai === "ciencia" ? "Venceu sem ninguém dar ciência" : "Venceu sem ninguém resolver"}, {quando(c.resolvidoEm, agora).toLocaleLowerCase("pt-BR")}.
          </p>
        )}
        {regra && <p className="alerta__regra">{regra}</p>}
        {ciencia !== null && (
          <form
            className="alerta__ciencia"
            onSubmit={async (e) => {
              e.preventDefault();
              setEnviando(true);
              const ok = await aoDarCiencia(ciencia);
              setEnviando(false);
              if (ok) setCiencia(null);
            }}
          >
            <label htmlFor={`ciencia-${c.chave}`}>Justificativa (o que foi verificado)</label>
            <textarea
              id={`ciencia-${c.chave}`}
              value={ciencia}
              onChange={(e) => setCiencia(e.target.value)}
              minLength={CIENCIA_MINIMO}
              maxLength={CIENCIA_MAXIMO}
              required
              rows={3}
              placeholder="Ex.: conversei com o operador; o troco foi dado a mais."
            />
            <div className="alerta__acoes">
              <button type="submit" className="erp-botao erp-botao--secundario" disabled={enviando || [...ciencia.trim()].length < CIENCIA_MINIMO}>
                Confirmar ciência
              </button>
              <button type="button" className="erp-botao erp-botao--secundario" onClick={() => setCiencia(null)}>
                Cancelar
              </button>
            </div>
          </form>
        )}
        {(c.acao || desliza || (c.estado === "aberto" && c.comoSai === "leitura") || desfazAte || (c.podeDarCiencia && ciencia === null)) && (
          <div className="alerta__acoes">
            {c.acao && (
              <Link href={c.acao.caminho} className={`erp-botao ${principal ? "erp-botao--primario" : "erp-botao--secundario"} alerta__acao`} aria-label={`${c.acao.texto}: ${c.titulo}`}>
                {c.acao.texto}
              </Link>
            )}
            {desliza && (
              <button type="button" className="erp-botao erp-botao--secundario alerta__resolver" onClick={aoResolver} aria-label={`Resolver: ${c.titulo}`}>
                Resolver
              </button>
            )}
            {c.estado === "aberto" && c.comoSai === "leitura" && (
              <button type="button" className="erp-botao erp-botao--secundario alerta__resolver" onClick={aoResolver}>
                Li e entendi
              </button>
            )}
            {c.podeDarCiencia && ciencia === null && (
              <button type="button" className="erp-botao erp-botao--secundario alerta__resolver" onClick={() => setCiencia("")} aria-label={`Dar ciência: ${c.titulo}`}>
                Dar ciência
              </button>
            )}
            {desfazAte && (
              <button type="button" className="erp-botao erp-botao--secundario alerta__resolver" onClick={aoDesfazer} aria-label={`Desfazer: ${c.titulo}`}>
                Desfazer
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
