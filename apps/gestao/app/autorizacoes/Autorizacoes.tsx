"use client";

/**
 * Autorizações do caixa (E18 parte 3; decisão 0039) na LISTA PADRÃO com cartões com ação (decisão 0042, parte 3; "Telas
 * faltantes"): os pedidos do caixa (sangria, suprimento, estorno, desconto) das últimas 24 horas, com Aprovar e Recusar.
 * - Abas com a contagem: Esperando (a inicial), Respondidos (aprovados, recusados, vencidos e usados) e Todos.
 * - Esperando vem do que vence primeiro ao último. Um laranja só: o "Aprovar" do primeiro (o mais antigo), como o "Precisa
 *   de você" da tela Hoje; os outros botões ficam claros.
 * - A lista se atualiza sozinha a cada 5 segundos; carregando e erro com "Tentar de novo" (a releitura que falha deixa a lista
 *   na tela, com o aviso).
 * As mesmas rotas e corpos (GET /api/caixa/autorizacoes/pendentes; POST /api/caixa/autorizacoes/responder { id, aprovado });
 * o servidor confere tudo de novo (caixa.autorizar, quem libera, quem pediu não responde, uma resposta por pedido).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao, type Situacao } from "@erp/interface";
import type { PedidoDeAutorizacao } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";
import { AbasDeVisoes, CartaoQueAbre, CartoesDaLista, EstadoDaLista, TopoDaLista } from "../lista-padrao";

type SituacaoDoPedido = PedidoDeAutorizacao["situacao"];
const NOME: Record<Exclude<SituacaoDoPedido, "esperando">, string> = {
  aprovada: "Aprovada",
  recusada: "Recusada",
  vencida: "Venceu",
  usada: "Usada",
};
/** As mesmas cores dos selos de antes, sempre com a palavra. */
const SITUACAO: Record<SituacaoDoPedido, Situacao> = {
  esperando: "atencao",
  aprovada: "ok",
  recusada: "urgente",
  vencida: "inativo",
  usada: "info",
};
const VISOES = ["esperando", "respondidos", "todos"] as const;
type Visao = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<Visao, string> = { esperando: "Esperando", respondidos: "Respondidos", todos: "Todos" };
const VAZIO: Record<Visao, string> = {
  esperando: "Nenhum pedido esperando. Quando o caixa pedir, chega um alerta e o pedido aparece aqui.",
  respondidos: "Nenhum pedido respondido nas últimas 24 horas.",
  todos: "Nenhum pedido do caixa nas últimas 24 horas.",
};
const ID_DA_LISTA = "lista-de-autorizacoes";
/**
 * A rota devolve no máximo os 50 pedidos mais novos das últimas 24 horas (`listarAutorizacoes`). Vindo 50, a lista pode
 * estar cortada: Respondidos e Todos ficam sem número (nenhum número pela metade). Esperando continua exato (o pedido vence
 * em 10 minutos, então os que esperam estão sempre entre os mais novos).
 */
const LIMITE_DA_ROTA = 50;

/** Esperando: o que vence primeiro no alto (o mais antigo). Respondidos: os mais novos no alto, como o servidor manda. */
function ordenar(lista: PedidoDeAutorizacao[]) {
  const esperando = lista.filter((p) => p.situacao === "esperando").sort((a, b) => a.expiraEm.localeCompare(b.expiraEm) || a.id - b.id);
  return { esperando, respondidos: lista.filter((p) => p.situacao !== "esperando") };
}

export function Autorizacoes({ podeResponder, quemLibera }: { podeResponder: boolean; quemLibera: string }) {
  const [lista, setLista] = useState<PedidoDeAutorizacao[] | null>(null);
  const [erro, setErro] = useState("");
  const [resposta, setResposta] = useState<{ ok: boolean; texto: string } | null>(null);
  const [gravando, setGravando] = useState<number | null>(null);
  const [visao, setVisao] = useState<Visao>("esperando");

  const carregar = useCallback(async () => {
    const r = await chamar<PedidoDeAutorizacao[]>("/api/caixa/autorizacoes/pendentes");
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), 5000);
    return () => clearInterval(t);
  }, [carregar]);

  async function responder(p: PedidoDeAutorizacao, aprovado: boolean) {
    setGravando(p.id);
    setResposta(null);
    const r = await chamar<PedidoDeAutorizacao>("/api/caixa/autorizacoes/responder", "POST", { id: p.id, aprovado });
    setGravando(null);
    setResposta(r.ok ? { ok: true, texto: `${aprovado ? "Aprovado" : "Recusado"}: ${p.resumo} (${p.pedidoPor}).` } : { ok: false, texto: r.mensagem });
    void carregar();
  }

  const { esperando, respondidos } = ordenar(lista ?? []);
  const daVisao = visao === "esperando" ? esperando : visao === "respondidos" ? respondidos : [...esperando, ...respondidos];
  // Um laranja só: o "Aprovar" do pedido que vence primeiro (fica no alto de Esperando e de Todos).
  const forte = podeResponder ? (esperando[0]?.id ?? null) : null;
  const cortada = (lista?.length ?? 0) >= LIMITE_DA_ROTA;
  const contagem: Record<Visao, number | undefined> = {
    esperando: esperando.length,
    respondidos: cortada ? undefined : respondidos.length,
    todos: cortada ? undefined : esperando.length + respondidos.length,
  };

  const cartao = (p: PedidoDeAutorizacao) => (
    <CartaoQueAbre
      titulo={p.resumo}
      rotulo={p.resumo}
      lado={<SeloDeSituacao situacao={SITUACAO[p.situacao]}>{p.situacao === "esperando" ? (podeResponder ? "Esperando você" : "Esperando resposta") : NOME[p.situacao]}</SeloDeSituacao>}
      depois={
        p.situacao === "esperando" && podeResponder ? (
          <div className="aut-acoes">
            <Botao variante="secundario" disabled={gravando === p.id} onClick={() => void responder(p, false)} aria-label={`Recusar: ${p.resumo}`}>
              Recusar
            </Botao>
            <Botao variante={p.id === forte ? "primario" : "secundario"} disabled={gravando === p.id} onClick={() => void responder(p, true)} aria-label={`Aprovar: ${p.resumo}`} data-testid={`aprovar-${p.id}`}>
              Aprovar
            </Botao>
          </div>
        ) : undefined
      }
    >
      <span>
        {p.pedidoPor} no {p.terminal}, às {formatarDataHora(p.criadoEm)}.
      </span>
      {p.situacao === "esperando" ? (
        <span className="aut-vence">Vence às {formatarDataHora(p.expiraEm)}.</span>
      ) : p.respondidoPor ? (
        <span>Respondido por {p.respondidoPor}.</span>
      ) : p.situacao === "vencida" ? (
        <span>Venceu sem resposta.</span>
      ) : null}
    </CartaoQueAbre>
  );

  return (
    <div className="lp-tela aut-tela" data-testid="tela-de-autorizacoes">
      <TopoDaLista
        titulo="Autorizações"
        intro={
          podeResponder
            ? "O caixa pede e você aprova ou recusa daqui. Cada aprovação vale uma vez, só para aquela operação, por 10 minutos."
            : `O caixa pede e quem libera (${quemLibera}) aprova ou recusa. Cada aprovação vale uma vez, só para aquela operação, por 10 minutos.`
        }
      />
      {resposta &&
        (resposta.ok ? (
          <Aviso tipo="sucesso">
            <span role="status">{resposta.texto}</span>
          </Aviso>
        ) : (
          <Aviso tipo="perigo">{resposta.texto}</Aviso>
        ))}
      {/* A releitura que falha com os pedidos na tela: o aviso com "Tentar de novo", sem tirar a lista. */}
      {erro && lista && (
        <div className="lp-estado" data-testid="autorizacoes-releitura">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void carregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      <AbasDeVisoes
        rotulo="Pedidos de autorização"
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: lista ? contagem[v] : undefined }))}
        atual={visao}
        aoEscolher={(v) => setVisao(v as Visao)}
        controla={ID_DA_LISTA}
      />
      {cortada && visao !== "esperando" && <p className="aut-nota">Mostrando os 50 pedidos mais novos das últimas 24 horas.</p>}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={lista ? "" : erro}
        aoTentarDeNovo={() => void carregar()}
        textoCarregando="Carregando os pedidos…"
        vazio={lista && daVisao.length === 0 ? VAZIO[visao] : null}
      >
        <CartoesDaLista
          rotulo={`Pedidos de autorização: ${NOME_DA_VISAO[visao]}`}
          id={ID_DA_LISTA}
          linhas={daVisao}
          chave={(p) => p.id}
          propsDaLinha={(p) => ({ "data-testid": `autorizacao-${p.id}`, "data-situacao": p.situacao })}
          cartao={cartao}
        />
      </EstadoDaLista>
    </div>
  );
}
