"use client";

/**
 * Receber (E17 parte 2; RC-13 §2 e §3; decisão 0038): painel de contas da loja (quem espera pagamento há
 * mais tempo no topo, mudando de cor) e a janela da conta: itens, desconto, serviço, pagamentos e
 * receber em dinheiro (com troco), Pix, cartão ou vale (maquininha avulsa: bandeira e comprovante).
 * Pagamento misto: vários até quitar. Só o caixa (ou o programador) marca Pago; o servidor confere tudo de novo.
 *
 * Layout novo (decisão 0042, parte 12a), com o menu simples do aplicativo de função: as visões em abas com a contagem
 * (Esperando pagamento, Em atendimento, Pagas, Todas), a busca sem acento, a tabela (no celular, cartões) com a situação
 * em selo com a palavra e a cor da espera, e a conta na gaveta. Na visão "Esperando pagamento", só a primeira conta (a que
 * espera há mais tempo) tem o botão forte; com a gaveta aberta, o forte é o dela. A mesma leitura (GET /api/caixa/contas,
 * a cada 15 s) e a mesma ordem do servidor; a tela não faz conta de dinheiro.
 *
 * Conferência final (0042, grupo B): a tabela vem em páginas de 50, como a lista padrão (no celular, os cartões em
 * sequência, como nas outras listas); a espera longa sai em horas e dias (`textoDaEspera`); no cartão do celular o selo
 * fica embaixo do nome, para não espremer o valor ("Falta pagar R$ 97,20" numa linha só).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao, type Situacao } from "@erp/interface";
import { MSG_TURNO_OUTRO, reais, textoDaEspera, type ContaNoPainel, type SituacaoNoPainel } from "@erp/dominio/caixa";
import { usarTurnoDaTela } from "../turno-da-tela";
import { chamar } from "../../chamar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  EstadoDaLista,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  usarCelular,
  type ColunaDaLista,
  type Ordem,
} from "../../lista-padrao";
import { JanelaDaConta } from "./JanelaDaConta";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

const NOME: Record<SituacaoNoPainel, string> = {
  conta_pedida: "Conta pedida",
  aguardando_pagamento: "Entregue, aguardando pagamento",
  em_atendimento: "Em atendimento",
  pago_aguardando_entrega: "Pago, aguardando entrega",
};
type Filtro = SituacaoNoPainel | "todas" | "esperando";
const FILTROS: { valor: Filtro; texto: string }[] = [
  { valor: "esperando", texto: "Esperando pagamento" },
  { valor: "em_atendimento", texto: "Em atendimento" },
  { valor: "pago_aguardando_entrega", texto: "Pagas" },
  { valor: "todas", texto: "Todas" },
];
/** Hipótese da decisão 0038: amarelo com 10 min esperando pagamento, vermelho com 20. */
const AMARELO_MIN = 10;
const VERMELHO_MIN = 20;
const ID_DA_LISTA = "lista-de-contas";
const POR_PAGINA = 50;

function minutosDesde(iso: string | null, agora: number): number | null {
  return iso ? Math.max(0, Math.floor((agora - new Date(iso).getTime()) / 60000)) : null;
}

const daVisao = (c: ContaNoPainel, filtro: Filtro) =>
  filtro === "todas" || (filtro === "esperando" ? c.situacao === "conta_pedida" || c.situacao === "aguardando_pagamento" : c.situacao === filtro);

/** A cor do selo: a conta paga fica verde; as outras seguem a espera (as mesmas faixas de antes). */
function situacaoDaConta(c: ContaNoPainel, min: number | null): Situacao {
  if (c.situacao === "pago_aguardando_entrega") return "ok";
  if (min === null) return "info";
  return min >= VERMELHO_MIN ? "urgente" : min >= AMARELO_MIN ? "atencao" : "info";
}

export function Receber({ pedidoInicial }: { pedidoInicial: number | null }) {
  const [contas, setContas] = useState<ContaNoPainel[] | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("esperando");
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState<Ordem>(null);
  const [aberta, setAberta] = useState<number | null>(pedidoInicial);
  const [pagina, setPagina] = useState(1);
  const [agora, setAgora] = useState(() => Date.now());
  const celular = usarCelular();
  const { antiga } = usarTurnoDaTela();

  const novaLeitura = usarOrdemDasLeituras();
  const recarregar = useCallback(async () => {
    const vale = novaLeitura();
    const r = await chamar<ContaNoPainel[]>("/api/caixa/contas");
    if (!vale()) return;
    if (r.ok && r.dados) {
      setContas(r.dados);
      setErro("");
    } else setErro(r.mensagem);
    setAgora(Date.now());
  }, [novaLeitura]);
  useEffect(() => {
    void recarregar();
    const t = setInterval(() => void recarregar(), 15000);
    return () => clearInterval(t);
  }, [recarregar]);

  const termo = busca.trim();
  const daBusca = (contas ?? []).filter((c) => !termo || achaNaBusca(termo, c.rotulo) || String(c.pedidoId) === termo || (!!c.senha && c.senha === termo));
  const visiveis = daBusca.filter((c) => daVisao(c, filtro));
  const abrir = (c: ContaNoPainel) => (setOk(""), setAberta(c.pedidoId));
  const acao = (c: ContaNoPainel) => (c.situacao === "pago_aguardando_entrega" ? "Ver" : "Receber");
  // Um laranja só: a conta que espera há mais tempo (a primeira da visão "Esperando pagamento", na ordem do servidor).
  const forte = aberta === null && filtro === "esperando" && ordem === null ? (visiveis[0]?.pedidoId ?? null) : null;
  const botao = (c: ContaNoPainel) => (
    <Botao variante={c.pedidoId === forte ? "primario" : "secundario"} aria-label={`${acao(c)} ${c.rotulo}`} onClick={() => abrir(c)}>
      {acao(c)}
    </Botao>
  );
  const selo = (c: ContaNoPainel, min: number | null) => <SeloDeSituacao situacao={situacaoDaConta(c, min)}>{NOME[c.situacao]}</SeloDeSituacao>;
  const espera = (min: number | null) => (min === null ? "" : textoDaEspera(min));

  const colunas: ColunaDaLista<ContaNoPainel>[] = [
    { id: "conta", titulo: "Conta", fixa: true, celula: (c) => <strong className="cx-conta-nome">{c.rotulo}</strong>, ordenar: (c) => c.rotulo },
    // A senha do dia do balcão (plano da senha, PR 2), como no Histórico: vem na mesma leitura do painel; a mesa não tem.
    { id: "senha", titulo: "Senha", celula: (c) => (c.senha ? <span className="lp-numero">{c.senha}</span> : "—"), ordenar: (c) => c.senha ?? "" },
    { id: "situacao", titulo: "Situação", celula: (c) => selo(c, minutosDesde(c.esperandoDesde, agora)) },
    {
      id: "espera",
      titulo: "Esperando",
      celula: (c) => <span className="lp-numero lp-suave">{espera(minutosDesde(c.esperandoDesde, agora))}</span>,
      ordenar: (c) => (c.esperandoDesde ? -new Date(c.esperandoDesde).getTime() : null),
    },
    { id: "total", titulo: "Total", alinhar: "fim", celula: (c) => <span className="lp-numero">{reais(c.totalCentavos)}</span>, ordenar: (c) => c.totalCentavos },
    { id: "falta", titulo: "Falta pagar", alinhar: "fim", celula: (c) => <strong className="lp-numero">{reais(c.saldoCentavos)}</strong>, ordenar: (c) => c.saldoCentavos },
    { id: "acao", titulo: "Ação", tituloOculto: true, alinhar: "fim", celula: botao },
  ];
  const linhas = ordenarLinhas(visiveis, colunas, ordem);
  // Páginas de 50 como a lista padrão (no celular, os cartões seguem em sequência, como nas outras listas).
  const paginaValida = Math.min(pagina, Math.max(1, Math.ceil(linhas.length / POR_PAGINA)));
  const daPagina = celular ? linhas : linhas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const mudarFiltro = (v: Filtro) => (setFiltro(v), setPagina(1));
  const mudarBusca = (v: string) => (setBusca(v), setPagina(1));
  const mudarOrdem = (o: Ordem) => (setOrdem(o), setPagina(1));

  return (
    <div className="cx-tela cx-receber">
      <header className="lp-topo">
        <div className="lp-topo__texto">
          <h1>Receber</h1>
          <p className="hor-tela__intro">As contas que esperam pagamento há mais tempo ficam no topo. Toque em Receber para abrir a conta.</p>
        </div>
      </header>
      {antiga && (
        <Aviso tipo="perigo" data-testid="tela-antiga">
          {MSG_TURNO_OUTRO}
        </Aviso>
      )}
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {/* A releitura que falha com as contas na tela: o aviso com "Tentar de novo", sem tirar a lista. */}
      {erro && contas && (
        <div className="lp-estado">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void recarregar()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      <AbasDeVisoes
        rotulo="Mostrar"
        visoes={FILTROS.map((f) => ({ id: f.valor, nome: f.texto, contagem: contas ? daBusca.filter((c) => daVisao(c, f.valor)).length : undefined }))}
        atual={filtro}
        aoEscolher={(v) => mudarFiltro(v as Filtro)}
        controla={ID_DA_LISTA}
      />
      <BarraDaLista>
        <BuscaDaLista valor={busca} aoMudar={mudarBusca} rotulo="Procurar conta" exemplo="ex.: Mesa 4, nome, número ou senha" />
      </BarraDaLista>
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!contas && !erro}
        erro={contas ? "" : erro}
        vazio={contas && visiveis.length === 0 ? "Nenhuma conta aqui agora. Quando o atendente pedir a conta ou entregar um pedido, ela aparece no topo." : null}
        textoCarregando="Carregando as contas..."
        aoTentarDeNovo={() => void recarregar()}
      >
        <div className="lp-lista" data-testid="painel-de-contas">
          {celular ? (
            <CartoesDaLista
              rotulo="Contas"
              id={ID_DA_LISTA}
              linhas={linhas}
              chave={(c) => c.pedidoId}
              propsDaLinha={(c) => ({ "data-testid": `conta-${c.pedidoId}` })}
              cartao={(c) => {
                const min = minutosDesde(c.esperandoDesde, agora);
                // O selo embaixo do nome (não ao lado): "Entregue, aguardando pagamento" é comprido e, ao lado, espremia o valor.
                return (
                  <CartaoQueAbre titulo={c.rotulo} rotulo={`Abrir a conta ${c.rotulo}`} depois={botao(c)}>
                    {selo(c, min)}
                    <span>
                      {c.senha ? `Senha ${c.senha}, total ` : "Total "}
                      {reais(c.totalCentavos)}
                      {min !== null ? `, esperando ${espera(min)}` : ""}
                    </span>
                    <span className="cx-cartao__falta">
                      Falta pagar <strong>{reais(c.saldoCentavos)}</strong>
                    </span>
                  </CartaoQueAbre>
                );
              }}
            />
          ) : (
            <>
              <TabelaPadrao
                rotulo="Contas"
                id={ID_DA_LISTA}
                colunas={colunas}
                linhas={daPagina}
                chave={(c) => c.pedidoId}
                ordem={ordem}
                aoOrdenar={mudarOrdem}
                aoAbrir={abrir}
                linhaAberta={aberta}
                propsDaLinha={(c) => ({ "data-testid": `conta-${c.pedidoId}` })}
              />
              <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["conta", "contas"]} aoMudar={setPagina} />
            </>
          )}
        </div>
      </EstadoDaLista>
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
    </div>
  );
}
