"use client";

/**
 * Notas fiscais (E20 parte 1, RC-06, decisão 0048) na LISTA PADRÃO com gaveta (decisão 0042).
 * - Visões: Todas, Precisam de você (rejeitada ou cancelamento recusado), Em andamento (pendente, enviando, em
 *   contingência, cancelamento pedido), Autorizadas e Encerradas (canceladas e descartadas), com a contagem já com a busca.
 * - A linha abre a gaveta: a situação, o motivo da rejeição, os dados da autorização, a venda como estava no Pago, o
 *   histórico (autor e hora) e as conversas com o emissor. "Reenviar" (nota rejeitada, depois de corrigir) e "Cancelar a
 *   nota" (dentro do prazo configurado; a definir com o contador), "Descartar" (nota nunca autorizada, com motivo) e
 *   "Emitir de novo" (a última nota cancelada ou descartada e a conta paga). Reenviar e Emitir de novo com fiscal.emitir
 *   (também o supervisor e o caixa; H2 respondida em 18/12/2026); cancelar e descartar com fiscal.cancelar (a gerência).
 *   O servidor confere.
 * - Sem fiscal.ver (supervisor e caixa): só as notas de hoje, sem a coluna Valor, sem a venda e sem as conversas com o
 *   emissor (o servidor já manda sem; `comValores` só arruma a tela).
 * - A forma "conta do funcionário" e o convênio chegam do servidor como "outra forma" para quem não pode vê-los.
 * - Nota presa sem resposta definitiva do emissor: sócios e administrador podem "Descartar (conferido no portal)", com
 *   motivo e a marcação de que consultaram o portal do emissor (fiscal.configurar).
 * - Colunas guardadas neste aparelho, por pessoa; no celular, cartões.
 * A rota traz as 500 notas mais recentes. Enquanto houver nota em andamento, a gaveta lê de novo a cada 3 s.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { NOME_DA_FORMA, reais, type FormaDePagamento } from "@erp/dominio/caixa";
import { AVISO_DA_SIMULACAO, FORMA_ESCONDIDA, NOME_DA_SITUACAO_DA_NOTA, SELO_DA_SITUACAO_DA_NOTA, textoDaSituacaoDaNota, type DetalheDaNota, type NotaNaLista, type SituacaoDaNota } from "@erp/dominio/fiscal";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, Campo, Marcador } from "../Campo";
import { formatarDataHora } from "../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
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
const ID_DA_LISTA = "notas-fiscais";
const VISOES = ["todas", "precisam", "andamento", "autorizadas", "encerradas"] as const;
type VisaoDasNotas = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDasNotas, string> = { todas: "Todas", precisam: "Precisam de você", andamento: "Em andamento", autorizadas: "Autorizadas", encerradas: "Encerradas" };
const DA_VISAO: Record<Exclude<VisaoDasNotas, "todas">, readonly SituacaoDaNota[]> = {
  precisam: ["rejeitada", "cancelamento_recusado"],
  andamento: ["pendente", "enviando", "contingencia", "cancelamento_pedido"],
  autorizadas: ["autorizada"],
  encerradas: ["cancelada", "descartada"],
};
const EM_ANDAMENTO: readonly SituacaoDaNota[] = DA_VISAO.andamento;
const PADRAO: PreferenciasDaLista<VisaoDasNotas> = { visao: "todas", escondidas: ["criada"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const naVisao = (n: NotaNaLista, v: VisaoDasNotas) => v === "todas" || DA_VISAO[v].includes(n.situacao);
const numeroDaNota = (n: Pick<NotaNaLista, "serie" | "numero">) => (n.numero === null ? "Sem número" : `Nº ${n.numero}${n.serie === null ? "" : `, série ${n.serie}`}`);
const nomeDaForma = (f: string) => (f === FORMA_ESCONDIDA ? "Outra forma" : (NOME_DA_FORMA[f as FormaDePagamento] ?? f));

function SeloDaNota({ situacao }: { situacao: SituacaoDaNota }) {
  return <SeloDeSituacao situacao={SELO_DA_SITUACAO_DA_NOTA[situacao]}>{NOME_DA_SITUACAO_DA_NOTA[situacao]}</SeloDeSituacao>;
}

export function NotasFiscais({ usuarioId, comValores = true }: { usuarioId: number; comValores?: boolean }) {
  const [lista, setLista] = useState<NotaNaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);
  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(1);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`notas-fiscais.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<NotaNaLista[]>("/api/fiscal/notas?situacao=todas");
    if (!vivo()) return;
    if (r.ok && r.dados) setLista(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const todas = lista ?? [];
  const filtradas = todas.filter((n) => achaNaBusca(busca, n.rotulo, `pedido ${n.pedidoId}`, n.numero === null ? "" : String(n.numero), NOME_DA_SITUACAO_DA_NOTA[n.situacao], n.motivo ?? ""));
  const naAba = filtradas.filter((n) => naVisao(n, visao));
  const abrir = (n: NotaNaLista) => {
    setOk("");
    setAberta(n.id);
  };
  const rotuloDe = (n: NotaNaLista) => `Ver a nota de ${n.rotulo}`;
  const todasAsColunas: ColunaDaLista<NotaNaLista>[] = [
    {
      id: "pedido",
      titulo: "Pedido",
      fixa: true,
      celula: (n) => <NomeQueAbre nome={n.rotulo} rotulo={rotuloDe(n)} aoAbrir={() => abrir(n)} detalhe={`Pedido ${n.pedidoId}`} />,
      ordenar: (n) => n.rotulo,
    },
    { id: "numero", titulo: "Número", celula: (n) => <span className="lp-numero">{numeroDaNota(n)}</span>, ordenar: (n) => n.numero ?? 0 },
    ...(comValores
      ? [{ id: "valor", titulo: "Valor", alinhar: "fim" as const, celula: (n: NotaNaLista) => <span className="lp-numero">{reais(n.totalCentavos ?? 0)}</span>, ordenar: (n: NotaNaLista) => n.totalCentavos ?? 0 }]
      : []),
    { id: "atualizada", titulo: "Última mudança", celula: (n) => <span className="lp-numero lp-suave">{formatarDataHora(n.atualizadaEm)}</span>, ordenar: (n) => n.atualizadaEm },
    { id: "criada", titulo: "Pedida em", celula: (n) => <span className="lp-numero lp-suave">{formatarDataHora(n.criadaEm)}</span>, ordenar: (n) => n.criadaEm },
    {
      id: "situacao",
      titulo: "Situação",
      celula: (n) => (
        <span className="nf-situacao">
          <SeloDaNota situacao={n.situacao} />
          {n.motivo && <span className="lp-suave nf-motivo">{n.motivo}</span>}
        </span>
      ),
      ordenar: (n) => n.situacao,
    },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const chaveDoFiltro = JSON.stringify([busca, visao, prefs.ordem]);
  const [filtroAnterior, setFiltroAnterior] = useState(chaveDoFiltro);
  if (filtroAnterior !== chaveDoFiltro) {
    setFiltroAnterior(chaveDoFiltro);
    setPagina(1);
  }
  const paginaValida = Math.min(pagina, Math.max(1, Math.ceil(linhas.length / POR_PAGINA)));
  const daPagina = linhas.slice((paginaValida - 1) * POR_PAGINA, paginaValida * POR_PAGINA);
  const propsDaLinha = (n: NotaNaLista) => ({ "data-testid": `nota-${n.id}` });
  const vazio = !lista
    ? null
    : todas.length === 0
      ? comValores
        ? "Nenhuma nota ainda. Com a emissão ligada (Configurações, Nota fiscal), cada conta paga pede a sua nota e ela aparece aqui."
        : "Nenhuma nota hoje. Cada conta paga pede a sua nota e ela aparece aqui."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : `Nenhuma nota em "${NOME_DA_VISAO[visao]}". Toque em Todas para ver as outras.`
        : null;

  return (
    <div className="hor-tela lp-tela" data-testid="notas-fiscais">
      <TopoDaLista
        titulo="Notas fiscais"
        intro={
          comValores
            ? "A nota de cada conta paga, com a situação no emissor. Abra uma nota para ver o motivo, o histórico, reenviar ou cancelar."
            : "As notas de hoje, com a situação no emissor. Abra uma nota rejeitada para ver o motivo e reenviar. Para cancelar uma nota, fale com a gerência."
        }
      />
      {todas.length > 0 && (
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
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar nota" exemplo="Buscar, ex.: mesa 4" />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões das notas"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => {
              setOk("");
              setPrefs({ ...prefs, visao: v as VisaoDasNotas });
            }}
            visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtradas.filter((n) => naVisao(n, v)).length }))}
          />
        </>
      )}
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {todas.length >= LIMITE_DA_ROTA && <Aviso tipo="atencao">A lista mostra as {LIMITE_DA_ROTA} notas mais recentes.</Aviso>}
      <EstadoDaLista id={ID_DA_LISTA} carregando={!lista && !erro} erro={lista ? "" : erro} textoCarregando="Carregando as notas…" aoTentarDeNovo={() => void carregar()} vazio={vazio}>
        {lista && erro && (
          <div className="lp-estado" data-testid="erro-da-releitura">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void carregar()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {celular ? (
          <CartoesDaLista
            rotulo="Notas fiscais"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(n) => n.id}
            propsDaLinha={propsDaLinha}
            cartao={(n) => (
              <CartaoQueAbre titulo={n.rotulo} rotulo={rotuloDe(n)} aoAbrir={() => abrir(n)}>
                <span className="lp-suave">
                  {numeroDaNota(n)}
                  {n.totalCentavos === null ? "" : `, ${reais(n.totalCentavos)}`}. Pedida em {formatarDataHora(n.criadaEm)}.
                </span>
                <SeloDaNota situacao={n.situacao} />
                {n.motivo && <span className="lp-suave nf-motivo">{n.motivo}</span>}
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Notas fiscais"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(n) => n.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberta}
              propsDaLinha={propsDaLinha}
            />
            <Paginacao pagina={paginaValida} total={linhas.length} porPagina={POR_PAGINA} nome={["nota", "notas"]} aoMudar={setPagina} />
          </div>
        )}
      </EstadoDaLista>
      {aberta !== null && (
        <GavetaDaNota
          key={aberta}
          id={aberta}
          aoAbrirOutra={setAberta}
          aoFechar={() => setAberta(null)}
          aoMudar={(texto) => {
            setOk(texto);
            void carregar();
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

function GavetaDaNota({ id, aoFechar, aoMudar, aoAbrirOutra }: { id: number; aoFechar: () => void; aoMudar: (texto: string) => void; aoAbrirOutra: (id: number) => void }) {
  const [d, setD] = useState<DetalheDaNota | null>(null);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  /** O formulário aberto na gaveta: o motivo do cancelamento ou do descarte. */
  const [acao, setAcao] = useState<"cancelar" | "descartar" | "conferido" | null>(null);
  const [portal, setPortal] = useState(false);
  const [motivo, setMotivo] = useState("");
  const idDoForm = useId();

  const ler = useCallback(async () => {
    const x = await chamar<DetalheDaNota>(`/api/fiscal/nota?id=${id}`);
    if (x.ok && x.dados) {
      setD(x.dados);
      setErro("");
    } else setErro(x.mensagem);
  }, [id]);
  useEffect(() => {
    void ler();
  }, [ler]);
  // Nota em andamento (o worker está enviando, consultando ou cancelando): lê de novo a cada 3 s até mudar.
  const andando = !!d && EM_ANDAMENTO.includes(d.situacao);
  useEffect(() => {
    if (!andando) return;
    const t = window.setInterval(() => void ler(), 3000);
    return () => window.clearInterval(t);
  }, [andando, ler]);

  async function reenviar() {
    setErro("");
    setGravando(true);
    const x = await chamar<DetalheDaNota>("/api/fiscal/nota/reenviar", "POST", { id });
    setGravando(false);
    if (!x.ok || !x.dados) return setErro(x.mensagem);
    setD(x.dados);
    aoMudar(`Nota de ${x.dados.rotulo} reenviada: ela vai de novo ao emissor, com a mesma referência.`);
  }
  async function comMotivo(e: FormEvent) {
    e.preventDefault();
    if (!acao) return;
    setErro("");
    setGravando(true);
    const x =
      acao === "conferido"
        ? await chamar<DetalheDaNota>("/api/fiscal/nota/descartar-conferido", "POST", { id, motivo, portalConsultado: portal })
        : await chamar<DetalheDaNota>(acao === "cancelar" ? "/api/fiscal/nota/cancelar" : "/api/fiscal/nota/descartar", "POST", { id, motivo });
    setGravando(false);
    if (!x.ok || !x.dados) return setErro(x.mensagem);
    setD(x.dados);
    setAcao(null);
    setMotivo("");
    setPortal(false);
    aoMudar(acao === "cancelar" ? `Cancelamento da nota de ${x.dados.rotulo} pedido ao emissor. Ficou no histórico.` : `Nota de ${x.dados.rotulo} descartada. Ficou no histórico.`);
  }
  async function emitirDeNovo() {
    setErro("");
    setGravando(true);
    const x = await chamar<DetalheDaNota>("/api/fiscal/nota/emitir-de-novo", "POST", { id });
    setGravando(false);
    if (!x.ok || !x.dados) return setErro(x.mensagem);
    aoMudar(`Nota nova de ${x.dados.rotulo} pedida: ela vai ao emissor com a conta de agora.`);
    aoAbrirOutra(x.dados.id);
  }

  const v = d?.venda;
  return (
    <JanelaModal
      titulo="Nota fiscal"
      className="lp-gaveta nf-gaveta"
      sujo={acao !== null && motivo.trim().length > 0}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-nota"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Nota fiscal</span>
          {d && (
            <span className="cad-gaveta__nome">
              <span className="cad-gaveta__titulo">{d.rotulo}</span>
              <span className="cad-gaveta__sub">
                Pedido {d.pedidoId}, {numeroDaNota(d)}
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
          {d?.podeDescartar && acao === null && (
            <Botao type="button" variante="secundario" onClick={() => setAcao("descartar")} data-testid="descartar-nota">
              Descartar
            </Botao>
          )}
          {d?.podeDescartarConferido && acao === null && (
            <Botao type="button" variante="secundario" onClick={() => setAcao("conferido")} data-testid="descartar-conferido">
              Descartar (conferido no portal)
            </Botao>
          )}
          {d?.podeReenviar && acao === null && (
            <Botao type="button" variante="primario" disabled={gravando} onClick={() => void reenviar()} data-testid="reenviar-nota">
              {gravando ? "Enviando..." : "Reenviar"}
            </Botao>
          )}
          {d?.podeEmitirDeNovo && (
            <Botao type="button" variante="primario" disabled={gravando} onClick={() => void emitirDeNovo()} data-testid="emitir-de-novo">
              {gravando ? "Pedindo..." : "Emitir de novo"}
            </Botao>
          )}
          {d?.podeCancelar && acao === null && (
            <Botao type="button" variante="secundario" onClick={() => setAcao("cancelar")} data-testid="cancelar-nota">
              Cancelar a nota
            </Botao>
          )}
          {acao !== null && (
            <Botao type="submit" form={idDoForm} variante="perigo" disabled={gravando} data-testid={acao === "cancelar" ? "confirmar-cancelamento" : acao === "conferido" ? "confirmar-descarte-conferido" : "confirmar-descarte"}>
              {gravando ? "Gravando..." : acao === "cancelar" ? "Confirmar o cancelamento" : "Confirmar o descarte"}
            </Botao>
          )}
        </>
      }
    >
      {!d && !erro && <p className="hor-vazio">Carregando a nota…</p>}
      {erro && !d && (
        <div className="lp-estado">
          <Aviso tipo="perigo">{erro}</Aviso>
          <Botao variante="secundario" onClick={() => void ler()}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {d && (
        <div className="nf-detalhe" data-testid="detalhe-nota">
          <p className="nf-situacao">
            <SeloDaNota situacao={d.situacao} /> <span data-testid="texto-da-situacao">{textoDaSituacaoDaNota(d.situacao)}</span>
          </p>
          {d.simulacao && <Aviso tipo="atencao">{AVISO_DA_SIMULACAO}</Aviso>}
          {d.motivo && (
            <Aviso tipo="perigo">
              <span data-testid="motivo-da-nota">{d.motivo}</span>
            </Aviso>
          )}
          {d.situacao === "rejeitada" && d.podeReenviar && <p className="lp-suave">Corrija o que o motivo pede (ex.: o NCM no cadastro do produto) e toque em Reenviar.</p>}
          {d.avisoDaConta && (
            <Aviso tipo="atencao">
              <span data-testid="aviso-da-conta">{d.avisoDaConta}</span>
            </Aviso>
          )}
          {d.aInutilizar && (
            <Aviso tipo="atencao">
              <span data-testid="a-inutilizar">O número {d.numero} ficou sem nota: fica a inutilizar (a definir com o contador).</span>
            </Aviso>
          )}
          {d.podeEmitirDeNovo && <p className="lp-suave">A conta continua paga: Emitir de novo pede a nota com a conta de agora.</p>}
          {acao !== null && (
            <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-acao`}>
              <h3 id={`${idDoForm}-acao`} className="nf-subtitulo">
                {acao === "cancelar" ? "Cancelar a nota" : acao === "conferido" ? "Descartar depois de conferir no portal do emissor" : "Descartar a nota"}
              </h3>
              <AjudaRecolhida>
                <form id={idDoForm} className="hor-form" onSubmit={(e) => void comMotivo(e)}>
                  <Campo
                    rotulo={acao === "cancelar" ? "Motivo do cancelamento" : "Motivo do descarte"}
                    explicacao={
                      acao === "cancelar"
                        ? "Por que a nota vai ser cancelada. Vai para o emissor e fica no histórico."
                        : "Por que esta nota não vai mais (ela nunca foi autorizada). Fica no histórico com o seu nome."
                    }
                    exemplo={acao === "cancelar" ? "O cliente desistiu do pedido." : "A conta foi estornada e paga de novo."}
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    maxLength={255}
                    required
                    data-testid={acao === "cancelar" ? "motivo-cancelamento" : "motivo-descarte"}
                  />
                  {acao === "conferido" && (
                    <Marcador
                      rotulo="Consultei o portal do emissor e esta nota não está autorizada lá"
                      explicacao="O emissor não deu resposta definitiva. O sistema não substitui o portal oficial: confira lá antes de descartar."
                      exemplo="Procurei a nota pela referência no portal e ela não aparece."
                      checked={portal}
                      onChange={(e) => setPortal(e.target.checked)}
                      required
                      data-testid="portal-consultado"
                    />
                  )}
                </form>
              </AjudaRecolhida>
              <Botao type="button" variante="secundario" onClick={() => (setAcao(null), setMotivo(""), setPortal(false))}>
                Voltar
              </Botao>
            </section>
          )}
          <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-dados`}>
            <h3 id={`${idDoForm}-dados`} className="nf-subtitulo">
              A nota
            </h3>
            <dl className="cad-gaveta__dados">
              <dt>Número</dt>
              <dd>{numeroDaNota(d)}</dd>
              <dt>Quem numera</dt>
              <dd>{d.numeracao === "sistema" ? "O sistema" : "O emissor"}</dd>
              {d.chave && (
                <>
                  <dt>Chave</dt>
                  <dd className="nf-quebra">{d.chave}</dd>
                </>
              )}
              {d.protocolo && (
                <>
                  <dt>Protocolo</dt>
                  <dd className="nf-quebra">{d.protocolo}</dd>
                </>
              )}
              <dt>Referência</dt>
              <dd className="nf-quebra">{d.referencia}</dd>
              <dt>Pedida em</dt>
              <dd>{formatarDataHora(d.criadaEm)}</dd>
              {d.autorizadaEm && (
                <>
                  <dt>Autorizada em</dt>
                  <dd>{formatarDataHora(d.autorizadaEm)}</dd>
                </>
              )}
              {(d.situacao === "autorizada" || d.situacao === "cancelamento_recusado") && (
                <>
                  <dt>Cancelar até</dt>
                  <dd data-testid="cancelar-ate">{d.cancelarAte ? formatarDataHora(d.cancelarAte) : "Prazo a definir com o contador"}</dd>
                </>
              )}
            </dl>
          </section>
          {v && (
            <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-venda`}>
              <h3 id={`${idDoForm}-venda`} className="nf-subtitulo">
                A venda (como estava no Pago)
              </h3>
              <ul className="nf-itens" data-testid="itens-da-nota">
                {v.itens.map((i, k) => (
                  <li key={k}>
                    <span>
                      {i.quantidade} × {i.produto}
                      {(i.descontoCentavos ?? 0) > 0 && <small className="lp-suave"> (desconto no item: −{reais(i.descontoCentavos!)})</small>}
                    </span>
                    <span className="lp-numero">{reais(i.totalCentavos)}</span>
                  </li>
                ))}
                {v.descontoCentavos > 0 && (
                  <li>
                    <span>Desconto</span>
                    <span className="lp-numero">−{reais(v.descontoCentavos)}</span>
                  </li>
                )}
                {v.servicoCentavos > 0 && (
                  <li>
                    <span>Taxa de serviço</span>
                    <span className="lp-numero">{reais(v.servicoCentavos)}</span>
                  </li>
                )}
                <li className="nf-total">
                  <span>Total</span>
                  <span className="lp-numero">{reais(v.totalCentavos)}</span>
                </li>
              </ul>
              <p className="lp-suave nf-nota">Pago com {v.pagamentos.map((p) => `${nomeDaForma(p.forma)} (${reais(p.valorCentavos)})`).join(", ") || "—"}.</p>
            </section>
          )}
          <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-historico`}>
            <h3 id={`${idDoForm}-historico`} className="nf-subtitulo">
              Histórico
            </h3>
            <ol className="nf-historico" data-testid="historico-nota">
              {d.historico.map((h, i) => (
                <li key={i}>
                  {NOME_DA_SITUACAO_DA_NOTA[h.situacao]}
                  {h.motivo ? `: ${h.motivo}` : ""} <small>({h.por}, {formatarDataHora(h.em)})</small>
                </li>
              ))}
            </ol>
          </section>
          {d.envios.length > 0 && (
            <section className="cad-gaveta__bloco" aria-labelledby={`${idDoForm}-envios`}>
              <h3 id={`${idDoForm}-envios`} className="nf-subtitulo">
                Conversas com o emissor
              </h3>
              <ol className="nf-historico" data-testid="envios-nota">
                {d.envios.map((e, i) => (
                  <li key={i}>
                    {e.operacao === "emitir" ? "Emitir" : e.operacao === "consultar" ? "Consultar" : "Cancelar"}: {e.resultado ? (RESULTADO[e.resultado] ?? e.resultado) : "sem resposta ainda"}
                    {e.detalhe ? ` (${e.detalhe})` : ""} <small>({formatarDataHora(e.em)})</small>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}
    </JanelaModal>
  );
}

const RESULTADO: Record<string, string> = {
  autorizada: "autorizada",
  rejeitada: "rejeitada",
  contingencia: "em contingência",
  processando: "processando",
  sem_resposta: "sem resposta",
  desconhecida: "o emissor não conhecia a nota",
  repetida: "já estava autorizada (resposta repetida)",
  cancelada: "cancelada",
  cancelamento_recusado: "cancelamento recusado",
};
