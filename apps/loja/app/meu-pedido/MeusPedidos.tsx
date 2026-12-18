"use client";

/**
 * "Meu pedido" (E28 parte 1, decisão 0068): os pedidos feitos NESTE aparelho (o link fica guardado no navegador) e, com a
 * conta logada, os pedidos da conta. O servidor não guarda o segredo puro do link: na conta, "Acompanhar" pede um link
 * novo (só para pedido da própria conta) e o guarda aqui, para não pedir outro da próxima vez.
 */
import { useEffect, useState } from "react";
import type { ContaDoCliente } from "@erp/dominio/cliente-conta";
import type { PedidoDaConta } from "@erp/dominio/loja-acompanhar";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { guardarPedido, pedidosGuardados, type PedidoGuardado } from "./guardados";

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function MeusPedidos() {
  const [deste, setDeste] = useState<PedidoGuardado[] | null>(null);
  const [conta, setConta] = useState<ContaDoCliente | null | undefined>(undefined);
  useEffect(() => {
    setDeste(pedidosGuardados());
    void fetch("/api/loja/conta", { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as { conta: ContaDoCliente | null }).conta : null))
      .catch(() => null)
      .then(setConta);
  }, []);
  if (deste === null || conta === undefined) return <p className="lo-suave">Carregando…</p>;
  // Os da conta aparecem na lista da conta; aqui, só os outros deste aparelho (os pagos com a conta logada também ficam
  // só lá: quando a conta sai, eles saem do aparelho).
  const daConta = new Set((conta?.pedidos ?? []).map((p) => p.ref));
  const soDeste = deste.filter((p) => !(conta && p.daConta) && (p.ref === undefined || !daConta.has(p.ref)));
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
                <a className="lo-botao lo-botao--secundario" href={`/pedido/${p.segredo}`}>
                  Acompanhar
                </a>
              </li>
            ))}
          </ul>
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
              {quando(p.em)} · {p.receber === "entrega" ? "Entrega" : "Retirada"} · {textoDosCentavos(p.totalCentavos)}
              <span className="lo-suave lo-lista-pedidos__texto">{p.texto}</span>
            </span>
            <button type="button" className="lo-botao lo-botao--secundario" disabled={abrindo !== null} onClick={() => void acompanhar(p.ref)}>
              Acompanhar
            </button>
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
