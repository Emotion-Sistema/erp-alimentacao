"use client";

/**
 * Motoboys (E29 parte 1, decisão 0073; RC-14 e RC-13): a fila de expedição do caixa e os motoboys no turno.
 *
 * - O pedido de entrega pronto chega ao caixa pelo atendente ("Levei ao caixa") e fica em "Para sair". O caixa marca os
 *   da mesma saída (1 a 6, na ordem dos toques), escolhe um motoboy no turno e toca "Montar a saída".
 * - "Tirar do motoboy" só antes do Saí (com confirmação). Depois do Saí, só o motoboy encerra.
 * - Código da entrega (parte 2): na rua, a situação do código (nunca o código). Travado (3 erros seguidos): "Liberar o
 *   código" dá mais 3 tentativas ou libera sem o código; o cliente sem o celular: "Cliente sem o código". Sempre depois de
 *   falar com o cliente e com o motivo (fica com o nome de quem liberou e a hora).
 * - Pergunta ao servidor a cada 5 s. Quem decide tudo é o servidor (permissão, motoboy no turno, pedido no caixa, dois
 *   caixas ao mesmo tempo); a tela não guarda estado de entrega.
 * - A prestação de contas do motoboy (E29 parte 3) fica logo abaixo dos motoboys no turno (`PrestacaoDeContas`).
 * - Visual Balcão, lista padrão (decisão 0042): visões com a contagem, tabela (no celular, cartões), situação em selo com a
 *   palavra, um laranja só (o "Montar a saída").
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao, type Situacao } from "@erp/interface";
import { reais, textoDaEspera } from "@erp/dominio/caixa";
import { textoDoTempo } from "@erp/dominio/entregas-rota";
import { OrdemSugerida } from "./OrdemSugerida";
import {
  NOME_DA_LIBERACAO,
  NOME_DA_SITUACAO_NA_EXPEDICAO,
  PODE_SAIR,
  type Expedicao as DadosDaExpedicao,
  type LiberacaoDoCodigo,
  type PedidoNaExpedicao,
  type SituacaoNaExpedicao,
} from "@erp/dominio/entregas";
import { chamar } from "../../chamar";
import { AreaDeTexto, BotaoExemplos, Selecao } from "../../Campo";
import { horaNaLoja } from "../../formatar";
import { AbasDeVisoes, CartaoQueAbre, CartoesDaLista, EstadoDaLista, ordenarLinhas, TabelaPadrao, usarCelular, type ColunaDaLista, type Ordem } from "../../lista-padrao";
import { PrestacaoDeContas } from "./PrestacaoDeContas";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";
import "./motoboys.css";

const A_CADA_MS = 5_000;
const ID_DA_LISTA = "fila-de-expedicao";

type Visao = "para_sair" | "a_caminho" | "com_motoboy" | "todos";
const VISOES: { id: Visao; nome: string; situacoes: SituacaoNaExpedicao[] | null }[] = [
  { id: "para_sair", nome: "Para sair", situacoes: ["para_sair", "voltou"] },
  { id: "a_caminho", nome: "Na cozinha", situacoes: ["na_cozinha", "pronto_para_buscar"] },
  { id: "com_motoboy", nome: "Com motoboy", situacoes: ["com_motoboy", "na_rua", "entregue_falta_fechar"] },
  { id: "todos", nome: "Todos", situacoes: null },
];
const daVisao = (p: PedidoNaExpedicao, v: Visao) => {
  const s = VISOES.find((x) => x.id === v)!.situacoes;
  return !s || s.includes(p.situacao);
};
const COR: Record<SituacaoNaExpedicao, Situacao> = {
  na_cozinha: "inativo",
  pronto_para_buscar: "atencao",
  para_sair: "ok",
  com_motoboy: "info",
  na_rua: "info",
  voltou: "urgente",
  entregue_falta_fechar: "atencao",
};
const TEXTO_DO_CODIGO = { pedir: "", travado: "Código travado", sem_codigo: "Liberado sem código", indisponivel: "Saiu sem código" } as const;
const minutos = (desde: string, agora: number) => Math.max(0, Math.floor((agora - Date.parse(desde)) / 60_000));
const textoDosItens = (p: PedidoNaExpedicao) => p.itens.map((i) => `${i.quantidade}x ${i.descricao}`).join(", ");

export function Expedicao() {
  const [dados, setDados] = useState<DadosDaExpedicao | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [visao, setVisao] = useState<Visao>("para_sair");
  const [ordem, setOrdem] = useState<Ordem>(null);
  /** Os pedidos marcados, na ordem dos toques (é a ordem da saída). */
  const [marcados, setMarcados] = useState<number[]>([]);
  const [motoboyId, setMotoboyId] = useState("");
  const [tirando, setTirando] = useState<number | null>(null);
  /** O pedido com "Liberar o código" aberto, o que fazer e o que o cliente disse. */
  const [liberando, setLiberando] = useState<number | null>(null);
  const [liberacao, setLiberacao] = useState<LiberacaoDoCodigo | "">("");
  const [motivoDaLiberacao, setMotivoDaLiberacao] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [agora, setAgora] = useState(() => Date.now());
  const celular = usarCelular();

  const novaLeitura = usarOrdemDasLeituras();
  const recarregar = useCallback(async () => {
    const vale = novaLeitura();
    const r = await chamar<DadosDaExpedicao>("/api/caixa/expedicao");
    if (!vale()) return;
    if (r.ok && r.dados) {
      const d = r.dados;
      setDados(d);
      setErro("");
      // O que não pode mais sair (outro caixa montou, o pedido terminou) sai da marcação.
      setMarcados((m) => m.filter((id) => d.pedidos.some((p) => p.pedidoId === id && PODE_SAIR.includes(p.situacao))));
      setMotoboyId((atual) => (atual && !d.motoboys.some((x) => String(x.usuarioId) === atual) ? "" : atual));
    } else setErro(r.mensagem);
    setAgora(Date.now());
  }, [novaLeitura]);
  useEffect(() => {
    void recarregar();
    const t = setInterval(() => void recarregar(), A_CADA_MS);
    return () => clearInterval(t);
  }, [recarregar]);

  const pedidos = dados?.pedidos ?? [];
  const visiveis = pedidos.filter((p) => daVisao(p, visao));
  const limite = dados?.limitePorSaida ?? 6;
  const podeMarcar = (p: PedidoNaExpedicao) => PODE_SAIR.includes(p.situacao);
  const alternar = (id: number, marcar: boolean) =>
    setMarcados((m) => (marcar ? (m.includes(id) || m.length >= limite ? m : [...m, id]) : m.filter((x) => x !== id)));

  async function montar() {
    setErro("");
    setOk("");
    setOcupado(true);
    const r = await chamar<{ saidaId: number }>("/api/caixa/expedicao/saida", "POST", { motoboyId: Number(motoboyId), pedidoIds: marcados });
    setOcupado(false);
    if (!r.ok) {
      setErro(r.mensagem);
    } else {
      const nome = dados?.motoboys.find((m) => String(m.usuarioId) === motoboyId)?.nome ?? "o motoboy";
      setOk(`Saída montada para ${nome}: ${marcados.length} ${marcados.length === 1 ? "pedido" : "pedidos"}. Ele recebe no aplicativo.`);
      setMarcados([]);
      setMotoboyId("");
    }
    await recarregar();
  }

  async function tirar(p: PedidoNaExpedicao) {
    if (!p.entregaId) return;
    setErro("");
    setOk("");
    setOcupado(true);
    const r = await chamar("/api/caixa/expedicao/tirar", "POST", { entregaId: p.entregaId });
    setOcupado(false);
    setTirando(null);
    if (!r.ok) setErro(r.mensagem);
    else setOk(`${p.rotulo} voltou para Para sair.`);
    await recarregar();
  }

  async function liberar(p: PedidoNaExpedicao) {
    if (!p.entregaId || !liberacao) return;
    setErro("");
    setOk("");
    setOcupado(true);
    const r = await chamar("/api/caixa/expedicao/codigo", "POST", { entregaId: p.entregaId, tipo: liberacao, motivo: motivoDaLiberacao });
    setOcupado(false);
    if (!r.ok) setErro(r.mensagem);
    else {
      setOk(liberacao === "sem_codigo" ? `${p.rotulo}: liberada sem o código. ${p.motoboy ?? "O motoboy"} já pode tocar Entregue.` : `${p.rotulo}: mais 3 tentativas para o código.`);
      setLiberando(null);
    }
    await recarregar();
  }
  const abrirLiberacao = (p: PedidoNaExpedicao) => {
    setLiberando(p.pedidoId);
    setLiberacao(p.confirmacao?.situacao === "travado" ? "" : "sem_codigo");
    setMotivoDaLiberacao("");
    setErro("");
    setOk("");
  };
  const emLiberacao = liberando ? pedidos.find((p) => p.pedidoId === liberando && p.situacao === "na_rua" && p.confirmacao && p.confirmacao.situacao !== "sem_codigo") : undefined;

  const selo = (p: PedidoNaExpedicao) => <SeloDeSituacao situacao={COR[p.situacao]}>{NOME_DA_SITUACAO_NA_EXPEDICAO[p.situacao]}</SeloDeSituacao>;
  const detalhe = (p: PedidoNaExpedicao) =>
    p.situacao === "entregue_falta_fechar"
      ? `Entregue por ${p.motoboy ?? "motoboy"}: receba ${p.naEntrega ? reais(p.naEntrega.valorCentavos) : "o dinheiro"} dele e marque Pago em Prestação de contas`
      : p.situacao === "voltou"
        ? `Voltou: ${p.motivo ?? ""}`
        : p.situacao === "com_motoboy" || p.situacao === "na_rua"
          ? [`Com ${p.motoboy}`, p.confirmacao ? TEXTO_DO_CODIGO[p.confirmacao.situacao] : "", p.naEntrega ? `Receber ${reais(p.naEntrega.valorCentavos)} na entrega` : ""].filter(Boolean).join(". ")
          : p.tentativas > 0
            ? `Já saiu ${p.tentativas}x`
            : "";
  const acao = (p: PedidoNaExpedicao) => {
    if (p.situacao === "na_rua" && p.entregaId && p.confirmacao && p.confirmacao.situacao !== "sem_codigo") {
      const travado = p.confirmacao.situacao === "travado";
      return (
        <Botao variante="secundario" onClick={() => abrirLiberacao(p)} aria-label={`${travado ? "Liberar o código de" : "Cliente sem o código:"} ${p.rotulo}`}>
          {travado ? "Liberar o código" : "Cliente sem o código"}
        </Botao>
      );
    }
    if (p.situacao !== "com_motoboy" || !p.entregaId) return null;
    if (tirando === p.entregaId)
      return (
        <span className="mb-confirma">
          <Botao variante="secundario" onClick={() => void tirar(p)} disabled={ocupado} aria-label={`Confirmar: tirar ${p.rotulo} do motoboy`}>
            Confirmar
          </Botao>
          <Botao variante="secundario" onClick={() => setTirando(null)}>
            Não
          </Botao>
        </span>
      );
    return (
      <Botao variante="secundario" onClick={() => setTirando(p.entregaId)} aria-label={`Tirar ${p.rotulo} do motoboy`}>
        Tirar do motoboy
      </Botao>
    );
  };
  // Marcar é um botão (alvo grande, sem campo de formulário): o número mostra a ordem na saída.
  const marcacao = (p: PedidoNaExpedicao) => {
    if (!podeMarcar(p)) return null;
    const marcado = marcados.includes(p.pedidoId);
    return (
      <Botao
        variante="secundario"
        aria-pressed={marcado}
        aria-label={`${marcado ? "Desmarcar" : "Marcar"} ${p.rotulo} para a saída`}
        onClick={() => alternar(p.pedidoId, !marcado)}
        disabled={!marcado && marcados.length >= limite}
      >
        {marcado ? `${marcados.indexOf(p.pedidoId) + 1}º, desmarcar` : "Marcar"}
      </Botao>
    );
  };

  const colunas: ColunaDaLista<PedidoNaExpedicao>[] = [
    { id: "marca", titulo: "Marcar", tituloOculto: true, celula: marcacao },
    { id: "pedido", titulo: "Pedido", fixa: true, celula: (p) => <strong>{p.rotulo}</strong>, ordenar: (p) => p.rotulo },
    { id: "bairro", titulo: "Bairro", celula: (p) => <span>{p.bairro}{p.tempo && <span className="lp-suave"> ({textoDoTempo(p.tempo)})</span>}</span>, ordenar: (p) => p.bairro },
    { id: "situacao", titulo: "Situação", celula: (p) => <span className="mb-situacao">{selo(p)}<span className="lp-suave">{detalhe(p)}</span></span> },
    { id: "itens", titulo: "Itens", celula: (p) => <span className="mb-itens">{textoDosItens(p)}</span> },
    { id: "ha", titulo: "Há", celula: (p) => <span className="lp-numero lp-suave">{textoDaEspera(minutos(p.desde, agora))}</span>, ordenar: (p) => -Date.parse(p.desde) },
    { id: "acao", titulo: "Ação", tituloOculto: true, alinhar: "fim", celula: acao },
  ];
  const linhas = ordenarLinhas(visiveis, colunas, ordem);
  const motoboys = dados?.motoboys ?? [];

  return (
    <div className="cx-tela mb-expedicao">
      <header className="lp-topo">
        <div className="lp-topo__texto">
          <h1>Motoboys</h1>
          <p className="hor-tela__intro">Marque os pedidos de entrega da mesma saída, escolha o motoboy e toque em Montar a saída.</p>
        </div>
      </header>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && dados && <Aviso tipo="perigo">{erro}</Aviso>}

      {emLiberacao && (
        <section className="mb-saida" aria-label={`Liberar o código de ${emLiberacao.rotulo}`} data-testid="liberar-codigo">
          <h2 className="mb-titulo">
            {emLiberacao.confirmacao?.situacao === "travado" ? "Código travado" : "Cliente sem o código"}: {emLiberacao.rotulo}, com {emLiberacao.motoboy}
          </h2>
          <p className="lp-suave">Ligue para o cliente antes. Você nunca vê o código: o cliente lê na página do pedido. Fica registrado com o seu nome e a hora.</p>
          <BotaoExemplos />
          <Selecao
            rotulo="O que fazer"
            explicacao="Mais 3 tentativas, se o cliente achou o código. Sem o código, se ele confirmou por telefone que pode entregar (está sem o celular, outra pessoa recebe)."
            exemplo="Entregar sem o código, a cliente está sem bateria"
            value={liberacao}
            onChange={(ev) => setLiberacao(ev.target.value as LiberacaoDoCodigo | "")}
            opcoes={[
              { valor: "", texto: "Escolha o que fazer" },
              ...(emLiberacao.confirmacao?.situacao === "travado" ? [{ valor: "nova_chance", texto: NOME_DA_LIBERACAO.nova_chance }] : []),
              { valor: "sem_codigo", texto: NOME_DA_LIBERACAO.sem_codigo },
            ]}
          />
          <AreaDeTexto
            rotulo="O que o cliente disse"
            explicacao="Curto, até 200 letras. Fica no registro da entrega."
            exemplo="Liguei para a cliente: o celular descarregou e ela está na porta"
            value={motivoDaLiberacao}
            onChange={(ev) => setMotivoDaLiberacao(ev.target.value)}
            maxLength={200}
          />
          <span className="mb-confirma">
            <Botao onClick={() => void liberar(emLiberacao)} disabled={ocupado || !liberacao || motivoDaLiberacao.trim().length < 3}>
              Confirmar
            </Botao>
            <Botao variante="secundario" onClick={() => setLiberando(null)}>
              Voltar
            </Botao>
          </span>
        </section>
      )}

      <section className="mb-motoboys" aria-label="Motoboys no turno" data-testid="motoboys-no-turno">
        <h2 className="mb-titulo">Motoboys no turno</h2>
        {dados && motoboys.length === 0 && <p className="lp-suave">Nenhum motoboy no turno. Ele aparece aqui quando entra no aplicativo com o cargo Motoboy.</p>}
        <ul className="mb-motoboys__lista">
          {motoboys.map((m) => (
            <li key={m.usuarioId} className="mb-motoboy">
              <span>{m.nome}</span>
              {(m.voltaEm || m.voltaSemPrevisao) && (
                <span className="lp-suave" data-testid={`volta-${m.usuarioId}`}>
                  {m.voltaEm ? `Volta por volta das ${horaNaLoja(m.voltaEm)}` : "Volta sem previsão (bairro sem tempo)"}
                </span>
              )}
              {m.naRuaDesde ? (
                <SeloDeSituacao situacao="atencao">{`Na rua há ${textoDaEspera(minutos(m.naRuaDesde, agora))}`}</SeloDeSituacao>
              ) : m.voltaEm ? (
                <SeloDeSituacao situacao="info">Voltando</SeloDeSituacao>
              ) : m.comEle > 0 ? (
                <SeloDeSituacao situacao="info">{`${m.comEle} ${m.comEle === 1 ? "pedido" : "pedidos"} para sair`}</SeloDeSituacao>
              ) : (
                <SeloDeSituacao situacao="ok">Livre</SeloDeSituacao>
              )}
            </li>
          ))}
        </ul>
      </section>

      <PrestacaoDeContas />

      <section className="mb-saida" aria-label="Montar a saída" data-testid="montar-saida">
        <BotaoExemplos />
        <p className="mb-saida__conta">
          {marcados.length === 0 ? `Nenhum pedido marcado (até ${limite} por saída).` : `${marcados.length} ${marcados.length === 1 ? "pedido marcado" : "pedidos marcados"} (até ${limite}), nesta ordem.`}
        </p>
        <OrdemSugerida marcados={marcados.map((id) => pedidos.find((p) => p.pedidoId === id)).filter((p): p is PedidoNaExpedicao => !!p)} aoUsar={setMarcados} />
        <Selecao
          rotulo="Motoboy"
          explicacao="Só aparece quem está no turno, com o cargo Motoboy no aplicativo."
          exemplo="o motoboy livre ou o que volta primeiro"
          value={motoboyId}
          onChange={(e) => setMotoboyId(e.target.value)}
          opcoes={[{ valor: "", texto: "Escolha o motoboy" }, ...motoboys.map((m) => ({ valor: String(m.usuarioId), texto: m.nome }))]}
        />
        <Botao onClick={() => void montar()} disabled={ocupado || marcados.length === 0 || !motoboyId}>
          Montar a saída
        </Botao>
      </section>

      <AbasDeVisoes
        rotulo="Mostrar"
        visoes={VISOES.map((v) => ({ id: v.id, nome: v.nome, contagem: dados ? pedidos.filter((p) => daVisao(p, v.id)).length : undefined }))}
        atual={visao}
        aoEscolher={(v) => setVisao(v as Visao)}
        controla={ID_DA_LISTA}
      />
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!dados && !erro}
        erro={dados ? "" : erro}
        vazio={dados && visiveis.length === 0 ? "Nenhum pedido de entrega aqui agora. Quando o atendente trouxer um pedido pronto, ele aparece em Para sair." : null}
        textoCarregando="Carregando os pedidos de entrega..."
        aoTentarDeNovo={() => void recarregar()}
      >
        <div className="lp-lista" data-testid="fila-de-expedicao">
          {celular ? (
            <CartoesDaLista
              rotulo="Pedidos de entrega"
              id={ID_DA_LISTA}
              linhas={linhas}
              chave={(p) => p.pedidoId}
              propsDaLinha={(p) => ({ "data-testid": `entrega-${p.pedidoId}` })}
              cartao={(p) => (
                <CartaoQueAbre titulo={p.rotulo} rotulo={p.rotulo} depois={acao(p) ?? marcacao(p)}>
                  {selo(p)}
                  <span>
                    {p.bairro}
                    {detalhe(p) ? `, ${detalhe(p)}` : ""}
                  </span>
                  <span className="mb-itens">{textoDosItens(p)}</span>
                </CartaoQueAbre>
              )}
            />
          ) : (
            <TabelaPadrao
              rotulo="Pedidos de entrega"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(p) => p.pedidoId}
              ordem={ordem}
              aoOrdenar={setOrdem}
              propsDaLinha={(p) => ({ "data-testid": `entrega-${p.pedidoId}` })}
            />
          )}
        </div>
      </EstadoDaLista>
    </div>
  );
}
