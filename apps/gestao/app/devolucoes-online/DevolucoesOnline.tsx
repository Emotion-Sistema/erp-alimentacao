"use client";

/**
 * Devoluções online (E27 parte 2, decisão 0058) na LISTA PADRÃO (decisão 0042): o dinheiro da loja online que volta ao
 * cliente pelo provedor (Pix e cartão). A devolução é automática (o worker pede ao provedor); a tela mostra a fila, as
 * feitas e as que falharam, e quem tem `pagamento_online.devolver` toca "Tentar de novo" e cancela um pedido online pago.
 * - Visões: Para devolver (na fila e pedidas ao provedor), Com falha, Devolvidas e Todas, com a contagem.
 * - Gaveta da devolução: a situação, o porquê, o cancelamento da gerência (se houve) e cada passo com quem e quando.
 * - Gaveta "Cancelar pedido online": o número do pedido, a conferência (itens, valor, se a cozinha já começou), o motivo
 *   e se o material ainda serve; revisar antes de confirmar.
 * Sem dado pessoal do cliente. A página confere a permissão no servidor e cada rota confere de novo.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import {
  NOME_DA_FORMA_ONLINE,
  NOME_DA_SITUACAO_DA_DEVOLUCAO,
  NOME_DO_PASSO_DA_DEVOLUCAO,
  SELO_DA_SITUACAO_DA_DEVOLUCAO,
  nomeDoErroDaDevolucao,
  nomeDoMotivoDaDevolucao,
  RISCO_DE_RESOLVER_A_MAO,
  type DetalheDaDevolucao,
  type DevolucaoOnline,
  type PedidoOnlineParaCancelar,
} from "@erp/dominio/loja-estorno";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, BotaoExemplos, Campo, Grupo, OpcaoDoGrupo } from "../Campo";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../lista-padrao";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

const ID_DA_LISTA = "lista-de-devolucoes";
const POR_PAGINA = 50;
const VISOES = ["a_devolver", "falhou", "devolvidas", "todas"] as const;
type VisaoDasDevolucoes = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDasDevolucoes, string> = { a_devolver: "Para devolver", falhou: "Com falha ou a conferir", devolvidas: "Devolvidas", todas: "Todas" };
const PADRAO: PreferenciasDaLista<VisaoDasDevolucoes> = { visao: "a_devolver", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (d: DevolucaoOnline, v: VisaoDasDevolucoes) =>
  v === "todas" ||
  (v === "a_devolver"
    ? d.situacao === "pendente" || d.situacao === "enviado"
    : v === "falhou"
      ? d.situacao === "falhou" || d.situacao === "a_conferir"
      : d.situacao === "estornado" || d.situacao === "resolvido_a_mao");
const PERIODOS = [
  { valor: "7", texto: "Devolvidas nos últimos 7 dias" },
  { valor: "90", texto: "Devolvidas nos últimos 90 dias" },
];
const novaChave = () => `canc-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`;

const Selo = ({ d }: { d: Pick<DevolucaoOnline, "situacao"> }) => (
  <SeloDeSituacao situacao={SELO_DA_SITUACAO_DA_DEVOLUCAO[d.situacao]}>{NOME_DA_SITUACAO_DA_DEVOLUCAO[d.situacao]}</SeloDeSituacao>
);

/** O que acontece agora com a devolução, em uma frase. */
function quando(d: DevolucaoOnline): string {
  if (d.situacao === "estornado") return d.devolvidaEm ? `Devolvida em ${formatarDataHora(d.devolvidaEm)}` : "Devolvida";
  if (d.situacao === "resolvido_a_mao") return d.devolvidaEm ? `Resolvida à mão em ${formatarDataHora(d.devolvidaEm)}` : "Resolvida à mão";
  if (d.situacao === "falhou") return "Parada: toque em Tentar de novo";
  if (d.situacao === "a_conferir") return "De antes da devolução automática: confira e decida";
  if (d.situacao === "enviado") return "Esperando a confirmação do provedor";
  return d.proximaEm ? `Próxima tentativa ${formatarDataHora(d.proximaEm)}` : "Na fila";
}

export function DevolucoesOnline({ usuarioId }: { usuarioId: number }) {
  const [periodo, setPeriodo] = useState("");
  const dias = Number(periodo || 30);
  const [lista, setLista] = useState<DevolucaoOnline[] | null>(null);
  const [podeDevolver, setPodeDevolver] = useState(false);
  const [cortado, setCortado] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [busca, setBusca] = useState("");
  const [forma, setForma] = useState("");
  const [pagina, setPagina] = useState(1);
  const [aberta, setAberta] = useState<number | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`devolucoes-online.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async (d: number, vivo: () => boolean = () => true) => {
    const vale = novaLeitura();
    setErro("");
    const r = await chamar<{ devolucoes: DevolucaoOnline[]; cortado: boolean; podeDevolver: boolean }>(`/api/devolucoes-online?dias=${d}`);
    if (!vivo() || !vale()) return;
    if (r.ok && r.dados) {
      setLista(r.dados.devolucoes);
      setCortado(r.dados.cortado);
      setPodeDevolver(r.dados.podeDevolver);
    } else setErro(r.mensagem);
  }, [novaLeitura]);

  useEffect(() => {
    let vivo = true;
    setLista(null);
    void carregar(dias, () => vivo);
    // A fila anda sozinha (o worker devolve a cada 30 s): a lista se atualiza a cada 30 s.
    const relogio = setInterval(() => void carregar(dias, () => vivo), 30_000);
    return () => {
      vivo = false;
      clearInterval(relogio);
    };
  }, [dias, carregar]);

  const todos = lista ?? [];
  const filtrados = todos.filter((d) => (!forma || d.forma === forma) && achaNaBusca(busca, String(d.pedidoId), nomeDoMotivoDaDevolucao(d.motivo), NOME_DA_FORMA_ONLINE[d.forma]));
  const visao = prefs.visao;
  const naAba = filtrados.filter((d) => naVisao(d, visao));

  const rotuloDoPedido = (d: DevolucaoOnline) => `Pedido online ${d.pedidoId}`;
  const valor = (d: DevolucaoOnline) => <span className="lp-numero">{textoDosCentavos(d.valorCentavos)}</span>;
  const todasAsColunas: ColunaDaLista<DevolucaoOnline>[] = [
    {
      id: "pedido",
      titulo: "Pedido",
      fixa: true,
      celula: (d) => <NomeQueAbre nome={rotuloDoPedido(d)} rotulo={`Abrir a devolução do ${rotuloDoPedido(d).toLowerCase()}`} aoAbrir={() => setAberta(d.id)} detalhe={nomeDoMotivoDaDevolucao(d.motivo)} />,
      ordenar: (d) => d.pedidoId,
    },
    { id: "forma", titulo: "Forma", celula: (d) => NOME_DA_FORMA_ONLINE[d.forma], ordenar: (d) => d.forma },
    { id: "valor", titulo: "Valor", alinhar: "fim", celula: valor, ordenar: (d) => d.valorCentavos },
    { id: "situacao", titulo: "Situação", celula: (d) => <Selo d={d} />, ordenar: (d) => NOME_DA_SITUACAO_DA_DEVOLUCAO[d.situacao] },
    { id: "quando", titulo: "Agora", celula: (d) => <span className="cad-texto-curto">{quando(d)}</span>, ordenar: (d) => d.proximaEm ?? d.devolvidaEm ?? "" },
    { id: "falhas", titulo: "Falhas", alinhar: "fim", celula: (d) => <span className="lp-numero" title={nomeDoErroDaDevolucao(d.erro) ?? undefined}>{d.falhas}</span>, ordenar: (d) => d.falhas },
    { id: "criada", titulo: "Desde", celula: (d) => formatarDataHora(d.criadaEm), ordenar: (d) => d.criadaEm },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const chaveDoFiltro = JSON.stringify([busca, forma, periodo, visao, prefs.ordem]);
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
  }
  const paginaValida = Math.min(pagina, Math.max(1, Math.ceil(linhas.length / POR_PAGINA)));
  const daPagina = linhas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (d: DevolucaoOnline) => ({ "data-testid": `devolucao-${d.id}` });
  const filtrando = !!(busca.trim() || forma);
  const vazio = !lista
    ? null
    : todos.length === 0
      ? "Nenhuma devolução online. Quando um pagamento online precisar voltar ao cliente (pedido que não deu para fazer, ou cancelado pela gerência), ele aparece aqui e é devolvido sozinho pelo provedor."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : filtrando
            ? "Nenhuma devolução com esses filtros."
            : visao === "a_devolver"
              ? "Nada para devolver agora: todas as devoluções foram confirmadas pelo provedor."
              : "Nenhuma devolução nesta visão."
        : null;

  return (
    <div className="hor-tela lp-tela">
      <TopoDaLista
        titulo="Devoluções online"
        intro="O dinheiro da loja online que volta ao cliente pelo provedor (Pix ou cartão), sozinho. Aqui você acompanha e, se falhar, tenta de novo."
        acoes={
          podeDevolver && (
            <Botao variante="primario" onClick={() => setCancelando(true)} data-testid="abrir-cancelar-pedido">
              Cancelar pedido online
            </Botao>
          )
        }
      />
      {aviso && (
        <Aviso tipo="sucesso">
          <span role="status" data-testid="aviso-devolucoes">
            {aviso}
          </span>
        </Aviso>
      )}
      <BarraDaLista
        direita={
          !celular && (
            <BotaoColunas
              colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))}
              aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })}
            />
          )
        }
      >
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar devolução" exemplo="Buscar, ex.: 1234" />
        <ChipDeFiltro
          rotulo="Forma"
          todosTexto="Pix ou cartão"
          opcoes={[
            { valor: "pix", texto: "Pix" },
            { valor: "cartao", texto: "Cartão" },
          ]}
          valor={forma}
          aoMudar={setForma}
        />
        <ChipDeFiltro rotulo="Período" todosTexto="Devolvidas nos últimos 30 dias" opcoes={PERIODOS} valor={periodo} aoMudar={setPeriodo} />
      </BarraDaLista>
      <AbasDeVisoes
        rotulo="Visões das devoluções"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDasDevolucoes })}
        visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtrados.filter((d) => naVisao(d, v)).length }))}
      />
      {cortado && <Aviso tipo="atencao">Mostrando só as {todos.length} mais recentes: escolha um período menor.</Aviso>}
      {todos.some((d) => d.simulacao) && <Aviso tipo="atencao">Ambiente de teste: estas devoluções são do provedor de simulação e nenhum dinheiro de verdade se move.</Aviso>}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={erro}
        textoCarregando="Carregando as devoluções…"
        aoTentarDeNovo={() => void carregar(dias)}
        vazio={vazio}
        acao={
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setForma("");
              }}
            >
              Limpar a busca e os filtros
            </Botao>
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Devoluções online"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(d) => d.id}
            propsDaLinha={propsDaLinha}
            cartao={(d) => (
              <CartaoQueAbre titulo={rotuloDoPedido(d)} rotulo={`Abrir a devolução do ${rotuloDoPedido(d).toLowerCase()}`} aoAbrir={() => setAberta(d.id)} lado={valor(d)}>
                <span className="cad-selos">
                  <Selo d={d} />
                  <span className="lp-suave">{NOME_DA_FORMA_ONLINE[d.forma]}</span>
                </span>
                <span className="lp-suave">
                  {nomeDoMotivoDaDevolucao(d.motivo)}. {quando(d)}.
                </span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Devoluções online"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(d) => d.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(d) => setAberta(d.id)}
              linhaAberta={aberta}
              propsDaLinha={propsDaLinha}
            />
            <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["devolução", "devoluções"]} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
      {/* No celular as ações do topo somem: o botão flutuante faz o mesmo. */}
      {celular && podeDevolver && !cancelando && aberta === null && <BotaoFlutuante rotulo="Cancelar pedido online" aoClicar={() => setCancelando(true)} />}
      {aberta !== null && (
        <GavetaDaDevolucao
          id={aberta}
          aoFechar={() => setAberta(null)}
          aoMudar={(texto) => {
            setAviso(texto);
            void carregar(dias);
          }}
        />
      )}
      {cancelando && (
        <GavetaDeCancelar
          aoFechar={() => setCancelando(false)}
          aoCancelar={(r) => {
            setCancelando(false);
            const fatura = r.faturaDesfeitaCentavos > 0 ? ` A parte da empresa (${textoDosCentavos(r.faturaDesfeitaCentavos)}) saiu da fatura do convênio.` : "";
            setAviso(
              !r.devolucao
                ? `Pedido online ${r.pedidoId} cancelado. Nada foi pago online.${fatura}`
                : r.devolucao.situacao === "estornado"
                  ? `Pedido online ${r.pedidoId} cancelado. O provedor já confirmou a devolução de ${textoDosCentavos(r.devolucao.valorCentavos)}.${fatura}`
                  : `Pedido online ${r.pedidoId} cancelado. A devolução de ${textoDosCentavos(r.devolucao.valorCentavos)} está na fila do provedor.${fatura}`,
            );
            void carregar(dias);
            if (r.devolucao) setAberta(r.devolucao.id);
          }}
        />
      )}
    </div>
  );
}

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

function GavetaDaDevolucao({ id, aoFechar, aoMudar }: { id: number; aoFechar: () => void; aoMudar: (texto: string) => void }) {
  const [d, setD] = useState<DetalheDaDevolucao | null>(null);
  const [erro, setErro] = useState("");
  const [tentando, setTentando] = useState(false);
  const [resolvendo, setResolvendo] = useState(false);
  const [motivo, setMotivo] = useState("");
  const idTitulo = useId();

  const ler = useCallback(async () => {
    setErro("");
    const r = await chamar<DetalheDaDevolucao>(`/api/devolucoes-online/item?id=${id}`);
    if (r.ok && r.dados) setD(r.dados);
    else setErro(r.mensagem);
  }, [id]);
  useEffect(() => {
    void ler();
  }, [ler]);

  async function tentar() {
    setErro("");
    setTentando(true);
    const r = await chamar<DetalheDaDevolucao>("/api/devolucoes-online/tentar", "POST", { id });
    setTentando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setD(r.dados);
    aoMudar(
      r.dados.situacao === "estornado"
        ? `Devolução do pedido online ${r.dados.pedidoId} confirmada pelo provedor.`
        : `Devolução do pedido online ${r.dados.pedidoId} pedida de novo ao provedor: ${NOME_DA_SITUACAO_DA_DEVOLUCAO[r.dados.situacao].toLowerCase()}.`,
    );
  }

  async function resolver(e: FormEvent) {
    e.preventDefault();
    if (motivo.trim().length < 3) return setErro("Escreva o motivo.");
    setErro("");
    setTentando(true);
    const r = await chamar<DetalheDaDevolucao>("/api/devolucoes-online/resolver", "POST", { id, motivo: motivo.trim() });
    setTentando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setD(r.dados);
    setResolvendo(false);
    setMotivo("");
    aoMudar(`Devolução do pedido online ${r.dados.pedidoId} encerrada à mão. Ficou no histórico com o seu nome.`);
  }

  const aConferir = d?.situacao === "a_conferir";
  return (
    <JanelaModal
      titulo="Devolução online"
      className="lp-gaveta"
      sujo={resolvendo && motivo.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-devolucao"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Devolução online</span>
          {d && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">Pedido online {d.pedidoId}</span>
              <span className="cad-gaveta__sub">
                {NOME_DA_FORMA_ONLINE[d.forma]}, {textoDosCentavos(d.valorCentavos)}
              </span>
            </span>
          )}
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && d && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Fechar />
          {d?.podeResolverAMao && !resolvendo && (
            <Botao type="button" variante="secundario" onClick={() => setResolvendo(true)} data-testid="resolver-a-mao">
              {aConferir ? "Já devolvido à mão" : "Resolvido no painel do provedor"}
            </Botao>
          )}
          {resolvendo && (
            <Botao type="submit" form={`${idTitulo}-resolver`} variante="perigo" disabled={tentando} data-testid="confirmar-resolver-a-mao">
              {tentando ? "Gravando..." : "Confirmar e encerrar"}
            </Botao>
          )}
          {d?.podeTentarDeNovo && !resolvendo && (
            <Botao type="button" variante="primario" disabled={tentando} onClick={() => void tentar()} data-testid="tentar-de-novo">
              {tentando ? "Pedindo ao provedor..." : aConferir ? "Devolver pelo provedor" : "Tentar de novo"}
            </Botao>
          )}
        </>
      }
    >
      {!d && !erro && <p className="hor-vazio">Carregando a devolução…</p>}
      {erro && !d && (
        <div className="lp-estado">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void ler()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {d && (
        <div data-testid="detalhe-devolucao">
          <p>
            <Selo d={d} /> <span data-testid="agora-da-devolucao">{quando(d)}</span>
          </p>
          {d.simulacao && <Aviso tipo="atencao">Provedor de simulação: nenhum dinheiro de verdade se move.</Aviso>}
          {aConferir && (
            <Aviso tipo="atencao">
              Este pagamento já estava a devolver antes da devolução automática: confira no provedor se ele já foi devolvido à mão. Se não foi, toque em Devolver
              pelo provedor; se já foi, em Já devolvido à mão.
            </Aviso>
          )}
          {resolvendo && (
            <section className="cad-gaveta__bloco" aria-labelledby={`${idTitulo}-resolver-titulo`}>
              <h3 id={`${idTitulo}-resolver-titulo`}>{aConferir ? "Já devolvido à mão" : "Resolvido no painel do provedor"}</h3>
              <p className="lp-suave">O sistema não mexe no dinheiro: só encerra o caso, com o seu nome, a hora e o motivo.</p>
              {d.situacao === "falhou" && (
                <Aviso tipo="atencao">
                  <span data-testid="risco-de-resolver">{RISCO_DE_RESOLVER_A_MAO}</span>
                </Aviso>
              )}
              <BotaoExemplos />
              <AjudaRecolhida>
                <form id={`${idTitulo}-resolver`} className="hor-form" onSubmit={(e) => void resolver(e)}>
                  <Campo
                    rotulo="Motivo"
                    explicacao="O que foi feito no provedor e por quê. Fica no histórico desta devolução."
                    exemplo="Devolvido pelo painel do provedor em 09/12, comprovante na pasta do caixa."
                    maxLength={200}
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    data-testid="motivo-resolver"
                  />
                </form>
              </AjudaRecolhida>
              <Botao type="button" variante="secundario" onClick={() => (setResolvendo(false), setMotivo(""))}>
                Voltar
              </Botao>
            </section>
          )}
          {d.situacao === "falhou" && (
            <Aviso tipo="perigo">
              {nomeDoErroDaDevolucao(d.erro) ?? "O provedor não devolveu"}. {d.podeTentarDeNovo ? "Toque em Tentar de novo ou devolva pelo provedor, à mão." : "Peça a quem pode tentar de novo."}
            </Aviso>
          )}
          <section className="cad-gaveta__bloco" aria-labelledby={`${idTitulo}-dados`}>
            <h3 id={`${idTitulo}-dados`}>A devolução</h3>
            <dl className="cad-gaveta__dados">
              <dt>Por quê</dt>
              <dd data-testid="motivo-da-devolucao">{nomeDoMotivoDaDevolucao(d.motivo)}</dd>
              <dt>Valor</dt>
              <dd>{textoDosCentavos(d.valorCentavos)} (o mesmo valor pago)</dd>
              <dt>Desde</dt>
              <dd>{formatarDataHora(d.criadaEm)}</dd>
              {d.cancelamento && (
                <>
                  <dt>Cancelado por</dt>
                  <dd>
                    {d.cancelamento.por}, {formatarDataHora(d.cancelamento.em)}
                  </dd>
                  <dt>Motivo</dt>
                  <dd>{d.cancelamento.motivo}</dd>
                  <dt>Cozinha</dt>
                  <dd>
                    {d.cancelamento.producao === "antes" ? "Ainda não tinha começado" : "Já tinha começado"};{" "}
                    {d.cancelamento.materialServe ? "o material voltou ao estoque" : "o material virou perda"}
                  </dd>
                </>
              )}
            </dl>
          </section>
          <section className="cad-gaveta__bloco" aria-labelledby={`${idTitulo}-passos`}>
            <h3 id={`${idTitulo}-passos`}>Passo a passo</h3>
            <ol className="nf-historico" data-testid="passos-da-devolucao">
              {d.passos.map((p, i) => (
                <li key={i}>
                  {NOME_DO_PASSO_DA_DEVOLUCAO[p.tipo]}
                  {p.detalhe && (p.tipo === "sem_resposta" || p.tipo === "recusado" || p.tipo === "falhou") ? ` (${nomeDoErroDaDevolucao(p.detalhe)})` : ""}
                  {p.motivo ? `: ${p.motivo}` : ""}{" "}
                  <small>
                    ({p.por}, {formatarDataHora(p.em)})
                  </small>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </JanelaModal>
  );
}

type ResultadoDoCancelamento = { pedidoId: number; estornoId: number | null; repetido: boolean; devolucao: DetalheDaDevolucao | null; faturaDesfeitaCentavos: number };

function GavetaDeCancelar({ aoFechar, aoCancelar }: { aoFechar: () => void; aoCancelar: (r: ResultadoDoCancelamento) => void }) {
  const [numero, setNumero] = useState("");
  const [pedido, setPedido] = useState<PedidoOnlineParaCancelar | null>(null);
  const [motivo, setMotivo] = useState("");
  const [serve, setServe] = useState<boolean | null>(null);
  /** Pagar na entrega (H78): o cliente pediu (suspende o pagar na entrega) ou motivo da loja. */
  const [doCliente, setDoCliente] = useState<boolean | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave] = useState(novaChave);
  const idDoForm = useId();

  async function procurar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setPedido(null);
    setRevisando(false);
    const n = numero.trim();
    if (!/^[0-9]{1,10}$/.test(n)) return setErro("Digite o número do pedido (só números).");
    const r = await chamar<PedidoOnlineParaCancelar>(`/api/devolucoes-online/pedido?pedido=${n}`);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setPedido(r.dados);
    // Antes de a cozinha começar, o material ainda serve; depois, quem cancela diz.
    setServe(r.dados.producao === "antes" ? true : null);
  }

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (!pedido) return;
    if (motivo.trim().length < 3) return setErro("Escreva o motivo do cancelamento.");
    if (serve === null) return setErro("Diga se o material ainda serve.");
    if (pedido.naEntrega && doCliente === null) return setErro("Diga se o cancelamento foi a pedido do cliente ou por motivo da loja.");
    if (!revisando) {
      setErro("");
      return setRevisando(true);
    }
    setErro("");
    setGravando(true);
    const r = await chamar<ResultadoDoCancelamento>("/api/devolucoes-online/cancelar", "POST", { pedidoId: pedido.pedidoId, motivo: motivo.trim(), materialServe: serve, chave, ...(pedido.naEntrega ? { aPedidoDoCliente: doCliente } : {}) });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoCancelar(r.dados);
  }

  const valor = pedido ? textoDosCentavos(pedido.valorCentavos) : "";
  // Convênio (decisão 0059): a parte da empresa sai da fatura; sem cobrança online, não há o que devolver ao cliente.
  const fatura = pedido && pedido.faturaCentavos > 0 ? textoDosCentavos(pedido.faturaCentavos) : "";
  const formaNaTela = pedido ? (pedido.forma ? `${NOME_DA_FORMA_ONLINE[pedido.forma]}, ${valor}` : pedido.naEntrega ? "Pagar na entrega (nada cobrado online)" : `Na fatura da empresa, ${fatura}`) : "";
  return (
    <JanelaModal
      titulo="Cancelar pedido online"
      className="lp-gaveta"
      sujo={motivo.trim().length > 0 && !gravando}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-cancelar-pedido"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Cancelar pedido online</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{pedido ? `Pedido online ${pedido.pedidoId}` : "Qual pedido?"}</span>
            {pedido && <span className="cad-gaveta__sub">{formaNaTela}</span>}
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          </div>
          <Fechar />
          {pedido?.podeCancelar && (
            <Botao type="submit" form={`${idDoForm}-cancelar`} variante={revisando ? "perigo" : "primario"} disabled={gravando} data-testid={revisando ? "confirmar-cancelamento" : "revisar-cancelamento"}>
              {gravando ? "Cancelando..." : revisando ? (pedido.forma ? `Cancelar e devolver ${valor}` : pedido.naEntrega ? "Cancelar o pedido" : "Cancelar e tirar da fatura") : "Revisar"}
            </Botao>
          )}
        </>
      }
    >
      <BotaoExemplos />
      <AjudaRecolhida>
        <form className="hor-form" onSubmit={(e) => void procurar(e)}>
          <Campo
            rotulo="Número do pedido"
            explicacao="O número do pedido da loja online (aparece no ticket da cozinha e no Histórico de pedidos)."
            exemplo="1234"
            inputMode="numeric"
            maxLength={10}
            value={numero}
            onChange={(e) => {
              setNumero(e.target.value);
              setPedido(null);
              setRevisando(false);
            }}
            data-testid="numero-do-pedido"
          />
          <Botao type="submit" variante="secundario" data-testid="procurar-pedido">
            Procurar
          </Botao>
        </form>
      </AjudaRecolhida>
      {pedido && (
        <section className="cad-gaveta__bloco" aria-label="O pedido" data-testid="pedido-para-cancelar">
          <ul className="nf-itens">
            {pedido.itens.map((i, k) => (
              <li key={k}>
                <span>
                  {i.quantidade} × {i.nome}
                </span>
                <span className="lp-numero">{textoDosCentavos(i.totalCentavos)}</span>
              </li>
            ))}
            {pedido.forma && (
              <li className="nf-total">
                <span>Pago ({NOME_DA_FORMA_ONLINE[pedido.forma]})</span>
                <span className="lp-numero">{valor}</span>
              </li>
            )}
            {pedido.faturaCentavos > 0 && (
              <li className="nf-total" data-testid="parte-da-empresa">
                <span>Na fatura da empresa (convênio)</span>
                <span className="lp-numero">{fatura}</span>
              </li>
            )}
          </ul>
          <p className="lp-suave">
            {pedido.producao === "antes" ? "A cozinha ainda não começou este pedido." : "A cozinha já começou este pedido."}
            {pedido.pagoEm ? ` Pago em ${formatarDataHora(pedido.pagoEm)}.` : ""}
          </p>
          {!pedido.podeCancelar && <Aviso tipo="atencao">{pedido.porqueNao}</Aviso>}
        </section>
      )}
      {pedido?.podeCancelar && (
        <AjudaRecolhida>
          <form id={`${idDoForm}-cancelar`} className="hor-form" onSubmit={(e) => void confirmar(e)}>
            <Campo
              rotulo="Motivo do cancelamento"
              explicacao="Por que o pedido vai ser cancelado. Fica no histórico com o seu nome e a cozinha recebe o cancelamento."
              exemplo="O cliente ligou e desistiu do pedido."
              maxLength={200}
              value={motivo}
              onChange={(e) => {
                setMotivo(e.target.value);
                setRevisando(false);
              }}
              data-testid="motivo-do-cancelamento"
            />
            <Grupo
              legenda="O material ainda serve?"
              explicacao="Serve: o que a venda tirou do estoque volta (movimento de devolução). Não serve: vira perda (já preparado ou estragou)."
              exemplo="A cozinha ainda não tinha começado: serve."
            >
              <OpcaoDoGrupo tipo="radio" name="serve" rotulo="Serve: volta ao estoque" checked={serve === true} onChange={() => (setServe(true), setRevisando(false))} data-testid="material-serve" />
              <OpcaoDoGrupo tipo="radio" name="serve" rotulo="Não serve: vira perda" checked={serve === false} onChange={() => (setServe(false), setRevisando(false))} data-testid="material-perda" />
            </Grupo>
            {pedido.naEntrega && (
              <Grupo
                legenda="Quem pediu o cancelamento?"
                explicacao="Pedido para pagar na entrega. A pedido do cliente: o pagar na entrega da conta e do telefone fica suspenso até um sócio liberar. Motivo da loja (faltou item, a loja fechou): nada é suspenso."
                exemplo="O cliente ligou e desistiu: a pedido do cliente."
              >
                <OpcaoDoGrupo tipo="radio" name="quem" rotulo="A pedido do cliente" checked={doCliente === true} onChange={() => (setDoCliente(true), setRevisando(false))} data-testid="cancelamento-do-cliente" />
                <OpcaoDoGrupo tipo="radio" name="quem" rotulo="Motivo da loja" checked={doCliente === false} onChange={() => (setDoCliente(false), setRevisando(false))} data-testid="cancelamento-da-loja" />
              </Grupo>
            )}
          </form>
        </AjudaRecolhida>
      )}
      {revisando && pedido && (
        <Aviso tipo="atencao">
          <span data-testid="revisao-do-cancelamento">
            Confira: o pedido online {pedido.pedidoId} será cancelado, a cozinha recebe o cancelamento, {serve ? "o material volta ao estoque" : "o material vira perda"} e{" "}
            {pedido.forma ? `${valor} voltam ao cliente pelo ${pedido.forma === "pix" ? "Pix" : "cartão"}, sozinhos, pelo provedor` : "nada foi cobrado online"}. Não dá para desfazer.
          </span>
        </Aviso>
      )}
    </JanelaModal>
  );
}
