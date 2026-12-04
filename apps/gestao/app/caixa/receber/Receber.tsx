"use client";

/**
 * Receber (E17 parte 2; RC-13 §2 e §3; decisão 0038): painel de contas da loja (quem espera pagamento há
 * mais tempo no topo, mudando de cor) e a janela da conta: itens, desconto, serviço, pagamentos e
 * receber em dinheiro (com troco), Pix, cartão ou vale (maquininha avulsa: bandeira e comprovante).
 * Pagamento misto: vários até quitar. Só o caixa marca Pago; o servidor confere tudo de novo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Selo, type VarianteDoSelo } from "@erp/interface";
import { reais, type ContaNoPainel, type SituacaoNoPainel } from "@erp/dominio/caixa";
import { chamar } from "../../chamar";
import { JanelaDaConta } from "./JanelaDaConta";

const NOME: Record<SituacaoNoPainel, string> = {
  conta_pedida: "Conta pedida",
  aguardando_pagamento: "Entregue, aguardando pagamento",
  em_atendimento: "Em atendimento",
  pago_aguardando_entrega: "Pago, aguardando entrega",
};
const FILTROS: { valor: SituacaoNoPainel | "todas" | "esperando"; texto: string }[] = [
  { valor: "esperando", texto: "Esperando pagamento" },
  { valor: "em_atendimento", texto: "Em atendimento" },
  { valor: "pago_aguardando_entrega", texto: "Pagas" },
  { valor: "todas", texto: "Todas" },
];
/** Hipótese da decisão 0038: amarelo com 10 min esperando pagamento, vermelho com 20. */
const AMARELO_MIN = 10;
const VERMELHO_MIN = 20;

function minutosDesde(iso: string | null, agora: number): number | null {
  return iso ? Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60000)) : null;
}

export function Receber({ pedidoInicial }: { pedidoInicial: number | null }) {
  const [contas, setContas] = useState<ContaNoPainel[] | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]["valor"]>("esperando");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<number | null>(pedidoInicial);
  const [agora, setAgora] = useState(() => Date.now());

  const recarregar = useCallback(async () => {
    const r = await chamar<ContaNoPainel[]>("/api/caixa/contas");
    if (r.ok && r.dados) {
      setContas(r.dados);
      setErro("");
    } else setErro(r.mensagem);
    setAgora(Date.now());
  }, []);
  useEffect(() => {
    void recarregar();
    const t = setInterval(() => void recarregar(), 15000);
    return () => clearInterval(t);
  }, [recarregar]);

  const visiveis = (contas ?? []).filter(
    (c) =>
      (filtro === "todas" ||
        (filtro === "esperando" ? c.situacao === "conta_pedida" || c.situacao === "aguardando_pagamento" : c.situacao === filtro)) &&
      (!busca.trim() || c.rotulo.toLowerCase().includes(busca.trim().toLowerCase()) || String(c.pedidoId) === busca.trim()),
  );

  return (
    <>
      <h1>Receber</h1>
      <p className="hor-tela__intro">As contas que esperam pagamento há mais tempo ficam no topo. Toque em Receber para abrir a conta.</p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      <div className="balcao-barra">
        <div className="balcao-chips" role="group" aria-label="Mostrar">
          {FILTROS.map((f) => (
            <button key={f.valor} type="button" className="balcao-chip" aria-pressed={filtro === f.valor} onClick={() => setFiltro(f.valor)}>
              {f.texto}
            </button>
          ))}
        </div>
        <div className="balcao-acoes">
          <label className="balcao-busca">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />
            </svg>
            <span className="ajuda__so-leitor">Procurar conta</span>
            <input type="search" placeholder="Mesa, nome ou número" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </label>
        </div>
      </div>
      {!contas && !erro && <p>Carregando...</p>}
      {contas && visiveis.length === 0 && <p className="hor-vazio">Nenhuma conta aqui agora. Quando o atendente pedir a conta ou entregar um pedido, ela aparece no topo.</p>}
      {visiveis.length > 0 && (
        <div className="balcao-lista" data-testid="painel-de-contas">
          <div className="balcao-lista__cab" aria-hidden="true">
            <span>Conta</span>
            <span>Falta pagar</span>
          </div>
          <ul className="hor-cats">
            {visiveis.map((c) => {
              const min = minutosDesde(c.esperandoDesde, agora);
              const cor: VarianteDoSelo = min === null ? "neutro" : min >= VERMELHO_MIN ? "perigo" : min >= AMARELO_MIN ? "alerta" : "info";
              return (
                <li key={c.pedidoId} className="hor-cats__item">
                  <div className="hor-cat" data-testid={`conta-${c.pedidoId}`}>
                    <span className="hor-cat__nome">
                      <strong>{c.rotulo}</strong> <Selo variante={cor}>{NOME[c.situacao]}</Selo>
                    </span>
                    <span className="hor-cat__descricao">
                      Total {reais(c.totalCentavos)}
                      {min !== null ? `, esperando há ${min} min` : ""}
                    </span>
                    <span className="hor-cat__acoes">
                      <strong>{reais(c.saldoCentavos)}</strong>
                      <Botao variante="secundario" aria-label={`${c.situacao === "pago_aguardando_entrega" ? "Ver" : "Receber"} ${c.rotulo}`} onClick={() => (setOk(""), setAberta(c.pedidoId))}>
                        {c.situacao === "pago_aguardando_entrega" ? "Ver" : "Receber"}
                      </Botao>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {aberta !== null && (
        <JanelaDaConta
          pedidoId={aberta}
          aoFechar={() => {
            setAberta(null);
            void recarregar();
          }}
          aoPago={(texto) => {
            setAberta(null);
            setOk(texto);
            void recarregar();
          }}
        />
      )}
    </>
  );
}
