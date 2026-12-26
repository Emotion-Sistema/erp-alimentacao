"use client";

/**
 * "Meu pedido" (E28 parte 1, decisão 0068): os pedidos feitos NESTE aparelho (o link fica guardado no navegador) e, com a
 * conta logada, os pedidos da conta. O servidor não guarda o segredo puro do link: na conta, "Acompanhar" pede um link
 * novo (só para pedido da própria conta) e o guarda aqui, para não pedir outro da próxima vez.
 *
 * "Pedir de novo" (E28 parte 2, decisão 0070), nos dois: o servidor devolve os itens do pedido conferidos AGORA (o que
 * acabou não entra; o que mudou de preço entra com o preço de agora, avisado) e o cardápio monta o carrinho com eles.
 */
import { useEffect, useState } from "react";
import type { ContaDoCliente } from "@erp/dominio/cliente-conta";
import type { PedidoDaConta, PedidoDeNovo, SobremesaNaConta } from "@erp/dominio/loja-acompanhar";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { contaSaiuDoAparelho, guardarPedido, levarParaPedirDeNovo, marcarContaNoAparelho, pedidosGuardados, vigiarAparelho, type PedidoGuardado } from "./guardados";

/** O cardápio monta o carrinho com o "Pedir de novo" que chegou (só desta aba). */
export const CARDAPIO_PEDIR_DE_NOVO = "/cardapio?pedirDeNovo=pedido";
const SEM_INTERNET_PEDIR_DE_NOVO = "Sem internet: para pedir de novo, conecte-se.";

/**
 * Pede ao servidor os itens de um pedido anterior (pelo link deste aparelho ou pela `ref` da conta) e vai para o cardápio.
 * Devolve a mensagem de erro (vazia: foi para o cardápio).
 */
async function pedirDeNovo(origem: { segredo: string } | { ref: number }): Promise<string> {
  try {
    const r =
      "segredo" in origem
        ? await fetch(`/api/loja/pedido/${origem.segredo}/pedir-de-novo`, { cache: "no-store" })
        : await fetch("/api/loja/conta/pedir-de-novo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: origem.ref }) });
    const j = (await r.json().catch(() => ({}))) as Partial<PedidoDeNovo> & { mensagem?: string };
    if (!r.ok || !Array.isArray(j.itens)) return j.mensagem ?? "Não deu para pedir de novo. Tente de novo.";
    if (!levarParaPedirDeNovo(j as PedidoDeNovo)) return "";
    window.location.assign(CARDAPIO_PEDIR_DE_NOVO);
    return "";
  } catch {
    return SEM_INTERNET_PEDIR_DE_NOVO;
  }
}

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function MeusPedidos() {
  const [deste, setDeste] = useState<PedidoGuardado[] | null>(null);
  const [erro, setErro] = useState("");
  const [pedindo, setPedindo] = useState<string | null>(null);
  const [conta, setConta] = useState<ContaDoCliente | null | undefined>(undefined);
  useEffect(() => vigiarAparelho(), []);
  useEffect(() => {
    void (async () => {
      let lida: ContaDoCliente | null = null;
      try {
        const r = await fetch("/api/loja/conta", { cache: "no-store" });
        if (!r.ok) throw new Error("conta");
        lida = ((await r.json()) as { conta: ContaDoCliente | null }).conta;
        // A conta não está mais neste aparelho (saiu de todos em outro aparelho, a sessão venceu, foi apagada): os links
        // que vieram dela ou foram pagos com ela saem daqui também (2ª rodada da revisão do PR 344, item 1).
        // O carrinho dela também, se uma conta esteve aqui (3ª rodada, item 4).
        if (!lida) contaSaiuDoAparelho();
        else marcarContaNoAparelho();
      } catch {
        // Sem resposta (sem conexão): não dá para saber da conta; os links dela continuam guardados, mas não aparecem.
      }
      setDeste(pedidosGuardados());
      setConta(lida);
    })();
  }, []);
  if (deste === null || conta === undefined) return <p className="lo-suave">Carregando…</p>;
  // Aqui, só os pedidos de convidado deste aparelho. Os da conta (vindos da lista dela ou pagos com ela logada) ficam em
  // "Seus pedidos"; sem a conta, já saíram do aparelho; sem resposta do servidor, não aparecem.
  const soDeste = deste.filter((p) => p.ref === undefined && !p.daConta);
  const nada = soDeste.length === 0 && (conta?.pedidos.length ?? 0) === 0;
  return (
    <div className="lo lo-conta" data-testid="meus-pedidos">
      {conta && conta.pedidos.length > 0 && <PedidosDaConta pedidos={conta.pedidos} />}
      {soDeste.length > 0 && (
        <section className="lo-cartao" aria-labelledby="lo-deste-titulo">
          <h2 id="lo-deste-titulo">Pedidos feitos neste aparelho</h2>
          <ul className="lo-lista-pedidos" data-testid="pedidos-deste-aparelho">
            {soDeste.map((p) => (
              <li key={p.segredo}>
                <span>Pedido de {quando(p.em)}</span>
                <span className="lo-lista-pedidos__botoes">
                  <a className="lo-botao lo-botao--secundario" href={`/pedido/${p.segredo}`}>
                    Acompanhar
                  </a>
                  <button
                    type="button"
                    className="lo-botao lo-botao--secundario"
                    disabled={pedindo !== null}
                    data-testid="pedir-de-novo-deste"
                    onClick={async () => {
                      setPedindo(p.segredo);
                      setErro("");
                      setErro(await pedirDeNovo({ segredo: p.segredo }));
                      setPedindo(null);
                    }}
                  >
                    {pedindo === p.segredo ? "Conferindo…" : "Pedir de novo"}
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {erro && (
            <p className="lo-erro" role="alert">
              {erro}
            </p>
          )}
        </section>
      )}
      {nada && (
        <section className="lo-cartao">
          <p data-testid="sem-pedidos">Nenhum pedido recente neste aparelho.</p>
          <p className="lo-suave">Depois de pagar, o seu pedido aparece aqui. Se você pediu em outro aparelho, abra o link que apareceu lá{conta ? "" : " ou entre na sua conta"}.</p>
          <div className="lo-acoes lo-acoes--inicio">
            <a className="lo-botao" href="/cardapio">
              Ver o cardápio
            </a>
            {!conta && (
              <a className="lo-botao lo-botao--secundario" href="/entrar">
                Entrar na conta
              </a>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/** Os pedidos da conta logada, com "Acompanhar" (abre o link guardado ou pede um novo). Usada aqui e em Sua conta. */
export function PedidosDaConta({ pedidos }: { pedidos: PedidoDaConta[] }) {
  const [erro, setErro] = useState("");
  const [abrindo, setAbrindo] = useState<number | null>(null);
  const [pedindo, setPedindo] = useState<number | null>(null);
  async function acompanhar(ref: number) {
    const ja = pedidosGuardados().find((x) => x.ref === ref);
    if (ja) return window.location.assign(`/pedido/${ja.segredo}`);
    setAbrindo(ref);
    setErro("");
    try {
      const r = await fetch("/api/loja/conta/acompanhar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref }) });
      const j = (await r.json().catch(() => ({}))) as { acompanhar?: string; mensagem?: string };
      if (!r.ok || !j.acompanhar) {
        setErro(j.mensagem ?? "Não deu para abrir o pedido. Tente de novo.");
        return;
      }
      guardarPedido(j.acompanhar, { ref });
      window.location.assign(`/pedido/${j.acompanhar}`);
    } catch {
      setErro("Sem conexão. Confira a internet e tente de novo.");
    } finally {
      setAbrindo(null);
    }
  }
  return (
    <section className="lo-cartao" aria-labelledby="lo-conta-pedidos-titulo">
      <h2 id="lo-conta-pedidos-titulo">Seus pedidos</h2>
      <ul className="lo-lista-pedidos" data-testid="pedidos-da-conta">
        {pedidos.map((p) => (
          <li key={p.ref}>
            <span>
              {quando(p.em)} · {p.doTotem ? "No totem" : p.receber === "entrega" ? "Entrega" : "Retirada"} · {textoDosCentavos(p.totalCentavos)}
              <span className="lo-suave lo-lista-pedidos__texto">{p.texto}</span>
            </span>
            {p.sobremesa && <SobremesaGuardada pedidoRef={p.ref} inicial={p.sobremesa} />}
            <span className="lo-lista-pedidos__botoes">
              {/* O pedido do totem não tem link de acompanhamento (a senha e o QR "acompanhe" ficam na tela do totem). */}
              {!p.doTotem && (
                <button type="button" className="lo-botao lo-botao--secundario" disabled={abrindo !== null} onClick={() => void acompanhar(p.ref)}>
                  Acompanhar
                </button>
              )}
              <button
                type="button"
                className="lo-botao lo-botao--secundario"
                disabled={pedindo !== null}
                data-testid="pedir-de-novo-da-conta"
                onClick={async () => {
                  setPedindo(p.ref);
                  setErro("");
                  setErro(await pedirDeNovo({ ref: p.ref }));
                  setPedindo(null);
                }}
              >
                {pedindo === p.ref ? "Conferindo…" : "Pedir de novo"}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {erro && (
        <p className="lo-erro" role="alert">
          {erro}
        </p>
      )}
    </section>
  );
}

/**
 * A sobremesa guardada de um pedido do totem (PR T2c, H20 e H21): "Pode preparar a sobremesa" vale uma vez; o servidor manda para a
 * cozinha e a previsão aparece. Sem o toque, ela vai sozinha na hora mostrada.
 */
function SobremesaGuardada({ pedidoRef, inicial }: { pedidoRef: number; inicial: SobremesaNaConta }) {
  const [s, setS] = useState(inicial);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  async function pedir() {
    setEnviando(true);
    setErro("");
    try {
      const r = await fetch("/api/loja/conta/sobremesa", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: pedidoRef }) });
      const j = (await r.json().catch(() => ({}))) as SobremesaNaConta & { mensagem?: string };
      if (!r.ok) setErro(j.mensagem ?? "Não deu para pedir a sobremesa. Tente de novo.");
      else setS(j);
    } catch {
      setErro("Sem conexão. Confira a internet e tente de novo.");
    } finally {
      setEnviando(false);
    }
  }
  return (
    <span className="lo-sobremesa" data-testid="sobremesa-guardada">
      <b>Sua sobremesa: {s.itens.join(", ")}</b>
      {s.estado === "guardada" && (
        <>
          <span className="lo-suave">Guardada até você pedir. Se não pedir, ela vai para a cozinha às {hora(s.vaiAs)}.</span>
          <button type="button" className="lo-botao" disabled={enviando} onClick={() => void pedir()} data-testid="pode-preparar">
            {enviando ? "Pedindo…" : "Pode preparar a sobremesa"}
          </button>
        </>
      )}
      {s.estado === "pedida" && <span role="status">Pedido recebido: a cozinha já vai preparar.</span>}
      {/* Revisão do PR 611, B1: faltou na hora de ir (ou a equipe encerrou): nunca "a cozinha já vai preparar". */}
      {s.estado === "acabou" && (
        <span role="status" data-testid="sobremesa-acabou">
          A sobremesa acabou. A equipe vai falar com você.
        </span>
      )}
      {s.estado === "enviada" && (
        <span role="status">{s.previsao ? `Está sendo preparada: fica pronta em ${s.previsao.texto}.` : "Está sendo preparada. O atendente leva até você."}</span>
      )}
      {erro && (
        <span className="lo-erro" role="alert">
          {erro}
        </span>
      )}
    </span>
  );
}
