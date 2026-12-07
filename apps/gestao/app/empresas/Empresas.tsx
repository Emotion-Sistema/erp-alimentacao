"use client";

/**
 * Empresas (E25.3, RC-07 §3.3; migração 0053) na LISTA PADRÃO com gaveta (decisão 0042, parte 11b): os pedidos de
 * orçamento do site.
 * - Visões pela situação (Todos, Novo, Em conversa, Proposta enviada, Fechado, Perdido; eram os chips), com a contagem já
 *   com a busca e os filtros. Chips Serviço e Prazo; busca sem acento na empresa, no serviço e no pacote.
 * - A linha abre a gaveta com o pedido inteiro, os contatos, "Chamar no WhatsApp" e "Responder por e-mail" (só links: quem
 *   envia é a pessoa), o histórico da situação com autor e hora e a troca de situação ("Mudar a situação", o botão forte
 *   da gaveta). Nada se apaga: cada troca é uma linha nova.
 * - Colunas guardadas neste aparelho, por pessoa; no celular, cartões.
 * A rota de sempre traz até 500 pedidos (os mais recentes); com mais que isso, a visão pede a situação ao servidor e as
 * contagens somem. O servidor confere empresas.ver e empresas.gerenciar de novo.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import {
  NOME_DA_SITUACAO_DO_ORCAMENTO,
  NOME_DO_LUGAR,
  NOME_DO_SERVICO,
  SERVICOS_DE_EMPRESA,
  SITUACOES_DO_ORCAMENTO,
  linkDoEmail,
  linkDoWhatsApp,
  type SituacaoDoOrcamento,
} from "@erp/dominio/empresas";
import type { DetalheDoOrcamento, OrcamentoNaLista } from "@erp/dominio";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, Campo, Selecao } from "../Campo";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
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

const LIMITE_DA_ROTA = 500;
const POR_PAGINA = 50;
const ID_DA_LISTA = "orcamentos";
const VISOES = ["todos", ...SITUACOES_DO_ORCAMENTO] as const;
type VisaoDeEmpresas = (typeof VISOES)[number];
const PADRAO: PreferenciasDaLista<VisaoDeEmpresas> = { visao: "todos", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (o: OrcamentoNaLista, v: VisaoDeEmpresas) => v === "todos" || o.situacao === v;
const nomeDaVisao = (v: VisaoDeEmpresas) => (v === "todos" ? "Todos" : NOME_DA_SITUACAO_DO_ORCAMENTO[v]);

/** Situação com a palavra: novo pede atenção; em conversa e proposta são informação; fechado, ok; perdido, cinza. */
const SITUACAO: Record<SituacaoDoOrcamento, "ok" | "atencao" | "info" | "inativo"> = {
  novo: "atencao",
  em_conversa: "info",
  proposta_enviada: "info",
  fechado: "ok",
  perdido: "inativo",
};

/** "2026-12-20" vira "20/12/2026". */
const data = (d: string) => d.split("-").reverse().join("/");
const servicoEPacote = (o: OrcamentoNaLista) => `${NOME_DO_SERVICO[o.servico]}${o.pacote ? ` (${o.pacote})` : ""}`;

function SeloDoPedido({ o }: { o: Pick<OrcamentoNaLista, "situacao" | "prazoCurto"> }) {
  return (
    <span className="cad-selos">
      <SeloDeSituacao situacao={SITUACAO[o.situacao]}>{NOME_DA_SITUACAO_DO_ORCAMENTO[o.situacao]}</SeloDeSituacao>
      {o.prazoCurto && <SeloDeSituacao situacao="urgente">Prazo curto</SeloDeSituacao>}
    </span>
  );
}

export function Empresas({ usuarioId }: { usuarioId: number }) {
  // Listas lidas da rota, por visão ("todos" ou a situação). A rota traz até 500 pedidos de cada vez.
  const [lidas, setLidas] = useState<Partial<Record<VisaoDeEmpresas, OrcamentoNaLista[]>>>({});
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [aberto, setAberto] = useState<number | null>(null);
  const [busca, setBusca] = useState("");
  const [servico, setServico] = useState("");
  const [prazo, setPrazo] = useState("");
  const [pagina, setPagina] = useState(1);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`empresas.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;

  const carregar = useCallback(async (v: VisaoDeEmpresas, vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<OrcamentoNaLista[]>(`/api/empresas/orcamentos?situacao=${v}`);
    if (!vivo()) return;
    if (r.ok && r.dados) setLidas((antes) => ({ ...antes, [v]: r.dados! }));
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar("todos", () => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  /**
   * Até 500 pedidos, a lista "todos" tem tudo: as visões e as contagens saem dela, exatas. Com 500 (a rota cortou), um
   * pedido antigo de uma situação pode ficar de fora: a visão escolhida pede a situação ao servidor (como antes da parte
   * 11b) e as contagens somem (nenhum número enganoso); só a visão carregada mostra quantos achou, se forem menos de 500.
   */
  const cortado = (lidas.todos?.length ?? 0) >= LIMITE_DA_ROTA;
  useEffect(() => {
    if (!cortado || visao === "todos" || lidas[visao]) return;
    let vivo = true;
    void carregar(visao, () => vivo);
    return () => {
      vivo = false;
    };
  }, [cortado, visao, lidas, carregar]);
  const recarregar = () => {
    void carregar("todos");
    if (cortado && visao !== "todos") void carregar(visao);
  };

  const lista = cortado ? (lidas[visao] ?? null) : (lidas.todos ?? null);
  const todos = lidas.todos ?? [];
  const filtrar = (l: OrcamentoNaLista[]) =>
    l.filter((o) => (!servico || o.servico === servico) && (!prazo || (prazo === "curto") === o.prazoCurto) && achaNaBusca(busca, o.empresa, NOME_DO_SERVICO[o.servico], o.pacote));
  const filtrados = filtrar(todos);
  const contagem = (v: VisaoDeEmpresas): number | undefined => {
    if (!cortado) return filtrados.filter((o) => naVisao(o, v)).length;
    const daVisao = v === visao ? lidas[v] : undefined;
    return daVisao && daVisao.length < LIMITE_DA_ROTA ? filtrar(daVisao).length : undefined;
  };
  const naAba = filtrar(lista ?? []).filter((o) => naVisao(o, visao));
  const abrir = (o: OrcamentoNaLista) => {
    setOk("");
    setAberto(o.id);
  };
  const rotuloDe = (o: OrcamentoNaLista) => `Ver o pedido de ${o.empresa}`;

  const todasAsColunas: ColunaDaLista<OrcamentoNaLista>[] = [
    { id: "pedido", titulo: "Pedido", fixa: true, celula: (o) => <NomeQueAbre nome={o.empresa} rotulo={rotuloDe(o)} aoAbrir={() => abrir(o)} detalhe={servicoEPacote(o)} />, ordenar: (o) => o.empresa },
    { id: "evento", titulo: "Data do evento", celula: (o) => <span className="lp-numero">{data(o.dataEvento)}</span>, ordenar: (o) => o.dataEvento },
    { id: "pessoas", titulo: "Pessoas", alinhar: "fim", celula: (o) => <span className="lp-numero">{o.pessoas}</span>, ordenar: (o) => o.pessoas },
    { id: "chegou", titulo: "Chegou em", celula: (o) => <span className="lp-numero lp-suave">{formatarDataHora(o.recebidoEm)}</span>, ordenar: (o) => o.recebidoEm },
    { id: "situacao", titulo: "Situação", celula: (o) => <SeloDoPedido o={o} />, ordenar: (o) => SITUACOES_DO_ORCAMENTO.indexOf(o.situacao) },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  // Mudou a busca, um filtro, a visão ou a ordem: volta à página 1.
  const chaveDoFiltro = JSON.stringify([busca, servico, prazo, visao, prefs.ordem]);
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
  }
  const paginaValida = Math.min(pagina, Math.max(1, Math.ceil(linhas.length / POR_PAGINA)));
  const daPagina = linhas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (o: OrcamentoNaLista) => ({ "data-testid": `orcamento-${o.id}` });

  const filtrando = !!(busca.trim() || servico || prazo);
  const vazio = !lista
    ? null
    : todos.length === 0
      ? "Nenhum pedido de orçamento ainda. Quando uma empresa pedir pelo site (página Para empresas), ele aparece aqui e chega no sino."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : filtrando
            ? "Nenhum pedido com esses filtros."
            : `Nenhum pedido com a situação "${nomeDaVisao(visao)}". Toque em Todos para ver os outros.`
        : null;

  return (
    <div className="hor-tela lp-tela" data-testid="empresas">
      <TopoDaLista titulo="Empresas" intro="Pedidos de orçamento que chegam pelo site. Abra um pedido para ver os contatos, responder e mudar a situação." />
      {todos.length > 0 && (
        <>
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar pedido" exemplo="Buscar, ex.: coffee break" />
            <ChipDeFiltro rotulo="Serviço" todosTexto="Todos os serviços" opcoes={SERVICOS_DE_EMPRESA.map((s) => ({ valor: s, texto: NOME_DO_SERVICO[s] }))} valor={servico} aoMudar={setServico} />
            <ChipDeFiltro
              rotulo="Prazo"
              todosTexto="Qualquer prazo"
              opcoes={[
                { valor: "curto", texto: "Prazo curto" },
                { valor: "normal", texto: "No prazo do site" },
              ]}
              valor={prazo}
              aoMudar={setPrazo}
            />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões dos pedidos"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => {
              setOk("");
              setPrefs({ ...prefs, visao: v as VisaoDeEmpresas });
            }}
            visoes={VISOES.map((v) => ({ id: v, nome: nomeDaVisao(v), contagem: contagem(v) }))}
          />
        </>
      )}
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {cortado && (
        <Aviso tipo="atencao">
          São mais de {LIMITE_DA_ROTA} pedidos: cada visão mostra os {LIMITE_DA_ROTA} mais recentes daquela situação, e as visões ficam sem o número.
        </Aviso>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!lista && !erro}
        erro={lista ? "" : erro}
        textoCarregando="Carregando os pedidos…"
        aoTentarDeNovo={recarregar}
        vazio={vazio}
        acao={
          filtrando && (
            <Botao
              variante="secundario"
              onClick={() => {
                setBusca("");
                setServico("");
                setPrazo("");
              }}
            >
              Limpar a busca e os filtros
            </Botao>
          )
        }
      >
        {/* Releitura que falhou com a lista já na tela: a lista fica, com o aviso e o "Tentar de novo". */}
        {lista && erro && (
          <div className="lp-estado" data-testid="erro-da-releitura">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={recarregar}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {celular ? (
          <CartoesDaLista
            rotulo="Pedidos de orçamento"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(o) => o.id}
            propsDaLinha={propsDaLinha}
            cartao={(o) => (
              <CartaoQueAbre titulo={o.empresa} rotulo={rotuloDe(o)} aoAbrir={() => abrir(o)}>
                <span>{servicoEPacote(o)}</span>
                <span className="lp-suave">
                  {o.pessoas} pessoas, para {data(o.dataEvento)}. Chegou em {formatarDataHora(o.recebidoEm)}.
                </span>
                <SeloDoPedido o={o} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Pedidos de orçamento"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(o) => o.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberto}
              propsDaLinha={propsDaLinha}
            />
            <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["pedido", "pedidos"]} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
      {aberto !== null && (
        <GavetaDoPedido
          id={aberto}
          aoFechar={() => setAberto(null)}
          aoMudar={(d) => {
            setOk(`Situação de ${d.empresa}: ${NOME_DA_SITUACAO_DO_ORCAMENTO[d.situacao]}. Ficou no histórico.`);
            // A situação mudou: as listas por situação já lidas ficaram velhas.
            // (a visão escolhida é lida de novo sozinha, se precisar).
            setLidas((antes) => ({ todos: antes.todos }));
            void carregar("todos");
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

function GavetaDoPedido({ id, aoFechar, aoMudar }: { id: number; aoFechar: () => void; aoMudar: (d: DetalheDoOrcamento) => void }) {
  const [d, setD] = useState<DetalheDoOrcamento | null>(null);
  const [erro, setErro] = useState("");
  const [sujo, setSujo] = useState(false);
  const [situacao, setSituacao] = useState<SituacaoDoOrcamento>("novo");
  const [motivo, setMotivo] = useState("");
  const [gravando, setGravando] = useState(false);
  const idDoForm = useId();

  const ler = useCallback(async () => {
    setErro("");
    const x = await chamar<DetalheDoOrcamento>(`/api/empresas/orcamento?id=${id}`);
    if (x.ok && x.dados) {
      setD(x.dados);
      setSituacao(x.dados.situacao);
    } else setErro(x.mensagem);
  }, [id]);
  useEffect(() => {
    void ler();
  }, [ler]);

  async function mudar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setGravando(true);
    const x = await chamar<DetalheDoOrcamento>("/api/empresas/orcamento/situacao", "POST", { id, situacao, motivo: situacao === "perdido" ? motivo : null });
    setGravando(false);
    if (!x.ok || !x.dados) return setErro(x.mensagem);
    setD(x.dados);
    setSujo(false);
    setMotivo("");
    aoMudar(x.dados);
  }

  const assunto = d ? `Orçamento E-MOTION: ${NOME_DO_SERVICO[d.servico]} para ${data(d.dataEvento)}` : "";
  const mensagem = d ? `Olá, ${d.nome}! Aqui é da E-MOTION, sobre o pedido de orçamento de ${NOME_DO_SERVICO[d.servico].toLowerCase()} para ${data(d.dataEvento)}.` : "";

  return (
    <JanelaModal
      titulo="Pedido de orçamento"
      className="lp-gaveta emp-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-orcamento"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Pedido de orçamento</span>
          {d && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">{d.empresa}</span>
              <span className="cad-gaveta__sub">{servicoEPacote(d)}</span>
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
          {d?.podeMudar && (
            <Botao type="submit" form={idDoForm} variante="primario" disabled={gravando} data-testid="mudar-situacao">
              {gravando ? "Gravando..." : "Mudar a situação"}
            </Botao>
          )}
        </>
      }
    >
      {!d && !erro && <p className="hor-vazio">Carregando o pedido…</p>}
      {erro && !d && (
        <div className="lp-estado">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void ler()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {d && (
        <div className="emp-detalhe" data-testid="detalhe-orcamento">
          <SeloDoPedido o={d} />
          {d.prazoCurto && (
            <Aviso tipo="atencao">
              Prazo curto: pedido com {d.antecedenciaDias} {d.antecedenciaDias === 1 ? "dia" : "dias"} de antecedência (o site pede {d.prazoMinimoDias}).
            </Aviso>
          )}
          <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-pedido`}>
            <h3 id={`${idDoForm}-pedido`} className="emp-subtitulo">
              O pedido
            </h3>
            <dl className="cad-gaveta__dados">
              <dt>Data</dt>
              <dd>
                {data(d.dataEvento)}
                {d.horario ? `, ${d.horario}` : ""}
              </dd>
              <dt>Pessoas</dt>
              <dd>{d.pessoas}</dd>
              <dt>Onde</dt>
              <dd>{NOME_DO_LUGAR[d.onde]}</dd>
              <dt>Chegou em</dt>
              <dd>{formatarDataHora(d.recebidoEm)}</dd>
              {d.detalhes && (
                <>
                  <dt>Detalhes</dt>
                  <dd className="emp-detalhes">{d.detalhes}</dd>
                </>
              )}
            </dl>
          </section>
          <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-contato`}>
            <h3 id={`${idDoForm}-contato`} className="emp-subtitulo">
              Contato
            </h3>
            <dl className="cad-gaveta__dados">
              <dt>Nome</dt>
              <dd>{d.nome}</dd>
              <dt>Empresa</dt>
              <dd>{d.empresa}</dd>
              {d.cnpj && (
                <>
                  <dt>CNPJ</dt>
                  <dd>{d.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")}</dd>
                </>
              )}
              {d.whatsapp && (
                <>
                  <dt>WhatsApp</dt>
                  <dd>{d.whatsapp}</dd>
                </>
              )}
              {d.email && (
                <>
                  <dt>E-mail</dt>
                  <dd>{d.email}</dd>
                </>
              )}
            </dl>
            <p className="emp-links">
              {d.whatsapp && (
                <a className="erp-botao erp-botao--secundario" href={linkDoWhatsApp(d.whatsapp, mensagem)} target="_blank" rel="noopener noreferrer">
                  Chamar no WhatsApp
                </a>
              )}
              {d.email && (
                <a className="erp-botao erp-botao--secundario" href={linkDoEmail(d.email, assunto)}>
                  Responder por e-mail
                </a>
              )}
            </p>
            <p className="lp-suave emp-nota">
              Aceitou ser contatado em {formatarDataHora(d.consentimento.em)}: “{d.consentimento.texto}”. Dados guardados até {data(d.guardarDadosAte)}.
            </p>
          </section>
          <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-historico`}>
            <h3 id={`${idDoForm}-historico`} className="emp-subtitulo">
              Histórico
            </h3>
            <ol className="emp-historico" data-testid="historico-orcamento">
              {d.historico.map((h, i) => (
                <li key={i}>
                  {NOME_DA_SITUACAO_DO_ORCAMENTO[h.situacao]}
                  {h.motivo ? `: ${h.motivo}` : ""} <small>({h.por === "site" ? "pelo site" : h.por}, {formatarDataHora(h.em)})</small>
                </li>
              ))}
            </ol>
          </section>
          {d.podeMudar && (
            <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-situacao`}>
              <h3 id={`${idDoForm}-situacao`} className="emp-subtitulo">
                Mudar a situação
              </h3>
              <AjudaRecolhida>
                <form id={idDoForm} className="hor-form" onSubmit={(e) => void mudar(e)}>
                  <Selecao
                    rotulo="Situação"
                    explicacao="Em que pé está a conversa com a empresa. Cada troca fica no histórico com o seu nome."
                    exemplo="Mandou a proposta pelo WhatsApp: Proposta enviada."
                    value={situacao}
                    onChange={(e) => setSituacao(e.target.value as SituacaoDoOrcamento)}
                    opcoes={SITUACOES_DO_ORCAMENTO.map((s) => ({ valor: s, texto: NOME_DA_SITUACAO_DO_ORCAMENTO[s] }))}
                    data-testid="situacao"
                  />
                  {situacao === "perdido" && (
                    <Campo
                      rotulo="Motivo da perda"
                      explicacao="Por que a empresa não fechou. Ajuda a melhorar as próximas propostas."
                      exemplo="Fechou com outro fornecedor pelo preço."
                      value={motivo}
                      onChange={(e) => setMotivo(e.target.value)}
                      maxLength={300}
                      required
                      data-testid="motivo"
                    />
                  )}
                </form>
              </AjudaRecolhida>
            </section>
          )}
        </div>
      )}
    </JanelaModal>
  );
}
